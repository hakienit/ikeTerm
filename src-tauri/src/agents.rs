use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::process::{Child, Command};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

/// What `~/.claude/sessions/<pid>.json` holds. This is Claude Code's internal format, so every
/// field is optional and unknown fields are ignored.
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct SessionFile {
    pid: Option<u32>,
    session_id: Option<String>,
    status: Option<String>,
    waiting_for: Option<String>,
    name: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentInfo {
    /// Raw value from Claude Code: `busy`, `idle` and `waiting` are documented, anything else is passed on.
    pub status: String,
    /// Why Claude waits (`permission prompt`, `input needed`, ...). Only set while `status` is `waiting`.
    pub waiting_for: Option<String>,
    pub session_id: Option<String>,
    pub name: Option<String>,
}

/// Reads only the file named after `pid`, so the `<pid>.<hash>.key` files next to it are never touched.
/// A missing, unreadable or mismatched file means no session yet.
fn read_session(dir: &Path, pid: u32) -> Option<AgentInfo> {
    let text = fs::read_to_string(dir.join(format!("{pid}.json"))).ok()?;
    let file: SessionFile = match serde_json::from_str(&text) {
        Ok(file) => file,
        Err(e) => {
            eprintln!("agents: {pid}.json is not readable: {e}");
            return None;
        }
    };
    if file.pid != Some(pid) {
        return None;
    }
    Some(AgentInfo {
        status: file.status?,
        waiting_for: file.waiting_for,
        session_id: file.session_id,
        name: file.name,
    })
}

/// The transcript `<projects>/<project>/<id>.jsonl`, if it exists. The id becomes a file name, so it must not carry a path.
fn find_transcript(dirs: &[std::path::PathBuf], id: &str) -> Option<std::path::PathBuf> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return None;
    }
    let name = format!("{id}.jsonl");
    dirs.iter().map(|d| d.join(&name)).find(|f| f.is_file())
}

fn project_dirs(projects: &Path) -> Vec<std::path::PathBuf> {
    fs::read_dir(projects).map(|d| d.flatten().map(|e| e.path()).collect()).unwrap_or_default()
}

/// Session info for each tab process id. Pids without a live session are left out. Claude writes the session id
/// before the first message, but the transcript only after it, and `--resume` fails without a transcript.
/// So an id without a transcript is reported as no id.
#[tauri::command(async)]
pub fn agent_status(app: AppHandle, pids: Vec<u32>) -> Result<HashMap<u32, AgentInfo>, String> {
    // ponytail: fixed ~/.claude. Honour CLAUDE_CONFIG_DIR if the config dir ever moves.
    let claude = app.path().home_dir().map_err(|e| e.to_string())?.join(".claude");
    let dirs = project_dirs(&claude.join("projects"));
    Ok(pids
        .into_iter()
        .filter_map(|pid| {
            let mut info = read_session(&claude.join("sessions"), pid)?;
            info.session_id = info.session_id.filter(|id| find_transcript(&dirs, id).is_some());
            Some((pid, info))
        })
        .collect())
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionHit {
    pub session_id: String,
    pub snippet: String,
}

/// Text of a `user` or `assistant` transcript line: a string, or the `text` blocks of a content array.
fn message_text(line: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(line).ok()?;
    if !matches!(v["type"].as_str()?, "user" | "assistant") {
        return None;
    }
    match &v["message"]["content"] {
        serde_json::Value::String(s) => Some(s.clone()),
        serde_json::Value::Array(blocks) => Some(blocks.iter().filter_map(|b| b["text"].as_str()).collect::<Vec<_>>().join("\n")),
        _ => None,
    }
}

/// The text around the first case-insensitive match of `needle` (already lowercase), on one line.
fn snippet(text: &str, needle: &str) -> Option<String> {
    let lower = text.to_lowercase();
    // Lowercasing can change the byte length, and then the match offset is not valid in `text`.
    let text = if lower.len() == text.len() { text } else { &lower };
    let at = lower.find(needle)?;
    let before: String = text[..at].chars().rev().take(30).collect::<Vec<_>>().into_iter().rev().collect();
    let after: String = text[at..].chars().take(70).collect();
    Some(format!("{before}{after}").replace('\n', " "))
}

/// Largest transcript read per search. Bigger files are skipped.
const MAX_TRANSCRIPT: u64 = 64 << 20;

/// For each session id, the latest user or assistant message that contains `query`. Reads the transcript
/// `<projects>/<project>/<id>.jsonl` and never writes. ponytail: rereads whole files on every search.
/// Build an index if people search very long sessions.
fn search_sessions(projects: &Path, session_ids: &[String], query: &str) -> Vec<SessionHit> {
    let needle = query.trim().to_lowercase();
    if needle.chars().count() < 3 {
        return vec![];
    }
    let dirs = project_dirs(projects);
    let mut hits = Vec::new();
    for id in session_ids {
        let Some(file) = find_transcript(&dirs, id) else { continue };
        if fs::metadata(&file).map_or(true, |m| m.len() > MAX_TRANSCRIPT) {
            continue;
        }
        let Ok(text) = fs::read_to_string(&file) else { continue };
        if let Some(snippet) = text.lines().filter_map(message_text).filter_map(|t| snippet(&t, &needle)).next_back() {
            hits.push(SessionHit { session_id: id.clone(), snippet });
        }
    }
    hits
}

#[tauri::command(async)]
pub fn session_search(app: AppHandle, session_ids: Vec<String>, query: String) -> Result<Vec<SessionHit>, String> {
    let projects = app.path().home_dir().map_err(|e| e.to_string())?.join(".claude/projects");
    Ok(search_sessions(&projects, &session_ids, &query))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn search_sessions_finds_the_latest_matching_message_and_ignores_bad_ids() {
        let dir = std::env::temp_dir().join(format!("iketerm-search-{}", std::process::id()));
        fs::create_dir_all(dir.join("proj")).unwrap();
        fs::write(
            dir.join("proj/abc-1.jsonl"),
            concat!(
                r#"{"type":"user","message":{"content":"first Needle here"}}"#, "\n",
                r#"{"type":"assistant","message":{"content":[{"type":"text","text":"a second NEEDLE\nlater"},{"type":"tool_use","name":"needle"}]}}"#, "\n",
                r#"{"type":"system","content":"needle in a system line"}"#, "\n",
                "{not json\n",
            ),
        )
        .unwrap();
        fs::write(dir.join("proj/other.jsonl"), r#"{"type":"user","message":{"content":"nothing"}}"#).unwrap();
        let ids: Vec<String> = ["abc-1", "other", "../abc-1", "missing", ""].map(String::from).to_vec();
        let hits = search_sessions(&dir, &ids, "  needle ");
        assert_eq!(hits, [SessionHit { session_id: "abc-1".into(), snippet: "a second NEEDLE later".into() }]);
        assert!(search_sessions(&dir, &ids, "ne").is_empty(), "short queries search nothing");
        let dirs = project_dirs(&dir);
        assert!(find_transcript(&dirs, "abc-1").is_some());
        assert!(find_transcript(&dirs, "no-transcript-yet").is_none(), "id before first message");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn read_session_is_tolerant() {
        let dir = std::env::temp_dir().join(format!("iketerm-agents-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let write = |name: &str, text: &str| fs::write(dir.join(name), text).unwrap();
        write("10.json", r#"{"pid":10,"sessionId":"s","status":"busy","name":"fix","extra":{"a":1}}"#);
        write("11.json", "{not json");
        write("12.json", r#"{"pid":99,"status":"idle"}"#);
        write("13.json", r#"{"pid":13}"#);
        write("14.json", r#"{"pid":14,"status":"waiting","waitingFor":"permission prompt"}"#);

        let busy = read_session(&dir, 10).unwrap();
        assert_eq!((busy.status.as_str(), busy.session_id.as_deref()), ("busy", Some("s")));
        assert!(read_session(&dir, 11).is_none(), "broken json");
        assert!(read_session(&dir, 12).is_none(), "pid mismatch");
        assert!(read_session(&dir, 13).is_none(), "no status");
        assert!(read_session(&dir, 15).is_none(), "no file");
        let waiting = read_session(&dir, 14).unwrap();
        assert_eq!((waiting.status.as_str(), waiting.waiting_for.as_deref()), ("waiting", Some("permission prompt")));
        fs::remove_dir_all(&dir).unwrap();
    }

    /// Starts the real `claude` (haiku, no prompt sent, so no API call) under a PTY, the way a tab does,
    /// and checks that the PTY child's pid has a session file. Run: `cargo test real_claude -- --ignored`
    #[test]
    #[ignore = "starts the real claude CLI"]
    fn real_claude_pid_matches_session_file() {
        use portable_pty::{native_pty_system, CommandBuilder, PtySize};
        let size = PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 };
        let pair = native_pty_system().openpty(size).unwrap();
        let mut cmd = CommandBuilder::new("claude");
        cmd.args(["--model", "claude-haiku-5-5"]);
        cmd.env("PATH", crate::pty::login_path().unwrap());
        for (key, _) in std::env::vars() {
            if crate::claude::is_session_var(&key) {
                cmd.env_remove(key);
            }
        }
        cmd.env("TERM", "xterm-256color");
        // The repo root is already trusted, so no trust prompt blocks startup.
        cmd.cwd(concat!(env!("CARGO_MANIFEST_DIR"), "/.."));
        let mut child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().unwrap();
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while reader.read(&mut buf).is_ok_and(|n| n > 0) {}
        });
        let pid = child.process_id().unwrap();
        let dir = std::path::PathBuf::from(std::env::var("HOME").unwrap()).join(".claude/sessions");
        let mut found = None;
        for _ in 0..60 {
            if let Some(info) = read_session(&dir, pid) {
                found = Some(info);
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(500));
        }
        let _ = child.kill();
        let info = found.unwrap_or_else(|| panic!("no session file for pty pid {pid} in {}", dir.display()));
        println!("pid {pid}: status={} sessionId={:?} name={:?}", info.status, info.session_id, info.name);
    }
}

static AWAKE: Mutex<Option<Child>> = Mutex::new(None);

/// Keeps the Mac awake while an agent works. `-w` ends `caffeinate` when ikeTerm exits, even after a crash.
/// ponytail: macOS only, a no-op elsewhere. Add SetThreadExecutionState for Windows in Phase 8.
#[tauri::command]
pub fn keep_awake(on: bool) {
    let mut awake = AWAKE.lock().unwrap();
    if !on {
        if let Some(mut child) = awake.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    } else if cfg!(target_os = "macos") && awake.is_none() {
        *awake = Command::new("caffeinate").args(["-i", "-w", &std::process::id().to_string()]).spawn().ok();
    }
}
