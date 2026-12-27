//! Checks: the repo's install and test commands guessed from its files, and running the compare command.

use std::fs;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::AppHandle;

use crate::lang::tr;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    pub ok: bool,
    pub timed_out: bool,
    /// Last part of stdout then stderr.
    pub tail: String,
}

pub(super) const CHECK_TIMEOUT: Duration = Duration::from_secs(300);
pub(super) const TAIL_BYTES: usize = 2000;

pub(super) fn tail(bytes: &[u8]) -> String {
    String::from_utf8_lossy(&bytes[bytes.len().saturating_sub(TAIL_BYTES)..]).into_owned()
}

pub(super) fn drain(mut pipe: impl Read + Send + 'static, index: usize, tx: mpsc::Sender<(usize, Vec<u8>)>) {
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = pipe.read_to_end(&mut buf);
        let _ = tx.send((index, buf));
    });
}

/// Runs `command` through the shell in `path`. Past `timeout` the shell is killed.
/// ponytail: only the shell dies, not what it started. Put the check in its own process group if that leaks.
pub(super) fn run_check(path: &str, command: &str, timeout: Duration) -> Result<CheckResult, String> {
    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.args(["/C", command]);
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", command]);
        c
    };
    crate::platform::hide_window(&mut cmd);
    cmd.current_dir(path).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Some(p) = crate::git::hardened::clean_path_var(std::path::Path::new(path)) {
        cmd.env("PATH", p);
    }
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    // Readers run apart so a full pipe cannot stall the child.
    let (tx, rx) = mpsc::channel();
    drain(child.stdout.take().expect("stdout is piped"), 0, tx.clone());
    drain(child.stderr.take().expect("stderr is piped"), 1, tx);
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if start.elapsed() >= timeout {
            let _ = child.kill();
            let _ = child.wait();
            return Ok(CheckResult { ok: false, timed_out: true, tail: String::new() });
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    // A leftover background process can keep a pipe open, so do not wait for the readers for long.
    let mut out = [Vec::new(), Vec::new()];
    for _ in 0..2 {
        if let Ok((i, buf)) = rx.recv_timeout(Duration::from_secs(2)) {
            out[i] = buf;
        }
    }
    Ok(CheckResult { ok: status.success(), timed_out: false, tail: tail(&[out[0].as_slice(), out[1].as_slice()].concat()) })
}

/// Commands guessed from the files at a repo's root, used when config.json leaves `worktreePostCreate` or `compareCommand` empty.
/// Each command is a fixed string from the table below; nothing from the repo's files is run as given.
#[derive(Serialize, Debug, PartialEq, Default)]
pub struct RepoScripts {
    pub install: Option<String>,
    pub test: Option<String>,
}

/// npm writes this test script into a new package.json; it only fails.
pub(super) const NPM_PLACEHOLDER_TEST: &str = "no test specified";

pub(super) fn detect_scripts(dir: &Path) -> RepoScripts {
    let has = |name: &str| dir.join(name).exists();
    let both = |install: Option<&str>, test: Option<&str>| RepoScripts { install: install.map(str::to_string), test: test.map(str::to_string) };
    if has("package.json") {
        let pm = [("pnpm-lock.yaml", "pnpm"), ("yarn.lock", "yarn"), ("bun.lock", "bun"), ("bun.lockb", "bun")]
            .iter()
            .find(|(lock, _)| has(lock))
            .map_or("npm", |(_, pm)| pm);
        let test = fs::read_to_string(dir.join("package.json"))
            .ok()
            .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
            .and_then(|v| v["scripts"]["test"].as_str().map(|t| !t.contains(NPM_PLACEHOLDER_TEST)))
            .unwrap_or(false);
        // `bun test` runs Bun's own runner, so the script goes through `bun run`.
        let run_test = if pm == "bun" { "bun run test".to_string() } else { format!("{pm} test") };
        return RepoScripts { install: Some(format!("{pm} install")), test: test.then_some(run_test) };
    }
    if has("Cargo.toml") {
        return both(None, Some("cargo test"));
    }
    if has("go.mod") {
        return both(Some("go mod download"), Some("go test ./..."));
    }
    if has("uv.lock") {
        return both(Some("uv sync"), Some("uv run pytest"));
    }
    if has("poetry.lock") {
        return both(Some("poetry install"), Some("poetry run pytest"));
    }
    RepoScripts::default()
}

#[tauri::command(async)]
pub fn repo_scripts(path: String) -> RepoScripts {
    detect_scripts(Path::new(&path))
}

/// Runs the `compareCommand` from config.json in a worktree, or the test command guessed from the worktree when it is empty.
/// The command comes from the file or the fixed table, never from the page.
#[tauri::command(async)]
pub fn worktree_run_check(app: AppHandle, path: String) -> Result<CheckResult, String> {
    let set = crate::config::compare_command(&app)?;
    let command = match set.trim() {
        "" => detect_scripts(Path::new(&path)).test,
        _ => Some(set),
    };
    let Some(command) = command else {
        return Err(tr("Không nhận ra lệnh kiểm tra của repo này. Đặt lệnh trong Cài đặt > Worktree.", "No test command found for this repo. Set one in Settings > Worktree."));
    };
    run_check(&path, &command, CHECK_TIMEOUT)
}
