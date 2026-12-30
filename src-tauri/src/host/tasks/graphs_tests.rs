//! Graphs in the store of a running host (docs/v5-run-canvas-spec.md 12.6 and 16.3).
use super::engine_tests::{ok, rig, run_state, save, stage, wait_for};
use super::items::{test_desktop, ItemDecider};
use super::*;
use crate::host::audit::{KeySource, MemKeys};
use crate::host::graph::graph_of;
use crate::host::runtime::claude::sandbox::allow_unfenced_for_tests;
use crate::host::store::{Decider, RetryStart, RETRY_SPENT, RETRY_UNSURE, RETRY_VOID};
use crate::host::{NoObserver, RING_BYTES};
use serde_json::json;
use std::path::Path;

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
        let mut all: Vec<(String, bool, Vec<String>)> = gates().into_iter().map(|g| (g.stage.clone().unwrap_or_else(|| t.task(&g.task_id).unwrap().run.unwrap().stage), g.kind == GateKind::AfterResult, g.passed_over.into_iter().map(|p| p.name).collect())).collect();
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

/// The stages `s1` and `s2` of the role `dev`, `s2` with the condition.
fn two(id: &str, condition: Option<Condition>) -> Workflow {
    let second = Stage { condition, ..stage("s2", Arrangement::Sequence, &[("b", "dev", "after")]) };
    Workflow { stages: vec![stage("s1", Arrangement::Sequence, &[("a", "dev", "first")]), second], ..flow(id, "Cond", "dev") }
}

fn after_s1(is: StageIs) -> Option<Condition> {
    Some(Condition::Stage { stage: "s1".into(), is })
}

fn put(t: &Tasks, workflow: Workflow, seen: Option<&Workflow>) -> Result<Workflow, ErrorBody> {
    t.workflow_put(&WorkflowPut { workflow, roles: vec![], seen: seen.cloned() }, None).map(|o| o.workflow)
}

/// AC3, AC38 and the put of 16.4.
#[test]
fn a_put_with_a_condition_makes_a_graph_that_only_the_new_reads_show() {
    let (t, _, d) = rig("graph-put");
    let chain = t.workflow_save(&two("wf-c", None)).unwrap();
    t.workflow_save(&flow("wf-other", "Other", "dev")).unwrap();
    let listed = || t.workflow_list().unwrap().into_iter().filter(|w| w.id != "wf-c").map(|w| serde_json::to_string(&w).unwrap()).collect::<Vec<_>>();
    let before = listed();
    let with = two("wf-c", after_s1(StageIs::Ran));
    let made = put(&t, with.clone(), Some(&chain)).unwrap();
    assert_eq!(made, with);
    assert_eq!(listed(), before, "the other workflows read as they did");
    assert!(t.workflow_list().unwrap().iter().all(|w| w.id != "wf-c") && t.store.wf_workflows().unwrap().len() == 1);
    assert_eq!((t.workflow_get("wf-c").unwrap_err().code, t.workflow_export("wf-c").unwrap_err().code), (ErrorCode::NotFound, ErrorCode::NotFound));
    assert_eq!(t.graph_list().unwrap().iter().map(|w| (w.id.as_str(), w.stages)).collect::<Vec<_>>(), vec![("wf-c", 2)]);
    assert_eq!(t.graph_get("wf-c").unwrap(), made);
    // the phone page, the bot and the API ask for a run by id, so they are told of both kinds
    let mut asked: Vec<String> = t.workflow_list_held().unwrap().into_iter().map(|w| w.id).collect();
    asked.sort();
    assert_eq!(asked, ["wf-c", "wf-other"]);
    assert_eq!(t.graph_get("wf-other").unwrap_err().code, ErrorCode::NotFound, "a stage chain is no graph");
    // what an older Desktop sends
    for (what, got) in [("save", t.workflow_save(&chain)), ("put", put(&t, chain.clone(), None))] {
        let e = got.expect_err(what);
        assert!(e.message.contains("is a graph") || e.message.contains("là một sơ đồ"), "{what}: {e:?}");
    }
    let e = put(&t, two("wf-c", after_s1(StageIs::PassedOver)), Some(&chain)).unwrap_err();
    assert!(e.code == ErrorCode::Exists && (e.message.contains("changed") || e.message.contains("đổi")), "{e:?}");
    // AC33 and AC35 at the put
    let changed = |f: &dyn Fn(&mut Stage)| {
        let mut w = made.clone();
        f(&mut w.stages[1]);
        w
    };
    for (what, bad) in [
        ("an approval", changed(&|s| s.gate = "OK?".into())),
        ("a push", changed(&|s| s.push = true)),
        ("by hand", changed(&|s| s.mode = StageMode::Manual)),
        ("a required check", changed(&|s| s.checks = vec!["test".into()])),
        ("itself", changed(&|s| s.condition = Some(Condition::Stage { stage: "s2".into(), is: StageIs::Ran }))),
    ] {
        assert_eq!(put(&t, bad, Some(&made)).unwrap_err().code, ErrorCode::InvalidArgs, "{what}");
    }
    assert_eq!(t.graph_get("wf-c").unwrap(), made, "nothing was written");
    // without its condition it stays a graph
    let without = put(&t, two("wf-c", None), Some(&made)).unwrap();
    assert_eq!((t.graph_get("wf-c").unwrap(), t.workflow_get("wf-c").unwrap_err().code), (without, ErrorCode::NotFound));
    let _ = std::fs::remove_dir_all(&d);
}

/// AC39 at the put, and at a start and "Chạy tiếp" with what is kept changed under the host. `workflow.put` alone takes a retry, and only
/// where the ends of a run can be confirmed (17.5, 17.8).
#[test]
fn a_retry_is_saved_by_a_put_alone_and_one_out_of_bounds_in_what_is_kept_starts_nothing() {
    let (t, _, d) = rig("graph-retry");
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    let said = |e: ErrorBody, en: &str, vi: &str| assert!(e.code == ErrorCode::InvalidArgs && (e.message.contains(en) || e.message.contains(vi)), "{en}: {e:?}");
    let with = |condition: Option<Condition>, extra: u32| {
        let mut w = two("wf-r", condition);
        w.stages[0].steps[0].retry = Some(Retry { extra, wait: 0 });
        w
    };
    let chain = t.workflow_save(&two("wf-r", None)).unwrap();
    t.registry.set_confirms_ends(false);
    for (what, w) in [("alone", with(None, 1)), ("with a condition", with(after_s1(StageIs::Ran), 1))] {
        said(put(&t, w, Some(&chain)).expect_err(what), "cannot confirm", "không xác nhận được");
        said(put(&t, with(None, 4), Some(&chain)).unwrap_err(), "1 to 3", "từ 1 đến 3");
    }
    t.registry.set_confirms_ends(true);
    said(t.workflow_save(&with(None, 1)).unwrap_err(), "no retry", "tự thử lại");
    // the Framework is taken by a host with no workflow yet
    let (empty, _, d2) = rig("graph-retry-empty");
    let took = empty.framework_import(&FrameworkImport { roles: vec![], workflows: vec![with(None, 1)] }).unwrap();
    assert_eq!((took.workflows, took.left), (0, vec!["wf-r".to_string()]));
    assert!(empty.workflow_list().unwrap().is_empty() && empty.graph_list().unwrap().is_empty());
    said(t.workflow_import(&WorkflowBundle { version: SCHEMA_VERSION, workflow: with(None, 1), roles: vec![] }).unwrap_err(), "no retry", "tự thử lại");
    assert_eq!(t.workflow_get("wf-r").unwrap(), chain, "nothing was written");
    assert!(t.graph_list().unwrap().is_empty());
    // a put makes a graph of it, and the policy is there
    let kept = put(&t, with(after_s1(StageIs::Ran), 1), Some(&chain)).unwrap();
    assert_eq!(kept.stages[0].steps[0].retry, Some(Retry { extra: 1, wait: 0 }));
    assert_eq!(t.graph_get("wf-r").unwrap().stages[0].steps[0].retry, Some(Retry { extra: 1, wait: 0 }));
    put(&t, two("wf-r", after_s1(StageIs::Ran)), Some(&kept)).unwrap();
    // changed under the host
    let start = WfRunStart { workflow: "wf-r".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() };
    let r = t.wfrun_start(&start, "desktop").unwrap();
    // the task of a step is no script of the fake runtime: the run fails, and can be gone on with
    wait_for("the run to end", || run_state(&t, &r.id) == crate::host_proto::RunState::Failed);
    let over = r#"{"extra":4,"wait":0}"#;
    assert_eq!(t.store.conn_for_tests().execute("UPDATE wf_runs SET snapshot = json_set(snapshot, '$.workflow.stages[0].steps[0].retry', json(?1)) WHERE id = ?2", [over, r.id.as_str()]).unwrap(), 1);
    said(t.wfrun_resume(&r.id, "desktop").unwrap_err(), "1 to 3", "từ 1 đến 3");
    assert_eq!(t.store.conn_for_tests().execute("UPDATE wf_graphs SET json = json_set(json, '$.nodes[0].retry', json(?1)) WHERE id = 'wf-r'", [over]).unwrap(), 1);
    said(t.wfrun_start(&start, "desktop").unwrap_err(), "1 to 3", "từ 1 đến 3");
    t.cancel_all_runs();
    let _ = std::fs::remove_dir_all(&d);
    let _ = std::fs::remove_dir_all(&d2);
}

/// A monitor's rule and a column rule over `workflow`, each approved; their ids.
fn rules(t: &Tasks, d: &Path, desk: &ItemDecider, workflow: &str) -> (String, String) {
    let folder = d.join("repo");
    std::fs::create_dir_all(folder.join(".git")).unwrap();
    std::fs::write(folder.join(".git").join("config"), "").unwrap();
    let repo = crate::host::repoid::main_worktree(&folder).unwrap();
    let rule = MonitorRule { per_hour: 2, permissions: Some(PermissionsArg { mode: Some("acceptEdits".into()), ..Default::default() }), limits: Some(LimitsArg { max_seconds: Some(600), ..Default::default() }), model: None, effort: None };
    let m = HostMonitor { name: "Feed".into(), repo: repo.clone(), every_sec: 60, kind: "custom".into(), tool: "shell".into(), requests: vec![MonitorRequest { argv: vec!["true".into()], ..Default::default() }], workflow: workflow.into(), prompt: "{{events}}".into(), rule: Some(rule.clone()), ..Default::default() };
    let monitor = t.monitor_save(&m, CLIENT_DESKTOP).unwrap().id;
    let column = ColumnRule { id: String::new(), repo, status: ItemStatus::Todo, workflow: workflow.into(), prompt: "Fix the ticket".into(), rule, state: String::new(), approval_hash: String::new(), void: None, approved_at: None, refused: None, created_at: String::new() };
    let column = t.column_rule_save(&column, desk).unwrap().id;
    (monitor, column)
}

/// AC65.
#[test]
fn a_condition_that_comes_changes_and_goes_voids_each_approved_rule() {
    let (t, _, d) = rig("graph-rules");
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    allow_unfenced_for_tests(&d);
    let desk = test_desktop(&d);
    let chain = t.workflow_save(&two("wf-r", None)).unwrap();
    let (monitor, column) = rules(&t, &d, &desk, "wf-r");
    let state = || {
        let m = t.monitor_list(CLIENT_DESKTOP).unwrap().into_iter().find(|m| m.id == monitor).unwrap();
        let c = t.column_rule_list(&ColumnRuleList::default(), &desk).unwrap().rules.into_iter().find(|c| c.id == column).unwrap();
        (m.rule_on, m.rule_void, c.state, c.void, c.approval_hash)
    };
    let approve = || {
        t.monitor_rule_approve(&monitor, None, CLIENT_DESKTOP).unwrap();
        let shown = state().4;
        t.column_rule_approve(&ColumnRuleApprove { id: column.clone(), approval_hash: shown }, &desk).unwrap();
        let got = state();
        assert_eq!((got.0, got.2.as_str()), (true, "armed"), "{got:?}");
    };
    approve();
    let as_chain = t.rule_content("wf-r");
    let stages = chain.stages.clone();
    let mut seen = chain;
    // the last one has the stages of the chain that was approved first, and is a graph
    for (what, condition) in [("comes", after_s1(StageIs::Ran)), ("changes", after_s1(StageIs::PassedOver)), ("goes", None)] {
        seen = put(&t, two("wf-r", condition), Some(&seen)).unwrap();
        let got = state();
        assert_eq!((got.0, got.1.as_deref(), got.2.as_str(), got.3.as_deref()), (false, Some("workflow"), "void", Some("workflow")), "a condition that {what}: {got:?}");
        approve();
    }
    // the same stages, and yet another content: the kind of the record is in the hash (12.8)
    assert_eq!(t.graph_get("wf-r").unwrap().stages, stages);
    assert_ne!(t.rule_content("wf-r"), as_chain);
    let _ = std::fs::remove_dir_all(&d);
}

/// AC67: what 0.0.22 approved stays approved over step 44, by the same hash.
#[test]
fn rules_approved_on_a_store_of_0_0_22_still_hold_after_step_44() {
    let d = std::env::temp_dir().join(format!("iketerm-graphs-old-rules-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    {
        let c = rusqlite::Connection::open(crate::host::store::db_path(&d)).unwrap();
        c.execute_batch(include_str!("../testdata/v0-0-22-store.sql")).unwrap();
        c.execute_batch(include_str!("../testdata/v0-0-22-rules.sql")).unwrap();
    }
    let log = EventLog::open(&d.join("events"), 1).unwrap();
    let t = Tasks::new(Store::open(&d).unwrap(), log, Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    allow_unfenced_for_tests(&d);
    let desk = test_desktop(&d);
    let content = t.rule_content("wf-rule");
    let m = t.monitor_list(CLIENT_DESKTOP).unwrap().remove(0);
    assert_eq!((m.rule_on, m.rule_void.as_deref(), m.rule_content.as_deref()), (true, None, Some(content.as_str())), "the monitor's rule");
    let c = t.column_rule_list(&ColumnRuleList::default(), &desk).unwrap().rules.remove(0);
    assert_eq!((c.state.as_str(), c.void.as_deref()), ("armed", None), "the column rule");
    // the start a rule makes, with the content its approval bound
    let start = WfRunStart { workflow: "wf-rule".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() };
    let run = t.wfrun_start_in(&start, &Decider::by(format!("rule:{}", m.id)), None, None, Some(&content)).map_err(ErrorBody::from).expect("it may start");
    wait_for("the run to end", || run_state(&t, &run.id) != crate::host_proto::RunState::Running);
    let _ = std::fs::remove_dir_all(&d);
}

/// 17.3: what a store made by step 44 holds reads and holds as before over step 45, and a host of 44 steps then refuses it.
#[test]
fn a_store_of_step_44_opens_as_it_was_and_the_host_of_44_steps_then_refuses_it() {
    let d = std::env::temp_dir().join(format!("iketerm-graphs-step45-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    {
        let c = rusqlite::Connection::open(crate::host::store::db_path(&d)).unwrap();
        c.execute_batch(include_str!("../testdata/v0-0-22-store.sql")).unwrap();
        c.execute_batch(include_str!("../testdata/v0-0-22-rules.sql")).unwrap();
    }
    let steps = crate::host::store::migrations();
    drop(Store::open_steps(&d, &steps[..44]).unwrap());
    let db = || rusqlite::Connection::open(crate::host::store::db_path(&d)).unwrap();
    let count = |sql: &str| db().query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
    let (runs, tries) = (count("SELECT COUNT(*) FROM wf_runs"), count("SELECT COUNT(*) FROM executions"));
    let s = Store::open(&d).unwrap();
    let old = s.wfrun_get("wr-old").unwrap().unwrap();
    assert!(old.stages.iter().flat_map(|s| &s.steps).all(|p| p.state == StepState::Succeeded && p.retry.is_none()), "{old:?}");
    assert_eq!((count("SELECT COUNT(*) FROM wf_runs"), count("SELECT COUNT(*) FROM executions")), (runs, tries));
    assert_eq!(count("SELECT COUNT(*) FROM wf_runs WHERE restarted != 0") + count("SELECT COUNT(*) FROM executions WHERE retry IS NOT NULL OR gone IS NOT NULL"), 0);
    assert_eq!(count("SELECT floor FROM store_floor WHERE step = 45"), 45);
    drop(s);
    let err = Store::open_steps(&d, &steps[..44]).err().expect("a host of 44 steps is refused");
    assert!(err.contains("version 45, newer than this host knows (44)"), "{err}");
    let _ = std::fs::remove_dir_all(&d);
}

/// A run of `two` whose first step failed, set back to a step that runs under the policy `{extra, wait: 30}`: what the engine finds when it asks
/// for a retry. Answers the run and the Task of the step.
fn failed_step(t: &Tasks, d: &Path, extra: u32) -> (String, String) {
    t.workflow_save(&two("wf-t", None)).unwrap();
    let start = WfRunStart { workflow: "wf-t".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() };
    let run = t.wfrun_start(&start, "desktop").unwrap().id;
    wait_for("the run to end", || run_state(t, &run) == crate::host_proto::RunState::Failed);
    // the test writes its own state by SQL from here: no late pass of the engine may act on it
    super::engine::PAUSED_RUNS.lock().unwrap_or_else(|e| e.into_inner()).push(run.clone());
    drop(t.sched.lock().unwrap_or_else(|e| e.into_inner()));
    let policy = json!({ "extra": extra, "wait": 30 }).to_string();
    let c = t.store.conn_for_tests();
    c.execute("UPDATE wf_runs SET state = 'running', snapshot = json_set(snapshot, '$.workflow.stages[0].steps[0].retry', json(?2)) WHERE id = ?1", [&run, &policy]).unwrap();
    c.execute("UPDATE wf_run_steps SET state = 'running' WHERE run_id = ?1 AND stage = 's1'", [&run]).unwrap();
    drop(c);
    let task = t.store.wfrun_get(&run).unwrap().unwrap().stages[0].steps[0].task.clone().unwrap();
    (run, task)
}

fn sql_policy(t: &Tasks, run: &str, policy: &str) {
    t.store.conn_for_tests().execute("UPDATE wf_runs SET snapshot = json_set(snapshot, '$.workflow.stages[0].steps[0].retry', json(?2)) WHERE id = ?1", [run, policy]).unwrap();
}

fn wait_of(attempt: u32) -> RetryWait {
    RetryWait { attempt, after: "failed".into(), at: "2027-01-01T00:00:00.000Z".into(), wait: 0 }
}

/// 17.3: a wait is written for the lần chạy that comes and no other; a retry is made only from it, once, after the confirmation and within the
/// policy, with its row in the record.
#[test]
fn a_retry_is_made_once_from_the_wait_that_fits_and_only_after_the_attempt_before_is_confirmed_ended() {
    let (t, _, d) = rig("graph-retry-writes");
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    let (run, task) = failed_step(&t, &d, 2);
    let signer = t.audit_signer(crate::host::audit::Class::Refused).unwrap();
    let step = || t.store.wfrun_get(&run).unwrap().unwrap().stages[0].steps[0].clone();
    let tries = || t.store.executions_of(&task).unwrap().len();
    let make = |number: u32| {
        let retry = RetryStart { run: &run, stage: "s1", step: "a", number, by: "desktop", signer: &signer };
        t.store.execution_create_as(&task, "", "fake", RunMode::Headless, Some("desktop"), None, None, None, Some(&retry))
    };
    let write = |attempt: u32| t.store.wfstep_wait(&run, "s1", "a", &wait_of(attempt)).unwrap();
    assert_eq!(make(1).unwrap_err(), RETRY_VOID, "no wait");
    assert_eq!((write(3), write(1), step().retry), (false, false, None), "not the lần chạy that comes");
    assert!(t.store.step_unread(&run, false).unwrap(), "a step whose lần chạy ended is unread");
    assert!(write(2));
    // the policy's seconds, not those handed in
    assert_eq!((step().state, step().retry), (StepState::Running, Some(RetryWait { wait: 30, ..wait_of(2) })));
    assert!(!t.store.step_unread(&run, false).unwrap(), "a step that waits is not");
    assert_eq!(make(1).unwrap_err(), RETRY_UNSURE);
    let first = t.store.executions_of(&task).unwrap()[0].id.clone();
    t.store.execution_gone_set(&first).unwrap();
    assert_eq!(make(2).unwrap_err(), RETRY_VOID, "not the number of this retry");
    // no record, no retry
    t.store.fail_audit_kind_for_tests(Some("wfrun.retried"));
    assert!(make(1).is_err());
    assert_eq!((tries(), step().retry.map(|w| w.attempt)), (1, Some(2)), "nothing was written");
    t.store.fail_audit_kind_for_tests(None);
    let second = make(1).unwrap();
    assert_eq!((second.attempt, step().retry), (2, None));
    let kept: Option<String> = t.store.conn_for_tests().query_row("SELECT retry_wait FROM wf_run_steps WHERE run_id = ?1 AND stage = 's1' AND step = 'a'", [&run], |r| r.get(0)).unwrap();
    assert_eq!(kept, None, "the wait the retry was made from is gone, so it is not counted twice");
    let row = t.store.audit_rows().unwrap().into_iter().find(|r| r.kind == "wfrun.retried").unwrap();
    assert_eq!((row.target_kind.as_str(), row.target_id, row.rev_before, row.rev_after), ("run_node", format!("{run}:s1:a"), Some(1), Some(2)));
    assert_eq!((row.from_state.as_deref(), row.to_state.as_deref(), row.outcome), (Some("failed"), Some("running"), None));
    assert_eq!(make(1).unwrap_err(), RETRY_VOID, "once");
    // the second retry, after a restart, is the last the policy has
    let c = t.store.conn_for_tests();
    let end = "UPDATE executions SET observed = 'exited', outcome = 'failed', gone = 1 WHERE task_id = ?1";
    c.execute(end, [&task]).unwrap();
    c.execute("UPDATE wf_runs SET restarted = 1 WHERE id = ?1", [&run]).unwrap();
    drop(c);
    assert!(write(3));
    // the stop is read where the lần chạy is made: what nobody started by hand is not retried while it is on
    t.store.conn_for_tests().execute("UPDATE host_guard SET stopped_at = 'x' WHERE id = 1", []).unwrap();
    for by in ["rule:r1", "restart:desktop"] {
        let by_others = RetryStart { run: &run, stage: "s1", step: "a", number: 2, by, signer: &signer };
        assert!(t.store.execution_create_as(&task, "", "fake", RunMode::Headless, Some("desktop"), None, None, None, Some(&by_others)).is_err(), "{by}");
    }
    t.store.conn_for_tests().execute("UPDATE host_guard SET stopped_at = NULL WHERE id = 1", []).unwrap();
    assert_eq!(tries(), 2, "nothing was written");
    // a policy outside its bounds in what is kept of the run is none
    let policy = |extra: u32, wait: u32| sql_policy(&t, &run, &format!("{{\"extra\":{extra},\"wait\":{wait}}}"));
    for (extra, wait) in [(9, 30), (2, 601), (0, 30)] {
        policy(extra, wait);
        assert_eq!(make(2).unwrap_err(), RETRY_SPENT, "{extra} {wait}");
    }
    policy(2, 30);
    make(2).unwrap();
    assert!(t.store.audit_rows().unwrap().iter().any(|r| r.kind == "wfrun.retried" && r.outcome.as_deref() == Some("restarted")));
    t.store.conn_for_tests().execute(end, [&task]).unwrap();
    assert!(write(4), "the run has retries left");
    assert_eq!((make(3).unwrap_err().as_str(), tries()), (RETRY_SPENT, 3));
    let _ = std::fs::remove_dir_all(&d);
}

/// AC49: ten for a run over its whole life, those that wait counted.
#[test]
fn a_run_has_ten_retries_and_those_that_wait_are_counted() {
    let (t, _, d) = rig("graph-retry-cap");
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    let (run, task) = failed_step(&t, &d, 3);
    let signer = t.audit_signer(crate::host::audit::Class::Refused).unwrap();
    // eight retries that other steps of the run made, and one that waits
    let other = t.store.task_create(&NewTask { title: "other".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap().id;
    let c = t.store.conn_for_tests();
    c.execute("UPDATE tasks SET run_id = ?2 WHERE id = ?1", [&other, &run]).unwrap();
    let made = |n: u32| {
        c.execute("INSERT INTO executions (id, task_id, attempt, session, desired, observed, started_at, retry) VALUES ('ex-' || ?2, ?1, ?2, 's' || ?2, 'running', 'exited', 'x', 1)", rusqlite::params![other, n]).unwrap();
    };
    (1..=8).for_each(&made);
    c.execute("UPDATE wf_run_steps SET retry_wait = '{}' WHERE run_id = ?1 AND stage = 's2'", [&run]).unwrap();
    c.execute("UPDATE executions SET gone = 1 WHERE task_id = ?1", [&task]).unwrap();
    drop(c);
    let write = || t.store.wfstep_wait(&run, "s1", "a", &wait_of(2)).unwrap();
    assert!(write(), "nine taken");
    assert!(write(), "its own wait is not counted against it");
    t.store.conn_for_tests().execute("INSERT INTO executions (id, task_id, attempt, session, desired, observed, started_at, retry) VALUES ('ex-9', ?1, 9, 's9', 'running', 'exited', 'x', 1)", [&other]).unwrap();
    assert!(!write(), "ten taken");
    let retry = RetryStart { run: &run, stage: "s1", step: "a", number: 1, by: "desktop", signer: &signer };
    let refused = t.store.execution_create_as(&task, "", "fake", RunMode::Headless, Some("desktop"), None, None, None, Some(&retry)).unwrap_err();
    assert_eq!(refused, RETRY_SPENT, "counted again where the lần chạy is made");
    let _ = std::fs::remove_dir_all(&d);
}

/// 17.3: only a step that runs holds a wait, whoever writes its state.
#[test]
fn a_wait_is_cleared_by_every_write_that_leaves_the_step_not_running() {
    let (t, _, d) = rig("graph-retry-clear");
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    let (run, _) = failed_step(&t, &d, 1);
    let signer = t.audit_signer(crate::host::audit::Class::Refused).unwrap();
    let held = || t.store.conn_for_tests().query_row("SELECT COUNT(retry_wait) FROM wf_run_steps WHERE run_id = ?1", [&run], |r| r.get::<_, i64>(0)).unwrap();
    let wait = |run_state: &str, stage_state: &str| {
        let c = t.store.conn_for_tests();
        c.execute("UPDATE wf_runs SET state = ?2 WHERE id = ?1", [run.as_str(), run_state]).unwrap();
        c.execute("UPDATE wf_run_stages SET state = ?2, condition = NULL WHERE run_id = ?1 AND stage = 's1'", [run.as_str(), stage_state]).unwrap();
        c.execute("UPDATE wf_run_steps SET state = 'running', retry_wait = '{\"attempt\":2}' WHERE run_id = ?1 AND stage = 's1'", [&run]).unwrap();
    };
    // a wait for a lần chạy that has come is void: it is not read
    wait("running", "running");
    let read_of = |attempt: u32| {
        let kept = format!("{{\"attempt\":{attempt},\"after\":\"failed\",\"at\":\"x\"}}");
        t.store.conn_for_tests().execute("UPDATE wf_run_steps SET retry_wait = ?2 WHERE run_id = ?1 AND stage = 's1'", [&run, &kept]).unwrap();
        t.store.wfrun_get(&run).unwrap().unwrap().stages[0].steps[0].retry.is_some()
    };
    assert_eq!((read_of(2), read_of(1)), (true, false));
    wait("running", "running");
    t.store.wfstep_set(&run, "s1", "a", StepState::Running, Some("note")).unwrap();
    assert_eq!(held(), 1, "it still runs");
    for state in [StepState::Succeeded, StepState::Failed, StepState::Cancelled, StepState::Skipped, StepState::Pending] {
        wait("running", "running");
        t.store.wfstep_set(&run, "s1", "a", state, None).unwrap();
        assert_eq!(held(), 0, "{state:?}");
    }
    wait("running", "running");
    t.store.wfstage_end(&run, "s1", StepState::Failed, None, "desktop", &signer).unwrap();
    assert_eq!(held(), 0, "a stage said to have failed");
    wait("running", "running");
    t.store.wfstage_next_round(&run, "s1").unwrap();
    assert_eq!(held(), 0, "the next round");
    wait("running", "pending");
    let passed = ConditionResult { holds: false, count: Some(0), word: None, missing: false };
    assert!(t.store.wfstage_condition(&run, "s1", &passed).unwrap());
    assert_eq!(held(), 0, "a stage passed over");
    wait("failed", "failed");
    assert!(t.store.wfrun_resume(&run, &[crate::host_proto::RunState::Failed], &["s1".to_string()], "desktop", &[], &signer).unwrap());
    assert_eq!(held(), 0, "gone on with");
    let _ = std::fs::remove_dir_all(&d);
}

/// AC65: a retry policy that comes, changes or goes is another content, so what was approved for the one before is void.
#[test]
fn a_retry_that_comes_changes_and_goes_voids_each_approved_rule() {
    let (t, _, d) = rig("graph-retry-rules");
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    t.registry.set_confirms_ends(true);
    allow_unfenced_for_tests(&d);
    let desk = test_desktop(&d);
    let chain = t.workflow_save(&two("wf-r", None)).unwrap();
    let (monitor, column) = rules(&t, &d, &desk, "wf-r");
    let state = || {
        let m = t.monitor_list(CLIENT_DESKTOP).unwrap().into_iter().find(|m| m.id == monitor).unwrap();
        let c = t.column_rule_list(&ColumnRuleList::default(), &desk).unwrap().rules.into_iter().find(|c| c.id == column).unwrap();
        (m.rule_on, m.rule_void, c.state, c.void, c.approval_hash)
    };
    let approve = || {
        t.monitor_rule_approve(&monitor, None, CLIENT_DESKTOP).unwrap();
        let shown = state().4;
        t.column_rule_approve(&ColumnRuleApprove { id: column.clone(), approval_hash: shown }, &desk).unwrap();
        assert_eq!((state().0, state().2.as_str()), (true, "armed"));
    };
    approve();
    let mut seen = chain;
    for (what, retry) in [("comes", Some(Retry { extra: 1, wait: 0 })), ("changes its tries", Some(Retry { extra: 2, wait: 0 })), ("changes its wait", Some(Retry { extra: 2, wait: 30 })), ("goes", None)] {
        let mut w = two("wf-r", None);
        w.stages[0].steps[0].retry = retry;
        seen = put(&t, w, Some(&seen)).unwrap();
        let got = state();
        assert_eq!((got.0, got.1.as_deref(), got.2.as_str(), got.3.as_deref()), (false, Some("workflow"), "void", Some("workflow")), "a policy that {what}: {got:?}");
        approve();
    }
    let _ = std::fs::remove_dir_all(&d);
}

/// AC68: what runs a workflow by its id runs a graph, and a required check that goes with a graph is recorded.
#[test]
fn a_start_runs_a_graph_and_a_check_it_loses_is_recorded() {
    let (t, _, d) = rig("graph-start");
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    let fine = ok("fine", json!({}));
    let mut w = two("wf-s", after_s1(StageIs::Ran));
    w.stages[0].steps[0].task = fine.clone();
    w.stages[1].steps[0].task = fine;
    let made = put(&t, w, None).unwrap();
    let r = t.wfrun_start(&WfRunStart { workflow: "wf-s".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() }, "desktop").unwrap();
    wait_for("the run to end", || run_state(&t, &r.id) == crate::host_proto::RunState::Done);
    let kept: Value = serde_json::from_str(&t.store.wfrun_snapshot(&r.id).unwrap()).unwrap();
    assert_eq!((kept["graph"].as_bool(), kept["workflow"]["stages"][1]["condition"]["stage"].as_str()), (Some(true), Some("s1")));
    t.wfrun_nodes(&r.id).expect("the run's page reads what it kept");
    let lost = || t.store.audit_rows().unwrap().iter().filter(|r| r.kind == "workflow.checks_removed").count();
    let mut checked = made.clone();
    checked.stages[0].checks = vec!["test".into()];
    let checked = put(&t, checked, Some(&made)).unwrap();
    assert_eq!(lost(), 0);
    let again = put(&t, made.clone(), Some(&checked)).unwrap();
    assert_eq!(lost(), 1, "the put that takes it away");
    put(&t, checked, Some(&again)).unwrap();
    t.workflow_delete("wf-s").unwrap();
    assert_eq!((lost(), t.graph_list().unwrap().len()), (2, 0), "and the delete");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_graph_that_cannot_be_read_stops_only_its_own_and_can_be_deleted() {
    let (t, _, d) = rig("graph-unread");
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    t.role_save(&Role { id: "rev".into(), name: "Rev".into(), instruction: "You review.".into(), ..Default::default() }).unwrap();
    let drawn = graph_of(&flow("wf-bad", "Broken", "rev"));
    t.store.graph_put(&drawn, &[], None).unwrap();
    assert_eq!(t.store.graph("wf-bad").unwrap(), Some(drawn));
    t.store.conn_for_tests().execute("UPDATE wf_graphs SET json = X'ff00' WHERE id = 'wf-bad'", []).unwrap();
    assert!(t.store.graph("wf-bad").is_err() && t.store.graph("wf-none").unwrap().is_none());
    // every other write goes on
    let other = t.workflow_save(&two("wf-2", None)).unwrap();
    put(&t, two("wf-2", after_s1(StageIs::Ran)), Some(&other)).unwrap();
    t.workflow_import(&WorkflowBundle { version: SCHEMA_VERSION, workflow: flow("wf-in", "In", "dev"), roles: vec![] }).unwrap();
    assert_eq!(t.workflow_save(&flow("wf-3", "broken", "dev")).unwrap_err().code, ErrorCode::Exists, "its name is still its own");
    // its own is refused, by name
    let said = |e: ErrorBody| assert!(e.code == ErrorCode::Internal && e.message.contains("wf-bad"), "{e:?}");
    said(t.workflow_save(&flow("wf-bad", "Mine", "dev")).unwrap_err());
    said(put(&t, flow("wf-bad", "Mine", "dev"), None).unwrap_err());
    said(t.graph_get("wf-bad").unwrap_err());
    let start = WfRunStart { workflow: "wf-bad".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() };
    said(t.wfrun_start(&start, "desktop").unwrap_err());
    // it may use any Role, so none is deleted while it is there
    said(t.role_delete("rev").unwrap_err());
    let ids = |all: Vec<WorkflowSummary>| all.into_iter().map(|w| w.id).collect::<Vec<_>>();
    assert!(t.graph_list().unwrap().iter().any(|w| w.id == "wf-bad" && w.name == "Broken" && w.stages == 0), "seen, to be deleted");
    assert!(!ids(t.workflow_list_held().unwrap()).contains(&"wf-bad".into()), "and nothing is asked to run it");
    t.workflow_delete("wf-bad").unwrap();
    assert!(t.store.audit_rows().unwrap().iter().any(|r| r.kind == "workflow.checks_removed" && r.outcome.as_deref() == Some("unreadable")), "it may have had checks");
    t.role_delete("rev").unwrap();
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_stage_chain_that_holds_a_condition_in_its_row_or_its_snapshot_runs_nothing() {
    let (t, _, d) = rig("chain-condition");
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    save(&t, "wf-h", vec![stage("s1", Arrangement::Sequence, &[("a", "qa", &ok("fine", json!({})))]), stage("s2", Arrangement::Sequence, &[("b", "qa", r#"[{"event":"started"},{"event":"hang"}]"#)])]);
    let start = WfRunStart { workflow: "wf-h".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() };
    let r = t.wfrun_start(&start, "desktop").unwrap();
    wait_for("s2 to run", || t.wfrun_get(&r.id).unwrap().stages[1].state == StepState::Running);
    t.wfrun_cancel(&r.id).unwrap();
    // a condition that keeps every rule
    let holds = r#"{"fact":"stage","stage":"s1","is":"ran"}"#;
    let refused = |what: &str, e: ErrorBody| assert!(e.code == ErrorCode::InvalidArgs && (e.message.contains("takes no condition") || e.message.contains("không nhận điều kiện")), "{what}: {e:?}");
    {
        let c = t.store.conn_for_tests();
        assert_eq!(c.execute("UPDATE wf_runs SET snapshot = json_set(snapshot, '$.workflow.stages[1].condition', json(?1)) WHERE id = ?2", [holds, r.id.as_str()]).unwrap(), 1);
    }
    refused("a resume", t.wfrun_resume(&r.id, "desktop").unwrap_err());
    t.store.conn_for_tests().execute("UPDATE wf_workflows SET json = json_set(json, '$.stages[1].condition', json(?1)) WHERE id = 'wf-h'", [holds]).unwrap();
    refused("a start", t.wfrun_start(&start, "desktop").unwrap_err());
    assert_eq!(t.rule_content("wf-h"), "", "and no rule is approved over it");
    // the owner may still write over it
    let mut clean = t.workflow_get("wf-h").unwrap();
    clean.stages[1].condition = None;
    t.workflow_save(&clean).unwrap();
    t.wfrun_start(&start, "desktop").unwrap();
    t.cancel_all_runs();
    let _ = std::fs::remove_dir_all(&d);
}
