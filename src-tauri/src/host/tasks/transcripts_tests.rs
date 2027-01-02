//! The records of headless runs (V3-6): read, removed and switched off (R5a, on records made with `transcript::Writer` and rows set by SQL),
//! and recorded (R5b, by the recorder fed directly, by fake runs and by a whole host).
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
    let r = Rig { t, log, d };
    // an assertion that only expects the removal to end does not depend on a pass that ends in 2 s on a loaded machine
    r.within(Duration::from_secs(30));
    r
}

fn by() -> ItemDecider {
    ItemDecider::from_proven_key("a-desktop-key")
}

/// A time `days` before now.
fn ago(days: u64) -> String {
    crate::host::time::iso(SystemTime::now() - Duration::from_secs(days * 24 * 60 * 60))
}

impl Rig {
    fn within(&self, within: Duration) {
        *self.t.sweep.within.lock().unwrap() = within;
    }

    fn sql(&self, sql: &str) {
        self.t.store.conn_for_tests().execute_batch(sql).unwrap();
    }

    /// A Task and its one going Execution.
    fn execution(&self, mode: RunMode) -> String {
        let new = NewTask { title: "a run".into(), prompt: "do it".into(), cwd: "/tmp/repo".into(), repo: None, legacy: None, grant: None };
        let task = self.t.store.task_create(&new, &Decider::desktop()).unwrap().id;
        self.t.store.execution_create_as(&task, "", "fake", mode, None, None, None, None, None).unwrap().id
    }

    /// A headless run whose row says `state`; `ended`: days ago, `None` while it goes.
    fn run(&self, state: Option<&str>, ended: Option<u64>) -> String {
        let id = self.execution(RunMode::Headless);
        match state {
            Some(state) => self.row(&id, state),
            // the run brings its row with it: a run of a host before the records has none
            None => self.sql(&format!("DELETE FROM transcripts WHERE execution_id = '{id}'")),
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
    r.within(OFF_WITHIN);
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
    r.within(OFF_WITHIN);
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

/// AC186, past 200: the oldest ended run of a workflow is pruned, and the files of its records go with it.
#[test]
fn a_run_of_a_workflow_past_the_newest_200_takes_the_files_of_its_records() {
    let r = rig("past");
    let id = r.run(Some("kept"), Some(0));
    r.write(&id, &["a"], true);
    let first = r.t.store.execution_get(&id).unwrap().unwrap().task_id;
    let ended_run = |task: &str| {
        let run = r.t.store.wfrun_create(&NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: task, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &[] }, &crate::host::audit::Signer::test()).unwrap();
        assert!(r.t.store.wfrun_move(&run.id, &[RunState::Running], RunState::Failed).unwrap());
    };
    let another = || r.t.store.task_create(&NewTask { title: "run".into(), prompt: "do it".into(), cwd: "/tmp/repo".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap().id;
    let prune = || {
        r.t.prune_runs();
        let (asked, ..) = r.t.sweep.counted();
        assert_eq!(r.t.sweep.wait_for(asked), 0);
    };
    ended_run(&first);
    for _ in 0..199 {
        ended_run(&another());
    }
    prune();
    assert_eq!(r.names().len(), 1, "200 ended runs are all kept");
    ended_run(&another());
    prune();
    assert!(r.names().is_empty(), "the files went with the run");
    assert_eq!(r.state(&id), None);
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
    crate::host::tasks::engine_tests::host_ended(&r.t);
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
    r.within(OFF_WITHIN);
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
    r.within(OFF_WITHIN);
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
    r.within(OFF_WITHIN);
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
    assert_eq!(r.t.store.token_names().unwrap(), std::slice::from_ref(&known));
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
        assert_eq!(r.t.store.token_names().unwrap(), std::slice::from_ref(&known));
        crate::keychain::delete(&r.d, "linear:api").unwrap();
    }
    // a name that is no tracker's is refused before it is kept
    r.sql("DROP TRIGGER stuck");
    assert!(secret(&r.t, "not a name", &value).is_err());
    assert_eq!(r.t.store.token_names().unwrap(), std::slice::from_ref(&known));
    // the name is there after its monitor is deleted and the host started again
    let requests = vec![MonitorRequest { secret: Some(known.clone()), ..Default::default() }];
    r.t.store.monitor_put(&HostMonitor { id: "mon-names".into(), requests, created_at: "x".into(), ..Default::default() }, true).unwrap();
    r.t.monitor_delete("mon-names", CLIENT_DESKTOP).unwrap();
    crate::host::tasks::engine_tests::host_ended(&r.t);
    let (next, _) = tasks_over(&r.d);
    assert_eq!(next.store.token_names().unwrap(), std::slice::from_ref(&known));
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
    assert_eq!(r.t.store.token_names().unwrap(), std::slice::from_ref(&name));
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
    assert_eq!(r.t.store.token_names().unwrap(), std::slice::from_ref(&name));
    let store = crate::keychain::has_store(&r.d);
    let done = name_done(&r);
    r.t.monitor_delete(&id, CLIENT_DESKTOP).unwrap();
    done.recv_timeout(Duration::from_secs(20)).unwrap();
    assert_eq!(r.t.store.token_names().unwrap().is_empty(), store, "with no key store in use, as on Linux, the name stays");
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
        assert_eq!(r.t.store.token_names().unwrap(), [format!("webhook:{id}")]);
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

/// One module writes the records, one statement makes their rows, and the server alone reads one out.
#[test]
fn only_the_recorder_writes_a_record_and_only_a_new_run_makes_its_row() {
    let files = production_all();
    let having = |found: &dyn Fn(&str, &str) -> bool| files.iter().filter(|(p, t)| found(p, t)).map(|(p, _)| p.as_str()).collect::<Vec<_>>();
    // (the words are put together here, so that a scan of this file counts none of them)
    let writer = |p: &str, t: &str| p != "host/transcript.rs" && t.contains("transcript::") && t.split(|c: char| !c.is_alphanumeric() && c != '_').any(|w| w == "Writer");
    assert_eq!(having(&writer), ["host/tasks/transcripts.rs"], "the recorder alone makes a record");
    let rows: Vec<(&str, usize)> = files.iter().map(|(p, t)| (p.as_str(), t.to_lowercase().matches("into transcripts ").count())).filter(|(_, n)| *n > 0).collect();
    assert_eq!(rows, [("host/store.rs", 1)], "one statement makes a row");
    let store = &files.iter().find(|(p, _)| p == "host/store.rs").unwrap().1;
    let body = &store[store.find("fn execution_create_as(").unwrap()..];
    let body = &body[..body[10..].find("\n    pub").unwrap() + 10];
    assert!(body.contains("INSERT INTO executions") && body.contains("INSERT INTO transcripts ") && !body.contains("token_names"), "{body}");
    assert_eq!(having(&|p: &str, t: &str| p.starts_with("host/") && t.contains(".transcript_get(")), ["host/server.rs"]);
    assert_eq!(having(&|_, t: &str| t.contains("transcript::read(")), ["host/tasks/transcripts.rs"]);
    // the folder is named by the module that holds the records and by the fence's list
    assert_eq!(having(&|_, t: &str| t.contains("transcript::DIR")), ["host/runtime/claude/sandbox.rs"]);
    assert_eq!(having(&|_, t: &str| t.contains("join(\"transcripts\")")), Vec::<&str>::new());
}

// ============================ R5b: the recorder (D2) ============================

use crate::host::known::{Known, Unread, Values};
use crate::host::runtime::{Said, SaidKind};

/// Words put together at run time, so that no fixture looks like a key. It is the one value the records of these rigs know.
fn word() -> String {
    ["zq", "canary", "rec", "7f3a"].join("-")
}

fn text(t: impl Into<String>) -> Said {
    let mut said = Said::new(SaidKind::Text);
    said.text = t.into();
    said
}

fn call(tool: &str, id: &str, input: serde_json::Value) -> Said {
    let mut said = Said::new(SaidKind::Call);
    (said.tool, said.call, said.input) = (Some(tool.into()), Some(id.into()), Some(input));
    said
}

fn result(id: &str, t: &str) -> Said {
    let mut said = Said::new(SaidKind::Result);
    (said.call, said.text) = (Some(id.into()), t.into());
    said
}

const DONE: Option<(&str, Option<i32>)> = Some(("succeeded", Some(0)));

/// Waits for what another thread does, with a deadline.
fn until(what: &str, mut done: impl FnMut() -> bool) {
    let from = Instant::now();
    while !done() {
        assert!(from.elapsed() < Duration::from_secs(30), "no {what}");
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// A rig whose records are filtered with `word()` alone.
fn recording(name: &str) -> Rig {
    let r = rig(name);
    r.knows(|| Ok(std::iter::once(word()).collect()));
    r
}

impl Rig {
    /// The records of this rig are filtered, as a started host's are: `read` is one reading of the values.
    fn knows(&self, read: impl Fn() -> Result<Values, Unread> + Send + Sync + 'static) {
        assert!(self.t.records.known.set(Known::new(&self.d, "the-token-of-a-test-host", read)).is_ok());
    }

    /// A going headless run and its recorder, to be fed as the adapter would.
    fn recorder(&self) -> (String, Arc<Recorder>) {
        let id = self.execution(RunMode::Headless);
        let recorder = self.t.record_begin(&id);
        (id, recorder)
    }

    /// Waits until every writer has left, and nothing is left waiting.
    fn written(&self) {
        self.t.records_wait(Duration::from_secs(30));
        assert!(self.t.records.live().is_empty(), "a writer has not left");
        until("an empty budget", || self.t.records.waiting.load(Ordering::SeqCst) == 0);
    }

    /// Every entry of the record, over all its pages.
    fn entries(&self, id: &str) -> Vec<TranscriptEntry> {
        let mut entries = Vec::new();
        let mut after = None;
        loop {
            let page = self.t.transcript_get(&TranscriptGet { execution: id.into(), after }).unwrap();
            entries.extend(page.entries);
            match page.next {
                Some(next) => after = Some(serde_json::json!(next)),
                None => return entries,
            }
        }
    }

    /// Every byte of every record file.
    fn bytes(&self) -> String {
        self.names().iter().map(|n| String::from_utf8_lossy(&std::fs::read(self.folder().join(n)).unwrap()).into_owned()).collect()
    }

    fn files(&self, id: &str) -> usize {
        self.names().iter().filter(|n| n.starts_with(id)).count()
    }
}

/// AC169, AC170, AC175, AC180, AC181: the blocks of a run in the order said, each through the filter and cut to its size, the end last.
#[test]
fn what_a_run_says_is_written_filtered_cut_and_in_order_and_its_end_closes_it() {
    let r = recording("said-all");
    let (id, rec) = r.recorder();
    assert_eq!(r.says(&id), (S::Going, None, 0), "registered before it says a word");
    let secret = word();
    rec.said(text(format!("the agent says {secret} here")));
    rec.said(call("Bash", "toolu_1", serde_json::json!({ "command": format!("echo {secret}"), "note": "x".repeat(8 << 10) })));
    rec.said(result("toolu_1", &format!("{}{secret}{}", "a".repeat(8 << 10), "b".repeat(8 << 10))));
    rec.said(text("c".repeat(100 << 10)));
    rec.denied("Write");
    let mut picture = Said::new(SaidKind::Picture);
    picture.count = 2;
    rec.said(picture);
    rec.said(Said::new(SaidKind::LongLine));
    until("seven entries", || r.says(&id).2 == 7);
    assert_eq!(r.says(&id).0, S::Going, "AC181");
    rec.end(Some(("failed", Some(3))));
    r.written();
    let e = r.entries(&id);
    use TranscriptKind as K;
    assert_eq!(e.iter().map(|e| e.kind).collect::<Vec<_>>(), [K::Text, K::Call, K::Result, K::Text, K::Denied, K::Gap, K::Gap, K::End]);
    assert_eq!(e.iter().map(|e| e.n).collect::<Vec<_>>(), (1..=8).collect::<Vec<_>>());
    assert_eq!(e[0].text.as_deref(), Some("the agent says *** here"));
    assert_eq!((e[1].tool.as_deref(), e[1].call.as_deref()), (Some("Bash"), Some("toolu_1")));
    for (cut, cap) in [(&e[1], 4 << 10), (&e[2], 4 << 10), (&e[3], 64 << 10)] {
        let kept = cut.text.as_ref().unwrap().len() + cut.tail.as_ref().unwrap().len();
        assert!(cut.left.unwrap() > 0 && kept <= cap, "{kept} of {cap}");
    }
    assert_eq!(e[4].tool.as_deref(), Some("Write"));
    assert_eq!((e[5].why, e[5].count, e[6].why), (Some(TranscriptWhy::Picture), Some(2), Some(TranscriptWhy::Long)));
    assert_eq!((e[7].outcome.as_deref(), e[7].exit_code), (Some("failed"), Some(3)));
    assert!(!r.bytes().contains(&secret));
    assert_eq!((r.state(&id).as_deref(), r.says(&id).0), (Some("kept"), S::Kept));
    // a run that said nothing has a record with its end alone
    let (quiet, rec) = r.recorder();
    rec.end(DONE);
    r.written();
    assert_eq!((r.says(&quiet).0, r.entries(&quiet).iter().map(|e| e.kind).collect::<Vec<_>>()), (S::Kept, vec![K::End]));
}

/// D2: a message of 1 MiB is read and one of a byte more is a mark with none of its strings; so is one that no run's budget could hold.
#[test]
fn a_message_over_one_mebibyte_is_long_before_it_waits_and_many_values_are_long_and_not_busy() {
    let r = recording("long");
    let (id, rec) = r.recorder();
    rec.said(text("a".repeat(1 << 20)));
    let mut over = result("toolu_over", &"b".repeat(1 << 20));
    over.error = true;
    rec.said(over);
    // under 1 MiB by its size, and 20 MiB by what each value takes
    rec.said(call("T", "toolu_2", serde_json::Value::Array(vec![serde_json::json!(""); 600_000])));
    rec.end(DONE);
    r.written();
    let e = r.entries(&id);
    assert_eq!(e[0].kind, TranscriptKind::Text);
    assert!(e[0].left.unwrap() > 0);
    assert_eq!(e.iter().skip(1).map(|e| (e.kind, e.why, e.call.clone(), e.text.clone())).take(2).collect::<Vec<_>>(), vec![(TranscriptKind::Gap, Some(TranscriptWhy::Long), None, None); 2]);
    assert_eq!(e.len(), 4);
    assert!(!r.bytes().contains('b'.to_string().repeat(8).as_str()));
}

/// A gate every writer of a rig stops at, at `point`, until it is opened.
fn gate(r: &Rig, point: &'static str) -> Arc<(Mutex<bool>, std::sync::Condvar)> {
    let gate: Arc<(Mutex<bool>, std::sync::Condvar)> = Arc::default();
    let held = gate.clone();
    r.hook(move |p| {
        if p == point {
            let open = held.0.lock().unwrap();
            let _ = held.1.wait_timeout_while(open, HELD, |open| !*open).unwrap();
        }
    });
    gate
}

fn open(gate: &(Mutex<bool>, std::sync::Condvar)) {
    *gate.0.lock().unwrap() = true;
    gate.1.notify_all();
}

/// D2: what waits is bounded for a run and for the host, the dropped are counted in the next one let in, the end is always let in, and a
/// wake message costs nothing.
#[test]
fn what_waits_is_bounded_for_a_run_and_for_the_host_and_every_byte_is_given_back() {
    let r = recording("budgets");
    let held = gate(&r, "append");
    // 495 289 bytes of the budget for each: 33 fit in a run's 16 MiB and 135 in the host's 64
    let heavy = || call("T", "c", serde_json::Value::Array(vec![serde_json::json!(""); 15_000]));
    let runs: Vec<_> = (0..5).map(|_| r.recorder()).collect();
    let mut let_in = Vec::new();
    for (_, rec) in &runs {
        let before = rec.waiting.load(Ordering::SeqCst);
        for _ in 0..40 {
            rec.said(heavy());
        }
        let_in.push((rec.waiting.load(Ordering::SeqCst) - before) / 495_289);
    }
    assert_eq!(let_in, [33, 33, 33, 33, 3], "a loud run does not take the room of the others until four are loud at once");
    assert_eq!(runs.iter().map(|(_, rec)| rec.dropped.load(Ordering::SeqCst)).collect::<Vec<_>>(), [7, 7, 7, 7, 37]);
    open(&held);
    for (_, rec) in &runs {
        rec.end(DONE);
    }
    r.written();
    let e = r.entries(&runs[0].0);
    assert_eq!((e.len(), e[33].why, e[33].count, e[34].kind), (35, Some(TranscriptWhy::Busy), Some(7), TranscriptKind::End), "the end carries what was dropped before it");
    assert!(runs.iter().all(|(_, rec)| rec.waiting.load(Ordering::SeqCst) == 0));

    // marks cost too, and a wake message costs nothing
    let held = gate(&r, "append");
    let (_, rec) = r.recorder();
    for _ in 0..70_000 {
        rec.said(Said::new(SaidKind::LongLine));
    }
    let full = rec.waiting.load(Ordering::SeqCst);
    assert!(full <= RUN_WAITS && full > RUN_WAITS - PER_MESSAGE, "{full}");
    let off = r.t.clone();
    r.within(Duration::ZERO);
    off.transcript_keep(&TranscriptKeep { keep: Some(false.into()) }, &by()).unwrap();
    assert!(rec.waiting.load(Ordering::SeqCst) <= RUN_WAITS, "the wake message added nothing");
    open(&held);
    rec.end(DONE);
    r.written();
    assert_eq!((rec.waiting.load(Ordering::SeqCst), r.files(&rec.execution)), (0, 0));
}

/// The filter is asked once for a message with strings, and never for a mark without one, the end, or anything while the switch is off.
#[test]
fn the_filter_is_asked_once_for_a_message_with_strings_and_for_nothing_else() {
    let r = rig("asked");
    let readings = Arc::new(AtomicUsize::new(0));
    let count = readings.clone();
    r.knows(move || {
        count.fetch_add(1, Ordering::SeqCst);
        Ok(std::iter::once(word()).collect())
    });
    let asked = Arc::new(AtomicUsize::new(0));
    let count = asked.clone();
    r.hook(move |p| {
        if p == "filter" {
            count.fetch_add(1, Ordering::SeqCst);
        }
    });
    let (_, rec) = r.recorder();
    rec.said(Said::new(SaidKind::LongLine));
    rec.said(Said::new(SaidKind::Picture));
    rec.end(DONE);
    r.written();
    assert_eq!((asked.load(Ordering::SeqCst), readings.load(Ordering::SeqCst)), (0, 0));
    let (_, rec) = r.recorder();
    let mut all = call("Read", "toolu_1", serde_json::json!({ "a": "b" }));
    all.sub = Some("toolu_0".into());
    rec.said(all);
    rec.end(DONE);
    r.written();
    assert_eq!(asked.load(Ordering::SeqCst), 1, "one for the input, the name and two ids");
    let mut picture = Said::new(SaidKind::Picture);
    picture.call = Some("toolu_1".into());
    let (_, rec) = r.recorder();
    rec.said(picture);
    rec.end(DONE);
    r.written();
    assert_eq!(asked.load(Ordering::SeqCst), 2);
    r.keep(Some(false));
    let readings_before = readings.load(Ordering::SeqCst);
    let (id, rec) = r.recorder();
    rec.said(text("off"));
    rec.denied("Write");
    rec.end(DONE);
    r.written();
    assert_eq!((asked.load(Ordering::SeqCst), readings.load(Ordering::SeqCst), r.files(&id), r.state(&id).as_deref()), (2, readings_before, 0, Some("off")));
}

/// An id is cleaned whole and cut after: a value in the middle of a long one does not come through in halves, and a result still joins.
#[test]
fn an_id_over_its_size_is_cleaned_before_it_is_cut() {
    let r = recording("ids");
    let (id, rec) = r.recorder();
    let long = format!("{}{}{}", "a".repeat(100), word(), "b".repeat(100));
    let mut said = call(&long, &long, serde_json::json!({}));
    said.sub = Some(long.clone());
    rec.said(said);
    rec.said(result(&long, "ok"));
    rec.end(DONE);
    r.written();
    let e = r.entries(&id);
    let joined = e[0].call.clone().unwrap();
    assert!(joined.len() <= 128 && joined.contains("***"), "{joined}");
    assert_eq!(e[1].call.as_ref(), Some(&joined));
    assert!(!r.bytes().contains("zq-can"));
}

// ============================ D2, D7, D8: a write that is held, and the switch ============================

/// Nine texts of 64 KiB: file 0 takes seven of them, so the eighth is the change of file.
fn big() -> Said {
    text("w".repeat(64 << 10))
}

/// R5b items 1 and 2: a writer held in its first write before its file is made, in a later one, in the change of file or in the end's is
/// counted by the switch, which its lock does not hold; let go, it leaves no file, and the row says `removed`, also where the write failed.
#[test]
fn off_while_a_write_is_held_answers_one_left_and_the_writer_then_leaves_no_file() {
    for (name, messages, nth, fails) in [("first", 2, 0, false), ("middle", 3, 1, false), ("turn", 9, 7, false), ("end", 2, 2, false), ("first-fails", 2, 0, true), ("turn-fails", 9, 7, true)] {
        let r = recording(&format!("off-held-{name}"));
        let (id, rec) = r.recorder();
        if fails {
            std::fs::create_dir_all(r.folder()).unwrap();
            // the name the write would make is taken
            std::fs::write(r.file(&id, u32::from(name == "turn-fails")), "taken\n").unwrap();
        }
        let (held, hook) = holder("append", nth);
        r.hook(hook);
        for _ in 0..messages {
            rec.said(big());
        }
        if name == "end" {
            rec.end(DONE);
        }
        held.wait();
        r.within(Duration::from_millis(300));
        assert_eq!(r.keep(Some(false)).left, Some(1), "{name}: the writer holds its lock");
        assert_eq!(r.pass(), 1, "{name}: a pass is not held by the write");
        held.let_go.send(()).unwrap();
        rec.end(DONE);
        r.written();
        assert_eq!((r.files(&id), r.state(&id).as_deref()), (0, Some("removed")), "{name}");
        assert_eq!(r.says(&id), (S::None, Some(Why::Removed), 0), "{name}");
    }
}

/// The gap itself: the write fails, the writer has not looked yet, the switch says "files to go", and the writer then says "files stay".
/// The mark only rises, so the files still go.
#[test]
fn a_switch_between_a_failed_write_and_the_writers_stop_still_takes_the_files() {
    let r = recording("gap");
    let (id, rec) = r.recorder();
    std::fs::create_dir_all(r.folder()).unwrap();
    std::fs::write(r.file(&id, 0), "taken\n").unwrap();
    r.within(Duration::ZERO);
    let weak = Arc::downgrade(&r.t);
    r.hook(move |p| {
        if p == "failed"
            && let Some(t) = weak.upgrade()
        {
            t.transcript_keep(&TranscriptKeep { keep: Some(false.into()) }, &by()).unwrap();
        }
    });
    rec.said(text("x"));
    rec.end(DONE);
    r.written();
    assert_eq!((r.files(&id), r.state(&id).as_deref(), rec.mark()), (0, Some("removed"), GO));
}

/// AC179 and items 1, 2: a write that fails leaves every whole entry readable and over a pass of the sweep; "off" takes them too.
#[test]
fn a_record_stopped_by_a_failed_write_keeps_its_files_over_a_pass_and_loses_them_at_off() {
    let r = recording("failed-write");
    let (id, rec) = r.recorder();
    std::fs::create_dir_all(r.folder()).unwrap();
    std::fs::write(r.file(&id, 1), "").unwrap();
    for _ in 0..9 {
        rec.said(big());
    }
    // the writer changes the row first and the mark right after it
    until("the failed write", || r.state(&id).as_deref() == Some("failed") && rec.mark() == STAY);
    assert_eq!((rec.mark(), r.says(&id).0), (STAY, S::Incomplete), "while the run goes");
    assert_eq!(r.pass(), 0);
    assert_eq!(r.files(&id), 2);
    let e = r.entries(&id);
    assert_eq!(e.len(), 7, "every entry is whole");
    assert!(e.iter().all(|e| e.kind == TranscriptKind::Text));
    assert_eq!(r.keep(Some(false)).left, None, "a failed recorder is marked too");
    assert_eq!((rec.mark(), r.files(&id), r.state(&id).as_deref()), (GO, 0, Some("removed")));
    rec.end(DONE);
    r.written();
}

/// Item 3: a stopped writer holds no value, while its run goes on and says nothing more.
#[test]
fn a_stopped_writer_drops_its_values_after_off_unread_and_a_failed_write() {
    for how in ["off", "unread", "failed"] {
        let r = rig(&format!("drop-{how}"));
        let unread = how == "unread";
        r.knows(move || if unread { Err(Unread) } else { Ok(std::iter::once(word()).collect()) });
        let known = r.t.records.known.get().unwrap().clone();
        let (id, rec) = r.recorder();
        if how == "failed" {
            std::fs::create_dir_all(r.folder()).unwrap();
            std::fs::write(r.file(&id, 0), "taken\n").unwrap();
        }
        rec.said(text("x"));
        if how == "off" {
            until("a record", || r.files(&id) == 1);
            assert_eq!(known.runs(), 1);
            r.keep(Some(false));
        }
        until("no value held", || known.runs() == 0 && rec.mark() != GOING);
        let want = [("off", "removed"), ("unread", "unread"), ("failed", "failed")].iter().find(|w| w.0 == how).unwrap().1;
        assert_eq!(r.state(&id).as_deref(), Some(want), "{how}");
        assert_eq!(r.files(&id), usize::from(how == "failed"), "{how}");
        rec.end(DONE);
        r.written();
    }
}

/// A run whose first message finds a row that cannot be read is not recorded: the key store is not asked and no file is made.
#[test]
fn a_row_that_cannot_be_read_at_the_first_message_is_not_kept() {
    let r = rig("unreadable-row");
    let readings = Arc::new(AtomicUsize::new(0));
    let count = readings.clone();
    r.knows(move || {
        count.fetch_add(1, Ordering::SeqCst);
        Ok(std::iter::once(word()).collect())
    });
    let (_, rec) = r.recorder();
    r.sql("ALTER TABLE transcripts RENAME TO away");
    rec.said(text("x"));
    rec.end(DONE);
    r.written();
    r.sql("ALTER TABLE away RENAME TO transcripts");
    assert_eq!((readings.load(Ordering::SeqCst), r.names().len(), rec.mark()), (0, 0, STAY));
}

/// A wait for the values holds neither the switch nor anything else: the record says `removed` and stays so, whatever the reading brings.
#[test]
fn off_while_the_values_are_waited_for_leaves_nothing_whatever_the_reading_brings() {
    for brings in [true, false] {
        let r = rig(&format!("waiting-{brings}"));
        let ((started, start), (give, wait)) = (channel::<()>(), channel::<()>());
        let (started, wait) = (Mutex::new(started), Mutex::new(wait));
        r.knows(move || {
            let _ = started.lock().unwrap().send(());
            let _ = wait.lock().unwrap().recv_timeout(HELD);
            if brings { Ok(std::iter::once(word()).collect()) } else { Err(Unread) }
        });
        let (id, rec) = r.recorder();
        rec.said(text("waited-for-word"));
        start.recv_timeout(Duration::from_secs(20)).unwrap();
        r.within(OFF_WITHIN);
        let from = Instant::now();
        assert_eq!(r.keep(Some(false)).left, None, "{brings}");
        assert!(from.elapsed() < OFF_WITHIN, "{:?}", from.elapsed());
        assert_eq!(r.state(&id).as_deref(), Some("removed"));
        give.send(()).unwrap();
        rec.end(DONE);
        r.written();
        assert_eq!((r.state(&id).as_deref(), r.files(&id)), (Some("removed"), 0), "{brings}");
    }
}

/// AC176: with a key store that does not answer, a run starts and ends as any run; its record is not kept. (How long a writer waits for
/// an answer is `known`'s own test.)
#[test]
fn a_key_store_that_does_not_answer_holds_no_run_and_leaves_no_record() {
    let r = rig("no-answer");
    let (give, wait) = channel::<()>();
    let wait = Mutex::new(wait);
    r.knows(move || {
        let _ = wait.lock().unwrap().recv_timeout(HELD);
        Err(Unread)
    });
    let id = r.go("fake", &script(&[says_text("x")])).unwrap();
    until("the end of the run", || r.t.execution(&id).unwrap().outcome.is_some());
    assert_eq!((r.t.execution(&id).unwrap().outcome, r.says(&id).0), (Some(RunOutcome::Succeeded), S::Going));
    give.send(()).unwrap();
    r.written();
    assert_eq!((r.state(&id).as_deref(), r.says(&id), r.files(&id)), (Some("unread"), (S::None, Some(Why::SecretsUnread), 0), 0));
}

/// AC197: the switch at four moments of a start. In none of them a file stays.
#[test]
fn off_at_any_moment_of_a_start_leaves_no_file() {
    for moment in 0..4 {
        let r = recording(&format!("moment-{moment}"));
        if moment == 0 {
            r.keep(Some(false));
        }
        let id = r.execution(RunMode::Headless);
        if moment == 1 {
            r.keep(Some(false));
        }
        let rec = r.t.record_begin(&id);
        if moment == 2 {
            r.keep(Some(false));
            assert!(rec.line.get().is_none(), "a wake message starts no thread");
        }
        rec.said(text("x"));
        if moment == 3 {
            until("a record", || r.files(&id) == 1);
            r.keep(Some(false));
        }
        rec.said(text("y"));
        rec.end(DONE);
        r.written();
        assert_eq!((r.files(&id), r.state(&id).as_deref()), (0, Some(if moment == 0 { "off" } else { "removed" })), "moment {moment}");
    }
}

/// D2 step 5: before the first file the row is read again. Here it changes with no mark set, as between the switch's write and its marks.
#[test]
fn a_row_that_left_kept_while_the_values_were_waited_for_makes_no_file() {
    let r = recording("row-again");
    let (id, rec) = r.recorder();
    let (held, hook) = holder("filter", 0);
    r.hook(hook);
    rec.said(text("x"));
    held.wait();
    r.row(&id, "removed");
    held.let_go.send(()).unwrap();
    rec.end(DONE);
    r.written();
    assert_eq!((r.files(&id), rec.mark()), (0, GO));
}

/// D6, D7: a run is live while its recorder is registered: it reads `going` after its end until the writer has written it, and a pass
/// neither ages nor sizes it away.
#[test]
fn a_run_whose_writer_is_not_done_reads_going_and_is_not_taken_for_its_age() {
    let r = recording("still-live");
    let (id, rec) = r.recorder();
    rec.said(text("x"));
    until("an entry", || r.says(&id).2 == 1);
    r.end(&id, &ago(40));
    assert_eq!(r.says(&id).0, S::Going);
    assert_eq!(r.pass(), 0);
    assert_eq!((r.files(&id), r.state(&id).as_deref()), (1, Some("kept")));
    rec.end(DONE);
    r.written();
    // once the writer has left, its own pass takes what is past its days
    until("the removal", || r.files(&id) == 0);
    assert_eq!(r.says(&id), (S::None, Some(Why::Removed), 0));
}

/// AC182: a host that is gone between two entries leaves the entries it wrote, and the next one reads them as incomplete.
#[test]
fn a_record_of_a_host_that_is_gone_is_incomplete_for_the_next_one() {
    let r = recording("gone-host");
    let (id, rec) = r.recorder();
    rec.said(text("one"));
    until("an entry", || r.says(&id).2 == 1);
    crate::host::tasks::engine_tests::host_ended(&r.t);
    let (next, _) = tasks_over(&r.d);
    next.reconcile();
    let got = next.transcript_get(&TranscriptGet { execution: id.clone(), after: None }).unwrap();
    assert_eq!((got.state, got.entries.len()), (S::Incomplete, 1));
}

/// A loud run: what it costs the thread that says it, and how long its writer takes to have it all on disk.
#[test]
fn a_loud_run_is_not_held_by_its_record() {
    let r = recording("loud");
    let (id, rec) = r.recorder();
    let from = Instant::now();
    for i in 0..2000 {
        rec.said(text(format!("line {i} of a run that talks a lot {}", "z".repeat(1000))));
    }
    let said = from.elapsed();
    rec.end(DONE);
    r.written();
    println!("LOUD 2000 messages of 1 KiB: said in {said:?}, written in {:?}", from.elapsed());
    assert!(said < Duration::from_secs(2), "{said:?}");
    assert_eq!(r.entries(&id).last().map(|e| e.kind), Some(TranscriptKind::End));
}

// ============================ R5b: real starts ============================

use super::super::Started;
use crate::host::runtime::{AdapterCaps, Registry, RunHandle, RunRequest, RunSink, RuntimeAdapter, RuntimeError};

/// The fake runtime as one that says no conversation.
struct Mute;

impl RuntimeAdapter for Mute {
    fn kind(&self) -> &'static str {
        "mute"
    }

    fn caps(&self) -> AdapterCaps {
        AdapterCaps { transcript: false, ..crate::host::runtime::fake::FakeAdapter.caps() }
    }

    fn start(&self, req: RunRequest, sink: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
        RuntimeAdapter::start(&crate::host::runtime::fake::FakeAdapter, req, sink)
    }
}

/// An adapter that holds a hook credential in memory, as one with a going interactive run does.
struct Hooked(String);

impl RuntimeAdapter for Hooked {
    fn kind(&self) -> &'static str {
        "hooked"
    }

    fn caps(&self) -> AdapterCaps {
        crate::host::runtime::fake::FakeAdapter.caps()
    }

    fn start(&self, req: RunRequest, sink: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
        RuntimeAdapter::start(&crate::host::runtime::fake::FakeAdapter, req, sink)
    }

    fn secrets(&self) -> Vec<String> {
        vec![self.0.clone()]
    }
}

/// A rig over a host whose runtimes are `adapter` and the fake one.
fn rig_with(name: &str, adapter: Arc<dyn RuntimeAdapter>) -> Rig {
    let mut r = rig(name);
    let mut registry = Registry::new();
    registry.register(adapter);
    registry.register(Arc::new(crate::host::runtime::fake::FakeAdapter));
    crate::host::tasks::engine_tests::host_ended(&r.t);
    let log = EventLog::open(&r.d.join("events"), 1).unwrap();
    r.t = Tasks::with_registry(Store::open(&r.d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)), registry);
    r.log = log;
    r
}

/// A script of the fake runtime: started, `steps`, and a success.
fn script(steps: &[serde_json::Value]) -> String {
    let mut all = vec![serde_json::json!({ "event": "started" })];
    all.extend_from_slice(steps);
    all.push(serde_json::json!({ "event": "finished", "outcome": "succeeded", "result": "done" }));
    serde_json::Value::Array(all).to_string()
}

fn says_text(t: &str) -> serde_json::Value {
    serde_json::json!({ "event": "said", "kind": "text", "text": t })
}

impl Rig {
    fn task(&self, prompt: &str) -> String {
        let new = NewTask { title: "a run".into(), prompt: prompt.into(), cwd: self.d.to_string_lossy().into_owned(), repo: None, legacy: None, grant: None };
        self.t.store.task_create(&new, &Decider::desktop()).unwrap().id
    }

    /// A headless run started as `execution.start` starts one; its id, or what the start answered instead.
    fn go(&self, runtime: &str, prompt: &str) -> Result<String, ErrorBody> {
        let start = ExecutionStart { task: self.task(prompt), runtime: Some(runtime.into()), ..Default::default() };
        match self.t.start_or_wait(&start, None)? {
            Started::Run { execution } => Ok(execution.id),
            other => panic!("{other:?}"),
        }
    }

    /// Waits until the run has ended and its writer has left.
    fn ran(&self, id: &str) {
        until("the end of the run", || self.t.execution(id).unwrap().outcome.is_some());
        self.written();
    }

    fn end_of(&self, id: &str) -> Option<String> {
        self.entries(id).into_iter().find(|e| e.kind == TranscriptKind::End).and_then(|e| e.outcome)
    }
}

/// AC166, AC175, AC177, item 4: the row is made with the Execution, and a headless run of the runtime is recorded from its start to its end.
#[test]
fn a_headless_run_makes_its_row_with_its_execution_and_is_recorded_to_its_end() {
    let r = rig_with("real", Arc::new(Mute));
    r.knows(|| Ok(std::iter::once(word()).collect()));
    let said = script(&[says_text("hello")]);
    let id = r.go("fake", &said).unwrap();
    r.ran(&id);
    assert_eq!((r.state(&id).as_deref(), r.says(&id).0), (Some("kept"), S::Kept));
    assert_eq!(r.entries(&id).iter().map(|e| (e.kind, e.text.clone())).collect::<Vec<_>>(), [(TranscriptKind::Text, Some("hello".into())), (TranscriptKind::End, None)]);
    // neither of these is a headless run: no row
    for mode in [RunMode::Interactive, RunMode::Terminal] {
        let other = r.execution(mode);
        assert_eq!(r.state(&other), None, "{mode:?}");
    }
    // a runtime that says no conversation, also after a restart
    let mute = r.go("mute", &said).unwrap();
    r.ran(&mute);
    assert_eq!((r.state(&mute).as_deref(), r.files(&mute)), (Some("runtime"), 0));
    let (next, _) = tasks_over(&r.d);
    assert_eq!(next.transcript_get(&TranscriptGet { execution: mute, after: None }).unwrap().reason, Some(Why::Runtime));
    // with the switch off
    r.keep(Some(false));
    let off = r.go("fake", &said).unwrap();
    r.ran(&off);
    assert_eq!((r.state(&off).as_deref(), r.files(&off)), (Some("off"), 0));
    let off = r.go("mute", &said).unwrap();
    r.ran(&off);
    assert_eq!(r.state(&off).as_deref(), Some("off"), "the switch is the reason before the runtime is");
    r.keep(Some(true));
    // the row and the run are one transaction: where the row cannot be made there is no run
    r.sql("CREATE TRIGGER no_row BEFORE INSERT ON transcripts BEGIN SELECT RAISE(ABORT, 'no row'); END");
    let before = r.count("executions");
    assert!(r.go("fake", &said).is_err());
    assert_eq!(r.count("executions"), before);
}

/// AC166: a step of a workflow run is recorded as any headless run is: what it was started for changes nothing.
#[test]
fn a_step_of_a_workflow_run_is_recorded() {
    let r = recording("step");
    r.t.role_save(&Role { id: "dev".into(), name: "Dev".into(), instruction: "You build.".into(), ..Default::default() }).unwrap();
    let answer = serde_json::json!({ "summary": "built", "findings": [], "trace": {} }).to_string();
    let task = serde_json::json!([{ "event": "started" }, says_text("from the step"), { "event": "finished", "outcome": "succeeded", "result": answer }]).to_string();
    let stage = Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "Stage s1".into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, steps: vec![WorkflowStep { retry: None, id: "a".into(), role: "dev".into(), task }], fix_loop: None, gate: String::new(), push: false };
    r.t.workflow_save(&Workflow { id: "wf".into(), name: "Flow".into(), description: String::new(), stages: vec![stage], builtin: None }).unwrap();
    r.t.wfrun_start(&WfRunStart { workflow: "wf".into(), task: "t".into(), cwd: r.d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() }, "desktop").unwrap();
    let step = || r.t.store.conn_for_tests().query_row("SELECT id FROM executions WHERE observed = 'exited'", [], |x| x.get::<_, String>(0)).ok();
    until("the end of the step", || step().is_some());
    let id = step().unwrap();
    r.written();
    assert_eq!(r.says(&id).0, S::Kept);
    assert_eq!(r.entries(&id).first().and_then(|e| e.text.clone()).as_deref(), Some("from the step"));
}

/// D4: the row may not take the reason at the moment the values cannot be read; the end of the run writes it once more.
#[test]
fn a_reason_the_row_did_not_take_is_written_again_at_the_end_of_the_run() {
    let r = rig("unread-again");
    r.knows(|| Err(Unread));
    let (id, rec) = r.recorder();
    r.sql("CREATE TRIGGER no_unread BEFORE UPDATE ON transcripts WHEN NEW.state = 'unread' BEGIN SELECT RAISE(ABORT, 'no'); END");
    rec.said(text("x"));
    until("the stop", || rec.mark() == GO);
    assert_eq!(r.state(&id).as_deref(), Some("kept"));
    r.sql("DROP TRIGGER no_unread");
    rec.end(DONE);
    r.written();
    assert_eq!((r.state(&id).as_deref(), r.says(&id)), (Some("unread"), (S::None, Some(Why::SecretsUnread), 0)));
}

/// D1: the three ends that are not the adapter's plain `Finished`: it did not start, the host could not announce the run, and a proposal
/// whose answer the host does not take.
#[test]
fn every_way_a_run_ends_closes_its_record_with_the_outcome_of_the_execution() {
    let r = recording("ends");
    // an adapter that does not start
    assert!(r.go("fake", "not a script").is_err());
    r.written();
    let id: String = r.t.store.conn_for_tests().query_row("SELECT id FROM executions ORDER BY rowid DESC LIMIT 1", [], |x| x.get(0)).unwrap();
    assert_eq!((r.says(&id).0, r.end_of(&id).as_deref()), (S::Kept, Some("failed")));
    // the host cannot announce the run it made
    r.sql("CREATE TRIGGER no_follow BEFORE UPDATE OF observed ON tasks BEGIN SELECT RAISE(ABORT, 'no'); END");
    assert!(r.go("fake", &script(&[])).is_err());
    r.sql("DROP TRIGGER no_follow");
    r.written();
    let id: String = r.t.store.conn_for_tests().query_row("SELECT id FROM executions ORDER BY rowid DESC LIMIT 1", [], |x| x.get(0)).unwrap();
    assert_eq!((r.says(&id).0, r.end_of(&id).as_deref()), (S::Kept, Some("failed")), "the run that was never announced");
    // a proposal the host turns into a failure after the adapter said it succeeded
    let task = r.task(&script(&[says_text("thinking of a plan")]));
    let run = r.t.propose_plan(&PlanPropose { task, runtime: Some("fake".into()), ..Default::default() }).unwrap();
    r.ran(&run.id);
    assert_eq!(r.t.execution(&run.id).unwrap().outcome, Some(RunOutcome::Failed));
    assert_eq!((r.says(&run.id).0, r.end_of(&run.id).as_deref()), (S::Kept, Some("failed")));
}

/// AC178, AC189: a record that cannot be written changes nothing of the run, and no word of a run reaches the events or the Task list.
#[test]
fn a_record_that_cannot_be_written_changes_nothing_of_the_run_and_its_words_reach_no_event() {
    let r = recording("unwritable");
    let watched = r.t.watch();
    let said = ["words", "only", "the", "record", "may", "hold"].join("-");
    let steps = [says_text(&said), serde_json::json!({ "event": "usage", "cost_usd": 0.5, "turns": 3 })];
    let facts = |id: &str| {
        let e = r.t.execution(id).unwrap();
        (e.outcome, e.result, e.cost_usd, e.turns)
    };
    let written = r.go("fake", &script(&steps)).unwrap();
    r.ran(&written);
    assert_eq!(r.says(&written).0, S::Kept);
    // a file where the folder would be; on Unix also a data folder that takes no new name
    std::fs::rename(r.folder(), r.d.join("away")).unwrap();
    std::fs::write(r.folder(), "a file").unwrap();
    let not = r.go("fake", &script(&steps)).unwrap();
    r.ran(&not);
    assert_eq!(facts(&not), facts(&written));
    assert_eq!((r.state(&not).as_deref(), r.says(&not)), (Some("failed"), (S::None, Some(Why::WriteFailed), 0)));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::remove_file(r.folder()).unwrap();
        std::fs::create_dir(r.folder()).unwrap();
        std::fs::set_permissions(r.folder(), std::fs::Permissions::from_mode(0o500)).unwrap();
        let closed = r.go("fake", &script(&steps)).unwrap();
        r.ran(&closed);
        std::fs::set_permissions(r.folder(), std::fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(facts(&closed), facts(&written));
        assert_eq!(r.state(&closed).as_deref(), Some("failed"));
    }
    let mut heard: Vec<String> = watched.try_iter().map(|e| serde_json::to_string(&e).unwrap()).collect();
    heard.extend(r.log.tail(0, 1000).iter().map(|e| e.to_string()));
    heard.push(serde_json::to_string(&r.t.list(&TaskList::default()).unwrap()).unwrap());
    assert!(heard.len() > 5);
    // the script is the Task's prompt, which its events leave out: the words are nowhere
    assert!(heard.iter().all(|h| !h.contains(&said)), "{:?}", heard.iter().find(|h| h.contains(&said)));
}

/// D4: a list that cannot be read is not a shorter list. No key store is asked with it, and the run has no record.
#[test]
fn a_list_of_names_that_cannot_be_read_is_unread_and_asks_no_key_store() {
    for broken in ["a damaged monitor", "the token names"] {
        let r = rig(&format!("unread-{}", broken.len()));
        r.t.records_token("the-token-of-a-test-host");
        if broken == "the token names" {
            r.sql("ALTER TABLE token_names RENAME TO away");
        } else {
            r.t.store.monitor_put(&HostMonitor { id: "mon-damaged".into(), created_at: "x".into(), ..Default::default() }, true).unwrap();
            r.sql("UPDATE host_monitors SET body = 'not json'");
        }
        let (id, rec) = r.recorder();
        rec.said(text("x"));
        rec.end(DONE);
        r.written();
        assert_eq!((r.state(&id).as_deref(), r.files(&id)), (Some("unread"), 0), "{broken}");
        #[cfg(not(windows))]
        assert_eq!(crate::keychain::fake_calls_for(&r.d), 0, "{broken}");
    }
}

/// The forms a value may come in: plain, base64 broken over two lines, hex, JSON escapes, and control characters between its letters.
fn forms(value: &str) -> Vec<String> {
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(value);
    let (a, b) = b64.split_at(b64.len() / 2);
    let between = |sep: &str| value.chars().map(String::from).collect::<Vec<_>>().join(sep);
    vec![
        value.to_string(),
        format!("{a}\n{b}"),
        value.bytes().map(|c| format!("{c:02x}")).collect(),
        value.chars().map(|c| format!("\\u{:04x}", c as u32)).collect(),
        between("\u{1b}[0m"),
        between("\u{200b}"),
        between("\0"),
    ]
}

/// AC172: a value of every row of D4 and of the shapes and names, in every form, as text, as input and as a result: no file of the data
/// folder holds it. Windows has no stand-in for its key store: a reading there asks the real Credential Manager for the fixed names, and
/// saving them would replace the owner's tokens. So there the reading is given the values, and the filter and the files are the same.
#[test]
fn no_value_the_host_knows_reaches_a_file_of_the_data_folder_in_any_form() {
    let canary = |tag: &str| ["zq", "canary", tag, "91b7"].join("-");
    let hook = canary("hook");
    let r = rig_with("canaries", Arc::new(Hooked(hook.clone())));
    let host = canary("host");
    let names = ["tracker:one", "discord:bot", "linear:api", "webhook:mon-2"];
    let saved: Vec<(&str, String)> = names.iter().map(|name| (*name, canary(&name.replace(':', ".")))).collect();
    let site_token = canary("sitetoken");
    let mut values: Vec<String> = saved.iter().map(|(_, value)| value.clone()).chain([host.clone(), site_token.clone()]).collect();
    #[cfg(not(windows))]
    {
        r.t.records_token(&host);
        r.t.store.monitor_put(&HostMonitor { id: "mon-1".into(), requests: vec![MonitorRequest { argv: vec!["x".into()], stdin: None, secret: Some("tracker:one".into()) }], created_at: "x".into(), ..Default::default() }, true).unwrap();
        r.t.store.monitor_put(&HostMonitor { id: "mon-2".into(), webhook: Some(Default::default()), created_at: "x".into(), ..Default::default() }, true).unwrap();
        for (name, value) in &saved {
            crate::keychain::set_typed(&r.d, name, value).unwrap();
        }
        // a site of the settings whose token a save named, with no monitor that names it
        r.t.monitor_secret_set(&MonitorSecret { name: format!("jira:{}.example", canary("site")), value: site_token.clone() }, CLIENT_DESKTOP).unwrap();
    }
    #[cfg(windows)]
    {
        let given = values.clone();
        r.knows(move || Ok(given.iter().cloned().collect()));
    }
    // the registry's own: no reading has it
    values.push(hook);
    #[cfg(target_os = "macos")]
    {
        r.t.audit.signer(&r.t.store, crate::host::audit::Class::Refused).ok().unwrap();
        values.push(r.t.audit.peek(&r.t.store).unwrap().expect("the audit key"));
    }
    // the shapes and the names, known to nobody
    let shaped = format!("ghp_{}", "A1b2C3d4E5".repeat(4));
    let (id, rec) = r.recorder();
    for value in &values {
        for form in forms(value) {
            rec.said(text(format!("see {form} there")));
            rec.said(call("Bash", "c", serde_json::json!({ "command": form, "list": [form] })));
            rec.said(result("c", &form));
        }
    }
    rec.said(text(format!("{shaped} and password={}", canary("named"))));
    values.extend([shaped, canary("named")]);
    rec.end(DONE);
    r.written();
    assert_eq!(r.state(&id).as_deref(), Some("kept"));
    let e = r.entries(&id);
    assert!(e.len() > values.len() * 3, "{}", e.len());
    fn walk(dir: &std::path::Path, all: &mut Vec<PathBuf>) {
        for x in std::fs::read_dir(dir).unwrap().flatten() {
            if x.path().is_dir() { walk(&x.path(), all) } else { all.push(x.path()) }
        }
    }
    // the pass the end asked for is over: on Windows a lock of the store can refuse the read of its files
    r.pass();
    let mut all = Vec::new();
    walk(&r.d, &mut all);
    // where there is no key store the values stand in the token file, which is what they are read from
    all.retain(|p| p.file_name().is_some_and(|n| n != crate::keychain::FILE));
    for path in all {
        let bytes = String::from_utf8_lossy(&std::fs::read(&path).unwrap()).into_owned();
        // what a reader makes of the file, with whatever stood between the letters taken out
        let bare: String = bytes.replace("\\u001b[0m", "").replace("\\u0000", "").replace('\u{200b}', "").replace("\\n", "").replace('\n', "");
        for value in &values {
            for form in forms(value) {
                assert!(!bytes.contains(&form), "{path:?} {form:?}");
            }
            assert!(!bare.contains(value.as_str()) && !bare.contains(&forms(value)[1].replace('\n', "")), "{path:?} {value}");
        }
    }
}

/// D4: a token a save gave to a site is matched though no monitor and no setting names it any more, also by the next host.
#[cfg(not(windows))]
#[test]
fn a_token_a_save_named_is_still_matched_by_the_next_host() {
    let r = rig("named-restart");
    let value = ["zq", "canary", "namedsite", "91b7"].join("-");
    r.t.monitor_secret_set(&MonitorSecret { name: format!("sentry:{value}.example"), value: value.clone() }, CLIENT_DESKTOP).unwrap();
    let id = r.execution(RunMode::Headless);
    crate::host::tasks::engine_tests::host_ended(&r.t);
    let (next, _) = tasks_over(&r.d);
    next.records_token("the-token-of-a-test-host");
    let recorder = next.record_begin(&id);
    recorder.said(text(format!("the token is {value} indeed")));
    recorder.end(DONE);
    next.records_wait(Duration::from_secs(30));
    assert_eq!(r.entries(&id)[0].text.as_deref(), Some("the token is *** indeed"));
}

// ============================ item 5: the host's stop ============================

use crate::host::lifecycle::{start, HostOptions, HostRuntime, StartError};

fn host_over(d: &std::path::Path, idle: Duration) -> HostRuntime {
    let mut up = None;
    until("the host", || {
        let mut o = HostOptions::new(d);
        o.idle = idle;
        match start(o) {
            Ok(rt) => up = Some(rt),
            // a test beside this one may hold a copy of the ended host's lock until its `exec`
            Err(StartError::AlreadyRunning) => {}
            Err(e) => panic!("{e:?}"),
        }
        up.is_some()
    });
    up.unwrap()
}

/// How a host is asked to end.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Ending {
    Kill,
    Graceful,
    Idle,
}

/// What holds the writer of the run when its host is asked to end.
#[derive(Clone, Copy, PartialEq)]
enum Holds {
    Nothing,
    /// The write of the end, let go when the host starts to wait for the writers.
    End,
    /// The write of the end, never let go while the host is there.
    Hung,
    /// The wait for the values, before the first word is written.
    Values,
}

/// A host with one run whose writer is as `holds` says, asked to end. How long it took to end, what the next host reads, and every byte of
/// the record.
fn stopped(name: &str, ending: Ending, holds: Holds) -> (Duration, TranscriptState, String) {
    // a folder no Desktop has used before the host: the one that connects then is accepted
    let dir = std::env::temp_dir().join(format!("ikeTerm-records-stop-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    // the Desktop's key, as the app makes it at its start: the graceful stop is asked by the Desktop
    crate::host_proto::proof::DesktopKey::ensure(&dir, "local").unwrap();
    let idle = if ending == Ending::Idle { Duration::from_millis(600) } else { Duration::from_secs(60) };
    let rt = host_over(&dir, idle);
    let t = rt.tasks().unwrap();
    // the second write of this run is its end
    let (held, hold) = if holds == Holds::Values { holder("filter", 0) } else { holder("append", 1) };
    let release = held.let_go.clone();
    // whether no writer was registered when the host came to wait for them
    let none_left = Arc::new(Mutex::new(None));
    let (seen, weak) = (none_left.clone(), Arc::downgrade(&t));
    *t.sweep.hook.lock().unwrap() = Some(Arc::new(move |point| {
        if holds != Holds::Nothing {
            hold(point);
        }
        if point == "records-wait" {
            if holds == Holds::End {
                let _ = release.send(());
            }
            *seen.lock().unwrap() = weak.upgrade().map(|t| t.records.live().is_empty());
        }
    }));
    // a mark has no string, so the writer of this real host asks no key store, on Windows the real one
    let says = if holds == Holds::Values { says_text("waited-for-words") } else { serde_json::json!({ "event": "said", "kind": "long" }) };
    let new = NewTask { title: "a run".into(), prompt: script(&[says]), cwd: dir.to_string_lossy().into_owned(), repo: None, legacy: None, grant: None };
    let task = t.store.task_create(&new, &Decider::desktop()).unwrap().id;
    let start = ExecutionStart { task, runtime: Some("fake".into()), ..Default::default() };
    let Started::Run { execution } = t.start_or_wait(&start, None).unwrap() else { panic!("a run") };
    if holds == Holds::Nothing {
        until("no writer", || t.execution(&execution.id).unwrap().outcome.is_some() && t.records.live().is_empty());
    } else {
        held.wait();
        until("the end of the run", || t.execution(&execution.id).unwrap().outcome.is_some());
    }
    let from = Instant::now();
    match ending {
        Ending::Kill => rt.stop(),
        Ending::Graceful => {
            let c = crate::host::client::HostClient::connect(&dir).unwrap();
            let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Graceful })).unwrap();
        }
        Ending::Idle => {}
    }
    rt.wait();
    let took = from.elapsed();
    if holds == Holds::Nothing {
        assert_eq!(*none_left.lock().unwrap(), Some(true), "with no recorder there is nothing for the stop to wait for");
    }
    let (next, _) = tasks_over(&dir);
    next.reconcile();
    let got = next.transcript_get(&TranscriptGet { execution: execution.id.clone(), after: None }).unwrap().state;
    let read = || std::fs::read_dir(dir.join("transcripts")).map(|all| all.map(|e| String::from_utf8_lossy(&std::fs::read(e.unwrap().path()).unwrap()).into_owned()).collect::<String>()).unwrap_or_default();
    let bytes = read();
    let _ = held.let_go.send(());
    until("the writer", || t.records.live().is_empty());
    let _ = std::fs::remove_dir_all(&dir);
    (took, got, bytes)
}

/// Item 5: every kind of stop waits for the writers: an end a writer still holds is written, a writer that hangs holds the host 3 s and no
/// more, and with no recorder a stop takes no longer than before.
#[test]
fn every_stop_of_a_host_waits_for_its_writers_and_for_no_more_than_three_seconds() {
    for ending in [Ending::Kill, Ending::Graceful, Ending::Idle] {
        let (took, got, _) = stopped(&format!("held-{ending:?}"), ending, Holds::End);
        assert_eq!(got, S::Kept, "{ending:?} after {took:?}");
    }
    let (took, got, _) = stopped("hung", Ending::Graceful, Holds::Hung);
    assert_eq!(got, S::Incomplete);
    assert!(took >= Duration::from_secs(3) && took < Duration::from_secs(9), "{took:?}");
    let (_, got, _) = stopped("free", Ending::Kill, Holds::Nothing);
    assert_eq!(got, S::Kept);
}

/// A host asked to stop while a writer waits for the values ends within its 3 s, and the word that waited is in no file.
#[cfg(not(windows))]
#[test]
fn a_stop_does_not_wait_for_a_writer_that_waits_for_the_values() {
    let (took, got, bytes) = stopped("values", Ending::Kill, Holds::Values);
    assert_eq!(got, S::Incomplete);
    assert!(took < Duration::from_secs(9), "{took:?}");
    assert!(!bytes.contains("waited-for-words"), "{bytes}");
}
