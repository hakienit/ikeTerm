//! Saved secrets (the monitors' tokens, the phone bot's, the webhook secrets). Used by the app and by the host (the bot's token is read with
//! the app closed), so it is in both builds.
//!
//! - macOS (IKE-276): the login keychain, generic-password items written and read by `/usr/bin/security` only (`keychain/security.rs`; the
//!   value is hex on the stdin of `security -i`, never on a command line). The barrier against a fenced run is `Library/Keychains` in the run's
//!   `denyRead` (IKE-205). `secrets.json` of the release before is moved in with a read-back (`keychain/store.rs`). Where there is no key
//!   store, or it is locked with nobody to unlock it, the owner may switch the host to keep its tokens in the mode-600 file (`secrets.mode`).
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

/// The saved tokens. Err: the file is there and cannot be read, so it must not be written over.
#[cfg(not(windows))]
fn all(dir: &Path) -> Result<BTreeMap<String, String>, String> {
    match std::fs::read(dir.join(FILE)) {
        Ok(b) => serde_json::from_slice(&b).map_err(|e| format!("{FILE} cannot be read: {e}")),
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
    std::fs::read_to_string(dir.join(FILE_MODE)).is_ok_and(|s| s.trim() == "file")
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
    #[cfg(windows)]
    {
        let _ = dir;
        wincred::write(name, value).then_some(()).ok_or_else(|| KErr { cause: Cause::Other, msg: tr("Không lưu được token.", "Could not save the token.") })
    }
    #[cfg(not(windows))]
    STORE.set(dir, name, value)
}

pub fn delete(dir: &Path, name: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        let _ = dir;
        wincred::delete(name);
        Ok(())
    }
    #[cfg(not(windows))]
    STORE.delete(dir, name).map_err(|e| e.msg)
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
    {
        let _ = dir;
        if on { Err(tr("Windows dùng Credential Manager, không có công tắc.", "Windows uses the Credential Manager; there is no switch.")) } else { Ok(()) }
    }
    #[cfg(not(windows))]
    STORE.set_in_file(dir, on).map_err(|e| e.msg)
}

/// Ask the key store again after it was unavailable (D-H4-5).
pub fn retry() {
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
        let t = target(name);
        let mut cred: *mut CREDENTIALW = std::ptr::null_mut();
        // SAFETY: `t` is NUL-terminated and outlives the call; the blob is copied out before CredFree releases it.
        unsafe {
            if CredReadW(t.as_ptr(), CRED_TYPE_GENERIC, 0, &mut cred) == 0 {
                return None;
            }
            let c = &*cred;
            let bytes = std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize).to_vec();
            CredFree(cred as *const _);
            String::from_utf8(bytes).ok()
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

