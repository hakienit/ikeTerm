//! The table of docs/v5-run-canvas-spec.md 14.5, row by row, on facts written by hand.

use super::*;
use crate::host::graph::graph_of;
use crate::host_proto::{Arrangement, FixLoop, Retry, RetryWait, RunNodesOk, RunStep, Stage, StageCheck, StageMode, Workflow, WorkflowStep};
use StepState::{Cancelled, DefectsLeft, Failed, Pending, Running, Skipped, Succeeded};

#[test]
fn a_line_or_a_push_names_the_node_it_is_about() {
    for (kind, step, manual, want) in [
        ("wfrun.step", Some("a"), false, Some("s:a")),
        ("wfrun.step", Some("a"), true, Some("s:.wait")),
        ("wfrun.step", None, false, None),
        ("wfrun.round", None, false, Some("s:.fix")),
        ("wfrun.skills_missing", Some("a"), false, Some("s:a")),
        ("wfrun.skills_missing", Some(".fix"), false, Some("s:.fix")),
        ("wfrun.skills_missing", Some(".checkfix"), false, Some("s:.checks")),
        ("wfrun.checks_failed", None, false, Some("s:.checks")),
        ("wfrun.done", None, false, None),
        ("wfrun.resumed", None, false, None),
    ] {
        assert_eq!(node_at(kind, "s", step, manual).as_deref(), want, "{kind} {step:?}");
    }
}

fn stage(id: &str, arrangement: Arrangement, steps: &[&str]) -> Stage {
    Stage {
        condition: None,
        id: id.into(),
        name: id.into(),
        arrangement,
        mode: StageMode::Auto,
        steps: steps.iter().map(|s| WorkflowStep { retry: None, id: (*s).into(), role: "dev".into(), task: "words of the task".into() }).collect(),
        checks: Default::default(),
        fix_loop: None,
        gate: String::new(),
        push: false,
    }
}

fn graph(stages: Vec<Stage>) -> Graph {
    graph_of(&Workflow { id: "w".into(), name: "W".into(), description: String::new(), stages, builtin: None })
}

/// Two branches, a loop, checks and an approval.
fn full() -> Graph {
    let mut s = stage("s", Arrangement::Parallel, &["a", "b"]);
    s.fix_loop = Some(FixLoop { fixer: "fix".into(), max: 3 });
    s.checks = vec!["lint".into()];
    s.gate = "Go on?".into();
    graph(vec![s])
}

fn run_stage(state: StepState, steps: &[(&str, StepState)]) -> RunStage {
    RunStage {
        condition: None,
        passed_over: false,
        id: "s".into(),
        name: "s".into(),
        state,
        round: 0,
        manual: false,
        note: None,
        steps: steps.iter().map(|(id, state)| RunStep { id: (*id).into(), role: "dev".into(), task: None, state: *state, note: None, retry: None }).collect(),
        loop_tasks: vec![],
        checks: vec![],
        check_fixes: vec![],
    }
}

fn facts(stage: RunStage) -> Facts {
    Facts { stages: vec![stage], gates: vec![], tasks: vec![] }
}

fn gate(state: GateState) -> GateFacts {
    GateFacts {
        id: "gt".into(),
        kind: GateKind::Stage,
        state,
        task: "root".into(),
        stage: Some("s".into()),
        created_at: "2026-01-01T00:00:00Z".into(),
        decided_at: None,
        decided_by: None,
        pushed: false,
        push_failed: false,
    }
}

fn passed_checks() -> Vec<StageCheck> {
    vec![StageCheck { name: "lint".into(), state: "passed".into(), id: None, exit_code: None, flagged: vec![], fenced: None }]
}

/// Each node as `id state` or `id state why`, without the stage.
fn shown(g: &Graph, f: &Facts) -> Vec<String> {
    views(g, f).iter().map(|n| format!("{} {}{}", n.id.split(':').nth(1).unwrap(), n.state, n.why.as_ref().map(|w| format!(" {w}")).unwrap_or_default())).collect()
}

fn line(text: &str) -> Vec<String> {
    text.split(", ").map(str::to_owned).collect()
}

#[test]
fn the_nodes_of_a_stage_follow_the_table_of_states() {
    let g = full();
    let both = |a, b| [("a", a), ("b", b)];
    let done = both(Succeeded, Succeeded);
    let case = |f: Facts, want: &str| assert_eq!(shown(&g, &f), line(want));
    case(facts(run_stage(Pending, &both(Pending, Pending))), ".fork pending, a pending, b pending, .join pending, .fix pending, .checks pending, .gate pending");
    case(facts(run_stage(Running, &both(Running, Pending))), ".fork succeeded, a running, b pending, .join pending, .fix pending, .checks pending, .gate pending");
    let mut again = run_stage(Running, &both(Pending, Pending));
    again.round = 1;
    case(facts(again), ".fork succeeded, a pending, b pending, .join pending, .fix running, .checks pending, .gate pending");
    let fixing = run_stage(Running, &done);
    let mut fixing = facts(fixing);
    fixing.tasks = vec![TaskFacts { id: "t".into(), stage: "s".into(), step: ".fix".into(), round: 0, tries: vec![] }];
    case(fixing, ".fork succeeded, a succeeded, b succeeded, .join succeeded, .fix running, .checks pending, .gate pending");
    case(facts(run_stage(Running, &done)), ".fork succeeded, a succeeded, b succeeded, .join succeeded, .fix succeeded, .checks running, .gate pending");
    let mut asked = run_stage(Running, &done);
    asked.checks = passed_checks();
    let mut waits = facts(asked.clone());
    waits.gates = vec![gate(GateState::Pending)];
    case(waits, ".fork succeeded, a succeeded, b succeeded, .join succeeded, .fix succeeded, .checks succeeded, .gate waiting");
    asked.state = Failed;
    asked.note = Some(GATE_REJECTED.into());
    let mut no = facts(asked.clone());
    no.gates = vec![gate(GateState::Rejected)];
    case(no, ".fork succeeded, a succeeded, b succeeded, .join succeeded, .fix succeeded, .checks succeeded, .gate failed rejected");
    asked.note = Some(RESTARTED.into());
    let mut lost = facts(asked);
    lost.gates = vec![GateFacts { decided_by: Some("host".into()), ..gate(GateState::Rejected) }];
    case(lost, ".fork succeeded, a succeeded, b succeeded, .join succeeded, .fix succeeded, .checks succeeded, .gate failed restarted");
    let mut broken = run_stage(Failed, &both(Failed, Succeeded));
    broken.steps[0].note = Some(RESTARTED.into());
    // the host puts its note on the stage too (`lose_run`)
    broken.note = Some(RESTARTED.into());
    case(facts(broken), ".fork succeeded, a failed restarted, b succeeded, .join skipped before, .fix skipped before, .checks skipped before, .gate skipped before");
    case(facts(run_stage(Failed, &done)), ".fork succeeded, a succeeded, b succeeded, .join succeeded, .fix failed, .checks skipped before, .gate skipped before");
    case(facts(run_stage(DefectsLeft, &done)), ".fork succeeded, a succeeded, b succeeded, .join succeeded, .fix defects_left, .checks skipped before, .gate skipped before");
    let mut not_reached = run_stage(Skipped, &both(Skipped, Skipped));
    not_reached.note = Some(GATE_BEFORE_REJECTED.into());
    not_reached.steps.iter_mut().for_each(|p| p.note = Some(GATE_BEFORE_REJECTED.into()));
    case(facts(not_reached), ".fork skipped gate_before, a skipped gate_before, b skipped gate_before, .join skipped gate_before, .fix skipped gate_before, .checks skipped gate_before, .gate skipped gate_before");
    case(facts(run_stage(Cancelled, &both(Cancelled, Cancelled))), ".fork cancelled, a cancelled, b cancelled, .join cancelled, .fix cancelled, .checks cancelled, .gate cancelled");
    case(facts(run_stage(Succeeded, &done)), ".fork succeeded, a succeeded, b succeeded, .join succeeded, .fix succeeded, .checks succeeded, .gate succeeded");
    case(Facts { stages: vec![], gates: vec![], tasks: vec![] }, ".fork pending, a pending, b pending, .join pending, .fix pending, .checks pending, .gate pending");
}

#[test]
fn a_push_a_manual_stage_and_a_held_result_have_their_own_words() {
    let mut s = stage("s", Arrangement::Sequence, &["a"]);
    s.push = true;
    let g = graph(vec![s.clone()]);
    let case = |g: &Graph, f: Facts, want: &str| assert_eq!(shown(g, &f), line(want));
    let at = |state, note: Option<&str>, gates| {
        let mut r = run_stage(state, &[("a", Succeeded)]);
        r.note = note.map(Into::into);
        Facts { gates, ..facts(r) }
    };
    case(&g, at(Running, None, vec![]), "a succeeded, .push running");
    case(&g, at(Running, None, vec![gate(GateState::Pending)]), "a succeeded, .push waiting");
    case(&g, at(Running, None, vec![GateFacts { push_failed: true, ..gate(GateState::Approved) }]), "a succeeded, .push waiting push_failed");
    case(&g, at(Running, None, vec![gate(GateState::Approved)]), "a succeeded, .push running");
    case(&g, at(Succeeded, Some(NOT_PUSHED), vec![gate(GateState::Rejected)]), "a succeeded, .push succeeded not_pushed");
    case(&g, at(Succeeded, Some(NOTHING_TO_PUSH), vec![]), "a succeeded, .push succeeded nothing_to_push");

    let mut held = at(Running, None, vec![GateFacts { kind: GateKind::AfterResult, task: "t1".into(), stage: None, ..gate(GateState::Pending) }]);
    held.tasks = vec![TaskFacts { id: "t1".into(), stage: "s".into(), step: "a".into(), round: 0, tries: vec![] }];
    case(&g, held, "a succeeded result_gate, .push running");

    s.mode = StageMode::Manual;
    s.push = false;
    let manual = graph(vec![s]);
    case(&manual, facts(run_stage(Running, &[("a", Pending)])), ".wait waiting");
    case(&manual, facts(run_stage(Succeeded, &[("a", Succeeded)])), ".wait succeeded");
    case(&manual, facts(run_stage(Pending, &[("a", Pending)])), ".wait pending");
}

#[test]
fn attempts_of_all_rounds_are_listed_in_order_and_a_lost_one_has_no_end() {
    let g = full();
    let x = |id: &str, attempt, observed, outcome, ended: Option<&str>| TryFacts {
        execution: id.into(),
        attempt,
        observed,
        outcome,
        exit_code: None,
        started_at: "2026-01-01T00:00:00.000Z".into(),
        ended_at: ended.map(Into::into),
        cost_usd: None,
        turns: None,
        retry: None,
    };
    let task = |id: &str, step: &str, round, tries| TaskFacts { id: id.into(), stage: "s".into(), step: step.into(), round, tries };
    let end = Some("2026-01-01T00:00:02.500Z");
    let mut f = facts(run_stage(Running, &[("a", Running), ("b", Pending)]));
    f.tasks = vec![
        task("t2", "a", 1, vec![x("ex-3", 1, ExecutionObserved::Running, None, None)]),
        task("t1", "a", 0, vec![x("ex-2", 2, ExecutionObserved::Lost, None, end), x("ex-1", 1, ExecutionObserved::Exited, Some(RunOutcome::Failed), end)]),
        task("t3", ".fix", 0, vec![x("ex-4", 1, ExecutionObserved::Exited, None, end)]),
    ];
    let nodes = views(&g, &f);
    let node = |id: &str| nodes.iter().find(|n| n.id == id).unwrap();
    let of = |id: &str| node(id).tries.iter().map(|t| (t.execution.clone(), t.outcome.clone(), t.ms)).collect::<Vec<_>>();
    let is = |id: &str, outcome: &str, ms| (id.to_owned(), outcome.to_owned(), ms);
    assert_eq!(of("s:a"), [is("ex-1", "failed", Some(2500)), is("ex-2", "lost", None), is("ex-3", "running", None)]);
    assert_eq!(of("s:.fix"), [is("ex-4", "failed", Some(2500))]);
    assert_eq!((node("s:a").attempts, node("s:b").attempts, node("s:.fix").round), (3, 0, Some(0)));
    assert!(node("s:a").tries[1].ended_at.is_none());
}

#[test]
fn no_node_holds_a_word_of_a_task_or_of_a_note() {
    let mark = ["ca", "na", "ry"].concat();
    let mut s = stage("s", Arrangement::Sequence, &["m"]);
    s.mode = StageMode::Manual;
    s.steps[0].task = mark.clone();
    let mut auto = stage("u", Arrangement::Sequence, &["a"]);
    auto.steps[0].task = mark.clone();
    let mut r = run_stage(Failed, &[("m", Failed)]);
    r.note = Some(mark.clone());
    r.steps[0].note = Some(mark.clone());
    let answer = serde_json::to_string(&views(&graph(vec![s, auto]), &facts(r))).unwrap();
    assert!(!answer.contains(&mark), "a text of a task or a note is in the nodes");
}

#[test]
fn each_copy_of_a_fixed_note_is_still_what_the_engine_writes() {
    let sources = [include_str!("tasks/engine.rs"), include_str!("tasks/push.rs")].concat();
    for note in [GATE_REJECTED, GATE_BEFORE_REJECTED, RESTARTED, EARLIER_STEP, EARLIER_STAGE, NOT_PUSHED, NOTHING_TO_PUSH] {
        assert!(sources.contains(&format!("\"{note}\"")), "{note}");
    }
}

#[test]
fn a_run_too_large_for_a_frame_keeps_the_newest_attempt_of_every_node_and_says_cut() {
    let g = full();
    let mut f = facts(run_stage(Running, &[("a", Running), ("b", Running)]));
    let one = |task: &str, i: u32| TryFacts {
        execution: format!("{task}-{i:04}"),
        attempt: i,
        observed: ExecutionObserved::Exited,
        outcome: Some(RunOutcome::Failed),
        exit_code: None,
        started_at: format!("2026-01-01T00:{:02}:{:02}.000Z", i / 60, i % 60),
        ended_at: None,
        cost_usd: None,
        turns: None,
        retry: None,
    };
    f.tasks = ["a", "b"].map(|s| TaskFacts { id: s.into(), stage: "s".into(), step: s.into(), round: 0, tries: (1..=300).map(|i| one(s, i)).collect() }).into();
    let whole = RunNodesOk { run: "wr".into(), roles: Default::default(), nodes: views(&g, &f), edges: g.edges.clone(), cut: false, conditions: vec![] };
    assert_eq!(fit(whole.clone(), ANSWER_MAX), whole);
    let got = fit(whole, 20_000);
    assert!(got.cut && serde_json::to_string(&got).unwrap().len() <= 20_000);
    for id in ["s:a", "s:b"] {
        let n = got.nodes.iter().find(|n| n.id == id).unwrap();
        assert!(n.attempts == 300 && n.tries.len() > 1 && n.tries.len() < 300 && n.tries.last().unwrap().attempt == 300);
        // the ones kept are the newest, in order
        assert_eq!(n.tries.iter().map(|t| t.attempt).collect::<Vec<_>>(), (301 - n.tries.len() as u32..=300).collect::<Vec<_>>());
    }
}

#[test]
fn a_step_that_waits_to_be_tried_again_says_so_and_counts_its_attempts() {
    let mut s = stage("s", Arrangement::Sequence, &["a"]);
    s.steps[0].retry = Some(Retry { extra: 2, wait: 30 });
    let g = graph(vec![s]);
    let x = |attempt, retry| TryFacts {
        execution: format!("ex-{attempt}"),
        attempt,
        observed: ExecutionObserved::Exited,
        outcome: Some(RunOutcome::Failed),
        exit_code: None,
        started_at: "2026-01-01T00:00:00.000Z".into(),
        ended_at: None,
        cost_usd: None,
        turns: None,
        retry,
    };
    let shown = |tries: Vec<TryFacts>, wait: Option<RetryWait>| {
        let mut running = run_stage(Running, &[("a", Running)]);
        running.steps[0].retry = wait;
        let mut f = facts(running);
        f.tasks = vec![TaskFacts { id: "t".into(), stage: "s".into(), step: "a".into(), round: 0, tries }];
        let node = views(&g, &f).into_iter().find(|n| n.id == "s:a").unwrap();
        (node.state, node.max, node.retry)
    };
    let wait = RetryWait { attempt: 2, after: "failed".into(), at: "2026-01-01T00:00:30.000Z".into(), wait: 30 };
    assert_eq!(shown(vec![], None), ("running".into(), Some(3), None), "before the first attempt");
    assert_eq!(shown(vec![x(1, None)], Some(wait.clone())), ("retry".into(), Some(3), Some(wait)));
    assert_eq!(shown(vec![x(1, None), x(2, Some(1)), x(3, Some(2))], None).1, Some(3), "3 of 3");
    assert_eq!(shown(vec![x(1, None), x(2, Some(1)), x(3, Some(2)), x(4, None)], None).1, Some(6), "after it was run again, 4 of 6");
    // one that is out of bounds in what is kept is no policy
    let mut s = stage("s", Arrangement::Sequence, &["a"]);
    s.steps[0].retry = Some(Retry { extra: 9, wait: 30 });
    let node = views(&graph(vec![s]), &facts(run_stage(Running, &[("a", Running)]))).into_iter().find(|n| n.id == "s:a").unwrap();
    assert_eq!(node.max, None);
}
