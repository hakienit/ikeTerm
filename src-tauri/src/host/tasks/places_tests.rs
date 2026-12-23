//! The limit of headless runs (V3-4, IKE-379). The runs here go until the test ends them, and every wait has a deadline.
use super::places::Of;
use super::*;
use crate::host::eventlog::EventLog;
use crate::host::runtime::{AdapterCaps, RuntimeAdapter};
use crate::host::store::{Decider, Store};
use crate::host::{NoObserver, RING_BYTES};
use crate::host_proto::RunState as WfState;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicU32;

#[derive(Clone)]
struct Run {
    execution: String,
    prompt: String,
    sink: Arc<dyn RunSink>,
}

/// Every run started, in order, and the most headless ones the store showed going at a start.
#[derive(Default)]
struct Held {
    runs: Mutex<Vec<Run>>,
    most: AtomicU32,
    tasks: OnceLock<Weak<Tasks>>,
}

struct Holds(Arc<Held>);
struct Handle(Arc<dyn RunSink>);

impl RunHandle for Handle {
    fn cancel(&self) {
        let sink = self.0.clone();
        std::thread::spawn(move || sink.event(RunEvent::Finished { outcome: Outcome::Cancelled, result: None, exit_code: None }));
    }
}

impl RuntimeAdapter for Holds {
    fn kind(&self) -> &'static str {
        "fake"
    }
    fn caps(&self) -> AdapterCaps {
        AdapterCaps { modes: vec![RunMode::Headless, RunMode::Interactive], resume: false, structured_usage: false, permission_rules: true }
    }
    fn start(&self, req: RunRequest, sink: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
        if let Some(t) = self.0.tasks.get().and_then(Weak::upgrade) {
            self.0.most.fetch_max(t.store.headless_going().unwrap(), Ordering::SeqCst);
        }
        sink.event(RunEvent::Started { runtime_session: None, version: None });
        self.0.runs.lock().unwrap().push(Run { execution: req.execution, prompt: req.prompt, sink: sink.clone() });
        Ok(Arc::new(Handle(sink)))
    }
}

struct Rig {
    t: Arc<Tasks>,
    held: Arc<Held>,
    log: Arc<EventLog>,
    d: PathBuf,
}

impl Drop for Rig {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.d);
    }
}

fn open(d: &Path, events: &str) -> (Arc<Tasks>, Arc<Held>, Arc<EventLog>) {
    let held = Arc::new(Held::default());
    let mut registry = Registry::new();
    registry.register(Arc::new(Holds(held.clone())));
    let log = EventLog::open(&d.join(events), 1).unwrap();
    let t = Tasks::with_registry(Store::open(d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)), registry);
    held.tasks.set(Arc::downgrade(&t)).unwrap();
    (t, held, log)
}

fn rig(name: &str) -> Rig {
    let d = std::env::temp_dir().join(format!("iketerm-places-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let (t, held, log) = open(&d, "events");
    crate::host::runtime::claude::sandbox::allow_unfenced_for_tests(&d);
    for id in ["qa", "fixer"] {
        t.role_save(&Role { id: id.into(), name: id.into(), instruction: "You work.".into(), ..Default::default() }).unwrap();
    }
    Rig { t, held, log, d }
}

fn wait_for(what: &str, mut f: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(30);
    while !f() {
        assert!(Instant::now() < end, "gave up waiting for {what}");
        std::thread::sleep(Duration::from_millis(5));
    }
}

impl Rig {
    fn limit(&self, n: Option<u32>) {
        self.t.place_limit(n, &super::items::test_desktop(&self.d)).unwrap();
    }

    fn task(&self, prompt: &str) -> Task {
        self.t.create(&NewTask { title: "Owner".into(), prompt: prompt.into(), cwd: self.d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap()
    }

    fn start(&self, task: &str) -> Result<Execution, ErrorBody> {
        self.t.start(&ExecutionStart { task: task.into(), runtime: Some("fake".into()), ..Default::default() })
    }

    /// The owner's own start of a new Task, which must be taken.
    fn own(&self) -> Execution {
        self.start(&self.task("own").id).unwrap()
    }

    fn refused_for_a_place(&self) {
        let task = self.task("refused");
        let e = self.start(&task.id).unwrap_err();
        assert_eq!(e.code, ErrorCode::Exists, "{}", e.message);
        assert_eq!((self.t.task(&task.id).unwrap().observed, self.t.get(&task.id).unwrap().executions.len()), (TaskObserved::New, 0));
    }

    fn started(&self) -> usize {
        self.held.runs.lock().unwrap().len()
    }

    /// The `n`th run started (from 0), once it has.
    fn nth(&self, n: usize) -> (String, String) {
        wait_for(&format!("run {n} to start"), || self.started() > n);
        let r = self.held.runs.lock().unwrap()[n].clone();
        (r.execution, r.prompt)
    }

    /// Ends a run as its adapter does, so that all that follows an end follows.
    fn end_with(&self, execution: &str, outcome: Outcome, result: &str) {
        let sink = self.held.runs.lock().unwrap().iter().find(|r| r.execution == execution).unwrap().sink.clone();
        sink.event(RunEvent::Finished { outcome, result: Some(result.to_string()), exit_code: None });
    }

    fn end(&self, execution: &str) {
        self.end_with(execution, Outcome::Succeeded, &answer(&[], None));
    }

    /// Waits until no pass that was asked for is still to run: the engine pass that asked holds `sched` until it has asked.
    fn quiet(&self) {
        drop(self.t.sched.lock().unwrap());
        wait_for("the passes to be done", || self.t.places.pending.load(Ordering::SeqCst) == 0);
    }

    /// The lần chạy ends in the store and nowhere else: no Task follows and no pass is asked for.
    fn ends_unheard(&self, execution: &str, outcome: RunOutcome) {
        let result = Some(answer(&[], None));
        self.t.store.execution_update(execution, &ExecutionPatch { observed: Some(ExecutionObserved::Exited), outcome: Some(outcome), result, ..Default::default() }).unwrap();
    }

    fn going(&self) -> u32 {
        self.t.store.headless_going().unwrap()
    }

    /// Who waits, in order.
    fn line(&self) -> Vec<Of> {
        self.t.place_list().unwrap().waiting.into_iter().map(|w| w.run.map(Of::Run).or_else(|| w.plan.map(Of::Plan)).unwrap()).collect()
    }

    fn waits(&self, line: &[&Of]) {
        wait_for(&format!("the line to be {line:?}"), || self.line().iter().collect::<Vec<_>>() == line);
    }

    /// A workflow of one stage of steps `(id, role, task)`.
    fn flow(&self, id: &str, arrangement: Arrangement, steps: &[(&str, &str)], fix: Option<FixLoop>) {
        let steps = steps.iter().map(|(sid, task)| WorkflowStep { id: (*sid).into(), role: "qa".into(), task: (*task).into() }).collect();
        let stage = Stage { id: "s1".into(), name: "S1".into(), arrangement, mode: StageMode::Auto, steps, fix_loop: fix, gate: String::new(), push: false };
        self.t.workflow_save(&Workflow { id: id.into(), name: id.into(), description: String::new(), stages: vec![stage], builtin: None }).unwrap();
    }

    fn run(&self, flow: &str, by: &str) -> (String, Of) {
        let a = WfRunStart { workflow: flow.into(), task: "t".into(), cwd: self.d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() };
        let id = self.t.wfrun_start_by(&a, &Decider::by(by.to_string())).map_err(ErrorBody::from).unwrap().id;
        (id.clone(), Of::Run(id))
    }

    fn state(&self, run: &str) -> WfState {
        self.t.wfrun_get(run).unwrap().state
    }

    fn step(&self, run: &str, step: &str) -> RunStep {
        self.t.wfrun_get(run).unwrap().stages.remove(0).steps.into_iter().find(|s| s.id == step).unwrap()
    }

    /// An approved Plan of steps that wait for no other, and its root.
    fn plan(&self, keys: &[&str]) -> (String, Of) {
        let root = self.task("root");
        let steps: Vec<Step> = keys.iter().map(|k| Step::new(k, k, &format!("plan step {k}"), vec![], false)).collect();
        let plan = self.t.store.plan_create(&root.id, None, &steps).unwrap();
        self.t.decide_plan(&PlanDecide { id: plan.id.clone(), approve: true, runtime: Some("fake".into()), ..Default::default() }, "desktop").unwrap();
        (plan.id.clone(), Of::Plan(plan.id))
    }

    fn plan_step(&self, plan: &str, key: &str) -> Step {
        self.t.plan_get(plan).unwrap().steps.into_iter().find(|s| s.key == key).unwrap()
    }

    /// Nothing was started, failed or refused for the step of `task`: it reads `new`, has no run, and no event says more than that it was made.
    fn untouched(&self, task: &str) {
        assert_eq!((self.t.task(task).unwrap().observed, self.t.get(task).unwrap().executions.len()), (TaskObserved::New, 0));
        let kinds: Vec<String> = self.log.tail(0, 5000).into_iter().filter(|e| e["data"]["task"] == task).map(|e| e["type"].as_str().unwrap().to_string()).collect();
        assert_eq!(kinds, ["task.created"]);
    }
}

fn answer(findings: &[&str], subtask: Option<&str>) -> String {
    let findings: Vec<Value> = findings.iter().map(|s| json!({ "severity": s, "text": "look" })).collect();
    let mut a = json!({ "summary": "done", "findings": findings, "trace": {} });
    if let Some(title) = subtask {
        a["subtasks"] = json!([{ "title": title, "prompt": "Update the docs" }]);
    }
    a.to_string()
}

#[test]
fn with_no_limit_twenty_runs_go_and_the_next_starts_and_no_step_waits() {
    let r = rig("none");
    for _ in 0..21 {
        r.own();
    }
    r.flow("wf", Arrangement::Sequence, &[("a", "work")], None);
    r.run("wf", "desktop");
    r.nth(21);
    let got = r.t.place_list().unwrap();
    assert_eq!((got.limit, got.going, got.waiting.len()), (None, 22, 0));
}

#[test]
fn the_limit_is_set_read_and_cleared_kept_over_a_restart_and_each_change_is_logged_with_who() {
    let r = rig("limit");
    let by = super::items::test_desktop(&r.d);
    for bad in [0, 65, u32::MAX] {
        for (lang, words) in [("vi", "từ 1 đến 64"), ("en", "1 to 64")] {
            let e = crate::lang::as_if(lang, || r.t.place_limit(Some(bad), &by)).unwrap_err();
            assert!(e.code == ErrorCode::InvalidArgs && e.message.contains(words), "{e:?}");
        }
    }
    assert_eq!(r.t.place_list().unwrap().limit, None);
    r.limit(Some(64));
    r.limit(Some(3));
    let (next, _, _) = open(&r.d, "events2");
    assert_eq!(next.place_list().unwrap().limit, Some(3), "kept over a restart");
    r.limit(None);
    assert_eq!(r.t.place_list().unwrap().limit, None);
    let said: Vec<Value> = r.log.tail(0, 100).into_iter().filter(|e| e["type"] == "place.limit").map(|e| e["data"].clone()).collect();
    assert_eq!(said, [json!({ "limit": 64, "by": by.id() }), json!({ "limit": 3, "by": by.id() }), json!({ "limit": null, "by": by.id() })]);
    // a stored value that is no limit: nothing starts on it, and nothing is made
    r.t.store.conn_for_tests().execute("UPDATE run_limit SET max = 0", []).unwrap();
    let task = r.task("x");
    assert_eq!(r.start(&task.id).unwrap_err().code, ErrorCode::Internal);
    assert_eq!(r.t.get(&task.id).unwrap().executions.len(), 0);
}

#[test]
fn above_the_limit_the_owners_own_start_is_refused_in_both_languages_and_leaves_the_task_as_it_was() {
    let r = rig("refuse");
    r.limit(Some(1));
    let failed = r.task("failed");
    let e = r.start(&failed.id).unwrap();
    r.end_with(&e.id, Outcome::Failed("x".into()), "");
    r.own();
    for (lang, words) in [("vi", "host đang chạy đủ 1 lần chạy"), ("en", "the host already runs 1 runs, its limit")] {
        let task = r.task("x");
        let e = crate::lang::as_if(lang, || r.start(&task.id)).unwrap_err();
        assert_eq!((e.code, e.message.as_str()), (ErrorCode::Exists, words));
    }
    r.refused_for_a_place();
    let again = r.start(&failed.id).unwrap_err();
    assert_eq!((again.code, r.t.task(&failed.id).unwrap().observed), (ErrorCode::Exists, TaskObserved::Failed));
    // a Plan proposal is a headless run like any other
    let root = r.task("root");
    let e = r.t.propose_plan(&PlanPropose { task: root.id.clone(), runtime: Some("fake".into()), ..Default::default() }).unwrap_err();
    assert_eq!(e.code, ErrorCode::Exists, "{}", e.message);
    // what is refused today is refused with today's words first
    let gone = r.task("gone");
    r.t.cancel_task(&gone.id).unwrap();
    let e = r.start(&gone.id).unwrap_err();
    assert!(e.code == ErrorCode::InvalidArgs && e.message.contains("is cancelled"), "{e:?}");
    // a terminal run is not counted and starts with no place free
    let shell: Vec<String> = if cfg!(windows) { ["cmd", "/c", "exit 0"].map(String::from).to_vec() } else { ["sh", "-c", "exit 0"].map(String::from).to_vec() };
    let term = r.task("term");
    r.t.start(&ExecutionStart { task: term.id, session: Some("places-term".into()), cols: Some(80), rows: Some(24), argv: shell, cwd: Some(r.d.to_string_lossy().into()), ..Default::default() }).unwrap();
    let talk = r.task("talk");
    r.t.start(&ExecutionStart { task: talk.id, runtime: Some("fake".into()), mode: Some(RunMode::Interactive), session: Some("places-talk".into()), cols: Some(80), rows: Some(24), argv: vec!["claude".into()], ..Default::default() }).unwrap();
    assert_eq!((r.going(), r.line().len()), (1, 0), "neither is counted, and the owner's start never enters the line");
}

#[test]
fn starts_from_many_threads_at_once_never_make_more_runs_than_the_limit() {
    let r = rig("threads");
    r.limit(Some(3));
    let tasks: Vec<String> = (0..6).map(|_| r.task("x").id).collect();
    let gate = std::sync::Barrier::new(tasks.len());
    let answers: Vec<Result<Execution, ErrorBody>> = std::thread::scope(|s| {
        let going: Vec<_> = tasks.iter().map(|id| s.spawn(|| (gate.wait(), r.start(id)).1)).collect();
        going.into_iter().map(|j| j.join().unwrap()).collect()
    });
    assert_eq!(answers.iter().filter(|a| a.is_ok()).count(), 3);
    assert!(answers.iter().filter_map(|a| a.as_ref().err()).all(|e| e.code == ErrorCode::Exists));
    assert_eq!((r.going(), r.held.most.load(Ordering::SeqCst)), (3, 3));
}

#[test]
fn a_lower_limit_stops_nothing_and_no_run_starts_until_fewer_go() {
    let r = rig("lower");
    r.limit(Some(3));
    let runs = [r.own(), r.own(), r.own()];
    r.limit(Some(1));
    assert_eq!(r.going(), 3);
    r.refused_for_a_place();
    r.end(&runs[0].id);
    r.end(&runs[1].id);
    r.refused_for_a_place();
    r.end(&runs[2].id);
    r.own();
}

#[test]
fn waiting_steps_of_a_run_and_a_plan_get_the_free_places_by_themselves_in_the_order_they_asked() {
    let r = rig("order");
    r.limit(Some(1));
    let own = r.own();
    r.flow("wf", Arrangement::Sequence, &[("a1", "work"), ("a2", "work")], None);
    let (run, of_run) = r.run("wf", "desktop");
    r.waits(&[&of_run]);
    let (plan, of_plan) = r.plan(&["x"]);
    r.waits(&[&of_run, &of_plan]);
    let got = r.t.place_list().unwrap();
    assert_eq!((got.limit, got.going), (Some(1), 1));
    let a1 = r.step(&run, "a1");
    let x = r.plan_step(&plan, "x");
    assert_eq!((a1.state, x.state, r.state(&run), r.t.plan_get(&plan).unwrap().state), (StepState::Pending, StepState::Pending, WfState::Running, PlanState::Running));
    assert_eq!([a1.task, x.task], [Some(got.waiting[0].task.clone()), Some(got.waiting[1].task.clone())]);
    assert!(got.waiting.iter().all(|w| !w.asked_at.is_empty()));
    for w in &got.waiting {
        r.untouched(&w.task);
    }
    r.refused_for_a_place();
    r.end(&own.id);
    let (first, prompt) = r.nth(1);
    assert!(!prompt.starts_with("plan step"), "the run asked first");
    r.waits(&[&of_plan]);
    r.end(&first);
    // the Plan asked before the run's second step did
    let (second, prompt) = r.nth(2);
    assert!(prompt.starts_with("plan step"), "{prompt}");
    r.waits(&[&of_run]);
    r.end_with(&second, Outcome::Succeeded, "done");
    let (third, _) = r.nth(3);
    r.end(&third);
    wait_for("both to end", || r.state(&run) == WfState::Done && r.t.plan_get(&plan).unwrap().state == PlanState::Done);
    assert_eq!((r.line().len(), r.held.most.load(Ordering::SeqCst)), (0, 1));
}

/// An owner's run goes with the only place and a step of a run waits, with no pass left to run; then the place comes free with nobody told.
fn a_free_place_and_a_step_that_waits(name: &str) -> (Rig, Of) {
    let r = rig(name);
    r.limit(Some(1));
    let own = r.own();
    r.flow("wf", Arrangement::Sequence, &[("a", "first {{task}}")], None);
    let (_, older) = r.run("wf", "desktop");
    r.waits(&[&older]);
    r.quiet();
    r.ends_unheard(&own.id, RunOutcome::Succeeded);
    assert_eq!((r.going(), r.started()), (0, 1));
    (r, older)
}

#[test]
fn a_new_step_asks_for_the_pass_that_gives_the_free_place_to_the_older_one() {
    let (r, _) = a_free_place_and_a_step_that_waits("older-step");
    r.flow("wf2", Arrangement::Sequence, &[("a", "second")], None);
    let (late, newer) = r.run("wf2", "desktop");
    assert!(r.nth(1).1.contains("first"), "the older one");
    r.waits(&[&newer]);
    assert_eq!(r.step(&late, "a").state, StepState::Pending);
}

/// The new start does not take the place; it asks for the pass the line lost.
#[test]
fn an_owners_start_refused_with_a_place_free_gives_it_to_the_step_that_waits() {
    let (r, _) = a_free_place_and_a_step_that_waits("older-own");
    r.refused_for_a_place();
    assert!(r.nth(1).1.contains("first"));
    r.waits(&[]);
}

#[test]
fn a_waiting_step_is_not_started_while_the_end_of_its_sibling_is_unread() {
    for plan in [false, true] {
        let r = rig(if plan { "unread-plan" } else { "unread-run" });
        r.limit(Some(1));
        let (id, of) = if plan {
            r.plan(&["a", "b"])
        } else {
            r.flow("wf", Arrangement::Parallel, &[("a", "work"), ("b", "work")], None);
            r.run("wf", "desktop")
        };
        let (a, _) = r.nth(0);
        r.waits(&[&of]);
        r.quiet();
        // `a` has failed and its Task still reads `running`, as a pass can find it: a place is free
        r.ends_unheard(&a, RunOutcome::Failed);
        r.t.place_pass();
        assert_eq!((r.started(), r.line()), (1, vec![of.clone()]), "plan {plan}: b keeps its turn and does not start");
        // the Task follows, as `update_execution` does next: the pass reads the failure and b is skipped
        let task = r.t.get(&r.t.store.execution_get(&a).unwrap().unwrap().task_id).unwrap().task;
        r.t.sync_task(&task.id).unwrap();
        r.t.kick_for(&task);
        r.waits(&[]);
        let b = if plan { r.plan_step(&id, "b").state } else { r.step(&id, "b").state };
        assert_eq!((b, r.started()), (StepState::Skipped, 1), "plan {plan}");
    }
}

/// A step held back by the unread end of its sibling holds back nobody else: it keeps its position and takes the next place once the end is read.
#[test]
fn a_step_that_waits_for_the_end_of_its_sibling_to_be_read_lets_the_others_start() {
    let r = rig("passed-unread");
    r.limit(Some(1));
    r.flow("wf", Arrangement::Parallel, &[("a", "work"), ("b", "work of b")], None);
    let (run, of) = r.run("wf", "desktop");
    let (a, _) = r.nth(0);
    r.waits(&[&of]);
    r.flow("wf2", Arrangement::Sequence, &[("c", "second")], None);
    let (_, behind) = r.run("wf2", "desktop");
    r.waits(&[&of, &behind]);
    r.quiet();
    r.ends_unheard(&a, RunOutcome::Succeeded);
    // the run asks for b, is passed over from now, and that asks for the pass that serves the one behind
    r.t.engine_pass(&run);
    let (c, prompt) = r.nth(1);
    assert!(prompt.contains("second"), "{prompt}");
    r.waits(&[&of]);
    r.end(&c);
    r.quiet();
    let own = r.own();
    assert_eq!(r.line(), std::slice::from_ref(&of), "b keeps its place in the line");
    // the Task of `a` follows, as `update_execution` does next: b gets the place that comes free after
    let task = r.t.get(&r.t.store.execution_get(&a).unwrap().unwrap().task_id).unwrap().task;
    r.t.sync_task(&task.id).unwrap();
    r.t.kick_for(&task);
    wait_for("a to be read", || r.step(&run, "a").state == StepState::Succeeded);
    r.quiet();
    assert_eq!(r.started(), 3, "the place is taken");
    // nothing is unread for b any more: it holds its turn again, so an owner's start does not pass it
    r.ends_unheard(&own.id, RunOutcome::Succeeded);
    r.refused_for_a_place();
    assert!(r.nth(3).1.contains("work of b"));
    r.waits(&[]);
}

#[test]
fn a_run_that_cannot_be_read_and_is_first_in_line_lets_the_others_start() {
    let r = rig("passed-unreadable");
    r.limit(Some(1));
    let own = r.own();
    r.flow("wf", Arrangement::Sequence, &[("a", "first")], None);
    let (run, of) = r.run("wf", "desktop");
    r.waits(&[&of]);
    r.flow("wf2", Arrangement::Sequence, &[("a", "second")], None);
    let (_, behind) = r.run("wf2", "desktop");
    r.waits(&[&of, &behind]);
    r.quiet();
    let set = |state: &str| r.t.store.conn_for_tests().execute("UPDATE wf_runs SET state = ?2 WHERE id = ?1", [run.as_str(), state]).unwrap();
    set("bogus");
    r.ends_unheard(&own.id, RunOutcome::Succeeded);
    r.t.engine_pass(&run);
    let (second, prompt) = r.nth(1);
    assert!(prompt.contains("second"), "{prompt}");
    r.waits(&[&of]);
    r.end(&second);
    r.quiet();
    let own = r.own();
    // it reads again: it gets the next place after
    set("running");
    r.t.engine_pass(&run);
    assert_eq!((r.started(), r.line()), (3, vec![of.clone()]));
    r.end(&own.id);
    assert!(r.nth(3).1.contains("first"));
    r.waits(&[]);
}

/// The insert of the run fails after its step took the place: what waits behind is served all the same.
#[test]
fn a_run_that_could_not_be_made_leaves_the_place_to_the_next_in_line() {
    let r = rig("insert-fails");
    r.limit(Some(1));
    let own = r.own();
    r.flow("wf", Arrangement::Sequence, &[("a", "work")], None);
    let (first, one) = r.run("wf", "desktop");
    r.waits(&[&one]);
    let (second, two) = r.run("wf", "desktop");
    r.waits(&[&one, &two]);
    r.quiet();
    r.ends_unheard(&own.id, RunOutcome::Succeeded);
    let task = r.step(&first, "a").task.unwrap();
    r.t.store.conn_for_tests().execute_batch(&format!("CREATE TRIGGER no_run BEFORE INSERT ON executions WHEN NEW.task_id = '{task}' BEGIN SELECT RAISE(ABORT, 'no'); END")).unwrap();
    // a pass of the first run alone, not the one that goes through the line
    r.t.engine_pass(&first);
    assert_eq!(r.step(&first, "a").state, StepState::Failed);
    r.nth(1);
    // the step is written `running` once its start has returned, a moment after the runtime heard of it
    wait_for("the next in line", || r.step(&second, "a").state == StepState::Running);
}

/// A pass that cannot read its run or Plan cannot say that the step no longer waits.
#[test]
fn a_pass_that_cannot_read_its_run_or_plan_keeps_the_turn() {
    let r = rig("unreadable");
    r.limit(Some(1));
    let own = r.own();
    r.flow("wf", Arrangement::Sequence, &[("a", "work")], None);
    let (run, of_run) = r.run("wf", "desktop");
    r.waits(&[&of_run]);
    let (plan, of_plan) = r.plan(&["x"]);
    r.waits(&[&of_run, &of_plan]);
    r.quiet();
    let set = |table: &str, id: &str, state: &str| r.t.store.conn_for_tests().execute(&format!("UPDATE {table} SET state = ?2 WHERE id = ?1"), [id, state]).unwrap();
    set("wf_runs", &run, "bogus");
    set("plans", &plan, "bogus");
    assert!(r.t.wfrun_get(&run).is_err() && r.t.plan_get(&plan).is_err(), "neither reads");
    r.t.engine_pass(&run);
    r.t.schedule(&plan);
    assert_eq!(r.t.places.line_for_tests(), [of_run.clone(), of_plan.clone()]);
    set("wf_runs", &run, "running");
    set("plans", &plan, "running");
    r.end(&own.id);
    r.nth(1);
    r.waits(&[&of_plan]);
}

/// A linked run is paused by the kill switch and not ended: it loses its turn, and asks again after the re-arm.
#[test]
fn a_linked_rule_run_that_waits_does_not_start_while_stopped_and_starts_once_after_the_rearm() {
    let r = rig("linked");
    r.limit(Some(1));
    let own = r.own();
    r.flow("wf", Arrangement::Sequence, &[("a", "work")], None);
    let (run, of) = r.run("wf", "rule:hm-1");
    r.waits(&[&of]);
    let by = super::items::test_desktop(&r.d);
    let repo_dir = r.d.join("repo");
    std::fs::create_dir_all(repo_dir.join(".git")).unwrap();
    std::fs::write(repo_dir.join(".git").join("config"), "").unwrap();
    let repo = crate::host::repoid::main_worktree(&repo_dir).unwrap();
    let new = ItemCreate { title: "Linked".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: Some(ItemStatus::Todo), parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: Some(repo), assignee_target: None };
    let item = r.t.item_create(&new, &by).unwrap();
    r.t.item_link(&ItemLink { item: item.id, task: r.t.wfrun_get(&run).unwrap().task_id }, &by).unwrap();
    let out = r.t.automatic_stop_and_wait(&Stopper::Cli).unwrap();
    assert_eq!((out.state.ended, out.state.paused_linked), (0, 1));
    r.end(&own.id);
    r.waits(&[]);
    r.quiet();
    r.t.engine_pass(&run);
    assert_eq!((r.started(), r.state(&run), r.step(&run, "a").state), (1, WfState::Running, StepState::Pending));
    r.t.automatic_rearm("desktop").unwrap();
    let (again, _) = r.nth(1);
    r.t.engine_pass(&run);
    r.t.place_pass();
    assert_eq!(r.started(), 2);
    r.end(&again);
    wait_for("the run to end", || r.state(&run) == WfState::Done);
    assert_eq!(r.t.get(&r.step(&run, "a").task.unwrap()).unwrap().executions.len(), 1, "started once");
}

#[test]
fn raising_or_clearing_the_limit_gives_the_places_to_what_waits() {
    let r = rig("raise");
    r.limit(Some(1));
    r.own();
    r.flow("wf", Arrangement::Sequence, &[("a", "work")], None);
    let (_, one) = r.run("wf", "desktop");
    r.waits(&[&one]);
    let (_, two) = r.run("wf", "desktop");
    r.waits(&[&one, &two]);
    r.limit(Some(2));
    r.nth(1);
    r.waits(&[&two]);
    r.limit(None);
    r.nth(2);
    r.waits(&[]);
}

#[test]
fn a_run_or_a_plan_cancelled_while_its_step_waits_never_starts_it_and_loses_its_turn() {
    let r = rig("cancel");
    r.limit(Some(1));
    let own = r.own();
    r.flow("wf", Arrangement::Sequence, &[("a", "work")], None);
    let (gone, of_gone) = r.run("wf", "desktop");
    r.waits(&[&of_gone]);
    let (plan, of_plan) = r.plan(&["x"]);
    r.waits(&[&of_gone, &of_plan]);
    let (one, of_one) = r.run("wf", "desktop");
    r.waits(&[&of_gone, &of_plan, &of_one]);
    let (kept, of_kept) = r.run("wf", "desktop");
    r.waits(&[&of_gone, &of_plan, &of_one, &of_kept]);
    r.t.wfrun_cancel(&gone).unwrap();
    r.t.cancel_plan(&plan).unwrap();
    // cancelling the waiting step's own Task takes its turn too
    let task = r.t.place_list().unwrap().waiting.into_iter().find(|w| w.run.as_deref() == Some(one.as_str())).unwrap().task;
    r.t.cancel_task(&task).unwrap();
    r.waits(&[&of_kept]);
    assert_eq!((r.step(&gone, "a").state, r.plan_step(&plan, "x").state), (StepState::Cancelled, StepState::Cancelled));
    wait_for("the step of the cancelled Task", || r.step(&one, "a").state == StepState::Cancelled);
    r.end(&own.id);
    let (last, _) = r.nth(1);
    assert_eq!(r.step(&kept, "a").task.map(|t| r.t.get(&t).unwrap().executions[0].id.clone()), Some(last));
    assert_eq!(r.started(), 2, "no cancelled one started");
}

#[test]
fn a_waiting_step_skipped_because_its_sibling_failed_holds_nothing_back() {
    let r = rig("sibling");
    r.limit(Some(1));
    r.flow("wf", Arrangement::Parallel, &[("a", "work"), ("b", "work")], None);
    let (run, of) = r.run("wf", "desktop");
    let (a, _) = r.nth(0);
    r.waits(&[&of]);
    r.end_with(&a, Outcome::Failed("x".into()), "");
    wait_for("the run to fail", || r.state(&run) == WfState::Failed);
    assert_eq!((r.step(&run, "b").state, r.started()), (StepState::Skipped, 1));
    r.waits(&[]);
    r.own();
}

#[test]
fn a_resumed_step_that_waits_for_a_place_keeps_its_new_try() {
    let r = rig("resume");
    r.flow("wf", Arrangement::Sequence, &[("a", "work")], None);
    let (run, of) = r.run("wf", "desktop");
    let (first, _) = r.nth(0);
    r.end_with(&first, Outcome::Failed("x".into()), "");
    wait_for("the run to fail", || r.state(&run) == WfState::Failed);
    r.limit(Some(1));
    let own = r.own();
    r.t.wfrun_resume(&run, "desktop").unwrap();
    // more passes while it waits: the retry is not used up, and the step is not read as failed again
    r.t.engine_pass(&run);
    r.t.engine_pass(&run);
    assert_eq!((r.step(&run, "a").state, r.state(&run)), (StepState::Pending, WfState::Running));
    r.waits(&[&of]);
    r.end(&own.id);
    let (again, _) = r.nth(2);
    let task = r.step(&run, "a").task.unwrap();
    assert_eq!(r.t.get(&task).unwrap().executions.iter().map(|e| e.id.clone()).collect::<Vec<_>>(), [first, again.clone()]);
    r.end(&again);
    wait_for("the run to end", || r.state(&run) == WfState::Done);
}

#[test]
fn with_a_limit_of_one_a_fix_loop_and_a_plan_with_parallel_steps_all_end() {
    let r = rig("one");
    r.limit(Some(1));
    r.flow("wf", Arrangement::Parallel, &[("a", "LOOK"), ("b", "OTHER")], Some(FixLoop { fixer: "fixer".into(), max: 2 }));
    let (run, _) = r.run("wf", "desktop");
    let (plan, _) = r.plan(&["x", "y"]);
    let mut proposed = false;
    // a, b, the fixer, a and b again, x and y: seven runs, one at a time
    for n in 0..7 {
        let (id, prompt) = r.nth(n);
        assert_eq!(r.going(), 1, "run {n}");
        // the first round finds something to fix, the second does not
        let found: &[&str] = if prompt.contains("LOOK") && !prompt.contains("This is round 2") { &["high"] } else { &[] };
        let sub = (!proposed && prompt.contains("OTHER")).then_some("Tidy the docs");
        proposed |= sub.is_some();
        r.end_with(&id, Outcome::Succeeded, &answer(found, sub));
    }
    wait_for("both to end", || r.state(&run) == WfState::Done && r.t.plan_get(&plan).unwrap().state == PlanState::Done);
    assert_eq!(r.t.wfrun_get(&run).unwrap().stages[0].round, 1, "the fix loop went round once");
    assert_eq!((r.started(), r.held.most.load(Ordering::SeqCst), r.line().len()), (7, 1, 0));
    // and the sub-task one of them proposed runs after them
    let request = r.t.store.api_requests(Some("pending")).unwrap().remove(0);
    r.t.api_request_approve(&ApiRequestApprove { id: request.id, run: None }, "desktop").unwrap();
    r.nth(7);
}

#[test]
fn a_plan_keeps_its_own_cap_of_steps_going_when_the_limit_leaves_more() {
    let r = rig("own-cap");
    r.limit(Some(1));
    let (plan, of) = r.plan(&["x", "y", "z"]);
    r.nth(0);
    r.waits(&[&of]);
    r.limit(Some(10));
    r.nth(1);
    r.t.place_pass();
    r.t.schedule(&plan);
    assert_eq!((r.started(), r.line().len(), r.plan_step(&plan, "z").state), (2, 0, StepState::Pending));
    // and a stage of a workflow run keeps its own
    r.flow("wf", Arrangement::Parallel, &[("a", "work"), ("b", "work"), ("c", "work")], None);
    let a = WfRunStart { workflow: "wf".into(), task: "t".into(), cwd: r.d.to_string_lossy().into(), runtime: Some("fake".into()), max_parallel: Some(2), ..Default::default() };
    let run = r.t.wfrun_start(&a, "desktop").unwrap().id;
    r.nth(3);
    r.t.place_pass();
    r.t.engine_pass(&run);
    assert_eq!((r.started(), r.line().len(), r.step(&run, "c").state), (4, 0, StepState::Pending));
}

#[test]
fn a_sub_task_approved_with_no_place_waits_for_a_new_decision_and_runs_when_approved_again() {
    let r = rig("subtask");
    r.flow("wf", Arrangement::Sequence, &[("a", "work")], None);
    let (run, _) = r.run("wf", "desktop");
    let (a, _) = r.nth(0);
    r.end_with(&a, Outcome::Succeeded, &answer(&[], Some("Tidy the docs")));
    wait_for("the proposal", || !r.t.store.api_requests(Some("pending")).unwrap().is_empty());
    wait_for("the run to end", || r.state(&run) == WfState::Done);
    r.limit(Some(1));
    let own = r.own();
    let request = r.t.store.api_requests(Some("pending")).unwrap().remove(0);
    let approve = ApiRequestApprove { id: request.id.clone(), run: None };
    let e = r.t.api_request_approve(&approve, "desktop").unwrap_err();
    assert_eq!(e.code, ErrorCode::Exists, "{}", e.message);
    assert_eq!(r.t.store.api_requests(Some("pending")).unwrap().len(), 1, "it waits to be decided again");
    let made = r.t.list(&TaskList::default()).unwrap().into_iter().find(|t| t.title == "Tidy the docs").unwrap();
    assert_eq!((made.observed, r.t.get(&made.id).unwrap().executions.len(), r.line().len()), (TaskObserved::Cancelled, 0, 0));
    r.end(&own.id);
    assert_eq!(r.t.api_request_approve(&approve, "desktop").unwrap().state, "approved");
    r.nth(2);
}

#[test]
fn the_kill_switch_ends_a_waiting_step_and_it_never_starts() {
    let r = rig("stop");
    r.limit(Some(1));
    let own = r.own();
    r.flow("wf", Arrangement::Sequence, &[("a", "work")], None);
    let (run, of) = r.run("wf", "rule:hm-1");
    r.waits(&[&of]);
    let out = r.t.automatic_stop_and_wait(&Stopper::Cli).unwrap();
    assert_eq!((out.state.ended, out.state.failed), (1, 0));
    assert_eq!((r.state(&run), r.step(&run, "a").state), (WfState::Cancelled, StepState::Cancelled));
    r.waits(&[]);
    r.end(&own.id);
    r.t.place_pass();
    r.t.engine_pass(&run);
    assert_eq!(r.started(), 1, "only the owner's own run");
}
