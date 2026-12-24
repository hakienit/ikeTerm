//! The records of headless runs: read, removed and switched off (V3-6, R5a). The records are made with `transcript::Writer` and the rows by SQL:
//! the app does neither yet.
use super::*;
use crate::host::audit::scan::production_all;
use crate::host::eventlog::EventLog;
use crate::host::store::{Decider, NewRun, Store};
use crate::host::transcript::{Writer, DIR};
use crate::host::{Host, NoObserver, RING_BYTES};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Arc;

struct Rig {
    t: Arc<Tasks>,
    log: Arc<EventLog>,
    d: PathBuf,
}

impl Drop for Rig {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.d);
    }
}

fn tasks_over(d: &std::path::Path) -> (Arc<Tasks>, Arc<EventLog>) {
    let log = EventLog::open(&d.join("events"), 1).unwrap();
    (Tasks::new(Store::open(d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES))), log)
}

fn rig(name: &str) -> Rig {
    let d = std::env::temp_dir().join(format!("ikeTerm-records-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let (t, log) = tasks_over(&d);
    Rig { t, log, d }
}

fn by() -> ItemDecider {
    ItemDecider::from_proven_key("a-desktop-key")
}

/// A time `days` before now.
fn ago(days: u64) -> String {
    crate::host::time::iso(SystemTime::now() - Duration::from_secs(days * 24 * 60 * 60))
}

impl Rig {
    fn sql(&self, sql: &str) {
        self.t.store.conn_for_tests().execute_batch(sql).unwrap();
    }

    /// A Task and its one going Execution.
    fn execution(&self, mode: RunMode) -> String {
        let new = NewTask { title: "a run".into(), prompt: "do it".into(), cwd: "/tmp/repo".into(), repo: None, legacy: None, grant: None };
        let task = self.t.store.task_create(&new, &Decider::desktop()).unwrap().id;
        self.t.store.execution_create_as(&task, "", "fake", mode, None, None, None, None).unwrap().id
    }

    /// A headless run whose row says `state`; `ended`: days ago, `None` while it goes.
    fn run(&self, state: Option<&str>, ended: Option<u64>) -> String {
        let id = self.execution(RunMode::Headless);
        if let Some(state) = state {
            self.row(&id, state);
        }
        if let Some(days) = ended {
            self.end(&id, &ago(days));
        }
        id
    }

    fn row(&self, id: &str, state: &str) {
        self.sql(&format!("INSERT OR REPLACE INTO transcripts (execution_id, state) VALUES ('{id}', '{state}')"));
    }

    fn end(&self, id: &str, at: &str) {
        self.sql(&format!("UPDATE executions SET observed = 'exited', ended_at = '{at}' WHERE id = '{id}'"));
    }

    fn state(&self, id: &str) -> Option<String> {
        let c = self.t.store.conn_for_tests();
        let mut st = c.prepare("SELECT state FROM transcripts WHERE execution_id = ?1").unwrap();
        st.query_map([id], |r| r.get(0)).unwrap().next().map(Result::unwrap)
    }

    fn count(&self, table: &str) -> i64 {
        self.t.store.conn_for_tests().query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0)).unwrap()
    }

    fn folder(&self) -> PathBuf {
        self.d.join(DIR)
    }

    fn file(&self, id: &str, k: u32) -> PathBuf {
        self.folder().join(format!("{id}.{k}.jsonl"))
    }

    /// Entries of text, and the end where `end`.
    fn write(&self, id: &str, texts: &[&str], end: bool) {
        let mut w = Writer::new(&self.d, id);
        for text in texts {
            w.append(TranscriptEntry { at: "at".into(), text: Some((*text).into()), ..Default::default() }).unwrap();
        }
        if end {
            w.append(TranscriptEntry { at: "at".into(), kind: TranscriptKind::End, outcome: Some("succeeded".into()), ..Default::default() }).unwrap();
        }
    }

    /// A record file of a set length (sparse: nothing is written).
    fn sized(&self, id: &str, len: u64) {
        std::fs::create_dir_all(self.folder()).unwrap();
        std::fs::File::create(self.file(id, 0)).unwrap().set_len(len).unwrap();
    }

    fn names(&self) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(self.folder()).map(|all| all.map(|e| e.unwrap().file_name().into_string().unwrap()).collect()).unwrap_or_default();
        names.sort();
        names
    }

    fn get(&self, id: &str) -> Result<TranscriptOk, ErrorBody> {
        self.t.transcript_get(&TranscriptGet { execution: id.into(), after: None })
    }

    fn says(&self, id: &str) -> (TranscriptState, Option<TranscriptReason>, usize) {
        let ok = self.get(id).unwrap();
        (ok.state, ok.reason, ok.entries.len())
    }

    fn keep(&self, keep: Option<bool>) -> TranscriptKeepOk {
        self.t.transcript_keep(&TranscriptKeep { keep: keep.map(serde_json::Value::Bool) }, &by()).unwrap()
    }

    /// One pass asked for and waited for: what it left.
    fn pass(&self) -> u64 {
        let ask = self.t.sweep_ask();
        self.t.sweep.wait_for(ask)
    }

    fn hook(&self, hook: impl Fn(&'static str) + Send + Sync + 'static) {
        *self.t.sweep.hook.lock().unwrap() = Some(Arc::new(hook));
    }

    fn events(&self, kind: &str) -> Vec<serde_json::Value> {
        self.log.tail(0, 1000).into_iter().filter(|e| e["type"] == kind).map(|e| e["data"].clone()).collect()
    }
}

/// How long a holder holds at most: what returns well before it did not wait for what is held.
const HELD: Duration = Duration::from_secs(30);

/// Holds whoever reaches the `nth` call of `point` until `let_go`; `reached` says that it is there.
struct Held {
    reached: Receiver<()>,
    let_go: Sender<()>,
}

fn holder(point: &'static str, nth: usize) -> (Held, impl Fn(&'static str) + Send + Sync) {
    let ((there, reached), (let_go, wait)) = (channel(), channel::<()>());
    let (seen, wait) = (AtomicUsize::new(0), std::sync::Mutex::new(wait));
    let hook = move |p: &'static str| {
        if p == point && seen.fetch_add(1, Ordering::SeqCst) == nth {
            there.send(()).unwrap();
            let _ = wait.lock().unwrap().recv_timeout(HELD);
        }
    };
    (Held { reached, let_go }, hook)
}

impl Held {
    fn wait(&self) {
        self.reached.recv_timeout(Duration::from_secs(20)).expect("the held point is reached");
    }
}

// ============================ D6: what a read answers ============================

use TranscriptReason as Why;
use TranscriptState as S;

#[test]
fn a_run_that_is_not_there_or_not_headless_or_has_no_files_to_read_says_why() {
    let r = rig("why");
    assert_eq!(r.get("ex-0000").unwrap_err().code, ErrorCode::NotFound);
    let terminal = r.execution(RunMode::Terminal);
    r.row(&terminal, "kept");
    r.write(&terminal, &["x"], true);
    assert_eq!(r.says(&terminal), (S::None, Some(Why::NotHeadless), 0));
    // whatever lies there, these rows are answered without a read
    for (row, why) in [(None, Why::Older), (Some("off"), Why::Off), (Some("runtime"), Why::Runtime), (Some("unread"), Why::SecretsUnread), (Some("removed"), Why::Removed)] {
        let id = r.run(row, Some(0));
        r.write(&id, &["x"], true);
        assert_eq!(r.says(&id), (S::None, Some(why), 0), "{row:?}");
    }
    for bad in [serde_json::json!(-1), serde_json::json!(1.5), serde_json::json!("2"), serde_json::Value::Null] {
        let e = r.t.transcript_get(&TranscriptGet { execution: terminal.clone(), after: Some(bad.clone()) }).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "{bad}");
    }
}

#[test]
fn a_kept_record_is_kept_going_or_incomplete_by_its_end_and_its_run() {
    let r = rig("kept");
    let going = r.run(Some("kept"), None);
    assert_eq!(r.says(&going), (S::Going, None, 0), "a run that said nothing yet");
    r.write(&going, &["a", "b"], false);
    assert_eq!(r.says(&going), (S::Going, None, 2));
    // the end is written while the run is still going: it is kept
    let ending = r.run(Some("kept"), None);
    r.write(&ending, &["a"], true);
    assert_eq!(r.says(&ending), (S::Kept, None, 2));
    let ended = r.run(Some("kept"), Some(0));
    assert_eq!(r.says(&ended), (S::Incomplete, None, 0), "no file at all");
    r.write(&ended, &["a"], false);
    assert_eq!(r.says(&ended), (S::Incomplete, None, 1), "no end");
    // damaged, with an end: file 0 is gone and a later one is there
    let torn = r.run(Some("kept"), Some(0));
    r.write(&torn, &["a"], true);
    std::fs::rename(r.file(&torn, 0), r.file(&torn, 1)).unwrap();
    assert_eq!(r.says(&torn), (S::Incomplete, None, 2));
    r.sql(&format!("UPDATE executions SET observed = 'running', ended_at = NULL WHERE id = '{torn}'"));
    assert_eq!(r.says(&torn).0, S::Going, "damaged while it goes");
}

#[test]
fn a_record_that_cannot_be_read_is_internal_when_kept_and_write_failed_when_failed() {
    let r = rig("unreadable");
    let (kept, failed) = (r.run(Some("kept"), Some(0)), r.run(Some("failed"), Some(0)));
    std::fs::write(r.folder(), "a file where the folder should be").unwrap();
    let e = r.get(&kept).unwrap_err();
    assert_eq!(e.code, ErrorCode::Internal);
    assert!(!e.message.contains(DIR), "no words from the host: {}", e.message);
    assert_eq!(r.says(&failed), (S::None, Some(Why::WriteFailed), 0));
    #[cfg(unix)]
    {
        std::fs::remove_file(r.folder()).unwrap();
        let elsewhere = r.d.join("elsewhere");
        std::fs::create_dir(&elsewhere).unwrap();
        std::os::unix::fs::symlink(&elsewhere, r.folder()).unwrap();
        assert_eq!(r.get(&kept).unwrap_err().code, ErrorCode::Internal, "a folder that is a link");
        // a link as file 0 is not followed: the record lost its start
        std::fs::remove_file(r.folder()).unwrap();
        std::fs::create_dir(r.folder()).unwrap();
        r.write(&failed, &["secret of another file"], true);
        std::fs::rename(r.file(&failed, 0), elsewhere.join("real")).unwrap();
        std::os::unix::fs::symlink(elsewhere.join("real"), r.file(&kept, 0)).unwrap();
        assert_eq!(r.says(&kept), (S::Incomplete, None, 0));
    }
}

#[test]
fn a_failed_record_says_write_failed_with_nothing_and_incomplete_with_what_it_has() {
    let r = rig("failed");
    let (going, ended) = (r.run(Some("failed"), None), r.run(Some("failed"), Some(0)));
    assert_eq!(r.says(&going), (S::None, Some(Why::WriteFailed), 0));
    r.write(&going, &["a"], false);
    assert_eq!(r.says(&going), (S::Incomplete, None, 1), "also while the run goes: the record has stopped");
    r.write(&ended, &["a"], true);
    assert_eq!(r.says(&ended), (S::Incomplete, None, 2), "even with an end");
}

#[test]
fn a_page_stays_under_the_frame_and_after_begins_the_next() {
    let r = rig("pages");
    let id = r.run(Some("kept"), Some(0));
    let big = "\u{1}".repeat(30 * 1024);
    r.write(&id, &[&big, &big, &big, &big, &big], true);
    let first = r.get(&id).unwrap();
    assert!(serde_json::to_vec(&first).unwrap().len() < crate::host_proto::MAX_FRAME);
    let next = first.next.expect("there is more");
    assert_eq!((first.state, first.entries.last().unwrap().n), (S::Kept, next));
    let rest = r.t.transcript_get(&TranscriptGet { execution: id.clone(), after: Some(next.into()) }).unwrap();
    assert_eq!((rest.state, rest.entries.first().unwrap().n, rest.entries.last().unwrap().kind), (S::Kept, next + 1, TranscriptKind::End), "every page says the same state");
}

#[test]
fn a_removal_between_the_first_look_and_the_answer_is_removed_never_incomplete() {
    for point in ["read", "again"] {
        let r = rig(&format!("raced-{point}"));
        let id = r.run(Some("kept"), Some(0));
        r.write(&id, &["a"], false);
        let (t, file, run) = (Arc::downgrade(&r.t), r.file(&id, 0), id.clone());
        r.hook(move |p| {
            if p == "read" {
                std::fs::remove_file(&file).unwrap();
            }
            if p == point {
                t.upgrade().unwrap().store.transcript_remove_row(&run).unwrap();
            }
        });
        assert_eq!(r.says(&id), (S::None, Some(Why::Removed), 0), "held at {point}");
    }
    // a failed one as well, and a run whose Execution went with it is not found
    let r = rig("raced-gone");
    let (failed, gone) = (r.run(Some("failed"), Some(0)), r.run(Some("kept"), Some(0)));
    let (t, run) = (Arc::downgrade(&r.t), failed.clone());
    r.hook(move |p| {
        if p == "again" {
            t.upgrade().unwrap().store.transcript_remove_row(&run).unwrap();
        }
    });
    assert_eq!(r.says(&failed), (S::None, Some(Why::Removed), 0));
    let (t, run) = (Arc::downgrade(&r.t), gone.clone());
    r.hook(move |p| {
        if p == "again" {
            t.upgrade().unwrap().store.conn_for_tests().execute("DELETE FROM executions WHERE id = ?1", [&run]).unwrap();
        }
    });
    assert_eq!(r.get(&gone).unwrap_err().code, ErrorCode::NotFound);
}

// ============================ D7: the sweep ============================

#[test]
fn at_the_start_of_the_host_records_of_no_row_that_holds_them_go_and_other_names_stay() {
    let r = rig("orphans");
    let held: Vec<String> = [Some("kept"), Some("failed")].map(|row| r.run(row, Some(1))).to_vec();
    let dropped: Vec<String> = [None, Some("off"), Some("runtime"), Some("unread"), Some("removed")].map(|row| r.run(row, None)).to_vec();
    for id in held.iter().chain(&dropped) {
        r.write(id, &["a"], true);
    }
    r.write("ex-0abc", &["no such run"], true);
    for other in ["notes.txt", "ex-zz.0.jsonl", "ex-1.jsonl"] {
        std::fs::write(r.folder().join(other), "x").unwrap();
    }
    #[cfg(unix)]
    {
        std::fs::write(r.d.join("victim"), "stays").unwrap();
        std::os::unix::fs::symlink(r.d.join("victim"), r.file("ex-0def", 0)).unwrap();
    }
    r.sql("INSERT INTO transcripts VALUES ('ex-99', 'kept')");
    r.t.reconcile();
    let (asked, ..) = r.t.sweep.counted();
    assert!(asked > 0, "the start of the host asks for a sweep");
    assert_eq!(r.t.sweep.wait_for(asked), 0);
    // `reconcile` ended the runs that were going; none of them is past its days
    let mut want: Vec<String> = held.iter().map(|id| format!("{id}.0.jsonl")).chain(["notes.txt", "ex-zz.0.jsonl", "ex-1.jsonl"].map(String::from)).collect();
    want.sort();
    assert_eq!(r.names(), want);
    #[cfg(unix)]
    assert_eq!(std::fs::read_to_string(r.d.join("victim")).unwrap(), "stays", "a link is never followed");
    assert_eq!(r.state("ex-99"), None, "the row of a run that is gone is deleted");
    assert_eq!(r.state(&dropped[1]).as_deref(), Some("off"), "a row keeps its reason");
    assert_eq!(r.state(&held[0]).as_deref(), Some("kept"));
}

#[test]
fn a_record_goes_thirty_days_after_its_run_ended_and_a_going_one_stays() {
    let r = rig("age");
    let (old, young, going) = (r.run(Some("kept"), Some(31)), r.run(Some("failed"), Some(29)), r.run(Some("kept"), None));
    let lost = r.run(Some("kept"), None);
    r.sql(&format!("UPDATE executions SET started_at = '{}' WHERE id IN ('{going}', '{lost}')", ago(40)));
    r.sql(&format!("UPDATE executions SET observed = 'lost', ended_at = NULL WHERE id = '{lost}'"));
    for id in [&old, &young, &going, &lost] {
        r.write(id, &["a"], true);
    }
    assert_eq!(r.pass(), 0);
    assert_eq!([&old, &young, &going, &lost].map(|id| r.state(id).unwrap()), ["removed", "failed", "kept", "removed"].map(String::from), "`started_at` where there is no `ended_at`");
    assert_eq!(r.names().len(), 2);
    assert_eq!(r.says(&old), (S::None, Some(Why::Removed), 0));
}

#[test]
fn over_two_hundred_mib_the_oldest_ended_go_and_a_record_larger_than_one_goes_first_and_counts_for_nothing() {
    const MIB: u64 = 1024 * 1024;
    let r = rig("size");
    // the oldest of all is going
    let going = r.run(Some("kept"), None);
    r.sql(&format!("UPDATE executions SET started_at = '{}' WHERE id = '{going}'", ago(20)));
    r.sized(&going, MIB);
    let ended: Vec<String> = (0..201)
        .map(|i| {
            let id = r.run(Some("kept"), None);
            r.end(&id, &format!("{}T{:02}:{:02}:00Z", &ago(3)[..10], i / 60, i % 60));
            r.sized(&id, MIB);
            id
        })
        .collect();
    // the youngest, and larger than this host writes one
    let forged = r.run(Some("kept"), Some(0));
    r.sized(&forged, MIB + 1);
    let large_and_going = r.run(Some("kept"), None);
    r.sized(&large_and_going, MIB + 1);
    assert_eq!(r.pass(), 0);
    assert_eq!(r.state(&forged).as_deref(), Some("removed"));
    assert!(!r.file(&forged, 0).exists());
    let removed: Vec<usize> = (0..ended.len()).filter(|&i| r.state(&ended[i]).as_deref() == Some("removed")).collect();
    assert_eq!(removed, [0, 1], "202 MiB with the going one in the sum, the large ones not");
    assert_eq!((r.state(&going).as_deref(), r.file(&going, 0).exists()), (Some("kept"), true));
    assert_eq!(r.state(&large_and_going).as_deref(), Some("kept"), "a large one that goes stays until its end");
}

#[test]
fn a_folder_that_cannot_be_looked_into_changes_no_row_and_off_answers_one_left() {
    let r = rig("closed");
    let old = r.run(Some("kept"), Some(31));
    let target = r.d.join("target");
    std::fs::create_dir(&target).unwrap();
    std::fs::write(target.join(format!("{old}.0.jsonl")), "not ours").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&target, r.folder()).unwrap();
    #[cfg(not(unix))]
    std::fs::write(r.folder(), "a file").unwrap();
    assert_eq!(r.pass(), 1);
    assert_eq!(r.state(&old).as_deref(), Some("kept"), "`removed` would not be true");
    assert_eq!(r.keep(Some(false)), TranscriptKeepOk { keep: false, left: Some(1) });
    assert_eq!(std::fs::read_to_string(target.join(format!("{old}.0.jsonl"))).unwrap(), "not ours");
    std::fs::remove_file(r.folder()).unwrap();
    assert_eq!(r.keep(Some(false)), TranscriptKeepOk { keep: false, left: None });
    assert_eq!(r.events("transcripts.set").len(), 1, "off again writes no second event");
}

#[test]
fn a_row_that_cannot_be_changed_keeps_its_files_and_a_file_that_stays_is_taken_later() {
    let r = rig("stuck");
    let old = r.run(Some("kept"), Some(31));
    r.write(&old, &["a"], true);
    r.sql("CREATE TRIGGER stuck BEFORE UPDATE ON transcripts BEGIN SELECT RAISE(ABORT, 'no'); END");
    assert_eq!(r.pass(), 1);
    assert!(r.file(&old, 0).exists());
    r.sql("DROP TRIGGER stuck");
    // a folder with something in it under the record's name cannot be unlinked
    let blocked = r.file(&old, 1);
    std::fs::create_dir_all(blocked.join("inside")).unwrap();
    assert_eq!(r.pass(), 1, "once for the record, whatever stayed of it");
    assert_eq!((r.state(&old).as_deref(), r.file(&old, 0).exists()), (Some("removed"), false), "the row first, then the files that can go");
    std::fs::remove_dir_all(&blocked).unwrap();
    std::fs::write(&blocked, "x").unwrap();
    assert_eq!(r.pass(), 0);
    assert!(r.names().is_empty());
}

#[test]
fn a_row_or_an_execution_that_cannot_be_read_ends_the_pass_with_nothing_removed() {
    let r = rig("damaged");
    let (old, bad) = (r.run(Some("kept"), Some(31)), r.run(Some("kept"), Some(1)));
    for id in [old.as_str(), bad.as_str(), "ex-0abc"] {
        r.write(id, &["a"], true);
    }
    r.sql(&format!("UPDATE executions SET ended_at = X'00' WHERE id = '{bad}'"));
    let files = r.names();
    assert_eq!(r.pass(), 1);
    assert_eq!((r.names(), r.state(&old)), (files.clone(), Some("kept".to_string())));
    assert_eq!(r.keep(Some(false)).left, Some(1), "an error is never `no row`");
    assert_eq!(r.names(), files);
    r.sql(&format!("UPDATE executions SET ended_at = '{}' WHERE id = '{bad}'", ago(1)));
    assert_eq!(r.keep(Some(false)).left, None);
    assert!(r.names().is_empty());
}

#[test]
fn removing_a_run_of_a_workflow_and_pruning_ask_for_the_sweep_that_takes_the_files() {
    let r = rig("wfrun");
    let id = r.run(Some("kept"), Some(0));
    r.write(&id, &["a"], true);
    let task = r.t.store.execution_get(&id).unwrap().unwrap().task_id;
    let run = r.t.store.wfrun_create(&NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &task, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &[] }, &crate::host::audit::Signer::test()).unwrap();
    assert!(r.t.store.wfrun_move(&run.id, &[RunState::Running], RunState::Failed).unwrap());
    assert_eq!(r.pass(), 0);
    let (before, ..) = r.t.sweep.counted();
    r.t.wfrun_delete_by(&run.id, CLIENT_DESKTOP).unwrap();
    let (after, ..) = r.t.sweep.counted();
    assert_eq!(after, before + 1, "one asking");
    assert_eq!(r.t.sweep.wait_for(after), 0);
    assert!(r.names().is_empty(), "the files went with the run");
    assert_eq!(r.state(&id), None);
    r.t.prune_runs();
    assert_eq!(r.t.sweep.counted().0, after + 1);
}

// ============================ D8: the switch ============================

#[test]
fn off_takes_every_record_with_it_once_in_the_log_and_on_brings_nothing_back() {
    let r = rig("switch");
    assert_eq!(r.keep(None), TranscriptKeepOk { keep: true, left: None }, "on by default");
    let (kept, failed, off, going) = (r.run(Some("kept"), Some(0)), r.run(Some("failed"), Some(0)), r.run(Some("off"), Some(0)), r.run(Some("kept"), None));
    for id in [&kept, &failed, &going] {
        r.write(id, &["a"], false);
    }
    let audited = r.count("audit_log");
    assert_eq!(r.keep(Some(false)), TranscriptKeepOk { keep: false, left: None });
    assert!(r.names().is_empty(), "also of a run that goes");
    assert_eq!([&kept, &failed, &off, &going].map(|id| r.state(id).unwrap()), ["removed", "removed", "off", "removed"].map(String::from));
    assert_eq!(r.events("transcripts.set"), [serde_json::json!({ "keep": false, "by": by().id() })]);
    assert_eq!(r.keep(Some(false)), TranscriptKeepOk { keep: false, left: None });
    assert_eq!((r.keep(None).keep, r.events("transcripts.set").len()), (false, 1), "a read and an off again write none");
    assert_eq!(r.keep(Some(true)), TranscriptKeepOk { keep: true, left: None });
    assert_eq!(r.events("transcripts.set").len(), 2);
    assert_eq!(r.says(&kept), (S::None, Some(Why::Removed), 0));
    assert_eq!(r.count("audit_log"), audited, "no audit row");
    // one setting for the host: the next one reads it
    r.keep(Some(false));
    let (next, _) = tasks_over(&r.d);
    assert!(!next.transcript_keep(&TranscriptKeep { keep: None }, &by()).unwrap().keep);
}

#[test]
fn a_keep_that_is_no_boolean_or_cannot_be_stored_changes_nothing() {
    let r = rig("refused");
    let id = r.run(Some("kept"), Some(0));
    r.write(&id, &["a"], true);
    for bad in [serde_json::Value::Null, serde_json::json!(0), serde_json::json!("false")] {
        assert_eq!(r.t.transcript_keep(&TranscriptKeep { keep: Some(bad) }, &by()).unwrap_err().code, ErrorCode::InvalidArgs);
    }
    r.sql("CREATE TRIGGER stuck BEFORE UPDATE ON transcripts BEGIN SELECT RAISE(ABORT, 'no'); END");
    assert_eq!(r.t.transcript_keep(&TranscriptKeep { keep: Some(false.into()) }, &by()).unwrap_err().code, ErrorCode::Internal);
    assert_eq!((r.keep(None).keep, r.state(&id), r.names().len()), (true, Some("kept".to_string()), 1), "the setting and the rows go together");
    assert!(r.events("transcripts.set").is_empty());
}

#[test]
fn a_sweep_held_in_an_unlink_or_after_its_rows_holds_one_thread_and_nobody_but_the_switch_waits_two_seconds() {
    held_at("unlink");
    held_at("rows");
}

fn held_at(point: &'static str) {
    let r = rig(&format!("held-{point}"));
    let id = r.run(Some("kept"), Some(0));
    r.write(&id, &["a"], true);
    r.write("ex-0abc", &["an orphan"], true);
    let task = r.t.store.execution_get(&id).unwrap().unwrap().task_id;
    let run = r.t.store.wfrun_create(&NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &task, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &[] }, &crate::host::audit::Signer::test()).unwrap();
    assert!(r.t.store.wfrun_move(&run.id, &[RunState::Running], RunState::Failed).unwrap());
    let (held, hook) = holder(point, 0);
    r.hook(hook);
    r.t.sweep_ask();
    held.wait();
    for _ in 0..2 {
        let from = Instant::now();
        let ok = r.keep(Some(false));
        assert!(!ok.keep && ok.left.is_some_and(|n| n >= 1), "not all is gone: {ok:?}");
        assert!(from.elapsed() >= OFF_WITHIN && from.elapsed() < HELD, "{:?}", from.elapsed());
    }
    let from = Instant::now();
    r.t.wfrun_delete_by(&run.id, CLIENT_DESKTOP).unwrap();
    r.t.prune_runs();
    let other = NewTask { title: "another".into(), prompt: "[]".into(), cwd: r.d.to_string_lossy().into_owned(), repo: None, legacy: None, grant: None };
    let other = r.t.store.task_create(&other, &Decider::desktop()).unwrap().id;
    r.t.start_or_wait(&ExecutionStart { task: other, runtime: Some("fake".into()), ..Default::default() }, None).unwrap();
    assert!(from.elapsed() < HELD, "a removal and a start wait for no sweep: {:?}", from.elapsed());
    let (asked, threads, going) = r.t.sweep.counted();
    assert_eq!((threads, going), (1, true), "one hung disk holds one thread");
    held.let_go.send(()).unwrap();
    assert_eq!(r.t.sweep.wait_for(asked), 0, "the pass asked for meanwhile runs");
    assert!(r.names().is_empty());
    assert_eq!(r.keep(Some(false)).left, None);
}

#[test]
fn a_pass_that_began_before_the_switch_is_not_its_answer() {
    let r = rig("stale");
    let id = r.run(Some("kept"), Some(0));
    r.write(&id, &["a"], true);
    // the first pass is held after it has read its rows, which say `kept`: it leaves the file and nothing behind. The second is held too.
    let (first, one) = holder("rows", 0);
    let (second, two) = holder("rows", 1);
    r.hook(move |p| {
        one(p);
        two(p);
    });
    r.t.sweep_ask();
    first.wait();
    let t = r.t.clone();
    let switch = std::thread::spawn(move || t.transcript_keep(&TranscriptKeep { keep: Some(false.into()) }, &by()).unwrap());
    let deadline = Instant::now() + Duration::from_secs(10);
    while r.t.sweep.counted().0 < 2 {
        assert!(Instant::now() < deadline, "the switch asks");
        std::thread::yield_now();
    }
    first.let_go.send(()).unwrap();
    second.wait();
    assert_eq!(switch.join().unwrap().left, Some(1), "nobody has seen the removal end");
    assert!(r.file(&id, 0).exists());
    second.let_go.send(()).unwrap();
    assert_eq!(r.t.sweep.wait_for(2), 0);
    assert!(r.names().is_empty(), "the asked pass is made whenever it can");
}

#[test]
fn a_pass_that_left_something_is_asked_for_again_while_there_is_time() {
    let r = rig("again");
    let id = r.run(Some("kept"), Some(0));
    let blocked = r.file(&id, 0);
    std::fs::create_dir_all(blocked.join("inside")).unwrap();
    let (passes, folder) = (AtomicUsize::new(0), blocked.clone());
    r.hook(move |p| {
        // the third pass finds what held the file gone
        if p == "rows" && passes.fetch_add(1, Ordering::SeqCst) == 2 {
            std::fs::remove_dir_all(folder.join("inside")).unwrap();
            std::fs::remove_dir(&folder).unwrap();
        }
    });
    let from = Instant::now();
    assert_eq!(r.keep(Some(false)).left, None);
    assert!(from.elapsed() >= OFF_AGAIN * 2, "{:?}", from.elapsed());
    // and one that never goes is answered after the two seconds, as one record
    let stuck = r.run(None, Some(0));
    std::fs::create_dir_all(r.file(&stuck, 0).join("inside")).unwrap();
    assert_eq!(r.keep(Some(false)).left, Some(1));
}

// ============================ the names of the tokens ============================

/// A tracker name no other test or run uses: Windows keeps tokens by name alone.
fn site(word: &str) -> String {
    format!("jira:{word}-{}.example", std::process::id())
}

/// Removes the tokens a test saved, also when it fails: Windows keeps them by name alone, in the machine's own store. Made after the rig, so
/// it goes before the rig's folder does.
struct Saved(PathBuf, Vec<String>);

impl Drop for Saved {
    fn drop(&mut self) {
        for name in &self.1 {
            let _ = crate::keychain::delete(&self.0, name);
        }
    }
}

fn secret(t: &Tasks, name: &str, value: &str) -> Result<(), ErrorBody> {
    t.monitor_secret_set(&MonitorSecret { name: name.into(), value: value.into() }, CLIENT_DESKTOP)
}

const NO_NEW_NAME: &str = "CREATE TRIGGER stuck BEFORE INSERT ON token_names BEGIN SELECT RAISE(ABORT, 'no'); END";

#[test]
fn a_token_name_is_kept_before_its_token_and_a_known_one_never_depends_on_the_table() {
    let r = rig("names");
    let (known, new) = (site("known"), site("new"));
    let _saved = Saved(r.d.clone(), vec![known.clone(), new.clone()]);
    let value = ["Bearer ", "first"].concat();
    secret(&r.t, &known, &value).unwrap();
    assert_eq!(r.t.store.token_names(), std::slice::from_ref(&known));
    r.sql(NO_NEW_NAME);
    let replaced = ["Bearer ", "second"].concat();
    secret(&r.t, &known, &replaced).unwrap();
    assert_eq!(crate::keychain::get(&r.d, &known).unwrap(), Some(replaced.clone()), "a leaked token is replaced whatever the table does");
    assert_eq!(secret(&r.t, &new, &value).unwrap_err().code, ErrorCode::Internal);
    assert_eq!(crate::keychain::get(&r.d, &new).unwrap(), None, "a new name that cannot be written saves nothing");
    // `linear:api` is always read and needs no row. Not on Windows, where this would write over the machine's own token.
    #[cfg(not(windows))]
    {
        secret(&r.t, "linear:api", &value).unwrap();
        assert_eq!(r.t.store.token_names(), std::slice::from_ref(&known));
        crate::keychain::delete(&r.d, "linear:api").unwrap();
    }
    // a name that is no tracker's is refused before it is kept
    r.sql("DROP TRIGGER stuck");
    assert!(secret(&r.t, "not a name", &value).is_err());
    assert_eq!(r.t.store.token_names(), std::slice::from_ref(&known));
    // the name is there after its monitor is deleted and the host started again
    let requests = vec![MonitorRequest { secret: Some(known.clone()), ..Default::default() }];
    r.t.store.monitor_put(&HostMonitor { id: "mon-names".into(), requests, created_at: "x".into(), ..Default::default() }, true).unwrap();
    r.t.monitor_delete("mon-names", CLIENT_DESKTOP).unwrap();
    let (next, _) = tasks_over(&r.d);
    assert_eq!(next.store.token_names(), std::slice::from_ref(&known));
}

fn hooked(t: &Tasks) -> String {
    let id = format!("mon-{}", std::process::id());
    t.store.monitor_put(&HostMonitor { id: id.clone(), webhook: Some(Default::default()), created_at: "x".into(), ..Default::default() }, true).unwrap();
    id
}

fn webhook(t: &Tasks, id: &str) -> Result<MonitorWebhookSecretOk, ErrorBody> {
    t.monitor_webhook_secret(&MonitorWebhookSecret { id: id.into(), value: None }, CLIENT_DESKTOP)
}

/// Says when the thread that drops a webhook's name has ended.
fn name_done(r: &Rig) -> Receiver<()> {
    let (there, done) = channel();
    r.hook(move |p| {
        if p == "name-done" {
            let _ = there.send(());
        }
    });
    done
}

#[test]
fn a_secret_saved_while_its_name_is_being_dropped_keeps_its_name() {
    let r = rig("webhook-raced");
    let id = hooked(&r.t);
    let name = format!("webhook:{id}");
    let _saved = Saved(r.d.clone(), vec![name.clone()]);
    r.t.store.token_name_keep(&name).unwrap();
    // the key store has said that there is no secret, and the name is not yet dropped
    let (held, hook) = holder("name-answered", 0);
    let (there, done) = channel();
    r.hook(move |p| {
        hook(p);
        if p == "name-done" {
            let _ = there.send(());
        }
    });
    r.t.webhook_name_drop(&id);
    held.wait();
    webhook(&r.t, &id).unwrap();
    held.let_go.send(()).unwrap();
    done.recv_timeout(Duration::from_secs(20)).unwrap();
    assert_eq!(r.t.store.token_names(), std::slice::from_ref(&name));
}

#[test]
fn a_webhook_name_is_kept_before_its_secret_and_goes_only_when_the_key_store_says_the_secret_is_gone() {
    let r = rig("webhook");
    let id = hooked(&r.t);
    let name = format!("webhook:{id}");
    let _saved = Saved(r.d.clone(), vec![name.clone()]);
    r.sql(NO_NEW_NAME);
    assert_eq!(webhook(&r.t, &id).unwrap_err().code, ErrorCode::Internal);
    assert_eq!(crate::keychain::get(&r.d, &name).unwrap(), None, "no secret without its name");
    r.sql("DROP TRIGGER stuck");
    webhook(&r.t, &id).unwrap();
    assert_eq!(r.t.store.token_names(), std::slice::from_ref(&name));
    let store = crate::keychain::has_store(&r.d);
    let done = name_done(&r);
    r.t.monitor_delete(&id, CLIENT_DESKTOP).unwrap();
    done.recv_timeout(Duration::from_secs(20)).unwrap();
    assert_eq!(r.t.store.token_names().is_empty(), store, "with no key store in use, as on Linux, the name stays");
    // with the switch to a file on, the item of the keychain stays: so does the name
    #[cfg(unix)]
    {
        let r = rig("webhook-file");
        std::fs::write(r.d.join(crate::keychain::FILE_MODE), "file").unwrap();
        let id = hooked(&r.t);
        webhook(&r.t, &id).unwrap();
        let done = name_done(&r);
        r.t.monitor_delete(&id, CLIENT_DESKTOP).unwrap();
        done.recv_timeout(Duration::from_secs(20)).unwrap();
        assert_eq!(r.t.store.token_names(), [format!("webhook:{id}")]);
    }
}

#[test]
fn only_a_key_store_that_answers_no_such_item_says_that_a_secret_is_gone() {
    use super::super::webhook::secret_gone;
    assert!(secret_gone(true, || Ok(None)));
    assert!(!secret_gone(true, || Ok(Some("still there".into()))));
    assert!(!secret_gone(true, || Err(crate::keychain::KErr { cause: crate::keychain::Cause::Other, msg: "cannot".into() })));
    assert!(!secret_gone(false, || panic!("no key store is asked")));
}

// ============================ what the sources may say ============================

#[test]
fn the_new_modules_call_nothing_that_can_panic_unseen() {
    // each word in two pieces, so that this list is none of them
    let words = [["split", "_at"], ["split", "_off"], ["drain", "("], ["truncate", "("], ["replace", "_range"], ["copy_from", "_slice"], ["thread::", "spawn"]].map(|w| w.concat());
    for (source, holds) in [(include_str!("transcripts.rs"), "fn sweep_pass("), (include_str!("../store/transcripts.rs"), "fn transcript_looks(")] {
        assert!(source.contains(holds));
        let found: Vec<_> = words.iter().filter(|w| source.contains(w.as_str())).collect();
        assert!(found.is_empty(), "{found:?}");
    }
}

/// R5a: the app stores nothing yet. R5b turns the first two into "only `tasks/transcripts.rs`" and "only that statement".
#[test]
fn the_app_writes_no_record_and_no_row_and_only_the_server_reads_one() {
    let files = production_all();
    let having = |found: &dyn Fn(&str, &str) -> bool| files.iter().filter(|(p, t)| found(p, t)).map(|(p, _)| p.as_str()).collect::<Vec<_>>();
    // (the words are put together here, so that a scan of this file counts none of them)
    let writer = |p: &str, t: &str| p != "host/transcript.rs" && t.contains("transcript::") && t.split(|c: char| !c.is_alphanumeric() && c != '_').any(|w| w == "Writer");
    assert_eq!(having(&writer), Vec::<&str>::new(), "nothing outside tests makes a record");
    assert_eq!(having(&|_, t: &str| t.to_lowercase().contains("into transcripts ")), Vec::<&str>::new(), "nothing outside tests makes a row");
    let store = &files.iter().find(|(p, _)| p == "host/store.rs").unwrap().1;
    let body = &store[store.find("fn execution_create_as(").unwrap()..];
    let body = &body[..body[10..].find("\n    pub").unwrap() + 10];
    assert!(body.contains("INSERT INTO executions") && !body.contains("transcript") && !body.contains("token_names"), "{body}");
    assert_eq!(having(&|p: &str, t: &str| p.starts_with("host/") && t.contains(".transcript_get(")), ["host/server.rs"]);
    assert_eq!(having(&|_, t: &str| t.contains("transcript::read(")), ["host/tasks/transcripts.rs"]);
    // the folder is named by the module that holds the records and by the fence's list
    assert_eq!(having(&|_, t: &str| t.contains("transcript::DIR")), ["host/runtime/claude/sandbox.rs"]);
    assert_eq!(having(&|_, t: &str| t.contains("join(\"transcripts\")")), Vec::<&str>::new());
}
