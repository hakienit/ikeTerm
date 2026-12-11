//! The host's side of a connection: the `hello`, then one command after another, with events pushed back as they happen.
//! A connection owns what it attached to: when it ends, the sessions are detached and keep running.
use super::eventlog::EventLog;
use super::store::Decider;
use super::tasks::Tasks;
use super::Host;
use crate::host_proto::auth::check_hello;
use crate::host_proto::*;
use interprocess::local_socket::Stream;
use serde::Serialize;
use serde_json::json;
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

pub struct Server {
    pub host: Arc<Host>,
    pub log: Arc<EventLog>,
    /// The Task commands, or why this host has none (its database would not open): terminals do not depend on it.
    tasks: Result<Arc<Tasks>, String>,
    token: String,
    version: String,
    conns: Mutex<Vec<(u64, mpsc::Sender<Frame>)>>,
    next_client: AtomicU64,
    /// Connections past their `hello`.
    pub connected: AtomicUsize,
    /// Set by the `shutdown` command; the host's loop acts on it.
    pub shutdown: Mutex<Option<ShutdownMode>>,
    /// The data folder: the Desktops this host accepts (`desktops.rs`).
    dir: std::path::PathBuf,
    /// One change of that list at a time.
    desktops: Mutex<()>,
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
            connected: AtomicUsize::new(0),
            shutdown: Mutex::new(None),
            dir,
            desktops: Mutex::new(()),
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
        let _ = self.log.append(None, kind, json!({ "key": key_short(key), "label": label }));
        Ok(keys)
    }

    fn tasks(&self) -> Result<&Arc<Tasks>, ErrorBody> {
        self.tasks.as_ref().map_err(|why| invalid(&format!("this host has no tasks: {why}")))
    }

    /// Sends an event to every connected client.
    pub fn broadcast(&self, event: Event) {
        for (_, tx) in self.conns.lock().unwrap().iter() {
            let _ = tx.send(Frame::Evt(event.clone()));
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
        // the nonce of its `hello` (IKE-203); until then it is `desktop-unproven`.
        let mut name = String::new();
        let mut nonce: Option<String> = None;
        // The key this connection proved while it waited to be accepted: once a Desktop accepts it, the next command finds it so.
        let mut waiting: Option<String> = None;
        let hello = match read_frame(&mut &*stream) {
            Ok(Some(Frame::Req(Request { id, cmd: Command::Hello(h) }))) => Some((id, h)),
            _ => None,
        };
        let welcomed = match hello {
            Some((id, h)) => match check_hello(&h, &self.token) {
                Ok(()) => {
                    name = h.client.clone();
                    if name == CLIENT_DESKTOP {
                        name = CLIENT_UNPROVEN.into();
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
                    ];
                    if self.tasks.as_ref().is_ok_and(|t| t.api_on()) {
                        caps.push(CAP_API.to_string());
                        caps.push(CAP_PHONE.to_string());
                        caps.push(CAP_PHONE_APPROVE.to_string());
                        caps.push(CAP_PHONE_WEB.to_string());
                    }
                    let ok = HelloOk { proto: PROTO, host_version: self.version.clone(), pid: std::process::id(), sessions: self.host.list(), caps, runtimes: self.tasks.as_ref().map(|t| t.runtimes()).unwrap_or_default(), nonce: nonce.clone() };
                    let _ = out.send(Frame::Res(Response::ok(id, &ok)));
                    true
                }
                Err(e) => {
                    // A host of another protocol than the app that asks (the app was updated) with nothing to run has no use left: it ends, and
                    // the app starts one of its own (`ensure_host`). With sessions it stays, as they are the user's.
                    if e.code == ErrorCode::ProtoMismatch && !self.host.any_running() {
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
        self.conns.lock().unwrap().push((client, out.clone()));
        self.connected.fetch_add(1, Ordering::Relaxed);
        let mut attached: HashSet<String> = HashSet::new();
        // Set when this connection ends, so what it started (the Task watcher) ends with it.
        let closed = Arc::new(AtomicBool::new(false));
        // ponytail: a connection that never sends its hello holds a thread until the other side closes; the pipe is the user's own.
        while let Ok(Some(frame)) = read_frame(&mut &*stream) {
            match frame {
                // the one command that changes who the connection is
                Frame::Req(Request { id, cmd: Command::DesktopProve(p) }) => {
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
                            r
                        }
                    };
                    match r {
                        Ok(true) => name = CLIENT_DESKTOP.into(),
                        Ok(false) => waiting = Some(p.public_key),
                        Err(_) => {}
                    }
                    let _ = out.send(Frame::Res(answer(id, r.map(|accepted| DesktopProveOk { accepted }))));
                }
                Frame::Req(Request { id, cmd }) => {
                    if waiting.as_ref().is_some_and(|k| super::desktops::load(&self.dir).is_ok_and(|l| l.iter().any(|d| &d.public_key == k && d.accepted))) {
                        name = CLIENT_DESKTOP.into();
                        waiting = None;
                    }
                    self.dispatch((client, &name), &out, &mut attached, &closed, id, cmd)
                }
                _ => break,
            }
        }
        closed.store(true, Ordering::Relaxed);
        for session in attached {
            let _ = self.host.detach(&session, client);
        }
        self.conns.lock().unwrap().retain(|(c, _)| *c != client);
        self.connected.fetch_sub(1, Ordering::Relaxed);
    }

    /// `who` is the connection: its number, and the name it gave in its `hello`.
    fn dispatch(&self, who: (u64, &str), out: &mpsc::Sender<Frame>, attached: &mut HashSet<String>, closed: &Arc<AtomicBool>, id: u64, cmd: Command) {
        let (client, name) = who;
        let response = match cmd {
            Command::Hello(_) => Response::from_error(id, invalid("hello is the first command, and only once")),
            // what starts an agent's work is the proven Desktop's, and the Task records it (IKE-223)
            Command::TaskCreate(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| t.create_by(&a, &Decider::desktop()))).map(|task| TaskOk { task })),
            Command::TaskGet(a) => answer(id, self.tasks().and_then(|t| t.get(&a.id))),
            Command::TaskList(a) => answer(id, self.tasks().and_then(|t| t.list(&a)).map(|tasks| TaskListOk { tasks })),
            Command::TaskCancel(a) => answer(id, self.tasks().and_then(|t| t.cancel_task(&a.id)).map(|_| Empty {})),
            Command::ExecutionCancel(a) => answer(id, self.tasks().and_then(|t| t.cancel_execution(&a.id)).map(|_| Empty {})),
            Command::ExecutionStart(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| t.refuse_step(&a.task)).and_then(|_| t.start(&a))).map(|execution| ExecutionOk { execution })),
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
            Command::PlanDecide(a) => answer(id, self.tasks().and_then(|t| t.decide_plan(&a, name)).map(|plan| PlanOk { plan })),
            Command::PlanCancel(a) => answer(id, self.tasks().and_then(|t| t.cancel_plan(&a.id)).map(|plan| PlanOk { plan })),
            Command::PlanList(a) => answer(id, self.tasks().and_then(|t| t.plan_list(&a)).map(|plans| PlanListOk { plans })),
            Command::RoleSave(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| t.role_save(&a))).map(|role| RoleOk { role })),
            Command::RoleList(_) => answer(id, self.tasks().and_then(|t| t.role_list()).map(|roles| RoleListOk { roles })),
            Command::RoleDelete(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| t.role_delete(&a.id))).map(|_| Empty {})),
            Command::WorkflowSave(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| t.workflow_save(&a))).map(|workflow| WorkflowOk { workflow })),
            Command::WorkflowGet(a) => answer(id, self.tasks().and_then(|t| t.workflow_get(&a.id)).map(|workflow| WorkflowOk { workflow })),
            Command::WorkflowList(_) => answer(id, self.tasks().and_then(|t| t.workflow_list()).map(|workflows| WorkflowListOk { workflows })),
            Command::WorkflowDelete(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| t.workflow_delete(&a.id))).map(|_| Empty {})),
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
            Command::WfRunStart(a) => answer(id, self.tasks().and_then(|t| t.wfrun_start(&a, name)).map(|run| WfRunOk { run })),
            Command::WfRunGet(a) => answer(id, self.tasks().and_then(|t| t.wfrun_get(&a.id)).map(|run| WfRunOk { run })),
            Command::WfRunList(a) => answer(id, self.tasks().and_then(|t| t.wfrun_list(&a)).map(|runs| WfRunListOk { runs })),
            Command::WfRunDelete(a) => answer(id, self.tasks().and_then(|t| t.desktop_only(name).and_then(|_| t.wfrun_delete(&a.id))).map(|_| Empty {})),
            Command::WfRunCancel(a) => answer(id, self.tasks().and_then(|t| t.wfrun_cancel(&a.id)).map(|run| WfRunOk { run })),
            Command::NoteList(a) => answer(id, self.tasks().and_then(|t| t.note_list(&a, name))),
            Command::NoteAdd(a) => answer(id, self.tasks().and_then(|t| t.note_add(&a, name)).map(|note| NoteOk { note })),
            Command::NoteUpdate(a) => answer(id, self.tasks().and_then(|t| t.note_update(&a, name)).map(|note| NoteOk { note })),
            Command::NoteDelete(a) => answer(id, self.tasks().and_then(|t| t.note_delete(&a.id, name)).map(|()| Empty {})),
            Command::HostLoad(a) => answer(id, self.tasks().and_then(|t| t.host_load(&a, name))),
            Command::EvalStats(a) => answer(id, self.tasks().and_then(|t| t.eval_stats(&a, name))),
            Command::WfRunResume(a) => answer(id, self.tasks().and_then(|t| t.wfrun_resume(&a.id, name)).map(|run| WfRunOk { run })),
            Command::WfRunStageDone(a) => answer(id, self.tasks().and_then(|t| t.wfrun_stage_done(&a, name)).map(|run| WfRunOk { run })),
            Command::ApiTokenCreate(a) => answer(id, self.tasks().and_then(|t| t.api_token_create(&a, name))),
            Command::ApiTokenList(_) => answer(id, self.tasks().and_then(|t| t.api_token_list(name))),
            Command::ApiTokenRevoke(a) => answer(id, self.tasks().and_then(|t| t.api_token_revoke(&a.id, name)).map(|_| Empty {})),
            Command::ApiRequestList(a) => answer(id, self.tasks().and_then(|t| t.api_request_list(&a, name)).map(|requests| ApiRequestListOk { requests })),
            Command::ApiRequestGet(a) => answer(id, self.tasks().and_then(|t| t.api_request_get(&a.id, name)).map(|request| ApiRequestOk { request })),
            Command::ApiRequestApprove(a) => answer(id, self.tasks().and_then(|t| t.api_request_approve(&a, name)).map(|request| ApiRequestOk { request })),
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
            Command::MonitorRuleApprove(a) => answer(id, self.tasks().and_then(|t| t.monitor_rule_approve(&a.id, name)).map(|monitor| HostMonitorOk { monitor })),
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
            Command::SandboxGet(_) => answer(id, self.tasks().and_then(|t| t.sandbox_get(name))),
            Command::SandboxSet(a) => answer(id, self.tasks().and_then(|t| t.sandbox_set(&a, name))),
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
                        std::thread::spawn(move || loop {
                            match rx.recv_timeout(Duration::from_millis(300)) {
                                Ok(event) => {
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
                    values(v, &mut text);
                    search.is_empty() || text.contains(&search)
                };
                let (events, days, head) = self.log.page(a.after, a.before, a.limit.clamp(1, 1000), keep);
                answer(id, Ok::<_, ErrorBody>(EventsPageOk { events, days: days.into_iter().map(|(day, cost_usd, runs)| DayCost { day, cost_usd, runs }).collect(), head }))
            }
            Command::Detach(a) => {
                attached.remove(&a.session);
                answer(id, self.host.detach(&a.session, client).map(|_| Empty {}))
            }
            Command::Shutdown(a) => {
                *self.shutdown.lock().unwrap() = Some(a.mode);
                answer(id, Ok::<_, ErrorBody>(Empty {}))
            }
            Command::Attach(a) => {
                let (tx, rx) = mpsc::channel();
                match self.host.attach(&a.session, client, a.since_seq, a.answers_queries, tx) {
                    Ok(ok) => {
                        attached.insert(a.session.clone());
                        // The answer goes first, then the replay and what follows: the events already wait in `rx`.
                        let _ = out.send(Frame::Res(Response::ok(id, &ok)));
                        let out = out.clone();
                        std::thread::spawn(move || {
                            for event in rx {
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

/// The start of a Desktop's public key, as the log names it: enough to tell two apart.
fn key_short(key: &str) -> String {
    key.chars().take(12).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
