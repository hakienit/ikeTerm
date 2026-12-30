//! Monitors: the app decides what to fetch and how to read it; Rust runs the fetch command, keeps tokens (`keychain.rs`) and stores the
//! monitor list. A token never reaches the UI and never goes on a command line.
use serde::Serialize;

pub(crate) use crate::fetch::{run_capped, ExecOutput};
use crate::fetch::{exec, safe_secret};
use tauri::AppHandle;

use crate::lang::tr;
use crate::state::{data_dir, write_atomic};

/// Runs one fetch: `argv` in `cwd` with the login shell's PATH (so `glab` and `gh` are found), `stdin` written to it with
/// the token named `secret` filled in, killed after `timeout_secs`.
#[tauri::command(async)]
pub fn monitor_exec(app: AppHandle, cwd: Option<String>, argv: Vec<String>, stdin: Option<String>, secret: Option<String>, timeout_secs: Option<u64>) -> Result<ExecOutput, String> {
    let token = match secret {
        Some(name) => crate::keychain::get(&data_dir(&app)?, &name)?,
        None => None,
    };
    exec(cwd, argv, stdin, token, timeout_secs)
}

/// Saves a token in the key store (macOS), the data folder (Linux, or a macOS host switched to a file) or the Credential Manager (Windows).
/// It never goes on a command line. The error is the cause, in the app language, and never holds the token.
#[tauri::command(async)]
pub fn secret_set(app: AppHandle, name: String, value: String) -> Result<(), String> {
    if !safe_secret(&value) || !safe_secret(&name) {
        return Err(tr("Token có ký tự không hợp lệ.", "The token has characters that are not allowed."));
    }
    // the same cap as the host's `monitor.secret_set`; the key store keeps less (its own message says how much)
    if value.len() > 8192 {
        return Err(tr("Token dài quá 8192 byte.", "The token is longer than 8192 bytes."));
    }
    let dir = data_dir(&app)?;
    crate::keychain::set(&dir, &name, &value)
}

/// Whether a token with this name is saved. The token itself never leaves Rust.
#[tauri::command(async)]
pub fn secret_exists(app: AppHandle, name: String) -> bool {
    data_dir(&app).is_ok_and(|d| crate::keychain::get(&d, &name).ok().flatten().is_some())
}

#[tauri::command(async)]
pub fn secret_delete(app: AppHandle, name: String) -> Result<(), String> {
    crate::keychain::delete(&data_dir(&app)?, &name)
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
    match exec(None, vec![tool, "auth".into(), "status".into()], None, None, Some(15)) {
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
    fn auth_status_lists_each_host_with_its_user_or_error() {
        let glab = "gitlab.com\n  x gitlab.com: API call failed: GET https://gitlab.com/api/v4/user: 401\n  ✓ REST API Endpoint: x\n  ! No token found (checked config file).\ngitlab.example.org\n  ✓ Logged in to gitlab.example.org as alex.kim (keyring)\n  ✓ Token found: ****\n          \n   ERROR  \n  X could not authenticate to one or more of the configured GitLab instances.\n";
        let host = |h: &str, u: Option<&str>, e: Option<&str>| AuthHost { host: h.into(), user: u.map(Into::into), error: e.map(Into::into) };
        assert_eq!(auth_hosts(glab), vec![host("gitlab.com", None, Some("no token")), host("gitlab.example.org", Some("alex.kim"), None)]);
        let bad = "gitlab.example.com\n  x gitlab.example.com: API call failed: 401 Unauthorized\n";
        assert_eq!(auth_hosts(bad), vec![host("gitlab.example.com", None, Some("API call failed: 401 Unauthorized"))]);
        let gh = "github.com\n  ✓ Logged in to github.com account demo-user (keyring)\n  - Active account: true\n";
        assert_eq!(auth_hosts(gh), vec![host("github.com", Some("demo-user"), None)]);
    }

    #[test]
    fn auth_status_detail_drops_token_lines() {
        let text = "gitlab.example.org\n  ✓ Logged in to gitlab.example.org as alex\n  ✓ Token found: ****\n";
        assert_eq!(auth_detail(text), "gitlab.example.org\n✓ Logged in to gitlab.example.org as alex");
    }
}
