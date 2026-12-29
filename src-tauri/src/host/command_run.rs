//! The runner of a check (V4-2, IKE-412; `docs/v4-quality-gates-spec.md` 10.4): one approved command, started in its folder, fenced where
//! the host can, and ended with all it started. `run` blocks until the check is over, on the thread that starts the command: on Linux the
//! fence ends with that thread. A fenced check never runs without its fence: what goes wrong before the start mark is `NoFence`.

use super::command_fence::{self, Fence};
use super::runtime::claude::{envallow, sandbox};
use crate::git::hardened;
use crate::host_proto::SandboxState;
use sha2::{Digest, Sha256};
use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
#[cfg(unix)]
use std::time::SystemTime;

/// The output held in memory: its last part.
pub const WINDOW: usize = 64 * 1024;

/// What one check is started with.
pub struct Check<'a> {
    /// The host's data folder.
    pub data: &'a Path,
    /// The approved folder, a repo's worktree.
    pub folder: &'a Path,
    /// The shared git folder of a linked worktree, as the host recorded it.
    pub git_common: Option<&'a Path>,
    /// The words of the command, as they are stored.
    pub argv: &'a [String],
    /// `sandbox::check_state` where this host fences a check; `None` where it cannot.
    pub fence: Option<&'a SandboxState>,
    /// The typed ports of the check.
    pub ports: &'a [u16],
    /// The owner's extra variable names.
    pub env_extra: &'a [String],
    pub limit: Duration,
}

/// How a check ended.
#[derive(Debug, PartialEq)]
pub enum Ended {
    /// By itself, with this exit code (`None`: a signal).
    Exited(Option<i32>),
    TimedOut,
    Stopped,
    /// The fence could not be built, or its start mark did not come. The command did not run.
    NoFence(String),
    /// Another program holds this typed port. The command did not run.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))] // only macOS opens typed ports of the machine
    PortTaken(u16),
    /// The program was not found or did not start.
    NotStarted(String),
}

#[derive(Debug)]
pub struct Done {
    pub ended: Ended,
    pub fenced: bool,
    /// Fenced, with no way to the network.
    pub no_network: bool,
    pub output: Output,
    /// `Some`: processes of the check are still there. The check counts as running until `Left::look` says they are gone.
    pub left: Option<Left>,
}

/// Both streams of a check, as one.
#[derive(Default)]
pub struct Output {
    /// SHA-256 of all of it, in hex; `None`: the command did not start.
    pub hash: Option<String>,
    pub bytes: u64,
    /// The last `WINDOW` bytes, raw. Never written anywhere as they are.
    pub window: Vec<u8>,
}

/// The bytes are never printed.
impl std::fmt::Debug for Output {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Output").field("bytes", &self.bytes).field("hash", &self.hash).finish_non_exhaustive()
    }
}

/// How long the parts of a run are waited for.
#[derive(Clone, Copy)]
struct Timing {
    /// Between two looks at the command.
    tick: Duration,
    /// For the output, after the command has ended.
    drain: Duration,
    /// For what was ended to be gone.
    settle: Duration,
    /// Whether it is.
    gone: fn(&mut Old) -> bool,
}

const TIMING: Timing = Timing { tick: Duration::from_millis(25), drain: Duration::from_secs(3), settle: Duration::from_secs(5), gone: |old| old.gone(Duration::ZERO) };

/// The fence of this check, from its folders and temporary folder.
type Fencing<'a> = dyn Fn(&sandbox::RunFolders, &Path) -> Result<Fence, String> + 'a;
/// The way out of a fence: what holds it open, and its port of `127.0.0.1`. An error is no failure of the fence: there is no network then.
type Reaching<'a> = dyn Fn(&mut Fence, &sandbox::RunFolders, &Path) -> Result<(Box<dyn std::any::Any>, u16), String> + 'a;

/// Runs one check to its end. `stop` ends it: "Dừng", the stop of all automatic work and the end of the host.
pub fn run(check: &Check, stop: &AtomicBool) -> Done {
    let fence = |run: &sandbox::RunFolders, tmp: &Path| {
        let st = check.fence.ok_or_else(|| command_fence::refuse("this host cannot fence"))?;
        command_fence::fence(check.data, run, st, tmp, check.ports)
    };
    let reach = |fence: &mut Fence, run: &sandbox::RunFolders, tmp: &Path| way_out(check, fence, run, tmp);
    run_with(check, stop, TIMING, &fence, &reach)
}

/// Starts the proxy of a check and opens the way to it in `fence`. With no way, no proxy is started and no socket made.
#[cfg(unix)]
fn way_out(check: &Check, fence: &mut Fence, run: &sandbox::RunFolders, tmp: &Path) -> Result<(Box<dyn std::any::Any>, u16), String> {
    if !fence.has_way() {
        return Err(command_fence::refuse("this system has no way to a proxy"));
    }
    let st = check.fence.ok_or_else(|| command_fence::refuse("this host cannot fence"))?;
    let proxy = super::command_proxy::Proxy::start(&command_fence::domains(check.data, run, st)?, tmp, check.ports)?;
    let port = fence.reach_proxy(proxy.way(), check.ports)?;
    Ok((Box::new(proxy), port))
}

#[cfg(not(unix))]
fn way_out(_: &Check, _: &mut Fence, _: &sandbox::RunFolders, _: &Path) -> Result<(Box<dyn std::any::Any>, u16), String> {
    Err(command_fence::refuse("this system has no way to a proxy"))
}

/// A folder of this run only, removed with its value.
struct Folder(PathBuf);

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// The check's temporary folder: new, of this user only, under a name not used before.
fn temp_folder() -> std::io::Result<Folder> {
    let mut b = [0u8; 8];
    getrandom::fill(&mut b).map_err(|e| std::io::Error::other(e.to_string()))?;
    let dir = std::env::temp_dir().join(format!("iketerm-check-{}", b.map(|x| format!("{x:02x}")).concat()));
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut make = std::fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut make, 0o700);
    make.create(&dir)?;
    // the fence names real paths; on Windows the real path is a form programs do not take
    if cfg!(unix) {
        return Ok(Folder(std::fs::canonicalize(&dir)?));
    }
    Ok(Folder(dir))
}

/// `bwrap` may leave the mount points of names that were not there. An empty plain file goes, and only where no link leads to it: the
/// check had the folder, and may have put one in the way since.
fn remove_mount_points<'a>(absent: impl Iterator<Item = &'a PathBuf>) {
    for left in absent {
        let straight = left.parent().is_some_and(|up| std::fs::canonicalize(up).is_ok_and(|real| real == up));
        if straight && left.symlink_metadata().is_ok_and(|m| m.is_file() && m.len() == 0) {
            let _ = std::fs::remove_file(left);
        }
    }
}

/// The program of a command by its full path: a name that holds a path from the folder, any other found on the folder's `PATH`.
fn program(folder: &Path, name: &str) -> Result<PathBuf, String> {
    // Windows drops a dot or a space at the end of a name and starts another file
    if cfg!(windows) && name.ends_with(['.', ' ']) {
        return Err(crate::lang::tr(format!("Tên chương trình không được kết thúc bằng dấu chấm hay dấu cách: {name}"), format!("A program name cannot end in a dot or a space: {name}")));
    }
    let holds_path = name.contains('/') || (cfg!(windows) && name.contains(['\\', ':']));
    let on = if holds_path { vec![folder.to_path_buf()] } else { hardened::clean_path(folder) };
    hardened::find_program(name, &on, folder).map(|found| found.components().collect())
}

/// The environment of a check (10.4): a run's allow list without what only Claude needs, then the host's git identity, its home, the `PATH`
/// of the folder, the check's temporary folder and Go cache. Fenced, the proxy names of the host are taken out and the check's own set.
fn environment(cmd: &mut Command, host: impl IntoIterator<Item = (OsString, OsString)>, check: &Check, tmp: &Path, go: Option<&Path>, port: Option<u16>) {
    let fenced = check.fence.is_some();
    cmd.env_clear().envs(envallow::check_env(host, check.env_extra, cfg!(windows)));
    cmd.envs(sandbox::git_env(fenced, check.folder, check.git_common));
    let mut home = Default::default();
    sandbox::pin_home(&mut home);
    cmd.envs(home);
    if let Some(path) = hardened::clean_path_var(check.folder) {
        cmd.env("PATH", path);
    }
    cmd.env("TMPDIR", tmp);
    if cfg!(windows) {
        cmd.env("TEMP", tmp).env("TMP", tmp);
    }
    if let Some(go) = go {
        cmd.env("GOCACHE", go);
    }
    // only a unix host fences
    #[cfg(unix)]
    if fenced {
        for (name, _) in super::command_proxy::env(0) {
            cmd.env_remove(name);
        }
        cmd.envs(port.into_iter().flat_map(super::command_proxy::env));
    }
    #[cfg(not(unix))]
    let _ = port;
}

fn run_with(check: &Check, stop: &AtomicBool, timing: Timing, fencing: &Fencing, reaching: &Reaching) -> Done {
    let fenced = check.fence.is_some();
    let not_run = |ended| Done { ended, fenced, no_network: false, output: Output::default(), left: None };
    if stop.load(Ordering::SeqCst) {
        return not_run(Ended::Stopped);
    }
    let Some((name, rest)) = check.argv.split_first() else { return not_run(Ended::NotStarted(crate::lang::tr("Lệnh rỗng.", "The command is empty."))) };
    let program = match program(check.folder, name) {
        Ok(p) => p,
        Err(e) => return not_run(Ended::NotStarted(e)),
    };
    let tmp = match temp_folder() {
        Ok(t) => t,
        Err(e) => return not_run(Ended::NotStarted(e.to_string())),
    };
    let go = sandbox::go_cache(fenced, "check").map(Folder);

    // the fence first, then the way out of it: an error of the first ends the check, one of the second leaves it without a network
    let (mut fence, mut proxy, mut port) = (None, None, None);
    if fenced {
        let env = hardened::clean_path_var(check.folder).and_then(|p| p.into_string().ok()).map(|p| ("PATH".to_owned(), p)).into_iter().collect();
        let mut run = sandbox::RunFolders::of(&check.folder.to_string_lossy(), check.git_common.and_then(Path::to_str), &env);
        // `run.home` is the host's own (`RunFolders::of`), never a caller's
        run.go_cache = go.as_ref().map(|g| g.0.clone());
        let mut made = match fencing(&run, &tmp.0) {
            Ok(f) => f,
            Err(e) => return not_run(Ended::NoFence(e)),
        };
        match reaching(&mut made, &run, &tmp.0) {
            Ok((held, at)) => (proxy, port) = (Some(held), Some(at)),
            // a fixed line: the error may name a path
            Err(_) => eprintln!("checks: the way to the proxy cannot be opened; the check has no network"),
        }
        fence = Some(made);
    }
    let no_network = fenced && port.is_none();
    let mut cmd = match &fence {
        Some(fence) => {
            let argv: Vec<OsString> = std::iter::once(program.clone().into_os_string()).chain(rest.iter().map(OsString::from)).collect();
            fence.command(&argv)
        }
        None => {
            let mut cmd = Command::new(&program);
            cmd.args(rest);
            cmd
        }
    };
    environment(&mut cmd, std::env::vars_os(), check, &tmp.0, go.as_ref().map(|g| g.0.as_path()), port);
    cmd.current_dir(check.folder).stdin(Stdio::null());

    let (absent, filter) = fence.map(|f| (f.absent, f.filter)).unwrap_or_default();
    let folders: Vec<&Path> = std::iter::once(&tmp).chain(&go).map(|f| f.0.as_path()).collect();
    let (ended, output, left) = supervise(check, cmd, (&absent, &folders), filter.as_deref(), stop, timing);

    remove_mount_points(absent.iter());
    drop(proxy);
    Done { ended, fenced, no_network, output, left }
}

/// Where the reader of a check's output puts it.
struct Sink {
    hash: Sha256,
    bytes: u64,
    window: Vec<u8>,
    closed: bool,
}

impl Sink {
    fn take(&mut self, part: &[u8]) {
        self.hash.update(part);
        self.bytes += part.len() as u64;
        self.window.extend_from_slice(part);
        if self.window.len() > 2 * WINDOW {
            self.window.drain(..self.window.len() - WINDOW);
        }
    }

    fn close(&mut self) -> Output {
        self.closed = true;
        let from = self.window.len().saturating_sub(WINDOW);
        let hash = std::mem::take(&mut self.hash).finalize();
        Output { hash: Some(hash.iter().map(|x| format!("{x:02x}")).collect()), bytes: self.bytes, window: self.window.split_off(from) }
    }
}

/// Reads `from` on a thread of its own; the receiver hears when it has ended.
fn collect(mut from: std::io::PipeReader) -> std::io::Result<(Arc<Mutex<Sink>>, mpsc::Receiver<()>)> {
    let sink = Arc::new(Mutex::new(Sink { hash: Sha256::new(), bytes: 0, window: vec![], closed: false }));
    let (ended, hear) = mpsc::channel();
    let into = sink.clone();
    std::thread::Builder::new().name("check-output".into()).spawn(move || {
        let mut part = [0u8; 8192];
        loop {
            match from.read(&mut part) {
                Ok(0) => break,
                Ok(n) => {
                    let mut sink = into.lock().unwrap_or_else(|e| e.into_inner());
                    if sink.closed {
                        break;
                    }
                    sink.take(&part[..n]);
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(_) => break,
            }
        }
        let _ = ended.send(());
    })?;
    Ok((sink, hear))
}

/// Starts `cmd`, waits for it under the time limit and `stop`, and ends it with all it started. `of_run` is what its note names: the
/// mount points it may leave and its private folders.
fn supervise(check: &Check, mut cmd: Command, of_run: (&[PathBuf], &[&Path]), filter: Option<&[u8]>, stop: &AtomicBool, timing: Timing) -> (Ended, Output, Option<Left>) {
    let (absent, folders) = of_run;
    let fenced = check.fence.is_some();
    // what the system says of a start that fails: of the fence's program when fenced
    let failed = |e: std::io::Error| (if fenced { Ended::NoFence(command_fence::refuse(&e.to_string())) } else { Ended::NotStarted(e.to_string()) }, Output::default(), None);
    let pipe = std::io::pipe().and_then(|(read, write)| {
        cmd.stdout(write.try_clone()?).stderr(write);
        Ok(read)
    });
    let read = match pipe {
        Ok(read) => read,
        Err(e) => return failed(e),
    };
    // the last looks, right before the start: the typed ports, and whether the check is still wanted
    #[cfg(target_os = "macos")]
    if fenced && let Some(held) = command_fence::taken(check.ports) {
        return (Ended::PortTaken(held), Output::default(), None);
    }
    if stop.load(Ordering::SeqCst) {
        return (Ended::Stopped, Output::default(), None);
    }
    let mut started = match Running::start(cmd, fenced, filter) {
        Ok(s) => s,
        Err(e) => return failed(e),
    };
    let note = write_note(check.data, started.child.id(), absent, folders);
    let (sink, ended) = match collect(read) {
        Ok(c) => c,
        Err(e) => {
            started.kill();
            let _ = started.child.wait();
            let left = settle(started.old(note, absent), timing);
            let (ended, output, _) = failed(e);
            return (ended, output, left);
        }
    };

    let deadline = Instant::now() + check.limit;
    let why = loop {
        if started.no_mark() {
            break None;
        }
        if started.exited() {
            break None;
        }
        if stop.load(Ordering::SeqCst) {
            break Some(Ended::Stopped);
        }
        if Instant::now() >= deadline {
            break Some(Ended::TimedOut);
        }
        std::thread::sleep(timing.tick);
    };
    // by itself: only what is in its group is found any more, and the group is ended while the leader still holds its number
    match why {
        Some(_) => started.kill(),
        None => started.end(),
    }
    let status = started.child.wait();
    let marked = started.marked();
    let left = settle(started.old(note, absent), timing);
    drop(started);
    // a process that left the group may hold the pipe: it is not waited for
    // ponytail: its reading thread stays until that process ends; what it writes from here on is not taken
    let _ = ended.recv_timeout(timing.drain);
    let output = sink.lock().unwrap_or_else(|e| e.into_inner()).close();

    let ended = match why {
        Some(Ended::Stopped) => Ended::Stopped,
        // no mark: the fence did not start, whatever else happened
        _ if !marked => Ended::NoFence(command_fence::refuse("it did not start")),
        Some(why) => why,
        None => match status {
            Ok(status) => Ended::Exited(status.code()),
            Err(e) => Ended::NotStarted(e.to_string()),
        },
    };
    (ended, output, left)
}

/// Waits for what was ended to be gone. `Some`: something is still there; its note stays with it.
fn settle(mut old: Old, timing: Timing) -> Option<Left> {
    let until = Instant::now() + timing.settle;
    loop {
        if (timing.gone)(&mut old) {
            old.forget();
            return None;
        }
        if Instant::now() >= until {
            eprintln!("checks: processes of a check are still there");
            return Some(Left { notes: vec![old], since: Instant::now(), #[cfg(test)] stand_in: None });
        }
        std::thread::sleep(timing.tick);
    }
}

/// A started command with its group, and the start mark of a fenced one.
#[cfg(unix)]
struct Running {
    child: Child,
    /// The mark not heard yet.
    mark: Option<std::io::PipeReader>,
    marked: bool,
    /// What was ended outside the group.
    strays: Vec<Process>,
}

#[cfg(unix)]
impl Running {
    fn start(mut cmd: Command, fenced: bool, filter: Option<&[u8]>) -> std::io::Result<Running> {
        // `cmd` is dropped here: it holds the writing end of the output, which would never end otherwise
        let (child, mark) = if fenced {
            let (child, mark) = command_fence::spawn(&mut cmd, filter)?;
            (child, Some(mark))
        } else {
            command_fence::session(&mut cmd, None, None)?;
            (cmd.spawn()?, None)
        };
        Ok(Running { child, mark, marked: !fenced, strays: vec![] })
    }

    /// Takes the mark if it is there, without waiting for it.
    fn look(&mut self) {
        use std::os::fd::AsRawFd;
        let Some(mark) = &mut self.mark else { return };
        let mut ready = libc::pollfd { fd: mark.as_raw_fd(), events: libc::POLLIN, revents: 0 };
        // SAFETY: a plain call on one struct of this function.
        if unsafe { libc::poll(&mut ready, 1, 0) } <= 0 {
            return;
        }
        let mut byte = [0u8];
        self.marked = mark.read(&mut byte).is_ok_and(|n| n == 1) && byte == *b".";
        self.mark = None;
    }

    /// The mark's end closed with no mark in it.
    fn no_mark(&mut self) -> bool {
        self.look();
        self.mark.is_none() && !self.marked
    }

    /// Whether the mark came; asked once the command has ended, so the answer is there.
    fn marked(&mut self) -> bool {
        self.look();
        self.marked
    }

    /// Whether the leader has ended. It is not reaped, so its number stays its own until `end`.
    fn exited(&mut self) -> bool {
        // SAFETY: a plain call that fills a struct of this function about a child of this value.
        unsafe {
            let mut info: libc::siginfo_t = std::mem::zeroed();
            libc::waitid(libc::P_PID, self.child.id() as libc::id_t, &mut info, libc::WEXITED | libc::WNOHANG | libc::WNOWAIT) != 0 || info.si_pid() != 0
        }
    }

    /// Ends the group of a command that ended by itself.
    fn end(&mut self) {
        kill_group(self.child.id());
    }

    /// Ends the group and, found by their parents before that, the descendants that left it.
    fn kill(&mut self) {
        let before = processes().unwrap_or_default();
        let below = crate::platform::descendants_of(self.child.id(), &before.iter().map(|p| (p.pid, p.parent)).collect::<Vec<_>>());
        kill_group(self.child.id());
        if !below.is_empty() {
            self.strays = before.into_iter().filter(|p| below.contains(&p.pid)).collect();
            end_strays(&mut self.strays);
        }
    }

    /// What is left to wait for of this command, after `end` or `kill`.
    fn old(&mut self, note: Option<PathBuf>, absent: &[PathBuf]) -> Old {
        let strays = std::mem::take(&mut self.strays);
        // its own group, started by this host: known
        Old { at: note, absent: absent.to_vec(), folders: vec![], leader: self.child.id(), started: String::new(), boot: boot_id(), known: true, said: false, strays, legacy: None }
    }
}

/// What is below `leader`, but never the process `me`, what it runs under or what runs under it: a left agent may be what started
/// this host.
#[cfg(unix)]
fn strays_of(leader: u32, me: u32, pairs: &[(u32, u32)]) -> Vec<u32> {
    let mut below = crate::platform::descendants_of(leader, pairs);
    if below.contains(&me) {
        let mut ours: std::collections::HashSet<u32> = crate::platform::descendants_of(me, pairs).into_iter().chain([me]).collect();
        let mut at = me;
        while let Some(&(_, parent)) = pairs.iter().find(|p| p.0 == at) {
            if !ours.insert(parent) {
                break;
            }
            at = parent;
        }
        below.retain(|p| !ours.contains(p));
    }
    below
}

/// Kills those of `strays` that are still there, and keeps only them. `true`: none is.
#[cfg(unix)]
fn end_strays(strays: &mut Vec<Process>) -> bool {
    if strays.is_empty() {
        return true;
    }
    let Some(now) = processes() else { return false };
    // the same number and start time: still that process
    strays.retain(|left| now.iter().any(|p| p.pid == left.pid && p.started == left.started));
    for left in strays.iter() {
        // SAFETY: a plain call.
        unsafe { libc::kill(left.pid as libc::pid_t, libc::SIGKILL) };
    }
    strays.is_empty()
}

#[cfg(unix)]
fn kill_group(leader: u32) {
    // 0 and 1 would name this process's own group, or every process
    if let Ok(group @ 2..) = libc::pid_t::try_from(leader) {
        // SAFETY: a plain call.
        unsafe { libc::kill(-group, libc::SIGKILL) };
    }
}

#[cfg(unix)]
struct Process {
    pid: u32,
    parent: u32,
    started: String,
}

/// Every process of the machine with its start time, as the kernel holds it: ticks since the machine started.
#[cfg(target_os = "linux")]
fn processes() -> Option<Vec<Process>> {
    let all = std::fs::read_dir("/proc").inspect_err(|_| eprintln!("checks: the list of processes cannot be read")).ok()?;
    let one = |e: std::fs::DirEntry| {
        let pid = e.file_name().to_str()?.parse().ok()?;
        let (parent, started) = stat(&String::from_utf8_lossy(&std::fs::read(e.path().join("stat")).ok()?))?;
        Some(Process { pid, parent, started })
    };
    Some(all.flatten().filter_map(one).collect())
}

/// The parent and the start time of a `/proc/<pid>/stat` line: its 4th and 22nd fields. The 2nd, the name, may hold anything.
#[cfg(any(target_os = "linux", all(unix, test)))]
fn stat(line: &str) -> Option<(u32, String)> {
    let mut after_name = line.rsplit_once(')')?.1.split_whitespace();
    let parent = after_name.nth(1)?.parse().ok()?;
    Some((parent, after_name.nth(17)?.to_owned()))
}

/// Every process of the machine, by one `ps`; its start time in the same words on every start of the host. `None`: `ps` did not answer.
#[cfg(all(unix, not(target_os = "linux")))]
fn processes() -> Option<Vec<Process>> {
    let listed = hardened::own_program("ps").ok().and_then(|mut ps| {
        ps.args(["-A", "-o", "pid=,ppid=,lstart="]).env("LC_ALL", "C").env("TZ", "UTC");
        listed(ps, PS_WAIT)
    });
    if listed.is_none() {
        eprintln!("checks: the list of processes cannot be read");
    }
    listed
}

#[cfg(all(unix, not(target_os = "linux")))]
const PS_WAIT: Duration = Duration::from_secs(5);

/// The processes `ps` prints, when it ends well within `wait`.
#[cfg(all(unix, any(not(target_os = "linux"), test)))]
fn listed(ps: Command, wait: Duration) -> Option<Vec<Process>> {
    let out = crate::fetch::run_capped(ps, None, wait).ok().filter(|o| o.code == Some(0))?;
    let of = |line: &str| {
        let mut words = line.split_whitespace();
        let (pid, parent) = (words.next()?.parse().ok()?, words.next()?.parse().ok()?);
        Some(Process { pid, parent, started: words.collect::<Vec<_>>().join(" ") })
    };
    Some(out.stdout.lines().filter_map(of).collect())
}

/// Windows: a job object for each check. The command is created suspended, joins the job and only then runs, so nothing it starts is
/// outside; closing the job ends what is left.
#[cfg(windows)]
struct Running {
    child: Child,
    job: Arc<Job>,
}

#[cfg(windows)]
struct Job(windows_sys::Win32::Foundation::HANDLE);

// SAFETY: a job handle may be used from any thread.
#[cfg(windows)]
unsafe impl Send for Job {}
#[cfg(windows)]
unsafe impl Sync for Job {}

#[cfg(windows)]
impl Job {
    /// Whether no process of the job is left.
    fn empty(&self) -> bool {
        use windows_sys::Win32::System::JobObjects::*;
        // SAFETY: a plain call on the job held by this value, with a struct of this function and its own size.
        unsafe {
            let mut info: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = std::mem::zeroed();
            let size = std::mem::size_of_val(&info) as u32;
            QueryInformationJobObject(self.0, JobObjectBasicAccountingInformation, std::ptr::from_mut(&mut info).cast(), size, std::ptr::null_mut()) != 0 && info.ActiveProcesses == 0
        }
    }
}

#[cfg(windows)]
impl Drop for Job {
    fn drop(&mut self) {
        // SAFETY: the job held by this value, closed once; closing it ends what is left in it.
        unsafe { windows_sys::Win32::Foundation::CloseHandle(self.0) };
    }
}

#[cfg(windows)]
impl Running {
    fn start(mut cmd: Command, _fenced: bool, _filter: Option<&[u8]>) -> std::io::Result<Running> {
        use std::os::windows::io::AsRawHandle;
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::JobObjects::*;
        use windows_sys::Win32::System::Threading::{CREATE_NO_WINDOW, CREATE_SUSPENDED};
        cmd.creation_flags(CREATE_SUSPENDED | CREATE_NO_WINDOW);
        // SAFETY: plain calls on a struct of this function and on a handle checked here.
        let job = unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return Err(std::io::Error::last_os_error());
            }
            let job = Job(job);
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(job.0, JobObjectExtendedLimitInformation, &info as *const _ as *const _, std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32) == 0 {
                return Err(std::io::Error::last_os_error());
            }
            Arc::new(job)
        };
        let child = cmd.spawn()?;
        let mut running = Running { child, job };
        // SAFETY: both handles are held by `running`.
        let joined = unsafe { AssignProcessToJobObject(running.job.0, running.child.as_raw_handle() as _) } != 0;
        if !joined || !resume(running.child.id()) {
            let e = std::io::Error::other("the command could not be put in its job");
            let _ = running.child.kill();
            let _ = running.child.wait();
            return Err(e);
        }
        Ok(running)
    }

    fn no_mark(&mut self) -> bool {
        false
    }

    fn marked(&mut self) -> bool {
        true
    }

    fn exited(&mut self) -> bool {
        !matches!(self.child.try_wait(), Ok(None))
    }

    fn end(&mut self) {
        self.kill();
    }

    fn kill(&mut self) {
        // SAFETY: the job held by this value.
        unsafe { windows_sys::Win32::System::JobObjects::TerminateJobObject(self.job.0, 1) };
    }

    fn old(&mut self, note: Option<PathBuf>, absent: &[PathBuf]) -> Old {
        Old { at: note, absent: absent.to_vec(), job: self.job.clone() }
    }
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
                    resumed |= ResumeThread(thread) != u32::MAX;
                    CloseHandle(thread);
                }
            }
            more = Thread32Next(all, &mut entry);
        }
        CloseHandle(all);
    }
    resumed
}

/// The notes of the checks that run: what a host that starts again needs to end what a host that died left (12.4).
#[cfg(unix)]
fn notes(data: &Path) -> PathBuf {
    data.join("check-runs")
}

/// Writes the note of one running check, with the names it may leave as mount points and its private folders. `None`: there is
/// none, and a host that dies now leaves what it started.
#[cfg(unix)]
fn write_note(data: &Path, leader: u32, absent: &[PathBuf], folders: &[&Path]) -> Option<PathBuf> {
    let at = notes(data).join(format!("{leader}.json"));
    let absent: Vec<_> = absent.iter().map(|p| p.to_string_lossy()).collect();
    let folders: Vec<_> = folders.iter().map(|p| p.to_string_lossy()).collect();
    note_down(&at, leader, serde_json::json!({ "absent": absent, "folders": folders })).then_some(at)
}

/// What a note with no start time in it is read with. It is no process's start time, so its group reads "not known".
#[cfg(unix)]
const UNTIMED: &str = "untimed";

/// Writes at `at` the note of a group this host started: its leader, that one's start time and this start of the machine, beside `more`.
#[cfg(unix)]
fn note_down(at: &Path, leader: u32, mut more: serde_json::Value) -> bool {
    // one with no start time still holds the next host's checks: the group is then not known, and waited for
    let started = processes().and_then(|all| all.into_iter().find(|p| p.pid == leader)).map(|p| p.started).unwrap_or_default();
    (more["pid"], more["startedAt"], more["boot"]) = (leader.into(), started.into(), boot_id().into());
    let written = at.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|_| std::fs::write(at, more.to_string()));
    if let Err(e) = &written {
        eprintln!("checks: the note of what runs could not be written: {}", e.kind());
    }
    written.is_ok()
}

/// The note of an agent run, so that a host that starts after this one died ends what the run left (12.4).
#[cfg(unix)]
pub fn write_run_note(at: &Path, leader: u32, execution: &str) {
    note_down(at, leader, serde_json::json!({ "execution": execution }));
}

/// Windows writes none: the job of a dead host ends its processes.
#[cfg(not(unix))]
fn write_note(_: &Path, _: u32, _: &[PathBuf], _: &[&Path]) -> Option<PathBuf> {
    None
}

/// Whether a process group has no member.
#[cfg(unix)]
fn empty(leader: u32) -> bool {
    // SAFETY: a plain call that sends nothing.
    libc::pid_t::try_from(leader).is_ok_and(|group| unsafe { libc::kill(-group, 0) } != 0 && std::io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH))
}

/// What this start of the machine is called: another after every start of it, whatever its clock says. `None`: it cannot be asked.
#[cfg(target_os = "macos")]
fn boot_id() -> Option<String> {
    let mut text = [0u8; 64];
    let mut size = text.len();
    // SAFETY: a buffer of this function, passed with its own size.
    if unsafe { libc::sysctlbyname(c"kern.bootsessionuuid".as_ptr(), text.as_mut_ptr().cast(), &mut size, std::ptr::null_mut(), 0) } != 0 {
        return None;
    }
    let id = String::from_utf8_lossy(text.get(..size)?).trim_end_matches('\0').to_owned();
    (!id.is_empty()).then_some(id)
}

#[cfg(all(unix, not(target_os = "macos")))]
fn boot_id() -> Option<String> {
    let id = std::fs::read_to_string("/proc/sys/kernel/random/boot_id").ok()?.trim().to_owned();
    (!id.is_empty()).then_some(id)
}

/// The start time of a process in the words an earlier version noted it in; `None`: there is no such process, or it cannot be asked.
#[cfg(unix)]
pub type ListedStart = fn(u32) -> Option<String>;

/// When the machine started, by its own clock.
#[cfg(target_os = "macos")]
fn booted() -> Option<SystemTime> {
    let mut at = libc::timeval { tv_sec: 0, tv_usec: 0 };
    let mut size = std::mem::size_of::<libc::timeval>();
    // SAFETY: a struct of this function, passed with its own size.
    if unsafe { libc::sysctlbyname(c"kern.boottime".as_ptr(), (&mut at as *mut libc::timeval).cast(), &mut size, std::ptr::null_mut(), 0) } != 0 {
        return None;
    }
    u64::try_from(at.tv_sec).ok().map(|s| SystemTime::UNIX_EPOCH + Duration::from_secs(s))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn booted() -> Option<SystemTime> {
    let stat = std::fs::read_to_string("/proc/stat").ok()?;
    let secs = stat.lines().find_map(|l| l.strip_prefix("btime "))?.trim().parse().ok()?;
    Some(SystemTime::UNIX_EPOCH + Duration::from_secs(secs))
}

/// How long a group that cannot be told for a check's holds the host (12.4).
#[cfg(unix)]
const NOT_KNOWN_FOR: Duration = Duration::from_secs(10 * 60);

/// A name this host gives a check's temporary folder, or its Go cache.
#[cfg(unix)]
fn private_name(name: &str) -> bool {
    name.strip_prefix("iketerm-check-").is_some_and(|r| r.len() == 16 && r.bytes().all(|b| b.is_ascii_hexdigit())) || (name.starts_with("iketerm-go-") && name.ends_with("-check"))
}

/// Checks that are over, or whose host died, with something of them maybe still there (12.4). `look` is asked again, every 10 s, until it
/// says nothing is left. A host that starts makes one with `find`, before it starts a check, so its own are never among those notes. On
/// Windows the job of a dead host ended its processes, and there is no note.
pub struct Left {
    notes: Vec<Old>,
    since: Instant,
    /// Tests of what waits for this: there until the flag is set.
    #[cfg(test)]
    stand_in: Option<std::sync::Arc<std::sync::atomic::AtomicBool>>,
}

impl std::fmt::Debug for Left {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Left({})", self.notes.len())
    }
}

/// One check to wait for.
struct Old {
    /// Its note, if it has one.
    at: Option<PathBuf>,
    /// The names that may be left as mount points.
    absent: Vec<PathBuf>,
    /// The private folders of a check of a host that died, as its note names them; none for a check of this host, which removes its own.
    #[cfg(unix)]
    folders: Vec<PathBuf>,
    #[cfg(unix)]
    leader: u32,
    /// Of the first process; empty for a check of this host.
    #[cfg(unix)]
    started: String,
    #[cfg(unix)]
    boot: Option<String>,
    /// The group is the check's: this host started it, or its first process was seen with the noted start time.
    #[cfg(unix)]
    known: bool,
    #[cfg(unix)]
    said: bool,
    /// What was ended outside the group.
    #[cfg(unix)]
    strays: Vec<Process>,
    /// Of an agent note from before notes named the start of the machine: when it was written, and how its host asked a start time.
    #[cfg(unix)]
    legacy: Option<(SystemTime, ListedStart)>,
    #[cfg(windows)]
    job: Arc<Job>,
}

impl Left {
    #[cfg(test)]
    pub(crate) fn stand_in(gone: std::sync::Arc<std::sync::atomic::AtomicBool>) -> Left {
        Left { notes: Vec::new(), since: Instant::now(), stand_in: Some(gone) }
    }

    /// Reads the notes. One that cannot be read is logged by its file name, counts as gone and is removed.
    pub fn find(data: &Path) -> Left {
        #[cfg_attr(not(unix), allow(unused_mut))]
        let mut found = vec![];
        #[cfg(unix)]
        for note in std::fs::read_dir(notes(data)).into_iter().flatten().flatten() {
            let at = note.path();
            if folders_note(&at) {
                continue;
            }
            match Old::read(&at) {
                Some(old) => found.push(old),
                None => {
                    eprintln!("checks: the note {:?} cannot be read; it is dropped", note.file_name());
                    let _ = std::fs::remove_file(&at);
                }
            }
        }
        #[cfg(not(unix))]
        let _ = data;
        Left { notes: found, since: Instant::now(), #[cfg(test)] stand_in: None }
    }

    /// The notes of the agent runs of a host that died (12.4): the `.json` files of `dir` but the runs' settings. One with no start of
    /// the machine was written by an earlier version, and its start time is asked as that version did, by `listed_start`.
    #[cfg(unix)]
    pub fn find_runs(dir: &Path, listed_start: ListedStart) -> Left {
        let mut found = vec![];
        for note in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let (at, name) = (note.path(), note.file_name());
            let name = name.to_string_lossy();
            if !name.ends_with(".json") || name.ends_with(".settings.json") {
                continue;
            }
            match Old::read(&at) {
                Some(mut old) => {
                    if old.boot.is_none() {
                        // unreadable: as of now, never as older than this start of the machine
                        let written = note.metadata().and_then(|m| m.modified()).unwrap_or_else(|_| SystemTime::now());
                        old.legacy = Some((written, listed_start));
                    }
                    found.push(old);
                }
                None => {
                    eprintln!("checks: the note {name:?} cannot be read; it is dropped");
                    let _ = std::fs::remove_file(&at);
                }
            }
        }
        Left { notes: found, since: Instant::now(), #[cfg(test)] stand_in: None }
    }

    /// Ends what is known to be a check's, and drops the notes of what is gone. `true`: nothing is left.
    pub fn look(&mut self, now: Instant) -> bool {
        #[cfg(test)]
        if let Some(gone) = &self.stand_in {
            return gone.load(std::sync::atomic::Ordering::SeqCst);
        }
        let waited = now.duration_since(self.since);
        self.notes.retain_mut(|old| {
            let there = !old.gone(waited);
            if !there {
                old.forget();
            }
            there
        });
        self.notes.is_empty()
    }
}

/// How long a note of folders alone is kept.
#[cfg(unix)]
const FOLDERS_KEPT_FOR: Duration = Duration::from_secs(30 * 24 * 60 * 60);

/// The clock of such a note: seconds since 1970.
#[cfg(unix)]
fn unix_secs() -> u64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// Removes of `noted` the folders that are the host's: each only when it is a folder (no link) of the user, directly under the
/// temporary folder, under a name the host gives. Returns those under such a name that are folders elsewhere, which stay.
#[cfg(unix)]
fn remove_private(noted: &[PathBuf]) -> Vec<&Path> {
    let temp = std::fs::canonicalize(std::env::temp_dir()).ok();
    // SAFETY: a plain call.
    let me = unsafe { libc::geteuid() };
    let mut elsewhere = vec![];
    for noted in noted {
        let Some(name) = noted.file_name().and_then(|n| n.to_str()).filter(|n| private_name(n)) else { continue };
        let up = noted.parent().and_then(|up| std::fs::canonicalize(up).ok());
        let Some(temp) = temp.as_ref().filter(|t| up.as_ref() == Some(*t)) else {
            if noted.is_absolute() && noted.symlink_metadata().is_ok_and(|m| m.is_dir()) {
                elsewhere.push(noted.as_path());
            }
            continue;
        };
        let at = temp.join(name);
        if at.symlink_metadata().is_ok_and(|m| m.is_dir() && std::os::unix::fs::MetadataExt::uid(&m) == me) {
            let _ = std::fs::remove_dir_all(&at);
        }
    }
    elsewhere
}

/// The folders a note names.
#[cfg(unix)]
fn noted_folders(note: &serde_json::Value) -> Vec<PathBuf> {
    note["folders"].as_array().into_iter().flatten().filter_map(|p| p.as_str().map(PathBuf::from)).collect()
}

/// A note of folders alone, left when a check was over and its folders lay outside the temporary folder of that host. It names no
/// process: it holds no check and nothing is sent for it. What may be removed now is, and the note goes when none is left, or
/// after `FOLDERS_KEPT_FOR`. `false`: not such a note.
#[cfg(unix)]
fn folders_note(at: &Path) -> bool {
    let Some(note) = hardened::read_regular(at, 64 * 1024, false).and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok()) else { return false };
    let Some(since) = note["keptSince"].as_u64().filter(|_| note["pid"].is_null()) else { return false };
    if remove_private(&noted_folders(&note)).is_empty() || unix_secs().saturating_sub(since) >= FOLDERS_KEPT_FOR.as_secs() {
        let _ = std::fs::remove_file(at);
    }
    true
}

impl Old {
    /// What goes with a check that is gone: its mount points, its private folders and its note.
    fn forget(&self) {
        remove_mount_points(self.absent.iter());
        #[cfg(unix)]
        self.remove_folders();
        if let Some(at) = &self.at {
            let _ = std::fs::remove_file(at);
        }
    }

    /// Removes the noted private folders (see `remove_private`), and only when nothing is in the check's process group. Those that
    /// lie outside the temporary folder of this host are noted again, alone, for a host that has theirs.
    #[cfg(unix)]
    fn remove_folders(&self) {
        let now = boot_id();
        let restarted = self.boot.is_some() && now.is_some() && self.boot != now;
        if self.folders.is_empty() || !(restarted || empty(self.leader)) {
            return;
        }
        let elsewhere = remove_private(&self.folders);
        let dir = self.at.as_deref().and_then(Path::parent);
        let first = elsewhere.first().and_then(|f| f.file_name()).and_then(|n| n.to_str());
        // under the name of a folder, which no other check has: the number of this one may be another's later
        if let (Some(dir), Some(first)) = (dir, first) {
            let folders: Vec<_> = elsewhere.iter().map(|p| p.to_string_lossy()).collect();
            // not kept when this fails: the old note names a number, and a later host would wait for whatever has it then
            if let Err(e) = std::fs::write(dir.join(format!("{first}.json")), serde_json::json!({ "folders": folders, "keptSince": unix_secs() }).to_string()) {
                eprintln!("checks: the note of folders that stay could not be written: {}", e.kind());
            }
        }
    }

    #[cfg(windows)]
    fn gone(&mut self, _: Duration) -> bool {
        self.job.empty()
    }

    #[cfg(unix)]
    fn read(at: &Path) -> Option<Old> {
        let note: serde_json::Value = serde_json::from_slice(&hardened::read_regular(at, 64 * 1024, false)?).ok()?;
        let leader = note["pid"].as_u64().and_then(|p| u32::try_from(p).ok()).filter(|p| *p > 1 && *p <= i32::MAX as u32)?;
        let started = note["startedAt"].as_str().map(|s| if s.is_empty() { UNTIMED } else { s })?.to_owned();
        let absent = note["absent"].as_array().into_iter().flatten().filter_map(|p| p.as_str().map(PathBuf::from)).filter(|p| p.is_absolute()).collect();
        let folders = noted_folders(&note);
        Some(Old { at: Some(at.to_path_buf()), absent, folders, leader, started, boot: note["boot"].as_str().map(String::from), known: false, said: false, strays: vec![], legacy: None })
    }

    /// Whether nothing of this check is left to wait for. Another start of the machine than the noted one, a group with no member and a
    /// number that another process holds mean it is gone, and nothing is sent. A group whose first process was never seen, or whose note
    /// does not say which start of the machine it is of, is not known: it is not killed, and after `NOT_KNOWN_FOR` it is waited for no more.
    #[cfg(unix)]
    fn gone(&mut self, waited: Duration) -> bool {
        let now = boot_id();
        if self.boot.is_some() && now.is_some() && self.boot != now {
            return true;
        }
        if let Some((written, listed_start)) = self.legacy {
            return self.legacy_gone(waited, written, listed_start);
        }
        let strays_gone = end_strays(&mut self.strays);
        if empty(self.leader) {
            return strays_gone;
        }
        let leader = processes().map(|all| all.into_iter().find(|p| p.pid == self.leader));
        match &leader {
            // a check of this host has no start time here: its first process was reaped, so who holds the number now is another
            Some(Some(p)) if self.started != UNTIMED && p.started != self.started => return strays_gone,
            Some(Some(p)) => self.known |= p.started == self.started && self.boot.is_some() && self.boot == now,
            Some(None) | None => {}
        }
        self.end_or_wait(waited)
    }

    /// `gone` for an agent note of an earlier version. Its start time is in the words of the user's own zone and language, so one that
    /// does not match says nothing: the group is then not known, not gone.
    #[cfg(unix)]
    fn legacy_gone(&mut self, waited: Duration, written: SystemTime, listed_start: ListedStart) -> bool {
        let strays_gone = end_strays(&mut self.strays);
        if empty(self.leader) {
            return strays_gone;
        }
        // the start time first: a clock set forward since the note was written must not read a live process as gone
        match listed_start(self.leader) {
            Some(started) if started == self.started => self.known = true,
            _ if !self.known && booted().is_some_and(|boot| boot > written) => return true,
            // known, and the number is another process's now: the group ended first, or the number could not have been given out
            Some(_) if self.known => return strays_gone,
            _ => {}
        }
        self.end_or_wait(waited)
    }

    /// Adds to `strays` what is below the leader, while the leader is there to be found by: a child in a session of its own is not
    /// in the group (12.4).
    #[cfg(unix)]
    fn find_strays(&mut self) {
        let Some(all) = processes() else { return };
        if !all.iter().any(|p| p.pid == self.leader) {
            return;
        }
        let below = strays_of(self.leader, std::process::id(), &all.iter().map(|p| (p.pid, p.parent)).collect::<Vec<_>>());
        let have: Vec<u32> = self.strays.iter().map(|p| p.pid).collect();
        self.strays.extend(all.into_iter().filter(|p| below.contains(&p.pid) && !have.contains(&p.pid)));
    }

    /// A group with members: killed when known, else waited for, and no longer than `NOT_KNOWN_FOR`.
    #[cfg(unix)]
    fn end_or_wait(&mut self, waited: Duration) -> bool {
        // never this host's own group: one started by hand in a left agent's shell shares it, and reads that group as "not known"
        // SAFETY: a plain call.
        if self.known && u32::try_from(unsafe { libc::getpgrp() }) != Ok(self.leader) {
            self.find_strays();
            kill_group(self.leader);
            end_strays(&mut self.strays);
            return false;
        }
        if !self.said {
            self.said = true;
            eprintln!("checks: process group {} may be left by an earlier host, and cannot be told for one; checks wait for it", self.leader);
        }
        if waited < NOT_KNOWN_FOR {
            return false;
        }
        eprintln!("checks: process group {} is waited for no more", self.leader);
        true
    }
}

#[cfg(test)]
#[path = "command_run_tests.rs"]
mod tests;
