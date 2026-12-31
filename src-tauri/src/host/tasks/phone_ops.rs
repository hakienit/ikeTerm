//! What the phone bot proposes and how a code decides it (Phase 7, C2; docs/p7-phone-bot-spec.md section 6; Linear IKE-187).
//!
//! No channel in here: the functions take text and give text, and the name of the channel for `decided_by`, so Discord and the phone web page
//! (D2) both call them. Approval is a code the host checks, never the model: a proposal is a row of `api_requests` (so the app shows it too), the
//! host writes the message the user reads, and a code names one proposal, once, for 30 minutes. Nothing here may panic: a release build aborts.
use super::switch::{is_stop_text, unread_text};
use super::{err, from_store, stopped_text, StartError, Tasks};
use crate::host::runtime::claude::sandbox;
use crate::host::store::{Approved, Decider};
use crate::host::store::{Owner, PHONE_TOKEN};
use crate::host::time::iso;
use crate::host_proto::*;
use crate::lang::tr;
use serde_json::{json, Value};
use std::time::{Duration, Instant, SystemTime};

/// Proposals that may wait at once (as for an API token).
const PENDING_MAX: usize = 20;
const CODE_TTL: Duration = Duration::from_secs(30 * 60);
/// What Discord takes of one message, in UTF-16 units: a card with a code is never cut.
pub(super) const CARD_MAX: usize = 2000;
const TITLE_MAX: usize = 200;
const PROMPT_MAX: usize = 128 * 1024;
const RUN_TASK_MAX: usize = 16 * 1024;
pub(super) const MAX_ACTIONS: usize = 3;
const DIRS_MAX: usize = 50;

/// A proposal that passed the checks: what the user would approve.
#[derive(Debug, Clone, PartialEq)]
pub enum Action {
    Task { title: String, prompt: String, cwd: String },
    Run { workflow: String, task: String, ticket: String, cwd: String },
}

impl Action {
    pub fn kind(&self) -> &'static str {
        match self {
            Action::Task { .. } => "task",
            Action::Run { .. } => "run",
        }
    }

    /// What `api_requests` holds of it: the body of `POST /v1/tasks` or `POST /v1/runs`.
    pub fn body(&self) -> Value {
        match self {
            Action::Task { title, prompt, cwd } => json!({ "title": title, "prompt": prompt, "cwd": cwd }),
            Action::Run { workflow, task, ticket, cwd } => json!({ "workflow": workflow, "task": task, "ticket": ticket, "cwd": cwd }),
        }
    }
}

fn text(p: &Value, key: &str) -> String {
    p[key].as_str().map(|s| s.trim().to_string()).unwrap_or_default()
}

/// One proposal of the model checked against what the host knows: an action, or why not. The same rules as `checkProposal` of `bot.ts`
/// (`src/lib/bot.cases.json` runs on both). The reason holds no word of the model's.
pub fn check_proposal(p: &Value, dirs: &[String], workflows: &[String]) -> Result<Action, String> {
    let cwd = text(p, "cwd");
    if !dirs.contains(&cwd) {
        return Err("the folder is not one the phone may use".into());
    }
    match p["type"].as_str() {
        Some("task") => {
            let (title, prompt) = (text(p, "title"), text(p, "prompt"));
            if title.is_empty() || title.len() > TITLE_MAX {
                return Err("a task needs a title of at most 200 bytes".into());
            }
            if prompt.is_empty() || prompt.len() > PROMPT_MAX {
                return Err("a task needs a prompt of at most 128 KiB".into());
            }
            Ok(Action::Task { title, prompt, cwd })
        }
        Some("run") => {
            let (workflow, task, ticket) = (text(p, "workflow"), text(p, "task"), text(p, "ticket"));
            if !workflows.contains(&workflow) {
                return Err("there is no such workflow".into());
            }
            if task.is_empty() || task.len() > RUN_TASK_MAX {
                return Err("a run needs a job of at most 16 KiB".into());
            }
            if ticket.len() > TITLE_MAX {
                return Err("a ticket is at most 200 bytes".into());
            }
            Ok(Action::Run { workflow, task, ticket, cwd })
        }
        _ => Err("a proposal is a task or a run".into()),
    }
}

/// A character that reorders what is read or shows nothing: the direction marks and overrides, the Arabic letter mark, the zero-width
/// characters, the invisible format characters (soft hyphen, joiners and fillers, invisible operators, line and paragraph separators), the
/// variation selectors and the tag characters (IKE-275, review M1). A closed list: `is_control` is only the Cc characters.
fn hidden(c: char) -> bool {
    matches!(
        c,
        '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{200e}' | '\u{200f}' | '\u{061c}' | '\u{200b}'..='\u{200d}' | '\u{2060}' | '\u{feff}'
            | '\u{e0000}'..='\u{e007f}' | '\u{fe00}'..='\u{fe0f}' | '\u{e0100}'..='\u{e01ef}' | '\u{00ad}' | '\u{034f}' | '\u{115f}' | '\u{1160}'
            | '\u{3164}' | '\u{ffa0}' | '\u{180e}' | '\u{2061}'..='\u{2064}' | '\u{206a}'..='\u{206f}' | '\u{2028}' | '\u{2029}'
    )
}

/// A text Discord shows as it is written: no backtick (it would end the code block), no control character but a new line, and none that
/// hides or reorders what is read.
pub(super) fn shown_as_written(s: &str) -> bool {
    s.chars().all(|c| c != '`' && (!c.is_control() || c == '\n') && !hidden(c))
}

fn strings_shown_as_written(body: &Value) -> bool {
    match body {
        Value::String(s) => shown_as_written(s),
        Value::Array(a) => a.iter().all(strings_shown_as_written),
        Value::Object(m) => m.iter().all(|(k, v)| shown_as_written(k) && strings_shown_as_written(v)),
        _ => true,
    }
}

/// The one check of what a card or the phone page may show whole (IKE-275): every string of the body is shown as written, and the fields
/// a card puts on a line of their own (title, ticket, workflow, cwd) hold no new line or control character, which could put a line that is
/// not the host's above the real ones. A card gets a code only when it passes, the page approves only what passes, and the host checks it
/// again when it decides.
pub(super) fn body_shown_as_written(body: &Value) -> bool {
    strings_shown_as_written(body) && ["title", "ticket", "workflow", "cwd"].iter().all(|k| body.get(k).and_then(Value::as_str).is_none_or(|s| !s.chars().any(char::is_control)))
}

pub(super) fn units(s: &str) -> usize {
    s.encode_utf16().count()
}

/// How a run the phone approves starts when the app never set it: read only, and the limits of the Run workflow dialog's default
/// (`settingsArgs` of `src/lib/workflows.ts`; `bot.cases.json` holds both).
pub fn default_start() -> PhoneStart {
    let words = |w: &[&str]| w.iter().map(|x| x.to_string()).collect::<Vec<_>>();
    PhoneStart {
        permissions: Some(PermissionsArg { mode: None, allow: words(&["Read", "Grep", "Glob"]), deny: words(&["Bash", "Edit", "Write", "NotebookEdit"]) }),
        limits: Some(LimitsArg { max_turns: Some(25), max_budget_usd: None, max_seconds: Some(600) }),
        model: None,
        effort: None,
    }
}

/// What a person reads of how a run would go.
pub(super) fn how(s: &PhoneStart) -> String {
    let p = s.permissions.clone().unwrap_or_default();
    let level = if p.mode.as_deref() == Some("acceptEdits") && p.allow.iter().any(|a| a.starts_with("Bash(")) {
        tr("sửa tệp và chạy lệnh đã liệt kê", "edit files and run the commands listed")
    } else if p.mode.as_deref() == Some("acceptEdits") {
        tr("sửa tệp, không chạy lệnh", "edit files, no commands")
    } else {
        tr("chỉ đọc", "read only")
    };
    let l = s.limits.clone().unwrap_or_default();
    tr(format!("{level}, tối đa {} lượt, {} giây", l.max_turns.unwrap_or(25), l.max_seconds.unwrap_or(600)), format!("{level}, at most {} turns, {} s", l.max_turns.unwrap_or(25), l.max_seconds.unwrap_or(600)))
}

/// What a phone says above a run to approve when the host's agents are not fenced (IKE-228): that an agent may approve its own steps, or,
/// with "only fenced runs" on, that the host will refuse the run. None when they are fenced.
pub(super) fn unfenced_note(s: &SandboxState) -> Option<String> {
    if sandbox::fences(s) {
        return None;
    }
    let why = if s.set.off {
        tr("sandbox đang tắt trong Cài đặt › Agent", "the sandbox is off in Settings › Agent")
    } else {
        match s.missing.as_deref() {
            Some("windows") => tr("Windows không có sandbox", "Windows has no sandbox"),
            Some("bubblewrap") => tr("máy thiếu bubblewrap hoặc AppArmor chặn nó", "this machine has no bubblewrap, or AppArmor blocks it"),
            Some("socat") => tr("máy thiếu socat", "this machine has no socat"),
            Some("userns") => tr("AppArmor của máy chặn user namespace mà sandbox cần", "this machine's AppArmor blocks the user namespace the sandbox needs"),
            _ => tr("hệ điều hành không có sandbox", "the operating system has no sandbox"),
        }
    };
    Some(if s.set.only_fenced {
        tr(format!("Cảnh báo: host sẽ từ chối lần chạy tác tử ({why}), vì nó chỉ chạy khi có hàng rào."), format!("Warning: the host will refuse agent runs ({why}): it only runs when fenced."))
    } else if !s.set.allow_unfenced {
        // IKE-271: the approval is refused, so the card says where it is done instead of offering it
        tr(
            format!("Cảnh báo: host không rào được lần chạy ({why}), nên nó không bắt đầu từ điện thoại. Duyệt trên máy tính (Agents › Task)."),
            format!("Warning: the host cannot fence a run ({why}), so it does not start one from the phone. Approve it on the computer (Agents › Task)."),
        )
    } else {
        tr(format!("Cảnh báo: host chạy tác tử không có hàng rào ({why}). Tác tử có thể tự duyệt bước của chính nó."), format!("Warning: the host runs agents unfenced ({why}). An agent can approve its own steps."))
    })
}

/// The message the user reads for one proposal, all of it in a code block, with where it is approved and the code that rejects it. A run
/// has `warn` above it (`unfenced_note`); a task does not, since approving it runs nothing. `page`: the phone page may approve it, so the
/// line names it; else only the app (IKE-275: the chat never approves).
pub(super) fn card(a: &Action, code: &str, start: &PhoneStart, warn: Option<&str>, page: bool) -> String {
    let body = match a {
        Action::Task { title, prompt, cwd } => format!("{title}\n{cwd}\n\n{prompt}"),
        Action::Run { workflow, task, ticket, cwd } => {
            let t = if ticket.is_empty() { String::new() } else { format!(" ({ticket})") };
            format!("{workflow}{t}\n{cwd}\n{}\n\n{task}", how(start))
        }
    };
    let head = match a {
        Action::Task { .. } => tr("Đề xuất task:", "Task proposed:"),
        Action::Run { .. } => tr("Đề xuất chạy quy trình:", "Run of a workflow proposed:"),
    };
    let warn = match (a, warn) {
        (Action::Run { .. }, Some(w)) => format!("{w}\n"),
        _ => String::new(),
    };
    let line = match page {
        true => tr(format!("Duyệt: tab Tình hình của trang điện thoại (nhập PIN) hoặc ikeTerm › Agents › Task  ·  từ chối {code}"), format!("Approve: the Overview tab of the phone page (PIN) or ikeTerm › Agents › Task  ·  reject {code}")),
        false => tr(format!("Duyệt: ikeTerm › Agents › Task  ·  từ chối {code}"), format!("Approve: ikeTerm › Agents › Task  ·  reject {code}")),
    };
    format!("{warn}{head}\n```\n{body}\n```\n{line}")
}

/// A proposal in a few words for the bot: what it is, as the host filed it.
pub(super) fn gist(kind: &str, body: &Value) -> String {
    gist_out(kind, body, &|t| Some(t.to_string())).unwrap_or_default()
}

/// `gist` with its text through `out`, asked before the text is cut.
pub(super) fn gist_out(kind: &str, body: &Value, out: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    let b = |k: &str| body.get(k).and_then(Value::as_str).unwrap_or_default();
    let what = if kind == "task" { format!("task \"{}\"", b("title")) } else { format!("run of {}: {}", b("workflow"), b("task")) };
    Some(out(&what)?.chars().take(150).collect())
}

/// One message to send the phone. `code` is set on a card only, by the host: a Discord client shows buttons for it (C4), never for words
/// the model wrote, which can hold a code since a spoken one reached it (C3).
pub(super) struct Said {
    pub(super) text: String,
    pub(super) code: Option<String>,
}

impl From<String> for Said {
    fn from(text: String) -> Said {
        Said { text, code: None }
    }
}

/// Lower case, without the combining marks that follow a letter: what a phone keyboard sends of "Duyệt" in either form compares equal.
fn fold(s: &str) -> String {
    s.to_lowercase().chars().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).collect()
}

/// What a chat message asks of the host, typed words the model never sees (IKE-275). `Approve` only gets a pointer to where approval is done:
/// the chat never approves, so its code is dropped and never looked up. `Stop(None)` and `List` list what runs; `Stop(Some(n))` stops number `n`.
#[derive(Debug, PartialEq)]
pub(super) enum Command {
    Approve,
    Reject(Option<String>),
    Stop(Option<String>),
    List,
}

/// The first word of a stop command read with its horn: lower case, and only `ừ` (the horn with the grave: precomposed, or `u`/`ư` with
/// U+031B and U+0300 in either order, or a mix) becomes `ừ`; every other letter stays as it is, so `dưng`, `dứng`, `dựng` and the like are
/// not `dừng`, and the other combining marks do not count. `dừng` and `stop` are what stops; `dung`, `dùng` and the rest are not (they are
/// how "đúng" and "dùng" are typed without marks).
fn horn_fold(s: &str) -> String {
    let marks = |c: char| ('\u{300}'..='\u{36f}').contains(&c);
    let chars: Vec<char> = s.to_lowercase().chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        i += 1;
        if marks(c) {
            continue;
        }
        let mut end = i;
        while end < chars.len() && marks(chars[end]) {
            end += 1;
        }
        let after = &chars[i..end];
        let tone: Vec<char> = after.iter().copied().filter(|m| *m != '\u{31b}').collect();
        let horn = c != 'u' || after.contains(&'\u{31b}');
        let grave = (c == 'ừ' && tone.is_empty()) || (matches!(c, 'u' | 'ư') && tone == ['\u{300}']);
        out.push(if grave && horn { 'ừ' } else { c });
        i = end;
    }
    out
}

/// A command message: `None` when it is a sentence for the model. A longer message than the word and one token is no command.
pub(super) fn command_of(text: &str) -> Option<Command> {
    let t = text.trim();
    let mut parts = t.split_whitespace();
    let first = parts.next()?;
    let rest: Vec<&str> = parts.collect();
    if matches!(horn_fold(first).as_str(), "dừng" | "stop") {
        // a number stops that item; a word that is no number ("dừng lại") is the list
        return (rest.len() <= 1).then(|| Command::Stop(rest.first().filter(|n| n.bytes().all(|b| b.is_ascii_digit())).map(|n| n.to_string())));
    }
    // no horn: only the list, and only the bare word
    if first.to_lowercase() == "dung" {
        return rest.is_empty().then_some(Command::List);
    }
    let t = fold(t);
    // both spellings: the precomposed letters stay as they are when the marks are dropped
    let words: [(&[&str], bool); 2] = [(&["duyet", "duyệt", "approve"], true), (&["tu choi", "từ chối", "reject"], false)];
    for (list, approve) in words {
        for w in list {
            let Some(rest) = t.strip_prefix(w) else { continue };
            if !(rest.is_empty() || rest.starts_with(char::is_whitespace)) {
                continue;
            }
            let tokens: Vec<&str> = rest.split_whitespace().collect();
            // a code with words after it ("duyệt 482913 nhé") is a command too: a code never goes to the model
            let coded = tokens.first().is_some_and(|c| c.len() <= 12 && c.bytes().all(|b| b.is_ascii_digit()));
            if tokens.len() <= 1 || coded {
                return Some(if approve { Command::Approve } else { Command::Reject(tokens.first().map(|c| c.to_string())) });
            }
        }
    }
    None
}

/// How many chat commands the host answers in one window, and how long the window is (IKE-275).
const COMMANDS_MAX: u32 = 10;
const COMMAND_WINDOW: Duration = Duration::from_secs(60);
/// How long a stop list's numbers stay good, from the last list.
const STOP_TTL: Duration = Duration::from_secs(10 * 60);
/// The most items a stop list holds.
const STOP_LIST_MAX: usize = 10;

/// One fixed window of commands: the count, and whether the notice of the limit was sent.
#[derive(Default)]
pub(super) struct Window {
    pub(super) start: Option<Instant>,
    count: u32,
    told: bool,
}

#[derive(Debug, PartialEq)]
pub(super) enum Take {
    Go,
    /// The first command over the limit in a window: one word is sent.
    Notice,
    Drop,
}

pub(super) fn take(w: &mut Window, now: Instant) -> Take {
    if w.start.is_none_or(|s| now.saturating_duration_since(s) >= COMMAND_WINDOW) {
        *w = Window { start: Some(now), count: 0, told: false };
    }
    if w.count < COMMANDS_MAX {
        w.count += 1;
        Take::Go
    } else if !w.told {
        w.told = true;
        Take::Notice
    } else {
        Take::Drop
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum StopKind {
    Run,
    Task,
}

struct StopItem {
    n: u32,
    kind: StopKind,
    id: String,
    /// The list line without its number: made once, when the number was given.
    line: String,
}

/// The numbers a stop list gave, in memory only: a restart, a pairing or a revoke drops it. A number is never reused or moved.
pub(super) struct StopWindow {
    /// When the numbers stop being good: 10 minutes after the last list.
    pub(super) until: Instant,
    next: u32,
    items: Vec<StopItem>,
}

/// Seconds since 1970 of `2026-12-02T09:00:00Z` (what `time::iso` writes), `None` when it is no such text.
fn iso_secs(s: &str) -> Option<i64> {
    let n = |r: std::ops::Range<usize>| s.get(r)?.parse::<i64>().ok();
    let (y, m, d, h, mi, se) = (n(0..4)?, n(5..7)?, n(8..10)?, n(11..13)?, n(14..16)?, n(17..19)?);
    // days from civil (Howard Hinnant)
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let days = era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468;
    Some(days * 86_400 + h * 3600 + mi * 60 + se)
}

/// "12 phút", "3 giờ", "2 ngày": minutes under an hour, else hours, else days.
fn age_of(created: &str, now: SystemTime) -> String {
    let now = now.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let mins = iso_secs(created).map(|t| (now - t).max(0) / 60).unwrap_or(0);
    match mins {
        0..=59 => tr(format!("{mins} phút"), format!("{mins} min")),
        60..=1439 => tr(format!("{} giờ", mins / 60), format!("{} h", mins / 60)),
        _ => tr(format!("{} ngày", mins / 1440), format!("{} d", mins / 1440)),
    }
}

/// A name for the list: no line break, control character, backtick or hidden character, at most 40 characters.
fn plain(s: &str) -> String {
    s.chars().filter(|c| *c != '`' && !c.is_control() && !hidden(*c)).take(40).collect()
}

fn folder_of(cwd: &str) -> String {
    let name = std::path::Path::new(cwd).file_name().map(|n| plain(&n.to_string_lossy())).unwrap_or_default();
    if name.is_empty() { "?".into() } else { name }
}

impl Tasks {
    /// What the phone may ask for and how a run starts: what the app set, else nothing allowed and read only.
    pub(super) fn phone_profile(&self) -> PhoneProfile {
        let mut p: PhoneProfile = self.store.phone_profile_get().ok().flatten().and_then(|j| serde_json::from_str(&j).ok()).unwrap_or_default();
        let d = default_start();
        p.start.permissions = p.start.permissions.or(d.permissions);
        p.start.limits = p.start.limits.or(d.limits);
        p
    }

    pub(super) fn phone_expire(&self) {
        if let Ok(n @ 1..) = self.store.phone_proposals_expire(&iso(SystemTime::now() - CODE_TTL)) {
            let _ = self.log.append(None, "phone.expired", json!({ "count": n }));
        }
    }

    pub fn phone_profile_get(&self, client: &str) -> Result<PhoneProfile, ErrorBody> {
        self.phone_must_be_on(client)?;
        Ok(self.phone_profile())
    }

    pub fn phone_profile_set(&self, a: &PhoneProfile, client: &str) -> Result<PhoneProfile, ErrorBody> {
        self.phone_must_be_on(client)?;
        let bad = |m: &str| err(ErrorCode::InvalidArgs, m);
        if a.dirs.len() > DIRS_MAX {
            return Err(bad("at most 50 folders"));
        }
        let absolute = |d: &str| {
            let path = std::path::Path::new(d);
            !d.is_empty() && d.len() <= crate::host::store::PATH_MAX && path.is_absolute() && !path.components().any(|c| matches!(c, std::path::Component::ParentDir)) && !d.chars().any(char::is_control)
        };
        if !a.dirs.iter().all(|d| absolute(d)) {
            return Err(bad("a folder is an absolute path without .. (at most 4096 bytes)"));
        }
        if let Some(v) = &a.voice {
            // the host runs these: they are files of this machine, named whole, never looked up on a PATH
            if ![Some(&v.whisper), Some(&v.model), v.ffmpeg.as_ref()].into_iter().flatten().all(|p| absolute(p) && std::path::Path::new(p).is_file()) {
                return Err(bad("whisper-cli, the model and ffmpeg are absolute paths of files on this machine"));
            }
            if v.language != "auto" && !((2..=8).contains(&v.language.len()) && v.language.bytes().all(|b| b.is_ascii_lowercase())) {
                return Err(bad("the language is auto or a code like vi"));
            }
        }
        let s = &a.start;
        if let Some(p) = &s.permissions
            && (p.mode.as_deref() == Some("bypassPermissions") || p.allow.len() > 50 || p.deny.len() > 50)
        {
            return Err(bad("the permissions are not sound"));
        }
        if let Some(l) = &s.limits
            && (l.max_turns.is_some_and(|t| !(1..=200).contains(&t)) || l.max_seconds.is_some_and(|t| !(10..=7200).contains(&t)) || l.max_budget_usd.is_some())
        {
            return Err(bad("the limits are turns 1 to 200 and seconds 10 to 7200"));
        }
        if s.effort.as_deref().is_some_and(|e| e.is_empty() || e.len() > 20 || !e.chars().all(|c| c.is_ascii_alphanumeric())) {
            return Err(bad("the effort is one plain word"));
        }
        if s.model.as_deref().is_some_and(|m| m.is_empty() || m.len() > 100 || !m.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_' | '[' | ']'))) {
            return Err(bad("the model is one plain word"));
        }
        let json = serde_json::to_string(a).map_err(|e| err(ErrorCode::Internal, e.to_string()))?;
        self.store.phone_profile_put(&json).map_err(from_store)?;
        // what the phone may start changed: the folders, and how a run starts (IKE-224)
        let p = self.phone_profile();
        let _ = self.log.append(None, "phone.profile_set", json!({ "dirs": p.dirs.len(), "permissions": p.start.permissions.as_ref().and_then(|x| x.mode.clone()), "voice": p.voice.is_some() }));
        Ok(p)
    }

    /// What the card of a proposed run says when a step of the workflow is tried again (17.9): the most one run can cost, in the words of
    /// the Desktop's approval. A workflow that cannot be read is said to be unknown, never taken for one with no retry.
    pub(super) fn retry_cost(&self, workflow: &str) -> Option<String> {
        let Ok(held) = self.workflow_held(workflow) else {
            return Some(tr("Chưa biết quy trình có bước tự thử lại hay không.", "It is not known whether the workflow has a step that tries again by itself."));
        };
        let n = held.workflow.stages.iter().flat_map(|s| &s.steps).filter_map(|p| p.retry).map(|r| r.extra).max()?.saturating_add(1);
        Some(tr(format!("Có bước tự thử lại: một lần chạy có thể tốn gấp tới {n} lần."), format!("A step here tries again by itself: one run can cost up to {n} times as much.")))
    }

    /// The messages to send the user for what the model proposed: a card with a code for each proposal that passes and fits, a note for each
    /// that is kept for the app only, and why for each that did not pass. The reasons and notes hold no word of the model's.
    /// What the model proposed, checked and filed under `owner`. Discord's get a code to type back; the phone page's are decided in the app
    /// for now (its buttons come in D2), and a code typed on the page is never read as an approval.
    #[cfg(test)]
    pub(super) fn phone_propose(&self, actions: &Value, owner: &Owner) -> Vec<Said> {
        self.phone_propose_noted(actions, owner, &mut vec![])
    }

    /// As `phone_propose`, and `notes` gets a line for each proposal of what the host did with it: filed, dropped or not filed. They go in the
    /// bot's line of the conversation, so it never believes a card waits that was never made.
    pub(super) fn phone_propose_noted(&self, actions: &Value, owner: &Owner, notes: &mut Vec<String>) -> Vec<Said> {
        let discord = owner.id == PHONE_TOKEN;
        self.phone_expire();
        let profile = self.phone_profile();
        let fence = sandbox::state(self.store.dir());
        let warn = unfenced_note(&fence);
        // where a card may say a phone approves: the page is on and unlocked, and for a run the host would not refuse it as unattended
        let page_on = self.phone_web_can_approve().is_ok();
        let workflows: Vec<String> = self.workflow_list_held().unwrap_or_default().into_iter().map(|w| w.id).collect();
        let mut out = vec![];
        for p in actions.as_array().into_iter().flatten().take(MAX_ACTIONS) {
            let action = match check_proposal(p, &profile.dirs, &workflows) {
                Ok(a) => a,
                Err(why) => {
                    notes.push(format!("[A proposal was dropped: {}]", why.to_string().chars().take(100).collect::<String>()));
                    out.push(tr(format!("Bỏ một đề xuất: {why}."), format!("A proposal was dropped: {why}.")).into());
                    continue;
                }
            };
            let page = page_on && (action.kind() == "task" || sandbox::unattended_refusal(&fence, "phone:").is_none());
            // above a run's card: the fence, then what a retry can cost
            let cost = match &action {
                Action::Run { workflow, .. } => self.retry_cost(workflow),
                Action::Task { .. } => None,
            };
            let above = [warn.clone(), cost].into_iter().flatten().collect::<Vec<_>>().join("\n");
            let above = (!above.is_empty()).then_some(above);
            let fits = body_shown_as_written(&action.body()) && units(&card(&action, "000000", &profile.start, above.as_deref(), page)) <= CARD_MAX;
            let code = if fits && discord { self.phone_new_code() } else { None };
            match self.store.phone_proposal_add(owner, action.kind(), &action.body(), code.as_deref(), PENDING_MAX) {
                Ok(Some(r)) => {
                    let _ = self.log.append(None, "phone.proposed", json!({ "request": r.id, "kind": r.kind }));
                    notes.push(format!("[Proposed {} - waiting for the user]", gist(&r.kind, &r.body)));
                    let text = match &code {
                        Some(c) => card(&action, c, &profile.start, above.as_deref(), page),
                        None if !discord => tr("Có một đề xuất chờ duyệt ở tab Tình hình, hoặc trong ikeTerm (Agents › Task).", "A proposal waits for you in the Overview tab, or in ikeTerm (Agents › Task)."),
                        None => tr(
                            "Có một đề xuất cần duyệt trong ikeTerm (Agents › Task): nó quá dài, hoặc có ký tự mà điện thoại không hiện an toàn.",
                            "A proposal waits in ikeTerm (Agents › Task): it is too long, or has characters a phone cannot show safely.",
                        ),
                    };
                    out.push(Said { text, code });
                }
                Ok(None) => {
                    notes.push("[A proposal was not filed: too many wait]".into());
                    out.push(tr("Quá nhiều đề xuất đang chờ; quyết định trong ikeTerm (Agents › Task) trước.", "Too many proposals wait; decide some in ikeTerm (Agents › Task) first.").into());
                }
                Err(_) => out.push(tr("Không lưu được đề xuất.", "The proposal could not be saved.").into()),
            }
        }
        out
    }

    /// How far what an approved proposal made has come: the state of its Task or run (`running`, `succeeded`/`done`, `failed`,
    /// `cancelled`), `None` when it is gone.
    pub(super) fn made_state(&self, r: &ApiRequest) -> Option<String> {
        let id = r.result.as_deref()?;
        let state = if r.kind == "task" { json!(self.store.task_get(id).ok().flatten()?.observed) } else { json!(self.store.wfrun_get(id).ok().flatten()?.state) };
        state.as_str().map(String::from)
    }

    /// A code no waiting proposal has.
    fn phone_new_code(&self) -> Option<String> {
        for _ in 0..10 {
            let mut b = [0u8; 4];
            getrandom::fill(&mut b).ok()?;
            let code = format!("{:06}", u32::from_le_bytes(b) % 1_000_000);
            if !self.store.phone_code_waits(&code).ok()? {
                return Some(code);
            }
        }
        None
    }

    /// The words that say where a proposal is approved, since the chat never approves (IKE-275): the page, in words only (no link, no
    /// address), when it is on, has a PIN and is not locked; the app always. The same text whatever the code, so it never tells whether
    /// a code exists.
    pub(super) fn phone_pointer(&self) -> String {
        match self.phone_web_can_approve() {
            Ok(()) => tr(
                "Chat không duyệt được. Duyệt bằng PIN ở tab Tình hình của trang điện thoại, hoặc trong ikeTerm › Agents › Task.",
                "Chat cannot approve. Approve with the PIN in the Overview tab of the phone page, or in ikeTerm › Agents › Task.",
            ),
            Err(why) => {
                let (vi, en) = match why {
                    "off" => ("Trang điện thoại đang tắt", "The phone page is off"),
                    "no_pin" => ("Trang điện thoại chưa đặt PIN", "The phone page has no PIN"),
                    _ => ("Trang điện thoại đang khóa duyệt", "The phone page is locked"),
                };
                tr(format!("Chat không duyệt được. {vi}: duyệt trong ikeTerm › Agents › Task."), format!("Chat cannot approve. {en}: approve in ikeTerm › Agents › Task."))
            }
        }
    }

    /// The limit of 10 chat commands a minute, clicks included: what to do with this one.
    fn phone_limit(&self) -> Take {
        let t = take(&mut self.phone.limit.lock().unwrap_or_else(|e| e.into_inner()), Instant::now());
        if t == Take::Notice {
            let _ = self.log.append(None, "phone.limited", json!({}));
        }
        t
    }

    /// `None` when `message` is no command (it goes to the queue, and the model); `Some(None)` when it is swallowed with no answer (over the
    /// limit); `Some(Some(answer))` with the fixed answer. Typed words of the paired account, the model never sees them. Approval is not
    /// done here: it gets the pointer. A rejection is; a stop is (see `phone_stop_list`).
    pub(super) fn phone_command(&self, message: &str) -> Option<Option<String>> {
        let cmd = command_of(message)?;
        Some(match self.phone_limit() {
            Take::Go => Some(self.phone_run_command(cmd)),
            Take::Notice => Some(tr("Nhiều lệnh quá; chờ một phút.", "Too many commands; wait a minute.")),
            Take::Drop => None,
        })
    }

    /// A click of a card's button (the Gateway has checked who clicked): the same limit. Approve gets the pointer, reject rejects. Never a stop.
    pub(super) fn phone_click(&self, approve: bool, code: &str) -> Option<String> {
        match self.phone_limit() {
            Take::Go => Some(if approve { self.phone_pointer() } else { self.phone_reject_code(Some(code)) }),
            Take::Notice => Some(tr("Nhiều lệnh quá; chờ một phút.", "Too many commands; wait a minute.")),
            Take::Drop => None,
        }
    }

    fn phone_run_command(&self, cmd: Command) -> String {
        match cmd {
            Command::Approve => self.phone_pointer(),
            Command::Reject(code) => self.phone_reject_code(code.as_deref()),
            Command::Stop(None) | Command::List => self.phone_stop_list(),
            Command::Stop(Some(n)) => self.phone_stop_number(&n),
        }
    }

    /// Rejects the waiting proposal that has `code`: the only decision the chat makes. `by` is `discord`.
    fn phone_reject_code(&self, code: Option<&str>) -> String {
        self.phone_expire();
        let Some(code) = code.filter(|c| c.len() <= 12 && c.bytes().all(|b| b.is_ascii_digit())) else {
            return tr("Gõ: từ chối 123456 (mã nằm dưới đề xuất).", "Type: reject 123456 (the code is under the proposal).");
        };
        let Ok(Some(r)) = self.store.phone_proposal_by_code(code) else {
            return tr(format!("Không có đề xuất nào mang mã {code}."), format!("No proposal has the code {code}."));
        };
        if r.state != "pending" {
            return if r.reason.as_deref() == Some("expired") { tr("Mã này đã hết hạn.", "That code has expired.") } else { tr("Đề xuất này đã được quyết định.", "That proposal is decided already.") };
        }
        self.phone_decide_request(&r, false, "discord", None).unwrap_or_else(|already| already)
    }

    /// Lists what runs on this host and can be stopped: workflow runs and Tasks outside a run, newest first, at most 10, whoever started them.
    /// Each has a number that holds for the window (10 minutes from this list) and is never reused. No title: only kind, workflow id, the
    /// repo folder's last name and the age (a title can hold a pasted secret, and nothing filters what leaves for Discord).
    fn phone_stop_list(&self) -> String {
        // (created, kind, id, line without number)
        let mut running: Vec<(String, StopKind, String, String)> = vec![];
        let now = SystemTime::now();
        let mut own: Vec<String> = vec![];
        for r in self.wfrun_list(&WfRunList { workflow: None, state: Some(RunState::Running), limit: Some(50) }).unwrap_or_default() {
            let cwd = self.store.task_get(&r.task_id).ok().flatten().map(|t| t.cwd).unwrap_or_default();
            let line = tr(format!("Quy trình {} · {} · {}", plain(&r.workflow_id), folder_of(&cwd), age_of(&r.created_at, now)), format!("Run {} · {} · {}", plain(&r.workflow_id), folder_of(&cwd), age_of(&r.created_at, now)));
            own.push(r.task_id.clone());
            running.push((r.created_at.clone(), StopKind::Run, r.id.clone(), line));
        }
        for t in self.store.task_list(Some(TaskObserved::Running), 50, None).unwrap_or_default() {
            // a step Task is part of its run, and a run's own Task is no work of its own
            if t.run.is_some() || own.contains(&t.id) {
                continue;
            }
            running.push((t.created_at.clone(), StopKind::Task, t.id.clone(), format!("Task · {} · {}", folder_of(&t.cwd), age_of(&t.created_at, now))));
        }
        running.sort_by(|a, b| b.0.cmp(&a.0));
        running.truncate(STOP_LIST_MAX);
        let mut g = self.phone.stops.lock().unwrap_or_else(|e| e.into_inner());
        if g.as_ref().is_some_and(|w| w.until <= Instant::now()) {
            *g = None;
        }
        let w = g.get_or_insert_with(|| StopWindow { until: Instant::now() + STOP_TTL, next: 1, items: vec![] });
        w.until = Instant::now() + STOP_TTL;
        let mut shown: Vec<(u32, String)> = vec![];
        for (_, kind, id, line) in running {
            let n = match w.items.iter().find(|i| i.kind == kind && i.id == id) {
                Some(i) => i.n,
                None => {
                    let n = w.next;
                    w.next += 1;
                    w.items.push(StopItem { n, kind, id, line: line.clone() });
                    n
                }
            };
            shown.push((n, line));
        }
        shown.sort_by_key(|(n, _)| *n);
        let Some((first, _)) = shown.first() else { return tr("Không có gì đang chạy.", "Nothing is running.") };
        let list: Vec<String> = shown.iter().map(|(n, l)| format!("{n}. {l}")).collect();
        format!("{}\n{}", list.join("\n"), tr(format!("Gõ: dừng {first}"), format!("Type: stop {first}")))
    }

    /// Stops the item that has number `n` in the live window: a run with `wfrun_cancel`, a Task with `stop_asked`. The answer says it was
    /// asked, not that it happened. No fence rule, no PIN: a stop starts nothing.
    fn phone_stop_number(&self, n: &str) -> String {
        let stale = || {
            let _ = self.log.append(None, "phone.stop_refused", json!({ "reason": "stale" }));
            tr("Danh sách đã cũ; gõ dừng để xem lại.", "The list is out of date; type stop to see it again.")
        };
        let found = {
            let mut g = self.phone.stops.lock().unwrap_or_else(|e| e.into_inner());
            if g.as_ref().is_some_and(|w| w.until <= Instant::now()) {
                *g = None;
            }
            let n: Option<u32> = Some(n).filter(|n| n.len() <= 6 && n.bytes().all(|b| b.is_ascii_digit())).and_then(|n| n.parse().ok());
            g.as_ref().and_then(|w| w.items.iter().find(|i| Some(i.n) == n).map(|i| (i.n, i.kind, i.id.clone(), i.line.clone())))
        };
        let Some((n, kind, id, line)) = found else { return stale() };
        let ended = match kind {
            StopKind::Run => match self.wfrun_cancel_by(&id, "discord") {
                Ok(_) => false,
                Err(e) if matches!(e.code, ErrorCode::Exists | ErrorCode::NotFound) => true,
                Err(_) => return tr("Không dừng được; xem trong ikeTerm.", "It could not be stopped; look in ikeTerm."),
            },
            StopKind::Task => match self.store.task_get(&id).ok().flatten() {
                Some(t) if t.observed == TaskObserved::Running => match self.stop_asked(&id) {
                    Ok(cancelled) => !cancelled,
                    Err(_) => return tr("Không dừng được; xem trong ikeTerm.", "It could not be stopped; look in ikeTerm."),
                },
                _ => true,
            },
        };
        let kind_word = if kind == StopKind::Run { "run" } else { "task" };
        let _ = self.log.append(None, "phone.stopped", json!({ "kind": kind_word, "id": id, "by": "discord", "result": if ended { "ended" } else { "asked" } }));
        if ended {
            return tr(format!("Việc số {n} đã kết thúc rồi."), format!("Item {n} has ended already."));
        }
        tr(
            format!("Đã yêu cầu dừng việc số {n} ({line}). Việc đã commit, đã push hoặc đã ghi trong worktree không bị hoàn tác."),
            format!("Asked to stop item {n} ({line}). What was committed, pushed or written in the worktree is not undone."),
        )
    }

    /// Decides one proposal that is found and waiting: a rejection, by the code typed or the button on Discord, or an approval with the PIN
    /// on the phone page. The chat never approves (`approve` is false from Discord). `Err` with the words to show when it was decided
    /// meanwhile, or when an approval is refused. `by` is written as `decided_by`. `shown_rev`: the profile revision the page showed, needed
    /// to approve (the profile may have changed since).
    pub(super) fn phone_decide_request(&self, r: &ApiRequest, approve: bool, by: &str, shown_rev: Option<&str>) -> Result<String, String> {
        let already = || tr("Đề xuất này đã được quyết định.", "That proposal is decided already.").to_string();
        // what an agent proposed runs with its parent's rights: only the Desktop decides it
        if r.kind == "subtask" || r.kind == "note" {
            return Err(tr("Đề xuất này chỉ duyệt trên máy tính.", "That proposal is decided on the computer only.").to_string());
        }
        if !approve {
            return match self.store.api_request_move(&r.id, "pending", "rejected", None, Some("rejected on the phone")) {
                Ok(true) => {
                    let _ = self.log.append(None, "phone.decided", json!({ "request": r.id, "by": by, "state": "rejected" }));
                    Ok(tr("Đã từ chối.", "Rejected.").to_string())
                }
                _ => Err(already()),
            };
        }
        // read once: this is the profile the proposal is judged by and made with
        let profile = self.phone_profile();
        if !body_shown_as_written(&r.body) {
            return Err(tr("Đề xuất này chỉ duyệt trong ikeTerm (Agents › Task).", "This proposal is approved in ikeTerm only (Agents › Task).").to_string());
        }
        if shown_rev != Some(super::phone_web::phone_profile_rev(&profile).as_str()) {
            return Err(tr("Hồ sơ chạy đã đổi; xem lại đề xuất.", "The run profile changed; look at the proposal again.").to_string());
        }
        // IKE-271: where no fence holds, approving a run here is refused before the request is consumed, so it waits for the Desktop
        if r.kind != "task" {
            // V1-7: the kill switch's own fixed words (the stop's or the unread one), before the fence's
            self.refuse_stopped(by, "phone approval").map_err(|e| e.message)?;
            // fixed words: Discord is another company's server, so the host's reason stays here
            self.refuse_unattended(by, "phone approval").map_err(|_| {
                tr(
                    "Host không rào được lần chạy này, nên nó không bắt đầu từ điện thoại. Duyệt trên máy tính (Agents › Task).",
                    "The host cannot fence this run, so it does not start it from the phone. Approve it on the computer (Agents › Task).",
                )
                .to_string()
            })?;
            // the record's key, after the fence check and before the request is consumed (docs/v1-2-audit-spec.md 9.3): while it cannot be kept
            // the request keeps waiting, for the Desktop or for the key. Fixed words, never the key store's.
            self.audit_signer(crate::host::audit::Class::Refused).map_err(|e| e.message)?;
        }
        #[cfg(test)]
        self.late_stop_at(1);
        // one approval: the second finds it decided. A proposal that starts a run is moved by the store only while the host is not stopped (V1-7:
        // a stop that lands after the early check, in the wait for the audit key, leaves it `pending`); a Task made from one starts nothing.
        if r.kind == "task" {
            if !matches!(self.store.api_request_move(&r.id, "pending", "approved", None, None), Ok(true)) {
                return Err(already());
            }
        } else {
            match self.store.api_request_approve_unless_stopped(&r.id, by) {
                Ok(Approved::Moved) => {}
                Ok(Approved::Decided) => return Err(already()),
                Ok(Approved::Stopped) => return Err(stopped_text()),
                Ok(Approved::Unread) => return Err(unread_text()),
                // the write itself failed: its own sentence (the store's words stay here, the phone is another company's page)
                Err(_) => return Err(tr("Chưa ghi được quyết định của bạn; thử lại sau.", "Your decision could not be saved; try again later.").to_string()),
            }
        }
        #[cfg(test)]
        self.late_stop_at(2);
        let decider = Decider { by: by.into(), origin: Some(Self::origin_of(r)) };
        let field = |k: &str| r.body.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
        let made = if !profile.dirs.contains(&field("cwd")) {
            Err(StartError::from(err(ErrorCode::InvalidArgs, "the folder is no longer one the phone may use")))
        } else if r.kind == "task" {
            self.create_by(&NewTask { title: field("title"), prompt: field("prompt"), cwd: field("cwd"), repo: None, legacy: None, grant: None }, &decider).map(|t| t.id).map_err(StartError::from)
        } else {
            let s = profile.start;
            let start = WfRunStart { workflow: field("workflow"), task: field("task"), ticket: field("ticket"), cwd: field("cwd"), permissions: s.permissions, limits: s.limits, model: s.model, effort: s.effort, ..Default::default() };
            self.wfrun_start_by(&start, &decider).map(|run| run.id)
        };
        Ok(match made {
            Ok(id) => {
                let _ = self.store.api_request_move(&r.id, "approved", "approved", Some(&id), None);
                let _ = self.log.append(None, "phone.decided", json!({ "request": r.id, "by": by, "state": "approved", "made": id }));
                if r.kind == "task" {
                    tr(format!("Đã tạo task {id}. Chưa chạy."), format!("Task {id} made. It has not run.")).to_string()
                } else {
                    tr(format!("Đã chạy {id}."), format!("Run {id} started.")).to_string()
                }
            }
            // the profile is fixed, so asking again would end the same way: it is over, with why. Discord is another company's server, so
            // the reason stays here; the phone page is this machine's own, and says it where the user pressed the button.
            // the stop landed between the move and the start (the run insert refused): the request waits again, as it was (V1-7)
            Err(e) if is_stop_text(&e.message) => {
                let _ = self.store.api_request_move(&r.id, "approved", "pending", None, None);
                return Err(e.body.message);
            }
            // a paused agent or a request over its ceiling (V2-2, AC42): the request waits again with the fixed text as its note, to be approved
            // again once the agent is available; it is not marked failed. Only a person approves again, so nothing loops by itself.
            Err(e) if e.def.is_some() => {
                let _ = self.store.api_request_move(&r.id, "approved", "pending", None, Some(&e.message));
                return Err(e.body.message);
            }
            Err(e) => {
                let why: String = e.message.chars().take(200).collect();
                let _ = self.store.api_request_move(&r.id, "approved", "failed", None, Some(&why));
                let _ = self.log.append(None, "phone.decided", json!({ "request": r.id, "by": by, "state": "failed" }));
                // only the phone page approves (the chat never does), and it is this machine's own: it says why where the user pressed
                tr(format!("Không làm được: {why}"), format!("It could not be done: {why}")).to_string()
            }
        })
    }

    /// The paired account was revoked: what waits is not decided later.
    pub(super) fn phone_reject_waiting(&self) {
        let _ = self.store.phone_proposals_reject(PHONE_TOKEN, "the account was revoked");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cases() -> Value {
        serde_json::from_str(include_str!("../../../../src/lib/bot.cases.json")).unwrap()
    }

    fn strip_nulls(v: &Value) -> Value {
        match v {
            Value::Object(m) => Value::Object(m.iter().filter(|(_, x)| !x.is_null()).map(|(k, x)| (k.clone(), strip_nulls(x))).collect()),
            x => x.clone(),
        }
    }

    /// A run to approve says the host is unfenced, or that it will refuse the run (IKE-228); a task, which runs nothing, does not.
    #[test]
    fn a_run_card_warns_when_the_host_is_unfenced_and_a_task_card_does_not() {
        let state = |off: bool, only_fenced: bool, missing: Option<&str>| SandboxState { set: SandboxSet { off, domains: vec![], only_fenced, allow_unfenced: true, env_extra: None, read_extra: None }, defaults: vec![], missing: missing.map(String::from), dropped: vec![], read_builtin: vec![], read_dropped: vec![], widened_by: vec![] };
        assert_eq!(unfenced_note(&state(false, true, None)), None, "fenced: nothing to say");
        let open = unfenced_note(&state(false, false, Some("windows"))).unwrap();
        assert!(open.contains("Windows") && open.contains("tự duyệt"), "{open}");
        let off = unfenced_note(&state(true, false, None)).unwrap();
        assert!(off.contains("sandbox đang tắt"), "{off}");
        // unattended runs not allowed (IKE-271): the approval is refused, so the card says where to approve it
        let mut held = state(true, false, None);
        held.set.allow_unfenced = false;
        let held = unfenced_note(&held).unwrap();
        assert!(held.contains("máy tính") && !held.contains("tự duyệt"), "{held}");
        let refused = unfenced_note(&state(false, true, Some("bubblewrap"))).unwrap();
        assert!(refused.contains("từ chối") && refused.contains("bubblewrap"), "{refused}");
        let start = default_start();
        let run = Action::Run { workflow: "wf-ship".into(), task: "ship it".into(), ticket: String::new(), cwd: "/r".into() };
        let task = Action::Task { title: "Fix".into(), prompt: "p".into(), cwd: "/r".into() };
        assert!(card(&run, "123456", &start, Some(&open), true).starts_with(&format!("{open}\n")));
        assert_eq!(card(&task, "123456", &start, Some(&open), true), card(&task, "123456", &start, None, true));
        assert!(!card(&run, "123456", &start, None, true).contains("Cảnh báo"));
    }

    /// The set `bot.check.ts` runs too: the page and the host judge a proposal the same way.
    #[test]
    fn the_host_judges_a_proposal_as_the_page_does() {
        let c = cases();
        let strings = |v: &Value| v.as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect::<Vec<_>>();
        for case in c["proposals"].as_array().unwrap() {
            let got = check_proposal(&case["proposal"], &strings(&case["ctx"]["repos"]), &strings(&case["ctx"]["workflows"]));
            let got = got.map(|a| {
                let mut m = a.body().as_object().cloned().unwrap_or_default();
                m.insert("type".into(), json!(a.kind()));
                Value::Object(m)
            });
            match (&case["want"], got) {
                (Value::Null, Err(_)) => {}
                (want, Ok(got)) => assert_eq!(&got, want, "{}", case["name"]),
                (want, got) => panic!("{}: want {want}, got {got:?}", case["name"]),
            }
        }
    }

    #[test]
    fn a_run_the_app_never_set_is_read_only_with_the_dialogs_default_limits() {
        assert_eq!(strip_nulls(&serde_json::to_value(default_start()).unwrap()), cases()["defaultStart"]);
    }

    #[test]
    fn what_a_phone_sends_of_the_command_words_is_understood() {
        let ok = |t: &str| command_of(t);
        let reject = |c: &str| Some(Command::Reject(Some(c.into())));
        // an approval is recognised, so it is swallowed and pointed; its code is never kept
        for t in ["duyệt 123456", "Duyệt 123456", "DUYET 123456", "duye\u{323}\u{302}t 123456", "  Approve   123456 ", "duyệt", "duyệt abc", "duyệt 482913 nhé", "duyệt 2 PR giúp tôi"] {
            assert_eq!(ok(t), Some(Command::Approve), "{t}");
        }
        assert_eq!(ok("từ chối 123456"), reject("123456"));
        assert_eq!(ok("Tu choi 123456"), reject("123456"));
        assert_eq!(ok("tu\u{300} cho\u{301}\u{302}i 123456"), reject("123456"));
        assert_eq!(ok("Reject 123456"), reject("123456"));
        assert_eq!(ok("từ chối"), Some(Command::Reject(None)), "the word alone is answered with how to type it");
        assert_eq!(ok("từ chối 482913 vì sai thư mục"), reject("482913"));
        assert_eq!(ok("duyệt giúp tôi các PR"), None, "a sentence goes to the model");
        assert_eq!(ok("duyetxyz 1"), None, "the word ends at a space");
        assert_eq!(ok("hello"), None);
        assert_eq!(ok(""), None);
    }

    /// AC30: a numbered stop needs the horn mark (any Unicode form) or `stop`; `dung` only lists, and `dung 2` is a sentence.
    #[test]
    fn the_horn_mark_decides_a_stop_word_in_any_unicode_form() {
        let stop = |n: &str| Some(Command::Stop(Some(n.into())));
        for t in ["dừng 1", "d\u{1eeb}ng 1", "d\u{75}\u{31b}\u{300}ng 1", "d\u{75}\u{300}\u{31b}ng 1", "d\u{1b0}\u{300}ng 1", "dư\u{300}ng 1", "DỪNG 1", "Dừng 1", "stop 1", "Stop 1", "  stop   1 "] {
            assert_eq!(command_of(t), stop("1"), "{t:?}");
        }
        for t in ["dừng", "d\u{75}\u{31b}\u{300}ng", "stop", "Stop"] {
            assert_eq!(command_of(t), Some(Command::Stop(None)), "{t:?}");
        }
        assert_eq!(command_of("dung"), Some(Command::List));
        assert_eq!(command_of("Dung"), Some(Command::List));
        // only the grave: every other tone on the u with a horn is a word for the model, as is a horn with no tone
        for t in ["dung 1", "Dung 1", "dung 2", "d\u{75}\u{300}ng 1", "dùng 1", "dung abc", "đừng 1", "dừng cả đám", "stop the build", "dừng 1 2", "dungg 1", "stopp 1", "dựng 1", "dứng 1", "dưng 1", "dửng 1", "dững 1", "d\u{75}\u{31b}ng 1", "d\u{75}\u{31b}\u{301}ng 1", "d\u{1b0}\u{301}ng 1", "d\u{75}\u{31b}\u{323}ng 1", "d\u{1b0}\u{300}\u{301}ng 1"] {
            assert_eq!(command_of(t), None, "{t:?} is no command: the model reads it");
        }
        assert_eq!(command_of("dừng abc"), Some(Command::Stop(None)), "a word that is no number lists");
        assert_eq!(command_of("dừng lại"), Some(Command::Stop(None)));
        assert_eq!(command_of("stop it"), Some(Command::Stop(None)));
    }

    /// AC17: ten commands in a minute are answered, the eleventh gets one notice, later ones nothing; the next minute starts over.
    #[test]
    fn the_command_limit_counts_a_fixed_minute() {
        let t0 = Instant::now();
        let mut w = Window::default();
        for i in 0..10 {
            assert_eq!(take(&mut w, t0 + Duration::from_secs(i)), Take::Go, "{i}");
        }
        assert_eq!(take(&mut w, t0 + Duration::from_secs(10)), Take::Notice);
        for _ in 0..5 {
            assert_eq!(take(&mut w, t0 + Duration::from_secs(11)), Take::Drop);
        }
        assert_eq!(take(&mut w, t0 + Duration::from_secs(59)), Take::Drop, "still the same minute");
        assert_eq!(take(&mut w, t0 + Duration::from_secs(60)), Take::Go, "a new minute");
        for _ in 0..9 {
            assert_eq!(take(&mut w, t0 + Duration::from_secs(61)), Take::Go);
        }
        assert_eq!(take(&mut w, t0 + Duration::from_secs(62)), Take::Notice, "told again once in the new minute");
    }

    #[test]
    fn the_age_of_an_item_is_minutes_then_hours_then_days() {
        let at = |secs: u64| std::time::UNIX_EPOCH + Duration::from_secs(secs);
        let then = "2023-11-14T22:13:20Z"; // 1_700_000_000
        assert_eq!(iso_secs(then), Some(1_700_000_000));
        assert_eq!(iso_secs("2000-02-29T00:00:00Z"), Some(951_782_400));
        assert_eq!(iso_secs("nope"), None);
        let vi = |secs: u64| age_of(then, at(1_700_000_000 + secs));
        assert_eq!(vi(12 * 60 + 5), tr("12 phút", "12 min"));
        assert_eq!(vi(3 * 3600), tr("3 giờ", "3 h"));
        assert_eq!(vi(2 * 86_400 + 5), tr("2 ngày", "2 d"));
        assert_eq!(age_of("nope", at(1_700_000_000)), tr("0 phút", "0 min"), "a time that cannot be read is not a panic");
        assert_eq!(plain("a`b\nc\u{202e}d\u{200b}e"), "abcde");
        assert_eq!(plain(&"x".repeat(60)).len(), 40);
        assert_eq!(folder_of("/home/u/ikeTerm"), "ikeTerm");
        assert_eq!(folder_of("/"), "?");
    }

    #[test]
    fn only_a_text_discord_shows_as_written_gets_a_code() {
        assert!(shown_as_written("line one\nline two ✓ é"));
        assert!(!shown_as_written("a ``` b"));
        assert!(!shown_as_written("a\u{7}b"));
        assert!(!shown_as_written("a\r\nb"), "a carriage return");
        assert!(!shown_as_written("a\u{202e}b"), "a right-to-left override");
    }

    /// AC28 (review M1): a hidden or reordering character is never "as written", in a text and in any string of a proposal's body.
    #[test]
    fn hidden_characters_are_not_shown_as_written() {
        let hidden: Vec<char> = ['\u{061c}', '\u{200b}', '\u{200c}', '\u{200d}', '\u{2060}', '\u{feff}', '\u{200e}', '\u{200f}', '\u{00ad}', '\u{034f}', '\u{115f}', '\u{1160}', '\u{3164}', '\u{ffa0}', '\u{180e}', '\u{2028}', '\u{2029}']
            .into_iter()
            .chain('\u{202a}'..='\u{202e}')
            .chain('\u{2066}'..='\u{2069}')
            .chain('\u{2061}'..='\u{2064}')
            .chain('\u{206a}'..='\u{206f}')
            .chain('\u{fe00}'..='\u{fe0f}')
            .chain('\u{e0100}'..='\u{e01ef}')
            .chain('\u{e0000}'..='\u{e007f}')
            .collect();
        for c in hidden {
            assert!(!shown_as_written(&format!("a{c}b")), "U+{:04X}", c as u32);
            assert!(!body_shown_as_written(&json!({ "title": "t", "prompt": format!("a{c}b"), "cwd": "/r" })), "U+{:04X} in a body", c as u32);
        }
        for c in ['`', '\u{7}', '\r', '\u{0}'] {
            assert!(!shown_as_written(&format!("a{c}b")), "{c:?}");
        }
        assert!(body_shown_as_written(&json!({ "title": "Fix é ✓", "prompt": "line\nline", "cwd": "/r", "n": 3, "list": ["a"] })));
        assert!(!body_shown_as_written(&json!({ "list": ["a\u{200b}"] })), "nested strings count");
        // one check for the card and the page: the fields a card puts on a line of their own hold no new line or control character
        for k in ["title", "ticket", "workflow", "cwd"] {
            assert!(!body_shown_as_written(&json!({ k: "a\nb" })), "a new line in {k}");
            assert!(!body_shown_as_written(&json!({ k: "a\tb" })), "a tab in {k}");
        }
        assert!(body_shown_as_written(&json!({ "prompt": "a\nb", "task": "a\nb" })), "the long texts may have lines");
    }
}
