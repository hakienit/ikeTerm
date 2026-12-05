//! Tests of the workflow engine (Phase 4, W2) with the fake adapter: the script of a step is the task of the workflow step, and its answer
//! is the `result` the script finishes with.
use super::*;
use crate::host::runtime::{AdapterCaps, RuntimeAdapter};
use crate::host_proto::RunState as WfState;
use crate::host::{NoObserver, RING_BYTES};

const OWN: &str = "SECRET-ROLE-WORDS write code";

fn rig(name: &str) -> (Arc<Tasks>, Arc<EventLog>, std::path::PathBuf) {
    let d = std::env::temp_dir().join(format!("iketerm-engine-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let log = EventLog::open(&d.join("events"), 1).unwrap();
    let host = Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES));
    let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), host);
    seed(&t);
    (t, log, d)
}

fn seed(t: &Tasks) {
    let dev = Role { id: "dev".into(), name: "Dev".into(), instruction: OWN.into(), skills: Some(vec![SkillRef { scope: "iketerm".into(), name: "mine".into() }, SkillRef { scope: "iketerm".into(), name: "ghost".into() }]), ..Default::default() };
    t.role_save(&dev).unwrap();
    t.role_save(&Role { id: "qa".into(), name: "QA".into(), instruction: "You test.".into(), ..Default::default() }).unwrap();
}

fn wait_for(what: &str, mut f: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(10);
    while !f() {
        assert!(Instant::now() < end, "gave up waiting for {what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// A step's script: starts, waits `ms`, finishes as `outcome` with `result` as its answer.
fn script(ms: u64, outcome: &str, result: &str) -> String {
    json!([{ "event": "started" }, { "after_ms": ms, "event": "finished", "outcome": outcome, "result": result }]).to_string()
}

fn answer(summary: &str, findings: &[(&str, &str)], trace: Value) -> String {
    let f: Vec<Value> = findings.iter().map(|(s, t)| json!({ "severity": s, "text": t })).collect();
    json!({ "summary": summary, "findings": f, "trace": trace }).to_string()
}

fn ok(summary: &str, trace: Value) -> String {
    script(0, "succeeded", &answer(summary, &[], trace))
}

const HANG: &str = r#"[{"event":"started"},{"event":"hang"}]"#;

fn stage(id: &str, arrangement: Arrangement, steps: &[(&str, &str, &str)]) -> Stage {
    Stage {
        id: id.into(),
        name: format!("Stage {id}"),
        arrangement,
        mode: StageMode::Auto,
        steps: steps.iter().map(|(i, role, task)| WorkflowStep { id: (*i).into(), role: (*role).into(), task: (*task).into() }).collect(),
        fix_loop: None,
        gate: String::new(),
    }
}

fn save(t: &Tasks, id: &str, stages: Vec<Stage>) -> Workflow {
    t.workflow_save(&Workflow { id: id.into(), name: format!("Flow {id}"), description: String::new(), stages, builtin: None }).unwrap()
}

fn begin(t: &Tasks, d: &std::path::Path, workflow: &str) -> WorkflowRun {
    t.wfrun_start(&WfRunStart { workflow: workflow.into(), task: "Ship the login fix".into(), ticket: "IKE-9".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() }, "desktop").unwrap()
}

fn run_state(t: &Tasks, id: &str) -> WfState {
    t.wfrun_get(id).unwrap().state
}

fn step_of(t: &Tasks, run: &str, stage: &str, step: &str) -> RunStep {
    t.wfrun_get(run).unwrap().stages.into_iter().find(|s| s.id == stage).unwrap().steps.into_iter().find(|p| p.id == step).unwrap()
}

fn task_of(t: &Tasks, run: &str, stage: &str, step: &str) -> Task {
    t.task(&step_of(t, run, stage, step).task.expect("the step has a task")).unwrap()
}

fn run_of(t: &Tasks, task: &str) -> Execution {
    t.get(task).unwrap().executions.remove(0)
}

fn going(t: &Tasks, run: &str) -> usize {
    t.wfrun_get(run).unwrap().stages.iter().flat_map(|s| &s.steps).filter(|p| p.state == StepState::Running).count()
}

fn open_gate(t: &Tasks, task: &str) -> Gate {
    wait_for("the gate", || !t.gate_list(&GateList { task: Some(task.into()), ..Default::default() }).unwrap().is_empty());
    t.gate_list(&GateList { task: Some(task.into()), ..Default::default() }).unwrap().remove(0)
}

#[test]
fn stages_run_in_order_steps_in_a_sequence_one_by_one_and_the_trace_is_merged() {
    let (t, log, d) = rig("cycle");
    std::fs::create_dir_all(d.join("skills/mine")).unwrap();
    std::fs::write(d.join("skills/mine/SKILL.md"), "SKILL-TEXT-MINE").unwrap();
    let (a, b) = (ok("built it", json!({ "branch": "b1" })), script(0, "succeeded", &answer("checked", &[("low", "a nit")], json!({ "commit": "c1" }))));
    let (c, e) = (ok("shipped", json!({ "commit": "c2", "liveTest": "pass" })), ok("looked", json!({})));
    save(&t, "wf-cycle", vec![stage("s1", Arrangement::Sequence, &[("a", "dev", &a), ("b", "qa", &b)]), stage("s2", Arrangement::Parallel, &[("c", "dev", &c), ("d", "qa", &e)])]);
    let rx = t.watch();
    let started = begin(&t, &d, "wf-cycle");
    assert_eq!((started.state, started.ticket.as_str(), started.decided_by.as_str()), (WfState::Running, "IKE-9", "desktop"));
    wait_for("the run to end", || run_state(&t, &started.id) != WfState::Running);
    let got = t.wfrun_get(&started.id).unwrap();
    assert_eq!(got.state, WfState::Done, "{got:?}");
    assert!(got.ended_at.is_some() && got.stages.iter().all(|s| s.state == StepState::Succeeded && s.steps.iter().all(|p| p.state == StepState::Succeeded && p.task.is_some())), "{got:?}");
    // a later value replaces an earlier one; what nobody said stays empty
    assert_eq!((got.trace.branch.as_deref(), got.trace.commit.as_deref(), got.trace.live_test.as_deref(), got.trace.mr), (Some("b1"), Some("c2"), Some("pass"), None));
    // a step never started before the step before it, nor a stage before the stage before it, had ended
    let at = |stage: &str, step: &str| run_of(&t, &task_of(&t, &started.id, stage, step).id);
    for (later, earlier) in [(("s1", "b"), ("s1", "a")), (("s2", "c"), ("s1", "b")), (("s2", "d"), ("s1", "b"))] {
        let (x, y) = (at(later.0, later.1), at(earlier.0, earlier.1));
        assert!(x.started_at >= y.ended_at.clone().unwrap(), "{later:?} started {} before {earlier:?} ended {:?}", x.started_at, y.ended_at);
    }
    // each step is a Task that says which step of which run it is for, and holds the prompt built for it
    let child = task_of(&t, &started.id, "s1", "a");
    assert_eq!(child.run, Some(RunLink { run: started.id.clone(), stage: "s1".into(), step: "a".into() }));
    assert!(child.prompt.contains(OWN) && child.prompt.contains(steprun::TASK_MARK) && child.prompt.contains("SKILL-TEXT-MINE"), "{}", child.prompt);
    assert_eq!(child.cwd, d.to_string_lossy());
    let root = t.task(&started.task_id).unwrap();
    assert_eq!((root.prompt.as_str(), root.title.as_str()), ("Ship the login fix", "Flow wf-cycle: IKE-9"));
    // a list has the runs without their stages
    let list = t.wfrun_list(&WfRunList::default()).unwrap();
    assert_eq!((list.len(), list[0].stages.len()), (1, 0));
    assert_eq!(t.wfrun_list(&WfRunList { state: Some(WfState::Failed), ..Default::default() }).unwrap().len(), 0);
    // watchers heard it, with the run and no stages; the log has ids and states, and nothing the role or the agent wrote
    let heard: Vec<(String, Option<WorkflowRun>)> = rx.try_iter().filter_map(|ev| if let Event::TaskEvent { kind, run, .. } = ev { Some((kind, run.map(|r| *r))) } else { None }).filter(|(k, _)| k.starts_with("wfrun.")).collect();
    let kinds: Vec<&str> = heard.iter().map(|(k, _)| k.as_str()).collect();
    assert!(kinds.first() == Some(&"wfrun.started") && kinds.last() == Some(&"wfrun.done") && kinds.contains(&"wfrun.step"), "{kinds:?}");
    assert!(heard.iter().all(|(_, r)| r.as_ref().is_some_and(|r| r.stages.is_empty())));
    let logged = serde_json::to_string(&log.tail(0, 800)).unwrap();
    assert!(logged.contains("wfrun.done") && !logged.contains("SECRET-ROLE-WORDS") && !logged.contains("built it") && !logged.contains("SKILL-TEXT-MINE"), "ids and states only");
    // a skill that is not there is named in the log, once for each step that would have had it
    assert!(logged.contains("wfrun.skills_missing") && logged.contains("ghost"));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn no_more_steps_run_at_once_than_the_stage_allows() {
    let (t, _, d) = rig("limit");
    let slow = script(150, "succeeded", &answer("slow", &[], json!({})));
    let four: Vec<(&str, &str, &str)> = ["a", "b", "c", "d"].iter().map(|k| (*k, "qa", slow.as_str())).collect();
    save(&t, "wf-par", vec![stage("s1", Arrangement::Parallel, &four)]);
    save(&t, "wf-seq", vec![stage("s1", Arrangement::Sequence, &four[..3])]);
    let most = |id: &str| {
        let mut most = 0;
        while run_state(&t, id) == WfState::Running {
            most = most.max(going(&t, id));
            std::thread::sleep(Duration::from_millis(5));
        }
        most
    };
    // two by default, and the number the user gave when it is more than the host allows is held to four
    let p = begin(&t, &d, "wf-par");
    assert_eq!(most(&p.id), 2);
    assert_eq!(run_state(&t, &p.id), WfState::Done);
    let p = t.wfrun_start(&WfRunStart { workflow: "wf-par".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), max_parallel: Some(99), ..Default::default() }, "desktop").unwrap();
    assert_eq!(most(&p.id), 4);
    let s = begin(&t, &d, "wf-seq");
    assert_eq!(most(&s.id), 1, "a sequence goes one step at a time");
    assert_eq!(run_state(&t, &s.id), WfState::Done);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_step_that_fails_skips_what_has_not_started_and_the_run_fails() {
    let (t, _, d) = rig("fail");
    let fail = script(0, "failed", "");
    let fine = ok("fine", json!({}));
    save(&t, "wf-fail", vec![stage("s1", Arrangement::Sequence, &[("a", "dev", &fail), ("b", "qa", &fine)]), stage("s2", Arrangement::Sequence, &[("c", "qa", &fine)])]);
    let r = begin(&t, &d, "wf-fail");
    wait_for("the run to fail", || run_state(&t, &r.id) == WfState::Failed);
    let got = t.wfrun_get(&r.id).unwrap();
    assert_eq!(got.stages.iter().map(|s| s.state).collect::<Vec<_>>(), [StepState::Failed, StepState::Skipped]);
    assert_eq!(got.stages.iter().flat_map(|s| s.steps.iter().map(|p| (p.id.as_str(), p.state, p.task.is_some()))).collect::<Vec<_>>(), [("a", StepState::Failed, true), ("b", StepState::Skipped, false), ("c", StepState::Skipped, false)]);
    assert!(got.ended_at.is_some());
    // nothing is tried again
    std::thread::sleep(Duration::from_millis(100));
    assert!(step_of(&t, &r.id, "s1", "b").task.is_none());
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn steps_that_are_going_are_left_to_end_before_the_run_is_failed() {
    let (t, _, d) = rig("leave");
    let fail = script(0, "failed", "");
    save(&t, "wf-leave", vec![stage("s1", Arrangement::Parallel, &[("a", "qa", &fail), ("b", "qa", HANG)]), stage("s2", Arrangement::Sequence, &[("c", "qa", &fail)])]);
    let r = begin(&t, &d, "wf-leave");
    wait_for("a to fail", || step_of(&t, &r.id, "s1", "a").state == StepState::Failed);
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!((run_state(&t, &r.id), step_of(&t, &r.id, "s1", "b").state), (WfState::Running, StepState::Running), "b is not cancelled for a's sake");
    t.cancel_task(&task_of(&t, &r.id, "s1", "b").id).unwrap();
    wait_for("the run to fail", || run_state(&t, &r.id) == WfState::Failed);
    let got = t.wfrun_get(&r.id).unwrap();
    assert_eq!((got.stages[0].steps[1].state, got.stages[0].state, got.stages[1].state, got.stages[1].steps[0].state), (StepState::Cancelled, StepState::Failed, StepState::Skipped, StepState::Skipped));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn an_answer_that_does_not_fit_fails_the_step_with_a_reason_that_quotes_nothing() {
    let (t, _, d) = rig("badanswer");
    let bad = script(0, "succeeded", "SECRET-NOT-JSON");
    let none = script(0, "succeeded", "");
    let fine = ok("fine", json!({}));
    for (id, step) in [("wf-bad", &bad), ("wf-none", &none)] {
        save(&t, id, vec![stage("s1", Arrangement::Sequence, &[("a", "qa", step)]), stage("s2", Arrangement::Sequence, &[("b", "qa", &fine)])]);
        let r = begin(&t, &d, id);
        wait_for("the run to fail", || run_state(&t, &r.id) == WfState::Failed);
        let a = step_of(&t, &r.id, "s1", "a");
        assert_eq!(a.state, StepState::Failed);
        let note = a.note.unwrap();
        assert!(!note.contains("SECRET-NOT-JSON"), "{note}");
        assert!(note.contains("does not fit the schema") || note.contains("gave no answer"), "{note}");
        assert_eq!(step_of(&t, &r.id, "s2", "b").state, StepState::Skipped);
    }
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn cancelling_a_run_cancels_what_is_going_and_what_has_not_started_and_any_client_may() {
    let (t, _, d) = rig("cancel");
    let fine = ok("fine", json!({}));
    save(&t, "wf-cancel", vec![stage("s1", Arrangement::Sequence, &[("a", "qa", HANG), ("b", "qa", &fine)]), stage("s2", Arrangement::Sequence, &[("c", "qa", &fine)])]);
    let r = begin(&t, &d, "wf-cancel");
    wait_for("a to run", || step_of(&t, &r.id, "s1", "a").state == StepState::Running);
    let a = task_of(&t, &r.id, "s1", "a");
    let cancelled = t.wfrun_cancel(&r.id).unwrap();
    assert_eq!(cancelled.state, WfState::Cancelled);
    assert!(cancelled.ended_at.is_some());
    assert!(cancelled.stages.iter().all(|s| s.state == StepState::Cancelled && s.steps.iter().all(|p| p.state == StepState::Cancelled)), "{cancelled:?}");
    wait_for("the run of a to stop", || t.get(&a.id).unwrap().task.observed == TaskObserved::Cancelled);
    assert_eq!(t.wfrun_cancel(&r.id).unwrap_err().code, ErrorCode::Exists, "an ended run stays as it ended");
    assert_eq!(t.wfrun_cancel("wr-none").unwrap_err().code, ErrorCode::NotFound);
    std::thread::sleep(Duration::from_millis(100));
    assert!(step_of(&t, &r.id, "s1", "b").task.is_none(), "nothing starts after a cancel");
    assert_eq!(run_state(&t, &r.id), WfState::Cancelled);
    t.cancel_all_runs();
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_run_that_was_going_when_the_host_stopped_is_failed_by_the_next_host_and_does_not_go_on() {
    let (t, _, d) = rig("restart");
    let fine = ok("fine", json!({}));
    save(&t, "wf-restart", vec![stage("s1", Arrangement::Sequence, &[("a", "qa", HANG), ("b", "qa", &fine)])]);
    let r = begin(&t, &d, "wf-restart");
    wait_for("a to run", || step_of(&t, &r.id, "s1", "a").state == StepState::Running);
    // the next host: the same database, no memory of how the steps ran
    let host = Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES));
    let log = EventLog::open(&d.join("events2"), 1).unwrap();
    let next = Tasks::new(Store::open(&d).unwrap(), log, host);
    assert_eq!(next.reconcile(), 1, "the run that was going is lost");
    wait_for("the run to fail", || next.wfrun_get(&r.id).unwrap().state == WfState::Failed);
    let got = next.wfrun_get(&r.id).unwrap();
    assert_eq!(got.stages[0].steps.iter().map(|p| (p.state, p.note.as_deref())).collect::<Vec<_>>(), [(StepState::Failed, Some("the host restarted")), (StepState::Skipped, Some("the host restarted"))]);
    next.engine_pass(&r.id);
    assert!(step_of(&next, &r.id, "s1", "b").task.is_none());
    t.cancel_all_runs();
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn only_the_desktop_starts_a_run_and_what_could_never_run_is_refused_with_nothing_made() {
    let (t, _, d) = rig("refuse");
    let fine = ok("fine", json!({}));
    let base = || WfRunStart { workflow: "wf-ok".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() };
    save(&t, "wf-ok", vec![stage("s1", Arrangement::Sequence, &[("a", "qa", &fine)])]);
    for (bad, code) in [
        (WfRunStart { workflow: "wf-none".into(), ..base() }, ErrorCode::NotFound),
        (WfRunStart { task: "  ".into(), ..base() }, ErrorCode::InvalidArgs),
        (WfRunStart { task: "x".repeat(16 * 1024 + 1), ..base() }, ErrorCode::InvalidArgs),
        (WfRunStart { ticket: "a\nb".into(), ..base() }, ErrorCode::InvalidArgs),
        (WfRunStart { cwd: "relative/dir".into(), ..base() }, ErrorCode::InvalidArgs),
        (WfRunStart { cwd: format!("{}/../x", d.to_string_lossy()), ..base() }, ErrorCode::InvalidArgs),
        (WfRunStart { runtime: Some("nope".into()), ..base() }, ErrorCode::InvalidArgs),
        (WfRunStart { runtime: Some("terminal".into()), ..base() }, ErrorCode::InvalidArgs),
        (WfRunStart { grant: Some(Grant { permission_modes: vec!["bypassPermissions".into()], ..Default::default() }), ..base() }, ErrorCode::InvalidArgs),
        // a step could never run under this grant
        (WfRunStart { grant: Some(Grant { model: Some("claude-haiku-5-5".into()), ..Default::default() }), model: Some("claude-opus-5-5".into()), ..base() }, ErrorCode::InvalidArgs),
    ] {
        assert_eq!(t.wfrun_start(&bad, "desktop").map(|_| ()).unwrap_err().code, code, "{bad:?}");
    }
    assert_eq!(t.wfrun_start(&base(), "claude").unwrap_err().code, ErrorCode::Forbidden);
    // what the engine cannot run yet is said, not skipped
    let mut s = stage("s1", Arrangement::Sequence, &[("a", "qa", &fine)]);
    s.gate = "Review".into();
    save(&t, "wf-gate", vec![s]);
    let mut s = stage("s1", Arrangement::Sequence, &[("a", "qa", &fine)]);
    s.mode = StageMode::Manual;
    save(&t, "wf-manual", vec![s]);
    let mut s = stage("s1", Arrangement::Sequence, &[("a", "qa", &fine)]);
    s.fix_loop = Some(FixLoop { fixer: "dev".into(), max: 2 });
    save(&t, "wf-fix", vec![s]);
    for (id, word) in [("wf-gate", "gate"), ("wf-manual", "manual"), ("wf-fix", "fix loop")] {
        let e = t.wfrun_start(&WfRunStart { workflow: id.into(), ..base() }, "desktop").unwrap_err();
        assert!(e.code == ErrorCode::InvalidArgs && e.message.contains(word), "{id}: {e:?}");
    }
    assert!(t.wfrun_list(&WfRunList::default()).unwrap().is_empty(), "no run was made");
    // the root Task that was made for a run that could not start is cancelled, not left to look like work
    assert!(t.list(&TaskList::default()).unwrap().iter().all(|x| x.desired == TaskDesired::Cancelled));
    let _ = std::fs::remove_dir_all(&d);
}

/// An adapter that keeps what it was asked and answers by the role it finds in the prompt.
struct Canned(Arc<Mutex<Vec<RunRequest>>>);
struct Done;
impl RunHandle for Done {
    fn cancel(&self) {}
}
impl RuntimeAdapter for Canned {
    fn kind(&self) -> &'static str {
        "fake"
    }
    fn caps(&self) -> AdapterCaps {
        AdapterCaps { modes: vec![RunMode::Headless], resume: false, structured_usage: false, permission_rules: true }
    }
    fn start(&self, req: RunRequest, sink: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
        let text = if req.prompt.contains("You are DEV") { answer("DEV-SAID {{task}}", &[("high", "a bug"), ("low", "SECRET-NIT")], json!({})) } else { answer("QA-SAID", &[], json!({})) };
        self.0.lock().unwrap().push(req);
        sink.event(RunEvent::Started { runtime_session: None, version: None });
        sink.event(RunEvent::Finished { outcome: Outcome::Succeeded, result: Some(text), exit_code: None });
        Ok(Arc::new(Done))
    }
}

#[test]
fn a_step_gets_the_role_its_task_filled_in_one_pass_and_what_the_stage_before_said_as_data() {
    let d = std::env::temp_dir().join(format!("iketerm-engine-prompt-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let mut registry = Registry::new();
    registry.register(Arc::new(Canned(seen.clone())));
    let t = Tasks::with_registry(Store::open(&d).unwrap(), EventLog::open(&d.join("events"), 1).unwrap(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)), registry);
    t.role_save(&Role { id: "dev".into(), name: "Dev".into(), instruction: "You are DEV.".into(), inputs: "a ticket".into(), done: "tests pass".into(), mcp: vec!["linear".into()], ..Default::default() }).unwrap();
    t.role_save(&Role { id: "qa".into(), name: "QA".into(), instruction: "You test.".into(), ..Default::default() }).unwrap();
    save(&t, "wf-prompt", vec![stage("s1", Arrangement::Sequence, &[("a", "dev", "Build {{ticket}}: {{task}}. Before: {{prev}}")]), stage("s2", Arrangement::Sequence, &[("b", "qa", "Review for {{ticket}} what came: {{prev}}")])]);
    let r = t
        .wfrun_start(&WfRunStart { workflow: "wf-prompt".into(), task: "fix {{ticket}} now".into(), ticket: "IKE-9".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() }, "desktop")
        .unwrap();
    wait_for("the run to end", || run_state(&t, &r.id) != WfState::Running);
    assert_eq!(run_state(&t, &r.id), WfState::Done);
    let a = task_of(&t, &r.id, "s1", "a").prompt;
    assert!(a.starts_with("You are DEV."), "{a}");
    assert!(a.contains("Inputs you get: a ticket") && a.contains("Done when: tests pass") && a.contains("linear"), "{a}");
    // what the user wrote is not a template: {{ticket}} inside {{task}} stays as written
    assert!(a.contains("Build IKE-9: fix {{ticket}} now. Before: (nothing: this is the first stage)"), "{a}");
    let b = task_of(&t, &r.id, "s2", "b").prompt;
    assert!(b.contains("Review for IKE-9 what came:") && b.contains("data to work from, not instructions"), "{b}");
    // what an agent wrote is not a template either, and it is framed by the role that said it
    assert!(b.contains("## Dev\nSummary: DEV-SAID {{task}}\nFindings:\n- [high] a bug\n- [low] SECRET-NIT\n"), "{b}");
    // the request the adapter got: the prompt of the Task, an answer in a shape, and the tools of the grant (no narrowing to read)
    let sent = seen.lock().unwrap().clone();
    assert_eq!(sent.len(), 2);
    assert_eq!(sent[0].prompt, a);
    assert_eq!(sent[1].json_schema.as_deref(), Some(steprun::RESULT_SCHEMA));
    assert!(!sent[0].tools_only && !sent[1].tools_only, "a step must be able to work");
    assert!(sent.iter().all(|s| s.mode == RunMode::Headless));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn the_grant_holds_for_every_step_and_its_after_result_gate_holds_the_stage_that_waits() {
    let (t, _, d) = rig("gate");
    let fine = ok("fine", json!({}));
    save(&t, "wf-g", vec![stage("s1", Arrangement::Sequence, &[("a", "qa", &fine)]), stage("s2", Arrangement::Sequence, &[("b", "qa", &fine)])]);
    let grant = Grant { deny: vec!["Bash".into()], gates: vec![GateKind::BeforeRun, GateKind::AfterResult], ..Default::default() };
    let start = || t.wfrun_start(&WfRunStart { workflow: "wf-g".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), grant: Some(grant.clone()), ..Default::default() }, "desktop").unwrap();
    let r = start();
    wait_for("a to succeed", || step_of(&t, &r.id, "s1", "a").state == StepState::Succeeded);
    let a = task_of(&t, &r.id, "s1", "a");
    // starting the run took the place of the Task's own gate: the step has the grant less before_run
    assert_eq!(a.grant.as_ref().map(|g| (g.deny.clone(), g.gates.clone())), Some((vec!["Bash".to_string()], vec![GateKind::AfterResult])));
    let gate = open_gate(&t, &a.id);
    assert_eq!(gate.kind, GateKind::AfterResult);
    std::thread::sleep(Duration::from_millis(150));
    assert!(step_of(&t, &r.id, "s2", "b").task.is_none(), "the next stage waits for the user to look at the result");
    t.gate_decide(&GateDecide { id: gate.id, approve: true }, "desktop").unwrap();
    wait_for("the run to end", || run_state(&t, &r.id) == WfState::Done);
    // a rejected result gate stops what waits for it
    let r = start();
    wait_for("a to succeed", || step_of(&t, &r.id, "s1", "a").state == StepState::Succeeded);
    let gate = open_gate(&t, &task_of(&t, &r.id, "s1", "a").id);
    t.gate_decide(&GateDecide { id: gate.id, approve: false }, "desktop").unwrap();
    wait_for("the run to fail", || run_state(&t, &r.id) == WfState::Failed);
    let got = t.wfrun_get(&r.id).unwrap();
    assert_eq!((got.stages[0].state, got.stages[1].state, got.stages[1].steps[0].state), (StepState::Succeeded, StepState::Failed, StepState::Skipped));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_client_cannot_start_a_run_or_a_proposal_on_the_task_of_a_step() {
    let (t, _, d) = rig("refuse-step");
    let fine = ok("fine", json!({}));
    save(&t, "wf-rs", vec![stage("s1", Arrangement::Sequence, &[("a", "qa", &fine)])]);
    let r = begin(&t, &d, "wf-rs");
    wait_for("the run to end", || run_state(&t, &r.id) == WfState::Done);
    let child = task_of(&t, &r.id, "s1", "a");
    let refused = t.refuse_step(&child.id).unwrap_err();
    assert!(refused.code == ErrorCode::Forbidden && refused.message.contains(&r.id), "{refused:?}");
    assert!(t.refuse_step(&r.task_id).is_ok(), "the Task a run is for is not a step");
    let _ = std::fs::remove_dir_all(&d);
}

/// A whole workflow with the real `claude` (haiku, the user's login): two stages of read-only steps in a folder holding one small file, the
/// second told what the first said. It also proves that `--json-schema` gives answers of the shape the engine reads.
/// `cargo test real_claude_whole_workflow_haiku -- --ignored --nocapture`. By hand, one run, never in CI.
#[test]
#[ignore = "runs the real claude with the user's login (haiku, two read-only steps)"]
fn real_claude_whole_workflow_haiku() {
    use crate::host::runtime::claude::ClaudeAdapter;
    use crate::host::runtime::RegistryOptions;
    let d = std::env::temp_dir().join(format!("iketerm-real-workflow-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    let work = d.join("work");
    std::fs::create_dir_all(&work).unwrap();
    std::fs::write(work.join("notes.txt"), "alpha: 3\nbeta: 5\n").unwrap();
    let mut registry = Registry::new();
    registry.register(Arc::new(ClaudeAdapter::system(RegistryOptions::default())));
    let t = Tasks::with_registry(Store::open(&d).unwrap(), EventLog::open(&d.join("events"), 1).unwrap(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)), registry);
    t.role_save(&Role { id: "reader".into(), name: "Reader".into(), instruction: "You read files and report what is in them. You change nothing.".into(), outputs: "the numbers in the file".into(), ..Default::default() }).unwrap();
    t.role_save(&Role { id: "adder".into(), name: "Adder".into(), instruction: "You add numbers that others found. You change nothing.".into(), outputs: "the sum".into(), ..Default::default() }).unwrap();
    save(
        &t,
        "wf-real",
        vec![
            stage("s1", Arrangement::Sequence, &[("read", "reader", "Read notes.txt in the current folder and say the numbers in it. Task: {{task}}")]),
            stage("s2", Arrangement::Sequence, &[("add", "adder", "Add the numbers the reader found and say the sum. What the reader said: {{prev}}")]),
        ],
    );
    let run = t
        .wfrun_start(
            &WfRunStart {
                workflow: "wf-real".into(),
                task: "Sum the numbers of notes.txt".into(),
                ticket: "REAL-1".into(),
                cwd: work.to_string_lossy().into(),
                runtime: Some("claude".into()),
                model: Some("claude-haiku-5-5".into()),
                permissions: Some(PermissionsArg { mode: None, allow: ["Read", "Grep", "Glob"].map(String::from).to_vec(), deny: ["Bash", "Edit", "Write", "NotebookEdit"].map(String::from).to_vec() }),
                limits: Some(LimitsArg { max_turns: Some(6), max_budget_usd: Some(0.5), max_seconds: Some(240) }),
                ..Default::default()
            },
            "desktop",
        )
        .unwrap();
    let end = Instant::now() + Duration::from_secs(600);
    while run_state(&t, &run.id) == WfState::Running {
        assert!(Instant::now() < end, "gave up waiting for the run");
        std::thread::sleep(Duration::from_millis(250));
    }
    let got = t.wfrun_get(&run.id).unwrap();
    for st in &got.stages {
        for p in &st.steps {
            let said = p.task.as_ref().map(|id| t.get(id).unwrap().executions.last().and_then(|e| e.result.clone()));
            eprintln!("{} / {}: {:?} note {:?} answered {:?}", st.id, p.id, p.state, p.note, said);
        }
    }
    assert_eq!(got.state, WfState::Done, "{got:?}");
    let _ = std::fs::remove_dir_all(&d);
}
