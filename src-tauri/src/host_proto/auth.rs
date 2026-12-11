use super::msg::{ErrorBody, ErrorCode, Hello, PROTO};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// 16 random bytes from the operating system, as 32 hex characters.
pub fn new_token() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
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
}

pub fn host_info_path(dir: &Path) -> PathBuf {
    dir.join("host.json")
}

/// Writes `host.json` through a temporary file and a rename, so a reader never sees half of it. On Unix the file is `0600`. On
/// Windows it takes the access rights of the data folder, which sits in the user's own profile.
pub fn write_host_info(dir: &Path, info: &HostInfo) -> std::io::Result<()> {
    let tmp = dir.join("host.json.tmp");
    let text = serde_json::to_vec(info).map_err(std::io::Error::other)?;
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&tmp)?;
        f.write_all(&text)?;
    }
    #[cfg(not(unix))]
    std::fs::write(&tmp, &text)?;
    std::fs::rename(&tmp, host_info_path(dir))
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
