//! The local HTTP API (Phase 7, docs/p7-api-spec.md; Linear IKE-182): a script on this machine reads how things stand and asks for Tasks and
//! runs, which wait for the user. Only the host of this machine opens it, on 127.0.0.1, once it has a token.
//!
//! The server is std only: one thread per connection, at most `CONNS_MAX` at once, `Connection: close` always. What it reads is bounded by
//! the bytes that came, not by what a header claims, and every connection has a deadline. Nothing here may panic: a release build aborts.
use super::{err, from_store, StartError, Tasks};
use crate::host::store::{Decider, AGENT_PREFIX, MONITOR_PREFIX, PHONE_TOKEN, PHONE_WEB_PREFIX};
use crate::host_proto::*;
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// The port tried first; another free one when it is taken (a second ikeTerm, a dev build). Tests always take a free one.
#[cfg(not(test))]
const PORT: u16 = 47821;
#[cfg(test)]
const PORT: u16 = 0;
pub(super) const CONNS_MAX: usize = 16;
const HEAD_MAX: usize = 8 * 1024;
const BODY_MAX: usize = 64 * 1024;
/// How long one read may wait, and how long a whole request may take to come.
#[cfg(not(test))]
pub(super) const READ_WAIT: Duration = Duration::from_secs(5);
#[cfg(not(test))]
pub(super) const REQUEST_TIME: Duration = Duration::from_secs(10);
#[cfg(test)]
pub(super) const READ_WAIT: Duration = Duration::from_millis(500);
#[cfg(test)]
pub(super) const REQUEST_TIME: Duration = Duration::from_secs(1);
/// Requests of one token that may wait for the user at once.
const PENDING_MAX: usize = 20;
const TITLE_MAX: usize = 200;
const NAME_MAX: usize = 100;
/// The characters of each text of a request in a list.
const LIST_TEXT: usize = 300;

#[derive(Default)]
pub(super) struct Api {
    /// Set by the host of this machine only (`iketerm --host`).
    on: AtomicBool,
    port: Mutex<Option<u16>>,
    stop: Arc<AtomicBool>,
    /// Calls with no valid token: counted, not logged one by one (any process here may send many).
    unauthorized: AtomicU64,
}

pub(super) struct HttpRequest {
    pub(super) method: String,
    pub(super) path: String,
    /// What follows `?` in the request line, as it came.
    pub(super) query: String,
    pub(super) auth: Option<String>,
    /// A webhook's signature: GitHub's `X-Hub-Signature-256`, Linear's `Linear-Signature` (IKE-200).
    pub(super) hub_signature: Option<String>,
    pub(super) linear_signature: Option<String>,
    pub(super) body: Vec<u8>,
}

/// The headers a server checks before it reads a body.
pub(super) struct Head<'a> {
    pub(super) host: Option<&'a str>,
    pub(super) origin: Option<&'a str>,
}

pub(super) type Reply = (u16, Value);

pub(super) fn fail(status: u16, message: impl Into<String>) -> Reply {
    (status, json!({ "error": message.into() }))
}

pub(super) fn status_of(e: &ErrorBody) -> u16 {
    match e.code {
        ErrorCode::NotFound => 404,
        ErrorCode::InvalidArgs | ErrorCode::Exists => 400,
        ErrorCode::Forbidden => 403,
        _ => 500,
    }
}

pub(super) fn sha256_hex(s: &str) -> String {
    <sha2::Sha256 as sha2::Digest>::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// Reads one request: the head up to `HEAD_MAX`, then a body of `Content-Length` up to `BODY_MAX`, all before `deadline`. `check` sees the
/// headers before any of the body is read.
pub(super) fn read_request(s: &mut impl Read, deadline: Instant, check: impl Fn(&Head) -> Result<(), Reply>) -> Result<HttpRequest, Reply> {
    read_request_max(s, deadline, BODY_MAX, check)
}

/// `read_request` with a body of up to `body_max`: a webhook's payload is signed whole, so it is read whole or refused.
pub(super) fn read_request_max(s: &mut impl Read, deadline: Instant, body_max: usize, check: impl Fn(&Head) -> Result<(), Reply>) -> Result<HttpRequest, Reply> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    let mut more = |buf: &mut Vec<u8>| -> Result<(), Reply> {
        if Instant::now() > deadline {
            return Err(fail(408, "the request took too long"));
        }
        match s.read(&mut chunk) {
            Ok(0) => Err(fail(400, "the request ended early")),
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                Ok(())
            }
            Err(_) => Err(fail(408, "the request took too long")),
        }
    };
    let end = loop {
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i;
        }
        if buf.len() > HEAD_MAX {
            return Err(fail(431, "the headers are too large"));
        }
        more(&mut buf)?;
    };
    if end > HEAD_MAX {
        return Err(fail(431, "the headers are too large"));
    }
    let head = std::str::from_utf8(&buf[..end]).map_err(|_| fail(400, "the headers are not text"))?;
    let mut lines = head.split("\r\n");
    let line: Vec<&str> = lines.next().unwrap_or_default().split(' ').collect();
    let [method, path, version] = line[..] else { return Err(fail(400, "a bad request line")) };
    if !version.starts_with("HTTP/1.") || !path.starts_with('/') {
        return Err(fail(400, "a bad request line"));
    }
    let (method, (path, query)) = (method.to_string(), path.split_once('?').unwrap_or((path, "")));
    let (path, query) = (path.to_string(), query.to_string());
    let (mut host, mut origin, mut auth, mut length) = (None::<String>, None::<String>, None::<String>, 0usize);
    let (mut hub_signature, mut linear_signature) = (None::<String>, None::<String>);
    for l in lines {
        let Some((k, v)) = l.split_once(':') else { return Err(fail(400, "a bad header")) };
        let v = v.trim();
        match k.trim().to_ascii_lowercase().as_str() {
            "origin" => origin = Some(v.to_string()),
            "transfer-encoding" => return Err(fail(400, "send the body with Content-Length")),
            "host" => host = Some(v.to_string()),
            "authorization" => auth = Some(v.to_string()),
            "x-hub-signature-256" => hub_signature = Some(v.to_string()),
            "linear-signature" => linear_signature = Some(v.to_string()),
            "content-length" => length = v.parse().map_err(|_| fail(400, "a bad Content-Length"))?,
            _ => {}
        }
    }
    check(&Head { host: host.as_deref(), origin: origin.as_deref() })?;
    if length > body_max {
        return Err(fail(413, format!("the body is larger than {} KiB", body_max / 1024)));
    }
    let mut body = buf.split_off(end + 4);
    while body.len() < length {
        more(&mut body)?;
    }
    body.truncate(length);
    Ok(HttpRequest { method, path, query, auth, hub_signature, linear_signature, body })
}

pub(super) fn write_reply(s: &mut impl Write, (status, body): Reply) {
    write_bytes(s, status, "application/json", "", body.to_string().as_bytes());
}

/// One response, `Connection: close`. `extra` is more header lines, each ending in CRLF.
pub(super) fn write_bytes(s: &mut impl Write, status: u16, content_type: &str, extra: &str, body: &[u8]) {
    let reason = match status {
        200 => "OK",
        202 => "Accepted",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        409 => "Conflict",
        408 => "Request Timeout",
        413 => "Content Too Large",
        423 => "Locked",
        429 => "Too Many Requests",
        431 => "Request Header Fields Too Large",
        503 => "Service Unavailable",
        _ => "Internal Server Error",
    };
    let _ = write!(s, "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\n{extra}Connection: close\r\n\r\n", body.len());
    let _ = s.write_all(body);
    let _ = s.flush();
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TaskAsk {
    title: String,
    prompt: String,
    cwd: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RunAsk {
    workflow: String,
    task: String,
    #[serde(default)]
    ticket: String,
    cwd: String,
}

fn check_text(what: &str, s: &str, max: usize) -> Result<(), Reply> {
    if s.trim().is_empty() || s.len() > max {
        return Err(fail(400, format!("{what} must be given, at most {max} bytes")));
    }
    Ok(())
}

/// The folder of a proposal: absolute and on this machine, by its text alone, so nothing is read and a mapped drive passes (IKE-374).
fn check_cwd(cwd: &str) -> Result<(), Reply> {
    check_text("cwd", cwd, super::super::store::PATH_MAX)?;
    if !crate::host::repoid::path_ok(cwd) {
        return Err(fail(400, "cwd must be an absolute path on this machine, not a network path"));
    }
    Ok(())
}

/// A run as the API shows it: no trace, no settings, no stages (what agents said stays in the app).
pub(super) fn run_summary(r: &WorkflowRun) -> Value {
    json!({ "id": r.id, "workflowId": r.workflow_id, "name": r.name, "state": r.state, "createdAt": r.created_at, "endedAt": r.ended_at, "progress": r.progress })
}

/// What the caller still sends (a body refused unread) is read off before the close: a close with bytes unread resets the connection, and
/// the caller could lose the reply.
pub(super) fn drain(s: &mut TcpStream) {
    let _ = s.shutdown(std::net::Shutdown::Write);
    let _ = s.set_read_timeout(Some(Duration::from_millis(200)));
    let (end, mut sink) = (Instant::now() + Duration::from_millis(500), [0u8; 4096]);
    while Instant::now() < end && matches!(s.read(&mut sink), Ok(n) if n > 0) {}
}

impl Tasks {
    /// Opens the API for this host (the host of this machine): now if a token exists, else when the first is made.
    pub fn api_enable(&self) {
        self.api.on.store(true, Ordering::Relaxed);
        if self.store.api_tokens().is_ok_and(|t| !t.is_empty()) {
            let _ = self.api_listen();
        }
    }

    /// At start: what a host that stopped left half done is failed, and its `api.json` goes.
    pub fn api_reconcile(&self) {
        let _ = self.store.api_reconcile();
        let _ = std::fs::remove_file(self.store.dir().join("api.json"));
    }

    pub fn api_on(&self) -> bool {
        self.api.on.load(Ordering::Relaxed)
    }

    /// The host is ending: the listener stops and `api.json` goes.
    pub fn api_stop(&self) {
        self.api.stop.store(true, Ordering::Relaxed);
        let _ = std::fs::remove_file(self.store.dir().join("api.json"));
    }

    fn api_listen(&self) -> Result<(), ErrorBody> {
        let mut port = self.api.port.lock().unwrap();
        if port.is_some() {
            return Ok(());
        }
        let listener = TcpListener::bind(("127.0.0.1", PORT)).or_else(|_| TcpListener::bind(("127.0.0.1", 0))).map_err(|e| err(ErrorCode::Internal, format!("the API cannot listen: {e}")))?;
        let bound = listener.local_addr().map_err(|e| err(ErrorCode::Internal, e.to_string()))?.port();
        listener.set_nonblocking(true).map_err(|e| err(ErrorCode::Internal, e.to_string()))?;
        crate::host::owner_only::write(&self.store.dir().join("api.json"), json!({ "port": bound }).to_string()).map_err(|e| err(ErrorCode::Internal, format!("api.json: {e}")))?;
        *port = Some(bound);
        let _ = self.log.append(None, "api.listening", json!({ "port": bound }));
        let (me, stop) = (self.me.clone(), self.api.stop.clone());
        let conns = Arc::new(AtomicUsize::new(0));
        std::thread::spawn(move || {
            while !stop.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((s, _)) => {
                        let Some(t) = me.upgrade() else { break };
                        if conns.fetch_add(1, Ordering::Relaxed) >= CONNS_MAX {
                            conns.fetch_sub(1, Ordering::Relaxed);
                            continue; // dropped: the caller sees the connection close
                        }
                        let conns = conns.clone();
                        std::thread::spawn(move || {
                            t.api_serve(s, bound);
                            conns.fetch_sub(1, Ordering::Relaxed);
                        });
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(20)),
                    Err(_) => std::thread::sleep(Duration::from_millis(200)),
                }
            }
        });
        Ok(())
    }

    fn api_serve(&self, mut s: TcpStream, port: u16) {
        // accepted from a non-blocking listener: may come out non-blocking (BSD and macOS)
        let _ = s.set_nonblocking(false);
        let _ = s.set_read_timeout(Some(READ_WAIT));
        let _ = s.set_write_timeout(Some(READ_WAIT));
        let check = |h: &Head| {
            // a browser says where the page came from: no page may call this API
            if h.origin.is_some() {
                return Err(fail(403, "requests from a browser are refused"));
            }
            // another name than this machine's: a page of a site whose name was pointed at 127.0.0.1 (DNS rebinding)
            if h.host != Some(&format!("127.0.0.1:{port}")) && h.host != Some(&format!("localhost:{port}")) {
                return Err(fail(403, "the Host header must be 127.0.0.1 or localhost with the port"));
            }
            Ok(())
        };
        let reply = match read_request(&mut s, Instant::now() + REQUEST_TIME, check) {
            Ok(req) => self.api_call(&req),
            Err(r) => r,
        };
        write_reply(&mut s, reply);
        drain(&mut s);
    }


    fn api_call(&self, req: &HttpRequest) -> Reply {
        let token = match req.auth.as_deref().and_then(|a| a.strip_prefix("Bearer ")).filter(|t| t.starts_with("ikt_")) {
            Some(secret) => self.store.api_token_use(&sha256_hex(secret)).ok().flatten(),
            None => None,
        };
        let Some(token) = token else {
            self.api.unauthorized.fetch_add(1, Ordering::Relaxed);
            return fail(401, "a valid token is needed: Authorization: Bearer ikt_...");
        };
        let reply = self.api_route(&token, req).unwrap_or_else(|r| r);
        let _ = self.log.append(None, "api.call", json!({ "token": token.id, "method": req.method, "path": req.path, "status": reply.0 }));
        reply
    }

    fn api_route(&self, token: &ApiToken, req: &HttpRequest) -> Result<Reply, Reply> {
        let scope = |s: &str| if token.scopes.iter().any(|x| x == s) { Ok(()) } else { Err(fail(403, format!("this token has no scope {s}"))) };
        let parts: Vec<&str> = req.path.trim_end_matches('/').split('/').skip(1).collect();
        let e = |e: ErrorBody| fail(status_of(&e), e.message);
        match (req.method.as_str(), parts.as_slice()) {
            ("GET", ["v1", "workflows"]) => {
                scope("read")?;
                let l = self.workflow_list_held().map_err(e)?;
                Ok((200, json!({ "workflows": l.iter().map(|w| json!({ "id": w.id, "name": w.name, "description": w.description, "extension": w.extension })).collect::<Vec<_>>() })))
            }
            ("GET", ["v1", "runs"]) => {
                scope("read")?;
                let l = self.wfrun_list(&WfRunList::default()).map_err(e)?;
                Ok((200, json!({ "runs": l.iter().map(run_summary).collect::<Vec<_>>() })))
            }
            ("GET", ["v1", "runs", id]) => {
                scope("read")?;
                Ok((200, json!({ "run": run_summary(&self.wfrun_get(id).map_err(e)?) })))
            }
            ("GET", ["v1", "tasks"]) => {
                scope("read")?;
                let l = self.list(&TaskList { observed: None, limit: Some(50), before: None }).map_err(e)?;
                let title = self.titles_out();
                Ok((200, json!({ "tasks": l.iter().map(|t| json!({ "id": t.id, "title": title(t), "state": t.observed, "createdAt": t.created_at })).collect::<Vec<_>>() })))
            }
            ("POST", ["v1", "tasks"]) => {
                scope("task")?;
                let a: TaskAsk = serde_json::from_slice(&req.body).map_err(|x| fail(400, format!("the body: {x}")))?;
                check_text("title", &a.title, TITLE_MAX)?;
                check_text("prompt", &a.prompt, super::super::store::PROMPT_MAX)?;
                check_cwd(&a.cwd)?;
                self.api_ask(token, "task", json!({ "title": a.title, "prompt": a.prompt, "cwd": a.cwd }))
            }
            ("POST", ["v1", "runs"]) => {
                scope("run")?;
                let a: RunAsk = serde_json::from_slice(&req.body).map_err(|x| fail(400, format!("the body: {x}")))?;
                check_text("task", &a.task, super::engine::TASK_MAX)?;
                if a.ticket.len() > TITLE_MAX {
                    return Err(fail(400, format!("ticket: at most {TITLE_MAX} bytes")));
                }
                check_cwd(&a.cwd)?;
                self.workflow_held(&a.workflow).map_err(e)?;
                self.api_ask(token, "run", json!({ "workflow": a.workflow, "task": a.task, "ticket": a.ticket, "cwd": a.cwd }))
            }
            ("GET", ["v1", "requests", id]) => match self.store.api_request(id).map_err(|x| e(from_store(x)))? {
                Some(r) if r.token_id == token.id => Ok((200, json!({ "request": r }))),
                _ => Err(fail(404, format!("no request {id}"))),
            },
            _ => Err(fail(404, "no such path")),
        }
    }

    fn api_ask(&self, token: &ApiToken, kind: &str, body: Value) -> Result<Reply, Reply> {
        let Some(r) = self.store.api_request_add(token, kind, &body, PENDING_MAX).map_err(|x| if from_store(x.clone()).code == ErrorCode::Internal { fail(500, x) } else { fail(401, x) })? else {
            return Err(fail(429, format!("this token has {PENDING_MAX} requests waiting for the user already")));
        };
        let _ = self.log.append(None, "api.requested", json!({ "request": r.id, "token": token.id, "kind": kind }));
        Ok((202, json!({ "request": r })))
    }

    /// The queue of proposals is every host's (IKE-207): an API token's, the phone's or a monitor's, decided from the Desktop.
    fn queue_desktop(client: &str) -> Result<(), ErrorBody> {
        if client != CLIENT_DESKTOP {
            return Err(err(ErrorCode::Forbidden, "proposals are decided from the Desktop"));
        }
        Ok(())
    }

    fn api_must_be_on(&self, client: &str) -> Result<(), ErrorBody> {
        if client != CLIENT_DESKTOP {
            return Err(err(ErrorCode::Forbidden, "the API is managed from the Desktop"));
        }
        if !self.api_on() {
            return Err(err(ErrorCode::InvalidArgs, "only the host of this machine opens the API"));
        }
        Ok(())
    }

    pub fn api_token_create(&self, a: &ApiTokenCreate, client: &str) -> Result<ApiTokenOk, ErrorBody> {
        self.api_must_be_on(client)?;
        let name = a.name.trim();
        if name.is_empty() || name.len() > NAME_MAX {
            return Err(err(ErrorCode::InvalidArgs, format!("a token needs a name of at most {NAME_MAX} bytes")));
        }
        let mut scopes: Vec<String> = API_SCOPES.iter().filter(|s| a.scopes.iter().any(|x| x == *s)).map(|s| s.to_string()).collect();
        scopes.dedup();
        if scopes.is_empty() || a.scopes.iter().any(|x| !API_SCOPES.contains(&x.as_str())) {
            return Err(err(ErrorCode::InvalidArgs, "scopes are some of read, task and run"));
        }
        let secret = format!("ikt_{}{}", auth::new_token().map_err(|e| err(ErrorCode::Internal, e))?, auth::new_token().map_err(|e| err(ErrorCode::Internal, e))?);
        let token = self.store.api_token_add(name, &sha256_hex(&secret), &scopes).map_err(from_store)?;
        let _ = self.log.append(None, "api.token_created", json!({ "token": token.id, "name": token.name, "scopes": token.scopes }));
        self.api_listen()?;
        Ok(ApiTokenOk { token, secret })
    }

    pub fn api_token_list(&self, client: &str) -> Result<ApiTokenListOk, ErrorBody> {
        self.api_must_be_on(client)?;
        Ok(ApiTokenListOk { tokens: self.store.api_tokens().map_err(from_store)?, port: *self.api.port.lock().unwrap() })
    }

    pub fn api_token_revoke(&self, id: &str, client: &str) -> Result<(), ErrorBody> {
        self.api_must_be_on(client)?;
        if !self.store.api_token_revoke(id).map_err(from_store)? {
            return Err(err(ErrorCode::NotFound, format!("no token {id}")));
        }
        let _ = self.log.append(None, "api.token_revoked", json!({ "token": id }));
        Ok(())
    }

    /// The newest 100 requests, each text of them cut to `LIST_TEXT` characters: a list is one frame (1 MiB), and JSON may write a byte
    /// as six. `api.request_get` has the whole of one.
    pub fn api_request_list(&self, a: &ApiRequestList, client: &str) -> Result<Vec<ApiRequest>, ErrorBody> {
        Self::queue_desktop(client)?;
        let mut list = self.store.api_requests(a.state.as_deref()).map_err(from_store)?;
        for r in &mut list {
            if let Some(body) = r.body.as_object_mut() {
                for v in body.values_mut() {
                    if let Some(s) = v.as_str().filter(|s| s.chars().count() > LIST_TEXT) {
                        *v = Value::String(format!("{}…", s.chars().take(LIST_TEXT).collect::<String>()));
                    }
                }
            }
        }
        Ok(list)
    }

    pub fn api_request_get(&self, id: &str, client: &str) -> Result<ApiRequest, ErrorBody> {
        Self::queue_desktop(client)?;
        self.api_request(id)
    }

    fn api_request(&self, id: &str) -> Result<ApiRequest, ErrorBody> {
        self.store.api_request(id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no request {id}")))
    }

    /// The queue a proposal waited in, as a Task or a run made from it keeps it (IKE-223): `monitor:<id>`, `phone-bot`,
    /// `phone-web:<device>`, `agent:<task id>` (a sub-task an agent proposed), or `api:<token name>` for a token of the local API.
    pub(super) fn origin_of(r: &ApiRequest) -> String {
        if r.token_id == PHONE_TOKEN || [MONITOR_PREFIX, PHONE_WEB_PREFIX, AGENT_PREFIX].iter().any(|p| r.token_id.starts_with(p)) {
            r.token_id.clone()
        } else {
            format!("api:{}", r.token_name)
        }
    }

    /// Approves a pending request once: a second approval, from this Desktop or another, finds it decided. The Task or the run is made from
    /// what the request holds. One that cannot be made leaves the request `failed`, with why.
    pub fn api_request_approve(&self, a: &ApiRequestApprove, client: &str) -> Result<ApiRequest, ErrorBody> {
        Self::queue_desktop(client)?;
        // a request never carries a Việc (V1-5): checked before the request is read or moved, so a refused approve leaves it as it was
        if a.run.as_ref().is_some_and(|r| r.item.is_some()) {
            return Err(err(ErrorCode::InvalidArgs, crate::lang::tr("một yêu cầu không mang Việc", "a request does not carry a Việc")));
        }
        // nor a workflow use (V2-4): refused with `Forbidden` before the request is read, so the request stays as it was
        if a.run.as_ref().is_some_and(|r| r.workflow_use.is_some()) {
            return Err(err(ErrorCode::Forbidden, crate::lang::tr("chỉ Desktop đã được chấp nhận mới chạy được từ một cách dùng quy trình", "only an accepted Desktop may start from a use")));
        }
        let r = self.api_request(&a.id)?;
        // a run runs as the user chose when approving: never on defaults nobody picked
        if r.kind == "run" && a.run.is_none() {
            return Err(err(ErrorCode::InvalidArgs, "a run is approved with how it runs (permissions, limits, model)"));
        }
        // an API request that waited since before its folder was checked as it came in (IKE-374): it keeps waiting, to be rejected
        if Self::origin_of(&r).starts_with("api:") && matches!(r.kind.as_str(), "task" | "run") && !crate::host::repoid::path_ok(r.body["cwd"].as_str().unwrap_or_default()) {
            return Err(err(ErrorCode::InvalidArgs, crate::lang::tr("thư mục của yêu cầu này không nằm trên máy (đường dẫn mạng): hãy từ chối yêu cầu", "the folder of this request is not on this machine (a network path): reject the request")));
        }
        // a request that will start a run waits when the record's key cannot be used (docs/v1-2-audit-spec.md 9.3): this is asked before the
        // request is consumed, never for the kinds that write no audited row
        // a sub-task of an agent writes the row of the definition it runs under (V2-2), so its key is asked now too
        if !matches!(r.kind.as_str(), "task" | "subtask" | "note") || (r.kind == "subtask" && !matches!(self.subtask_role(&r.body), Ok(None))) {
            self.audit_signer(crate::host::audit::Class::Refused)?;
        }
        if !self.store.api_request_move(&r.id, "pending", "approved", None, None).map_err(from_store)? {
            return Err(err(ErrorCode::Exists, format!("request {} is decided already", r.id)));
        }
        let field = |k: &str| r.body.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
        // the Desktop approved it (checked above); where it waited is kept with what is made
        let decider = Decider { by: client.into(), origin: Some(Self::origin_of(&r)) };
        let made = match r.kind.as_str() {
            "task" => self.create_by(&NewTask { title: field("title"), prompt: field("prompt"), cwd: field("cwd"), repo: None, legacy: None, grant: None }, &decider).map(|t| t.id).map_err(StartError::from),
            "subtask" => self.subtask_approve(&r, a.run.as_ref(), &decider),
            "note" => self.note_approve(&r).map_err(StartError::from),
            _ => {
                let Some(mut s) = a.run.clone() else { return Err(err(ErrorCode::Internal, "no run settings")) };
                (s.workflow, s.task, s.ticket, s.cwd) = (field("workflow"), field("task"), field("ticket"), field("cwd"));
                self.wfrun_start_by(&s, &decider).map(|run| run.id)
            }
        };
        match made {
            Ok(id) => {
                self.store.api_request_move(&r.id, "approved", "approved", Some(&id), None).map_err(from_store)?;
                let _ = self.log.append(None, "api.approved", json!({ "request": r.id, "made": id }));
                self.api_request(&r.id)
            }
            // refused as asked (the settings the user chose, a folder that is not there), because of an agent's definition (a paused agent, a
            // request over its ceiling), or with no place for its run (V3-4): it waits again, to approve otherwise or reject. Only a person approves again, so nothing loops by itself.
            Err(e) if e.code == ErrorCode::InvalidArgs || e.def.is_some() || e.hold.is_some() => {
                let _ = self.store.api_request_move(&r.id, "approved", "pending", None, Some(&e.message));
                // its token was revoked meanwhile: the revoke rejected what waited then, and this must not wait after it
                if self.store.request_owner_gone(&r.token_id) {
                    let _ = self.store.api_request_move(&r.id, "pending", "rejected", None, Some("the token was revoked"));
                }
                Err(e.into())
            }
            Err(e) => {
                let _ = self.store.api_request_move(&r.id, "approved", "failed", None, Some(&e.message));
                let _ = self.log.append(None, "api.failed", json!({ "request": r.id }));
                Err(e.into())
            }
        }
    }

    pub fn api_request_reject(&self, id: &str, client: &str) -> Result<ApiRequest, ErrorBody> {
        Self::queue_desktop(client)?;
        let r = self.api_request(id)?;
        if !self.store.api_request_move(&r.id, "pending", "rejected", None, None).map_err(from_store)? {
            return Err(err(ErrorCode::Exists, format!("request {} is decided already", r.id)));
        }
        let _ = self.log.append(None, "api.rejected", json!({ "request": r.id }));
        self.api_request(&r.id)
    }

    /// Calls refused for want of a valid token since the host started (tests).
    #[cfg(test)]
    pub fn api_unauthorized(&self) -> u64 {
        self.api.unauthorized.load(Ordering::Relaxed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::eventlog::EventLog;
    use crate::host::store::Store;
    use crate::host::{Host, NoObserver, RING_BYTES};

    /// AC174 (V2-5): the API has no field for the typed assignee of a Việc, so a body that sends one fails to decode, on a run and on a Task.
    #[test]
    fn an_api_run_body_with_a_typed_assignee_does_not_decode() {
        let run = |extra: &str| format!(r#"{{"workflow":"w","task":"t","cwd":"/x"{extra}}}"#);
        let task = |extra: &str| format!(r#"{{"title":"t","prompt":"p","cwd":"/x"{extra}}}"#);
        assert!(serde_json::from_slice::<RunAsk>(run("").as_bytes()).is_ok(), "the body without it decodes");
        assert!(serde_json::from_slice::<TaskAsk>(task("").as_bytes()).is_ok());
        for key in ["assigneeTarget", "assignee", "item"] {
            let extra = format!(r#","{key}":{{"kind":"agent","id":"dev"}}"#);
            assert!(serde_json::from_slice::<RunAsk>(run(&extra).as_bytes()).is_err(), "{key} on a run");
            assert!(serde_json::from_slice::<TaskAsk>(task(&extra).as_bytes()).is_err(), "{key} on a Task");
        }
    }

    /// What GET /v1/tasks and task.list say of one Task, with `read` as the reading of the saved values.
    fn titles(name: &str, title: &str, read: impl Fn() -> Result<crate::host::known::Values, crate::host::known::Unread> + Send + Sync + 'static) -> (String, String, String) {
        let (t, _log, d) = rig(name);
        t.records_knows(read);
        let task = t.create(&NewTask { title: title.into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
        t.api_enable();
        let secret = token(&t, &["read"]);
        let (code, body) = call(port(&t), "GET", "/v1/tasks", Some(&secret), None);
        assert_eq!(code, 200, "{body}");
        let own = t.list(&TaskList::default()).unwrap()[0].title.clone();
        t.api_stop();
        let _ = std::fs::remove_dir_all(&d);
        (body["tasks"][0]["title"].as_str().unwrap().to_string(), task.id, own)
    }

    #[test]
    fn a_title_leaves_for_the_api_filtered_and_is_the_id_when_nothing_can_be_shown() {
        let value = ["zq", "title", "canary", "7f3a"].join("-");
        let known = |v: &str| {
            let v = v.to_string();
            move || Ok([v.clone()].into_iter().collect())
        };
        let title = format!("say {value} now");
        let (said, _, own) = titles("title", &title, known(&value));
        assert_eq!((said.as_str(), own.as_str()), ("say *** now", title.as_str()), "task.list, the app's, is as it was");
        // saved values that cannot be read
        let (said, id, _) = titles("title-unread", &title, || Err(crate::host::known::Unread));
        assert_eq!(said, id);
        // a cut that leaves no word
        let (said, id, _) = titles("title-gone", &format!("{}{}", &value[..8], crate::host::runtime::CUT_MARK), known(&value));
        assert_eq!(said, id);
    }

    fn rig(name: &str) -> (Arc<Tasks>, Arc<EventLog>, std::path::PathBuf) {
        let d = std::env::temp_dir().join(format!("iketerm-api-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let log = EventLog::open(&d.join("events"), 1).unwrap();
        let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        (t, log, d)
    }

    fn token(t: &Tasks, scopes: &[&str]) -> String {
        t.api_token_create(&ApiTokenCreate { name: "bot".into(), scopes: scopes.iter().map(|s| s.to_string()).collect() }, CLIENT_DESKTOP).unwrap().secret
    }

    fn port(t: &Tasks) -> u16 {
        t.api_token_list(CLIENT_DESKTOP).unwrap().port.expect("listening")
    }

    /// Sends `raw` as it is and reads the reply to its end.
    fn send(port: u16, raw: &[u8]) -> (u16, Value) {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let _ = s.write_all(raw);
        let mut out = Vec::new();
        let _ = s.read_to_end(&mut out);
        let out = String::from_utf8_lossy(&out);
        let status = out.split(' ').nth(1).and_then(|x| x.parse().ok()).unwrap_or(0);
        (status, out.split_once("\r\n\r\n").and_then(|(_, b)| serde_json::from_str(b).ok()).unwrap_or(Value::Null))
    }

    fn call(port: u16, method: &str, path: &str, secret: Option<&str>, body: Option<Value>) -> (u16, Value) {
        let body = body.map(|b| b.to_string()).unwrap_or_default();
        let auth = secret.map(|s| format!("Authorization: Bearer {s}\r\n")).unwrap_or_default();
        send(port, format!("{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n{auth}Content-Length: {}\r\n\r\n{body}", body.len()).as_bytes())
    }

    /// What asks for a run by a workflow's id is told of a graph as of any workflow: its id, name and description.
    #[test]
    fn the_readers_that_ask_for_a_run_say_of_a_graph_its_name_and_nothing_of_its_stages() {
        let (t, _, d) = rig("graph-readers");
        let stage = |id: &str| json!({ "id": id, "name": id, "arrangement": "sequence", "mode": "auto", "steps": [{ "id": "a", "role": "dev", "task": "do the hidden step" }] });
        let mut second = stage("s2-hidden");
        second["condition"] = json!({ "fact": "check", "check": "lint-hidden", "is": "passed" });
        let graph: Workflow = serde_json::from_value(json!({ "id": "wf-g", "name": "Graph", "description": "about", "stages": [stage("s1-hidden"), second] })).unwrap();
        let role = Role { id: "dev".into(), name: "Dev".into(), instruction: "You write.".into(), ..Default::default() };
        t.workflow_put(&WorkflowPut { workflow: graph, roles: vec![role], seen: None }, None).unwrap();
        assert_eq!(t.graph_list().unwrap().len(), 1, "it is a graph");
        let nothing_more = |what: &str, said: String| assert!(!said.contains("hidden") && !said.contains("condition") && !said.contains("stages"), "{what}: {said}");

        t.api_enable();
        let secret = token(&t, &["read", "run"]);
        let p = port(&t);
        // the API names the extension of a workflow too, and a graph has none
        let (code, list) = call(p, "GET", "/v1/workflows", Some(&secret), None);
        assert_eq!((code, list), (200, json!({ "workflows": [{ "id": "wf-g", "name": "Graph", "description": "about", "extension": null }] })));
        assert_eq!(t.phone_snapshot(PHONE_TOKEN, &t.texts_out())["workflows"], json!([{ "id": "wf-g", "name": "Graph", "description": "about" }]), "the phone's snapshot");

        let asked = json!({ "workflow": "wf-g", "task": "ship it", "ticket": "", "cwd": d.to_string_lossy() });
        let (code, said) = call(p, "POST", "/v1/runs", Some(&secret), Some(asked.clone()));
        assert!((200..300).contains(&code), "{code} {said}");
        nothing_more("the API's run request", said.to_string());
        assert_eq!(t.api_request_list(&ApiRequestList::default(), CLIENT_DESKTOP).unwrap()[0].body, asked);

        t.phone_enable_host();
        let dirs = t.phone_profile_set(&PhoneProfile { dirs: vec![d.to_string_lossy().into()], ..Default::default() }, CLIENT_DESKTOP).unwrap().dirs;
        let action = json!([{ "type": "run", "workflow": "wf-g", "task": "ship it", "cwd": dirs[0] }]);
        let mut notes = vec![];
        let cards = t.phone_propose_noted(&action, &crate::host::store::Owner { id: PHONE_TOKEN, name: "bot" }, &mut notes);
        assert!(notes.iter().any(|n| n.contains("run of wf-g")), "it was proposed: {notes:?}");
        nothing_more("the bot's proposal", cards.iter().map(|c| c.text.as_str()).chain(notes.iter().map(String::as_str)).collect::<Vec<_>>().join("\n"));
        t.api_stop();
        let _ = std::fs::remove_dir_all(&d);
    }

    fn logged(log: &EventLog, kind: &str) -> usize {
        log.tail(0, 1000).iter().filter(|e| e["type"] == kind).count()
    }

    /// IKE-374: a network folder is refused as a proposal comes in and, for one that waited from before, as it is approved.
    #[test]
    fn a_network_folder_is_no_folder_of_a_proposal() {
        let (t, _, d) = rig("net-cwd");
        t.api_enable();
        let secret = token(&t, &["task", "run"]);
        let p = port(&t);
        for cwd in ["//srv/share/r", r"\\srv\share\r", r"\\?\UNC\srv\share\r"] {
            assert!(check_cwd(cwd).is_err(), "{cwd}");
            assert_eq!(call(p, "POST", "/v1/tasks", Some(&secret), Some(json!({ "title": "a", "prompt": "b", "cwd": cwd }))).0, 400, "{cwd}");
            assert_eq!(call(p, "POST", "/v1/runs", Some(&secret), Some(json!({ "workflow": "wf", "task": "t", "cwd": cwd }))).0, 400, "{cwd}");
        }
        assert_eq!(check_cwd(r"Z:\repo").is_ok(), cfg!(windows), "a mapped drive is a folder of this machine");
        let owner = t.store.api_tokens().unwrap().remove(0);
        for (kind, run) in [("task", None), ("run", Some(WfRunStart::default()))] {
            let body = json!({ "title": "a", "prompt": "b", "workflow": "wf", "task": "t", "ticket": "", "cwd": "//srv/share/r" });
            let r = t.store.api_request_add(&owner, kind, &body, PENDING_MAX).unwrap().unwrap();
            let e = t.api_request_approve(&ApiRequestApprove { id: r.id.clone(), run }, CLIENT_DESKTOP).unwrap_err();
            assert!(e.code == ErrorCode::InvalidArgs && (e.message.contains("mạng") || e.message.contains("network")), "{kind}: {e:?}");
            assert_eq!(t.store.api_request(&r.id).unwrap().unwrap().state, "pending", "{kind}: not consumed");
        }
        assert!(t.list(&TaskList::default()).unwrap().is_empty(), "nothing made");
        t.api_stop();
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_host_that_opens_no_api_still_keeps_a_queue_the_desktop_alone_decides() {
        let (t, _, d) = rig("queue");
        assert!(!t.api_on());
        let owner = crate::host::store::Owner { id: "monitor:mo-1", name: "Issues" };
        let r = t.store.phone_proposal_add(&owner, "task", &json!({ "title": "Fix it", "prompt": "do it", "cwd": d.to_string_lossy() }), None, 5).unwrap().unwrap();
        assert_eq!(t.api_request_list(&ApiRequestList::default(), "hook").unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(t.api_request_approve(&ApiRequestApprove { id: r.id.clone(), run: None }, "desktop-unproven").unwrap_err().code, ErrorCode::Forbidden);
        let list = t.api_request_list(&ApiRequestList { state: Some("pending".into()) }, CLIENT_DESKTOP).unwrap();
        assert_eq!((list.len(), list[0].token_id.as_str(), list[0].token_name.as_str()), (1, "monitor:mo-1", "Issues"));
        let done = t.api_request_approve(&ApiRequestApprove { id: r.id, run: None }, CLIENT_DESKTOP).unwrap();
        assert_eq!(done.state, "approved");
        let made = t.get(done.result.as_deref().unwrap()).unwrap().task;
        assert_eq!(made.title, "Fix it");
        // the Desktop decided it, and where it waited is kept with it (IKE-223)
        assert_eq!((made.decided_by.as_deref(), made.origin.as_deref()), (Some("desktop"), Some("monitor:mo-1")));
        // the tokens stay the API's, which this host does not open
        assert!(t.api_token_list(CLIENT_DESKTOP).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_api_opens_with_the_first_token_and_refuses_what_is_not_a_good_call_from_this_machine() {
        let (t, log, d) = rig("http");
        t.api_enable();
        assert_eq!(t.api_token_list(CLIENT_DESKTOP).unwrap().port, None, "no token, no listener");
        let read = token(&t, &["read"]);
        let p = port(&t);
        assert_eq!(std::fs::read_to_string(d.join("api.json")).unwrap(), json!({ "port": p }).to_string());
        assert_eq!(call(p, "GET", "/v1/workflows", Some(&read), None).0, 200);
        assert_eq!(call(p, "GET", "/v1/tasks", Some(&read), None).0, 200);
        assert_eq!(call(p, "GET", "/v1/runs", Some(&read), None).0, 200);
        assert_eq!(call(p, "GET", "/v1/runs/run-nope", Some(&read), None).0, 404);
        assert_eq!(call(p, "POST", "/v1/tasks", Some(&read), Some(json!({ "title": "a", "prompt": "b", "cwd": "/" }))).0, 403, "no scope task");
        assert_eq!(logged(&log, "api.call"), 5);
        // no token, a wrong one: counted, never logged
        assert_eq!(call(p, "GET", "/v1/tasks", None, None).0, 401);
        assert_eq!(call(p, "GET", "/v1/tasks", Some("ikt_00000000"), None).0, 401);
        assert_eq!(call(p, "GET", "/v1/tasks", Some(&read[4..]), None).0, 401);
        assert_eq!(t.api_unauthorized(), 3);
        assert_eq!(logged(&log, "api.call"), 5);
        let get = |extra: &str| send(p, format!("GET /v1/tasks HTTP/1.1\r\n{extra}Authorization: Bearer {read}\r\n\r\n").as_bytes()).0;
        assert_eq!(get(&format!("Host: 127.0.0.1:{p}\r\nOrigin: https://evil.example\r\n")), 403, "a browser");
        assert_eq!(get(&format!("Host: evil.example:{p}\r\n")), 403, "DNS rebinding");
        assert_eq!(get(""), 403, "no Host");
        assert_eq!(get(&format!("Host: localhost:{p}\r\n")), 200);
        assert_eq!(get(&format!("Host: 127.0.0.1:{p}\r\nTransfer-Encoding: chunked\r\n")), 400);
        assert_eq!(send(p, b"garbage\r\n\r\n").0, 400);
        assert_eq!(send(p, format!("POST /v1/tasks HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nContent-Length: 70000\r\n\r\n").as_bytes()).0, 413);
        assert_eq!(send(p, format!("GET /v1/tasks HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nX: {}\r\n\r\n", "a".repeat(HEAD_MAX)).as_bytes()).0, 431);
        // a caller that stops sending is cut off
        let at = Instant::now();
        assert_eq!(send(p, format!("POST /v1/tasks HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nContent-Length: 10\r\n\r\nab").as_bytes()).0, 408);
        assert!(at.elapsed() < Duration::from_secs(5));
        // a body that is not what the path takes
        let task = token(&t, &["task"]);
        assert_eq!(call(p, "POST", "/v1/tasks", Some(&task), Some(json!({ "title": "a", "prompt": "b", "cwd": "/", "grant": {} }))).0, 400);
        assert_eq!(call(p, "POST", "/v1/tasks", Some(&task), Some(json!({ "title": "a", "prompt": "b", "cwd": "rel" }))).0, 400);
        assert_eq!(call(p, "POST", "/v1/tasks", Some(&task), Some(json!({ "title": " ", "prompt": "b", "cwd": "/" }))).0, 400);
        t.api_stop();
        assert!(!d.join("api.json").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_api_is_managed_by_the_desktop_of_the_host_that_opens_it() {
        let (t, _, d) = rig("off");
        let a = ApiTokenCreate { name: "bot".into(), scopes: vec!["read".into()] };
        assert_eq!(t.api_token_create(&a, CLIENT_DESKTOP).unwrap_err().code, ErrorCode::InvalidArgs, "the API is off on this host");
        t.api_enable();
        assert_eq!(t.api_token_create(&a, "cli").unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(t.api_request_list(&ApiRequestList::default(), "cli").unwrap_err().code, ErrorCode::Forbidden);
        for bad in [vec![], vec!["read".to_string(), "admin".to_string()]] {
            assert_eq!(t.api_token_create(&ApiTokenCreate { name: "bot".into(), scopes: bad }, CLIENT_DESKTOP).unwrap_err().code, ErrorCode::InvalidArgs);
        }
        let ok = t.api_token_create(&a, CLIENT_DESKTOP).unwrap();
        assert!(ok.secret.starts_with("ikt_") && ok.secret.len() == 68);
        let db = crate::host::store::searchable_store(&d);
        assert!(db.windows(ok.token.id.len()).any(|w| w == ok.token.id.as_bytes()), "the search finds the token's row");
        assert!(!db.windows(ok.secret.len()).any(|w| w == ok.secret.as_bytes()), "the secret is not kept");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_request_waits_for_the_user_is_decided_once_and_dies_with_its_token() {
        let (t, log, d) = rig("requests");
        let cwd = d.to_string_lossy().to_string();
        t.records_knows(|| Ok([].into_iter().collect()));
        t.api_enable();
        let (a, b) = (token(&t, &["task", "read"]), token(&t, &["task"]));
        let p = port(&t);
        let ask = |s: &str, n: usize| call(p, "POST", "/v1/tasks", Some(s), Some(json!({ "title": format!("API task {n}"), "prompt": "do it", "cwd": cwd })));
        let first = ask(&a, 0);
        assert_eq!(first.0, 202);
        let id = first.1["request"]["id"].as_str().unwrap().to_string();
        assert_eq!(first.1["request"]["state"], "pending");
        assert_eq!(logged(&log, "api.requested"), 1);
        assert_eq!(call(p, "GET", &format!("/v1/requests/{id}"), Some(&a), None).0, 200);
        assert_eq!(call(p, "GET", &format!("/v1/requests/{id}"), Some(&b), None).0, 404, "another token's request");
        for n in 1..20 {
            assert_eq!(ask(&a, n).0, 202);
        }
        assert_eq!(ask(&a, 20).0, 429);
        assert_eq!(ask(&b, 0).0, 202, "the cap is per token");
        // two approve at once: one makes the Task
        let both: Vec<_> = (0..2).map(|_| {
            let (t, id) = (t.clone(), id.clone());
            std::thread::spawn(move || t.api_request_approve(&ApiRequestApprove { id, run: None }, CLIENT_DESKTOP))
        }).collect();
        let results: Vec<_> = both.into_iter().map(|h| h.join().unwrap()).collect();
        assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
        let made = results.iter().find_map(|r| r.as_ref().ok()).unwrap();
        assert_eq!(made.state, "approved");
        let task = t.get(made.result.as_deref().unwrap()).unwrap().task;
        assert_eq!((task.title.as_str(), task.prompt.as_str(), task.observed), ("API task 0", "do it", TaskObserved::New));
        assert_eq!(t.list(&TaskList { observed: None, limit: Some(100), before: None }).unwrap().iter().filter(|x| x.title == "API task 0").count(), 1);
        let (st, body) = call(p, "GET", "/v1/tasks", Some(&a), None);
        assert_eq!(st, 200);
        assert_eq!(body["tasks"][0]["title"], "API task 0");
        assert!(body["tasks"][0].get("prompt").is_none(), "no prompt in the list");
        let pending = t.api_request_list(&ApiRequestList { state: Some("pending".into()) }, CLIENT_DESKTOP).unwrap();
        assert_eq!(pending.len(), 20);
        let other = pending.iter().find(|r| r.token_name == "bot" && r.body["title"] == "API task 1").unwrap();
        assert_eq!(t.api_request_reject(&other.id, CLIENT_DESKTOP).unwrap().state, "rejected");
        assert_eq!(t.api_request_reject(&other.id, CLIENT_DESKTOP).unwrap_err().code, ErrorCode::Exists);
        assert_eq!(t.api_request_approve(&ApiRequestApprove { id: other.id.clone(), run: None }, CLIENT_DESKTOP).unwrap_err().code, ErrorCode::Exists);
        // revoked: the token is refused, and what it asked stops waiting
        let a_id = t.api_token_list(CLIENT_DESKTOP).unwrap().tokens[0].id.clone();
        t.api_token_revoke(&a_id, CLIENT_DESKTOP).unwrap();
        assert_eq!(call(p, "GET", "/v1/tasks", Some(&a), None).0, 401);
        let left = t.api_request_list(&ApiRequestList { state: Some("pending".into()) }, CLIENT_DESKTOP).unwrap();
        assert_eq!(left.len(), 1, "only b's request waits");
        assert_eq!(t.api_token_revoke(&a_id, CLIENT_DESKTOP).unwrap_err().code, ErrorCode::NotFound);
        // a token revoked between its check and its request: nothing is added
        let gone = ApiToken { id: a_id.clone(), name: "bot".into(), scopes: vec!["task".into()], created_at: String::new(), last_used_at: None };
        assert!(t.store.api_request_add(&gone, "task", &json!({}), 20).is_err());
        assert_eq!(t.store.api_requests(None).unwrap().len(), 21, "20 of a (one approved), 1 of b");
        // a waiting request outlives the host; one approved and never made is failed by the next host
        let keep = left[0].id.clone();
        t.store.api_request_move(&id, "approved", "approved", None, None).unwrap();
        crate::host::tasks::engine_tests::host_ended(&t);
        drop(t);
        let store = Store::open(&d).unwrap();
        store.api_request_move(&keep, "pending", "approved", None, None).unwrap();
        let t2 = Tasks::new(store, log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        t2.api_reconcile();
        let r = t2.store.api_request(&keep).unwrap().unwrap();
        assert_eq!((r.state.as_str(), r.reason.is_some()), ("failed", true));
        assert_eq!(t2.store.api_request(&id).unwrap().unwrap().state, "approved", "one that was made stays approved");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// IKE-306 (AC12): with the key store locked, approving a request that starts a run is refused with the fixed text, before the request is
    /// consumed: it keeps waiting, and no run or Lượt giao is made. It goes through once the key is back.
    #[test]
    fn a_run_request_keeps_waiting_while_the_key_store_is_locked() {
        use crate::host::audit::{KeyMode, KeySource, MemKeys, NewRow, Refusal, Signer};
        let (t, _, d) = rig("locked-run");
        t.api_enable();
        t.role_save(&Role { id: "qa".into(), name: "QA".into(), instruction: "You test.".into(), ..Default::default() }).unwrap();
        let stage = Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "s1".into(), arrangement: Arrangement::Sequence, mode: StageMode::Manual, steps: vec![WorkflowStep { retry: None, id: "a".into(), role: "qa".into(), task: "by hand".into() }], fix_loop: None, gate: String::new(), push: false };
        let wf = t.workflow_save(&Workflow { id: "wf-api".into(), name: "Flow".into(), description: String::new(), stages: vec![stage], builtin: None }).unwrap();
        let run = token(&t, &["run"]);
        let cwd = d.to_string_lossy().to_string();
        let (st, body) = call(port(&t), "POST", "/v1/runs", Some(&run), Some(json!({ "workflow": wf.id, "task": "ship it", "ticket": "IKE-1", "cwd": cwd })));
        assert_eq!(st, 202);
        let id = body["request"]["id"].as_str().unwrap().to_string();
        let mem = MemKeys::new();
        t.audit_source_for_tests(KeySource::Mem(mem.clone()));
        t.store.audit_write(&NewRow::of_audit("key.created", Some("keychain"), None), &Signer::test()).unwrap();
        mem.put(&crate::host::audit::chain_key_name(&d), &"11".repeat(32));
        mem.answer(KeyMode::Locked);
        let how = WfRunStart { runtime: Some("fake".into()), ..Default::default() };
        let tasks = t.list(&TaskList::default()).unwrap().len();
        let e = t.api_request_approve(&ApiRequestApprove { id: id.clone(), run: Some(how.clone()) }, CLIENT_DESKTOP).unwrap_err();
        assert_eq!((e.code, e.message.as_str()), (ErrorCode::Forbidden, Refusal::Locked.text().as_str()));
        assert_eq!(t.store.api_request(&id).unwrap().unwrap().state, "pending", "it keeps waiting: not consumed, not failed");
        assert!(t.wfrun_list(&WfRunList::default()).unwrap().is_empty() && t.list(&TaskList::default()).unwrap().len() == tasks, "no run and no Lượt giao");
        mem.answer(KeyMode::Usable);
        t.audit_retry_for_tests();
        let done = t.api_request_approve(&ApiRequestApprove { id: id.clone(), run: Some(how) }, CLIENT_DESKTOP).unwrap();
        assert_eq!(done.state, "approved");
        assert_eq!(t.wfrun_list(&WfRunList::default()).unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V1-5 (AC29): a request does not carry a Việc. An approve whose run names one is refused `invalid_args` right after the Desktop check, before
    /// the request is read or moved: a request that waits keeps waiting, and an id nobody made gets this refusal and not "no such request".
    #[test]
    fn an_approve_that_names_a_viec_is_refused_before_the_request_moves() {
        let (t, _, d) = rig("approve-item");
        t.api_enable();
        let how = WfRunStart { runtime: Some("fake".into()), item: Some("wi-0123456789ab".into()), ..Default::default() };
        let e = t.api_request_approve(&ApiRequestApprove { id: "no-such-request".into(), run: Some(how.clone()) }, CLIENT_DESKTOP).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "{e:?}");
        assert!(e.message.contains("Việc"), "{e:?}");
        let task = token(&t, &["task"]);
        let p = port(&t);
        let (st, body) = call(p, "POST", "/v1/tasks", Some(&task), Some(json!({ "title": "a", "prompt": "b", "cwd": d.to_string_lossy() })));
        assert_eq!(st, 202);
        let id = body["request"]["id"].as_str().unwrap().to_string();
        let before = t.list(&TaskList::default()).unwrap().len();
        let e = t.api_request_approve(&ApiRequestApprove { id: id.clone(), run: Some(how) }, CLIENT_DESKTOP).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "{e:?}");
        assert_eq!(t.store.api_request(&id).unwrap().unwrap().state, "pending", "not consumed");
        assert_eq!(t.list(&TaskList::default()).unwrap().len(), before, "nothing made");
        // without the id it is approved as before
        assert_eq!(t.api_request_approve(&ApiRequestApprove { id, run: None }, CLIENT_DESKTOP).unwrap().state, "approved");
        t.api_stop();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V1-7 AC9 (b): the Desktop's approval of a request that waited in the queue of a monitor, a phone page or an API token starts the run while
    /// the host is stopped (the Desktop is by hand), keeps the queue as its origin, and the stop never ends that run.
    #[test]
    fn while_stopped_the_desktop_approves_a_queued_run_of_every_origin_and_the_stop_leaves_it_going() {
        let (t, _, d) = rig("stopped-queue");
        t.role_save(&Role { id: "qa".into(), name: "QA".into(), instruction: "You test.".into(), ..Default::default() }).unwrap();
        let stage = Stage {
            condition: None,
            checks: Default::default(),
            id: "s1".into(),
            name: "s1".into(),
            arrangement: Arrangement::Sequence,
            mode: StageMode::Auto,
            steps: vec![WorkflowStep { retry: None, id: "a".into(), role: "qa".into(), task: r#"[{"event":"started"},{"event":"hang"}]"#.into() }],
            fix_loop: None,
            gate: String::new(),
            push: false,
        };
        t.workflow_save(&Workflow { id: "wf-q".into(), name: "Flow".into(), description: String::new(), stages: vec![stage], builtin: None }).unwrap();
        let body = json!({ "workflow": "wf-q", "task": "ship it", "ticket": "IKE-1", "cwd": d.to_string_lossy() });
        let how = WfRunStart { runtime: Some("fake".into()), ..Default::default() };
        t.store.set_stopped_for_tests(true);
        let mut runs = vec![];
        for (token, name, origin) in [("monitor:hm-1", "Rule", "monitor:hm-1"), ("phone-web:ph-1", "Phone", "phone-web:ph-1"), ("tok-1", "bot", "api:bot")] {
            let r = t.store.phone_proposal_add(&crate::host::store::Owner { id: token, name }, "run", &body, None, 20).unwrap().unwrap();
            let done = t.api_request_approve(&ApiRequestApprove { id: r.id, run: Some(how.clone()) }, CLIENT_DESKTOP).unwrap_or_else(|e| panic!("{origin}: {}", e.message));
            let run = t.wfrun_get(done.result.as_deref().unwrap()).unwrap();
            assert_eq!((run.decided_by.as_str(), run.origin.as_deref(), run.state), ("desktop", Some(origin), crate::host_proto::RunState::Running), "{origin}");
            runs.push(run.id);
        }
        // the stop ends nothing of what the owner approved by hand
        let out = t.automatic_stop_and_wait(&crate::host::tasks::Stopper::Cli).unwrap();
        assert_eq!((out.ending, out.state.ended), (0, 0));
        for id in &runs {
            assert_eq!(t.wfrun_get(id).unwrap().state, crate::host_proto::RunState::Running, "{id}");
            t.wfrun_cancel(id).unwrap();
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V2-4 (AC140): a request of the queue carries no use: a body with the key fails to decode (the body type refuses a key it does not know), and a
    /// request the Desktop approves with a use in how it runs is refused with `Forbidden` and waits as it was.
    #[test]
    fn a_run_request_with_a_use_in_its_body_is_refused_to_decode_and_an_approval_naming_a_use_leaves_it_waiting() {
        let (t, _, d) = rig("runs-use");
        t.api_enable();
        let run = token(&t, &["run", "task"]);
        let p = port(&t);
        let cwd = d.to_string_lossy().to_string();
        let body = json!({ "workflow": "wf-x", "task": "t", "cwd": cwd, "workflowUse": "wu-0123456789ab" });
        assert_eq!(call(p, "POST", "/v1/runs", Some(&run), Some(body)).0, 400);
        assert!(t.store.api_requests(None).unwrap().is_empty(), "nothing was queued");
        let (st, queued) = call(p, "POST", "/v1/tasks", Some(&run), Some(json!({ "title": "x", "prompt": "p", "cwd": cwd })));
        assert_eq!(st, 202);
        let id = queued["request"]["id"].as_str().unwrap().to_string();
        let how = WfRunStart { workflow: "w".into(), task: "t".into(), cwd: cwd.clone(), workflow_use: Some("wu-0123456789ab".into()), ..Default::default() };
        let refused = t.api_request_approve(&ApiRequestApprove { id: id.clone(), run: Some(how) }, CLIENT_DESKTOP).unwrap_err();
        assert_eq!(refused.code, ErrorCode::Forbidden);
        assert_eq!(t.store.api_request(&id).unwrap().unwrap().state, "pending", "it still waits");
    }

    #[test]
    fn a_run_is_asked_by_a_workflow_that_exists_and_approved_only_with_how_it_runs() {
        let (t, _, d) = rig("runs");
        t.api_enable();
        t.role_save(&Role { id: "qa".into(), name: "QA".into(), instruction: "You test.".into(), ..Default::default() }).unwrap();
        let step = |id: &str| Stage {
            condition: None,
            checks: Default::default(),
            id: id.into(),
            name: id.into(),
            arrangement: Arrangement::Sequence,
            mode: StageMode::Auto,
            steps: vec![WorkflowStep { retry: None, id: "a".into(), role: "qa".into(), task: r#"[{"event":"started"},{"event":"hang"}]"#.into() }],
            fix_loop: None,
            gate: String::new(),
            push: false,
        };
        let wf = t.workflow_save(&Workflow { id: "wf-api".into(), name: "Flow".into(), description: String::new(), stages: vec![step("s1")], builtin: None }).unwrap();
        let run = token(&t, &["run"]);
        let p = port(&t);
        let cwd = d.to_string_lossy().to_string();
        assert_eq!(call(p, "POST", "/v1/runs", Some(&run), Some(json!({ "workflow": "wf-none", "task": "t", "cwd": cwd }))).0, 404);
        let ask = || call(p, "POST", "/v1/runs", Some(&run), Some(json!({ "workflow": wf.id, "task": "ship it", "ticket": "IKE-1", "cwd": cwd })));
        let (st, body) = ask();
        assert_eq!(st, 202);
        let id = body["request"]["id"].as_str().unwrap().to_string();
        assert_eq!(t.api_request_approve(&ApiRequestApprove { id: id.clone(), run: None }, CLIENT_DESKTOP).unwrap_err().code, ErrorCode::InvalidArgs);
        assert_eq!(t.store.api_request(&id).unwrap().unwrap().state, "pending", "still waits");
        // what the Desktop sends for the workflow, the task and the folder is not what runs: the request's are
        let how = WfRunStart { workflow: "other".into(), task: "other".into(), cwd: "/".into(), runtime: Some("fake".into()), ..Default::default() };
        let r = t.api_request_approve(&ApiRequestApprove { id, run: Some(how.clone()) }, CLIENT_DESKTOP).unwrap();
        let made = t.wfrun_get(r.result.as_deref().unwrap()).unwrap();
        assert_eq!((made.workflow_id.as_str(), made.ticket.as_str()), (wf.id.as_str(), "IKE-1"));
        let root = t.get(&made.task_id).unwrap().task;
        assert_eq!(root.cwd, cwd);
        // the Desktop decided it; it waited in the queue of the token named "bot", and its Task says so too (IKE-223)
        assert_eq!((made.decided_by.as_str(), made.origin.as_deref()), ("desktop", Some("api:bot")));
        assert_eq!((root.decided_by.as_deref(), root.origin.as_deref()), (Some("desktop"), Some("api:bot")));
        let (st, body) = call(p, "GET", &format!("/v1/requests/{}", r.id), Some(&run), None);
        assert_eq!((st, body["request"]["result"].as_str()), (200, Some(made.id.as_str())));
        t.wfrun_cancel(&made.id).unwrap();
        // refused for how it was asked to run: it waits again
        let id = ask().1["request"]["id"].as_str().unwrap().to_string();
        let bad = WfRunStart { runtime: Some("nope".into()), ..how.clone() };
        assert_eq!(t.api_request_approve(&ApiRequestApprove { id: id.clone(), run: Some(bad) }, CLIENT_DESKTOP).unwrap_err().code, ErrorCode::InvalidArgs);
        assert_eq!(t.store.api_request(&id).unwrap().unwrap().state, "pending");
        t.api_request_reject(&id, CLIENT_DESKTOP).unwrap();
        // one that cannot start is failed, with why
        let id = ask().1["request"]["id"].as_str().unwrap().to_string();
        t.workflow_delete(&wf.id).unwrap();
        assert!(t.api_request_approve(&ApiRequestApprove { id: id.clone(), run: Some(how) }, CLIENT_DESKTOP).is_err());
        let r = t.store.api_request(&id).unwrap().unwrap();
        assert_eq!((r.state.as_str(), r.reason.is_some()), ("failed", true));
        t.cancel_all_runs();
        let _ = std::fs::remove_dir_all(&d);
    }
}
