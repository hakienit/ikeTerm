use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
#[cfg(feature = "gui")]
use tauri::AppHandle;

use crate::platform::Awake;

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
    /// When the transcript last changed, in ms since the epoch. A busy agent whose transcript has not
    /// changed for long may be stuck. None without a transcript.
    pub last_activity: Option<u64>,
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
        last_activity: None,
    })
}

pub(crate) fn modified_ms(file: &Path) -> Option<u64> {
    let time = fs::metadata(file).and_then(|m| m.modified()).ok()?;
    Some(time.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64)
}

/// The transcript `<projects>/<project>/<id>.jsonl`, if it exists. The id becomes a file name, so it must not carry a path.
pub(crate) fn find_transcript(dirs: &[std::path::PathBuf], id: &str) -> Option<std::path::PathBuf> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return None;
    }
    let name = format!("{id}.jsonl");
    dirs.iter().map(|d| d.join(&name)).find(|f| f.is_file())
}

pub(crate) fn project_dirs(projects: &Path) -> Vec<std::path::PathBuf> {
    fs::read_dir(projects).map(|d| d.flatten().map(|e| e.path()).collect()).unwrap_or_default()
}

#[cfg(feature = "gui")]
/// Session info for each tab process id. Pids without a live session are left out. Claude writes the session id
/// before the first message, but the transcript only after it, and `--resume` fails without a transcript.
/// So an id without a transcript is reported as no id.
#[tauri::command(async)]
pub fn agent_status(app: AppHandle, pids: Vec<u32>) -> Result<HashMap<u32, AgentInfo>, String> {
    let claude_dirs = crate::accounts::claude_dirs(&app)?;
    let dirs = crate::accounts::all_project_dirs(&app)?;
    Ok(status_in(&claude_dirs, &dirs, pids))
}

/// `agent_status` with the account folders given, so the host (which has no `AppHandle`) can ask the same question.
pub fn status_in(claude_dirs: &[std::path::PathBuf], dirs: &[std::path::PathBuf], pids: Vec<u32>) -> HashMap<u32, AgentInfo> {
    if claude_dirs.is_empty() {
        return HashMap::new();
    }
    pids
        .into_iter()
        .filter_map(|pid| {
            // A tab's pid has a file in the sessions folder of the account it runs with.
            let sessions = claude_dirs.iter().map(|d| d.join("sessions")).find(|s| s.join(format!("{pid}.json")).is_file()).unwrap_or_else(|| claude_dirs[0].join("sessions"));
            // On Windows a `.cmd` shim is the PTY child and the real `claude` runs below it, so its pid carries the file.
            let mut info = read_session(&sessions, pid)
                .or_else(|| crate::platform::descendants(pid).into_iter().find_map(|child| read_session(&sessions, child)))?;
            let transcript = info.session_id.as_deref().and_then(|id| find_transcript(dirs, id));
            info.last_activity = transcript.as_deref().and_then(modified_ms);
            info.session_id = info.session_id.filter(|_| transcript.is_some());
            Some((pid, info))
        })
        .collect()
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

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PastSession {
    pub session_id: String,
    pub title: String,
    /// When the transcript last changed, in ms since the epoch.
    pub modified: u64,
}

/// Claude keeps a folder's transcripts in `projects/<the folder path with each non-alphanumeric character as '-'>`.
/// ponytail: Claude shortens very long names with a hash, and those folders are not found. Match on the `cwd` lines if that bites.
fn project_dir_name(cwd: &str) -> String {
    cwd.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect()
}

/// The newest title Claude gave the session (`/rename`, then its own), else the first prompt typed.
fn session_title(text: &str) -> Option<String> {
    let mut title = None;
    let mut first_prompt = None;
    for line in text.lines() {
        if line.contains(r#""type":"custom-title""#) || line.contains(r#""type":"ai-title""#) {
            let v: serde_json::Value = serde_json::from_str(line).unwrap_or_default();
            // A name set by hand wins over Claude's own title.
            if let Some(t) = v["customTitle"].as_str() {
                title = Some((true, t.to_owned()));
            } else if let Some(t) = v["aiTitle"].as_str().filter(|_| !title.as_ref().is_some_and(|(by_hand, _)| *by_hand)) {
                title = Some((false, t.to_owned()));
            }
        } else if first_prompt.is_none() && line.contains(r#""type":"user""#) {
            let v: serde_json::Value = serde_json::from_str(line).unwrap_or_default();
            // A string prompt typed by the user. Tool results are arrays, and `<command-name>` lines are not prompts.
            let content = &v["message"]["content"];
            // A prompt sent with an image or a pasted file is a list of blocks: its first text block is what was typed.
            let typed = content.as_str().or_else(|| content.as_array()?.iter().find(|b| b["type"] == "text")?["text"].as_str());
            first_prompt = typed.filter(|t| v["isMeta"] != true && !t.starts_with('<')).map(str::to_owned);
        }
    }
    let text = title.map(|(_, t)| t).or(first_prompt)?;
    let line = text.lines().find(|l| !l.trim().is_empty())?.trim();
    Some(line.chars().take(80).collect())
}

/// Most recent first, at most `limit`, never the ones in `skip` (sessions open in a tab). Read only.
fn past_sessions(projects: &Path, cwd: &str, skip: &[String], limit: usize) -> Vec<PastSession> {
    let Ok(dir) = fs::read_dir(projects.join(project_dir_name(cwd))) else { return vec![] };
    let mut files: Vec<(u64, String, std::path::PathBuf)> = dir
        .flatten()
        .filter_map(|e| {
            let path = e.path();
            let id = path.file_name()?.to_str()?.strip_suffix(".jsonl")?.to_owned();
            (!skip.contains(&id)).then_some((modified_ms(&path)?, id, path))
        })
        .collect();
    files.sort_by_key(|f| std::cmp::Reverse(f.0));
    files
        .into_iter()
        .filter(|(_, _, path)| fs::metadata(path).is_ok_and(|m| m.len() <= MAX_TRANSCRIPT))
        .filter_map(|(modified, session_id, path)| {
            let title = session_title(&fs::read_to_string(&path).ok()?)?;
            Some(PastSession { session_id, title, modified })
        })
        .take(limit)
        .collect()
}

/// `past_sessions` of several accounts' projects folders, newest first, at most `limit`.
fn past_sessions_all(projects: &[std::path::PathBuf], cwd: &str, skip: &[String], limit: usize) -> Vec<PastSession> {
    let mut all: Vec<PastSession> = projects.iter().flat_map(|p| past_sessions(p, cwd, skip, limit)).collect();
    all.sort_by_key(|s| std::cmp::Reverse(s.modified));
    all.truncate(limit);
    all
}

#[cfg(feature = "gui")]
/// Claude sessions that ran in folder `cwd` and are not open now, to resume with `claude --resume <id>`.
#[tauri::command(async)]
pub fn past_sessions_in(app: AppHandle, cwd: String, open: Vec<String>) -> Result<Vec<PastSession>, String> {
    Ok(past_sessions_all(&crate::accounts::projects_dirs(&app)?, &cwd, &open, 20))
}

/// Moves session `id` of folder `cwd` out of Claude's history: its transcript and its folder of subagent transcripts go
/// to `trash`, each under a name no other file there has. Returns how many entries moved; 0 means it was not found.
fn trash_session(projects: &[std::path::PathBuf], cwd: &str, id: &str, trash: &Path, stamp: u64) -> Result<usize, String> {
    // A session id is a UUID; anything else could walk out of the projects folder.
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("bad session id".into());
    }
    let mut moved = 0;
    for dir in projects.iter().map(|p| p.join(project_dir_name(cwd))) {
        for name in [format!("{id}.jsonl"), id.to_owned()] {
            let from = dir.join(&name);
            if !from.exists() {
                continue;
            }
            fs::create_dir_all(trash).map_err(|e| e.to_string())?;
            let to = trash.join(format!("claude-session-{stamp}-{moved}-{name}"));
            fs::rename(&from, &to).map_err(|e| e.to_string())?;
            moved += 1;
        }
    }
    Ok(moved)
}

#[cfg(feature = "gui")]
/// Deletes a past session to the Trash (macOS), or to ikeTerm's own `trash` folder elsewhere, so it can be put back.
#[tauri::command(async)]
pub fn session_trash(app: AppHandle, cwd: String, session_id: String) -> Result<(), String> {
    use tauri::Manager;
    let trash = if cfg!(target_os = "macos") {
        app.path().home_dir().map_err(|e| e.to_string())?.join(".Trash")
    } else {
        app.path().app_data_dir().map_err(|e| e.to_string())?.join("trash")
    };
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    match trash_session(&crate::accounts::projects_dirs(&app)?, &cwd, &session_id, &trash, stamp)? {
        0 => Err(crate::lang::tr("Không tìm thấy session này.", "This session was not found.")),
        _ => Ok(()),
    }
}

#[cfg(feature = "gui")]
#[tauri::command(async)]
pub fn session_search(app: AppHandle, session_ids: Vec<String>, query: String) -> Result<Vec<SessionHit>, String> {
    Ok(crate::accounts::projects_dirs(&app)?.iter().flat_map(|p| search_sessions(p, &session_ids, &query)).collect())
}

static AWAKE: Mutex<Option<Awake>> = Mutex::new(None);

/// Keeps the machine awake while an agent works. Dropping the guard lets it sleep again.
#[cfg(feature = "gui")]
#[tauri::command]
pub fn keep_awake(on: bool) {
    let mut awake = AWAKE.lock().unwrap();
    if !on {
        *awake = None;
    } else if awake.is_none() {
        *awake = Awake::start();
    }
}

#[cfg(test)]
mod tests;
