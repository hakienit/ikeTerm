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
use super::{err, from_store, Tasks};
use crate::host::store::{Owner, PhoneWebPin, PhoneWebRow, PHONE_TOKEN, PHONE_WEB_PREFIX};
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
/// Wrong PINs, over all phones, before approving from a phone is locked until the Desktop unlocks it.
const PIN_WRONG_MAX: u32 = 5;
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

    /// `{kind: "proposal"|"gate", id, approve, pin}` (and `profileRev` to approve a proposal): the checks in the order the spec gives
    /// (section 11), then the decision, written as made by this phone. A proposal must be this phone's own or the Discord bot's.
    fn phone_web_decide(&self, device: &str, name: &str, req: &HttpRequest, lan: Option<SocketAddr>) -> Result<Reply, Reply> {
        let body: Value = serde_json::from_slice(&req.body).map_err(|_| fail(400, "the body is JSON: {kind, id, approve, pin}"))?;
        let (kind, id, pin) = (body["kind"].as_str().unwrap_or_default(), body["id"].as_str().unwrap_or_default(), body["pin"].as_str().unwrap_or_default());
        let Some(approve) = body["approve"].as_bool().filter(|_| matches!(kind, "proposal" | "gate") && !id.is_empty()) else {
            return Err(fail(400, "the body is JSON: {kind, id, approve, pin}"));
        };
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
            if p.hash.as_deref() != Some(sha256_hex(&format!("{salt}{pin}")).as_str()) {
                let wrong = p.wrong + 1;
                self.store.phone_web_pin_wrong(wrong).map_err(|e| fail(500, e))?;
                let _ = self.log.append(None, "phone.pin_wrong", json!({ "device": device, "wrong": wrong }));
                if wrong >= PIN_WRONG_MAX {
                    let _ = self.log.append(None, "phone.pin_locked", json!({ "device": device }));
                    return Err(refuse(423, "locked", "approving from a phone is locked: unlock it in ikeTerm › Settings"));
                }
                return Err((403, json!({ "error": "the PIN is wrong", "code": "wrong_pin", "left": PIN_WRONG_MAX - wrong })));
            }
            if p.wrong > 0 {
                self.store.phone_web_pin_wrong(0).map_err(|e| fail(500, e))?;
            }
        }
        let by = format!("phone:{name}");
        let missing = || refuse(404, "not_found", "nothing waits by that id");
        let decided = |m: String| refuse(409, "decided", m);
        let (text, state) = if kind == "proposal" {
            self.phone_expire();
            let own = format!("{PHONE_WEB_PREFIX}{device}");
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
            let text = self.phone_decide_request(&r, approve, &by, shown_rev).map_err(decided)?;
            // what it ended as: made ("approved"), "rejected", or approved but not made ("failed", the text says why)
            (text, self.store.api_request(id).ok().flatten().map(|r| r.state).unwrap_or_default())
        } else {
            // what the page showed of a push gate binds the approval (IKE-273)
            let shown = |k: &str| body[k].as_str().map(str::to_owned);
            let a = GateDecide { id: id.into(), approve, head: shown("head"), stamp: shown("stamp"), text_hash: shown("textHash") };
            match self.gate_decide_by(&a, &by) {
                Ok(g) => (tr(if approve { "Đã duyệt gate." } else { "Đã từ chối gate." }, if approve { "Gate approved." } else { "Gate rejected." }).to_string(), g.state.as_str().to_string()),
                Err(e) if e.code == ErrorCode::NotFound => return Err(missing()),
                Err(e) if e.code == ErrorCode::Exists => return Err(decided(e.message)),
                Err(e) => return Err(fail(status_of(&e), e.message)),
            }
        };
        let _ = self.log.append(None, "phone.web_decided", json!({ "device": device, "kind": kind, "id": id, "approve": approve }));
        Ok((200, json!({ "message": text, "state": state })))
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
        let reply = self.phone_web_route(&device.id, &device.name, req, lan).unwrap_or_else(|r| r);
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
        let _ = self.log.append(None, "phone.device_paired", json!({ "device": d.id }));
        Ok((200, json!({ "token": token, "device": { "id": d.id, "name": d.name } })))
    }

    fn phone_web_route(&self, device: &str, name: &str, req: &HttpRequest, lan: Option<SocketAddr>) -> Result<Reply, Reply> {
        let e = |e: ErrorBody| fail(status_of(&e), e.message);
        match (req.method.as_str(), req.path.as_str()) {
            ("GET", "/v1/overview") => {
                let runs = self.wfrun_list(&WfRunList { workflow: None, state: None, limit: Some(20) }).map_err(e)?;
                let tasks = self.list(&TaskList { observed: None, limit: Some(30), before: None }).map_err(e)?;
                let gates = self.gate_list(&GateList { task: None, state: Some(GateState::Pending), limit: Some(20) }).map_err(e)?;
                self.phone_expire();
                let owner = format!("{PHONE_WEB_PREFIX}{device}");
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
                                m.insert("how".into(), json!(how(&start)));
                            }
                        }
                        p
                    })
                    .collect();
                let pin = self.store.phone_web_pin().map_err(|e| fail(500, e))?;
                let why = Self::phone_web_cannot_decide(&pin, lan);
                let gates: Vec<Value> = gates
                    .iter()
                    .map(|g| {
                        let title = self.task(&g.task_id).map(|t| t.title).unwrap_or_default();
                        let run = g.run.as_deref().and_then(|r| self.wfrun_get(r).ok()).map(|r| r.name);
                        let mut v = json!({ "id": g.id, "kind": g.kind, "task": g.task_id, "title": title, "run": run, "stage": g.label.as_ref().or(g.stage.as_ref()), "createdAt": g.created_at });
                        // all of what a push gate sends, as the Desktop shows it: the page writes it as text
                        if let Some(p) = &g.push {
                            v["push"] = json!(p);
                        }
                        v
                    })
                    .collect();
                Ok((
                    200,
                    json!({
                        "device": { "id": device, "name": name },
                        "runs": runs.iter().map(run_summary).collect::<Vec<_>>(),
                        "tasks": tasks.iter().map(|t| json!({ "id": t.id, "title": t.title, "state": t.observed, "createdAt": t.created_at })).collect::<Vec<_>>(),
                        "gates": gates,
                        "proposals": proposals,
                        "profileRev": phone_profile_rev(&self.phone_profile()),
                        "canDecide": why.is_none(),
                        "why": why,
                        // the page shows it above what waits, when a run or a gate does (IKE-228)
                        "unfenced": unfenced_note(&crate::host::runtime::claude::sandbox::state(self.store.dir())),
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
                let chat = chats.entry(device.to_string()).or_insert_with(|| Chat { convo: Conversation::load(self.store.dir(), device), ..Default::default() });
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
            ("POST", "/v1/decide") => self.phone_web_decide(device, name, req, lan),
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
        let db = std::fs::read(_d.join("host.db")).unwrap();
        assert!(!db.windows(6).any(|w| w == b"482913"));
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
        assert_eq!((done.state, done.decided_by.as_deref()), (GateState::Approved, Some("phone:Pixel")));
        let (status, v) = ask("482913");
        assert_eq!((status, v["code"].as_str()), (409, Some("decided")));
        // an empty PIN takes it away
        assert!(!set(&t, PhoneWebSet { pin: Some(String::new()), ..Default::default() }).unwrap().pin_set);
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
        assert_eq!(t.store.gate_get(&g.id).unwrap().unwrap().decided_by.as_deref(), Some("phone:Pixel"));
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
        assert_eq!((task.title.as_str(), task.decided_by.as_deref(), task.origin.as_deref(), task.observed), ("From the bot", Some("phone:iPhone"), Some("phone-bot"), TaskObserved::New), "made, not run, by the phone that held the PIN");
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
}
