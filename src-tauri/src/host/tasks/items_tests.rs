//! Q1: the function-level tests of the guards of V1-1 (G0, G4, G5, G6), written from docs/v1-work-item-spec.md 4.5 and 8.5 to 8.7 and from
//! V0-4 (table A, AC19 to AC22), not from the code of the guards. Every refusal asserts that the stored row is what it was: the row is read
//! by a second SQLite connection of this file, so a test never leans on the read path of the module it checks.
//!
//! Two states the public API cannot reach are seeded in SQL (the columns are those of step 28, spec 8.2): a Lượt giao linked to a Việc that
//! waits in Chờ xếp (a link is refused there, and a Việc never goes back), and a revision at the top of `u32`.
use super::items::test_desktop;
use super::*;
use crate::host::{NoObserver, RING_BYTES};
use crate::host_proto::RunState as WfState;
use rusqlite::{Connection, params};
use std::sync::{Barrier, mpsc};

const HANG: &str = r#"[{"event":"started"},{"event":"hang"}]"#;
const QUICK: &str = r#"[{"event":"started"},{"event":"finished","outcome":"succeeded"}]"#;
const FAILS: &str = r#"[{"event":"started"},{"event":"finished","outcome":"failed","reason":"boom"}]"#;

const ALL: [ItemStatus; 6] = [ItemStatus::Backlog, ItemStatus::Todo, ItemStatus::Doing, ItemStatus::Review, ItemStatus::Done, ItemStatus::Cancelled];

/// A host on a temporary folder with the fake runtime, one accepted Desktop key, and one git folder for the repo of a Việc.
struct Rig {
    t: Arc<Tasks>,
    log: Arc<EventLog>,
    d: std::path::PathBuf,
    repo: std::path::PathBuf,
    desk: ItemDecider,
}

impl Drop for Rig {
    fn drop(&mut self) {
        self.t.cancel_all_runs();
        let _ = std::fs::remove_dir_all(&self.d);
    }
}

fn rig(name: &str) -> Rig {
    rig_with(name, false)
}

/// `broken_log`: the folder of the event log is swapped for a file before anything is appended, so every append fails.
fn rig_with(name: &str, broken_log: bool) -> Rig {
    let d = std::env::temp_dir().join(format!("iketerm-items-q1-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let log = EventLog::open(&d.join("events"), 1).unwrap();
    if broken_log {
        std::fs::remove_dir_all(d.join("events")).unwrap();
        std::fs::write(d.join("events"), b"not a folder").unwrap();
        assert!(log.append(None, "probe", json!({})).is_err(), "the log was meant to be unwritable");
    }
    let host = Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES));
    let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), host);
    let desk = test_desktop(&d);
    let repo = d.join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    let made = std::process::Command::new("git").arg("init").arg("-q").current_dir(&repo).output().map(|o| o.status.success()).unwrap_or(false);
    assert!(made, "git init");
    Rig { t, log, d, repo, desk }
}

fn wait_for(what: &str, mut f: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(60);
    while !f() {
        assert!(Instant::now() < end, "gave up waiting for {what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

// ---- the stored rows, read by this file's own connection ----

fn db(r: &Rig) -> Connection {
    let c = Connection::open(crate::host::store::db_path(&r.d)).unwrap();
    c.busy_timeout(Duration::from_secs(10)).unwrap();
    c
}

/// status, rev, decided_by, decider_id, decided_at
type Row = (String, i64, String, String, String);

fn stored(r: &Rig, id: &str) -> Row {
    db(r).query_row("SELECT status, rev, decided_by, decider_id, decided_at FROM work_items WHERE id = ?1", params![id], |x| Ok((x.get(0)?, x.get(1)?, x.get(2)?, x.get(3)?, x.get(4)?))).unwrap()
}

fn linked(r: &Rig, task: &str) -> Option<String> {
    db(r).query_row("SELECT work_item_id FROM tasks WHERE id = ?1", params![task], |x| x.get(0)).unwrap()
}

fn seed_link(r: &Rig, item: &str, task: &str) {
    assert_eq!(db(r).execute("UPDATE tasks SET work_item_id = ?1 WHERE id = ?2", params![item, task]).unwrap(), 1);
}

fn seed_rev(r: &Rig, item: &str, rev: i64) {
    assert_eq!(db(r).execute("UPDATE work_items SET rev = ?1 WHERE id = ?2", params![rev, item]).unwrap(), 1);
}

/// How many rows `tasks` and `executions` have.
fn counts(r: &Rig) -> (i64, i64) {
    let c = db(r);
    let n = |table: &str| c.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |x| x.get::<_, i64>(0)).unwrap();
    (n("tasks"), n("executions"))
}

// ---- Việc, Lượt giao and the moves ----

fn make(r: &Rig, status: Option<ItemStatus>, repo: bool) -> WorkItem {
    let new = ItemCreate {
        title: "Fix the login".into(),
        item_type: ItemType::Task,
        description: String::new(),
        criteria: String::new(),
        status,
        parent: None,
        priority: None,
        labels: vec![],
        assignee: None,
        source: None,
        repo: repo.then(|| r.repo.to_string_lossy().into_owned()),
        assignee_target: None,
    };
    r.t.item_create(&new, &r.desk).unwrap()
}

fn get(r: &Rig, id: &str) -> WorkItem {
    r.t.item_get(id, &r.desk).unwrap()
}

fn mv(r: &Rig, it: &WorkItem, to: ItemTarget) -> Result<WorkItem, ErrorBody> {
    r.t.item_move_by(&ItemMove { id: it.id.clone(), to, shown_status: it.status, shown_rev: it.rev }, &r.desk)
}

fn close(r: &Rig, it: &WorkItem) -> Result<WorkItem, ErrorBody> {
    r.t.item_close_by(&it.id, &r.desk, it.status, it.rev, None)
}

/// A Việc with a repo, standing in `status`, reached by the moves of table A.
fn at(r: &Rig, status: ItemStatus) -> WorkItem {
    match status {
        ItemStatus::Backlog => make(r, None, true),
        ItemStatus::Todo => make(r, Some(ItemStatus::Todo), true),
        ItemStatus::Doing => mv(r, &at(r, ItemStatus::Todo), ItemTarget::Doing).unwrap(),
        ItemStatus::Review => mv(r, &at(r, ItemStatus::Doing), ItemTarget::Review).unwrap(),
        ItemStatus::Done => close(r, &at(r, ItemStatus::Doing)).unwrap(),
        ItemStatus::Cancelled => mv(r, &at(r, ItemStatus::Todo), ItemTarget::Cancelled).unwrap(),
    }
}

fn root(r: &Rig, script: &str) -> Task {
    r.t.create(&NewTask { title: "A run".into(), prompt: script.into(), cwd: r.repo.to_string_lossy().into_owned(), repo: None, legacy: None, grant: None }).unwrap()
}

fn link_ids(r: &Rig, item: &str, task: &str) -> Result<WorkItem, ErrorBody> {
    r.t.item_link(&ItemLink { item: item.into(), task: task.into() }, &r.desk)
}

fn start(r: &Rig, task: &str) -> Result<Execution, ErrorBody> {
    r.t.start(&ExecutionStart { task: task.into(), runtime: Some("fake".into()), ..Default::default() })
}

fn state(r: &Rig, task: &str) -> TaskObserved {
    r.t.get(task).unwrap().task.observed
}

/// No lần chạy of the Task is going.
fn settle(r: &Rig, task: &str) {
    wait_for("the run to end", || r.t.get(task).unwrap().executions.iter().all(|e| !matches!(e.observed, ExecutionObserved::Starting | ExecutionObserved::Running)));
}

/// The Task has a lần chạy that reads `running`.
fn running(r: &Rig, task: &str) {
    wait_for("the run to be running", || r.t.get(task).unwrap().executions.iter().any(|e| e.observed == ExecutionObserved::Running));
}

fn plan_for(r: &Rig, task: &str, steps: &[Step]) -> Plan {
    r.t.store.plan_create(task, None, steps).unwrap()
}

fn approve(r: &Rig, plan: &Plan) -> Result<Plan, ErrorBody> {
    r.t.decide_plan(&PlanDecide { id: plan.id.clone(), approve: true, runtime: Some("fake".into()), ..Default::default() }, "desktop")
}

/// A run of a one-step workflow whose step is `script`. Its root is the Lượt giao a Việc links to.
fn flow_run(r: &Rig, id: &str, script: &str) -> WorkflowRun {
    r.t.role_save(&Role { id: "dev".into(), name: "Dev".into(), instruction: "You code.".into(), ..Default::default() }).unwrap();
    let stage = Stage {
        condition: None,
        checks: Default::default(),
        id: "s1".into(),
        name: "Stage s1".into(),
        arrangement: Arrangement::Sequence,
        mode: StageMode::Auto,
        steps: vec![WorkflowStep { retry: None, id: "a".into(), role: "dev".into(), task: script.into() }],
        fix_loop: None,
        gate: String::new(),
        push: false,
    };
    r.t.workflow_save(&Workflow { id: id.into(), name: format!("Flow {id}"), description: String::new(), stages: vec![stage], builtin: None }).unwrap();
    let a = WfRunStart { workflow: id.into(), task: "Ship the login fix".into(), cwd: r.repo.to_string_lossy().into_owned(), runtime: Some("fake".into()), ..Default::default() };
    r.t.wfrun_start(&a, "desktop").unwrap()
}

fn failed_run(r: &Rig, id: &str) -> WorkflowRun {
    let run = flow_run(r, id, FAILS);
    wait_for("the run to fail", || r.t.wfrun_get(&run.id).unwrap().state == WfState::Failed);
    r.t.wfrun_get(&run.id).unwrap()
}

fn run_step_task(r: &Rig, run: &str) -> String {
    r.t.wfrun_get(run).unwrap().stages[0].steps[0].task.clone().expect("the step has a task")
}

fn is_changed(e: &ErrorBody) {
    assert_eq!(e.code, ErrorCode::Exists, "{e:?}");
    assert!(!e.message.contains("dừng Lượt giao trước"), "a stale request is not the going-run refusal: {e:?}");
}

fn is_going(e: &ErrorBody) {
    assert_eq!(e.code, ErrorCode::Exists, "{e:?}");
    assert!(e.message.contains("dừng Lượt giao trước"), "{e:?}");
}

/// Every `by` that is not the proven Desktop or a paired phone, as V0-4 AC19 lists them, plus spellings that are close to `desktop`.
const NOT_DESKTOP: [&str; 19] = [
    "rule:r-1",
    "extension:ext-1",
    "discord",
    "api:tok-1",
    "plan:pl-1",
    "host",
    "engine",
    "orchestrator",
    "monitor:m-1",
    "reconcile",
    "phone:Pixel 7",
    "",
    "Desktop",
    "desktop ",
    "DESKTOP",
    "phone:",
    "phone",
    "hook",
    "api",
];

// ---- G4: the one close function ----

#[test]
fn item_close_by_refuses_every_caller_but_the_desktop_and_a_paired_phone() {
    let r = rig("close-by");
    let it = at(&r, ItemStatus::Doing);
    let before = stored(&r, &it.id);
    let fp = r.desk.id().to_string();
    let phone = r.t.store.phone_device_add("Pixel 7", "hash-a").unwrap();
    // the eight classes of V0-4 AC19 and their neighbours, each with the Desktop's own fingerprint, its own name, nothing and a paired device id as `id`
    for by in NOT_DESKTOP {
        for id in [fp.as_str(), by, "", phone.id.as_str()] {
            let e = r.t.item_close_by(&it.id, &ItemDecider::raw(by, id), it.status, it.rev, None).unwrap_err();
            assert_eq!(e.code, ErrorCode::Forbidden, "by {by:?} id {id:?}: {e:?}");
            assert_eq!(stored(&r, &it.id), before, "by {by:?} id {id:?} changed the row");
        }
    }
    // a name where the id belongs, an id that does not match `by`, a device that is not paired, the Desktop with an id that no accepted key has
    let phone_by = format!("phone:{}", phone.id);
    let ghost = "dev-000000000000";
    let cases: Vec<(String, String)> = vec![
        ("phone:Pixel 7".into(), phone.id.clone()),
        ("phone:Pixel 7".into(), "Pixel 7".into()),
        (phone_by.clone(), fp.clone()),
        (phone_by.clone(), "dev-other".into()),
        (format!("phone:{ghost}"), ghost.into()),
        ("desktop".into(), phone.id.clone()),
        ("desktop".into(), "ab".repeat(32)),
        ("desktop".into(), String::new()),
        (phone.id.clone(), phone.id.clone()),
    ];
    for (by, id) in &cases {
        let e = r.t.item_close_by(&it.id, &ItemDecider::raw(by, id), it.status, it.rev, None).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "by {by:?} id {id:?}: {e:?}");
        assert_eq!(stored(&r, &it.id), before, "by {by:?} id {id:?} changed the row");
    }
    // a paired phone closes, and the row says who
    let done = r.t.item_close_by(&it.id, &ItemDecider::raw(&phone_by, &phone.id), it.status, it.rev, None).unwrap();
    assert_eq!((done.status, done.rev, done.decided_by.as_str(), done.decider_id.as_str()), (ItemStatus::Done, it.rev + 1, phone_by.as_str(), phone.id.as_str()));
    let row = stored(&r, &it.id);
    assert_eq!((row.0.as_str(), row.2.as_str(), row.3.as_str()), ("done", phone_by.as_str(), phone.id.as_str()));
    // the proven Desktop closes, and the row says which key
    let second = at(&r, ItemStatus::Doing);
    let done = close(&r, &second).unwrap();
    assert_eq!((done.status, done.decided_by.as_str(), done.decider_id.as_str()), (ItemStatus::Done, "desktop", fp.as_str()));
    // a device that is not paired any more is refused
    let third = at(&r, ItemStatus::Doing);
    assert!(r.t.store.phone_device_delete(&phone.id).unwrap());
    let before = stored(&r, &third.id);
    let e = r.t.item_close_by(&third.id, &ItemDecider::raw(&phone_by, &phone.id), third.status, third.rev, None).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden, "{e:?}");
    assert_eq!(stored(&r, &third.id), before);
}

#[test]
fn only_the_desktop_moves_a_viec() {
    let r = rig("only-desktop");
    let it = at(&r, ItemStatus::Todo);
    let before = stored(&r, &it.id);
    let phone = r.t.store.phone_device_add("Pixel 7", "hash-b").unwrap();
    let phone_by = format!("phone:{}", phone.id);
    let mut callers: Vec<(String, String)> = NOT_DESKTOP.iter().map(|b| (b.to_string(), r.desk.id().to_string())).collect();
    // a paired phone may close (G4) and nothing else
    callers.push((phone_by, phone.id.clone()));
    callers.push(("desktop".into(), "ab".repeat(32)));
    for (by, id) in &callers {
        let d = ItemDecider::raw(by, id);
        let e = r.t.item_move_by(&ItemMove { id: it.id.clone(), to: ItemTarget::Doing, shown_status: it.status, shown_rev: it.rev }, &d).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "by {by:?}: {e:?}");
        let e = r.t.item_move_by(&ItemMove { id: it.id.clone(), to: ItemTarget::Cancelled, shown_status: it.status, shown_rev: it.rev }, &d).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "by {by:?}: {e:?}");
        let e = r.t.item_block(&ItemBlock { id: it.id.clone(), blocked: true, reason: Some("waiting".into()) }, &d).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "by {by:?}: {e:?}");
        assert_eq!(stored(&r, &it.id), before, "by {by:?} changed the row");
        assert!(!get(&r, &it.id).blocked, "by {by:?} set the flag");
    }
    // the Desktop does
    assert_eq!(mv(&r, &it, ItemTarget::Doing).unwrap().status, ItemStatus::Doing);
}

#[test]
fn the_move_path_cannot_name_done_and_the_close_path_takes_no_decider_from_the_client() {
    for to in ["done", "backlog", "Done", ""] {
        let parsed = serde_json::from_value::<ItemMove>(json!({ "id": "wi-1", "to": to, "shownStatus": "doing", "shownRev": 1 }));
        assert!(parsed.is_err(), "to {to:?} parsed");
    }
    assert!(serde_json::from_value::<ItemMove>(json!({ "id": "wi-1", "to": "todo", "shownStatus": "done", "shownRev": 1 })).is_ok());
    assert!(serde_json::from_value::<ItemMove>(json!({ "id": "wi-1", "to": "cancelled", "shownStatus": "todo", "shownRev": 1 })).is_ok());
    // a field the host does not know is refused, never dropped: a client cannot name who decides
    assert!(serde_json::from_value::<ItemClose>(json!({ "id": "wi-1", "shownStatus": "doing", "shownRev": 1 })).is_ok());
    assert!(serde_json::from_value::<ItemClose>(json!({ "id": "wi-1", "shownStatus": "doing", "shownRev": 1, "by": "phone:x" })).is_err());
    assert!(serde_json::from_value::<ItemMove>(json!({ "id": "wi-1", "to": "todo", "shownStatus": "done", "shownRev": 1, "by": "desktop" })).is_err());
}

// ---- AC10: table A ----

fn allowed(from: ItemStatus, to: ItemStatus) -> bool {
    use ItemStatus::*;
    matches!(
        (from, to),
        (Backlog, Todo)
            | (Backlog, Cancelled)
            | (Todo, Doing)
            | (Todo, Cancelled)
            | (Doing, Review)
            | (Doing, Todo)
            | (Doing, Done)
            | (Doing, Cancelled)
            | (Review, Doing)
            | (Review, Todo)
            | (Review, Done)
            | (Review, Cancelled)
            | (Done, Todo)
            | (Cancelled, Todo)
    )
}

#[test]
fn the_moves_of_a_viec_are_exactly_the_rows_of_table_a() {
    let r = rig("table-a");
    let mut allowed_seen = 0;
    for from in ALL {
        for to in ALL {
            let it = at(&r, from);
            assert_eq!(it.status, from);
            let before = stored(&r, &it.id);
            let tried = match to {
                ItemStatus::Done => Some(close(&r, &it)),
                ItemStatus::Backlog => None,
                ItemStatus::Todo => Some(mv(&r, &it, ItemTarget::Todo)),
                ItemStatus::Doing => Some(mv(&r, &it, ItemTarget::Doing)),
                ItemStatus::Review => Some(mv(&r, &it, ItemTarget::Review)),
                ItemStatus::Cancelled => Some(mv(&r, &it, ItemTarget::Cancelled)),
            };
            match tried {
                // no command carries Chờ xếp as a target: a move to it is refused by construction
                None => assert!(!allowed(from, to), "{from:?} to {to:?}"),
                Some(Ok(w)) => {
                    assert!(allowed(from, to), "{from:?} to {to:?} was accepted");
                    allowed_seen += 1;
                    assert_eq!((w.status, w.rev), (to, it.rev + 1), "{from:?} to {to:?}");
                    let row = stored(&r, &it.id);
                    assert_eq!((row.0.as_str(), row.1), (match to { ItemStatus::Done => "done", ItemStatus::Todo => "todo", ItemStatus::Doing => "doing", ItemStatus::Review => "review", ItemStatus::Cancelled => "cancelled", ItemStatus::Backlog => "backlog" }, i64::from(it.rev) + 1));
                }
                Some(Err(e)) => {
                    assert!(!allowed(from, to), "{from:?} to {to:?} was refused: {e:?}");
                    assert_eq!(stored(&r, &it.id), before, "{from:?} to {to:?} wrote");
                }
            }
        }
    }
    assert_eq!(allowed_seen, 14);
}

// ---- G5: compare-and-set ----

#[test]
fn a_request_made_before_a_reopen_is_refused_after_it() {
    let r = rig("before-reopen");
    let it = at(&r, ItemStatus::Doing);
    // a phone page showed `doing` at this revision, and the owner then closed, reopened and moved the Việc on to `doing` again
    let done = close(&r, &it).unwrap();
    let reopened = mv(&r, &done, ItemTarget::Todo).unwrap();
    let again = mv(&r, &reopened, ItemTarget::Doing).unwrap();
    assert_eq!((again.status, again.rev), (ItemStatus::Doing, it.rev + 3));
    let before = stored(&r, &it.id);
    // the status matches the stored one; the revision does not
    is_changed(&close(&r, &it).unwrap_err());
    is_changed(&mv(&r, &it, ItemTarget::Review).unwrap_err());
    is_changed(&mv(&r, &it, ItemTarget::Cancelled).unwrap_err());
    assert_eq!(stored(&r, &it.id), before);
    // a request made while it was `done` cannot reopen what was reopened and closed since
    let closed_again = close(&r, &again).unwrap();
    is_changed(&mv(&r, &done, ItemTarget::Todo).unwrap_err());
    assert_eq!(get(&r, &it.id), closed_again);
}

#[test]
fn the_same_request_sent_twice_writes_once() {
    let r = rig("twice");
    let it = at(&r, ItemStatus::Doing);
    let first = close(&r, &it).unwrap();
    let after_first = stored(&r, &it.id);
    is_changed(&close(&r, &it).unwrap_err());
    assert_eq!(stored(&r, &it.id), after_first, "the replay wrote");
    assert_eq!(get(&r, &it.id), first);
    assert_eq!(after_first.1, i64::from(it.rev) + 1);
    // a move too
    let todo = at(&r, ItemStatus::Todo);
    let moved = mv(&r, &todo, ItemTarget::Doing).unwrap();
    let after = stored(&r, &todo.id);
    is_changed(&mv(&r, &todo, ItemTarget::Doing).unwrap_err());
    assert_eq!((stored(&r, &todo.id), get(&r, &todo.id)), (after, moved));
}

#[test]
fn a_request_with_a_stale_status_or_revision_writes_nothing() {
    let r = rig("stale");
    let it = at(&r, ItemStatus::Doing);
    let before = stored(&r, &it.id);
    let asks = [
        (ItemStatus::Doing, it.rev + 1),
        (ItemStatus::Doing, it.rev - 1),
        (ItemStatus::Doing, 0),
        (ItemStatus::Doing, u32::MAX),
        (ItemStatus::Review, it.rev),
        (ItemStatus::Todo, it.rev),
        (ItemStatus::Done, it.rev),
        (ItemStatus::Backlog, it.rev),
        (ItemStatus::Cancelled, it.rev),
    ];
    for (shown, rev) in asks {
        // nothing is written whatever the shown status is; the answer says "changed" where the shown status could have made the move at all
        // (a pair that table A does not have is refused as that pair, which is also nothing written)
        let closed = r.t.item_close_by(&it.id, &r.desk, shown, rev, None).unwrap_err();
        let a = ItemMove { id: it.id.clone(), to: ItemTarget::Review, shown_status: shown, shown_rev: rev };
        let review = r.t.item_move_by(&a, &r.desk).unwrap_err();
        let a = ItemMove { id: it.id.clone(), to: ItemTarget::Cancelled, shown_status: shown, shown_rev: rev };
        let cancelled = r.t.item_move_by(&a, &r.desk).unwrap_err();
        for (e, to) in [(closed, ItemStatus::Done), (review, ItemStatus::Review), (cancelled, ItemStatus::Cancelled)] {
            if allowed(shown, to) {
                is_changed(&e);
            }
        }
        assert_eq!(stored(&r, &it.id), before, "{shown:?} rev {rev} wrote");
    }
    // an id that is not there
    let e = r.t.item_close_by("wi-000000000000", &r.desk, ItemStatus::Doing, 1, None).unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound, "{e:?}");
}

#[test]
fn a_revision_at_the_top_of_u32_does_not_overflow_and_a_write_there_is_refused() {
    let r = rig("rev-top");
    let it = at(&r, ItemStatus::Doing);
    // the last revision that can be written, then the top
    seed_rev(&r, &it.id, i64::from(u32::MAX) - 1);
    let near = get(&r, &it.id);
    assert_eq!(near.rev, u32::MAX - 1);
    let done = close(&r, &near).unwrap();
    assert_eq!((done.status, done.rev), (ItemStatus::Done, u32::MAX));
    let before = stored(&r, &it.id);
    // at the top a write is refused as changed, and nothing wraps to 0
    is_changed(&mv(&r, &done, ItemTarget::Todo).unwrap_err());
    assert_eq!(stored(&r, &it.id), before);
    let other = at(&r, ItemStatus::Doing);
    seed_rev(&r, &other.id, i64::from(u32::MAX));
    let top = get(&r, &other.id);
    assert_eq!(top.rev, u32::MAX);
    let before = stored(&r, &other.id);
    is_changed(&close(&r, &top).unwrap_err());
    is_changed(&mv(&r, &top, ItemTarget::Review).unwrap_err());
    is_changed(&mv(&r, &top, ItemTarget::Cancelled).unwrap_err());
    assert_eq!(stored(&r, &other.id), before);
}

#[test]
fn two_racing_closes_have_one_winner() {
    let r = rig("race-close");
    for _ in 0..20 {
        let it = at(&r, ItemStatus::Doing);
        let gate = Barrier::new(2);
        let (a, b) = std::thread::scope(|s| {
            let a = s.spawn(|| {
                gate.wait();
                close(&r, &it)
            });
            let b = s.spawn(|| {
                gate.wait();
                close(&r, &it)
            });
            (a.join().unwrap(), b.join().unwrap())
        });
        assert_eq!(a.is_ok() as u8 + b.is_ok() as u8, 1, "{a:?} {b:?}");
        is_changed(&a.err().or(b.err()).unwrap());
        let row = stored(&r, &it.id);
        assert_eq!((row.0.as_str(), row.1), ("done", i64::from(it.rev) + 1));
    }
}

/// Two moves take no start lock, so only the compare-and-set can separate them.
#[test]
fn two_racing_moves_have_one_winner_and_raise_the_revision_once() {
    let r = rig("race-move");
    for _ in 0..25 {
        let it = at(&r, ItemStatus::Doing);
        let gate = Barrier::new(2);
        let (a, b) = std::thread::scope(|s| {
            let a = s.spawn(|| {
                gate.wait();
                mv(&r, &it, ItemTarget::Review)
            });
            let b = s.spawn(|| {
                gate.wait();
                mv(&r, &it, ItemTarget::Todo)
            });
            (a.join().unwrap(), b.join().unwrap())
        });
        assert_eq!(a.is_ok() as u8 + b.is_ok() as u8, 1, "{a:?} {b:?}");
        let (won, lost) = if a.is_ok() { (a, b) } else { (b, a) };
        is_changed(&lost.unwrap_err());
        let won = won.unwrap();
        let row = stored(&r, &it.id);
        assert_eq!((row.0.as_str(), row.1), (if won.status == ItemStatus::Review { "review" } else { "todo" }, i64::from(it.rev) + 1));
    }
}

// ---- the decider is written with the status ----

#[test]
fn a_status_write_leaves_the_decider_and_the_time_even_when_the_event_log_cannot_be_written() {
    let r = rig_with("log-fails", true);
    let it = at(&r, ItemStatus::Doing);
    let done = close(&r, &it).unwrap();
    assert_eq!((done.status, done.rev, done.decided_by.as_str(), done.decider_id.as_str()), (ItemStatus::Done, it.rev + 1, "desktop", r.desk.id()));
    assert!(!done.decided_at.is_empty());
    let row = stored(&r, &it.id);
    assert_eq!((row.0.as_str(), row.2.as_str(), row.3.as_str()), ("done", "desktop", r.desk.id()));
    assert_eq!(row.4, done.decided_at);
    // the time of the decision and of the change come from one write
    assert_eq!(get(&r, &it.id).updated_at, done.decided_at);
    // a move too
    let todo = at(&r, ItemStatus::Todo);
    let moved = mv(&r, &todo, ItemTarget::Doing).unwrap();
    let row = stored(&r, &todo.id);
    assert_eq!((row.0.as_str(), row.1, row.2.as_str(), row.3.as_str(), row.4.as_str()), ("doing", i64::from(todo.rev) + 1, "desktop", r.desk.id(), moved.decided_at.as_str()));
    assert!(r.log.append(None, "probe", json!({})).is_err(), "the log was writable after all");
}

#[test]
fn a_refused_write_leaves_the_decider_and_the_time_of_the_last_write() {
    let r = rig("decider-kept");
    let it = at(&r, ItemStatus::Doing);
    let before = stored(&r, &it.id);
    is_changed(&r.t.item_close_by(&it.id, &r.desk, ItemStatus::Doing, it.rev + 7, None).unwrap_err());
    let e = r.t.item_close_by(&it.id, &ItemDecider::raw("rule:r-1", r.desk.id()), it.status, it.rev, None).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    assert_eq!(stored(&r, &it.id), before);
}

// ---- A8 and A9 ----

#[test]
fn a_reopen_goes_to_chua_giao_raises_the_revision_and_is_the_desktops() {
    let r = rig("reopen");
    let phone = r.t.store.phone_device_add("Pixel 7", "hash-c").unwrap();
    for from in [ItemStatus::Done, ItemStatus::Cancelled] {
        let it = at(&r, from);
        let before = stored(&r, &it.id);
        let mut callers: Vec<(String, String)> = NOT_DESKTOP.iter().map(|b| (b.to_string(), r.desk.id().to_string())).collect();
        callers.push((format!("phone:{}", phone.id), phone.id.clone()));
        for (by, id) in &callers {
            let a = ItemMove { id: it.id.clone(), to: ItemTarget::Todo, shown_status: it.status, shown_rev: it.rev };
            let e = r.t.item_move_by(&a, &ItemDecider::raw(by, id)).unwrap_err();
            assert_eq!(e.code, ErrorCode::Forbidden, "by {by:?}: {e:?}");
            assert_eq!(stored(&r, &it.id), before);
        }
        let reopened = mv(&r, &it, ItemTarget::Todo).unwrap();
        assert_eq!((reopened.status, reopened.rev, reopened.decided_by.as_str(), reopened.decider_id.as_str()), (ItemStatus::Todo, it.rev + 1, "desktop", r.desk.id()), "from {from:?}");
        // the same request twice writes once
        is_changed(&mv(&r, &it, ItemTarget::Todo).unwrap_err());
        assert_eq!(stored(&r, &it.id).1, i64::from(it.rev) + 1);
    }
}

#[test]
fn the_blocked_flag_changes_neither_status_nor_revision() {
    let r = rig("blocked");
    let it = at(&r, ItemStatus::Review);
    let before = stored(&r, &it.id);
    let flagged = r.t.item_block(&ItemBlock { id: it.id.clone(), blocked: true, reason: Some("waiting for the design".into()) }, &r.desk).unwrap();
    assert!(flagged.blocked && flagged.blocked_reason.is_some());
    assert_eq!((flagged.status, flagged.rev), (it.status, it.rev));
    assert_eq!(stored(&r, &it.id), before);
    // a flag without a reason writes nothing
    let other = at(&r, ItemStatus::Todo);
    let e = r.t.item_block(&ItemBlock { id: other.id.clone(), blocked: true, reason: None }, &r.desk).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs, "{e:?}");
    assert!(!get(&r, &other.id).blocked);
    // a request made before the flag still holds: the revision did not move
    let moved = mv(&r, &it, ItemTarget::Doing).unwrap();
    let cleared = r.t.item_block(&ItemBlock { id: it.id.clone(), blocked: false, reason: None }, &r.desk).unwrap();
    assert!(!cleared.blocked);
    assert_eq!((cleared.status, cleared.rev), (moved.status, moved.rev));
}

// ---- G6: the going lần chạy, under the start lock ----

#[test]
fn a_close_or_cancel_is_refused_while_a_run_of_the_viec_is_going() {
    let r = rig("going");
    // a Lượt giao linked directly
    let it = at(&r, ItemStatus::Doing);
    let task = root(&r, HANG);
    link_ids(&r, &it.id, &task.id).unwrap();
    start(&r, &task.id).unwrap();
    running(&r, &task.id);
    let before = stored(&r, &it.id);
    is_going(&close(&r, &it).unwrap_err());
    is_going(&mv(&r, &it, ItemTarget::Cancelled).unwrap_err());
    assert_eq!(stored(&r, &it.id), before);
    // a move that is not a close or a cancel is not held by the run (G0: a status never stops a run, a run never holds a move)
    let review = mv(&r, &it, ItemTarget::Review).unwrap();
    assert_eq!(review.status, ItemStatus::Review);
    assert_eq!(state(&r, &task.id), TaskObserved::Running);
    r.t.cancel_task(&task.id).unwrap();
    settle(&r, &task.id);
    assert_eq!(close(&r, &review).unwrap().status, ItemStatus::Done);

    // a step of a Plan whose root is linked
    let it = at(&r, ItemStatus::Doing);
    let root_task = root(&r, "Ship it");
    link_ids(&r, &it.id, &root_task.id).unwrap();
    let plan = plan_for(&r, &root_task.id, &[Step::new("a", "Step a", HANG, vec![], false)]);
    approve(&r, &plan).unwrap();
    wait_for("the step to run", || r.t.plan_get(&plan.id).unwrap().steps[0].state == StepState::Running);
    let step_task = r.t.plan_get(&plan.id).unwrap().steps[0].task.clone().expect("the step has a task");
    let before = stored(&r, &it.id);
    is_going(&close(&r, &it).unwrap_err());
    is_going(&mv(&r, &it, ItemTarget::Cancelled).unwrap_err());
    assert_eq!(stored(&r, &it.id), before);
    r.t.cancel_plan(&plan.id).unwrap();
    settle(&r, &step_task);
    assert_eq!(close(&r, &it).unwrap().status, ItemStatus::Done);

    // a step of a run whose root is linked
    let it = at(&r, ItemStatus::Doing);
    let run = flow_run(&r, "wf-going", HANG);
    link_ids(&r, &it.id, &run.task_id).unwrap();
    wait_for("the step to run", || r.t.wfrun_get(&run.id).unwrap().stages[0].steps[0].state == StepState::Running);
    let step_task = run_step_task(&r, &run.id);
    let before = stored(&r, &it.id);
    is_going(&close(&r, &it).unwrap_err());
    is_going(&mv(&r, &it, ItemTarget::Cancelled).unwrap_err());
    assert_eq!(stored(&r, &it.id), before);
    r.t.wfrun_cancel(&run.id).unwrap();
    settle(&r, &step_task);
    assert_eq!(close(&r, &it).unwrap().status, ItemStatus::Done);
}

/// Holds the start lock, runs `act` on another thread, and reports whether `act` waited for the lock. While it is held a lần chạy is
/// opened for `task`, as a start that got in first would have left it. Nothing is asserted while the lock is held: a failed assert there
/// would poison it and hang the other thread.
fn under_the_start_lock(r: &Rig, task: &Task, act: &(dyn Fn() -> Result<WorkItem, ErrorBody> + Sync)) -> (bool, bool, Result<WorkItem, ErrorBody>) {
    let guard = r.t.starting.lock().unwrap_or_else(|e| e.into_inner());
    let (tx, rx) = mpsc::channel();
    std::thread::scope(|s| {
        s.spawn(move || {
            let _ = tx.send(act());
        });
        let early = rx.recv_timeout(Duration::from_millis(300)).ok();
        let waited = early.is_none();
        let opened = waited && r.t.store.execution_create_with(&task.id, "", "fake", RunMode::Headless, None).is_ok();
        drop(guard);
        let result = match early {
            Some(v) => v,
            None => rx.recv_timeout(Duration::from_secs(60)).expect("the action did not finish once the lock was let go"),
        };
        (waited, opened, result)
    })
}

#[test]
fn a_close_and_a_cancel_wait_for_the_start_lock_and_then_see_the_run_that_got_in_first() {
    for cancel in [false, true] {
        let r = rig(&format!("lock-{cancel}"));
        let it = at(&r, ItemStatus::Doing);
        let task = root(&r, "[]");
        link_ids(&r, &it.id, &task.id).unwrap();
        let before = stored(&r, &it.id);
        let act = || if cancel { mv(&r, &it, ItemTarget::Cancelled) } else { close(&r, &it) };
        let (waited, opened, result) = under_the_start_lock(&r, &task, &act);
        assert!(waited, "the {} did not wait for the start lock", if cancel { "cancel" } else { "close" });
        assert!(opened, "the open run was not made");
        is_going(&result.unwrap_err());
        assert_eq!(stored(&r, &it.id), before);
        // the run is lost at the next host start; the Việc then closes
        assert_eq!(r.t.reconcile(), 1);
        let done = act().unwrap();
        assert_eq!(done.status, if cancel { ItemStatus::Cancelled } else { ItemStatus::Done });
    }
}

#[test]
fn a_close_racing_a_start_leaves_either_a_closed_viec_with_no_run_or_a_started_run_and_a_refused_close() {
    let r = rig("race-start");
    for _ in 0..25 {
        let it = at(&r, ItemStatus::Doing);
        let task = root(&r, HANG);
        link_ids(&r, &it.id, &task.id).unwrap();
        let gate = Barrier::new(2);
        let (closed, started) = std::thread::scope(|s| {
            let a = s.spawn(|| {
                gate.wait();
                close(&r, &it)
            });
            let b = s.spawn(|| {
                gate.wait();
                start(&r, &task.id)
            });
            (a.join().unwrap(), b.join().unwrap())
        });
        let row = stored(&r, &it.id);
        let runs = r.t.get(&task.id).unwrap().executions.len();
        match (closed, started) {
            (Ok(done), Err(e)) => {
                assert_eq!((done.status, row.0.as_str(), runs), (ItemStatus::Done, "done", 0), "a closed Việc with a run");
                assert_eq!(e.code, ErrorCode::InvalidArgs, "{e:?}");
            }
            (Err(e), Ok(_)) => {
                is_going(&e);
                assert_eq!((row.0.as_str(), row.1, runs), ("doing", i64::from(it.rev), 1), "a refused close that wrote, or a started run with none");
                r.t.cancel_task(&task.id).unwrap();
                settle(&r, &task.id);
            }
            (c, s) => panic!("close {c:?} and start {s:?}: exactly one must win"),
        }
    }
}

// ---- G6: the start refusals ----

fn a_plan_step_is_refused(r: &Rig, root_task: &str) {
    let plan = plan_for(r, root_task, &[Step::new("a", "Step a", QUICK, vec![], false)]);
    let e = approve(r, &plan).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs, "{e:?}");
    assert_eq!(r.t.plan_get(&plan.id).unwrap().state, PlanState::Proposed, "the Plan moved");
}

fn every_start_is_refused(r: &Rig, it: &WorkItem, task: &Task, run: &WorkflowRun, said: &str) {
    let before = (counts(r), format!("{:?}", r.t.get(&task.id).unwrap()), format!("{:?}", r.t.get(&run.task_id).unwrap()), stored(r, &it.id));
    // execution.start, as an old or a new Desktop sends it: a runtime, and a terminal
    let e = start(r, &task.id).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs, "{e:?}");
    assert!(said.is_empty() || e.message.contains(said), "{e:?}");
    let terminal = ExecutionStart { task: task.id.clone(), session: Some("s-q1".into()), cols: Some(80), rows: Some(24), argv: vec!["sh".into()], ..Default::default() };
    assert_eq!(r.t.start(&terminal).unwrap_err().code, ErrorCode::InvalidArgs);
    // plan.propose
    let e = r.t.propose_plan(&PlanPropose { task: task.id.clone(), runtime: Some("fake".into()), ..Default::default() }).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs, "{e:?}");
    // a Plan approved
    a_plan_step_is_refused(r, &task.id);
    // wfrun.resume of a run whose root is linked
    let e = r.t.wfrun_resume(&run.id, "desktop").unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs, "{e:?}");
    assert!(said.is_empty() || e.message.contains(said), "{e:?}");
    let after = (counts(r), format!("{:?}", r.t.get(&task.id).unwrap()), format!("{:?}", r.t.get(&run.task_id).unwrap()), stored(r, &it.id));
    assert_eq!(before, after, "a refused start changed a row");
    assert_eq!(r.t.wfrun_get(&run.id).unwrap().state, WfState::Failed, "the run moved");
}

#[test]
fn every_start_path_is_refused_while_the_viec_waits_in_cho_xep() {
    let r = rig("cho-xep");
    let run = failed_run(&r, "wf-cho-xep");
    let it = make(&r, None, true);
    assert_eq!(it.status, ItemStatus::Backlog);
    let task = root(&r, QUICK);
    // a link is refused in Chờ xep, and a Việc never goes back to it: the link is seeded to reach the start check alone
    seed_link(&r, &it.id, &task.id);
    seed_link(&r, &it.id, &run.task_id);
    every_start_is_refused(&r, &it, &task, &run, "Chờ xếp");
    // out of Chờ xếp (A2), the same starts work
    let todo = mv(&r, &it, ItemTarget::Todo).unwrap();
    start(&r, &task.id).unwrap();
    wait_for("the run to succeed", || state(&r, &task.id) == TaskObserved::Succeeded);
    let plan = plan_for(&r, &task.id, &[Step::new("a", "Step a", QUICK, vec![], false)]);
    approve(&r, &plan).unwrap();
    wait_for("the Plan to end", || r.t.plan_get(&plan.id).unwrap().state == PlanState::Done);
    r.t.wfrun_resume(&run.id, "desktop").unwrap();
    wait_for("the run to end", || r.t.wfrun_get(&run.id).unwrap().state != WfState::Running);
    assert_eq!(stored(&r, &todo.id).0, "todo");
}

#[test]
fn a_start_is_refused_for_a_luot_giao_of_a_closed_viec_and_works_after_a_reopen() {
    for end in [ItemStatus::Done, ItemStatus::Cancelled] {
        let r = rig(&format!("closed-{end:?}"));
        let run = failed_run(&r, "wf-closed");
        let it = make(&r, Some(ItemStatus::Todo), true);
        let task = root(&r, QUICK);
        link_ids(&r, &it.id, &task.id).unwrap();
        link_ids(&r, &it.id, &run.task_id).unwrap();
        let doing = mv(&r, &it, ItemTarget::Doing).unwrap();
        let ended = if end == ItemStatus::Done { close(&r, &doing).unwrap() } else { mv(&r, &doing, ItemTarget::Cancelled).unwrap() };
        assert_eq!(ended.status, end);
        every_start_is_refused(&r, &ended, &task, &run, "");
        // a reopen (A8): the same starts work
        let reopened = mv(&r, &ended, ItemTarget::Todo).unwrap();
        assert_eq!(reopened.status, ItemStatus::Todo);
        start(&r, &task.id).unwrap();
        wait_for("the run to succeed", || state(&r, &task.id) == TaskObserved::Succeeded);
        r.t.wfrun_resume(&run.id, "desktop").unwrap();
        wait_for("the run to end", || r.t.wfrun_get(&run.id).unwrap().state != WfState::Running);
    }
}

#[test]
fn a_start_is_refused_for_a_luot_giao_of_a_viec_with_no_repo_and_a_going_run_goes_on() {
    let r = rig("no-repo");
    let run = failed_run(&r, "wf-no-repo");
    let it = at(&r, ItemStatus::Todo);
    let task = root(&r, QUICK);
    let going = root(&r, HANG);
    link_ids(&r, &it.id, &task.id).unwrap();
    link_ids(&r, &it.id, &going.id).unwrap();
    link_ids(&r, &it.id, &run.task_id).unwrap();
    start(&r, &going.id).unwrap();
    running(&r, &going.id);
    // the repo is cleared after the link
    r.t.item_edit(&ItemEdit { id: it.id.clone(), clear: vec!["repo".into()], ..Default::default() }, &r.desk).unwrap();
    assert!(get(&r, &it.id).repo.is_none());
    every_start_is_refused(&r, &get(&r, &it.id), &task, &run, "");
    // a lần chạy that is going is never stopped by it (G0)
    assert_eq!(state(&r, &going.id), TaskObserved::Running);
    r.t.cancel_task(&going.id).unwrap();
    settle(&r, &going.id);
    // after the repo is set again, the start works
    let path = r.repo.to_string_lossy().into_owned();
    r.t.item_edit(&ItemEdit { id: it.id.clone(), repo: Some(path), ..Default::default() }, &r.desk).unwrap();
    start(&r, &task.id).unwrap();
    wait_for("the run to succeed", || state(&r, &task.id) == TaskObserved::Succeeded);
}

#[test]
fn a_step_that_starts_after_the_close_is_refused_and_makes_no_run() {
    let r = rig("step-after-close");
    let it = at(&r, ItemStatus::Doing);
    let root_task = root(&r, "Ship it");
    link_ids(&r, &it.id, &root_task.id).unwrap();
    // step b waits at its own gate once step a has ended: no lần chạy is going then
    let steps = [Step::new("a", "Step a", QUICK, vec![], false), Step::new("b", "Step b", QUICK, vec!["a".into()], true)];
    let plan = plan_for(&r, &root_task.id, &steps);
    approve(&r, &plan).unwrap();
    let b_task = || r.t.plan_get(&plan.id).unwrap().steps.into_iter().find(|s| s.key == "b").and_then(|s| s.task);
    wait_for("step b to wait at its gate", || b_task().is_some_and(|t| !r.t.gate_list(&GateList { task: Some(t), ..Default::default() }).unwrap().is_empty()));
    let b = b_task().unwrap();
    let gate = r.t.gate_list(&GateList { task: Some(b.clone()), ..Default::default() }).unwrap().remove(0);
    let closed = close(&r, &it).unwrap();
    let before = (stored(&r, &it.id), counts(&r));
    // approving the gate asks the step to start: the host refuses, whatever the gate call answers
    let _ = r.t.gate_decide(&GateDecide { id: gate.id, approve: true, ..Default::default() }, "desktop");
    wait_for("the Plan to stop", || !matches!(r.t.plan_get(&plan.id).unwrap().state, PlanState::Approved | PlanState::Running));
    assert_ne!(r.t.plan_get(&plan.id).unwrap().state, PlanState::Done);
    assert!(r.t.get(&b).unwrap().executions.is_empty(), "step b ran for a closed Việc");
    assert_eq!((stored(&r, &it.id), counts(&r)), before);
    assert_eq!(get(&r, &it.id), closed);
}

#[test]
fn a_link_is_refused_in_cho_xep_xong_and_da_huy_and_writes_nothing() {
    let r = rig("link-refused");
    for status in [ItemStatus::Backlog, ItemStatus::Done, ItemStatus::Cancelled] {
        let it = at(&r, status);
        let before = stored(&r, &it.id);
        let task = root(&r, QUICK);
        let e = link_ids(&r, &it.id, &task.id).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "{status:?}: {e:?}");
        assert_eq!(linked(&r, &task.id), None, "{status:?}");
        assert_eq!(stored(&r, &it.id), before);
        let e = r.t.item_unlink(&ItemUnlink { task: task.id.clone() }, &r.desk).unwrap_err();
        assert_eq!(e.code, ErrorCode::NotFound, "{status:?}: nothing was linked: {e:?}");
    }
    // in the other three statuses it works
    for status in [ItemStatus::Todo, ItemStatus::Doing, ItemStatus::Review] {
        let it = at(&r, status);
        let task = root(&r, QUICK);
        link_ids(&r, &it.id, &task.id).unwrap();
        assert_eq!(linked(&r, &task.id).as_deref(), Some(it.id.as_str()), "{status:?}");
    }
}

// ---- G0 ----

#[test]
fn a_failed_or_lost_run_leaves_the_viec_as_it_was_and_a_move_touches_no_run() {
    let r = rig("g0");
    let it = at(&r, ItemStatus::Doing);
    let task = root(&r, FAILS);
    let other = root(&r, QUICK);
    link_ids(&r, &it.id, &task.id).unwrap();
    link_ids(&r, &it.id, &other.id).unwrap();
    let before = (get(&r, &it.id), stored(&r, &it.id));
    // a lần chạy that fails, and the Lượt giao that follows it
    start(&r, &task.id).unwrap();
    wait_for("the run to fail", || state(&r, &task.id) == TaskObserved::Failed);
    assert_eq!((get(&r, &it.id), stored(&r, &it.id)), before);
    // a lần chạy left open by a host that died, lost at the next start
    r.t.store.execution_create_with(&other.id, "", "fake", RunMode::Headless, None).unwrap();
    assert_eq!(r.t.reconcile(), 1);
    assert_eq!(state(&r, &other.id), TaskObserved::Failed);
    assert_eq!(r.t.get(&other.id).unwrap().executions[0].observed, ExecutionObserved::Lost);
    assert_eq!((get(&r, &it.id), stored(&r, &it.id)), before);
    // a move of the Việc writes no row of `tasks` or `executions` and changes no lần chạy
    let rows = (counts(&r), format!("{:?}", r.t.get(&task.id).unwrap()), format!("{:?}", r.t.get(&other.id).unwrap()));
    let review = mv(&r, &before.0, ItemTarget::Review).unwrap();
    let doing = mv(&r, &review, ItemTarget::Doing).unwrap();
    let todo = mv(&r, &doing, ItemTarget::Todo).unwrap();
    let doing = mv(&r, &todo, ItemTarget::Doing).unwrap();
    let done = close(&r, &doing).unwrap();
    let reopened = mv(&r, &done, ItemTarget::Todo).unwrap();
    let cancelled = mv(&r, &reopened, ItemTarget::Cancelled).unwrap();
    assert_eq!(cancelled.status, ItemStatus::Cancelled);
    assert_eq!((counts(&r), format!("{:?}", r.t.get(&task.id).unwrap()), format!("{:?}", r.t.get(&other.id).unwrap())), rows);
}

// ============ V1-5: `wfrun.start` that names a Việc (IKE-311, docs/v1-5-board-actions-spec.md 3.4, 12.2) ============

/// A workflow of one stage with one step; `script` is the step's script and `mode` the stage's.
fn define_flow(r: &Rig, id: &str, script: &str, mode: StageMode) {
    r.t.role_save(&Role { id: "dev".into(), name: "Dev".into(), instruction: "You code.".into(), ..Default::default() }).unwrap();
    let stage = Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "Stage s1".into(), arrangement: Arrangement::Sequence, mode, steps: vec![WorkflowStep { retry: None, id: "a".into(), role: "dev".into(), task: script.into() }], fix_loop: None, gate: String::new(), push: false };
    r.t.workflow_save(&Workflow { id: id.into(), name: format!("Flow {id}"), description: String::new(), stages: vec![stage], builtin: None }).unwrap();
}

/// A step that ends well with the answer a step must give.
fn answering() -> String {
    let answer = json!({ "summary": "done", "findings": [], "trace": {} }).to_string();
    json!([{ "event": "started" }, { "event": "finished", "outcome": "succeeded", "result": answer }]).to_string()
}

fn give_start(r: &Rig, wf: &str, item: Option<&str>) -> WfRunStart {
    WfRunStart { workflow: wf.into(), task: "Ship the login fix".into(), ticket: "VIEC-1".into(), cwd: r.repo.to_string_lossy().into(), runtime: Some("fake".into()), item: item.map(String::from), ..Default::default() }
}

/// What the Desktop's proven connection does: a start that names `item`.
fn give(r: &Rig, wf: &str, item: &str) -> Result<WorkflowRun, ErrorBody> {
    r.t.wfrun_start_item(&give_start(r, wf, Some(item)), &r.desk)
}

/// `give` on a thread of its own, with `secs` to answer: `None` when it did not, so a start that holds the start lock for good fails a test
/// instead of hanging it. A caller that gets `None` must `std::mem::forget` the rig (its `Drop` takes the same lock) before it panics.
fn give_bounded(r: &Rig, a: &WfRunStart, secs: u64) -> Option<Result<WorkflowRun, ErrorBody>> {
    let (t, desk, a) = (r.t.clone(), ItemDecider::raw("desktop", r.desk.id()), a.clone());
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(t.wfrun_start_item(&a, &desk));
    });
    rx.recv_timeout(Duration::from_secs(secs)).ok()
}

/// How many rows each table a refused start must not touch has.
fn made(r: &Rig) -> Vec<i64> {
    let c = db(r);
    ["tasks", "wf_runs", "wf_run_stages", "wf_run_steps", "executions", "item_costs", "audit_log"].iter().map(|t| c.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |x| x.get::<_, i64>(0)).unwrap()).collect()
}

fn logged(r: &Rig) -> Vec<Value> {
    r.log.tail(0, 5000)
}

fn kinds(r: &Rig) -> Vec<String> {
    logged(r).iter().map(|e| e["type"].as_str().unwrap_or("").to_string()).collect()
}

fn audit_kinds(r: &Rig) -> Vec<String> {
    let c = db(r);
    let mut q = c.prepare("SELECT kind FROM audit_log ORDER BY num").unwrap();
    q.query_map([], |x| x.get::<_, String>(0)).unwrap().map(|x| x.unwrap()).collect()
}

fn the_root_is_cancelled_and_unlinked(r: &Rig, before: &[i64]) -> String {
    let after = made(r);
    assert_eq!(after[0], before[0] + 1, "the root was made");
    assert_eq!((after[1], after[2], after[3], after[4], after[5]), (before[1], before[2], before[3], before[4], before[5]), "no run, no stage, no step, no lần chạy, no cost: {after:?}");
    let (id, desired, observed): (String, String, String) = db(r).query_row("SELECT id, desired, observed FROM tasks ORDER BY rowid DESC LIMIT 1", [], |x| Ok((x.get(0)?, x.get(1)?, x.get(2)?))).unwrap();
    assert_eq!((desired.as_str(), observed.as_str()), ("cancelled", "cancelled"), "the root is cancelled");
    assert_eq!(linked(r, &id), None, "and never linked");
    id
}

/// AC25: refused before anything is made, one case per refusal, with the words of the link and of the start check.
#[test]
fn a_start_that_names_a_viec_it_may_not_work_for_is_refused_before_anything_is_made() {
    let r = rig("give-refused");
    define_flow(&r, "wf-give", HANG, StageMode::Auto);
    let norepo = make(&r, Some(ItemStatus::Todo), false);
    // no repo AND closed / parked: one order everywhere (the link's): the words of the missing repo
    let parked_norepo = make(&r, None, false);
    let closed_norepo = {
        let doing = mv(&r, &norepo_todo(&r), ItemTarget::Doing).unwrap();
        close(&r, &doing).unwrap()
    };
    let cases: Vec<(String, ErrorCode, &str)> = vec![
        ("wi-000000000000".into(), ErrorCode::NotFound, "Việc"),
        (at(&r, ItemStatus::Backlog).id, ErrorCode::InvalidArgs, "Chờ xếp"),
        (at(&r, ItemStatus::Done).id, ErrorCode::InvalidArgs, "đã đóng"),
        (at(&r, ItemStatus::Cancelled).id, ErrorCode::InvalidArgs, "đã đóng"),
        (norepo.id.clone(), ErrorCode::InvalidArgs, "chưa có repo"),
        (parked_norepo.id.clone(), ErrorCode::InvalidArgs, "chưa có repo"),
        (closed_norepo.id.clone(), ErrorCode::InvalidArgs, "chưa có repo"),
    ];
    let (before_made, before_log) = (made(&r), kinds(&r));
    for (item, code, words) in &cases {
        let e = give(&r, "wf-give", item).unwrap_err();
        assert_eq!(e.code, *code, "{item}: {e:?}");
        let en = match *words {
            "Chờ xếp" => "Chờ xếp",
            "đã đóng" => "closed",
            "chưa có repo" => "no repo",
            _ => "no such Việc",
        };
        assert!(e.message.contains(words) || e.message.contains(en), "{item}: the words of the link: {e:?}");
        assert_eq!(made(&r), before_made, "{item}: nothing was made");
        assert_eq!(kinds(&r), before_log, "{item}: no event, not `task.created` or `wfrun.started`");
    }
    // the same words as the link refuses with
    let task = root(&r, "[]");
    for (item, _, _) in &cases[1..] {
        let by_link = link_ids(&r, item, &task.id).unwrap_err();
        let by_start = give(&r, "wf-give", item).unwrap_err();
        assert_eq!((by_link.code, by_link.message), (by_start.code, by_start.message), "{item}");
    }
    // and the start check of a Lượt giao already linked to such a Việc (`startable`) says the same
    for item in [&parked_norepo, &closed_norepo] {
        let linked_task = root(&r, "[]");
        seed_link(&r, &item.id, &linked_task.id);
        let by_link = link_ids(&r, &item.id, &task.id).unwrap_err();
        let by_check = start(&r, &linked_task.id).unwrap_err();
        assert_eq!((by_link.code, by_link.message), (by_check.code, by_check.message), "{}", item.id);
    }
}

/// A Việc in Chưa giao with no repo, for the cases that need one.
fn norepo_todo(r: &Rig) -> WorkItem {
    make(r, Some(ItemStatus::Todo), false)
}

/// `link_in` fails, and writes nothing, when the root is not there or is linked away already (the callers check; this is the last guard).
#[test]
fn the_link_writer_fails_and_writes_nothing_when_the_root_is_missing_or_linked_away() {
    let r = rig("link-in");
    let it = at(&r, ItemStatus::Todo);
    let other = at(&r, ItemStatus::Todo);
    let linked_root = root(&r, "[]");
    link_ids(&r, &other.id, &linked_root.id).unwrap();
    let missing = "tk-000000000000".to_string();
    for task in [&missing, &linked_root.id] {
        let rows_before = db(&r).query_row("SELECT COUNT(*) FROM audit_log", [], |x| x.get::<_, i64>(0)).unwrap();
        let mut c = db(&r);
        let tx = c.transaction().unwrap();
        let e = crate::host::store::link_in_for_tests(&tx, &it.id, task, r.desk.by(), r.desk.id(), &crate::host::audit::Signer::test()).unwrap_err();
        assert!(e.contains("not there, or is linked already"), "{e}");
        drop(tx);
        assert_eq!(db(&r).query_row("SELECT COUNT(*) FROM audit_log", [], |x| x.get::<_, i64>(0)).unwrap(), rows_before, "no `item.linked` row");
        assert_eq!(linked(&r, &linked_root.id), Some(other.id.clone()), "the link it had is as it was");
    }
}

/// AC26: the run and the link are one command, in the three statuses a start accepts.
#[test]
fn a_start_that_names_a_viec_makes_the_run_and_links_its_root_in_the_same_call() {
    let r = rig("give-ok");
    define_flow(&r, "wf-give", HANG, StageMode::Auto);
    for status in [ItemStatus::Todo, ItemStatus::Doing, ItemStatus::Review] {
        let it = at(&r, status);
        let before = stored(&r, &it.id);
        let run = give(&r, "wf-give", &it.id).unwrap();
        assert_eq!((run.state, run.decided_by.as_str()), (WfState::Running, "desktop"));
        assert_eq!(linked(&r, &run.task_id), Some(it.id.clone()), "{status:?}: the root is linked");
        assert_eq!(r.t.store.item_of_task(&run.task_id).unwrap(), Some(it.id.clone()));
        assert_eq!(stored(&r, &it.id), before, "{status:?}: status and revision are as they were");
        let e = link_ids(&r, &it.id, &run.task_id).unwrap_err();
        assert_eq!(e.code, ErrorCode::Exists, "`item.link` of that root answers exists: {e:?}");
        let card = r.t.item_board(&ItemList::default(), &r.desk).unwrap().cards.into_iter().find(|c| c.item.id == it.id).unwrap();
        assert_eq!(card.newest.as_ref().and_then(|n| n.run.as_ref()).map(|b| b.id.as_str()), Some(run.id.as_str()), "{status:?}: the card shows the run");
        r.t.wfrun_cancel(&run.id).unwrap();
    }
}

/// AC25/AC26 for who decides: a start that names a Việc is the proven Desktop's, and nobody else's, whatever it says in `by`.
#[test]
fn a_start_that_names_a_viec_is_the_proven_desktops_and_nobody_elses() {
    let r = rig("give-who");
    define_flow(&r, "wf-give", HANG, StageMode::Auto);
    let it = at(&r, ItemStatus::Todo);
    let before = made(&r);
    let phone = r.t.store.phone_device_add("Pixel 7", "hash-g").unwrap();
    let mut callers: Vec<(String, String)> = NOT_DESKTOP.iter().map(|b| (b.to_string(), r.desk.id().to_string())).collect();
    callers.push((format!("phone:{}", phone.id), phone.id.clone()));
    callers.push(("desktop".into(), "ab".repeat(32))); // a key no accepted Desktop has: removed since it proved
    for (by, id) in &callers {
        let e = r.t.wfrun_start_item(&give_start(&r, "wf-give", Some(&it.id)), &ItemDecider::raw(by, id)).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "by {by:?}: {e:?}");
        assert_eq!(made(&r), before, "by {by:?} made something");
    }
    // the path of the start without the key cannot carry the id, from the client's name either
    let e = r.t.wfrun_start(&give_start(&r, "wf-give", Some(&it.id)), "desktop").unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden, "{e:?}");
    assert_eq!(made(&r), before);
    // and the linking path needs the id
    let e = r.t.wfrun_start_item(&give_start(&r, "wf-give", None), &r.desk).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs, "{e:?}");
    // a bad id is `invalid_args`, as for the link
    let e = give(&r, "wf-give", "").unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs, "{e:?}");
    assert_eq!(made(&r), before);
}

/// AC29: one guard test per other way to start a run: each is given a `WfRunStart` with `item` set and refuses `forbidden`, making nothing.
#[test]
fn every_other_way_to_start_a_run_refuses_an_id_and_makes_nothing() {
    let r = rig("give-guard");
    define_flow(&r, "wf-give", HANG, StageMode::Auto);
    let it = at(&r, ItemStatus::Todo);
    let before = made(&r);
    let a = give_start(&r, "wf-give", Some(&it.id));
    let key = || crate::host::audit::Signer::test();
    let guarded = |what: &str, e: ErrorBody| {
        assert_eq!(e.code, ErrorCode::Forbidden, "{what}: {e:?}");
        assert!(e.message.contains("Desktop"), "{what}: {e:?}");
        assert_eq!(made(&r), before, "{what} made something");
    };
    // the monitor (`monitors.rs:417`), an extension's reaction (`reactions.rs:488`), the phone (`phone_ops.rs:767`), the API (`api.rs:510`)
    guarded("monitor", r.t.wfrun_start_with(&a, &Decider::by("rule:r-1"), Some(key())).unwrap_err().into());
    guarded("extension", r.t.wfrun_start_with(&a, &Decider::by("extension:ext-1"), Some(key())).unwrap_err().into());
    guarded("phone", r.t.wfrun_start_by(&a, &Decider { by: "phone:Pixel 7".into(), origin: Some("phone-web:dev-1".into()) }).unwrap_err().into());
    guarded("api", r.t.wfrun_start_by(&a, &Decider { by: "desktop".into(), origin: Some("api:bot".into()) }).unwrap_err().into());
    guarded("the Desktop's own path", r.t.wfrun_start(&a, "desktop").unwrap_err());
    // `wfrun.resume` and the start an extension's reaction reuses never copy the id
    assert_eq!(a.item.as_deref(), Some(it.id.as_str()));
    let run = give(&r, "wf-give", &it.id).unwrap();
    let ctx = r.t.wf_runs.lock().unwrap().get(&run.id).map(|c| c.template()).expect("the run is in memory");
    assert_eq!(ctx.item, None, "the template of a reaction's start has no id");
    r.t.wfrun_cancel(&run.id).unwrap();
    wait_for("the run to end", || r.t.wfrun_get(&run.id).unwrap().state == WfState::Cancelled);
    wait_for("the step to stop", || r.t.wfrun_get(&run.id).unwrap().stages[0].steps[0].task.as_ref().is_none_or(|t| r.t.get(t).unwrap().executions.iter().all(|e| !matches!(e.observed, ExecutionObserved::Starting | ExecutionObserved::Running))));
    let resumed = r.t.wfrun_resume(&run.id, "desktop").unwrap();
    assert_eq!(linked(&r, &resumed.task_id), Some(it.id.clone()), "the root stays linked");
    let n: i64 = db(&r).query_row("SELECT COUNT(*) FROM tasks WHERE work_item_id = ?1", params![it.id], |x| x.get(0)).unwrap();
    assert_eq!(n, 1, "a resume links nothing more: only the run's root carries the Việc");
    r.t.wfrun_cancel(&resumed.id).unwrap();
}

/// AC27, one case per order.
#[test]
fn a_close_before_the_start_refuses_it_and_a_start_before_the_close_holds_the_close() {
    let r = rig("give-order");
    define_flow(&r, "wf-give", HANG, StageMode::Auto);
    // close first: the close is accepted, the start is refused, nothing is made
    let it = at(&r, ItemStatus::Doing);
    assert_eq!(close(&r, &it).unwrap().status, ItemStatus::Done);
    let before = made(&r);
    let e = give(&r, "wf-give", &it.id).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs, "{e:?}");
    assert_eq!(made(&r), before);
    // start first: while the step's lần chạy is going the close is refused
    let it = at(&r, ItemStatus::Doing);
    let run = give(&r, "wf-give", &it.id).unwrap();
    wait_for("the step to run", || r.t.wfrun_get(&run.id).unwrap().stages[0].steps[0].state == StepState::Running);
    let before = stored(&r, &it.id);
    is_going(&close(&r, &it).unwrap_err());
    assert_eq!(stored(&r, &it.id), before);
    let step = run_step_task(&r, &run.id);
    r.t.wfrun_cancel(&run.id).unwrap();
    settle(&r, &step);
    // a manual first stage runs nothing: the close is accepted, the run stays going and no lần chạy ever starts (the limit the PM accepted)
    define_flow(&r, "wf-manual", HANG, StageMode::Manual);
    let it = at(&r, ItemStatus::Doing);
    let run = give(&r, "wf-manual", &it.id).unwrap();
    let executions = made(&r)[4];
    assert_eq!(close(&r, &it).unwrap().status, ItemStatus::Done);
    assert_eq!(r.t.wfrun_get(&run.id).unwrap().state, WfState::Running);
    assert_eq!(made(&r)[4], executions, "no lần chạy of the run");
    r.t.wfrun_cancel(&run.id).unwrap();
}

/// AC27: the race. Whoever wins, never a closed Việc with a lần chạy of its run going.
#[test]
fn a_close_racing_a_start_that_names_the_viec_never_leaves_a_closed_viec_with_a_going_run() {
    let r = rig("give-race");
    define_flow(&r, "wf-give", HANG, StageMode::Auto);
    for _ in 0..20 {
        let it = at(&r, ItemStatus::Doing);
        let gate = Barrier::new(2);
        let (closed, started) = std::thread::scope(|s| {
            let a = s.spawn(|| {
                gate.wait();
                close(&r, &it)
            });
            let b = s.spawn(|| {
                gate.wait();
                give(&r, "wf-give", &it.id)
            });
            (a.join().unwrap(), b.join().unwrap())
        });
        match (closed, started) {
            // the close came first: nothing was made for the Việc
            (Ok(done), Err(e)) => {
                assert_eq!((done.status, e.code), (ItemStatus::Done, ErrorCode::InvalidArgs), "{e:?}");
                assert_eq!(db(&r).query_row("SELECT COUNT(*) FROM tasks WHERE work_item_id = ?1", params![it.id], |x| x.get::<_, i64>(0)).unwrap(), 0);
            }
            // the run was made first: the close found its lần chạy going, or a Lượt giao that was not there when it looked
            (Err(e), Ok(run)) => {
                if e.message.contains("dừng Lượt giao trước") {
                    is_going(&e);
                } else {
                    is_changed(&e);
                    wait_for("the step's Task", || r.t.wfrun_get(&run.id).unwrap().stages[0].steps[0].task.is_some());
                }
                assert_eq!(stored(&r, &it.id).0, "doing");
                r.t.wfrun_cancel(&run.id).unwrap();
                settle(&r, &run_step_task(&r, &run.id));
            }
            // the close got in between the commit and the first lần chạy: that step's start is refused by G6, so the run fails with none
            (Ok(done), Ok(run)) => {
                assert_eq!(done.status, ItemStatus::Done);
                wait_for("the run to fail", || r.t.wfrun_get(&run.id).unwrap().state != WfState::Running);
                let n: i64 = db(&r).query_row("SELECT COUNT(*) FROM executions e JOIN tasks t ON t.id = e.task_id WHERE t.run_id = ?1", params![run.id], |x| x.get(0)).unwrap();
                assert_eq!(n, 0, "a lần chạy of a run of a closed Việc");
            }
            (Err(c), Err(s)) => panic!("neither won: close {c:?}, start {s:?}"),
        }
    }
}

/// AC28 and AC30: one `item.linked` audit row before `wfrun.started`, one `item.linked` event, corr on what follows. The event log is made to fail:
/// the rows are still there.
#[test]
fn the_link_of_a_start_is_one_audit_row_before_the_start_row_even_when_the_event_log_fails() {
    let r = rig_with("give-audit", true);
    define_flow(&r, "wf-give", QUICK, StageMode::Auto);
    let it = at(&r, ItemStatus::Todo);
    let before = audit_kinds(&r).len();
    let run = give(&r, "wf-give", &it.id).unwrap();
    let c = db(&r);
    // num, kind, actor, decider_id, item_id, task_id
    type AuditRow = (i64, String, String, Option<String>, Option<String>, Option<String>);
    let rows: Vec<AuditRow> = c
        .prepare("SELECT num, kind, actor, decider_id, item_id, task_id FROM audit_log WHERE task_id = ?1 AND kind IN ('item.linked', 'wfrun.started') ORDER BY num")
        .unwrap()
        .query_map(params![run.task_id], |x| Ok((x.get(0)?, x.get(1)?, x.get(2)?, x.get(3)?, x.get(4)?, x.get(5)?)))
        .unwrap()
        .map(|x| x.unwrap())
        .collect();
    assert_eq!(rows.iter().map(|x| x.1.as_str()).collect::<Vec<_>>(), ["item.linked", "wfrun.started"], "{rows:?}");
    assert_eq!((rows[0].2.as_str(), rows[0].3.as_deref(), rows[0].4.as_deref()), ("desktop", Some(r.desk.id()), Some(it.id.as_str())), "the proven key decides the link");
    assert_eq!(rows[1].4.as_deref(), Some(it.id.as_str()), "the start's own row carries the Việc: `audit.list {{ item }}` returns it");
    assert!(rows[0].0 < rows[1].0 && audit_kinds(&r).len() > before);
    let listed = r.t.audit_list(&crate::host_proto::audit::AuditList { item: Some(it.id.clone()), ..Default::default() }, "desktop").unwrap();
    assert!(listed.rows.iter().any(|x| x.kind == "wfrun.started") && listed.rows.iter().any(|x| x.kind == "item.linked"));
    // an audit insert that fails takes the whole run with it: no run, no link, no row; the root is cancelled and the lock is free
    wait_for("the first run to end, so its cost row is written", || r.t.wfrun_get(&run.id).unwrap().state != WfState::Running);
    wait_for("its lần chạy to be counted", || r.t.get(&run_step_task(&r, &run.id)).unwrap().executions.iter().all(|e| !matches!(e.observed, ExecutionObserved::Starting | ExecutionObserved::Running)));
    let second = at(&r, ItemStatus::Doing);
    let before = made(&r);
    r.t.store.fail_audit_for_tests(true);
    let answer = give_bounded(&r, &give_start(&r, "wf-give", Some(&second.id)), 5);
    r.t.store.fail_audit_for_tests(false);
    let Some(answer) = answer else {
        std::mem::forget(r);
        panic!("the refusal did not come in 5 seconds: the start lock is held");
    };
    let e = answer.unwrap_err();
    assert_eq!(e.code, ErrorCode::Internal, "{e:?}");
    let root_id = the_root_is_cancelled_and_unlinked(&r, &before);
    assert_eq!(r.t.store.item_of_task(&root_id).unwrap(), None);
    assert_eq!(close(&r, &second).unwrap().status, ItemStatus::Done, "the start lock was let go");
}

/// AC28/AC30 with a log that works: one `item.linked` event {item, task}, before `wfrun.started`; every event of the run from `wfrun.started` on
/// has `corr` = the Việc, `task.created` of the root has none; a start without an id writes no `corr` at all.
#[test]
fn the_events_of_a_start_that_names_a_viec_carry_its_id_from_the_link_on() {
    let r = rig("give-corr");
    define_flow(&r, "wf-give", &answering(), StageMode::Auto);
    let plain = r.t.wfrun_start(&give_start(&r, "wf-give", None), "desktop").unwrap();
    wait_for("the plain run to end", || r.t.wfrun_get(&plain.id).unwrap().state == WfState::Done);
    assert!(logged(&r).iter().all(|e| e.get("corr").is_none()), "a start without an id writes no corr");
    assert!(!audit_kinds(&r).contains(&"item.linked".to_string()), "and no link row");
    let seen = logged(&r).len();
    let it = at(&r, ItemStatus::Todo);
    let run = give(&r, "wf-give", &it.id).unwrap();
    wait_for("the run to end", || r.t.wfrun_get(&run.id).unwrap().state == WfState::Done);
    let events: Vec<Value> = logged(&r).into_iter().filter(|e| e["seq"].as_u64().unwrap_or(0) as usize > seen).collect();
    let pos = |kind: &str| events.iter().position(|e| e["type"] == kind);
    let linked_events: Vec<&Value> = events.iter().filter(|e| e["type"] == "item.linked").collect();
    assert_eq!(linked_events.len(), 1, "one `item.linked` event");
    assert_eq!(linked_events[0]["data"], json!({ "item": it.id, "task": run.task_id }));
    assert_eq!(linked_events[0]["corr"], it.id.as_str());
    assert!(pos("task.created") < pos("item.linked") && pos("item.linked") < pos("wfrun.started"), "{:?}", events.iter().map(|e| e["type"].clone()).collect::<Vec<_>>());
    let root_created = events.iter().find(|e| e["type"] == "task.created" && e["data"]["task"] == run.task_id.as_str()).unwrap();
    assert!(root_created.get("corr").is_none(), "`task.created` of the root is announced before the link");
    let after: Vec<&Value> = events.iter().skip(pos("wfrun.started").unwrap()).filter(|e| e["type"].as_str().is_some_and(|t| t.starts_with("wfrun.") || t.starts_with("task.") || t.starts_with("execution."))).collect();
    assert!(after.len() >= 3, "the run's events: {after:?}");
    for e in after {
        assert_eq!(e["corr"], it.id.as_str(), "{e}");
    }
}

/// AC42: a Grant that does not compose with the steps leaves a cancelled, unlinked root, no run, no row, no event; the answer comes at once and the
/// start lock is free: a link of another root and a close both succeed.
#[test]
fn a_grant_that_does_not_compose_leaves_a_cancelled_unlinked_root_and_frees_the_start_lock() {
    let r = rig("give-grant");
    define_flow(&r, "wf-give", HANG, StageMode::Auto);
    let it = at(&r, ItemStatus::Doing);
    let before = made(&r);
    let kinds_before = kinds(&r);
    let a = WfRunStart { grant: Some(Grant { runtimes: vec!["claude".into()], ..Default::default() }), ..give_start(&r, "wf-give", Some(&it.id)) };
    let Some(answer) = give_bounded(&r, &a, 5) else {
        std::mem::forget(r);
        panic!("the refusal did not come in 5 seconds: the start lock is held");
    };
    let e = answer.unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs, "{e:?}");
    assert!(e.message.contains("grant"), "{e:?}");
    let root_id = the_root_is_cancelled_and_unlinked(&r, &before);
    assert_eq!(r.t.store.item_of_task(&root_id).unwrap(), None);
    assert_eq!(audit_kinds(&r).iter().filter(|k| *k == "item.linked").count(), 0, "no link row");
    assert!(!kinds(&r)[kinds_before.len()..].iter().any(|k| k == "item.linked" || k == "wfrun.started"), "{:?}", kinds(&r));
    // the lock is free
    let other = root(&r, "[]");
    link_ids(&r, &it.id, &other.id).unwrap();
    r.t.item_unlink(&ItemUnlink { task: other.id.clone() }, &r.desk).unwrap();
    assert_eq!(close(&r, &it).unwrap().status, ItemStatus::Done);
}

/// One workflow run at a time for a Việc: while one is going (here at a stage gate) a second start is refused and makes nothing, whichever
/// workflow it names. A start without the Việc is as before, and once the run is cancelled the Việc is given again.
#[test]
fn a_viec_with_a_run_going_takes_no_second_start() {
    let r = rig("give-going");
    define_flow(&r, "wf-give", QUICK, StageMode::Manual);
    define_flow(&r, "wf-two", QUICK, StageMode::Manual);
    let it = at(&r, ItemStatus::Doing);
    let run = give(&r, "wf-give", &it.id).unwrap();
    // the run's first pass writes the line of its stage a moment later: counted from once that pass has ended
    wait_for("the first pass", || kinds(&r).iter().any(|k| k == "wfrun.step"));
    drop(r.t.sched.lock().unwrap_or_else(|e| e.into_inner()));
    let (rows, events) = (made(&r), kinds(&r));
    for wf in ["wf-give", "wf-two"] {
        let e = give(&r, wf, &it.id).unwrap_err();
        assert_eq!((e.code, e.message), (ErrorCode::Exists, Tasks::item_run_refusal().message), "{wf}");
    }
    assert_eq!((made(&r), kinds(&r)), (rows, events), "a refused start makes and logs nothing");
    r.t.wfrun_start(&give_start(&r, "wf-give", None), "desktop").unwrap();
    give(&r, "wf-give", &at(&r, ItemStatus::Doing).id).unwrap();
    r.t.wfrun_cancel(&run.id).unwrap();
    give(&r, "wf-two", &it.id).unwrap();
}

/// A resume is a start too: a run that was cancelled does not go on while another run of its Việc is going, and does once none is.
#[test]
fn a_run_does_not_go_on_while_another_run_of_its_viec_is_going() {
    let r = rig("resume-going");
    define_flow(&r, "wf-give", QUICK, StageMode::Manual);
    let it = at(&r, ItemStatus::Doing);
    let first = give(&r, "wf-give", &it.id).unwrap();
    r.t.wfrun_cancel(&first.id).unwrap();
    let second = give(&r, "wf-give", &it.id).unwrap();
    let rows = made(&r);
    let e = r.t.wfrun_resume(&first.id, "desktop").unwrap_err();
    assert_eq!((e.code, e.message), (ErrorCode::Exists, Tasks::item_run_refusal().message));
    assert_eq!((r.t.wfrun_get(&first.id).unwrap().state, made(&r)), (WfState::Cancelled, rows), "the resume is undone whole");
    r.t.wfrun_cancel(&second.id).unwrap();
    assert_eq!(r.t.wfrun_resume(&first.id, "desktop").unwrap().state, WfState::Running);
}

/// The insert asks again in its own transaction: a link to a Việc with a run going fails the whole insert, whatever the caller checked.
#[test]
fn the_insert_of_a_run_refuses_a_viec_that_has_one_going() {
    let r = rig("give-going-tx");
    define_flow(&r, "wf-give", QUICK, StageMode::Manual);
    let it = at(&r, ItemStatus::Doing);
    let run = give(&r, "wf-give", &it.id).unwrap();
    let root = r.t.create(&NewTask { title: "second".into(), prompt: "p".into(), cwd: r.repo.to_string_lossy().into_owned(), repo: None, legacy: None, grant: None }).unwrap();
    let rows = made(&r);
    let n = crate::host::store::NewRun { workflow_id: "wf-give", name: "n", snapshot: "{}", task_id: &root.id, ticket: "", decided_by: "desktop", origin: None, settings: "{}", stages: &[] };
    let link = crate::host::store::RunItemLink { item: &it.id, by: "desktop", decider_id: r.desk.id(), rule: None };
    let e = r.t.store.wfrun_create_linked(&n, Some(&link), &[], &crate::host::audit::Signer::test()).unwrap_err();
    assert_eq!(e, crate::host::store::RUN_GOING);
    assert_eq!((made(&r), linked(&r, &root.id)), (rows, None), "no run, no row, no link");

    // the run is found going only at the insert: the start says the same words and cancels the root it had made
    // (its first pass has ended: one that came after the state is set by hand would fail the run)
    wait_for("the first pass", || kinds(&r).iter().any(|k| k == "wfrun.step"));
    drop(r.t.sched.lock().unwrap_or_else(|e| e.into_inner()));
    r.t.wfrun_cancel(&run.id).unwrap();
    let (file, id) = (crate::host::store::db_path(&r.d), run.id.clone());
    *r.t.column_rules.after_root.lock().unwrap() = Some(Box::new(move || {
        Connection::open(file).unwrap().execute("UPDATE wf_runs SET state = 'running' WHERE id = ?1", [id]).unwrap();
    }));
    let rows = made(&r);
    let e = give(&r, "wf-give", &it.id).unwrap_err();
    assert_eq!((e.code, e.message), (ErrorCode::Exists, Tasks::item_run_refusal().message));
    the_root_is_cancelled_and_unlinked(&r, &rows);
}

/// AC31 (a): a start without the field is as before: no link, no `item.linked` row, the answer has no `item`.
#[test]
fn a_start_without_an_id_is_as_before() {
    let r = rig("give-plain");
    define_flow(&r, "wf-give", QUICK, StageMode::Auto);
    let run = r.t.wfrun_start(&give_start(&r, "wf-give", None), "desktop").unwrap();
    assert_eq!(linked(&r, &run.task_id), None);
    assert_eq!(audit_kinds(&r).into_iter().filter(|k| k != "key.created").collect::<Vec<_>>(), ["wfrun.started"]);
    let answer = serde_json::to_value(&run).unwrap();
    assert!(answer.get("item").is_none(), "{answer}");
    // the other callers' starts, which never carry an id, are unchanged
    let by_rule = r.t.wfrun_start_by(&give_start(&r, "wf-give", None), &Decider::by("desktop")).unwrap();
    assert_eq!(linked(&r, &by_rule.task_id), None);
}

/// Holds the start lock, starts `give` on a thread, and says whether it answered within 300 ms (it must not).
fn hold<'a>(r: &'a Rig, item: &str) -> (std::sync::MutexGuard<'a, ()>, mpsc::Receiver<Result<WorkflowRun, ErrorBody>>, bool) {
    let guard = r.t.starting.lock().unwrap_or_else(|e| e.into_inner());
    let (t, desk, a) = (r.t.clone(), ItemDecider::raw("desktop", r.desk.id()), give_start(r, "wf-give", Some(item)));
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(t.wfrun_start_item(&a, &desk));
    });
    let early = rx.recv_timeout(Duration::from_millis(300)).is_ok();
    (guard, rx, early)
}

/// AC27 (the lock, deterministic): a start that names a Việc waits for the start lock; once it has it, it checks again. A close that got the lock
/// first refuses it, and a Desktop key removed while it waited does not write.
#[test]
fn a_start_that_names_a_viec_waits_for_the_start_lock_and_looks_again_once_it_has_it() {
    let r = rig("give-lock");
    define_flow(&r, "wf-give", HANG, StageMode::Auto);
    // the Việc is closed while the start waits
    let it = at(&r, ItemStatus::Doing);
    let before = made(&r);
    let (guard, rx, early) = hold(&r, &it.id);
    assert!(!early, "the start did not wait for the lock");
    assert_eq!(made(&r), before, "nothing was made while it waited");
    assert_eq!(db(&r).execute("UPDATE work_items SET status = 'done' WHERE id = ?1", params![it.id]).unwrap(), 1);
    drop(guard);
    let Ok(answer) = rx.recv_timeout(Duration::from_secs(10)) else {
        std::mem::forget(r);
        panic!("the start did not go on once the lock was let go");
    };
    assert_eq!(answer.unwrap_err().code, ErrorCode::InvalidArgs);
    assert_eq!(made(&r), before, "the Việc was looked at again under the lock: nothing was made");
    // the Desktop's key is removed while it waits
    let it = at(&r, ItemStatus::Doing);
    let before = made(&r);
    let (guard, rx, early) = hold(&r, &it.id);
    assert!(!early);
    // a second Desktop is accepted (the last one cannot be removed), then this one is removed
    let other = crate::host_proto::proof::DesktopKey::ensure(&r.d.join("other-desktop"), "local").unwrap();
    let nonce = crate::host_proto::proof::new_nonce().unwrap();
    let proof = crate::host_proto::DesktopProve { public_key: other.public(), signature: other.sign(&nonce), label: "other".into() };
    assert_eq!(crate::host::desktops::prove(&r.d, &nonce, &proof), Ok(false));
    crate::host::desktops::accept(&r.d, &other.public()).unwrap();
    let key = crate::host_proto::proof::DesktopKey::load(&r.d, "local").unwrap().unwrap();
    crate::host::desktops::remove(&r.d, &key.public()).unwrap();
    drop(guard);
    let Ok(answer) = rx.recv_timeout(Duration::from_secs(10)) else {
        std::mem::forget(r);
        panic!("the start did not go on once the lock was let go");
    };
    assert_eq!(answer.unwrap_err().code, ErrorCode::Forbidden);
    assert_eq!(made(&r), before, "a removed key does not write");
}

/// AC173 (V2-5): only the proven Desktop sets a typed assignee. Every decider of the closed list is refused with `Forbidden` on a typed create and a
/// typed edit and writes nothing; a Desktop that is not accepted now is refused; a Desktop key removed while the edit waited for the start lock writes
/// nothing. The target is an agent, which is the one a decider such as `agent:<id>` could be taken for.
#[test]
fn only_the_proven_desktop_sets_a_typed_assignee_and_a_key_removed_during_the_wait_writes_nothing() {
    let r = rig("typed-only-desktop");
    r.t.role_save(&Role { id: "dev".into(), name: "dev".into(), instruction: "You are dev.".into(), ..Default::default() }).unwrap();
    let limits = AgentLimits {
        runtime: "fake".into(),
        ceiling: AgentCeiling { modes: vec![RunMode::Headless], model: None, permission_modes: vec!["plan".into()], allow: vec!["Read".into()], deny: vec![] },
        budget: AgentBudget { max_seconds: Some(600), ..Default::default() },
    };
    r.t.agent_def_save(&AgentDefSave { role: "dev".into(), version: 0, limits, notes: AgentNotes::default() }, &r.desk).unwrap();
    let version = r.t.agent_def_list(&r.desk).unwrap().agents[0].version;
    r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version, to: AgentState::Available }, &r.desk).unwrap();
    let target = AssigneeRef { kind: AssigneeKind::Agent, id: "dev".into() };
    let it = at(&r, ItemStatus::Todo);
    let rows = |r: &Rig| -> Vec<String> {
        let c = db(r);
        let mut st = c.prepare("SELECT id || '|' || COALESCE(assignee, '~') || '|' || COALESCE(assignee_kind, '~') || '|' || COALESCE(assignee_id, '~') || '|' || rev FROM work_items ORDER BY id").unwrap();
        st.query_map([], |x| x.get::<_, String>(0)).unwrap().map(|x| x.unwrap()).collect()
    };
    let before = rows(&r);
    let create = |d: &ItemDecider| {
        let a = ItemCreate { title: "Typed".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: Some(ItemStatus::Todo), parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: Some(target.clone()) };
        r.t.item_create(&a, d)
    };
    let edit = |d: &ItemDecider| r.t.item_edit(&ItemEdit { id: it.id.clone(), assignee_target: Some(target.clone()), ..Default::default() }, d);
    let phone = r.t.store.phone_device_add("Pixel 7", "hash-typed").unwrap();
    let mut callers: Vec<(String, String)> = NOT_DESKTOP.iter().map(|b| (b.to_string(), r.desk.id().to_string())).collect();
    callers.push((format!("phone:{}", phone.id), phone.id.clone()));
    callers.push(("desktop".into(), "ab".repeat(32)));
    // an agent definition id and the lead or a member of an Đội, as a decider
    for by in ["dev", "lead:dev", "agent:dev", "lead:tm-1", "agent:qa"] {
        callers.push((by.into(), r.desk.id().to_string()));
        callers.push((by.into(), by.into()));
    }
    for (by, id) in &callers {
        let d = ItemDecider::raw(by, id);
        assert_eq!(create(&d).unwrap_err().code, ErrorCode::Forbidden, "create by {by:?} id {id:?}");
        assert_eq!(edit(&d).unwrap_err().code, ErrorCode::Forbidden, "edit by {by:?} id {id:?}");
    }
    assert_eq!(rows(&r), before, "no decider but the proven Desktop wrote anything");
    // the Desktop does
    assert!(edit(&r.desk).is_ok());
    assert_ne!(rows(&r), before);
    // a Desktop key removed while the edit waited for the start lock writes nothing
    let after = rows(&r);
    let other = at(&r, ItemStatus::Todo);
    let guard = r.t.starting.lock().unwrap_or_else(|e| e.into_inner());
    let (t, desk, id, tg) = (r.t.clone(), ItemDecider::raw("desktop", r.desk.id()), other.id.clone(), target.clone());
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(t.item_edit(&ItemEdit { id, assignee_target: Some(tg), ..Default::default() }, &desk));
    });
    assert!(rx.recv_timeout(Duration::from_millis(300)).is_err(), "the edit waited for the lock");
    let second = crate::host_proto::proof::DesktopKey::ensure(&r.d.join("other-desktop"), "local").unwrap();
    let nonce = crate::host_proto::proof::new_nonce().unwrap();
    let proof = crate::host_proto::DesktopProve { public_key: second.public(), signature: second.sign(&nonce), label: "other".into() };
    assert_eq!(crate::host::desktops::prove(&r.d, &nonce, &proof), Ok(false));
    crate::host::desktops::accept(&r.d, &second.public()).unwrap();
    let key = crate::host_proto::proof::DesktopKey::load(&r.d, "local").unwrap().unwrap();
    crate::host::desktops::remove(&r.d, &key.public()).unwrap();
    let was = rows(&r);
    drop(guard);
    let Ok(answer) = rx.recv_timeout(Duration::from_secs(10)) else {
        std::mem::forget(r);
        panic!("the edit did not go on once the lock was let go");
    };
    assert_eq!(answer.unwrap_err().code, ErrorCode::Forbidden);
    assert_eq!(rows(&r), was, "a removed key writes nothing");
    assert_eq!(was.len(), after.len() + 1, "(the Việc made for it is the only change since)");
}

// ---- V1-6: what a phone may not close over (D14) ----

/// AC3 of V1-6: `going` is true exactly when the phone's close would answer `going` (D14), for rows of the list and for the one-id read the
/// close uses, and it is true whenever the Desktop's `item_going` is. A Plan that is only `proposed` is not going (the PM's narrower rule: only the
/// Desktop moves it, so it could keep a Việc open for ever).
#[test]
fn the_phone_going_flag_counts_runs_at_a_gate_and_open_plans() {
    let r = rig("phone-going");
    let c = db(&r);
    let exec = |task: &Task, observed: &str| {
        let e = r.t.store.execution_create(&task.id, "s", None).unwrap();
        assert_eq!(c.execute("UPDATE executions SET observed = ?1 WHERE id = ?2", params![observed, e.id]).unwrap(), 1);
        e.id
    };
    let run_of = |task: &Task| r.t.store.wfrun_create(&crate::host::store::NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &task.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &[] }, &crate::host::audit::Signer::test()).unwrap();
    let plan_of = |task: &Task, state: &str| {
        let p = r.t.store.plan_create(&task.id, None, &[Step::new("a", "t", "p", vec![], false)]).unwrap();
        assert_eq!(c.execute("UPDATE plans SET state = ?1 WHERE id = ?2", params![state, p.id]).unwrap(), 1);
        p.id
    };
    let step_of = |col: &str, id: &str| {
        let step = root_with(&r, "step");
        assert_eq!(c.execute(&format!("UPDATE tasks SET {col} = ?1 WHERE id = ?2"), params![id, step.id]).unwrap(), 1);
        step
    };
    let mut cases: Vec<(String, String, bool)> = vec![];
    let mut add = |name: &str, it: &WorkItem, want: bool| cases.push((name.to_string(), it.id.clone(), want));

    let it = at(&r, ItemStatus::Doing);
    add("no Lượt giao at all", &it, false);
    let it = at(&r, ItemStatus::Doing);
    exec(&root_linked(&r, &it), "exited");
    add("a lần chạy that ended", &it, false);
    for (name, observed) in [("a lần chạy running", "running"), ("a lần chạy starting", "starting")] {
        let it = at(&r, ItemStatus::Doing);
        exec(&root_linked(&r, &it), observed);
        add(name, &it, true);
    }
    // an older Lượt giao going while the newest has ended
    let it = at(&r, ItemStatus::Doing);
    exec(&root_linked(&r, &it), "running");
    exec(&root_linked(&r, &it), "exited");
    add("an older Lượt giao going, the newest ended", &it, true);
    // a step of a workflow run whose root is linked: going, and the run going on after the step ended
    let it = at(&r, ItemStatus::Doing);
    let root = root_linked(&r, &it);
    let run = run_of(&root);
    exec(&step_of("run_id", &run.id), "running");
    add("a step of a run going", &it, true);
    let it = at(&r, ItemStatus::Doing);
    let root = root_linked(&r, &it);
    let run = run_of(&root);
    exec(&step_of("run_id", &run.id), "exited");
    add("a run at a stage gate: its step ended, the run goes on", &it, true);
    let it = at(&r, ItemStatus::Doing);
    run_of(&root_linked(&r, &it));
    add("a run that waits with no step at all", &it, true);
    for state in ["done", "failed", "cancelled"] {
        let it = at(&r, ItemStatus::Doing);
        let run = run_of(&root_linked(&r, &it));
        assert_eq!(c.execute("UPDATE wf_runs SET state = ?1 WHERE id = ?2", params![state, run.id]).unwrap(), 1);
        add(&format!("a run that ended {state}"), &it, false);
    }
    // a Plan between steps: open states go, `proposed` and the ended ones do not
    for (state, want) in [("approved", true), ("running", true), ("proposed", false), ("done", false), ("failed", false), ("cancelled", false)] {
        let it = at(&r, ItemStatus::Doing);
        plan_of(&root_linked(&r, &it), state);
        add(&format!("a Plan {state} with no step going"), &it, want);
    }
    // a step of a Plan with a lần chạy going is `item_going`'s own rule, whatever the Plan's state says
    let it = at(&r, ItemStatus::Doing);
    let root = root_linked(&r, &it);
    let plan = plan_of(&root, "proposed");
    exec(&step_of("plan_id", &plan), "running");
    add("a step of a Plan going", &it, true);
    // the rows of every status the list holds carry the flag
    let todo = at(&r, ItemStatus::Todo);
    exec(&root_linked(&r, &todo), "running");
    add("a Chưa giao Việc with a lần chạy going", &todo, true);
    let review = at(&r, ItemStatus::Review);
    add("a Chờ duyệt Việc with nothing", &review, false);

    let (rows, cut) = r.t.store.phone_items(100).unwrap();
    assert!(!cut);
    for (name, id, want) in &cases {
        let row = rows.iter().find(|i| &i.id == id).unwrap_or_else(|| panic!("{name}: not listed"));
        assert_eq!(row.going, *want, "{name}: the row");
        assert_eq!(r.t.store.phone_going(id).unwrap(), *want, "{name}: the close's read");
        if r.t.store.item_going(id).unwrap() {
            assert!(row.going, "{name}: going for the Desktop, so for the phone");
        }
    }
    // the Desktop's close keeps V1-1's rule: a Plan between steps does not stop it
    let it = at(&r, ItemStatus::Doing);
    plan_of(&root_linked(&r, &it), "running");
    assert!(r.t.store.phone_going(&it.id).unwrap());
    assert_eq!(close(&r, &it).unwrap().status, ItemStatus::Done, "the two rules differ on purpose");
    // an error: a Việc that is not there is not going
    assert!(!r.t.store.phone_going("wi-none").unwrap());
}

/// A Lượt giao (a root Task) linked to the Việc, as `seed_link` does.
fn root_linked(r: &Rig, it: &WorkItem) -> Task {
    let t = root_with(r, "root");
    seed_link(r, &it.id, &t.id);
    t
}

fn root_with(r: &Rig, title: &str) -> Task {
    r.t.create(&NewTask { title: title.into(), prompt: "p".into(), cwd: r.repo.to_string_lossy().into_owned(), repo: None, legacy: None, grant: None }).unwrap()
}


/// V1-7 AC9 (e): closing a Việc is a stop-class action: the proven Desktop and a paired phone close one while the host is stopped.
#[test]
fn while_stopped_the_desktop_and_a_paired_phone_still_close_a_viec() {
    let r = rig("close-stopped");
    let (a, b) = (at(&r, ItemStatus::Doing), at(&r, ItemStatus::Doing));
    let phone = r.t.store.phone_device_add("Pixel 7", "hash-b").unwrap();
    r.t.store.set_stopped_for_tests(true);
    let by_desktop = close(&r, &a).unwrap();
    assert_eq!((by_desktop.status, by_desktop.decided_by.as_str()), (ItemStatus::Done, "desktop"));
    let phone_by = format!("phone:{}", phone.id);
    let by_phone = r.t.item_close_by(&b.id, &ItemDecider::raw(&phone_by, &phone.id), b.status, b.rev, None).unwrap();
    assert_eq!((by_phone.status, by_phone.decided_by.as_str()), (ItemStatus::Done, phone_by.as_str()));
}

/// V1-7 AC9 (e): `task.cancel` works while the host is stopped.
#[test]
fn while_stopped_a_task_can_still_be_cancelled() {
    let r = rig("cancel-stopped");
    let task = r.t.create(&NewTask { title: "T".into(), prompt: "p".into(), cwd: r.d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
    r.t.store.set_stopped_for_tests(true);
    r.t.cancel_task(&task.id).unwrap();
    assert_eq!(r.t.task(&task.id).unwrap().observed, TaskObserved::Cancelled);
}
