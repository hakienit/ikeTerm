//! Saved secrets (the monitors' tokens, the phone bot's, the webhook secrets). Used by the app and by the host (the bot's token is read with
//! the app closed), so it is in both builds.
//!
//! - macOS (IKE-276): the login keychain, generic-password items written and read by `/usr/bin/security` only (`keychain/security.rs`; the
//!   value is hex on the stdin of `security -i`, never on a command line). The barrier against a fenced run is `Library/Keychains` in the run's
//!   `denyRead` (IKE-205). `secrets.json` of the release before is moved in with a read-back (`keychain/store.rs`). Where there is no key
//!   store, or it is locked with nobody to unlock it, the owner may switch the host to keep its tokens in the mode-600 file (`secrets.mode`).
//!   Apart from that tool, the one thing asked of the login keychain is whether it is unlocked, before the reads of a run's record (V3-6).
//! - Linux: `secrets.json` in the data folder, mode 600, which the sandbox of every run fences off (no key store yet, D-H4-3).
//! - Windows: the Credential Manager, as there is no sandbox there.
#[cfg(not(windows))]
use std::collections::BTreeMap;
use std::path::Path;

use crate::host_proto::msg::SecretStoreState;
use crate::lang::tr;

#[cfg(not(windows))]
mod security;
#[cfg(not(windows))]
mod store;
#[cfg(all(test, not(windows)))]
mod fake;

/// The system's key tool, for what the app asks about Claude's own items: by absolute path, so one found by name never gets a token.
#[cfg(feature = "gui")]
pub(crate) fn tool() -> std::process::Command {
    std::process::Command::new("/usr/bin/security")
}

/// The service of the release before IKE-276 (a macOS item moved out of, now only named to move it) and the Windows target prefix.
pub const SERVICE: &str = "ikeTerm monitor";
/// The macOS service of this release's items: no space and no quote, so `security -i` cannot split it.
#[cfg(not(windows))]
pub const STORE_SERVICE: &str = "ikeTerm-token";
/// The file of the tokens in the data folder, where it is written before it is renamed into place, and the lock the app and the host
/// take to change it (both migrate tokens out of it at the first start after an update).
pub const FILE: &str = "secrets.json";
pub const FILE_TMP: &str = "secrets.json.tmp";
pub const FILE_LOCK: &str = "secrets.lock";
/// The per-host switch "keep tokens in a file" (D-H4-1): present with `file` in it when on.
pub const FILE_MODE: &str = "secrets.mode";
/// Made anew after every save or removal of a token, so that a reading of the known values (`host/known.rs`) is seen to be old, also across
/// the app and the host; and the name it is made under before it is renamed into place.
pub const STAMP: &str = "secrets.stamp";
pub const STAMP_TMP: &str = "secrets.stamp.tmp";

/// Never opens what is there, so a FIFO or a link in its place cannot hang it or lead it elsewhere. Two saves within one tick of the clock
/// still differ: each marker is one byte longer than the one before it (0 after 255), and on Unix the new file is made while the old one
/// still holds its number. A folder that is not there is not made, and a marker that cannot be made leaves the save as it is.
pub(crate) fn stamp(dir: &Path) {
    use std::io::Write;
    let len = std::fs::symlink_metadata(dir.join(STAMP)).map_or(0, |m| m.len()).wrapping_add(1) % 256;
    let tmp = dir.join(STAMP_TMP);
    let _ = std::fs::remove_file(&tmp);
    let Ok(mut file) = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp) else { return };
    let _ = file.write_all(&vec![0; len as usize]);
    drop(file);
    let _ = std::fs::rename(&tmp, dir.join(STAMP));
}

/// Why a store call failed, for the host to answer with the right code. The text is in the app language.
#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(windows, allow(dead_code))]
pub enum Cause {
    /// No key store on this machine and the switch is off.
    Absent,
    /// Locked, a prompt cancelled, or no answer in 5 seconds.
    Unavailable,
    Other,
}

#[derive(Debug, Clone, PartialEq)]
pub struct KErr {
    pub cause: Cause,
    pub msg: String,
}

/// The refusal of a save where there is no key store and the switch is off (D-H4-1).
#[cfg_attr(windows, allow(dead_code))]
pub fn absent_text() -> String {
    tr("Không có kho khóa, chưa lưu token.", "No key store on this machine; the token was not saved.")
}

/// Names that start with this are ikeTerm's own (the audit chain key): no command reads, sets, deletes or lists them, and `migrate` never
/// moves one out of the file.
pub const AUDIT_PREFIX: &str = "audit:";

/// A name only the host uses itself: trimmed, starts with `audit:` in any ASCII case.
pub fn reserved(name: &str) -> bool {
    let n = name.trim();
    n.len() >= AUDIT_PREFIX.len() && n.as_bytes()[..AUDIT_PREFIX.len()].eq_ignore_ascii_case(AUDIT_PREFIX.as_bytes())
}

fn reserved_text() -> String {
    tr("tên này dành riêng cho ikeTerm", "this name is reserved for ikeTerm")
}

/// How many times "Thử lại" was pressed in this process: a mark an older epoch left is void (the audit's `Keeper` keeps its own mark). Under
/// `cfg(test)` each test thread has its own count, so one test's press never voids the mark of another test running beside it.
#[cfg(not(test))]
static RETRY_EPOCH: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
#[cfg(test)]
thread_local! {
    static RETRY_EPOCH: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}

pub fn retry_epoch() -> u64 {
    #[cfg(not(test))]
    return RETRY_EPOCH.load(std::sync::atomic::Ordering::SeqCst);
    #[cfg(test)]
    RETRY_EPOCH.with(std::cell::Cell::get)
}

/// One more press of "Thử lại", for the epoch only (`retry` also asks the key store again).
pub(crate) fn bump_retry_epoch() {
    #[cfg(not(test))]
    RETRY_EPOCH.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    #[cfg(test)]
    RETRY_EPOCH.with(|c| c.set(c.get() + 1));
}

/// Where the audit chain key lives for this data folder, with no key-store call: `keychain` on macOS with the file switch off, `none`
/// otherwise (the switch on, Windows, Linux: only macOS keys the chain).
pub fn route_kind(dir: &Path) -> &'static str {
    #[cfg(target_os = "macos")]
    {
        if mode_file(dir) { "none" } else { "keychain" }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = dir;
        "none"
    }
}

/// `route_kind` without the switch: what key rows name, so the switch never changes it.
pub fn chain_route() -> &'static str {
    if cfg!(target_os = "macos") { "keychain" } else { "none" }
}

/// The audit chain key, read by its own route: the login keychain through `security` only, no file, no cache, no migration. `Absent` only
/// when there is no login keychain (and on every other OS, with no call); every other failure is `Unavailable`. Only `host/audit.rs` calls it.
pub(crate) fn chain_key_get(dir: &Path, name: &str) -> Result<Option<String>, KErr> {
    #[cfg(target_os = "macos")]
    {
        STORE.chain_get(dir, name)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (dir, name);
        Err(chain_absent())
    }
}

/// `chain_key_get` for the filter of a run's record: on the terms of `read`, so it sets no mark. Only `host/audit.rs` calls it.
pub(crate) fn chain_key_peek(dir: &Path, name: &str) -> Result<Option<String>, KErr> {
    #[cfg(target_os = "macos")]
    {
        STORE.chain_peek(dir, name)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (dir, name);
        Err(chain_absent())
    }
}

/// The write of `chain_key_get`'s route, read back before it answers.
pub(crate) fn chain_key_set(dir: &Path, name: &str, value: &str) -> Result<(), KErr> {
    #[cfg(target_os = "macos")]
    {
        let done = STORE.chain_set(dir, name, value);
        stamp(dir);
        done
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (dir, name, value);
        Err(chain_absent())
    }
}

#[cfg(not(target_os = "macos"))]
fn chain_absent() -> KErr {
    KErr { cause: Cause::Absent, msg: absent_text() }
}

/// The saved tokens. Err: the file is there and cannot be read, so it must not be written over.
#[cfg(not(windows))]
fn all(dir: &Path) -> Result<BTreeMap<String, String>, String> {
    match std::fs::read(dir.join(FILE)) {
        Ok(b) => serde_json::from_slice(&b).map_err(|e| format!("{FILE} cannot be read: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(e) => Err(format!("{FILE}: {e}")),
    }
}

/// `all` for a run's record: only a plain file is read (no link, no pipe, which would hang the reading thread), and only its first
/// 512 KiB (`transcript::contents`), so a longer file does not parse and is unread.
#[cfg(not(windows))]
fn record_map(dir: &Path) -> Result<BTreeMap<String, String>, String> {
    match crate::host::transcript::contents(&dir.join(FILE)) {
        Ok(Some(b)) => serde_json::from_slice(&b).map_err(|e| format!("{FILE} cannot be read: {e}")),
        Ok(None) => Err(format!("{FILE} is not a plain file")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(e) => Err(format!("{FILE}: {e}")),
    }
}

/// `secrets.json` is there (one `stat`, no call to the key store).
#[cfg(not(windows))]
fn file_present(dir: &Path) -> bool {
    dir.join(FILE).symlink_metadata().is_ok()
}

/// The owner turned this host's switch on.
#[cfg(not(windows))]
fn mode_file(dir: &Path) -> bool {
    let path = dir.join(FILE_MODE);
    // a pipe in its place would hang whoever asks
    std::fs::metadata(&path).is_ok_and(|m| m.is_file()) && std::fs::read_to_string(&path).is_ok_and(|s| s.trim() == "file")
}

/// The owner turned this host's switch on, on every system (Windows has no switch).
pub(crate) fn in_file(dir: &Path) -> bool {
    #[cfg(windows)]
    {
        let _ = dir;
        false
    }
    #[cfg(not(windows))]
    mode_file(dir)
}

/// How many tokens `secrets.json` holds that can still move into the key store (0 when it is not there or cannot be read). An empty value,
/// a name the store refuses and a value too long for one line stay in the file for good and are not counted: "Thử lại" cannot move them.
#[cfg(not(windows))]
fn pending(dir: &Path) -> u32 {
    all(dir).map(|m| m.iter().filter(|(n, v)| store::movable(n, v)).count() as u32).unwrap_or(0)
}

/// Runs `f` under `secrets.lock`, which the app and the host both take. `f` must not take it again: a second lock in one process waits for
/// the first.
#[cfg(not(windows))]
fn locked<T>(dir: &Path, f: impl FnOnce() -> T) -> Result<T, String> {
    use std::os::unix::fs::OpenOptionsExt;
    let e = |e: std::io::Error| e.to_string();
    std::fs::create_dir_all(dir).map_err(e)?;
    let lock = std::fs::OpenOptions::new().write(true).create(true).truncate(false).mode(0o600).open(dir.join(FILE_LOCK)).map_err(e)?;
    lock.lock().map_err(e)?;
    Ok(f())
}

/// Writes the whole map through a temporary file of mode 600 and renames it into place: before or after, never half. Under the lock.
#[cfg(not(windows))]
fn write_map(dir: &Path, map: &BTreeMap<String, String>) -> Result<(), String> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let e = |e: std::io::Error| e.to_string();
    let tmp = dir.join(FILE_TMP);
    let _ = std::fs::remove_file(&tmp);
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp).map_err(e)?;
    file.write_all(&serde_json::to_vec(map).map_err(|x| x.to_string())?).and_then(|_| file.sync_all()).map_err(e)?;
    std::fs::rename(&tmp, dir.join(FILE)).map_err(e)
}

/// Changes the saved tokens under the lock, whole.
#[cfg(not(windows))]
fn change(dir: &Path, f: impl FnOnce(&mut BTreeMap<String, String>)) -> Result<(), String> {
    locked(dir, || {
        let mut map = all(dir)?;
        f(&mut map);
        write_map(dir, &map)
    })?
}

/// One per process: its cache, its "unavailable" mark and its migration.
#[cfg(not(windows))]
static STORE: std::sync::LazyLock<store::Store> = std::sync::LazyLock::new(store::Store::standard);

/// A saved token of the data folder `dir`. Err: the key store is unavailable, with the cause (a token that is not saved is `Ok(None)`).
pub fn get(dir: &Path, name: &str) -> Result<Option<String>, String> {
    if reserved(name) {
        return Err(reserved_text());
    }
    #[cfg(windows)]
    {
        let _ = dir;
        Ok(wincred::read(name))
    }
    #[cfg(not(windows))]
    STORE.get(dir, name).map_err(|e| e.msg)
}

pub fn set(dir: &Path, name: &str, value: &str) -> Result<(), String> {
    set_typed(dir, name, value).map_err(|e| e.msg)
}

/// `set` with the cause kept apart from its text, for the host's error codes.
pub fn set_typed(dir: &Path, name: &str, value: &str) -> Result<(), KErr> {
    if reserved(name) {
        return Err(KErr { cause: Cause::Other, msg: reserved_text() });
    }
    #[cfg(windows)]
    let done = wincred::write(name, value).then_some(()).ok_or_else(|| KErr { cause: Cause::Other, msg: tr("Không lưu được token.", "Could not save the token.") });
    #[cfg(not(windows))]
    let done = STORE.set(dir, name, value);
    stamp(dir);
    done
}

pub fn delete(dir: &Path, name: &str) -> Result<(), String> {
    if reserved(name) {
        return Err(reserved_text());
    }
    #[cfg(windows)]
    let done = {
        wincred::delete(name);
        Ok(())
    };
    #[cfg(not(windows))]
    let done = STORE.delete(dir, name).map_err(|e| e.msg);
    stamp(dir);
    done
}

/// Where this host keeps its tokens. Moves what `secrets.json` holds first (macOS) and asks the key store once.
pub fn state(dir: &Path) -> SecretStoreState {
    #[cfg(windows)]
    {
        let _ = dir;
        SecretStoreState { kind: "credman".into(), reason: None, in_file: false, pending: 0 }
    }
    #[cfg(not(windows))]
    STORE.state(dir)
}

/// The host's start: moves `secrets.json` into the key store when there is one, and makes no call otherwise. Counts only, or none.
pub fn start(dir: &Path) -> Option<String> {
    #[cfg(windows)]
    {
        let _ = dir;
        None
    }
    #[cfg(not(windows))]
    STORE.start(dir)
}

/// Forgets this process's 30-second memory of one token, so the next `get` reads the key store. Call it where a stale answer is wrong: the
/// bot starts, a monitor runs for the first time or by hand. Polling goes on using the memory.
pub fn forget(dir: &Path, name: &str) {
    #[cfg(windows)]
    let _ = (dir, name);
    #[cfg(not(windows))]
    STORE.forget(dir, name);
}

/// What `get`, `set` and `state` moved out of `secrets.json` since the last call, as counts for the host's log. None when nothing moved.
pub fn take_note() -> Option<String> {
    #[cfg(windows)]
    {
        None
    }
    #[cfg(not(windows))]
    STORE.take_note()
}

/// The per-host switch. Err: the cause, for `InvalidArgs`.
pub fn set_in_file(dir: &Path, on: bool) -> Result<(), String> {
    #[cfg(windows)]
    let done = if on { Err(tr("Windows dùng Credential Manager, không có công tắc.", "Windows uses the Credential Manager; there is no switch.")) } else { Ok(()) };
    #[cfg(not(windows))]
    let done = STORE.set_in_file(dir, on).map_err(|e| e.msg);
    stamp(dir);
    done
}

/// The read of a run's record (V3-6, 4F.9 D4), for `host::known` only: the key store as it is, with no 30 seconds of memory, no move and no
/// legacy item. It obeys a "cannot be read" mark that is there and never sets one, and it makes no call that could raise the system's dialog
/// (`Store::quiet`). `Ok(None)`: not saved, or a name of ikeTerm's own, which no route by name reads.
pub(crate) fn read(dir: &Path, name: &str) -> Result<Option<String>, KErr> {
    if reserved(name) {
        return Ok(None);
    }
    #[cfg(windows)]
    {
        let _ = dir;
        wincred::answer(name)
    }
    #[cfg(not(windows))]
    STORE.read(dir, name)
}

/// There is a key store to ask by name: macOS without the switch, and Windows.
pub(crate) fn has_store(dir: &Path) -> bool {
    #[cfg(windows)]
    {
        let _ = dir;
        true
    }
    #[cfg(not(windows))]
    STORE.keychain_route(dir)
}

/// Every value `secrets.json` holds, whatever its name. Err: it is there and cannot be read. Windows keeps no such file.
pub(crate) fn file_values(dir: &Path) -> Result<Vec<String>, String> {
    #[cfg(windows)]
    {
        let _ = dir;
        Ok(vec![])
    }
    #[cfg(not(windows))]
    record_map(dir).map(|m| m.into_values().collect())
}

/// What `CredReadW` answered, as the read of a run's record takes it: only "not found" is "not saved". Apart from `wincred` so that it is
/// tested on the three systems.
#[cfg(any(windows, test))]
pub(crate) fn credential_answer(read: Result<Vec<u8>, i32>) -> Result<Option<String>, KErr> {
    /// `ERROR_NOT_FOUND`
    const NOT_FOUND: i32 = 1168;
    let other = |m: String| KErr { cause: Cause::Other, msg: m };
    match read {
        Ok(bytes) => String::from_utf8(bytes).map(Some).map_err(|_| other(tr("Token trong kho khóa không đọc được.", "The token in the key store cannot be read."))),
        Err(NOT_FOUND) => Ok(None),
        Err(code) => Err(other(tr(format!("Credential Manager trả mã {code}."), format!("The Credential Manager answered {code}.")))),
    }
}

/// Ask the key store again after it was unavailable (D-H4-5).
pub fn retry() {
    bump_retry_epoch();
    #[cfg(not(windows))]
    STORE.retry();
}

/// The account an item of `name` has in the data folder `dir`, for the test that reads an item by hand.
#[cfg(all(test, target_os = "macos"))]
pub(crate) fn store_account(dir: &Path, name: &str) -> String {
    store::account(dir, name)
}

/// A store on the real login keychain, for the `#[ignore]` tests that opt in by name (the default store under `cfg(test)` is the stand-in).
#[cfg(all(test, target_os = "macos"))]
pub(crate) type StoreForTests = store::Store;

#[cfg(all(test, target_os = "macos"))]
pub(crate) fn real_store_for_tests() -> store::Store {
    store::Store::with(store::Runner::Real, true, false, security::BOUND)
}

/// How many calls the stand-in made for the data folder `dir` (its items carry the folder's scope): a host started on an empty folder makes none.
#[cfg(all(test, not(windows)))]
pub(crate) fn fake_calls_for(dir: &Path) -> usize {
    let scope = store::scope(dir);
    match STORE.runner() {
        store::Runner::Fake(f) => f.calls().iter().filter(|c| c.account.starts_with(&scope)).count(),
        store::Runner::Real => 0,
    }
}

/// What the stand-in recorded for the data folder `dir`, as `(operation, service, account)`: the key tests read the calls of the audit key.
#[cfg(all(test, target_os = "macos"))]
pub(crate) fn fake_records_for(dir: &Path) -> Vec<(String, String, String)> {
    let scope = store::scope(dir);
    match STORE.runner() {
        store::Runner::Fake(f) => f.calls().iter().filter(|c| c.account.starts_with(&scope)).map(|c| (c.op.clone(), c.service.clone(), c.account.clone())).collect(),
        store::Runner::Real => vec![],
    }
}

/// A key store of its own over a stand-in of its own, with the real `keychain/store.rs` code, so a test can make it answer locked, absent or
/// not at all without touching the process-wide one the other tests share (macOS: the only OS whose route reaches that code).
#[cfg(all(test, target_os = "macos"))]
pub struct FakeKeys {
    store: store::Store,
    fake: std::sync::Arc<fake::Fake>,
}

#[cfg(all(test, target_os = "macos"))]
impl FakeKeys {
    pub fn new(tag: &str) -> std::sync::Arc<FakeKeys> {
        let fake = fake::Fake::new(tag);
        std::sync::Arc::new(FakeKeys { store: store::Store::with(store::Runner::Fake(fake.clone()), true, false, std::time::Duration::from_millis(150)), fake })
    }

    pub fn get(&self, dir: &Path, name: &str) -> Result<Option<String>, KErr> {
        self.store.chain_get(dir, name)
    }

    pub fn set(&self, dir: &Path, name: &str, value: &str) -> Result<(), KErr> {
        self.store.chain_set(dir, name, value)
    }

    pub fn peek(&self, dir: &Path, name: &str) -> Result<Option<String>, KErr> {
        self.store.chain_peek(dir, name)
    }

    /// What the host's start and a read of its state do to `secrets.json` (the move into the key store), and a token by its name.
    pub fn migrate(&self, dir: &Path) {
        let _ = self.store.start(dir);
        let _ = self.store.state(dir);
    }

    pub fn token(&self, dir: &Path, name: &str) -> Option<String> {
        self.store.get(dir, name).ok().flatten()
    }

    pub fn normal(&self) {
        self.fake.mode(fake::Mode::Normal);
    }

    /// "Thử lại": what `retry` does to the process-wide store, here to this one (and the epoch of this test thread).
    pub fn retry(&self) {
        bump_retry_epoch();
        self.store.retry();
    }

    /// `security` answers 36.
    pub fn locked(&self) {
        self.fake.mode(fake::Mode::Locked);
    }

    /// `security` answers 37.
    pub fn exit_37(&self) {
        self.fake.mode(fake::Mode::Absent);
    }

    /// `security` does not answer within the bound.
    pub fn hang(&self) {
        self.fake.mode(fake::Mode::Hang);
    }

    /// The login keychain file is there or not.
    pub fn login(&self, there: bool) {
        if there {
            let _ = std::fs::write(&self.fake.login, b"");
        } else {
            let _ = std::fs::remove_file(&self.fake.login);
        }
    }

    /// How many calls of `security` were made.
    pub fn calls(&self) -> usize {
        self.fake.count()
    }

    /// Every call as `(operation, service, account)`.
    pub fn records(&self) -> Vec<(String, String, String)> {
        self.fake.calls().iter().map(|c| (c.op.clone(), c.service.clone(), c.account.clone())).collect()
    }

    /// Puts an item as damage would leave it: `raw` is what the key store answers, not hex of anything.
    pub fn put_raw(&self, dir: &Path, name: &str, raw: &str) {
        self.fake.put(STORE_SERVICE, &store::account(dir, name), raw);
    }

    /// What the stand-in holds under the account of `name` for `dir`, as the text that was saved.
    pub fn kept(&self, dir: &Path, name: &str) -> Option<String> {
        self.fake.item(STORE_SERVICE, &store::account(dir, name)).and_then(|h| security::unhex(&h))
    }
}

/// A second view of the stand-in the process-wide store uses: what the other process (the app, beside the host) is, in a test.
#[cfg(all(test, not(windows)))]
pub(crate) fn other_process_for_tests() -> store::Store {
    match STORE.runner() {
        store::Runner::Fake(f) => store::Store::with(store::Runner::Fake(f.clone()), cfg!(target_os = "macos"), false, std::time::Duration::from_millis(300)),
        store::Runner::Real => unreachable!("under cfg(test) the process-wide store is the stand-in"),
    }
}

#[cfg(all(test, not(windows)))]
mod tests;

/// The Credential Manager through the same calls as the file (gap 3d, IKE-229): a name of this run only, removed at the end.
#[cfg(all(test, windows))]
mod wincred_tests {
    use super::*;

    #[test]
    fn a_token_is_kept_read_replaced_and_removed_in_the_credential_manager() {
        let d = std::env::temp_dir().join(format!("ikkc-win-{}", std::process::id()));
        let name = format!("test:{}", std::process::id());
        assert_eq!(get(&d, &name), Ok(None));
        set(&d, &name, "s3cret").unwrap();
        assert_eq!(get(&d, &name), Ok(Some("s3cret".to_string())));
        set(&d, &name, "änother").unwrap();
        assert_eq!(get(&d, &name), Ok(Some("änother".to_string())), "replaced, and not ASCII only");
        assert!(!d.join(FILE).exists(), "nothing in the data folder");
        assert_eq!((state(&d).kind.as_str(), start(&d)), ("credman", None), "no migration, no file");
        assert!(set_in_file(&d, true).is_err() && set_in_file(&d, false).is_ok());
        delete(&d, &name).unwrap();
        assert_eq!(get(&d, &name), Ok(None));
        delete(&d, &name).unwrap();
    }
}

/// Generic credentials named `ikeTerm monitor:<name>`, one per token, for the current user.
#[cfg(windows)]
pub mod wincred {
    use windows_sys::Win32::Security::Credentials::{CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC};

    fn target(name: &str) -> Vec<u16> {
        format!("{}:{name}", super::SERVICE).encode_utf16().chain(Some(0)).collect()
    }

    pub fn read(name: &str) -> Option<String> {
        answer(name).ok().flatten()
    }

    /// `read` that tells a token that is not there from a store that did not answer.
    pub fn answer(name: &str) -> Result<Option<String>, super::KErr> {
        let t = target(name);
        let mut cred: *mut CREDENTIALW = std::ptr::null_mut();
        // SAFETY: `t` is NUL-terminated and outlives the call; the blob is copied out before CredFree releases it, and a blob of no
        // bytes, whose pointer may be null, is not read.
        unsafe {
            if CredReadW(t.as_ptr(), CRED_TYPE_GENERIC, 0, &mut cred) == 0 {
                return super::credential_answer(Err(std::io::Error::last_os_error().raw_os_error().unwrap_or(0)));
            }
            let c = &*cred;
            let bytes = if c.CredentialBlobSize == 0 { Vec::new() } else { std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize).to_vec() };
            CredFree(cred as *const _);
            super::credential_answer(Ok(bytes))
        }
    }

    pub fn write(name: &str, value: &str) -> bool {
        let mut t = target(name);
        let mut blob = value.as_bytes().to_vec();
        // SAFETY: an all-zero CREDENTIALW is valid (null pointers, zero sizes); the pointers set below live until CredWriteW returns.
        unsafe {
            let mut cred: CREDENTIALW = std::mem::zeroed();
            cred.Type = CRED_TYPE_GENERIC;
            cred.TargetName = t.as_mut_ptr();
            cred.CredentialBlobSize = blob.len() as u32;
            cred.CredentialBlob = blob.as_mut_ptr();
            cred.Persist = CRED_PERSIST_LOCAL_MACHINE;
            CredWriteW(&cred, 0) != 0
        }
    }

    pub fn delete(name: &str) -> bool {
        let t = target(name);
        // SAFETY: `t` is NUL-terminated and outlives the call.
        unsafe { CredDeleteW(t.as_ptr(), CRED_TYPE_GENERIC, 0) != 0 }
    }
}

