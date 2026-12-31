//! The core of the ikeTerm Host (P0, docs/p0-host-spec.md; Linear IKE-89): the sessions, their output buffers and their states.
//!
//! No socket yet: callers use `Host` directly and clients are channels. The transport (W4, W5) and the event log (W3) plug in
//! through `Observer`.
pub mod agentwatch;
pub mod audit;
pub mod autostart;
pub mod backlog;
pub mod botread;
pub mod ceiling;
pub mod client;
/// The fence, the proxy and the runner of a check (V4-2, IKE-412); `tasks/check_runs.rs` calls them.
mod command_fence;
mod command_filter;
mod command_proxy;
mod command_run;
pub mod desktops;
pub mod detach;
/// The exact values a run's record is filtered with (V3-6, 4F.9 D4).
pub mod known;
pub(crate) mod owner_only;
pub mod lifecycle;
pub mod server;
pub mod stop_cli;
pub mod eventlog;
pub mod evals;
pub mod monitor_parse;
pub mod grant;
pub mod graph;
pub mod plan;
pub mod run_nodes;
pub mod proxy;
pub mod roles;
pub mod redact;
pub mod remote;
pub mod workflow;
pub mod steprun;
pub mod subtasks;
pub mod replay;
pub mod runtime;
pub use lifecycle::run_cli;
pub mod repoid;
pub mod ring;
pub mod store;
pub mod tasks;
pub mod transport;
mod session;
pub mod time;
pub mod transcript;

use crate::host_proto::*;
use serde_json::Value;
use session::Session;
use std::collections::HashMap;
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Hears the lifecycle of every session: `session.spawned`, `session.running`, `session.stop_requested`, `session.stop_failed`,
/// `session.exited`, `client.attached`, `client.detached`. The event log is one; tests are another.
pub trait Observer: Send + Sync {
    fn lifecycle(&self, session: &str, kind: &str, data: Value);
}

pub struct NoObserver;

impl Observer for NoObserver {
    fn lifecycle(&self, _: &str, _: &str, _: Value) {}
}

/// Output kept per session, in bytes.
pub const RING_BYTES: usize = 4 * 1024 * 1024;

pub struct Host {
    sessions: Mutex<HashMap<String, Arc<Session>>>,
    observer: Arc<dyn Observer>,
    ring_cap: usize,
    stopping: std::sync::atomic::AtomicBool,
    /// Runs of a runtime that are going (Phase 2). They are not sessions, but a host with one is not idle and has something to lose.
    runs: std::sync::atomic::AtomicUsize,
    /// Ended works whose checks are being asked for (V4 12.1), and whether a check waits: a host with either is not idle. A stop does
    /// not wait for them.
    asking: std::sync::atomic::AtomicUsize,
    checks_waiting: std::sync::atomic::AtomicBool,
    /// The runs that wait to try a step again (`tasks/engine/retries.rs`).
    retry_clocks: std::sync::atomic::AtomicUsize,
}

/// See `Host::asking`.
pub struct Asking(Arc<Host>);

impl Drop for Asking {
    fn drop(&mut self) {
        self.0.asking.fetch_sub(1, std::sync::atomic::Ordering::Relaxed);
    }
}

fn error(code: ErrorCode, message: impl Into<String>) -> ErrorBody {
    ErrorBody { code, message: message.into(), host_proto: None }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':'))
}

/// Whether this host runs checks: all but a Linux that can never fence one, being under WSL or on a processor with no filter. `hello`
/// names `checks.run` by it, and the host queues and starts checks by it.
pub(in crate::host) fn runs_checks() -> bool {
    command_fence::never().is_none()
}

impl Host {
    pub fn new(observer: Arc<dyn Observer>, ring_cap: usize) -> Host {
        Host { sessions: Mutex::new(HashMap::new()), observer, ring_cap, stopping: std::sync::atomic::AtomicBool::new(false), runs: std::sync::atomic::AtomicUsize::new(0), asking: Default::default(), checks_waiting: Default::default(), retry_clocks: Default::default() }
    }

    fn get(&self, id: &str) -> Result<Arc<Session>, ErrorBody> {
        self.sessions.lock().unwrap().get(id).cloned().ok_or_else(|| error(ErrorCode::NotFound, format!("no session {id}")))
    }

    /// Starts a session. One that is still running under the same id is `exists`; one that has ended is replaced.
    pub fn spawn(&self, a: &Spawn) -> Result<SpawnOk, ErrorBody> {
        if self.stopping.load(std::sync::atomic::Ordering::Relaxed) {
            return Err(error(ErrorCode::HostStopping, "the host is stopping"));
        }
        if !valid_id(&a.session) || a.cols == 0 || a.rows == 0 {
            return Err(error(ErrorCode::InvalidArgs, "a session id of letters, digits and - _ . : (1 to 128), and a size above zero"));
        }
        let mut table = self.sessions.lock().unwrap();
        if table.get(&a.session).is_some_and(|s| s.observed() != Observed::Exited) {
            return Err(error(ErrorCode::Exists, format!("session {} is running", a.session)));
        }
        let session = Session::launch(a, self.ring_cap, self.observer.clone())?;
        let pid = session.info().pid;
        table.insert(a.session.clone(), session);
        Ok(SpawnOk { pid })
    }

    pub fn write(&self, session: &str, data: &str) -> Result<(), ErrorBody> {
        self.get(session)?.write(data)
    }

    pub fn resize(&self, session: &str, cols: u16, rows: u16) -> Result<(), ErrorBody> {
        if cols == 0 || rows == 0 {
            return Err(error(ErrorCode::InvalidArgs, "a size above zero"));
        }
        self.get(session)?.resize(cols, rows)
    }

    pub fn kill(&self, session: &str) -> Result<(), ErrorBody> {
        self.get(session)?.kill();
        Ok(())
    }

    /// `client` names the connection; it is how `detach` finds the one to remove.
    pub fn attach(&self, session: &str, client: u64, since_seq: u64, answers_queries: bool, tx: Sender<Event>) -> Result<AttachOk, ErrorBody> {
        self.attach_behind(session, client, since_seq, answers_queries, tx, None)
    }

    /// `attach` of a client with `window`: what is sent to it is counted in `behind`, and brakes the program while too much waits there.
    pub fn attach_behind(&self, session: &str, client: u64, since_seq: u64, answers_queries: bool, tx: Sender<Event>, behind: Option<session::Behind>) -> Result<AttachOk, ErrorBody> {
        let ok = self.get(session)?.attach(client, since_seq, answers_queries, tx, behind);
        self.observer.lifecycle(session, "client.attached", serde_json::json!({ "client": client, "sinceSeq": since_seq, "fromSeq": ok.from_seq, "truncated": ok.truncated }));
        Ok(ok)
    }

    pub fn detach(&self, session: &str, client: u64) -> Result<(), ErrorBody> {
        self.get(session)?.detach(client);
        self.observer.lifecycle(session, "client.detached", serde_json::json!({ "client": client }));
        Ok(())
    }

    pub fn list(&self) -> Vec<SessionInfo> {
        let mut all: Vec<SessionInfo> = self.sessions.lock().unwrap().values().map(|s| s.info()).collect();
        all.sort_by(|a, b| a.started_at.cmp(&b.started_at).then(a.session.cmp(&b.session)));
        all
    }

    /// From now on `spawn` is refused: the host is going down.
    pub fn set_stopping(&self) {
        self.stopping.store(true, std::sync::atomic::Ordering::Relaxed);
    }

    pub fn is_stopping(&self) -> bool {
        self.stopping.load(std::sync::atomic::Ordering::Relaxed)
    }

    /// True when a session of this id exists and has not exited.
    pub fn is_running(&self, session: &str) -> bool {
        self.sessions.lock().unwrap().get(session).is_some_and(|s| s.observed() != Observed::Exited)
    }

    /// True when some session is still running, or a run of a runtime is going.
    pub fn any_running(&self) -> bool {
        // a waiting check or retry holds an idle host, never one that is stopping: it starts none, and the row stays for the next one
        let waiting = (self.checks_waiting.load(std::sync::atomic::Ordering::Relaxed) || self.retry_clocks.load(std::sync::atomic::Ordering::Relaxed) > 0) && !self.is_stopping();
        self.runs_going() > 0 || self.asking.load(std::sync::atomic::Ordering::Relaxed) > 0 || waiting || self.sessions.lock().unwrap().values().any(|s| s.observed() != Observed::Exited)
    }

    pub fn run_started(&self) {
        self.runs.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    }

    pub fn run_ended(&self) {
        let _ = self.runs.try_update(std::sync::atomic::Ordering::Relaxed, std::sync::atomic::Ordering::Relaxed, |n| n.checked_sub(1));
    }

    /// Counts an ended work whose checks are being asked for, until the answer is dropped.
    pub fn asking(self: &Arc<Self>) -> Asking {
        self.asking.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        Asking(self.clone())
    }

    /// The clock of a run's retries started, or ended.
    pub(crate) fn retry_clock(&self, started: bool) {
        if started {
            self.retry_clocks.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        } else {
            self.retry_clocks.fetch_sub(1, std::sync::atomic::Ordering::Relaxed);
        }
    }

    pub fn set_checks_waiting(&self, any: bool) {
        self.checks_waiting.store(any, std::sync::atomic::Ordering::Relaxed);
    }

    pub fn runs_going(&self) -> usize {
        self.runs.load(std::sync::atomic::Ordering::Relaxed)
    }

    /// Asks every running session to stop and waits for them, up to `timeout`. True when none is left running.
    pub fn stop_all(&self, timeout: Duration) -> bool {
        let all: Vec<Arc<Session>> = self.sessions.lock().unwrap().values().cloned().collect();
        for s in &all {
            s.kill();
        }
        let end = Instant::now() + timeout;
        all.iter().all(|s| s.wait_exited(end.saturating_duration_since(Instant::now())))
    }
}

#[cfg(test)]
mod terminal_end_tests;
#[cfg(test)]
mod tests;
