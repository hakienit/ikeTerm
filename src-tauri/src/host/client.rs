//! A client of the host: the Desktop's side (W5 builds on it), and what the tests speak through.
use super::{detach, transport};
use crate::host_proto::auth::read_host_info;
use crate::host_proto::*;
use interprocess::local_socket::Stream;
use serde::de::DeserializeOwned;
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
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
    stream: Arc<Stream>,
    /// Whole frames only: one writer at a time.
    write: Mutex<()>,
    pending: Pending,
    next_id: AtomicU64,
    /// Everything the host pushes: output, exits, state changes, `host stopping`. Read through `recv_event`.
    events: Mutex<Receiver<Event>>,
    pub hello: HelloOk,
}

impl HostClient {
    /// Connects to the host of `dir` and says `hello` with the token in its `host.json`.
    pub fn connect(dir: &Path) -> Result<HostClient, ClientError> {
        let info = read_host_info(dir).ok_or_else(|| ClientError::NoHost("no host.json".into()))?;
        let stream = transport::connect(dir).map_err(|e| ClientError::NoHost(e.to_string()))?;
        let stream = Arc::new(stream);
        let hello = Request { id: 1, cmd: Command::Hello(Hello { proto: PROTO, token: info.token, client: "desktop".into(), version: env!("CARGO_PKG_VERSION").into() }) };
        write_frame(&mut &*stream, &Frame::Req(hello)).map_err(|e| ClientError::Io(e.to_string()))?;
        let reply = match read_frame(&mut &*stream) {
            Ok(Some(Frame::Res(r))) => r,
            Ok(_) => return Err(ClientError::Io("the host did not answer the hello".into())),
            Err(e) => return Err(ClientError::Io(e.to_string())),
        };
        if !reply.ok {
            return Err(ClientError::Rejected(reply.error.unwrap_or(ErrorBody { code: ErrorCode::Internal, message: "refused".into(), host_proto: None })));
        }
        let hello: HelloOk = serde_json::from_value(reply.data.unwrap_or_default()).map_err(|e| ClientError::Io(e.to_string()))?;
        let (ev_tx, events) = mpsc::channel();
        let pending: Pending = Arc::new(Mutex::new(HashMap::new()));
        let p = pending.clone();
        let reading = stream.clone();
        std::thread::spawn(move || {
            while let Ok(Some(frame)) = read_frame(&mut &*reading) {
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
            // the connection ended: every command still waiting is answered by the channel closing
            p.lock().unwrap().clear();
        });
        Ok(HostClient { stream, write: Mutex::new(()), pending, next_id: AtomicU64::new(2), events: Mutex::new(events), hello })
    }

    /// The next pushed event. `Disconnected` means the connection to the host is gone. One reader at a time.
    pub fn recv_event(&self, timeout: Duration) -> Result<Event, mpsc::RecvTimeoutError> {
        self.events.lock().unwrap().recv_timeout(timeout)
    }

    /// One command and its answer. Waits up to 20 seconds.
    pub fn request(&self, cmd: Command) -> Result<Response, ClientError> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        self.pending.lock().unwrap().insert(id, tx);
        {
            let _one_at_a_time = self.write.lock().unwrap();
            write_frame(&mut &*self.stream, &Frame::Req(Request { id, cmd }))
        }.map_err(|e| ClientError::Io(e.to_string()))?;
        rx.recv_timeout(Duration::from_secs(20)).map_err(|_| ClientError::Io("no answer from the host".into()))
    }

    /// `request`, with an error answer turned into `Failed` and the data read as `T`.
    pub fn call<T: DeserializeOwned>(&self, cmd: Command) -> Result<T, ClientError> {
        let r = self.request(cmd)?;
        if !r.ok {
            return Err(ClientError::Failed(r.error.unwrap_or(ErrorBody { code: ErrorCode::Internal, message: "failed".into(), host_proto: None })));
        }
        serde_json::from_value(r.data.unwrap_or_default()).map_err(|e| ClientError::Io(e.to_string()))
    }
}

/// A client of the host of `dir`; starts one (`exe --host --data-dir dir`, detached) when none answers. Two Desktops starting at once
/// is fine: the host's lock lets one win, and both connect to it.
/// Gives a host that refused our protocol a few seconds to end. It stays (with sessions, or an older build that does not end): the refusal stands.
fn wait_until_gone(dir: &Path, refusal: ErrorBody) -> Result<(), ClientError> {
    let end = Instant::now() + Duration::from_secs(5);
    while Instant::now() < end {
        std::thread::sleep(Duration::from_millis(100));
        match HostClient::connect(dir) {
            Err(ClientError::NoHost(_)) | Err(ClientError::Io(_)) => return Ok(()),
            _ => {}
        }
    }
    Err(ClientError::Rejected(refusal))
}

pub fn ensure_host(dir: &Path, exe: &Path) -> Result<HostClient, ClientError> {
    match HostClient::connect(dir) {
        Ok(c) => return Ok(c),
        Err(ClientError::NoHost(_)) | Err(ClientError::Io(_)) => {}
        // A host of another protocol with nothing to run ends once it has heard from us (see `serve`): wait for that, then start our own.
        Err(ClientError::Rejected(e)) if e.code == ErrorCode::ProtoMismatch => wait_until_gone(dir, e)?,
        Err(other) => return Err(other),
    }
    let cmd = detach::host_command(exe, dir).map_err(|e| ClientError::Io(e.to_string()))?;
    detach::spawn_detached(cmd).map_err(|e| ClientError::Io(e.to_string()))?;
    let end = Instant::now() + Duration::from_secs(10);
    loop {
        match HostClient::connect(dir) {
            Ok(c) => return Ok(c),
            Err(ClientError::Rejected(e)) => return Err(ClientError::Rejected(e)),
            Err(e) if Instant::now() >= end => return Err(e),
            Err(_) => std::thread::sleep(Duration::from_millis(100)),
        }
    }
}
