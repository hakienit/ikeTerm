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

/// A graph whose steps of the first stage have `policy` (step, extra, wait). Written to the store past `workflow.put`, so that these
/// tests are of the engine alone.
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

/// The log says which `running` line of a step is its wait: the lines of its starts have no `retry`.
#[test]
fn only_the_line_of_a_wait_tells_the_wait() {
    let (t, log, d) = rig("retry-line");
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    unfenced(&d);
    t.registry.set_confirms_ends(true);
    with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", &fails())], &[(0, 1, 0)]);
    let run = begin(&t, &d, "wf-r");
    ran_out(&t, &run.id);
    let running = || -> Vec<Value> { log.tail(0, 5000).into_iter().filter(|l| l["type"] == "wfrun.step" && l["data"]["step"] == "a" && l["data"]["at"] == "running").collect() };
    wait_for("the lines", || running().len() >= 3);
    let waits: Vec<Option<Value>> = running().iter().map(|l| l["data"].get("retry").cloned()).collect();
    assert_eq!(waits, [None, Some(json!({ "attempt": 2, "after": "failed", "wait": 0 })), None], "the start, the wait, the second start");
    let _ = std::fs::remove_dir_all(&d);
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
    unfenced(&d);
    with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", "do it")], &[(0, 1, 0)]);
    let run = begin(&t, &d, "wf-r");
    wait_for("the wait", || step_of(&t, &run.id, "s1", "a").retry.is_some());
    sql(&t, "UPDATE wf_runs SET restarted = 1 WHERE id = ?1", &[&run.id]);
    sql(&t, "UPDATE host_guard SET stopped_at = 'x' WHERE id = 1", &[]);
    confirmed.store(true, Ordering::SeqCst);
    let task = step_of(&t, &run.id, "s1", "a").task.unwrap();
    wait_for("the retry to be due", || t.retry_due(&run.id) || tries(&t, &task).len() > 1);
    t.engine_pass(&run.id);
    let step = step_of(&t, &run.id, "s1", "a");
    assert_eq!((tries(&t, &task).len(), asked.lock().unwrap().len()), (1, 1), "nothing started");
    assert!(step.state == StepState::Running && step.retry.is_some(), "the stop holds the step, it has not failed: {:?}", step.note);
    // the clock asks again while it stays due, so it starts once the stop is gone, also when nothing else wakes the run
    sql(&t, "UPDATE host_guard SET stopped_at = NULL WHERE id = 1", &[]);
    assert_eq!(ran_out(&t, &run.id).0, WfState::Done);
    assert_eq!(tries(&t, &task).len(), 2);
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
    /// `Yes` is said once, and `confirmed` then reads false.
    yes_once: bool,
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
        let said = match self.yes_once {
            true => self.confirmed.swap(false, Ordering::SeqCst),
            false => self.confirmed.load(Ordering::SeqCst),
        };
        match said {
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
    let t = host_on(&d, FailsOnce { asked: asked.clone(), confirmed: confirmed.clone(), fenced, yes_once: false }, "events");
    seed(&t);
    (t, d, asked, confirmed)
}

fn host_on(d: &std::path::Path, adapter: FailsOnce, events: &str) -> Arc<Tasks> {
    let mut registry = Registry::new();
    registry.register(Arc::new(adapter));
    let t = Tasks::with_registry(Store::open(d).unwrap(), EventLog::open(&d.join(events), 1).unwrap(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)), registry);
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    t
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
        // said, so that on a host with no fence too it is the stop that refuses, not a fence nobody told of
        sink.event(RunEvent::Fence { held: false });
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
    wait_for("the step to run", || step_of(&t, &run.id, "s1", "a").task.is_some_and(|task| t.get(&task).unwrap().executions.first().is_some_and(|e| t.runs.lock().unwrap().contains_key(&e.id))));
    let task = step_of(&t, &run.id, "s1", "a").task.unwrap();
    t.cancel_execution(&run_of(&t, &task).id).unwrap();
    let (state, step) = ran_out(&t, &run.id);
    assert_eq!((state, step.state, tries(&t, &task).len()), (WfState::Failed, StepState::Failed, 1));
    let _ = std::fs::remove_dir_all(&d);
}

/// IKE-496: what keeps the store's rewrite away, met in the rows the engine writes itself.
#[test]
fn a_rewrite_of_the_store_waits_for_a_step_that_runs_or_waits_to_be_tried_again_and_not_for_a_gate() {
    // owes a rewrite, then is asked to make it: whether it did
    let rewritten = |t: &Tasks| {
        t.store.conn_for_tests().execute_batch("PRAGMA application_id = 0").unwrap();
        let _ = t.store.scrub(true);
        t.store.conn_for_tests().query_row("PRAGMA application_id", [], |r| r.get::<_, i64>(0)).unwrap() != 0
    };
    let (t, _, d) = rig("rewrite-rows");
    unfenced(&d);
    two_stage_flows(&t);
    let hangs = begin(&t, &d, "wf-hang");
    wait_going(&t, &hangs.id);
    assert!(!rewritten(&t), "a step that hangs");
    t.wfrun_cancel(&hangs.id).unwrap();
    wait_for("its Execution to end", || t.store.headless_going().unwrap() == 0);
    wait_for("a rewrite with nothing left", || rewritten(&t));
    let gated = begin(&t, &d, "wf-gate");
    open_gate(&t, &gated.task_id);
    wait_for("a rewrite with a run at its gate", || rewritten(&t));
    let _ = std::fs::remove_dir_all(&d);

    let (t, d, _, confirmed) = once("rewrite-retry", false);
    with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", "do it")], &[(0, 2, 0)]);
    let run = begin(&t, &d, "wf-r");
    wait_for("the wait", || step_of(&t, &run.id, "s1", "a").retry.is_some());
    assert_eq!(t.store.headless_going().unwrap(), 0);
    assert!(!rewritten(&t), "a step that waits to be tried again");
    confirmed.store(true, Ordering::SeqCst);
    ran_out(&t, &run.id);
    wait_for("a rewrite after the run has ended", || rewritten(&t));
    let _ = std::fs::remove_dir_all(&d);
}

/// Starts the graph `wf-r` in the name of a rule, so it is not by hand.
fn begin_by_rule(t: &Tasks, d: &std::path::Path) -> WorkflowRun {
    let start = WfRunStart { workflow: "wf-r".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() };
    t.wfrun_start_by(&start, &crate::host::store::Decider::by("rule:r1")).unwrap()
}

/// 17.6: the stop ends a run that is not by hand, and the wait with it; a run started by hand goes on.
#[test]
fn the_stop_ends_the_wait_of_a_run_that_is_not_by_hand_and_of_no_other() {
    for by_rule in [true, false] {
        let (t, d, asked, confirmed) = once(if by_rule { "retry-stop-rule" } else { "retry-stop-hand" }, false);
        unfenced(&d);
        with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", "do it")], &[(0, 1, 0)]);
        let run = if by_rule { begin_by_rule(&t, &d) } else { begin(&t, &d, "wf-r") };
        wait_for("the wait", || step_of(&t, &run.id, "s1", "a").retry.is_some());
        let task = step_of(&t, &run.id, "s1", "a").task.unwrap();
        t.automatic_stop_and_wait(&super::super::switch::Stopper::Desktop).unwrap();
        confirmed.store(true, Ordering::SeqCst);
        let (state, step) = ran_out(&t, &run.id);
        let (want, attempts) = if by_rule { (WfState::Cancelled, 1) } else { (WfState::Done, 2) };
        assert_eq!((state, step.retry, tries(&t, &task).len(), asked.lock().unwrap().len()), (want, None, attempts, attempts), "by a rule: {by_rule}");
        let _ = std::fs::remove_dir_all(&d);
    }
}

#[test]
fn a_cancel_of_the_run_or_of_the_task_of_a_step_that_waits_starts_no_retry() {
    for of_task in [false, true] {
        let (t, d, asked, confirmed) = once(if of_task { "retry-cancel-task" } else { "retry-cancel-run" }, false);
        with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", "do it")], &[(0, 1, 0)]);
        let run = begin(&t, &d, "wf-r");
        wait_for("the wait", || step_of(&t, &run.id, "s1", "a").retry.is_some());
        let task = step_of(&t, &run.id, "s1", "a").task.unwrap();
        match of_task {
            true => assert!(t.cancel_task(&task).unwrap()),
            false => drop(t.wfrun_cancel(&run.id).unwrap()),
        }
        confirmed.store(true, Ordering::SeqCst);
        let (state, step) = ran_out(&t, &run.id);
        t.engine_pass(&run.id);
        assert_eq!((step.retry, tries(&t, &task).len(), asked.lock().unwrap().len()), (None, 1, 1), "of the task: {of_task}, {state:?} {:?}", step.note);
        assert_eq!(state == WfState::Cancelled, !of_task, "{state:?}");
        let _ = std::fs::remove_dir_all(&d);
    }
}

/// 17.7, block A, and AC50: a wait a new host finds ends as the run of one that restarted, and "Chạy tiếp" gives the step its attempts again.
#[test]
fn a_wait_that_a_new_host_finds_ends_the_run_and_it_can_be_run_again() {
    let (t, d, asked, confirmed) = once("retry-restart", false);
    with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", "do it")], &[(0, 1, 600)]);
    let run = begin(&t, &d, "wf-r");
    wait_for("the wait", || step_of(&t, &run.id, "s1", "a").retry.is_some());
    let task = step_of(&t, &run.id, "s1", "a").task.unwrap();
    host_ended(&t);
    drop(t);
    let next = host_on(&d, FailsOnce { asked: asked.clone(), confirmed, fenced: false, yes_once: false }, "events2");
    next.reconcile();
    let (state, step) = ran_out(&next, &run.id);
    assert_eq!((state, step.state, step.retry, step.note.as_deref()), (WfState::Failed, StepState::Failed, None, Some("the host restarted")));
    next.wfrun_resume(&run.id, "desktop").unwrap();
    assert_eq!(ran_out(&next, &run.id).0, WfState::Done);
    assert_eq!(tries(&next, &task), [(1, None), (2, None)]);
    let _ = std::fs::remove_dir_all(&d);
}

/// 17.5: the adapter may say `Yes` once only, so an answer whose write failed is kept and written later, not asked for anew.
#[test]
fn an_answer_is_kept_until_it_can_be_written() {
    let d = std::env::temp_dir().join(format!("iketerm-engine-retry-yes-once-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let confirmed = Arc::new(AtomicBool::new(true));
    let t = host_on(&d, FailsOnce { asked: Default::default(), confirmed: confirmed.clone(), fenced: false, yes_once: true }, "events");
    seed(&t);
    t.store.conn_for_tests().execute_batch("CREATE TRIGGER no_gone BEFORE UPDATE OF gone ON executions BEGIN SELECT RAISE(ABORT, 'x'); END").unwrap();
    with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", "do it")], &[(0, 1, 0)]);
    let run = begin(&t, &d, "wf-r");
    wait_for("the one `Yes`", || !confirmed.load(Ordering::SeqCst));
    t.store.conn_for_tests().execute_batch("DROP TRIGGER no_gone").unwrap();
    let (state, step) = ran_out(&t, &run.id);
    assert_eq!((state, tries(&t, &step.task.unwrap()).len()), (WfState::Done, 2));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn an_end_that_cannot_be_kept_is_no_confirmation() {
    let (t, d) = tried("retry-unkept");
    t.store.conn_for_tests().execute_batch("CREATE TRIGGER no_gone BEFORE UPDATE OF gone ON executions BEGIN SELECT RAISE(ABORT, 'x'); END").unwrap();
    *t.retries.give_up.lock().unwrap() = Some(Duration::from_millis(50));
    with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", &fails())], &[(0, 2, 0)]);
    let run = begin(&t, &d, "wf-r");
    let (state, step) = ran_out(&t, &run.id);
    assert_eq!((state, step.note, tries(&t, &step.task.unwrap()).len()), (WfState::Failed, Some(super::super::engine::retries::not_sure()), 1));
    let _ = std::fs::remove_dir_all(&d);
}

/// The stand-in's line for the tests of the app: it fails while its file holds no more lines than it says.
#[test]
fn the_stand_in_fails_as_often_as_its_file_says_and_writes_nothing_outside_the_folder() {
    for (name, file, state, attempts) in [("retry-first", "tried.txt", WfState::Done, 2), ("retry-outside", "../tried.txt", WfState::Failed, 1)] {
        let (t, d) = tried(name);
        let script = json!([{ "event": "started" }, { "event": "fail_first", "n": 1, "file": file }, { "event": "finished", "outcome": "succeeded", "result": answer("done", &[], json!({})) }]).to_string();
        with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", &script)], &[(0, 2, 0)]);
        let run = begin(&t, &d, "wf-r");
        let (got, step) = ran_out(&t, &run.id);
        assert_eq!((got, tries(&t, &step.task.unwrap()).len()), (state, attempts), "{file}");
        assert_eq!(std::fs::read_to_string(d.join("tried.txt")).map(|t| t.lines().count()).ok(), (state == WfState::Done).then_some(2), "{file}");
        assert!(!d.parent().unwrap().join("tried.txt").exists());
        let _ = std::fs::remove_dir_all(&d);
    }
}

/// 17.10: two steps side by side that both wait both start again, with a place for each and with one place for all.
#[test]
fn two_steps_that_wait_side_by_side_are_both_tried_again() {
    for limit in [None, Some(1)] {
        let (t, d) = tried(&format!("retry-both-{}", limit.unwrap_or(0)));
        t.place_limit(limit, &super::super::items::test_desktop(&d)).unwrap();
        let script = |file: &str| json!([{ "event": "started" }, { "event": "fail_first", "n": 1, "file": file }, { "event": "finished", "outcome": "succeeded", "result": answer("done", &[], json!({})) }]).to_string();
        with_policy(&t, "wf-r", Arrangement::Parallel, &[("a", "dev", &script("a.txt")), ("b", "qa", &script("b.txt"))], &[(0, 1, 0), (1, 1, 0)]);
        let run = begin(&t, &d, "wf-r");
        wait_for("the run to end", || run_state(&t, &run.id) != WfState::Running);
        assert_eq!(run_state(&t, &run.id), WfState::Done, "{limit:?}");
        for step in ["a", "b"] {
            assert_eq!(tries(&t, &step_of(&t, &run.id, "s1", step).task.unwrap()), [(1, None), (2, Some(1))], "{limit:?} {step}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }
}

/// 17.5: the pass that ends a step whose attempt was not confirmed ended may not be able to read the store: it is asked for again.
#[test]
fn a_wait_that_was_given_up_is_asked_for_until_a_pass_ends_it() {
    let (t, d, _, _) = once("retry-given-up", false);
    with_policy(&t, "wf-r", Arrangement::Sequence, &[("a", "dev", "do it")], &[(0, 1, 0)]);
    let run = begin(&t, &d, "wf-r");
    wait_for("the wait", || step_of(&t, &run.id, "s1", "a").retry.is_some());
    // as if no pass could read the store: the one asked for at the give up does nothing
    pause_run(&t, &run.id);
    *t.retries.give_up.lock().unwrap() = Some(Duration::ZERO);
    wait_for("a pass that did nothing", || super::super::engine::SKIPPED_RUNS.lock().unwrap().contains(&run.id));
    resume_run(&run.id);
    let (state, step) = ran_out(&t, &run.id);
    assert_eq!((state, step.state, step.retry), (WfState::Failed, StepState::Failed, None));
    let _ = std::fs::remove_dir_all(&d);
}

/// 17.8: from the put of a policy to the end of a run that needed it.
#[test]
fn a_policy_saved_by_a_put_is_what_the_run_goes_by() {
    let (t, d) = tried("retry-put");
    t.registry.set_confirms_ends(true);
    let script = json!([{ "event": "started" }, { "event": "fail_first", "n": 1, "file": "tried.txt" }, { "event": "finished", "outcome": "succeeded", "result": answer("done", &[], json!({})) }]).to_string();
    let mut w = Workflow { id: "wf-r".into(), name: "Flow".into(), description: String::new(), stages: vec![stage("s1", Arrangement::Sequence, &[("a", "dev", &script)])], builtin: None };
    w.stages[0].steps[0].retry = Some(Retry { extra: 1, wait: 0 });
    t.workflow_put(&WorkflowPut { workflow: w, roles: vec![], seen: None }, None).unwrap();
    let run = begin(&t, &d, "wf-r");
    let (state, step) = ran_out(&t, &run.id);
    assert_eq!(state, WfState::Done);
    assert_eq!(tries(&t, &step.task.unwrap()), [(1, None), (2, Some(1))]);
    let _ = std::fs::remove_dir_all(&d);
}

/// 17.8: every other writer of a workflow writes stage chains, and none of them keeps a policy.
#[test]
fn nothing_but_a_put_keeps_a_retry() {
    let (t, _, d) = rig("retry-writers");
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    t.registry.set_confirms_ends(true);
    let mut b = bundle("Tried", "ext-role");
    b.workflow.stages[0].steps[0].retry = Some(Retry { extra: 1, wait: 0 });
    let refused = |what: &str, e: ErrorBody| assert!(e.message.contains("no retry") || e.message.contains("tự thử lại"), "{what}: {e:?}");
    refused("workflow.import", t.workflow_import(&b).unwrap_err());
    let install = ExtInstall { manifest: manifest("acme.tried", "1", "edit", &[], 1), bundles: vec![b.clone()], source: "/src/acme".into(), module: None };
    refused("an extension", t.extension_install(&install).unwrap_err());
    // the Framework is not refused for it: that one stays out and is named, the rest is taken
    let plain = bundle("Plain", "ext-role").workflow;
    let plain = Workflow { id: "wf-plain".into(), ..plain };
    let took = t.framework_import(&FrameworkImport { roles: b.roles.clone(), workflows: vec![b.workflow.clone(), plain.clone()] }).unwrap();
    assert_eq!((took.workflows, took.left), (1, vec![b.workflow.id.clone()]));
    assert_eq!(t.workflow_list().unwrap().iter().map(|w| w.id.clone()).collect::<Vec<_>>(), [plain.id]);
    refused("workflow.save", t.workflow_save(&b.workflow).unwrap_err());
    assert!(t.graph_list().unwrap().is_empty() && t.extension_list().unwrap().is_empty());
    let _ = std::fs::remove_dir_all(&d);
}
