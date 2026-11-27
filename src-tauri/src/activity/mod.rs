//! What an agent tab runs besides its turn: subagents, background tasks and their labels, listening ports, `--bg`
//! sessions with no tab, and the digest of a session the session cards show.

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
    /// The Agent tool call that started it, so it can be placed under the prompt that asked for it.
    pub tool_use_id: Option<String>,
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
    pub workflows: Vec<WorkflowRun>,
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
    /// Claude Code's short id (`claude attach <id>`, `claude stop <id>`), known when `claude agents --json` answered.
    pub id: Option<String>,
    /// Unknown for some rows of `claude agents --json`, such as a `claude --bg --exec` job.
    pub pid: Option<u32>,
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
    tool_use_id: Option<String>,
}

/// A `sessions/<pid>.json` file, a roster worker, or a row of `claude agents --json`: they share these fields.
#[derive(Deserialize, Default, Clone)]
#[serde(default, rename_all = "camelCase")]
struct SessionFile {
    id: Option<String>,
    pid: Option<u32>,
    session_id: Option<String>,
    cwd: Option<String>,
    kind: Option<String>,
    name: Option<String>,
    status: Option<String>,
    /// `claude agents --json` only: working, blocked, done, failed or stopped.
    state: Option<String>,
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
                tool_use_id: m.tool_use_id,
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
            let dir = project.join(&id);
            Some((id.clone(), Activity { subagents: subagents(&dir), tasks, workflows: workflows::workflow_runs(&dir) }))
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

/// Ends a session that no tab runs: `claude stop <id>` when Claude Code gave its short id, else SIGTERM to its pid.
/// Only a pid that has a Claude session file is accepted.
#[tauri::command(async)]
pub fn background_session_stop(app: AppHandle, id: Option<String>, pid: Option<u32>) -> Result<(), String> {
    if let Some(id) = id.filter(|i| !i.is_empty() && i.chars().all(|c| c.is_ascii_alphanumeric())) {
        let (claude, set_dir) = active_claude_dir(&app)?;
        return crate::claude::claude_output(&["stop", &id], set_dir.then_some(claude.as_path()), std::time::Duration::from_secs(15))
            .map(|_| ())
            .ok_or_else(|| crate::lang::tr("Claude Code không dừng được phiên này.", "Claude Code could not stop this session."));
    }
    let pid = pid.ok_or_else(|| crate::lang::tr("Phiên không có id hay pid.", "The session has no id or pid."))?;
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

/// Non-interactive sessions from Claude Code's own files: `sessions/<pid>.json` and the supervisor's roster.
/// Not a stable interface, so only the fallback when `claude agents --json` does not answer.
fn session_files(claude: &Path) -> Vec<SessionFile> {
    let mut files: Vec<SessionFile> = fs::read_dir(claude.join("sessions"))
        .map(|d| d.flatten().filter(|e| is_session_file(&e.file_name().to_string_lossy())).map(|e| e.path()).collect::<Vec<_>>())
        .unwrap_or_default()
        .iter()
        .filter_map(|p| serde_json::from_str(&fs::read_to_string(p).ok()?).ok())
        .filter(|f: &SessionFile| f.kind.as_deref() != Some("interactive"))
        .collect();
    if let Some(roster) = fs::read_to_string(claude.join("daemon").join("roster.json")).ok().and_then(|t| serde_json::from_str::<Roster>(&t).ok()) {
        files.extend(roster.workers.into_values());
    }
    files
}

/// Non-interactive rows of `claude agents --json`, or None when the output is not that JSON (an older `claude`).
fn parse_agents_json(out: &str) -> Option<Vec<SessionFile>> {
    let rows: Vec<SessionFile> = serde_json::from_str(out.trim()).ok()?;
    Some(rows.into_iter().filter(|r| r.kind.as_deref() != Some("interactive")).collect())
}

/// Changes whenever Claude Code writes a session file or the supervisor's roster: newest modified time and file count.
fn session_stamp(claude: &Path) -> (u64, usize) {
    let mut files: Vec<PathBuf> = fs::read_dir(claude.join("sessions"))
        .map(|d| d.flatten().filter(|e| is_session_file(&e.file_name().to_string_lossy())).map(|e| e.path()).collect())
        .unwrap_or_default();
    files.push(claude.join("daemon").join("roster.json"));
    (files.iter().filter_map(|f| modified_ms(f)).max().unwrap_or(0), files.len())
}

type AgentsCache = HashMap<PathBuf, ((u64, usize), Option<Vec<SessionFile>>)>;
static AGENTS: std::sync::Mutex<Option<AgentsCache>> = std::sync::Mutex::new(None);

/// `claude agents --json` for one account, the supported way to read session state from outside Claude Code.
/// It costs about 0.2 s of CPU, so it runs again only when `session_stamp` changed. None means fall back to the files.
fn agents_json(claude: &Path, set_dir: bool) -> Option<Vec<SessionFile>> {
    let stamp = session_stamp(claude);
    if let Some((was, rows)) = AGENTS.lock().ok()?.get_or_insert_with(HashMap::new).get(claude)
        && *was == stamp
    {
        return rows.clone();
    }
    let out = crate::claude::claude_output(&["agents", "--json"], set_dir.then_some(claude), std::time::Duration::from_secs(10));
    let rows = out.and_then(|o| parse_agents_json(&o));
    AGENTS.lock().ok()?.get_or_insert_with(HashMap::new).insert(claude.to_path_buf(), (stamp, rows.clone()));
    rows
}

/// The config dir of the account claude tabs run with, and whether it needs CLAUDE_CONFIG_DIR (the system one does not).
pub(crate) fn active_claude_dir(app: &AppHandle) -> Result<(PathBuf, bool), String> {
    let config = crate::config::load_config(app.clone());
    let dirs = crate::accounts::claude_dirs(app)?;
    match crate::accounts::launch_config_dir(true, config.claude_accounts, config.claude_account.as_deref(), &dirs).ok().flatten() {
        Some(dir) => Ok((dir, true)),
        None => Ok((dirs[0].clone(), false)),
    }
}

/// Which non-interactive sessions are still live, and their status. A row of `claude agents --json` without a pid
/// counts while its state is working or blocked; any row with a pid counts while that process runs.
fn live_sessions(files: Vec<SessionFile>, alive: &HashSet<u32>) -> Vec<BackgroundSession> {
    let mut seen = HashSet::new();
    files
        .into_iter()
        .filter_map(|f| {
            let session_id = f.session_id?;
            let live = match f.pid {
                Some(pid) => alive.contains(&pid),
                None => matches!(f.state.as_deref(), Some("working" | "blocked")),
            };
            let status = f.status.or_else(|| match f.state.as_deref() {
                Some("blocked") => Some("waiting".into()),
                Some("working") => Some("busy".into()),
                _ => None,
            });
            (live && seen.insert(session_id.clone())).then_some(BackgroundSession { session_id, id: f.id, pid: f.pid, cwd: f.cwd.unwrap_or_default(), name: f.name, status })
        })
        .take(MAX_ITEMS)
        .collect()
}

/// Live Claude sessions that no terminal runs, of the account in use: `claude --bg` workers and other non-interactive kinds.
/// The frontend drops the ones it already shows as tabs.
#[tauri::command(async)]
pub fn background_sessions(app: AppHandle) -> Result<Vec<BackgroundSession>, String> {
    let alive: HashSet<u32> = run("ps", &["-Ao", "pid="]).lines().filter_map(|l| l.trim().parse().ok()).collect();
    let (claude, set_dir) = active_claude_dir(&app)?;
    let files = agents_json(&claude, set_dir).unwrap_or_else(|| session_files(&claude));
    Ok(live_sessions(files, &alive))
}

mod digest;
mod workflows;
#[cfg(test)]
mod tests;

pub use digest::*;
use workflows::WorkflowRun;
