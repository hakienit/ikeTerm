//! What a terminal's program does when the process that holds its terminal is killed (IKE-512). That process is this test binary,
//! which opens a terminal through `Host::spawn` as the host does.

use super::{Host, NoObserver, RING_BYTES};
use crate::host_proto::Spawn;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// For what may be slow on a busy machine; not the time a program has to end.
const LONG: Duration = Duration::from_secs(60);
const END_WITHIN: Duration = Duration::from_secs(10);

/// The arguments that run `helper` in this test binary.
fn helper_args() -> Vec<String> {
    let module = module_path!().split_once("::").map_or("", |x| x.1);
    ["--exact", &format!("{module}::helper"), "--ignored", "--nocapture", "--test-threads=1"].map(String::from).to_vec()
}

fn part(name: &str, file: &Path) -> Command {
    let mut cmd = Command::new(std::env::current_exe().unwrap());
    cmd.args(helper_args()).env("IKT_TERM_PART", name).env("IKT_TERM_FILE", file);
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    cmd
}

fn folder(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("iketerm-term-end-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// The default shell of the system, with nothing of the user's read.
fn shell() -> Vec<String> {
    let argv: &[&str] = if cfg!(windows) { &["powershell.exe", "-NoProfile", "-NoLogo"] } else { &["/bin/sh"] };
    argv.iter().map(|s| s.to_string()).collect()
}

fn terminal(argv: Vec<String>, env: &[(&str, &str)]) -> Spawn {
    let env = env.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    Spawn { session: "s".into(), cols: 80, rows: 24, argv, cwd: None, env, env_remove: vec![], allow_env: None }
}

fn say(file: &Path, what: &str) {
    let tmp = file.with_extension("tmp");
    std::fs::write(&tmp, what).unwrap();
    std::fs::rename(&tmp, file).unwrap();
}

fn within(limit: Duration, mut ok: impl FnMut() -> bool) -> bool {
    let end = Instant::now() + limit;
    while !ok() {
        if Instant::now() >= end {
            return false;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    true
}

/// The process a test started to hold a terminal. Only it is killed, never what it started.
struct Holder(Child);

impl Holder {
    /// Starts it and waits for what it, or the program in its terminal, says.
    fn start(name: &str, file: &Path) -> (Holder, String) {
        let holder = Holder(part(name, file).spawn().unwrap());
        assert!(within(LONG, || file.exists()), "{name}: nothing was said");
        (holder, std::fs::read_to_string(file).unwrap())
    }

    fn kill(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

impl Drop for Holder {
    fn drop(&mut self) {
        self.kill();
    }
}

/// A process to watch, taken while it runs. One still running when the test is over is ended.
#[cfg(unix)]
struct Watched(i32);

#[cfg(unix)]
impl Watched {
    fn new(pid: u32) -> Watched {
        Watched(pid as i32)
    }

    fn running(&self) -> bool {
        // SAFETY: signal 0 only asks whether the process is there.
        unsafe { libc::kill(self.0, 0) == 0 }
    }
}

#[cfg(unix)]
impl Drop for Watched {
    fn drop(&mut self) {
        if self.running() {
            // SAFETY: a process this test started, through the holder.
            unsafe { libc::kill(self.0, libc::SIGKILL) };
        }
    }
}

/// The same by a handle, so that a pid given out again is not taken for this process.
#[cfg(windows)]
struct Watched(windows_sys::Win32::Foundation::HANDLE);

#[cfg(windows)]
impl Watched {
    fn new(pid: u32) -> Watched {
        use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE};
        // SAFETY: a plain call; the handle is checked here and closed once, on drop.
        let h = unsafe { OpenProcess(PROCESS_SYNCHRONIZE | PROCESS_TERMINATE, 0, pid) };
        assert!(!h.is_null(), "process {pid}: {}", std::io::Error::last_os_error());
        Watched(h)
    }

    fn running(&self) -> bool {
        // SAFETY: the handle is held by `self`.
        unsafe { windows_sys::Win32::System::Threading::WaitForSingleObject(self.0, 0) != windows_sys::Win32::Foundation::WAIT_OBJECT_0 }
    }
}

#[cfg(windows)]
impl Drop for Watched {
    fn drop(&mut self) {
        // SAFETY: the handle is held by `self` and closed once; the process is one this test started, through the holder.
        unsafe {
            if self.running() {
                windows_sys::Win32::System::Threading::TerminateProcess(self.0, 1);
            }
            windows_sys::Win32::Foundation::CloseHandle(self.0);
        }
    }
}

/// The console hosts `parent` started that are running. By name too: the number of a parent that is gone may be another's by now.
#[cfg(windows)]
fn console_hosts_of(parent: u32) -> Vec<u32> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    let mut out = Vec::new();
    // SAFETY: plain calls on a struct of this function; the handle is checked and closed once.
    unsafe {
        let all = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        assert!(all != INVALID_HANDLE_VALUE);
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(all, &mut entry);
        while more != 0 {
            let end = entry.szExeFile.iter().position(|c| *c == 0).unwrap_or(entry.szExeFile.len());
            let name = String::from_utf16_lossy(&entry.szExeFile[..end]).to_lowercase();
            if entry.th32ParentProcessID == parent && matches!(name.as_str(), "conhost.exe" | "openconsole.exe") {
                out.push(entry.th32ProcessID);
            }
            more = Process32NextW(all, &mut entry);
        }
        CloseHandle(all);
    }
    out
}

/// Not a test: what the others start as a process. It does nothing unless `IKT_TERM_PART` names a part.
#[test]
#[ignore = "a process that other tests start"]
fn helper() {
    let Ok(name) = std::env::var("IKT_TERM_PART") else { return };
    let file = PathBuf::from(std::env::var_os("IKT_TERM_FILE").unwrap());
    let host = Host::new(Arc::new(NoObserver), RING_BYTES);
    match name.as_str() {
        // holds a terminal with the shell in it, and says the shell's pid as soon as the terminal is open
        "holder" => {
            let pid = host.spawn(&terminal(shell(), &[])).unwrap().pid;
            say(&file, &pid.unwrap().to_string());
        }
        // holds a terminal whose program is this binary as `program`, which says the pids
        "holder-of-program" => {
            let mut argv = vec![std::env::current_exe().unwrap().to_string_lossy().into_owned()];
            argv.extend(helper_args());
            host.spawn(&terminal(argv, &[("IKT_TERM_PART", "program"), ("IKT_TERM_FILE", &file.to_string_lossy())])).unwrap();
        }
        // starts a program apart from the terminal, as an editor or a browser is started, then leaves the terminal's console:
        // a console that closes no longer reaches it, so only the job can end it
        #[cfg(windows)]
        "program" => {
            use std::os::windows::process::CommandExt;
            use windows_sys::Win32::System::Threading::{CREATE_NEW_PROCESS_GROUP, DETACHED_PROCESS};
            // never waited for: it is to outlive this process
            #[allow(clippy::zombie_processes)]
            let apart = part("sleeper", &file).creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP).spawn().unwrap();
            // SAFETY: a plain call; this process writes nothing to its console afterwards.
            assert!(unsafe { windows_sys::Win32::System::Console::FreeConsole() } != 0, "{}", std::io::Error::last_os_error());
            say(&file, &format!("{} {}", std::process::id(), apart.id()));
        }
        _ => {}
    }
    std::thread::sleep(LONG);
}

/// Unix: the kernel hangs the terminal up when its holder is gone. Windows: the job, and the console that closes.
#[test]
fn a_terminals_program_ends_when_the_process_that_holds_it_is_killed() {
    let d = folder("killed");
    let (mut holder, said) = Holder::start("holder", &d.join("said"));
    let pid = said.parse::<u32>().unwrap();
    let shell = Watched::new(pid);
    // taken before the kill: what else the holder started is the console host of the terminal
    #[cfg(windows)]
    let console: Vec<Watched> = console_hosts_of(holder.0.id()).into_iter().filter(|p| *p != pid).map(Watched::new).collect();
    #[cfg(windows)]
    assert!(!console.is_empty(), "no console host was seen");
    // at once: the shell is still starting
    holder.kill();
    assert!(within(END_WITHIN, || !shell.running()), "the shell is still running after {END_WITHIN:?}");
    #[cfg(windows)]
    assert!(within(END_WITHIN, || console.iter().all(|c| !c.running())), "the shell ended; the console host is still running after {END_WITHIN:?}");
    let _ = std::fs::remove_dir_all(d);
}

#[cfg(windows)]
#[test]
fn what_a_terminals_program_started_apart_lives_on_when_the_holder_is_killed() {
    let d = folder("apart");
    let (mut holder, said) = Holder::start("holder-of-program", &d.join("said"));
    let pids: Vec<u32> = said.split(' ').map(|p| p.parse().unwrap()).collect();
    let (program, apart) = (Watched::new(pids[0]), Watched::new(pids[1]));
    holder.kill();
    assert!(within(END_WITHIN, || !program.running()), "the terminal's program is still running");
    std::thread::sleep(Duration::from_secs(1));
    assert!(apart.running(), "what it started apart ended with it");
    drop(apart);
    let _ = std::fs::remove_dir_all(d);
}

/// The job by itself, with no console that closes: dropping it ends the program in it.
#[cfg(windows)]
#[test]
fn the_job_of_a_terminals_program_ends_it_when_dropped() {
    use std::os::windows::io::AsRawHandle;
    let d = folder("job");
    let job = crate::platform::Job::for_terminal().unwrap();
    assert!(!job.inherited(), "a program the host starts would hold the job too");
    let mut sleeper = Holder(part("sleeper", &d.join("said")).spawn().unwrap());
    let handle = sleeper.0.as_raw_handle() as _;
    assert!(job.join(handle) && job.holds(handle), "{}", std::io::Error::last_os_error());
    drop(job);
    assert!(within(END_WITHIN, || sleeper.0.try_wait().unwrap().is_some()), "the program is still running");
    let _ = std::fs::remove_dir_all(d);
}

#[cfg(windows)]
#[test]
fn a_terminal_opens_where_no_job_can_be_made_or_joined() {
    use crate::platform::{JobStep, JOB_FAILS};
    for step in [JobStep::Make, JobStep::Limit, JobStep::Join] {
        let host = Host::new(Arc::new(NoObserver), RING_BYTES);
        JOB_FAILS.set(step);
        let opened = host.spawn(&terminal(shell(), &[]));
        JOB_FAILS.set(JobStep::None);
        assert!(opened.is_ok_and(|o| o.pid.is_some()));
        assert!(host.stop_all(LONG), "the terminal did not end");
    }
}
