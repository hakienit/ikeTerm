//! Tests of agent definitions on runs (V2-2, IKE-338), written from docs/v2-agent-definitions-spec.md (section 13, 14.11). The runs are the fake
//! adapter's: a definition's `runtime` is `fake`, so the ceiling check, the pin and the audit row are the real ones. Each test has a data folder
//! and a key store of its own (`MemKeys`); none touches a keychain or the user's folders.
//!
//! This file is a child of `agent_defs.rs` and reads and breaks a record by SQL, so it is named on purpose in the scans of
//! `agent_defs_tests.rs` (the files that may name the table).
use super::super::items::test_desktop;
use super::*;
use crate::host_proto::RunState as WfState;
use crate::host::audit::{KeyMode, KeySource, MemKeys};
use crate::host::store::Decider;
use crate::host::{NoObserver, RING_BYTES};
use std::path::PathBuf;
use crate::host::runtime::{AdapterCaps, Outcome, Registry, RunEvent, RunHandle, RunRequest, RunSink, RuntimeAdapter, RuntimeError};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

struct Rig {
    t: Arc<Tasks>,
    log: Arc<EventLog>,
    d: PathBuf,
    desk: ItemDecider,
}

impl Drop for Rig {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.d);
    }
}

fn rig(name: &str) -> Rig {
    build_rig(name, None)
}

fn build_rig(name: &str, registry: Option<Registry>) -> Rig {
    let d = std::env::temp_dir().join(format!("iketerm-agent-runs-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let keys = MemKeys::new();
    let desk = test_desktop(&d);
    let log = EventLog::open(&d.join("events"), 1).unwrap();
    let host = Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES));
    let store = Store::open(&d).unwrap();
    let t = match registry {
        Some(reg) => Tasks::with_registry(store, log.clone(), host, reg),
        None => Tasks::new(store, log.clone(), host),
    };
    t.audit_source_for_tests(KeySource::Mem(keys.clone()));
    // the machine may not fence a run (Windows CI): a start by a rule or an extension is not the test of the fence, but for AC43
    crate::host::runtime::claude::sandbox::allow_unfenced_for_tests(&d);
    for (id, text) in [("dev", "You are DEV."), ("qa", "You are QA.")] {
        t.role_save(&Role { id: id.into(), name: id.into(), instruction: text.into(), ..Default::default() }).unwrap();
    }
    Rig { t, log, d, desk }
}

/// An adapter that keeps every request it gets and finishes at once, but for a prompt with `HOLD-ME`: that one finishes when `hold` is released.
struct Rec {
    seen: Arc<Mutex<Vec<RunRequest>>>,
    hold: Arc<(Mutex<bool>, Condvar)>,
}

struct Done;
impl RunHandle for Done {
    fn cancel(&self) {}
}

impl RuntimeAdapter for Rec {
    fn kind(&self) -> &'static str {
        "fake"
    }
    fn caps(&self) -> AdapterCaps {
        AdapterCaps { modes: vec![RunMode::Headless], resume: false, structured_usage: false, permission_rules: true, transcript: false }
    }
    fn start(&self, req: RunRequest, sink: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
        let held = req.prompt.contains("HOLD-ME");
        self.seen.lock().unwrap().push(req);
        sink.event(RunEvent::Started { runtime_session: None, version: None });
        let finish = |sink: Arc<dyn RunSink>| sink.event(RunEvent::Finished { outcome: Outcome::Succeeded, result: Some(answer_text()), exit_code: None });
        if held {
            let hold = self.hold.clone();
            std::thread::spawn(move || {
                let (m, c) = &*hold;
                let mut open = m.lock().unwrap();
                while !*open {
                    open = c.wait(open).unwrap();
                }
                drop(open);
                finish(sink);
            });
        } else {
            finish(sink);
        }
        Ok(Arc::new(Done))
    }
}

type Seen = Arc<Mutex<Vec<RunRequest>>>;
type Hold = Arc<(Mutex<bool>, Condvar)>;

/// A rig whose `fake` runtime is `Rec`: the requests the adapter was given, and the latch that lets a held step finish.
fn rig_rec(name: &str) -> (Rig, Seen, Hold) {
    let (seen, hold): (Seen, Hold) = (Arc::default(), Arc::new((Mutex::new(false), Condvar::new())));
    let mut reg = Registry::new();
    reg.register(Arc::new(Rec { seen: seen.clone(), hold: hold.clone() }));
    (build_rig(name, Some(reg)), seen, hold)
}

fn release(h: &Hold) {
    *h.0.lock().unwrap() = true;
    h.1.notify_all();
}

fn answer_text() -> String {
    json!({ "summary": "ok", "findings": [], "trace": {} }).to_string()
}

/// The request the adapter got for the step of the Role whose instruction says `who` (`DEV` or `QA`).
fn asked(seen: &Seen, who: &str) -> Vec<RunRequest> {
    seen.lock().unwrap().iter().filter(|q| q.prompt.contains(&format!("You are {who}."))).cloned().collect()
}

/// A definition of a Role whose ceiling `f` shapes, made available.
fn live_with(r: &Rig, role: &str, f: impl FnOnce(&mut AgentLimits)) -> AgentDef {
    let mut l = limits();
    f(&mut l);
    r.t.agent_def_save(&AgentDefSave { role: role.into(), version: 0, limits: l, notes: AgentNotes::default() }, &r.desk).unwrap();
    move_to(r, role, AgentState::Available).unwrap()
}

/// What an old record could hold and no save can make now (a ceiling that was valid when it was written): the limits of a record, rewritten in SQL.
fn force(r: &Rig, role: &str, f: impl FnOnce(&mut AgentLimits)) {
    let c = r.t.store.conn_for_tests();
    let text: String = c.query_row("SELECT enforced FROM agent_defs WHERE role_id = ?1", [role], |x| x.get(0)).unwrap();
    let mut l: AgentLimits = serde_json::from_str(&text).unwrap();
    f(&mut l);
    c.execute("UPDATE agent_defs SET enforced = ?2 WHERE role_id = ?1", rusqlite::params![role, serde_json::to_string(&l).unwrap()]).unwrap();
}

/// The same host over the same folder with a key store that is locked: the key of this process is not made yet.
fn locked(r: &Rig) -> Rig {
    let keys = MemKeys::new();
    keys.answer(KeyMode::Locked);
    let log = EventLog::open(&r.d.join("events"), 2).unwrap();
    let t = Tasks::new(Store::open(&r.d).unwrap(), log, Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
    t.audit_source_for_tests(KeySource::Mem(keys.clone()));
    Rig { t, log: r.log.clone(), d: r.d.clone(), desk: ItemDecider::raw("desktop", r.desk.id()) }
}

/// The ceiling of a Role: the fake runtime, headless, a tool in the allow list and a time limit.
fn limits() -> AgentLimits {
    AgentLimits {
        runtime: "fake".into(),
        ceiling: AgentCeiling { modes: vec![RunMode::Headless], model: None, permission_modes: vec!["default".into(), "plan".into()], allow: vec!["Read".into()], deny: vec![] },
        budget: AgentBudget { max_seconds: Some(600), ..Default::default() },
    }
}

fn save_def(r: &Rig, role: &str) -> AgentDef {
    r.t.agent_def_save(&AgentDefSave { role: role.into(), version: 0, limits: limits(), notes: AgentNotes::default() }, &r.desk).unwrap()
}

fn move_to(r: &Rig, role: &str, to: AgentState) -> Result<AgentDef, ErrorBody> {
    let d = current(r, role);
    r.t.agent_def_move(&AgentDefMove { role: role.into(), version: d.version, to }, &r.desk)
}

fn current(r: &Rig, role: &str) -> AgentDef {
    r.t.agent_def_list(&r.desk).unwrap().agents.into_iter().find(|a| a.role == role).unwrap_or_else(|| panic!("no record of {role}"))
}

/// A record that is available.
fn live(r: &Rig, role: &str) -> AgentDef {
    save_def(r, role);
    move_to(r, role, AgentState::Available).unwrap()
}

const HANG: &str = r#"[{"event":"started"},{"event":"hang"}]"#;

fn done() -> String {
    json!([{ "event": "started" }, { "event": "finished", "outcome": "succeeded", "result": json!({ "summary": "ok", "findings": [], "trace": {} }).to_string() }]).to_string()
}

/// A workflow of auto stages, each a sequence of `(role, script)` steps.
fn flow(r: &Rig, id: &str, stages: &[&[(&str, &str)]]) {
    let stages = stages
        .iter()
        .enumerate()
        .map(|(i, steps)| Stage {
            condition: None,
            checks: Default::default(),
            id: format!("s{i}"),
            name: format!("S{i}"),
            arrangement: Arrangement::Sequence,
            mode: StageMode::Auto,
            steps: steps.iter().enumerate().map(|(j, (role, task))| WorkflowStep { retry: None, id: format!("p{i}{j}"), role: (*role).into(), task: (*task).into() }).collect(),
            fix_loop: None,
            gate: String::new(),
            push: false,
        })
        .collect();
    r.t.workflow_save(&Workflow { id: id.into(), name: format!("Flow {id}"), description: String::new(), stages, builtin: None }).unwrap();
}

fn start_args(r: &Rig, workflow: &str) -> WfRunStart {
    WfRunStart { workflow: workflow.into(), task: "Ship".into(), ticket: "IKE-9".into(), cwd: r.d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() }
}

fn begin(r: &Rig, workflow: &str) -> Result<WorkflowRun, StartError> {
    r.t.wfrun_start_by(&start_args(r, workflow), &Decider::by("desktop".to_string()))
}

fn waiting(what: &str, mut f: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(60);
    while !f() {
        assert!(Instant::now() < end, "gave up waiting for {what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn finished(r: &Rig, run: &str) {
    waiting("the run to end", || r.t.wfrun_get(run).unwrap().state != WfState::Running);
}

fn count(r: &Rig, table: &str) -> i64 {
    r.t.store.conn_for_tests().query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |x| x.get(0)).unwrap()
}

/// What a refused start must leave alone: the Tasks, the Executions, the runs and the audit rows.
fn made(r: &Rig) -> (i64, i64, i64, usize) {
    (count(r, "tasks"), count(r, "executions"), count(r, "wf_runs"), r.t.store.audit_rows().unwrap().len())
}

fn kinds(r: &Rig, kind: &str) -> usize {
    r.t.store.audit_rows().unwrap().into_iter().filter(|x| x.kind == kind).count()
}

fn events(r: &Rig, kind: &str) -> Vec<Value> {
    r.log.tail(0, 5000).into_iter().filter(|e| e["type"] == kind).collect()
}

fn step_task(r: &Rig, run: &str, step: &str) -> Task {
    waiting("the step's Task", || r.t.wfrun_get(run).unwrap().stages.iter().flat_map(|s| &s.steps).any(|p| p.id == step && p.task.is_some()));
    let id = r.t.wfrun_get(run).unwrap().stages.into_iter().flat_map(|s| s.steps).find(|p| p.id == step).unwrap().task.unwrap();
    r.t.task(&id).unwrap()
}

/// The first Execution of a Task: its Task is made before it (a slower machine sees the Task first), so it is waited for.
fn execution_of(r: &Rig, task: &str) -> Execution {
    waiting("the Task's Execution", || !r.t.get(task).unwrap().executions.is_empty());
    r.t.get(task).unwrap().executions.remove(0)
}

/// A workflow of one auto stage of `steps` with `fixer` as its fix loop.
fn flow_fix(r: &Rig, id: &str, steps: &[(&str, &str)], fixer: &str) {
    let stage = Stage {
        condition: None,
        checks: Default::default(),
        id: "s0".into(),
        name: "S0".into(),
        arrangement: Arrangement::Sequence,
        mode: StageMode::Auto,
        steps: steps.iter().enumerate().map(|(j, (role, task))| WorkflowStep { retry: None, id: format!("p0{j}"), role: (*role).into(), task: (*task).into() }).collect(),
        fix_loop: Some(FixLoop { fixer: fixer.into(), max: 1 }),
        gate: String::new(),
        push: false,
    };
    r.t.workflow_save(&Workflow { id: id.into(), name: format!("Flow {id}"), description: String::new(), stages: vec![stage], builtin: None }).unwrap();
}

/// What `f` does inside the window of a start: after the read of the definitions and the root Task, before the run's transaction (AC55, AC56).
fn in_window(r: &Rig, f: impl FnOnce(&Tasks, &ItemDecider) + Send + 'static) {
    let (t, desk) = (r.t.clone(), ItemDecider::raw("desktop", r.desk.id()));
    *r.t.column_rules.after_root.lock().unwrap() = Some(Box::new(move || f(&t, &desk)));
}

/// The run's context as a start builds it, without making a run: the read, then the check (`run_ctx`).
fn ctx_of(r: &Rig, a: &WfRunStart) -> Result<engine::RunCtx, CtxError> {
    let w = r.t.workflow_get(&a.workflow).unwrap();
    let read = r.t.start_read(&crate::host::tasks::workflows::Held::chain(&w)).unwrap();
    let used = crate::host::workflow::roles_used(&w);
    let now: BTreeMap<String, Option<AgentNow>> = used.iter().map(|x| (x.clone(), read.now.get(x).cloned())).collect();
    r.t.run_ctx(a, w, read.roles, "", "", &now, &used, At::Start)
}

fn refused_event(r: &Rig) -> Value {
    events(r, "agent_def.refused").pop().expect("the refusal wrote its event")
}

fn rows_of(r: &Rig, kind: &str) -> Vec<crate::host::audit::Row> {
    r.t.store.audit_rows().unwrap().into_iter().filter(|x| x.kind == kind).collect()
}

// ============================ AC41, AC43: a start of a Role that is not available ============================

#[test]
fn ac41_only_an_available_definition_starts_for_each_stored_state_and_for_a_tombstone_id_that_an_import_brought_back() {
    let r = rig("ac41-state");
    // a Role with no instruction: a real draft (the record exists and its fields are not filled)
    r.t.role_save(&Role { id: "raw".into(), name: "raw".into(), instruction: String::new(), ..Default::default() }).unwrap();
    for id in ["cfg", "pz", "tm", "tomb", "ok"] {
        r.t.role_save(&Role { id: id.into(), name: id.into(), instruction: "You work.".into(), ..Default::default() }).unwrap();
    }
    assert_eq!(save_def(&r, "raw").state, AgentState::Draft, "the record is a draft");
    assert_eq!(save_def(&r, "cfg").state, AgentState::Configured, "the record is configured, not yet available");
    live(&r, "pz");
    move_to(&r, "pz", AgentState::Paused).unwrap();
    live(&r, "tm");
    move_to(&r, "tm", AgentState::Terminated).unwrap();
    live(&r, "ok");
    // a terminated record whose Role was deleted, its id brought back by an import of a workflow and its Role
    live(&r, "tomb");
    move_to(&r, "tomb", AgentState::Terminated).unwrap();
    r.t.role_delete("tomb").unwrap();
    let back = Role { id: "tomb".into(), name: "tomb".into(), instruction: "You come back.".into(), ..Default::default() };
    let stage = Stage { condition: None, checks: Default::default(), id: "s0".into(), name: "S0".into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, steps: vec![WorkflowStep { retry: None, id: "p00".into(), role: "tomb".into(), task: done() }], fix_loop: None, gate: String::new(), push: false };
    let imported = r.t.workflow_import(&WorkflowBundle { version: SCHEMA_VERSION, workflow: Workflow { id: "wf-tomb".into(), name: "Tomb".into(), description: String::new(), stages: vec![stage], builtin: None }, roles: vec![back] }).unwrap();
    for (role, reason) in [("raw", Reason::NotAvailable), ("cfg", Reason::NotAvailable), ("pz", Reason::Paused), ("tm", Reason::Terminated)] {
        flow(&r, &format!("wf-{role}"), &[&[(role, &done())]]);
        let before = made(&r);
        let e = begin(&r, &format!("wf-{role}")).unwrap_err();
        assert_eq!(e.def, Some(reason), "{role}");
        assert_eq!((made(&r), count(&r, "gates")), (before, 0), "{role}: no Task, Execution, run, gate or audit row");
        assert_eq!(refused_event(&r)["data"]["role"], role);
    }
    let before = made(&r);
    assert_eq!(begin(&r, &imported.id).unwrap_err().def, Some(Reason::Terminated), "a Role that came back under a tombstone id");
    assert_eq!(made(&r), before);
    assert_eq!(kinds(&r, "agent_def.run"), 0, "no start wrote a row of a definition");
    flow(&r, "wf-ok", &[&[("ok", &done())]]);
    let run = begin(&r, "wf-ok").unwrap();
    finished(&r, &run.id);
    assert_eq!(r.t.wfrun_get(&run.id).unwrap().state, WfState::Done, "the available one starts");
}

#[test]
fn ac41_a_request_outside_the_ceiling_is_refused_and_one_inside_starts() {
    let r = rig("ac41-ceiling");
    flow(&r, "wf", &[&[("dev", &done())]]);
    live(&r, "dev");
    let mut a = start_args(&r, "wf");
    a.permissions = Some(PermissionsArg { mode: None, allow: vec!["Edit".into()], deny: vec![] });
    let before = made(&r);
    let e = r.t.wfrun_start_by(&a, &Decider::by("desktop".to_string())).unwrap_err();
    assert_eq!(e.def, Some(Reason::Ceiling));
    assert_eq!(made(&r), before);
    a.permissions = Some(PermissionsArg { mode: None, allow: vec!["Read".into()], deny: vec![] });
    let run = r.t.wfrun_start_by(&a, &Decider::by("desktop".to_string())).unwrap();
    finished(&r, &run.id);
    assert_eq!(r.t.wfrun_get(&run.id).unwrap().state, WfState::Done);
}

#[test]
fn ac43_the_kill_switch_speaks_first_then_the_fence_then_the_definition_and_a_refusal_before_the_root_writes_nothing() {
    let r = rig("ac43");
    flow(&r, "wf", &[&[("dev", &done())]]);
    save_def(&r, "dev");
    let by_rule = |r: &Rig| r.t.wfrun_start_by(&start_args(r, "wf"), &Decider::by("rule:hm-1".to_string())).unwrap_err();
    let before = made(&r);
    // 1. the kill switch
    r.t.store.set_stopped_for_tests(true);
    let e = by_rule(&r);
    assert_eq!((e.def, e.code), (None, ErrorCode::Forbidden), "the switch's refusal");
    assert!(crate::host::tasks::switch::is_stop_text(&e.message), "{e:?}");
    r.t.store.set_stopped_for_tests(false);
    // 2. the fence: a machine that cannot fence, and the owner has not allowed unfenced runs
    crate::host::runtime::claude::sandbox::reading_for_tests(&r.d, Some(Some("windows")), true);
    r.t.sandbox_set(&SandboxSet { off: false, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None }, CLIENT_DESKTOP).unwrap();
    let e = by_rule(&r);
    assert_eq!((e.def, e.code), (None, ErrorCode::Forbidden), "the fence's refusal: {e:?}");
    assert!(!crate::host::tasks::switch::is_stop_text(&e.message));
    assert!(events(&r, "agent_def.refused").is_empty(), "no definition was looked at yet");
    crate::host::runtime::claude::sandbox::reading_for_tests(&r.d, None, false);
    // 3. only then the definition (the start by hand is not fenced and meets it at once)
    assert_eq!(begin(&r, "wf").unwrap_err().def, Some(Reason::NotAvailable));
    assert_eq!(made(&r), before, "tasks, executions, runs and audit rows: none made, none cancelled");
    assert_eq!(count(&r, "gates"), 0);
}

// ============================ AC38, AC39, AC44: the pin of a run that starts ============================

#[test]
fn ac38_a_run_over_a_role_with_a_definition_records_the_pair_and_one_audit_row_and_a_role_without_one_records_nothing() {
    let r = rig("ac38");
    flow(&r, "wf", &[&[("dev", &done()), ("qa", &done())]]);
    let d = live(&r, "dev");
    let run = begin(&r, "wf").unwrap();
    finished(&r, &run.id);
    let got = r.t.wfrun_get(&run.id).unwrap();
    assert_eq!(got.state, WfState::Done, "{got:?}");
    let with = execution_of(&r, &step_task(&r, &run.id, "p00").id);
    assert_eq!((with.agent_id.as_deref(), with.agent_version), (Some("dev"), Some(d.version)), "the pair is the definition the run began under");
    let without = execution_of(&r, &step_task(&r, &run.id, "p01").id);
    assert_eq!((without.agent_id, without.agent_version), (None, None), "no record, no pair");
    assert_eq!(kinds(&r, "agent_def.run"), 1, "one row for the definition only");
    let snapshot: String = r.t.store.conn_for_tests().query_row("SELECT snapshot FROM wf_runs WHERE id = ?1", [&run.id], |x| x.get(0)).unwrap();
    assert!(snapshot.contains("\"agents\""), "the snapshot keeps what the run began under");
}

#[test]
fn ac39_a_run_with_no_definition_has_no_agents_key_in_its_snapshot_and_no_pair_and_no_audit_row() {
    let r = rig("ac39");
    flow(&r, "wf", &[&[("dev", &done()), ("qa", &done())]]);
    let run = begin(&r, "wf").unwrap();
    finished(&r, &run.id);
    let snapshot: String = r.t.store.conn_for_tests().query_row("SELECT snapshot FROM wf_runs WHERE id = ?1", [&run.id], |x| x.get(0)).unwrap();
    assert!(!snapshot.contains("agents"), "byte-equal to a run of before");
    let e = execution_of(&r, &step_task(&r, &run.id, "p00").id);
    assert_eq!((e.agent_id, e.agent_version), (None, None));
    assert_eq!(kinds(&r, "agent_def.run"), 0);
}

#[test]
fn ac38_a_role_save_does_not_change_the_pair_a_started_step_recorded() {
    let r = rig("ac44");
    flow(&r, "wf", &[&[("dev", HANG)]]);
    let d = live(&r, "dev");
    let run = begin(&r, "wf").unwrap();
    let e = execution_of(&r, &step_task(&r, &run.id, "p00").id);
    assert_eq!(e.agent_version, Some(d.version));
    r.t.role_save(&Role { id: "dev".into(), name: "dev".into(), instruction: "You work, differently.".into(), ..Default::default() }).unwrap();
    let after = execution_of(&r, &step_task(&r, &run.id, "p00").id);
    assert_eq!(after.agent_version, Some(d.version), "the record of the Execution does not move");
    r.t.wfrun_cancel(&run.id).unwrap();
}

// ============================ AC45, AC61: a record that cannot be read ============================

#[test]
fn ac45_a_record_that_does_not_parse_refuses_the_start_and_a_seal_makes_it_a_terminated_one() {
    let r = rig("ac45");
    flow(&r, "wf", &[&[("dev", &done())]]);
    let d = live(&r, "dev");
    r.t.store.conn_for_tests().execute("UPDATE agent_defs SET enforced = 'not json' WHERE role_id = 'dev'", []).unwrap();
    let before = made(&r);
    assert_eq!(begin(&r, "wf").unwrap_err().def, Some(Reason::Unreadable), "never read as no definition");
    assert_eq!(made(&r), before);
    assert_eq!(r.t.agent_def_list(&r.desk).unwrap().unreadable.len(), 1);
    // a move to anything but terminated is not a way out
    let e = r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: d.version, to: AgentState::Paused }, &r.desk).unwrap_err();
    assert_eq!(e.code, ErrorCode::Internal);
    // the seal: the record is a terminated one, and a start says so
    let sealed = r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: d.version, to: AgentState::Terminated }, &r.desk).unwrap();
    assert_eq!(sealed.state, AgentState::Terminated);
    assert!(r.t.agent_def_list(&r.desk).unwrap().unreadable.is_empty());
    assert_eq!(begin(&r, "wf").unwrap_err().def, Some(Reason::Terminated));
    assert_eq!(kinds(&r, "agent_def.terminated"), 1, "the seal wrote its row once");
}

#[test]
fn ac61_a_broken_draft_is_sealed_back_to_an_empty_draft_and_not_to_a_tombstone() {
    let r = rig("ac61");
    let d = save_def(&r, "qa");
    r.t.store.conn_for_tests().execute("UPDATE agent_defs SET enforced = 'not json' WHERE role_id = 'qa'", []).unwrap();
    assert_eq!(r.t.agent_def_list(&r.desk).unwrap().unreadable, vec![AgentUnreadable { role: "qa".into(), version: d.version }]);
    let sealed = r.t.agent_def_move(&AgentDefMove { role: "qa".into(), version: d.version, to: AgentState::Terminated }, &r.desk).unwrap();
    assert_eq!(sealed.state, AgentState::Draft, "a draft was never in force: it goes back to a draft");
    assert!(r.t.agent_def_list(&r.desk).unwrap().unreadable.is_empty());
    assert_eq!(kinds(&r, "agent_def.saved"), 2);
}

// ============================ AC59, AC60: terminating a Role a going run still needs ============================

#[test]
fn ac60_terminating_is_refused_while_a_going_run_has_a_pending_step_or_a_fixer_of_the_role_and_is_allowed_when_it_ended() {
    let r = rig("ac60");
    live(&r, "dev");
    flow(&r, "wf-step", &[&[("qa", HANG)], &[("dev", &done())]]);
    let run = begin(&r, "wf-step").unwrap();
    step_task(&r, &run.id, "p00");
    let e = move_to(&r, "dev", AgentState::Terminated).unwrap_err();
    assert_eq!((e.code, e.message.as_str()), (ErrorCode::InvalidArgs, "hãy dừng lần chạy trước"), "a pending step of a going run counts");
    assert_eq!(move_to(&r, "dev", AgentState::Paused).unwrap().state, AgentState::Paused, "a pause is still allowed");
    r.t.wfrun_cancel(&run.id).unwrap();
    finished(&r, &run.id);
    assert_eq!(move_to(&r, "dev", AgentState::Terminated).unwrap().state, AgentState::Terminated, "the run ended");

    // a fixer that no step names
    r.t.role_save(&Role { id: "ops".into(), name: "ops".into(), instruction: "You fix.".into(), ..Default::default() }).unwrap();
    live(&r, "ops");
    let stage = Stage { condition: None, checks: Default::default(), id: "s0".into(), name: "S0".into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, steps: vec![WorkflowStep { retry: None, id: "a".into(), role: "qa".into(), task: HANG.into() }], fix_loop: Some(FixLoop { fixer: "ops".into(), max: 1 }), gate: String::new(), push: false };
    r.t.workflow_save(&Workflow { id: "wf-fix".into(), name: "Fix".into(), description: String::new(), stages: vec![stage], builtin: None }).unwrap();
    let run = begin(&r, "wf-fix").unwrap();
    step_task(&r, &run.id, "a");
    let e = move_to(&r, "ops", AgentState::Terminated).unwrap_err();
    assert_eq!((e.code, e.message.as_str()), (ErrorCode::InvalidArgs, "hãy dừng lần chạy trước"), "the fixer of a going run counts");
    r.t.wfrun_cancel(&run.id).unwrap();
}

// ============================ AC66: the audit key ============================

#[test]
fn ac66_a_start_whose_audit_row_cannot_be_written_makes_no_run_and_no_task() {
    let r = rig("ac66");
    flow(&r, "wf", &[&[("dev", &done())]]);
    live(&r, "dev");
    let r = locked(&r);
    let before = made(&r);
    let e = begin(&r, "wf").unwrap_err();
    assert_eq!(e.def, None, "a locked key store is not a definition refusal");
    assert_eq!(made(&r), before, "nothing at all");
}

// ============================ AC76: the map fails closed ============================

#[test]
fn ac76_a_task_with_a_run_link_and_no_pin_is_refused_by_start_run() {
    let r = rig("ac76");
    flow(&r, "wf", &[&[("qa", HANG)]]);
    let run = begin(&r, "wf").unwrap();
    // the step's own Execution is made after its Task: waited for, so the count below is of this test's start and no other
    execution_of(&r, &step_task(&r, &run.id, "p00").id);
    // a Task of that run that no step of the engine made: it carries the link and so needs the pin the engine would have made
    let link = RunLink { run: run.id.clone(), stage: "s0".into(), step: "p00".into(), round: 9 };
    let new = NewTask { title: "linked".into(), prompt: "p".into(), cwd: r.d.to_string_lossy().into(), repo: None, legacy: None, grant: None };
    let t = r.t.store.task_create_for(&new, None, Some(&link), &Decider::desktop()).unwrap();
    let before = count(&r, "executions");
    let e = r.t.start_run(&ExecutionStart { task: t.id.clone(), ..Default::default() }, "fake", super::super::Purpose::Step, None).unwrap_err();
    assert_eq!(e.code, ErrorCode::Internal, "{e:?}");
    assert_eq!(count(&r, "executions"), before, "nothing was started");
    r.t.wfrun_cancel(&run.id).unwrap();
}

// ============================ AC73, AC65: the word is told to the owner only ============================

const CANARY: &str = "CANARY-WORD-7f3a";

/// Every table of the store as text, by SQL, but `hide`: a table (`wf_runs`) or one column of a table (`agent_defs.enforced`, where the owner's own
/// ceiling is kept).
fn dump_all(r: &Rig, hide: &[&str]) -> String {
    use rusqlite::types::ValueRef;
    let c = r.t.store.conn_for_tests();
    let names: Vec<String> = c.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").unwrap().query_map([], |x| x.get(0)).unwrap().map(|x| x.unwrap()).collect();
    let mut out = String::new();
    for t in names.iter().filter(|t| !hide.contains(&t.as_str())) {
        let cols: Vec<String> = c.prepare(&format!("SELECT name FROM pragma_table_info('{t}')")).unwrap().query_map([], |x| x.get(0)).unwrap().map(|x| x.unwrap()).filter(|col: &String| !hide.contains(&format!("{t}.{col}").as_str())).collect();
        if cols.is_empty() {
            continue;
        }
        let mut st = c.prepare(&format!("SELECT {} FROM {t}", cols.join(", "))).unwrap();
        let n = cols.len();
        let rows = st
            .query_map([], |row| {
                let mut line = String::new();
                for i in 0..n {
                    match row.get_ref(i)? {
                        ValueRef::Null => {}
                        ValueRef::Integer(x) => line.push_str(&x.to_string()),
                        ValueRef::Real(x) => line.push_str(&x.to_string()),
                        ValueRef::Text(b) | ValueRef::Blob(b) => line.push_str(&String::from_utf8_lossy(b)),
                    }
                    line.push('|');
                }
                Ok(line)
            })
            .unwrap();
        for line in rows.flatten() {
            out.push_str(&line);
            out.push('\n');
        }
    }
    out
}

/// Every text the host keeps or sends outside the three Desktop answers: the events, every table of the store (but the owner's own records),
/// the runs and every file of the host folder.
fn everywhere(r: &Rig) -> String {
    let mut files = String::new();
    let mut stack = vec![r.d.clone()];
    while let Some(dir) = stack.pop() {
        for f in std::fs::read_dir(&dir).unwrap().flatten() {
            let p = f.path();
            if p.is_dir() {
                stack.push(p);
            } else if !f.file_name().to_string_lossy().starts_with("host.db") {
                files.push_str(&String::from_utf8_lossy(&std::fs::read(&p).unwrap_or_default()));
            }
        }
    }
    format!("{:?}{:?}{}{files}", r.log.tail(0, 5000), r.t.wfrun_list(&WfRunList::default()).unwrap(), dump_all(r, &["agent_defs.enforced"]))
}

#[test]
fn ac73_the_word_of_a_refusal_is_in_no_event_no_audit_row_no_file_and_no_error_of_a_start_and_the_save_tells_it_to_the_owner() {
    let r = rig("ac73");
    flow(&r, "wf", &[&[("dev", &done())]]);
    // a canary in a tool word of the ceiling (allowed and never allowed), in its model, and in the request
    let (allowed, denied, model, asked_model) = ("CanaryAllowed7f3a", "CanaryDenied7f3a", "CanaryModel7f3a", "CanaryAsked7f3a");
    live_with(&r, "dev", |l| (l.ceiling.allow, l.ceiling.deny, l.ceiling.model) = (vec!["Read".into(), allowed.into()], vec![denied.into()], Some(model.into())));
    let outside = |f: fn(&mut WfRunStart, &str)| {
        let mut a = start_args(&r, "wf");
        f(&mut a, asked_model);
        r.t.wfrun_start_by(&a, &Decider::by("desktop".to_string())).unwrap_err()
    };
    for e in [
        outside(|a, w| a.permissions = Some(PermissionsArg { mode: None, allow: vec![w.into()], deny: vec![] })),
        outside(|a, w| a.model = Some(w.into())),
        outside(|a, _| a.permissions = Some(PermissionsArg { mode: None, allow: vec!["CanaryDenied7f3a".into()], deny: vec![] })),
    ] {
        assert_eq!(e.def, Some(Reason::Ceiling));
        assert!(![allowed, denied, model, asked_model].iter().any(|w| e.message.contains(w) || format!("{e:?}").contains(w)), "{e:?}");
    }
    // the save tells the owner the word that Claude Code cannot run, and no one else
    let mut l = limits();
    l.runtime = "claude".into();
    l.ceiling.model = Some("bad model CanarySave7f3a!".into());
    let told = r.t.agent_def_save(&AgentDefSave { role: "qa".into(), version: 0, limits: l, notes: AgentNotes::default() }, &r.desk).unwrap_err();
    assert!(told.message.contains("CanarySave7f3a"), "the owner's own answer names the word: {told:?}");
    let seen = everywhere(&r);
    for w in [allowed, denied, model, asked_model, "CanarySave7f3a", CANARY] {
        assert!(!seen.contains(w), "{w} is in an event, a row, a run or a file");
    }
    assert!(!format!("{:?}", crate::host::ceiling::Word::new(CANARY)).contains(CANARY), "a Word cannot be printed");
}

#[test]
fn ac73_a_model_the_ceiling_sets_and_the_grant_refuses_is_not_told_in_the_refusal_or_anywhere() {
    const SET: &str = "CanarySetModel7f3a";
    let r = rig("ac73-grant");
    flow(&r, "wf", &[&[("dev", &done())]]);
    live_with(&r, "dev", |l| l.ceiling.model = Some(SET.into()));
    let mut a = start_args(&r, "wf");
    a.grant = Some(Grant { runtimes: vec!["fake".into()], model: Some("model-two".into()), ..Default::default() });
    let e = r.t.wfrun_start_by(&a, &Decider::by("desktop".to_string())).unwrap_err();
    assert!(e.message.contains("grant"), "it is the Grant's refusal: {e:?}");
    assert!(!format!("{e:?}").contains(SET), "the model the ceiling set is not in the text: {e:?}");
    assert!(!everywhere(&r).contains(SET), "nor in an event, a row, a run or a file");
}

#[test]
fn ac73_the_owner_text_has_exactly_three_callers() {
    fn walk(dir: &std::path::Path, out: &mut Vec<String>) {
        for f in std::fs::read_dir(dir).unwrap().flatten() {
            let p = f.path();
            if p.is_dir() {
                walk(&p, out);
            } else if p.extension().is_some_and(|x| x == "rs") && !p.file_name().unwrap().to_string_lossy().contains("tests") {
                let text = std::fs::read_to_string(&p).unwrap();
                for _ in 0..text.matches(".owner_text(").count() {
                    out.push(p.file_name().unwrap().to_string_lossy().into_owned());
                }
            }
        }
    }
    let mut got = vec![];
    walk(&PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src/host"), &mut got);
    got.sort();
    assert_eq!(got, ["agent_defs.rs", "column_rules.rs", "monitors.rs"], "the save and the two approvals are the only places that tell a word");
}

// ============================ AC42: the queue and the other paths ============================

#[test]
fn ac42_a_queued_run_waits_again_after_a_paused_agent_with_the_fixed_text_and_runs_once_it_is_available() {
    let r = rig("ac42-api");
    flow(&r, "wf", &[&[("dev", &done())]]);
    live(&r, "dev");
    move_to(&r, "dev", AgentState::Paused).unwrap();
    let body = json!({ "workflow": "wf", "task": "Ship", "ticket": "IKE-9", "cwd": r.d.to_string_lossy() });
    let token = r.t.store.api_token_add("bot", "hash-of-bot", &["run".to_string()]).unwrap();
    r.t.store.phone_proposal_add(&crate::host::store::Owner { id: &token.id, name: "bot" }, "run", &body, None, 10).unwrap().expect("queued");
    let id = r.t.store.api_requests(Some("pending")).unwrap()[0].id.clone();
    let approve = ApiRequestApprove { id: id.clone(), run: Some(start_args(&r, "wf")) };
    let before = made(&r);
    let e = r.t.api_request_approve(&approve, CLIENT_DESKTOP).unwrap_err();
    let row = r.t.store.api_request(&id).unwrap().unwrap();
    assert_eq!(row.state, "pending", "it waits again: not failed");
    assert_eq!(row.reason.as_deref(), Some(e.message.as_str()), "the fixed text is its note");
    assert_eq!(made(&r), before, "nothing was made");
    move_to(&r, "dev", AgentState::Available).unwrap();
    r.t.api_request_approve(&approve, CLIENT_DESKTOP).unwrap();
    assert_eq!(r.t.store.api_request(&id).unwrap().unwrap().state, "approved");
    assert_eq!(count(&r, "wf_runs"), 1, "and it runs once the agent is available");
}

fn linked(r: &Rig) -> i64 {
    r.t.store.conn_for_tests().query_row("SELECT COUNT(*) FROM tasks WHERE work_item_id IS NOT NULL", [], |x| x.get(0)).unwrap()
}

/// AC42: the start by hand over a Việc and an extension's reaction meet a paused agent as every start does: refused with the typed reason, no Task,
/// no run and no link are made, and the Việc is not moved.
#[test]
fn ac42_a_start_over_a_viec_and_an_extension_reactions_start_are_refused_while_the_agent_is_paused_and_run_once_it_is_available() {
    let r = rig("ac42-paths");
    flow(&r, "wf", &[&[("dev", &done())]]);
    live(&r, "dev");
    move_to(&r, "dev", AgentState::Paused).unwrap();
    // a Việc of a repo (a folder with `.git`)
    let folder = r.d.join("repo");
    std::fs::create_dir_all(folder.join(".git")).unwrap();
    std::fs::write(folder.join(".git").join("config"), "").unwrap();
    let repo = crate::host::repoid::main_worktree(&folder).unwrap();
    let item = r
        .t
        .item_create(&ItemCreate { title: "Do it".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: Some(ItemStatus::Todo), parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: Some(repo.clone()), assignee_target: None }, &r.desk)
        .unwrap();
    let mut a = start_args(&r, "wf");
    (a.cwd, a.item) = (repo, Some(item.id.clone()));
    let before = (made(&r), linked(&r));
    let e = r.t.wfrun_start_item(&a, &r.desk).unwrap_err();
    assert_eq!(refused_event(&r)["data"]["reason"], "paused", "{e:?}");
    assert_eq!((made(&r), linked(&r)), before, "no Task, no run, no link");
    assert_eq!(r.t.store.item_get(&item.id).unwrap().unwrap().status, ItemStatus::Todo, "the Việc stays where it was");
    // an extension's reaction: the very call `reaction_run` makes, by the extension
    let signer = r.t.audit_signer(crate::host::audit::Class::Refused).unwrap();
    let e = r.t.wfrun_start_with(&start_args(&r, "wf"), &Decider::by("extension:ext-1".to_string()), Some(signer)).unwrap_err();
    assert_eq!(e.def, Some(Reason::Paused), "{e:?}");
    assert_eq!(made(&r), before.0);
    // available again: both start
    move_to(&r, "dev", AgentState::Available).unwrap();
    let signer = r.t.audit_signer(crate::host::audit::Class::Refused).unwrap();
    let run = r.t.wfrun_start_with(&start_args(&r, "wf"), &Decider::by("extension:ext-1".to_string()), Some(signer)).unwrap();
    finished(&r, &run.id);
    let run = r.t.wfrun_start_item(&a, &r.desk).unwrap();
    finished(&r, &run.id);
    assert_eq!(kinds(&r, "agent_def.run"), 2);
}

// ============================ AC49, AC50: widening is refused, an empty list allows nothing ============================

#[test]
fn ac49_a_request_outside_the_ceiling_is_refused_naming_the_path_and_the_position_for_each_of_the_ten_paths() {
    type Shape = fn(&mut AgentLimits);
    type Ask = fn(&mut WfRunStart);
    let cases: [(&str, Shape, Ask, Option<u64>); 10] = [
        ("ceiling.permissionModes", |_| {}, |a| a.permissions = Some(PermissionsArg { mode: Some("acceptEdits".into()), ..Default::default() }), None),
        ("ceiling.allow", |_| {}, |a| a.permissions = Some(PermissionsArg { mode: None, allow: vec!["Read".into(), "Edit".into()], deny: vec![] }), Some(2)),
        ("ceiling.deny", |l| (l.ceiling.allow, l.ceiling.deny) = (vec!["Read".into(), "Edit".into()], vec!["Edit".into()]), |a| a.permissions = Some(PermissionsArg { mode: None, allow: vec!["Edit".into()], deny: vec![] }), Some(1)),
        ("ceiling.model", |l| l.ceiling.model = Some("model-one".into()), |a| a.model = Some("model-two".into()), None),
        ("budget.maxTurns", |l| l.budget.max_turns = Some(5), |a| a.limits = Some(LimitsArg { max_turns: Some(6), ..Default::default() }), None),
        ("budget.maxBudgetUsd", |l| l.budget.max_budget_usd = Some(1.0), |a| a.limits = Some(LimitsArg { max_budget_usd: Some(2.0), ..Default::default() }), None),
        ("budget.maxSeconds", |_| {}, |a| a.limits = Some(LimitsArg { max_seconds: Some(601), ..Default::default() }), None),
        ("runtime", |_| {}, |a| a.runtime = Some("claude".into()), None),
        ("ceiling.modes", |l| l.ceiling.modes = vec![RunMode::Interactive], |_| {}, None),
        // a request that asks for the cost limit and the ceiling has none: a limit the ceiling does not name is not the ceiling's to refuse
        ("budget.maxSeconds", |l| l.budget.max_seconds = Some(10), |a| a.limits = Some(LimitsArg { max_seconds: Some(11), ..Default::default() }), None),
    ];
    for (n, (path, shape, ask, pos)) in cases.into_iter().enumerate() {
        let r = rig(&format!("ac49-{n}"));
        flow(&r, "wf", &[&[("dev", &done())]]);
        live_with(&r, "dev", shape);
        let mut a = start_args(&r, "wf");
        ask(&mut a);
        let before = made(&r);
        let e = r.t.wfrun_start_by(&a, &Decider::by("desktop".to_string())).unwrap_err();
        assert_eq!(e.def, Some(Reason::Ceiling), "{path}");
        let ev = refused_event(&r);
        assert_eq!((ev["data"]["path"].as_str(), ev["data"]["pos"].as_u64()), (Some(path), pos), "{path}");
        assert_eq!(made(&r), before, "{path}: no Task, Execution, run row or audit row");
        assert_eq!(count(&r, "gates"), 0, "{path}: no gate");
    }
}

#[test]
fn ac50_an_empty_ceiling_list_allows_nothing_and_an_empty_allow_list_starts_a_run_that_names_no_tool() {
    let (r, seen, _) = rig_rec("ac50");
    flow(&r, "wf", &[&[("dev", "go")]]);
    live(&r, "dev");
    // records that are available with a list emptied (what a store written before AC72 can hold)
    let ask = |f: fn(&mut WfRunStart)| {
        let mut a = start_args(&r, "wf");
        f(&mut a);
        a
    };
    for (path, shape, req) in [
        ("ceiling.modes", (|l: &mut AgentLimits| l.ceiling.modes.clear()) as fn(&mut AgentLimits), (|_: &mut WfRunStart| {}) as fn(&mut WfRunStart)),
        ("ceiling.permissionModes", |l| l.ceiling.permission_modes.clear(), |_| {}),
        ("ceiling.allow", |l| l.ceiling.allow.clear(), |a| a.permissions = Some(PermissionsArg { mode: None, allow: vec!["Read".into()], deny: vec![] })),
        ("ceiling.permissionModes", |l| l.ceiling.permission_modes.push("bypassPermissions".into()), |a| a.permissions = Some(PermissionsArg { mode: Some("bypassPermissions".into()), ..Default::default() })),
        ("ceiling.permissionModes", |l| l.ceiling.permission_modes.push("auto".into()), |a| a.permissions = Some(PermissionsArg { mode: Some("auto".into()), ..Default::default() })),
    ] {
        force(&r, "dev", |l| *l = limits());
        force(&r, "dev", shape);
        let before = made(&r);
        let e = r.t.wfrun_start_by(&ask(req), &Decider::by("desktop".to_string())).unwrap_err();
        assert_eq!(e.def, Some(Reason::Ceiling), "{path}");
        assert_eq!(refused_event(&r)["data"]["path"], path);
        assert_eq!(made(&r), before, "{path}");
    }
    assert!(seen.lock().unwrap().is_empty(), "every refusal came before the adapter");
    // no tool in the ceiling and none in the request: the run starts, with an empty allowed list
    force(&r, "dev", |l| *l = limits());
    force(&r, "dev", |l| l.ceiling.allow.clear());
    let run = begin(&r, "wf").unwrap();
    finished(&r, &run.id);
    assert_eq!(asked(&seen, "DEV")[0].permissions.allow, Vec::<String>::new());
}

// ============================ AC51: the Grant's fill ============================

#[test]
fn ac51_the_grants_fill_is_removed_for_a_role_with_a_definition_and_kept_for_one_without_the_grants_cut_stays_and_the_ceiling_refuses_first() {
    let (r, seen, _) = rig_rec("ac51");
    flow(&r, "wf", &[&[("dev", "go"), ("qa", "go")]]);
    live_with(&r, "dev", |l| l.ceiling.allow = vec!["Read".into(), "Grep".into()]);
    let grant = Grant { runtimes: vec!["fake".into()], allow: vec!["Read".into(), "Grep".into()], ..Default::default() };
    // no tool named: dev gets none, qa (no definition) keeps the Grant's list
    let mut a = start_args(&r, "wf");
    a.grant = Some(grant.clone());
    let run = r.t.wfrun_start_by(&a, &Decider::by("desktop".to_string())).unwrap();
    finished(&r, &run.id);
    assert_eq!(asked(&seen, "DEV")[0].permissions.allow, Vec::<String>::new(), "the fill is cut after the Grant");
    assert_eq!(asked(&seen, "QA")[0].permissions.allow, ["Read", "Grep"], "no definition, the Grant's fill as today");
    // tools named inside the ceiling: the Grant cuts them as it does today
    seen.lock().unwrap().clear();
    let mut a = start_args(&r, "wf");
    a.grant = Some(Grant { allow: vec!["Read".into()], ..grant.clone() });
    a.permissions = Some(PermissionsArg { mode: None, allow: vec!["Read".into(), "Grep".into()], deny: vec![] });
    let run = r.t.wfrun_start_by(&a, &Decider::by("desktop".to_string())).unwrap();
    finished(&r, &run.id);
    assert_eq!(asked(&seen, "DEV")[0].permissions.allow, ["Read"], "what the Grant cut stays cut");
    // a request the Grant would also cut: the refusal is the ceiling's
    let mut a = start_args(&r, "wf");
    a.grant = Some(Grant { allow: vec!["Read".into()], ..grant });
    a.permissions = Some(PermissionsArg { mode: None, allow: vec!["Edit".into()], deny: vec![] });
    let before = made(&r);
    let e = r.t.wfrun_start_by(&a, &Decider::by("desktop".to_string())).unwrap_err();
    assert_eq!(e.def, Some(Reason::Ceiling), "{e:?}");
    assert!(!e.message.to_lowercase().contains("grant"), "the text is the ceiling's, not the Grant's: {e:?}");
    assert_eq!(made(&r), before);
}

// ============================ AC53, AC55, AC56: one read, the whole run checked, a change refuses ============================

#[test]
fn ac53_the_start_checks_the_fixer_and_every_step_and_a_ceiling_model_the_grant_refuses_refuses_the_start() {
    let (r, seen, _) = rig_rec("ac53");
    r.t.role_save(&Role { id: "ops".into(), name: "ops".into(), instruction: "You are OPS.".into(), ..Default::default() }).unwrap();
    flow_fix(&r, "wf", &[("dev", "go"), ("qa", "go")], "ops");
    let (dev, qa) = (live(&r, "dev"), live(&r, "qa"));
    live(&r, "ops");
    move_to(&r, "ops", AgentState::Paused).unwrap();
    let before = made(&r);
    assert_eq!(begin(&r, "wf").unwrap_err().def, Some(Reason::Paused), "the fixer of the last stage refuses the start");
    assert_eq!(made(&r), before, "before the root: nothing written");
    assert!(seen.lock().unwrap().is_empty());
    move_to(&r, "ops", AgentState::Available).unwrap();
    let run = begin(&r, "wf").unwrap();
    finished(&r, &run.id);
    assert_eq!(r.t.wfrun_get(&run.id).unwrap().state, WfState::Done);
    for (step, role, v) in [("p00", "dev", dev.version), ("p01", "qa", qa.version)] {
        let e = execution_of(&r, &step_task(&r, &run.id, step).id);
        assert_eq!((e.agent_id.as_deref(), e.agent_version), (Some(role), Some(v)), "{step} records its own pair");
    }
    assert_eq!(rows_of(&r, "agent_def.run").len(), 3, "one row for each definition used, the fixer included");
    // a ceiling model that the Grant refuses: the start is refused, not a step later
    let r2 = rig("ac53-grant");
    flow(&r2, "wf", &[&[("dev", &done())]]);
    live_with(&r2, "dev", |l| l.ceiling.model = Some("model-one".into()));
    let mut a = start_args(&r2, "wf");
    a.grant = Some(Grant { runtimes: vec!["fake".into()], model: Some("model-two".into()), ..Default::default() });
    let e = r2.t.wfrun_start_by(&a, &Decider::by("desktop".to_string())).unwrap_err();
    assert!(e.def.is_none() && e.message.contains("grant"), "{e:?}");
    assert_eq!(count(&r2, "wf_runs"), 0, "no run");
    assert!(r2.t.list(&TaskList::default()).unwrap().iter().all(|t| t.desired == TaskDesired::Cancelled), "the root it made is cancelled");
}

#[test]
fn ac55_with_nothing_changed_the_snapshot_the_execution_and_the_audit_row_all_show_the_one_read() {
    let r = rig("ac55");
    flow(&r, "wf", &[&[("dev", &done())]]);
    let d = live(&r, "dev");
    let run = begin(&r, "wf").unwrap();
    finished(&r, &run.id);
    let snap: String = r.t.store.conn_for_tests().query_row("SELECT snapshot FROM wf_runs WHERE id = ?1", [&run.id], |x| x.get(0)).unwrap();
    let snap: Value = serde_json::from_str(&snap).unwrap();
    assert_eq!(snap["agents"]["dev"]["version"], d.version);
    assert_eq!(snap["agents"]["dev"]["limits"], serde_json::to_value(&d.limits).unwrap(), "the limits the run was composed with");
    let e = execution_of(&r, &step_task(&r, &run.id, "p00").id);
    let row = rows_of(&r, "agent_def.run").pop().unwrap();
    assert_eq!((e.agent_version, row.rev_after), (Some(d.version), Some(i64::from(d.version))));
    assert_eq!(row.outcome.as_deref(), Some(d.limits_hash.as_str()), "the audit row holds the hash of the same limits");
}

#[test]
fn ac56_a_change_inside_the_window_of_a_start_refuses_it_and_leaves_the_root_cancelled_and_no_run_no_execution_no_row() {
    for case in 0..3 {
        let r = rig(&format!("ac56-{case}"));
        flow(&r, "wf", &[&[("dev", &done())]]);
        let d = live(&r, "dev");
        in_window(&r, move |t, desk| match case {
            0 => drop(t.agent_def_move(&AgentDefMove { role: "dev".into(), version: d.version, to: AgentState::Terminated }, desk).unwrap()),
            1 => {
                let mut l = limits();
                l.ceiling.permission_modes.push("acceptEdits".into());
                drop(t.agent_def_save(&AgentDefSave { role: "dev".into(), version: d.version, limits: l, notes: AgentNotes::default() }, desk).unwrap());
            }
            _ => t.role_save(&Role { id: "dev".into(), name: "dev".into(), instruction: "You are DEV, and more.".into(), ..Default::default() }).map(drop).unwrap(),
        });
        let e = begin(&r, "wf").unwrap_err();
        assert_eq!(e.def, Some(Reason::Changed), "case {case}: {e:?}");
        assert_eq!((count(&r, "wf_runs"), count(&r, "executions")), (0, 0), "case {case}");
        assert_eq!((rows_of(&r, "agent_def.run").len(), rows_of(&r, "wfrun.started").len()), (0, 0), "case {case}");
        let tasks = r.t.list(&TaskList::default()).unwrap();
        assert_eq!(tasks.len(), 1, "case {case}: the root was made");
        assert_eq!(tasks[0].desired, TaskDesired::Cancelled, "case {case}: and cancelled");
    }
}

// ============================ AC57, AC58: the budget reaches the process, the prompt is the same ============================

#[test]
fn ac57_a_step_request_holds_the_smallest_limit_of_the_ceiling_the_grant_and_the_run_and_build_puts_them_on_the_command() {
    type Triple = (Option<u32>, Option<f64>, Option<u64>);
    let ceiling: Triple = (Some(5), Some(0.5), Some(600));
    let table: [(Option<Triple>, Option<Triple>, Triple); 4] = [
        (None, None, ceiling),
        (None, Some((Some(3), Some(0.25), Some(300))), (Some(3), Some(0.25), Some(300))),
        (Some((Some(2), Some(0.125), Some(100))), None, (Some(2), Some(0.125), Some(100))),
        (Some((Some(2), Some(0.125), Some(100))), Some((Some(3), Some(0.25), Some(300))), (Some(2), Some(0.125), Some(100))),
    ];
    for (n, (grant, run_limits, want)) in table.into_iter().enumerate() {
        let (r, seen, _) = rig_rec(&format!("ac57-{n}"));
        flow(&r, "wf", &[&[("dev", "go"), ("dev", "go")]]);
        live_with(&r, "dev", |l| l.budget = AgentBudget { max_turns: ceiling.0, max_budget_usd: ceiling.1, max_seconds: ceiling.2 });
        let mut a = start_args(&r, "wf");
        let arg = |t: Triple| LimitsArg { max_turns: t.0, max_budget_usd: t.1, max_seconds: t.2 };
        a.limits = run_limits.map(arg);
        a.grant = grant.map(|g| Grant { runtimes: vec!["fake".into()], limits: arg(g), ..Default::default() });
        let run = r.t.wfrun_start_by(&a, &Decider::by("desktop".to_string())).unwrap();
        finished(&r, &run.id);
        let got = asked(&seen, "DEV");
        assert_eq!(got.len(), 2, "case {n}");
        for q in &got {
            assert_eq!((q.limits.max_turns, q.limits.max_budget_usd, q.limits.max_seconds), want, "case {n}: each step gets the full cap");
        }
        if n == 0 {
            let spec = crate::host::runtime::claude::build(&crate::host::runtime::claude::Launcher { program: "claude".into(), lead: vec![] }, &got[0]).unwrap();
            let after = |flag: &str| spec.args[spec.args.iter().position(|x| x == flag).unwrap() + 1].clone();
            assert_eq!((after("--max-turns").as_str(), after("--max-budget-usd").as_str()), ("5", "0.5"));
            assert!(!spec.args.iter().any(|x| x == "600"), "the time is on the request, not on the command");
        }
    }
}

#[test]
fn ac58_a_definition_adds_no_text_to_the_prompt_and_its_refusal_texts_promise_no_confinement() {
    let prompts = |with_def: bool| {
        let (r, seen, _) = rig_rec(&format!("ac58-{with_def}"));
        flow(&r, "wf", &[&[("dev", "go")]]);
        if with_def {
            live(&r, "dev");
        }
        let run = begin(&r, "wf").unwrap();
        finished(&r, &run.id);
        let q = asked(&seen, "DEV").remove(0);
        (q.prompt, q.append_system_prompt)
    };
    let (without, with) = (prompts(false), prompts(true));
    assert!(without.0.contains("You are DEV.") && without.1.is_some(), "the step has both texts");
    assert_eq!(without, with, "byte-equal with and without a definition");
    let src = include_str!("agent_defs.rs");
    let texts = src.split("pub(super) fn text(&self)").nth(1).and_then(|t| t.split("pub(super) fn body").next()).expect("the texts of the refusals");
    for word in ["thư mục", "chỉ đọc", "folder", "read-only"] {
        assert!(!texts.contains(word), "a refusal text says {word}");
    }
}

// ============================ AC59, AC60: a pause never cuts a run, a terminate waits ============================

#[test]
fn ac59_a_pause_or_a_narrowed_ceiling_in_the_middle_of_a_run_does_not_cut_it_and_the_later_steps_keep_the_pair_of_the_start() {
    for narrow in [false, true] {
        let (r, seen, hold) = rig_rec(&format!("ac59-{narrow}"));
        r.t.role_save(&Role { id: "ops".into(), name: "ops".into(), instruction: "You are OPS.".into(), ..Default::default() }).unwrap();
        flow(&r, "wf", &[&[("dev", "HOLD-ME"), ("qa", "go"), ("ops", "go")]]);
        let (dev, qa, ops) = (live(&r, "dev"), live(&r, "qa"), live(&r, "ops"));
        let run = begin(&r, "wf").unwrap();
        waiting("the first step", || !asked(&seen, "DEV").is_empty());
        let now = if narrow {
            let mut l = limits();
            l.ceiling.permission_modes = vec!["default".into()];
            r.t.agent_def_save(&AgentDefSave { role: "qa".into(), version: qa.version, limits: l, notes: AgentNotes::default() }, &r.desk).unwrap()
        } else {
            move_to(&r, "qa", AgentState::Paused).unwrap()
        };
        assert_ne!(now.state, AgentState::Available, "narrow {narrow}: the record is paused");
        // a terminate waits for the running run
        let e = move_to(&r, "qa", AgentState::Terminated).unwrap_err();
        assert_eq!((e.code, e.message.as_str()), (ErrorCode::InvalidArgs, "hãy dừng lần chạy trước"), "narrow {narrow}");
        release(&hold);
        finished(&r, &run.id);
        assert_eq!(r.t.wfrun_get(&run.id).unwrap().state, WfState::Done, "narrow {narrow}: the run was not cut");
        for (step, role, v) in [("p00", "dev", dev.version), ("p01", "qa", qa.version), ("p02", "ops", ops.version)] {
            let e = execution_of(&r, &step_task(&r, &run.id, step).id);
            assert_eq!((e.agent_id.as_deref(), e.agent_version), (Some(role), Some(v)), "narrow {narrow}: {step} runs under the pair of the start");
        }
        assert_eq!(begin(&r, "wf").unwrap_err().def, Some(Reason::Paused), "narrow {narrow}: a new start of the same workflow is refused");
    }
}

#[test]
fn ac60_a_stale_running_step_a_snapshot_that_does_not_parse_and_a_fixer_block_a_terminate_and_ended_runs_do_not() {
    // a stale `running` step row under a run that is not there: V2-1's check, kept
    let r = rig("ac60-stale");
    live(&r, "dev");
    {
        let _fk = crate::host::store::ForeignKeysOff::new(&r.t.store);
        r.t.store.conn_for_tests().execute("INSERT INTO wf_run_steps (run_id, stage, step, ord, role, state) VALUES ('wr-x', 's1', 'a', 0, 'dev', 'running')", []).unwrap();
    }
    assert_eq!(move_to(&r, "dev", AgentState::Terminated).unwrap_err().code, ErrorCode::InvalidArgs, "a stale running step blocks (fail closed)");
    r.t.store.conn_for_tests().execute("DELETE FROM wf_run_steps", []).unwrap();
    // a snapshot that does not parse counts as busy
    flow(&r, "wf", &[&[("qa", HANG)], &[("dev", &done())]]);
    let run = begin(&r, "wf").unwrap();
    step_task(&r, &run.id, "p00");
    r.t.store.conn_for_tests().execute("UPDATE wf_runs SET snapshot = 'not json' WHERE id = ?1", [&run.id]).unwrap();
    assert_eq!(move_to(&r, "dev", AgentState::Terminated).unwrap_err().code, ErrorCode::InvalidArgs, "an unreadable snapshot is busy");
    r.t.wfrun_cancel(&run.id).unwrap();
    finished(&r, &run.id);
    // a cancelled run with a pending step row, and a failed one, then 200 ended runs: allowed
    let failing = json!([{ "event": "started" }, { "event": "finished", "outcome": "failed" }]).to_string();
    flow(&r, "wf-fail", &[&[("qa", &failing)], &[("dev", &done())]]);
    let run2 = begin(&r, "wf-fail").unwrap();
    waiting("the failed run", || r.t.wfrun_get(&run2.id).unwrap().state == WfState::Failed);
    let root: String = r.t.store.conn_for_tests().query_row("SELECT task_id FROM wf_runs WHERE id = ?1", [&run2.id], |x| x.get(0)).unwrap();
    let snap: String = r.t.store.conn_for_tests().query_row("SELECT snapshot FROM wf_runs WHERE id = ?1", [&run2.id], |x| x.get(0)).unwrap();
    for n in 0..200 {
        r.t.store.conn_for_tests().execute("INSERT INTO wf_runs (id, workflow_id, name, snapshot, task_id, state, ticket, trace, decided_by, created_at) VALUES (?1, 'wf', 'x', ?2, ?3, 'done', '', '{}', 'desktop', 'x')", rusqlite::params![format!("wr-old-{n}"), snap, root]).unwrap();
    }
    assert_eq!(move_to(&r, "dev", AgentState::Terminated).unwrap().state, AgentState::Terminated, "a failed run with a pending step and 200 ended runs do not block");
}

// ============================ AC67, AC72 ============================

#[test]
fn ac67_a_move_to_available_is_an_approval_only_the_proven_desktop_with_the_audit_key_makes_and_a_pause_is_not() {
    let r = rig("ac67");
    let d = save_def(&r, "dev");
    assert_eq!(d.state, AgentState::Configured);
    let rows = r.t.store.audit_rows().unwrap().len();
    // not a Desktop the host accepted
    let stranger = ItemDecider::from_proven_key(&crate::host_proto::proof::DesktopKey::ensure(&r.d, "stranger").unwrap().public());
    let e = r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: d.version, to: AgentState::Available }, &stranger).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden, "{e:?}");
    // the Desktop, with the key store locked: the key is asked and refuses
    let l = locked(&r);
    let e = l.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: d.version, to: AgentState::Available }, &l.desk).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden, "{e:?}");
    assert_eq!((current(&r, "dev").state, r.t.store.audit_rows().unwrap().len()), (AgentState::Configured, rows), "nothing changed, nothing written");
    // the Desktop and a key: it moves, and the row is keyed
    move_to(&r, "dev", AgentState::Available).unwrap();
    let row = rows_of(&r, "agent_def.available").pop().unwrap();
    assert!(row.keyed && row.target_id == "dev", "{row:?}");
    // a pause is a stop: it goes through while the key store is locked
    let paused = l.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: current(&r, "dev").version, to: AgentState::Paused }, &l.desk).unwrap();
    assert_eq!(paused.state, AgentState::Paused);
}

#[test]
fn ac72_a_run_mode_is_needed_to_be_configured_and_to_be_available_and_an_available_record_without_one_refuses_its_steps() {
    let r = rig("ac72");
    let mut none = limits();
    none.ceiling.modes.clear();
    let d = r.t.agent_def_save(&AgentDefSave { role: "dev".into(), version: 0, limits: none.clone(), notes: AgentNotes::default() }, &r.desk).unwrap();
    assert_eq!(d.state, AgentState::Draft, "a ceiling with no run mode is saved and shown as a draft");
    assert!(move_to(&r, "dev", AgentState::Available).is_err(), "a draft does not become available");
    let ok = r.t.agent_def_save(&AgentDefSave { role: "dev".into(), version: d.version, limits: limits(), notes: AgentNotes::default() }, &r.desk).unwrap();
    assert_eq!(ok.state, AgentState::Configured, "with a run mode it is configured");
    move_to(&r, "dev", AgentState::Available).unwrap();
    let paused = move_to(&r, "dev", AgentState::Paused).unwrap();
    let saved = r.t.agent_def_save(&AgentDefSave { role: "dev".into(), version: paused.version, limits: none, notes: AgentNotes::default() }, &r.desk).unwrap();
    assert_eq!(saved.state, AgentState::Paused, "a save does not change the state");
    let e = move_to(&r, "dev", AgentState::Available).unwrap_err();
    assert!(e.message.contains("loại chạy") || e.message.contains("run mode"), "from paused too, and the text names the run mode: {e:?}");
    // already available with no run mode (made so before this step): it stays available and refuses the steps naming the path
    live(&r, "qa");
    force(&r, "qa", |l| l.ceiling.modes.clear());
    assert_eq!(current(&r, "qa").state, AgentState::Available, "it is not touched");
    flow(&r, "wf", &[&[("qa", &done())]]);
    assert_eq!(begin(&r, "wf").unwrap_err().def, Some(Reason::Ceiling));
    assert_eq!(refused_event(&r)["data"]["path"], "ceiling.modes");
}

// ============================ AC74, AC75: the repo agent and the one check of the words ============================

/// A rig for a claude definition: the refusals come before any process, so no `claude` is started.
fn claude_def(name: &str, f: impl FnOnce(&mut AgentLimits)) -> Rig {
    let r = rig(name);
    flow(&r, "wf", &[&[("dev", &done())]]);
    live_with(&r, "dev", |l| {
        l.runtime = "claude".into();
        f(l)
    });
    r
}

fn agent_file(r: &Rig, text: &str) {
    let dir = r.d.join(".claude").join("agents");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("rev.md"), text).unwrap();
}

fn claude_start(r: &Rig) -> WfRunStart {
    WfRunStart { runtime: Some("claude".into()), agents: [("dev".to_string(), "rev".to_string())].into(), ..start_args(r, "wf") }
}

const GOOD_AGENT: &str = "---\nname: rev\ndescription: Reviews\n---\nYou review.\n";

#[test]
fn ac74_a_bound_repo_agent_the_host_cannot_inline_or_beside_a_ceiling_model_is_refused_at_start_and_in_build() {
    let r = claude_def("ac74", |_| {});
    let a = claude_start(&r);
    let big = format!("---\nname: rev\ndescription: Reviews\n---\n{}\n", "x".repeat(65 * 1024));
    let mut bad: Vec<(&str, Option<String>)> = vec![("no file", None), ("empty body", Some("---\nname: rev\n---\n".into())), ("no front matter", Some("You review.".into())), ("over 64 KiB", Some(big))];
    // a link needs the Unix call below; `cfg!` keeps `bad` mutable on every platform
    if cfg!(unix) {
        bad.push(("a link", None));
    }
    for (what, text) in bad {
        let _ = std::fs::remove_dir_all(r.d.join(".claude"));
        match text {
            Some(t) => agent_file(&r, &t),
            #[cfg(unix)]
            None if what == "a link" => {
                let dir = r.d.join(".claude").join("agents");
                std::fs::create_dir_all(&dir).unwrap();
                std::fs::write(r.d.join("elsewhere.md"), GOOD_AGENT).unwrap();
                std::os::unix::fs::symlink(r.d.join("elsewhere.md"), dir.join("rev.md")).unwrap();
            }
            None => {}
        }
        let before = made(&r);
        let e = r.t.wfrun_start_by(&a, &Decider::by("desktop".to_string())).unwrap_err();
        assert_eq!(e.def, Some(Reason::AgentFile), "{what}");
        assert_eq!(refused_event(&r)["data"]["reason"], Reason::AgentFile.word());
        assert_eq!(made(&r), before, "{what}");
    }
    // a good file passes the check (the context is made, no process is started)
    let _ = std::fs::remove_dir_all(r.d.join(".claude"));
    agent_file(&r, GOOD_AGENT);
    let ctx = match ctx_of(&r, &a) {
        Ok(c) => c,
        Err(CtxError::Refused(x)) => panic!("a file the host reads passes: {x:?}"),
        Err(CtxError::Body(b)) => panic!("a file the host reads passes: {b:?}"),
    };
    assert!(ctx.defs["dev"].def.is_some());
    // a ceiling model beside the bound agent is refused the same way
    force(&r, "dev", |l| l.ceiling.model = Some("claude-haiku-5-5".into()));
    assert!(matches!(ctx_of(&r, &a), Err(CtxError::Refused(x)) if x.reason() == Reason::AgentFile));
    // and in build: the file deleted after the start. A pinned run with no inline agent is refused, an unpinned one builds as before.
    let _ = std::fs::remove_dir_all(r.d.join(".claude"));
    let launcher = crate::host::runtime::claude::Launcher { program: "claude".into(), lead: vec![] };
    let mut req = RunRequest::new("ex-1", &r.d.to_string_lossy(), "p", RunMode::Headless);
    req.agent = Some("rev".into());
    assert!(crate::host::runtime::claude::build(&launcher, &req).is_ok(), "no definition: the command is built as it always was");
    req.pinned = true;
    assert!(matches!(crate::host::runtime::claude::build(&launcher, &req), Err(RuntimeError::Invalid(_))), "a definition: no file, no run");
    agent_file(&r, GOOD_AGENT);
    assert!(crate::host::runtime::claude::build(&launcher, &req).is_ok(), "and with the file it builds");
}

#[test]
fn ac75_one_check_of_the_words_is_shared_by_the_save_the_start_and_the_building_of_the_command() {
    use crate::host::runtime::claude::{build, check_request, Launcher};
    let launcher = Launcher { program: "claude".into(), lead: vec![] };
    let s = |x: &str| x.to_string();
    // (label, model, permission mode, allow, deny): each one fault, each refused by the check, by the save and by the building
    type Case = (&'static str, Option<String>, Option<String>, Vec<String>, Vec<String>);
    let cases: Vec<Case> = vec![
        ("model", Some(s("bad model!")), None, vec![], vec![]),
        ("auto", None, Some(s("auto")), vec![], vec![]),
        ("bypass", None, Some(s("bypassPermissions")), vec![], vec![]),
        ("unknown mode", None, Some(s("plan2")), vec![], vec![]),
        ("tool name", None, None, vec![s("Read"), s("bad\nname")], vec![]),
        ("one rule", None, None, vec![s("Bash(ls),Read")], vec![]),
        ("deny word", None, None, vec![], vec![s("bad\nname")]),
    ];
    let r = rig("ac75");
    let mut shared = vec![];
    for (what, model, mode, allow, deny) in cases {
        let found = check_request(model.as_deref(), mode.as_deref(), &allow, &deny, None).expect_err(what);
        let (path, pos) = (found.path, found.pos);
        // the save, with no folder
        let mut l = limits();
        l.runtime = "claude".into();
        (l.ceiling.model, l.ceiling.allow, l.ceiling.deny) = (model.clone(), allow.clone(), deny.clone());
        l.ceiling.permission_modes = vec![mode.clone().unwrap_or_else(|| "default".into())];
        let saved = r.t.agent_def_save(&AgentDefSave { role: "dev".into(), version: 0, limits: l, notes: AgentNotes::default() }, &r.desk).unwrap_err();
        assert_eq!(saved.code, ErrorCode::InvalidArgs, "{what}");
        // V2-1's own validation of a ceiling comes first and refuses a plain-word fault with its own text (the same refusal); the rest is the shared
        // check's, in the owner's channel
        if saved.message == Refusal::from_check("dev", None, found).owner_text(true) {
            shared.push(what);
        }
        // the building of the command: refused too
        let mut req = RunRequest::new("ex-1", &r.d.to_string_lossy(), "p", RunMode::Headless);
        req.model = model;
        req.permissions = crate::host::runtime::Permissions { mode, allow, deny };
        assert!(matches!(build(&launcher, &req), Err(RuntimeError::Invalid(_))), "{what}: build refuses what the check refuses");
        let again = check_request(req.model.as_deref(), req.permissions.mode.as_deref(), &req.permissions.allow, &req.permissions.deny, None).unwrap_err();
        assert_eq!((again.path, again.pos), (path, pos), "{what}: the same path and position every time");
    }
    assert!(shared.contains(&"model") && shared.contains(&"unknown mode"), "the shared check made these refusals: {shared:?}");
    // the only fault a save cannot see needs the folder: the start finds it, with the path and the position of the shared check
    let r = claude_def("ac75-edit", |l| l.ceiling.allow = vec!["Edit(/elsewhere/x)".into()]);
    let mut a = claude_start(&r);
    a.agents.clear();
    a.permissions = Some(PermissionsArg { mode: None, allow: vec!["Edit(/elsewhere/x)".into()], deny: vec![] });
    let real = std::fs::canonicalize(&r.d).unwrap();
    let want = check_request(None, None, &["Edit(/elsewhere/x)".to_string()], &[], Some((&r.d, &real))).expect_err("outside the folder");
    let e = r.t.wfrun_start_by(&a, &Decider::by("desktop".to_string())).unwrap_err();
    assert_eq!(e.def, Some(Reason::Ceiling));
    let ev = refused_event(&r);
    assert_eq!((ev["data"]["path"].as_str(), ev["data"]["pos"].as_u64()), (Some(want.path), want.pos.map(|n| n as u64)));
    // `Read`, `Grep` and `Glob` are dropped by the command, never refused
    let mut l = limits();
    l.runtime = "claude".into();
    l.ceiling.allow = vec!["Read".into(), "Grep".into(), "Glob".into()];
    r.t.agent_def_save(&AgentDefSave { role: "qa".into(), version: 0, limits: l, notes: AgentNotes::default() }, &r.desk).unwrap();
    let mut req = RunRequest::new("ex-1", &r.d.to_string_lossy(), "p", RunMode::Headless);
    req.permissions.allow = vec!["Read".into(), "Grep".into()];
    let spec = build(&launcher, &req).unwrap();
    assert!(!spec.args.iter().any(|x| x == "Read" || x == "Grep"), "dropped: {:?}", spec.args);
}

// ============================ AC77: a sub-task of a step ============================

/// A step of `role` that proposes a sub-task whose own script is `prompt`; returns the run's id and the proposal waiting.
fn proposing_with(r: &Rig, role: &str, prompt: &str) -> (String, ApiRequest) {
    let proposal = json!({ "summary": "built", "findings": [], "subtasks": [{ "title": "Tidy", "prompt": prompt }] }).to_string();
    flow(r, "wf-sub", &[&[(role, &json!([{ "event": "started" }, { "event": "finished", "outcome": "succeeded", "result": proposal }]).to_string())]]);
    let run = begin(r, "wf-sub").unwrap();
    finished(r, &run.id);
    waiting("the proposal", || !r.t.store.api_requests(Some("pending")).unwrap().is_empty());
    (run.id, r.t.store.api_requests(Some("pending")).unwrap().remove(0))
}

fn proposing_run(r: &Rig, role: &str) -> ApiRequest {
    proposing_with(r, role, "[]").1
}

#[test]
fn ac77_a_sub_task_of_a_step_of_an_agent_is_refused_when_it_is_paused_or_outside_its_ceiling_and_passes_with_the_pair() {
    let r = rig("ac77");
    let d = live(&r, "dev");
    let req = proposing_run(&r, "dev");
    let tasks = count(&r, "tasks");
    // paused: refused before any Task is made, and the proposal waits again
    move_to(&r, "dev", AgentState::Paused).unwrap();
    let e = r.t.api_request_approve(&ApiRequestApprove { id: req.id.clone(), run: None }, CLIENT_DESKTOP).unwrap_err();
    assert_eq!(count(&r, "tasks"), tasks, "no Task was made");
    let row = r.t.store.api_request(&req.id).unwrap().unwrap();
    assert_eq!((row.state.as_str(), row.reason.as_deref()), ("pending", Some(e.message.as_str())), "back to pending, with the fixed text");
    assert_eq!(refused_event(&r)["data"]["reason"], "paused");
    // available, but the approver asks for a tool outside the ceiling
    move_to(&r, "dev", AgentState::Available).unwrap();
    let wide = WfRunStart { permissions: Some(PermissionsArg { mode: None, allow: vec!["Edit".into()], deny: vec![] }), ..Default::default() };
    r.t.api_request_approve(&ApiRequestApprove { id: req.id.clone(), run: Some(wide) }, CLIENT_DESKTOP).unwrap_err();
    assert_eq!((count(&r, "tasks"), refused_event(&r)["data"]["reason"].as_str().map(String::from)), (tasks, Some("ceiling".into())));
    assert_eq!(r.t.store.api_request(&req.id).unwrap().unwrap().state, "pending");
    // inside the ceiling: it runs, and its Execution holds the pair of the agent now
    let ok = r.t.api_request_approve(&ApiRequestApprove { id: req.id.clone(), run: None }, CLIENT_DESKTOP).unwrap();
    let made_task = ok.result.expect("the Task it made");
    let e = execution_of(&r, &made_task);
    assert_eq!((e.agent_id.as_deref(), e.agent_version), (Some("dev"), Some(current(&r, "dev").version)));
    assert_eq!(current(&r, "dev").version, d.version + 2, "the two moves raised the version: the pair is the one read at the approval");
}

#[test]
fn ac77_a_sub_task_of_a_step_with_no_definition_is_not_checked() {
    let r = rig("ac77-none");
    live(&r, "dev");
    let req = proposing_run(&r, "qa");
    move_to(&r, "dev", AgentState::Paused).unwrap();
    let ok = r.t.api_request_approve(&ApiRequestApprove { id: req.id.clone(), run: None }, CLIENT_DESKTOP).unwrap();
    let e = execution_of(&r, &ok.result.unwrap());
    assert_eq!((e.agent_id, e.agent_version), (None, None), "a parent with no agent_id: the gap the spec states");
}

#[test]
fn ac77_a_proposal_whose_run_was_deleted_is_still_checked_for_the_agent_its_parent_ran_as() {
    let r = rig("ac77-pruned");
    live(&r, "dev");
    let (run, req) = proposing_with(&r, "dev", "[]");
    assert_eq!(req.body["agent"], "dev", "the proposal carries the Role of its parent");
    r.t.wfrun_delete(&run).unwrap();
    assert_eq!(count(&r, "executions"), 0, "the run took its Executions with it");
    move_to(&r, "dev", AgentState::Paused).unwrap();
    let tasks = count(&r, "tasks");
    r.t.api_request_approve(&ApiRequestApprove { id: req.id.clone(), run: None }, CLIENT_DESKTOP).unwrap_err();
    assert_eq!(count(&r, "tasks"), tasks, "no Task: the paused agent still refuses");
    // the parent's Task went with its run, so the proposal has no owner to wait for any more: it is over, never approved
    let state = r.t.store.api_request(&req.id).unwrap().unwrap().state;
    assert!(state == "pending" || state == "rejected", "{state}");
    assert_eq!(refused_event(&r)["data"]["reason"], "paused");
}

#[test]
fn ac77_a_sub_task_of_an_agent_writes_the_row_of_its_definition_blocks_a_terminate_while_it_goes_and_is_not_started_again_by_hand() {
    let r = rig("ac77-row");
    live(&r, "dev");
    let (_, req) = proposing_with(&r, "dev", HANG);
    let rows = rows_of(&r, "agent_def.run").len();
    let ok = r.t.api_request_approve(&ApiRequestApprove { id: req.id.clone(), run: None }, CLIENT_DESKTOP).unwrap();
    let task = ok.result.expect("the Task it made");
    let rows_now = rows_of(&r, "agent_def.run");
    assert_eq!(rows_now.len(), rows + 1, "one row for the definition the sub-task runs under");
    assert_eq!((rows_now.last().unwrap().target_id.as_str(), rows_now.last().unwrap().task_id.as_deref()), ("dev", Some(task.as_str())));
    // the sub-task still goes: a terminate waits for it
    let e = move_to(&r, "dev", AgentState::Terminated).unwrap_err();
    assert_eq!((e.code, e.message.as_str()), (ErrorCode::InvalidArgs, "hãy dừng lần chạy trước"));
    // a hand start (or a resume) on that Task is not a way round the check
    r.t.cancel_task(&task).unwrap();
    let e = r.t.start_run(&ExecutionStart { task: task.clone(), ..Default::default() }, "fake", super::super::Purpose::Plain, None).unwrap_err();
    assert!(e.code == ErrorCode::InvalidArgs || e.code == ErrorCode::Internal, "{e:?}");
    let fresh = r.t.create(&NewTask { title: "later".into(), prompt: "[]".into(), cwd: r.d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
    let ex = r.t.store.execution_create_as(&fresh.id, "", "fake", RunMode::Headless, None, Some(("dev", 1)), None, None, None).unwrap();
    r.t.store.execution_update(&ex.id, &ExecutionPatch { observed: Some(ExecutionObserved::Exited), ..Default::default() }).unwrap();
    let e = r.t.start_run(&ExecutionStart { task: fresh.id.clone(), ..Default::default() }, "fake", super::super::Purpose::Plain, None).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs, "a Task that ran as an agent starts again only from its proposal: {e:?}");
    // the pin is checked in the Execution's own transaction: a pin that no longer holds makes nothing
    let live = current(&r, "dev");
    let stale = AgentPin { role: "dev".into(), def: Some(PinnedDef { version: live.version + 5, ran: live.version + 5, hash: live.limits_hash.clone(), limits: live.limits.clone() }) };
    let s = r.t.audit_signer(crate::host::audit::Class::Refused).unwrap();
    let before = count(&r, "executions");
    let e = r.t.store.execution_create_as(&fresh.id, "", "fake", RunMode::Headless, Some("desktop"), Some(("dev", live.version)), Some((&stale, &s)), None, None).unwrap_err();
    assert_eq!(e, crate::host::store::DEF_CHANGED);
    assert_eq!(count(&r, "executions"), before, "nothing was made");
}

// ============================ AC73, AC65: no table keeps a word ============================

#[test]
fn ac73_ac65_a_ceiling_refusal_of_a_sub_task_and_of_a_paused_agent_leaves_no_word_in_any_table_a_note_or_a_reason() {
    const ASKED: &str = "CanaryAsked9c1d";
    const SET: &str = "CanarySet9c1d";
    let r = rig("ac73-tables");
    live_with(&r, "dev", |l| l.ceiling.allow = vec!["Read".into(), SET.into()]);
    let req = proposing_run(&r, "dev");
    let wide = WfRunStart { permissions: Some(PermissionsArg { mode: None, allow: vec![ASKED.into()], deny: vec![] }), ..Default::default() };
    let e = r.t.api_request_approve(&ApiRequestApprove { id: req.id.clone(), run: Some(wide) }, CLIENT_DESKTOP).unwrap_err();
    assert!(!e.message.contains(ASKED) && !e.message.contains(SET), "{e:?}");
    let row = r.t.store.api_request(&req.id).unwrap().unwrap();
    assert!(!row.reason.clone().unwrap_or_default().contains(ASKED), "the reason kept on the request");
    // a run that begins over an agent whose ceiling the request leaves: the run is refused and keeps no note, no step row
    flow(&r, "wf-wide", &[&[("dev", &done())]]);
    let mut a = start_args(&r, "wf-wide");
    a.permissions = Some(PermissionsArg { mode: None, allow: vec![ASKED.into()], deny: vec![] });
    let e = r.t.wfrun_start_by(&a, &Decider::by("desktop".to_string())).unwrap_err();
    assert_eq!(e.def, Some(Reason::Ceiling));
    // the tables: every one, by SQL, but the owner's own records. What the request asked is in none, not even the snapshot; the ceiling's own words
    // are in the record and in the snapshot of a run that began (AC38: it is what a resume compares against), and in no other table
    let hits = |all: &str, w: &str| all.lines().filter(|l| l.contains(w)).map(|l| l.chars().take(120).collect::<String>()).collect::<Vec<_>>();
    assert!(hits(&dump_all(&r, &["agent_defs.enforced"]), ASKED).is_empty(), "the asked word is in a table");
    assert!(!everywhere(&r).contains(ASKED), "the asked word is somewhere");
    assert!(hits(&dump_all(&r, &["agent_defs.enforced", "wf_runs"]), SET).is_empty(), "the ceiling's word is in a table beside the record and the snapshot");
    assert!(!hits(&dump_all(&r, &[]), SET).is_empty(), "the dump reads the tables, the record's own included");
}

// ============================ one hasher ============================

#[test]
fn the_content_of_a_rule_the_test_hasher_and_the_hash_of_a_start_read_are_the_same_in_every_state_of_a_record() {
    let r = rig("one-hasher");
    flow(&r, "wf", &[&[("dev", &done())], &[("qa", &done())]]);
    let w = r.t.workflow_get("wf").unwrap();
    let agree = |what: &str| {
        let read = r.t.start_read(&crate::host::tasks::workflows::Held::chain(&w)).unwrap_or_else(|_| panic!("{what}: a read"));
        let roles = r.t.store.wf_roles().unwrap().into_iter().filter(|x| crate::host::workflow::roles_used(&w).contains(&x.id)).collect::<Vec<_>>();
        assert_eq!(r.t.rule_content("wf"), read.hash, "{what}: rule_content");
        assert_eq!(r.t.content_now(&w, &roles).0, read.hash, "{what}: content_now");
        read.hash
    };
    let none = agree("no record");
    save_def(&r, "dev");
    assert_eq!(agree("a draft or configured one"), none, "binds nothing");
    move_to(&r, "dev", AgentState::Available).unwrap();
    let one = agree("available");
    assert_ne!(one, none);
    live(&r, "qa");
    assert_ne!(agree("two available"), one);
    move_to(&r, "dev", AgentState::Paused).unwrap();
    agree("paused");
    // a record that cannot be read: no hash from any of them
    r.t.store.conn_for_tests().execute("UPDATE agent_defs SET enforced = 'not json' WHERE role_id = 'qa'", []).unwrap();
    assert!(r.t.start_read(&crate::host::tasks::workflows::Held::chain(&w)).is_err());
    assert_eq!(r.t.rule_content("wf"), "");
    assert_eq!(r.t.content_now(&w, &r.t.store.wf_roles().unwrap()).0, "");
}

#[test]
fn a_broken_record_of_a_role_the_workflow_does_not_use_or_of_a_role_that_is_gone_does_not_void_the_hash_and_a_broken_draft_of_a_used_role_fails_the_read() {
    let r = rig("broken-draft");
    flow(&r, "wf", &[&[("dev", &done())]]);
    let w = r.t.workflow_get("wf").unwrap();
    let before = r.t.start_read(&crate::host::tasks::workflows::Held::chain(&w)).unwrap().hash;
    // a broken draft of a Role the workflow does not use
    r.t.role_save(&Role { id: "other".into(), name: "other".into(), instruction: "x".into(), ..Default::default() }).unwrap();
    save_def(&r, "other");
    r.t.store.conn_for_tests().execute("UPDATE agent_defs SET enforced = 'not json', state = 'zzz' WHERE role_id = 'other'", []).unwrap();
    assert_eq!(r.t.start_read(&crate::host::tasks::workflows::Held::chain(&w)).unwrap().hash, before, "an unused Role is not read");
    // the tombstone of a Role that is gone, with a state word nobody knows, for a workflow that still names it
    r.t.role_save(&Role { id: "ghost".into(), name: "ghost".into(), instruction: "x".into(), ..Default::default() }).unwrap();
    live(&r, "ghost");
    move_to(&r, "ghost", AgentState::Terminated).unwrap();
    r.t.role_delete("ghost").unwrap();
    r.t.store.conn_for_tests().execute("UPDATE agent_defs SET enforced = 'not json', state = 'zzz' WHERE role_id = 'ghost'", []).unwrap();
    let mut named = w.clone();
    named.stages[0].steps.push(WorkflowStep { retry: None, id: "g".into(), role: "ghost".into(), task: done() });
    let got = r.t.start_read(&crate::host::tasks::workflows::Held::chain(&named)).expect("a tombstone of a Role that is gone is not parsed");
    let used = crate::host::workflow::roles_used(&named);
    let roles: Vec<Role> = r.t.store.wf_roles().unwrap().into_iter().filter(|x| used.contains(&x.id)).collect();
    assert_eq!(got.hash, r.t.content_now(&named, &roles).0, "the hash is the old one: the records in force of the Roles that exist");
    // a broken draft of a Role the workflow uses fails the read, and so does the hash of a rule over it
    save_def(&r, "dev");
    r.t.store.conn_for_tests().execute("UPDATE agent_defs SET enforced = 'not json' WHERE role_id = 'dev'", []).unwrap();
    assert!(r.t.start_read(&crate::host::tasks::workflows::Held::chain(&w)).is_err());
    assert_eq!(r.t.rule_content("wf"), "");
}

// ============================ AC44: resume is a start ============================

/// A run of `wf-res` (one step of `qa` that hangs) cancelled and over: ready to resume. Returns the run and the step's Task.
fn cancelled_run(r: &Rig) -> (String, String) {
    flow(r, "wf-res", &[&[("qa", HANG)]]);
    let run = begin(r, "wf-res").unwrap();
    let task = step_task(r, &run.id, "p00").id;
    // the step's Execution is made after its Task: a cancel before it would leave a run with none to resume
    execution_of(r, &task);
    r.t.wfrun_cancel(&run.id).unwrap();
    waiting("the run to be cancelled", || r.t.wfrun_get(&run.id).unwrap().state == WfState::Cancelled);
    waiting("the step's Execution to end", || r.t.get(&task).unwrap().executions.iter().all(|e| !matches!(e.observed, ExecutionObserved::Starting | ExecutionObserved::Running)));
    (run.id, task)
}

fn resume(r: &Rig, run: &str) -> Result<WorkflowRun, ErrorBody> {
    r.t.wfrun_resume(run, CLIENT_DESKTOP)
}

/// A resume that is refused leaves the run as it was: cancelled, no new Execution, no `wfrun.resumed` row.
fn untouched_run(r: &Rig, run: &str, task: &str) {
    assert_eq!(r.t.wfrun_get(run).unwrap().state, WfState::Cancelled);
    assert_eq!(r.t.get(task).unwrap().executions.len(), 1, "no new Execution");
    assert_eq!(kinds(r, "wfrun.resumed"), 0);
}

#[test]
fn ac44_a_resume_is_refused_for_a_paused_or_a_terminated_agent_and_nothing_is_made() {
    for (state, word) in [(AgentState::Paused, "paused"), (AgentState::Terminated, "terminated")] {
        let r = rig(&format!("ac44-{word}"));
        live(&r, "qa");
        let (run, task) = cancelled_run(&r);
        move_to(&r, "qa", state).unwrap();
        let e = resume(&r, &run).unwrap_err();
        assert_eq!(refused_event(&r)["data"]["reason"], word, "{e:?}");
        untouched_run(&r, &run, &task);
    }
}

#[test]
fn ac44_a_resume_is_refused_when_the_limits_changed_since_the_run_began_and_when_a_definition_was_made_for_a_role_it_began_without() {
    // the limits changed: a narrowing save pauses the record, the owner makes it available again
    let r = rig("ac44-limits");
    let d = live(&r, "qa");
    let (run, task) = cancelled_run(&r);
    let mut narrower = d.limits.clone();
    narrower.budget.max_seconds = Some(300);
    r.t.agent_def_save(&AgentDefSave { role: "qa".into(), version: d.version, limits: narrower, notes: AgentNotes::default() }, &r.desk).unwrap();
    move_to(&r, "qa", AgentState::Available).unwrap();
    let e = resume(&r, &run).unwrap_err();
    assert_eq!(e.code, ErrorCode::Exists, "{e:?}");
    assert_eq!(refused_event(&r)["data"]["reason"], "changed");
    untouched_run(&r, &run, &task);
    // a definition made for a Role the run began without
    let r = rig("ac44-new");
    let (run, task) = cancelled_run(&r);
    live(&r, "qa");
    let e = resume(&r, &run).unwrap_err();
    assert_eq!(e.code, ErrorCode::Exists, "{e:?}");
    assert_eq!(refused_event(&r)["data"]["reason"], "changed");
    untouched_run(&r, &run, &task);
}

#[test]
fn ac44_a_resume_that_passes_records_the_version_the_run_began_under_and_the_audit_row_says_the_version_now() {
    for raised in [false, true] {
        let r = rig(&format!("ac44-pass-{raised}"));
        let d = live(&r, "qa");
        let (run, task) = cancelled_run(&r);
        if raised {
            // a `role.save` raises the version and changes nothing the run ran under: it does not refuse a resume
            r.t.role_save(&Role { id: "qa".into(), name: "qa".into(), instruction: "You are QA, again.".into(), ..Default::default() }).unwrap();
            assert!(current(&r, "qa").version > d.version, "the version rose");
        }
        let rows = rows_of(&r, "agent_def.run").len();
        resume(&r, &run).unwrap();
        waiting("the second Execution", || r.t.get(&task).unwrap().executions.len() == 2);
        let second = r.t.get(&task).unwrap().executions.pop().unwrap();
        assert_eq!((second.agent_id.as_deref(), second.agent_version), (Some("qa"), Some(d.version)), "the version the run began under");
        let rows_now = rows_of(&r, "agent_def.run");
        assert_eq!(rows_now.len(), rows + 1, "one row for the definition the resume was checked against");
        assert_eq!(rows_now.last().unwrap().rev_after, Some(i64::from(current(&r, "qa").version)), "the version now");
        assert_eq!(kinds(&r, "wfrun.resumed"), 1);
        r.t.wfrun_cancel(&run).unwrap();
    }
}

// ============================ AC45: no read error is "no definition" ============================

#[test]
fn ac45_a_broken_draft_a_store_error_and_a_rule_start_are_refused_and_the_store_error_names_no_role() {
    // a draft whose JSON is broken refuses a start by hand, naming the Role
    let r = rig("ac45-draft");
    flow(&r, "wf", &[&[("dev", &done())]]);
    r.t.role_save(&Role { id: "dev".into(), name: "dev".into(), instruction: String::new(), ..Default::default() }).unwrap();
    save_def(&r, "dev");
    r.t.store.conn_for_tests().execute("UPDATE agent_defs SET enforced = 'not json' WHERE role_id = 'dev'", []).unwrap();
    let before = made(&r);
    let e = begin(&r, "wf").unwrap_err();
    assert_eq!(e.def, Some(Reason::Unreadable));
    assert!(e.message.contains("dev"), "the text of an unreadable record names the Role: {e:?}");
    assert_eq!(refused_event(&r)["data"]["role"], "dev");
    // a start by a rule meets the same refusal, and nothing is made
    let e = r.t.wfrun_start_by(&start_args(&r, "wf"), &Decider::by("rule:hm-1".to_string())).unwrap_err();
    assert_eq!(e.def, Some(Reason::Unreadable), "{e:?}");
    assert_eq!(made(&r), before);
    // the store itself fails: no Role in the text and none in the event
    let r = rig("ac45-store");
    flow(&r, "wf", &[&[("dev", &done())]]);
    live(&r, "dev");
    r.t.store.conn_for_tests().execute("ALTER TABLE agent_defs RENAME TO agent_defs_gone", []).unwrap();
    let before = made(&r);
    let e = begin(&r, "wf").unwrap_err();
    assert_eq!(e.def, Some(Reason::Unreadable));
    assert!(!e.message.contains("dev"), "a store error names no Role: {e:?}");
    let ev = refused_event(&r);
    assert!(ev["data"].get("role").is_none(), "{ev}");
    assert_eq!(made(&r), before);
}

// ============================ AC66: the audit rows share the transaction ============================

#[test]
fn ac66_the_rows_of_the_definitions_go_with_the_start_row_in_one_transaction_for_each_kind_of_decider() {
    let r = rig("ac66-tx");
    flow(&r, "wf", &[&[("dev", &done())]]);
    live(&r, "dev");
    // the first start makes the key of this host, so the failing write below is the run's own
    let first = begin(&r, "wf").unwrap();
    finished(&r, &first.id);
    for by in ["desktop", "rule:hm-1", "extension:ext-1"] {
        let (runs, execs, rows, started) = (count(&r, "wf_runs"), count(&r, "executions"), kinds(&r, "agent_def.run"), kinds(&r, "wfrun.started"));
        // only the row of the start fails: the row of the definition is written first, in the same transaction, and must go with it
        r.t.store.fail_audit_kind_for_tests(Some("wfrun.started"));
        let e = r.t.wfrun_start_by(&start_args(&r, "wf"), &Decider::by(by.to_string())).unwrap_err();
        r.t.store.fail_audit_kind_for_tests(None);
        assert_eq!(e.def, None, "{by}: a failed write is not a definition refusal");
        assert_eq!((count(&r, "wf_runs"), count(&r, "executions"), kinds(&r, "agent_def.run"), kinds(&r, "wfrun.started")), (runs, execs, rows, started), "{by}: the row of the definition was rolled back with the run");
        // and when it can be written, both rows are there, the decider on each and never empty
        let run = r.t.wfrun_start_by(&start_args(&r, "wf"), &Decider::by(by.to_string())).unwrap();
        finished(&r, &run.id);
        let (def_row, start_row) = (rows_of(&r, "agent_def.run").pop().unwrap(), rows_of(&r, "wfrun.started").pop().unwrap());
        assert!(!def_row.actor.is_empty(), "{by}");
        assert_eq!(def_row.actor, start_row.actor, "{by}: the start's decider on both");
        assert_eq!(def_row.actor, crate::host::audit::actor(by));
        assert_eq!(r.t.wfrun_get(&run.id).unwrap().decided_by, by);
        assert_eq!((kinds(&r, "agent_def.run"), kinds(&r, "wfrun.started")), (rows + 1, started + 1));
    }
}

// ============================ AC46: the paths with no Role are unchanged while an agent is paused ============================

#[test]
fn ac46_a_hand_execution_a_proposal_run_and_a_plan_step_start_as_they_did_while_an_agent_is_paused() {
    let (r, seen, _) = rig_rec("ac46");
    live(&r, "dev");
    move_to(&r, "dev", AgentState::Paused).unwrap();
    let task = |title: &str| r.t.create(&NewTask { title: title.into(), prompt: done(), cwd: r.d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
    // `execution.start`
    let t1 = task("hand");
    let e = r.t.start(&ExecutionStart { task: t1.id.clone(), runtime: Some("fake".into()), ..Default::default() }).unwrap();
    assert_eq!((e.agent_id, e.agent_version), (None, None));
    // a proposal run of a plan
    let t2 = task("proposal");
    let e = r.t.propose_plan(&PlanPropose { task: t2.id.clone(), runtime: Some("fake".into()), ..Default::default() }).unwrap();
    assert_eq!((e.agent_id, e.agent_version), (None, None));
    // a step of an approved Plan
    let root = task("plan");
    let plan = r.t.store.plan_create(&root.id, None, &[Step::new("a", "t", &done(), vec![], false)]).unwrap();
    r.t.decide_plan(&PlanDecide { id: plan.id.clone(), approve: true, runtime: Some("fake".into()), ..Default::default() }, "desktop").unwrap();
    waiting("the three requests", || seen.lock().unwrap().len() >= 3);
    assert!(events(&r, "agent_def.refused").is_empty(), "no start of these paths looked at a definition");
    let paired: i64 = r.t.store.conn_for_tests().query_row("SELECT COUNT(*) FROM executions WHERE agent_id IS NOT NULL", [], |x| x.get(0)).unwrap();
    assert_eq!(paired, 0, "none of them recorded a pair");
}

/// A proposal as one filed before V2-2 was: no `agent` in its body, and the Executions of its run carry no pair (step 34 left them NULL).
fn as_before_v2_2(r: &Rig, req: &str) {
    let c = r.t.store.conn_for_tests();
    let body: String = c.query_row("SELECT body FROM api_requests WHERE id = ?1", [req], |x| x.get(0)).unwrap();
    let mut v: Value = serde_json::from_str(&body).unwrap();
    v.as_object_mut().unwrap().remove("agent").expect("the proposal carried the Role");
    c.execute("UPDATE api_requests SET body = ?2 WHERE id = ?1", rusqlite::params![req, v.to_string()]).unwrap();
    c.execute("UPDATE executions SET agent_id = NULL, agent_version = NULL", []).unwrap();
}

#[test]
fn ac77_a_proposal_filed_before_v2_2_takes_its_role_from_the_snapshot_of_its_run_and_is_checked() {
    let r = rig("ac77-old");
    live(&r, "dev");
    let req = proposing_run(&r, "dev");
    as_before_v2_2(&r, &req.id);
    move_to(&r, "dev", AgentState::Paused).unwrap();
    let tasks = count(&r, "tasks");
    let e = r.t.api_request_approve(&ApiRequestApprove { id: req.id.clone(), run: None }, CLIENT_DESKTOP).unwrap_err();
    assert_eq!(refused_event(&r)["data"]["reason"], "paused", "{e:?}");
    assert_eq!(count(&r, "tasks"), tasks, "no Task was made");
    assert_eq!(r.t.store.api_request(&req.id).unwrap().unwrap().state, "pending", "the request waits again");
    // available: it runs, and its Execution holds the pair of the agent now
    move_to(&r, "dev", AgentState::Available).unwrap();
    let ok = r.t.api_request_approve(&ApiRequestApprove { id: req.id.clone(), run: None }, CLIENT_DESKTOP).unwrap();
    assert_eq!(execution_of(&r, &ok.result.unwrap()).agent_id.as_deref(), Some("dev"));
}

#[test]
fn ac77_an_old_proposal_whose_step_cannot_be_found_is_refused_as_changed_and_one_of_a_role_with_no_definition_is_not_checked() {
    // the run is gone, and with it the step's Task: no Role can be found, so it is not "no Role"
    let r = rig("ac77-old-gone");
    live(&r, "dev");
    let (run, req) = proposing_with(&r, "dev", "[]");
    as_before_v2_2(&r, &req.id);
    r.t.wfrun_delete(&run).unwrap();
    let tasks = count(&r, "tasks");
    r.t.api_request_approve(&ApiRequestApprove { id: req.id.clone(), run: None }, CLIENT_DESKTOP).unwrap_err();
    assert_eq!(refused_event(&r)["data"]["reason"], "changed");
    assert_eq!(count(&r, "tasks"), tasks);
    let state = r.t.store.api_request(&req.id).unwrap().unwrap().state;
    assert!(state == "pending" || state == "rejected", "the run is gone, so it may be over: {state}");
    // a Role with no record: the same old proposal runs as it always did
    let r = rig("ac77-old-none");
    let req = proposing_run(&r, "qa");
    r.t.store.conn_for_tests().execute("UPDATE api_requests SET body = json_remove(body, '$.agent') WHERE id = ?1", [&req.id]).unwrap();
    let ok = r.t.api_request_approve(&ApiRequestApprove { id: req.id.clone(), run: None }, CLIENT_DESKTOP).unwrap();
    assert_eq!(execution_of(&r, &ok.result.unwrap()).agent_id, None);
}

#[test]
fn ac66_an_old_proposal_of_an_agent_waits_when_the_key_cannot_be_used_and_makes_no_task() {
    let r = rig("ac66-old");
    live(&r, "dev");
    let req = proposing_run(&r, "dev");
    as_before_v2_2(&r, &req.id);
    let r = locked(&r);
    let tasks = count(&r, "tasks");
    let e = r.t.api_request_approve(&ApiRequestApprove { id: req.id.clone(), run: None }, CLIENT_DESKTOP).unwrap_err();
    assert!(!e.message.is_empty(), "{e:?}");
    assert_eq!((count(&r, "tasks"), r.t.store.api_request(&req.id).unwrap().unwrap().state.as_str()), (tasks, "pending"), "the key was asked before the request was consumed");
}

// ============================ the audit row of a sub-task is settled ============================

#[test]
fn a_sub_task_of_an_agent_settles_its_audit_row_in_the_signer_when_there_is_no_key_store_and_no_keyed_row_yet() {
    let r = rig("subtask-settle");
    // a key store that answers "no key": every row is unchained and marked, and this process vouches for the ones it wrote
    let keys = MemKeys::new();
    keys.answer(KeyMode::Absent);
    r.t.audit_source_for_tests(KeySource::Mem(keys));
    live(&r, "dev");
    let req = proposing_run(&r, "dev");
    r.t.api_request_approve(&ApiRequestApprove { id: req.id.clone(), run: None }, CLIENT_DESKTOP).unwrap();
    let row = rows_of(&r, "agent_def.run").pop().expect("the row of the definition");
    assert!(!row.keyed, "no key, an unchained row");
    let seen = r.t.audit_signer(crate::host::audit::Class::Refused).unwrap().unchained_written();
    assert!(seen.contains_key(&row.num), "the row this process wrote is in the set of rows it vouches for: {seen:?}");
}

// ============================ AC71: the old Desktop's list ============================

/// The words a host can store as the reason of a rule's refusal: the fixed ones of `rule_word`, the stop and fence words, and the two of V2-2.
const HOST_WORDS: [&str; 14] = ["void", "not_approved", "stopped", "unfenced", "hour_cap", "given", "item_busy", "folder_busy", "item_gate", "audit_key", "host_stopping", "failed", "agent_off", "agent_ceiling"];

#[test]
fn ac71_the_desktops_list_of_reasons_names_no_word_the_host_cannot_send_and_shows_a_line_for_each_word_it_knows() {
    let text = std::fs::read_to_string(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../src/lib/columnRules.ts")).unwrap();
    let list = text.split("const REASONS").nth(1).and_then(|t| t.split("];").next()).expect("the list of reasons");
    let known: Vec<&str> = list.split('"').skip(1).step_by(2).collect();
    assert!(known.len() >= 12, "the list was read: {known:?}");
    for w in &known {
        assert!(HOST_WORDS.contains(w), "the Desktop lists {w}, which the host never sends");
    }
    // a word the host sends and the Desktop does not list reads as `failed` (the generic line): the fallback stays
    // (only what the AC needs, not the source text of the function: its shape may change)
    let as_reason = text.split("asReason").nth(1).and_then(|t| t.lines().next()).unwrap_or_default();
    assert!(as_reason.contains("REASONS") && as_reason.contains("\"failed\""), "the generic line is kept for an unknown word: {as_reason}");
    // V2-2 changes nothing under src/, so today neither new word is listed; when a later step lists one, it must also have a line of its own
    for w in [crate::host::store::RULE_AGENT_OFF, crate::host::store::RULE_AGENT_CEILING] {
        if known.contains(&w) {
            assert!(text.contains(&format!("case \"{w}\"")), "{w} is listed without a line");
        }
    }
}

// ============================ V3-2 (IKE-351): what each agent runs now ============================

/// A lần chạy written by SQL on a Task of its own: started at `at`, and ended at `at` too when `observed` is an ended word.
fn ran(r: &Rig, id: &str, agent: Option<&str>, observed: &str, at: &str) {
    let c = r.t.store.conn_for_tests();
    c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-' || ?1, 't', 'p', '/', 'running', 'running', ?2, ?2)", [id, at]).unwrap();
    let ended = matches!(observed, "exited" | "lost").then_some(at);
    c.execute(
        "INSERT INTO executions (id, task_id, attempt, session, desired, observed, started_at, ended_at, agent_id) VALUES (?1, 'tk-' || ?1, 1, 'run:' || ?1, 'running', ?2, ?3, ?4, ?5)",
        rusqlite::params![id, observed, at, ended, agent],
    )
    .unwrap();
}

fn set(r: &Rig, table: &str, id: &str, column: &str, value: impl rusqlite::ToSql) {
    let key = if table == "agent_defs" { "role_id" } else { "id" };
    assert_eq!(r.t.store.conn_for_tests().execute(&format!("UPDATE {table} SET {column} = ?2 WHERE {key} = ?1"), rusqlite::params![id, value]).unwrap(), 1);
}

fn forget_runs(r: &Rig) {
    r.t.store.conn_for_tests().execute_batch("DELETE FROM executions; DELETE FROM tasks;").unwrap();
}

fn activity(r: &Rig) -> Vec<AgentActivity> {
    r.t.agent_activity(&r.desk).unwrap().agents
}

fn of(r: &Rig, role: &str) -> AgentActivity {
    activity(r).into_iter().find(|a| a.role == role).unwrap_or_else(|| panic!("no entry of {role}"))
}

fn last(ended_at: &str, outcome: Option<AgentLastOutcome>) -> Option<AgentLast> {
    Some(AgentLast { ended_at: ended_at.into(), outcome })
}

/// (AC41, AC42, AC50)
#[test]
fn every_definition_record_has_one_activity_entry_and_a_role_without_one_has_none() {
    let r = rig("act-entries");
    for id in ["po", "old", "bad", "bare"] {
        r.t.role_save(&Role { id: id.into(), name: id.into(), instruction: "x".into(), ..Default::default() }).unwrap();
    }
    save_def(&r, "dev");
    live(&r, "qa");
    live(&r, "po");
    move_to(&r, "po", AgentState::Paused).unwrap();
    save_def(&r, "old");
    set(&r, "agent_defs", "old", "state", "terminated");
    r.t.store.conn_for_tests().execute("DELETE FROM wf_roles WHERE id = 'old'", []).unwrap();
    save_def(&r, "bad");
    set(&r, "agent_defs", "bad", "enforced", "not json");
    set(&r, "agent_defs", "bad", "state", "sleeping");

    let idle = |role: &str| AgentActivity { role: role.into(), now: AgentNowWord::Idle, going: vec![], last: None };
    assert_eq!(activity(&r), ["dev", "qa", "po", "old", "bad"].map(idle), "oldest record first, every state, and no `bare`");

    ran(&r, "ex-1", Some("bad"), "exited", "2026-12-23T01:00:00Z");
    ran(&r, "ex-2", Some("bad"), "running", "2026-12-23T02:00:00Z");
    let bad = of(&r, "bad");
    assert_eq!((bad.now, bad.going.len(), bad.last), (AgentNowWord::Running, 1, last("2026-12-23T01:00:00Z", None)), "a definition that does not parse");
}

/// (AC43)
#[test]
fn the_word_of_an_agent_is_the_strongest_of_its_going_lan_chay() {
    use AgentNowWord::{Running, Starting, Waiting};
    let r = rig("act-word");
    save_def(&r, "dev");
    type Run = (&'static str, Option<&'static str>, AgentNowWord);
    let table: [&[Run]; 10] = [
        &[("starting", None, Starting)],
        &[("starting", Some("waiting"), Starting)],
        &[("running", None, Running)],
        &[("running", Some("running"), Running)],
        &[("running", Some("idle"), Running)],
        &[("running", Some("napping"), Running)],
        &[("running", Some("waiting"), Waiting)],
        &[("starting", None, Starting), ("running", None, Running)],
        &[("running", None, Running), ("running", Some("waiting"), Waiting), ("starting", None, Starting)],
        &[("starting", None, Starting), ("running", Some("waiting"), Waiting)],
    ];
    for runs in table {
        forget_runs(&r);
        for (i, (observed, phase, _)) in runs.iter().enumerate() {
            let id = format!("ex-{i}");
            ran(&r, &id, Some("dev"), observed, &format!("2026-12-23T0{i}:00:00Z"));
            set(&r, "executions", &id, "run_phase", phase);
        }
        let dev = of(&r, "dev");
        assert_eq!(dev.going.iter().map(|g| g.state).collect::<Vec<_>>(), runs.iter().map(|x| x.2).collect::<Vec<_>>(), "{runs:?}");
        assert_eq!(dev.now, runs.iter().map(|x| x.2).max().unwrap(), "{runs:?}");
    }
    assert!(Starting < Running && Running < Waiting && Waiting < AgentNowWord::Unreadable && AgentNowWord::Idle < Starting);
}

/// (AC44, AC46, AC49)
#[test]
fn each_going_lan_chay_is_listed_oldest_first_with_its_ids_and_one_without_an_agent_is_in_no_entry() {
    let r = rig("act-going");
    save_def(&r, "dev");
    save_def(&r, "qa");
    // made newest first: the order is that of the start times
    ran(&r, "ex-new", Some("dev"), "running", "2026-12-23T03:00:00Z");
    ran(&r, "ex-old", Some("dev"), "starting", "2026-12-23T01:00:00Z");
    set(&r, "tasks", "tk-ex-new", "run_id", "wr-1");
    ran(&r, "ex-ended", Some("dev"), "exited", "2026-12-23T04:00:00Z");
    ran(&r, "ex-none", None, "running", "2026-12-23T02:00:00Z");
    ran(&r, "ex-ghost", Some("ghost"), "running", "2026-12-23T02:00:00Z");
    let dev = AgentActivity {
        role: "dev".into(),
        now: AgentNowWord::Running,
        going: vec![
            AgentGoing { execution: "ex-old".into(), task: "tk-ex-old".into(), run: None, started_at: "2026-12-23T01:00:00Z".into(), state: AgentNowWord::Starting },
            AgentGoing { execution: "ex-new".into(), task: "tk-ex-new".into(), run: Some("wr-1".into()), started_at: "2026-12-23T03:00:00Z".into(), state: AgentNowWord::Running },
        ],
        last: last("2026-12-23T04:00:00Z", None),
    };
    assert_eq!(activity(&r), [dev, AgentActivity { role: "qa".into(), now: AgentNowWord::Idle, going: vec![], last: None }]);
}

/// (AC45)
#[test]
fn the_last_result_is_that_of_the_lan_chay_that_ended_latest_with_its_outcome() {
    use AgentLastOutcome::{Cancelled, Failed, LimitReached, Lost, Succeeded};
    let r = rig("act-last");
    save_def(&r, "dev");
    for (observed, outcome, want) in [
        ("exited", Some("succeeded"), Some(Succeeded)),
        ("exited", Some("failed"), Some(Failed)),
        ("exited", Some("cancelled"), Some(Cancelled)),
        ("exited", Some("limit_reached"), Some(LimitReached)),
        ("lost", Some("succeeded"), Some(Lost)),
        ("lost", None, Some(Lost)),
        ("exited", None, None),
        ("exited", Some("melted"), None),
    ] {
        forget_runs(&r);
        ran(&r, "ex-1", Some("dev"), observed, "2026-12-23T01:00:00Z");
        set(&r, "executions", "ex-1", "outcome", outcome);
        assert_eq!(of(&r, "dev").last, last("2026-12-23T01:00:00Z", want), "{observed} {outcome:?}");
    }
    forget_runs(&r);
    // the row made first ended last
    ran(&r, "ex-1", Some("dev"), "exited", "2026-12-23T05:00:00Z");
    ran(&r, "ex-2", Some("dev"), "exited", "2026-12-23T03:00:00Z");
    set(&r, "executions", "ex-1", "outcome", "failed");
    assert_eq!(of(&r, "dev").last, last("2026-12-23T05:00:00Z", Some(Failed)));
    // one with no end time is passed over
    ran(&r, "ex-3", Some("dev"), "exited", "2026-12-23T09:00:00Z");
    set(&r, "executions", "ex-3", "ended_at", None::<String>);
    assert_eq!(of(&r, "dev").last, last("2026-12-23T05:00:00Z", Some(Failed)));
    // the same end time: the newer row
    ran(&r, "ex-4", Some("dev"), "exited", "2026-12-23T05:00:00Z");
    set(&r, "executions", "ex-4", "outcome", "succeeded");
    assert_eq!(of(&r, "dev").last, last("2026-12-23T05:00:00Z", Some(Succeeded)));
}

/// (AC47)
#[test]
fn after_a_restart_of_the_host_a_lan_chay_that_was_going_is_the_last_result_lost() {
    let r = rig("act-restart");
    save_def(&r, "dev");
    ran(&r, "ex-1", Some("dev"), "running", "2026-12-23T01:00:00Z");
    assert_eq!(of(&r, "dev").now, AgentNowWord::Running);
    assert_eq!(r.t.reconcile(), 1);
    let dev = of(&r, "dev");
    assert_eq!((dev.now, dev.going, dev.last.and_then(|l| l.outcome)), (AgentNowWord::Idle, vec![], Some(AgentLastOutcome::Lost)));
}

/// (AC44, AC49): a real step of a workflow, going, ended, then its run deleted.
#[test]
fn a_workflow_step_is_seen_going_then_ended_and_leaves_no_last_result_once_its_run_is_deleted() {
    let (r, _, hold) = rig_rec("act-step");
    live(&r, "dev");
    flow(&r, "w", &[&[("dev", "HOLD-ME")]]);
    let run = begin(&r, "w").unwrap().id;
    let task = step_task(&r, &run, "p00");
    let execution = execution_of(&r, &task.id);
    waiting("the run to be running", || of(&r, "dev").now == AgentNowWord::Running);
    let going = of(&r, "dev").going;
    assert_eq!(going, [AgentGoing { execution: execution.id, task: task.id, run: Some(run.clone()), started_at: execution.started_at, state: AgentNowWord::Running }]);
    release(&hold);
    finished(&r, &run);
    waiting("the lần chạy to end", || of(&r, "dev").going.is_empty());
    let dev = of(&r, "dev");
    assert_eq!((dev.now, dev.last.and_then(|l| l.outcome)), (AgentNowWord::Idle, Some(AgentLastOutcome::Succeeded)));
    r.t.wfrun_delete(&run).unwrap();
    assert_eq!(of(&r, "dev"), AgentActivity { role: "dev".into(), now: AgentNowWord::Idle, going: vec![], last: None });
}

/// (AC48)
#[test]
fn the_last_result_is_looked_for_in_the_newest_500_lan_chay_and_a_going_one_is_listed_at_any_age() {
    let r = rig("act-500");
    save_def(&r, "dev");
    save_def(&r, "qa");
    ran(&r, "ex-going", Some("qa"), "running", "2026-12-23T00:00:00Z");
    ran(&r, "ex-dev", Some("dev"), "exited", "2026-12-23T01:00:00Z");
    // 499 newer ones with no agent: `ex-dev` is the 500th newest
    r.t.store
        .conn_for_tests()
        .execute(
            "INSERT INTO executions (id, task_id, attempt, session, desired, observed, started_at, ended_at) \
             WITH RECURSIVE n(i) AS (SELECT 2 UNION ALL SELECT i + 1 FROM n WHERE i < 500) SELECT 'ex-' || i, 'tk-ex-dev', i, 'run:' || i, 'running', 'exited', 'x', 'x' FROM n",
            [],
        )
        .unwrap();
    assert_eq!(of(&r, "dev").last, last("2026-12-23T01:00:00Z", None), "the 500th newest is looked at");
    ran(&r, "ex-501", None, "exited", "2026-12-23T02:00:00Z");
    assert_eq!(of(&r, "dev").last, None, "the 501st is not");
    assert_eq!((of(&r, "qa").now, of(&r, "qa").going.len()), (AgentNowWord::Running, 1), "a going one older than all of them");
}

/// (AC51)
#[test]
fn a_state_word_the_host_does_not_know_makes_the_agent_unreadable_and_never_idle() {
    let r = rig("act-unknown");
    save_def(&r, "dev");
    save_def(&r, "qa");
    ran(&r, "ex-1", Some("qa"), "running", "2026-12-23T01:00:00Z");
    ran(&r, "ex-2", Some("dev"), "exited", "2026-12-23T01:00:00Z");
    ran(&r, "ex-3", Some("dev"), "hibernating", "2026-12-23T02:00:00Z");
    let (dev, qa) = (of(&r, "dev"), of(&r, "qa"));
    assert_eq!((dev.now, dev.going.len(), dev.going.first().map(|g| g.state)), (AgentNowWord::Unreadable, 1, Some(AgentNowWord::Unreadable)), "alone");
    assert_eq!(dev.last, last("2026-12-23T01:00:00Z", None), "the last result is still answered");
    ran(&r, "ex-4", Some("dev"), "running", "2026-12-23T03:00:00Z");
    set(&r, "executions", "ex-4", "run_phase", "waiting");
    assert_eq!(of(&r, "dev").now, AgentNowWord::Unreadable, "it wins over waiting");
    assert_eq!(of(&r, "qa"), qa, "the other entries are as without it");
}

/// (AC52)
#[test]
fn a_store_that_cannot_be_read_is_an_error_and_never_an_empty_or_idle_list() {
    let r = rig("act-broken");
    save_def(&r, "dev");
    ran(&r, "ex-1", Some("dev"), "running", "2026-12-23T01:00:00Z");
    let sql = |s: &str| r.t.store.conn_for_tests().execute_batch(s).unwrap();
    for table in ["agent_defs", "executions", "tasks"] {
        sql(&format!("ALTER TABLE {table} RENAME TO gone"));
        assert_eq!(r.t.agent_activity(&r.desk).map_err(|e| e.code), Err(ErrorCode::Internal), "{table}");
        sql(&format!("ALTER TABLE gone RENAME TO {table}"));
    }
    // a value that is not text where the state word is
    sql("UPDATE executions SET observed = x'00ff'");
    assert_eq!(r.t.agent_activity(&r.desk).map_err(|e| e.code), Err(ErrorCode::Internal));
}

/// (AC53)
#[test]
fn the_activity_answer_holds_no_text_folder_or_cost_of_a_run() {
    let r = rig("act-secret");
    save_def(&r, "dev");
    set(&r, "agent_defs", "dev", "stored", r#"{"memory":"CANARY-note"}"#);
    for (id, observed) in [("ex-1", "running"), ("ex-2", "exited")] {
        ran(&r, id, Some("dev"), observed, "2026-12-23T01:00:00Z");
        for column in ["title", "prompt", "cwd", "repo"] {
            set(&r, "tasks", &format!("tk-{id}"), column, format!("CANARY-{column}"));
        }
        for column in ["result", "failure", "denied", "runtime_session", "claude_session", "limit_kind"] {
            set(&r, "executions", id, column, format!("CANARY-{column}"));
        }
        set(&r, "executions", id, "cost_usd", 4242.4242);
        set(&r, "executions", id, "session", format!("CANARY-session-{id}"));
    }
    let answer = serde_json::to_string(&r.t.agent_activity(&r.desk).unwrap()).unwrap();
    assert!(answer.contains("ex-1") && answer.contains("2026-12-23T01:00:00Z"), "the runs are in it: {answer}");
    assert!(!answer.contains("CANARY") && !answer.contains("4242"), "{answer}");
}

/// (AC54)
#[test]
fn reading_the_activity_writes_no_event_no_audit_row_and_changes_no_row() {
    let r = rig("act-reads");
    live(&r, "dev");
    ran(&r, "ex-1", Some("dev"), "running", "2026-12-23T01:00:00Z");
    ran(&r, "ex-2", Some("dev"), "hibernating", "2026-12-23T01:00:00Z");
    let now = || (r.log.tail(0, 5000).len(), r.t.store.audit_rows().unwrap().len(), r.t.store.conn_for_tests().total_changes());
    let before = now();
    activity(&r);
    assert_eq!(now(), before);
}

/// (AC55): the method, behind the role table.
#[test]
fn only_an_accepted_desktop_is_answered_the_activity() {
    let r = rig("act-who");
    save_def(&r, "dev");
    for by in [ItemDecider::raw("desktop", &"0".repeat(64)), ItemDecider::raw("rule", "x"), ItemDecider::raw("", "")] {
        assert_eq!(r.t.agent_activity(&by).map_err(|e| e.code), Err(ErrorCode::Forbidden), "{} {}", by.by(), by.id());
    }
}

/// (AC66 a)
#[test]
fn the_activity_read_runs_as_many_statements_for_96_records_as_for_1() {
    use rusqlite::trace::{TraceEvent, TraceEventCodes};
    thread_local! { static SEEN: std::cell::Cell<usize> = const { std::cell::Cell::new(0) } }
    fn count_one(e: TraceEvent<'_>) {
        if let TraceEvent::Stmt(..) = e {
            SEEN.with(|n| n.set(n.get() + 1));
        }
    }
    let r = rig("act-statements");
    let add = |i: usize| {
        let c = r.t.store.conn_for_tests();
        c.execute("INSERT INTO agent_defs (role_id, version, state, enforced, stored, created_at, updated_at) VALUES (?1, 1, 'draft', '{}', '{}', 'x', 'x')", [format!("a{i}")]).unwrap();
        drop(c);
        ran(&r, &format!("ex-{i}-a"), Some(&format!("a{i}")), "running", "2026-12-23T01:00:00Z");
        ran(&r, &format!("ex-{i}-b"), Some(&format!("a{i}")), "exited", "2026-12-23T01:00:00Z");
    };
    let statements = |records: usize| {
        r.t.store.conn_for_tests().trace_v2(TraceEventCodes::SQLITE_TRACE_STMT, Some(count_one));
        SEEN.with(|n| n.set(0));
        assert_eq!(r.t.store.agent_activity().unwrap().len(), records);
        let seen = SEEN.with(|n| n.get());
        r.t.store.conn_for_tests().trace_v2(TraceEventCodes::empty(), None);
        seen
    };
    add(0);
    let one = statements(1);
    (1..96).for_each(add);
    assert_eq!((statements(96), one > 0), (one, true));
}

/// (AC66 b): a search for `agent_id` in every row walks every result; the read must not. The work is counted by SQLite, not timed: the
/// pages it took, from its cache or from the file (on a loaded machine two short times met).
#[test]
fn the_activity_read_does_not_walk_every_result_of_the_history() {
    let r = rig("act-cost");
    save_def(&r, "dev");
    {
        let c = r.t.store.conn_for_tests();
        c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk', 't', 'p', '/', 'running', 'exited', 'x', 'x')", []).unwrap();
        c.execute(
            "INSERT INTO executions (id, task_id, attempt, session, desired, observed, started_at, ended_at, result, outcome, agent_id) \
             WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000) \
             SELECT 'ex-' || i, 'tk', i, 'run:' || i, 'running', 'exited', 'x', 'x', hex(zeroblob(8192)), 'succeeded', 'dev' FROM n",
            [],
        )
        .unwrap();
    }
    let pages = |work: &dyn Fn()| {
        let taken = || {
            let c = r.t.store.conn_for_tests();
            [rusqlite::ffi::SQLITE_DBSTATUS_CACHE_HIT, rusqlite::ffi::SQLITE_DBSTATUS_CACHE_MISS]
                .into_iter()
                .map(|what| {
                    let (mut now, mut high) = (0, 0);
                    // SAFETY: the handle is of the connection this guard holds, and both pointers are to locals
                    assert_eq!(unsafe { rusqlite::ffi::sqlite3_db_status(c.handle(), what, &mut now, &mut high, 0) }, rusqlite::ffi::SQLITE_OK);
                    now
                })
                .sum::<i32>()
        };
        let before = taken();
        work();
        taken() - before
    };
    let read = pages(&|| assert_eq!(r.t.store.agent_activity().unwrap()[0].last.as_ref().and_then(|l| l.outcome), Some(AgentLastOutcome::Succeeded)));
    let walk = pages(&|| {
        let n: i64 = r.t.store.conn_for_tests().query_row("SELECT COUNT(*) FROM executions WHERE agent_id = 'nobody'", [], |x| x.get(0)).unwrap();
        assert_eq!(n, 0);
    });
    println!("activity read {read} pages, full walk {walk} pages");
    assert!(read > 0 && read * 2 < walk, "activity read {read} pages, full walk {walk} pages");
}
