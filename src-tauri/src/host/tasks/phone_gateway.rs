//! The phone bot's Approve and Reject buttons (Phase 7, C4; docs/p7-phone-bot-spec.md section 6; Linear IKE-189): Discord's Gateway, a
//! websocket the host opens, carries the clicks (`INTERACTION_CREATE`, intents 0). Messages are still read by the REST poll (`phone.rs`):
//! reading them here would need the privileged MESSAGE_CONTENT intent. When the Gateway fails the bot still answers; only the buttons are off.
//!
//! Discord resets the bot token of an app that identifies more than 1000 times a day, so every reconnect resumes first, a fresh Identify
//! waits longer each time, and none is sent when Discord's own count (`session_start_limit.remaining`) runs low. Nothing here may panic.
use super::phone::Discord;
use super::Tasks;
use crate::lang::tr;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};
use tungstenite::protocol::WebSocketConfig;
use tungstenite::{Message, WebSocket};

/// What `?v=10&encoding=json` asks of Discord.
const QUERY: &str = "/?v=10&encoding=json";
/// Below this many Identifies left today, none is sent: the buttons are off until Discord's count resets.
const IDENTIFY_FLOOR: u64 = 100;
/// How long a read waits before the heartbeat is looked at.
#[cfg(not(test))]
const TICK: Duration = Duration::from_millis(500);
#[cfg(test)]
const TICK: Duration = Duration::from_millis(40);
/// The first wait before a fresh Identify, doubled each time up to `IDENTIFY_MAX`.
#[cfg(not(test))]
const IDENTIFY_WAIT: Duration = Duration::from_secs(5);
#[cfg(test)]
const IDENTIFY_WAIT: Duration = Duration::from_millis(50);
const IDENTIFY_MAX: Duration = Duration::from_secs(600);
/// The wait after a connection that failed, doubled up to a minute.
#[cfg(not(test))]
const RETRY: Duration = Duration::from_secs(1);
#[cfg(test)]
const RETRY: Duration = Duration::from_millis(30);
/// A connection that lived this long was a good one: the waits start over.
const LIVED: Duration = Duration::from_secs(60);
/// What one Gateway message may be: Discord's are small, an interaction is a few KiB.
const FRAME_MAX: usize = 1024 * 1024;

/// The socket under the websocket: TLS to Discord, plain to a test's fake.
enum Net {
    Tls(Box<rustls::StreamOwned<rustls::ClientConnection, TcpStream>>),
    #[cfg_attr(not(test), allow(dead_code))]
    Plain(TcpStream),
}

impl Net {
    fn tcp(&self) -> &TcpStream {
        match self {
            Net::Tls(s) => s.get_ref(),
            Net::Plain(s) => s,
        }
    }
}

impl Read for Net {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        match self {
            Net::Tls(s) => s.read(buf),
            Net::Plain(s) => s.read(buf),
        }
    }
}

impl Write for Net {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        match self {
            Net::Tls(s) => s.write(buf),
            Net::Plain(s) => s.write(buf),
        }
    }
    fn flush(&mut self) -> std::io::Result<()> {
        match self {
            Net::Tls(s) => s.flush(),
            Net::Plain(s) => s.flush(),
        }
    }
}

/// The host of a Gateway URL Discord gave, when it is one of Discord's: `wss://` to `discord.gg` or a host under it. A test's fake is
/// `ws://127.0.0.1:<port>`.
fn gateway_host(url: &str) -> Option<(bool, String, u16)> {
    if let Some(rest) = url.strip_prefix("wss://") {
        let host = rest.trim_end_matches('/');
        let ok = !host.is_empty() && host.len() <= 100 && host.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.') && (host == "discord.gg" || host.ends_with(".discord.gg"));
        return ok.then(|| (true, host.to_string(), 443));
    }
    #[cfg(test)]
    if let Some(port) = url.strip_prefix("ws://127.0.0.1:") {
        return port.trim_end_matches('/').parse().ok().map(|p| (false, "127.0.0.1".to_string(), p));
    }
    None
}

/// A websocket to `url`, its reads waiting at most `TICK`.
fn connect(url: &str) -> Result<WebSocket<Net>, String> {
    let (tls, host, port) = gateway_host(url).ok_or("not a Gateway URL of Discord's")?;
    let mut tcp = Err("no address".to_string());
    for addr in (host.as_str(), port).to_socket_addrs().map_err(|e| e.to_string())? {
        tcp = TcpStream::connect_timeout(&addr, Duration::from_secs(10)).map_err(|e| e.to_string());
        if tcp.is_ok() {
            break;
        }
    }
    let tcp = tcp?;
    // the handshake waits whole; the frames after it are read a tick at a time
    tcp.set_read_timeout(Some(Duration::from_secs(10))).map_err(|e| e.to_string())?;
    tcp.set_write_timeout(Some(Duration::from_secs(10))).map_err(|e| e.to_string())?;
    let net = if tls {
        #[allow(deprecated)]
        let provider = rustls::crypto::ring::default_provider();
        let roots = rustls::RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
        let config = rustls::ClientConfig::builder_with_provider(Arc::new(provider))
            .with_safe_default_protocol_versions()
            .map_err(|e| e.to_string())?
            .with_root_certificates(roots)
            .with_no_client_auth();
        let name = rustls::pki_types::ServerName::try_from(host.clone()).map_err(|e| e.to_string())?;
        let conn = rustls::ClientConnection::new(Arc::new(config), name).map_err(|e| e.to_string())?;
        Net::Tls(Box::new(rustls::StreamOwned::new(conn, tcp)))
    } else {
        Net::Plain(tcp)
    };
    let request = if tls { format!("wss://{host}{QUERY}") } else { format!("ws://{host}:{port}{QUERY}") };
    let config = WebSocketConfig::default().max_message_size(Some(FRAME_MAX)).max_frame_size(Some(FRAME_MAX));
    let (ws, _) = tungstenite::client::client_with_config(request, net, Some(config)).map_err(|e| e.to_string())?;
    ws.get_ref().tcp().set_read_timeout(Some(TICK)).map_err(|e| e.to_string())?;
    Ok(ws)
}

/// What a connection ended with.
enum End {
    /// Open a new connection and resume the session (a lost connection, op 7, a heartbeat Discord did not answer).
    Resume,
    /// The session is over: the next connection identifies.
    Fresh,
    /// The buttons are off, and why.
    Fatal(String),
    Stopped,
}

/// The session a connection may resume.
struct Session {
    id: String,
    url: String,
    seq: Option<u64>,
}

/// A click the host accepted: Discord was answered, so it is decided.
pub(super) struct Click {
    pub(super) approve: bool,
    pub(super) code: String,
}

fn random_unit() -> f64 {
    let mut b = [0u8; 2];
    let _ = getrandom::fill(&mut b);
    f64::from(u16::from_le_bytes(b)) / 65536.0
}

fn pause(stop: &AtomicBool, wait: Duration) {
    let end = Instant::now() + wait;
    while !stop.load(Ordering::Relaxed) && Instant::now() < end {
        std::thread::sleep(Duration::from_millis(10).min(end.saturating_duration_since(Instant::now())));
    }
}

/// The thread of the Gateway: it lives as long as the bot listens (`stop`), and hands each accepted click to `clicked`.
pub(super) fn gateway_thread(me: Weak<Tasks>, d: Discord, stop: Arc<AtomicBool>, clicked: impl Fn(Click) + Send + 'static) {
    // the answer to a click must reach Discord within 3 seconds
    let quick = d.with_wait(Duration::from_secs(3));
    let mut session: Option<Session> = None;
    let mut identify_wait = IDENTIFY_WAIT;
    let mut last_identify: Option<Instant> = None;
    let mut retry = RETRY;
    let mut failed_resumes = 0;
    if let Some(t) = me.upgrade() {
        *t.phone.buttons_off.lock().unwrap() = None;
    }
    while !stop.load(Ordering::Relaxed) {
        let resuming = session.is_some();
        let url = match &session {
            Some(s) => s.url.clone(),
            None => {
                // Discord's own count of the Identifies left today: right across restarts of the host
                let v = match d.call("GET", "/gateway/bot", None) {
                    Ok(v) => v,
                    Err(_) => {
                        pause(&stop, retry);
                        retry = (retry * 2).min(Duration::from_secs(60));
                        continue;
                    }
                };
                if v["session_start_limit"]["remaining"].as_u64().unwrap_or(0) < IDENTIFY_FLOOR {
                    return fatal(&me, tr("Discord sắp hết lượt kết nối trong ngày của bot.", "The bot has nearly used up its Discord connections for today."));
                }
                if let Some(at) = last_identify {
                    pause(&stop, identify_wait.saturating_sub(at.elapsed()));
                    identify_wait = (identify_wait * 2).min(IDENTIFY_MAX);
                }
                match v["url"].as_str() {
                    Some(u) if gateway_host(u).is_some() => u.to_string(),
                    _ => return fatal(&me, "Discord gave no Gateway URL of its own".into()),
                }
            }
        };
        if stop.load(Ordering::Relaxed) {
            break;
        }
        let opened = Instant::now();
        let end = match connect(&url) {
            Ok(mut ws) => {
                if !resuming {
                    last_identify = Some(Instant::now());
                }
                let end = run(&mut ws, &me, &d, &quick, &stop, &mut session, &clicked);
                let _ = ws.get_ref().tcp().shutdown(std::net::Shutdown::Both);
                buttons(&me, false);
                end
            }
            Err(_) => End::Resume,
        };
        if opened.elapsed() >= LIVED {
            identify_wait = IDENTIFY_WAIT;
            retry = RETRY;
        }
        match end {
            End::Stopped => break,
            End::Fatal(why) => return fatal(&me, why),
            End::Fresh => session = None,
            End::Resume => {
                // a resume host that does not answer: after a few tries the session is given up and the next connection identifies
                failed_resumes = if resuming && opened.elapsed() < LIVED { failed_resumes + 1 } else { 0 };
                if failed_resumes >= 3 {
                    session = None;
                    failed_resumes = 0;
                }
                pause(&stop, retry);
                retry = (retry * 2).min(Duration::from_secs(60));
            }
        }
    }
}

/// The buttons are off: Settings says why, until the bot starts again. The bot goes on answering.
fn fatal(me: &Weak<Tasks>, why: String) {
    if let Some(t) = me.upgrade() {
        t.phone.buttons.store(false, Ordering::Relaxed);
        *t.phone.buttons_off.lock().unwrap() = Some(tr(format!("Nút Duyệt trên Discord đã tắt: {why}"), format!("The Approve buttons on Discord are off: {why}")));
    }
}

/// A card has buttons only while a connection is ready to hear them: a click nothing hears shows the user a failure.
fn buttons(me: &Weak<Tasks>, on: bool) {
    if let Some(t) = me.upgrade() {
        t.phone.buttons.store(on, Ordering::Relaxed);
    }
}

fn send(ws: &mut WebSocket<Net>, v: Value) -> bool {
    ws.send(Message::text(v.to_string())).is_ok()
}

/// One connection: Hello, then Identify or Resume, then heartbeats and what Discord sends, until it ends.
fn run(ws: &mut WebSocket<Net>, me: &Weak<Tasks>, d: &Discord, quick: &Discord, stop: &AtomicBool, session: &mut Option<Session>, clicked: &impl Fn(Click)) -> End {
    let hello_by = Instant::now() + Duration::from_secs(20);
    let mut beat: Option<(Duration, Instant)> = None;
    let mut acked = true;
    loop {
        if stop.load(Ordering::Relaxed) {
            let _ = ws.close(None);
            let _ = ws.flush();
            return End::Stopped;
        }
        match &mut beat {
            None if Instant::now() > hello_by => return End::Resume,
            Some((every, next)) if Instant::now() >= *next => {
                // the last heartbeat was not answered: the connection is dead though it looks open
                if !acked {
                    return End::Resume;
                }
                *next += *every;
                acked = false;
                if !send(ws, json!({ "op": 1, "d": session.as_ref().and_then(|s| s.seq) })) {
                    return End::Resume;
                }
            }
            _ => {}
        }
        let text = match ws.read() {
            Ok(Message::Text(t)) => t.to_string(),
            Ok(Message::Close(frame)) => {
                let code = frame.map(|f| u16::from(f.code)).unwrap_or(1000);
                return match code {
                    4004 => End::Fatal(tr("Discord không nhận token bot (4004).", "Discord does not accept the bot token (4004).")),
                    4010..=4014 => End::Fatal(format!("Discord closed the Gateway ({code})")),
                    // a sequence or a session Discord no longer knows: start over
                    4007 | 4009 => {
                        *session = None;
                        End::Fresh
                    }
                    _ => End::Resume,
                };
            }
            Ok(_) => continue,
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => continue,
            Err(_) => return End::Resume,
        };
        let Ok(v) = serde_json::from_str::<Value>(&text) else { continue };
        match v["op"].as_u64() {
            Some(10) => {
                let every = Duration::from_millis(v["d"]["heartbeat_interval"].as_u64().unwrap_or(41_250).clamp(1, 600_000));
                beat = Some((every, Instant::now() + every.mul_f64(random_unit())));
                let hello = match session.as_ref() {
                    Some(s) => json!({ "op": 6, "d": { "token": d.token(), "session_id": s.id, "seq": s.seq } }),
                    // a generic name: no name of the user's or of a private project goes to Discord
                    None => json!({ "op": 2, "d": { "token": d.token(), "intents": 0, "properties": { "os": std::env::consts::OS, "browser": "bot", "device": "bot" } } }),
                };
                if !send(ws, hello) {
                    return End::Resume;
                }
            }
            Some(11) => acked = true,
            // Discord asks for a heartbeat now
            Some(1) => {
                if !send(ws, json!({ "op": 1, "d": session.as_ref().and_then(|s| s.seq) })) {
                    return End::Resume;
                }
            }
            Some(7) => return End::Resume,
            Some(9) => {
                if v["d"].as_bool() != Some(true) {
                    *session = None;
                }
                return End::Fresh;
            }
            Some(0) => {
                if let (Some(s), Some(seq)) = (session.as_mut(), v["s"].as_u64()) {
                    s.seq = Some(seq);
                }
                match v["t"].as_str() {
                    Some("READY") => {
                        let url = v["d"]["resume_gateway_url"].as_str().filter(|u| gateway_host(u).is_some());
                        match (v["d"]["session_id"].as_str(), url) {
                            (Some(id), Some(url)) if id.len() <= 200 => *session = Some(Session { id: id.to_string(), url: url.to_string(), seq: v["s"].as_u64() }),
                            _ => *session = None,
                        }
                        buttons(me, true);
                    }
                    Some("RESUMED") => buttons(me, true),
                    Some("INTERACTION_CREATE") => {
                        if let Some(c) = click(me, quick, &v["d"]) {
                            clicked(c);
                        }
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }
}

/// A click on a card's button, when it is the paired user's in the paired DM and Discord took the answer. The answer takes the buttons off
/// the card; a click Discord did not take (it showed it failed) is dropped, so a click resumed late is never decided.
fn click(me: &Weak<Tasks>, quick: &Discord, i: &Value) -> Option<Click> {
    let t = me.upgrade()?;
    let row = t.store.phone_get().ok().flatten().filter(|r| r.enabled)?;
    drop(t);
    let custom = i["data"]["custom_id"].as_str()?;
    let (approve, code) = match custom.strip_prefix("ikt:")?.split_once(':')? {
        ("a", c) => (true, c),
        ("r", c) => (false, c),
        _ => return None,
    };
    let ok = |s: &str, n: usize| !s.is_empty() && s.len() <= n;
    // the token is Discord's, its letters not documented: it goes in the path escaped, whatever they are
    if i["type"].as_u64() != Some(3) || i["user"]["id"].as_str() != Some(row.user_id.as_str()) || i["channel_id"].as_str() != Some(row.channel_id.as_str()) {
        return None;
    }
    let (id, token) = (i["id"].as_str()?, i["token"].as_str()?);
    if !(ok(code, 12) && code.bytes().all(|b| b.is_ascii_digit()) && ok(id, 20) && id.bytes().all(|b| b.is_ascii_digit()) && ok(token, 1000)) {
        return None;
    }
    let token: String = token.bytes().map(|b| if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') { (b as char).to_string() } else { format!("%{b:02X}") }).collect();
    quick.call("POST", &format!("/interactions/{id}/{token}/callback"), Some(json!({ "type": 7, "data": { "components": [] } }))).ok()?;
    Some(Click { approve, code: code.to_string() })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// By hand, with the network: TLS (the roots, SNI) and the handshake reach Discord. Hello comes before any token is sent.
    #[test]
    #[ignore]
    fn the_real_gateway_says_hello() {
        let mut ws = connect("wss://gateway.discord.gg").unwrap();
        let end = Instant::now() + Duration::from_secs(60);
        loop {
            match ws.read() {
                Ok(Message::Text(t)) => {
                    let v: Value = serde_json::from_str(&t).unwrap();
                    assert_eq!(v["op"], 10, "{v}");
                    assert!(v["d"]["heartbeat_interval"].as_u64().is_some());
                    return;
                }
                Err(tungstenite::Error::Io(e)) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => assert!(Instant::now() < end),
                other => panic!("{other:?}"),
            }
        }
    }

    #[test]
    fn only_discords_gateway_hosts_are_taken() {
        assert_eq!(gateway_host("wss://gateway.discord.gg"), Some((true, "gateway.discord.gg".into(), 443)));
        assert_eq!(gateway_host("wss://gateway-us-east1-b.discord.gg/"), Some((true, "gateway-us-east1-b.discord.gg".into(), 443)));
        for bad in ["ws://gateway.discord.gg", "wss://evil.example", "wss://discord.gg.evil.example", "wss://gateway.discord.gg:8443", "wss://a@gateway.discord.gg", "https://gateway.discord.gg", "wss://x.discord.gg/path"] {
            assert_eq!(gateway_host(bad), None, "{bad}");
        }
    }
}
