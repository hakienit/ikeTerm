//! One message to the bot (IKE-514). The app reads what the bot is told from this machine's host (`bot.read`): the overview first,
//! then what the model asks for, over a few turns. Every text goes through the host's filter before it reaches the model and before
//! it reaches the page, and the page is handed at most three proposals.
use crate::claude::{self, AskState, Fail, RETRIES};
use crate::host_proto::{BotFilter, BotFilterOk, BotRead, BotReadOk, BotSeen};
use crate::lang::tr;
use crate::pty_host::{self, HostLink};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::time::Duration;
use tauri::{AppHandle, State};

const MESSAGE_MAX: usize = 192 * 1024;
const TURNS_MAX: usize = 40;
const CONVERSATION_MAX: usize = 32 * 1024;
/// What one `bot.filter` takes.
const FILTER_MAX: usize = 256 * 1024;
const REPOS_MAX: usize = 64;
/// The longest repo path the host takes.
const PATH_MAX: usize = 4096;
const ERROR_CHARS: usize = 500;
const CARDS_MAX: usize = 3;
/// The most turns of the model for one message; the last one may not ask for more.
const ROUNDS: usize = 4;
/// The most reads asked for one message, whatever the turns; the host counts the same.
const READS_MAX: usize = 10;
/// The arguments a tool of this app's list can have. All are texts but `limit`, a number.
const ARG_KEYS: [&str; 7] = ["id", "status", "state", "item", "repo", "after", "limit"];
/// The bytes of the reason of an `assign` that the page gets.
const REASON_MAX: usize = 500;
/// The strings a `task` or a `run` is built from. The keys are per kind: these two take none of an `assign`'s.
const ACTION_KEYS: [&str; 7] = ["type", "title", "prompt", "workflow", "task", "ticket", "cwd"];

#[derive(Deserialize, Serialize, Clone, Debug)]
pub struct Turn {
    /// `user` or `bot`.
    pub from: String,
    pub text: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct ReadLine {
    pub tool: String,
    pub count: u32,
    pub keys: Vec<String>,
}

#[derive(Serialize, Debug)]
pub struct BotAnswer {
    pub reply: String,
    pub actions: Vec<Value>,
    pub dropped: u32,
    /// Proposals of a kind that is not allowed here.
    pub unknown: u32,
    pub reads: Vec<ReadLine>,
    pub seen: Vec<BotSeen>,
    pub files: bool,
    pub host: &'static str,
}

#[derive(Serialize)]
pub struct BotState {
    pub state: &'static str,
}

/// The host of this machine that answers `bot.read`; `None` for a call that did not get an answer.
struct Host<'a> {
    read: &'a dyn Fn(BotRead) -> Option<BotReadOk>,
    filter: &'a dyn Fn(Vec<String>) -> Option<BotFilterOk>,
}

struct Ask {
    turn: String,
    message: String,
    conversation: Vec<Turn>,
    repos: Vec<String>,
    files: bool,
    /// Whether the host takes a card of the bot, so that an `assign` may be proposed.
    cards: bool,
}

/// Why the texts did not come back filtered.
enum Unfiltered {
    Unread,
    Failed,
    TooLarge,
}

fn cancelled() -> String {
    tr("Đã hủy.", "Cancelled.")
}

fn not_ready() -> String {
    tr("Host chưa sẵn sàng. Thử lại sau.", "The host is not ready. Try again later.")
}

fn unread() -> String {
    tr("Host chưa đọc được các giá trị cần che nên bot chưa trả lời. Thử lại sau.", "The host could not read the values it has to hide, so the bot did not answer. Try again later.")
}

fn error_unread() -> String {
    tr("Claude báo lỗi và chưa đọc được nội dung lỗi.", "Claude reported an error and its text could not be read.")
}

/// The one way a text leaves or reaches the model. A host with no `bot.read` (`None`) has no filter: nothing of it is added, and the
/// app's texts go as they are.
fn filtered(host: Option<&Host>, texts: Vec<String>) -> Result<Vec<String>, Unfiltered> {
    let Some(host) = host else { return Ok(texts) };
    if texts.iter().map(String::len).sum::<usize>() > FILTER_MAX {
        return Err(Unfiltered::TooLarge);
    }
    let sent = texts.len();
    match (host.filter)(texts) {
        Some(BotFilterOk { state, texts: Some(out) }) if state == "ok" && out.len() == sent => Ok(out),
        Some(BotFilterOk { state, .. }) if state == "unread" => Err(Unfiltered::Unread),
        _ => Err(Unfiltered::Failed),
    }
}

/// The newest whole turns that fit: the page cuts them too.
fn newest(mut turns: Vec<Turn>) -> Vec<Turn> {
    turns.retain(|t| t.from == "user" || t.from == "bot");
    let mut bytes = 0;
    let kept = turns.iter().rev().take(TURNS_MAX).take_while(|t| {
        bytes += t.text.len();
        bytes <= CONVERSATION_MAX
    });
    let from = turns.len() - kept.count();
    turns.split_off(from)
}

/// What `claude` failed with, for the page: its own text only through the filter, and cut after it.
fn failed(host: Option<&Host>, why: Fail) -> String {
    match why {
        Fail::App(text) => text,
        Fail::Claude(_) if host.is_none() => error_unread(),
        Fail::Claude(text) => match filtered(host, vec![text]).ok().and_then(|mut out| out.pop()) {
            Some(text) => text.chars().take(ERROR_CHARS).collect(),
            None => error_unread(),
        },
    }
}

/// Why a proposal is no card.
#[derive(Debug, PartialEq)]
enum NoCard {
    /// The filter does not give every string back as it was.
    Dropped,
    /// A kind, or a kind of target, that is not allowed here.
    Unknown,
}

/// The proposal built again from the keys of its kind. The kind is judged first, and then every string of it goes through the filter.
fn card(host: Option<&Host>, cards: bool, action: &Value) -> Result<Value, NoCard> {
    let word = |v: Option<&Value>| v.and_then(Value::as_str).unwrap_or_default().to_string();
    let unchanged = |texts: Vec<String>| filtered(host, texts.clone()).ok().filter(|out| *out == texts).ok_or(NoCard::Dropped);
    match action.get("type").and_then(Value::as_str) {
        Some("task" | "run") => {
            let strings: Vec<(&str, String)> = ACTION_KEYS.iter().filter_map(|k| Some((*k, action.get(k)?.as_str()?.to_string()))).collect();
            unchanged(strings.iter().map(|(_, v)| v.clone()).collect())?;
            Ok(Value::Object(strings.into_iter().map(|(k, v)| (k.to_string(), Value::from(v))).collect::<Map<_, _>>()))
        }
        // an id that is missing goes as an empty text: the page has read no such record
        Some("assign") if cards => {
            let to = action.get("to");
            let kind = word(to.and_then(|t| t.get("kind")));
            if !["agent", "team", "use"].contains(&kind.as_str()) {
                return Err(NoCard::Unknown);
            }
            let (item, id, mut reason) = (word(action.get("item")), word(to.and_then(|t| t.get("id"))), word(action.get("reason")));
            unchanged(vec![item.clone(), kind.clone(), id.clone(), reason.clone()])?;
            reason.truncate(reason.floor_char_boundary(REASON_MAX));
            Ok(json!({ "type": "assign", "item": item, "to": { "kind": kind, "id": id }, "reason": reason }))
        }
        _ => Err(NoCard::Unknown),
    }
}

/// The arguments the model wrote, built again from `ARG_KEYS`: a key that is not on it is left out, and an empty text or a value of
/// another kind goes as `null`.
fn args_of(args: Option<&Value>) -> Value {
    let Some(args) = args.and_then(Value::as_object) else { return Value::Null };
    let known = |key: &str, value: &Value| if key == "limit" { value.is_u64() } else { value.as_str().is_some_and(|s| !s.is_empty()) };
    Value::Object(ARG_KEYS.iter().filter_map(|key| args.get(*key).map(|v| (key.to_string(), if known(key, v) { v.clone() } else { Value::Null }))).collect())
}

/// Runs `claude` once on its input, with the tools it may ask for.
type Model<'a> = dyn Fn(&str, &[&str]) -> Result<Value, Fail> + 'a;

/// The message from the host's reads to the checked answer. `stopped` says the owner asked to stop, and is looked at before every
/// read, every process and the answer.
fn run(ask: Ask, host: Option<&Host>, model: &Model, stopped: &dyn Fn() -> bool) -> Result<BotAnswer, String> {
    if ask.message.len() > MESSAGE_MAX {
        return Err(tr("Tin nhắn dài quá 192 KiB.", "The message is over 192 KiB."));
    }
    let go_on = || if stopped() { Err(cancelled()) } else { Ok(()) };
    let (mut lines, mut seen, mut once) = (vec![], vec![], HashSet::new());
    // what an answer of the host adds to what the page is told: only an `ok` one was read
    let mut note = |tool: &str, read: &BotReadOk| {
        if read.outcome == "ok" {
            lines.push(ReadLine { tool: tool.into(), count: read.count, keys: read.keys.clone() });
            seen.extend(read.seen.iter().filter(|s| once.insert((*s).clone())).cloned());
        }
    };
    let call = |host: &Host, tool: &str, args: Value| (host.read)(BotRead { tool: tool.into(), args, repos: ask.repos.clone(), turn: ask.turn.clone() }).ok_or_else(not_ready);

    let (mut overview, mut offered) = (Value::Null, vec![]);
    go_on()?;
    if let Some(host) = host {
        let read = call(host, "overview", Value::Null)?;
        // a name both sides know
        offered = claude::BOT_TOOLS.iter().map(|(name, _)| *name).filter(|name| read.tools.iter().flatten().any(|t| t == name)).collect();
        note("overview", &read);
        match read.outcome.as_str() {
            // the message goes on without it
            "limit" => {}
            "unread" => return Err(unread()),
            _ => overview = read.answer,
        }
    }

    go_on()?;
    let mut conversation = newest(ask.conversation);
    let mut texts: Vec<String> = conversation.iter().map(|t| t.text.clone()).collect();
    texts.push(ask.message.clone());
    let mut texts = filtered(host, texts).map_err(|why| match why {
        Unfiltered::Unread => unread(),
        Unfiltered::Failed => not_ready(),
        Unfiltered::TooLarge => tr("Tin nhắn dài quá 192 KiB.", "The message is over 192 KiB."),
    })?;
    let message = texts.pop().unwrap_or_default();
    for (turn, text) in conversation.iter_mut().zip(texts) {
        turn.text = text;
    }

    let mut reads: Vec<Value> = vec![];
    let mut round = 1;
    let answer = loop {
        // a turn that could read nothing more is the last one
        let tools: &[&str] = if round < ROUNDS && reads.len() < READS_MAX { &offered } else { &[] };
        let input = json!({ "overview": overview, "conversation": conversation, "message": message, "reads": reads }).to_string();
        let mut attempt = 0;
        let answer = loop {
            go_on()?;
            match model(&input, tools) {
                Ok(answer) => break answer,
                // the proxy's passing 400 is tried again, with the same input
                Err(why) if claude::is_transient(why.text()) && attempt < RETRIES => attempt += 1,
                Err(why) => return Err(failed(host, why)),
            }
        };
        // while it asks for more, what it says and proposes is not taken
        let wanted = answer.get("reads").and_then(Value::as_array).filter(|w| !w.is_empty() && !tools.is_empty());
        let (Some(wanted), Some(host)) = (wanted, host) else { break answer };
        for read in wanted.iter().take(READS_MAX - reads.len()) {
            go_on()?;
            // a word of the model's is never sent: what is not offered is `unknown`
            let tool = offered.iter().copied().find(|t| read.get("tool").and_then(Value::as_str) == Some(t)).unwrap_or("unknown");
            let out = call(host, tool, args_of(read.get("args")))?;
            note(tool, &out);
            reads.push(json!({ "tool": tool, "answer": out.answer }));
        }
        round += 1;
    };

    go_on()?;
    let reply = answer.get("reply").and_then(Value::as_str).unwrap_or_default().to_string();
    let reply = filtered(host, vec![reply]).map_err(|why| match why {
        Unfiltered::Unread => unread(),
        Unfiltered::Failed => not_ready(),
        Unfiltered::TooLarge => tr("Câu trả lời của bot quá dài để kiểm tra.", "The bot's answer is too long to check."),
    })?;
    let proposed = answer.get("actions").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    let (mut actions, mut dropped, mut unknown) = (vec![], 0, 0);
    for action in proposed.iter().take(CARDS_MAX) {
        match card(host, ask.cards, action) {
            Ok(card) => actions.push(card),
            Err(NoCard::Dropped) => dropped += 1,
            Err(NoCard::Unknown) => unknown += 1,
        }
    }
    go_on()?;
    Ok(BotAnswer { reply: reply.into_iter().next().unwrap_or_default(), actions, dropped, unknown, reads: lines, seen, files: ask.files, host: if host.is_some() { "ok" } else { "old" } })
}

/// Called when the panel opens: the host reads the filter's values ahead of the first message. It may take as long as the host's key
/// store does.
#[tauri::command]
pub async fn bot_state(link: State<'_, HostLink>) -> Result<BotState, String> {
    let core = pty_host::local(&link, None);
    tauri::async_runtime::spawn_blocking(move || {
        let state = match core.and_then(|c| c.bot_filter(BotFilter { texts: vec![] })) {
            Ok(out) if out.state == "ok" => "ok",
            Ok(_) => "unread",
            // only the host's own list of what it can do says it is old
            Err(e) if e.code == "host_too_old" => "old",
            Err(_) => "no_host",
        };
        BotState { state }
    })
    .await
    .map_err(|e| e.to_string())
}

/// One message to the bot (Phase 7, B1). `claude` runs in a folder of its own, `<data dir>/bot`, not in a repo, and gets its input on
/// stdin. The model is the one of Settings › Ask Claude, haiku when none is set.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn bot_ask(app: AppHandle, state: State<'_, AskState>, link: State<'_, HostLink>, id: String, message: String, conversation: Vec<Turn>, mut repos: Vec<String>) -> Result<BotAnswer, String> {
    let ask = crate::config::load_config(app.clone()).ask;
    let dir = crate::state::data_dir(&app)?.join("bot");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let jobs = state.inner().clone();
    // no link: the message ends here, with no process
    let core = pty_host::local(&link, None).map_err(|_| not_ready())?;
    let old = match core.bot_ready() {
        Ok(()) => false,
        Err(e) if e.code == "host_too_old" => true,
        Err(_) => return Err(not_ready()),
    };
    let cards = !old && core.bot_cards();
    repos.retain(|r| r.len() <= PATH_MAX);
    repos.truncate(REPOS_MAX);
    tauri::async_runtime::spawn_blocking(move || {
        let model = ask.model.clone().filter(|m| !m.is_empty()).unwrap_or_else(|| "claude-haiku-5-5".into());
        let read = |a: BotRead| core.bot_read(a).ok();
        let filter = |texts: Vec<String>| core.bot_filter(BotFilter { texts }).ok();
        let host = Host { read: &read, filter: &filter };
        let files = crate::host::botread::with_read_tools(&[], &repos).1.is_some();
        let asked = |input: &str, tools: &[&str]| -> Result<Value, Fail> {
            let command = claude::bot_command(&model, ask.drop_api_key, &dir, &repos, tools, cards).map_err(Fail::App)?;
            let out = claude::run_job(&jobs, &id, command, input.to_string(), Duration::from_secs(ask.timeout_secs))?;
            claude::bot_answer(&out)
        };
        let message = Ask { turn: id.clone(), message, conversation, repos: repos.clone(), files, cards };
        run(message, (!old).then_some(&host), &asked, &|| jobs.stopped(&id))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests;
