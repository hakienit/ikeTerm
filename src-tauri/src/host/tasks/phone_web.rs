//! The phone page (Phase 7, D1; docs/p7-phone-web-spec.md; Linear IKE-191): a page the user opens on their phone, served by the host of this
//! machine on a port of its own, apart from the API. It answers in words with the phone bot's core (`phone_answer`) and shows runs, Tasks and
//! the gates that wait, as the API's `GET /v1/*` does. Nothing on it approves anything yet (D2): a proposal it makes waits in the app.
//!
//! The port listens on 127.0.0.1 only; `tailscale serve` forwards to it from the user's tailnet. A phone pairs by a code the app shows and gets a
//! token of its own, kept on the host as a SHA-256 hash only. Every request must name this machine in `Host` (DNS rebinding) and, if a browser
//! sends `Origin`, name it there too. The server is the API's (`api.rs`): std only, bounded, `Connection: close`. Nothing here may panic.
use super::api::{drain, fail, read_request, run_summary, sha256_hex, status_of, write_bytes, Head, HttpRequest, Reply, CONNS_MAX, READ_WAIT, REQUEST_TIME};
use super::phone::{Ask, Conversation};
use super::{err, from_store, Tasks};
use crate::host::store::{Owner, PhoneWebRow, PHONE_WEB_PREFIX};
use crate::host_proto::*;
use crate::lang::tr;
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender, TrySendError};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};

/// The port tried first; another free one when it is taken. Tests always take a free one.
#[cfg(not(test))]
const PORT: u16 = 47822;
#[cfg(test)]
const PORT: u16 = 0;
/// The port on the home network, when the user turns that on.
#[cfg(not(test))]
const LAN_PORT: u16 = 47823;
#[cfg(test)]
const LAN_PORT: u16 = 0;
/// How often the home network's address is looked at again, so its port follows the machine from one network to another. Tests drive
/// `phone_web_lan_follow` by hand.
#[cfg(not(test))]
const LAN_CHECK: Duration = Duration::from_secs(5);
#[cfg(test)]
const LAN_CHECK: Duration = Duration::from_secs(3600);
const CODE_TTL: Duration = Duration::from_secs(10 * 60);
/// Wrong codes before the code is dropped: counted over all callers, as behind `tailscale serve` every call comes from 127.0.0.1.
const WRONG_MAX: u32 = 5;
const DEVICES_MAX: usize = 10;
const NAME_MAX: usize = 60;
const TEXT_MAX: usize = 4000;
/// Messages of one phone that may wait for an answer, and of all phones together.
const WAITING_MAX: usize = 3;
const QUEUE_MAX: usize = 8;
/// The messages a phone can read back, newest kept.
const LOG_MAX: usize = 60;
const TOKEN_PREFIX: &str = "iktp_";
const SECURITY: &str = "Content-Security-Policy: default-src 'self'; frame-ancestors 'none'\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nCache-Control: no-store\r\n";

const PAGE: &[(&str, &str, &[u8])] = &[
    ("/", "text/html; charset=utf-8", include_bytes!("../../../phone-web/index.html")),
    ("/app.js", "text/javascript; charset=utf-8", include_bytes!("../../../phone-web/app.js")),
    ("/app.css", "text/css; charset=utf-8", include_bytes!("../../../phone-web/app.css")),
];

#[derive(Default)]
pub(super) struct PhoneWeb {
    /// Set by the host of this machine only (`iketerm --host`).
    on: AtomicBool,
    run: Mutex<Option<Running>>,
    pairing: Mutex<Option<Code>>,
    chats: Arc<Mutex<HashMap<String, Chat>>>,
    error: Mutex<Option<String>>,
    /// Why the home network's port is not open: apart from `error`, as it is tried again and cleared once it opens.
    lan_error: Mutex<Option<String>>,
    /// Calls with no valid token: counted, not logged one by one.
    unauthorized: AtomicU64,
    #[cfg(test)]
    ask: Mutex<Option<Ask>>,
}

/// The port that listens now. Dropping `queue` ends the worker that answers.
struct Running {
    stop: Arc<AtomicBool>,
    port: u16,
    /// The address on the home network and its own stop flag, when the user turned it on (plain http): it opens and closes without
    /// moving the main port, which `tailscale serve` points at.
    lan: Option<(SocketAddr, Arc<AtomicBool>)>,
    queue: SyncSender<(String, String, String)>,
}

struct Code {
    code: String,
    expires: Instant,
    wrong: u32,
}

/// One phone's conversation: what Claude is shown, and the messages the page reads back by number.
#[derive(Default)]
struct Chat {
    convo: Conversation,
    log: VecDeque<(u64, bool, String)>,
    next: u64,
    waiting: usize,
}

impl Chat {
    fn push(&mut self, mine: bool, text: String) -> u64 {
        self.next += 1;
        self.log.push_back((self.next, mine, text));
        while self.log.len() > LOG_MAX {
            self.log.pop_front();
        }
        self.next
    }
}

fn random_hex(bytes: usize) -> Result<String, ErrorBody> {
    let mut b = vec![0u8; bytes];
    getrandom::fill(&mut b).map_err(|e| err(ErrorCode::Internal, format!("no random bytes: {e}")))?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// The names this page may be reached by: this machine with the port, and the tailnet name `tailscale serve` gives it.
fn allowed_hosts(port: u16, ts_name: Option<&str>) -> Vec<String> {
    let mut l = vec![format!("127.0.0.1:{port}"), format!("localhost:{port}")];
    if let Some(n) = ts_name {
        l.extend([n.to_string(), format!("{n}:443")]);
    }
    l
}

/// This machine's address on the home network: the one its default route leaves by (no packet is sent), if it is a private one. A
/// tailnet address (100.64.0.0/10) is not: Tailscale is reached through `tailscale serve`.
fn lan_ip() -> Option<IpAddr> {
    #[cfg(test)]
    return Some(IpAddr::from([127, 0, 0, 1]));
    #[cfg(not(test))]
    {
        let s = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
        s.connect("192.0.2.1:9").ok()?;
        match s.local_addr().ok()?.ip() {
            IpAddr::V4(v4) if v4.is_private() => Some(IpAddr::V4(v4)),
            _ => None,
        }
    }
}

/// `Host` names this machine; `Origin`, when a browser sends it, too. Each is checked on its own, never against the other.
fn check_head(h: &Head, allowed: &[String]) -> Result<(), Reply> {
    if !h.host.is_some_and(|host| allowed.iter().any(|a| a.eq_ignore_ascii_case(host))) {
        return Err(fail(403, "the Host header is not a name of this page"));
    }
    if let Some(o) = h.origin {
        let site = o.strip_prefix("https://").or_else(|| o.strip_prefix("http://")).unwrap_or("");
        if !allowed.iter().any(|a| a.eq_ignore_ascii_case(site) || a.eq_ignore_ascii_case(&format!("{site}:443"))) {
            return Err(fail(403, "the page that sent this is not this page"));
        }
    }
    Ok(())
}

/// A `*.ts.net` name as `tailscale serve` shows it, or nothing.
fn check_ts_name(n: &str) -> Result<String, ErrorBody> {
    let n = n.trim().trim_end_matches('.').to_ascii_lowercase();
    let ok = n.ends_with(".ts.net") && n.len() <= 253 && n.split('.').all(|l| !l.is_empty() && l.len() <= 63 && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'));
    if !ok {
        return Err(err(ErrorCode::InvalidArgs, "the name is the machine's name in the tailnet, ending in .ts.net"));
    }
    Ok(n)
}

impl Tasks {
    fn phone_web_must_be_on(&self, client: &str) -> Result<(), ErrorBody> {
        if client != CLIENT_DESKTOP {
            return Err(err(ErrorCode::Forbidden, "the phone page is managed from the Desktop"));
        }
        if !self.phone_web.on.load(Ordering::Relaxed) {
            return Err(err(ErrorCode::InvalidArgs, "only the host of this machine serves the phone page"));
        }
        Ok(())
    }

    /// The host of this machine opens the page: it listens again if the user had left it on.
    pub fn phone_web_enable_host(&self) {
        self.phone_web.on.store(true, Ordering::Relaxed);
        if self.store.phone_web_get().is_ok_and(|r| r.enabled) {
            let _ = self.phone_web_listen();
        }
    }

    pub fn phone_web_running(&self) -> bool {
        self.phone_web.run.lock().unwrap().is_some()
    }

    /// The port closes and the worker ends after the answer it is writing. The conversations go: they are not kept past a stop.
    pub fn phone_web_stop(&self) {
        if let Some(r) = self.phone_web.run.lock().unwrap().take() {
            r.stop.store(true, Ordering::Relaxed);
            if let Some((_, lan)) = r.lan {
                lan.store(true, Ordering::Relaxed);
            }
        }
        *self.phone_web.lan_error.lock().unwrap() = None;
        self.phone_web.chats.lock().unwrap().clear();
    }

    pub fn phone_web_status(&self, client: &str) -> Result<PhoneWebState, ErrorBody> {
        self.phone_web_must_be_on(client)?;
        self.phone_web_state()
    }

    fn phone_web_state(&self) -> Result<PhoneWebState, ErrorBody> {
        let row = self.store.phone_web_get().map_err(from_store)?;
        let devices = self.store.phone_devices().map_err(from_store)?;
        let (port, lan_address) = self.phone_web.run.lock().unwrap().as_ref().map_or((None, None), |r| (Some(r.port), r.lan.as_ref().map(|(a, _)| a.to_string())));
        Ok(PhoneWebState {
            enabled: row.enabled,
            running: self.phone_web_running(),
            port,
            lan: row.lan,
            lan_address,
            pairing_code: self.phone_web.pairing.lock().unwrap().as_ref().filter(|c| c.expires > Instant::now()).map(|c| c.code.clone()),
            ts_name: row.ts_name,
            devices: devices.into_iter().map(|d| PhoneDeviceInfo { id: d.id, name: d.name, created_at: d.created_at, last_seen: d.last_seen }).collect(),
            error: {
                let why: Vec<String> = [self.phone_web.error.lock().unwrap().clone(), self.phone_web.lan_error.lock().unwrap().clone()].into_iter().flatten().collect();
                (!why.is_empty()).then(|| why.join("\n"))
            },
        })
    }

    pub fn phone_web_enable(&self, enabled: bool, client: &str) -> Result<PhoneWebState, ErrorBody> {
        self.phone_web_must_be_on(client)?;
        let row = self.store.phone_web_get().map_err(from_store)?;
        self.store.phone_web_put(&PhoneWebRow { enabled, ..row }).map_err(from_store)?;
        if enabled {
            self.phone_web_listen()?;
        } else {
            self.phone_web_stop();
            *self.phone_web.pairing.lock().unwrap() = None;
        }
        self.phone_web_state()
    }

    /// A new code for a phone to pair with; the one before it stops working.
    pub fn phone_web_pair(&self, client: &str) -> Result<PhoneWebState, ErrorBody> {
        self.phone_web_must_be_on(client)?;
        if !self.phone_web_running() {
            return Err(err(ErrorCode::InvalidArgs, "turn the phone page on first"));
        }
        if self.store.phone_devices().map_err(from_store)?.len() >= DEVICES_MAX {
            return Err(err(ErrorCode::InvalidArgs, format!("at most {DEVICES_MAX} phones; revoke one first")));
        }
        let mut b = [0u8; 4];
        getrandom::fill(&mut b).map_err(|e| err(ErrorCode::Internal, format!("no random code: {e}")))?;
        let code = format!("{:06}", u32::from_le_bytes(b) % 1_000_000);
        *self.phone_web.pairing.lock().unwrap() = Some(Code { code, expires: Instant::now() + CODE_TTL, wrong: 0 });
        self.phone_web_state()
    }

    pub fn phone_web_set(&self, a: &PhoneWebSet, client: &str) -> Result<PhoneWebState, ErrorBody> {
        self.phone_web_must_be_on(client)?;
        let row = self.store.phone_web_get().map_err(from_store)?;
        // absent: as it was; empty: none
        let ts_name = match a.ts_name.as_deref().map(str::trim) {
            None => row.ts_name.clone(),
            Some("") => None,
            Some(n) => Some(check_ts_name(n)?),
        };
        let lan = a.lan.unwrap_or(row.lan);
        self.store.phone_web_put(&PhoneWebRow { ts_name, lan, ..row }).map_err(from_store)?;
        // only the home network's listener opens or closes: the main port and the conversations stay
        let mut run = self.phone_web.run.lock().unwrap();
        if let Some(r) = run.as_mut() {
            match (lan, r.lan.take()) {
                (true, None) => r.lan = self.phone_web_lan_open(lan_ip()),
                (true, open) => r.lan = open,
                (false, Some((_, stop))) => stop.store(true, Ordering::Relaxed),
                (false, None) => {}
            }
        }
        if !lan {
            *self.phone_web.lan_error.lock().unwrap() = None;
        }
        drop(run);
        self.phone_web_state()
    }

    /// The phone's token stops working now, its conversation goes, and what it asked that waits is rejected.
    pub fn phone_web_revoke(&self, device: &str, client: &str) -> Result<PhoneWebState, ErrorBody> {
        self.phone_web_must_be_on(client)?;
        if !self.store.phone_device_delete(device).map_err(from_store)? {
            return Err(err(ErrorCode::NotFound, format!("no phone {device}")));
        }
        self.phone_web.chats.lock().unwrap().remove(device);
        let _ = self.store.phone_proposals_reject(&format!("{PHONE_WEB_PREFIX}{device}"), "the phone was revoked");
        let _ = self.log.append(None, "phone.device_revoked", json!({ "device": device }));
        self.phone_web_state()
    }

    fn phone_web_ask(&self) -> Ask {
        #[cfg(test)]
        if let Some(a) = self.phone_web.ask.lock().unwrap().as_ref() {
            return a.clone();
        }
        self.phone_world().2
    }

    /// Opens the port and starts the worker that answers, if they are not running.
    fn phone_web_listen(&self) -> Result<(), ErrorBody> {
        let mut run = self.phone_web.run.lock().unwrap();
        if run.is_some() {
            return Ok(());
        }
        let opened = TcpListener::bind(("127.0.0.1", PORT)).or_else(|_| TcpListener::bind(("127.0.0.1", 0)));
        let listener = opened.map_err(|e| {
            let why = format!("the phone page cannot listen: {e}");
            *self.phone_web.error.lock().unwrap() = Some(why.clone());
            err(ErrorCode::Internal, why)
        })?;
        let port = listener.local_addr().map_err(|e| err(ErrorCode::Internal, e.to_string()))?.port();
        listener.set_nonblocking(true).map_err(|e| err(ErrorCode::Internal, e.to_string()))?;
        // another port than the usual: `tailscale serve` still points at the usual one, and would reach nothing
        *self.phone_web.error.lock().unwrap() = (PORT != 0 && port != PORT).then(|| {
            tr(
                format!("Port {PORT} đang bận nên trang nghe ở port {port}. Lệnh tailscale serve phải trỏ tới {port}."),
                format!("Port {PORT} is taken, so the page listens on port {port}. tailscale serve must point at {port}."),
            )
            .to_string()
        });
        let stop = Arc::new(AtomicBool::new(false));
        let (queue, rx) = sync_channel(QUEUE_MAX);
        *run = Some(Running { stop: stop.clone(), port, lan: None, queue });
        let _ = self.log.append(None, "phone.web_listening", json!({ "port": port }));
        let (me, ask, chats) = (self.me.clone(), self.phone_web_ask(), self.phone_web.chats.clone());
        let worker = me.clone();
        std::thread::spawn(move || answer_worker(rx, worker, ask, chats));
        accept_loop(listener, stop, me, None);
        if self.store.phone_web_get().is_ok_and(|r| r.lan)
            && let Some(r) = run.as_mut()
        {
            r.lan = self.phone_web_lan_open(lan_ip());
        }
        Ok(())
    }

    /// The home network's port follows the machine's address, looked at every `LAN_CHECK`: another address closes the listener and opens one
    /// on it; no address closes it (and says so). The same address changes nothing. The main port, the queue and the conversations stay.
    /// A new address is a new origin for the phone's browser, so a phone pairs again there.
    fn phone_web_lan_follow(&self, ip: Option<IpAddr>) {
        // `run` first, then the switch: a `phone_web_set` that turns it off in between cannot be undone by this
        let mut run = self.phone_web.run.lock().unwrap();
        let Some(r) = run.as_mut() else { return };
        if !self.store.phone_web_get().is_ok_and(|row| row.lan) || r.lan.as_ref().map(|(a, _)| a.ip()) == ip {
            return;
        }
        if let Some((_, stop)) = r.lan.take() {
            stop.store(true, Ordering::Relaxed);
        }
        r.lan = self.phone_web_lan_open(ip);
    }

    /// Opens the home network's listener: plain http, read and chat only (`lan` on each request says which port took it). The address is the
    /// one the machine has now; `None`, with the reason in the state, when there is none.
    fn phone_web_lan_open(&self, ip: Option<IpAddr>) -> Option<(SocketAddr, Arc<AtomicBool>)> {
        let opened = ip.ok_or_else(|| "no address on a home network".to_string()).and_then(|ip| TcpListener::bind((ip, LAN_PORT)).or_else(|_| TcpListener::bind((ip, 0))).map_err(|e| e.to_string()));
        let l = match opened.and_then(|l| l.set_nonblocking(true).map(|_| l).map_err(|e| e.to_string())) {
            Ok(l) => l,
            Err(e) => {
                *self.phone_web.lan_error.lock().unwrap() = Some(tr(format!("Không nghe được trên mạng nội bộ: {e}"), format!("The page cannot listen on the home network: {e}")).to_string());
                return None;
            }
        };
        *self.phone_web.lan_error.lock().unwrap() = None;
        let addr = l.local_addr().ok()?;
        let stop = Arc::new(AtomicBool::new(false));
        let _ = self.log.append(None, "phone.web_listening", json!({ "lan": addr.to_string() }));
        accept_loop(l, stop.clone(), self.me.clone(), Some(addr));
        Some((addr, stop))
    }

    /// `lan`: the home network's port took it, at this address; only that address is its name.
    fn phone_web_serve(&self, mut s: TcpStream, port: u16, lan: Option<SocketAddr>) {
        let _ = s.set_nonblocking(false);
        let _ = s.set_read_timeout(Some(READ_WAIT));
        let _ = s.set_write_timeout(Some(READ_WAIT));
        let allowed = match lan {
            Some(a) => vec![a.to_string()],
            None => allowed_hosts(port, self.store.phone_web_get().ok().and_then(|r| r.ts_name).as_deref()),
        };
        match read_request(&mut s, Instant::now() + REQUEST_TIME, |h| check_head(h, &allowed)) {
            Ok(req) if req.method == "GET" && PAGE.iter().any(|(p, ..)| *p == req.path) => {
                let (_, kind, bytes) = PAGE.iter().find(|(p, ..)| *p == req.path).copied().unwrap_or(PAGE[0]);
                write_bytes(&mut s, 200, kind, SECURITY, bytes);
            }
            Ok(req) => {
                let (status, body) = self.phone_web_call(&req, lan.is_some());
                write_bytes(&mut s, status, "application/json", SECURITY, body.to_string().as_bytes());
            }
            Err((status, body)) => write_bytes(&mut s, status, "application/json", SECURITY, body.to_string().as_bytes()),
        }
        drain(&mut s);
    }

    fn phone_web_call(&self, req: &HttpRequest, lan: bool) -> Reply {
        if (req.method.as_str(), req.path.as_str()) == ("POST", "/pair") {
            return self.phone_web_pair_call(req).unwrap_or_else(|r| r);
        }
        // the page polls its messages plainly (no long-poll): that call is neither logged nor counted as a use, or the log would fill
        let poll = (req.method.as_str(), req.path.as_str()) == ("GET", "/v1/messages");
        let hash = req.auth.as_deref().and_then(|a| a.strip_prefix("Bearer ")).filter(|t| t.starts_with(TOKEN_PREFIX)).map(sha256_hex);
        let Some(device) = hash.and_then(|h| self.store.phone_device_use(&h, !poll).ok().flatten()) else {
            self.phone_web.unauthorized.fetch_add(1, Ordering::Relaxed);
            return fail(401, "pair this phone first");
        };
        let reply = self.phone_web_route(&device.id, &device.name, req).unwrap_or_else(|r| r);
        if !poll || reply.0 != 200 {
            let _ = self.log.append(None, "phone.call", json!({ "device": device.id, "method": req.method, "path": req.path, "status": reply.0, "lan": lan }));
        }
        reply
    }

    /// `{code, name}`: the code the app shows gives this phone a token, once.
    fn phone_web_pair_call(&self, req: &HttpRequest) -> Result<Reply, Reply> {
        let body: Value = serde_json::from_slice(&req.body).map_err(|_| fail(400, "the body is JSON: {code, name}"))?;
        let (code, name) = (body["code"].as_str().unwrap_or_default().trim(), body["name"].as_str().unwrap_or_default().trim());
        if name.is_empty() || name.chars().count() > NAME_MAX || name.chars().any(char::is_control) {
            return Err(fail(400, format!("name: 1 to {NAME_MAX} characters")));
        }
        {
            let mut g = self.phone_web.pairing.lock().unwrap();
            let Some(p) = g.as_mut().filter(|p| p.expires > Instant::now()) else {
                *g = None;
                return Err(fail(403, "no pairing code waits: make one in ikeTerm › Settings"));
            };
            if p.code != code {
                p.wrong += 1;
                if p.wrong >= WRONG_MAX {
                    *g = None;
                }
                return Err(fail(403, "the code is not the one shown in ikeTerm"));
            }
            *g = None;
        }
        if self.store.phone_devices().map_err(|e| fail(500, e))?.len() >= DEVICES_MAX {
            return Err(fail(403, format!("at most {DEVICES_MAX} phones")));
        }
        let token = format!("{TOKEN_PREFIX}{}", random_hex(32).map_err(|e| fail(500, e.message))?);
        let d = self.store.phone_device_add(name, &sha256_hex(&token)).map_err(|e| fail(500, e))?;
        let _ = self.log.append(None, "phone.device_paired", json!({ "device": d.id }));
        Ok((200, json!({ "token": token, "device": { "id": d.id, "name": d.name } })))
    }

    fn phone_web_route(&self, device: &str, name: &str, req: &HttpRequest) -> Result<Reply, Reply> {
        let e = |e: ErrorBody| fail(status_of(&e), e.message);
        match (req.method.as_str(), req.path.as_str()) {
            ("GET", "/v1/overview") => {
                let runs = self.wfrun_list(&WfRunList { workflow: None, state: None, limit: Some(20) }).map_err(e)?;
                let tasks = self.list(&TaskList { observed: None, limit: Some(30), before: None }).map_err(e)?;
                let gates = self.gate_list(&GateList { task: None, state: Some(GateState::Pending), limit: Some(20) }).map_err(e)?;
                Ok((
                    200,
                    json!({
                        "device": { "id": device, "name": name },
                        "runs": runs.iter().map(run_summary).collect::<Vec<_>>(),
                        "tasks": tasks.iter().map(|t| json!({ "id": t.id, "title": t.title, "state": t.observed, "createdAt": t.created_at })).collect::<Vec<_>>(),
                        "gates": gates.iter().map(|g| json!({ "id": g.id, "kind": g.kind, "task": g.task_id, "createdAt": g.created_at })).collect::<Vec<_>>(),
                    }),
                ))
            }
            ("GET", "/v1/messages") => {
                let after: u64 = req.query.split('&').find_map(|kv| kv.strip_prefix("after=")).and_then(|v| v.parse().ok()).unwrap_or(0);
                let chats = self.phone_web.chats.lock().unwrap();
                let chat = chats.get(device);
                let messages: Vec<Value> = chat.map(|c| c.log.iter().filter(|(n, ..)| *n > after).map(|(n, mine, text)| json!({ "id": n, "mine": mine, "text": text })).collect()).unwrap_or_default();
                Ok((200, json!({ "messages": messages, "waiting": chat.is_some_and(|c| c.waiting > 0) })))
            }
            ("POST", "/v1/messages") => {
                let body: Value = serde_json::from_slice(&req.body).map_err(|_| fail(400, "the body is JSON: {text}"))?;
                let text = body["text"].as_str().unwrap_or_default().trim().to_string();
                if text.is_empty() || text.len() > TEXT_MAX {
                    return Err(fail(400, format!("text: 1 to {TEXT_MAX} bytes")));
                }
                let run = self.phone_web.run.lock().unwrap();
                let Some(queue) = run.as_ref().map(|r| r.queue.clone()) else { return Err(fail(503, "the phone page is off")) };
                drop(run);
                let mut chats = self.phone_web.chats.lock().unwrap();
                let chat = chats.entry(device.to_string()).or_default();
                if chat.waiting >= WAITING_MAX {
                    return Err(fail(429, "wait for the answers before you send more"));
                }
                match queue.try_send((device.to_string(), name.to_string(), text.clone())) {
                    Ok(()) => {
                        chat.waiting += 1;
                        let id = chat.push(true, text);
                        Ok((202, json!({ "id": id })))
                    }
                    Err(TrySendError::Full(_)) => Err(fail(429, "the bot is busy; send again in a moment")),
                    Err(TrySendError::Disconnected(_)) => Err(fail(503, "the phone page is off")),
                }
            }
            _ => Err(fail(404, "no such path")),
        }
    }

    /// Calls refused for want of a valid token since the host started (tests).
    #[cfg(test)]
    fn phone_web_unauthorized(&self) -> u64 {
        self.phone_web.unauthorized.load(Ordering::Relaxed)
    }
}

/// Takes connections until `stop`, each served on a thread of its own, at most `CONNS_MAX` at once. The listener closes when it ends.
fn accept_loop(listener: TcpListener, stop: Arc<AtomicBool>, me: Weak<Tasks>, lan: Option<SocketAddr>) {
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
    let conns = Arc::new(AtomicUsize::new(0));
    std::thread::spawn(move || {
        let mut looked = Instant::now();
        while !stop.load(Ordering::Relaxed) {
            // the main port's loop keeps the home network's port on the machine's address
            if lan.is_none() && looked.elapsed() >= LAN_CHECK {
                looked = Instant::now();
                match me.upgrade() {
                    Some(t) => t.phone_web_lan_follow(lan_ip()),
                    None => break,
                }
            }
            match listener.accept() {
                Ok((s, _)) => {
                    let Some(t) = me.upgrade() else { break };
                    if conns.fetch_add(1, Ordering::Relaxed) >= CONNS_MAX {
                        conns.fetch_sub(1, Ordering::Relaxed);
                        continue;
                    }
                    let conns = conns.clone();
                    std::thread::spawn(move || {
                        t.phone_web_serve(s, port, lan);
                        conns.fetch_sub(1, Ordering::Relaxed);
                    });
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(20)),
                Err(_) => std::thread::sleep(Duration::from_millis(200)),
            }
        }
    });
}

/// The page's worker: one message at a time, answered by `phone_answer` (which also waits for Discord's call), the answer added to the
/// phone's conversation. It ends when the port closes (the sender is dropped) or the host goes.
fn answer_worker(rx: Receiver<(String, String, String)>, me: Weak<Tasks>, ask: Ask, chats: Arc<Mutex<HashMap<String, Chat>>>) {
    for (device, name, text) in rx {
        let Some(t) = me.upgrade() else { return };
        // the conversation leaves the map while Claude is asked, so the page can still read and send
        let Some(mut convo) = chats.lock().unwrap().get_mut(&device).map(|c| std::mem::take(&mut c.convo)) else { continue };
        let owner_id = format!("{PHONE_WEB_PREFIX}{device}");
        let out = t.phone_answer(&mut convo, &text, &ask, &Owner { id: &owner_id, name: &name });
        // revoked while Claude was asked: what it proposed then is rejected like what waited before
        if t.store.request_owner_gone(&owner_id) {
            let _ = t.store.phone_proposals_reject(&owner_id, "the phone was revoked");
        }
        drop(t);
        // revoked meanwhile: what it was answered goes nowhere
        if let Some(c) = chats.lock().unwrap().get_mut(&device) {
            c.convo = convo;
            c.waiting = c.waiting.saturating_sub(1);
            for m in out {
                c.push(false, m);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::eventlog::EventLog;
    use crate::host::store::Store;
    use crate::host::{Host, NoObserver, RING_BYTES};
    use std::io::{Read, Write};

    fn tasks(name: &str) -> (Arc<Tasks>, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("ikw-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let log = EventLog::open(&dir.join("events"), 1).unwrap();
        let t = Tasks::new(Store::open(&dir).unwrap(), log, Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        (t, dir)
    }

    /// A page that is on, with a Claude that says `reply` and proposes `actions`.
    fn on(name: &str, answer: Value) -> (Arc<Tasks>, std::path::PathBuf, u16) {
        let (t, dir) = tasks(name);
        let ask: Ask = Arc::new(move |_: &str| Ok(answer.clone()));
        *t.phone_web.ask.lock().unwrap() = Some(ask);
        t.phone_web_enable_host();
        t.phone_web_enable(true, CLIENT_DESKTOP).unwrap();
        let port = t.phone_web_status(CLIENT_DESKTOP).unwrap().port.unwrap();
        (t, dir, port)
    }

    /// One raw request; the status and the body.
    fn call(port: u16, head: &str, body: &str) -> (u16, String) {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let _ = write!(s, "{head}\r\nContent-Length: {}\r\n\r\n{body}", body.len());
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        let status = out.get(9..12).and_then(|c| c.parse().ok()).unwrap_or(0);
        (status, out.split_once("\r\n\r\n").map(|x| x.1.to_string()).unwrap_or_default())
    }

    fn get(port: u16, path: &str, token: &str) -> (u16, String) {
        call(port, &format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}"), "")
    }

    fn post(port: u16, path: &str, token: &str, body: &str) -> (u16, String) {
        call(port, &format!("POST {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}"), body)
    }

    fn pair(t: &Tasks, port: u16, name: &str) -> String {
        let code = t.phone_web_pair(CLIENT_DESKTOP).unwrap().pairing_code.unwrap();
        let (status, body) = post(port, "/pair", "", &json!({ "code": code, "name": name }).to_string());
        assert_eq!(status, 200, "{body}");
        serde_json::from_str::<Value>(&body).unwrap()["token"].as_str().unwrap().to_string()
    }

    fn wait_for(what: &str, ok: impl Fn() -> bool) {
        let end = Instant::now() + Duration::from_secs(15);
        while !ok() {
            assert!(Instant::now() < end, "timed out waiting for {what}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn the_page_is_served_with_its_security_headers_and_only_to_names_of_this_machine() {
        let (_t, _d, port) = on("page", json!({ "reply": "", "actions": [] }));
        let (status, _) = call(port, &format!("GET / HTTP/1.1\r\nHost: localhost:{port}"), "");
        assert_eq!(status, 200);
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let _ = write!(s, "GET /app.js HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n");
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        assert!(out.contains("Content-Security-Policy: default-src 'self'") && out.contains("X-Content-Type-Options: nosniff") && out.contains("text/javascript"), "{out}");
        // a site whose name was pointed at this machine, and a page of another site
        assert_eq!(call(port, "GET / HTTP/1.1\r\nHost: evil.example", "").0, 403);
        assert_eq!(call(port, &format!("GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: https://evil.example"), "").0, 403);
        assert_eq!(call(port, &format!("GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}"), "").0, 200);
    }

    #[test]
    fn the_tailnet_name_is_allowed_once_the_user_gives_it() {
        let (t, _d, port) = on("tsname", json!({ "reply": "", "actions": [] }));
        let ts = "GET / HTTP/1.1\r\nHost: mac.tail1234.ts.net\r\nOrigin: https://mac.tail1234.ts.net";
        assert_eq!(call(port, ts, "").0, 403);
        assert!(t.phone_web_set(&PhoneWebSet { ts_name: Some("evil.example".into()), lan: None }, CLIENT_DESKTOP).is_err());
        t.phone_web_set(&PhoneWebSet { ts_name: Some("Mac.tail1234.ts.net.".into()), lan: None }, CLIENT_DESKTOP).unwrap();
        assert_eq!(call(port, ts, "").0, 200);
    }

    #[test]
    fn the_home_network_port_opens_only_when_turned_on_and_answers_only_to_its_own_address() {
        let (t, _d, port) = on("lan", json!({ "reply": "", "actions": [] }));
        let st = t.phone_web_status(CLIENT_DESKTOP).unwrap();
        assert_eq!((st.lan, st.lan_address), (false, None), "off unless turned on");
        t.phone_web_set(&PhoneWebSet { ts_name: Some("mac.tail1.ts.net".into()), lan: None }, CLIENT_DESKTOP).unwrap();
        let st = t.phone_web_set(&PhoneWebSet { ts_name: None, lan: Some(true) }, CLIENT_DESKTOP).unwrap();
        assert_eq!(st.ts_name.as_deref(), Some("mac.tail1.ts.net"), "a field not given is kept");
        let addr: SocketAddr = st.lan_address.expect("it listens on the home network").parse().unwrap();
        let loopback = st.port.unwrap();
        assert_ne!(addr.port(), loopback, "a port of its own, so the host knows which one took a request");
        assert_eq!(call(addr.port(), &format!("GET / HTTP/1.1\r\nHost: {addr}"), "").0, 200);
        // the names of the loopback port are not names of this one
        assert_eq!(call(addr.port(), &format!("GET / HTTP/1.1\r\nHost: 127.0.0.1:{loopback}"), "").0, 403);
        assert_eq!(call(addr.port(), "GET / HTTP/1.1\r\nHost: mac.tail1.ts.net", "").0, 403);
        let token = pair(&t, loopback, "Pixel");
        let (status, _) = call(addr.port(), &format!("GET /v1/overview HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {token}"), "");
        assert_eq!(status, 200, "a paired phone reads on the home network too");
        assert_eq!(post(loopback, "/v1/messages", &token, r#"{"text":"hi"}"#).0, 202);
        let st = t.phone_web_set(&PhoneWebSet { ts_name: None, lan: Some(false) }, CLIENT_DESKTOP).unwrap();
        assert_eq!(st.lan_address, None);
        wait_for("the home network port to close", || TcpStream::connect(addr).is_err());
        // the main port, which tailscale serve points at, and the conversation stay through both switches
        assert_eq!((st.port, port), (Some(loopback), loopback));
        assert!(get(loopback, "/v1/messages", &token).1.contains("\"hi\""));
    }

    #[test]
    fn the_home_network_port_follows_the_machines_address_and_nothing_else_moves() {
        let (t, _d, port) = on("lanfollow", json!({ "reply": "", "actions": [] }));
        let here = Some(IpAddr::from([127, 0, 0, 1]));
        // switched off: an address opens nothing
        t.phone_web_lan_follow(here);
        assert_eq!(t.phone_web_status(CLIENT_DESKTOP).unwrap().lan_address, None);
        let first = t.phone_web_set(&PhoneWebSet { ts_name: None, lan: Some(true) }, CLIENT_DESKTOP).unwrap().lan_address.unwrap();
        let token = pair(&t, port, "Pixel");
        assert_eq!(post(port, "/v1/messages", &token, r#"{"text":"hi"}"#).0, 202);
        // the same address again: the same listener
        t.phone_web_lan_follow(here);
        assert_eq!(t.phone_web_status(CLIENT_DESKTOP).unwrap().lan_address.as_deref(), Some(first.as_str()));
        // off the network: closed, and the state says why
        t.phone_web_lan_follow(None);
        let st = t.phone_web_status(CLIENT_DESKTOP).unwrap();
        assert_eq!(st.lan_address, None);
        assert!(st.error.is_some_and(|e| e.contains("home network") || e.contains("mạng nội bộ")));
        let gone: SocketAddr = first.parse().unwrap();
        wait_for("the old home network port to close", || TcpStream::connect(gone).is_err());
        // back on a network: open again, the reason gone
        t.phone_web_lan_follow(here);
        let st = t.phone_web_status(CLIENT_DESKTOP).unwrap();
        let back: SocketAddr = st.lan_address.expect("it listens again").parse().unwrap();
        assert_eq!(st.error, None);
        assert_eq!(call(back.port(), &format!("GET / HTTP/1.1\r\nHost: {back}"), "").0, 200);
        // the main port and the conversation never moved
        assert_eq!(st.port, Some(port));
        assert!(get(port, "/v1/messages", &token).1.contains("\"hi\""));
    }

    #[test]
    fn a_code_pairs_one_phone_once_and_five_wrong_codes_drop_it() {
        let (t, _d, port) = on("pair", json!({ "reply": "", "actions": [] }));
        assert_eq!(post(port, "/pair", "", r#"{"code":"000000","name":"x"}"#).0, 403, "no code waits");
        let token = pair(&t, port, "Pixel");
        assert!(token.starts_with(TOKEN_PREFIX));
        let state = t.phone_web_status(CLIENT_DESKTOP).unwrap();
        assert_eq!((state.devices.len(), state.pairing_code), (1, None), "the code is used up");
        // the token is only a hash on the host
        let db = std::fs::read(_d.join("host.db")).unwrap();
        assert!(!db.windows(token.len()).any(|w| w == token.as_bytes()));
        let code = t.phone_web_pair(CLIENT_DESKTOP).unwrap().pairing_code.unwrap();
        let wrong = if code == "111111" { "222222" } else { "111111" };
        for _ in 0..WRONG_MAX {
            assert_eq!(post(port, "/pair", "", &json!({ "code": wrong, "name": "x" }).to_string()).0, 403);
        }
        assert_eq!(post(port, "/pair", "", &json!({ "code": code, "name": "x" }).to_string()).0, 403, "dropped after five wrong");
    }

    #[test]
    fn only_a_paired_phones_token_reads_and_a_revoked_one_stops_at_once() {
        let (t, _d, port) = on("token", json!({ "reply": "", "actions": [] }));
        assert_eq!(get(port, "/v1/overview", "iktp_nope").0, 401);
        assert_eq!(get(port, "/v1/overview", "ikt_an_api_token").0, 401, "an API token is not a phone's");
        let token = pair(&t, port, "Pixel");
        let (status, body) = get(port, "/v1/overview", &token);
        assert_eq!(status, 200, "{body}");
        assert!(body.contains("\"runs\"") && body.contains("\"gates\""));
        let device = t.phone_web_status(CLIENT_DESKTOP).unwrap().devices[0].id.clone();
        t.phone_web_revoke(&device, CLIENT_DESKTOP).unwrap();
        assert_eq!(get(port, "/v1/overview", &token).0, 401);
        assert_eq!(t.phone_web_unauthorized(), 3);
    }

    #[test]
    fn a_message_is_answered_and_a_proposal_waits_in_the_app_under_the_phone_and_never_by_a_typed_code() {
        let dir = std::env::temp_dir().join(format!("ikw-cwd-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let cwd = dir.to_string_lossy().to_string();
        let action = json!({ "type": "task", "title": "Fix it", "prompt": "fix", "cwd": cwd });
        let (t, _d, port) = on("chat", json!({ "reply": "Here is a proposal.", "actions": [action] }));
        t.phone_enable_host(); // the profile is the phone bot's: the folders a proposal may name
        t.phone_profile_set(&PhoneProfile { dirs: vec![cwd.clone()], start: Default::default() }, CLIENT_DESKTOP).unwrap();
        let token = pair(&t, port, "Pixel");
        let (status, body) = post(port, "/v1/messages", &token, r#"{"text":"make a task"}"#);
        assert_eq!(status, 202, "{body}");
        wait_for("the answer", || get(port, "/v1/messages?after=1", &token).1.contains("Here is a proposal."));
        let (_, body) = get(port, "/v1/messages?after=0", &token);
        let v: Value = serde_json::from_str(&body).unwrap();
        let texts: Vec<&str> = v["messages"].as_array().unwrap().iter().map(|m| m["text"].as_str().unwrap()).collect();
        assert_eq!(texts.len(), 3, "{texts:?}");
        assert!(texts[2].contains("ikeTerm") && !texts[2].contains("```"), "no card with a code: {texts:?}");
        let device = t.phone_web_status(CLIENT_DESKTOP).unwrap().devices[0].id.clone();
        let waiting = t.store.api_requests(Some("pending")).unwrap();
        assert_eq!(waiting.len(), 1);
        assert_eq!((waiting[0].token_id.clone(), waiting[0].token_name.as_str()), (format!("{PHONE_WEB_PREFIX}{device}"), "Pixel"));
        // a Discord proposal's real code, typed on the page, is a message like any other: nothing is approved
        let card = t.phone_propose(&json!([{ "type": "task", "title": "From Discord", "prompt": "p", "cwd": cwd }]), &crate::host::store::DISCORD).remove(0);
        // the last line says how: "duyệt 123456 · từ chối 123456"
        let code = card.lines().last().unwrap().split(|c: char| !c.is_ascii_digit()).find(|w| w.len() == 6).expect("the card has its code").to_string();
        let (status, _) = post(port, "/v1/messages", &token, &json!({ "text": format!("duyệt {code}") }).to_string());
        assert_eq!(status, 202);
        wait_for("the second answer", || {
            let b = get(port, "/v1/messages?after=3", &token).1;
            !b.contains("\"waiting\":true") && b.contains("proposal")
        });
        assert!(t.store.api_requests(Some("approved")).unwrap().is_empty());
        assert!(t.store.phone_proposal_by_code(&code).unwrap().is_some_and(|r| r.state == "pending"), "the Discord proposal still waits");
        // revoking the phone rejects what it asked, and only that
        t.phone_web_revoke(&device, CLIENT_DESKTOP).unwrap();
        let left = t.store.api_requests(Some("pending")).unwrap();
        assert!(left.iter().all(|r| r.token_id == crate::host::store::PHONE_TOKEN) && left.len() == 1, "{left:?}");
    }

    #[test]
    fn the_port_closes_when_turned_off_and_opens_again_when_turned_on() {
        let (t, _d, port) = on("onoff", json!({ "reply": "", "actions": [] }));
        assert!(t.phone_web_running());
        t.phone_web_enable(false, CLIENT_DESKTOP).unwrap();
        assert!(!t.phone_web_running());
        wait_for("the port to close", || TcpStream::connect(("127.0.0.1", port)).is_err());
        t.phone_web_enable(true, CLIENT_DESKTOP).unwrap();
        let again = t.phone_web_status(CLIENT_DESKTOP).unwrap().port.unwrap();
        assert_eq!(call(again, &format!("GET / HTTP/1.1\r\nHost: 127.0.0.1:{again}"), "").0, 200);
        assert_eq!(t.phone_web_status("hook").unwrap_err().code, ErrorCode::Forbidden, "the Desktop only");
    }

    #[test]
    fn a_phone_revoked_while_claude_is_asked_leaves_no_proposal_waiting() {
        let dir = std::env::temp_dir().join(format!("ikw-cwd2-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let cwd = dir.to_string_lossy().to_string();
        let (t, _d, _) = on("inflight", json!({ "reply": "", "actions": [] }));
        t.phone_enable_host();
        t.phone_profile_set(&PhoneProfile { dirs: vec![cwd.clone()], start: Default::default() }, CLIENT_DESKTOP).unwrap();
        let gate = Arc::new(Mutex::new(()));
        let held = gate.lock().unwrap();
        let (g, asked) = (gate.clone(), Arc::new(AtomicBool::new(false)));
        let seen = asked.clone();
        let ask: Ask = Arc::new(move |_: &str| {
            seen.store(true, Ordering::Relaxed);
            let _wait = g.lock().unwrap();
            Ok(json!({ "reply": "ok", "actions": [{ "type": "task", "title": "Late", "prompt": "p", "cwd": cwd }] }))
        });
        t.phone_web_enable(false, CLIENT_DESKTOP).unwrap();
        *t.phone_web.ask.lock().unwrap() = Some(ask);
        t.phone_web_enable(true, CLIENT_DESKTOP).unwrap();
        let port = t.phone_web_status(CLIENT_DESKTOP).unwrap().port.unwrap();
        let token = pair(&t, port, "Pixel");
        assert_eq!(post(port, "/v1/messages", &token, r#"{"text":"make one"}"#).0, 202);
        wait_for("Claude to be asked", || asked.load(Ordering::Relaxed));
        let device = t.phone_web_status(CLIENT_DESKTOP).unwrap().devices[0].id.clone();
        t.phone_web_revoke(&device, CLIENT_DESKTOP).unwrap();
        drop(held);
        let filed = |state: &str| t.store.api_requests(Some(state)).unwrap().into_iter().filter(|r| r.token_id.starts_with(PHONE_WEB_PREFIX)).count();
        wait_for("the late proposal to be rejected", || filed("rejected") == 1);
        assert_eq!(filed("pending"), 0);
    }

    #[test]
    fn polling_the_messages_is_not_logged() {
        let (t, d, port) = on("quiet", json!({ "reply": "", "actions": [] }));
        let token = pair(&t, port, "Pixel");
        for _ in 0..5 {
            assert_eq!(get(port, "/v1/messages?after=0", &token).0, 200);
        }
        assert_eq!(get(port, "/v1/overview", &token).0, 200);
        let log = EventLog::open(&d.join("events"), 1).unwrap();
        let calls: Vec<Value> = log.tail(0, 500).into_iter().filter(|e| e["type"] == "phone.call").collect();
        assert_eq!(calls.len(), 1, "only the overview: {calls:?}");
    }

    #[test]
    fn a_phone_cannot_flood_the_one_claude_call() {
        let (t, _d, port) = on("flood", json!({ "reply": "ok", "actions": [] }));
        // a Claude that does not answer until told
        let gate = Arc::new(Mutex::new(()));
        let held = gate.lock().unwrap();
        let g = gate.clone();
        let ask: Ask = Arc::new(move |_: &str| {
            let _wait = g.lock().unwrap();
            Ok(json!({ "reply": "ok", "actions": [] }))
        });
        t.phone_web_enable(false, CLIENT_DESKTOP).unwrap();
        *t.phone_web.ask.lock().unwrap() = Some(ask);
        t.phone_web_enable(true, CLIENT_DESKTOP).unwrap();
        let port2 = t.phone_web_status(CLIENT_DESKTOP).unwrap().port.unwrap();
        let _ = port;
        let token = pair(&t, port2, "Pixel");
        let statuses: Vec<u16> = (0..WAITING_MAX + 1).map(|i| post(port2, "/v1/messages", &token, &json!({ "text": format!("m{i}") }).to_string()).0).collect();
        assert_eq!(statuses.last(), Some(&429), "{statuses:?}");
        drop(held);
        wait_for("the answers", || !get(port2, "/v1/messages", &token).1.contains("\"waiting\":true"));
    }
}
