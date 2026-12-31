//! `bot.read` and `bot.filter` (IKE-514). A read is counted, scoped, filtered, cut to size and written in the event log before its
//! answer leaves; it changes no record. `bot.filter` is the filter of a run's record for the app's own texts.
use super::bot_tools::{is_id, Body, Scope};
use super::bot_work::{Found, Want};
use super::{err, ItemDecider, Tasks};
use crate::host::redact::Filter;
use crate::host::runtime::drop_cut_words;
use crate::host::store::PATH_MAX;
use crate::host_proto::*;
use crate::lang::tr;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashSet, VecDeque};
use std::time::{Duration, Instant};

/// The tools this host offers. `overview` is the app's own: the model cannot name it.
const TOOLS: [&str; 14] = ["overview", "board.list", "item.get", "item.history", "run.list", "run.get", "run.nodes", "task.list", "task.get", "workflow.list", "assignee.options", "audit.list", "check.results", "queue.get"];
/// The tool offered only by a host that runs checks.
const CHECKS_TOOL: &str = "check.results";
/// The most records of one page of a list.
const PAGE_MAX: u64 = 50;
/// The longest answer to the model, as it is written.
const ANSWER_MAX: usize = 16 * 1024;
const REPOS_MAX: usize = 64;
const READS_A_TURN: u32 = 10;
const READS_AN_HOUR: usize = 120;
const TURNS_KEPT: usize = 64;
const HOUR: Duration = Duration::from_secs(3600);
const FILTER_TEXTS: usize = 64;
const FILTER_BYTES: usize = 256 * 1024;

/// Where a list of one message goes on from, under the name the app was given for it.
struct Cursor {
    name: String,
    tool: &'static str,
    /// The arguments the list was asked with: a cursor goes on with the same list only.
    of: String,
    place: String,
}

/// What one message has read.
#[derive(Default)]
struct Turn {
    id: String,
    reads: u32,
    overview: bool,
    cursors: Vec<Cursor>,
}

/// How many reads each of the newest messages has made, where their lists go on, and when the reads of the last hour were. Only memory.
#[derive(Default)]
pub(super) struct Reads {
    hour: VecDeque<Instant>,
    turns: VecDeque<Turn>,
}

impl Reads {
    /// Counts one read, or refuses it: over 10 reads or a second `overview` for the turn, or over 120 in the hour.
    pub(super) fn take(&mut self, turn: &str, overview: bool, now: Instant) -> bool {
        while self.hour.front().is_some_and(|at| now.saturating_duration_since(*at) >= HOUR) {
            self.hour.pop_front();
        }
        let at = self.turns.iter().position(|t| t.id == turn).unwrap_or_else(|| {
            if self.turns.len() == TURNS_KEPT {
                self.turns.pop_front();
            }
            self.turns.push_back(Turn { id: turn.into(), ..Default::default() });
            self.turns.len() - 1
        });
        let full = self.hour.len() >= READS_AN_HOUR;
        let Some(t) = self.turns.get_mut(at) else { return false };
        if full || if overview { t.overview } else { t.reads >= READS_A_TURN } {
            return false;
        }
        if overview {
            t.overview = true;
        } else {
            t.reads += 1;
        }
        self.hour.push_back(now);
        true
    }

    /// The name of `place` for this turn's list `tool` of `of`: the same place has the same name.
    fn cursor(&mut self, turn: &str, tool: &'static str, of: &str, place: &str) -> Option<String> {
        let t = self.turns.iter_mut().find(|t| t.id == turn)?;
        if let Some(c) = t.cursors.iter().find(|c| c.tool == tool && c.of == of && c.place == place) {
            return Some(c.name.clone());
        }
        let name = format!("c{}", t.cursors.len() + 1);
        t.cursors.push(Cursor { name: name.clone(), tool, of: of.into(), place: place.into() });
        Some(name)
    }

    fn place(&self, turn: &str, name: &str, tool: &str, of: &str) -> Option<String> {
        let t = self.turns.iter().find(|t| t.id == turn)?;
        t.cursors.iter().find(|c| c.name == name && c.tool == tool && c.of == of).map(|c| c.place.clone())
    }
}

/// The arguments of a tool. A key that is not one of these makes them invalid, and `null` is as good as absent.
#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Args {
    id: Option<String>,
    status: Option<String>,
    state: Option<String>,
    after: Option<String>,
    limit: Option<u64>,
    item: Option<String>,
    repo: Option<String>,
}

/// What `tool` is asked for, and the text that names its list; `None` for arguments the tool does not take.
fn wanted(tool: &str, args: &Value) -> Option<(Want, Option<String>, String)> {
    let a: Args = match args {
        Value::Null => Args::default(),
        Value::Object(_) => serde_json::from_value(args.clone()).ok()?,
        _ => return None,
    };
    let takes: &[&str] = match tool {
        "board.list" => &["status", "after", "limit"],
        "run.list" | "task.list" => &["state", "after", "limit"],
        "item.history" => &["id", "after", "limit"],
        "item.get" | "run.get" | "run.nodes" | "task.get" => &["id"],
        "audit.list" => &["item", "after", "limit"],
        CHECKS_TOOL => &["repo"],
        _ => &[],
    };
    let given = [("id", a.id.is_some()), ("status", a.status.is_some()), ("state", a.state.is_some()), ("after", a.after.is_some()), ("limit", a.limit.is_some()), ("item", a.item.is_some()), ("repo", a.repo.is_some())];
    if given.iter().any(|(key, there)| *there && !takes.contains(key)) {
        return None;
    }
    let id = match a.id.or(a.item) {
        Some(id) if is_id(&id) => id,
        None if !takes.contains(&"id") => String::new(),
        _ => return None,
    };
    let repo = match a.repo {
        Some(repo) if !repo.is_empty() && repo.len() <= PATH_MAX => repo,
        None if !takes.contains(&"repo") => String::new(),
        _ => return None,
    };
    let state = match (tool, a.status.as_deref().or(a.state.as_deref())) {
        (_, None) => None,
        ("board.list", Some(s)) => Some(ItemStatus::parse(s)?.as_str()),
        ("run.list", Some(s)) => Some(RunState::parse(s)?.as_str()),
        (_, Some(s)) => Some(TaskObserved::parse(s)?.as_str()),
    };
    let limit = match a.limit {
        None => PAGE_MAX,
        Some(n) if (1..=PAGE_MAX).contains(&n) => n,
        _ => return None,
    };
    let of = format!("{id}/{}", state.unwrap_or_default());
    Some((Want { id, state, after: None, limit: limit as usize, repo }, a.after, of))
}

#[derive(Serialize)]
struct Frame {
    origin: &'static str,
    tool: &'static str,
    outcome: &'static str,
    cut: bool,
    hidden: bool,
    /// There in every list, `null` at its end.
    #[serde(skip_serializing_if = "Option::is_none")]
    next: Option<Option<String>>,
    untrusted: Value,
}

fn length(v: &impl Serialize) -> usize {
    serde_json::to_string(v).map_or(usize::MAX, |s| s.len())
}

fn offered(tool: &str) -> Option<Vec<String>> {
    (tool == TOOLS[0]).then(|| TOOLS.map(String::from).to_vec())
}

/// The answer of a read that gives nothing: the same bytes whatever was asked for.
fn refused(tool: &'static str, outcome: &'static str) -> BotReadOk {
    let answer = json!({ "origin": "host", "tool": tool, "outcome": outcome });
    BotReadOk { outcome: outcome.into(), count: 0, bytes: length(&answer) as u32, keys: vec![], seen: vec![], answer, tools: offered(tool) }
}

/// The answer of what was found, at most `ANSWER_MAX` long: whole records are left out until it fits. `cursor` names the place a
/// list goes on from.
fn fit(tool: &'static str, mut body: Box<dyn Body>, hidden: bool, cursor: impl FnOnce(&str) -> Option<String>) -> BotReadOk {
    let mut cut = false;
    let size = |body: &dyn Body, cut: bool| {
        // the name of a cursor is not longer than this
        let next = body.next().map(|place| place.map(|_| "c000".to_string()));
        length(&Frame { origin: "host", tool, outcome: "ok", cut, hidden, next, untrusted: body.value() })
    };
    let mut over = size(body.as_ref(), cut).saturating_sub(ANSWER_MAX);
    while over > 0 {
        cut = true;
        // the margin covers a list that lost its only row, which had no comma
        let mut left = over + 16;
        while left > 0 {
            let Some(gone) = body.pop() else { return refused(tool, "unavailable") };
            left = left.saturating_sub(gone);
        }
        over = size(body.as_ref(), cut).saturating_sub(ANSWER_MAX);
    }
    let next = body.next().map(|place| place.and_then(|p| cursor(&p)));
    let answer = serde_json::to_value(Frame { origin: "host", tool, outcome: "ok", cut, hidden, next, untrusted: body.value() }).unwrap_or(Value::Null);
    let mut seen = vec![];
    body.seen(&mut seen);
    let mut once = HashSet::new();
    seen.retain(|s| once.insert(s.clone()));
    BotReadOk { outcome: "ok".into(), count: body.count() as u32, bytes: length(&answer) as u32, keys: body.keys(), seen, answer, tools: offered(tool) }
}

fn invalid() -> ErrorBody {
    err(ErrorCode::InvalidArgs, tr("yêu cầu của bot không hợp lệ", "the bot's request is not valid"))
}

impl Tasks {
    /// One read for the bot. An error is only for a request the app itself made wrong; every other refusal is an answer.
    pub fn bot_read(&self, a: &BotRead, by: &ItemDecider) -> Result<BotReadOk, ErrorBody> {
        self.item_check(by, false)?;
        if a.repos.len() > REPOS_MAX || a.repos.iter().any(|r| r.len() > PATH_MAX) || !is_id(&a.turn) {
            return Err(invalid());
        }
        // a host that runs no check has no check results: there the name is as unknown as any
        let off = self.checks_off();
        // a word of the model's is never kept: what is not on the list is `unknown`, in the answer and in the log
        let tool = TOOLS.into_iter().find(|t| *t == a.tool && !(off && *t == CHECKS_TOOL)).unwrap_or("unknown");
        let out = self.bot_answer(a, tool, by);
        // an id is kept of a read that was answered, else the fixed word
        let given = ["id", "item"].into_iter().find_map(|key| a.args.get(key).filter(|v| !v.is_null()));
        let asked = given.map(|v| v.as_str().filter(|s| out.outcome == "ok" && is_id(s)).unwrap_or("invalid"));
        // an `ok` answer is given only with its line in the log
        let line = json!({ "tool": tool, "id": asked, "outcome": out.outcome, "count": out.count, "bytes": out.bytes, "turn": a.turn });
        let written = self.log.append(None, "agent.tool_read", line).is_ok();
        let mut out = if written || out.outcome != "ok" { out } else { refused(tool, "unavailable") };
        if off && let Some(tools) = &mut out.tools {
            tools.retain(|t| t != CHECKS_TOOL);
        }
        Ok(out)
    }

    fn reads(&self) -> std::sync::MutexGuard<'_, Reads> {
        self.bot.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn bot_answer(&self, a: &BotRead, tool: &'static str, by: &ItemDecider) -> BotReadOk {
        if !self.reads().take(&a.turn, tool == TOOLS[0], Instant::now()) {
            return refused(tool, "limit");
        }
        let Some((mut want, after, of)) = wanted(tool, &a.args).filter(|_| TOOLS.contains(&tool)) else { return refused(tool, "invalid") };
        if let Some(after) = after {
            let Some(place) = self.reads().place(&a.turn, &after, tool, &of) else { return refused(tool, "invalid") };
            want.after = Some(place);
        }
        let Some(filter) = self.filter_out() else { return refused(tool, "unread") };
        match self.bot_found(tool, &want, &a.repos, &filter, by) {
            Ok(Some((body, hidden))) => fit(tool, body, hidden, |place| self.reads().cursor(&a.turn, tool, &of, place)),
            Ok(None) => refused(tool, "not_found"),
            // a record that went away between two reads is as good as one that was never there
            Err(e) if e.code == ErrorCode::NotFound => refused(tool, "not_found"),
            Err(_) => refused(tool, "unavailable"),
        }
    }

    fn bot_found(&self, tool: &str, want: &Want, repos: &[String], filter: &Filter, by: &ItemDecider) -> Result<Found, ErrorBody> {
        let mut scope = Scope::new(repos);
        match tool {
            CHECKS_TOOL => return self.bot_check_results(&want.repo, repos, &mut scope, filter, by),
            "assignee.options" => return self.bot_options(&mut scope, filter, by),
            t if t != TOOLS[0] => return self.bot_work(tool, want, &mut scope, filter),
            _ => {}
        }
        let (overview, hidden) = self.bot_overview(repos, &mut scope, filter)?;
        Ok(Some((Box::new(overview), hidden)))
    }

    /// The app's own texts through the filter, in the same order; an empty or blank one comes back as it was.
    pub fn bot_filter(&self, a: &BotFilter, by: &ItemDecider) -> Result<BotFilterOk, ErrorBody> {
        self.item_check(by, false)?;
        if a.texts.len() > FILTER_TEXTS || a.texts.iter().map(String::len).sum::<usize>() > FILTER_BYTES {
            return Err(invalid());
        }
        let Some(filter) = self.filter_out() else { return Ok(BotFilterOk { state: "unread".into(), texts: None }) };
        let one = |t: &String| if t.trim().is_empty() { t.clone() } else { filter.tail(&drop_cut_words(t), 0) };
        Ok(BotFilterOk { state: "ok".into(), texts: Some(a.texts.iter().map(one).collect()) })
    }
}
