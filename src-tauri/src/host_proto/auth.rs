use super::msg::{ErrorBody, ErrorCode, Hello, PROTO};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// 16 random bytes from the operating system, as 32 hex characters.
pub fn new_token() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// A random (version 4) UUID from the operating system: lowercase, 8-4-4-4-12. The host's id and the id of each event of its log.
pub fn new_uuid() -> Result<String, String> {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).map_err(|e| e.to_string())?;
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h: String = b.iter().map(|x| format!("{x:02x}")).collect();
    Ok(format!("{}-{}-{}-{}-{}", &h[..8], &h[8..12], &h[12..16], &h[16..20], &h[20..]))
}

/// Whether `s` is written as `new_uuid` writes it: 36 characters, hyphens at 8, 13, 18 and 23, the rest lowercase hex.
pub fn is_uuid(s: &str) -> bool {
    s.len() == 36 && s.bytes().enumerate().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { c == b'-' } else { matches!(c, b'0'..=b'9' | b'a'..=b'f') })
}

/// Compares without stopping at the first difference, so the time taken says nothing about how much of a guess was right.
pub fn token_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    // the lengths are compared whole: folded into a byte, two lengths that differ by a multiple of 256 would look equal
    let mut diff = u8::from(a.len() != b.len());
    for i in 0..a.len().max(b.len()) {
        diff |= a.get(i).copied().unwrap_or(0) ^ b.get(i).copied().unwrap_or(0);
    }
    diff == 0
}

/// `<data dir>/host.json`: how a client finds a running host and proves who it is.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HostInfo {
    pub proto: u32,
    pub pid: u32,
    pub token: String,
    pub started_at: String,
    pub version: String,
    /// The host's stable id (`host.uid` of the data folder): the same at every start in that folder. An identifier, not a credential. An
    /// older `host.json` has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host_uid: Option<String>,
}

pub fn host_info_path(dir: &Path) -> PathBuf {
    dir.join("host.json")
}

/// Writes `host.json` through a temporary file and a rename, so a reader never sees half of it. On Unix the file is `0600`. On
/// Windows it takes the access rights of the data folder, which sits in the user's own profile.
pub fn write_host_info(dir: &Path, info: &HostInfo) -> std::io::Result<()> {
    use std::io::Write;
    let tmp = dir.join("host.json.tmp");
    let text = serde_json::to_vec(info).map_err(std::io::Error::other)?;
    // The tmp name is removed and made new (`create_new` does not follow a link), so a link planted there is never written through.
    let _ = std::fs::remove_file(&tmp);
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    let mut f = o.open(&tmp)?;
    f.write_all(&text)?;
    f.sync_all()?;
    drop(f);
    rename_over(&tmp, &host_info_path(dir))
}

/// On Windows a file just written can be open in another program for a moment (a virus scanner, an indexer), and its rename is then refused:
/// asked again for half a second, so that a host does not fail to start over it.
pub(crate) fn rename_over(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut tries = 0;
    loop {
        match std::fs::rename(from, to) {
            // ERROR_ACCESS_DENIED and ERROR_SHARING_VIOLATION
            Err(e) if cfg!(windows) && tries < 20 && matches!(e.raw_os_error(), Some(5 | 32)) => tries += 1,
            done => return done,
        }
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
}

/// `None` when the file is missing or not a `HostInfo`: either way there is no host to trust.
pub fn read_host_info(dir: &Path) -> Option<HostInfo> {
    serde_json::from_slice(&std::fs::read(host_info_path(dir)).ok()?).ok()
}

/// The first command on a connection. The token is checked before anything else, so a stranger learns nothing about the protocol.
pub fn check_hello(hello: &Hello, host_token: &str) -> Result<(), ErrorBody> {
    if !token_eq(&hello.token, host_token) {
        return Err(ErrorBody { code: ErrorCode::BadToken, message: "the token is not the host's".into(), host_proto: None });
    }
    if hello.proto != PROTO {
        return Err(proto_mismatch(hello.proto));
    }
    Ok(())
}

/// The refusal of a `hello` of another protocol: one text, for the token's hello and the hook's.
pub fn proto_mismatch(proto: u32) -> ErrorBody {
    ErrorBody { code: ErrorCode::ProtoMismatch, message: format!("the client speaks protocol {proto}, the host {PROTO}"), host_proto: Some(PROTO) }
}
