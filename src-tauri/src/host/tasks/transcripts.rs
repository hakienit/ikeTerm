//! The records of headless runs (V3-6, IKE-386; docs/v3-home-operations-spec.md 4F.9, D2 and D6 to D8): the recorder, what a read answers,
//! the one thread that removes, and the owner's switch. The files are `host::transcript`'s; the rows and the setting are
//! `store/transcripts.rs`'s.
//!
//! One writer thread for each headless run filters and writes what the run says. A run never waits for its record: the thread that says a
//! message looks at a mark and at two counters and sends it, and takes no lock, reads no file, key or database.
//!
//! Locks: a recorder's lock, then the store's connection. Only its writer waits for a recorder's lock; a pass tries it.
#![cfg_attr(not(test), deny(clippy::string_slice, clippy::indexing_slicing, clippy::unwrap_used, clippy::expect_used, clippy::arithmetic_side_effects))]

use super::{err, from_store, ItemDecider, Tasks};
use crate::host::known::{self, Known};
use crate::host::redact::Filter;
use crate::host::runtime::{drop_cut_words, Said, SaidKind, CUT_MARK};
use crate::host::store::{RecordLook, RecordRow};
use crate::host::time::now_iso;
use crate::host::transcript::{self, Page, Record, Writer};
use crate::host_proto::*;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock, TryLockError, Weak};
use std::time::{Duration, Instant, SystemTime};

/// How long the record of an ended run is kept.
const KEPT_FOR: Duration = Duration::from_secs(30 * 24 * 60 * 60);
/// What the records may take together.
const KEPT_BYTES: u64 = 200 * 1024 * 1024;
/// What the switch has, in all, to see its removal end.
const OFF_WITHIN: Duration = Duration::from_secs(2);
/// After a pass that left something, when the switch asks for the next one.
const OFF_AGAIN: Duration = Duration::from_millis(100);

/// A message with more decoded bytes than this is a mark with none of its strings, before it waits anywhere.
const LONG: usize = 1 << 20;
/// What a waiting message costs beside its bytes, and each value of a call's input.
const PER_MESSAGE: usize = 256;
const PER_VALUE: usize = 32;
/// What may wait for one run's writer, and for all of them.
const RUN_WAITS: usize = 16 << 20;
const HOST_WAITS: usize = 64 << 20;
/// What an entry keeps of the agent's words, and of a call's input or result.
const TEXT_KEPT: usize = 64 << 10;
const CALL_KEPT: usize = 4 << 10;

/// The stop mark of a recorder. It only rises, in one step: both stopped ones drop what comes; only of the last do the writer and a pass
/// remove the files, so what a failed write left stays readable until the owner says otherwise.
const GOING: u8 = 0;
const STAY: u8 = 1;
const GO: u8 = 2;

/// What the writers share: who records now, and what waits for them.
#[derive(Default)]
pub(super) struct Records {
    /// The recorders registered: from right after the Execution is made until its end is written.
    live: Mutex<HashMap<String, Arc<Recorder>>>,
    /// One has left.
    gone: Condvar,
    /// The bytes waiting for every writer of the host.
    waiting: Arc<AtomicUsize>,
    /// The values a record is filtered with. None where no host token was handed over: then no word is written.
    known: OnceLock<Arc<Known>>,
}

impl Records {
    fn live(&self) -> MutexGuard<'_, HashMap<String, Arc<Recorder>>> {
        self.live.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// One run's recorder. It holds the Task machinery weakly, as the adapters' sinks do.
pub(super) struct Recorder {
    execution: String,
    tasks: Weak<Tasks>,
    mark: AtomicU8,
    /// The values could not be read.
    unread: AtomicBool,
    /// The bytes waiting for this run, and for the host.
    waiting: Arc<AtomicUsize>,
    host: Arc<AtomicUsize>,
    /// Messages dropped for want of room since one was let in.
    dropped: AtomicU64,
    /// The way to the writer's thread, made with the first message; `None` inside: the system gave no thread.
    line: OnceLock<Option<Sender<Msg>>>,
    /// The recorder's lock: the writer holds it for a write, a pass tries it.
    writer: Mutex<Option<Writer>>,
}

/// What a waiting message takes of the two budgets, given back when it is done with, however that is.
struct Cost {
    run: Arc<AtomicUsize>,
    host: Arc<AtomicUsize>,
    bytes: usize,
}

impl Drop for Cost {
    fn drop(&mut self) {
        self.run.fetch_sub(self.bytes, Ordering::SeqCst);
        self.host.fetch_sub(self.bytes, Ordering::SeqCst);
    }
}

/// What a writer is sent. `busy`: the messages dropped before this one.
enum Msg {
    Say { said: Said, denied: bool, at: String, busy: u64, _cost: Cost },
    /// `end`: the outcome and the exit code as the Execution has them; none where they could not be read. It is always let in.
    End { end: Option<(&'static str, Option<i32>)>, at: String, busy: u64 },
    /// Only wakes a writer that sleeps, so that it sees its mark. It costs nothing and is never written.
    Wake,
}

/// The values of a call's input, each of which takes room beside its bytes.
fn values(v: &Value) -> usize {
    let under = match v {
        Value::Array(list) => list.iter().map(values).fold(0, usize::saturating_add),
        Value::Object(map) => map.values().map(values).fold(0, usize::saturating_add),
        _ => 0,
    };
    under.saturating_add(1)
}

/// A mark the host writes in its own words.
fn gap(why: TranscriptWhy, count: Option<u64>, at: String) -> TranscriptEntry {
    TranscriptEntry { at, kind: TranscriptKind::Gap, why: Some(why), count, ..Default::default() }
}

/// The entry of what was said, every string of it through the filter: without one no string is taken.
fn entry_of(said: Said, denied: bool, filter: Option<&Filter>, at: String) -> TranscriptEntry {
    // an id or a name is cleaned whole: `Writer` cuts it, and a cut made here would take its middle out of a secret
    let whole = |s: Option<String>| Some(filter?.text(&s?, usize::MAX).text);
    let mut e = TranscriptEntry { at, sub: whole(said.sub), tool: whole(said.tool), call: whole(said.call), ..Default::default() };
    let words = match (denied, said.kind) {
        (true, _) => {
            e.kind = TranscriptKind::Denied;
            None
        }
        (_, SaidKind::Text) => filter.filter(|_| !said.text.is_empty()).map(|f| f.text(&said.text, TEXT_KEPT)),
        (_, SaidKind::Call) => {
            e.kind = TranscriptKind::Call;
            said.input.as_ref().zip(filter).map(|(input, f)| f.input(input, CALL_KEPT))
        }
        (_, SaidKind::Result) => {
            e.kind = TranscriptKind::Result;
            e.error = said.error;
            filter.map(|f| f.text(&said.text, CALL_KEPT))
        }
        (_, SaidKind::Picture) => {
            (e.kind, e.why, e.count) = (TranscriptKind::Gap, Some(TranscriptWhy::Picture), Some(said.count as u64));
            None
        }
        (_, SaidKind::LongLine) => {
            (e.kind, e.why) = (TranscriptKind::Gap, Some(TranscriptWhy::Long));
            None
        }
    };
    if let Some(cut) = words {
        (e.text, e.left, e.tail) = (Some(cut.text), (cut.left > 0).then_some(cut.left as u64), cut.tail);
    }
    e
}

impl Recorder {
    fn mark(&self) -> u8 {
        self.mark.load(Ordering::SeqCst)
    }

    /// A block of the conversation, on the adapter's thread.
    pub(super) fn said(self: &Arc<Self>, said: Said) {
        self.say(said, false);
    }

    /// A tool call that was refused.
    pub(super) fn denied(self: &Arc<Self>, tool: &str) {
        let mut said = Said::new(SaidKind::Call);
        said.tool = Some(tool.to_string());
        self.say(said, true);
    }

    fn say(self: &Arc<Self>, said: Said, denied: bool) {
        if self.mark() != GOING {
            return;
        }
        let long = || (Said::new(SaidKind::LongLine), false, PER_MESSAGE);
        let size = said.size();
        let bytes = if size > LONG { 0 } else { size.saturating_add(PER_MESSAGE).saturating_add(PER_VALUE.saturating_mul(said.input.as_ref().map_or(0, values))) };
        // over a whole run's budget it could never be let in, and `busy` would not be true of it
        let (said, denied, bytes) = if size > LONG || bytes > RUN_WAITS { long() } else { (said, denied, bytes) };
        let cost = Cost { run: self.waiting.clone(), host: self.host.clone(), bytes };
        let run = self.waiting.fetch_add(bytes, Ordering::SeqCst).saturating_add(bytes);
        let host = self.host.fetch_add(bytes, Ordering::SeqCst).saturating_add(bytes);
        if run > RUN_WAITS || host > HOST_WAITS {
            self.dropped.fetch_add(1, Ordering::SeqCst);
            return;
        }
        let Some(line) = self.line() else {
            self.mark.fetch_max(STAY, Ordering::SeqCst);
            return;
        };
        let busy = self.dropped.swap(0, Ordering::SeqCst);
        let _ = line.send(Msg::Say { said, denied, at: now_iso(), busy, _cost: cost });
    }

    fn line(self: &Arc<Self>) -> Option<&Sender<Msg>> {
        self.line
            .get_or_init(|| {
                let (send, receive) = channel();
                let me = Arc::downgrade(self);
                std::thread::Builder::new().name("transcript-writer".into()).spawn(move || writes(&me, receive)).is_ok().then_some(send)
            })
            .as_ref()
    }

    /// Stops the recorder from outside its writer. It takes no lock, waits for nothing and starts no thread.
    fn stop(&self, mark: u8) {
        self.mark.fetch_max(mark, Ordering::SeqCst);
        if let Some(Some(line)) = self.line.get() {
            let _ = line.send(Msg::Wake);
        }
    }

    /// The run is over. The writer writes the end and leaves the register; where there is none to do that, this does.
    fn end(self: &Arc<Self>, end: Option<(&'static str, Option<i32>)>) {
        // one stopped before its first message has nothing to write and needs no thread
        let line = if self.line.get().is_none() && self.mark() != GOING { None } else { self.line() };
        let sent = line.is_some_and(|l| l.send(Msg::End { end, at: now_iso(), busy: self.dropped.swap(0, Ordering::SeqCst) }).is_ok());
        if !sent && let Some(t) = self.tasks.upgrade() {
            if matches!(self.line.get(), Some(None)) {
                t.record_stops(self, RecordRow::Failed, STAY);
            }
            t.record_leave(&self.execution);
        }
    }

    /// The writer's look before it takes a message: not stopped, and at the first one the row says that a record is meant to be.
    fn begin(&self, began: &mut bool) -> bool {
        if self.mark() == GOING
            && !std::mem::replace(began, true)
            && let Some(t) = self.tasks.upgrade()
        {
            t.record_kept(self);
        }
        self.mark() == GOING
    }

    /// Writes one entry under the recorder's lock; and where the mark says the files are to go, before the write or after it, takes them.
    fn put(&self, t: &Tasks, entry: Option<TranscriptEntry>) {
        let mut writer = self.writer.lock().unwrap_or_else(|e| e.into_inner());
        // before the first file the row is read again: a switch or a removal may have come since the first message
        if let Some(entry) = entry
            && self.mark() == GOING
            && (writer.is_some() || t.record_kept(self))
        {
            let w = writer.get_or_insert_with(|| Writer::new(t.store.dir(), &self.execution));
            t.test_point("append");
            if w.append(entry).is_err() {
                t.test_point("failed");
                t.record_stops(self, RecordRow::Failed, STAY);
            }
        }
        // looked at after each write, a failed one too: a write that hung over an "off" leaves nothing
        if self.mark() == GO {
            *writer = None;
            let _ = transcript::remove(t.store.dir(), &self.execution);
        }
    }

    fn write_said(&self, run: &mut Option<known::Run>, began: &mut bool, said: Said, denied: bool, at: String, busy: u64) {
        if !self.begin(began) {
            return;
        }
        let mut filter = None;
        if !said.text.is_empty() || said.input.is_some() || said.tool.is_some() || said.call.is_some() || said.sub.is_some() {
            let Some((known, hooks)) = self.tasks.upgrade().map(|t| (t.records.known.get().cloned(), t.registry.secrets())) else { return };
            // the wait for the key store is under no lock, and holds no `Tasks`
            if let Some(t) = self.tasks.upgrade() {
                t.test_point("filter");
            }
            filter = known.and_then(|k| run.get_or_insert_with(|| k.run()).filter(&hooks));
            if filter.is_none() {
                if let Some(t) = self.tasks.upgrade() {
                    self.unread.store(true, Ordering::SeqCst);
                    t.record_stops(self, RecordRow::Unread, GO);
                    self.put(&t, None);
                }
                return;
            }
        }
        let gap = (busy > 0).then(|| gap(TranscriptWhy::Busy, Some(busy), at.clone()));
        let entry = entry_of(said, denied, filter.as_deref(), at);
        let Some(t) = self.tasks.upgrade() else { return };
        for entry in gap.into_iter().chain([entry]) {
            self.put(&t, Some(entry));
        }
    }

    fn write_end(&self, began: &mut bool, end: Option<(&'static str, Option<i32>)>, at: String, busy: u64) {
        // a row that did not take the reason would read `incomplete`: once more
        if self.unread.load(Ordering::SeqCst) && let Some(t) = self.tasks.upgrade() {
            let _ = t.store.transcript_row_leaves_kept(&self.execution, RecordRow::Unread);
        }
        if !self.begin(began) {
            return;
        }
        let Some(t) = self.tasks.upgrade() else { return };
        if busy > 0 {
            self.put(&t, Some(gap(TranscriptWhy::Busy, Some(busy), at.clone())));
        }
        if let Some((outcome, exit_code)) = end {
            self.put(&t, Some(TranscriptEntry { at, kind: TranscriptKind::End, outcome: Some(outcome.into()), exit_code, ..Default::default() }));
        }
    }
}

/// A writer's thread. It holds its recorder weakly between messages, so a run that is never ended does not keep it: with the recorder
/// gone the way here is closed.
fn writes(me: &Weak<Recorder>, from: Receiver<Msg>) {
    let (mut run, mut began) = (None, false);
    while let Ok(msg) = from.recv() {
        let Some(recorder) = me.upgrade() else { return };
        match msg {
            Msg::Wake => {}
            Msg::Say { said, denied, at, busy, _cost } => recorder.write_said(&mut run, &mut began, said, denied, at, busy),
            Msg::End { end, at, busy } => {
                recorder.write_end(&mut began, end, at, busy);
                drop(run);
                if let Some(t) = recorder.tasks.upgrade() {
                    t.record_leave(&recorder.execution);
                }
                return;
            }
        }
        // a stopped recorder needs no value any more, and those only it needed go at once
        if recorder.mark() != GOING {
            run = None;
        }
    }
}

/// Tests: a function called at a named point of a read or of a pass, to hold it there or to change something under it.
#[cfg(test)]
pub(super) type Hook = std::sync::Arc<dyn Fn(&'static str) + Send + Sync>;

/// What whoever asks for a pass shares with the one thread that makes them.
pub(super) struct Sweep {
    count: Mutex<Count>,
    done: Condvar,
    /// What the switch has to see its removal end: `OFF_WITHIN`; a test that only expects the end gives it more.
    pub(super) within: Mutex<Duration>,
    #[cfg(test)]
    pub(super) hook: Mutex<Option<Hook>>,
}

impl Default for Sweep {
    fn default() -> Sweep {
        Sweep {
            count: Mutex::default(),
            done: Condvar::new(),
            within: Mutex::new(OFF_WITHIN),
            #[cfg(test)]
            hook: Mutex::default(),
        }
    }
}

/// Held for no more than the counting.
#[derive(Default)]
struct Count {
    /// Passes asked for, ever.
    asked: u64,
    /// The thread goes.
    going: bool,
    /// `asked` as it was when the last pass that ended began.
    began: u64,
    /// What that pass left.
    left: u64,
    #[cfg(test)]
    threads: u64,
}

impl Sweep {
    fn count(&self) -> MutexGuard<'_, Count> {
        self.count.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Tests: waits until a pass that began at the `ask`th asking or later has ended, and answers what the last one left.
    #[cfg(test)]
    pub(super) fn wait_for(&self, ask: u64) -> u64 {
        let (c, t) = self.done.wait_timeout_while(self.count(), Duration::from_secs(20), |c| c.began < ask).unwrap();
        assert!(!t.timed_out(), "no pass for asking {ask} ended: asked {}, began {}", c.asked, c.began);
        c.left
    }

    /// Tests: (passes asked for, threads ever made, a thread goes).
    #[cfg(test)]
    pub(super) fn counted(&self) -> (u64, u64, bool) {
        let c = self.count();
        (c.asked, c.threads, c.going)
    }
}

/// The sweep's thread: a pass, and one more while somebody asked since the last one began, since it may have read its rows before their
/// change. One disk that hangs holds this thread and no other. It holds the Task machinery weakly, as the adapters' sinks do.
fn sweeps(me: Weak<Tasks>) {
    while let Some(t) = me.upgrade() {
        let began = t.sweep.count().asked;
        let left = t.sweep_pass();
        let mut c = t.sweep.count();
        c.began = began;
        c.left = left;
        c.going = c.asked > began;
        t.sweep.done.notify_all();
        if !c.going {
            break;
        }
    }
}

fn said(state: TranscriptState, reason: Option<TranscriptReason>, page: Option<&Page>) -> TranscriptOk {
    TranscriptOk { state, reason, entries: page.map(|p| p.entries.clone()).unwrap_or_default(), next: page.and_then(|p| p.next) }
}

fn none(reason: TranscriptReason) -> TranscriptOk {
    said(TranscriptState::None, Some(reason), None)
}

/// The table of D6: the first line that fits. `page` is what the files said, `None` where they were not read or could not be. No answer: the
/// row says a record and the read failed. The flag: the row is to be read again before this is the answer, since a removal between the first
/// look and the files leaves a page like that of a damaged record.
fn table(row: Option<RecordRow>, going: bool, page: Option<&Page>) -> (Option<TranscriptOk>, bool) {
    let without = |reason| (Some(none(reason)), false);
    match row {
        None => without(TranscriptReason::Older),
        Some(RecordRow::Off) => without(TranscriptReason::Off),
        Some(RecordRow::Runtime) => without(TranscriptReason::Runtime),
        Some(RecordRow::Unread) => without(TranscriptReason::SecretsUnread),
        Some(RecordRow::Removed) => without(TranscriptReason::Removed),
        Some(RecordRow::Kept) => match page {
            None => (None, true),
            Some(p) if p.ended && !p.damaged => (Some(said(TranscriptState::Kept, None, page)), false),
            Some(_) if going => (Some(said(TranscriptState::Going, None, page)), false),
            Some(_) => (Some(said(TranscriptState::Incomplete, None, page)), true),
        },
        Some(RecordRow::Failed) => match page.filter(|p| p.any) {
            None => (Some(none(TranscriptReason::WriteFailed)), true),
            // also while the run goes: the record has stopped
            Some(_) => (Some(said(TranscriptState::Incomplete, None, page)), true),
        },
    }
}

/// `None`: nothing of the text is left. A text that was cut loses the word before the mark first.
pub(super) fn text_out(filter: &Filter, text: &str) -> Option<String> {
    let text = filter.tail(&drop_cut_words(text), 0);
    let left = text.strip_suffix(CUT_MARK).unwrap_or(&text);
    (!left.trim().is_empty()).then_some(text)
}

impl Tasks {
    /// Tests stop here; nothing in the app.
    pub(super) fn test_point(&self, _point: &'static str) {
        #[cfg(test)]
        {
            let hook = self.sweep.hook.lock().unwrap().clone();
            if let Some(hook) = hook {
                hook(_point);
            }
        }
    }

    /// The host's own token, one of the values records are filtered with (D4), handed over once before a run can start. Without it no
    /// word of a run is written, so whatever is made without a host never asks a key store.
    pub(in crate::host) fn records_token(&self, token: &str) {
        let me = self.me.clone();
        let _ = self.records.known.set(Known::new(self.store.dir(), token, move || {
            let t = me.upgrade().ok_or(known::Unread)?;
            // a list that cannot be read is not a shorter list
            let monitors: Vec<HostMonitor> = t.store.monitors().map_err(|_| known::Unread)?.into_iter().map(|(m, _)| m).collect();
            let names = t.store.token_names().map_err(|_| known::Unread)?;
            known::gather(t.store.dir(), &monitors, &names, &|| t.audit.peek(&t.store))
        }));
    }

    /// A hold of its own on the values records are filtered with, for what is judged outside a run's record (V4-1, the commands of a check
    /// list). `None`: no host token was handed over.
    pub(super) fn records_run(&self) -> Option<known::Run> {
        self.records.known.get().map(Known::run)
    }

    /// A short text as it goes to the phone page, the phone's chat and the local API: through the filter of a run's record. `None` with no
    /// filter, or with nothing left. One for each answer, taken with no lock held: it may wait for the key store.
    pub(super) fn texts_out(&self) -> impl Fn(&str) -> Option<String> {
        let filter = self.filter_out();
        move |t| filter.as_deref().and_then(|f| text_out(f, t))
    }

    /// The filter itself, for a caller that must tell "no filter" from "nothing left". Taken with no lock held: it may wait for the key store.
    pub(super) fn filter_out(&self) -> Option<Arc<Filter>> {
        self.records_run().and_then(|mut r| r.filter(&self.registry.secrets()))
    }

    /// `texts_out` for the title of a Task: its id where there is no text.
    pub(super) fn titles_out(&self) -> impl Fn(&Task) -> String {
        let out = self.texts_out();
        move |t| out(&t.title).unwrap_or_else(|| t.id.clone())
    }

    /// Tests of another module: the reading of the values is `read`, so that no key store is asked.
    #[cfg(test)]
    pub(in crate::host) fn records_knows(&self, read: impl Fn() -> Result<known::Values, known::Unread> + Send + Sync + 'static) {
        assert!(self.records.known.set(Known::new(self.store.dir(), "the-token-of-a-test-host", read)).is_ok());
    }

    /// Registers the recorder of a run that was just made.
    pub(super) fn record_begin(&self, execution: &str) -> Arc<Recorder> {
        let recorder = Arc::new(Recorder {
            execution: execution.to_string(),
            tasks: self.me.clone(),
            mark: AtomicU8::new(GOING),
            unread: AtomicBool::new(false),
            waiting: Arc::default(),
            host: self.records.waiting.clone(),
            dropped: AtomicU64::new(0),
            line: OnceLock::new(),
            writer: Mutex::new(None),
        });
        self.records.live().insert(execution.to_string(), recorder.clone());
        recorder
    }

    /// The run is over: its recorder is told how, as the Execution has it, which for a proposal is not what the adapter said.
    pub(super) fn record_end(&self, recorder: &Arc<Recorder>) {
        let ran = self.store.execution_get(&recorder.execution).ok().flatten();
        recorder.end(ran.and_then(|e| e.outcome.map(|o| (o.as_str(), e.exit_code))));
    }

    fn record_leave(&self, execution: &str) {
        self.records.live().remove(execution);
        self.records.gone.notify_all();
        self.sweep_ask();
    }

    /// Waits until no recorder is registered, for at most `most`: what a host that stops gives its writers.
    pub(super) fn records_wait(&self, most: Duration) {
        self.test_point("records-wait");
        let _ = self.records.gone.wait_timeout_while(self.records.live(), most, |live| !live.is_empty());
    }

    /// The row still says that a record is meant to be. Where it says otherwise the recorder stops and its files go; a row that cannot be
    /// read is not `kept`.
    fn record_kept(&self, recorder: &Recorder) -> bool {
        match self.store.transcript_looks(&[&recorder.execution]) {
            Ok(looks) if looks.first().and_then(Option::as_ref).is_some_and(|l| l.row == Some(RecordRow::Kept)) => true,
            Ok(_) => {
                recorder.mark.fetch_max(GO, Ordering::SeqCst);
                false
            }
            Err(_) => {
                self.record_stops(recorder, RecordRow::Failed, STAY);
                false
            }
        }
    }

    /// The writer's own stop: the row leaves `kept`, which changes nothing where the switch or a pass has spoken, and the mark rises.
    fn record_stops(&self, recorder: &Recorder, to: RecordRow, mark: u8) {
        let _ = self.store.transcript_row_leaves_kept(&recorder.execution, to);
        recorder.mark.fetch_max(mark, Ordering::SeqCst);
    }

    /// Asks for a pass of the sweep and answers the number of this asking. It counts and, where no sweep goes, makes its thread: no disk is
    /// touched, and nobody waits.
    pub(super) fn sweep_ask(&self) -> u64 {
        let mut c = self.sweep.count();
        c.asked = c.asked.saturating_add(1);
        if !c.going {
            let me = self.me.clone();
            // with no thread, the next one to ask makes it
            c.going = std::thread::Builder::new().name("transcripts-sweep".into()).spawn(move || sweeps(me)).is_ok();
            #[cfg(test)]
            {
                c.threads += u64::from(c.going);
            }
        }
        c.asked
    }

    /// One pass (D7). Answers the number of records of which something stayed, and 1 where it could not look.
    fn sweep_pass(&self) -> u64 {
        // a link or a file in place of the folder, or one the owner closed: no row changes, since `removed` would not be true
        let Ok(records) = transcript::list(self.store.dir()) else { return 1 };
        // the rows after the list, so a run made meanwhile is not in it; an error is never "no row", which would remove good records
        let ids: Vec<&str> = records.iter().map(|r| r.execution.as_str()).collect();
        let Ok(looks) = self.store.transcript_looks(&ids) else { return 1 };
        // after the list: a recorder is registered before it makes a file, so one of a listed file that is not here has ended
        let live = self.records.live().clone();
        self.test_point("rows");
        let (mut left, mut sum) = (0u64, 0u64);
        let mut ended: Vec<(&Record, String)> = Vec::new();
        for (record, look) in records.iter().zip(looks) {
            let own = live.get(&record.execution);
            // its files are to go: the walk of the recorders below takes them
            if own.is_some_and(|r| r.mark() == GO) {
                continue;
            }
            match look {
                Some(RecordLook { ended: over, at, row: Some(RecordRow::Kept | RecordRow::Failed), .. }) => {
                    let over = over && own.is_none();
                    // larger than this host writes one: it goes first and counts for nothing, a live one after its end
                    if over && record.over_bound() {
                        left = left.saturating_add(self.sweep_take(record));
                    } else if !record.over_bound() {
                        sum = sum.saturating_add(record.bytes);
                        if over {
                            ended.push((record, at));
                        }
                    }
                }
                _ => left = left.saturating_add(own.map_or_else(|| self.sweep_unlink(record), |r| self.sweep_held(r))),
            }
        }
        // listed or not: a writer in its first write, or changing to a new file, would else be neither removed nor counted
        for recorder in live.values().filter(|r| r.mark() == GO) {
            left = left.saturating_add(self.sweep_held(recorder));
        }
        // the oldest ended first: those past their days, then as many as bring the rest under the bound
        ended.sort_by(|a, b| a.1.cmp(&b.1));
        let old = crate::host::time::iso(SystemTime::now().checked_sub(KEPT_FOR).unwrap_or(SystemTime::UNIX_EPOCH));
        for (record, at) in ended {
            if at >= old && sum <= KEPT_BYTES {
                break;
            }
            sum = sum.saturating_sub(record.bytes);
            left = left.saturating_add(self.sweep_take(record));
        }
        let _ = self.store.transcript_rows_of_gone_delete();
        left
    }

    /// An ended run's record goes for its size or its age: its row says so first, so a file that stays goes at the next pass. A row that
    /// cannot be changed keeps its files.
    fn sweep_take(&self, record: &Record) -> u64 {
        match self.store.transcript_remove_row(&record.execution) {
            Ok(()) => self.sweep_unlink(record),
            Err(_) => 1,
        }
    }

    /// A live record that is to go. Its lock is never waited for: a writer that holds it removes its files itself.
    fn sweep_held(&self, recorder: &Recorder) -> u64 {
        let mut writer = match recorder.writer.try_lock() {
            Ok(writer) => writer,
            Err(TryLockError::Poisoned(e)) => e.into_inner(),
            Err(TryLockError::WouldBlock) => return 1,
        };
        *writer = None;
        self.test_point("unlink");
        u64::from(transcript::remove(self.store.dir(), &recorder.execution) > 0)
    }

    fn sweep_unlink(&self, record: &Record) -> u64 {
        self.test_point("unlink");
        u64::from(record.remove(self.store.dir()) > 0)
    }

    fn record_look(&self, execution: &str) -> Result<RecordLook, ErrorBody> {
        self.store.transcript_looks(&[execution]).map_err(from_store)?.pop().flatten().ok_or_else(|| err(ErrorCode::NotFound, crate::lang::tr("không có lần chạy này", "there is no such run")))
    }

    /// `transcript.get`: a page of the record of one headless run, or why there is none.
    pub fn transcript_get(&self, a: &TranscriptGet) -> Result<TranscriptOk, ErrorBody> {
        let Some(after) = a.after() else {
            return Err(err(ErrorCode::InvalidArgs, crate::lang::tr("`after` là một số nguyên từ 0", "`after` is a whole number from 0")));
        };
        let look = self.record_look(&a.execution)?;
        if !look.headless {
            return Ok(none(TranscriptReason::NotHeadless));
        }
        // going: not ended, or its writer may still write. Asked before the files are read, or an end written meanwhile would be missed
        let going = !look.ended || self.records.live().contains_key(&a.execution);
        self.test_point("read");
        let page = match look.row {
            Some(RecordRow::Kept | RecordRow::Failed) => transcript::read(self.store.dir(), &a.execution, after).ok(),
            _ => None,
        };
        let (mut answer, again) = table(look.row, going, page.as_ref());
        if again {
            // once is enough: a removal writes the row before it unlinks, or follows the Execution, which does not come back
            self.test_point("again");
            let now = self.record_look(&a.execution)?;
            if now.row != look.row {
                answer = table(now.row, going, page.as_ref()).0;
            }
        }
        answer.ok_or_else(|| err(ErrorCode::Internal, crate::lang::tr("không đọc được bản ghi của lần chạy này", "the record of this run cannot be read")))
    }

    /// `transcript.keep` (D8): absent reads. Off turns every row that says a record to `removed` with the setting, asks for a pass and waits
    /// for it; the switch removes nothing itself. The event log hears of a change only, and there is no audit row: turning records off must
    /// not depend on the audit key.
    pub fn transcript_keep(&self, a: &TranscriptKeep, by: &ItemDecider) -> Result<TranscriptKeepOk, ErrorBody> {
        let Some(asked) = a.asked() else {
            return Err(err(ErrorCode::InvalidArgs, crate::lang::tr("`keep` là true hoặc false", "`keep` is true or false")));
        };
        let Some(keep) = asked else {
            return Ok(TranscriptKeepOk { keep: self.store.transcript_keep().map_err(from_store)?, left: None });
        };
        if self.store.transcript_keep_set(keep).map_err(from_store)? {
            let _ = self.log.append(None, "transcripts.set", json!({ "keep": keep, "by": by.id() }));
        }
        if !keep {
            // every registered recorder, one that has already failed too; then the pass, which tries what they hold
            for recorder in self.records.live().values() {
                recorder.stop(GO);
            }
        }
        let left = if keep { 0 } else { self.sweep_seen() };
        Ok(TranscriptKeepOk { keep, left: (left > 0).then_some(left) })
    }

    /// Asks for a pass and waits at most `Sweep::within` for one that began after that: what it left, and 1 where none ended in time. A pass
    /// that left something while there is time is asked for again.
    fn sweep_seen(&self) -> u64 {
        let from = Instant::now();
        let within = *self.sweep.within.lock().unwrap_or_else(|e| e.into_inner());
        let mut seen = 1;
        let mut mine = self.sweep_ask();
        let mut c = self.sweep.count();
        loop {
            let rest = within.saturating_sub(from.elapsed());
            if c.began >= mine {
                seen = c.left;
                if seen == 0 || rest <= OFF_AGAIN {
                    return seen;
                }
                drop(c);
                std::thread::sleep(OFF_AGAIN);
                mine = self.sweep_ask();
                c = self.sweep.count();
            } else if rest.is_zero() {
                return seen;
            } else {
                c = self.sweep.done.wait_timeout(c, rest).unwrap_or_else(|e| e.into_inner()).0;
            }
        }
    }
}

#[cfg(test)]
#[path = "transcripts_tests.rs"]
mod tests;
