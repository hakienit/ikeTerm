//! What differs between macOS and Windows when starting and watching a process.
use std::collections::HashSet;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

/// First file `name` plus an extension from `pathext` (`;`-separated) found on `path`.
/// The extensions keep their order, so `.EXE` wins over `.CMD`.
pub fn find_on_path(name: &str, path: &OsStr, pathext: &str) -> Option<PathBuf> {
    std::env::split_paths(path).find_map(|dir| {
        pathext.split(';').filter(|e| !e.is_empty()).map(|ext| dir.join(format!("{name}{ext}"))).find(|f| f.is_file())
    })
}

/// `name` as the OS can start it. Windows `CreateProcess` adds only `.exe`, so an npm install
/// (`claude.cmd`) needs its extension spelled out.
pub fn program(name: &str) -> PathBuf {
    if cfg!(windows) && !name.contains(['/', '\\']) && Path::new(name).extension().is_none() {
        let path = std::env::var_os("PATH").unwrap_or_default();
        let pathext = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into());
        if let Some(found) = find_on_path(name, &path, &pathext) {
            return found;
        }
    }
    PathBuf::from(name)
}

/// A GUI app on Windows opens a console window for every child it starts. This flag stops that.
pub fn hide_window(cmd: &mut std::process::Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

/// argv for a PTY child. `CreateProcess` cannot run a `.cmd` or `.bat` directly, so those go through `cmd.exe`.
/// ponytail: `cmd /c` mangles an argument that holds a quote. Claude's own arguments never do.
pub fn pty_argv(command: &[String]) -> Vec<String> {
    launch(command, cfg!(windows), program)
}

fn launch(command: &[String], windows: bool, resolve: impl Fn(&str) -> PathBuf) -> Vec<String> {
    let Some((first, rest)) = command.split_first() else { return vec![] };
    let exe = resolve(first);
    let batch = exe.extension().and_then(OsStr::to_str).is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"));
    let mut argv: Vec<String> = if windows && batch { ["cmd.exe", "/d", "/c"].map(String::from).into() } else { vec![] };
    argv.push(exe.to_string_lossy().into_owned());
    argv.extend(rest.iter().cloned());
    argv
}

/// `root` and every process below it, from `(pid, parent pid)` pairs. A reused pid can make a loop, so each is visited once.
pub(crate) fn descendants_of(root: u32, pairs: &[(u32, u32)]) -> Vec<u32> {
    let mut seen = HashSet::from([root]);
    let mut found = vec![];
    let mut queue = vec![root];
    while let Some(parent) = queue.pop() {
        for &(pid, ppid) in pairs {
            if ppid == parent && seen.insert(pid) {
                found.push(pid);
                queue.push(pid);
            }
        }
    }
    found
}

/// Processes below `root`. A `.cmd` shim starts the real `claude` as a child, and the session file carries the child's pid.
#[cfg(windows)]
pub fn descendants(root: u32) -> Vec<u32> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    let mut pairs = vec![];
    // SAFETY: the snapshot handle is checked before use and closed once. `entry` is zeroed with `dwSize` set, as the API requires.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return vec![];
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(snapshot, &mut entry);
        while more != 0 {
            pairs.push((entry.th32ProcessID, entry.th32ParentProcessID));
            more = Process32NextW(snapshot, &mut entry);
        }
        CloseHandle(snapshot);
    }
    descendants_of(root, &pairs)
}

#[cfg(not(windows))]
pub fn descendants(_root: u32) -> Vec<u32> {
    vec![]
}

/// Keeps the machine awake while it lives. Dropping it lets the machine sleep again.
#[cfg(target_os = "macos")]
pub struct Awake(std::process::Child);

#[cfg(target_os = "macos")]
impl Awake {
    /// `-w` ends `caffeinate` when ikeTerm exits, even after a crash.
    pub fn start() -> Option<Self> {
        std::process::Command::new("caffeinate").args(["-i", "-w", &std::process::id().to_string()]).spawn().ok().map(Awake)
    }
}

#[cfg(target_os = "macos")]
impl Drop for Awake {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// The flag belongs to the thread that sets it, so one thread holds it until the sender drops.
#[cfg(windows)]
pub struct Awake(#[allow(dead_code)] std::sync::mpsc::Sender<()>);

#[cfg(windows)]
impl Awake {
    pub fn start() -> Option<Self> {
        use windows_sys::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED};
        let (tx, rx) = std::sync::mpsc::channel::<()>();
        std::thread::Builder::new()
            .name("keep-awake".into())
            .spawn(move || {
                // SAFETY: plain flag calls on this thread. The process ending clears them too.
                unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) };
                let _ = rx.recv(); // returns when the sender drops
                unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
            })
            .ok()?;
        Some(Awake(tx))
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
pub struct Awake;

#[cfg(not(any(target_os = "macos", windows)))]
impl Awake {
    pub fn start() -> Option<Self> {
        None
    }
}

/// A Windows job object: the processes in it are counted and ended together. What they start is in it too, unless its limits say not.
#[cfg(windows)]
pub(crate) struct Job(windows_sys::Win32::Foundation::HANDLE);

// SAFETY: a job handle may be used from any thread.
#[cfg(windows)]
unsafe impl Send for Job {}
#[cfg(windows)]
unsafe impl Sync for Job {}

#[cfg(windows)]
impl Job {
    /// A new job with these limit flags (0: none). Its handle is not inherited.
    fn with_limits(limits: u32) -> std::io::Result<Job> {
        use windows_sys::Win32::System::JobObjects::*;
        // SAFETY: plain calls on a struct of this function and on a handle checked here.
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return Err(std::io::Error::last_os_error());
            }
            let job = Job(job);
            if fails(JobStep::Make) {
                return Err(std::io::Error::other("no job"));
            }
            if limits != 0 {
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = limits;
                if fails(JobStep::Limit) || SetInformationJobObject(job.0, JobObjectExtendedLimitInformation, &info as *const _ as *const _, std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32) == 0 {
                    return Err(std::io::Error::last_os_error());
                }
            }
            Ok(job)
        }
    }

    /// The job of a terminal's own program. Dropping it ends that program, at the latest when this process ends, however it ends.
    /// What the program starts is not in the job: an editor or a browser opened from a terminal stays.
    pub(crate) fn for_terminal() -> std::io::Result<Job> {
        use windows_sys::Win32::System::JobObjects::*;
        // the first of the two breakaway limits so that a program that asks to leave is not refused
        Job::with_limits(JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK | JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK)
    }

    /// Puts a process in the job; `false`: the system refused.
    pub(crate) fn join(&self, process: windows_sys::Win32::Foundation::HANDLE) -> bool {
        // SAFETY: the job is held by `self`; a handle that names no process is refused by the call.
        !fails(JobStep::Join) && unsafe { windows_sys::Win32::System::JobObjects::AssignProcessToJobObject(self.0, process) } != 0
    }

    /// Whether no process of the job is left.
    pub(crate) fn empty(&self) -> bool {
        self.active() == Some(0)
    }

    /// How many processes of the job have not ended; `None`: the system does not say.
    pub(crate) fn active(&self) -> Option<u32> {
        self.counted().map(|c| c.ActiveProcesses)
    }

    /// How many processes the job has had.
    #[cfg(test)]
    pub(crate) fn total(&self) -> Option<u32> {
        self.counted().map(|c| c.TotalProcesses)
    }

    fn counted(&self) -> Option<windows_sys::Win32::System::JobObjects::JOBOBJECT_BASIC_ACCOUNTING_INFORMATION> {
        use windows_sys::Win32::System::JobObjects::*;
        // SAFETY: a plain call on the job held by this value, with a struct of this function and its own size.
        unsafe {
            let mut info: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = std::mem::zeroed();
            let size = std::mem::size_of_val(&info) as u32;
            (QueryInformationJobObject(self.0, JobObjectBasicAccountingInformation, std::ptr::from_mut(&mut info).cast(), size, std::ptr::null_mut()) != 0).then_some(info)
        }
    }

    /// Whether the process of `handle` is in this job.
    pub(crate) fn holds(&self, handle: windows_sys::Win32::Foundation::HANDLE) -> bool {
        let mut there = 0;
        // SAFETY: the job held by this value, a handle of the caller and a place for the answer.
        unsafe { windows_sys::Win32::System::JobObjects::IsProcessInJob(handle, self.0, &mut there) != 0 && there != 0 }
    }

    /// Whether a program this process starts would get the handle of the job.
    #[cfg(test)]
    pub(crate) fn inherited(&self) -> bool {
        use windows_sys::Win32::Foundation::{GetHandleInformation, HANDLE_FLAG_INHERIT};
        let mut flags = 0;
        // SAFETY: the job held by this value and a place for the answer.
        let read = unsafe { GetHandleInformation(self.0, &mut flags) } != 0;
        !read || flags & HANDLE_FLAG_INHERIT != 0
    }

    /// Ends every process of the job.
    pub(crate) fn end(&self) {
        // SAFETY: the job held by this value.
        unsafe { windows_sys::Win32::System::JobObjects::TerminateJobObject(self.0, 1) };
    }
}

#[cfg(windows)]
impl Drop for Job {
    fn drop(&mut self) {
        // SAFETY: the job held by this value, closed once.
        unsafe { windows_sys::Win32::Foundation::CloseHandle(self.0) };
    }
}

/// The steps of making and filling a job that a test makes fail: none, making the job, setting its limit, putting the program in it.
#[cfg(windows)]
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum JobStep {
    #[cfg_attr(not(test), allow(dead_code))]
    None,
    Make,
    Limit,
    Join,
}

#[cfg(all(windows, test))]
thread_local! {
    pub(crate) static JOB_FAILS: std::cell::Cell<JobStep> = const { std::cell::Cell::new(JobStep::None) };
    /// The creation flags `spawn_in_job` gave the last program of this thread.
    pub(crate) static JOB_FLAGS: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

#[cfg(windows)]
fn fails(_step: JobStep) -> bool {
    #[cfg(test)]
    return JOB_FAILS.get() == _step;
    #[cfg(not(test))]
    false
}

/// Starts `cmd` suspended, puts it in a job of its own and only then lets it run, so that nothing it starts is outside. With
/// `ends_with_job`, dropping the job ends what is left in it. `flags`: the creation flags the caller adds. The handle of the job is not
/// inherited, and no process may leave this job: neither limit that lets one is set on it.
#[cfg(windows)]
pub(crate) fn spawn_in_job(cmd: &mut std::process::Command, ends_with_job: bool, flags: u32) -> std::io::Result<(std::process::Child, Job)> {
    use std::os::windows::io::AsRawHandle;
    use std::os::windows::process::CommandExt;
    use windows_sys::Win32::System::JobObjects::JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    use windows_sys::Win32::System::Threading::{CREATE_NO_WINDOW, CREATE_SUSPENDED};
    let flags = CREATE_SUSPENDED | CREATE_NO_WINDOW | flags;
    cmd.creation_flags(flags);
    #[cfg(test)]
    JOB_FLAGS.set(flags);
    let job = Job::with_limits(if ends_with_job { JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE } else { 0 })?;
    let mut child = cmd.spawn()?;
    if !job.join(child.as_raw_handle() as _) || !resume(child.id()) {
        let e = std::io::Error::other("the command could not be put in its job");
        let _ = child.kill();
        let _ = child.wait();
        return Err(e);
    }
    Ok((child, job))
}

/// Lets the one thread of a process created suspended run. Rust's standard library gives no handle to it, so it is found in the thread list.
#[cfg(windows)]
fn resume(process: u32) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD, THREADENTRY32};
    use windows_sys::Win32::System::Threading::{OpenThread, ResumeThread, THREAD_SUSPEND_RESUME};
    let mut resumed = false;
    // SAFETY: plain calls on a struct of this function; each handle is checked and closed once.
    unsafe {
        let all = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
        if all == INVALID_HANDLE_VALUE {
            return false;
        }
        let mut entry: THREADENTRY32 = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<THREADENTRY32>() as u32;
        let mut more = Thread32First(all, &mut entry);
        while more != 0 {
            if entry.th32OwnerProcessID == process {
                let thread = OpenThread(THREAD_SUSPEND_RESUME, 0, entry.th32ThreadID);
                if !thread.is_null() {
                    // the answer is the count before: only a thread that was held by one, and so runs now, counts
                    resumed |= ResumeThread(thread) == 1;
                    CloseHandle(thread);
                }
            }
            more = Thread32Next(all, &mut entry);
        }
        CloseHandle(all);
    }
    resumed
}

/// Bytes this user may still write on the volume that holds `dir`; `None` when the system does not say.
pub fn free_space(dir: &std::path::Path) -> Option<u64> {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let path = std::ffi::CString::new(dir.as_os_str().as_bytes()).ok()?;
        // SAFETY: a plain struct of numbers
        let mut st: libc::statvfs = unsafe { std::mem::zeroed() };
        // SAFETY: a C string and a struct of this function
        if unsafe { libc::statvfs(path.as_ptr(), &mut st) } != 0 {
            return None;
        }
        // the two numbers have a different width on each system
        #[allow(clippy::unnecessary_cast)]
        let free = (st.f_bavail as u64).saturating_mul(st.f_frsize as u64);
        Some(free)
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let path: Vec<u16> = dir.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut free = 0u64;
        // SAFETY: a string that ends in zero, one number to write to and two that are not asked for
        let ok = unsafe { windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(path.as_ptr(), &mut free, std::ptr::null_mut(), std::ptr::null_mut()) };
        (ok != 0).then_some(free)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[cfg(windows)]
    #[test]
    fn only_a_program_that_was_held_counts_as_resumed() {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::{CREATE_NO_WINDOW, CREATE_SUSPENDED};
        for (flags, was_held) in [(CREATE_NO_WINDOW, false), (CREATE_NO_WINDOW | CREATE_SUSPENDED, true)] {
            let mut cmd = std::process::Command::new("ping");
            cmd.args(["-n", "30", "127.0.0.1"]).stdout(std::process::Stdio::null()).creation_flags(flags);
            let mut child = cmd.spawn().unwrap();
            let answer = resume(child.id());
            let _ = child.kill();
            let _ = child.wait();
            assert_eq!(answer, was_held);
        }
    }

    #[test]
    fn free_space_is_told_for_a_folder_that_is_there_and_for_no_other() {
        let here = std::env::temp_dir();
        assert!(free_space(&here).is_some_and(|n| n > 0));
        assert_eq!(free_space(&here.join(format!("iketerm-no-such-{}", std::process::id()))), None);
    }

    fn argv(command: &[&str], windows: bool, resolve: impl Fn(&str) -> PathBuf) -> Vec<String> {
        launch(&command.iter().map(|s| s.to_string()).collect::<Vec<_>>(), windows, resolve)
    }

    #[test]
    fn find_on_path_follows_pathext_order() {
        let dir = std::env::temp_dir().join(format!("iketerm-path-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = std::env::join_paths([&dir]).unwrap();
        assert_eq!(find_on_path("claude", &path, ".exe;.cmd"), None);
        fs::write(dir.join("claude.cmd"), "").unwrap();
        assert_eq!(find_on_path("claude", &path, ".exe;.cmd"), Some(dir.join("claude.cmd")));
        fs::write(dir.join("claude.exe"), "").unwrap();
        assert_eq!(find_on_path("claude", &path, ".exe;.cmd"), Some(dir.join("claude.exe")), "exe comes first in PATHEXT");
        assert_eq!(find_on_path("claude", &path, ".cmd;.exe"), Some(dir.join("claude.cmd")), "PATHEXT order decides");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_batch_file_runs_through_cmd_only_on_windows() {
        let cmd = |_: &str| PathBuf::from(r"C:\npm\claude.CMD");
        assert_eq!(argv(&["claude", "--resume", "s1"], true, cmd), ["cmd.exe", "/d", "/c", r"C:\npm\claude.CMD", "--resume", "s1"]);
        assert_eq!(argv(&["claude", "--resume", "s1"], false, cmd), [r"C:\npm\claude.CMD", "--resume", "s1"]);
        let exe = |_: &str| PathBuf::from(r"C:\bin\claude.exe");
        assert_eq!(argv(&["claude", "-x"], true, exe), [r"C:\bin\claude.exe", "-x"]);
        assert!(argv(&[], true, exe).is_empty(), "no command means the default shell");
    }

    #[test]
    fn descendants_walk_the_tree_once_even_with_a_loop() {
        let pairs = [(2, 1), (3, 2), (4, 2), (5, 9), (1, 3)];
        let mut got = descendants_of(1, &pairs);
        got.sort();
        assert_eq!(got, [2, 3, 4]);
        assert!(descendants_of(7, &pairs).is_empty());
    }

    #[cfg(windows)]
    #[test]
    fn windows_snapshot_finds_a_real_child() {
        let mut child = std::process::Command::new("cmd").args(["/c", "ping -n 20 127.0.0.1 > nul"]).spawn().unwrap();
        let pid = std::process::id();
        let mut found = false;
        for _ in 0..20 {
            if descendants(pid).contains(&child.id()) {
                found = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        let _ = child.kill();
        let _ = child.wait();
        assert!(found, "the spawned cmd.exe is a descendant of this process");
    }
}
