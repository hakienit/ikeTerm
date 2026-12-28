//! Q1 of V1-3 (IKE-308): independent tests of the read model of a Việc (the card, the "cần bạn" mark, the cost, the detail, the events read),
//! written from docs/v1-3-read-model-spec.md sections 3 and 5 and the contract of 9.3, 9.4 and 9.8, not from the code that builds them.
//!
//! Rows the public API cannot reach are seeded in SQL by this file's own connection (a decided gate, a run of a workflow, a plan step's Task,
//! a late `cost_usd`, an amount that JSON cannot carry), through the columns of the shipped steps and the table `item_costs` of 9.2. Every
//! assertion is an exact value, so a test fails when the read model is wrong, not only when it errors.
use super::items::test_desktop;
use super::*;
use crate::host::{NoObserver, RING_BYTES};
use rusqlite::{params, Connection};

const KIB: usize = 1024;

/// A host on a temporary folder with one accepted Desktop key and one git folder for the repo of the Việc.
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
    let d = std::env::temp_dir().join(format!("iketerm-itemview-q1-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let log = EventLog::open(&d.join("events"), 1).unwrap();
    let host = Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES));
    let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), host);
    let desk = test_desktop(&d);
    let repo = d.join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    // a folder that reads as a repo, with no process
    std::fs::create_dir_all(repo.join(".git")).unwrap();
    std::fs::write(repo.join(".git").join("config"), "").unwrap();
    Rig { t, log, d, repo, desk }
}

// ---- the stored rows, by this file's own connection ----

fn db(r: &Rig) -> Connection {
    let c = Connection::open(crate::host::store::db_path(&r.d)).unwrap();
    c.busy_timeout(Duration::from_secs(10)).unwrap();
    c
}

fn q(r: &Rig, sql: &str, p: impl rusqlite::Params) -> usize {
    db(r).execute(sql, p).unwrap()
}

fn count(r: &Rig, sql: &str, p: impl rusqlite::Params) -> i64 {
    db(r).query_row(sql, p, |x| x.get(0)).unwrap()
}

/// A time that sorts by `i`, one second apart.
fn t(i: u32) -> String {
    format!("2026-03-01T{:02}:{:02}:{:02}Z", i / 3600 % 24, i / 60 % 60, i % 60)
}

fn near(got: f64, want: f64, what: &str) {
    assert!(got.is_finite() && (got - want).abs() < 1e-9, "{what}: got {got}, want {want}");
}

fn is_cost(c: &ItemCost, usd: f64, runs: u32, costed: u32, pruned: u32, what: &str) {
    near(c.usd, usd, what);
    assert_eq!((c.runs, c.costed, c.pruned), (runs, costed, pruned), "{what}: runs, costed, pruned");
}

// ---- Việc ----

fn make(r: &Rig, status: Option<ItemStatus>, description: &str, criteria: &str) -> WorkItem {
    let new = ItemCreate {
        title: "Fix the login".into(),
        item_type: ItemType::Task,
        description: description.into(),
        criteria: criteria.into(),
        status,
        parent: None,
        priority: None,
        labels: vec![],
        assignee: None,
        source: None,
        repo: Some(r.repo.to_string_lossy().into_owned()),
        assignee_target: None,
    };
    r.t.item_create(&new, &r.desk).unwrap()
}

fn get(r: &Rig, id: &str) -> WorkItem {
    r.t.item_get(id, &r.desk).unwrap()
}

/// A Việc in Đang làm, with a repo.
fn viec(r: &Rig) -> WorkItem {
    let todo = make(r, Some(ItemStatus::Todo), "", "");
    r.t.item_move_by(&ItemMove { id: todo.id.clone(), to: ItemTarget::Doing, shown_status: todo.status, shown_rev: todo.rev }, &r.desk).unwrap()
}

fn close_now(r: &Rig, id: &str) -> WorkItem {
    let it = get(r, id);
    r.t.item_close_by(&it.id, &r.desk, it.status, it.rev, None).unwrap()
}

fn cancel_now(r: &Rig, id: &str) -> WorkItem {
    let it = get(r, id);
    r.t.item_move_by(&ItemMove { id: it.id.clone(), to: ItemTarget::Cancelled, shown_status: it.status, shown_rev: it.rev }, &r.desk).unwrap()
}

// ---- Lượt giao, lần chạy, gates, Plans and runs of a workflow ----

fn root_titled(r: &Rig, title: &str, created: &str) -> String {
    let task = r.t.create(&NewTask { title: title.into(), prompt: "do it".into(), cwd: r.repo.to_string_lossy().into_owned(), repo: None, legacy: None, grant: None }).unwrap();
    assert_eq!(q(r, "UPDATE tasks SET created_at = ?1 WHERE id = ?2", params![created, task.id]), 1);
    task.id
}

fn root_at(r: &Rig, created: &str) -> String {
    root_titled(r, "A run", created)
}

fn link(r: &Rig, item: &str, task: &str) -> Result<WorkItem, ErrorBody> {
    r.t.item_link(&ItemLink { item: item.into(), task: task.into() }, &r.desk)
}

fn unlink(r: &Rig, task: &str) -> Result<(), ErrorBody> {
    r.t.item_unlink(&ItemUnlink { task: task.into() }, &r.desk)
}

/// A new Lượt giao made at `created`, linked to the Việc.
fn linked(r: &Rig, item: &str, created: &str) -> String {
    let id = root_at(r, created);
    link(r, item, &id).unwrap();
    id
}

/// A new lần chạy of the Lượt giao (it reads `starting`).
fn go(r: &Rig, task: &str) -> String {
    r.t.store.execution_create_with(task, "", "fake", RunMode::Headless, None).unwrap().id
}

fn running(r: &Rig, exec: &str, cost: Option<f64>, phase: Option<RunPhase>) {
    let p = ExecutionPatch { observed: Some(ExecutionObserved::Running), cost_usd: cost, run_phase: phase, ..Default::default() };
    assert!(r.t.store.execution_update(exec, &p).unwrap());
}

fn ended_patch(outcome: Option<RunOutcome>, cost: Option<f64>) -> ExecutionPatch {
    let failed = outcome == Some(RunOutcome::Failed);
    ExecutionPatch {
        observed: Some(ExecutionObserved::Exited),
        outcome,
        cost_usd: cost,
        ended_at: Some(now_iso()),
        exit_code: Some(i32::from(failed)),
        failure: failed.then(|| "boom".to_string()),
        clear_phase: true,
        ..Default::default()
    }
}

/// The write that ends a lần chạy, at the store.
fn end(r: &Rig, exec: &str, outcome: Option<RunOutcome>, cost: Option<f64>) {
    assert!(r.t.store.execution_update(exec, &ended_patch(outcome, cost)).unwrap());
}

/// A lần chạy made and ended at once.
fn ended(r: &Rig, task: &str, outcome: Option<RunOutcome>, cost: Option<f64>) -> String {
    let e = go(r, task);
    end(r, &e, outcome, cost);
    e
}

/// The same end through the Tasks layer, which also brings the Lượt giao's stored `observed` in line (what a root's effective state reads).
fn ended_by_host(r: &Rig, task: &str, outcome: Option<RunOutcome>, cost: Option<f64>) -> String {
    let e = go(r, task);
    r.t.update_execution(&e, &ended_patch(outcome, cost), "execution.exited").unwrap();
    e
}

fn lost_by_host(r: &Rig, task: &str, cost: Option<f64>) -> String {
    let e = go(r, task);
    running(r, &e, cost, None);
    let p = ExecutionPatch { observed: Some(ExecutionObserved::Lost), ended_at: Some(now_iso()), ..Default::default() };
    r.t.update_execution(&e, &p, "execution.lost").unwrap();
    e
}

fn observed(r: &Rig, exec: &str) -> String {
    db(r).query_row("SELECT observed FROM executions WHERE id = ?1", params![exec], |x| x.get(0)).unwrap()
}

fn task_state(r: &Rig, task: &str) -> TaskObserved {
    r.t.get(task).unwrap().task.observed
}

fn set_gate(r: &Rig, id: &str, state: &str) {
    assert_eq!(q(r, "UPDATE gates SET state = ?1, decided_at = ?2, decided_by = 'desktop' WHERE id = ?3", params![state, now_iso(), id]), 1);
}

fn before_run_gate(r: &Rig, task: &str) -> Gate {
    r.t.store.gate_ensure(task, GateKind::BeforeRun, None).unwrap().0
}

fn stage_gate(r: &Rig, task: &str, run: &str, stage: &str, push: Option<PushGate>) -> Gate {
    r.t.store.gate_ensure_stage(task, run, stage, "Ship it?", push.as_ref()).unwrap().0
}

fn steps(keys: &[&str], title: &str) -> Vec<Step> {
    keys.iter().map(|k| Step::new(k, title, "prompt of the step", vec![], false)).collect()
}

/// A Plan on `root`, left `approved` (so that it is not a mark of its own), with one step per key.
fn plan_for(r: &Rig, root: &str, keys: &[&str]) -> Plan {
    let p = r.t.store.plan_create(root, None, &steps(keys, "A step")).unwrap();
    plan_state(r, &p.id, "approved");
    p
}

fn plan_state(r: &Rig, id: &str, state: &str) {
    assert_eq!(q(r, "UPDATE plans SET state = ?1 WHERE id = ?2", params![state, id]), 1);
}

/// The Lượt giao made for a step of a Plan.
fn step_task(r: &Rig, plan: &str, key: &str) -> String {
    let id = root_titled(r, "A step", &t(1));
    assert_eq!(q(r, "UPDATE tasks SET plan_id = ?1, step_key = ?2 WHERE id = ?3", params![plan, key, id]), 1);
    id
}

/// A run of a workflow whose root is `root`, with one stage `s1`.
fn seed_run(r: &Rig, id: &str, root: &str, state: &str, name: &str, created: &str) {
    let ended_at = (state != "running").then(|| created.to_string());
    q(
        r,
        "INSERT INTO wf_runs (id, workflow_id, name, snapshot, task_id, state, ticket, trace, decided_by, created_at, ended_at) VALUES (?1, 'wf', ?2, '{}', ?3, ?4, '', '[]', 'desktop', ?5, ?6)",
        params![id, name, root, state, created, ended_at],
    );
    q(r, "INSERT INTO wf_run_stages (run_id, stage, ord, name, state) VALUES (?1, 's1', 0, 'Stage s1', 'succeeded')", params![id]);
}

fn run_state(r: &Rig, id: &str, state: &str) {
    assert_eq!(q(r, "UPDATE wf_runs SET state = ?1 WHERE id = ?2", params![state, id]), 1);
}

/// The Lượt giao made for a step of a run.
fn run_step(r: &Rig, run: &str, step: &str) -> String {
    let id = root_titled(r, "A run step", &t(1));
    assert_eq!(q(r, "UPDATE tasks SET run_id = ?1, run_stage = 's1', run_step = ?2, run_round = 0 WHERE id = ?3", params![run, step, id]), 1);
    id
}

// ---- the three reads ----

fn board(r: &Rig, a: ItemList) -> ItemBoardOk {
    r.t.item_board(&a, &r.desk).unwrap()
}

fn card(r: &Rig, id: &str) -> ItemCard {
    board(r, ItemList { limit: Some(200), ..Default::default() }).cards.into_iter().find(|c| c.item.id == id).unwrap_or_else(|| panic!("no card for {id}"))
}

fn detail(r: &Rig, id: &str) -> ItemDetailOk {
    r.t.item_detail(id, &r.desk).unwrap()
}

fn cost(r: &Rig, id: &str) -> ItemCost {
    card(r, id).cost
}

fn events(r: &Rig, item: &str, limit: Option<u32>, before: Option<u64>) -> ItemEventsOk {
    r.t.item_events(&ItemEvents { item: item.into(), limit, before }, &r.desk).unwrap()
}

fn seqs(p: &ItemEventsOk) -> Vec<u64> {
    p.events.iter().map(|e| e["seq"].as_u64().expect("a line has a seq")).collect()
}

/// The mark of the card and of the detail (they must agree), and the Việc as `item.get` gives it before and after both reads: a read moves
/// no status, revision or time.
fn mark(r: &Rig, id: &str) -> (bool, Vec<ItemNeed>) {
    let before = get(r, id);
    let c = card(r, id);
    let d = detail(r, id);
    assert_eq!(get(r, id), before, "a read changed the Việc");
    assert_eq!((c.needs_you, &c.why), (d.card.needs_you, &d.card.why), "the card and the detail disagree");
    assert_eq!(c.needs_you, !c.why.is_empty(), "needsYou and why disagree: {:?}", c.why);
    (c.needs_you, c.why)
}

// ---- where a gate, a run or a step can stand in a chain ----

#[derive(Clone, Copy, Debug)]
enum Place {
    Direct,
    PlanStep,
    RunRoot,
    RunStep,
}

/// A linked root and, by `place`, the Lượt giao that sits there: the root itself, a step of its Plan (left `approved`), the root of a run of
/// a workflow (left `done`) or a step of that run. Returns that Lượt giao and the run, if any.
fn place(r: &Rig, item: &str, p: Place) -> (String, Option<String>) {
    let root = linked(r, item, &t(1));
    match p {
        Place::Direct => (root, None),
        Place::PlanStep => {
            let plan = plan_for(r, &root, &["a"]);
            (step_task(r, &plan.id, "a"), None)
        }
        Place::RunRoot => {
            let run = format!("run-{root}");
            seed_run(r, &run, &root, "done", "Flow", &t(1));
            (root, Some(run))
        }
        Place::RunStep => {
            let run = format!("run-{root}");
            seed_run(r, &run, &root, "done", "Flow", &t(1));
            (run_step(r, &run, "a"), Some(run))
        }
    }
}

// ================= AC1 =================

#[test]
fn a_viec_with_no_luot_giao_has_an_empty_card_and_detail() {
    let r = rig("empty");
    let it = make(&r, Some(ItemStatus::Todo), "Why it matters", "Done when it logs in");
    let c = card(&r, &it.id);
    assert!(c.newest.is_none());
    assert_eq!(c.linked, 0);
    is_cost(&c.cost, 0.0, 0, 0, 0, "the cost of a Việc with nothing linked");
    assert_eq!(c.pr, None);
    assert!(!c.needs_you);
    assert!(c.why.is_empty());
    // the card holds the Việc as item.list gives it: no description, no criteria
    let listed = r.t.item_list(&ItemList::default(), &r.desk).unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(c.item, listed[0]);
    assert_eq!((c.item.description.as_str(), c.item.criteria.as_str()), ("", ""));

    let d = detail(&r, &it.id);
    assert_eq!(d.card.item, get(&r, &it.id), "the detail's Việc is item.get's, text included");
    assert_eq!((d.card.item.description.as_str(), d.card.item.criteria.as_str()), ("Why it matters", "Done when it logs in"));
    assert!(d.card.newest.is_none() && !d.card.needs_you && d.card.why.is_empty() && d.card.pr.is_none());
    assert_eq!(d.card.linked, 0);
    is_cost(&d.card.cost, 0.0, 0, 0, 0, "the detail's cost");
    near(d.card.cost.pruned_usd.unwrap_or(0.0), 0.0, "prunedUsd");
    assert!(d.tasks.is_empty() && d.runs.is_empty() && d.plans.is_empty() && d.gates.is_empty() && d.wfruns.is_empty() && d.prs.is_empty());
    assert_eq!(d.diff_task, None);
    assert!(d.cut.is_empty());
}

#[test]
fn an_unlinked_luot_giao_appears_on_no_viec() {
    let r = rig("unlinked");
    let a = viec(&r);
    let b = viec(&r);
    // a Lượt giao that no Việc owns, with a pending gate, a failed lần chạy, a Plan and a run of a workflow
    let loose = root_at(&r, &t(1));
    ended_by_host(&r, &loose, Some(RunOutcome::Failed), Some(3.0));
    before_run_gate(&r, &loose);
    r.t.store.plan_create(&loose, None, &steps(&["a"], "A step")).unwrap();
    seed_run(&r, "run-loose", &loose, "failed", "Flow", &t(1));
    // another Việc with a chain of its own
    let own = linked(&r, &b.id, &t(2));
    ended(&r, &own, Some(RunOutcome::Succeeded), Some(1.0));
    for v in [&a, &b] {
        let d = detail(&r, &v.id);
        assert!(d.tasks.iter().all(|x| x.id != loose), "the loose Lượt giao is in the chain of {}", v.id);
        assert!(d.gates.is_empty() || d.gates.iter().all(|g| g.task != loose));
        assert!(d.plans.is_empty() && d.wfruns.is_empty());
    }
    let ca = card(&r, &a.id);
    assert!(ca.newest.is_none() && !ca.needs_you);
    is_cost(&ca.cost, 0.0, 0, 0, 0, "A holds nothing of the loose Lượt giao");
    let cb = card(&r, &b.id);
    assert!(!cb.needs_you, "the loose gate and failure mark no Việc: {:?}", cb.why);
    is_cost(&cb.cost, 1.0, 1, 1, 0, "B counts only its own");
}

#[test]
fn an_unknown_or_malformed_id_is_refused_by_the_detail_and_the_events_read() {
    let r = rig("ids");
    let e = r.t.item_detail("wi-nope", &r.desk).unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound, "{e:?}");
    let e = r.t.item_events(&ItemEvents { item: "wi-nope".into(), limit: None, before: None }, &r.desk).unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound, "{e:?}");
    let long = "x".repeat(65);
    assert_eq!(r.t.item_detail(&long, &r.desk).unwrap_err().code, ErrorCode::InvalidArgs);
    assert_eq!(r.t.item_detail("", &r.desk).unwrap_err().code, ErrorCode::InvalidArgs);
    assert_eq!(r.t.item_events(&ItemEvents { item: long, limit: None, before: None }, &r.desk).unwrap_err().code, ErrorCode::InvalidArgs);
}

// ================= AC2 =================

#[test]
fn a_pending_gate_of_each_kind_anywhere_in_the_chain_marks_the_viec_until_decided() {
    let r = rig("gates");
    // (where, kind, a push stage)
    let cases = [
        (Place::Direct, GateKind::BeforeRun, false),
        (Place::Direct, GateKind::AfterResult, false),
        (Place::PlanStep, GateKind::BeforeRun, false),
        (Place::PlanStep, GateKind::AfterResult, false),
        (Place::RunRoot, GateKind::BeforeRun, false),
        (Place::RunRoot, GateKind::AfterResult, false),
        (Place::RunRoot, GateKind::Stage, false),
        (Place::RunRoot, GateKind::Stage, true),
        (Place::RunStep, GateKind::BeforeRun, false),
        (Place::RunStep, GateKind::AfterResult, false),
    ];
    for (p, kind, push) in cases {
        let what = format!("{p:?} {kind:?} push {push}");
        let it = viec(&r);
        let (task, run) = place(&r, &it.id, p);
        assert_eq!(mark(&r, &it.id), (false, vec![]), "{what}: marked before any gate");
        let gate = match kind {
            GateKind::BeforeRun => before_run_gate(&r, &task),
            GateKind::AfterResult => {
                let e = ended(&r, &task, Some(RunOutcome::Succeeded), None);
                r.t.store.gate_ensure(&task, GateKind::AfterResult, Some(&e)).unwrap().0
            }
            GateKind::Stage => {
                let pg = push.then(|| PushGate { branch: "feat/x".into(), ..Default::default() });
                stage_gate(&r, &task, run.as_deref().unwrap(), if push { "s-push" } else { "s1" }, pg)
            }
        };
        assert_eq!(gate.state, GateState::Pending);
        assert_eq!(mark(&r, &it.id), (true, vec![ItemNeed::GatePending]), "{what}: pending");
        let listed = detail(&r, &it.id).gates;
        assert_eq!(listed.iter().filter(|g| g.id == gate.id && g.state == GateState::Pending && g.kind == kind).count(), 1, "{what}: the detail lists the pending gate");
        let rev = get(&r, &it.id).rev;
        set_gate(&r, &gate.id, "approved");
        assert_eq!(mark(&r, &it.id), (false, vec![]), "{what}: approved");
        set_gate(&r, &gate.id, "rejected");
        assert_eq!(mark(&r, &it.id), (false, vec![]), "{what}: rejected");
        assert_eq!(get(&r, &it.id).rev, rev, "{what}: a gate moved the revision");
    }
}

#[test]
fn a_pending_gate_of_a_luot_giao_that_is_not_in_the_chain_marks_nothing() {
    let r = rig("gates-out");
    let a = viec(&r);
    let loose = root_at(&r, &t(1));
    before_run_gate(&r, &loose);
    linked(&r, &a.id, &t(2));
    assert_eq!(mark(&r, &a.id), (false, vec![]));
    // once linked, its gate is in the chain
    link(&r, &a.id, &loose).unwrap();
    assert_eq!(mark(&r, &a.id), (true, vec![ItemNeed::GatePending]));
    unlink(&r, &loose).unwrap();
    assert_eq!(mark(&r, &a.id), (false, vec![]));
}

// ================= AC3 =================

#[test]
fn the_newest_root_failing_marks_the_viec_and_a_newer_success_or_a_running_run_does_not() {
    let r = rig("failed");
    // each way of failing, alone on its own Việc
    type Way = Box<dyn Fn(&Rig, &str)>;
    let ways: [(&str, Way); 3] = [
        ("failed", Box::new(|r: &Rig, task: &str| drop(ended_by_host(r, task, Some(RunOutcome::Failed), Some(0.1))))),
        ("limit reached", Box::new(|r: &Rig, task: &str| drop(ended_by_host(r, task, Some(RunOutcome::LimitReached), Some(0.1))))),
        ("lost", Box::new(|r: &Rig, task: &str| drop(lost_by_host(r, task, Some(0.1))))),
    ];
    for (name, fail) in &ways {
        let it = viec(&r);
        let root = linked(&r, &it.id, &t(10));
        assert_eq!(mark(&r, &it.id), (false, vec![]), "{name}: before the run");
        fail(&r, &root);
        assert_eq!(task_state(&r, &root), TaskObserved::Failed, "precondition: the host reads a {name} run as a failed Lượt giao");
        assert_eq!(mark(&r, &it.id), (true, vec![ItemNeed::Failed]), "{name}");
        // a newer Lượt giao that succeeded: the older failure no longer counts
        let newer = linked(&r, &it.id, &t(20));
        assert_eq!(mark(&r, &it.id), (false, vec![]), "{name}: a newer Lượt giao that has not run");
        ended_by_host(&r, &newer, Some(RunOutcome::Succeeded), Some(0.2));
        assert_eq!(task_state(&r, &newer), TaskObserved::Succeeded);
        assert_eq!(mark(&r, &it.id), (false, vec![]), "{name}: a newer success");
        // the newest fails again
        let newest = linked(&r, &it.id, &t(30));
        ended_by_host(&r, &newest, Some(RunOutcome::Failed), None);
        assert_eq!(mark(&r, &it.id), (true, vec![ItemNeed::Failed]), "{name}: the newest failed");
        // the newest is going: its state is running, the older failures do not count
        let going = linked(&r, &it.id, &t(40));
        let e = go(&r, &going);
        running(&r, &e, Some(0.1), Some(RunPhase::Running));
        r.t.update_execution(&e, &ExecutionPatch { observed: Some(ExecutionObserved::Running), ..Default::default() }, "execution.running").unwrap();
        assert_eq!(task_state(&r, &going), TaskObserved::Running);
        assert_eq!(mark(&r, &it.id), (false, vec![]), "{name}: the newest is running");
    }
}

#[test]
fn a_failed_run_of_a_workflow_marks_the_viec_only_when_the_run_itself_failed() {
    let r = rig("failed-run");
    let it = viec(&r);
    let root = linked(&r, &it.id, &t(1));
    seed_run(&r, "run-1", &root, "running", "Flow", &t(1));
    let step = run_step(&r, "run-1", "a");
    ended(&r, &step, Some(RunOutcome::Failed), None);
    assert_eq!(mark(&r, &it.id), (false, vec![]), "a step failed but the run is still running");
    run_state(&r, "run-1", "failed");
    assert_eq!(mark(&r, &it.id), (true, vec![ItemNeed::Failed]), "the run failed");
    run_state(&r, "run-1", "done");
    assert_eq!(mark(&r, &it.id), (false, vec![]), "the run is done");
    run_state(&r, "run-1", "cancelled");
    assert_eq!(mark(&r, &it.id), (false, vec![]), "the run was cancelled");
    // the newest root is the run's: a newer plain Lượt giao takes over from a failed run
    run_state(&r, "run-1", "failed");
    let newer = linked(&r, &it.id, &t(2));
    assert_eq!(mark(&r, &it.id), (false, vec![]), "a newer Lượt giao that has not run");
    let c = card(&r, &it.id);
    assert_eq!(c.newest.as_ref().map(|n| n.task.as_str()), Some(newer.as_str()));
}

// ================= AC4 =================

#[test]
fn a_waiting_run_marks_the_viec_and_running_idle_starting_or_ended_do_not() {
    let r = rig("waiting");
    for p in [Place::Direct, Place::PlanStep, Place::RunStep] {
        let what = format!("{p:?}");
        let it = viec(&r);
        let (task, _) = place(&r, &it.id, p);
        let none = (false, vec![]);
        // running, phase running
        let e1 = go(&r, &task);
        running(&r, &e1, Some(0.1), Some(RunPhase::Running));
        assert_eq!(mark(&r, &it.id), none, "{what}: running");
        end(&r, &e1, Some(RunOutcome::Succeeded), Some(0.1));
        // running, phase idle
        let e2 = go(&r, &task);
        running(&r, &e2, None, Some(RunPhase::Idle));
        assert_eq!(mark(&r, &it.id), none, "{what}: idle");
        end(&r, &e2, Some(RunOutcome::Succeeded), None);
        // still starting, with a stale phase of waiting
        let e3 = go(&r, &task);
        assert_eq!(q(&r, "UPDATE executions SET run_phase = 'waiting' WHERE id = ?1", params![e3]), 1);
        assert_eq!(observed(&r, &e3), "starting");
        assert_eq!(mark(&r, &it.id), none, "{what}: starting");
        // running and waiting for a person
        running(&r, &e3, None, Some(RunPhase::Waiting));
        assert_eq!(mark(&r, &it.id), (true, vec![ItemNeed::Waiting]), "{what}: waiting");
        // ended, with a phase of waiting left in the row
        end(&r, &e3, Some(RunOutcome::Succeeded), None);
        assert_eq!(q(&r, "UPDATE executions SET run_phase = 'waiting' WHERE id = ?1", params![e3]), 1);
        assert_eq!(observed(&r, &e3), "exited");
        assert_eq!(mark(&r, &it.id), none, "{what}: ended");
    }
}

// ================= AC5 =================

#[test]
fn only_a_proposed_plan_marks_the_viec() {
    let r = rig("plans");
    let it = viec(&r);
    let root = linked(&r, &it.id, &t(1));
    let plan = r.t.store.plan_create(&root, None, &steps(&["a", "b"], "A step")).unwrap();
    assert_eq!(plan.state, PlanState::Proposed);
    assert_eq!(mark(&r, &it.id), (true, vec![ItemNeed::PlanProposed]), "proposed");
    for state in ["approved", "running", "done", "failed", "cancelled"] {
        plan_state(&r, &plan.id, state);
        assert_eq!(mark(&r, &it.id), (false, vec![]), "{state}");
    }
    // the mark is read every time, never kept
    plan_state(&r, &plan.id, "proposed");
    assert_eq!(mark(&r, &it.id), (true, vec![ItemNeed::PlanProposed]), "proposed again");
}

// ================= AC6 =================

#[test]
fn no_signal_or_a_closed_viec_gives_no_mark_and_blocked_changes_nothing() {
    let r = rig("quiet");
    let none = (false, vec![]);
    // the newest Lượt giao new, succeeded and cancelled, with no gate, Plan or waiting run
    let it = viec(&r);
    let root = linked(&r, &it.id, &t(1));
    assert_eq!(mark(&r, &it.id), none, "new");
    ended_by_host(&r, &root, Some(RunOutcome::Succeeded), Some(0.1));
    assert_eq!(task_state(&r, &root), TaskObserved::Succeeded);
    assert_eq!(mark(&r, &it.id), none, "succeeded");
    let it2 = viec(&r);
    let root2 = linked(&r, &it2.id, &t(1));
    assert_eq!(q(&r, "UPDATE tasks SET desired = 'cancelled', observed = 'cancelled' WHERE id = ?1", params![root2]), 1);
    assert_eq!(mark(&r, &it2.id), none, "cancelled");

    // a Việc that is closed or cancelled, with every signal at once: no mark, and the pending gate is still in the detail
    for closed in [true, false] {
        let v = viec(&r);
        let a = linked(&r, &v.id, &t(1));
        let gate = before_run_gate(&r, &a);
        let p = root_at(&r, &t(2));
        link(&r, &v.id, &p).unwrap();
        r.t.store.plan_create(&p, None, &steps(&["a"], "A step")).unwrap();
        let w = linked(&r, &v.id, &t(3));
        let e = go(&r, &w);
        running(&r, &e, None, Some(RunPhase::Waiting));
        assert_eq!(mark(&r, &v.id), (true, vec![ItemNeed::GatePending, ItemNeed::PlanProposed, ItemNeed::Waiting]), "open, every signal");
        end(&r, &e, Some(RunOutcome::Succeeded), None);
        let f = linked(&r, &v.id, &t(4));
        ended_by_host(&r, &f, Some(RunOutcome::Failed), None);
        assert_eq!(mark(&r, &v.id).1, vec![ItemNeed::GatePending, ItemNeed::PlanProposed, ItemNeed::Failed], "open, the newest failed");
        let after = if closed { close_now(&r, &v.id) } else { cancel_now(&r, &v.id) };
        assert_eq!(after.status, if closed { ItemStatus::Done } else { ItemStatus::Cancelled });
        assert_eq!(mark(&r, &v.id), none, "closed {closed}");
        assert!(detail(&r, &v.id).gates.iter().any(|g| g.id == gate.id && g.state == GateState::Pending), "the pending gate stays in the detail");
    }

    // blocked neither adds nor removes the mark
    let calm = viec(&r);
    linked(&r, &calm.id, &t(1));
    let noisy = viec(&r);
    let n = linked(&r, &noisy.id, &t(1));
    before_run_gate(&r, &n);
    for (v, want) in [(&calm, none.clone()), (&noisy, (true, vec![ItemNeed::GatePending]))] {
        let b = r.t.item_block(&ItemBlock { id: v.id.clone(), blocked: true, reason: Some("waiting for the vendor".into()) }, &r.desk).unwrap();
        assert!(b.blocked);
        assert_eq!(mark(&r, &v.id), want, "blocked");
        r.t.item_block(&ItemBlock { id: v.id.clone(), blocked: false, reason: None }, &r.desk).unwrap();
        assert_eq!(mark(&r, &v.id), want, "unblocked");
    }
}

#[test]
fn every_signal_at_once_lists_why_in_the_order_of_the_spec() {
    let r = rig("order");
    let it = viec(&r);
    let old = linked(&r, &it.id, &t(1));
    before_run_gate(&r, &old);
    r.t.store.plan_create(&old, None, &steps(&["a"], "A step")).unwrap();
    let e = go(&r, &old);
    running(&r, &e, None, Some(RunPhase::Waiting));
    let newest = linked(&r, &it.id, &t(2));
    ended_by_host(&r, &newest, Some(RunOutcome::Failed), None);
    assert_eq!(mark(&r, &it.id), (true, vec![ItemNeed::GatePending, ItemNeed::PlanProposed, ItemNeed::Failed, ItemNeed::Waiting]));
}

// ================= AC9 =================

/// A chain of a direct Lượt giao (2 lần chạy), a Plan of 2 steps (3 lần chạy) and a run of a workflow (4 lần chạy): all ended but the last,
/// which is going with 0.7 so far. Returns the Việc, the going lần chạy, the amounts at their ends (id, amount) and the sum of those.
fn mixed(r: &Rig) -> (WorkItem, String, Vec<(String, Option<f64>)>, f64) {
    let it = viec(r);
    let root1 = linked(r, &it.id, &t(10));
    let mut all = vec![];
    all.push((ended(r, &root1, Some(RunOutcome::Succeeded), Some(0.10)), Some(0.10)));
    all.push((ended(r, &root1, Some(RunOutcome::Cancelled), Some(0.25)), Some(0.25)));
    let plan = plan_for(r, &root1, &["a", "b"]);
    let (sa, sb) = (step_task(r, &plan.id, "a"), step_task(r, &plan.id, "b"));
    all.push((ended(r, &sa, Some(RunOutcome::Failed), Some(0.5)), Some(0.5)));
    all.push((ended(r, &sa, Some(RunOutcome::Succeeded), Some(0.75)), Some(0.75)));
    all.push((ended(r, &sb, Some(RunOutcome::LimitReached), Some(0.2)), Some(0.2)));
    let root2 = linked(r, &it.id, &t(20));
    seed_run(r, "run-mixed", &root2, "running", "Flow mixed", &t(20));
    let (q1, q2) = (run_step(r, "run-mixed", "a"), run_step(r, "run-mixed", "b"));
    all.push((ended(r, &q1, Some(RunOutcome::Succeeded), Some(2.5)), Some(2.5)));
    // a lần chạy a host start closed: it reported 0.05 before the host went down
    let lost = go(r, &q2);
    running(r, &lost, Some(0.05), None);
    r.t.store.execution_update(&lost, &ExecutionPatch { observed: Some(ExecutionObserved::Lost), ended_at: Some(now_iso()), ..Default::default() }).unwrap();
    all.push((lost, Some(0.05)));
    // one that reported no cost
    all.push((ended(r, &q2, Some(RunOutcome::Succeeded), None), None));
    // the one still going
    let going = go(r, &q1);
    running(r, &going, Some(0.7), Some(RunPhase::Running));
    let sum = all.iter().map(|(_, c)| c.unwrap_or(0.0)).sum();
    (it, going, all, sum)
}

#[test]
fn the_cost_of_a_mixed_chain_is_the_amounts_at_their_ends_plus_the_running_one() {
    let r = rig("mixed");
    let (it, going, all, ended_sum) = mixed(&r);
    near(ended_sum, 4.35, "the fixture's own sum");
    is_cost(&cost(&r, &it.id), 4.35 + 0.7, 9, 8, 0, "with one going");
    let d = detail(&r, &it.id);
    assert_eq!(d.runs.len(), 9);
    for (id, amount) in &all {
        let run = d.runs.iter().find(|x| &x.id == id).unwrap_or_else(|| panic!("run {id} is not listed"));
        assert_eq!(run.cost_usd, *amount, "the amount shown for {id}");
    }
    assert_eq!(d.runs.iter().find(|x| x.id == going).unwrap().cost_usd, Some(0.7));
    // the going one ends with 0.9: the total rises by its change since the read, and the count stays
    end(&r, &going, Some(RunOutcome::Succeeded), Some(0.9));
    is_cost(&cost(&r, &it.id), 4.35 + 0.9, 9, 8, 0, "after the last one ended");
    let d = detail(&r, &it.id);
    assert_eq!(d.runs.iter().find(|x| x.id == going).unwrap().cost_usd, Some(0.9));
}

// ================= AC9b =================

#[test]
fn a_run_ended_twice_counts_once() {
    let r = rig("twice");
    let it = viec(&r);
    let root = linked(&r, &it.id, &t(1));
    let e = ended(&r, &root, Some(RunOutcome::Succeeded), Some(1.25));
    is_cost(&cost(&r, &it.id), 1.25, 1, 1, 0, "first end");
    assert_eq!(count(&r, "SELECT COUNT(*) FROM item_costs", []), 1);
    // a repeated end write
    end(&r, &e, Some(RunOutcome::Succeeded), Some(1.25));
    is_cost(&cost(&r, &it.id), 1.25, 1, 1, 0, "the same end again");
    // a repeat that carries another amount, through the Tasks layer
    r.t.update_execution(&e, &ended_patch(Some(RunOutcome::Succeeded), Some(9.0)), "execution.exited").unwrap();
    is_cost(&cost(&r, &it.id), 1.25, 1, 1, 0, "an end written again with a new amount");
    // reconcile finds nothing open
    assert_eq!(r.t.reconcile(), 0);
    is_cost(&cost(&r, &it.id), 1.25, 1, 1, 0, "after reconcile");
    assert_eq!(count(&r, "SELECT COUNT(*) FROM item_costs", []), 1, "one record for one lần chạy");
}

#[test]
fn a_failed_end_write_counts_nothing_and_its_retry_once() {
    let r = rig("fail-count");
    let it = viec(&r);
    let root = linked(&r, &it.id, &t(1));
    let e = go(&r, &root);
    running(&r, &e, Some(0.5), None);
    is_cost(&cost(&r, &it.id), 0.5, 1, 1, 0, "going");
    assert_eq!(count(&r, "SELECT COUNT(*) FROM item_costs", []), 0, "a going lần chạy has no record");
    r.t.store.fail_count_for_tests(true);
    let failed = r.t.store.execution_update(&e, &ended_patch(Some(RunOutcome::Succeeded), Some(2.0)));
    r.t.store.fail_count_for_tests(false);
    assert!(failed.is_err(), "the end write must fail when its record cannot be written");
    assert_eq!(observed(&r, &e), "running", "the lần chạy stays running in the store");
    assert_eq!(count(&r, "SELECT COUNT(*) FROM item_costs", []), 0, "no record");
    is_cost(&cost(&r, &it.id), 0.5, 1, 1, 0, "the total is as it was (the amount 2.0 was not written either)");
    // the retry counts it once
    end(&r, &e, Some(RunOutcome::Succeeded), Some(2.0));
    is_cost(&cost(&r, &it.id), 2.0, 1, 1, 0, "the retry");
    assert_eq!(count(&r, "SELECT COUNT(*) FROM item_costs", []), 1);
    // a lần chạy whose end failed and is not retried is ended as lost by the next host start, and counted
    let e2 = go(&r, &root);
    running(&r, &e2, Some(0.4), None);
    r.t.store.fail_count_for_tests(true);
    let failed = r.t.store.execution_update(&e2, &ended_patch(Some(RunOutcome::Succeeded), Some(5.0)));
    r.t.store.fail_count_for_tests(false);
    assert!(failed.is_err());
    assert_eq!(r.t.reconcile(), 1);
    assert_eq!(observed(&r, &e2), "lost");
    is_cost(&cost(&r, &it.id), 2.4, 2, 2, 0, "after the next start ended it as lost");
    assert_eq!(count(&r, "SELECT COUNT(*) FROM item_costs", []), 2);
}

#[test]
fn a_run_given_again_or_resumed_is_a_new_count() {
    let r = rig("again");
    let it = viec(&r);
    let root = linked(&r, &it.id, &t(1));
    ended(&r, &root, Some(RunOutcome::Failed), Some(1.0));
    is_cost(&cost(&r, &it.id), 1.0, 1, 1, 0, "first");
    // given again: attempt 2
    ended(&r, &root, Some(RunOutcome::Succeeded), Some(2.0));
    is_cost(&cost(&r, &it.id), 3.0, 2, 2, 0, "given again");
    // a step of a run, resumed and then a fix round: each is a new lần chạy of the same step
    let root2 = linked(&r, &it.id, &t(2));
    seed_run(&r, "run-again", &root2, "failed", "Flow", &t(2));
    let step = run_step(&r, "run-again", "a");
    ended(&r, &step, Some(RunOutcome::Failed), Some(0.5));
    run_state(&r, "run-again", "running");
    ended(&r, &step, Some(RunOutcome::Succeeded), Some(0.25));
    ended(&r, &step, Some(RunOutcome::Succeeded), Some(0.125));
    is_cost(&cost(&r, &it.id), 3.875, 5, 5, 0, "resumed and a fix round");
    assert_eq!(count(&r, "SELECT COUNT(*) FROM item_costs", []), 5);
}

#[test]
fn a_late_cost_change_after_the_end_counts_nothing() {
    let r = rig("late");
    let it = viec(&r);
    let root = linked(&r, &it.id, &t(1));
    let e = ended(&r, &root, Some(RunOutcome::Succeeded), Some(1.5));
    let going = go(&r, &root);
    running(&r, &going, Some(0.4), None);
    is_cost(&cost(&r, &it.id), 1.9, 2, 2, 0, "before the change");
    // a product path drops a late event, so the test writes the row in SQL
    assert_eq!(q(&r, "UPDATE executions SET cost_usd = 99.0 WHERE id = ?1", params![e]), 1);
    is_cost(&cost(&r, &it.id), 1.9, 2, 2, 0, "the ended amount is the one at the end");
    let d = detail(&r, &it.id);
    assert_eq!(d.runs.iter().find(|x| x.id == e).unwrap().cost_usd, Some(1.5), "the detail shows the recorded amount, not the row");
    is_cost(&d.card.cost, 1.9, 2, 2, 0, "the detail's cost");
    // the one still going follows its row
    assert_eq!(q(&r, "UPDATE executions SET cost_usd = 0.9 WHERE id = ?1", params![going]), 1);
    is_cost(&cost(&r, &it.id), 2.4, 2, 2, 0, "a going lần chạy shows its cost so far");
}

#[test]
fn a_thousand_fractional_amounts_sum_within_1e9() {
    let r = rig("thousand");
    let it = viec(&r);
    let mut sum = 0.0;
    for k in 0..10u32 {
        let root = linked(&r, &it.id, &t(k));
        for j in 0..100u32 {
            let c = 0.01 * f64::from((k * 100 + j) % 37 + 1) + 0.001 * f64::from(j);
            ended(&r, &root, Some(RunOutcome::Succeeded), Some(c));
            sum += c;
        }
    }
    is_cost(&cost(&r, &it.id), sum, 1000, 1000, 0, "a thousand lần chạy");
}

#[test]
fn a_hostile_amount_counts_as_zero_and_the_total_stays_finite() {
    use rusqlite::types::Value;
    enum How {
        Patch(f64),
        Sql(Value),
    }
    let r = rig("hostile");
    // (name, how it is written, how many of them end, does the amount still count in costed)
    let cases: Vec<(&str, How, u32, bool)> = vec![
        ("negative", How::Patch(-1.0), 1, true),
        ("over the cap", How::Patch(10_000.5), 1, true),
        ("1e308 twice", How::Patch(1e308), 2, true),
        ("infinity", How::Sql(Value::Real(f64::INFINITY)), 1, true),
        ("text", How::Sql(Value::Text("not a number".into())), 1, true),
        // SQLite keeps a NaN as NULL, which reads as "no cost": the total is the thing held here
        ("nan", How::Sql(Value::Real(f64::NAN)), 1, false),
    ];
    for (name, how, n, costed) in cases {
        let it = viec(&r);
        let root = linked(&r, &it.id, &t(1));
        ended(&r, &root, Some(RunOutcome::Succeeded), Some(0.5));
        let mut hostile_ids = vec![];
        for _ in 0..n {
            let e = go(&r, &root);
            match &how {
                How::Patch(v) => end(&r, &e, Some(RunOutcome::Succeeded), Some(*v)),
                How::Sql(v) => {
                    running(&r, &e, None, None);
                    assert_eq!(q(&r, "UPDATE executions SET cost_usd = ?1 WHERE id = ?2", params![v, e]), 1);
                    end(&r, &e, Some(RunOutcome::Succeeded), None);
                }
            }
            hostile_ids.push(e);
        }
        let n = n as usize;
        let c = cost(&r, &it.id);
        near(c.usd, 0.5, &format!("{name}: the amount at the end counts 0"));
        assert_eq!(c.runs as usize, 1 + n, "{name}: runs");
        if costed {
            assert_eq!(c.costed as usize, 1 + n, "{name}: the runtime reported an amount, so it counts in costed");
        } else {
            assert_eq!(c.costed, 1, "{name}: a NaN counts 0 and is not in costed; only the first lần chạy reported an amount");
        }
        let v = serde_json::to_value(&c).unwrap();
        assert!(v["usd"].is_number(), "{name}: usd is {:?}, not a number", v["usd"]);
        let d = detail(&r, &it.id);
        near(d.card.cost.usd, 0.5, &format!("{name}: the detail"));
        assert!(serde_json::to_value(&d.card.cost).unwrap()["usd"].is_number(), "{name}: the detail's usd");
        if costed {
            for e in &hostile_ids {
                assert_eq!(d.runs.iter().find(|x| &x.id == e).unwrap().cost_usd, Some(0.0), "{name}: the amount shown for a hostile one is 0");
            }
        }
        // while going: counts 0 too, still counts as a run
        let e = go(&r, &root);
        match &how {
            How::Patch(v) => running(&r, &e, Some(*v), None),
            How::Sql(v) => {
                running(&r, &e, None, None);
                assert_eq!(q(&r, "UPDATE executions SET cost_usd = ?1 WHERE id = ?2", params![v, e]), 1);
            }
        }
        let c = cost(&r, &it.id);
        near(c.usd, 0.5, &format!("{name}: while going"));
        assert_eq!(c.runs as usize, 2 + n, "{name}: a going one counts in runs");
        assert!(serde_json::to_value(&c).unwrap()["usd"].is_number(), "{name}: usd while going");
        near(detail(&r, &it.id).card.cost.usd, 0.5, &format!("{name}: the detail while going"));
        end(&r, &e, Some(RunOutcome::Succeeded), None);
        near(cost(&r, &it.id).usd, 0.5, &format!("{name}: after the going one ended"));
    }
}

// ================= AC9c =================

#[test]
fn every_kind_of_end_is_counted_and_costed_only_with_a_cost() {
    let r = rig("kinds");
    // (name, outcome, cost, terminal)
    let cases: [(&str, Option<RunOutcome>, Option<f64>, bool); 6] = [
        ("succeeded", Some(RunOutcome::Succeeded), Some(0.5), false),
        ("failed", Some(RunOutcome::Failed), Some(0.25), false),
        ("cancelled", Some(RunOutcome::Cancelled), Some(0.125), false),
        ("limit reached", Some(RunOutcome::LimitReached), Some(1.0), false),
        ("succeeded with no cost", Some(RunOutcome::Succeeded), None, false),
        ("a terminal session with no cost", None, None, true),
    ];
    for (name, outcome, amount, terminal) in cases {
        let it = viec(&r);
        let root = linked(&r, &it.id, &t(1));
        let e = if terminal {
            r.t.store.execution_create_with(&root, "sess-q1", "terminal", RunMode::Terminal, None).unwrap().id
        } else {
            go(&r, &root)
        };
        assert_eq!(count(&r, "SELECT COUNT(*) FROM item_costs WHERE execution_id = ?1", params![e]), 0, "{name}: no record before the end");
        end(&r, &e, outcome, amount);
        assert_eq!(count(&r, "SELECT COUNT(*) FROM item_costs WHERE execution_id = ?1", params![e]), 1, "{name}: one record at the end");
        is_cost(&cost(&r, &it.id), amount.unwrap_or(0.0), 1, u32::from(amount.is_some()), 0, name);
    }
    // lost: closed by reconcile at a host start
    let it = viec(&r);
    let root = linked(&r, &it.id, &t(1));
    let e = go(&r, &root);
    running(&r, &e, Some(0.3), None);
    assert_eq!(count(&r, "SELECT COUNT(*) FROM item_costs WHERE execution_id = ?1", params![e]), 0);
    assert_eq!(r.t.reconcile(), 1);
    assert_eq!(observed(&r, &e), "lost");
    assert_eq!(count(&r, "SELECT COUNT(*) FROM item_costs WHERE execution_id = ?1", params![e]), 1, "lost: one record");
    is_cost(&cost(&r, &it.id), 0.3, 1, 1, 0, "lost");
    // a lost one that reported nothing
    let it2 = viec(&r);
    let root2 = linked(&r, &it2.id, &t(1));
    go(&r, &root2);
    assert_eq!(r.t.reconcile(), 1);
    is_cost(&cost(&r, &it2.id), 0.0, 1, 0, 0, "lost with no cost");
}

// ================= AC10 =================

#[test]
fn a_link_counts_the_ended_runs_once_and_an_unlink_takes_them_off() {
    let r = rig("link");
    let (a, b, c) = (viec(&r), viec(&r), viec(&r));
    let task = root_at(&r, &t(1));
    ended(&r, &task, Some(RunOutcome::Succeeded), Some(1.0));
    ended(&r, &task, Some(RunOutcome::Failed), Some(2.5));
    ended(&r, &task, Some(RunOutcome::Succeeded), None);
    // unlinked: on no Việc, but recorded
    for v in [&a, &b, &c] {
        is_cost(&cost(&r, &v.id), 0.0, 0, 0, 0, "unlinked");
    }
    assert_eq!(count(&r, "SELECT COUNT(*) FROM item_costs", []), 3, "every lần chạy is recorded, linked or not");
    link(&r, &a.id, &task).unwrap();
    is_cost(&cost(&r, &a.id), 3.5, 3, 2, 0, "linked to A");
    // a repeated link and a refused one count nothing twice
    let _ = link(&r, &a.id, &task);
    is_cost(&cost(&r, &a.id), 3.5, 3, 2, 0, "linked to A again");
    assert!(link(&r, &b.id, &task).is_err(), "a Lượt giao linked elsewhere is refused");
    is_cost(&cost(&r, &a.id), 3.5, 3, 2, 0, "A after the refused link");
    is_cost(&cost(&r, &b.id), 0.0, 0, 0, 0, "B after the refused link");
    // a lần chạy that ends while linked counts at once
    ended(&r, &task, Some(RunOutcome::Succeeded), Some(0.5));
    is_cost(&cost(&r, &a.id), 4.0, 4, 3, 0, "a new lần chạy while linked");
    // unlink: those amounts leave, nothing else changes
    let (status, rev) = (get(&r, &a.id).status, get(&r, &a.id).rev);
    unlink(&r, &task).unwrap();
    is_cost(&cost(&r, &a.id), 0.0, 0, 0, 0, "unlinked from A");
    let after = get(&r, &a.id);
    assert_eq!((after.status, after.rev), (status, rev), "an unlink moves no status or revision");
    assert_eq!(count(&r, "SELECT COUNT(*) FROM item_costs", []), 4, "the records exist throughout");
    // a link to another Việc gives them to that one once
    link(&r, &b.id, &task).unwrap();
    is_cost(&cost(&r, &b.id), 4.0, 4, 3, 0, "linked to B");
    is_cost(&cost(&r, &a.id), 0.0, 0, 0, 0, "A stays empty");
    is_cost(&cost(&r, &c.id), 0.0, 0, 0, 0, "C never changes");
    assert_eq!(count(&r, "SELECT COUNT(*) FROM item_costs", []), 4);
    unlink(&r, &task).unwrap();
    link(&r, &a.id, &task).unwrap();
    is_cost(&cost(&r, &a.id), 4.0, 4, 3, 0, "and back to A");
    is_cost(&cost(&r, &b.id), 0.0, 0, 0, 0, "B after it left");
}

/// How a run is taken out of the store.
#[derive(Clone, Copy, Debug)]
enum Removal {
    Delete,
    Prune,
}

struct Orphan {
    a: String,
    /// The Plan-step Lượt giao that the deletion leaves on its own.
    step: String,
}

/// Việc A holds a plain Lượt giao (2.0), the root of a run (0.5), a step of the run (1.0) and a Plan on the run's root with one step (4.0).
/// Then the run is removed, by `how`; the Plan-step Lượt giao is kept by the deletion, with its Plan cleared.
fn orphaned(r: &Rig, how: Removal) -> Orphan {
    let a = viec(r);
    let plain = linked(r, &a.id, &t(1));
    ended(r, &plain, Some(RunOutcome::Succeeded), Some(2.0));
    let root = linked(r, &a.id, &t(2));
    seed_run(r, "run-orphan", &root, "done", "Flow orphan", &t(2));
    ended(r, &root, Some(RunOutcome::Succeeded), Some(0.5));
    let q1 = run_step(r, "run-orphan", "a");
    ended(r, &q1, Some(RunOutcome::Succeeded), Some(1.0));
    let plan = plan_for(r, &root, &["a"]);
    let step = step_task(r, &plan.id, "a");
    ended(r, &step, Some(RunOutcome::Succeeded), Some(4.0));
    is_cost(&cost(r, &a.id), 7.5, 4, 4, 0, "before the run is removed");
    match how {
        Removal::Delete => r.t.wfrun_delete("run-orphan").unwrap(),
        Removal::Prune => assert_eq!(r.t.store.wfruns_prune(0).unwrap(), 1),
    }
    assert_eq!(count(r, "SELECT COUNT(*) FROM tasks WHERE id = ?1", params![root]), 0, "the root of the run is gone");
    assert_eq!(count(r, "SELECT COUNT(*) FROM tasks WHERE id = ?1", params![step]), 1, "a Plan-step Lượt giao is kept");
    assert_eq!(count(r, "SELECT COUNT(*) FROM plans WHERE task_id = ?1", params![root]), 0);
    assert_eq!(count(r, "SELECT COUNT(*) FROM tasks WHERE id = ?1 AND work_item_id IS NULL", params![step]), 1, "the kept step is linked to no Việc");
    Orphan { a: a.id, step }
}

#[test]
fn an_orphaned_step_linked_to_another_viec_leaves_its_counted_runs_on_the_first() {
    let r = rig("orphan-b");
    let o = orphaned(&r, Removal::Delete);
    let a = &o.a;
    is_cost(&cost(&r, a), 7.5, 4, 4, 3, "A after the run was deleted");
    let b = viec(&r);
    link(&r, &b.id, &o.step).unwrap();
    is_cost(&cost(&r, a), 7.5, 4, 4, 3, "A after the step is linked to B");
    is_cost(&cost(&r, &b.id), 0.0, 0, 0, 0, "B counts none of what was counted before");
    // only a lần chạy that ends after the link counts on B
    ended(&r, &o.step, Some(RunOutcome::Succeeded), Some(0.25));
    is_cost(&cost(&r, &b.id), 0.25, 1, 1, 0, "B counts its own");
    is_cost(&cost(&r, a), 7.5, 4, 4, 3, "A after B's new lần chạy");
    // an unlink from B takes only those
    unlink(&r, &o.step).unwrap();
    is_cost(&cost(&r, &b.id), 0.0, 0, 0, 0, "B after the unlink");
    is_cost(&cost(&r, a), 7.5, 4, 4, 3, "A after the unlink");
    let d = detail(&r, a);
    near(d.card.cost.pruned_usd.unwrap_or(f64::NAN), 5.5, "A's prunedUsd");
}

#[test]
fn an_orphaned_step_linked_back_to_its_viec_and_unlinked_leaves_the_old_cost() {
    let r = rig("orphan-a");
    let o = orphaned(&r, Removal::Delete);
    let a = &o.a;
    // back to the same Việc and off again
    link(&r, a, &o.step).unwrap();
    is_cost(&cost(&r, a), 7.5, 4, 4, 2, "A with the step linked back: the step is in the chain again, so only the root and the run step are pruned");
    unlink(&r, &o.step).unwrap();
    is_cost(&cost(&r, a), 7.5, 4, 4, 3, "A after the unlink: as it was");
    // then to B: B gets none of A's records
    let b = viec(&r);
    link(&r, &b.id, &o.step).unwrap();
    is_cost(&cost(&r, &b.id), 0.0, 0, 0, 0, "B gets none of A's records");
    is_cost(&cost(&r, a), 7.5, 4, 4, 3, "A is untouched by the link to B");
    ended(&r, &o.step, Some(RunOutcome::Failed), Some(0.75));
    is_cost(&cost(&r, &b.id), 0.75, 1, 1, 0, "only the new lần chạy counts on B");
    unlink(&r, &o.step).unwrap();
    is_cost(&cost(&r, &b.id), 0.0, 0, 0, 0, "B after the unlink");
    is_cost(&cost(&r, a), 7.5, 4, 4, 3, "A at the end");
}

// ================= AC11 =================

#[test]
fn a_deleted_or_pruned_run_keeps_its_cost_on_the_viec_and_counts_as_pruned() {
    for how in [Removal::Delete, Removal::Prune] {
        let r = rig(&format!("pruned-{how:?}"));
        let a = viec(&r);
        let plain = linked(&r, &a.id, &t(1));
        ended(&r, &plain, Some(RunOutcome::Succeeded), Some(2.0));
        let root = linked(&r, &a.id, &t(2));
        seed_run(&r, "run-p", &root, "done", "Flow p", &t(2));
        ended(&r, &root, Some(RunOutcome::Failed), Some(0.5));
        let q1 = run_step(&r, "run-p", "a");
        ended(&r, &q1, Some(RunOutcome::Succeeded), Some(1.0));
        let plan = plan_for(&r, &root, &["a"]);
        let step = step_task(&r, &plan.id, "a");
        ended(&r, &step, Some(RunOutcome::Succeeded), None);
        let before = get(&r, &a.id);
        is_cost(&cost(&r, &a.id), 3.5, 4, 3, 0, &format!("{how:?}: before"));
        match how {
            Removal::Delete => r.t.wfrun_delete("run-p").unwrap(),
            Removal::Prune => assert_eq!(r.t.store.wfruns_prune(0).unwrap(), 1),
        }
        let what = format!("{how:?}");
        // usd, runs and costed as before; the three that left the chain count as pruned (the root, the run's step, the Plan's step)
        is_cost(&cost(&r, &a.id), 3.5, 4, 3, 3, &what);
        let d = detail(&r, &a.id);
        is_cost(&d.card.cost, 3.5, 4, 3, 3, &format!("{what}: the detail"));
        near(d.card.cost.pruned_usd.unwrap_or(f64::NAN), 1.5, &format!("{what}: prunedUsd"));
        // the lists no longer hold what was deleted; the plain Lượt giao is never deleted
        assert_eq!(d.tasks.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), vec![plain.as_str()], "{what}: tasks");
        assert_eq!(d.runs.len(), 1, "{what}: runs");
        assert!(d.plans.is_empty() && d.wfruns.is_empty(), "{what}");
        assert_eq!(d.card.linked, 1, "{what}");
        assert_eq!(get(&r, &a.id), before, "{what}: the status, the revision and the times are as before");
        // pruned is the sum over records no longer in the chain, so the amounts add up
        let listed: f64 = d.runs.iter().map(|x| x.cost_usd.unwrap_or(0.0)).sum();
        near(d.card.cost.usd, listed + d.card.cost.pruned_usd.unwrap_or(f64::NAN), &format!("{what}: listed plus pruned"));
        assert_eq!(count(&r, "SELECT COUNT(*) FROM item_costs", []), 4, "{what}: no record was deleted");
    }
}

#[test]
fn a_run_deleted_while_unlinked_changes_no_total() {
    let r = rig("pruned-unlinked");
    let a = viec(&r);
    let mine = linked(&r, &a.id, &t(1));
    ended(&r, &mine, Some(RunOutcome::Succeeded), Some(1.0));
    let loose = root_at(&r, &t(2));
    seed_run(&r, "run-loose", &loose, "done", "Flow loose", &t(2));
    ended(&r, &loose, Some(RunOutcome::Succeeded), Some(9.0));
    r.t.wfrun_delete("run-loose").unwrap();
    is_cost(&cost(&r, &a.id), 1.0, 1, 1, 0, "A after a loose run was deleted");
}

// ================= AC12 =================

/// The detail's cost is the card's, and its `usd` is the listed lần chạy plus `prunedUsd`.
fn same_cost(r: &Rig, item: &str, what: &str) {
    let c = card(r, item).cost;
    let d = detail(r, item);
    assert!(d.cut.is_empty(), "{what}: a list was cut");
    near(d.card.cost.usd, c.usd, &format!("{what}: card and detail"));
    assert_eq!((d.card.cost.runs, d.card.cost.costed, d.card.cost.pruned), (c.runs, c.costed, c.pruned), "{what}");
    let pruned = d.card.cost.pruned_usd.unwrap_or_else(|| panic!("{what}: the detail has no prunedUsd"));
    let listed: f64 = d.runs.iter().map(|x| x.cost_usd.unwrap_or(0.0)).sum();
    near(d.card.cost.usd, listed + pruned, &format!("{what}: the listed lần chạy plus prunedUsd"));
}

#[test]
fn the_detail_cost_equals_the_card_and_the_listed_runs_plus_pruned() {
    let r = rig("same-cost");
    let (it, _going, all, _) = mixed(&r);
    same_cost(&r, &it.id, "a mixed chain");
    // after a late change of a cost_usd in SQL
    let (e, _) = &all[0];
    assert_eq!(q(&r, "UPDATE executions SET cost_usd = 123.0 WHERE id = ?1", params![e]), 1);
    same_cost(&r, &it.id, "after a late change in SQL");
    is_cost(&cost(&r, &it.id), 4.35 + 0.7, 9, 8, 0, "and the total did not move");
    // after a run was deleted
    let o = orphaned(&r, Removal::Delete);
    same_cost(&r, &o.a, "after the run was deleted");
    // Việc B after the orphaned step was linked to it
    let b = viec(&r);
    link(&r, &b.id, &o.step).unwrap();
    same_cost(&r, &b.id, "B right after the link");
    let e = ended(&r, &o.step, Some(RunOutcome::Succeeded), Some(0.25));
    same_cost(&r, &b.id, "B with a new lần chạy");
    let d = detail(&r, &b.id);
    assert_eq!(d.runs.len(), 2, "both lần chạy of the step still exist and are listed");
    assert_eq!(d.runs.iter().find(|x| x.id == e).unwrap().cost_usd, Some(0.25));
    assert!(d.runs.iter().filter(|x| x.id != e).all(|x| x.cost_usd.is_none()), "an amount that stays on A is not shown on B");
    assert_eq!(q(&r, "UPDATE executions SET cost_usd = 50.0 WHERE id = ?1", params![e]), 1);
    same_cost(&r, &b.id, "B after a late change");
    near(cost(&r, &b.id).usd, 0.25, "B's total");
}

// ================= AC14 =================

#[test]
fn the_detail_holds_exactly_the_chain_of_the_viec() {
    let r = rig("chain");
    let (a, b) = (viec(&r), viec(&r));
    let root1 = linked(&r, &a.id, &t(10));
    let root2 = linked(&r, &a.id, &t(20));
    // root1: a run and a Plan of two steps, one of them with a gate
    let e1 = ended(&r, &root1, Some(RunOutcome::Succeeded), Some(0.1));
    let plan = r.t.store.plan_create(&root1, None, &[Step::new("a", "Step a", "p", vec![], false), Step::new("b", "Step b", "p", vec!["a".into()], true)]).unwrap();
    plan_state(&r, &plan.id, "approved");
    let (sa, sb) = (step_task(&r, &plan.id, "a"), step_task(&r, &plan.id, "b"));
    let ea = ended(&r, &sa, Some(RunOutcome::Succeeded), Some(0.2));
    let eb = ended(&r, &sb, Some(RunOutcome::Succeeded), Some(0.3));
    let g_step = before_run_gate(&r, &sb);
    // root2: a run of a workflow with a stage gate and a push gate
    seed_run(&r, "run-2", &root2, "done", "Flow two", &t(20));
    let step = run_step(&r, "run-2", "a");
    let eq = ended(&r, &step, Some(RunOutcome::Succeeded), Some(0.4));
    let e2 = ended(&r, &root2, Some(RunOutcome::Succeeded), Some(0.5));
    let g_stage = stage_gate(&r, &root2, "run-2", "s1", None);
    set_gate(&r, &g_stage.id, "approved");
    let url = "https://example.com/o/r/pull/9";
    let push = PushGate { branch: "feat/x".into(), url: Some(url.into()), pushed: Some("abc123".into()), ..Default::default() };
    let g_push = stage_gate(&r, &root2, "run-2", "s-push", Some(push));
    set_gate(&r, &g_push.id, "approved");
    // what is not in the chain: a loose Lượt giao with everything, and another Việc's chain
    let loose = root_at(&r, &t(30));
    let e_loose = ended(&r, &loose, Some(RunOutcome::Failed), Some(7.0));
    let g_loose = before_run_gate(&r, &loose);
    let p_loose = r.t.store.plan_create(&loose, None, &steps(&["z"], "Loose step")).unwrap();
    seed_run(&r, "run-loose", &loose, "failed", "Flow loose", &t(30));
    let other = linked(&r, &b.id, &t(40));
    let e_other = ended(&r, &other, Some(RunOutcome::Succeeded), Some(8.0));
    let g_other = before_run_gate(&r, &other);

    let d = detail(&r, &a.id);
    // Lượt giao: the linked roots, newest first
    assert_eq!(d.tasks.iter().map(|x| x.id.clone()).collect::<Vec<_>>(), vec![root2.clone(), root1.clone()]);
    // lần chạy: every one of the chain
    let mut runs: Vec<String> = d.runs.iter().map(|x| x.id.clone()).collect();
    runs.sort();
    let mut want = vec![e1, ea, eb, eq, e2];
    want.sort();
    assert_eq!(runs, want);
    // the Plan, with its steps
    assert_eq!(d.plans.len(), 1);
    let p = &d.plans[0];
    assert_eq!((p.id.as_str(), p.task.as_str(), p.state), (plan.id.as_str(), root1.as_str(), PlanState::Approved));
    assert_eq!(p.steps.iter().map(|s| (s.key.as_str(), s.gate, s.task.clone())).collect::<Vec<_>>(), vec![("a", false, Some(sa.clone())), ("b", true, Some(sb.clone()))]);
    assert!(!p.steps_cut);
    // gates
    let mut gates: Vec<String> = d.gates.iter().map(|g| g.id.clone()).collect();
    gates.sort();
    let mut want = vec![g_step.id.clone(), g_stage.id.clone(), g_push.id.clone()];
    want.sort();
    assert_eq!(gates, want);
    let pg = d.gates.iter().find(|g| g.id == g_push.id).unwrap();
    assert_eq!((pg.task.as_str(), pg.kind, pg.state), (root2.as_str(), GateKind::Stage, GateState::Approved));
    let cp = pg.push.as_ref().expect("a push gate shows its push part");
    assert_eq!((cp.branch.as_str(), cp.url.as_deref(), cp.pushing, cp.blocked.clone(), cp.error.clone()), ("feat/x", Some(url), false, None, None));
    assert!(d.gates.iter().filter(|g| g.id != g_push.id).all(|g| g.push.is_none()));
    // the run of a workflow, with its stage
    assert_eq!(d.wfruns.len(), 1);
    let w = &d.wfruns[0];
    assert_eq!((w.id.as_str(), w.name.as_str(), w.task.as_str(), w.state), ("run-2", "Flow two", root2.as_str(), crate::host_proto::RunState::Done));
    assert_eq!(w.stages.iter().map(|s| (s.id.as_str(), s.state)).collect::<Vec<_>>(), vec![("s1", StepState::Succeeded)]);
    // the pull request, the pointer to the diff
    assert_eq!(d.prs.iter().map(|x| (x.task.clone(), x.url.clone())).collect::<Vec<_>>(), vec![(Some(root2.clone()), url.to_string())]);
    assert_eq!(d.card.pr.as_deref(), Some(url));
    assert_eq!(d.diff_task.as_deref(), Some(root2.as_str()), "the newest linked root that has a folder");
    assert!(d.cut.is_empty());
    // nothing of the others
    let json = serde_json::to_string(&d).unwrap();
    for foreign in [loose.as_str(), e_loose.as_str(), g_loose.id.as_str(), p_loose.id.as_str(), "run-loose", other.as_str(), e_other.as_str(), g_other.id.as_str()] {
        assert!(!json.contains(foreign), "the detail holds {foreign}");
    }
    near(d.card.cost.usd, 0.1 + 0.2 + 0.3 + 0.4 + 0.5, "the cost of this chain only");
    let json = serde_json::to_string(&detail(&r, &b.id)).unwrap();
    assert!(json.contains(&other) && !json.contains(&root1) && !json.contains(&root2), "B holds its own chain only");
}

// ================= AC15 =================

#[test]
fn no_prompt_grant_result_session_or_push_text_reaches_a_read() {
    let r = rig("canary");
    let it = make(&r, Some(ItemStatus::Todo), "CANARYDESC the Việc's own text", "CANARYCRIT the criteria");
    let it = r.t.item_move_by(&ItemMove { id: it.id.clone(), to: ItemTarget::Doing, shown_status: it.status, shown_rev: it.rev }, &r.desk).unwrap();
    // a Lượt giao with a prompt and a grant, a lần chạy with a result, refused tools, sessions and dropped names
    let root = r.t.create(&NewTask { title: "A run".into(), prompt: "CANARYPROMPT".into(), cwd: r.repo.to_string_lossy().into_owned(), repo: None, legacy: None, grant: None }).unwrap().id;
    assert_eq!(q(&r, "UPDATE tasks SET grant_json = ?1, created_at = ?2 WHERE id = ?3", params![r#"{"deny":["CANARYGRANT"]}"#, t(1), root]), 1);
    link(&r, &it.id, &root).unwrap();
    let e = go(&r, &root);
    let p = ExecutionPatch {
        observed: Some(ExecutionObserved::Exited),
        outcome: Some(RunOutcome::Failed),
        failure: Some("it failed".into()),
        cost_usd: Some(0.5),
        result: Some("CANARYRESULT".into()),
        denied: Some(vec!["CANARYDENIED".into()]),
        claude_session: Some("CANARYCLAUDESESSION".into()),
        runtime_session: Some("CANARYRTSESSION".into()),
        ended_at: Some(now_iso()),
        ..Default::default()
    };
    assert!(r.t.store.execution_update(&e, &p).unwrap());
    assert_eq!(q(&r, "UPDATE executions SET env_dropped = '[\"CANARYENV\"]', fenced = 1 WHERE id = ?1", params![e]), 1);
    // a Plan whose step has a prompt, and a run of a workflow with a push gate that holds a title, a body, commits and paths
    let plan = r.t.store.plan_create(&root, None, &[Step::new("a", "Step a", "CANARYSTEPPROMPT", vec![], false)]).unwrap();
    let step = step_task(&r, &plan.id, "a");
    assert_eq!(q(&r, "UPDATE tasks SET prompt = 'CANARYSTEPTASKPROMPT' WHERE id = ?1", params![step]), 1);
    seed_run(&r, "run-c", &root, "running", "Flow c", &t(2));
    let push = PushGate {
        remote: "CANARYREMOTE".into(),
        branch: "feat/x".into(),
        title: "CANARYPUSHTITLE".into(),
        body: "CANARYPUSHBODY".into(),
        commits: vec![PushCommit { hash: "abc123".into(), subject: "CANARYCOMMIT".into(), author: "CANARYAUTHOR".into() }],
        paths: vec![PushPath { path: "CANARYPATH/a.rs".into(), committed: true, uncommitted: false, ci: false }],
        url: Some("https://example.com/o/r/pull/3".into()),
        ..Default::default()
    };
    let gate = stage_gate(&r, &root, "run-c", "s1", Some(push));
    set_gate(&r, &gate.id, "approved");

    let canaries = [
        "CANARYPROMPT",
        "CANARYGRANT",
        "CANARYRESULT",
        "CANARYDENIED",
        "CANARYCLAUDESESSION",
        "CANARYRTSESSION",
        "CANARYENV",
        "CANARYSTEPPROMPT",
        "CANARYSTEPTASKPROMPT",
        "CANARYREMOTE",
        "CANARYPUSHTITLE",
        "CANARYPUSHBODY",
        "CANARYCOMMIT",
        "CANARYAUTHOR",
        "CANARYPATH",
    ];
    let page = serde_json::to_string(&board(&r, ItemList::default())).unwrap();
    let ev = serde_json::to_string(&events(&r, &it.id, None, None)).unwrap();
    let d = serde_json::to_string(&detail(&r, &it.id)).unwrap();
    assert!(d.contains("\"https://example.com/o/r/pull/3\""), "the pull request address is shown: {d}");
    for c in canaries {
        assert!(!page.contains(c), "the card page holds {c}");
        assert!(!ev.contains(c), "the events page holds {c}");
        assert!(!d.contains(c), "the detail holds {c}");
    }
    // the Việc's own text is in the detail only
    for own in ["CANARYDESC", "CANARYCRIT"] {
        assert!(d.contains(own), "the detail holds the Việc's own {own}");
        assert!(!page.contains(own), "the card page holds {own}");
        assert!(!ev.contains(own), "the events page holds {own}");
    }
}

// ================= AC16 =================

struct Worst {
    item: String,
    first_root: String,
    newest_root: String,
    newest_run: String,
    newest_gate: String,
    newest_plan: String,
    newest_wfrun: String,
}

/// 50 + `extra` linked roots, 100 + `extra` lần chạy with 200-byte failures, 50 + `extra` gates, 10 + `extra` Plans of 50 steps and 20 + `extra`
/// runs of a workflow, with the longest texts a row may hold and times that sort by index. The newest of each is the last made.
fn worst_case(r: &Rig, extra: u32) -> Worst {
    let heavy = "\"".repeat(16 * KIB);
    let it = make(r, Some(ItemStatus::Todo), &heavy, &heavy);
    let it = r.t.item_move_by(&ItemMove { id: it.id.clone(), to: ItemTarget::Doing, shown_status: it.status, shown_rev: it.rev }, &r.desk).unwrap();
    let long = "x".repeat(200);
    let n = 50 + extra;
    let roots: Vec<String> = (0..n)
        .map(|i| {
            let id = root_titled(r, &long, &t(i));
            link(r, &it.id, &id).unwrap();
            id
        })
        .collect();
    let mut newest_run = String::new();
    for k in 0..100 + extra {
        let e = ended(r, &roots[(k % n) as usize], Some(RunOutcome::Failed), Some(0.01));
        assert_eq!(q(r, "UPDATE executions SET failure = ?1, started_at = ?2 WHERE id = ?3", params![long, t(k), e]), 1);
        newest_run = e;
    }
    let mut newest_gate = String::new();
    for (i, root) in roots.iter().enumerate() {
        let g = before_run_gate(r, root);
        assert_eq!(q(r, "UPDATE gates SET created_at = ?1 WHERE id = ?2", params![t(i as u32), g.id]), 1);
        newest_gate = g.id;
    }
    let mut newest_plan = String::new();
    let keys: Vec<String> = (0..50).map(|j| format!("step-{j}")).collect();
    let key_refs: Vec<&str> = keys.iter().map(String::as_str).collect();
    for (i, root) in roots.iter().enumerate().take((10 + extra) as usize) {
        let p = r.t.store.plan_create(root, None, &steps(&key_refs, &long)).unwrap();
        plan_state(r, &p.id, "approved");
        assert_eq!(q(r, "UPDATE plans SET created_at = ?1 WHERE id = ?2", params![t(i as u32), p.id]), 1);
        newest_plan = p.id;
    }
    let mut newest_wfrun = String::new();
    for (i, root) in roots.iter().enumerate().take((20 + extra) as usize) {
        let id = format!("run-w{i:03}");
        seed_run(r, &id, root, "done", &long, &t(i as u32));
        for s in 0..9 {
            q(r, "INSERT INTO wf_run_stages (run_id, stage, ord, name, state) VALUES (?1, ?2, ?3, 'Stage', 'succeeded')", params![id, format!("{}{s}", "s".repeat(60)), s + 1]);
        }
        newest_wfrun = id;
    }
    Worst { item: it.id, first_root: roots[0].clone(), newest_root: roots[(n - 1) as usize].clone(), newest_run, newest_gate, newest_plan, newest_wfrun }
}

#[test]
fn a_worst_case_detail_fits_512_kib_and_names_what_was_cut() {
    let r = rig("worst");
    let w = worst_case(&r, 0);
    let d = detail(&r, &w.item);
    let size = serde_json::to_vec(&d).unwrap().len();
    assert!(size <= 512 * KIB, "the detail is {size} bytes");
    assert!(size < 1024 * KIB, "the detail does not fit a frame");
    // a list is named in `cut` exactly when it holds fewer rows than the chain has, and its newest row is kept
    let lists: [(&str, usize, usize, Option<&str>); 5] = [
        ("tasks", d.tasks.len(), 50, d.tasks.first().map(|x| x.id.as_str())),
        ("runs", d.runs.len(), 100, d.runs.first().map(|x| x.id.as_str())),
        ("plans", d.plans.len(), 10, d.plans.first().map(|x| x.id.as_str())),
        ("gates", d.gates.len(), 50, d.gates.first().map(|x| x.id.as_str())),
        ("wfruns", d.wfruns.len(), 20, d.wfruns.first().map(|x| x.id.as_str())),
    ];
    let newest = [&w.newest_root, &w.newest_run, &w.newest_plan, &w.newest_gate, &w.newest_wfrun];
    for (&(name, len, total, first), newest) in lists.iter().zip(newest) {
        assert_eq!(d.cut.iter().any(|c| c == name), len < total, "{name}: {len} of {total} rows, cut {:?}", d.cut);
        assert_eq!(first, Some(newest.as_str()), "{name}: the newest row is kept and first");
    }
    for c in &d.cut {
        assert!(["tasks", "runs", "plans", "gates", "wfruns", "prs"].contains(&c.as_str()), "an unknown name in cut: {c}");
    }
    // the item is whole
    assert_eq!(d.card.item.description.len(), 16 * KIB);
    assert_eq!(d.card.item.criteria.len(), 16 * KIB);
    for p in &d.plans {
        assert!(p.steps.len() <= 50);
        assert_eq!(p.steps_cut, p.steps.len() < 50);
    }
}

#[test]
fn a_list_over_its_cap_is_cut_from_the_oldest_end_and_named() {
    let r = rig("over-cap");
    let w = worst_case(&r, 2);
    let d = detail(&r, &w.item);
    let size = serde_json::to_vec(&d).unwrap().len();
    assert!(size <= 512 * KIB, "the detail is {size} bytes");
    assert!(d.tasks.len() <= 50 && d.runs.len() <= 100 && d.gates.len() <= 50 && d.plans.len() <= 10 && d.wfruns.len() <= 20, "a cap was passed");
    for name in ["tasks", "runs", "plans", "gates", "wfruns"] {
        assert!(d.cut.iter().any(|c| c == name), "{name} is over its cap and is not named in cut {:?}", d.cut);
    }
    assert_eq!(d.tasks.first().map(|x| x.id.as_str()), Some(w.newest_root.as_str()));
    assert!(d.tasks.iter().all(|x| x.id != w.first_root), "the oldest Lượt giao is the one cut");
    assert_eq!(d.runs.first().map(|x| x.id.as_str()), Some(w.newest_run.as_str()));
    assert_eq!(d.gates.first().map(|x| x.id.as_str()), Some(w.newest_gate.as_str()));
    assert_eq!(d.plans.first().map(|x| x.id.as_str()), Some(w.newest_plan.as_str()));
    assert_eq!(d.wfruns.first().map(|x| x.id.as_str()), Some(w.newest_wfrun.as_str()));
    // the card still counts the whole chain
    assert_eq!(d.card.linked, 52);
    assert_eq!(d.card.cost.runs, 102);
}

// ================= AC17 =================

#[test]
fn the_reads_open_no_folder_and_answer_with_the_folders_gone() {
    let r = rig("folders");
    let it = viec(&r);
    let root = linked(&r, &it.id, &t(1));
    ended(&r, &root, Some(RunOutcome::Succeeded), Some(0.5));
    let plan = plan_for(&r, &root, &["a"]);
    let step = step_task(&r, &plan.id, "a");
    ended(&r, &step, Some(RunOutcome::Failed), Some(0.25));
    std::fs::remove_dir_all(&r.repo).unwrap();
    let c = card(&r, &it.id);
    assert_eq!(c.item.repo_id, None, "no folder, no repo id");
    assert!(c.item.repo.is_some(), "the Việc still names its repo");
    is_cost(&c.cost, 0.75, 2, 2, 0, "the card");
    let d = detail(&r, &it.id);
    assert_eq!(d.card.item.repo_id, None);
    assert_eq!(d.diff_task.as_deref(), Some(root.as_str()), "the pointer still names the Lượt giao");
    assert_eq!(d.tasks.len(), 1);
    assert_eq!(d.runs.len(), 2);
    is_cost(&d.card.cost, 0.75, 2, 2, 0, "the detail");
}

// ================= AC19 =================

#[test]
fn the_events_read_pages_the_lines_of_one_viec_newest_first() {
    let r = rig("events");
    let (a, b) = (viec(&r), viec(&r));
    // the lines the Việc already has (its own item.* events carry its id as corr)
    let own = events(&r, &a.id, Some(200), None).events.len();
    assert!(own >= 1, "the Việc's own events");
    for n in 0..120u32 {
        r.log.append_linked(None, "task.test", json!({ "n": n }), Some(a.id.as_str()), None).unwrap();
        if n % 10 == 0 {
            // another Việc's line that holds this id somewhere other than corr
            r.log.append_linked(None, "task.test", json!({ "note": a.id, "n": 1000 + n }), Some(b.id.as_str()), None).unwrap();
        }
        if n % 25 == 0 {
            r.log.append(None, "misc.test", json!({ "ref": a.id })).unwrap();
        }
    }
    // everything of A, in one read
    let all = events(&r, &a.id, Some(200), None);
    assert_eq!(all.events.len(), own + 120, "every line of A and no other");
    assert_eq!(all.next, None);
    for e in &all.events {
        assert_eq!(e["corr"], json!(a.id), "a line of another Việc was returned: {e}");
        assert!(e["data"].get("note").is_none() && e["data"].get("ref").is_none());
    }
    let s = seqs(&all);
    assert!(s.windows(2).all(|w| w[0] > w[1]), "not newest first: {s:?}");
    assert_eq!(all.events[0]["data"]["n"], json!(119), "the newest line first");
    // pages of 50 cover each line once
    let mut got: Vec<u64> = vec![];
    let mut before = None;
    let mut pages = 0;
    loop {
        let p = events(&r, &a.id, Some(50), before);
        pages += 1;
        assert!(p.events.len() <= 50);
        got.extend(seqs(&p));
        match p.next {
            Some(n) => {
                assert_eq!(Some(n), got.last().copied(), "next is the seq of the oldest line of the page");
                before = Some(n);
            }
            None => break,
        }
        assert!(pages < 10, "it never ends");
    }
    assert_eq!(pages, 3, "three pages for about 120 lines");
    assert_eq!(got, s, "each line once, in order");
    // the default is 50, a limit of 0 is 1
    assert_eq!(events(&r, &a.id, None, None).events.len(), 50);
    assert_eq!(events(&r, &a.id, Some(0), None).events.len(), 1);
}

#[test]
fn the_events_read_clamps_a_limit_above_200_and_cuts_a_page_at_512_kib() {
    let r = rig("events-big");
    let a = viec(&r);
    for n in 0..250u32 {
        r.log.append_linked(None, "task.test", json!({ "n": n }), Some(a.id.as_str()), None).unwrap();
    }
    assert_eq!(events(&r, &a.id, Some(10_000), None).events.len(), 200, "a limit above 200 is 200");
    let c = viec(&r);
    let pad = "x".repeat(20_000);
    for n in 0..40u32 {
        r.log.append_linked(None, "task.test", json!({ "n": n, "pad": pad }), Some(c.id.as_str()), None).unwrap();
    }
    let first = events(&r, &c.id, Some(50), None);
    let bytes = serde_json::to_vec(&first.events).unwrap().len();
    assert!(bytes <= 512 * KIB, "the page is {bytes} bytes");
    assert!(first.events.len() < 40, "a page that would pass 512 KiB is cut ({} lines)", first.events.len());
    let next = first.next.expect("a cut page gives next");
    assert_eq!(Some(next), seqs(&first).last().copied());
    // following next covers every line once
    let mut got = seqs(&first);
    let mut before = Some(next);
    while let Some(b) = before {
        let p = events(&r, &c.id, Some(50), Some(b));
        got.extend(seqs(&p));
        before = p.next;
    }
    let mut sorted = got.clone();
    sorted.sort_unstable_by(|x, y| y.cmp(x));
    sorted.dedup();
    assert_eq!(sorted, got, "each line once, newest first");
}

// ================= AC23 =================

#[test]
fn the_three_reads_refuse_every_decider_but_an_accepted_desktop() {
    let r = rig("deciders");
    let it = viec(&r);
    linked(&r, &it.id, &t(1));
    let phone = r.t.store.phone_device_add("Pixel 7", "hash-q1").unwrap();
    let phone_by = format!("phone:{}", phone.id);
    let fp = r.desk.id().to_string();
    let bad: Vec<(String, String)> = [
        "rule:r-1",
        "extension:ext-1",
        "discord",
        "api:tok-1",
        "plan:pl-1",
        "monitor:m-1",
        "engine",
        "host",
        "phone:Pixel 7",
        "",
    ]
    .iter()
    .flat_map(|by| [(by.to_string(), fp.clone()), (by.to_string(), by.to_string()), (by.to_string(), String::new())])
    .chain([
        (phone_by.clone(), phone.id.clone()),
        ("desktop".to_string(), "dev-000000000000".to_string()),
        ("desktop".to_string(), String::new()),
        ("Desktop".to_string(), fp.clone()),
    ])
    .collect();
    // the Desktop that is accepted reads: the tests below would pass for a host that refuses everyone
    assert_eq!(r.t.item_board(&ItemList::default(), &r.desk).unwrap().cards.len(), 1);
    r.t.item_detail(&it.id, &r.desk).unwrap();
    r.t.item_events(&ItemEvents { item: it.id.clone(), limit: None, before: None }, &r.desk).unwrap();
    for (by, id) in &bad {
        let who = ItemDecider::raw(by, id);
        let e = r.t.item_board(&ItemList::default(), &who).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "board by {by:?} id {id:?}: {e:?}");
        for target in [it.id.as_str(), "wi-nope"] {
            let e = r.t.item_detail(target, &who).unwrap_err();
            assert_eq!(e.code, ErrorCode::Forbidden, "detail of {target} by {by:?} id {id:?}: {e:?}");
            let e = r.t.item_events(&ItemEvents { item: target.into(), limit: None, before: None }, &who).unwrap_err();
            assert_eq!(e.code, ErrorCode::Forbidden, "events of {target} by {by:?} id {id:?}: {e:?}");
        }
    }
}

// ================= AC27 =================

fn ids(p: &ItemBoardOk) -> Vec<String> {
    p.cards.iter().map(|c| c.item.id.clone()).collect()
}

#[test]
fn the_board_pages_450_viec_and_filters_like_item_list() {
    let r = rig("pages");
    let epic = r
        .t
        .item_create(
            &ItemCreate { title: "An epic".into(), item_type: ItemType::Epic, description: String::new(), criteria: String::new(), status: Some(ItemStatus::Todo), parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: None },
            &r.desk,
        )
        .unwrap();
    let mut made = vec![epic.id.clone()];
    for i in 0..449u32 {
        let new = ItemCreate {
            title: format!("Work {i}"),
            item_type: ItemType::Task,
            description: String::new(),
            criteria: String::new(),
            status: if i % 3 == 1 { None } else { Some(ItemStatus::Todo) },
            parent: (i % 3 == 2).then(|| epic.id.clone()),
            priority: None,
            labels: vec![],
            assignee: None,
            source: None,
            repo: None,
            assignee_target: None,
        };
        made.push(r.t.item_create(&new, &r.desk).unwrap().id);
    }
    assert_eq!(made.len(), 450);
    // the default page is 50
    let first = board(&r, ItemList::default());
    assert_eq!(first.cards.len(), 50);
    assert_eq!(ids(&first), r.t.item_list(&ItemList::default(), &r.desk).unwrap().iter().map(|x| x.id.clone()).collect::<Vec<_>>(), "the same Việc, in the same order, as item.list");
    // three pages of at most 200
    let mut seen: Vec<String> = vec![];
    let mut before = None;
    let mut sizes = vec![];
    loop {
        let p = board(&r, ItemList { limit: Some(200), before: before.clone(), ..Default::default() });
        sizes.push(p.cards.len());
        seen.extend(ids(&p));
        assert!(p.next.is_none(), "a page that was not cut has no next");
        match p.cards.last() {
            Some(last) if p.cards.len() == 200 => before = Some(last.item.id.clone()),
            _ => break,
        }
    }
    assert_eq!(sizes, vec![200, 200, 50]);
    let mut sorted = seen.clone();
    sorted.sort();
    sorted.dedup();
    assert_eq!(sorted.len(), 450, "each Việc once");
    let mut want = made.clone();
    want.sort();
    assert_eq!(sorted, want);
    assert_eq!(seen, {
        let mut all = vec![];
        let mut b: Option<String> = None;
        loop {
            let page = r.t.item_list(&ItemList { limit: Some(200), before: b.clone(), ..Default::default() }, &r.desk).unwrap();
            all.extend(page.iter().map(|x| x.id.clone()));
            if page.len() < 200 {
                break;
            }
            b = page.last().map(|x| x.id.clone());
        }
        all
    }, "the pages follow item.list's");
    // the filters work as in item.list
    for filter in [
        ItemList { status: Some(ItemStatus::Todo), limit: Some(200), ..Default::default() },
        ItemList { status: Some(ItemStatus::Backlog), limit: Some(200), ..Default::default() },
        ItemList { parent: Some(epic.id.clone()), limit: Some(200), ..Default::default() },
        ItemList { status: Some(ItemStatus::Done), limit: Some(200), ..Default::default() },
    ] {
        let board_ids = ids(&board(&r, filter.clone()));
        let list_ids: Vec<String> = r.t.item_list(&filter, &r.desk).unwrap().iter().map(|x| x.id.clone()).collect();
        assert_eq!(board_ids, list_ids, "filter {filter:?}");
    }
    assert_eq!(board(&r, ItemList { parent: Some(epic.id.clone()), limit: Some(200), ..Default::default() }).cards.len(), 149);
    assert_eq!(board(&r, ItemList { status: Some(ItemStatus::Backlog), limit: Some(200), ..Default::default() }).cards.len(), 150);
    assert!(board(&r, ItemList { status: Some(ItemStatus::Done), limit: Some(200), ..Default::default() }).cards.is_empty());
    // a limit above 200 is 200, one of 0 is 1
    assert_eq!(board(&r, ItemList { limit: Some(5000), ..Default::default() }).cards.len(), 200);
    assert_eq!(board(&r, ItemList { limit: Some(0), ..Default::default() }).cards.len(), 1);
}

#[test]
fn a_cut_board_page_gives_next_and_the_next_page_continues_without_a_gap() {
    let r = rig("cut-board");
    let long = "x".repeat(200);
    let labels: Vec<String> = (0..20).map(|i| format!("{i:02}{}", "l".repeat(38))).collect();
    let mut made = vec![];
    for i in 0..200u32 {
        let new = ItemCreate {
            title: long.clone(),
            item_type: ItemType::Task,
            description: String::new(),
            criteria: String::new(),
            status: Some(ItemStatus::Todo),
            parent: None,
            priority: None,
            labels: labels.clone(),
            assignee: Some("a".repeat(80)),
            source: Some(ItemSource { tracker: "jira".into(), key: format!("K-{i}"), url: Some(format!("https://example.com/{}", "a".repeat(380))) }),
            repo: Some(r.repo.to_string_lossy().into_owned()),
            assignee_target: None,
        };
        let it = r.t.item_create(&new, &r.desk).unwrap();
        let root = root_at(&r, &t(i));
        link(&r, &it.id, &root).unwrap();
        let e = go(&r, &root);
        end(&r, &e, Some(RunOutcome::Failed), Some(0.01));
        assert_eq!(q(&r, "UPDATE executions SET failure = ?1 WHERE id = ?2", params![long, e]), 1);
        made.push(it.id);
    }
    let first = board(&r, ItemList { limit: Some(200), ..Default::default() });
    let bytes = serde_json::to_vec(&first.cards).unwrap().len();
    assert!(bytes <= 512 * KIB, "the page is {bytes} bytes");
    assert!(first.cards.len() < 200, "a page that would pass 512 KiB is cut ({} cards)", first.cards.len());
    assert_eq!(first.next.as_deref(), first.cards.last().map(|c| c.item.id.as_str()), "next is the id of the last card");
    let mut seen = ids(&first);
    let mut before = first.next.clone();
    let mut pages = 1;
    while let Some(b) = before {
        let p = board(&r, ItemList { limit: Some(200), before: Some(b), ..Default::default() });
        seen.extend(ids(&p));
        before = p.next;
        pages += 1;
        assert!(pages < 20);
    }
    assert!(pages >= 2);
    let mut sorted = seen.clone();
    sorted.sort();
    sorted.dedup();
    assert_eq!(sorted.len(), 200, "each Việc once across the pages");
    assert_eq!(seen.len(), 200);
    made.sort();
    assert_eq!(sorted, made);
}
