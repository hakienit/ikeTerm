//! Running the host: one per data folder, started by a lock, listening, and ending by itself when it has nothing left to do.
//! Docs/p0-host-spec.md section 9; Linear IKE-91.
use super::agentwatch::{spawn_watch, AgentWatcher};
use super::eventlog::EventLog;
use super::server::Server;
use super::store::Store;
use super::tasks::{Hooks, Tasks};
use super::time::now_iso;
use super::{transport, Host, RING_BYTES};
use crate::host_proto::auth::{host_info_path, is_uuid, new_token, new_uuid, write_host_info, HostInfo};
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

/// The host's stable id (V0-3): a UUID and a newline, kept in the data folder because `host.json` is deleted at every start and stop. It is
/// random and derived from nothing: an identifier, no credential. The fence lists both names (`sandbox.rs`).
pub const UID_FILE: &str = "host.uid";
/// Where the id is written before it is renamed into place.
pub const UID_TMP: &str = "host.uid.tmp";

/// What `host.uid` holds.
enum Found {
    Missing,
    /// There, but not an id: empty, cut, too large, a link, a pipe, a folder.
    Damaged,
    Id(String),
}

/// Reads the file without following a link and without waiting on a pipe. Only a file that opens and holds no id is `Damaged`: any other
/// failure to read it (permission denied, a sharing violation, a transient IO error) is an error, so a good id is never replaced.
fn read_host_uid(path: &Path) -> std::io::Result<Found> {
    use std::io::Read;
    let meta = match std::fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Found::Missing),
        Err(e) => return Err(e),
    };
    if !meta.is_file() {
        return Ok(Found::Damaged);
    }
    let mut o = std::fs::OpenOptions::new();
    o.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW);
    }
    let f = o.open(path)?;
    let m = f.metadata()?;
    if !m.is_file() || m.len() > 64 {
        return Ok(Found::Damaged);
    }
    let mut buf = Vec::new();
    f.take(64).read_to_end(&mut buf)?;
    Ok(match String::from_utf8(buf) {
        Ok(t) if is_uuid(t.trim()) => Found::Id(t.trim().to_string()),
        _ => Found::Damaged,
    })
}

/// The id a host already made in `dir`, read and never made (V1-7: the stop with no host names the audit's host with it). `None`: there is none,
/// or the file is not an id.
pub(crate) fn host_uid_of(dir: &Path) -> Option<String> {
    match read_host_uid(&dir.join(UID_FILE)) {
        Ok(Found::Id(id)) => Some(id),
        _ => None,
    }
}

/// The host id of `dir`, and whether it was made again over a file that was there but not an id. A missing file (a first start, or a
/// deleted folder) makes an id and is not "renewed". A file that cannot be read fails the start and is not replaced. The id is written
/// through a temporary file made new (`create_new`), so a link planted at either name is never written through and a crash leaves the
/// file whole or absent.
fn load_host_uid(dir: &Path) -> std::io::Result<(String, bool)> {
    let renewed = match read_host_uid(&dir.join(UID_FILE))? {
        Found::Id(id) => return Ok((id, false)),
        Found::Missing => false,
        Found::Damaged => true,
    };
    let id = new_uuid().map_err(std::io::Error::other)?;
    write_host_uid(dir, &id)?;
    Ok((id, renewed))
}

/// ponytail: on Windows the file takes the access rights of the data folder (in the user's profile), as `host.json` does; no `0600` there.
fn write_host_uid(dir: &Path, id: &str) -> std::io::Result<()> {
    use std::io::Write;
    let tmp = dir.join(UID_TMP);
    let _ = std::fs::remove_file(&tmp);
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    let mut f = o.open(&tmp)?;
    f.write_all(format!("{id}\n").as_bytes())?;
    f.sync_all()?;
    drop(f);
    crate::host_proto::auth::rename_over(&tmp, &dir.join(UID_FILE))
}

/// The lock on `host.lock`, the proof that one process acts for a folder. Dropping it releases it by name: a program that another
/// thread is starting has the file open too until it runs, and a lock that is only closed stays taken for that long.
pub(super) struct HostLock(std::fs::File);

impl HostLock {
    /// `WouldBlock`: another holds it.
    pub(super) fn take(dir: &Path) -> Result<HostLock, std::fs::TryLockError> {
        let file = super::owner_only::open(std::fs::OpenOptions::new().create(true).truncate(false).write(true), &dir.join("host.lock")).map_err(std::fs::TryLockError::Error)?;
        file.try_lock()?;
        Ok(HostLock(file))
    }
}

impl Drop for HostLock {
    fn drop(&mut self) {
        let _ = self.0.unlock();
    }
}

/// Tests: a second handle on the `host.lock` that the code under test has open, which is what a program that is being started has
/// until it runs.
#[cfg(all(test, unix))]
pub(super) fn second_handle(dir: &Path) -> std::fs::File {
    use std::os::{fd::FromRawFd, unix::fs::MetadataExt};
    let lock = std::fs::metadata(dir.join("host.lock")).unwrap();
    (3..65_536)
        // SAFETY: looked at and copied, never closed here
        .map(|fd| std::mem::ManuallyDrop::new(unsafe { std::fs::File::from_raw_fd(fd) }))
        .find(|f| f.metadata().is_ok_and(|m| (m.dev(), m.ino()) == (lock.dev(), lock.ino())))
        .expect("the lock file is open")
        .try_clone()
        .unwrap()
}

/// A host that is running in this process.
pub struct HostRuntime {
    server: Arc<Server>,
    main: std::thread::JoinHandle<()>,
    #[cfg(test)]
    tasks: std::sync::Weak<Tasks>,
}

impl HostRuntime {
    /// Tests: the Task machinery of this host, to hold a record's writer in it.
    #[cfg(test)]
    pub(crate) fn tasks(&self) -> Option<Arc<Tasks>> {
        self.tasks.upgrade()
    }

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
    super::owner_only::dir(&dir);
    let _ = std::fs::create_dir_all(dir.join("runs"));
    super::owner_only::dir(&dir.join("runs"));
    // The lock is the proof that no other host is alive here; what an earlier one left behind is stale.
    let lock = match HostLock::take(&dir) {
        Ok(lock) => lock,
        Err(std::fs::TryLockError::WouldBlock) => return Err(StartError::AlreadyRunning),
        Err(std::fs::TryLockError::Error(e)) => return Err(e.into()),
    };
    let _ = std::fs::remove_file(host_info_path(&dir));
    let pid = std::process::id();
    // before the first log line, and without the database: the id is a file of its own
    let (host_uid, renewed) = load_host_uid(&dir)?;
    let log = EventLog::open_for(&dir.join("events"), pid, &host_uid)?;
    if renewed {
        // what the file held is never copied into the event
        let _ = log.append(None, "host.uid_renewed", json!({}));
    }
    let hooks = Hooks::new(log.clone());
    let host = Arc::new(Host::new(hooks.clone(), opts.ring_cap));
    let listener = transport::listen(&dir)?;
    let token = new_token().map_err(StartError::Io)?;
    write_host_info(&dir, &HostInfo { proto: PROTO, pid, token: token.clone(), started_at: now_iso(), version: opts.version.clone(), host_uid: Some(host_uid) })?;
    // The database may not open (a newer host made it, the file is damaged): the host then runs terminals without Tasks.
    let tasks = match Store::open(&dir) {
        Ok(store) => {
            let tasks = Tasks::with_registry(store, log.clone(), host.clone(), super::runtime::Registry::standard(super::runtime::RegistryOptions { state_dir: Some(dir.join("runs")), sessions: Some(host.clone()), data_dir: Some(dir.clone()) }));
            hooks.attach(&tasks);
            // before anything can start a run: the token is one of the values a record is filtered with (V3-6)
            tasks.records_token(&token);
            // No session survived the last host: the Executions it left open are lost.
            tasks.reconcile();
            tasks.api_reconcile();
            // V1-7: a fence that came on while the host was down (a file edited, a program installed) voids before any rule can start
            tasks.fence_look("start");
            // V3-4: the starts that wait for a place: the last host's runs are settled and the fence is read, so they may have their turn
            tasks.places_load();
            // IKE-276: tokens of a `secrets.json` move into the key store (macOS); no file and no request, no call to the store
            if let Some(counts) = crate::keychain::start(&dir) {
                let _ = log.append(None, "host.secrets_moved", json!({ "counts": counts }));
            }
            tasks.monitors_start();
            // V4-2: after the runs are settled and the fence is read
            tasks.checks_start();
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
    // V1-7: whether this host starts stopped (a stop that survived the restart)
    let stopped = tasks.as_ref().is_ok_and(|t| t.automatic_stopped());
    #[cfg(test)]
    let made = tasks.as_ref().map(Arc::downgrade).unwrap_or_default();
    let rewrites = tasks.as_ref().ok().cloned();
    let server = Server::new(host.clone(), log.clone(), tasks, token, opts.version.clone(), dir.clone());
    // Sessions the last host died with are closed in the log before this one says it started.
    let reconciled = log.reconcile();
    let _ = log.append(None, "host.started", json!({ "pid": pid, "version": opts.version, "reconciled": reconciled.len(), "stopped": stopped }));
    let stop_watch = Arc::new(AtomicBool::new(false));
    let watch = spawn_watch(host.clone(), log.clone(), AgentWatcher::new(opts.claude_dirs.clone(), opts.project_dirs.clone()), Duration::from_secs(3), stop_watch.clone());
    let s = server.clone();
    let main = std::thread::spawn(move || {
        let _lock = lock; // held until the host ends
        // here, not earlier: nothing of the start waits for the store while it is rewritten
        if let Some(t) = rewrites {
            t.rewrite_follow();
        }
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
    Ok(HostRuntime {
        server,
        main,
        #[cfg(test)]
        tasks: made,
    })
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
        if server.connected.load(Ordering::Relaxed) > 0 || server.host.any_running() {
            idle_since = None;
        } else if idle_since.get_or_insert_with(Instant::now).elapsed() >= opts.idle {
            // asked last: it reads the store, and a store that is busy must not keep the first client waiting
            if !server.phone_running() {
                return end(server, "idle", false);
            }
            idle_since = None;
        }
    }
}

fn end(server: &Arc<Server>, reason: &str, kill: bool) {
    server.host.set_stopping();
    let _ = server.log.append(None, "host.stopping", json!({ "reason": reason }));
    server.broadcast(Event::Host { state: HostState::Stopping });
    // The runs of runtimes first (they are cancelled through their adapters and say how they ended) and the writers of their records, then
    // the terminals. An end that is no kill has no run going, but a writer may still have the last one's end (V3-6).
    server.cancel_runs();
    if kill {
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
    // before anything makes a text: the language its Desktop last said (reconcile stores one at the start)
    crate::lang::load(&dir);
    crate::git::guard::start(dir.clone());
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

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ikh-uid-{name}-{}", std::process::id() % 100000));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn on_disk(d: &Path) -> String {
        std::fs::read_to_string(d.join(UID_FILE)).unwrap()
    }

    /// AC11, AC15, AC16: a missing file makes an id and is not "renewed"; a good file is read back as it is; a file that is there and is not
    /// an id (empty, cut, text, upper case, too large) is replaced, and says so. Whatever the file held is not in the new id.
    #[test]
    fn the_host_id_is_made_once_kept_and_made_again_over_a_file_that_is_not_an_id() {
        let d = folder("load");
        let (first, renewed) = load_host_uid(&d).unwrap();
        assert!(is_uuid(&first) && !renewed, "a first start: made, not renewed");
        assert_eq!(on_disk(&d), format!("{first}\n"));
        assert!(!d.join(UID_TMP).exists());
        assert_eq!(load_host_uid(&d).unwrap(), (first.clone(), false), "the same id at the next start");
        std::fs::write(d.join(UID_FILE), format!("  {first}\r\n")).unwrap();
        assert_eq!(load_host_uid(&d).unwrap(), (first.clone(), false), "white space around it is not part of it");
        for bad in ["", "\n", "0123abcd-", "SECRET-CANARY not an id", &first.to_uppercase(), &first[..20], &"a".repeat(5000)] {
            std::fs::write(d.join(UID_FILE), bad).unwrap();
            let (id, renewed) = load_host_uid(&d).unwrap();
            assert!(renewed && is_uuid(&id) && id != first, "{bad:.20?}");
            assert_eq!(on_disk(&d), format!("{id}\n"), "the file is whole and holds the new id");
        }
        // the folder deleted (the e2e reset): a new id, and no event to say so
        std::fs::remove_dir_all(&d).unwrap();
        std::fs::create_dir_all(&d).unwrap();
        let (again, renewed) = load_host_uid(&d).unwrap();
        assert!(!renewed && again != first);
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// Security: a link planted at the id's name or at its temporary name is never written through, and a pipe never holds the start.
    #[cfg(unix)]
    #[test]
    fn a_link_or_a_pipe_at_the_name_of_the_host_id_is_replaced_and_never_followed() {
        let d = folder("link");
        let target = d.join("victim");
        std::fs::write(&target, "keep me").unwrap();
        std::os::unix::fs::symlink(&target, d.join(UID_FILE)).unwrap();
        std::os::unix::fs::symlink(&target, d.join(UID_TMP)).unwrap();
        let (id, renewed) = load_host_uid(&d).unwrap();
        assert!(renewed && is_uuid(&id));
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "keep me", "nothing was written through either link");
        assert!(!std::fs::symlink_metadata(d.join(UID_FILE)).unwrap().file_type().is_symlink(), "the link itself was replaced");
        assert_eq!(on_disk(&d), format!("{id}\n"));
        // a link to a file that holds an id is not read either
        std::fs::remove_file(d.join(UID_FILE)).unwrap();
        std::fs::write(&target, format!("{id}\n")).unwrap();
        std::os::unix::fs::symlink(&target, d.join(UID_FILE)).unwrap();
        let (other, renewed) = load_host_uid(&d).unwrap();
        assert!(renewed && other != id);
        // a pipe: the start does not wait for a writer
        std::fs::remove_file(d.join(UID_FILE)).unwrap();
        assert!(std::process::Command::new("mkfifo").arg(d.join(UID_FILE)).status().unwrap().success());
        let (piped, renewed) = load_host_uid(&d).unwrap();
        assert!(renewed && is_uuid(&piped));
        // the file is mine alone
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(d.join(UID_FILE)).unwrap().permissions().mode() & 0o777, 0o600);
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// The error case: a folder where the file should be cannot be replaced by a file, so the start fails with an error and does not panic.
    #[cfg(unix)]
    #[test]
    fn a_folder_in_the_place_of_the_host_id_file_is_an_error_not_a_panic() {
        let d = folder("dir");
        std::fs::create_dir(d.join(UID_FILE)).unwrap();
        assert!(load_host_uid(&d).is_err());
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// A file that cannot be read is an error and the good id stays: it is not a damaged file.
    #[cfg(unix)]
    #[test]
    fn a_host_id_file_that_cannot_be_read_fails_the_start_and_keeps_its_id() {
        use std::os::unix::fs::PermissionsExt;
        // SAFETY: `geteuid` takes no argument and cannot fail.
        if unsafe { libc::geteuid() } == 0 {
            return; // root reads a mode 000 file
        }
        let d = folder("noread");
        let (id, _) = load_host_uid(&d).unwrap();
        let f = d.join(UID_FILE);
        std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o000)).unwrap();
        let r = load_host_uid(&d);
        std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o600)).unwrap();
        assert!(r.is_err(), "no new id over a file that was not read");
        assert_eq!(on_disk(&d), format!("{id}\n"), "the good id is still there");
        assert!(!d.join(UID_TMP).exists());
        assert_eq!(load_host_uid(&d).unwrap(), (id, false));
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn an_ended_host_leaves_the_lock_free_while_its_file_is_still_open_elsewhere() {
        let d = folder("released");
        let first = start(HostOptions::new(&d)).unwrap();
        let held = second_handle(&d);
        first.stop();
        first.wait();
        let next = start(HostOptions::new(&d));
        assert!(next.is_ok(), "the next host starts");
        if let Ok(next) = next {
            next.stop();
            next.wait();
        }
        drop(held);
        let _ = std::fs::remove_dir_all(&d);
    }
}
