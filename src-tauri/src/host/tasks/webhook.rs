//! Webhooks in (IKE-200; docs/webhook-spec.md): GitHub or Linear tells the host something changed, and the monitor the URL names runs at
//! its next tick instead of at its next turn. Nothing of the payload is read: the monitor fetches with the host's own token and compares as
//! always, so its approval rules hold, and a webhook lost costs only time.
//!
//! The port listens on 127.0.0.1; `tailscale funnel` makes it public. It is the only port of the host the Internet may reach, so nothing is
//! done before the signature holds, an unknown monitor and a bad signature get the same answer, and refusals are counted, never logged one
//! by one. The server is the API's (`api.rs`): std only, bounded, `Connection: close`. Nothing here may panic.
use super::api::{drain, fail, read_request_max, write_reply, Reply, CONNS_MAX, READ_WAIT, REQUEST_TIME};
use super::Tasks;
use crate::host::time::now_iso;
use crate::host_proto::*;
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// The port, fixed: the Funnel route points at it, so another one would break it without a word. Tests take a free one.
#[cfg(not(test))]
const PORT: u16 = 47824;
/// A monitor's `webhook_secret` and `webhook_error` as the host shows them: a store that cannot answer leaves the flag as it was (it is not
/// "no secret") and puts its cause before any other error (IKE-276, AC15).
fn shown_secret(got: Result<Option<String>, String>, was: bool, error: Option<String>) -> (bool, Option<String>) {
    match got {
        Ok(s) => (s.is_some(), error),
        Err(why) => (was, Some(error.map_or(why.clone(), |e| format!("{why} {e}")))),
    }
}

#[cfg(test)]
const PORT: u16 = 0;
/// A webhook is signed whole, so it is read whole: GitHub's issue and pull request events are far below this.
const BODY_MAX: usize = 1024 * 1024;
/// Woken runs of one monitor are at least this far apart: a burst of events gives one run, and the next tick after it one more.
#[cfg(not(test))]
const WAKE_FLOOR: Duration = Duration::from_secs(30);
#[cfg(test)]
const WAKE_FLOOR: Duration = Duration::from_millis(0);

/// Only a key store in use that answers "no such item" says so: on Windows `delete` does not say that it failed, and with the switch to a
/// file on, the item of the keychain stays. A name that stays costs each reading one call; a name that goes too early is a token not known.
pub(super) fn secret_gone(has_store: bool, read: impl FnOnce() -> Result<Option<String>, crate::keychain::KErr>) -> bool {
    has_store && matches!(read(), Ok(None))
}

/// The keychain name of a monitor's webhook secret.
pub(super) fn secret_name(id: &str) -> String {
    crate::host::known::webhook_name(id)
}

#[derive(Default)]
pub struct Hooks {
    /// The port it listens on, or why it does not.
    port: Mutex<Option<Result<u16, String>>>,
    /// Monitors a webhook woke, not run yet.
    woken: Mutex<HashSet<String>>,
    /// When each monitor last ran because of one, for the floor.
    ran: Mutex<HashMap<String, Instant>>,
    /// When each monitor last took one, and how many were refused for it.
    seen: Mutex<HashMap<String, (Option<String>, u64)>>,
    /// Refusals of a monitor this host does not have, or of no monitor at all.
    refused: AtomicU64,
    /// When a refusal was last written to the log, and how many came since (IKE-224): one line a minute at most, so a probe of the URL
    /// does not fill the log.
    pub(super) burst: Mutex<(Option<Instant>, u64)>,
}

/// How often refused webhooks are written to the log at most.
const REFUSED_EVERY: Duration = Duration::from_secs(60);

/// `sha256=<hex>` (GitHub) or `<hex>` (Linear), checked in constant time against the HMAC-SHA256 of the body.
fn signed(secret: &str, body: &[u8], signature: &str) -> bool {
    let hex = signature.trim().strip_prefix("sha256=").unwrap_or(signature.trim());
    let Some(tag) = (0..hex.len()).step_by(2).map(|i| hex.get(i..i + 2).and_then(|b| u8::from_str_radix(b, 16).ok())).collect::<Option<Vec<u8>>>() else { return false };
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, secret.as_bytes());
    ring::hmac::verify(&key, body, &tag).is_ok()
}

impl Tasks {
    /// Listens for webhooks once a monitor takes them. A port taken is said on every webhook monitor, not hidden behind another port.
    pub(super) fn webhook_listen(&self) {
        let hooks = &self.monitors.hooks;
        let mut port = hooks.port.lock().unwrap();
        if matches!(*port, Some(Ok(_))) {
            return;
        }
        let listener = match TcpListener::bind(("127.0.0.1", PORT)).and_then(|l| l.set_nonblocking(true).map(|_| l)) {
            Ok(l) => l,
            Err(e) => {
                *port = Some(Err(format!("port {PORT} is taken or refused: {e}")));
                let _ = self.log.append(None, "webhook.failed", json!({ "port": PORT, "reason": e.to_string() }));
                return;
            }
        };
        let bound = listener.local_addr().map(|a| a.port()).unwrap_or(PORT);
        *port = Some(Ok(bound));
        let _ = self.log.append(None, "webhook.listening", json!({ "port": bound }));
        let me = self.me.clone();
        let conns = Arc::new(AtomicUsize::new(0));
        std::thread::spawn(move || loop {
            match listener.accept() {
                Ok((s, _)) => {
                    let Some(t) = me.upgrade() else { break };
                    if conns.fetch_add(1, Ordering::Relaxed) >= CONNS_MAX {
                        conns.fetch_sub(1, Ordering::Relaxed);
                        continue;
                    }
                    let conns = conns.clone();
                    std::thread::spawn(move || {
                        t.webhook_serve(s);
                        conns.fetch_sub(1, Ordering::Relaxed);
                    });
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    if me.strong_count() == 0 {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
                Err(_) => std::thread::sleep(Duration::from_millis(200)),
            }
        });
    }

    fn webhook_serve(&self, mut s: TcpStream) {
        let _ = s.set_nonblocking(false);
        let _ = s.set_read_timeout(Some(READ_WAIT));
        let _ = s.set_write_timeout(Some(READ_WAIT));
        // what comes through Funnel names the tailnet's host: no Host check, the signature is the whole gate
        let reply = match read_request_max(&mut s, Instant::now() + REQUEST_TIME, BODY_MAX, |_| Ok(())) {
            Ok(req) => self.webhook_take(&req.method, &req.path, req.hub_signature.as_deref(), req.linear_signature.as_deref(), &req.body),
            Err(r) => r,
        };
        write_reply(&mut s, reply);
        drain(&mut s);
    }

    /// One webhook: the monitor of `/webhook/<id>`, signed as its source signs, wakes if it is on.
    pub(super) fn webhook_take(&self, method: &str, path: &str, hub: Option<&str>, linear: Option<&str>, body: &[u8]) -> Reply {
        let hooks = &self.monitors.hooks;
        let refused = || (401, json!({ "error": "refused" }));
        let Some(id) = path.strip_prefix("/webhook/").filter(|id| method == "POST" && !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')) else {
            hooks.refused.fetch_add(1, Ordering::Relaxed);
            self.webhook_refused_note(None, None);
            return fail(404, "not found");
        };
        let m = self.store.monitors().ok().and_then(|l| l.into_iter().map(|(m, _)| m).find(|m| m.id == id));
        // a store that cannot answer is not "no secret": the refusal says why in the log, and the monitor shows the cause (IKE-276, AC15)
        let (secret, down) = match m.as_ref().map(|_| crate::keychain::get(self.store.dir(), &secret_name(id))) {
            Some(Ok(s)) => (s, None),
            Some(Err(e)) => (None, Some(e)),
            None => (None, None),
        };
        let ok = match (m.as_ref().and_then(|m| m.webhook.as_deref()), secret) {
            (Some("github"), Some(k)) => hub.is_some_and(|sig| sig.starts_with("sha256=") && signed(&k, body, sig)),
            (Some("linear"), Some(k)) => linear.is_some_and(|sig| signed(&k, body, sig)),
            _ => false,
        };
        let Some(m) = m.filter(|_| ok) else {
            match self.store.monitors().ok().filter(|l| l.iter().any(|(m, _)| m.id == id)) {
                Some(_) => hooks.seen.lock().unwrap().entry(id.to_string()).or_default().1 += 1,
                None => drop(hooks.refused.fetch_add(1, Ordering::Relaxed)),
            }
            self.webhook_refused_note(Some(id), down.as_deref());
            return refused();
        };
        hooks.seen.lock().unwrap().entry(m.id.clone()).or_default().0 = Some(now_iso());
        if m.on {
            hooks.woken.lock().unwrap().insert(m.id.clone());
        }
        // Linear takes only a 200 as delivered; GitHub any 2xx
        (200, json!({ "ok": true }))
    }

    /// Whether a webhook woke the monitor and its floor has passed: the mark goes now, before its fetch, so one that comes during the
    /// fetch gives one more run.
    /// A refused webhook in the log: the first of a minute at once, with the monitor it named; the rest of that minute as one count
    /// (`webhook_refused_flush`, or the next refusal after the minute).
    fn webhook_refused_note(&self, monitor: Option<&str>, why: Option<&str>) {
        let mut b = self.monitors.hooks.burst.lock().unwrap();
        if b.0.is_some_and(|at| at.elapsed() < REFUSED_EVERY) {
            b.1 += 1;
            return;
        }
        let mut data = json!({ "monitor": monitor, "count": 1 + b.1 });
        // a store that could not answer is why, not a wrong signature (IKE-276); the cause is text of ours, never a value
        if let Some(w) = why {
            data["why"] = json!(w);
        }
        let _ = self.log.append(None, "webhook.refused", data);
        *b = (Some(Instant::now()), 0);
    }

    /// The refusals held back in the last minute, as one line once it is over. Called on every tick of the monitors.
    pub(super) fn webhook_refused_flush(&self) {
        let mut b = self.monitors.hooks.burst.lock().unwrap();
        if b.1 > 0 && b.0.is_some_and(|at| at.elapsed() >= REFUSED_EVERY) {
            let _ = self.log.append(None, "webhook.refused", json!({ "monitor": null, "count": b.1 }));
            *b = (Some(Instant::now()), 0);
        }
    }

    pub(super) fn webhook_woke(&self, id: &str) -> bool {
        let hooks = &self.monitors.hooks;
        let mut woken = hooks.woken.lock().unwrap();
        let mut ran = hooks.ran.lock().unwrap();
        if !woken.contains(id) || ran.get(id).is_some_and(|at| at.elapsed() < WAKE_FLOOR) {
            return false;
        }
        woken.remove(id);
        ran.insert(id.to_string(), Instant::now());
        // the timeline says why a run came off its schedule
        let _ = self.log.append(None, "monitor.woken", json!({ "monitor": id }));
        true
    }

    /// A monitor deleted: nothing of it is kept here.
    pub(super) fn webhook_forget(&self, id: &str) {
        let hooks = &self.monitors.hooks;
        hooks.woken.lock().unwrap().remove(id);
        hooks.ran.lock().unwrap().remove(id);
        hooks.seen.lock().unwrap().remove(id);
    }

    /// What the host says of a monitor's webhook, filled in where it shows a monitor.
    pub(super) fn webhook_shown(&self, m: HostMonitor) -> HostMonitor {
        if m.webhook.is_none() {
            return m;
        }
        let hooks = &self.monitors.hooks;
        let (at, refused) = hooks.seen.lock().unwrap().get(&m.id).cloned().unwrap_or_default();
        let (port, error) = match hooks.port.lock().unwrap().clone() {
            Some(Ok(p)) => (Some(p), None),
            Some(Err(e)) => (None, Some(e)),
            None => (None, None),
        };
        // a store that cannot answer leaves `webhook_secret` as it was and says why in `webhook_error`: "not saved" would be a guess
        let (secret, error) = shown_secret(crate::keychain::get(self.store.dir(), &secret_name(&m.id)), m.webhook_secret, error);
        HostMonitor { webhook_secret: secret, webhook_port: port, webhook_error: error, webhook_at: at, webhook_refused: refused, ..m }
    }

    /// Keeps a monitor's webhook secret: the one given, or one made here and given back once. Never logged or sent again.
    pub fn monitor_webhook_secret(&self, a: &MonitorWebhookSecret, client: &str) -> Result<MonitorWebhookSecretOk, ErrorBody> {
        if client != CLIENT_DESKTOP {
            return Err(super::err(ErrorCode::Forbidden, "the host's monitors are managed from the Desktop"));
        }
        if !self.store.monitors().map_err(super::from_store)?.iter().any(|(m, _)| m.id == a.id) {
            return Err(super::err(ErrorCode::NotFound, format!("no monitor {}", a.id)));
        }
        let (value, made) = match &a.value {
            Some(v) if (8..=256).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_graphic()) => (v.clone(), None),
            Some(_) => return Err(super::err(ErrorCode::InvalidArgs, "a webhook secret is 8 to 256 printable characters, no spaces")),
            None => {
                let mut b = [0u8; 24];
                getrandom::fill(&mut b).map_err(|e| super::err(ErrorCode::Internal, format!("no random bytes: {e}")))?;
                let v: String = b.iter().map(|x| format!("{x:02x}")).collect();
                (v.clone(), Some(v))
            }
        };
        // before the save, as the tracker tokens' names (V3-6); counted and held over both, so a drop of the name on its thread is not made
        let mut saves = self.monitors.webhook_saves.lock().unwrap_or_else(|e| e.into_inner());
        *saves = saves.wrapping_add(1);
        self.store.token_name_keep(&secret_name(&a.id)).map_err(super::from_store)?;
        crate::keychain::set_typed(self.store.dir(), &secret_name(&a.id), &value).map_err(super::secret_err)?;
        drop(saves);
        let _ = self.log.append(None, "monitor.webhook_secret", json!({ "monitor": a.id, "made": made.is_some() }));
        Ok(MonitorWebhookSecretOk { made })
    }

    /// Called after a webhook's secret was deleted: its name leaves `token_names` only when the key store says that the secret is gone. On a
    /// thread of its own: whether the key store can be asked has no time limit, and `monitor.save` and `monitor.delete` answer on the
    /// connection's thread. With no thread the name stays.
    pub(super) fn webhook_name_drop(&self, monitor: &str) {
        let (me, name) = (self.me.clone(), secret_name(monitor));
        let _ = std::thread::Builder::new().name("webhook-name".into()).spawn(move || {
            let Some(t) = me.upgrade() else { return };
            let saves = || t.monitors.webhook_saves.lock().unwrap_or_else(|e| e.into_inner());
            let before = *saves();
            t.test_point("name-ask");
            let dir = t.store.dir();
            let gone = secret_gone(crate::keychain::has_store(dir), || crate::keychain::read(dir, &name));
            t.test_point("name-answered");
            // a save that came meanwhile has a secret under this name again
            let now = saves();
            if gone && *now == before {
                let _ = t.store.token_name_drop(&name);
            }
            drop(now);
            t.test_point("name-done");
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn githubs_published_signature_holds_and_a_changed_byte_does_not() {
        let sig = "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17";
        assert!(signed("It's a Secret to Everybody", b"Hello, World!", sig));
        assert!(!signed("It's a Secret to Everybody", b"Hello, World?", sig));
        assert!(!signed("another", b"Hello, World!", sig));
        assert!(!signed("It's a Secret to Everybody", b"Hello, World!", "sha256=zz"));
        assert!(!signed("It's a Secret to Everybody", b"Hello, World!", ""));
        // Linear signs the same way, without the prefix
        assert!(signed("It's a Secret to Everybody", b"Hello, World!", &sig["sha256=".len()..]));
    }

    /// IKE-276 AC15: a store that cannot answer is shown with its cause and is not shown as "no secret".
    #[test]
    fn a_store_that_cannot_answer_is_shown_with_its_cause_and_not_as_no_secret() {
        assert_eq!(shown_secret(Ok(Some("k".into())), false, None), (true, None));
        assert_eq!(shown_secret(Ok(None), true, Some("port".into())), (false, Some("port".into())));
        assert_eq!(shown_secret(Err("locked".into()), true, None), (true, Some("locked".into())), "the flag stays as it was");
        assert_eq!(shown_secret(Err("locked".into()), false, Some("port busy".into())), (false, Some("locked port busy".into())));
    }
}
