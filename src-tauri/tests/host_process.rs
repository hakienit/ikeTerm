//! The host as the operating system sees it: a separate `iketerm --host` process that a client starts and that outlives its clients.
use iketerm_lib::host::client::{ensure_host, HostClient};
use iketerm_lib::host_proto::auth::{host_info_path, read_host_info};
use iketerm_lib::host_proto::*;
use iketerm_lib::pty::Launch;
use iketerm_lib::pty_host::{Emit, LinkCore};
use std::sync::{Arc, Mutex};
use std::path::{Path, PathBuf};
use std::process::Command as Proc;
use std::time::{Duration, Instant};

const EXE: &str = env!("CARGO_BIN_EXE_iketerm");

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("ikp-{name}-{}", std::process::id() % 100000));
    let _ = std::fs::remove_dir_all(&d);
    d
}

fn spawn_ticker(c: &HostClient, session: &str) {
    let argv: Vec<String> = if cfg!(windows) {
        ["powershell", "-NoProfile", "-Command", "$i=0; while ($true) { 'tick ' + $i; $i++; Start-Sleep -Milliseconds 200 }"].map(String::from).to_vec()
    } else {
        ["sh", "-c", "i=0; while :; do echo tick $i; i=$((i+1)); sleep 0.2; done"].map(String::from).to_vec()
    };
    let r = c
        .request(Command::Spawn(Spawn { session: session.into(), cols: 80, rows: 24, argv, cwd: None, env: Default::default(), env_remove: vec![] }))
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

#[test]
fn a_client_starts_a_host_process_that_keeps_a_session_after_the_client_is_gone() {
    let d = dir("keep");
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
    let d = dir("race");
    let handles: Vec<_> = (0..3)
        .map(|_| {
            let d = d.clone();
            std::thread::spawn(move || ensure_host(&d, Path::new(EXE)).map(|c| c.hello.pid))
        })
        .collect();
    let pids: Vec<u32> = handles.into_iter().map(|h| h.join().unwrap().expect("every client gets a host")).collect();
    assert!(pids.windows(2).all(|w| w[0] == w[1]), "one host for all: {pids:?}");
    // starting a host in a folder that has one exits quietly with 3
    let code = Proc::new(EXE).args(["--host", "--data-dir"]).arg(&d).status().unwrap().code();
    assert_eq!(code, Some(3));
    let c = HostClient::connect(&d).unwrap();
    stop(&d, &c, pids[0]);
}

#[test]
fn a_host_killed_by_hand_is_replaced_by_the_next_client() {
    let d = dir("crash");
    let first = ensure_host(&d, Path::new(EXE)).unwrap();
    let pid = first.hello.pid;
    drop(first);
    #[cfg(unix)]
    Proc::new("kill").args(["-9", &pid.to_string()]).status().unwrap();
    #[cfg(windows)]
    Proc::new("taskkill").args(["/F", "/PID", &pid.to_string()]).status().unwrap();
    wait_for(10, "the host to die", || !alive(pid));
    assert!(host_info_path(&d).exists(), "it left its host.json behind");
    let next = ensure_host(&d, Path::new(EXE)).expect("a new host takes over the folder");
    assert_ne!(next.hello.pid, pid);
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
    let d = dir("lost");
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
    let _ = std::fs::remove_dir_all(&d);
}
