//! The commands of check lists (V4-1, IKE-411, docs/v4-quality-gates-spec.md 11.3 and 11.4): the commands the owner approves for a repo.
//! `check.list` reads them and says of each whether its approval still holds; `check.save` saves and approves in one act, or removes a list.
//! Both are the proven Desktop's. Nothing here runs a command.
//!
//! A command is split into arguments once, at the save; what is stored is the text as written and the arguments. A refusal writes nothing, and
//! no refusal, event or audit row holds a command, a name or a path.
use super::items::repo;
use super::*;
use crate::host::audit::Class;
use crate::host::command_fence::{MAX_PORTS, MIN_PORT};
use crate::host::redact::{self, Filter};
use crate::host::runtime::claude::sandbox;
use crate::host::steprun::is_format;
use crate::host::store::{CheckApproval, CheckRow};
use crate::lang::tr;
use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

/// Lists on one host, at most.
pub(super) const LISTS_MAX: usize = 100;
pub(super) const CHECKS_MAX: usize = 10;
/// Of a name, in characters.
pub(super) const NAME_MAX: usize = 40;
/// Of a command, in bytes.
const COMMAND_MAX: usize = 1000;
const MINUTES_MAX: u32 = 60;

/// What a list stores in `check_lists.body`.
#[derive(Serialize, Deserialize)]
pub(super) struct Body {
    pub checks: Vec<Step>,
    pub prepare: Option<Line>,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Step {
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub minutes: u32,
    pub required: bool,
    /// Left out when empty: a list approved before there were ports keeps its hash.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub local_ports: Vec<u16>,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Line {
    pub command: String,
    pub args: Vec<String>,
}

/// Why a text is no command.
#[derive(Debug, PartialEq)]
pub(super) enum NotACommand {
    /// A sign that joins or redirects commands, outside quotes.
    Chain,
    /// The first word sets a variable.
    Env,
    /// A quote not closed, nothing at all, or an empty first word.
    Unreadable,
    /// `\` before a quote or a space: another program would read one word where this one reads two.
    Backslash,
}

/// A command as its arguments: spaces separate, single and double quotes group and are removed, nothing is expanded.
pub(super) fn split(command: &str) -> Result<Vec<String>, NotACommand> {
    let mut words: Vec<String> = Vec::new();
    let mut word: Option<String> = None;
    let mut quote = None;
    let mut chars = command.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\\' && matches!(chars.peek(), Some('"' | '\'' | ' ')) {
            return Err(NotACommand::Backslash);
        }
        match quote {
            Some(q) if c == q => quote = None,
            Some(_) => word.get_or_insert_default().push(c),
            None => match c {
                ' ' => words.extend(word.take()),
                '"' | '\'' => {
                    quote = Some(c);
                    word.get_or_insert_default();
                }
                '&' | '|' | ';' | '<' | '>' => return Err(NotACommand::Chain),
                _ => word.get_or_insert_default().push(c),
            },
        }
    }
    if quote.is_some() {
        return Err(NotACommand::Unreadable);
    }
    words.extend(word);
    match words.first() {
        Some(first) if first.contains('=') => Err(NotACommand::Env),
        Some(first) if !first.is_empty() => Ok(words),
        _ => Err(NotACommand::Unreadable),
    }
}

/// A character the owner cannot see in a box of text, in a name or a command, quoted or not: what the record's filter and a step's output take
/// for hidden, and the fillers and marks that show as nothing.
pub(in crate::host) fn hidden(text: &str) -> bool {
    text.chars().any(|c| {
        c.is_control()
            || is_format(c)
            || redact::hidden(c)
            || matches!(c, '\u{115f}' | '\u{1160}' | '\u{17b4}' | '\u{17b5}' | '\u{2028}' | '\u{2029}' | '\u{2800}' | '\u{3164}' | '\u{ffa0}' | '\u{fff9}'..='\u{fffb}')
            || (c.is_whitespace() && c != ' ')
    })
}

fn bad(vi: impl Into<String>, en: impl Into<String>) -> ErrorBody {
    err(ErrorCode::InvalidArgs, tr(vi, en))
}

fn has_hidden() -> ErrorBody {
    bad("Tên hoặc lệnh có ký tự ẩn: gõ lại bằng tay.", "A name or a command has a hidden character: type it again by hand.")
}

fn not_checked() -> ErrorBody {
    bad("Host chưa kiểm tra được danh sách này nên chưa duyệt. Thử lại sau.", "The host could not check this list, so it is not approved. Try again later.")
}

/// The arguments of one command, or its refusal.
fn words(command: &str) -> Result<Vec<String>, ErrorBody> {
    if hidden(command) {
        return Err(has_hidden());
    }
    if command.len() > COMMAND_MAX {
        return Err(bad(format!("Lệnh dài tối đa {COMMAND_MAX} byte."), format!("A command has at most {COMMAND_MAX} bytes.")));
    }
    split(command).map_err(|why| match why {
        NotACommand::Chain => bad("Mỗi kiểm tra là một lệnh, không nối hay chuyển hướng.", "Each check is one command, with no chaining or redirection."),
        NotACommand::Env => bad("Lệnh bắt đầu bằng tên chương trình, không đặt biến ở trước.", "A command starts with the name of a program, with no variable set before it."),
        NotACommand::Unreadable => bad("Lệnh kiểm tra không đọc được: xem lại dấu nháy.", "The check command cannot be read: look at its quotes again."),
        NotACommand::Backslash => bad("Dấu \\ ngay trước dấu nháy hoặc dấu cách không dùng được ở đây.", "A \\ right before a quote or a space cannot be used here."),
    })
}

/// What a save asks to approve, as it is stored.
fn body_of(a: &CheckSave) -> Result<Body, ErrorBody> {
    if a.checks.is_empty() {
        return Err(bad("Lệnh chuẩn bị cần ít nhất một kiểm tra.", "A setup command needs at least one check."));
    }
    if a.checks.len() > CHECKS_MAX {
        return Err(bad(format!("Tối đa {CHECKS_MAX} kiểm tra."), format!("At most {CHECKS_MAX} checks.")));
    }
    let mut names: Vec<String> = Vec::new();
    let mut checks = Vec::new();
    for c in &a.checks {
        if hidden(&c.name) {
            return Err(has_hidden());
        }
        let name = c.name.trim().to_lowercase();
        if name.is_empty() {
            return Err(bad("Đặt tên cho kiểm tra.", "Give the check a name."));
        }
        if c.name.chars().count() > NAME_MAX {
            return Err(bad(format!("Tên dài tối đa {NAME_MAX} ký tự."), format!("A name has at most {NAME_MAX} characters.")));
        }
        if names.contains(&name) {
            return Err(bad("Hai kiểm tra trùng tên.", "Two checks have the same name."));
        }
        names.push(name);
        let args = words(&c.command)?;
        if !(1..=MINUTES_MAX).contains(&c.minutes) {
            return Err(bad(format!("Thời gian tối đa từ 1 đến {MINUTES_MAX} phút."), format!("The time limit is 1 to {MINUTES_MAX} minutes.")));
        }
        checks.push(Step { name: c.name.clone(), command: c.command.clone(), args, minutes: c.minutes, required: c.required, local_ports: ports(&c.local_ports)? });
    }
    let prepare = a.prepare.as_ref().map(|command| words(command).map(|args| Line { command: command.clone(), args })).transpose()?;
    Ok(Body { checks, prepare })
}

/// The ports of a check as they are stored: sorted, each once. Looked at as sent, before any narrowing.
fn ports(asked: &[u32]) -> Result<Vec<u16>, ErrorBody> {
    let mut all = asked.to_vec();
    all.sort_unstable();
    if all.len() > MAX_PORTS {
        return Err(bad(format!("Mỗi kiểm tra mở tối đa {MAX_PORTS} cổng."), format!("A check opens at most {MAX_PORTS} ports.")));
    }
    if all.windows(2).any(|two| two[0] == two[1]) {
        return Err(bad("Một cổng được khai hai lần.", "A port is named twice."));
    }
    all.iter()
        .map(|port| u16::try_from(*port).ok().filter(|port| *port >= MIN_PORT))
        .collect::<Option<Vec<u16>>>()
        .ok_or_else(|| bad(format!("Cổng phải từ {MIN_PORT} đến {}.", u16::MAX), format!("A port is from {MIN_PORT} to {}.", u16::MAX)))
}

/// Whether one command holds a secret: a saved value in it as written or in its words put side by side (a value with a space is several
/// words), or what the filter of the run record would change in the words. An argument
/// that is no flag and only a word with `:` (`test:unit`, `//auth:all`) is read with spaces for them, so it is not taken for a name and its value.
fn holds_secret(filter: &Filter, command: &str, args: &[String]) -> bool {
    // each argument is a part of the joined text
    if filter.holds_value(command) || filter.holds_value(&args.join(" ")) {
        return true;
    }
    let plain = |a: &str| !a.starts_with('-') && a.chars().all(|c| c.is_alphanumeric() || "-_./:".contains(c));
    let read = Value::from(args.iter().map(|a| if plain(a) { a.replace(':', " ") } else { a.clone() }).collect::<Vec<_>>());
    let as_written = read.to_string();
    filter.input(&read, usize::MAX).text != as_written
}

/// `approved_hash`: over the values of the row, the body parsed first so that the order of its keys does not matter. `None`: the body is no JSON.
pub(super) fn list_hash(repo: &str, repo_made: Option<&str>, can_fence: bool, body: &str) -> Option<String> {
    list_hash_as(HASH_VERSION, repo, repo_made, can_fence, body)
}

/// Raised to 2 when checks began to run (V4-2), and to 3 on Linux when a fenced check there got a way to the network: a list approved before
/// was not asked about that network, so it is approved once more.
pub(super) const HASH_VERSION: u32 = if cfg!(target_os = "linux") { 3 } else { 2 };

pub(super) fn list_hash_as(version: u32, repo: &str, repo_made: Option<&str>, can_fence: bool, body: &str) -> Option<String> {
    let body: Value = serde_json::from_str(body).ok()?;
    Some(super::api::sha256_hex(&json!({ "v": version, "repo": repo, "repoMade": repo_made, "canFence": can_fence, "body": body }).to_string()))
}

/// The creation time of the folder `repo`, at full precision. `Ok(None)`: no folder is there. `Err`: it may be there and its time cannot be read.
pub(super) fn made(repo: &str) -> Result<Option<String>, ()> {
    use std::io::ErrorKind::{NotADirectory, NotFound};
    match std::fs::metadata(repo) {
        Ok(m) if m.is_dir() => m.created().map(|t| Some(time_text(t))).map_err(drop),
        Ok(_) => Ok(None),
        Err(e) if matches!(e.kind(), NotFound | NotADirectory) => Ok(None),
        Err(_) => Err(()),
    }
}

/// `made` for what a proof is held to (12.1): `Ok(None)` where the folder reads and the system gives it no creation time, so that
/// "none" matches only "none"; `Err` where the folder cannot be read, and nothing matches that.
pub(super) fn made_now(folder: &str) -> Result<Option<String>, ()> {
    made_of(std::fs::metadata(folder).map(|m| (m.is_dir(), m.created())))
}

/// `read`: whether it is a folder, and its creation time.
pub(super) fn made_of(read: std::io::Result<(bool, std::io::Result<SystemTime>)>) -> Result<Option<String>, ()> {
    match read {
        Ok((true, created)) => Ok(created.ok().map(time_text)),
        _ => Err(()),
    }
}

fn time_text(t: SystemTime) -> String {
    let (sign, d) = match t.duration_since(UNIX_EPOCH) {
        Ok(d) => ("", d),
        Err(e) => ("-", e.duration()),
    };
    format!("{sign}{}.{:09}", d.as_secs(), d.subsec_nanos())
}

/// Why the approval of a row no longer holds, `fenced` being whether the host can fence now. In the order of 11.4.
pub(super) fn void_of(row: &CheckRow, fenced: bool) -> Option<&'static str> {
    let (None, Some(approved)) = (&row.fence_void, &row.approved_hash) else { return Some("fence") };
    let hash = |version| list_hash_as(version, &row.repo, row.repo_made.as_deref(), row.can_fence, &row.body);
    if hash(HASH_VERSION).as_ref() != Some(approved) {
        return Some(if (1..HASH_VERSION).any(|version| hash(version).as_ref() == Some(approved)) { "network" } else { "changed" });
    }
    // only after the hash: the path of a row that was edited is not looked at
    if let Some(then) = &row.repo_made {
        match made(&row.repo) {
            Ok(None) => {}
            Ok(Some(now)) if &now == then => {}
            _ => return Some("changed"),
        }
    }
    (!row.can_fence && fenced).then_some("fence")
}

/// A row as the Desktop reads it. A body that cannot be read shows no check and reads `changed`.
pub(super) fn view(row: CheckRow, fenced: bool) -> CheckList {
    let (checks, prepare, void) = match serde_json::from_str::<Body>(&row.body) {
        Ok(body) => {
            let checks = body.checks.into_iter().map(|c| CheckDef { name: c.name, command: c.command, minutes: c.minutes, required: c.required, local_ports: c.local_ports.into_iter().map(u32::from).collect() }).collect();
            (checks, body.prepare.map(|p| p.command), void_of(&row, fenced))
        }
        Err(_) => (Vec::new(), None, Some("changed")),
    };
    let state = if void.is_some() { "void" } else { "approved" };
    CheckList { id: row.id, repo: row.repo, checks, prepare, state: state.into(), void: void.map(String::from), approved_at: row.approved_at }
}

impl Tasks {
    pub(super) fn can_fence(&self) -> bool {
        sandbox::fences(&sandbox::check_state(self.store.dir()))
    }

    /// The list of the repo `a.repo` stands for, or every list. A folder that is gone is found by its exact stored path.
    pub fn check_list(&self, a: &CheckListArgs, by: &ItemDecider) -> Result<ChecksOk, ErrorBody> {
        self.item_check(by, false)?;
        let fenced = self.can_fence();
        let of = |repo: Option<&str>| self.store.check_lists(repo).map_err(from_store);
        let (repo, rows) = match a.repo.as_deref() {
            None => (None, of(None)?),
            Some(asked) => {
                let exact = of(Some(asked))?;
                if !exact.is_empty() {
                    (Some(asked.to_string()), exact)
                } else if let Some(main) = crate::host::repoid::repo_key(asked) {
                    let rows = of(Some(&main))?;
                    (Some(main), rows)
                } else {
                    (None, Vec::new())
                }
            }
        };
        Ok(ChecksOk { can_fence: fenced, repo, lists: rows.into_iter().map(|row| view(row, fenced)).collect() })
    }

    /// Saves and approves, in the order of 11.3; a refusal writes nothing. With no check and no preparing command it removes the list, and then
    /// only the caller is checked: a list goes also when the fence, the keys or the audit cannot be asked.
    pub fn check_save(&self, a: &CheckSave, by: &ItemDecider) -> Result<CheckSaved, ErrorBody> {
        self.item_check(by, false)?;
        if a.checks.is_empty() && a.prepare.is_none() {
            self.check_remove(&a.repo, by)?;
            return Ok(CheckSaved { list: None });
        }
        let body = body_of(a)?;
        let repo = repo(&a.repo)?;
        // the list is saved for the path the question named, never for one that path leads to now
        if repo != a.repo {
            // a list held for that very path is what reading again would show: only removing it leads on
            return Err(if self.store.check_lists(Some(&a.repo)).map_err(from_store)?.is_empty() {
                bad("Thư mục này không còn là repo vừa hỏi. Đọc lại rồi duyệt.", "This folder is no longer the repo that was asked about. Read it again, then approve.")
            } else {
                bad("Thư mục này giờ là một repo khác. Bỏ danh sách này rồi lưu lại.", "This folder is another repo now. Remove this list, then save again.")
            });
        }
        let repo_made = made(&repo).ok().flatten();
        self.refuse_secrets(&body)?;
        self.fence_look_checked("approve").map_err(|_| not_checked())?;
        let fenced = self.can_fence();
        if a.can_fence != fenced {
            return Err(bad("Cách host rào lệnh vừa đổi, hãy xem lại rồi duyệt.", "How the host fences commands has just changed: look again, then approve."));
        }
        let text = serde_json::to_string(&body).map_err(|_| not_checked())?;
        let hash = list_hash(&repo, repo_made.as_deref(), fenced, &text).ok_or_else(not_checked)?;
        let s = self.audit_signer(Class::Refused)?;
        let approval = CheckApproval { repo: &repo, repo_made: repo_made.as_deref(), body: &text, can_fence: fenced, hash: &hash, by: by.id() };
        let row = self
            .store
            .check_list_save(&approval, LISTS_MAX, &s)
            .map_err(from_store)?
            .ok_or_else(|| bad(format!("Tối đa {LISTS_MAX} danh sách kiểm tra trên một host."), format!("A host holds at most {LISTS_MAX} check lists.")))?;
        self.audit_flush(&s);
        let _ = self.log.append(None, "check_list.saved", json!({ "list": row.id, "checks": body.checks.len() }));
        Ok(CheckSaved { list: Some(view(row, fenced)) })
    }

    /// The list of exactly the stored path `asked`. No list there: nothing to do.
    fn check_remove(&self, asked: &str, by: &ItemDecider) -> Result<(), ErrorBody> {
        let s = self.stop_signer();
        let Some((id, audit_failed)) = self.store.check_list_remove(asked, by.id(), &s).map_err(from_store)? else { return Ok(()) };
        self.audit_flush(&s);
        let _ = self.log.append(None, "check_list.removed", json!({ "list": id }));
        if audit_failed {
            let _ = self.log.append(None, "check_list.audit_failed", json!({ "list": id }));
        }
        Ok(())
    }

    /// Step 4 of a save: the filter of the run record, with a hold of its own that ends here, judges each command and looks for a saved value in
    /// each name; a check with one is named by its place only. Saved keys that cannot be read refuse the save. It may wait for the key store, under no lock.
    fn refuse_secrets(&self, body: &Body) -> Result<(), ErrorBody> {
        let mut run = self.records_run().ok_or_else(not_checked)?;
        let filter = run.filter(&self.registry.secrets()).ok_or_else(not_checked)?;
        for (n, c) in (1..).zip(&body.checks) {
            if filter.holds_value(&c.name) {
                return Err(bad(format!("Tên của kiểm tra thứ {n} có khóa hoặc mật khẩu. Hãy bỏ nó ra."), format!("The name of check {n} has a key or a password in it. Take it out.")));
            }
            if holds_secret(&filter, &c.command, &c.args) {
                return Err(bad(format!("Kiểm tra thứ {n} có khóa hoặc mật khẩu trong lệnh. Hãy bỏ nó ra."), format!("Check {n} has a key or a password in its command. Take it out.")));
            }
        }
        if body.prepare.as_ref().is_some_and(|p| holds_secret(&filter, &p.command, &p.args)) {
            return Err(bad("Lệnh chuẩn bị có khóa hoặc mật khẩu trong lệnh. Hãy bỏ nó ra.", "The setup command has a key or a password in it. Take it out."));
        }
        Ok(())
    }
}
