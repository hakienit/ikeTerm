//! W0 spike (Linear IKE-87): can a detached "host" process keep a PTY and its child alive after the process that started it exits?
//!
//! `parent [--job] <dir>`  starts a host detached from itself, waits until the host reports output, then exits.
//!                         `--job` (Windows) first puts the parent in a job object that kills its members when the parent
//!                         exits, the worst case for an app launched inside a job: the host has to break away from it.
//! `host <dir> <secs>`     opens a PTY running a command that prints a tick every 200 ms, appends the output to `<dir>/out.log`,
//!                         writes `host.pid`, `child.pid`, `ready`, and after `secs` seconds stops the child and writes `host.done`.
//! `check <dir>`           run after the parent is gone: both pids are alive, `host.done` is absent, and `out.log` still grows.
use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let code = match args.first().map(String::as_str) {
        Some("parent") => parent(&args[1..]),
        Some("host") if args.len() >= 3 => host(Path::new(&args[1]), args[2].parse().unwrap_or(25)),
        Some("check") if args.len() >= 2 => check(Path::new(&args[1])),
        _ => {
            eprintln!("usage: host-spike parent [--job] <dir> | host <dir> <secs> | check <dir>");
            2
        }
    };
    std::process::exit(code);
}

fn wait_for(path: &Path, secs: u64) -> bool {
    let end = Instant::now() + Duration::from_secs(secs);
    while Instant::now() < end {
        if path.exists() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    false
}

fn parent(args: &[String]) -> i32 {
    let job = args.iter().any(|a| a == "--job");
    let Some(dir) = args.iter().find(|a| !a.starts_with("--")).map(PathBuf::from) else {
        eprintln!("parent needs a directory");
        return 2;
    };
    fs::create_dir_all(&dir).unwrap();
    if job {
        #[cfg(windows)]
        println!("parent: in a kill-on-close job: {}", win::enter_kill_on_close_job());
        #[cfg(not(windows))]
        println!("parent: --job only applies on Windows");
    }
    let exe = std::env::current_exe().unwrap();
    let log = File::create(dir.join("host.log")).unwrap();
    let make = || {
        let mut cmd = Command::new(&exe);
        cmd.args(["host", &dir.to_string_lossy(), "25"])
            .stdin(Stdio::null())
            .stdout(Stdio::from(log.try_clone().unwrap()))
            .stderr(Stdio::from(log.try_clone().unwrap()));
        cmd
    };
    let (spawned, how) = spawn_detached(make);
    let _ = fs::write(dir.join("spawn.txt"), how);
    println!("parent: host spawned ({how})");
    drop(spawned); // never wait for it: the parent must be able to exit first
    if !wait_for(&dir.join("ready"), 20) {
        eprintln!("parent: the host never reported output; see {}", dir.join("host.log").display());
        return 1;
    }
    println!("parent: host is up, parent exits now");
    0
}

#[cfg(unix)]
fn spawn_detached(make: impl Fn() -> Command) -> (std::io::Result<std::process::Child>, &'static str) {
    use std::os::unix::process::CommandExt;
    let mut cmd = make();
    // A new session: no controlling terminal, and a hangup sent to the parent's session does not reach the host.
    unsafe {
        cmd.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    (cmd.spawn(), "setsid")
}

#[cfg(windows)]
fn spawn_detached(make: impl Fn() -> Command) -> (std::io::Result<std::process::Child>, &'static str) {
    use std::os::windows::process::CommandExt;
    const DETACHED_PROCESS: u32 = 0x0000_0008;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
    // Breaking away is refused (access denied) when the job does not allow it: then fall back to staying in the job.
    match make().creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_BREAKAWAY_FROM_JOB).spawn() {
        Ok(child) => (Ok(child), "detached+breakaway"),
        Err(_) => (make().creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP).spawn(), "detached (breakaway refused)"),
    }
}

fn host(dir: &Path, secs: u64) -> i32 {
    fs::write(dir.join("host.pid"), std::process::id().to_string()).unwrap();
    let pair = match native_pty_system().openpty(PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 }) {
        Ok(p) => p,
        Err(e) => {
            eprintln!("host: openpty failed: {e}");
            return 1;
        }
    };
    #[cfg(unix)]
    let cmd = {
        let mut c = CommandBuilder::new("sh");
        c.args(["-c", "i=0; while :; do echo tick $i; i=$((i+1)); sleep 0.2; done"]);
        c
    };
    #[cfg(windows)]
    let cmd = {
        let mut c = CommandBuilder::new("powershell");
        c.args(["-NoProfile", "-Command", "$i=0; while ($true) { 'tick ' + $i; $i++; Start-Sleep -Milliseconds 200 }"]);
        c
    };
    let mut child = match pair.slave.spawn_command(cmd) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("host: spawn failed: {e}");
            return 1;
        }
    };
    drop(pair.slave);
    fs::write(dir.join("child.pid"), child.process_id().unwrap_or(0).to_string()).unwrap();
    let mut reader = pair.master.try_clone_reader().unwrap();
    let mut writer = pair.master.take_writer().unwrap();
    let out_path = dir.join("out.log");
    let ready = dir.join("ready");
    std::thread::spawn(move || {
        let mut out = OpenOptions::new().create(true).append(true).open(&out_path).unwrap();
        let mut buf = [0u8; 4096];
        // ConPTY opens with a cursor position query (ESC [ 6 n) and sends nothing more until a terminal answers it. In the app
        // xterm.js answers; a host with no window attached must answer itself. Found by the first Windows CI run of this spike:
        // output stopped at 4 bytes, exactly that query.
        let mut tail: Vec<u8> = Vec::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    tail.extend_from_slice(&buf[..n]);
                    if tail.windows(4).any(|w| w == b"\x1b[6n") {
                        let _ = writer.write_all(b"\x1b[1;1R");
                        let _ = writer.flush();
                        tail.clear();
                    } else if tail.len() > 3 {
                        tail.drain(..tail.len() - 3);
                    }
                    let _ = out.write_all(&buf[..n]);
                    let _ = out.flush();
                    if !ready.exists() {
                        let _ = fs::write(&ready, "1");
                    }
                }
            }
        }
    });
    std::thread::sleep(Duration::from_secs(secs));
    let _ = child.kill();
    let _ = child.wait();
    fs::write(dir.join("host.done"), "1").unwrap();
    0
}

fn pid_of(dir: &Path, name: &str) -> Option<u32> {
    fs::read_to_string(dir.join(name)).ok()?.trim().parse().ok()
}

#[cfg(unix)]
fn alive(pid: u32) -> bool {
    // EPERM still means the process exists.
    unsafe { libc::kill(pid as i32, 0) == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM) }
}

#[cfg(windows)]
fn alive(pid: u32) -> bool {
    let out = Command::new("tasklist").args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"]).output();
    out.map(|o| String::from_utf8_lossy(&o.stdout).contains(&format!("\"{pid}\""))).unwrap_or(false)
}

fn check(dir: &Path) -> i32 {
    let (Some(host_pid), Some(child_pid)) = (pid_of(dir, "host.pid"), pid_of(dir, "child.pid")) else {
        println!("check: FAIL no pid files");
        return 1;
    };
    let size = || fs::metadata(dir.join("out.log")).map(|m| m.len()).unwrap_or(0);
    let (a, b) = (alive(host_pid), alive(child_pid));
    let done = dir.join("host.done").exists();
    let s1 = size();
    std::thread::sleep(Duration::from_millis(1500));
    let s2 = size();
    let how = fs::read_to_string(dir.join("spawn.txt")).unwrap_or_default();
    println!("check: spawn={how} host_alive={a} child_alive={b} done_early={done} out.log {s1} -> {s2} bytes");
    if a && b && !done && s2 > s1 {
        println!("check: PASS the host and its PTY child outlived the parent, output still flows");
        0
    } else {
        println!("check: FAIL");
        1
    }
}

#[cfg(windows)]
mod win {
    use windows_sys::Win32::System::JobObjects::*;
    use windows_sys::Win32::System::Threading::GetCurrentProcess;

    /// Puts this process in a job that kills its members when the last handle to it closes (here: when this process exits),
    /// and lets members break away. The handle is leaked on purpose.
    pub fn enter_kill_on_close_job() -> bool {
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return false;
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK;
            SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info as *const _ as *const _, std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32) != 0
                && AssignProcessToJobObject(job, GetCurrentProcess()) != 0
        }
    }
}
