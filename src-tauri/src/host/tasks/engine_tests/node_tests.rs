//! The nodes of real runs (docs/v5-run-canvas-spec.md 13.5 and 14.5): the engine is driven to each state and each fixed note, so a note
//! it words anew turns a reason here silent and a test red.

use super::*;
use crate::host::runtime::{cut_result, cut_text, CUT_MARK, RESULT_MAX, SUBTASKS_FENCE};

/// Each node as `id state` or `id state why`.
fn shown(t: &Tasks, run: &str) -> Vec<String> {
    let nodes = t.wfrun_nodes(run).unwrap().nodes;
    nodes.iter().map(|n| format!("{} {}{}", n.id, n.state, n.why.as_ref().map(|w| format!(" {w}")).unwrap_or_default())).collect()
}

fn line(text: &str) -> Vec<String> {
    text.split(", ").map(str::to_owned).collect()
}

/// A run ends, and its last writes with it, before what is read is looked at.
fn until(t: &Tasks, run: &str, want: &str) {
    let want = line(want);
    let end = Instant::now() + Duration::from_secs(60);
    while shown(t, run) != want && Instant::now() < end {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(shown(t, run), want);
}

/// Ends the pass of the engine that is going. Before a second host opens the store: a real restart leaves no pass of the old one writing.
fn settle(t: &Tasks) {
    drop(t.sched.lock().unwrap_or_else(|e| e.into_inner()));
}

fn node(t: &Tasks, run: &str, id: &str) -> RunNode {
    t.wfrun_nodes(run).unwrap().nodes.into_iter().find(|n| n.id == id).unwrap()
}

#[test]
fn a_run_going_done_and_one_that_is_not_there() {
    let (t, log, d) = rig("nodes-order");
    let fine = ok("fine", json!({}));
    save(&t, "wf-n", vec![stage("s1", Arrangement::Parallel, &[("a", "dev", &fine), ("b", "qa", HANG)]), stage("s2", Arrangement::Sequence, &[("c", "qa", &fine)])]);
    let r = begin(&t, &d, "wf-n");
    until(&t, &r.id, "s1:.fork succeeded, s1:a succeeded, s1:b running, s1:.join pending, s2:c pending");
    let got = t.wfrun_nodes(&r.id).unwrap();
    assert_eq!((got.run.as_str(), got.cut, got.edges.len()), (r.id.as_str(), false, 5));
    assert_eq!(got.roles.into_iter().collect::<Vec<_>>(), [("dev".into(), "Dev".into()), ("qa".into(), "QA".into())]);
    let b = node(&t, &r.id, "s1:b");
    assert_eq!((b.attempts, b.tries[0].outcome.as_str(), b.tries[0].ms), (1, "running", None));
    t.wfrun_cancel(&r.id).unwrap();
    until(&t, &r.id, "s1:.fork succeeded, s1:a succeeded, s1:b cancelled, s1:.join cancelled, s2:c cancelled");
    // the node is cancelled at once, and its attempt ends a moment later
    wait_for("the attempt of b to end", || node(&t, &r.id, "s1:b").tries[0].ended_at.is_some());
    assert_eq!(t.wfrun_nodes("wr-none").unwrap_err().code, ErrorCode::NotFound);
    // AC16: the events of a run are not what the nodes are read from
    let before = serde_json::to_string(&t.wfrun_nodes(&r.id).unwrap()).unwrap();
    drop(log);
    std::fs::remove_dir_all(d.join("events")).unwrap();
    assert_eq!(serde_json::to_string(&t.wfrun_nodes(&r.id).unwrap()).unwrap(), before);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_step_that_fails_says_before_on_what_it_kept_from_starting() {
    let (t, _, d) = rig("nodes-fail");
    let (fine, bad) = (ok("fine", json!({})), script(0, "failed", ""));
    let mut s1 = stage("s1", Arrangement::Sequence, &[("a", "qa", &bad), ("b", "qa", &fine)]);
    s1.gate = "Go on?".into();
    save(&t, "wf-f", vec![s1, stage("s2", Arrangement::Parallel, &[("c", "qa", &fine), ("d", "qa", &fine)])]);
    let r = begin(&t, &d, "wf-f");
    until(&t, &r.id, "s1:a failed, s1:b skipped before, s1:.gate skipped before, s2:.fork skipped before, s2:c skipped before, s2:d skipped before, s2:.join skipped before");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn an_approval_waits_and_a_no_says_who_said_it() {
    let (t, _, d) = rig("nodes-gate");
    let fine = ok("fine", json!({}));
    let mut s1 = stage("s1", Arrangement::Sequence, &[("a", "qa", &fine)]);
    s1.gate = "Go on?".into();
    save(&t, "wf-g", vec![s1, stage("s2", Arrangement::Sequence, &[("b", "qa", &fine)])]);
    let r = begin(&t, &d, "wf-g");
    let gate = open_gate(&t, &r.task_id);
    until(&t, &r.id, "s1:a succeeded, s1:.gate waiting, s2:b pending");
    let asked = node(&t, &r.id, "s1:.gate").gate.unwrap();
    assert_eq!((asked.id == gate.id, asked.decided_at, asked.by), (true, None, None));
    t.gate_decide(&GateDecide { id: gate.id, approve: false, ..Default::default() }, "desktop").unwrap();
    until(&t, &r.id, "s1:a succeeded, s1:.gate failed rejected, s2:b skipped before");
    assert_eq!(node(&t, &r.id, "s1:.gate").gate.unwrap().by.as_deref(), Some("desktop"));
    // a gate that waits when the host starts again is rejected by the host
    let r = begin(&t, &d, "wf-g");
    open_gate(&t, &r.task_id);
    settle(&t);
    host_ended(&t);
    let next = Tasks::new(Store::open(&d).unwrap(), EventLog::open(&d.join("events2"), 1).unwrap(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
    next.reconcile();
    until(&next, &r.id, "s1:a succeeded, s1:.gate failed restarted, s2:b skipped restarted");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_result_that_waits_holds_its_step_and_a_no_skips_the_stage_after() {
    let (t, _, d) = rig("nodes-held");
    let fine = ok("fine", json!({}));
    save(&t, "wf-h", vec![stage("s1", Arrangement::Sequence, &[("a", "qa", &fine)]), stage("s2", Arrangement::Sequence, &[("b", "qa", &fine)])]);
    let grant = Grant { deny: vec!["Bash".into()], gates: vec![GateKind::AfterResult], ..Default::default() };
    let a = WfRunStart { workflow: "wf-h".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), grant: Some(grant), ..Default::default() };
    let r = t.wfrun_start(&a, "desktop").unwrap();
    wait_for("a to succeed", || step_of(&t, &r.id, "s1", "a").state == StepState::Succeeded);
    let gate = open_gate(&t, &task_of(&t, &r.id, "s1", "a").id);
    until(&t, &r.id, "s1:a succeeded result_gate, s2:b pending");
    t.gate_decide(&GateDecide { id: gate.id, approve: false, ..Default::default() }, "desktop").unwrap();
    until(&t, &r.id, "s1:a succeeded, s2:b skipped gate_before");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_run_lost_to_a_restart_says_so_and_its_attempt_has_no_end() {
    let (t, _, d) = rig("nodes-restart");
    let fine = ok("fine", json!({}));
    save(&t, "wf-r", vec![stage("s1", Arrangement::Sequence, &[("a", "qa", HANG), ("b", "qa", &fine)])]);
    let r = begin(&t, &d, "wf-r");
    wait_for("a to run", || node(&t, &r.id, "s1:a").state == "running");
    settle(&t);
    host_ended(&t);
    let next = Tasks::new(Store::open(&d).unwrap(), EventLog::open(&d.join("events2"), 1).unwrap(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
    next.reconcile();
    until(&next, &r.id, "s1:a failed restarted, s1:b skipped restarted");
    let lost = node(&next, &r.id, "s1:a").tries.remove(0);
    assert_eq!((lost.outcome.as_str(), lost.ended_at, lost.ms), ("lost", None, None));
    t.cancel_all_runs();
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_restart_is_the_reason_of_what_ran_and_of_the_steps_only() {
    let (t, _, d) = rig("nodes-restart-gates");
    let fine = ok("fine", json!({}));
    let mut s1 = stage("s1", Arrangement::Parallel, &[("a", "qa", HANG), ("b", "qa", &fine)]);
    let mut s2 = stage("s2", Arrangement::Parallel, &[("c", "qa", &fine), ("d", "qa", &fine)]);
    (s1.gate, s2.gate) = ("Go on?".into(), "Go on?".into());
    save(&t, "wf-r", vec![s1, s2]);
    let r = begin(&t, &d, "wf-r");
    wait_for("a to run and b to end", || node(&t, &r.id, "s1:a").state == "running" && node(&t, &r.id, "s1:b").state == "succeeded");
    settle(&t);
    host_ended(&t);
    let next = Tasks::new(Store::open(&d).unwrap(), EventLog::open(&d.join("events2"), 1).unwrap(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
    next.reconcile();
    until(
        &next,
        &r.id,
        "s1:.fork succeeded, s1:a failed restarted, s1:b succeeded, s1:.join skipped before, s1:.gate skipped before, \
         s2:.fork skipped before, s2:c skipped restarted, s2:d skipped restarted, s2:.join skipped before, s2:.gate skipped before",
    );
    t.cancel_all_runs();
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_fix_loop_lists_the_attempts_of_every_round_and_says_when_defects_are_left() {
    let (t, _, d) = looped("nodes-loop", 2);
    t.workflow_save(&fixing("wf-l", "fx", 2)).unwrap();
    let r = begin(&t, &d, "wf-l");
    until(&t, &r.id, "s1:a succeeded, s1:.fix succeeded, s2:b succeeded");
    let (a, fix) = (node(&t, &r.id, "s1:a"), node(&t, &r.id, "s1:.fix"));
    assert_eq!(a.tries.iter().map(|x| (x.round, x.attempt)).collect::<Vec<_>>(), [(0, 1), (1, 1)]);
    assert_eq!((fix.attempts, fix.round, fix.role.as_deref()), (1, Some(1), Some("fx")));
    let _ = std::fs::remove_dir_all(&d);

    let (t, _, d) = looped("nodes-defects", 9);
    t.workflow_save(&fixing("wf-l", "fx", 1)).unwrap();
    let r = begin(&t, &d, "wf-l");
    until(&t, &r.id, "s1:a succeeded, s1:.fix defects_left, s2:b skipped before");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_manual_stage_is_one_node_that_waits_for_the_owner() {
    let (t, _, d) = rig("nodes-manual");
    let mut s = stage("s1", Arrangement::Sequence, &[("m", "dev", "by hand")]);
    s.mode = StageMode::Manual;
    save(&t, "wf-m", vec![s]);
    let r = begin(&t, &d, "wf-m");
    until(&t, &r.id, "s1:.wait waiting");
    assert_eq!(node(&t, &r.id, "s1:.wait").steps, [RunNodeStep { id: "m".into(), role: "dev".into() }]);
    assert_eq!(t.wfrun_nodes(&r.id).unwrap().roles.into_keys().collect::<Vec<_>>(), ["dev"]);
    t.wfrun_stage_done(&WfStageDone { id: r.id.clone(), stage: "s1".into(), ok: true, note: None }, "desktop").unwrap();
    until(&t, &r.id, "s1:.wait succeeded");
    let _ = std::fs::remove_dir_all(&d);
}

#[cfg(unix)]
#[test]
fn a_push_waits_says_that_it_failed_and_says_when_nothing_went() {
    use crate::git::review::tests::Repo;
    let repo = Repo::new("nodes-push");
    repo.stub_gh();
    let (t, _, d) = rig("nodes-push");
    crate::host::runtime::claude::sandbox::allow_unfenced_for_tests(&d);
    let fine = ok("fine", json!({}));
    let mut s = stage("s1", Arrangement::Sequence, &[("a", "qa", &fine)]);
    s.push = true;
    save(&t, "wf-p", vec![s, stage("s2", Arrangement::Sequence, &[("b", "qa", &fine)])]);
    let start = |repo: &Repo| t.wfrun_start(&WfRunStart { workflow: "wf-p".into(), task: "t".into(), cwd: repo.work.clone(), runtime: Some("fake".into()), ..Default::default() }, "desktop").unwrap();
    // a folder with nothing to send ends the stage with no gate
    let r = start(&repo);
    until(&t, &r.id, "s1:a succeeded, s1:.push succeeded nothing_to_push, s2:b succeeded");

    std::fs::write(repo.path().join("c.txt"), "new\n").unwrap();
    let r = start(&repo);
    let gate = open_gate(&t, &r.task_id);
    until(&t, &r.id, "s1:a succeeded, s1:.push waiting, s2:b pending");
    t.gate_decide(&GateDecide { id: gate.id, approve: false, ..Default::default() }, "desktop").unwrap();
    until(&t, &r.id, "s1:a succeeded, s1:.push succeeded not_pushed, s2:b succeeded");

    // the commit goes and the pull request is not made: the run still waits there, and a retry makes it
    let r = start(&repo);
    let gate = open_gate(&t, &r.task_id);
    std::fs::write(repo.root.join("fail"), "").unwrap();
    let p = gate.push.clone().unwrap();
    t.gate_decide(&GateDecide { id: gate.id.clone(), approve: true, head: Some(p.head), stamp: Some(p.stamp), text_hash: Some(p.text_hash) }, "desktop").unwrap();
    until(&t, &r.id, "s1:a succeeded, s1:.push waiting push_failed, s2:b pending");
    assert!(t.store.gate_get(&gate.id).unwrap().unwrap().push.unwrap().pushed.is_some(), "the commit is on origin");
    t.gate_push_retry(&gate.id, "desktop").unwrap();
    until(&t, &r.id, "s1:a succeeded, s1:.push succeeded, s2:b succeeded");

    // and a push that sends nothing, from a repo of its own: a git that records the push above in the tracking ref refuses that
    // repo's branch before it looks for origin
    let gone = Repo::new("nodes-push-gone");
    gone.stub_gh();
    std::fs::write(gone.path().join("d.txt"), "new\n").unwrap();
    let r = start(&gone);
    let gate = open_gate(&t, &r.task_id);
    std::fs::remove_dir_all(&gone.bare).unwrap();
    let p = gate.push.clone().unwrap();
    t.gate_decide(&GateDecide { id: gate.id, approve: true, head: Some(p.head), stamp: Some(p.stamp), text_hash: Some(p.text_hash) }, "desktop").unwrap();
    until(&t, &r.id, "s1:a succeeded, s1:.push waiting push_failed, s2:b pending");
    t.cancel_all_runs();
    let _ = std::fs::remove_dir_all(&d);
}

/// AC14: what a task, a prompt, an answer and a note say is in no answer of this read.
#[test]
fn no_word_of_a_task_an_answer_or_a_note_is_in_the_nodes() {
    let (t, _, d) = rig("nodes-canary");
    let mark = ["node", "canary", "91"].join("-");
    let said = ok(&mark, json!({ "report": mark }));
    let mut hand = stage("s2", Arrangement::Sequence, &[("m", "dev", &mark)]);
    hand.mode = StageMode::Manual;
    save(&t, "wf-c", vec![stage("s1", Arrangement::Sequence, &[("a", "qa", &said)]), hand]);
    let r = t.wfrun_start(&WfRunStart { workflow: "wf-c".into(), task: mark.clone(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() }, "desktop").unwrap();
    wait_for("the manual stage", || node(&t, &r.id, "s2:.wait").state == "waiting");
    t.wfrun_stage_done(&WfStageDone { id: r.id.clone(), stage: "s2".into(), ok: false, note: Some(mark.clone()) }, "desktop").unwrap();
    until(&t, &r.id, "s1:a succeeded, s2:.wait failed");
    let answer = serde_json::to_string(&t.wfrun_nodes(&r.id).unwrap()).unwrap();
    assert!(!answer.contains(&mark), "a text of the run is in the nodes");
    let _ = std::fs::remove_dir_all(&d);
}

/// AC27: a run whose snapshot has only the keys of before checks, push and definitions draws.
#[test]
fn a_snapshot_of_before_draws_and_one_that_does_not_read_is_said() {
    let (t, _, d) = rig("nodes-old");
    let root = t.create(&NewTask { title: "old".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
    let old = r#"{"workflow":{"id":"w","name":"W","stages":[{"id":"s1","name":"S","arrangement":"sequence","mode":"auto","steps":[{"id":"a","role":"qa","task":"x"}]}]},"roles":[]}"#;
    let make = |snapshot| t.store.wfrun_create(&crate::host::store::NewRun { workflow_id: "w", name: "W", snapshot, task_id: &root.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &[] }, &crate::host::audit::Signer::test());
    let run = make(old).unwrap();
    assert_eq!(shown(&t, &run.id), ["s1:a pending"]);
    let broken = make("{}").unwrap();
    assert_eq!(t.wfrun_nodes(&broken.id).unwrap_err().code, ErrorCode::Internal);
    let _ = std::fs::remove_dir_all(&d);
}

// ---- the text of one node (14.3, AC66, AC61)

fn knows(t: &Tasks, values: &[&str]) {
    let values: Vec<String> = values.iter().map(|v| v.to_string()).collect();
    t.records_knows(move || Ok(values.iter().cloned().collect()));
}

fn read(t: &Tasks, run: &str, node: &str, whole: bool) -> RunNodeTextOk {
    t.wfrun_node_text(&RunNodeGet { id: run.into(), node: node.into(), whole }).unwrap()
}

/// Every word of an answer.
fn words(a: &RunNodeTextOk) -> String {
    [&a.input, &a.output, &a.failure, &a.note].into_iter().flatten().map(|t| format!("{}{}", t.text, t.tail.clone().unwrap_or_default())).collect::<Vec<_>>().join("\n")
}

fn text_of(t: &Option<NodeText>) -> &str {
    t.as_ref().map_or("", |t| t.text.as_str())
}

/// A value put together here, so no file holds it as one.
fn saved() -> String {
    ["zq9K", "canary", "7hT2mWp"].join("-")
}

#[test]
fn each_kind_of_node_answers_its_own_texts() {
    let (t, _, d) = rig("nodes-texts");
    let said = ok("said a", json!({}));
    let mut s1 = stage("s1", Arrangement::Sequence, &[("a", "qa", &said)]);
    s1.gate = "Go on?".into();
    let mut s2 = stage("s2", Arrangement::Sequence, &[("m", "dev", "by hand")]);
    s2.mode = StageMode::Manual;
    save(&t, "wf-t", vec![s1, s2]);
    let r = begin(&t, &d, "wf-t");
    let gate = open_gate(&t, &r.task_id);
    until(&t, &r.id, "s1:a succeeded, s1:.gate waiting, s2:.wait pending");
    // no holder of saved values: a node with nothing to show is answered all the same, any other gets no word
    let none = read(&t, &r.id, "s1:.gate", false);
    assert_eq!((none.state.as_str(), words(&none).as_str()), ("ok", ""));
    assert_eq!(serde_json::to_value(read(&t, &r.id, "s1:a", false)).unwrap(), json!({ "state": "secrets_unread" }));
    knows(&t, &[]);
    let a = read(&t, &r.id, "s1:a", false);
    assert_eq!((a.state.as_str(), a.round, a.attempt, a.execution.is_some()), ("ok", Some(0), Some(1), true));
    assert_eq!((text_of(&a.input), a.failure.is_none(), a.note.is_none()), (said.as_str(), true, true));
    assert!(text_of(&a.output).contains("said a"));
    let whole = read(&t, &r.id, "s1:a", true);
    assert!(text_of(&whole.input).contains(crate::host::steprun::TASK_MARK.trim_start()) && text_of(&whole.input).contains("Return") && whole.output.is_none());
    assert_eq!((whole.execution, whole.attempt), (a.execution, a.attempt));
    assert_eq!(text_of(&read(&t, &r.id, "s2:.wait", false).input), "by hand");

    t.gate_decide(&GateDecide { id: gate.id, approve: true, ..Default::default() }, "desktop").unwrap();
    wait_for("the manual stage", || node(&t, &r.id, "s2:.wait").state == "waiting");
    t.wfrun_stage_done(&WfStageDone { id: r.id.clone(), stage: "s2".into(), ok: true, note: Some("done by me".into()) }, "desktop").unwrap();
    until(&t, &r.id, "s1:a succeeded, s1:.gate succeeded, s2:.wait succeeded");
    let m = read(&t, &r.id, "s2:.wait", false);
    assert_eq!((text_of(&m.note), m.output.is_none(), m.execution), ("done by me", true, None));
    for (run, node, said) in [(r.id.as_str(), "s9:x", "no node s9:x in run"), ("wr-none", "s1:a", "no run wr-none")] {
        let e = t.wfrun_node_text(&RunNodeGet { id: run.into(), node: node.into(), whole: false }).unwrap_err();
        assert!(e.code == ErrorCode::NotFound && e.message.contains(said), "{}", e.message);
    }
    let _ = std::fs::remove_dir_all(&d);
}

/// 14.3: of a step that ran in two rounds, the second of them twice, the last try answers; a long text says what was left out of it.
#[test]
fn the_newest_round_and_its_last_try_answer_and_a_long_note_says_what_is_left_out() {
    let (t, _, d) = looped("nodes-newest", 2);
    t.workflow_save(&fixing("wf-l", "fx", 2)).unwrap();
    let r = begin(&t, &d, "wf-l");
    until(&t, &r.id, "s1:a succeeded, s1:.fix succeeded, s2:b succeeded");
    knows(&t, &[]);
    let again = t.store.conn_for_tests().execute(
        "INSERT INTO executions (id, task_id, attempt, session, desired, observed, started_at, runtime, mode, result) \
         SELECT 'ex-again', e.task_id, 2, 'again', e.desired, e.observed, e.started_at, e.runtime, e.mode, 'second try' \
         FROM executions e JOIN tasks t ON t.id = e.task_id WHERE t.run_id = ?1 AND t.run_step = 'a' AND t.run_round = 1",
        [&r.id],
    );
    assert_eq!(again.unwrap(), 1);
    let long = format!("first{}last", "w".repeat(8000));
    let noted = t.store.conn_for_tests().execute("UPDATE wf_run_steps SET note = ?1 WHERE run_id = ?2 AND stage = 's1' AND step = 'a'", [&long, &r.id]);
    assert_eq!(noted.unwrap(), 1);
    let a = read(&t, &r.id, "s1:a", false);
    assert_eq!((a.round, a.attempt, a.execution.as_deref(), text_of(&a.output)), (Some(1), Some(2), Some("ex-again"), "second try"));
    let note = a.note.unwrap();
    let (left, tail) = (note.left.expect("what is left out") as usize, note.tail.expect("the last half"));
    assert!(note.text.starts_with("first") && tail.ends_with("last"));
    assert_eq!(note.text.len() + left + tail.len(), long.len());
    let _ = std::fs::remove_dir_all(&d);
}

/// AC66: a value saved as a key, and one with a token's shape, in the prompt, the answer, the failure and the note.
#[test]
fn no_text_of_a_node_holds_a_saved_value_or_a_token() {
    let (t, _, d) = rig("nodes-keys");
    let key = saved();
    let token = format!("gh{}_{}", "p", "Ab3d".repeat(9));
    let both = format!("use {key} and {token} now");
    knows(&t, &[&key]);
    let said = ok(&both, json!({}));
    let mut hand = stage("s2", Arrangement::Sequence, &[("m", "dev", &both)]);
    hand.mode = StageMode::Manual;
    save(&t, "wf-k", vec![stage("s1", Arrangement::Sequence, &[("a", "qa", &said)]), hand]);
    let r = begin(&t, &d, "wf-k");
    wait_for("the manual stage", || node(&t, &r.id, "s2:.wait").state == "waiting");
    t.wfrun_stage_done(&WfStageDone { id: r.id.clone(), stage: "s2".into(), ok: false, note: Some(both.clone()) }, "desktop").unwrap();
    until(&t, &r.id, "s1:a succeeded, s2:.wait failed");
    t.store.conn_for_tests().execute("UPDATE executions SET failure = ?1", [&both]).unwrap();
    let got = [read(&t, &r.id, "s1:a", false), read(&t, &r.id, "s1:a", true), read(&t, &r.id, "s2:.wait", false)];
    assert!(got[0].input.is_some() && got[0].output.is_some() && got[0].failure.is_some() && got[1].input.is_some() && got[2].input.is_some() && got[2].note.is_some());
    for a in &got {
        let all = words(a);
        assert!(all.contains("***") && !all.contains(&key) && !all.contains(&token), "a value is in a text of a node");
        assert!(!format!("{a:?}").contains("***"), "a text is in the Debug form");
    }
    // the owner's own words on the stage that failed, not the fixed sentence of its steps
    assert!(text_of(&got[2].note).starts_with("use ***"), "the note of a failed manual stage");
    let _ = std::fs::remove_dir_all(&d);
}

/// AC66: the filter knows a whole value, so what a cut left of one goes with the word before the mark.
#[test]
fn no_half_of_a_saved_value_is_left_by_a_cut_made_before_the_filter() {
    let (t, _, d) = rig("nodes-half");
    let key = saved();
    let half = &key[..6];
    knows(&t, &[&key]);
    // in a skill, before its mark
    let max = crate::host::steprun::SKILL_MAX;
    std::fs::create_dir_all(d.join("skills/mine")).unwrap();
    std::fs::write(d.join("skills/mine/SKILL.md"), format!("{} {key} and more", "w".repeat(max - half.len() - 1))).unwrap();
    // in an answer the next stage quotes: cut to 4 KiB with a mark
    let quoted = ok(&format!("{} {key} {}", "w".repeat(4096 - CUT_MARK.len() - "Summary: ".len() - half.len() - 1), "x".repeat(100)), json!({}));
    // at the end of a task text
    let cut = cut_text(&format!("read {key} now"), "read ".len() + half.len() + CUT_MARK.len());
    let mut hand = stage("s1", Arrangement::Sequence, &[("m", "dev", &cut)]);
    hand.mode = StageMode::Manual;
    // the step that quotes is no script of the fake runtime, so it does not start: its prompt is written all the same
    save(&t, "wf-h", vec![hand, stage("s2", Arrangement::Sequence, &[("a", "qa", &quoted)]), stage("s3", Arrangement::Sequence, &[("b", "dev", "{{prev}}")])]);
    let r = begin(&t, &d, "wf-h");
    wait_for("the manual stage", || node(&t, &r.id, "s1:.wait").state == "waiting");
    t.wfrun_stage_done(&WfStageDone { id: r.id.clone(), stage: "s1".into(), ok: true, note: None }, "desktop").unwrap();
    wait_for("the run to end", || run_state(&t, &r.id) != WfState::Running);
    let stored = t.store.task_of_run_step(&r.id, "s3", "b", 0).unwrap().unwrap().prompt;
    assert_eq!(stored.matches(half).count(), 2, "the run made both cuts inside the value");
    assert!(!stored.contains(&key) && cut.contains(half));
    for a in [read(&t, &r.id, "s3:b", false), read(&t, &r.id, "s3:b", true), read(&t, &r.id, "s1:.wait", false)] {
        let all = words(&a);
        assert!(all.contains("[cut") && !all.contains(&key[..4]), "a part of a value is left");
    }
    // in an answer, before the block the host keeps whole
    let block = format!("{SUBTASKS_FENCE}\n[]\n```");
    let end = RESULT_MAX - block.len() - 1 - CUT_MARK.len();
    let long = cut_result(&format!("{} {key} {}\n{block}", "w".repeat(end - half.len() - 1), "x".repeat(2000)));
    assert!(long.contains(half) && !long.contains(&key) && long.ends_with(&block));
    t.store.conn_for_tests().execute("UPDATE executions SET result = ?1", [&long]).unwrap();
    let a = read(&t, &r.id, "s2:a", false);
    assert!(text_of(&a.output).contains(SUBTASKS_FENCE) && !words(&a).contains(&key[..4]), "a part of a value is left before the block");
    let _ = std::fs::remove_dir_all(&d);
}

/// AC61: the texts are read after the wait for the saved values, and a run deleted keeps none.
#[test]
fn a_run_deleted_while_the_saved_values_are_read_is_not_found() {
    let (t, _, d) = rig("nodes-gone");
    let mark = ["node", "gone", "47"].join("-");
    let (entered_tx, entered) = std::sync::mpsc::channel();
    let (release, held) = std::sync::mpsc::channel::<()>();
    let held = std::sync::Mutex::new(held);
    t.records_knows(move || {
        let _ = entered_tx.send(());
        let _ = held.lock().unwrap().recv_timeout(Duration::from_secs(10));
        Ok(std::iter::empty::<String>().collect())
    });
    let said = ok(&mark, json!({}));
    save(&t, "wf-d", vec![stage("s1", Arrangement::Sequence, &[("a", "qa", &said)])]);
    let r = begin(&t, &d, "wf-d");
    until(&t, &r.id, "s1:a succeeded");
    let step = task_of(&t, &r.id, "s1", "a");
    let tasks = [r.task_id.clone(), step.id];
    std::thread::scope(|s| {
        let asked = s.spawn(|| t.wfrun_node_text(&RunNodeGet { id: r.id.clone(), node: "s1:a".into(), whole: false }));
        entered.recv_timeout(Duration::from_secs(10)).expect("the saved values are asked for");
        t.wfrun_delete(&r.id).unwrap();
        release.send(()).unwrap();
        assert_eq!(asked.join().unwrap().unwrap_err().code, ErrorCode::NotFound);
    });
    assert!(tasks.iter().all(|id| t.task(id).is_err()), "a Task of a deleted run is read");
    let _ = std::fs::remove_dir_all(&d);
}

// ---- two runs compared (15.1)

fn compare(t: &Tasks, id: &str, with: &str) -> Result<RunCompareOk, ErrorBody> {
    t.wfrun_compare(&RunPair { id: id.into(), with: with.into() })
}

/// A run that only holds `snapshot`: nothing of it was started.
fn kept_only(t: &Tasks, task: &str, workflow: &str, snapshot: &str) -> String {
    t.store.wfrun_create(&crate::host::store::NewRun { workflow_id: workflow, name: "W", snapshot, task_id: task, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &[] }, &crate::host::audit::Signer::test()).unwrap().id
}

#[test]
fn the_findings_of_a_run_with_a_fix_round_are_counted_over_all_rounds_as_the_eval_page_counts_them() {
    let (t, _, d) = looped("compare-rounds", 2);
    t.workflow_save(&fixing("wf-l", "fx", 2)).unwrap();
    let r = begin(&t, &d, "wf-l");
    until(&t, &r.id, "s1:a succeeded, s1:.fix succeeded, s2:b succeeded");
    wait_for("the run to end", || run_state(&t, &r.id) != WfState::Running);
    let nothing = kept_only(&t, &r.task_id, "wf-l", &t.store.wfrun_snapshot(&r.id).unwrap());
    let got = compare(&t, &r.id, &nothing).unwrap();
    // round 0 of `a`, its second round, and `b`
    assert_eq!(got.findings, EvalFindings { blocker: 0, high: 2, medium: 0, low: 3 });
    assert_eq!((got.changed, &got.with_findings), (false, &EvalFindings::default()));
    assert_eq!(compare(&t, &nothing, &r.id).unwrap().with_findings, got.findings, "each side its own");
    let stats = t.eval_stats(&EvalStatsArgs { days: 30, by: "workflow".into() }, "desktop").unwrap();
    assert_eq!(stats.groups.iter().find(|g| g.key == "wf-l").unwrap().findings, got.findings);
    // AC55: numbers only
    assert!(!serde_json::to_string(&got).unwrap().contains("SECRET-FINDING"), "a word of an answer is in the comparison");
    // AC57: the events of a run are not what is compared
    settle(&t);
    std::fs::remove_dir_all(d.join("events")).unwrap();
    assert_eq!(compare(&t, &r.id, &nothing).unwrap(), got);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_run_built_from_another_text_instruction_or_limit_says_changed_and_order_does_not() {
    let (t, _, d) = rig("compare-changed");
    let root = t.create(&NewTask { title: "kept".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
    let base = json!({
        "workflow": { "id": "w", "name": "W", "stages": [{ "id": "s1", "name": "S", "arrangement": "sequence", "mode": "auto",
            "steps": [{ "id": "a", "role": "qa", "task": "x" }, { "id": "b", "role": "dev", "task": "y" }] }] },
        "roles": [{ "id": "qa", "name": "QA", "instruction": "test" }, { "id": "dev", "name": "Dev" }],
        "agents": { "qa": { "version": 1, "limits": { "runtime": "claude" } } },
    });
    let first = kept_only(&t, &root.id, "w", &base.to_string());
    let changed = |edit: &dyn Fn(&mut Value)| {
        let mut other = base.clone();
        edit(&mut other);
        compare(&t, &first, &kept_only(&t, &root.id, "w", &other.to_string())).unwrap().changed
    };
    assert!(!changed(&|_| {}));
    assert!(!changed(&|s| s["roles"].as_array_mut().unwrap().reverse()), "the order of the Roles");
    assert!(!changed(&|s| s["roles"].as_array_mut().unwrap().push(json!({ "id": "other", "name": "Other" }))), "a Role no step names");
    assert!(!changed(&|s| s["roles"][0]["summary"] = json!("")), "a value written out and the same left out");
    assert!(changed(&|s| s["workflow"]["stages"][0]["steps"][0]["task"] = json!("z")), "another task text");
    assert!(changed(&|s| s["roles"][0]["instruction"] = json!("test more")), "another instruction");
    assert!(changed(&|s| s["agents"]["qa"]["limits"]["runtime"] = json!("fake")), "another limit");
    assert!(changed(&|s| s["agents"]["qa"]["version"] = json!(2)), "another definition");
    assert!(changed(&|s| drop(s.as_object_mut().unwrap().remove("agents"))), "no definition");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_comparison_that_cannot_be_made_says_why_and_no_word_of_a_run() {
    let (t, _, d) = rig("compare-refused");
    let mark = ["compare", "canary", "37"].join("-");
    let root = t.create(&NewTask { title: "kept".into(), prompt: mark.clone(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
    let of = |workflow: &str| json!({ "workflow": { "id": workflow, "name": mark, "stages": [] }, "roles": [] }).to_string();
    let (one, two) = (kept_only(&t, &root.id, "w1", &of("w1")), kept_only(&t, &root.id, "w2", &of("w2")));
    let broken = kept_only(&t, &root.id, "w1", &json!({ "workflow": mark }).to_string());
    let answer = compare(&t, &one, &one).unwrap();
    assert!(!serde_json::to_string(&answer).unwrap().contains(&mark));
    for (id, with, code) in [(&one, &two, ErrorCode::InvalidArgs), (&one, &broken, ErrorCode::Internal), (&broken, &one, ErrorCode::Internal), (&one, &"wr-none".to_owned(), ErrorCode::NotFound), (&"wr-none".to_owned(), &one, ErrorCode::NotFound)] {
        let e = compare(&t, id, with).unwrap_err();
        assert_eq!(e.code, code, "{}", e.message);
        assert!(!e.message.contains(&mark), "a text of the run is in the error");
    }
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_run_deleted_while_its_findings_are_counted_is_not_found() {
    let (t, _, d) = looped("compare-gone", 2);
    t.workflow_save(&fixing("wf-l", "fx", 2)).unwrap();
    let r = begin(&t, &d, "wf-l");
    wait_for("the run to end", || run_state(&t, &r.id) != WfState::Running);
    settle(&t);
    let held = crate::host::tasks::events_in(&d);
    std::thread::scope(|s| {
        let asked = s.spawn(|| compare(&t, &r.id, &r.id));
        held.wait_started(1);
        t.wfrun_delete(&r.id).unwrap();
        held.release();
        assert_eq!(asked.join().unwrap().unwrap_err().code, ErrorCode::NotFound);
    });
    let _ = std::fs::remove_dir_all(&d);
}

/// 15.5: the time the read takes for the largest run of 14.2 is printed (`--nocapture`). Both sides are that run: as many answers are
/// read as for two of them.
#[test]
fn the_largest_run_is_compared_with_every_finding_counted() {
    use crate::host::store::{db_path, NewRun, RunStageSeed};
    let (t, _, d) = rig("compare-largest");
    let root = t.create(&NewTask { title: "large".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
    let stages: Vec<RunStageSeed> = (0..30).map(|i| RunStageSeed { id: format!("s{i}"), name: format!("S{i}"), manual: false, steps: (0..20).map(|j| (format!("p{j}"), "qa".into())).collect() }).collect();
    let snapshot = json!({ "workflow": { "id": "w", "name": "W", "stages": [] }, "roles": [] }).to_string();
    let run = t.store.wfrun_create(&NewRun { workflow_id: "w", name: "W", snapshot: &snapshot, task_id: &root.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &stages }, &crate::host::audit::Signer::test()).unwrap();
    // an answer about as large as the store keeps
    let finding = "a".repeat(700);
    let text = answer("looked", &[("low", finding.as_str()); 20], json!({}));
    assert!(text.len() > RESULT_MAX * 3 / 4 && text.len() <= RESULT_MAX, "{}", text.len());
    let mut of_one = EvalGroup::default();
    crate::host::evals::add_findings(&mut of_one, &text);
    assert_eq!(of_one.findings.low, 20);
    let mut tasks = 0u32;
    {
        let db = rusqlite::Connection::open(db_path(&d)).unwrap();
        db.busy_timeout(Duration::from_secs(60)).unwrap();
        let tx = db.unchecked_transaction().unwrap();
        for stage in &stages {
            // 5 fix rounds: the steps ran in rounds 0 to 5, a fixer after each of the first five
            for round in 0..=5u32 {
                for step in stage.steps.iter().map(|p| p.0.as_str()).chain((round < 5).then_some(".fix")) {
                    tasks += 1;
                    let (task, execution) = (format!("tk-{tasks:012}"), format!("ex-{tasks:012}"));
                    tx.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at, run_id, run_stage, run_step, run_round) VALUES (?1, 't', 'p', '/', 'active', 'succeeded', 'x', 'x', ?2, ?3, ?4, ?5)", rusqlite::params![task, run.id, stage.id, step, round]).unwrap();
                    tx.execute("INSERT INTO executions (id, task_id, attempt, session, desired, observed, outcome, started_at, mode, result) VALUES (?1, ?2, 1, ?1, 'running', 'exited', 'succeeded', 'x', 'headless', ?3)", rusqlite::params![execution, task, text]).unwrap();
                }
            }
        }
        tx.commit().unwrap();
    }
    let from = Instant::now();
    let got = compare(&t, &run.id, &run.id).unwrap();
    println!("wfrun.compare: {tasks} answers of {} bytes a side, both sides in {:?}", text.len(), from.elapsed());
    assert_eq!((got.findings.low, got.with_findings.low), (tasks * 20, tasks * 20));
    let _ = std::fs::remove_dir_all(&d);
}
