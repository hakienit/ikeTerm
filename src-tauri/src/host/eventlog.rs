//! The host's event log: append-only JSON lines, one file per local day (`events/YYYY-MM-DD.jsonl`).
//! Docs/p0-host-spec.md section 8 and Linear IKE-90.
//!
//! A line is `{ "v": 1, "id", "seq", "ts" (UTC), "host", "hostUid", "session", "type", "data" }`, and `corr` and `cause` when given. `id`
//! is a UUID of the line, `hostUid` the host's stable id (`lifecycle.rs`), `host` the pid of the host process, a number. A line written
//! before `id` and `hostUid` existed has neither and is read as it is. `seq` runs on across files and restarts. What the
//! log holds is the life of hosts and sessions and the status of agents; never the contents of a terminal, an environment
//! variable, a token or a full command line.
use super::{owner_only, Observer};
use crate::host_proto::auth::{is_uuid, new_uuid};
use chrono::{DateTime, Local, NaiveDate, Utc};
use serde_json::{json, Value};
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub struct Limits {
    pub retention_days: i64,
    pub max_bytes: u64,
}

impl Default for Limits {
    fn default() -> Self {
        Limits { retention_days: 30, max_bytes: 200 * 1024 * 1024 }
    }
}

type Clock = Box<dyn Fn() -> DateTime<Local> + Send + Sync>;

struct State {
    day: Option<NaiveDate>,
    file: Option<File>,
    next_seq: u64,
    dirty: bool,
    pruned_on: Option<NaiveDate>,
}

pub struct EventLog {
    dir: PathBuf,
    host: u32,
    /// The host's stable id, written into every line.
    host_uid: String,
    limits: Limits,
    clock: Clock,
    state: Mutex<State>,
    stop: AtomicBool,
    /// Lines that could not be written (a full disk). The host keeps running; this says how many events were lost.
    lost: AtomicU64,
    /// Tests: the kind of event whose write fails (V1-8, AC14: the log that cannot write the move's line).
    #[cfg(test)]
    fail_kind: Mutex<Option<String>>,
}

/// `(day, path)` of every log file in `dir`, oldest first. Other names are left alone.
fn files(dir: &Path) -> Vec<(NaiveDate, PathBuf)> {
    let mut all: Vec<(NaiveDate, PathBuf)> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let day = NaiveDate::parse_from_str(name.strip_suffix(".jsonl")?, "%Y-%m-%d").ok()?;
            Some((day, e.path()))
        })
        .collect();
    all.sort();
    all
}

/// A `corr` is kept when it is 1 to 64 characters of letters, digits and `-_.:`.
fn is_corr(s: &str) -> bool {
    (1..=64).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'.' | b':'))
}

/// The top-level keys of a line that `events.page` `search` does not look into: ids, which are random and mean nothing to a reader.
pub const UNSEARCHED: [&str; 4] = ["id", "hostUid", "corr", "cause"];

fn parse(line: &str) -> Option<Value> {
    let v: Value = serde_json::from_str(line).ok()?;
    v.get("seq")?.as_u64()?;
    Some(v)
}

/// The highest `seq` on the last whole line of the newest file that has one.
fn last_seq(dir: &Path) -> u64 {
    for (_, path) in files(dir).into_iter().rev() {
        let Ok(mut f) = File::open(&path) else { continue };
        let len = f.metadata().map(|m| m.len()).unwrap_or(0);
        let from = len.saturating_sub(256 * 1024);
        let mut tail = Vec::new();
        if f.seek(SeekFrom::Start(from)).is_err() || f.read_to_end(&mut tail).is_err() {
            continue;
        }
        let text = String::from_utf8_lossy(&tail);
        if let Some(seq) = text.lines().rev().find_map(|l| parse(l).and_then(|v| v["seq"].as_u64())) {
            return seq;
        }
    }
    0
}

impl EventLog {
    /// Opens the log in `dir` for host process `host`, and starts the thread that syncs it to disk every second and prunes it daily.
    /// The host id is a new one: this is for what is not a host (tests); a host opens through `open_for` with the id of its folder.
    pub fn open(dir: &Path, host: u32) -> std::io::Result<Arc<EventLog>> {
        Self::open_for(dir, host, &new_uuid().map_err(std::io::Error::other)?)
    }

    /// `open` for a host whose stable id is `host_uid`.
    pub fn open_for(dir: &Path, host: u32, host_uid: &str) -> std::io::Result<Arc<EventLog>> {
        let log = Self::open_with_uid(dir, host, host_uid, Limits::default(), Box::new(Local::now))?;
        // weak, so a log dropped without `close` does not stay, with its thread and its file, until the process ends
        let held = Arc::downgrade(&log);
        std::thread::spawn(move || {
            let mut since_sync = 0;
            loop {
                std::thread::sleep(Duration::from_millis(100));
                let Some(l) = held.upgrade().filter(|l| !l.stop.load(Ordering::Relaxed)) else { break };
                since_sync += 1;
                if since_sync >= 10 {
                    since_sync = 0;
                    l.sync();
                    l.prune_once_a_day();
                }
            }
        });
        Ok(log)
    }

    /// The same without the thread, with the limits and the clock given. Tests use it.
    pub fn open_with(dir: &Path, host: u32, limits: Limits, clock: Clock) -> std::io::Result<Arc<EventLog>> {
        Self::open_with_uid(dir, host, &new_uuid().map_err(std::io::Error::other)?, limits, clock)
    }

    /// `open_with` for a host whose stable id is `host_uid`.
    pub fn open_with_uid(dir: &Path, host: u32, host_uid: &str, limits: Limits, clock: Clock) -> std::io::Result<Arc<EventLog>> {
        std::fs::create_dir_all(dir)?;
        owner_only::dir(dir);
        // only today's file is opened again, so the files of earlier days are seen to here
        for (_, path) in files(dir) {
            let _ = owner_only::open(OpenOptions::new().read(true), &path);
        }
        let log = Arc::new(EventLog {
            dir: dir.to_path_buf(),
            host,
            host_uid: host_uid.to_string(),
            limits,
            clock,
            state: Mutex::new(State { day: None, file: None, next_seq: last_seq(dir) + 1, dirty: false, pruned_on: None }),
            stop: AtomicBool::new(false),
            lost: AtomicU64::new(0),
            #[cfg(test)]
            fail_kind: Mutex::new(None),
        });
        log.prune_once_a_day();
        Ok(log)
    }

    /// The host's stable id.
    pub fn host_uid(&self) -> &str {
        &self.host_uid
    }

    pub fn lost(&self) -> u64 {
        self.lost.load(Ordering::Relaxed)
    }

    /// Opens the file of `day`; a last line cut by a crash gets its newline first, so the next event does not join it.
    fn open_day(&self, day: NaiveDate) -> std::io::Result<File> {
        let path = self.dir.join(format!("{}.jsonl", day.format("%Y-%m-%d")));
        let mut f = owner_only::open(OpenOptions::new().create(true).read(true).append(true), &path)?;
        let len = f.metadata()?.len();
        if len > 0 {
            f.seek(SeekFrom::Start(len - 1))?;
            let mut last = [0u8; 1];
            f.read_exact(&mut last)?;
            if last[0] != b'\n' {
                f.write_all(b"\n")?;
            }
        }
        Ok(f)
    }

    /// Adds one event and returns its `seq`.
    pub fn append(&self, session: Option<&str>, kind: &str, data: Value) -> std::io::Result<u64> {
        self.append_linked(session, kind, data, None, None)
    }

    /// `append` with the optional `corr` (an opaque correlation string) and `cause` (the `id` of the event that led to this one). They are
    /// defined here and filled by nothing in V0 (D-V02-4). A `corr` that is empty, over 64 characters or holds a character outside
    /// letters, digits and `-_.:`, and a `cause` that is not a UUID, are dropped: the key is then absent, as it is when none is given.
    pub fn append_linked(&self, session: Option<&str>, kind: &str, data: Value, corr: Option<&str>, cause: Option<&str>) -> std::io::Result<u64> {
        self.write(session, kind, data, corr, cause).map(|(seq, _)| seq)
    }

    /// `append_linked` that gives back the `id` of the line it wrote, for the one that names it as its `cause` (V1-8: the move that caused a
    /// start). The same write; `Err` when the line was not written.
    pub fn append_id(&self, session: Option<&str>, kind: &str, data: Value, corr: Option<&str>, cause: Option<&str>) -> std::io::Result<String> {
        self.write(session, kind, data, corr, cause).map(|(_, id)| id)
    }

    /// Tests: from now on a line of `kind` is not written (`None`: every kind is).
    #[cfg(test)]
    pub fn fail_kind_for_tests(&self, kind: Option<&str>) {
        *self.fail_kind.lock().unwrap_or_else(|e| e.into_inner()) = kind.map(String::from);
    }

    fn write(&self, session: Option<&str>, kind: &str, data: Value, corr: Option<&str>, cause: Option<&str>) -> std::io::Result<(u64, String)> {
        #[cfg(test)]
        if self.fail_kind.lock().unwrap_or_else(|e| e.into_inner()).as_deref() == Some(kind) {
            return Err(std::io::Error::other("the log is made to fail for this kind"));
        }
        let id = new_uuid().map_err(std::io::Error::other)?;
        let now = (self.clock)();
        let day = now.date_naive();
        let mut st = self.state.lock().unwrap();
        if st.day != Some(day) || st.file.is_none() {
            st.file = Some(self.open_day(day)?);
            st.day = Some(day);
        }
        let seq = st.next_seq;
        let mut line = json!({ "v": 1, "id": id, "seq": seq, "ts": now.with_timezone(&Utc).format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string(), "host": self.host, "hostUid": self.host_uid, "session": session, "type": kind, "data": data });
        if let Some(c) = corr.filter(|c| is_corr(c)) {
            line["corr"] = Value::String(c.to_string());
        }
        if let Some(c) = cause.filter(|c| is_uuid(c)) {
            line["cause"] = Value::String(c.to_string());
        }
        let mut bytes = serde_json::to_vec(&line)?;
        bytes.push(b'\n');
        // One write per line, so a crash leaves at most one cut line, at the end.
        st.file.as_mut().unwrap().write_all(&bytes)?;
        st.next_seq += 1;
        st.dirty = true;
        Ok((seq, id))
    }

    /// Forces what was written to the disk. Called every second and when the host stops.
    pub fn sync(&self) {
        let mut st = self.state.lock().unwrap();
        if st.dirty {
            if let Some(f) = st.file.as_ref() {
                let _ = f.sync_data();
            }
            st.dirty = false;
        }
    }

    pub fn is_dirty(&self) -> bool {
        self.state.lock().unwrap().dirty
    }

    /// Syncs and ends the sync thread.
    pub fn close(&self) {
        self.sync();
        self.stop.store(true, Ordering::Relaxed);
    }

    /// Events with `seq` above `since`, oldest first, at most `limit`. Lines that are not events are skipped.
    pub fn tail(&self, since: u64, limit: u32) -> Vec<Value> {
        let mut found: Vec<Value> = Vec::new();
        // Newest file first, and stop at the first file that reaches back to `since`: older ones hold nothing newer.
        for (_, path) in files(&self.dir).into_iter().rev() {
            let Ok(text) = std::fs::read_to_string(&path) else { continue };
            let events: Vec<Value> = text.lines().filter_map(parse).collect();
            let reaches_back = events.iter().any(|v| v["seq"].as_u64().is_some_and(|s| s <= since));
            found.extend(events.into_iter().filter(|v| v["seq"].as_u64().is_some_and(|s| s > since)));
            if reaches_back {
                break;
            }
        }
        found.sort_by_key(|v| v["seq"].as_u64());
        found.truncate(limit as usize);
        found
    }

    /// A page of the timeline (IKE-197), oldest first: with `after`, the oldest `limit` events above it; without, the newest `limit`
    /// below `before` (no `before`: the newest of all). Only events `keep` takes are counted. Each event gets the local `day` of its
    /// file, and each day read is given with the cost of the runs that ended in it, counted from the whole day whatever `keep` says.
    /// The last number is the head: the `seq` of the newest event of the log when the page was read, kept or not, so the next
    /// `after` starts there and reads only what is new.
    /// ponytail: a page that `keep` rarely fills reads every file (30 days, 200 MB at most); add an index if that is ever slow.
    pub fn page(&self, after: Option<u64>, before: Option<u64>, limit: u32, keep: impl Fn(&Value) -> bool) -> (Vec<Value>, Vec<(String, f64, u32)>, u64) {
        let head = self.state.lock().unwrap().next_seq - 1;
        let (limit, before) = (limit as usize, before.unwrap_or(u64::MAX).min(head + 1));
        let (mut found, mut days) = (Vec::new(), Vec::new());
        for (day, path) in files(&self.dir).into_iter().rev() {
            let Ok(text) = std::fs::read_to_string(&path) else { continue };
            let day = day.format("%Y-%m-%d").to_string();
            let events: Vec<Value> = text.lines().filter_map(parse).collect();
            // a run's cost is on the event of its end, once: the events before it carry the cost so far
            let ended = events.iter().filter(|v| v["type"] == "execution.exited");
            let (cost, runs) = ended.filter_map(|v| v["data"]["execution"]["costUsd"].as_f64()).fold((0.0, 0), |(c, n), x| (c + x, n + 1));
            days.push((day.clone(), cost, runs));
            let seq = |v: &Value| v["seq"].as_u64().unwrap_or(0);
            let reaches_back = after.is_some_and(|a| events.iter().any(|v| seq(v) <= a));
            for mut v in events.into_iter().filter(|v| after.map_or(seq(v) < before, |a| seq(v) > a && seq(v) <= head)).filter(|v| keep(v)) {
                v["day"] = Value::String(day.clone());
                found.push(v);
            }
            if reaches_back || (after.is_none() && found.len() >= limit) {
                break;
            }
        }
        found.sort_by_key(|v| v["seq"].as_u64());
        if after.is_some() {
            found.truncate(limit);
        } else {
            found.drain(..found.len().saturating_sub(limit));
        }
        (found, days, head)
    }

    /// The lines whose `corr` is exactly `corr` (IKE-308), newest first, with `seq` below `before`, at most `limit + 1` of them: the one past
    /// `limit` tells the caller that more remain. The files are read newest first and so are their lines; a raw line that does not hold the quoted
    /// id is skipped before it is parsed, so the cost is a substring search for most of the log. Day totals are not made, and no lock of the log is
    /// held while files are read. A `corr` that the log would not have written finds nothing. `since` is the time (ISO, UTC) the thing named by
    /// `corr` was made: no line older than it can carry its id, so a file of a day more than one day before it (the local day may differ from the
    /// UTC one) is not opened. A `since` that is not a date reads every file.
    pub fn page_of(&self, corr: &str, before: Option<u64>, limit: u32, since: Option<&str>) -> Vec<Value> {
        if !is_corr(corr) {
            return vec![];
        }
        let floor = since.and_then(|s| s.get(..10)).and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok()).and_then(|d| d.pred_opt());
        let (before, want, needle) = (before.unwrap_or(u64::MAX), limit as usize + 1, format!("\"{corr}\""));
        let mut found = Vec::new();
        for (day, path) in files(&self.dir).into_iter().rev() {
            if floor.is_some_and(|f| day < f) {
                break;
            }
            let Ok(text) = std::fs::read_to_string(&path) else { continue };
            for line in text.lines().rev().filter(|l| l.contains(&needle)) {
                let Some(v) = parse(line) else { continue };
                if v["corr"].as_str() != Some(corr) || v["seq"].as_u64().is_none_or(|s| s >= before) {
                    continue;
                }
                found.push(v);
                if found.len() >= want {
                    return found;
                }
            }
        }
        found
    }

    /// Closes the books on sessions an earlier host left open: one that was spawned and never exited or reconciled died with its host.
    /// Writes `state.reconciled` for each and returns their ids. Only the last 20 000 events are read. ponytail: a session older than
    /// that is missed; add a persistent open-sessions list if a host ever lives that long under heavy `agent.status` traffic.
    pub fn reconcile(&self) -> Vec<String> {
        let next = self.state.lock().unwrap().next_seq;
        let mut open: Vec<String> = Vec::new();
        for ev in self.tail(next.saturating_sub(20_000), u32::MAX) {
            let Some(id) = ev["session"].as_str() else { continue };
            match ev["type"].as_str() {
                Some("session.spawned") if !open.iter().any(|s| s == id) => open.push(id.to_string()),
                Some("session.exited" | "state.reconciled") => open.retain(|s| s != id),
                _ => {}
            }
        }
        for id in &open {
            let _ = self.append(Some(id), "state.reconciled", json!({ "was": "running", "observed": "exited", "reason": "host_restarted" }));
        }
        open
    }

    /// Deletes files older than the retention, then the oldest files while the folder is over its size cap. The file of today stays.
    /// Returns how many files went.
    pub fn prune(&self) -> usize {
        let today = (self.clock)().date_naive();
        let mut gone = 0;
        let mut all = files(&self.dir);
        all.retain(|(day, path)| {
            let old = (today - *day).num_days() > self.limits.retention_days;
            if old && std::fs::remove_file(path).is_ok() {
                gone += 1;
                return false;
            }
            true
        });
        let size = |p: &Path| std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
        let mut total: u64 = all.iter().map(|(_, p)| size(p)).sum();
        for (day, path) in &all {
            if total <= self.limits.max_bytes || *day >= today {
                break;
            }
            let n = size(path);
            if std::fs::remove_file(path).is_ok() {
                total -= n;
                gone += 1;
            }
        }
        gone
    }

    fn prune_once_a_day(&self) {
        let today = (self.clock)().date_naive();
        let mut st = self.state.lock().unwrap();
        if st.pruned_on == Some(today) {
            return;
        }
        st.pruned_on = Some(today);
        drop(st);
        self.prune();
    }
}

/// The session lifecycle goes to the log as it happens.
impl Observer for EventLog {
    fn lifecycle(&self, session: &str, kind: &str, data: Value) {
        if self.append(Some(session), kind, data).is_err() && self.lost.fetch_add(1, Ordering::Relaxed) == 0 {
            eprintln!("host: the event log cannot be written; events are being dropped");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("iketerm-eventlog-id-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    /// V1-8 (12.6): the id `append_id` gives is the `id` of the line written; the same write as `append_linked`, with `corr` and `cause` as given.
    #[test]
    fn append_id_gives_the_id_of_the_line_it_wrote() {
        let d = dir("id");
        let log = EventLog::open_with(&d, 1, Limits::default(), Box::new(Local::now)).unwrap();
        let first = log.append_id(None, "a.first", json!({}), Some("wi-1"), None).unwrap();
        assert!(is_uuid(&first));
        let second = log.append_id(None, "a.second", json!({}), Some("wi-1"), Some(&first)).unwrap();
        let seq = log.append_linked(None, "a.third", json!({}), None, None).unwrap();
        assert_eq!(seq, 3, "one `seq` line, whichever call wrote it");
        let all = log.tail(0, 10);
        assert_eq!((all[0]["id"].as_str(), all[0]["corr"].as_str(), all[0].get("cause")), (Some(first.as_str()), Some("wi-1"), None));
        assert_eq!((all[1]["id"].as_str(), all[1]["cause"].as_str()), (Some(second.as_str()), Some(first.as_str())));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The seam of the tests fails one kind and nothing else, and an `append_id` that failed gives no id.
    #[test]
    fn the_seam_fails_one_kind_only_and_a_failed_write_gives_no_id() {
        let d = dir("seam");
        let log = EventLog::open_with(&d, 1, Limits::default(), Box::new(Local::now)).unwrap();
        log.fail_kind_for_tests(Some("a.bad"));
        assert!(log.append_id(None, "a.bad", json!({}), None, None).is_err());
        assert!(log.append_linked(None, "a.bad", json!({}), None, None).is_err());
        assert!(log.append_id(None, "a.good", json!({}), None, None).is_ok());
        assert_eq!(log.tail(0, 10).len(), 1, "the failed kind wrote nothing, and used no `seq`");
        log.fail_kind_for_tests(None);
        assert!(log.append_id(None, "a.bad", json!({}), None, None).is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_log_that_nobody_holds_is_gone_though_it_was_never_closed() {
        let d = dir("dropped");
        let log = EventLog::open(&d, 1).unwrap();
        log.append(None, "a.first", json!({})).unwrap();
        let held = Arc::downgrade(&log);
        drop(log);
        let end = std::time::Instant::now() + Duration::from_secs(5);
        while held.upgrade().is_some() {
            assert!(std::time::Instant::now() < end, "the sync thread still holds the log");
            std::thread::sleep(Duration::from_millis(20));
        }
        let _ = std::fs::remove_dir_all(&d);
    }
}
