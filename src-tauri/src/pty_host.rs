//! The Desktop's side of the ikeTerm Host (P0, docs/p0-host-spec.md; Linear IKE-92). When terminals run through the host, `pty_spawn`,
//! `pty_write`, `pty_resize` and `pty_kill` are answered by it, and what it pushes comes back to the page as the same `pty-data:<id>`
//! and `pty-exit:<id>` events the page already listens to. There is no other way to run a terminal: with no host, they fail with the
//! reason, and the page offers to try again (`host_recover`).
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

/// The answer of `execution_run`: the run, as it always was, or `{ "waiting": PlaceWaiting }` when `canWait` was sent and there was no place.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(untagged)]
pub enum RunAnswer {
    Run(Box<Execution>),
    Waits { waiting: PlaceWaiting },
}

/// A connection to a running host, and what the page needs of it. Independent of Tauri, so tests drive it directly.
pub struct LinkCore {
    client: Arc<HostClient>,
    /// `local`, or the id of a remote host (Phase 5): every push this link makes says which host it is from.
    host_id: String,
    emit: Arc<dyn Emit>,
    /// Where each session's output has reached for this app, to attach again from there (W6).
    seq: Mutex<HashMap<String, u64>>,
    lost: AtomicBool,
    /// The page has a terminal (xterm.js) that answers the questions programs ask. False only where nothing does, in tests.
    answers_queries: bool,
    /// The host understands the Task commands (its `hello` lists the cap). An older host would drop a command it does not know.
    tasks: bool,
    /// The host runs Executions through runtimes (its `hello` lists the cap), and the ones it names: an older host would drop `runtime.event`
    /// and an `execution.start` it cannot serve.
    runtimes: Vec<String>,
    /// The host holds Grants, Gates and Plans (its `hello` lists the cap `delegation`). A host without it ignores a `grant` it is sent, and
    /// would run the Task with no ceiling, so a Grant is never sent to one.
    delegation: bool,
    /// The host holds roles, workflows and their runs (its `hello` lists the cap `workflows`).
    workflows: bool,
    /// The host takes a Việc id in `wfrun.start` and links the run's root to it (cap `wfrun.item`): an older host refuses a field it does not know.
    item_start: bool,
    /// The host knows `extension.*` (cap `extensions`): an older one would end the link on a command it cannot read.
    extensions: bool,
    /// The host opens the local HTTP API and knows `api.*` (cap `api`, the host of this machine only).
    api: bool,
    /// The host runs the phone bot and knows `phone.*` (cap `phone`): a host of the release before has the API and not this.
    phone: bool,
    /// The host knows `phone.profile_*` (cap `phone.approve`): the release before had the phone bot and no profile.
    phone_approve: bool,
    /// The host serves the phone page and knows `phone_web.*` (cap `phone.web`).
    phone_web: bool,
    /// The change of the page's language this host last answered Ok to (`PageLang`); 0 is none.
    said: Mutex<u64>,
}

/// What of this machine's environment is not sent to a remote host: the variables set and removed, and the Claude account (a path here).
/// The remote host runs with its own environment and the account logged in there (docs/p5-remote-host-spec.md 4.5).
fn without_local(env: &mut std::collections::BTreeMap<String, String>, env_remove: &mut Vec<String>, account: &mut Option<String>) {
    env.clear();
    env_remove.clear();
    *account = None;
}

/// The id of the host of this machine, in `LinkCore::host_id` and in the `hostId` the page sends.
pub const LOCAL: &str = "local";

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

/// An error of one of the 14 Việc commands, as the page gets it (IKE-308, docs/v1-3-read-model-spec.md 9.6): the code beside the message, so the
/// page tells "the Việc changed" from "refused" without matching on text. `code` is the host's `ErrorCode` in its wire form (`exists`, `forbidden`,
/// `invalid_args`, `not_found`, `internal`, ...), or one of the Desktop's own: `host_too_old` (the host lacks the cap), `not_local` (a remote host
/// was named), `no_host` (no host, or the link is lost), `proto_mismatch`. `failed()` stays as it is for every other command: their callers expect text.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HostError {
    pub code: String,
    pub message: String,
}

fn code_of(c: ErrorCode) -> String {
    serde_json::to_value(c).ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_else(|| "internal".into())
}

fn host_error(code: &str, message: String) -> HostError {
    HostError { code: code.into(), message }
}

/// One entry of `graph.list`. One that cannot be read is listed as the host lists a row it cannot read (its id, its name, no stage), so it
/// can still be deleted; with no id there is nothing to list.
fn graph_entry(v: &Value) -> Option<WorkflowSummary> {
    serde_json::from_value(v.clone()).ok().or_else(|| {
        let id = v["id"].as_str()?.to_string();
        let name = v["name"].as_str().unwrap_or(&id).to_string();
        let extension = v["extension"].as_str().map(str::to_string);
        Some(WorkflowSummary { id, name, description: String::new(), stages: 0, steps: 0, builtin: false, extension })
    })
}

/// `failed` that keeps the host's code. A host of another protocol keeps the explanation `failed` gives.
fn coded(e: crate::host::client::ClientError) -> HostError {
    use crate::host::client::ClientError::*;
    match e {
        NoHost(m) | Io(m) => host_error("no_host", m),
        Rejected(b) if b.code == ErrorCode::ProtoMismatch => HostError { code: code_of(b.code), message: failed(Rejected(b)) },
        Rejected(b) | Failed(b) => HostError { code: code_of(b.code), message: b.message },
    }
}

fn not_local() -> HostError {
    host_error("not_local", crate::lang::tr("Việc chỉ có trên host của máy này", "Việc are kept by this machine's host only"))
}

/// The words of a refused `api.request_approve` whose run names a workflow use (V2-4): a host with `teams` and no `workflow_uses` would drop the link on
/// the new key, and the host's own `Forbidden` says the same.
fn request_no_use() -> String {
    crate::lang::tr(
        "một yêu cầu không mang cách dùng quy trình; hãy chạy từ cách dùng ở Desktop",
        "a request does not carry a workflow use; start from the use at the Desktop",
    )
}

/// What a refused `api.request_approve` says when its run names a Việc (the host's words).
fn request_no_viec() -> String {
    crate::lang::tr("một yêu cầu không mang Việc", "a request does not carry a Việc")
}

/// A call that names a host other than this machine's sends no frame and never makes a link to that host.
fn local_only(host_id: Option<&str>) -> Result<(), HostError> {
    match host_id {
        None | Some("") | Some(LOCAL) => Ok(()),
        Some(_) => Err(not_local()),
    }
}

/// The files whose removal lets a Desktop that cannot prove itself to its host of this machine start again (docs/desktop-identity-spec.md
/// section 9): the list of Desktops, and for a key that is damaged also the key (a damaged key is never replaced). Empty when the state is
/// not one of those.
pub fn reset_files(dir: &std::path::Path, state: &str) -> Vec<String> {
    let list = dir.join(crate::host::desktops::LIST);
    let key = dir.join(crate::host_proto::proof::KEYS_DIR).join("local.key");
    let files: Vec<&std::path::Path> = match state {
        "waiting" | "nokey" => vec![&list],
        "failed" => vec![&list, &key],
        _ => vec![],
    };
    files.iter().map(|f| f.to_string_lossy().into_owned()).collect()
}

/// How long output of a session is held, from the first piece held (IKE-415, docs/terminal-output-spec.md 4).
const GROUP_FOR: Duration = Duration::from_millis(8);
/// The text one event carries at most, unless a single piece from the host is longer.
const GROUP_MAX: usize = 256 * 1024;

#[derive(Default)]
struct Group {
    /// When output of this session last left.
    sent: Option<Instant>,
    /// When the first piece held came; `None`: nothing is held.
    since: Option<Instant>,
    /// The text held, from `seq` to `end`.
    text: String,
    seq: u64,
    end: u64,
}

impl Group {
    /// What is held, as one event.
    fn release(&mut self, session: &str, now: Instant) -> Option<Event> {
        self.since.take()?;
        self.sent = Some(now);
        Some(Event::Output { session: session.to_string(), seq: self.seq, end: self.end, text: std::mem::take(&mut self.text) })
    }
}

/// Groups the output of each session: every event of the page is a script of its own, and a flood of small pieces is thousands of them. A
/// piece after a quiet moment leaves at once, so typing is not delayed. It reads no clock: each call is told the time.
#[derive(Default)]
struct Grouper(HashMap<String, Group>);

impl Grouper {
    /// What may leave, in order, now that `event` has come. Everything but output lets all held text out before it.
    fn take(&mut self, event: Event, now: Instant) -> Vec<Event> {
        let Event::Output { session, seq, end, text } = event else {
            let mut out = self.flush(now);
            if let Event::Exit { session, .. } = &event {
                self.0.remove(session);
            }
            out.push(event);
            return out;
        };
        let group = self.0.entry(session.clone()).or_default();
        let mut out = Vec::new();
        if group.text.len() + text.len() > GROUP_MAX {
            out.extend(group.release(&session, now));
        }
        if group.since.is_some() {
            group.text.push_str(&text);
            group.end = end;
        } else if group.sent.is_none_or(|at| now.duration_since(at) >= GROUP_FOR) {
            group.sent = Some(now);
            out.push(Event::Output { session, seq, end, text });
        } else {
            (group.since, group.text, group.seq, group.end) = (Some(now), text, seq, end);
        }
        out
    }

    /// What has been held for `GROUP_FOR`.
    fn due(&mut self, now: Instant) -> Vec<Event> {
        let out = self.0.iter_mut().filter(|(_, g)| g.since.is_some_and(|at| now.duration_since(at) >= GROUP_FOR)).filter_map(|(s, g)| g.release(s, now)).collect();
        // a session with nothing held and nothing just sent is as one never seen: its record goes, so a closed tab leaves none
        self.0.retain(|_, g| g.since.is_some() || g.sent.is_some_and(|at| now.duration_since(at) < GROUP_FOR));
        out
    }

    fn flush(&mut self, now: Instant) -> Vec<Event> {
        self.0.iter_mut().filter_map(|(s, g)| g.release(s, now)).collect()
    }

    /// How long to wait for the next event: until the first held text is due.
    fn wait(&self, now: Instant) -> Duration {
        let due = self.0.values().filter_map(|g| g.since).min().map(|at| (at + GROUP_FOR).saturating_duration_since(now));
        due.unwrap_or(Duration::from_millis(500))
    }
}

/// What a refused terminal command says (IKE-277, docs/h5-host-roles-spec.md 8.6).
pub fn not_accepted_text() -> String {
    crate::lang::tr("Desktop này chưa được host nhận: xem Cài đặt › Agent, mục Desktop được nhận.", "This Desktop is not accepted by the host yet: see Settings › Agent, Accepted Desktops.")
}

/// The wait for an answer the host measures a folder for (10.5).
const MEASURED: Duration = Duration::from_secs(75);

/// How long `bot.read` and `bot.filter` are waited for.
const BOT_WAIT: Duration = Duration::from_secs(90);

impl LinkCore {
    /// Takes the connection to this machine's host and starts reading what the host pushes.
    pub fn start(client: HostClient, emit: Arc<dyn Emit>, answers_queries: bool) -> Arc<LinkCore> {
        let core = Self::build(Arc::new(client), LOCAL.into(), emit, answers_queries);
        let c = core.clone();
        std::thread::spawn(move || c.pump());
        core
    }

    /// The link to a remote host, over a connection a `Remote` keeps (it reads the pushes, so there is no reader thread here, and each is given
    /// to `handle`). A remote host runs no terminals: nothing answers a program's questions.
    pub fn over(client: Arc<HostClient>, host_id: &str, emit: Arc<dyn Emit>) -> Arc<LinkCore> {
        Self::build(client, host_id.into(), emit, false)
    }

    fn build(client: Arc<HostClient>, host_id: String, emit: Arc<dyn Emit>, answers_queries: bool) -> Arc<LinkCore> {
        let tasks = client.hello.caps.iter().any(|c| c == CAP_TASKS);
        // From now on the host pushes each change to a Task as it happens (`task-event`). Without the answer, Tasks still work by asking.
        if tasks {
            let _ = client.call::<Empty>(Command::TaskWatch(Empty {}));
        }
        let runtimes = if client.hello.caps.iter().any(|c| c == CAP_RUNTIME) { client.hello.runtimes.clone() } else { vec![] };
        let delegation = tasks && client.hello.caps.iter().any(|c| c == CAP_DELEGATION);
        let workflows = tasks && client.hello.caps.iter().any(|c| c == CAP_WORKFLOWS);
        let item_start = workflows && client.hello.caps.iter().any(|c| c == CAP_WFRUN_ITEM);
        let extensions = workflows && client.hello.caps.iter().any(|c| c == CAP_EXTENSIONS);
        let api = tasks && client.hello.caps.iter().any(|c| c == CAP_API);
        let phone = tasks && client.hello.caps.iter().any(|c| c == CAP_PHONE);
        let phone_approve = phone && client.hello.caps.iter().any(|c| c == CAP_PHONE_APPROVE);
        let phone_web = phone && client.hello.caps.iter().any(|c| c == CAP_PHONE_WEB);
        Arc::new(LinkCore { client, host_id, emit, said: Mutex::new(0), seq: Mutex::new(HashMap::new()), lost: AtomicBool::new(false), answers_queries, tasks, runtimes, delegation, workflows, item_start, extensions, api, phone, phone_approve, phone_web })
    }

    fn remote(&self) -> bool {
        self.host_id != LOCAL
    }

    /// Tells this host the language its texts should be in, when it has the command and has not answered for this change of it. A change
    /// is counted, not the word compared: after a call with no answer nobody knows what the host has. `said` is held over the read and the
    /// send, so the last frame a host gets is the last language. Waits for the host: never called on the main thread.
    pub fn say_language(&self, lang: &Mutex<PageLang>) {
        // what `call` waits
        self.say_language_within(lang, Duration::from_secs(20));
    }

    fn say_language_within(&self, lang: &Mutex<PageLang>, wait: Duration) {
        if !self.client.hello.caps.iter().any(|c| c == CAP_LANGUAGE) {
            return;
        }
        let mut said = self.said.lock().unwrap_or_else(|e| e.into_inner());
        let (Some(now), change) = *lang.lock().unwrap_or_else(|e| e.into_inner()) else { return };
        if *said == change {
            return;
        }
        // refused (a Desktop not accepted yet), late or lost: `said` stays, and the next switch or status says it again
        if self.client.call_within::<Empty>(Command::LanguageSet(LanguageSet { lang: now.into() }), wait).is_ok() {
            *said = change;
        }
    }

    /// What this host pushes, to the page: output and exits and state of a terminal, and every change to a Task.
    pub fn handle(&self, event: Event) {
        // A remote host runs no terminals: what it pushes about one is dropped, so a hostile host cannot make this side keep a record per name.
        if self.remote() && matches!(event, Event::Output { .. } | Event::Exit { .. } | Event::State { .. } | Event::Mark { .. } | Event::Skipped { .. }) {
            return;
        }
        match event {
            Event::Output { session, end, text, .. } => {
                self.seq.lock().unwrap().insert(session.clone(), end);
                self.emit.emit(&format!("pty-data:{session}"), Value::String(text));
            }
            Event::Exit { session, .. } => self.emit.emit(&format!("pty-exit:{session}"), Value::Null),
            Event::Mark { session, n } => self.emit.emit(&format!("pty-mark:{session}"), json!(n)),
            Event::Skipped { session, end, bytes, state, .. } => {
                self.seq.lock().unwrap().insert(session.clone(), end);
                self.emit.emit(&format!("pty-skipped:{session}"), json!({ "bytes": bytes, "state": state }));
            }
            Event::State { session, desired, observed } => self.emit.emit(&format!("pty-state:{session}"), json!({ "desired": desired, "observed": observed })),
            // A remote host that stops is told by the connection ending (`host-state`).
            Event::Host { .. } if !self.remote() => self.emit.emit("host-stopping", Value::Null),
            Event::Host { .. } => {}
            // the page compares the folder with the one it asked about, so it is passed on as it came
            Event::Checks { folder } => self.emit.emit("checks-changed", json!({ "hostId": self.host_id, "folder": folder })),
            Event::TaskEvent { kind, task, execution, gate, plan, run } => {
                self.emit.emit("task-event", json!({ "hostId": self.host_id, "kind": kind, "task": task, "execution": execution, "gate": gate, "plan": plan, "run": run }))
            }
        }
    }

    /// The connection ended: nothing more is sent through this link.
    pub fn mark_lost(&self) {
        self.lost.store(true, Ordering::Relaxed);
    }

    /// Reads what this machine's host pushes until the connection ends, output grouped (`Grouper`).
    fn pump(self: Arc<Self>) {
        let mut groups = Grouper::default();
        let send = |events: Vec<Event>| events.into_iter().for_each(|e| self.handle(e));
        loop {
            match self.client.recv_event(groups.wait(Instant::now())) {
                Ok(event) => send(groups.take(event, Instant::now())),
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                    // after a failed write the reader may still be delivering: what is on its way is taken first
                    while let Ok(event) = self.client.recv_event(Duration::from_millis(500)) {
                        send(groups.take(event, Instant::now()));
                    }
                    // the text held leaves before the page hears that the host is gone
                    send(groups.flush(Instant::now()));
                    self.mark_lost();
                    // a remote host's link says so through `host-state`; `host-lost` is this machine's host, whose loss the banner recovers
                    if !self.remote() {
                        let sessions: Vec<String> = self.seq.lock().unwrap().keys().cloned().collect();
                        self.emit.emit("host-lost", json!({ "hostId": self.host_id, "sessions": sessions }));
                    }
                    return;
                }
            }
            // after every return: a session that floods does not hold back another's
            send(groups.due(Instant::now()));
        }
    }

    pub fn has_tasks(&self) -> bool {
        self.tasks
    }

    pub fn has_delegation(&self) -> bool {
        self.delegation
    }

    pub fn has_workflows(&self) -> bool {
        self.workflows
    }

    pub fn has_item_start(&self) -> bool {
        self.item_start
    }

    /// The host lists the cap `column_rules` (V1-8).
    pub fn has_column_rules(&self) -> bool {
        self.lists(CAP_COLUMN_RULES)
    }
    /// The system the host said it runs on; `None`: a host before the field.
    fn host_os(&self) -> Option<String> {
        self.client.hello.os.clone()
    }

    /// The host's `hello` lists this cap.
    fn lists(&self, cap: &str) -> bool {
        self.client.hello.caps.iter().any(|c| c == cap)
    }

    pub fn has_api(&self) -> bool {
        self.api
    }

    fn phone_approved(&self) -> Result<&HostClient, String> {
        if self.phone_approve && !self.remote() {
            Ok(&self.client)
        } else {
            Err(crate::lang::tr(
                "host này chưa cho điện thoại duyệt việc; dừng các terminal rồi mở lại ikeTerm để chạy host mới",
                "this host does not let the phone approve work; stop the terminals and open ikeTerm again to run a new host",
            ))
        }
    }

    /// Where this Desktop stands with the host (IKE-203), and the host's list of Desktops when it is one of them.
    /// `data_dir`: the data folder of this machine's host, to name the files that recover a Desktop that cannot prove itself.
    pub fn desktop_status(&self, data_dir: Option<&std::path::Path>) -> DesktopStatus {
        use crate::host::client::Proof;
        let asks = self.client.hello.caps.iter().any(|c| c == CAP_DESKTOP_PROOF);
        let (state, message) = match &self.client.proof {
            _ if !asks => ("trusted", None),
            Proof::Accepted => ("accepted", None),
            // accepted since it connected: the host lets this connection in at its next command
            Proof::Waiting if self.client.call::<DesktopKeysOk>(Command::DesktopKeys(Empty {})).is_ok() => ("accepted", None),
            Proof::Waiting => ("waiting", None),
            Proof::Failed(m) => ("failed", Some(m.clone())),
            Proof::NotAsked => ("nokey", None),
        };
        let keys = if state == "accepted" { self.client.call::<DesktopKeysOk>(Command::DesktopKeys(Empty {})).map(|k| k.keys).unwrap_or_default() } else { vec![] };
        let roles = self.client.hello.caps.iter().any(|c| c == CAP_ROLES);
        let local = !self.remote();
        let host_pid = local.then_some(self.client.hello.pid);
        let reset_files = if local { data_dir.map(|d| reset_files(d, state)).unwrap_or_default() } else { vec![] };
        DesktopStatus { state, message, keys, me: None, roles, host_pid, reset_files }
    }
    pub fn desktop_key_change(&self, public_key: String, accept: bool) -> Result<Vec<DesktopKeyInfo>, String> {
        let a = DesktopKeyRef { public_key };
        self.client.call::<DesktopKeysOk>(if accept { Command::DesktopKeyAccept(a) } else { Command::DesktopKeyRemove(a) }).map(|k| k.keys).map_err(failed)
    }

    /// None: a host before IKE-197, which has no timeline.
    pub fn events_page(&self, a: EventsPage) -> Result<Option<EventsPageOk>, String> {
        self.check()?;
        if !self.client.hello.caps.iter().any(|c| c == CAP_EVENTS_PAGE) {
            return Ok(None);
        }
        self.client.call::<EventsPageOk>(Command::EventsPage(a)).map(Some).map_err(failed)
    }

    /// None: a host before IKE-202, which fences no run.
    pub fn sandbox_get(&self) -> Result<Option<SandboxState>, String> {
        let client = self.tasks()?;
        if !client.hello.caps.iter().any(|c| c == CAP_SANDBOX) {
            return Ok(None);
        }
        client.call::<SandboxState>(Command::SandboxGet(Empty {})).map(Some).map_err(failed)
    }
    /// Where the host keeps its tokens (IKE-276). None: a host of a release before it, which keeps them in a file. `retry` also clears this
    /// app process's own mark, which is the same store as the host's on this machine.
    pub fn secret_store(&self, a: SecretStoreArgs) -> Result<Option<SecretStoreState>, String> {
        if a.retry {
            crate::keychain::retry();
        }
        let client = self.tasks()?;
        if !client.hello.caps.iter().any(|c| c == CAP_SECRETS) {
            return Ok(None);
        }
        client.call::<SecretStoreState>(Command::SecretStore(a)).map(Some).map_err(failed)
    }
    /// The kill switch's state (V1-7). None: a host with no stop, which cannot be stopped by a token and shows no banner; no frame is sent to it.
    pub fn automatic_get(&self) -> Result<Option<AutomaticState>, String> {
        let client = self.tasks()?;
        if !client.hello.caps.iter().any(|c| c == CAP_AUTOMATIC_STOP) {
            return Ok(None);
        }
        client.call::<AutomaticState>(Command::AutomaticGet(Empty {})).map(Some).map_err(failed)
    }

    /// The Desktop's own stop. The host answers before its sweep ends, so this waits up to the 120 s of the command line, not the usual 20.
    pub fn automatic_stop(&self) -> Result<AutomaticStopOk, String> {
        let client = self.automatic_capable()?;
        client.call_within::<AutomaticStopOk>(Command::AutomaticStop(Empty {}), std::time::Duration::from_secs(120)).map_err(failed)
    }

    /// Lifts the stop: the host's refusal text comes back as it is (the audit key's own words, or the count of runs it could not end).
    pub fn automatic_rearm(&self) -> Result<AutomaticState, String> {
        let client = self.automatic_capable()?;
        // the host sweeps once more before it answers, so it waits as long as the stop does
        client.call_within::<AutomaticState>(Command::AutomaticRearm(Empty {}), std::time::Duration::from_secs(120)).map_err(failed)
    }

    fn automatic_capable(&self) -> Result<&HostClient, String> {
        let client = self.tasks()?;
        if client.hello.caps.iter().any(|c| c == CAP_AUTOMATIC_STOP) {
            return Ok(client);
        }
        Err(crate::lang::tr(
            "host này chưa có công tắc dừng; dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới",
            "this host has no stop switch; stop its terminals and open ikeTerm again to use the new host",
        ))
    }

    pub fn sandbox_set(&self, a: SandboxSet) -> Result<SandboxState, String> {
        let client = self.tasks()?;
        if !client.hello.caps.iter().any(|c| c == CAP_SANDBOX) {
            return Err(crate::lang::tr(
                "host này chưa có sandbox; dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới",
                "this host has no sandbox; stop its terminals and open ikeTerm again to use the new host",
            ));
        }
        client.call::<SandboxState>(Command::SandboxSet(a)).map_err(failed)
    }

    fn phone_webbed(&self) -> Result<&HostClient, String> {
        if self.phone_web && !self.remote() {
            Ok(&self.client)
        } else {
            Err(crate::lang::tr(
                "host này chưa có trang điện thoại; dừng các terminal rồi mở lại ikeTerm để chạy host mới",
                "this host has no phone page; stop the terminals and open ikeTerm again to run a new host",
            ))
        }
    }

    fn phoned(&self) -> Result<&HostClient, String> {
        if self.phone && !self.remote() {
            Ok(&self.client)
        } else {
            Err(crate::lang::tr(
                "host này chưa có bot điện thoại; dừng các terminal rồi mở lại ikeTerm để chạy host mới",
                "this host has no phone bot; stop the terminals and open ikeTerm again to run a new host",
            ))
        }
    }

    /// The queue of proposals: every host that knows `queue`, and this machine's before it (which had it with the API).
    fn queued(&self) -> Result<&HostClient, String> {
        self.check()?;
        let caps = &self.client.hello.caps;
        if caps.iter().any(|c| c == CAP_QUEUE) || (self.api && !self.remote()) {
            Ok(&self.client)
        } else {
            Err(crate::lang::tr(
                "host này chưa có hàng chờ đề xuất; dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới",
                "this host has no proposal queue yet; stop its terminals and open ikeTerm again to use the new host",
            ))
        }
    }
    /// A task's pull request (IKE-199): a host that knows `review`.
    fn reviewed(&self) -> Result<&HostClient, String> {
        self.check()?;
        if self.client.hello.caps.iter().any(|c| c == CAP_REVIEW) {
            Ok(&self.client)
        } else {
            Err(crate::lang::tr(
                "host này chưa đọc được thay đổi của task; dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới",
                "this host cannot read a task's changes yet; stop its terminals and open ikeTerm again to use the new host",
            ))
        }
    }
    pub fn review_read(&self, task: String, base: Option<String>) -> Result<ReviewOk, String> {
        self.reviewed()?.call::<ReviewOk>(Command::ReviewRead(ReviewRead { task, base })).map_err(failed)
    }
    pub fn review_diff(&self, a: ReviewDiff) -> Result<String, String> {
        self.reviewed()?.call::<ReviewDiffOk>(Command::ReviewDiff(a)).map(|o| o.diff).map_err(failed)
    }
    /// A commit hook, a push and `gh` each have minutes on the host: the answer is waited for longer than their sum.
    pub fn review_pr_create(&self, a: ReviewPrCreate) -> Result<ReviewPrOk, String> {
        self.reviewed()?.call_within::<ReviewPrOk>(Command::ReviewPrCreate(a), std::time::Duration::from_secs(600)).map_err(failed)
    }
    /// Monitors the host runs itself (IKE-209): a host that knows `monitors`.
    fn monitored(&self) -> Result<&HostClient, String> {
        self.check()?;
        if self.client.hello.caps.iter().any(|c| c == CAP_MONITORS) {
            Ok(&self.client)
        } else {
            Err(crate::lang::tr(
                "host này chưa chạy được monitor; dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới",
                "this host cannot run monitors yet; stop its terminals and open ikeTerm again to use the new host",
            ))
        }
    }
    pub fn monitor_list(&self) -> Result<Vec<HostMonitor>, String> {
        self.monitored()?.call::<HostMonitorsOk>(Command::MonitorList(Empty {})).map(|o| o.monitors).map_err(failed)
    }
    pub fn monitor_save(&self, m: HostMonitor) -> Result<HostMonitor, String> {
        self.monitored()?.call::<HostMonitorOk>(Command::MonitorSave(m)).map(|o| o.monitor).map_err(failed)
    }
    pub fn monitor_delete(&self, id: &str) -> Result<(), String> {
        self.monitored()?.call::<Empty>(Command::MonitorDelete(IdRef { id: id.to_string() })).map(|_| ()).map_err(failed)
    }
    pub fn monitor_run(&self, id: &str) -> Result<(), String> {
        self.monitored()?.call::<Empty>(Command::MonitorRun(IdRef { id: id.to_string() })).map(|_| ()).map_err(failed)
    }
    pub fn monitor_test(&self, m: HostMonitor) -> Result<Vec<Value>, String> {
        self.monitored()?.call::<MonitorTestOk>(Command::MonitorTest(m)).map(|o| o.items).map_err(failed)
    }
    /// A monitor's webhook secret (IKE-200): kept on a host that knows `webhook`; one it made comes back once.
    pub fn monitor_webhook_secret(&self, id: String, value: Option<String>) -> Result<Option<String>, String> {
        let c = self.monitored()?;
        if !c.hello.caps.iter().any(|x| x == CAP_WEBHOOK) {
            return Err(crate::lang::tr(
                "host này chưa nhận được webhook; dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới",
                "this host cannot take webhooks yet; stop its terminals and open ikeTerm again to use the new host",
            ));
        }
        c.call::<MonitorWebhookSecretOk>(Command::MonitorWebhookSecret(MonitorWebhookSecret { id, value })).map(|o| o.made).map_err(failed)
    }
    /// `approval_hash` goes out only when the `hello` of this host lists `monitor_rule_hash` (V2-2): an older host would approve without comparing it,
    /// so the field is left out there and the frame is the id alone, as an older Desktop sends it. A remote host's own `hello` decides.
    pub fn monitor_rule_approve(&self, id: &str, approval_hash: Option<String>) -> Result<HostMonitor, String> {
        let c = self.monitored()?;
        let approval_hash = approval_hash.filter(|_| c.hello.caps.iter().any(|x| x == CAP_MONITOR_RULE_HASH));
        c.call::<HostMonitorOk>(Command::MonitorRuleApprove(MonitorApprove { id: id.to_string(), approval_hash })).map(|o| o.monitor).map_err(failed)
    }
    /// A token of this machine, sent to a remote host as the user confirmed. This machine's host reads the same data folder: nothing to send.
    pub fn monitor_secret_push(&self, dir: &Path, name: &str) -> Result<(), String> {
        // only a tracker's token leaves this machine, checked before it is read: the phone bot's is in the same store
        if !crate::fetch::known_secret(name) {
            return Err(crate::lang::tr(format!("{name} không phải token của tracker"), format!("{name} is not a tracker's token")));
        }
        let client = self.monitored()?;
        if !self.remote() {
            return Ok(());
        }
        let value = crate::keychain::get(dir, name)?.ok_or_else(|| crate::lang::tr(format!("Máy này chưa lưu token {name}"), format!("this machine has no token {name}")))?;
        client.call::<Empty>(Command::MonitorSecretSet(MonitorSecret { name: name.to_string(), value })).map(|_| ()).map_err(failed)
    }
    fn apied(&self) -> Result<&HostClient, String> {
        if self.api && !self.remote() {
            Ok(&self.client)
        } else {
            Err(crate::lang::tr(
                "host này chưa mở API cục bộ; dừng các terminal rồi mở lại ikeTerm để chạy host mới",
                "this host does not open the local API; stop the terminals and open ikeTerm again to run a new host",
            ))
        }
    }

        pub fn phone_status(&self) -> Result<PhoneState, String> {
        self.phoned()?.call::<PhoneState>(Command::PhoneStatus(Empty {})).map_err(failed)
    }
    pub fn phone_pair(&self, user_id: String) -> Result<PhoneState, String> {
        self.phoned()?.call::<PhoneState>(Command::PhonePair(PhonePair { user_id })).map_err(failed)
    }
    pub fn phone_enable(&self, enabled: bool) -> Result<PhoneState, String> {
        self.phoned()?.call::<PhoneState>(Command::PhoneEnable(PhoneEnable { enabled })).map_err(failed)
    }
    pub fn phone_profile_get(&self) -> Result<PhoneProfile, String> {
        self.phone_approved()?.call::<PhoneProfile>(Command::PhoneProfileGet(Empty {})).map_err(failed)
    }
    pub fn phone_profile_set(&self, profile: PhoneProfile) -> Result<PhoneProfile, String> {
        self.phone_approved()?.call::<PhoneProfile>(Command::PhoneProfileSet(profile)).map_err(failed)
    }
    pub fn phone_revoke(&self) -> Result<PhoneState, String> {
        self.phoned()?.call::<PhoneState>(Command::PhoneRevoke(Empty {})).map_err(failed)
    }
    pub fn phone_web_status(&self) -> Result<PhoneWebState, String> {
        self.phone_webbed()?.call::<PhoneWebState>(Command::PhoneWebStatus(Empty {})).map_err(failed)
    }
    pub fn phone_web_enable(&self, enabled: bool) -> Result<PhoneWebState, String> {
        self.phone_webbed()?.call::<PhoneWebState>(Command::PhoneWebEnable(PhoneEnable { enabled })).map_err(failed)
    }
    pub fn phone_web_pair(&self) -> Result<PhoneWebState, String> {
        self.phone_webbed()?.call::<PhoneWebState>(Command::PhoneWebPair(Empty {})).map_err(failed)
    }
    pub fn phone_web_set(&self, a: PhoneWebSet) -> Result<PhoneWebState, String> {
        self.phone_webbed()?.call::<PhoneWebState>(Command::PhoneWebSet(a)).map_err(failed)
    }
    pub fn phone_web_unlock(&self) -> Result<PhoneWebState, String> {
        self.phone_webbed()?.call::<PhoneWebState>(Command::PhoneWebUnlock(Empty {})).map_err(failed)
    }
    pub fn phone_web_revoke(&self, device: String) -> Result<PhoneWebState, String> {
        self.phone_webbed()?.call::<PhoneWebState>(Command::PhoneWebRevoke(PhoneWebRevoke { device })).map_err(failed)
    }

    pub fn api_token_create(&self, a: ApiTokenCreate) -> Result<ApiTokenOk, String> {
        self.apied()?.call::<ApiTokenOk>(Command::ApiTokenCreate(a)).map_err(failed)
    }
    pub fn api_token_list(&self) -> Result<ApiTokenListOk, String> {
        self.apied()?.call::<ApiTokenListOk>(Command::ApiTokenList(Empty {})).map_err(failed)
    }
    pub fn api_token_revoke(&self, id: &str) -> Result<(), String> {
        self.apied()?.call::<Empty>(Command::ApiTokenRevoke(IdRef { id: id.to_string() })).map(|_| ()).map_err(failed)
    }
    pub fn api_request_list(&self, state: Option<String>) -> Result<Vec<ApiRequest>, String> {
        self.queued()?.call::<ApiRequestListOk>(Command::ApiRequestList(ApiRequestList { state })).map(|o| o.requests).map_err(failed)
    }
    pub fn api_request_get(&self, id: &str) -> Result<ApiRequest, String> {
        self.queued()?.call::<ApiRequestOk>(Command::ApiRequestGet(IdRef { id: id.to_string() })).map(|o| o.request).map_err(failed)
    }
    /// A run is approved through the checks a run started here passes (`wfrun_start`).
    pub fn api_request_approve(&self, a: ApiRequestApprove) -> Result<ApiRequest, String> {
        // a request does not carry a Việc (V1-5): the host refuses it too, but a host of the release before refuses the whole frame (it does not
        // know the field), so the page would get its error and not these words
        if a.run.as_ref().is_some_and(|r| r.item.is_some()) {
            return Err(request_no_viec());
        }
        // nor a workflow use (V2-4): refused here, with no frame, whatever the host lists
        if a.run.as_ref().is_some_and(|r| r.workflow_use.is_some()) {
            return Err(request_no_use());
        }
        let client = self.queued()?;
        if let Some(run) = &a.run {
            self.runtime_known(run.runtime.as_deref().unwrap_or("claude"))?;
        }
        client.call::<ApiRequestOk>(Command::ApiRequestApprove(a)).map(|o| o.request).map_err(failed)
    }
    pub fn api_request_reject(&self, id: &str) -> Result<ApiRequest, String> {
        self.queued()?.call::<ApiRequestOk>(Command::ApiRequestReject(IdRef { id: id.to_string() })).map(|o| o.request).map_err(failed)
    }

    /// A terminal command the host refused to a Desktop it has not accepted (IKE-277): the way out, in the app's language, not the host's
    /// English text. Every other error is `failed`'s.
    fn terminal_failed(&self, e: crate::host::client::ClientError) -> String {
        match &e {
            // the host's own refusal, by its text: also a Desktop whose key was removed after it proved it (its client still says accepted)
            crate::host::client::ClientError::Failed(b) if b.code == ErrorCode::Forbidden && (b.message == crate::host::roles::NOT_ACCEPTED || self.client.proof != crate::host::client::Proof::Accepted) => not_accepted_text(),
            _ => failed(e),
        }
    }

    /// The Việc commands and the audit reads (IKE-308): this machine's host only, the cap first, then one call with the arguments untouched. The
    /// host takes the decider from the key this connection proved, so none is sent. A host without the cap gets no frame.
    fn viec<T: serde::de::DeserializeOwned>(&self, cap: &str, cmd: Command) -> Result<T, HostError> {
        self.viec_ready(cap)?;
        self.client.call::<T>(cmd).map_err(coded)
    }

    /// `viec` for the reads of the read model: a host without the cap `item.view` answers "absent" (`None`), as `events_page` does, so the page can
    /// fall back to `item.list` and `item.get`.
    fn view<T: serde::de::DeserializeOwned>(&self, cmd: Command) -> Result<Option<T>, HostError> {
        self.viec_local()?;
        if !self.client.hello.caps.iter().any(|c| c == CAP_ITEM_VIEW) {
            return Ok(None);
        }
        self.client.call::<T>(cmd).map(Some).map_err(coded)
    }

    /// The link is up and the host is this machine's.
    fn viec_local(&self) -> Result<(), HostError> {
        self.check().map_err(|m| host_error("no_host", m))?;
        if self.remote() {
            return Err(not_local());
        }
        Ok(())
    }

    fn viec_ready(&self, cap: &str) -> Result<(), HostError> {
        self.viec_local()?;
        if !self.client.hello.caps.iter().any(|c| c == cap) {
            return Err(host_error(
                "host_too_old",
                if cap == CAP_AUDIT {
                    crate::lang::tr(
                        "host này chưa có bản ghi quyết định; dừng các terminal rồi mở lại ikeTerm để chạy host mới",
                        "this host has no record of decisions yet; stop the terminals and open ikeTerm again to run a new host",
                    )
                } else if cap == CAP_BOT_CANCEL {
                    crate::lang::tr(
                        "host này chưa nhận thẻ dừng của bot; dừng các terminal rồi mở lại ikeTerm để chạy host mới",
                        "this host does not take a card of the bot that stops yet; stop the terminals and open ikeTerm again to run a new host",
                    )
                } else if cap == CAP_BOT_CARDS {
                    crate::lang::tr(
                        "host này chưa nhận thẻ của bot; dừng các terminal rồi mở lại ikeTerm để chạy host mới",
                        "this host does not take a card of the bot yet; stop the terminals and open ikeTerm again to run a new host",
                    )
                } else if cap == CAP_AGENT_ACTIVITY {
                    crate::lang::tr(
                        "host này chưa cho biết agent đang chạy gì; dừng các terminal rồi mở lại ikeTerm để chạy host mới",
                        "this host does not say what agents run yet; stop the terminals and open ikeTerm again to run a new host",
                    )
                } else if cap == CAP_AGENT_DEFS {
                    crate::lang::tr(
                        "host này chưa có định nghĩa agent; dừng các terminal rồi mở lại ikeTerm để chạy host mới",
                        "this host has no agent definitions yet; stop the terminals and open ikeTerm again to run a new host",
                    )
                } else if cap == CAP_WORKFLOW_USES {
                    crate::lang::tr(
                        "host này chưa có cách dùng quy trình; dừng các terminal rồi mở lại ikeTerm để chạy host mới",
                        "this host has no workflow uses yet; stop the terminals and open ikeTerm again to run a new host",
                    )
                } else if cap == CAP_ITEM_ASSIGNEE {
                    crate::lang::tr(
                        "host này chưa có người nhận có kiểu; dừng các terminal rồi mở lại ikeTerm để chạy host mới",
                        "this host has no typed assignee yet; stop the terminals and open ikeTerm again to run a new host",
                    )
                } else if cap == CAP_TEAMS {
                    crate::lang::tr(
                        "host này chưa có Đội và phòng ban; dừng các terminal rồi mở lại ikeTerm để chạy host mới",
                        "this host has no Đội and departments yet; stop the terminals and open ikeTerm again to run a new host",
                    )
                } else if cap == CAP_COLUMN_RULES {
                    crate::lang::tr(
                        "host này chưa có quy tắc cột; dừng các terminal rồi mở lại ikeTerm để chạy host mới",
                        "this host has no column rules yet; stop the terminals and open ikeTerm again to run a new host",
                    )
                } else {
                    crate::lang::tr("host này chưa có Việc; dừng các terminal rồi mở lại ikeTerm để chạy host mới", "this host has no Việc yet; stop the terminals and open ikeTerm again to run a new host")
                },
            ));
        }
        Ok(())
    }

    pub fn item_create(&self, a: ItemCreate) -> Result<ItemOk, HostError> {
        // a typed assignee (V2-5) goes to this machine's host only, and only to one that lists `item_assignee`: a host that does not would refuse the frame
        // (the key is unknown to it) and drop the link, so the words are the app's and no frame goes out
        if a.assignee_target.is_some() {
            self.viec_ready(CAP_ITEM_ASSIGNEE)?;
        }
        self.viec(CAP_WORK_ITEMS, Command::ItemCreate(a))
    }
    pub fn item_get(&self, a: ItemGet) -> Result<ItemOk, HostError> {
        self.viec(CAP_WORK_ITEMS, Command::ItemGet(a))
    }
    pub fn item_list(&self, a: ItemList) -> Result<ItemListOk, HostError> {
        self.viec(CAP_WORK_ITEMS, Command::ItemList(a))
    }
    /// Whether this host takes a card of the bot: this machine's, with both caps.
    pub fn bot_cards(&self) -> bool {
        self.viec_ready(CAP_BOT_CARDS).and_then(|()| self.viec_ready(CAP_ITEM_ASSIGNEE)).is_ok()
    }
    /// Whether this host takes the press on a card that stops something: this machine's, with the cap.
    pub fn bot_cancels(&self) -> bool {
        self.viec_ready(CAP_BOT_CANCEL).is_ok()
    }
    /// The press on that card. No frame goes to a host that cannot read it. The wait is the one of a write that may need the key store,
    /// so that a stop which went through is not read as lost.
    pub fn bot_cancel(&self, a: BotCancel) -> Result<BotCancelOk, HostError> {
        self.viec_ready(CAP_BOT_CANCEL)?;
        self.client.call_within::<BotCancelOk>(Command::BotCancel(a), BOT_WAIT).map_err(coded)
    }
    pub fn item_edit(&self, a: ItemEdit) -> Result<ItemOk, HostError> {
        // a card of the bot: no frame to a host that cannot read it, and the wait of a write that may need the key store, so that one which
        // went through is not read as lost
        if a.card.is_some() {
            self.viec_ready(CAP_BOT_CARDS)?;
            self.viec_ready(CAP_ITEM_ASSIGNEE)?;
            return self.client.call_within::<ItemOk>(Command::ItemEdit(a), BOT_WAIT).map_err(coded);
        }
        if a.assignee_target.is_some() {
            self.viec_ready(CAP_ITEM_ASSIGNEE)?;
        }
        self.viec(CAP_WORK_ITEMS, Command::ItemEdit(a))
    }
    pub fn item_move(&self, a: ItemMove) -> Result<ItemOk, HostError> {
        self.viec(CAP_WORK_ITEMS, Command::ItemMove(a))
    }
    pub fn item_close(&self, mut a: ItemClose) -> Result<ItemOk, HostError> {
        // an older host refuses the field: the close goes without it, never `host_too_old` (the page would hide the board)
        if !self.lists(CAP_ITEM_CLOSE_UNMET) {
            a.unmet = None;
        }
        self.viec_ready(CAP_WORK_ITEMS)?;
        // the host may measure the folder before it closes (V4-6), and one measurement may wait for another
        self.client.call_within::<ItemOk>(Command::ItemClose(a), MEASURED).map_err(coded)
    }

    /// What "Xong" would ask about. A host before it never refuses a close for checks, so it has nothing to ask: no frame.
    pub fn check_unmet(&self, a: CheckUnmetArgs) -> Result<CheckUnmetOk, HostError> {
        self.viec_ready(CAP_WORK_ITEMS)?;
        if !self.lists(CAP_ITEM_CLOSE_UNMET) {
            return Ok(CheckUnmetOk { unmet: vec![] });
        }
        self.client.call_within::<CheckUnmetOk>(Command::CheckUnmet(a), MEASURED).map_err(coded)
    }
    pub fn item_block(&self, a: ItemBlock) -> Result<ItemOk, HostError> {
        self.viec(CAP_WORK_ITEMS, Command::ItemBlock(a))
    }
    pub fn item_link(&self, a: ItemLink) -> Result<ItemOk, HostError> {
        self.viec(CAP_WORK_ITEMS, Command::ItemLink(a))
    }
    /// The host answers `{}`, which does not decode as `()`: it is read as `Empty`, and the page gets nothing.
    pub fn item_unlink(&self, a: ItemUnlink) -> Result<(), HostError> {
        self.viec::<Empty>(CAP_WORK_ITEMS, Command::ItemUnlink(a)).map(|_| ())
    }
    pub fn item_board(&self, a: ItemList) -> Result<Option<ItemBoardOk>, HostError> {
        self.view(Command::ItemBoard(a))
    }
    pub fn item_detail(&self, a: ItemGet) -> Result<Option<ItemDetailOk>, HostError> {
        self.view(Command::ItemDetail(a))
    }
    pub fn item_events(&self, a: ItemEvents) -> Result<Option<ItemEventsOk>, HostError> {
        self.view(Command::ItemEvents(a))
    }
    /// `None`: a host without the cap `column_rules`; no frame is sent to it.
    pub fn column_rule_list(&self, a: ColumnRuleList) -> Result<Option<ColumnRulesOk>, HostError> {
        self.viec_local()?;
        if !self.has_column_rules() {
            return Ok(None);
        }
        self.client.call::<ColumnRulesOk>(Command::ColumnRuleList(a)).map(Some).map_err(coded)
    }
    /// The four writes answer `host_too_old` on a host without the cap.
    pub fn column_rule_save(&self, a: ColumnRule) -> Result<ColumnRuleOk, HostError> {
        self.viec(CAP_COLUMN_RULES, Command::ColumnRuleSave(a))
    }
    pub fn column_rule_approve(&self, a: ColumnRuleApprove) -> Result<ColumnRuleOk, HostError> {
        self.viec(CAP_COLUMN_RULES, Command::ColumnRuleApprove(a))
    }
    pub fn column_rule_disable(&self, a: IdRef) -> Result<ColumnRuleOk, HostError> {
        self.viec(CAP_COLUMN_RULES, Command::ColumnRuleDisable(a))
    }
    /// The host answers `{}`, which does not decode as `()`: it is read as `Empty`.
    pub fn column_rule_delete(&self, a: IdRef) -> Result<(), HostError> {
        self.viec::<Empty>(CAP_COLUMN_RULES, Command::ColumnRuleDelete(a)).map(|_| ())
    }
    /// Agent definitions (V2-2, Gate A: no Desktop caller yet). The three answer `host_too_old` on a host without the cap `agent_defs`, with no frame sent.
    /// `unreadable` of the list reaches the page as the host wrote it.
    pub fn agent_def_list(&self) -> Result<AgentDefsOk, HostError> {
        self.viec(CAP_AGENT_DEFS, Command::AgentDefList(Empty {}))
    }
    /// The bot's read and its filter (IKE-514): this machine's host only, the cap first, `host_too_old` with no frame without it.
    pub fn bot_ready(&self) -> Result<(), HostError> {
        self.viec_ready(CAP_BOT_READ)
    }
    /// Both may wait for the host's key store, longer than `call` does.
    pub fn bot_read(&self, a: BotRead) -> Result<BotReadOk, HostError> {
        self.bot_ready()?;
        self.client.call_within::<BotReadOk>(Command::BotRead(a), BOT_WAIT).map_err(coded)
    }
    pub fn bot_filter(&self, a: BotFilter) -> Result<BotFilterOk, HostError> {
        self.bot_ready()?;
        self.client.call_within::<BotFilterOk>(Command::BotFilter(a), BOT_WAIT).map_err(coded)
    }
    /// What each agent definition runs now (V3-2): read only, `host_too_old` with no frame on a host without the cap `agent_activity`.
    pub fn agent_activity(&self) -> Result<AgentActivityOk, HostError> {
        self.viec(CAP_AGENT_ACTIVITY, Command::AgentActivity(Empty {}))
    }
    /// The limit of runs (V3-4): the cap first, `host_too_old` with no frame without it. A remote host too, as `execution_run` reaches one.
    fn places_ready(&self) -> Result<(), HostError> {
        self.check().map_err(|m| host_error("no_host", m))?;
        if !self.lists(CAP_PLACES) {
            return Err(host_error(
                "host_too_old",
                crate::lang::tr(
                    "host này chưa có giới hạn lần chạy; dừng các terminal rồi mở lại ikeTerm để chạy host mới",
                    "this host has no limit on runs yet; stop the terminals and open ikeTerm again to run a new host",
                ),
            ));
        }
        Ok(())
    }
    /// The record of a run (V3-6): the cap first, `host_too_old` with no frame without it. A remote host too, as the place commands.
    fn transcripts_ready(&self) -> Result<(), HostError> {
        self.check().map_err(|m| host_error("no_host", m))?;
        if !self.lists(CAP_TRANSCRIPTS) {
            return Err(host_error(
                "host_too_old",
                crate::lang::tr(
                    "host này chưa giữ bản ghi của lần chạy; dừng các terminal rồi mở lại ikeTerm để chạy host mới",
                    "this host keeps no record of runs yet; stop the terminals and open ikeTerm again to run a new host",
                ),
            ));
        }
        Ok(())
    }
    pub fn transcript_get(&self, a: TranscriptGet) -> Result<TranscriptOk, HostError> {
        self.transcripts_ready()?;
        self.client.call::<TranscriptOk>(Command::TranscriptGet(a)).map_err(coded)
    }
    pub fn transcript_keep(&self, a: TranscriptKeep) -> Result<TranscriptKeepOk, HostError> {
        self.transcripts_ready()?;
        self.client.call::<TranscriptKeepOk>(Command::TranscriptKeep(a)).map_err(coded)
    }
    /// The run drawn (V5-3): the cap first, `host_too_old` with no frame without it. A remote host too.
    fn nodes_ready(&self) -> Result<(), HostError> {
        self.check().map_err(|m| host_error("no_host", m))?;
        if !self.lists(CAP_WFRUN_NODES) {
            return Err(host_error(
                "host_too_old",
                crate::lang::tr("Host này chưa vẽ được sơ đồ của lần chạy. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.", "This host cannot draw a run yet. Stop its terminals, then open ikeTerm again to use the new host."),
            ));
        }
        Ok(())
    }

    pub fn wfrun_nodes(&self, id: String) -> Result<RunNodesOk, HostError> {
        self.nodes_ready()?;
        self.client.call::<RunNodesOk>(Command::WfRunNodes(IdRef { id })).map_err(coded)
    }

    /// Two runs of one workflow compared (V5-8): the cap first, `host_too_old` with no frame without it. A remote host too.
    pub fn wfrun_compare(&self, id: String, with: String) -> Result<RunCompareOk, HostError> {
        self.check().map_err(|m| host_error("no_host", m))?;
        if !self.lists(CAP_WFRUN_COMPARE) {
            return Err(host_error(
                "host_too_old",
                crate::lang::tr("Host này chưa đếm được lỗi và chưa biết quy trình có bị sửa hay không. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.", "This host cannot count findings yet, or say whether the workflow was edited. Stop its terminals, then open ikeTerm again to use the new host."),
            ));
        }
        self.client.call::<RunCompareOk>(Command::WfRunCompare(RunPair { id, with })).map_err(coded)
    }

    /// The first read may wait on saved keys (up to 45 s), as `check_run` does.
    pub fn wfrun_node_text(&self, a: RunNodeGet) -> Result<RunNodeTextOk, HostError> {
        self.nodes_ready()?;
        self.client.call_within::<RunNodeTextOk>(Command::WfRunNodeText(a), Duration::from_secs(90)).map_err(coded)
    }

    /// The check lists (V4-1): the cap first, `host_too_old` with no frame without it. A remote host too, as the place commands.
    fn checks_ready(&self, cap: &str) -> Result<(), HostError> {
        self.check().map_err(|m| host_error("no_host", m))?;
        if !self.lists(cap) {
            // a Linux host that says it runs no checks is under WSL, on a processor with no filter, or old: the words name the machine
            let why = if cap == CAP_CHECKS_RUN && self.host_os().as_deref() == Some("linux") {
                crate::lang::tr("Kiểm tra có hàng rào chưa chạy được trên máy Linux này ở bản này.", "Fenced checks do not run on this Linux machine in this version yet.")
            } else {
                crate::lang::tr(
                    "Host này chưa chạy được kiểm tra. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.",
                    "This host cannot run checks yet. Stop its terminals, then open ikeTerm again to use the new host.",
                )
            };
            return Err(host_error("host_too_old", why));
        }
        Ok(())
    }
    pub fn check_list(&self, a: CheckListArgs) -> Result<ChecksHere, HostError> {
        self.checks_ready(CAP_CHECKS)?;
        let list = self.client.call::<ChecksOk>(Command::CheckList(a)).map_err(coded)?;
        Ok(ChecksHere { list, can_run: self.lists(CAP_CHECKS_RUN), os: self.host_os() })
    }
    /// Running checks (V4-2): `host_too_old` with no frame sent to a host without the cap. A press may wait on saved keys (up to 45 s),
    /// and a read measures the folder's content, so both wait longer than a call does.
    pub fn check_run(&self, a: CheckRunArgs) -> Result<CheckRunsOk, HostError> {
        self.checks_ready(CAP_CHECKS_RUN)?;
        self.client.call_within::<CheckRunsOk>(Command::CheckRun(a), Duration::from_secs(90)).map_err(coded)
    }
    pub fn check_get(&self, a: IdRef) -> Result<CheckGot, HostError> {
        self.checks_ready(CAP_CHECKS_RUN)?;
        self.client.call::<CheckGot>(Command::CheckGet(a)).map_err(coded)
    }

    fn put_ready(&self) -> Result<&HostClient, HostError> {
        self.check().map_err(|m| host_error("no_host", m))?;
        if !self.lists(CAP_WORKFLOW_PUT) {
            return Err(host_error(
                "host_too_old",
                crate::lang::tr(
                    "Host này chưa nhận quy trình từ trình sửa. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.",
                    "This host does not take workflows from the editor yet. Stop its terminals, then open ikeTerm again to use the new host.",
                ),
            ));
        }
        Ok(&self.client)
    }

    /// The host's copy of a workflow, for the editor. Read as plain values first: a copy this ikeTerm cannot read is a state of its own,
    /// not a broken link.
    pub fn workflow_look(&self, id: &str) -> Result<HostWorkflow, HostError> {
        let copy = self.host_copy(id)?;
        Ok(HostWorkflow { stage_checks: self.lists(CAP_WORKFLOW_CHECKS), conditions: self.lists(CAP_GRAPHS), retries: self.lists(CAP_RETRIES), ..copy })
    }

    fn host_copy(&self, id: &str) -> Result<HostWorkflow, HostError> {
        let client = self.put_ready()?;
        let unreadable = HostWorkflow { state: "unreadable".into(), ..Default::default() };
        let roles = client.call::<Value>(Command::RoleList(Empty {})).map_err(coded)?;
        let Ok(RoleListOk { roles }) = serde_json::from_value(roles) else { return Ok(unreadable) };
        let list = client.call::<WorkflowListOk>(Command::WorkflowList(Empty {})).map_err(coded)?.workflows;
        let (found, graph) = match list.into_iter().find(|w| w.id == id) {
            Some(found) => (found, false),
            None => match self.graphs(client).map_err(coded)?.into_iter().find(|w| w.id == id) {
                Some(found) => (found, true),
                None => return Ok(HostWorkflow { state: "absent".into(), roles, ..Default::default() }),
            },
        };
        let get = if graph { Command::GraphGet } else { Command::WorkflowGet };
        let got = client.call::<Value>(get(IdRef { id: id.to_string() })).map_err(coded)?;
        Ok(match serde_json::from_value::<WorkflowOk>(got) {
            Ok(got) => HostWorkflow { state: "there".into(), workflow: Some(got.workflow), extension: found.extension, roles, graph, ..Default::default() },
            Err(_) => HostWorkflow { graph, ..unreadable },
        })
    }

    pub fn workflow_put(&self, a: WorkflowPut) -> Result<WorkflowPutOk, HostError> {
        let client = self.put_ready()?;
        // a host before conditions reads the stages without them, or refuses the frame: neither is this workflow
        if !self.lists(CAP_GRAPHS) && a.workflow.stages.iter().any(|s| s.condition.is_some()) {
            return Err(host_error("host_too_old", crate::lang::tr("host này chưa nhận điều kiện", "this host does not take conditions yet")));
        }
        // a host that lists no `retries` is older, or cannot confirm that what a run started has ended: nothing of a policy goes to it
        if !self.lists(CAP_RETRIES) && a.workflow.stages.iter().any(|s| s.steps.iter().any(|p| p.retry.is_some())) {
            return Err(host_error(
                "host_too_old",
                crate::lang::tr(
                    "Máy này không xác nhận được chương trình cũ đã dừng nên không tự thử lại được. Nếu ikeTerm trên máy đó còn cũ, hãy cập nhật.",
                    "This machine cannot confirm that the programs of an attempt have ended, so nothing is tried again. If ikeTerm on it is old, update it.",
                ),
            ));
        }
        client.call::<WorkflowPutOk>(Command::WorkflowPut(a)).map_err(coded)
    }

    pub fn check_stop(&self, a: IdRef) -> Result<(), HostError> {
        self.checks_ready(CAP_CHECKS_RUN)?;
        self.client.call::<Empty>(Command::CheckStop(a)).map_err(coded).map(|_| ())
    }
    pub fn check_results(&self, a: CheckResultsArgs) -> Result<CheckResults, HostError> {
        self.checks_ready(CAP_CHECKS_RUN)?;
        self.client.call_within::<CheckResults>(Command::CheckResults(a), Duration::from_secs(90)).map_err(coded)
    }
    /// A save reads the saved keys (up to 45 s) and the audit key (5 s), over the 20 s a call waits.
    pub fn check_save(&self, a: CheckSave) -> Result<CheckSaved, HostError> {
        self.checks_ready(CAP_CHECKS)?;
        // a host that runs no checks does not know the field of the ports: a frame that holds it would end the connection
        if a.checks.iter().any(|c| !c.local_ports.is_empty()) {
            self.checks_ready(CAP_CHECKS_RUN)?;
        }
        self.client.call_within::<CheckSaved>(Command::CheckSave(a), Duration::from_secs(90)).map_err(coded)
    }

    pub fn place_list(&self) -> Result<PlacesOk, HostError> {
        self.places_ready()?;
        self.client.call::<PlacesOk>(Command::PlaceList(Empty {})).map_err(coded)
    }
    pub fn place_limit(&self, limit: Option<u32>) -> Result<(), HostError> {
        self.places_ready()?;
        self.client.call::<Empty>(Command::PlaceLimit(PlaceLimit { limit })).map(|_| ()).map_err(coded)
    }

    pub fn place_cancel(&self, id: &str) -> Result<(), HostError> {
        self.places_ready()?;
        self.client.call::<Empty>(Command::PlaceCancel(IdRef { id: id.to_string() })).map(|_| ()).map_err(coded)
    }
    pub fn agent_def_save(&self, a: AgentDefSave) -> Result<AgentDefOk, HostError> {
        self.viec(CAP_AGENT_DEFS, Command::AgentDefSave(a))
    }
    /// The one approval-class command of the three (a move to `available`): the host reads the decider from the key this connection proved.
    pub fn agent_def_move(&self, a: AgentDefMove) -> Result<AgentDefOk, HostError> {
        self.viec(CAP_AGENT_DEFS, Command::AgentDefMove(a))
    }
    /// Đội and departments (V2-3, no Desktop caller before V2-7). The six answer `host_too_old` on a host without the cap `teams`, with no frame sent; the
    /// two lists too (not `None`, as `column_rule_list` does). `unreadable` of a list reaches the page as the host wrote it.
    pub fn team_list(&self) -> Result<TeamsOk, HostError> {
        self.viec(CAP_TEAMS, Command::TeamList(Empty {}))
    }
    pub fn team_save(&self, a: TeamSave) -> Result<TeamOk, HostError> {
        self.viec(CAP_TEAMS, Command::TeamSave(a))
    }
    pub fn team_delete(&self, a: RecordDelete) -> Result<(), HostError> {
        self.viec::<Empty>(CAP_TEAMS, Command::TeamDelete(a)).map(|_| ())
    }
    pub fn department_list(&self) -> Result<DepartmentsOk, HostError> {
        self.viec(CAP_TEAMS, Command::DepartmentList(Empty {}))
    }
    pub fn department_save(&self, a: DepartmentSave) -> Result<DepartmentOk, HostError> {
        self.viec(CAP_TEAMS, Command::DepartmentSave(a))
    }
    pub fn department_delete(&self, a: RecordDelete) -> Result<(), HostError> {
        self.viec::<Empty>(CAP_TEAMS, Command::DepartmentDelete(a)).map(|_| ())
    }
    /// The workflow uses of a department (V2-4, no Desktop caller before V2-7). The three answer `host_too_old` on a host without the cap
    /// `workflow_uses`, with no frame sent (a host with `teams` and no uses would drop the link on the new command), and `not_local` for a remote host.
    pub fn workflow_use_list(&self) -> Result<WorkflowUsesOk, HostError> {
        self.viec(CAP_WORKFLOW_USES, Command::WorkflowUseList(Empty {}))
    }
    pub fn workflow_use_save(&self, a: WorkflowUseSave) -> Result<WorkflowUseOk, HostError> {
        self.viec(CAP_WORKFLOW_USES, Command::WorkflowUseSave(a))
    }
    pub fn workflow_use_delete(&self, a: RecordDelete) -> Result<(), HostError> {
        self.viec::<Empty>(CAP_WORKFLOW_USES, Command::WorkflowUseDelete(a)).map(|_| ())
    }
    pub fn audit_list(&self, a: crate::host_proto::audit::AuditList) -> Result<crate::host_proto::audit::AuditListOk, HostError> {
        self.viec(CAP_AUDIT, Command::AuditList(a))
    }
    pub fn audit_verify(&self) -> Result<crate::host_proto::audit::AuditVerifyOk, HostError> {
        self.viec(CAP_AUDIT, Command::AuditVerify(Empty {}))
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
        let spawn = Spawn { session: id.to_string(), cols, rows, argv: l.argv.clone(), cwd: Some(l.cwd.to_string_lossy().into_owned()), env: l.env.clone(), env_remove: l.env_remove.clone(), allow_env: None };
        let mut joined = false;
        let pid = match self.client.call::<SpawnOk>(Command::Spawn(spawn)) {
            Ok(ok) => ok.pid,
            Err(crate::host::client::ClientError::Failed(e)) if e.code == ErrorCode::Exists => {
                joined = true;
                let list: ListOk = self.client.call(Command::List(Empty {})).map_err(failed)?;
                list.sessions.iter().find(|s| s.session == id).and_then(|s| s.pid)
            }
            Err(e) => return Err(self.terminal_failed(e)),
        };
        self.attach(id, 0)?;
        // a joined session has the earlier view's size, and the page resizes only when its own grid changes. After the attach: the
        // replay is stored bytes whatever the size, and the program's redraw then reaches a page that is listening. A refusal is let be.
        if joined {
            let _ = self.resize(id, cols, rows);
        }
        Ok(pid)
    }

    pub fn attach(&self, id: &str, since_seq: u64) -> Result<AttachOk, String> {
        self.check()?;
        // a page with a real terminal confirms the marks it is sent
        self.client.call(Command::Attach(Attach { session: id.to_string(), since_seq, answers_queries: self.answers_queries, window: self.answers_queries })).map_err(|e| self.terminal_failed(e))
    }

    /// The page has everything sent before mark `n` of this terminal.
    pub fn seen(&self, id: &str, n: u64) -> Result<(), String> {
        self.check()?;
        self.client.call::<Empty>(Command::Seen(Seen { session: id.to_string(), n })).map(|_| ()).map_err(|e| self.terminal_failed(e))
    }

    pub fn detach(&self, id: &str) -> Result<(), String> {
        self.check()?;
        self.client.call::<Empty>(Command::Detach(SessionRef { session: id.to_string() })).map(|_| ()).map_err(failed)
    }

    pub fn write(&self, id: &str, data: &str) -> Result<(), String> {
        self.check()?;
        self.client.call::<Empty>(Command::Write(Write { session: id.to_string(), data: data.to_string() })).map(|_| ()).map_err(|e| self.terminal_failed(e))
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        self.check()?;
        self.client.call::<Empty>(Command::Resize(Resize { session: id.to_string(), cols, rows })).map(|_| ()).map_err(|e| self.terminal_failed(e))
    }

    /// The Task commands, or why this host has none.
    fn tasks(&self) -> Result<&HostClient, String> {
        self.check()?;
        if self.tasks {
            Ok(&self.client)
        } else {
            Err(crate::lang::tr("host này chưa hỗ trợ Task; dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới", "this host does not support tasks yet; stop its terminals and open ikeTerm again to use the new host"))
        }
    }

    /// The delegation commands (Grants, Gates, Plans), or why this host has none.
    fn delegated(&self) -> Result<&HostClient, String> {
        let client = self.tasks()?;
        if self.delegation {
            Ok(client)
        } else {
            Err(crate::lang::tr(
                "host này chưa hỗ trợ giao việc (delegation: mức trần, cổng, kế hoạch); dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới",
                "this host does not support delegation (grants, gates, plans) yet; stop its terminals and open ikeTerm again to use the new host",
            ))
        }
    }

    /// The workflow commands (roles, workflows, runs), or why this host has none.
    fn extensioned(&self) -> Result<&HostClient, String> {
        let client = self.workflowed()?;
        if self.extensions {
            Ok(client)
        } else {
            Err(crate::lang::tr(
                "host này chưa hỗ trợ phần mở rộng; cập nhật iketerm-host trên máy đó (hoặc dừng các terminal rồi mở lại ikeTerm với host của máy này)",
                "this host does not support extensions yet; update iketerm-host on that machine (or, for this machine's host, stop its terminals and open ikeTerm again)",
            ))
        }
    }

    fn workflowed(&self) -> Result<&HostClient, String> {
        let client = self.tasks()?;
        if self.workflows {
            Ok(client)
        } else {
            Err(crate::lang::tr(
                "host này chưa hỗ trợ vai trò, quy trình và lần chạy; dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới",
                "this host does not support workflows (roles, workflows, runs) yet; stop its terminals and open ikeTerm again to use the new host",
            ))
        }
    }

    pub fn role_save(&self, r: Role) -> Result<Role, String> {
        self.workflowed()?.call::<RoleOk>(Command::RoleSave(r)).map(|o| o.role).map_err(failed)
    }

    pub fn role_list(&self) -> Result<Vec<Role>, String> {
        self.workflowed()?.call::<RoleListOk>(Command::RoleList(Empty {})).map(|o| o.roles).map_err(failed)
    }

    pub fn role_delete(&self, id: &str) -> Result<(), String> {
        self.workflowed()?.call::<Empty>(Command::RoleDelete(IdRef { id: id.to_string() })).map(|_| ()).map_err(failed)
    }

    pub fn workflow_save(&self, w: Workflow) -> Result<Workflow, String> {
        self.workflowed()?.call::<WorkflowOk>(Command::WorkflowSave(w)).map(|o| o.workflow).map_err(failed)
    }

    pub fn workflow_get(&self, id: &str) -> Result<Workflow, String> {
        use crate::host::client::ClientError::{Failed, Rejected};
        let client = self.workflowed()?;
        let of = || IdRef { id: id.to_string() };
        let got = match client.call::<WorkflowOk>(Command::WorkflowGet(of())) {
            // not a stage chain: a host with graphs may hold it as one
            Err(Rejected(b) | Failed(b)) if b.code == ErrorCode::NotFound && self.lists(CAP_GRAPHS) => client.call(Command::GraphGet(of())),
            got => got,
        };
        got.map(|o| o.workflow).map_err(failed)
    }

    pub fn workflow_list(&self) -> Result<Vec<WorkflowSummary>, String> {
        let client = self.workflowed()?;
        let mut all = client.call::<WorkflowListOk>(Command::WorkflowList(Empty {})).map_err(failed)?.workflows;
        all.extend(self.graphs(client).map_err(failed)?);
        Ok(all)
    }

    /// The host's graphs (`graph.list`): none from a host without the cap, and none for a caller it does not tell them. Read one at a time:
    /// an entry this build cannot read is that one entry, never the whole list.
    fn graphs(&self, client: &HostClient) -> Result<Vec<WorkflowSummary>, crate::host::client::ClientError> {
        use crate::host::client::ClientError::{Failed, Rejected};
        if !self.lists(CAP_GRAPHS) {
            return Ok(vec![]);
        }
        let got = match client.call::<Value>(Command::GraphList(Empty {})) {
            Err(Rejected(b) | Failed(b)) if b.code == ErrorCode::Forbidden => return Ok(vec![]),
            got => got?,
        };
        Ok(got["workflows"].as_array().into_iter().flatten().filter_map(graph_entry).collect())
    }

    pub fn wfrun_delete(&self, id: &str) -> Result<(), String> {
        self.workflowed()?.call::<Empty>(Command::WfRunDelete(IdRef { id: id.to_string() })).map(|_| ()).map_err(failed)
    }

    pub fn workflow_delete(&self, id: &str) -> Result<(), String> {
        self.workflowed()?.call::<Empty>(Command::WorkflowDelete(IdRef { id: id.to_string() })).map(|_| ()).map_err(failed)
    }

    pub fn workflow_export(&self, id: &str) -> Result<WorkflowBundle, String> {
        self.workflowed()?.call::<BundleOk>(Command::WorkflowExport(IdRef { id: id.to_string() })).map(|o| o.bundle).map_err(failed)
    }

    pub fn workflow_import(&self, b: WorkflowBundle) -> Result<Workflow, String> {
        self.workflowed()?.call::<WorkflowOk>(Command::WorkflowImport(b)).map(|o| o.workflow).map_err(failed)
    }

    pub fn extension_install(&self, x: ExtInstall) -> Result<Extension, String> {
        self.extensioned()?.call::<ExtensionOk>(Command::ExtensionInstall(x)).map(|o| o.extension).map_err(failed)
    }
    pub fn extension_list(&self) -> Result<Vec<Extension>, String> {
        self.extensioned()?.call::<ExtensionListOk>(Command::ExtensionList(Empty {})).map(|o| o.extensions).map_err(failed)
    }
    pub fn extension_remove(&self, id: &str) -> Result<(), String> {
        self.extensioned()?.call::<Empty>(Command::ExtensionRemove(IdRef { id: id.to_string() })).map(|_| ()).map_err(failed)
    }
    // ponytail: no cap of its own; no released host has extensions, and one built with them has panels too
    pub fn extension_panel(&self, a: ExtPanelAsk) -> Result<serde_json::Value, String> {
        self.extensioned()?.call::<ExtPanelOk>(Command::ExtensionPanel(a)).map(|o| o.content).map_err(failed)
    }
    /// The Desktop's Framework, once: a host that has a workflow refuses it (`exists`).
    pub fn framework_import(&self, mut fi: FrameworkImport) -> Result<ImportedOk, String> {
        // to a host without `workflow.checks`, leave out each workflow that has stage checks; never send one with its checks removed
        if !self.lists(CAP_WORKFLOW_CHECKS) {
            fi.workflows.retain(|w| w.stages.iter().all(|s| s.checks.is_empty()));
        }
        // `framework.import` writes stage chains, and a stage chain takes no condition and no retry: a workflow with one stays here,
        // whatever the host
        // those with a retry are named in the answer, as a host names the ones it leaves (17.8)
        let (left, mut taken): (Vec<_>, Vec<_>) = fi.workflows.into_iter().partition(|w| crate::host::workflow::has_retry(&w.stages));
        taken.retain(|w| w.stages.iter().all(|s| s.condition.is_none()));
        fi.workflows = taken;
        let mut took = self.workflowed()?.call::<ImportedOk>(Command::FrameworkImport(fi)).map_err(failed)?;
        took.left.extend(left.into_iter().map(|w| w.id));
        Ok(took)
    }

    /// Starts a workflow; the host takes the start from this link only (it said `desktop`). The runtime the steps run on must be one the host has.
    pub fn wfrun_start(&self, mut a: WfRunStart) -> Result<WorkflowRun, String> {
        // a workflow use (V2-4) goes to this machine's host only, and only to one that lists `workflow_uses`: a host that does not would silently
        // drop the field or refuse the frame, so the words are the app's and no frame goes out
        if a.workflow_use.is_some() {
            self.viec_ready(CAP_WORKFLOW_USES).map_err(|e| e.message)?;
        }
        // a Việc id (V1-5) goes to this machine's host only, and only to one that knows the field; a host that does not refuses the whole start
        if a.item.is_some() {
            if self.remote() {
                return Err(not_local().message);
            }
            if !self.item_start {
                return Err(crate::lang::tr(
                    "Host đang chạy là bản cũ, chưa giao được Việc cho quy trình. Thoát ikeTerm và đợi host cũ tự dừng (khoảng 10 phút khi không còn terminal, lần chạy hay kết nối nào), rồi mở lại.",
                    "The running host is an older one and cannot give a Việc to a workflow yet. Quit ikeTerm and wait until the old host ends (about 10 minutes with no terminal, run or connection), then open it again.",
                ));
            }
        }
        if self.remote() {
            without_local(&mut a.env, &mut a.env_remove, &mut a.account);
        }
        let client = self.workflowed()?;
        self.runtime_known(a.runtime.as_deref().unwrap_or("claude"))?;
        client.call::<WfRunOk>(Command::WfRunStart(a)).map(|o| o.run).map_err(failed)
    }

    pub fn wfrun_get(&self, id: &str) -> Result<WorkflowRun, String> {
        self.workflowed()?.call::<WfRunOk>(Command::WfRunGet(IdRef { id: id.to_string() })).map(|o| o.run).map_err(failed)
    }

    pub fn wfrun_list(&self, q: WfRunList) -> Result<Vec<WorkflowRun>, String> {
        self.workflowed()?.call::<WfRunListOk>(Command::WfRunList(q)).map(|o| o.runs).map_err(failed)
    }

    pub fn wfrun_cancel(&self, id: &str) -> Result<WorkflowRun, String> {
        self.workflowed()?.call::<WfRunOk>(Command::WfRunCancel(IdRef { id: id.to_string() })).map(|o| o.run).map_err(failed)
    }

    /// A run that failed or was cancelled goes on from its failed step (IKE-233): a host that knows `wfrun.resume`.
    pub fn wfrun_resume(&self, id: &str) -> Result<WorkflowRun, String> {
        let client = self.workflowed()?;
        if !client.hello.caps.iter().any(|c| c == CAP_WFRUN_RESUME) {
            return Err(crate::lang::tr(
                "host này chưa chạy tiếp được lần chạy hỏng; dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới",
                "this host cannot let a failed run go on yet; stop its terminals and open ikeTerm again to use the new host",
            ));
        }
        client.call::<WfRunOk>(Command::WfRunResume(IdRef { id: id.to_string() })).map(|o| o.run).map_err(failed)
    }

    /// Figures of the runs the host keeps (IKE-241): `None` from a host that does not know `eval.stats`.
    pub fn eval_stats(&self, days: u32, by: &str) -> Result<Option<EvalStats>, String> {
        let client = self.workflowed()?;
        if !client.hello.caps.iter().any(|c| c == CAP_EVAL_STATS) {
            return Ok(None);
        }
        client.call::<EvalStats>(Command::EvalStats(EvalStatsArgs { days, by: by.into() })).map(Some).map_err(failed)
    }

    /// How busy the host is, and whether `cwd` is a folder on it (IKE-243): `None` from a host that does not say.
    pub fn host_load(&self, cwd: Option<String>) -> Result<Option<HostLoad>, String> {
        let client = self.workflowed()?;
        if !client.hello.caps.iter().any(|c| c == CAP_HOST_LOAD) {
            return Ok(None);
        }
        // a host that does not answer soon is left out of the pick, not waited for
        client.call_within::<HostLoad>(Command::HostLoad(HostLoadArgs { cwd }), Duration::from_secs(5)).map(Some).map_err(failed)
    }

    /// The notes kept for repos (IKE-242): `None` from a host that does not keep notes.
    pub fn note_list(&self, repo: Option<String>) -> Result<Option<NotesOk>, String> {
        let client = self.workflowed()?;
        if !client.hello.caps.iter().any(|c| c == CAP_NOTES) {
            return Ok(None);
        }
        client.call::<NotesOk>(Command::NoteList(NoteList { repo })).map(Some).map_err(failed)
    }

    fn noted(&self) -> Result<&HostClient, String> {
        let client = self.workflowed()?;
        if !client.hello.caps.iter().any(|c| c == CAP_NOTES) {
            return Err(crate::lang::tr(
                "host này chưa giữ ghi chú; dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới",
                "this host does not keep notes yet; stop its terminals and open ikeTerm again to use the new host",
            ));
        }
        Ok(client)
    }

    pub fn note_add(&self, repo: String, text: String) -> Result<RepoNote, String> {
        self.noted()?.call::<NoteOk>(Command::NoteAdd(NoteAdd { repo, text })).map(|o| o.note).map_err(failed)
    }

    pub fn note_update(&self, id: String, text: String) -> Result<RepoNote, String> {
        self.noted()?.call::<NoteOk>(Command::NoteUpdate(NoteUpdate { id, text })).map(|o| o.note).map_err(failed)
    }

    pub fn note_delete(&self, id: String) -> Result<(), String> {
        self.noted()?.call::<Empty>(Command::NoteDelete(IdRef { id })).map(|_| ()).map_err(failed)
    }

    /// The user says a manual stage is done or failed.
    pub fn wfrun_stage_done(&self, a: WfStageDone) -> Result<WorkflowRun, String> {
        self.workflowed()?.call::<WfRunOk>(Command::WfRunStageDone(a)).map(|o| o.run).map_err(failed)
    }

    /// A Task made with a grant needs a host that holds it: an older host would drop the grant and run the Task with no ceiling.
    pub fn task_create(&self, new: NewTask) -> Result<Task, String> {
        let client = if new.grant.is_some() { self.delegated()? } else { self.tasks()? };
        client.call::<TaskOk>(Command::TaskCreate(new)).map(|o| o.task).map_err(failed)
    }

    pub fn gate_list(&self, q: GateList) -> Result<Vec<Gate>, String> {
        self.delegated()?.call::<GateListOk>(Command::GateList(q)).map(|o| o.gates).map_err(failed)
    }

    /// Only this link decides a gate: the host takes the decision from a client that said `desktop`.
    /// A push gate's approval carries what the page showed (`head`, `stamp`, `text_hash`); the host reads the folder again before it
    /// records it, each git command capped, so the answer is waited for longer than a plain call.
    pub fn gate_decide(&self, a: GateDecide) -> Result<Gate, String> {
        self.delegated()?.call_within::<GateOk>(Command::GateDecide(a), std::time::Duration::from_secs(300)).map(|o| o.gate).map_err(failed)
    }

    pub fn gate_push_edit(&self, a: GatePushEdit) -> Result<Gate, String> {
        self.delegated()?.call_within::<GateOk>(Command::GatePushEdit(a), std::time::Duration::from_secs(120)).map(|o| o.gate).map_err(failed)
    }

    pub fn gate_push_retry(&self, id: String) -> Result<Gate, String> {
        self.delegated()?.call_within::<GateOk>(Command::GatePushRetry(IdRef { id }), std::time::Duration::from_secs(120)).map(|o| o.gate).map_err(failed)
    }

    /// Asks an agent to propose a Plan for a Task. Answers with the run; the Plan arrives as `plan.proposed` and `plan_list` has it.
    pub fn plan_propose(&self, mut a: PlanPropose) -> Result<Execution, String> {
        if self.remote() {
            without_local(&mut a.env, &mut a.env_remove, &mut a.account);
        }
        let client = self.delegated()?;
        self.runtime_known(a.runtime.as_deref().unwrap_or("claude"))?;
        client.call::<ExecutionOk>(Command::PlanPropose(a)).map(|o| o.execution).map_err(failed)
    }

    pub fn plan_get(&self, id: &str) -> Result<Plan, String> {
        self.delegated()?.call::<PlanOk>(Command::PlanGet(IdRef { id: id.to_string() })).map(|o| o.plan).map_err(failed)
    }

    pub fn plan_list(&self, q: PlanList) -> Result<Vec<Plan>, String> {
        self.delegated()?.call::<PlanListOk>(Command::PlanList(q)).map(|o| o.plans).map_err(failed)
    }

    /// Approves or rejects a Plan; approving starts it. The runtime the steps run on must be one the host has.
    pub fn plan_decide(&self, mut a: PlanDecide) -> Result<Plan, String> {
        if self.remote() {
            without_local(&mut a.env, &mut a.env_remove, &mut a.account);
        }
        let client = self.delegated()?;
        if a.approve {
            self.runtime_known(a.runtime.as_deref().unwrap_or("claude"))?;
        }
        client.call::<PlanOk>(Command::PlanDecide(a)).map(|o| o.plan).map_err(failed)
    }

    pub fn plan_cancel(&self, id: &str) -> Result<Plan, String> {
        self.delegated()?.call::<PlanOk>(Command::PlanCancel(IdRef { id: id.to_string() })).map(|o| o.plan).map_err(failed)
    }

    /// The host has this runtime, as `execution_run` asks before it sends anything.
    fn runtime_known(&self, runtime: &str) -> Result<(), String> {
        if self.runtimes.is_empty() {
            return Err(crate::lang::tr(
                "host này chưa chạy được runtime; dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới",
                "this host does not run runtimes yet; stop its terminals and open ikeTerm again to use the new host",
            ));
        }
        if !self.runtimes.iter().any(|r| r == runtime) {
            return Err(crate::lang::tr(format!("host không có runtime {runtime} (có: {})", self.runtimes.join(", ")), format!("this host has no runtime {runtime} (it has: {})", self.runtimes.join(", "))));
        }
        Ok(())
    }

    pub fn task_get(&self, id: &str) -> Result<TaskWithExecutions, String> {
        self.tasks()?.call(Command::TaskGet(IdRef { id: id.to_string() })).map_err(failed)
    }

    pub fn task_list(&self, q: TaskList) -> Result<Vec<Task>, String> {
        self.tasks()?.call::<TaskListOk>(Command::TaskList(q)).map(|o| o.tasks).map_err(failed)
    }

    pub fn task_cancel(&self, id: &str) -> Result<(), String> {
        self.tasks()?.call::<Empty>(Command::TaskCancel(IdRef { id: id.to_string() })).map(|_| ()).map_err(failed)
    }

    /// Runs the Task on a new host session made from `l`, as `spawn` makes a terminal's.
    pub fn execution_start(&self, task: &str, session: &str, cols: u16, rows: u16, l: &Launch, claude_session: Option<String>) -> Result<Execution, String> {
        let start = ExecutionStart {
            task: task.to_string(),
            session: Some(session.to_string()),
            cols: Some(cols),
            rows: Some(rows),
            argv: l.argv.clone(),
            cwd: Some(l.cwd.to_string_lossy().into_owned()),
            env: l.env.clone(),
            env_remove: l.env_remove.clone(),
            claude_session,
            ..Default::default()
        };
        self.tasks()?.call::<ExecutionOk>(Command::ExecutionStart(start)).map(|o| o.execution).map_err(failed)
    }

    /// The runtimes the host runs Executions through (`terminal` is always there and not listed): empty for a host without the cap.
    pub fn runtime_list(&self) -> Vec<String> {
        self.runtimes.clone()
    }

    /// Starts a run of a runtime (`start.runtime` is not `terminal`). Refused here, with the reason, when the host has no runtimes or not
    /// this one: nothing is sent to a host that would not know the command.
    pub fn execution_run(&self, mut start: ExecutionStart) -> Result<Execution, String> {
        start.can_wait = false;
        match self.execution_run_or_wait(start)? {
            RunAnswer::Run(execution) => Ok(*execution),
            RunAnswer::Waits { .. } => Err(crate::lang::tr("lần chạy đang chờ chỗ chạy", "the run is waiting for a place")),
        }
    }

    /// `execution_run`, where `start.can_wait` lets a start with no place be kept by the host (V3-4). Sent only to a host with the cap: without
    /// it the start goes out as before.
    pub fn execution_run_or_wait(&self, mut start: ExecutionStart) -> Result<RunAnswer, String> {
        start.can_wait &= self.lists(CAP_PLACES);
        if self.remote() {
            // a remote host runs agents with no terminal, and with nothing of this machine's environment or account
            if start.mode == Some(RunMode::Interactive) || !start.argv.is_empty() {
                return Err(crate::lang::tr("host từ xa không có terminal tương tác; chạy ở chế độ headless", "a remote host has no interactive terminal; run headless"));
            }
            without_local(&mut start.env, &mut start.env_remove, &mut start.account);
        }
        let client = self.tasks()?;
        let Some(runtime) = start.runtime.as_deref().filter(|r| *r != "terminal") else {
            return Err("a run of a runtime names its runtime".into());
        };
        if self.runtimes.is_empty() {
            return Err(crate::lang::tr(
                "host này chưa chạy được runtime; dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới",
                "this host does not run runtimes yet; stop its terminals and open ikeTerm again to use the new host",
            ));
        }
        if !self.runtimes.iter().any(|r| r == runtime) {
            return Err(crate::lang::tr(format!("host không có runtime {runtime} (có: {})", self.runtimes.join(", ")), format!("this host has no runtime {runtime} (it has: {})", self.runtimes.join(", "))));
        }
        match client.call::<Started>(Command::ExecutionStart(start)).map_err(failed)? {
            Started::Run { execution } => Ok(RunAnswer::Run(execution)),
            Started::Waits { waiting } => Ok(RunAnswer::Waits { waiting }),
        }
    }

    pub fn execution_cancel(&self, id: &str) -> Result<(), String> {
        self.tasks()?.call::<Empty>(Command::ExecutionCancel(IdRef { id: id.to_string() })).map(|_| ()).map_err(failed)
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
    /// The host could not be had, and why. Terminals fail with this reason until `recover` succeeds.
    Down(HostDown),
}

/// Why there is no host, and whether trying again may help: a refusal (another protocol, a wrong token) stays one.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostDown {
    pub reason: String,
    pub retry: bool,
}

impl HostDown {
    fn last(reason: impl ToString) -> HostDown {
        HostDown { reason: reason.to_string(), retry: false }
    }
}

impl From<crate::host::client::ClientError> for HostDown {
    fn from(e: crate::host::client::ClientError) -> HostDown {
        let retry = !matches!(e, crate::host::client::ClientError::Rejected(_));
        HostDown { reason: failed(e), retry }
    }
}

/// The state of the link, shared with every command: starting, connected to the host, or down.
pub struct HostLink {
    state: Mutex<State_>,
    changed: Condvar,
    /// The user chose to leave the sessions running when the app ends.
    choice: AtomicU8,
    /// Held by the one start or recovery that is running.
    recovering: Mutex<()>,
    /// The remote hosts that were used, by host id (Phase 5): each connects the first time it is asked for, and is kept up.
    remotes: Mutex<HashMap<String, Arc<Slot>>>,
    /// Where the data folder is and where pushes go: set by `init`, read when a remote host is started.
    context: Mutex<Option<(std::path::PathBuf, Arc<dyn Emit>)>>,
    lang: Lang,
}

/// What the page said its language is (none until it has), and how many times that has changed.
type PageLang = (Option<&'static str>, u64);
type Lang = Arc<Mutex<PageLang>>;

/// `say_language` on a thread of its own: nobody waits for it. With no thread to be had the host keeps the language it has.
fn tell(lang: &Lang, core: Arc<LinkCore>) {
    let lang = lang.clone();
    let _ = std::thread::Builder::new().spawn(move || core.say_language(&lang));
}

impl Default for HostLink {
    fn default() -> Self {
        HostLink {
            state: Mutex::new(State_::Starting),
            changed: Condvar::new(),
            choice: AtomicU8::new(CHOSE_NONE),
            recovering: Mutex::new(()),
            remotes: Mutex::new(HashMap::new()),
            context: Mutex::new(None),
            lang: Lang::default(),
        }
    }
}

/// Where a remote host's connection is, as the page is told (`host-state`) and `host_connect` answers.
#[derive(Clone, Serialize, Debug, PartialEq)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum RemoteState {
    Connecting,
    Connected,
    /// A try failed and another comes after `seconds`.
    Retrying { attempt: u32, seconds: u64, error: String },
    /// The connection ended; the next try is on its way.
    Lost,
    /// A try failed for good (a refused key, another protocol, no `iketerm-host` there): no more tries until `host_connect` is asked again.
    Failed { message: String },
}

struct SlotState {
    state: RemoteState,
    core: Option<Arc<LinkCore>>,
}

/// One remote host: its connection (`Remote`), the link made over it while it is up, and where it is.
struct Slot {
    inner: Mutex<SlotState>,
    changed: Condvar,
    remote: Mutex<Option<crate::host::remote::Remote>>,
}

impl Slot {
    fn set(&self, host_id: &str, emit: &dyn Emit, log: Option<&Path>, state: RemoteState, core: Option<Arc<LinkCore>>) {
        {
            let mut i = self.inner.lock().unwrap();
            i.state = state.clone();
            i.core = core;
        }
        self.changed.notify_all();
        if let Some(dir) = log {
            let (what, detail) = match &state {
                RemoteState::Connecting => ("connecting", String::new()),
                RemoteState::Connected => ("connected", String::new()),
                RemoteState::Lost => ("lost", String::new()),
                RemoteState::Retrying { attempt, error, .. } => ("retrying", format!("attempt {attempt}: {error}")),
                RemoteState::Failed { message } => ("failed", message.clone()),
            };
            crate::host::remote::log_event(dir, host_id, what, &detail);
        }
        let mut payload = serde_json::to_value(&state).unwrap_or(Value::Null);
        payload["hostId"] = Value::String(host_id.into());
        emit.emit("host-state", payload);
    }
}

/// How long a command waits for a remote host that is connecting (a first ssh, a host being started there).
const REMOTE_WAIT: Duration = Duration::from_secs(30);

/// Runs a wait that can last as long as the host's start or a remote host's connection. On a worker of a runtime with several threads (an
/// async command), the runtime first hands the worker's other work to another thread; anywhere else it just waits. The flavor is checked
/// because `block_in_place` panics in a one-thread runtime, and a release build aborts on a panic.
fn waiting<T>(wait: impl FnOnce() -> T) -> T {
    match tokio::runtime::Handle::try_current() {
        Ok(h) if h.runtime_flavor() == tokio::runtime::RuntimeFlavor::MultiThread => tokio::task::block_in_place(wait),
        _ => wait(),
    }
}

/// The commands that wait for the host and must keep their order for a terminal id (IKE-366). They are synchronous commands that run
/// in turn on one thread of their own, not on the main thread, so none of them may touch a window, a web view or a menu.
pub const LINE: [&str; 7] = ["pty_spawn", "pty_write", "pty_resize", "pty_kill", "pty_attach", "pty_detach", "execution_start"];

/// Wraps the app's command handler: a command of `LINE` is handed to that one thread, every other one runs where it is. Tauri has checked
/// the caller's permission before it calls the handler, so a refused call never reaches the line.
pub fn in_line<R: tauri::Runtime>(run: impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    line(run, |invoke: &tauri::ipc::Invoke<R>| LINE.contains(&invoke.message.command()))
}

/// The thread is never joined: the app ends with calls still waiting on it, and the exit waits for none of them.
fn line<M: Send + 'static>(run: impl Fn(M) -> bool + Send + Sync + 'static, queued: impl Fn(&M) -> bool + Send + Sync + 'static) -> impl Fn(M) -> bool + Send + Sync + 'static {
    let run = Arc::new(run);
    let (send, calls) = std::sync::mpsc::channel::<M>();
    let on_line = run.clone();
    std::thread::spawn(move || {
        for call in calls {
            // A release build aborts on a panic. In a debug build the panic is printed, that call gets no answer and the line goes on.
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| on_line(call)));
        }
    });
    move |call| if queued(&call) { send.send(call).is_ok() } else { run(call) }
}

impl HostLink {
    /// There is no host and there will be none: trying again cannot help.
    pub fn set_down(&self, reason: String) {
        self.set(State_::Down(HostDown::last(reason)));
    }

    fn set(&self, s: State_) {
        *self.state.lock().unwrap() = s;
        self.changed.notify_all();
    }

    /// The connection to the host, or why there is none. Waits while the host is still starting: the start has the one limit
    /// (`client::START_BUDGET`), and `init` always ends in a link or a reason.
    pub fn connected(&self) -> Result<Arc<LinkCore>, String> {
        let st = waiting(|| self.changed.wait_while(self.state.lock().unwrap(), |s| matches!(s, State_::Starting)).unwrap());
        match &*st {
            State_::Host(core) => Ok(core.clone()),
            State_::Down(down) => Err(down.reason.clone()),
            State_::Starting => unreachable!(),
        }
    }

    pub fn core(&self) -> Option<Arc<LinkCore>> {
        self.connected().ok()
    }

    /// The link to host `host`: this machine's when none is named (or `local`), else the remote host of that id, connected first if it was not
    /// asked for before.
    pub fn core_for(&self, host: Option<&str>) -> Result<Arc<LinkCore>, String> {
        match host {
            None | Some("") | Some(LOCAL) => self.connected(),
            Some(id) => self.remote_core(id),
        }
    }

    /// Starts keeping a connection to a remote host: from the list in Settings by `host_connect` and `core_for`, from a spec given by a test.
    pub fn start_remote(&self, id: &str, mut spec: crate::host::remote::HostSpec) -> Result<(), String> {
        let (log, emit) = self.context.lock().unwrap().as_ref().map(|c| (Some(c.0.clone()), c.1.clone())).ok_or_else(|| crate::lang::tr("ikeTerm chưa khởi động xong", "ikeTerm has not finished starting"))?;
        // this Desktop's own key for this host (IKE-203): made here, by the Desktop, never by a connection
        if let Some(dir) = &log {
            crate::host_proto::proof::DesktopKey::ensure(dir, id)?;
            spec.proof_key = Some((dir.clone(), id.to_string()));
        }
        let mut remotes = self.remotes.lock().unwrap();
        if remotes.contains_key(id) {
            return Ok(());
        }
        let slot = Arc::new(Slot { inner: Mutex::new(SlotState { state: RemoteState::Connecting, core: None }), changed: Condvar::new(), remote: Mutex::new(None) });
        let (s, host_id, lang) = (slot.clone(), id.to_string(), self.lang.clone());
        let remote = crate::host::remote::Remote::start(
            spec,
            Arc::new(move |event| {
                use crate::host::remote::RemoteEvent as E;
                match event {
                    E::Connected(client) => {
                        let core = LinkCore::over(client, &host_id, emit.clone());
                        // published first, told second: a switch between the two finds the link
                        s.set(&host_id, &*emit, log.as_deref(), RemoteState::Connected, Some(core.clone()));
                        tell(&lang, core);
                    }
                    E::Host(e) => {
                        let core = s.inner.lock().unwrap().core.clone();
                        if let Some(core) = core {
                            core.handle(e);
                        }
                    }
                    E::Lost => {
                        if let Some(core) = s.inner.lock().unwrap().core.clone() {
                            core.mark_lost();
                        }
                        s.set(&host_id, &*emit, log.as_deref(), RemoteState::Lost, None);
                    }
                    E::Retrying { attempt, seconds, error } => s.set(&host_id, &*emit, log.as_deref(), RemoteState::Retrying { attempt, seconds, error }, None),
                    E::Failed(message) => s.set(&host_id, &*emit, log.as_deref(), RemoteState::Failed { message }, None),
                }
            }),
        );
        *slot.remote.lock().unwrap() = Some(remote);
        remotes.insert(id.to_string(), slot);
        Ok(())
    }

    fn slot(&self, id: &str) -> Result<Arc<Slot>, String> {
        if let Some(s) = self.remotes.lock().unwrap().get(id) {
            return Ok(s.clone());
        }
        let dir = self.context.lock().unwrap().as_ref().map(|c| c.0.clone()).ok_or_else(|| crate::lang::tr("ikeTerm chưa khởi động xong", "ikeTerm has not finished starting"))?;
        let host = crate::remote_hosts::load(&dir).into_iter().find(|h| h.id == id).ok_or_else(|| crate::lang::tr(format!("không có host {id}"), format!("no host {id}")))?;
        self.start_remote(id, host.run_spec())?;
        self.remotes.lock().unwrap().get(id).cloned().ok_or_else(|| "host not started".to_string())
    }

    /// The link to a remote host, waiting for a connection that is being made, and failing with why when there is none.
    fn remote_core(&self, id: &str) -> Result<Arc<LinkCore>, String> {
        let slot = self.slot(id)?;
        let end = Instant::now() + REMOTE_WAIT;
        waiting(|| {
            let mut i = slot.inner.lock().unwrap();
            loop {
                match (&i.state, &i.core) {
                    (RemoteState::Connected, Some(core)) => return Ok(core.clone()),
                    (RemoteState::Connecting, _) => {}
                    (RemoteState::Retrying { error, seconds, .. }, _) => {
                        return Err(crate::lang::tr(format!("chưa nối được host {id}: {error} (thử lại sau {seconds} giây)"), format!("host {id} is not connected: {error} (trying again in {seconds} s)")))
                    }
                    (RemoteState::Failed { message }, _) => return Err(message.clone()),
                    _ => return Err(crate::lang::tr(format!("host {id} đang mất kết nối, đang nối lại"), format!("host {id} lost its connection and is connecting again"))),
                }
                let left = end.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    return Err(crate::lang::tr(format!("host {id} chưa nối xong"), format!("host {id} has not finished connecting")));
                }
                i = slot.changed.wait_timeout(i, left).unwrap().0;
            }
        })
    }

    /// Where a remote host's connection is, connecting it first when it was not asked for before. A host whose last try failed for good, or
    /// that is waiting to retry, is started again from the first try.
    pub fn connect_remote(&self, id: &str) -> Result<RemoteState, String> {
        let slot = self.slot(id)?;
        let again = matches!(slot.inner.lock().unwrap().state, RemoteState::Failed { .. } | RemoteState::Retrying { .. });
        if again {
            self.stop_remote(id);
        }
        let _ = self.remote_core(id);
        let slot = self.slot(id)?;
        let state = slot.inner.lock().unwrap().state.clone();
        Ok(state)
    }

    /// Ends the connection to a remote host (the host there goes on).
    /// The remote hosts connected now, read without connecting any: a poll must not bring back a host the user disconnected.
    pub fn connected_remotes(&self) -> Vec<String> {
        let slots: Vec<(String, Arc<Slot>)> = self.remotes.lock().unwrap().iter().map(|(id, s)| (id.clone(), s.clone())).collect();
        slots.into_iter().filter(|(_, s)| matches!(s.inner.lock().unwrap().state, RemoteState::Connected)).map(|(id, _)| id).collect()
    }

    /// The page's language: kept, and told to the hosts linked now. A host linked later is told as it is linked. Waits for none of
    /// them, and connects to none.
    pub fn set_language(&self, lang: &str) {
        let now = Some(crate::lang::known(lang).unwrap_or("vi"));
        {
            let mut page = self.lang.lock().unwrap_or_else(|e| e.into_inner());
            if page.0 != now {
                *page = (now, page.1 + 1);
            }
        }
        let local = match &*self.state.lock().unwrap() {
            State_::Host(core) => Some(core.clone()),
            _ => None,
        };
        let slots: Vec<Arc<Slot>> = self.remotes.lock().unwrap().values().cloned().collect();
        let remotes = slots.iter().filter_map(|s| s.inner.lock().unwrap().core.clone());
        local.into_iter().chain(remotes).for_each(|core| tell(&self.lang, core));
    }

    /// `desktop_status` of one host. A Desktop that turns out accepted may have been refused its language: the host is told now.
    fn desktop_status_of(&self, core: &Arc<LinkCore>, data_dir: Option<&Path>) -> DesktopStatus {
        let st = core.desktop_status(data_dir);
        if st.state == "accepted" {
            tell(&self.lang, core.clone());
        }
        st
    }

    pub fn stop_remote(&self, id: &str) {
        let slot = self.remotes.lock().unwrap().remove(id);
        if let Some(r) = slot.and_then(|s| s.remote.lock().unwrap().take()) {
            r.stop();
        }
    }

    /// Ends every remote connection, as the app ends. The hosts there go on.
    pub fn stop_remotes(&self) {
        let ids: Vec<String> = self.remotes.lock().unwrap().keys().cloned().collect();
        for id in ids {
            self.stop_remote(&id);
        }
    }

    fn down(&self) -> Option<HostDown> {
        match &*self.state.lock().unwrap() {
            State_::Down(down) => Some(down.clone()),
            _ => None,
        }
    }
}

/// Connects to the host of `dir` (starting one when none runs), and says how it went in `link`.
/// With no host to be had, the reason is kept for the page, which offers to try again.
pub fn init(link: &HostLink, dir: &Path, exe: &Path, emit: Arc<dyn Emit>) {
    let _one = link.recovering.lock().unwrap_or_else(|e| e.into_inner());
    *link.context.lock().unwrap() = Some((dir.to_path_buf(), emit.clone()));
    // the Desktop's key for the host of this machine (IKE-203); a damaged one is not replaced: the connection says it failed to prove
    let _ = crate::host_proto::proof::DesktopKey::ensure(dir, "local");
    // a host that was running before this app started is joined as it is, so the folder gets its mode here too
    crate::host::owner_only::dir(dir);
    match ensure_host(dir, exe) {
        Ok(client) => {
            let core = LinkCore::start(client, emit, true);
            link.set(State_::Host(core.clone()));
            tell(&link.lang, core);
        }
        Err(e) => link.set(State_::Down(e.into())),
    }
}

/// After the host was lost: connects again, starting a new host when none runs (a host that still runs is simply joined, and its
/// sessions are attached to by the next `pty_spawn` of the same id).
/// With a link that is not lost nothing changes. A failure is kept, so `host_status` says what the last try said.
pub fn recover(link: &HostLink, dir: &Path, exe: &Path, emit: Arc<dyn Emit>) -> Result<(), HostDown> {
    // one at a time, and looked at again once it is this one's turn: two would leave two links, and a late failure would undo a success
    let _one = link.recovering.lock().unwrap_or_else(|e| e.into_inner());
    if matches!(&*link.state.lock().unwrap(), State_::Host(core) if !core.is_lost()) {
        return Ok(());
    }
    match ensure_host(dir, exe) {
        Ok(client) => {
            let core = LinkCore::start(client, emit, true);
            link.set(State_::Host(core.clone()));
            tell(&link.lang, core);
            Ok(())
        }
        Err(e) => {
            let down = HostDown::from(e);
            link.set(State_::Down(down.clone()));
            Err(down)
        }
    }
}

/// The page's Recover button on the lost-host banner.
#[tauri::command]
pub async fn host_recover(app: AppHandle) -> Result<(), HostDown> {
    tauri::async_runtime::spawn_blocking(move || {
        let (dir, exe) = (crate::state::data_dir(&app).map_err(HostDown::last)?, std::env::current_exe().map_err(HostDown::last)?);
        let link = tauri::Manager::state::<HostLink>(&app);
        recover(&link, &dir, &exe, Arc::new(app.clone()))
    })
    .await
    .map_err(HostDown::last)?
}

/// `check.list` as the page reads it: the host's answer, whether that host runs checks (10.7), and its system (`null`: not known). The
/// last two are not on the wire of `check.list`.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ChecksHere {
    #[serde(flatten)]
    pub list: ChecksOk,
    pub can_run: bool,
    pub os: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostStatus {
    /// `host` or `down`.
    mode: &'static str,
    pid: Option<u32>,
    lost: bool,
    /// Why there is no host.
    reason: Option<String>,
    /// Trying again may help; false while there is a host.
    retry: bool,
    /// The host understands Tasks.
    tasks: bool,
    /// The host holds Grants, Gates and Plans: a Task is made with a grant only when this is true.
    delegation: bool,
    /// The host holds roles, workflows and their runs.
    workflows: bool,
    /// The host takes a Việc id in `wfrun.start` (cap `wfrun.item`): the give dialog offers a workflow only when this is true.
    item_start: bool,
    /// The host lists the cap `column_rules` (V1-8). `null` while there is no host: the Desktop then cannot tell, and runs no column timer.
    column_rules: Option<bool>,
    /// The host lists the cap `teams` (V2-3), `workflow_uses` (V2-4), `item_assignee` (V2-5), `agent_activity` (V3-2), `places` (V3-4), `transcripts` (V3-6) and `checks` (V4-1): the page
    /// knows before it writes or asks anything.
    /// `null` while there is no host.
    teams: Option<bool>,
    workflow_uses: Option<bool>,
    item_assignee: Option<bool>,
    agent_activity: Option<bool>,
    places: Option<bool>,
    checks: Option<bool>,
    /// The host lists the cap `checks.run` (V4-2): the page offers "Kiểm tra" by it, not by `checks`.
    checks_run: Option<bool>,
    /// The system this machine's host runs on; `null` while no host, or one that does not say.
    os: Option<String>,
    transcripts: Option<bool>,
    /// The host opens the local HTTP API (Phase 7).
    api: bool,
    sessions: Vec<SessionInfo>,
}

/// Off the main thread: it waits for a host that is still starting (IKE-366).
#[tauri::command(async)]
pub fn host_status(link: State<HostLink>) -> HostStatus {
    match link.core() {
        Some(core) => status_of(&core),
        None => status_down(link.down()),
    }
}

/// The status while there is no host: the `bool` caps false, the `Option` ones unknown (`null`).
fn status_down(down: Option<HostDown>) -> HostStatus {
    let retry = down.as_ref().is_some_and(|d| d.retry);
    HostStatus { mode: "down", pid: None, lost: false, reason: down.map(|d| d.reason), retry, tasks: false, delegation: false, workflows: false, item_start: false, column_rules: None, teams: None, workflow_uses: None, item_assignee: None, agent_activity: None, places: None, transcripts: None, checks: None, checks_run: None, os: None, api: false, sessions: vec![] }
}

fn status_of(core: &LinkCore) -> HostStatus {
    HostStatus { mode: "host", pid: Some(core.host_pid()), lost: core.is_lost(), reason: None, retry: false, tasks: core.has_tasks(), delegation: core.has_delegation(), workflows: core.has_workflows(), item_start: core.has_item_start(), column_rules: Some(core.has_column_rules()), teams: Some(core.lists(CAP_TEAMS)), workflow_uses: Some(core.lists(CAP_WORKFLOW_USES)), item_assignee: Some(core.lists(CAP_ITEM_ASSIGNEE)), agent_activity: Some(core.lists(CAP_AGENT_ACTIVITY)), places: Some(core.lists(CAP_PLACES)), transcripts: Some(core.lists(CAP_TRANSCRIPTS)), checks: Some(core.lists(CAP_CHECKS)), checks_run: Some(core.lists(CAP_CHECKS_RUN)), os: core.host_os(), api: core.has_api(), sessions: core.sessions() }
}

/// Connects to a remote host from the list in Settings (up to 30 seconds) and says where the connection is. Asking again after a failure for good
/// tries again from the start.
#[tauri::command]
pub async fn host_connect(app: AppHandle, host_id: String) -> Result<RemoteState, String> {
    tauri::async_runtime::spawn_blocking(move || tauri::Manager::state::<HostLink>(&app).connect_remote(&host_id)).await.map_err(|e| e.to_string())?
}

/// Ends the connection to a remote host; the host there goes on.
#[tauri::command]
pub fn host_disconnect(link: State<HostLink>, host_id: String) {
    link.stop_remote(&host_id);
}

/// The Task commands of the page. Each answers with the host's reason when there is no host, or when it has no Tasks.
#[allow(clippy::too_many_arguments)]
#[tauri::command(async)]
pub fn task_create(link: State<HostLink>, host_id: Option<String>, title: String, prompt: String, cwd: String, repo: Option<String>, legacy: Option<Legacy>, grant: Option<Grant>) -> Result<Task, String> {
    link.core_for(host_id.as_deref())?.task_create(NewTask { title, prompt, cwd, repo, legacy, grant })
}

#[tauri::command(async)]
pub fn gate_list(link: State<HostLink>, host_id: Option<String>, task: Option<String>, state: Option<GateState>, limit: Option<u32>) -> Result<Vec<Gate>, String> {
    link.core_for(host_id.as_deref())?.gate_list(GateList { task, state, limit })
}

/// The user's decision on a gate. The page calls this only from what the user clicked.
#[tauri::command(async)]
pub fn gate_decide(link: State<HostLink>, host_id: Option<String>, id: String, approve: bool, head: Option<String>, stamp: Option<String>, text_hash: Option<String>) -> Result<Gate, String> {
    link.core_for(host_id.as_deref())?.gate_decide(GateDecide { id, approve, head, stamp, text_hash })
}

/// The title, body and new branch name of a pending push gate (IKE-273), from the Desktop's push dialog.
#[tauri::command(async)]
pub fn gate_push_edit(link: State<HostLink>, host_id: Option<String>, id: String, title: String, body: String, branch: Option<String>) -> Result<Gate, String> {
    link.core_for(host_id.as_deref())?.gate_push_edit(GatePushEdit { id, title, body, branch })
}

/// A failed push again, or a pending push gate read again from its folder ("Kiểm tra lại").
#[tauri::command(async)]
pub fn gate_push_retry(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<Gate, String> {
    link.core_for(host_id.as_deref())?.gate_push_retry(id)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command(async)]
pub fn plan_propose(link: State<HostLink>, host_id: Option<String>, task: String, runtime: Option<String>, model: Option<String>, account: Option<String>, env: Option<std::collections::BTreeMap<String, String>>, env_remove: Option<Vec<String>>) -> Result<Execution, String> {
    link.core_for(host_id.as_deref())?.plan_propose(PlanPropose { task, runtime, model, account, env: env.unwrap_or_default(), env_remove: env_remove.unwrap_or_default() })
}

#[tauri::command(async)]
pub fn plan_get(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<Plan, String> {
    link.core_for(host_id.as_deref())?.plan_get(&id)
}

#[tauri::command(async)]
pub fn plan_list(link: State<HostLink>, host_id: Option<String>, task: Option<String>, state: Option<PlanState>, limit: Option<u32>) -> Result<Vec<Plan>, String> {
    link.core_for(host_id.as_deref())?.plan_list(PlanList { task, state, limit })
}

/// The user's decision on a proposed Plan. Approving runs it: `runtime`, `model`, `account`, `env`, `permissions` and `limits` are how every
/// step runs, kept by the host in memory only.
#[allow(clippy::too_many_arguments)]
#[tauri::command(async)]
pub fn plan_decide(
    link: State<HostLink>, host_id: Option<String>,
    id: String,
    approve: bool,
    runtime: Option<String>,
    model: Option<String>,
    account: Option<String>,
    env: Option<std::collections::BTreeMap<String, String>>,
    env_remove: Option<Vec<String>>,
    permissions: Option<PermissionsArg>,
    limits: Option<LimitsArg>,
    max_parallel: Option<u32>,
    placement: Option<Placement>,
) -> Result<Plan, String> {
    link.core_for(host_id.as_deref())?.plan_decide(PlanDecide { id, approve, runtime, model, account, env: env.unwrap_or_default(), env_remove: env_remove.unwrap_or_default(), permissions, limits, max_parallel, placement })
}

#[tauri::command(async)]
pub fn plan_cancel(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<Plan, String> {
    link.core_for(host_id.as_deref())?.plan_cancel(&id)
}

/// The roles and workflows the host owns (Phase 4). Each answers with the host's reason when there is no host, or when it has no workflows.
#[tauri::command(async)]
pub fn role_save(link: State<HostLink>, host_id: Option<String>, role: Role) -> Result<Role, String> {
    link.core_for(host_id.as_deref())?.role_save(role)
}

#[tauri::command(async)]
pub fn role_list(link: State<HostLink>, host_id: Option<String>) -> Result<Vec<Role>, String> {
    link.core_for(host_id.as_deref())?.role_list()
}

#[tauri::command(async)]
pub fn role_delete(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<(), String> {
    link.core_for(host_id.as_deref())?.role_delete(&id)
}

#[tauri::command(async)]
pub fn workflow_save(link: State<HostLink>, host_id: Option<String>, workflow: Workflow) -> Result<Workflow, String> {
    link.core_for(host_id.as_deref())?.workflow_save(workflow)
}

/// How many nodes the graph of `workflow` has, for the editor's limit (docs/v5-run-canvas-spec.md 16.4). Asks no host.
#[tauri::command]
pub fn workflow_nodes(workflow: Workflow) -> u32 {
    crate::host::graph::graph_of(&workflow).nodes.len() as u32
}

#[tauri::command(async)]
pub fn workflow_get(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<Workflow, String> {
    link.core_for(host_id.as_deref())?.workflow_get(&id)
}

#[tauri::command(async)]
pub fn workflow_list(link: State<HostLink>, host_id: Option<String>) -> Result<Vec<WorkflowSummary>, String> {
    link.core_for(host_id.as_deref())?.workflow_list()
}

#[tauri::command(async)]
pub fn wfrun_delete(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<(), String> {
    link.core_for(host_id.as_deref())?.wfrun_delete(&id)
}

#[tauri::command(async)]
pub fn workflow_delete(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<(), String> {
    link.core_for(host_id.as_deref())?.workflow_delete(&id)
}

#[tauri::command]
pub fn hosts_connected(link: State<HostLink>) -> Vec<String> {
    link.connected_remotes()
}

#[tauri::command(async)]
pub fn host_monitor_list(link: State<HostLink>, host_id: Option<String>) -> Result<Vec<HostMonitor>, String> {
    link.core_for(host_id.as_deref())?.monitor_list()
}

#[tauri::command(async)]
pub fn host_monitor_save(link: State<HostLink>, host_id: Option<String>, monitor: HostMonitor) -> Result<HostMonitor, String> {
    link.core_for(host_id.as_deref())?.monitor_save(monitor)
}

#[tauri::command(async)]
pub fn host_monitor_delete(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<(), String> {
    link.core_for(host_id.as_deref())?.monitor_delete(&id)
}

#[tauri::command(async)]
pub fn host_monitor_run(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<(), String> {
    link.core_for(host_id.as_deref())?.monitor_run(&id)
}

#[tauri::command(async)]
pub fn host_monitor_test(link: State<HostLink>, host_id: Option<String>, monitor: HostMonitor) -> Result<Vec<Value>, String> {
    link.core_for(host_id.as_deref())?.monitor_test(monitor)
}

#[tauri::command(async)]
pub fn host_review_read(link: State<HostLink>, host_id: Option<String>, task: String, base: Option<String>) -> Result<ReviewOk, String> {
    link.core_for(host_id.as_deref())?.review_read(task, base)
}

#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn host_review_pr_create(
    link: State<HostLink>,
    host_id: Option<String>,
    task: String,
    stamp: String,
    base: String,
    branch: Option<String>,
    title: String,
    body: String,
    head: Option<String>,
    remote: Option<String>,
) -> Result<ReviewPrOk, String> {
    link.core_for(host_id.as_deref())?.review_pr_create(ReviewPrCreate { task, stamp, base, branch, title, body, head, remote })
}

#[tauri::command(async)]
pub fn host_review_diff(link: State<HostLink>, host_id: Option<String>, task: String, base: String, file: String) -> Result<String, String> {
    link.core_for(host_id.as_deref())?.review_diff(ReviewDiff { task, base, file })
}

#[tauri::command(async)]
pub fn host_monitor_webhook_secret(link: State<HostLink>, host_id: Option<String>, id: String, value: Option<String>) -> Result<Option<String>, String> {
    link.core_for(host_id.as_deref())?.monitor_webhook_secret(id, value)
}

#[tauri::command(async)]
pub fn host_monitor_rule_approve(link: State<HostLink>, host_id: Option<String>, id: String, approval_hash: Option<String>) -> Result<HostMonitor, String> {
    link.core_for(host_id.as_deref())?.monitor_rule_approve(&id, approval_hash)
}

/// Sends the token `name` of this machine to a remote host, once the user confirmed it in the monitor's form. The token never passes the page.
#[tauri::command(async)]
pub fn host_monitor_secret_push(app: AppHandle, link: State<HostLink>, host_id: Option<String>, name: String) -> Result<(), String> {
    let dir = crate::state::data_dir(&app)?;
    link.core_for(host_id.as_deref())?.monitor_secret_push(&dir, &name)
}

#[tauri::command(async)]
pub fn workflow_export(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<WorkflowBundle, String> {
    link.core_for(host_id.as_deref())?.workflow_export(&id)
}

#[tauri::command(async)]
pub fn extension_install(link: State<HostLink>, host_id: Option<String>, install: ExtInstall) -> Result<Extension, String> {
    link.core_for(host_id.as_deref())?.extension_install(install)
}

#[tauri::command(async)]
pub fn extension_list(link: State<HostLink>, host_id: Option<String>) -> Result<Vec<Extension>, String> {
    link.core_for(host_id.as_deref())?.extension_list()
}

#[tauri::command(async)]
pub fn extension_panel(link: State<HostLink>, host_id: Option<String>, ask: ExtPanelAsk) -> Result<serde_json::Value, String> {
    link.core_for(host_id.as_deref())?.extension_panel(ask)
}

/// The local HTTP API (Phase 7): this machine's host only, so none of these takes a host.
#[tauri::command(async)]
pub fn phone_status(link: State<HostLink>) -> Result<PhoneState, String> {
    link.core_for(None)?.phone_status()
}
#[tauri::command(async)]
pub fn phone_pair(link: State<HostLink>, user_id: String) -> Result<PhoneState, String> {
    link.core_for(None)?.phone_pair(user_id)
}
#[tauri::command(async)]
pub fn phone_enable(link: State<HostLink>, enabled: bool) -> Result<PhoneState, String> {
    link.core_for(None)?.phone_enable(enabled)
}
#[tauri::command(async)]
pub fn phone_profile_get(link: State<HostLink>) -> Result<PhoneProfile, String> {
    link.core_for(None)?.phone_profile_get()
}
#[tauri::command(async)]
pub fn phone_profile_set(link: State<HostLink>, profile: PhoneProfile) -> Result<PhoneProfile, String> {
    link.core_for(None)?.phone_profile_set(profile)
}
#[tauri::command(async)]
pub fn phone_revoke(link: State<HostLink>) -> Result<PhoneState, String> {
    link.core_for(None)?.phone_revoke()
}
/// What `desktop_status` tells the page. `state`: `accepted`; `waiting` (another Desktop must accept this one); `failed` (`message`);
/// `nokey` (this Desktop has no key: it is not the Desktop); `trusted` (a host from before proofs, which takes the name as said).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopStatus {
    state: &'static str,
    message: Option<String>,
    keys: Vec<DesktopKeyInfo>,
    /// This Desktop's own key for the host, to mark it in the list.
    me: Option<String>,
    /// The host enforces roles (its `hello` lists the cap `roles`): false for a host from before IKE-277.
    roles: bool,
    /// The process id of the host of this machine, to stop it by hand when a Desktop cannot prove itself; none for a remote host.
    host_pid: Option<u32>,
    /// Absolute paths to remove for that recovery; empty unless the host is this machine's and the state is `waiting`, `failed` or `nokey`.
    reset_files: Vec<String>,
}

#[tauri::command(async)]
pub fn desktop_status(app: AppHandle, link: State<HostLink>, host_id: Option<String>) -> Result<DesktopStatus, String> {
    let dir = crate::state::data_dir(&app).ok();
    let mut st = link.desktop_status_of(&link.core_for(host_id.as_deref())?, dir.as_deref());
    let id = host_id.filter(|h| !h.is_empty()).unwrap_or_else(|| LOCAL.to_string());
    st.me = crate::state::data_dir(&app).ok().and_then(|d| crate::host_proto::proof::DesktopKey::load(&d, &id).ok().flatten()).map(|k| k.public());
    Ok(st)
}
#[tauri::command(async)]
pub fn desktop_key_change(link: State<HostLink>, host_id: Option<String>, public_key: String, accept: bool) -> Result<Vec<DesktopKeyInfo>, String> {
    link.core_for(host_id.as_deref())?.desktop_key_change(public_key, accept)
}
#[tauri::command(async)]
pub fn events_page(link: State<HostLink>, host_id: Option<String>, page: EventsPage) -> Result<Option<EventsPageOk>, String> {
    link.core_for(host_id.as_deref())?.events_page(page)
}
#[tauri::command(async)]
pub fn sandbox_get(link: State<HostLink>, host_id: Option<String>) -> Result<Option<SandboxState>, String> {
    link.core_for(host_id.as_deref())?.sandbox_get()
}
/// Where this host keeps its tokens, and the two asks: `retry` (after "unavailable") and `in_file` (the per-host switch). None: an old host.
#[tauri::command(async)]
pub fn secret_store(link: State<HostLink>, host_id: Option<String>, retry: Option<bool>, in_file: Option<bool>) -> Result<Option<SecretStoreState>, String> {
    link.core_for(host_id.as_deref())?.secret_store(SecretStoreArgs { retry: retry.unwrap_or(false), in_file })
}
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn sandbox_set(link: State<HostLink>, host_id: Option<String>, off: bool, domains: Vec<String>, only_fenced: bool, allow_unfenced: Option<bool>, env_extra: Option<Vec<String>>, read_extra: Option<Vec<String>>) -> Result<SandboxState, String> {
    link.core_for(host_id.as_deref())?.sandbox_set(SandboxSet { off, domains, only_fenced, allow_unfenced: allow_unfenced.unwrap_or(false), env_extra, read_extra })
}
/// The kill switch's state of this host; null for a host that has no stop (V1-7).
#[tauri::command(async)]
pub fn automatic_get(link: State<HostLink>, host_id: Option<String>) -> Result<Option<AutomaticState>, String> {
    link.core_for(host_id.as_deref())?.automatic_get()
}
#[tauri::command(async)]
pub fn automatic_stop(link: State<HostLink>, host_id: Option<String>) -> Result<AutomaticStopOk, String> {
    link.core_for(host_id.as_deref())?.automatic_stop()
}
#[tauri::command(async)]
pub fn automatic_rearm(link: State<HostLink>, host_id: Option<String>) -> Result<AutomaticState, String> {
    link.core_for(host_id.as_deref())?.automatic_rearm()
}
#[tauri::command(async)]
pub fn phone_web_status(link: State<HostLink>) -> Result<PhoneWebState, String> {
    link.core_for(None)?.phone_web_status()
}
#[tauri::command(async)]
pub fn phone_web_enable(link: State<HostLink>, enabled: bool) -> Result<PhoneWebState, String> {
    link.core_for(None)?.phone_web_enable(enabled)
}
#[tauri::command(async)]
pub fn phone_web_pair(link: State<HostLink>) -> Result<PhoneWebState, String> {
    link.core_for(None)?.phone_web_pair()
}
#[tauri::command(async)]
pub fn phone_web_set(link: State<HostLink>, ts_name: Option<String>, lan: Option<bool>, pin: Option<String>, lan_approve: Option<bool>) -> Result<PhoneWebState, String> {
    link.core_for(None)?.phone_web_set(PhoneWebSet { ts_name, lan, pin, lan_approve })
}
#[tauri::command(async)]
pub fn phone_web_unlock(link: State<HostLink>) -> Result<PhoneWebState, String> {
    link.core_for(None)?.phone_web_unlock()
}
#[tauri::command(async)]
pub fn phone_web_revoke(link: State<HostLink>, device: String) -> Result<PhoneWebState, String> {
    link.core_for(None)?.phone_web_revoke(device)
}
#[tauri::command(async)]
pub fn api_token_create(link: State<HostLink>, name: String, scopes: Vec<String>) -> Result<ApiTokenOk, String> {
    link.core_for(None)?.api_token_create(ApiTokenCreate { name, scopes })
}

#[tauri::command(async)]
pub fn api_token_list(link: State<HostLink>) -> Result<ApiTokenListOk, String> {
    link.core_for(None)?.api_token_list()
}

#[tauri::command(async)]
pub fn api_token_revoke(link: State<HostLink>, id: String) -> Result<(), String> {
    link.core_for(None)?.api_token_revoke(&id)
}

#[tauri::command(async)]
pub fn api_request_list(link: State<HostLink>, host_id: Option<String>, state: Option<String>) -> Result<Vec<ApiRequest>, String> {
    link.core_for(host_id.as_deref())?.api_request_list(state)
}

#[tauri::command(async)]
pub fn api_request_get(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<ApiRequest, String> {
    link.core_for(host_id.as_deref())?.api_request_get(&id)
}

#[tauri::command(async)]
pub fn api_request_approve(link: State<HostLink>, host_id: Option<String>, id: String, run: Option<WfRunStart>) -> Result<ApiRequest, String> {
    link.core_for(host_id.as_deref())?.api_request_approve(ApiRequestApprove { id, run })
}

#[tauri::command(async)]
pub fn api_request_reject(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<ApiRequest, String> {
    link.core_for(host_id.as_deref())?.api_request_reject(&id)
}

#[tauri::command(async)]
pub fn extension_remove(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<(), String> {
    link.core_for(host_id.as_deref())?.extension_remove(&id)
}

#[tauri::command(async)]
pub fn workflow_import(link: State<HostLink>, host_id: Option<String>, bundle: WorkflowBundle) -> Result<Workflow, String> {
    link.core_for(host_id.as_deref())?.workflow_import(bundle)
}

/// The Desktop's Framework, once, into a host that has no workflow yet.
#[tauri::command(async)]
pub fn framework_import(link: State<HostLink>, host_id: Option<String>, import: FrameworkImport) -> Result<ImportedOk, String> {
    link.core_for(host_id.as_deref())?.framework_import(import)
}

/// The user starts a workflow: `start` says what to do and how the steps run, and (in `agents`) which repo agent each role works as.
#[tauri::command(async)]
pub fn wfrun_start(link: State<HostLink>, host_id: Option<String>, start: WfRunStart) -> Result<WorkflowRun, String> {
    link.core_for(host_id.as_deref())?.wfrun_start(start)
}

#[tauri::command(async)]
pub fn wfrun_get(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<WorkflowRun, String> {
    link.core_for(host_id.as_deref())?.wfrun_get(&id)
}

#[tauri::command(async)]
pub fn wfrun_list(link: State<HostLink>, host_id: Option<String>, workflow: Option<String>, state: Option<RunState>, limit: Option<u32>) -> Result<Vec<WorkflowRun>, String> {
    link.core_for(host_id.as_deref())?.wfrun_list(WfRunList { workflow, state, limit })
}

#[tauri::command(async)]
pub fn wfrun_cancel(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<WorkflowRun, String> {
    link.core_for(host_id.as_deref())?.wfrun_cancel(&id)
}

/// The user lets a failed or cancelled run go on. The page calls this only from what the user confirmed.
#[tauri::command(async)]
pub fn wfrun_resume(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<WorkflowRun, String> {
    link.core_for(host_id.as_deref())?.wfrun_resume(&id)
}

/// Figures of the runs a host keeps (IKE-241); `None` from an older host.
#[tauri::command(async)]
pub fn eval_stats(link: State<HostLink>, host_id: Option<String>, days: u32, by: String) -> Result<Option<EvalStats>, String> {
    link.core_for(host_id.as_deref())?.eval_stats(days, &by)
}

/// How busy a host is, for the least busy pick (IKE-243); `None` from an older host.
#[tauri::command(async)]
pub fn host_load(link: State<HostLink>, host_id: Option<String>, cwd: Option<String>) -> Result<Option<HostLoad>, String> {
    link.core_for(host_id.as_deref())?.host_load(cwd)
}

/// The notes a host keeps for a repo, or every repo (IKE-242); `None` from an older host.
#[tauri::command(async)]
pub fn note_list(link: State<HostLink>, host_id: Option<String>, repo: Option<String>) -> Result<Option<NotesOk>, String> {
    link.core_for(host_id.as_deref())?.note_list(repo)
}

/// The page calls the three below only from what the user typed or clicked.
#[tauri::command(async)]
pub fn note_add(link: State<HostLink>, host_id: Option<String>, repo: String, text: String) -> Result<RepoNote, String> {
    link.core_for(host_id.as_deref())?.note_add(repo, text)
}

#[tauri::command(async)]
pub fn note_update(link: State<HostLink>, host_id: Option<String>, id: String, text: String) -> Result<RepoNote, String> {
    link.core_for(host_id.as_deref())?.note_update(id, text)
}

#[tauri::command(async)]
pub fn note_delete(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<(), String> {
    link.core_for(host_id.as_deref())?.note_delete(id)
}

/// The user's word that a manual stage is done (`ok`) or failed. The page calls this only from what the user clicked.
#[tauri::command(async)]
pub fn wfrun_stage_done(link: State<HostLink>, host_id: Option<String>, id: String, stage: String, ok: bool, note: Option<String>) -> Result<WorkflowRun, String> {
    link.core_for(host_id.as_deref())?.wfrun_stage_done(WfStageDone { id, stage, ok, note })
}

#[tauri::command(async)]
pub fn task_get(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<TaskWithExecutions, String> {
    link.core_for(host_id.as_deref())?.task_get(&id)
}

#[tauri::command(async)]
pub fn task_list(link: State<HostLink>, host_id: Option<String>, observed: Option<TaskObserved>, limit: Option<u32>, before: Option<String>) -> Result<Vec<Task>, String> {
    link.core_for(host_id.as_deref())?.task_list(TaskList { observed, limit, before })
}

#[tauri::command(async)]
pub fn task_cancel(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<(), String> {
    link.core_for(host_id.as_deref())?.task_cancel(&id)
}

/// Runs a Task: the arguments are those of `pty_spawn` (the page builds the Claude command as it does for a tab) plus the Task and the
/// session id the run takes. The page attaches to the session with `pty_attach` to watch it.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn execution_start(
    app: AppHandle,
    link: State<HostLink>,
    task: String,
    id: String,
    cols: u16,
    rows: u16,
    command: Vec<String>,
    cwd: Option<String>,
    config_dir: Option<String>,
    primary: Option<String>,
    claude_session: Option<String>,
) -> Result<Execution, String> {
    let core = link.connected()?;
    core.execution_start(&task, &id, cols, rows, &crate::pty::build_launch(&app, &command, cwd, config_dir, primary)?, claude_session)
}

/// The runtimes the host can run Executions through (empty for a host that has none).
#[tauri::command(async)]
pub fn runtime_list(link: State<HostLink>, host_id: Option<String>) -> Result<Vec<String>, String> {
    Ok(link.core_for(host_id.as_deref())?.runtime_list())
}

/// Runs a Task through a runtime (`claude`, and `fake` in debug builds). `headless` needs only the Task and what the run may do; the host
/// starts Claude in the Task's folder with the Task's prompt (or `prompt`, for this run only) and `account` is the Claude configuration
/// folder to use. `interactive` also takes what `execution_start` takes (`id`, `cols`, `rows`, `command`, `cwd`, `primary`): the page builds
/// the Claude command as for a tab, and the host adds the hooks.
#[allow(clippy::too_many_arguments)]
#[tauri::command(async)]
pub fn execution_run(
    app: AppHandle,
    link: State<HostLink>, host_id: Option<String>,
    task: String,
    runtime: String,
    mode: Option<RunMode>,
    model: Option<String>,
    permissions: Option<PermissionsArg>,
    limits: Option<LimitsArg>,
    resume: Option<String>,
    prompt: Option<String>,
    account: Option<String>,
    id: Option<String>,
    cols: Option<u16>,
    rows: Option<u16>,
    command: Option<Vec<String>>,
    cwd: Option<String>,
    primary: Option<String>,
    can_wait: Option<bool>,
) -> Result<RunAnswer, String> {
    let core = link.core_for(host_id.as_deref())?;
    let mut start = ExecutionStart { task, runtime: Some(runtime), mode, model, permissions, limits, resume, prompt, account: account.clone(), cwd: cwd.clone(), can_wait: can_wait.unwrap_or(false), ..Default::default() };
    if let Some(command) = command {
        let launch = crate::pty::build_launch(&app, &command, cwd, account, primary)?;
        start.session = id;
        start.cols = cols;
        start.rows = rows;
        start.argv = launch.argv;
        start.cwd = Some(launch.cwd.to_string_lossy().into_owned());
        start.env = launch.env;
        start.env_remove = launch.env_remove;
    }
    core.execution_run_or_wait(start)
}

#[tauri::command(async)]
pub fn execution_cancel(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<(), String> {
    link.core_for(host_id.as_deref())?.execution_cancel(&id)
}

/// Attaches the page to a session the host already runs, from where its output reached last (or the start).
#[tauri::command]
pub fn pty_attach(link: State<HostLink>, id: String, since_seq: Option<u64>) -> Result<AttachOk, String> {
    link.connected()?.attach(&id, since_seq.unwrap_or(0))
}

/// Not in `LINE`, since the order of these does not matter, and not on the main thread.
#[tauri::command(async)]
pub fn pty_seen(link: State<HostLink>, id: String, n: u64) -> Result<(), String> {
    link.connected()?.seen(&id, n)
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
    /// The link when there is one now: never waits.
    fn ready(&self) -> Option<Arc<LinkCore>> {
        match &*self.state.lock().unwrap() {
            State_::Host(core) => Some(core.clone()),
            _ => None,
        }
    }

    /// What a quit does, and the sessions to ask about. While the host is still starting it quits at once and keeps what an earlier run
    /// left, also with "stop all" set (IKE-366).
    fn quit_now(&self, action: &str) -> (QuitStep, Vec<String>) {
        if matches!(*self.state.lock().unwrap(), State_::Starting) {
            return (QuitStep::Quit { keep: true }, vec![]);
        }
        match self.running() {
            Some(running) => (quit_step(action, running.len()), running),
            // an unknown number is not zero: only the setting that says stop ends them
            None => (QuitStep::Quit { keep: action != "stop" }, vec![]),
        }
    }

    /// The sessions the host runs (none when there is no host), or `None` when there is one and it cannot be asked.
    fn running(&self) -> Option<Vec<String>> {
        let Some(core) = self.core() else { return Some(vec![]) };
        if core.is_lost() {
            return None;
        }
        let list = core.client.call::<ListOk>(Command::List(Empty {})).ok()?;
        Some(list.sessions.into_iter().filter(|s| s.observed == Observed::Running).map(|s| s.session).collect())
    }

    /// The sessions are left running (`keep`) or stopped when the app ends.
    pub fn choose(&self, keep: bool) {
        self.choice.store(if keep { CHOSE_KEEP } else { CHOSE_STOP }, Ordering::Relaxed);
    }
}

/// When the app ends: the sessions are kept or stopped as chosen. Quitting by the system (Dock menu, `osascript`, shutdown) cannot
/// be intercepted, so nothing was chosen: the setting decides, and "ask" keeps them running (reopening attaches again; nothing is lost).
pub fn on_exit(link: &HostLink, action: &str) {
    // the ssh connections end with the app; the hosts they reach go on
    link.stop_remotes();
    let keep = match link.choice.load(Ordering::Relaxed) {
        CHOSE_KEEP => true,
        CHOSE_STOP => false,
        _ => action != "stop",
    };
    if keep {
        return;
    }
    if let Some(core) = link.ready() {
        core.kill_all();
    }
}

/// The user asked to quit (⌘Q, the last window closing): quit at once, or ask the page, as the setting and the sessions say.
pub fn request_quit(app: &AppHandle) {
    let app = app.clone();
    // not on the main thread: the list of sessions comes from the host, which may be slow to answer
    std::thread::spawn(move || {
        let link = tauri::Manager::state::<HostLink>(&app);
        let (step, running) = link.quit_now(&crate::config::quit_action(&app));
        match step {
            QuitStep::Quit { keep } => {
                link.choose(keep);
                app.exit(0);
            }
            QuitStep::Ask => {
                let _ = Emitter::emit(&app, "quit-requested", running);
            }
        }
    });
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

// ---- the Việc and the audit record (IKE-308): typed commands, this machine's host only. The first line of each is `local`, which refuses a named
// remote host before any link is made to it (D-J); the page calls `invoke("host_item_move", { hostId, args: { id, to, shownStatus, shownRev } })`.

pub(crate) fn local(link: &HostLink, host_id: Option<&str>) -> Result<Arc<LinkCore>, HostError> {
    local_only(host_id)?;
    link.core_for(None).map_err(|m| host_error("no_host", m))
}

#[tauri::command(async)]
pub fn host_item_create(link: State<HostLink>, host_id: Option<String>, args: ItemCreate) -> Result<ItemOk, HostError> {
    local(&link, host_id.as_deref())?.item_create(args)
}
#[tauri::command(async)]
pub fn host_item_get(link: State<HostLink>, host_id: Option<String>, args: ItemGet) -> Result<ItemOk, HostError> {
    local(&link, host_id.as_deref())?.item_get(args)
}
#[tauri::command(async)]
pub fn host_item_list(link: State<HostLink>, host_id: Option<String>, args: ItemList) -> Result<ItemListOk, HostError> {
    local(&link, host_id.as_deref())?.item_list(args)
}
#[tauri::command(async)]
pub fn host_item_edit(link: State<HostLink>, host_id: Option<String>, args: ItemEdit) -> Result<ItemOk, HostError> {
    local(&link, host_id.as_deref())?.item_edit(args)
}
#[tauri::command(async)]
pub fn host_bot_cancel(link: State<HostLink>, host_id: Option<String>, args: BotCancel) -> Result<BotCancelOk, HostError> {
    local(&link, host_id.as_deref())?.bot_cancel(args)
}
#[tauri::command(async)]
pub fn host_item_move(link: State<HostLink>, host_id: Option<String>, args: ItemMove) -> Result<ItemOk, HostError> {
    local(&link, host_id.as_deref())?.item_move(args)
}
#[tauri::command(async)]
pub fn host_item_close(link: State<HostLink>, host_id: Option<String>, args: ItemClose) -> Result<ItemOk, HostError> {
    local(&link, host_id.as_deref())?.item_close(args)
}
#[tauri::command(async)]
pub fn host_item_block(link: State<HostLink>, host_id: Option<String>, args: ItemBlock) -> Result<ItemOk, HostError> {
    local(&link, host_id.as_deref())?.item_block(args)
}
#[tauri::command(async)]
pub fn host_item_link(link: State<HostLink>, host_id: Option<String>, args: ItemLink) -> Result<ItemOk, HostError> {
    local(&link, host_id.as_deref())?.item_link(args)
}
#[tauri::command(async)]
pub fn host_item_unlink(link: State<HostLink>, host_id: Option<String>, args: ItemUnlink) -> Result<(), HostError> {
    local(&link, host_id.as_deref())?.item_unlink(args)
}
/// `None`: a host before the read model, which has no cap `item.view` (the page falls back to `host_item_list` and `host_item_get`).
#[tauri::command(async)]
pub fn host_item_board(link: State<HostLink>, host_id: Option<String>, args: ItemList) -> Result<Option<ItemBoardOk>, HostError> {
    local(&link, host_id.as_deref())?.item_board(args)
}
#[tauri::command(async)]
pub fn host_item_detail(link: State<HostLink>, host_id: Option<String>, args: ItemGet) -> Result<Option<ItemDetailOk>, HostError> {
    local(&link, host_id.as_deref())?.item_detail(args)
}
#[tauri::command(async)]
pub fn host_item_events(link: State<HostLink>, host_id: Option<String>, args: ItemEvents) -> Result<Option<ItemEventsOk>, HostError> {
    local(&link, host_id.as_deref())?.item_events(args)
}
// ---- column rules (V1-8): this machine's host only, the cap first (`column_rule.rs` of the wire is `host_proto/column_rule.rs`).
/// `None`: a host without the cap.
#[tauri::command(async)]
pub fn host_column_rule_list(link: State<HostLink>, host_id: Option<String>, args: ColumnRuleList) -> Result<Option<ColumnRulesOk>, HostError> {
    local(&link, host_id.as_deref())?.column_rule_list(args)
}
#[tauri::command(async)]
pub fn host_column_rule_save(link: State<HostLink>, host_id: Option<String>, args: ColumnRule) -> Result<ColumnRuleOk, HostError> {
    local(&link, host_id.as_deref())?.column_rule_save(args)
}
#[tauri::command(async)]
pub fn host_column_rule_approve(link: State<HostLink>, host_id: Option<String>, args: ColumnRuleApprove) -> Result<ColumnRuleOk, HostError> {
    local(&link, host_id.as_deref())?.column_rule_approve(args)
}
#[tauri::command(async)]
pub fn host_column_rule_disable(link: State<HostLink>, host_id: Option<String>, args: IdRef) -> Result<ColumnRuleOk, HostError> {
    local(&link, host_id.as_deref())?.column_rule_disable(args)
}
#[tauri::command(async)]
pub fn host_column_rule_delete(link: State<HostLink>, host_id: Option<String>, args: IdRef) -> Result<(), HostError> {
    local(&link, host_id.as_deref())?.column_rule_delete(args)
}
// ---- agent definitions (V2-1, forwarded in V2-2): this machine's host only, the cap first. No screen calls them yet (Gate A).
#[tauri::command(async)]
pub fn host_agent_activity(link: State<HostLink>, host_id: Option<String>) -> Result<AgentActivityOk, HostError> {
    local(&link, host_id.as_deref())?.agent_activity()
}
// ---- check lists (V4-1): any host, as `execution_run`.
#[tauri::command(async)]
pub fn host_check_list(link: State<HostLink>, host_id: Option<String>, args: CheckListArgs) -> Result<ChecksHere, HostError> {
    link.core_for(host_id.as_deref()).map_err(|m| host_error("no_host", m))?.check_list(args)
}
#[tauri::command(async)]
pub fn host_check_save(link: State<HostLink>, host_id: Option<String>, args: CheckSave) -> Result<CheckSaved, HostError> {
    link.core_for(host_id.as_deref()).map_err(|m| host_error("no_host", m))?.check_save(args)
}
// ---- running checks (V4-2): any host that lists `checks.run`.
#[tauri::command(async)]
pub fn host_check_run(link: State<HostLink>, host_id: Option<String>, args: CheckRunArgs) -> Result<CheckRunsOk, HostError> {
    link.core_for(host_id.as_deref()).map_err(|m| host_error("no_host", m))?.check_run(args)
}
#[tauri::command(async)]
pub fn host_check_get(link: State<HostLink>, host_id: Option<String>, args: IdRef) -> Result<CheckGot, HostError> {
    link.core_for(host_id.as_deref()).map_err(|m| host_error("no_host", m))?.check_get(args)
}

#[tauri::command(async)]
pub fn host_check_unmet(link: State<HostLink>, host_id: Option<String>, args: CheckUnmetArgs) -> Result<CheckUnmetOk, HostError> {
    local(&link, host_id.as_deref())?.check_unmet(args)
}

#[tauri::command(async)]
pub fn host_workflow_look(link: State<HostLink>, host_id: Option<String>, args: IdRef) -> Result<HostWorkflow, HostError> {
    link.core_for(host_id.as_deref()).map_err(|m| host_error("no_host", m))?.workflow_look(&args.id)
}

#[tauri::command(async)]
pub fn host_workflow_put(link: State<HostLink>, host_id: Option<String>, args: WorkflowPut) -> Result<WorkflowPutOk, HostError> {
    link.core_for(host_id.as_deref()).map_err(|m| host_error("no_host", m))?.workflow_put(args)
}

#[tauri::command(async)]
pub fn host_check_stop(link: State<HostLink>, host_id: Option<String>, args: IdRef) -> Result<(), HostError> {
    link.core_for(host_id.as_deref()).map_err(|m| host_error("no_host", m))?.check_stop(args)
}
#[tauri::command(async)]
pub fn host_check_results(link: State<HostLink>, host_id: Option<String>, args: CheckResultsArgs) -> Result<CheckResults, HostError> {
    link.core_for(host_id.as_deref()).map_err(|m| host_error("no_host", m))?.check_results(args)
}
// ---- the limit of runs (V3-4): any host, as `execution_run`.
#[tauri::command(async)]
pub fn host_place_list(link: State<HostLink>, host_id: Option<String>) -> Result<PlacesOk, HostError> {
    link.core_for(host_id.as_deref()).map_err(|m| host_error("no_host", m))?.place_list()
}
#[tauri::command(async)]
pub fn host_place_limit(link: State<HostLink>, host_id: Option<String>, limit: Value) -> Result<(), HostError> {
    // a `Value`, not an `Option`: Tauri refuses a call that names no `limit`, where an `Option` would read it as `null` and clear the limit.
    // What is no limit goes on as the wire reads it, and the host refuses it.
    let PlaceLimit { limit } = serde_json::from_value(json!({ "limit": limit })).map_err(|e| host_error("invalid_args", e.to_string()))?;
    link.core_for(host_id.as_deref()).map_err(|m| host_error("no_host", m))?.place_limit(limit)
}
#[tauri::command(async)]
pub fn host_place_cancel(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<(), HostError> {
    link.core_for(host_id.as_deref()).map_err(|m| host_error("no_host", m))?.place_cancel(&id)
}

// ---- the record of a run (V3-6): any host, as the limit of runs.
#[tauri::command(async)]
pub fn host_wfrun_nodes(link: State<HostLink>, host_id: Option<String>, id: String) -> Result<RunNodesOk, HostError> {
    link.core_for(host_id.as_deref()).map_err(|m| host_error("no_host", m))?.wfrun_nodes(id)
}

#[tauri::command(async)]
pub fn host_wfrun_compare(link: State<HostLink>, host_id: Option<String>, id: String, with: String) -> Result<RunCompareOk, HostError> {
    link.core_for(host_id.as_deref()).map_err(|m| host_error("no_host", m))?.wfrun_compare(id, with)
}

#[tauri::command(async)]
pub fn host_wfrun_node_text(link: State<HostLink>, host_id: Option<String>, id: String, node: String, whole: Option<bool>) -> Result<RunNodeTextOk, HostError> {
    link.core_for(host_id.as_deref()).map_err(|m| host_error("no_host", m))?.wfrun_node_text(RunNodeGet { id, node, whole: whole.unwrap_or(false) })
}

#[tauri::command(async)]
pub fn host_transcript_get(link: State<HostLink>, host_id: Option<String>, execution: String, after: Option<Value>) -> Result<TranscriptOk, HostError> {
    link.core_for(host_id.as_deref()).map_err(|m| host_error("no_host", m))?.transcript_get(TranscriptGet { execution, after })
}
#[tauri::command(async)]
pub fn host_transcript_keep(link: State<HostLink>, host_id: Option<String>, keep: Option<Value>) -> Result<TranscriptKeepOk, HostError> {
    // Tauri reads `keep: null` as not given, which reads the setting and changes nothing
    link.core_for(host_id.as_deref()).map_err(|m| host_error("no_host", m))?.transcript_keep(TranscriptKeep { keep })
}

#[tauri::command(async)]
pub fn host_agent_def_list(link: State<HostLink>, host_id: Option<String>) -> Result<AgentDefsOk, HostError> {
    local(&link, host_id.as_deref())?.agent_def_list()
}
#[tauri::command(async)]
pub fn host_agent_def_save(link: State<HostLink>, host_id: Option<String>, args: AgentDefSave) -> Result<AgentDefOk, HostError> {
    local(&link, host_id.as_deref())?.agent_def_save(args)
}
#[tauri::command(async)]
pub fn host_agent_def_move(link: State<HostLink>, host_id: Option<String>, args: AgentDefMove) -> Result<AgentDefOk, HostError> {
    local(&link, host_id.as_deref())?.agent_def_move(args)
}
// ---- The workflow uses of a department (V2-4): this machine's host only, the cap first. No screen calls them yet.
#[tauri::command(async)]
pub fn host_workflow_use_list(link: State<HostLink>, host_id: Option<String>) -> Result<WorkflowUsesOk, HostError> {
    local(&link, host_id.as_deref())?.workflow_use_list()
}
#[tauri::command(async)]
pub fn host_workflow_use_save(link: State<HostLink>, host_id: Option<String>, args: WorkflowUseSave) -> Result<WorkflowUseOk, HostError> {
    local(&link, host_id.as_deref())?.workflow_use_save(args)
}
#[tauri::command(async)]
pub fn host_workflow_use_delete(link: State<HostLink>, host_id: Option<String>, args: RecordDelete) -> Result<(), HostError> {
    local(&link, host_id.as_deref())?.workflow_use_delete(args)
}
// ---- Đội and departments (V2-3): this machine's host only, the cap first. No screen calls them yet.
#[tauri::command(async)]
pub fn host_team_list(link: State<HostLink>, host_id: Option<String>) -> Result<TeamsOk, HostError> {
    local(&link, host_id.as_deref())?.team_list()
}
#[tauri::command(async)]
pub fn host_team_save(link: State<HostLink>, host_id: Option<String>, args: TeamSave) -> Result<TeamOk, HostError> {
    local(&link, host_id.as_deref())?.team_save(args)
}
#[tauri::command(async)]
pub fn host_team_delete(link: State<HostLink>, host_id: Option<String>, args: RecordDelete) -> Result<(), HostError> {
    local(&link, host_id.as_deref())?.team_delete(args)
}
#[tauri::command(async)]
pub fn host_department_list(link: State<HostLink>, host_id: Option<String>) -> Result<DepartmentsOk, HostError> {
    local(&link, host_id.as_deref())?.department_list()
}
#[tauri::command(async)]
pub fn host_department_save(link: State<HostLink>, host_id: Option<String>, args: DepartmentSave) -> Result<DepartmentOk, HostError> {
    local(&link, host_id.as_deref())?.department_save(args)
}
#[tauri::command(async)]
pub fn host_department_delete(link: State<HostLink>, host_id: Option<String>, args: RecordDelete) -> Result<(), HostError> {
    local(&link, host_id.as_deref())?.department_delete(args)
}

/// The main worktree of `path`, as the host stores a Việc's repo (`host::repoid::repo_key`: the guards of a repo path first, then the same lookup
/// the host makes): the Desktop maps its own folder paths to the Việc repo string with it. `None` outside a repo or for a bad path.
#[tauri::command(async)]
pub fn repo_main_worktree(path: String) -> Option<String> {
    crate::host::repoid::repo_key(&path)
}

/// The repo id of a folder of this machine, the one a Việc of that repo shows (V3-2, D5). The guards of `approved_folder` come first, and a refused
/// path gets the same `None` as a folder outside any repo, with no reason. No host id, no log line, and neither the path nor the URL in the answer.
#[tauri::command(async)]
pub fn repo_id_of_folder(path: String) -> Option<String> {
    let folder = crate::host::repoid::approved_folder(&path)?;
    crate::host::repoid::repo_id(std::path::Path::new(&folder))
}

#[tauri::command(async)]
pub fn host_audit_list(link: State<HostLink>, host_id: Option<String>, args: crate::host_proto::audit::AuditList) -> Result<crate::host_proto::audit::AuditListOk, HostError> {
    local(&link, host_id.as_deref())?.audit_list(args)
}
#[tauri::command(async)]
pub fn host_audit_verify(link: State<HostLink>, host_id: Option<String>) -> Result<crate::host_proto::audit::AuditVerifyOk, HostError> {
    local(&link, host_id.as_deref())?.audit_verify()
}

#[cfg(test)]
mod tests {
    /// The page hands the draft as a host would take it; each step and the gate of its stage are a node.
    #[test]
    fn the_nodes_of_a_draft_are_those_of_its_graph() {
        let count = |stages: serde_json::Value| {
            let draft = serde_json::json!({"id": "wf-a", "name": "A", "stages": stages});
            super::workflow_nodes(serde_json::from_value(draft).unwrap())
        };
        let step = |id: &str| serde_json::json!({"id": id, "role": "dev", "task": "work"});
        let stage = serde_json::json!({"id": "s1", "name": "One", "arrangement": "sequence", "mode": "auto", "gate": "Read it", "steps": [step("a"), step("b")]});
        assert_eq!((count(serde_json::json!([])), count(serde_json::json!([stage]))), (0, 3));
        // what is no workflow does not reach it
        assert!(serde_json::from_value::<crate::host_proto::Workflow>(serde_json::json!({"id": "wf-a"})).is_err());
    }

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
    fn waiting_for_a_starting_host_does_not_hold_the_pools_only_worker() {
        let link = Arc::new(HostLink::default());
        let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(1).build().unwrap();
        let (entered_tx, entered) = std::sync::mpsc::channel();
        let (ran_tx, ran) = std::sync::mpsc::channel();
        let l = link.clone();
        let waiter = rt.spawn(async move {
            entered_tx.send(()).unwrap();
            l.connected().map(drop)
        });
        entered.recv().unwrap();
        rt.spawn(async move { ran_tx.send(()).unwrap() });
        let other = ran.recv_timeout(Duration::from_secs(5));
        link.set_down("none".into());
        assert_eq!(rt.block_on(waiter).unwrap(), Err("none".into()));
        assert!(other.is_ok(), "other work waited for the host");
    }

    #[test]
    fn a_quit_while_the_host_starts_waits_for_nothing_and_keeps_the_sessions() {
        let link = Arc::new(HostLink::default());
        let (tx, rx) = std::sync::mpsc::channel();
        let l = link.clone();
        std::thread::spawn(move || {
            on_exit(&l, "stop"); // the system quit: nothing chosen
            l.choose(false); // "stop all" chosen
            on_exit(&l, "stop");
            tx.send(l.quit_now("stop")).unwrap();
        });
        let done = rx.recv_timeout(Duration::from_secs(5));
        link.set_down("none".into());
        assert_eq!(done.expect("the quit waited for the host"), (QuitStep::Quit { keep: true }, vec![]));
        // with no host to be had, the setting decides again
        assert_eq!(link.quit_now("stop"), (QuitStep::Quit { keep: false }, vec![]));
    }

    #[test]
    fn the_wait_helper_returns_wherever_it_is_called_from() {
        assert_eq!(std::thread::spawn(|| waiting(|| 1)).join().unwrap(), 1); // a plain thread
        let many = tokio::runtime::Builder::new_multi_thread().worker_threads(1).build().unwrap();
        many.block_on(async {
            assert_eq!(tokio::spawn(async { waiting(|| 2) }).await.unwrap(), 2); // a pool worker
            assert_eq!(tokio::task::spawn_blocking(|| waiting(|| 3)).await.unwrap(), 3);
            assert_eq!(waiting(|| 4), 4);
        });
        let one = tokio::runtime::Builder::new_current_thread().build().unwrap();
        one.block_on(async {
            assert_eq!(waiting(|| 5), 5);
            assert_eq!(tokio::spawn(async { waiting(|| 6) }).await.unwrap(), 6);
        });
    }

    /// What the line ran, and on which thread.
    type Ran = std::sync::mpsc::Receiver<(String, std::thread::ThreadId)>;

    /// Runs `line` with every call queued but those starting with "now": the first one is held until the test lets it go.
    fn held_line() -> (impl Fn(String) -> bool, std::sync::mpsc::Sender<()>, Ran) {
        let (release, held) = std::sync::mpsc::channel::<()>();
        let (ran_tx, ran) = std::sync::mpsc::channel();
        let held = Mutex::new(Some(held));
        let call = line(
            move |m: String| {
                if m == "boom" {
                    panic!("a command that panics");
                }
                let first = if m.starts_with("now") { None } else { held.lock().unwrap().take() };
                if let Some(first) = first {
                    let _ = first.recv_timeout(Duration::from_secs(10));
                }
                ran_tx.send((m, std::thread::current().id())).is_ok()
            },
            |m: &String| !m.starts_with("now"),
        );
        (call, release, ran)
    }

    #[test]
    fn the_line_returns_at_once_and_runs_the_calls_of_one_terminal_in_the_order_sent() {
        let (call, release, ran) = held_line();
        let mut sent = vec!["spawn t1".to_string()];
        sent.extend((0..200).map(|i| format!("write t1 {i}")));
        sent.extend(["resize t1", "kill t1", "spawn t1"].map(String::from));
        for m in &sent {
            assert!(call(m.clone()));
        }
        // a call that is not queued runs at once, on the caller's thread, while the line is held
        assert!(call("now".into()));
        assert_eq!(ran.try_recv().unwrap(), ("now".into(), std::thread::current().id()));
        assert!(ran.recv_timeout(Duration::from_millis(200)).is_err(), "a call overtook the held one");
        drop(call); // the app goes away with calls waiting: nothing waits for the line
        release.send(()).unwrap();
        let got: Vec<_> = (0..sent.len()).map(|_| ran.recv_timeout(Duration::from_secs(5)).unwrap()).collect();
        assert!(got.iter().all(|(_, thread)| *thread == got[0].1 && *thread != std::thread::current().id()));
        assert_eq!(got.into_iter().map(|(m, _)| m).collect::<Vec<_>>(), sent);
    }

    #[test]
    fn a_panic_in_a_call_does_not_end_the_line() {
        let (call, release, ran) = held_line();
        release.send(()).unwrap();
        assert!(call("boom".into()));
        assert!(call("write t1".into()));
        assert_eq!(ran.recv_timeout(Duration::from_secs(5)).unwrap().0, "write t1");
    }

    // Not on Windows: a test program that links Tauri's app builder has no manifest there and may not even start
    // (STATUS_ENTRYPOINT_NOT_FOUND). The check this proves is the same code on every platform.
    #[cfg(not(windows))]
    #[test]
    fn a_call_from_a_remote_page_is_refused_before_it_reaches_the_line() {
        use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY};
        let (ran_tx, ran) = std::sync::mpsc::channel();
        let app = mock_builder()
            .invoke_handler(in_line(move |invoke: tauri::ipc::Invoke<MockRuntime>| {
                ran_tx.send(std::thread::current().id()).unwrap();
                invoke.resolver.resolve(());
                true
            }))
            .build(mock_context(noop_assets()))
            .unwrap();
        let webview = |label: &str| tauri::WebviewWindowBuilder::new(&app, label, Default::default()).build().unwrap();
        let (main, browser) = (webview("main"), webview("browser"));
        let call = |url: &str| tauri::webview::InvokeRequest {
            cmd: "pty_write".into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: url.parse().unwrap(),
            body: Default::default(),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.into(),
        };
        let refused = get_ipc_response(&browser, call("https://example.com")).unwrap_err().to_string();
        assert!(refused.contains("not allowed"), "{refused}");
        assert!(ran.recv_timeout(Duration::from_millis(200)).is_err(), "a refused call reached the handler");
        assert!(get_ipc_response(&main, call("tauri://localhost")).is_ok());
        assert_ne!(ran.recv().unwrap(), std::thread::current().id(), "the app's own call runs on the line");
    }

    /// Every `.rs` file of the app, with Unix line ends.
    fn sources(dir: &Path, found: &mut Vec<String>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                sources(&path, found);
            } else if path.extension().is_some_and(|e| e == "rs") {
                found.push(std::fs::read_to_string(&path).unwrap().replace("\r\n", "\n"));
            }
        }
    }

    struct Function {
        name: String,
        /// A Tauri command that runs on the thread that calls the handler.
        sync_command: bool,
        /// The signature and the body, without comment lines.
        text: String,
    }

    /// The functions of a file that start at the margin.
    fn functions(source: &str) -> Vec<Function> {
        let lines: Vec<&str> = source.lines().collect();
        let mut found = vec![];
        for (at, first) in lines.iter().enumerate() {
            let rest = first.trim_start_matches("pub(crate) ").trim_start_matches("pub ");
            let Some(rest) = rest.strip_prefix("async fn ").or_else(|| rest.strip_prefix("fn ")) else { continue };
            let name = rest.chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
            let attribute = lines[..at].iter().rev().take_while(|l| l.starts_with("#[") || l.starts_with("//")).find(|l| l.starts_with("#[tauri::command"));
            let sync_command = attribute.is_some_and(|a| !a.contains("async")) && !first.contains("async fn ");
            let end = if first.ends_with('}') { at } else { at + lines[at..].iter().position(|l| *l == "}").unwrap_or(0) };
            let text = lines[at..=end].iter().filter(|l| !l.trim_start().starts_with("//")).copied().collect::<Vec<_>>().join("\n");
            found.push(Function { name, sync_command, text });
        }
        found
    }

    #[test]
    fn no_command_waits_for_the_host_on_the_main_thread() {
        // synchronous commands outside the line that name the host link and wait for nothing
        const NO_WAIT: [&str; 7] = [
            "set_lang",           // tells each host on a thread of its own
            "host_disconnect",    // sets a stop flag
            "hosts_connected",    // reads the map of remote hosts
            "quit_app",           // stores the choice
            "quit_request",       // `request_quit` does its work on its own thread
            "remote_host_save",   // sets a stop flag
            "remote_host_delete", // sets a stop flag
        ];
        let mut files = vec![];
        sources(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut files);
        let all: Vec<Function> = files.iter().flat_map(|f| functions(f)).collect();
        // a command this scan cannot see (indented, in a module) would pass it
        let commands = files.iter().flat_map(|f| f.lines()).filter(|l| l.trim_start().starts_with("#[tauri::command")).count();
        let seen = files.iter().flat_map(|f| f.lines()).filter(|l| l.starts_with("#[tauri::command")).count();
        assert_eq!(commands, seen, "a Tauri command does not start at the margin");

        // functions that fetch the link themselves: a command that calls one is as good as naming it
        let fetchers: Vec<String> = all.iter().filter(|f| f.text.contains("AppHandle") && f.text.contains("HostLink>(")).map(|f| format!("{}(", f.name)).collect();
        for f in all.iter().filter(|f| f.sync_command && !LINE.contains(&f.name.as_str()) && !NO_WAIT.contains(&f.name.as_str())) {
            let link = ["HostLink", "HostClient", "ensure_host"].iter().any(|w| f.text.contains(w)) || fetchers.iter().any(|w| f.text.contains(w.as_str()));
            assert!(!link, "`{}` can wait for the host on the main thread: add it to LINE, make it async, or show that it never waits", f.name);
        }

        let lib = include_str!("lib.rs").replace("\r\n", "\n");
        assert!(lib.contains(".invoke_handler(pty_host::in_line(tauri::generate_handler!["), "the handler is not wrapped");
        for name in LINE {
            assert!(lib.contains(&format!("pty::{name},")) || lib.contains(&format!("pty_host::{name},")), "{name} is not in generate_handler!");
            assert!(all.iter().any(|f| f.name == name && f.sync_command), "{name} is not a synchronous Tauri command: its order would be lost");
        }
        for f in all.iter().filter(|f| LINE.contains(&f.name.as_str()) && f.sync_command || f.name == "build_launch") {
            for word in ["Window", "window(", "Webview", "webview", "Menu", "menu("] {
                assert!(!f.text.contains(word), "`{}` runs off the main thread and names `{word}`", f.name);
            }
        }
    }

    #[test]
    fn a_second_recovery_waits_its_turn_and_keeps_the_link_the_first_one_made() {
        let (d, rt, core, _page) = linked("recover-twice");
        let link = Arc::new(HostLink::default());
        link.set_down("lost".into());
        let first = link.recovering.lock().unwrap();
        let (l, dir) = (link.clone(), d.clone());
        let second = std::thread::spawn(move || recover(&l, &dir, Path::new("not-used"), Arc::new(Page::default())));
        std::thread::sleep(Duration::from_millis(500));
        assert!(!second.is_finished(), "two recoveries at once");
        link.set(State_::Host(core.clone()));
        drop(first);
        second.join().unwrap().unwrap();
        assert!(Arc::ptr_eq(&link.core().unwrap(), &core), "the live link was replaced");
        rt.stop();
        rt.wait();
    }

    #[test]
    fn a_quit_that_cannot_count_the_sessions_does_not_take_them_for_none() {
        let (_d, rt, core, _page) = linked("quit-unknown");
        let link = HostLink::default();
        core.lost.store(true, Ordering::Relaxed);
        link.set(State_::Host(core));
        assert_eq!(link.quit_now("ask"), (QuitStep::Quit { keep: true }, vec![]));
        assert_eq!(link.quit_now("keep"), (QuitStep::Quit { keep: true }, vec![]));
        assert_eq!(link.quit_now("stop"), (QuitStep::Quit { keep: false }, vec![]));
        rt.stop();
        rt.wait();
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
        // the Desktop's key, as the app makes it at its start: a test that connects as the Desktop proves it (IKE-203)
        crate::host_proto::proof::DesktopKey::ensure(&d, "local").unwrap();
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

    fn new_task(title: &str) -> NewTask {
        NewTask { title: title.into(), prompt: "p".into(), cwd: "/tmp".into(), repo: None, legacy: None, grant: None }
    }

    fn task_events(page: &Page) -> Vec<(String, Value)> {
        page.0.lock().unwrap().iter().filter(|(e, _)| e == "task-event").map(|(_, v)| (v["kind"].as_str().unwrap().to_string(), v.clone())).collect()
    }

    #[test]
    fn tasks_made_and_run_through_the_link_come_back_to_the_page_as_task_events() {
        let (d, rt, core, page) = linked("tk");
        assert!(core.has_tasks());
        let t = core.task_create(new_task("Fix")).unwrap();
        assert_eq!(core.task_get(&t.id).unwrap().task.title, "Fix");
        assert_eq!(core.task_list(TaskList::default()).unwrap().len(), 1);
        let argv = if cfg!(windows) { vec!["cmd", "/c", "echo ran& exit 0"] } else { vec!["sh", "-c", "echo ran; exit 0"] };
        let e = core.execution_start(&t.id, "run-1", 80, 24, &launch(&argv), Some("c-1".into())).unwrap();
        assert_eq!((e.attempt, e.claude_session.as_deref()), (1, Some("c-1")));
        wait(20, "the Task to succeed", || core.task_get(&t.id).map(|g| g.task.observed == TaskObserved::Succeeded).unwrap_or(false));
        wait(20, "the exit as an event", || task_events(&page).iter().any(|(k, v)| k == "task.updated" && v["task"]["observed"] == "succeeded"));
        let kinds: Vec<String> = task_events(&page).into_iter().map(|(k, _)| k).collect();
        assert_eq!(&kinds[..2], ["task.created", "execution.started"], "{kinds:?}");
        assert!(kinds.iter().any(|k| k == "execution.exited"));
        // an event carries the Task and, for an execution kind, the Execution
        let started = task_events(&page).into_iter().find(|(k, _)| k == "execution.started").unwrap().1;
        assert_eq!((started["task"]["id"].as_str(), started["execution"]["session"].as_str()), (Some(t.id.as_str()), Some("run-1")));
        // cancel after the success: refused with the host's words, and the Task stays succeeded (IKE-377)
        assert!(core.task_cancel(&t.id).is_err());
        assert_eq!(core.task_get(&t.id).unwrap().task.observed, TaskObserved::Succeeded);
        core.execution_cancel(&e.id).unwrap();
        assert!(core.task_get("tk-nope").is_err());
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    fn fake_run(task: &str, script: &str) -> ExecutionStart {
        ExecutionStart { task: task.into(), runtime: Some("fake".into()), prompt: Some(script.into()), ..Default::default() }
    }

    #[test]
    fn a_run_of_a_runtime_goes_through_the_link_and_its_phases_come_back_as_task_events() {
        let (d, rt, core, page) = linked("run");
        assert!(core.runtime_list().iter().any(|r| r == "claude") && core.runtime_list().iter().any(|r| r == "fake"), "{:?}", core.runtime_list());
        let t = core.task_create(new_task("Headless")).unwrap();
        let script = r#"[{"event":"started","runtime_session":"s-1"},{"event":"state","to":"waiting"},{"event":"usage","cost_usd":0.5,"turns":2},{"event":"finished","outcome":"succeeded","result":"done"}]"#;
        let e = core.execution_run(fake_run(&t.id, script)).unwrap();
        assert_eq!((e.runtime.as_str(), e.mode), ("fake", RunMode::Headless));
        wait(20, "the Task to succeed", || core.task_get(&t.id).map(|g| g.task.observed == TaskObserved::Succeeded).unwrap_or(false));
        let got = core.task_get(&t.id).unwrap().executions.pop().unwrap();
        assert_eq!((got.result.as_deref(), got.turns, got.runtime_session.as_deref(), got.outcome), (Some("done"), Some(2), Some("s-1"), Some(RunOutcome::Succeeded)));
        wait(20, "the end as an event", || task_events(&page).iter().any(|(k, _)| k == "execution.exited"));
        let kinds: Vec<String> = task_events(&page).into_iter().map(|(k, _)| k).collect();
        for kind in ["execution.started", "execution.running", "execution.state", "execution.usage", "execution.exited"] {
            assert!(kinds.iter().any(|k| k == kind), "{kind} in {kinds:?}");
        }
        // what the host refuses comes back as its reason
        let again = core.execution_run(ExecutionStart { runtime: Some("fake".into()), prompt: Some("not a script".into()), ..fake_run(&t.id, "") }).unwrap_err();
        assert!(again.contains("script"), "{again}");
        assert!(core.execution_run(ExecutionStart { runtime: Some("terminal".into()), ..fake_run(&t.id, "") }).is_err(), "terminal runs go through execution_start");
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_host_without_the_runtime_cap_or_without_the_runtime_is_refused_before_anything_is_sent() {
        let d = dir("norun");
        let rt = start(HostOptions::new(&d)).unwrap();
        let page = Arc::new(Page::default());
        let mut client = HostClient::connect(&d).unwrap();
        // a host of the earlier release: Tasks, and no runtimes
        client.hello.caps = vec![CAP_TASKS.to_string()];
        let core = LinkCore::start(client, page.clone(), false);
        assert!(core.runtime_list().is_empty());
        let t = core.task_create(new_task("x")).unwrap();
        let err = core.execution_run(fake_run(&t.id, "[]")).unwrap_err();
        assert!(err.contains("runtime"), "{err}");
        core.client.call::<EventsTailOk>(Command::EventsTail(EventsTail { since_seq: 0, limit: 200 })).map(|log| {
            assert!(!log.events.iter().any(|e| e["type"].as_str().is_some_and(|t| t.starts_with("execution."))), "no run reached the host");
        }).unwrap();
        drop(core);
        // a host that has the cap, but not this runtime
        let mut client = HostClient::connect(&d).unwrap();
        client.hello.runtimes = vec!["claude".into()];
        let core = LinkCore::start(client, page, false);
        assert_eq!(core.runtime_list(), ["claude"]);
        let err = core.execution_run(ExecutionStart { runtime: Some("codex".into()), ..fake_run(&t.id, "[]") }).unwrap_err();
        assert!(err.contains("codex") && err.contains("claude"), "the runtime asked for and the ones there are: {err}");
        assert!(core.execution_run(ExecutionStart { runtime: None, ..fake_run(&t.id, "[]") }).is_err());
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_host_that_does_not_list_tasks_is_not_sent_a_task_command_and_its_terminals_run() {
        let d = dir("old");
        let rt = start(HostOptions::new(&d)).unwrap();
        let page = Arc::new(Page::default());
        let mut client = HostClient::connect(&d).unwrap();
        client.hello.caps.clear();
        let core = LinkCore::start(client, page.clone(), false);
        assert!(!core.has_tasks());
        let err = core.task_create(new_task("x")).unwrap_err();
        assert!(err.contains("Task"), "{err}");
        assert!(core.task_list(TaskList::default()).is_err() && core.execution_cancel("ex-1").is_err());
        let log = core.client.call::<EventsTailOk>(Command::EventsTail(EventsTail { since_seq: 0, limit: 200 })).unwrap();
        assert!(!log.events.iter().any(|e| e["type"].as_str().is_some_and(|t| t.starts_with("task."))), "no command reached the host");
        let argv = if cfg!(windows) { vec!["cmd", "/c", "echo hi"] } else { vec!["sh", "-c", "echo hi"] };
        core.spawn("t1", 80, 24, &launch(&argv)).unwrap();
        wait(20, "the output", || page.text("t1").contains("hi"));
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_host_whose_task_database_would_not_open_says_why_and_still_runs_terminals() {
        let d = dir("nodb");
        std::fs::create_dir_all(&d).unwrap();
        rusqlite::Connection::open(d.join("host.db")).unwrap().pragma_update(None, "user_version", 99).unwrap();
        let (rt, page);
        let core = {
            rt = start(HostOptions::new(&d)).unwrap();
            page = Arc::new(Page::default());
            LinkCore::start(HostClient::connect(&d).unwrap(), page.clone(), false)
        };
        let err = core.task_list(TaskList::default()).unwrap_err();
        assert!(err.contains("newer"), "the host's reason reaches the page: {err}");
        let argv = if cfg!(windows) { vec!["cmd", "/c", "echo hi"] } else { vec!["sh", "-c", "echo hi"] };
        core.spawn("t1", 80, 24, &launch(&argv)).unwrap();
        wait(20, "the output", || page.text("t1").contains("hi"));
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn grants_gates_and_plans_go_through_the_link_of_a_host_that_has_the_delegation_cap() {
        let (d, rt, core, page) = linked("deleg");
        assert!(core.has_delegation());
        let grant = Grant { gates: vec![GateKind::BeforeRun], ..Default::default() };
        let script = r#"[{"event":"started"},{"event":"finished","outcome":"succeeded"}]"#;
        // an absolute path on every system: a grant compares the folder of a run with the Task's, and `/tmp` has no drive on Windows
        let held = core.task_create(NewTask { prompt: script.into(), cwd: crate::host::grant::abs("/tmp"), grant: Some(grant.clone()), ..new_task("Held") }).unwrap();
        assert_eq!(core.task_get(&held.id).unwrap().task.grant, Some(grant));
        // the run is held at its gate; the Desktop decides the gate and the run goes
        let err = core.execution_run(fake_run(&held.id, script)).unwrap_err();
        assert!(err.contains("gate"), "{err}");
        let gates = core.gate_list(GateList { task: Some(held.id.clone()), ..Default::default() }).unwrap();
        assert_eq!((gates.len(), gates[0].state), (1, GateState::Pending));
        let decided = core.gate_decide(GateDecide { id: gates[0].id.clone(), approve: true, ..Default::default() }).unwrap();
        assert_eq!((decided.state, decided.decided_by.as_deref()), (GateState::Approved, Some("desktop")));
        core.execution_run(fake_run(&held.id, script)).unwrap();
        wait(20, "the held Task to succeed", || core.task_get(&held.id).map(|g| g.task.observed == TaskObserved::Succeeded).unwrap_or(false));
        // the page heard the gate, with the gate in the event
        wait(20, "the gate as an event", || task_events(&page).iter().any(|(k, v)| k == "gate.decided" && v["gate"]["state"] == "approved"));
        // a Plan: proposed by an agent, approved here, run to the end
        let plan_json = r#"{"steps":[{"key":"a","title":"A","prompt":"[{\"event\":\"finished\",\"outcome\":\"succeeded\"}]","dependsOn":[],"gate":false}]}"#;
        let root_script = serde_json::json!([{ "event": "finished", "outcome": "succeeded", "result": plan_json }]).to_string();
        let root = core.task_create(NewTask { prompt: root_script, ..new_task("Root") }).unwrap();
        core.plan_propose(PlanPropose { task: root.id.clone(), runtime: Some("fake".into()), ..Default::default() }).unwrap();
        wait(20, "the plan to be proposed", || core.plan_list(PlanList { task: Some(root.id.clone()), ..Default::default() }).map(|l| !l.is_empty()).unwrap_or(false));
        let plan = core.plan_list(PlanList { task: Some(root.id.clone()), ..Default::default() }).unwrap().remove(0);
        assert!(plan.steps.is_empty() && core.plan_get(&plan.id).unwrap().steps.len() == 1);
        let approved = core.plan_decide(PlanDecide { id: plan.id.clone(), approve: true, runtime: Some("fake".into()), placement: Some(Placement { host: Some("local".into()), cwd: None }), ..Default::default() }).unwrap();
        assert_eq!((approved.state, approved.decided_by.as_deref()), (PlanState::Approved, Some("desktop")));
        wait(20, "the plan to be done", || core.plan_get(&plan.id).map(|p| p.state == PlanState::Done).unwrap_or(false));
        wait(20, "the plan as an event", || task_events(&page).iter().any(|(k, v)| k == "plan.done" && v["plan"]["id"] == plan.id.as_str()));
        // a Plan can be cancelled, and a runtime the host does not have is refused before anything is sent
        assert!(core.plan_cancel(&plan.id).is_err(), "a plan that ended stays as it ended");
        let err = core.plan_decide(PlanDecide { id: plan.id.clone(), approve: true, runtime: Some("codex".into()), ..Default::default() }).unwrap_err();
        assert!(err.contains("codex"), "{err}");
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn roles_workflows_and_runs_go_through_the_link_of_a_host_that_has_the_workflows_cap() {
        let (d, rt, core, page) = linked("wfcap");
        assert!(core.has_workflows());
        let role = |id: &str| Role { id: id.into(), name: id.into(), instruction: "You work.".into(), ..Default::default() };
        // the Framework comes in once; the host answers `exists` after that, and what is there stays
        let step = |id: &str, task: &str| WorkflowStep { retry: None, id: id.into(), role: "dev".into(), task: task.into() };
        let answer = serde_json::json!({ "summary": "done", "findings": [], "trace": {} }).to_string();
        let script = serde_json::json!([{ "event": "started" }, { "event": "finished", "outcome": "succeeded", "result": answer }]).to_string();
        let stage = |id: &str, mode: StageMode, task: &str| Stage { condition: None, checks: Default::default(), id: id.into(), name: id.into(), arrangement: Arrangement::Sequence, mode, steps: vec![step("a", task)], fix_loop: None, gate: String::new(), push: false };
        let wf = Workflow { id: "wf-1".into(), name: "Ship".into(), description: String::new(), stages: vec![stage("s1", StageMode::Auto, &script), stage("s2", StageMode::Manual, "by hand")], builtin: None };
        let counts = core.framework_import(FrameworkImport { roles: vec![role("dev")], workflows: vec![wf.clone()] }).unwrap();
        assert_eq!((counts.roles, counts.workflows), (1, 1));
        let again = core.framework_import(FrameworkImport { roles: vec![role("dev")], workflows: vec![wf.clone()] }).unwrap_err();
        assert!(again.contains("imported once"), "{again}");
        assert_eq!(core.workflow_list().unwrap()[0].stages, 2);
        assert_eq!(core.workflow_get("wf-1").unwrap(), wf);
        core.role_save(role("qa")).unwrap();
        assert_eq!(core.role_list().unwrap().len(), 2);
        core.role_delete("qa").unwrap();
        assert!(core.role_delete("dev").unwrap_err().contains("wf-1"), "a workflow uses it");
        let bundle = core.workflow_export("wf-1").unwrap();
        assert_eq!(core.workflow_import(bundle).unwrap().name, "Ship (2)");
        core.workflow_delete(&core.workflow_list().unwrap()[1].id).unwrap();
        // a run: the link is the Desktop, so it starts; a runtime the host does not have is refused before anything is sent
        let start = WfRunStart { workflow: "wf-1".into(), task: "fix it".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() };
        let err = core.wfrun_start(WfRunStart { runtime: Some("codex".into()), ..start.clone() }).unwrap_err();
        assert!(err.contains("codex"), "{err}");
        let run = core.wfrun_start(start).unwrap();
        assert_eq!((run.state, run.decided_by.as_str()), (RunState::Running, "desktop"));
        wait(20, "the manual stage to wait", || core.wfrun_get(&run.id).map(|r| r.stages[1].state == StepState::Running).unwrap_or(false));
        // the page is told of each change, with the run and no stages
        wait(20, "the run to be pushed", || task_events(&page).iter().any(|(k, _)| k == "wfrun.step"));
        let done = core.wfrun_stage_done(WfStageDone { id: run.id.clone(), stage: "s2".into(), ok: true, note: None }).unwrap();
        assert_eq!(done.id, run.id);
        wait(20, "the run to be done", || core.wfrun_get(&run.id).map(|r| r.state == RunState::Done).unwrap_or(false));
        assert_eq!(core.wfrun_list(WfRunList { state: Some(RunState::Done), ..Default::default() }).unwrap().len(), 1);
        assert!(core.wfrun_cancel(&run.id).unwrap_err().contains("ended already"));
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_host_without_the_workflows_cap_is_never_sent_a_workflow_command() {
        let d = dir("nowf");
        let rt = start(HostOptions::new(&d)).unwrap();
        let page = Arc::new(Page::default());
        let mut client = HostClient::connect(&d).unwrap();
        // the host of the release before: Tasks, runtimes and delegation, and no workflows
        client.hello.caps = vec![CAP_TASKS.to_string(), CAP_RUNTIME.to_string(), CAP_DELEGATION.to_string()];
        let core = LinkCore::start(client, page, false);
        assert!(!core.has_workflows() && core.has_delegation());
        let refused = |r: Result<(), String>| assert!(r.unwrap_err().contains(&crate::lang::tr("vai trò, quy trình và lần chạy", "workflows")));
        refused(core.role_list().map(|_| ()));
        refused(core.workflow_list().map(|_| ()));
        refused(core.framework_import(FrameworkImport::default()).map(|_| ()));
        refused(core.wfrun_list(WfRunList::default()).map(|_| ()));
        refused(core.wfrun_start(WfRunStart::default()).map(|_| ()));
        // a host with no Tasks has no workflows either, whatever it lists
        let mut client = HostClient::connect(&d).unwrap();
        client.hello.caps = vec![CAP_WORKFLOWS.to_string()];
        assert!(!LinkCore::start(client, Arc::new(Page::default()), false).has_workflows());
        // the host of v0.0.13: workflows and no extensions; an extension command would end its link, so none is sent
        let mut client = HostClient::connect(&d).unwrap();
        client.hello.caps.retain(|c| c != CAP_EXTENSIONS);
        let old = LinkCore::start(client, Arc::new(Page::default()), false);
        assert!(old.has_workflows());
        let why = old.extension_list().unwrap_err();
        assert!(why.contains("extension") || why.contains("mở rộng"), "{why}");
        assert!(!old.is_lost(), "the link stays");
        assert!(old.workflow_list().is_ok());
        // a host that does not open the API: nothing of it is sent
        let why = old.api_token_list().unwrap_err();
        assert!(why.contains("API"), "{why}");
        assert!(!old.is_lost());
        // a host of the release before has the API and no phone bot: nothing of it is sent either
        let mut client = HostClient::connect(&d).unwrap();
        client.hello.caps = [CAP_TASKS, CAP_RUNTIME, CAP_DELEGATION, CAP_WORKFLOWS, CAP_EXTENSIONS, CAP_API].map(String::from).to_vec();
        let older = LinkCore::start(client, Arc::new(Page::default()), false);
        let why = older.phone_status().unwrap_err();
        assert!(why.contains("phone") || why.contains("điện thoại"), "{why}");
        assert!(!older.is_lost());
        // the release with the phone bot and no profile: the profile is not asked of it
        let mut client = HostClient::connect(&d).unwrap();
        client.hello.caps = [CAP_TASKS, CAP_RUNTIME, CAP_DELEGATION, CAP_WORKFLOWS, CAP_EXTENSIONS, CAP_API, CAP_PHONE].map(String::from).to_vec();
        let before = LinkCore::start(client, Arc::new(Page::default()), false);
        let why = before.phone_profile_get().unwrap_err();
        assert!(why.contains("phone") || why.contains("điện thoại"), "{why}");
        assert!(!before.is_lost());
        // the release with the profile and no phone page: no `phone_web.*` is sent
        let mut client = HostClient::connect(&d).unwrap();
        client.hello.caps = [CAP_TASKS, CAP_RUNTIME, CAP_DELEGATION, CAP_WORKFLOWS, CAP_EXTENSIONS, CAP_API, CAP_PHONE, CAP_PHONE_APPROVE].map(String::from).to_vec();
        let no_page = LinkCore::start(client, Arc::new(Page::default()), false);
        let why = no_page.phone_web_status().unwrap_err();
        assert!(why.contains("phone page") || why.contains("trang điện thoại"), "{why}");
        assert!(!no_page.is_lost());
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_host_without_the_delegation_cap_is_never_sent_a_grant_a_gate_or_a_plan_command() {
        let d = dir("nodeleg");
        let rt = start(HostOptions::new(&d)).unwrap();
        let page = Arc::new(Page::default());
        let mut client = HostClient::connect(&d).unwrap();
        // the host of the release before: Tasks and runtimes, and no delegation
        client.hello.caps = vec![CAP_TASKS.to_string(), CAP_RUNTIME.to_string()];
        let core = LinkCore::start(client, page, false);
        assert!(!core.has_delegation());
        // a Task with no grant is made as before
        let plain = core.task_create(new_task("plain")).unwrap();
        // a grant would be dropped by that host and the Task would run with no ceiling: it is refused, with the reason, and not sent
        let err = core.task_create(NewTask { grant: Some(Grant::default()), ..new_task("granted") }).unwrap_err();
        assert!(err.contains("delegation"), "{err}");
        assert_eq!(core.task_list(TaskList::default()).unwrap().len(), 1, "no second Task was made");
        for r in [
            core.gate_list(GateList::default()).map(|_| ()),
            core.gate_decide(GateDecide { id: "gt-1".into(), approve: true, ..Default::default() }).map(|_| ()),
            core.plan_propose(PlanPropose { task: plain.id.clone(), ..Default::default() }).map(|_| ()),
            core.plan_get("pl-1").map(|_| ()),
            core.plan_list(PlanList::default()).map(|_| ()),
            core.plan_decide(PlanDecide { id: "pl-1".into(), approve: true, ..Default::default() }).map(|_| ()),
            core.plan_cancel("pl-1").map(|_| ()),
        ] {
            assert!(r.unwrap_err().contains("delegation"));
        }
        let log = core.client.call::<EventsTailOk>(Command::EventsTail(EventsTail { since_seq: 0, limit: 200 })).unwrap();
        assert!(!log.events.iter().any(|e| e["type"].as_str().is_some_and(|t| t.starts_with("gate.") || t.starts_with("plan."))), "no such command reached the host");
        // a host with no Tasks at all has no delegation either, whatever it lists
        let mut client = HostClient::connect(&d).unwrap();
        client.hello.caps = vec![CAP_DELEGATION.to_string()];
        let core = LinkCore::start(client, Arc::new(Page::default()), false);
        assert!(!core.has_delegation());
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// QA (IKE-120): a REAL host of an earlier release (no `caps`, and it drops a connection on a command it does not know) joined by this
    /// Desktop's link. Needs the earlier release's binary: `OLD_HOST_EXE=/Applications/ikeTerm.app/Contents/MacOS/iketerm cargo test
    /// real_old_host -- --ignored`. It runs in a folder of its own, never the user's data folder.
    #[test]
    #[ignore = "needs OLD_HOST_EXE, the binary of an earlier release"]
    fn real_old_host_is_joined_terminals_run_and_task_commands_say_why_they_cannot() {
        let exe = std::env::var("OLD_HOST_EXE").expect("OLD_HOST_EXE");
        let d = dir("realold");
        std::fs::create_dir_all(&d).unwrap();
        let mut child = std::process::Command::new(&exe).args(["--host", "--data-dir"]).arg(&d).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn().unwrap();
        wait(20, "the old host to be up", || crate::host_proto::auth::read_host_info(&d).is_some());
        let client = HostClient::connect(&d).unwrap();
        assert!(client.hello.caps.is_empty(), "a host of the earlier release lists no caps: {:?}", client.hello.caps);
        // why the link must not send one: the earlier host does not answer a command it does not know (a separate connection, so the test's
        // own link is untouched)
        let probe = HostClient::connect(&d).unwrap();
        let answer = probe.call::<TaskListOk>(Command::TaskList(TaskList::default()));
        assert!(answer.is_err(), "the earlier host answered a Task command: {:?}", answer.map(|a| a.tasks.len()));
        println!("what the earlier host did with a Task command: {:?}", answer.err());
        let page = Arc::new(Page::default());
        let core = LinkCore::start(client, page.clone(), false);
        assert!(!core.has_tasks());
        let err = core.task_create(new_task("x")).unwrap_err();
        assert!(err.contains("Task"), "{err}");
        // the connection survived: an older host would have dropped it on a Task command, so no command was sent
        let argv = vec!["sh", "-c", "echo old-host-ok"];
        core.spawn("t1", 80, 24, &launch(&argv)).unwrap();
        wait(20, "the terminal output", || page.text("t1").contains("old-host-ok"));
        assert!(!core.is_lost());
        assert_eq!(core.sessions().len(), 1);
        let _ = child.kill();
        let _ = child.wait();
        let _ = std::fs::remove_dir_all(&d);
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
    fn nothing_of_this_machines_environment_or_account_goes_to_a_remote_host() {
        let mut env = std::collections::BTreeMap::from([("ANTHROPIC_API_KEY".to_string(), "sk-secret".to_string())]);
        let (mut remove, mut account) = (vec!["HOME".to_string()], Some("/Users/me/.claude".to_string()));
        without_local(&mut env, &mut remove, &mut account);
        assert!(env.is_empty() && remove.is_empty() && account.is_none());
    }

    #[test]
    fn the_state_of_a_remote_host_is_told_to_the_page_with_its_state_word() {
        let v = serde_json::to_value(RemoteState::Retrying { attempt: 2, seconds: 4, error: "timed out".into() }).unwrap();
        assert_eq!(v, json!({ "state": "retrying", "attempt": 2, "seconds": 4, "error": "timed out" }));
        assert_eq!(serde_json::to_value(RemoteState::Connected).unwrap(), json!({ "state": "connected" }));
        assert_eq!(serde_json::to_value(RemoteState::Failed { message: "x".into() }).unwrap(), json!({ "state": "failed", "message": "x" }));
    }

    #[test]
    fn no_host_to_be_had_fails_the_terminals_with_the_reason_and_may_be_tried_again() {
        let link = HostLink::default();
        let page = Arc::new(Page::default());
        // the executable does not exist: there is no other way to run a terminal, so they fail with the reason, and the page is told
        let d = dir("nohost");
        init(&link, &d, Path::new("/no/such/iketerm"), page.clone());
        let reason = link.connected().err().expect("no host, no connection");
        assert_eq!(Some(HostDown { reason, retry: true }), link.down());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_refused_start_is_not_tried_again_and_the_reason_is_kept() {
        let d = dir("refused");
        let rt = start(HostOptions::new(&d)).unwrap();
        // a `host.json` whose token the living host refuses
        let info = std::fs::read(crate::host_proto::auth::host_info_path(&d)).unwrap();
        let mut wrong = crate::host_proto::auth::read_host_info(&d).unwrap();
        wrong.token = "0".repeat(wrong.token.len());
        crate::host_proto::auth::write_host_info(&d, &wrong).unwrap();
        let link = HostLink::default();
        let e = recover(&link, &d, Path::new("/no/such/iketerm"), Arc::new(Page::default())).unwrap_err();
        assert!(!e.retry, "{e:?}");
        assert_eq!(serde_json::to_value(&e).unwrap(), json!({ "reason": e.reason, "retry": false }));
        assert_eq!(link.down(), Some(e), "what `host_status` says");
        std::fs::write(crate::host_proto::auth::host_info_path(&d), info).unwrap();
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn recover_with_a_live_link_changes_nothing() {
        let d = dir("livelink");
        let rt = start(HostOptions::new(&d)).unwrap();
        let (link, page) = (HostLink::default(), Arc::new(Page::default()));
        init(&link, &d, Path::new("/no/such/iketerm"), page.clone());
        let before = link.connected().unwrap();
        assert!(recover(&link, &d, Path::new("/no/such/iketerm"), page).is_ok());
        assert!(Arc::ptr_eq(&before, &link.connected().unwrap()), "the same link");
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn the_folder_of_a_host_that_is_joined_gets_its_mode() {
        use std::os::unix::fs::PermissionsExt;
        let d = dir("joinmode");
        let rt = start(HostOptions::new(&d)).unwrap();
        // as a host from before leaves it
        std::fs::set_permissions(&d, std::fs::Permissions::from_mode(0o755)).unwrap();
        let link = HostLink::default();
        init(&link, &d, std::path::Path::new("/no/such/iketerm"), Arc::new(Page::default()));
        assert!(link.connected().is_ok(), "the running host was joined: no other can be started");
        assert_eq!(std::fs::metadata(&d).unwrap().permissions().mode() & 0o777, 0o700);
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    // -----------------------------------------------------------------------------------------------------------------------------
    // Roles (IKE-277)

    /// The Desktop's key of the folder as it is now, set aside: a client that connects meanwhile has none.
    fn connect_keyless(d: &std::path::Path) -> HostClient {
        let key = d.join(crate::host_proto::proof::KEYS_DIR).join("local.key");
        std::fs::rename(&key, key.with_extension("bak")).unwrap();
        let c = HostClient::connect(d).unwrap();
        std::fs::rename(key.with_extension("bak"), &key).unwrap();
        c
    }

    fn sleeper() -> Launch {
        if cfg!(windows) { launch(&["powershell", "-NoProfile", "-Command", "Start-Sleep -Seconds 60"]) } else { launch(&["sh", "-c", "sleep 60"]) }
    }

    /// AC24 (Rust side), AC23b: where this Desktop stands, with the host's pid and the files that recover a Desktop that cannot prove itself.
    #[test]
    fn the_status_of_a_desktop_says_if_the_host_has_roles_its_pid_and_the_files_that_recover_a_lost_key() {
        let (d, rt, core, _page) = linked("roles-st");
        let st = core.desktop_status(Some(&d));
        assert_eq!((st.state, st.roles, st.host_pid, st.reset_files.is_empty()), ("accepted", true, Some(std::process::id()), true));
        let wire = serde_json::to_value(&st).unwrap();
        assert!(wire["roles"] == true && wire["hostPid"].is_u64() && wire["resetFiles"] == json!([]), "{wire}");
        let list = d.join("desktops.json").to_string_lossy().into_owned();
        let key = d.join("desktop-keys").join("local.key").to_string_lossy().into_owned();
        // a key the host cannot read as one: failed, and both files named
        let kf = d.join("desktop-keys").join("local.key");
        let good = std::fs::read(&kf).unwrap();
        std::fs::write(&kf, b"not a key").unwrap();
        let broken = LinkCore::start(HostClient::connect(&d).unwrap(), Arc::new(Page::default()), false);
        let st = broken.desktop_status(Some(&d));
        assert_eq!((st.state, st.reset_files), ("failed", vec![list.clone(), key.clone()]));
        // no key at all: not the Desktop, one file named
        std::fs::remove_file(&kf).unwrap();
        let nokey = LinkCore::start(HostClient::connect(&d).unwrap(), Arc::new(Page::default()), false);
        assert_eq!((nokey.desktop_status(Some(&d)).state, nokey.desktop_status(Some(&d)).reset_files), ("nokey", vec![list.clone()]));
        // another Desktop's key while this one is first: waiting
        let other_dir = dir("roles-st2");
        let other = crate::host_proto::proof::DesktopKey::ensure(&other_dir, "local").unwrap();
        let mut stranger = HostClient::connect(&d).unwrap();
        stranger.prove(&other);
        let waiting = LinkCore::start(stranger, Arc::new(Page::default()), false);
        let st = waiting.desktop_status(Some(&d));
        assert_eq!((st.state, st.reset_files), ("waiting", vec![list.clone()]));
        // a remote host has no pid and no file of this machine to name
        let remote = LinkCore::over(Arc::new(HostClient::connect(&d).unwrap()), "host-2", Arc::new(Page::default()));
        let st = remote.desktop_status(Some(&d));
        assert_eq!((st.host_pid, st.reset_files.is_empty()), (None, true));
        assert!(reset_files(&d, "accepted").is_empty() && reset_files(&d, "trusted").is_empty());
        std::fs::write(&kf, good).unwrap();
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_dir_all(&other_dir);
    }

    /// AC24: a terminal command the host refuses to a Desktop it has not accepted says, in the app's language, where to look: not the host's
    /// English text and not "Forbidden". Any other error is the host's own.
    #[test]
    fn a_refused_terminal_says_to_look_in_settings_and_another_error_stays_the_hosts_own() {
        let (d, rt, _core, _page) = linked("roles-tx");
        let keyless = LinkCore::start(connect_keyless(&d), Arc::new(Page::default()), false);
        let want = not_accepted_text();
        assert!(want.contains("Cài đặt") || want.contains("Settings"), "{want}");
        assert_eq!(keyless.spawn("tx-1", 80, 24, &sleeper()).unwrap_err(), want);
        assert_eq!(keyless.attach("tx-1", 0).unwrap_err(), want);
        assert_eq!(keyless.write("tx-1", "x").unwrap_err(), want);
        assert_eq!(keyless.resize("tx-1", 90, 30).unwrap_err(), want);
        assert!(keyless.detach("tx-1").is_err(), "detach is read-only: the host's own answer, not this text");
        assert_ne!(keyless.detach("tx-1").unwrap_err(), want);
        // a Desktop that is accepted gets the host's own error for a session that is not there
        let ok = LinkCore::start(HostClient::connect(&d).unwrap(), Arc::new(Page::default()), false);
        let e = ok.write("none", "x").unwrap_err();
        assert_ne!(e, want);
        // the host's refusal reaches a Desktop that proved its key and lost it afterwards: its client still says accepted, the text is still ours
        let refused = |m: &str| crate::host::client::ClientError::Failed(ErrorBody { code: ErrorCode::Forbidden, message: m.into(), host_proto: None });
        assert_eq!(ok.terminal_failed(refused(crate::host::roles::NOT_ACCEPTED)), want);
        assert_ne!(ok.terminal_failed(refused("another reason")), want, "a Forbidden of another kind stays the host's own");
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC19: a host that lists no `roles` serves a new Desktop's terminal, task and shutdown commands as before, and the status says so.
    #[test]
    fn a_new_desktop_against_an_old_host_keeps_working() {
        use crate::host_proto::proof::DesktopKey;
        use interprocess::local_socket::traits::{Listener as _, Stream as _};
        let d = dir("roles-oldhost");
        let _ = std::fs::remove_dir_all(&d);
        DesktopKey::ensure(&d, "local").unwrap();
        let listener = crate::host::transport::listen(&d).unwrap();
        crate::host_proto::auth::write_host_info(&d, &crate::host_proto::auth::HostInfo { proto: PROTO, pid: 4242, token: "t".repeat(32), started_at: "x".into(), version: "0.0.18".into(), host_uid: None }).unwrap();
        let heard: Arc<Mutex<Vec<String>>> = Arc::default();
        let log = heard.clone();
        // the host of a release from before roles: it lists no `roles`, trusts a proof and serves every command
        let old = std::thread::spawn(move || {
            let end = Instant::now() + Duration::from_secs(30);
            let stream = loop {
                match listener.accept() {
                    Ok(s) => break s,
                    Err(_) if Instant::now() < end => std::thread::sleep(Duration::from_millis(10)),
                    Err(_) => return,
                }
            };
            let _ = stream.set_nonblocking(false);
            while let Ok(Some(Frame::Req(Request { id, cmd }))) = read_frame(&mut &stream) {
                let name = serde_json::to_value(&cmd).unwrap()["cmd"].as_str().unwrap_or("?").to_string();
                log.lock().unwrap().push(name.clone());
                let data = match cmd {
                    Command::Hello(_) => json!({ "proto": PROTO, "hostVersion": "0.0.18", "pid": 4242, "sessions": [], "caps": ["tasks", "runtime", "desktop.proof"], "runtimes": [], "nonce": "n" }),
                    Command::DesktopProve(_) => json!({ "accepted": true }),
                    Command::Spawn(_) => json!({ "pid": 7 }),
                    Command::Attach(_) => json!({ "fromSeq": 0, "truncated": false, "nextSeq": 0 }),
                    Command::DesktopKeys(_) => json!({ "keys": [] }),
                    _ => json!({}),
                };
                let stop = name == "shutdown";
                let _ = write_frame(&mut &stream, &Frame::Res(Response { id, ok: true, data: Some(data), error: None }));
                if stop {
                    break;
                }
            }
        });
        let client = HostClient::connect(&d).unwrap();
        assert!(!client.hello.caps.iter().any(|c| c == CAP_ROLES));
        assert!(client.hello.host_uid.is_none(), "a host before V0-3 sends no host id: read as none, no error");
        let core = LinkCore::start(client, Arc::new(Page::default()), false);
        assert_eq!(core.spawn("old-1", 80, 24, &sleeper()).unwrap(), Some(7));
        core.write("old-1", "x").unwrap();
        core.resize("old-1", 90, 30).unwrap();
        // V1-5 (AC31 c): a start that names a Việc is refused here, and no frame goes out
        let named = WfRunStart { workflow: "w".into(), task: "t".into(), cwd: "/x".into(), item: Some("wi-1".into()), ..Default::default() };
        assert!(core.wfrun_start(named).is_err());
        assert!(!core.has_item_start());
        // V2-2 (AC69): the three agent definition forwards say `host_too_old`, no frame goes out, and the link stays up
        assert_eq!(core.agent_def_list().unwrap_err().code, "host_too_old");
        assert_eq!(core.agent_def_save(AgentDefSave { role: "dev".into(), version: 0, limits: AgentLimits::default(), notes: AgentNotes::default() }).unwrap_err().code, "host_too_old");
        assert_eq!(core.agent_def_move(AgentDefMove { role: "dev".into(), version: 1, to: AgentState::Paused }).unwrap_err().code, "host_too_old");
        // V2-3 (AC108): the six Đội and department forwards say `host_too_old` too, the two lists among them, and no frame goes out
        let (team, dept) = (team_save_for_tests(), department_save_for_tests());
        let del = RecordDelete { id: "tm-1".into(), version: 1 };
        assert_eq!(core.team_list().unwrap_err().code, "host_too_old");
        assert_eq!(core.team_save(team).unwrap_err().code, "host_too_old");
        assert_eq!(core.team_delete(del.clone()).unwrap_err().code, "host_too_old");
        assert_eq!(core.department_list().unwrap_err().code, "host_too_old");
        assert_eq!(core.department_save(dept).unwrap_err().code, "host_too_old");
        assert_eq!(core.department_delete(del).unwrap_err().code, "host_too_old");
        // V3-2 (AC62)
        assert_eq!(core.agent_activity().unwrap_err().code, "host_too_old");
        // V3-4 (AC128): the limit of runs, read and set
        assert_eq!(core.place_list().unwrap_err().code, "host_too_old");
        assert_eq!(core.place_limit(Some(2)).unwrap_err().code, "host_too_old");
        // V2-4 (AC148): the three use forwards and a start that names a use say `host_too_old` too, no frame goes out, and the link stays up
        let used = WfRunStart { workflow: "w".into(), task: "t".into(), cwd: "/x".into(), workflow_use: Some("wu-0123456789ab".into()), ..Default::default() };
        assert_eq!(core.workflow_use_list().unwrap_err().code, "host_too_old");
        assert_eq!(core.workflow_use_save(use_save_for_tests()).unwrap_err().code, "host_too_old");
        assert_eq!(core.workflow_use_delete(RecordDelete { id: "wu-0123456789ab".into(), version: 1 }).unwrap_err().code, "host_too_old");
        let why = core.wfrun_start(used).unwrap_err();
        assert!(why.contains("cách dùng quy trình") || why.contains("workflow uses"), "{why}");
        assert!(core.monitor_rule_approve("hm-1", Some("abc".into())).is_err(), "a host with no monitors is refused in words");
        // V2-5 (AC181): a typed create and edit say `host_too_old` in the app's words, no frame goes out, and the link stays up (the host with `teams` and
        // `workflow_uses` and no `item_assignee` is `a_new_desktop_against_a_host_without_item_assignee_says_so_and_sends_no_frame`)
        for e in [core.item_create(typed_create()).unwrap_err(), core.item_edit(typed_edit()).unwrap_err()] {
            assert_eq!(e.code, "host_too_old");
            assert!(e.message.contains("người nhận có kiểu") || e.message.contains("typed assignee"), "{}", e.message);
        }
        core.write("old-1", "y").unwrap();
        let st = core.desktop_status(Some(&d));
        assert_eq!((st.state, st.roles, st.host_pid), ("accepted", false, Some(4242)));
        let r = core.client.request(Command::Shutdown(Shutdown { mode: ShutdownMode::Graceful })).unwrap();
        assert!(r.ok);
        old.join().unwrap();
        let heard = heard.lock().unwrap().clone();
        for name in ["hello", "desktop.prove", "spawn", "attach", "write", "resize", "shutdown"] {
            assert!(heard.iter().any(|h| h == name), "{name} not sent: {heard:?}");
        }
        assert!(!heard.iter().any(|h| h == "wfrun.start"), "{heard:?}");
        assert!(!heard.iter().any(|h| h.starts_with("agent.") || h.starts_with("agent_def.") || h.starts_with("team.") || h.starts_with("department.") || h.starts_with("workflow_use.") || h.starts_with("item.") || h == "monitor.rule_approve"), "{heard:?}");
        let _ = std::fs::remove_dir_all(&d);
    }
    // ---- the Việc commands through the link (IKE-308) ----

    /// A host that lists `caps`, answers each command with `answer(wire name, args)` and records every command it is sent as `{ cmd, args }`.
    /// It is the host of a release with those caps: it knows nothing else.
    fn fake_host(name: &str, caps: &[&str], answer: impl Fn(&str, &Value) -> Result<Value, ErrorBody> + Send + 'static) -> (std::path::PathBuf, Arc<Mutex<Vec<Value>>>) {
        fake_host_on(None, name, caps, answer)
    }

    /// `fake_host` that says in `hello` which system it is on.
    fn fake_host_on(os: Option<&'static str>, name: &str, caps: &[&str], answer: impl Fn(&str, &Value) -> Result<Value, ErrorBody> + Send + 'static) -> (std::path::PathBuf, Arc<Mutex<Vec<Value>>>) {
        use interprocess::local_socket::traits::{Listener as _, Stream as _};
        let d = dir(name);
        let listener = crate::host::transport::listen(&d).unwrap();
        crate::host_proto::auth::write_host_info(&d, &crate::host_proto::auth::HostInfo { proto: PROTO, pid: 4242, token: "t".repeat(32), started_at: "x".into(), version: "0.0.30".into(), host_uid: None }).unwrap();
        let heard: Arc<Mutex<Vec<Value>>> = Arc::default();
        let log = heard.clone();
        let mut caps: Vec<String> = caps.iter().map(|c| c.to_string()).collect();
        caps.push(CAP_DESKTOP_PROOF.into());
        std::thread::spawn(move || {
            let end = Instant::now() + Duration::from_secs(30);
            let stream = loop {
                match listener.accept() {
                    Ok(s) => break s,
                    Err(_) if Instant::now() < end => std::thread::sleep(Duration::from_millis(10)),
                    Err(_) => return,
                }
            };
            let _ = stream.set_nonblocking(false);
            while let Ok(Some(Frame::Req(Request { id, cmd }))) = read_frame(&mut &stream) {
                let wire = serde_json::to_value(&cmd).unwrap();
                let name = wire["cmd"].as_str().unwrap_or("?").to_string();
                log.lock().unwrap().push(wire.clone());
                let res = match cmd {
                    Command::Hello(_) => Ok(json!({ "proto": PROTO, "hostVersion": "0.0.30", "pid": 4242, "sessions": [], "caps": caps, "runtimes": [], "nonce": "n", "os": os })),
                    Command::DesktopProve(_) => Ok(json!({ "accepted": true })),
                    _ => answer(&name, &wire["args"]),
                };
                let frame = match res {
                    Ok(data) => Response { id, ok: true, data: Some(data), error: None },
                    Err(e) => Response::from_error(id, e),
                };
                if write_frame(&mut &stream, &Frame::Res(frame)).is_err() {
                    break;
                }
            }
        });
        (d, heard)
    }

    /// `bot.read` and `bot.filter` (IKE-514) go to this machine's host only, and only to one that lists the cap: no frame otherwise.
    #[test]
    fn the_bot_commands_go_to_this_machines_host_only_and_only_when_it_lists_them() {
        let answers = |_: &str, _: &Value| Ok(json!({ "state": "ok", "texts": [] }));
        let sent = |heard: &Mutex<Vec<Value>>| heard.lock().unwrap().iter().filter(|f| f["cmd"].as_str().is_some_and(|c| c.starts_with("bot."))).count();
        let connect = |d: &Path| Arc::new(HostClient::connect(d).unwrap());

        let (d, heard) = fake_host("bot-new", &[CAP_BOT_READ], answers);
        let core = LinkCore::start(HostClient::connect(&d).unwrap(), Arc::new(Page::default()), false);
        assert_eq!(core.bot_filter(BotFilter::default()).unwrap().state, "ok");
        assert_eq!(sent(&heard), 1);

        let (far, far_heard) = fake_host("bot-far", &[CAP_BOT_READ], answers);
        let remote = LinkCore::over(connect(&far), "host-2", Arc::new(Page::default()));
        assert_eq!(remote.bot_read(BotRead::default()).unwrap_err().code, "not_local");
        assert_eq!(remote.bot_filter(BotFilter::default()).unwrap_err().code, "not_local");
        assert_eq!(sent(&far_heard), 0);

        let (old, old_heard) = fake_host("bot-old", &[CAP_WORK_ITEMS], answers);
        let older = LinkCore::start(HostClient::connect(&old).unwrap(), Arc::new(Page::default()), false);
        assert_eq!(older.bot_ready().unwrap_err().code, "host_too_old");
        assert_eq!(older.bot_read(BotRead::default()).unwrap_err().code, "host_too_old");
        assert_eq!(older.bot_filter(BotFilter::default()).unwrap_err().code, "host_too_old");
        assert_eq!(sent(&old_heard), 0);
        for d in [d, far, old] {
            let _ = std::fs::remove_dir_all(d);
        }
    }

    fn a_viec() -> WorkItem {
        WorkItem {
            id: "wi-0123456789ab".into(),
            key: "VIEC-1".into(),
            item_type: ItemType::Task,
            parent: None,
            title: "t".into(),
            description: String::new(),
            criteria: String::new(),
            status: ItemStatus::Todo,
            rev: 1,
            priority: 0,
            labels: vec![],
            assignee: None,
            source: None,
            blocked: false,
            blocked_reason: None,
            repo: None,
            repo_id: None,
            decided_by: "desktop".into(),
            decider_id: "f".repeat(64),
            decided_at: "x".into(),
            created_at: "x".into(),
            updated_at: "x".into(),
            assignee_target: None,
        }
    }

    fn audit_flag() -> crate::host_proto::audit::AuditFlag {
        crate::host_proto::audit::AuditFlag { tamper_evident: true, reasons: vec![], key_kind: "keychain".into() }
    }

    /// What a host of this step answers, by wire name (the `{}` of `item.unlink` included).
    fn viec_answers(name: &str, _args: &Value) -> Result<Value, ErrorBody> {
        let item = serde_json::to_value(a_viec()).unwrap();
        let card = ItemCard { item: a_viec(), newest: None, linked: 0, needs_you: false, why: vec![], cost: ItemCost::default(), pr: None, rule_refused: None };
        Ok(match name {
            "item.create" | "item.get" | "item.edit" | "item.move" | "item.close" | "item.block" | "item.link" => json!({ "item": item }),
            "item.list" => json!({ "items": [item] }),
            "item.board" => json!({ "cards": [card] }),
            "item.detail" => serde_json::to_value(ItemDetailOk { card, tasks: vec![], runs: vec![], plans: vec![], gates: vec![], wfruns: vec![], prs: vec![], diff_task: None, cut: vec![] }).unwrap(),
            "item.events" => json!({ "events": [{ "seq": 3 }], "next": 3 }),
            "audit.list" => serde_json::to_value(crate::host_proto::audit::AuditListOk { rows: vec![], next: Some(4), flag: audit_flag() }).unwrap(),
            "audit.verify" => serde_json::to_value(crate::host_proto::audit::AuditVerifyOk { status: crate::host_proto::audit::AuditStatus::Ok, rows: 1, unchained: 0, first_bad: None, why: None, ranges: vec![], limits: vec![], flag: audit_flag() }).unwrap(),
            _ => json!({}),
        })
    }

    const VIEC_CAPS: [&str; 3] = [CAP_WORK_ITEMS, CAP_AUDIT, CAP_ITEM_VIEW];

    fn linked_to(d: &std::path::Path) -> Arc<LinkCore> {
        LinkCore::start(HostClient::connect(d).unwrap(), Arc::new(Page::default()), false)
    }

    /// AC28: each of the 14 commands goes out once, under its wire name, with its arguments as they were given (`shownStatus` and `shownRev`
    /// included; `audit.list` with all five), nothing is sent before it and no decider with it; the answer is decoded, and the unlink's `{}` is `()`.
    #[test]
    fn each_viec_command_is_forwarded_once_untouched_under_its_name() {
        let (d, heard) = fake_host("v-fwd", &VIEC_CAPS, viec_answers);
        let core = linked_to(&d);
        let base = heard.lock().unwrap().len();
        let mut n = 0;
        let mut sent = |name: &str, args: Value| {
            n += 1;
            let h = heard.lock().unwrap();
            assert_eq!(h.len(), base + n, "one frame for each call, and none read before a write: {h:?}");
            assert_eq!(h[base + n - 1], json!({ "cmd": name, "args": args }), "{name}");
            assert!(!h[base + n - 1].to_string().contains("\"decide"), "{name}: the layer sends no decider key");
        };
        let create = ItemCreate { title: "t".into(), item_type: ItemType::Bug, description: "d".into(), criteria: "c".into(), status: Some(ItemStatus::Todo), parent: Some("wi-p".into()), priority: Some(2), labels: vec!["a".into()], assignee: Some("x".into()), source: None, repo: Some("/r".into()), assignee_target: None };
        assert_eq!(core.item_create(create.clone()).unwrap().item.id, "wi-0123456789ab");
        sent("item.create", serde_json::to_value(&create).unwrap());
        core.item_get(ItemGet { id: "wi-1".into() }).unwrap();
        sent("item.get", json!({ "id": "wi-1" }));
        assert_eq!(core.item_list(ItemList { status: Some(ItemStatus::Doing), parent: Some("wi-p".into()), limit: Some(20), before: Some("wi-9".into()) }).unwrap().items.len(), 1);
        sent("item.list", json!({ "status": "doing", "parent": "wi-p", "limit": 20, "before": "wi-9" }));
        let edit = ItemEdit { id: "wi-1".into(), title: Some("n".into()), clear: vec!["repo".into()], ..Default::default() };
        core.item_edit(edit.clone()).unwrap();
        sent("item.edit", serde_json::to_value(&edit).unwrap());
        core.item_move(ItemMove { id: "wi-1".into(), to: ItemTarget::Doing, shown_status: ItemStatus::Todo, shown_rev: 3 }).unwrap();
        sent("item.move", json!({ "id": "wi-1", "to": "doing", "shownStatus": "todo", "shownRev": 3 }));
        core.item_close(ItemClose { id: "wi-1".into(), shown_status: ItemStatus::Doing, shown_rev: 4, unmet: None }).unwrap();
        sent("item.close", json!({ "id": "wi-1", "shownStatus": "doing", "shownRev": 4 }));
        core.item_block(ItemBlock { id: "wi-1".into(), blocked: true, reason: Some("why".into()) }).unwrap();
        sent("item.block", json!({ "id": "wi-1", "blocked": true, "reason": "why" }));
        core.item_link(ItemLink { item: "wi-1".into(), task: "tk-1".into() }).unwrap();
        sent("item.link", json!({ "item": "wi-1", "task": "tk-1" }));
        core.item_unlink(ItemUnlink { task: "tk-1".into() }).expect("the host's `{}` is read as nothing, not as an error");
        sent("item.unlink", json!({ "task": "tk-1" }));
        let ask = ItemList { limit: Some(5), ..Default::default() };
        assert_eq!(core.item_board(ask.clone()).unwrap().map(|b| b.cards.len()), Some(1));
        sent("item.board", serde_json::to_value(&ask).unwrap());
        assert!(core.item_detail(ItemGet { id: "wi-1".into() }).unwrap().is_some());
        sent("item.detail", json!({ "id": "wi-1" }));
        assert_eq!(core.item_events(ItemEvents { item: "wi-1".into(), limit: Some(10), before: Some(8) }).unwrap().and_then(|e| e.next), Some(3));
        sent("item.events", json!({ "item": "wi-1", "limit": 10, "before": 8 }));
        let a = crate::host_proto::audit::AuditList { limit: Some(20), before: Some(9), item: Some("wi-1".into()), target: Some("gt-1".into()), kind: Some("gate.decided".into()) };
        assert_eq!(core.audit_list(a).unwrap().next, Some(4));
        sent("audit.list", json!({ "limit": 20, "before": 9, "item": "wi-1", "target": "gt-1", "kind": "gate.decided" }));
        assert_eq!(core.audit_verify().unwrap().rows, 1);
        sent("audit.verify", json!({}));
        assert_eq!(n, 14, "the 14 commands");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC29 (a host with none of the caps): a write or an audit read fails with a message in the app's language and the code `host_too_old`, the
    /// three reads answer "absent", and the host saw no frame but the handshake.
    #[test]
    fn without_the_cap_writes_fail_and_reads_are_absent_and_no_frame_is_sent() {
        let (d, heard) = fake_host("v-nocap", &[], viec_answers);
        let core = linked_to(&d);
        let base = heard.lock().unwrap().len();
        let old = |e: HostError| {
            assert_eq!(e.code, "host_too_old");
            assert!(e.message.contains("Việc") || e.message.contains("quyết định") || e.message.contains("decisions"), "{}", e.message);
        };
        old(core.item_create(ItemCreate { title: "t".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: None, parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: None }).unwrap_err());
        old(core.item_get(ItemGet { id: "x".into() }).unwrap_err());
        old(core.item_list(ItemList::default()).unwrap_err());
        old(core.item_edit(ItemEdit::default()).unwrap_err());
        old(core.item_move(ItemMove { id: "x".into(), to: ItemTarget::Doing, shown_status: ItemStatus::Todo, shown_rev: 1 }).unwrap_err());
        old(core.item_close(ItemClose { id: "x".into(), shown_status: ItemStatus::Doing, shown_rev: 1, unmet: None }).unwrap_err());
        old(core.item_block(ItemBlock { id: "x".into(), blocked: false, reason: None }).unwrap_err());
        old(core.item_link(ItemLink { item: "x".into(), task: "y".into() }).unwrap_err());
        old(core.item_unlink(ItemUnlink { task: "y".into() }).unwrap_err());
        old(core.audit_list(Default::default()).unwrap_err());
        old(core.audit_verify().unwrap_err());
        assert_eq!(core.item_board(ItemList::default()).unwrap(), None);
        assert_eq!(core.item_detail(ItemGet { id: "x".into() }).unwrap(), None);
        assert_eq!(core.item_events(ItemEvents { item: "x".into(), limit: None, before: None }).unwrap(), None);
        assert_eq!(heard.lock().unwrap().len(), base, "no frame was sent");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V1-7: the three forwards of the kill switch. Against a host that lists the cap they send one frame each (the stop with a 120 s wait, the
    /// re-arm's refusal text as it is); against an older host `automatic_get` answers "none" with no frame sent and the other two say why in words.
    #[test]
    fn the_kill_switch_forwards_reach_a_host_with_the_cap_and_leave_an_old_host_alone() {
        let stopped = || json!({ "stopped": true, "since": "2026-12-14T10:00:00Z", "channel": "cli", "ended": 1, "failed": 0, "sweeping": false, "pausedLinked": 0, "fenced": false });
        let (d, heard) = fake_host("v7-new", &[CAP_TASKS, CAP_AUTOMATIC_STOP], move |name, _| match name {
            "automatic.get" => Ok(stopped()),
            "automatic.stop" => Ok(json!({ "state": stopped(), "ending": 1 })),
            "automatic.rearm" => Err(ErrorBody { code: ErrorCode::Forbidden, message: "the key is locked".into(), host_proto: None }),
            _ => Err(ErrorBody { code: ErrorCode::InvalidArgs, message: "unexpected".into(), host_proto: None }),
        });
        let core = linked_to(&d);
        let got = core.automatic_get().unwrap().expect("a host with the cap answers");
        assert!(got.stopped && got.channel.as_deref() == Some("cli") && got.ended == 1);
        let done = core.automatic_stop().unwrap();
        assert_eq!((done.state.stopped, done.ending), (true, 1));
        assert!(core.automatic_rearm().unwrap_err().contains("the key is locked"), "the host's refusal text reaches the toast as it is");
        // one frame for each forward, in order, and no other kill switch frame
        let said: Vec<String> = heard.lock().unwrap().iter().filter_map(|w| w["cmd"].as_str()).filter(|c| c.starts_with("automatic.")).map(String::from).collect();
        assert_eq!(said, ["automatic.get", "automatic.stop", "automatic.rearm"], "the host with the cap heard exactly these");
        let _ = std::fs::remove_dir_all(&d);

        let (d, heard_old) = fake_host("v7-old", &[CAP_TASKS, CAP_WORK_ITEMS], |_, _| Err(ErrorBody { code: ErrorCode::InvalidArgs, message: "unexpected".into(), host_proto: None }));
        let core = linked_to(&d);
        let base = heard_old.lock().unwrap().len();
        assert_eq!(core.automatic_get().unwrap(), None, "an old host has no stop: none");
        assert!(core.automatic_stop().is_err() && core.automatic_rearm().is_err());
        assert_eq!(heard_old.lock().unwrap().len(), base, "no frame was sent");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn joining_a_running_session_gives_it_the_new_views_size_and_a_refused_resize_does_not_fail_it() {
        let (d, heard) = fake_host("v-join", &[], |name, _| match name {
            "spawn" => Err(ErrorBody { code: ErrorCode::Exists, message: "session t1 is running".into(), host_proto: None }),
            "list" => Ok(json!({ "sessions": [] })),
            "attach" => Ok(json!({ "fromSeq": 0, "truncated": false, "nextSeq": 0 })),
            "resize" => Err(ErrorBody { code: ErrorCode::Internal, message: "no".into(), host_proto: None }),
            _ => Ok(json!({})),
        });
        let core = linked_to(&d);
        let base = heard.lock().unwrap().len();
        core.spawn("t1", 100, 30, &launch(&["sh"])).expect("the join");
        let heard = heard.lock().unwrap();
        let frames = &heard[base..];
        assert_eq!(frames.iter().map(|f| f["cmd"].as_str().unwrap()).collect::<Vec<_>>(), ["spawn", "list", "attach", "resize"]);
        assert_eq!((&frames[3]["args"]["cols"], &frames[3]["args"]["rows"]), (&json!(100), &json!(30)));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC35 (the Desktop's side): against a host of V1-2 (`work_items` and `audit`, no `item.view`), the Việc commands work, the three reads answer
    /// "absent" with no frame sent, and the audit reads work.
    #[test]
    fn a_new_desktop_against_an_old_host_that_has_the_viec_but_no_read_model_keeps_working() {
        let (d, heard) = fake_host("v-v12", &[CAP_WORK_ITEMS, CAP_AUDIT], viec_answers);
        let core = linked_to(&d);
        let base = heard.lock().unwrap().len();
        assert_eq!(core.item_get(ItemGet { id: "wi-1".into() }).unwrap().item.key, "VIEC-1");
        assert_eq!(core.item_list(ItemList::default()).unwrap().items.len(), 1);
        assert_eq!(core.audit_verify().unwrap().rows, 1);
        assert_eq!(core.item_board(ItemList::default()).unwrap(), None);
        assert_eq!(core.item_detail(ItemGet { id: "wi-1".into() }).unwrap(), None);
        assert_eq!(core.item_events(ItemEvents { item: "wi-1".into(), limit: None, before: None }).unwrap(), None);
        let heard = heard.lock().unwrap();
        assert_eq!(heard[base..].iter().map(|h| h["cmd"].as_str().unwrap()).collect::<Vec<_>>(), ["item.get", "item.list", "audit.verify"], "no read frame went out");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC30: the host's `exists`, `forbidden`, `invalid_args` and `not_found` reach the page as four different codes, each with the host's message;
    /// a lost link and a host of another protocol have codes of their own.
    #[test]
    fn the_hosts_error_codes_reach_the_page_apart() {
        let (d, _heard) = fake_host("v-codes", &VIEC_CAPS, |name, args| {
            let id = args["id"].as_str().unwrap_or("");
            let (code, message) = match (name, id) {
                ("item.get", "a") => (ErrorCode::Exists, "the Việc changed; look again"),
                ("item.get", "b") => (ErrorCode::Forbidden, "only an accepted Desktop may change a Việc"),
                ("item.get", "c") => (ErrorCode::InvalidArgs, "not a valid id"),
                ("item.get", "d") => (ErrorCode::NotFound, "no such Việc"),
                _ => return viec_answers(name, args),
            };
            Err(ErrorBody { code, message: message.into(), host_proto: None })
        });
        let core = linked_to(&d);
        let got: Vec<(String, String)> = ["a", "b", "c", "d"].iter().map(|id| core.item_get(ItemGet { id: (*id).into() }).unwrap_err()).map(|e| (e.code, e.message)).collect();
        assert_eq!(
            got,
            [("exists", "the Việc changed; look again"), ("forbidden", "only an accepted Desktop may change a Việc"), ("invalid_args", "not a valid id"), ("not_found", "no such Việc")].map(|(c, m)| (c.to_string(), m.to_string()))
        );
        let wire = serde_json::to_value(core.item_get(ItemGet { id: "a".into() }).unwrap_err()).unwrap();
        assert_eq!(wire, json!({ "code": "exists", "message": "the Việc changed; look again" }), "what the page gets");
        // the other errors
        assert_eq!(coded(crate::host::client::ClientError::NoHost("no host here".into())), HostError { code: "no_host".into(), message: "no host here".into() });
        assert_eq!(coded(crate::host::client::ClientError::Io("broken".into())).code, "no_host");
        let mismatch = coded(crate::host::client::ClientError::Rejected(ErrorBody { code: ErrorCode::ProtoMismatch, message: "x".into(), host_proto: Some(1) }));
        assert!(mismatch.code == "proto_mismatch" && (mismatch.message.contains("(giao thức 1)") || mismatch.message.contains("(protocol 1)")), "{mismatch:?}");
        core.mark_lost();
        assert_eq!(core.item_get(ItemGet { id: "a".into() }).unwrap_err().code, "no_host", "a lost link");
        assert_eq!(core.item_board(ItemList::default()).unwrap_err().code, "no_host");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V1-5 (AC24, AC31 c): a start that carries a Việc id is sent only to this machine's host that lists `wfrun.item`. A host with workflows and
    /// without the cap (a V1-4 host that still runs), and a remote host, get no frame for it, and the words are the app's; a start without an id and
    /// an `api.request_approve` that carries a run with an id are as they were. `host_status` says `itemStart` exactly when the cap is listed.
    #[test]
    fn a_start_with_a_viec_id_is_sent_only_to_a_host_that_lists_the_cap() {
        let base_caps = [CAP_TASKS, CAP_RUNTIME, CAP_WORKFLOWS, CAP_QUEUE];
        let start = |item: Option<&str>| WfRunStart { workflow: "w".into(), task: "t".into(), cwd: "/x".into(), runtime: Some("claude".into()), item: item.map(String::from), ..Default::default() };
        let wfrun = |h: &Arc<Mutex<Vec<Value>>>| h.lock().unwrap().iter().filter(|f| f["cmd"] == "wfrun.start").count();
        let answer = |name: &str, _a: &Value| -> Result<Value, ErrorBody> {
            match name {
                "wfrun.start" => Err(ErrorBody { code: ErrorCode::InvalidArgs, message: "the host's own".into(), host_proto: None }),
                _ => Ok(json!({})),
            }
        };
        // a host with workflows and no `wfrun.item`
        let (d, heard) = fake_host("v-nocapitem", &base_caps, answer);
        let mut client = HostClient::connect(&d).unwrap();
        client.hello.runtimes = vec!["claude".into()];
        let old = LinkCore::start(client, Arc::new(Page::default()), false);
        assert!(!old.has_item_start() && !status_of(&old).item_start);
        let before = heard.lock().unwrap().len();
        let why = old.wfrun_start(start(Some("wi-1"))).unwrap_err();
        assert!(why.contains("bản cũ") || why.contains("older one"), "{why}");
        let why = old.api_request_approve(ApiRequestApprove { id: "r".into(), run: Some(start(Some("wi-1"))) }).unwrap_err();
        assert!(why.contains("không mang Việc") || why.contains("does not carry a Việc"), "{why}");
        assert_eq!(heard.lock().unwrap().len(), before, "no frame was sent");
        // a start without an id reaches the host, as before
        assert_eq!(old.wfrun_start(start(None)).unwrap_err(), "the host's own");
        assert_eq!(wfrun(&heard), 1);
        let _ = std::fs::remove_dir_all(&d);
        // a host that lists it: the id goes out in the frame
        let mut caps = base_caps.to_vec();
        caps.push(CAP_WFRUN_ITEM);
        let (d, heard) = fake_host("v-capitem", &caps, answer);
        let mut client = HostClient::connect(&d).unwrap();
        client.hello.runtimes = vec!["claude".into()];
        let new = LinkCore::start(client, Arc::new(Page::default()), false);
        assert!(new.has_item_start() && status_of(&new).item_start);
        assert_eq!(serde_json::to_value(status_of(&new)).unwrap()["itemStart"], true, "the name the page reads");
        assert_eq!(serde_json::to_value(status_of(&old)).unwrap()["itemStart"], false);
        assert_eq!(new.wfrun_start(start(Some("wi-1"))).unwrap_err(), "the host's own");
        let sent: Vec<Value> = heard.lock().unwrap().iter().filter(|f| f["cmd"] == "wfrun.start").cloned().collect();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0]["args"]["item"], "wi-1");
        // a start without an id leaves the key out, so an older host (it refuses a field it does not know) takes it
        let _ = new.wfrun_start(start(None));
        let sent: Vec<Value> = heard.lock().unwrap().iter().filter(|f| f["cmd"] == "wfrun.start").cloned().collect();
        assert!(sent[1]["args"].as_object().unwrap().get("item").is_none(), "{}", sent[1]);
        // a remote host never gets one, whatever it lists
        let _ = std::fs::remove_dir_all(&d);
        let (d, heard) = fake_host("v-remoteitem", &caps, answer);
        let mut client = HostClient::connect(&d).unwrap();
        client.hello.runtimes = vec!["claude".into()];
        let remote = LinkCore::over(Arc::new(client), "host-2", Arc::new(Page::default()));
        let why = remote.wfrun_start(start(Some("wi-1"))).unwrap_err();
        assert!(why.contains("máy này") || why.contains("this machine"), "{why}");
        assert_eq!(wfrun(&heard), 0);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC31: a call that names a host other than this machine's sends no frame and makes no link; none of the 14 commands is without that check.
    #[test]
    fn a_remote_host_is_refused_before_any_link() {
        for named in [Some("host-2"), Some("remote"), Some(" ")] {
            let e = local_only(named).unwrap_err();
            assert_eq!(e.code, "not_local");
            assert!(e.message.contains("máy này") || e.message.contains("this machine"), "{}", e.message);
        }
        assert!(local_only(None).is_ok() && local_only(Some("")).is_ok() && local_only(Some(LOCAL)).is_ok());
        // a link that is a remote host's refuses too, even when the host lists every cap, and sends nothing
        let (d, heard) = fake_host("v-remote", &[CAP_WORK_ITEMS, CAP_AUDIT, CAP_ITEM_VIEW], viec_answers);
        let remote = LinkCore::over(Arc::new(HostClient::connect(&d).unwrap()), "host-2", Arc::new(Page::default()));
        let base = heard.lock().unwrap().len();
        assert_eq!(remote.item_get(ItemGet { id: "x".into() }).unwrap_err().code, "not_local");
        assert_eq!(remote.item_board(ItemList::default()).unwrap_err().code, "not_local");
        assert_eq!(remote.audit_verify().unwrap_err().code, "not_local");
        assert_eq!(heard.lock().unwrap().len(), base);
        let _ = std::fs::remove_dir_all(&d);
        // the first statement of each Tauri command is `local`, which is `local_only` before `core_for`
        let src = include_str!("pty_host.rs").replace("\r\n", "\n");
        let src = src.as_str();
        let helper = &src[src.find("fn local(link: &HostLink").unwrap()..];
        let helper = &helper[..helper.find("\n}\n").unwrap()];
        assert!(helper.find("local_only(").unwrap() < helper.find("core_for(").unwrap(), "{helper}");
        for name in VIEC_COMMANDS {
            let from = src.find(&format!("pub fn {name}(")).unwrap_or_else(|| panic!("no command {name}"));
            let body = &src[from..];
            let body = &body[body.find('{').unwrap() + 1..body.find("\n}\n").unwrap()];
            assert!(body.trim_start().starts_with("local(&link, host_id.as_deref())?"), "{name} does not check the host first: {body}");
        }
    }

    /// V1-8 (AC2, 12.4): the five forwards of column rules. Against a host that lists the cap each sends one frame under its wire name with its
    /// arguments untouched (and the delete's `{}` is read as nothing); against a host without it the list answers "none" and the four writes
    /// `host_too_old`, with no frame sent. `host_status` says `columnRules` `true` or `false` by the cap and `null` while there is no host.
    /// `repo_main_worktree` answers none for a path that is not absolute, has a control character or is over-long, with no file read.
    #[test]
    fn the_column_rule_forwards_need_the_cap_and_the_status_says_whether_it_is_listed() {
        let rule = |status: ItemStatus| ColumnRule { id: String::new(), repo: "/r".into(), status, workflow: "w".into(), prompt: "p".into(), rule: MonitorRule { per_hour: 2, ..Default::default() }, state: String::new(), approval_hash: String::new(), void: None, approved_at: None, refused: None, created_at: String::new() };
        let answer = move |name: &str, _a: &Value| -> Result<Value, ErrorBody> {
            let r = serde_json::to_value(ColumnRule { id: "cr-1".into(), state: "waiting".into(), approval_hash: "h".into(), ..rule(ItemStatus::Doing) }).unwrap();
            Ok(match name {
                "column_rule.list" => json!({ "rules": [r] }),
                "column_rule.save" | "column_rule.approve" | "column_rule.disable" => json!({ "rule": r }),
                _ => json!({}),
            })
        };
        let (d, heard) = fake_host("v8-new", &[CAP_TASKS, CAP_WORK_ITEMS, CAP_COLUMN_RULES], answer);
        let core = linked_to(&d);
        assert_eq!(serde_json::to_value(status_of(&core)).unwrap()["columnRules"], true);
        let base = heard.lock().unwrap().len();
        let mut n = 0;
        let mut sent = |name: &str, args: Value| {
            n += 1;
            let h = heard.lock().unwrap();
            assert_eq!(h.len(), base + n, "one frame for each call: {h:?}");
            assert_eq!(h[base + n - 1], json!({ "cmd": name, "args": args }), "{name}");
        };
        assert_eq!(core.column_rule_list(ColumnRuleList { repo: Some("/r".into()) }).unwrap().map(|l| l.rules.len()), Some(1));
        sent("column_rule.list", json!({ "repo": "/r" }));
        let save = rule(ItemStatus::Doing);
        assert_eq!(core.column_rule_save(save.clone()).unwrap().rule.id, "cr-1");
        sent("column_rule.save", serde_json::to_value(&save).unwrap());
        assert_eq!(core.column_rule_approve(ColumnRuleApprove { id: "cr-1".into(), approval_hash: "h".into() }).unwrap().rule.state, "waiting");
        sent("column_rule.approve", json!({ "id": "cr-1", "approvalHash": "h" }));
        core.column_rule_disable(IdRef { id: "cr-1".into() }).unwrap();
        sent("column_rule.disable", json!({ "id": "cr-1" }));
        core.column_rule_delete(IdRef { id: "cr-1".into() }).expect("the host's `{}` is read as nothing");
        sent("column_rule.delete", json!({ "id": "cr-1" }));
        let _ = std::fs::remove_dir_all(&d);
        // a host without the cap: no frame, and the words the Desktop shows
        let (d, heard) = fake_host("v8-old", &[CAP_TASKS, CAP_WORK_ITEMS], answer);
        let old = linked_to(&d);
        assert_eq!(serde_json::to_value(status_of(&old)).unwrap()["columnRules"], false);
        let base = heard.lock().unwrap().len();
        assert_eq!(old.column_rule_list(ColumnRuleList::default()).unwrap(), None);
        let too_old = |e: HostError| {
            assert_eq!(e.code, "host_too_old");
            assert!(e.message.contains("quy tắc cột") || e.message.contains("column rules"), "{}", e.message);
        };
        too_old(old.column_rule_save(rule(ItemStatus::Todo)).unwrap_err());
        too_old(old.column_rule_approve(ColumnRuleApprove { id: "x".into(), approval_hash: "h".into() }).unwrap_err());
        too_old(old.column_rule_disable(IdRef { id: "x".into() }).unwrap_err());
        too_old(old.column_rule_delete(IdRef { id: "x".into() }).unwrap_err());
        assert_eq!(heard.lock().unwrap().len(), base, "no frame was sent");
        let _ = std::fs::remove_dir_all(&d);
        // a remote host never gets one, whatever it lists
        let (d, heard) = fake_host("v8-remote", &[CAP_TASKS, CAP_WORK_ITEMS, CAP_COLUMN_RULES], answer);
        let remote = LinkCore::over(Arc::new(HostClient::connect(&d).unwrap()), "host-2", Arc::new(Page::default()));
        let base = heard.lock().unwrap().len();
        assert_eq!(remote.column_rule_list(ColumnRuleList::default()).unwrap_err().code, "not_local");
        assert_eq!(remote.column_rule_save(rule(ItemStatus::Todo)).unwrap_err().code, "not_local");
        assert_eq!(heard.lock().unwrap().len(), base);
        let _ = std::fs::remove_dir_all(&d);
        // no host: the cap is unknown, not false
        let down = serde_json::to_value(status_down(Some(HostDown { reason: "x".into(), retry: true }))).unwrap();
        assert_eq!((&down["reason"], &down["retry"]), (&json!("x"), &json!(true)));
        assert!(down["columnRules"].is_null() && down.get("columnRules").is_some(), "{down}");
        // the repo of a path: none for a path that is not a repo path, before any file is read
        let long = format!("/{}", "x".repeat(crate::host::store::PATH_MAX + 1));
        for bad in ["relative/path", "", "/tmp/a\nb", long.as_str()] {
            assert_eq!(repo_main_worktree(bad.to_string()), None, "{bad:?}");
        }
    }

    /// git with no config of this machine.
    fn git(at: &std::path::Path, args: &[&str]) {
        let out = std::process::Command::new("git").current_dir(at).env("GIT_CONFIG_GLOBAL", "/dev/null").env("GIT_CONFIG_NOSYSTEM", "1").args(["-c", "user.name=t", "-c", "user.email=t@t"]).args(args).output().unwrap();
        assert!(out.status.success(), "git {args:?}");
    }

    /// V3-2 (AC57, AC59, AC61): the id of a repo, of its subfolder and of a linked worktree is the one a Việc of that repo shows; a token in the
    /// `origin` URL is not in the answer.
    #[test]
    fn a_repo_its_subfolder_and_its_worktree_give_the_repo_id_a_viec_shows() {
        let d = dir("repoid-ok");
        let main = d.join("main");
        std::fs::create_dir_all(main.join("sub")).unwrap();
        git(&main, &["init", "-q"]);
        git(&main, &["remote", "add", "origin", "https://user:CANARY@h/o/r.git"]);
        git(&main, &["commit", "-q", "--allow-empty", "-m", "a"]);
        let linked = d.join("linked");
        git(&main, &["worktree", "add", "-q", "-b", "w", linked.to_str().unwrap()]);
        let want = crate::host::repoid::repo_id(&main).unwrap();
        for folder in [main.clone(), main.join("sub"), linked] {
            let id = repo_id_of_folder(folder.to_str().unwrap().to_string());
            assert_eq!(id.as_deref(), Some(want.as_str()), "{folder:?}");
        }
        assert!(want.len() == 32 && want.bytes().all(|b| b.is_ascii_hexdigit()), "the id alone: {want}");
        assert!(include_str!("lib.rs").contains("pty_host::repo_id_of_folder,"), "the page cannot call it");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V3-2 (AC58): a refused path gives no id and no reason. Most rows name a real repo, so a read without the guards would answer one.
    #[test]
    fn a_path_that_is_refused_has_no_repo_id() {
        let d = dir("repoid-no");
        let main = d.join("main");
        std::fs::create_dir_all(main.join("sub")).unwrap();
        std::fs::create_dir_all(main.join(".git")).unwrap();
        std::fs::write(main.join(".git").join("config"), "").unwrap();
        std::fs::write(main.join("file.txt"), "x").unwrap();
        std::fs::create_dir_all(d.join("plain")).unwrap();
        let repo = main.to_str().unwrap();
        let mut bad: Vec<String> = vec![
            String::new(),
            "src".into(), // relative, and a folder of this repo: the tests run in `src-tauri`
            format!("{repo}/sub/.."),
            format!("/{repo}"), // `//...` is a network spelling, and on unix the same folder
            r"\\server\share".into(),
            "//server/share".into(),
            r"\\?\UNC\server\share".into(),
            r"\/server\share".into(),
            r"/\server\share".into(),
            r"\\?\unc\server\share".into(),
            r"\\?\GLOBALROOT\Device\Mup\server\share".into(),
            format!("{repo}{}", "/.".repeat(crate::host::store::PATH_MAX / 2 + 1)),
            format!("{repo}/missing"),
            format!("{repo}/file.txt"),
            d.join("plain").to_str().unwrap().into(),
        ];
        // Windows takes no control character in a name
        if cfg!(unix) {
            std::fs::create_dir_all(main.join("a\nb")).unwrap();
            bad.push(format!("{repo}/a\nb"));
        }
        assert!(repo_id_of_folder(repo.to_string()).is_some(), "the repo itself has an id");
        let answered: Vec<&String> = bad.iter().filter(|p| repo_id_of_folder(p.to_string()).is_some()).collect();
        assert!(answered.is_empty(), "{answered:?}");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V3-2 (AC60): a program named by the config of the repo is not started.
    #[test]
    fn the_repo_id_read_starts_no_program_of_the_repo() {
        let d = dir("repoid-run");
        let main = d.join("main");
        std::fs::create_dir_all(&main).unwrap();
        git(&main, &["init", "-q"]);
        let (marker, script) = (d.join("marker"), d.join("hook.sh"));
        std::fs::write(&script, format!("#!/bin/sh\ntouch '{}'\n", marker.display())).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        git(&main, &["config", "core.fsmonitor", script.to_str().unwrap()]);
        assert!(repo_id_of_folder(main.to_str().unwrap().to_string()).is_some());
        assert!(!marker.exists(), "nothing was run");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V3-2 (AC65): `C:\...` and `\\?\C:\...` of one repo give one id.
    #[cfg(windows)]
    #[test]
    fn a_drive_path_and_its_verbatim_spelling_give_one_repo_id() {
        let d = dir("repoid-win");
        std::fs::create_dir_all(d.join(".git")).unwrap();
        std::fs::write(d.join(".git").join("config"), "").unwrap();
        let verbatim = std::fs::canonicalize(&d).unwrap().to_str().unwrap().to_string();
        let plain = verbatim.strip_prefix(r"\\?\").unwrap().to_string();
        let id = repo_id_of_folder(plain);
        assert!(id.is_some());
        assert_eq!(repo_id_of_folder(verbatim), id);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V3-2 (AC56): each flag of `host_status` is true exactly when the host's `hello` lists that cap, and `null` while there is no host.
    #[test]
    fn host_status_says_which_newer_caps_the_host_lists() {
        let flags = [("teams", CAP_TEAMS), ("workflowUses", CAP_WORKFLOW_USES), ("itemAssignee", CAP_ITEM_ASSIGNEE), ("agentActivity", CAP_AGENT_ACTIVITY), ("places", CAP_PLACES), ("transcripts", CAP_TRANSCRIPTS), ("checks", CAP_CHECKS), ("checksRun", CAP_CHECKS_RUN)];
        // none of the four, then each one alone: a flag read from another's cap would show
        for (n, listed) in [None].into_iter().chain(flags.map(|(_, cap)| Some(cap))).enumerate() {
            let caps: Vec<&str> = [CAP_TASKS].into_iter().chain(listed).collect();
            let (d, _) = fake_host(&format!("flags-{n}"), &caps, |_, _| Ok(json!({})));
            let status = serde_json::to_value(status_of(&linked_to(&d))).unwrap();
            for (key, cap) in flags {
                assert_eq!(status[key], json!(listed == Some(cap)), "{key} with {caps:?}");
            }
            let _ = std::fs::remove_dir_all(&d);
        }
        let down = serde_json::to_value(status_down(None)).unwrap();
        for (key, _) in flags {
            assert_eq!(down.get(key), Some(&Value::Null), "{key} with no host");
        }
        assert_eq!(down.get("os"), Some(&Value::Null));
    }

    /// V4 R12: the system of the host is handed to the page, and picks what a host that runs no checks is answered with: a restart is
    /// advised to all but a Linux host. A host that says nothing is an older one.
    #[test]
    fn a_host_that_runs_no_checks_is_answered_by_its_system() {
        const LINUX: &str = "Kiểm tra có hàng rào chưa chạy được trên máy Linux này ở bản này.";
        const RESTART: &str = "Host này chưa chạy được kiểm tra. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.";
        for (os, said) in [(Some("linux"), LINUX), (Some("macos"), RESTART), (Some("windows"), RESTART), (None, RESTART)] {
            let list = |_: &str, _: &Value| Ok(json!({ "canFence": true, "repo": null, "lists": [] }));
            let (d, heard) = fake_host_on(os, &format!("checks-os-{}", os.unwrap_or("none")), &[CAP_TASKS, CAP_CHECKS], list);
            let core = linked_to(&d);
            assert_eq!(serde_json::to_value(status_of(&core)).unwrap()["os"], json!(os));
            assert_eq!(serde_json::to_value(core.check_list(CheckListArgs::default()).unwrap()).unwrap()["os"], json!(os));
            let before = heard.lock().unwrap().len();
            let refused = crate::lang::as_if("vi", || core.check_run(CheckRunArgs { folder: "/r".into(), names: None, item: None, execution: None })).unwrap_err();
            assert_eq!((refused.code.as_str(), refused.message.as_str()), ("host_too_old", said), "{os:?}");
            assert_eq!(heard.lock().unwrap().len(), before, "no frame");
            if os == Some("linux") {
                let english = crate::lang::as_if("en", || core.check_run(CheckRunArgs { folder: "/r".into(), names: None, item: None, execution: None })).unwrap_err();
                assert_eq!(english.message, "Fenced checks do not run on this Linux machine in this version yet.");
            }
            let _ = std::fs::remove_dir_all(&d);
        }
        // the lists themselves are a restart away on any system
        let (d, _) = fake_host_on(Some("linux"), "checks-os-no-lists", &[CAP_TASKS], |_, _| Ok(json!({})));
        let refused = crate::lang::as_if("vi", || linked_to(&d).check_list(CheckListArgs::default())).unwrap_err();
        assert_eq!(refused.message, RESTART);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V3-2 (AC62): the forward sends one frame with no argument; a host without the cap answers `host_too_old` in its own words and a remote host
    /// `not_local`, neither with a frame, and the link stays up.
    #[test]
    fn the_activity_forward_needs_the_cap_and_a_local_host() {
        let answer = |name: &str, _: &Value| -> Result<Value, ErrorBody> {
            Ok(match name {
                "agent.activity" => json!({ "agents": [{ "role": "dev", "now": "running", "going": [] }] }),
                _ => json!({}),
            })
        };
        let (d, heard) = fake_host("act-new", &[CAP_TASKS, CAP_AGENT_ACTIVITY], answer);
        let core = linked_to(&d);
        assert_eq!(core.agent_activity().unwrap().agents[0].now, AgentNowWord::Running);
        assert_eq!(heard.lock().unwrap().last().unwrap(), &json!({ "cmd": "agent.activity", "args": {} }));
        let _ = std::fs::remove_dir_all(&d);

        let (d, heard) = fake_host("act-old", &[CAP_TASKS, CAP_AGENT_DEFS], answer);
        let old = linked_to(&d);
        let base = heard.lock().unwrap().len();
        let e = old.agent_activity().unwrap_err();
        assert_eq!(e.code, "host_too_old");
        assert!(e.message.contains("agent đang chạy gì") || e.message.contains("what agents run"), "{}", e.message);
        assert_eq!(heard.lock().unwrap().len(), base, "no frame was sent");
        old.write("s1", "a").unwrap();
        assert!(!old.is_lost());
        let _ = std::fs::remove_dir_all(&d);

        let (d, heard) = fake_host("act-remote", &[CAP_TASKS, CAP_AGENT_ACTIVITY], answer);
        let remote = LinkCore::over(Arc::new(HostClient::connect(&d).unwrap()), "host-2", Arc::new(Page::default()));
        let base = heard.lock().unwrap().len();
        assert_eq!(remote.agent_activity().unwrap_err().code, "not_local");
        assert_eq!(heard.lock().unwrap().len(), base);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V5-3 (AC25): the run drawn is asked of the host of the link, a remote one too; a host without the cap gets no frame.
    #[test]
    fn the_node_forwards_reach_a_remote_host_and_send_nothing_without_the_cap() {
        for name in ["host_wfrun_nodes", "host_wfrun_node_text"] {
            assert!(include_str!("lib.rs").contains(&format!("pty_host::{name},")), "{name} is not in generate_handler!");
        }
        let answer = |name: &str, _: &Value| -> Result<Value, ErrorBody> {
            Ok(match name {
                "wfrun.nodes" => json!({ "run": "wr-1", "roles": {}, "nodes": [], "edges": [] }),
                _ => json!({ "state": "secrets_unread" }),
            })
        };
        let asked = |whole| RunNodeGet { id: "wr-1".into(), node: "s:a".into(), whole };
        let (d, heard) = fake_host("nodes-remote", &[CAP_TASKS, CAP_WFRUN_NODES], answer);
        let remote = LinkCore::over(Arc::new(HostClient::connect(&d).unwrap()), "host-2", Arc::new(Page::default()));
        assert_eq!(remote.wfrun_nodes("wr-1".into()).unwrap().run, "wr-1");
        assert_eq!(heard.lock().unwrap().last().unwrap(), &json!({ "cmd": "wfrun.nodes", "args": { "id": "wr-1" } }));
        assert_eq!(remote.wfrun_node_text(asked(false)).unwrap().state, "secrets_unread");
        assert_eq!(heard.lock().unwrap().last().unwrap(), &json!({ "cmd": "wfrun.node_text", "args": { "id": "wr-1", "node": "s:a" } }));
        remote.wfrun_node_text(asked(true)).unwrap();
        assert_eq!(heard.lock().unwrap().last().unwrap(), &json!({ "cmd": "wfrun.node_text", "args": { "id": "wr-1", "node": "s:a", "whole": true } }));
        let _ = std::fs::remove_dir_all(&d);

        let (d, heard) = fake_host("nodes-old", &[CAP_TASKS], answer);
        let old = linked_to(&d);
        let before = heard.lock().unwrap().len();
        for e in [old.wfrun_nodes("wr-1".into()).unwrap_err(), old.wfrun_node_text(asked(false)).unwrap_err()] {
            assert!(e.code == "host_too_old" && (e.message.contains("chưa vẽ được") || e.message.contains("cannot draw a run yet")), "{}", e.message);
        }
        assert_eq!(heard.lock().unwrap().len(), before, "no frame");
        assert!(!old.is_lost());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V5-8: two runs are compared by the host of the link, a remote one too; a host without the cap gets no frame.
    #[test]
    fn the_comparison_of_two_runs_reaches_a_remote_host_and_sends_nothing_without_the_cap() {
        assert!(include_str!("lib.rs").contains("pty_host::host_wfrun_compare,"), "host_wfrun_compare is not in generate_handler!");
        let answer = |_: &str, _: &Value| -> Result<Value, ErrorBody> {
            let none = json!({ "blocker": 0, "high": 1, "medium": 0, "low": 0 });
            Ok(json!({ "changed": true, "findings": none, "withFindings": none }))
        };
        let (d, heard) = fake_host("compare-remote", &[CAP_TASKS, CAP_WFRUN_COMPARE], answer);
        let remote = LinkCore::over(Arc::new(HostClient::connect(&d).unwrap()), "host-2", Arc::new(Page::default()));
        assert_eq!(remote.wfrun_compare("wr-1".into(), "wr-2".into()).unwrap().with_findings.high, 1);
        assert_eq!(heard.lock().unwrap().last().unwrap(), &json!({ "cmd": "wfrun.compare", "args": { "id": "wr-1", "with": "wr-2" } }));
        let _ = std::fs::remove_dir_all(&d);

        // a host that draws runs and does not compare them
        let (d, heard) = fake_host("compare-old", &[CAP_TASKS, CAP_WFRUN_NODES], answer);
        let old = linked_to(&d);
        let before = heard.lock().unwrap().len();
        let e = old.wfrun_compare("wr-1".into(), "wr-2".into()).unwrap_err();
        assert!(e.code == "host_too_old" && (e.message.contains("chưa đếm được lỗi") || e.message.contains("cannot count findings")), "{}", e.message);
        assert_eq!(heard.lock().unwrap().len(), before, "no frame");
        assert!(!old.is_lost());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V3-6 (AC192, AC193): the record of a run is asked of the host of the link, a remote one too; a host without the cap gets no frame.
    #[test]
    fn the_transcript_forwards_reach_a_remote_host_and_send_nothing_without_the_cap() {
        for name in ["host_transcript_get", "host_transcript_keep"] {
            assert!(include_str!("lib.rs").contains(&format!("pty_host::{name},")), "{name} is not in generate_handler!");
        }
        let answer = |name: &str, _: &Value| -> Result<Value, ErrorBody> {
            Ok(match name {
                "transcript.get" => json!({ "state": "none", "reason": "older", "entries": [] }),
                _ => json!({ "keep": false, "left": 1 }),
            })
        };
        let (d, heard) = fake_host("transcripts-remote", &[CAP_TASKS, CAP_TRANSCRIPTS], answer);
        let remote = LinkCore::over(Arc::new(HostClient::connect(&d).unwrap()), "host-2", Arc::new(Page::default()));
        assert_eq!(remote.transcript_get(TranscriptGet { execution: "ex-1".into(), after: Some(json!(3)) }).unwrap().reason, Some(TranscriptReason::Older));
        assert_eq!(heard.lock().unwrap().last().unwrap(), &json!({ "cmd": "transcript.get", "args": { "execution": "ex-1", "after": 3 } }));
        assert_eq!(remote.transcript_keep(TranscriptKeep { keep: Some(json!(false)) }).unwrap(), TranscriptKeepOk { keep: false, left: Some(1) });
        assert_eq!(heard.lock().unwrap().last().unwrap(), &json!({ "cmd": "transcript.keep", "args": { "keep": false } }));
        remote.transcript_keep(TranscriptKeep::default()).unwrap();
        assert_eq!(heard.lock().unwrap().last().unwrap(), &json!({ "cmd": "transcript.keep", "args": {} }));
        let _ = std::fs::remove_dir_all(&d);

        let (d, heard) = fake_host("transcripts-old", &[CAP_TASKS], answer);
        let old = linked_to(&d);
        let before = heard.lock().unwrap().len();
        let e = old.transcript_get(TranscriptGet { execution: "ex-1".into(), after: None }).unwrap_err();
        assert!(e.code == "host_too_old" && (e.message.contains("bản ghi của lần chạy") || e.message.contains("no record of runs")), "{}", e.message);
        assert_eq!(old.transcript_keep(TranscriptKeep::default()).unwrap_err().code, "host_too_old");
        assert_eq!(heard.lock().unwrap().len(), before, "no frame");
        assert!(!old.is_lost());
        let _ = std::fs::remove_dir_all(&d);
    }

    // ---- output grouped on its way to the page (IKE-415, docs/terminal-output-spec.md 3 and 4): the time is given, no test waits for a clock

    fn piece(session: &str, seq: u64, text: &str) -> Event {
        Event::Output { session: session.into(), seq, end: seq + text.len() as u64, text: text.into() }
    }

    /// (session, seq, end, text) of the output events; anything else reads as its own name.
    fn outputs(events: Vec<Event>) -> Vec<(String, u64, u64, String)> {
        events
            .into_iter()
            .map(|e| match e {
                Event::Output { session, seq, end, text } => (session, seq, end, text),
                Event::Exit { session, .. } => (session, 0, 0, "exit".into()),
                Event::State { session, .. } => (session, 0, 0, "state".into()),
                _ => (String::new(), 0, 0, "other".into()),
            })
            .collect()
    }

    fn out(session: &str, seq: u64, text: &str) -> (String, u64, u64, String) {
        (session.into(), seq, seq + text.len() as u64, text.into())
    }

    #[test]
    fn a_flood_in_one_instant_leaves_as_few_events_with_the_same_text_in_order() {
        let (mut g, t) = (Grouper::default(), Instant::now());
        let mut sent = Vec::new();
        let mut all = String::new();
        for i in 0..2000u64 {
            let text = format!("{i:0>10240}");
            all.push_str(&text);
            sent.extend(g.take(piece("a", i * 10240, &text), t));
        }
        sent.extend(g.due(t + GROUP_FOR));
        assert!(sent.len() <= 90, "{}", sent.len());
        let sent = outputs(sent);
        assert!(sent.iter().all(|e| e.3.len() <= GROUP_MAX));
        let mut at = 0;
        for (_, seq, end, text) in &sent {
            assert_eq!((*seq, *end), (at, at + text.len() as u64), "from the first piece in it to the last");
            at = *end;
        }
        assert_eq!(sent.into_iter().map(|e| e.3).collect::<String>(), all);
    }

    #[test]
    fn a_piece_after_a_quiet_moment_leaves_at_once_and_a_held_one_after_8_ms_from_the_first() {
        let (mut g, t) = (Grouper::default(), Instant::now());
        let ms = |n| t + Duration::from_millis(n);
        assert_eq!(g.wait(t), Duration::from_millis(500));
        assert_eq!(outputs(g.take(piece("a", 0, "a"), t)), [out("a", 0, "a")]);
        assert_eq!(outputs(g.take(piece("a", 1, "b"), ms(1))), []);
        assert_eq!(g.wait(ms(3)), Duration::from_millis(6));
        // more pieces do not move the time
        assert_eq!(outputs(g.take(piece("a", 2, "c"), ms(7))), []);
        assert_eq!(outputs(g.due(ms(8))), []);
        assert_eq!(outputs(g.due(ms(9))), [out("a", 1, "bc")]);
        assert_eq!(g.wait(ms(9)), Duration::from_millis(500));
        // 7 ms after that event is not quiet yet, 8 ms after the next one is
        assert_eq!(outputs(g.take(piece("a", 3, "d"), ms(16))), []);
        assert_eq!(outputs(g.due(ms(24))), [out("a", 3, "d")]);
        assert_eq!(outputs(g.take(piece("a", 4, "e"), ms(32))), [out("a", 4, "e")]);
    }

    #[test]
    fn a_piece_longer_than_the_limit_goes_whole() {
        let (mut g, t) = (Grouper::default(), Instant::now());
        let long = "x".repeat(GROUP_MAX + 1);
        assert_eq!(outputs(g.take(piece("a", 0, "a"), t)), [out("a", 0, "a")]);
        assert_eq!(outputs(g.take(piece("a", 1, "b"), t)), []);
        assert_eq!(outputs(g.take(piece("a", 2, &long), t)), [out("a", 1, "b")], "what is held leaves first");
        assert_eq!(outputs(g.due(t + GROUP_FOR)), [out("a", 2, &long)]);
    }

    #[test]
    fn held_text_leaves_before_every_other_event_and_one_session_does_not_delay_another() {
        let (mut g, t) = (Grouper::default(), Instant::now());
        g.take(piece("a", 0, "a"), t);
        g.take(piece("a", 1, "held"), t);
        assert_eq!(outputs(g.take(piece("b", 0, "other"), t)), [out("b", 0, "other")], "its own quiet moment");
        let state = Event::State { session: "b".into(), desired: Desired::Running, observed: Observed::Running };
        assert_eq!(outputs(g.take(state, t)), [out("a", 1, "held"), ("b".into(), 0, 0, "state".into())]);
        g.take(piece("a", 5, "more"), t);
        let exit = Event::Exit { session: "a".into(), code: Some(0), signal: None };
        assert_eq!(outputs(g.take(exit, t)), [out("a", 5, "more"), ("a".into(), 0, 0, "exit".into())]);
        assert!(!g.0.contains_key("a"), "an exit drops the record");
        g.take(piece("b", 5, "last"), t);
        assert_eq!(outputs(g.flush(t)), [out("b", 5, "last")], "as at a lost connection");
        // a tab that was closed sends no exit: its record goes once it has been quiet
        assert!(g.due(t + GROUP_FOR).is_empty() && g.0.is_empty());
    }

    /// IKE-419: a mark and a skip reach the page after the text held before them, and a remote host's are dropped.
    #[test]
    fn a_mark_and_a_skip_reach_the_page_after_the_held_text_and_a_remote_hosts_are_dropped() {
        let (mut g, t) = (Grouper::default(), Instant::now());
        g.take(piece("a", 0, "a"), t);
        g.take(piece("a", 1, "held"), t);
        let mark = Event::Mark { session: "a".into(), n: 7 };
        let skipped = Event::Skipped { session: "a".into(), seq: 5, end: 900, bytes: 895, state: "\x1b[?2004h".into() };
        assert_eq!(outputs(g.take(mark.clone(), t)), [out("a", 1, "held"), (String::new(), 0, 0, "other".into())]);

        let (d, heard) = fake_host("marks", &[], |_, _| Ok(json!({ "fromSeq": 0, "truncated": false, "nextSeq": 0 })));
        let page = Arc::new(Page::default());
        let core = LinkCore::start(HostClient::connect(&d).unwrap(), page.clone(), true);
        core.attach("a", 0).unwrap();
        assert_eq!(heard.lock().unwrap().last().unwrap()["args"]["window"], true, "a page with a terminal confirms");
        core.handle(mark.clone());
        core.handle(skipped.clone());
        assert_eq!(*page.0.lock().unwrap(), [("pty-mark:a".to_string(), json!(7)), ("pty-skipped:a".to_string(), json!({ "bytes": 895, "state": "\x1b[?2004h" }))]);
        assert_eq!(core.seq.lock().unwrap().get("a"), Some(&900), "the next attach resumes after what was skipped");

        // a fake host takes one connection
        let (far, _) = fake_host("marks-far", &[], |_, _| Ok(json!({})));
        let page = Arc::new(Page::default());
        let remote = LinkCore::over(Arc::new(HostClient::connect(&far).unwrap()), "host-2", page.clone());
        remote.handle(mark);
        remote.handle(skipped);
        assert!(page.0.lock().unwrap().is_empty() && remote.seq.lock().unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&far);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC4: what is held when the connection ends reaches the page before it hears that the host is gone.
    #[test]
    fn held_text_leaves_before_a_lost_host_is_told() {
        use interprocess::local_socket::traits::{Listener as _, Stream as _};
        let d = dir("grouped-lost");
        let listener = crate::host::transport::listen(&d).unwrap();
        crate::host_proto::auth::write_host_info(&d, &crate::host_proto::auth::HostInfo { proto: PROTO, pid: 4242, token: "t".repeat(32), started_at: "x".into(), version: "0.0.30".into(), host_uid: None }).unwrap();
        // a host that answers, and at a `kill` sends two pieces at once and hangs up
        std::thread::spawn(move || {
            let until = Instant::now() + Duration::from_secs(30);
            let stream = loop {
                match listener.accept() {
                    Ok(s) => break s,
                    Err(_) if Instant::now() < until => std::thread::sleep(Duration::from_millis(10)),
                    Err(_) => return,
                }
            };
            let _ = stream.set_nonblocking(false);
            while let Ok(Some(Frame::Req(Request { id, cmd }))) = read_frame(&mut &stream) {
                let last = matches!(cmd, Command::Kill(_));
                if last {
                    let _ = write_frame(&mut &stream, &Frame::Evt(piece("s", 0, "a")));
                    let _ = write_frame(&mut &stream, &Frame::Evt(piece("s", 1, "b")));
                }
                let data = json!({ "proto": PROTO, "hostVersion": "0.0.30", "pid": 4242, "sessions": [], "caps": [], "runtimes": [], "nonce": "n", "accepted": true });
                let _ = write_frame(&mut &stream, &Frame::Res(Response { id, ok: true, data: Some(data), error: None }));
                if last {
                    return;
                }
            }
        });
        let page = Arc::new(Page::default());
        let core = LinkCore::start(HostClient::connect(&d).unwrap(), page.clone(), false);
        core.kill("other");
        let until = Instant::now() + Duration::from_secs(30);
        while !page.has("host-lost") {
            assert!(Instant::now() < until, "not told");
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(page.text("s"), "ab");
        let events = page.0.lock().unwrap();
        let lost = events.iter().position(|(e, _)| e == "host-lost").unwrap();
        assert!(events.iter().skip(lost).all(|(e, _)| e != "pty-data:s"), "nothing after it");
        assert_eq!(events[lost].1["sessions"], json!(["s"]));
        drop(events);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC4 and AC5 on a real link: the text of a program that prints a lot and ends is all on the page before its exit; a remote link's output is
    /// still dropped and leaves no record.
    #[test]
    fn the_output_of_a_program_reaches_the_page_whole_and_before_its_exit() {
        let (d, rt, core, page) = linked("grouped");
        let script: &[&str] = if cfg!(windows) { &["powershell", "-NoProfile", "-Command", "0..2999 | % { \"line $_\" }"] } else { &["sh", "-c", "i=0; while [ $i -lt 3000 ]; do echo \"line $i\"; i=$((i+1)); done"] };
        core.spawn("flood", 80, 24, &launch(script)).unwrap();
        let until = Instant::now() + Duration::from_secs(60);
        while !page.has("pty-exit:flood") {
            assert!(Instant::now() < until, "no exit");
            std::thread::sleep(Duration::from_millis(20));
        }
        let text = page.text("flood");
        assert!(text.contains("line 2999"), "{}", &text[text.len().saturating_sub(200)..]);
        // ConPTY repaints in its own words, and a Unix terminal may write a carriage return twice
        if !cfg!(windows) {
            assert_eq!(text.replace('\r', ""), (0..3000).map(|i| format!("line {i}\n")).collect::<String>());
        }
        {
            let events = page.0.lock().unwrap();
            let exit = events.iter().position(|(e, _)| e == "pty-exit:flood").unwrap();
            assert!(events.iter().skip(exit).all(|(e, _)| e != "pty-data:flood"), "nothing after the exit");
        }

        let far = Arc::new(Page::default());
        let remote = LinkCore::over(Arc::new(HostClient::connect(&d).unwrap()), "host-2", far.clone());
        remote.handle(piece("flood", 0, "far"));
        assert!(far.0.lock().unwrap().is_empty() && remote.seq.lock().unwrap().is_empty());
        rt.stop();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V4-1 (AC10): a host without the cap `checks` is sent no frame; one with it gets each command as it was given, a remote one too.
    #[test]
    fn the_check_forwards_reach_a_host_with_the_cap_and_send_nothing_to_an_older_one() {
        for name in ["host_check_list", "host_check_save", "host_check_run", "host_check_stop", "host_check_results"] {
            assert!(include_str!("lib.rs").contains(&format!("pty_host::{name},")), "{name} is not in generate_handler!");
        }
        let answer = |name: &str, _: &Value| -> Result<Value, ErrorBody> {
            Ok(match name {
                "check.list" => json!({ "canFence": true, "repo": null, "lists": [] }),
                _ => json!({ "list": null }),
            })
        };
        let removal = CheckSave { repo: "/r".into(), checks: vec![], prepare: None, can_fence: true };
        let (d, heard) = fake_host("checks-remote", &[CAP_TASKS, CAP_CHECKS], answer);
        let remote = LinkCore::over(Arc::new(HostClient::connect(&d).unwrap()), "host-2", Arc::new(Page::default()));
        assert!(remote.check_list(CheckListArgs { repo: Some("/r".into()) }).unwrap().list.can_fence);
        assert!(remote.check_save(removal.clone()).unwrap().list.is_none());
        let sent: Vec<Value> = heard.lock().unwrap().iter().filter(|f| f["cmd"].as_str().is_some_and(|c| c.starts_with("check."))).cloned().collect();
        assert_eq!(sent, [json!({ "cmd": "check.list", "args": { "repo": "/r" } }), json!({ "cmd": "check.save", "args": { "repo": "/r", "checks": [], "prepare": null, "canFence": true } })]);
        let _ = std::fs::remove_dir_all(&d);

        let (d, heard) = fake_host("checks-old", &[CAP_TASKS], answer);
        let old = linked_to(&d);
        let before = heard.lock().unwrap().len();
        let e = old.check_list(CheckListArgs::default()).unwrap_err();
        assert!(e.code == "host_too_old" && (e.message.starts_with("Host này chưa chạy được kiểm tra.") || e.message.starts_with("This host cannot run checks yet.")), "{}", e.message);
        assert_eq!(old.check_save(removal).unwrap_err().code, "host_too_old");
        assert_eq!(heard.lock().unwrap().len(), before, "no frame");
        assert!(!old.is_lost());
        let _ = std::fs::remove_dir_all(&d);

        // V4-2: running them asks for its own cap, and the card is told whether the asked host has it
        let results = json!({ "repo": "/r", "list": null, "checks": [], "prepare": null });
        let runs = move |cmd: &str, _: &Value| {
            Ok(match cmd {
                "check.run" => json!({ "runs": [] }),
                "check.results" => results.clone(),
                "check.list" => json!({ "canFence": true, "repo": null, "lists": [] }),
                _ => json!({}),
            })
        };
        let run = || CheckRunArgs { folder: "/r".into(), names: Some(vec![String::new()]), item: None, execution: None };
        let stop = || IdRef { id: "ck-1".into() };
        let read = || CheckResultsArgs { folder: "/r".into() };
        let (d, heard) = fake_host("checks-lists-only", &[CAP_TASKS, CAP_CHECKS], runs.clone());
        let lists_only = linked_to(&d);
        let before = heard.lock().unwrap().len();
        let codes = [lists_only.check_run(run()).unwrap_err().code, lists_only.check_stop(stop()).unwrap_err().code, lists_only.check_results(read()).unwrap_err().code];
        assert_eq!(codes, ["host_too_old"; 3]);
        assert_eq!(heard.lock().unwrap().len(), before, "no frame");
        assert_eq!(serde_json::to_value(lists_only.check_list(CheckListArgs::default()).unwrap()).unwrap(), json!({ "canFence": true, "repo": null, "lists": [], "canRun": false, "os": null }));
        let ports = CheckSave { repo: "/r".into(), checks: vec![CheckDef { name: "e2e".into(), command: "npm test".into(), minutes: 5, required: true, local_ports: vec![4173] }], prepare: None, can_fence: true };
        let before = heard.lock().unwrap().len();
        assert_eq!(lists_only.check_save(ports).unwrap_err().code, "host_too_old");
        assert_eq!(heard.lock().unwrap().len(), before, "a list with ports is not sent to it");
        assert!(!lists_only.is_lost());
        // the push of this machine's host, as the page is written against it; it names that host, as `task-event` does, and the page
        // takes that and no name alike
        let page = Arc::new(Page::default());
        let (d2, _) = fake_host("checks-local", &[CAP_TASKS], |_, _| Ok(json!({})));
        let local = LinkCore::start(HostClient::connect(&d2).unwrap(), page.clone(), false);
        let shapes: Value = serde_json::from_str(include_str!("../../src/lib/check_fixtures.json")).unwrap();
        local.handle(serde_json::from_value(shapes["event"].clone()).unwrap());
        let (name, payload) = page.0.lock().unwrap().last().cloned().unwrap();
        assert_eq!(payload["hostId"], LOCAL);
        assert_eq!(json!({ "name": name, "payload": { "hostId": null, "folder": payload["folder"] } }), shapes["pageEvent"]);
        let _ = std::fs::remove_dir_all(&d2);
        let _ = std::fs::remove_dir_all(&d);

        let (d, heard) = fake_host("checks-runs", &[CAP_TASKS, CAP_CHECKS, CAP_CHECKS_RUN], runs);
        let page = Arc::new(Page::default());
        let remote = LinkCore::over(Arc::new(HostClient::connect(&d).unwrap()), "host-2", page.clone());
        assert!(remote.check_list(CheckListArgs::default()).unwrap().can_run);
        assert!(remote.check_run(run()).unwrap().runs.is_empty());
        remote.check_stop(stop()).unwrap();
        assert_eq!(remote.check_results(read()).unwrap().repo.as_deref(), Some("/r"));
        let sent: Vec<Value> = heard.lock().unwrap().iter().filter(|f| f["cmd"].as_str().is_some_and(|c| c.starts_with("check.") && c != "check.list")).cloned().collect();
        assert_eq!(sent, [json!({ "cmd": "check.run", "args": { "folder": "/r", "names": [""] } }), json!({ "cmd": "check.stop", "args": { "id": "ck-1" } }), json!({ "cmd": "check.results", "args": { "folder": "/r" } })]);
        // the folder of a push reaches the page as the host sent it
        remote.handle(Event::Checks { folder: "/private/tmp/A/".into() });
        assert_eq!(page.0.lock().unwrap().as_slice(), [("checks-changed".to_string(), json!({ "hostId": "host-2", "folder": "/private/tmp/A/" }))]);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V5-6 (16.4; AC29, AC38): what the Desktop asks of a host with graphs, and of one without.
    #[test]
    fn a_graph_is_listed_read_and_put_only_on_a_host_that_has_the_cap() {
        let flow = json!({ "id": "wf-1", "name": "F", "description": "", "stages": [] });
        let graph = json!({ "id": "wf-g", "name": "G", "description": "", "stages": [{ "id": "s", "name": "S", "arrangement": "sequence", "mode": "auto", "steps": [], "condition": { "fact": "stage", "stage": "r", "is": "ran" } }] });
        let row = |id: &str| json!({ "id": id, "name": id, "description": "", "stages": 1, "steps": 1, "builtin": false });
        let answer = |graphs: Result<Value, ErrorCode>| {
            let (flow, graph) = (flow.clone(), graph.clone());
            move |cmd: &str, args: &Value| {
                let no = |code: ErrorCode, message: &str| Err(ErrorBody { code, message: message.into(), host_proto: None });
                Ok(match cmd {
                    "role.list" => json!({ "roles": [] }),
                    "workflow.list" => json!({ "workflows": [row("wf-1")] }),
                    "graph.list" => match &graphs {
                        Ok(rows) => json!({ "workflows": rows }),
                        Err(code) => return no(*code, "no graphs"),
                    },
                    "workflow.get" if args["id"] == "wf-1" => json!({ "workflow": flow }),
                    "graph.get" if args["id"] == "wf-g" => json!({ "workflow": graph }),
                    "graph.get" if args["id"] == "wf-later" => json!({ "workflow": { "id": "wf-later", "somethingNewer": 1 } }),
                    "graph.get" if args["id"] == "wf-torn" => return no(ErrorCode::Internal, "a row that cannot be read"),
                    "workflow.get" | "graph.get" => return no(ErrorCode::NotFound, "no workflow"),
                    "workflow.put" => json!({ "workflow": flow, "added": [], "kept": [] }),
                    _ => json!({ "roles": 0, "workflows": 1 }),
                })
            }
        };
        // a later host's entry, and one with nothing to name it, between two this build reads
        let rows = json!([row("wf-g"), { "id": "wf-later", "name": "Later", "extension": "acme.x", "stages": { "of": "another kind" } }, { "name": "no id" }, row("wf-h"), row("wf-torn")]);
        let put = |w: &Value| serde_json::from_value::<WorkflowPut>(json!({ "workflow": w, "roles": [], "seen": null })).unwrap();
        let import = || serde_json::from_value::<FrameworkImport>(json!({ "roles": [], "workflows": [flow, graph] })).unwrap();
        let sent = |heard: &Mutex<Vec<Value>>, cmd: &str| heard.lock().unwrap().iter().filter(|f| f["cmd"] == cmd).map(|f| f["args"].clone()).collect::<Vec<_>>();
        let ids = |core: &LinkCore| core.workflow_list().unwrap().into_iter().map(|w| w.id).collect::<Vec<_>>();
        let caps = [CAP_TASKS, CAP_WORKFLOWS, CAP_WORKFLOW_PUT, CAP_GRAPHS];

        let (d, heard) = fake_host("graphs-new", &caps, answer(Ok(rows.clone())));
        let new = linked_to(&d);
        assert_eq!(ids(&new), ["wf-1", "wf-g", "wf-later", "wf-h", "wf-torn"]);
        let later = new.workflow_list().unwrap().remove(2);
        assert_eq!((later.name.as_str(), later.stages, later.steps, later.extension.as_deref()), ("Later", 0, 0, Some("acme.x")));
        assert_eq!(new.workflow_get("wf-1").unwrap().name, "F");
        assert!(sent(&heard, "graph.get").is_empty(), "a stage chain is asked for once");
        assert!(new.workflow_get("wf-g").unwrap().stages[0].condition.is_some());
        assert_eq!(new.workflow_get("wf-none").unwrap_err(), "no workflow");
        // a row the host lists and cannot read: its sentence, never "there is none"
        assert_eq!(new.workflow_get("wf-torn").unwrap_err(), "a row that cannot be read");
        let torn = new.workflow_look("wf-torn").unwrap_err();
        assert_eq!((torn.code.as_str(), torn.message.as_str()), ("internal", "a row that cannot be read"));
        let look = |core: &LinkCore, id: &str| {
            let got = serde_json::to_value(core.workflow_look(id).unwrap()).unwrap();
            (got["state"].as_str().unwrap().to_string(), got.get("graph").cloned(), got.get("conditions").cloned())
        };
        let said = |state: &str, graph: bool, conditions: bool| (state.to_string(), graph.then_some(json!(true)), conditions.then_some(json!(true)));
        assert_eq!(look(&new, "wf-1"), said("there", false, true));
        assert_eq!(look(&new, "wf-g"), said("there", true, true));
        assert_eq!(look(&new, "wf-later"), said("unreadable", true, true));
        assert_eq!(look(&new, "wf-none"), said("absent", false, true));
        new.workflow_put(put(&graph)).unwrap();
        assert_eq!(sent(&heard, "workflow.put")[0]["workflow"]["stages"][0]["condition"]["fact"], "stage");
        new.framework_import(import()).unwrap();
        assert_eq!(sent(&heard, "framework.import")[0]["workflows"].as_array().unwrap().len(), 1, "a stage chain takes no condition");
        // a retry policy: refused before a frame on a host with no `retries`, left out of the Framework, and there on one that lists it
        let mut tried = graph.clone();
        tried["stages"][0]["steps"] = json!([{ "id": "a", "role": "dev", "task": "do", "retry": { "extra": 1, "wait": 0 } }]);
        assert_eq!(new.workflow_put(put(&tried)).unwrap_err().code, "host_too_old");
        assert_eq!(sent(&heard, "workflow.put").len(), 1, "no frame for it");
        let mut chain = flow.clone();
        chain["stages"] = tried["stages"].clone();
        chain["stages"][0].as_object_mut().unwrap().remove("condition");
        chain["id"] = json!("wf-tried");
        let took = new.framework_import(serde_json::from_value(json!({ "roles": [], "workflows": [flow, chain] })).unwrap()).unwrap();
        assert_eq!(took.left, ["wf-tried"]);
        assert_eq!(sent(&heard, "framework.import")[1]["workflows"].as_array().unwrap().len(), 1, "a stage chain takes no retry");
        let all = [CAP_TASKS, CAP_WORKFLOWS, CAP_WORKFLOW_PUT, CAP_GRAPHS, CAP_RETRIES];
        let (d, heard_all) = fake_host("retries-new", &all, answer(Ok(rows.clone())));
        let offered = linked_to(&d);
        offered.workflow_put(put(&tried)).unwrap();
        assert_eq!(sent(&heard_all, "workflow.put")[0]["workflow"]["stages"][0]["steps"][0]["retry"]["extra"], 1);
        assert_eq!(serde_json::to_value(offered.workflow_look("wf-none").unwrap()).unwrap()["retries"], true);
        assert_eq!(serde_json::to_value(new.workflow_look("wf-none").unwrap()).unwrap().get("retries"), None);

        let (d, heard) = fake_host("graphs-old", &caps[..3], answer(Ok(rows)));
        let old = linked_to(&d);
        assert_eq!(ids(&old), ["wf-1"]);
        assert_eq!(old.workflow_get("wf-g").unwrap_err(), "no workflow");
        assert_eq!(look(&old, "wf-g"), said("absent", false, false));
        assert_eq!(old.workflow_put(put(&graph)).unwrap_err().code, "host_too_old");
        assert!(sent(&heard, "workflow.put").is_empty() && sent(&heard, "graph.list").is_empty() && sent(&heard, "graph.get").is_empty());
        old.workflow_put(put(&flow)).unwrap();

        // a caller the host does not tell its graphs has the stage chains; any other refusal is said
        let (d, _) = fake_host("graphs-forbidden", &caps, answer(Err(ErrorCode::Forbidden)));
        assert_eq!(ids(&linked_to(&d)), ["wf-1"]);
        let (d, _) = fake_host("graphs-broken", &caps, answer(Err(ErrorCode::Internal)));
        assert_eq!(linked_to(&d).workflow_list().unwrap_err(), "no graphs");
    }

    /// V4-5 and V4-6: the forwards of "Lưu lên host" and of the question before "Xong".
    #[test]
    fn the_workflow_copy_and_the_close_question_reach_only_a_host_that_has_them() {
        let flow = json!({ "id": "wf-1", "name": "F", "description": "", "stages": [] });
        let checked = json!({ "id": "wf-2", "name": "G", "stages": [{ "id": "s", "name": "S", "arrangement": "sequence", "mode": "auto", "steps": [], "checks": ["test"] }] });
        let answer = {
            let flow = flow.clone();
            move |cmd: &str, args: &Value| {
                Ok(match cmd {
                    "role.list" => json!({ "roles": [{ "id": "dev", "name": "Dev" }] }),
                    "workflow.list" => json!({ "workflows": [
                        { "id": "wf-1", "name": "F", "description": "", "stages": 0, "steps": 0, "builtin": false, "extension": "acme.x" },
                        { "id": "wf-new", "name": "N", "description": "", "stages": 0, "steps": 0, "builtin": false },
                    ] }),
                    "workflow.get" if args["id"] == "wf-1" => json!({ "workflow": flow }),
                    "workflow.get" => json!({ "workflow": { "id": "wf-new", "somethingNewer": 1 } }),
                    "workflow.put" => json!({ "workflow": flow, "added": ["qa"], "kept": [] }),
                    "framework.import" => json!({ "roles": 0, "workflows": 1 }),
                    "check.unmet" => json!({ "unmet": [{ "name": "test", "state": "never" }] }),
                    "check.get" => json!({ "run": null }),
                    _ => json!({}),
                })
            }
        };
        let put = || serde_json::from_value::<WorkflowPut>(json!({ "workflow": flow, "roles": [], "seen": null })).unwrap();
        let unmet = || CheckUnmetArgs { item: "wi-1".into() };
        let import = || serde_json::from_value::<FrameworkImport>(json!({ "roles": [], "workflows": [flow, checked] })).unwrap();
        let sent = |heard: &Mutex<Vec<Value>>, cmd: &str| heard.lock().unwrap().iter().filter(|f| f["cmd"] == cmd).map(|f| f["args"].clone()).collect::<Vec<_>>();

        let (d, heard) = fake_host("put-old", &[CAP_TASKS, CAP_WORKFLOWS, CAP_WORK_ITEMS], answer.clone());
        let old = linked_to(&d);
        assert_eq!([old.workflow_look("wf-1").unwrap_err().code, old.workflow_put(put()).unwrap_err().code, old.check_get(IdRef { id: "ck".into() }).unwrap_err().code], ["host_too_old"; 3]);
        assert!(old.check_unmet(unmet()).unwrap().unmet.is_empty(), "it never refuses a close");
        old.framework_import(import()).unwrap();
        assert_eq!(sent(&heard, "framework.import")[0]["workflows"].as_array().unwrap().len(), 1, "the one with checks stays here");
        for cmd in ["role.list", "workflow.put", "check.unmet", "check.get"] {
            assert!(sent(&heard, cmd).is_empty(), "{cmd}");
        }
        // the close goes to an older host without the field, which its type refuses
        let over = || ItemClose { id: "wi-1".into(), shown_status: ItemStatus::Review, shown_rev: 4, unmet: Some(vec![CheckUnmet { name: "test".into(), state: "never".into() }]) };
        let _ = old.item_close(over());
        assert_eq!(sent(&heard, "item.close")[0].get("unmet"), None);

        let (d, heard) = fake_host("put-new", &[CAP_TASKS, CAP_WORKFLOWS, CAP_WORK_ITEMS, CAP_WORKFLOW_PUT, CAP_ITEM_CLOSE_UNMET, CAP_CHECKS_RUN], answer);
        let new = linked_to(&d);
        let look = |id: &str| serde_json::to_value(new.workflow_look(id).unwrap()).unwrap();
        let roles = json!([{ "id": "dev", "name": "Dev", "summary": "", "instruction": "" }]);
        let found = look("wf-1");
        assert_eq!((found["state"].as_str(), found["extension"].as_str(), found["workflow"]["id"].as_str()), (Some("there"), Some("acme.x"), Some("wf-1")));
        assert_eq!(found["roles"][0]["id"], roles[0]["id"]);
        assert_eq!((look("wf-none")["state"].as_str(), look("wf-none")["roles"][0]["id"].as_str()), (Some("absent"), Some("dev")), "every role of the host");
        assert_eq!(look("wf-new"), json!({ "state": "unreadable", "roles": [], "stageChecks": false }));
        assert_eq!(found["stageChecks"], false, "checked workflows go to a host with workflow.checks only");
        assert_eq!(new.workflow_put(put()).unwrap().added, ["qa"]);
        assert_eq!(new.check_unmet(unmet()).unwrap().unmet.len(), 1);
        let _ = new.item_close(over());
        assert_eq!(sent(&heard, "item.close")[0]["unmet"], json!([{ "name": "test", "state": "never" }]));
        assert_eq!(new.check_get(IdRef { id: "ck".into() }).unwrap().run, None);
        new.framework_import(import()).unwrap();
        assert_eq!(sent(&heard, "framework.import")[0]["workflows"].as_array().unwrap().len(), 1, "checked workflows go to a host with workflow.checks only");
        let (d, heard) = fake_host("put-checks", &[CAP_TASKS, CAP_WORKFLOWS, CAP_WORKFLOW_PUT, CAP_WORKFLOW_CHECKS], |_, _| Ok(json!({ "roles": 0, "workflows": 2 })));
        let takes = linked_to(&d);
        assert!(takes.workflow_look("wf-1").unwrap().stage_checks, "said whatever the copy is");
        takes.framework_import(import()).unwrap();
        assert_eq!(sent(&heard, "framework.import")[0]["workflows"].as_array().unwrap().len(), 2);
        for name in ["host_check_get", "host_check_unmet", "host_workflow_look", "host_workflow_put"] {
            assert!(include_str!("lib.rs").contains(&format!("pty_host::{name},")), "{name} is not in generate_handler!");
        }
    }

    /// V3-4 (AC128): each forward of the limit sends one frame with what it was given, to a remote host as to this machine's.
    #[test]
    fn the_limit_forwards_reach_the_host_of_the_link_a_remote_one_too() {
        for name in ["host_place_list", "host_place_limit", "host_place_cancel"] {
            assert!(include_str!("lib.rs").contains(&format!("pty_host::{name},")), "{name} is not in generate_handler!");
        }
        // Tauri reads a missing `Option` argument as `null`, which here clears the limit: the argument is a `Value`, which it refuses when missing
        let signature = ["pub fn host_place_limit(link: State<HostLink>, host_id: Option<String>, ", "limit: Value)"].concat();
        assert!(include_str!("pty_host.rs").contains(&signature));
        let answer = |name: &str, _: &Value| -> Result<Value, ErrorBody> {
            Ok(match name {
                "place.list" => json!({ "limit": 2, "going": 1, "waiting": [], "removed": [] }),
                _ => json!({}),
            })
        };
        let (d, heard) = fake_host("places-remote", &[CAP_TASKS, CAP_PLACES], answer);
        let remote = LinkCore::over(Arc::new(HostClient::connect(&d).unwrap()), "host-2", Arc::new(Page::default()));
        assert_eq!(remote.place_list().unwrap(), PlacesOk { limit: Some(2), going: 1, ..Default::default() });
        remote.place_limit(Some(3)).unwrap();
        assert_eq!(heard.lock().unwrap().last().unwrap(), &json!({ "cmd": "place.limit", "args": { "limit": 3 } }));
        remote.place_limit(None).unwrap();
        assert_eq!(heard.lock().unwrap().last().unwrap(), &json!({ "cmd": "place.limit", "args": { "limit": null } }));
        remote.place_cancel("rq-1").unwrap();
        assert_eq!(heard.lock().unwrap().last().unwrap(), &json!({ "cmd": "place.cancel", "args": { "id": "rq-1" } }));
        let _ = std::fs::remove_dir_all(&d);

        let (d, _) = fake_host("places-old", &[CAP_TASKS], answer);
        let old = linked_to(&d);
        assert_eq!(old.place_cancel("rq-1").unwrap_err().code, "host_too_old");
        let e = old.place_list().unwrap_err();
        assert!(e.code == "host_too_old" && (e.message.contains("giới hạn lần chạy") || e.message.contains("no limit on runs")), "{}", e.message);
        assert!(!old.is_lost());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V3-4 (AC128): `canWait` goes only to a host with the cap; the answer reaches the page as the bare run, as before, or as what waits.
    #[test]
    fn a_run_that_can_wait_says_so_only_to_a_host_with_the_limit_and_answers_the_run_or_what_waits() {
        let run = Execution { id: "ex-1".into(), task_id: "tk-1".into(), attempt: 1, session: "run:ex-1".into(), desired: ExecutionDesired::Running, observed: ExecutionObserved::Starting, claude_session: None, started_at: "a".into(), ended_at: None, exit_code: None, runtime: "fake".into(), mode: RunMode::Headless, runtime_session: None, cost_usd: None, turns: None, result: None, denied: vec![], outcome: None, failure: None, limit_kind: None, limit_resets_at: None, run_phase: None, decided_by: None, fenced: None, env_dropped: None, agent_id: None, agent_version: None };
        let bare = serde_json::to_value(&run).unwrap();
        let answer = move |_: &str, args: &Value| -> Result<Value, ErrorBody> {
            Ok(if args["canWait"] == json!(true) { json!({ "waiting": { "task": "tk-1", "request": "rq-1", "askedAt": "a" } }) } else { json!({ "execution": bare }) })
        };
        let ask = ExecutionStart { task: "tk-1".into(), runtime: Some("fake".into()), can_wait: true, ..Default::default() };
        let mut bare_answer = serde_json::to_value(&run).unwrap();
        for (name, caps, waits) in [("wait-new", vec![CAP_TASKS, CAP_RUNTIME, CAP_PLACES], true), ("wait-old", vec![CAP_TASKS, CAP_RUNTIME], false)] {
            let (d, heard) = fake_host(name, &caps, answer.clone());
            let mut core = LinkCore::over(Arc::new(HostClient::connect(&d).unwrap()), "host-2", Arc::new(Page::default()));
            Arc::get_mut(&mut core).unwrap().runtimes = vec!["fake".into()];
            let got = serde_json::to_value(core.execution_run_or_wait(ask.clone()).unwrap()).unwrap();
            let want = if waits { json!({ "waiting": { "task": "tk-1", "request": "rq-1", "askedAt": "a" } }) } else { bare_answer.take() };
            assert_eq!(got, want, "{name}");
            assert_eq!(heard.lock().unwrap().last().unwrap()["args"]["canWait"] == json!(true), waits, "{name}");
            let _ = std::fs::remove_dir_all(&d);
        }
    }

    /// V2-2 (AC67, AC64): the three agent definition forwards. Against a host that lists `agent_defs` each sends one frame under its wire name
    /// with its arguments untouched, and the `unreadable` list of the answer reaches the page; against a host without the cap each answers
    /// `host_too_old` in the app's words with no frame sent; a remote host is `not_local`, with no frame either.
    #[test]
    fn the_agent_def_forwards_need_the_cap_and_carry_the_unreadable_list() {
        let def = |state: AgentState| AgentDef { role: "dev".into(), version: 3, state, limits: AgentLimits::default(), notes: AgentNotes::default(), limits_hash: "h".repeat(64), decided_by: None, decider_id: None, decided_at: None, created_at: "a".into(), updated_at: "b".into() };
        let answer = move |name: &str, _a: &Value| -> Result<Value, ErrorBody> {
            Ok(match name {
                "agent_def.list" => json!({ "agents": [serde_json::to_value(def(AgentState::Paused)).unwrap()], "fields": [], "unreadable": [{ "role": "qa", "version": 2 }] }),
                "agent_def.save" | "agent_def.move" => json!({ "agent": serde_json::to_value(def(AgentState::Available)).unwrap(), "fields": [] }),
                _ => json!({}),
            })
        };
        let save = AgentDefSave { role: "dev".into(), version: 0, limits: AgentLimits { runtime: "claude".into(), ..Default::default() }, notes: AgentNotes::default() };
        let mv = AgentDefMove { role: "dev".into(), version: 3, to: AgentState::Available };
        let (d, heard) = fake_host("v22-new", &[CAP_TASKS, CAP_AGENT_DEFS], answer);
        let core = linked_to(&d);
        let base = heard.lock().unwrap().len();
        let mut n = 0;
        let mut sent = |name: &str, args: Value| {
            n += 1;
            let h = heard.lock().unwrap();
            assert_eq!(h.len(), base + n, "one frame for each call: {h:?}");
            assert_eq!(h[base + n - 1], json!({ "cmd": name, "args": args }), "{name}");
        };
        let listed = core.agent_def_list().unwrap();
        assert_eq!((listed.agents.len(), listed.unreadable.clone()), (1, vec![AgentUnreadable { role: "qa".into(), version: 2 }]), "the unreadable record reaches the page");
        assert_eq!(serde_json::to_value(&listed).unwrap()["unreadable"], json!([{ "role": "qa", "version": 2 }]), "the name the page reads");
        sent("agent_def.list", json!({}));
        assert_eq!(core.agent_def_save(save.clone()).unwrap().agent.state, AgentState::Available);
        sent("agent_def.save", serde_json::to_value(&save).unwrap());
        assert_eq!(core.agent_def_move(mv.clone()).unwrap().agent.version, 3);
        sent("agent_def.move", json!({ "role": "dev", "version": 3, "to": "available" }));
        let _ = std::fs::remove_dir_all(&d);
        // a host without the cap: no frame, and the words the Desktop shows
        let (d, heard) = fake_host("v22-old", &[CAP_TASKS, CAP_WORK_ITEMS, CAP_COLUMN_RULES], answer);
        let old = linked_to(&d);
        let base = heard.lock().unwrap().len();
        let too_old = |e: HostError| {
            assert_eq!(e.code, "host_too_old");
            assert!(e.message.contains("định nghĩa agent") || e.message.contains("agent definitions"), "{}", e.message);
        };
        too_old(old.agent_def_list().unwrap_err());
        too_old(old.agent_def_save(save.clone()).unwrap_err());
        too_old(old.agent_def_move(mv.clone()).unwrap_err());
        assert_eq!(heard.lock().unwrap().len(), base, "no frame was sent");
        let _ = std::fs::remove_dir_all(&d);
        // a remote host never gets one, whatever it lists
        let (d, heard) = fake_host("v22-remote", &[CAP_TASKS, CAP_AGENT_DEFS], answer);
        let remote = LinkCore::over(Arc::new(HostClient::connect(&d).unwrap()), "host-2", Arc::new(Page::default()));
        let base = heard.lock().unwrap().len();
        assert_eq!(remote.agent_def_list().unwrap_err().code, "not_local");
        assert_eq!(remote.agent_def_move(mv).unwrap_err().code, "not_local");
        assert_eq!(heard.lock().unwrap().len(), base);
        let _ = std::fs::remove_dir_all(&d);
    }

    fn team_save_for_tests() -> TeamSave {
        TeamSave { id: String::new(), version: 0, name: "Core".into(), description: String::new(), lead: "dev".into(), members: vec!["dev".into()], repos: vec![], department: None }
    }

    fn use_save_for_tests() -> WorkflowUseSave {
        WorkflowUseSave { department: "dp-0123456789ab".into(), workflow: Some("wf-1".into()), folders: vec!["/r/a".into()], ..Default::default() }
    }

    fn department_save_for_tests() -> DepartmentSave {
        DepartmentSave { id: String::new(), version: 0, name: "Eng".into(), description: String::new(), lead: "dev".into(), repos: vec![] }
    }

    /// V2-3 (AC107): the six Đội and department forwards. Against a host that lists `teams` each sends one frame under its wire name with its arguments
    /// untouched, and `unreadable` of a list reaches the page; against a host without the cap each answers `host_too_old` in the app's words (the two lists
    /// too) with no frame sent; a remote host is `not_local`, with no frame either.
    #[test]
    fn the_team_and_department_forwards_send_one_frame_to_a_host_with_teams_and_none_to_one_without_or_remote() {
        let team = |version: u32| Team { id: "tm-1".into(), version, name: "Core".into(), description: String::new(), lead: "dev".into(), members: vec!["dev".into()], repos: vec![], department: None, created_at: "a".into(), updated_at: "b".into(), states: [("dev".to_string(), MemberState::Available)].into() };
        let dept = |version: u32| Department { id: "dp-1".into(), version, name: "Eng".into(), description: String::new(), lead: "dev".into(), repos: vec![], created_at: "a".into(), updated_at: "b".into(), states: [("dev".to_string(), MemberState::Available)].into() };
        let answer = move |name: &str, _a: &Value| -> Result<Value, ErrorBody> {
            Ok(match name {
                "team.list" => json!({ "teams": [serde_json::to_value(team(2)).unwrap()], "unreadable": [{ "id": "tm-9", "version": 4 }] }),
                "team.save" => json!({ "team": serde_json::to_value(team(1)).unwrap() }),
                "department.list" => json!({ "departments": [serde_json::to_value(dept(2)).unwrap()], "unreadable": [{ "id": "dp-9", "version": 3 }] }),
                "department.save" => json!({ "department": serde_json::to_value(dept(1)).unwrap() }),
                _ => json!({}),
            })
        };
        let (tsave, dsave) = (team_save_for_tests(), department_save_for_tests());
        let del = RecordDelete { id: "tm-1".into(), version: 2 };
        let (d, heard) = fake_host("v23-new", &[CAP_TASKS, CAP_TEAMS], answer);
        let core = linked_to(&d);
        let base = heard.lock().unwrap().len();
        let mut n = 0;
        let mut sent = |name: &str, args: Value| {
            n += 1;
            let h = heard.lock().unwrap();
            assert_eq!(h.len(), base + n, "one frame for each call: {h:?}");
            assert_eq!(h[base + n - 1], json!({ "cmd": name, "args": args }), "{name}");
        };
        let listed = core.team_list().unwrap();
        assert_eq!((listed.teams.len(), listed.unreadable.clone()), (1, vec![RecordRef { id: "tm-9".into(), version: 4 }]), "the unreadable record reaches the page");
        sent("team.list", json!({}));
        assert_eq!(core.team_save(tsave.clone()).unwrap().team.version, 1);
        sent("team.save", serde_json::to_value(&tsave).unwrap());
        core.team_delete(del.clone()).unwrap();
        sent("team.delete", json!({ "id": "tm-1", "version": 2 }));
        let listed = core.department_list().unwrap();
        assert_eq!((listed.departments.len(), listed.unreadable.clone()), (1, vec![RecordRef { id: "dp-9".into(), version: 3 }]));
        sent("department.list", json!({}));
        assert_eq!(core.department_save(dsave.clone()).unwrap().department.version, 1);
        sent("department.save", serde_json::to_value(&dsave).unwrap());
        core.department_delete(del.clone()).unwrap();
        sent("department.delete", json!({ "id": "tm-1", "version": 2 }));
        let _ = std::fs::remove_dir_all(&d);
        // a host without the cap: no frame, and the words the Desktop shows, for the lists as well
        let (d, heard) = fake_host("v23-old", &[CAP_TASKS, CAP_WORK_ITEMS, CAP_AGENT_DEFS], answer);
        let old = linked_to(&d);
        let base = heard.lock().unwrap().len();
        let too_old = |e: HostError| {
            assert_eq!(e.code, "host_too_old");
            assert!(e.message.contains("Đội và phòng ban") || e.message.contains("Đội and departments"), "{}", e.message);
        };
        too_old(old.team_list().unwrap_err());
        too_old(old.team_save(tsave.clone()).unwrap_err());
        too_old(old.team_delete(del.clone()).unwrap_err());
        too_old(old.department_list().unwrap_err());
        too_old(old.department_save(dsave).unwrap_err());
        too_old(old.department_delete(del.clone()).unwrap_err());
        assert_eq!(heard.lock().unwrap().len(), base, "no frame was sent");
        let _ = std::fs::remove_dir_all(&d);
        // a remote host never gets one, whatever it lists
        let (d, heard) = fake_host("v23-remote", &[CAP_TASKS, CAP_TEAMS], answer);
        let remote = LinkCore::over(Arc::new(HostClient::connect(&d).unwrap()), "host-2", Arc::new(Page::default()));
        let base = heard.lock().unwrap().len();
        assert_eq!(remote.team_list().unwrap_err().code, "not_local");
        assert_eq!(remote.department_delete(del).unwrap_err().code, "not_local");
        assert_eq!(remote.team_save(tsave).unwrap_err().code, "not_local");
        assert_eq!(heard.lock().unwrap().len(), base);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V2-4 (AC147, AC148): the three use forwards and a start that names a use. Against a host that lists `workflow_uses` each sends one frame, with its
    /// arguments untouched (a start without a use leaves the key out); against a host without the cap, one with `teams` and workflows included, each
    /// answers `host_too_old` in the app's words with no frame; a remote host is `not_local`, with no frame. An approval of a run that names a use is
    /// refused here whatever the host lists, and the link stays up.
    #[test]
    fn the_use_forwards_and_a_use_start_send_one_frame_to_a_host_with_uses_and_none_to_one_without_or_remote() {
        let usage = |version: u32| WorkflowUse {
            id: "wu-0123456789ab".into(),
            version,
            department: "dp-0123456789ab".into(),
            team: None,
            workflow: Some("wf-1".into()),
            folders: vec![UseFolder { path: "/r/a".into(), repo_id: None }],
            repo_id: None,
            file_name: None,
            created_at: "a".into(),
            updated_at: "b".into(),
            workflow_gone: false,
        };
        let answer = move |name: &str, _a: &Value| -> Result<Value, ErrorBody> {
            Ok(match name {
                "workflow_use.list" => json!({ "uses": [serde_json::to_value(usage(2)).unwrap()], "unreadable": [{ "id": "wu-9", "version": 4 }] }),
                "workflow_use.save" => json!({ "workflowUse": serde_json::to_value(usage(1)).unwrap() }),
                "wfrun.start" => return Err(ErrorBody { code: ErrorCode::InvalidArgs, message: "the host's own".into(), host_proto: None }),
                _ => json!({}),
            })
        };
        let start = |use_id: Option<&str>| WfRunStart { workflow: "wf-1".into(), task: "t".into(), cwd: "/x".into(), runtime: Some("claude".into()), workflow_use: use_id.map(String::from), ..Default::default() };
        let (save, del) = (use_save_for_tests(), RecordDelete { id: "wu-0123456789ab".into(), version: 2 });
        let caps = [CAP_TASKS, CAP_RUNTIME, CAP_WORKFLOWS, CAP_QUEUE, CAP_WORK_ITEMS, CAP_AGENT_DEFS, CAP_TEAMS, CAP_WORKFLOW_USES];
        let linked = |d: &std::path::Path| {
            let mut client = HostClient::connect(d).unwrap();
            client.hello.runtimes = vec!["claude".into()];
            LinkCore::start(client, Arc::new(Page::default()), false)
        };
        let (d, heard) = fake_host("v24-new", &caps, answer);
        let core = linked(&d);
        let sent: Mutex<usize> = Mutex::new(heard.lock().unwrap().len());
        let once = |name: &str, args: Value| {
            let mut n = sent.lock().unwrap();
            *n += 1;
            let h = heard.lock().unwrap();
            assert_eq!(h.len(), *n, "one frame for each call: {h:?}");
            assert_eq!(h[*n - 1], json!({ "cmd": name, "args": args }), "{name}");
        };
        let listed = core.workflow_use_list().unwrap();
        assert_eq!((listed.uses.len(), listed.unreadable.clone()), (1, vec![RecordRef { id: "wu-9".into(), version: 4 }]), "the unreadable record reaches the page");
        once("workflow_use.list", json!({}));
        assert_eq!(core.workflow_use_save(save.clone()).unwrap().workflow_use.version, 1);
        once("workflow_use.save", serde_json::to_value(&save).unwrap());
        core.workflow_use_delete(del.clone()).unwrap();
        once("workflow_use.delete", json!({ "id": "wu-0123456789ab", "version": 2 }));
        assert_eq!(core.wfrun_start(start(Some("wu-0123456789ab"))).unwrap_err(), "the host's own");
        once("wfrun.start", json!({ "workflow": "wf-1", "task": "t", "ticket": "", "cwd": "/x", "workflowUse": "wu-0123456789ab", "runtime": "claude", "env": {}, "envRemove": [], "agents": {}, "account": null, "grant": null, "limits": null, "maxParallel": null, "model": null, "permissions": null }));
        // a start with no use leaves the key out, so a host that does not know it takes it
        assert_eq!(core.wfrun_start(start(None)).unwrap_err(), "the host's own");
        assert!(heard.lock().unwrap().last().unwrap()["args"].as_object().unwrap().get("workflowUse").is_none());
        *sent.lock().unwrap() += 1;
        // the approval of a run that names a use is refused here with the app's words, and no frame goes out
        let before = heard.lock().unwrap().len();
        let why = core.api_request_approve(ApiRequestApprove { id: "r".into(), run: Some(start(Some("wu-0123456789ab"))) }).unwrap_err();
        assert!(why.contains("cách dùng quy trình") || why.contains("workflow use"), "{why}");
        assert_eq!(heard.lock().unwrap().len(), before, "no frame was sent");
        let _ = std::fs::remove_dir_all(&d);
        // a host with workflows and teams and no `workflow_uses`: no frame, the words the Desktop shows, and the link is still up
        let (d, heard) = fake_host("v24-old", &[CAP_TASKS, CAP_RUNTIME, CAP_WORKFLOWS, CAP_QUEUE, CAP_WORK_ITEMS, CAP_AGENT_DEFS, CAP_TEAMS], answer);
        let old = linked(&d);
        let base = heard.lock().unwrap().len();
        let too_old = |e: HostError| {
            assert_eq!(e.code, "host_too_old");
            assert!(e.message.contains("cách dùng quy trình") || e.message.contains("workflow uses"), "{}", e.message);
        };
        too_old(old.workflow_use_list().unwrap_err());
        too_old(old.workflow_use_save(save.clone()).unwrap_err());
        too_old(old.workflow_use_delete(del.clone()).unwrap_err());
        let why = old.wfrun_start(start(Some("wu-0123456789ab"))).unwrap_err();
        assert!(why.contains("cách dùng quy trình") || why.contains("workflow uses"), "{why}");
        assert_eq!(heard.lock().unwrap().len(), base, "no frame was sent");
        // the link is up: a start with no use still reaches the host
        assert_eq!(old.wfrun_start(start(None)).unwrap_err(), "the host's own");
        assert_eq!(heard.lock().unwrap().len(), base + 1);
        let _ = std::fs::remove_dir_all(&d);
        // a remote host never gets one, whatever it lists
        let (d, heard) = fake_host("v24-remote", &caps, answer);
        let mut client = HostClient::connect(&d).unwrap();
        client.hello.runtimes = vec!["claude".into()];
        let remote = LinkCore::over(Arc::new(client), "host-2", Arc::new(Page::default()));
        let base = heard.lock().unwrap().len();
        assert_eq!(remote.workflow_use_list().unwrap_err().code, "not_local");
        assert_eq!(remote.workflow_use_save(save).unwrap_err().code, "not_local");
        assert_eq!(remote.workflow_use_delete(del).unwrap_err().code, "not_local");
        let why = remote.wfrun_start(start(Some("wu-0123456789ab"))).unwrap_err();
        assert!(why.contains("máy này") || why.contains("this machine"), "{why}");
        assert_eq!(heard.lock().unwrap().len(), base);
        let _ = std::fs::remove_dir_all(&d);
    }

    fn typed_create() -> ItemCreate {
        ItemCreate { title: "t".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: None, parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: Some(AssigneeRef { kind: AssigneeKind::Team, id: "tm-0123456789ab".into() }) }
    }

    /// IKE-521: an edit with `card` goes only to this machine's host and only to one that lists `bot.cards` and `item_assignee`, and it
    /// carries the card as given. Else no frame is sent, and the link stays.
    #[test]
    fn a_card_of_the_bot_is_sent_only_to_a_host_that_lists_both_caps() {
        let card = || {
            let shown = ItemShown { status: "todo".into(), rev: 1, title: "x".into(), assignee: None, assignee_kind: None, assignee_id: None, repo: None };
            ItemEdit { card: Some(EditCard { shown }), ..typed_edit() }
        };
        let sent = |heard: &Mutex<Vec<Value>>| heard.lock().unwrap().iter().filter(|f| f["cmd"] == "item.edit").cloned().collect::<Vec<_>>();
        let (d, heard) = fake_host("card-new", &[CAP_WORK_ITEMS, CAP_ITEM_ASSIGNEE, CAP_BOT_CARDS], viec_answers);
        let core = linked_to(&d);
        assert!(core.bot_cards());
        // the fake answers what a host would; only the frame is looked at
        let _ = core.item_edit(card());
        let frames = sent(&heard);
        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0]["args"]["card"]["shown"], json!({ "status": "todo", "rev": 1, "title": "x", "assignee": null, "assigneeKind": null, "assigneeId": null, "repo": null }));

        let (far, far_heard) = fake_host("card-far", &[CAP_WORK_ITEMS, CAP_ITEM_ASSIGNEE, CAP_BOT_CARDS], viec_answers);
        let remote = LinkCore::over(Arc::new(HostClient::connect(&far).unwrap()), "host-2", Arc::new(Page::default()));
        assert!(!remote.bot_cards());
        assert_eq!(remote.item_edit(card()).unwrap_err().code, "not_local");
        assert!(sent(&far_heard).is_empty());

        for (name, caps) in [("card-old", [CAP_WORK_ITEMS, CAP_ITEM_ASSIGNEE]), ("card-half", [CAP_WORK_ITEMS, CAP_BOT_CARDS])] {
            let (old, old_heard) = fake_host(name, &caps, viec_answers);
            let core = linked_to(&old);
            assert!(!core.bot_cards(), "{name}");
            assert_eq!(core.item_edit(card()).unwrap_err().code, "host_too_old", "{name}");
            assert!(sent(&old_heard).is_empty(), "{name}");
            // the link lives
            let _ = core.item_get(ItemGet { id: "wi-1".into() });
            assert_eq!(old_heard.lock().unwrap().last().unwrap()["cmd"], "item.get", "{name}");
            let _ = std::fs::remove_dir_all(&old);
        }
        let _ = (std::fs::remove_dir_all(&d), std::fs::remove_dir_all(&far));
    }

    /// The press on a card may wait for the host's key store: one that went through must not be read as lost, so its call waits longer.
    #[test]
    fn a_card_of_the_bot_keeps_the_longer_wait() {
        let src = include_str!("pty_host.rs").replace("\r\n", "\n");
        let body = src.split_once("pub fn item_edit(&self").unwrap().1.split_once("\n    }\n").unwrap().0;
        let card = body.split_once("if a.card.is_some() {").unwrap().1.split_once("\n        }\n").unwrap().0;
        assert!(card.contains("return self.client.call_within::<ItemOk>(Command::ItemEdit(a), BOT_WAIT)"), "{card}");
    }

    fn typed_edit() -> ItemEdit {
        ItemEdit { id: "wi-1".into(), assignee_target: Some(AssigneeRef { kind: AssigneeKind::Use, id: "wu-0123456789ab".into() }), ..Default::default() }
    }

    /// IKE-524: the press on a card that stops goes to this machine's host with the cap, and else no frame is sent and the link stays.
    #[test]
    fn a_card_that_stops_is_sent_only_to_a_host_that_lists_its_cap() {
        let press = || BotCancel { kind: CancelKind::Run, id: "wr-1".into(), shown: "running".into() };
        let sent = |heard: &Mutex<Vec<Value>>| heard.lock().unwrap().iter().filter(|f| f["cmd"] == "bot.cancel").cloned().collect::<Vec<_>>();
        let (d, heard) = fake_host("stop-new", &[CAP_WORK_ITEMS, CAP_BOT_CANCEL], viec_answers);
        let core = linked_to(&d);
        assert!(core.bot_cancels());
        // the fake answers what the host would not: only the frame is looked at
        let _ = core.bot_cancel(press());
        assert_eq!(sent(&heard).iter().map(|f| f["args"].clone()).collect::<Vec<_>>(), [json!({ "kind": "run", "id": "wr-1", "shown": "running" })]);
        let (far, far_heard) = fake_host("stop-far", &[CAP_WORK_ITEMS, CAP_BOT_CANCEL], viec_answers);
        let remote = LinkCore::over(Arc::new(HostClient::connect(&far).unwrap()), "host-2", Arc::new(Page::default()));
        assert!(!remote.bot_cancels());
        assert_eq!(remote.bot_cancel(press()).unwrap_err().code, "not_local");
        assert!(sent(&far_heard).is_empty());
        let (old, old_heard) = fake_host("stop-old", &[CAP_WORK_ITEMS, CAP_BOT_CARDS], viec_answers);
        let core = linked_to(&old);
        assert!(!core.bot_cancels());
        assert_eq!(core.bot_cancel(press()).unwrap_err().code, "host_too_old");
        assert!(sent(&old_heard).is_empty());
        core.item_get(ItemGet { id: "wi-1".into() }).ok();
        assert_eq!(old_heard.lock().unwrap().last().unwrap()["cmd"], "item.get", "the link stays");
        for d in [d, far, old] {
            let _ = std::fs::remove_dir_all(&d);
        }
    }

    /// V2-5 (AC180): a typed assignee goes to this machine's host only, and only to one whose `hello` lists `item_assignee`; the frame carries the key exactly
    /// as given, and a request with no typed assignee leaves it out. A host without the cap and a remote host get no frame.
    #[test]
    fn a_typed_assignee_is_sent_only_to_a_local_host_that_lists_item_assignee() {
        let (d, heard) = fake_host("v25-new", &[CAP_WORK_ITEMS, CAP_ITEM_ASSIGNEE], viec_answers);
        let core = linked_to(&d);
        let base = heard.lock().unwrap().len();
        core.item_create(typed_create()).unwrap();
        core.item_edit(typed_edit()).unwrap();
        core.item_create(ItemCreate { assignee_target: None, ..typed_create() }).unwrap();
        let h = heard.lock().unwrap();
        assert_eq!(h.len(), base + 3, "one frame for each call: {h:?}");
        assert_eq!(h[base]["args"]["assigneeTarget"], json!({ "kind": "team", "id": "tm-0123456789ab" }));
        assert_eq!(h[base + 1]["args"]["assigneeTarget"], json!({ "kind": "use", "id": "wu-0123456789ab" }));
        assert!(h[base + 2]["args"].as_object().unwrap().get("assigneeTarget").is_none(), "no typed assignee, no key");
        drop(h);
        let _ = std::fs::remove_dir_all(&d);
        // a remote host never gets one, whatever it lists
        let (d, heard) = fake_host("v25-remote", &[CAP_WORK_ITEMS, CAP_ITEM_ASSIGNEE], viec_answers);
        let remote = LinkCore::over(Arc::new(HostClient::connect(&d).unwrap()), "host-2", Arc::new(Page::default()));
        let base = heard.lock().unwrap().len();
        assert_eq!(remote.item_create(typed_create()).unwrap_err().code, "not_local");
        assert_eq!(remote.item_edit(typed_edit()).unwrap_err().code, "not_local");
        assert_eq!(heard.lock().unwrap().len(), base, "no frame was sent");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V2-5 (AC181): against a host with `teams` and `workflow_uses` but no `item_assignee`, a typed create or edit says `host_too_old` in the app's words
    /// and no frame goes out; a request with no typed assignee goes as before and the link stays up.
    #[test]
    fn a_new_desktop_against_a_host_without_item_assignee_says_so_and_sends_no_frame() {
        let (d, heard) = fake_host("v25-old", &[CAP_WORK_ITEMS, CAP_TEAMS, CAP_WORKFLOW_USES], viec_answers);
        let core = linked_to(&d);
        let base = heard.lock().unwrap().len();
        for e in [core.item_create(typed_create()).unwrap_err(), core.item_edit(typed_edit()).unwrap_err()] {
            assert_eq!(e.code, "host_too_old");
            assert!(e.message.contains("người nhận có kiểu") || e.message.contains("typed assignee"), "{}", e.message);
        }
        assert_eq!(heard.lock().unwrap().len(), base, "no frame was sent");
        // the link is up: a request with no typed assignee reaches the host, and any frame sent earlier would have been logged before it
        core.item_create(ItemCreate { assignee_target: None, ..typed_create() }).unwrap();
        core.item_edit(ItemEdit { assignee_target: None, ..typed_edit() }).unwrap();
        let h = heard.lock().unwrap();
        assert_eq!(h[base..].iter().map(|w| w["cmd"].as_str().unwrap()).collect::<Vec<_>>(), ["item.create", "item.edit"]);
        drop(h);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V2-2 (AC64, AC69): `monitor.rule_approve` carries `approvalHash` only to a host whose own `hello` lists `monitor_rule_hash`. An older host, a call
    /// with no hash and the id alone all send the frame an older Desktop sends; a remote host is judged by its own `hello`.
    #[test]
    fn the_monitor_approval_sends_its_hash_only_to_a_host_that_lists_the_cap() {
        let answer = |name: &str, _a: &Value| -> Result<Value, ErrorBody> {
            match name {
                "monitor.rule_approve" => Ok(json!({ "monitor": serde_json::to_value(HostMonitor { id: "hm-1".into(), ..Default::default() }).unwrap() })),
                _ => Ok(json!({})),
            }
        };
        let last = |h: &Arc<Mutex<Vec<Value>>>| h.lock().unwrap().iter().rev().find(|f| f["cmd"] == "monitor.rule_approve").cloned().expect("a frame was sent");
        // a host that lists the cap: the hash goes out, and a call with none sends the id alone
        let (d, heard) = fake_host("v22-hash", &[CAP_MONITORS, CAP_MONITOR_RULE_HASH], answer);
        let core = linked_to(&d);
        assert_eq!(core.monitor_rule_approve("hm-1", Some("abc".into())).unwrap().id, "hm-1");
        assert_eq!(last(&heard), json!({ "cmd": "monitor.rule_approve", "args": { "id": "hm-1", "approvalHash": "abc" } }));
        core.monitor_rule_approve("hm-1", None).unwrap();
        assert_eq!(last(&heard), json!({ "cmd": "monitor.rule_approve", "args": { "id": "hm-1" } }));
        let _ = std::fs::remove_dir_all(&d);
        // a host that does not: the field is left out, the approval still goes through as it did
        let (d, heard) = fake_host("v22-nohash", &[CAP_MONITORS], answer);
        let old = linked_to(&d);
        assert_eq!(old.monitor_rule_approve("hm-1", Some("abc".into())).unwrap().id, "hm-1");
        assert_eq!(last(&heard), json!({ "cmd": "monitor.rule_approve", "args": { "id": "hm-1" } }), "an old host gets the id alone");
        let _ = std::fs::remove_dir_all(&d);
        // a remote host decides by its own hello
        let (d, heard) = fake_host("v22-remote-hash", &[CAP_MONITORS, CAP_MONITOR_RULE_HASH], answer);
        let remote = LinkCore::over(Arc::new(HostClient::connect(&d).unwrap()), "host-2", Arc::new(Page::default()));
        remote.monitor_rule_approve("hm-1", Some("abc".into())).unwrap();
        assert_eq!(last(&heard)["args"]["approvalHash"], "abc");
        let _ = std::fs::remove_dir_all(&d);
        // a host without monitors is refused in words, with no frame
        let (d, heard) = fake_host("v22-nomon", &[CAP_TASKS], answer);
        let none = linked_to(&d);
        let base = heard.lock().unwrap().len();
        assert!(none.monitor_rule_approve("hm-1", Some("abc".into())).is_err());
        assert_eq!(heard.lock().unwrap().len(), base);
        let _ = std::fs::remove_dir_all(&d);
    }

    const VIEC_COMMANDS: [&str; 33] = [
        "host_workflow_use_list",
        "host_workflow_use_save",
        "host_workflow_use_delete",
        "host_team_list",
        "host_team_save",
        "host_team_delete",
        "host_department_list",
        "host_department_save",
        "host_department_delete",
        "host_agent_activity",
        "host_agent_def_list",
        "host_agent_def_save",
        "host_agent_def_move",
        "host_column_rule_list",
        "host_column_rule_save",
        "host_column_rule_approve",
        "host_column_rule_disable",
        "host_column_rule_delete",
        "host_item_create",
        "host_item_get",
        "host_item_list",
        "host_item_edit",
        "host_bot_cancel",
        "host_item_move",
        "host_item_close",
        "host_item_block",
        "host_item_link",
        "host_item_unlink",
        "host_item_board",
        "host_item_detail",
        "host_item_events",
        "host_audit_list",
        "host_audit_verify",
    ];

    /// AC32: every forwarded command is a Tauri command, registered in the handler list of `lib.rs`.
    #[test]
    fn every_viec_command_is_registered() {
        let lib = include_str!("lib.rs");
        let this = include_str!("pty_host.rs").replace("\r\n", "\n");
        for name in VIEC_COMMANDS {
            assert!(lib.contains(&format!("pty_host::{name},")), "{name} is not in generate_handler!");
            assert!(this.contains(&format!("#[tauri::command(async)]\npub fn {name}(")), "{name} is not a Tauri command");
        }
        assert_eq!(VIEC_COMMANDS.iter().collect::<std::collections::HashSet<_>>().len(), 33);
    }

    // ---- the language a host is told (docs/host-language-spec.md) ----

    /// The languages a fake host was told, in the order it heard them.
    fn told(heard: &Mutex<Vec<Value>>) -> Vec<String> {
        heard.lock().unwrap().iter().filter(|c| c["cmd"] == "language.set").map(|c| c["args"]["lang"].as_str().unwrap().to_string()).collect()
    }

    fn keys_and_nothing(cmd: &str, _: &Value) -> Result<Value, ErrorBody> {
        Ok(if cmd == "desktop.keys" { json!({ "keys": [] }) } else { json!({}) })
    }

    #[test]
    fn a_host_without_the_capability_hears_no_language_and_still_takes_input() {
        let (d, heard) = fake_host("lang-old", &[], keys_and_nothing);
        let core = linked_to(&d);
        core.say_language(&Mutex::new((Some("en"), 1)));
        core.write("s1", "a").unwrap();
        assert_eq!(told(&heard), Vec::<String>::new());
        assert_eq!(heard.lock().unwrap().last().unwrap()["cmd"], "write");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_host_is_told_each_change_of_language_once_and_again_after_a_refusal() {
        let refuse = AtomicBool::new(true);
        let (d, heard) = fake_host("lang-new", &[CAP_LANGUAGE], move |cmd, _| match cmd {
            "language.set" if refuse.swap(false, Ordering::SeqCst) => Err(ErrorBody { code: ErrorCode::Forbidden, message: "not yet".into(), host_proto: None }),
            _ => Ok(json!({})),
        });
        let core = linked_to(&d);
        // no host is linked in it: `set_language` only keeps what the page said
        let link = HostLink::default();
        core.say_language(&link.lang);
        assert_eq!(told(&heard), Vec::<String>::new(), "the page has said nothing");
        link.set_language("en");
        core.say_language(&link.lang);
        core.say_language(&link.lang);
        core.say_language(&link.lang);
        assert_eq!(told(&heard), ["en", "en"], "refused, taken, and then nothing new to say");
        link.set_language("en");
        core.say_language(&link.lang);
        assert_eq!(told(&heard), ["en", "en"], "a page that loads again says the same: no change");
        // away and back before this host was told: another Desktop may have spoken meanwhile, so it is said
        link.set_language("vi");
        link.set_language("en");
        core.say_language(&link.lang);
        assert_eq!(told(&heard), ["en", "en", "en"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn after_a_language_that_got_no_answer_the_switch_back_is_said() {
        // the host takes `vi`, and answers when the app has stopped waiting
        // the answer is held until the app has given up
        let (release, held) = std::sync::mpsc::channel::<()>();
        let held = std::sync::Mutex::new(held);
        let (d, heard) = fake_host("lang-lost", &[CAP_LANGUAGE], move |cmd, args| {
            if cmd == "language.set" && args["lang"] == "vi" {
                let _ = held.lock().unwrap().recv_timeout(Duration::from_secs(30));
            }
            Ok(json!({}))
        });
        let core = linked_to(&d);
        let link = HostLink::default();
        link.set_language("en");
        core.say_language(&link.lang);
        link.set_language("vi");
        core.say_language_within(&link.lang, Duration::from_millis(100));
        drop(release);
        link.set_language("en");
        core.say_language(&link.lang);
        assert_eq!(told(&heard), ["en", "vi", "en"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_desktop_that_turns_out_accepted_tells_its_language_and_one_that_has_none_says_nothing() {
        let refuse = AtomicBool::new(true);
        let (d, heard) = fake_host("lang-accepted", &[CAP_LANGUAGE], move |cmd, args| match cmd {
            "language.set" if refuse.swap(false, Ordering::SeqCst) => Err(ErrorBody { code: ErrorCode::Forbidden, message: "not yet".into(), host_proto: None }),
            _ => keys_and_nothing(cmd, args),
        });
        let core = linked_to(&d);
        let link = HostLink::default();
        link.set(State_::Host(core.clone()));
        assert_eq!(link.desktop_status_of(&core, None).state, "accepted");
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(told(&heard), Vec::<String>::new(), "an app whose page has not said its language sends none");
        link.set_language("en");
        wait(10, "the switch to reach the host", || told(&heard) == ["en"]);
        // that one was refused: the next look at the status says it again
        wait(10, "the language after the Desktop is accepted", || {
            link.desktop_status_of(&core, None);
            told(&heard) == ["en", "en"]
        });
        let _ = std::fs::remove_dir_all(&d);
    }
}
