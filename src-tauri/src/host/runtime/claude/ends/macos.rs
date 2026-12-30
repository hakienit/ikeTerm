//! macOS. A process keeps the coalition of what started it, whatever group or session it makes, so `Yes` rests on that: there is no
//! orphan of the host's coalition that was not there when the run began. What is ended is only what was seen to be the run's: below the
//! agent while it ran, below something already seen, or in a group one of these leads.

use crate::host::command_run::{every_process, strays_of, Process};
use crate::host::runtime::Gone;
use std::collections::HashSet;
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

/// How often a running agent is looked at.
const LOOK: Duration = Duration::from_secs(2);
/// How long one list serves those looks, of every followed run.
const SHARED: Duration = Duration::from_secs(1);
/// How long those looks go without one after it could not be read.
const UNREAD: Duration = Duration::from_secs(10);
/// How long the end of a run waits for what it ended to be gone.
const SETTLE: Duration = Duration::from_secs(5);
const TICK: Duration = Duration::from_millis(100);
/// The check of the coalition call takes no longer than this, or it has failed.
const CHECK: Duration = Duration::from_secs(2);

/// The three programs of WebKit that the system starts for a window of the app, letter for letter as the kernel names them
/// (`proc_pidpath`, macOS 27). No other program is left out.
const WINDOW_HELPERS: [&str; 3] = [
    "/System/Volumes/Preboot/Cryptexes/OS/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.GPU.xpc/Contents/MacOS/com.apple.WebKit.GPU",
    "/System/Volumes/Preboot/Cryptexes/OS/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent",
    "/System/Volumes/Preboot/Cryptexes/OS/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.Networking.xpc/Contents/MacOS/com.apple.WebKit.Networking",
];

fn window_helper(parent: u32, path: Option<&str>) -> bool {
    parent == 1 && path.is_some_and(|p| WINDOW_HELPERS.contains(&p))
}

/// What was read of the coalition of a process.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Mark {
    Of(u64),
    /// There is no such process.
    Gone,
    /// It is there and did not answer as it should.
    Unread,
}

/// The processes of the machine; a test answers for it.
trait System: Send + Sync {
    fn list(&self) -> Option<Vec<Process>>;
    /// `list`, or one that another followed run has just made.
    fn recent(&self) -> Option<Arc<Vec<Process>>> {
        self.list().map(Arc::new)
    }
    fn mark(&self, pid: u32) -> Mark;
    fn path(&self, pid: u32) -> Option<String>;
    fn end(&self, pid: u32);
}

/// The last list made for a look, and when; `None` for one that could not be read.
type Last = Option<(Instant, Option<Arc<Vec<Process>>>)>;

/// The list of `last` while it serves, else one that `read` makes. It is made outside the lock: one that hangs holds no other run.
fn shared(last: &Mutex<Last>, read: impl FnOnce() -> Option<Vec<Process>>) -> Option<Arc<Vec<Process>>> {
    if let Some((at, list)) = last.lock().unwrap_or_else(|e| e.into_inner()).as_ref()
        && at.elapsed() < if list.is_some() { SHARED } else { UNREAD }
    {
        return list.clone();
    }
    let at = Instant::now();
    let list = read().map(Arc::new);
    // a read that failed is kept from when it ended: it may have taken as long as it was waited for
    let kept = if list.is_some() { at } else { Instant::now() };
    let mut last = last.lock().unwrap_or_else(|e| e.into_inner());
    // what another read left while this one was made stays: a list begun later is newer, and a failure never takes its place
    if !last.as_ref().is_some_and(|(then, other)| *then >= at && (other.is_some() || list.is_none())) {
        *last = Some((kept, list.clone()));
    }
    list
}

struct Machine;

impl System for Machine {
    fn list(&self) -> Option<Vec<Process>> {
        every_process()
    }

    fn recent(&self) -> Option<Arc<Vec<Process>>> {
        static LAST: Mutex<Last> = Mutex::new(None);
        shared(&LAST, every_process)
    }

    fn mark(&self, pid: u32) -> Mark {
        /// `PROC_PIDCOALITIONINFO`, which no public header names. Its record is five words; the first is the id of the coalition.
        const COALITION: libc::c_int = 20;
        let Ok(pid) = libc::pid_t::try_from(pid) else { return Mark::Unread };
        let mut record = [0u64; 5];
        let size = std::mem::size_of_val(&record) as libc::c_int;
        // SAFETY: the kernel writes at most `size` bytes into `record`, which has them.
        let read = unsafe { libc::proc_pidinfo(pid, COALITION, 0, record.as_mut_ptr().cast(), size) };
        if read == size {
            Mark::Of(record[0])
        } else if read <= 0 && std::io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH) {
            Mark::Gone
        } else {
            Mark::Unread
        }
    }

    fn path(&self, pid: u32) -> Option<String> {
        let mut bytes = vec![0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
        // SAFETY: the kernel writes at most the length it is given into `bytes`.
        let read = unsafe { libc::proc_pidpath(libc::pid_t::try_from(pid).ok()?, bytes.as_mut_ptr().cast(), bytes.len() as u32) };
        bytes.truncate(usize::try_from(read).ok().filter(|n| *n > 0)?);
        String::from_utf8(bytes).ok()
    }

    fn end(&self, pid: u32) {
        // 0 and 1 would name this process's own group, or the first process
        if let Ok(pid @ 2..) = libc::pid_t::try_from(pid) {
            // SAFETY: a plain call.
            unsafe { libc::kill(pid, libc::SIGKILL) };
        }
    }
}

pub(super) fn spawn(mut cmd: Command) -> std::io::Result<Child> {
    use std::os::unix::process::CommandExt;
    // SAFETY: only an async-signal-safe call between fork and exec.
    unsafe {
        cmd.pre_exec(|| {
            // Its own group, so that a stop reaches what it started.
            libc::setsid();
            Ok(())
        });
    }
    cmd.spawn()
}

/// One run that is followed. A process is named by its number and start time.
struct Run {
    os: Arc<dyn System>,
    me: u32,
    /// What was there before the run.
    before: HashSet<(u32, String)>,
    /// What is the run's. It only grows.
    known: HashSet<(u32, String)>,
    looked: Instant,
    /// The run is over and did not succeed: only then is anything ended or answered.
    failed: bool,
    settle: Duration,
}

/// `me` and all it runs under.
fn above(me: u32, pairs: &[(u32, u32)]) -> HashSet<u32> {
    let mut all = HashSet::from([me]);
    let mut at = me;
    while let Some(&(_, parent)) = pairs.iter().find(|p| p.0 == at) {
        if !all.insert(parent) {
            break;
        }
        at = parent;
    }
    all
}

/// Whether `list` has this host and the first process: one that lacks either is not the whole list, and says nothing.
fn whole(list: &[Process], me: u32) -> bool {
    [me, 1].iter().all(|pid| list.iter().any(|p| p.pid == *pid))
}

impl Run {
    /// A list made now.
    fn list(&self) -> Option<Vec<Process>> {
        self.os.list().filter(|list| whole(list, self.me))
    }

    fn knows(&self, p: &Process) -> bool {
        self.known.contains(&(p.pid, p.started.clone()))
    }

    /// Adds what `list` shows to be the run's: never this host or what it runs under.
    fn grow(&mut self, list: &[Process]) {
        let pairs: Vec<(u32, u32)> = list.iter().map(|p| (p.pid, p.parent)).collect();
        let above = above(self.me, &pairs);
        loop {
            let before = self.known.len();
            let below: HashSet<u32> = list.iter().filter(|p| self.knows(p)).flat_map(|p| strays_of(p.pid, self.me, &pairs)).collect();
            // The groups that what is known leads, while the number surely still names that group: its leader is there and known, or
            // the leader has gone and a known member stands in it. Numbers are used again on this system.
            let groups: HashSet<u32> = self
                .known
                .iter()
                .map(|k| k.0)
                .filter(|group| match list.iter().find(|p| p.pid == *group) {
                    Some(leader) => self.knows(leader),
                    None => list.iter().any(|p| p.group == *group && self.knows(p)),
                })
                .collect();
            for p in list {
                let before = self.before.contains(&(p.pid, p.started.clone()));
                if p.pid > 1 && !before && !above.contains(&p.pid) && (below.contains(&p.pid) || groups.contains(&p.group)) {
                    self.known.insert((p.pid, p.started.clone()));
                }
            }
            if self.known.len() == before {
                return;
            }
        }
    }

    /// Ends what is known and still there. True when something was.
    fn end(&self, list: &[Process]) -> bool {
        let mut any = false;
        for p in list.iter().filter(|p| self.knows(p)) {
            self.os.end(p.pid);
            any = true;
        }
        any
    }

    /// `Yes` takes two lists with nothing left, each made when it is asked: what starts something and ends while one list is made,
    /// or between it and the marks, shows on the next.
    fn gone(&mut self) -> Gone {
        let mut ended = HashSet::new();
        match self.one_look(&mut ended, false) {
            Gone::Yes => self.one_look(&mut ended, true),
            said => said,
        }
    }

    /// One list and its marks. A process that could block and is not there when its mark is asked is noted in `ended`. One that was
    /// noted before had ended before this list was made; on the `last` look, one that was not may have left something behind.
    fn one_look(&mut self, ended: &mut HashSet<(u32, String)>, last: bool) -> Gone {
        let Some(list) = self.list() else { return Gone::NotSure };
        let host = match self.os.mark(self.me) {
            Mark::Of(host) if host != 0 => host,
            _ => return Gone::NotSure,
        };
        self.grow(&list);
        // what was still there is ended now, and it takes another look to say it is gone
        if self.end(&list) {
            return Gone::NotYet { other: None };
        }
        let pairs: Vec<(u32, u32)> = list.iter().map(|p| (p.pid, p.parent)).collect();
        let mut ours = above(self.me, &pairs);
        ours.extend(crate::platform::descendants_of(self.me, &pairs));
        let left_out = |pid: u32| list.iter().any(|p| p.pid == pid && p.parent == 1 && window_helper(p.parent, self.os.path(pid).as_deref()));
        let (mut other, mut fresh) = (None, false);
        for p in &list {
            if p.pid <= 1 || ours.contains(&p.pid) || self.before.contains(&(p.pid, p.started.clone())) {
                continue;
            }
            // an orphan: its parent is the first process, or a helper that is left out, or stands outside the host's coalition, or
            // cannot be read
            let parent = (p.parent != 1).then(|| self.os.mark(p.parent));
            if parent == Some(Mark::Of(host)) && !left_out(p.parent) {
                continue;
            }
            match self.os.mark(p.pid) {
                Mark::Unread => return Gone::NotSure,
                // one that has gone, of a parent that is there and in another coalition, was in that one: a child is in its parent's
                Mark::Gone if matches!(parent, Some(Mark::Of(of)) if of != host) => {}
                Mark::Gone => fresh |= ended.insert((p.pid, p.started.clone())) && last,
                Mark::Of(mark) if mark == host && !left_out(p.pid) => other = other.or(Some(p.pid)),
                Mark::Of(_) => {}
            }
        }
        match other {
            None if !fresh => Gone::Yes,
            other => Gone::NotYet { other },
        }
    }
}

pub(super) struct Followed {
    run: Option<Run>,
}

impl Followed {
    pub(super) fn before(track: bool) -> Followed {
        Followed::of(Arc::new(Machine), track)
    }

    /// Without the list of what is there now the run is not followed, and `gone` is never sure of it.
    fn of(os: Arc<dyn System>, track: bool) -> Followed {
        let me = std::process::id();
        let run = track.then(|| os.list()).flatten().filter(|list| whole(list, me)).map(|list| Run {
            me,
            before: list.into_iter().map(|p| (p.pid, p.started)).collect(),
            known: HashSet::new(),
            looked: Instant::now(),
            failed: false,
            settle: SETTLE,
            os,
        });
        Followed { run }
    }

    /// The agent, which is a child not yet waited for, so its number is its own.
    pub(super) fn started(&mut self, agent: u32) {
        let Some(run) = &mut self.run else { return };
        match run.list().and_then(|list| list.into_iter().find(|p| p.pid == agent)) {
            Some(agent) => {
                run.known.insert((agent.pid, agent.started));
            }
            None => self.run = None,
        }
    }

    pub(super) fn look(&mut self, now: bool) {
        let Some(run) = &mut self.run else { return };
        if !now && run.looked.elapsed() < LOOK {
            return;
        }
        run.looked = Instant::now();
        let list = if now { run.list().map(Arc::new) } else { run.os.recent().filter(|list| whole(list, run.me)) };
        if let Some(list) = list {
            run.grow(&list);
        }
    }

    /// `stop`: the run was told to stop, which ends the wait.
    pub(super) fn over(&mut self, failed: bool, stop: &dyn Fn() -> bool) {
        // what a run that succeeded, or was stopped, leaves stays
        if !failed {
            self.run = None;
        }
        let Some(run) = &mut self.run else { return };
        run.failed = true;
        let until = Instant::now() + run.settle;
        while let Some(list) = run.list() {
            run.grow(&list);
            if !run.end(&list) || Instant::now() >= until || stop() {
                break;
            }
            std::thread::sleep(TICK);
        }
    }

    #[allow(dead_code)]
    pub(super) fn gone(&mut self) -> Gone {
        match &mut self.run {
            Some(run) if run.failed => run.gone(),
            _ => Gone::NotSure,
        }
    }
}

/// Whether the call answers as measured: a record of the exact size (else `Unread`), an id of the host that is not zero, the same one
/// for a detached child of it, and another for the first process.
fn holds(host: Mark, child: Option<Mark>, first: Mark) -> bool {
    matches!((host, child, first), (Mark::Of(host), Some(Mark::Of(child)), Mark::Of(first)) if host != 0 && child == host && first != host)
}

/// The parent and the start time of a process, asked of the kernel itself: the check starts no `ps`.
fn born(pid: u32) -> Option<(u32, u64, u64)> {
    // SAFETY: a record of numbers, for which zero is a value; the kernel writes at most its size.
    let (read, record) = unsafe {
        let mut record: libc::proc_bsdinfo = std::mem::zeroed();
        let size = std::mem::size_of_val(&record) as libc::c_int;
        let read = libc::proc_pidinfo(libc::pid_t::try_from(pid).ok()?, libc::PROC_PIDTBSDINFO, 0, (&raw mut record).cast(), size);
        (read == size, record)
    };
    read.then_some((record.pbi_ppid, record.pbi_start_tvsec, record.pbi_start_tvusec))
}

/// A program of the system that only waits, started in a session of its own through a shell that ends at once, so that the first
/// process is its parent. Its number and what `born` says of it.
fn waiter() -> Option<(u32, (u32, u64, u64))> {
    use std::io::BufRead;
    use std::os::unix::process::CommandExt;
    let mut shell = Command::new("/bin/sh");
    shell.args(["-c", "/bin/sleep 5 </dev/null >/dev/null 2>&1 & echo $!"]).env_clear().current_dir("/").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    // SAFETY: only an async-signal-safe call between fork and exec.
    unsafe {
        shell.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    let mut shell = shell.spawn().ok()?;
    // one line, not the end of the pipe: what another thread starts meanwhile may hold that open
    let mut said = String::new();
    let read = std::io::BufReader::new(shell.stdout.take()?).read_line(&mut said);
    let _ = shell.wait();
    read.ok()?;
    let pid = said.trim().parse().ok()?;
    born(pid).filter(|found| found.0 == 1).map(|found| (pid, found))
}

fn check(os: &dyn System) -> bool {
    let child = waiter();
    let read = (os.mark(std::process::id()), child.map(|c| os.mark(c.0)), os.mark(1));
    if let Some((pid, found)) = child
        && born(pid) == Some(found)
    {
        os.end(pid);
    }
    let said = holds(read.0, read.1, read.2);
    if !said {
        eprintln!("runs: the coalition of this host, of a child of it and of the first process read {read:?}");
    }
    said
}

/// The answer of `check`; `None` when it is not there within `limit`.
fn within(limit: Duration, check: impl FnOnce() -> bool + Send + 'static) -> Option<bool> {
    let (say, heard) = mpsc::channel();
    let started = std::thread::Builder::new().name("ends-check".into()).spawn(move || {
        let _ = say.send(check());
    });
    started.ok()?;
    heard.recv_timeout(limit).ok()
}

/// The call is not a documented one, so it is checked once for the life of the process.
pub(super) fn confirms() -> bool {
    static SAID: OnceLock<bool> = OnceLock::new();
    *SAID.get_or_init(|| {
        let said = within(CHECK, || check(&Machine));
        if said != Some(true) {
            let why = if said.is_none() { "the check did not end in time" } else { "the check failed" };
            eprintln!("runs: this system does not confirm that what a run started has ended: {why}");
        }
        said == Some(true)
    })
}

#[cfg(test)]
#[path = "macos_tests.rs"]
mod tests;
