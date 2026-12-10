use super::replay::{count_cursor_queries, strip_queries};
use super::ring::Ring;
use super::time::now_iso;
use super::Observer;
use crate::host_proto::*;
use portable_pty::{native_pty_system, Child, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde_json::json;
use std::io::{Read, Write};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

struct Sub {
    id: u64,
    tx: Sender<Event>,
    /// Its terminal answers the questions programs ask (see `Attach::answers_queries`).
    answers: bool,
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
    subs: Vec<Sub>,
    master: Option<Box<dyn MasterPty + Send>>,
    reader_done: bool,
    killing: bool,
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
    writer: Mutex<Box<dyn Write + Send>>,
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
        let child = pair.slave.spawn_command(cmd).map_err(fail)?;
        drop(pair.slave);
        let reader = pair.master.try_clone_reader().map_err(fail)?;
        let writer = pair.master.take_writer().map_err(fail)?;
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
                subs: Vec::new(),
                master: Some(pair.master),
                reader_done: false,
                killing: false,
            }),
            cv: Condvar::new(),
            writer: Mutex::new(writer),
            killer: Mutex::new(child.clone_killer()),
            observer,
        });
        session.observer.lifecycle(&session.id, "session.spawned", json!({ "argv0": session.argv0, "pid": pid, "cols": a.cols, "rows": a.rows, "cwd": a.cwd }));
        session.observer.lifecycle(&session.id, "session.running", json!({ "pid": pid }));
        let s = session.clone();
        std::thread::spawn(move || s.read_loop(reader));
        let s = session.clone();
        std::thread::spawn(move || s.watch(child));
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
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let queries = count_cursor_queries(&mut carry, &buf[..n]);
                    pending.extend_from_slice(&buf[..n]);
                    let text = crate::pty::take_utf8(&mut pending);
                    let attached = if text.is_empty() { self.inner.lock().unwrap().subs.iter().any(|s| s.answers) } else { self.push_output(&text) };
                    // ConPTY asks where the cursor is and sends nothing more until it is told. With a window attached its terminal
                    // answers; with none, the host does, or the session would stall on its first line.
                    if queries > 0 && !attached {
                        let mut w = self.writer.lock().unwrap();
                        for _ in 0..queries {
                            let _ = w.write_all(b"\x1b[1;1R");
                        }
                        let _ = w.flush();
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

    /// Keeps `text` in the ring and sends it to every attached client. True when an attached client's terminal answers queries.
    fn push_output(&self, text: &str) -> bool {
        let mut i = self.inner.lock().unwrap();
        let seq = i.ring.next_seq();
        i.ring.append(text);
        if i.subs.is_empty() {
            return false;
        }
        for event in split_output(&self.id, seq, text, OUTPUT_CHUNK) {
            i.subs.retain(|s| s.tx.send(event.clone()).is_ok());
        }
        i.subs.iter().any(|s| s.answers)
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
        let i = self.inner.lock().unwrap();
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
        let (code, signal, requested) = (i.exit_code, i.exit_signal.clone(), i.desired == Desired::Stopped);
        self.broadcast(&mut i, Event::Exit { session: self.id.clone(), code, signal: signal.clone() });
        let desired = i.desired;
        self.broadcast(&mut i, Event::State { session: self.id.clone(), desired, observed: Observed::Exited });
        self.cv.notify_all();
        drop(i);
        self.observer.lifecycle(&self.id, "session.exited", json!({ "exitCode": code, "signal": signal, "requested": requested }));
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
            return Err(ErrorBody { code: ErrorCode::InvalidArgs, message: "the session has ended".into(), host_proto: None });
        }
        let mut w = self.writer.lock().unwrap();
        w.write_all(data.as_bytes()).and_then(|_| w.flush()).map_err(|e| ErrorBody { code: ErrorCode::Internal, message: e.to_string(), host_proto: None })
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), ErrorBody> {
        let mut i = self.inner.lock().unwrap();
        let Some(master) = i.master.as_ref() else {
            return Err(ErrorBody { code: ErrorCode::InvalidArgs, message: "the session has ended".into(), host_proto: None });
        };
        master.resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }).map_err(|e| ErrorBody { code: ErrorCode::Internal, message: e.to_string(), host_proto: None })?;
        i.cols = cols;
        i.rows = rows;
        Ok(())
    }

    /// Replays what the client missed (from `since`), then sends it everything new. The questions in old output are taken out of the
    /// replay: its terminal would answer them again and type the answers into the program.
    /// ponytail: a query cut exactly at a 128 KiB replay boundary is not recognised and stays.
    pub fn attach(&self, sub: u64, since: u64, answers: bool, tx: Sender<Event>) -> AttachOk {
        let mut i = self.inner.lock().unwrap();
        i.subs.retain(|s| s.id != sub);
        let replay = i.ring.read_from(since);
        for event in split_output(&self.id, replay.from_seq, &replay.text, OUTPUT_CHUNK) {
            if let Event::Output { session, seq, end, text } = event {
                let text = strip_queries(&text);
                if !text.is_empty() {
                    let _ = tx.send(Event::Output { session, seq, end, text });
                }
            }
        }
        if i.observed == Observed::Exited {
            let _ = tx.send(Event::Exit { session: self.id.clone(), code: i.exit_code, signal: i.exit_signal.clone() });
            let _ = tx.send(Event::State { session: self.id.clone(), desired: i.desired, observed: Observed::Exited });
        } else {
            i.subs.push(Sub { id: sub, tx, answers });
        }
        AttachOk { from_seq: replay.from_seq, truncated: replay.truncated, next_seq: replay.next_seq }
    }

    pub fn detach(&self, sub: u64) {
        self.inner.lock().unwrap().subs.retain(|s| s.id != sub);
    }
}

#[cfg(test)]
mod tests {
    use super::cut_argument;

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
}
