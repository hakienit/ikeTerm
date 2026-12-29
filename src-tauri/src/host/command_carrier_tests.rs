//! The carrier of a fenced check on Linux, with the real `bwrap` and `socat` and the filter every fenced check runs with. The listeners are
//! the tests' own and the proxy's lookup and dial are stand-ins: no internet. All are `#[ignore]`; on another system they say "skipped".

use super::server::{Out, Proxy, LIMITS};
use super::Way;
use crate::host::command_fence::{self, bwrap_starts, Fence};
use crate::host::runtime::claude::sandbox::RunFolders;
use crate::host_proto::{SandboxSet, SandboxState};
use std::ffi::OsString;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::os::unix::net::UnixListener;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// A name of the list, and one that is not on it.
const LISTED: &str = "listed.example";

struct Temp(PathBuf);

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// The folders of one check: its own, its temporary one, and a data folder and a home that hold nothing.
struct Folders {
    _all: Temp,
    work: PathBuf,
    tmp: PathBuf,
    data: PathBuf,
    home: PathBuf,
}

fn folders(name: &str, work: &str, tmp: &str) -> Folders {
    let all = std::env::temp_dir().join(format!("iketerm-carrier-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&all);
    fs::create_dir_all(&all).unwrap();
    let all = fs::canonicalize(all).unwrap();
    let [work, tmp, data, home] = [work, tmp, "data", "home"].map(|n| {
        fs::create_dir_all(all.join(n)).unwrap();
        all.join(n)
    });
    Folders { _all: Temp(all), work, tmp, data, home }
}

/// The fence of the check as `fence()` makes it, with the way to `proxy` opened in it; and the port inside.
fn fence(f: &Folders, proxy: &Proxy, typed: &[u16]) -> (Fence, u16) {
    let state = SandboxState {
        set: SandboxSet { off: false, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None },
        defaults: vec![],
        missing: None,
        dropped: vec![],
        read_dropped: vec![],
        read_builtin: vec![],
        widened_by: vec![],
    };
    let run = RunFolders { folder: f.work.clone(), git_common: None, account: None, home: Some(f.home.clone()), path: vec![], host_env: vec![], go_cache: None };
    let mut fence = command_fence::fence(&f.data, &run, &state, &f.tmp, typed).unwrap();
    assert!(fence.carrier.is_some(), "NOT MEASURED: no `socat` that the fence shows");
    let port = fence.reach_proxy(proxy.way(), typed).unwrap();
    (fence, port)
}

/// Starts `argv` in the fence, and says whether the start mark came.
fn start(f: &Folders, fence: &Fence, argv: &[&str]) -> (Child, bool) {
    let mut cmd = fence.command(&argv.iter().map(OsString::from).collect::<Vec<_>>());
    cmd.current_dir(&f.work).stdin(Stdio::null()).stdout(Stdio::piped());
    let (child, mark) = command_fence::spawn(&mut cmd, fence.filter.as_deref()).unwrap();
    (child, command_fence::started(mark))
}

fn wrote(child: Child) -> String {
    String::from_utf8_lossy(&child.wait_with_output().unwrap().stdout).into_owned()
}

/// Runs `argv` in the fence: whether the start mark came, and what it wrote.
fn inside(f: &Folders, fence: &Fence, argv: &[&str]) -> (bool, String) {
    let (child, marked) = start(f, fence, argv);
    (marked, wrote(child))
}

/// A proxy for `LISTED` whose lookup gives an address of the internet and whose dial goes to `server`, a listener of the test; and the names
/// it looked up.
fn proxy(f: &Folders, server: std::net::SocketAddr) -> (Proxy, Arc<Mutex<Vec<String>>>) {
    let looked = Arc::new(Mutex::new(Vec::new()));
    let names = looked.clone();
    let out = Out {
        resolve: Box::new(move |name: &str| {
            names.lock().unwrap().push(name.to_owned());
            Ok(vec!["93.184.215.14".parse().unwrap()])
        }),
        dial: Box::new(move |_, within| TcpStream::connect_timeout(&server, within)),
    };
    (Proxy::with(&[LISTED.to_owned()], Some(f.tmp.join("proxy.sock")), &[], LIMITS, out).unwrap(), looked)
}

#[test]
#[ignore = "starts the real `bwrap` and `socat` of this Linux machine"]
fn carrier_takes_a_listed_domain_and_refuses_the_rest() {
    if !bwrap_starts() {
        return;
    }
    let f = folders("domains", "work", "tmp");
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let at = server.local_addr().unwrap();
    std::thread::spawn(move || server.incoming().flatten().for_each(drop));
    let (proxy, looked) = proxy(&f, at);
    let (fence, port) = fence(&f, &proxy, &[]);
    let Way::Socket(socket) = proxy.way() else { panic!("a socket") };
    // each request through the port, then on the socket itself
    let script = r#"for how in "TCP4:127.0.0.1:$1" "UNIX-CONNECT:$2"; do
for line in 'CONNECT listed.example:443' 'CONNECT unlisted.example:443' 'CONNECT listed.example:80' 'CONNECT 93.184.215.14:443' 'GET https://listed.example/'; do
printf '%s\n' "$(printf '%s HTTP/1.1\r\n\r\n' "$line" | socat -t 2 - "$how" | head -n 1 | tr -d '\r')"
done
done"#;
    let (marked, said) = inside(&f, &fence, &["/bin/sh", "-c", script, "sh", &port.to_string(), socket.to_str().unwrap()]);
    let lines: Vec<&str> = said.lines().collect();
    assert!(marked && lines.len() == 10, "{said}");
    for way in lines.chunks(5) {
        // the listed name by the same way is the control of each refusal
        assert!(way[0].starts_with("HTTP/1.1 200"), "NOT MEASURED or failed: {said}");
        assert!(way[1..].iter().all(|l| l.starts_with("HTTP/1.1 403")), "{said}");
    }
    assert_eq!(*looked.lock().unwrap(), [LISTED, LISTED]);
}

/// Says "OPEN" to whoever connects, and counts them.
fn says<S: Write + 'static>(mut accept: impl FnMut() -> std::io::Result<S> + Send + 'static, came: Arc<AtomicUsize>) {
    std::thread::spawn(move || {
        while let Ok(mut s) = accept() {
            came.fetch_add(1, Ordering::SeqCst);
            let _ = s.write_all(b"OPEN\n");
        }
    });
}

#[test]
#[ignore = "starts the real `bwrap` and `socat` of this Linux machine"]
fn carrier_opens_nothing_on_the_machine() {
    if !bwrap_starts() {
        return;
    }
    let f = folders("closed", "work", "tmp");
    let came = Arc::new(AtomicUsize::new(0));
    // the machine's own loopback, and its own address on the network: nothing is sent to find it
    let own = UdpSocket::bind("0.0.0.0:0").and_then(|s| s.connect("192.0.2.1:9").and_then(|()| s.local_addr())).map(|a| a.ip());
    let own = own.ok().filter(|ip| !ip.is_loopback() && !ip.is_unspecified()).expect("NOT MEASURED: this machine has no network address of its own");
    let mut at = vec![];
    for listener in [TcpListener::bind("127.0.0.1:0").unwrap(), TcpListener::bind((own, 0)).unwrap()] {
        at.push(format!("TCP4:{}", listener.local_addr().unwrap()));
        says(move || listener.accept().map(|(s, _)| s), came.clone());
    }
    // a socket in a folder that is not mounted
    let other = Temp(PathBuf::from(format!("/var/tmp/ikt-other-{}", std::process::id())));
    let _ = fs::remove_dir_all(&other.0);
    fs::create_dir_all(&other.0).unwrap();
    let socket = other.0.join("s.sock");
    let listener = UnixListener::bind(&socket).unwrap();
    at.push(format!("UNIX-CONNECT:{}", socket.display()));
    says(move || listener.accept().map(|(s, _)| s), came.clone());
    #[cfg(target_os = "linux")]
    {
        use std::os::linux::net::SocketAddrExt;
        let name = format!("ikt-other-{}", std::process::id());
        let listener = UnixListener::bind_addr(&std::os::unix::net::SocketAddr::from_abstract_name(name.as_bytes()).unwrap()).unwrap();
        at.push(format!("ABSTRACT-CONNECT:{name}"));
        says(move || listener.accept().map(|(s, _)| s), came.clone());
    }
    // inside, the mark comes only once `socat` has carried the proxy's answer, so `socat` itself works there
    let proxy = Proxy::start(&[], &f.tmp, &[]).unwrap();
    let (fence, _) = fence(&f, &proxy, &[]);
    let socat = fence.carrier.clone().unwrap().0;
    // for each: how `socat` ended (1: refused; 127: there is no such program) and what came
    let script = r#"socat=$1; shift; for at in "$@"; do came=$("$socat" -u -T 3 "$at" - 2>/dev/null); printf '%s:%s\n' "$?" "$came"; done"#;
    let argv: Vec<&str> = ["/bin/sh", "-c", script, "sh", socat.to_str().unwrap()].into_iter().chain(at.iter().map(String::as_str)).collect();

    // the control: the same requests outside the fence
    let outside = Command::new(argv[0]).args(&argv[1..]).output().unwrap();
    let outside = String::from_utf8_lossy(&outside.stdout).into_owned();
    assert_eq!(outside, "0:OPEN\n".repeat(at.len()), "NOT MEASURED: not all of {at:?} open outside the fence");
    assert_eq!(came.load(Ordering::SeqCst), at.len());

    let (marked, said) = inside(&f, &fence, &argv);
    assert_eq!((marked, said.as_str()), (true, "1:\n".repeat(at.len()).as_str()), "{at:?}");
    assert_eq!(came.load(Ordering::SeqCst), at.len(), "a listener was reached from the fence");
}

/// The processes of this machine whose command line, its parts joined by spaces, holds `text`.
fn running(text: &str) -> Vec<String> {
    let all = fs::read_dir("/proc").into_iter().flatten().flatten();
    all.filter_map(|p| fs::read(p.path().join("cmdline")).ok()).map(|c| String::from_utf8_lossy(&c).replace('\0', " ")).filter(|c| c.contains(text)).collect()
}

/// Whether no process holds `text` any more, within five seconds.
fn gone(text: &str) -> bool {
    let began = Instant::now();
    while !running(text).is_empty() {
        if began.elapsed() > Duration::from_secs(5) {
            return false;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    true
}

#[test]
#[ignore = "starts the real `bwrap` and `socat` of this Linux machine"]
fn carrier_starts_clean_and_ends_whole() {
    if !bwrap_starts() {
        return;
    }
    // names a shell or an address of `socat` could take apart
    let f = folders("whole", "a work,dir:it's", "a tmp,dir:it's");
    // the server answers 2 s after the sending side is closed
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let at = server.local_addr().unwrap();
    std::thread::spawn(move || {
        for mut s in server.incoming().flatten() {
            let _ = s.read_to_end(&mut Vec::new());
            std::thread::sleep(Duration::from_secs(2));
            let _ = s.write_all(b"late\n");
        }
    });
    let (proxy, _) = proxy(&f, at);
    // ports typed up to 47830, so the one inside is this test's alone and its `socat` is told from any other
    let typed: Vec<u16> = (47821..47831).collect();
    let (fence, port) = fence(&f, &proxy, &typed);
    assert_eq!(port, 47831);
    let listener = format!("TCP4-LISTEN:{port},");

    // waits for every child it has: it has none it did not start. The alarm ends the wait that would not end
    let waits = r#"$| = 1; alarm 20; 1 while wait != -1; alarm 0; print "waited\n"; exec "/bin/sh", "-c", @ARGV"#;
    let script = r#"(printf 'CONNECT listed.example:443 HTTP/1.1\r\n\r\n'; sleep 1; printf 'all') | socat -t 10 - "TCP4:127.0.0.1:$1"
sleep 31.415 >/dev/null 2>&1 &"#;
    let (child, marked) = start(&f, &fence, &["/usr/bin/perl", "-e", waits, script, "sh", &port.to_string()]);
    // the control of the last look: the mark comes only through the listener, which lasts as long as the check does
    assert!(marked, "no start mark: {}", wrote(child));
    assert!(!running(&listener).is_empty(), "NOT MEASURED: `socat` is not found by its words");
    let said = wrote(child);
    assert!(marked && ["waited\n", "HTTP/1.1 200", "late\n"].iter().all(|w| said.contains(w)), "{said}");

    for left in [listener.as_str(), "sleep 31.415"] {
        assert!(gone(left), "still there: {:?}", running(left));
    }
}
