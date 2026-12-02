//! The Desktop's side of the ikeTerm Host (P0, docs/p0-host-spec.md; Linear IKE-92). When terminals run through the host, `pty_spawn`,
//! `pty_write`, `pty_resize` and `pty_kill` are answered by it, and what it pushes comes back to the page as the same `pty-data:<id>`
//! and `pty-exit:<id>` events the page already listens to. Without a host they are the in-app PTYs of `pty.rs`, as before.
use crate::host::client::{ensure_host, HostClient};
use crate::host_proto::*;
use crate::pty::Launch;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

/// Where the page's events go. The app is one; tests are another.
pub trait Emit: Send + Sync {
    fn emit(&self, event: &str, payload: Value);
}

impl Emit for AppHandle {
    fn emit(&self, event: &str, payload: Value) {
        let _ = Emitter::emit(self, event, payload);
    }
}

/// A connection to a running host, and what the page needs of it. Independent of Tauri, so tests drive it directly.
pub struct LinkCore {
    client: HostClient,
    emit: Arc<dyn Emit>,
    /// Where each session's output has reached for this app, to attach again from there (W6).
    seq: Mutex<HashMap<String, u64>>,
    lost: AtomicBool,
    /// The page has a terminal (xterm.js) that answers the questions programs ask. False only where nothing does, in tests.
    answers_queries: bool,
}

fn failed(e: crate::host::client::ClientError) -> String {
    use crate::host::client::ClientError::*;
    match e {
        NoHost(m) | Io(m) => m,
        // A host of an older version still runs (it holds sessions): it is left alone, and ends by itself 10 minutes after its last one.
        Rejected(ErrorBody { code: ErrorCode::ProtoMismatch, host_proto, .. }) => crate::lang::tr(
            format!("host của bản ikeTerm cũ (giao thức {}) vẫn chạy; dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới", host_proto.map_or("?".into(), |p| p.to_string())),
            format!("a host from an older ikeTerm (protocol {}) is still running; stop its terminals and open ikeTerm again to use the new host", host_proto.map_or("?".into(), |p| p.to_string())),
        ),
        Rejected(b) | Failed(b) => b.message,
    }
}

impl LinkCore {
    /// Takes the connection and starts reading what the host pushes.
    pub fn start(client: HostClient, emit: Arc<dyn Emit>, answers_queries: bool) -> Arc<LinkCore> {
        let core = Arc::new(LinkCore { client, emit, seq: Mutex::new(HashMap::new()), lost: AtomicBool::new(false), answers_queries });
        let c = core.clone();
        std::thread::spawn(move || c.pump());
        core
    }

    fn pump(self: Arc<Self>) {
        loop {
            match self.client.recv_event(Duration::from_millis(500)) {
                Ok(Event::Output { session, end, text, .. }) => {
                    self.seq.lock().unwrap().insert(session.clone(), end);
                    self.emit.emit(&format!("pty-data:{session}"), Value::String(text));
                }
                Ok(Event::Exit { session, .. }) => self.emit.emit(&format!("pty-exit:{session}"), Value::Null),
                Ok(Event::State { session, desired, observed }) => self.emit.emit(&format!("pty-state:{session}"), json!({ "desired": desired, "observed": observed })),
                Ok(Event::Host { .. }) => self.emit.emit("host-stopping", Value::Null),
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                    self.lost.store(true, Ordering::Relaxed);
                    let sessions: Vec<String> = self.seq.lock().unwrap().keys().cloned().collect();
                    self.emit.emit("host-lost", json!({ "sessions": sessions }));
                    return;
                }
            }
        }
    }

    fn check(&self) -> Result<(), String> {
        if self.lost.load(Ordering::Relaxed) {
            Err("the host is not connected".into())
        } else {
            Ok(())
        }
    }

    /// Starts a session and attaches to it from its start, so the page gets everything it prints. A session that already runs under
    /// the id (the page was reloaded) is only attached to. Returns the process id.
    pub fn spawn(&self, id: &str, cols: u16, rows: u16, l: &Launch) -> Result<Option<u32>, String> {
        self.check()?;
        let spawn = Spawn { session: id.to_string(), cols, rows, argv: l.argv.clone(), cwd: Some(l.cwd.to_string_lossy().into_owned()), env: l.env.clone(), env_remove: l.env_remove.clone() };
        let pid = match self.client.call::<SpawnOk>(Command::Spawn(spawn)) {
            Ok(ok) => ok.pid,
            Err(crate::host::client::ClientError::Failed(e)) if e.code == ErrorCode::Exists => {
                let list: ListOk = self.client.call(Command::List(Empty {})).map_err(failed)?;
                list.sessions.iter().find(|s| s.session == id).and_then(|s| s.pid)
            }
            Err(e) => return Err(failed(e)),
        };
        self.attach(id, 0)?;
        Ok(pid)
    }

    pub fn attach(&self, id: &str, since_seq: u64) -> Result<AttachOk, String> {
        self.check()?;
        self.client.call(Command::Attach(Attach { session: id.to_string(), since_seq, answers_queries: self.answers_queries })).map_err(failed)
    }

    pub fn detach(&self, id: &str) -> Result<(), String> {
        self.check()?;
        self.client.call::<Empty>(Command::Detach(SessionRef { session: id.to_string() })).map(|_| ()).map_err(failed)
    }

    pub fn write(&self, id: &str, data: &str) -> Result<(), String> {
        self.check()?;
        self.client.call::<Empty>(Command::Write(Write { session: id.to_string(), data: data.to_string() })).map(|_| ()).map_err(failed)
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        self.check()?;
        self.client.call::<Empty>(Command::Resize(Resize { session: id.to_string(), cols, rows })).map(|_| ()).map_err(failed)
    }

    /// An unknown id is not an error, as with an in-app PTY: a kill that races a spawn is safe.
    pub fn kill(&self, id: &str) {
        let _ = self.client.call::<Empty>(Command::Kill(SessionRef { session: id.to_string() }));
        self.seq.lock().unwrap().remove(id);
    }

    /// Stops every session that runs. Only the end of the app uses it (W7 asks first): a reloaded page attaches to what runs again.
    pub fn kill_all(&self) {
        if let Ok(list) = self.client.call::<ListOk>(Command::List(Empty {})) {
            for s in list.sessions.iter().filter(|s| s.observed != Observed::Exited) {
                self.kill(&s.session);
            }
        }
    }

    pub fn sessions(&self) -> Vec<SessionInfo> {
        self.client.call::<ListOk>(Command::List(Empty {})).map(|l| l.sessions).unwrap_or_default()
    }

    pub fn is_lost(&self) -> bool {
        self.lost.load(Ordering::Relaxed)
    }

    pub fn host_pid(&self) -> u32 {
        self.client.hello.pid
    }
}

#[derive(Clone)]
enum State_ {
    Starting,
    Host(Arc<LinkCore>),
    /// In-app PTYs, with the reason when the host was wanted and could not start.
    App(Option<String>),
}

/// The state of the link, shared with every command: starting, through the host, or in-app.
pub struct HostLink {
    state: Mutex<State_>,
    changed: Condvar,
    /// The user chose to leave the sessions running when the app ends.
    choice: AtomicU8,
}

impl Default for HostLink {
    fn default() -> Self {
        HostLink { state: Mutex::new(State_::Starting), changed: Condvar::new(), choice: AtomicU8::new(CHOSE_NONE) }
    }
}

impl HostLink {
    /// In-app terminals, for the reason given (none: they were asked for).
    pub fn set_app(&self, reason: Option<String>) {
        self.set(State_::App(reason));
    }

    fn set(&self, s: State_) {
        *self.state.lock().unwrap() = s;
        self.changed.notify_all();
    }

    /// The connection to the host, or `None` for in-app PTYs. Waits while the host is still starting, at most 15 seconds.
    pub fn core(&self) -> Option<Arc<LinkCore>> {
        let end = Instant::now() + Duration::from_secs(15);
        let mut st = self.state.lock().unwrap();
        while matches!(*st, State_::Starting) {
            let left = end.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return None;
            }
            st = self.changed.wait_timeout(st, left).unwrap().0;
        }
        match &*st {
            State_::Host(core) => Some(core.clone()),
            _ => None,
        }
    }

    fn fallback(&self) -> Option<String> {
        match &*self.state.lock().unwrap() {
            State_::App(reason) => reason.clone(),
            _ => None,
        }
    }
}

/// Connects to the host of `dir` (starting one when none runs) if terminals should go through it, and says how it went in `link`.
/// With no host to be had, the terminals stay in-app and the reason is kept for the page.
pub fn init(link: &HostLink, wanted: bool, dir: &Path, exe: &Path, emit: Arc<dyn Emit>) {
    if !wanted {
        return link.set(State_::App(None));
    }
    match ensure_host(dir, exe) {
        Ok(client) => link.set(State_::Host(LinkCore::start(client, emit, true))),
        Err(e) => {
            let message = failed(e);
            emit.emit("host-fallback", Value::String(message.clone()));
            link.set(State_::App(Some(message)));
        }
    }
}

/// After the host was lost: connects again, starting a new host when none runs (a host that still runs is simply joined, and its
/// sessions are attached to by the next `pty_spawn` of the same id).
pub fn recover(link: &HostLink, dir: &Path, exe: &Path, emit: Arc<dyn Emit>) -> Result<(), String> {
    let client = ensure_host(dir, exe).map_err(failed)?;
    link.set(State_::Host(LinkCore::start(client, emit, true)));
    Ok(())
}

/// The page's Recover button on the lost-host banner.
#[tauri::command]
pub async fn host_recover(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (dir, exe) = (crate::state::data_dir(&app)?, std::env::current_exe().map_err(|e| e.to_string())?);
        let link = tauri::Manager::state::<HostLink>(&app);
        recover(&link, &dir, &exe, Arc::new(app.clone()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostStatus {
    /// `host` or `app`.
    mode: &'static str,
    pid: Option<u32>,
    lost: bool,
    /// Why the host is not used although it was wanted.
    fallback: Option<String>,
    sessions: Vec<SessionInfo>,
}

#[tauri::command]
pub fn host_status(link: State<HostLink>) -> HostStatus {
    match link.core() {
        Some(core) => HostStatus { mode: "host", pid: Some(core.host_pid()), lost: core.is_lost(), fallback: None, sessions: core.sessions() },
        None => HostStatus { mode: "app", pid: None, lost: false, fallback: link.fallback(), sessions: vec![] },
    }
}

/// Attaches the page to a session the host already runs, from where its output reached last (or the start).
#[tauri::command]
pub fn pty_attach(link: State<HostLink>, id: String, since_seq: Option<u64>) -> Result<AttachOk, String> {
    link.core().ok_or_else(|| "terminals run in this app, not in a host".to_string())?.attach(&id, since_seq.unwrap_or(0))
}

#[tauri::command]
pub fn pty_detach(link: State<HostLink>, id: String) -> Result<(), String> {
    match link.core() {
        Some(core) => core.detach(&id),
        None => Ok(()),
    }
}

const CHOSE_NONE: u8 = 0;
const CHOSE_KEEP: u8 = 1;
const CHOSE_STOP: u8 = 2;

/// What quitting does, given the setting and how many sessions run. `Ask` shows the page's dialog; the rest quit at once.
#[derive(Debug, PartialEq)]
pub enum QuitStep {
    Quit { keep: bool },
    Ask,
}

pub fn quit_step(action: &str, running: usize) -> QuitStep {
    match (running, action) {
        (0, _) | (_, "stop") => QuitStep::Quit { keep: false },
        (_, "keep") => QuitStep::Quit { keep: true },
        _ => QuitStep::Ask,
    }
}

impl HostLink {
    /// The sessions the host runs, or none in the in-app mode (which asks nothing and stops everything, as before).
    pub fn running(&self) -> Vec<String> {
        match self.core() {
            Some(c) if !c.is_lost() => c.sessions().into_iter().filter(|s| s.observed == Observed::Running).map(|s| s.session).collect(),
            _ => vec![],
        }
    }

    /// The sessions are left running (`keep`) or stopped when the app ends.
    pub fn choose(&self, keep: bool) {
        self.choice.store(if keep { CHOSE_KEEP } else { CHOSE_STOP }, Ordering::Relaxed);
    }
}

/// When the app ends: the sessions are kept or stopped as chosen. Quitting by the system (Dock menu, `osascript`, shutdown) cannot
/// be intercepted, so nothing was chosen: the setting decides, and "ask" keeps them running (reopening attaches again; nothing is lost).
pub fn on_exit(link: &HostLink, action: &str) {
    let keep = match link.choice.load(Ordering::Relaxed) {
        CHOSE_KEEP => true,
        CHOSE_STOP => false,
        _ => action != "stop",
    };
    if keep {
        return;
    }
    if let Some(core) = link.core() {
        core.kill_all();
    }
}

/// The user asked to quit (⌘Q, the last window closing): quit at once, or ask the page, as the setting and the sessions say.
pub fn request_quit(app: &AppHandle) {
    let link = tauri::Manager::state::<HostLink>(app);
    let running = link.running();
    match quit_step(&crate::config::quit_action(app), running.len()) {
        QuitStep::Quit { keep } => {
            link.choose(keep);
            app.exit(0);
        }
        QuitStep::Ask => {
            let _ = Emitter::emit(app, "quit-requested", running);
        }
    }
}

/// Quit as ⌘Q does (the page and the Dev bridge can ask for it too).
#[tauri::command]
pub fn quit_request(app: AppHandle) {
    request_quit(&app);
}

/// The page's answer to the quit dialog: leave the sessions running (`keep`) or stop them, then quit.
#[tauri::command]
pub fn quit_app(app: AppHandle, link: State<HostLink>, keep: bool) {
    link.choose(keep);
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::lifecycle::{start, HostOptions};

    /// Collects what the page would be sent.
    #[derive(Default)]
    struct Page(Mutex<Vec<(String, Value)>>);
    impl Emit for Page {
        fn emit(&self, event: &str, payload: Value) {
            self.0.lock().unwrap().push((event.to_string(), payload));
        }
    }
    impl Page {
        fn text(&self, id: &str) -> String {
            self.0.lock().unwrap().iter().filter(|(e, _)| *e == format!("pty-data:{id}")).filter_map(|(_, v)| v.as_str().map(String::from)).collect()
        }
        fn has(&self, event: &str) -> bool {
            self.0.lock().unwrap().iter().any(|(e, _)| e == event)
        }
    }

    #[test]
    fn a_host_of_another_protocol_is_explained_not_replaced() {
        let e = crate::host::client::ClientError::Rejected(ErrorBody { code: ErrorCode::ProtoMismatch, message: "x".into(), host_proto: Some(1) });
        let m = failed(e);
        assert!(m.contains("(giao thức 1)") || m.contains("(protocol 1)"), "{m}");
    }

    #[test]
    fn quit_asks_only_when_sessions_run_and_nothing_was_chosen() {
        assert_eq!(quit_step("ask", 0), QuitStep::Quit { keep: false });
        assert_eq!(quit_step("ask", 2), QuitStep::Ask);
        assert_eq!(quit_step("keep", 2), QuitStep::Quit { keep: true });
        assert_eq!(quit_step("stop", 2), QuitStep::Quit { keep: false });
        assert_eq!(quit_step("keep", 0), QuitStep::Quit { keep: false });
        assert_eq!(quit_step("garbage", 1), QuitStep::Ask);
    }

    fn dir(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("ikl-{name}-{}", std::process::id() % 100000));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    fn launch(argv: &[&str]) -> Launch {
        Launch { argv: argv.iter().map(|s| s.to_string()).collect(), cwd: std::env::temp_dir(), env: Default::default(), env_remove: vec![] }
    }

    fn wait(secs: u64, what: &str, mut f: impl FnMut() -> bool) {
        let end = Instant::now() + Duration::from_secs(secs);
        while Instant::now() < end {
            if f() {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        panic!("gave up waiting for {what}");
    }

    fn linked(name: &str) -> (std::path::PathBuf, crate::host::lifecycle::HostRuntime, Arc<LinkCore>, Arc<Page>) {
        let d = dir(name);
        let rt = start(HostOptions::new(&d)).unwrap();
        let page = Arc::new(Page::default());
        let core = LinkCore::start(HostClient::connect(&d).unwrap(), page.clone(), false);
        (d, rt, core, page)
    }

    #[test]
    fn the_page_gets_what_a_terminal_prints_as_the_events_it_already_listens_to() {
        let (d, rt, core, page) = linked("pg");
        let argv = if cfg!(windows) { vec!["cmd", "/c", "echo hello& exit 5"] } else { vec!["sh", "-c", "echo hello; exit 5"] };
        let pid = core.spawn("t1", 80, 24, &launch(&argv)).unwrap();
        assert!(pid.is_some());
        wait(20, "the output", || page.text("t1").contains("hello"));
        wait(20, "the exit event", || page.has("pty-exit:t1"));
        // The state event is its own host event: it may land just after the exit event.
        wait(20, "the state event", || page.has("pty-state:t1"));
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn typing_resizing_and_stopping_go_to_the_host_and_an_unknown_id_is_not_an_error_for_kill() {
        let (d, rt, core, page) = linked("kb");
        let argv = if cfg!(windows) {
            vec!["powershell", "-NoProfile", "-Command", "$x = Read-Host; Write-Output ('GOT-' + $x); Start-Sleep -Seconds 60"]
        } else {
            vec!["sh", "-c", "read x; echo GOT-$x; sleep 60"]
        };
        core.spawn("t2", 80, 24, &launch(&argv)).unwrap();
        std::thread::sleep(Duration::from_millis(500));
        core.write("t2", "abc\r").unwrap();
        wait(20, "the program to answer", || page.text("t2").contains("GOT-abc"));
        core.resize("t2", 120, 40).unwrap();
        assert_eq!(core.sessions()[0].cols, 120);
        core.kill("nope");
        core.kill("t2");
        wait(20, "the exit", || page.has("pty-exit:t2"));
        assert!(core.write("ghost", "x").is_err());
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn spawning_an_id_that_runs_attaches_to_it_instead_of_failing() {
        let (d, rt, core, page) = linked("ex");
        let ticker = if cfg!(windows) { vec!["powershell", "-NoProfile", "-Command", "$i=0; while ($true) { 'tick ' + $i; $i++; Start-Sleep -Milliseconds 200 }"] } else { vec!["sh", "-c", "i=0; while :; do echo tick $i; i=$((i+1)); sleep 0.2; done"] };
        let first = core.spawn("t3", 80, 24, &launch(&ticker)).unwrap();
        wait(20, "some output", || page.text("t3").contains("tick 1"));
        // a reloaded page asks again for the same id: no second process, the same pid, and the whole output again from the start
        let again = core.spawn("t3", 80, 24, &launch(&ticker)).unwrap();
        assert_eq!(first, again);
        assert_eq!(core.sessions().len(), 1);
        core.kill_all();
        wait(20, "the exit", || page.has("pty-exit:t3"));
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn no_host_wanted_or_possible_keeps_terminals_in_the_app_and_says_why() {
        let link = HostLink::default();
        init(&link, false, Path::new("/nowhere"), Path::new("/nowhere"), Arc::new(Page::default()));
        assert!(link.core().is_none() && link.fallback().is_none());
        let link = HostLink::default();
        let page = Arc::new(Page::default());
        // wanted, but the executable does not exist: the terminals stay in-app and the page gets one reason
        let d = dir("nohost");
        init(&link, true, &d, Path::new("/no/such/iketerm"), page.clone());
        assert!(link.core().is_none());
        assert!(link.fallback().is_some() && page.has("host-fallback"));
        let _ = std::fs::remove_dir_all(&d);
    }
}
