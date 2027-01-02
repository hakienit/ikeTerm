//! The condition of a stage in a run (V5-6; docs/v5-run-canvas-spec.md 16.6): what each fact reads, what a passed-over stage leaves, and what
//! a run does when there is nothing to judge.

use super::*;
use crate::host_proto::{CheckIs, CheckRunArgs, Condition, ConditionResult, CountIs, FindingSeverity, StageIs};
use super::super::items::test_desktop;

fn when(mut s: Stage, condition: Condition) -> Stage {
    s.condition = Some(condition);
    s
}

/// One step, of `dev`, that answers at once with `summary`.
fn one(id: &str, summary: &str) -> Stage {
    stage(id, Arrangement::Sequence, &[("a", "dev", &ok(summary, json!({})))])
}

/// The graph `wf` with these stages.
fn graph(t: &Tasks, stages: Vec<Stage>) {
    let workflow = Workflow { id: "wf".into(), name: "Flow".into(), description: String::new(), stages, builtin: None };
    t.workflow_put(&WorkflowPut { workflow, roles: vec![], seen: None }, None).unwrap();
}

fn of_stage(stage: &str, is: StageIs) -> Condition {
    Condition::Stage { stage: stage.into(), is }
}

fn found(step: Option<&str>, severity: FindingSeverity, is: CountIs, n: u32) -> Condition {
    Condition::Findings { stage: "s1".into(), step: step.map(Into::into), severity, is, n }
}

fn said(holds: bool, word: &str) -> Option<ConditionResult> {
    Some(ConditionResult { holds, count: None, word: Some(word.into()), missing: false })
}

fn counted(holds: bool, count: u32) -> Option<ConditionResult> {
    Some(ConditionResult { holds, count: Some(count), word: None, missing: false })
}

fn nothing(word: &str) -> Option<ConditionResult> {
    Some(ConditionResult { holds: true, count: None, word: Some(word.into()), missing: true })
}

fn results(t: &Tasks, run: &str) -> Vec<Option<ConditionResult>> {
    t.wfrun_get(run).unwrap().stages.into_iter().map(|s| s.condition).collect()
}

fn stage_of(t: &Tasks, run: &str, id: &str) -> RunStage {
    t.wfrun_get(run).unwrap().stages.into_iter().find(|s| s.id == id).unwrap()
}

/// The pending gate of a stage of the run.
fn stage_gate(t: &Tasks, run: &str, stage: &str) -> Gate {
    let find = || t.gate_list(&GateList { state: Some(GateState::Pending), ..Default::default() }).unwrap().into_iter().find(|g| g.run.as_deref() == Some(run) && g.stage.as_deref() == Some(stage));
    wait_for("the gate of the stage", || find().is_some());
    find().unwrap()
}

fn named(gate: &Gate) -> Vec<&str> {
    gate.passed_over.iter().map(|p| p.name.as_str()).collect()
}

fn approve(t: &Tasks, gate: &Gate) {
    t.gate_decide(&GateDecide { id: gate.id.clone(), approve: true, ..Default::default() }, "desktop").unwrap();
}

fn sql(t: &Tasks, text: &str) {
    t.store.conn_for_tests().execute_batch(text).unwrap();
}

/// Writes over what the step's run answered.
fn answered(t: &Tasks, run: &str, stage: &str, step: &str, text: Option<&str>) {
    let task = task_of(t, run, stage, step).id;
    assert_eq!(t.store.conn_for_tests().execute("UPDATE executions SET result = ?1 WHERE task_id = ?2", rusqlite::params![text, task]).unwrap(), 1);
}

// ---- the fact of a check ----

/// A list approved for `test`, and one row of it that ended with `code` in the repo's folder.
fn pressed(c: &Checked, code: i32) {
    c.codes.lock().unwrap().push_back(code);
    let args = CheckRunArgs { folder: c.repo.to_string_lossy().into(), ..Default::default() };
    c.t.check_run(&args, &test_desktop(&c.d)).unwrap();
    wait_for("the check to end", || c.t.store.check_runs_open().unwrap().is_empty());
}

fn check_is(is: CheckIs) -> Condition {
    Condition::Check { check: "test".into(), is }
}

/// Two stages after a first one, one for each way of the condition on the check `test`.
fn both_ways(c: &Checked, last: Stage) {
    graph(&c.t, vec![one("s1", "first"), when(one("s2", "if passed"), check_is(CheckIs::Passed)), when(one("s3", "if not"), check_is(CheckIs::NotPassed)), last]);
}

#[test]
fn a_condition_on_a_check_reads_what_lets_a_stage_through_and_runs_the_stage_when_there_is_nothing_to_read() {
    type Arrange = fn(&Checked);
    let cases: [(&str, Arrange, Option<ConditionResult>, Option<ConditionResult>); 10] = [
        ("never run", |_| {}, nothing("never"), nothing("never")),
        ("passed", |c| pressed(c, 0), said(true, "passed"), said(false, "passed")),
        ("failed", |c| pressed(c, 1), said(false, "failed"), said(true, "failed")),
        ("out of time", |c| pressed(c, -1), said(false, "timeout"), said(true, "timeout")),
        (
            "out of time, of a command the list has no more",
            |c| {
                pressed(c, -1);
                sql(&c.t, "UPDATE check_runs SET command = 'npm run older'");
            },
            nothing("command"),
            nothing("command"),
        ),
        (
            "a folder that cannot be measured",
            |c| {
                pressed(c, 0);
                std::fs::write(c.repo.join(".git").join("index"), "not an index").unwrap();
            },
            nothing("unmeasured"),
            nothing("unmeasured"),
        ),
        (
            "files changed since",
            |c| {
                pressed(c, 0);
                std::fs::write(c.repo.join("a.txt"), "two\n").unwrap();
            },
            said(false, "content"),
            said(true, "content"),
        ),
        (
            "approval void",
            |c| {
                pressed(c, 0);
                sql(&c.t, "UPDATE check_lists SET fence_void = 'x'");
            },
            nothing("approval"),
            nothing("approval"),
        ),
        (
            "still going",
            |c| {
                c.hold_checks.store(true, Ordering::SeqCst);
                c.t.check_run(&CheckRunArgs { folder: c.repo.to_string_lossy().into(), ..Default::default() }, &test_desktop(&c.d)).unwrap();
                wait_for("the row to run", || c.t.store.check_runs_open().unwrap().iter().any(|r| r.state == "running"));
            },
            nothing("running"),
            nothing("running"),
        ),
        ("a host that runs no checks", |c| c.t.check_work.off.store(true, Ordering::SeqCst), nothing("refused"), nothing("refused")),
    ];
    for (i, (what, arrange, if_passed, if_not)) in cases.into_iter().enumerate() {
        let c = checked(&format!("cond-check-{i}"), &["test"], false);
        arrange(&c);
        let asked = c.rows();
        let events = || c.t.log.tail(0, 2000).iter().filter(|e| e["type"] == "check.asked").count();
        let pressed = events();
        // the last stage holds the run open: a run that is done asks its checks on its own
        let mut wait = one("s4", "x");
        wait.gate = "OK?".into();
        both_ways(&c, wait);
        let r = c.begin("wf", "desktop");
        let gate = stage_gate(&c.t, &r.id, "s4");
        // it reads: a condition asks for no check
        assert_eq!((c.rows(), events()), (asked, pressed), "{what}");
        approve(&c.t, &gate);
        wait_for(&format!("the run to end: {what}"), || run_state(&c.t, &r.id) != WfState::Running);
        assert_eq!(run_state(&c.t, &r.id), WfState::Done, "{what}");
        assert_eq!(results(&c.t, &r.id), [None, if_passed.clone(), if_not.clone(), None], "{what}");
        for (id, result) in [("s2", &if_passed), ("s3", &if_not)] {
            let stage = stage_of(&c.t, &r.id, id);
            let passed_over = !result.as_ref().unwrap().holds;
            assert_eq!((stage.passed_over, stage.state), (passed_over, if passed_over { StepState::Skipped } else { StepState::Succeeded }), "{what} {id}");
        }
    }
}

#[test]
fn what_was_read_for_a_check_is_not_stored_when_the_run_or_the_list_went_on_meanwhile() {
    // the list is withdrawn between the measure and the write: judged again, from what is there
    let c = checked("cond-moved", &["test"], false);
    pressed(&c, 0);
    graph(&c.t, vec![when(one("s1", "first"), check_is(CheckIs::Passed))]);
    let t = c.t.clone();
    *c.t.check_work.hook.lock().unwrap() = Some(("judged", Box::new(move || sql(&t, "UPDATE check_lists SET fence_void = 'x'"))));
    let r = c.begin("wf", "desktop");
    wait_for("the run to end", || run_state(&c.t, &r.id) != WfState::Running);
    assert_eq!(results(&c.t, &r.id), [nothing("approval")]);

    let c = checked("cond-cancelled", &["test"], false);
    graph(&c.t, vec![when(one("s1", "first"), check_is(CheckIs::Passed))]);
    let (t, held) = (c.t.clone(), Arc::new(Mutex::new(String::new())));
    let run = held.clone();
    *c.t.check_work.hook.lock().unwrap() = Some(("judged", Box::new(move || {
        wait_for("the run's id", || !run.lock().unwrap().is_empty());
        let id = run.lock().unwrap().clone();
        t.wfrun_cancel(&id).unwrap();
    })));
    let r = c.begin("wf", "desktop");
    *held.lock().unwrap() = r.id.clone();
    wait_for("the run to be cancelled", || run_state(&c.t, &r.id) == WfState::Cancelled);
    wait_for("nothing to be owed", || no_pass_is_owed(&c.t, &r.id));
    assert_eq!(results(&c.t, &r.id), [None]);

    // a rule's run that a Việc adopted is not ended by the stop: it waits, and nothing is judged until the re-arm
    let c = checked("cond-stopped", &["test"], false);
    graph(&c.t, vec![when(one("s1", "first"), check_is(CheckIs::Passed))]);
    let (t, d, held) = (c.t.clone(), c.d.clone(), Arc::new(Mutex::new(String::new())));
    let task = held.clone();
    *c.t.check_work.hook.lock().unwrap() = Some(("judged", Box::new(move || {
        wait_for("the run's task", || !task.lock().unwrap().is_empty());
        let id = task.lock().unwrap().clone();
        link_to_item(&t, &d, &id);
        t.automatic_stop_and_wait(&Stopper::Desktop).unwrap();
    })));
    let r = c.begin("wf", "rule:x");
    *held.lock().unwrap() = r.task_id.clone();
    wait_for("the job to be over", || c.t.check_work.hook.lock().unwrap().is_none() && c.t.check_work.stages.lock().unwrap().is_empty());
    assert_eq!((results(&c.t, &r.id), run_state(&c.t, &r.id)), (vec![None], WfState::Running), "nothing is judged under the stop");
    c.t.automatic_rearm("desktop").unwrap();
    wait_for("the run to end", || run_state(&c.t, &r.id) == WfState::Done);
    assert_eq!(results(&c.t, &r.id), [nothing("never")]);
}

#[test]
fn a_result_the_store_does_not_take_passes_nothing_over_and_is_judged_again() {
    let c = checked("cond-job-store", &["test"], false);
    graph(&c.t, vec![when(one("s1", "first"), check_is(CheckIs::Passed))]);
    let t = c.t.clone();
    *c.t.check_work.hook.lock().unwrap() = Some(("judged", Box::new(move || sql(&t, "CREATE TRIGGER no_write BEFORE UPDATE OF condition ON wf_run_stages BEGIN SELECT RAISE(ABORT, 'no'); END"))));
    let r = c.begin("wf", "desktop");
    wait_for("the job to be over", || c.t.check_work.hook.lock().unwrap().is_none() && c.t.check_work.stages.lock().unwrap().is_empty());
    assert_eq!((results(&c.t, &r.id), stage_of(&c.t, &r.id, "s1").state), (vec![None], StepState::Pending));
    sql(&c.t, "DROP TRIGGER no_write");
    wait_for("the run to end", || run_state(&c.t, &r.id) == WfState::Done);
    assert_eq!(results(&c.t, &r.id), [nothing("never")]);
}

// ---- passed over ----

#[test]
fn a_passed_over_stage_fails_nothing_wherever_it_stands() {
    // `x`: the stage's condition is false, since the check did not pass
    for (i, shape) in ["x..", ".x.", "..x", "x..x", ".xx.", "xxx"].into_iter().enumerate() {
        let c = checked(&format!("cond-shape-{i}"), &["test"], false);
        pressed(&c, 1);
        let stages = shape.chars().enumerate().map(|(n, x)| {
            let id = format!("s{}", n + 1);
            let mut s = stage(&id, Arrangement::Parallel, &[("a", "dev", "work {{prev}}"), ("b", "dev", "more work {{prev}}")]);
            if x == 'x' {
                s.condition = Some(check_is(CheckIs::Passed));
                s.fix_loop = Some(FixLoop { fixer: "fixer".into(), max: 1 });
            }
            s
        });
        graph(&c.t, stages.collect());
        let r = c.begin("wf", "desktop");
        wait_for(&format!("the run to end: {shape}"), || run_state(&c.t, &r.id) != WfState::Running);
        let run = c.t.wfrun_get(&r.id).unwrap();
        assert_eq!(run.state, WfState::Done, "{shape}");
        for (s, x) in run.stages.iter().zip(shape.chars()) {
            let want = if x == 'x' { (StepState::Skipped, true) } else { (StepState::Succeeded, false) };
            assert_eq!((s.state, s.passed_over), want, "{shape} {}", s.id);
            assert!(s.steps.iter().all(|p| p.state == want.0), "{shape} {}", s.id);
        }
        let done = run.progress.unwrap();
        assert_eq!((done.done, done.total), (shape.len() as u32, shape.len() as u32), "{shape}");
        assert_eq!(c.step_runs(), 2 * shape.matches('.').count(), "{shape}");
        if let Some(first) = shape.find('.') {
            let seen = c.seen.lock().unwrap();
            let of_first = &seen[0].prompt;
            assert!(first == 0 || of_first.contains("(nothing: this is the first stage)"), "{shape}: {of_first}");
        }
        // every node of a passed-over stage says the one reason, the loop's too
        let nodes = c.t.wfrun_nodes(&r.id).unwrap();
        for n in &nodes.nodes {
            let over = run.stages.iter().any(|s| s.id == n.stage && s.passed_over);
            assert_eq!((n.state.as_str(), n.why.as_deref()), if over { ("skipped", Some("condition")) } else { ("succeeded", None) }, "{shape} {}", n.id);
        }
        assert_eq!(nodes.conditions.iter().map(|c| (c.stage.clone(), c.result.clone())).collect::<Vec<_>>(), run.stages.iter().filter(|s| s.passed_over).map(|s| (s.id.clone(), said(false, "failed"))).collect::<Vec<_>>(), "{shape}");
        // what a client from before reads of such a stage: skipped, with the note
        #[derive(serde::Deserialize)]
        struct OldStage {
            state: StepState,
            note: Option<String>,
        }
        for s in run.stages.iter().filter(|s| s.passed_over) {
            let wire = serde_json::to_value(s).unwrap();
            assert_eq!(wire["passedOver"], json!(true));
            assert!(wire.get("condition").is_none());
            let old: OldStage = serde_json::from_value(wire).unwrap();
            assert_eq!((old.state, old.note.as_deref()), (StepState::Skipped, Some("the condition is not true")));
        }
    }
}

#[test]
fn a_stage_after_a_failure_is_skipped_for_the_failure_and_its_condition_is_not_judged() {
    let (t, _, d) = rig("cond-after-failure");
    let failing = stage("s1", Arrangement::Sequence, &[("a", "dev", &script(0, "failed", "no"))]);
    graph(&t, vec![failing, when(one("s2", "x"), of_stage("s1", StageIs::PassedOver))]);
    let r = begin(&t, &d, "wf");
    let run = ended(&t, &r.id);
    assert_eq!(run.state, WfState::Failed);
    let s2 = &run.stages[1];
    assert_eq!((s2.state, s2.passed_over, s2.condition.clone(), s2.note.as_deref()), (StepState::Skipped, false, None, Some("an earlier stage did not go through")));
    let asked = t.wfrun_nodes(&r.id).unwrap().conditions;
    assert_eq!((asked.len(), asked[0].stage.as_str(), asked[0].result.clone()), (1, "s2", None));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn what_stands_before_a_stage_is_the_last_stage_that_ran_for_its_words_and_its_result_gates() {
    let (t, _, d) = flaky("cond-before");
    let no = of_stage("s1", StageIs::PassedOver);
    let asks = |id: &str, role: &str| stage(id, Arrangement::Sequence, &[("a", role, "after: {{prev}}")]);
    let mut by_hand = asks("s5", "ok");
    by_hand.mode = StageMode::Manual;
    graph(&t, vec![asks("s1", "finds"), when(asks("s2", "ok"), no.clone()), when(asks("s3", "ok"), of_stage("s2", StageIs::Ran)), asks("s4", "ok"), by_hand, when(asks("s6", "ok"), no), asks("s7", "ok")]);
    // each step's result is a gate of its own
    let grant = Grant { gates: vec![GateKind::AfterResult], ..Default::default() };
    let r = t.wfrun_start(&WfRunStart { workflow: "wf".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), grant: Some(grant), ..Default::default() }, "desktop").unwrap();
    let result_of = |stage: &str| {
        wait_for("the step to succeed", || step_of(&t, &r.id, stage, "a").state == StepState::Succeeded);
        open_gate(&t, &task_of(&t, &r.id, stage, "a").id)
    };
    let prompt = |stage: &str| task_of(&t, &r.id, stage, "a").prompt;

    // a result that waits comes before the condition of the next stage
    let gate = result_of("s1");
    drop(t.sched.lock().unwrap());
    assert_eq!((stage_of(&t, &r.id, "s2").condition, stage_of(&t, &r.id, "s2").state), (None, StepState::Pending));
    assert!(gate.passed_over.is_empty());
    approve(&t, &gate);
    // no stage here has a gate of its own, and the approval of a result does not end the search (16.7)
    let fourth = result_of("s4");
    assert_eq!(named(&fourth), ["Stage s2", "Stage s3"]);
    approve(&t, &fourth);
    assert_eq!(results(&t, &r.id)[1..3], [said(false, "ran"), said(false, "passed_over")]);
    assert!(prompt("s4").contains("Summary: looked"), "after two passed-over stages: {}", prompt("s4"));
    wait_for("the manual stage", || stage_of(&t, &r.id, "s5").state == StepState::Running);
    t.wfrun_stage_done(&WfStageDone { id: r.id.clone(), stage: "s5".into(), ok: true, note: Some("HANDWORK".into()) }, "desktop").unwrap();
    let seventh = result_of("s7");
    assert_eq!(named(&seventh), ["Stage s2", "Stage s3", "Stage s6"]);
    approve(&t, &seventh);
    assert_eq!(ended(&t, &r.id).state, WfState::Done);
    let last = prompt("s7");
    assert!(last.contains("HANDWORK") && !last.contains("Summary: looked"), "after a manual stage and a passed-over one: {last}");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn an_approval_names_the_stages_passed_over_since_the_approval_before() {
    let (t, _, d) = rig("cond-gates");
    let no = of_stage("s1", StageIs::PassedOver);
    // `s1` reports no finding: a number passes `s2` over, and a plain fact `s4`
    let few = found(None, FindingSeverity::Low, CountIs::AtLeast, 1);
    let gated = |id: &str| {
        let mut s = one(id, id);
        s.gate = "OK?".into();
        s
    };
    graph(&t, vec![one("s1", "s1"), when(one("s2", "s2"), few), gated("s3"), when(one("s4", "s4"), no), gated("s5")]);
    let r = begin(&t, &d, "wf");
    let first = stage_gate(&t, &r.id, "s3");
    assert_eq!(first.passed_over, [PassedOver { name: "Stage s2".into(), reported: true }]);
    approve(&t, &first);
    assert_eq!(stage_gate(&t, &r.id, "s5").passed_over, [PassedOver { name: "Stage s4".into(), reported: false }]);
    let _ = std::fs::remove_dir_all(&d);
}

/// AC69: the approval of a push names them as a stage's own gate does, and a push stage that had nothing to send made no gate, so it hides
/// none of them.
#[cfg(unix)]
#[test]
fn a_push_approval_names_what_was_passed_over_and_a_push_with_nothing_to_send_does_not_end_the_search() {
    let repo = crate::git::review::tests::Repo::new("cond-push");
    repo.stub_gh();
    let (t, _, d) = rig("cond-push");
    let no = of_stage("s0", StageIs::PassedOver);
    let sends = |id: &str| {
        let mut s = one(id, id);
        s.push = true;
        s
    };
    let mut by_hand = one("s3", "x");
    by_hand.mode = StageMode::Manual;
    let mut last = one("s7", "x");
    last.gate = "OK?".into();
    graph(&t, vec![one("s0", "x"), when(one("s1", "x"), no.clone()), sends("s2"), by_hand, when(one("s4", "x"), no.clone()), sends("s5"), when(one("s6", "x"), no), last]);
    let r = t.wfrun_start(&WfRunStart { workflow: "wf".into(), task: "t".into(), cwd: repo.work.clone(), runtime: Some("fake".into()), ..Default::default() }, "desktop").unwrap();
    // the first push stage is over with no approval; then there is something to send
    wait_for("the manual stage", || stage_of(&t, &r.id, "s3").state == StepState::Running);
    assert!(t.gate_list(&GateList::default()).unwrap().is_empty());
    std::fs::write(repo.path().join("c.txt"), "new\n").unwrap();
    t.wfrun_stage_done(&WfStageDone { id: r.id.clone(), stage: "s3".into(), ok: true, note: None }, "desktop").unwrap();
    let push = stage_gate(&t, &r.id, "s5");
    assert!(push.push.is_some());
    assert_eq!(named(&push), ["Stage s1", "Stage s4"]);
    t.gate_decide(&GateDecide { id: push.id, approve: false, ..Default::default() }, "desktop").unwrap();
    assert_eq!(named(&stage_gate(&t, &r.id, "s7")), ["Stage s6"]);
    let _ = std::fs::remove_dir_all(&d);
}

// ---- findings ----

/// `s1` with two steps, `s2` with a gate, then one stage for each condition; the run held at that gate, with `s1` over.
fn held(name: &str, a: &[(&str, &str)], b: &[(&str, &str)], conditions: &[Condition]) -> (Arc<Tasks>, Arc<EventLog>, std::path::PathBuf, WorkflowRun, Gate) {
    let (t, log, d) = rig(name);
    let said = |f: &[(&str, &str)]| script(0, "succeeded", &answer("looked", f, json!({})));
    let first = stage("s1", Arrangement::Parallel, &[("a", "dev", &said(a)), ("b", "dev", &said(b))]);
    let mut wait = one("s2", "x");
    wait.gate = "OK?".into();
    let after = conditions.iter().enumerate().map(|(i, c)| when(one(&format!("c{i}"), "x"), c.clone()));
    graph(&t, [first, wait].into_iter().chain(after).collect());
    let r = begin(&t, &d, "wf");
    let gate = stage_gate(&t, &r.id, "s2");
    (t, log, d, r, gate)
}

#[test]
fn findings_of_the_severity_asked_or_graver_are_counted_and_their_words_reach_nothing() {
    use CountIs::{AtLeast, LessThan};
    use FindingSeverity::{Blocker, High, Low, Medium};
    let conditions = [
        found(None, Low, AtLeast, 3),
        found(None, Low, AtLeast, 4),
        found(None, Low, LessThan, 3),
        found(None, Low, LessThan, 4),
        found(None, Medium, AtLeast, 2),
        found(None, Blocker, LessThan, 1),
        found(Some("b"), High, AtLeast, 1),
        found(Some("b"), Medium, AtLeast, 1),
        of_stage("c1", StageIs::PassedOver),
        of_stage("c0", StageIs::PassedOver),
        of_stage("c1", StageIs::Ran),
        Condition::Findings { stage: "c1".into(), step: None, severity: Low, is: LessThan, n: 1 },
    ];
    let want = [
        counted(true, 3),
        counted(false, 3),
        counted(false, 3),
        counted(true, 3),
        counted(true, 2),
        counted(true, 0),
        counted(false, 0),
        counted(true, 1),
        said(true, "passed_over"),
        said(false, "ran"),
        said(false, "passed_over"),
        nothing("passed_over"),
    ];
    let mut stored = vec![];
    for (i, canary) in ["CANARY-ONE", "CANARY-TWO and much longer"].into_iter().enumerate() {
        let (t, log, d, r, gate) = held(&format!("cond-count-{i}"), &[("high", canary), ("low", canary)], &[("medium", canary)], &conditions);
        approve(&t, &gate);
        assert_eq!(ended(&t, &r.id).state, WfState::Done);
        assert_eq!(results(&t, &r.id)[2..], want);
        let column: String = t.store.conn_for_tests().query_row("SELECT group_concat(condition, '') FROM wf_run_stages WHERE run_id = ?1", [&r.id], |q| q.get(0)).unwrap();
        let shown = serde_json::to_string(&t.wfrun_nodes(&r.id).unwrap()).unwrap();
        let events = serde_json::to_string(&log.tail(0, 2000)).unwrap();
        let run = serde_json::to_string(&t.wfrun_get(&r.id).unwrap()).unwrap();
        let gates = serde_json::to_string(&t.gate_list(&GateList::default()).unwrap()).unwrap();
        let record = format!("{:?}", t.store.audit_rows().unwrap());
        // so that the look for the canary there is not a look at nothing
        assert!(record.contains("wfrun.started"), "the record has the run");
        for (what, text) in [("the column", &column), ("the nodes", &shown), ("the events", &events), ("the run", &run), ("the approvals", &gates), ("the record", &record)] {
            assert!(!text.contains("CANARY"), "{what}");
        }
        stored.push(column);
        let _ = std::fs::remove_dir_all(&d);
    }
    assert_eq!(stored[0], stored[1], "the words of a finding change nothing");
}

#[test]
fn a_step_with_no_answer_that_fits_takes_the_number_away_and_is_never_counted_as_none() {
    let all = |is| found(None, FindingSeverity::Low, is, 1);
    let conditions = [all(CountIs::AtLeast), all(CountIs::LessThan), found(Some("a"), FindingSeverity::Low, CountIs::AtLeast, 1)];
    for (i, (text, why)) in [(None, "no_answer"), (Some("  "), "no_answer"), (Some("CANARY, not an answer"), "unfit")].into_iter().enumerate() {
        let (t, _, d, r, gate) = held(&format!("cond-unfit-{i}"), &[("low", "x")], &[], &conditions);
        answered(&t, &r.id, "s1", "b", text);
        approve(&t, &gate);
        assert_eq!(ended(&t, &r.id).state, WfState::Done, "{why}");
        // the step beside it is read on its own
        assert_eq!(results(&t, &r.id)[2..], [nothing(why), nothing(why), counted(true, 1)], "{why}");
        let _ = std::fs::remove_dir_all(&d);
    }
}

#[test]
fn a_store_that_cannot_be_read_decides_nothing_and_a_result_that_is_none_is_not_stored() {
    let condition = found(None, FindingSeverity::Low, CountIs::LessThan, 1);
    let (t, _, d, r, gate) = held("cond-unread", &[], &[], std::slice::from_ref(&condition));
    // the first stage is over, and no pass has come to the next one
    sql(&t, &format!("UPDATE gates SET state = 'approved' WHERE id = '{}'", gate.id));
    t.store.wfstage_set(&r.id, "s2", StepState::Succeeded, None).unwrap();
    sql(&t, "ALTER TABLE executions RENAME TO executions_away");
    t.engine_pass(&r.id);
    let waiting = (results(&t, &r.id)[2].clone(), stage_of(&t, &r.id, "c0").state, run_state(&t, &r.id));
    sql(&t, "ALTER TABLE executions_away RENAME TO executions");
    assert_eq!(waiting, (None, StepState::Pending, WfState::Running));
    let off = ConditionResult { holds: false, count: None, word: Some("never".into()), missing: true };
    let unknown = ConditionResult { holds: false, count: None, word: Some("because I said so".into()), missing: false };
    let both = ConditionResult { holds: true, count: Some(1), word: Some("ran".into()), missing: false };
    for bad in [off, unknown, both] {
        assert!(t.store.wfstage_condition(&r.id, "c0", &bad).is_err(), "{bad:?}");
    }
    // the delayed pass reads it now
    assert_eq!(ended(&t, &r.id).state, WfState::Done);
    assert_eq!(results(&t, &r.id)[2], counted(true, 0));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn only_the_last_round_of_a_stage_is_counted() {
    let (t, _, d) = flaky("cond-round");
    let mut first = stage("s1", Arrangement::Sequence, &[("a", "finds", "look")]);
    first.fix_loop = Some(FixLoop { fixer: "ok".into(), max: 1 });
    graph(&t, vec![first, when(stage("s2", Arrangement::Sequence, &[("a", "ok", "x")]), found(None, FindingSeverity::Low, CountIs::AtLeast, 1))]);
    let r = begin(&t, &d, "wf");
    let run = ended(&t, &r.id);
    assert_eq!((run.state, run.stages[0].round, run.stages[1].passed_over), (WfState::Done, 1, true), "{run:?}");
    assert_eq!(results(&t, &r.id)[1], counted(false, 0));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_stored_text_that_cannot_be_read_does_not_hold_the_run() {
    let condition = found(None, FindingSeverity::Low, CountIs::LessThan, 1);
    for (i, garbled) in ["'x'", "X'00ff'"].into_iter().enumerate() {
        let (t, _, d, r, gate) = held(&format!("cond-garbled-{i}"), &[], &[], std::slice::from_ref(&condition));
        sql(&t, &format!("UPDATE wf_run_stages SET condition = {garbled} WHERE stage = 'c0'"));
        approve(&t, &gate);
        assert_eq!(ended(&t, &r.id).state, WfState::Done, "{garbled}");
        assert_eq!(results(&t, &r.id)[2], counted(true, 0), "{garbled}");
        let _ = std::fs::remove_dir_all(&d);
    }
}

#[test]
fn a_run_that_ends_on_a_passed_over_stage_keeps_what_it_made() {
    let (t, _, d) = rig("cond-trace");
    let first = stage("s1", Arrangement::Sequence, &[("a", "dev", &ok("made", json!({"branch": "b1", "commit": "c1"})))]);
    graph(&t, vec![first, when(one("s2", "x"), of_stage("s1", StageIs::PassedOver))]);
    let r = begin(&t, &d, "wf");
    let run = ended(&t, &r.id);
    assert_eq!((run.state, run.stages[1].passed_over, run.trace.branch.as_deref(), run.trace.commit.as_deref()), (WfState::Done, true, Some("b1"), Some("c1")));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_host_that_starts_again_judges_nothing_it_had_judged() {
    let c = checked("cond-restart", &["test"], false);
    pressed(&c, 0);
    // the rig's runner never answers a task with these words
    let held = stage("s3", Arrangement::Sequence, &[("a", "dev", "an owner's own work")]);
    graph(&c.t, vec![one("s1", "first"), when(one("s2", "x"), of_stage("s1", StageIs::PassedOver)), when(held, check_is(CheckIs::Passed))]);
    let r = c.begin("wf", "desktop");
    wait_for("the step to go", || c.held.lock().unwrap().len() == 1);
    let judged = results(&c.t, &r.id);
    assert_eq!(judged, [None, said(false, "ran"), said(true, "passed")]);
    // the facts are others now
    std::fs::write(c.repo.join("a.txt"), "two\n").unwrap();
    host_ended(&c.t);
    let next = host_over(&c.d, "events2", &c.shared);
    next.reconcile();
    assert_eq!(run_state(&next, &r.id), WfState::Failed);
    next.wfrun_resume(&r.id, "desktop").unwrap();
    wait_for("the step to go again", || c.held.lock().unwrap().len() == 2);
    assert_eq!(results(&next, &r.id), judged);
    assert_eq!((stage_of(&next, &r.id, "s2").passed_over, stage_of(&next, &r.id, "s3").state), (true, StepState::Running));
    next.cancel_all_runs();
}

/// A passed-over stage whose stored result can no longer be read is one to run: not under an approval given further on.
#[test]
fn a_run_does_not_go_on_from_before_an_approval() {
    let (t, seen, d) = flaky("cond-approved");
    let asks = |id: &str, role: &str| stage(id, Arrangement::Sequence, &[("a", role, "do it")]);
    let mut gated = asks("s3", "ok");
    gated.gate = "OK?".into();
    graph(&t, vec![asks("s1", "ok"), when(asks("s2", "ok"), of_stage("s1", StageIs::PassedOver)), gated, asks("s4", "flaky")]);
    let r = begin(&t, &d, "wf");
    approve(&t, &stage_gate(&t, &r.id, "s3"));
    assert_eq!(ended(&t, &r.id).state, WfState::Failed);
    let kept = |text: &str| sql(&t, &format!("UPDATE wf_run_stages SET condition = '{text}' WHERE stage = 's2'"));
    kept("x");
    let refused = t.wfrun_resume(&r.id, "desktop").unwrap_err().message;
    assert_eq!(refused, crate::lang::tr("Lần chạy này không chạy tiếp được: đã có quyết định duyệt ở giai đoạn sau chỗ phải chạy lại. Hãy bắt đầu một lần chạy mới.", "This run cannot go on: a later stage already has a decision. Start a new run."));
    assert_eq!((run_state(&t, &r.id), stage_of(&t, &r.id, "s2").state), (WfState::Failed, StepState::Skipped));
    // read as passed over again, the run goes on from the step that failed
    kept(r#"{"holds":false,"word":"ran"}"#);
    t.wfrun_resume(&r.id, "desktop").unwrap();
    assert_eq!(ended(&t, &r.id).state, WfState::Done);
    assert_eq!(seen.lock().unwrap().len(), 4);

    // a no further on holds the same
    let r = begin(&t, &d, "wf");
    let gate = stage_gate(&t, &r.id, "s3");
    t.gate_decide(&GateDecide { id: gate.id, approve: false, ..Default::default() }, "desktop").unwrap();
    assert_eq!(ended(&t, &r.id).state, WfState::Failed);
    sql(&t, &format!("UPDATE wf_run_stages SET condition = 'x' WHERE stage = 's2' AND run_id = '{}'", r.id));
    assert_eq!(t.wfrun_resume(&r.id, "desktop").unwrap_err().message, refused);
    let _ = std::fs::remove_dir_all(&d);
}

// ---- resume ----

#[test]
fn a_run_that_goes_on_keeps_what_was_judged_and_starts_after_what_was_passed_over() {
    let (t, seen, d) = flaky("cond-resume");
    graph(&t, vec![
        stage("s1", Arrangement::Sequence, &[("a", "finds", "look")]),
        when(stage("s2", Arrangement::Sequence, &[("a", "ok", "never")]), of_stage("s1", StageIs::PassedOver)),
        when(stage("s3", Arrangement::Sequence, &[("a", "flaky", "fix it")]), found(None, FindingSeverity::Low, CountIs::AtLeast, 1)),
    ]);
    let r = begin(&t, &d, "wf");
    assert_eq!(ended(&t, &r.id).state, WfState::Failed);
    let judged = results(&t, &r.id);
    assert_eq!(judged, [None, said(false, "ran"), counted(true, 1)]);
    // the facts are others now
    answered(&t, &r.id, "s1", "a", Some(&answer("clean", &[], json!({}))));
    t.wfrun_resume(&r.id, "desktop").unwrap();
    let run = ended(&t, &r.id);
    assert_eq!(run.state, WfState::Done, "{run:?}");
    assert_eq!(results(&t, &r.id), judged);
    assert_eq!((run.stages[1].passed_over, run.stages[2].state), (true, StepState::Succeeded));
    assert_eq!(seen.lock().unwrap().len(), 3, "the step of s1, and the one of s3 twice");
    let _ = std::fs::remove_dir_all(&d);
}
