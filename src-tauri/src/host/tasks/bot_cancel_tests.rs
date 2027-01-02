//! `bot.cancel` (IKE-524). Runs here go on until they are told to stop, and every thing a card shows is read from the answers the app
//! gets (`task.get`, `place.list`, `plan.get`, `run.get`).
use super::bot_tests::repo;
use super::items::{test_desktop, ItemDecider};
use super::*;
use crate::host::audit::{KeyMode, KeySource, MemKeys};
use crate::host::eventlog::EventLog;
use crate::host::runtime::claude::sandbox;
use crate::host::runtime::{AdapterCaps, Outcome, RuntimeAdapter};
use crate::host::store::{Decider, Store};
use crate::host::{NoObserver, RING_BYTES};
use crate::host_proto::RunState as WfState;
use std::path::PathBuf;
use std::sync::atomic::AtomicU32;

#[derive(Default)]
struct Held {
    started: Mutex<Vec<(String, Arc<dyn RunSink>)>>,
    told: Mutex<Vec<String>>,
    /// A run that is told to stop says nothing back: it still goes.
    deaf: AtomicBool,
}

struct Holds(Arc<Held>);
struct Handle(Arc<Held>, String, Arc<dyn RunSink>);

impl RunHandle for Handle {
    fn cancel(&self) {
        self.0.told.lock().unwrap().push(self.1.clone());
        if !self.0.deaf.load(Ordering::SeqCst) {
            let sink = self.2.clone();
            std::thread::spawn(move || sink.event(RunEvent::Finished { outcome: Outcome::Cancelled, result: None, exit_code: None }));
        }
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
        sink.event(RunEvent::Started { runtime_session: None, version: None });
        self.0.started.lock().unwrap().push((req.execution.clone(), sink.clone()));
        Ok(Arc::new(Handle(self.0.clone(), req.execution, sink)))
    }
}

struct Rig {
    t: Arc<Tasks>,
    held: Arc<Held>,
    log: Arc<EventLog>,
    d: PathBuf,
    /// The repo the Tasks and runs work in.
    cwd: String,
    desk: ItemDecider,
}

impl Drop for Rig {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.d);
    }
}

static DIRS: AtomicU32 = AtomicU32::new(0);

fn rig() -> Rig {
    rig_on(KeySource::Mem(MemKeys::new()))
}

/// With `NoStore` no chain key is made or kept while the scene is set up, so the card is the first to ask a key store.
fn rig_on(source: KeySource) -> Rig {
    let d = std::env::temp_dir().join(format!("iketerm-card-stop-{}-{}", std::process::id(), DIRS.fetch_add(1, Ordering::SeqCst)));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let held = Arc::new(Held::default());
    let mut registry = Registry::new();
    registry.register(Arc::new(Holds(held.clone())));
    registry.set_confirms_ends(true);
    let log = EventLog::open(&d.join("events"), 1).unwrap();
    let t = Tasks::with_registry(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)), registry);
    sandbox::allow_unfenced_for_tests(&d);
    sandbox::reading_for_tests(&d, Some(None), false);
    t.audit_source_for_tests(source);
    t.records_knows(|| Ok(std::iter::empty::<String>().collect()));
    for id in ["qa", "fixer"] {
        t.role_save(&Role { id: id.into(), name: id.into(), instruction: "You work.".into(), ..Default::default() }).unwrap();
    }
    let desk = test_desktop(&d);
    let cwd = repo(&d, "work");
    Rig { t, held, log, d, cwd, desk }
}

fn wait_for(what: &str, mut f: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(60);
    while !f() {
        assert!(Instant::now() < end, "gave up waiting for {what}");
        std::thread::sleep(Duration::from_millis(5));
    }
}

const SECRET: &str = "CANARY-TEXT";

impl Rig {
    fn task(&self) -> Task {
        self.t.create(&NewTask { title: SECRET.into(), prompt: SECRET.into(), cwd: self.cwd.clone(), repo: None, legacy: None, grant: None }).unwrap()
    }
    fn asked_for(task: &str) -> ExecutionStart {
        ExecutionStart { task: task.into(), runtime: Some("fake".into()), can_wait: true, ..Default::default() }
    }
    fn start(&self, task: &str) -> Execution {
        self.t.start(&ExecutionStart { task: task.into(), runtime: Some("fake".into()), ..Default::default() }).unwrap()
    }
    fn waits(&self, task: &str) {
        assert!(matches!(self.t.start_or_wait(&Self::asked_for(task), Some(&self.desk)).unwrap(), Started::Waits { .. }), "it ran with a place free");
    }
    fn limit(&self, n: u32) {
        self.t.place_limit(Some(n), &self.desk).unwrap();
    }
    /// A Task with an attempt that goes.
    fn going(&self) -> String {
        let t = self.task().id;
        self.start(&t);
        t
    }
    /// A Task whose start waits for a place.
    fn waiting(&self) -> String {
        self.limit(1);
        self.going();
        let t = self.task().id;
        self.waits(&t);
        t
    }
    fn started(&self) -> usize {
        self.held.started.lock().unwrap().len()
    }
    fn told(&self) -> Vec<String> {
        self.held.told.lock().unwrap().clone()
    }
    fn end(&self, execution: &str, outcome: Outcome) {
        let sink = self.held.started.lock().unwrap().iter().find(|(e, _)| e == execution).unwrap().1.clone();
        sink.event(RunEvent::Finished { outcome, result: None, exit_code: None });
        wait_for("the attempt to end", || self.t.execution(execution).unwrap().ended_at.is_some());
    }
    /// Nothing of the host is still at work: every told run has ended and no pass over the line or a run is asked for.
    fn quiet(&self) {
        wait_for("every told run to end", || self.held.deaf.load(Ordering::SeqCst) || self.told().iter().all(|e| self.t.execution(e).unwrap().ended_at.is_some()));
        // a thread of the host holds its own `Arc` while it works, from the moment it is spawned: a pass, the line, what follows a run's end
        wait_for("the host's threads to end", || Arc::strong_count(&self.t) == 1);
    }
    /// `quiet`, and for a scene that stops a step also the end of its run, which comes after the step's on a thread of the host's.
    fn settled(&self, scene: &str) {
        self.quiet();
        if scene.starts_with("step") {
            wait_for("the run of the step to end", || self.texts("SELECT id FROM wf_runs WHERE state = 'running'").is_empty());
            self.quiet();
        }
    }
    fn attempt(&self, task: &str) -> String {
        let got = self.t.get(task).unwrap();
        got.executions.iter().rev().find(|e| matches!(e.observed, ExecutionObserved::Starting | ExecutionObserved::Running)).unwrap().id.clone()
    }
    fn request(&self, task: &str) -> String {
        self.t.place_list().unwrap().waiting.into_iter().find(|w| w.task == task).unwrap().request.unwrap()
    }
    fn plan_shown(&self, plan: &str) -> &'static str {
        match self.t.plan_get(plan).unwrap().state {
            PlanState::Proposed => "proposed",
            PlanState::Approved | PlanState::Running => "going",
            s => panic!("the plan has ended: {}", s.as_str()),
        }
    }
    /// A Plan of one step, not decided.
    fn proposed(&self) -> String {
        let root = self.task();
        let steps = [Step::new("a", "a", SECRET, vec![], false)];
        self.t.store.plan_create(&root.id, None, &steps).unwrap().id
    }
    /// A Plan whose step has an attempt that goes.
    fn planned(&self) -> String {
        let id = self.proposed();
        let before = self.started();
        self.t.decide_plan(&PlanDecide { id: id.clone(), approve: true, runtime: Some("fake".into()), ..Default::default() }, "desktop").unwrap();
        wait_for("the step to start", || !self.texts("SELECT key FROM plan_steps WHERE state = 'running'").is_empty() && self.started() > before);
        self.quiet();
        id
    }
    fn flow(&self, arrangement: Arrangement, steps: &[&str], retry: Option<(u32, u32)>) {
        let steps = steps.iter().enumerate().map(|(i, id)| WorkflowStep { retry: retry.filter(|_| i == 0).map(|(extra, wait)| Retry { extra, wait }), id: (*id).into(), role: "qa".into(), task: SECRET.into() }).collect();
        let stage = Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "S1".into(), arrangement, mode: StageMode::Auto, steps, fix_loop: None, gate: String::new(), push: false };
        let w = Workflow { id: "wf".into(), name: "wf".into(), description: String::new(), stages: vec![stage], builtin: None };
        self.t.store.graph_put(&crate::host::graph::graph_of(&w), &[], None).unwrap();
    }
    fn begin(&self) -> String {
        let a = WfRunStart { workflow: "wf".into(), task: SECRET.into(), cwd: self.cwd.clone(), runtime: Some("fake".into()), ..Default::default() };
        self.t.wfrun_start_by(&a, &Decider::by("desktop".to_string())).map_err(ErrorBody::from).unwrap().id
    }
    /// A run whose first step has an attempt that goes: the run and that step's Task.
    fn running(&self) -> (String, String) {
        self.flow(Arrangement::Sequence, &["a"], None);
        let before = self.started();
        let run = self.begin();
        // the run's step reads `running` a moment after its agent is started
        wait_for("the step to start", || !self.texts("SELECT step FROM wf_run_steps WHERE state = 'running'").is_empty() && self.started() > before);
        let execution = self.held.started.lock().unwrap()[before].0.clone();
        let task = self.t.execution(&execution).unwrap().task_id;
        self.quiet();
        (run, task)
    }

    fn card(&self, kind: CancelKind, id: &str, shown: &str) -> Result<CancelOutcome, ErrorBody> {
        self.t.bot_cancel(&BotCancel { kind, id: id.into(), shown: shown.into() }, &self.desk).map(|ok| ok.outcome)
    }

    fn sql(&self, sql: &str) {
        self.t.store.conn_for_tests().execute_batch(sql).unwrap();
    }
    fn texts(&self, sql: &str) -> Vec<String> {
        let c = self.t.store.conn_for_tests();
        let mut st = c.prepare(sql).unwrap();
        let rows = st.query_map([], |r| r.get::<_, String>(0)).unwrap();
        rows.collect::<Result<_, _>>().unwrap()
    }
    /// What a stop can change, without ids and times, and the kinds of the events and of the audit rows beside the card's own.
    fn state(&self) -> Vec<String> {
        let mut out = vec![];
        for sql in [
            "SELECT 'task ' || desired || ' ' || observed FROM tasks ORDER BY rowid",
            "SELECT 'attempt ' || attempt || ' ' || desired || ' ' || observed || ' ' || COALESCE(outcome, '-') FROM executions ORDER BY rowid",
            "SELECT 'request ' || (removed_at IS NULL) || ' ' || COALESCE(reason, '-') FROM run_requests ORDER BY rowid",
            "SELECT 'plan ' || state FROM plans ORDER BY rowid",
            "SELECT 'plan step ' || key || ' ' || state FROM plan_steps ORDER BY rowid",
            "SELECT 'run ' || state FROM wf_runs ORDER BY rowid",
            "SELECT 'run step ' || step || ' ' || state FROM wf_run_steps ORDER BY rowid",
            "SELECT 'audit ' || kind || ' ' || COALESCE(outcome, '-') FROM audit_log WHERE kind NOT IN ('bot_card.approved', 'key.created', 'audit.unvouched') ORDER BY kind",
        ] {
            out.extend(self.texts(sql));
        }
        let mut events: Vec<String> = self.log.tail(0, 5000).into_iter().map(|e| format!("event {}", e["type"].as_str().unwrap())).collect();
        // the first row that is signed makes the chain key: no part of a stop
        events.retain(|e| e != "event audit.head");
        events.sort();
        out.extend(events);
        out
    }
    /// The audit rows of cards.
    fn cards(&self) -> Vec<String> {
        self.texts("SELECT target_kind || ' ' || outcome FROM audit_log WHERE kind = 'bot_card.approved' ORDER BY num")
    }
}

/// One thing that can be stopped, made ready: what the card names, and today's command for the same press.
type Press = Box<dyn Fn(&Rig)>;
type Scene = (CancelKind, String, String, Press);

fn a_task(r: &Rig) -> Scene {
    let t = r.going();
    let shown = r.attempt(&t);
    (CancelKind::Task, t.clone(), shown, Box::new(move |r| assert!(r.t.cancel_asked(&t).is_ok())))
}
fn a_waiting_task(r: &Rig) -> Scene {
    let t = r.waiting();
    let shown = r.request(&t);
    (CancelKind::Task, t.clone(), shown, Box::new(move |r| assert!(r.t.cancel_asked(&t).is_ok())))
}
fn an_asked_task(r: &Rig) -> Scene {
    r.held.deaf.store(true, Ordering::SeqCst);
    let t = r.going();
    let shown = r.attempt(&t);
    r.t.cancel_execution(&shown).unwrap();
    (CancelKind::Task, t.clone(), shown, Box::new(move |r| assert!(r.t.cancel_asked(&t).is_ok())))
}
fn an_execution(r: &Rig) -> Scene {
    let t = r.going();
    let shown = r.attempt(&t);
    let e = shown.clone();
    (CancelKind::Execution, t, shown, Box::new(move |r| r.t.cancel_execution(&e).unwrap()))
}
fn a_place(r: &Rig) -> Scene {
    let t = r.waiting();
    let shown = r.request(&t);
    let request = shown.clone();
    (CancelKind::Place, t, shown, Box::new(move |r| r.t.place_cancel(&request).unwrap()))
}
fn a_proposed_plan(r: &Rig) -> Scene {
    let id = r.proposed();
    let shown = r.plan_shown(&id).to_string();
    (CancelKind::Plan, id.clone(), shown, Box::new(move |r| drop(r.t.cancel_plan_by(&id, "desktop").unwrap())))
}
fn a_going_plan(r: &Rig) -> Scene {
    let id = r.planned();
    let shown = r.plan_shown(&id).to_string();
    (CancelKind::Plan, id.clone(), shown, Box::new(move |r| drop(r.t.cancel_plan_by(&id, "desktop").unwrap())))
}
fn a_run(r: &Rig) -> Scene {
    let (run, _) = r.running();
    (CancelKind::Run, run.clone(), "running".into(), Box::new(move |r| drop(r.t.wfrun_cancel_by(&run, "desktop").unwrap())))
}
fn a_step_task(r: &Rig) -> Scene {
    let (_, t) = r.running();
    let shown = r.attempt(&t);
    (CancelKind::Task, t.clone(), shown, Box::new(move |r| assert!(r.t.cancel_asked(&t).is_ok())))
}
fn a_step_execution(r: &Rig) -> Scene {
    let (_, t) = r.running();
    let shown = r.attempt(&t);
    let e = shown.clone();
    (CancelKind::Execution, t, shown, Box::new(move |r| r.t.cancel_execution(&e).unwrap()))
}

type Made = fn(&Rig) -> Scene;

const SCENES: [(&str, Made); 10] = [
    ("task", a_task),
    ("waiting task", a_waiting_task),
    ("task asked to stop", an_asked_task),
    ("execution", an_execution),
    ("place", a_place),
    ("proposed plan", a_proposed_plan),
    ("going plan", a_going_plan),
    ("run", a_run),
    ("step task", a_step_task),
    ("step execution", a_step_execution),
];

#[test]
fn a_card_stops_what_the_owners_command_stops_and_ends_the_agent() {
    for (name, scene) in SCENES {
        let (by_command, by_card) = (rig(), rig());
        let (_, _, _, press) = scene(&by_command);
        press(&by_command);
        by_command.quiet();
        let (kind, id, shown, _) = scene(&by_card);
        let going: Vec<String> = by_card.texts("SELECT id FROM executions WHERE ended_at IS NULL AND desired <> 'stopped' ORDER BY rowid");
        assert_eq!(by_card.card(kind, &id, &shown).unwrap(), CancelOutcome::Cancelled, "{name}");
        by_card.quiet();
        by_command.settled(name);
        by_card.settled(name);
        let end = Instant::now() + Duration::from_secs(20);
        while by_card.state() != by_command.state() && Instant::now() < end {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(by_card.state(), by_command.state(), "{name}");
        assert_eq!(by_card.cards().len(), 1, "{name}");
        // what was stopped has really ended; only a run that holds the one place for a waiting start goes on
        for e in &by_card.told() {
            assert!(by_card.held.deaf.load(Ordering::SeqCst) || by_card.t.execution(e).unwrap().ended_at.is_some(), "{name}");
        }
        if !matches!(name, "waiting task" | "place" | "task asked to stop" | "proposed plan") {
            assert!(!going.is_empty() && going.iter().all(|e| by_card.told().contains(e)), "{name}: {going:?} {:?}", by_card.told());
        }
    }
}

#[test]
fn a_second_press_finds_it_ended_and_writes_nothing() {
    for (name, scene) in SCENES {
        let r = rig();
        let (kind, id, shown, _) = scene(&r);
        r.held.deaf.store(false, Ordering::SeqCst);
        r.card(kind, &id, &shown).unwrap();
        if name == "task asked to stop" {
            continue; // its run says nothing back: see the test of a run that still goes
        }
        r.settled(name);
        let before = (r.state(), r.cards());
        assert_eq!(r.card(kind, &id, &shown).unwrap(), CancelOutcome::Ended, "{name}");
        assert_eq!((r.state(), r.cards()), before, "{name}");
    }
}

/// The card of a kind refuses, and nothing changes: no row, no event, no agent told.
fn refused(r: &Rig, kind: CancelKind, id: &str, shown: &str, code: ErrorCode) -> ErrorBody {
    let before = (r.state(), r.cards(), r.told());
    let e = r.card(kind, id, shown).unwrap_err();
    assert_eq!(e.code, code, "{kind:?} {shown}: {}", e.message);
    assert_eq!((r.state(), r.cards(), r.told()), before, "{kind:?} {shown}");
    e
}

#[test]
fn a_start_that_became_an_attempt_is_changed_and_the_attempt_goes_on() {
    let r = rig();
    r.limit(1);
    let holder = r.going();
    let t = r.task().id;
    r.waits(&t);
    let shown = r.request(&t);
    r.end(&r.attempt(&holder), Outcome::Succeeded);
    wait_for("the waiting start to run", || r.started() == 2);
    r.quiet();
    refused(&r, CancelKind::Task, &t, &shown, ErrorCode::Changed);
    refused(&r, CancelKind::Place, &t, &shown, ErrorCode::Changed);
}

#[test]
fn an_attempt_that_ended_for_another_is_changed_and_so_for_a_new_wait() {
    let r = rig();
    let t = r.going();
    let first = r.attempt(&t);
    r.end(&first, Outcome::Failed("no".into()));
    assert_eq!(r.card(CancelKind::Execution, &t, &first).unwrap(), CancelOutcome::Ended);
    assert_eq!(r.card(CancelKind::Task, &t, &first).unwrap(), CancelOutcome::Ended);
    r.start(&t);
    r.quiet();
    refused(&r, CancelKind::Execution, &t, &first, ErrorCode::Changed);
    refused(&r, CancelKind::Task, &t, &first, ErrorCode::Changed);
    r.end(&r.attempt(&t), Outcome::Failed("no".into()));
    r.limit(1);
    r.going();
    r.waits(&t);
    r.quiet();
    refused(&r, CancelKind::Task, &t, &first, ErrorCode::Changed);
    refused(&r, CancelKind::Execution, &t, &first, ErrorCode::Changed);
}

#[test]
fn a_plan_is_cancelled_only_as_shown() {
    let r = rig();
    let id = r.proposed();
    refused(&r, CancelKind::Plan, &id, "going", ErrorCode::Changed);
    r.t.decide_plan(&PlanDecide { id: id.clone(), approve: true, runtime: Some("fake".into()), ..Default::default() }, "desktop").unwrap();
    wait_for("the step to start", || r.started() == 1);
    r.quiet();
    refused(&r, CancelKind::Plan, &id, "proposed", ErrorCode::Changed);
    // `approved` and `running` are the one `going`
    r.sql("UPDATE plans SET state = 'approved'");
    assert_eq!(r.card(CancelKind::Plan, &id, "going").unwrap(), CancelOutcome::Cancelled);
    assert_eq!(r.card(CancelKind::Plan, &id, "going").unwrap(), CancelOutcome::Ended);
    assert_eq!(r.card(CancelKind::Plan, &id, "proposed").unwrap(), CancelOutcome::Ended);
}

#[test]
fn what_does_not_fit_or_is_not_there_is_refused() {
    let r = rig();
    let t = r.going();
    let ex = r.attempt(&t);
    let (run, _) = r.running();
    let root = r.t.wfrun_get(&run).unwrap().task_id;
    for (kind, shown) in [(CancelKind::Execution, "rq-1"), (CancelKind::Place, ex.as_str()), (CancelKind::Task, "running"), (CancelKind::Plan, "running"), (CancelKind::Run, "going")] {
        refused(&r, kind, &t, shown, ErrorCode::InvalidArgs);
    }
    for kind in [CancelKind::Task, CancelKind::Execution, CancelKind::Place] {
        let shown = if kind == CancelKind::Place { "rq-1" } else { "ex-1" };
        refused(&r, kind, "tk-none", shown, ErrorCode::NotFound);
        assert_eq!(refused(&r, kind, &root, shown, ErrorCode::Forbidden).message, Tasks::run_root_refusal().message);
    }
    refused(&r, CancelKind::Plan, "pl-none", "going", ErrorCode::NotFound);
    refused(&r, CancelKind::Run, "wr-none", "running", ErrorCode::NotFound);
    // a key that is not accepted stops nothing of any kind
    let stranger = ItemDecider::raw("desktop", "0000");
    let plan = r.proposed();
    for (kind, id, shown) in [(CancelKind::Task, &t, ex.as_str()), (CancelKind::Plan, &plan, "proposed"), (CancelKind::Run, &run, "running")] {
        let e = r.t.bot_cancel(&BotCancel { kind, id: id.clone(), shown: shown.into() }, &stranger).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
    }
    assert!(r.told().is_empty() && r.cards().is_empty());
}

#[test]
fn a_task_that_has_succeeded_gives_up_only_its_waiting_start() {
    let r = rig();
    let t = r.going();
    r.end(&r.attempt(&t), Outcome::Succeeded);
    r.limit(1);
    r.going();
    r.waits(&t);
    r.quiet();
    let shown = r.request(&t);
    refused(&r, CancelKind::Task, &t, &shown, ErrorCode::InvalidArgs);
    assert_eq!(r.card(CancelKind::Place, &t, &shown).unwrap(), CancelOutcome::Cancelled);
    assert_eq!(r.t.task(&t).unwrap().observed, TaskObserved::Succeeded);
}

#[test]
fn a_run_still_going_after_it_was_asked_to_stop_is_told_again_with_no_row() {
    let r = rig();
    r.held.deaf.store(true, Ordering::SeqCst);
    let t = r.going();
    let ex = r.attempt(&t);
    r.t.cancel_execution(&ex).unwrap();
    let before = r.state();
    assert_eq!(r.card(CancelKind::Execution, &t, &ex).unwrap(), CancelOutcome::Ended);
    assert_eq!(r.told(), [ex.clone(), ex.clone()]);
    assert_eq!((r.state(), r.cards()), (before, vec![]));
    // the Task is still to be cancelled
    assert_eq!(r.card(CancelKind::Task, &t, &ex).unwrap(), CancelOutcome::Cancelled);
    assert_eq!(r.card(CancelKind::Task, &t, &ex).unwrap(), CancelOutcome::Ended);
    // and told again, as it still goes
    assert_eq!(r.told().len(), 5);
    assert_eq!(r.cards(), ["task cancel"]);
}

#[test]
fn the_agent_ends_though_the_store_answers_nothing_after_the_write() {
    for kind in [CancelKind::Task, CancelKind::Execution] {
        let r = rig();
        r.held.deaf.store(true, Ordering::SeqCst);
        let t = r.going();
        let ex = r.attempt(&t);
        r.sql("CREATE TABLE break_after_stop (x)");
        assert_eq!(r.card(kind, &t, &ex).unwrap(), CancelOutcome::Cancelled, "{kind:?}");
        assert!(r.told().contains(&ex), "{kind:?}");
        assert!(r.t.store.executions_of(&t).is_err(), "the store still answered");
    }
}

#[test]
fn a_write_that_fails_says_that_nothing_was_stopped() {
    for (name, scene) in SCENES {
        if name == "task asked to stop" {
            continue;
        }
        let r = rig();
        let (kind, id, shown, _) = scene(&r);
        r.quiet();
        r.sql("CREATE TRIGGER no_card BEFORE INSERT ON audit_log WHEN NEW.kind = 'bot_card.approved' BEGIN SELECT RAISE(ABORT, 'no'); END");
        refused(&r, kind, &id, &shown, ErrorCode::NotStopped);
        r.sql("DROP TRIGGER no_card");
        assert_eq!(r.card(kind, &id, &shown).unwrap(), CancelOutcome::Cancelled, "{name}");
        let v = r.t.audit_verify_for_tests();
        assert_eq!((v.first_bad, v.why), (None, None), "{name}");
    }
}

#[test]
fn a_plan_with_a_step_that_did_not_stop_says_how_many() {
    let r = rig();
    let id = r.planned();
    r.sql("CREATE TRIGGER no_task BEFORE UPDATE ON tasks BEGIN SELECT RAISE(ABORT, 'no'); END");
    let e = r.card(CancelKind::Plan, &id, "going").unwrap_err();
    assert_eq!(e.code, ErrorCode::Internal, "{}", e.message);
    assert!(e.message.contains('1') && e.message.contains("Task"), "{}", e.message);
    assert!(e.message.contains("“Hủy”") || e.message.contains("“Cancel”"), "the button that reaches a step is named: {}", e.message);
    assert_eq!((r.t.plan_get(&id).unwrap().state, r.cards()), (PlanState::Cancelled, vec!["plan cancel".to_string()]));
}

#[test]
fn a_cancelled_run_with_an_agent_left_is_asked_again_with_no_row() {
    let r = rig();
    let (run, _) = r.running();
    r.sql("CREATE TRIGGER no_task BEFORE UPDATE ON tasks BEGIN SELECT RAISE(ABORT, 'no'); END");
    assert_eq!(r.t.wfrun_cancel_by(&run, "desktop").unwrap_err().code, ErrorCode::Internal);
    let today = r.t.wfrun_cancel_by(&run, "desktop").unwrap_err();
    assert_eq!(r.card(CancelKind::Run, &run, "running").unwrap_err(), today);
    r.sql("DROP TRIGGER no_task");
    assert_eq!(r.card(CancelKind::Run, &run, "running").unwrap(), CancelOutcome::Ended);
    r.quiet();
    assert_eq!(r.t.store.task_ids_open_of_run(&run).unwrap(), Vec::<String>::new());
    assert_eq!(r.card(CancelKind::Run, &run, "running").unwrap(), CancelOutcome::Ended);
    assert_eq!(r.cards(), Vec::<String>::new());
}

/// The owner's own cancel of a Task says it was cancelled even where its attempts cannot be read after the write.
#[test]
fn a_cancelled_task_is_announced_though_its_attempts_cannot_be_read() {
    let r = rig();
    let t = r.going();
    r.sql("UPDATE executions SET attempt = x'00'");
    assert!(r.t.cancel_asked(&t).is_err());
    assert!(r.log.tail(0, 5000).iter().any(|e| e["type"] == "task.cancelled"));
}

#[test]
fn a_step_attempt_stopped_by_its_card_is_not_retried() {
    let r = rig();
    r.flow(Arrangement::Sequence, &["a"], Some((1, 0)));
    let run = r.begin();
    wait_for("the step to start", || r.started() == 1);
    let task = r.t.execution(&r.held.started.lock().unwrap()[0].0.clone()).unwrap().task_id;
    assert_eq!(r.card(CancelKind::Execution, &task, &r.attempt(&task)).unwrap(), CancelOutcome::Cancelled);
    wait_for("the run to end", || r.t.wfrun_get(&run).unwrap().state != WfState::Running);
    r.quiet();
    assert_eq!((r.started(), r.t.get(&task).unwrap().executions.len()), (1, 1));
    assert_eq!(r.t.wfrun_get(&run).unwrap().state, WfState::Failed);
}

#[test]
fn a_run_with_a_retry_and_a_place_waiting_ends_both() {
    let r = rig();
    r.flow(Arrangement::Parallel, &["a", "b"], Some((1, 600)));
    r.limit(2);
    let own = r.going();
    let run = r.begin();
    wait_for("the first step to start", || r.started() == 2);
    let a = r.held.started.lock().unwrap()[1].0.clone();
    r.limit(1);
    r.end(&a, Outcome::Failed("no".into()));
    r.quiet();
    let line = r.t.place_list().unwrap().waiting;
    assert!(line.iter().any(|w| w.run.as_deref() == Some(run.as_str())), "nothing of the run waits: {line:?}");
    assert!(r.t.wfrun_get(&run).unwrap().stages[0].steps[0].retry.is_some(), "the first step does not wait to be tried again");
    assert_eq!(r.card(CancelKind::Run, &run, "running").unwrap(), CancelOutcome::Cancelled);
    r.quiet();
    assert!(r.t.place_list().unwrap().waiting.is_empty());
    r.end(&r.attempt(&own), Outcome::Succeeded);
    r.quiet();
    assert_eq!(r.started(), 2);
}

#[test]
fn a_card_stops_while_the_host_is_stopped() {
    for (name, scene) in SCENES {
        let r = rig();
        let (kind, id, shown, _) = scene(&r);
        r.sql("UPDATE host_guard SET stopped_at = '2027-01-01T00:00:00.000Z', stopped_by = 'desktop' WHERE id = 1");
        assert!(r.t.store.guard_stopped().unwrap());
        assert_eq!(r.card(kind, &id, &shown).unwrap(), CancelOutcome::Cancelled, "{name}");
    }
}

#[test]
fn a_key_removed_while_the_command_waits_stops_nothing() {
    for (name, scene) in SCENES {
        let r = rig_on(KeySource::NoStore);
        let (kind, id, shown, _) = scene(&r);
        r.quiet();
        let before = (r.state(), r.cards(), r.told());
        // the command stops at the key store, which is asked before the lock: the Desktop's key goes meanwhile
        let keys = MemKeys::new();
        keys.answer(KeyMode::Held);
        r.t.audit_source_for_tests(KeySource::Mem(keys.clone()));
        let (t, desk) = (r.t.clone(), test_desktop(&r.d));
        let press = std::thread::spawn(move || t.bot_cancel(&BotCancel { kind, id, shown }, &desk));
        wait_for("the key store to be asked", || !keys.calls().is_empty());
        let public = crate::host_proto::proof::DesktopKey::ensure(&r.d, "local").unwrap().public();
        // the last accepted Desktop cannot be removed
        let second = crate::host_proto::proof::DesktopKey::ensure(&r.d, "second").unwrap();
        let prove = crate::host_proto::DesktopProve { public_key: second.public(), signature: second.sign("n"), label: "second".into() };
        crate::host::desktops::prove(&r.d, "n", &prove).unwrap();
        crate::host::desktops::accept(&r.d, &second.public()).unwrap();
        crate::host::desktops::remove(&r.d, &public).unwrap();
        keys.answer(KeyMode::Usable);
        assert_eq!(press.join().unwrap().unwrap_err().code, ErrorCode::Forbidden, "{name}");
        assert_eq!((r.state(), r.cards(), r.told()), before, "{name}");
    }
}

#[test]
fn each_card_writes_one_row_that_the_bots_read_gives_with_no_request_id() {
    for (name, scene) in SCENES {
        let r = rig();
        let (kind, id, shown, _) = scene(&r);
        // the Task the row is about, filed under a Việc
        let task = match kind {
            CancelKind::Plan => r.t.plan_get(&id).unwrap().task_id,
            CancelKind::Run => r.t.wfrun_get(&id).unwrap().task_id,
            _ => id.clone(),
        };
        let item: ItemCreate = serde_json::from_value(json!({ "title": "A", "type": "task", "repo": r.cwd, "status": "todo" })).unwrap();
        let item = r.t.item_create(&item, &r.desk).unwrap();
        // a step is filed by its root
        let of = r.t.task(&task).unwrap();
        let root = match (of.run, of.plan) {
            (Some(run), _) => r.t.wfrun_get(&run.run).unwrap().task_id,
            (_, Some(plan)) => r.t.plan_get(&plan.plan).unwrap().task_id,
            _ => task.clone(),
        };
        r.t.item_link(&ItemLink { item: item.id.clone(), task: root }, &r.desk).unwrap();
        r.card(kind, &id, &shown).unwrap();
        r.quiet();
        let (target_kind, target) = match kind {
            CancelKind::Task => ("task", id.clone()),
            CancelKind::Execution => ("execution", shown.clone()),
            CancelKind::Place => ("place", shown.clone()),
            CancelKind::Plan => ("plan", id.clone()),
            CancelKind::Run => ("run", id.clone()),
        };
        let row = r.texts("SELECT actor || '|' || decider_id || '|' || outcome || '|' || target_kind || '|' || target_id || '|' || task_id || '|' || COALESCE(item_id, '-') FROM audit_log WHERE kind = 'bot_card.approved'");
        assert_eq!(row, [format!("desktop|{}|cancel|{target_kind}|{target}|{task}|{}", r.desk.id(), item.id)], "{name}");
        assert!(r.texts("SELECT COALESCE(from_state, '') || COALESCE(to_state, '') || target_id || COALESCE(outcome, '') FROM audit_log").iter().all(|t| !t.contains(SECRET)), "{name}");
        let read: BotRead = serde_json::from_value(json!({ "tool": "audit.list", "repos": [r.cwd], "turn": "t1" })).unwrap();
        let said = r.t.bot_read(&read, &r.desk).unwrap();
        let rows = said.answer["untrusted"]["rows"].as_array().unwrap_or_else(|| panic!("{name}: {}", said.answer));
        let card = rows.iter().find(|x| x["kind"] == "bot_card.approved").unwrap_or_else(|| panic!("{name}: {}", said.answer));
        assert_eq!((&card["outcome"], &card["targetKind"], &card["item"]), (&json!("cancel"), &json!(target_kind), &json!(item.id)), "{name}");
        assert!(!said.answer.to_string().contains("rq-"), "{name}: {}", said.answer);
    }
}

#[test]
fn a_locked_key_store_does_not_hold_back_a_stop() {
    for (name, scene) in SCENES {
        let r = rig_on(KeySource::NoStore);
        let (kind, id, shown, _) = scene(&r);
        let keys = MemKeys::new();
        keys.answer(KeyMode::Locked);
        r.t.audit_source_for_tests(KeySource::Mem(keys));
        assert_eq!(r.card(kind, &id, &shown).unwrap(), CancelOutcome::Cancelled, "{name}");
        r.quiet();
        let v = r.t.audit_verify_for_tests();
        assert_eq!((v.first_bad, v.why), (None, None), "{name}");
        assert_eq!(r.texts("SELECT CAST(keyed AS TEXT) FROM audit_log WHERE kind = 'bot_card.approved'"), ["0"], "{name}");
    }
}
