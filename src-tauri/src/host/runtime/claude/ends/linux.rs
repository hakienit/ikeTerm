//! Linux: a followed run gets a small process of the host's own above the agent, the reaper. All that descends from the agent stays
//! below it, whatever session or group it takes, so when the reaper has no child left, nothing that descends from the agent is left (see
//! `Gone` for what that does not cover).
//! A run that is not followed, and every system that is neither macOS, Windows nor Linux, is started as it is.

use crate::host::runtime::Gone;
use std::process::{Child, Command};

#[cfg(not(target_os = "linux"))]
pub(super) use super::own::*;
#[cfg(target_os = "linux")]
pub(super) use reaped::{Launched, child, confirms, ended, gone, number, over, reap_run, start, stop, wait};

pub(super) fn spawn(mut cmd: Command) -> std::io::Result<Child> {
    use std::os::unix::process::CommandExt;
    // SAFETY: only async-signal-safe calls between fork and exec.
    unsafe {
        cmd.pre_exec(|| {
            // Its own group, so that a stop reaches what it started; on Linux it also ends when the host does.
            // Only it does: a child of it that lives on reads "not known" to the next host, which holds checks up to 10 minutes (12.4).
            libc::setsid();
            #[cfg(target_os = "linux")]
            libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL);
            Ok(())
        });
    }
    cmd.spawn()
}

#[cfg(not(target_os = "linux"))]
pub(super) fn confirms() -> bool {
    false
}

/// What `super::own` asks of a run that is the host's own child: here nothing is followed.
pub(super) struct Followed;

impl Followed {
    pub(super) fn before(_track: bool) -> Followed {
        Followed
    }
    pub(super) fn started(&mut self, _agent: u32) {}
    pub(super) fn look(&mut self, _now: bool) {}
    pub(super) fn over(&mut self, _failed: bool, _stop: &dyn Fn() -> bool) {}
    #[allow(dead_code)]
    pub(super) fn gone(&mut self) -> Gone {
        Gone::NotSure
    }
}

/// The reaper and the host's side of it. Over one socket: the reaper says `ready`; the host sends `go` and the command; the reaper says
/// `agent <number>` or `failed <error>`, later `ended <code>`; the host says `end` (end all) or `leave` (leave what is there). The
/// verdict is the reaper's exit code.
#[cfg(target_os = "linux")]
mod reaped {
    use super::super::own;
    use super::Followed;
    use crate::host::runtime::Gone;
    use std::ffi::OsStr;
    use std::io::{self, Read, Write};
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::net::UnixStream;
    use std::os::unix::process::CommandExt;
    use std::process::{Child, Command, Stdio};
    use std::sync::{Arc, OnceLock};
    use std::time::{Duration, Instant};

    /// `false`: Linux offers no retry yet (IKE-508). Until then a release starts every run without a reaper.
    pub(super) const OFFERED: bool = false;
    /// The reaper's exit code when nothing below it is left after the host said `end`. No usage error, panic or test harness gives it.
    pub(super) const NONE_LEFT: i32 = 113;
    const FAILED: i32 = 1;
    const USAGE: i32 = 2;
    /// Program, folder, arguments and environment together.
    const COMMAND_MAX: usize = 8 << 20;
    /// What the reaper has for each answer to the host, and to go after `leave`.
    pub(super) const STEP: Duration = Duration::from_secs(5);
    /// What the reaper has to end all below it.
    const END_ALL: Duration = Duration::from_secs(5 * 60);
    /// What the host gives it for that. Shorter in tests, so one can wait it out.
    const END_WAIT: Duration = if cfg!(test) { Duration::from_secs(10) } else { Duration::from_secs(5 * 60 + 5) };
    // Longer in tests: there the reaper is the whole test harness, and one late answer would be kept as the check's for the whole run.
    const CHECK: Duration = if cfg!(test) { Duration::from_secs(60) } else { Duration::from_secs(10) };
    /// What the reaper has to say `ready`.
    pub(super) const READY: Duration = if cfg!(test) { Duration::from_secs(30) } else { STEP };
    const TICK: Duration = Duration::from_millis(10);

    pub(in super::super) enum Launched {
        Own(Child),
        Under(Box<Under>),
    }

    /// A run under a reaper.
    pub(in super::super) struct Under {
        /// Holds the run's pipes, which the agent has from it. Not waited for once `out` is there.
        pub(super) reaper: Child,
        wire: Wire,
        pub(super) agent: i32,
        /// Names the agent and nothing else, also after its number is free.
        handle: OwnedFd,
        ended: Option<Option<i32>>,
        over_since: Option<Instant>,
        end_written: bool,
        /// Set once the reaper is handed to the thread that sees it out; holds its exit code when it has gone.
        pub(super) out: Option<Arc<OnceLock<Option<i32>>>>,
    }

    pub(in super::super) fn start(cmd: Command, track: bool) -> io::Result<(Launched, Followed)> {
        let reap = track && (OFFERED || cfg!(test)) && able();
        start_if(cmd, track, reap)
    }

    pub(super) fn start_if(cmd: Command, track: bool, reap: bool) -> io::Result<(Launched, Followed)> {
        if reap { under(cmd, READY, |_| {}) } else { plain(cmd, track) }
    }

    fn plain(cmd: Command, track: bool) -> io::Result<(Launched, Followed)> {
        own::start(cmd, track).map(|(child, followed)| (Launched::Own(child), followed))
    }

    pub(in super::super) fn child(run: &mut Launched) -> &mut Child {
        match run {
            Launched::Own(child) => own::child(child),
            Launched::Under(under) => &mut under.reaper,
        }
    }

    pub(in super::super) fn number(run: &Launched) -> u32 {
        match run {
            Launched::Own(child) => own::number(child),
            Launched::Under(under) => under.agent as u32,
        }
    }

    pub(in super::super) fn ended(run: &mut Launched) -> Option<Option<i32>> {
        match run {
            Launched::Own(child) => own::ended(child),
            Launched::Under(under) => under.ended(),
        }
    }

    pub(in super::super) fn wait(run: &mut Launched) -> Option<Option<i32>> {
        match run {
            Launched::Own(child) => own::wait(child),
            Launched::Under(under) => loop {
                if let Some(code) = under.ended() {
                    return Some(code);
                }
                std::thread::sleep(TICK);
            },
        }
    }

    pub(in super::super) fn stop(run: &mut Launched, step: u8) {
        match run {
            Launched::Own(child) => own::stop(child, step),
            Launched::Under(under) => under.stop(step),
        }
    }

    pub(in super::super) fn over(run: &mut Launched, followed: &mut Followed, failed: bool, stop: &dyn Fn() -> bool) {
        match run {
            Launched::Own(child) => own::over(child, followed, failed, stop),
            Launched::Under(under) => under.over(failed),
        }
    }

    pub(in super::super) fn gone(run: &mut Launched, followed: &mut Followed) -> Gone {
        match run {
            Launched::Own(child) => own::gone(child, followed),
            Launched::Under(under) => under.gone(),
        }
    }

    pub(in super::super) fn confirms() -> bool {
        OFFERED && able()
    }

    /// The start check, kept for the life of the host.
    pub(super) fn able() -> bool {
        static SAID: OnceLock<bool> = OnceLock::new();
        *SAID.get_or_init(|| {
            let said = super::super::within(CHECK, || able_with(handles_work()));
            if said != Some(true) {
                let why = if said.is_none() { "the check did not end in time" } else { "the check failed" };
                eprintln!("runs: this system cannot confirm that what a run started has ended: {why}");
            }
            said == Some(true)
        })
    }

    pub(super) fn able_with(handles: bool) -> bool {
        handles && check()
    }

    /// Whether this kernel, and what the host runs in, lets a process be named by a handle.
    fn handles_work() -> bool {
        let Ok(me) = handle_of(std::process::id() as i32) else { return false };
        let mut ask = libc::pollfd { fd: me.as_raw_fd(), events: libc::POLLIN, revents: 0 };
        // SAFETY: one entry of our own.
        signal_by(&me, 0) && unsafe { libc::poll(&mut ask, 1, 0) } >= 0
    }

    /// A shell, started as a run is, leaves a waiting program in a session of its own and goes. Needed: the program is now the reaper's,
    /// there is no verdict while it lives, and after `end` the verdict is there and the program is gone.
    fn check() -> bool {
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", "setsid sleep 60 </dev/null >/dev/null 2>&1 & echo $!"]).current_dir("/").env_clear().env("PATH", "/usr/bin:/bin");
        let Ok(go) = command_bytes(&cmd) else { return false };
        let (reaper, wire) = match ready(READY, |_| {}) {
            Ok(there) => there,
            Err(left) => {
                if let Some(mut reaper) = left {
                    killed(&mut reaper);
                }
                return false;
            }
        };
        let Ok(mut run) = follow(reaper, wire, &go) else { return false };
        let until = Instant::now() + STEP;
        while run.ended().is_none() && Instant::now() < until {
            std::thread::sleep(TICK);
        }
        // the shell has gone, so nothing holds its output: the read ends
        let mut said = String::new();
        if run.ended.is_some()
            && let Some(out) = run.reaper.stdout.take()
        {
            let _ = out.take(64 * 1024).read_to_string(&mut said);
        }
        let left = said.lines().find_map(|l| l.trim().parse::<i32>().ok().filter(|n| *n > 1));
        let held = left.is_some_and(|left| parent_of(left) == Some(run.reaper.id() as i32)) && run.lives();
        run.over(true);
        let Some(left) = left.filter(|_| held) else { return false };
        let until = Instant::now() + STEP;
        while run.gone() == (Gone::NotYet { other: None }) && Instant::now() < until {
            std::thread::sleep(TICK);
        }
        run.gone() == Gone::Yes && parent_of(left).is_none()
    }

    /// Starts the program of `cmd` under a reaper, or as it is when no reaper came to be. `change` is for the reaper's own command.
    /// Once `go` is being written the program is not started a second time: what fails then is an error.
    pub(super) fn under(cmd: Command, wait: Duration, change: impl FnOnce(&mut Command)) -> io::Result<(Launched, Followed)> {
        let go = command_bytes(&cmd)?;
        match ready(wait, change) {
            Ok((reaper, wire)) => Ok((Launched::Under(Box::new(follow(reaper, wire, &go)?)), Followed)),
            Err(left) => {
                // one start only: not beside a reaper that could not be ended
                if let Some(mut reaper) = left
                    && !killed(&mut reaper)
                {
                    return Err(no_answer());
                }
                plain(cmd, true)
            }
        }
    }

    /// A reaper that has said `ready`. `Err` holds one that was started and did not: it is still to be ended.
    pub(super) fn ready(wait: Duration, change: impl FnOnce(&mut Command)) -> Result<(Child, Wire), Option<Child>> {
        // both ends are made to close on a start of a program; only the reaper's own start keeps its end
        let (ours, theirs) = UnixStream::pair().map_err(|_| None)?;
        let mut cmd = reaper_command(theirs.as_raw_fd());
        change(&mut cmd);
        let reaper = cmd.spawn().map_err(|_| None)?;
        drop(theirs);
        let mut wire = Wire::new(ours);
        match wire.line(wait) {
            Ok(Some(said)) if said == "ready" => Ok((reaper, wire)),
            _ => Err(Some(reaper)),
        }
    }

    /// `--reap-run <socket>` in folder `/`, with no variable but the one the loader may need. Nothing of the run.
    fn reaper_command(socket: RawFd) -> Command {
        #[cfg(not(test))]
        let mut cmd = {
            let mut cmd = Command::new("/proc/self/exe");
            cmd.args([crate::host::runtime::claude::REAP_RUN, &socket.to_string()]).env_clear();
            cmd
        };
        // in a test build the program is the test harness, which takes no such word: a helper test is asked instead
        #[cfg(test)]
        let mut cmd = {
            let module = module_path!().split_once("::").map_or("", |(_, m)| m);
            let helper = format!("{}tests::helper", module.trim_end_matches("reaped"));
            let mut cmd = Command::new(std::env::current_exe().unwrap_or_default());
            cmd.args(["--exact", &helper, "--ignored", "--nocapture", "--test-threads=1"]).env_clear().env("IKT_REAP", socket.to_string());
            cmd
        };
        if let Some(path) = std::env::var_os("LD_LIBRARY_PATH") {
            cmd.env("LD_LIBRARY_PATH", path);
        }
        cmd.current_dir("/").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        // SAFETY: only async-signal-safe calls between fork and exec.
        unsafe {
            cmd.pre_exec(move || {
                // a session of its own: what reaches the host's terminal does not reach it, so it can still end what is below it
                libc::setsid();
                if libc::fcntl(socket, libc::F_SETFD, 0) == -1 {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            });
        }
        cmd
    }

    /// Sends `go` to a reaper that is ready and takes the agent from its answer. On an error the reaper is ended, and the agent with it.
    fn follow(mut reaper: Child, mut wire: Wire, go: &[u8]) -> io::Result<Under> {
        match asked(&mut reaper, &mut wire, go) {
            Ok((agent, handle)) => Ok(Under { reaper, wire, agent, handle, ended: None, over_since: None, end_written: false, out: None }),
            Err(e) => {
                killed(&mut reaper);
                Err(e)
            }
        }
    }

    fn asked(reaper: &mut Child, wire: &mut Wire, go: &[u8]) -> io::Result<(i32, OwnedFd)> {
        wire.socket.set_write_timeout(Some(STEP))?;
        wire.socket.write_all(go)?;
        let said = wire.line(STEP).ok().flatten().ok_or_else(no_answer)?;
        if let Some(error) = said.strip_prefix("failed ") {
            // the error the same start gives without a reaper
            return Err(error.parse().ok().filter(|n| *n != 0).map_or_else(no_answer, io::Error::from_raw_os_error));
        }
        // 0 and 1 would name groups that are not the run's
        let agent = said.strip_prefix("agent ").and_then(|n| n.parse::<i32>().ok()).filter(|n| *n > 1).ok_or_else(no_answer)?;
        let handle = handle_of(agent)?;
        // the reaper lives, so it had not collected the agent when the handle was made: the number was still the agent's
        if !matches!(reaper.try_wait(), Ok(None)) {
            return Err(no_answer());
        }
        Ok((agent, handle))
    }

    /// Whom a stop step signals: (the agent's group, the agent alone by its handle). The group only while the reaper lives, which is
    /// what keeps the number the agent's. One way for an interrupt or a terminate, since two are not one.
    pub(super) fn whom(reaper_lives: bool, step: u8) -> (bool, bool) {
        (reaper_lives, !reaper_lives || step >= 2)
    }

    impl Under {
        pub(super) fn lives(&mut self) -> bool {
            self.out.is_none() && matches!(self.reaper.try_wait(), Ok(None))
        }

        fn ended(&mut self) -> Option<Option<i32>> {
            if self.ended.is_some() {
                return self.ended;
            }
            // asked before the read: all a reaper that has gone wrote is there
            let reaper_gone = !self.lives();
            if let Ok(Some(said)) = self.wire.line(Duration::ZERO)
                && let Some(code) = said.strip_prefix("ended ")
            {
                self.ended = Some(code.parse().ok());
                return self.ended;
            }
            let over = readable(self.handle.as_raw_fd(), Duration::ZERO);
            let silent = over && self.over_since.get_or_insert_with(Instant::now).elapsed() >= STEP;
            if reaper_gone || silent {
                if !reaper_gone {
                    killed(&mut self.reaper);
                }
                if !over {
                    signal_by(&self.handle, libc::SIGKILL);
                }
                self.ended = Some(None);
            }
            self.ended
        }

        fn stop(&mut self, step: u8) {
            let (group, alone) = whom(self.lives(), step);
            // Between "the reaper lives" and the group signal a few microseconds remain. Another group could be reached only if the
            // reaper died, the agent was collected and its number was given out again within them.
            if group {
                crate::host::runtime::claude::stop_step(self.agent as u32, step);
            }
            if alone {
                signal_by(&self.handle, [libc::SIGINT, libc::SIGTERM, libc::SIGKILL][step.min(2) as usize]);
            }
        }

        fn over(&mut self, failed: bool) {
            if self.out.is_some() {
                return;
            }
            let word: &[u8] = if failed { b"end\n" } else { b"leave\n" };
            let written = self.wire.socket.write_all(word).is_ok();
            self.end_written = failed && written;
            self.see_out(if self.end_written { END_WAIT } else { STEP });
        }

        fn gone(&mut self) -> Gone {
            if !self.end_written {
                return Gone::NotSure;
            }
            match self.out.as_ref().and_then(|out| out.get()) {
                None => Gone::NotYet { other: None },
                Some(Some(NONE_LEFT)) => Gone::Yes,
                Some(_) => Gone::NotSure,
            }
        }

        /// Hands the reaper to a small thread: it has `limit` to go, then it is killed. Its number is ours until that thread collects it.
        fn see_out(&mut self, limit: Duration) {
            if self.out.is_some() {
                return;
            }
            let out = Arc::new(OnceLock::new());
            match self.reaper.try_wait() {
                Ok(None) => {
                    let (number, say) = (self.reaper.id() as i32, out.clone());
                    let started = std::thread::Builder::new().name("ends-reaper".into()).spawn(move || {
                        let _ = say.set(collect(number, limit));
                    });
                    if started.is_err() {
                        let _ = out.set(collect(number, Duration::ZERO));
                    }
                }
                Ok(Some(status)) => {
                    let _ = out.set(status.code());
                }
                Err(_) => {
                    let _ = out.set(None);
                }
            }
            self.out = Some(out);
        }
    }

    impl Drop for Under {
        fn drop(&mut self) {
            // the socket closes with this, which tells a reaper that still waits to end all; no verdict comes of it
            self.see_out(END_WAIT);
        }
    }

    /// Collects a child of the host that nothing else waits for. `None`: it did not exit by itself.
    fn collect(number: i32, limit: Duration) -> Option<i32> {
        let until = Instant::now() + limit;
        let mut status = 0;
        loop {
            // SAFETY: our own child, not yet collected.
            match unsafe { libc::waitpid(number, &mut status, libc::WNOHANG) } {
                0 => {}
                n if n == number => return libc::WIFEXITED(status).then(|| libc::WEXITSTATUS(status)),
                _ => return None,
            }
            if Instant::now() >= until {
                // SAFETY: as above.
                unsafe {
                    libc::kill(number, libc::SIGKILL);
                    libc::waitpid(number, &mut status, 0);
                }
                return None;
            }
            std::thread::sleep(TICK);
        }
    }

    /// Kills a reaper and collects it. `false`: it could not be collected in time.
    fn killed(reaper: &mut Child) -> bool {
        let _ = reaper.kill();
        let until = Instant::now() + STEP;
        loop {
            match reaper.try_wait() {
                Ok(Some(_)) => return true,
                Ok(None) if Instant::now() < until => std::thread::sleep(TICK),
                _ => return false,
            }
        }
    }

    fn no_answer() -> io::Error {
        io::Error::other(crate::lang::tr("tiến trình giữ lần chạy không trả lời", "the process that holds the run did not answer"))
    }

    fn handle_of(number: i32) -> io::Result<OwnedFd> {
        // SAFETY: plain call.
        let fd = unsafe { libc::syscall(libc::SYS_pidfd_open, number, 0) };
        if fd < 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: a new descriptor, nothing else's.
        Ok(unsafe { OwnedFd::from_raw_fd(fd as RawFd) })
    }

    fn signal_by(handle: &OwnedFd, signal: i32) -> bool {
        // SAFETY: plain call; no signal information is passed.
        unsafe { libc::syscall(libc::SYS_pidfd_send_signal, handle.as_raw_fd(), signal, std::ptr::null::<libc::siginfo_t>(), 0) == 0 }
    }

    fn readable(fd: RawFd, wait: Duration) -> bool {
        let mut ask = libc::pollfd { fd, events: libc::POLLIN, revents: 0 };
        // SAFETY: one entry of our own.
        unsafe { libc::poll(&mut ask, 1, wait.as_millis() as i32) > 0 }
    }

    /// One end of the socket, read by lines.
    pub(super) struct Wire {
        pub(super) socket: UnixStream,
        read: Vec<u8>,
    }

    impl Wire {
        fn new(socket: UnixStream) -> Wire {
            Wire { socket, read: Vec::new() }
        }

        /// The next line, waited for `wait` at most. `Ok(None)`: not there yet. `Err`: none can come.
        pub(super) fn line(&mut self, wait: Duration) -> Result<Option<String>, ()> {
            let until = Instant::now() + wait;
            loop {
                if let Some(at) = self.read.iter().position(|b| *b == b'\n') {
                    let line: Vec<u8> = self.read.drain(..=at).collect();
                    return Ok(Some(String::from_utf8_lossy(&line[..at]).into_owned()));
                }
                if self.read.len() > 4096 {
                    return Err(());
                }
                if readable(self.socket.as_raw_fd(), until.saturating_duration_since(Instant::now())) {
                    self.more()?;
                } else if Instant::now() >= until {
                    return Ok(None);
                }
            }
        }

        fn more(&mut self) -> Result<(), ()> {
            let mut chunk = [0u8; 4096];
            match self.socket.read(&mut chunk) {
                Ok(0) => Err(()),
                Ok(n) => {
                    self.read.extend_from_slice(&chunk[..n]);
                    Ok(())
                }
                Err(e) if e.kind() == io::ErrorKind::Interrupted => Ok(()),
                Err(_) => Err(()),
            }
        }

        fn exact(&mut self, n: usize) -> Option<Vec<u8>> {
            while self.read.len() < n {
                self.more().ok()?;
            }
            Some(self.read.drain(..n).collect())
        }
    }

    /// `go`, the length of all that follows, then program, folder, number of arguments, the arguments, and the environment as name and
    /// value, each with its length. The environment of `cmd` is taken as the whole of it.
    pub(super) fn command_bytes(cmd: &Command) -> io::Result<Vec<u8>> {
        let folder = match cmd.get_current_dir() {
            Some(folder) => folder.to_path_buf(),
            None => std::env::current_dir()?,
        };
        let mut items: Vec<&[u8]> = vec![cmd.get_program().as_bytes(), folder.as_os_str().as_bytes()];
        items.extend(cmd.get_args().map(OsStrExt::as_bytes));
        // a `Command` given a zero byte as program, folder or argument holds this text instead, and refuses to start
        let mut zero = items.iter().any(|i| *i == b"<string-with-nul>" || i.contains(&0));
        let count = (items.len() as u32 - 2).to_le_bytes();
        items.insert(2, &count);
        for (name, value) in cmd.get_envs() {
            if let Some(value) = value {
                zero |= name.as_bytes().contains(&0) || value.as_bytes().contains(&0);
                items.extend([name.as_bytes(), value.as_bytes()]);
            }
        }
        if zero {
            let said = crate::lang::tr("lệnh của lần chạy có ký tự không truyền đi được", "the run's command holds a character that cannot be passed on");
            return Err(io::Error::new(io::ErrorKind::InvalidInput, said));
        }
        let length: usize = items.iter().map(|i| i.len() + 4).sum();
        if length > COMMAND_MAX {
            return Err(io::Error::other(crate::lang::tr("lệnh và biến môi trường của lần chạy quá lớn", "the run's command and environment are too large")));
        }
        let mut out = Vec::with_capacity(length + 7);
        out.extend_from_slice(b"go\n");
        out.extend((length as u32).to_le_bytes());
        for item in items {
            out.extend((item.len() as u32).to_le_bytes());
            out.extend_from_slice(item);
        }
        Ok(out)
    }

    fn item<'a>(rest: &mut &'a [u8]) -> Option<&'a [u8]> {
        let (length, tail) = rest.split_first_chunk::<4>()?;
        let (item, tail) = tail.split_at_checked(u32::from_le_bytes(*length) as usize)?;
        *rest = tail;
        Some(item)
    }

    /// The program `command_bytes` wrote, without the `go` line and the length.
    fn command(mut rest: &[u8]) -> Option<Command> {
        let rest = &mut rest;
        let text = OsStr::from_bytes;
        let mut cmd = Command::new(text(item(rest)?));
        cmd.current_dir(text(item(rest)?)).env_clear();
        for _ in 0..u32::from_le_bytes(item(rest)?.try_into().ok()?) {
            cmd.arg(text(item(rest)?));
        }
        while !rest.is_empty() {
            let name = text(item(rest)?);
            cmd.env(name, text(item(rest)?));
        }
        Some(cmd)
    }

    /// The process that made the other end of a Unix socket. `None`: `fd` is no such socket.
    pub(super) fn peer(fd: RawFd) -> Option<i32> {
        let mut family: libc::c_int = 0;
        let mut length = std::mem::size_of_val(&family) as libc::socklen_t;
        // SAFETY: the value and its length are our own.
        let asked = unsafe { libc::getsockopt(fd, libc::SOL_SOCKET, libc::SO_DOMAIN, (&raw mut family).cast(), &mut length) };
        if asked != 0 || family != libc::AF_UNIX {
            return None;
        }
        let mut peer = libc::ucred { pid: 0, uid: 0, gid: 0 };
        let mut length = std::mem::size_of_val(&peer) as libc::socklen_t;
        // SAFETY: as above.
        let asked = unsafe { libc::getsockopt(fd, libc::SOL_SOCKET, libc::SO_PEERCRED, (&raw mut peer).cast(), &mut length) };
        (asked == 0).then_some(peer.pid)
    }

    /// The whole work of `--reap-run`, as the code to exit with. Refused before anything else unless `word` numbers a Unix socket made
    /// by the process that started this one. Run on the main thread, which lives as long as the process.
    pub(in super::super) fn reap_run(word: Option<&str>) -> i32 {
        // SAFETY: plain call.
        let parent = unsafe { libc::getppid() };
        let Some(fd) = word.and_then(|w| w.parse::<RawFd>().ok()).filter(|fd| *fd > 2 && peer(*fd) == Some(parent)) else {
            eprintln!("--reap-run is for the host's own use");
            return USAGE;
        };
        // SAFETY: an open socket, checked above, that nothing else in this process owns.
        let mut wire = Wire::new(unsafe { UnixStream::from_raw_fd(fd) });
        // The last asks for a signal when the host goes, not to end with it: a reaper that was stopped wakes, and ends all.
        // SAFETY: plain calls on this process and its own descriptor.
        let set = unsafe {
            libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) != -1
                && libc::signal(libc::SIGCHLD, libc::SIG_DFL) != libc::SIG_ERR
                && libc::prctl(libc::PR_SET_DUMPABLE, 0) == 0
                && libc::prctl(libc::PR_SET_CHILD_SUBREAPER, 1) == 0
                && libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGCONT) == 0
        };
        if !set || wire.socket.write_all(b"ready\n").is_err() {
            return FAILED;
        }
        // nothing starts unless the whole command is here
        if wire.line(Duration::from_secs(60)) != Ok(Some("go".into())) {
            return FAILED;
        }
        let length = wire.exact(4).and_then(|b| b.try_into().ok()).map(u32::from_le_bytes).map(|n| n as usize);
        let Some(mut cmd) = length.filter(|n| *n <= COMMAND_MAX).and_then(|n| wire.exact(n)).and_then(|b| command(&b)) else {
            return FAILED;
        };
        // SAFETY: plain call.
        let me = unsafe { libc::getpid() };
        // SAFETY: only async-signal-safe calls between fork and exec.
        unsafe {
            cmd.pre_exec(move || {
                libc::setsid();
                libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL);
                if libc::getppid() != me {
                    libc::_exit(FAILED);
                }
                Ok(())
            });
        }
        let agent = match cmd.spawn() {
            Ok(agent) => agent.id() as i32,
            Err(e) => {
                let _ = wire.socket.write_all(format!("failed {}\n", e.raw_os_error().unwrap_or(0)).as_bytes());
                return FAILED;
            }
        };
        let_go_of_stdio();
        let mut told = false;
        let mut heard = wire.socket.write_all(format!("agent {agent}\n").as_bytes()).map(|()| None).map_err(|_| ());
        let end_of_agent = handle_of(agent).ok();
        loop {
            match heard {
                Ok(Some(word)) if word == "leave" => return 0,
                // the one place that gives the verdict's code
                Ok(Some(word)) if word == "end" => return if end_all(END_ALL) { NONE_LEFT } else { FAILED },
                Ok(_) => {}
                // the host has gone: all ends, and no verdict
                Err(()) => {
                    end_all(END_ALL);
                    return FAILED;
                }
            }
            // the agent is looked at and left uncollected, so its number stays its own until the host is done with it
            if !told && let Some(code) = ended_uncollected(agent) {
                told = true;
                let code = code.map_or("none".into(), |c| c.to_string());
                let _ = wire.socket.write_all(format!("ended {code}\n").as_bytes());
            }
            collect_orphans(agent);
            // woken by the host's word and by the agent's end; what else has ended is collected once a second
            let agent_end = end_of_agent.as_ref().filter(|_| !told).map_or(-1, AsRawFd::as_raw_fd);
            let mut waits = [wire.socket.as_raw_fd(), agent_end].map(|fd| libc::pollfd { fd, events: libc::POLLIN, revents: 0 });
            // SAFETY: two entries of our own; a negative number is passed over.
            unsafe { libc::poll(waits.as_mut_ptr(), 2, if end_of_agent.is_some() { 1000 } else { 50 }) };
            heard = wire.line(Duration::ZERO);
        }
    }

    fn let_go_of_stdio() {
        let null = std::fs::OpenOptions::new().read(true).write(true).open("/dev/null");
        for n in 0..3 {
            // SAFETY: the process's own standard descriptors; nothing here uses them after this.
            unsafe {
                match &null {
                    Ok(null) => libc::dup2(null.as_raw_fd(), n),
                    Err(_) => libc::close(n),
                };
            }
        }
    }

    /// The next child that has ended, as `waitid` says it. `Ok(None)`: none has. `Err`: the error number.
    fn ended_child(of: libc::idtype_t, number: i32, keep: bool) -> Result<Option<libc::siginfo_t>, i32> {
        let flags = libc::WEXITED | libc::WNOHANG | libc::__WALL | if keep { libc::WNOWAIT } else { 0 };
        // SAFETY: zero is a value of siginfo_t, and `si_pid` stays 0 when no child has ended.
        unsafe {
            let mut info: libc::siginfo_t = std::mem::zeroed();
            if libc::waitid(of, number as libc::id_t, &mut info, flags) == -1 {
                return Err(io::Error::last_os_error().raw_os_error().unwrap_or(0));
            }
            Ok((info.si_pid() != 0).then_some(info))
        }
    }

    /// `Some`: the agent has ended, with its own code or without one. It is not collected.
    fn ended_uncollected(agent: i32) -> Option<Option<i32>> {
        let info = ended_child(libc::P_PID, agent, true).ok().flatten()?;
        // SAFETY: the information of a child that ended holds its status.
        Some((info.si_code == libc::CLD_EXITED).then(|| unsafe { info.si_status() }))
    }

    /// Collects what else has ended. An ended agent may come first and hide the others until `end`.
    fn collect_orphans(agent: i32) {
        while let Ok(Some(info)) = ended_child(libc::P_ALL, 0, true) {
            // SAFETY: the information of a child that ended holds its number.
            let number = unsafe { info.si_pid() };
            if number == agent || ended_child(libc::P_PID, number, false).is_err() {
                break;
            }
        }
    }

    /// Ends all below this process. `true` once the system says there is no child left. Only its own children are signalled, and none is
    /// collected between the look and the signal, so no number can have passed to another.
    fn end_all(limit: Duration) -> bool {
        let until = Instant::now() + limit;
        // SAFETY: plain call.
        let me = unsafe { libc::getpid() };
        let mut pause = Duration::from_millis(2);
        loop {
            for child in children(me) {
                // SAFETY: our own child, not yet collected.
                unsafe { libc::kill(child, libc::SIGKILL) };
            }
            loop {
                match ended_child(libc::P_ALL, 0, false) {
                    Ok(Some(_)) if Instant::now() < until => {}
                    Ok(_) => break,
                    Err(libc::EINTR) => {}
                    Err(libc::ECHILD) => return true,
                    Err(_) => return false,
                }
            }
            if Instant::now() >= until {
                return false;
            }
            std::thread::sleep(pause);
            // what cannot be ended is not looked for hundreds of times a second
            pause = (pause * 2).min(Duration::from_millis(500));
        }
    }

    pub(super) fn parent_of(number: i32) -> Option<i32> {
        let stat = std::fs::read_to_string(format!("/proc/{number}/stat")).ok()?;
        // the name, in brackets, may hold anything: the fields are read after its last bracket
        stat.rsplit_once(')')?.1.split_whitespace().nth(1)?.parse().ok()
    }

    fn children(of: i32) -> Vec<i32> {
        let Ok(all) = std::fs::read_dir("/proc") else { return Vec::new() };
        all.flatten().filter_map(|e| e.file_name().to_str()?.parse().ok()).filter(|n| parent_of(*n) == Some(of)).collect()
    }
}

#[cfg(all(test, target_os = "linux"))]
#[path = "linux_tests.rs"]
mod tests;
