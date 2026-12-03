//! The host's side of a connection: the `hello`, then one command after another, with events pushed back as they happen.
//! A connection owns what it attached to: when it ends, the sessions are detached and keep running.
use super::eventlog::EventLog;
use super::Host;
use crate::host_proto::auth::check_hello;
use crate::host_proto::*;
use interprocess::local_socket::Stream;
use serde::Serialize;
use std::collections::HashSet;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};

pub struct Server {
    pub host: Arc<Host>,
    pub log: Arc<EventLog>,
    token: String,
    version: String,
    conns: Mutex<Vec<(u64, mpsc::Sender<Frame>)>>,
    next_client: AtomicU64,
    /// Connections past their `hello`.
    pub connected: AtomicUsize,
    /// Set by the `shutdown` command; the host's loop acts on it.
    pub shutdown: Mutex<Option<ShutdownMode>>,
}

fn answer<T: Serialize>(id: u64, r: Result<T, ErrorBody>) -> Response {
    match r {
        Ok(v) => Response::ok(id, &v),
        Err(e) => Response::from_error(id, e),
    }
}

fn invalid(message: &str) -> ErrorBody {
    ErrorBody { code: ErrorCode::InvalidArgs, message: message.into(), host_proto: None }
}

impl Server {
    pub fn new(host: Arc<Host>, log: Arc<EventLog>, token: String, version: String) -> Arc<Server> {
        Arc::new(Server { host, log, token, version, conns: Mutex::new(Vec::new()), next_client: AtomicU64::new(1), connected: AtomicUsize::new(0), shutdown: Mutex::new(None) })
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
                if write_frame(&mut &*to_write, &frame).is_err() {
                    break;
                }
            }
        });
        let hello = match read_frame(&mut &*stream) {
            Ok(Some(Frame::Req(Request { id, cmd: Command::Hello(h) }))) => Some((id, h)),
            _ => None,
        };
        let welcomed = match hello {
            Some((id, h)) => match check_hello(&h, &self.token) {
                Ok(()) => {
                    let ok = HelloOk { proto: PROTO, host_version: self.version.clone(), pid: std::process::id(), sessions: self.host.list(), caps: vec![] };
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
        // ponytail: a connection that never sends its hello holds a thread until the other side closes; the pipe is the user's own.
        while let Ok(Some(frame)) = read_frame(&mut &*stream) {
            match frame {
                Frame::Req(Request { id, cmd }) => self.dispatch(client, &out, &mut attached, id, cmd),
                _ => break,
            }
        }
        for session in attached {
            let _ = self.host.detach(&session, client);
        }
        self.conns.lock().unwrap().retain(|(c, _)| *c != client);
        self.connected.fetch_sub(1, Ordering::Relaxed);
    }

    fn dispatch(&self, client: u64, out: &mpsc::Sender<Frame>, attached: &mut HashSet<String>, id: u64, cmd: Command) {
        let response = match cmd {
            Command::Hello(_) => Response::from_error(id, invalid("hello is the first command, and only once")),
            // The commands are in the protocol (W2); the host answers them from W3 and then lists the cap "tasks".
            Command::TaskCreate(_)
            | Command::TaskGet(_)
            | Command::TaskList(_)
            | Command::TaskCancel(_)
            | Command::TaskWatch(_)
            | Command::ExecutionStart(_)
            | Command::ExecutionCancel(_) => Response::from_error(id, invalid("this host does not handle tasks yet")),
            Command::Spawn(a) => answer(id, self.host.spawn(&a)),
            Command::Write(a) => answer(id, self.host.write(&a.session, &a.data).map(|_| Empty {})),
            Command::Resize(a) => answer(id, self.host.resize(&a.session, a.cols, a.rows).map(|_| Empty {})),
            Command::Kill(a) => answer(id, self.host.kill(&a.session).map(|_| Empty {})),
            Command::List(_) => answer(id, Ok::<_, ErrorBody>(ListOk { sessions: self.host.list() })),
            Command::EventsTail(a) => answer(id, Ok::<_, ErrorBody>(EventsTailOk { events: self.log.tail(a.since_seq, a.limit.min(1000)) })),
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
        let _ = out.send(Frame::Res(response));
    }
}
