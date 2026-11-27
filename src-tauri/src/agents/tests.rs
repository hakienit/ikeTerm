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
    // a first prompt sent with an image is a list of blocks: its text still names the session
    write("image", r#"{"type":"user","message":{"content":[{"type":"image"},{"type":"text","text":"why is this red?"}]}}"#);
    let got: Vec<(String, String)> = past_sessions(&dir, "/w/app.x/t1", &["open".into()], 10).into_iter().map(|s| (s.session_id, s.title)).collect();
    assert_eq!(got, [("image".into(), "why is this red?".into()), ("named".into(), "my name".into()), ("old".into(), "fix the login".into())]);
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
