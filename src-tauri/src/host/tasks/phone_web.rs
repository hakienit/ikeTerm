//! The phone page (Phase 7, D1; docs/p7-phone-web-spec.md; Linear IKE-191): a page the user opens on their phone, served by the host of this
//! machine on a port of its own, apart from the API. It answers in words with the phone bot's core (`phone_answer`) and shows runs, Tasks and
//! the gates that wait, as the API's `GET /v1/*` does. A phone approves or rejects (its own proposals, and gates) with a PIN the user set in
//! the app (D2, IKE-192): through the loopback port only, unless the user allowed the home network at the address it listens on now.
//!
//! The port listens on 127.0.0.1 only; `tailscale serve` forwards to it from the user's tailnet. A phone pairs by a code the app shows and gets a
//! token of its own, kept on the host as a SHA-256 hash only. Every request must name this machine in `Host` (DNS rebinding) and, if a browser
//! sends `Origin`, name it there too. The server is the API's (`api.rs`): std only, bounded, `Connection: close`. Nothing here may panic.
use super::api::{drain, fail, read_request, run_summary, sha256_hex, status_of, write_bytes, Head, HttpRequest, Reply, CONNS_MAX, READ_WAIT, REQUEST_TIME};
use super::phone::{Ask, Conversation};
use super::phone_ops::{body_shown_as_written, how, unfenced_note};
use super::{err, from_store, Stopper, Tasks};
use super::items::ItemDecider;
use crate::host::store::{Owner, PhoneDevice, PhoneWebPin, PhoneWebRow, PHONE_TOKEN, PHONE_WEB_PREFIX};
use crate::host_proto::*;
use crate::lang::tr;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender, TrySendError};
use std::sync::{Arc, Mutex, TryLockError, Weak};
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
/// Wrong PINs, over all phones, before approving from a phone is locked until the Desktop unlocks it.
const PIN_WRONG_MAX: u32 = 5;
/// The Việc a phone lists at most (V1-6).
const PHONE_ITEMS_MAX: u32 = 30;
const SECURITY: &str = "Content-Security-Policy: default-src 'self'; frame-ancestors 'none'\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nCache-Control: no-store\r\n";

const PAGE: &[(&str, &str, &[u8])] = &[
    ("/", "text/html; charset=utf-8", include_bytes!("../../../phone-web/index.html")),
    ("/app.js", "text/javascript; charset=utf-8", include_bytes!("../../../phone-web/app.js")),
    ("/app.css", "text/css; charset=utf-8", include_bytes!("../../../phone-web/app.css")),
    ("/sw.js", "text/javascript; charset=utf-8", include_bytes!("../../../phone-web/sw.js")),
    ("/manifest.webmanifest", "application/manifest+json", include_bytes!("../../../phone-web/manifest.webmanifest")),
    ("/icon-192.png", "image/png", include_bytes!("../../../phone-web/icon-192.png")),
    ("/icon-512.png", "image/png", include_bytes!("../../../icons/icon.png")),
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
    /// Held from reading the wrong tries to writing them: guesses sent at once count one by one.
    pin: Mutex<()>,
    /// Held by the one close that runs: a close can wait for a measurement, and a queue of them would hold every connection.
    closing: Mutex<()>,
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

/// What binds an approval on the page to the run profile it was shown: a SHA-256 of the effective folders and run start (IKE-275, review m2).
pub(super) fn phone_profile_rev(p: &PhoneProfile) -> String {
    // the folders and how a run starts: what an approval depends on. The voice paths are not part of it.
    sha256_hex(&serde_json::to_string(&json!({ "dirs": p.dirs, "start": p.start })).unwrap_or_default())
}

/// A refusal the page tells apart by `code`, not by its words.
fn refuse(status: u16, code: &str, message: impl Into<String>) -> Reply {
    (status, json!({ "error": message.into(), "code": code }))
}

/// What a phone asks to decide, read from the body before the PIN is looked at. The one list of kinds the path accepts: V1-7 adds its own arm
/// here and inherits the PIN block.
enum Asked {
    Proposal { id: String, approve: bool, pin: String, body: Value },
    Gate { id: String, approve: bool, pin: String, body: Value },
    Item(PhoneClose),
    Stop(PhoneStop),
}

/// `{kind: "stop", pin}` and no other key (V1-7). No `Debug`, as `PhoneClose`: nothing can print the PIN.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PhoneStop {
    // read by nobody: declared so that `deny_unknown_fields` accepts the key
    #[serde(rename = "kind")]
    _kind: String,
    pin: String,
}

/// `{kind: "item", id, shownStatus, shownRev, pin}` and no other key. (Not `ItemClose`: that is the Desktop's command type in `host_proto`.)
/// No `Debug`: nothing can print it, the PIN included.
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct PhoneClose {
    // read by nobody: it is declared so that `deny_unknown_fields` accepts the key
    #[serde(rename = "kind")]
    _kind: String,
    id: String,
    shown_status: ItemStatus,
    shown_rev: u32,
    pin: String,
}

impl Asked {
    /// The body as the kind asks for it; a bad one is a 400 with no `code`, before the PIN, so it counts no try. The parse error of an item body
    /// is dropped: serde's words quote the value it refused, a PIN sent as a number included.
    fn read(raw: &[u8]) -> Result<Asked, Reply> {
        let body: Value = serde_json::from_slice(raw).map_err(|_| fail(400, "the body is JSON: {kind, id, approve, pin}"))?;
        let kind = body["kind"].as_str().unwrap_or_default().to_string();
        if kind == "item" {
            let bad = || fail(400, "the body is JSON: {kind: \"item\", id, shownStatus, shownRev, pin}");
            let c: PhoneClose = serde_json::from_value(body).map_err(|_| bad())?;
            super::items::id_ok(&c.id).map_err(|_| bad())?;
            return Ok(Asked::Item(c));
        }
        if kind == "stop" {
            // the serde error is dropped (it would quote the value it refused, a PIN sent as a number included)
            let c: PhoneStop = serde_json::from_value(body).map_err(|_| fail(400, "the body is JSON: {kind: \"stop\", pin}"))?;
            return Ok(Asked::Stop(c));
        }
        let (id, pin) = (body["id"].as_str().unwrap_or_default().to_string(), body["pin"].as_str().unwrap_or_default().to_string());
        let Some(approve) = body["approve"].as_bool().filter(|_| matches!(kind.as_str(), "proposal" | "gate") && !id.is_empty()) else {
            return Err(fail(400, "the body is JSON: {kind, id, approve, pin}"));
        };
        Ok(if kind == "proposal" { Asked::Proposal { id, approve, pin, body } } else { Asked::Gate { id, approve, pin, body } })
    }

    /// The PIN the block compares, for every kind.
    fn pin(&self) -> &str {
        match self {
            Asked::Proposal { pin, .. } | Asked::Gate { pin, .. } => pin,
            Asked::Item(c) => &c.pin,
            Asked::Stop(c) => &c.pin,
        }
    }
}

fn not_paired() -> Reply {
    refuse(403, "not_paired", tr("máy này không còn được gắn", "this phone is no longer paired"))
}

fn not_closable() -> Reply {
    refuse(400, "not_closable", tr("điện thoại chỉ đóng được Việc Đang làm hoặc Chờ duyệt", "a phone closes only a Việc in Đang làm or Chờ duyệt"))
}

fn not_found() -> Reply {
    refuse(404, "not_found", tr("không có Việc này", "no such Việc"))
}

/// `now` is one of three words, the page's three sentences: closed, cancelled, or anything else.
fn changed(now: ItemStatus) -> Reply {
    let word = match now {
        ItemStatus::Done => "done",
        ItemStatus::Cancelled => "cancelled",
        _ => "other",
    };
    (409, json!({ "error": tr("Việc đã đổi; hãy xem lại", "the Việc changed; look again"), "code": "changed", "now": word }))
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
        let pin = self.store.phone_web_pin().map_err(from_store)?;
        let (port, lan) = self.phone_web.run.lock().unwrap().as_ref().map_or((None, None), |r| (Some(r.port), r.lan.as_ref().map(|(a, _)| *a)));
        let (lan_address, lan_ip_now) = (lan.map(|a| a.to_string()), lan.map(|a| a.ip().to_string()));
        Ok(PhoneWebState {
            enabled: row.enabled,
            running: self.phone_web_running(),
            port,
            lan: row.lan,
            lan_address,
            pairing_code: self.phone_web.pairing.lock().unwrap().as_ref().filter(|c| c.expires > Instant::now()).map(|c| c.code.clone()),
            ts_name: row.ts_name,
            devices: devices.into_iter().map(|d| PhoneDeviceInfo { id: d.id, name: d.name, created_at: d.created_at, last_seen: d.last_seen }).collect(),
            approvals: true,
            pin_set: pin.hash.is_some(),
            pin_locked: pin.wrong >= PIN_WRONG_MAX,
            lan_approve: lan_ip_now.is_some() && pin.lan_approve_ip == lan_ip_now,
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
        let _ = self.log.append(None, "phone.web_enabled", json!({ "enabled": enabled }));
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
        let _ = self.log.append(None, "phone.web_code", json!({}));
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
        let row_lan = row.lan;
        let pin = match a.pin.as_deref() {
            None => None,
            Some("") => Some(None),
            Some(p) if (6..=12).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()) => Some(Some(p)),
            Some(_) => return Err(err(ErrorCode::InvalidArgs, "the PIN is 6 to 12 digits")),
        };
        self.store.phone_web_put(&PhoneWebRow { ts_name, lan, ..row }).map_err(from_store)?;
        if let Some(pin) = pin {
            // a decision weighing the old PIN finishes first, so its count is not written over the new PIN's
            let _g = self.phone_web.pin.lock().unwrap();
            let salt = random_hex(16)?;
            let hash = pin.map(|p| sha256_hex(&format!("{salt}{p}")));
            self.store.phone_web_pin_set(hash.as_deref(), hash.as_ref().map(|_| salt.as_str())).map_err(from_store)?;
            let _ = self.log.append(None, "phone.pin_set", json!({ "set": hash.is_some() }));
        }
        // only the home network's listener opens or closes: the main port and the conversations stay
        let mut run = self.phone_web.run.lock().unwrap();
        if let Some(r) = run.as_mut() {
            match (lan, r.lan.take()) {
                (true, None) => r.lan = self.phone_web_lan_open(lan_ip()),
                (true, open) => r.lan = open,
                (false, Some((_, stop))) => stop.store(true, Ordering::Relaxed),
                (false, None) => {}
            }
            // approving from the home network: at the address it listens on now, and only while it does
            match (a.lan_approve, r.lan.as_ref()) {
                (Some(true), Some((addr, _))) => self.store.phone_web_lan_approve(Some(&addr.ip().to_string())).map_err(from_store)?,
                (Some(true), None) => return Err(err(ErrorCode::InvalidArgs, "open the page on the home network first")),
                _ => {}
            }
        } else if a.lan_approve == Some(true) {
            return Err(err(ErrorCode::InvalidArgs, "open the page on the home network first"));
        }
        if a.lan_approve == Some(false) || !lan {
            self.store.phone_web_lan_approve(None).map_err(from_store)?;
        }
        if !lan {
            *self.phone_web.lan_error.lock().unwrap() = None;
        }
        drop(run);
        // the home network and approving from it are what the PIN guards: each change is in the log (IKE-224)
        if lan != row_lan || a.lan_approve.is_some() {
            let _ = self.log.append(None, "phone.web_set", json!({ "lan": lan, "lanApprove": a.lan_approve }));
        }
        self.phone_web_state()
    }

    /// The phone's token stops working now, its conversation goes, and what it asked that waits is rejected.
    pub fn phone_web_revoke(&self, device: &str, client: &str) -> Result<PhoneWebState, ErrorBody> {
        self.phone_web_must_be_on(client)?;
        if !self.store.phone_device_delete(device).map_err(from_store)? {
            return Err(err(ErrorCode::NotFound, format!("no phone {device}")));
        }
        self.phone_web.chats.lock().unwrap().remove(device);
        Conversation::forget(self.store.dir(), device);
        let _ = self.store.phone_proposals_reject(&format!("{PHONE_WEB_PREFIX}{device}"), "the phone was revoked");
        let _ = self.log.append(None, "phone.device_revoked", json!({ "device": device }));
        self.phone_web_state()
    }

    /// Phones may approve again after five wrong PINs.
    pub fn phone_web_unlock(&self, client: &str) -> Result<PhoneWebState, ErrorBody> {
        self.phone_web_must_be_on(client)?;
        let _g = self.phone_web.pin.lock().unwrap();
        self.store.phone_web_pin_wrong(0).map_err(from_store)?;
        drop(_g);
        let _ = self.log.append(None, "phone.pin_unlocked", json!({}));
        self.phone_web_state()
    }

    /// Why a phone may not decide now, as the code the page reads; `None` when it may (then the PIN is what is left to check). `lan`: the
    /// home network's port took the request, at this address.
    fn phone_web_cannot_decide(pin: &PhoneWebPin, lan: Option<SocketAddr>) -> Option<&'static str> {
        if lan.is_some_and(|a| pin.lan_approve_ip.as_deref() != Some(a.ip().to_string().as_str())) {
            Some("lan")
        } else if pin.hash.is_none() {
            Some("no_pin")
        } else if pin.wrong >= PIN_WRONG_MAX {
            Some("locked")
        } else {
            None
        }
    }

    /// Whether the chat may tell the user to approve on the phone page: it is on, has a PIN and is not locked. `Err` says which (`off`, `no_pin`,
    /// `locked`). The home-network switch is not part of it: the chat cannot know which port the phone uses.
    pub(super) fn phone_web_can_approve(&self) -> Result<(), &'static str> {
        if self.phone_web.run.lock().unwrap_or_else(|e| e.into_inner()).is_none() {
            return Err("off");
        }
        let pin = self.store.phone_web_pin().map_err(|_| "no_pin")?;
        match Self::phone_web_cannot_decide(&pin, None) {
            None => Ok(()),
            Some("no_pin") => Err("no_pin"),
            Some(_) => Err("locked"),
        }
    }

    /// `{kind: "proposal"|"gate", id, approve, pin}` (and `profileRev` to approve a proposal) or `{kind: "item", id, shownStatus, shownRev, pin}`:
    /// the body is read first (a bad one is a 400 that counts no try), then the PIN checks in the order the spec gives (section 11), shared by
    /// every kind and before anything is read, then the decision, written as made by this phone. A proposal must be this phone's own or the
    /// Discord bot's. `device` is the row the token proved.
    fn phone_web_decide(&self, device: &PhoneDevice, req: &HttpRequest, lan: Option<SocketAddr>) -> Result<Reply, Reply> {
        let asked = Asked::read(&req.body)?;
        {
            let _g = self.phone_web.pin.lock().unwrap();
            let p = self.store.phone_web_pin().map_err(|e| fail(500, e))?;
            match Self::phone_web_cannot_decide(&p, lan) {
                Some("lan") => return Err(refuse(403, "lan", "approving from the home network is off: approve through Tailscale")),
                Some("no_pin") => return Err(refuse(403, "no_pin", "set a PIN in ikeTerm › Settings first")),
                Some(_) => return Err(refuse(423, "locked", "approving from a phone is locked: unlock it in ikeTerm › Settings")),
                None => {}
            }
            let salt = p.salt.unwrap_or_default();
            if p.hash.as_deref() != Some(sha256_hex(&format!("{salt}{}", asked.pin())).as_str()) {
                let wrong = p.wrong + 1;
                self.store.phone_web_pin_wrong(wrong).map_err(|e| fail(500, e))?;
                let _ = self.log.append(None, "phone.pin_wrong", json!({ "device": device.id, "wrong": wrong }));
                if wrong >= PIN_WRONG_MAX {
                    let _ = self.log.append(None, "phone.pin_locked", json!({ "device": device.id }));
                    return Err(refuse(423, "locked", "approving from a phone is locked: unlock it in ikeTerm › Settings"));
                }
                return Err((403, json!({ "error": "the PIN is wrong", "code": "wrong_pin", "left": PIN_WRONG_MAX - wrong })));
            }
            if p.wrong > 0 {
                self.store.phone_web_pin_wrong(0).map_err(|e| fail(500, e))?;
            }
        }
        let (kind, id, approve, body) = match &asked {
            Asked::Stop(_) => return self.phone_web_stop_all(device),
            Asked::Item(c) => {
                let done = self.phone_web_close(device, &c.id, c.shown_status, c.shown_rev)?;
                let _ = self.log.append(None, "phone.web_decided", json!({ "device": device.id, "kind": "item", "id": c.id }));
                return Ok(done);
            }
            Asked::Proposal { id, approve, body, .. } => ("proposal", id.as_str(), *approve, body),
            Asked::Gate { id, approve, body, .. } => ("gate", id.as_str(), *approve, body),
        };
        let me = Self::phone_web_me(device);
        let by = me.by();
        let missing = || refuse(404, "not_found", "nothing waits by that id");
        let decided = |m: String| refuse(409, "decided", m);
        let (text, state) = if kind == "proposal" {
            self.phone_expire();
            let own = format!("{PHONE_WEB_PREFIX}{}", device.id);
            let r = self.store.api_request(id).map_err(|e| fail(500, e))?.filter(|r| r.token_id == own || r.token_id == PHONE_TOKEN).ok_or_else(missing)?;
            if r.state != "pending" {
                return Err(decided("the proposal is decided already".into()));
            }
            // an approval is bound to what the page showed: a body with a hidden character is rejected only, and the run profile is the
            // one the page loaded. A rejection needs neither. `phone_decide_request` checks both again.
            let shown_rev = body["profileRev"].as_str();
            if approve {
                if !body_shown_as_written(&r.body) {
                    return Err(refuse(403, "app_only", "this proposal is approved in ikeTerm only"));
                }
                if shown_rev != Some(phone_profile_rev(&self.phone_profile()).as_str()) {
                    return Err(refuse(409, "profile_changed", "the run profile changed"));
                }
            }
            let text = self.phone_decide_request(&r, approve, by, shown_rev).map_err(decided)?;
            // what it ended as: made ("approved"), "rejected", or approved but not made ("failed", the text says why)
            (text, self.store.api_request(id).ok().flatten().map(|r| r.state).unwrap_or_default())
        } else {
            // what the page showed of a push gate binds the approval (IKE-273)
            let shown = |k: &str| body[k].as_str().map(str::to_owned);
            let a = GateDecide { id: id.into(), approve, head: shown("head"), stamp: shown("stamp"), text_hash: shown("textHash") };
            match self.gate_decide_by(&a, by) {
                Ok(g) => (tr(if approve { "Đã duyệt gate." } else { "Đã từ chối gate." }, if approve { "Gate approved." } else { "Gate rejected." }).to_string(), g.state.as_str().to_string()),
                Err(e) if e.code == ErrorCode::NotFound => return Err(missing()),
                Err(e) if e.code == ErrorCode::Exists => return Err(decided(e.message)),
                Err(e) => return Err(fail(status_of(&e), e.message)),
            }
        };
        let _ = self.log.append(None, "phone.web_decided", json!({ "device": device.id, "name": device.name, "kind": kind, "id": id, "approve": approve }));
        Ok((200, json!({ "message": text, "state": state })))
    }

    /// The stop of everything automatic by this phone (V1-7), after the body and the PIN passed. It ends the runs of the blocked classes and waits
    /// for its own sweep, so the answer has the final counts. The audit actor is the word `phone` and the device's id (never its name) is the
    /// decider. A store that cannot write the stop is a fixed 500: the store's words go to the log only.
    fn phone_web_stop_all(&self, device: &PhoneDevice) -> Result<Reply, Reply> {
        match self.automatic_stop_and_wait(&Stopper::Phone(device.id.clone())) {
            Ok(done) => {
                let _ = self.log.append(None, "phone.web_decided", json!({ "device": device.id, "kind": "stop" }));
                let (ended, failed) = (done.state.ended, done.state.failed);
                let k_vi = if failed > 0 { format!(", {failed} lần không dừng được") } else { String::new() };
                let k_en = if failed > 0 { format!(", {failed} could not be") } else { String::new() };
                let message = tr(
                    format!("Đã dừng việc tự chạy. Đã dừng {ended} lần chạy hoặc kiểm tra{k_vi}. Lệnh lấy dữ liệu của monitor và push đã duyệt vẫn chạy; lần chạy nối với một Việc không bị hủy, dừng ở ranh giới giai đoạn, chạy tiếp khi bật lại, trừ khi host khởi động lại. Những gì lần chạy đã ghi vẫn còn; hãy xem lại thư mục trên máy."),
                    format!("Automatic work is stopped. {ended} runs or checks ended{k_en}. A monitor's fetch commands and an approved push still run; a run linked to a Việc is not cancelled, it waits at its stage boundary and goes on after re-arm, unless the host restarts. What a run wrote stays; check the folder on the computer."),
                );
                Ok((200, json!({ "message": message, "state": "stopped", "ended": ended, "failed": failed })))
            }
            Err(e) => {
                let _ = self.log.append(None, "phone.stop_failed", json!({ "device": device.id, "reason": e.message }));
                Err(fail(500, tr("host chưa ghi được trạng thái dừng; hãy dùng lệnh stop-automatic trên máy", "the host could not write the stop; use the stop-automatic command on the machine")))
            }
        }
    }

    /// The one decider of a phone, for every kind: the id of the device the token proved. The name was chosen by the phone and two may share it.
    fn phone_web_me(device: &PhoneDevice) -> ItemDecider {
        ItemDecider::phone(&device.id)
    }

    /// The close of a Việc by this phone, after the body and the PIN passed. `device` is the row the token proved (`phone_device_use`); only its
    /// id is used, never its name. In order: still paired, a status that can close, the phone's own going check (D14), then the close.
    fn phone_web_close(&self, device: &PhoneDevice, id: &str, shown: ItemStatus, rev: u32) -> Result<Reply, Reply> {
        if !self.store.item_device_paired(&device.id).map_err(|e| self.close_fault(device, id, &e))? {
            return Err(not_paired());
        }
        if !matches!(shown, ItemStatus::Doing | ItemStatus::Review) {
            return Err(not_closable());
        }
        if let Some(refused) = self.phone_web_open(id, device, shown)? {
            return Err(refused);
        }
        // never waited for: a second close is told at once
        let _one = match self.phone_web.closing.try_lock() {
            Ok(one) => one,
            Err(TryLockError::Poisoned(p)) => p.into_inner(),
            Err(TryLockError::WouldBlock) => return Err(refuse(409, "closing", tr("Đang đóng một Việc. Thử lại sau một chút.", "A Việc is being closed. Try again shortly."))),
        };
        match self.item_close_by(id, &Self::phone_web_me(device), shown, rev, None) {
            Ok(item) => Ok((200, json!({ "message": tr(format!("Đã đóng {}.", item.key), format!("{} closed.", item.key)), "state": "done" }))),
            Err(e) => Err(self.phone_web_refused(device, id, shown, e)),
        }
    }

    /// D14: `Some(answer)` when work of the Việc is open for the phone (a lần chạy going, a linked workflow run in `running`, a linked Plan
    /// approved or running): `404` when the Việc is gone, `409 changed` when its status is not the shown one, else `409 going`. The one caller of
    /// `phone_going`. It reads ids and states only.
    fn phone_web_open(&self, id: &str, device: &PhoneDevice, shown: ItemStatus) -> Result<Option<Reply>, Reply> {
        if !self.store.phone_going(id).map_err(|e| self.close_fault(device, id, &e))? {
            return Ok(None);
        }
        Ok(Some(match self.store.item_gate(id).map_err(|e| self.close_fault(device, id, &e))? {
            None => not_found(),
            Some(g) if g.status != shown => changed(g.status),
            Some(_) => refuse(409, "going", tr("dừng Lượt giao trước", "stop the run of the Lượt giao first")),
        }))
    }

    /// A fault of the store on the close path: a fixed 500 with no `code`. The store's own words never leave the host (they may name a table or a
    /// column); they go to the log with the device and the Việc id, which are ids and never a title or the PIN.
    fn close_fault(&self, device: &PhoneDevice, id: &str, why: &str) -> Reply {
        let _ = self.log.append(None, "phone.close_failed", json!({ "device": device.id, "id": id, "reason": why }));
        fail(500, tr("host chưa đọc hoặc ghi được Việc lúc này; hãy thử lại hoặc mở ikeTerm", "the host could not read or write the Việc now; try again or open ikeTerm"))
    }

    /// A refusal of `item_close_by`, told apart by what is read after it, never by its words (they follow the app language). A read that
    /// fails is a plain 500.
    fn phone_web_refused(&self, device: &PhoneDevice, id: &str, shown: ItemStatus, e: ErrorBody) -> Reply {
        let told = || -> Result<Reply, Reply> {
            Ok(match e.code {
                ErrorCode::NotFound => not_found(),
                ErrorCode::Forbidden => {
                    if self.store.item_device_paired(&device.id).map_err(|e| self.close_fault(device, id, &e))? {
                        refuse(403, "audit", e.message.clone())
                    } else {
                        not_paired()
                    }
                }
                ErrorCode::Exists => match self.phone_web_open(id, device, shown)? {
                    Some(r) => r,
                    None => match self.store.item_gate(id).map_err(|e| self.close_fault(device, id, &e))? {
                        None => not_found(),
                        Some(g) => changed(g.status),
                    },
                },
                // that refusal's own text names checks: neither the phone nor the event log gets it
                ErrorCode::GateRequired => refuse(409, "checks", tr("Kiểm tra bắt buộc chưa đạt. Mở ikeTerm để xem và đóng.", "Required checks have not passed. Open ikeTerm to see them and close.")),
                // the id, the shown status and the device were checked before the close, so `InvalidArgs` here is a store or audit fault (`from_store`
                // gives it to any store text that is not "database..." or "host.db..."), and `Internal` is one too: neither is a refusal of the phone
                _ => self.close_fault(device, id, &e.message),
            })
        };
        told().unwrap_or_else(|r| r)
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
                let _ = self.store.phone_web_lan_approve(None);
                return None;
            }
        };
        *self.phone_web.lan_error.lock().unwrap() = None;
        // approving from the home network was allowed at one address only: on any other (a new network, or the host started again
        // elsewhere) it turns off, and the user turns it on again there
        if self.store.phone_web_pin().ok().and_then(|p| p.lan_approve_ip).is_some_and(|ip| l.local_addr().is_ok_and(|a| a.ip().to_string() != ip)) {
            let _ = self.store.phone_web_lan_approve(None);
        }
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
                let (status, body) = self.phone_web_call(&req, lan);
                write_bytes(&mut s, status, "application/json", SECURITY, body.to_string().as_bytes());
            }
            Err((status, body)) => write_bytes(&mut s, status, "application/json", SECURITY, body.to_string().as_bytes()),
        }
        drain(&mut s);
    }

    fn phone_web_call(&self, req: &HttpRequest, lan: Option<SocketAddr>) -> Reply {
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
        let reply = self.phone_web_route(&device, req, lan).unwrap_or_else(|r| r);
        if !poll || reply.0 != 200 {
            let _ = self.log.append(None, "phone.call", json!({ "device": device.id, "method": req.method, "path": req.path, "status": reply.0, "lan": lan.is_some() }));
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
        let _ = self.log.append(None, "phone.device_paired", json!({ "device": d.id, "name": d.name }));
        Ok((200, json!({ "token": token, "device": { "id": d.id, "name": d.name } })))
    }

    fn phone_web_route(&self, device: &PhoneDevice, req: &HttpRequest, lan: Option<SocketAddr>) -> Result<Reply, Reply> {
        let e = |e: ErrorBody| fail(status_of(&e), e.message);
        match (req.method.as_str(), req.path.as_str()) {
            ("GET", "/v1/overview") => {
                let runs = self.wfrun_list(&WfRunList { workflow: None, state: None, limit: Some(20) }).map_err(e)?;
                let tasks = self.list(&TaskList { observed: None, limit: Some(30), before: None }).map_err(e)?;
                let gates = self.gate_list(&GateList { task: None, state: Some(GateState::Pending), limit: Some(20) }).map_err(e)?;
                self.phone_expire();
                let owner = format!("{PHONE_WEB_PREFIX}{}", device.id);
                let start = self.phone_profile().start;
                let proposals: Vec<Value> = self
                    .store
                    .api_requests(Some("pending"))
                    .map_err(|e| fail(500, e))?
                    .into_iter()
                    .filter(|r| r.token_id == owner || r.token_id == PHONE_TOKEN)
                    .map(|r| {
                        // all the user approves, as the Discord card shows it: the page writes it as text. `from` says who filed it; `appOnly`,
                        // that a hidden character makes it the app's to approve (the page may only reject it)
                        // the body first, the host's fields after it: a body key named `from` or `appOnly` can never overwrite them
                        let mut p = json!({});
                        if let (Some(m), Some(b)) = (p.as_object_mut(), r.body.as_object()) {
                            m.extend(b.iter().map(|(k, v)| (k.clone(), v.clone())));
                            m.insert("id".into(), json!(r.id));
                            m.insert("kind".into(), json!(r.kind));
                            m.insert("createdAt".into(), json!(r.created_at));
                            m.insert("from".into(), json!(if r.token_id == PHONE_TOKEN { "discord" } else { "phone" }));
                            m.remove("appOnly");
                            if !body_shown_as_written(&r.body) {
                                m.insert("appOnly".into(), json!(true));
                            }
                            if r.kind == "run" {
                                let cost = self.retry_cost(r.body["workflow"].as_str().unwrap_or_default());
                                m.insert("how".into(), json!([Some(how(&start)), cost].into_iter().flatten().collect::<Vec<_>>().join(" · ")));
                            }
                        }
                        p
                    })
                    .collect();
                let pin = self.store.phone_web_pin().map_err(|e| fail(500, e))?;
                let why = Self::phone_web_cannot_decide(&pin, lan);
                let title_out = self.titles_out();
                let gates: Vec<Value> = gates
                    .iter()
                    .map(|g| {
                        let title = self.task(&g.task_id).map(|t| title_out(&t)).unwrap_or_default();
                        let run = g.run.as_deref().and_then(|r| self.wfrun_get(r).ok()).map(|r| r.name);
                        let mut v = json!({ "id": g.id, "kind": g.kind, "task": g.task_id, "title": title, "run": run, "stage": g.label.as_ref().or(g.stage.as_ref()), "createdAt": g.created_at });
                        // that a check fixer changed files, and whether deciding ones are among them: no check's name
                        if let Some(c) = &g.check_fix {
                            v["checkFix"] = json!(c);
                        }
                        // the stages a condition passed over since the approval before (AC69)
                        if !g.passed_over.is_empty() {
                            v["passedOver"] = json!(g.passed_over);
                        }
                        // all of what a push gate sends, as the Desktop shows it: the page writes it as text
                        if let Some(p) = &g.push {
                            v["push"] = json!(p);
                        }
                        v
                    })
                    .collect();
                let mut v = json!({
                        "device": { "id": device.id, "name": device.name },
                        "runs": runs.iter().map(run_summary).collect::<Vec<_>>(),
                        "tasks": tasks.iter().map(|t| json!({ "id": t.id, "title": title_out(t), "state": t.observed, "createdAt": t.created_at })).collect::<Vec<_>>(),
                        "gates": gates,
                        "proposals": proposals,
                        "profileRev": phone_profile_rev(&self.phone_profile()),
                        "canDecide": why.is_none(),
                        "why": why,
                        // the page shows it above what waits, when a run or a gate does (IKE-228)
                        "unfenced": unfenced_note(&crate::host::runtime::claude::sandbox::state(self.store.dir())),
                });
                // whether the host is stopped (V1-7): a failed read leaves the key out, as an old host does
                if let Ok(stopped) = self.store.guard_stopped() {
                    v["automatic"] = json!(if stopped { "stopped" } else { "running" });
                }
                // the Việc a phone lists (V1-6): a failed read leaves the keys out and says so, it does not take the gates away. The error text is
                // the store's and is not sent
                match self.store.phone_items(PHONE_ITEMS_MAX) {
                    Ok((items, cut)) => {
                        v["items"] = json!(items);
                        v["itemsCut"] = json!(cut);
                    }
                    Err(_) => v["itemsError"] = json!(true),
                }
                Ok((200, v))
            }
            ("GET", "/v1/messages") => {
                let after: u64 = req.query.split('&').find_map(|kv| kv.strip_prefix("after=")).and_then(|v| v.parse().ok()).unwrap_or(0);
                let chats = self.phone_web.chats.lock().unwrap();
                let chat = chats.get(device.id.as_str());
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
                let chat = chats.entry(device.id.clone()).or_insert_with(|| Chat { convo: Conversation::load(self.store.dir(), &device.id), ..Default::default() });
                if chat.waiting >= WAITING_MAX {
                    return Err(fail(429, "wait for the answers before you send more"));
                }
                match queue.try_send((device.id.clone(), device.name.clone(), text.clone())) {
                    Ok(()) => {
                        chat.waiting += 1;
                        let id = chat.push(true, text);
                        Ok((202, json!({ "id": id })))
                    }
                    Err(TrySendError::Full(_)) => Err(fail(429, "the bot is busy; send again in a moment")),
                    Err(TrySendError::Disconnected(_)) => Err(fail(503, "the phone page is off")),
                }
            }
            ("POST", "/v1/decide") => self.phone_web_decide(device, req, lan),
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
        let dir = t.store.dir().to_path_buf();
        drop(t);
        // revoked meanwhile: what it was answered goes nowhere
        if let Some(c) = chats.lock().unwrap().get_mut(&device) {
            convo.save(&dir, &device);
            c.convo = convo;
            c.waiting = c.waiting.saturating_sub(1);
            for m in out {
                c.push(false, m.text);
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
        crate::host::runtime::claude::sandbox::allow_unfenced_for_tests(&dir);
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
    fn what_installs_the_page_is_served_without_a_token_under_the_same_headers() {
        let (_t, _d, port) = on("install", json!({ "reply": "", "actions": [] }));
        for (path, kind) in [("/sw.js", "text/javascript"), ("/manifest.webmanifest", "application/manifest+json"), ("/icon-192.png", "image/png"), ("/icon-512.png", "image/png")] {
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            let _ = write!(s, "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n");
            let mut out = Vec::new();
            let _ = s.read_to_end(&mut out);
            let head = String::from_utf8_lossy(&out[..out.windows(4).position(|w| w == b"\r\n\r\n").unwrap()]).to_string();
            assert!(head.starts_with("HTTP/1.1 200") && head.contains(kind) && head.contains("Content-Security-Policy: default-src 'self'") && head.contains("nosniff"), "{path}: {head}");
        }
        let manifest: Value = serde_json::from_slice(PAGE.iter().find(|(p, ..)| *p == "/manifest.webmanifest").unwrap().2).unwrap();
        for icon in manifest["icons"].as_array().unwrap() {
            assert!(PAGE.iter().any(|(p, ..)| Some(*p) == icon["src"].as_str()), "{icon}");
        }
    }

    #[test]
    fn the_tailnet_name_is_allowed_once_the_user_gives_it() {
        let (t, _d, port) = on("tsname", json!({ "reply": "", "actions": [] }));
        let ts = "GET / HTTP/1.1\r\nHost: mac.tail1234.ts.net\r\nOrigin: https://mac.tail1234.ts.net";
        assert_eq!(call(port, ts, "").0, 403);
        assert!(t.phone_web_set(&PhoneWebSet { ts_name: Some("evil.example".into()), lan: None, ..Default::default() }, CLIENT_DESKTOP).is_err());
        t.phone_web_set(&PhoneWebSet { ts_name: Some("Mac.tail1234.ts.net.".into()), lan: None, ..Default::default() }, CLIENT_DESKTOP).unwrap();
        assert_eq!(call(port, ts, "").0, 200);
    }

    #[test]
    fn the_home_network_port_opens_only_when_turned_on_and_answers_only_to_its_own_address() {
        let (t, _d, port) = on("lan", json!({ "reply": "", "actions": [] }));
        let st = t.phone_web_status(CLIENT_DESKTOP).unwrap();
        assert_eq!((st.lan, st.lan_address), (false, None), "off unless turned on");
        t.phone_web_set(&PhoneWebSet { ts_name: Some("mac.tail1.ts.net".into()), lan: None, ..Default::default() }, CLIENT_DESKTOP).unwrap();
        let st = t.phone_web_set(&PhoneWebSet { ts_name: None, lan: Some(true), ..Default::default() }, CLIENT_DESKTOP).unwrap();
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
        let st = t.phone_web_set(&PhoneWebSet { ts_name: None, lan: Some(false), ..Default::default() }, CLIENT_DESKTOP).unwrap();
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
        let first = t.phone_web_set(&PhoneWebSet { ts_name: None, lan: Some(true), ..Default::default() }, CLIENT_DESKTOP).unwrap().lan_address.unwrap();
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

    fn decide(port: u16, host: &str, token: &str, body: Value) -> (u16, Value) {
        let (status, b) = call(port, &format!("POST /v1/decide HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {token}"), &body.to_string());
        (status, serde_json::from_str(&b).unwrap_or(Value::Null))
    }

    /// The device behind a token.
    fn paired(t: &Tasks, token: &str) -> PhoneDevice {
        t.store.phone_device_use(&sha256_hex(token), false).unwrap().unwrap()
    }

    /// The profile revision the overview carries now: what a page sends back with an approval.
    fn profile_rev(port: u16, token: &str) -> String {
        serde_json::from_str::<Value>(&get(port, "/v1/overview", token).1).unwrap()["profileRev"].as_str().unwrap().to_string()
    }

    fn set(t: &Tasks, a: PhoneWebSet) -> Result<PhoneWebState, ErrorBody> {
        t.phone_web_set(&a, CLIENT_DESKTOP)
    }

    /// A Task with a `before_run` gate that waits: what a phone may decide.
    fn gate(t: &Tasks) -> String {
        let cwd = std::env::temp_dir().to_string_lossy().to_string();
        let task = t.create(&NewTask { title: "Ship it".into(), prompt: "p".into(), cwd, repo: None, legacy: None, grant: None }).unwrap();
        t.store.gate_ensure(&task.id, GateKind::BeforeRun, None).unwrap().0.id
    }

    #[test]
    fn a_phone_decides_only_with_the_pin_and_five_wrong_pins_lock_it_until_the_app_unlocks() {
        let (t, _d, port) = on("pin", json!({ "reply": "", "actions": [] }));
        let host = format!("127.0.0.1:{port}");
        let token = pair(&t, port, "Pixel");
        let g = gate(&t);
        let ask = |pin: &str| decide(port, &host, &token, json!({ "kind": "gate", "id": g, "approve": true, "pin": pin }));
        let (status, v) = ask("123456");
        assert_eq!((status, v["code"].as_str()), (403, Some("no_pin")), "no PIN: no phone decides");
        for bad in ["12345", "1234567890123", "12345a", " 123456"] {
            assert!(set(&t, PhoneWebSet { pin: Some(bad.into()), ..Default::default() }).is_err(), "{bad}");
        }
        let st = set(&t, PhoneWebSet { pin: Some("482913".into()), ..Default::default() }).unwrap();
        assert!(st.approvals && st.pin_set && !st.pin_locked);
        // what a Desktop sends a host before D2 when it saves the tailnet name: no field that host would refuse
        assert_eq!(serde_json::to_value(PhoneWebSet { ts_name: Some("a.ts.net".into()), ..Default::default() }).unwrap(), json!({ "tsName": "a.ts.net", "lan": null }));
        // the PIN is only a salted hash on the host, and turning the page off and on keeps it
        // the stored fields are not the PIN (a byte search of the file would match the random hex of ids by chance, about 5e-5 a run)
        let kept = t.store.phone_web_pin().unwrap();
        assert!(kept.hash.is_some() && kept.salt.is_some());
        assert!(kept.hash.as_deref() != Some("482913") && kept.salt.as_deref() != Some("482913"));
        t.phone_web_enable(false, CLIENT_DESKTOP).unwrap();
        let port = t.phone_web_enable(true, CLIENT_DESKTOP).unwrap().port.unwrap();
        let host = format!("127.0.0.1:{port}");
        let ask = |pin: &str| decide(port, &host, &token, json!({ "kind": "gate", "id": g, "approve": true, "pin": pin }));
        assert!(t.phone_web_status(CLIENT_DESKTOP).unwrap().pin_set);
        // a wrong PIN counts; a right one starts the count again
        for left in [4, 3] {
            let (status, v) = ask("000000");
            assert_eq!((status, v["code"].as_str(), v["left"].as_u64()), (403, Some("wrong_pin"), Some(left)));
        }
        let (status, v) = decide(port, &host, &token, json!({ "kind": "gate", "id": "gt-nope", "approve": true, "pin": "482913" }));
        assert_eq!((status, v["code"].as_str()), (404, Some("not_found")));
        // guesses sent at once count one by one: never more than five, then locked
        let guesses: Vec<_> = (0..12).map(|_| { let (h, tk, g) = (host.clone(), token.clone(), g.clone()); std::thread::spawn(move || decide(port, &h, &tk, json!({ "kind": "gate", "id": g, "approve": true, "pin": "000000" })).0) }).collect();
        let statuses: Vec<u16> = guesses.into_iter().map(|h| h.join().unwrap()).collect();
        assert_eq!(statuses.iter().filter(|s| **s == 403).count(), 4, "{statuses:?}");
        assert!(statuses.iter().all(|s| matches!(s, 403 | 423)), "{statuses:?}");
        let (status, v) = ask("482913");
        assert_eq!((status, v["code"].as_str()), (423, Some("locked")), "locked: the right PIN does not open it");
        assert!(t.phone_web_status(CLIENT_DESKTOP).unwrap().pin_locked);
        assert_eq!(t.store.gate_get(&g).unwrap().unwrap().state, GateState::Pending);
        t.phone_web_unlock(CLIENT_DESKTOP).unwrap();
        let (status, v) = ask("482913");
        assert_eq!((status, v["state"].as_str()), (200, Some("approved")), "{v}");
        let done = t.store.gate_get(&g).unwrap().unwrap();
        assert_eq!((done.state, done.decided_by.as_deref()), (GateState::Approved, Some(format!("phone:{}", paired(&t, &token).id).as_str())));
        let (status, v) = ask("482913");
        assert_eq!((status, v["code"].as_str()), (409, Some("decided")));
        // an empty PIN takes it away
        assert!(!set(&t, PhoneWebSet { pin: Some(String::new()), ..Default::default() }).unwrap().pin_set);
    }

    #[test]
    fn a_title_leaves_for_the_phone_through_the_filter_of_a_run_record() {
        let (t, d, port) = on("titles", json!({ "reply": "", "actions": [] }));
        let token = pair(&t, port, "Pixel");
        let value = ["zq", "title", "canary", "7f3a"].join("-");
        let known = value.clone();
        t.records_knows(move || Ok([known.clone()].into_iter().collect()));
        let make = |title: String| t.create(&NewTask { title, prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
        let whole = make(format!("say {value} now"));
        // the cut falls inside the value: its first half stands before the mark
        let cut = make(crate::host::runtime::cut_text(&format!("send {value} on"), "send ".len() + 8 + crate::host::runtime::CUT_MARK.len()));
        assert!(cut.title.contains("zq-title"), "{}", cut.title);
        t.store.gate_ensure(&whole.id, GateKind::BeforeRun, None).unwrap();
        let page = get(port, "/v1/overview", &token).1;
        {
            let c = t.store.conn_for_tests();
            c.execute("INSERT INTO wf_runs (id, workflow_id, name, snapshot, task_id, state, ticket, trace, decided_by, created_at) VALUES ('wr-1', 'wf', ?1, '{}', ?2, 'done', ?3, '[]', 'desktop', '2026-01-01T00:00:00Z')", rusqlite::params![format!("name {value}"), whole.id, format!("ticket {value}")]).unwrap();
            // the value starts before the place where the words of a proposal are cut
            let long = format!("{} {value}", "x".repeat(130));
            for (id, kind, body) in [("req-1", "task", json!({ "title": format!("title {value}") })), ("req-2", "run", json!({ "workflow": "wf", "task": long }))] {
                c.execute("INSERT INTO api_requests (id, token_id, token_name, kind, body, state, created_at) VALUES (?1, ?2, 'n', ?3, ?4, 'pending', '2026-01-01T00:00:00Z')", rusqlite::params![id, crate::host::store::PHONE_TOKEN, kind, body.to_string()]).unwrap();
            }
        }
        let snap = t.phone_snapshot(crate::host::store::PHONE_TOKEN, &t.texts_out());
        assert_eq!((&snap["runs"][0]["name"], &snap["runs"][0]["ticket"]), (&json!("name ***"), &json!("ticket ***")));
        assert_eq!(snap["proposals"].as_array().unwrap().len(), 2);
        assert!(snap["proposals"].to_string().contains("title ***"));
        let bare = t.phone_snapshot(crate::host::store::PHONE_TOKEN, &|_| None);
        assert!(bare["runs"][0]["name"].is_null() && bare["runs"][0]["ticket"].is_null() && bare["proposals"][0]["what"].is_null(), "no filter: none of the words");
        let chat = snap.to_string();
        for (exit, said) in [("page", &page), ("chat", &chat)] {
            assert!(said.contains("say *** now") && said.contains("send … [cut]") && !said.contains("zq-title"), "{exit}");
        }
        let v: Value = serde_json::from_str(&page).unwrap();
        assert_eq!(v["gates"][0]["title"], "say *** now");
        assert_eq!(t.task(&whole.id).unwrap().title, whole.title, "the app is given the title as it is");
    }

    /// A gate says on the phone that a check fixer changed files, with the name of no check.
    #[test]
    fn a_phone_is_told_that_a_check_fixer_changed_files() {
        let (t, d, port) = on("check-fix", json!({ "reply": "", "actions": [] }));
        let token = pair(&t, port, "Pixel");
        set(&t, PhoneWebSet { pin: Some("482913".into()), ..Default::default() }).unwrap();
        let task = t.create(&NewTask { title: "Ship it".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
        let stages = [crate::host::store::RunStageSeed { id: "s1".into(), name: "Build".into(), manual: false, steps: vec![] }];
        let run = t.store.wfrun_create(&crate::host::store::NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &task.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &stages }, &crate::host::audit::Signer::test()).unwrap();
        t.store.gate_ensure_stage(&task.id, &run.id, "s1", "Review", None).unwrap();
        let shown = || serde_json::from_str::<Value>(&get(port, "/v1/overview", &token).1).unwrap()["gates"][0].clone();
        assert!(shown().get("checkFix").is_none());
        t.store.conn_for_tests().execute_batch(r#"UPDATE wf_run_stages SET checks = '{"changed":"deciding","rows":[{"name":"check-canary"}]}'"#).unwrap();
        let got = shown();
        assert_eq!(got["checkFix"], json!({ "deciding": true }));
        assert!(!got.to_string().contains("check-canary"), "{got}");
        assert!(got.get("passedOver").is_none());
        // AC69: a stage before the gate's that a condition passed over is named
        t.store.conn_for_tests().execute_batch(r#"INSERT INTO wf_run_stages (run_id, stage, ord, name, state, round, manual, condition) SELECT run_id, 's0', -1, 'Soát', 'skipped', 0, 0, '{"holds":false,"word":"ran"}' FROM wf_run_stages"#).unwrap();
        assert_eq!(shown()["passedOver"], json!([{ "name": "Soát" }]));
        t.store.conn_for_tests().execute_batch(r#"UPDATE wf_run_stages SET condition = '{"holds":false,"count":0}' WHERE stage = 's0'"#).unwrap();
        assert_eq!(shown()["passedOver"], json!([{ "name": "Soát", "reported": true }]));
    }

    /// IKE-273: the overview holds all of a push gate, and the phone's approval is bound to what it showed; a push that changes CI files is
    /// the Desktop's to approve, and the phone may still reject it.
    #[test]
    fn a_phone_sees_the_whole_push_gate_and_its_approval_is_bound_to_what_it_showed() {
        let (t, d, port) = on("push", json!({ "reply": "", "actions": [] }));
        let host = format!("127.0.0.1:{port}");
        let token = pair(&t, port, "Pixel");
        set(&t, PhoneWebSet { pin: Some("482913".into()), ..Default::default() }).unwrap();
        let task = t.create(&NewTask { title: "Ship it".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
        let p = PushGate {
            remote: "https://host/o/r.git".into(),
            branch: "fix/a".into(),
            new_branch: true,
            base: "origin/main".into(),
            head: "h".repeat(40),
            stamp: "s".into(),
            text_hash: "x".into(),
            rev: 1,
            commits: vec![PushCommit { hash: "abc1234".into(), subject: "Fix".into(), author: "t".into() }],
            total: 1,
            paths: vec![PushPath { path: ".github/workflows/x.yml".into(), committed: false, uncommitted: true, ci: true }],
            paths_total: 1,
            ci: true,
            title: "T".into(),
            body: "Line one\nLine two".into(),
            ..Default::default()
        };
        let run = t.store.wfrun_create(&crate::host::store::NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &task.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &[] }, &crate::host::audit::Signer::test()).unwrap();
        let (g, _) = t.store.gate_ensure_stage(&task.id, &run.id, "s1", "Push", Some(&p)).unwrap();
        let (status, body) = get(port, "/v1/overview", &token);
        assert_eq!(status, 200, "{body}");
        let v: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["gates"][0]["push"], serde_json::to_value(&p).unwrap(), "every field the Desktop shows");
        let bound = |stamp: &str| json!({ "kind": "gate", "id": g.id, "approve": true, "pin": "482913", "head": p.head, "stamp": stamp, "textHash": p.text_hash });
        // a CI push is approved at the Desktop
        assert_eq!(decide(port, &host, &token, bound("s")).0, 403);
        let mut no_ci = p.clone();
        no_ci.ci = false;
        t.store.gate_push_set(&g.id, &no_ci).unwrap();
        // what the page showed before the gate changed, or nothing at all on a gate that changed, is refused
        assert_eq!(decide(port, &host, &token, bound("old")).0, 400);
        assert_eq!(decide(port, &host, &token, json!({ "kind": "gate", "id": g.id, "approve": true, "pin": "482913" })).0, 400);
        assert_eq!(decide(port, &host, &token, json!({ "kind": "gate", "id": g.id, "approve": true, "pin": "482913", "stamp": "s" })).0, 400, "some of the three");
        assert_eq!(t.store.gate_get(&g.id).unwrap().unwrap().state, GateState::Pending);
        let (status, v) = decide(port, &host, &token, json!({ "kind": "gate", "id": g.id, "approve": false, "pin": "482913" }));
        assert_eq!((status, v["state"].as_str()), (200, Some("rejected")), "{v}");
        assert_eq!(t.store.gate_get(&g.id).unwrap().unwrap().decided_by.as_deref(), Some(format!("phone:{}", paired(&t, &token).id).as_str()));
    }

    /// 17.9: both cards of a proposed run say what a step that is tried again can cost, and a workflow that cannot be read is not taken
    /// for one with no such step.
    #[test]
    fn a_proposed_run_says_what_a_step_that_tries_again_can_cost() {
        let dir = std::env::temp_dir().join(format!("ikw-retry-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let cwd = dir.to_string_lossy().to_string();
        let (t, _d, port) = on("retrycard", json!({ "reply": "", "actions": [] }));
        t.phone_enable_host();
        t.phone_profile_set(&PhoneProfile { dirs: vec![cwd.clone()], ..Default::default() }, CLIENT_DESKTOP).unwrap();
        set(&t, PhoneWebSet { pin: Some("482913".into()), ..Default::default() }).unwrap();
        let token = pair(&t, port, "Pixel");
        let pixel = format!("{PHONE_WEB_PREFIX}{}", t.phone_web_status(CLIENT_DESKTOP).unwrap().devices[0].id);
        t.role_save(&Role { id: "qa".into(), name: "QA".into(), instruction: "You test.".into(), ..Default::default() }).unwrap();
        for (id, extra) in [("wf-tried", Some(2)), ("wf-once", None), ("wf-bad", None)] {
            let step = WorkflowStep { retry: extra.map(|extra| Retry { extra, wait: 0 }), id: "a".into(), role: "qa".into(), task: "{{task}}".into() };
            let stage = Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "S1".into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, steps: vec![step], fix_loop: None, gate: String::new(), push: false };
            let w = Workflow { id: id.into(), name: id.into(), description: String::new(), stages: vec![stage], builtin: None };
            t.store.graph_put(&crate::host::graph::graph_of(&w), &[], None).unwrap();
        }
        let propose = |workflow: &str, owner: &Owner| t.phone_propose(&json!([{ "type": "run", "workflow": workflow, "task": "ship", "cwd": cwd }]), owner).remove(0).text;
        let cost = |s: &str| s.contains("gấp tới 3 lần") || s.contains("up to 3 times");
        let unknown = |s: &str| s.contains("Chưa biết quy trình") || s.contains("It is not known");
        let (tried, once) = (propose("wf-tried", &crate::host::store::DISCORD), propose("wf-once", &crate::host::store::DISCORD));
        assert!(cost(&tried) && !unknown(&tried), "{tried}");
        assert!(once.contains("```") && !cost(&once) && !unknown(&once), "{once}");
        for workflow in ["wf-tried", "wf-once", "wf-bad"] {
            propose(workflow, &Owner { id: &pixel, name: "Pixel" });
        }
        // broken after it was proposed: what it would cost cannot be said
        assert_eq!(t.store.conn_for_tests().execute("UPDATE wf_graphs SET json = X'ff00' WHERE id = 'wf-bad'", []).unwrap(), 1);
        let (status, body) = get(port, "/v1/overview", &token);
        assert_eq!(status, 200, "{body}");
        let shown: Value = serde_json::from_str(&body).unwrap();
        let how = |workflow: &str| {
            let of_page = shown["proposals"].as_array().unwrap().iter().find(|p| p["workflow"] == workflow && p["from"] == "phone");
            of_page.unwrap_or_else(|| panic!("{workflow}: {shown}"))["how"].as_str().unwrap().to_string()
        };
        assert!(cost(&how("wf-tried")) && !unknown(&how("wf-tried")), "{}", how("wf-tried"));
        assert!(!cost(&how("wf-once")) && !unknown(&how("wf-once")), "{}", how("wf-once"));
        assert!(unknown(&how("wf-bad")) && !cost(&how("wf-bad")), "{}", how("wf-bad"));
    }

    #[test]
    fn a_phone_decides_its_own_proposals_with_all_of_them_shown_and_no_other_phones() {
        let dir = std::env::temp_dir().join(format!("ikw-decide-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let cwd = dir.to_string_lossy().to_string();
        let (t, _d, port) = on("decideprop", json!({ "reply": "", "actions": [] }));
        let host = format!("127.0.0.1:{port}");
        t.phone_enable_host();
        t.phone_profile_set(&PhoneProfile { dirs: vec![cwd.clone()], ..Default::default() }, CLIENT_DESKTOP).unwrap();
        set(&t, PhoneWebSet { pin: Some("482913".into()), ..Default::default() }).unwrap();
        let (mine, other) = (pair(&t, port, "Pixel"), pair(&t, port, "iPhone"));
        let devices = t.phone_web_status(CLIENT_DESKTOP).unwrap().devices;
        let owner_id = |n: &str| format!("{PHONE_WEB_PREFIX}{}", devices.iter().find(|d| d.name == n).unwrap().id);
        let (pixel, iphone_owner) = (owner_id("Pixel"), owner_id("iPhone"));
        t.phone_propose(&json!([{ "type": "task", "title": "Fix it", "prompt": "fix the login", "cwd": cwd }, { "type": "task", "title": "Theirs", "prompt": "p", "cwd": cwd }]), &Owner { id: &pixel, name: "Pixel" });
        let ids: Vec<String> = t.store.api_requests(Some("pending")).unwrap().into_iter().map(|r| r.id).collect();
        let theirs = t.store.api_requests(Some("pending")).unwrap().into_iter().find(|r| r.body["title"] == "Theirs").unwrap().id;
        t.store.api_request_move(&theirs, "pending", "rejected", None, None).unwrap();
        t.phone_propose(&json!([{ "type": "task", "title": "Theirs", "prompt": "p", "cwd": cwd }]), &Owner { id: &iphone_owner, name: "iPhone" });
        let (_, body) = get(port, "/v1/overview", &mine);
        let v: Value = serde_json::from_str(&body).unwrap();
        let shown = v["proposals"].as_array().unwrap();
        let rev = v["profileRev"].as_str().unwrap().to_string();
        assert_eq!(rev, phone_profile_rev(&t.phone_profile()));
        assert_eq!((shown[0]["from"].as_str(), shown[0]["appOnly"].is_null()), (Some("phone"), true), "its own, and shown whole");
        assert_eq!(shown.len(), 1, "only this phone's, only waiting: {body}");
        assert_eq!((shown[0]["title"].as_str(), shown[0]["prompt"].as_str(), shown[0]["cwd"].as_str()), (Some("Fix it"), Some("fix the login"), Some(cwd.as_str())));
        assert_eq!((v["canDecide"].as_bool(), v["why"].as_str()), (Some(true), None));
        // the host's fence, as the page shows it above what waits (IKE-228)
        assert_eq!(v["unfenced"], json!(unfenced_note(&crate::host::runtime::claude::sandbox::state(t.store.dir()))));
        crate::host::runtime::claude::sandbox::set(t.store.dir(), &SandboxSet { off: true, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None }).unwrap();
        let (_, body) = get(port, "/v1/overview", &mine);
        assert!(serde_json::from_str::<Value>(&body).unwrap()["unfenced"].as_str().is_some_and(|w| w.contains("sandbox đang tắt")), "{body}");
        let id = shown[0]["id"].as_str().unwrap().to_string();
        assert!(ids.contains(&id));
        let iphone = t.store.api_requests(Some("pending")).unwrap().into_iter().find(|r| r.id != id).unwrap().id;
        let (status, v) = decide(port, &host, &mine, json!({ "kind": "proposal", "id": iphone, "approve": true, "pin": "482913" }));
        assert_eq!((status, v["code"].as_str()), (404, Some("not_found")), "another phone's proposal is not this one's");
        let (status, v) = decide(port, &host, &mine, json!({ "kind": "proposal", "id": id, "approve": true, "pin": "482913", "profileRev": rev }));
        assert_eq!((status, v["state"].as_str()), (200, Some("approved")), "{v}");
        let made = t.store.api_request(&id).unwrap().unwrap();
        assert_eq!(made.state, "approved");
        assert_eq!(t.task(made.result.as_deref().unwrap()).unwrap().title, "Fix it", "a Task is made, not run");
        let (status, v) = decide(port, &host, &mine, json!({ "kind": "proposal", "id": id, "approve": false, "pin": "482913" }));
        assert_eq!((status, v["code"].as_str()), (409, Some("decided")));
        let (status, _) = decide(port, &host, &other, json!({ "kind": "proposal", "id": iphone, "approve": false, "pin": "482913" }));
        assert_eq!(status, 200);
        assert_eq!(t.store.api_request(&iphone).unwrap().unwrap().state, "rejected");
        // approved, but the folder was taken off the list meanwhile: the reason is said on the page, not left in the Discord bot's card
        t.phone_propose(&json!([{ "type": "task", "title": "Late", "prompt": "p", "cwd": cwd }]), &Owner { id: &pixel, name: "Pixel" });
        let late = t.store.api_requests(Some("pending")).unwrap().into_iter().find(|r| r.body["title"] == "Late").unwrap().id;
        t.phone_profile_set(&PhoneProfile { dirs: vec![], ..Default::default() }, CLIENT_DESKTOP).unwrap();
        let rev = profile_rev(port, &mine);
        let (status, v) = decide(port, &host, &mine, json!({ "kind": "proposal", "id": late, "approve": true, "pin": "482913", "profileRev": rev }));
        assert_eq!((status, v["state"].as_str()), (200, Some("failed")), "approved but not made: the page tells it apart");
        assert!(v["message"].as_str().is_some_and(|m| m.contains("no longer one the phone may use")), "{v}");
        assert_eq!(t.store.api_request(&late).unwrap().unwrap().state, "failed");
        assert!(t.phone.answer_error.lock().unwrap().is_none());
    }

    #[test]
    fn the_home_network_decides_only_where_the_user_allowed_it_and_a_new_address_turns_that_off() {
        let (t, _d, port) = on("landecide", json!({ "reply": "", "actions": [] }));
        set(&t, PhoneWebSet { pin: Some("482913".into()), ..Default::default() }).unwrap();
        assert!(set(&t, PhoneWebSet { lan_approve: Some(true), ..Default::default() }).is_err(), "not without the home network's port");
        let addr = set(&t, PhoneWebSet { lan: Some(true), ..Default::default() }).unwrap().lan_address.unwrap();
        let token = pair(&t, port, "Pixel");
        let g = gate(&t);
        let lan_port: u16 = addr.rsplit(':').next().unwrap().parse().unwrap();
        let ask = || decide(lan_port, &addr, &token, json!({ "kind": "gate", "id": g, "approve": false, "pin": "482913" }));
        let (status, v) = ask();
        assert_eq!((status, v["code"].as_str()), (403, Some("lan")));
        let overview = |p: u16, h: &str| serde_json::from_str::<Value>(&call(p, &format!("GET /v1/overview HTTP/1.1\r\nHost: {h}\r\nAuthorization: Bearer {token}"), "").1).unwrap();
        assert_eq!(overview(lan_port, &addr)["why"].as_str(), Some("lan"));
        assert_eq!(overview(port, &format!("127.0.0.1:{port}"))["canDecide"].as_bool(), Some(true), "through the loopback port it may");
        assert_eq!(t.store.phone_web_pin().unwrap().wrong, 0, "no PIN was weighed");
        assert!(set(&t, PhoneWebSet { lan_approve: Some(true), ..Default::default() }).unwrap().lan_approve);
        // the machine leaves the network: allowing it goes with the address, and coming back does not bring it back
        t.phone_web_lan_follow(None);
        t.phone_web_lan_follow(Some(IpAddr::from([127, 0, 0, 1])));
        let st = t.phone_web_status(CLIENT_DESKTOP).unwrap();
        assert!(!st.lan_approve && st.lan_address.is_some());
        let addr = st.lan_address.unwrap();
        let lan_port: u16 = addr.rsplit(':').next().unwrap().parse().unwrap();
        let (status, v) = decide(lan_port, &addr, &token, json!({ "kind": "gate", "id": g, "approve": false, "pin": "482913" }));
        assert_eq!((status, v["code"].as_str()), (403, Some("lan")));
        set(&t, PhoneWebSet { lan_approve: Some(true), ..Default::default() }).unwrap();
        let (status, v) = decide(lan_port, &addr, &token, json!({ "kind": "gate", "id": g, "approve": false, "pin": "482913" }));
        assert_eq!(status, 200, "{v}");
        // the host starts listening again with another address stored (as if it had been allowed on another network): it is off
        t.store.phone_web_lan_approve(Some("192.168.77.7")).unwrap();
        t.phone_web_enable(false, CLIENT_DESKTOP).unwrap();
        assert!(!t.phone_web_enable(true, CLIENT_DESKTOP).unwrap().lan_approve);
        assert_eq!(t.store.phone_web_pin().unwrap().lan_approve_ip, None);
        set(&t, PhoneWebSet { lan_approve: Some(true), ..Default::default() }).unwrap();
        // turning the home network off turns approving from it off too
        assert!(!set(&t, PhoneWebSet { lan: Some(false), ..Default::default() }).unwrap().lan_approve);
        assert_eq!(t.store.phone_web_pin().unwrap().lan_approve_ip, None);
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
        let db = crate::host::store::searchable_store(&_d);
        let device = &state.devices[0].id;
        assert!(db.windows(device.len()).any(|w| w == device.as_bytes()), "the search finds the phone's row");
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
        t.phone_profile_set(&PhoneProfile { dirs: vec![cwd.clone()], ..Default::default() }, CLIENT_DESKTOP).unwrap();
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
        let card = t.phone_propose(&json!([{ "type": "task", "title": "From Discord", "prompt": "p", "cwd": cwd }]), &crate::host::store::DISCORD).remove(0).text;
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
        t.phone_profile_set(&PhoneProfile { dirs: vec![cwd.clone()], ..Default::default() }, CLIENT_DESKTOP).unwrap();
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
    fn a_gate_a_task_and_a_run_are_decided_by_the_device_id_and_the_line_has_the_name() {
        let (t, d, port) = on("deciders", json!({ "reply": "", "actions": [] }));
        let cwd = d.to_string_lossy().into_owned();
        t.phone_enable_host();
        t.phone_profile_set(&PhoneProfile { dirs: vec![cwd.clone()], ..Default::default() }, CLIENT_DESKTOP).unwrap();
        set(&t, PhoneWebSet { pin: Some("482913".into()), ..Default::default() }).unwrap();
        // one manual stage: the run waits for the user, so nothing is launched
        t.role_save(&Role { id: "qa".into(), name: "QA".into(), instruction: "You test.".into(), ..Default::default() }).unwrap();
        let step = WorkflowStep { retry: None, id: "a".into(), role: "qa".into(), task: "{{task}}".into() };
        let stage = Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "S1".into(), arrangement: Arrangement::Sequence, mode: StageMode::Manual, steps: vec![step], fix_loop: None, gate: String::new(), push: false };
        t.workflow_save(&Workflow { id: "wf-hand".into(), name: "Hand".into(), description: String::new(), stages: vec![stage], builtin: None }).unwrap();
        // two phones of one name, and one named as the first one's id
        let (first, second) = (pair(&t, port, "Pixel"), pair(&t, port, "Pixel"));
        let third = pair(&t, port, &paired(&t, &first).id);
        let host = format!("127.0.0.1:{port}");
        let propose = |kind: &str, body: Value| t.store.phone_proposal_add(&crate::host::store::DISCORD, kind, &body, None, 20).unwrap().unwrap().id;
        let line = |id: &str| t.log.tail(0, 1000).into_iter().find(|e| e["type"] == "phone.web_decided" && e["data"]["id"] == id).unwrap()["data"].clone();
        let mut seen = Vec::new();
        for token in [&first, &second, &third] {
            let phone = paired(&t, token);
            let by = format!("phone:{}", phone.id);
            let approve = |kind: &str, id: &str| {
                let (status, v) = decide(port, &host, token, json!({ "kind": kind, "id": id, "approve": true, "pin": "482913", "profileRev": profile_rev(port, token) }));
                assert_eq!((status, v["state"].as_str()), (200, Some("approved")), "{kind}: {v}");
                assert_eq!(line(id), json!({ "device": phone.id, "name": phone.name, "kind": kind, "id": id, "approve": true }));
            };
            let g = gate(&t);
            approve("gate", &g);
            assert_eq!(t.store.gate_get(&g).unwrap().unwrap().decided_by.as_deref(), Some(by.as_str()));
            let task = propose("task", json!({ "title": "One", "prompt": "p", "cwd": cwd }));
            approve("proposal", &task);
            let made = t.store.api_request(&task).unwrap().unwrap().result.unwrap();
            assert_eq!(t.task(&made).unwrap().decided_by.as_deref(), Some(by.as_str()));
            let run = propose("run", json!({ "workflow": "wf-hand", "task": "t", "ticket": "", "cwd": cwd }));
            approve("proposal", &run);
            let made = t.store.api_request(&run).unwrap().unwrap().result.unwrap();
            assert_eq!(t.wfrun_get(&made).unwrap().decided_by, by);
            seen.push(by);
        }
        assert_eq!(seen.iter().collect::<std::collections::HashSet<_>>().len(), 3, "{seen:?}");
        let launched = |e: &Value| e["type"].as_str().is_some_and(|k| k.starts_with("execution."));
        assert!(!t.log.tail(0, 1000).iter().any(launched), "nothing was launched");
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

    /// IKE-275 (AC18, AC19, AC20): the page lists the Discord bot's proposals too, marked as Discord's, and the PIN approves one: a Task is
    /// made, `decided_by` is the phone's. Both devices may decide a Discord one; neither another phone's own.
    #[test]
    fn a_discord_proposal_is_approved_on_the_page_with_the_pin() {
        let dir = std::env::temp_dir().join(format!("ikw-discord-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let cwd = dir.to_string_lossy().to_string();
        let (t, _d, port) = on("discordprop", json!({ "reply": "", "actions": [] }));
        let host = format!("127.0.0.1:{port}");
        t.phone_enable_host();
        t.phone_profile_set(&PhoneProfile { dirs: vec![cwd.clone()], ..Default::default() }, CLIENT_DESKTOP).unwrap();
        let (pixel, iphone) = (pair(&t, port, "Pixel"), pair(&t, port, "iPhone"));
        let devices = t.phone_web_status(CLIENT_DESKTOP).unwrap().devices;
        let pixel_owner = format!("{PHONE_WEB_PREFIX}{}", devices.iter().find(|d| d.name == "Pixel").unwrap().id);
        t.phone_propose(&json!([{ "type": "task", "title": "Own", "prompt": "mine", "cwd": cwd }]), &Owner { id: &pixel_owner, name: "Pixel" });
        let said = t.phone_propose(&json!([{ "type": "task", "title": "From the bot", "prompt": "fix the login", "cwd": cwd }, { "type": "task", "title": "Second", "prompt": "p", "cwd": cwd }]), &crate::host::store::DISCORD);
        assert!(said.iter().all(|m| m.code.is_some()), "Discord's got codes");
        let (_, body) = get(port, "/v1/overview", &iphone);
        let v: Value = serde_json::from_str(&body).unwrap();
        let titles: Vec<(&str, &str)> = v["proposals"].as_array().unwrap().iter().map(|p| (p["title"].as_str().unwrap(), p["from"].as_str().unwrap())).collect();
        assert_eq!(titles.len(), 2, "the other phone's own proposal is not listed: {body}");
        assert!(titles.contains(&("From the bot", "discord")) && titles.contains(&("Second", "discord")), "{titles:?}");
        let first = v["proposals"].as_array().unwrap().iter().find(|p| p["title"] == "From the bot").unwrap();
        assert_eq!((first["prompt"].as_str(), first["cwd"].as_str(), first["kind"].as_str()), (Some("fix the login"), Some(cwd.as_str()), Some("task")), "all of what the card showed");
        // a wrong PIN counts and decides nothing; the right one makes the Task, not run
        let id = first["id"].as_str().unwrap().to_string();
        let rev = v["profileRev"].as_str().unwrap().to_string();
        let (status, v2) = decide(port, &host, &iphone, json!({ "kind": "proposal", "id": id, "approve": true, "pin": "000000", "profileRev": rev }));
        assert_eq!((status, v2["code"].as_str()), (403, Some("no_pin")), "no PIN set yet");
        set(&t, PhoneWebSet { pin: Some("482913".into()), ..Default::default() }).unwrap();
        let (status, v2) = decide(port, &host, &iphone, json!({ "kind": "proposal", "id": id, "approve": true, "pin": "000000", "profileRev": rev }));
        assert_eq!((status, v2["code"].as_str(), t.store.api_request(&id).unwrap().unwrap().state.as_str()), (403, Some("wrong_pin"), "pending"));
        let (status, v2) = decide(port, &host, &iphone, json!({ "kind": "proposal", "id": id, "approve": true, "pin": "482913", "profileRev": rev }));
        assert_eq!((status, v2["state"].as_str()), (200, Some("approved")), "{v2}");
        let made = t.store.api_request(&id).unwrap().unwrap();
        let task = t.task(made.result.as_deref().unwrap()).unwrap();
        assert_eq!((task.title.as_str(), task.decided_by.as_deref(), task.origin.as_deref(), task.observed), ("From the bot", Some(format!("phone:{}", paired(&t, &iphone).id).as_str()), Some("phone-bot"), TaskObserved::New), "made, not run, by the phone that held the PIN");
        // the other device decides the other one (reject needs no revision); neither may touch the first phone's own proposal from the other
        let second = t.store.api_requests(Some("pending")).unwrap().into_iter().find(|r| r.body["title"] == "Second").unwrap().id;
        let (status, _) = decide(port, &host, &pixel, json!({ "kind": "proposal", "id": second, "approve": false, "pin": "482913" }));
        assert_eq!(status, 200);
        assert_eq!(t.store.api_request(&second).unwrap().unwrap().state, "rejected");
        let own = t.store.api_requests(Some("pending")).unwrap().into_iter().find(|r| r.body["title"] == "Own").unwrap().id;
        let (status, v2) = decide(port, &host, &iphone, json!({ "kind": "proposal", "id": own, "approve": true, "pin": "482913", "profileRev": rev }));
        assert_eq!((status, v2["code"].as_str()), (404, Some("not_found")), "a device never decides another phone's own");
        // AC24: a proposal from 0.0.17, with its code, is listed and approved as any other
        let old = t.store.phone_proposal_add(&crate::host::store::DISCORD, "task", &json!({ "title": "Old card", "prompt": "p", "cwd": cwd }), Some("123456"), 20).unwrap().unwrap();
        let (status, v2) = decide(port, &host, &pixel, json!({ "kind": "proposal", "id": old.id, "approve": true, "pin": "482913", "profileRev": profile_rev(port, &pixel) }));
        assert_eq!((status, v2["state"].as_str()), (200, Some("approved")), "{v2}");
        // a run on a host that cannot fence stays pending (IKE-271), whoever filed it
        crate::host::runtime::claude::sandbox::set(t.store.dir(), &SandboxSet { off: true, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None }).unwrap();
        let run = t.store.phone_proposal_add(&crate::host::store::DISCORD, "run", &json!({ "workflow": "wf-x", "task": "t", "ticket": "", "cwd": cwd }), None, 20).unwrap().unwrap();
        let (status, v2) = decide(port, &host, &pixel, json!({ "kind": "proposal", "id": run.id, "approve": true, "pin": "482913", "profileRev": profile_rev(port, &pixel) }));
        assert_eq!((status, v2["code"].as_str()), (409, Some("decided")), "{v2}");
        assert!(v2["error"].as_str().is_some_and(|m| m.contains("không bắt đầu từ điện thoại") || m.contains("does not start it from the phone")), "the host says why: {v2}");
        assert_eq!(t.store.api_request(&run.id).unwrap().unwrap().state, "pending", "it waits for the Desktop");
    }

    /// AC18, AC28: a proposal with a hidden character, whoever filed it, is listed as `appOnly`; its approval is refused and it stays pending;
    /// its rejection works. A Discord proposal that was only too long for a card is approvable.
    #[test]
    fn a_proposal_with_a_hidden_character_is_only_rejected_on_the_page() {
        let dir = std::env::temp_dir().join(format!("ikw-hidden-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let cwd = dir.to_string_lossy().to_string();
        let (t, _d, port) = on("hidden", json!({ "reply": "", "actions": [] }));
        let host = format!("127.0.0.1:{port}");
        t.phone_enable_host();
        t.phone_profile_set(&PhoneProfile { dirs: vec![cwd.clone()], ..Default::default() }, CLIENT_DESKTOP).unwrap();
        set(&t, PhoneWebSet { pin: Some("482913".into()), ..Default::default() }).unwrap();
        let pixel = pair(&t, port, "Pixel");
        let owner = format!("{PHONE_WEB_PREFIX}{}", t.phone_web_status(CLIENT_DESKTOP).unwrap().devices[0].id);
        // the page's own proposal and the bot's, each with a character that hides or reorders
        t.phone_propose(&json!([{ "type": "task", "title": "Own \u{202e}hidden", "prompt": "p", "cwd": cwd }]), &Owner { id: &owner, name: "Pixel" });
        let bot = t.phone_propose(&json!([{ "type": "task", "title": "Bot", "prompt": "a\u{200b}b", "cwd": cwd }, { "type": "task", "title": "Long", "prompt": "x".repeat(3000), "cwd": cwd }, { "type": "task", "title": "Lines\nREAD ONLY /fake", "prompt": "p", "cwd": cwd }]), &crate::host::store::DISCORD);
        assert!(bot.iter().all(|m| m.code.is_none()), "no code for a hidden character, a new line in the title, nor for a card that does not fit");
        let (_, body) = get(port, "/v1/overview", &pixel);
        let v: Value = serde_json::from_str(&body).unwrap();
        let app_only = |title: &str| v["proposals"].as_array().unwrap().iter().find(|p| p["title"].as_str().is_some_and(|t| t.starts_with(title))).map(|p| p["appOnly"].as_bool());
        assert_eq!((app_only("Own"), app_only("Bot"), app_only("Long"), app_only("Lines")), (Some(Some(true)), Some(Some(true)), Some(None), Some(Some(true))), "{body}");
        let rev = v["profileRev"].as_str().unwrap().to_string();
        let id = |title: &str| t.store.api_requests(Some("pending")).unwrap().into_iter().find(|r| r.body["title"].as_str().unwrap().starts_with(title)).unwrap().id;
        for title in ["Own", "Bot", "Lines"] {
            let (status, v) = decide(port, &host, &pixel, json!({ "kind": "proposal", "id": id(title), "approve": true, "pin": "482913", "profileRev": rev }));
            assert_eq!((status, v["code"].as_str()), (403, Some("app_only")), "{title}: {v}");
            assert_eq!(t.store.api_request(&id(title)).unwrap().unwrap().state, "pending");
        }
        assert_eq!(t.list(&TaskList::default()).unwrap().len(), 0, "nothing was made");
        let (status, v) = decide(port, &host, &pixel, json!({ "kind": "proposal", "id": id("Bot"), "approve": false, "pin": "482913" }));
        assert_eq!((status, v["state"].as_str()), (200, Some("rejected")), "{v}");
        // the long one has no hidden character: the page shows all of it and approves it
        let (status, v) = decide(port, &host, &pixel, json!({ "kind": "proposal", "id": id("Long"), "approve": true, "pin": "482913", "profileRev": rev }));
        assert_eq!((status, v["state"].as_str()), (200, Some("approved")), "{v}");
        // even the host's own check refuses it, whoever asks
        let own = t.store.api_request(&id("Own")).unwrap().unwrap();
        assert!(t.phone_decide_request(&own, true, "phone:test", Some(&rev)).is_err());
        assert_eq!(t.store.api_request(&own.id).unwrap().unwrap().state, "pending");
    }

    /// AC29: an approval carries the profile revision of the page that showed it; one with an old or no revision is refused 409 and makes
    /// nothing; a rejection needs none.
    #[test]
    fn an_approval_shown_an_old_profile_is_refused() {
        let dir = std::env::temp_dir().join(format!("ikw-rev-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let cwd = dir.to_string_lossy().to_string();
        let (t, _d, port) = on("rev", json!({ "reply": "", "actions": [] }));
        let host = format!("127.0.0.1:{port}");
        t.phone_enable_host();
        t.phone_profile_set(&PhoneProfile { dirs: vec![cwd.clone()], ..Default::default() }, CLIENT_DESKTOP).unwrap();
        set(&t, PhoneWebSet { pin: Some("482913".into()), ..Default::default() }).unwrap();
        let pixel = pair(&t, port, "Pixel");
        t.phone_propose(&json!([{ "type": "task", "title": "One", "prompt": "p", "cwd": cwd }, { "type": "task", "title": "Two", "prompt": "p", "cwd": cwd }]), &crate::host::store::DISCORD);
        let ids: Vec<String> = t.store.api_requests(Some("pending")).unwrap().into_iter().map(|r| r.id).collect();
        let shown = profile_rev(port, &pixel);
        assert_eq!(profile_rev(port, &pixel), shown, "the same profile, the same revision");
        // the profile is saved in between: the permissions the run would get change
        t.phone_profile_set(&PhoneProfile { dirs: vec![cwd.clone()], start: PhoneStart { model: Some("haiku".into()), ..Default::default() }, ..Default::default() }, CLIENT_DESKTOP).unwrap();
        assert_ne!(profile_rev(port, &pixel), shown);
        for body in [json!({ "profileRev": shown }), json!({}), json!({ "profileRev": "" })] {
            let mut b = json!({ "kind": "proposal", "id": ids[0], "approve": true, "pin": "482913" });
            b.as_object_mut().unwrap().extend(body.as_object().unwrap().clone());
            let (status, v) = decide(port, &host, &pixel, b);
            assert_eq!((status, v["code"].as_str()), (409, Some("profile_changed")), "{v}");
        }
        assert_eq!(t.store.api_request(&ids[0]).unwrap().unwrap().state, "pending");
        assert_eq!(t.list(&TaskList::default()).unwrap().len(), 0);
        // the host's own function refuses it too, whoever calls
        assert!(t.phone_decide_request(&t.store.api_request(&ids[0]).unwrap().unwrap(), true, "phone:test", Some(&shown)).is_err());
        // the current one passes; a rejection needs none
        let (status, v) = decide(port, &host, &pixel, json!({ "kind": "proposal", "id": ids[0], "approve": true, "pin": "482913", "profileRev": profile_rev(port, &pixel) }));
        assert_eq!((status, v["state"].as_str()), (200, Some("approved")), "{v}");
        let (status, v) = decide(port, &host, &pixel, json!({ "kind": "proposal", "id": ids[1], "approve": false, "pin": "482913" }));
        assert_eq!((status, v["state"].as_str()), (200, Some("rejected")), "{v}");
        assert_eq!(t.list(&TaskList::default()).unwrap().len(), 1);
    }

    /// The chat is told the page may approve only when it is on, has a PIN and is not locked.
    #[test]
    fn the_chat_may_point_to_the_page_only_when_it_can_approve() {
        let (t, _d) = tasks("canapprove");
        assert_eq!(t.phone_web_can_approve(), Err("off"));
        t.phone_web_enable_host();
        t.phone_web_enable(true, CLIENT_DESKTOP).unwrap();
        assert_eq!(t.phone_web_can_approve(), Err("no_pin"));
        set(&t, PhoneWebSet { pin: Some("482913".into()), ..Default::default() }).unwrap();
        assert_eq!(t.phone_web_can_approve(), Ok(()));
        t.store.phone_web_pin_wrong(PIN_WRONG_MAX).unwrap();
        assert_eq!(t.phone_web_can_approve(), Err("locked"));
        t.phone_web_unlock(CLIENT_DESKTOP).unwrap();
        t.phone_web_enable(false, CLIENT_DESKTOP).unwrap();
        assert_eq!(t.phone_web_can_approve(), Err("off"));
    }

    /// AC15: the phone page's chat never stops anything: `dừng 1` typed there is a message for the model like any other.
    #[test]
    fn the_page_chat_never_stops_anything() {
        let (t, _d, port) = on("pagestop", json!({ "reply": "model answer", "actions": [] }));
        let token = pair(&t, port, "Pixel");
        let cwd = std::env::temp_dir().join(format!("ikw-pagestop-{}", std::process::id()));
        std::fs::create_dir_all(&cwd).unwrap();
        let task = t.create(&NewTask { title: "Running".into(), prompt: "p".into(), cwd: cwd.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
        t.store.task_set(&task.id, None, Some(TaskObserved::Running)).unwrap();
        for text in ["dừng", "dừng 1", "stop 1"] {
            let (status, _) = post(port, "/v1/messages", &token, &json!({ "text": text }).to_string());
            assert_eq!(status, 202);
            wait_for("the model's answer", || !get(port, "/v1/messages?after=0", &token).1.contains("\"waiting\":true") && get(port, "/v1/messages?after=0", &token).1.matches("model answer").count() >= 1);
        }
        wait_for("all three answered", || get(port, "/v1/messages?after=0", &token).1.matches("model answer").count() == 3);
        assert_eq!(t.task(&task.id).unwrap().observed, TaskObserved::Running, "nothing was stopped");
        assert!(t.log.tail(0, 1000).into_iter().all(|e| e["type"] != "phone.stopped"));
    }

    // ---- V1-6: a paired phone closes a Việc (docs/v1-6-phone-close-spec.md) ----

    const PIN: &str = "482913";

    /// Whether `w` is in `text` as a word: the characters before and after it are not ASCII letters or digits (or it is at an edge). The PIN is six
    /// digits, and they occur by chance inside the random hex of ids and hashes and inside long numbers (about 5e-5 a run over a dump); `pin 482913`,
    /// `"482913"` and `:482913,` are the leaks that count and all match.
    fn has_word(text: &str, w: &str) -> bool {
        let (t, n) = (text.as_bytes(), w.len());
        !w.is_empty() && text.match_indices(w).any(|(i, _)| (i == 0 || !t[i - 1].is_ascii_alphanumeric()) && t.get(i + n).is_none_or(|c| !c.is_ascii_alphanumeric()))
    }

    #[test]
    fn a_word_is_found_between_characters_that_are_not_letters_or_digits_and_not_inside_a_longer_run() {
        for hit in ["\"482913\"", "bad pin 482913", "{\"pin\":482913,\"x\":1}", "482913", "x=482913", "a-482913-b"] {
            assert!(has_word(hit, "482913"), "{hit}");
        }
        for miss in ["ab4829138f", "1700004829130000", "wr-af4829137c", "48291", "", "4829134829"] {
            assert!(!has_word(miss, "482913"), "{miss}");
        }
        assert!(!has_word("anything", ""));
    }

    const BAD_ITEM: &str = "the body is JSON: {kind: \"item\", id, shownStatus, shownRev, pin}";
    const BAD_STOP: &str = "the body is JSON: {kind: \"stop\", pin}";
    const BAD_OLD: &str = "the body is JSON: {kind, id, approve, pin}";
    /// The Việc's own tables, and what a phone close must leave as it was (AC22-A).
    const UNTOUCHED: [&str; 10] = ["tasks", "executions", "gates", "plans", "plan_steps", "wf_runs", "wf_run_stages", "wf_run_steps", "item_costs", "api_requests"];

    /// A host with the page on, a PIN, one paired phone named Pixel and a Desktop that may write Việc.
    struct Lab {
        t: Arc<Tasks>,
        dir: std::path::PathBuf,
        port: u16,
        host: String,
        token: String,
        device: PhoneDevice,
        desk: ItemDecider,
    }

    fn lab(name: &str) -> Lab {
        let (t, dir, port) = on(name, json!({ "reply": "", "actions": [] }));
        set(&t, PhoneWebSet { pin: Some(PIN.into()), ..Default::default() }).unwrap();
        let token = pair(&t, port, "Pixel");
        let device = t.store.phone_device_use(&sha256_hex(&token), false).unwrap().unwrap();
        let desk = super::super::items::test_desktop(&dir);
        Lab { host: format!("127.0.0.1:{port}"), t, dir, port, token, device, desk }
    }

    fn new_item(title: &str, status: ItemStatus) -> ItemCreate {
        ItemCreate { title: title.into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: Some(status), parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: None }
    }

    impl Lab {
        fn db(&self) -> rusqlite::Connection {
            let c = rusqlite::Connection::open(crate::host::store::db_path(&self.dir)).unwrap();
            c.busy_timeout(Duration::from_secs(10)).unwrap();
            c
        }

        /// A Việc in `to`, reached by the moves of table A (Xong by the Desktop's close).
        fn item(&self, title: &str, to: ItemStatus) -> WorkItem {
            let first = if to == ItemStatus::Backlog { ItemStatus::Backlog } else { ItemStatus::Todo };
            let mut it = self.t.item_create(&new_item(title, first), &self.desk).unwrap();
            let step = |it: &WorkItem, to: ItemTarget| self.t.item_move_by(&ItemMove { id: it.id.clone(), to, shown_status: it.status, shown_rev: it.rev }, &self.desk).unwrap();
            match to {
                ItemStatus::Doing | ItemStatus::Review | ItemStatus::Done => it = step(&it, ItemTarget::Doing),
                ItemStatus::Cancelled => it = step(&it, ItemTarget::Cancelled),
                _ => {}
            }
            match to {
                ItemStatus::Review => it = step(&it, ItemTarget::Review),
                ItemStatus::Done => it = self.t.item_close_by(&it.id, &self.desk, it.status, it.rev, None).unwrap(),
                _ => {}
            }
            it
        }

        /// `(status, rev, decided_by, decider_id)` as stored, read by this file's own connection.
        fn stored(&self, id: &str) -> (String, i64, String, String) {
            self.db().query_row("SELECT status, rev, decided_by, decider_id FROM work_items WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).unwrap()
        }

        fn body(it: &WorkItem, pin: &str) -> Value {
            json!({ "kind": "item", "id": it.id, "shownStatus": it.status, "shownRev": it.rev, "pin": pin })
        }

        fn close(&self, it: &WorkItem) -> (u16, Value) {
            decide(self.port, &self.host, &self.token, Lab::body(it, PIN))
        }

        fn overview(&self) -> Value {
            let (status, body) = get(self.port, "/v1/overview", &self.token);
            assert_eq!(status, 200, "{body}");
            serde_json::from_str(&body).unwrap()
        }

        fn row(&self, id: &str) -> Value {
            self.overview()["items"].as_array().unwrap().iter().find(|i| i["id"] == id).cloned().unwrap_or(Value::Null)
        }

        fn audit_count(&self) -> i64 {
            self.db().query_row("SELECT COUNT(*) FROM audit_log", [], |r| r.get(0)).unwrap()
        }

        fn events(&self) -> Vec<Value> {
            self.t.log.tail(0, 100_000)
        }

        /// Every row of `tables`, as text: what a test compares before and after.
        fn dump(&self, tables: &[&str]) -> String {
            let c = self.db();
            let mut out = String::new();
            for t in tables {
                let mut q = c.prepare(&format!("SELECT * FROM {t} ORDER BY rowid")).unwrap();
                let n = q.column_count();
                let rows: Vec<String> = q.query_map([], |r| Ok((0..n).map(|i| format!("{:?}", r.get::<_, rusqlite::types::Value>(i).unwrap())).collect::<Vec<_>>().join("|"))).unwrap().map(|r| r.unwrap()).collect();
                out.push_str(&format!("{t}:{}\n", rows.join("\n")));
            }
            out
        }

        /// A Lượt giao (a root Task) linked to the Việc.
        fn root(&self, it: &WorkItem) -> Task {
            let task = self.t.create(&NewTask { title: "A run".into(), prompt: "p".into(), cwd: self.dir.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
            assert_eq!(self.db().execute("UPDATE tasks SET work_item_id = ?1 WHERE id = ?2", [&it.id, &task.id]).unwrap(), 1);
            task
        }

        /// A lần chạy of the Task, in `observed`.
        fn execution(&self, task: &Task, observed: &str) -> String {
            let e = self.t.store.execution_create(&task.id, "s", None).unwrap();
            self.set_execution(&e.id, observed);
            e.id
        }

        fn set_execution(&self, id: &str, observed: &str) {
            assert_eq!(self.db().execute("UPDATE executions SET observed = ?1 WHERE id = ?2", [observed, id]).unwrap(), 1);
        }

        /// A workflow run of the root, `running` as a new one is (it waits at a stage gate: no lần chạy goes).
        fn run(&self, root: &Task) -> WorkflowRun {
            self.t.store.wfrun_create(&crate::host::store::NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &root.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &[] }, &crate::host::audit::Signer::test()).unwrap()
        }

        /// A Plan of the root, in `state`.
        fn plan(&self, root: &Task, state: &str) -> String {
            let p = self.t.store.plan_create(&root.id, None, &[Step::new("a", "t", "p", vec![], false)]).unwrap();
            assert_eq!(self.db().execute("UPDATE plans SET state = ?1 WHERE id = ?2", [state, &p.id]).unwrap(), 1);
            p.id
        }

        /// What leaves no trace of a title, a description or the PIN: the answers are checked by the caller; the event log and every row of the
        /// audit table are read here.
        fn no_trace_of(&self, words: &[&str]) {
            let events = serde_json::to_string(&self.events()).unwrap();
            let audit = self.dump(&["audit_log"]);
            for w in words {
                // a PIN is digits and is looked for as a word; a title or a canary as it is
                let found = |text: &str| if w.bytes().all(|b| b.is_ascii_digit()) { has_word(text, w) } else { text.contains(w) };
                assert!(!found(&events), "the event log holds {w}");
                assert!(!found(&audit), "the audit table holds {w}");
            }
        }

        /// Every string of a JSON value, as parsed (an escaped backslash of a Windows path is one backslash here).
        fn strings(v: &Value, out: &mut Vec<String>) {
            match v {
                Value::String(s) => out.push(s.clone()),
                Value::Array(a) => a.iter().for_each(|x| Lab::strings(x, out)),
                Value::Object(o) => o.iter().for_each(|(k, x)| {
                    out.push(k.clone());
                    Lab::strings(x, out);
                }),
                _ => {}
            }
        }
    }

    #[test]
    fn the_phone_reads_only_the_seven_fields_of_a_viec_and_no_canary() {
        let l = lab("v6fields");
        let repo = l.dir.join("CANARY-repo");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        std::fs::write(repo.join(".git").join("config"), "").unwrap();
        let mut made: Vec<(ItemStatus, WorkItem)> = vec![];
        for (i, to) in [ItemStatus::Backlog, ItemStatus::Todo, ItemStatus::Doing, ItemStatus::Review, ItemStatus::Done, ItemStatus::Cancelled].into_iter().enumerate() {
            let mut n = new_item(&format!("Viec {i}"), ItemStatus::Todo);
            n.status = Some(if to == ItemStatus::Backlog { ItemStatus::Backlog } else { ItemStatus::Todo });
            n.description = "CANARY-description".into();
            n.criteria = "CANARY-criteria".into();
            n.labels = vec!["CANARY-label".into()];
            n.assignee = Some("CANARY-assignee".into());
            n.source = Some(ItemSource { tracker: "canarytracker".into(), key: "CANARY-KEY-9".into(), url: Some("https://example.com/CANARY-url".into()) });
            n.repo = Some(repo.to_string_lossy().into());
            let it = l.t.item_create(&n, &l.desk).unwrap();
            let step = |it: WorkItem, to: ItemTarget| l.t.item_move_by(&ItemMove { id: it.id.clone(), to, shown_status: it.status, shown_rev: it.rev }, &l.desk).unwrap();
            let it = match to {
                ItemStatus::Doing | ItemStatus::Review | ItemStatus::Done => step(it, ItemTarget::Doing),
                ItemStatus::Cancelled => step(it, ItemTarget::Cancelled),
                _ => it,
            };
            let it = match to {
                ItemStatus::Review => step(it, ItemTarget::Review),
                ItemStatus::Done => l.t.item_close_by(&it.id, &l.desk, it.status, it.rev, None).unwrap(),
                _ => it,
            };
            l.t.item_block(&ItemBlock { id: it.id.clone(), blocked: true, reason: Some("CANARY-reason".into()) }, &l.desk).unwrap();
            // a Lượt giao in a different state each, and a pull request address on the Việc
            let task = l.root(&it);
            let observed = ["new", "running", "succeeded", "failed", "cancelled", "new"][i];
            l.db().execute("UPDATE tasks SET observed = ?1 WHERE id = ?2", [observed, &task.id]).unwrap();
            l.db().execute("UPDATE work_items SET pr_url = 'https://example.com/o/r/pull/CANARY-pr' WHERE id = ?1", [&it.id]).unwrap();
            // V2-5 (AC174): the Việc holds a typed assignee whose target id is a canary (a name is a canary too in `assignee_tests.rs`); the phone page has no field for it
            l.db().execute("UPDATE work_items SET assignee_kind = 'agent', assignee_id = 'CANARYAGENTID' WHERE id = ?1", [&it.id]).unwrap();
            made.push((to, it));
        }
        let v = l.overview();
        let items = v["items"].as_array().unwrap();
        let listed: Vec<&str> = items.iter().map(|i| i["status"].as_str().unwrap()).collect();
        let mut closable = listed[..2].to_vec();
        closable.sort_unstable();
        assert_eq!((closable, listed.len(), listed[2]), (vec!["doing", "review"], 3, "todo"), "the closable first, never Chờ xếp, Xong or Đã hủy");
        for i in items {
            let mut keys: Vec<&str> = i.as_object().unwrap().keys().map(String::as_str).collect();
            keys.sort_unstable();
            assert_eq!(keys, ["going", "id", "key", "newest", "rev", "status", "title"]);
            assert!(i["newest"].is_null() || i["newest"].as_object().is_some_and(|n| n.len() == 1 && n.contains_key("state")));
            // the same word as the Desktop's card says for the same Việc
            let card = l.t.store.item_board(None, None, 100, None).unwrap().into_iter().find(|c| c.item.id == i["id"].as_str().unwrap()).unwrap();
            assert_eq!(i["newest"]["state"], json!(card.newest.map(|n| n.state)));
        }
        // on the parsed strings, so a Windows path (escaped backslashes in the text) is compared as it is; the case is folded so that the tracker's
        // canary ("canarytracker") counts too
        let mut strings = vec![];
        Lab::strings(&v, &mut strings);
        let stored_repos: Vec<String> = made.iter().filter_map(|(_, it)| it.repo.clone()).collect();
        assert_eq!(stored_repos.len(), 6, "the repo is stored on every Việc");
        for s in &strings {
            assert!(!s.to_lowercase().contains("canary"), "the overview holds a canary: {s}");
            for secret in [l.desk.id(), repo.to_string_lossy().as_ref()].into_iter().chain(stored_repos.iter().map(String::as_str)) {
                assert!(!s.contains(secret), "the overview holds {secret}: {s}");
            }
        }
        assert!(!v.to_string().to_lowercase().contains("canary"));
        assert_eq!(made.len(), 6);
    }

    #[test]
    fn the_phone_list_puts_closable_viec_first_and_cuts_at_thirty() {
        // (closable, todo, listed, cut)
        for (n, (closable, todo, listed, cut)) in [(31, 0, 30, true), (20, 20, 30, true), (10, 5, 15, false), (30, 0, 30, false)].into_iter().enumerate() {
            let l = lab(&format!("v6cap{n}"));
            let mut want: Vec<(u32, String)> = vec![];
            for i in 0..closable + todo {
                let (status, group) = if i < closable { (if i % 2 == 0 { ItemStatus::Doing } else { ItemStatus::Review }, 0) } else { (ItemStatus::Todo, 1) };
                let it = l.item(&format!("v{i:02}"), status);
                // the order is told by `updated_at`, one minute apart, the later the newer
                l.db().execute("UPDATE work_items SET updated_at = ?1 WHERE id = ?2", [format!("2026-12-01T10:{i:02}:00Z"), it.id.clone()]).unwrap();
                want.push((group * 100 + (99 - i), it.title));
            }
            want.sort();
            let v = l.overview();
            let got: Vec<&str> = v["items"].as_array().unwrap().iter().map(|i| i["title"].as_str().unwrap()).collect();
            let expect: Vec<&str> = want.iter().take(30).map(|(_, t)| t.as_str()).collect();
            assert_eq!(got.len(), listed, "case {n}");
            assert_eq!(got, expect, "case {n}: closable first, newest change first inside each group");
            assert_eq!(v["itemsCut"], json!(cut), "case {n}");
        }
    }

    #[test]
    fn the_phone_list_is_empty_not_absent_and_a_failed_read_says_so() {
        let l = lab("v6empty");
        let v = l.overview();
        assert_eq!((v["items"].clone(), v["itemsCut"].clone()), (json!([]), json!(false)), "a host with no Việc: present and empty");
        assert!(v.get("itemsError").is_none());
        for to in [ItemStatus::Backlog, ItemStatus::Done, ItemStatus::Cancelled] {
            l.item("Not listed", to);
        }
        assert_eq!(l.overview()["items"], json!([]));
        // another route has no such key
        assert!(!get(l.port, "/v1/messages", &l.token).1.contains("\"items\""));
        // a Việc this host cannot read as a list row: a revision over u32 (only `phone_items` reads it as one)
        let it = l.item("Doing", ItemStatus::Doing);
        let g = gate(&l.t);
        l.db().execute("UPDATE work_items SET rev = 5000000000 WHERE id = ?1", [&it.id]).unwrap();
        let v = l.overview();
        assert_eq!((v.get("items"), v.get("itemsCut"), v["itemsError"].clone()), (None, None, json!(true)));
        assert_eq!(v["gates"][0]["id"], json!(g), "the gates are still there");
        let text = v.to_string();
        for leaked in ["host.db", "database", "5000000000", l.dir.to_string_lossy().as_ref()] {
            assert!(!text.contains(leaked), "no store text, value or path is sent: {leaked}");
        }
    }

    #[test]
    fn a_phone_decider_is_refused_by_every_desktop_read_and_command() {
        let l = lab("v6desk");
        let it = l.item("Doing", ItemStatus::Doing);
        let by = ItemDecider::phone(&l.device.id);
        let t = &l.t;
        let forbidden = |r: Result<(), ErrorBody>, what: &str| assert_eq!(r.unwrap_err().code, ErrorCode::Forbidden, "{what}");
        let list = ItemList::default();
        forbidden(t.item_board(&list, &by).map(|_| ()), "item_board");
        forbidden(t.item_detail(&it.id, &by).map(|_| ()), "item_detail");
        forbidden(t.item_events(&ItemEvents { item: it.id.clone(), limit: None, before: None }, &by).map(|_| ()), "item_events");
        forbidden(t.item_create(&new_item("x", ItemStatus::Todo), &by).map(|_| ()), "item_create");
        forbidden(t.item_get(&it.id, &by).map(|_| ()), "item_get");
        forbidden(t.item_list(&list, &by).map(|_| ()), "item_list");
        forbidden(t.item_page(&list, &by).map(|_| ()), "item_page");
        forbidden(t.item_edit(&ItemEdit { id: it.id.clone(), ..Default::default() }, &by).map(|_| ()), "item_edit");
        forbidden(t.item_move_by(&ItemMove { id: it.id.clone(), to: ItemTarget::Review, shown_status: it.status, shown_rev: it.rev }, &by).map(|_| ()), "item_move_by");
        forbidden(t.item_block(&ItemBlock { id: it.id.clone(), blocked: true, reason: None }, &by).map(|_| ()), "item_block");
        forbidden(t.item_link(&ItemLink { item: it.id.clone(), task: "tk-x".into() }, &by).map(|_| ()), "item_link");
        forbidden(t.item_unlink(&ItemUnlink { task: "tk-x".into() }, &by), "item_unlink");
        let start = WfRunStart { item: Some(it.id.clone()), ..Default::default() };
        forbidden(t.wfrun_start_item(&start, &by).map(|_| ()), "wfrun_start_item");
        assert_eq!(l.stored(&it.id).0, "doing", "nothing moved");
    }

    #[test]
    fn a_paired_phone_closes_a_viec_with_the_pin_and_is_recorded_by_its_id() {
        let l = lab("v6close");
        for (to, title) in [(ItemStatus::Doing, "TITLE-doing-canary"), (ItemStatus::Review, "TITLE-review-canary")] {
            let it = l.item(title, to);
            l.t.item_edit(&ItemEdit { id: it.id.clone(), description: Some("DESCRIPTION-canary".into()), ..Default::default() }, &l.desk).unwrap();
            let (audit_before, seen) = (l.audit_count(), l.events().len());
            let (status, v) = l.close(&it);
            assert_eq!((status, v["state"].as_str()), (200, Some("done")), "{v}");
            assert!(v["message"].as_str().is_some_and(|m| m.contains(&it.key)), "{v}");
            let (st, rev, by, id) = l.stored(&it.id);
            assert_eq!((st.as_str(), rev, by.as_str(), id.as_str()), ("done", i64::from(it.rev) + 1, format!("phone:{}", l.device.id).as_str(), l.device.id.as_str()));
            let decided_at: String = l.db().query_row("SELECT decided_at FROM work_items WHERE id = ?1", [&it.id], |r| r.get(0)).unwrap();
            assert!(!decided_at.is_empty(), "a decided_at was set");
            assert_eq!(l.audit_count(), audit_before + 1);
            let (actor, decider, kind, from, to_state, before, after): (String, String, String, String, String, i64, i64) = l
                .db()
                .query_row("SELECT actor, decider_id, kind, from_state, to_state, rev_before, rev_after FROM audit_log WHERE item_id = ?1 ORDER BY num DESC LIMIT 1", [&it.id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)))
                .unwrap();
            assert_eq!((actor.as_str(), decider.as_str(), kind.as_str(), from.as_str(), to_state.as_str(), before, after), ("phone", l.device.id.as_str(), "item.moved", it.status.as_str(), "done", i64::from(it.rev), i64::from(it.rev) + 1));
            let new: Vec<Value> = l.events().into_iter().skip(seen).collect();
            let moved: Vec<&Value> = new.iter().filter(|e| e["type"] == "item.moved").collect();
            assert_eq!(moved.len(), 1, "{new:?}");
            assert_eq!((moved[0]["corr"].as_str(), moved[0]["data"]["decidedBy"].as_str()), (Some(it.id.as_str()), Some(format!("phone:{}", l.device.id).as_str())));
            let decided: Vec<&Value> = new.iter().filter(|e| e["type"] == "phone.web_decided").collect();
            assert_eq!(decided.len(), 1);
            assert_eq!(decided[0]["data"], json!({ "device": l.device.id, "kind": "item", "id": it.id }));
            assert!(!v.to_string().contains(title) && !has_word(&v.to_string(), PIN));
            l.no_trace_of(&[title, PIN, "DESCRIPTION-canary"]);
        }
    }

    #[test]
    fn the_phone_close_records_the_device_id_never_its_name() {
        let l = lab("v6names");
        let first = l.device.clone();
        // a second phone with the same name, one named like the first's id, one named `desktop` and one named `phone:dev-x`
        let mut phones = vec![(l.token.clone(), first.clone())];
        for name in ["Pixel".to_string(), first.id.clone(), "desktop".to_string(), "phone:dev-x".to_string()] {
            let token = pair(&l.t, l.port, &name);
            let device = l.t.store.phone_device_use(&sha256_hex(&token), false).unwrap().unwrap();
            assert_eq!(device.name, name);
            phones.push((token, device));
        }
        for (token, device) in &phones {
            let it = l.item(&format!("For {}", device.id), ItemStatus::Doing);
            let (status, v) = decide(l.port, &l.host, token, Lab::body(&it, PIN));
            assert_eq!(status, 200, "{v}");
            let (st, _, by, id) = l.stored(&it.id);
            assert_eq!((st.as_str(), by, id), ("done", format!("phone:{}", device.id), device.id.clone()), "the phone named {} closes as itself", device.name);
        }
        // a body that names a device or a decider is refused as a bad body and writes nothing
        let it = l.item("Named", ItemStatus::Doing);
        let before = l.stored(&it.id);
        for key in ["device", "by", "decidedBy", "deciderId"] {
            let mut b = Lab::body(&it, PIN);
            b[key] = json!(first.id);
            assert_eq!(decide(l.port, &l.host, &l.token, b), (400, json!({ "error": BAD_ITEM })), "{key}");
        }
        assert_eq!(l.stored(&it.id), before);
    }

    #[test]
    fn the_pin_rules_come_first_and_are_the_same_for_every_kind() {
        let l = lab("v6pin");
        // a real proposal, gate and Việc
        let cwd = l.dir.to_string_lossy().to_string();
        l.t.phone_enable_host();
        l.t.phone_profile_set(&PhoneProfile { dirs: vec![cwd.clone()], ..Default::default() }, CLIENT_DESKTOP).unwrap();
        l.t.phone_propose(&json!([{ "type": "task", "title": "Fix it", "prompt": "p", "cwd": cwd }]), &Owner { id: &format!("{PHONE_WEB_PREFIX}{}", l.device.id), name: "Pixel" });
        let proposal = l.t.store.api_requests(Some("pending")).unwrap()[0].id.clone();
        let gate_id = gate(&l.t);
        let it = l.item("Doing", ItemStatus::Doing);
        let real = |kind: &str| match kind {
            "proposal" => proposal.clone(),
            "gate" => gate_id.clone(),
            _ => it.id.clone(),
        };
        // `item` and `stop` have bodies of their own; the loop is over a list so that a later kind adds one entry (V1-7 adds `stop`)
        let kinds = ["proposal", "gate", "item", "stop"];
        let body_of = |kind: &str, id: &str, pin: &str| match kind {
            "item" => json!({ "kind": "item", "id": id, "shownStatus": "doing", "shownRev": it.rev, "pin": pin }),
            "stop" => json!({ "kind": "stop", "pin": pin }),
            _ => json!({ "kind": kind, "id": id, "approve": false, "pin": pin }),
        };
        let ask = |token: &str, port: u16, host: &str, kind: &str, id: &str, pin: &str| decide(port, host, token, body_of(kind, id, pin));
        let unchanged = || {
            assert!(!l.t.automatic_get().unwrap().stopped, "the stop is not made by a refused ask");
            assert_eq!(l.stored(&it.id).0, "doing");
            assert_eq!(l.t.store.gate_get(&gate_id).unwrap().unwrap().state, GateState::Pending);
            assert_eq!(l.t.store.api_request(&proposal).unwrap().unwrap().state, "pending");
        };
        // (a) no PIN set, with a real id and with one that is not there
        set(&l.t, PhoneWebSet { pin: Some(String::new()), ..Default::default() }).unwrap();
        for kind in kinds {
            for id in [real(kind), "nope".to_string()] {
                let (status, v) = ask(&l.token, l.port, &l.host, kind, &id, PIN);
                assert_eq!((status, v["code"].as_str()), (403, Some("no_pin")), "{kind} {id}");
            }
        }
        set(&l.t, PhoneWebSet { pin: Some(PIN.into()), ..Default::default() }).unwrap();
        // (b) the home network, where the user has not allowed approving
        let addr = set(&l.t, PhoneWebSet { lan: Some(true), ..Default::default() }).unwrap().lan_address.unwrap();
        let lan_port: u16 = addr.rsplit(':').next().unwrap().parse().unwrap();
        for kind in kinds {
            for id in [real(kind), "nope".to_string()] {
                let (status, v) = ask(&l.token, lan_port, &addr, kind, &id, PIN);
                assert_eq!((status, v["code"].as_str()), (403, Some("lan")), "{kind} {id}");
            }
        }
        assert_eq!(l.t.store.phone_web_pin().unwrap().wrong, 0, "no PIN was weighed");
        // (c) five wrong PINs over the three kinds, some for an id that is not there (never a 404)
        for (n, left) in [4, 3, 2, 1].into_iter().enumerate() {
            let kind = kinds[n % kinds.len()];
            let id = if n % 2 == 1 { "nope".to_string() } else { real(kind) };
            let (status, v) = ask(&l.token, l.port, &l.host, kind, &id, "000000");
            assert_eq!((status, v["code"].as_str(), v["left"].as_u64()), (403, Some("wrong_pin"), Some(left)), "{kind}");
        }
        let (status, v) = ask(&l.token, l.port, &l.host, "gate", "nope", "000000");
        assert_eq!((status, v["code"].as_str()), (423, Some("locked")));
        for kind in kinds {
            let (status, v) = ask(&l.token, l.port, &l.host, kind, &real(kind), PIN);
            assert_eq!((status, v["code"].as_str()), (423, Some("locked")), "the right PIN does not open it: {kind}");
        }
        unchanged();
        l.t.phone_web_unlock(CLIENT_DESKTOP).unwrap();
        // (f) a right PIN sets the count back to 0, also for an id that is not there
        ask(&l.token, l.port, &l.host, "item", &it.id, "000000");
        ask(&l.token, l.port, &l.host, "gate", &gate_id, "000000");
        assert_eq!(l.t.store.phone_web_pin().unwrap().wrong, 2);
        let (status, v) = ask(&l.token, l.port, &l.host, "item", "nope", PIN);
        assert_eq!((status, v["code"].as_str()), (404, Some("not_found")));
        assert_eq!(l.t.store.phone_web_pin().unwrap().wrong, 0);
        // (d) 12 wrong PINs sent at once, over the kinds, count one by one: never more than five
        let guesses: Vec<_> = (0..12)
            .map(|n| {
                let (h, tk, kind) = (l.host.clone(), l.token.clone(), kinds[n % kinds.len()]);
                // every fourth guess names an id that is not there: it is weighed the same, never a 404
                let id = if n % 4 == 3 { "nope".to_string() } else { real(kind) };
                let rev = it.rev;
                std::thread::spawn(move || {
                    let b = match kind {
                        "item" => json!({ "kind": "item", "id": id, "shownStatus": "doing", "shownRev": rev, "pin": "000000" }),
                        "stop" => json!({ "kind": "stop", "pin": "000000" }),
                        _ => json!({ "kind": kind, "id": id, "approve": false, "pin": "000000" }),
                    };
                    decide(l.port, &h, &tk, b).0
                })
            })
            .collect();
        let statuses: Vec<u16> = guesses.into_iter().map(|h| h.join().unwrap()).collect();
        assert_eq!(statuses.iter().filter(|s| **s == 403).count(), 4, "{statuses:?}");
        assert!(statuses.iter().all(|s| matches!(s, 403 | 423)), "{statuses:?}");
        unchanged();
        // after the Desktop unlocks, the right PIN closes
        l.t.phone_web_unlock(CLIENT_DESKTOP).unwrap();
        assert_eq!(ask(&l.token, l.port, &l.host, "item", &it.id, PIN).0, 200);
    }

    #[test]
    fn a_bad_item_body_is_a_fixed_400_before_the_pin() {
        let l = lab("v6body");
        let it = l.item("Doing", ItemStatus::Doing);
        let good = Lab::body(&it, PIN);
        let without = |k: &str| {
            let mut b = good.clone();
            b.as_object_mut().unwrap().remove(k);
            b
        };
        let with = |k: &str, v: Value| {
            let mut b = good.clone();
            b[k] = v;
            b
        };
        let bodies = [
            without("shownStatus"),
            without("shownRev"),
            without("pin"),
            without("id"),
            with("shownStatus", json!("CANARY-status")),
            with("shownStatus", json!(7)),
            with("shownRev", json!(-1)),
            with("shownRev", json!(4_294_967_296u64)),
            with("shownRev", json!(1.5)),
            with("shownRev", json!("3")),
            with("id", json!("")),
            with("id", json!("x".repeat(65))),
            with("approve", json!(true)),
            with("approve", json!(false)),
            with("approve", Value::Null),
            with("pin", json!(123_456)),
            with("device", json!("dev-x")),
            with("by", json!("desktop")),
        ];
        let (audit, events, row) = (l.audit_count(), l.events().len(), l.stored(&it.id));
        for (n, b) in bodies.iter().enumerate() {
            let (status, v) = decide(l.port, &l.host, &l.token, b.clone());
            assert_eq!((status, v.clone()), (400, json!({ "error": BAD_ITEM })), "body {n}: {b}");
            assert!(!v.to_string().contains("CANARY"));
        }
        assert_eq!(l.t.store.phone_web_pin().unwrap().wrong, 0, "no wrong try was counted");
        assert_eq!((l.audit_count(), l.stored(&it.id)), (audit, row));
        assert!(l.events().iter().skip(events).all(|e| e["type"] == "phone.call"), "a bad body writes only the call's own row");
        // not even JSON: the older sentence
        let (status, b) = call(l.port, &format!("POST /v1/decide HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer {}", l.host, l.token), "not json");
        assert_eq!(status, 400, "{b}");
        // with no PIN set the same bad body is still a 400 and not a "no_pin"
        set(&l.t, PhoneWebSet { pin: Some(String::new()), ..Default::default() }).unwrap();
        assert_eq!(decide(l.port, &l.host, &l.token, with("approve", json!(true))), (400, json!({ "error": BAD_ITEM })));
    }

    /// A workflow run of a rule, going: a blocked class that the phone's stop ends.
    fn rule_run(l: &Lab, rule: &str) -> WorkflowRun {
        let root = l.t.create(&NewTask { title: "A run".into(), prompt: "p".into(), cwd: l.dir.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
        l.t.store.wfrun_create(&crate::host::store::NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &root.id, ticket: "", decided_by: rule, origin: None, settings: "", stages: &[] }, &crate::host::audit::Signer::test()).unwrap()
    }

    fn stop_body() -> Value {
        json!({ "kind": "stop", "pin": PIN })
    }

    /// AC16: a paired phone with the right PIN stops everything automatic and ends the runs of the blocked classes; the answer has the counts and
    /// the P3 and m12 words; the audit rows name the channel `phone` and the device's id (never its name); the PIN is nowhere. Two phones with one
    /// name record two ids.
    #[test]
    fn a_paired_phone_stops_everything_automatic_with_the_pin_and_is_recorded_by_its_id() {
        let l = lab("v7stop");
        let run = rule_run(&l, "rule:hm-1");
        let hand = l.run(&l.root(&l.item("By hand", ItemStatus::Doing)));
        assert_eq!(l.overview()["automatic"], "running");
        let seen = l.events().len();
        let (status, v) = decide(l.port, &l.host, &l.token, stop_body());
        assert_eq!(status, 200, "{v}");
        assert_eq!((v["state"].as_str(), v["ended"].as_u64(), v["failed"].as_u64()), (Some("stopped"), Some(1), Some(0)), "{v}");
        let message = v["message"].as_str().unwrap();
        for w in ["Lệnh lấy dữ liệu của monitor và push đã duyệt vẫn chạy", "lần chạy nối với một Việc không bị hủy, dừng ở ranh giới giai đoạn, chạy tiếp khi bật lại, trừ khi host khởi động lại", "Những gì lần chạy đã ghi vẫn còn"] {
            assert!(message.contains(w), "{w} in {message}");
        }
        let g = l.t.automatic_get().unwrap();
        assert_eq!((g.stopped, g.channel.as_deref(), g.ended), (true, Some("phone"), 1), "the channel is a word, never the device id");
        let ended = l.t.store.wfrun_get(&run.id).unwrap().unwrap();
        assert_eq!((ended.state, ended.end_reason.as_deref()), (RunState::Cancelled, Some("stop")));
        assert_eq!(l.t.store.wfrun_get(&hand.id).unwrap().unwrap().state, RunState::Running, "a run by hand keeps going");
        // the audit: the state row and the run's cancel, both by `phone` with the device id
        let rows: Vec<(String, String, Option<String>, Option<String>)> = l
            .db()
            .prepare("SELECT kind, actor, decider_id, outcome FROM audit_log WHERE kind IN ('automatic.stopped', 'wfrun.cancelled') ORDER BY num")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        let id = Some(l.device.id.clone());
        assert_eq!(rows, [("automatic.stopped".into(), "phone".into(), id.clone(), None), ("wfrun.cancelled".into(), "phone".into(), id, Some("stop".into()))]);
        let new: Vec<Value> = l.events().into_iter().skip(seen).collect();
        let decided: Vec<&Value> = new.iter().filter(|e| e["type"] == "phone.web_decided").collect();
        assert_eq!(decided.len(), 1, "{new:?}");
        assert_eq!(decided[0]["data"], json!({ "device": l.device.id, "kind": "stop" }));
        assert!(!has_word(&v.to_string(), PIN));
        l.no_trace_of(&[PIN]);
        // the pairing logged the name once, long before; nothing the stop wrote holds it
        assert!(!serde_json::to_string(&new).unwrap().contains("Pixel") && !l.dump(&["audit_log"]).contains("Pixel"));
        assert_eq!(l.overview()["automatic"], "stopped");
        // another phone with the same name: after a re-arm its stop is recorded with its own id
        let token2 = pair(&l.t, l.port, "Pixel");
        let second = l.t.store.phone_device_use(&sha256_hex(&token2), false).unwrap().unwrap();
        assert_ne!(second.id, l.device.id);
        l.t.automatic_rearm("desktop").unwrap();
        assert_eq!(decide(l.port, &l.host, &token2, stop_body()).0, 200);
        let ids: Vec<String> = l.db().prepare("SELECT decider_id FROM audit_log WHERE kind = 'automatic.stopped' ORDER BY num").unwrap().query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect();
        assert_eq!(ids, [l.device.id.clone(), second.id], "two phones named alike are two ids");
    }

    /// AC16: a stop the store cannot write is a fixed 500 with no code: the store's words go to the log with the device id, never to the page.
    #[test]
    fn a_stop_that_cannot_be_written_is_a_fixed_500_and_the_stores_words_stay_in_the_log() {
        let l = lab("v7stop500");
        l.db().execute_batch("DROP TABLE host_guard;").unwrap();
        let (status, v) = decide(l.port, &l.host, &l.token, stop_body());
        assert_eq!(status, 500, "{v}");
        assert!(v.get("code").is_none(), "{v}");
        let text = v["error"].as_str().unwrap();
        assert!(text.contains("stop-automatic"), "{text}");
        assert!(!text.contains("host_guard") && !text.contains("database"), "{text}");
        let failed: Vec<Value> = l.events().into_iter().filter(|e| e["type"] == "phone.stop_failed").collect();
        assert_eq!(failed.len(), 1);
        assert_eq!(failed[0]["data"]["device"], l.device.id.as_str());
    }

    /// AC18: a body of kind `stop` with any other key, no `pin`, a `pin` that is not text, and the kinds `rearm` and `resume` are a 400 before the
    /// PIN: no `code`, the fixed text, no try counted, nothing written, none of the sent values in the answer.
    #[test]
    fn a_bad_stop_body_and_the_kinds_rearm_and_resume_are_a_fixed_400_before_the_pin() {
        let l = lab("v7stopbody");
        let good = stop_body();
        let with = |k: &str, v: Value| {
            let mut b = good.clone();
            b[k] = v;
            b
        };
        let bodies: Vec<(Value, &str)> = vec![
            (json!({ "kind": "stop" }), BAD_STOP),
            (with("pin", json!(123_456)), BAD_STOP),
            (with("pin", Value::Null), BAD_STOP),
            (with("id", json!("CANARY-id")), BAD_STOP),
            (with("approve", json!(true)), BAD_STOP),
            (with("device", json!("CANARY-dev")), BAD_STOP),
            (with("by", json!("desktop")), BAD_STOP),
            (with("shownRev", json!(1)), BAD_STOP),
            (json!({ "kind": "rearm", "pin": PIN }), BAD_OLD),
            (json!({ "kind": "resume", "pin": PIN, "id": "wr-1" }), BAD_OLD),
            (json!({ "kind": "automatic", "pin": PIN }), BAD_OLD),
        ];
        let (audit, events, wrong) = (l.audit_count(), l.events().len(), l.t.store.phone_web_pin().unwrap().wrong);
        for (b, text) in &bodies {
            let (status, v) = decide(l.port, &l.host, &l.token, b.clone());
            assert_eq!((status, v.clone()), (400, json!({ "error": text })), "{b}");
            assert!(!v.to_string().contains("CANARY"));
        }
        assert_eq!(l.t.store.phone_web_pin().unwrap().wrong, wrong, "no try was counted");
        assert_eq!(l.audit_count(), audit);
        assert!(!l.t.automatic_get().unwrap().stopped);
        assert!(l.events().iter().skip(events).all(|e| e["type"] == "phone.call"), "a bad body writes only the call's own row");
        // with no PIN set the same bad body is still a 400 and not a "no_pin"
        set(&l.t, PhoneWebSet { pin: Some(String::new()), ..Default::default() }).unwrap();
        assert_eq!(decide(l.port, &l.host, &l.token, json!({ "kind": "rearm", "pin": PIN })), (400, json!({ "error": BAD_OLD })));
    }

    /// AC19: the overview carries `automatic` (running, then stopped); a state that cannot be read leaves the key out, as an old host does; the keys
    /// the page already reads keep their names.
    #[test]
    fn the_overview_says_whether_the_host_is_stopped_and_leaves_the_key_out_when_it_cannot_read() {
        let l = lab("v7ovw");
        let v = l.overview();
        assert_eq!(v["automatic"], "running");
        for key in ["device", "runs", "tasks", "gates", "proposals", "profileRev", "canDecide", "why", "unfenced", "items", "itemsCut"] {
            assert!(v.get(key).is_some(), "{key} still there");
        }
        l.t.automatic_stop_and_wait(&Stopper::Cli).unwrap();
        assert_eq!(l.overview()["automatic"], "stopped");
        l.t.store.fail_guard_for_tests(true);
        assert!(l.overview().get("automatic").is_none(), "a read that failed says nothing");
        l.t.store.fail_guard_for_tests(false);
    }

    #[test]
    fn an_unpaired_or_revoked_phone_closes_nothing() {
        let l = lab("v6unpaired");
        let it = l.item("Doing", ItemStatus::Doing);
        let (audit, row) = (l.audit_count(), l.stored(&it.id));
        let gone = pair(&l.t, l.port, "Gone");
        let gone_id = l.t.store.phone_device_use(&sha256_hex(&gone), false).unwrap().unwrap().id;
        l.t.phone_web_revoke(&gone_id, CLIENT_DESKTOP).unwrap();
        let before = l.t.phone_web_unauthorized();
        for token in ["", "iktp_nope", "ikt_an_api_token", gone.as_str()] {
            assert_eq!(decide(l.port, &l.host, token, Lab::body(&it, PIN)).0, 401, "{token}");
        }
        assert_eq!(l.t.phone_web_unauthorized(), before + 4);
        assert_eq!((l.audit_count(), l.stored(&it.id)), (audit, row.clone()));
        // revoked between the token check and the close: the decider check that comes first
        let late = pair(&l.t, l.port, "Late");
        let device = l.t.store.phone_device_use(&sha256_hex(&late), false).unwrap().unwrap();
        // a running workflow run is linked: a revoked phone must not learn that it is `going`, nor that anything changed
        let root = l.root(&it);
        l.run(&root);
        let (tables, row, audit) = (l.dump(&UNTOUCHED), l.stored(&it.id), l.audit_count());
        l.t.store.phone_device_delete(&device.id).unwrap();
        let (status, v) = l.t.phone_web_close(&device, &it.id, it.status, it.rev).unwrap_err();
        assert_eq!((status, v["code"].as_str()), (403, Some("not_paired")), "not `audit`, `going` or `changed`: {v}");
        assert!(v.get("now").is_none() && !v.to_string().contains("going") && !v.to_string().contains("changed"), "{v}");
        assert_eq!((l.audit_count(), l.stored(&it.id), l.dump(&UNTOUCHED)), (audit, row, tables));
    }

    #[test]
    fn a_phone_closes_only_from_doing_or_review_and_never_while_a_run_waits() {
        let l = lab("v6only");
        let (audit, seen) = (l.audit_count(), l.events().len());
        for to in [ItemStatus::Backlog, ItemStatus::Todo, ItemStatus::Done, ItemStatus::Cancelled] {
            let it = l.item(&format!("In {}", to.as_str()), to);
            let (audit, row) = (l.audit_count(), l.stored(&it.id));
            // a wrong PIN is `wrong_pin` first, whatever the status; a right one resets the count and is `not_closable`
            let (status, v) = decide(l.port, &l.host, &l.token, Lab::body(&it, "000000"));
            assert_eq!((status, v["code"].as_str()), (403, Some("wrong_pin")), "{to:?}");
            let (status, v) = l.close(&it);
            assert_eq!((status, v["code"].as_str()), (400, Some("not_closable")), "{to:?}: {v}");
            assert!(!v.to_string().contains("In "), "no title in the body");
            assert_eq!(l.t.store.phone_web_pin().unwrap().wrong, 0, "the right PIN was spent");
            assert_eq!((l.audit_count(), l.stored(&it.id)), (audit, row));
        }
        // a Việc that is `todo` and a request that says `doing`: changed, nothing written
        let todo = l.item("Todo", ItemStatus::Todo);
        let row = l.stored(&todo.id);
        let mut b = Lab::body(&todo, PIN);
        b["shownStatus"] = json!("doing");
        let (status, v) = decide(l.port, &l.host, &l.token, b);
        assert_eq!((status, v["code"].as_str(), v["now"].as_str()), (409, Some("changed"), Some("other")), "{v}");
        assert_eq!(l.stored(&todo.id), row);
        assert!(!l.events().iter().skip(seen).any(|e| e["type"] == "item.moved" && e["data"]["decidedBy"].as_str().is_some_and(|d| d.starts_with("phone:"))), "no move of a Việc was made by a phone");
        assert!(l.audit_count() > audit, "(the setup wrote its own rows)");
        // D14: a run that waits at a stage gate, with no lần chạy going
        let it = l.item("Doing", ItemStatus::Doing);
        let (root, row) = (l.root(&it), l.stored(&it.id));
        let run = l.run(&root);
        assert_eq!(l.row(&it.id)["going"], json!(true), "no \"Đóng\" on the page");
        let (audit, seen) = (l.audit_count(), l.events().len());
        let (status, v) = l.close(&it);
        assert_eq!((status, v["code"].as_str()), (409, Some("going")), "{v}");
        assert_eq!((l.stored(&it.id), l.audit_count()), (row, audit));
        assert!(!l.events().iter().skip(seen).any(|e| e["type"] == "item.moved"));
        l.t.wfrun_cancel_by(&run.id, "desktop").unwrap();
        assert_eq!(l.row(&it.id)["going"], json!(false));
        assert_eq!(l.close(&it).0, 200, "the same request closes it once the run is cancelled");
    }

    #[test]
    fn a_phone_close_is_bound_to_the_status_and_revision_it_showed() {
        let l = lab("v6replay");
        // (a) the request, a Desktop reopen and a move back to Đang làm, the same request again
        let it = l.item("A", ItemStatus::Doing);
        assert_eq!(l.close(&it).0, 200);
        let done = l.t.item_get(&it.id, &l.desk).unwrap();
        let todo = l.t.item_move_by(&ItemMove { id: it.id.clone(), to: ItemTarget::Todo, shown_status: done.status, shown_rev: done.rev }, &l.desk).unwrap();
        let back = l.t.item_move_by(&ItemMove { id: it.id.clone(), to: ItemTarget::Doing, shown_status: todo.status, shown_rev: todo.rev }, &l.desk).unwrap();
        let (status, v) = l.close(&it);
        assert_eq!((status, v["code"].as_str(), v["now"].as_str()), (409, Some("changed"), Some("other")), "{v}");
        assert_eq!(l.stored(&it.id).0, "doing");
        assert_eq!(back.status, ItemStatus::Doing);
        // (b) twice: the first 200, the second changed with `now` done, one audit row and one move
        let it = l.item("B", ItemStatus::Doing);
        let (audit, seen) = (l.audit_count(), l.events().len());
        assert_eq!(l.close(&it).0, 200);
        let (status, v) = l.close(&it);
        assert_eq!((status, v["code"].as_str(), v["now"].as_str()), (409, Some("changed"), Some("done")), "{v}");
        assert_eq!(l.audit_count(), audit + 1);
        assert_eq!(l.events().iter().skip(seen).filter(|e| e["type"] == "item.moved").count(), 1);
        // two at once: exactly one 200
        let it = l.item("C", ItemStatus::Doing);
        let two: Vec<_> = (0..2)
            .map(|_| {
                let (port, host, token, b) = (l.port, l.host.clone(), l.token.clone(), Lab::body(&it, PIN));
                std::thread::spawn(move || decide(port, &host, &token, b).0)
            })
            .collect();
        let mut statuses: Vec<u16> = two.into_iter().map(|h| h.join().unwrap()).collect();
        statuses.sort_unstable();
        assert_eq!(statuses, [200, 409]);
        // (c) a shown status that is not the stored one, at the same revision
        let it = l.item("D", ItemStatus::Doing);
        let row = l.stored(&it.id);
        let mut b = Lab::body(&it, PIN);
        b["shownStatus"] = json!("review");
        let (status, v) = decide(l.port, &l.host, &l.token, b);
        assert_eq!((status, v["code"].as_str(), v["now"].as_str()), (409, Some("changed"), Some("other")));
        assert_eq!(l.stored(&it.id), row);
        // (d) a shown revision older than the stored one: the Desktop moved it to review and back
        let review = l.t.item_move_by(&ItemMove { id: it.id.clone(), to: ItemTarget::Review, shown_status: it.status, shown_rev: it.rev }, &l.desk).unwrap();
        l.t.item_move_by(&ItemMove { id: it.id.clone(), to: ItemTarget::Doing, shown_status: review.status, shown_rev: review.rev }, &l.desk).unwrap();
        let row = l.stored(&it.id);
        let (status, v) = l.close(&it);
        assert_eq!((status, v["code"].as_str(), v["now"].as_str()), (409, Some("changed"), Some("other")));
        assert_eq!(l.stored(&it.id), row);
        // closed by the Desktop, and cancelled by it
        let it = l.item("E", ItemStatus::Doing);
        l.t.item_close_by(&it.id, &l.desk, it.status, it.rev, None).unwrap();
        let (_, v) = l.close(&it);
        assert_eq!((v["code"].as_str(), v["now"].as_str()), (Some("changed"), Some("done")));
        let it = l.item("F", ItemStatus::Doing);
        l.t.item_move_by(&ItemMove { id: it.id.clone(), to: ItemTarget::Cancelled, shown_status: it.status, shown_rev: it.rev }, &l.desk).unwrap();
        let (_, v) = l.close(&it);
        assert_eq!((v["code"].as_str(), v["now"].as_str()), (Some("changed"), Some("cancelled")));
    }

    /// The page tells a close's refusal by its code, in a sentence of its own: the host's.
    fn page_says(v: &Value) {
        let page = include_str!("../../../phone-web/app.js").replace("\r\n", "\n");
        let case = format!("case \"{}\":\n      return \"{}\";", v["code"].as_str().unwrap(), v["error"].as_str().unwrap());
        assert!(page.contains(&case), "{case}");
    }

    /// A Việc in Đang làm whose Lượt giao is in `folder`, of a repo with one required check that never ran.
    fn gated(l: &Lab, folder: &std::path::Path) -> WorkItem {
        let it = l.item("Gated", ItemStatus::Doing);
        let task = l.root(&it);
        let repo = l.dir.join("listed");
        let listed = repo.is_dir();
        std::fs::create_dir_all(&repo).unwrap();
        let repo = repo.to_str().unwrap();
        if !listed {
            l.t.check_list_for_tests(repo);
        }
        l.db().execute("UPDATE work_items SET repo = ?1 WHERE id = ?2", [repo, &it.id]).unwrap();
        l.db().execute("UPDATE tasks SET cwd = ?1 WHERE id = ?2", [folder.to_str().unwrap(), &task.id]).unwrap();
        it
    }

    #[test]
    fn a_phone_close_is_refused_for_a_removed_folder_and_one_of_another_repo() {
        let l = lab("v4folders");
        let other = l.dir.join("other");
        std::fs::create_dir_all(&other).unwrap();
        assert!(std::process::Command::new("git").args(["init", "-q"]).current_dir(&other).env_remove("GIT_DIR").status().unwrap().success());
        for folder in [l.dir.join("never-there"), other] {
            let it = gated(&l, &folder);
            let (status, v) = l.close(&it);
            assert_eq!((status, v["code"].as_str()), (409, Some("checks")), "{folder:?}: {v}");
        }
    }

    #[test]
    fn one_phone_close_runs_at_a_time_and_the_next_is_told_at_once() {
        let l = lab("v4one");
        let it = gated(&l, &l.dir.join("never-there"));
        let free = l.item("Free", ItemStatus::Doing);
        let held = l.t.phone_web.closing.lock().unwrap();
        for it in [&it, &free] {
            let row = l.stored(&it.id);
            let (status, v) = l.close(it);
            assert_eq!((status, v.clone()), (409, json!({ "error": "Đang đóng một Việc. Thử lại sau một chút.", "code": "closing" })));
            page_says(&v);
            assert_eq!(l.stored(&it.id), row);
        }
        drop(held);
        // the turn is held while the close runs
        let (tasks, seen) = (Arc::downgrade(&l.t), Arc::new(Mutex::new(None)));
        let into = seen.clone();
        l.t.items.set_after_check(Some(Arc::new(move || {
            *into.lock().unwrap() = Some(tasks.upgrade().unwrap().phone_web.closing.try_lock().is_err());
        })));
        // a refused close and a done one both give the turn back
        assert_eq!(l.close(&it).1["code"].as_str(), Some("checks"));
        assert_eq!(*seen.lock().unwrap(), Some(true));
        l.t.items.set_after_check(None);
        assert_eq!(l.close(&free).0, 200);
        assert!(l.t.phone_web.closing.try_lock().is_ok());
    }

    #[test]
    fn a_phone_close_over_an_unmet_check_is_refused_with_no_name_in_the_answer_or_the_log() {
        let l = lab("v4checks");
        let it = l.item("Gated", ItemStatus::Doing);
        l.root(&it);
        let repo = l.dir.join("listed");
        std::fs::create_dir_all(&repo).unwrap();
        let repo = repo.to_str().unwrap();
        l.t.check_list_for_tests(repo);
        l.db().execute("UPDATE work_items SET repo = ?1 WHERE id = ?2", [repo, &it.id]).unwrap();
        let row = l.stored(&it.id);
        let (status, v) = l.close(&it);
        assert_eq!((status, v.clone()), (409, json!({ "error": "Kiểm tra bắt buộc chưa đạt. Mở ikeTerm để xem và đóng.", "code": "checks" })));
        page_says(&v);
        assert_eq!(l.stored(&it.id), row);
        let events = l.events();
        assert!(!json!(events).to_string().contains("chưa đạt"), "{events:?}");
        assert!(!json!(events).to_string().contains("close_failed"), "{events:?}");
    }

    #[test]
    fn a_phone_close_waits_for_a_going_lan_chay() {
        let l = lab("v6going");
        // a Lượt giao of the Việc with a lần chạy going
        let it = l.item("Doing", ItemStatus::Doing);
        let (task, row) = (l.root(&it), l.stored(&it.id));
        let ex = l.execution(&task, "running");
        let (status, v) = l.close(&it);
        assert_eq!((status, v["code"].as_str()), (409, Some("going")), "{v}");
        assert_eq!(l.stored(&it.id), row);
        l.set_execution(&ex, "exited");
        assert_eq!(l.close(&it).0, 200, "the same close once the lần chạy ended");
        // a step of a workflow run whose root is the Việc
        let it = l.item("Doing 2", ItemStatus::Review);
        let (root, row) = (l.root(&it), l.stored(&it.id));
        let run = l.run(&root);
        let step = l.t.create(&NewTask { title: "Step".into(), prompt: "p".into(), cwd: l.dir.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
        l.db().execute("UPDATE tasks SET run_id = ?1 WHERE id = ?2", [&run.id, &step.id]).unwrap();
        let ex = l.execution(&step, "running");
        let (status, v) = l.close(&it);
        assert_eq!((status, v["code"].as_str()), (409, Some("going")), "{v}");
        // the step ended but the run goes on: D14 keeps it going
        l.set_execution(&ex, "exited");
        assert_eq!(l.close(&it).1["code"].as_str(), Some("going"));
        assert_eq!(l.stored(&it.id), row);
        l.t.wfrun_cancel_by(&run.id, "desktop").unwrap();
        assert_eq!(l.close(&it).0, 200, "once the run itself ended");
    }

    /// Two hosts on one folder (a restart) with one key store that is then locked; the Việc and the phone made before.
    fn locked(name: &str) -> (Arc<Tasks>, PhoneDevice, WorkItem, std::path::PathBuf) {
        use crate::host::audit::{KeyMode, KeySource, MemKeys};
        let dir = std::env::temp_dir().join(format!("ikw-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let keys = MemKeys::new();
        let open = |n: u32| {
            let log = EventLog::open(&dir.join("events"), n).unwrap();
            let t = Tasks::new(Store::open(&dir).unwrap(), log, Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
            t.audit_source_for_tests(KeySource::Mem(keys.clone()));
            t
        };
        let a = open(1);
        let desk = super::super::items::test_desktop(&dir);
        let todo = a.item_create(&new_item("Doing", ItemStatus::Todo), &desk).unwrap();
        let it = a.item_move_by(&ItemMove { id: todo.id.clone(), to: ItemTarget::Doing, shown_status: todo.status, shown_rev: todo.rev }, &desk).unwrap();
        let device = a.store.phone_device_add("Pixel", &sha256_hex("iktp_x")).unwrap();
        crate::host::tasks::engine_tests::host_ended(&a);
        let b = open(2);
        keys.answer(KeyMode::Locked);
        (b, device, it, dir)
    }

    #[test]
    fn a_phone_close_is_refused_while_the_audit_key_is_locked() {
        let (t, device, it, dir) = locked("v6audit");
        let (status, v) = t.phone_web_close(&device, &it.id, it.status, it.rev).unwrap_err();
        assert_eq!((status, v["code"].as_str()), (403, Some("audit")), "not `not_paired`: {v}");
        // the audit refusal's own fixed words, nothing of the key store
        let own = t.item_close_by(&it.id, &ItemDecider::phone(&device.id), it.status, it.rev, None).unwrap_err();
        assert_eq!(v["error"], json!(own.message));
        let conn = rusqlite::Connection::open(crate::host::store::db_path(&dir)).unwrap();
        let (st, rev): (String, i64) = conn.query_row("SELECT status, rev FROM work_items WHERE id = ?1", [&it.id], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!((st.as_str(), rev), ("doing", i64::from(it.rev)));
    }

    #[test]
    fn a_phone_close_moves_nothing_else() {
        let l = lab("v6nothing");
        let it = l.item("Doing", ItemStatus::Doing);
        let other = l.item("Other", ItemStatus::Doing);
        // a chain that exists: a root with a lần chạy that ended, a run that ended and a Plan that ended
        let root = l.root(&it);
        l.execution(&root, "exited");
        let run = l.run(&root);
        l.t.wfrun_cancel_by(&run.id, "desktop").unwrap();
        l.plan(&root, "done");
        let (tables, other_row, seen, audit) = (l.dump(&UNTOUCHED), l.stored(&other.id), l.events().len(), l.audit_count());
        assert_eq!(l.close(&it).0, 200);
        assert_eq!(l.audit_count(), audit + 1, "exactly one audit row was added");
        assert_eq!(l.dump(&UNTOUCHED), tables, "the tables of a run, a Plan, a gate and the cost are as they were");
        assert_eq!(l.stored(&other.id), other_row);
        let kinds: Vec<String> = l.events().iter().skip(seen).map(|e| e["type"].as_str().unwrap().to_string()).collect();
        // `audit.head` is the audit chain's own checkpoint, written with every audit row
        assert!(kinds.iter().all(|k| matches!(k.as_str(), "item.moved" | "phone.web_decided" | "phone.call" | "audit.head")), "{kinds:?}");
        let (st, _, by, _) = l.stored(&it.id);
        assert!(st == "done" && by.starts_with("phone:") && by != "desktop");
    }

    #[test]
    fn every_refusal_of_a_phone_close_has_its_code_and_no_title_or_pin() {
        let l = lab("v6table");
        let title = "TITLE-secret-canary";
        let it = l.item(title, ItemStatus::Doing);
        let row = |status: u16, code: Option<&str>, (s, v): (u16, Value)| {
            assert_eq!((s, v["code"].as_str()), (status, code), "{v}");
            assert!(!v.to_string().contains(title) && !has_word(&v.to_string(), PIN), "{v}");
        };
        // 400 with no code: a bad body
        let mut bad = Lab::body(&it, PIN);
        bad["approve"] = json!(true);
        row(400, None, decide(l.port, &l.host, &l.token, bad));
        // 401
        row(401, None, decide(l.port, &l.host, "iktp_nope", Lab::body(&it, PIN)));
        // 403 wrong_pin, with `left`
        let (s, v) = decide(l.port, &l.host, &l.token, Lab::body(&it, "000000"));
        assert_eq!((s, v["code"].as_str(), v["left"].as_u64()), (403, Some("wrong_pin"), Some(4)));
        // 404 not_found
        let mut gone = Lab::body(&it, PIN);
        gone["id"] = json!("wi-none");
        row(404, Some("not_found"), decide(l.port, &l.host, &l.token, gone));
        // 400 not_closable
        let mut todo = Lab::body(&it, PIN);
        todo["shownStatus"] = json!("todo");
        row(400, Some("not_closable"), decide(l.port, &l.host, &l.token, todo));
        // 409 changed
        let mut old = Lab::body(&it, PIN);
        old["shownRev"] = json!(it.rev + 5);
        row(409, Some("changed"), decide(l.port, &l.host, &l.token, old));
        // 409 going
        let task = l.root(&it);
        let ex = l.execution(&task, "running");
        row(409, Some("going"), l.close(&it));
        l.set_execution(&ex, "exited");
        // 403 lan, 403 no_pin, 423 locked
        let addr = set(&l.t, PhoneWebSet { lan: Some(true), ..Default::default() }).unwrap().lan_address.unwrap();
        let lan_port: u16 = addr.rsplit(':').next().unwrap().parse().unwrap();
        row(403, Some("lan"), decide(lan_port, &addr, &l.token, Lab::body(&it, PIN)));
        l.t.store.phone_web_pin_wrong(PIN_WRONG_MAX).unwrap();
        row(423, Some("locked"), l.close(&it));
        l.t.phone_web_unlock(CLIENT_DESKTOP).unwrap();
        set(&l.t, PhoneWebSet { pin: Some(String::new()), ..Default::default() }).unwrap();
        row(403, Some("no_pin"), l.close(&it));
        set(&l.t, PhoneWebSet { pin: Some(PIN.into()), ..Default::default() }).unwrap();
        // 403 not_paired
        let late = pair(&l.t, l.port, "Late");
        let device = l.t.store.phone_device_use(&sha256_hex(&late), false).unwrap().unwrap();
        l.t.store.phone_device_delete(&device.id).unwrap();
        row(403, Some("not_paired"), l.t.phone_web_close(&device, &it.id, it.status, it.rev).unwrap_err());
        // 200
        let (status, v) = l.close(&it);
        assert_eq!((status, v["state"].as_str()), (200, Some("done")));
        l.no_trace_of(&[title, PIN]);
        let calls = l.events().into_iter().filter(|e| e["type"] == "phone.call").map(|e| e.to_string()).collect::<String>();
        assert!(!calls.contains(title) && !has_word(&calls, PIN));
        // 403 audit: the other host, with the key store locked
        let (t, device, it, _) = locked("v6table-audit");
        let (s, v) = t.phone_web_close(&device, &it.id, it.status, it.rev).unwrap_err();
        assert_eq!((s, v["code"].as_str()), (403, Some("audit")));
    }

    #[test]
    fn the_home_network_lists_viec_and_closes_only_where_allowed() {
        let l = lab("v6lan");
        let doing = l.item("Doing", ItemStatus::Doing);
        let todo = l.item("Todo", ItemStatus::Todo);
        let addr = set(&l.t, PhoneWebSet { lan: Some(true), ..Default::default() }).unwrap().lan_address.unwrap();
        let lan_port: u16 = addr.rsplit(':').next().unwrap().parse().unwrap();
        let lan = serde_json::from_str::<Value>(&call(lan_port, &format!("GET /v1/overview HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {}", l.token), "").1).unwrap();
        let near = l.overview();
        assert_eq!(lan["items"], near["items"], "the same list, the Chưa giao row too");
        assert_eq!(lan["items"].as_array().unwrap().len(), 2);
        assert_eq!((lan["canDecide"].as_bool(), lan["why"].as_str()), (Some(false), Some("lan")));
        let row = l.stored(&doing.id);
        let (status, v) = decide(lan_port, &addr, &l.token, Lab::body(&doing, PIN));
        assert_eq!((status, v["code"].as_str()), (403, Some("lan")));
        assert_eq!(l.stored(&doing.id), row);
        set(&l.t, PhoneWebSet { lan_approve: Some(true), ..Default::default() }).unwrap();
        let (status, v) = decide(lan_port, &addr, &l.token, Lab::body(&doing, PIN));
        assert_eq!((status, v["state"].as_str()), (200, Some("done")), "{v}");
        assert_eq!(l.stored(&todo.id).0, "todo");
    }

    #[test]
    fn a_phone_close_waits_for_a_plan_between_steps() {
        let l = lab("v6plan");
        for state in ["approved", "running"] {
            let it = l.item(&format!("Plan {state}"), ItemStatus::Doing);
            let root = l.root(&it);
            l.plan(&root, state);
            assert_eq!(l.row(&it.id)["going"], json!(true), "{state}");
            let (tables, row, audit, seen) = (l.dump(&UNTOUCHED), l.stored(&it.id), l.audit_count(), l.events().len());
            let (status, v) = l.close(&it);
            assert_eq!((status, v["code"].as_str()), (409, Some("going")), "{state}: {v}");
            assert_eq!((l.dump(&UNTOUCHED), l.stored(&it.id), l.audit_count()), (tables, row, audit));
            assert!(!l.events().iter().skip(seen).any(|e| e["type"] == "item.moved"));
            // the Desktop's close is V1-1's rule: a Plan between steps does not stop it
            let closed = l.t.item_close_by(&it.id, &l.desk, it.status, it.rev, None).unwrap();
            assert_eq!(closed.status, ItemStatus::Done, "the two rules differ on purpose");
        }
        // the same request closes once the Plan has ended
        let it = l.item("Plan ends", ItemStatus::Doing);
        let root = l.root(&it);
        let plan = l.plan(&root, "running");
        assert_eq!(l.close(&it).1["code"].as_str(), Some("going"));
        assert_eq!(l.db().execute("UPDATE plans SET state = 'done' WHERE id = ?1", [&plan]).unwrap(), 1);
        assert_eq!(l.row(&it.id)["going"], json!(false));
        assert_eq!(l.close(&it).0, 200, "the same request closes it once the Plan is done");
        // a Plan that was only proposed runs nothing and only the Desktop moves it: it must not keep a Việc open for ever
        for state in ["proposed", "done", "failed", "cancelled"] {
            let it = l.item(&format!("Plan {state}"), ItemStatus::Doing);
            let root = l.root(&it);
            l.plan(&root, state);
            assert_eq!(l.row(&it.id)["going"], json!(false), "{state}");
            let (status, v) = l.close(&it);
            assert_eq!((status, v["state"].as_str()), (200, Some("done")), "{state}: {v}");
        }
    }

    #[test]
    fn a_store_fault_on_the_close_path_is_a_fixed_500_with_no_store_text() {
        let l = lab("v6fault");
        let title = "TITLE-fault-canary";
        let it = l.item(title, ItemStatus::Doing);
        // what `item_close_by` gives for a store text that is not "database..." or "host.db...": `InvalidArgs` with a closable shown status
        for code in [ErrorCode::InvalidArgs, ErrorCode::Internal] {
            let (status, v) = l.t.phone_web_refused(&l.device, &it.id, ItemStatus::Doing, err(code, "STORE-CANARY host.db: work_items.rev"));
            assert_eq!(status, 500, "{code:?}");
            assert!(v.get("code").is_none(), "{v}");
            assert!(!v.to_string().contains("STORE-CANARY") && !v.to_string().contains("host.db") && !v.to_string().contains("work_items"), "{v}");
        }
        // end to end: the audit insert fails inside the close's transaction
        let (row, seen) = (l.stored(&it.id), l.events().len());
        l.t.store.fail_audit_for_tests(true);
        let (status, v) = l.close(&it);
        l.t.store.fail_audit_for_tests(false);
        assert_eq!(status, 500, "{v}");
        assert!(v.get("code").is_none() && !v.to_string().contains("host.db") && !v.to_string().contains("audit insert") && !v.to_string().contains(title), "{v}");
        assert_eq!(l.stored(&it.id), row, "nothing was written");
        // the real reason is kept on the host side, with ids only
        let failed: Vec<Value> = l.events().into_iter().skip(seen).filter(|e| e["type"] == "phone.close_failed").collect();
        assert_eq!(failed.len(), 1, "one row in the log");
        assert_eq!((failed[0]["data"]["device"].as_str(), failed[0]["data"]["id"].as_str()), (Some(l.device.id.as_str()), Some(it.id.as_str())));
        assert!(failed[0]["data"]["reason"].as_str().is_some_and(|r| r.contains("audit insert")));
        l.no_trace_of(&[title, PIN]);
        assert_eq!(l.close(&it).0, 200, "and it closes once the fault is gone");
    }

    #[test]
    fn a_paired_phone_is_logged_with_its_name() {
        let (t, _d, port) = on("v6name", json!({ "reply": "", "actions": [] }));
        let token = pair(&t, port, "Pixel 9");
        let device = t.store.phone_device_use(&sha256_hex(&token), false).unwrap().unwrap();
        let row = t.log.tail(0, 1000).into_iter().find(|e| e["type"] == "phone.device_paired").unwrap();
        assert_eq!(row["data"], json!({ "device": device.id, "name": "Pixel 9" }));
        // a bad name is refused and writes no row
        let code = t.phone_web_pair(CLIENT_DESKTOP).unwrap().pairing_code.unwrap();
        assert_eq!(post(port, "/pair", "", &json!({ "code": code, "name": "" }).to_string()).0, 400);
        assert_eq!(t.log.tail(0, 1000).iter().filter(|e| e["type"] == "phone.device_paired").count(), 1);
    }
}
