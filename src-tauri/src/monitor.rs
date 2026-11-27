//! Monitors: the app decides what to fetch and how to read it; Rust runs the fetch command, keeps tokens in the
//! macOS keychain and stores the monitor list. A token never reaches the UI and never goes on a command line.
use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::AppHandle;

use crate::lang::tr;
use crate::state::{data_dir, write_atomic};

/// Keychain service of every monitor token. The account is the token's name, such as `jira:vinova.atlassian.net`.
const SERVICE: &str = "ikeTerm monitor";
/// A fetch that prints more than this is cut off; monitors read lists, not dumps.
const MAX_OUTPUT: usize = 4 << 20;

#[derive(Serialize)]
pub struct ExecOutput {
    /// None when the command was killed for running too long.
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

/// `stdin` with `{{secret}}` replaced by the token. The token goes into a curl config line, so it must stay one quoted line.
fn fill_secret(stdin: &str, secret: Option<&str>) -> Result<String, String> {
    if !stdin.contains("{{secret}}") {
        return Ok(stdin.to_string());
    }
    let value = secret.ok_or_else(|| tr("Chưa lưu token. Mở Cài đặt › Tích hợp.", "No token saved. Open Settings › Integrations."))?;
    if !safe_secret(value) {
        return Err(tr("Token có ký tự không hợp lệ.", "The token has characters that are not allowed."));
    }
    Ok(stdin.replace("{{secret}}", value))
}

/// No quote, backslash or line break: the value goes between double quotes in a curl config and a `security -i` line.
fn safe_secret(value: &str) -> bool {
    !value.is_empty() && !value.contains(['"', '\\', '\n', '\r'])
}

fn read_capped(mut from: impl Read + Send + 'static) -> std::thread::JoinHandle<String> {
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = from.by_ref().take(MAX_OUTPUT as u64).read_to_end(&mut buf);
        String::from_utf8_lossy(&buf).into_owned()
    })
}

/// Runs one fetch: `argv` in `cwd` with the login shell's PATH (so `glab` and `gh` are found), `stdin` written to it with
/// the token named `secret` filled in, killed after `timeout_secs`.
#[tauri::command(async)]
pub fn monitor_exec(cwd: Option<String>, argv: Vec<String>, stdin: Option<String>, secret: Option<String>, timeout_secs: Option<u64>) -> Result<ExecOutput, String> {
    let (program, args) = argv.split_first().ok_or("empty command")?;
    let input = match stdin {
        Some(text) => Some(fill_secret(&text, secret.as_deref().and_then(keychain_get).as_deref())?),
        None => None,
    };
    let mut cmd = Command::new(crate::platform::program(program));
    cmd.args(args);
    if let Some(dir) = cwd.filter(|d| !d.is_empty()) {
        cmd.current_dir(dir);
    }
    if let Some(path) = crate::pty::login_path() {
        cmd.env("PATH", path);
    }
    crate::platform::hide_window(&mut cmd);
    run_capped(cmd, input, Duration::from_secs(timeout_secs.unwrap_or(30).clamp(1, 300)))
}

/// Spawns `cmd` with piped output, writes `input` to its stdin, and kills it after `timeout`.
pub(crate) fn run_capped(mut cmd: Command, input: Option<String>, timeout: Duration) -> Result<ExecOutput, String> {
    let program = cmd.get_program().to_string_lossy().into_owned();
    cmd.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| tr(format!("Không chạy được {program}: {e}"), format!("Cannot run {program}: {e}")))?;
    if let (Some(text), Some(mut pipe)) = (input, child.stdin.take()) {
        pipe.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    }
    let out = read_capped(child.stdout.take().ok_or("no stdout")?);
    let err = read_capped(child.stderr.take().ok_or("no stderr")?);
    let deadline = Instant::now() + timeout;
    let code = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status.code();
        }
        if Instant::now() > deadline {
            let _ = child.kill();
            let _ = child.wait();
            break None;
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    Ok(ExecOutput { code, stdout: out.join().unwrap_or_default(), stderr: err.join().unwrap_or_default() })
}

/// A saved token: the macOS login keychain, or the Windows Credential Manager.
fn keychain_get(name: &str) -> Option<String> {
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

fn not_supported() -> String {
    tr("Lưu token cho monitor chỉ có trên macOS và Windows.", "Saving monitor tokens works on macOS and Windows only.")
}

/// Saves a token. macOS: `security -i` reads the command from stdin, so the token is not on a command line.
/// Windows: the Credential Manager, through the Win32 API.
#[tauri::command(async)]
pub fn secret_set(name: String, value: String) -> Result<(), String> {
    if !safe_secret(&value) || !safe_secret(&name) {
        return Err(tr("Token có ký tự không hợp lệ.", "The token has characters that are not allowed."));
    }
    let failed = || tr("Không lưu được token.", "Could not save the token.");
    if cfg!(windows) {
        #[cfg(windows)]
        return if wincred::write(&name, &value) { Ok(()) } else { Err(failed()) };
    }
    if !cfg!(target_os = "macos") {
        return Err(not_supported());
    }
    let mut child = Command::new("security").arg("-i").stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    let line = format!("add-generic-password -U -s \"{SERVICE}\" -a \"{name}\" -w \"{value}\"\n");
    child.stdin.take().ok_or("no stdin")?.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    // `security -i` exits 0 even when a command fails, so check that the item is there now.
    if !out.status.success() || keychain_get(&name).as_deref() != Some(value.as_str()) {
        return Err(failed());
    }
    Ok(())
}

/// Whether a token with this name is saved. The token itself never leaves Rust.
#[tauri::command(async)]
pub fn secret_exists(name: String) -> bool {
    keychain_get(&name).is_some()
}

#[tauri::command(async)]
pub fn secret_delete(name: String) -> Result<(), String> {
    if cfg!(windows) {
        #[cfg(windows)]
        wincred::delete(&name);
        return Ok(());
    }
    if !cfg!(target_os = "macos") {
        return Err(not_supported());
    }
    Command::new("security").args(["delete-generic-password", "-s", SERVICE, "-a", &name]).output().map_err(|e| e.to_string())?;
    Ok(())
}

/// Generic credentials named `ikeTerm monitor:<name>`, one per token, for the current user.
#[cfg(windows)]
mod wincred {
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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolStatus {
    installed: bool,
    signed_in: bool,
    /// What `<tool> auth status` printed, without lines that mention a token.
    detail: String,
    /// One entry per configured host, read from `detail`'s layout.
    hosts: Vec<AuthHost>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct AuthHost {
    host: String,
    /// Set when the host is signed in.
    user: Option<String>,
    /// "no token", or the first failed check without its "x host:" prefix.
    error: Option<String>,
}

/// `<tool> auth status` prints each host unindented, then its checks indented: "✓ Logged in to H as U" (glab),
/// "✓ Logged in to H account U (keyring)" (gh), "x H: API call failed …", "! No token found …".
fn auth_hosts(text: &str) -> Vec<AuthHost> {
    let mut out: Vec<AuthHost> = Vec::new();
    for line in text.lines() {
        let t = line.trim();
        if !line.starts_with(' ') && !t.is_empty() && !t.contains(' ') && t.contains('.') {
            out.push(AuthHost { host: t.to_owned(), user: None, error: None });
            continue;
        }
        let Some(h) = out.last_mut() else { continue };
        if let Some(rest) = t.strip_prefix("✓ Logged in to ") {
            let user = rest.split_once(" as ").or_else(|| rest.split_once(" account ")).map(|(_, u)| u);
            h.user = user.map(|u| u.split(" (").next().unwrap_or(u).trim().to_owned());
        } else if t.contains("No token found") {
            h.error = Some("no token".into());
        } else if h.error.is_none() && (t.starts_with("x ") || t.starts_with("X ") || t.starts_with("✗ ")) && line.starts_with("  ") {
            let msg = t[t.find(' ').unwrap_or(0)..].trim();
            let msg = msg.strip_prefix(&format!("{}:", h.host)).unwrap_or(msg).trim();
            h.error = Some(msg.to_owned());
        }
    }
    // A host signed in has no error worth showing.
    for h in &mut out {
        if h.user.is_some() {
            h.error = None;
        }
    }
    out
}

/// Sign-in state of `glab` or `gh`, from `<tool> auth status`.
#[tauri::command(async)]
pub fn tool_status(tool: String) -> Result<ToolStatus, String> {
    if tool != "glab" && tool != "gh" {
        return Err("unknown tool".into());
    }
    match monitor_exec(None, vec![tool, "auth".into(), "status".into()], None, None, Some(15)) {
        Err(_) => Ok(ToolStatus { installed: false, signed_in: false, detail: String::new(), hosts: Vec::new() }),
        Ok(out) => {
            let text = format!("{}\n{}", out.stdout, out.stderr);
            // glab exits 1 when any one host fails, even with another host signed in.
            let hosts = auth_hosts(&text);
            Ok(ToolStatus { installed: true, signed_in: out.code == Some(0) || hosts.iter().any(|h| h.user.is_some()), detail: auth_detail(&text), hosts })
        }
    }
}

fn auth_detail(text: &str) -> String {
    text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.to_lowercase().contains("token")).take(8).collect::<Vec<_>>().join("\n")
}

/// Monitors, their last snapshots, events and inbox, as the UI wrote them. Rust only stores the text.
#[tauri::command(async)]
pub fn monitors_load(app: AppHandle) -> Result<Option<String>, String> {
    Ok(std::fs::read_to_string(data_dir(&app)?.join("monitors.json")).ok())
}

// Sync on purpose, like save_session: writes keep their order.
#[tauri::command]
pub fn monitors_save(app: AppHandle, json: String) -> Result<(), String> {
    write_atomic(&data_dir(&app)?.join("monitors.json"), &json)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_secret_fills_the_placeholder_and_must_stay_one_quoted_line() {
        assert_eq!(fill_secret("url = \"x\"\n", None).unwrap(), "url = \"x\"\n");
        assert_eq!(fill_secret("header = \"Authorization: {{secret}}\"", Some("Basic abc=")).unwrap(), "header = \"Authorization: Basic abc=\"");
        assert!(fill_secret("{{secret}}", None).is_err());
        assert!(fill_secret("{{secret}}", Some("a\"b")).is_err());
        assert!(fill_secret("{{secret}}", Some("a\nurl = \"evil\"")).is_err());
    }

    #[test]
    fn auth_status_lists_each_host_with_its_user_or_error() {
        let glab = "gitlab.com\n  x gitlab.com: API call failed: GET https://gitlab.com/api/v4/user: 401\n  ✓ REST API Endpoint: x\n  ! No token found (checked config file).\ngitlab.vinova.sg\n  ✓ Logged in to gitlab.vinova.sg as ike.hakien (keyring)\n  ✓ Token found: ****\n          \n   ERROR  \n  X could not authenticate to one or more of the configured GitLab instances.\n";
        let host = |h: &str, u: Option<&str>, e: Option<&str>| AuthHost { host: h.into(), user: u.map(Into::into), error: e.map(Into::into) };
        assert_eq!(auth_hosts(glab), vec![host("gitlab.com", None, Some("no token")), host("gitlab.vinova.sg", Some("ike.hakien"), None)]);
        let bad = "gitlab.example.com\n  x gitlab.example.com: API call failed: 401 Unauthorized\n";
        assert_eq!(auth_hosts(bad), vec![host("gitlab.example.com", None, Some("API call failed: 401 Unauthorized"))]);
        let gh = "github.com\n  ✓ Logged in to github.com account hakienit (keyring)\n  - Active account: true\n";
        assert_eq!(auth_hosts(gh), vec![host("github.com", Some("hakienit"), None)]);
    }

    #[test]
    fn auth_status_detail_drops_token_lines() {
        let text = "gitlab.vinova.sg\n  ✓ Logged in to gitlab.vinova.sg as ike\n  ✓ Token found: ****\n";
        assert_eq!(auth_detail(text), "gitlab.vinova.sg\n✓ Logged in to gitlab.vinova.sg as ike");
    }

    #[test]
    fn a_slow_command_is_killed_and_output_is_kept() {
        if cfg!(windows) {
            return;
        }
        let out = monitor_exec(None, vec!["/bin/sh".into(), "-c".into(), "echo hi; exec sleep 5".into()], None, None, Some(1)).unwrap();
        assert_eq!(out.code, None);
        assert_eq!(out.stdout, "hi\n");
        let out = monitor_exec(None, vec!["/bin/sh".into(), "-c".into(), "cat".into()], Some("x={{secret}}".into()), None, Some(5));
        assert!(out.is_err(), "a missing token stops the run before it starts");
    }
}
