//! Saved secrets (the monitors' tokens, the phone bot's). macOS and Linux: `secrets.json` in the data folder, mode 600, which the sandbox of
//! every run fences off (IKE-204: a fenced run reads the login keychain through `security`). Windows: the Credential Manager, as there is no
//! sandbox there. Used by the app and by the host (the bot's token, read with the app closed), so it is in both builds.
#[cfg(not(windows))]
use std::collections::BTreeMap;
use std::path::Path;

/// Keychain service of every saved token. The account is the token's name, such as `jira:vinova.atlassian.net`.
pub const SERVICE: &str = "ikeTerm monitor";
/// The file of the tokens in the data folder, where it is written before it is renamed into place, and the lock the app and the host
/// take to change it (both migrate tokens out of the keychain at the first start after an update).
pub const FILE: &str = "secrets.json";
pub const FILE_TMP: &str = "secrets.json.tmp";
pub const FILE_LOCK: &str = "secrets.lock";

/// The saved tokens. Err: the file is there and cannot be read, so it must not be written over.
#[cfg(not(windows))]
fn all(dir: &Path) -> Result<BTreeMap<String, String>, String> {
    match std::fs::read(dir.join(FILE)) {
        Ok(b) => serde_json::from_slice(&b).map_err(|e| format!("{FILE} cannot be read: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(e) => Err(format!("{FILE}: {e}")),
    }
}

/// Changes the saved tokens under the lock, whole, through a temporary file of mode 600.
#[cfg(not(windows))]
fn change(dir: &Path, f: impl FnOnce(&mut BTreeMap<String, String>)) -> Result<(), String> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let e = |e: std::io::Error| e.to_string();
    std::fs::create_dir_all(dir).map_err(e)?;
    let lock = std::fs::OpenOptions::new().write(true).create(true).truncate(false).mode(0o600).open(dir.join(FILE_LOCK)).map_err(e)?;
    lock.lock().map_err(e)?;
    let mut map = all(dir)?;
    f(&mut map);
    let tmp = dir.join(FILE_TMP);
    let _ = std::fs::remove_file(&tmp);
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp).map_err(e)?;
    file.write_all(&serde_json::to_vec(&map).map_err(|x| x.to_string())?).and_then(|_| file.sync_all()).map_err(e)?;
    std::fs::rename(&tmp, dir.join(FILE)).map_err(e)
}

/// The token of the release before, in the macOS login keychain, taken out of it the first time it is asked for: the item goes only once
/// the file is read back with it.
#[cfg(not(windows))]
fn from_keychain(dir: &Path, name: &str) -> Option<String> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let out = std::process::Command::new("security").args(["find-generic-password", "-s", SERVICE, "-a", name, "-w"]).output().ok()?;
    let value = out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim_end_matches('\n').to_string())?;
    let kept = set(dir, name, &value).is_ok() && all(dir).is_ok_and(|m| m.get(name) == Some(&value));
    // a debug build (its own data folder, tests) copies and leaves the item: the installed app still finds it
    if kept && !cfg!(debug_assertions) {
        let _ = std::process::Command::new("security").args(["delete-generic-password", "-s", SERVICE, "-a", name]).output();
    }
    Some(value)
}

/// A saved token of the data folder `dir`.
pub fn get(dir: &Path, name: &str) -> Option<String> {
    #[cfg(windows)]
    {
        let _ = dir;
        wincred::read(name)
    }
    #[cfg(not(windows))]
    match all(dir) {
        Ok(mut m) => m.remove(name).or_else(|| from_keychain(dir, name)),
        Err(_) => None,
    }
}

/// A token saved by this release only, never looked for in the old keychain: cheap enough to ask on every poll and every request.
pub fn saved(dir: &Path, name: &str) -> Option<String> {
    #[cfg(windows)]
    {
        let _ = dir;
        wincred::read(name)
    }
    #[cfg(not(windows))]
    all(dir).ok()?.remove(name)
}

pub fn set(dir: &Path, name: &str, value: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        let _ = dir;
        wincred::write(name, value).then_some(()).ok_or_else(|| "the Credential Manager did not save it".to_string())
    }
    #[cfg(not(windows))]
    change(dir, |m| {
        m.insert(name.to_string(), value.to_string());
    })
}

pub fn delete(dir: &Path, name: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        let _ = dir;
        wincred::delete(name);
        Ok(())
    }
    #[cfg(not(windows))]
    {
        if cfg!(target_os = "macos") && !cfg!(debug_assertions) {
            let _ = std::process::Command::new("security").args(["delete-generic-password", "-s", SERVICE, "-a", name]).output();
        }
        change(dir, |m| {
            m.remove(name);
        })
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn a_token_is_kept_in_the_data_folder_only_by_its_owner() {
        use std::os::unix::fs::PermissionsExt;
        let d = std::env::temp_dir().join(format!("ikkc-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let name = format!("test:{}", std::process::id());
        assert_eq!(get(&d, &name), None);
        set(&d, &name, "s3cret").unwrap();
        set(&d, "other", "x").unwrap();
        assert_eq!(get(&d, &name).as_deref(), Some("s3cret"));
        assert_eq!(std::fs::metadata(d.join(FILE)).unwrap().permissions().mode() & 0o777, 0o600);
        assert!(!d.join(FILE_TMP).exists());
        delete(&d, &name).unwrap();
        assert_eq!((get(&d, &name), get(&d, "other").as_deref()), (None, Some("x")));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn writers_at_once_lose_nothing_and_a_damaged_file_is_not_written_over() {
        let d = std::env::temp_dir().join(format!("ikkc-many-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let threads: Vec<_> = (0..8).map(|i| { let d = d.clone(); std::thread::spawn(move || set(&d, &format!("t{i}"), "v").unwrap()) }).collect();
        threads.into_iter().for_each(|t| t.join().unwrap());
        assert_eq!(all(&d).unwrap().len(), 8);
        std::fs::write(d.join(FILE), "{broken").unwrap();
        assert!(set(&d, "x", "y").is_err() && delete(&d, "t1").is_err());
        assert_eq!(std::fs::read_to_string(d.join(FILE)).unwrap(), "{broken");
        assert_eq!(get(&d, "t1"), None);
        let _ = std::fs::remove_dir_all(&d);
    }
}

/// The Credential Manager through the same calls as the file (gap 3d, IKE-229): a name of this run only, removed at the end.
#[cfg(all(test, windows))]
mod wincred_tests {
    use super::*;

    #[test]
    fn a_token_is_kept_read_replaced_and_removed_in_the_credential_manager() {
        let d = std::env::temp_dir().join(format!("ikkc-win-{}", std::process::id()));
        let name = format!("test:{}", std::process::id());
        assert_eq!(get(&d, &name), None);
        set(&d, &name, "s3cret").unwrap();
        assert_eq!((get(&d, &name).as_deref(), saved(&d, &name).as_deref()), (Some("s3cret"), Some("s3cret")));
        set(&d, &name, "änother").unwrap();
        assert_eq!(get(&d, &name).as_deref(), Some("änother"), "replaced, and not ASCII only");
        assert!(!d.join(FILE).exists(), "nothing in the data folder");
        delete(&d, &name).unwrap();
        assert_eq!(get(&d, &name), None);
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

