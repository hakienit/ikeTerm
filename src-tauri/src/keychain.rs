//! Saved secrets: the macOS login keychain, or the Windows Credential Manager. Used by the app (monitor tokens) and by the host (the phone
//! bot's token, read with the app closed), so it is in both builds.
#[cfg(not(windows))]
use std::process::Command;

/// Keychain service of every saved token. The account is the token's name, such as `jira:vinova.atlassian.net`.
pub const SERVICE: &str = "ikeTerm monitor";

/// A saved token: the macOS login keychain, or the Windows Credential Manager.
pub fn get(name: &str) -> Option<String> {
    #[cfg(windows)]
    return wincred::read(name);
    #[cfg(not(windows))]
    {
        if !cfg!(target_os = "macos") {
            return None;
        }
        let out = Command::new("security").args(["find-generic-password", "-s", SERVICE, "-a", name, "-w"]).output().ok()?;
        out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim_end_matches('\n').to_string())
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

