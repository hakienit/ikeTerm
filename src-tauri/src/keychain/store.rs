//! The macOS key-store route of `keychain.rs` (IKE-276): tokens as generic-password items of the login keychain, written and read by
//! `/usr/bin/security` only. One `Store` is one process's view: its cache, its "unavailable" mark and its migration. The process mutex is
//! taken first and held across a `security` call, so two threads never raise two unlock dialogs; `secrets.lock` is taken inside it, and
//! `change` is never called while that lock is held (a second flock in the same process would wait for the first).
use super::security::{self, Call, Op, Timeout};
use super::{all, change, file_present, locked, mode_file, pending, write_map, Cause, KErr, FILE, FILE_MODE, FILE_TMP, STORE_SERVICE};
use crate::host_proto::msg::SecretStoreState;
use crate::lang::tr;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// The longest token the key store route keeps, in bytes: its hex goes on one `security -i` line, which is cut at about 4095 bytes
/// (`security::LINE_MAX`). 1800 bytes is 3600 hex characters, and the rest of the line (service, a fixed-length account, the path) is under 300.
pub const MAX_TOKEN: usize = 1800;

/// A token a process has read, or found missing, is reused this long (AC10b): a change the other process made shows within it.
const TTL: Duration = Duration::from_secs(30);

pub enum Runner {
    /// Built by `standard()` in a product build and by the macOS-only tests of the real keychain: never in a Linux test build.
    #[cfg_attr(all(test, not(target_os = "macos")), allow(dead_code))]
    Real,
    #[cfg(test)]
    Fake(std::sync::Arc<super::fake::Fake>),
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    Keychain,
    Absent,
    Locked,
}

/// What the migrations of this process did, as counts: never a name or a value.
#[derive(Default, Clone, Copy, Debug, PartialEq)]
pub struct Report {
    pub moved: u32,
    pub differed: u32,
    /// Entries left in the file that can move.
    pub left: u32,
    /// Entries left in the file, whatever they are.
    pub kept: u32,
}

enum Got {
    Done(String),
    NotFound,
    Absent,
    Locked,
}

enum Legacy {
    Moved(String),
    None,
    Locked,
}

#[derive(Default)]
struct Inner {
    /// The key store did not answer (locked, a prompt cancelled, no answer in the bound). No `security` call follows until `retry` (D-H4-5).
    unavailable: bool,
    cache: HashMap<(String, String), (Option<String>, Instant)>,
    legacy: HashSet<(String, String)>,
    kind: Option<(Kind, Instant)>,
    /// Moves made by a pass since the last note was taken, and what a pass left in the file.
    unlogged: Report,
    left: u32,
    /// Per folder: the file as the cache was filled under: a different one empties that folder's cache (a file the owner or an old host wrote is looked at at once).
    seen: HashMap<String, Option<(std::time::SystemTime, u64)>>,
    /// The file as it was after a pass that left entries in it: not tried again until the file changes or `retry` (a poll must not add, read
    /// back and delete the same entry again and again).
    stuck: HashMap<String, (std::time::SystemTime, u64)>,
}

pub struct Store {
    runner: Runner,
    bound: Duration,
    /// macOS: tokens go to the key store. Elsewhere (Linux) the file, as before.
    mac: bool,
    /// A release build deletes the legacy item after it is moved; a debug build leaves it (the installed app still finds it).
    release: bool,
    skew: Mutex<Duration>,
    st: Mutex<Inner>,
}

/// Counts only: never a name or a value.
fn note_text(r: Report) -> String {
    tr(format!("Token: đã chuyển {} vào kho khóa (khác nhau: {}), còn {} trong tệp", r.moved, r.differed, r.left), format!("Tokens: {} moved to the key store (different: {}), {} left in the file", r.moved, r.differed, r.left))
}

fn locked_text() -> String {
    tr("Kho khóa đang khóa hoặc lời hỏi đã bị hủy.", "The key store is locked or its prompt was cancelled.")
}

fn damaged_text() -> String {
    tr("Token trong kho khóa không đọc được.", "The token in the key store cannot be read.")
}

impl KErr {
    pub fn other(msg: impl Into<String>) -> KErr {
        KErr { cause: Cause::Other, msg: msg.into() }
    }
    fn locked() -> KErr {
        KErr { cause: Cause::Unavailable, msg: locked_text() }
    }
    fn absent() -> KErr {
        KErr { cause: Cause::Absent, msg: super::absent_text() }
    }
}

/// A token name's account in the key store: `<scope>-<first 32 hex of SHA-256 of the name>`. Fixed length and only `[0-9a-f-]`, so a name
/// with `/`, a quote, a space, non-ASCII or 300 characters is as safe in a `security` line as any other, and a long name cannot push the line
/// past `security::LINE_MAX`.
fn account_of(scope: &str, name: &str) -> String {
    format!("{scope}-{}", security::hex(&Sha256::digest(name.as_bytes())[..16]))
}

/// `account_of` for a data folder (the account an item of `name` has there).
#[cfg(test)]
pub fn account(dir: &Path, name: &str) -> String {
    account_of(&scope(dir), name)
}

/// The first 16 hex characters of SHA-256 of the data folder's real path, so the app and the host agree however it is written, and no path
/// character reaches a `security` line.
pub fn scope(dir: &Path) -> String {
    let _ = std::fs::create_dir_all(dir);
    security::hex(&Sha256::digest(real_path(dir).as_os_str().as_encoded_bytes())[..8])
}

/// The folder's real path. A folder that cannot be made or resolved (its parent is a file, no right) is its real parent plus its own name, so
/// `p` and a link to `p` still have one scope; only a path with no resolvable part at all is taken as written.
fn real_path(dir: &Path) -> std::path::PathBuf {
    std::fs::canonicalize(dir)
        .or_else(|e| match (dir.parent().filter(|p| !p.as_os_str().is_empty()), dir.file_name()) {
            (Some(parent), Some(name)) => std::fs::canonicalize(parent).map(|p| p.join(name)),
            _ => Err(e),
        })
        .unwrap_or_else(|_| dir.to_path_buf())
}

/// A file entry the store can take: a name it keeps, a value that is not empty and fits in one `security -i` line. The rest stay in the file for
/// good (read from it, never counted as waiting to move: "Thử lại" cannot move them).
pub fn movable(name: &str, value: &str) -> bool {
    !super::reserved(name) && security::name_ok(name) && !value.is_empty() && value.len() <= MAX_TOKEN
}

fn file_sig(dir: &Path) -> Option<(std::time::SystemTime, u64)> {
    let m = std::fs::metadata(dir.join(FILE)).ok()?;
    Some((m.modified().ok()?, m.len()))
}

fn file_entry(dir: &Path, name: &str) -> Option<String> {
    all(dir).ok()?.remove(name)
}

impl Store {
    pub fn standard() -> Store {
        #[cfg(test)]
        return Store::with(Runner::Fake(super::fake::Fake::new("global")), cfg!(target_os = "macos"), false, Duration::from_millis(300));
        #[cfg(not(test))]
        Store::with(Runner::Real, cfg!(target_os = "macos"), !cfg!(debug_assertions), security::BOUND)
    }

    pub fn with(runner: Runner, mac: bool, release: bool, bound: Duration) -> Store {
        Store { runner, bound, mac, release, skew: Mutex::new(Duration::ZERO), st: Mutex::new(Inner::default()) }
    }

    #[cfg(test)]
    pub fn runner(&self) -> &Runner {
        &self.runner
    }

    /// Moves this store's clock on (tests of the 30 seconds).
    #[cfg(test)]
    pub fn advance(&self, by: Duration) {
        *self.skew.lock().unwrap() += by;
    }

    fn now(&self) -> Instant {
        Instant::now() + self.skew.lock().map(|s| *s).unwrap_or_default()
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.st.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub(super) fn keychain_route(&self, dir: &Path) -> bool {
        self.mac && !mode_file(dir)
    }

    /// The login keychain file, when it is there and its path is safe in an `-i` line: else there is no key store.
    fn login(&self) -> Option<String> {
        let p = match &self.runner {
            Runner::Real => security::login_keychain(&crate::host::runtime::claude::sandbox::host_home()?),
            #[cfg(test)]
            Runner::Fake(f) => f.login.clone(),
        };
        let s = p.to_str()?;
        (p.is_file() && security::path_ok(s)).then(|| s.to_string())
    }

    fn run(&self, call: &Call) -> Result<(i32, String), Timeout> {
        match &self.runner {
            Runner::Real => security::run_real(call, self.bound),
            #[cfg(test)]
            Runner::Fake(f) => f.run(call, self.bound),
        }
    }

    /// One call, the only way to reach the tool. Not made while the process is `unavailable` (unless `force`), and an answer that is not
    /// found, not found or no keychain marks it so.
    fn item(&self, i: &mut Inner, op: Op, service: &str, account: &str, hex: Option<&str>, force: bool) -> Result<Got, KErr> {
        self.ask(i, op, service, account, hex, force, true)
    }

    /// `item` that, with `mark` false, leaves the process as it found it whatever the answer is.
    #[allow(clippy::too_many_arguments)]
    fn ask(&self, i: &mut Inner, op: Op, service: &str, account: &str, hex: Option<&str>, force: bool, mark: bool) -> Result<Got, KErr> {
        let Some(kc) = self.login() else { return Ok(Got::Absent) };
        let call = security::line(op, service, account, hex, &kc).map_err(KErr::other)?;
        if i.unavailable && !force {
            return Ok(Got::Locked);
        }
        Ok(match self.run(&call) {
            // No bytes at all, to a caller that marks nothing (a run's record): the output came too late to be heard (`security.rs`), which is
            // not an empty value, and the token would go unmatched with no word. An item saved empty still prints its line end.
            Ok((0, out)) if out.is_empty() && !mark && matches!(op, Op::Find) => Got::Locked,
            Ok((0, out)) => Got::Done(out),
            Ok((44, _)) => Got::NotFound,
            Ok((37, _)) => Got::Absent,
            _ => {
                if mark {
                    i.unavailable = true;
                    i.kind = None;
                }
                Got::Locked
            }
        })
    }

    fn remember(&self, i: &mut Inner, scope: &str, name: &str, v: Option<String>) {
        let now = self.now();
        i.cache.insert((scope.to_string(), name.to_string()), (v, now));
    }

    fn find(&self, i: &mut Inner, scope: &str, name: &str) -> Result<Got, KErr> {
        self.item(i, Op::Find, STORE_SERVICE, &account_of(scope, name), None, false)
    }

    /// Write, then read back and compare: the exit code of `security -i` is not trusted. A read-back that differs removes the item just
    /// written. After an `unavailable` answer there is no read-back and no cleanup.
    fn store_value(&self, i: &mut Inner, scope: &str, name: &str, value: &str) -> Result<(), KErr> {
        let acct = account_of(scope, name);
        match self.item(i, Op::Add, STORE_SERVICE, &acct, Some(&security::hex(value.as_bytes())), false)? {
            Got::Done(_) => {}
            Got::Absent => return Err(KErr::absent()),
            Got::Locked => return Err(KErr::locked()),
            Got::NotFound => return Err(KErr::other("the key store did not keep the token")),
        }
        match self.find(i, scope, name)? {
            Got::Done(out) if security::unhex(out.trim_end_matches('\n')).as_deref() == Some(value) => Ok(()),
            Got::Locked => Err(KErr::locked()),
            Got::Absent => Err(KErr::absent()),
            _ => {
                let _ = self.item(i, Op::Delete, STORE_SERVICE, &acct, None, false);
                Err(KErr::other(tr("Kho khóa không giữ đúng token; chưa lưu.", "The key store did not keep the token as written; it was not saved.")))
            }
        }
    }

    /// The item of the release before, moved once per name per process (AC7).
    fn legacy(&self, i: &mut Inner, scope: &str, name: &str) -> Legacy {
        if !i.legacy.insert((scope.to_string(), name.to_string())) {
            return Legacy::None;
        }
        match self.item(i, Op::Find, super::SERVICE, name, None, false) {
            Ok(Got::Done(out)) => {
                let v = out.trim_end_matches('\n').to_string();
                if v.is_empty() {
                    return Legacy::None;
                }
                match self.store_value(i, scope, name, &v) {
                    Ok(()) => {
                        if self.release {
                            let _ = self.item(i, Op::Delete, super::SERVICE, name, None, false);
                        }
                        Legacy::Moved(v)
                    }
                    Err(_) if i.unavailable => Legacy::Locked,
                    Err(_) => Legacy::None,
                }
            }
            Ok(Got::Locked) => Legacy::Locked,
            _ => Legacy::None,
        }
    }

    /// Moves `secrets.json` into the key store, under `secrets.lock`: write, read back, and only then remove that entry. The file's value
    /// wins over a different one in the store (M2). A file that cannot be read stays as it is. Stops at once when the store is `unavailable`
    /// or absent, leaving the rest in the file.
    fn migrate(&self, i: &mut Inner, dir: &Path, scope: &str) {
        if i.unavailable || all(dir).is_err() || i.stuck.get(scope).is_some_and(|s| Some(*s) == file_sig(dir)) {
            return;
        }
        let r = locked(dir, || {
            let Ok(map) = all(dir) else { return Report::default() };
            let mut keep = map.clone();
            let mut rep = Report::default();
            for (name, fv) in &map {
                if !movable(name, fv) {
                    continue;
                }
                let found = match self.find(i, scope, name) {
                    Ok(Got::Done(out)) => Some(security::unhex(out.trim_end_matches('\n'))),
                    Ok(Got::NotFound) => None,
                    _ => break,
                };
                if found.as_ref().is_none_or(|v| v.as_deref() != Some(fv.as_str())) {
                    if self.store_value(i, scope, name, fv).is_err() {
                        if i.unavailable {
                            break;
                        }
                        continue;
                    }
                    rep.differed += u32::from(found.is_some());
                }
                self.remember(i, scope, name, Some(fv.clone()));
                keep.remove(name);
                rep.moved += 1;
            }
            rep.left = keep.iter().filter(|(n, v)| movable(n, v)).count() as u32;
            rep.kept = keep.len() as u32;
            if keep.len() != map.len() {
                if keep.is_empty() {
                    let _ = std::fs::remove_file(dir.join(FILE));
                    let _ = std::fs::remove_file(dir.join(FILE_TMP));
                } else if write_map(dir, &keep).is_err() {
                    rep.left = map.iter().filter(|(n, v)| movable(n, v)).count() as u32;
                }
            }
            rep
        });
        if let Ok(rep) = r {
            match file_sig(dir).filter(|_| rep.kept > 0) {
                Some(sig) => i.stuck.insert(scope.to_string(), sig),
                None => i.stuck.remove(scope),
            };
            i.unlogged = Report { moved: i.unlogged.moved + rep.moved, differed: i.unlogged.differed + rep.differed, left: 0, kept: 0 };
            i.left = rep.left;
        }
        i.seen.insert(scope.to_string(), file_sig(dir));
    }

    /// Before a read or a write: a file that is not the one the cache was filled under empties it, and a file that is there is moved in
    /// (a pass that left entries is not repeated until the file changes, or `retry`).
    fn sync(&self, i: &mut Inner, dir: &Path, scope: &str) {
        let sig = file_sig(dir);
        if sig != i.seen.get(scope).copied().flatten() {
            i.cache.retain(|(s, _), _| s != scope);
            i.seen.insert(scope.to_string(), sig);
        }
        if file_present(dir) {
            self.migrate(i, dir, scope);
        }
    }

    /// The file's own entry, which is remembered like an answer of the store: a poll with a token that stays in the file, or with none, makes
    /// no further call inside the 30 seconds.
    fn read_file(&self, i: &mut Inner, dir: &Path, scope: &str, name: &str) -> Result<Option<String>, KErr> {
        let v = file_entry(dir, name);
        self.remember(i, scope, name, v.clone());
        Ok(v)
    }

    pub fn get(&self, dir: &Path, name: &str) -> Result<Option<String>, KErr> {
        if !self.keychain_route(dir) || !security::name_ok(name) {
            return Ok(file_entry(dir, name));
        }
        let scope = scope(dir);
        let mut i = self.lock();
        // the file is looked at before the cache: one written again by a host of the release before is moved by this call (AC5)
        self.sync(&mut i, dir, &scope);
        if let Some((v, at)) = i.cache.get(&(scope.clone(), name.to_string())).cloned()
            && self.now().saturating_duration_since(at) < TTL
        {
            return Ok(v);
        }
        let blocked = |dir: &Path| file_entry(dir, name).map(Some).ok_or_else(KErr::locked);
        if i.unavailable {
            return blocked(dir);
        }
        match self.find(&mut i, &scope, name)? {
            Got::Done(out) => {
                let v = security::unhex(out.trim_end_matches('\n')).ok_or_else(|| KErr::other(damaged_text()))?;
                self.remember(&mut i, &scope, name, Some(v.clone()));
                Ok(Some(v))
            }
            Got::NotFound => match self.legacy(&mut i, &scope, name) {
                Legacy::Moved(v) => {
                    self.remember(&mut i, &scope, name, Some(v.clone()));
                    Ok(Some(v))
                }
                Legacy::Locked => blocked(dir),
                Legacy::None => self.read_file(&mut i, dir, &scope, name),
            },
            Got::Absent => self.read_file(&mut i, dir, &scope, name),
            Got::Locked => blocked(dir),
        }
    }

    pub fn set(&self, dir: &Path, name: &str, value: &str) -> Result<(), KErr> {
        if !self.keychain_route(dir) {
            return change(dir, |m| drop(m.insert(name.to_string(), value.to_string()))).map_err(KErr::other);
        }
        if !security::name_ok(name) {
            return Err(KErr::other(tr("Tên token có ký tự không hợp lệ.", "The token name has characters that are not allowed.")));
        }
        if value.is_empty() {
            return Err(KErr::other(tr("Token rỗng.", "The token is empty.")));
        }
        if value.len() > MAX_TOKEN {
            return Err(KErr::other(tr(format!("Token dài quá {MAX_TOKEN} byte, kho khóa không giữ được."), format!("The token is longer than {MAX_TOKEN} bytes; the key store cannot keep it."))));
        }
        let scope = scope(dir);
        let mut i = self.lock();
        self.sync(&mut i, dir, &scope);
        if i.unavailable {
            return Err(KErr::locked());
        }
        self.store_value(&mut i, &scope, name, value)?;
        self.remember(&mut i, &scope, name, Some(value.to_string()));
        if file_present(dir) {
            let _ = change(dir, |m| drop(m.remove(name)));
        }
        Ok(())
    }

    pub fn delete(&self, dir: &Path, name: &str) -> Result<(), KErr> {
        let from_file = |dir: &Path| if file_present(dir) { change(dir, |m| drop(m.remove(name))).map_err(KErr::other) } else { Ok(()) };
        if !self.keychain_route(dir) || !security::name_ok(name) {
            return from_file(dir);
        }
        let scope = scope(dir);
        let mut i = self.lock();
        let acct = account_of(&scope, name);
        let gone = self.item(&mut i, Op::Delete, STORE_SERVICE, &acct, None, false);
        let down = matches!(gone, Ok(Got::Locked));
        if self.release && !down {
            let _ = self.item(&mut i, Op::Delete, super::SERVICE, name, None, false);
        }
        from_file(dir)?;
        gone?;
        if down {
            return Err(KErr::locked());
        }
        self.remember(&mut i, &scope, name, None);
        Ok(())
    }

    fn kind(&self, i: &mut Inner, scope: &str) -> Kind {
        if i.unavailable {
            return Kind::Locked;
        }
        if let Some((k, at)) = i.kind
            && self.now().saturating_duration_since(at) < TTL
        {
            return k;
        }
        let k = match self.find(i, scope, "store-probe") {
            Ok(Got::Done(_) | Got::NotFound) => Kind::Keychain,
            Ok(Got::Absent) => Kind::Absent,
            _ => Kind::Locked,
        };
        if k != Kind::Locked {
            i.kind = Some((k, self.now()));
        }
        k
    }

    pub fn state(&self, dir: &Path) -> SecretStoreState {
        let st = |kind: &str, reason: Option<&str>, in_file: bool, pending: u32| SecretStoreState { kind: kind.into(), reason: reason.map(String::from), in_file, pending };
        if !self.mac {
            let unreadable = file_present(dir) && all(dir).is_err();
            return st("file", Some(if unreadable { "unreadable" } else { "linux" }), false, 0);
        }
        if mode_file(dir) {
            return st("file", Some("switch"), true, 0);
        }
        if file_present(dir) && all(dir).is_err() {
            return st("file", Some("unreadable"), false, 0);
        }
        let scope = scope(dir);
        let mut i = self.lock();
        self.sync(&mut i, dir, &scope);
        let left = pending(dir);
        match self.kind(&mut i, &scope) {
            Kind::Keychain => st("keychain", None, false, left),
            Kind::Absent if left > 0 => st("file", Some("legacy"), false, left),
            Kind::Absent => st("absent", None, false, 0),
            Kind::Locked => st("unavailable", Some("locked"), false, left),
        }
    }

    /// The host's start: moves what `secrets.json` holds, and asks nothing when there is no such file. The text is counts only.
    pub fn start(&self, dir: &Path) -> Option<String> {
        if !self.keychain_route(dir) || !file_present(dir) {
            return None;
        }
        let scope = scope(dir);
        let mut i = self.lock();
        self.sync(&mut i, dir, &scope);
        let r = Report { left: i.left, ..std::mem::take(&mut i.unlogged) };
        (r.moved + r.left > 0).then(|| note_text(r))
    }

    /// The moves a `get`, a `set` or a `state` made since the last note, as counts for the host's log (AC5): none when nothing moved.
    pub fn take_note(&self) -> Option<String> {
        let mut i = self.lock();
        let r = Report { left: i.left, ..std::mem::take(&mut i.unlogged) };
        (r.moved > 0).then(|| note_text(r))
    }

    /// The per-host switch (D-H4-1, D-H4-6). On is accepted only where the store is absent or unavailable: the store is asked once now,
    /// whatever the mark says, because the owner pressed it. Off is always allowed and moves nothing.
    pub fn set_in_file(&self, dir: &Path, on: bool) -> Result<(), KErr> {
        let path = dir.join(FILE_MODE);
        if !on {
            return match std::fs::remove_file(&path) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(KErr::other(e.to_string())),
                _ => Ok(()),
            };
        }
        if !self.mac {
            return Err(KErr::other(tr("Máy này giữ token trong tệp, không có công tắc.", "This machine keeps tokens in a file; there is no switch.")));
        }
        let scope = scope(dir);
        {
            let mut i = self.lock();
            if let Ok(Got::Done(_) | Got::NotFound) = self.item(&mut i, Op::Find, STORE_SERVICE, &account_of(&scope, "store-probe"), None, true) {
                i.unavailable = false;
                return Err(KErr::other(tr("Kho khóa đang dùng được; không chuyển token sang tệp.", "The key store works; tokens are not moved to a file.")));
            }
        }
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let _ = std::fs::create_dir_all(dir);
        std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&path).and_then(|mut f| f.write_all(b"file\n")).map_err(|e| KErr::other(e.to_string()))
    }

    /// Whether a call for a run's record can be made without the system's dialog. A file route needs no call. Asked with no lock held, so a
    /// question that did not come back would hold the reading thread and nothing else.
    pub fn quiet(&self, dir: &Path) -> bool {
        !self.keychain_route(dir) || self.login_quiet()
    }

    fn login_quiet(&self) -> bool {
        match &self.runner {
            Runner::Real => self.login().is_some_and(|path| security::quiet_real(&path)),
            #[cfg(test)]
            Runner::Fake(f) => f.quiet(),
        }
    }

    /// `keychain::read` on macOS and Linux. The key store is asked for one item at a time, `quiet` before each and the lock held for that
    /// one call. A name with no item here may still have the one of the release before IKE-276, which only a `get` moves: it is read too,
    /// and nothing is moved.
    pub fn read(&self, dir: &Path, name: &str) -> Result<Option<String>, KErr> {
        if !self.keychain_route(dir) || !security::name_ok(name) {
            return Ok(super::record_map(dir).map_err(KErr::other)?.remove(name));
        }
        let find = |service: &str, account: &str| {
            if !self.quiet(dir) {
                return Err(KErr::locked());
            }
            match self.ask(&mut self.lock(), Op::Find, service, account, None, false, false)? {
                Got::Done(out) => Ok(Some(out.trim_end_matches('\n').to_string())),
                Got::NotFound => Ok(None),
                Got::Absent => Err(KErr::absent()),
                Got::Locked => Err(KErr::locked()),
            }
        };
        match find(STORE_SERVICE, &account_of(&scope(dir), name))? {
            Some(hex) => security::unhex(&hex).map(Some).ok_or_else(|| KErr::other(damaged_text())),
            // the builder refuses such an account, so `legacy` can never have read one either
            None if name.starts_with('-') => Ok(None),
            None => Ok(find(super::SERVICE, name)?.filter(|v| !v.is_empty())),
        }
    }

    /// `chain_get` on the terms of `read`. The key is in the login keychain also with the switch on, so it is asked for there; but then a
    /// keychain that cannot be asked (none, not quiet, or marked) is no key at all, `Ok(None)`: the switch would else end every record. A
    /// call that fails is an error here, which `Keeper::peek` takes the same way with the switch on.
    #[cfg(target_os = "macos")]
    pub fn chain_peek(&self, dir: &Path, name: &str) -> Result<Option<String>, KErr> {
        // read by itself: the lock is free again before the question
        let marked = self.lock().unavailable;
        let closed = if self.login().is_none() {
            Some(KErr::absent())
        } else if marked || !self.login_quiet() {
            Some(KErr::locked())
        } else {
            None
        };
        if let Some(e) = closed {
            return if mode_file(dir) { Ok(None) } else { Err(e) };
        }
        let account = account_of(&scope(dir), name);
        let mut i = self.lock();
        match self.ask(&mut i, Op::Find, STORE_SERVICE, &account, None, false, false)? {
            Got::Done(out) => security::unhex(out.trim_end_matches('\n')).map(Some).ok_or_else(|| KErr::other(damaged_text())),
            Got::NotFound => Ok(None),
            Got::Absent | Got::Locked => Err(KErr::locked()),
        }
    }

    /// Drops what this process remembers of one token, so the next `get` reads the store: used where a stale answer would be wrong (the bot
    /// starts, a monitor runs for the first time or by hand), because the app process may have saved the token a moment ago. Polling keeps the
    /// 30 seconds.
    pub fn forget(&self, dir: &Path, name: &str) {
        let scope = scope(dir);
        self.lock().cache.remove(&(scope, name.to_string()));
    }

    /// The audit chain key (9.4 of docs/v1-2-audit-spec.md): `find` straight to the key store, never the file, the cache, the legacy item or
    /// the switch. `Absent` only when there is no login keychain; locked, cancelled, no answer, a failed start of `security` and exit 37
    /// (which a token read takes for "no key store") are all `Unavailable`. Exit 44 is `Ok(None)`.
    #[cfg(target_os = "macos")]
    pub fn chain_get(&self, dir: &Path, name: &str) -> Result<Option<String>, KErr> {
        if self.login().is_none() {
            return Err(KErr::absent());
        }
        let scope = scope(dir);
        let mut i = self.lock();
        match self.find(&mut i, &scope, name)? {
            Got::Done(out) => security::unhex(out.trim_end_matches('\n')).map(Some).ok_or_else(|| KErr::other(damaged_text())),
            Got::NotFound => Ok(None),
            Got::Absent | Got::Locked => Err(KErr::locked()),
        }
    }

    /// `store_value` (write, then read back and compare) for the chain key, with the same rule for `Absent`.
    #[cfg(target_os = "macos")]
    pub fn chain_set(&self, dir: &Path, name: &str, value: &str) -> Result<(), KErr> {
        if self.login().is_none() {
            return Err(KErr::absent());
        }
        let scope = scope(dir);
        let mut i = self.lock();
        self.store_value(&mut i, &scope, name, value).map_err(|e| if e.cause == Cause::Absent { KErr::locked() } else { e })
    }

    /// Asks again: the mark, the cache and the legacy lookups are cleared, so the next call asks and migrates.
    pub fn retry(&self) {
        let mut i = self.lock();
        i.unavailable = false;
        i.cache.clear();
        i.legacy.clear();
        i.kind = None;
        i.stuck.clear();
    }
}
