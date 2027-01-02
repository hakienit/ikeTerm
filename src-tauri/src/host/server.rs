//! The host's side of a connection: the `hello`, then one command after another, with events pushed back as they happen.
//! A connection owns what it attached to: when it ends, the sessions are detached and keep running.
use super::backlog::{Backlog, Backlogs, Fate};
use super::eventlog::EventLog;
use super::store::Decider;
use super::roles::{self, Role};
use super::tasks::{ItemDecider, Stopper, Tasks};
use super::Host;
use crate::host_proto::auth::check_hello;
use crate::host_proto::*;
use interprocess::local_socket::Stream;
use serde::Serialize;
use serde_json::json;
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

pub struct Server {
    pub host: Arc<Host>,
    pub log: Arc<EventLog>,
    /// The Task commands, or why this host has none (its database would not open): terminals do not depend on it.
    tasks: Result<Arc<Tasks>, String>,
    token: String,
    version: String,
    conns: Mutex<Vec<Conn>>,
    next_client: AtomicU64,
    /// A `wfrun.compare` is running: one at a time for the whole host, as the largest pair reads about 120 MB of answers.
    comparing: Arc<AtomicBool>,
    /// Connections past their `hello`.
    pub connected: AtomicUsize,
    /// Set by the `shutdown` command; the host's loop acts on it.
    pub shutdown: Mutex<Option<ShutdownMode>>,
    /// The data folder: the Desktops this host accepts (`desktops.rs`).
    dir: std::path::PathBuf,
    /// One change of that list at a time.
    desktops: Mutex<()>,
    /// Counts the changes of that list (a key accepted or removed): a connection that proved a key looks again at the list when it moved, so a
    /// Desktop removed loses its rights at its next command (IKE-277).
    keys_gen: AtomicU64,
    /// The backlogs of each connection, for the tests to count.
    #[cfg(test)]
    pub backlogs_seen: Mutex<Vec<Backlogs>>,
}

/// What the host keeps of an open connection, so a change of the Desktops' list reaches it at once (IKE-277).
struct Conn {
    id: u64,
    tx: mpsc::Sender<Frame>,
    /// Whether it is the Desktop now: read by what it pushes (the watch thread, the attach threads) for every event.
    proven: Arc<AtomicBool>,
    /// The key it proved and the host accepts.
    key: Arc<Mutex<Option<String>>>,
}

/// The connection a command comes from: its number, its name, the proven flag, the key it proved with, and the events-read flag.
type Who<'a> = (u64, &'a str, &'a Arc<AtomicBool>, &'a Arc<Mutex<Option<String>>>, &'a Arc<AtomicBool>);

/// Who a connection is, as far as the host has seen: its name (`desktop` only once it proved a key the host accepts), the key it proved,
/// and a flag the watch thread reads to cut a push down to what a connection that is not the Desktop may see.
struct Standing {
    name: String,
    /// The key this connection proved while it waited to be accepted: once a Desktop accepts it, the next command finds it so.
    waiting: Option<String>,
    /// The key this connection proved and the host accepted; if it is removed, the connection is `desktop-unproven` again.
    proven_key: Arc<Mutex<Option<String>>>,
    /// `keys_gen` when it last looked.
    seen_gen: u64,
    proven: Arc<AtomicBool>,
    /// The execution and the credential of a hook connection.
    hook: Option<(String, String)>,
    /// An `item.events` read of this connection is running (IKE-308): one at a time, so a poll cannot pile reads of the log up.
    events: Arc<AtomicBool>,
}

impl Standing {
    fn role(&self) -> Role {
        match &self.hook {
            Some((x, _)) => Role::Hook(x.clone()),
            None if self.name == CLIENT_DESKTOP => Role::Desktop,
            None => Role::Read { unproven: self.name == CLIENT_UNPROVEN },
        }
    }

    fn promote(&mut self, key: String) {
        self.name = CLIENT_DESKTOP.into();
        *self.proven_key.lock().unwrap() = Some(key);
        self.waiting = None;
        self.proven.store(true, Ordering::SeqCst);
    }
}

/// The flag of a running read there is one of at a time; clears it when dropped.
struct Busy(Arc<AtomicBool>);

impl Drop for Busy {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

fn answer<T: Serialize>(id: u64, r: Result<T, ErrorBody>) -> Response {
    match r {
        Ok(v) => Response::ok(id, &v),
        Err(e) => Response::from_error(id, e),
    }
}

/// What a connection that asked `task.watch` is listed under in the set of what it attached to: not a valid session id.
const WATCHING: &str = "\0task.watch";

/// Answers `id` from a thread of its own (`f` gets the client's name). `None` when it runs; the answer to send now when no thread could be
/// made (a failed spawn is an error the client sees, never a panic).
fn off_thread(out: &mpsc::Sender<Frame>, id: u64, f: impl FnOnce(String) -> Response + Send + 'static, name: &str) -> Option<Response> {
    let (out, name) = (out.clone(), name.to_string());
    match std::thread::Builder::new().name("request".into()).spawn(move || drop(out.send(Frame::Res(f(name))))) {
        Ok(_) => None,
        Err(e) => Some(Response::from_error(id, ErrorBody { code: ErrorCode::Internal, message: crate::lang::tr(format!("Host không mở được luồng mới: {e}"), format!("The host could not start a thread: {e}")), host_proto: None })),
    }
}

fn invalid(message: &str) -> ErrorBody {
    ErrorBody { code: ErrorCode::InvalidArgs, message: message.into(), host_proto: None }
}

/// Writes a frame. One that is too large for the wire is not written and does not end the connection: an answer is replaced by an
/// `internal` error saying so (the client would otherwise wait for it), a push is dropped. False when the connection is broken.
fn write_or_say_too_large(w: &mut impl std::io::Write, frame: Frame) -> bool {
    match write_frame(w, &frame) {
        Ok(()) => true,
        Err(FrameError::TooLarge(n)) => match frame {
            Frame::Res(r) => write_frame(w, &Frame::Res(Response::err(r.id, ErrorCode::Internal, format!("the answer is too large for one frame ({n} bytes)")))).is_ok(),
            _ => true,
        },
        Err(_) => false,
    }
}

impl Server {
    pub fn new(host: Arc<Host>, log: Arc<EventLog>, tasks: Result<Arc<Tasks>, String>, token: String, version: String, dir: std::path::PathBuf) -> Arc<Server> {
        Arc::new(Server {
            host,
            log,
            tasks,
            token,
            version,
            conns: Mutex::new(Vec::new()),
            next_client: AtomicU64::new(1),
            comparing: Arc::default(),
            connected: AtomicUsize::new(0),
            shutdown: Mutex::new(None),
            dir,
            desktops: Mutex::new(()),
            keys_gen: AtomicU64::new(0),
            #[cfg(test)]
            backlogs_seen: Mutex::default(),
        })
    }

    /// Asks every run of a runtime to stop and waits a few seconds for them (the host is going down).
    pub fn cancel_runs(&self) {
        if let Ok(t) = &self.tasks {
            t.cancel_all_runs();
        }
    }

    /// The API stops listening and `api.json` goes; the phone bot stops.
    pub fn api_stop(&self) {
        if let Ok(t) = &self.tasks {
            t.api_stop();
            t.phone_stop();
            t.phone_web_stop();
        }
    }

    /// The phone bot or the phone page is listening, or a monitor is on: the host does not end for being idle.
    pub fn phone_running(&self) -> bool {
        self.tasks.as_ref().is_ok_and(|t| t.phone_running() || t.phone_web_running() || t.monitors_on())
    }

    /// How many Task watchers are listed (tests: one that ended is dropped from the list at the next change).
    pub fn task_watchers(&self) -> usize {
        self.tasks.as_ref().map(|t| t.watching()).unwrap_or(0)
    }

    /// The list of Desktops, read by a proven Desktop only.
    fn desktops_read(&self, name: &str) -> Result<Vec<DesktopKeyInfo>, ErrorBody> {
        if name != CLIENT_DESKTOP {
            return Err(ErrorBody { code: ErrorCode::Forbidden, message: "the Desktops are managed from a proven Desktop".into(), host_proto: None });
        }
        let _one = self.desktops.lock().unwrap();
        super::desktops::load(&self.dir).map_err(|m| invalid(&m))
    }

    /// The list of Desktops changed by a proven Desktop, and the change in the log as `kind` (IKE-224).
    fn desktops_change(&self, name: &str, kind: &str, key: &str, f: impl FnOnce(&std::path::Path) -> Result<Vec<DesktopKeyInfo>, String>) -> Result<Vec<DesktopKeyInfo>, ErrorBody> {
        if name != CLIENT_DESKTOP {
            return Err(ErrorBody { code: ErrorCode::Forbidden, message: "the Desktops are managed from a proven Desktop".into(), host_proto: None });
        }
        let _one = self.desktops.lock().unwrap();
        let label = super::desktops::load(&self.dir).ok().and_then(|l| l.into_iter().find(|k| k.public_key == key)).map(|k| k.label);
        let keys = f(&self.dir).map_err(|m| invalid(&m))?;
        // after the file is written: whoever sees the new count reads the new list
        self.keys_gen.fetch_add(1, Ordering::SeqCst);
        // a Desktop whose key is no longer accepted is not the Desktop from this moment, on every connection that proved it, with no command of
        // its own: what it pushes (gates, terminal output) is cut at the next event, and a terminal it attached to is let go there (IKE-277)
        for c in self.conns.lock().unwrap().iter() {
            let mut held = c.key.lock().unwrap();
            if held.as_ref().is_some_and(|k| !keys.iter().any(|d| &d.public_key == k && d.accepted)) {
                *held = None;
                c.proven.store(false, Ordering::SeqCst);
            }
        }
        let _ = self.log.append(None, kind, json!({ "key": key_short(key), "label": label }));
        Ok(keys)
    }

    fn tasks(&self) -> Result<&Arc<Tasks>, ErrorBody> {
        self.tasks.as_ref().map_err(|why| invalid(&format!("this host has no tasks: {why}")))
    }

    /// The decider of a Việc command: the Desktop, with the fingerprint of the key this connection proved and the host accepts. A connection that
    /// proved none has none, and is refused. The one place that makes it (G4).
    fn item_decider(key: &Arc<Mutex<Option<String>>>) -> Result<ItemDecider, ErrorBody> {
        let key = key.lock().unwrap_or_else(|e| e.into_inner()).clone();
        key.map(|k| ItemDecider::from_proven_key(&k)).ok_or_else(|| ErrorBody { code: ErrorCode::Forbidden, message: crate::lang::tr("việc này cần một Desktop đã được chứng minh", "this needs a proven Desktop"), host_proto: None })
    }

    /// A Việc command that decides something (V1-2): it may wait up to 5 seconds on the key store, so it is answered from a thread of its own, as a
    /// push gate's decision is; a terminal write on this connection goes on meanwhile. The decider is resolved here, on the connection thread.
    /// `None` when it runs; the answer to send now when it was refused or no thread could be made.
    fn item_off<T: Serialize + Send + 'static>(&self, out: &mpsc::Sender<Frame>, id: u64, key: &Arc<Mutex<Option<String>>>, name: &str, f: impl FnOnce(&Tasks, &ItemDecider) -> Result<T, ErrorBody> + Send + 'static) -> Option<Response> {
        match self.tasks().cloned().and_then(|t| Self::item_decider(key).map(|d| (t, d))) {
            Err(e) => Some(Response::from_error(id, e)),
            Ok((t, d)) => off_thread(out, id, move |_| answer(id, f(&t, &d)), name),
        }
    }

    /// A Plan, run or audit command that may wait on the record's key (up to 5 seconds): answered off this connection's thread, so a terminal's
    /// input on the same connection is never held; the Desktop is checked before the thread is made.
    fn desk_off<T: Serialize + Send + 'static>(&self, out: &mpsc::Sender<Frame>, id: u64, name: &str, f: impl FnOnce(&Tasks, &str) -> Result<T, ErrorBody> + Send + 'static) -> Option<Response> {
        match self.tasks().cloned().and_then(|t| t.desktop_only(name).map(|_| t)) {
            Err(e) => Some(Response::from_error(id, e)),
            Ok(t) => off_thread(out, id, move |who| answer(id, f(&t, &who)), name),
        }
    }

    /// Sends an event to every connected client.
    pub fn broadcast(&self, event: Event) {
        for c in self.conns.lock().unwrap().iter() {
            let _ = c.tx.send(Frame::Evt(event.clone()));
        }
    }

    /// What a `hello` showed: `Ok(None)` the host's token (read-only until it proves it is the Desktop), `Ok(Some(execution))` the live credential
    /// of that execution, said by a `hook`. `Err`: the refusal, and whether the hello showed the host's token (only then may it end an idle
    /// host of another protocol). A wrong credential and a wrong token are one answer, whether or not the execution exists (IKE-277).
    fn shown(&self, h: &Hello) -> Result<Option<String>, (ErrorBody, bool)> {
        match check_hello(h, &self.token) {
            Ok(()) => Ok(None),
            Err(e) if e.code != ErrorCode::BadToken || h.client != CLIENT_HOOK => Err((e, true)),
            Err(e) => match self.tasks.as_ref().ok().and_then(|t| t.hook_owner(&h.token)) {
                None => Err((e, false)),
                Some(_) if h.proto != PROTO => Err((crate::host_proto::auth::proto_mismatch(h.proto), false)),
                Some(x) => Ok(Some(x)),
            },
        }
    }

    /// Before each command: a key that waited and was accepted makes the connection the Desktop (as before); a key that was accepted and
    /// is no longer (removed by a proven Desktop) makes it unproven again, at once, and its pushes too (IKE-277).
    fn refresh(&self, st: &mut Standing) {
        let generation = self.keys_gen.load(Ordering::SeqCst);
        let accepted = |k: &str| super::desktops::load(&self.dir).ok().map(|l| l.iter().any(|d| d.public_key == k && d.accepted));
        // a key removed by a Desktop already took this connection's flag (`desktops_change`): the name follows
        if st.name == CLIENT_DESKTOP && !st.proven.load(Ordering::SeqCst) {
            st.name = CLIENT_UNPROVEN.into();
        }
        // read into a local: a guard made in the `else if let` scrutinee would live through its block, which locks the same mutex again
        let held = st.proven_key.lock().unwrap().clone();
        if let Some(k) = st.waiting.clone() {
            // under the lock of the list, so a removal that follows cannot slip between the check and the promotion
            let _one = self.desktops.lock().unwrap();
            if accepted(&k) == Some(true) {
                st.seen_gen = generation;
                st.promote(k);
            }
        } else if let Some(k) = held.filter(|_| generation != st.seen_gen) {
            match accepted(&k) {
                // the list cannot be read now: look again at the next command
                None => return,
                Some(true) => {}
                Some(false) => {
                    st.name = CLIENT_UNPROVEN.into();
                    *st.proven_key.lock().unwrap() = None;
                    st.proven.store(false, Ordering::SeqCst);
                }
            }
            st.seen_gen = generation;
        }
    }

    /// Serves one connection until it ends. Runs on its own thread.
    pub fn serve(self: Arc<Self>, stream: Stream) {
        // One stream, shared: `&Stream` reads and writes, and the connection closes when the last user of it is gone.
        let stream = Arc::new(stream);
        let client = self.next_client.fetch_add(1, Ordering::Relaxed);
        let (out, out_rx) = mpsc::channel::<Frame>();
        let to_write = stream.clone();
        let writer = std::thread::spawn(move || {
            while let Ok(frame) = out_rx.recv() {
                if !write_or_say_too_large(&mut &*to_write, frame) {
                    break;
                }
            }
        });
        // What the connection called itself in its `hello`: a gate is decided only by `desktop`, which a connection is only once it signed
        // the nonce of its `hello` (IKE-203); until then it is `desktop-unproven`. A hook is who it is by the credential of its run (IKE-277).
        let mut st = Standing { name: String::new(), waiting: None, proven_key: Arc::default(), seen_gen: self.keys_gen.load(Ordering::SeqCst), proven: Arc::new(AtomicBool::new(false)), hook: None, events: Arc::default() };
        let mut nonce: Option<String> = None;
        let hello = match read_frame(&mut &*stream) {
            Ok(Some(Frame::Req(Request { id, cmd: Command::Hello(h) }))) => Some((id, h)),
            _ => None,
        };
        let welcomed = match hello {
            Some((id, h)) => match self.shown(&h) {
                Ok(owner) => {
                    st.name = h.client.clone();
                    if let Some(x) = &owner {
                        st.hook = Some((x.clone(), h.token.clone()));
                    } else if st.name == CLIENT_DESKTOP {
                        st.name = CLIENT_UNPROVEN.into();
                        nonce = crate::host_proto::proof::new_nonce().ok();
                    }
                    let mut caps = vec![
                        CAP_TASKS.to_string(),
                        CAP_RUNTIME.to_string(),
                        CAP_DELEGATION.to_string(),
                        CAP_WORKFLOWS.to_string(),
                        CAP_EXTENSIONS.to_string(),
                        CAP_SANDBOX.to_string(),
                        CAP_WFRUN_RESUME.to_string(),
                        CAP_WFRUN_NODES.to_string(),
                        CAP_WFRUN_COMPARE.to_string(),
                        CAP_EVAL_STATS.to_string(),
                        CAP_NOTES.to_string(),
                        CAP_HOST_LOAD.to_string(),
                        CAP_DESKTOP_PROOF.to_string(),
                        CAP_EVENTS_PAGE.to_string(),
                        CAP_QUEUE.to_string(),
                        CAP_MONITORS.to_string(),
                        CAP_REVIEW.to_string(),
                        CAP_WEBHOOK.to_string(),
                        CAP_SECRETS.to_string(),
                        CAP_ROLES.to_string(),
                        CAP_WORK_ITEMS.to_string(),
                        CAP_AUDIT.to_string(),
                        CAP_ITEM_VIEW.to_string(),
                        CAP_WFRUN_ITEM.to_string(),
                        CAP_AUTOMATIC_STOP.to_string(),
                        CAP_COLUMN_RULES.to_string(),
                        CAP_AGENT_DEFS.to_string(),
                        CAP_MONITOR_RULE_HASH.to_string(),
                        CAP_TEAMS.to_string(),
                        CAP_WORKFLOW_USES.to_string(),
                        CAP_ITEM_ASSIGNEE.to_string(),
                        CAP_AGENT_ACTIVITY.to_string(),
                        CAP_PLACES.to_string(),
                        CAP_TRANSCRIPTS.to_string(),
                        CAP_CHECKS.to_string(),
                        CAP_WORKFLOW_PUT.to_string(),
                        CAP_GRAPHS.to_string(),
                        CAP_ITEM_CLOSE_UNMET.to_string(),
                    ];
                    if self.tasks.as_ref().is_ok_and(|t| t.api_on()) {
                        caps.push(CAP_API.to_string());
                        caps.push(CAP_PHONE.to_string());
                        caps.push(CAP_PHONE_APPROVE.to_string());
                        caps.push(CAP_PHONE_WEB.to_string());
                    }
                    if super::runs_checks() {
                        caps.push(CAP_CHECKS_RUN.to_string());
                        // the engine runs the checks of a stage: only then may a workflow with them be sent here (13.6)
                        caps.push(CAP_WORKFLOW_CHECKS.to_string());
                    }
                    caps.push(CAP_BOT_READ.to_string());
                    caps.push(CAP_BOT_CARDS.to_string());
                    caps.push(CAP_BOT_CANCEL.to_string());
                    // a retry policy is taken only where the end of what a run started can be confirmed (V5-7)
                    if self.tasks.as_ref().is_ok_and(|t| t.retries_offered()) {
                        caps.push(CAP_RETRIES.to_string());
                    }
                    // every host has it: the last of the list
                    caps.push(CAP_LANGUAGE.to_string());
                    // a hook is told nothing about the host's sessions or runtimes
                    let (sessions, runtimes) = if owner.is_some() { (vec![], vec![]) } else { (self.host.list(), self.tasks.as_ref().map(|t| t.runtimes()).unwrap_or_default()) };
                    let ok = HelloOk { proto: PROTO, host_version: self.version.clone(), pid: std::process::id(), sessions, caps, runtimes, nonce: nonce.clone(), host_uid: owner.is_none().then(|| self.log.host_uid().to_string()), os: owner.is_none().then(|| std::env::consts::OS.to_string()) };
                    let _ = out.send(Frame::Res(Response::ok(id, &ok)));
                    true
                }
                Err((e, showed_token)) => {
                    // A host of another protocol than the app that asks (the app was updated) with nothing to run has no use left: it ends, and
                    // the app starts one of its own (`ensure_host`). With sessions, a phone page, a monitor or the bot it stays, as they are the
                    // user's. Only a hello that showed the host's token does this: a credential never does (IKE-277).
                    if showed_token && e.code == ErrorCode::ProtoMismatch && !self.host.any_running() && !self.phone_running() {
                        *self.shutdown.lock().unwrap() = Some(ShutdownMode::Graceful);
                    }
                    let _ = out.send(Frame::Res(Response::from_error(id, e)));
                    false
                }
            },
            None => false,
        };
        if !welcomed {
            // Whatever was queued (the refusal) is written, then the connection closes.
            drop(out);
            let _ = writer.join();
            return;
        }
        self.conns.lock().unwrap().push(Conn { id: client, tx: out.clone(), proven: st.proven.clone(), key: st.proven_key.clone() });
        self.connected.fetch_add(1, Ordering::Relaxed);
        let mut attached: HashSet<String> = HashSet::new();
        // what waits for the terminals of the attaches with `window` (IKE-419)
        let backlogs = Backlogs::default();
        #[cfg(test)]
        self.backlogs_seen.lock().unwrap().push(backlogs.clone());
        // Set when this connection ends, so what it started (the Task watcher) ends with it.
        let closed = Arc::new(AtomicBool::new(false));
        // ponytail: a connection that never sends its hello holds a thread until the other side closes; the pipe is the user's own.
        while let Ok(Some(frame)) = read_frame(&mut &*stream) {
            match frame {
                Frame::Req(Request { id, cmd }) => {
                    self.refresh(&mut st);
                    // a connection that is the Desktop no more: what waited for its terminals goes at once, with no output to wait for
                    if !st.proven.load(Ordering::SeqCst) {
                        for session in backlogs.end_all() {
                            attached.remove(&session);
                            let _ = self.host.detach(&session, client);
                        }
                    }
                    // the one gate: before every answer and every early return of `dispatch` (IKE-277)
                    let role = st.role();
                    let mut why = roles::refusal(&role, &cmd);
                    if why.is_none()
                        && let (Some((x, credential)), Command::RuntimeEvent(_)) = (&st.hook, &cmd)
                    {
                        // the run is still live: a credential dies with its execution, and is asked on every event
                        if self.tasks.as_ref().ok().and_then(|t| t.hook_owner(credential)).as_deref() != Some(x.as_str()) {
                            why = Some(roles::HOOK_ONLY);
                        }
                    }
                    if let Some(message) = why {
                        let _ = out.send(Frame::Res(Response::from_error(id, ErrorBody { code: ErrorCode::Forbidden, message: message.into(), host_proto: None })));
                        continue;
                    }
                    match cmd {
                        // the one command that changes who the connection is
                        Command::DesktopProve(p) => {
                            let generation = self.keys_gen.load(Ordering::SeqCst);
                            let r = match nonce.take() {
                                None => Err(invalid("one proof per connection, after a hello that said desktop")),
                                Some(n) => {
                                    let _one = self.desktops.lock().unwrap();
                                    let known = super::desktops::load(&self.dir).is_ok_and(|l| l.iter().any(|k| k.public_key == p.public_key));
                                    let r = super::desktops::prove(&self.dir, &n, &p).map_err(|m| ErrorBody { code: ErrorCode::Forbidden, message: m, host_proto: None });
                                    // a Desktop the host had not seen: accepted as the first, or waiting for one to accept it (IKE-224)
                                    if let (false, Ok(accepted)) = (known, &r) {
                                        let _ = self.log.append(None, "desktop.key_added", json!({ "key": key_short(&p.public_key), "label": super::desktops::label(&p.label), "accepted": accepted }));
                                    }
                                    // under the same lock: a removal of this key cannot slip between the proof and the promotion
                                    match &r {
                                        Ok(true) => {
                                            st.seen_gen = generation;
                                            st.promote(p.public_key.clone());
                                        }
                                        Ok(false) => st.waiting = Some(p.public_key.clone()),
                                        Err(_) => {}
                                    }
                                    r
                                }
                            };
                            let _ = out.send(Frame::Res(answer(id, r.map(|accepted| DesktopProveOk { accepted }))));
                        }
                        cmd => self.dispatch((client, &st.name, &st.proven, &st.proven_key, &st.events), &out, (&mut attached, &backlogs), &closed, id, cmd),
                    }
                }
                _ => break,
            }
        }
        closed.store(true, Ordering::Relaxed);
        backlogs.end_all();
        // before the writer is waited for: what tells this connection of checks holds one of its senders
        if let Ok(tasks) = self.tasks() {
            tasks.checks_unasked(client);
        }
        for session in attached {
            let _ = self.host.detach(&session, client);
        }
        self.conns.lock().unwrap().retain(|c| c.id != client);
        self.connected.fetch_sub(1, Ordering::Relaxed);
    }

    /// `who` is the connection: its number, its name (`desktop` only once proven), and whether it is the Desktop now, a flag the watch thread
    /// reads for every push.
    fn dispatch(&self, who: Who, out: &mpsc::Sender<Frame>, held: (&mut HashSet<String>, &Backlogs), closed: &Arc<AtomicBool>, id: u64, cmd: Command) {
        let (client, name, proven, key, events) = who;
        let (attached, backlogs) = held;
        let response = match cmd {
            Command::Hello(_) => Response::from_error(id, invalid("hello is the first command, and only once")),
            // what starts an agent's work is the proven Desktop's, and the Task records it (IKE-223)
            Command::TaskCreate(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| t.create_by(&a, &Decider::desktop()))).map(|task| TaskOk { task })),
            Command::TaskGet(a) => {
                // the Việc of the Task is the proven Desktop's to know; one that cannot be read is left out
                let desktop = Self::item_decider(key).is_ok();
                let got = self.tasks().and_then(|t| t.get(&a.id).map(|got| TaskWithExecutions { item: desktop.then(|| t.item_of(&a.id)).flatten(), ..got }));
                answer(id, got)
            }
            Command::TaskList(a) => answer(id, self.tasks().and_then(|t| t.list(&a)).map(|tasks| TaskListOk { tasks })),
            Command::TaskCancel(a) => answer(id, self.tasks().and_then(|t| t.cancel_asked(&a.id)).map(|_| Empty {})),
            Command::ExecutionCancel(a) => answer(id, self.tasks().and_then(|t| t.cancel_execution(&a.id)).map(|_| Empty {})),
            Command::ExecutionStart(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| t.refuse_step(&a.task)).and_then(|_| a.can_wait.then(|| Self::item_decider(key)).transpose()).and_then(|by| t.start_or_wait(&a, by.as_ref())))),
            Command::GateList(a) => answer(id, self.tasks().and_then(|t| t.gate_list(&a)).map(|gates| GateListOk { gates })),
            // a push gate's decision, edit and retry read the folder (IKE-273): off this connection's thread, as the review is. The Desktop is
            // checked before a thread is made.
            Command::GateDecide(a) => match self.tasks().cloned().and_then(|t| t.desktop_only(name).map(|_| t)) {
                Err(e) => Response::from_error(id, e),
                Ok(t) => match off_thread(out, id, move |name| answer(id, t.gate_decide(&a, &name).map(|gate| GateOk { gate })), name) {
                    None => return,
                    Some(r) => r,
                },
            },
            Command::GatePushEdit(a) => match self.tasks().cloned().and_then(|t| t.desktop_only(name).map(|_| t)) {
                Err(e) => Response::from_error(id, e),
                Ok(t) => match off_thread(out, id, move |name| answer(id, t.gate_push_edit(&a, &name).map(|gate| GateOk { gate })), name) {
                    None => return,
                    Some(r) => r,
                },
            },
            Command::GatePushRetry(a) => match self.tasks().cloned().and_then(|t| t.desktop_only(name).map(|_| t)) {
                Err(e) => Response::from_error(id, e),
                Ok(t) => match off_thread(out, id, move |name| answer(id, t.gate_push_retry(&a.id, &name).map(|gate| GateOk { gate })), name) {
                    None => return,
                    Some(r) => r,
                },
            },
            Command::PlanPropose(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| t.refuse_step(&a.task)).and_then(|_| t.propose_plan(&a))).map(|execution| ExecutionOk { execution })),
            Command::PlanGet(a) => answer(id, self.tasks().and_then(|t| t.plan_get(&a.id)).map(|plan| PlanOk { plan })),
            Command::PlanDecide(a) => match self.desk_off(out, id, name, move |t, who| t.decide_plan(&a, who).map(|plan| PlanOk { plan })) {
                None => return,
                Some(r) => r,
            },
            Command::PlanCancel(a) => match self.desk_off(out, id, name, move |t, who| t.cancel_plan_by(&a.id, who).map(|plan| PlanOk { plan })) {
                None => return,
                Some(r) => r,
            },
            Command::PlaceList(_) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| t.place_list()))),
            Command::PlaceLimit(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| Self::item_decider(key)).and_then(|d| t.place_limit(a.limit, &d))).map(|_| Empty {})),
            Command::PlaceCancel(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| t.place_cancel(&a.id))).map(|_| Empty {})),
            Command::PlanList(a) => answer(id, self.tasks().and_then(|t| t.plan_list(&a)).map(|plans| PlanListOk { plans })),
            Command::RoleSave(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| Self::item_decider(key).and_then(|d| t.role_save_by(&a, Some(&d))))).map(|role| RoleOk { role })),
            Command::RoleList(_) => answer(id, self.tasks().and_then(|t| t.role_list()).map(|roles| RoleListOk { roles })),
            Command::RoleDelete(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| Self::item_decider(key).and_then(|d| t.role_delete_by(&a.id, Some(&d))))).map(|_| Empty {})),
            // these three may wait for the key (a required check that goes away is recorded), so they are answered on a thread of their own
            Command::WorkflowSave(a) => {
                let who = name.to_string();
                match self.item_off(out, id, key, name, move |t, d| t.desktop_only(&who).and_then(|_| t.workflow_save_by(&a, Some(d))).map(|workflow| WorkflowOk { workflow })) {
                    None => return,
                    Some(r) => r,
                }
            }
            Command::WorkflowPut(a) => {
                let who = name.to_string();
                match self.item_off(out, id, key, name, move |t, d| t.desktop_only(&who).and_then(|_| t.workflow_put(&a, Some(d)))) {
                    None => return,
                    Some(r) => r,
                }
            }
            Command::WorkflowGet(a) => answer(id, self.tasks().and_then(|t| t.workflow_get(&a.id)).map(|workflow| WorkflowOk { workflow })),
            Command::WorkflowList(_) => answer(id, self.tasks().and_then(|t| t.workflow_list()).map(|workflows| WorkflowListOk { workflows })),
            Command::GraphList(_) => answer(id, self.tasks().and_then(|t| t.graph_list()).map(|workflows| WorkflowListOk { workflows })),
            Command::GraphGet(a) => answer(id, self.tasks().and_then(|t| t.graph_get(&a.id)).map(|workflow| WorkflowOk { workflow })),
            Command::WorkflowDelete(a) => {
                let who = name.to_string();
                match self.item_off(out, id, key, name, move |t, d| t.desktop_only(&who).and_then(|_| t.workflow_delete_by(&a.id, Some(d))).map(|_| Empty {})) {
                    None => return,
                    Some(r) => r,
                }
            }
            Command::WorkflowExport(a) => answer(id, self.tasks().and_then(|t| t.workflow_export(&a.id)).map(|bundle| BundleOk { bundle })),
            Command::WorkflowImport(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| t.workflow_import(&a))).map(|workflow| WorkflowOk { workflow })),
            Command::ExtensionInstall(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| t.extension_install(&a))).map(|extension| ExtensionOk { extension })),
            Command::ExtensionList(_) => answer(id, self.tasks().and_then(|t| t.extension_list()).map(|extensions| ExtensionListOk { extensions })),
            // drawn off this connection's thread: a module may wait on the network, and the Desktop's other commands go on meanwhile
            Command::ExtensionPanel(a) => match self.tasks().and_then(|t| t.desktop_only(name).map(|_| t.clone())) {
                Err(e) => Response::from_error(id, e),
                Ok(t) => {
                    let out = out.clone();
                    std::thread::spawn(move || {
                        let _ = out.send(Frame::Res(answer(id, t.extension_panel(&a).map(|content| ExtPanelOk { content }))));
                    });
                    return;
                }
            },
            Command::ExtensionRemove(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| t.extension_remove(&a.id))).map(|_| Empty {})),
            Command::FrameworkImport(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| t.framework_import(&a)))),
            // a start that names a Việc: only a connection that proved an accepted Desktop key, and the key is the decider of the link (V1-5)
            Command::WfRunStart(a) if a.item.is_some() || a.workflow_use.is_some() => match self.item_off(out, id, key, name, move |t, d| t.wfrun_start_item(&a, d).map(|run| WfRunOk { run })) {
                None => return,
                Some(r) => r,
            },
            Command::WfRunStart(a) => match self.desk_off(out, id, name, move |t, who| t.wfrun_start(&a, who).map(|run| WfRunOk { run })) {
                None => return,
                Some(r) => r,
            },
            Command::WfRunGet(a) => answer(id, self.tasks().and_then(|t| t.wfrun_get(&a.id)).map(|run| WfRunOk { run })),
            // reads the whole run under the store's lock, so off the connection's thread
            Command::WfRunNodes(a) => match self.item_off(out, id, key, name, move |t, _| t.wfrun_nodes(&a.id)) {
                None => return,
                Some(r) => r,
            },
            // reads every answer of two runs, so off the connection's thread
            Command::WfRunCompare(a) => {
                if self.comparing.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst).is_err() {
                    Response::from_error(id, invalid(&crate::lang::tr("một lần so sánh đang chạy; thử lại sau", "a comparison is already running; try again")))
                } else {
                    let busy = Busy(self.comparing.clone());
                    match self.item_off(out, id, key, name, move |t, _| {
                        let _busy = busy;
                        t.wfrun_compare(&a)
                    }) {
                        None => return,
                        Some(r) => r,
                    }
                }
            }
            // may wait for the key store (45 s), so never on the connection's thread
            Command::WfRunNodeText(a) => match self.item_off(out, id, key, name, move |t, _| t.wfrun_node_text(&a)) {
                None => return,
                Some(r) => r,
            },
            Command::WfRunList(a) => answer(id, self.tasks().and_then(|t| t.wfrun_list(&a)).map(|mut runs| {
                if !proven.load(Ordering::SeqCst) {
                    // the names of a repo's checks are a proven Desktop's (C15)
                    runs.iter_mut().for_each(|run| run.failed_checks.clear());
                }
                WfRunListOk { runs }
            })),
            Command::WfRunDelete(a) => match self.desk_off(out, id, name, move |t, who| t.wfrun_delete_by(&a.id, who).map(|_| Empty {})) {
                None => return,
                Some(r) => r,
            },
            Command::WfRunCancel(a) => match self.desk_off(out, id, name, move |t, who| t.wfrun_cancel_by(&a.id, who).map(|run| WfRunOk { run })) {
                None => return,
                Some(r) => r,
            },
            Command::NoteList(a) => answer(id, self.tasks().and_then(|t| t.note_list(&a, name))),
            Command::NoteAdd(a) => answer(id, self.tasks().and_then(|t| t.note_add(&a, name)).map(|note| NoteOk { note })),
            Command::NoteUpdate(a) => answer(id, self.tasks().and_then(|t| t.note_update(&a, name)).map(|note| NoteOk { note })),
            Command::NoteDelete(a) => answer(id, self.tasks().and_then(|t| t.note_delete(&a.id, name)).map(|()| Empty {})),
            // docs/host-language-spec.md: the proven Desktop's only (the role gate). No Tasks: a host whose database would not open has it too
            Command::LanguageSet(a) => match crate::lang::known(&a.lang) {
                None => Response::from_error(id, invalid(&crate::lang::tr("host chỉ có ngôn ngữ vi và en", "the host has the languages vi and en only"))),
                Some(lang) => answer(id, crate::lang::keep(&self.dir, lang).map(|()| Empty {}).map_err(|message| ErrorBody { code: ErrorCode::Internal, message, host_proto: None })),
            },
            Command::HostLoad(a) => answer(id, self.tasks().and_then(|t| t.host_load(&a, name))),
            Command::EvalStats(a) => answer(id, self.tasks().and_then(|t| t.eval_stats(&a, name))),
            Command::WfRunResume(a) => match self.desk_off(out, id, name, move |t, who| t.wfrun_resume(&a.id, who).map(|run| WfRunOk { run })) {
                None => return,
                Some(r) => r,
            },
            Command::WfRunStageDone(a) => match self.desk_off(out, id, name, move |t, who| t.wfrun_stage_done(&a, who).map(|run| WfRunOk { run })) {
                None => return,
                Some(r) => r,
            },
            Command::ApiTokenCreate(a) => answer(id, self.tasks().and_then(|t| t.api_token_create(&a, name))),
            Command::ApiTokenList(_) => answer(id, self.tasks().and_then(|t| t.api_token_list(name))),
            Command::ApiTokenRevoke(a) => answer(id, self.tasks().and_then(|t| t.api_token_revoke(&a.id, name)).map(|_| Empty {})),
            Command::ApiRequestList(a) => answer(id, self.tasks().and_then(|t| t.api_request_list(&a, name)).map(|requests| ApiRequestListOk { requests })),
            Command::ApiRequestGet(a) => answer(id, self.tasks().and_then(|t| t.api_request_get(&a.id, name)).map(|request| ApiRequestOk { request })),
            // a request that starts a run waits on the record's key first (up to 5 seconds): off this connection's thread
            Command::ApiRequestApprove(a) => match self.desk_off(out, id, name, move |t, who| t.api_request_approve(&a, who).map(|request| ApiRequestOk { request })) {
                None => return,
                Some(r) => r,
            },
            Command::MonitorList(_) => answer(id, self.tasks().and_then(|t| t.monitor_list(name)).map(|monitors| HostMonitorsOk { monitors })),
            Command::MonitorSave(a) => answer(id, self.tasks().and_then(|t| t.monitor_save(&a, name)).map(|monitor| HostMonitorOk { monitor })),
            Command::MonitorDelete(a) => answer(id, self.tasks().and_then(|t| t.monitor_delete(&a.id, name)).map(|_| Empty {})),
            Command::MonitorRun(a) => answer(id, self.tasks().and_then(|t| t.monitor_run(&a.id, name)).map(|_| Empty {})),
            Command::MonitorSecretSet(a) => answer(id, self.tasks().and_then(|t| t.monitor_secret_set(&a, name)).map(|_| Empty {})),
            // off this connection's thread: a fetch may take seconds, and the Desktop's other commands go on meanwhile
            Command::MonitorTest(a) => match self.tasks().cloned() {
                Err(e) => Response::from_error(id, e),
                Ok(t) => {
                    let (out, name) = (out.clone(), name.to_string());
                    std::thread::spawn(move || {
                        let items = t.monitor_test(&a, &name).map(|l| MonitorTestOk { items: l.into_iter().filter_map(|i| serde_json::to_value(i).ok()).collect() });
                        let _ = out.send(Frame::Res(answer(id, items)));
                    });
                    return;
                }
            },
            Command::MonitorWebhookSecret(a) => answer(id, self.tasks().and_then(|t| t.monitor_webhook_secret(&a, name))),
            Command::MonitorRuleApprove(a) => answer(id, self.tasks().and_then(|t| t.monitor_rule_approve(&a.id, a.approval_hash.as_deref(), name)).map(|monitor| HostMonitorOk { monitor })),
            // git in a large folder takes seconds: off this connection's thread too
            Command::ReviewRead(a) => match self.tasks().cloned() {
                Err(e) => Response::from_error(id, e),
                Ok(t) => {
                    let (out, name) = (out.clone(), name.to_string());
                    std::thread::spawn(move || drop(out.send(Frame::Res(answer(id, t.review_read(&a, &name))))));
                    return;
                }
            },
            Command::ReviewPrCreate(a) => match self.tasks().cloned() {
                Err(e) => Response::from_error(id, e),
                Ok(t) => {
                    let (out, name) = (out.clone(), name.to_string());
                    std::thread::spawn(move || drop(out.send(Frame::Res(answer(id, t.review_pr_create(&a, &name))))));
                    return;
                }
            },
            Command::ReviewDiff(a) => match self.tasks().cloned() {
                Err(e) => Response::from_error(id, e),
                Ok(t) => {
                    let (out, name) = (out.clone(), name.to_string());
                    std::thread::spawn(move || drop(out.send(Frame::Res(answer(id, t.review_diff(&a, &name))))));
                    return;
                }
            },
            Command::PhoneStatus(_) => answer(id, self.tasks().and_then(|t| t.phone_status(name))),
            Command::PhonePair(a) => answer(id, self.tasks().and_then(|t| t.phone_pair(&a.user_id, name))),
            Command::PhoneEnable(a) => answer(id, self.tasks().and_then(|t| t.phone_enable(a.enabled, name))),
            Command::PhoneProfileGet(_) => answer(id, self.tasks().and_then(|t| t.phone_profile_get(name))),
            Command::PhoneProfileSet(a) => answer(id, self.tasks().and_then(|t| t.phone_profile_set(&a, name))),
            Command::PhoneRevoke(_) => answer(id, self.tasks().and_then(|t| t.phone_revoke(name))),
            Command::PhoneWebStatus(_) => answer(id, self.tasks().and_then(|t| t.phone_web_status(name))),
            Command::PhoneWebEnable(a) => answer(id, self.tasks().and_then(|t| t.phone_web_enable(a.enabled, name))),
            Command::PhoneWebPair(_) => answer(id, self.tasks().and_then(|t| t.phone_web_pair(name))),
            Command::PhoneWebSet(a) => answer(id, self.tasks().and_then(|t| t.phone_web_set(&a, name))),
            Command::PhoneWebUnlock(_) => answer(id, self.tasks().and_then(|t| t.phone_web_unlock(name))),
            Command::PhoneWebRevoke(a) => answer(id, self.tasks().and_then(|t| t.phone_web_revoke(&a.device, name))),
            Command::DesktopProve(_) => Response::from_error(id, invalid("desktop.prove is answered before this")),
            Command::DesktopKeys(_) => answer(id, self.desktops_read(name).map(|keys| DesktopKeysOk { keys })),
            Command::DesktopKeyAccept(a) => answer(id, self.desktops_change(name, "desktop.key_accepted", &a.public_key, |d| super::desktops::accept(d, &a.public_key)).map(|keys| DesktopKeysOk { keys })),
            Command::DesktopKeyRemove(a) => answer(id, self.desktops_change(name, "desktop.key_removed", &a.public_key, |d| super::desktops::remove(d, &a.public_key)).map(|keys| DesktopKeysOk { keys })),
            // the record of a run (V3-6): files and the sweep, so off this connection's thread; the proven Desktop's alone
            Command::TranscriptGet(a) => match self.item_off(out, id, key, name, move |t, _| t.transcript_get(&a)) {
                None => return,
                Some(r) => r,
            },
            Command::TranscriptKeep(a) => match self.item_off(out, id, key, name, move |t, d| t.transcript_keep(&a, d)) {
                None => return,
                Some(r) => r,
            },
            // the Việc (IKE-305): the decider is the key this connection proved, which the host accepts now
            Command::ItemCreate(a) => match self.item_off(out, id, key, name, move |t, d| t.item_create(&a, d).map(|item| ItemOk { item })) {
                None => return,
                Some(r) => r,
            },
            Command::ItemGet(a) => answer(id, self.tasks().and_then(|t| Self::item_decider(key).and_then(|d| t.item_get(&a.id, &d))).map(|item| ItemOk { item })),
            Command::ItemList(a) => answer(id, self.tasks().and_then(|t| Self::item_decider(key).and_then(|d| t.item_page(&a, &d))).map(|(items, next)| ItemListOk { items, next })),
            Command::ItemEdit(a) => match self.item_off(out, id, key, name, move |t, d| t.item_edit(&a, d).map(|item| ItemOk { item })) {
                None => return,
                Some(r) => r,
            },
            Command::ItemMove(a) => match self.item_off(out, id, key, name, move |t, d| t.item_move_by(&a, d).map(|item| ItemOk { item })) {
                None => return,
                Some(r) => r,
            },
            Command::ItemClose(a) => match self.item_off(out, id, key, name, move |t, d| {
                t.item_close_by(&a.id, d, a.shown_status, a.shown_rev, a.unmet.as_deref()).map(|item| ItemOk { item })
            }) {
                None => return,
                Some(r) => r,
            },
            Command::ItemBlock(a) => match self.item_off(out, id, key, name, move |t, d| t.item_block(&a, d).map(|item| ItemOk { item })) {
                None => return,
                Some(r) => r,
            },
            Command::ItemLink(a) => match self.item_off(out, id, key, name, move |t, d| t.item_link(&a, d).map(|item| ItemOk { item })) {
                None => return,
                Some(r) => r,
            },
            Command::ItemUnlink(a) => match self.item_off(out, id, key, name, move |t, d| t.item_unlink(&a, d).map(|_| Empty {})) {
                None => return,
                Some(r) => r,
            },
            // the read model of a Việc (IKE-308, cap "item.view"): off this thread, so a poll never delays typing on the connection
            Command::ItemBoard(a) => match self.item_off(out, id, key, name, move |t, d| t.item_board(&a, d)) {
                None => return,
                Some(r) => r,
            },
            Command::ItemDetail(a) => match self.item_off(out, id, key, name, move |t, d| t.item_detail(&a.id, d)) {
                None => return,
                Some(r) => r,
            },
            // one events read of this connection at a time: it reads the log. The guard goes into the closure, so whatever ends the closure (an answer,
            // a refusal before the thread, a thread that could not start, a panic) clears the flag
            Command::ItemEvents(a) => {
                if events.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst).is_err() {
                    Response::from_error(id, invalid(&crate::lang::tr("một lần đọc sự kiện đang chạy; thử lại sau", "an events read is already running; try again")))
                } else {
                    let busy = Busy(events.clone());
                    match self.item_off(out, id, key, name, move |t, d| {
                        let _busy = busy;
                        t.item_events(&a, d)
                    }) {
                        None => return,
                        Some(r) => r,
                    }
                }
            }
            // the audit record (IKE-306, cap "audit"): verify reads the event log and may wait on the key store, so both are off this thread
            Command::AuditList(a) => match self.desk_off(out, id, name, move |t, who| t.audit_list(&a, who)) {
                None => return,
                Some(r) => r,
            },
            // the bot's read and the filter for its texts (IKE-514): the read may wait for the key store
            Command::BotRead(a) => match self.item_off(out, id, key, name, move |t, d| t.bot_read(&a, d)) {
                None => return,
                Some(r) => r,
            },
            Command::BotFilter(a) => match self.item_off(out, id, key, name, move |t, d| t.bot_filter(&a, d)) {
                None => return,
                Some(r) => r,
            },
            Command::BotCancel(a) => match self.item_off(out, id, key, name, move |t, d| t.bot_cancel(&a, d)) {
                None => return,
                // answered here, so no thread was made for it: nothing was stopped
                Some(mut r) => {
                    if let Some(e) = &mut r.error
                        && e.code == ErrorCode::Internal
                    {
                        e.code = ErrorCode::NotStopped;
                    }
                    r
                }
            },
            Command::AuditVerify(_) => match self.desk_off(out, id, name, move |t, who| t.audit_verify(who)) {
                None => return,
                Some(r) => r,
            },
            // V1-8: column rules. The decider is the key this connection proved; the approval may wait up to 5 s on the key store, so all five go off
            // this thread, as the Việc commands do
            Command::ColumnRuleList(a) => match self.item_off(out, id, key, name, move |t, d| t.column_rule_list(&a, d)) {
                None => return,
                Some(r) => r,
            },
            Command::ColumnRuleSave(a) => match self.item_off(out, id, key, name, move |t, d| t.column_rule_save(&a, d).map(|rule| ColumnRuleOk { rule })) {
                None => return,
                Some(r) => r,
            },
            Command::ColumnRuleApprove(a) => match self.item_off(out, id, key, name, move |t, d| t.column_rule_approve(&a, d).map(|rule| ColumnRuleOk { rule })) {
                None => return,
                Some(r) => r,
            },
            Command::ColumnRuleDisable(a) => match self.item_off(out, id, key, name, move |t, d| t.column_rule_disable(&a.id, d).map(|rule| ColumnRuleOk { rule })) {
                None => return,
                Some(r) => r,
            },
            Command::ColumnRuleDelete(a) => match self.item_off(out, id, key, name, move |t, d| t.column_rule_delete(&a.id, d).map(|_| Empty {})) {
                None => return,
                Some(r) => r,
            },
            // V4-1: check lists. A save may wait 45 s on the saved keys and 5 s on the audit key, and a read looks at repo folders
            Command::CheckList(a) => match self.item_off(out, id, key, name, move |t, d| t.check_list(&a, d)) {
                None => return,
                Some(r) => r,
            },
            Command::CheckSave(a) => match self.item_off(out, id, key, name, move |t, d| t.check_save(&a, d)) {
                None => return,
                Some(r) => r,
            },
            Command::CheckRun(a) => match self.item_off(out, id, key, name, move |t, d| t.check_run(&a, d)) {
                None => return,
                Some(r) => r,
            },
            Command::CheckStop(a) => match self.item_off(out, id, key, name, move |t, d| t.check_stop(&a, d)) {
                None => return,
                Some(r) => r,
            },
            Command::CheckGet(a) => match self.item_off(out, id, key, name, move |t, d| t.check_get(&a, d)) {
                None => return,
                Some(r) => r,
            },
            Command::CheckUnmet(a) => match self.item_off(out, id, key, name, move |t, d| t.check_unmet(&a, d)) {
                None => return,
                Some(r) => r,
            },
            Command::CheckResults(a) => {
                // before the answer is made, so that no change falls between the two; only for one who may ask
                if let (Ok(tasks), true) = (self.tasks(), Self::item_decider(key).is_ok()) {
                    tasks.checks_asked(client, &a.folder, || {
                        let (out, proven) = (out.clone(), proven.clone());
                        // a push has the role of its pull twin
                        Box::new(move |event| !proven.load(Ordering::SeqCst) || out.send(Frame::Evt(event)).is_ok())
                    });
                }
                match self.item_off(out, id, key, name, move |t, d| t.check_results(&a, d)) {
                    None => return,
                    Some(r) => r,
                }
            }
            // V3-2: a read of the store, off the connection's thread so a terminal's input is not held
            Command::AgentActivity(_) => match self.item_off(out, id, key, name, move |t, d| t.agent_activity(d)) {
                None => return,
                Some(r) => r,
            },
            // V2-1: the definition of a Role, the proven Desktop only; a save may wait on the key store, so it is answered off this thread
            Command::AgentDefList(_) => match self.item_off(out, id, key, name, move |t, d| t.agent_def_list(d)) {
                None => return,
                Some(r) => r,
            },
            Command::AgentDefSave(a) => match self.item_off(out, id, key, name, move |t, d| t.agent_def_save(&a, d).map(|agent| AgentDefOk { agent, fields: agent_fields() })) {
                None => return,
                Some(r) => r,
            },
            Command::AgentDefMove(a) => match self.item_off(out, id, key, name, move |t, d| t.agent_def_move(&a, d).map(|agent| AgentDefOk { agent, fields: agent_fields() })) {
                None => return,
                Some(r) => r,
            },
            // V2-3: the Đội and the departments, the proven Desktop only (the lists too); a save may wait on the key store
            Command::TeamList(_) => match self.item_off(out, id, key, name, move |t, d| t.team_list(d)) {
                None => return,
                Some(r) => r,
            },
            Command::TeamSave(a) => match self.item_off(out, id, key, name, move |t, d| t.team_save(&a, d).map(|team| TeamOk { team })) {
                None => return,
                Some(r) => r,
            },
            Command::TeamDelete(a) => match self.item_off(out, id, key, name, move |t, d| t.team_delete(&a, d).map(|_| Empty {})) {
                None => return,
                Some(r) => r,
            },
            Command::DepartmentList(_) => match self.item_off(out, id, key, name, move |t, d| t.department_list(d)) {
                None => return,
                Some(r) => r,
            },
            Command::DepartmentSave(a) => match self.item_off(out, id, key, name, move |t, d| t.department_save(&a, d).map(|department| DepartmentOk { department })) {
                None => return,
                Some(r) => r,
            },
            Command::DepartmentDelete(a) => match self.item_off(out, id, key, name, move |t, d| t.department_delete(&a, d).map(|_| Empty {})) {
                None => return,
                Some(r) => r,
            },
            // V2-4: the workflow uses, the proven Desktop only (the list too: a use holds the owner's folders); a save may wait on the key store
            Command::WorkflowUseList(_) => match self.item_off(out, id, key, name, move |t, d| t.workflow_use_list(d)) {
                None => return,
                Some(r) => r,
            },
            Command::WorkflowUseSave(a) => match self.item_off(out, id, key, name, move |t, d| t.workflow_use_save(&a, d).map(|workflow_use| WorkflowUseOk { workflow_use })) {
                None => return,
                Some(r) => r,
            },
            Command::WorkflowUseDelete(a) => match self.item_off(out, id, key, name, move |t, d| t.workflow_use_delete(&a, d).map(|_| Empty {})) {
                None => return,
                Some(r) => r,
            },
            Command::SandboxGet(_) => answer(id, self.tasks().and_then(|t| t.sandbox_get(name))),
            Command::SandboxSet(a) => answer(id, self.tasks().and_then(|t| t.sandbox_set(&a, name))),
            // V1-7: the kill switch. The channel comes from what the connection PROVED: `name` is `desktop` only after a proof, so an unproven
            // Desktop that stops is recorded as `cli`. The stop answers after the state is written and the sweep is begun (`sweeping`).
            Command::AutomaticGet(_) => answer(id, self.tasks().and_then(|t| t.automatic_get())),
            Command::AutomaticStop(_) => answer(id, self.tasks().and_then(|t| t.automatic_stop_spawned(if name == CLIENT_DESKTOP { Stopper::Desktop } else { Stopper::Cli }))),
            Command::AutomaticRearm(_) => answer(id, self.tasks().and_then(|t| t.automatic_rearm(name))),
            Command::SecretStore(a) => answer(id, self.tasks().and_then(|t| t.secret_store(&a, name))),
            Command::ApiRequestReject(a) => answer(id, self.tasks().and_then(|t| t.api_request_reject(&a.id, name)).map(|request| ApiRequestOk { request })),
            Command::RuntimeEvent(a) => answer(id, self.tasks().and_then(|t| t.runtime_event(&a)).map(|_| Empty {})),
            Command::TaskWatch(_) => match self.tasks() {
                Ok(tasks) => {
                    // Once per connection: a second ask would send every event twice. The key cannot be a session id.
                    if attached.insert(WATCHING.to_string()) {
                        let rx = tasks.watch();
                        let out = out.clone();
                        let closed = closed.clone();
                        let proven = proven.clone();
                        std::thread::spawn(move || loop {
                            match rx.recv_timeout(Duration::from_millis(300)) {
                                Ok(mut event) => {
                                    // a push has the role of its pull twin: `gate.list` is the Desktop's, so a gate goes without its push part
                                    // to a connection that is not the Desktop at this moment
                                    cut_push(&mut event, proven.load(Ordering::SeqCst));
                                    if out.send(Frame::Evt(event)).is_err() {
                                        break;
                                    }
                                }
                                // nothing to say: the connection may have ended meanwhile, and then so does this (and the writer it keeps open)
                                Err(mpsc::RecvTimeoutError::Timeout) if !closed.load(Ordering::Relaxed) => {}
                                Err(_) => break,
                            }
                        });
                    }
                    answer(id, Ok::<_, ErrorBody>(Empty {}))
                }
                Err(e) => Response::from_error(id, e),
            },
            Command::Spawn(a) => answer(id, self.host.spawn(&a)),
            Command::Write(a) => answer(id, self.host.write(&a.session, &a.data).map(|_| Empty {})),
            Command::Resize(a) => answer(id, self.host.resize(&a.session, a.cols, a.rows).map(|_| Empty {})),
            Command::Kill(a) => answer(id, self.host.kill(&a.session).map(|_| Empty {})),
            Command::List(_) => answer(id, Ok::<_, ErrorBody>(ListOk { sessions: self.host.list() })),
            Command::EventsTail(a) => answer(id, Ok::<_, ErrorBody>(EventsTailOk { events: self.log.tail(a.since_seq, a.limit.min(1000)) })),
            Command::EventsPage(a) => {
                // every file of the log is read (30 days, 200 MB: over half a second), so off the connection's thread: a terminal's
                // input is read on it
                let log = self.log.clone();
                // one scan at a time: a search asks again before an older one ended, and each holds a day's file
                static SCAN: Mutex<()> = Mutex::new(());
                let page = move |_: String| {
                    let _one = SCAN.lock().unwrap_or_else(|e| e.into_inner());
                    let search = a.search.trim().to_lowercase();
                    // the values only: every line has the same keys ("task", "title"), which would match every line
                    fn values(v: &serde_json::Value, out: &mut String) {
                        match v {
                            serde_json::Value::Object(m) => m.values().for_each(|x| values(x, out)),
                            serde_json::Value::Array(a) => a.iter().for_each(|x| values(x, out)),
                            serde_json::Value::String(s) => {
                                out.push_str(&s.to_lowercase());
                                out.push('\n');
                            }
                            serde_json::Value::Number(n) => {
                                out.push_str(&n.to_string());
                                out.push('\n');
                            }
                            _ => {}
                        }
                    }
                    let keep = |v: &serde_json::Value| {
                        let kind = v["type"].as_str().unwrap_or("");
                        if !a.kinds.is_empty() && !a.kinds.iter().any(|k| kind.starts_with(k.as_str())) {
                            return false;
                        }
                        let mut text = String::new();
                        // the ids of the line are not searched (they are in no old line, and a search is for what a reader sees); `data` is
                        match v {
                            serde_json::Value::Object(m) => m.iter().filter(|(k, _)| !super::eventlog::UNSEARCHED.contains(&k.as_str())).for_each(|(_, x)| values(x, &mut text)),
                            _ => values(v, &mut text),
                        }
                        search.is_empty() || text.contains(&search)
                    };
                    let (events, days, head) = log.page(a.after, a.before, a.limit.clamp(1, 1000), keep);
                    answer(id, Ok::<_, ErrorBody>(EventsPageOk { events, days: days.into_iter().map(|(day, cost_usd, runs)| DayCost { day, cost_usd, runs }).collect(), head }))
                };
                match off_thread(out, id, page, name) {
                    None => return,
                    Some(r) => r,
                }
            }
            Command::Detach(a) => {
                attached.remove(&a.session);
                // before the host is asked: also when it does not know the session any more
                backlogs.end(&a.session);
                answer(id, self.host.detach(&a.session, client).map(|_| Empty {}))
            }
            Command::Shutdown(a) => {
                *self.shutdown.lock().unwrap() = Some(a.mode);
                answer(id, Ok::<_, ErrorBody>(Empty {}))
            }
            Command::Seen(a) => {
                if let Some(backlog) = backlogs.get(&a.session) {
                    // the lock ends with the statement: the list's is never taken inside it
                    let fate = backlog.lock().unwrap().seen(a.n, Instant::now());
                    if fate != Fate::Live {
                        backlogs.leave(&a.session, &backlog);
                    }
                    if fate == Fate::Refused {
                        attached.remove(&a.session);
                        let _ = self.host.detach(&a.session, client);
                    }
                }
                answer(id, Ok::<_, ErrorBody>(Empty {}))
            }
            Command::Attach(a) => {
                // a new attach takes the place of the one before: what waited for that one is dropped
                backlogs.end(&a.session);
                let (tx, rx) = mpsc::channel();
                // counts what waits for the attach's thread, the replay too
                let behind = a.window.then(super::session::Behind::default);
                match self.host.attach_behind(&a.session, client, a.since_seq, a.answers_queries, tx, behind.clone()) {
                    Ok(ok) => {
                        attached.insert(a.session.clone());
                        // The answer goes first, then the replay and what follows: the events already wait in `rx`.
                        let _ = out.send(Frame::Res(Response::ok(id, &ok)));
                        let backlog = behind.map(|behind| (backlogs.open(&a.session, out.clone(), proven.clone()), behind));
                        let (out, proven, host, session, backlogs) = (out.clone(), proven.clone(), self.host.clone(), a.session.clone(), backlogs.clone());
                        std::thread::spawn(move || {
                            for event in rx {
                                if let Some((backlog, behind)) = &backlog {
                                    let cost = super::session::cost(&event);
                                    let fate = Backlog::feed(backlog, event, Instant::now());
                                    // taken only now: while a skip is read, the text still counts
                                    behind.fetch_sub(cost, Ordering::SeqCst);
                                    // after an exit its state still comes: the loop goes on
                                    if fate != Fate::Live {
                                        backlogs.leave(&session, backlog);
                                    }
                                    if fate == Fate::Refused {
                                        let _ = host.detach(&session, client);
                                        break;
                                    }
                                    continue;
                                }
                                // terminal output is the Desktop's: once this connection is not (its key was removed), the session is let go at the
                                // next event and nothing more is sent (IKE-277)
                                if !proven.load(Ordering::SeqCst) {
                                    let _ = host.detach(&session, client);
                                    break;
                                }
                                if out.send(Frame::Evt(event)).is_err() {
                                    break;
                                }
                            }
                        });
                        return;
                    }
                    Err(e) => Response::from_error(id, e),
                }
            }
        };
        let mut response = response;
        // what only the Desktop may do, refused to a Desktop that has not proved itself: said so, with the way out
        if let Some(e) = response.error.as_mut().filter(|e| name == CLIENT_UNPROVEN && e.code == ErrorCode::Forbidden) {
            e.message = "this Desktop is not accepted by this host yet: accept it in Settings › Agent of a Desktop the host knows".into();
        }
        let _ = out.send(Frame::Res(response));
    }
}

/// A push has the role of its pull twin: `gate.list` is the Desktop's, so a gate goes without its push part (title, body, commits) to a
/// connection that is not the Desktop at the moment of the push (IKE-277).
fn cut_push(event: &mut Event, proven: bool) {
    // and a run without the names of its checks (V4-4, C15)
    if let Event::TaskEvent { run: Some(run), .. } = event
        && !proven
    {
        run.failed_checks.clear();
    }
    if let Event::TaskEvent { gate: Some(g), .. } = event
        && !proven
    {
        g.push = None;
    }
}

/// The start of a Desktop's public key, as the log names it: enough to tell two apart.
fn key_short(key: &str) -> String {
    key.chars().take(12).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_gate_is_pushed_without_its_push_part_to_a_connection_that_is_not_the_desktop() {
        let task = || Box::new(serde_json::from_value::<Task>(serde_json::json!({ "id": "t", "title": "t", "prompt": "", "cwd": "/", "desired": "active", "observed": "new", "createdAt": "", "updatedAt": "" })).unwrap());
        let gate = || Box::new(Gate { passed_over: vec![], check_fix: None, id: "g".into(), task_id: "t".into(), kind: GateKind::Stage, state: GateState::Pending, execution: None, created_at: String::new(), decided_at: None, decided_by: None, run: None, stage: None, label: None, push: Some(PushGate { remote: "r".into(), branch: "b".into(), ..Default::default() }) });
        let event = || Event::TaskEvent { kind: "gate.created".into(), task: task(), execution: None, gate: Some(gate()), plan: None, run: None };
        let mut seen = event();
        cut_push(&mut seen, false);
        assert!(matches!(&seen, Event::TaskEvent { gate: Some(g), .. } if g.push.is_none() && g.id == "g"), "the gate stays, its push part goes");
        let run = || {
            let run: crate::host_proto::WorkflowRun = serde_json::from_value(serde_json::json!({ "id": "wr", "workflowId": "wf", "name": "n", "state": "failed", "taskId": "t", "ticket": "", "createdAt": "x", "decidedBy": "desktop", "stages": [], "trace": {}, "failedChecks": ["test"] })).unwrap();
            Event::TaskEvent { kind: "wfrun.failed".into(), task: task(), execution: None, gate: None, plan: None, run: Some(Box::new(run)) }
        };
        for (proven, names) in [(false, 0), (true, 1)] {
            let mut seen = run();
            cut_push(&mut seen, proven);
            assert!(matches!(&seen, Event::TaskEvent { run: Some(r), .. } if r.failed_checks.len() == names), "{proven}");
        }
        let mut desktop = event();
        cut_push(&mut desktop, true);
        assert!(matches!(&desktop, Event::TaskEvent { gate: Some(g), .. } if g.push.is_some()));
        let mut other = Event::Host { state: HostState::Stopping };
        cut_push(&mut other, false);
        assert!(matches!(other, Event::Host { .. }), "what is not a gate is as it was");
    }

    #[test]
    fn an_answer_too_large_for_a_frame_becomes_an_error_and_the_connection_goes_on() {
        let big = Response::ok(7, &serde_json::json!({ "text": "x".repeat(MAX_FRAME + 10) }));
        let mut wire = Vec::new();
        assert!(write_or_say_too_large(&mut wire, Frame::Res(big)), "the connection is not broken");
        assert!(write_or_say_too_large(&mut wire, Frame::Res(Response::ok(8, &Empty {}))));
        let mut r = std::io::Cursor::new(wire);
        let Some(Frame::Res(first)) = read_frame(&mut r).unwrap() else { panic!("no answer") };
        assert_eq!((first.id, first.ok, first.error.unwrap().code), (7, false, ErrorCode::Internal));
        let Some(Frame::Res(second)) = read_frame(&mut r).unwrap() else { panic!("no second answer") };
        assert_eq!((second.id, second.ok), (8, true), "what comes after is still written");
        // a push that is too large is dropped and nothing else is lost
        let mut none = Vec::new();
        let evt = Event::Output { session: "s".into(), seq: 0, end: 0, text: "x".repeat(MAX_FRAME + 10) };
        assert!(write_or_say_too_large(&mut none, Frame::Evt(evt)));
        assert!(none.is_empty());
    }

    /// A `Server` built straight over a copy of the old-shape log of `testdata/v0-2-old-log` (two day files, the newest ending in a line cut
    /// by a crash; no `lifecycle::start`, which appends `host.started`), and its folder. `tag` keeps tests that run together apart.
    fn over_old_log(tag: &str) -> (Arc<Server>, std::path::PathBuf) {
        use crate::host::{NoObserver, RING_BYTES};
        let src = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/host/testdata/v0-2-old-log/events");
        let d = std::env::temp_dir().join(format!("iketerm-oldlog-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("events")).unwrap();
        for e in std::fs::read_dir(&src).unwrap().flatten() {
            std::fs::copy(e.path(), d.join("events").join(e.file_name())).unwrap();
        }
        // the clock is the day of the newest file: with the real one the 30 days of retention would delete the fixture
        use chrono::TimeZone;
        let log = EventLog::open_with(&d.join("events"), 1, crate::host::eventlog::Limits::default(), Box::new(|| chrono::Local.with_ymd_and_hms(2026, 12, 10, 12, 0, 0).unwrap())).unwrap();
        (Server::new(Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)), log, Err("no tasks".into()), "t".into(), "t".into(), d.clone()), d)
    }

    /// One command to a server as the proven Desktop, and the data of its answer.
    fn ask(server: &Server, cmd: Command) -> serde_json::Value {
        let (tx, rx) = mpsc::channel();
        let (proven, closed) = (Arc::new(AtomicBool::new(true)), Arc::new(AtomicBool::new(false)));
        server.dispatch((1, CLIENT_DESKTOP, &proven, &Arc::default(), &Arc::default()), &tx, (&mut HashSet::new(), &Backlogs::default()), &closed, 1, cmd);
        let Ok(Frame::Res(r)) = rx.recv_timeout(Duration::from_secs(5)) else { panic!("no answer") };
        assert!(r.ok, "{:?}", r.error);
        r.data.unwrap()
    }

    /// IKE-419, with no program: `seen` opens the window of its backlog, and `detach` ends it though the host knows no such session.
    #[test]
    fn seen_opens_the_window_and_detach_ends_the_backlog() {
        let (server, d) = over_old_log("backlog");
        let ((tx, rx), backlogs, closed) = (mpsc::channel(), Backlogs::default(), Arc::new(AtomicBool::new(false)));
        let proven = Arc::new(AtomicBool::new(true));
        let backlog = backlogs.open("s", tx.clone(), proven.clone());
        let piece = "x".repeat(OUTPUT_CHUNK);
        for i in 0..16u64 {
            let seq = i * OUTPUT_CHUNK as u64;
            Backlog::feed(&backlog, Event::Output { session: "s".into(), seq, end: seq + OUTPUT_CHUNK as u64, text: piece.clone() }, Instant::now());
        }
        // (bytes of text, the newest mark)
        let taken = || {
            rx.try_iter().fold((0, None), |(text, mark), f| match f {
                Frame::Evt(Event::Output { text: t, .. }) => (text + t.len(), mark),
                Frame::Evt(Event::Mark { n, .. }) => (text, Some(n)),
                _ => (text, mark),
            })
        };
        let dispatch = |cmd| server.dispatch((1, CLIENT_DESKTOP, &proven, &Arc::default(), &Arc::default()), &tx, (&mut HashSet::new(), &backlogs), &closed, 1, cmd);
        let (first, mark) = taken();
        assert_eq!(first as u64, super::super::backlog::WINDOW);
        dispatch(Command::Seen(Seen { session: "s".into(), n: mark.expect("a mark") }));
        assert_eq!(taken().0, 16 * OUTPUT_CHUNK - first);
        dispatch(Command::Detach(SessionRef { session: "s".into() }));
        assert_eq!(backlogs.count(), 0);
        assert!(rx.try_iter().any(|f| matches!(f, Frame::Res(r) if !r.ok)), "the host has no such session");
        let _ = std::fs::remove_dir_all(&d);
    }

    fn page(after: Option<u64>, before: Option<u64>, limit: u32, kinds: &[&str], search: &str) -> Command {
        Command::EventsPage(EventsPage { after, before, limit, kinds: kinds.iter().map(|k| k.to_string()).collect(), search: search.into() })
    }

    /// The answers of `events.tail` and `events.page` to a fixed set of requests, by request name.
    fn old_log_answers() -> serde_json::Value {
        let (server, d) = over_old_log("answers");
        let out = serde_json::json!({
            "tail_all": ask(&server, Command::EventsTail(EventsTail { since_seq: 0, limit: 100 })),
            "tail_since_3_limit_2": ask(&server, Command::EventsTail(EventsTail { since_seq: 3, limit: 2 })),
            "tail_past_the_end": ask(&server, Command::EventsTail(EventsTail { since_seq: 12, limit: 100 })),
            "page_newest": ask(&server, page(None, None, 50, &[], "")),
            "page_before_9_limit_3": ask(&server, page(None, Some(9), 3, &[], "")),
            "page_after_2_limit_4": ask(&server, page(Some(2), None, 4, &[], "")),
            "page_kinds_execution": ask(&server, page(None, None, 50, &["execution."], "")),
            "page_search_ex_2": ask(&server, page(None, None, 50, &[], "ex-2")),
            "page_search_pid": ask(&server, page(None, None, 50, &[], "4202")),
            "page_search_none": ask(&server, page(None, None, 50, &[], "no-such-text")),
        });
        let _ = std::fs::remove_dir_all(&d);
        out
    }

    /// AC5a: on a log of old lines only, `events.tail` and `events.page` answer what the code before V0-2 answered (the stored file was made
    /// by that code), whole.
    #[test]
    fn events_tail_and_page_over_an_old_log_answer_what_the_code_before_ids_answered() {
        let now = old_log_answers();
        let stored = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/host/testdata/v0-2-old-log/answers.json");
        let then: serde_json::Value = serde_json::from_slice(&std::fs::read(&stored).unwrap()).unwrap();
        assert_eq!(now, then);
    }

    /// AC5c: `events.page` `search` looks at what it looked at before: the ids of a line (`id`, `hostUid`, `corr`, `cause`) are not searched, so
    /// a search for the text of one returns no line; an id inside `data` (`execution.id`) and the old fields (`host`, the pid) still match.
    #[test]
    fn a_search_does_not_look_at_the_ids_of_a_line_but_still_finds_the_text_of_the_old_fields() {
        let (server, d) = over_old_log("search");
        let cause = crate::host_proto::auth::new_uuid().unwrap();
        server.log.append_linked(Some("tab-9"), "execution.started", serde_json::json!({ "task": "tk-9", "execution": { "id": "ex-nested-9" } }), Some("needle-corr"), Some(&cause)).unwrap();
        let line = server.log.tail(12, 10).remove(0);
        let found = |text: &str| ask(&server, page(None, None, 50, &[], text))["events"].as_array().unwrap().iter().map(|e| e["seq"].as_u64().unwrap()).collect::<Vec<_>>();
        for id in [line["id"].as_str().unwrap(), server.log.host_uid(), "needle-corr", &cause, &line["id"].as_str().unwrap()[..13]] {
            assert!(found(id).is_empty(), "{id} is an id of the line: not searched");
        }
        assert_eq!(found("ex-nested-9"), [13], "an id inside data is still searched");
        assert_eq!(found("tab-9"), [13], "the session still matches");
        assert_eq!(found("4202"), [8, 9, 10, 11, 12], "host, the pid of the old lines, still matches and the new line (pid 1) does not");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// IKE-277: a connection looks at the list while the removal of its key is half done (the file written and `keys_gen` bumped, its flag not
    /// yet cleared): it comes back at once, as a reader, and the next removal is not left waiting on a lock it holds. A deadlock fails here.
    #[test]
    fn a_connection_that_looks_at_the_list_while_its_key_is_being_removed_comes_back_as_a_reader() {
        use crate::host::{NoObserver, RING_BYTES};
        let d = std::env::temp_dir().join(format!("iketerm-refresh-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let key = |k: &str| DesktopKeyInfo { public_key: k.into(), label: k.into(), accepted: true, added_at: "x".into() };
        // the file has been written without K1
        std::fs::write(d.join(super::super::desktops::LIST), serde_json::to_vec(&[key("K2")]).unwrap()).unwrap();
        let log = EventLog::open(&d.join("events"), 1).unwrap();
        let server = Server::new(Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)), log, Err("no tasks".into()), "t".into(), "t".into(), d.clone());
        server.keys_gen.fetch_add(1, Ordering::SeqCst);
        let mut st = Standing { name: CLIENT_DESKTOP.into(), waiting: None, proven_key: Arc::new(Mutex::new(Some("K1".into()))), seen_gen: 0, proven: Arc::new(AtomicBool::new(true)), hook: None, events: Arc::default() };
        let (tx, rx) = mpsc::channel();
        let s = server.clone();
        std::thread::spawn(move || {
            s.refresh(&mut st);
            let _ = tx.send(st);
        });
        let st = rx.recv_timeout(std::time::Duration::from_secs(10)).expect("refresh did not come back: it holds the key lock and asks for it again");
        assert!(matches!(st.role(), Role::Read { unproven: true }) && !st.proven.load(Ordering::SeqCst) && st.proven_key.lock().unwrap().is_none());
        let _ = std::fs::remove_dir_all(&d);
    }
}
