//! The runs of checks (V4-2, IKE-412, docs/v4-quality-gates-spec.md 10.5 to 10.7): what `check.run`, `check.stop` and `check.results` do, and
//! the one worker that runs what was asked, one command at a time on a host.
//!
//! What runs is taken from the approved list, read again right before the start: a row only says which check of which folder was asked. No
//! event and no log line holds a command, a path or output.
use super::places::Of;
use super::checks::{list_hash, made, made_now, view, void_of, Body};
use super::items::ItemDecider;
use super::*;
use crate::host::command_run::{self, Check, Done, Ended, Left};
use crate::host::redact::Filter;
use crate::host::repoid;
use crate::host::runtime::claude::sandbox;
use crate::host::store::{CheckGate, CheckRow, CheckRunRow, ListNamed};
use crate::host_proto::msg::SandboxState;
use crate::git::content::Content;
use crate::lang::tr;
use std::cell::OnceCell;
use std::collections::VecDeque;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};

/// How long a typed port that is taken is tried again, each second, before the check reads "Không chạy".
pub(super) const PORT_WAIT: Duration = Duration::from_secs(40);
const PORT_AGAIN: Duration = Duration::from_secs(1);
/// Between two looks at processes a check left.
const LOOK_AGAIN: Duration = Duration::from_secs(10);
/// The limit of the preparing command, which the owner does not set.
const PREPARE_LIMIT: Duration = Duration::from_secs(10 * 60);
/// Of the output, counted in what was printed.
const KEPT_OUTPUT: usize = 8 * 1024;
/// Spellings of folders remembered for one connection.
const SPELLINGS: usize = 200;

/// Sends one event to a connection; `false`: it is gone.
pub(in crate::host) type Tell = Box<dyn Fn(Event) -> bool + Send>;
#[cfg(test)]
type Runner = Arc<dyn Fn(&Check, &AtomicBool) -> Done + Send + Sync>;
/// Tests: what to do, once, when the named point is reached.
#[cfg(test)]
type Hook = (&'static str, Box<dyn FnOnce() + Send>);

/// What the runs of checks keep in memory.
#[derive(Default)]
pub(super) struct Work {
    wake: Mutex<Option<Sender<()>>>,
    pub(super) halt: AtomicBool,
    now: Mutex<Option<Now>>,
    /// What held a waiting row when it was last looked at.
    waits: Mutex<HashMap<String, &'static str>>,
    /// Since when a row has found a port of its taken.
    ports: Mutex<HashMap<String, Instant>>,
    held: Mutex<Option<Held>>,
    /// Runs of this host that moved on from `running` and that the store has not taken yet.
    unwritten: Mutex<Vec<CheckRunRow>>,
    askers: Mutex<HashMap<u64, Asker>>,
    /// The runs whose folder could not be written: where they run is not known (`folder_of`).
    // ponytail: kept in memory; give it a column of its own if it has to outlive the host
    unkept: Mutex<HashSet<String>>,
    /// The `restart:` rewrite of the last host's waiting rows is still to be written: until then no check is asked or started.
    restart_due: Mutex<bool>,
    /// One decision at a time measures a folder (14.1). ponytail: an entry stays for each folder ever asked about.
    turns: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    /// The stages of runs whose checks a job asks or answers now.
    pub(super) stages: Mutex<HashSet<(String, String)>>,
    /// Held while the host's "a check waits" is written.
    flag: Mutex<()>,
    /// Tests: this host stands for one that runs no checks. The crate's tests run them on every system.
    #[cfg(test)]
    pub(super) off: AtomicBool,
    #[cfg(test)]
    pub(super) runner: Mutex<Option<Runner>>,
    /// Tests: how often a content was measured.
    #[cfg(test)]
    pub(super) measures: std::sync::atomic::AtomicUsize,
    /// Tests: the runs that show a row cannot be read.
    #[cfg(test)]
    pub(super) lookup_lost: AtomicBool,
    #[cfg(test)]
    pub(super) hook: Mutex<Option<Hook>>,
    /// Tests only: the folder and `by` of each ended work that asked for checks.
    #[cfg(test)]
    pub(super) ended: Mutex<Vec<(String, String)>>,
}

/// The run that goes.
struct Now {
    id: String,
    folder: String,
    stop: Arc<AtomicBool>,
    /// "Dừng" was pressed on it: the host's end sets `stop` too, and is no press.
    pressed: bool,
    /// Its run was cancelled: it ends stopped, also when it was about to go back in line.
    cancelled: bool,
    /// The stop for all automatic work told it to end: its row reads so.
    swept: bool,
}

/// Processes of a check that are still there. While there are any, no check starts.
struct Held {
    left: Left,
    /// The run of this host that left them, as it will be written once they are gone. `None`: the last host's.
    row: Option<CheckRunRow>,
}

struct Asker {
    tell: Tell,
    /// The text a folder was asked with, and the folder it leads to.
    asked: VecDeque<(String, String)>,
}

/// What the preparing command says of a check that needs it.
enum Prepared {
    Passed,
    /// It waits or runs.
    Open,
    /// It is to be asked.
    Ask,
    /// It is not asked again for this check.
    Refused,
}

/// What became of one look at a waiting row.
enum Went {
    /// It, or another row, changed: read the rows again.
    Moved,
    Waits(&'static str),
    /// The store did not take it.
    Stuck,
}

pub(super) fn full_local(path: &str) -> bool {
    repoid::path_ok(path) && Path::new(path).is_absolute()
}

/// `resolve`d, for a folder that is to be read: `None` unless the path asked for and what it leads to (a mapped drive leads to a share)
/// are both full local paths.
fn local_folder(path: &str, resolve: impl Fn(&str) -> String) -> Option<String> {
    full_local(path).then(|| resolve(path)).filter(|led| full_local(led))
}

/// The folder a path leads to, as runs are kept and pushes are matched: the longest part of it that is there, resolved, and the rest as
/// written. A text that is no full local path is left as it is, and nothing is read: never from the folder the host happens to be in.
fn resolved(path: &str) -> String {
    if !full_local(path) {
        return path.into();
    }
    let asked = Path::new(path);
    for up in asked.ancestors() {
        let Ok(real) = std::fs::canonicalize(up) else { continue };
        let whole = match asked.strip_prefix(up) {
            Ok(rest) if !rest.as_os_str().is_empty() => real.join(rest),
            _ => real,
        };
        return match whole.to_str() {
            Some(text) if cfg!(windows) => repoid::strip_verbatim(text),
            Some(text) => text.into(),
            None => path.into(),
        };
    }
    path.into()
}

/// The workspaces folders of this host: the two the app makes, and the one its settings name.
fn workspaces(data: &Path) -> Vec<String> {
    let home = sandbox::host_home();
    let own = sandbox::WORKSPACES.iter().filter_map(|w| home.as_deref().map(|h| h.join(w)));
    let set = crate::git::hardened::read_regular(&data.join("config.json"), 1 << 20, true)
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .and_then(|config| config["worktreeRoot"].as_str().filter(|root| !root.is_empty()).map(std::path::PathBuf::from));
    own.chain(set).filter_map(|root| root.to_str().map(resolved)).collect()
}

/// Where a check of the list of `repo` may run: the repo's own folder, or a worktree the repo itself lists, under a workspaces folder. With
/// a worktree comes the git folder it shares. `None`: neither.
fn place(data: &Path, repo: &str, folder: &str) -> Option<Option<String>> {
    if folder == repo {
        return Some(None);
    }
    let common = sandbox::recorded_git(repo, folder)?;
    let under = workspaces(data).iter().any(|root| folder != root && Path::new(folder).starts_with(root));
    under.then_some(Some(common))
}

/// The folder is still the one the row was asked for.
fn same_folder(row: &CheckRunRow) -> bool {
    made_now(&row.folder).is_ok_and(|now| now == row.folder_made)
}

/// A press counts only for the list it was made under: a list approved again since was not what the owner pressed for.
fn pressed_for(row: &CheckRunRow, approved: Option<&str>) -> bool {
    row.pressed && approved == Some(row.approval.as_str())
}

/// The proof for the repo's own folder (12.1): the preparing command passed there from a press.
pub(super) fn proven(rows: &[CheckRunRow], command: &str, folder_made: &Option<String>) -> bool {
    rows.iter().any(|r| r.name.is_empty() && r.command == command && r.folder_made == *folder_made && r.state == "passed" && r.pressed)
}

/// 12.2 points 4 and 5: work not by hand needs the fence or the allow switch, and a list approved for a host that fenced starts unfenced
/// only what the owner pressed for.
fn may_start(state: &SandboxState, list: &CheckRow, row: &CheckRunRow) -> bool {
    sandbox::unattended_refusal(state, &row.by).is_none() && (sandbox::fences(state) || !list.can_fence || pressed_for(row, list.approved_hash.as_deref()))
}

/// The newest row, of those an answer is judged by, of the preparing command the list has now, in the folder `row` was asked for.
fn preparing<'a>(ctx: &Ctx<'a>, row: &CheckRunRow) -> Option<&'a CheckRunRow> {
    let command = &ctx.body?.prepare.as_ref()?.command;
    ctx.rows.iter().find(|r| r.name.is_empty() && &r.command == command && r.folder_made == row.folder_made)
}

/// Said first of a run that did not go while the owner has the fence turned off.
fn fence_off() -> String {
    tr("Máy này đang tắt hàng rào nên lệnh kiểm tra không chạy. Bật hàng rào rồi chạy lại.", "The fence is turned off on this machine, so the check command is not run. Turn the fence on, then run again.")
}

/// Said where the owner's switch for fenced runs only refuses a check, on a machine that cannot fence one.
fn only_fenced_off() -> String {
    tr("Máy này không rào được lệnh kiểm tra, mà “Chỉ chạy khi có hàng rào” đang bật, nên lệnh không được chạy.", "This machine cannot fence check commands and “Only run when fenced” is on, so the command is not run.")
}

/// The command of the list that `row` was asked with: its arguments, its time limit and its ports.
fn step(body: &Body, row: &CheckRunRow) -> Option<(Vec<String>, Duration, Vec<u16>)> {
    if row.name.is_empty() {
        return body.prepare.as_ref().filter(|p| p.command == row.command).map(|p| (p.args.clone(), PREPARE_LIMIT, Vec::new()));
    }
    let same = body.checks.iter().find(|c| c.name == row.name && c.command == row.command)?;
    Some((same.args.clone(), Duration::from_secs(u64::from(same.minutes) * 60), same.local_ports.clone()))
}

/// The repo a folder's list is kept under, the row stored there, and that row when the folder comes under it.
type ListRead = (Option<String>, Option<CheckRow>, Option<CheckRow>);

/// The checks that do not count as "Đạt" now, and what the answer was made from (14.1).
pub(in crate::host) struct Unmet {
    pub unmet: Vec<CheckUnmet>,
    /// For each of `unmet`, in its order: its state, and in the place of `stale` why it is so. For a stage's condition (16.6).
    pub causes: Vec<String>,
    /// The list the names come from.
    pub list: Option<ListNamed>,
    basis: Basis,
}

pub(in crate::host) struct ItemUnmet {
    pub task: String,
    /// The Việc's repo it was answered for.
    pub repo: Option<String>,
    pub unmet: Unmet,
}

/// What a decision reads of the store, to be compared again under a lock.
#[derive(PartialEq)]
struct Basis {
    folder: String,
    folder_made: Option<String>,
    /// The repo of the folder, when it leads to one.
    own_repo: Option<String>,
    own: Option<CheckRow>,
    /// That repo's list as the store holds it: `own` is none when the list does not apply to this folder.
    own_stored: Option<CheckRow>,
    /// The Việc's repo, when it is another one.
    other_repo: Option<String>,
    other: Option<CheckRow>,
    /// The newest row of each name run in the folder.
    rows: Vec<CheckRunRow>,
}

impl Tasks {
    /// One run by its id, for the check of a stage. Nothing is measured, so no result is called old.
    pub fn check_get(&self, a: &IdRef, by: &ItemDecider) -> Result<CheckGot, ErrorBody> {
        self.item_check(by, false)?;
        let Some(row) = self.store.check_run(&a.id).map_err(from_store)? else { return Ok(CheckGot { run: None }) };
        let state = sandbox::check_state(self.store.dir());
        let list = self.list_of(&row.repo).map_err(from_store)?;
        let body = list.as_ref().and_then(|l| serde_json::from_str::<Body>(&l.body).ok());
        let content = OnceCell::new();
        let _ = content.set(Err(tr("Lúc đó không đo được nội dung thư mục. Chạy lại.", "The content of the folder could not be measured then. Run it again.")));
        let rows = self.store.check_runs_of(&row.folder).map_err(from_store)?;
        let ctx = Ctx { state: &state, body: body.as_ref(), void: false, approved: list.as_ref().and_then(|l| l.approved_hash.as_deref()), folder: &row.folder, gone: false, content, rows: &rows };
        let run = CheckRun { stale: None, ..self.full_view(row.clone(), &ctx) };
        Ok(CheckGot { run: Some(run) })
    }

    /// What "Xong" would ask about for a Việc; `[]` when it would close.
    pub fn check_unmet(&self, a: &CheckUnmetArgs, by: &ItemDecider) -> Result<CheckUnmetOk, ErrorBody> {
        self.item_check(by, false)?;
        if self.store.item_get(&a.item).map_err(from_store)?.is_none() {
            return Err(err(ErrorCode::NotFound, tr("không có Việc này", "no such Việc")));
        }
        Ok(CheckUnmetOk { unmet: self.item_unmet(&a.item)?.map(|u| u.unmet.unmet).unwrap_or_default() })
    }

    /// The newest Lượt giao of the Việc, its folder, and `checks_unmet` for them. `None`: "Xong" closes as it did before checks. A host
    /// that runs no checks answers `None` for every Việc: no result there could ever let a close through.
    pub(in crate::host) fn item_unmet(&self, item: &str) -> Result<Option<ItemUnmet>, ErrorBody> {
        if self.checks_off() {
            return Ok(None);
        }
        let Some((task, folder)) = self.store.item_newest_root(item).map_err(from_store)? else { return Ok(None) };
        let repo = self.store.item_get(item).map_err(from_store)?.and_then(|i| i.repo);
        let unmet = self.checks_unmet(&folder, repo.as_deref(), None)?;
        Ok(Some(ItemUnmet { task, repo, unmet }))
    }

    /// The checks that do not count as "Đạt" now, in the list's order. `names`: a stage's; `None`: the ones the list requires. With
    /// `names`, one that no approved list has is `never`. `repo`: the Việc's; without `names` its list decides whenever the folder's own
    /// list requires nothing. It measures the content, so it is called with no lock held.
    pub(in crate::host) fn checks_unmet(&self, folder: &str, repo: Option<&str>, names: Option<&[String]>) -> Result<Unmet, ErrorBody> {
        let unmet_of = |name: &str, state: &str| CheckUnmet { name: name.into(), state: state.into() };
        let body_of = |l: &CheckRow| serde_json::from_str::<Body>(&l.body).ok();
        // a list that cannot be read may require anything
        let requires = |l: &CheckRow| body_of(l).is_none_or(|b| b.checks.iter().any(|c| c.required));
        let named = |l: &CheckRow, nameless| ListNamed { id: l.id.clone(), hash: list_hash(&l.repo, l.repo_made.as_deref(), l.can_fence, &l.body), nameless };
        // read nothing at a path that is no full local one, and count nothing as passed there
        let Some(folder) = local_folder(folder, resolved) else {
            let mut basis = Basis { folder: folder.into(), folder_made: None, own_repo: None, own: None, own_stored: None, other_repo: None, other: None, rows: vec![] };
            let (unmet, list) = match names {
                Some(names) => (names.iter().map(|n| unmet_of(n, "never")).collect(), None),
                // only the Việc's repo can name a list for such a folder, and only a required check of it holds the Việc
                None => {
                    basis.other_repo = repo.map(String::from);
                    basis.other = repo.map(|r| self.list_of(r)).transpose().map_err(from_store)?.flatten();
                    match basis.other.as_ref().filter(|l| requires(l)) {
                        Some(l) => (vec![unmet_of("", "stale")], Some(named(l, "not_local"))),
                        None => (vec![], None),
                    }
                }
            };
            let causes = unmet.iter().map(|u: &CheckUnmet| u.state.clone()).collect();
            return Ok(Unmet { unmet, causes, list, basis });
        };
        // a second decision waits for the first and then takes its own measurement: a decision is always fresh (10.5)
        let turn = self.check_work.turns.lock().unwrap().entry(folder.clone()).or_default().clone();
        let _turn = turn.lock().unwrap_or_else(|e| e.into_inner());
        let basis = self.check_basis(&folder, repo).map_err(from_store)?;
        let state = sandbox::check_state(self.store.dir());
        let by_other = names.is_none() && !basis.own.as_ref().is_some_and(requires);
        let list = if by_other { basis.other.as_ref() } else { basis.own.as_ref() };
        let body = list.and_then(body_of);
        let void = list.is_none_or(|l| void_of(l, sandbox::fences(&state)).is_some());
        let gone = !Path::new(&folder).is_dir();
        let ctx = Ctx { state: &state, body: body.as_ref(), void, approved: list.and_then(|l| l.approved_hash.as_deref()), folder: &folder, gone, content: OnceCell::new(), rows: &basis.rows };
        // each one with its state, and with the cause of a `stale`
        let is = |name: &str, state: &str| (unmet_of(name, state), state.to_string());
        let stale = |name: &str, cause: &str| (unmet_of(name, "stale"), cause.to_string());
        let verdict = |name: &str| {
            let row = basis.rows.iter().find(|r| r.name == name);
            if by_other {
                return Some(is(name, if row.is_some() { "stale" } else { "never" }));
            }
            if void {
                return Some(stale(name, "approval"));
            }
            let Some(row) = row else { return Some(is(name, "never")) };
            match self.stale_of(row, &ctx) {
                // the folder is gone: its last results stand for "Xong", since there is no content to look at; never for a stage
                Some("unmeasured") if gone && names.is_none() => (row.state != "passed").then(|| is(name, &row.state)),
                // the command, or a run, changed the files: they are others, as for any change
                Some("self" | "run") => Some(stale(name, "content")),
                Some(why) => Some(stale(name, why)),
                // a time out is of the command that ran: once the list has another, it says nothing about that one
                None if row.state == "timeout" && ctx.body.is_none_or(|b| step(b, row).is_none()) => Some((unmet_of(name, "timeout"), "command".to_string())),
                None => (row.state != "passed").then(|| is(name, &row.state)),
            }
        };
        let (unmet, causes): (Vec<CheckUnmet>, Vec<String>) = match (list, &body, names) {
            (None, _, Some(names)) => names.iter().map(|n| is(n, "never")).unzip(),
            (None, _, None) => Default::default(),
            (Some(_), None, Some(names)) => names.iter().map(|n| stale(n, "unreadable")).unzip(),
            (Some(_), None, None) => std::iter::once(stale("", "unreadable")).unzip(),
            (Some(_), Some(b), Some(names)) => {
                let listed = b.checks.iter().filter(|c| names.contains(&c.name)).filter_map(|c| verdict(&c.name));
                let unlisted = names.iter().filter(|n| !b.checks.iter().any(|c| &c.name == *n)).map(|n| is(n, "never"));
                listed.chain(unlisted).unzip()
            }
            (Some(_), Some(b), None) => b.checks.iter().filter(|c| c.required).filter_map(|c| verdict(&c.name)).unzip(),
        };
        let list = list.map(|l| named(l, "unreadable"));
        Ok(Unmet { unmet, causes, list, basis })
    }

    /// Whether the lists and rows `u` was made from are the ones there now. Reads the store only.
    pub(in crate::host) fn checks_same(&self, u: &Unmet) -> Result<bool, ErrorBody> {
        let was = &u.basis;
        let list = |repo: &Option<String>| repo.as_deref().map(|r| self.list_of(r)).transpose().map(Option::flatten).map_err(from_store);
        Ok(list(&was.own_repo)? == was.own_stored && list(&was.other_repo)? == was.other && self.newest_rows(&was.folder, &was.folder_made).map_err(from_store)? == was.rows)
    }

    /// The newest row of each name, of the folder that is there under this creation time.
    fn newest_rows(&self, folder: &str, folder_made: &Option<String>) -> Result<Vec<CheckRunRow>, String> {
        let mut seen = HashSet::new();
        let mut rows = self.store.check_runs_of(folder)?;
        rows.retain(|r| r.folder_made == *folder_made && seen.insert(r.name.clone()));
        Ok(rows)
    }

    fn check_basis(&self, folder: &str, repo: Option<&str>) -> Result<Basis, String> {
        let gone = !Path::new(folder).is_dir();
        let newest = self.store.check_runs_of(folder)?.into_iter().next();
        let folder_made = if gone { newest.as_ref().and_then(|r| r.folder_made.clone()) } else { made(folder).ok().flatten() };
        // `own_stored`: the row the store holds under `own_repo`; `own`: that row when the folder comes under it
        let (own_repo, own_stored, own) = if gone {
            let repo = newest.map(|r| r.repo);
            let own = repo.as_deref().map(|r| self.list_of(r)).transpose()?.flatten();
            (repo, own.clone(), own)
        } else {
            self.list_read(folder)?
        };
        // the Việc's repo and the list's are kept in one form, the main worktree's path, and compared as text
        let other_repo = repo.filter(|r| own.as_ref().is_none_or(|l| l.repo != *r)).map(String::from);
        let other = other_repo.as_deref().map(|r| self.list_of(r)).transpose()?.flatten();
        let rows = self.newest_rows(folder, &folder_made)?;
        Ok(Basis { folder: folder.into(), folder_made, own_repo, own, own_stored, other_repo, other, rows })
    }

    fn list_of(&self, repo: &str) -> Result<Option<CheckRow>, String> {
        Ok(self.store.check_lists(Some(repo))?.pop())
    }

    /// A folder's list, read once: its own repo's, or that of the repo it is a worktree of.
    fn list_read(&self, folder: &str) -> Result<ListRead, String> {
        if let Some(own) = self.list_of(folder)? {
            return Ok((Some(own.repo.clone()), Some(own.clone()), Some(own)));
        }
        let Some(main) = repoid::repo_key(folder) else { return Ok((None, None, None)) };
        let stored = self.list_of(&main)?;
        let own = stored.clone().filter(|_| place(self.store.dir(), &main, folder).is_some());
        Ok((Some(main), stored, own))
    }

    /// The list a folder comes under.
    pub(super) fn list_for(&self, folder: &str) -> Result<Option<CheckRow>, ErrorBody> {
        Ok(self.list_read(folder).map_err(from_store)?.2)
    }

    /// Puts the asked checks of a folder in line and wakes the worker. Answers at once, with the rows that wait or already run.
    pub fn check_run(&self, a: &CheckRunArgs, by: &ItemDecider) -> Result<CheckRunsOk, ErrorBody> {
        self.item_check(by, false)?;
        // `check.stop` stays open, so that a row already there can be ended
        if self.checks_off() {
            return Err(err(ErrorCode::InvalidArgs, "this host does not run checks"));
        }
        // as `start_run_for`
        if self.host.is_stopping() {
            return Err(err(ErrorCode::HostStopping, "the host is stopping"));
        }
        // else a later write of the rewrite would take the press from this row
        self.checks_restarted().map_err(from_store)?;
        let refuse = |vi: &str, en: &str| err(ErrorCode::InvalidArgs, tr(vi, en));
        let folder = repoid::approved_folder(&a.folder).filter(|_| full_local(&a.folder)).ok_or_else(|| refuse("Không thấy thư mục này, hoặc nó không nằm trong repo git.", "This folder is not there, or it is in no git repo."))?;
        let list = self.list_for(&folder)?.ok_or_else(|| refuse("Thư mục này chưa có lệnh kiểm tra đã duyệt.", "This folder has no approved check commands."))?;
        let body: Body = serde_json::from_str(&list.body).map_err(|_| refuse("Danh sách kiểm tra không đọc được. Duyệt lại trong Cài đặt.", "The check list cannot be read. Approve again in Settings."))?;
        let asked: Vec<String> = a.names.clone().unwrap_or_else(|| body.checks.iter().map(|c| c.name.clone()).collect());
        let mut wanted = Vec::new();
        for name in &asked {
            let command = if name.is_empty() { body.prepare.as_ref().map(|p| &p.command) } else { body.checks.iter().find(|c| &c.name == name).map(|c| &c.command) };
            wanted.push((name, command.ok_or_else(|| refuse("Danh sách không có kiểm tra này.", "The list has no such check."))?));
        }
        if wanted.is_empty() {
            return Err(refuse("Chưa chọn kiểm tra nào.", "No check was chosen."));
        }
        if let Some(item) = &a.item
            && self.store.item_get(item).map_err(from_store)?.is_none()
        {
            return Err(err(ErrorCode::NotFound, format!("no item {item}")));
        }
        if let Some(id) = &a.execution
            && self.folder_of(&self.execution(id)?).as_ref() != Some(&folder)
        {
            return Err(refuse("Lần chạy này không chạy trong thư mục đó.", "This run did not run in that folder."));
        }
        let folder_made = made(&folder).ok().flatten();
        let mut runs = Vec::new();
        for (name, command) in wanted {
            let new = CheckRunRow {
                repo: list.repo.clone(),
                folder: folder.clone(),
                folder_made: folder_made.clone(),
                name: name.clone(),
                command: command.clone(),
                approval: list.approved_hash.clone().unwrap_or_default(),
                by: by.by().to_string(),
                item_id: a.item.clone(),
                execution_id: a.execution.clone(),
                state: "waiting".into(),
                asked_at: now_iso(),
                pressed: true,
                ..Default::default()
            };
            // what was queued before a failure goes all the same
            runs.push(self.queue_check(&new).inspect_err(|_| self.checks_wake())?.0);
        }
        self.checks_wake();
        let runs = runs.into_iter().map(|row| self.bare_view(row)).collect();
        Ok(CheckRunsOk { runs })
    }

    /// Asks the checks of `folder` for work of `by` that ended "Xong" there (12.1). On a thread of its own: measuring takes up to 30 s,
    /// and the callers hold locks. The host counts it from here, so it does not end in between (AC31). With no thread nothing is asked,
    /// and "Kiểm tra" shows its button.
    pub(super) fn checks_after_work(&self, folder: String, by: String, execution: Option<String>) {
        if self.checks_off() {
            return;
        }
        let Some(me) = self.me.upgrade() else { return };
        #[cfg(test)]
        self.check_work.ended.lock().unwrap().push((folder.clone(), by.clone()));
        let asking = self.host.asking();
        let _ = std::thread::Builder::new().name("checks-ask".into()).spawn(move || {
            me.checks_queue_ended(&folder, &by, execution);
            drop(asking);
        });
    }

    /// This host runs no checks: it queues none by itself and starts none.
    pub(super) fn checks_off(&self) -> bool {
        #[cfg(test)]
        {
            self.check_work.off.load(Ordering::SeqCst)
        }
        #[cfg(not(test))]
        {
            !crate::host::runs_checks()
        }
    }

    /// Queues each check of the folder's approved list that has no ended result for the content there now and its command.
    fn checks_queue_ended(&self, folder: &str, by: &str, execution: Option<String>) {
        if !sandbox::by_hand(by) && self.store.guard_stopped() != Ok(false) {
            return;
        }
        // as for a press: a later write of the restart's rewrite would take what this one says
        if self.checks_restarted().is_err() {
            return;
        }
        let Some(folder) = repoid::approved_folder(folder).filter(|_| full_local(folder)) else { return };
        let Ok(Some(list)) = self.list_for(&folder) else { return };
        if void_of(&list, sandbox::fences(&sandbox::check_state(self.store.dir()))).is_some() {
            return;
        }
        let Ok(body) = serde_json::from_str::<Body>(&list.body) else { return };
        // 12.1: nothing is asked where the folder cannot be read
        let Ok(folder_made) = made_now(&folder) else { return };
        // in the repo's own folder nothing is asked by itself until the preparing command passed there from a press
        if folder == list.repo
            && let Some(prepare) = &body.prepare
            && !self.store.check_runs_of(&folder).is_ok_and(|rows| proven(&rows, &prepare.command, &folder_made))
        {
            return;
        }
        // what cannot be measured has no result: every check is asked, and each reads why
        let stamp = self.measure(&folder).ok().map(|c| c.stamp);
        // read after the measure, which can take long: a result written meanwhile is seen
        let Ok(rows) = self.store.check_runs_of(&folder) else { return };
        for check in &body.checks {
            let ended = |r: &CheckRunRow| matches!(r.state.as_str(), "passed" | "failed" | "timeout" | "stopped") && r.changed.is_none() && r.stamp.is_some() && r.stamp == stamp;
            if rows.iter().any(|r| r.name == check.name && r.command == check.command && r.folder_made == folder_made && ended(r)) {
                continue;
            }
            let new = CheckRunRow {
                repo: list.repo.clone(),
                folder: folder.clone(),
                folder_made: folder_made.clone(),
                name: check.name.clone(),
                command: check.command.clone(),
                approval: list.approved_hash.clone().unwrap_or_default(),
                by: by.to_string(),
                execution_id: execution.clone(),
                state: "waiting".into(),
                asked_at: now_iso(),
                ..Default::default()
            };
            if self.queue_check(&new).is_err() {
                break;
            }
        }
        self.checks_wake();
    }

    /// The row of this check in this folder that waits or runs, made when there is none (`true`).
    pub(super) fn queue_check(&self, new: &CheckRunRow) -> Result<(CheckRunRow, bool), ErrorBody> {
        let (row, made) = self.store.check_run_add(new).map_err(from_store)?;
        if made {
            {
                let _flag = self.check_work.flag.lock().unwrap();
                self.host.set_checks_waiting(true);
            }
            self.check_log("check.asked", &row);
            // the worker is busy and will not look at it before that ends
            let busy = if self.check_work.held.lock().unwrap().is_some() {
                Some("run")
            } else if self.check_work.now.lock().unwrap().is_some() {
                self.check_stands_by();
                Some(if self.headless_in(&row.folder) { "run" } else { "check" })
            } else {
                None
            };
            if let Some(word) = busy {
                self.check_work.waits.lock().unwrap().insert(row.id.clone(), word);
            }
            self.checks_push(&row.folder);
        }
        Ok((row, made))
    }

    /// A waiting row is stopped at once; a running one once its processes are gone; one that ended stays as it is.
    pub fn check_stop(&self, a: &IdRef, by: &ItemDecider) -> Result<Empty, ErrorBody> {
        self.item_check(by, false)?;
        // held over the read and the write: the worker moves a row between `waiting` and `running` under this lock, so no stop falls between
        let mut now = self.check_work.now.lock().unwrap();
        let row = self.store.check_run(&a.id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no check run {}", a.id)))?;
        // kept for a host that dies before the end is written, and for a stopped preparing command whose refusals are not written
        if matches!(row.state.as_str(), "waiting" | "running") && self.store.check_run_stop_asked(&a.id).is_err() {
            eprintln!("checks: a stop could not be written");
        }
        if row.state == "waiting" {
            let stopped = CheckRunRow { state: "stopped".into(), ended_at: Some(now_iso()), ..row };
            if self.store.check_run_update(&stopped, "waiting").map_err(from_store)? {
                drop(now);
                self.check_ended(&stopped);
                self.checks_wake();
            }
            return Ok(Empty {});
        }
        if let Some(run) = now.as_mut().filter(|run| run.id == a.id) {
            run.pressed = true;
            run.stop.store(true, Ordering::SeqCst);
            drop(now);
            // at once: a host that ends before this end is written must not run the stopped command again for what waited
            if row.name.is_empty() && row.state == "running" {
                self.refuse_unprepared(&row.folder);
            }
        }
        Ok(Empty {})
    }

    /// The stop for all automatic work on a run that goes (12.4): told to end, and its end reads `stopped`, `stop`. Unlike "Dừng" it
    /// leaves `stop_asked` unset and refuses nothing itself, so a preparing command it ends is asked again for a check by hand. `true`:
    /// this call told it.
    pub(super) fn check_sweep(&self, id: &str) -> bool {
        let mut now = self.check_work.now.lock().unwrap();
        let Some(run) = now.as_mut().filter(|run| run.id == id) else { return false };
        // a press, or the end of work by hand, since the stop listed it: it goes on (AC34)
        if self.store.check_run(id).is_ok_and(|row| row.is_some_and(|row| sandbox::by_hand(&row.by))) {
            return false;
        }
        let told = !run.stop.swap(true, Ordering::SeqCst);
        run.swept |= told;
        told
    }

    /// The list of a folder with the newest run of each of its checks, and whether each result still counts.
    pub fn check_results(&self, a: &CheckResultsArgs, by: &ItemDecider) -> Result<CheckResults, ErrorBody> {
        self.item_check(by, false)?;
        let folder = local_folder(&a.folder, resolved).ok_or_else(|| err(ErrorCode::InvalidArgs, tr("Đường dẫn thư mục không hợp lệ.", "The folder path is not valid.")))?;
        let state = sandbox::check_state(self.store.dir());
        let fenced = sandbox::fences(&state);
        let gone = !Path::new(&folder).is_dir();
        let mut rows = self.store.check_runs_of(&folder).map_err(from_store)?;
        // a run of an earlier folder at this path is not of this one
        let folder_made = if gone { rows.first().and_then(|r| r.folder_made.clone()) } else { made(&folder).ok().flatten() };
        rows.retain(|r| r.folder_made == folder_made);
        let (repo, list) = match gone {
            true => match rows.first() {
                Some(newest) => (Some(newest.repo.clone()), self.list_of(&newest.repo).map_err(from_store)?),
                None => (None, None),
            },
            false => {
                let list = self.list_for(&folder)?;
                (list.as_ref().map(|l| l.repo.clone()).or_else(|| repoid::repo_key(&folder)), list)
            }
        };
        let body = list.as_ref().and_then(|l| serde_json::from_str::<Body>(&l.body).ok());
        let void = list.as_ref().is_none_or(|l| void_of(l, fenced).is_some());
        let ctx = Ctx { state: &state, body: body.as_ref(), void, approved: list.as_ref().and_then(|l| l.approved_hash.as_deref()), folder: &folder, gone, content: OnceCell::new(), rows: &rows };
        let newest = |name: &str| rows.iter().find(|r| r.name == name).map(|r| self.full_view(r.clone(), &ctx));
        let checks = body.iter().flat_map(|b| &b.checks).map(|c| CheckLine { name: c.name.clone(), required: c.required, run: newest(&c.name) }).collect();
        let prepare = body.as_ref().and_then(|b| b.prepare.as_ref()).and_then(|_| newest(""));
        // said of the folder only when a result is there to be compared with it
        let counted = !gone && rows.iter().any(|r| matches!(r.state.as_str(), "passed" | "failed"));
        let unmeasured = counted.then(|| self.measured_here(&ctx).as_ref().err().cloned()).flatten();
        Ok(CheckResults { repo, list: list.map(|l| view(l, fenced)), checks, prepare, folder_gone: gone, unmeasured })
    }

    /// A row as it is stored, with what holds it.
    fn bare_view(&self, row: CheckRunRow) -> CheckRun {
        let waits_for = (row.state == "waiting").then(|| self.check_work.waits.lock().unwrap().get(&row.id).map(|w| w.to_string())).flatten();
        CheckRun {
            output_kept: (row.out_hash.is_some() && row.out_tail.is_none()).then_some(false),
            id: row.id,
            name: row.name,
            command: row.command,
            state: row.state,
            reason: row.reason,
            message: None,
            fenced: row.fenced,
            no_network: row.no_network,
            waits_for,
            asked_at: row.asked_at,
            started_at: row.started_at,
            ended_at: row.ended_at,
            exit_code: row.exit_code,
            stale: None,
            passed_after_fail: false,
            flagged: row.flagged,
            output: row.out_tail,
            output_bytes: row.out_bytes,
            output_hash: row.out_hash,
        }
    }

    /// The content of the answer's folder, measured at most once for the whole answer.
    fn measured_here<'c>(&self, ctx: &'c Ctx) -> &'c Result<Content, String> {
        ctx.content.get_or_init(|| self.measure(ctx.folder))
    }

    pub(super) fn measure(&self, folder: &str) -> Result<Content, String> {
        let got = crate::git::content::read(self.store.dir(), folder);
        #[cfg(test)]
        {
            self.check_work.measures.fetch_add(1, Ordering::SeqCst);
            self.at("measured");
        }
        got
    }

    #[cfg(test)]
    pub(super) fn at(&self, point: &str) {
        let due = self.check_work.hook.lock().unwrap().take_if(|due| due.0 == point);
        if let Some((_, run)) = due {
            run();
        }
    }

    /// Why a "Đạt" or "Không đạt" no longer counts; `None` for one that does, and for a row that has no result.
    fn stale_of(&self, row: &CheckRunRow, ctx: &Ctx) -> Option<&'static str> {
        if !matches!(row.state.as_str(), "passed" | "failed") {
            None
        } else if ctx.void {
            Some("approval")
        } else if ctx.body.is_none_or(|b| step(b, row).is_none()) {
            Some("command")
        } else if let Some(changed @ ("self" | "run")) = row.changed.as_deref() {
            Some(if changed == "self" { "self" } else { "run" })
        } else {
            match (!ctx.gone).then(|| self.measured_here(ctx).as_ref().ok()).flatten() {
                Some(content) if row.stamp.as_deref() == Some(content.stamp.as_str()) => None,
                Some(_) => Some("content"),
                None => Some("unmeasured"),
            }
        }
    }

    /// `bare_view`, with what only the answer to a screen says: the sentence, whether the result still counts, and a pass after a failure.
    fn full_view(&self, row: CheckRunRow, ctx: &Ctx) -> CheckRun {
        // refused for want of the preparing command, which has passed since (in the repo's own folder from a press): nothing to say
        let passed_since = row.reason.as_deref() == Some("prepare") && preparing(ctx, &row).is_some_and(|p| p.state == "passed" && (p.pressed || row.folder != row.repo));
        let message = (!passed_since && (row.state == "refused" || row.reason.as_deref() == Some("program"))).then(|| self.sentence(&row, ctx));
        let stale = self.stale_of(&row, ctx);
        // failed before on the very same content
        let passed_after_fail = row.state == "passed"
            && row.stamp.is_some()
            && ctx.rows.iter().skip_while(|r| r.id != row.id).skip(1).any(|r| r.name == row.name && r.stamp == row.stamp && r.state == "failed");
        CheckRun { message, stale: stale.map(String::from), passed_after_fail, ..self.bare_view(row) }
    }

    /// The host's sentence for a refused run, and for a program that could not start. It may hold a command or a path.
    fn sentence(&self, row: &CheckRunRow, ctx: &Ctx) -> String {
        match row.reason.as_deref().unwrap_or_default() {
            "approval" => tr("Duyệt không còn hiệu lực. Duyệt lại trong Cài đặt.", "The approval no longer holds. Approve again in Settings."),
            "gone" => tr("Danh sách kiểm tra đã đổi từ lúc bấm chạy. Chạy lại để dùng lệnh đang có.", "The check list changed after Run was pressed. Run again to use the commands there are now."),
            // asked again from what stands now
            "fence" => {
                // one that started (`fenced` says how) was let through: it never reads as one nobody pressed for
                let unpressed = !sandbox::fences(ctx.state) && row.fenced.is_none() && !pressed_for(row, ctx.approved);
                // the owner's switch for fenced runs only: no press starts it
                let only = sandbox::refusal(ctx.state);
                let restarted = row.by.starts_with("restart:") && row.fenced.is_none();
                // the fence the owner turned off is said first, also of one that waited through a restart; a machine with none
                // has nothing to turn on
                if ctx.state.set.off && ctx.state.missing.is_none() && (unpressed || only.is_some()) {
                    fence_off()
                } else if only.is_some() {
                    only_fenced_off()
                } else if unpressed && restarted {
                    tr("App đã khởi động lại khi kiểm tra đang chờ. Bấm “Chạy lại” để chạy không rào.", "The app restarted while the check was waiting. Press “Run again” to run it without the fence.")
                } else if unpressed {
                    tr("Máy này không rào được lệnh kiểm tra, và chưa có ai bấm chạy. Bấm “Chạy lại” để chạy không rào.", "This machine cannot fence check commands, and nobody has pressed to run it. Press “Run again” to run it without the fence.")
                } else if restarted {
                    tr("App đã khởi động lại khi kiểm tra đang chờ. Bấm chạy lại để tiếp tục.", "The app restarted while the check was waiting. Press run again to continue.")
                } else {
                    tr("Không dựng được hàng rào, nên lệnh không được chạy.", "The fence could not be built, so the command was not run.")
                }
            }
            "folder" if !same_folder(row) => tr("Thư mục không còn.", "The folder is gone."),
            "folder" => tr("Thư mục này không còn là worktree của repo đã duyệt.", "This folder is no longer a worktree of the approved repo."),
            "unmeasured" => self.measured_here(ctx)
                .as_ref()
                .err()
                .cloned()
                .unwrap_or_else(|| tr("Lúc đó không đo được nội dung thư mục. Chạy lại.", "The content of the folder could not be measured then. Run again.")),
            "prepare" => {
                let prepare = preparing(ctx, row);
                match prepare.map(|p| (p.state.as_str(), p.exit_code, &p.command)) {
                    Some(("failed", Some(code), command)) => tr(format!("Chuẩn bị không đạt ({command}, mã thoát {code})."), format!("Setup did not pass ({command}, exit code {code}).")),
                    Some(("timeout", ..)) => tr("Chuẩn bị quá giờ.", "Setup ran out of time."),
                    Some(("stopped", ..)) => tr("Chuẩn bị đã bị dừng.", "Setup was stopped."),
                    // asked from what stands now, as for the fence: no press is invited that the owner's switch refuses
                    // in the app's language; a fence turned off is said only where the switch refuses: without the switch the press runs
                    _ if row.folder == row.repo => match sandbox::refusal(ctx.state) {
                        Some(_) if ctx.state.set.off && ctx.state.missing.is_none() => fence_off(),
                        Some(_) => only_fenced_off(),
                        None if !sandbox::fences(ctx.state) => tr("Lệnh chuẩn bị chưa chạy đạt ở thư mục chính của repo. Bấm “Chạy lại” để chạy không rào.", "The setup command has not passed in the repo's own folder yet. Press “Run again” to run it without the fence."),
                        None => tr("Lệnh chuẩn bị chưa chạy đạt ở thư mục chính của repo. Bấm “Chạy lại” để chạy nó.", "The setup command has not passed in the repo's own folder yet. Press “Run again” to run it."),
                    },
                    _ => tr("Chuẩn bị không đạt.", "Setup did not pass."),
                }
            }
            "port" => {
                let ports = ctx.body.and_then(|b| step(b, row)).map(|(_, _, ports)| ports.iter().map(u16::to_string).collect::<Vec<_>>().join(", ")).unwrap_or_default();
                tr(
                    format!("Một trong các cổng đã khai ({ports}) đang có chương trình khác dùng. Đóng chương trình đó rồi chạy lại."),
                    format!("Another program is using one of the named ports ({ports}). Close that program, then run again."),
                )
            }
            "program" => {
                let program = ctx.body.and_then(|b| step(b, row)).and_then(|(args, ..)| args.into_iter().next()).unwrap_or_else(|| row.command.clone());
                let mut says = tr(format!("Không khởi động được {program}. Xem nó đã được cài trên máy của host chưa."), format!("{program} could not be started. See that it is installed on the host's machine."));
                if cfg!(windows) {
                    says += &tr(" Tham số có dấu như & hoặc % cũng có thể bị từ chối.", " An argument with a sign such as & or % may also be refused.");
                }
                says
            }
            _ => String::new(),
        }
    }

    // ---- the worker ----

    /// Ends what the last host left running and starts the worker. Called once, when the host starts.
    pub fn checks_start(&self) {
        self.checks_take_over();
        let (tx, rx) = channel();
        *self.check_work.wake.lock().unwrap() = Some(tx);
        let me = self.me.clone();
        let started = std::thread::Builder::new().name("checks".into()).spawn(move || loop {
            let Some(tasks) = me.upgrade() else { break };
            let again = tasks.checks_pass();
            drop(tasks);
            let got = match again {
                Some(wait) => rx.recv_timeout(wait),
                None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
            };
            if got == Err(RecvTimeoutError::Disconnected) {
                break;
            }
        });
        if started.is_err() {
            eprintln!("checks: the worker cannot start");
        }
    }

    /// The runs the last host left open are `lost`; what it left of their processes holds new ones until it is gone. What waited stays,
    /// no longer counted as by hand.
    pub(super) fn checks_take_over(&self) {
        *self.check_work.restart_due.lock().unwrap() = true;
        if self.checks_restarted().is_err() {
            eprintln!("checks: what waited cannot be taken over; no check starts until it is");
        }
        for row in self.store.check_runs_open().unwrap_or_default() {
            if row.state == "running" {
                self.check_adrift(row);
            }
        }
        *self.check_work.held.lock().unwrap() = Some(Held { left: Left::find(self.store.dir()), row: None });
    }

    /// Writes the `restart:` rewrite when it is still due, under its lock, so that nothing is asked in between.
    fn checks_restarted(&self) -> Result<(), String> {
        let mut due = self.check_work.restart_due.lock().unwrap();
        if *due {
            self.store.check_runs_restart()?;
            *due = false;
        }
        Ok(())
    }

    /// The runs whose end the store has not taken yet: they read `running` and go no more. One on its way back to `waiting` is not
    /// among them: written later it would start by itself, so the re-arm waits until the store has it, and then ends it.
    pub(super) fn checks_unwritten(&self) -> Vec<String> {
        self.check_work.unwritten.lock().unwrap().iter().filter(|row| row.state != "waiting").map(|row| row.id.clone()).collect()
    }

    /// A row that reads `running` with nothing of this host behind it: `lost`, or `stopped` when the owner had stopped it.
    fn check_adrift(&self, row: CheckRunRow) {
        let state = if row.stop_asked { "stopped" } else { "lost" };
        let lost = CheckRunRow { state: state.into(), ended_at: Some(now_iso()), ..row };
        let written = self.store.check_run_update(&lost, "running");
        self.check_wrote(lost, written);
    }

    pub(super) fn checks_wake(&self) {
        if let Some(wake) = self.check_work.wake.lock().unwrap().as_ref() {
            let _ = wake.send(());
        }
    }

    /// The host ends: nothing new starts and what runs is stopped.
    pub(super) fn checks_halt(&self) {
        self.check_work.halt.store(true, Ordering::SeqCst);
        if let Some(now) = self.check_work.now.lock().unwrap().as_ref() {
            now.stop.store(true, Ordering::SeqCst);
        }
        // a worker that looks at left-over processes sleeps: it is to stop counting them now
        self.checks_wake();
    }

    /// The host is ending, or starts nothing new (as `start_run_for`): no check starts, and what waits stays for the next host.
    fn checks_closed(&self) -> bool {
        self.check_work.halt.load(Ordering::SeqCst) || self.host.is_stopping()
    }

    /// Where a run was started, for a `check.run` that names it.
    pub(super) fn checks_run_in(&self, execution: &str, cwd: &str) -> String {
        let cwd = resolved(cwd);
        let mut unkept = self.check_work.unkept.lock().unwrap();
        match self.store.execution_ran_in(execution, &cwd) {
            Ok(()) => unkept.remove(execution),
            Err(_) => {
                eprintln!("checks: the folder of a run could not be kept");
                unkept.insert(execution.into())
            }
        };
        cwd
    }

    /// A lần chạy with no person at it starts in `cwd`: a check going there no longer counts.
    pub(super) fn checks_run_started(&self, execution: &str, cwd: &str) {
        let cwd = self.checks_run_in(execution, cwd);
        let going = self.check_work.now.lock().unwrap().as_ref().map(|now| (now.id.clone(), now.folder.clone()));
        if let Some((id, folder)) = going
            && Path::new(&cwd).starts_with(&folder)
        {
            let _ = self.store.check_run_changed_by_a_run(&id);
        }
    }

    /// Where a run runs: what it was started in, else its Task's folder; `None` when that is not known.
    pub(super) fn folder_of(&self, e: &Execution) -> Option<String> {
        // what cannot be read or was not written is not the Task's folder: `None` counts as a run that may be anywhere
        if self.check_work.unkept.lock().unwrap().contains(&e.id) {
            return None;
        }
        match self.store.execution_folder(&e.id) {
            Ok(Some(cwd)) => Some(cwd).filter(|c| !c.is_empty()),
            Ok(None) => self.task(&e.task_id).ok().map(|t| resolved(&t.cwd)),
            Err(_) => None,
        }
    }

    fn headless_in(&self, folder: &str) -> bool {
        // at the folder or under it, as `busy_in` counts; what cannot be read may be a run in this folder
        self.store.executions_open().map_or(true, |open| open.iter().any(|e| e.runtime != "terminal" && e.mode == RunMode::Headless && self.folder_of(e).is_none_or(|at| Path::new(&at).starts_with(folder))))
    }

    /// Runs every waiting row that can go, oldest first. Answers how long the worker sleeps at most; `None`: until it is woken.
    pub(super) fn checks_pass(&self) -> Option<Duration> {
        if self.checks_off() {
            return None;
        }
        loop {
            if self.check_work.halt.load(Ordering::SeqCst) {
                // what a check left stays, row and note, for the next host; this one stops counting it, so that a kill does not wait for
                // it. A graceful end does not come here: it waits for the left-over processes, which are still looked at
                if self.check_work.held.lock().unwrap().take().is_some_and(|held| held.row.is_some()) {
                    self.host.run_ended();
                }
                return None;
            }
            let unwritten = std::mem::take(&mut *self.check_work.unwritten.lock().unwrap());
            for row in unwritten {
                let written = self.store.check_run_update(&row, "running");
                self.check_wrote(row, written);
            }
            // before the rows are read: a preparing row is made from a waiting one, with its `by` and `pressed`
            if self.checks_restarted().is_err() {
                return Some(LOOK_AGAIN);
            }
            // the host is busy while a row waits: written from the rows this pass reads, under the lock `queue_check` writes it
            // under, and left as it was where they cannot be read
            let open = {
                let _flag = self.check_work.flag.lock().unwrap();
                let Ok(open) = self.store.check_runs_open() else { return Some(LOOK_AGAIN) };
                self.host.set_checks_waiting(open.iter().any(|r| r.state == "waiting"));
                open
            };
            // the read at the start of this host may have failed: what none of its runs left `running` is lost
            if self.check_work.now.lock().unwrap().is_none() {
                for row in open.iter().filter(|r| r.state == "running") {
                    let unwritten = self.check_work.unwritten.lock().unwrap().iter().any(|u| u.id == row.id);
                    if !unwritten {
                        self.check_adrift(row.clone());
                    }
                }
            }
            let waiting = open.into_iter().filter(|r| r.state == "waiting");
            if self.checks_held() {
                self.place_forget(&Of::Check);
                waiting.for_each(|row| self.check_waits(&row, "run"));
                return Some(LOOK_AGAIN);
            }
            let mut again = None;
            let (mut moved, mut placing) = (false, false);
            // as the line of places does: the machine is looked at again once for the rows of one reading, for the first that needs it
            let mut probed = false;
            for row in waiting {
                if self.checks_closed() {
                    break;
                }
                match self.check_go(row.clone(), &mut probed) {
                    Went::Moved => {
                        moved = true;
                        break;
                    }
                    Went::Waits(word) => {
                        placing |= word == "place";
                        self.check_waits(&row, word);
                        if word == "port" {
                            again = Some(PORT_AGAIN);
                        }
                    }
                    Went::Stuck => again = Some(LOOK_AGAIN),
                }
            }
            if !moved {
                // a row that waits for something else holds nobody back
                if !placing {
                    self.place_forget(&Of::Check);
                }
                return again.or_else(|| (!self.check_work.unwritten.lock().unwrap().is_empty()).then_some(LOOK_AGAIN));
            }
        }
    }

    /// Whether no check may start for what is still there: processes of an earlier check, or of an agent run of an earlier host
    /// (12.4). Both are asked every time, so that each ends what it knows to be its.
    fn checks_held(&self) -> bool {
        let agents = self.registry.left_behind();
        self.checks_left() || agents
    }

    /// Whether processes of an earlier check are still there. Once they are gone, the run that left them is written.
    fn checks_left(&self) -> bool {
        // taken out for the look, which runs `ps`: a press does not wait for it. Once the worker runs, only it puts one here.
        let taken = self.check_work.held.lock().unwrap().take();
        let Some(mut held) = taken else { return false };
        if !held.left.look(Instant::now()) {
            *self.check_work.held.lock().unwrap() = Some(held);
            return true;
        }
        if let Some(row) = held.row {
            self.check_finished(row);
        }
        false
    }

    fn check_waits(&self, row: &CheckRunRow, word: &'static str) {
        if self.check_work.waits.lock().unwrap().insert(row.id.clone(), word) != Some(word) {
            self.checks_push(&row.folder);
        }
    }

    /// The start gate (12.2 points 4 to 6) asked ahead of the start, which asks it again as it writes. `Some`: the row does not go on.
    fn check_gate(&self, id: &str, state: &SandboxState, list: &CheckRow) -> Option<Went> {
        match self.store.check_run_gate(id, |row| may_start(state, list, row), None) {
            Ok(CheckGate::Open) => None,
            Ok(CheckGate::Ended(ended)) => {
                self.check_ended(&ended);
                Some(Went::Moved)
            }
            Ok(CheckGate::Moved) => Some(Went::Moved),
            Err(_) => Some(Went::Stuck),
        }
    }

    fn check_refused(&self, row: CheckRunRow, reason: &str) -> Went {
        let refused = CheckRunRow { state: "refused".into(), reason: Some(reason.into()), ended_at: Some(now_iso()), ..row };
        match self.store.check_run_update(&refused, "waiting") {
            Ok(true) => {
                self.check_ended(&refused);
                Went::Moved
            }
            Ok(false) => Went::Moved,
            Err(_) => Went::Stuck,
        }
    }

    /// One waiting row: refused, left to wait, or run to its end. In the order of 10.7.
    fn check_go(&self, row: CheckRunRow, probed: &mut bool) -> Went {
        let data = self.store.dir();
        if self.fence_look_checked("check").is_err() {
            return self.check_refused(row, "fence");
        }
        // one reading of the fence for the approval, the owner's switch and the run itself
        let mut state = sandbox::check_state(data);
        let Ok(list) = self.list_of(&row.repo) else { return Went::Stuck };
        let Some(list) = list else { return self.check_refused(row, "gone") };
        // A failed look at the machine is kept for a minute (Linux). Before a list approved as fenced goes without a fence, it is looked at
        // again, and the new answer is the reading.
        if !*probed && list.can_fence && !state.set.off && !sandbox::fences(&state) {
            *probed = true;
            sandbox::probe_again(data);
            state = sandbox::check_state(data);
        }
        let fenced = sandbox::fences(&state);
        if void_of(&list, fenced).is_some() {
            return self.check_refused(row, "approval");
        }
        let Ok(body) = serde_json::from_str::<Body>(&list.body) else { return self.check_refused(row, "approval") };
        let Some((argv, limit, ports)) = step(&body, &row) else { return self.check_refused(row, "gone") };
        if sandbox::refusal(&state).is_some() {
            return self.check_refused(row, "fence");
        }
        // Asked ahead too, so that a row that may not start, an automatic one while all automatic work is stopped, asks for no preparing
        // command. With "a preparing row is never less by hand than the row that asks for it" (`check_run_add`), this is what ends
        // `checks_pass`: else such a row would ask again after each preparing row the stop ended.
        if let Some(went) = self.check_gate(&row.id, &state, &list) {
            return went;
        }
        if !same_folder(&row) {
            return self.check_refused(row, "folder");
        }
        let Some(git_common) = place(data, &row.repo, &row.folder) else { return self.check_refused(row, "folder") };
        if self.headless_in(&row.folder) {
            return Went::Waits("run");
        }
        // in the repo's own folder the preparing command runs only from a press, or after it passed there
        if row.folder == row.repo
            && let Some(prepare) = &body.prepare
            && !pressed_for(&row, list.approved_hash.as_deref())
        {
            match self.prepared(&row, &prepare.command) {
                Ok(Prepared::Passed) if self.store.check_runs_of(&row.folder).is_ok_and(|rows| proven(&rows, &prepare.command, &row.folder_made)) => {}
                Ok(Prepared::Open) if !row.name.is_empty() => {}
                Err(_) => return Went::Stuck,
                _ => return self.check_refused(row, "prepare"),
            }
        }
        if !row.name.is_empty()
            && let Some(prepare) = &body.prepare
        {
            match self.prepared(&row, &prepare.command) {
                Ok(Prepared::Passed) => {}
                Ok(Prepared::Open) => return Went::Waits("check"),
                Ok(Prepared::Refused) => return self.check_refused(row, "prepare"),
                Ok(Prepared::Ask) => {
                    let new = CheckRunRow { name: String::new(), command: prepare.command.clone(), approval: list.approved_hash.clone().unwrap_or_default(), asked_at: now_iso(), pressed: false, ..row.clone() };
                    return match self.queue_check(&new) {
                        Ok((_, true)) => Went::Moved,
                        // one of an earlier list is still in line: it has its turn first
                        Ok((_, false)) => Went::Waits("check"),
                        Err(_) => Went::Stuck,
                    };
                }
                Err(_) => return Went::Stuck,
            }
        }
        if fenced && self.port_taken(&ports) {
            let since = *self.check_work.ports.lock().unwrap().entry(row.id.clone()).or_insert_with(Instant::now);
            return if since.elapsed() < PORT_WAIT { Went::Waits("port") } else { self.check_refused(row, "port") };
        }
        // free: a later wait starts from nothing
        self.check_work.ports.lock().unwrap().remove(&row.id);
        match self.check_place() {
            Ok(true) => {}
            Ok(false) => return Went::Waits("place"),
            Err(_) => return Went::Stuck,
        }
        let Ok(content) = self.measure(&row.folder) else { return self.check_refused(row, "unmeasured") };
        // the measure takes time: the fence and the list are read again, and a change of either is gone through from the start
        if sandbox::check_state(data) != state {
            return Went::Moved;
        }
        match self.list_of(&row.repo) {
            Ok(Some(again)) if again == list => {}
            Ok(_) => return Went::Moved,
            Err(_) => return Went::Stuck,
        }

        // asked again: the measure took time
        if !same_folder(&row) {
            return self.check_refused(row, "folder");
        }
        if self.checks_closed() {
            return Went::Stuck;
        }
        let stop = Arc::new(AtomicBool::new(false));
        let running = CheckRunRow { state: "running".into(), started_at: Some(now_iso()), fenced: Some(fenced), stamp: Some(content.stamp), flagged: content.flagged, ..row.clone() };
        // the row reads `running` and a stop has where to go in one step, under the lock `check_stop` holds
        {
            // the place is taken and the row written `running` in one step for the lần chạy that ask under the same lock
            let starting = self.starting.lock().unwrap();
            match self.check_place() {
                Ok(true) => {}
                Ok(false) => return Went::Waits("place"),
                Err(_) => return Went::Stuck,
            }
            let mut now = self.check_work.now.lock().unwrap();
            match self.store.check_run_gate(&row.id, |row| may_start(&state, &list, row), Some(&running)) {
                Ok(CheckGate::Open) => {
                    self.check_place_taken();
                    *now = Some(Now { id: row.id.clone(), folder: row.folder.clone(), stop: stop.clone(), pressed: false, cancelled: false, swept: false });
                }
                Ok(CheckGate::Ended(ended)) => {
                    drop((now, starting));
                    self.check_ended(&ended);
                    return Went::Moved;
                }
                Ok(CheckGate::Moved) => return Went::Moved,
                Err(_) => return Went::Stuck,
            }
        }
        if self.check_work.halt.load(Ordering::SeqCst) {
            stop.store(true, Ordering::SeqCst);
        }
        #[cfg(test)]
        self.at("taken");
        // a lần chạy that started while this was looked at: it waits again, as if the run had been seen
        if self.headless_in(&row.folder) {
            let mut now = self.check_work.now.lock().unwrap();
            // a press or a cancel that came meanwhile is kept; the host's end is neither, and leaves the row for the next one
            let stopped = now.as_ref().is_some_and(|run| run.pressed || run.cancelled);
            let back = if stopped { CheckRunRow { state: "stopped".into(), ended_at: Some(now_iso()), ..row } } else { row };
            let written = self.store.check_run_update(&back, "running");
            *now = None;
            drop(now);
            let id = back.id.clone();
            self.check_wrote(back, written);
            // back in line: the stages that show it say so
            self.check_moved(&id);
            return if stopped { Went::Moved } else { Went::Waits("run") };
        }
        self.check_work.waits.lock().unwrap().remove(&row.id);
        for other in self.store.check_runs_open().unwrap_or_default().into_iter().filter(|r| r.state == "waiting") {
            self.check_stands_by();
            self.check_waits(&other, if self.headless_in(&other.folder) { "run" } else { "check" });
        }
        self.host.run_started();
        self.check_log("check.started", &running);
        self.checks_push(&running.folder);
        self.check_moved(&running.id);

        let done = self.run_check(
            &Check {
                data,
                folder: Path::new(&running.folder),
                git_common: git_common.as_deref().map(Path::new),
                argv: &argv,
                fence: fenced.then_some(&state),
                ports: &ports,
                env_extra: state.set.env_extra.as_deref().unwrap_or_default(),
                limit,
            },
            &stop,
        );
        self.check_done(running, done);
        Went::Moved
    }

    /// Where the preparing command of `row`'s folder stands. Not asked again (12.4) after it was lost twice in a row, so that a command
    /// that brings the host down does not run at every start, nor for a check that was waiting when the owner stopped it.
    fn prepared(&self, row: &CheckRunRow, command: &str) -> Result<Prepared, String> {
        let runs = self.store.check_runs_of(&row.folder)?;
        let mut its = runs.iter().filter(|r| r.name.is_empty() && r.command == command && r.folder_made == row.folder_made);
        if its.clone().any(|r| r.state == "passed") {
            return Ok(Prepared::Passed);
        }
        if its.clone().any(|r| matches!(r.state.as_str(), "waiting" | "running")) {
            return Ok(Prepared::Open);
        }
        let failed = its.clone().any(|r| matches!(r.state.as_str(), "failed" | "timeout"));
        // newest first
        let (last, before) = (its.next(), its.next());
        let lost = |r: Option<&CheckRunRow>| r.is_some_and(|r| r.state == "lost");
        // ponytail: whole seconds, the second of the stop included; keep finer times if a check asked in it must count as asked after
        let stopped = last.is_some_and(|r| r.stop_asked && r.ended_at.as_ref().is_some_and(|ended| *ended >= row.asked_at));
        // a failure, and two losses in a row, stand until the owner presses again (PM, 2026-12-28): nothing runs it anew by itself. A
        // restart takes every press back, so a press on the row is a later one
        let stands = !row.pressed && (failed || (lost(last) && lost(before)));
        Ok(if stopped || stands { Prepared::Refused } else { Prepared::Ask })
    }

    /// A typed port is taken (macOS, where a fenced check opens the machine's own).
    fn port_taken(&self, ports: &[u16]) -> bool {
        #[cfg(target_os = "macos")]
        return crate::host::command_fence::taken(ports).is_some();
        #[cfg(not(target_os = "macos"))]
        {
            let _ = ports;
            false
        }
    }

    fn run_check(&self, check: &Check, stop: &AtomicBool) -> Done {
        #[cfg(test)]
        {
            let stand_in = self.check_work.runner.lock().unwrap().clone();
            if let Some(run) = stand_in {
                return run(check, stop);
            }
        }
        command_run::run(check, stop)
    }

    /// What the runner answered, written; with processes still there, once they are gone.
    fn check_done(&self, mut row: CheckRunRow, done: Done) {
        let (state, reason, exit_code) = match done.ended {
            Ended::Exited(Some(0)) => ("passed", None, Some(0)),
            Ended::Exited(code) => ("failed", None, code),
            Ended::TimedOut => ("timeout", None, None),
            Ended::Stopped => ("stopped", self.check_work.now.lock().unwrap().as_ref().is_some_and(|run| run.swept).then_some("stop"), None),
            // what these two say may hold a path: it goes nowhere
            Ended::NoFence(_) => ("refused", Some("fence"), None),
            Ended::NotStarted(_) => ("failed", Some("program"), None),
            Ended::PortTaken(_) => ("refused", Some("port"), None),
        };
        (row.state, row.reason, row.exit_code) = (state.into(), reason.map(String::from), exit_code);
        (row.fenced, row.no_network) = (Some(done.fenced), done.no_network);
        if done.output.hash.is_some() {
            row.out_tail = self.kept(&done.output.window);
            (row.out_hash, row.out_bytes) = (done.output.hash, Some(done.output.bytes));
        }
        // whether the command itself changed what it was to judge; what cannot be measured now may have been changed. After a stop or a
        // limit no result is judged, and nothing waits for a measure
        if matches!(done.ended, Ended::Exited(_)) && self.measure(&row.folder).ok().is_none_or(|c| Some(&c.stamp) != row.stamp.as_ref()) {
            row.changed = Some("self".into());
        }
        row.ended_at = Some(now_iso());
        match done.left {
            Some(left) => *self.check_work.held.lock().unwrap() = Some(Held { left, row: Some(row) }),
            None => self.check_finished(row),
        }
    }

    fn check_finished(&self, row: CheckRunRow) {
        let written = self.store.check_run_update(&row, "running");
        *self.check_work.now.lock().unwrap() = None;
        self.check_wrote(row, written);
        // last: a host that ends waits for this, and what the end refuses is written by then
        self.host.run_ended();
    }

    /// After the write of a row that moved on from `running`: one that ended is told, and one the store did not take is written again at each
    /// pass, at least every `LOOK_AGAIN`.
    fn check_wrote(&self, row: CheckRunRow, written: Result<bool, String>) {
        if written.is_ok() {
            self.check_place_freed();
        }
        match written {
            Ok(true) if row.state != "waiting" => self.check_ended(&row),
            Ok(_) => {}
            Err(_) => self.check_work.unwritten.lock().unwrap().push(row),
        }
    }

    /// The end of the output as it is kept: the whole window is filtered first and what stands for its last 8 KiB is kept, counted in what
    /// was printed. `None`: the values to filter with cannot be read, and nothing is kept.
    fn kept(&self, window: &[u8]) -> Option<String> {
        let filter: Arc<Filter> = self.records_run()?.filter(&self.registry.secrets())?;
        let mut cut = window.len().saturating_sub(KEPT_OUTPUT);
        // not inside a character
        while cut < window.len() && window[cut] & 0xC0 == 0x80 {
            cut += 1;
        }
        let before = String::from_utf8_lossy(&window[..cut]).len();
        Some(filter.tail(&String::from_utf8_lossy(window), before))
    }

    /// A row ended: told, and a preparing command that did not pass refuses what waited for it.
    pub(super) fn check_ended(&self, row: &CheckRunRow) {
        self.check_work.waits.lock().unwrap().remove(&row.id);
        self.check_work.ports.lock().unwrap().remove(&row.id);
        self.check_log("check.ended", row);
        self.checks_push(&row.folder);
        self.check_moved(&row.id);
        // one of a list that is no more did not run: what waits asks for the one there is now
        // one that was lost with its host runs again
        // one the stop for all automatic work ended refuses nothing: each check that waited meets the start gate by its own `by`
        if row.name.is_empty() && !matches!(row.state.as_str(), "passed" | "lost") && !matches!(row.reason.as_deref(), Some("gone" | "stop")) {
            self.refuse_unprepared(&row.folder);
        }
    }

    /// The state of a row changed: every client of a run whose stage shows it hears, and the run is looked at again.
    fn check_moved(&self, id: &str) {
        let shown = self.store.runs_showing_check(id);
        #[cfg(test)]
        let shown = if self.check_work.lookup_lost.load(Ordering::SeqCst) { Err(String::new()) } else { shown };
        match shown {
            Ok(runs) => {
                for run in runs {
                    self.push_run(&run);
                    self.kick_run(&run);
                }
            }
            // which runs show it cannot be read: each run this host knows as going is looked at again, later if need be, since this may be its
            // only wake
            Err(_) => {
                let going: Vec<String> = self.wf_runs.lock().unwrap().keys().cloned().collect();
                for run in going {
                    self.kick_later(&run);
                }
            }
        }
    }

    /// A row a stage made itself and nobody pressed for is ended, one that goes told to stop: its run was cancelled, or it could not be
    /// written down. The stop for all automatic work ends its own rows (`check_sweep`). A row that cannot be written stays.
    pub(super) fn check_cancel(&self, id: &str) {
        // held over the read and the write, as in `check_stop`
        let mut now = self.check_work.now.lock().unwrap();
        let Ok(Some(row)) = self.store.check_run(id) else { return };
        if row.pressed {
            return;
        }
        if row.state == "waiting" {
            let stopped = CheckRunRow { state: "stopped".into(), ended_at: Some(now_iso()), ..row };
            if self.store.check_run_update(&stopped, "waiting") == Ok(true) {
                drop(now);
                self.check_ended(&stopped);
                self.checks_wake();
            }
        } else if let Some(run) = now.as_mut().filter(|run| run.id == id) {
            run.cancelled = true;
            run.stop.store(true, Ordering::SeqCst);
        }
    }

    /// Whether the row goes and was told to end.
    pub(super) fn check_stopping(&self, id: &str) -> bool {
        self.check_work.now.lock().unwrap().as_ref().is_some_and(|run| run.id == id && run.stop.load(Ordering::SeqCst))
    }

    /// Refuses the checks that wait in `folder` for a preparing command that will not pass.
    fn refuse_unprepared(&self, folder: &str) {
        for waited in self.store.check_runs_open().unwrap_or_default() {
            if waited.state == "waiting" && !waited.name.is_empty() && waited.folder == folder {
                self.check_refused(waited, "prepare");
            }
        }
    }

    /// Ids, the state, the exit code and whether it was fenced: never a command, a path or output.
    fn check_log(&self, kind: &str, row: &CheckRunRow) {
        let mut data = json!({ "check": row.id, "state": row.state });
        if let Some(code) = row.exit_code {
            data["exitCode"] = json!(code);
        }
        if let Some(fenced) = row.fenced {
            data["fenced"] = json!(fenced);
        }
        if let Some(run) = &row.execution_id {
            data["execution"] = json!(run);
        }
        let item = row.item_id.clone().or_else(|| self.execution(row.execution_id.as_deref()?).ok().and_then(|e| self.corr_of(&e.task_id)));
        // no `cause`: the log keeps one only when it is the id of an event, so the run is in `execution` above
        let _ = self.log.append_linked(None, kind, data, item.as_deref(), None);
    }

    // ---- who hears of a change ----

    /// A connection asked the results of the folder `text`: from now on it hears when they change, with that same text.
    pub(in crate::host) fn checks_asked(&self, client: u64, text: &str, tell: impl FnOnce() -> Tell) {
        if !full_local(text) {
            return;
        }
        let folder = resolved(text);
        let mut askers = self.check_work.askers.lock().unwrap();
        let asker = askers.entry(client).or_insert_with(|| Asker { tell: tell(), asked: VecDeque::new() });
        asker.asked.retain(|(t, _)| t != text);
        asker.asked.push_back((text.into(), folder));
        if asker.asked.len() > SPELLINGS {
            asker.asked.pop_front();
        }
    }

    /// The connection ended.
    pub(in crate::host) fn checks_unasked(&self, client: u64) {
        self.check_work.askers.lock().unwrap().remove(&client);
    }

    fn checks_push(&self, folder: &str) {
        self.check_work.askers.lock().unwrap().retain(|_, asker| {
            asker.asked.iter().filter(|(_, at)| at == folder).all(|(text, _)| (asker.tell)(Event::Checks { folder: text.clone() }))
        });
    }
}

/// What the answer to a screen is judged by.
struct Ctx<'a> {
    state: &'a SandboxState,
    body: Option<&'a Body>,
    /// The list is void, or there is none.
    void: bool,
    /// The hash of the list as approved.
    approved: Option<&'a str>,
    folder: &'a str,
    gone: bool,
    /// The content of `folder` now, once it was asked for.
    content: OnceCell<Result<Content, String>>,
    rows: &'a [CheckRunRow],
}

/// Tests of the server: an approved list of one check for `repo`, on a host that cannot fence, and a command that only ends well. No value is
/// filtered with (nothing is printed), so no key store is asked.
#[cfg(test)]
impl Tasks {
    pub(in crate::host) fn busy_for_tests(&self) -> crate::host::Asking {
        self.host.asking()
    }

    pub(in crate::host) fn check_press_for_tests(&self, folder: &str) {
        let desk = super::items::test_desktop(self.store.dir());
        self.check_run(&CheckRunArgs { folder: folder.into(), ..Default::default() }, &desk).unwrap();
    }

    /// `false`: the store takes no start of a check, so that its row waits and nothing else goes.
    pub(in crate::host) fn check_starts_for_tests(&self, let_start: bool) {
        let text = if let_start { "DROP TRIGGER held" } else { "CREATE TRIGGER held BEFORE UPDATE OF state ON check_runs WHEN NEW.state = 'running' BEGIN SELECT RAISE(ABORT, 'held'); END" };
        self.store.conn_for_tests().execute_batch(text).unwrap();
    }

    pub(in crate::host) fn check_states_for_tests(&self, folder: &str) -> Vec<String> {
        self.store.check_runs_of(folder).unwrap().into_iter().map(|r| r.state).collect()
    }

    pub(in crate::host) fn check_list_for_tests(&self, repo: &str) {
        sandbox::reading_for_tests(self.store.dir(), Some(Some("windows")), true);
        let body = r#"{"checks":[{"name":"test","command":"npm test","args":["npm","test"],"minutes":1,"required":true}],"prepare":null}"#;
        let made = made(repo).unwrap();
        let hash = super::checks::list_hash(repo, made.as_deref(), false, body).unwrap();
        let made = made.map_or("NULL".into(), |m| format!("'{m}'"));
        self.store.conn_for_tests().execute_batch(&format!("INSERT INTO check_lists VALUES ('cl-1', '{repo}', {made}, '{body}', 0, '{hash}', 'by', 't', NULL)")).unwrap();
        *self.check_work.runner.lock().unwrap() = Some(Arc::new(|_: &Check, _: &AtomicBool| Done { ended: Ended::Exited(Some(0)), fenced: false, no_network: false, output: Default::default(), left: None }));
    }
}

#[cfg(test)]
#[path = "check_runs_tests.rs"]
mod tests;
