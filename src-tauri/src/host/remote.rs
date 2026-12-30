//! A host on another machine, reached over SSH (Phase 5, docs/p5-remote-host-spec.md 4.2): the child process `ssh ... iketerm-host proxy`
//! carries the host protocol on its stdio (the proxy puts the token in, see `proxy`), and `Remote` keeps that connection: it tells when it is
//! lost and connects again, for ever, with a growing wait.
//!
//! SSH does the authentication and the encryption; this code opens no port and keeps no password or key. `BatchMode=yes`: ssh never asks
//! anything, so a key must work without a prompt (ssh-agent or a key file), and a host key it does not know is refused (run `ssh` once by hand).
use super::client::{ClientError, HostClient};
use crate::host_proto::*;
use std::collections::VecDeque;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Child, Command as Proc, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// One remote host as the Desktop keeps it. No password, no key itself: `identity` is the path of a key file.
#[derive(serde::Serialize, serde::Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct HostSpec {
    /// `user@machine` (or an alias of `~/.ssh/config`).
    pub destination: String,
    pub port: Option<u16>,
    /// A key file for `ssh -i`.
    pub identity: Option<String>,
    /// Where `iketerm-host` is on the remote machine; `iketerm-host` (the remote PATH) when none.
    pub host_path: Option<String>,
    /// Replaces the whole `ssh ...` command (program and arguments), as a test does with a loop-back to this machine. None: ssh.
    pub ssh_command: Option<Vec<String>>,
    /// The Desktop's data folder and this host's id: its key for this host signs the proof (IKE-203). None: no proof is sent.
    #[serde(skip)]
    pub proof_key: Option<(std::path::PathBuf, String)>,
}

/// Why a connection could not be made, and whether trying again can help.
#[derive(Debug, Clone, PartialEq)]
pub struct RemoteError {
    pub retry: bool,
    pub message: String,
}

fn fatal(message: impl Into<String>) -> RemoteError {
    RemoteError { retry: false, message: message.into() }
}

const DEFAULT_HOST: &str = "iketerm-host";

/// The command that reaches the host: `ssh` with options that never ask and never relax the host key check, then the remote command. What is not
/// safe to hand to `ssh` as an argument (a destination that looks like an option, a path with a space) is refused here.
pub fn command(spec: &HostSpec) -> Result<Vec<String>, RemoteError> {
    if let Some(c) = &spec.ssh_command {
        return if c.is_empty() { Err(fatal("sshCommand is empty")) } else { Ok(c.clone()) };
    }
    let d = spec.destination.as_str();
    if d.is_empty() || d.len() > 255 || d.starts_with('-') || !d.chars().all(|c| c.is_ascii_alphanumeric() || "@._-:[]%".contains(c)) {
        return Err(fatal(format!("not a destination for ssh: {d:?} (use user@machine)")));
    }
    let path = spec.host_path.as_deref().unwrap_or(DEFAULT_HOST);
    if path.is_empty() || path.len() > 200 || !path.chars().all(|c| c.is_ascii_alphanumeric() || "_./~-".contains(c)) {
        return Err(fatal(format!("not a path for iketerm-host on the remote machine: {path:?}")));
    }
    // One connection stays up for as long as the app runs, to a host that may be hostile (spec 4.5): what the user's ssh_config forwards (agent,
    // X11, ports) or runs (LocalCommand) is turned off here, because options given on the command line win over the config file.
    let mut a: Vec<String> = [
        "ssh", "-T", "-o", "BatchMode=yes", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3", "-o", "ClearAllForwardings=yes", "-o", "ForwardAgent=no",
        "-o", "ForwardX11=no", "-o", "PermitLocalCommand=no",
    ]
    .map(String::from)
    .into();
    if let Some(p) = spec.port {
        a.extend(["-p".into(), p.to_string()]);
    }
    if let Some(i) = &spec.identity {
        // no character a shell reads as more than a name: the line shown to the user for a first check runs in one
        if i.is_empty() || i.starts_with('-') || i.chars().any(|c| c.is_control() || "'\"`$;&|<>()*?!#{}^".contains(c)) {
            return Err(fatal("not a key file path"));
        }
        a.extend(["-i".into(), i.clone(), "-o".into(), "IdentitiesOnly=yes".into()]);
    }
    a.extend(["--".into(), d.into(), path.into(), "proxy".into()]);
    Ok(a)
}

/// The child of an SSH connection: ended and reaped when the connection is dropped.
struct Ssh(Child);

impl Drop for Ssh {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// Whether what ssh said means trying again will not help: a key refused, a host key that is wrong or unknown, no `iketerm-host` there.
fn says_never(stderr: &str) -> bool {
    ["Permission denied", "Host key verification failed", "REMOTE HOST IDENTIFICATION HAS CHANGED", "Too many authentication failures", "not found", "is not recognized"].iter().any(|m| stderr.contains(m))
}

/// The last lines ssh wrote, one line of at most 300 characters each and nothing but text. Never the command line or the environment.
fn tidy(lines: &VecDeque<String>) -> String {
    lines.iter().map(|l| l.chars().filter(|c| !c.is_control()).take(300).collect::<String>()).filter(|l| !l.trim().is_empty()).collect::<Vec<_>>().join(" | ")
}

fn proto_message(host_proto: Option<u32>) -> String {
    format!(
        "the iketerm-host on that machine speaks protocol {}, this ikeTerm speaks {PROTO}: install iketerm-host {} there",
        host_proto.map_or("?".into(), |p| p.to_string()),
        env!("CARGO_PKG_VERSION")
    )
}

/// Connects to the host of `spec` and says `hello`; the host starts on the remote machine when none runs (that is `proxy`'s work).
pub fn connect(spec: &HostSpec, answer_within: Duration) -> Result<HostClient, RemoteError> {
    let argv = command(spec)?;
    let mut cmd = Proc::new(&argv[0]);
    cmd.args(&argv[1..]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn().map_err(|e| fatal(format!("cannot run {}: {e}", argv[0])))?;
    let (stdin, stdout, stderr) = (child.stdin.take().unwrap(), child.stdout.take().unwrap(), child.stderr.take().unwrap());
    let said = Arc::new(Mutex::new(VecDeque::<String>::new()));
    let said2 = said.clone();
    let reader = std::thread::spawn(move || {
        // lossy: a line that is not UTF-8 (a banner in Latin-1) must not hide the lines after it
        for line in BufReader::new(stderr).split(b'\n').map_while(Result::ok).map(|b| String::from_utf8_lossy(&b).into_owned()) {
            let mut l = said2.lock().unwrap();
            if l.len() == 5 {
                l.pop_front();
            }
            l.push_back(line);
        }
    });
    let result = HostClient::over(Box::new(stdout), Box::new(stdin), Box::new(Ssh(child)), String::new(), answer_within, CLIENT_DESKTOP);
    match result {
        Ok(mut c) => {
            if let Some((dir, id)) = &spec.proof_key {
                match crate::host_proto::proof::DesktopKey::load(dir, id) {
                    Ok(Some(key)) => c.prove(&key),
                    Ok(None) => {}
                    Err(e) => c.proof = crate::host::client::Proof::Failed(e),
                }
            }
            Ok(c)
        }
        Err(e) => {
            // the guard is gone with the error: the child is ended, so stderr is at its end
            // bounded: something that outlives ssh and holds its stderr must not hold this up
            for _ in 0..40 {
                if reader.is_finished() {
                    let _ = reader.join();
                    break;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            let mut said = tidy(&said.lock().unwrap());
            // ssh names a key file it cannot read: the path stays out of what is shown and logged
            if let Some(key) = spec.identity.as_deref().filter(|k| !k.is_empty()) {
                said = said.replace(key, "<key file>");
            }
            Err(match e {
                ClientError::Rejected(ErrorBody { code: ErrorCode::ProtoMismatch, host_proto, .. }) => fatal(proto_message(host_proto)),
                ClientError::Rejected(b) | ClientError::Failed(b) => fatal(b.message),
                ClientError::NoHost(m) | ClientError::Io(m) => {
                    RemoteError { retry: !says_never(&said), message: if said.is_empty() { m } else { said } }
                }
            })
        }
    }
}

/// What a failure means for the user, from what ssh said (or what `connect` said): `hostkey`, `auth`, `missing`, `proto`, or `network`.
pub fn kind(message: &str) -> &'static str {
    let has = |ms: &[&str]| ms.iter().any(|m| message.contains(m));
    if has(&["Host key verification failed", "REMOTE HOST IDENTIFICATION HAS CHANGED"]) {
        "hostkey"
    } else if has(&["Permission denied", "Too many authentication failures"]) {
        "auth"
    } else if has(&["not found"]) {
        "missing"
    } else if has(&["speaks protocol"]) {
        "proto"
    } else {
        "network"
    }
}

/// The Desktop's own log of remote hosts, `<data>/desktop.log`: when, which host (its id), what happened, and what ssh said, tidied. Never the ssh
/// command line, the environment, a key path or anything the user typed for a run. One line each, the file cut to its last half past 1 MiB.
pub fn log_event(dir: &Path, host_id: &str, what: &str, detail: &str) {
    use std::io::Write;
    const MAX: u64 = 1 << 20;
    let clean = |s: &str, n: usize| s.chars().filter(|c| !c.is_control()).take(n).collect::<String>();
    let line = format!("{} host={} {}{}{}\n", super::time::now_iso(), clean(host_id, 64), clean(what, 32), if detail.is_empty() { "" } else { " " }, clean(detail, 400));
    let file = dir.join("desktop.log");
    let big = std::fs::metadata(&file).is_ok_and(|m| m.len() > MAX);
    if let Some(text) = big.then(|| std::fs::read_to_string(&file).ok()).flatten() {
        let keep = text.char_indices().map(|(i, _)| i).find(|i| *i >= text.len() / 2).unwrap_or(0);
        let tail = text[keep..].split_once('\n').map_or("", |x| x.1);
        let _ = super::owner_only::write(&file, tail);
    }
    if let Ok(mut f) = super::owner_only::open(std::fs::OpenOptions::new().create(true).append(true), &file) {
        let _ = f.write_all(line.as_bytes());
    }
}

/// How long to wait before attempt `n` (0 is the first retry): 1, 2, 4, 8, 16, then 30 seconds.
pub fn backoff(n: u32) -> u64 {
    (1u64 << n.min(5)).min(30)
}

/// What a `Remote` tells.
pub enum RemoteEvent {
    /// Connected (again), with the client: the owner can ask for what it missed (`task.list`, the event log).
    Connected(Arc<HostClient>),
    /// What the host pushes: output, task events.
    Host(Event),
    /// The connection ended; the next try comes after the wait.
    Lost,
    /// A try failed: the wait before the next, and why.
    Retrying { attempt: u32, seconds: u64, error: String },
    /// A try failed for good (key refused, wrong protocol, no `iketerm-host` there): no more tries.
    Failed(String),
}

/// The connection to one remote host, kept up: connects, forwards what the host pushes, reconnects when it is lost.
pub struct Remote {
    client: Arc<Mutex<Option<Arc<HostClient>>>>,
    stop: Arc<AtomicBool>,
}

impl Remote {
    pub fn start(spec: HostSpec, on: Arc<dyn Fn(RemoteEvent) + Send + Sync>) -> Remote {
        let client: Arc<Mutex<Option<Arc<HostClient>>>> = Arc::new(Mutex::new(None));
        let stop = Arc::new(AtomicBool::new(false));
        let (slot, stopped) = (client.clone(), stop.clone());
        std::thread::spawn(move || {
            let mut attempt = 0u32;
            let wait = |seconds: u64| {
                for _ in 0..seconds * 10 {
                    if stopped.load(Ordering::Relaxed) {
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
            };
            while !stopped.load(Ordering::Relaxed) {
                let tried = connect(&spec, Duration::from_secs(30));
                // stopped while connecting (up to 30 s): the result is dropped, which ends its ssh, and nothing is said about it
                if stopped.load(Ordering::Relaxed) {
                    return;
                }
                match tried {
                    Ok(c) => {
                        attempt = 0;
                        let c = Arc::new(c);
                        *slot.lock().unwrap() = Some(c.clone());
                        on(RemoteEvent::Connected(c.clone()));
                        loop {
                            match c.recv_event(Duration::from_millis(500)) {
                                Ok(e) => on(RemoteEvent::Host(e)),
                                Err(std::sync::mpsc::RecvTimeoutError::Timeout) if !stopped.load(Ordering::Relaxed) => {}
                                Err(_) => break,
                            }
                        }
                        *slot.lock().unwrap() = None;
                        if stopped.load(Ordering::Relaxed) {
                            return;
                        }
                        on(RemoteEvent::Lost);
                        wait(backoff(0));
                    }
                    Err(e) if !e.retry => return on(RemoteEvent::Failed(e.message)),
                    Err(e) => {
                        let seconds = backoff(attempt);
                        attempt += 1;
                        on(RemoteEvent::Retrying { attempt, seconds, error: e.message });
                        wait(seconds);
                    }
                }
            }
        });
        Remote { client, stop }
    }

    /// The connection now, none while it is lost.
    pub fn client(&self) -> Option<Arc<HostClient>> {
        self.client.lock().unwrap().clone()
    }

    /// Ends the connection and the tries (within half a second); the host on the remote machine goes on.
    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

impl Drop for Remote {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(d: &str) -> HostSpec {
        HostSpec { destination: d.into(), ..Default::default() }
    }

    #[test]
    fn the_ssh_command_never_asks_and_never_relaxes_the_host_key_check() {
        let a = command(&HostSpec { port: Some(2222), identity: Some("/home/me/.ssh/id_ed25519".into()), host_path: Some("~/bin/iketerm-host".into()), ..spec("me@build.example") }).unwrap();
        assert_eq!(a[0], "ssh");
        assert!(a.windows(2).any(|w| w == ["-o", "BatchMode=yes"]));
        assert!(a.windows(2).any(|w| w == ["-p", "2222"]));
        assert!(a.windows(2).any(|w| w == ["-i", "/home/me/.ssh/id_ed25519"]));
        assert!(!a.iter().any(|x| x.contains("StrictHostKeyChecking")), "{a:?}");
        // what the user's ssh_config forwards or runs is off for this long-lived connection
        for o in ["ClearAllForwardings=yes", "ForwardAgent=no", "ForwardX11=no", "PermitLocalCommand=no"] {
            assert!(a.windows(2).any(|w| w[0] == "-o" && w[1] == o), "{o} in {a:?}");
        }
        // the destination follows `--`, and the remote command ends the line
        assert_eq!(&a[a.len() - 4..], ["--", "me@build.example", "~/bin/iketerm-host", "proxy"]);
        assert_eq!(command(&spec("me@m")).unwrap().last().map(String::as_str), Some("proxy"));
        assert!(command(&spec("me@m")).unwrap().contains(&"iketerm-host".to_string()));
    }

    #[test]
    fn what_ssh_would_take_for_an_option_or_a_second_command_is_refused() {
        for d in ["", "-oProxyCommand=evil", "a b", "me@m;rm -rf ~", "me@m\nx", "$(x)"] {
            assert!(command(&spec(d)).is_err(), "{d:?}");
        }
        for p in ["", "iketerm host", "x;y", "$(x)", "a\nb"] {
            assert!(command(&HostSpec { host_path: Some(p.into()), ..spec("me@m") }).is_err(), "{p:?}");
        }
        assert!(command(&HostSpec { identity: Some("-oX".into()), ..spec("me@m") }).is_err());
        for k in ["/k;rm x", "/k'$(x)", "/k`x`", "/k|x", "C:\\keys\\a&b"] {
            assert!(command(&HostSpec { identity: Some(k.into()), ..spec("me@m") }).is_err(), "{k:?}");
        }
        assert!(command(&HostSpec { identity: Some("C:\\Users\\me\\my keys\\id".into()), ..spec("me@m") }).is_ok());
        assert!(command(&HostSpec { ssh_command: Some(vec![]), ..spec("me@m") }).is_err());
    }

    #[test]
    fn an_ssh_command_replaces_the_whole_command_as_it_is() {
        let c = vec!["/x/iketerm-host".to_string(), "proxy".into(), "--data-dir".into(), "/d".into()];
        assert_eq!(command(&HostSpec { ssh_command: Some(c.clone()), ..Default::default() }).unwrap(), c);
    }

    #[test]
    fn the_wait_between_tries_grows_to_thirty_seconds_and_stays() {
        assert_eq!((0..9).map(backoff).collect::<Vec<_>>(), [1, 2, 4, 8, 16, 30, 30, 30, 30]);
    }

    #[test]
    fn a_refused_key_or_host_key_is_for_good_a_dropped_network_is_not() {
        assert!(says_never("me@m: Permission denied (publickey)."));
        assert!(says_never("'iketerm-host' is not recognized as an internal or external command"));
        assert!(says_never("Host key verification failed."));
        assert!(says_never("bash: iketerm-host: command not found"));
        assert!(!says_never("ssh: connect to host m port 22: Connection timed out"));
        assert!(!says_never("Connection closed by 10.0.0.1 port 22"));
    }

    #[test]
    fn a_failure_is_told_to_the_user_by_what_it_means() {
        for (m, k) in [
            ("Host key verification failed.", "hostkey"),
            ("@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@", "hostkey"),
            ("me@m: Permission denied (publickey).", "auth"),
            ("bash: iketerm-host: command not found", "missing"),
            ("the iketerm-host on that machine speaks protocol 3, this ikeTerm speaks 1: install iketerm-host 0.0.12 there", "proto"),
            ("ssh: connect to host m port 22: Connection timed out", "network"),
        ] {
            assert_eq!(kind(m), k, "{m}");
        }
    }

    #[test]
    fn the_log_has_the_host_and_what_ssh_said_in_one_clean_line_and_stays_small() {
        let d = std::env::temp_dir().join(format!("iketerm-desktop-log-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        log_event(&d, "h1", "retrying", "Permission denied (publickey).\x1b[31m\nsecond line");
        log_event(&d, "h1", "connected", "");
        let text = std::fs::read_to_string(d.join("desktop.log")).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 2, "{text}");
        assert!(lines[0].contains(" host=h1 retrying Permission denied (publickey).[31msecond line"), "{}", lines[0]);
        assert!(lines[1].ends_with(" host=h1 connected"), "{}", lines[1]);
        assert!(!text.contains('\x1b') && !text.contains("ssh -"), "no escape and no command line");
        // past 1 MiB the older half goes
        for _ in 0..3000 {
            log_event(&d, "h1", "lost", &"x".repeat(400));
        }
        log_event(&d, "h1", "last", "");
        let len = std::fs::metadata(d.join("desktop.log")).unwrap().len();
        assert!(len < (1 << 20) + 1000, "{len}");
        assert!(std::fs::read_to_string(d.join("desktop.log")).unwrap().trim_end().ends_with("host=h1 last"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn what_ssh_said_is_text_in_short_lines_and_at_most_the_last_five() {
        let lines: VecDeque<String> = ["a\x1b[31mb".to_string(), "x".repeat(400), "".into()].into();
        let t = tidy(&lines);
        assert!(t.starts_with("a[31mb | xxx") && !t.contains('\x1b') && t.len() < 320, "{t}");
    }

    #[test]
    fn a_command_that_cannot_run_is_for_good() {
        let e = connect(&HostSpec { ssh_command: Some(vec!["/no/such/ssh-program".into()]), ..Default::default() }, Duration::from_secs(2)).err().unwrap();
        assert!(!e.retry && e.message.contains("cannot run"), "{e:?}");
    }
}
