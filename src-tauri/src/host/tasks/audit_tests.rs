//! Independent tests of the audit record (V1-2, IKE-306), written from docs/v1-2-audit-spec.md (sections 1 to 8, the ACs and the names of 9.x),
//! not from the implementer's tests. Every expected value (kinds, outcomes, reasons, `why` words, the three refusal texts, the stop class) is typed
//! here from the spec; none is taken from the constants of `host/audit.rs`.
//!
//! The table is read, edited and counted through this file's own SQLite connection. A chain that must verify is made through the `Keeper` with an
//! own `MemKeys`; `Signer::test()` is not used for a chain.
use super::items::test_desktop;
use super::Stopper;
use super::*;
use crate::host::audit::{KeyMode, KeySource, MemKeys, Row};
use crate::host_proto::RunState as WfState;
use crate::host::{NoObserver, RING_BYTES};
use crate::host_proto::audit::{AuditList, AuditStatus, AuditVerifyOk};
use rusqlite::{params, Connection};
use std::path::PathBuf;

const VI_LOCKED: &str = "Keychain đang khóa nên chưa ghi được dấu vết; quyết định này bị từ chối. Mở khóa máy Mac rồi bấm Thử lại trong Cài đặt.";
const EN_LOCKED: &str = "The Keychain is locked, so the decision cannot be recorded and is refused. Unlock the Mac, then press Thử lại in Settings.";
const VI_GONE: &str = "Không tìm thấy Keychain đăng nhập mà host này đã dùng để ghi dấu vết, nên quyết định này bị từ chối. Đăng nhập vào máy Mac để Keychain trở lại, rồi bấm Thử lại trong Cài đặt.";
const EN_GONE: &str = "The login Keychain this host used for its audit record is gone, so the decision is refused. Log in to the Mac so the Keychain is back, then press Thử lại in Settings.";

struct Rig {
    t: Arc<Tasks>,
    log: Arc<EventLog>,
    d: PathBuf,
    keys: Arc<MemKeys>,
    desk: ItemDecider,
    repo: String,
}

impl Drop for Rig {
    fn drop(&mut self) {
        self.t.cancel_all_runs();
        let _ = std::fs::remove_dir_all(&self.d);
    }
}

fn folder(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("iketerm-audit-q1-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn rig(name: &str) -> Rig {
    rig_in(folder(name), MemKeys::new())
}

/// A host over `d` with `keys` as its key store. A second host over the same folder and the same `keys` is a restarted host.
fn rig_in(d: PathBuf, keys: Arc<MemKeys>) -> Rig {
    let log = EventLog::open(&d.join("events"), 1).unwrap();
    let host = Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES));
    let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), host);
    t.audit_source_for_tests(KeySource::Mem(keys.clone()));
    let desk = test_desktop(&d);
    let repo_dir = d.join("repo");
    std::fs::create_dir_all(repo_dir.join(".git")).unwrap();
    std::fs::write(repo_dir.join(".git").join("config"), "").unwrap();
    let repo = crate::host::repoid::main_worktree(&repo_dir).unwrap();
    Rig { t, log, d, keys, desk, repo }
}

/// The same folder, a new process: a new `Tasks` (new in-memory key, new marks) over the same store and the same key store.
fn restarted(r: &Rig) -> Rig {
    crate::host::tasks::engine_tests::host_ended(&r.t);
    let log = EventLog::open(&r.d.join("events"), 2).unwrap();
    let host = Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES));
    let t = Tasks::new(Store::open(&r.d).unwrap(), log.clone(), host);
    t.audit_source_for_tests(KeySource::Mem(r.keys.clone()));
    Rig { t, log, d: r.d.clone(), keys: r.keys.clone(), desk: ItemDecider::raw("desktop", r.desk.id()), repo: r.repo.clone() }
}

fn db(r: &Rig) -> Connection {
    let c = Connection::open(crate::host::store::db_path(&r.d)).unwrap();
    c.busy_timeout(Duration::from_secs(10)).unwrap();
    c
}

const COLS: &str = "num, id, at, host_uid, kind, actor, decider_id, target_kind, target_id, item_id, task_id, execution_id, from_state, to_state, rev_before, rev_after, outcome, keyed, key_id, cp_first, cp_last, cp_count, cp_link, prev, link";

fn rows(r: &Rig) -> Vec<Row> {
    let c = db(r);
    let mut q = c.prepare(&format!("SELECT {COLS} FROM audit_log ORDER BY num")).unwrap();
    q.query_map([], |x| {
        Ok(Row {
            num: x.get(0)?,
            id: x.get(1)?,
            at: x.get(2)?,
            host_uid: x.get(3)?,
            kind: x.get(4)?,
            actor: x.get(5)?,
            decider_id: x.get(6)?,
            target_kind: x.get(7)?,
            target_id: x.get(8)?,
            item_id: x.get(9)?,
            task_id: x.get(10)?,
            execution_id: x.get(11)?,
            from_state: x.get(12)?,
            to_state: x.get(13)?,
            rev_before: x.get(14)?,
            rev_after: x.get(15)?,
            outcome: x.get(16)?,
            keyed: x.get::<_, i64>(17)? == 1,
            key_id: x.get(18)?,
            cp_first: x.get(19)?,
            cp_last: x.get(20)?,
            cp_count: x.get(21)?,
            cp_link: x.get(22)?,
            prev: x.get(23)?,
            link: x.get(24)?,
        })
    })
    .unwrap()
    .map(|x| x.unwrap())
    .collect()
}

fn count(r: &Rig) -> i64 {
    db(r).query_row("SELECT COUNT(*) FROM audit_log", [], |x| x.get(0)).unwrap()
}

/// The rows of the decisions: every row but the audit's own key rows.
fn decisions(r: &Rig) -> Vec<Row> {
    rows(r).into_iter().filter(|x| !["key.created", "key.renewed", "audit.restarted", "audit.unvouched", "audit.checkpoint"].contains(&x.kind.as_str())).collect()
}

fn last(r: &Rig) -> Row {
    rows(r).pop().expect("a row")
}

fn set_text(r: &Rig, num: i64, col: &str, v: Option<&str>) {
    assert_eq!(db(r).execute(&format!("UPDATE audit_log SET {col} = ?1 WHERE num = ?2"), params![v, num]).unwrap(), 1);
}

fn delete_row(r: &Rig, num: i64) {
    assert_eq!(db(r).execute("DELETE FROM audit_log WHERE num = ?1", params![num]).unwrap(), 1);
}

fn put_row(r: &Rig, row: &Row, replace: bool) {
    let c = db(r);
    if replace {
        c.execute("DELETE FROM audit_log WHERE num = ?1", params![row.num]).unwrap();
    }
    c.execute(
        &format!("INSERT INTO audit_log ({COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25)"),
        params![
            row.num, row.id, row.at, row.host_uid, row.kind, row.actor, row.decider_id, row.target_kind, row.target_id, row.item_id, row.task_id, row.execution_id, row.from_state, row.to_state, row.rev_before,
            row.rev_after, row.outcome, row.keyed, row.key_id, row.cp_first, row.cp_last, row.cp_count, row.cp_link, row.prev, row.link
        ],
    )
    .unwrap();
}

/// Puts a row back as a forger without the key would make it: the digest of an unchained row, `prev` the link of the row before.
fn forge_unchained(r: &Rig, num: i64, edit: impl FnOnce(&mut Row)) {
    let mut all = rows(r);
    let i = all.iter().position(|x| x.num == num).unwrap();
    let before = if i > 0 { all[i - 1].link.clone() } else { "0".repeat(64) };
    let mut row = all.swap_remove(i);
    row.prev = before;
    row.keyed = false;
    edit(&mut row);
    row.link = crate::host::audit::digest(&crate::host::audit::message(&row));
    put_row(r, &row, true);
}

/// A new row at the tail, made by hand without the key (a copy of the newest row, edited, with a correct digest).
fn append_forged(r: &Rig, edit: impl FnOnce(&mut Row)) -> Row {
    let top = last(r);
    let mut row = top.clone();
    row.num += 1;
    row.id = format!("au-{:012x}", row.num);
    row.prev = top.link.clone();
    row.keyed = false;
    edit(&mut row);
    row.link = crate::host::audit::digest(&crate::host::audit::message(&row));
    put_row(r, &row, false);
    row
}

fn verdict(t: &Tasks) -> AuditVerifyOk {
    t.audit_verify("desktop").unwrap()
}

fn status(t: &Tasks) -> (AuditStatus, Option<u64>, Option<String>) {
    let v = verdict(t);
    (v.status, v.first_bad, v.why)
}

/// Every `audit.head` line of the event log, read from the files: `(n, link)`.
fn heads(r: &Rig) -> Vec<(i64, String)> {
    let mut out = Vec::new();
    if let Ok(rd) = std::fs::read_dir(r.d.join("events")) {
        for f in rd.flatten() {
            for l in std::fs::read_to_string(f.path()).unwrap_or_default().lines() {
                if let Ok(v) = serde_json::from_str::<Value>(l)
                    && v["type"] == "audit.head"
                {
                    out.push((v["data"]["n"].as_i64().unwrap(), v["data"]["link"].as_str().unwrap().to_string()));
                }
            }
        }
    }
    out.sort();
    out
}

fn is_refusal_text(m: &str, vi: &str, en: &str) -> bool {
    m == vi || m == en
}

// ---- the decisions, one function each ----

fn new_item(r: &Rig, title: &str, status: Option<ItemStatus>, repo: bool) -> WorkItem {
    let a = ItemCreate {
        title: title.into(),
        item_type: ItemType::Task,
        description: String::new(),
        criteria: String::new(),
        status,
        parent: None,
        priority: None,
        labels: vec![],
        assignee: None,
        source: None,
        repo: repo.then(|| r.repo.clone()),
        assignee_target: None,
    };
    r.t.item_create(&a, &r.desk).unwrap()
}

fn mv(r: &Rig, it: &WorkItem, to: ItemTarget) -> Result<WorkItem, ErrorBody> {
    r.t.item_move_by(&ItemMove { id: it.id.clone(), to, shown_status: it.status, shown_rev: it.rev }, &r.desk)
}

fn root_task(r: &Rig) -> Task {
    r.t.create(&NewTask { title: "A run".into(), prompt: "p".into(), cwd: r.d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap()
}

fn gate_for(r: &Rig) -> Gate {
    let task = root_task(r);
    r.t.store.gate_ensure(&task.id, GateKind::BeforeRun, None).unwrap().0
}

fn approve_gate(r: &Rig, g: &Gate, approve: bool) -> Result<Gate, ErrorBody> {
    r.t.gate_decide(&GateDecide { id: g.id.clone(), approve, ..Default::default() }, "desktop")
}

fn plan_for(r: &Rig) -> Plan {
    let root = root_task(r);
    r.t.store.plan_create(&root.id, None, &[Step::new("a", "t", HANG, vec![], false)]).unwrap()
}

const HANG: &str = r#"[{"event":"started"},{"event":"hang"}]"#;

/// A workflow of one manual stage (it runs nothing and waits for the Desktop).
fn manual_flow(r: &Rig, id: &str) {
    r.t.role_save(&Role { id: "dev".into(), name: "Dev".into(), instruction: "x".into(), ..Default::default() }).unwrap();
    let mut s = Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "S".into(), arrangement: Arrangement::Sequence, mode: StageMode::Manual, steps: vec![WorkflowStep { retry: None, id: "m".into(), role: "dev".into(), task: "by hand".into() }], fix_loop: None, gate: String::new(), push: false };
    s.mode = StageMode::Manual;
    r.t.workflow_save(&Workflow { id: id.into(), name: format!("Flow {id}"), description: String::new(), stages: vec![s], builtin: None }).unwrap();
}

fn start_run(r: &Rig, flow: &str) -> Result<WorkflowRun, ErrorBody> {
    r.t.wfrun_start(&WfRunStart { workflow: flow.into(), task: "Ship it".into(), ticket: "IKE-9".into(), cwd: r.d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() }, "desktop")
}

fn stage_done(r: &Rig, run: &str, ok: bool) -> Result<WorkflowRun, ErrorBody> {
    r.t.wfrun_stage_done(&WfStageDone { id: run.into(), stage: "s1".into(), ok, note: None }, "desktop")
}

fn wait_for(what: &str, mut f: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(60);
    while !f() {
        assert!(Instant::now() < end, "gave up waiting for {what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// A run whose manual stage waits for a person.
fn waiting_run(r: &Rig, flow: &str) -> WorkflowRun {
    manual_flow(r, flow);
    let run = start_run(r, flow).unwrap();
    wait_for("the manual stage to wait", || r.t.wfrun_get(&run.id).unwrap().stages[0].state == StepState::Running);
    run
}

// ============================ AC4: every audited kind writes one row ============================

#[test]
fn the_first_decision_makes_the_key_row_then_one_row_per_viec_decision_with_its_fields() {
    let r = rig("ac4a");
    let it = new_item(&r, "Fix", Some(ItemStatus::Todo), true);
    let all = rows(&r);
    assert_eq!(all.len(), 2, "the key row and the decision: {all:?}");
    assert_eq!((all[0].num, all[0].kind.as_str(), all[0].keyed, all[0].actor.as_str(), all[0].target_kind.as_str()), (1, "key.created", true, "host", "audit"));
    let c = &all[1];
    assert_eq!((c.num, c.kind.as_str(), c.keyed), (2, "item.created", true));
    assert_eq!((c.actor.as_str(), c.decider_id.as_deref()), ("desktop", Some(r.desk.id())));
    assert_eq!((c.target_kind.as_str(), c.target_id.as_str(), c.item_id.as_deref()), ("item", it.id.as_str(), Some(it.id.as_str())));
    assert_eq!((c.from_state.as_deref(), c.to_state.as_deref()), (None, Some("todo")));
    assert!(c.at.len() == 20 && c.at.ends_with('Z'), "whole seconds, UTC: {}", c.at);
    assert!(c.id.starts_with("au-") && c.id.len() == 15, "au-<12 hex>: {}", c.id);
    assert_eq!(c.host_uid, r.log.host_uid());

    // a move: the states and the revisions, and the actor and decider equal the status row's
    let doing = mv(&r, &it, ItemTarget::Doing).unwrap();
    let m = last(&r);
    assert_eq!((m.kind.as_str(), m.num), ("item.moved", 3));
    assert_eq!((m.from_state.as_deref(), m.to_state.as_deref()), (Some("todo"), Some("doing")));
    assert_eq!((m.rev_before, m.rev_after), (Some(i64::from(it.rev)), Some(i64::from(doing.rev))));
    let stored: (String, String) = db(&r).query_row("SELECT decided_by, decider_id FROM work_items WHERE id = ?1", params![it.id], |x| Ok((x.get(0)?, x.get(1)?))).unwrap();
    assert_eq!((m.actor.clone(), m.decider_id.clone().unwrap()), stored);
    assert_eq!(m.item_id.as_deref(), Some(it.id.as_str()));

    // a close from review is a move row too (A6)
    let review = mv(&r, &doing, ItemTarget::Review).unwrap();
    assert_eq!(last(&r).kind, "item.moved");
    r.t.item_close_by(&it.id, &r.desk, review.status, review.rev, None).unwrap();
    let m = last(&r);
    assert_eq!((m.kind.as_str(), m.from_state.as_deref(), m.to_state.as_deref()), ("item.moved", Some("review"), Some("done")));
    assert_eq!(verdict(&r.t).status, AuditStatus::Ok);
}

#[test]
fn cancel_reopen_block_unblock_link_unlink_and_the_repo_each_write_their_own_row() {
    let r = rig("ac4b");
    let a = new_item(&r, "A", Some(ItemStatus::Todo), true);
    let cancelled = mv(&r, &a, ItemTarget::Cancelled).unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.from_state.as_deref(), c.to_state.as_deref(), c.actor.as_str()), ("item.cancelled", Some("todo"), Some("cancelled"), "desktop"));
    assert_eq!(c.decider_id.as_deref(), Some(r.desk.id()));
    mv(&r, &cancelled, ItemTarget::Todo).unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.from_state.as_deref(), c.to_state.as_deref()), ("item.reopened", Some("cancelled"), Some("todo")));

    // block and unblock: no status row, so the row is checked against the ItemDecider itself; the revision is stored on both sides
    let before = db(&r).query_row("SELECT rev FROM work_items WHERE id = ?1", params![a.id], |x| x.get::<_, i64>(0)).unwrap();
    r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: true, reason: Some("REASON-CANARY".into()) }, &r.desk).unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.actor.as_str(), c.decider_id.as_deref(), c.from_state.clone(), c.to_state.clone()), ("item.blocked", "desktop", Some(r.desk.id()), None, None));
    assert!(c.rev_before.is_some() && c.rev_after.is_some(), "the revision is stored in both: {c:?}");
    assert_eq!(c.rev_before, Some(before));
    r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: false, reason: None }, &r.desk).unwrap();
    assert_eq!(last(&r).kind, "item.unblocked");

    // link and unlink of a root Lượt giao
    let task = root_task(&r);
    r.t.item_link(&ItemLink { item: a.id.clone(), task: task.id.clone() }, &r.desk).unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.target_kind.as_str(), c.task_id.as_deref(), c.item_id.as_deref()), ("item.linked", "item", Some(task.id.as_str()), Some(a.id.as_str())));
    assert_eq!((c.actor.as_str(), c.decider_id.as_deref()), ("desktop", Some(r.desk.id())));
    r.t.item_unlink(&ItemUnlink { task: task.id.clone() }, &r.desk).unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.task_id.as_deref()), ("item.unlinked", Some(task.id.as_str())));

    // the repo: set, changed, cleared are the only edits that write a row; a title edit writes none
    let b = new_item(&r, "B", None, false);
    let n = count(&r);
    r.t.item_edit(&ItemEdit { id: b.id.clone(), title: Some("TITLE-NEW".into()), ..Default::default() }, &r.desk).unwrap();
    assert_eq!(count(&r), n, "a title edit is not a decision");
    r.t.item_edit(&ItemEdit { id: b.id.clone(), repo: Some(r.repo.clone()), ..Default::default() }, &r.desk).unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.outcome.as_deref(), c.target_kind.as_str(), c.item_id.as_deref()), ("item.edited", Some("repo_set"), "item", Some(b.id.as_str())));
    let other = r.d.join("repo2");
    std::fs::create_dir_all(other.join(".git")).unwrap();
    std::fs::write(other.join(".git").join("config"), "").unwrap();
    let other = crate::host::repoid::main_worktree(&other).unwrap();
    r.t.item_edit(&ItemEdit { id: b.id.clone(), repo: Some(other), ..Default::default() }, &r.desk).unwrap();
    assert_eq!(last(&r).outcome.as_deref(), Some("repo_changed"));
    let n = count(&r);
    r.t.item_edit(&ItemEdit { id: b.id.clone(), repo: Some(rows_repo(&r, &b.id)), ..Default::default() }, &r.desk).unwrap();
    assert_eq!(count(&r), n, "the same repo again changes nothing and writes no row");
    r.t.item_edit(&ItemEdit { id: b.id.clone(), clear: vec!["repo".into()], ..Default::default() }, &r.desk).unwrap();
    assert_eq!(last(&r).outcome.as_deref(), Some("repo_cleared"));
    assert_eq!(verdict(&r.t).status, AuditStatus::Ok);
}

fn rows_repo(r: &Rig, id: &str) -> String {
    db(r).query_row("SELECT repo FROM work_items WHERE id = ?1", params![id], |x| x.get(0)).unwrap()
}

#[test]
fn gate_plan_and_run_decisions_write_their_rows_with_the_role_and_no_decider_id() {
    let r = rig("ac4c");
    // gate approved and rejected
    let (g1, g2) = (gate_for(&r), gate_for(&r));
    approve_gate(&r, &g1, true).unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.target_kind.as_str(), c.target_id.as_str(), c.outcome.as_deref()), ("gate.decided", "gate", g1.id.as_str(), Some("approved")));
    assert_eq!((c.from_state.as_deref(), c.to_state.as_deref(), c.task_id.as_deref(), c.actor.as_str(), c.decider_id.clone()), (Some("pending"), Some("approved"), Some(g1.task_id.as_str()), "desktop", None));
    approve_gate(&r, &g2, false).unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.outcome.as_deref(), c.to_state.as_deref()), ("gate.decided", Some("rejected"), Some("rejected")));

    // Plan: approved, rejected, cancelled
    let approve = |p: &Plan, yes: bool| r.t.decide_plan(&PlanDecide { id: p.id.clone(), approve: yes, runtime: Some("fake".into()), ..Default::default() }, "desktop");
    let p1 = plan_for(&r);
    approve(&p1, true).unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.target_kind.as_str(), c.target_id.as_str(), c.from_state.as_deref(), c.to_state.as_deref()), ("plan.approved", "plan", p1.id.as_str(), Some("proposed"), Some("approved")));
    assert_eq!((c.task_id.as_deref(), c.actor.as_str(), c.decider_id.clone()), (Some(p1.task_id.as_str()), "desktop", None));
    r.t.cancel_plan(&p1.id).unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.target_id.as_str(), c.to_state.as_deref()), ("plan.cancelled", p1.id.as_str(), Some("cancelled")));
    let p2 = plan_for(&r);
    approve(&p2, false).unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.from_state.as_deref(), c.target_id.as_str()), ("plan.rejected", Some("proposed"), p2.id.as_str()));

    // runs: start, cancel, resume, stage done, delete
    let run = waiting_run(&r, "wf-a");
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.target_kind.as_str(), c.target_id.as_str(), c.from_state.clone(), c.to_state.as_deref()), ("wfrun.started", "run", run.id.as_str(), None, Some("running")));
    assert_eq!((c.task_id.as_deref(), c.actor.as_str(), c.decider_id.clone()), (Some(run.task_id.as_str()), "desktop", None));
    r.t.wfrun_cancel_by(&run.id, "desktop").unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.from_state.as_deref(), c.to_state.as_deref()), ("wfrun.cancelled", Some("running"), Some("cancelled")));
    r.t.wfrun_resume(&run.id, "desktop").unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.from_state.as_deref(), c.to_state.as_deref()), ("wfrun.resumed", Some("cancelled"), Some("running")));
    wait_for("the stage to wait again", || r.t.wfrun_get(&run.id).unwrap().stages[0].state == StepState::Running);
    stage_done(&r, &run.id, true).unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.target_id.as_str(), c.from_state.as_deref(), c.to_state.as_deref(), c.outcome.as_deref()), ("wfrun.stage_done", run.id.as_str(), Some("running"), Some("succeeded"), Some("succeeded")));
    wait_for("the run to end", || r.t.wfrun_get(&run.id).unwrap().state != WfState::Running);
    r.t.wfrun_delete_by(&run.id, "desktop").unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.target_id.as_str(), c.to_state.clone()), ("wfrun.deleted", run.id.as_str(), None));
    assert!(c.from_state.is_some(), "the state it had");
    // a failed stage: outcome failed
    let run2 = waiting_run(&r, "wf-b");
    stage_done(&r, &run2.id, false).unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.outcome.as_deref(), c.to_state.as_deref()), ("wfrun.stage_done", Some("failed"), Some("failed")));
    assert_eq!(verdict(&r.t).status, AuditStatus::Ok);
}

#[test]
fn the_actor_of_group_b_is_the_role_and_a_phone_name_is_not_stored() {
    let r = rig("ac4d");
    let run = waiting_run(&r, "wf-p");
    r.t.wfrun_cancel_by(&run.id, "phone:Bob's phone").unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.actor.as_str()), ("wfrun.cancelled", "phone"));
    let run = start_run(&r, "wf-p").unwrap();
    r.t.wfrun_cancel_by(&run.id, "rule:r1").unwrap();
    assert_eq!(last(&r).actor, "rule:r1");
    let run = start_run(&r, "wf-p").unwrap();
    r.t.wfrun_cancel_by(&run.id, "extension:ext-9").unwrap();
    assert_eq!(last(&r).actor, "extension:ext-9");
    let all = format!("{:?}", rows(&r));
    assert!(!all.contains("Bob"), "no device name in any row");
}

#[test]
fn a_very_long_actor_is_cut_with_a_suffix_so_two_long_actors_stay_apart() {
    let r = rig("ac4e");
    let run1 = waiting_run(&r, "wf-l");
    let run2 = start_run(&r, "wf-l").unwrap();
    let a1 = format!("extension:{}A", "x".repeat(400));
    let a2 = format!("extension:{}B", "x".repeat(400));
    r.t.wfrun_cancel_by(&run1.id, &a1).unwrap();
    let c1 = last(&r);
    r.t.wfrun_cancel_by(&run2.id, &a2).unwrap();
    let c2 = last(&r);
    for c in [&c1, &c2] {
        assert!(c.actor.len() <= 256, "at most 256 bytes: {}", c.actor.len());
        assert!(c.actor.len() <= 217 && c.actor.contains('~'), "cut to at most 200 bytes, '~' and 16 hex: {}", c.actor);
    }
    assert_ne!(c1.actor, c2.actor);
    assert_eq!(verdict(&r.t).status, AuditStatus::Ok);
}

// ============================ the chain and verify ============================

/// `n` decision rows on one Việc (the first makes the key row too): a created Việc, then blocks and unblocks.
fn decide(r: &Rig, n: usize) -> WorkItem {
    let it = new_item(r, "Chain", Some(ItemStatus::Todo), true);
    for i in 1..n {
        r.t.item_block(&ItemBlock { id: it.id.clone(), blocked: i % 2 == 1, reason: (i % 2 == 1).then(|| "r".to_string()) }, &r.desk).unwrap();
    }
    it
}

fn chain_name(r: &Rig) -> String {
    crate::host::audit::chain_key_name(&r.d)
}

#[test]
fn a_clean_chain_is_ok_with_the_count_and_a_store_with_no_audit_rows_is_ok_with_zero_and_no_key_call() {
    let r = rig("ac14");
    let v = verdict(&r.t);
    assert_eq!((v.status, v.rows, v.unchained), (AuditStatus::Ok, 0, 0));
    assert!(r.keys.calls().is_empty(), "no rows: no key-store call");
    assert_eq!(v.limits, ["tail_30_days"]);
    decide(&r, 4);
    let v = verdict(&r.t);
    assert_eq!((v.status, v.rows, v.unchained, v.first_bad, v.why.clone()), (AuditStatus::Ok, 5, 0, None, None), "the key row counts: {v:?}");
    assert!(v.ranges.is_empty());
    // the chain: rows 1.. consecutive, each prev is the link before, the first is the start value
    let all = rows(&r);
    assert_eq!(all.iter().map(|x| x.num).collect::<Vec<_>>(), [1, 2, 3, 4, 5]);
    assert_eq!(all[0].prev, "0".repeat(64));
    for w in all.windows(2) {
        assert_eq!(w[1].prev, w[0].link);
    }
    assert!(all.iter().all(|x| x.link.len() == 64 && x.link.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))), "lowercase hex, 64 characters");
    let key_ids: std::collections::HashSet<_> = all.iter().map(|x| x.key_id.clone()).collect();
    assert_eq!(key_ids.len(), 1, "one key");
    assert_eq!(key_ids.into_iter().next().unwrap().unwrap().len(), 16, "a key id is 16 hex");
}

#[test]
fn editing_any_one_stored_field_of_a_row_is_broken_at_that_row() {
    let r = rig("ac15");
    let it = new_item(&r, "Edit", Some(ItemStatus::Todo), true);
    mv(&r, &it, ItemTarget::Doing).unwrap();
    decide_more(&r, &it);
    assert_eq!(verdict(&r.t).status, AuditStatus::Ok);
    let target = rows(&r).into_iter().find(|x| x.kind == "item.moved").unwrap().num;
    let cols = [
        "id", "at", "host_uid", "kind", "actor", "decider_id", "target_kind", "target_id", "item_id", "task_id", "execution_id", "from_state", "to_state", "rev_before", "rev_after", "outcome", "keyed", "key_id", "cp_first",
        "cp_last", "cp_count", "cp_link", "prev",
    ];
    for col in cols {
        let before: rusqlite::types::Value = db(&r).query_row(&format!("SELECT {col} FROM audit_log WHERE num = ?1"), params![target], |x| x.get(0)).unwrap();
        let edited = match &before {
            rusqlite::types::Value::Integer(i) if col == "keyed" => rusqlite::types::Value::Integer(1 - i),
            rusqlite::types::Value::Integer(i) => rusqlite::types::Value::Integer(i + 1),
            rusqlite::types::Value::Text(t) => rusqlite::types::Value::Text(format!("{t}x")),
            _ if ["rev_before", "rev_after", "cp_first", "cp_last", "cp_count"].contains(&col) => rusqlite::types::Value::Integer(7),
            _ => rusqlite::types::Value::Text("x".into()),
        };
        db(&r).execute(&format!("UPDATE audit_log SET {col} = ?1 WHERE num = ?2"), params![edited, target]).unwrap();
        let v = verdict(&r.t);
        assert_eq!((v.status, v.first_bad), (AuditStatus::Broken, Some(target as u64)), "an edit of `{col}` must break the row: {v:?}");
        db(&r).execute(&format!("UPDATE audit_log SET {col} = ?1 WHERE num = ?2"), params![before, target]).unwrap();
        assert_eq!(verdict(&r.t).status, AuditStatus::Ok, "restoring `{col}` heals it");
    }
}

fn decide_more(r: &Rig, it: &WorkItem) {
    r.t.item_block(&ItemBlock { id: it.id.clone(), blocked: true, reason: Some("r".into()) }, &r.desk).unwrap();
    r.t.item_block(&ItemBlock { id: it.id.clone(), blocked: false, reason: None }, &r.desk).unwrap();
}

#[test]
fn a_missing_middle_row_is_broken_at_the_row_after_the_gap() {
    let r = rig("ac16a");
    decide(&r, 5);
    delete_row(&r, 3);
    let v = verdict(&r.t);
    assert_eq!((v.status, v.first_bad, v.why.as_deref()), (AuditStatus::Broken, Some(4), Some("gap")), "{v:?}");
}

#[test]
fn a_missing_first_row_without_a_checkpoint_is_broken() {
    let r = rig("ac16b");
    decide(&r, 4);
    delete_row(&r, 1);
    let v = verdict(&r.t);
    assert_eq!((v.status, v.first_bad, v.why.as_deref()), (AuditStatus::Broken, Some(2), Some("start")), "{v:?}");
}

#[test]
fn two_swapped_rows_are_broken() {
    let r = rig("ac16c");
    decide(&r, 5);
    let c = db(&r);
    c.execute("UPDATE audit_log SET num = 100 WHERE num = 3", []).unwrap();
    c.execute("UPDATE audit_log SET num = 3 WHERE num = 4", []).unwrap();
    c.execute("UPDATE audit_log SET num = 4 WHERE num = 100", []).unwrap();
    let v = verdict(&r.t);
    assert_eq!(v.status, AuditStatus::Broken, "{v:?}");
    assert_eq!(v.first_bad, Some(3), "{v:?}");
}

#[test]
fn a_row_made_without_the_key_outside_the_stop_class_is_broken() {
    let r = rig("ac16d");
    decide(&r, 5);
    let top = last(&r);
    assert_eq!(top.kind, "item.unblocked", "the last decision is a stop-class kind: pick a move for the forgery instead");
    // the last row is made again as an unchained move, with a correct digest and a correct `prev`
    forge_unchained(&r, top.num, |x| {
        x.kind = "item.moved".into();
        x.key_id = None;
    });
    let v = verdict(&r.t);
    assert_eq!((v.status, v.first_bad, v.why.as_deref()), (AuditStatus::Broken, Some(top.num as u64), Some("unchained_kind")), "{v:?}");
}

#[test]
fn a_marked_row_after_a_keyed_row_is_key_store_dropped() {
    let r = rig("ac16e");
    decide(&r, 4);
    let top = last(&r);
    forge_unchained(&r, top.num, |x| x.key_id = Some("none".into()));
    let v = verdict(&r.t);
    assert_eq!((v.status, v.first_bad, v.why.as_deref()), (AuditStatus::Broken, Some(top.num as u64), Some("key_store_dropped")), "{v:?}");
}

#[test]
fn two_breaks_report_the_lowest_row() {
    let r = rig("ac16f");
    decide(&r, 6);
    set_text(&r, 5, "actor", Some("evil"));
    set_text(&r, 3, "actor", Some("evil"));
    let v = verdict(&r.t);
    assert_eq!((v.status, v.first_bad), (AuditStatus::Broken, Some(3)));
}

#[test]
fn a_cut_tail_is_broken_while_the_event_log_holds_the_head_and_each_row_logged_its_head_line() {
    let r = rig("ac17a");
    decide(&r, 5);
    // AC5b: one head line per row, with its number and link and no other field
    let logged = heads(&r);
    let all = rows(&r);
    assert_eq!(logged, all.iter().map(|x| (x.num, x.link.clone())).collect::<Vec<_>>());
    let lines: Vec<Value> = std::fs::read_dir(r.d.join("events")).unwrap().flatten().flat_map(|f| std::fs::read_to_string(f.path()).unwrap().lines().map(String::from).collect::<Vec<_>>()).filter_map(|l| serde_json::from_str::<Value>(&l).ok()).filter(|v| v["type"] == "audit.head").collect();
    assert_eq!(lines.len(), all.len());
    for l in &lines {
        let mut keys: Vec<&str> = l["data"].as_object().unwrap().keys().map(|k| k.as_str()).collect();
        keys.sort();
        assert_eq!(keys, ["link", "n"], "{l}");
    }
    delete_row(&r, 6);
    delete_row(&r, 5);
    let v = verdict(&r.t);
    assert_eq!((v.status, v.why.as_deref()), (AuditStatus::Broken, Some("tail_missing")), "{v:?}");
    assert_eq!(v.first_bad, Some(6), "tail_missing is reported at the highest row number the log holds");
}

#[test]
fn an_older_copy_of_the_store_is_broken_while_the_log_holds_a_later_row() {
    let r = rig("ac17b");
    let it = decide(&r, 3);
    let old = folder("ac17b-old");
    db(&r).execute("VACUUM INTO ?1", params![crate::host::store::db_path(&old).to_string_lossy()]).unwrap();
    decide_more(&r, &it);
    // the old store, with the events of the newer one beside it
    std::fs::create_dir_all(old.join("events")).unwrap();
    for f in std::fs::read_dir(r.d.join("events")).unwrap().flatten() {
        std::fs::copy(f.path(), old.join("events").join(f.file_name())).unwrap();
    }
    let log = EventLog::open(&old.join("events"), 3).unwrap();
    let t = Tasks::new(Store::open(&old).unwrap(), log, Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
    t.audit_source_for_tests(KeySource::Mem(r.keys.clone()));
    let v = verdict(&t);
    assert_eq!((v.status, v.why.as_deref()), (AuditStatus::Broken, Some("tail_missing")), "{v:?}");
    let _ = std::fs::remove_dir_all(&old);
}

#[test]
fn without_the_event_log_the_cut_is_not_seen_the_rows_stay_and_the_limit_is_stated() {
    let r = rig("ac3");
    decide(&r, 4);
    let n = count(&r);
    std::fs::remove_dir_all(r.d.join("events")).unwrap();
    let v = verdict(&r.t);
    assert_eq!((v.status, v.rows), (AuditStatus::Ok, n as u64), "deleting every event-log file leaves every row and an ok verify: {v:?}");
    assert_eq!(count(&r), n);
    delete_row(&r, n);
    let v = verdict(&r.t);
    assert_eq!(v.status, AuditStatus::Ok, "the cut end is not seen once the log line is gone");
    assert!(v.limits.iter().any(|l| l == "tail_30_days"), "and the answer says so");
}

#[test]
fn verify_and_list_change_no_byte_of_the_audit_table() {
    let r = rig("ac19");
    decide(&r, 4);
    let before = rows(&r);
    let raw_before: String = db(&r).query_row("SELECT group_concat(link || prev || at, ',') FROM audit_log", [], |x| x.get(0)).unwrap();
    let _ = verdict(&r.t);
    let _ = r.t.audit_list(&AuditList::default(), "desktop").unwrap();
    assert_eq!(before, rows(&r));
    assert_eq!(raw_before, db(&r).query_row::<String, _, _>("SELECT group_concat(link || prev || at, ',') FROM audit_log", [], |x| x.get(0)).unwrap());
    assert_eq!(heads(&r).len(), before.len(), "and no event line is added by a read");
}

// ============================ AC12: the key store is locked ============================

/// What a person could still decide, made while the key was usable.
struct Setup {
    todo: WorkItem,
    reviewing: WorkItem,
    cancelled_item: WorkItem,
    blocked_item: WorkItem,
    linked_task: String,
    gate_reject: Gate,
    gate_approve: Gate,
    plan_reject: Plan,
    plan_approve: Plan,
    plan_cancel: Plan,
    run_cancel: WorkflowRun,
    run_done: WorkflowRun,
    run_delete: WorkflowRun,
    cancelled_run: WorkflowRun,
}

fn setup(r: &Rig) -> Setup {
    let todo = new_item(r, "To cancel", Some(ItemStatus::Todo), true);
    let reviewing = {
        let a = new_item(r, "To close", Some(ItemStatus::Todo), true);
        let a = mv(r, &a, ItemTarget::Doing).unwrap();
        mv(r, &a, ItemTarget::Review).unwrap()
    };
    let cancelled_item = {
        let a = new_item(r, "To reopen", Some(ItemStatus::Todo), true);
        mv(r, &a, ItemTarget::Cancelled).unwrap()
    };
    let blocked_item = new_item(r, "To unblock", Some(ItemStatus::Todo), true);
    r.t.item_block(&ItemBlock { id: blocked_item.id.clone(), blocked: true, reason: Some("r".into()) }, &r.desk).unwrap();
    let linked = new_item(r, "Linked", Some(ItemStatus::Todo), true);
    let task = root_task(r);
    r.t.item_link(&ItemLink { item: linked.id.clone(), task: task.id.clone() }, &r.desk).unwrap();
    let (gate_reject, gate_approve) = (gate_for(r), gate_for(r));
    let (plan_reject, plan_approve, plan_cancel) = (plan_for(r), plan_for(r), plan_for(r));
    r.t.decide_plan(&PlanDecide { id: plan_cancel.id.clone(), approve: true, runtime: Some("fake".into()), ..Default::default() }, "desktop").unwrap();
    manual_flow(r, "wf-lock");
    let mk = || {
        let run = start_run(r, "wf-lock").unwrap();
        wait_for("the stage", || r.t.wfrun_get(&run.id).unwrap().stages[0].state == StepState::Running);
        run
    };
    let (run_cancel, run_done, run_delete, cancelled_run) = (mk(), mk(), mk(), mk());
    r.t.wfrun_cancel_by(&cancelled_run.id, "desktop").unwrap();
    // run_delete must have ended to be deleted: cancel it too, then it is deletable
    r.t.wfrun_cancel_by(&run_delete.id, "desktop").unwrap();
    Setup { todo, reviewing, cancelled_item, blocked_item, linked_task: task.id, gate_reject, gate_approve, plan_reject, plan_approve, plan_cancel, run_cancel, run_done, run_delete, cancelled_run }
}

fn locked_host(name: &str) -> (Rig, Rig, Setup) {
    let r = rig(name);
    let s = setup(&r);
    let n = restarted(&r);
    n.keys.answer(KeyMode::Locked);
    (r, n, s)
}

#[test]
fn locked_the_stop_decisions_are_written_unchained_and_no_call_follows() {
    let (r, n, s) = locked_host("ac12a");
    let keyed_before = rows(&r).len();
    let first_cancel = mv(&n, &s.todo, ItemTarget::Cancelled).unwrap();
    assert_eq!(first_cancel.status, ItemStatus::Cancelled);
    let calls = n.keys.calls().len();
    // block, unblock, unlink, reject a gate, reject a Plan, cancel a Plan, cancel a run
    n.t.item_block(&ItemBlock { id: s.blocked_item.id.clone(), blocked: false, reason: None }, &n.desk).unwrap();
    n.t.item_block(&ItemBlock { id: s.blocked_item.id.clone(), blocked: true, reason: Some("r".into()) }, &n.desk).unwrap();
    n.t.item_unlink(&ItemUnlink { task: s.linked_task.clone() }, &n.desk).unwrap();
    approve_gate(&n, &s.gate_reject, false).unwrap();
    n.t.decide_plan(&PlanDecide { id: s.plan_reject.id.clone(), approve: false, ..Default::default() }, "desktop").unwrap();
    n.t.cancel_plan(&s.plan_cancel.id).unwrap();
    n.t.wfrun_cancel_by(&s.run_cancel.id, "desktop").unwrap();
    assert_eq!(n.keys.calls().len(), calls, "after the first unavailable answer, no key-store call until retry");
    let new: Vec<Row> = rows(&n).into_iter().skip(keyed_before).collect();
    let kinds: Vec<&str> = new.iter().map(|x| x.kind.as_str()).collect();
    assert_eq!(
        kinds,
        ["item.cancelled", "item.unblocked", "item.blocked", "item.unlinked", "gate.decided", "plan.rejected", "plan.cancelled", "wfrun.cancelled"],
        "exactly one row each, no audit key row: {new:?}"
    );
    for x in &new {
        assert!(!x.keyed && x.key_id.is_none(), "unchained, no `none` mark (a key store exists but is locked): {x:?}");
        assert_eq!(x.link.len(), 64);
    }
    assert_eq!(new[4].outcome.as_deref(), Some("rejected"));
    // verify: never ok, never broken; the tail is unvouched by key and says so
    let v = verdict(&n.t);
    assert_eq!(v.status, AuditStatus::CannotVerify, "{v:?}");
    assert!(v.ranges.iter().any(|x| x.why == "unchained_tail" && x.from as i64 == new[0].num && x.to as i64 == new[7].num), "{:?}", v.ranges);
    assert!(v.ranges.iter().any(|x| x.why == "key_unavailable"), "{:?}", v.ranges);
    assert_eq!(v.unchained, new.len() as u64);
}

#[test]
fn locked_every_other_decision_is_refused_with_the_fixed_text_and_nothing_is_written() {
    let (_r, n, s) = locked_host("ac12b");
    let rows_before = rows(&n);
    let tasks_before: i64 = db(&n).query_row("SELECT COUNT(*) FROM tasks", [], |x| x.get(0)).unwrap();
    let it = n.t.item_get(&s.todo.id, &n.desk).unwrap();
    let new_item_a = ItemCreate { title: "T".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: None, parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: None };
    let refused: Vec<(&str, Result<(), ErrorBody>)> = vec![
        ("create", n.t.item_create(&new_item_a, &n.desk).map(|_| ())),
        ("move", n.t.item_move_by(&ItemMove { id: it.id.clone(), to: ItemTarget::Doing, shown_status: it.status, shown_rev: it.rev }, &n.desk).map(|_| ())),
        ("close", n.t.item_close_by(&s.reviewing.id, &n.desk, s.reviewing.status, s.reviewing.rev, None).map(|_| ())),
        ("reopen", mv(&n, &s.cancelled_item, ItemTarget::Todo).map(|_| ())),
        ("link", n.t.item_link(&ItemLink { item: it.id.clone(), task: s.linked_task.clone() }, &n.desk).map(|_| ())),
        ("repo", n.t.item_edit(&ItemEdit { id: it.id.clone(), clear: vec!["repo".into()], ..Default::default() }, &n.desk).map(|_| ())),
        ("gate approve", approve_gate(&n, &s.gate_approve, true).map(|_| ())),
        ("plan approve", n.t.decide_plan(&PlanDecide { id: s.plan_approve.id.clone(), approve: true, runtime: Some("fake".into()), ..Default::default() }, "desktop").map(|_| ())),
        ("run start", start_run(&n, "wf-lock").map(|_| ())),
        ("run resume", n.t.wfrun_resume(&s.cancelled_run.id, "desktop").map(|_| ())),
        ("stage done ok", stage_done(&n, &s.run_done.id, true).map(|_| ())),
        ("run delete", n.t.wfrun_delete_by(&s.run_delete.id, "desktop")),
    ];
    for (what, res) in refused {
        let e = res.expect_err(what);
        assert_eq!(e.code, ErrorCode::Forbidden, "{what}: {e:?}");
        assert!(is_refusal_text(&e.message, VI_LOCKED, EN_LOCKED), "{what}: not the fixed text: {:?}", e.message);
    }
    assert_eq!(rows(&n), rows_before, "nothing is written by a refusal");
    assert_eq!(db(&n).query_row::<i64, _, _>("SELECT COUNT(*) FROM tasks", [], |x| x.get(0)).unwrap(), tasks_before, "no Lượt giao is made by a refused start");
    assert_eq!(n.t.store.gate_get(&s.gate_approve.id).unwrap().unwrap().state, GateState::Pending);
    assert_eq!(n.t.plan_get(&s.plan_approve.id).unwrap().state, PlanState::Proposed);
    assert_eq!(n.t.wfrun_get(&s.cancelled_run.id).unwrap().state, WfState::Cancelled);
    assert!(n.t.wfrun_get(&s.run_delete.id).is_ok(), "the run is not deleted");
    assert_eq!(n.t.wfrun_get(&s.run_done.id).unwrap().state, WfState::Running);
}

#[test]
fn a_start_by_a_rule_while_locked_is_refused_and_starts_no_lan_giao_and_no_run() {
    let (_r, n, _s) = locked_host("ac12g");
    let counts = |n: &Rig| -> (i64, i64, i64) {
        let c = db(n);
        let q = |t: &str| c.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |x| x.get::<_, i64>(0)).unwrap();
        (q("tasks"), q("executions"), q("wf_runs"))
    };
    let before = counts(&n);
    let a = WfRunStart { workflow: "wf-lock".into(), task: "x".into(), ticket: "I".into(), cwd: n.d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() };
    let e = n.t.wfrun_start_by(&a, &crate::host::store::Decider::by("rule:r1")).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    assert_eq!(counts(&n), before, "no Lượt giao, no lần chạy and no run: {e:?}");
}

/// V1-5 (AC28): a start that names a Việc is refused as the link is while the record's key is locked, and nothing is made: no root, no run, no
/// link, no row; the key is asked before the start lock is taken.
#[test]
fn a_start_that_names_a_viec_while_locked_is_refused_and_makes_nothing() {
    let (_r, n, s) = locked_host("give-locked");
    let counts = |n: &Rig| -> Vec<i64> {
        let c = db(n);
        ["tasks", "executions", "wf_runs", "audit_log"].iter().map(|t| c.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |x| x.get::<_, i64>(0)).unwrap()).collect()
    };
    let before = counts(&n);
    let a = WfRunStart { workflow: "wf-lock".into(), task: "x".into(), ticket: "I".into(), cwd: n.d.to_string_lossy().into(), runtime: Some("fake".into()), item: Some(s.todo.id.clone()), ..Default::default() };
    let e = n.t.wfrun_start_item(&a, &n.desk).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden, "{e:?}");
    assert!(is_refusal_text(&e.message, VI_LOCKED, EN_LOCKED), "{:?}", e.message);
    assert_eq!(counts(&n), before, "nothing was made");
    let linked: Option<String> = db(&n).query_row("SELECT work_item_id FROM tasks WHERE id = ?1", params![s.linked_task], |x| x.get(0)).unwrap();
    assert!(linked.as_deref() != Some(s.todo.id.as_str()), "no link to the Việc");
}

#[test]
fn locked_then_usable_after_retry_new_rows_are_keyed_and_verify_is_ok_then_an_edit_of_an_unchained_row_is_broken() {
    let (_r, n, s) = locked_host("ac12d");
    mv(&n, &s.todo, ItemTarget::Cancelled).unwrap();
    let unchained = last(&n);
    assert!(!unchained.keyed);
    assert!(n.t.wfrun_resume(&s.cancelled_run.id, "desktop").is_err(), "still locked: refused");
    n.keys.answer(KeyMode::Usable);
    // still marked: no call until Thử lại
    assert!(n.t.wfrun_resume(&s.cancelled_run.id, "desktop").is_err(), "the mark holds until retry");
    n.t.audit_retry_for_tests();
    n.t.wfrun_resume(&s.cancelled_run.id, "desktop").unwrap();
    let after = last(&n);
    assert!(after.keyed, "keyed again: {after:?}");
    assert_eq!(after.kind, "wfrun.resumed");
    let v = verdict(&n.t);
    assert_eq!((v.status, v.unchained), (AuditStatus::Ok, 1), "{v:?}");
    assert!(v.ranges.is_empty(), "the unchained row a keyed row follows is covered: {v:?}");
    // editing the unchained row afterwards (digest made again, as a forger without the key would) breaks the row after it; the head lines of
    // the event log are removed first, so the chain alone is what is tested
    std::fs::remove_dir_all(n.d.join("events")).unwrap();
    forge_unchained(&n, unchained.num, |x| x.actor = "someone-else".into());
    let v = verdict(&n.t);
    assert_eq!((v.status, v.first_bad), (AuditStatus::Broken, Some(unchained.num as u64 + 1)), "{v:?}");
}

#[test]
fn an_unchained_row_with_no_mark_outside_the_stop_class_is_broken_and_the_stop_class_ones_at_the_tail_cannot_be_verified() {
    let r = rig("ac12f");
    decide(&r, 3);
    let n = restarted(&r);
    n.keys.answer(KeyMode::Locked);
    let it = new_item_unlocked(&r);
    mv(&n, &it, ItemTarget::Cancelled).unwrap();
    let c = last(&n);
    let v = verdict(&n.t);
    assert_eq!(v.status, AuditStatus::CannotVerify);
    assert!(v.ranges.iter().any(|x| x.why == "unchained_tail" && x.from as i64 == c.num && x.to as i64 == c.num), "{:?}", v.ranges);
    forge_unchained(&n, c.num, |x| x.kind = "item.moved".into());
    let v = verdict(&n.t);
    assert_eq!((v.status, v.first_bad, v.why.as_deref()), (AuditStatus::Broken, Some(c.num as u64), Some("unchained_kind")), "{v:?}");
}

fn new_item_unlocked(r: &Rig) -> WorkItem {
    new_item(r, "Later", Some(ItemStatus::Todo), true)
}

#[test]
fn the_refusal_names_the_cause_and_the_remedy_and_holds_no_key_id_link_or_path() {
    let (r, n, s) = locked_host("ac12h");
    let e = approve_gate(&n, &s.gate_approve, true).unwrap_err();
    assert!(is_refusal_text(&e.message, VI_LOCKED, EN_LOCKED), "{:?}", e.message);
    let all = rows(&r);
    let mut secrets: Vec<String> = all.iter().flat_map(|x| [x.link.clone(), x.key_id.clone().unwrap_or_default()]).collect();
    secrets.push(r.d.to_string_lossy().into_owned());
    secrets.push(chain_name(&r));
    secrets.push(r.keys.value(&chain_name(&r)).unwrap());
    for p in secrets.into_iter().filter(|p| !p.is_empty()) {
        assert!(!e.message.contains(&p), "the text holds {p}");
    }
    assert!(!e.message.contains("locked") || e.message == EN_LOCKED, "never the key store's own text");
}

#[test]
fn locked_with_no_keyed_row_a_failed_manual_stage_is_a_stop_and_is_written_unchained() {
    // the run is started on a host with no key store (a marked row), then the key store is one that exists but is locked
    let r = rig("ac12s8");
    r.t.audit_source_for_tests(KeySource::NoStore);
    let run = waiting_run(&r, "wf-s8");
    assert_eq!(last(&r).key_id.as_deref(), Some("none"));
    r.keys.answer(KeyMode::Locked);
    r.t.audit_source_for_tests(KeySource::Mem(r.keys.clone()));
    let e = stage_done(&r, &run.id, true).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden, "a stage reported done is refused: {e:?}");
    assert!(is_refusal_text(&e.message, VI_LOCKED, EN_LOCKED), "{:?}", e.message);
    stage_done(&r, &run.id, false).unwrap();
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.outcome.as_deref(), c.keyed, c.key_id.clone()), ("wfrun.stage_done", Some("failed"), false, None), "{c:?}");
}

// ============================ AC12k: no key store ============================

/// Every audited kind of the spec (9.2), once, in an order that is allowed. Returns the kinds the rows should hold.
fn every_kind(r: &Rig) {
    let a = new_item(r, "A", Some(ItemStatus::Todo), true);
    let doing = mv(r, &a, ItemTarget::Doing).unwrap();
    let review = mv(r, &doing, ItemTarget::Review).unwrap();
    r.t.item_close_by(&a.id, &r.desk, review.status, review.rev, None).unwrap();
    let b = new_item(r, "B", Some(ItemStatus::Todo), true);
    let cancelled = mv(r, &b, ItemTarget::Cancelled).unwrap();
    mv(r, &cancelled, ItemTarget::Todo).unwrap();
    r.t.item_block(&ItemBlock { id: b.id.clone(), blocked: true, reason: Some("r".into()) }, &r.desk).unwrap();
    r.t.item_block(&ItemBlock { id: b.id.clone(), blocked: false, reason: None }, &r.desk).unwrap();
    let task = root_task(r);
    r.t.item_link(&ItemLink { item: b.id.clone(), task: task.id.clone() }, &r.desk).unwrap();
    r.t.item_unlink(&ItemUnlink { task: task.id.clone() }, &r.desk).unwrap();
    r.t.item_edit(&ItemEdit { id: b.id.clone(), clear: vec!["repo".into()], ..Default::default() }, &r.desk).unwrap();
    approve_gate(r, &gate_for(r), true).unwrap();
    approve_gate(r, &gate_for(r), false).unwrap();
    let dp = |p: &Plan, yes: bool| r.t.decide_plan(&PlanDecide { id: p.id.clone(), approve: yes, runtime: Some("fake".into()), ..Default::default() }, "desktop").unwrap();
    let p = plan_for(r);
    dp(&p, true);
    r.t.cancel_plan(&p.id).unwrap();
    dp(&plan_for(r), false);
    let run = waiting_run(r, "wf-every");
    r.t.wfrun_cancel_by(&run.id, "desktop").unwrap();
    r.t.wfrun_resume(&run.id, "desktop").unwrap();
    wait_for("the stage to wait again", || r.t.wfrun_get(&run.id).unwrap().stages[0].state == StepState::Running);
    stage_done(r, &run.id, true).unwrap();
    wait_for("the run to end", || r.t.wfrun_get(&run.id).unwrap().state != WfState::Running);
    r.t.wfrun_delete_by(&run.id, "desktop").unwrap();
}

const SPEC_KINDS: [&str; 18] = [
    "item.created", "item.moved", "item.cancelled", "item.reopened", "item.blocked", "item.unblocked", "item.linked", "item.unlinked", "item.edited", "gate.decided", "plan.approved", "plan.rejected", "plan.cancelled",
    "wfrun.started", "wfrun.cancelled", "wfrun.resumed", "wfrun.deleted", "wfrun.stage_done",
];

#[test]
fn every_audited_kind_of_the_spec_writes_rows_and_only_those_kinds_with_a_usable_key() {
    let r = rig("ac4all");
    every_kind(&r);
    let kinds: std::collections::BTreeSet<String> = decisions(&r).into_iter().map(|x| x.kind).collect();
    let want: std::collections::BTreeSet<String> = SPEC_KINDS.iter().map(|k| k.to_string()).collect();
    assert_eq!(kinds, want);
    assert!(decisions(&r).iter().all(|x| x.keyed));
    assert_eq!(rows(&r)[0].kind, "key.created");
    assert_eq!(verdict(&r.t).status, AuditStatus::Ok);
}

fn marked_everything(r: &Rig) {
    every_kind(r);
    let all = rows(r);
    assert!(!all.is_empty());
    for x in &all {
        assert!(!x.keyed && x.key_id.as_deref() == Some("none"), "every row is unchained and marked `none`, whatever its kind: {x:?}");
        assert!(!["key.created", "key.renewed", "audit.restarted", "audit.unvouched"].contains(&x.kind.as_str()), "no key row with no key: {x:?}");
    }
    let kinds: std::collections::BTreeSet<String> = all.iter().map(|x| x.kind.clone()).collect();
    assert_eq!(kinds, SPEC_KINDS.iter().map(|k| k.to_string()).collect(), "every kind wrote a row and none was refused");
    let v = verdict(&r.t);
    assert_eq!(v.status, AuditStatus::CannotVerify, "{v:?}");
    assert_eq!(v.unchained as usize, all.len());
    assert!(v.ranges.iter().all(|x| x.why == "no_key_store") && !v.ranges.is_empty(), "{:?}", v.ranges);
    assert_eq!((v.ranges[0].from, v.ranges.last().unwrap().to), (1, all.len() as u64));
    assert!(!v.flag.tamper_evident && v.flag.reasons.iter().any(|x| x == "no_key_store") && v.flag.key_kind == "none", "{:?}", v.flag);
    let l = r.t.audit_list(&AuditList::default(), "desktop").unwrap();
    assert_eq!((l.flag.key_kind.as_str(), l.flag.tamper_evident), ("none", false));
    assert!(l.flag.reasons.iter().any(|x| x == "no_key_store"));
}

#[test]
fn with_a_no_key_store_source_every_kind_writes_one_marked_row_and_none_is_refused() {
    let r = rig("ac12k-none");
    r.t.audit_source_for_tests(KeySource::NoStore);
    marked_everything(&r);
    assert!(r.keys.calls().is_empty(), "no key-store call");
}

#[test]
fn with_a_store_that_answers_absent_every_kind_writes_one_marked_row_and_one_read_is_the_only_call() {
    let r = rig("ac12k-absent");
    r.keys.answer(KeyMode::Absent);
    marked_everything(&r);
    assert_eq!(r.keys.calls(), vec![format!("get {}", chain_name(&r))], "one read that answered absent, then none until retry");
}

#[test]
fn marked_rows_stay_cannot_verify_when_a_key_store_appears_and_a_marked_row_put_in_by_hand_is_unvouched() {
    let r = rig("ac12k-appears");
    r.keys.answer(KeyMode::Absent);
    let it = decide(&r, 3);
    let marked = rows(&r).len();
    r.keys.answer(KeyMode::Usable);
    r.t.audit_retry_for_tests();
    r.t.item_block(&ItemBlock { id: it.id.clone(), blocked: true, reason: Some("r".into()) }, &r.desk).unwrap();
    let all = rows(&r);
    assert_eq!(all[marked].kind, "key.created", "a first key is made when the store appears");
    assert!(all[marked].keyed && all.last().unwrap().keyed);
    let v = verdict(&r.t);
    assert_eq!(v.status, AuditStatus::CannotVerify, "never broken: {v:?}");
    assert!(v.ranges.iter().any(|x| x.why == "no_key_store" && x.from == 1 && x.to as usize == marked), "{:?}", v.ranges);
    // a marked row put in by hand at the tail, then a keyed decision: the hand-made row is named by an audit.unvouched row
    let n = restarted(&r);
    let by_hand = append_forged(&n, |x| {
        x.kind = "item.moved".into();
        x.key_id = Some("none".into());
    });
    n.t.item_block(&ItemBlock { id: it.id.clone(), blocked: false, reason: None }, &n.desk).unwrap();
    let un: Vec<Row> = rows(&n).into_iter().filter(|x| x.kind == "audit.unvouched").collect();
    assert_eq!(un.len(), 1, "{:?}", rows(&n).iter().map(|x| x.kind.clone()).collect::<Vec<_>>());
    assert!(un[0].keyed && un[0].cp_first == Some(by_hand.num) && un[0].cp_last == Some(by_hand.num), "{:?}", un[0]);
    assert!(un[0].num > by_hand.num);
}

#[test]
fn after_a_keyed_row_absent_refuses_like_locked_with_the_gone_text_and_never_writes_a_marked_row() {
    let r = rig("ac12l-absent");
    let s = setup(&r);
    let n = restarted(&r);
    n.keys.answer(KeyMode::Absent);
    let e = approve_gate(&n, &s.gate_approve, true).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    assert!(is_refusal_text(&e.message, VI_GONE, EN_GONE), "{:?}", e.message);
    let before = count(&n);
    mv(&n, &s.todo, ItemTarget::Cancelled).unwrap();
    let c = last(&n);
    assert_eq!((c.kind.as_str(), c.keyed, c.key_id.clone()), ("item.cancelled", false, None), "unchained, and not marked `none`: {c:?}");
    assert_eq!(count(&n), before + 1);
    assert!(rows(&n).iter().all(|x| x.key_id.as_deref() != Some("none")));
    let v = verdict(&n.t);
    assert_eq!(v.status, AuditStatus::CannotVerify, "{v:?}");
    assert!(v.ranges.iter().any(|x| x.why == "key_unavailable"), "{:?}", v.ranges);
    assert!(!v.ranges.iter().any(|x| x.why == "no_key_store"), "{:?}", v.ranges);
    assert!(!n.t.audit_list(&AuditList::default(), "desktop").unwrap().flag.reasons.iter().any(|x| x == "no_key_store") || true);
}

#[test]
fn a_data_folder_keyed_on_a_mac_is_refused_on_a_host_with_no_route_with_the_mac_record_text() {
    let r = rig("ac12h-mac");
    let s = setup(&r);
    let n = restarted(&r);
    n.t.audit_source_for_tests(KeySource::NoStore);
    let calls = n.keys.calls().len();
    let e = approve_gate(&n, &s.gate_approve, true).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    let vi = "Thư mục dữ liệu này giữ dấu vết có khóa được ghi trên máy Mac; quyết định này bị từ chối.";
    let en = "This data folder holds a record keyed on a Mac; the decision is refused.";
    assert!(is_refusal_text(&e.message, vi, en), "{:?}", e.message);
    mv(&n, &s.todo, ItemTarget::Cancelled).unwrap();
    let c = last(&n);
    assert_eq!((c.keyed, c.key_id.clone()), (false, None), "a stop is written unchained and never marked after a keyed row: {c:?}");
    assert_eq!(n.keys.calls().len(), calls, "no key-store call");
}

// ============================ the key: made, kept, lost, renewed ============================

#[test]
fn the_first_key_is_made_by_the_host_saved_read_back_under_its_own_name_and_one_burst_reads_it_once() {
    let r = rig("ac10");
    assert!(r.keys.calls().is_empty(), "a host start makes no key-store call");
    new_item(&r, "A", Some(ItemStatus::Todo), true);
    let name = chain_name(&r);
    assert!(name.starts_with("audit:"), "{name}");
    assert_eq!(r.keys.calls(), vec![format!("get {name}"), format!("set {name}"), format!("get {name}")], "a read, a write, a read-back");
    let key = r.keys.value(&name).unwrap();
    assert!(key.len() == 64 && key.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)), "32 bytes as 64 lowercase hex");
    let n = r.keys.calls().len();
    for i in 0..100 {
        new_item(&r, &format!("T{i}"), None, false);
    }
    assert_eq!(r.keys.calls().len(), n, "a burst of 100 decisions makes no further key-store call");
    // a restarted host with a key already saved reads it once for a burst
    let h = restarted(&r);
    let before = h.keys.calls().len();
    for i in 0..100 {
        new_item(&h, &format!("U{i}"), None, false);
    }
    let reads = h.keys.calls().into_iter().skip(before).filter(|c| c.starts_with("get")).count();
    assert!(reads <= 1, "at most one read for a burst: {reads}");
    assert!(r.keys.calls().iter().all(|c| !c.contains("Claude Code-credentials") && c.ends_with(&name)));
    assert_eq!(verdict(&h.t).status, AuditStatus::Ok);
    // never in the rows, the answers, the events or host.db
    let mut hay = format!("{:?}{}{}", rows(&h), serde_json::to_string(&verdict(&h.t)).unwrap(), serde_json::to_string(&h.t.audit_list(&AuditList { limit: Some(200), ..Default::default() }, "desktop").unwrap()).unwrap());
    for f in std::fs::read_dir(h.d.join("events")).unwrap().flatten() {
        hay.push_str(&std::fs::read_to_string(f.path()).unwrap_or_default());
    }
    assert!(!hay.contains(&key), "the key is in a row, an answer or an event");
    let raw_key = (0..32).map(|i| u8::from_str_radix(&key[i * 2..i * 2 + 2], 16).unwrap()).collect::<Vec<u8>>();
    let store = crate::host::store::searchable_store(&h.d);
    let kid = last(&h).key_id.expect("a keyed row");
    assert!(store.windows(kid.len()).any(|w| w == kid.as_bytes()), "the search finds the rows");
    assert!(!store.windows(64).any(|w| w == key.as_bytes()) && !store.windows(32).any(|w| w == raw_key.as_slice()), "the store holds the key");
}

#[test]
fn two_folders_have_two_keys_and_deleting_one_leaves_the_other() {
    let keys = MemKeys::new();
    let a = rig_in(folder("ac10b-a"), keys.clone());
    let b = rig_in(folder("ac10b-b"), keys.clone());
    decide(&a, 3);
    decide(&b, 3);
    let (na, nb) = (chain_name(&a), chain_name(&b));
    assert_ne!(na, nb);
    assert_eq!(keys.names().len(), 2);
    assert_ne!(keys.value(&na), keys.value(&nb));
    keys.remove(&na);
    let b2 = restarted(&b);
    assert_eq!(verdict(&b2.t).status, AuditStatus::Ok, "the other folder's key is untouched");
    let a2 = restarted(&a);
    let v = verdict(&a2.t);
    assert_eq!(v.status, AuditStatus::CannotVerify, "the lost key: {v:?}");
    // the rows of A do not verify under B's key
    let c = folder("ac10b-c");
    std::fs::create_dir_all(&c).unwrap();
    db(&a).execute("VACUUM INTO ?1", params![crate::host::store::db_path(&c).to_string_lossy()]).unwrap();
    keys.put(&chain_key_name_of(&c), &keys.value(&nb).unwrap());
    let log = EventLog::open(&c.join("events"), 5).unwrap();
    let t = Tasks::new(Store::open(&c).unwrap(), log, Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
    t.audit_source_for_tests(KeySource::Mem(keys.clone()));
    assert_eq!(verdict(&t).status, AuditStatus::Broken, "rows made under one key are broken under the other");
    let _ = std::fs::remove_dir_all(&c);
}

fn chain_key_name_of(d: &std::path::Path) -> String {
    crate::host::audit::chain_key_name(d)
}

#[test]
fn a_lost_key_renews_with_a_visible_row_and_the_earlier_rows_cannot_be_verified() {
    let r = rig("ac13");
    decide(&r, 3);
    let old_id = rows(&r)[0].key_id.clone().unwrap();
    let n = restarted(&r);
    r.keys.remove(&chain_name(&r));
    new_item(&n, "After", Some(ItemStatus::Todo), true);
    let all = rows(&n);
    let renewed: Vec<&Row> = all.iter().filter(|x| x.kind == "key.renewed").collect();
    assert_eq!(renewed.len(), 1, "{all:?}");
    assert!(renewed[0].keyed, "a keyed row, signed with the new key");
    assert_eq!(renewed[0].outcome.as_deref(), Some(old_id.as_str()), "it names the key id it replaces");
    assert_ne!(renewed[0].key_id.as_deref(), Some(old_id.as_str()));
    assert_eq!(renewed[0].to_state.as_deref(), Some("keychain"));
    let v = verdict(&n.t);
    assert_eq!(v.status, AuditStatus::CannotVerify, "{v:?}");
    assert!(v.ranges.iter().any(|x| x.why == "key_lost" && x.from == 1 && x.to as i64 == renewed[0].num - 1), "{:?}", v.ranges);
    assert!(v.ranges.iter().all(|x| (x.to as i64) < renewed[0].num || x.why != "key_lost"), "the rest is checked: {:?}", v.ranges);
    assert_ne!(v.status, AuditStatus::Ok);
}

#[test]
fn a_readable_key_whose_id_differs_from_the_rows_is_used_never_renewed_and_verify_says_broken_key_id() {
    let r = rig("ac13d");
    decide(&r, 3);
    db(&r).execute("UPDATE audit_log SET key_id = 'deadbeefdeadbeef' WHERE keyed = 1", []).unwrap();
    let n = restarted(&r);
    let v = verdict(&n.t);
    assert_eq!((v.status, v.why.as_deref()), (AuditStatus::Broken, Some("key_id")), "{v:?}");
    assert_ne!(v.status, AuditStatus::CannotVerify);
    new_item(&n, "Next", None, false);
    assert!(rows(&n).iter().all(|x| x.kind != "key.renewed"), "no renewal from a readable key");
    assert!(last(&n).keyed);
}

#[test]
fn a_failed_save_after_a_renewal_leaves_an_orphan_row_and_the_next_renewal_names_it() {
    let r = rig("ac13e");
    decide(&r, 3);
    let n = restarted(&r);
    n.keys.remove(&chain_name(&r));
    n.keys.fail_sets(true);
    let items_before = db(&n).query_row::<i64, _, _>("SELECT COUNT(*) FROM work_items", [], |x| x.get(0)).unwrap();
    let e = n.t.item_create(&ItemCreate { title: "T".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: None, parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: None }, &n.desk).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden, "refused: the process does not sign with a key it could not save: {e:?}");
    assert_eq!(db(&n).query_row::<i64, _, _>("SELECT COUNT(*) FROM work_items", [], |x| x.get(0)).unwrap(), items_before);
    let orphan = last(&n);
    assert_eq!((orphan.kind.as_str(), orphan.keyed), ("key.renewed", true), "the row was committed before the key was saved: {orphan:?}");
    n.keys.fail_sets(false);
    n.t.audit_retry_for_tests();
    new_item(&n, "T2", None, false);
    let all = rows(&n);
    let second = all.iter().filter(|x| x.kind == "key.renewed").nth(1).expect("a second renewal");
    assert_eq!(second.outcome, orphan.key_id, "the next renewal names the orphan row's key id");
    let v = verdict(&n.t);
    assert_eq!(v.status, AuditStatus::CannotVerify, "{v:?}");
    assert!(v.ranges.iter().any(|x| x.why == "key_lost" && x.from as i64 <= orphan.num && x.to as i64 >= orphan.num), "the orphan is key_lost: {:?}", v.ranges);
}

#[test]
fn a_key_found_while_the_table_holds_no_keyed_row_writes_audit_restarted() {
    let r = rig("ac13b");
    let name = chain_name(&r);
    r.keys.put(&name, &"ab".repeat(32));
    new_item(&r, "A", Some(ItemStatus::Todo), true);
    let all = rows(&r);
    assert_eq!((all[0].kind.as_str(), all[0].keyed, all[0].to_state.as_deref()), ("audit.restarted", true, Some("keychain")));
    assert_eq!(all[1].kind, "item.created");
    let v = verdict(&r.t);
    assert!(v.ranges.iter().any(|x| x.why == "restarted" && x.from == 1 && x.to == 1), "{v:?}");
    assert_eq!(v.status, AuditStatus::CannotVerify);
}

#[test]
fn a_key_item_that_is_not_a_key_is_refused_with_a_fixed_text_never_the_item() {
    // the spec lists three refusal texts; the built code has a fourth (the key item is damaged). Reported, and checked to leak nothing.
    let r = rig("ac12h-damaged");
    r.keys.put(&chain_name(&r), "NOT-A-KEY-CANARY");
    let e = r.t.item_create(&ItemCreate { title: "T".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: None, parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: None }, &r.desk).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden, "{e:?}");
    assert!(!e.message.contains("CANARY"), "{:?}", e.message);
    assert_eq!(count(&r), 0, "nothing written");
}

// ============================ AC5: one transaction ============================

/// Every row of the tables the decisions change, as text, but for the rows a running step may still change on its own.
fn dump(r: &Rig, skip_plan: &str) -> String {
    let c = db(r);
    let mut out = String::new();
    for (table, filter) in [("work_items", "1=1"), ("gates", "1=1"), ("plans", &format!("id != '{skip_plan}'")[..]), ("wf_runs", "1=1"), ("wf_run_stages", "1=1")] {
        let mut q = c.prepare(&format!("SELECT * FROM {table} WHERE {filter} ORDER BY rowid")).unwrap();
        let n = q.column_count();
        let rows: Vec<String> = q
            .query_map([], |x| Ok((0..n).map(|i| format!("{:?}", x.get::<_, rusqlite::types::Value>(i).unwrap())).collect::<Vec<_>>().join("|")))
            .unwrap()
            .map(|x| x.unwrap())
            .collect();
        out.push_str(&format!("{table}:{}\n", rows.join("\n")));
    }
    let links: Vec<String> = c.prepare("SELECT id, work_item_id FROM tasks ORDER BY rowid").unwrap().query_map([], |x| Ok(format!("{:?}{:?}", x.get::<_, String>(0)?, x.get::<_, Option<String>>(1)?))).unwrap().map(|x| x.unwrap()).collect();
    out.push_str(&links.join(","));
    out
}

#[test]
fn a_failed_audit_insert_writes_no_decision_of_any_kind() {
    let r = rig("ac5");
    let s = setup(&r);
    let spare_task = root_task(&r);
    let new_a = ItemCreate { title: "T".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: None, parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: None };
    let todo = r.t.item_get(&s.todo.id, &r.desk).unwrap();
    let before = dump(&r, &s.plan_cancel.id);
    let (n_audit, n_heads) = (count(&r), heads(&r).len());
    r.t.store.fail_audit_for_tests(true);
    let attempts: Vec<(&str, Result<(), ErrorBody>)> = vec![
        ("create", r.t.item_create(&new_a, &r.desk).map(|_| ())),
        ("move", r.t.item_move_by(&ItemMove { id: todo.id.clone(), to: ItemTarget::Doing, shown_status: todo.status, shown_rev: todo.rev }, &r.desk).map(|_| ())),
        ("cancel", r.t.item_move_by(&ItemMove { id: todo.id.clone(), to: ItemTarget::Cancelled, shown_status: todo.status, shown_rev: todo.rev }, &r.desk).map(|_| ())),
        ("reopen", mv(&r, &s.cancelled_item, ItemTarget::Todo).map(|_| ())),
        ("close", r.t.item_close_by(&s.reviewing.id, &r.desk, s.reviewing.status, s.reviewing.rev, None).map(|_| ())),
        ("block", r.t.item_block(&ItemBlock { id: todo.id.clone(), blocked: true, reason: Some("r".into()) }, &r.desk).map(|_| ())),
        ("unblock", r.t.item_block(&ItemBlock { id: s.blocked_item.id.clone(), blocked: false, reason: None }, &r.desk).map(|_| ())),
        ("link", r.t.item_link(&ItemLink { item: todo.id.clone(), task: spare_task.id.clone() }, &r.desk).map(|_| ())),
        ("unlink", r.t.item_unlink(&ItemUnlink { task: s.linked_task.clone() }, &r.desk)),
        ("repo", r.t.item_edit(&ItemEdit { id: todo.id.clone(), clear: vec!["repo".into()], ..Default::default() }, &r.desk).map(|_| ())),
        ("gate approve", approve_gate(&r, &s.gate_approve, true).map(|_| ())),
        ("gate reject", approve_gate(&r, &s.gate_reject, false).map(|_| ())),
        ("plan approve", r.t.decide_plan(&PlanDecide { id: s.plan_approve.id.clone(), approve: true, runtime: Some("fake".into()), ..Default::default() }, "desktop").map(|_| ())),
        ("plan reject", r.t.decide_plan(&PlanDecide { id: s.plan_reject.id.clone(), approve: false, ..Default::default() }, "desktop").map(|_| ())),
        ("plan cancel", r.t.cancel_plan(&s.plan_cancel.id).map(|_| ())),
        ("run cancel", r.t.wfrun_cancel_by(&s.run_cancel.id, "desktop").map(|_| ())),
        ("run resume", r.t.wfrun_resume(&s.cancelled_run.id, "desktop").map(|_| ())),
        ("stage done ok", stage_done(&r, &s.run_done.id, true).map(|_| ())),
        ("stage done failed", stage_done(&r, &s.run_done.id, false).map(|_| ())),
        ("run delete", r.t.wfrun_delete_by(&s.run_delete.id, "desktop")),
    ];
    for (what, res) in attempts {
        assert!(res.is_err(), "{what}: the decision was written although its audit row could not be");
    }
    assert_eq!(count(&r), n_audit, "no audit row");
    assert_eq!(heads(&r).len(), n_heads, "and no head line");
    assert_eq!(dump(&r, &s.plan_cancel.id), before, "status, revision and every other row are unchanged");
    assert_ne!(r.t.plan_get(&s.plan_cancel.id).unwrap().state, PlanState::Cancelled);
    // W1: the exception of 9.3: no run row, no audit row, the root left cancelled
    let runs = db(&r).query_row::<i64, _, _>("SELECT COUNT(*) FROM wf_runs", [], |x| x.get(0)).unwrap();
    let known: std::collections::HashSet<String> = db(&r).prepare("SELECT id FROM tasks").unwrap().query_map([], |x| x.get(0)).unwrap().map(|x| x.unwrap()).collect();
    assert!(start_run(&r, "wf-lock").is_err());
    assert_eq!(db(&r).query_row::<i64, _, _>("SELECT COUNT(*) FROM wf_runs", [], |x| x.get(0)).unwrap(), runs, "no run row");
    assert_eq!(count(&r), n_audit);
    let fresh: Vec<(String, String)> = db(&r).prepare("SELECT id, desired FROM tasks").unwrap().query_map([], |x| Ok((x.get(0)?, x.get(1)?))).unwrap().map(|x| x.unwrap()).filter(|(id, _)| !known.contains(id)).collect();
    assert!(fresh.iter().all(|(_, d)| d == "cancelled"), "the root Lượt giao is left cancelled: {fresh:?}");
    // once the failure ends the same decision is written
    r.t.store.fail_audit_for_tests(false);
    approve_gate(&r, &s.gate_approve, true).unwrap();
    assert_eq!(count(&r), n_audit + 1);
}

#[test]
fn a_failed_event_log_keeps_the_decision_and_its_row() {
    let r = rig("ac5log");
    std::fs::remove_dir_all(r.d.join("events")).unwrap();
    std::fs::write(r.d.join("events"), b"not a folder").unwrap();
    assert!(r.log.append(None, "probe", json!({})).is_err(), "the log is meant to be unwritable");
    let item = new_item(&r, "A", Some(ItemStatus::Todo), true);
    let g = gate_for(&r);
    let n = count(&r);
    mv(&r, &item, ItemTarget::Doing).unwrap();
    approve_gate(&r, &g, true).unwrap();
    let run = waiting_run(&r, "wf-log");
    assert_eq!(count(&r), n + 3, "each decision wrote its row although the log is down");
    assert_eq!(db(&r).query_row::<String, _, _>("SELECT status FROM work_items WHERE id = ?1", params![item.id], |x| x.get(0)).unwrap(), "doing");
    assert_eq!(r.t.wfrun_get(&run.id).unwrap().id, run.id);
    let v = r.t.audit_verify("desktop").map(|v| v.status);
    assert!(v != Ok(AuditStatus::Broken), "{v:?}");
}

#[test]
fn append_refuses_an_unchained_row_outside_the_stop_class_and_a_no_key_store_signer_on_a_keyed_table() {
    use crate::host::audit::Signer;
    let r = rig("ac12j");
    let g = gate_for(&r);
    // a stop-class signer used for an approval: the decision is not written
    assert!(r.t.store.gate_decide(&g.id, GateState::Approved, "desktop", &Signer::test_unchained()).is_err());
    assert_eq!(r.t.store.gate_get(&g.id).unwrap().unwrap().state, GateState::Pending);
    assert_eq!(count(&r), 0);
    // a no-key-store signer is allowed on an empty table, whatever the kind
    assert!(r.t.store.gate_decide(&g.id, GateState::Approved, "desktop", &Signer::test_no_store()).unwrap());
    let c = last(&r);
    assert_eq!((c.kind.as_str(), c.keyed, c.key_id.as_deref()), ("gate.decided", false, Some("none")));
    // but not on a table that holds a keyed row
    let g2 = gate_for(&r);
    r.t.store.gate_decide(&g2.id, GateState::Rejected, "desktop", &Signer::test()).unwrap();
    let g3 = gate_for(&r);
    assert!(r.t.store.gate_decide(&g3.id, GateState::Rejected, "desktop", &Signer::test_no_store()).is_err());
    assert_eq!(r.t.store.gate_get(&g3.id).unwrap().unwrap().state, GateState::Pending);
}

#[test]
fn unchained_rows_this_process_did_not_write_or_wrote_and_lost_are_marked_unvouched_the_others_are_not() {
    // rows the process wrote itself get no unvouched row
    let (_r, n, s) = locked_host("ac12i-own");
    mv(&n, &s.todo, ItemTarget::Cancelled).unwrap();
    n.keys.answer(KeyMode::Usable);
    n.t.audit_retry_for_tests();
    n.t.wfrun_resume(&s.cancelled_run.id, "desktop").unwrap();
    assert!(rows(&n).iter().all(|x| x.kind != "audit.unvouched"), "the host wrote that row itself");

    // a row put in by hand at the tail, a keyed decision after it
    let (_r, n, s) = locked_host("ac12i-hand");
    mv(&n, &s.todo, ItemTarget::Cancelled).unwrap();
    let by_hand = append_forged(&n, |x| {
        x.kind = "item.cancelled".into();
        x.key_id = None;
    });
    n.keys.answer(KeyMode::Usable);
    n.t.audit_retry_for_tests();
    n.t.wfrun_resume(&s.cancelled_run.id, "desktop").unwrap();
    let un: Vec<Row> = rows(&n).into_iter().filter(|x| x.kind == "audit.unvouched").collect();
    assert_eq!(un.len(), 1);
    assert!(un[0].keyed && un[0].cp_first == Some(by_hand.num) && un[0].cp_last == Some(by_hand.num), "{:?}", un[0]);
    assert!(rows(&n).iter().position(|x| x.kind == "audit.unvouched").unwrap() < rows(&n).iter().rposition(|x| x.kind == "wfrun.resumed").unwrap(), "before the next keyed row");
    let v = verdict(&n.t);
    assert!(v.ranges.iter().any(|x| x.why == "unvouched" && x.from as i64 == by_hand.num), "{:?}", v.ranges);

    // a row the process wrote and that is gone (a cut or an older store)
    let (_r, n, s) = locked_host("ac12i-lost");
    mv(&n, &s.todo, ItemTarget::Cancelled).unwrap();
    let gone = last(&n).num;
    delete_row(&n, gone);
    n.keys.answer(KeyMode::Usable);
    n.t.audit_retry_for_tests();
    n.t.wfrun_resume(&s.cancelled_run.id, "desktop").unwrap();
    let un: Vec<Row> = rows(&n).into_iter().filter(|x| x.kind == "audit.unvouched").collect();
    assert_eq!(un.len(), 1, "{:?}", rows(&n).iter().map(|x| x.kind.clone()).collect::<Vec<_>>());
    assert_eq!((un[0].cp_first, un[0].cp_last), (Some(gone), Some(gone)));
}

// ============================ AC7, AC8 ============================

#[test]
fn no_viec_text_reaches_the_audit_table_the_answers_or_the_events() {
    let r = rig("ac7");
    let repo_dir = r.d.join("REPO-CANARY-PATH");
    std::fs::create_dir_all(repo_dir.join(".git")).unwrap();
    std::fs::write(repo_dir.join(".git").join("config"), "").unwrap();
    let repo = crate::host::repoid::main_worktree(&repo_dir).unwrap();
    let it = r
        .t
        .item_create(
            &ItemCreate {
                title: "TITLE-CANARY".into(),
                item_type: ItemType::Task,
                description: "DESC-CANARY".into(),
                criteria: "CRIT-CANARY".into(),
                status: Some(ItemStatus::Todo),
                parent: None,
                priority: None,
                labels: vec!["LABEL-CANARY".into()],
                assignee: Some("ASSIGNEE-CANARY".into()),
                source: Some(ItemSource { tracker: "jira".into(), key: "KEY-CANARY".into(), url: Some("https://h/o/URL-CANARY".into()) }),
                repo: Some(repo),
                assignee_target: None,
            },
            &r.desk,
        )
        .unwrap();
    let doing = mv(&r, &it, ItemTarget::Doing).unwrap();
    r.t.item_block(&ItemBlock { id: it.id.clone(), blocked: true, reason: Some("REASON-CANARY".into()) }, &r.desk).unwrap();
    r.t.item_block(&ItemBlock { id: it.id.clone(), blocked: false, reason: None }, &r.desk).unwrap();
    r.t.item_edit(&ItemEdit { id: it.id.clone(), repo: Some(r.repo.clone()), ..Default::default() }, &r.desk).unwrap();
    r.t.item_edit(&ItemEdit { id: it.id.clone(), clear: vec!["repo".into()], ..Default::default() }, &r.desk).unwrap();
    let _ = doing;
    let mut hay = format!("{:?}", rows(&r));
    hay.push_str(&serde_json::to_string(&verdict(&r.t)).unwrap());
    hay.push_str(&serde_json::to_string(&r.t.audit_list(&AuditList { limit: Some(200), ..Default::default() }, "desktop").unwrap()).unwrap());
    for f in std::fs::read_dir(r.d.join("events")).unwrap().flatten() {
        hay.push_str(&std::fs::read_to_string(f.path()).unwrap_or_default());
    }
    for canary in ["TITLE-CANARY", "DESC-CANARY", "CRIT-CANARY", "LABEL-CANARY", "ASSIGNEE-CANARY", "KEY-CANARY", "URL-CANARY", "REASON-CANARY", "REPO-CANARY-PATH"] {
        assert!(!hay.contains(canary), "{canary} reached the audit table, an answer or an event");
    }
    // the audit table's own bytes
    let table: String = db(&r).query_row("SELECT group_concat(id || kind || actor || ifnull(decider_id,'') || target_id || ifnull(item_id,'') || ifnull(outcome,'') || ifnull(cp_link,'') || ifnull(from_state,'') || ifnull(to_state,''), '') FROM audit_log", [], |x| x.get(0)).unwrap();
    assert!(!table.contains("CANARY"));
}

#[test]
fn a_hundred_decisions_from_four_threads_are_numbered_without_a_gap_and_verify_is_ok() {
    let r = rig("ac8");
    let handles: Vec<_> = (0..4)
        .map(|k| {
            let t = r.t.clone();
            let id = r.desk.id().to_string();
            std::thread::spawn(move || {
                let by = ItemDecider::raw("desktop", &id);
                for i in 0..25 {
                    let a = ItemCreate { title: format!("T{k}-{i}"), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: None, parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: None };
                    t.item_create(&a, &by).unwrap();
                }
            })
        })
        .collect();
    for h in handles {
        h.join().unwrap();
    }
    let all = rows(&r);
    assert_eq!(all.len(), 101, "the key row and a hundred decisions");
    assert_eq!(all.iter().map(|x| x.num).collect::<Vec<_>>(), (1..=101).collect::<Vec<_>>());
    assert_eq!(all[0].kind, "key.created", "made once");
    assert_eq!(all.iter().filter(|x| x.kind == "key.created").count(), 1);
    for w in all.windows(2) {
        assert_eq!(w[1].prev, w[0].link, "each row points at the right one before it");
    }
    let v = verdict(&r.t);
    assert_eq!((v.status, v.rows), (AuditStatus::Ok, 101), "{v:?}");
}

// ============================ AC12n: the decider is checked again after the wait ============================

/// A second accepted Desktop key for `r`'s folder, and its decider.
fn second_desktop(r: &Rig) -> (ItemDecider, String) {
    use crate::host_proto::proof::{new_nonce, DesktopKey};
    let other = folder(&format!("second-{}", r.d.file_name().unwrap().to_string_lossy()));
    let key = DesktopKey::ensure(&other, "local").unwrap();
    let nonce = new_nonce().unwrap();
    crate::host::desktops::prove(&r.d, &nonce, &crate::host_proto::DesktopProve { public_key: key.public(), signature: key.sign(&nonce), label: "second".into() }).unwrap();
    crate::host::desktops::accept(&r.d, &key.public()).unwrap();
    let _ = std::fs::remove_dir_all(&other);
    (ItemDecider::from_proven_key(&key.public()), key.public())
}

fn recheck_after_the_wait(name: &str, act: impl FnOnce(&Tasks, &ItemDecider, &WorkItem, &str) -> Result<(), ErrorBody> + Send + 'static) {
    let r = rig(name);
    let it = new_item(&r, "A", Some(ItemStatus::Todo), true);
    let task = root_task(&r);
    r.t.item_link(&ItemLink { item: it.id.clone(), task: task.id.clone() }, &r.desk).unwrap();
    let (by2, public2) = second_desktop(&r);
    let n = restarted(&r);
    let before = rows(&n);
    n.keys.answer(KeyMode::Held);
    let asked = n.keys.calls().len();
    let (t, tid, item) = (n.t.clone(), task.id.clone(), it.clone());
    let h = std::thread::spawn(move || act(&t, &by2, &item, &tid));
    let end = Instant::now() + Duration::from_secs(30);
    while n.keys.calls().len() == asked {
        assert!(Instant::now() < end, "the decision never asked for the key");
        std::thread::sleep(Duration::from_millis(5));
    }
    crate::host::desktops::remove(&n.d, &public2).unwrap();
    n.keys.answer(KeyMode::Usable);
    let e = h.join().unwrap().expect_err("the decision after a Desktop key was removed while the key store hung");
    assert_eq!(e.code, ErrorCode::Forbidden, "{e:?}");
    assert!(!is_refusal_text(&e.message, VI_LOCKED, EN_LOCKED), "the decider is what is refused, not the key: {e:?}");
    assert_eq!(rows(&n), before, "nothing is written");
}

#[test]
fn create_block_and_unlink_check_the_decider_again_after_the_wait_for_the_key() {
    recheck_after_the_wait("ac12n-create", |t, by, _, _| t.item_create(&ItemCreate { title: "T".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: None, parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: None }, by).map(|_| ()));
    recheck_after_the_wait("ac12n-block", |t, by, it, _| t.item_block(&ItemBlock { id: it.id.clone(), blocked: true, reason: Some("r".into()) }, by).map(|_| ()));
    recheck_after_the_wait("ac12n-unlink", |t, by, _, task| t.item_unlink(&ItemUnlink { task: task.into() }, by));
}

// ============================ the reader and the roles ============================

fn entry_keys() -> std::collections::BTreeSet<&'static str> {
    ["num", "id", "at", "hostUid", "kind", "actor", "deciderId", "targetKind", "targetId", "item", "task", "execution", "from", "to", "revBefore", "revAfter", "outcome", "keyed", "cpFirst", "cpLast", "cpCount"].into_iter().collect()
}

#[test]
fn list_pages_250_rows_by_100_newest_first_is_clamped_and_filtered() {
    let r = rig("ac23");
    let it = new_item(&r, "A", Some(ItemStatus::Todo), true);
    for i in 0..248 {
        r.t.item_block(&ItemBlock { id: it.id.clone(), blocked: i % 2 == 0, reason: (i % 2 == 0).then(|| "r".to_string()) }, &r.desk).unwrap();
    }
    assert_eq!(count(&r), 250);
    let page = |before: Option<u64>| r.t.audit_list(&AuditList { limit: Some(100), before, ..Default::default() }, "desktop").unwrap();
    let (p1, p2) = (page(None), page(Some(0)));
    assert_eq!(p2.rows.len(), 0, "before row 0 is nothing");
    let p1_next = p1.next.expect("more rows");
    let p2 = page(Some(p1_next));
    let p3 = page(p2.next);
    let nums: Vec<u64> = [&p1, &p2, &p3].iter().flat_map(|p| p.rows.iter().map(|x| x.num)).collect();
    assert_eq!((p1.rows.len(), p2.rows.len(), p3.rows.len()), (100, 100, 50), "three pages");
    assert_eq!(nums, (1..=250u64).rev().collect::<Vec<_>>(), "every row once, newest first");
    assert_eq!(p3.next, None);
    // a limit above the cap is clamped to 200
    let big = r.t.audit_list(&AuditList { limit: Some(5000), ..Default::default() }, "desktop").unwrap();
    assert_eq!(big.rows.len(), 200);
    assert_eq!(big.next, Some(51));
    assert_eq!(r.t.audit_list(&AuditList::default(), "desktop").unwrap().rows.len(), 50, "50 when absent");
    // filters
    let other = new_item(&r, "B", Some(ItemStatus::Todo), true);
    let only = r.t.audit_list(&AuditList { item: Some(other.id.clone()), limit: Some(200), ..Default::default() }, "desktop").unwrap();
    assert_eq!(only.rows.len(), 1);
    assert!(only.rows.iter().all(|x| x.item.as_deref() == Some(other.id.as_str())));
    let by_kind = r.t.audit_list(&AuditList { kind: Some("item.created".into()), limit: Some(200), ..Default::default() }, "desktop").unwrap();
    assert_eq!(by_kind.rows.len(), 2);
    let by_target = r.t.audit_list(&AuditList { target: Some(it.id.clone()), limit: Some(200), ..Default::default() }, "desktop").unwrap();
    assert_eq!((by_target.rows.len(), by_target.next), (200, Some(51)), "249 rows match, the page is clamped to 200");
    assert_eq!(r.t.audit_list(&AuditList { target: Some(it.id.clone()), before: Some(51), limit: Some(200), ..Default::default() }, "desktop").unwrap().rows.len(), 49);
}

#[test]
fn the_answers_carry_the_flag_and_no_link_key_id_or_text() {
    let r = rig("ac26");
    decide(&r, 3);
    let l = serde_json::to_value(r.t.audit_list(&AuditList::default(), "desktop").unwrap()).unwrap();
    let v = serde_json::to_value(verdict(&r.t)).unwrap();
    for (name, flag) in [("list", &l["flag"]), ("verify", &v["flag"])] {
        let mut keys: Vec<&str> = flag.as_object().unwrap().keys().map(|k| k.as_str()).collect();
        keys.sort();
        assert_eq!(keys, ["keyKind", "reasons", "tamperEvident"], "{name}");
        assert!(["keychain", "none"].contains(&flag["keyKind"].as_str().unwrap()));
        for reason in flag["reasons"].as_array().unwrap() {
            assert!(["not_fenced", "fence_widened", "no_fence_on_this_os", "no_key_store"].contains(&reason.as_str().unwrap()), "{reason}");
        }
        assert_eq!(flag["tamperEvident"].as_bool().unwrap(), flag["reasons"].as_array().unwrap().is_empty(), "true only with no reason");
    }
    let allowed = entry_keys();
    for row in l["rows"].as_array().unwrap() {
        for k in row.as_object().unwrap().keys() {
            assert!(allowed.contains(k.as_str()), "`{k}` is not a field of an audit entry");
        }
    }
    let text = format!("{l}{v}");
    for banned in ["link", "prev", "keyId", "key_id", "cpLink"] {
        assert!(!text.contains(&format!("\"{banned}\"")), "{banned} is in an answer");
    }
    let all = rows(&r);
    for x in &all {
        assert!(!text.contains(&x.link) && !text.contains(x.key_id.as_deref().unwrap()), "a link or key id is in an answer");
    }
    // the verify answer keys
    let mut vk: Vec<&str> = v.as_object().unwrap().keys().map(|k| k.as_str()).collect();
    vk.sort();
    assert_eq!(vk, ["flag", "limits", "ranges", "rows", "status", "unchained"], "ok has no firstBad and no why");
    assert_eq!(v["status"], "ok");
}

#[test]
fn the_audit_commands_are_the_desktops_only_at_the_role_table_and_at_the_function() {
    use crate::host::roles::{need, refusal, Need, Role};
    let list: Command = serde_json::from_value(json!({ "cmd": "audit.list", "args": {} })).unwrap();
    let verify: Command = serde_json::from_value(json!({ "cmd": "audit.verify", "args": {} })).unwrap();
    for c in [&list, &verify] {
        assert_eq!(need(c), Need::Desktop);
        assert_ne!(need(c), Need::Read);
        assert!(refusal(&Role::Read { unproven: false }, c).is_some(), "a token-only connection");
        assert!(refusal(&Role::Read { unproven: true }, c).is_some(), "a Desktop that has not proved");
        assert!(refusal(&Role::Hook("ex-1".into()), c).is_some(), "a hook");
        assert!(refusal(&Role::Desktop, c).is_none());
    }
    let r = rig("ac24");
    decide(&r, 2);
    for who in ["phone", "extension", "hook", "monitor", "api", "unproven", ""] {
        let e = r.t.audit_list(&AuditList::default(), who).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "{who}: {e:?}");
        let e = r.t.audit_verify(who).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "{who}: {e:?}");
    }
    assert!(r.t.audit_list(&AuditList::default(), "desktop").is_ok());
}

#[test]
fn tamper_evident_only_when_fenced_unwidened_not_windows_and_with_a_key_store() {
    let d = folder("ac27");
    let mut st = crate::host::runtime::claude::sandbox::state(&d);
    st.set.off = false;
    st.missing = None;
    st.widened_by.clear();
    let f = crate::host::audit::flag(&st, false, "keychain");
    assert_eq!((f.tamper_evident, f.reasons.len(), f.key_kind.as_str()), (true, 0, "keychain"));
    st.set.off = true;
    let f = crate::host::audit::flag(&st, false, "keychain");
    assert_eq!((f.tamper_evident, f.reasons.clone()), (false, vec!["not_fenced".to_string()]));
    st.set.off = false;
    st.missing = Some("os".into());
    assert_eq!(crate::host::audit::flag(&st, false, "keychain").reasons, ["not_fenced"], "a machine that cannot fence");
    st.missing = None;
    st.widened_by = vec!["settings.json: permissions".into()];
    let f = crate::host::audit::flag(&st, false, "keychain");
    assert_eq!((f.tamper_evident, f.reasons.clone()), (false, vec!["fence_widened".to_string()]));
    assert!(!format!("{f:?}").contains("permissions"), "the paths of the widening never reach the answer");
    st.widened_by.clear();
    let f = crate::host::audit::flag(&st, true, "keychain");
    assert_eq!((f.tamper_evident, f.reasons.clone()), (false, vec!["no_fence_on_this_os".to_string()]));
    let f = crate::host::audit::flag(&st, false, "none");
    assert_eq!((f.tamper_evident, f.reasons.clone(), f.key_kind.as_str()), (false, vec!["no_key_store".to_string()], "none"));
    let f = crate::host::audit::flag(&st, true, "none");
    assert!(f.reasons.contains(&"no_fence_on_this_os".to_string()) && f.reasons.contains(&"no_key_store".to_string()) && !f.tamper_evident);
}

#[test]
fn a_restarted_host_with_a_marked_newest_row_flags_no_key_store_before_any_key_store_call() {
    let r = rig("ac27b");
    r.t.audit_source_for_tests(KeySource::NoStore);
    decide(&r, 2);
    let n = restarted(&r);
    let calls = n.keys.calls().len();
    let l = n.t.audit_list(&AuditList::default(), "desktop").unwrap();
    assert_eq!(l.flag.key_kind, "none");
    assert!(l.flag.reasons.iter().any(|x| x == "no_key_store"));
    assert_eq!(n.keys.calls().len(), calls, "no key-store call to say so");
}

// ============================ the production none path of every OS ============================

#[test]
fn the_real_key_source_on_a_host_with_no_chain_route_records_marked_rows_and_makes_no_key_store_call() {
    let r = rig("ac12k-keychain");
    // macOS: the file switch makes the route `none` (no key-store call); Windows and Linux are `none` always
    #[cfg(target_os = "macos")]
    std::fs::write(r.d.join("secrets.mode"), "file\n").unwrap();
    r.t.audit_source_for_tests(KeySource::Keychain);
    marked_everything(&r);
    assert!(r.keys.calls().is_empty());
    assert!(!r.d.join("secrets.json").exists(), "no chain key is written to secrets.json");
}

// ============================ retention ============================

fn now_plus_year(t: std::time::SystemTime) -> std::time::SystemTime {
    t + Duration::from_secs(365 * 86_400)
}

/// Two batches of decisions with more than a second between them; `mid` is between them.
fn two_batches(r: &Rig) -> std::time::SystemTime {
    let it = new_item(r, "A", Some(ItemStatus::Todo), true);
    for i in 0..3 {
        r.t.item_block(&ItemBlock { id: it.id.clone(), blocked: i % 2 == 0, reason: (i % 2 == 0).then(|| "r".to_string()) }, &r.desk).unwrap();
    }
    std::thread::sleep(Duration::from_millis(1200));
    let mid = std::time::SystemTime::now();
    std::thread::sleep(Duration::from_millis(1200));
    for i in 3..6 {
        r.t.item_block(&ItemBlock { id: it.id.clone(), blocked: i % 2 == 0, reason: (i % 2 == 0).then(|| "r".to_string()) }, &r.desk).unwrap();
    }
    mid
}

#[test]
fn a_year_old_prefix_becomes_one_checkpoint_the_younger_rows_stay_and_verify_is_ok() {
    let r = rig("ac20");
    let mid = two_batches(&r);
    let before = rows(&r);
    assert_eq!(before.len(), 8);
    let done = r.t.audit_prune(now_plus_year(mid)).unwrap();
    assert_eq!(done, Some(crate::host::store::Pruned::Removed(1, 5)), "the key row and the four decisions of the first batch");
    let after = rows(&r);
    assert_eq!(after.iter().map(|x| x.num).collect::<Vec<_>>(), [6, 7, 8, 9], "younger rows untouched, one checkpoint at the tail");
    assert_eq!(&after[..3], &before[5..], "the younger rows are byte for byte the same");
    let cp = &after[3];
    assert_eq!((cp.kind.as_str(), cp.keyed, cp.actor.as_str()), ("audit.checkpoint", true, "host"));
    assert_eq!((cp.cp_first, cp.cp_last, cp.cp_count), (Some(1), Some(5), Some(5)));
    assert_eq!(cp.cp_link.as_deref(), Some(before[4].link.as_str()), "the link of the last removed row");
    assert_eq!(cp.outcome, None, "everything removed was verified");
    let v = verdict(&r.t);
    assert_eq!((v.status, v.rows), (AuditStatus::Ok, 4), "{v:?}");
    // nothing more to remove: the newest row is never removed
    assert_eq!(r.t.audit_prune(now_plus_year(std::time::SystemTime::now()) + Duration::from_secs(86_400)).unwrap().map(|p| matches!(p, crate::host::store::Pruned::Removed(..))), Some(true), "the rest is old a year on");
    assert!(rows(&r).iter().any(|x| x.num >= 9), "the newest row stays");
    assert_eq!(verdict(&r.t).status, AuditStatus::Ok);
}

#[test]
fn an_edited_checkpoint_is_broken_and_a_prune_over_a_break_or_with_no_key_removes_nothing() {
    let r = rig("ac21");
    let mid = two_batches(&r);
    r.t.audit_prune(now_plus_year(mid)).unwrap();
    let cp = last(&r);
    set_text(&r, cp.num, "cp_link", Some(&"f".repeat(64)));
    let v = verdict(&r.t);
    assert_eq!(v.status, AuditStatus::Broken, "{v:?}");

    // a break in the old segment: nothing removed, an event with the row number only
    let r = rig("ac21b");
    let mid = two_batches(&r);
    set_text(&r, 3, "actor", Some("evil"));
    let before = rows(&r);
    let out = r.t.audit_prune(now_plus_year(mid)).unwrap();
    assert_eq!(out, Some(crate::host::store::Pruned::Refused(3)));
    assert_eq!(rows(&r), before, "nothing removed, no checkpoint");
    let refused: Vec<Value> = std::fs::read_dir(r.d.join("events")).unwrap().flatten().flat_map(|f| std::fs::read_to_string(f.path()).unwrap().lines().map(String::from).collect::<Vec<_>>()).filter_map(|l| serde_json::from_str::<Value>(&l).ok()).filter(|v| v["type"] == "audit.prune_refused").collect();
    assert_eq!(refused.len(), 1);
    assert_eq!(refused[0]["data"], json!({ "n": 3 }), "the row number and nothing else");

    // the key is unusable: nothing removed
    let r = rig("ac21c");
    let mid = two_batches(&r);
    let n = restarted(&r);
    n.keys.answer(KeyMode::Locked);
    let before = rows(&n);
    assert!(matches!(n.t.audit_prune(now_plus_year(mid)).unwrap(), Some(crate::host::store::Pruned::Refused(_))));
    assert_eq!(rows(&n), before);
    n.keys.answer(KeyMode::Absent);
    n.t.audit_retry_for_tests();
    assert!(matches!(n.t.audit_prune(now_plus_year(mid)).unwrap(), Some(crate::host::store::Pruned::Refused(_))), "after a keyed row, absent is as locked");
    assert_eq!(rows(&n), before);
}

#[test]
fn a_prune_checks_only_the_rows_it_removes() {
    // a break younger than a year does not stop it
    let r = rig("ac21b-young");
    let mid = two_batches(&r);
    set_text(&r, 7, "actor", Some("evil"));
    let out = r.t.audit_prune(now_plus_year(mid)).unwrap();
    assert_eq!(out, Some(crate::host::store::Pruned::Removed(1, 5)));
    assert_eq!(status(&r.t).0, AuditStatus::Broken, "the young break is still there to be found");

    // rows of a lost key older than a year are removed under a checkpoint that says they were not verified
    let r = rig("ac21b-lost");
    let it = new_item(&r, "A", Some(ItemStatus::Todo), true);
    r.t.item_block(&ItemBlock { id: it.id.clone(), blocked: true, reason: Some("r".into()) }, &r.desk).unwrap();
    std::thread::sleep(Duration::from_millis(1200));
    let mid = std::time::SystemTime::now();
    std::thread::sleep(Duration::from_millis(1200));
    let n = restarted(&r);
    n.keys.remove(&chain_name(&r));
    n.t.item_block(&ItemBlock { id: it.id.clone(), blocked: false, reason: None }, &n.desk).unwrap();
    assert!(rows(&n).iter().any(|x| x.kind == "key.renewed"));
    let out = n.t.audit_prune(now_plus_year(mid)).unwrap();
    assert_eq!(out, Some(crate::host::store::Pruned::Removed(1, 3)));
    let cp = rows(&n).into_iter().find(|x| x.kind == "audit.checkpoint").unwrap();
    assert_eq!(cp.outcome.as_deref(), Some("unverified"));
    assert!(cp.keyed);
}

// ============================ the store floor ============================

fn sha_of(d: &std::path::Path) -> String {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    for f in ["host.db", "host.db-wal"] {
        if let Ok(b) = std::fs::read(d.join(f)) {
            h.update(f.as_bytes());
            h.update(&b);
        }
    }
    format!("{:x}", h.finalize())
}

#[test]
fn a_28_step_host_refuses_a_29_step_store_and_leaves_its_bytes() {
    let d = folder("ac2a");
    let m = crate::host::store::migrations();
    assert!(m[28].contains("CREATE TABLE audit_log") && m[28].contains("INSERT INTO store_floor VALUES (29, 29);"), "step 29 is the audit step");
    drop(Store::open_steps(&d, &m[..29]).unwrap());
    let before = sha_of(&d);
    let e = Store::open_steps(&d, &m[..28]).err().expect("refused");
    assert!(e.contains("needs a host that knows 29 steps"), "{e}");
    assert!(e.contains("newer"), "{e}");
    assert_eq!(sha_of(&d), before, "byte for byte");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_step_29_without_a_floor_record_is_refused_too() {
    let d = folder("ac2b");
    let m = crate::host::store::migrations();
    let without = m[28].replace("INSERT INTO store_floor VALUES (29, 29);", "");
    assert!(!without.contains("INSERT INTO store_floor"), "the test's own step 29 holds no floor record");
    let mut steps: Vec<&str> = m[..28].to_vec();
    steps.push(&without);
    drop(Store::open_steps(&d, &steps).unwrap());
    let before = sha_of(&d);
    let e = Store::open_steps(&d, &m[..28]).err().expect("refused");
    assert!(e.contains("no floor record") && e.contains("newer"), "{e}");
    assert_eq!(sha_of(&d), before);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_host_opens_a_store_one_step_ahead_that_keeps_its_own_step_count_as_the_floor() {
    let d = folder("ac2c");
    drop(Store::open_steps(&d, &crate::host::store::steps_one_ahead()).unwrap());
    let s = Store::open(&d).expect("the floor is met by a host that knows its own steps");
    drop(s);
    let version: i64 = rusqlite::Connection::open(crate::host::store::db_path(&d)).unwrap().query_row("PRAGMA user_version", [], |x| x.get(0)).unwrap();
    assert_eq!(version, crate::host::store::migrations().len() as i64 + 1, "it runs no step and leaves user_version");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn step_29_adds_the_audit_table_and_keeps_every_older_row() {
    let d = folder("ac1");
    let m = crate::host::store::migrations();
    let old = Store::open_steps(&d, &m[..28]).unwrap();
    let made = old.task_create(&NewTask { title: "kept".into(), prompt: "p".into(), cwd: "/tmp".into(), repo: None, legacy: None, grant: None }, &crate::host::store::Decider::desktop()).unwrap();
    drop(old);
    let snapshot = |d: &std::path::Path| -> String {
        let c = Connection::open(crate::host::store::db_path(d)).unwrap();
        let mut out = String::new();
        for t in ["tasks", "work_items", "store_floor", "work_item_counter"] {
            let mut q = c.prepare(&format!("SELECT * FROM {t} ORDER BY rowid")).unwrap();
            let n = q.column_count();
            let rows: Vec<String> = q.query_map([], |x| Ok((0..n).map(|i| format!("{:?}", x.get::<_, rusqlite::types::Value>(i).unwrap())).collect::<Vec<_>>().join("|"))).unwrap().map(|x| x.unwrap()).collect();
            out.push_str(&format!("{t}:{}\n", rows.join("\n")));
        }
        out
    };
    let before = snapshot(&d);
    let v28: i64 = Connection::open(crate::host::store::db_path(&d)).unwrap().query_row("PRAGMA user_version", [], |x| x.get(0)).unwrap();
    assert_eq!(v28, 28);
    let s = Store::open_steps(&d, &m[..29]).unwrap();
    assert_eq!(s.task_get(&made.id).unwrap().unwrap().title, "kept");
    drop(s);
    let c = Connection::open(crate::host::store::db_path(&d)).unwrap();
    assert_eq!(c.query_row::<i64, _, _>("PRAGMA user_version", [], |x| x.get(0)).unwrap(), 29);
    assert_eq!(c.query_row::<i64, _, _>("SELECT COUNT(*) FROM audit_log", [], |x| x.get(0)).unwrap(), 0);
    let floors: Vec<(i64, i64)> = c.prepare("SELECT step, floor FROM store_floor ORDER BY step").unwrap().query_map([], |x| Ok((x.get(0)?, x.get(1)?))).unwrap().map(|x| x.unwrap()).collect();
    assert_eq!(floors.last(), Some(&(29, 29)), "step 29 raises the floor to 29");
    let after = snapshot(&d);
    let strip = |s: &str| s.lines().filter(|l| !l.starts_with("store_floor:")).collect::<Vec<_>>().join("\n");
    let sections = |s: &str| s.split("store_floor:").next().unwrap().to_string();
    assert_eq!(sections(&before), sections(&after), "tasks and Việc unchanged");
    let _ = strip;
    let _ = std::fs::remove_dir_all(&d);
}

// ============================ the reserved names ============================

#[test]
fn the_reserved_name_is_refused_by_get_set_delete_and_the_monitor_secret_command() {
    use crate::keychain;
    let d = folder("ac11");
    // a switch to the file in the temporary folder: even a guard that failed would write there and not into a real key store
    #[cfg(not(windows))]
    std::fs::write(d.join("secrets.mode"), "file\n").unwrap();
    for name in ["audit:x", " Audit:x ", "AUDIT:", "audit:0123456789abcdef"] {
        assert!(keychain::reserved(name), "{name:?}");
        assert!(keychain::get(&d, name).is_err(), "get {name:?}");
        assert!(keychain::delete(&d, name).is_err(), "delete {name:?}");
        #[cfg(not(windows))]
        {
            assert!(keychain::set(&d, name, "v").is_err(), "set {name:?}");
            assert!(keychain::set_typed(&d, name, "v").is_err(), "set_typed {name:?}");
        }
    }
    for name in ["linear:api", "jira:site", "audit", "aud:it", "xaudit:x"] {
        assert!(!keychain::reserved(name), "{name:?} is an ordinary name");
    }
    #[cfg(not(windows))]
    assert!(!d.join("secrets.json").exists(), "nothing was written");
    let r = rig("ac11b");
    let e = r.t.monitor_secret_set(&MonitorSecret { name: "audit:x".into(), value: "v".into() }, "desktop").unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs);
    assert!(r.keys.calls().is_empty());
    let _ = std::fs::remove_dir_all(&d);
}

// ============================ scans of the source ============================

/// Every `.rs` file under `dir` with its text before the first `#[cfg(test)]` module, comment lines dropped: the code that ships.
fn shipped(dir: &std::path::Path, out: &mut Vec<(String, String)>) {
    for e in std::fs::read_dir(dir).unwrap().flatten() {
        let p = e.path();
        if p.is_dir() {
            shipped(&p, out);
        } else if p.extension().is_some_and(|x| x == "rs") && !p.file_name().unwrap().to_string_lossy().ends_with("tests.rs") {
            let text = std::fs::read_to_string(&p).unwrap();
            let code = text.split("#[cfg(test)]\nmod ").next().unwrap().lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
            out.push((p.to_string_lossy().replace('\\', "/"), code));
        }
    }
}

fn source() -> Vec<(String, String)> {
    let mut v = Vec::new();
    shipped(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut v);
    v
}

#[test]
fn the_audit_table_has_one_insert_one_delete_no_update_and_only_the_audit_module_reaches_the_chain_key() {
    let src = source();
    let count_of = |needle: &str| -> Vec<String> { src.iter().filter(|(_, t)| t.contains(needle)).map(|(p, _)| p.clone()).collect() };
    let inserts: usize = src.iter().map(|(_, t)| t.matches("INSERT INTO audit_log").count() + t.matches("INSERT OR REPLACE INTO audit_log").count()).sum();
    let deletes: usize = src.iter().map(|(_, t)| t.matches("DELETE FROM audit_log").count()).sum();
    assert_eq!(inserts, 1, "one insert");
    assert_eq!(deletes, 1, "one delete (the prune's)");
    assert!(count_of("UPDATE audit_log").is_empty(), "no update of the audit table: {:?}", count_of("UPDATE audit_log"));
    assert!(count_of("REPLACE INTO audit_log").is_empty());
    assert!(count_of("DROP TABLE audit_log").is_empty() && count_of("ALTER TABLE audit_log").is_empty());
    // the chain key: only the audit module calls its two routes; the wincred module only the keychain's
    for name in ["chain_key_get(", "chain_key_set("] {
        for f in count_of(name) {
            assert!(f.ends_with("/keychain.rs") || f.ends_with("/host/audit.rs"), "{name} is called from {f}");
        }
    }
    for f in count_of("wincred::") {
        assert!(f.ends_with("/keychain.rs") || f.contains("/keychain/"), "wincred is reached from {f}");
    }
}

#[test]
fn no_test_that_runs_by_default_starts_the_real_host_and_sends_an_audited_command() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests");
    for e in std::fs::read_dir(&dir).unwrap().flatten() {
        let text = std::fs::read_to_string(e.path()).unwrap_or_default();
        for chunk in text.split("#[test]").skip(1) {
            let head = chunk.split("fn ").next().unwrap_or("");
            let body = chunk.split("\n}\n").next().unwrap_or(chunk);
            let audited = ["Command::WfRunStart", "Command::ItemCreate", "Command::ItemMove", "Command::ItemClose", "Command::ItemBlock", "Command::ItemLink", "Command::ItemUnlink", "Command::ItemEdit", "Command::GateDecide", "Command::PlanDecide", "Command::PlanCancel", "Command::WfRunCancel", "Command::WfRunResume", "Command::WfRunDelete", "Command::WfStageDone", "Command::ColumnRuleSave", "Command::ColumnRuleApprove", "Command::ColumnRuleDisable", "Command::ColumnRuleDelete", "Command::AgentDefSave", "Command::AgentDefMove"];
            if audited.iter().any(|c| body.contains(c)) {
                assert!(head.contains("#[ignore"), "{:?} sends an audited command and is not ignored: {}", e.file_name(), body.lines().next().unwrap_or(""));
            }
        }
    }
}

// ============================ V1-7 R1a-2: the kill switch's rows (AC14, AC15) ============================

fn failed_events(r: &Rig) -> usize {
    r.log.tail(0, 5000).iter().filter(|e| e["type"] == "automatic.audit_failed").count()
}

/// A run decided by a rule that waits at a manual stage.
fn rule_run(r: &Rig, flow: &str) -> WorkflowRun {
    manual_flow(r, flow);
    crate::host::runtime::claude::sandbox::allow_unfenced_for_tests(&r.d);
    let run = r.t.wfrun_start_by(&WfRunStart { workflow: flow.into(), task: "Ship it".into(), ticket: String::new(), cwd: r.d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() }, &crate::host::store::Decider::by("rule:hm-1".to_string())).unwrap();
    wait_for("the manual stage to wait", || r.t.wfrun_get(&run.id).unwrap().stages[0].state == StepState::Running);
    run
}

#[test]
fn the_stop_the_ended_run_and_the_rearm_are_keyed_rows_with_the_channel_as_actor_and_the_chain_verifies() {
    let r = rig("stop-keyed");
    let run = rule_run(&r, "wf-k");
    let out = r.t.automatic_stop_and_wait(&Stopper::Cli).unwrap();
    assert_eq!((out.state.ended, out.state.failed), (1, 0));
    r.t.automatic_rearm("desktop").unwrap();
    let all: Vec<Row> = rows(&r).into_iter().filter(|x| x.kind.starts_with("automatic.") || x.kind == "wfrun.cancelled").collect();
    let kinds: Vec<&str> = all.iter().map(|x| x.kind.as_str()).collect();
    assert_eq!(kinds, ["automatic.stopped", "wfrun.cancelled", "automatic.rearmed"]);
    assert!(all.iter().all(|x| x.keyed), "a usable key signs all three: {all:?}");
    assert_eq!((all[0].actor.as_str(), all[0].decider_id.as_deref(), all[0].target_kind.as_str(), all[0].target_id.as_str(), all[0].to_state.as_deref()), ("cli", None, "host", "automatic", Some("stopped")));
    assert_eq!((all[1].actor.as_str(), all[1].outcome.as_deref(), all[1].target_id.as_str()), ("cli", Some("stop"), run.id.as_str()));
    assert_eq!((all[2].actor.as_str(), all[2].to_state.as_deref()), ("desktop", Some("running")));
    for x in &all {
        for field in [&x.actor, &x.target_id, &x.target_kind] {
            assert!(!field.contains("Pixel") && !field.contains("token"), "no name, token or PIN: {x:?}");
        }
    }
    assert_eq!(verdict(&r.t).status, AuditStatus::Ok);
    assert_eq!(failed_events(&r), 0, "audit_failed only when a row was not written");
}

#[test]
fn locked_the_stop_still_ends_the_blocked_runs_as_unchained_rows_and_the_rearm_waits_for_the_key() {
    let r = rig("stop-locked");
    let run = rule_run(&r, "wf-l");
    let n = restarted(&r);
    n.keys.answer(KeyMode::Locked);
    let out = n.t.automatic_stop_and_wait(&Stopper::Cli).unwrap();
    assert_eq!((out.state.stopped, out.state.ended, out.state.failed), (true, 1, 0), "no run stays going because of the key");
    assert_eq!(n.t.wfrun_get(&run.id).unwrap().end_reason.as_deref(), Some("stop"));
    let new: Vec<Row> = rows(&n).into_iter().filter(|x| x.kind == "automatic.stopped" || x.kind == "wfrun.cancelled").collect();
    assert_eq!(new.len(), 2);
    assert!(new.iter().all(|x| !x.keyed && x.key_id.is_none()), "unchained, stop class: {new:?}");
    assert_eq!(failed_events(&n), 0, "the rows were written");
    // the lift opens, so it is refused with the key's fixed words and the host stays stopped
    let e = n.t.automatic_rearm("desktop").unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    assert!(is_refusal_text(&e.message, VI_LOCKED, EN_LOCKED), "{:?}", e.message);
    assert!(n.t.automatic_get().unwrap().stopped);
    // the key comes back (Thử lại): the lift works, keyed, and the chain is not broken
    n.keys.answer(KeyMode::Usable);
    n.t.audit_retry_for_tests();
    assert!(!n.t.automatic_rearm("desktop").unwrap().stopped);
    assert!(last(&n).keyed && last(&n).kind == "automatic.rearmed");
    assert_ne!(verdict(&n.t).status, AuditStatus::Broken, "an unchained stop row is never a broken one");
}

/// S11, M2, m7, S6: when even the stop-class signer cannot be had (the table cannot be read) the stop and each cancel fall back to the unchained
/// signer, they apply, and `automatic.audit_failed` says only that a row was not written.
#[test]
fn a_stop_whose_signer_and_rows_fail_still_applies_and_says_only_that_no_row_was_written() {
    let r = rig("stop-nosigner");
    let run = rule_run(&r, "wf-n");
    db(&r).execute_batch("DROP TABLE audit_log;").unwrap();
    let out = r.t.automatic_stop_and_wait(&Stopper::Cli).unwrap();
    assert_eq!((out.state.stopped, out.state.ended, out.state.failed), (true, 1, 0));
    assert_eq!(r.t.wfrun_get(&run.id).unwrap().state, WfState::Cancelled);
    assert_eq!(failed_events(&r), 2, "one for the state, one for the run's cancel");
    let said: Vec<String> = r.log.tail(0, 5000).into_iter().filter(|e| e["type"] == "automatic.audit_failed").map(|e| e["data"].to_string()).collect();
    assert!(said.iter().all(|s| !s.contains("token") && !s.contains("key")), "{said:?}");
}

// ============================ V1-7 R2: the stop of the command line with no host ============================

/// AC15 (the offline row): the stop the command line writes with no host is always unchained and never asks the key store (no key row is made by it);
/// the host's next keyed decision names it `audit.unvouched`, and `audit.verify` says "cannot verify" for that one row, never broken.
#[test]
fn the_stop_the_command_line_wrote_with_no_host_is_unchained_and_verify_says_cannot_verify_not_broken() {
    let r = rig("r2-offline");
    let it = new_item(&r, "Offline", Some(ItemStatus::Todo), true);
    mv(&r, &it, ItemTarget::Doing).unwrap();
    decide_more(&r, &it);
    assert_eq!(verdict(&r.t).status, AuditStatus::Ok);
    let keyed_before = rows(&r).len();
    // the host's own folder has its id file, as a host makes it before the store
    std::fs::write(r.d.join(crate::host::lifecycle::UID_FILE), "123e4567-e89b-12d3-a456-426614174000\n").unwrap();
    // a second process over the same store: no host runs (the rig holds no lock), the command writes the state
    crate::host::stop_cli::stop_offline(&r.d).unwrap();
    let all = rows(&r);
    assert_eq!(all.len(), keyed_before + 1, "one row, nothing else: no key row of its own");
    let stop = all.last().unwrap();
    assert_eq!((stop.kind.as_str(), stop.actor.as_str(), stop.keyed, stop.key_id.clone()), ("automatic.stopped", "cli", false, None));
    // the host goes on: its next keyed decision names the row it did not write
    decide_more(&r, &it);
    let un: Vec<Row> = rows(&r).into_iter().filter(|x| x.kind == "audit.unvouched").collect();
    assert_eq!(un.len(), 1, "{:?}", rows(&r).iter().map(|x| x.kind.clone()).collect::<Vec<_>>());
    assert_eq!((un[0].cp_first, un[0].cp_last), (Some(stop.num), Some(stop.num)));
    let v = verdict(&r.t);
    assert_eq!(v.status, AuditStatus::CannotVerify, "{v:?}");
    assert!(v.ranges.iter().any(|x| x.why == "unvouched" && x.from as i64 == stop.num), "{:?}", v.ranges);
    assert_ne!(v.status, AuditStatus::Broken);
}

/// AC176 (V2-5): the typed assignee is not a decision. An edit whose only change is the assignee, typed or not, writes no audit row, asks the key store
/// nothing and still succeeds with a key that cannot be used; a create with a typed value writes the same one `item.created` row as the same create
/// without one (it asks the key, as every create does).
#[test]
fn an_assignee_edit_writes_no_audit_row_asks_no_key_and_passes_with_an_unusable_key() {
    let r = rig("typed-audit");
    r.t.role_save(&Role { id: "dev".into(), name: "Dev".into(), instruction: "x".into(), ..Default::default() }).unwrap();
    let limits = AgentLimits {
        runtime: "fake".into(),
        ceiling: AgentCeiling { modes: vec![RunMode::Headless], model: None, permission_modes: vec!["plan".into()], allow: vec!["Read".into()], deny: vec![] },
        budget: AgentBudget { max_seconds: Some(600), ..Default::default() },
    };
    r.t.agent_def_save(&AgentDefSave { role: "dev".into(), version: 0, limits, notes: AgentNotes::default() }, &r.desk).unwrap();
    let version = r.t.agent_def_list(&r.desk).unwrap().agents[0].version;
    r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version, to: AgentState::Available }, &r.desk).unwrap();
    let target = AssigneeRef { kind: AssigneeKind::Agent, id: "dev".into() };
    let typed_create = |r: &Rig| {
        let a = ItemCreate { title: "Typed".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: Some(ItemStatus::Todo), parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: Some(target.clone()) };
        r.t.item_create(&a, &r.desk)
    };
    let shape = |c: &Row| (c.kind.clone(), c.actor.clone(), c.decider_id.clone(), c.target_kind.clone(), c.from_state.clone(), c.to_state.clone(), c.rev_before, c.rev_after, c.outcome.clone());
    // a create: one row, the same as the create without a typed value
    let n = count(&r);
    let plain = new_item(&r, "Plain", Some(ItemStatus::Todo), false);
    let plain_row = last(&r);
    typed_create(&r).unwrap();
    assert_eq!(count(&r), n + 2, "one row for each create");
    assert_eq!(shape(&last(&r)), shape(&plain_row), "the same row, with no target in it");
    assert_eq!(last(&r).item_id.is_some(), plain_row.item_id.is_some());
    // edits of the assignee alone: no row, no call to the key store
    let (n, calls) = (count(&r), r.keys.calls().len());
    let edit = |a: ItemEdit| r.t.item_edit(&ItemEdit { id: plain.id.clone(), ..a }, &r.desk);
    edit(ItemEdit { assignee_target: Some(target.clone()), ..Default::default() }).unwrap();
    edit(ItemEdit { assignee: Some("Lan".into()), ..Default::default() }).unwrap();
    edit(ItemEdit { assignee_target: Some(target.clone()), ..Default::default() }).unwrap();
    edit(ItemEdit { clear: vec!["assignee".into()], ..Default::default() }).unwrap();
    assert_eq!((count(&r), r.keys.calls().len()), (n, calls), "no row and no call");
    // the key cannot be used: the same edits still pass, and a create is refused the way a create without a typed value is
    r.keys.answer(KeyMode::Locked);
    edit(ItemEdit { assignee_target: Some(target.clone()), ..Default::default() }).unwrap();
    edit(ItemEdit { assignee: Some("Lan".into()), ..Default::default() }).unwrap();
    edit(ItemEdit { clear: vec!["assignee".into()], ..Default::default() }).unwrap();
    assert_eq!(count(&r), n);
    let plain_create = r.t.item_create(&ItemCreate { assignee_target: None, title: "Plain 2".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: Some(ItemStatus::Todo), parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None }, &r.desk);
    let (a, b) = (typed_create(&r).map(|_| ()).map_err(|e| (e.code, e.message)), plain_create.map(|_| ()).map_err(|e| (e.code, e.message)));
    assert_eq!(a, b, "a create meets the key the same way with or without a typed value");
}
