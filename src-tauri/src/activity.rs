use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::agents::{find_transcript, modified_ms};
use crate::platform::descendants_of;
use crate::shell::run;

/// Lists stay short so a session with hundreds of old subagents or tasks costs the same as a new one.
const MAX_ITEMS: usize = 20;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Subagent {
    pub id: String,
    pub agent_type: String,
    pub description: String,
    /// Started with `run_in_background`, so the parent keeps working meanwhile.
    pub background: bool,
    pub finished: bool,
    pub last_activity: Option<u64>,
}

/// A background command (Bash `run_in_background` or Monitor) and the last lines it printed.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub running: bool,
    pub last_activity: Option<u64>,
    pub tail: String,
    /// The `description` Claude gave the command, or its first line; empty when the transcript has neither.
    pub description: String,
}

#[derive(Serialize, Debug, PartialEq, Default)]
pub struct Activity {
    pub subagents: Vec<Subagent>,
    pub tasks: Vec<Task>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct ListeningPort {
    pub port: u16,
    pub pid: u32,
    pub command: String,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundSession {
    pub session_id: String,
    pub pid: u32,
    pub cwd: String,
    pub name: Option<String>,
    pub status: Option<String>,
}

/// `<session>/subagents/agent-<id>.meta.json`. Claude Code's internal format, so every field optional.
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct SubagentMeta {
    agent_type: Option<String>,
    description: Option<String>,
    request_shape: Option<String>,
    finished: Option<bool>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct SessionFile {
    pid: Option<u32>,
    session_id: Option<String>,
    cwd: Option<String>,
    kind: Option<String>,
    name: Option<String>,
    status: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Roster {
    workers: HashMap<String, SessionFile>,
}

/// Up to `MAX_ITEMS` paths in `dir` ending in `suffix`, newest first.
fn newest(dir: &Path, suffix: &str) -> Vec<PathBuf> {
    let mut files: Vec<(u64, PathBuf)> = fs::read_dir(dir)
        .map(|d| d.flatten().map(|e| e.path()).collect::<Vec<_>>())
        .unwrap_or_default()
        .into_iter()
        .filter(|p| p.to_string_lossy().ends_with(suffix))
        .map(|p| (fs::symlink_metadata(&p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64), p))
        .collect();
    files.sort_by_key(|f| std::cmp::Reverse(f.0));
    files.into_iter().take(MAX_ITEMS).map(|(_, p)| p).collect()
}

/// The last `lines` lines of a file, reading at most its last 4 KB.
fn read_tail(path: &Path, lines: usize) -> String {
    let Ok(mut file) = fs::File::open(path) else { return String::new() };
    let len = file.metadata().map_or(0, |m| m.len());
    let _ = file.seek(SeekFrom::Start(len.saturating_sub(4096)));
    let mut buf = vec![];
    let _ = file.read_to_end(&mut buf);
    let text = String::from_utf8_lossy(&buf);
    let kept: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    kept[kept.len().saturating_sub(lines)..].join("\n")
}

/// A subagent without a "finished" flag and no write for this long is taken as done.
const QUIET_MS: u64 = 30 * 60_000;

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

fn subagents(session_dir: &Path) -> Vec<Subagent> {
    let dir = session_dir.join("subagents");
    newest(&dir, ".meta.json")
        .into_iter()
        .filter_map(|meta| {
            let id = meta.file_name()?.to_str()?.strip_suffix(".meta.json")?.strip_prefix("agent-")?.to_string();
            let m: SubagentMeta = serde_json::from_str(&fs::read_to_string(&meta).ok()?).ok()?;
            let last_activity = modified_ms(&dir.join(format!("agent-{id}.jsonl")));
            // A killed or crashed session never writes "finished". ponytail: no write for QUIET_MS counts as done,
            // so a subagent stuck in one very long command reads as done; read its process if that matters.
            let quiet = last_activity.or_else(|| modified_ms(&meta)).is_none_or(|t| now_ms().saturating_sub(t) > QUIET_MS);
            Some(Subagent {
                last_activity,
                id,
                agent_type: m.agent_type.unwrap_or_default(),
                description: m.description.unwrap_or_default(),
                background: m.request_shape.as_deref() == Some("background"),
                finished: m.finished.unwrap_or(quiet),
            })
        })
        .collect()
}

/// Background commands in `tasks_dir`. Subagents show up there too, as symlinks to their transcript;
/// `subagents` already covers them, so they are skipped. A command is running while some process
/// still has its output file open: the command's own stdout. `open` holds those file names.
fn tasks(tasks_dir: &Path, open: &HashSet<String>, transcript: &Path) -> Vec<Task> {
    let labels = task_labels(transcript);
    newest(tasks_dir, ".output")
        .into_iter()
        .filter(|p| fs::symlink_metadata(p).is_ok_and(|m| m.file_type().is_file()))
        .filter_map(|p| {
            let name = p.file_name()?.to_str()?.to_string();
            let id = name.strip_suffix(".output")?.to_string();
            Some(Task {
                description: labels.get(&id).cloned().unwrap_or_default(),
                id,
                running: open.contains(&name),
                last_activity: modified_ms(&p),
                tail: read_tail(&p, 3),
            })
        })
        .collect()
}

/// Labels read so far from one transcript: the byte offset reached, background tool calls by tool_use id,
/// and the label of each task id.
#[derive(Default)]
struct Labels {
    offset: u64,
    calls: HashMap<String, String>,
    tasks: HashMap<String, String>,
}

static LABELS: std::sync::Mutex<Option<HashMap<PathBuf, Labels>>> = std::sync::Mutex::new(None);

/// Task id to label for one transcript. Only the bytes appended since the last call are read, so a
/// 40 MB transcript costs one full read per app run. A background call's result carries
/// `toolUseResult.backgroundTaskId` (Bash) or `taskId` (Monitor) and points back to the call by tool_use id.
fn task_labels(transcript: &Path) -> HashMap<String, String> {
    let mut guard = LABELS.lock().unwrap_or_else(|e| e.into_inner());
    let entry = guard.get_or_insert_with(HashMap::new).entry(transcript.to_path_buf()).or_default();
    let Ok(mut file) = fs::File::open(transcript) else { return entry.tasks.clone() };
    if file.metadata().map_or(0, |m| m.len()) < entry.offset {
        *entry = Labels::default();
    }
    let _ = file.seek(SeekFrom::Start(entry.offset));
    let mut buf = vec![];
    let _ = file.read_to_end(&mut buf);
    // A line still being written is read again next time.
    let end = buf.iter().rposition(|&b| b == b'\n').map_or(0, |i| i + 1);
    entry.offset += end as u64;
    for line in String::from_utf8_lossy(&buf[..end]).lines() {
        let call = line.contains("\"run_in_background\":true") || line.contains("\"name\":\"Monitor\"");
        let result = line.contains("\"backgroundTaskId\"") || line.contains("\"taskId\"");
        if !call && !result {
            continue;
        }
        let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { continue };
        let content = v["message"]["content"].as_array().cloned().unwrap_or_default();
        for c in &content {
            if c["type"] == "tool_use" {
                let input = &c["input"];
                let label = input["description"].as_str().filter(|d| !d.trim().is_empty()).or_else(|| input["command"].as_str()?.lines().next());
                if let (Some(id), Some(label)) = (c["id"].as_str(), label) {
                    entry.calls.insert(id.to_string(), label.trim().to_string());
                }
            }
        }
        let r = &v["toolUseResult"];
        let Some(task) = r["backgroundTaskId"].as_str().or_else(|| r["taskId"].as_str()) else { continue };
        let label = content.iter().find_map(|c| entry.calls.get(c["tool_use_id"].as_str()?));
        if let Some(label) = label.cloned() {
            entry.tasks.insert(task.to_string(), label);
        }
    }
    entry.tasks.clone()
}

/// `(pid, parent pid, command)` from `ps -Ao pid=,ppid=,comm=`.
fn parse_ps(text: &str) -> Vec<(u32, u32, String)> {
    text.lines()
        .filter_map(|line| {
            let mut t = line.split_whitespace();
            let pid = t.next()?.parse().ok()?;
            let ppid = t.next()?.parse().ok()?;
            let comm = t.collect::<Vec<_>>().join(" ");
            let short = comm.rsplit('/').next().unwrap_or_default().to_string();
            Some((pid, ppid, short))
        })
        .collect()
}

/// `(pid, name)` pairs from `lsof -F pn` output, where a `p` line sets the pid for the `n` lines after it.
fn parse_lsof(text: &str) -> Vec<(u32, String)> {
    let mut pid = 0;
    text.lines()
        .filter_map(|line| match line.split_at_checked(1)? {
            ("p", p) => {
                pid = p.parse().unwrap_or(0);
                None
            }
            ("n", name) => Some((pid, name.to_string())),
            _ => None,
        })
        .collect()
}

/// Each root mapped to itself and every process below it.
fn trees(roots: &[u32], ps: &[(u32, u32, String)]) -> HashMap<u32, u32> {
    let pairs: Vec<(u32, u32)> = ps.iter().map(|r| (r.0, r.1)).collect();
    let mut owner = HashMap::new();
    for &root in roots {
        owner.insert(root, root);
        for pid in descendants_of(root, &pairs) {
            owner.entry(pid).or_insert(root);
        }
    }
    owner
}

/// `lsof` limited to the given pids. Scanning only these keeps it at ~20 ms instead of ~400 ms for all processes.
fn lsof_of(pids: impl Iterator<Item = u32>, extra: &[&str]) -> Vec<(u32, String)> {
    let list = pids.map(|p| p.to_string()).collect::<Vec<_>>().join(",");
    if list.is_empty() {
        return vec![];
    }
    let mut args = vec!["-nP", "-F", "pn"];
    args.extend_from_slice(extra);
    args.extend(["-p", &list]);
    parse_lsof(&run("lsof", &args))
}

/// `/tmp/claude-<uid>`, where Claude Code keeps each session's background task output.
fn tasks_root(home: &Path) -> Option<PathBuf> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Some(PathBuf::from(format!("/tmp/claude-{}", fs::metadata(home).ok()?.uid())))
    }
    #[cfg(not(unix))]
    {
        let _ = home;
        None
    }
}

/// Subagents and background commands per session. `sessions` maps a session id to the pid of its
/// `claude` process, whose children run the background commands. macOS and Linux only for commands.
#[tauri::command(async)]
pub fn session_activity(app: AppHandle, sessions: HashMap<String, u32>) -> Result<HashMap<String, Activity>, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let dirs = crate::accounts::all_project_dirs(&app)?;
    let root = tasks_root(&home);
    let open: HashSet<String> = if cfg!(windows) || sessions.is_empty() {
        HashSet::new()
    } else {
        let ps = parse_ps(&run("ps", &["-Ao", "pid=,ppid=,comm="]));
        let owned = trees(&sessions.values().copied().collect::<Vec<_>>(), &ps);
        lsof_of(owned.into_keys(), &[])
            .into_iter()
            .filter(|(_, n)| n.ends_with(".output"))
            .filter_map(|(_, n)| Some(Path::new(&n).file_name()?.to_str()?.to_string()))
            .collect()
    };
    Ok(sessions
        .into_keys()
        .filter_map(|id| {
            let transcript = find_transcript(&dirs, &id)?;
            let project = transcript.parent()?;
            let tasks = match &root {
                Some(r) => tasks(&r.join(project.file_name()?).join(&id).join("tasks"), &open, &transcript),
                None => vec![],
            };
            Some((id.clone(), Activity { subagents: subagents(&project.join(&id)), tasks }))
        })
        .collect())
}

/// Pids in `tab`'s process tree that hold `<task>.output` open: the shell of that background command. Never `tab` itself,
/// and never a process without that file open, so MCP servers and Claude Code keep running.
fn task_pids(tab: u32, task: &str, ps: &[(u32, u32, String)], open: &[(u32, String)]) -> Vec<u32> {
    let tree = trees(&[tab], ps);
    let file = format!("/{task}.output");
    let mut pids: Vec<u32> = open.iter().filter(|(pid, name)| *pid != tab && tree.contains_key(pid) && name.ends_with(&file)).map(|(pid, _)| *pid).collect();
    pids.sort_unstable();
    pids.dedup();
    pids
}

/// Stops one background command of the Claude session that tab pid `pid` runs: SIGTERM to its shell and everything
/// below it. Returns how many processes got the signal; 0 means the command had already ended. macOS and Linux only.
#[tauri::command(async)]
pub fn task_stop(pid: u32, task: String) -> Result<usize, String> {
    if cfg!(windows) {
        return Err(crate::lang::tr("Dừng lệnh nền chưa có trên Windows.", "Stopping background commands is not available on Windows yet."));
    }
    if task.is_empty() || !task.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(format!("invalid task id: {task}"));
    }
    let ps = parse_ps(&run("ps", &["-Ao", "pid=,ppid=,comm="]));
    let tree = trees(&[pid], &ps);
    let shells = task_pids(pid, &task, &ps, &lsof_of(tree.into_keys(), &[]));
    let pairs: Vec<(u32, u32)> = ps.iter().map(|r| (r.0, r.1)).collect();
    let mut targets: Vec<u32> = shells.iter().flat_map(|&s| std::iter::once(s).chain(descendants_of(s, &pairs))).collect();
    targets.sort_unstable();
    targets.dedup();
    targets.retain(|&p| p != pid);
    if !targets.is_empty() {
        let list: Vec<String> = targets.iter().map(u32::to_string).collect();
        std::process::Command::new("kill").arg("-TERM").args(&list).status().map_err(|e| e.to_string())?;
    }
    Ok(targets.len())
}

/// Ends a `claude --bg` session that no tab runs, with SIGTERM. Only a pid that has a Claude session file is accepted.
#[tauri::command(async)]
pub fn background_session_stop(app: AppHandle, pid: u32) -> Result<(), String> {
    if cfg!(windows) {
        return Err(crate::lang::tr("Chưa có trên Windows.", "Not available on Windows yet."));
    }
    let known = crate::accounts::claude_dirs(&app)?.iter().any(|d| d.join("sessions").join(format!("{pid}.json")).is_file());
    if !known {
        return Err(crate::lang::tr("Không phải một phiên Claude.", "Not a Claude session."));
    }
    std::process::Command::new("kill").args(["-TERM", &pid.to_string()]).status().map_err(|e| e.to_string())?;
    Ok(())
}

/// TCP ports listened on by each tab's process tree, keyed by the tab's root pid. macOS and Linux only.
#[tauri::command(async)]
pub fn listening_ports(pids: Vec<u32>) -> HashMap<u32, Vec<ListeningPort>> {
    if pids.is_empty() || cfg!(windows) {
        return HashMap::new();
    }
    let ps = parse_ps(&run("ps", &["-Ao", "pid=,ppid=,comm="]));
    let owner = trees(&pids, &ps);
    let comm: HashMap<u32, &str> = ps.iter().map(|r| (r.0, r.2.as_str())).collect();
    let mut out: HashMap<u32, Vec<ListeningPort>> = HashMap::new();
    for (pid, name) in lsof_of(owner.keys().copied(), &["-a", "-iTCP", "-sTCP:LISTEN"]) {
        let Some(port) = name.rsplit(':').next().and_then(|p| p.parse().ok()) else { continue };
        let Some(&root) = owner.get(&pid) else { continue };
        let ports = out.entry(root).or_default();
        // IPv4 and IPv6 listeners of one server report the same port twice.
        if !ports.iter().any(|p| p.port == port && p.pid == pid) {
            ports.push(ListeningPort { port, pid, command: comm.get(&pid).unwrap_or(&"").to_string() });
        }
    }
    out
}

/// A non-interactive session file name is `<pid>.json`; `<pid>.<hash>.key` files sit beside them.
fn is_session_file(name: &str) -> bool {
    name.strip_suffix(".json").is_some_and(|pid| !pid.is_empty() && pid.chars().all(|c| c.is_ascii_digit()))
}

/// Live Claude sessions that no terminal runs: `claude --bg` workers and other non-interactive kinds.
/// The frontend drops the ones it already shows as tabs.
#[tauri::command(async)]
pub fn background_sessions(app: AppHandle) -> Result<Vec<BackgroundSession>, String> {
    let alive: HashSet<u32> = run("ps", &["-Ao", "pid="]).lines().filter_map(|l| l.trim().parse().ok()).collect();
    let mut files: Vec<SessionFile> = vec![];
    for claude in crate::accounts::claude_dirs(&app)? {
        files.extend(
            fs::read_dir(claude.join("sessions"))
                .map(|d| d.flatten().filter(|e| is_session_file(&e.file_name().to_string_lossy())).map(|e| e.path()).collect::<Vec<_>>())
                .unwrap_or_default()
                .iter()
                .filter_map(|p| serde_json::from_str(&fs::read_to_string(p).ok()?).ok())
                .filter(|f: &SessionFile| f.kind.as_deref() != Some("interactive")),
        );
        if let Some(roster) = fs::read_to_string(claude.join("daemon").join("roster.json")).ok().and_then(|t| serde_json::from_str::<Roster>(&t).ok()) {
            files.extend(roster.workers.into_values());
        }
    }
    let mut seen = HashSet::new();
    Ok(files
        .into_iter()
        .filter_map(|f| {
            let (pid, session_id) = (f.pid?, f.session_id?);
            (alive.contains(&pid) && seen.insert(session_id.clone())).then_some(BackgroundSession { session_id, pid, cwd: f.cwd.unwrap_or_default(), name: f.name, status: f.status })
        })
        .take(MAX_ITEMS)
        .collect())
}

/// What the Office card shows about a session: model, context used, and the last turns of the conversation.
#[derive(Serialize, Debug, PartialEq, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SessionDigest {
    pub model: Option<String>,
    /// `effortLevel` from ~/.claude/settings.json. ponytail: global, so a session that changed its effort shows the default.
    pub effort: Option<String>,
    /// Input plus cache tokens of the last reply: what the model saw, so how full the context is.
    pub context_used: Option<u64>,
    pub started: Option<u64>,
    pub last_activity: Option<u64>,
    pub messages: Vec<DigestMessage>,
    /// The executions (GDD v0.3 §5.1): one per prompt the user sent, newest last, from the transcript's tail.
    pub runs: Vec<Run>,
}

/// One execution: a prompt and the agent's work until the next prompt. Read from the transcript, never stored, so
/// it always agrees with the runtime (GDD v0.3 §17.2). `id` is the prompt line's uuid; a resend is a new run.
#[derive(Serialize, Debug, PartialEq, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub id: String,
    pub prompt: String,
    /// ISO 8601 times of the prompt and of the last reply in the run.
    pub started: String,
    pub last: String,
    pub output_tokens: u64,
    /// Input tokens including cache reads and writes: what the model read over the run.
    pub input_tokens: u64,
    pub tools: u64,
    /// The last reply counted, so a reply split over several lines counts once.
    #[serde(skip)]
    last_reply: Option<String>,
}

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct DigestMessage {
    /// "user", "agent" or "tool".
    pub role: &'static str,
    pub text: String,
}

/// Turns kept per digest, and bytes read from the end of the transcript to find them.
const DIGEST_TURNS: usize = 40;
/// Executions kept per digest: the card lists the latest.
const DIGEST_RUNS: usize = 12;
const DIGEST_BYTES: u64 = 512 << 10;

/// A tool call as one short line, like the terminal shows it: `Bash(npm test)`.
fn tool_line(block: &serde_json::Value) -> String {
    let name = block["name"].as_str().unwrap_or("tool");
    let input = &block["input"];
    let arg = ["description", "command", "file_path", "pattern", "url", "prompt"].iter().find_map(|k| input[k].as_str()).unwrap_or("");
    let arg: String = arg.lines().next().unwrap_or("").chars().take(80).collect();
    if arg.is_empty() { name.to_string() } else { format!("{name}({arg})") }
}

/// Parses transcript lines into a digest. Lines that do not parse are skipped.
fn digest(lines: &str) -> SessionDigest {
    let mut d = SessionDigest::default();
    for line in lines.lines() {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { continue };
        let kind = v["type"].as_str().unwrap_or("");
        if kind != "user" && kind != "assistant" {
            continue;
        }
        let msg = &v["message"];
        // Claude Code writes the effort of each turn on its lines (`perTurnEffort`, older builds `effort`).
        if let Some(e) = v["perTurnEffort"].as_str().or_else(|| v["effort"].as_str()) {
            d.effort = Some(e.to_string());
        }
        if kind == "assistant" {
            if let Some(m) = msg["model"].as_str() {
                d.model = Some(m.to_string());
            }
            let u = &msg["usage"];
            if u.is_object() {
                let n = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].iter().filter_map(|k| u[k].as_u64()).sum::<u64>();
                d.context_used = Some(n);
            }
        }
        // a run starts at a prompt (text the user typed, not a tool result) and gathers the replies after it
        let prompt = match &msg["content"] {
            serde_json::Value::String(t) if kind == "user" => Some(t.clone()),
            serde_json::Value::Array(b) if kind == "user" && !b.iter().any(|x| x["type"] == "tool_result") => {
                Some(b.iter().filter_map(|x| x["text"].as_str()).collect::<Vec<_>>().join(" "))
            }
            _ => None,
        };
        let at = v["timestamp"].as_str().unwrap_or("").to_string();
        if let Some(p) = prompt.filter(|p| !p.trim().is_empty() && !p.starts_with('<')) {
            d.runs.push(Run { id: v["uuid"].as_str().unwrap_or("").to_string(), prompt: p.chars().take(160).collect(), started: at.clone(), last: at.clone(), ..Run::default() });
        } else if kind == "assistant" {
            if let Some(r) = d.runs.last_mut() {
                let u = &msg["usage"];
                // Claude Code writes one line per content block of a reply, each with the reply's usage: count a reply once
                let mid = msg["id"].as_str().unwrap_or("");
                if r.last_reply.as_deref() != Some(mid) {
                    r.last_reply = Some(mid.to_string());
                    r.output_tokens += u["output_tokens"].as_u64().unwrap_or(0);
                    r.input_tokens += ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].iter().filter_map(|k| u[k].as_u64()).sum::<u64>();
                }
                r.tools += msg["content"].as_array().map_or(0, |b| b.iter().filter(|x| x["type"] == "tool_use").count() as u64);
                if !at.is_empty() {
                    r.last = at;
                }
            }
        }
        match &msg["content"] {
            serde_json::Value::String(t) if kind == "user" => d.messages.push(DigestMessage { role: "user", text: t.clone() }),
            serde_json::Value::Array(blocks) => {
                for b in blocks {
                    match b["type"].as_str() {
                        Some("text") => d.messages.push(DigestMessage { role: if kind == "user" { "user" } else { "agent" }, text: b["text"].as_str().unwrap_or("").to_string() }),
                        Some("tool_use") => d.messages.push(DigestMessage { role: "tool", text: tool_line(b) }),
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }
    d.messages.retain(|m| !m.text.trim().is_empty() && !m.text.starts_with('<'));
    let skip = d.messages.len().saturating_sub(DIGEST_TURNS);
    d.messages.drain(..skip);
    // replies before the first prompt read belong to a run whose prompt fell before the tail: they are left out
    let skip = d.runs.len().saturating_sub(DIGEST_RUNS);
    d.runs.drain(..skip);
    d
}

/// Digest of a session's transcript, read from its last 512 KB. None when the transcript is missing.
/// The effort in a settings.json: the model's own entry first, then the top-level `effortLevel`.
fn setting_effort(settings: &serde_json::Value, model: Option<&str>) -> Option<String> {
    let per_model = model.and_then(|m| settings["modelSettings"][m.trim_end_matches("[1m]")]["effortLevel"].as_str());
    per_model.or_else(|| settings["effortLevel"].as_str()).map(String::from)
}

/// The last digest of each transcript, with the size and modified time it was read at. The app asks every 10 s for each
/// session on screen; an unchanged transcript is not read again.
type Digests = HashMap<PathBuf, (u64, Option<u128>, SessionDigest)>;
static DIGESTS: std::sync::Mutex<Option<Digests>> = std::sync::Mutex::new(None);

/// The digest of the transcript at `path`, read again only when its size or modified time changed.
fn transcript_digest(path: &Path) -> Result<(SessionDigest, fs::Metadata), String> {
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    let stamp = (meta.len(), meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_nanos()));
    if let Some((_, _, d)) = DIGESTS.lock().unwrap().get_or_insert_with(HashMap::new).get(path).filter(|(len, at, _)| (*len, *at) == stamp) {
        return Ok((d.clone(), meta));
    }
    file.seek(SeekFrom::Start(meta.len().saturating_sub(DIGEST_BYTES))).map_err(|e| e.to_string())?;
    let mut buf = vec![];
    file.read_to_end(&mut buf).map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&buf);
    // The read may start mid-line; the first line is then cut, so it is dropped.
    let text = if meta.len() > DIGEST_BYTES { text.split_once('\n').map_or("", |x| x.1) } else { &text };
    let d = digest(text);
    DIGESTS.lock().unwrap().get_or_insert_with(HashMap::new).insert(path.to_path_buf(), (stamp.0, stamp.1, d.clone()));
    Ok((d, meta))
}

#[tauri::command(async)]
pub fn session_digest(app: AppHandle, session_id: String) -> Result<Option<SessionDigest>, String> {
    let Some(path) = find_transcript(&crate::accounts::all_project_dirs(&app)?, &session_id) else { return Ok(None) };
    let (mut d, meta) = transcript_digest(&path)?;
    // `<config dir>/projects/<project>/<id>.jsonl`: the effort setting is in that account's settings.json.
    let claude = path.ancestors().nth(3).unwrap_or(Path::new(""));
    // Without a per-turn value, the account's setting: per model (`modelSettings.<model>.effortLevel`), then the global one.
    if d.effort.is_none() {
        d.effort = fs::read_to_string(claude.join("settings.json")).ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()).and_then(|v| setting_effort(&v, d.model.as_deref()));
    }
    let ms = |t: std::io::Result<std::time::SystemTime>| t.ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64);
    d.started = ms(meta.created());
    d.last_activity = ms(meta.modified());
    Ok(Some(d))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn transcript_digest_reads_again_only_when_the_file_changes() {
        let dir = std::env::temp_dir().join(format!("iketerm-digest-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("s.jsonl");
        let turn = |text: &str| format!("{{\"type\":\"user\",\"message\":{{\"role\":\"user\",\"content\":\"{text}\"}}}}\n");
        fs::write(&file, turn("first")).unwrap();
        assert_eq!(transcript_digest(&file).unwrap().0.messages.len(), 1);
        // the cache answers while the file is unchanged: drop the cached digest's turns and ask again
        DIGESTS.lock().unwrap().as_mut().unwrap().get_mut(&file).unwrap().2.messages.clear();
        assert!(transcript_digest(&file).unwrap().0.messages.is_empty());
        // a new turn changes the size: the file is read again
        fs::OpenOptions::new().append(true).open(&file).unwrap().write_all(turn("second").as_bytes()).unwrap();
        assert_eq!(transcript_digest(&file).unwrap().0.messages.len(), 2);
        fs::remove_dir_all(&dir).unwrap();
    }

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("iketerm-activity-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn digest_splits_the_transcript_into_runs_one_per_prompt() {
        let lines = [
            r#"{"type":"user","uuid":"u1","timestamp":"2026-11-21T10:00:00Z","message":{"role":"user","content":"fix the build"}}"#,
            r#"{"type":"assistant","timestamp":"2026-11-21T10:00:05Z","message":{"id":"m1","usage":{"input_tokens":10,"cache_read_input_tokens":90,"output_tokens":5},"content":[{"type":"text","text":"ok"}]}}"#,
            r#"{"type":"assistant","timestamp":"2026-11-21T10:00:06Z","message":{"id":"m1","usage":{"input_tokens":10,"cache_read_input_tokens":90,"output_tokens":5},"content":[{"type":"tool_use","name":"Bash","input":{"command":"npm test"}}]}}"#,
            r#"{"type":"user","uuid":"t1","timestamp":"2026-11-21T10:00:07Z","message":{"role":"user","content":[{"type":"tool_result","content":"ok"}]}}"#,
            r#"{"type":"assistant","timestamp":"2026-11-21T10:00:09Z","message":{"id":"m2","usage":{"input_tokens":1,"output_tokens":7},"content":[{"type":"text","text":"done"}]}}"#,
            r#"{"type":"user","uuid":"u2","timestamp":"2026-11-21T10:05:00Z","message":{"role":"user","content":[{"type":"text","text":"now the docs"}]}}"#,
        ]
        .join("\n");
        let runs = digest(&lines).runs;
        assert_eq!(runs.len(), 2, "a tool result is not a new run");
        assert_eq!((runs[0].id.as_str(), runs[0].prompt.as_str()), ("u1", "fix the build"));
        assert_eq!(runs[0].output_tokens, 12, "a reply split over two lines counts once");
        assert_eq!(runs[0].input_tokens, 101);
        assert_eq!(runs[0].tools, 1);
        assert_eq!((runs[0].started.as_str(), runs[0].last.as_str()), ("2026-11-21T10:00:00Z", "2026-11-21T10:00:09Z"));
        assert_eq!((runs[1].prompt.as_str(), runs[1].output_tokens), ("now the docs", 0));
    }

    #[test]
    fn lsof_names_belong_to_the_pid_before_them() {
        let text = "p10\nf1\nn/tmp/a.output\np20\nn*:5173\nn[::1]:5173\n";
        assert_eq!(parse_lsof(text), [(10, "/tmp/a.output".into()), (20, "*:5173".into()), (20, "[::1]:5173".into())]);
    }

    #[test]
    fn ps_rows_keep_the_short_command() {
        assert_eq!(parse_ps("  1   0 /sbin/launchd\n 42  1 node\nbad\n"), [(1, 0, "launchd".into()), (42, 1, "node".into())]);
    }

    #[test]
    fn a_task_is_only_the_processes_holding_its_output_file() {
        let ps = parse_ps("10 1 zsh\n11 10 claude\n12 11 zsh\n13 12 node\n14 11 mcp-server\n30 1 zsh\n");
        let open = vec![(12, "/tmp/claude-501/p/s/tasks/b1.output".to_string()), (14, "/tmp/x/b2.output".into()), (30, "/tmp/y/b1.output".into()), (11, "/tmp/z/b1.output".into())];
        assert_eq!(task_pids(11, "b1", &ps, &open), vec![12], "not the MCP server, not another tab, not claude itself");
        assert!(task_pids(11, "b9", &ps, &open).is_empty());
    }

    #[test]
    #[cfg(unix)]
    fn task_stop_ends_the_command_and_leaves_its_parent() {
        let dir = temp("taskstop");
        let out = dir.join("t1.output");
        // The parent stands in for claude; its child holds t1.output open like a background Bash command.
        let mut parent = std::process::Command::new("/bin/sh").arg("-c").arg(format!("(exec 3>'{}'; sleep 30) & sleep 30", out.display())).spawn().unwrap();
        let ok = (0..50).any(|_| {
            std::thread::sleep(std::time::Duration::from_millis(100));
            out.exists() && !task_pids(parent.id(), "t1", &parse_ps(&run("ps", &["-Ao", "pid=,ppid=,comm="])), &lsof_of(trees(&[parent.id()], &parse_ps(&run("ps", &["-Ao", "pid=,ppid=,comm="]))).into_keys(), &[])).is_empty()
        });
        assert!(ok, "the child never opened its output file");
        assert!(task_stop(parent.id(), "t1".into()).unwrap() >= 1);
        std::thread::sleep(std::time::Duration::from_millis(300));
        assert!(parent.try_wait().unwrap().is_none(), "the parent keeps running");
        assert_eq!(task_stop(parent.id(), "t1".into()).unwrap(), 0, "nothing left to stop");
        parent.kill().unwrap();
        let _ = parent.wait();
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn trees_map_children_to_their_root() {
        let ps = parse_ps("10 1 zsh\n11 10 claude\n12 11 node\n20 1 zsh\n");
        let owner = trees(&[10, 20], &ps);
        assert_eq!((owner[&12], owner[&20]), (10, 20));
        assert!(!owner.contains_key(&1));
    }

    #[test]
    fn subagents_read_meta_and_skip_bad_files() {
        let dir = temp("sub");
        let sub = dir.join("subagents");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("agent-a1.meta.json"), r#"{"agentType":"Explore","description":"Map","requestShape":"background","finished":true,"new":1}"#).unwrap();
        fs::write(sub.join("agent-a2.meta.json"), "not json").unwrap();
        let got = subagents(&dir);
        assert_eq!(got.len(), 1);
        assert_eq!((got[0].id.as_str(), got[0].agent_type.as_str(), got[0].background, got[0].finished), ("a1", "Explore", true, true));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn subagent_without_finished_flag_counts_as_done_once_quiet() {
        let dir = temp("sub-quiet");
        let sub = dir.join("subagents");
        fs::create_dir_all(&sub).unwrap();
        // A crashed or killed session leaves no "finished" flag. Fresh: running. Untouched for an hour: done.
        fs::write(sub.join("agent-new.meta.json"), r#"{"agentType":"Explore"}"#).unwrap();
        fs::write(sub.join("agent-new.jsonl"), "{}\n").unwrap();
        fs::write(sub.join("agent-old.meta.json"), r#"{"agentType":"Explore"}"#).unwrap();
        let hour_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
        for name in ["agent-old.meta.json", "agent-old.jsonl"] {
            let path = sub.join(name);
            if name.ends_with(".jsonl") {
                fs::write(&path, "{}\n").unwrap();
            }
            fs::File::options().write(true).open(&path).unwrap().set_modified(hour_ago).unwrap();
        }
        let got: HashMap<String, bool> = subagents(&dir).into_iter().map(|s| (s.id, s.finished)).collect();
        assert_eq!(got, HashMap::from([("new".to_string(), false), ("old".to_string(), true)]));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn tasks_skip_subagent_links_and_mark_open_files_running() {
        let dir = temp("tasks");
        fs::write(dir.join("b1.output"), "one\n\ntwo\nthree\nfour\n").unwrap();
        fs::write(dir.join("b2.output"), "").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(dir.join("b1.output"), dir.join("a9.output")).unwrap();
        let mut got = tasks(&dir, &HashSet::from(["b1.output".to_string()]), &dir.join("none.jsonl"));
        got.sort_by(|a, b| a.id.cmp(&b.id));
        assert_eq!(got.iter().map(|t| (t.id.as_str(), t.running)).collect::<Vec<_>>(), [("b1", true), ("b2", false)]);
        assert_eq!(got[0].tail, "two\nthree\nfour");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn task_labels_read_appended_lines_only() {
        let dir = temp("labels");
        let path = dir.join("s.jsonl");
        let call = |id: &str, input: &str| format!(r#"{{"type":"assistant","message":{{"content":[{{"type":"tool_use","id":"{id}","name":"Bash","input":{input}}}]}}}}"#);
        let result = |id: &str, task: &str| format!(r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"{id}"}}]}},"toolUseResult":{{"backgroundTaskId":"{task}"}}}}"#);
        let first = [call("t1", r#"{"command":"npm run dev","description":"Start the dev app","run_in_background":true}"#), result("t1", "b1")].join("\n");
        fs::write(&path, first + "\n").unwrap();
        assert_eq!(task_labels(&path), HashMap::from([("b1".to_string(), "Start the dev app".to_string())]));
        let more = [call("t2", r#"{"command":"cargo test\nmore","run_in_background":true}"#), result("t2", "b2")].join("\n");
        fs::OpenOptions::new().append(true).open(&path).unwrap().write_all((more + "\n").as_bytes()).unwrap();
        assert_eq!(task_labels(&path)["b2"], "cargo test");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn digest_keeps_turns_tools_model_and_context() {
        let lines = [
            r#"{"type":"user","message":{"role":"user","content":"Fix the tests"}}"#,
            r#"{"type":"assistant","message":{"model":"claude-opus-5-5","usage":{"input_tokens":2,"cache_creation_input_tokens":100,"cache_read_input_tokens":900,"output_tokens":5},"content":[{"type":"thinking","thinking":"x"},{"type":"tool_use","name":"Bash","input":{"command":"npm test\nmore"}}]}}"#,
            r#"{"type":"user","message":{"content":[{"type":"tool_result","content":"ok"}]}}"#,
            "not json",
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Done."}]}}"#,
            r#"{"type":"user","message":{"content":"<command-name>/clear</command-name>"}}"#,
        ]
        .join("
");
        let d = digest(&lines);
        assert_eq!(d.model.as_deref(), Some("claude-opus-5-5"));
        assert_eq!(d.effort, None, "no per-turn effort in these lines");
        let e = digest(r#"{"type":"assistant","effort":"low","perTurnEffort":"high","message":{"content":[]}}"#);
        assert_eq!(e.effort.as_deref(), Some("high"));
        let s = serde_json::json!({"effortLevel": "low", "modelSettings": {"claude-opus-5-5": {"effortLevel": "medium"}}});
        assert_eq!(setting_effort(&s, Some("claude-opus-5-5[1m]")).as_deref(), Some("medium"));
        assert_eq!(setting_effort(&s, Some("claude-haiku-5-5")).as_deref(), Some("low"));
        assert_eq!(d.context_used, Some(1002));
        let got: Vec<(&str, &str)> = d.messages.iter().map(|m| (m.role, m.text.as_str())).collect();
        assert_eq!(got, [("user", "Fix the tests"), ("tool", "Bash(npm test)"), ("agent", "Done.")]);
    }

    #[test]
    fn session_files_are_pid_json_only() {
        assert!(is_session_file("49990.json"));
        assert!(!is_session_file("49990.abc.key"));
        assert!(!is_session_file("x.json"));
        assert!(!is_session_file(".json"));
    }
}
