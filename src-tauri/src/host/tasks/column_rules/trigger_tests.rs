//! V1-8 R1b: the trigger of column rules (docs/v1-8-column-rules-spec.md 12.6, 12.15), through the real path: the Desktop's `item.move`, the thread it
//! spawns, `column_rule_fire`, the start. The runtime is `Gated`: it answers `claude`, starts a step at once and then waits until a test finishes
//! it, so a run is "going" for exactly as long as the test says and no test reads the clock or the pace of a fake. A trigger's thread is joined by
//! `join_triggers()` (never a sleep); anything else that is asynchronous (a step starting, a run ending) is a condition wait.
//!
//! Every test has its own folder. A rule's runs run in `rig.repo`, a second git folder `rig.other` serves the cases of another repo.
use super::super::items::test_desktop;
use super::super::switch::Stopper;
use super::*;
use crate::host::audit::{KeyMode, KeySource, MemKeys};
use crate::host::runtime::claude::sandbox::{allow_unfenced_for_tests, reading_for_tests};
use crate::host::runtime::{AdapterCaps, Outcome, RunEvent, RunHandle, RunRequest, RunSink, RuntimeAdapter, RuntimeError};
use crate::host::store::RULE_REVOKED;
use crate::host::{NoObserver, RING_BYTES};

const TEMPLATE: &str = "TEMPLATE-TEXT fix the ticket";
const ANSWER: &str = r#"{"summary":"ok","findings":[],"trace":{}}"#;

type Held = Arc<Mutex<Vec<(RunRequest, Arc<dyn RunSink>)>>>;

/// The `claude` runtime of these tests: a step starts at once and ends when a test says (`finish`) or when it is cancelled.
struct Gated(Held);

struct Handle(Arc<dyn RunSink>);

impl RunHandle for Handle {
    fn cancel(&self) {
        // not on the caller's thread: it holds the host's list of runs, which the end of a step takes
        let sink = self.0.clone();
        std::thread::spawn(move || sink.event(RunEvent::Finished { outcome: Outcome::Cancelled, result: None, exit_code: None }));
    }
}

impl RuntimeAdapter for Gated {
    fn kind(&self) -> &'static str {
        "claude"
    }

    fn caps(&self) -> AdapterCaps {
        AdapterCaps { modes: vec![RunMode::Headless], resume: false, structured_usage: false, permission_rules: true, transcript: false }
    }

    fn start(&self, req: RunRequest, sink: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
        sink.event(RunEvent::Started { runtime_session: None, version: None });
        self.0.lock().unwrap().push((req, sink.clone()));
        Ok(Arc::new(Handle(sink)))
    }
}

struct Rig {
    t: Arc<Tasks>,
    log: Arc<EventLog>,
    keys: Arc<MemKeys>,
    d: std::path::PathBuf,
    repo: String,
    other: String,
    desk: ItemDecider,
    held: Held,
}

impl Drop for Rig {
    fn drop(&mut self) {
        reading_for_tests(&self.d, None, false);
        let _ = std::fs::remove_dir_all(&self.d);
    }
}

fn wait_for(what: &str, mut f: impl FnMut() -> bool) {
    let end = std::time::Instant::now() + std::time::Duration::from_secs(60);
    while !f() {
        assert!(std::time::Instant::now() < end, "gave up waiting for {what}");
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
}

fn git_folder(d: &std::path::Path, name: &str) -> String {
    let f = d.join(name);
    std::fs::create_dir_all(f.join(".git")).unwrap();
    std::fs::write(f.join(".git").join("config"), "").unwrap();
    crate::host::repoid::main_worktree(&f).unwrap()
}

fn stage(id: &str, step: &str) -> Stage {
    Stage { condition: None, checks: Default::default(), id: id.into(), name: id.into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, steps: vec![WorkflowStep { retry: None, id: step.into(), role: "qa".into(), task: "go".into() }], fix_loop: None, gate: String::new(), push: false }
}

/// The host over `d`, as a start of the app makes it: nothing of the key in memory.
fn boot(d: &std::path::Path, keys: &Arc<MemKeys>, held: &Held) -> (Arc<Tasks>, Arc<EventLog>) {
    let mut registry = crate::host::runtime::Registry::new();
    registry.register(Arc::new(Gated(held.clone())));
    let log = EventLog::open(&d.join("events"), 1).unwrap();
    let t = Tasks::with_registry(Store::open(d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)), registry);
    t.audit_source_for_tests(KeySource::Mem(keys.clone()));
    (t, log)
}

/// A host in a folder of its own, a usable key store, a Desktop key, the machine reading as able to fence, the workflow `wf-col` (one step) and `wf-two`
/// (two stages, one step each) over the role `qa`.
fn rig(name: &str) -> Rig {
    let d = std::env::temp_dir().join(format!("iketerm-column-trigger-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let held: Held = Arc::new(Mutex::new(vec![]));
    let keys = MemKeys::new();
    let (t, log) = boot(&d, &keys, &held);
    let desk = test_desktop(&d);
    let (repo, other) = (git_folder(&d, "repo"), git_folder(&d, "other"));
    // the machine is able to fence, whatever it really is: the same on every leg
    reading_for_tests(&d, Some(None), true);
    allow_unfenced_for_tests(&d);
    t.role_save(&Role { id: "qa".into(), name: "QA".into(), instruction: "You test.".into(), ..Default::default() }).unwrap();
    for (id, stages) in [("wf-col", vec![stage("s1", "a")]), ("wf-two", vec![stage("s1", "a"), stage("s2", "b")])] {
        t.workflow_save(&Workflow { id: id.into(), name: if id == "wf-col" { "Col".into() } else { "Two".into() }, description: String::new(), stages, builtin: None }).unwrap();
    }
    Rig { t, log, keys, d, repo, other, desk, held }
}

/// A Việc of the repo (`rig.repo`) in `status`, made by moves that no rule answers (call it before a rule is armed). A title, description, criteria and
/// link that carry canaries, and a tracker key that is not the Việc's own.
fn viec_in(r: &Rig, repo: &str, status: ItemStatus) -> WorkItem {
    let a = ItemCreate {
        title: "CANARY-TITLE".into(),
        item_type: ItemType::Task,
        description: "CANARY-DESC".into(),
        criteria: "CANARY-CRIT".into(),
        status: Some(if status == ItemStatus::Backlog { ItemStatus::Backlog } else { ItemStatus::Todo }),
        parent: None,
        priority: None,
        labels: vec![],
        assignee: None,
        source: Some(ItemSource { tracker: "jira".into(), key: "JIRA-9".into(), url: Some("https://example.com/CANARY-URL".into()) }),
        repo: Some(repo.into()),
        assignee_target: None,
    };
    let mut i = r.t.item_create(&a, &r.desk).unwrap();
    let path: &[ItemTarget] = match status {
        ItemStatus::Doing => &[ItemTarget::Doing],
        ItemStatus::Review => &[ItemTarget::Doing, ItemTarget::Review],
        _ => &[],
    };
    for to in path {
        i = mv(r, &i, *to);
    }
    if status == ItemStatus::Done {
        i = mv(r, &i, ItemTarget::Doing);
        i = r.t.item_close_by(&i.id, &r.desk, i.status, i.rev, None).unwrap();
    }
    i
}

fn viec(r: &Rig, status: ItemStatus) -> WorkItem {
    viec_in(r, &r.repo.clone(), status)
}

/// The Desktop's move, and the end of the trigger it made.
fn mv(r: &Rig, i: &WorkItem, to: ItemTarget) -> WorkItem {
    let m = r.t.item_move_by(&ItemMove { id: i.id.clone(), to, shown_status: i.status, shown_rev: i.rev }, &r.desk).unwrap();
    r.t.join_triggers();
    m
}

fn rule_for(r: &Rig, status: ItemStatus, workflow: &str, per_hour: u32) -> ColumnRule {
    ColumnRule {
        id: String::new(),
        repo: r.repo.clone(),
        status,
        workflow: workflow.into(),
        prompt: TEMPLATE.into(),
        rule: MonitorRule { per_hour, permissions: Some(PermissionsArg { mode: Some("acceptEdits".into()), ..Default::default() }), limits: Some(LimitsArg { max_seconds: Some(600), ..Default::default() }), model: None, effort: None },
        state: String::new(),
        approval_hash: String::new(),
        void: None,
        approved_at: None,
        refused: None,
        created_at: String::new(),
    }
}

fn save(r: &Rig, status: ItemStatus, per_hour: u32) -> ColumnRule {
    r.t.column_rule_save(&rule_for(r, status, "wf-col", per_hour), &r.desk).unwrap()
}

fn approve(r: &Rig, x: &ColumnRule) -> ColumnRule {
    r.t.column_rule_approve(&ColumnRuleApprove { id: x.id.clone(), approval_hash: x.approval_hash.clone() }, &r.desk).unwrap()
}

fn arm(r: &Rig, status: ItemStatus, per_hour: u32) -> ColumnRule {
    let x = save(r, status, per_hour);
    approve(r, &x)
}

/// A rule on each of the three statuses a rule may take.
fn arm_all(r: &Rig) -> Vec<ColumnRule> {
    [ItemStatus::Todo, ItemStatus::Doing, ItemStatus::Review].into_iter().map(|s| arm(r, s, 5)).collect()
}

fn runs(r: &Rig) -> Vec<WorkflowRun> {
    r.t.wfrun_list(&WfRunList::default()).unwrap()
}

fn by_rule(r: &Rig) -> Vec<WorkflowRun> {
    runs(r).into_iter().filter(|x| x.decided_by.starts_with("rule:") && !x.id.starts_with("wr-seed")).collect()
}

fn events(r: &Rig, kind: &str) -> Vec<Value> {
    r.log.tail(0, 100_000).into_iter().filter(|e| e["type"] == kind).collect()
}

fn audit_kinds(r: &Rig) -> Vec<String> {
    r.t.store.audit_rows().unwrap().into_iter().map(|x| x.kind).collect()
}

fn tasks(r: &Rig) -> usize {
    r.t.store.task_list(None, 1000, None).unwrap().len()
}

/// The reason word of the card of this Việc.
fn card_line(r: &Rig, id: &str) -> Option<String> {
    r.t.store.item_board(None, None, 200, None).unwrap().into_iter().find(|c| c.item.id == id).unwrap().rule_refused
}

fn stored(r: &Rig, id: &str) -> (String, u32, String) {
    let i = r.t.store.item_get(id).unwrap().unwrap();
    (i.status.as_str().to_string(), i.rev, i.decided_by)
}

/// Nothing of a rule happened: no run, no audit row of a start, no event of a start or a refusal.
fn nothing_happened(r: &Rig, what: &str) {
    assert!(runs(r).is_empty(), "{what}: a run was made");
    assert!(!audit_kinds(r).iter().any(|k| k == "wfrun.started"), "{what}: a row of a start");
    assert!(events(r, "column_rule.started").is_empty() && events(r, "column_rule.refused").is_empty(), "{what}: an event of a rule");
    assert!(r.held.lock().unwrap().is_empty(), "{what}: a step started");
}

/// A run row seeded by SQL: `by` decided it, it works in `cwd` and is over or not. It makes no step and no thread.
fn seed_run(r: &Rig, by: &str, cwd: &str, ended: bool) -> String {
    let task = r.t.create(&NewTask { title: "seed".into(), prompt: "p".into(), cwd: cwd.into(), repo: None, legacy: None, grant: None }).unwrap();
    let id = format!("wr-seed-{}", tasks(r));
    r.t.store
        .conn_for_tests()
        .execute(
            "INSERT INTO wf_runs (id, workflow_id, name, snapshot, task_id, state, ticket, trace, decided_by, created_at, ended_at) VALUES (?1, 'wf-col', 'n', '{}', ?2, ?3, '', '{}', ?4, ?5, ?6)",
            rusqlite::params![id, task.id, if ended { "done" } else { "running" }, by, crate::host::time::now_iso(), ended.then(crate::host::time::now_iso)],
        )
        .unwrap();
    id
}

/// The Việc's row says this decider (a status written by someone other than the Desktop, as a test cannot make one by a command).
fn decided_by(r: &Rig, id: &str, by: &str) {
    r.t.store.conn_for_tests().execute("UPDATE work_items SET decided_by = ?2 WHERE id = ?1", rusqlite::params![id, by]).unwrap();
}

/// What a refused trigger leaves: the move stands, one word on the card, one event, no run, no Task, no link, no row of a start.
fn refused_with(r: &Rig, rule: &ColumnRule, before: &WorkItem, after: &WorkItem, word: &str, tasks_before: usize) {
    assert_eq!(stored(r, &before.id), (after.status.as_str().to_string(), after.rev, "desktop".to_string()), "{word}: the move stands as it was made");
    assert_eq!(card_line(r, &before.id).as_deref(), Some(word), "the card says why");
    let e = events(r, "column_rule.refused");
    assert_eq!(e.len(), 1, "{word}: one event");
    assert_eq!((e[0]["data"]["reason"].as_str(), e[0]["data"]["rule"].as_str(), e[0]["corr"].as_str()), (Some(word), Some(rule.id.as_str()), Some(before.id.as_str())));
    assert!(by_rule(r).is_empty(), "{word}: no run by the rule");
    assert_eq!(tasks(r), tasks_before, "{word}: no Task made");
    // no Lượt giao of the Việc was made or linked (`refused_with` is for a Việc that had none)
    let linked: i64 = r.t.store.conn_for_tests().query_row("SELECT COUNT(*) FROM tasks WHERE work_item_id = ?1", [&before.id], |x| x.get(0)).unwrap();
    assert_eq!(linked, 0, "{word}: nothing linked to the Việc");
    assert!(!audit_kinds(r).iter().any(|k| k == "wfrun.started"), "{word}: no row of a start");
    assert!(events(r, "column_rule.started").is_empty(), "{word}: no start");
}

// ---- AC8: the start ----

/// AC8, AC13: the Desktop's move into the rule's status starts one run decided by the rule, linked to the Việc; what the run knows of the Việc is its key
/// and nothing else; nothing a trigger writes holds the Việc's text or the template.
#[test]
fn a_desktop_move_into_the_status_of_an_armed_rule_starts_one_linked_run_that_knows_only_the_key() {
    let r = rig("fire-doing");
    let i = viec(&r, ItemStatus::Todo);
    let rule = arm(&r, ItemStatus::Doing, 2);
    let moved = mv(&r, &i, ItemTarget::Doing);
    assert_eq!((moved.status, moved.rev, moved.decided_by.as_str()), (ItemStatus::Doing, i.rev + 1, "desktop"), "the move returns the Việc with its new status and revision");
    let all = runs(&r);
    assert_eq!(all.len(), 1, "exactly one run");
    let run = &all[0];
    assert_eq!((run.decided_by.as_str(), run.workflow_id.as_str(), run.ticket.as_str()), (format!("rule:{}", rule.id).as_str(), "wf-col", "VIEC-1"), "the key of the Việc, not its tracker key JIRA-9");
    assert_eq!(r.t.store.item_of_task(&run.task_id).unwrap(), Some(i.id.clone()), "the root Lượt giao is the Việc's");
    let root = r.t.task(&run.task_id).unwrap();
    assert_eq!((root.prompt.as_str(), root.title.as_str(), root.cwd.as_str()), (TEMPLATE, "Col: VIEC-1", r.repo.as_str()), "the owner's template as written, in the rule's folder");
    wait_for("the step to start", || !r.held.lock().unwrap().is_empty());
    {
        let held = r.held.lock().unwrap();
        let req = &held[0].0;
        assert_eq!((req.limits.max_seconds, req.permissions.mode.as_deref()), (Some(600), Some("acceptEdits")), "the rule's permissions and limits");
    }
    // the log: ids and words, the run carries the Việc as `corr`, and the move that caused it as `cause`
    let moved_event = events(&r, "item.moved").pop().unwrap();
    for kind in ["wfrun.started", "item.linked", "column_rule.started"] {
        let e = events(&r, kind);
        assert_eq!(e.len(), 1, "{kind}");
        assert_eq!((e[0]["corr"].as_str(), e[0]["cause"].as_str()), (Some(i.id.as_str()), moved_event["id"].as_str()), "{kind}");
    }
    assert_eq!(events(&r, "column_rule.started")[0]["data"]["run"], run.id.as_str());
    // the audit rows name the rule
    let rows = r.t.store.audit_rows().unwrap();
    let started = rows.iter().find(|x| x.kind == "wfrun.started").unwrap();
    assert_eq!(started.actor, format!("rule:{}", rule.id));
    let linked = rows.iter().find(|x| x.kind == "item.linked").unwrap();
    assert_eq!((linked.actor.as_str(), linked.decider_id.as_deref(), linked.item_id.as_deref()), (format!("rule:{}", rule.id).as_str(), Some(rule.id.as_str()), Some(i.id.as_str())));
    // a second trigger that is refused (the Việc still has work), then the canary scan over everything a trigger wrote
    let back = mv(&r, &moved, ItemTarget::Todo);
    let again = mv(&r, &back, ItemTarget::Doing);
    assert_eq!(card_line(&r, &i.id).as_deref(), Some("item_busy"));
    let text = format!("{}{:?}", serde_json::to_string(&r.log.tail(0, 100_000)).unwrap(), r.t.store.audit_rows().unwrap());
    for canary in ["CANARY-TITLE", "CANARY-DESC", "CANARY-CRIT", "CANARY-URL", "JIRA-9", "TEMPLATE-TEXT"] {
        assert!(!text.contains(canary), "{canary} reached the log or the audit record");
    }
    assert_eq!(again.status, ItemStatus::Doing);
}

#[test]
fn the_same_holds_for_chua_giao_after_a_reopen_and_for_cho_duyet_after_a_move_from_dang_lam() {
    let r = rig("fire-others");
    let done = viec(&r, ItemStatus::Done);
    let doing = viec(&r, ItemStatus::Doing);
    let (todo_rule, review_rule) = (arm(&r, ItemStatus::Todo, 5), arm(&r, ItemStatus::Review, 5));
    let reopened = mv(&r, &done, ItemTarget::Todo);
    assert_eq!((reopened.status, reopened.decided_by.as_str()), (ItemStatus::Todo, "desktop"));
    let first = by_rule(&r);
    assert_eq!((first.len(), first[0].decided_by.as_str()), (1, format!("rule:{}", todo_rule.id).as_str()));
    assert_eq!(r.t.store.item_of_task(&first[0].task_id).unwrap(), Some(done.id.clone()));
    let cause = events(&r, "item.reopened").pop().unwrap();
    assert_eq!(events(&r, "column_rule.started")[0]["cause"], cause["id"], "the cause of a reopen is the `item.reopened` line");
    // the first run holds the folder: it ends before the second Việc moves
    r.t.wfrun_cancel(&first[0].id).unwrap();
    wait_for("the folder to be free", || r.t.store.runs_going_in(&r.repo).unwrap() == 0);
    mv(&r, &doing, ItemTarget::Review);
    let all = by_rule(&r);
    assert_eq!(all.len(), 2);
    assert!(all.iter().any(|x| x.decided_by == format!("rule:{}", review_rule.id) && r.t.store.item_of_task(&x.task_id).unwrap() == Some(doing.id.clone())));
}

// ---- AC9: what does not trigger, one test per write, a rule armed on each of the three statuses ----

#[test]
fn a_create_into_chua_giao_or_cho_xep_fires_nothing() {
    let r = rig("quiet-create");
    arm_all(&r);
    viec(&r, ItemStatus::Todo);
    viec(&r, ItemStatus::Backlog);
    nothing_happened(&r, "create");
}

#[test]
fn an_edit_of_the_text_fires_nothing() {
    let r = rig("quiet-edit");
    let i = viec(&r, ItemStatus::Doing);
    arm_all(&r);
    r.t.item_edit(&ItemEdit { id: i.id.clone(), title: Some("Another".into()), priority: Some(2), ..Default::default() }, &r.desk).unwrap();
    r.t.join_triggers();
    nothing_happened(&r, "edit");
}

#[test]
fn an_edit_that_sets_the_repo_again_fires_nothing() {
    let r = rig("quiet-edit-repo");
    let i = viec(&r, ItemStatus::Doing);
    arm_all(&r);
    r.t.item_edit(&ItemEdit { id: i.id.clone(), repo: Some(r.repo.clone()), ..Default::default() }, &r.desk).unwrap();
    r.t.join_triggers();
    nothing_happened(&r, "edit of the repo");
}

#[test]
fn a_block_fires_nothing() {
    let r = rig("quiet-block");
    let i = viec(&r, ItemStatus::Doing);
    arm_all(&r);
    r.t.item_block(&ItemBlock { id: i.id.clone(), blocked: true, reason: Some("waiting".into()) }, &r.desk).unwrap();
    r.t.join_triggers();
    nothing_happened(&r, "block");
}

#[test]
fn an_unblock_fires_nothing() {
    let r = rig("quiet-unblock");
    let i = viec(&r, ItemStatus::Doing);
    r.t.item_block(&ItemBlock { id: i.id.clone(), blocked: true, reason: Some("waiting".into()) }, &r.desk).unwrap();
    arm_all(&r);
    r.t.item_block(&ItemBlock { id: i.id.clone(), blocked: false, reason: None }, &r.desk).unwrap();
    r.t.join_triggers();
    nothing_happened(&r, "unblock");
}

fn plain_task(r: &Rig) -> Task {
    r.t.create(&NewTask { title: "give".into(), prompt: "p".into(), cwd: r.repo.clone(), repo: None, legacy: None, grant: None }).unwrap()
}

#[test]
fn a_link_fires_nothing() {
    let r = rig("quiet-link");
    let i = viec(&r, ItemStatus::Doing);
    arm_all(&r);
    let t = plain_task(&r);
    r.t.item_link(&ItemLink { item: i.id.clone(), task: t.id.clone() }, &r.desk).unwrap();
    r.t.join_triggers();
    nothing_happened(&r, "link");
}

#[test]
fn an_unlink_fires_nothing() {
    let r = rig("quiet-unlink");
    let i = viec(&r, ItemStatus::Doing);
    let t = plain_task(&r);
    r.t.item_link(&ItemLink { item: i.id.clone(), task: t.id.clone() }, &r.desk).unwrap();
    arm_all(&r);
    r.t.item_unlink(&ItemUnlink { task: t.id.clone() }, &r.desk).unwrap();
    r.t.join_triggers();
    nothing_happened(&r, "unlink");
}

#[test]
fn a_cancel_by_the_desktop_fires_nothing() {
    let r = rig("quiet-cancel");
    let a = viec(&r, ItemStatus::Doing);
    arm_all(&r);
    assert_eq!(mv(&r, &a, ItemTarget::Cancelled).status, ItemStatus::Cancelled);
    nothing_happened(&r, "cancel");
}

#[test]
fn a_close_by_the_desktop_fires_nothing() {
    let r = rig("quiet-close");
    let b = viec(&r, ItemStatus::Review);
    arm_all(&r);
    let closed = r.t.item_close_by(&b.id, &r.desk, b.status, b.rev, None).unwrap();
    r.t.join_triggers();
    assert_eq!(closed.status, ItemStatus::Done);
    nothing_happened(&r, "close");
}

#[test]
fn a_move_of_a_viec_of_another_repo_fires_nothing() {
    let r = rig("quiet-other");
    let i = viec_in(&r, &r.other.clone(), ItemStatus::Todo);
    arm_all(&r);
    let moved = mv(&r, &i, ItemTarget::Doing);
    assert_eq!(moved.status, ItemStatus::Doing);
    mv(&r, &moved, ItemTarget::Review);
    nothing_happened(&r, "another repo");
}

/// V0-4 AC23: a paired phone's close fires nothing and starts no run, with a rule armed on every status.
#[test]
fn a_close_by_a_paired_phone_fires_nothing() {
    let r = rig("quiet-phone");
    let i = viec(&r, ItemStatus::Doing);
    arm_all(&r);
    let phone = r.t.store.phone_device_add("Pixel 7", "hash-a").unwrap();
    let closed = r.t.item_close_by(&i.id, &ItemDecider::phone(&phone.id), i.status, i.rev, None).unwrap();
    r.t.join_triggers();
    assert_eq!((closed.status, closed.decided_by.as_str()), (ItemStatus::Done, format!("phone:{}", phone.id).as_str()));
    nothing_happened(&r, "a phone's close");
}

#[test]
fn a_move_replayed_with_a_stale_revision_is_refused_and_fires_nothing() {
    let r = rig("quiet-stale");
    let i = viec(&r, ItemStatus::Todo);
    let moved = mv(&r, &i, ItemTarget::Doing);
    arm_all(&r);
    let e = r.t.item_move_by(&ItemMove { id: i.id.clone(), to: ItemTarget::Doing, shown_status: i.status, shown_rev: i.rev }, &r.desk).unwrap_err();
    r.t.join_triggers();
    assert_eq!(e.code, ErrorCode::Exists, "the Việc changed");
    assert_eq!(stored(&r, &i.id).1, moved.rev);
    nothing_happened(&r, "a replay");
}

/// AC9, AC10 (D6): the function that decides, called for a stored row that is not the Desktop's move, or is not at this move any more.
#[test]
fn the_fire_skips_a_row_decided_by_a_phone_or_a_rule_and_a_viec_that_moved_on_and_writes_nothing() {
    let r = rig("fire-skips");
    let i = viec(&r, ItemStatus::Doing);
    let rule = arm(&r, ItemStatus::Doing, 5);
    for by in ["phone:d1", "rule:cr-x", "host", ""] {
        decided_by(&r, &i.id, by);
        assert_eq!(r.t.column_rule_fire(&rule.id, &i.id, i.rev - 1, i.rev, None), Fired::Skipped, "decided by {by:?}");
    }
    decided_by(&r, &i.id, "desktop");
    assert_eq!(r.t.column_rule_fire(&rule.id, &i.id, i.rev - 1, i.rev + 1, None), Fired::Skipped, "a later revision means a later move");
    assert_eq!(r.t.column_rule_fire(&rule.id, &i.id, i.rev - 1, i.rev - 1, None), Fired::Skipped, "an earlier one too");
    assert_eq!(r.t.column_rule_fire("cr-none", &i.id, i.rev - 1, i.rev, None), Fired::Skipped, "no rule");
    assert_eq!(r.t.column_rule_fire(&rule.id, "wi-none", 1, 2, None), Fired::Skipped, "no Việc");
    let moved_on = mv(&r, &i, ItemTarget::Review);
    assert_eq!(r.t.column_rule_fire(&rule.id, &i.id, i.rev, i.rev, None), Fired::Skipped, "in another status now");
    assert_eq!(moved_on.status, ItemStatus::Review);
    nothing_happened(&r, "a skip");
    assert_eq!(card_line(&r, &i.id), None, "a skip leaves no line");
}

// ---- AC11: the give's own move (D16) ----

fn give(r: &Rig, i: &WorkItem) -> WorkflowRun {
    r.t.wfrun_start_item(&WfRunStart { workflow: "wf-col".into(), task: "give".into(), cwd: r.repo.clone(), item: Some(i.id.clone()), ..Default::default() }, &r.desk).unwrap()
}

fn plain_give(r: &Rig, i: &WorkItem) -> Task {
    let t = r.t.create(&NewTask { title: "give".into(), prompt: "p".into(), cwd: r.repo.clone(), repo: None, legacy: None, grant: None }).unwrap();
    r.t.item_link(&ItemLink { item: i.id.clone(), task: t.id.clone() }, &r.desk).unwrap();
    t
}

#[test]
fn the_move_into_dang_lam_that_follows_a_give_with_a_workflow_starts_nothing_and_says_given() {
    let r = rig("given-wf");
    let i = viec(&r, ItemStatus::Todo);
    arm(&r, ItemStatus::Doing, 5);
    let run = give(&r, &i);
    let moved = mv(&r, &i, ItemTarget::Doing);
    assert_eq!(moved.status, ItemStatus::Doing);
    assert_eq!(runs(&r).len(), 1, "the give's run, and no other");
    assert!(by_rule(&r).is_empty());
    assert_eq!(runs(&r)[0].id, run.id);
    assert_eq!(card_line(&r, &i.id).as_deref(), Some("given"));
}

#[test]
fn the_same_holds_after_a_give_without_a_workflow_whose_state_is_set_by_sql() {
    let r = rig("given-plain");
    let i = viec(&r, ItemStatus::Todo);
    arm(&r, ItemStatus::Doing, 5);
    let t = plain_give(&r, &i);
    r.t.store.conn_for_tests().execute("UPDATE tasks SET observed = 'running' WHERE id = ?1", [&t.id]).unwrap();
    mv(&r, &i, ItemTarget::Doing);
    assert!(by_rule(&r).is_empty());
    assert_eq!(card_line(&r, &i.id).as_deref(), Some("given"));
}

#[test]
fn a_give_that_was_unlinked_or_whose_lan_giao_was_cancelled_does_not_stop_the_rule() {
    // (c) unlinked
    let r = rig("given-unlinked");
    let i = viec(&r, ItemStatus::Todo);
    let rule = arm(&r, ItemStatus::Doing, 5);
    let t = plain_give(&r, &i);
    r.t.item_unlink(&ItemUnlink { task: t.id.clone() }, &r.desk).unwrap();
    mv(&r, &i, ItemTarget::Doing);
    assert_eq!(by_rule(&r).len(), 1, "the give was taken back");
    assert_eq!(by_rule(&r)[0].decided_by, format!("rule:{}", rule.id));
    // (d) cancelled, as the give's undo does
    let r = rig("given-cancelled");
    let i = viec(&r, ItemStatus::Todo);
    arm(&r, ItemStatus::Doing, 5);
    let t = plain_give(&r, &i);
    r.t.cancel_task(&t.id).unwrap();
    mv(&r, &i, ItemTarget::Doing);
    assert_eq!(by_rule(&r).len(), 1, "the Lượt giao was cancelled");
    assert_eq!(card_line(&r, &i.id), None);
}

#[test]
fn a_give_whose_run_was_cancelled_does_not_stop_the_rule() {
    let r = rig("given-run-cancelled");
    let i = viec(&r, ItemStatus::Todo);
    arm(&r, ItemStatus::Doing, 5);
    let run = give(&r, &i);
    wait_for("the give's step", || !r.held.lock().unwrap().is_empty());
    r.t.wfrun_cancel(&run.id).unwrap();
    // the cancel reaches the step through the runtime, which ends it: the Việc has no work going
    wait_for("the Việc to have no work", || !r.t.store.item_busy(&i.id).unwrap());
    mv(&r, &i, ItemTarget::Doing);
    let made = by_rule(&r);
    assert_eq!(made.len(), 1, "{:?}", runs(&r).iter().map(|x| (&x.decided_by, x.state)).collect::<Vec<_>>());
    assert_eq!(r.t.store.item_of_task(&made[0].task_id).unwrap(), Some(i.id.clone()));
}

// ---- AC12: refusals, one test per reason word ----

#[test]
fn a_rule_that_was_never_approved_refuses_not_approved() {
    let r = rig("not-approved");
    let i = viec(&r, ItemStatus::Todo);
    let rule = save(&r, ItemStatus::Doing, 5);
    let before = tasks(&r);
    let moved = mv(&r, &i, ItemTarget::Doing);
    refused_with(&r, &rule, &i, &moved, "not_approved", before);
    // AC14: the refusal names the move that caused it
    let cause = events(&r, "item.moved").pop().unwrap();
    assert_eq!(events(&r, "column_rule.refused")[0]["cause"], cause["id"]);
    // AC13: no refusal holds the Việc's text
    let text = serde_json::to_string(&r.log.tail(0, 100_000)).unwrap();
    assert!(!text.contains("CANARY") && !text.contains("TEMPLATE-TEXT"));
}

#[test]
fn a_rule_void_by_its_own_change_its_workflow_or_the_fence_refuses_void() {
    for cause in ["rule", "workflow", "fence"] {
        let r = rig(&format!("void-{cause}"));
        let i = viec(&r, ItemStatus::Todo);
        let rule = arm(&r, ItemStatus::Doing, 5);
        match cause {
            "rule" => drop(r.t.column_rule_save(&ColumnRule { id: rule.id.clone(), prompt: "Something else".into(), ..rule.clone() }, &r.desk).unwrap()),
            // AC35: a workflow saved after the approval
            "workflow" => drop(r.t.workflow_save(&Workflow { description: "changed".into(), ..r.t.workflow_get("wf-col").unwrap() }).unwrap()),
            _ => drop(r.t.store.conn_for_tests().execute("UPDATE column_rules SET rule_hash = NULL, rule_content = NULL, fence_void = 'x'", []).unwrap()),
        }
        let before = tasks(&r);
        let moved = mv(&r, &i, ItemTarget::Doing);
        refused_with(&r, &rule, &i, &moved, "void", before);
    }
}

/// AC12, AC16: a stopped host starts nothing and the stop's words are on the log; the move stands; the re-arm starts nothing; a later move fires.
#[test]
fn a_stopped_host_refuses_stopped_nothing_starts_at_the_rearm_and_a_later_move_fires() {
    let r = rig("stopped");
    let i = viec(&r, ItemStatus::Todo);
    let rule = arm(&r, ItemStatus::Doing, 5);
    r.t.store.set_stopped_for_tests(true);
    let before = tasks(&r);
    let moved = mv(&r, &i, ItemTarget::Doing);
    refused_with(&r, &rule, &i, &moved, "stopped", before);
    let said = events(&r, "unattended.refused");
    assert_eq!((said.len(), said[0]["data"]["by"].as_str(), said[0]["data"]["reason"].as_str()), (1, Some(format!("rule:{}", rule.id).as_str()), Some("stopped")), "the stop's own line names the rule");
    r.t.automatic_rearm("desktop").unwrap();
    r.t.join_triggers();
    assert!(runs(&r).is_empty(), "nothing starts by the re-arm: the move of the stopped time does not replay");
    // out of the status and back in: a later move
    let back = mv(&r, &moved, ItemTarget::Todo);
    mv(&r, &back, ItemTarget::Doing);
    assert_eq!(by_rule(&r).len(), 1);
    assert_eq!(card_line(&r, &i.id), None, "a start clears the line");
}

#[test]
fn a_host_that_cannot_fence_and_is_not_allowed_refuses_unfenced() {
    let r = rig("unfenced");
    let i = viec(&r, ItemStatus::Todo);
    let rule = arm(&r, ItemStatus::Doing, 5);
    reading_for_tests(&r.d, Some(Some("windows")), true);
    r.t.sandbox_set(&crate::host_proto::msg::SandboxSet { off: false, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None }, CLIENT_DESKTOP).unwrap();
    let before = tasks(&r);
    let moved = mv(&r, &i, ItemTarget::Doing);
    refused_with(&r, &rule, &i, &moved, "unfenced", before);
}

/// AC12, AC15: the hour's count is the rule's own, by `rule:<id>`, and ended runs count.
#[test]
fn a_rule_that_used_its_runs_of_the_hour_refuses_hour_cap_and_counts_only_its_own() {
    let r = rig("hour");
    let i = viec(&r, ItemStatus::Todo);
    let rule = arm(&r, ItemStatus::Doing, 1);
    // a monitor's run and another rule's run in the hour are not this rule's
    seed_run(&r, "rule:hm-1", &r.d.to_string_lossy(), true);
    seed_run(&r, "rule:cr-other", &r.d.to_string_lossy(), true);
    let moved = mv(&r, &i, ItemTarget::Doing);
    assert_eq!(by_rule(&r).iter().filter(|x| x.decided_by == format!("rule:{}", rule.id)).count(), 1, "the other runs did not count against it");
    assert_eq!(moved.status, ItemStatus::Doing);
    let hm = r.t.store.runs_by("rule:hm-1", "2000-01-01T00:00:00Z").unwrap();
    assert_eq!(hm, 1, "and its run is not counted for the monitor's id");
    // its own run, ended, now counts: the second trigger is refused at its own `per_hour`
    let run = by_rule(&r).pop().unwrap();
    r.t.wfrun_cancel(&run.id).unwrap();
    wait_for("the Việc to have no work", || !r.t.store.item_busy(&i.id).unwrap());
    let back = mv(&r, &moved, ItemTarget::Todo);
    let before = tasks(&r);
    let again = mv(&r, &back, ItemTarget::Doing);
    assert_eq!(card_line(&r, &i.id).as_deref(), Some("hour_cap"));
    assert_eq!(stored(&r, &i.id).1, again.rev);
    assert_eq!(tasks(&r), before, "no Task");
    assert_eq!(events(&r, "column_rule.refused")[0]["data"]["reason"], "hour_cap");
}

#[test]
fn a_run_that_works_in_the_folder_refuses_folder_busy() {
    let r = rig("folder");
    let i = viec(&r, ItemStatus::Todo);
    let rule = arm(&r, ItemStatus::Doing, 5);
    seed_run(&r, "desktop", &r.repo.clone(), false);
    let (before, seeded) = (tasks(&r), runs(&r).len());
    let moved = mv(&r, &i, ItemTarget::Doing);
    assert_eq!(runs(&r).len(), seeded);
    assert_eq!(card_line(&r, &i.id).as_deref(), Some("folder_busy"));
    assert_eq!((stored(&r, &i.id).1, tasks(&r)), (moved.rev, before));
    assert_eq!(events(&r, "column_rule.refused")[0]["data"]["rule"], rule.id.as_str());
}

/// AC27 (Q29 = c): out and back. A Việc with a run still going starts no second one, whoever started the first; after the run ends it does.
#[test]
fn a_viec_moved_out_and_back_while_its_run_goes_starts_no_second_run_and_after_it_ends_starts_one() {
    let r = rig("out-and-back");
    let i = viec(&r, ItemStatus::Doing);
    let rule = arm(&r, ItemStatus::Todo, 5);
    let t1 = mv(&r, &i, ItemTarget::Todo);
    assert_eq!(by_rule(&r).len(), 1, "the first run");
    let first = by_rule(&r).pop().unwrap();
    wait_for("the step to go", || !r.held.lock().unwrap().is_empty());
    let out = mv(&r, &t1, ItemTarget::Doing);
    let before = tasks(&r);
    let back = mv(&r, &out, ItemTarget::Todo);
    assert_eq!(by_rule(&r).len(), 1, "no second run while the first goes");
    assert_eq!(card_line(&r, &i.id).as_deref(), Some("item_busy"), "the reason is the Việc's own work, not the folder");
    assert_eq!((stored(&r, &i.id).1, tasks(&r)), (back.rev, before));
    // the run ends: the same move starts one
    r.t.wfrun_cancel(&first.id).unwrap();
    wait_for("the Việc to have no work", || !r.t.store.item_busy(&i.id).unwrap());
    let out = mv(&r, &back, ItemTarget::Doing);
    mv(&r, &out, ItemTarget::Todo);
    let made = by_rule(&r);
    assert_eq!(made.len(), 2, "one new run");
    assert!(made.iter().all(|x| x.decided_by == format!("rule:{}", rule.id)));
    assert_eq!(card_line(&r, &i.id), None, "a later start clears the line");
    assert_eq!(r.t.store.conn_for_tests().query_row("SELECT COUNT(*) FROM column_rule_refusals", [], |x| x.get::<_, i64>(0)).unwrap(), 0, "and its row");
}

#[test]
fn a_lan_giao_the_owner_gave_by_hand_and_still_going_also_stops_the_rule() {
    let r = rig("out-and-back-given");
    let i = viec(&r, ItemStatus::Todo);
    arm(&r, ItemStatus::Todo, 5);
    give(&r, &i);
    wait_for("the step to go", || !r.held.lock().unwrap().is_empty());
    let out = mv(&r, &i, ItemTarget::Doing);
    mv(&r, &out, ItemTarget::Todo);
    assert!(by_rule(&r).is_empty());
    assert_eq!(card_line(&r, &i.id).as_deref(), Some("item_busy"));
}

/// AC10, AC12: the Việc's repo was cleared or changed by an edit after the move (an edit does not change the revision).
#[test]
fn an_edit_that_changed_the_repo_after_the_move_refuses_item_gate() {
    let r = rig("gate");
    let i = viec(&r, ItemStatus::Doing);
    let rule = arm(&r, ItemStatus::Doing, 5);
    let before = tasks(&r);
    let edited = r.t.item_edit(&ItemEdit { id: i.id.clone(), repo: Some(r.other.clone()), ..Default::default() }, &r.desk).unwrap();
    assert_eq!(edited.rev, i.rev, "an edit does not change the revision");
    assert_eq!(r.t.column_rule_fire(&rule.id, &i.id, i.rev - 1, i.rev, None), Fired::Refused("item_gate"));
    refused_with(&r, &rule, &i, &i, "item_gate", before);
    r.t.item_edit(&ItemEdit { id: i.id.clone(), clear: vec!["repo".into()], ..Default::default() }, &r.desk).unwrap();
    assert_eq!(r.t.column_rule_fire(&rule.id, &i.id, i.rev - 1, i.rev, None), Fired::Refused("item_gate"), "no repo at all");
}

/// AC12: the audit key is unusable. A move takes the key first, so this is the fire called directly.
#[test]
fn an_unusable_audit_key_refuses_audit_key_and_makes_no_task() {
    let mut r = rig("key");
    let i = viec(&r, ItemStatus::Doing);
    let rule = arm(&r, ItemStatus::Doing, 5);
    // the host started again, the key store locked: nothing of the key is in memory
    r.keys.answer(KeyMode::Locked);
    crate::host::tasks::engine_tests::host_ended(&r.t);
    let (t, log) = boot(&r.d, &r.keys, &r.held);
    (r.t, r.log) = (t, log);
    let before = tasks(&r);
    assert_eq!(r.t.column_rule_fire(&rule.id, &i.id, i.rev - 1, i.rev, None), Fired::Refused("audit_key"));
    refused_with(&r, &rule, &i, &i, "audit_key", before);
}

/// AC12: the host is going down: the start is refused at its own check.
#[test]
fn a_host_that_is_stopping_refuses_host_stopping_and_makes_no_task() {
    let r = rig("stopping");
    let i = viec(&r, ItemStatus::Doing);
    let rule = arm(&r, ItemStatus::Doing, 5);
    let before = tasks(&r);
    r.t.host.set_stopping();
    assert_eq!(r.t.column_rule_fire(&rule.id, &i.id, i.rev - 1, i.rev, None), Fired::Refused("host_stopping"));
    refused_with(&r, &rule, &i, &i, "host_stopping", before);
}

// ---- AC14: cause ----

/// AC14: with the log made to fail for the move's line, the start still happens, its lines carry no `cause`, and the move stands; an ordinary start
/// carries none either.
#[test]
fn when_the_log_cannot_write_the_move_the_start_still_happens_with_no_cause_key() {
    let r = rig("cause-failed");
    let i = viec(&r, ItemStatus::Todo);
    arm(&r, ItemStatus::Doing, 5);
    r.log.fail_kind_for_tests(Some("item.moved"));
    let moved = mv(&r, &i, ItemTarget::Doing);
    r.log.fail_kind_for_tests(None);
    assert_eq!((moved.status, stored(&r, &i.id).1), (ItemStatus::Doing, moved.rev), "the move stands");
    assert!(events(&r, "item.moved").is_empty(), "the log really failed for the move");
    assert_eq!(by_rule(&r).len(), 1, "the start still happened");
    for kind in ["wfrun.started", "item.linked", "column_rule.started"] {
        let e = events(&r, kind);
        assert_eq!(e.len(), 1, "{kind}");
        assert!(e[0].get("cause").is_none(), "{kind} invents no cause");
        assert_eq!(e[0]["corr"], i.id.as_str(), "{kind} still names the Việc");
    }
    // an ordinary start has none
    let other = viec(&r, ItemStatus::Todo);
    let n = events(&r, "wfrun.started").len();
    let run = give(&r, &other);
    let given: Vec<Value> = events(&r, "wfrun.started").into_iter().filter(|e| e["data"]["run"] == run.id.as_str()).collect();
    assert_eq!((n + 1, given.len()), (events(&r, "wfrun.started").len(), 1));
    assert!(given[0].get("cause").is_none());
}

// ---- AC16, AC17: the kill switch ----

/// AC17 (PM P2b): a run a column rule made is linked: the stop does not end it, its next stage does not start while stopped, and it starts after the
/// re-arm. A step finishes when the test says, so the stage boundary is reached without a clock.
#[test]
fn a_run_a_column_rule_made_is_not_ended_by_the_stop_waits_at_its_stage_boundary_and_goes_on_after_the_rearm() {
    let r = rig("stop-run");
    let i = viec(&r, ItemStatus::Todo);
    let x = r.t.column_rule_save(&ColumnRule { workflow: "wf-two".into(), ..rule_for(&r, ItemStatus::Doing, "wf-two", 5) }, &r.desk).unwrap();
    approve(&r, &x);
    let moved = mv(&r, &i, ItemTarget::Doing);
    let run = by_rule(&r).pop().expect("the rule started a run");
    wait_for("step a to start", || r.held.lock().unwrap().len() == 1);
    let out = r.t.automatic_stop_and_wait(&Stopper::Cli).unwrap();
    assert_eq!((out.state.ended, out.state.failed, out.state.paused_linked), (0, 0, 1), "paused, not ended");
    assert_eq!(r.t.wfrun_get(&run.id).unwrap().state, crate::host_proto::RunState::Running);
    // the going step finishes; the next stage must wait
    let sink = r.held.lock().unwrap()[0].1.clone();
    sink.event(RunEvent::Finished { outcome: Outcome::Succeeded, result: Some(ANSWER.into()), exit_code: Some(0) });
    // the step's own Task ends at once; the run's record of it waits for a pass, which a stopped host does not give a linked run
    let a_task = r.t.wfrun_get(&run.id).unwrap().stages[0].steps[0].task.clone().unwrap();
    wait_for("step a's Task to succeed", || r.t.task(&a_task).unwrap().observed == TaskObserved::Succeeded);
    r.t.engine_pass(&run.id);
    let got = r.t.wfrun_get(&run.id).unwrap();
    assert_eq!((got.state, got.end_reason), (crate::host_proto::RunState::Running, None));
    assert!(got.stages[1].steps[0].task.is_none() && r.held.lock().unwrap().len() == 1, "no new stage starts while stopped");
    assert_eq!(stored(&r, &i.id).1, moved.rev, "the stop never changes a Việc");
    r.t.automatic_rearm("desktop").unwrap();
    wait_for("step b to start", || r.held.lock().unwrap().len() == 2);
    let sink = r.held.lock().unwrap()[1].1.clone();
    sink.event(RunEvent::Finished { outcome: Outcome::Succeeded, result: Some(ANSWER.into()), exit_code: Some(0) });
    wait_for("the run to finish", || r.t.wfrun_get(&run.id).unwrap().state == crate::host_proto::RunState::Done);
}

// ---- AC34: two at once ----

/// AC34 (security S1): two fires on two threads under a rule with `per_hour = 1`: exactly one run, and the other is refused `hour_cap` whichever of
/// them came first and whether it met the first's run at its own check or at the compare under the start lock: both read the hour's count before the
/// folder's, in one read, so the word never depends on timing. Five rounds, each on a host of its own.
#[test]
fn two_triggers_at_once_make_one_run_and_the_other_is_refused_hour_cap_whichever_came_first() {
    for round in 0..5 {
        let r = rig(&format!("two-at-once-{round}"));
        let (a, b) = (viec(&r, ItemStatus::Doing), viec(&r, ItemStatus::Doing));
        let rule = arm(&r, ItemStatus::Doing, 1);
        let gate = std::sync::Barrier::new(2);
        let (ra, rb) = std::thread::scope(|s| {
            let go = |i: &WorkItem| {
                let (t, id, rev, g, rid) = (r.t.clone(), i.id.clone(), i.rev, &gate, rule.id.clone());
                s.spawn(move || {
                    g.wait();
                    t.column_rule_fire(&rid, &id, rev - 1, rev, None)
                })
            };
            let (ta, tb) = (go(&a), go(&b));
            (ta.join().unwrap(), tb.join().unwrap())
        });
        let (winner, loser) = match (&ra, &rb) {
            (Fired::Started(_), Fired::Refused("hour_cap")) => (&a, &b),
            (Fired::Refused("hour_cap"), Fired::Started(_)) => (&b, &a),
            _ => panic!("round {round}: one start and one hour_cap were expected, got {ra:?} and {rb:?}"),
        };
        assert_eq!(by_rule(&r).len(), 1, "round {round}: one run");
        assert_eq!(r.t.store.item_of_task(&by_rule(&r)[0].task_id).unwrap(), Some(winner.id.clone()));
        assert_eq!(card_line(&r, &loser.id).as_deref(), Some("hour_cap"), "its line is written");
        assert_eq!(card_line(&r, &winner.id), None);
        assert_eq!(events(&r, "column_rule.refused").len(), 1);
        assert_eq!(events(&r, "column_rule.started").len(), 1);
    }
}

// ---- AC35: what runs is what was approved ----

fn link_for(r: &Rig, rule: &ColumnRule, i: &WorkItem, content: &str) -> RuleLink {
    let row = r.t.store.column_rule_get(&rule.id).unwrap().unwrap();
    RuleLink {
        expect: RuleExpect {
            rule: rule.id.clone(),
            item: i.id.clone(),
            repo: row.repo.clone(),
            status: row.status.clone(),
            rev: i.rev,
            shown_rev: i.rev - 1,
            body: row.body.clone(),
            hash: row.rule_hash.clone().unwrap(),
            content: content.into(),
            per_hour: 5,
        },
        cause: None,
    }
}

fn start_for(r: &Rig, i: &WorkItem) -> WfRunStart {
    WfRunStart { workflow: "wf-col".into(), task: TEMPLATE.into(), ticket: i.key.clone(), cwd: r.repo.clone(), item: Some(i.id.clone()), ..Default::default() }
}

#[test]
fn a_start_whose_workflow_changed_after_the_approval_is_refused_void_before_anything_is_made() {
    let r = rig("content-changed");
    let i = viec(&r, ItemStatus::Doing);
    let rule = arm(&r, ItemStatus::Doing, 5);
    let approved = r.t.store.column_rule_get(&rule.id).unwrap().unwrap().rule_content.unwrap();
    let link = link_for(&r, &rule, &i, &approved);
    // `workflow.save` after the expectation was taken: the state check of a move would see it too, so the start is called directly
    r.t.workflow_save(&Workflow { description: "changed".into(), ..r.t.workflow_get("wf-col").unwrap() }).unwrap();
    let before = (tasks(&r), runs(&r).len());
    let signer = r.t.audit_signer(Class::Refused).unwrap();
    let e = r.t.wfrun_start_in(&start_for(&r, &i), &Decider::by(format!("rule:{}", rule.id)), Some(signer), Some(StartLink::Rule(&link)), None).unwrap_err();
    assert_eq!(e.message, RULE_REVOKED);
    assert_eq!((tasks(&r), runs(&r).len()), before, "no Task, no run, no snapshot");
    assert!(matches!(stop_of(&e), Stop::Refuse("void")));
}

/// V2-1 (AC17, AC36): a definition made available for a Role of the rule's workflow, after the approval, is a change of its content.
#[test]
fn a_definition_made_available_after_the_approval_refuses_the_start_and_a_pause_or_a_stored_only_change_does_not_change_the_content() {
    let r = rig("content-def");
    let i = viec(&r, ItemStatus::Doing);
    let rule = arm(&r, ItemStatus::Doing, 5);
    let approved = r.t.store.column_rule_get(&rule.id).unwrap().unwrap().rule_content.unwrap();
    let link = link_for(&r, &rule, &i, &approved);
    let ceiling = AgentCeiling { modes: vec![RunMode::Headless], model: None, permission_modes: vec!["plan".into()], allow: vec!["Read".into()], deny: vec![] };
    let limits = AgentLimits { runtime: "claude".into(), ceiling, budget: AgentBudget { max_seconds: Some(600), ..Default::default() } };
    let draft = r.t.agent_def_save(&AgentDefSave { role: "qa".into(), version: 0, limits: limits.clone(), notes: Default::default() }, &r.desk).unwrap();
    assert_eq!(r.t.rule_content("wf-col"), approved, "a draft binds nothing");
    let live = r.t.agent_def_move(&AgentDefMove { role: "qa".into(), version: draft.version, to: AgentState::Available }, &r.desk).unwrap();
    // the rule is told void once for the one change (AC17), however many times it is read, and it shows as void for its workflow
    let void_events = |r: &Rig| r.log.tail(0, 5000).into_iter().filter(|e| e["type"] == "column_rule.void").count();
    for _ in 0..3 {
        let shown = r.t.column_rule_list(&ColumnRuleList::default(), &r.desk).unwrap().rules.remove(0);
        assert_eq!((shown.state.as_str(), shown.void.as_deref()), ("void", Some("workflow")));
    }
    assert_eq!(void_events(&r), 1, "one event");
    let before = (tasks(&r), runs(&r).len());
    let signer = r.t.audit_signer(Class::Refused).unwrap();
    let e = r.t.wfrun_start_in(&start_for(&r, &i), &Decider::by(format!("rule:{}", rule.id)), Some(signer), Some(StartLink::Rule(&link)), None).unwrap_err();
    assert_eq!(e.message, RULE_REVOKED);
    assert_eq!((tasks(&r), runs(&r).len()), before, "no Task, no run");
    // a pause changes nothing in the content, so it is still not the approved one; a stored-only change changes nothing either
    let now = r.t.rule_content("wf-col");
    let paused = r.t.agent_def_move(&AgentDefMove { role: "qa".into(), version: live.version, to: AgentState::Paused }, &r.desk).unwrap();
    r.t.agent_def_save(&AgentDefSave { role: "qa".into(), version: paused.version, limits, notes: serde_json::from_value(serde_json::json!({ "memory": "m" })).unwrap() }, &r.desk).unwrap();
    assert_eq!(r.t.rule_content("wf-col"), now);
    assert_ne!(now, approved);
    // an unparseable record makes the content unreadable: it hashes as none, never as a map with that row skipped
    r.t.store.conn_for_tests().execute("UPDATE agent_defs SET enforced = 'not json' WHERE role_id = 'qa'", []).unwrap();
    assert_eq!(r.t.rule_content("wf-col"), "");
}

/// V2-2 (AC71, AC42): the typed reason of a refused start gives the word a card stores, whatever the text says (the text names the Role, so it
/// could never match a fixed word), and a `changed` has none and stays `failed`.
#[test]
fn the_word_of_a_card_comes_from_the_typed_reason_for_each_cause() {
    use super::super::agent_defs::{Reason, StartError};
    let table = [
        (Reason::NotAvailable, Some("agent_off")),
        (Reason::Paused, Some("agent_off")),
        (Reason::Terminated, Some("agent_off")),
        (Reason::Unreadable, Some("agent_off")),
        (Reason::Ceiling, Some("agent_ceiling")),
        (Reason::AgentFile, Some("agent_ceiling")),
        (Reason::Changed, None),
    ];
    for (reason, word) in table {
        assert_eq!(reason.card(), word, "{reason:?}");
        // the text is the Role's own and plain: only the reason decides
        let e = StartError { body: err(ErrorCode::InvalidArgs, "the agent of qa is paused"), def: Some(reason), hold: None };
        match (stop_of(&e), word) {
            (Stop::Refuse(got), Some(want)) => assert_eq!(got, want, "{reason:?}"),
            (Stop::Refuse(got), None) => assert_eq!(got, "failed", "{reason:?}: a changed one stays failed"),
            (_, _) => panic!("{reason:?}: a skip"),
        }
    }
    // no typed reason: the words of the text decide, as before
    assert!(matches!(stop_of(&err(ErrorCode::InvalidArgs, "the agent of qa is paused").into()), Stop::Refuse("failed")));
}

/// V2-2 (AC71, AC42): a rule's start over a Role whose definition is not available stores `agent_off` on the Việc's card, makes nothing and
/// tells no Role; a start that meets a change inside its window stays `failed` or `void`, never an agent word.
#[test]
fn a_rule_start_over_a_definition_that_is_not_available_stores_agent_off_and_one_that_changed_in_the_window_stores_no_agent_word() {
    let r = rig("agent-off");
    let i = viec(&r, ItemStatus::Doing);
    let rule = arm(&r, ItemStatus::Doing, 5);
    // a record that is a draft binds nothing in the rule's content, so the rule stays as approved and the start meets the definition
    let ceiling = AgentCeiling { modes: vec![RunMode::Headless], model: None, permission_modes: vec!["acceptEdits".into()], allow: vec![], deny: vec![] };
    let limits = AgentLimits { runtime: "claude".into(), ceiling, budget: AgentBudget { max_seconds: Some(600), ..Default::default() } };
    r.t.agent_def_save(&AgentDefSave { role: "qa".into(), version: 0, limits, notes: Default::default() }, &r.desk).unwrap();
    let before = (tasks(&r), runs(&r).len());
    assert!(matches!(fire(&r, &rule, &i), Fired::Refused("agent_off")), "the word of the fire");
    assert_eq!((tasks(&r), runs(&r).len()), before, "nothing was made");
    assert_eq!(card_line(&r, &i.id).as_deref(), Some("agent_off"));
    assert!(!audit_kinds(&r).iter().any(|k| k == "wfrun.started" || k == "agent_def.run"), "no row of a start");
    // the card line is the fixed word; the one event of the refusal is the host's own (its data names the Role to the log, as for a run by hand)
    let told: Vec<Value> = events(&r, "agent_def.refused");
    assert_eq!(told.len(), 1, "told once: {told:?}");
    // a change inside the window of the start is a `changed` or a `void`: the card never says the agent is off
    let r = rig("agent-window");
    let i = viec(&r, ItemStatus::Doing);
    let rule = arm(&r, ItemStatus::Doing, 5);
    let t = r.t.clone();
    let desk = ItemDecider::raw("desktop", r.desk.id());
    *r.t.column_rules.after_root.lock().unwrap() = Some(Box::new(move || {
        let ceiling = AgentCeiling { modes: vec![RunMode::Headless], model: None, permission_modes: vec!["acceptEdits".into()], allow: vec![], deny: vec![] };
        let limits = AgentLimits { runtime: "claude".into(), ceiling, budget: AgentBudget { max_seconds: Some(600), ..Default::default() } };
        let d = t.agent_def_save(&AgentDefSave { role: "qa".into(), version: 0, limits, notes: Default::default() }, &desk).unwrap();
        t.agent_def_move(&AgentDefMove { role: "qa".into(), version: d.version, to: AgentState::Available }, &desk).unwrap();
    }));
    let f = fire(&r, &rule, &i);
    let word = match f {
        Fired::Refused(w) => w,
        other => panic!("a refusal was expected, got {other:?}"),
    };
    assert!(matches!(word, "failed" | "void"), "{word}");
    assert_eq!(runs(&r).len(), 0, "no run");
}

/// V2-2 (AC71, AC42): a rule approved while its agent was paused (the approval skips a record that is not available), and fired once the agent is
/// available again with a ceiling the rule's request is over, stores `agent_ceiling` on the card and makes nothing. The content hash holds the limits
/// of every record that is not a draft, so the move to available does not void the rule.
#[test]
fn a_rule_approved_over_a_paused_agent_and_fired_over_its_ceiling_stores_agent_ceiling_on_the_card() {
    let r = rig("agent-ceiling");
    let i = viec(&r, ItemStatus::Doing);
    // the ceiling allows `plan` only: the rule asks `acceptEdits`
    let ceiling = AgentCeiling { modes: vec![RunMode::Headless], model: None, permission_modes: vec!["plan".into()], allow: vec!["Read".into()], deny: vec![] };
    let limits = AgentLimits { runtime: "claude".into(), ceiling, budget: AgentBudget { max_seconds: Some(600), ..Default::default() } };
    let d = r.t.agent_def_save(&AgentDefSave { role: "qa".into(), version: 0, limits, notes: Default::default() }, &r.desk).unwrap();
    let live = r.t.agent_def_move(&AgentDefMove { role: "qa".into(), version: d.version, to: AgentState::Available }, &r.desk).unwrap();
    let paused = r.t.agent_def_move(&AgentDefMove { role: "qa".into(), version: live.version, to: AgentState::Paused }, &r.desk).unwrap();
    let rule = arm(&r, ItemStatus::Doing, 5);
    assert_eq!(rule.state, "armed", "approved: a paused agent is not judged at the approval");
    r.t.agent_def_move(&AgentDefMove { role: "qa".into(), version: paused.version, to: AgentState::Available }, &r.desk).unwrap();
    let shown = r.t.column_rule_list(&ColumnRuleList::default(), &r.desk).unwrap().rules.remove(0);
    assert_eq!((shown.state.as_str(), shown.void), ("armed", None), "the move to available is not a change of the content");
    let before = (tasks(&r), runs(&r).len());
    assert!(matches!(fire(&r, &rule, &i), Fired::Refused("agent_ceiling")));
    assert_eq!((tasks(&r), runs(&r).len()), before, "nothing was made");
    assert_eq!(card_line(&r, &i.id).as_deref(), Some("agent_ceiling"));
}

/// An available definition of `qa`, a `claude` one, that allows only `plan` and `Read`.
fn narrow_qa(r: &Rig) {
    let ceiling = AgentCeiling { modes: vec![RunMode::Headless], model: None, permission_modes: vec!["plan".into(), "acceptEdits".into()], allow: vec!["Read".into()], deny: vec![] };
    let limits = AgentLimits { runtime: "claude".into(), ceiling, budget: AgentBudget { max_seconds: Some(600), ..Default::default() } };
    let d = r.t.agent_def_save(&AgentDefSave { role: "qa".into(), version: 0, limits, notes: Default::default() }, &r.desk).unwrap();
    r.t.agent_def_move(&AgentDefMove { role: "qa".into(), version: d.version, to: AgentState::Available }, &r.desk).unwrap();
}

/// V2-2 (AC52): a rule that asks over an available agent's ceiling is refused at its approval, to the owner naming the Role, with nothing stored
/// and nothing told; the same rule inside the ceiling is approved.
#[test]
fn a_rule_over_the_ceiling_of_an_available_agent_is_refused_at_its_approval_and_one_inside_it_is_approved() {
    let r = rig("approval-ceiling");
    narrow_qa(&r);
    let mut wide = rule_for(&r, ItemStatus::Doing, "wf-col", 5);
    wide.rule.permissions = Some(PermissionsArg { mode: Some("acceptEdits".into()), allow: vec!["Edit".into()], deny: vec![] });
    let x = r.t.column_rule_save(&wide, &r.desk).unwrap();
    let events = r.log.tail(0, 5000).len();
    let e = r.t.column_rule_approve(&ColumnRuleApprove { id: x.id.clone(), approval_hash: x.approval_hash.clone() }, &r.desk).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs, "{e:?}");
    assert!(e.message.contains("qa"), "the owner is told which Role: {e:?}");
    let now = r.t.column_rule_list(&ColumnRuleList::default(), &r.desk).unwrap().rules.remove(0);
    assert_ne!(now.state, "armed", "nothing was approved");
    assert_eq!(r.log.tail(0, 5000).len(), events, "no event");
    assert!(!audit_kinds(&r).iter().any(|k| k == "column_rule.approved"), "no row of an approval");
    // inside the ceiling: approved
    let mut inside = rule_for(&r, ItemStatus::Todo, "wf-col", 5);
    inside.rule.permissions = Some(PermissionsArg { mode: Some("acceptEdits".into()), allow: vec!["Read".into()], deny: vec![] });
    let y = r.t.column_rule_save(&inside, &r.desk).unwrap();
    assert_eq!(approve(&r, &y).state, "armed");
}

/// V2-2 (AC75): the word check of a request runs at the approval too, the very one the start and the building of the command make: a model word
/// Claude Code cannot run refuses a rule over an available agent of the `claude` runtime.
#[test]
fn a_model_word_the_command_cannot_carry_refuses_a_rule_at_its_approval_for_an_agent_of_the_claude_runtime() {
    let r = rig("approval-words");
    narrow_qa(&r);
    let mut odd = rule_for(&r, ItemStatus::Doing, "wf-col", 5);
    odd.rule.model = Some("bad model!".into());
    // the save of a rule does not know the word: it is the approval that does
    let x = r.t.column_rule_save(&odd, &r.desk).unwrap();
    let e = r.t.column_rule_approve(&ColumnRuleApprove { id: x.id.clone(), approval_hash: x.approval_hash.clone() }, &r.desk).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs, "{e:?}");
    assert_ne!(r.t.column_rule_list(&ColumnRuleList::default(), &r.desk).unwrap().rules.remove(0).state, "armed");
}

/// V2-1 (AC20): a definition for a Role that the rule's workflow does not use is in no hash of the rule.
#[test]
fn a_definition_for_a_role_the_rules_workflow_does_not_use_changes_neither_its_content_nor_its_state() {
    let r = rig("content-free");
    r.t.role_save(&Role { id: "free".into(), name: "Free".into(), instruction: "No workflow uses me.".into(), ..Default::default() }).unwrap();
    let rule = arm(&r, ItemStatus::Doing, 5);
    let approved = r.t.store.column_rule_get(&rule.id).unwrap().unwrap().rule_content.unwrap();
    let ceiling = AgentCeiling { modes: vec![RunMode::Headless], model: None, permission_modes: vec!["plan".into()], allow: vec!["Read".into()], deny: vec![] };
    let limits = AgentLimits { runtime: "claude".into(), ceiling, budget: AgentBudget { max_seconds: Some(600), ..Default::default() } };
    let draft = r.t.agent_def_save(&AgentDefSave { role: "free".into(), version: 0, limits: limits.clone(), notes: Default::default() }, &r.desk).unwrap();
    let live = r.t.agent_def_move(&AgentDefMove { role: "free".into(), version: draft.version, to: AgentState::Available }, &r.desk).unwrap();
    let mut wider = AgentDefSave { role: "free".into(), version: live.version, limits, notes: Default::default() };
    wider.limits.ceiling.allow.push("Edit".into());
    assert_eq!(r.t.agent_def_save(&wider, &r.desk).unwrap().state, AgentState::Paused, "widened");
    assert_eq!(r.t.rule_content("wf-col"), approved, "the content is the same");
    let shown = r.t.column_rule_list(&ColumnRuleList::default(), &r.desk).unwrap().rules.remove(0);
    assert_eq!((shown.state.as_str(), shown.void), ("armed", None), "the rule is as approved");
    assert!(r.log.tail(0, 5000).iter().all(|e| e["type"] != "column_rule.void"), "nothing was told void");
}

#[test]
fn a_start_whose_workflow_and_roles_are_as_approved_goes_whatever_order_the_store_gives_the_roles() {
    let r = rig("content-same");
    r.t.role_save(&Role { id: "dev".into(), name: "Dev".into(), instruction: "You build.".into(), ..Default::default() }).unwrap();
    let wf = Workflow {
        stages: vec![Stage { condition: None, steps: vec![WorkflowStep { retry: None, id: "a".into(), role: "qa".into(), task: "go".into() }, WorkflowStep { retry: None, id: "b".into(), role: "dev".into(), task: "go".into() }], ..stage("s1", "a") }],
        ..r.t.workflow_get("wf-col").unwrap()
    };
    r.t.workflow_save(&wf).unwrap();
    let roles = r.t.store.wf_roles().unwrap();
    let (mut forward, mut backward) = (roles.clone(), roles);
    forward.sort_by(|a, b| a.id.cmp(&b.id));
    backward.sort_by(|a, b| b.id.cmp(&a.id));
    assert_eq!(r.t.content_now(&wf, &forward).0, r.t.content_now(&wf, &backward).0, "roles in any order hash the same");
    assert_eq!(r.t.content_now(&wf, &forward).0, r.t.rule_content("wf-col"), "and as the approval's own hash");
    let i = viec(&r, ItemStatus::Doing);
    let rule = arm(&r, ItemStatus::Doing, 5);
    let approved = r.t.store.column_rule_get(&rule.id).unwrap().unwrap().rule_content.unwrap();
    let link = link_for(&r, &rule, &i, &approved);
    let signer = r.t.audit_signer(Class::Refused).unwrap();
    let run = r.t.wfrun_start_in(&start_for(&r, &i), &Decider::by(format!("rule:{}", rule.id)), Some(signer), Some(StartLink::Rule(&link)), None).unwrap();
    assert_eq!(r.t.store.item_of_task(&run.task_id).unwrap(), Some(i.id.clone()));
    // a rule's link is for the Việc that triggered it only
    let other = viec(&r, ItemStatus::Doing);
    let signer = r.t.audit_signer(Class::Refused).unwrap();
    let e = r.t.wfrun_start_in(&start_for(&r, &other), &Decider::by(format!("rule:{}", rule.id)), Some(signer), Some(StartLink::Rule(&link)), None).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
}

/// A start that names a Việc is still refused for every caller but the Desktop and a rule's own link (R2).
#[test]
fn a_start_that_names_a_viec_with_no_link_is_refused_for_every_other_caller() {
    let r = rig("no-link");
    let i = viec(&r, ItemStatus::Doing);
    arm(&r, ItemStatus::Doing, 5);
    let before = (tasks(&r), runs(&r).len());
    for by in ["desktop", "rule:hm-1", "rule:cr-x", "phone:d1", "extension:e"] {
        let e = r.t.wfrun_start_in(&start_for(&r, &i), &Decider::by(by), None, None, None).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "{by}");
    }
    assert_eq!((tasks(&r), runs(&r).len()), before);
}

// ---- the in-transaction compare, the extension's refusal, AC15 and AC22 ----

fn fire(r: &Rig, rule: &ColumnRule, i: &WorkItem) -> Fired {
    r.t.column_rule_fire(&rule.id, &i.id, i.rev - 1, i.rev, None)
}

fn started(f: Fired) -> String {
    match f {
        Fired::Started(run) => run,
        other => panic!("a start was expected, got {other:?}"),
    }
}

/// Ends a run by the owner's cancel and waits until its folder (and the Việc, if one) has no work going.
fn end_run(r: &Rig, run: &str, cwd: &str, item: Option<&WorkItem>) {
    r.t.wfrun_cancel(run).unwrap();
    wait_for("the folder to be free", || r.t.store.runs_going_in(cwd).unwrap() == 0);
    if let Some(i) = item {
        wait_for("the Việc to have no work", || !r.t.store.item_busy(&i.id).unwrap());
    }
}

/// A monitor with a rule that holds, in the folder `rig.other` (the column rules are in `rig.repo`).
fn monitor(r: &Rig, per_hour: u32) -> HostMonitor {
    let rule = MonitorRule { per_hour, permissions: Some(PermissionsArg { mode: Some("acceptEdits".into()), ..Default::default() }), limits: Some(LimitsArg { max_turns: Some(7), ..Default::default() }), model: None, effort: None };
    let m = HostMonitor {
        name: "Feed".into(),
        repo: r.other.clone(),
        on: false,
        every_sec: 60,
        kind: "custom".into(),
        tool: "shell".into(),
        requests: vec![MonitorRequest { argv: vec!["true".into()], ..Default::default() }],
        workflow: "wf-col".into(),
        prompt: "{{events}}".into(),
        rule: Some(rule),
        ..Default::default()
    };
    let saved = r.t.monitor_save(&m, CLIENT_DESKTOP).unwrap();
    r.t.monitor_rule_approve(&saved.id, None, CLIENT_DESKTOP).unwrap();
    r.t.store.monitors().unwrap().into_iter().map(|(x, _)| x).find(|x| x.id == saved.id).unwrap()
}

/// AC12 (security R2): the permissions an extension's workflow runs under are not the fence: a refusal of them is `failed`, and never `unfenced`, which
/// would invite the owner to allow unfenced runs.
#[test]
fn an_extensions_permission_refusal_is_failed_and_not_unfenced() {
    let r = rig("extension");
    let i = viec(&r, ItemStatus::Todo);
    let rule = arm(&r, ItemStatus::Doing, 5);
    let ext = Extension {
        id: "acme.x".into(),
        name: "Acme".into(),
        version: "1.0.0".into(),
        description: String::new(),
        source: "https://example.com/x".into(),
        permissions: ExtPermissions { level: "read".into(), commands: vec![], network: vec![], env: vec![], actions: vec![] },
        workflows: vec!["wf-col".into()],
        roles: vec![],
        mcp: vec![],
        on: vec![],
        panels: vec![],
        installed_at: "2026-12-15T00:00:00Z".into(),
    };
    r.t.store.ext_apply("acme.x", Some((&ext, None)), &[], &[], &[], &[]).unwrap();
    let before = tasks(&r);
    let moved = mv(&r, &i, ItemTarget::Doing);
    refused_with(&r, &rule, &i, &moved, "failed", before);
}

/// AC15: a monitor's rule and a column rule count their runs of the hour apart (the key is `rule:<id>`, and a monitor's id is not a column rule's).
#[test]
fn a_monitors_runs_and_a_column_rules_runs_of_the_hour_are_not_counted_against_each_other() {
    let r = rig("hour-apart");
    let items: Vec<WorkItem> = (0..3).map(|_| viec(&r, ItemStatus::Doing)).collect();
    let rule = arm(&r, ItemStatus::Doing, 2);
    let m = monitor(&r, 1);
    assert_ne!(m.id[..3], rule.id[..3], "two kinds of id");
    // the column rule's run of the hour is not the monitor's: its one run goes
    let c1 = started(fire(&r, &rule, &items[0]));
    end_run(&r, &c1, &r.repo, Some(&items[0]));
    let m1 = r.t.rule_start(&m, "x", "").expect("the monitor has a rule").expect("the column rule's run is not counted against the monitor");
    end_run(&r, &m1, &r.other, None);
    // its own run is
    let e = r.t.rule_start(&m, "x", "").unwrap().unwrap_err();
    assert!(e.contains("1 runs in the last hour"), "{e}");
    // and the monitor's run is not the column rule's: its second run goes, its third is over its own two
    let c2 = started(fire(&r, &rule, &items[1]));
    end_run(&r, &c2, &r.repo, Some(&items[1]));
    assert_eq!(fire(&r, &rule, &items[2]), Fired::Refused("hour_cap"));
    assert_eq!(r.t.store.runs_by(&format!("rule:{}", rule.id), "2000-01-01T00:00:00Z").unwrap(), 2);
    assert_eq!(r.t.store.runs_by(&format!("rule:{}", m.id), "2000-01-01T00:00:00Z").unwrap(), 1);
}

/// AC22 (V1-7): the stop ends a monitor's run, which nobody holds, and leaves a column rule's run, which is linked to a Việc, going and paused.
#[test]
fn the_stop_ends_a_monitors_run_and_leaves_a_column_rules_linked_run_paused() {
    let r = rig("sweep-classes");
    let i = viec(&r, ItemStatus::Doing);
    let rule = arm(&r, ItemStatus::Doing, 5);
    let m = monitor(&r, 5);
    let column_run = started(fire(&r, &rule, &i));
    let monitor_run = r.t.rule_start(&m, "x", "").unwrap().unwrap();
    wait_for("both steps to go", || r.held.lock().unwrap().len() == 2);
    let out = r.t.automatic_stop_and_wait(&Stopper::Cli).unwrap();
    assert_eq!((out.state.ended, out.state.failed, out.state.paused_linked), (1, 0, 1));
    let ended = r.t.wfrun_get(&monitor_run).unwrap();
    assert_eq!((ended.state, ended.end_reason.as_deref()), (crate::host_proto::RunState::Cancelled, Some("stop")), "the monitor's run is ended by the stop");
    let kept = r.t.wfrun_get(&column_run).unwrap();
    assert_eq!((kept.state, kept.end_reason), (crate::host_proto::RunState::Running, None), "the column rule's is not");
    assert_eq!(r.t.store.item_of_task(&kept.task_id).unwrap(), Some(i.id.clone()));
}

/// AC12, AC34: the compare at the insert refuses a start that the compare under the start lock let through (a run of the rule's hour appeared in
/// between): the error is the compare's, nothing is linked, no run is made, and the one root Task that was made is cancelled.
#[test]
fn a_compare_that_fails_at_the_insert_leaves_one_cancelled_root_linked_to_nothing_and_no_run() {
    let r = rig("insert-refusal");
    let i = viec(&r, ItemStatus::Doing);
    let rule = arm(&r, ItemStatus::Doing, 1);
    let holder = plain_task(&r);
    let known: Vec<String> = r.t.store.task_list(None, 1000, None).unwrap().into_iter().map(|t| t.id).collect();
    let (t, task, rid) = (r.t.clone(), holder.id.clone(), rule.id.clone());
    *r.t.column_rules.after_root.lock().unwrap() = Some(Box::new(move || {
        t.store
            .conn_for_tests()
            .execute(
                "INSERT INTO wf_runs (id, workflow_id, name, snapshot, task_id, state, ticket, trace, decided_by, created_at, ended_at) VALUES ('wr-seed-late', 'wf-col', 'n', '{}', ?1, 'done', '', '{}', ?2, ?3, ?3)",
                rusqlite::params![task, format!("rule:{rid}"), crate::host::time::now_iso()],
            )
            .unwrap();
    }));
    assert_eq!(fire(&r, &rule, &i), Fired::Refused("hour_cap"), "the word is the compare's");
    let made: Vec<Task> = r.t.store.task_list(None, 1000, None).unwrap().into_iter().filter(|t| !known.contains(&t.id)).collect();
    assert_eq!(made.len(), 1, "at most one root Task");
    assert_eq!(made[0].desired, TaskDesired::Cancelled, "and it is cancelled");
    assert_eq!(r.t.store.item_of_task(&made[0].id).unwrap(), None, "linked to nothing");
    assert!(by_rule(&r).is_empty(), "no run");
    assert!(!r.t.store.item_busy(&i.id).unwrap());
    assert!(!audit_kinds(&r).iter().any(|k| k == "wfrun.started" || k == "item.linked"));
    assert!(events(&r, "item.linked").is_empty() && events(&r, "column_rule.started").is_empty());
    assert_eq!(card_line(&r, &i.id).as_deref(), Some("hour_cap"));
}
