//! What the phone bot proposes and how a code decides it (Phase 7, C2; docs/p7-phone-bot-spec.md section 6; Linear IKE-187).
//!
//! No channel in here: the functions take text and give text, and the name of the channel for `decided_by`, so Discord and the phone web page
//! (D2) both call them. Approval is a code the host checks, never the model: a proposal is a row of `api_requests` (so the app shows it too), the
//! host writes the message the user reads, and a code names one proposal, once, for 30 minutes. Nothing here may panic: a release build aborts.
use super::{err, from_store, Tasks};
use crate::host::runtime::claude::sandbox;
use crate::host::store::Decider;
use crate::host::store::{Owner, PHONE_TOKEN, PHONE_WEB_PREFIX};
use crate::host::time::iso;
use crate::host_proto::*;
use crate::lang::tr;
use serde_json::{json, Value};
use std::time::{Duration, SystemTime};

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

    /// The fields a card shows on a line of their own: a new line in one could put a line that is not the host's above the real ones.
    fn one_line(&self) -> Vec<&str> {
        match self {
            Action::Task { title, cwd, .. } => vec![title, cwd],
            Action::Run { workflow, ticket, cwd, .. } => vec![workflow, ticket, cwd],
        }
    }

    fn texts(&self) -> Vec<&str> {
        match self {
            Action::Task { title, prompt, cwd } => vec![title, prompt, cwd],
            Action::Run { workflow, task, ticket, cwd } => vec![workflow, task, ticket, cwd],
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

/// A text Discord shows as it is written: no backtick (it would end the code block), no control character but a new line, and none that
/// reorders what is read (a right-to-left override).
fn shown_as_written(s: &str) -> bool {
    s.chars().all(|c| c != '`' && (!c.is_control() || c == '\n') && !matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{200e}' | '\u{200f}'))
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
            Some("bubblewrap") => tr("máy thiếu bubblewrap", "this machine has no bubblewrap"),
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

/// The message the user reads for one proposal, all of it in a code block, with the words that approve it. A run has `warn` above it
/// (`unfenced_note`); a task does not, since approving it runs nothing.
pub(super) fn card(a: &Action, code: &str, start: &PhoneStart, warn: Option<&str>) -> String {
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
    format!("{warn}{head}\n```\n{body}\n```\n{}", tr(format!("duyệt {code}  ·  từ chối {code}"), format!("approve {code}  ·  reject {code}")))
}

/// A proposal in a few words for the bot: what it is, as the host filed it.
pub(super) fn gist(kind: &str, body: &Value) -> String {
    let b = |k: &str| body.get(k).and_then(Value::as_str).unwrap_or_default();
    let what = if kind == "task" { format!("task \"{}\"", b("title")) } else { format!("run of {}: {}", b("workflow"), b("task")) };
    what.chars().take(150).collect()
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

/// An approval message: `Some((approve, code))`, the code absent when the message is the word alone. A longer message (a sentence that
/// begins with the word) is no approval and goes to the model.
pub(super) fn command_of(text: &str) -> Option<(bool, Option<String>)> {
    let t = fold(text.trim());
    // both spellings: the precomposed letters stay as they are when the marks are dropped
    let words: [(&[&str], bool); 2] = [(&["duyet", "duyệt", "approve"], true), (&["tu choi", "từ chối", "reject"], false)];
    for (list, approve) in words {
        for w in list {
            let Some(rest) = t.strip_prefix(w) else { continue };
            if !(rest.is_empty() || rest.starts_with(char::is_whitespace)) {
                continue;
            }
            let tokens: Vec<&str> = rest.split_whitespace().collect();
            // a code with words after it ("duyệt 482913 nhé") is an approval too: a code never goes to the model
            let coded = tokens.first().is_some_and(|c| c.len() <= 12 && c.bytes().all(|b| b.is_ascii_digit()));
            if tokens.len() <= 1 || coded {
                return Some((approve, tokens.first().map(|c| c.to_string())));
            }
        }
    }
    None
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
        let warn = unfenced_note(&sandbox::state(self.store.dir()));
        let workflows: Vec<String> = self.workflow_list().unwrap_or_default().into_iter().map(|w| w.id).collect();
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
            let fits = action.texts().into_iter().all(shown_as_written) && action.one_line().into_iter().all(|t| !t.contains('\n')) && units(&card(&action, "000000", &profile.start, warn.as_deref())) <= CARD_MAX;
            let code = if fits && discord { self.phone_new_code() } else { None };
            match self.store.phone_proposal_add(owner, action.kind(), &action.body(), code.as_deref(), PENDING_MAX) {
                Ok(Some(r)) => {
                    let _ = self.log.append(None, "phone.proposed", json!({ "request": r.id, "kind": r.kind }));
                    notes.push(format!("[Proposed {} - waiting for the user]", gist(&r.kind, &r.body)));
                    let text = match &code {
                        Some(c) => card(&action, c, &profile.start, warn.as_deref()),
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

    /// `Some(answer)` when `message` is an approval or a refusal (the model never sees it), whatever its code: the answer is fixed text. `by` is
    /// the channel, written as `decided_by` of a run. A Task is made, not started; a run starts as the profile says.
    pub fn phone_decide(&self, message: &str, by: &str) -> Option<String> {
        let (approve, code) = command_of(message)?;
        self.phone_expire();
        let Some(code) = code.filter(|c| c.len() <= 12 && c.bytes().all(|b| b.is_ascii_digit())) else {
            return Some(tr("Gõ: duyệt 123456, hoặc từ chối 123456 (mã nằm dưới đề xuất).", "Type: approve 123456, or reject 123456 (the code is under the proposal)."));
        };
        let Ok(Some(r)) = self.store.phone_proposal_by_code(&code) else {
            return Some(tr(format!("Không có đề xuất nào mang mã {code}."), format!("No proposal has the code {code}.")));
        };
        if r.state != "pending" {
            return Some(if r.reason.as_deref() == Some("expired") { tr("Mã này đã hết hạn.", "That code has expired.") } else { tr("Đề xuất này đã được quyết định.", "That proposal is decided already.") });
        }
        Some(self.phone_decide_request(&r, approve, by).unwrap_or_else(|already| already))
    }

    /// Decides one proposal the phone made, found and waiting: the code typed on Discord, or a button with the PIN on the phone page. `Err`
    /// with the words to show when it was decided meanwhile. `by` is written as `decided_by` of a run.
    pub(super) fn phone_decide_request(&self, r: &ApiRequest, approve: bool, by: &str) -> Result<String, String> {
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
        // IKE-271: where no fence holds, approving a run here is refused before the request is consumed, so it waits for the Desktop
        if r.kind != "task" {
            // fixed words: Discord is another company's server, so the host's reason stays here
            self.refuse_unattended(by, "phone approval").map_err(|_| {
                tr(
                    "Host không rào được lần chạy này, nên nó không bắt đầu từ điện thoại. Duyệt trên máy tính (Agents › Task).",
                    "The host cannot fence this run, so it does not start it from the phone. Approve it on the computer (Agents › Task).",
                )
                .to_string()
            })?;
        }
        // one approval: the second finds it decided
        if !matches!(self.store.api_request_move(&r.id, "pending", "approved", None, None), Ok(true)) {
            return Err(already());
        }
        let profile = self.phone_profile();
        let decider = Decider { by: by.into(), origin: Some(Self::origin_of(r)) };
        let field = |k: &str| r.body.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
        let made = if !profile.dirs.contains(&field("cwd")) {
            Err(err(ErrorCode::InvalidArgs, "the folder is no longer one the phone may use"))
        } else if r.kind == "task" {
            self.create_by(&NewTask { title: field("title"), prompt: field("prompt"), cwd: field("cwd"), repo: None, legacy: None, grant: None }, &decider).map(|t| t.id)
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
            Err(e) => {
                let why: String = e.message.chars().take(200).collect();
                let _ = self.store.api_request_move(&r.id, "approved", "failed", None, Some(&why));
                let _ = self.log.append(None, "phone.decided", json!({ "request": r.id, "by": by, "state": "failed" }));
                if r.token_id.starts_with(PHONE_WEB_PREFIX) {
                    return Ok(tr(format!("Không làm được: {why}"), format!("It could not be done: {why}")).to_string());
                }
                *self.phone.answer_error.lock().unwrap() = Some(format!("a proposal could not be made: {why}"));
                tr("Không làm được; lý do hiện ở ikeTerm › Cài đặt › Bot điện thoại.", "It could not be done; the reason is in ikeTerm › Settings › Phone bot.").to_string()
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
        assert!(card(&run, "123456", &start, Some(&open)).starts_with(&format!("{open}\n")));
        assert_eq!(card(&task, "123456", &start, Some(&open)), card(&task, "123456", &start, None));
        assert!(!card(&run, "123456", &start, None).contains("Cảnh báo"));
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
    fn what_a_phone_sends_of_the_approval_words_is_understood() {
        let ok = |t: &str| command_of(t);
        assert_eq!(ok("duyệt 123456"), Some((true, Some("123456".into()))));
        assert_eq!(ok("Duyệt 123456"), Some((true, Some("123456".into()))));
        assert_eq!(ok("DUYET 123456"), Some((true, Some("123456".into()))));
        assert_eq!(ok("duye\u{323}\u{302}t 123456"), Some((true, Some("123456".into()))), "the marks after the letter");
        assert_eq!(ok("  Approve   123456 "), Some((true, Some("123456".into()))));
        assert_eq!(ok("từ chối 123456"), Some((false, Some("123456".into()))));
        assert_eq!(ok("Tu choi 123456"), Some((false, Some("123456".into()))));
        assert_eq!(ok("tu\u{300} cho\u{301}\u{302}i 123456"), Some((false, Some("123456".into()))));
        assert_eq!(ok("Reject 123456"), Some((false, Some("123456".into()))));
        assert_eq!(ok("duyệt"), Some((true, None)), "the word alone is answered with how to type it");
        assert_eq!(ok("duyệt abc"), Some((true, Some("abc".into()))), "a code that is no code is answered, not asked of the model");
        assert_eq!(ok("duyệt 482913 nhé"), Some((true, Some("482913".into()))), "a code with words after it is still an approval, and never the model's");
        assert_eq!(ok("từ chối 482913 vì sai thư mục"), Some((false, Some("482913".into()))));
        assert_eq!(ok("duyệt giúp tôi các PR"), None, "a sentence goes to the model");
        assert_eq!(ok("duyệt 2 PR giúp tôi"), Some((true, Some("2".into()))), "digits after the word are a code: a sentence is typed to the model without them");
        assert_eq!(ok("duyetxyz 1"), None, "the word ends at a space");
        assert_eq!(ok("hello"), None);
    }

    #[test]
    fn only_a_text_discord_shows_as_written_gets_a_code() {
        assert!(shown_as_written("line one\nline two ✓ é"));
        assert!(!shown_as_written("a ``` b"));
        assert!(!shown_as_written("a\u{7}b"));
        assert!(!shown_as_written("a\r\nb"), "a carriage return");
        assert!(!shown_as_written("a\u{202e}b"), "a right-to-left override");
    }
}
