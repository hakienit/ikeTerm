use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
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

/// Session info for each tab process id. Pids without a live session are left out. Claude writes the session id
/// before the first message, but the transcript only after it, and `--resume` fails without a transcript.
/// So an id without a transcript is reported as no id.
#[tauri::command(async)]
pub fn agent_status(app: AppHandle, pids: Vec<u32>) -> Result<HashMap<u32, AgentInfo>, String> {
    let claude_dirs = crate::accounts::claude_dirs(&app)?;
    let dirs = crate::accounts::all_project_dirs(&app)?;
    Ok(pids
        .into_iter()
        .filter_map(|pid| {
            // A tab's pid has a file in the sessions folder of the account it runs with.
            let sessions = claude_dirs.iter().map(|d| d.join("sessions")).find(|s| s.join(format!("{pid}.json")).is_file()).unwrap_or_else(|| claude_dirs[0].join("sessions"));
            // On Windows a `.cmd` shim is the PTY child and the real `claude` runs below it, so its pid carries the file.
            let mut info = read_session(&sessions, pid)
                .or_else(|| crate::platform::descendants(pid).into_iter().find_map(|child| read_session(&sessions, child)))?;
            let transcript = info.session_id.as_deref().and_then(|id| find_transcript(&dirs, id));
            info.last_activity = transcript.as_deref().and_then(modified_ms);
            info.session_id = info.session_id.filter(|_| transcript.is_some());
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
            first_prompt = v["message"]["content"].as_str().filter(|t| v["isMeta"] != true && !t.starts_with('<')).map(str::to_owned);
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

#[tauri::command(async)]
pub fn session_search(app: AppHandle, session_ids: Vec<String>, query: String) -> Result<Vec<SessionHit>, String> {
    Ok(crate::accounts::projects_dirs(&app)?.iter().flat_map(|p| search_sessions(p, &session_ids, &query)).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_trashed_session_moves_with_its_subagents_and_a_bad_id_is_refused() {
        let root = std::env::temp_dir().join(format!("iketerm-trash-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let proj = root.join("projects").join(project_dir_name("/r/app"));
        fs::create_dir_all(proj.join("s-1")).unwrap();
        fs::write(proj.join("s-1.jsonl"), "{}").unwrap();
        fs::write(proj.join("s-2.jsonl"), "{}").unwrap();
        let trash = root.join("trash");
        let projects = vec![root.join("projects")];
        assert_eq!(trash_session(&projects, "/r/app", "s-1", &trash, 7).unwrap(), 2);
        assert!(!proj.join("s-1.jsonl").exists() && !proj.join("s-1").exists());
        assert!(proj.join("s-2.jsonl").exists(), "other sessions stay");
        assert_eq!(fs::read_dir(&trash).unwrap().count(), 2);
        assert_eq!(trash_session(&projects, "/r/app", "s-1", &trash, 8).unwrap(), 0);
        assert!(trash_session(&projects, "/r/app", "../s-2", &trash, 9).is_err());
        assert!(proj.join("s-2.jsonl").exists());
        let _ = fs::remove_dir_all(&root);
    }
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
    fn past_sessions_lists_titled_sessions_of_one_folder_newest_first() {
        let dir = std::env::temp_dir().join(format!("iketerm-past-{}", std::process::id()));
        let folder = dir.join(project_dir_name("/w/app.x/t1"));
        assert!(folder.ends_with("-w-app-x-t1"));
        fs::create_dir_all(&folder).unwrap();
        let write = |id: &str, text: &str| {
            fs::write(folder.join(format!("{id}.jsonl")), text).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(20));
        };
        write("old", concat!(r#"{"type":"user","message":{"content":"<command-name>/clear</command-name>"}}"#, "\n", r#"{"type":"user","message":{"content":"fix the login\nbug please"}}"#));
        write("named", concat!(r#"{"type":"ai-title","aiTitle":"Claude's title"}"#, "\n", r#"{"type":"custom-title","customTitle":"my name"}"#, "\n", r#"{"type":"ai-title","aiTitle":"later title"}"#));
        write("empty", r#"{"type":"user","message":{"content":[{"type":"tool_result"}]}}"#);
        write("open", r#"{"type":"ai-title","aiTitle":"open now"}"#);
        let got: Vec<(String, String)> = past_sessions(&dir, "/w/app.x/t1", &["open".into()], 10).into_iter().map(|s| (s.session_id, s.title)).collect();
        assert_eq!(got, [("named".into(), "my name".into()), ("old".into(), "fix the login".into())]);
        assert!(past_sessions(&dir, "/elsewhere", &[], 10).is_empty());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn past_sessions_of_several_accounts_are_merged_newest_first() {
        let root = std::env::temp_dir().join(format!("iketerm-past-many-{}", std::process::id()));
        let (a, b) = (root.join("a"), root.join("b"));
        for (projects, id) in [(&a, "one"), (&b, "two")] {
            let folder = projects.join(project_dir_name("/w/app"));
            fs::create_dir_all(&folder).unwrap();
            fs::write(folder.join(format!("{id}.jsonl")), format!(r#"{{"type":"ai-title","aiTitle":"{id}"}}"#)).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        let ids: Vec<String> = past_sessions_all(&[a, b], "/w/app", &[], 1).into_iter().map(|s| s.session_id).collect();
        assert_eq!(ids, ["two"], "the newest of both accounts, cut to the limit");
        fs::remove_dir_all(&root).unwrap();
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

    /// A real `claude` (haiku only) under a PTY, started the way a tab starts it.
    struct RealClaude {
        pid: u32,
        sessions: std::path::PathBuf,
        projects: std::path::PathBuf,
        child: Box<dyn portable_pty::Child + Send + Sync>,
        writer: Box<dyn std::io::Write + Send>,
        _master: Box<dyn portable_pty::MasterPty + Send>,
    }

    impl RealClaude {
        fn start() -> Self {
            Self::start_with(&[])
        }

        /// `claude --model claude-haiku-5-5 <extra>` in the repo root.
        fn start_with(extra: &[&str]) -> Self {
            use portable_pty::{native_pty_system, CommandBuilder, PtySize};
            let size = PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 };
            let pair = native_pty_system().openpty(size).unwrap();
            let mut argv: Vec<String> = ["claude", "--model", "claude-haiku-5-5"].map(String::from).to_vec();
            argv.extend(extra.iter().map(|a| a.to_string()));
            let argv = crate::platform::pty_argv(&argv);
            let mut cmd = CommandBuilder::new(&argv[0]);
            cmd.args(&argv[1..]);
            if let Some(path) = crate::pty::login_path() {
                cmd.env("PATH", path);
            }
            for (key, _) in std::env::vars() {
                if crate::claude::is_session_var(&key) {
                    cmd.env_remove(key);
                }
            }
            cmd.env("TERM", "xterm-256color");
            // The repo root is already trusted, so no trust prompt blocks startup.
            cmd.cwd(concat!(env!("CARGO_MANIFEST_DIR"), "/.."));
            let child = pair.slave.spawn_command(cmd).unwrap();
            drop(pair.slave);
            let mut reader = pair.master.try_clone_reader().unwrap();
            std::thread::spawn(move || {
                let mut buf = [0u8; 4096];
                while reader.read(&mut buf).is_ok_and(|n| n > 0) {}
            });
            let home = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).unwrap();
            let claude = std::path::PathBuf::from(home).join(".claude");
            RealClaude {
                pid: child.process_id().unwrap(),
                sessions: claude.join("sessions"),
                projects: claude.join("projects"),
                child,
                writer: pair.master.take_writer().unwrap(),
                _master: pair.master,
            }
        }

        /// The session file of this process, or of a child of it (a Windows `.cmd` shim), as `agent_status` reads it.
        fn info(&self) -> Option<AgentInfo> {
            read_session(&self.sessions, self.pid)
                .or_else(|| crate::platform::descendants(self.pid).into_iter().find_map(|c| read_session(&self.sessions, c)))
        }

        fn wait_for(&self, what: &str, secs: u64, want: impl Fn(&AgentInfo) -> bool) -> AgentInfo {
            for _ in 0..secs * 5 {
                if let Some(info) = self.info().filter(&want) {
                    return info;
                }
                std::thread::sleep(std::time::Duration::from_millis(200));
            }
            panic!("no {what} within {secs} s; last seen {:?}", self.info());
        }

        /// What `submitPrompt` writes: a bracketed paste, then Enter in its own write after 200 ms.
        fn submit(&mut self, text: &str) {
            use std::io::Write;
            write!(self.writer, "\x1b[200~{text}\x1b[201~").unwrap();
            self.writer.flush().unwrap();
            std::thread::sleep(std::time::Duration::from_millis(200));
            self.writer.write_all(b"\r").unwrap();
            self.writer.flush().unwrap();
        }
    }

    impl Drop for RealClaude {
        fn drop(&mut self) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }

    /// The PTY child's pid has a session file. Run: `cargo test real_claude -- --ignored --test-threads=1`
    #[test]
    #[ignore = "starts the real claude CLI"]
    fn real_claude_pid_matches_session_file() {
        let claude = RealClaude::start();
        let info = claude.wait_for("session file", 30, |_| true);
        println!("pid {}: status={} sessionId={:?} name={:?}", claude.pid, info.status, info.session_id, info.name);
    }

    /// The contract the prompt queue relies on: `idle` before a prompt, `busy` while it runs, `idle` again after,
    /// a transcript only once the first message is in, and a second prompt sent at `idle` is taken.
    /// Costs two haiku turns. Run before each release and after each `claude` upgrade.
    #[test]
    #[ignore = "starts the real claude CLI and sends two short prompts to haiku"]
    fn real_claude_status_contract() {
        let mut claude = RealClaude::start();
        claude.wait_for("idle at start", 60, |i| i.status == "idle");
        let projects = claude.projects.clone();
        for (n, word) in ["PINEAPPLE", "MANGO"].into_iter().enumerate() {
            claude.submit(&format!("Reply with exactly the word {word}"));
            claude.wait_for("busy", 20, |i| i.status == "busy");
            let done = claude.wait_for("idle after the turn", 120, |i| i.status == "idle");
            let id = done.session_id.expect("a session id after the first turn");
            let transcript = find_transcript(&project_dirs(&projects), &id).unwrap_or_else(|| panic!("no transcript for {id} after turn {n}"));
            // The transcript can land a moment after the status flips.
            std::thread::sleep(std::time::Duration::from_secs(2));
            assert!(fs::read_to_string(transcript).unwrap().contains(word), "{word} missing from the transcript");
        }
    }

    /// What the sidebar's old-session menu relies on: a closed session is listed for its folder with a title and a
    /// fresh time, and `claude --resume <id>` there picks the conversation up. Costs two haiku turns.
    #[test]
    #[ignore = "starts the real claude CLI and sends two short prompts to haiku"]
    fn real_claude_past_session_is_listed_and_resumes() {
        let repo = fs::canonicalize(concat!(env!("CARGO_MANIFEST_DIR"), "/..")).unwrap();
        let cwd = repo.to_str().unwrap();
        let mut claude = RealClaude::start();
        claude.wait_for("idle at start", 60, |i| i.status == "idle");
        claude.submit("Remember the word KIWI. Reply with exactly OK");
        claude.wait_for("busy", 20, |i| i.status == "busy");
        let id = claude.wait_for("idle after the turn", 120, |i| i.status == "idle").session_id.expect("a session id");
        let projects = claude.projects.clone();
        drop(claude);
        std::thread::sleep(std::time::Duration::from_secs(2));

        let listed = past_sessions(&projects, cwd, &[], 20);
        let past = listed.iter().find(|s| s.session_id == id).unwrap_or_else(|| panic!("{id} not listed for {cwd}"));
        assert!(!past.title.is_empty());
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
        assert!(now - past.modified < 120_000, "modified time is not fresh");
        assert!(past_sessions(&projects, cwd, std::slice::from_ref(&id), 20).iter().all(|s| s.session_id != id), "an open session is left out");

        let mut resumed = RealClaude::start_with(&["--resume", &id]);
        resumed.wait_for("idle after resume", 60, |i| i.status == "idle");
        resumed.submit("Which word did I ask you to remember? Reply with only that word");
        resumed.wait_for("busy", 20, |i| i.status == "busy");
        let after = resumed.wait_for("idle after the turn", 120, |i| i.status == "idle").session_id.expect("a session id");
        std::thread::sleep(std::time::Duration::from_secs(2));
        let transcript = find_transcript(&project_dirs(&projects), &after).expect("transcript of the resumed session");
        let text = fs::read_to_string(transcript).unwrap();
        let answer = text.lines().filter(|l| l.contains(r#""type":"assistant""#)).filter_map(message_text).next_back().unwrap_or_default();
        println!("resumed {id} as {after}, answer {answer:?}");
        assert!(answer.contains("KIWI"), "the resumed session lost the conversation");
    }
}

static AWAKE: Mutex<Option<Awake>> = Mutex::new(None);

/// Keeps the machine awake while an agent works. Dropping the guard lets it sleep again.
#[tauri::command]
pub fn keep_awake(on: bool) {
    let mut awake = AWAKE.lock().unwrap();
    if !on {
        *awake = None;
    } else if awake.is_none() {
        *awake = Awake::start();
    }
}
