//! Tests of the typed assignee of a Việc (V2-5, IKE-344), written from docs/v2-agent-definitions-spec.md (section 19, the ACs AC153 to AC182, and 20.11).
//! Each name says what holds. A test has a temporary data folder of its own and a key store of its own (`MemKeys`); none touches a keychain, a Claude
//! item or the user's folders. The runs are the fake adapter's or a gated one and they hang or are cancelled: nothing here sleeps; every effect that is
//! read in the background is waited for (`waiting`) or joined (`join_triggers`).
//!
//! The text of a refusal follows the app language, so a test reads the code, and compares a text only with the function that makes it. A name here is
//! one the test sets by SQL where a command would refuse it.
//!
//! This file makes Role, Đội, department and workflow records and it reads and writes them by SQL: it is named on purpose in the scans of
//! `agent_defs_tests.rs` (the files that may name the tables and the words of the records).
use super::test_desktop;
use super::*;
use crate::host::audit::{KeySource, MemKeys, NewRow, Signer};
use crate::host::runtime::claude::sandbox::{allow_unfenced_for_tests, reading_for_tests};
use crate::host::runtime::{AdapterCaps, Outcome, RunEvent, RunHandle, RunRequest, RunSink, RuntimeAdapter, RuntimeError};
use crate::host::{NoObserver, RING_BYTES};
use crate::host_proto::RunState as WfState;
use rusqlite::types::ValueRef;
use std::path::PathBuf;
use std::time::{Duration, Instant};

type Held = Arc<Mutex<Vec<(RunRequest, Arc<dyn RunSink>)>>>;

/// The `claude` runtime of the rule tests: a step starts at once and ends when it is cancelled.
struct Gated(Held);

struct Handle(Arc<dyn RunSink>);

impl RunHandle for Handle {
    fn cancel(&self) {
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
        // pushed before `Started`: whoever sees the step running finds its request in `held`
        self.0.lock().unwrap().push((req, sink.clone()));
        sink.event(RunEvent::Started { runtime_session: None, version: None });
        Ok(Arc::new(Handle(sink)))
    }
}

struct Rig {
    t: Arc<Tasks>,
    log: Arc<EventLog>,
    keys: Arc<MemKeys>,
    d: PathBuf,
    desk: ItemDecider,
    /// The main worktree of a git folder: the repo of every Việc here.
    repo: String,
    held: Held,
}

impl Drop for Rig {
    fn drop(&mut self) {
        reading_for_tests(&self.d, None, false);
        let _ = std::fs::remove_dir_all(&self.d);
    }
}

fn folder(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("iketerm-assignee-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn git_folder(d: &Path, name: &str) -> String {
    let f = d.join(name);
    std::fs::create_dir_all(f.join(".git")).unwrap();
    std::fs::write(f.join(".git").join("config"), "").unwrap();
    crate::host::repoid::main_worktree(&f).unwrap()
}

/// A host over a folder of its own, with the Roles `dev` and `qa`, the fake runtime and the gated `claude` one.
fn rig(name: &str) -> Rig {
    let d = folder(name);
    let desk = test_desktop(&d);
    let held: Held = Arc::new(Mutex::new(vec![]));
    let mut registry = crate::host::runtime::Registry::new();
    registry.register(Arc::new(Gated(held.clone())));
    let log = EventLog::open(&d.join("events"), 1).unwrap();
    let t = Tasks::with_registry(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)), registry);
    let keys = MemKeys::new();
    t.audit_source_for_tests(KeySource::Mem(keys.clone()));
    reading_for_tests(&d, Some(None), true);
    allow_unfenced_for_tests(&d);
    for id in ["dev", "qa"] {
        t.role_save(&Role { id: id.into(), name: id.into(), instruction: format!("You are {id}."), ..Default::default() }).unwrap();
    }
    let repo = git_folder(&d, "repo");
    Rig { t, log, keys, d, desk, repo, held }
}

fn waiting(what: &str, mut f: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(60);
    while !f() {
        assert!(Instant::now() < end, "gave up waiting for {what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

// ----- the records a Việc may name -----

fn limits() -> AgentLimits {
    AgentLimits {
        runtime: "claude".into(),
        ceiling: AgentCeiling { modes: vec![RunMode::Headless], model: None, permission_modes: vec!["plan".into(), "default".into()], allow: vec!["Read".into()], deny: vec![] },
        budget: AgentBudget { max_seconds: Some(600), ..Default::default() },
    }
}

/// An available agent definition for the Role `id`.
fn agent(r: &Rig, id: &str) {
    r.t.agent_def_save(&AgentDefSave { role: id.into(), version: 0, limits: limits(), notes: AgentNotes::default() }, &r.desk).unwrap();
    move_agent(r, id, AgentState::Available);
}

fn move_agent(r: &Rig, id: &str, to: AgentState) {
    let v = r.t.agent_def_list(&r.desk).unwrap().agents.into_iter().find(|a| a.role == id).unwrap().version;
    r.t.agent_def_move(&AgentDefMove { role: id.into(), version: v, to }, &r.desk).unwrap();
}

fn mk_dept(r: &Rig, name: &str) -> Department {
    r.t.department_save(&DepartmentSave { id: String::new(), version: 0, name: name.into(), description: String::new(), lead: "dev".into(), repos: vec![] }, &r.desk).unwrap()
}

fn mk_team(r: &Rig, name: &str) -> Team {
    r.t.team_save(&TeamSave { id: String::new(), version: 0, name: name.into(), description: String::new(), lead: "dev".into(), members: vec!["dev".into()], repos: vec![], department: None }, &r.desk).unwrap()
}

const HANG: &str = r#"[{"event":"started"},{"event":"hang"}]"#;

fn stage(id: &str, step: &str, task: &str) -> Stage {
    Stage { condition: None, checks: Default::default(), id: id.into(), name: id.into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, steps: vec![WorkflowStep { retry: None, id: step.into(), role: "qa".into(), task: task.into() }], fix_loop: None, gate: String::new(), push: false }
}

/// A workflow `id` named `Flow {id}` with one auto stage whose step hangs.
fn flow(r: &Rig, id: &str) {
    r.t.workflow_save(&Workflow { id: id.into(), name: format!("Flow {id}"), description: String::new(), stages: vec![stage("s0", "p00", HANG)], builtin: None }).unwrap();
}

/// An ikeTerm use of the department for the workflow `wf`, with one folder of the rig's repo.
fn mk_use(r: &Rig, dept: &str, wf: &str) -> WorkflowUse {
    let sub = PathBuf::from(&r.repo).join("sub");
    std::fs::create_dir_all(&sub).unwrap();
    let folder = crate::host::repoid::approved_folder(sub.to_str().unwrap()).unwrap();
    r.t.workflow_use_save(&WorkflowUseSave { department: dept.into(), workflow: Some(wf.into()), folders: vec![folder], ..Default::default() }, &r.desk).unwrap()
}

fn hex32(c: char) -> String {
    c.to_string().repeat(32)
}

/// A repo use (a repo id of no repo on this machine and a file name).
fn mk_repo_use(r: &Rig, dept: &str, file: &str) -> WorkflowUse {
    r.t.workflow_use_save(&WorkflowUseSave { department: dept.into(), repo_id: Some(hex32('d')), file_name: Some(file.into()), ..Default::default() }, &r.desk).unwrap()
}

// ----- the Việc -----

fn tgt(kind: AssigneeKind, id: &str) -> AssigneeRef {
    AssigneeRef { kind, id: id.into() }
}

fn new_viec(r: &Rig, status: ItemStatus, text: Option<&str>, target: Option<AssigneeRef>) -> ItemCreate {
    ItemCreate {
        title: "A Viec".into(),
        item_type: ItemType::Task,
        description: String::new(),
        criteria: String::new(),
        status: Some(if status == ItemStatus::Backlog { ItemStatus::Backlog } else { ItemStatus::Todo }),
        parent: None,
        priority: None,
        labels: vec![],
        assignee: text.map(String::from),
        source: None,
        repo: Some(r.repo.clone()),
        assignee_target: target,
    }
}

fn create(r: &Rig, text: Option<&str>, target: Option<AssigneeRef>) -> Result<WorkItem, ErrorBody> {
    r.t.item_create(&new_viec(r, ItemStatus::Todo, text, target), &r.desk)
}

fn viec(r: &Rig, target: Option<AssigneeRef>) -> WorkItem {
    create(r, None, target).unwrap()
}

fn set_target(r: &Rig, id: &str, t: AssigneeRef) -> Result<WorkItem, ErrorBody> {
    r.t.item_edit(&ItemEdit { id: id.into(), assignee_target: Some(t), ..Default::default() }, &r.desk)
}

fn clear_assignee(r: &Rig, id: &str) -> WorkItem {
    r.t.item_edit(&ItemEdit { id: id.into(), clear: vec!["assignee".into()], ..Default::default() }, &r.desk).unwrap()
}

fn set_text(r: &Rig, id: &str, text: &str) -> Result<WorkItem, ErrorBody> {
    r.t.item_edit(&ItemEdit { id: id.into(), assignee: Some(text.into()), ..Default::default() }, &r.desk)
}

fn get(r: &Rig, id: &str) -> WorkItem {
    r.t.item_get(id, &r.desk).unwrap()
}

fn code<T: std::fmt::Debug>(x: Result<T, ErrorBody>) -> ErrorCode {
    x.unwrap_err().code
}

/// What an answer says of the typed value of a Việc: its kind and id words.
fn target_of(i: &WorkItem) -> Option<(AssigneeKind, String)> {
    i.assignee_target.as_ref().and_then(|t| Some((t.kind?, t.id.clone()?)))
}

fn now_of(i: &WorkItem) -> AssigneeNow {
    i.assignee_target.clone().expect("the answer holds a typed value")
}

// ----- by SQL -----

fn sql(r: &Rig, q: &str) {
    r.t.store.conn_for_tests().execute_batch(q).unwrap();
}

fn sql_params(r: &Rig, q: &str, p: &[&dyn rusqlite::ToSql]) {
    r.t.store.conn_for_tests().execute(q, p).unwrap();
}

/// The three columns that make the assignee of a Việc, as they are stored: the text and the typed pair.
fn stored3(r: &Rig, id: &str) -> (Option<String>, Option<String>, Option<String>) {
    r.t.store.conn_for_tests().query_row("SELECT assignee, assignee_kind, assignee_id FROM work_items WHERE id = ?1", [id], |x| Ok((x.get(0)?, x.get(1)?, x.get(2)?))).unwrap()
}

/// Every row of a table as text, by SQL.
fn dump(r: &Rig, table: &str) -> String {
    let c = r.t.store.conn_for_tests();
    let mut st = c.prepare(&format!("SELECT * FROM {table}")).unwrap();
    let n = st.column_count();
    let rows = st
        .query_map([], |row| {
            let mut out = String::new();
            for i in 0..n {
                match row.get_ref(i)? {
                    ValueRef::Null => out.push('~'),
                    ValueRef::Integer(x) => out.push_str(&x.to_string()),
                    ValueRef::Real(x) => out.push_str(&x.to_string()),
                    ValueRef::Text(b) | ValueRef::Blob(b) => out.push_str(&String::from_utf8_lossy(b)),
                }
                out.push('|');
            }
            Ok(out)
        })
        .unwrap();
    rows.map(|x| x.unwrap()).collect::<Vec<_>>().join("\n")
}

fn tables(r: &Rig) -> Vec<String> {
    let c = r.t.store.conn_for_tests();
    let mut st = c.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").unwrap();
    st.query_map([], |x| x.get::<_, String>(0)).unwrap().map(|x| x.unwrap()).collect()
}

fn count(r: &Rig, table: &str) -> i64 {
    r.t.store.conn_for_tests().query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |x| x.get(0)).unwrap()
}

/// Every table but the Việc table, the audit and the counter of the Việc, dumped.
fn outside_items(r: &Rig) -> Vec<(String, String)> {
    tables(r).into_iter().filter(|t| !["work_items", "audit_log", "work_item_counter"].contains(&t.as_str())).map(|t| (t.clone(), dump(r, &t))).collect()
}

fn events(r: &Rig, kind: &str) -> Vec<Value> {
    r.log.tail(0, 100_000).into_iter().filter(|e| e["type"] == kind).collect()
}

fn set_role_name(r: &Rig, id: &str, name: &str) {
    let json: String = r.t.store.conn_for_tests().query_row("SELECT json FROM wf_roles WHERE id = ?1", [id], |x| x.get(0)).unwrap();
    let mut v: Value = serde_json::from_str(&json).unwrap();
    v["name"] = json!(name);
    sql_params(r, "UPDATE wf_roles SET json = ?1 WHERE id = ?2", &[&v.to_string(), &id]);
}

fn set_agent_state(r: &Rig, id: &str, word: &str) {
    sql_params(r, "UPDATE agent_defs SET state = ?1 WHERE role_id = ?2", &[&word, &id]);
}

/// The name words a target of each kind has, in the order of `AssigneeKind`: what the old text is made of.
struct Targets {
    agent: AssigneeRef,
    team: AssigneeRef,
    used: AssigneeRef,
    dept: String,
}

impl Targets {
    fn all(&self) -> [(&'static str, AssigneeRef, &'static str); 3] {
        [("agent", self.agent.clone(), "dev"), ("team", self.team.clone(), "Core"), ("use", self.used.clone(), "Flow wf-a")]
    }
}

/// The world most tests start from: an available agent `dev`, an Đội `Core` and an ikeTerm use of the workflow `wf-a` (named `Flow wf-a`).
fn world(r: &Rig) -> Targets {
    agent(r, "dev");
    let dept = mk_dept(r, "Eng");
    let team = mk_team(r, "Core");
    flow(r, "wf-a");
    let used = mk_use(r, &dept.id, "wf-a");
    Targets { agent: tgt(AssigneeKind::Agent, "dev"), team: tgt(AssigneeKind::Team, &team.id), used: tgt(AssigneeKind::Use, &used.id), dept: dept.id }
}

// ============================ AC154: setting ============================

#[test]
fn a_typed_assignee_of_each_kind_is_set_replaced_and_cleared_and_every_read_answers_it() {
    let r = rig("a154");
    let w = world(&r);
    let all = w.all();
    for (i, (kind, t, name)) in all.iter().enumerate() {
        let made = viec(&r, Some(t.clone()));
        assert_eq!((made.assignee.as_deref(), target_of(&made)), (Some(*name), Some((t.kind, t.id.clone()))), "a create of {kind}");
        let n = now_of(&made);
        assert!(!n.missing && !n.unreadable && !n.workflow_missing, "{n:?}");
        // the four reads answer the same value
        let page = r.t.item_list(&ItemList::default(), &r.desk).unwrap();
        let (card, detail) = (r.t.item_board(&ItemList::default(), &r.desk).unwrap(), r.t.item_detail(&made.id, &r.desk).unwrap());
        assert_eq!(get(&r, &made.id).assignee_target, made.assignee_target);
        assert_eq!(page.iter().find(|x| x.id == made.id).unwrap().assignee_target, made.assignee_target);
        assert_eq!(card.cards.iter().find(|c| c.item.id == made.id).unwrap().item.assignee_target, made.assignee_target);
        assert_eq!(detail.card.item.assignee_target, made.assignee_target);
        // an edit replaces it by the next kind, then removes it
        let (_, next, next_name) = &all[(i + 1) % 3];
        let replaced = set_target(&r, &made.id, next.clone()).unwrap();
        assert_eq!((replaced.assignee.as_deref(), target_of(&replaced)), (Some(*next_name), Some((next.kind, next.id.clone()))));
        let cleared = clear_assignee(&r, &made.id);
        assert_eq!((cleared.assignee, cleared.assignee_target), (None, None));
        assert_eq!(stored3(&r, &made.id), (None, None, None));
        // and sets it again on a Việc that had none
        let again = set_target(&r, &made.id, t.clone()).unwrap();
        assert_eq!((again.assignee.as_deref(), target_of(&again)), (Some(*name), Some((t.kind, t.id.clone()))));
    }
}

// ============================ AC155: shape and unknown keys ============================

#[test]
fn a_typed_assignee_of_a_bad_shape_or_beside_the_text_is_refused_before_any_read_and_a_bad_key_does_not_decode() {
    let r = rig("a155");
    let w = world(&r);
    let made = viec(&r, None);
    let before = (dump(&r, "work_items"), r.t.store.audit_rows().unwrap().len(), r.log.tail(0, 100_000).len());
    let long = "a".repeat(65);
    // each id is well formed for no reader; none is a record that is not there (which is `NotFound`), so `InvalidArgs` is the shape's
    for bad in ["", long.as_str(), "a b", "a/b", "é", "a.b", "../x"] {
        for kind in [AssigneeKind::Agent, AssigneeKind::Team, AssigneeKind::Use] {
            assert_eq!(code(r.t.item_create(&new_viec(&r, ItemStatus::Todo, None, Some(tgt(kind, bad))), &r.desk)), ErrorCode::InvalidArgs, "{bad:?}");
            assert_eq!(code(set_target(&r, &made.id, tgt(kind, bad))), ErrorCode::InvalidArgs, "{bad:?}");
        }
    }
    // a well formed id of a record that is not there is the record's refusal, so the shape's refusal above did not wait for a read
    assert_eq!(code(set_target(&r, &made.id, tgt(AssigneeKind::Team, "dev"))), ErrorCode::NotFound);
    // beside the text, and beside a clear of it
    let t = w.team.clone();
    assert_eq!(code(r.t.item_create(&new_viec(&r, ItemStatus::Todo, Some("Lan"), Some(t.clone())), &r.desk)), ErrorCode::InvalidArgs);
    let both = ItemEdit { id: made.id.clone(), assignee: Some("Lan".into()), assignee_target: Some(t.clone()), ..Default::default() };
    assert_eq!(code(r.t.item_edit(&both, &r.desk)), ErrorCode::InvalidArgs);
    let clear_both = ItemEdit { id: made.id.clone(), clear: vec!["assignee".into()], assignee_target: Some(t), ..Default::default() };
    assert_eq!(code(r.t.item_edit(&clear_both, &r.desk)), ErrorCode::InvalidArgs);
    assert_eq!((dump(&r, "work_items"), r.t.store.audit_rows().unwrap().len(), r.log.tail(0, 100_000).len()), before, "every refusal wrote nothing, the NotFound one included");
    // serde: the kinds and the keys that are not there do not decode (the connection is dropped by the host's decoder, nothing reaches a command)
    for kind in ["department", "person", "Agent", "", "name"] {
        assert!(serde_json::from_value::<AssigneeRef>(json!({ "kind": kind, "id": "x" })).is_err(), "{kind}");
    }
    for key in ["name", "state", "lead", "members", "decider", "decidedBy"] {
        assert!(serde_json::from_value::<AssigneeRef>(json!({ "kind": "agent", "id": "x", key: "y" })).is_err(), "{key}");
        let mut c = serde_json::to_value(new_viec(&r, ItemStatus::Todo, None, Some(tgt(AssigneeKind::Agent, "x")))).unwrap();
        c["assigneeTarget"][key] = json!("y");
        assert!(serde_json::from_value::<ItemCreate>(c).is_err(), "{key}");
    }
    let ok = new_viec(&r, ItemStatus::Todo, None, Some(tgt(AssigneeKind::Use, "wu-1")));
    let wire = serde_json::to_value(&ok).unwrap();
    assert_eq!(wire["assigneeTarget"], json!({ "kind": "use", "id": "wu-1" }), "the key is on the wire, so a test of the decoder fails without the field");
    assert_eq!(serde_json::from_value::<ItemCreate>(wire).unwrap(), ok);
}

// ============================ AC156: exactly one assignee ============================

#[derive(Clone, Copy, Debug, PartialEq)]
enum Held1 {
    Nobody,
    Name,
    Agent,
    Team,
    Use,
}

const HELD: [Held1; 5] = [Held1::Nobody, Held1::Name, Held1::Agent, Held1::Team, Held1::Use];

fn held_target(w: &Targets, h: Held1) -> Option<AssigneeRef> {
    match h {
        Held1::Nobody | Held1::Name => None,
        Held1::Agent => Some(w.agent.clone()),
        Held1::Team => Some(w.team.clone()),
        Held1::Use => Some(w.used.clone()),
    }
}

#[test]
fn a_viec_holds_exactly_one_assignee_after_each_of_the_25_ordered_writes() {
    let r = rig("a156");
    let w = world(&r);
    let name_of = |h: Held1| match h {
        Held1::Nobody => None,
        Held1::Name => Some("Lan"),
        Held1::Agent => Some("dev"),
        Held1::Team => Some("Core"),
        Held1::Use => Some("Flow wf-a"),
    };
    let mut n = 0;
    for from in HELD {
        for to in HELD {
            n += 1;
            let made = create(&r, (from == Held1::Name).then_some("Lan"), held_target(&w, from)).unwrap();
            let moved = match (to, held_target(&w, to)) {
                (Held1::Nobody, _) => clear_assignee(&r, &made.id),
                (Held1::Name, _) => set_text(&r, &made.id, "Lan").unwrap(),
                (_, Some(t)) => set_target(&r, &made.id, t).unwrap(),
                (_, None) => unreachable!(),
            };
            let (text, kind, id) = stored3(&r, &moved.id);
            assert_eq!(text.as_deref(), name_of(to), "{from:?} to {to:?}");
            match held_target(&w, to) {
                None => assert_eq!((kind.clone(), id.clone(), moved.assignee_target.clone()), (None, None, None), "{from:?} to {to:?}: a name or nobody leaves no typed value"),
                Some(t) => assert_eq!((kind.as_deref(), id.as_deref()), (Some(t.kind.as_str()), Some(t.id.as_str())), "{from:?} to {to:?}"),
            }
            assert_eq!(kind.is_some(), id.is_some(), "both columns are NULL or both are set");
        }
    }
    assert_eq!(n, 25);
}

// ============================ AC157: an agent must be available when it is new ============================

/// What a refusal of a write must leave alone: the Việc table, the audit and the log.
fn written(r: &Rig) -> (String, usize, usize) {
    (dump(r, "work_items"), r.t.store.audit_rows().unwrap().len(), r.log.tail(0, 100_000).len())
}

#[test]
fn an_agent_new_in_the_write_must_be_available_and_every_other_state_is_refused() {
    let r = rig("a157");
    agent(&r, "dev");
    r.t.role_save(&Role { id: "zebra9".into(), name: "Zebra Name".into(), instruction: "z".into(), ..Default::default() }).unwrap();
    agent(&r, "zebra9");
    let target = tgt(AssigneeKind::Agent, "zebra9");
    let made = viec(&r, None);
    // every state the host knows, from an exhaustive match so a new one is a compile error here
    let word = |s: AgentState| match s {
        AgentState::Draft => "draft",
        AgentState::Configured => "configured",
        AgentState::Available => "available",
        AgentState::Paused => "paused",
        AgentState::Terminated => "terminated",
    };
    let states = [AgentState::Draft, AgentState::Configured, AgentState::Available, AgentState::Paused, AgentState::Terminated];
    for s in states {
        set_agent_state(&r, "zebra9", word(s));
        let before = written(&r);
        let (c, e) = (r.t.item_create(&new_viec(&r, ItemStatus::Todo, None, Some(target.clone())), &r.desk), set_target(&r, &made.id, target.clone()));
        if s == AgentState::Available {
            assert_eq!(target_of(&c.unwrap()), Some((AssigneeKind::Agent, "zebra9".into())));
            assert!(e.is_ok());
            clear_assignee(&r, &made.id);
            continue;
        }
        for x in [c.map(|_| ()), e.map(|_| ())] {
            let err = x.unwrap_err();
            assert_eq!(err.code, ErrorCode::InvalidArgs, "{s:?}");
            assert!(!err.message.contains("zebra9") && !err.message.contains("Zebra"), "the text echoes no id or name: {}", err.message);
        }
        assert_eq!(written(&r), before, "{s:?} wrote nothing");
    }
    // a state word the host does not know, and a record whose bound content does not parse, are not available either
    for (what, q) in [("a word", "UPDATE agent_defs SET state = 'bogus' WHERE role_id = 'zebra9'"), ("a broken enforced", "UPDATE agent_defs SET state = 'available', enforced = '{' WHERE role_id = 'zebra9'")] {
        sql(&r, q);
        let before = written(&r);
        assert_eq!(code(set_target(&r, &made.id, target.clone())), ErrorCode::InvalidArgs, "{what}");
        assert_eq!(code(r.t.item_create(&new_viec(&r, ItemStatus::Todo, None, Some(target.clone())), &r.desk)), ErrorCode::InvalidArgs, "{what}");
        assert_eq!(written(&r), before);
    }
    // a Role with no record, and an id that is no Role: `NotFound`
    r.t.role_save(&Role { id: "norec".into(), name: "No Record".into(), instruction: "n".into(), ..Default::default() }).unwrap();
    let before = written(&r);
    for id in ["norec", "zz-none"] {
        assert_eq!(code(set_target(&r, &made.id, tgt(AssigneeKind::Agent, id))), ErrorCode::NotFound, "{id}");
        assert_eq!(code(r.t.item_create(&new_viec(&r, ItemStatus::Todo, None, Some(tgt(AssigneeKind::Agent, id))), &r.desk)), ErrorCode::NotFound, "{id}");
    }
    assert_eq!(written(&r), before);
}

// ============================ AC158: an Đội needs only to exist ============================

#[test]
fn a_team_needs_only_to_exist_whatever_its_lead_and_members() {
    let r = rig("a158");
    let w = world(&r);
    agent(&r, "qa");
    let dept = mk_dept(&r, "Other");
    let team2 = r.t.team_save(&TeamSave { id: String::new(), version: 0, name: "Second".into(), description: String::new(), lead: "qa".into(), members: vec!["dev".into(), "qa".into()], repos: vec![], department: Some(dept.id) }, &r.desk).unwrap();
    // the lead and every member are paused, terminated or have no record at all
    set_agent_state(&r, "dev", "paused");
    let a = set_target(&r, &viec(&r, None).id, w.team.clone()).unwrap();
    assert_eq!((a.assignee.as_deref(), target_of(&a)), (Some("Core"), Some((AssigneeKind::Team, w.team.id.clone()))));
    sql(&r, "UPDATE agent_defs SET state = 'terminated'");
    sql(&r, "DELETE FROM agent_defs");
    let b = create(&r, None, Some(tgt(AssigneeKind::Team, &team2.id))).unwrap();
    assert_eq!((b.assignee.as_deref(), now_of(&b).missing), (Some("Second"), false), "an Đội of a department and of no record");
    // nothing about the lead or the members is read: a row whose lists are not JSON passes as well
    sql_params(&r, "UPDATE teams SET lead = '', members = 'not json', repos = '{' WHERE id = ?1", &[&w.team.id]);
    assert!(create(&r, None, Some(w.team.clone())).is_ok());
    // an Đội that is not there
    let before = written(&r);
    assert_eq!(code(create(&r, None, Some(tgt(AssigneeKind::Team, "tm-000000000000")))), ErrorCode::NotFound);
    assert_eq!(code(set_target(&r, &a.id, tgt(AssigneeKind::Team, "tm-000000000000"))), ErrorCode::NotFound);
    assert_eq!(written(&r), before);
}

// ============================ AC159: a use must exist and be usable ============================

#[test]
fn a_use_must_exist_and_an_iketerm_use_needs_its_workflow_while_a_repo_use_passes() {
    let r = rig("a159");
    let w = world(&r);
    let made = viec(&r, None);
    flow(&r, "wf-b");
    let gone = mk_use(&r, &w.dept, "wf-b");
    flow(&r, "wf-c");
    let bad = mk_use(&r, &w.dept, "wf-c");
    let repo_use = mk_repo_use(&r, &w.dept, "agent-file.md");
    assert!(set_target(&r, &made.id, w.used.clone()).is_ok(), "an ikeTerm use with its workflow passes");
    let on_repo = set_target(&r, &made.id, tgt(AssigneeKind::Use, &repo_use.id)).unwrap();
    assert_eq!(on_repo.assignee.as_deref(), Some("agent-file.md"), "a repo use passes, for a repo id of no repo on this machine, and its text is the file name");
    r.t.workflow_delete("wf-b").unwrap();
    sql_params(&r, "UPDATE workflow_uses SET folders = 'nope' WHERE id = ?1", &[&bad.id]);
    let before = written(&r);
    for (id, want) in [(gone.id.as_str(), ErrorCode::InvalidArgs), (bad.id.as_str(), ErrorCode::InvalidArgs), ("wu-000000000000", ErrorCode::NotFound)] {
        assert_eq!(code(set_target(&r, &made.id, tgt(AssigneeKind::Use, id))), want, "{id}");
        assert_eq!(code(create(&r, None, Some(tgt(AssigneeKind::Use, id)))), want, "{id}");
    }
    assert_eq!(written(&r), before, "every refusal wrote nothing");
}

// ============================ AC160: a kept target is not checked again ============================

/// The edits that leave the typed pair and the text byte-equal: the title, a move, the description and the labels.
fn leave_alone(r: &Rig, id: &str) {
    let before = stored3(r, id);
    let edit = |f: &dyn Fn(&mut ItemEdit)| {
        let mut e = ItemEdit { id: id.into(), ..Default::default() };
        f(&mut e);
        r.t.item_edit(&e, &r.desk).unwrap()
    };
    edit(&|e| e.title = Some("A new title".into()));
    edit(&|e| e.description = Some("A description".into()));
    edit(&|e| e.labels = Some(vec!["one".into()]));
    let i = get(r, id);
    r.t.item_move_by(&ItemMove { id: id.into(), to: ItemTarget::Doing, shown_status: i.status, shown_rev: i.rev }, &r.desk).unwrap();
    r.t.join_triggers();
    assert_eq!(stored3(r, id), before, "the pair and the text are byte-equal after those edits");
}

#[test]
fn a_kept_target_is_not_checked_again_and_a_resend_refreshes_the_text_only_when_the_name_reads() {
    // (what happens to the target, the kind, the name now after a rename or None when the name cannot be read)
    let cases = ["agent paused", "agent terminated", "team lead paused", "use workflow deleted", "terminated agent without a Role"];
    for (n, case) in cases.iter().enumerate() {
        let r = rig(&format!("a160-{n}"));
        let w = world(&r);
        let (t, old, renamed): (AssigneeRef, &str, Option<&str>) = match *case {
            "agent paused" | "agent terminated" => (w.agent.clone(), "dev", Some("Dev Renamed")),
            "team lead paused" => (w.team.clone(), "Core", Some("Core Renamed")),
            "use workflow deleted" => (w.used.clone(), "Flow wf-a", None),
            _ => (w.agent.clone(), "dev", None),
        };
        let made = viec(&r, Some(t.clone()));
        assert_eq!(made.assignee.as_deref(), Some(old));
        match *case {
            "agent paused" | "team lead paused" => set_agent_state(&r, "dev", "paused"),
            "agent terminated" => set_agent_state(&r, "dev", "terminated"),
            "use workflow deleted" => r.t.workflow_delete("wf-a").unwrap(),
            _ => {
                set_agent_state(&r, "dev", "terminated");
                sql(&r, "DELETE FROM wf_roles WHERE id = 'dev'");
            }
        }
        leave_alone(&r, &made.id);
        match (*case, renamed) {
            ("team lead paused", Some(name)) => sql_params(&r, "UPDATE teams SET name = ?1 WHERE id = ?2", &[&name, &w.team.id]),
            (_, Some(name)) => set_role_name(&r, "dev", name),
            _ => {}
        }
        let again = set_target(&r, &made.id, t.clone()).unwrap_or_else(|e| panic!("{case}: a resend of the kept target is not checked: {e:?}"));
        assert_eq!(again.assignee.as_deref(), Some(renamed.unwrap_or(old)), "{case}");
        assert_eq!(target_of(&again), Some((t.kind, t.id.clone())), "{case}");
        // a different target is checked as new
        if *case == "agent paused" {
            agent(&r, "qa");
            set_agent_state(&r, "qa", "paused");
            let before = stored3(&r, &made.id);
            assert_eq!(code(set_target(&r, &made.id, tgt(AssigneeKind::Agent, "qa"))), ErrorCode::InvalidArgs);
            assert_eq!(stored3(&r, &made.id), before);
        }
    }
}

// ============================ AC161: the check and the write are one transaction ============================

/// The same Desktop as `r.desk`, to move into a hook that runs on the thread of the write.
fn desk2(r: &Rig) -> ItemDecider {
    ItemDecider::raw(CLIENT_DESKTOP, r.desk.id())
}

#[test]
fn a_change_of_the_target_in_the_window_refuses_the_write_and_leaves_the_viec_as_it_was() {
    // (the cause, what it does to the target of the write, the refusal the write gets)
    let causes = [("agent paused", ErrorCode::InvalidArgs), ("agent terminated", ErrorCode::InvalidArgs), ("team deleted", ErrorCode::NotFound), ("use deleted", ErrorCode::NotFound), ("workflow deleted", ErrorCode::InvalidArgs)];
    for (cause, want) in causes {
        // `card`: an edit with a card of the bot (IKE-521)
        for way in ["create", "edit", "card"] {
            let r = rig(&format!("a161-{}-{way}", cause.replace(' ', "-")));
            let w = world(&r);
            let made = viec(&r, None);
            let target = match cause {
                "agent paused" | "agent terminated" => w.agent.clone(),
                "team deleted" => w.team.clone(),
                _ => w.used.clone(),
            };
            let (tasks, d, ids) = (r.t.clone(), desk2(&r), (w.team.id.clone(), w.used.id.clone()));
            let hook: Arc<dyn Fn() + Send + Sync> = Arc::new(move || match cause {
                "agent paused" | "agent terminated" => {
                    let v = tasks.agent_def_list(&d).unwrap().agents.iter().find(|a| a.role == "dev").unwrap().version;
                    let to = if cause == "agent paused" { AgentState::Paused } else { AgentState::Terminated };
                    tasks.agent_def_move(&AgentDefMove { role: "dev".into(), version: v, to }, &d).unwrap();
                }
                "team deleted" => tasks.team_delete(&RecordDelete { id: ids.0.clone(), version: 1 }, &d).unwrap(),
                "use deleted" => tasks.workflow_use_delete(&RecordDelete { id: ids.1.clone(), version: 1 }, &d).unwrap(),
                _ => tasks.workflow_delete("wf-a").unwrap(),
            });
            let shown = shown_of(&r.t, &r.desk, &made.id);
            let before = dump(&r, "work_items");
            r.t.items.set_after_check(Some(hook));
            let out = match way {
                "create" => create(&r, None, Some(target)),
                "edit" => set_target(&r, &made.id, target),
                _ => press(&r, &made.id, &target, &shown),
            };
            r.t.items.set_after_check(None);
            assert_eq!(out.unwrap_err().code, want, "{cause}, {way}");
            assert_eq!(dump(&r, "work_items"), before, "{cause}, {way}: the Việc is as it was and none was made");
        }
    }
    // nothing in the window: the same write passes, and the hook did run between the two checks
    let r = rig("a161-none");
    let w = world(&r);
    let made = viec(&r, None);
    let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let c = calls.clone();
    r.t.items.set_after_check(Some(Arc::new(move || {
        c.fetch_add(1, Ordering::SeqCst);
    })));
    assert!(set_target(&r, &made.id, w.agent.clone()).is_ok());
    r.t.items.set_after_check(None);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

// ============================ AC162: the text is the name, cut at 80 characters ============================

#[test]
fn the_text_is_the_name_trimmed_cut_at_80_characters_and_trimmed_again_and_a_rename_rewrites_no_viec() {
    let r = rig("a162");
    let w = world(&r);
    let repo_use = mk_repo_use(&r, &w.dept, "file.md");
    let long = "n".repeat(120);
    let spaced = format!("{} {}", "a".repeat(79), "b".repeat(40));
    let names: [(&str, String); 3] = [("  Padded  ", "Padded".into()), (long.as_str(), "n".repeat(80)), (spaced.as_str(), "a".repeat(79))];
    let kinds: [(&str, AssigneeRef); 4] = [("agent", w.agent.clone()), ("team", w.team.clone()), ("use", w.used.clone()), ("repo use", tgt(AssigneeKind::Use, &repo_use.id))];
    for (kind, t) in &kinds {
        for (name, want) in &names {
            match *kind {
                "agent" => set_role_name(&r, "dev", name),
                "team" => sql_params(&r, "UPDATE teams SET name = ?1 WHERE id = ?2", &[name, &t.id]),
                "use" => sql_params(&r, "UPDATE wf_workflows SET name = ?1 WHERE id = 'wf-a'", &[name]),
                _ => sql_params(&r, "UPDATE workflow_uses SET file_name = ?1 WHERE id = ?2", &[name, &t.id]),
            }
            let made = viec(&r, Some(t.clone()));
            let text = made.assignee.clone().expect("a text");
            assert_eq!(&text, want, "{kind}: {name:?}");
            assert!(text.chars().count() <= 80 && text == text.trim() && !text.chars().any(char::is_control), "{kind}: the line rule of the Việc holds");
            // a rename rewrites no Việc: the whole row (text, rev, times, pair) is byte-equal and the answer holds the same typed id. The rename goes
            // through the command of each record, as a person makes it, and not through SQL.
            let row = row_of(&r, &made.id);
            rename(&r, kind, t, "Renamed");
            assert_eq!(row_of(&r, &made.id), row, "{kind}: the Việc row after a rename");
            assert_eq!(target_of(&get(&r, &made.id)), Some((t.kind, t.id.clone())), "{kind}");
        }
    }
}

/// The whole row of a Việc as text, by SQL.
fn row_of(r: &Rig, id: &str) -> String {
    dump(r, "work_items").lines().filter(|l| l.starts_with(&format!("{id}|"))).collect::<Vec<_>>().join("\n")
}

/// The record a typed assignee of `kind` names, renamed through its own command: the Role, the Đội, the workflow of an ikeTerm use, the file of a repo use.
fn rename(r: &Rig, kind: &str, t: &AssigneeRef, name: &str) {
    match kind {
        "agent" => {
            r.t.role_save(&Role { id: "dev".into(), name: name.into(), instruction: "You are dev.".into(), ..Default::default() }).unwrap();
        }
        "team" => {
            let team = r.t.team_list(&r.desk).unwrap().teams.into_iter().find(|x| x.id == t.id).unwrap();
            r.t.team_save(&TeamSave { id: team.id, version: team.version, name: name.into(), description: team.description, lead: team.lead, members: team.members, repos: team.repos, department: team.department }, &r.desk).unwrap();
        }
        "use" => {
            let mut wf = r.t.workflow_get("wf-a").unwrap();
            wf.name = name.into();
            r.t.workflow_save(&wf).unwrap();
        }
        _ => {
            let u = r.t.workflow_use_list(&r.desk).unwrap().uses.into_iter().find(|x| x.id == t.id).unwrap();
            r.t.workflow_use_save(&WorkflowUseSave { id: u.id, version: u.version, department: u.department, team: u.team, workflow: u.workflow, folders: vec![], repo_id: u.repo_id, file_name: Some(format!("{name}.md")) }, &r.desk).unwrap();
        }
    }
}

// ============================ AC163: the text path of an older Desktop ============================

#[test]
fn an_older_desktops_text_clears_the_typed_value_unless_it_equals_the_stored_text() {
    let r = rig("a163");
    let w = world(&r);
    let made = viec(&r, Some(w.agent.clone()));
    let typed = stored3(&r, &made.id);
    assert_eq!(typed, (Some("dev".into()), Some("agent".into()), Some("dev".into())));
    // the same text, with or without outer space, changes nothing in either column; so does an edit that does not touch the assignee
    set_text(&r, &made.id, "dev").unwrap();
    assert_eq!(stored3(&r, &made.id), typed);
    set_text(&r, &made.id, "  dev ").unwrap();
    assert_eq!(stored3(&r, &made.id), typed);
    r.t.item_edit(&ItemEdit { id: made.id.clone(), title: Some("Other".into()), ..Default::default() }, &r.desk).unwrap();
    assert_eq!(stored3(&r, &made.id), typed);
    // another text stores it and ends the typed value
    let named = set_text(&r, &made.id, "Lan").unwrap();
    assert_eq!((stored3(&r, &made.id), named.assignee_target), ((Some("Lan".into()), None, None), None));
    // a clear empties the text and both columns
    set_target(&r, &made.id, w.team.clone()).unwrap();
    clear_assignee(&r, &made.id);
    assert_eq!(stored3(&r, &made.id), (None, None, None));
    // a create with a text and no typed key stores no typed value
    let c = create(&r, Some("Lan"), None).unwrap();
    assert_eq!(stored3(&r, &c.id), (Some("Lan".into()), None, None));
}

// ============================ AC164: the answer shows the target as it is now ============================

#[test]
fn the_answer_shows_the_target_as_it_is_now_and_the_viec_row_stays_byte_equal() {
    let r = rig("a164");
    let w = world(&r);
    // an agent: the state word now after each command, then the words that SQL makes
    let a = viec(&r, Some(w.agent.clone()));
    let check = |what: &str, want: MemberState| {
        let before = dump(&r, "work_items");
        let n = now_of(&get(&r, &a.id));
        assert_eq!((n.state, n.missing, n.unreadable), (Some(want), false, false), "{what}");
        assert_eq!(dump(&r, "work_items"), before, "{what}: the Việc's row (every column) is byte-equal after the read");
    };
    check("available", MemberState::Available);
    move_agent(&r, "dev", AgentState::Paused);
    check("paused", MemberState::Paused);
    move_agent(&r, "dev", AgentState::Terminated);
    check("terminated", MemberState::Terminated);
    for (word, want) in [("draft", MemberState::Draft), ("configured", MemberState::Configured), ("bogus", MemberState::Unreadable)] {
        set_agent_state(&r, "dev", word);
        check(word, want);
    }
    sql(&r, "UPDATE agent_defs SET state = 'available', enforced = '{'");
    check("a content that does not parse", MemberState::Unreadable);
    let before = dump(&r, "work_items");
    sql(&r, "DELETE FROM agent_defs");
    let n = now_of(&get(&r, &a.id));
    assert_eq!((n.missing, n.state), (true, None), "a record deleted by SQL is missing");
    assert_eq!(dump(&r, "work_items"), before);
    // an Đội and a use
    let t = viec(&r, Some(w.team.clone()));
    assert!(!now_of(&get(&r, &t.id)).missing);
    sql(&r, "DELETE FROM teams");
    assert!(now_of(&get(&r, &t.id)).missing);
    let u = viec(&r, Some(w.used.clone()));
    let n = now_of(&get(&r, &u.id));
    assert_eq!((n.missing, n.workflow_missing), (false, false));
    let json = serde_json::to_value(get(&r, &u.id)).unwrap();
    assert!(json["assigneeTarget"].get("workflowMissing").is_none(), "absent when the workflow exists");
    let before = dump(&r, "work_items");
    r.t.workflow_delete("wf-a").unwrap();
    let n = now_of(&get(&r, &u.id));
    assert_eq!((n.missing, n.workflow_missing), (false, true));
    sql(&r, "DELETE FROM workflow_uses");
    let n = now_of(&get(&r, &u.id));
    assert_eq!((n.missing, n.workflow_missing), (true, false));
    assert_eq!(dump(&r, "work_items"), before, "the use's row is byte-equal");
    // a Việc with no typed value answers with no such key
    let plain = serde_json::to_value(viec(&r, None)).unwrap();
    assert!(plain.get("assigneeTarget").is_none());
}

// ============================ AC165: the page fits ============================

mod trace {
    use rusqlite::trace::TraceEvent;
    use std::cell::RefCell;

    thread_local! {
        pub static STATEMENTS: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
    }

    /// The trace of a connection takes a plain function; the list is of this thread, so tests that run side by side do not mix.
    pub fn record(e: TraceEvent<'_>) {
        if let TraceEvent::Stmt(_, sql) = e {
            STATEMENTS.with(|v| v.borrow_mut().push(sql.to_string()));
        }
    }
}

#[test]
fn a_page_of_200_typed_viec_fits_one_frame_and_reads_each_distinct_target_once() {
    use rusqlite::trace::TraceEventCodes;
    let r = rig("a165");
    let long_id = "a".repeat(64);
    r.t.role_save(&Role { id: long_id.clone(), name: "Long".into(), instruction: "l".into(), ..Default::default() }).unwrap();
    agent(&r, &long_id);
    agent(&r, "dev");
    let team = mk_team(&r, "Core");
    let k = Signer::test();
    let fp = r.desk.id().to_string();
    for i in 0..200 {
        let target = if i % 2 == 0 { tgt(AssigneeKind::Agent, &long_id) } else { tgt(AssigneeKind::Team, &team.id) };
        let n = NewItem { title: format!("v{i}"), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: ItemStatus::Todo, parent: None, priority: 0, labels: vec![], assignee: None, source: None, repo: None, target: Some(target) };
        r.t.store.item_create(&n, "desktop", &fp, &k).unwrap();
    }
    // the longest state
    set_agent_state(&r, &long_id, "terminated");
    r.t.store.conn_for_tests().trace_v2(TraceEventCodes::SQLITE_TRACE_STMT, Some(trace::record));
    trace::STATEMENTS.with(|v| v.borrow_mut().clear());
    let page = r.t.item_page(&ItemList { limit: Some(200), ..Default::default() }, &r.desk);
    let seen = trace::STATEMENTS.with(|v| v.borrow().clone());
    r.t.store.conn_for_tests().trace_v2(TraceEventCodes::empty(), None);
    let (items, next) = page.unwrap();
    assert_eq!((items.len(), next), (200, None), "the page is cut by `cut_page` as today and this one fits");
    let frame = serde_json::to_vec(&ItemListOk { items: items.clone(), next: None }).unwrap();
    assert!(frame.len() < MAX_FRAME, "{} bytes", frame.len());
    assert!(items.iter().all(|i| i.assignee_target.is_some()));
    let agent_states = items.iter().filter_map(|i| i.assignee_target.as_ref()).filter(|t| t.state == Some(MemberState::Terminated)).count();
    assert_eq!(agent_states, 100);
    let reads = |table: &str| seen.iter().filter(|q| q.contains(&format!("FROM {table}"))).count();
    assert_eq!((reads("agent_defs"), reads("teams")), (1, 1), "each distinct target is read once, not once for each Việc: {seen:?}");
    // then pages that ARE cut: 120 Việc of 12 KB each (a long label each, written by the store) fill the 512 KiB of a page before its 200 rows.
    // They are dated before the 200 (rows of the same second are ordered by their random id), so page 1 is always a full page that is not cut
    // and gives no `next` although rows follow
    set_agent_state(&r, &long_id, "available");
    for i in 0..120 {
        let target = if i % 2 == 0 { tgt(AssigneeKind::Agent, &long_id) } else { tgt(AssigneeKind::Team, &team.id) };
        let n = NewItem { title: format!("big{i}"), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: ItemStatus::Todo, parent: None, priority: 0, labels: vec!["x".repeat(12_000)], assignee: None, source: None, repo: None, target: Some(target) };
        r.t.store.item_create(&n, "desktop", &fp, &k).unwrap();
    }
    assert_eq!(r.t.store.conn_for_tests().execute("UPDATE work_items SET updated_at = '2000-01-01T00:00:00Z' WHERE title LIKE 'big%'", []).unwrap(), 120);
    set_agent_state(&r, &long_id, "terminated");
    let page_of = |before: Option<String>| {
        r.t.store.conn_for_tests().trace_v2(TraceEventCodes::SQLITE_TRACE_STMT, Some(trace::record));
        trace::STATEMENTS.with(|v| v.borrow_mut().clear());
        let page = r.t.item_page(&ItemList { limit: Some(200), before, ..Default::default() }, &r.desk);
        let seen = trace::STATEMENTS.with(|v| v.borrow().clone());
        r.t.store.conn_for_tests().trace_v2(TraceEventCodes::empty(), None);
        (page.unwrap(), seen)
    };
    // read on as the app does until the rows are all read: each page fits a frame and reads each distinct target once
    let mut pages: Vec<(Vec<WorkItem>, Option<String>)> = vec![];
    let mut before = None;
    loop {
        let ((page, next), seen) = page_of(before.take());
        assert!(!page.is_empty() && pages.len() < 10, "the cursor moves on");
        let frame = serde_json::to_vec(&ItemListOk { items: page.clone(), next: next.clone() }).unwrap();
        assert!(frame.len() < MAX_FRAME, "{} bytes", frame.len());
        let reads = |table: &str| seen.iter().filter(|q| q.contains(&format!("FROM {table}"))).count();
        assert_eq!((reads("agent_defs"), reads("teams")), (1, 1), "each distinct target is read once on each page: {seen:?}");
        if let Some(n) = &next {
            assert_eq!(page.last().map(|i| &i.id), Some(n), "the cursor is the last row");
        }
        // the app's rule (`pageNext`, src/lib/viecPoll.ts): `next` is given only for a cut page, and a full page goes on from its last row
        before = next.clone().or_else(|| page.last().filter(|_| page.len() == 200).map(|i| i.id.clone()));
        pages.push((page, next));
        if before.is_none() {
            break;
        }
    }
    let (first, rest): (Vec<WorkItem>, Vec<WorkItem>) = (pages[0].0.clone(), pages[1..].iter().flat_map(|p| p.0.clone()).collect());
    let mut ids: Vec<&str> = first.iter().chain(rest.iter()).map(|i| i.id.as_str()).collect();
    ids.sort_unstable();
    ids.dedup();
    assert_eq!((ids.len(), first.len() + rest.len()), (320, 320), "no row twice and none skipped between the pages");
    assert_eq!((pages[0].0.len(), &pages[0].1), (200, &None), "a full page that is not cut");
    assert!(pages[1].0.len() < 200 && pages[1].1.is_some(), "the page after it is cut");
    assert!(first.iter().chain(rest.iter()).all(|i| i.assignee_target.as_ref().is_some_and(|t| t.state == Some(MemberState::Terminated) || t.kind == Some(AssigneeKind::Team))));
}

// ============================ AC166: no command leaves a dangling target ============================

/// The typed assignees that name a record with no row: the Việc id and the pair.
fn dangling(r: &Rig) -> Vec<String> {
    let rows: Vec<(String, String, String)> = {
        let c = r.t.store.conn_for_tests();
        let mut st = c.prepare("SELECT id, assignee_kind, assignee_id FROM work_items WHERE assignee_kind IS NOT NULL").unwrap();
        st.query_map([], |x| Ok((x.get(0)?, x.get(1)?, x.get(2)?))).unwrap().map(|x| x.unwrap()).collect()
    };
    rows.into_iter()
        .filter(|(_, kind, id)| {
            let table = match kind.as_str() {
                "agent" => "SELECT COUNT(*) FROM agent_defs WHERE role_id = ?1",
                "team" => "SELECT COUNT(*) FROM teams WHERE id = ?1",
                _ => "SELECT COUNT(*) FROM workflow_uses WHERE id = ?1",
            };
            let n: i64 = r.t.store.conn_for_tests().query_row(table, [id], |x| x.get(0)).unwrap();
            n == 0
        })
        .map(|(item, kind, id)| format!("{item} names {kind} {id}"))
        .collect()
}

/// One Việc for each of the three targets.
fn name_all(r: &Rig, w: &Targets) -> Vec<WorkItem> {
    w.all().iter().map(|(_, t, _)| viec(r, Some(t.clone()))).collect()
}

/// The writes of the library that add and take away workflows and Roles outside the agent commands, each with its answer: a workflow imported with a Role
/// of the id `dev` that differs (it comes in under a new id), an extension installed, updated and removed (its own Role and workflow).
fn library_writes(r: &Rig) -> Vec<(String, Result<(), ErrorBody>)> {
    use crate::host_proto::{ExtContributes, ExtInstall, ExtManifest, ExtPermissions, WorkflowBundle, SCHEMA_VERSION};
    let bundle = |wf: &str, name: &str, role: &str, instruction: &str| {
        let mut st = stage("s0", "p00", HANG);
        st.steps[0].role = role.into();
        WorkflowBundle { version: SCHEMA_VERSION, workflow: Workflow { id: wf.into(), name: name.into(), description: String::new(), stages: vec![st], builtin: None }, roles: vec![Role { id: role.into(), name: role.into(), instruction: instruction.into(), ..Default::default() }] }
    };
    let install = |version: &str| {
        let manifest = ExtManifest {
            schema: 1,
            id: "acme.lib".into(),
            name: "Lib".into(),
            version: version.into(),
            description: String::new(),
            contributes: ExtContributes { workflows: vec!["workflows/0.json".into()], ..Default::default() },
            permissions: ExtPermissions { level: "read".into(), commands: vec![], network: vec![], env: vec![], actions: vec![] },
        };
        r.t.extension_install(&ExtInstall { manifest, bundles: vec![bundle("wf-ext", "Ext flow", "ext-role", "Ext role.")], source: "/src/acme".into(), module: None }).map(|_| ())
    };
    vec![
        ("workflow import".to_string(), r.t.workflow_import(&bundle("wf-imp", "Imported", "dev", "Another dev.")).map(|_| ())),
        ("extension install".to_string(), install("1")),
        ("extension update".to_string(), install("2")),
        ("extension remove".to_string(), r.t.extension_remove("acme.lib")),
    ]
}

#[test]
fn no_command_leaves_a_typed_assignee_naming_a_record_with_no_row_except_the_sealed_draft() {
    // What this test runs: `role.delete` in each state, the agent moves, `workflow.import`, the extension install, update and removal, `workflow.delete`, and
    // the three deletes of the records. The tombstone cap only refuses a `role.delete` (`Full`) and deletes nothing, so it is not run here. What this test cannot reach, the scan pins: every
    // `DELETE` on `agent_defs`, the Đội and the uses is counted by file in `agent_defs_tests.rs` (`assignee_deletes`), so a new one fails there.
    // `role.delete` in each state of the agent a Việc can name. A draft is not one: no move leads back to it, so a named record in a draft is the sealed
    // one (SQL corruption only) that the next test holds as the one named exception.
    for (n, word) in ["configured", "available", "paused", "terminated"].into_iter().enumerate() {
        let r = rig(&format!("a166-{n}"));
        let w = world(&r);
        name_all(&r, &w);
        set_agent_state(&r, "dev", word);
        let done = r.t.role_delete("dev");
        if word == "terminated" {
            assert!(done.is_ok(), "the delete of a terminated agent leaves a tombstone: {done:?}");
        }
        assert_eq!(dangling(&r), Vec::<String>::new(), "role.delete of an agent in {word}");
    }
    // the other commands, in turn, over one world
    let r = rig("a166");
    let w = world(&r);
    name_all(&r, &w);
    for to in [AgentState::Paused, AgentState::Terminated, AgentState::Available] {
        let v = r.t.agent_def_list(&r.desk).unwrap().agents.iter().find(|a| a.role == "dev").unwrap().version;
        let _ = r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: v, to }, &r.desk);
        assert_eq!(dangling(&r), Vec::<String>::new(), "agent_def.move to {to:?}");
    }
    for (what, done) in library_writes(&r) {
        assert!(done.is_ok(), "{what}: {done:?}");
        assert_eq!(dangling(&r), Vec::<String>::new(), "{what}");
    }
    let _ = r.t.workflow_delete("wf-a");
    assert_eq!(dangling(&r), Vec::<String>::new(), "workflow.delete only flags the use");
    let _ = r.t.department_delete(&RecordDelete { id: w.dept.clone(), version: 1 }, &r.desk);
    let _ = r.t.team_delete(&RecordDelete { id: w.team.id.clone(), version: 1 }, &r.desk);
    let _ = r.t.workflow_use_delete(&RecordDelete { id: w.used.id.clone(), version: 1 }, &r.desk);
    assert_eq!(dangling(&r), Vec::<String>::new(), "the deletes that a Việc names are refused");
    assert_eq!(count(&r, "teams") + count(&r, "workflow_uses"), 2);
}

#[test]
fn a_named_agent_record_sealed_back_to_a_draft_leaves_with_its_role_and_the_viec_reads_missing_and_is_not_refused() {
    let r = rig("a166-seal");
    let w = world(&r);
    let made = viec(&r, Some(w.agent.clone()));
    // SQL corruption only: the state column overwritten with draft and the bound content broken; the move to terminated seals it back to a draft
    sql(&r, "UPDATE agent_defs SET state = 'draft', enforced = '{' WHERE role_id = 'dev'");
    assert!(now_of(&get(&r, &made.id)).state == Some(MemberState::Unreadable));
    let v = r.t.agent_def_list(&r.desk).unwrap().unreadable.iter().find(|u| u.role == "dev").expect("listed as unreadable").version;
    r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: v, to: AgentState::Terminated }, &r.desk).unwrap();
    assert_eq!(now_of(&get(&r, &made.id)).state, Some(MemberState::Draft), "a broken draft is sealed back to a draft");
    assert!(set_target(&r, &made.id, w.agent.clone()).is_ok(), "a write that keeps it is not refused while it is there");
    r.t.role_delete("dev").unwrap();
    let n = now_of(&get(&r, &made.id));
    assert!(n.missing, "the record left with its Role: {n:?}");
    // a write that keeps it is not refused, and the Việc keeps its target
    assert!(set_target(&r, &made.id, w.agent.clone()).is_ok());
    leave_alone(&r, &made.id);
}

// ============================ AC167 and AC168: what deleting does ============================

/// A Việc of the rig in `status`, with the typed target `t`.
fn viec_in(r: &Rig, status: ItemStatus, t: &AssigneeRef) -> WorkItem {
    let mut i = r.t.item_create(&new_viec(r, status, None, Some(t.clone())), &r.desk).unwrap();
    let path: &[ItemTarget] = match status {
        ItemStatus::Doing | ItemStatus::Done => &[ItemTarget::Doing],
        ItemStatus::Review => &[ItemTarget::Doing, ItemTarget::Review],
        ItemStatus::Cancelled => &[ItemTarget::Cancelled],
        _ => &[],
    };
    for to in path {
        i = r.t.item_move_by(&ItemMove { id: i.id.clone(), to: *to, shown_status: i.status, shown_rev: i.rev }, &r.desk).unwrap();
        r.t.join_triggers();
    }
    if status == ItemStatus::Done {
        i = r.t.item_close_by(&i.id, &r.desk, i.status, i.rev, None).unwrap();
    }
    assert_eq!(i.status, status);
    i
}

const SIX: [ItemStatus; 6] = [ItemStatus::Backlog, ItemStatus::Todo, ItemStatus::Doing, ItemStatus::Review, ItemStatus::Done, ItemStatus::Cancelled];

fn exhaustive_status(s: ItemStatus) {
    match s {
        ItemStatus::Backlog | ItemStatus::Todo | ItemStatus::Doing | ItemStatus::Review | ItemStatus::Done | ItemStatus::Cancelled => {}
    }
}

/// What a refused delete must leave alone and ask: the audit rows, the events of the family and the calls to the key store.
fn quiet(r: &Rig) -> (usize, usize, usize, String) {
    (r.t.store.audit_rows().unwrap().len(), r.log.tail(0, 100_000).len(), r.keys.calls().len(), outside_items(r).iter().map(|(t, d)| format!("{t}:{d}")).collect::<Vec<_>>().join("\n"))
}

#[test]
fn a_team_a_viec_names_is_not_deleted_in_any_status_and_the_use_text_comes_first() {
    let r = rig("a167");
    let w = world(&r);
    SIX.into_iter().for_each(exhaustive_status);
    let del = |id: &str| r.t.team_delete(&RecordDelete { id: id.into(), version: 1 }, &r.desk);
    let mut texts = std::collections::BTreeSet::new();
    for status in SIX {
        let team = mk_team(&r, &format!("T {status:?}"));
        let item = viec_in(&r, status, &tgt(AssigneeKind::Team, &team.id));
        let before = quiet(&r);
        let e = del(&team.id).unwrap_err();
        assert_eq!((e.code, e.message.clone()), (ErrorCode::Exists, still_assigned().message), "{status:?}");
        assert_eq!(quiet(&r), before, "{status:?}: no row, no event, no key asked, nothing else written");
        texts.insert(e.message);
        // it passes once no Việc names it: cleared, given to another target, or the Việc's text written by hand
        match status {
            ItemStatus::Backlog | ItemStatus::Todo => {
                set_target(&r, &item.id, w.agent.clone()).unwrap();
            }
            ItemStatus::Doing | ItemStatus::Review => {
                set_text(&r, &item.id, "By hand").unwrap();
            }
            _ => {
                clear_assignee(&r, &item.id);
            }
        }
        del(&team.id).unwrap_or_else(|e| panic!("{status:?}: {e:?}"));
    }
    assert_eq!(texts.len(), 1);
    // the order: an Đội that a use names answers the use's text first, and the Việc's only once no use names it
    let team = r.t.team_save(&TeamSave { id: String::new(), version: 0, name: "Named".into(), description: String::new(), lead: "dev".into(), members: vec!["dev".into()], repos: vec![], department: Some(w.dept.clone()) }, &r.desk).unwrap();
    let held = r.t.workflow_use_save(&WorkflowUseSave { id: String::new(), version: 0, department: w.dept.clone(), team: Some(team.id.clone()), workflow: Some("wf-a".into()), folders: vec![crate::host::repoid::approved_folder(&std::path::Path::new(&r.repo).join("sub").to_string_lossy()).unwrap()], ..Default::default() }, &r.desk).unwrap();
    let only_use = del(&team.id).unwrap_err();
    assert_eq!(only_use.code, ErrorCode::Exists);
    assert_ne!(only_use.message, still_assigned().message, "a use only: V2-4's text");
    viec(&r, Some(tgt(AssigneeKind::Team, &team.id)));
    let both = del(&team.id).unwrap_err();
    assert_eq!(both.message, only_use.message, "both: the use's text first");
    r.t.workflow_use_delete(&RecordDelete { id: held.id, version: 1 }, &r.desk).unwrap();
    assert_eq!(del(&team.id).unwrap_err().message, still_assigned().message, "a Việc only: the Việc's text");
}

#[test]
fn a_use_a_viec_names_is_not_deleted_in_any_status_and_its_save_is_never_refused_for_it() {
    let r = rig("a168");
    let w = world(&r);
    let mut ids = vec![];
    for (i, status) in SIX.into_iter().enumerate() {
        flow(&r, &format!("wf-s{i}"));
        let u = mk_use(&r, &w.dept, &format!("wf-s{i}"));
        let item = viec_in(&r, status, &tgt(AssigneeKind::Use, &u.id));
        let before = quiet(&r);
        let e = r.t.workflow_use_delete(&RecordDelete { id: u.id.clone(), version: 1 }, &r.desk).unwrap_err();
        assert_eq!((e.code, e.message), (ErrorCode::Exists, still_assigned().message), "{status:?}");
        assert_eq!(quiet(&r), before, "{status:?}: no row, no event, no key asked");
        ids.push((u, item));
    }
    // its save is never refused for it: the id stays, the text may become stale
    let (u, item) = &ids[0];
    let sub2 = PathBuf::from(&r.repo).join("sub2");
    std::fs::create_dir_all(&sub2).unwrap();
    let saved = r.t.workflow_use_save(&WorkflowUseSave { id: u.id.clone(), version: 1, department: w.dept.clone(), workflow: u.workflow.clone(), folders: vec![crate::host::repoid::approved_folder(sub2.to_str().unwrap()).unwrap()], ..Default::default() }, &r.desk).unwrap();
    assert_eq!(saved.id, u.id);
    assert_eq!(target_of(&get(&r, &item.id)), Some((AssigneeKind::Use, u.id.clone())));
    // it passes once no Việc names it
    for (n, (u, item)) in ids.iter().enumerate() {
        clear_assignee(&r, &item.id);
        let version = if n == 0 { 2 } else { 1 };
        r.t.workflow_use_delete(&RecordDelete { id: u.id.clone(), version }, &r.desk).unwrap();
    }
}

#[test]
fn items_naming_answers_whether_a_viec_names_the_record_and_reads_a_broken_pair_as_naming_nothing() {
    let r = rig("naming");
    let w = world(&r);
    let check = |id: &str| r.t.store.team_delete_check(id, 1).unwrap();
    assert!(check(&w.team.id).is_none(), "no Việc names it");
    let made = viec(&r, Some(w.team.clone()));
    assert!(matches!(check(&w.team.id), Some(crate::host::store::teams::TeamWrite::ItemNamed)));
    // a pair that does not read names nothing: a kind of another case or another word, a NULL, a blob
    for (kind, id) in [("Team", "text"), ("department", "text"), ("team ", "text"), ("team", "NULL"), ("NULL", "text"), ("team", "BLOB")] {
        let kind_sql = if kind == "NULL" { "NULL".to_string() } else { format!("'{kind}'") };
        let id_sql = match id {
            "NULL" => "NULL".to_string(),
            "BLOB" => "X'01'".to_string(),
            _ => format!("'{}'", w.team.id),
        };
        sql(&r, &format!("UPDATE work_items SET assignee_kind = {kind_sql}, assignee_id = {id_sql} WHERE id = '{}'", made.id));
        assert!(check(&w.team.id).is_none(), "{kind} {id}");
        // and such a row never fails a read
        assert!(r.t.item_get(&made.id, &r.desk).is_ok());
    }
}

#[test]
fn the_team_and_use_deletes_refuse_inside_their_transaction_while_a_viec_names_the_record() {
    let r = rig("tx-guard");
    let w = world(&r);
    viec(&r, Some(w.team.clone()));
    viec(&r, Some(w.used.clone()));
    let audit = r.t.store.audit_rows().unwrap().len();
    let s = Signer::test();
    let fp = r.desk.id().to_string();
    let team = r.t.store.team_delete(&w.team.id, 1, &s, &NewRow::new("team.deleted", "desktop", Some(&fp), "team", "")).unwrap();
    assert!(matches!(team, crate::host::store::teams::TeamWrite::ItemNamed), "{team:?}");
    let used = r.t.store.use_delete(&w.used.id, 1, &s, &NewRow::new("workflow_use.deleted", "desktop", Some(&fp), "workflow_use", "")).unwrap();
    assert!(matches!(used, crate::host::store::workflow_uses::UseWrite::ItemNamed), "{used:?}");
    assert_eq!((count(&r, "teams"), count(&r, "workflow_uses"), r.t.store.audit_rows().unwrap().len()), (1, 1, audit), "nothing was deleted and no row was written");
}

// ============================ AC169: nothing else is guarded ============================

/// A run of the commands a Việc's target must not change the answer of, in order; each answer is its code and text, as the host says them (the two hosts make the same records in the same order, so the texts are equal).
fn commands(r: &Rig, w: &Targets) -> Vec<String> {
    let d = &r.desk;
    let spare = mk_dept(r, "Spare");
    let mut out = vec![];
    let mut put = |what: &str, x: Result<(), ErrorBody>| out.push(format!("{what}: {:?}", x.map_err(|e| (e.code, e.message))));
    let version = |role: &str| r.t.agent_def_list(d).unwrap().agents.iter().find(|a| a.role == role).map_or(0, |a| a.version);
    for to in [AgentState::Paused, AgentState::Terminated, AgentState::Available, AgentState::Paused] {
        put(&format!("move {to:?}"), r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: version("dev"), to }, d).map(|_| ()));
    }
    put("agent save", r.t.agent_def_save(&AgentDefSave { role: "dev".into(), version: version("dev"), limits: limits(), notes: AgentNotes::default() }, d).map(|_| ()));
    let team = r.t.team_list(d).unwrap().teams.into_iter().find(|t| t.id == w.team.id).unwrap();
    put("team save", r.t.team_save(&TeamSave { id: team.id.clone(), version: team.version, name: "Renamed".into(), description: "d".into(), lead: team.lead.clone(), members: team.members.clone(), repos: vec![], department: None }, d).map(|_| ()));
    let dept = r.t.department_list(d).unwrap().departments.into_iter().find(|x| x.id == w.dept).unwrap();
    put("department save", r.t.department_save(&DepartmentSave { id: dept.id.clone(), version: dept.version, name: "Eng 2".into(), description: String::new(), lead: dept.lead.clone(), repos: vec![] }, d).map(|_| ()));
    put("department delete", r.t.department_delete(&RecordDelete { id: spare.id, version: 1 }, d));
    for (what, done) in library_writes(r) {
        put(&what, done);
    }
    put("workflow delete", r.t.workflow_delete("wf-a"));
    put("role delete", r.t.role_delete("dev"));
    out
}

#[test]
fn no_command_but_the_two_deletes_answers_differently_for_an_assigned_record() {
    // one host whose Việc name the three records, and one whose Việc carry the same names as plain text
    let (named, plain) = (rig("a169-named"), rig("a169-plain"));
    let (wn, wp) = (world(&named), world(&plain));
    name_all(&named, &wn);
    for (_, _, name) in wp.all() {
        create(&plain, Some(name), None).unwrap();
    }
    let (a, b) = (commands(&named, &wn), commands(&plain, &wp));
    assert_eq!(a, b, "the same answers, in the same order");
    assert!(a.iter().any(|x| x.contains("Ok")) && a.iter().any(|x| x.contains("Err")), "the run holds both kinds of answer: {a:?}");
    let stored = |r: &Rig| (dump(r, "agent_defs").lines().map(|l| l.split('|').take(3).collect::<Vec<_>>().join("|")).collect::<Vec<_>>(), count(r, "teams"), count(r, "workflow_uses"), count(r, "wf_workflows"));
    assert_eq!(stored(&named), stored(&plain), "the same stored literals, for both");
    // `role.delete` in every state the agent can be in, by SQL: the same answer for a Việc that names it and one that holds its name as text
    for word in ["draft", "configured", "available", "paused", "terminated"] {
        let (named, plain) = (rig(&format!("a169-{word}-n")), rig(&format!("a169-{word}-p")));
        let (wn, wp) = (world(&named), world(&plain));
        name_all(&named, &wn);
        for (_, _, name) in wp.all() {
            create(&plain, Some(name), None).unwrap();
        }
        set_agent_state(&named, "dev", word);
        set_agent_state(&plain, "dev", word);
        let ans = |r: &Rig| r.t.role_delete("dev").map_err(|e| (e.code, e.message));
        assert_eq!(ans(&named), ans(&plain), "role.delete of an agent in {word}");
        assert_eq!(count(&named, "agent_defs"), count(&plain, "agent_defs"), "{word}: the same record left");
    }
}

// ============================ AC170 and AC171: assigning starts nothing, and a start is as before ============================

const TEMPLATE: &str = "TEMPLATE-TEXT fix the ticket";

/// A column rule of the rig's repo on `status` over the workflow `wf-a`, saved and approved by the Desktop.
fn arm(r: &Rig, status: ItemStatus) -> ColumnRule {
    let rule = ColumnRule {
        id: String::new(),
        repo: r.repo.clone(),
        status,
        workflow: "wf-a".into(),
        prompt: TEMPLATE.into(),
        rule: MonitorRule { per_hour: 20, permissions: Some(PermissionsArg { mode: Some("acceptEdits".into()), ..Default::default() }), limits: Some(LimitsArg { max_seconds: Some(600), ..Default::default() }), model: None, effort: None },
        state: String::new(),
        approval_hash: String::new(),
        void: None,
        approved_at: None,
        refused: None,
        created_at: String::new(),
    };
    let saved = r.t.column_rule_save(&rule, &r.desk).unwrap();
    r.t.column_rule_approve(&ColumnRuleApprove { id: saved.id.clone(), approval_hash: saved.approval_hash.clone() }, &r.desk).unwrap()
}

/// The Desktop's move, and the end of the trigger it made.
fn mv(r: &Rig, i: &WorkItem, to: ItemTarget) -> WorkItem {
    let m = r.t.item_move_by(&ItemMove { id: i.id.clone(), to, shown_status: i.status, shown_rev: i.rev }, &r.desk).unwrap();
    r.t.join_triggers();
    m
}

fn rule_runs(r: &Rig) -> Vec<WorkflowRun> {
    r.t.wfrun_list(&WfRunList::default()).unwrap().into_iter().filter(|x| x.decided_by.starts_with("rule:")).collect()
}

fn all_ended(r: &Rig) {
    for run in r.t.wfrun_list(&WfRunList::default()).unwrap() {
        if run.state == WfState::Running {
            let _ = r.t.wfrun_cancel(&run.id);
        }
    }
    waiting("every run to end", || r.t.wfrun_list(&WfRunList::default()).unwrap().iter().all(|x| x.state != WfState::Running));
    // the cancel reaches the runtime's sink on a thread of its own: the Execution is written and the host's number given back only then, and a table
    // dump or an event count taken before that would race with those writes
    waiting("every run to give its number back", || r.t.host.runs_going() == 0);
}

/// An untyped Việc of the rig's repo in `status` (made before a rule is armed, so no rule answers the moves).
fn plain_in(r: &Rig, status: ItemStatus) -> WorkItem {
    let i = r.t.item_create(&new_viec(r, status, None, None), &r.desk).unwrap();
    let path: &[ItemTarget] = match status {
        ItemStatus::Doing | ItemStatus::Done => &[ItemTarget::Doing],
        ItemStatus::Review => &[ItemTarget::Doing, ItemTarget::Review],
        ItemStatus::Cancelled => &[ItemTarget::Cancelled],
        _ => &[],
    };
    let mut i = i;
    for to in path {
        i = mv(r, &i, *to);
    }
    if status == ItemStatus::Done {
        i = r.t.item_close_by(&i.id, &r.desk, i.status, i.rev, None).unwrap();
    }
    i
}

fn event_kinds(r: &Rig) -> Vec<String> {
    r.log.tail(0, 100_000).into_iter().map(|e| e["type"].as_str().unwrap_or("").to_string()).collect()
}

#[test]
fn assigning_in_any_status_starts_nothing_and_changes_no_table_but_the_viec() {
    let r = rig("a170");
    let w = world(&r);
    SIX.into_iter().for_each(exhaustive_status);
    let items: Vec<WorkItem> = SIX.into_iter().map(|s| plain_in(&r, s)).collect();
    let spare = plain_in(&r, ItemStatus::Todo);
    for s in [ItemStatus::Todo, ItemStatus::Doing, ItemStatus::Review] {
        arm(&r, s);
    }
    // a move under the same rule fires first: the rule is live, so what follows is a fact about assigning and not about a rule that cannot fire
    mv(&r, &spare, ItemTarget::Doing);
    waiting("the rule's run to be made", || rule_runs(&r).len() == 1);
    waiting("the run's step to be spawned", || r.held.lock().unwrap().len() == 1);
    all_ended(&r);
    let (runs, held) = (rule_runs(&r).len(), r.held.lock().unwrap().len());
    assert_eq!((runs, held), (1, 1), "the move started one run, through the gated runtime");
    for (n, (kind, t, _)) in w.all().iter().enumerate() {
        for item in &items {
            let (before, events_before, i) = (outside_items(&r), event_kinds(&r), get(&r, &item.id));
            let done = set_target(&r, &item.id, t.clone()).unwrap();
            r.t.join_triggers();
            assert_eq!((done.status, done.rev), (i.status, i.rev), "{kind} in {:?}", item.status);
            assert_eq!(outside_items(&r), before, "{kind} in {:?}: no table but the Việc's changed", item.status);
            assert_eq!((rule_runs(&r).len(), r.held.lock().unwrap().len()), (runs, held), "{kind} in {:?}: no run, nothing spawned", item.status);
            assert_eq!(event_kinds(&r)[events_before.len()..], ["item.edited"], "{kind} in {:?}", item.status);
            if n == 2 {
                clear_assignee(&r, &item.id);
            }
        }
        // a create, in the two statuses a create may take
        for status in [ItemStatus::Backlog, ItemStatus::Todo] {
            let (before, events_before) = (outside_items(&r), event_kinds(&r));
            r.t.item_create(&new_viec(&r, status, None, Some(t.clone())), &r.desk).unwrap();
            r.t.join_triggers();
            assert_eq!(outside_items(&r), before, "{kind}: a create in {status:?}");
            // the create's one audit row moves the audit head, as a create does today; nothing else is new
            let new: Vec<String> = event_kinds(&r)[events_before.len()..].iter().filter(|k| *k != "audit.head").cloned().collect();
            assert_eq!(new, ["item.created"]);
        }
    }
    assert_eq!((rule_runs(&r).len(), r.held.lock().unwrap().len(), count(&r, "plans")), (runs, held, 0), "no run, no spawn, no Plan, no proposal");
}

/// A run as a client reads it, with what is the Việc's or the run's own left out: every id, every time and the Việc's link.
fn scrub(v: &mut Value) {
    match v {
        Value::Object(m) => {
            m.retain(|k, _| !(k == "id" || k == "item" || k == "task" || k.ends_with("Id") || k.ends_with("At")));
            m.values_mut().for_each(scrub);
        }
        Value::Array(a) => a.iter_mut().for_each(scrub),
        _ => {}
    }
}

/// What a start made for a Việc, with the ids left out: the run, its Task's prompt and folder, and the three things a start decides by: the Task's Grant, the
/// run's snapshot and settings, and the request the runtime was given (its permissions, ceiling and limits, whatever the id of its Execution).
fn made_for(r: &Rig, run: &WorkflowRun, item: &str) -> (Value, Vec<(String, String)>, Vec<String>) {
    // the step starts on a thread of its own: read the run once it has
    waiting("the first step to start", || r.t.wfrun_get(&run.id).unwrap().stages.iter().all(|s| s.steps.iter().all(|p| p.task.is_some() && p.state == StepState::Running)));
    // a rule's run takes the Việc's key as its ticket: that is the Việc's own, left out like its id
    let key = get(r, item).key;
    let mut v: Value = serde_json::from_str(&serde_json::to_string(&r.t.wfrun_get(&run.id).unwrap()).unwrap().replace(&key, "KEY")).unwrap();
    scrub(&mut v);
    // (read before the connection is held: the run is read through it)
    let steps: Vec<String> = r.t.wfrun_get(&run.id).unwrap().stages.iter().flat_map(|s| s.steps.iter().filter_map(|p| p.task.clone())).collect();
    let c = r.t.store.conn_for_tests();
    let mut st = c.prepare("SELECT prompt, cwd FROM tasks WHERE work_item_id = ?1 ORDER BY created_at, id").unwrap();
    let tasks = st.query_map([item], |x| Ok((x.get::<_, String>(0)?, x.get::<_, String>(1)?))).unwrap().map(|x| x.unwrap()).collect();
    let one = |q: &str, id: &str| c.query_row(q, [id], |x| x.get::<_, Option<String>>(0)).unwrap().unwrap_or_default();
    let mut decided = vec![
        one("SELECT group_concat(COALESCE(grant_json, '~'), '#') FROM (SELECT grant_json FROM tasks WHERE work_item_id = ?1 ORDER BY created_at, id)", item),
        one("SELECT snapshot FROM wf_runs WHERE id = ?1", &run.id),
        one("SELECT COALESCE(settings, '~') FROM wf_runs WHERE id = ?1", &run.id),
    ];
    // the Executions of the run's step Tasks (the Việc's own link is on the run's root Task)
    let mut executions: Vec<String> = vec![];
    for t in &steps {
        let mut ex = c.prepare("SELECT id FROM executions WHERE task_id = ?1 ORDER BY started_at, id").unwrap();
        executions.extend(ex.query_map([t], |x| x.get::<_, String>(0)).unwrap().map(|x| x.unwrap()));
    }
    assert!(!executions.is_empty(), "a started step has an Execution");
    for (req, _) in r.held.lock().unwrap().iter().filter(|(q, _)| executions.contains(&q.execution)) {
        decided.push(format!("{:?} {:?} {:?} {:?} {:?} {:?} {:?} {:?}", req.mode, req.model, req.effort, req.permissions, req.limits, req.tools_only, req.agent, req.pinned));
    }
    assert!(decided.len() > 3, "the runtime was given a request");
    (v, tasks, decided)
}

/// A text with the ids the host makes (`tk-` and `wi-` and twelve hex digits) left out.
fn no_ids(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = ["tk-", "wi-", "wr-"].iter().filter_map(|p| rest.find(p)).min() {
        out.push_str(&rest[..at]);
        out.push_str("ID");
        let tail = &rest[at + 3..];
        rest = tail.trim_start_matches(|c: char| c.is_ascii_hexdigit());
    }
    out.push_str(rest);
    out
}

fn hand_start(r: &Rig, item: &WorkItem) -> Result<WorkflowRun, ErrorBody> {
    let a = WfRunStart {
        workflow: "wf-a".into(),
        task: "Ship".into(),
        ticket: "IKE-9".into(),
        cwd: r.repo.clone(),
        runtime: Some("claude".into()),
        permissions: Some(PermissionsArg { mode: Some("acceptEdits".into()), ..Default::default() }),
        limits: Some(LimitsArg { max_seconds: Some(600), ..Default::default() }),
        grant: Some(Grant { dirs: vec![r.repo.clone()], permission_modes: vec!["acceptEdits".into()], limits: LimitsArg { max_seconds: Some(600), ..Default::default() }, ..Default::default() }),
        item: Some(item.id.clone()),
        ..Default::default()
    };
    r.t.wfrun_start_item(&a, &r.desk)
}

#[test]
fn a_start_of_a_typed_viec_by_hand_or_by_a_column_rule_equals_the_start_of_an_untyped_one() {
    let r = rig("a171");
    let w = world(&r);
    let no_repo = |t: Option<AssigneeRef>| r.t.item_create(&ItemCreate { repo: None, ..new_viec(&r, ItemStatus::Todo, None, t) }, &r.desk).unwrap();
    let mut passed = 0;
    for (kind, t, _) in w.all() {
        // by hand: the three refusals of G6 and the Chờ xếp one, and the starts that pass, in every status
        for status in SIX {
            let (plain, typed) = (plain_in(&r, status), plain_in(&r, status));
            set_target(&r, &typed.id, t.clone()).unwrap();
            let (a, b) = (hand_start(&r, &plain), hand_start(&r, &typed));
            match (a, b) {
                (Err(a), Err(b)) => assert_eq!((a.code, no_ids(&a.message)), (b.code, no_ids(&b.message)), "{kind} in {status:?}"),
                (Ok(a), Ok(b)) => {
                    assert_eq!(made_for(&r, &a, &plain.id), made_for(&r, &b, &typed.id), "{kind} in {status:?}: the same run, Task, prompt and folder");
                    passed += 1;
                    all_ended(&r);
                }
                (a, b) => panic!("{kind} in {status:?}: {a:?} against {b:?}"),
            }
        }
        // a Việc with no repo
        let (plain, typed) = (no_repo(None), no_repo(Some(t.clone())));
        let (a, b) = (hand_start(&r, &plain).unwrap_err(), hand_start(&r, &typed).unwrap_err());
        assert_eq!((a.code, no_ids(&a.message)), (b.code, no_ids(&b.message)), "{kind}: no repo");
    }
    assert_eq!(passed, 9, "Chưa giao, Đang làm and Chờ duyệt pass for each of the three kinds");
    // an assigned agent that is paused or terminated changes none of it
    for word in ["paused", "terminated"] {
        set_agent_state(&r, "dev", word);
        let (plain, typed) = (plain_in(&r, ItemStatus::Doing), plain_in(&r, ItemStatus::Doing));
        sql_params(&r, "UPDATE work_items SET assignee_kind = 'agent', assignee_id = 'dev' WHERE id = ?1", &[&typed.id]);
        let (a, b) = (hand_start(&r, &plain).unwrap(), hand_start(&r, &typed).unwrap());
        assert_eq!(made_for(&r, &a, &plain.id), made_for(&r, &b, &typed.id), "{word}");
        all_ended(&r);
    }
    set_agent_state(&r, "dev", "available");
    // under an approved column rule: the move of a typed Việc and of an untyped one start the same
    for s in [ItemStatus::Todo, ItemStatus::Doing] {
        arm(&r, s);
    }
    let before = rule_runs(&r).len();
    let mut seen = vec![];
    for (kind, t, _) in w.all() {
        let (plain, typed) = (plain_in(&r, ItemStatus::Backlog), plain_in(&r, ItemStatus::Backlog));
        set_target(&r, &typed.id, t.clone()).unwrap();
        for i in [&plain, &typed] {
            // Chờ xếp to Chưa giao: a rule on Chưa giao answers it
            let moved = mv(&r, i, ItemTarget::Todo);
            let n = seen.len() + before + 1;
            waiting("the rule's run", || rule_runs(&r).len() == n);
            let runs = rule_runs(&r);
            let run = runs.iter().find(|x| !seen.iter().any(|(id, _): &(String, _)| *id == x.id)).unwrap().clone();
            let made = made_for(&r, &run, &moved.id);
            seen.push((run.id.clone(), made));
            all_ended(&r);
        }
        let n = seen.len();
        assert_eq!(seen[n - 1].1, seen[n - 2].1, "{kind}: the run of a rule for a typed Việc is the run for an untyped one");
    }
}

// ============================ AC175: events ============================

#[test]
fn the_item_events_hold_the_data_of_before_and_name_no_target() {
    let r = rig("a175");
    let w = world(&r);
    let made = viec(&r, Some(w.agent.clone()));
    let id = made.id.clone();
    let last = |kind: &str| events(&r, kind).pop().map(|e| e["data"].clone()).unwrap_or(Value::Null);
    assert_eq!(last("item.created"), json!({ "item": id, "status": "todo", "rev": 1, "decidedBy": "desktop" }), "exactly what a create holds today");
    let edited = json!({ "item": id, "fields": ["assignee"] });
    let n = events(&r, "item.edited").len();
    set_target(&r, &id, w.team.clone()).unwrap();
    assert_eq!(last("item.edited"), edited, "a replace");
    clear_assignee(&r, &id);
    assert_eq!(last("item.edited"), edited, "a clear");
    set_target(&r, &id, w.used.clone()).unwrap();
    assert_eq!(events(&r, "item.edited").len(), n + 3);
    // an edit that names the assignee writes `item.edited` even when the value does not change: the same target, and the same text
    set_target(&r, &id, w.used.clone()).unwrap();
    assert_eq!((events(&r, "item.edited").len(), last("item.edited")), (n + 4, edited.clone()), "the same target sent again");
    set_text(&r, &id, "Lan").unwrap();
    set_text(&r, &id, "Lan").unwrap();
    assert_eq!((events(&r, "item.edited").len(), last("item.edited")), (n + 6, edited), "the same text sent again");
    // a refused request writes no event
    let total = r.log.tail(0, 100_000).len();
    assert!(set_target(&r, &id, tgt(AssigneeKind::Team, "tm-000000000000")).is_err());
    assert!(set_target(&r, &id, tgt(AssigneeKind::Team, "no way")).is_err());
    assert_eq!(r.log.tail(0, 100_000).len(), total);
    // no event of a Việc holds a kind, an id, a state or a name of the target
    let all: String = r.log.tail(0, 100_000).into_iter().filter(|e| e["type"].as_str().is_some_and(|k| k.starts_with("item."))).map(|e| e.to_string()).collect();
    for word in ["assigneeTarget", "agent", &w.team.id, &w.used.id, "Core", "Flow wf-a", "available"] {
        assert!(!all.contains(word), "{word}: {all}");
    }
}

// ============================ AC176 (the audit part that needs the rig) is in `audit_tests.rs` ============================

// ============================ AC177: no text outside the answers ============================

#[test]
fn a_canary_in_a_target_name_or_id_reaches_no_event_log_line_audit_row_or_error() {
    let r = rig("a177");
    let w = world(&r);
    let repo_use = mk_repo_use(&r, &w.dept, "file.md");
    // the names and the ids are set by SQL after the records were made, as a command would refuse them
    set_role_name(&r, "dev", "CANARY-ROLE-NAME");
    sql(&r, "UPDATE teams SET name = 'CANARY-TEAM-NAME', id = 'CANARYTEAMID'");
    sql(&r, "UPDATE wf_workflows SET name = 'CANARY-FLOW-NAME'");
    sql_params(&r, "UPDATE workflow_uses SET id = 'CANARYUSEID' WHERE id = ?1", &[&w.used.id]);
    sql_params(&r, "UPDATE workflow_uses SET file_name = 'CANARY-FILE-NAME', id = 'CANARYREPOUSEID' WHERE id = ?1", &[&repo_use.id]);
    sql(&r, "UPDATE agent_defs SET role_id = 'CANARYAGENTID'");
    sql(&r, "UPDATE wf_roles SET id = 'CANARYAGENTID' WHERE id = 'dev'");
    let targets = [tgt(AssigneeKind::Agent, "CANARYAGENTID"), tgt(AssigneeKind::Team, "CANARYTEAMID"), tgt(AssigneeKind::Use, "CANARYUSEID"), tgt(AssigneeKind::Use, "CANARYREPOUSEID")];
    let mut errors = vec![];
    for t in &targets {
        let made = viec(&r, Some(t.clone()));
        assert!(made.assignee.as_deref().is_some_and(|x| x.contains("CANARY")), "the text is the name, by design: {:?}", made.assignee);
        set_target(&r, &made.id, t.clone()).unwrap();
        leave_alone(&r, &made.id);
        // refusals that name the target: it is not available, it is not there
        if t.kind == AssigneeKind::Agent {
            sql(&r, "UPDATE agent_defs SET state = 'paused'");
            errors.extend(set_target(&r, &viec(&r, None).id, t.clone()).err());
            errors.extend(r.t.item_create(&new_viec(&r, ItemStatus::Todo, None, Some(t.clone())), &r.desk).err());
        }
    }
    errors.extend(set_target(&r, &viec(&r, None).id, tgt(AssigneeKind::Team, "CANARYMISSING")).err());
    errors.extend(r.t.team_delete(&RecordDelete { id: "tm-aaaaaaaaaaaa".into(), version: 1 }, &r.desk).err());
    sql(&r, "UPDATE teams SET id = 'tm-aaaaaaaaaaaa'");
    sql(&r, "UPDATE work_items SET assignee_id = 'tm-aaaaaaaaaaaa' WHERE assignee_kind = 'team'");
    errors.extend(r.t.team_delete(&RecordDelete { id: "tm-aaaaaaaaaaaa".into(), version: 1 }, &r.desk).err());
    assert!(errors.len() >= 4, "{errors:?}");
    let canary = |text: &str| text.to_ascii_lowercase().contains("canary");
    assert!(!errors.iter().any(|e| canary(&e.message)), "no error text holds a name or an id: {errors:?}");
    assert!(!r.log.tail(0, 100_000).iter().any(|e| canary(&e.to_string())), "no event");
    assert!(!r.t.store.audit_rows().unwrap().iter().any(|row| canary(&format!("{row:?}"))), "no audit row");
    // every other table, by SQL, and the files the log writes
    let by_design = ["work_items", "wf_roles", "agent_defs", "teams", "wf_workflows", "workflow_uses"];
    for t in tables(&r).into_iter().filter(|t| !by_design.contains(&t.as_str())) {
        assert!(!canary(&dump(&r, &t)), "{t}");
    }
    let mut files = vec![r.d.join("events")];
    while let Some(p) = files.pop() {
        if p.is_dir() {
            files.extend(std::fs::read_dir(&p).unwrap().map(|x| x.unwrap().path()));
        } else {
            assert!(!canary(&String::from_utf8_lossy(&std::fs::read(&p).unwrap())), "{}", p.display());
        }
    }
}

// ============================ the other holds of the design ============================

#[test]
fn a_target_record_that_does_not_read_never_fails_a_move_a_cancel_a_close_a_link_or_a_rule_start() {
    let r = rig("unread");
    let w = world(&r);
    let items: Vec<WorkItem> = [w.agent.clone(), w.team.clone(), w.used.clone()].iter().map(|t| viec(&r, Some(t.clone()))).collect();
    let c = viec(&r, Some(w.agent.clone()));
    let l = viec(&r, Some(w.used.clone()));
    let task = r.t.store.task_create(&NewTask { title: "T".into(), prompt: "p".into(), cwd: r.repo.clone(), repo: None, legacy: None, grant: None }, &crate::host::store::Decider::desktop()).unwrap();
    // the records no longer read: a version that is text, a name that is a blob, a use whose folders are not JSON
    sql(&r, "UPDATE agent_defs SET version = 'x'");
    sql(&r, "UPDATE teams SET name = X'01'");
    sql(&r, "UPDATE workflow_uses SET folders = 'nope'");
    let n = now_of(&get(&r, &items[0].id));
    assert!(n.kind == Some(AssigneeKind::Agent) && n.id.as_deref() == Some(w.agent.id.as_str()) && n.state == Some(MemberState::Unreadable) && !n.missing, "an agent record that does not read keeps its kind and id and is in the state unreadable: {n:?}");
    let n = now_of(&get(&r, &items[2].id));
    assert!(n.unreadable && n.kind == Some(AssigneeKind::Use) && n.id.as_deref() == Some(w.used.id.as_str()) && !n.missing, "a use row that does not read keeps its kind and id: {n:?}");
    assert!(r.t.item_list(&ItemList::default(), &r.desk).is_ok(), "a list is never failed by one row");
    arm(&r, ItemStatus::Doing);
    for (n, item) in items.iter().enumerate() {
        let moved = mv(&r, item, ItemTarget::Doing);
        waiting("the rule's run", || rule_runs(&r).len() == n + 1);
        all_ended(&r);
        let m = mv(&r, &moved, ItemTarget::Review);
        r.t.item_close_by(&m.id, &r.desk, m.status, m.rev, None).unwrap_or_else(|e| panic!("a close: {e:?}"));
    }
    // a cancel, and a link of a Lượt giao
    mv(&r, &c, ItemTarget::Cancelled);
    r.t.item_link(&ItemLink { item: l.id.clone(), task: task.id }, &r.desk).unwrap_or_else(|e| panic!("a link: {e:?}"));
}

#[test]
fn an_edit_of_another_field_leaves_a_pair_that_does_not_read_byte_equal() {
    let r = rig("broken-pair");
    let made = viec(&r, None);
    let row = |id: &str| -> String { r.t.store.conn_for_tests().query_row("SELECT quote(assignee_kind) || '|' || quote(assignee_id) || '|' || quote(assignee) FROM work_items WHERE id = ?1", [id], |x| x.get(0)).unwrap() };
    for (kind, id) in [("'department'", "'x'"), ("'agent'", "'bad id!'"), ("'Team'", "'tm-1'"), ("'agent'", "X'01'"), ("'use'", "NULL"), ("X'02'", "'x'")] {
        sql(&r, &format!("UPDATE work_items SET assignee = 'Text', assignee_kind = {kind}, assignee_id = {id} WHERE id = '{}'", made.id));
        let before = row(&made.id);
        assert!(now_of(&get(&r, &made.id)).unreadable, "{kind} {id}: a pair that does not read answers unreadable");
        r.t.item_edit(&ItemEdit { id: made.id.clone(), title: Some("Other".into()), description: Some("d".into()), labels: Some(vec!["l".into()]), ..Default::default() }, &r.desk).unwrap();
        assert_eq!(row(&made.id), before, "{kind} {id}");
    }
}

#[test]
fn a_name_with_a_hidden_format_character_is_a_name_that_cannot_be_read() {
    let r = rig("hidden");
    let w = world(&r);
    let repo_use = mk_repo_use(&r, &w.dept, "file.md");
    let made = viec(&r, None);
    let bad = "Name\u{202E}Evil";
    let cases = [(w.agent.clone(), ErrorCode::InvalidArgs), (w.team.clone(), ErrorCode::NotFound), (w.used.clone(), ErrorCode::InvalidArgs), (tgt(AssigneeKind::Use, &repo_use.id), ErrorCode::InvalidArgs)];
    // a kept target first: its text stays when the name cannot be read
    let kept: Vec<WorkItem> = cases.iter().map(|(t, _)| viec(&r, Some(t.clone()))).collect();
    let texts: Vec<Option<String>> = kept.iter().map(|k| k.assignee.clone()).collect();
    set_role_name(&r, "dev", bad);
    sql_params(&r, "UPDATE teams SET name = ?1", &[&bad]);
    sql_params(&r, "UPDATE wf_workflows SET name = ?1", &[&bad]);
    sql_params(&r, "UPDATE workflow_uses SET file_name = ?1 WHERE id = ?2", &[&bad, &repo_use.id]);
    for (i, (t, want)) in cases.iter().enumerate() {
        let before = dump(&r, "work_items");
        assert_eq!(code(set_target(&r, &made.id, t.clone())), *want, "a new target whose name cannot be read is refused with its kind's text");
        assert_eq!(dump(&r, "work_items"), before);
        let again = set_target(&r, &kept[i].id, t.clone()).unwrap();
        assert_eq!(again.assignee, texts[i], "a kept target keeps its text");
    }
}

// ----- what the tests of the bot's read are made of: only the files of these records name them -----

pub(in crate::host::tasks) fn made_agent(t: &Tasks, by: &ItemDecider, id: &str) {
    t.role_save(&Role { id: id.into(), name: format!("shown-agent {id}"), instruction: "INSTRUCTION-CANARY".into(), ..Default::default() }).unwrap();
    let limits = AgentLimits {
        runtime: "fake".into(),
        ceiling: AgentCeiling { modes: vec![RunMode::Headless], model: None, permission_modes: vec!["plan".into()], allow: vec!["Read".into()], deny: vec!["Bash".into()] },
        budget: AgentBudget { max_seconds: Some(600), ..Default::default() },
    };
    let notes = AgentNotes { system_prompt: "SYSTEM-CANARY".into(), memory: "MEMORY-CANARY".into(), ..Default::default() };
    let made = t.agent_def_save(&AgentDefSave { role: id.into(), version: 0, limits, notes }, by).unwrap();
    t.agent_def_move(&AgentDefMove { role: id.into(), version: made.version, to: AgentState::Available }, by).unwrap();
}

/// An Đội of the agent `dev`.
pub(in crate::host::tasks) fn made_team(t: &Tasks, by: &ItemDecider, name: &str, repos: &[&str]) -> String {
    let a = TeamSave { id: String::new(), version: 0, name: name.into(), description: "TEAM-CANARY".into(), lead: "dev".into(), members: vec!["dev".into()], repos: repos.iter().map(|s| s.to_string()).collect(), department: None };
    t.team_save(&a, by).unwrap().id
}

pub(in crate::host::tasks) fn made_department(t: &Tasks, by: &ItemDecider, name: &str) -> String {
    t.department_save(&DepartmentSave { id: String::new(), version: 0, name: name.into(), description: "DEPT-CANARY".into(), lead: "dev".into(), repos: vec![] }, by).unwrap().id
}

pub(in crate::host::tasks) fn made_use(t: &Tasks, by: &ItemDecider, department: &str, folders: &[&str]) -> String {
    let a = WorkflowUseSave { department: department.into(), workflow: Some("wf-ship".into()), folders: folders.iter().map(|f| f.to_string()).collect(), ..Default::default() };
    t.workflow_use_save(&a, by).unwrap().id
}

/// A use of a workflow file of a repo, which names the repo by its id.
pub(in crate::host::tasks) fn made_own_file_use(t: &Tasks, by: &ItemDecider, department: &str, repo_id: &str, file: &str) -> String {
    let a = WorkflowUseSave { department: department.into(), repo_id: Some(repo_id.into()), file_name: Some(file.into()), ..Default::default() };
    t.workflow_use_save(&a, by).unwrap().id
}

/// Takes the Đội or the use `id` out of the store.
pub(in crate::host::tasks) fn drop_unit(t: &Tasks, id: &str) {
    let c = t.store.conn_for_tests();
    let gone = c.execute("DELETE FROM teams WHERE id = ?1", [id]).unwrap() + c.execute("DELETE FROM workflow_uses WHERE id = ?1", [id]).unwrap();
    assert_eq!(gone, 1, "{id}");
}

/// Makes the stored list of repos of the Đội `id` one that cannot be read.
pub(in crate::host::tasks) fn spoil_team(t: &Tasks, id: &str) {
    assert_eq!(t.store.conn_for_tests().execute("UPDATE teams SET repos = 'not json' WHERE id = ?1", [id]).unwrap(), 1);
}

/// Makes the stored state of the agent `id` a word the host does not know.
pub(in crate::host::tasks) fn spoil_agent(t: &Tasks, id: &str) {
    assert_eq!(t.store.conn_for_tests().execute("UPDATE agent_defs SET state = 'zz' WHERE role_id = ?1", [id]).unwrap(), 1);
}

// ----- a card of the bot (IKE-521) -----

/// What a card keeps of a Việc, taken as the page takes it: from the answer of `item_detail`.
pub(in crate::host) fn shown_of(t: &Tasks, by: &ItemDecider, id: &str) -> ItemShown {
    let v = serde_json::to_value(t.item_detail(id, by).unwrap()).unwrap();
    let item = &v["card"]["item"];
    serde_json::from_value(json!({ "status": item["status"], "rev": item["rev"], "title": item["title"], "assignee": item["assignee"], "repo": item["repo"], "assigneeKind": item["assigneeTarget"]["kind"], "assigneeId": item["assigneeTarget"]["id"] })).unwrap()
}

/// The Đội `id` as a target.
pub(in crate::host::tasks) fn team_target(id: &str) -> AssigneeRef {
    tgt(AssigneeKind::Team, id)
}

pub(in crate::host) fn card_edit(id: &str, target: AssigneeRef, shown: ItemShown) -> ItemEdit {
    ItemEdit { id: id.into(), assignee_target: Some(target), card: Some(EditCard { shown }), ..Default::default() }
}

fn press(r: &Rig, id: &str, target: &AssigneeRef, shown: &ItemShown) -> Result<WorkItem, ErrorBody> {
    r.t.item_edit(&card_edit(id, target.clone(), shown.clone()), &r.desk)
}

/// Every column of the row of a Việc, as text.
fn columns(r: &Rig, id: &str) -> std::collections::BTreeMap<String, String> {
    let c = r.t.store.conn_for_tests();
    let mut st = c.prepare("SELECT * FROM work_items WHERE id = ?1").unwrap();
    let names: Vec<String> = st.column_names().iter().map(|n| n.to_string()).collect();
    st.query_row([id], |x| names.iter().enumerate().map(|(i, n)| Ok((n.clone(), format!("{:?}", x.get_ref(i)?)))).collect()).unwrap()
}

fn cards(r: &Rig) -> i64 {
    r.t.store.conn_for_tests().query_row("SELECT COUNT(*) FROM audit_log WHERE kind = 'bot_card.approved'", [], |x| x.get(0)).unwrap()
}

fn counts(r: &Rig) -> (i64, i64) {
    r.t.store.conn_for_tests().query_row("SELECT (SELECT COUNT(*) FROM tasks), (SELECT COUNT(*) FROM executions)", [], |x| Ok((x.get(0)?, x.get(1)?))).unwrap()
}

/// Nothing of the Việc changed, and neither a row nor an event says a card was taken.
fn nothing_written(r: &Rig, id: &str, before: &std::collections::BTreeMap<String, String>, edits: usize) {
    assert_eq!((&columns(r, id), cards(r), events(r, "item.edited").len()), (before, 0, edits));
}

#[test]
fn a_card_is_written_only_over_the_viec_as_shown_and_each_of_the_seven_fields_is_compared() {
    let r = rig("card-shown");
    agent(&r, "dev");
    let (held, next) = (tgt(AssigneeKind::Team, &mk_team(&r, "One").id), tgt(AssigneeKind::Team, &mk_team(&r, "Two").id));
    let id = viec(&r, Some(held.clone())).id;
    let shown = shown_of(&r.t, &r.desk, &id);
    assert_eq!((shown.status.as_str(), shown.assignee.as_deref(), shown.assignee_kind.as_deref(), shown.repo.as_deref()), ("todo", Some("One"), Some("team"), Some(r.repo.as_str())));
    let (before, edits) = (columns(&r, &id), events(&r, "item.edited").len());
    let others: [(&str, ItemShown); 10] = [
        ("status", ItemShown { status: "in_progress".into(), ..shown.clone() }),
        ("rev", ItemShown { rev: shown.rev + 1, ..shown.clone() }),
        ("title", ItemShown { title: "Another".into(), ..shown.clone() }),
        ("assignee", ItemShown { assignee: Some("Two".into()), ..shown.clone() }),
        ("no assignee", ItemShown { assignee: None, ..shown.clone() }),
        ("assigneeKind", ItemShown { assignee_kind: Some("agent".into()), ..shown.clone() }),
        ("no assigneeKind", ItemShown { assignee_kind: None, ..shown.clone() }),
        ("assigneeId", ItemShown { assignee_id: Some(next.id.clone()), ..shown.clone() }),
        ("repo", ItemShown { repo: Some("/elsewhere".into()), ..shown.clone() }),
        ("no repo", ItemShown { repo: None, ..shown.clone() }),
    ];
    for (what, other) in others {
        let e = press(&r, &id, &next, &other).unwrap_err();
        assert_eq!(e.code, ErrorCode::Changed, "{what}");
        nothing_written(&r, &id, &before, edits);
    }
    // the Việc holds the target already: the card has nothing to do
    assert_eq!(code(press(&r, &id, &held, &shown)), ErrorCode::Changed);
    nothing_written(&r, &id, &before, edits);
    // a change between the check and the write
    let (hook, weak) = (id.clone(), Arc::downgrade(&r.t));
    r.t.items.set_after_check(Some(Arc::new(move || {
        weak.upgrade().unwrap().store.conn_for_tests().execute("UPDATE work_items SET title = 'Late' WHERE id = ?1", [&hook]).unwrap();
    })));
    assert_eq!(code(press(&r, &id, &next, &shown)), ErrorCode::Changed);
    r.t.items.set_after_check(None);
    assert_eq!((columns(&r, &id)["assignee_id"].clone(), cards(&r)), (before["assignee_id"].clone(), 0));
    sql(&r, "UPDATE work_items SET title = 'A Viec'");
    // unchanged: written once
    let got = press(&r, &id, &next, &shown).unwrap();
    assert_eq!((got.assignee.as_deref(), target_of(&got), cards(&r), events(&r, "item.edited").len()), (Some("Two"), Some((next.kind, next.id.clone())), 1, edits + 1));
    // and a Việc with no assignee and no repo, both shown as null
    let bare = viec(&r, None).id;
    sql_params(&r, "UPDATE work_items SET repo = NULL WHERE id = ?1", &[&bare]);
    let shown = shown_of(&r.t, &r.desk, &bare);
    assert_eq!((&shown.assignee, &shown.assignee_kind, &shown.assignee_id, &shown.repo), (&None, &None, &None, &None));
    press(&r, &bare, &next, &shown).unwrap();
}

#[test]
fn a_card_assigns_and_does_nothing_else() {
    let r = rig("card-only");
    agent(&r, "dev");
    let next = tgt(AssigneeKind::Team, &mk_team(&r, "Two").id);
    let id = viec(&r, None).id;
    let card = card_edit(&id, next, shown_of(&r.t, &r.desk, &id));
    let (before, edits) = (columns(&r, &id), events(&r, "item.edited").len());
    for (what, bad) in [
        ("a title", ItemEdit { title: Some("x".into()), ..card.clone() }),
        ("a repo", ItemEdit { repo: Some(r.repo.clone()), ..card.clone() }),
        ("a text", ItemEdit { assignee: Some("x".into()), ..card.clone() }),
        ("a clear", ItemEdit { clear: vec!["parent".into()], ..card.clone() }),
        ("no target", ItemEdit { assignee_target: None, ..card.clone() }),
    ] {
        assert_eq!(code(r.t.item_edit(&bad, &r.desk)), ErrorCode::InvalidArgs, "{what}");
        nothing_written(&r, &id, &before, edits);
    }
    assert_eq!(code(r.t.item_edit(&card, &ItemDecider::raw("phone:dev1", "dev1"))), ErrorCode::Forbidden, "only an accepted Desktop");
    let gone = ItemEdit { id: "wi-none".into(), ..card.clone() };
    assert_eq!(code(r.t.item_edit(&gone, &r.desk)), ErrorCode::NotFound);
    nothing_written(&r, &id, &before, edits);
}

#[test]
fn a_card_has_one_audit_row_and_changes_the_assignee_and_nothing_else() {
    let r = rig("card-row");
    agent(&r, "dev");
    let next = tgt(AssigneeKind::Team, &mk_team(&r, "Two").id);
    let id = create(&r, Some("CANARY-text"), None).unwrap().id;
    let shown = shown_of(&r.t, &r.desk, &id);
    let (before, edits, had) = (columns(&r, &id), events(&r, "item.edited").len(), counts(&r));
    // no row, no assignment: the two are one transaction
    sql(&r, "CREATE TRIGGER no_card BEFORE INSERT ON audit_log WHEN NEW.kind = 'bot_card.approved' BEGIN SELECT RAISE(ABORT, 'no'); END");
    assert_eq!(press(&r, &id, &next, &shown).unwrap_err().code, ErrorCode::Internal);
    nothing_written(&r, &id, &before, edits);
    sql(&r, "DROP TRIGGER no_card");
    // a key store that cannot sign refuses, and nothing changes: a host started again, so no key is held from before
    let locked = MemKeys::new();
    locked.answer(crate::host::audit::KeyMode::Locked);
    let again = Tasks::with_registry(Store::open(&r.d).unwrap(), r.log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)), crate::host::runtime::Registry::new());
    again.audit_source_for_tests(KeySource::Mem(locked));
    let e = again.item_edit(&card_edit(&id, next.clone(), shown.clone()), &r.desk).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden, "{}", e.message);
    // the refusal of the locked key store and no other
    assert_eq!(e.message, crate::host::audit::Refusal::Locked.text());
    nothing_written(&r, &id, &before, edits);
    // "Dừng mọi việc tự động" does not refuse an assignment
    r.t.automatic_stop_and_wait(&crate::host::tasks::switch::Stopper::Desktop).unwrap();
    press(&r, &id, &next, &shown).unwrap();
    let after = columns(&r, &id);
    let changed: Vec<&str> = after.iter().filter(|(k, v)| before[*k] != **v).map(|(k, _)| k.as_str()).collect();
    assert_eq!(changed.iter().filter(|c| **c != "updated_at").collect::<Vec<_>>(), [&"assignee", &"assignee_id", &"assignee_kind"]);
    assert_eq!(counts(&r), had, "no Task and no lần chạy");
    assert_eq!(cards(&r), 1);
    let c = r.t.store.conn_for_tests();
    let mut st = c.prepare("SELECT * FROM audit_log WHERE kind = 'bot_card.approved'").unwrap();
    let n = st.column_count();
    let row: Vec<String> = st.query_row([], |x| (0..n).map(|i| Ok(format!("{:?}", x.get_ref(i)?))).collect()).unwrap();
    drop(st);
    assert!(!row.join(" ").contains("CANARY"), "{row:?}");
    let got: (String, String, String) = c.query_row("SELECT outcome, actor, decider_id FROM audit_log WHERE kind = 'bot_card.approved'", [], |x| Ok((x.get(0)?, x.get(1)?, x.get(2)?))).unwrap();
    assert_eq!(got, ("assign".to_string(), crate::host::audit::actor(r.desk.by()).to_string(), r.desk.id().to_string()));
    drop(c);
    let list = r.t.audit_list(&crate::host_proto::audit::AuditList::default(), "desktop").unwrap();
    let mine = serde_json::to_value(&list).unwrap().to_string();
    assert!(mine.contains("bot_card.approved") && mine.contains(&id), "{mine}");
}

#[test]
fn a_card_is_refused_for_a_target_the_plain_edit_refuses_and_in_the_same_words() {
    let r = rig("card-off");
    agent(&r, "dev");
    agent(&r, "qa");
    move_agent(&r, "qa", AgentState::Paused);
    // saved and never made available, and one that was terminated
    for id in ["draft", "ended"] {
        r.t.role_save(&Role { id: id.into(), name: id.into(), instruction: "x".into(), ..Default::default() }).unwrap();
        r.t.agent_def_save(&AgentDefSave { role: id.into(), version: 0, limits: limits(), notes: AgentNotes::default() }, &r.desk).unwrap();
    }
    move_agent(&r, "ended", AgentState::Available);
    move_agent(&r, "ended", AgentState::Terminated);
    // a use whose workflow is gone
    let dept = mk_dept(&r, "Eng");
    flow(&r, "wf-gone");
    let used = mk_use(&r, &dept.id, "wf-gone");
    r.t.workflow_delete("wf-gone").unwrap();
    let team = mk_team(&r, "Gone team").id;
    r.t.team_delete(&RecordDelete { id: team.clone(), version: 1 }, &r.desk).unwrap();
    let id = viec(&r, None).id;
    let shown = shown_of(&r.t, &r.desk, &id);
    let (before, edits) = (columns(&r, &id), events(&r, "item.edited").len());
    let refused = [("draft", tgt(AssigneeKind::Agent, "draft")), ("terminated", tgt(AssigneeKind::Agent, "ended")), ("a workflow gone", tgt(AssigneeKind::Use, &used.id))];
    for (what, target) in refused.into_iter().chain([("paused", tgt(AssigneeKind::Agent, "qa")), ("no such agent", tgt(AssigneeKind::Agent, "nobody")), ("a Đội gone", tgt(AssigneeKind::Team, &team)), ("a use gone", tgt(AssigneeKind::Use, "wu-0123456789ab"))]) {
        let plain = set_target(&r, &id, target.clone()).unwrap_err();
        let card = press(&r, &id, &target, &shown).unwrap_err();
        assert_eq!((card.code, &card.message), (plain.code, &plain.message), "{what}");
        nothing_written(&r, &id, &before, edits);
    }
}

/// What the page read stays comparable with the stored Việc whatever became of the target it holds, and in every status.
#[test]
fn what_a_card_showed_still_compares_after_the_held_target_changed_and_in_every_status() {
    let r = rig("card-held");
    agent(&r, "dev");
    agent(&r, "qa");
    let next = tgt(AssigneeKind::Agent, "qa");
    let dept = mk_dept(&r, "Eng");
    flow(&r, "wf-a");
    let (one, two) = (mk_team(&r, "One"), mk_team(&r, "Two"));
    let (first, second) = (mk_use(&r, &dept.id, "wf-a"), mk_repo_use(&r, &dept.id, "file.md"));
    let held = [
        ("a Role renamed", tgt(AssigneeKind::Agent, "dev")),
        ("a Đội renamed", tgt(AssigneeKind::Team, &one.id)),
        ("a Đội gone", tgt(AssigneeKind::Team, &two.id)),
        ("a use gone", tgt(AssigneeKind::Use, &first.id)),
        ("a use of a repo's file gone", tgt(AssigneeKind::Use, &second.id)),
    ];
    let items: Vec<WorkItem> = held.iter().map(|(_, t)| viec(&r, Some(t.clone()))).collect();
    set_role_name(&r, "dev", "Renamed");
    sql_params(&r, "UPDATE teams SET name = 'Renamed' WHERE id = ?1", &[&one.id]);
    for gone in [&two.id, &first.id, &second.id] {
        drop_unit(&r.t, gone);
    }
    for ((what, _), item) in held.iter().zip(&items) {
        let shown = shown_of(&r.t, &r.desk, &item.id);
        press(&r, &item.id, &next, &shown).unwrap_or_else(|e| panic!("{what}: {e:?}"));
    }
    // every status: the word the page reads is the stored one, and an unchanged card never reads as changed
    let id = viec(&r, None).id;
    for status in [ItemStatus::Backlog, ItemStatus::Todo, ItemStatus::Doing, ItemStatus::Review, ItemStatus::Done, ItemStatus::Cancelled] {
        sql_params(&r, "UPDATE work_items SET status = ?1, assignee = NULL, assignee_kind = NULL, assignee_id = NULL WHERE id = ?2", &[&status.as_str(), &id]);
        let shown = shown_of(&r.t, &r.desk, &id);
        assert_eq!(shown.status, status.as_str());
        press(&r, &id, &next, &shown).unwrap_or_else(|e| panic!("{status:?}: {e:?}"));
    }
}
