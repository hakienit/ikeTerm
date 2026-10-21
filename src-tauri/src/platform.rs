//! What differs between macOS and Windows when starting and watching a process.
#[cfg(any(windows, test))]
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

#[cfg(any(windows, test))]
/// `root` and every process below it, from `(pid, parent pid)` pairs. A reused pid can make a loop, so each is visited once.
fn descendants_of(root: u32, pairs: &[(u32, u32)]) -> Vec<u32> {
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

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
