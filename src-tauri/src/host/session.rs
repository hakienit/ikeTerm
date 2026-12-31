use super::replay::{count_cursor_queries, strip_queries, PictureFilter, REPLAY_MARK};
use super::ring::Ring;
use super::time::now_iso;
use super::Observer;
use crate::host_proto::*;
use crate::lang::tr;
use portable_pty::{native_pty_system, Child, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde_json::json;
use std::collections::VecDeque;
use std::io::{Read, Write};
#[cfg(unix)]
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

fn ended() -> ErrorBody {
    ErrorBody { code: ErrorCode::InvalidArgs, message: tr("Phiên đã kết thúc", "the session has ended"), host_proto: None }
}

/// The brake (IKE-419, docs/terminal-output-spec.md 10.5): a program is read no faster than the host itself takes its output in. Each
/// attach with `window` counts what was sent to its thread and not yet taken there; while one is over this, nothing more is read. It
/// waits for the host alone, never for a client.
pub const BRAKE_AT: usize = 8 << 20;
/// What an event costs in memory beside its text, about: else pieces of a few bytes would add up to gigabytes.
const EVENT_COST: usize = 256;
const BRAKE_LOOK: Duration = Duration::from_millis(5);

/// The count of one attach, shared with its thread.
pub type Behind = Arc<AtomicUsize>;

/// What `event` adds to the count. Its thread takes the same off once it has taken the event.
pub fn cost(event: &Event) -> usize {
    match event {
        Event::Output { text, .. } => text.len() + EVENT_COST,
        _ => 0,
    }
}

struct Sub {
    id: u64,
    tx: Sender<Event>,
    /// Its terminal answers the questions programs ask (see `Attach::answers_queries`).
    answers: bool,
    /// It attached while the picture filter held something the ring does not (inside a picture): until the filter is clear it is sent
    /// what was kept, not what the program printed, or it would get the tail of a sequence whose head it never saw.
    catching_up: bool,
    /// Of an attach with `window`.
    behind: Option<Behind>,
}

impl Sub {
    /// False when its thread is gone.
    fn send(&self, event: Event) -> bool {
        // added first: the thread may take the event off before `send` returns
        if let Some(behind) = &self.behind {
            behind.fetch_add(cost(&event), Ordering::SeqCst);
        }
        self.tx.send(event).is_ok()
    }
}

struct Inner {
    desired: Desired,
    observed: Observed,
    pid: Option<u32>,
    exit_code: Option<i32>,
    exit_signal: Option<String>,
    exited_at: Option<String>,
    cols: u16,
    rows: u16,
    ring: Ring,
    /// Takes the pictures out of what `ring` stores (IKE-343).
    pictures: PictureFilter,
    /// Where in the stored stream the last picture was dropped, and where the stream stood when the piece that told was stored: a
    /// replay that starts at or before the first, and is not a resume from the second on, ends with the mark.
    picture: Option<(u64, u64)>,
    subs: Vec<Sub>,
    master: Option<Box<dyn MasterPty + Send>>,
    reader_done: bool,
    killing: bool,
    /// The child has ended. Until its exit is recorded the brake is off, so that no wait puts its last output behind the exit.
    child_ended: bool,
}

/// Whether the program's output is to be left unread for now. It asks the attaches there are now, so whatever takes one away ends its wait.
fn braked(i: &Inner) -> bool {
    let ending = i.child_ended && i.observed != Observed::Exited;
    !ending && i.subs.iter().any(|s| s.behind.as_ref().is_some_and(|b| b.load(Ordering::SeqCst) > BRAKE_AT))
}

/// Input is refused while more than this already waits for the program. An empty queue takes any one write.
const WAITING_MAX: usize = 1 << 20;

/// A terminal's input: whole writes, in the order sent, to the one thread that writes them. A program that does not read holds that
/// thread and nobody else (IKE-367).
#[derive(Default)]
struct Input {
    waiting: Mutex<Waiting>,
    cv: Condvar,
}

#[derive(Default)]
struct Waiting {
    queue: VecDeque<Vec<u8>>,
    /// Bytes not yet written: the queue's and those of the write under way.
    bytes: usize,
    /// A stop is under way: nothing is taken until it has failed.
    held: bool,
    /// The session has ended or a write failed: nothing more is taken or written.
    closed: bool,
    /// The writing thread is over.
    ended: bool,
}

impl Input {
    /// Never blocks: an `Ok` means the data is accepted, not that the program has read it.
    fn push(&self, data: Vec<u8>) -> Result<(), ErrorBody> {
        let refused = |code, message| Err(ErrorBody { code, message, host_proto: None });
        let mut w = self.waiting.lock().unwrap();
        if w.closed {
            return refused(ErrorCode::Internal, tr("Terminal không nhận thêm dữ liệu nhập", "the terminal takes no more input"));
        }
        if w.held {
            return refused(ErrorCode::InvalidArgs, tr("Terminal đang được dừng", "the terminal is being stopped"));
        }
        if w.bytes > WAITING_MAX {
            return refused(ErrorCode::InvalidArgs, tr("Chương trình không đọc dữ liệu nhập: đã có hơn 1 MiB đang chờ", "the program is not reading its input: more than 1 MiB already waits for it"));
        }
        if !data.is_empty() {
            w.bytes += data.len();
            w.queue.push_back(data);
            self.cv.notify_all();
        }
        Ok(())
    }

    /// A stop is asked: what waits is dropped and nothing more is taken. The write under way still counts until it returns.
    fn hold(&self) {
        let w = &mut *self.waiting.lock().unwrap();
        w.held = true;
        w.bytes -= w.queue.drain(..).map(|d| d.len()).sum::<usize>();
    }

    /// The stop failed: input is taken again.
    fn resume(&self) {
        self.waiting.lock().unwrap().held = false;
    }

    /// Drops what waits. The thread ends now, or when the write it is in returns.
    fn close(&self) {
        let mut w = self.waiting.lock().unwrap();
        w.closed = true;
        w.queue.clear();
        self.cv.notify_all();
    }

    /// True once the writing thread is over, or false after `timeout`.
    #[cfg(any(unix, test))]
    fn ended_within(&self, timeout: Duration) -> bool {
        let w = self.waiting.lock().unwrap();
        self.cv.wait_timeout_while(w, timeout, |w| !w.ended).unwrap().0.ended
    }

    /// For a closed input of an ended program. Linux does not end a write to such a terminal (macOS does, with an error), so the writing
    /// thread would stay as long as the host. Opening the program's side `tty` again and throwing away what waits there lets the write
    /// return. After 3 s the thread is left: a large write on a slow flush can take longer.
    #[cfg(unix)]
    fn unstick(&self, tty: &Path) {
        use std::os::fd::AsRawFd;
        use std::os::unix::fs::OpenOptionsExt;
        use std::time::Instant;
        // O_NOCTTY: the host has no controlling terminal and must never take this one
        let flags = libc::O_NOCTTY | libc::O_NONBLOCK | libc::O_CLOEXEC;
        let Ok(program_side) = std::fs::OpenOptions::new().read(true).write(true).custom_flags(flags).open(tty) else { return };
        // SAFETY: a descriptor that is open for as long as `program_side` lives; `tcflush` takes no pointer
        let flush = || unsafe { libc::tcflush(program_side.as_raw_fd(), libc::TCIFLUSH) };
        let end = Instant::now() + Duration::from_secs(3);
        while Instant::now() < end {
            flush();
            if self.ended_within(Duration::from_millis(5)) {
                break;
            }
        }
        // room for the end of input that the writer sends when it is dropped
        flush();
    }

    /// The writing thread: one `write_all` for each write, never joined (a program may read "text and Enter" in one write as a paste).
    fn drain(&self, writer: &Mutex<Box<dyn Write + Send>>) {
        let mut w = self.waiting.lock().unwrap();
        while !w.closed {
            let Some(data) = w.queue.pop_front() else {
                w = self.cv.wait(w).unwrap();
                continue;
            };
            drop(w);
            let wrote = {
                let mut to = writer.lock().unwrap();
                to.write_all(&data).and_then(|_| to.flush())
            };
            w = self.waiting.lock().unwrap();
            w.bytes -= data.len();
            w.closed |= wrote.is_err();
        }
        w.queue.clear();
        w.ended = true;
        self.cv.notify_all();
    }
}

/// One PTY and its child. Whoever holds `inner` sees one consistent state: output is appended and handed to attached clients under
/// the same lock a client attaches under, so a client that attaches gets every byte once, in order.
pub struct Session {
    pub id: String,
    argv0: String,
    argv: Vec<String>,
    cwd: Option<String>,
    started_at: String,
    inner: Mutex<Inner>,
    cv: Condvar,
    input: Arc<Input>,
    /// Lives as long as the session, not as long as the writing thread: dropping it sends the program an end of input (Unix).
    _writer: Arc<Mutex<Box<dyn Write + Send>>>,
    /// The path of the program's side of the terminal.
    #[cfg(unix)]
    tty: Option<PathBuf>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    observer: Arc<dyn Observer>,
}

fn fail(message: impl std::fmt::Display) -> ErrorBody {
    ErrorBody { code: ErrorCode::SpawnFailed, message: message.to_string(), host_proto: None }
}

/// How long a stop request may take before the host says it failed.
const STOP_WITHIN: Duration = Duration::from_secs(5);
/// How long a program gets to end after the hangup before it is killed (Unix).
const HANGUP_GRACE: Duration = Duration::from_secs(2);

/// An argument as `SessionInfo` shows it: at most 512 bytes (cut at a character, ended with `…`). The whole command stays with the session;
/// what a client is told must stay small, because `hello` and `list` carry it for every session in one frame, and a command can carry
/// a Task's prompt.
const ARGV_SHOWN: usize = 512;
pub(crate) fn cut_argument(a: &str) -> String {
    if a.len() <= ARGV_SHOWN {
        return a.to_string();
    }
    let mut end = ARGV_SHOWN;
    while !a.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &a[..end])
}

impl Session {
    pub fn launch(a: &Spawn, ring_cap: usize, observer: Arc<dyn Observer>) -> Result<Arc<Session>, ErrorBody> {
        let pair = native_pty_system().openpty(PtySize { rows: a.rows, cols: a.cols, pixel_width: 0, pixel_height: 0 }).map_err(fail)?;
        let argv = if a.argv.is_empty() { vec![crate::pty::default_shell()] } else { a.argv.clone() };
        let mut cmd = CommandBuilder::new(&argv[0]);
        cmd.args(&argv[1..]);
        // a run of the host (IKE-272): an empty environment, then the host's variables on the allowlist, as a headless run has
        if let Some(extra) = &a.allow_env {
            cmd.env_clear();
            for (k, v) in super::runtime::claude::envallow::clean_env(std::env::vars_os(), extra, cfg!(windows)).env {
                cmd.env(k, v);
            }
        }
        if !a.env.contains_key("TERM") {
            cmd.env("TERM", "xterm-256color");
        }
        for key in &a.env_remove {
            cmd.env_remove(key);
        }
        for (key, value) in &a.env {
            cmd.env(key, value);
        }
        if let Some(dir) = &a.cwd {
            cmd.cwd(dir);
        }
        // Windows: the program itself, not what it starts, goes into a job that ends with this host however the host ends
        // (IKE-512). Closing the console alone can miss a program that is still starting. The job is made before the start, so
        // that only joining it stands between the start and the job holding the program.
        #[cfg(windows)]
        let job = crate::platform::Job::for_terminal();
        let child = pair.slave.spawn_command(cmd).map_err(fail)?;
        // a system that refuses does not keep the terminal from opening
        #[cfg(windows)]
        let job = job.ok().filter(|j| child.as_raw_handle().is_some_and(|h| j.join(h as _)));
        #[cfg(windows)]
        if job.is_none() {
            eprintln!("terminal: its program is in no job of the host");
        }
        drop(pair.slave);
        let reader = pair.master.try_clone_reader().map_err(fail)?;
        let writer = Arc::new(Mutex::new(pair.master.take_writer().map_err(fail)?));
        let input = Arc::new(Input::default());
        #[cfg(unix)]
        let tty = pair.master.tty_name();
        let pid = child.process_id();
        let session = Arc::new(Session {
            id: a.session.clone(),
            argv0: argv[0].clone(),
            argv: argv.clone(),
            cwd: a.cwd.clone(),
            started_at: now_iso(),
            inner: Mutex::new(Inner {
                desired: Desired::Running,
                // The child exists: spawning succeeded.
                observed: Observed::Running,
                pid,
                exit_code: None,
                exit_signal: None,
                exited_at: None,
                cols: a.cols,
                rows: a.rows,
                ring: Ring::new(ring_cap),
                pictures: PictureFilter::new(),
                picture: None,
                subs: Vec::new(),
                master: Some(pair.master),
                reader_done: false,
                killing: false,
                child_ended: false,
            }),
            cv: Condvar::new(),
            input: input.clone(),
            _writer: writer.clone(),
            #[cfg(unix)]
            tty,
            killer: Mutex::new(child.clone_killer()),
            observer,
        });
        session.observer.lifecycle(&session.id, "session.spawned", json!({ "argv0": session.argv0, "pid": pid, "cols": a.cols, "rows": a.rows, "cwd": a.cwd }));
        session.observer.lifecycle(&session.id, "session.running", json!({ "pid": pid }));
        std::thread::spawn(move || input.drain(&writer));
        let s = session.clone();
        std::thread::spawn(move || s.read_loop(reader));
        let s = session.clone();
        std::thread::spawn(move || {
            s.watch(child);
            // held until the program has ended
            #[cfg(windows)]
            drop(job);
        });
        Ok(session)
    }

    pub fn observed(&self) -> Observed {
        self.inner.lock().unwrap().observed
    }

    pub fn info(&self) -> SessionInfo {
        let i = self.inner.lock().unwrap();
        SessionInfo {
            session: self.id.clone(),
            pid: i.pid,
            desired: i.desired,
            observed: i.observed,
            started_at: self.started_at.clone(),
            exited_at: i.exited_at.clone(),
            exit_code: i.exit_code,
            cols: i.cols,
            rows: i.rows,
            next_seq: i.ring.next_seq(),
            buffer_bytes: i.ring.len() as u64,
            argv0: self.argv0.clone(),
            argv: self.argv.iter().map(|a| cut_argument(a)).collect(),
            cwd: self.cwd.clone(),
        }
    }

    fn read_loop(self: Arc<Self>, mut reader: Box<dyn Read + Send>) {
        let (mut buf, mut pending, mut carry) = ([0u8; 8192], Vec::new(), Vec::new());
        loop {
            // the lock is let go before the sleep: a detach, a kill and a removed key need it
            while braked(&self.inner.lock().unwrap()) {
                std::thread::sleep(BRAKE_LOOK);
            }
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let queries = count_cursor_queries(&mut carry, &buf[..n]);
                    pending.extend_from_slice(&buf[..n]);
                    let text = crate::pty::take_utf8(&mut pending);
                    let attached = if text.is_empty() { self.inner.lock().unwrap().subs.iter().any(|s| s.answers) } else { self.push_output(&text) };
                    // ConPTY asks where the cursor is and sends nothing more until it is told. With a window attached its terminal
                    // answers; with none, the host does, or the session would stall on its first line.
                    if !attached {
                        for _ in 0..queries {
                            let _ = self.input.push(b"\x1b[1;1R".to_vec());
                        }
                    }
                }
            }
        }
        if !pending.is_empty() {
            self.push_output(&String::from_utf8_lossy(&pending));
        }
        let mut i = self.inner.lock().unwrap();
        i.reader_done = true;
        self.cv.notify_all();
    }

    /// Keeps `text` in the ring (without its pictures) and sends it to every attached client. True when an attached client's terminal
    /// answers queries.
    fn push_output(&self, text: &str) -> bool {
        push(&mut self.inner.lock().unwrap(), &self.id, text)
    }

    fn broadcast(&self, i: &mut Inner, event: Event) {
        i.subs.retain(|s| s.tx.send(event.clone()).is_ok());
    }

    /// Waits for the child to end, lets the reader take the last output, then records the exit. Only then is the session `exited`.
    fn watch(self: Arc<Self>, mut child: Box<dyn Child + Send + Sync>) {
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break Some(status),
                Ok(None) => std::thread::sleep(Duration::from_millis(50)),
                Err(_) => break None,
            }
        };
        // Unix ends the reader by itself once the child's side of the PTY closes. ConPTY keeps its pipe open: closing our end does it.
        // ponytail: a program the child left running with the terminal still open keeps the reader alive; the exit is recorded
        // after this wait anyway, and the reader thread ends when that program does.
        let mut i = self.inner.lock().unwrap();
        i.child_ended = true;
        let (mut i, _) = self.cv.wait_timeout_while(i, Duration::from_millis(500), |i| !i.reader_done).unwrap();
        let master = i.master.take();
        drop(i);
        drop(master);
        let i = self.inner.lock().unwrap();
        let (mut i, _) = self.cv.wait_timeout_while(i, Duration::from_secs(2), |i| !i.reader_done).unwrap();
        i.observed = Observed::Exited;
        i.exit_code = status.as_ref().map(|s| s.exit_code() as i32);
        i.exit_signal = status.as_ref().and_then(|s| s.signal().map(str::to_string));
        i.exited_at = Some(now_iso());
        // after the master is gone: on Windows that is what ends a write that was still under way
        self.input.close();
        let (code, signal, requested) = (i.exit_code, i.exit_signal.clone(), i.desired == Desired::Stopped);
        self.broadcast(&mut i, Event::Exit { session: self.id.clone(), code, signal: signal.clone() });
        let desired = i.desired;
        self.broadcast(&mut i, Event::State { session: self.id.clone(), desired, observed: Observed::Exited });
        self.cv.notify_all();
        drop(i);
        self.observer.lifecycle(&self.id, "session.exited", json!({ "exitCode": code, "signal": signal, "requested": requested }));
        // A write may still be under way. `tty` is still this terminal's: `_writer` holds its master open, and `self` holds `_writer`,
        // so the system gives the path to no other terminal meanwhile.
        #[cfg(unix)]
        if let Some(tty) = &self.tty
            && !self.input.ended_within(Duration::from_millis(200))
        {
            self.input.unstick(tty);
        }
    }

    /// Asks the child to stop. Returns at once: `desired` is `stopped` now, `observed` becomes `exited` only when the process is gone.
    pub fn kill(self: &Arc<Self>) {
        {
            let mut i = self.inner.lock().unwrap();
            if i.observed == Observed::Exited || i.killing {
                return;
            }
            i.desired = Desired::Stopped;
            i.killing = true;
            // A hangup leaves the program time to end: what still waits is not for it any more (a write under way goes on). Windows ends the
            // program at once, and ConPTY may be waiting for the cursor answer, without which the console might not close.
            if cfg!(unix) {
                self.input.hold();
            }
            let observed = i.observed;
            self.broadcast(&mut i, Event::State { session: self.id.clone(), desired: Desired::Stopped, observed });
        }
        self.observer.lifecycle(&self.id, "session.stop_requested", json!({}));
        let me = self.clone();
        std::thread::spawn(move || {
            // Unix: hangs up, as closing a terminal does. Windows: ends the process.
            let _ = me.killer.lock().unwrap().kill();
            let i = me.inner.lock().unwrap();
            let (i, _) = me.cv.wait_timeout_while(i, HANGUP_GRACE, |i| i.observed != Observed::Exited).unwrap();
            // A program that ignores the hangup is killed outright (its whole process group; the child leads its own).
            #[cfg(unix)]
            if let (Some(pid), true) = (i.pid, i.observed != Observed::Exited) {
                unsafe {
                    libc::kill(-(pid as i32), libc::SIGKILL);
                    libc::kill(pid as i32, libc::SIGKILL);
                }
            }
            let (mut i, _) = me.cv.wait_timeout_while(i, STOP_WITHIN - HANGUP_GRACE, |i| i.observed != Observed::Exited).unwrap();
            if i.observed != Observed::Exited {
                i.killing = false;
                me.input.resume();
                drop(i);
                me.observer.lifecycle(&me.id, "session.stop_failed", json!({ "afterMs": STOP_WITHIN.as_millis() as u64 }));
            }
        });
    }

    /// True once the session is `exited`, or false after `timeout`.
    pub fn wait_exited(&self, timeout: Duration) -> bool {
        let i = self.inner.lock().unwrap();
        let (i, _) = self.cv.wait_timeout_while(i, timeout, |i| i.observed != Observed::Exited).unwrap();
        i.observed == Observed::Exited
    }

    pub fn write(&self, data: &str) -> Result<(), ErrorBody> {
        if self.inner.lock().unwrap().observed == Observed::Exited {
            return Err(ended());
        }
        self.input.push(data.as_bytes().to_vec())
    }

    /// True once the thread that writes the input is over, or false after `timeout` (tests).
    #[cfg(test)]
    pub(super) fn input_ended(&self, timeout: Duration) -> bool {
        self.input.ended_within(timeout)
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), ErrorBody> {
        let mut i = self.inner.lock().unwrap();
        let Some(master) = i.master.as_ref() else {
            return Err(ended());
        };
        master.resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }).map_err(|e| ErrorBody { code: ErrorCode::Internal, message: e.to_string(), host_proto: None })?;
        i.cols = cols;
        i.rows = rows;
        Ok(())
    }

    /// Replays what the client missed (from `since`), then sends it everything new. The questions in old output are taken out of the
    /// replay: its terminal would answer them again and type the answers into the program. A replay that lost a picture ends with one
    /// mark (see `replay`).
    /// ponytail: a query cut exactly at a 128 KiB replay boundary is not recognised and stays.
    pub fn attach(&self, sub: u64, since: u64, answers: bool, tx: Sender<Event>, behind: Option<Behind>) -> AttachOk {
        subscribe(&mut self.inner.lock().unwrap(), &self.id, sub, since, answers, tx, behind)
    }

    /// The counts of the attaches with `window`.
    #[cfg(all(test, unix))]
    pub fn behind(&self) -> Vec<usize> {
        self.inner.lock().unwrap().subs.iter().filter_map(|s| s.behind.as_ref().map(|b| b.load(Ordering::SeqCst))).collect()
    }

    pub fn detach(&self, sub: u64) {
        self.inner.lock().unwrap().subs.retain(|s| s.id != sub);
    }
}

/// One piece of live output, after it was stored.
struct Piece {
    /// Where the piece starts in the stored stream, and where it ends: `end - seq` is the bytes the ring took (`kept`), which is less
    /// than `text` when a picture was left out.
    seq: u64,
    end: u64,
    /// What the program printed.
    text: String,
    /// What was stored.
    kept: String,
    /// The picture filter holds something the ring does not, after this piece.
    holding: bool,
    /// This piece told the filter that a picture is being dropped (`picture_at` was set).
    picture: bool,
}

/// Stores `text` in `ring` through `filter`, in pieces of at most `max` bytes cut between characters, and records in `picture` where a
/// picture was dropped. It needs no child process: the session calls it under its lock, and the tests call it alone.
fn store(ring: &mut Ring, filter: &mut PictureFilter, picture: &mut Option<(u64, u64)>, text: &str, max: usize) -> Vec<Piece> {
    let mut pieces = Vec::new();
    for event in split_output("", 0, text, max) {
        let Event::Output { text, .. } = event else { continue };
        let seq = ring.next_seq();
        let fed = filter.feed(&text);
        ring.append(&fed.kept);
        let end = ring.next_seq();
        if let Some(at) = fed.picture_at {
            *picture = Some((seq + at as u64, end));
        }
        pieces.push(Piece { seq, end, text, kept: fed.kept, holding: filter.holding(), picture: fed.picture_at.is_some() });
    }
    pieces
}

/// What one client is sent of `piece`: the whole text, or, while it is catching up, what was kept (nothing when that is empty).
fn deliver(catching_up: &mut bool, piece: &Piece, session: &str) -> Option<Event> {
    let text = if *catching_up {
        if !piece.holding {
            *catching_up = false;
        }
        &piece.kept
    } else {
        &piece.text
    };
    (!text.is_empty()).then(|| Event::Output { session: session.to_string(), seq: piece.seq, end: piece.end, text: text.clone() })
}

/// Everything one client is sent for `piece`. A client that was catching up (it attached while the filter held an undecided head, so
/// its replay had no mark) and whose piece turned out to hold a picture gets `REPLAY_MARK` after the kept text, as a replay would
/// have: else the picture vanishes with no line. The mark's `seq` and `end` are the end of the piece, so the next event meets it.
fn deliver_all(catching_up: &mut bool, piece: &Piece, session: &str) -> Vec<Event> {
    let was_catching_up = *catching_up;
    let mut events: Vec<Event> = deliver(catching_up, piece, session).into_iter().collect();
    if was_catching_up && piece.picture {
        events.push(Event::Output { session: session.to_string(), seq: piece.end, end: piece.end, text: REPLAY_MARK.to_string() });
    }
    events
}

/// Keeps `text` in the ring (without its pictures) and sends it to every attached client. True when an attached client's terminal
/// answers queries.
fn push(i: &mut Inner, session: &str, text: &str) -> bool {
    for piece in store(&mut i.ring, &mut i.pictures, &mut i.picture, text, OUTPUT_CHUNK) {
        i.subs.retain_mut(|s| {
            let events = deliver_all(&mut s.catching_up, &piece, session);
            events.into_iter().all(|event| s.send(event))
        });
    }
    i.subs.iter().any(|s| s.answers)
}

/// What a client that attaches at `since` is sent first, and then every new event (`Sub`). The one place that decides whether it
/// is still catching up.
fn subscribe(i: &mut Inner, session: &str, sub: u64, since: u64, answers: bool, tx: Sender<Event>, behind: Option<Behind>) -> AttachOk {
    i.subs.retain(|s| s.id != sub);
    let holding = i.pictures.holding();
    let (events, ok) = replay(&i.ring, i.picture, since, holding, session);
    let new = Sub { id: sub, tx, answers, catching_up: holding, behind };
    for event in events {
        // the replay counts too
        let _ = new.send(event);
    }
    if i.observed == Observed::Exited {
        let _ = new.send(Event::Exit { session: session.to_string(), code: i.exit_code, signal: i.exit_signal.clone() });
        let _ = new.send(Event::State { session: session.to_string(), desired: i.desired, observed: Observed::Exited });
    } else {
        i.subs.push(new);
    }
    ok
}

/// What a client that attaches at `since` is sent first. When the filter is inside a sequence it dropped, a page that kept its terminal
/// is still inside it (the terminator went with the sequence): one `CAN` first ends it, and a new page takes it as nothing. Then the
/// stored text in events of at most `OUTPUT_CHUNK`, without the questions a terminal would answer. Then, when a picture was dropped at
/// or after the first byte replayed, and the client is not resuming after it (`since` at or past the end of the piece that told, and not
/// the start of the stream), one more event: `REPLAY_MARK`, with `seq` and `end` at the end of the stream, so it comes after the replay
/// and the next live event meets it.
// ponytail: two limits. A client that resumes (`since` at or past the end of the piece that told) right before a piece that holds only a
// picture is sent no line: its replay has nothing after `since`, and `push` marks only a client that was catching up. And a client that
// attached inside a picture already decided gets the mark once, with its replay; a second picture in the same stretch marks again.
// Upgrade path: a per-client "told" flag and a cursor of the last picture each client saw.
fn replay(ring: &Ring, picture: Option<(u64, u64)>, since: u64, holding: bool, session: &str) -> (Vec<Event>, AttachOk) {
    let replay = ring.read_from(since);
    let mut events = Vec::new();
    let mut event = |seq: u64, end: u64, text: &str| events.push(Event::Output { session: session.to_string(), seq, end, text: text.to_string() });
    if holding {
        event(replay.from_seq, replay.from_seq, "\x18");
    }
    for e in split_output(session, replay.from_seq, &replay.text, OUTPUT_CHUNK) {
        if let Event::Output { seq, end, text, .. } = e {
            let text = strip_queries(&text);
            if !text.is_empty() {
                event(seq, end, &text);
            }
        }
    }
    if picture.is_some_and(|(at, end)| at >= replay.from_seq && (since < end || since == 0)) {
        event(replay.next_seq, replay.next_seq, REPLAY_MARK);
    }
    (events, AttachOk { from_seq: replay.from_seq, truncated: replay.truncated, next_seq: replay.next_seq })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::RING_BYTES;

    #[test]
    fn what_a_client_is_told_of_a_command_stays_small_and_cuts_at_a_character() {
        assert_eq!(cut_argument("claude"), "claude");
        let long = "x".repeat(5000);
        let cut = cut_argument(&long);
        assert!(cut.len() <= 512 + '…'.len_utf8() && cut.ends_with('…'));
        // a multi-byte character on the cut is not split
        let thai = "ก".repeat(400); // three bytes each
        let cut = cut_argument(&thai);
        assert!(cut.ends_with('…') && cut.chars().filter(|c| *c == 'ก').count() == 170);
    }

    // ---- pictures in the ring (IKE-343, AC30 to AC32b, S8): no child process, so they run the same on every system

    fn kitty(bytes: usize) -> String {
        format!("\x1b_Ga=T,f=100;{}\x1b\\", "A".repeat(bytes))
    }
    fn sixel(bytes: usize) -> String {
        format!("\x1bPq#0;2;0;0;0{}\x1b\\", "~".repeat(bytes))
    }
    fn iip(bytes: usize) -> String {
        format!("\x1b]1337;File=inline=1:{}\x07", "A".repeat(bytes))
    }

    /// The ring, the filter and the position of the last picture, as a session holds them.
    struct Seam {
        ring: Ring,
        filter: PictureFilter,
        picture: Option<(u64, u64)>,
    }

    impl Seam {
        fn new(cap: usize) -> Seam {
            Seam { ring: Ring::new(cap), filter: PictureFilter::new(), picture: None }
        }
        fn print(&mut self, text: &str) -> Vec<Piece> {
            store(&mut self.ring, &mut self.filter, &mut self.picture, text, OUTPUT_CHUNK)
        }
        fn replay(&self, since: u64) -> (Vec<Event>, AttachOk) {
            replay(&self.ring, self.picture, since, self.filter.holding(), "s")
        }
        /// The replay's text, without the mark, and whether it ends with the mark.
        fn replayed(&self, since: u64) -> (String, bool) {
            let (events, _) = self.replay(since);
            let texts: Vec<&str> = events.iter().filter_map(|e| if let Event::Output { text, .. } = e { Some(text.as_str()) } else { None }).collect();
            let marked = texts.last() == Some(&REPLAY_MARK);
            let n = texts.len() - usize::from(marked);
            (texts[..n].concat().trim_start_matches('\x18').to_string(), marked)
        }
    }

    fn texts(events: &[Event]) -> Vec<String> {
        events.iter().filter_map(|e| if let Event::Output { text, .. } = e { Some(text.clone()) } else { None }).collect()
    }

    #[test]
    fn a_picture_of_1_mb_adds_less_than_1_kb_to_the_ring() {
        for (kind, picture) in [("kitty", kitty(1 << 20)), ("sixel", sixel(1 << 20)), ("inline image", iip(1 << 20))] {
            let mut seam = Seam::new(RING_BYTES);
            seam.print("before");
            let before = seam.ring.len();
            let pieces = seam.print(&picture);
            assert!(pieces.len() > 1, "{kind}: the picture is in several pieces");
            seam.print("after");
            assert!(seam.ring.len() - before < 1024, "{kind}: the ring grew by {}", seam.ring.len() - before);
            assert_eq!(seam.ring.len(), "before".len() + "after".len(), "{kind}");
            // the same, printed a few hundred bytes at a time
            let mut slow = Seam::new(RING_BYTES);
            for part in picture.as_bytes().chunks(777) {
                slow.print(std::str::from_utf8(part).unwrap());
            }
            assert_eq!(slow.ring.len(), 0, "{kind}, in small pieces");
        }
    }

    #[test]
    fn the_text_before_and_after_a_picture_is_replayed_in_order() {
        let mut seam = Seam::new(RING_BYTES);
        seam.print(&format!("before\r\n{}after\r\n", kitty(5000)));
        seam.print(&format!("{}{}end", sixel(100), iip(100)));
        let (text, marked) = seam.replayed(0);
        assert_eq!(text, "before\r\nafter\r\nend");
        assert!(marked);
    }

    #[test]
    fn a_replay_ends_with_one_mark_after_a_picture_and_none_after_a_query() {
        let mut seam = Seam::new(RING_BYTES);
        seam.print(&format!("a{}b{}c{}d", kitty(10), sixel(10), iip(10)));
        let (events, ok) = seam.replay(0);
        let texts = texts(&events);
        assert_eq!(texts.iter().filter(|t| *t == REPLAY_MARK).count(), 1, "three pictures, one mark");
        assert_eq!(texts.last().map(String::as_str), Some(REPLAY_MARK), "the mark is last");
        assert_eq!(texts[..texts.len() - 1].concat(), "abcd");
        if let Some(Event::Output { seq, end, .. }) = events.last() {
            assert_eq!((*seq, *end), (ok.next_seq, ok.next_seq), "it covers no byte, so the next live event meets it");
        }
        // a client that is past the picture has nothing to be told
        assert!(!seam.replayed(seam.ring.next_seq()).1);
        // a support query, a delete, a size query and shell marks are not pictures
        for quiet in ["\x1b_Ga=q,i=31,s=1,v=1,t=d,f=24;AAAA\x1b\\", "\x1b_Ga=d,d=a\x1b\\", "\x1b[?1;1;0S", "\x1b]1337;SetMark\x07", "\x1b_iketerm;pictures-not-kept\x1b\\"] {
            let mut seam = Seam::new(RING_BYTES);
            seam.print(&format!("a{quiet}b"));
            let (text, marked) = seam.replayed(0);
            assert!(!marked, "{quiet:?}");
            assert_eq!(strip_queries(&text), "ab", "{quiet:?}");
        }
        // a picture whose place the ring has already dropped is not reported
        let mut small = Seam::new(16);
        small.print(&format!("x{}", kitty(10)));
        assert!(small.replayed(0).1);
        small.print(&"y".repeat(100));
        assert!(!small.replayed(0).1, "the ring no longer reaches back to it");
    }

    #[test]
    fn a_replay_after_a_picture_and_its_queries_holds_nothing_a_terminal_answers() {
        let mut seam = Seam::new(RING_BYTES);
        let sent = format!(
            "before{}\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\\x1b[?1;1;0S\x1b[?2;1;0S\x1b[?3;1;0S\x1b[14t\x1b[16t\x1b[18t\x1b[c\x1b[>q\x1b[6n{}after",
            kitty(100),
            sixel(100)
        );
        // in pieces of every awkward size, as a reader hands it over
        for part in sent.as_bytes().chunks(13) {
            seam.print(std::str::from_utf8(part).unwrap());
        }
        let (events, _) = seam.replay(0);
        let all = texts(&events).concat();
        let body = all.strip_suffix(REPLAY_MARK).expect("one mark at the end");
        assert!(body.contains("before") && body.contains("after") && body.find("before") < body.find("after"));
        assert!(!body.contains("\x1b_") && !body.contains("\x1bPq"), "no picture, no graphics command: {body:?}");
        assert_eq!(strip_queries(body), body, "nothing is left for strip_queries to take out");
        for asked in ["[?1;1;0S", "[?2;1;0S", "[14t", "[16t", "[18t", "[c", "[>q", "[6n"] {
            assert!(!body.contains(asked), "{asked}");
        }
    }

    #[test]
    fn the_stored_stream_is_numbered_without_gaps_and_without_the_pictures() {
        let mut seam = Seam::new(RING_BYTES);
        let mut pieces = seam.print(&format!("one{}two", kitty(300_000)));
        pieces.extend(seam.print(&format!("{}three", sixel(10))));
        let mut next = 0;
        for p in &pieces {
            assert_eq!(p.seq, next, "each piece starts where the one before ended");
            assert_eq!(p.end - p.seq, p.kept.len() as u64, "the numbers count what is stored");
            next = p.end;
        }
        assert_eq!(next, "onetwothree".len() as u64);
        let printed = "one".len() + kitty(300_000).len() + "two".len() + sixel(10).len() + "three".len();
        assert_eq!(pieces.iter().map(|p| p.text.len()).sum::<usize>(), printed, "the live text is whole");
    }

    #[test]
    fn a_client_that_attaches_inside_a_picture_gets_only_the_text_after_it() {
        let mut seam = Seam::new(RING_BYTES);
        seam.print("before");
        let first = seam.print("\x1b_Ga=T,f=100;AAAA");
        assert!(first[0].holding, "the filter is inside the picture");
        // a client attaches now: its replay has no head for what comes next
        let mut late = seam.filter.holding();
        assert!(late);
        let (replayed, _) = seam.replayed(0);
        assert_eq!(replayed, "before");
        let mut got = vec![replayed];
        let mut next = seam.ring.next_seq();
        for text in ["AAAA", "AAAA\x1b\\after", "!more"] {
            for p in seam.print(text) {
                if let Some(Event::Output { seq, end, text, .. }) = deliver(&mut late, &p, "s") {
                    assert_eq!(seq, next, "its events meet the replay");
                    next = end;
                    got.push(text);
                }
            }
        }
        assert_eq!(got.concat(), "beforeafter!more");
        assert!(!late, "it is sent whole pieces again once the picture ended");
        assert!(seam.replayed(0).0 == got.concat());
        // a client that attached before the picture is sent it whole
        let mut early = false;
        let p = seam.print("x\x1b_Ga=T;ZZ\x1b\\y");
        assert_eq!(deliver(&mut early, &p[0], "s").and_then(|e| if let Event::Output { text, .. } = e { Some(text) } else { None }).as_deref(), Some("x\x1b_Ga=T;ZZ\x1b\\y"));
    }

    #[test]
    fn a_client_that_attaches_after_a_lone_esc_gets_the_whole_sequence() {
        // a lone ESC is held, not stored: the client is sent it with what follows
        let mut seam = Seam::new(RING_BYTES);
        seam.print("a\x1b");
        let mut late = seam.filter.holding();
        let p = seam.print("[31mred");
        let sent = deliver(&mut late, &p[0], "s");
        assert!(matches!(sent, Some(Event::Output { ref text, .. }) if text == "\x1b[31mred"));
        assert!(!late);
    }

    /// A session's state with no PTY behind it: what `push` and `subscribe` work on.
    fn inner(cap: usize) -> Inner {
        Inner {
            desired: Desired::Running,
            observed: Observed::Running,
            pid: None,
            exit_code: None,
            exit_signal: None,
            exited_at: None,
            cols: 80,
            rows: 24,
            ring: Ring::new(cap),
            pictures: PictureFilter::new(),
            picture: None,
            subs: Vec::new(),
            master: None,
            reader_done: false,
            killing: false,
            child_ended: false,
        }
    }

    fn drain(rx: &std::sync::mpsc::Receiver<Event>) -> Vec<String> {
        texts(&rx.try_iter().collect::<Vec<_>>())
    }

    #[test]
    fn attaching_inside_a_picture_makes_the_client_catch_up_and_cancels_what_its_terminal_is_inside() {
        let mut i = inner(RING_BYTES);
        push(&mut i, "s", "before\x1b_Ga=T,f=100;AAAA");
        let (tx, rx) = std::sync::mpsc::channel();
        subscribe(&mut i, "s", 1, 0, false, tx, None);
        assert!(i.subs[0].catching_up, "the filter holds a picture: the client catches up");
        assert_eq!(drain(&rx), ["\x18", "before", REPLAY_MARK], "a CAN first, then the replay, then the mark");
        // what the program prints next reaches it without the tail of the picture it never saw the head of
        push(&mut i, "s", "AAAA\x1b\\after");
        assert_eq!(drain(&rx), ["after"]);
        assert!(!i.subs[0].catching_up);
        push(&mut i, "s", "\x1b_Ga=T;ZZ\x1b\\!");
        assert_eq!(drain(&rx), ["\x1b_Ga=T;ZZ\x1b\\!"], "whole again once the picture ended");
        // a client that attaches when nothing is held is not caught up and is sent no CAN
        let (tx, rx) = std::sync::mpsc::channel();
        subscribe(&mut i, "s", 2, 0, false, tx, None);
        assert!(!i.subs[1].catching_up);
        assert!(!drain(&rx).iter().any(|t| t == "\x18"));
        // an exited session is told, and keeps no subscriber
        i.observed = Observed::Exited;
        let (tx, rx) = std::sync::mpsc::channel();
        subscribe(&mut i, "s", 3, 0, false, tx, None);
        assert_eq!(i.subs.len(), 2);
        assert!(rx.try_iter().any(|e| matches!(e, Event::Exit { .. })));
    }

    #[test]
    fn a_client_that_attaches_before_the_filter_decides_a_picture_is_told_when_it_does() {
        let mut i = inner(RING_BYTES);
        push(&mut i, "s", "x\x1b]13");
        let (tx, rx) = std::sync::mpsc::channel();
        subscribe(&mut i, "s", 1, 0, false, tx, None);
        assert!(i.subs[0].catching_up, "the head is undecided: the client catches up");
        assert_eq!(drain(&rx), ["\x18", "x"], "the replay has no picture and no mark yet");
        // the next piece decides it: nothing is kept, so the client gets the mark alone, where the stream ends
        push(&mut i, "s", "37;File=inline=1:AAAA\x07");
        let events: Vec<Event> = rx.try_iter().collect();
        let [Event::Output { seq, end, text, .. }] = events.as_slice() else { panic!("one event: {events:?}") };
        assert_eq!((text.as_str(), *seq, *end), (REPLAY_MARK, 1, 1));
        assert_eq!(i.ring.next_seq(), 1);
        // a client that was not catching up is sent the live text whole and no mark of its own
        let (tx, rx) = std::sync::mpsc::channel();
        subscribe(&mut i, "s", 2, 0, false, tx, None);
        assert!(!i.subs[1].catching_up);
        let _ = drain(&rx);
        push(&mut i, "s", "\x1b]1337;File=inline=1:BBBB\x07z");
        assert_eq!(drain(&rx), ["\x1b]1337;File=inline=1:BBBB\x07z"]);
        // an undecided head that is no picture sends no mark
        let mut j = inner(RING_BYTES);
        push(&mut j, "s", "\x1b]13");
        let (tx, rx) = std::sync::mpsc::channel();
        subscribe(&mut j, "s", 1, 0, false, tx, None);
        let _ = drain(&rx);
        push(&mut j, "s", "370;x\x07");
        assert!(!drain(&rx).iter().any(|t| t == REPLAY_MARK));
    }

    #[test]
    fn a_client_that_resumes_after_it_saw_the_picture_is_not_told_it_was_not_kept() {
        let mut seam = Seam::new(RING_BYTES);
        seam.print(&format!("a{}", kitty(100)));
        let end = seam.ring.next_seq();
        assert!(!seam.replayed(end).1, "it resumes at the end of the stream, where the picture was the last output");
        assert!(seam.replayed(0).1, "a new page is told");
        // text on both sides of a picture: a client that resumes before it is told, one that resumes after it is not
        let mut seam = Seam::new(RING_BYTES);
        seam.print("a");
        seam.print("bb");
        seam.print(&kitty(100));
        seam.print("c");
        assert!(seam.replayed(1).1);
        assert!(!seam.replayed(seam.ring.next_seq()).1);
    }

    #[test]
    fn input_past_the_limit_is_refused_and_an_empty_queue_takes_any_one_write() {
        let input = Input::default();
        input.push(vec![b'x'; 2 * WAITING_MAX]).expect("any one write into an empty queue");
        let refused = input.push(vec![b'y']).unwrap_err();
        assert_eq!(refused.code, ErrorCode::InvalidArgs);
        assert!(refused.message.contains("không đọc dữ liệu nhập"), "{refused:?}");
        // exactly the limit waiting is not "more than" it
        let input = Input::default();
        input.push(vec![b'x'; WAITING_MAX]).unwrap();
        input.push(vec![b'y']).unwrap();
        assert!(input.push(vec![b'z']).is_err());
    }

    /// Hands each `write` it gets to the test; with no one listening, it fails.
    struct Heard(std::sync::mpsc::Sender<Vec<u8>>);

    impl Write for Heard {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.0.send(buf.to_vec()).map_err(|_| std::io::ErrorKind::BrokenPipe)?;
            Ok(buf.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    /// An input with its writing thread, and what tells that the thread is over.
    fn drained(to: std::sync::mpsc::Sender<Vec<u8>>) -> (Arc<Input>, std::sync::mpsc::Receiver<()>) {
        let input = Arc::new(Input::default());
        let (i, writer): (Arc<Input>, Mutex<Box<dyn Write + Send>>) = (input.clone(), Mutex::new(Box::new(Heard(to))));
        let (done, ended) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            i.drain(&writer);
            let _ = done.send(());
        });
        (input, ended)
    }

    const SOON: Duration = Duration::from_secs(5);

    #[test]
    fn each_write_reaches_the_program_alone_and_in_order_and_closing_ends_the_thread() {
        let (to, heard) = std::sync::mpsc::channel();
        let (input, ended) = drained(to);
        let sent: Vec<Vec<u8>> = (0..200).map(|i| format!("text {i}\r").into_bytes()).collect();
        sent.iter().for_each(|d| input.push(d.clone()).unwrap());
        assert_eq!((0..sent.len()).map(|_| heard.recv_timeout(SOON).unwrap()).collect::<Vec<_>>(), sent);
        // the thread is idle now
        input.close();
        ended.recv_timeout(SOON).expect("the writing thread ended");
        assert!(input.push(b"late".to_vec()).is_err());
    }

    /// A writer the test holds: it says what it got, and returns when told to.
    struct Held(std::sync::mpsc::Sender<Vec<u8>>, std::sync::mpsc::Receiver<()>);

    impl Write for Held {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            let _ = self.0.send(buf.to_vec());
            let _ = self.1.recv();
            Ok(buf.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn after_a_stop_is_asked_the_program_is_fed_nothing_more_and_after_a_failed_stop_it_is() {
        let input = Arc::new(Input::default());
        let (began, heard) = std::sync::mpsc::channel();
        let (release, held) = std::sync::mpsc::channel();
        let (i, writer): (Arc<Input>, Mutex<Box<dyn Write + Send>>) = (input.clone(), Mutex::new(Box::new(Held(began, held))));
        std::thread::spawn(move || i.drain(&writer));
        input.push(b"first".to_vec()).unwrap();
        assert_eq!(heard.recv_timeout(SOON).unwrap(), b"first");
        input.push(b"queued".to_vec()).unwrap();
        input.hold();
        let refused = input.push(b"new".to_vec()).expect_err("input was taken while stopping");
        assert_eq!((refused.code, refused.message.as_str()), (ErrorCode::InvalidArgs, "Terminal đang được dừng"));
        assert_eq!(input.waiting.lock().unwrap().bytes, "first".len(), "only the write under way counts");
        input.resume();
        input.push(b"after".to_vec()).unwrap();
        release.send(()).unwrap();
        assert_eq!(heard.recv_timeout(SOON).unwrap(), b"after", "what was queued before the stop reached the program");
        drop(release);
        input.close();
    }

    /// A real terminal that nothing reads and whose other side stays open: the write never returns by itself, on macOS either.
    #[cfg(unix)]
    #[test]
    fn a_write_stuck_on_a_terminal_that_nothing_reads_ends_when_what_waits_there_is_thrown_away() {
        let pair = native_pty_system().openpty(PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 }).unwrap();
        let tty = pair.master.tty_name().expect("the terminal has a path");
        let input = Arc::new(Input::default());
        let (i, writer) = (input.clone(), Mutex::new(pair.master.take_writer().unwrap()));
        std::thread::spawn(move || i.drain(&writer));
        input.push(("x".repeat(63) + "\n").repeat(4096).into_bytes()).unwrap();
        assert!(!input.ended_within(Duration::from_millis(200)));
        input.close();
        assert!(!input.ended_within(Duration::from_millis(200)), "the write returned by itself");
        // macOS frees about 1 KB a flush: a slow machine needs more than one round of 3 s
        assert!((0..5).any(|_| {
            input.unstick(&tty);
            input.ended_within(Duration::ZERO)
        }), "the writing thread is still there");
    }

    #[test]
    fn a_write_that_fails_ends_the_thread_and_refuses_what_comes_after() {
        let (to, heard) = std::sync::mpsc::channel();
        drop(heard);
        let (input, ended) = drained(to);
        input.push(b"a".to_vec()).unwrap();
        ended.recv_timeout(SOON).expect("the writing thread ended");
        assert_eq!(input.push(b"b".to_vec()).unwrap_err().code, ErrorCode::Internal);
    }

    #[test]
    fn every_refusal_of_input_is_in_the_apps_language_with_the_code_it_had() {
        let full = Input::default();
        full.push(vec![0; WAITING_MAX + 1]).unwrap();
        let held = Input::default();
        held.hold();
        let closed = Input::default();
        closed.close();
        let host = crate::host::Host::new(Arc::new(crate::host::NoObserver), 1 << 16);
        let spawn = Spawn { session: "gone".into(), cols: 80, rows: 24, argv: if cfg!(windows) { vec!["cmd".into(), "/c".into(), "exit".into()] } else { vec!["true".into()] }, cwd: None, env: Default::default(), env_remove: vec![], allow_env: None };
        host.spawn(&spawn).unwrap();
        let gone = host.get("gone").unwrap();
        assert!(gone.wait_exited(SOON), "the program did not end");
        type Refused<'a> = &'a dyn Fn() -> Result<(), ErrorBody>;
        let cases: [(Refused, ErrorCode, &str, &str); 5] = [
            (&|| closed.push(b"a".to_vec()), ErrorCode::Internal, "Terminal không nhận thêm dữ liệu nhập", "the terminal takes no more input"),
            (&|| held.push(b"a".to_vec()), ErrorCode::InvalidArgs, "Terminal đang được dừng", "the terminal is being stopped"),
            (&|| full.push(b"a".to_vec()), ErrorCode::InvalidArgs, "Chương trình không đọc dữ liệu nhập: đã có hơn 1 MiB đang chờ", "the program is not reading its input: more than 1 MiB already waits for it"),
            (&|| gone.write("a"), ErrorCode::InvalidArgs, "Phiên đã kết thúc", "the session has ended"),
            (&|| gone.resize(100, 30), ErrorCode::InvalidArgs, "Phiên đã kết thúc", "the session has ended"),
        ];
        for (refused, code, vi, en) in cases {
            for (lang, says) in [("vi", vi), ("en", en)] {
                let e = crate::lang::as_if(lang, refused).unwrap_err();
                assert_eq!((e.code, e.message.as_str()), (code, says), "{lang}");
            }
        }
    }

    // ---- the brake (IKE-419, docs/terminal-output-spec.md 10.5)

    #[cfg(unix)]
    use crate::host::{Host, NoObserver};
    use std::sync::atomic::Ordering::SeqCst;
    #[cfg(unix)]
    use std::time::Instant;

    #[test]
    fn only_a_counted_attach_far_behind_brakes_and_not_while_the_program_is_ending() {
        let (tx, _rx) = std::sync::mpsc::channel();
        let (mut i, behind) = (inner(64), Behind::default());
        subscribe(&mut i, "s", 1, 0, false, tx.clone(), None);
        assert!(!braked(&i), "no count, no brake");
        subscribe(&mut i, "s", 2, 0, false, tx, Some(behind.clone()));
        behind.store(BRAKE_AT, SeqCst);
        assert!(!braked(&i));
        behind.store(BRAKE_AT + 1, SeqCst);
        assert!(braked(&i));
        i.child_ended = true;
        assert!(!braked(&i), "the child ended and its exit is not recorded yet");
        i.observed = Observed::Exited;
        assert!(braked(&i), "what a child left running prints");
        i.subs.retain(|s| s.id != 2);
        assert!(!braked(&i));
    }

    #[test]
    fn the_replay_is_counted_with_256_bytes_beside_the_text_of_each_event() {
        let mut i = inner(RING_BYTES);
        push(&mut i, "s", &"x".repeat(3 * OUTPUT_CHUNK));
        let ((tx, rx), behind) = (std::sync::mpsc::channel(), Behind::default());
        subscribe(&mut i, "s", 1, 0, false, tx, Some(behind.clone()));
        push(&mut i, "s", "live");
        let got: Vec<Event> = rx.try_iter().collect();
        let want: usize = texts(&got).iter().map(|t| t.len() + 256).sum();
        assert!(want > 3 * OUTPUT_CHUNK + 4 * 256, "{want}");
        assert_eq!(behind.load(SeqCst), want);
        assert_eq!(behind.fetch_sub(got.iter().map(cost).sum(), SeqCst), want);
        assert_eq!(behind.load(SeqCst), 0);
    }

    #[cfg(unix)]
    fn shell(host: &Host, session: &str, script: &str) {
        let argv = ["sh", "-c", script].map(String::from).to_vec();
        host.spawn(&Spawn { session: session.into(), cols: 80, rows: 24, argv, cwd: None, env: Default::default(), env_remove: vec![], allow_env: None }).unwrap();
    }

    #[cfg(unix)]
    fn within(secs: u64, what: &str, mut f: impl FnMut() -> bool) {
        let end = Instant::now() + Duration::from_secs(secs);
        while !f() {
            assert!(Instant::now() < end, "gave up waiting for {what}");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// AC24a and b. Nobody empties the receiver, so the brake is on for certain.
    #[cfg(unix)]
    #[test]
    fn a_flood_nobody_takes_is_read_to_the_limit_and_stops_until_that_attach_is_gone() {
        let host = Host::new(Arc::new(NoObserver), RING_BYTES);
        shell(&host, "flood", r#"sleep 0.3; exec yes "$(printf '\033[31my\033[32my\033[0m')""#);
        let read = || host.list()[0].next_seq;
        let attach = || {
            let ((tx, rx), behind) = (std::sync::mpsc::channel(), Behind::default());
            host.attach_behind("flood", 1, 0, false, tx, Some(behind.clone())).unwrap();
            within(60, "the limit", || behind.load(SeqCst) > BRAKE_AT);
            (rx, behind)
        };
        let stopped = |behind: &Behind| {
            std::thread::sleep(Duration::from_millis(100));
            let at = read();
            std::thread::sleep(Duration::from_millis(500));
            assert_eq!(read(), at, "nothing more is read");
            // one read, at most three bytes of text for a byte
            assert!(behind.load(SeqCst) <= BRAKE_AT + 3 * 8192 + 2 * EVENT_COST, "{}", behind.load(SeqCst));
            at
        };
        let (_first, behind) = attach();
        let at = stopped(&behind);
        let asked = Instant::now();
        host.detach("flood", 1).unwrap();
        assert!(asked.elapsed() < Duration::from_secs(1));
        within(30, "the program to print on after the detach", || read() > at + (1 << 20));
        let (_second, behind) = attach();
        let at = stopped(&behind);
        // a new attach in the same place starts its own count
        let ((tx, _third), fresh) = (std::sync::mpsc::channel(), Behind::default());
        host.attach_behind("flood", 1, at, false, tx, Some(fresh.clone())).unwrap();
        within(30, "the program to print on after a new attach", || read() > at);
        within(60, "the new count to reach the limit", || fresh.load(SeqCst) > BRAKE_AT);
        let asked = Instant::now();
        host.kill("flood").unwrap();
        assert!(asked.elapsed() < Duration::from_secs(1));
        host.detach("flood", 1).unwrap();
        assert!(host.stop_all(Duration::from_secs(10)));
    }

    /// AC18: what a program left in the terminal as it ended, or was killed, comes before its exit though the brake was on.
    #[cfg(unix)]
    #[test]
    fn the_exit_comes_after_all_output_though_the_brake_was_on() {
        for (killed, then) in [(false, ""), (true, "; sleep 60")] {
            let host = Host::new(Arc::new(NoObserver), RING_BYTES);
            shell(&host, "s", &format!("sleep 0.5; echo ONE; sleep 0.5; echo LAST{then}"));
            let ((tx, rx), behind) = (std::sync::mpsc::channel(), Behind::default());
            host.attach_behind("s", 1, 0, false, tx, Some(behind.clone())).unwrap();
            // far behind: the reader takes what it waits for, ONE, and no more
            behind.store(2 * BRAKE_AT, SeqCst);
            if killed {
                std::thread::sleep(Duration::from_millis(1500));
                host.kill("s").unwrap();
            }
            // a slow thread: under the limit only well after the exit would have been recorded
            let relief = std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(5));
                behind.store(0, SeqCst);
            });
            let mut text = String::new();
            loop {
                match rx.recv_timeout(Duration::from_secs(20)).expect("an exit") {
                    Event::Output { text: t, .. } => text.push_str(&t),
                    Event::Exit { .. } => break,
                    _ => {}
                }
            }
            assert!(text.contains("LAST"), "killed {killed}: {text:?}");
            // macOS holds a program at its end until its terminal is read, so the order above cannot show a missing mark there
            assert!(host.sessions.lock().unwrap()["s"].inner.lock().unwrap().child_ended);
            relief.join().unwrap();
            std::thread::sleep(Duration::from_millis(500));
            assert!(!rx.try_iter().any(|e| matches!(e, Event::Output { .. })), "killed {killed}");
        }
    }
}
