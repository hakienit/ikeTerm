//! The limit of headless runs (V3-4, IKE-379). The runs here go until the test ends them, and every wait has a deadline.
use super::places::Of;
use super::*;
use crate::host::runtime::claude::sandbox;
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
    req: RunRequest,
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
        AdapterCaps { modes: vec![RunMode::Headless, RunMode::Interactive], resume: false, structured_usage: false, permission_rules: true, transcript: false }
    }
    fn start(&self, req: RunRequest, sink: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
        if let Some(t) = self.0.tasks.get().and_then(Weak::upgrade) {
            self.0.most.fetch_max(t.store.headless_going().unwrap(), Ordering::SeqCst);
        }
        sink.event(RunEvent::Started { runtime_session: None, version: None });
        self.0.runs.lock().unwrap().push(Run { execution: req.execution.clone(), prompt: req.prompt.clone(), req, sink: sink.clone() });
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
    // a machine able to fence, on every system: a request made on the real reading of one that cannot would wait for good
    sandbox::reading_for_tests(&d, Some(None), false);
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
        self.t.place_list().unwrap().waiting.into_iter().map(|w| w.run.map(Of::Run).or_else(|| w.plan.map(Of::Plan)).or_else(|| w.request.map(Of::Request)).unwrap()).collect()
    }

    fn waits(&self, line: &[&Of]) {
        wait_for(&format!("the line to be {line:?}"), || self.line().iter().collect::<Vec<_>>() == line);
    }

    /// A workflow of one stage of steps `(id, role, task)`.
    fn flow(&self, id: &str, arrangement: Arrangement, steps: &[(&str, &str)], fix: Option<FixLoop>) {
        let steps = steps.iter().map(|(sid, task)| WorkflowStep { retry: None, id: (*sid).into(), role: "qa".into(), task: (*task).into() }).collect();
        let stage = Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "S1".into(), arrangement, mode: StageMode::Auto, steps, fix_loop: fix, gate: String::new(), push: false };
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
    let of_hand = Of::Request(r.asks("by hand").1);
    let (plan, of_plan) = r.plan(&["x"]);
    r.waits(&[&of_run, &of_hand, &of_plan]);
    let got = r.t.place_list().unwrap();
    assert_eq!((got.limit, got.going), (Some(1), 1));
    let a1 = r.step(&run, "a1");
    let x = r.plan_step(&plan, "x");
    assert_eq!((a1.state, x.state, r.state(&run), r.t.plan_get(&plan).unwrap().state), (StepState::Pending, StepState::Pending, WfState::Running, PlanState::Running));
    assert_eq!([a1.task, x.task], [Some(got.waiting[0].task.clone()), Some(got.waiting[2].task.clone())]);
    assert!(got.waiting.iter().all(|w| !w.asked_at.is_empty()));
    for w in got.waiting.iter().filter(|w| w.request.is_none()) {
        r.untouched(&w.task);
    }
    r.refused_for_a_place();
    r.end(&own.id);
    let (first, prompt) = r.nth(1);
    assert!(!prompt.starts_with("plan step"), "the run asked first");
    r.waits(&[&of_hand, &of_plan]);
    r.end(&first);
    let (hand, prompt) = r.nth(2);
    assert_eq!(prompt, "by hand");
    r.waits(&[&of_plan, &of_run]);
    r.end(&hand);
    // the Plan asked before the run's second step did
    let (second, prompt) = r.nth(3);
    assert!(prompt.starts_with("plan step"), "{prompt}");
    r.waits(&[&of_run]);
    r.end_with(&second, Outcome::Succeeded, "done");
    let (third, _) = r.nth(4);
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

/// No end and no start asks for a pass while it cannot be read: the retries do, one after another, until it can.
#[test]
fn a_run_that_stays_unreadable_past_a_pass_starts_when_it_reads_again() {
    let r = rig("unreadable-retry");
    r.limit(Some(1));
    let own = r.own();
    r.flow("wf", Arrangement::Sequence, &[("a", "first")], None);
    let (run, of) = r.run("wf", "desktop");
    r.waits(&[&of]);
    r.quiet();
    r.t.places.retry_ms.store(10, Ordering::SeqCst);
    let set = |state: &str| r.t.store.conn_for_tests().execute("UPDATE wf_runs SET state = ?2 WHERE id = ?1", [run.as_str(), state]).unwrap();
    set("bogus");
    r.ends_unheard(&own.id, RunOutcome::Succeeded);
    r.t.engine_pass(&run);
    let seen = r.t.places.passes.load(Ordering::SeqCst);
    wait_for("several retries", || r.t.places.passes.load(Ordering::SeqCst) >= seen + 4);
    assert_eq!(r.started(), 1);
    set("running");
    assert!(r.nth(1).1.contains("first"));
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
    // a run starts its first step on a thread of its own: without this wait the owner's start below can find the place free
    r.nth(0);
    let (plan, _) = r.plan(&["x", "y"]);
    sandbox::reading_for_tests(&r.d, Some(None), false);
    let (owner, _) = r.asks("[]");
    let mut proposed = false;
    // a, b, the fixer, a and b again, x, y and the owner's request: eight runs, one at a time
    for n in 0..8 {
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
    assert_eq!((r.started(), r.held.most.load(Ordering::SeqCst), r.line().len(), r.runs_of(&owner).len()), (8, 1, 0, 1));
    // and the sub-task one of them proposed runs after them
    let request = r.t.store.api_requests(Some("pending")).unwrap().remove(0);
    r.t.api_request_approve(&ApiRequestApprove { id: request.id, run: None }, "desktop").unwrap();
    r.nth(8);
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

// ---- V3-4, commit 2: the owner's starts that wait (stored requests) ----

/// The `ExecutionStart` of an owner who can wait.
fn can_wait(task: &str) -> ExecutionStart {
    ExecutionStart { task: task.into(), runtime: Some("fake".into()), can_wait: true, ..Default::default() }
}

fn sandbox_is(d: &Path, off: bool) {
    sandbox::set(d, &crate::host_proto::SandboxSet { off, domains: vec![], only_fenced: false, allow_unfenced: true, env_extra: None, read_extra: None }).unwrap();
}

/// A limit of 1, the machine reading as able to fence (on every OS), and one run holding the place.
fn full(name: &str) -> (Rig, Execution) {
    let r = rig(name);
    r.limit(Some(1));
    let holder = r.own();
    (r, holder)
}

impl Rig {
    /// A new Task whose start is kept: the Task and the request.
    fn asks(&self, prompt: &str) -> (String, String) {
        let task = self.task(prompt).id;
        let request = self.give(&can_wait(&task));
        (task, request)
    }

    /// A start of the Desktop of this machine that says it can wait.
    fn try_wait(&self, a: &ExecutionStart) -> Result<Started, ErrorBody> {
        self.t.start_or_wait(a, Some(&super::items::test_desktop(&self.d)))
    }

    fn give(&self, a: &ExecutionStart) -> String {
        match self.try_wait(a).unwrap() {
            Started::Waits { waiting } => waiting.request.unwrap(),
            Started::Run { execution } => panic!("{} ran", execution.task_id),
        }
    }

    fn requests(&self) -> Vec<String> {
        self.t.place_list().unwrap().waiting.into_iter().filter_map(|w| w.request).collect()
    }

    /// `(request, reason)` of what was removed.
    fn removed(&self) -> Vec<(String, String)> {
        self.t.place_list().unwrap().removed.into_iter().map(|r| (r.request, r.reason)).collect()
    }

    fn said(&self, kind: &str) -> Vec<Value> {
        self.log.tail(0, 5000).into_iter().filter(|e| e["type"] == kind).collect()
    }

    fn sql(&self, sql: &str) {
        self.t.store.conn_for_tests().execute_batch(sql).unwrap();
    }

    fn runs_of(&self, task: &str) -> Vec<Execution> {
        self.t.store.executions_of(task).unwrap()
    }

    /// The pass that the end of a run asks for, asked without one.
    fn pass(&self) {
        self.t.places_later();
        self.quiet();
    }

    /// A Việc in Chưa giao with a repo, given `task` as its Lượt giao. No git: the rows the start check reads are written.
    fn viec(&self, task: &str) -> String {
        let new = ItemCreate { title: "A Việc".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: None, parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: None };
        let id = self.t.item_create(&new, &super::items::test_desktop(&self.d)).unwrap().id;
        self.sql(&format!("UPDATE work_items SET status = 'todo', repo = 'a-repo' WHERE id = '{id}'; UPDATE tasks SET work_item_id = '{id}' WHERE id = '{task}';"));
        id
    }
}

/// AC109, AC110, AC113, AC116: kept, not refused; nothing else starts that Task; it starts once, with what was asked.
#[test]
fn a_start_that_can_wait_is_kept_and_starts_once_with_its_settings_when_a_place_is_free() {
    let (r, holder) = full("req-kept");
    let task = r.task("the work").id;
    let ask = ExecutionStart { model: Some("claude-haiku-5-5".into()), effort: Some("low".into()), permissions: Some(PermissionsArg { mode: None, allow: vec!["Read".into()], deny: vec!["Bash".into()] }), limits: Some(LimitsArg { max_turns: Some(3), max_budget_usd: None, max_seconds: Some(60) }), ..can_wait(&task) };
    let Started::Waits { waiting } = r.try_wait(&ask).unwrap() else { panic!("it ran with no place") };
    let request = waiting.request.clone().unwrap();
    assert_eq!((waiting.task.as_str(), waiting.run, waiting.plan, waiting.asked_at.is_empty()), (task.as_str(), None, None, false));
    assert_eq!((r.t.task(&task).unwrap().observed, r.runs_of(&task).len(), r.started()), (TaskObserved::New, 0, 1));
    let said = r.said("place.asked");
    assert_eq!((said.len(), &said[0]["data"]), (1, &json!({ "request": request, "task": task })));
    let listed = r.t.place_list().unwrap();
    assert_eq!((listed.going, listed.waiting.len(), listed.waiting[0].request.as_ref()), (1, 1, Some(&request)));

    // any other start of this Task, in any mode
    let shell = ExecutionStart { task: task.clone(), session: Some("req-term".into()), cols: Some(80), rows: Some(24), argv: vec!["sh".into()], ..Default::default() };
    for (what, e) in [("can wait", r.try_wait(&can_wait(&task)).unwrap_err()), ("headless", r.start(&task).unwrap_err()), ("terminal", r.t.start(&shell).unwrap_err()), ("plan", r.t.propose_plan(&PlanPropose { task: task.clone(), runtime: Some("fake".into()), ..Default::default() }).unwrap_err()), ("interactive", r.t.start(&ExecutionStart { task: task.clone(), runtime: Some("fake".into()), mode: Some(RunMode::Interactive), session: Some("req-talk".into()), cols: Some(80), rows: Some(24), argv: vec!["claude".into()], ..Default::default() }).unwrap_err())] {
        assert!(e.code == ErrorCode::Exists && e.message.contains("chờ chỗ chạy") | e.message.contains("waiting for a place"), "{what}: {e:?}");
    }
    // a client that does not say it can wait is refused and keeps nothing
    r.refused_for_a_place();
    assert_eq!(r.requests(), std::slice::from_ref(&request));

    r.end(&holder.id);
    let (execution, prompt) = r.nth(1);
    r.quiet();
    assert_eq!((prompt.as_str(), r.requests(), r.removed()), ("the work", vec![], vec![]));
    assert_eq!(r.runs_of(&task).iter().map(|e| e.id.clone()).collect::<Vec<_>>(), [execution]);
    let req = r.held.runs.lock().unwrap()[1].req.clone();
    assert_eq!((req.model.as_deref(), req.effort.as_deref(), req.permissions.allow, req.permissions.deny), (Some("claude-haiku-5-5"), Some("low"), vec!["Read".to_string()], vec!["Bash".to_string()]));
    assert_eq!((req.limits.max_turns, req.limits.max_seconds, req.cwd, req.account, req.env.len(), req.must_fence), (Some(3), Some(60), r.d.to_string_lossy().into_owned(), None, 0, true));
    r.pass();
    assert_eq!(r.started(), 2, "once");
}

/// AC112: what a request may not keep, or has no folder to keep, does not wait.
#[test]
fn a_start_with_environment_account_own_prompt_or_no_folder_is_refused_and_not_kept() {
    let (r, _) = full("req-not");
    let task = r.task("own words").id;
    for (what, a) in [
        ("does not say it can wait", ExecutionStart { can_wait: false, ..can_wait(&task) }),
        ("env", ExecutionStart { env: [("A".to_string(), "1".to_string())].into(), ..can_wait(&task) }),
        ("envRemove", ExecutionStart { env_remove: vec!["A".into()], ..can_wait(&task) }),
        ("account", ExecutionStart { account: Some("work".into()), ..can_wait(&task) }),
        ("prompt", ExecutionStart { prompt: Some("go on".into()), ..can_wait(&task) }),
        ("big", ExecutionStart { permissions: Some(PermissionsArg { mode: None, allow: vec!["x".repeat(70 * 1024)], deny: vec![] }), ..can_wait(&task) }),
        ("folder", ExecutionStart { cwd: Some(r.d.join("not-there").to_string_lossy().into_owned()), ..can_wait(&task) }),
    ] {
        let e = r.try_wait(&a).unwrap_err();
        assert!(e.code == ErrorCode::Exists && e.message.contains("đủ 1") | e.message.contains("already runs 1"), "{what}: {e:?}");
        assert_eq!(r.requests(), Vec::<String>::new(), "{what}");
    }
    // the body of a step's, a proposal's and a sub-task's start never keeps one, whatever it is given
    let e = r.t.start_run(&can_wait(&task), "fake", Purpose::Plain, None).unwrap_err();
    assert_eq!((e.hold, r.requests()), (Some(super::agent_defs::Hold::NoPlace), vec![]));
}

/// AC111: refused today, refused the same way now, and nothing kept.
#[test]
fn a_start_that_would_be_refused_anyway_is_refused_as_today_and_not_kept() {
    let (r, holder) = full("req-refused");
    let cancelled = r.task("x").id;
    r.t.cancel_task(&cancelled).unwrap();
    let going = r.runs_of(&holder.task_id)[0].task_id.clone();
    let parked = r.task("p").id;
    let item = r.viec(&parked);
    r.sql(&format!("UPDATE work_items SET status = 'backlog' WHERE id = '{item}'"));
    let gated = r.task("g").id;
    r.t.store.gate_ensure(&gated, GateKind::BeforeRun, None).unwrap();
    for (task, code) in [(cancelled, ErrorCode::InvalidArgs), (going, ErrorCode::Exists), (parked, ErrorCode::InvalidArgs), (gated, ErrorCode::GateRequired)] {
        let e = r.try_wait(&can_wait(&task)).unwrap_err();
        assert_eq!((e.code, r.requests()), (code, vec![]), "{}", e.message);
    }
}

/// AC113: a host holds at most 100.
#[test]
fn the_101st_waiting_start_is_refused() {
    let (r, _) = full("req-cap");
    for i in 0..100 {
        assert!(matches!(r.t.store.waiting_add(&format!("tk-{i}"), "{}").unwrap(), crate::host::store::places::RequestAdd::Added(_)));
    }
    let e = r.try_wait(&can_wait(&r.task("one more").id)).unwrap_err();
    assert!(e.code == ErrorCode::Exists && e.message.contains("100"), "{e:?}");
}

/// AC117: each way it no longer stands, its word, no run, and the Task as it was.
#[test]
fn a_request_that_no_longer_passes_is_removed_with_its_reason_and_makes_no_run() {
    type Change = fn(&Rig, &str, &str);
    let rows: [(&str, &str, Change); 13] = [
        ("cancelled", "cancelled", |r, task, _| r.sql(&format!("UPDATE tasks SET desired = 'cancelled' WHERE id = '{task}'"))),
        ("gone", "gone", |r, task, _| r.sql(&format!("PRAGMA foreign_keys = OFF; DELETE FROM tasks WHERE id = '{task}'; PRAGMA foreign_keys = ON;"))),
        ("old", "old", |r, task, _| r.sql(&format!("UPDATE run_requests SET asked_at = '2026-01-01T00:00:00Z' WHERE task_id = '{task}'"))),
        ("parked", "item", |r, _, item| r.sql(&format!("UPDATE work_items SET status = 'backlog' WHERE id = '{item}'"))),
        ("closed", "item", |r, _, item| r.sql(&format!("UPDATE work_items SET status = 'done' WHERE id = '{item}'"))),
        ("no repo", "item", |r, _, item| r.sql(&format!("UPDATE work_items SET repo = NULL WHERE id = '{item}'"))),
        ("assignee", "assignee", |r, _, item| r.sql(&format!("UPDATE work_items SET assignee = 'someone else' WHERE id = '{item}'"))),
        ("left the Việc", "assignee", |r, task, _| r.sql(&format!("UPDATE tasks SET work_item_id = NULL WHERE id = '{task}'"))),
        ("gate", "gate", |r, task, _| {
            r.t.store.gate_ensure(task, GateKind::BeforeRun, None).unwrap();
        }),
        ("grant", "refused", |r, task, _| r.sql(&format!("UPDATE tasks SET grant_json = '{{}}', cwd = '/not-the-folder-asked' WHERE id = '{task}'"))),
        ("folder gone", "folder", |r, task, _| {
            std::fs::remove_dir_all(r.d.join(task)).unwrap();
        }),
        ("sandbox off", "fence", |r, _, _| sandbox_is(&r.d, true)),
        ("no sandbox here", "fence", |r, _, _| sandbox::reading_for_tests(&r.d, Some(Some("windows")), true)),
    ];
    for (what, word, change) in rows {
        let (r, holder) = full(&format!("req-off-{}", what.replace(' ', "-")));
        let task = r.task("w").id;
        let item = r.viec(&task);
        std::fs::create_dir_all(r.d.join(&task)).unwrap();
        let request = r.give(&ExecutionStart { cwd: Some(r.d.join(&task).to_string_lossy().into_owned()), ..can_wait(&task) });
        change(&r, &task, &item);
        r.end(&holder.id);
        wait_for(&format!("{what}: the request to go"), || r.requests().is_empty());
        r.quiet();
        assert_eq!(r.removed(), [(request.clone(), word.to_string())], "{what}");
        assert_eq!((r.started(), r.runs_of(&task).len()), (1, 0), "{what}");
        if !matches!(word, "cancelled" | "gone") {
            assert_eq!(r.t.task(&task).unwrap().observed, TaskObserved::New, "{what}");
        }
        let said = r.said("place.removed");
        assert_eq!((said.len(), &said[0]["data"], said[0]["corr"].as_str()), (1, &json!({ "request": request, "task": task, "reason": word }), Some(item.as_str())), "{what}");
    }
}

/// AC117: the folder now resolves to another one.
#[test]
fn a_request_whose_folder_resolves_elsewhere_is_removed() {
    #[cfg(not(unix))]
    eprintln!("skipped on this system: the link swap needs a Unix symlink");
    #[cfg(unix)]
    {
        let (r, holder) = full("req-link");
        for d in ["a", "b"] {
            std::fs::create_dir_all(r.d.join(d)).unwrap();
        }
        std::os::unix::fs::symlink(r.d.join("a"), r.d.join("here")).unwrap();
        let task = r.task("w").id;
        let request = r.give(&ExecutionStart { cwd: Some(r.d.join("here").to_string_lossy().into_owned()), ..can_wait(&task) });
        std::fs::remove_file(r.d.join("here")).unwrap();
        std::os::unix::fs::symlink(r.d.join("b"), r.d.join("here")).unwrap();
        r.end(&holder.id);
        wait_for("the request to go", || r.requests().is_empty());
        assert_eq!((r.removed(), r.started()), (vec![(request, "folder".to_string())], 1));
    }
}

/// AC118, D7: the kept reading says "fences", the probe at the turn says not. It waits, holds back nothing, and starts when a later probe can.
#[test]
fn a_request_that_needs_a_fence_waits_while_a_fresh_probe_finds_none_and_starts_when_one_does() {
    let (r, holder) = full("req-probe");
    let (task, request) = r.asks("fenced work");
    r.t.places.retry_ms.store(20, Ordering::SeqCst);
    sandbox::next_probe_for_tests(&r.d, Some("bubblewrap"));
    r.end(&holder.id);
    r.quiet();
    assert_eq!((r.requests(), r.started(), r.runs_of(&task).len(), r.removed()), (vec![request], 1, 0, vec![]));
    let own = r.own();
    r.end(&own.id);
    r.quiet();
    assert_eq!(r.started(), 2, "it still waits");
    // no end, no limit change, no start: the retry finds the machine able again
    sandbox::next_probe_for_tests(&r.d, None);
    wait_for("the retry to start it", || r.started() == 3);
    assert!(r.held.runs.lock().unwrap()[2].req.must_fence);
    assert_eq!(r.requests(), Vec::<String>::new());
}

/// AC117: one asked when the host was known not to fence starts without one.
#[test]
fn a_request_asked_where_the_sandbox_is_off_starts_unfenced_and_one_asked_on_an_unknown_reading_waits() {
    for (what, off, missing, unfenced) in [("sandbox off", true, None, true), ("no sandbox system", false, Some("os"), true), ("one bad probe", false, Some("bubblewrap"), false)] {
        let (r, holder) = full(&format!("req-unfenced-{}", what.replace(' ', "-")));
        sandbox_is(&r.d, off);
        sandbox::reading_for_tests(&r.d, Some(missing), true);
        let (_, request) = r.asks("w");
        r.end(&holder.id);
        r.quiet();
        if unfenced {
            wait_for(what, || r.started() == 2);
            assert!(!r.held.runs.lock().unwrap()[1].req.must_fence, "{what}");
        } else {
            assert_eq!((r.requests(), r.started()), (vec![request], 1), "{what}");
        }
    }
}

/// AC118: the kill switch's state cannot be read.
#[test]
fn a_request_waits_while_the_stop_state_cannot_be_read() {
    let (r, holder) = full("req-unread");
    let (_, request) = r.asks("w");
    r.t.places.retry_ms.store(20, Ordering::SeqCst);
    r.sql("ALTER TABLE host_guard RENAME TO host_guard_away");
    r.end(&holder.id);
    r.quiet();
    assert_eq!((r.requests(), r.started()), (vec![request], 1));
    r.sql("ALTER TABLE host_guard_away RENAME TO host_guard");
    wait_for("the retry to start it", || r.started() == 2);
}

/// AC119: the write that makes the run fails, so nothing is made and it still waits; no pass spins on it.
#[test]
fn a_request_whose_run_cannot_be_written_still_waits_and_starts_once_later() {
    let (r, holder) = full("req-write");
    let (task, request) = r.asks("w");
    r.sql("CREATE TRIGGER no_run BEFORE INSERT ON executions BEGIN SELECT RAISE(ABORT, 'no'); END");
    r.end(&holder.id);
    r.quiet();
    assert_eq!((r.requests(), r.started(), r.runs_of(&task).len(), r.removed()), (vec![request], 1, 0, vec![]));
    r.sql("DROP TRIGGER no_run");
    r.pass();
    r.pass();
    assert_eq!((r.started(), r.runs_of(&task).len(), r.requests()), (2, 1, vec![]));
}

/// AC119, AC122: the host dies after the write that took the request and before the runtime started: the run reads lost, the request is gone and
/// the prompt is not sent. A request that was not taken starts once after the restart, in the order asked.
#[test]
fn a_host_that_restarts_starts_what_waits_once_and_never_sends_a_taken_request_again() {
    let (r, _holder) = full("req-dies");
    // the first host stands for one that is gone: its passes are held to the end of the test, or one would act beside the second host's
    let _gone = r.t.places.hold_passes();
    let (taken, first) = r.asks("sent by nobody");
    let (second, _) = r.asks("second");
    let (third, third_request) = r.asks("third");
    // the write of D5 and nothing after it
    r.t.store.execution_create_as(&taken, "", "fake", RunMode::Headless, Some("desktop"), None, None, Some(&first), None).unwrap();
    let again = r.t.store.execution_create_as(&taken, "", "fake", RunMode::Headless, Some("desktop"), None, None, Some(&first), None);
    assert_eq!((again.unwrap_err().as_str(), r.runs_of(&taken).len()), (crate::host::store::places::TAKE_GONE, 1));

    crate::host::tasks::engine_tests::host_ended(&r.t);
    let (next, held, _) = open(&r.d, "events2");
    next.reconcile();
    assert_eq!(held.runs.lock().unwrap().len(), 0, "no start before the last host's runs are settled");
    next.places_load();
    wait_for("the oldest to start", || !held.runs.lock().unwrap().is_empty());
    wait_for("the pass to end", || next.places.pending.load(Ordering::SeqCst) == 0);
    assert_eq!(held.runs.lock().unwrap().iter().map(|x| x.prompt.clone()).collect::<Vec<_>>(), ["second"]);
    assert_eq!(next.store.executions_of(&taken).unwrap().iter().map(|e| e.observed).collect::<Vec<_>>(), [ExecutionObserved::Lost]);
    assert_eq!(next.task(&taken).unwrap().observed, TaskObserved::Failed);
    assert_eq!(next.store.executions_of(&second).unwrap().len(), 1);
    assert_eq!(next.place_list().unwrap().waiting.iter().map(|w| w.request.clone().unwrap()).collect::<Vec<_>>(), [third_request]);
    assert_eq!(next.store.executions_of(&third).unwrap().len(), 0);
}

/// AC121.
#[test]
fn a_waiting_request_can_be_cancelled_and_so_can_its_task_also_a_succeeded_one() {
    let r = rig("req-cancel");
    sandbox::reading_for_tests(&r.d, Some(None), false);
    r.limit(Some(1));
    let done = r.own();
    r.end(&done.id);
    wait_for("the Task to succeed", || r.t.task(&done.task_id).unwrap().observed == TaskObserved::Succeeded);
    let holder = r.own();
    let (new, a) = r.asks("a");
    let b = r.give(&can_wait(&done.task_id));
    let (other, c) = r.asks("c");

    r.t.place_cancel(&a).unwrap();
    assert_eq!((r.t.task(&new).unwrap().observed, r.requests()), (TaskObserved::New, vec![b.clone(), c.clone()]));
    let e = r.t.place_cancel(&a).unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound, "{}", e.message);
    // a succeeded Task with a waiting re-run: the re-run goes, the Task stays succeeded, the answer is success
    r.t.cancel_asked(&done.task_id).unwrap();
    assert_eq!((r.t.task(&done.task_id).unwrap().observed, r.requests()), (TaskObserved::Succeeded, vec![c.clone()]));
    let e = r.t.cancel_asked(&done.task_id).unwrap_err();
    assert_eq!(e.code, ErrorCode::Exists, "without a request it is refused as before: {}", e.message);
    r.t.cancel_asked(&other).unwrap();
    assert_eq!((r.t.task(&other).unwrap().observed, r.requests()), (TaskObserved::Cancelled, vec![]));
    assert_eq!(r.removed(), [(c.clone(), "cancelled".to_string()), (b.clone(), "cancelled".to_string()), (a.clone(), "cancelled".to_string())], "newest first");
    r.end(&holder.id);
    r.pass();
    assert_eq!(r.started(), 2);
}

/// AC101: a Plan proposal and a sub-task hold a place while they go.
#[test]
fn a_going_plan_proposal_and_a_going_sub_task_each_hold_a_place() {
    let r = rig("counted");
    r.limit(Some(1));
    let root = r.task("root");
    r.t.propose_plan(&PlanPropose { task: root.id, runtime: Some("fake".into()), ..Default::default() }).unwrap();
    let (proposal, _) = r.nth(0);
    assert_eq!(r.going(), 1);
    r.refused_for_a_place();
    r.end(&proposal);
    wait_for("the proposal to end", || r.going() == 0);

    r.flow("wf", Arrangement::Sequence, &[("a", "work")], None);
    let (run, _) = r.run("wf", "desktop");
    let (a, _) = r.nth(1);
    r.end_with(&a, Outcome::Succeeded, &answer(&[], Some("Tidy the docs")));
    wait_for("the proposal of a sub-task", || !r.t.store.api_requests(Some("pending")).unwrap().is_empty());
    wait_for("the run to end", || r.state(&run) == WfState::Done);
    let id = r.t.store.api_requests(Some("pending")).unwrap().remove(0).id;
    r.t.api_request_approve(&ApiRequestApprove { id, run: None }, "desktop").unwrap();
    r.nth(2);
    assert_eq!(r.going(), 1);
    r.refused_for_a_place();
}

/// AC120: the list holds the newest 200 of what was removed.
#[test]
fn the_list_holds_the_newest_200_removed_requests() {
    let r = rig("req-listed");
    let mut ids = vec![];
    for i in 0..201 {
        let crate::host::store::places::RequestAdd::Added(q) = r.t.store.waiting_add(&format!("tk-{i}"), "{}").unwrap() else { panic!("not kept") };
        assert!(r.t.store.request_remove(&q.id, "cancelled").unwrap());
        ids.push(q.id);
    }
    let listed: Vec<String> = r.removed().into_iter().map(|x| x.0).collect();
    let want: Vec<String> = ids.into_iter().skip(1).rev().collect();
    assert_eq!(listed, want, "newest first, the oldest left out");
}

/// AC126: an approval of the local API is taken with no place free, as it was before the limit, and the run's step waits.
#[test]
fn a_run_approved_from_the_local_api_with_no_place_is_made_and_its_step_waits() {
    let (r, holder) = full("api-run");
    r.flow("wf", Arrangement::Sequence, &[("a", "work")], None);
    let token = r.t.store.api_token_add("bot", "hash", &["run".into()]).unwrap();
    let body = json!({ "workflow": "wf", "task": "t", "ticket": "", "cwd": r.d.to_string_lossy() });
    let asked = r.t.store.api_request_add(&token, "run", &body, 20).unwrap().unwrap();
    let start = WfRunStart { runtime: Some("fake".into()), ..Default::default() };
    let done = r.t.api_request_approve(&ApiRequestApprove { id: asked.id, run: Some(start) }, "desktop").unwrap();
    assert_eq!(done.state, "approved");
    let run = done.result.expect("the run it made");
    r.waits(&[&Of::Run(run.clone())]);
    assert_eq!((r.started(), r.state(&run), r.step(&run, "a").state), (1, WfState::Running, StepState::Pending));
    r.end(&holder.id);
    r.nth(1);
}

/// AC123, AC124: a stop removes every request and gives each Việc its line; while stopped none is made; the re-arm starts none.
#[test]
fn a_stop_removes_every_request_with_a_line_for_each_and_a_rearm_starts_none() {
    let (r, holder) = full("req-stop");
    let (a_task, a) = r.asks("a");
    let item_a = r.viec(&a_task);
    let (b_task, b) = r.asks("b");
    let item_b = r.viec(&b_task);
    r.t.automatic_stop_and_wait(&super::switch::Stopper::Desktop).unwrap();
    assert_eq!((r.requests(), r.removed().iter().map(|x| x.1.as_str().to_string()).collect::<Vec<_>>()), (vec![], vec!["stopped".to_string(); 2]));
    let lines: Vec<(Value, Value)> = r.said("place.removed").into_iter().map(|e| (e["data"].clone(), e["corr"].clone())).collect();
    assert_eq!(lines, [(json!({ "request": a, "task": a_task, "reason": "stopped" }), json!(item_a)), (json!({ "request": b, "task": b_task, "reason": "stopped" }), json!(item_b))]);
    // stopped, and full: refused as for a client that cannot wait
    let e = r.try_wait(&can_wait(&r.task("while stopped").id)).unwrap_err();
    assert_eq!((e.code, r.requests()), (ErrorCode::Exists, vec![]), "{}", e.message);
    r.t.automatic_rearm("desktop").unwrap();
    r.end(&holder.id);
    r.pass();
    assert_eq!(r.started(), 1);
    // stopped with a place free: the owner's own start goes, as before
    r.t.automatic_stop_and_wait(&super::switch::Stopper::Desktop).unwrap();
    assert!(matches!(r.try_wait(&can_wait(&r.task("by hand").id)).unwrap(), Started::Run { .. }));
}

/// AC123: a removal that fails does not fail the stop, what it left does not start, and the re-arm does not happen until it can remove it.
#[test]
fn a_stop_that_cannot_remove_a_request_still_stops_and_the_rearm_waits_until_it_can() {
    let (r, holder) = full("req-stop-fails");
    let (task, request) = r.asks("w");
    r.sql("CREATE TRIGGER no_removal BEFORE UPDATE ON run_requests BEGIN SELECT RAISE(ABORT, 'no'); END");
    r.t.automatic_stop_and_wait(&super::switch::Stopper::Desktop).unwrap();
    assert!(r.t.automatic_stopped());
    r.end(&holder.id);
    r.quiet();
    assert_eq!((r.requests(), r.started(), r.runs_of(&task).len()), (vec![request.clone()], 1, 0));
    assert!(r.t.automatic_rearm("desktop").is_err());
    assert!(r.t.automatic_stopped(), "a re-arm that cannot remove it leaves the host stopped");
    r.sql("DROP TRIGGER no_removal");
    r.t.automatic_rearm("desktop").unwrap();
    r.pass();
    assert_eq!((r.requests(), r.removed(), r.started()), (vec![], vec![(request, "stopped".to_string())], 1));
}

/// AC124: a host that starts while stopped removes what it finds.
#[test]
fn a_host_that_starts_while_stopped_removes_the_requests_and_starts_none() {
    let (r, _holder) = full("req-start-stopped");
    // the first host stands for one that is gone: its passes are held to the end of the test, or one would act beside the second host's
    let _gone = r.t.places.hold_passes();
    let (task, request) = r.asks("w");
    r.t.store.set_stopped_for_tests(true);
    crate::host::tasks::engine_tests::host_ended(&r.t);
    let (next, held, log) = open(&r.d, "events2");
    next.reconcile();
    next.places_load();
    wait_for("the pass to end", || next.places.pending.load(Ordering::SeqCst) == 0);
    let listed = next.place_list().unwrap();
    assert_eq!((listed.waiting.len(), listed.removed.iter().map(|x| (x.request.clone(), x.reason.clone())).collect::<Vec<_>>()), (0, vec![(request, "stopped".to_string())]));
    assert_eq!((held.runs.lock().unwrap().len(), next.store.executions_of(&task).unwrap().len()), (0, 0));
    assert_eq!(log.tail(0, 100).iter().filter(|e| e["type"] == "place.removed").count(), 1);
}

/// AC133: the stop lands between the checks and the write. The write reads the stop itself, so no run is made even when the request is still there.
#[test]
fn a_stop_between_the_checks_and_the_write_makes_no_run_and_one_after_the_write_leaves_it_going() {
    let (r, holder) = full("req-race");
    let (task, request) = r.asks("w");
    let t = Arc::downgrade(&r.t);
    *r.t.places.before_take.lock().unwrap() = Some(Box::new(move || t.upgrade().unwrap().store.set_stopped_for_tests(true)));
    r.end(&holder.id);
    wait_for("the request to go", || r.requests().is_empty());
    r.quiet();
    assert_eq!((r.runs_of(&task).len(), r.started(), r.removed()), (0, 1, vec![(request, "stopped".to_string())]));

    r.t.store.set_stopped_for_tests(false);
    let holder = r.own();
    let (task, _) = r.asks("dispatched first");
    r.end(&holder.id);
    wait_for("it to start", || r.started() == 3);
    r.t.automatic_stop_and_wait(&super::switch::Stopper::Desktop).unwrap();
    assert_eq!(r.runs_of(&task)[0].desired, ExecutionDesired::Running, "a start by hand: the stop leaves it going");
}

/// AC125: a column rule reads the Việc as busy.
#[test]
fn a_viec_whose_start_waits_is_busy_for_a_column_rule() {
    let (r, _holder) = full("req-busy");
    let task = r.task("w").id;
    let item = r.viec(&task);
    assert!(!r.t.store.item_busy(&item).unwrap());
    let request = r.give(&can_wait(&task));
    assert!(r.t.store.item_busy(&item).unwrap());
    r.t.place_cancel(&request).unwrap();
    assert!(!r.t.store.item_busy(&item).unwrap());
}

/// Every value of every table of the store but `tasks`, where the title and the prompt belong.
fn dump_without_tasks(r: &Rig) -> String {
    let c = r.t.store.conn_for_tests();
    let tables: Vec<String> = c.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'tasks'").unwrap().query_map([], |x| x.get(0)).unwrap().map(|x| x.unwrap()).collect();
    let mut out = String::new();
    for table in tables {
        let mut st = c.prepare(&format!("SELECT * FROM \"{table}\"")).unwrap();
        let columns = st.column_count();
        let mut rows = st.query([]).unwrap();
        while let Some(row) = rows.next().unwrap() {
            for i in 0..columns {
                // as text: the debug form of a value would print its bytes as numbers and hide any word
                if let rusqlite::types::ValueRef::Text(b) | rusqlite::types::ValueRef::Blob(b) = row.get_ref(i).unwrap() {
                    out.push_str(&String::from_utf8_lossy(b));
                }
                out.push(' ');
            }
        }
    }
    out
}

/// AC115: a marker in the title and the prompt is in no request row, list answer or `place.*` line, waiting or removed.
#[test]
fn what_a_request_keeps_names_no_title_and_no_prompt() {
    let (r, _holder) = full("req-marker");
    let task = r.t.create(&NewTask { title: "MARKER-TITLE".into(), prompt: "MARKER-PROMPT".into(), cwd: r.d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap().id;
    r.viec(&task);
    let request = r.give(&can_wait(&task));
    let seen = |when: &str| {
        let c = r.t.store.conn_for_tests();
        let row: String = c.query_row("SELECT quote(id) || quote(task_id) || quote(settings) || quote(asked_at) || quote(removed_at) || quote(reason) FROM run_requests", [], |x| x.get(0)).unwrap();
        drop(c);
        let listed = serde_json::to_string(&r.t.place_list().unwrap()).unwrap();
        let store = dump_without_tasks(&r);
        let lines: String = r.said("place.asked").into_iter().chain(r.said("place.removed")).map(|e| e.to_string()).collect();
        for (what, text) in [("list", &listed), ("log", &lines)] {
            assert!(!text.contains(super::items::test_desktop(&r.d).id()), "{when}, {what}: {text}");
        }
        for (what, text) in [("row", &row), ("store", &store), ("list", &listed), ("log", &lines)] {
            assert!(!text.contains("MARKER"), "{when}, {what}: {text}");
        }
        // AC120: the folder of the rig is the folder of the Task
        assert!(!listed.contains("iketerm-places-"), "{when}: the list names a folder: {listed}");
        // the dump reads what is there: the control
        assert!(store.contains(&task), "{when}: {store}");
        row
    };
    let waiting = seen("waiting");
    assert!(waiting.contains("\"runtime\":\"fake\""), "the settings are there to be read");
    assert!(waiting.contains(super::items::test_desktop(&r.d).id()), "the row keeps the key that asked");
    r.t.place_cancel(&request).unwrap();
    assert!(seen("removed").contains("NULL"), "a removed row keeps no settings");
}

/// AC117: "fenced runs only" turned on after the ask needs a fence too, also of a request asked where the sandbox was off.
#[test]
fn a_request_asked_unfenced_is_removed_when_only_fenced_runs_are_wanted_and_there_is_no_fence() {
    let (r, holder) = full("req-only-fenced");
    sandbox_is(&r.d, true);
    let (task, request) = r.asks("w");
    sandbox::set(&r.d, &crate::host_proto::SandboxSet { off: true, domains: vec![], only_fenced: true, allow_unfenced: true, env_extra: None, read_extra: None }).unwrap();
    r.end(&holder.id);
    wait_for("the request to go", || r.requests().is_empty());
    r.quiet();
    assert_eq!((r.removed(), r.started(), r.runs_of(&task).len()), (vec![(request, "fence".to_string())], 1, 0));
}

/// A request whose turn finds no place waits on: "no place" has the code of "already running" and must not read as a refusal.
#[test]
fn a_request_with_no_place_at_its_turn_waits_on() {
    let (r, _holder) = full("req-no-place");
    let (task, request) = r.asks("w");
    r.t.request_start(&request, &mut false);
    r.quiet();
    assert_eq!((r.requests(), r.removed(), r.started(), r.runs_of(&task).len()), (vec![request], vec![], 1, 0));
}

/// Settings the host cannot read back make no run.
#[test]
fn a_request_whose_settings_cannot_be_read_is_removed_as_refused() {
    let (r, holder) = full("req-junk");
    let (task, request) = r.asks("w");
    r.sql("UPDATE run_requests SET settings = 'junk'");
    r.end(&holder.id);
    wait_for("the request to go", || r.requests().is_empty());
    r.quiet();
    assert_eq!((r.removed(), r.started(), r.runs_of(&task).len()), (vec![(request, "refused".to_string())], 1, 0));
}

/// A second accepted key: the last accepted one cannot be removed.
fn second_desktop(d: &Path) -> (ItemDecider, String) {
    let key = crate::host_proto::proof::DesktopKey::ensure(d, "second").unwrap();
    crate::host::desktops::prove(d, "n", &crate::host_proto::DesktopProve { public_key: key.public(), signature: key.sign("n"), label: "second".into() }).unwrap();
    crate::host::desktops::accept(d, &key.public()).unwrap();
    (ItemDecider::from_proven_key(&key.public()), key.public())
}

/// A key removed while its start waits starts nothing, as for a linked start; a key that is still accepted does. A row with no key starts nothing.
#[test]
fn a_waiting_start_of_a_key_that_is_no_longer_accepted_is_removed() {
    let (r, holder) = full("req-key");
    let (second, public) = second_desktop(&r.d);
    let task = r.task("w").id;
    let Started::Waits { waiting } = r.t.start_or_wait(&can_wait(&task), Some(&second)).unwrap() else { panic!("it ran with no place") };
    let gone = waiting.request.unwrap();
    r.asks("kept");
    let (_, keyless) = r.asks("no key");
    r.sql(&format!("UPDATE run_requests SET settings = json_remove(settings, '$.by') WHERE id = '{keyless}'"));
    crate::host::desktops::remove(&r.d, &public).unwrap();
    r.end(&holder.id);
    let (execution, prompt) = r.nth(1);
    assert_eq!(prompt, "kept");
    r.quiet();
    r.end(&execution);
    wait_for("the last one to go", || r.requests().is_empty());
    r.quiet();
    let mut removed = r.removed();
    removed.sort();
    let mut want = vec![(gone, "refused".to_string()), (keyless, "refused".to_string())];
    want.sort();
    assert_eq!((removed, r.started(), r.runs_of(&task).len()), (want, 2, 0));
}

#[test]
fn a_waiting_start_waits_while_the_list_of_keys_cannot_be_read() {
    let (r, holder) = full("req-keys-unread");
    let (_, request) = r.asks("w");
    let list = r.d.join(crate::host::desktops::LIST);
    let was = std::fs::read(&list).unwrap();
    r.t.places.retry_ms.store(10, Ordering::SeqCst);
    std::fs::write(&list, b"{").unwrap();
    r.end(&holder.id);
    r.quiet();
    assert_eq!((r.requests(), r.removed(), r.started()), (vec![request], vec![], 1));
    std::fs::write(&list, was).unwrap();
    wait_for("the retry to start it", || r.started() == 2);
}

/// No run is going whose end would ask again, so the pass sets the retry itself.
#[test]
fn a_limit_that_cannot_be_read_is_asked_again_until_it_can() {
    let (r, holder) = full("req-limit-unread");
    r.asks("w");
    r.quiet();
    r.t.places.retry_ms.store(10, Ordering::SeqCst);
    r.sql("UPDATE run_limit SET max = 0");
    r.end(&holder.id);
    let seen = r.t.places.passes.load(Ordering::SeqCst);
    wait_for("several retries", || r.t.places.passes.load(Ordering::SeqCst) >= seen + 4);
    assert_eq!(r.started(), 1);
    r.sql("UPDATE run_limit SET max = 1");
    wait_for("the retry to start it", || r.started() == 2);
}

#[test]
fn one_pass_probes_the_fence_once_for_all_that_wait() {
    let (r, holder) = full("req-probes");
    for prompt in ["a", "b", "c"] {
        r.asks(prompt);
    }
    r.quiet();
    sandbox::next_probe_for_tests(&r.d, Some("bubblewrap"));
    let before = sandbox::probes_for_tests(&r.d);
    r.ends_unheard(&holder.id, RunOutcome::Succeeded);
    r.pass();
    assert_eq!((sandbox::probes_for_tests(&r.d) - before, r.requests().len(), r.started()), (1, 3, 1));
}

#[test]
fn many_calls_leave_one_pass_waiting_at_most() {
    let (r, _holder) = full("req-passes");
    r.asks("w");
    r.quiet();
    let held = r.t.places.hold_passes();
    for _ in 0..50 {
        r.t.places_later();
    }
    assert_eq!(r.t.places.pending.load(Ordering::SeqCst), 1);
    drop(held);
    r.quiet();
}

#[test]
fn a_stop_between_a_requests_row_and_its_place_in_the_line_leaves_no_entry() {
    let (r, _holder) = full("req-push");
    let t = r.t.clone();
    *r.t.places.before_push.lock().unwrap() = Some(Box::new(move || drop(t.store.requests_remove_stopped().unwrap())));
    let e = r.try_wait(&can_wait(&r.task("w").id)).unwrap_err();
    assert_eq!((e.code, r.line(), r.said("place.asked").len()), (ErrorCode::Exists, vec![], 0), "{}", e.message);
}

#[test]
fn a_request_that_is_not_in_the_line_takes_no_place() {
    let (r, _holder) = full("req-no-entry");
    let (_, first) = r.asks("w");
    let (_, second) = r.asks("w2");
    r.quiet();
    for id in [&first, &second] {
        r.t.place_forget(&Of::Request(id.clone()));
    }
    r.quiet();
    r.t.request_start(&first, &mut false);
    assert_eq!((r.line(), r.removed()), (vec![], vec![(first, "gone".to_string())]));
    // and with no limit, where no line is waited in
    r.limit(None);
    r.t.request_start(&second, &mut false);
    r.quiet();
    assert_eq!((r.started(), r.removed().len()), (1, 2));
}

/// The kill switch stops through `cancel_task`: a fault of the waiting starts must not come between it and an agent.
#[test]
fn a_fault_of_the_waiting_starts_never_keeps_an_agent_from_being_stopped() {
    let r = rig("cancel-fault");
    let going = r.own();
    let done = r.own();
    r.end_with(&done.id, Outcome::Succeeded, "ok");
    r.flow("wf", Arrangement::Sequence, &[("a", "work")], None);
    let (run, _) = r.run("wf", "desktop");
    let (of_step, _) = r.nth(2);
    r.end(&of_step);
    wait_for("the run to end", || r.state(&run) == WfState::Done);
    let step = r.step(&run, "a").task.unwrap();
    r.sql("ALTER TABLE run_requests RENAME TO run_requests_gone");
    assert!(!r.t.cancel_task(&step).unwrap(), "a step never waits, so nothing is read");
    assert!(r.t.cancel_task(&done.task_id).is_err(), "left as it is: the fault is told");
    assert!(r.t.cancel_task(&going.task_id).unwrap());
    wait_for("the agent to stop", || r.runs_of(&going.task_id)[0].observed == ExecutionObserved::Exited);
}

/// IKE-378: a start that waited on a root before the start was refused is dropped at its turn, once, and not tried again.
#[test]
fn a_waiting_start_on_the_root_of_a_run_is_dropped_at_its_turn() {
    let r = rig("root-waits");
    r.limit(Some(1));
    let going = r.own();
    let (task, request) = r.asks("on what became a root");
    r.t.store.conn_for_tests().execute("INSERT INTO wf_runs (id, workflow_id, name, snapshot, task_id, state, ticket, trace, decided_by, created_at) VALUES ('wr-old', 'w', 'n', '{}', ?1, 'done', '', '{}', 'desktop', 'x')", [&task]).unwrap();
    r.t.cancel_execution(&going.id).unwrap();
    wait_for("the request to go", || !r.said("place.removed").is_empty());
    r.t.places_later();
    r.limit(Some(2));
    assert_eq!((r.removed(), r.line(), r.said("place.removed").len(), r.started()), (vec![(request, "refused".to_string())], vec![], 1, 1));
    assert!(r.t.store.executions_of(&task).unwrap().is_empty());
}

/// IKE-380: no step starts once a sibling has failed, also when the failure lands after the pass read the steps and before the write of the
/// new lần chạy. `before_take` is that point.
#[test]
fn no_step_starts_when_a_sibling_fails_between_the_read_of_the_steps_and_the_write_of_the_run() {
    let mut got = vec![];
    for (name, plan, limit) in [("late-run", false, None), ("late-plan", true, None), ("late-run-limit", false, Some(10)), ("late-plan-limit", true, Some(10))] {
        let r = rig(name);
        r.limit(limit);
        // at most 2 steps go at once (the default of a run and of a Plan), so `c` waits for one of `a` and `b` to end
        let id = if plan {
            r.plan(&["a", "b", "c"]).0
        } else {
            r.flow("wf", Arrangement::Parallel, &[("a", "work of a"), ("b", "work of b"), ("c", "work of c")], None);
            r.run("wf", "desktop").0
        };
        let ((a, a_asked), (b, _)) = (r.nth(0), r.nth(1));
        assert!(a_asked.contains(if plan { "plan step a" } else { "work of a" }), "{a_asked}");
        r.quiet();
        assert_eq!(r.started(), 2, "{name}");
        // the pass that `b` asks for reads `a` as running and goes for `c`; `a` fails before the lần chạy of `c` is written
        let sink = r.held.runs.lock().unwrap().iter().find(|x| x.execution == a).unwrap().sink.clone();
        *r.t.places.before_take.lock().unwrap() = Some(Box::new(move || sink.event(RunEvent::Finished { outcome: Outcome::Failed("x".into()), result: None, exit_code: None })));
        r.end(&b);
        let state = |step: &str| if plan { r.plan_step(&id, step).state } else { r.step(&id, step).state };
        wait_for("the failure of a to be read", || state("a") == StepState::Failed);
        r.quiet();
        got.push((name, r.started(), state("c")));
    }
    assert_eq!(got, ["late-run", "late-plan", "late-run-limit", "late-plan-limit"].map(|name| (name, 2, StepState::Skipped)), "(case, runs started, state of c)");
}

/// IKE-380: a step held at the write of its run is never held for good: it starts when the step beside it went through after all, and it is
/// skipped when that one turns out cancelled.
#[test]
fn a_step_held_for_a_sibling_starts_or_is_skipped_once_the_sibling_is_read() {
    for plan in [false, true] {
        for cancelled in [false, true] {
            let r = rig(&format!("held-{plan}-{cancelled}"));
            let id = if plan {
                r.plan(&["a", "b", "c"]).0
            } else {
                r.flow("wf", Arrangement::Parallel, &[("a", "work of a"), ("b", "work of b"), ("c", "work of c")], None);
                r.run("wf", "desktop").0
            };
            let ((a, _), (b, _)) = (r.nth(0), r.nth(1));
            r.quiet();
            let state = |step: &str| if plan { r.plan_step(&id, step).state } else { r.step(&id, step).state };
            let task = r.t.store.execution_get(&a).unwrap().unwrap().task_id;
            let (sink, t, of) = (r.held.runs.lock().unwrap().iter().find(|x| x.execution == a).unwrap().sink.clone(), Arc::downgrade(&r.t), task.clone());
            *r.t.places.before_take.lock().unwrap() = Some(Box::new(move || {
                if cancelled {
                    // the cancel is written and the run of `a` still goes
                    assert!(t.upgrade().unwrap().store.task_cancel_unless_succeeded(&of).unwrap());
                } else {
                    sink.event(RunEvent::Finished { outcome: Outcome::Succeeded, result: Some(answer(&[], None)), exit_code: None });
                }
            }));
            r.end(&b);
            wait_for("b to be read", || state("b") == StepState::Succeeded);
            r.quiet();
            if cancelled {
                assert_eq!((r.started(), state("c")), (2, StepState::Pending), "plan {plan}: c waits for a to be read");
                r.end(&a);
                wait_for("a to be read", || state("a") == StepState::Cancelled);
                r.quiet();
                assert_eq!((r.started(), state("c")), (2, StepState::Skipped), "plan {plan}");
            } else {
                wait_for("c to start", || state("c") == StepState::Running);
                r.quiet();
                assert_eq!((r.started(), state("a")), (3, StepState::Succeeded), "plan {plan}");
            }
        }
    }
}

/// What holds a step back and what does not, at the write of its run.
#[test]
fn only_a_sibling_that_ended_or_was_cancelled_while_its_row_runs_holds_a_step_back() {
    let r = rig("unread-write");
    let root = r.task("root");
    let steps: Vec<Step> = ["a", "c"].iter().map(|k| Step::new(k, k, k, vec![], false)).collect();
    // never approved, so no pass of its own moves a row
    let plan = r.t.store.plan_create(&root.id, None, &steps).unwrap().id;
    let of = |key: &str| {
        let new = NewTask { title: key.into(), prompt: key.into(), cwd: r.d.to_string_lossy().into(), repo: None, legacy: None, grant: None };
        r.t.store.task_create_for(&new, Some(&PlanLink { plan: plan.clone(), step: key.into() }), None, &Decider::by("desktop".to_string())).unwrap().id
    };
    let (a, c) = (of("a"), of("c"));
    let write = |task: &str| r.t.store.execution_create_as(task, "", "fake", RunMode::Headless, Some("desktop"), None, None, None, None);
    let held = |task: &str| write(task).err().is_some_and(|e| e == crate::host::store::places::STEP_UNREAD);
    r.t.store.step_set(&plan, "a", StepState::Running, None).unwrap();
    assert!(!held(&c), "a's row runs before its run is written");
    let run = write(&a).unwrap().id;
    assert!(!held(&c), "a's run goes");
    r.ends_unheard(&run, RunOutcome::Failed);
    for outcome in [RunOutcome::Failed, RunOutcome::Succeeded] {
        let before = r.t.store.executions_of(&c).unwrap().len();
        assert!(held(&c), "{outcome:?} and not read");
        assert_eq!(r.t.store.executions_of(&c).unwrap().len(), before, "nothing is written");
        // a step is not held by its own end; the run made here ends the next way
        let run = write(&a).unwrap().id;
        r.ends_unheard(&run, RunOutcome::Succeeded);
    }
    r.t.store.step_set(&plan, "a", StepState::Failed, None).unwrap();
    assert!(!held(&c), "read: what the pass says now decides");
    r.t.store.step_set(&plan, "a", StepState::Running, None).unwrap();
    let run = write(&a).unwrap().id;
    assert!(r.t.store.task_cancel_unless_succeeded(&a).unwrap());
    assert!(held(&c), "cancelled, its run {run} still going");
}

/// After a restart and a resume, the Tasks of the steps to run again still read `failed`: whether they had failed before the host went
/// down or were still running then, none of them holds another back.
#[test]
fn the_steps_of_a_run_resumed_after_a_restart_hold_each_other_back_from_nothing() {
    for running in [false, true] {
        let r = rig(&format!("resumed-{running}"));
        r.flow("wf", Arrangement::Parallel, &[("a", "work of a"), ("b", "work of b"), ("c", "work of c")], None);
        let (run, _) = r.run("wf", "desktop");
        let ((a, _), (b, _)) = (r.nth(0), r.nth(1));
        r.quiet();
        let _gone = running.then(|| r.t.places.hold_passes());
        if !running {
            r.end_with(&a, Outcome::Failed("x".into()), "");
            r.end_with(&b, Outcome::Failed("x".into()), "");
            wait_for("the run to fail", || r.state(&run) == WfState::Failed);
            r.quiet();
        }

        crate::host::tasks::engine_tests::host_ended(&r.t);
        let (next, held, _) = open(&r.d, "events2");
        next.reconcile();
        next.wfrun_resume(&run, "desktop").unwrap();
        wait_for("both to run again", || held.runs.lock().unwrap().len() == 2);
        let end = |n: usize| {
            let sink = held.runs.lock().unwrap()[n].sink.clone();
            sink.event(RunEvent::Finished { outcome: Outcome::Succeeded, result: Some(answer(&[], None)), exit_code: None });
        };
        end(0);
        wait_for("c to start", || held.runs.lock().unwrap().len() == 3);
        end(1);
        end(2);
        wait_for("the run to be done", || next.wfrun_get(&run).unwrap().state == WfState::Done);
    }
}

#[test]
fn the_end_of_a_run_leaves_no_task_of_it_open_and_no_place_waited_for() {
    // by the owner's cancel, by the stop, and by the stop when the run's row cannot be read
    for (name, stop, unread) in [("end-cancel", false, false), ("end-stop", true, false), ("end-unread", true, true)] {
        let r = rig(name);
        r.limit(Some(1));
        r.flow("wf", Arrangement::Parallel, &[("a", "work"), ("b", "work")], Some(FixLoop { fixer: "fixer".into(), max: 2 }));
        let (run, of) = r.run("wf", "rule:hm-1");
        r.nth(0);
        r.waits(&[&of]);
        // Tasks of no step, found by the run alone: a check fixer made and never started, and a fixer that ended, which stays as it ended
        let plant = |id: &str, step: &str, observed: &str| {
            r.t.store.conn_for_tests().execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at, run_id, run_stage, run_step, run_round) VALUES (?1, 't', 'p', '/', 'active', ?2, 'x', 'x', ?3, 's1', ?4, 0)", [id, observed, &run, step]).unwrap();
        };
        plant("tk-check", ".checkfix", "new");
        plant("tk-failed", ".fix", "failed");
        let tasks = || -> Vec<(String, String)> {
            let c = r.t.store.conn_for_tests();
            let mut st = c.prepare("SELECT run_step, observed FROM tasks WHERE run_id = ?1 ORDER BY run_step").unwrap();
            st.query_map([&run], |x| Ok((x.get(0)?, x.get(1)?))).unwrap().map(Result::unwrap).collect()
        };
        if unread {
            // with no engine pass under way, so that none writes the good trace back
            {
                let _no_pass = r.t.sched.lock().unwrap_or_else(|e| e.into_inner());
                r.t.store.conn_for_tests().execute("UPDATE wf_runs SET trace = 'bad' WHERE id = ?1", [&run]).unwrap();
            }
            assert!(r.t.wfrun_get(&run).is_err());
        }
        if stop {
            let out = r.t.automatic_stop_and_wait(&Stopper::Cli).unwrap();
            assert_eq!((out.state.ended, out.state.failed), (1, 0), "{name}");
        } else {
            r.t.wfrun_cancel(&run).unwrap();
        }
        let want = [(".checkfix", "cancelled"), (".fix", "failed"), ("a", "cancelled"), ("b", "cancelled")];
        assert_eq!(tasks(), want.map(|(s, o)| (s.to_string(), o.to_string())), "{name}");
        r.waits(&[]);
        wait_for("no agent of the run left", || r.t.store.task_ids_open_of_run(&run).unwrap().is_empty() && r.t.store.headless_going().unwrap() == 0);
        if stop {
            r.t.automatic_rearm("desktop").unwrap();
        }
        assert_eq!(r.started(), 1, "{name}: what waited never started");
    }
}

/// IKE-521: a card of the bot that assigns the Việc removes the waiting starts of its Tasks in its own write, so one asked for an
/// earlier assignee does not start when the Việc is given that assignee again. An edit without a card leaves the line as it is.
#[test]
fn a_card_removes_the_waiting_starts_of_the_viec_and_they_do_not_come_back() {
    use super::items::assignee_tests::{card_edit, shown_of};
    let r = rig("card");
    let desk = super::items::test_desktop(&r.d);
    use super::items::assignee_tests::{made_agent, made_team, team_target};
    made_agent(&r.t, &desk, "dev");
    let (x, y) = (team_target(&made_team(&r.t, &desk, "X", &[])), team_target(&made_team(&r.t, &desk, "Y", &[])));
    std::fs::create_dir_all(r.d.join("repo").join(".git")).unwrap();
    std::fs::write(r.d.join("repo").join(".git").join("config"), "").unwrap();
    let repo = crate::host::repoid::main_worktree(&r.d.join("repo")).unwrap();
    let new: ItemCreate = serde_json::from_value(serde_json::json!({ "title": "A Viec", "type": "task", "status": "todo", "repo": repo, "assigneeTarget": x })).unwrap();
    let item = r.t.item_create(&new, &desk).unwrap().id;
    r.limit(Some(1));
    let busy = r.own();
    let linked = r.task("waits");
    r.t.item_link(&ItemLink { item: item.clone(), task: linked.id.clone() }, &desk).unwrap();
    let free = r.task("of no Viec");
    let ask = |task: &str| r.t.start_or_wait(&ExecutionStart { task: task.into(), runtime: Some("fake".into()), can_wait: true, ..Default::default() }, Some(&desk));
    assert!(matches!(ask(&linked.id), Ok(Started::Waits { .. })));
    assert!(matches!(ask(&free.id), Ok(Started::Waits { .. })));
    let waiting = || r.t.store.requests_waiting().unwrap().into_iter().map(|w| w.task).collect::<Vec<_>>();
    assert_eq!(waiting(), [linked.id.clone(), free.id.clone()]);
    // an edit without a card takes nothing out of the line
    r.t.item_edit(&ItemEdit { id: item.clone(), title: Some("Renamed".into()), ..Default::default() }, &desk).unwrap();
    assert_eq!(waiting().len(), 2);
    let press = |target: &AssigneeRef| r.t.item_edit(&card_edit(&item, target.clone(), shown_of(&r.t, &desk, &item)), &desk);
    // a card that is not written removes nothing
    r.t.store.conn_for_tests().execute_batch("CREATE TRIGGER no_card BEFORE INSERT ON audit_log WHEN NEW.kind = 'bot_card.approved' BEGIN SELECT RAISE(ABORT, 'no'); END").unwrap();
    press(&y).unwrap_err();
    r.t.store.conn_for_tests().execute_batch("DROP TRIGGER no_card").unwrap();
    assert_eq!((waiting().len(), r.line().len()), (2, 2));
    press(&y).unwrap();
    assert_eq!((waiting(), r.line().len()), (vec![free.id.clone()], 1));
    let said: Vec<(String, String)> = r.log.tail(0, 5000).into_iter().filter(|e| e["type"] == "place.removed").map(|e| (e["data"]["task"].as_str().unwrap().into(), e["data"]["reason"].as_str().unwrap().into())).collect();
    assert_eq!(said, [(linked.id.clone(), "assignee".to_string())]);
    press(&x).unwrap();
    r.end(&busy.id);
    // the place goes to the start that still waits, and none is made for the Task of the Việc
    r.nth(1);
    r.quiet();
    assert_eq!((r.started(), r.t.get(&linked.id).unwrap().executions.len(), r.t.get(&free.id).unwrap().executions.len()), (2, 0, 1));
}
