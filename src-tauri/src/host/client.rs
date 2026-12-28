//! A client of the host: the Desktop's side (W5 builds on it), and what the tests speak through.
use super::{detach, transport};
use crate::host_proto::auth::read_host_info;
use crate::host_proto::*;
use interprocess::local_socket::Stream;
use std::io::{Read, Write};
use serde::de::DeserializeOwned;
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Debug)]
pub enum ClientError {
    /// No host answers in this folder.
    NoHost(String),
    /// The host answered the `hello` with an error (a wrong token, another protocol).
    Rejected(ErrorBody),
    /// The connection broke, or the host did not answer in time.
    Io(String),
    /// A command was answered with an error.
    Failed(ErrorBody),
}

type Pending = Arc<Mutex<HashMap<u64, Sender<Response>>>>;

pub struct HostClient {
    /// Whole frames, in the order the callers sent them, to the one thread that writes: a peer that stops reading holds that thread and
    /// no caller (IKE-366).
    send: Sender<Vec<u8>>,
    /// Nothing more is written: the client was dropped, the connection ended or a write failed.
    closed: Arc<AtomicBool>,
    pending: Pending,
    next_id: AtomicU64,
    /// Everything the host pushes: output, exits, state changes, `host stopping`. Read through `recv_event`.
    events: Mutex<Receiver<Event>>,
    pub hello: HelloOk,
    /// Whether this connection proved it is the Desktop (IKE-203).
    pub proof: Proof,
    /// Held for its `Drop`: the child process of an SSH connection ends with the client.
    _guard: Box<dyn Send + Sync>,
}

/// How a connection that said `desktop` stands with its host.
#[derive(Debug, Clone, PartialEq)]
pub enum Proof {
    /// Nothing was proved: the hello said another name, or the host is from before proofs (it trusts the name), or no key was given.
    NotAsked,
    /// The host accepts this Desktop's key: the connection is the Desktop.
    Accepted,
    /// The host knows another Desktop: this key waits for it to accept it, and the connection may not decide gates meanwhile.
    Waiting,
    /// The proof failed, or the key could not be read.
    Failed(String),
}

/// The thread that owns the writer. It ends with the client (what is still queued then is not sent) and at a write that fails; whoever
/// waits for an answer is then told at once.
fn write_thread(mut writer: Box<dyn Write + Send>, pending: Pending, closed: Arc<AtomicBool>) -> Sender<Vec<u8>> {
    let (send, frames) = mpsc::channel::<Vec<u8>>();
    std::thread::spawn(move || {
        while let Ok(bytes) = frames.recv() {
            if closed.load(Ordering::SeqCst) || writer.write_all(&bytes).and_then(|()| writer.flush()).is_err() {
                closed.store(true, Ordering::SeqCst);
                // the receiver goes first: a send from here on fails, and every earlier one is in `pending`
                drop(frames);
                pending.lock().unwrap().clear();
                return;
            }
        }
    });
    send
}

impl Drop for HostClient {
    fn drop(&mut self) {
        self.closed.store(true, Ordering::SeqCst);
    }
}

/// One local socket, read and written from two sides (`&Stream` reads and writes).
struct Shared(Arc<Stream>);

impl Read for Shared {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        (&*self.0).read(buf)
    }
}

impl Write for Shared {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        (&*self.0).write(buf)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        (&*self.0).flush()
    }
}

impl HostClient {
    /// Connects to the host of `dir` and says `hello` with the token in its `host.json`. A host that takes the connection and never
    /// answers is given 15 seconds.
    pub fn connect(dir: &Path) -> Result<HostClient, ClientError> {
        Self::connect_within(dir, Duration::from_secs(15))
    }

    /// `connect`, with the time the host has to answer the hello. A socket has no read timeout here, so the read is made on a thread that
    /// is left behind when the time is up (it ends when the connection does): a host that is stuck must not hold whoever asks, for ever.
    pub fn connect_within(dir: &Path, answer_within: Duration) -> Result<HostClient, ClientError> {
        Self::connect_as(dir, answer_within, CLIENT_DESKTOP)
    }

    /// `connect_within`, saying `client` in the hello. Only `desktop` may decide a Gate: a helper that is not the Desktop says what it is.
    ///
    /// A host that took the place of a killed one after `host.json` was read refuses the token read: the file, which that host wrote before it
    /// answers anyone, is read once more, and a token other than the one shown is tried, once, in the time left.
    pub fn connect_as(dir: &Path, answer_within: Duration, client: &str) -> Result<HostClient, ClientError> {
        let began = Instant::now();
        let shown = read_host_info(dir).ok_or_else(|| ClientError::NoHost("no host.json".into()))?.token;
        let mut c = match Self::hello_to(dir, answer_within, shown.clone(), client) {
            Err(ClientError::Rejected(e)) if e.code == ErrorCode::BadToken => match read_host_info(dir).filter(|new| new.token != shown) {
                Some(new) => Self::hello_to(dir, answer_within.saturating_sub(began.elapsed()), new.token, client)?,
                None => return Err(ClientError::Rejected(e)),
            },
            first => first?,
        };
        if client == CLIENT_DESKTOP {
            // the key of this data folder's Desktop, never made here (only the Desktop's start makes it)
            match crate::host_proto::proof::DesktopKey::load(dir, "local") {
                Ok(Some(key)) => c.prove(&key),
                Ok(None) => {}
                Err(e) => c.proof = Proof::Failed(e),
            }
        }
        Ok(c)
    }

    /// The hook of an interactive run: says `hello` with the run's credential as the token (IKE-277). It never reads `host.json`, so it never
    /// holds the host's token; the folder only tells it where the host's socket is.
    pub fn connect_hook(dir: &Path, credential: &str, answer_within: Duration) -> Result<HostClient, ClientError> {
        Self::hello_to(dir, answer_within, credential.into(), CLIENT_HOOK)
    }

    /// Dials the socket of `dir` and says `hello` with `token`.
    fn hello_to(dir: &Path, answer_within: Duration, token: String, client: &str) -> Result<HostClient, ClientError> {
        let (stream, answer_within) = dial(dir, answer_within)?;
        Self::over(Box::new(Shared(stream.clone())), Box::new(Shared(stream)), Box::new(()), token, answer_within, client)
    }

    /// Signs the nonce of the hello with `key`, when the host asks for a proof.
    pub fn prove(&mut self, key: &crate::host_proto::proof::DesktopKey) {
        let Some(nonce) = self.hello.nonce.clone().filter(|_| self.hello.caps.iter().any(|c| c == CAP_DESKTOP_PROOF)) else { return };
        let p = DesktopProve { public_key: key.public(), signature: key.sign(&nonce), label: crate::host_proto::proof::label() };
        self.proof = match self.call::<DesktopProveOk>(Command::DesktopProve(p)) {
            Ok(DesktopProveOk { accepted: true }) => Proof::Accepted,
            Ok(_) => Proof::Waiting,
            Err(ClientError::Failed(e)) => Proof::Failed(e.message),
            Err(e) => Proof::Failed(format!("{e:?}")),
        };
    }

    /// A client over any pair of byte streams (the local socket, or the stdio of an `ssh ... iketerm-host proxy`): says `hello` with `token`
    /// (empty over SSH: the proxy puts the host's in), reads the answer within `answer_within`, then reads pushes and answers on a thread.
    /// `guard` is dropped with the client.
    pub(crate) fn over(
        mut reader: Box<dyn Read + Send>,
        writer: Box<dyn Write + Send>,
        guard: Box<dyn Send + Sync>,
        token: String,
        answer_within: Duration,
        client: &str,
    ) -> Result<HostClient, ClientError> {
        let hello = Request { id: 1, cmd: Command::Hello(Hello { proto: PROTO, token, client: client.into(), version: env!("CARGO_PKG_VERSION").into() }) };
        let hello = encode(&Frame::Req(hello)).map_err(|e| ClientError::Io(e.to_string()))?;
        let (tx, rx) = mpsc::channel();
        let (ev_tx, events) = mpsc::channel();
        let pending: Pending = Arc::new(Mutex::new(HashMap::new()));
        let closed = Arc::new(AtomicBool::new(false));
        let send = write_thread(writer, pending.clone(), closed.clone());
        let _ = send.send(hello);
        let (p, ended) = (pending.clone(), closed.clone());
        std::thread::spawn(move || {
            let first = read_frame(&mut reader);
            let accepted = matches!(&first, Ok(Some(Frame::Res(r))) if r.ok);
            let heard = tx.send(first).is_ok();
            // a refused hello is the end of this connection, and so is one that came after the caller gave up (nobody holds this client then)
            if !accepted || !heard {
                return;
            }
            while let Ok(Some(frame)) = read_frame(&mut reader) {
                match frame {
                    Frame::Res(r) => {
                        if let Some(tx) = p.lock().unwrap().remove(&r.id) {
                            let _ = tx.send(r);
                        }
                    }
                    Frame::Evt(e) => {
                        let _ = ev_tx.send(e);
                    }
                    Frame::Req(_) => break,
                }
            }
            // the connection ended: nothing more is written, and every command still waiting is answered by the channel closing
            ended.store(true, Ordering::SeqCst);
            p.lock().unwrap().clear();
        });
        // every failure from here on ends the writer: a hello still queued, with its token, is not sent later
        let hello = (|| -> Result<HelloOk, ClientError> {
            let reply = match rx.recv_timeout(answer_within) {
                Ok(Ok(Some(Frame::Res(r)))) => r,
                Ok(Ok(_)) => return Err(ClientError::Io("the host did not answer the hello".into())),
                Ok(Err(e)) => return Err(ClientError::Io(e.to_string())),
                Err(_) => return Err(ClientError::Io(NOT_IN_TIME.into())),
            };
            if !reply.ok {
                return Err(ClientError::Rejected(reply.error.unwrap_or(ErrorBody { code: ErrorCode::Internal, message: "refused".into(), host_proto: None })));
            }
            let hello: HelloOk = serde_json::from_value(reply.data.unwrap_or_default()).map_err(|e| ClientError::Io(e.to_string()))?;
            Ok(hello)
        })()
        .inspect_err(|_| closed.store(true, Ordering::SeqCst))?;
        Ok(HostClient { send, closed, pending, next_id: AtomicU64::new(2), events: Mutex::new(events), hello, proof: Proof::NotAsked, _guard: guard })
    }

    /// The next pushed event. `Disconnected` means the connection to the host is gone. One reader at a time.
    pub fn recv_event(&self, timeout: Duration) -> Result<Event, mpsc::RecvTimeoutError> {
        match self.events.lock().unwrap().recv_timeout(timeout) {
            // a write failed: the connection is gone, though the reader has not seen it
            Err(mpsc::RecvTimeoutError::Timeout) if self.closed.load(Ordering::SeqCst) => Err(mpsc::RecvTimeoutError::Disconnected),
            other => other,
        }
    }

    /// One command and its answer. Waits up to 20 seconds.
    pub fn request(&self, cmd: Command) -> Result<Response, ClientError> {
        self.request_within(cmd, Duration::from_secs(20))
    }

    /// `request`, waiting up to `wait`: for the few commands that run programs of their own for minutes, such as a pull request's push.
    pub fn request_within(&self, cmd: Command, wait: Duration) -> Result<Response, ClientError> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let frame = encode(&Frame::Req(Request { id, cmd })).map_err(|e| ClientError::Io(e.to_string()))?;
        let (tx, rx) = mpsc::channel();
        self.pending.lock().unwrap().insert(id, tx);
        let gone = || ClientError::Io("no answer from the host".into());
        self.send.send(frame).map_err(|_| gone())?;
        rx.recv_timeout(wait).map_err(|_| gone())
    }

    /// `request`, with an error answer turned into `Failed` and the data read as `T`.
    pub fn call<T: DeserializeOwned>(&self, cmd: Command) -> Result<T, ClientError> {
        self.call_within(cmd, Duration::from_secs(20))
    }

    /// `call`, waiting up to `wait`.
    pub fn call_within<T: DeserializeOwned>(&self, cmd: Command, wait: Duration) -> Result<T, ClientError> {
        let r = self.request_within(cmd, wait)?;
        if !r.ok {
            return Err(ClientError::Failed(r.error.unwrap_or(ErrorBody { code: ErrorCode::Internal, message: "failed".into(), host_proto: None })));
        }
        serde_json::from_value(r.data.unwrap_or_default()).map_err(|e| ClientError::Io(e.to_string()))
    }
}

/// A connection to the host of `dir`, and what is left of `within` for the hello: one limit for both.
fn dial(dir: &Path, within: Duration) -> Result<(Arc<Stream>, Duration), ClientError> {
    let began = Instant::now();
    let stream = transport::connect_within(dir, within).map_err(|e| ClientError::NoHost(e.to_string()))?;
    Ok((Arc::new(stream), within.saturating_sub(began.elapsed())))
}

const NOT_IN_TIME: &str = "the host did not answer the hello in time";

/// How long a start may take (IKE-366): one limit for every hello `ensure_host` makes, so a start that is only slow succeeds.
pub const START_BUDGET: Duration = Duration::from_secs(30);

fn left(deadline: Instant) -> Duration {
    deadline.saturating_duration_since(Instant::now())
}

/// True when no host answers in `dir` within a few seconds. A hello that ran out of `deadline` reads as true too: the caller looks at
/// the time before it starts anything.
fn wait_gone(dir: &Path, deadline: Instant) -> bool {
    let end = deadline.min(Instant::now() + Duration::from_secs(5));
    while Instant::now() < end {
        std::thread::sleep(Duration::from_millis(100));
        if matches!(HostClient::connect_within(dir, left(deadline)), Err(ClientError::NoHost(_)) | Err(ClientError::Io(_))) {
            return true;
        }
    }
    false
}

/// Gives a host that refused our protocol a few seconds to end. It stays (with sessions, or an older build that does not end): the refusal stands.
pub(crate) fn wait_until_gone(dir: &Path, refusal: ErrorBody, deadline: Instant) -> Result<(), ClientError> {
    // with no time left the refusal stands: it is the reason, and no new host would be heard
    if wait_gone(dir, deadline) && !left(deadline).is_zero() { Ok(()) } else { Err(ClientError::Rejected(refusal)) }
}

/// The reason a host could not start: what the connect said, and the last line the host wrote to `host.log` when it was the host that said why
/// (`host: cannot start: ...`).
fn start_failure(dir: &Path, e: ClientError, since: std::time::SystemTime) -> ClientError {
    // `host.log` only grows: a line from an earlier start is not the reason for this one, so the file must have been written since the start.
    let fresh = std::fs::metadata(dir.join("host.log")).and_then(|m| m.modified()).is_ok_and(|m| m + Duration::from_secs(1) >= since);
    let said = fresh.then_some(()).and_then(|_| std::fs::read_to_string(dir.join("host.log")).ok()).and_then(|t| t.lines().rev().find(|l| !l.trim().is_empty()).map(str::to_string)).filter(|l| l.starts_with("host:"));
    match (e, said) {
        (ClientError::NoHost(m), Some(l)) => ClientError::NoHost(format!("{l} ({m})")),
        (ClientError::Io(m), Some(l)) => ClientError::Io(format!("{l} ({m})")),
        (e, _) => e,
    }
}

/// A client of the host of `dir`; starts one (`exe --host --data-dir dir`, detached) when none answers. Two Desktops starting at once
/// is fine: the host's lock lets one win, and both connect to it.
///
/// A host of this protocol from before runtimes (an earlier release left it running) has nothing to offer the runtime commands. When it runs no
/// session it is asked to end and a new one takes its place; with sessions it is joined as it is, and the Tasks stay off until it is gone.
pub fn ensure_host(dir: &Path, exe: &Path) -> Result<HostClient, ClientError> {
    ensure_host_within(dir, exe, START_BUDGET)
}

/// `ensure_host` with `budget` for all of it: a host that has not answered when it ends is a failure, and no other is started beside it.
/// A started process that ends before anyone answers fails the start at once. Exit code 3 is not that: another host holds `host.lock`.
pub fn ensure_host_within(dir: &Path, exe: &Path, budget: Duration) -> Result<HostClient, ClientError> {
    let deadline = Instant::now() + budget;
    let connect = || HostClient::connect_within(dir, left(deadline));
    match connect() {
        Ok(c) if c.hello.caps.iter().any(|x| x == CAP_RUNTIME) || c.hello.sessions.iter().any(|s| s.observed != Observed::Exited) => return Ok(c),
        Ok(old) => {
            let _ = old.request_within(Command::Shutdown(Shutdown { mode: ShutdownMode::Graceful }), left(deadline));
            drop(old);
            // another Desktop may still be connected: then it stays, and is joined as it is
            if !wait_gone(dir, deadline) {
                return connect();
            }
        }
        Err(ClientError::NoHost(_)) | Err(ClientError::Io(_)) => {}
        // A host of another protocol with nothing to run ends once it has heard from us (see `serve`): wait for that, then start our own.
        Err(ClientError::Rejected(e)) if e.code == ErrorCode::ProtoMismatch => wait_until_gone(dir, e, deadline)?,
        Err(other) => return Err(other),
    }
    // out of time: whatever took the connection may still be a live host
    if left(deadline).is_zero() {
        return Err(ClientError::Io(NOT_IN_TIME.into()));
    }
    // the Desktop of this data folder is the host's first, before anyone else can connect to it (in place of handing the key on stdin)
    if let Ok(Some(key)) = crate::host_proto::proof::DesktopKey::load(dir, "local") {
        let _ = super::desktops::register_first(dir, &key.public(), &crate::host_proto::proof::label());
    }
    let started = std::time::SystemTime::now();
    let cmd = detach::host_command(exe, dir).map_err(|e| ClientError::Io(e.to_string()))?;
    let exited = detach::spawn_detached(cmd).map_err(|e| ClientError::Io(e.to_string()))?;
    loop {
        // read before the connect: a host that answered and ended meanwhile is still heard
        let gave_up = matches!(exited.try_recv(), Ok(code) if code != Some(3));
        match connect() {
            Ok(c) => return Ok(c),
            Err(ClientError::Rejected(e)) => return Err(ClientError::Rejected(e)),
            Err(e) if gave_up || left(deadline).is_zero() => return Err(start_failure(dir, e, started)),
            Err(_) => std::thread::sleep(Duration::from_millis(100).min(left(deadline))),
        }
    }
}
