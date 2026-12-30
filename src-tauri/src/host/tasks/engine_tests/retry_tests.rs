//! A step that failed is tried again (V5-7; docs/v5-run-canvas-spec.md 17): the wait, the retry, and what ends a wait.

use super::*;
use crate::host::audit::{KeySource, MemKeys};
use crate::host::runtime::claude::sandbox;
use crate::host::runtime::{Gone, RunEvent, RunHandle, RunRequest, RunSink, RuntimeError};
use crate::host::runtime::Outcome;
use std::sync::atomic::{AtomicBool, Ordering};

/// A rig with a record that can be signed.
fn tried(name: &str) -> (Arc<Tasks>, std::path::PathBuf) {
    let (t, _, d) = rig(name);
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    (t, d)
}

fn sql(t: &Tasks, text: &str, values: &[&str]) {
    assert!(t.store.conn_for_tests().execute(text, rusqlite::params_from_iter(values)).unwrap() > 0, "{text}");
}

/// A script that fails: with the answer a run that succeeds gives, so that a test can turn the one into the other.
fn fails() -> String {
    script(0, "failed", &answer("done", &[], json!({})))
}

/// The same, with the answer `gone` gives for it.
fn fails_and_leaves(gone: &str, n: u32) -> String {
    let mut steps: Vec<Value> = serde_json::from_str(&fails()).unwrap();
    steps.insert(0, json!({ "event": "gone", "answer": gone, "n": n }));
    Value::Array(steps).to_string()
}

/// A graph whose steps of the first stage have `policy` (step, extra, wait). Written to the store past `workflow.put`, which takes none
/// until the host offers it.
fn with_policy(t: &Tasks, id: &str, arrangement: Arrangement, steps: &[(&str, &str, &str)], policy: &[(usize, u32, u32)]) {
    let mut stages = vec![stage("s1", arrangement, steps)];
    for (step, extra, wait) in policy {
        stages[0].steps[*step].retry = Some(Retry { extra: *extra, wait: *wait });
    }
    let w = Workflow { id: id.into(), name: format!("Flow {id}"), description: String::new(), stages, builtin: None };
    t.store.graph_put(&crate::host::graph::graph_of(&w), &[], None).unwrap();
}

fn tries(t: &Tasks, task: &str) -> Vec<(u32, Option<u32>)> {
    t.store.executions_of(task).unwrap().iter().map(|e| (e.attempt, t.store.execution_retry(&e.id).unwrap())).collect()
}

fn ran_out(t: &Tasks, run: &str) -> (WfState, RunStep) {
    wait_for("the run to end", || run_state(t, run) != WfState::Running);
    (run_state(t, run), step_of(t, run, "s1", "a"))
}

#[test]
fn a_failed_step_waits_then_is_tried_again_and_the_run_goes_on() {
    let (t, d, asked, confirmed) = once("retry-on", false);
    with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", "do it")], &[(0, 2, 1)]);
    let run = begin(&t, &d, "wf-r");
    wait_for("the wait", || step_of(&t, &run.id, "s1", "a").retry.is_some());
    let step = step_of(&t, &run.id, "s1", "a");
    let wait = step.retry.clone().unwrap();
    assert_eq!((step.state, wait.attempt, wait.after.as_str(), wait.wait), (StepState::Running, 2, "failed", 1));
    assert_eq!((run_state(&t, &run.id), asked.lock().unwrap().len()), (WfState::Running, 1));
    assert!(t.host.any_running(), "a host with a step that waits is not idle");
    confirmed.store(true, Ordering::SeqCst);
    let (state, after) = ran_out(&t, &run.id);
    assert_eq!((state, after.state, after.retry), (WfState::Done, StepState::Succeeded, None));
    assert_eq!(tries(&t, &step.task.unwrap()), [(1, None), (2, Some(1))]);
    let row = t.store.audit_rows().unwrap().into_iter().find(|r| r.kind == "wfrun.retried").unwrap();
    assert_eq!(row.target_id, format!("{}:s1:a", run.id));
    wait_for("the clock to end", || !t.host.any_running());
    let _ = std::fs::remove_dir_all(&d);
}

/// 17.7: once a run went on after a restart its retry is not by hand, so it starts nothing while the automatic work is stopped.
#[test]
fn a_retry_of_a_run_that_went_on_after_a_restart_is_not_by_hand() {
    let (t, d, asked, confirmed) = once("retry-by", false);
    with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", "do it")], &[(0, 1, 0)]);
    let run = begin(&t, &d, "wf-r");
    wait_for("the wait", || step_of(&t, &run.id, "s1", "a").retry.is_some());
    sql(&t, "UPDATE wf_runs SET restarted = 1 WHERE id = ?1", &[&run.id]);
    sql(&t, "UPDATE host_guard SET stopped_at = 'x' WHERE id = 1", &[]);
    confirmed.store(true, Ordering::SeqCst);
    let task = step_of(&t, &run.id, "s1", "a").task.unwrap();
    let gone = || t.store.conn_for_tests().query_row("SELECT COUNT(gone) FROM executions WHERE task_id = ?1", [&task], |r| r.get::<_, i64>(0)).unwrap();
    wait_for("the end of the attempt before", || gone() == 1);
    t.engine_pass(&run.id);
    let step = step_of(&t, &run.id, "s1", "a");
    assert_eq!((tries(&t, &task).len(), asked.lock().unwrap().len()), (1, 1), "nothing started");
    assert!(step.state == StepState::Running && step.retry.is_some(), "the stop holds the step, it has not failed: {:?}", step.note);
    t.wfrun_cancel(&run.id).unwrap();
    let _ = std::fs::remove_dir_all(&d);
}

/// 17.5: the retry of an attempt that ran fenced is asked to be fenced, and on a system with no fence there is none.
#[test]
fn the_retry_of_a_fenced_attempt_must_be_fenced() {
    let (t, d, asked, _) = once_fenced("retry-fenced", true, true);
    with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", "do it")], &[(0, 1, 0)]);
    let run = begin(&t, &d, "wf-r");
    ran_out(&t, &run.id);
    let must: Vec<bool> = asked.lock().unwrap().iter().map(|r| r.must_fence).collect();
    match sandbox::fences(&sandbox::run_state(&d)) {
        true => assert_eq!(must, [false, true]),
        false => assert_eq!(must, [false]),
    }
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn the_tries_of_a_policy_run_out_and_the_run_fails() {
    let (t, d) = tried("retry-out");
    with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", &fails())], &[(0, 2, 0)]);
    let run = begin(&t, &d, "wf-r");
    let (state, step) = ran_out(&t, &run.id);
    assert_eq!((state, step.state, step.retry), (WfState::Failed, StepState::Failed, None));
    assert_eq!(tries(&t, &step.task.unwrap()), [(1, None), (2, Some(1)), (3, Some(2))]);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn nothing_is_tried_again_without_a_policy_or_where_the_end_of_a_run_is_not_confirmed() {
    for (name, policy, confirms) in [("none", &[] as &[(usize, u32, u32)], true), ("unconfirmed", &[(0, 2, 0)], false)] {
        let (t, d) = tried(&format!("retry-{name}"));
        t.registry.set_confirms_ends(confirms);
        with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", &fails())], policy);
        let run = begin(&t, &d, "wf-r");
        let (state, step) = ran_out(&t, &run.id);
        assert_eq!((state, step.note, tries(&t, &step.task.unwrap()).len()), (WfState::Failed, None, 1), "{name}");
        let _ = std::fs::remove_dir_all(&d);
    }
}

#[test]
fn an_attempt_not_confirmed_ended_is_not_tried_again() {
    for (answer, n, names) in [("never", 0, None), ("notsure", 0, None), ("other", 4242, Some("4242"))] {
        let (t, d) = tried(&format!("retry-gone-{answer}"));
        *t.retries.give_up.lock().unwrap() = Some(Duration::from_millis(50));
        with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", &fails_and_leaves(answer, n))], &[(0, 2, 0)]);
        let run = begin(&t, &d, "wf-r");
        let (state, step) = ran_out(&t, &run.id);
        let note = step.note.unwrap_or_default();
        assert_eq!((state, step.state, tries(&t, &step.task.unwrap()).len()), (WfState::Failed, StepState::Failed, 1), "{answer}: {note}");
        match names {
            Some(number) => assert!(note.contains(number), "{note}"),
            None => assert_eq!(note, super::super::engine::retries::not_sure(), "{answer}"),
        }
        let _ = std::fs::remove_dir_all(&d);
    }
}

#[test]
fn a_step_beside_it_that_fails_for_good_ends_the_wait() {
    let (t, d) = tried("retry-beside");
    let slow = script(300, "failed", "no");
    with_policy(&t, "wf-r", Arrangement::Parallel, &[("a", "dev", &fails()), ("b", "qa", &slow)], &[(0, 2, 600)]);
    let run = begin(&t, &d, "wf-r");
    let (state, step) = ran_out(&t, &run.id);
    assert_eq!((state, step.state, step.retry), (WfState::Failed, StepState::Failed, None));
    assert!(step.note.is_some());
    assert_eq!(tries(&t, &step.task.unwrap()).len(), 1);
    wait_for("the clock to end", || !t.host.any_running());
    let _ = std::fs::remove_dir_all(&d);
}

/// 17.5: an attempt that ran fenced is retried fenced or not at all; one that did not stays without a fence only for who may run so.
#[test]
fn a_retry_keeps_the_fence_of_the_attempt_before() {
    let (t, d) = tried("retry-fence");
    let fences = sandbox::fences(&sandbox::run_state(&d));
    for before in [Some(true), None] {
        assert_eq!(t.retry_fence(before, "desktop").ok(), fences.then_some(true), "{before:?}");
    }
    assert_eq!(t.retry_fence(Some(false), "desktop"), Ok(false), "by hand, as the attempt before ran");
    assert_eq!(t.retry_fence(Some(false), "rule:r1").is_ok(), fences);
    let _ = std::fs::remove_dir_all(&d);
}

/// Keeps what it was asked. The first run of it fails and every one after succeeds. Its ends are confirmed once `confirmed` is set;
/// `fenced`: what each run says of its fence.
struct FailsOnce {
    asked: Arc<Mutex<Vec<RunRequest>>>,
    confirmed: Arc<AtomicBool>,
    fenced: bool,
}

struct Ended;

impl RunHandle for Ended {
    fn cancel(&self) {}
}

impl RuntimeAdapter for FailsOnce {
    fn kind(&self) -> &'static str {
        "fake"
    }
    fn caps(&self) -> AdapterCaps {
        AdapterCaps { modes: vec![RunMode::Headless], resume: false, structured_usage: false, permission_rules: true, transcript: false }
    }
    fn start(&self, req: RunRequest, sink: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
        let first = {
            let mut asked = self.asked.lock().unwrap();
            asked.push(req);
            asked.len() == 1
        };
        let outcome = if first { Outcome::Failed("no".into()) } else { Outcome::Succeeded };
        sink.event(RunEvent::Fence { held: self.fenced });
        sink.event(RunEvent::Started { runtime_session: None, version: None });
        sink.event(RunEvent::Finished { outcome, result: Some(answer("done", &[], json!({}))), exit_code: None });
        Ok(Arc::new(Ended))
    }
    fn gone(&self, _execution: &str) -> Gone {
        match self.confirmed.load(Ordering::SeqCst) {
            true => Gone::Yes,
            false => Gone::NotYet { other: None },
        }
    }
    fn confirms_ends(&self) -> bool {
        true
    }
}

type Once = (Arc<Tasks>, std::path::PathBuf, Arc<Mutex<Vec<RunRequest>>>, Arc<AtomicBool>);

fn once(name: &str, confirmed: bool) -> Once {
    once_fenced(name, confirmed, false)
}

fn once_fenced(name: &str, confirmed: bool, fenced: bool) -> Once {
    let d = std::env::temp_dir().join(format!("iketerm-engine-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let (asked, confirmed) = (Arc::new(Mutex::new(Vec::new())), Arc::new(AtomicBool::new(confirmed)));
    let mut registry = Registry::new();
    registry.register(Arc::new(FailsOnce { asked: asked.clone(), confirmed: confirmed.clone(), fenced }));
    let t = Tasks::with_registry(Store::open(&d).unwrap(), EventLog::open(&d.join("events"), 1).unwrap(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)), registry);
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    seed(&t);
    (t, d, asked, confirmed)
}

/// 17.4 and 17.5: the runs of a step with a policy are followed, and the one that tries again is told that an earlier one may have acted.
#[test]
fn the_retry_is_followed_and_told_that_an_earlier_attempt_may_have_acted() {
    let (t, d, asked, _) = once("retry-told", true);
    with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", "do it"), ("b", "qa", "look")], &[(0, 1, 0)]);
    let run = begin(&t, &d, "wf-r");
    let (state, step) = ran_out(&t, &run.id);
    assert_eq!(state, WfState::Done);
    assert_eq!(tries(&t, &step.task.unwrap()), [(1, None), (2, Some(1))]);
    let told: Vec<(bool, bool)> = asked.lock().unwrap().iter().map(|r| (r.track, r.append_system_prompt.as_deref().is_some_and(|w| w.contains("An earlier attempt at this step")))).collect();
    assert_eq!(told, [(true, false), (true, true), (false, false)], "(followed, told): the step, its retry, the step with no policy");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_step_that_waits_holds_none_of_the_places() {
    let (t, d) = tried("retry-places");
    t.place_limit(Some(1), &super::super::items::test_desktop(&d)).unwrap();
    with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", &fails())], &[(0, 1, 600)]);
    save(&t, "wf-o", vec![stage("s1", Arrangement::Sequence, &[("a", "dev", &ok("fine", json!({})))])]);
    let waits = begin(&t, &d, "wf-r");
    wait_for("the wait", || step_of(&t, &waits.id, "s1", "a").retry.is_some());
    let other = begin(&t, &d, "wf-o");
    wait_for("the other run", || run_state(&t, &other.id) == WfState::Done);
    assert!(step_of(&t, &waits.id, "s1", "a").retry.is_some(), "and it still waits");
    t.wfrun_cancel(&waits.id).unwrap();
    wait_for("the clock to end", || !t.host.any_running());
    assert_eq!(tries(&t, &step_of(&t, &waits.id, "s1", "a").task.unwrap()), [(1, None)]);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_step_that_waits_takes_no_turn_of_its_stage() {
    let (t, d) = tried("retry-turn");
    with_policy(&t, "wf-r", Arrangement::Parallel, &[("a", "dev", &fails()), ("b", "qa", &ok("fine", json!({})))], &[(0, 1, 600)]);
    let run = t.wfrun_start(&WfRunStart { workflow: "wf-r".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), max_parallel: Some(1), ..Default::default() }, "desktop").unwrap();
    wait_for("the step beside it", || step_of(&t, &run.id, "s1", "b").state == StepState::Succeeded);
    assert!(step_of(&t, &run.id, "s1", "a").retry.is_some(), "and it still waits");
    t.wfrun_cancel(&run.id).unwrap();
    wait_for("the clock to end", || !t.host.any_running());
    let _ = std::fs::remove_dir_all(&d);
}

/// 17.2: a failure that another try cannot help is not tried again.
#[test]
fn a_run_that_reached_its_budget_is_not_tried_again() {
    let (t, d) = tried("retry-budget");
    let spent = json!([{ "event": "started" }, { "event": "finished", "outcome": "failed", "reason": "reached the maximum budget" }]).to_string();
    with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", &spent)], &[(0, 2, 0)]);
    let run = begin(&t, &d, "wf-r");
    let (state, step) = ran_out(&t, &run.id);
    assert_eq!((state, tries(&t, &step.task.unwrap()).len()), (WfState::Failed, 1));
    let _ = std::fs::remove_dir_all(&d);
}

/// Says it failed when it is asked to stop: a run that had printed its error and not yet ended.
struct FailsAsItStops(Mutex<Option<Arc<dyn RunSink>>>);

struct Stops(Arc<dyn RunSink>);

impl RunHandle for Stops {
    fn cancel(&self) {
        // from another thread, as an adapter does: the host asks for the stop under a lock that the end of a run takes too
        let sink = self.0.clone();
        std::thread::spawn(move || sink.event(RunEvent::Finished { outcome: Outcome::Failed("no".into()), result: None, exit_code: None }));
    }
}

impl RuntimeAdapter for FailsAsItStops {
    fn kind(&self) -> &'static str {
        "fake"
    }
    fn caps(&self) -> AdapterCaps {
        AdapterCaps { modes: vec![RunMode::Headless], resume: false, structured_usage: false, permission_rules: true, transcript: false }
    }
    fn start(&self, _req: RunRequest, sink: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
        sink.event(RunEvent::Started { runtime_session: None, version: None });
        *self.0.lock().unwrap() = Some(sink.clone());
        Ok(Arc::new(Stops(sink)))
    }
    fn gone(&self, _execution: &str) -> Gone {
        Gone::Yes
    }
    fn confirms_ends(&self) -> bool {
        true
    }
}

#[test]
fn an_attempt_the_owner_stops_is_not_tried_again_when_it_then_ends_as_failed() {
    let d = std::env::temp_dir().join(format!("iketerm-engine-retry-stopped-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let mut registry = Registry::new();
    registry.register(Arc::new(FailsAsItStops(Mutex::new(None))));
    let t = Tasks::with_registry(Store::open(&d).unwrap(), EventLog::open(&d.join("events"), 1).unwrap(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)), registry);
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    seed(&t);
    with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", "do it")], &[(0, 2, 0)]);
    let run = begin(&t, &d, "wf-r");
    wait_for("the step to run", || step_of(&t, &run.id, "s1", "a").task.is_some_and(|task| t.runs.lock().unwrap().contains_key(&run_of(&t, &task).id)));
    let task = step_of(&t, &run.id, "s1", "a").task.unwrap();
    t.cancel_execution(&run_of(&t, &task).id).unwrap();
    let (state, step) = ran_out(&t, &run.id);
    assert_eq!((state, step.state, tries(&t, &task).len()), (WfState::Failed, StepState::Failed, 1));
    let _ = std::fs::remove_dir_all(&d);
}
