//! The proxy of a check (V4-2, IKE-412; `docs/v4-quality-gates-spec.md` 10.2, Network): the one way out of a fenced check. It takes
//! `CONNECT` to port 443 of a domain a run may reach and nothing else, looks the name up once, and dials the very address it judged. It
//! lives as long as its value: dropped, it takes no more and cuts what it holds. The Linux proxy carrier (`command_fence`,
//! `socat`) is not used on Linux yet, so a check there has no network path.

#[cfg(any(unix, test))]
use std::net::{IpAddr, Ipv4Addr};
use std::path::PathBuf;

/// How the check reaches its proxy.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(not(unix), allow(dead_code))] // only a unix check reaches a proxy
pub enum Way {
    /// macOS: this port of `127.0.0.1`.
    Port(u16),
    /// Linux: this unix socket in the check's temporary folder, carried to a port inside the fence by `socat`; not used on Linux yet.
    Socket(PathBuf),
}

/// Whether an address is one of the internet: not this machine, a private or shared network, link-local, multicast, unspecified or
/// reserved. The rule for what the proxy dials.
#[cfg(any(unix, test))]
pub(crate) fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => {
            let [x, y, ..] = a.octets();
            let private = a.is_private() || a.is_loopback() || a.is_link_local() || (x == 100 && y & 0xc0 == 64);
            // `0.0.0.0/8` is this network; from 224 on: multicast, reserved and broadcast
            !(private || x == 0 || x >= 224)
        }
        IpAddr::V6(a) => {
            let s = a.segments();
            // mapped (`::ffff:a.b.c.d`) and NAT64 (`64:ff9b::/96`) carry an IPv4 address and are judged by it
            if matches!(s, [0, 0, 0, 0, 0, 0xffff, ..] | [0x64, 0xff9b, 0, 0, 0, 0, ..]) {
                let [a, b] = s[6].to_be_bytes();
                let [c, d] = s[7].to_be_bytes();
                return public(Ipv4Addr::new(a, b, c, d).into());
            }
            // of the rest only global unicast, without 6to4 and Teredo, which carry an IPv4 address of the sender's choosing
            s[0] & 0xe000 == 0x2000 && s[0] != 0x2002 && !(s[0] == 0x2001 && s[1] == 0)
        }
    }
}

#[cfg(unix)]
pub use server::{env, Proxy};

#[cfg(unix)]
mod server {
    use super::{public, Way};
    use crate::host::command_fence::refuse;
    use std::collections::HashMap;
    use std::io::{self, ErrorKind, Read, Write};
    use std::net::{IpAddr, Ipv6Addr, Shutdown, SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
    use std::os::fd::{AsRawFd, OwnedFd, RawFd};
    use std::os::unix::net::{UnixListener, UnixStream};
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{Arc, Mutex, MutexGuard};
    use std::thread::JoinHandle;
    use std::time::{Duration, Instant};

    /// A stream socket of either family: reading, writing, shutting down and time limits are the same calls on both.
    pub(super) type Stream = UnixStream;

    #[derive(Debug, Clone, Copy)]
    pub(super) struct Limits {
        /// The longest request, and the time to send it.
        pub head: usize,
        pub head_time: Duration,
        pub connect: Duration,
        pub connections: usize,
        /// How long a tunnel stays without data, either way.
        pub idle: Duration,
        /// What all tunnels of the check carry, both ways together.
        pub bytes: u64,
    }

    pub(super) const LIMITS: Limits =
        Limits { head: 8 << 10, head_time: Duration::from_secs(10), connect: Duration::from_secs(10), connections: 64, idle: Duration::from_secs(300), bytes: 2 << 30 };

    type Resolve = dyn Fn(&str) -> io::Result<Vec<IpAddr>> + Send + Sync;
    type Dial = dyn Fn(SocketAddr, Duration) -> io::Result<TcpStream> + Send + Sync;

    /// Looks a name up, and dials an address: what a test stands in for. The address rule is not one of them.
    pub(super) struct Out {
        pub resolve: Box<Resolve>,
        pub dial: Box<Dial>,
    }

    impl Out {
        fn real() -> Out {
            Out {
                resolve: Box::new(|host| (host, 443).to_socket_addrs().map(|all| all.map(|a| a.ip()).collect())),
                dial: Box::new(|at, within| TcpStream::connect_timeout(&at, within)),
            }
        }
    }

    #[derive(Default)]
    struct Live {
        closed: bool,
        next: u64,
        /// The sockets of each connection, to cut them.
        held: HashMap<u64, Vec<Stream>>,
    }

    struct Shared {
        domains: Vec<String>,
        out: Out,
        limits: Limits,
        moved: AtomicU64,
        live: Mutex<Live>,
    }

    impl Shared {
        fn live(&self) -> MutexGuard<'_, Live> {
            self.live.lock().unwrap_or_else(|e| e.into_inner())
        }

        /// A place for one more connection, unless the proxy is closed or full.
        fn take(&self, client: &Stream) -> Option<u64> {
            let mut live = self.live();
            if live.closed || live.held.len() >= self.limits.connections {
                return None;
            }
            let copy = client.try_clone().ok()?;
            live.next += 1;
            let id = live.next;
            live.held.insert(id, vec![copy]);
            Some(id)
        }

        /// The other side of connection `id`, to be cut with it; `false` when the proxy has closed meanwhile.
        fn hold(&self, id: u64, socket: &Stream) -> bool {
            let mut live = self.live();
            let Ok(copy) = socket.try_clone() else { return false };
            if live.closed {
                return false;
            }
            live.held.get_mut(&id).map(|all| all.push(copy)).is_some()
        }

        /// Counts `n` bytes more; `false` when the check's budget does not hold them.
        fn carry(&self, n: usize) -> bool {
            self.moved.fetch_add(n as u64, Ordering::SeqCst).saturating_add(n as u64) <= self.limits.bytes
        }
    }

    /// The variables that send a program to the proxy on `port`; a server on this machine is reached directly.
    pub fn env(port: u16) -> Vec<(&'static str, String)> {
        let proxy = format!("http://127.0.0.1:{port}");
        let mut all: Vec<_> = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"].map(|name| (name, proxy.clone())).into();
        all.extend(["NO_PROXY", "no_proxy"].map(|name| (name, "localhost,127.0.0.1,::1".to_owned())));
        all
    }

    enum Door {
        Tcp(TcpListener),
        Unix(UnixListener),
    }

    impl Door {
        fn fd(&self) -> RawFd {
            match self {
                Door::Tcp(l) => l.as_raw_fd(),
                Door::Unix(l) => l.as_raw_fd(),
            }
        }

        fn accept(&self) -> io::Result<Stream> {
            let stream = match self {
                Door::Tcp(l) => Stream::from(OwnedFd::from(l.accept()?.0)),
                Door::Unix(l) => l.accept()?.0,
            };
            // macOS hands the listener's non-blocking mode on
            stream.set_nonblocking(false)?;
            Ok(stream)
        }
    }

    pub(super) fn other_loopback(port: u16) -> io::Result<TcpListener> {
        TcpListener::bind((Ipv6Addr::LOCALHOST, port))
    }

    /// A port of `127.0.0.1` that none of `typed` is. The same port of `::1` is held beside it (`other`): the fence names a port of this
    /// machine, which is both. Without it only where the machine has no `::1`; any other failure means no proxy.
    pub(super) fn on_a_port(typed: &[u16], other: impl Fn(u16) -> io::Result<TcpListener>) -> io::Result<(TcpListener, Option<TcpListener>, u16)> {
        // kept while the next is asked for, so the same is not handed out again
        let mut passed_over = vec![];
        for _ in 0..16 {
            let listener = TcpListener::bind("127.0.0.1:0")?;
            let port = listener.local_addr()?.port();
            match other(port) {
                Err(e) if e.kind() == ErrorKind::AddrInUse => {}
                // "address not available" and "family not supported": the machine has no `::1`
                Err(e) if e.kind() != ErrorKind::AddrNotAvailable && e.raw_os_error() != Some(libc::EAFNOSUPPORT) => return Err(e),
                six if !typed.contains(&port) => return Ok((listener, six.ok(), port)),
                _ => {}
            }
            passed_over.push(listener);
        }
        Err(io::Error::new(ErrorKind::AddrInUse, "no free port"))
    }

    pub struct Proxy {
        shared: Arc<Shared>,
        door: Option<JoinHandle<()>>,
        way: Way,
        _other_loopback: Option<TcpListener>,
    }

    impl Proxy {
        /// The proxy of one check: for the `domains` a run may reach, its socket in the check's temporary folder `tmp` (Linux), its port none
        /// of `typed` (macOS). The socket lies in the check's temporary folder.
        pub fn start(domains: &[String], tmp: &Path, typed: &[u16]) -> Result<Proxy, String> {
            let socket = cfg!(target_os = "linux").then(|| tmp.join("proxy.sock"));
            Proxy::with(domains, socket, typed, LIMITS, Out::real())
        }

        pub(super) fn with(domains: &[String], socket: Option<PathBuf>, typed: &[u16], limits: Limits, out: Out) -> Result<Proxy, String> {
            let failed = |e: io::Error| refuse(&format!("the check's proxy does not start: {e}"));
            let (door, other, way) = match socket {
                Some(path) => {
                    // `sun_path` of Linux, its closing zero included
                    if path.as_os_str().len() >= 108 {
                        return Err(refuse(&format!("the path of the proxy's socket is too long: {}", path.display())));
                    }
                    let listener = UnixListener::bind(&path).map_err(failed)?;
                    listener.set_nonblocking(true).map_err(failed)?;
                    (Door::Unix(listener), None, Way::Socket(path))
                }
                None => {
                    let (listener, other, port) = on_a_port(typed, other_loopback).map_err(failed)?;
                    listener.set_nonblocking(true).map_err(failed)?;
                    (Door::Tcp(listener), other, Way::Port(port))
                }
            };
            let domains = domains.iter().map(|d| d.to_ascii_lowercase()).collect();
            let shared = Arc::new(Shared { domains, out, limits, moved: AtomicU64::new(0), live: Mutex::default() });
            let serving = shared.clone();
            let door = std::thread::Builder::new().name("check-proxy".into()).spawn(move || answer(&serving, &door)).map_err(failed)?;
            Ok(Proxy { shared, door: Some(door), way, _other_loopback: other })
        }

        pub fn way(&self) -> &Way {
            &self.way
        }
    }

    impl Drop for Proxy {
        fn drop(&mut self) {
            {
                let mut live = self.shared.live();
                live.closed = true;
                for socket in live.held.values().flatten() {
                    let _ = socket.shutdown(Shutdown::Both);
                }
            }
            if let Some(door) = self.door.take() {
                let _ = door.join();
            }
            if let Way::Socket(path) = &self.way {
                let _ = std::fs::remove_file(path);
            }
        }
    }

    fn answer(shared: &Arc<Shared>, door: &Door) {
        while !shared.live().closed {
            let mut waiting = libc::pollfd { fd: door.fd(), events: libc::POLLIN, revents: 0 };
            // SAFETY: one `pollfd` of ours, for a descriptor `door` holds open
            if unsafe { libc::poll(&mut waiting, 1, 100) } < 1 {
                continue;
            }
            let Ok(client) = door.accept() else {
                std::thread::sleep(Duration::from_millis(100));
                continue;
            };
            // one too many is closed at once
            let Some(id) = shared.take(&client) else { continue };
            let serving = shared.clone();
            let spawned = std::thread::Builder::new().name("check-tunnel".into()).spawn(move || {
                serve(&serving, id, &client);
                serving.live().held.remove(&id);
            });
            if spawned.is_err() {
                shared.live().held.remove(&id);
            }
        }
    }

    /// The request up to its blank line, and what came with it past that. Nothing when it is too long or too slow.
    fn request(mut client: &Stream, limits: &Limits) -> Option<(Vec<u8>, Vec<u8>)> {
        let until = Instant::now() + limits.head_time;
        let (mut all, mut len) = (vec![0; limits.head], 0);
        loop {
            let left = until.checked_duration_since(Instant::now()).filter(|d| !d.is_zero())?;
            client.set_read_timeout(Some(left)).ok()?;
            let room = all.get_mut(len..).filter(|room| !room.is_empty())?;
            match client.read(room) {
                Ok(0) => return None,
                Ok(n) => len += n,
                Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                Err(_) => return None,
            }
            if let Some(end) = all[..len].windows(4).position(|w| w == b"\r\n\r\n") {
                return Some((all[..end].to_vec(), all[end + 4..len].to_vec()));
            }
        }
    }

    /// The name in `CONNECT name:443 HTTP/1.x`; nothing for any other request, another port, or an address written as numbers.
    fn target(head: &[u8]) -> Option<String> {
        let line = std::str::from_utf8(head).ok()?.split("\r\n").next()?;
        let mut words = line.split(' ');
        let (method, at, version) = (words.next()?, words.next()?, words.next()?);
        if method != "CONNECT" || !version.starts_with("HTTP/1.") || words.next().is_some() {
            return None;
        }
        let (host, port) = at.rsplit_once(':')?;
        if port != "443" {
            return None;
        }
        let host = host.strip_suffix('.').unwrap_or(host).to_ascii_lowercase();
        let name = host.len() <= 253 && host.split('.').all(|l| !l.is_empty() && l.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')));
        // the last label of a name is no number: one that is, is an address in one of the ways a system reads them
        let number = host.rsplit('.').next().is_some_and(|l| l.starts_with(|c: char| c.is_ascii_digit()));
        (name && !number).then_some(host)
    }

    /// As the engine of a run's sandbox reads the list (`matchesDomainPattern` of sandbox-runtime 0.0.83, which CI pins): `*.x` is every
    /// name under `x`, not `x` itself.
    fn listed(domains: &[String], host: &str) -> bool {
        domains.iter().any(|d| match d.strip_prefix("*.") {
            Some(base) => host.strip_suffix(base).is_some_and(|under| under.ends_with('.')),
            None => d == host,
        })
    }

    /// The connection a request asks for, or the status that says why there is none.
    fn open(shared: &Shared, head: &[u8]) -> Result<TcpStream, &'static str> {
        let host = target(head).ok_or("403 Only CONNECT to port 443 of a domain")?;
        // before any lookup: a name off the list is not asked for anywhere
        if !listed(&shared.domains, &host) {
            return Err("403 Domain not allowed for a check");
        }
        if shared.moved.load(Ordering::SeqCst) >= shared.limits.bytes {
            return Err("403 The check's traffic limit is used up");
        }
        let until = Instant::now() + shared.limits.connect;
        let mut addresses = (shared.out.resolve)(&host).map_err(|_| "502 Name not found")?;
        addresses.retain(|ip| public(*ip));
        let status = if addresses.is_empty() { "403 Address not allowed for a check" } else { "502 Could not connect" };
        for (tried, ip) in addresses.iter().enumerate() {
            let left = until.saturating_duration_since(Instant::now());
            // closed while the name was looked up: nothing more goes out
            if left.is_zero() || shared.live().closed {
                break;
            }
            // the time left is shared among the addresses left: one that answers nothing does not use it all
            let share = left / (addresses.len() - tried) as u32;
            if let Ok(to) = (shared.out.dial)(SocketAddr::new(*ip, 443), share) {
                return Ok(to);
            }
        }
        Err(status)
    }

    fn serve(shared: &Shared, id: u64, mut client: &Stream) {
        let Some((head, early)) = request(client, &shared.limits) else { return };
        if client.set_write_timeout(Some(shared.limits.idle)).is_err() {
            return;
        }
        let mut server = match open(shared, &head) {
            Ok(to) => Stream::from(OwnedFd::from(to)),
            Err(status) => {
                let _ = write!(client, "HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                return;
            }
        };
        let tick = Some(shared.limits.idle.min(Duration::from_secs(1)));
        let ready = shared.hold(id, &server)
            && client.set_read_timeout(tick).is_ok()
            && server.set_read_timeout(tick).is_ok()
            && server.set_write_timeout(Some(shared.limits.idle)).is_ok()
            && client.write_all(b"HTTP/1.1 200 Connection established\r\n\r\n").is_ok()
            && (early.is_empty() || (shared.carry(early.len()) && server.write_all(&early).is_ok()));
        if !ready {
            return;
        }
        // one clock for both ways: data either way keeps the tunnel
        let last = Mutex::new(Instant::now());
        std::thread::scope(|scope| {
            let back = std::thread::Builder::new().name("check-tunnel".into()).spawn_scoped(scope, || pipe(shared, &last, &server, client));
            if back.is_ok() {
                pipe(shared, &last, client, &server);
            }
        });
    }

    fn pipe(shared: &Shared, last: &Mutex<Instant>, mut from: &Stream, mut to: &Stream) {
        let clock = || last.lock().unwrap_or_else(|e| e.into_inner());
        let mut chunk = [0u8; 16 << 10];
        loop {
            match from.read(&mut chunk) {
                Ok(0) => {
                    let _ = to.shutdown(Shutdown::Write);
                    return;
                }
                Ok(n) => {
                    if !shared.carry(n) || to.write_all(&chunk[..n]).is_err() {
                        break;
                    }
                    *clock() = Instant::now();
                }
                Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                    if shared.live().closed || clock().elapsed() >= shared.limits.idle {
                        break;
                    }
                }
                Err(e) if e.kind() == ErrorKind::Interrupted => {}
                Err(_) => break,
            }
        }
        let _ = from.shutdown(Shutdown::Both);
        let _ = to.shutdown(Shutdown::Both);
    }
}

#[cfg(test)]
#[path = "command_proxy_tests.rs"]
mod tests;

/// The carrier with the real `bwrap` and `socat`: here, where a test can give the proxy a stand-in for the lookup and the dial.
#[cfg(all(test, unix))]
#[path = "command_carrier_tests.rs"]
mod carrier_tests;
