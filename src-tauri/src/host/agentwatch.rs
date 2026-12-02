//! Writes `agent.status` events: what Claude Code says each session is doing (`idle`, `busy`, `waiting`), once per change.
//! Reads the same `~/.claude/sessions/<pid>.json` files the Desktop does (`agents::status_in`).
use super::eventlog::EventLog;
use super::Host;
use crate::host_proto::{Observed, SessionInfo};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

pub struct AgentWatcher {
    claude_dirs: Vec<PathBuf>,
    project_dirs: Vec<PathBuf>,
    /// The last `(status, waitingFor)` written for each session.
    last: HashMap<String, (String, Option<String>)>,
}

impl AgentWatcher {
    pub fn new(claude_dirs: Vec<PathBuf>, project_dirs: Vec<PathBuf>) -> AgentWatcher {
        AgentWatcher { claude_dirs, project_dirs, last: HashMap::new() }
    }

    /// The `agent.status` events (session, data) for sessions whose status is new or changed since the last tick. A session that is no
    /// longer running, or has no Claude Code status file, is forgotten, so its next appearance is written again.
    pub fn tick(&mut self, sessions: &[SessionInfo]) -> Vec<(String, Value)> {
        let running: Vec<&SessionInfo> = sessions.iter().filter(|s| s.observed == Observed::Running && s.pid.is_some()).collect();
        let status = crate::agents::status_in(&self.claude_dirs, &self.project_dirs, running.iter().filter_map(|s| s.pid).collect());
        let mut out = Vec::new();
        let mut seen = Vec::new();
        for s in running {
            let Some(info) = status.get(&s.pid.unwrap_or(0)) else { continue };
            seen.push(s.session.clone());
            let now = (info.status.clone(), info.waiting_for.clone());
            if self.last.get(&s.session) != Some(&now) {
                out.push((s.session.clone(), json!({ "status": now.0, "waitingFor": now.1, "claudeSessionId": info.session_id })));
                self.last.insert(s.session.clone(), now);
            }
        }
        self.last.retain(|k, _| seen.contains(k));
        out
    }
}

/// Ticks every `every` until `stop`, writing what changed to `log`.
pub fn spawn_watch(host: Arc<Host>, log: Arc<EventLog>, mut watcher: AgentWatcher, every: Duration, stop: Arc<AtomicBool>) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        while !stop.load(Ordering::Relaxed) {
            for (session, data) in watcher.tick(&host.list()) {
                let _ = log.append(Some(&session), "agent.status", data);
            }
            // in short steps, so `stop` is heard at once
            let mut waited = Duration::ZERO;
            while waited < every && !stop.load(Ordering::Relaxed) {
                std::thread::sleep(Duration::from_millis(50));
                waited += Duration::from_millis(50);
            }
        }
    })
}
