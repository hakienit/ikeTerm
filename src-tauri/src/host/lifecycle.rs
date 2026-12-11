//! Running the host: one per data folder, started by a lock, listening, and ending by itself when it has nothing left to do.
//! Docs/p0-host-spec.md section 9; Linear IKE-91.
use super::agentwatch::{spawn_watch, AgentWatcher};
use super::eventlog::EventLog;
use super::server::Server;
use super::store::Store;
use super::tasks::{Hooks, Tasks};
use super::time::now_iso;
use super::{transport, Host, RING_BYTES};
use crate::host_proto::auth::{host_info_path, new_token, write_host_info, HostInfo};
use crate::host_proto::*;
use interprocess::local_socket::traits::{Listener as _, Stream as _};
use serde_json::json;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub struct HostOptions {
    pub dir: PathBuf,
    /// How long with no session running and no client connected before the host ends by itself.
    pub idle: Duration,
    pub claude_dirs: Vec<PathBuf>,
    pub project_dirs: Vec<PathBuf>,
    pub ring_cap: usize,
    pub version: String,
    /// Open the local HTTP API (Phase 7): the host of this machine only.
    pub api: bool,
}

impl HostOptions {
    pub fn new(dir: &Path) -> HostOptions {
        HostOptions { dir: dir.to_path_buf(), idle: Duration::from_secs(10 * 60), claude_dirs: vec![], project_dirs: vec![], ring_cap: RING_BYTES, version: env!("CARGO_PKG_VERSION").into(), api: false }
    }
}

#[derive(Debug)]
pub enum StartError {
    /// Another host holds this folder's lock.
    AlreadyRunning,
    Io(String),
}

impl From<std::io::Error> for StartError {
    fn from(e: std::io::Error) -> Self {
        StartError::Io(e.to_string())
    }
}

/// A host that is running in this process.
pub struct HostRuntime {
    server: Arc<Server>,
    main: std::thread::JoinHandle<()>,
}

impl HostRuntime {
    /// How many Task watchers the host lists (tests).
    pub fn task_watchers(&self) -> usize {
        self.server.task_watchers()
    }

    /// Asks the host to stop every session and end, as the `shutdown` command in `kill` mode does.
    pub fn stop(&self) {
        *self.server.shutdown.lock().unwrap() = Some(ShutdownMode::Kill);
    }

    /// Returns when the host has ended.
    pub fn wait(self) {
        let _ = self.main.join();
    }
}

/// Starts a host in this process: takes the folder's lock, listens, writes `host.json`, and runs until it ends.
pub fn start(opts: HostOptions) -> Result<HostRuntime, StartError> {
    let dir = opts.dir.clone();
    std::fs::create_dir_all(&dir)?;
    // The lock is the proof that no other host is alive here; what an earlier one left behind is stale.
    let lock = std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(dir.join("host.lock"))?;
    match lock.try_lock() {
        Ok(()) => {}
        Err(std::fs::TryLockError::WouldBlock) => return Err(StartError::AlreadyRunning),
        Err(std::fs::TryLockError::Error(e)) => return Err(e.into()),
    }
    let _ = std::fs::remove_file(host_info_path(&dir));
    let pid = std::process::id();
    let log = EventLog::open(&dir.join("events"), pid)?;
    let hooks = Hooks::new(log.clone());
    let host = Arc::new(Host::new(hooks.clone(), opts.ring_cap));
    let listener = transport::listen(&dir)?;
    let token = new_token().map_err(StartError::Io)?;
    write_host_info(&dir, &HostInfo { proto: PROTO, pid, token: token.clone(), started_at: now_iso(), version: opts.version.clone() })?;
    // The database may not open (a newer host made it, the file is damaged): the host then runs terminals without Tasks.
    let tasks = match Store::open(&dir) {
        Ok(store) => {
            let tasks = Tasks::with_registry(store, log.clone(), host.clone(), super::runtime::Registry::standard(super::runtime::RegistryOptions { state_dir: Some(dir.join("runs")), sessions: Some(host.clone()), data_dir: Some(dir.clone()) }));
            hooks.attach(&tasks);
            // No session survived the last host: the Executions it left open are lost.
            tasks.reconcile();
            tasks.api_reconcile();
            // IKE-276: tokens of a `secrets.json` move into the key store (macOS); no file and no request, no call to the store
            if let Some(counts) = crate::keychain::start(&dir) {
                let _ = log.append(None, "host.secrets_moved", json!({ "counts": counts }));
            }
            tasks.monitors_start();
            if opts.api {
                tasks.api_enable();
                tasks.phone_enable_host();
                tasks.phone_web_enable_host();
            }
            Ok(tasks)
        }
        Err(e) => {
            let _ = log.append(None, "host.db_failed", json!({ "message": e }));
            Err(e)
        }
    };
    let server = Server::new(host.clone(), log.clone(), tasks, token, opts.version.clone(), dir.clone());
    // Sessions the last host died with are closed in the log before this one says it started.
    let reconciled = log.reconcile();
    let _ = log.append(None, "host.started", json!({ "pid": pid, "version": opts.version, "reconciled": reconciled.len() }));
    let stop_watch = Arc::new(AtomicBool::new(false));
    let watch = spawn_watch(host.clone(), log.clone(), AgentWatcher::new(opts.claude_dirs.clone(), opts.project_dirs.clone()), Duration::from_secs(3), stop_watch.clone());
    let s = server.clone();
    let main = std::thread::spawn(move || {
        let _lock = lock; // held until the host ends
        run(&opts, &s, &listener);
        // ending: tell, stop the watch, close the log, remove what a client would use to find this host
        let _ = s.log.append(None, "host.stopped", json!({}));
        s.api_stop();
        s.log.close();
        stop_watch.store(true, Ordering::Relaxed);
        let _ = watch.join();
        let _ = std::fs::remove_file(host_info_path(&opts.dir));
        drop(listener);
    });
    Ok(HostRuntime { server, main })
}

/// Accepts connections and decides when to end: on a `shutdown` command, or after `opts.idle` with nothing to do.
fn run(opts: &HostOptions, server: &Arc<Server>, listener: &transport::Listener) {
    let mut idle_since: Option<Instant> = None;
    let mut last_check = Instant::now();
    loop {
        match listener.accept() {
            Ok(stream) => {
                // A socket accepted from a non-blocking listener can come out non-blocking too (BSD and macOS do that).
                let _ = stream.set_nonblocking(false);
                let s = server.clone();
                std::thread::spawn(move || s.serve(stream));
                continue;
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(20)),
            Err(_) => std::thread::sleep(Duration::from_millis(200)),
        }
        if last_check.elapsed() < Duration::from_millis(200) {
            continue;
        }
        last_check = Instant::now();
        let requested = *server.shutdown.lock().unwrap();
        match requested {
            Some(ShutdownMode::Kill) => return end(server, "shutdown", true),
            // Graceful: no new sessions; end once the last one has.
            Some(ShutdownMode::Graceful) => {
                server.host.set_stopping();
                if !server.host.any_running() {
                    return end(server, "shutdown", false);
                }
            }
            None => {}
        }
        let busy = server.connected.load(Ordering::Relaxed) > 0 || server.host.any_running() || server.phone_running();
        if busy {
            idle_since = None;
        } else if idle_since.get_or_insert_with(Instant::now).elapsed() >= opts.idle {
            return end(server, "idle", false);
        }
    }
}

fn end(server: &Arc<Server>, reason: &str, kill: bool) {
    server.host.set_stopping();
    let _ = server.log.append(None, "host.stopping", json!({ "reason": reason }));
    server.broadcast(Event::Host { state: HostState::Stopping });
    if kill {
        // The runs of runtimes first (they are cancelled through their adapters and say how they ended), then the terminals.
        server.cancel_runs();
        server.host.stop_all(Duration::from_secs(10));
    }
    // give a client the moment it needs to read the last answer and event
    std::thread::sleep(Duration::from_millis(150));
}

/// `iketerm --host --data-dir <dir> [--resident]`: runs the host in this process until it ends. The exit code is 0, or 3 when another host
/// already runs in that folder (a second start is not an error for whoever started it), or 1.
pub fn run_cli(args: &[String], api: bool) -> i32 {
    let Some(dir) = args.iter().position(|a| a == "--data-dir").and_then(|i| args.get(i + 1)).map(PathBuf::from) else {
        eprintln!("host: --data-dir <folder> is required");
        return 2;
    };
    let mut opts = HostOptions::new(&dir);
    opts.api = api;
    // Started at login (see `autostart`): stays for good, not only while there is something to run.
    if args.iter().any(|a| a == "--resident") {
        opts.idle = Duration::MAX;
    }
    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from) {
        opts.claude_dirs = crate::accounts::config_dirs(&home, &dir.join("claude-profiles"));
        opts.project_dirs = crate::accounts::projects_of(&opts.claude_dirs).iter().flat_map(|p| crate::agents::project_dirs(p)).collect();
    }
    match start(opts) {
        Ok(runtime) => {
            runtime.wait();
            0
        }
        Err(StartError::AlreadyRunning) => 3,
        Err(StartError::Io(e)) => {
            eprintln!("host: cannot start: {e}");
            1
        }
    }
}
