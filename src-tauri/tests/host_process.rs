//! The host as the operating system sees it: a separate `iketerm --host` process that a client starts and that outlives its clients.
use iketerm_lib::host::client::{ensure_host, ClientError, HostClient};
use iketerm_lib::host_proto::auth::{host_info_path, read_host_info};
use iketerm_lib::host_proto::*;
use iketerm_lib::pty::Launch;
use iketerm_lib::pty_host::{Emit, LinkCore};
use std::sync::{Arc, Mutex};
use std::path::{Path, PathBuf};
use std::process::Command as Proc;
use std::time::{Duration, Instant};

const EXE: &str = env!("CARGO_BIN_EXE_iketerm");

/// A folder for one test's host. When the test ends, however it ends (a failed assertion included), the host of the folder and the
/// terminals it runs are stopped and the folder goes: a host left behind by a test that panicked once ran for more than a day.
struct TestDir(PathBuf);

impl std::ops::Deref for TestDir {
    type Target = PathBuf;
    fn deref(&self) -> &PathBuf {
        &self.0
    }
}

impl AsRef<Path> for TestDir {
    fn as_ref(&self) -> &Path {
        &self.0
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        if let Some(info) = read_host_info(&self.0) {
            if let Ok(c) = HostClient::connect(&self.0) {
                let _ = c.request(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill }));
            }
            let end = Instant::now() + Duration::from_secs(15);
            while alive(info.pid) && Instant::now() < end {
                std::thread::sleep(Duration::from_millis(100));
            }
            if alive(info.pid) {
                #[cfg(unix)]
                let _ = Proc::new("kill").args(["-9", &info.pid.to_string()]).status();
                #[cfg(windows)]
                let _ = Proc::new("taskkill").args(["/F", "/T", "/PID", &info.pid.to_string()]).status();
            }
        }
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// IKE-276: the hosts these tests start are the real binary, which uses the real `/usr/bin/security`. Each test process gets a home with no
/// `Library/Keychains/login.keychain-db`, so the host finds no login keychain, counts the key store as absent and makes no call to it:
/// nothing a test does can reach the owner's keychain or raise its dialog. Set once, before the first host of the process starts (every
/// test builds its folder through `dir` first, so none runs earlier), and checked here.
fn without_login_keychain() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        let home = std::env::temp_dir().join(format!("ikp-home-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(&home).unwrap();
        // SAFETY: the first thing every test does; the others wait for this closure at the same `Once`
        unsafe {
            std::env::set_var("HOME", &home);
            std::env::set_var("USERPROFILE", &home);
        }
    });
    for var in ["HOME", "USERPROFILE"] {
        let home = PathBuf::from(std::env::var_os(var).expect("the home is set"));
        assert!(home.starts_with(std::env::temp_dir()) && !home.join("Library/Keychains/login.keychain-db").exists(), "{var} must not hold a login keychain: {home:?}");
    }
}

fn dir(name: &str) -> TestDir {
    without_login_keychain();
    let d = std::env::temp_dir().join(format!("ikp-{name}-{}", std::process::id() % 100000));
    let _ = std::fs::remove_dir_all(&d);
    TestDir(d)
}

/// `dir`, with the Desktop's key as the app makes it at its start: Tasks, terminals and the end of a host are the proven Desktop's alone
/// (IKE-223, IKE-277). Not for the folder of a remote host: a key there would make that machine's own Desktop the host's first, and the one
/// under test would wait; a connection to such a folder from this side has no key, is read-only, and its host is ended by its pid.
fn desktop_dir(name: &str) -> TestDir {
    let d = dir(name);
    iketerm_lib::host_proto::proof::DesktopKey::ensure(&d, "local").unwrap();
    d
}

/// Linux fences no check yet: the host does not say it runs a stage's checks, and keeps a workflow that has them. That no run of it
/// starts there is tested without the real host, which sends no audited command in a test that runs by itself.
#[cfg(target_os = "linux")]
#[test]
fn a_linux_host_says_no_stage_checks_and_keeps_a_workflow_that_has_them() {
    let d = desktop_dir("stage-checks");
    let c = ensure_host(&d, Path::new(EXE)).expect("iketerm-host starts and answers");
    assert!(!c.hello.caps.iter().any(|x| x == CAP_WORKFLOW_CHECKS), "{:?}", c.hello.caps);
    let role = Role { id: "dev".into(), name: "Dev".into(), instruction: "You build.".into(), ..Default::default() };
    assert!(c.request(Command::RoleSave(role)).unwrap().ok);
    let step = WorkflowStep { id: "a".into(), role: "dev".into(), task: "work".into() };
    let stage = Stage { id: "s1".into(), name: "Build".into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, checks: vec!["test".into()], steps: vec![step], fix_loop: None, gate: String::new(), push: false };
    let saved = c.request(Command::WorkflowSave(Workflow { id: "wf-checks".into(), name: "Checked".into(), description: String::new(), stages: vec![stage], builtin: None })).unwrap();
    assert!(saved.ok, "{saved:?}");
}

fn spawn_ticker(c: &HostClient, session: &str) {
    let argv: Vec<String> = if cfg!(windows) {
        ["powershell", "-NoProfile", "-Command", "$i=0; while ($true) { 'tick ' + $i; $i++; Start-Sleep -Milliseconds 200 }"].map(String::from).to_vec()
    } else {
        ["sh", "-c", "i=0; while :; do echo tick $i; i=$((i+1)); sleep 0.2; done"].map(String::from).to_vec()
    };
    let r = c
        .request(Command::Spawn(Spawn { session: session.into(), cols: 80, rows: 24, argv, cwd: None, env: Default::default(), env_remove: vec![], allow_env: None }))
        .unwrap();
    assert!(r.ok, "{r:?}");
}

fn alive(pid: u32) -> bool {
    #[cfg(unix)]
    {
        Proc::new("kill").args(["-0", &pid.to_string()]).status().map(|s| s.success()).unwrap_or(false)
    }
    #[cfg(windows)]
    {
        let out = Proc::new("tasklist").args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"]).output().unwrap();
        String::from_utf8_lossy(&out.stdout).contains(&format!("\"{pid}\""))
    }
}

fn wait_for(secs: u64, what: &str, mut f: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(secs);
    while Instant::now() < end {
        if f() {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    panic!("gave up waiting for {what}");
}

fn stop(d: &Path, c: &HostClient, pid: u32) {
    let _ = c.request(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill }));
    wait_for(30, "the host process to end", || !alive(pid) && read_host_info(d).is_none());
    let _ = std::fs::remove_dir_all(d);
}

fn kill_pid(pid: u32) {
    #[cfg(unix)]
    let _ = Proc::new("kill").args(["-9", &pid.to_string()]).status();
    #[cfg(windows)]
    let _ = Proc::new("taskkill").args(["/F", "/T", "/PID", &pid.to_string()]).status();
}

/// Ends the host of a folder this side has no key for (a remote host's: IKE-277, a connection without a proven key may not send `shutdown`).
fn stop_by_pid(d: &Path, pid: u32) {
    kill_pid(pid);
    wait_for(30, "the host process to end", || !alive(pid));
    let _ = std::fs::remove_dir_all(d);
}

/// The host-only binary of Phase 5 (`iketerm-host`, no Tauri when built without `gui`): a client starts it the way it starts the app's, and it
/// answers `hello` as a full host: Tasks, runtimes and workflows included.
#[test]
fn the_host_only_binary_is_started_by_a_client_and_answers_as_a_whole_host() {
    let exe = env!("CARGO_BIN_EXE_iketerm-host");
    let d = desktop_dir("hostbin");
    let c = ensure_host(&d, Path::new(exe)).expect("iketerm-host starts and answers");
    assert_ne!(c.hello.pid, std::process::id(), "the host is its own process");
    for cap in [CAP_RUNTIME, CAP_TASKS, CAP_WORKFLOWS] {
        assert!(c.hello.caps.iter().any(|x| x == cap), "no {cap} in {:?}", c.hello.caps);
    }
    let pid = c.hello.pid;
    stop(&d, &c, pid);
    // and its own words: a version, and a usage line for anything else
    let v = Proc::new(exe).arg("version").output().unwrap();
    assert!(v.status.success() && String::from_utf8_lossy(&v.stdout).trim() == env!("CARGO_PKG_VERSION"));
    assert_eq!(Proc::new(exe).arg("nope").output().unwrap().status.code(), Some(2));
}

/// `iketerm-host proxy`: the stdio of the process is a connection to the host of the folder, started when none runs. The Desktop's hello has no token;
/// the proxy puts the host's in, and the token is not in anything that came back.
#[test]
fn the_proxy_joins_stdio_to_the_host_and_adds_the_token_itself() {
    use std::process::Stdio;
    let exe = env!("CARGO_BIN_EXE_iketerm-host");
    let d = dir("proxy");
    let mut p = Proc::new(exe).arg("proxy").arg("--data-dir").arg(d.as_path()).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    let (mut input, mut output) = (p.stdin.take().unwrap(), p.stdout.take().unwrap());
    let hello = |id| Frame::Req(Request { id, cmd: Command::Hello(Hello { proto: PROTO, token: String::new(), client: "desktop".into(), version: "test".into() }) });
    write_frame(&mut input, &hello(1)).unwrap();
    let Some(Frame::Res(r)) = read_frame(&mut output).unwrap() else { panic!("no answer to the hello") };
    assert!(r.ok, "{:?}", r.error);
    let hello_ok: HelloOk = serde_json::from_value(r.data.unwrap()).unwrap();
    assert!(hello_ok.caps.iter().any(|c| c == CAP_TASKS));
    // a second command goes through as bytes
    write_frame(&mut input, &Frame::Req(Request { id: 2, cmd: Command::List(Empty {}) })).unwrap();
    let Some(Frame::Res(r)) = read_frame(&mut output).unwrap() else { panic!("no answer to the list") };
    assert!(r.ok && r.id == 2, "{r:?}");
    // a Desktop that proves its key through the proxy is the Desktop of that host: its `spawn` goes through (IKE-277, AC22)
    let (public_key, label) = {
        let key = iketerm_lib::host_proto::proof::DesktopKey::ensure(d.as_path(), "ssh-test").unwrap();
        (key.public(), key.sign(hello_ok.nonce.as_deref().expect("a nonce for a hello that said desktop")))
    };
    let prove = Command::DesktopProve(DesktopProve { public_key, signature: label, label: "test".into() });
    write_frame(&mut input, &Frame::Req(Request { id: 3, cmd: prove })).unwrap();
    let Some(Frame::Res(r)) = read_frame(&mut output).unwrap() else { panic!("no answer to the proof") };
    assert!(r.ok && r.data.unwrap()["accepted"] == true, "the first key a host hears is accepted");
    let spawn = Command::Spawn(Spawn { session: "via-proxy".into(), cols: 80, rows: 24, argv: if cfg!(windows) { vec!["cmd".into()] } else { vec!["sh".into()] }, cwd: None, env: Default::default(), env_remove: vec![], allow_env: None });
    write_frame(&mut input, &Frame::Req(Request { id: 4, cmd: spawn.clone() })).unwrap();
    let Some(Frame::Res(r)) = read_frame(&mut output).unwrap() else { panic!("no answer to the spawn") };
    assert!(r.ok && r.id == 4, "{r:?}");
    // a connection with no key of that host asks the same and is refused
    let stranger = HostClient::connect(d.as_path()).unwrap();
    assert!(
        matches!(stranger.call::<SpawnOk>(spawn), Err(iketerm_lib::host::client::ClientError::Failed(e)) if e.code == ErrorCode::Forbidden),
        "refused for its role, not for another reason"
    );
    // the Desktop hangs up: the proxy ends, the host it started stays
    drop(input);
    assert!(p.wait().unwrap().success());
    let c = HostClient::connect(d.as_path()).expect("the host the proxy started is still there");
    let pid = c.hello.pid;
    stop_by_pid(&d, pid);
}

/// Phase 5: the Desktop's SSH transport, with `ssh` replaced by a loop-back (`sshCommand` runs `iketerm-host proxy` on this machine).
fn loopback(d: &Path) -> iketerm_lib::host::remote::HostSpec {
    iketerm_lib::host::remote::HostSpec {
        ssh_command: Some(vec![env!("CARGO_BIN_EXE_iketerm-host").into(), "proxy".into(), "--data-dir".into(), d.to_string_lossy().into_owned()]),
        proof_key: Some(remote_key(d)),
        ..Default::default()
    }
}

/// The key the Desktop under test keeps for a remote host: in the host's folder, as `ssh-test.key`, not `local.key`, so a connection made from
/// this side with `HostClient::connect` (which looks for `local`) has no key. The host's list is empty: the first key it hears is accepted.
fn remote_key(d: &Path) -> (PathBuf, String) {
    iketerm_lib::host_proto::proof::DesktopKey::ensure(d, "ssh-test").unwrap();
    (d.to_path_buf(), "ssh-test".into())
}

#[test]
fn a_client_reaches_a_host_through_the_ssh_transport_and_the_command_goes_through() {
    use iketerm_lib::host::remote;
    let d = dir("sshconn");
    let c = remote::connect(&loopback(&d), Duration::from_secs(20)).expect("the host answers through the proxy");
    assert!(c.hello.caps.iter().any(|x| x == CAP_TASKS));
    let list: ListOk = c.call(Command::List(Empty {})).unwrap();
    assert!(list.sessions.is_empty());
    let pid = c.hello.pid;
    drop(c);
    // the connection is gone, the host stays
    let local = HostClient::connect(d.as_path()).expect("the host stays when the SSH connection ends");
    assert_eq!(local.hello.pid, pid);
    // a connection from this side that has no key is not the Desktop of that host: it reads, and opens nothing (IKE-277)
    assert!(local.call::<ListOk>(Command::List(Empty {})).is_ok());
    let spawn = Command::Spawn(Spawn { session: "nope".into(), cols: 80, rows: 24, argv: vec!["sh".into()], cwd: None, env: Default::default(), env_remove: vec![], allow_env: None });
    assert!(matches!(local.call::<SpawnOk>(spawn), Err(iketerm_lib::host::client::ClientError::Failed(e)) if e.code == ErrorCode::Forbidden));
    stop_by_pid(&d, pid);
}

#[test]
fn a_remote_connects_loses_the_host_and_connects_again() {
    use iketerm_lib::host::remote::{Remote, RemoteEvent};
    let d = dir("sshremote");
    let seen: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(vec![]));
    let s = seen.clone();
    let remote = Remote::start(
        loopback(&d),
        Arc::new(move |e| {
            s.lock().unwrap().push(match e {
                RemoteEvent::Connected(_) => "connected".into(),
                RemoteEvent::Lost => "lost".into(),
                RemoteEvent::Retrying { .. } => "retrying".into(),
                RemoteEvent::Failed(m) => format!("failed {m}"),
                RemoteEvent::Host(_) => return,
            })
        }),
    );
    let count = |what: &str| seen.lock().unwrap().iter().filter(|x| x.as_str() == what).count();
    wait_for(30, "the first connection", || count("connected") == 1);
    let first = remote.client().expect("a client while connected").hello.pid;
    // the host ends (a crash, a reboot): the Remote tells, and a new host answers through the same transport
    remote.client().unwrap().request(Command::Shutdown(Shutdown { mode: ShutdownMode::Graceful })).unwrap();
    wait_for(30, "the loss and a second connection", || count("lost") >= 1 && count("connected") == 2);
    let second = remote.client().expect("a client again").hello.pid;
    assert_ne!(first, second, "a new host: {:?}", seen.lock().unwrap());
    remote.stop();
    let local = HostClient::connect(d.as_path()).unwrap();
    let pid = local.hello.pid;
    stop_by_pid(&d, pid);
}

/// Collects what the page would be sent, with the payload.
#[derive(Default)]
struct Pushes(Mutex<Vec<(String, serde_json::Value)>>);
impl Emit for Pushes {
    fn emit(&self, event: &str, payload: serde_json::Value) {
        self.0.lock().unwrap().push((event.to_string(), payload));
    }
}
impl Pushes {
    fn count(&self, event: &str, host: &str, state: Option<&str>) -> usize {
        self.0.lock().unwrap().iter().filter(|(e, p)| e == event && p["hostId"] == host && state.is_none_or(|s| p["state"] == s)).count()
    }
}

/// Phase 5 W4a: this machine's host and a remote host (a loop-back to a second data folder) are two hosts to one `HostLink`: a command goes to
/// the one it names, a push says which it is from, and a remote host that ends is told apart and connected again.
#[test]
fn the_link_keeps_a_remote_host_next_to_this_one_and_tells_each_apart() {
    use iketerm_lib::pty_host::HostLink;
    let (dl, dr) = (dir("hostslocal"), dir("hostsremote"));
    let (page, link) = (Arc::new(Pushes::default()), HostLink::default());
    iketerm_lib::pty_host::init(&link, dl.as_path(), Path::new(EXE), page.clone());
    link.start_remote("r1", loopback(dr.as_path())).unwrap();
    let local = link.core_for(None).unwrap();
    let remote = link.core_for(Some("r1")).unwrap();
    assert_ne!(local.host_pid(), remote.host_pid(), "two hosts");
    assert!(link.core_for(Some("local")).unwrap().host_pid() == local.host_pid());
    // a Task made on the remote host is there, and not on this machine's: ids belong to one host
    let cwd = dr.as_path().to_string_lossy().into_owned();
    let task = remote.task_create(NewTask { title: "On the remote".into(), prompt: "p".into(), cwd, repo: None, legacy: None, grant: None }).unwrap();
    assert!(remote.task_list(TaskList { observed: None, limit: None, before: None }).unwrap().iter().any(|t| t.id == task.id));
    assert!(local.task_list(TaskList { observed: None, limit: None, before: None }).unwrap().is_empty());
    // and what the host pushes about it says which host it is from
    wait_for(10, "the task event of the remote host", || {
        page.0.lock().unwrap().iter().any(|(e, p)| e == "task-event" && p["hostId"] == "r1" && p["task"]["id"] == task.id.as_str())
    });
    assert!(page.0.lock().unwrap().iter().all(|(e, p)| e != "task-event" || p["hostId"] == "r1"), "nothing was made here");
    // a remote host has no terminal: an interactive run is refused here, before anything is sent
    let refused = remote.execution_run(ExecutionStart { task: task.id.clone(), runtime: Some("claude".into()), mode: Some(RunMode::Interactive), ..Default::default() });
    let why = refused.unwrap_err();
    assert!(why.contains("interactive") || why.contains("tương tác"), "refused as a terminal: {why}");
    // a host that is not in the list is no host
    assert!(link.core_for(Some("nope")).is_err());

    // the remote host ends: told as `lost` for that host only, then connected again to a new host
    let first = remote.host_pid();
    kill_pid(first);
    wait_for(30, "the loss and the return", || page.count("host-state", "r1", Some("lost")) >= 1 && page.count("host-state", "r1", Some("connected")) >= 2);
    assert_eq!(page.count("host-state", "local", None), 0, "this machine's host was not touched");
    assert_ne!(link.core_for(Some("r1")).unwrap().host_pid(), first);
    assert!(local.sessions().is_empty() && !local.is_lost());
    link.stop_remotes();
    assert!(link.core_for(Some("r1")).is_err(), "a host whose connection was stopped is no host until it is connected again");
    // the Desktop's log says which host and what happened, and holds nothing of how it was reached
    let log = std::fs::read_to_string(dl.as_path().join("desktop.log")).unwrap();
    for what in ["host=r1 connected", "host=r1 lost"] {
        assert!(log.contains(what), "{what} in {log}");
    }
    assert!(!log.contains("proxy") && !log.contains(env!("CARGO_BIN_EXE_iketerm-host")) && !log.contains("--data-dir"), "no command line: {log}");
    let c = HostClient::connect(dr.as_path()).unwrap();
    let pid = c.hello.pid;
    stop_by_pid(&dr, pid);
    let c = HostClient::connect(dl.as_path()).unwrap();
    let pid = c.hello.pid;
    stop(&dl, &c, pid);
}

/// A transport that goes through `sh` so a test can see the pid of the process standing for ssh: it writes its pid to `pidfile`, then becomes the
/// proxy (same pid), after `delay` seconds.
#[cfg(unix)]
fn slow_loopback(d: &Path, pidfile: &Path, delay: u32) -> iketerm_lib::host::remote::HostSpec {
    let script = format!("echo $$ > '{}'; sleep {delay}; exec \"$@\"", pidfile.display());
    iketerm_lib::host::remote::HostSpec {
        ssh_command: Some(["sh", "-c", &script, "sh", env!("CARGO_BIN_EXE_iketerm-host"), "proxy", "--data-dir", &d.to_string_lossy()].map(String::from).to_vec()),
        proof_key: Some(remote_key(d)),
        ..Default::default()
    }
}

/// The ssh child ends when the client is dropped, and the host it reached stays: the host would also end the proxy, so only a host that is
/// still alive shows that it was the guard.
#[cfg(unix)]
#[test]
fn dropping_a_remote_client_ends_the_ssh_child_and_the_host_stays() {
    let d = dir("sshdrop");
    std::fs::create_dir_all(&d).unwrap();
    let pidfile = d.join("ssh.pid");
    let c = iketerm_lib::host::remote::connect(&slow_loopback(&d, &pidfile, 0), Duration::from_secs(20)).unwrap();
    let ssh: u32 = std::fs::read_to_string(&pidfile).unwrap().trim().parse().unwrap();
    assert!(alive(ssh), "the child is there while the client is");
    let host = c.hello.pid;
    drop(c);
    wait_for(10, "the ssh child to end", || !alive(ssh));
    assert!(alive(host), "the host went on");
    let _ = HostClient::connect(d.as_path()).unwrap();
    stop_by_pid(&d, host);
}

/// A Remote stopped while it connects (the first ssh can take seconds) says nothing about that attempt and leaves no ssh behind.
#[cfg(unix)]
#[test]
fn a_remote_stopped_while_it_connects_says_nothing_and_leaves_no_ssh() {
    use iketerm_lib::host::remote::Remote;
    let d = dir("sshstopping");
    std::fs::create_dir_all(&d).unwrap();
    let pidfile = d.join("ssh.pid");
    let seen = Arc::new(Mutex::new(0usize));
    let s = seen.clone();
    let remote = Remote::start(slow_loopback(&d, &pidfile, 2), Arc::new(move |_| *s.lock().unwrap() += 1));
    wait_for(10, "the child to start", || pidfile.exists());
    let ssh: u32 = std::fs::read_to_string(&pidfile).unwrap().trim().parse().unwrap();
    remote.stop();
    // the attempt ends when the host answers (the child sleeps two seconds first), and its result is dropped
    wait_for(30, "the ssh child to end", || !alive(ssh));
    std::thread::sleep(Duration::from_millis(600));
    assert_eq!(*seen.lock().unwrap(), 0, "no event after stop");
    // the host the proxy started is still there: end it
    let local = HostClient::connect(d.as_path()).unwrap();
    let pid = local.hello.pid;
    stop_by_pid(&d, pid);
}

#[cfg(unix)]
#[test]
fn a_key_that_ssh_refuses_ends_the_tries_with_what_ssh_said() {
    use iketerm_lib::host::remote::{HostSpec, Remote, RemoteEvent};
    without_login_keychain();
    let seen: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(vec![]));
    let s = seen.clone();
    let _remote = Remote::start(
        HostSpec { ssh_command: Some(vec!["sh".into(), "-c".into(), "echo 'me@m: Permission denied (publickey).' >&2; exit 255".into()]), ..Default::default() },
        Arc::new(move |e| {
            if let RemoteEvent::Failed(m) = e {
                s.lock().unwrap().push(m)
            }
        }),
    );
    wait_for(20, "the failure", || !seen.lock().unwrap().is_empty());
    assert!(seen.lock().unwrap()[0].contains("Permission denied"), "{:?}", seen.lock().unwrap());
}

#[test]
fn a_client_starts_a_host_process_that_keeps_a_session_after_the_client_is_gone() {
    let d = desktop_dir("keep");
    let first = ensure_host(&d, Path::new(EXE)).expect("a host starts and answers");
    let host_pid = first.hello.pid;
    assert_ne!(host_pid, std::process::id(), "the host is its own process");
    spawn_ticker(&first, "tick");
    let at = |c: &HostClient| -> u64 {
        let l: ListOk = serde_json::from_value(c.request(Command::List(Empty {})).unwrap().data.unwrap()).unwrap();
        l.sessions[0].next_seq
    };
    wait_for(20, "output", || at(&first) > 20);
    let before = at(&first);
    drop(first); // the Desktop is gone
    std::thread::sleep(Duration::from_millis(1500));
    assert!(alive(host_pid), "the host did not follow its client");
    let second = HostClient::connect(&d).expect("a new client finds the same host");
    assert_eq!(second.hello.pid, host_pid);
    assert_eq!(second.hello.sessions[0].observed, Observed::Running);
    assert!(at(&second) > before, "the session kept running and kept its output");
    stop(&d, &second, host_pid);
}

#[test]
fn clients_starting_at_once_end_up_on_one_host_and_a_second_host_start_is_not_an_error() {
    let d = desktop_dir("race");
    // Each step is bounded, so that a hang (it was seen twice, once on macOS CI and once here, and not reproduced in 100 runs) says which step.
    let (tx, rx) = std::sync::mpsc::channel();
    for n in 0..3 {
        let (d, tx) = (d.clone(), tx.clone());
        std::thread::spawn(move || {
            let _ = tx.send((n, ensure_host(&d, Path::new(EXE)).map(|c| c.hello.pid)));
        });
    }
    let pids: Vec<u32> = (0..3)
        .map(|_| match rx.recv_timeout(Duration::from_secs(60)) {
            Ok((_, got)) => got.expect("every client gets a host"),
            Err(_) => panic!("a client of the three did not get a host in 60 seconds (ensure_host)"),
        })
        .collect();
    assert!(pids.windows(2).all(|w| w[0] == w[1]), "one host for all: {pids:?}");
    // starting a host in a folder that has one exits quietly with 3
    let mut second = Proc::new(EXE).args(["--host", "--data-dir"]).arg(d.as_path()).spawn().unwrap();
    let end = Instant::now() + Duration::from_secs(30);
    let code = loop {
        if let Some(status) = second.try_wait().unwrap() {
            break status.code();
        }
        if Instant::now() > end {
            let _ = second.kill();
            panic!("a second host start did not end in 30 seconds (it should exit 3 at once)");
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    assert_eq!(code, Some(3));
    let c = HostClient::connect(&d).unwrap();
    stop(&d, &c, pids[0]);
}

#[test]
fn a_host_killed_by_hand_is_replaced_by_the_next_client() {
    let d = desktop_dir("crash");
    let first = ensure_host(&d, Path::new(EXE)).unwrap();
    let (pid, uid) = (first.hello.pid, first.hello.host_uid.clone());
    assert!(uid.is_some(), "a host says its stable id");
    drop(first);
    #[cfg(unix)]
    Proc::new("kill").args(["-9", &pid.to_string()]).status().unwrap();
    #[cfg(windows)]
    Proc::new("taskkill").args(["/F", "/PID", &pid.to_string()]).status().unwrap();
    wait_for(10, "the host to die", || !alive(pid));
    assert!(host_info_path(&d).exists(), "it left its host.json behind");
    let next = ensure_host(&d, Path::new(EXE)).expect("a new host takes over the folder");
    assert_ne!(next.hello.pid, pid);
    assert_eq!(next.hello.host_uid, uid, "another process, the same folder: the same host id (AC11b)");
    stop(&d, &next, next.hello.pid);
}

#[derive(Default)]
struct Page(Mutex<Vec<String>>);
impl Emit for Page {
    fn emit(&self, event: &str, _payload: serde_json::Value) {
        self.0.lock().unwrap().push(event.to_string());
    }
}

#[test]
fn when_the_host_process_dies_the_page_is_told_and_commands_fail_cleanly() {
    let d = desktop_dir("lost");
    let client = ensure_host(&d, Path::new(EXE)).unwrap();
    let pid = client.hello.pid;
    let page = Arc::new(Page::default());
    let core = LinkCore::start(client, page.clone(), false);
    let argv: Vec<String> = if cfg!(windows) { ["powershell", "-NoProfile", "-Command", "Start-Sleep -Seconds 60"].map(String::from).to_vec() } else { ["sh", "-c", "sleep 60"].map(String::from).to_vec() };
    core.spawn("t", 80, 24, &Launch { argv, cwd: std::env::temp_dir(), env: Default::default(), env_remove: vec![] }).unwrap();
    #[cfg(unix)]
    Proc::new("kill").args(["-9", &pid.to_string()]).status().unwrap();
    #[cfg(windows)]
    Proc::new("taskkill").args(["/F", "/PID", &pid.to_string()]).status().unwrap();
    wait_for(20, "the page to hear the host is gone", || page.0.lock().unwrap().iter().any(|e| e == "host-lost"));
    assert!(core.is_lost());
    assert!(core.write("t", "x").is_err(), "a command after the loss is an error, not a hang");
    // Recover: a new host takes over, the same id can start again, and the log says the old session died with its host.
    let link = iketerm_lib::pty_host::HostLink::default();
    iketerm_lib::pty_host::recover(&link, &d, Path::new(EXE), page.clone()).expect("a new host");
    let next = link.core().expect("linked to the new host");
    assert_ne!(next.host_pid(), pid);
    next.spawn("t", 80, 24, &Launch { argv: vec![if cfg!(windows) { "cmd".into() } else { "sh".into() }], cwd: std::env::temp_dir(), env: Default::default(), env_remove: vec![] }).unwrap();
    let logged: String = std::fs::read_dir(d.join("events")).unwrap().filter_map(|f| std::fs::read_to_string(f.unwrap().path()).ok()).collect();
    assert!(logged.lines().any(|l| l.contains("\"state.reconciled\"") && l.contains("\"session\":\"t\"")), "reconciled in the log:\n{logged}");
    next.kill_all();
    // the new host is stopped by the folder's guard when the test ends
}

// ---- W9: the scenarios of the spec, on a real host process (Linux, macOS and Windows run the same tests) ----

/// Keeps what the page would be sent, text of `pty-data:<id>` by session.
#[derive(Default)]
struct Text(Mutex<Vec<(String, String)>>);
impl Emit for Text {
    fn emit(&self, event: &str, payload: serde_json::Value) {
        if let (Some(id), Some(t)) = (event.strip_prefix("pty-data:"), payload.as_str()) {
            self.0.lock().unwrap().push((id.to_string(), t.to_string()));
        }
    }
}
impl Text {
    fn of(&self, id: &str) -> String {
        self.0.lock().unwrap().iter().filter(|(i, _)| i == id).map(|(_, t)| t.as_str()).collect()
    }
}

fn launch(unix: &[&str], windows: &[&str]) -> Launch {
    let argv = if cfg!(windows) { windows } else { unix };
    Launch { argv: argv.iter().map(|s| s.to_string()).collect(), cwd: std::env::temp_dir(), env: Default::default(), env_remove: vec![] }
}

/// The numbers N of every `lineN` in `text`, in order.
fn numbers(text: &str) -> Vec<u32> {
    text.split("line").skip(1).filter_map(|rest| rest.chars().take_while(|c| c.is_ascii_digit()).collect::<String>().parse().ok()).collect()
}

fn counter() -> Launch {
    launch(
        &["sh", "-c", "i=1; while [ $i -le 40 ]; do echo line$i; i=$((i+1)); sleep 0.1; done; sleep 60"],
        &["powershell", "-NoProfile", "-Command", "1..40 | ForEach-Object { 'line' + $_; Start-Sleep -Milliseconds 100 }; Start-Sleep -Seconds 60"],
    )
}

#[test]
fn the_app_closes_and_opens_again_and_finds_the_session_with_all_its_output_once() {
    let d = desktop_dir("reopen");
    let first = ensure_host(&d, Path::new(EXE)).unwrap();
    let pid = first.hello.pid;
    let page1 = Arc::new(Text::default());
    let core1 = LinkCore::start(first, page1.clone(), false);
    core1.spawn("c", 80, 24, &counter()).unwrap();
    wait_for(30, "some output", || numbers(&page1.of("c")).len() >= 8);
    // the app is gone: its connection is cut while the host and the session go on
    drop(core1);
    std::thread::sleep(Duration::from_millis(1200));
    assert!(alive(pid));
    // the app opens again and attaches from the start: the replay and what follows join without a gap or a repeat
    let page2 = Arc::new(Text::default());
    let core2 = LinkCore::start(HostClient::connect(&d).unwrap(), page2.clone(), false);
    assert_eq!(core2.host_pid(), pid);
    core2.attach("c", 0).unwrap();
    wait_for(30, "all 40 lines", || numbers(&page2.of("c")).contains(&40));
    assert_eq!(numbers(&page2.of("c")), (1..=40).collect::<Vec<_>>());
    // a page that already has everything and attaches from where it was gets nothing again
    let page3 = Arc::new(Text::default());
    let core3 = LinkCore::start(HostClient::connect(&d).unwrap(), page3.clone(), false);
    let ok = core2.attach("c", 0).unwrap();
    core3.attach("c", ok.next_seq).unwrap();
    std::thread::sleep(Duration::from_millis(800));
    assert!(numbers(&page3.of("c")).is_empty(), "nothing is replayed twice: {:?}", page3.of("c"));
    core3.kill_all();
    wait_for(30, "the session to end", || core3.sessions().iter().all(|s| s.observed == Observed::Exited));
    let c = HostClient::connect(&d).unwrap();
    stop(&d, &c, pid);
}

#[test]
fn a_session_that_ignores_hangup_is_stopped_all_the_same_and_the_log_says_so() {
    let d = desktop_dir("force");
    let client = ensure_host(&d, Path::new(EXE)).unwrap();
    let pid = client.hello.pid;
    let core = LinkCore::start(client, Arc::new(Text::default()), false);
    let stubborn = launch(&["sh", "-c", "trap '' HUP; echo ready; while :; do sleep 1; done"], &["powershell", "-NoProfile", "-Command", "Write-Output ready; Start-Sleep -Seconds 600"]);
    core.spawn("s", 80, 24, &stubborn).unwrap();
    wait_for(20, "the session to run", || core.sessions().iter().any(|s| s.session == "s" && s.observed == Observed::Running));
    std::thread::sleep(Duration::from_millis(500)); // the shell has set its trap
    core.kill("s");
    wait_for(20, "the session to be confirmed gone", || core.sessions().iter().any(|s| s.session == "s" && s.observed == Observed::Exited));
    // the log is written a moment after the state is seen: waited for, as a slow runner showed
    let read = || -> String { std::fs::read_dir(d.join("events")).unwrap().filter_map(|f| std::fs::read_to_string(f.unwrap().path()).ok()).collect() };
    wait_for(10, "the log to say the session was stopped and ended", || ["session.stop_requested", "session.exited"].iter().all(|k| read().contains(&format!("\"{k}\""))));
    let c = HostClient::connect(&d).unwrap();
    stop(&d, &c, pid);
}

#[test]
fn the_log_tells_the_life_of_the_host_and_its_session_in_order() {
    let d = desktop_dir("life");
    let client = ensure_host(&d, Path::new(EXE)).unwrap();
    let pid = client.hello.pid;
    let core = LinkCore::start(client, Arc::new(Text::default()), false);
    core.spawn("e", 80, 24, &launch(&["sh", "-c", "echo hi"], &["cmd", "/c", "echo hi"])).unwrap();
    wait_for(20, "the session to end", || core.sessions().iter().any(|s| s.session == "e" && s.observed == Observed::Exited));
    let c = HostClient::connect(&d).unwrap();
    let _ = c.request(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill }));
    wait_for(30, "the host process to end", || !alive(pid) && read_host_info(&d).is_none());
    let mut events: Vec<(u64, String)> = std::fs::read_dir(d.join("events"))
        .unwrap()
        .flat_map(|f| std::fs::read_to_string(f.unwrap().path()).unwrap().lines().map(String::from).collect::<Vec<_>>())
        .filter_map(|l| serde_json::from_str::<serde_json::Value>(&l).ok())
        .map(|v| (v["seq"].as_u64().unwrap(), v["type"].as_str().unwrap().to_string()))
        .collect();
    events.sort();
    let kinds: Vec<&str> = events.iter().map(|(_, k)| k.as_str()).filter(|k| *k != "agent.status").collect();
    let at = |k: &str| kinds.iter().position(|x| *x == k).unwrap_or_else(|| panic!("{k} missing in {kinds:?}"));
    assert!(at("host.started") < at("session.spawned"));
    assert!(at("session.spawned") < at("session.running"));
    assert!(at("session.running") < at("session.exited"));
    assert!(at("session.exited") < at("host.stopping"));
    assert!(at("host.stopping") < at("host.stopped"));
    let _ = std::fs::remove_dir_all(&d);
}

/// QA (IKE-120), with the binary of the earlier release (`OLD_HOST_EXE=/Applications/ikeTerm.app/Contents/MacOS/iketerm cargo test --test
/// host_process real_old_host -- --ignored`): an old host of this protocol that runs nothing is replaced by a host with Tasks, and one that
/// runs a terminal is joined as it is.
#[test]
#[ignore = "needs OLD_HOST_EXE, the binary of an earlier release"]
fn real_old_host_with_nothing_running_is_replaced_and_one_with_a_session_is_kept() {
    let old_exe = std::env::var("OLD_HOST_EXE").expect("OLD_HOST_EXE");
    // idle old host: replaced
    let d = dir("oldidle");
    let old = ensure_host(&d, Path::new(&old_exe)).unwrap();
    assert!(old.hello.caps.is_empty(), "the earlier release lists no caps");
    let old_pid = old.hello.pid;
    drop(old);
    let new = ensure_host(&d, Path::new(EXE)).unwrap();
    assert_ne!(new.hello.pid, old_pid, "a new host took its place");
    assert!(new.hello.caps.iter().any(|c| c == CAP_TASKS));
    wait_for(20, "the old host to end", || !alive(old_pid));
    let pid = new.hello.pid;
    stop(&d, &new, pid);
    // an old host with a terminal: joined as it is, nothing of the user's is ended
    let d = dir("oldbusy");
    let old = ensure_host(&d, Path::new(&old_exe)).unwrap();
    let old_pid = old.hello.pid;
    spawn_ticker(&old, "mine");
    drop(old);
    let joined = ensure_host(&d, Path::new(EXE)).unwrap();
    assert_eq!(joined.hello.pid, old_pid, "the host with a session stays");
    assert!(joined.hello.caps.is_empty());
    assert!(alive(old_pid));
    stop(&d, &joined, old_pid);
}


/// Runs `iketerm --adapter-hook <execution> <event>` as Claude Code would: the hook's input on stdin, the folder of the host in the
/// environment (`env_dir`; none given, the variable is not set) and the credential of its run (IKE-277; none given, not set). Returns its exit
/// code and how long it took.
#[cfg(unix)]
fn run_hook(env_dir: Option<&Path>, credential: Option<&str>, execution: &str, event: &str, input: &str) -> (Option<i32>, Duration) {
    use std::io::Write;
    let mut cmd = Proc::new(EXE);
    cmd.args(["--adapter-hook", execution, event]).stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    cmd.env_remove("IKETERM_HOST_DIR").env_remove("IKETERM_HOOK_CREDENTIAL");
    if let Some(d) = env_dir {
        cmd.env("IKETERM_HOST_DIR", d);
    }
    if let Some(c) = credential {
        cmd.env("IKETERM_HOOK_CREDENTIAL", c);
    }
    let begun = Instant::now();
    let mut child = cmd.spawn().unwrap();
    child.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
    let status = child.wait().unwrap();
    (status.code(), begun.elapsed())
}

/// W4 (IKE-130): the hook program of a Claude in a terminal tells a real host what Claude does, and never holds Claude up. A script named
/// `claude` stands for Claude (an interactive run runs only `claude`, IKE-274): the host finds it on its PATH, with no login shell to ask,
/// and it ignores the `--settings` the adapter adds. Unix only (the script is a shell script).
#[cfg(unix)]
#[test]
fn the_hook_program_tells_a_real_host_what_claude_does_and_never_fails() {
    use std::os::unix::fs::PermissionsExt;
    let d = desktop_dir("hook");
    let bin = d.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    // the script that stands for Claude keeps the credential the host gave its session, so the test can run the hook program as Claude would
    let cred_file = d.join("credential.txt");
    std::fs::write(bin.join("claude"), format!("#!/bin/sh\nprintf '%s' \"$IKETERM_HOOK_CREDENTIAL\" > '{}'\nexec sleep 60\n", cred_file.display())).unwrap();
    std::fs::set_permissions(bin.join("claude"), std::fs::Permissions::from_mode(0o755)).unwrap();
    // started here, as `ensure_host` would, with that PATH and a SHELL that cannot run (so no login shell's PATH comes first)
    let key = iketerm_lib::host_proto::proof::DesktopKey::load(&d, "local").unwrap().unwrap();
    iketerm_lib::host::desktops::register_first(&d, &key.public(), "test").unwrap();
    let mut cmd = iketerm_lib::host::detach::host_command(Path::new(EXE), &d).unwrap();
    cmd.env("SHELL", d.join("no-shell")).env("PATH", format!("{}:{}", bin.display(), std::env::var("PATH").unwrap_or_default()));
    iketerm_lib::host::detach::spawn_detached(cmd).unwrap();
    let mut client = None;
    wait_for(10, "the host to answer", || {
        client = HostClient::connect(&d).ok();
        client.is_some()
    });
    let client = client.unwrap();
    let pid = client.hello.pid;
    assert!(client.hello.runtimes.iter().any(|r| r == "claude"), "{:?}", client.hello.runtimes);
    let task: TaskOk = client.call(Command::TaskCreate(NewTask { title: "Hooked".into(), prompt: "unused".into(), cwd: "/tmp".into(), repo: None, legacy: None, grant: None })).unwrap();
    let start = ExecutionStart {
        task: task.task.id.clone(),
        runtime: Some("claude".into()),
        mode: Some(RunMode::Interactive),
        session: Some("hooked".into()),
        cols: Some(80),
        rows: Some(24),
        argv: vec!["claude".into()],
        ..Default::default()
    };
    let started: ExecutionOk = client.call(Command::ExecutionStart(start)).unwrap();
    let id = started.execution.id.clone();
    let now = || -> Execution { client.call::<TaskWithExecutions>(Command::TaskGet(IdRef { id: task.task.id.clone() })).unwrap().executions.pop().unwrap() };
    assert_eq!(now().observed, ExecutionObserved::Starting);

    // the hook's input holds a prompt: it must not reach the host
    wait_for(20, "Claude's session to start with its credential", || std::fs::read_to_string(&cred_file).is_ok_and(|c| c.len() >= 32));
    let cred = std::fs::read_to_string(&cred_file).unwrap();
    let cred = cred.as_str();
    let (code, _) = run_hook(Some(&d), Some(cred), &id, "SessionStart", r#"{"hook_event_name":"SessionStart","session_id":"sid-hook","prompt":"SECRET-PROMPT"}"#);
    assert_eq!(code, Some(0));
    wait_for(20, "the run to be going", || now().observed == ExecutionObserved::Running);
    assert_eq!(now().runtime_session.as_deref(), Some("sid-hook"));
    assert_eq!(run_hook(Some(&d), Some(cred), &id, "Notification", r#"{"notification_type":"permission_prompt","message":"SECRET-PROMPT"}"#).0, Some(0));
    wait_for(20, "the run to wait", || now().run_phase == Some(RunPhase::Waiting));
    assert_eq!(run_hook(Some(&d), Some(cred), &id, "Stop", "{}").0, Some(0));
    wait_for(20, "the run to be idle", || now().run_phase == Some(RunPhase::Idle));

    // whatever is wrong, the hook ends with 0 and quickly: no folder in the environment, a folder with no host, garbage on stdin, no credential
    // (a run an older host started: the hook is silent), a wrong one
    let nowhere = d.join("no-host-here");
    for (env_dir, credential, input) in [(None, Some(cred), "{}"), (Some(nowhere.as_path()), Some(cred), "{}"), (Some(d.as_path()), Some(cred), "not json at all"), (Some(d.as_path()), None, "{}"), (Some(d.as_path()), Some("0123456789abcdef0123456789abcdef"), "{}")] {
        let (code, took) = run_hook(env_dir, credential, &id, "Stop", input);
        assert_eq!(code, Some(0));
        assert!(took < Duration::from_secs(10), "{took:?}");
    }
    // a hook for a run that is not there changes nothing and fails nothing; nor does the credential of this run for another one
    assert_eq!(run_hook(Some(&d), Some(cred), "ex-nope", "Stop", "{}").0, Some(0));
    assert_eq!(now().run_phase, Some(RunPhase::Idle), "nothing of the above moved the phase");

    let _: Empty = client.call(Command::ExecutionCancel(IdRef { id: id.clone() })).unwrap();
    wait_for(30, "the run to end", || now().observed == ExecutionObserved::Exited);
    assert_eq!(now().outcome, Some(RunOutcome::Cancelled));
    let log: String = std::fs::read_dir(d.join("events")).unwrap().filter_map(|f| std::fs::read_to_string(f.unwrap().path()).ok()).collect();
    assert!(!log.contains("SECRET-PROMPT"), "what a prompt says stays out of the log");
    assert!(log.contains("execution.state"), "the phases are in the log");
    stop(&d, &client, pid);
}

/// QA of Phase 2 (IKE-133), by hand, never in CI: `cargo test --test host_process real_claude_interactive_haiku -- --ignored --nocapture`.
/// A real host process, a real `claude` (haiku, one short prompt, no tools) in a terminal of the host, in this repository's folder (one the
/// user has trusted), and the real hook program: the run must report the session id of Claude (SessionStart), go idle after the answer
/// (Stop) and end `cancelled` when cancelled. It uses the user's own Claude login (it reads nothing of it) and costs a few thousand tokens.
#[cfg(unix)]
#[test]
#[ignore = "runs the real claude with the user's login (haiku, a few thousand tokens)"]
fn real_claude_interactive_haiku() {
    // not `desktop_dir`: that one gives the process a home with no login (the keychain guard), and this run needs the user's own Claude login
    let d = TestDir(std::env::temp_dir().join(format!("ikp-realhaiku-{}", std::process::id() % 100000)));
    let _ = std::fs::remove_dir_all(&d.0);
    iketerm_lib::host_proto::proof::DesktopKey::ensure(&d, "local").unwrap();
    let client = ensure_host(&d, Path::new(EXE)).unwrap();
    let pid = client.hello.pid;
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_string_lossy().into_owned();
    let task: TaskOk = client.call(Command::TaskCreate(NewTask { title: "Real interactive".into(), prompt: "unused".into(), cwd: repo, repo: None, legacy: None, grant: None })).unwrap();
    let start = ExecutionStart {
        task: task.task.id.clone(),
        runtime: Some("claude".into()),
        mode: Some(RunMode::Interactive),
        session: Some("real-int".into()),
        cols: Some(100),
        rows: Some(30),
        // no prompt in the command (an interactive run takes flags only, IKE-274): it is typed into the terminal once Claude has started
        argv: ["claude", "--model", "claude-haiku-5-5", "--permission-mode", "default"].map(String::from).to_vec(),
        // as the Desktop starts a tab: not a Claude inside a Claude, and no API key
        env_remove: ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "ANTHROPIC_API_KEY"].map(String::from).to_vec(),
        ..Default::default()
    };
    let id = client.call::<ExecutionOk>(Command::ExecutionStart(start)).unwrap().execution.id;
    let now = || -> Execution { client.call::<TaskWithExecutions>(Command::TaskGet(IdRef { id: task.task.id.clone() })).unwrap().executions.pop().unwrap() };
    let phases = || -> Vec<String> {
        std::fs::read_dir(d.join("events"))
            .unwrap()
            .filter_map(|f| std::fs::read_to_string(f.unwrap().path()).ok())
            .flat_map(|t| t.lines().map(String::from).collect::<Vec<_>>())
            .filter_map(|l| serde_json::from_str::<serde_json::Value>(&l).ok())
            .filter(|v| v["type"].as_str().is_some_and(|t| t.starts_with("execution.")))
            .map(|v| format!("{} {}", v["type"].as_str().unwrap(), v["data"]["runPhase"].as_str().unwrap_or("")))
            .collect()
    };
    wait_for(120, "SessionStart: the run going with Claude's own session id", || now().observed == ExecutionObserved::Running);
    println!("session id of Claude: {:?}", now().runtime_session);
    assert!(now().runtime_session.as_deref().is_some_and(|s| s.len() >= 8), "{:?}", now());
    std::thread::sleep(Duration::from_secs(4));
    let _: Empty = client.call(Command::Write(Write { session: "real-int".into(), data: "Reply with the single word pong. Do not use any tool.\r".into() })).unwrap();
    wait_for(180, "Stop: the run idle after the answer", || now().run_phase == Some(RunPhase::Idle));
    println!("events: {:#?}", phases());
    let _: Empty = client.call(Command::ExecutionCancel(IdRef { id })).unwrap();
    wait_for(60, "the run to end", || now().observed == ExecutionObserved::Exited);
    assert_eq!(now().outcome, Some(RunOutcome::Cancelled));
    let log: String = std::fs::read_dir(d.join("events")).unwrap().filter_map(|f| std::fs::read_to_string(f.unwrap().path()).ok()).collect();
    assert!(!log.contains("single word pong"), "the prompt stays out of the log");
    stop(&d, &client, pid);
}

/// By hand, with a real `ssh` and a real `sshd`:
/// `QA_SSH=<json array: the whole ssh command, the remote command last> cargo test --test host_process a_real_ssh -- --ignored --nocapture`
#[test]
#[ignore = "needs a real sshd; run by hand (IKE-162)"]
fn a_real_ssh_reaches_the_host_and_the_host_stays() {
    use iketerm_lib::host::remote;
    let cmd: Vec<String> = serde_json::from_str(&std::env::var("QA_SSH").expect("QA_SSH")).unwrap();
    let d = dir("realssh");
    // the remote command is one string for the remote shell; the host binary is the one cargo built
    let mut cmd = cmd;
    cmd.push(format!("{} proxy --data-dir {}", env!("CARGO_BIN_EXE_iketerm-host"), d.display()));
    let spec = remote::HostSpec { ssh_command: Some(cmd), ..Default::default() };
    let c = remote::connect(&spec, Duration::from_secs(30)).expect("the host answers through the real ssh");
    assert!(c.hello.caps.iter().any(|x| x == CAP_TASKS));
    let list: ListOk = c.call(Command::List(Empty {})).unwrap();
    assert!(list.sessions.is_empty());
    let pid = c.hello.pid;
    println!("host pid {pid}, proto {:?}", c.hello.proto);
    drop(c);
    let local = HostClient::connect(d.as_path()).expect("the host stays after ssh ends");
    assert_eq!(local.hello.pid, pid);
    stop_by_pid(&d, pid);
}

/// By hand, never in CI (IKE-162): the same real `ssh` and `sshd` as above, and through them one real `claude` (haiku, one read-only step) in a
/// workflow of a remote host. The Desktop sends no env and no account. Same `QA_SSH` as the test above.
/// `QA_SSH=<json> cargo test --test host_process a_real_claude_runs -- --ignored --nocapture`
#[test]
#[ignore = "needs a real sshd and runs the real claude with the user's login (haiku, one short step)"]
fn a_real_claude_runs_a_workflow_on_the_host_behind_a_real_ssh() {
    use iketerm_lib::host::remote;
    let mut cmd: Vec<String> = serde_json::from_str(&std::env::var("QA_SSH").expect("QA_SSH")).unwrap();
    let d = dir("realclaude");
    // IKE-306 (AC9b): the remote host runs under the sshd login, so the temporary HOME of `dir` does not reach it, and a real `claude` needs the
    // real login. The audit chain is kept off the real login keychain another way: the data folder holds the file switch (macOS: no chain
    // route; Windows and Linux have none anyway). The start is then recorded unchained and marked "no key store", and no keychain item is made.
    std::fs::create_dir_all(&d).unwrap();
    std::fs::write(d.join("secrets.mode"), "file\n").unwrap();
    cmd.push(format!("{} proxy --data-dir {}", env!("CARGO_BIN_EXE_iketerm-host"), d.display()));
    let c = remote::connect(&remote::HostSpec { ssh_command: Some(cmd), ..Default::default() }, Duration::from_secs(30)).expect("host through ssh");
    assert!(c.hello.runtimes.iter().any(|r| r == "claude"), "the host found no claude: {:?}", c.hello.runtimes);
    let work = d.join("work");
    std::fs::create_dir_all(&work).unwrap();
    std::fs::write(work.join("notes.txt"), "alpha: 3\n").unwrap();
    let _ = c.request(Command::RoleSave(Role { id: "reader".into(), name: "Reader".into(), instruction: "You read files and report what is in them. You change nothing.".into(), outputs: "the number in the file".into(), ..Default::default() })).unwrap();
    let step = WorkflowStep { id: "read".into(), role: "reader".into(), task: "Read notes.txt in the current folder and say the number in it. Task: {{task}}".into() };
    let stage = Stage { id: "s1".into(), name: "Read".into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, checks: vec![], steps: vec![step], fix_loop: None, gate: String::new(), push: false };
    let _ = c.request(Command::WorkflowSave(Workflow { id: "wf-remote".into(), name: "Remote".into(), description: String::new(), stages: vec![stage], builtin: None })).unwrap();
    let run: WorkflowRun = c
        .call::<WfRunOk>(Command::WfRunStart(WfRunStart {
            workflow: "wf-remote".into(),
            task: "Say the number of notes.txt".into(),
            ticket: "REAL-5".into(),
            cwd: work.to_string_lossy().into(),
            runtime: Some("claude".into()),
            model: Some("claude-haiku-5-5".into()),
            permissions: Some(PermissionsArg { mode: None, allow: ["Read", "Grep", "Glob"].map(String::from).to_vec(), deny: ["Bash", "Edit", "Write", "NotebookEdit"].map(String::from).to_vec() }),
            limits: Some(LimitsArg { max_turns: Some(6), max_budget_usd: None, max_seconds: Some(240) }),
            ..Default::default()
        }))
        .unwrap()
        .run;
    let end = Instant::now() + Duration::from_secs(300);
    let got = loop {
        let got = c.call::<WfRunOk>(Command::WfRunGet(IdRef { id: run.id.clone() })).unwrap().run;
        if got.state != RunState::Running {
            break got;
        }
        assert!(Instant::now() < end, "gave up waiting for the run");
        std::thread::sleep(Duration::from_millis(500));
    };
    for p in &got.stages[0].steps {
        println!("{}: {:?} note {:?}", p.id, p.state, p.note);
    }
    assert_eq!(got.state, RunState::Done, "{got:?}");
    // the start was not refused for want of a key, and its row is unchained and marked: no key row, no key made, nothing in a key store
    let db = rusqlite::Connection::open_with_flags(d.join("host.db"), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    let audit: Vec<(String, i64, Option<String>)> = db
        .prepare("SELECT kind, keyed, key_id FROM audit_log ORDER BY num")
        .unwrap()
        .query_map([], |x| Ok((x.get(0)?, x.get(1)?, x.get(2)?)))
        .unwrap()
        .map(|x| x.unwrap())
        .collect();
    assert_eq!(audit.first().map(|a| a.0.as_str()), Some("wfrun.started"), "{audit:?}");
    assert!(audit.iter().all(|(k, keyed, key)| *keyed == 0 && key.as_deref() == Some("none") && !k.starts_with("key.")), "every row unchained and marked `none`, no key row: {audit:?}");
    assert!(!d.join("secrets.json").exists(), "no chain key in a file");
    let pid = c.hello.pid;
    drop(c);
    let _ = HostClient::connect(d.as_path()).unwrap();
    stop_by_pid(&d, pid);
}

/// By hand, never in CI, macOS only (IKE-306): the audit chain key through the REAL login keychain. Every other test uses a stand-in store or a
/// home with no login keychain, so this is the one that runs `/usr/bin/security` against the developer's own keychain. The host and its data
/// folder are fresh and temporary (never `~/.iketerm` or `~/.iketerm-dev`); the one item it makes (service `ikeTerm-token`, account of
/// `audit:<scope>` for that folder) is deleted at the end by exact service and account, also when an assertion fails. No other item is read,
/// listed or touched, and the key value is never read, printed or compared: only `num, kind, keyed` of the table and the answers' status.
/// `cargo test --manifest-path src-tauri/Cargo.toml --test host_process a_real_login_keychain -- --ignored --nocapture` (alone: the HOME must be real).
#[cfg(target_os = "macos")]
#[test]
#[ignore = "uses the real login keychain: makes and deletes one item of its own"]
fn a_real_login_keychain_holds_the_audit_chain_key_of_a_fresh_data_folder() {
    use iketerm_lib::host_proto::audit::{AuditListOk, AuditStatus, AuditVerifyOk};
    use sha2::{Digest, Sha256};
    let hex = |b: &[u8]| b.iter().map(|x| format!("{x:02x}")).collect::<String>();
    // the real home: another test of this process may have set a temporary one
    let home = std::fs::canonicalize(std::env::var_os("HOME").expect("HOME")).expect("HOME resolves");
    let login = home.join("Library/Keychains/login.keychain-db");
    assert!(login.is_file() && !home.starts_with(std::env::temp_dir()), "run this test alone, with the real HOME ({home:?} holds no login keychain)");
    // a fresh data folder of its own; a short name (a socket path may not be long)
    let path = std::env::temp_dir().join(format!("ikp-realkc-{}", std::process::id() % 100000));
    let _ = std::fs::remove_dir_all(&path);
    std::fs::create_dir_all(&path).unwrap();
    iketerm_lib::host_proto::proof::DesktopKey::ensure(&path, "local").unwrap();
    // the item the host will make: service `ikeTerm-token`, account `<scope>-<first 32 hex of SHA-256 of the name>`, scope the first 16 hex of
    // SHA-256 of the folder's real path (keychain/store.rs `account_of` and `scope`); the name is the audit's own
    let real = std::fs::canonicalize(&path).unwrap();
    let scope = hex(&Sha256::digest(real.as_os_str().as_encoded_bytes())[..8]);
    let name = iketerm_lib::host::audit::chain_key_name(&path);
    assert!(name.starts_with("audit:") && name == format!("audit:{scope}"), "the name of the key of this folder");
    let account = format!("{scope}-{}", hex(&Sha256::digest(name.as_bytes())[..16]));
    /// Deletes the item by its exact service and account, whatever the test did; the last thing to run (it is declared before the folder).
    struct Item(String, PathBuf);
    impl Drop for Item {
        fn drop(&mut self) {
            let _ = Proc::new("/usr/bin/security").args(["delete-generic-password", "-s", "ikeTerm-token", "-a", &self.0]).arg(&self.1).output();
        }
    }
    let _item = Item(account, login);
    let d = TestDir(path);
    let exe = Path::new(env!("CARGO_BIN_EXE_iketerm-host"));
    let new_item = |title: &str| ItemCreate { title: title.into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: Some(ItemStatus::Todo), parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: None };
    // what the table holds: number, kind, keyed, and nothing else
    let table = |d: &Path| -> Vec<(i64, String, i64)> {
        let db = rusqlite::Connection::open(d.join("host.db")).unwrap();
        let mut q = db.prepare("SELECT num, kind, keyed FROM audit_log ORDER BY num").unwrap();
        q.query_map([], |x| Ok((x.get(0)?, x.get(1)?, x.get(2)?))).unwrap().map(|x| x.unwrap()).collect()
    };
    let checked = |c: &HostClient, rows: u64| {
        let v: AuditVerifyOk = c.call(Command::AuditVerify(Empty {})).expect("audit.verify");
        assert_eq!((v.status, v.rows, v.first_bad), (AuditStatus::Ok, rows, None), "verify: status {:?}, why {:?}, ranges {:?}", v.status, v.why, v.ranges);
        assert_eq!(v.flag.key_kind, "keychain");
        assert!(!v.flag.reasons.iter().any(|r| r == "no_key_store"), "reasons {:?}", v.flag.reasons);
        let l: AuditListOk = c.call(Command::AuditList(iketerm_lib::host_proto::audit::AuditList::default())).expect("audit.list");
        assert_eq!(l.rows.len() as u64, rows);
        assert_eq!(l.flag.key_kind, "keychain");
        assert!(!l.flag.reasons.iter().any(|r| r == "no_key_store"), "reasons {:?}", l.flag.reasons);
    };

    // round one: a fresh host, one decision that needs the key
    let c = ensure_host(&d, exe).expect("iketerm-host starts");
    assert_eq!(c.proof, iketerm_lib::host::client::Proof::Accepted);
    assert!(c.hello.caps.iter().any(|x| x == CAP_AUDIT), "the host lists the audit cap");
    let made: ItemOk = c.call(Command::ItemCreate(new_item("real keychain smoke"))).expect("the decision is not refused");
    assert_eq!(made.item.status, ItemStatus::Todo);
    checked(&c, 2);
    let first: Vec<(i64, String)> = table(&d).into_iter().map(|(n, k, keyed)| { assert_eq!(keyed, 1, "row {n} {k} is keyed"); (n, k) }).collect();
    assert_eq!(first, [(1, "key.created".to_string()), (2, "item.created".to_string())]);

    // round two: the host ends and a new one starts on the same folder: the key is read from the Keychain, not made again
    let pid = c.hello.pid;
    let _ = c.request(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill }));
    drop(c);
    wait_for(30, "the first host to end", || !alive(pid) && read_host_info(&d).is_none());
    let c = ensure_host(&d, exe).expect("a second host starts on the same folder");
    assert_ne!(c.hello.pid, pid);
    checked(&c, 2);
    c.call::<ItemOk>(Command::ItemCreate(new_item("real keychain smoke, again"))).expect("a decision after the restart is not refused");
    checked(&c, 3);
    let rows = table(&d);
    assert_eq!(rows.iter().map(|r| (r.0, r.1.as_str(), r.2)).collect::<Vec<_>>(), [(1, "key.created", 1), (2, "item.created", 1), (3, "item.created", 1)], "no second key.created and no audit.restarted");
}

/// IKE-366: exit code 3 is another host holding `host.lock`, which is no failure of the start: the client goes on connecting.
#[test]
fn a_started_host_that_finds_the_lock_held_does_not_fail_the_start_early() {
    let d = desktop_dir("lockheld");
    let lock = std::fs::File::create(d.join("host.lock")).unwrap();
    lock.try_lock().unwrap();
    // the first run of a new binary is slow on macOS: without this the process may not have ended within the budget
    let _ = Proc::new(EXE).arg("--host").output();
    let (budget, begun) = (Duration::from_millis(800), Instant::now());
    assert!(iketerm_lib::host::client::ensure_host_within(&d, Path::new(EXE), budget).is_err());
    let took = begun.elapsed();
    assert!(took >= budget && took < Duration::from_secs(3), "{took:?}");
}

/// IKE-366: a started process that ends fails the start at once, with the reason it wrote to `host.log`.
#[test]
fn a_started_host_that_cannot_start_fails_the_start_at_once_with_its_reason() {
    let d = desktop_dir("cannotstart");
    // a folder where the lock file goes: the host cannot open it
    std::fs::create_dir_all(d.join("host.lock")).unwrap();
    let begun = Instant::now();
    match iketerm_lib::host::client::ensure_host_within(&d, Path::new(EXE), Duration::from_secs(30)) {
        Err(iketerm_lib::host::client::ClientError::NoHost(m)) | Err(iketerm_lib::host::client::ClientError::Io(m)) => assert!(m.contains("host: cannot start"), "{m}"),
        other => panic!("expected a failure: {:?}", other.map(|_| ())),
    }
    assert!(begun.elapsed() < Duration::from_secs(20), "{:?}", begun.elapsed());
}

// ---- the language of a host (docs/host-language-spec.md) ----

const NO_ITEM_VI: &str = "không có Việc này";
const NO_ITEM_EN: &str = "no such Việc";

/// What a host says about a Việc it does not have: a sentence in the host's language. The connection asked says no language of its own.
fn says(c: &HostClient) -> String {
    match c.call::<serde_json::Value>(Command::ItemGet(ItemGet { id: "wi-000000000000".into() })) {
        Err(ClientError::Failed(e)) => e.message,
        other => panic!("a Việc that is not there: {other:?}"),
    }
}

/// The loop-back to `d`, proving the key `id` kept in `keys`.
fn loopback_as(d: &Path, keys: &Path, id: &str) -> iketerm_lib::host::remote::HostSpec {
    iketerm_lib::host::remote::HostSpec { proof_key: Some((keys.to_path_buf(), id.to_string())), ..loopback(d) }
}

fn connect_loopback(d: &Path, keys: &Path, id: &str) -> HostClient {
    iketerm_lib::host::remote::connect(&loopback_as(d, keys, id), Duration::from_secs(20)).expect("the host answers through the proxy")
}

fn say(c: &HostClient, lang: &str) -> Result<Empty, ClientError> {
    c.call(Command::LanguageSet(LanguageSet { lang: lang.into() }))
}

fn saved(d: &Path) -> Option<String> {
    std::fs::read_to_string(d.join("host.lang")).ok()
}

/// Ends the host of `d` and keeps the folder.
fn end(d: &Path, c: &HostClient) {
    let pid = c.hello.pid;
    let _ = c.request(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill }));
    wait_for(30, "the host process to end", || !alive(pid) && read_host_info(d).is_none());
}

#[test]
fn each_host_of_a_desktop_speaks_the_language_its_page_said_last() {
    use iketerm_lib::pty_host::{init, recover, HostLink};
    let (dl, dr) = (desktop_dir("langlocal"), dir("langremote"));
    // both were told English before this app started
    for d in [dl.as_path(), dr.as_path()] {
        std::fs::create_dir_all(d).unwrap();
        std::fs::write(d.join("host.lang"), "en\n").unwrap();
    }
    let (page, link) = (Arc::new(Pushes::default()), HostLink::default());
    init(&link, dl.as_path(), Path::new(EXE), page.clone());
    link.start_remote("r1", loopback(dr.as_path())).unwrap();
    let (local, remote) = (link.core_for(None).unwrap(), link.core_for(Some("r1")).unwrap());
    let here = || says(&HostClient::connect(dl.as_path()).unwrap());
    let there = || says(&connect_loopback(dr.as_path(), dl.as_path(), "r1"));
    let both = |what: &str, want: &str| wait_for(30, what, || here() == want && there() == want);

    // the page has said nothing yet: what was saved stays
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!((here(), there()), (NO_ITEM_EN.to_string(), NO_ITEM_EN.to_string()));
    link.set_language("vi");
    both("Vietnamese on both", NO_ITEM_VI);
    link.set_language("en");
    both("English on both", NO_ITEM_EN);
    for lang in ["vi", "en", "vi"] {
        link.set_language(lang);
    }
    both("the last of three quick switches", NO_ITEM_VI);
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!((here(), there()), (NO_ITEM_VI.to_string(), NO_ITEM_VI.to_string()));

    // a switch made while this machine's host is gone reaches the one the app brings back
    kill_pid(local.host_pid());
    wait_for(30, "the loss of the local host", || local.is_lost());
    link.set_language("en");
    recover(&link, dl.as_path(), Path::new(EXE), page.clone()).expect("a new host");
    both("English after the local host came back", NO_ITEM_EN);
    assert_eq!(saved(dl.as_path()).as_deref(), Some("en\n"));

    // and one made while a remote host is gone
    kill_pid(remote.host_pid());
    wait_for(30, "the loss of the remote host", || page.count("host-state", "r1", Some("lost")) >= 1);
    link.set_language("vi");
    wait_for(30, "the remote host again", || page.count("host-state", "r1", Some("connected")) >= 2);
    both("Vietnamese after the remote host came back", NO_ITEM_VI);
    assert_eq!((saved(dl.as_path()), saved(dr.as_path())), (Some("vi\n".into()), Some("vi\n".into())));

    link.stop_remotes();
    let c = connect_loopback(dr.as_path(), dl.as_path(), "r1");
    end(dr.as_path(), &c);
    let c = HostClient::connect(dl.as_path()).unwrap();
    end(dl.as_path(), &c);
}

#[test]
fn a_host_keeps_the_language_it_was_told_over_a_restart_and_takes_only_one_it_has() {
    let d = desktop_dir("langkeep");
    let c = ensure_host(&d, Path::new(EXE)).unwrap();
    assert!(c.hello.caps.iter().any(|x| x == CAP_LANGUAGE));
    assert_eq!((says(&c), saved(&d)), (NO_ITEM_VI.to_string(), None), "a host that was never told");

    // a connection that only showed the token changes nothing
    let other = HostClient::connect_as(&d, Duration::from_secs(10), "helper").unwrap();
    assert!(matches!(say(&other, "en"), Err(ClientError::Failed(e)) if e.code == ErrorCode::Forbidden));
    for bad in ["ja", "", "en\n", "../en"] {
        assert!(matches!(say(&c, bad), Err(ClientError::Failed(e)) if e.code == ErrorCode::InvalidArgs), "{bad:?}");
    }
    assert_eq!((says(&c), saved(&d)), (NO_ITEM_VI.to_string(), None), "a refusal changes nothing, and the connection answers on");

    say(&c, "en").unwrap();
    assert_eq!((says(&c), saved(&d)), (NO_ITEM_EN.to_string(), Some("en\n".into())));
    end(&d, &c);
    let c = ensure_host(&d, Path::new(EXE)).unwrap();
    assert_eq!(says(&c), NO_ITEM_EN, "a restarted host, with no language said");

    // a folder that cannot take the file: the language stays, the connection goes on
    std::fs::remove_file(d.join("host.lang")).unwrap();
    std::fs::create_dir(d.join("host.lang")).unwrap();
    assert!(matches!(say(&c, "vi"), Err(ClientError::Failed(e)) if e.code == ErrorCode::Internal));
    assert_eq!(says(&c), NO_ITEM_EN);
    end(&d, &c);
}

#[test]
fn of_two_accepted_desktops_the_last_to_speak_decides_and_a_waiting_or_removed_one_changes_nothing() {
    use iketerm_lib::host_proto::proof::DesktopKey;
    let (d, d2) = (desktop_dir("langfirst"), dir("langsecond"));
    DesktopKey::ensure(&d2, "second").unwrap();
    let key = DesktopKey::load(&d2, "second").unwrap().unwrap().public();
    let first = ensure_host(&d, Path::new(EXE)).unwrap();
    let second = connect_loopback(&d, &d2, "second");
    let refused = |c: &HostClient, lang: &str| matches!(say(c, lang), Err(ClientError::Failed(e)) if e.code == ErrorCode::Forbidden);

    assert!(refused(&second, "en"), "a key that waits");
    assert_eq!((says(&first), saved(&d)), (NO_ITEM_VI.to_string(), None));
    first.call::<DesktopKeysOk>(Command::DesktopKeyAccept(DesktopKeyRef { public_key: key.clone() })).unwrap();
    say(&second, "en").unwrap();
    assert_eq!(says(&first), NO_ITEM_EN);
    say(&first, "vi").unwrap();
    assert_eq!(says(&second), NO_ITEM_VI);
    say(&second, "en").unwrap();
    assert_eq!(says(&first), NO_ITEM_EN);
    first.call::<DesktopKeysOk>(Command::DesktopKeyRemove(DesktopKeyRef { public_key: key })).unwrap();
    assert!(refused(&second, "vi"), "a removed key");
    assert_eq!((says(&first), saved(&d)), (NO_ITEM_EN.to_string(), Some("en\n".into())));
    drop(second);
    end(&d, &first);
}

#[test]
fn stop_automatic_of_both_programs_speaks_the_language_its_folder_was_told() {
    let d = desktop_dir("langstop");
    for exe in [EXE, env!("CARGO_BIN_EXE_iketerm-host")] {
        let c = ensure_host(&d, Path::new(EXE)).unwrap();
        say(&c, "en").unwrap();
        let run = || {
            let out = Proc::new(exe).args(["stop-automatic", "--data-dir"]).arg(d.as_path()).output().unwrap();
            assert!(out.status.success(), "{exe}: {out:?}");
            String::from_utf8_lossy(&out.stdout).into_owned()
        };
        let with_a_host = run();
        assert!(with_a_host.starts_with("The host's automatic work is stopped"), "{exe}: {with_a_host}");
        end(&d, &c);
        let with_none = run();
        assert!(with_none.starts_with("The stop is written into host.db"), "{exe}: {with_none}");
    }
}
