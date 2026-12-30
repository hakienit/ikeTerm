//! Graphs in the store of a running host (docs/v5-run-canvas-spec.md 12.6 and 16.3).
use super::engine_tests::{ok, rig, run_state, save, stage, wait_for};
use super::*;
use crate::host::graph::graph_of;
use serde_json::json;

fn flow(id: &str, name: &str, role: &str) -> Workflow {
    Workflow { id: id.into(), name: name.into(), description: String::new(), stages: vec![stage("s1", Arrangement::Sequence, &[("a", role, "do it")])], builtin: None }
}

/// AC68.
#[test]
fn the_id_and_the_name_of_a_graph_are_taken_for_every_writer_and_its_roles_are_in_use() {
    let (t, _, d) = rig("graph-taken");
    t.role_save(&Role { id: "rev".into(), name: "Rev".into(), instruction: "You review.".into(), ..Default::default() }).unwrap();
    t.store.graph_put(&graph_of(&flow("wf-g", "Drawn", "rev")), &[], None).unwrap();
    let put = |w: Workflow| t.workflow_put(&WorkflowPut { workflow: w, roles: vec![], seen: None }, None).map(drop);
    for (what, got) in [("save", t.workflow_save(&flow("wf-g", "Other", "dev")).map(drop)), ("put", put(flow("wf-g", "Other", "dev")))] {
        let e = got.expect_err(what);
        assert!(e.code == ErrorCode::Exists && (e.message.contains("is a graph") || e.message.contains("là một sơ đồ")), "{what}: {e:?}");
    }
    for (what, got) in [("save", t.workflow_save(&flow("wf-2", " DRAWN ", "dev")).map(drop)), ("put", put(flow("wf-2", "drawn", "dev")))] {
        assert_eq!(got.expect_err(what).code, ErrorCode::Exists, "{what}");
    }
    assert_eq!(t.framework_import(&FrameworkImport { roles: vec![], workflows: vec![flow("fw", "Feature", "dev")] }).unwrap_err().code, ErrorCode::Exists, "a graph is a workflow of the owner's own");
    assert!(t.role_delete("rev").unwrap_err().message.contains("wf-g"), "a graph uses it");
    // the store says it again, to a writer that did not look
    for w in [flow("wf-g", "Else", "dev"), flow("wf-3", "drawn", "dev")] {
        assert!(t.store.wf_apply(&[], std::slice::from_ref(&w)).is_err(), "{}", w.name);
        assert!(t.store.ext_apply("acme.x", None, &[], &[], &[], std::slice::from_ref(&w)).is_err(), "{}", w.name);
    }
    assert!(t.store.wf_workflows().unwrap().is_empty(), "nothing was written");
    let imported = t.workflow_import(&WorkflowBundle { version: SCHEMA_VERSION, workflow: flow("wf-in", "Drawn", "dev"), roles: vec![] }).unwrap();
    assert!(imported.id != "wf-g" && imported.name != "Drawn", "{imported:?}");
    // the other way: a graph takes no name a chain has, and the chain of its own id becomes it
    assert!(t.store.graph_put(&graph_of(&flow("wf-h", &imported.name, "dev")), &[], None).is_err());
    t.store.graph_put(&graph_of(&flow(&imported.id, &imported.name, "dev")), &[], None).unwrap();
    assert!(t.store.wf_workflows().unwrap().is_empty() && t.store.graphs().unwrap().len() == 2, "one record for one id");
    let _ = std::fs::remove_dir_all(&d);
}

/// The stages `s0`, `s1` with an approval, `s2` and `s3` with one.
fn four(t: &Tasks) {
    let fine = ok("fine", json!({}));
    let one = |id: &str, gate: &str| Stage { gate: gate.into(), ..stage(id, Arrangement::Sequence, &[("a", "qa", &fine)]) };
    save(t, "wf-p", vec![one("s0", ""), one("s1", "OK?"), one("s2", ""), one("s3", "OK?")]);
}

fn said(holds: bool) -> ConditionResult {
    ConditionResult { holds, count: None, word: Some("ran".into()), missing: false }
}

#[test]
fn a_condition_is_written_once_while_the_run_goes_and_one_that_does_not_hold_passes_the_stage_over() {
    let (t, _, d) = rig("condition-write");
    four(&t);
    let r = t.wfrun_start(&WfRunStart { workflow: "wf-p".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() }, "desktop").unwrap();
    wait_for("the approval of s1", || t.gate_list(&GateList::default()).unwrap().iter().any(|g| g.state == GateState::Pending));
    let write = |stage: &str, holds: bool| t.store.wfstage_condition(&r.id, stage, &said(holds)).unwrap();
    assert!(!write("s1", false), "a stage that has started");
    assert!(write("s2", false));
    assert!(!write("s2", true), "once");
    assert!(write("s3", true));
    let got = t.wfrun_get(&r.id).unwrap();
    let (s2, s3) = (&got.stages[2], &got.stages[3]);
    assert_eq!((s2.state, s2.passed_over, s2.condition.clone(), s2.note.as_deref()), (StepState::Skipped, true, Some(said(false)), Some("the condition is not true")));
    assert_eq!(s2.steps.iter().map(|p| (p.state, p.note.as_deref())).collect::<Vec<_>>(), vec![(StepState::Skipped, Some("the condition is not true"))]);
    assert_eq!((s3.state, s3.passed_over, s3.condition.clone()), (StepState::Pending, false, Some(said(true))));
    // s0 succeeded, s2 is passed over; s1 waits for its approval
    assert_eq!(got.progress.map(|p| (p.done, p.total)), Some((2, 4)));
    let sent = serde_json::to_value(s2).unwrap();
    assert!(sent["passedOver"] == true && sent.get("condition").is_none() && serde_json::to_value(s3).unwrap().get("passedOver").is_none(), "{sent}");
    t.wfrun_cancel(&r.id).unwrap();
    assert_eq!(run_state(&t, &r.id), crate::host_proto::RunState::Cancelled);
    t.store.conn_for_tests().execute("UPDATE wf_run_stages SET state = 'pending', condition = NULL WHERE run_id = ?1 AND stage = 's3'", [&r.id]).unwrap();
    assert!(!write("s3", false), "the run goes no more");
    let _ = std::fs::remove_dir_all(&d);
}

/// AC69, the read.
#[test]
fn a_gate_names_the_passed_over_stages_since_the_last_earlier_stage_with_a_gate() {
    let (t, _, d) = rig("passed-over-gate");
    four(&t);
    let grant = Grant { gates: vec![GateKind::AfterResult], ..Default::default() };
    let r = t.wfrun_start(&WfRunStart { workflow: "wf-p".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), grant: Some(grant), ..Default::default() }, "desktop").unwrap();
    let gates = || t.gate_list(&GateList::default()).unwrap();
    // every gate is approved as it comes, up to the last stage's own
    wait_for("the approval of s3", || {
        let all = gates();
        if all.iter().any(|g| g.stage.as_deref() == Some("s3")) {
            return true;
        }
        for g in all.into_iter().filter(|g| g.state == GateState::Pending) {
            let _ = t.gate_decide(&GateDecide { id: g.id, approve: true, ..Default::default() }, "desktop");
        }
        false
    });
    let named = || {
        let mut all: Vec<(String, bool, Vec<String>)> = gates().into_iter().map(|g| (g.stage.clone().unwrap_or_else(|| t.task(&g.task_id).unwrap().run.unwrap().stage), g.kind == GateKind::AfterResult, g.passed_over)).collect();
        all.sort();
        all
    };
    assert!(named().iter().all(|g| g.2.is_empty()), "nothing was passed over");
    let pass = |condition: &str| t.store.conn_for_tests().execute("UPDATE wf_run_stages SET state = 'skipped', condition = ?2 WHERE run_id = ?1 AND stage IN ('s0', 's2')", [&r.id, condition]).unwrap();
    assert_eq!(pass(r#"{"holds":false,"word":"ran"}"#), 2);
    let want = |stage: &str, result: bool, names: &[&str]| (stage.to_string(), result, names.iter().map(|n| n.to_string()).collect::<Vec<_>>());
    // the approval of a step's result is named too, and does not end the search
    let got = named();
    for g in [want("s1", false, &["Stage s0"]), want("s1", true, &["Stage s0"]), want("s3", false, &["Stage s2"])] {
        assert!(got.contains(&g), "{g:?} in {got:?}");
    }
    assert!(got.contains(&want("s0", true, &[])) && got.contains(&want("s2", true, &[])), "{got:?}");
    // a text that cannot be read passed nothing over
    pass("nonsense");
    assert!(named().iter().all(|g| g.2.is_empty()));
    assert!(t.wfrun_get(&r.id).unwrap().stages.iter().all(|s| !s.passed_over && s.condition.is_none()));
    let _ = std::fs::remove_dir_all(&d);
}
