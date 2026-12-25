//! The exact values a run's record is filtered with (V3-6, IKE-386; 4F.9 D4): one reading of them for the host, made on a thread of its own
//! when a writer has a message to filter, never on the start path. A writer has a [`Run`] and asks it for the filter of each message.
//! Nothing here that holds a value has a `Debug`, a `Clone` or a `Serialize`, and no value reaches a log or an error.
#![cfg_attr(not(test), deny(clippy::string_slice, clippy::indexing_slicing, clippy::unwrap_used, clippy::expect_used, clippy::arithmetic_side_effects))]

use crate::host::redact::Filter;
use crate::host_proto::msg::HostMonitor;
use crate::keychain::{retry_epoch, KErr};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime};

/// How long a reading serves.
const LIFE: Duration = Duration::from_secs(300);
/// At most one reading is started in this time, whatever the marker does.
const SPACING: Duration = Duration::from_secs(30);
/// How long a failure answers for the records.
const KEEP_FAILURE: Duration = Duration::from_secs(60);
/// The longest a writer waits for a reading.
const BOUND: Duration = Duration::from_secs(15);
/// With this many reading threads past `BOUND` and not back, no other is started.
const HUNG_MAX: u32 = 3;

/// The values of one reading. It has no `Debug`, `Clone` or `Serialize`: those of a set would print or copy them.
pub struct Values(BTreeSet<String>);

impl FromIterator<String> for Values {
    fn from_iter<I: IntoIterator<Item = String>>(values: I) -> Values {
        Values(values.into_iter().collect())
    }
}

/// What tells one set of values from another without keeping a second copy of them.
fn digest(values: &BTreeSet<&str>) -> [u8; 32] {
    let mut h = Sha256::new();
    for v in values {
        h.update((v.len() as u64).to_le_bytes());
        h.update(v.as_bytes());
    }
    h.finalize().into()
}

/// Something could not be read, so there is no record (`secrets_unread`). It says nothing of what.
#[derive(Debug, PartialEq)]
pub struct Unread;

/// What `keychain::read` answers for a name.
pub(crate) type KeyRead<'a> = dyn Fn(&str) -> Result<Option<String>, KErr> + 'a;

/// The name a monitor's webhook secret is kept under.
pub(crate) fn webhook_name(id: &str) -> String {
    format!("webhook:{id}")
}

/// One reading of the host data folder `dir`: every value of `secrets.json`, the items of the fixed names, of the two sites of
/// `config.json`, of the stored monitors and of `token_names`, and the audit key as `audit` gives it (`Keeper::peek`).
pub fn gather(dir: &Path, monitors: &[HostMonitor], token_names: &[String], audit: &dyn Fn() -> Result<Option<String>, KErr>) -> Result<Values, Unread> {
    let read = |name: &str| crate::keychain::read(dir, name);
    let key: Option<&KeyRead> = if crate::keychain::has_store(dir) { Some(&read) } else { None };
    gather_with(dir, monitors, token_names, key, audit)
}

/// `gather` with the key store given: none where there is no store to ask by name. The first thing that cannot be read ends it.
pub(crate) fn gather_with(
    dir: &Path,
    monitors: &[HostMonitor],
    token_names: &[String],
    key: Option<&KeyRead>,
    audit: &dyn Fn() -> Result<Option<String>, KErr>,
) -> Result<Values, Unread> {
    let mut values: BTreeSet<String> = crate::keychain::file_values(dir).map_err(|_| Unread)?.into_iter().collect();
    let mut names: BTreeSet<String> = ["linear:api", "discord:bot"].into_iter().map(String::from).collect();
    names.extend(site_names(dir)?);
    names.extend(monitors.iter().flat_map(|m| m.requests.iter().filter_map(|r| r.secret.clone())));
    names.extend(monitors.iter().filter(|m| m.webhook.is_some()).map(|m| webhook_name(&m.id)));
    names.extend(token_names.iter().cloned());
    if let Some(read) = key {
        for name in &names {
            values.extend(read(name).map_err(|_| Unread)?);
        }
    }
    values.extend(audit().map_err(|_| Unread)?);
    values.retain(|v| !v.is_empty());
    Ok(Values(values))
}

/// The token names of the two sites of `config.json`, each as written there and as Settings cleans a site. No file: none. A link is read
/// through, as the app reads it; one that leads nowhere, to no plain file or to a file that does not parse: unread.
fn site_names(dir: &Path) -> Result<Vec<String>, Unread> {
    let mut path = dir.join("config.json");
    let linked = std::fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink());
    if linked {
        path = std::fs::canonicalize(&path).map_err(|_| Unread)?;
    }
    let Some(text) = settings(&path, linked)? else { return Ok(Vec::new()) };
    let config: serde_json::Value = serde_json::from_slice(&text).map_err(|_| Unread)?;
    let mut names = Vec::new();
    for tool in ["jira", "sentry"] {
        let Some(host) = config.get(tool).and_then(|t| t.get("host")).and_then(|h| h.as_str()) else { continue };
        let clean = host.trim();
        let clean = clean.strip_prefix("https://").or_else(|| clean.strip_prefix("http://")).unwrap_or(clean).trim_end_matches('/');
        names.extend([host, clean].iter().filter(|h| !h.is_empty()).map(|h| format!("{tool}:{h}")));
    }
    Ok(names)
}

/// The text of the settings file at `path`; `None`: there is none. `path` may be where a link led: gone since, it is unread, not "none".
fn settings(path: &Path, linked: bool) -> Result<Option<Vec<u8>>, Unread> {
    match crate::host::transcript::contents(path) {
        Ok(Some(text)) => Ok(Some(text)),
        Ok(None) => Err(Unread),
        Err(e) if !linked && e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(Unread),
    }
}

/// The state of `secrets.stamp` and of `config.json` (Settings writes a site after it saved the token, and a hand may edit it): time,
/// length and file number, of the marker itself and of the file a link of `config.json` leads to. No file is opened.
#[derive(Clone, Copy, PartialEq)]
struct Marker([Option<(Option<SystemTime>, u64, u64)>; 2]);

fn marker(dir: &Path) -> Marker {
    let of = |m: std::io::Result<std::fs::Metadata>| m.ok().map(|m| (m.modified().ok(), m.len(), file_number(&m)));
    Marker([of(std::fs::symlink_metadata(dir.join(crate::keychain::STAMP))), of(std::fs::metadata(dir.join("config.json")))])
}

#[cfg(unix)]
fn file_number(m: &std::fs::Metadata) -> u64 {
    std::os::unix::fs::MetadataExt::ino(m)
}

/// Windows tells no file number without opening the file: the time and the length are what is left.
#[cfg(not(unix))]
fn file_number(_: &std::fs::Metadata) -> u64 {
    0
}

/// The last reading that answered.
struct Last {
    values: Arc<Values>,
    /// The marker as it was before the values were read.
    marker: Marker,
    at: Instant,
    seq: u64,
}

struct Failure {
    marker: Marker,
    at: Instant,
    seq: u64,
    /// "Thử lại" since then ends it.
    epoch: u64,
}

/// The reading being made, until it answers or passes `BOUND`.
#[derive(Clone, Copy)]
struct Flight {
    marker: Marker,
    at: Instant,
    seq: u64,
    epoch: u64,
}

/// What a going run's record is filtered with.
#[derive(Default)]
struct Needs {
    /// Every reading it has used, so that a replaced token stays matched to its end.
    readings: Vec<Arc<Values>>,
    /// The hook credentials it was given with a message.
    hooks: BTreeSet<String>,
    /// The marker at its last message that had a reading.
    marker: Option<Marker>,
    /// Its record is not kept.
    lost: bool,
}

#[derive(Default)]
struct State {
    last: Option<Last>,
    failed: Option<Failure>,
    flight: Option<Flight>,
    /// When the last reading was started.
    started: Option<Instant>,
    /// Readings started so far.
    seq: u64,
    /// Reading threads past `BOUND` that have not come back.
    hung: u32,
    runs: BTreeMap<u64, Needs>,
    next_run: u64,
    /// The one filter over what all going runs need, with the digest of the values it was built of.
    filter: Option<([u8; 32], Arc<Filter>)>,
    /// A run needs something that may not be in `filter`.
    dirty: bool,
    /// The test clock: how far it is ahead. A wait for the next reading moves it and does not sleep.
    #[cfg(test)]
    skew: Duration,
    /// Run in each such wait: what another process does meanwhile.
    #[cfg(test)]
    resting: Option<Box<dyn Fn() + Send>>,
}

impl State {
    fn needed<'a>(&'a self, token: &'a str) -> BTreeSet<&'a str> {
        let mut all: BTreeSet<&str> = self.runs.values().flat_map(|n| n.readings.iter().flat_map(|r| r.0.iter()).chain(n.hooks.iter())).map(String::as_str).collect();
        all.extend(Some(token).filter(|t| !t.is_empty()));
        all
    }

    /// The run's record ends here, and what only it needed goes.
    fn lose(&mut self, id: u64) {
        if let Some(needs) = self.runs.get_mut(&id) {
            *needs = Needs { lost: true, ..Needs::default() };
            self.dirty = true;
        }
    }

    /// Adds what this message brings to the run's needs and gives the one filter over all of them. `None` where none can be built
    /// (over `SECRETS_MAX` values): the one before is not used.
    fn filter_for(&mut self, id: u64, read: Option<(Arc<Values>, Marker)>, hooks: &[String], token: &str) -> Option<Arc<Filter>> {
        let needs = self.runs.get_mut(&id)?;
        if let Some((values, marker)) = read {
            needs.marker = Some(marker);
            if !needs.readings.iter().any(|r| Arc::ptr_eq(r, &values) || r.0 == values.0) {
                needs.readings.push(values);
                self.dirty = true;
            }
        }
        for hook in hooks.iter().filter(|h| !h.is_empty()) {
            if !needs.hooks.contains(hook) {
                needs.hooks.insert(hook.clone());
                self.dirty = true;
            }
        }
        if self.dirty || self.filter.is_none() {
            let all = self.needed(token);
            let now = digest(&all);
            // an unchanged set keeps the one there is
            if self.filter.as_ref().is_none_or(|(of, _)| *of != now) {
                let list: Vec<String> = all.into_iter().map(String::from).collect();
                self.filter = Filter::new(&list).map(|f| (now, Arc::new(f)));
            }
            self.dirty = false;
        }
        let filter = self.filter.as_ref().map(|(_, f)| f.clone());
        if filter.is_none() {
            self.lose(id);
        }
        filter
    }
}

/// The one holder of the values, one for each host.
pub struct Known {
    dir: PathBuf,
    /// The host's own token.
    token: String,
    read: Box<dyn Fn() -> Result<Values, Unread> + Send + Sync>,
    state: Mutex<State>,
    turn: Condvar,
}

impl Known {
    /// `read` makes one reading (`gather`); it is called on a thread of its own, with no lock of this module held.
    pub fn new(dir: &Path, token: &str, read: impl Fn() -> Result<Values, Unread> + Send + Sync + 'static) -> Arc<Known> {
        Arc::new(Known { dir: dir.to_path_buf(), token: token.to_string(), read: Box::new(read), state: Mutex::default(), turn: Condvar::new() })
    }

    /// Tests: how many writers hold values now.
    #[cfg(test)]
    pub(crate) fn runs(&self) -> usize {
        self.lock().runs.len()
    }

    /// What one run's writer keeps: the values it needs are held until this is dropped.
    pub fn run(self: &Arc<Self>) -> Run {
        let mut st = self.lock();
        st.next_run = st.next_run.wrapping_add(1);
        let id = st.next_run;
        st.runs.insert(id, Needs::default());
        Run { known: self.clone(), id }
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn now(_st: &State) -> Instant {
        let now = Instant::now();
        #[cfg(test)]
        let now = now.checked_add(_st.skew).unwrap_or(now);
        now
    }

    /// Waits for the reading being made, for at most `left`.
    fn wait<'a>(&self, st: MutexGuard<'a, State>, left: Duration) -> MutexGuard<'a, State> {
        self.turn.wait_timeout(st, left).map(|(st, _)| st).unwrap_or_else(|e| e.into_inner().0)
    }

    /// Waits until the next reading may be started.
    fn rest<'a>(&self, st: MutexGuard<'a, State>, left: Duration) -> MutexGuard<'a, State> {
        #[cfg(test)]
        {
            let mut st = st;
            if let Some(meanwhile) = &st.resting {
                meanwhile();
            }
            st.skew = st.skew.saturating_add(left);
            st
        }
        #[cfg(not(test))]
        self.wait(st, left)
    }

    /// Starts the host's one reading on a thread of its own. `seen` is the marker as the writer that asked for it saw it.
    fn begin(self: &Arc<Self>, st: &mut State, seen: Marker, now: Instant) {
        st.seq = st.seq.saturating_add(1);
        let flight = Flight { marker: seen, at: now, seq: st.seq, epoch: retry_epoch() };
        st.started = Some(now);
        st.flight = Some(flight);
        let known = self.clone();
        let spawned = std::thread::Builder::new().name("known-values".into()).spawn(move || {
            // the marker first, the values after: a save in between is seen at the next message
            let marker = marker(&known.dir);
            let read = (known.read)();
            known.answered(Flight { marker, ..flight }, read);
        });
        if spawned.is_err() {
            st.flight = None;
            st.failed = Some(Failure { marker: seen, at: now, seq: flight.seq, epoch: flight.epoch });
        }
    }

    fn answered(&self, flight: Flight, read: Result<Values, Unread>) {
        let mut st = self.lock();
        let waited = st.flight.is_some_and(|f| f.seq == flight.seq);
        if waited {
            st.flight = None;
        } else {
            st.hung = st.hung.saturating_sub(1);
        }
        match read {
            Ok(values) if st.last.as_ref().is_none_or(|l| l.seq < flight.seq) => {
                // equal values stay the one there is, so a long run does not pile up copies
                let values = match &st.last {
                    Some(last) if last.values.0 == values.0 => last.values.clone(),
                    _ => Arc::new(values),
                };
                st.last = Some(Last { values, marker: flight.marker, at: flight.at, seq: flight.seq });
                if st.failed.as_ref().is_some_and(|f| f.seq <= flight.seq) {
                    st.failed = None;
                }
            }
            Err(Unread) if waited => {
                st.failed = Some(Failure { marker: flight.marker, at: Known::now(&st), seq: flight.seq, epoch: flight.epoch });
            }
            _ => {}
        }
        drop(st);
        self.turn.notify_all();
    }

    /// The test clock moves on, and every waiter looks at it.
    #[cfg(test)]
    fn advance(&self, by: Duration) {
        self.lock().skew += by;
        self.turn.notify_all();
    }
}

/// One run's hold on the values.
pub struct Run {
    known: Arc<Known>,
    id: u64,
}

impl Run {
    /// The filter for one message of this run; `hooks` are the hook credentials the registry holds now. It may wait: for the next reading
    /// where a save has been made (up to 30 s), then for the reading itself (up to 15 s). `None`: the run's record is not kept
    /// (`secrets_unread`), for this message and every one after.
    pub fn filter(&mut self, hooks: &[String]) -> Option<Arc<Filter>> {
        let known = &self.known;
        let seen = marker(&known.dir);
        let mut st = known.lock();
        if st.runs.get(&self.id).is_none_or(|n| n.lost) {
            return None;
        }
        // a reading started after this is new enough for this message, however the marker moves meanwhile
        let arrived = st.seq;
        loop {
            let now = Known::now(&st);
            let fresh = st.last.as_ref().filter(|l| (l.marker == seen || l.seq > arrived) && now.saturating_duration_since(l.at) < LIFE).map(|l| (l.values.clone(), l.marker));
            if fresh.is_some() {
                return st.filter_for(self.id, fresh, hooks, &known.token);
            }
            let epoch = retry_epoch();
            if st.failed.as_ref().is_some_and(|f| f.seq > arrived || (f.marker == seen && f.epoch == epoch && now.saturating_duration_since(f.at) < KEEP_FAILURE)) {
                break;
            }
            if let Some(flight) = st.flight {
                let left = flight.at.checked_add(BOUND).map(|end| end.saturating_duration_since(now)).unwrap_or_default();
                if left.is_zero() {
                    st.flight = None;
                    st.hung = st.hung.saturating_add(1);
                    st.failed = Some(Failure { marker: flight.marker, at: now, seq: flight.seq, epoch: flight.epoch });
                    known.turn.notify_all();
                } else {
                    st = known.wait(st, left);
                }
                continue;
            }
            if st.hung >= HUNG_MAX {
                break;
            }
            let early = st.started.and_then(|s| s.checked_add(SPACING)).map(|t| t.saturating_duration_since(now)).filter(|left| !left.is_zero());
            match early {
                Some(left) => st = known.rest(st, left),
                None => known.begin(&mut st, seen, now),
            }
        }
        // no new reading: the run goes on with what it has, unless something was saved since
        if st.runs.get(&self.id).is_some_and(|n| n.marker == Some(seen)) {
            return st.filter_for(self.id, None, hooks, &known.token);
        }
        st.lose(self.id);
        None
    }
}

impl Drop for Run {
    fn drop(&mut self) {
        let mut st = self.known.lock();
        st.runs.remove(&self.id);
        // what only this run needed goes now, not at the next message
        if st.filter.as_ref().is_some_and(|(of, _)| *of != digest(&st.needed(&self.known.token))) {
            st.filter = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::redact::SECRETS_MAX;
    use std::sync::mpsc;

    /// Words put together at run time, so that no fixture looks like a key.
    fn canary(tag: &str) -> String {
        ["zq", "canary", tag, "7f3a"].join("-")
    }

    struct Temp(PathBuf);

    impl Temp {
        fn new(tag: &str) -> Temp {
            static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
            let dir = std::env::temp_dir().join(format!("ikknown-{tag}-{}-{}", std::process::id(), N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Temp(dir)
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn matches(f: &Filter, value: &str) -> bool {
        !f.text(&format!("said {value} here"), 4096).text.contains(value)
    }

    /// A save by the app or by the host, as far as the marker tells: each leaves a marker of another length.
    fn saved(dir: &Path) {
        crate::keychain::stamp(dir);
    }

    /// A `Known` whose reading gives what `value` holds at the time, and the count of its readings.
    fn counting(dir: &Path, value: &Arc<Mutex<String>>) -> (Arc<Known>, Arc<Mutex<u32>>) {
        let (count, value) = (Arc::new(Mutex::new(0)), value.clone());
        let n = count.clone();
        let known = Known::new(dir, &canary("host"), move || {
            *n.lock().unwrap() += 1;
            Ok(Values::from_iter([value.lock().unwrap().clone()]))
        });
        (known, count)
    }

    #[test]
    fn ten_runs_make_one_reading_and_it_serves_five_minutes() {
        let t = Temp::new("one");
        let (known, count) = counting(&t.0, &Arc::new(Mutex::new(canary("a"))));
        let mut runs: Vec<Run> = (0..10).map(|_| known.run()).collect();
        let filters: Vec<Arc<Filter>> = runs.iter_mut().map(|r| r.filter(&[]).unwrap()).collect();
        assert_eq!(*count.lock().unwrap(), 1);
        assert!(filters.iter().all(|f| Arc::ptr_eq(f, &filters[0])), "one filter for all of them");
        assert!(matches(&filters[0], &canary("a")) && matches(&filters[0], &canary("host")));
        // how old the reading is by this clock, which is the real time and what `advance` adds: a slow machine counts
        let age = || {
            let st = known.lock();
            Known::now(&st).saturating_duration_since(st.last.as_ref().unwrap().at)
        };
        known.advance((LIFE - Duration::from_secs(1)).saturating_sub(age()));
        runs[0].filter(&[]).unwrap();
        assert_eq!(*count.lock().unwrap(), 1);
        known.advance(Duration::from_secs(2));
        let again = runs[0].filter(&[]).unwrap();
        assert_eq!(*count.lock().unwrap(), 2);
        assert!(Arc::ptr_eq(&again, &filters[0]), "the same values keep the filter there is");
    }

    #[test]
    fn a_marker_touched_before_each_message_makes_one_reading_in_thirty_seconds_and_none_goes_on_with_the_old_one() {
        let t = Temp::new("spacing");
        let value = Arc::new(Mutex::new(canary("v0")));
        let (known, count) = counting(&t.0, &value);
        let mut run = known.run();
        run.filter(&[]).unwrap();
        let (begin, since) = (known.lock().skew, Instant::now());
        for n in 1..=100u32 {
            let next = canary(&format!("v{n}"));
            *value.lock().unwrap() = next.clone();
            saved(&t.0);
            let before = known.lock().started.unwrap();
            let filter = run.filter(&[]).unwrap();
            assert!(matches(&filter, &next), "message {n} went on with an old reading");
            assert!(known.lock().started.unwrap().duration_since(before) >= SPACING, "message {n}");
        }
        assert_eq!(*count.lock().unwrap(), 101);
        // this clock is the real time and what the waits added, and a wait is only what was left of `SPACING`: both count
        assert!(known.lock().skew - begin + since.elapsed() >= SPACING * 99);
        assert!(matches(&run.filter(&[]).unwrap(), &canary("v0")), "a going run keeps every value it has used");
    }

    /// An unfenced run can touch the marker without end.
    #[test]
    fn a_marker_that_moves_during_every_wait_does_not_keep_the_message_waiting() {
        let t = Temp::new("moving");
        let (known, count) = counting(&t.0, &Arc::new(Mutex::new(canary("a"))));
        let mut run = known.run();
        run.filter(&[]).unwrap();
        saved(&t.0);
        let dir = t.0.clone();
        known.lock().resting = Some(Box::new(move || saved(&dir)));
        assert!(run.filter(&[]).is_some());
        assert_eq!(*count.lock().unwrap(), 2);
    }

    #[test]
    fn a_failure_is_kept_a_minute_for_the_records_and_ends_early_with_the_marker_or_a_retry() {
        let t = Temp::new("failure");
        let count = Arc::new(Mutex::new(0));
        let n = count.clone();
        let known = Known::new(&t.0, "", move || {
            *n.lock().unwrap() += 1;
            Err(Unread)
        });
        let made = || *count.lock().unwrap();
        assert!(known.run().filter(&[]).is_none());
        assert!(known.run().filter(&[]).is_none());
        assert_eq!(made(), 1);
        known.advance(KEEP_FAILURE);
        assert!(known.run().filter(&[]).is_none());
        assert_eq!(made(), 2);
        saved(&t.0);
        assert!(known.run().filter(&[]).is_none());
        assert_eq!(made(), 3, "the marker ends it");
        crate::keychain::bump_retry_epoch();
        assert!(known.run().filter(&[]).is_none());
        assert_eq!(made(), 4, "and so does a retry");
    }

    #[test]
    fn a_run_goes_on_with_its_reading_when_a_later_one_fails_until_something_is_saved() {
        let t = Temp::new("goes-on");
        let good = Arc::new(Mutex::new(true));
        let g = good.clone();
        let known = Known::new(&t.0, "", move || if *g.lock().unwrap() { Ok(Values::from_iter([canary("a")])) } else { Err(Unread) });
        let mut run = known.run();
        run.filter(&[]).unwrap();
        *good.lock().unwrap() = false;
        known.advance(LIFE);
        assert!(matches(&run.filter(&[]).unwrap(), &canary("a")));
        assert!(known.run().filter(&[]).is_none(), "a run with no reading has no record");
        saved(&t.0);
        assert!(run.filter(&[]).is_none(), "its record stops");
        *good.lock().unwrap() = true;
        known.advance(KEEP_FAILURE);
        assert!(known.run().filter(&[]).is_some());
        assert!(run.filter(&[]).is_none(), "and stays stopped");
    }

    #[test]
    fn a_reading_that_never_answers_holds_a_writer_fifteen_seconds_and_three_of_them_stop_new_ones() {
        let t = Temp::new("hung");
        let (entered, readings) = mpsc::channel::<mpsc::Sender<Result<Values, Unread>>>();
        let entered = Mutex::new(entered);
        let known = Known::new(&t.0, "", move || {
            let (answer, asked) = mpsc::channel();
            let _ = entered.lock().unwrap().send(answer);
            asked.recv().unwrap_or(Err(Unread))
        });
        let ask = |known: &Arc<Known>| {
            let mut run = known.run();
            std::thread::spawn(move || run.filter(&[]).is_some())
        };
        let long = Duration::from_secs(20);
        let mut held = Vec::new();
        for n in 1..=HUNG_MAX {
            let writer = ask(&known);
            held.push(readings.recv_timeout(long).unwrap());
            known.advance(BOUND);
            assert!(!writer.join().unwrap());
            assert_eq!(known.lock().hung, n);
            known.advance(KEEP_FAILURE);
        }
        assert!(known.run().filter(&[]).is_none());
        assert!(readings.try_recv().is_err(), "no fourth thread");
        // one comes back, late and with a failure: there is room again
        held.remove(0).send(Err(Unread)).unwrap();
        while known.lock().hung == HUNG_MAX {
            std::thread::yield_now();
        }
        known.advance(KEEP_FAILURE);
        let writer = ask(&known);
        readings.recv_timeout(long).unwrap().send(Ok(Values::from_iter([canary("a")]))).unwrap();
        assert!(writer.join().unwrap());
    }

    #[test]
    fn one_filter_covers_what_the_going_runs_need_and_drops_what_none_does() {
        let t = Temp::new("union");
        let value = Arc::new(Mutex::new(canary("old")));
        let (known, _) = counting(&t.0, &value);
        let mut first = known.run();
        first.filter(&[]).unwrap();
        *value.lock().unwrap() = canary("new");
        saved(&t.0);
        let mut second = known.run();
        let f = second.filter(&[canary("hook")]).unwrap();
        assert!([canary("old"), canary("new"), canary("hook")].iter().all(|v| matches(&f, v)));
        drop(first);
        assert!(known.lock().filter.is_none(), "the values go with the last run that needed them");
        let f = second.filter(&[]).unwrap();
        assert!(!matches(&f, &canary("old")));
        assert!(matches(&f, &canary("new")) && matches(&f, &canary("hook")), "a credential stays matched for the run that was given it");
    }

    #[test]
    fn a_thousand_secrets_are_matched_and_one_more_is_unread_without_hurting_the_other_runs() {
        let t = Temp::new("limit");
        let known = Known::new(&t.0, &canary("host"), || Ok((1..SECRETS_MAX).map(|i| canary(&format!("n{i}"))).collect()));
        let mut first = known.run();
        assert!(matches(&first.filter(&[]).unwrap(), &canary("n999")));
        let mut second = known.run();
        assert!(second.filter(&[canary("hook")]).is_none(), "1001 secrets");
        assert!(second.filter(&[]).is_none());
        assert!(first.filter(&[]).is_some(), "what only the lost run needed is not in the others' filter");
    }

    #[test]
    fn three_hundred_secrets_of_a_file_are_read_and_matched() {
        let t = Temp::new("many");
        let file: BTreeMap<String, String> = (0..300).map(|i| (format!("any:{i}"), canary(&format!("m{i}")))).collect();
        std::fs::write(t.0.join(crate::keychain::FILE), serde_json::to_vec(&file).unwrap()).unwrap();
        let dir = t.0.clone();
        let known = Known::new(&t.0, &canary("host"), move || gather_with(&dir, &[], &[], None, &|| Ok(None)));
        let filter = known.run().filter(&[]).unwrap();
        #[cfg(not(windows))]
        assert!(file.values().all(|v| matches(&filter, v)));
        #[cfg(windows)]
        let _ = filter;
    }

    fn monitor(id: &str, secret: Option<&str>, webhook: bool) -> HostMonitor {
        let requests = secret.map(|s| serde_json::json!([{ "argv": ["curl"], "secret": s }])).unwrap_or_else(|| serde_json::json!([]));
        let mut m = serde_json::json!({ "id": id, "name": "n", "repo": "/r", "kind": "issue", "tool": "jira", "prompt": "p", "createdAt": "2026-12-24T00:00:00Z", "everySec": 60, "on": true, "params": {}, "requests": requests, "workflow": "w" });
        if webhook {
            m["webhook"] = serde_json::json!("github");
        }
        serde_json::from_value(m).unwrap()
    }

    fn asked(dir: &Path, monitors: &[HostMonitor], token_names: &[String]) -> (Result<Values, Unread>, BTreeSet<String>) {
        let names = std::cell::RefCell::new(BTreeSet::new());
        let read = |name: &str| {
            names.borrow_mut().insert(name.to_string());
            Ok(Some(format!("value of {name}")))
        };
        let got = gather_with(dir, monitors, token_names, Some(&read), &|| Ok(Some(canary("audit"))));
        (got, names.into_inner())
    }

    #[test]
    fn the_names_are_the_fixed_ones_the_sites_the_monitors_and_the_token_names() {
        let t = Temp::new("names");
        let base = ["discord:bot", "linear:api"].map(String::from);
        // no config.json at all
        let (got, names) = asked(&t.0, &[], &[]);
        assert_eq!(names, BTreeSet::from(base.clone()));
        assert!(got.is_ok_and(|v| v.0.contains(&canary("audit"))));
        std::fs::write(t.0.join("config.json"), r#"{"jira":{"host":"https://a.example/jira/"},"sentry":{"host":"s.example","org":"o"}}"#).unwrap();
        let monitors = [monitor("hm-1", Some("jira:b.example"), false), monitor("hm-2", None, true)];
        let (got, names) = asked(&t.0, &monitors, &["sentry:gone.example".to_string()]);
        let extra = ["jira:https://a.example/jira/", "jira:a.example/jira", "sentry:s.example", "jira:b.example", "webhook:hm-2", "sentry:gone.example"];
        assert_eq!(names, base.iter().cloned().chain(extra.map(String::from)).collect());
        assert!(got.is_ok_and(|v| v.0.contains("value of webhook:hm-2")));
    }

    #[test]
    fn what_cannot_be_read_is_unread() {
        let t = Temp::new("unread");
        std::fs::write(t.0.join("config.json"), "{ not json").unwrap();
        assert!(asked(&t.0, &[], &[]).0.is_err());
        // only the first 512 KiB are read, so a longer file is cut and does not parse
        let long = format!(r#"{{"x":"{}"}}"#, "a".repeat(1 << 20));
        std::fs::write(t.0.join("config.json"), &long).unwrap();
        assert!(asked(&t.0, &[], &[]).0.is_err());
        #[cfg(not(windows))]
        {
            std::fs::write(t.0.join("config.json"), "{}").unwrap();
            std::fs::write(t.0.join(crate::keychain::FILE), &long).unwrap();
            assert!(gather_with(&t.0, &[], &[], None, &|| Ok(None)).is_err());
            std::fs::remove_file(t.0.join(crate::keychain::FILE)).unwrap();
        }
        std::fs::write(t.0.join("config.json"), r#"{"jira":7}"#).unwrap();
        assert!(asked(&t.0, &[], &[]).0.is_ok(), "parses, and names no site");
        let refused = || KErr { cause: crate::keychain::Cause::Other, msg: String::new() };
        let locked = |_: &str| Err(refused());
        assert!(gather_with(&t.0, &[], &[], Some(&locked), &|| Ok(None)).is_err());
        assert!(gather_with(&t.0, &[], &[], None, &|| Err(refused())).is_err(), "the audit key too");
        #[cfg(not(windows))]
        {
            std::fs::write(t.0.join(crate::keychain::FILE), "{ not json").unwrap();
            assert!(gather_with(&t.0, &[], &[], None, &|| Ok(None)).is_err());
        }
    }

    #[test]
    fn a_jira_value_saved_as_a_basic_header_gives_the_bare_token() {
        use base64::Engine;
        let t = Temp::new("basic");
        let bare = canary("basic");
        let header = format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("me@x.test:{bare}")));
        let value = Arc::new(Mutex::new(header));
        let (known, _) = counting(&t.0, &value);
        assert!(matches(&known.run().filter(&[]).unwrap(), &bare));
    }

    #[test]
    fn only_not_found_is_a_token_that_is_not_saved_on_windows() {
        use crate::keychain::credential_answer;
        assert_eq!(credential_answer(Ok(b"t0ken".to_vec())), Ok(Some("t0ken".to_string())));
        assert_eq!(credential_answer(Err(1168)), Ok(None));
        assert!(credential_answer(Err(5)).is_err() && credential_answer(Err(0)).is_err());
        assert!(credential_answer(Ok(vec![0xff, 0xfe])).is_err(), "not UTF-8");
    }

    /// Writes real tokens through `keychain.rs`, so not on Windows, where that is the machine's Credential Manager.
    #[cfg(not(windows))]
    #[test]
    fn a_save_by_this_process_or_by_the_other_is_in_the_next_messages_filter() {
        let t = Temp::new("save");
        let (dir, name) = (t.0.clone(), "linear:api");
        let (old, new, third) = (canary("old"), canary("new"), canary("third"));
        crate::keychain::set(&t.0, name, &old).unwrap();
        let known = Known::new(&t.0, "", move || gather(&dir, &[], &[], &|| Ok(None)));
        let mut run = known.run();
        assert!(matches(&run.filter(&[]).unwrap(), &old));
        assert_eq!(crate::keychain::get(&t.0, name), Ok(Some(old.clone())));
        // this process
        crate::keychain::set(&t.0, name, &new).unwrap();
        assert!(matches(&run.filter(&[]).unwrap(), &new));
        // the other one: its own memory, the same store, and the marker it touches. This process still remembers the old answer.
        assert_eq!(crate::keychain::get(&t.0, name), Ok(Some(new.clone())));
        crate::keychain::other_process_for_tests().set(&t.0, name, &third).unwrap();
        saved(&t.0);
        assert!(matches(&run.filter(&[]).unwrap(), &third));
    }

    #[cfg(not(windows))]
    #[test]
    fn every_save_and_removal_touches_the_marker_and_a_missing_folder_is_not_made_for_it() {
        let t = Temp::new("touch");
        let mut last = marker(&t.0);
        let mut touched = |what: &str| {
            let now = marker(&t.0);
            assert!(now != last, "{what}");
            last = now;
        };
        crate::keychain::set(&t.0, "linear:api", &canary("a")).unwrap();
        touched("set");
        crate::keychain::set_typed(&t.0, "linear:api", &canary("a")).unwrap();
        touched("set_typed, the same value");
        crate::keychain::delete(&t.0, "linear:api").unwrap();
        touched("delete");
        // the switch is refused or made, as the OS has it: either way the marker says to read again
        let _ = crate::keychain::set_in_file(&t.0, true);
        touched("set_in_file");
        assert!(!t.0.join(crate::keychain::STAMP_TMP).exists());
        let gone = t.0.join("not-there");
        crate::keychain::stamp(&gone);
        assert!(!gone.exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_pipe_in_the_place_of_the_marker_hangs_nothing() {
        use std::os::unix::ffi::OsStrExt;
        let t = Temp::new("pipe");
        for name in [crate::keychain::STAMP, crate::keychain::STAMP_TMP] {
            let path = std::ffi::CString::new(t.0.join(name).as_os_str().as_bytes()).unwrap();
            // SAFETY: a NUL-terminated path that outlives the call.
            assert_eq!(unsafe { libc::mkfifo(path.as_ptr(), 0o600) }, 0);
        }
        let (known, _) = counting(&t.0, &Arc::new(Mutex::new(canary("a"))));
        let mut run = known.run();
        run.filter(&[]).unwrap();
        crate::keychain::stamp(&t.0);
        assert!(run.filter(&[]).is_some());
        assert!(std::fs::symlink_metadata(t.0.join(crate::keychain::STAMP)).unwrap().is_file(), "a file took its place");
    }

    #[test]
    fn a_save_during_a_reading_is_in_the_next_messages_filter() {
        let t = Temp::new("during");
        let value = Mutex::new(canary("old"));
        let dir = t.0.clone();
        let known = Known::new(&t.0, "", move || {
            let mut value = value.lock().unwrap();
            let taken = value.clone();
            if taken == canary("old") {
                *value = canary("new");
                saved(&dir);
            }
            Ok(Values::from_iter([taken]))
        });
        let mut run = known.run();
        assert!(matches(&run.filter(&[]).unwrap(), &canary("old")));
        assert!(matches(&run.filter(&[]).unwrap(), &canary("new")));
    }

    #[cfg(unix)]
    #[test]
    fn a_config_json_that_is_a_link_is_read_and_watched_and_one_that_leads_nowhere_is_unread() {
        let t = Temp::new("link");
        let (target, path) = (t.0.join("elsewhere.json"), t.0.join("config.json"));
        std::os::unix::fs::symlink(&target, &path).unwrap();
        let sites = || site_names(&t.0);
        assert!(sites().is_err(), "a link that leads nowhere is not \"no sites\"");
        std::fs::write(&target, r#"{"jira":{"host":"a.example"}}"#).unwrap();
        assert_eq!(sites(), Ok(vec!["jira:a.example".to_string(), "jira:a.example".to_string()]));
        let (known, count) = counting(&t.0, &Arc::new(Mutex::new(canary("a"))));
        let mut run = known.run();
        run.filter(&[]).unwrap();
        run.filter(&[]).unwrap();
        assert_eq!(*count.lock().unwrap(), 1);
        // the link is as it was and the file it leads to is another: a new reading
        std::fs::write(&target, r#"{"jira":{"host":"other.example"}}"#).unwrap();
        run.filter(&[]).unwrap();
        assert_eq!(*count.lock().unwrap(), 2);
        std::fs::remove_file(&target).unwrap();
        std::fs::create_dir(&target).unwrap();
        assert!(sites().is_err(), "it leads to a folder");
        std::fs::remove_dir(&target).unwrap();
        pipe(&target);
        assert!(sites().is_err(), "it leads to a pipe");
    }

    #[test]
    fn a_settings_file_a_link_led_to_and_that_is_gone_is_unread() {
        let t = Temp::new("gone");
        let gone = t.0.join("gone.json");
        assert_eq!(settings(&gone, false), Ok(None));
        assert_eq!(settings(&gone, true), Err(Unread));
    }

    #[test]
    fn a_change_of_config_json_makes_a_new_reading() {
        let t = Temp::new("config");
        let (known, count) = counting(&t.0, &Arc::new(Mutex::new(canary("a"))));
        let mut run = known.run();
        run.filter(&[]).unwrap();
        std::fs::write(t.0.join("config.json"), r#"{"jira":{"host":"a.example"}}"#).unwrap();
        run.filter(&[]).unwrap();
        assert_eq!(*count.lock().unwrap(), 2);
    }

    #[test]
    fn equal_readings_are_held_once() {
        let t = Temp::new("equal");
        let value = Arc::new(Mutex::new(canary("a")));
        let (known, count) = counting(&t.0, &value);
        let mut run = known.run();
        let mut read = |v: &str| {
            *value.lock().unwrap() = canary(v);
            saved(&t.0);
            run.filter(&[]).unwrap();
            let st = known.lock();
            (st.last.as_ref().unwrap().values.clone(), st.runs[&run.id].readings.len())
        };
        let (first, _) = read("a");
        let (again, held) = read("a");
        assert!(Arc::ptr_eq(&first, &again) && held == 1);
        read("b");
        assert_eq!(read("a").1, 2, "one that came back is not held twice");
        assert_eq!(*count.lock().unwrap(), 4);
    }

    #[test]
    fn a_run_keeps_the_marker_of_the_reading_it_used() {
        let t = Temp::new("marker-used");
        let good = Arc::new(Mutex::new(true));
        let g = good.clone();
        let known = Known::new(&t.0, "", move || if *g.lock().unwrap() { Ok(Values::from_iter([canary("a")])) } else { Err(Unread) });
        let mut run = known.run();
        run.filter(&[]).unwrap();
        saved(&t.0);
        // a second save between the message's look at the marker and the start of the reading it then waits for
        let dir = t.0.clone();
        known.lock().resting = Some(Box::new(move || saved(&dir)));
        run.filter(&[]).unwrap();
        known.lock().resting = None;
        *good.lock().unwrap() = false;
        known.advance(LIFE);
        assert!(run.filter(&[]).is_some(), "nothing was saved since the reading it has");
    }

    #[test]
    fn each_save_leaves_a_marker_of_another_length() {
        let t = Temp::new("length");
        let len = || std::fs::metadata(t.0.join(crate::keychain::STAMP)).unwrap().len();
        saved(&t.0);
        assert_eq!(len(), 1);
        saved(&t.0);
        assert_eq!(len(), 2);
        std::fs::write(t.0.join(crate::keychain::STAMP), [0; 255]).unwrap();
        saved(&t.0);
        assert_eq!(len(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn what_is_no_plain_file_is_unread_and_hangs_nothing() {
        let t = Temp::new("plain");
        let none = || gather_with(&t.0, &[], &[], None, &|| Ok(None));
        for name in ["config.json", crate::keychain::FILE] {
            let path = t.0.join(name);
            pipe(&path);
            assert!(none().is_err(), "{name}: a pipe");
            std::fs::remove_file(&path).unwrap();
            std::fs::write(t.0.join("elsewhere"), "{}").unwrap();
            std::os::unix::fs::symlink(t.0.join("elsewhere"), &path).unwrap();
            // the app reads its settings through a link, so this one does too (R5b (b)); the token file stays strict
            assert_eq!(none().is_ok(), name == "config.json", "{name}: a link");
            std::fs::remove_file(&path).unwrap();
            std::fs::create_dir(&path).unwrap();
            assert!(none().is_err(), "{name}: a folder");
            std::fs::remove_dir(&path).unwrap();
        }
        pipe(&t.0.join(crate::keychain::FILE_MODE));
        assert!(!crate::keychain::in_file(&t.0));
        assert!(none().is_ok(), "nothing there is a plain thing to read");
    }

    #[cfg(unix)]
    fn pipe(path: &Path) {
        use std::os::unix::ffi::OsStrExt;
        let path = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
        // SAFETY: a NUL-terminated path that outlives the call.
        assert_eq!(unsafe { libc::mkfifo(path.as_ptr(), 0o600) }, 0);
    }

    /// What holds a value has no `Debug`, `Clone` or `Serialize`: these are all the derives of this file, on what holds none or only
    /// an empty start.
    #[test]
    fn no_holder_of_a_value_can_be_printed_or_copied() {
        let source = include_str!("known.rs").replace("\r\n", "\n");
        let code: Vec<&str> = source.split("\n#[cfg(test)]\nmod tests").next().unwrap().lines().filter(|l| !l.trim_start().starts_with("//")).collect();
        let derived: Vec<(&str, &str)> = code.iter().zip(code.iter().skip(1)).filter(|(a, _)| a.contains("derive(")).map(|(a, b)| (*a, *b)).collect();
        assert_eq!(
            derived,
            [
                ("#[derive(Debug, PartialEq)]", "pub struct Unread;"),
                ("#[derive(Clone, Copy, PartialEq)]", "struct Marker([Option<(Option<SystemTime>, u64, u64)>; 2]);"),
                ("#[derive(Clone, Copy)]", "struct Flight {"),
                ("#[derive(Default)]", "struct Needs {"),
                ("#[derive(Default)]", "struct State {"),
            ]
        );
        assert!(!code.iter().any(|l| l.contains("impl") && ["Debug", "Clone", "Serialize"].iter().any(|t| l.contains(t))));
    }

    /// D2: what the lints do not see. A panic here would end every run and terminal of the host.
    #[test]
    fn the_source_calls_nothing_that_can_panic_unseen() {
        // each word in two pieces, so that this list is none of them
        let words = [["split", "_at"], ["split", "_off"], ["drain", "("], ["truncate", "("], ["replace", "_range"], ["copy_from", "_slice"], ["thread::", "spawn"]].map(|w| w.concat());
        let source = include_str!("known.rs").replace("\r\n", "\n");
        let code = source.split("\n#[cfg(test)]\nmod tests").next().unwrap();
        assert!(code.len() < source.len() && code.contains("pub fn filter("));
        let found: Vec<_> = words.iter().filter(|w| code.contains(w.as_str())).collect();
        assert!(found.is_empty(), "{found:?}");
    }
}
