//! Tests of the workflow use of a department (V2-4, IKE-340), written from docs/v2-agent-definitions-spec.md (section 17, the ACs AC115 to AC152, and
//! 18.13). Each name says what holds. A test has a temporary data folder of its own and a key store of its own (`MemKeys`); none touches a keychain, a
//! Claude item or the user's folders. The runs are the fake adapter's and they hang or are cancelled: nothing here sleeps; every effect of a run that
//! is read in the background is waited for (`waiting`).
//!
//! The text of a refusal follows the app language, so a test reads the code and the item number, never a word. A path that a test passes to `folder_holds`
//! or to a start is the text `approved_folder` made (canonical), never a temporary path as typed (macOS `/var` is `/private/var`).
//!
//! This file makes departments with an available lead, Đội, definitions and runs, and it reads and writes the records by SQL: it is named on purpose in
//! the scans of `agent_defs_tests.rs` (the files that may name the tables and the words of the records).
use super::super::items::test_desktop;
use super::*;
use crate::host::audit::{KeyMode, KeySource, MemKeys, NewRow, Signer};
use crate::host::store::teams::TeamWrite;
use crate::host::store::RuleSaved;
use crate::host::{NoObserver, RING_BYTES};
use crate::host_proto::RunState as WfState;
use rusqlite::types::ValueRef;
use std::path::PathBuf;
use std::time::{Duration, Instant};

struct Rig {
    t: Arc<Tasks>,
    log: Arc<EventLog>,
    keys: Arc<MemKeys>,
    d: PathBuf,
    desk: ItemDecider,
}

impl Drop for Rig {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.d);
    }
}

fn folder(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("iketerm-uses-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn rig(name: &str) -> Rig {
    let d = folder(name);
    let desk = test_desktop(&d);
    host_over(d, MemKeys::new(), desk)
}

fn host_over(d: PathBuf, keys: Arc<MemKeys>, desk: ItemDecider) -> Rig {
    let log = EventLog::open(&d.join("events"), 1).unwrap();
    let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
    t.audit_source_for_tests(KeySource::Mem(keys.clone()));
    // the machine may not fence a run (Windows CI): these are not tests of the fence
    crate::host::runtime::claude::sandbox::allow_unfenced_for_tests(&d);
    for id in ["dev", "qa"] {
        t.role_save(&Role { id: id.into(), name: id.into(), instruction: format!("You are {id}."), ..Default::default() }).unwrap();
    }
    Rig { t, log, keys, d, desk }
}

/// A restarted host over the same folder and the same key store: a new in-memory key, so a call that asks the key store is seen as one.
fn restarted(r: &Rig) -> Rig {
    crate::host::tasks::engine_tests::host_ended(&r.t);
    let log = EventLog::open(&r.d.join("events"), 2).unwrap();
    let t = Tasks::new(Store::open(&r.d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
    t.audit_source_for_tests(KeySource::Mem(r.keys.clone()));
    Rig { t, log, keys: r.keys.clone(), d: r.d.clone(), desk: ItemDecider::raw("desktop", r.desk.id()) }
}

/// A second Desktop key the host accepts: the owner's other machine.
fn second_desktop(r: &Rig) -> ItemDecider {
    let k = crate::host_proto::proof::DesktopKey::ensure(&r.d, "second").unwrap();
    let p = DesktopProve { public_key: k.public(), signature: k.sign("n"), label: "b".into() };
    assert_eq!(crate::host::desktops::prove(&r.d, "n", &p), Ok(false), "it waits");
    crate::host::desktops::accept(&r.d, &k.public()).unwrap();
    ItemDecider::from_proven_key(&k.public())
}

fn waiting(what: &str, mut f: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(60);
    while !f() {
        assert!(Instant::now() < end, "gave up waiting for {what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

// ----- the records a use names -----

fn limits() -> AgentLimits {
    AgentLimits {
        runtime: "fake".into(),
        ceiling: AgentCeiling { modes: vec![RunMode::Headless], model: None, permission_modes: vec!["plan".into(), "default".into()], allow: vec!["Read".into()], deny: vec![] },
        budget: AgentBudget { max_seconds: Some(600), ..Default::default() },
    }
}

/// An available agent definition for the Role `id` (made by `rig`).
fn agent(r: &Rig, id: &str) {
    r.t.agent_def_save(&AgentDefSave { role: id.into(), version: 0, limits: limits(), notes: AgentNotes::default() }, &r.desk).unwrap();
    let v = r.t.agent_def_list(&r.desk).unwrap().agents.into_iter().find(|a| a.role == id).unwrap().version;
    r.t.agent_def_move(&AgentDefMove { role: id.into(), version: v, to: AgentState::Available }, &r.desk).unwrap();
}

fn mk_dept(r: &Rig, name: &str) -> Department {
    r.t.department_save(&DepartmentSave { id: String::new(), version: 0, name: name.into(), description: String::new(), lead: "dev".into(), repos: vec![] }, &r.desk).unwrap()
}

fn mk_team(r: &Rig, name: &str, department: Option<&str>) -> Team {
    r.t.team_save(&TeamSave { id: String::new(), version: 0, name: name.into(), description: String::new(), lead: "dev".into(), members: vec!["dev".into()], repos: vec![], department: department.map(String::from) }, &r.desk).unwrap()
}

const HANG: &str = r#"[{"event":"started"},{"event":"hang"}]"#;

/// A workflow of one auto stage whose one step hangs, so a run from it stays going until it is cancelled.
fn flow(r: &Rig, id: &str) {
    let stage = Stage { condition: None, checks: Default::default(), id: "s0".into(), name: "S0".into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, steps: vec![WorkflowStep { retry: None, id: "p00".into(), role: "dev".into(), task: HANG.into() }], fix_loop: None, gate: String::new(), push: false };
    r.t.workflow_save(&Workflow { id: id.into(), name: format!("Flow {id}"), description: String::new(), stages: vec![stage], builtin: None }).unwrap();
}

/// A folder with a `.git` folder in it, and `sub`, `sub2` and `sub/x` inside: a repo, as `repoid` reads one (no git run).
fn repo(r: &Rig, name: &str) -> PathBuf {
    let p = r.d.join(name);
    std::fs::create_dir_all(p.join(".git")).unwrap();
    std::fs::write(p.join(".git").join("config"), "").unwrap();
    for sub in ["sub/x", "sub2"] {
        std::fs::create_dir_all(p.join(sub)).unwrap();
    }
    p
}

fn text(p: &Path) -> String {
    p.to_str().unwrap().to_string()
}

/// The canonical text of an existing folder of a repo, as the store keeps it.
fn canon(p: &Path) -> String {
    repoid::approved_folder(&text(p)).unwrap_or_else(|| panic!("{} is not approvable", p.display()))
}

fn req(department: &str, workflow: &str, folders: &[&Path]) -> WorkflowUseSave {
    WorkflowUseSave { department: department.into(), workflow: Some(workflow.into()), folders: folders.iter().map(|f| text(f)).collect(), ..Default::default() }
}

fn repo_req(department: &str, repo_id: &str, file: &str) -> WorkflowUseSave {
    WorkflowUseSave { department: department.into(), repo_id: Some(repo_id.into()), file_name: Some(file.into()), ..Default::default() }
}

fn hex32(c: char) -> String {
    c.to_string().repeat(32)
}

fn save(r: &Rig, q: &WorkflowUseSave) -> Result<WorkflowUse, ErrorBody> {
    r.t.workflow_use_save(q, &r.desk)
}

fn del(id: &str, version: u32) -> RecordDelete {
    RecordDelete { id: id.into(), version }
}

fn as_req(u: &WorkflowUse) -> WorkflowUseSave {
    WorkflowUseSave { id: u.id.clone(), version: u.version, department: u.department.clone(), team: u.team.clone(), workflow: u.workflow.clone(), folders: u.folders.iter().map(|f| f.path.clone()).collect(), repo_id: u.repo_id.clone(), file_name: u.file_name.clone() }
}

fn uses(r: &Rig) -> Vec<WorkflowUse> {
    r.t.workflow_use_list(&r.desk).unwrap().uses
}

fn code<T: std::fmt::Debug>(x: Result<T, ErrorBody>) -> ErrorCode {
    x.unwrap_err().code
}

fn names_item(e: &ErrorBody, n: usize) -> bool {
    e.message.contains(&format!("{n})"))
}

/// What the records and the log hold, to see that a refusal wrote nothing: the use table, the audit rows and the events of the family.
fn state(r: &Rig) -> (String, usize, usize) {
    (dump(r, "workflow_uses"), r.t.store.audit_rows().unwrap().len(), events_of_family(r))
}

fn events(r: &Rig, kind: &str) -> Vec<Value> {
    r.log.tail(0, 5000).into_iter().filter(|e| e["type"] == kind).collect()
}

fn events_of_family(r: &Rig) -> usize {
    ["workflow_use.saved", "workflow_use.deleted"].iter().map(|k| events(r, k).len()).sum()
}

/// AC68: a use may name a graph, and starts it.
#[test]
fn a_use_of_a_workflow_that_became_a_graph_is_not_gone_is_saved_and_starts_it() {
    let r = rig("graph-use");
    let w = world(&r);
    let chain = r.t.workflow_get("wf-a").unwrap();
    r.t.store.graph_put(&crate::host::graph::graph_of(&chain), &[], None).unwrap();
    assert!(!uses(&r).remove(0).workflow_gone);
    let other = repo(&r, "other");
    save(&r, &req(&w.dept.id, "wf-a", &[&other])).expect("a use of a graph is saved");
    let run = go(&r, &args("wf-a", &w.sub, Some(&w.used.id))).unwrap();
    ended(&r, &run.id);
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

/// Every table but the use table and the audit, dumped.
fn outside(r: &Rig) -> Vec<(String, String)> {
    tables(r).into_iter().filter(|t| !["workflow_uses", "audit_log"].contains(&t.as_str())).map(|t| (t.clone(), dump(r, &t))).collect()
}

fn count(r: &Rig, table: &str) -> i64 {
    r.t.store.conn_for_tests().query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |x| x.get(0)).unwrap()
}

/// What a refused start must leave alone: the Tasks, the Executions, the runs, the audit rows and the events of a start.
fn made(r: &Rig) -> (i64, i64, i64, usize, usize) {
    (count(r, "tasks"), count(r, "executions"), count(r, "wf_runs"), r.t.store.audit_rows().unwrap().len(), events(r, "wfrun.started").len())
}

/// An id of the shape the host makes, with the row written by SQL (a row the commands refuse to make, or a repo use).
fn sql_use(r: &Rig, id: &str, department: &str, workflow: &str, repo: &str, folders: &str, file_name: &str) {
    r.t.store
        .conn_for_tests()
        .execute("INSERT INTO workflow_uses (id, version, department, team, workflow, folders, repo, file_name, created_at, updated_at) VALUES (?1, 1, ?2, '', ?3, ?4, ?5, ?6, 't', 't')", rusqlite::params![id, department, workflow, folders, repo, file_name])
        .unwrap();
}

/// The world most tests start from: an available lead, a department, an Đội of it, a workflow, a repo `R`, and an ikeTerm use of the department for the
/// workflow with the one folder `R/sub` (the team named).
struct World {
    dept: Department,
    team: Team,
    repo: PathBuf,
    used: WorkflowUse,
    /// The canonical text of `R/sub`, of `R` and of `R/sub2`: what a start's `cwd` is.
    sub: String,
    root: String,
    sub2: String,
}

fn world(r: &Rig) -> World {
    agent(r, "dev");
    let dept = mk_dept(r, "Eng");
    let team = mk_team(r, "Core", Some(&dept.id));
    flow(r, "wf-a");
    let rp = repo(r, "repo");
    let q = WorkflowUseSave { team: Some(team.id.clone()), ..req(&dept.id, "wf-a", &[&rp.join("sub")]) };
    let used = save(r, &q).unwrap();
    World { dept, team, sub: canon(&rp.join("sub")), root: canon(&rp), sub2: canon(&rp.join("sub2")), repo: rp, used }
}

fn args(workflow: &str, cwd: &str, use_id: Option<&str>) -> WfRunStart {
    WfRunStart { workflow: workflow.into(), task: "Ship".into(), ticket: "IKE-9".into(), cwd: cwd.into(), runtime: Some("fake".into()), workflow_use: use_id.map(String::from), ..Default::default() }
}

fn go(r: &Rig, a: &WfRunStart) -> Result<WorkflowRun, ErrorBody> {
    r.t.wfrun_start_item(a, &r.desk)
}

fn ended(r: &Rig, run: &str) {
    r.t.wfrun_cancel(run).unwrap();
    waiting("the run to end", || r.t.wfrun_get(run).unwrap().state != WfState::Running);
}

fn grant_dirs(dirs: &[&str]) -> Option<Grant> {
    Some(Grant { dirs: dirs.iter().map(|d| d.to_string()).collect(), ..Default::default() })
}

// ============================ AC115: the store step (the migration itself is tested in `store.rs`) ============================

#[test]
fn a_store_of_35_steps_comes_up_with_an_empty_use_list_and_old_runs_have_no_use() {
    let d = folder("a115");
    {
        let c = rusqlite::Connection::open(crate::host::store::db_path(&d)).unwrap();
        for step in &crate::host::store::migrations()[..35] {
            c.execute_batch(step).unwrap();
        }
        c.pragma_update(None, "user_version", 35).unwrap();
    }
    let desk = test_desktop(&d);
    let r = host_over(d, MemKeys::new(), desk);
    assert_eq!(r.t.workflow_use_list(&r.desk).unwrap(), WorkflowUsesOk { uses: vec![], unreadable: vec![] });
    assert!(dump(&r, "store_floor").lines().any(|l| l == "36|36|"), "the floor is the step's own number");
}

// ============================ AC116: creating ============================

fn is_made_id(id: &str) -> bool {
    id.strip_prefix("wu-").is_some_and(|h| h.len() == 12 && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}

#[test]
fn a_create_gets_a_host_made_id_and_version_1_and_a_wrong_pair_of_id_and_version_writes_nothing() {
    let r = rig("a116");
    let w = world(&r);
    let u = &w.used;
    assert!(is_made_id(&u.id), "{}", u.id);
    assert_eq!((u.version, u.department.as_str(), u.workflow.as_deref(), u.created_at.is_empty(), u.created_at == u.updated_at), (1, w.dept.id.as_str(), Some("wf-a"), false, true));
    assert_eq!((u.team.clone(), u.folders.iter().map(|f| f.path.clone()).collect::<Vec<_>>()), (Some(w.team.id.clone()), vec![w.sub.clone()]));
    assert_eq!(uses(&r), vec![u.clone()]);
    let before = state(&r);
    let other = req(&w.dept.id, "wf-a", &[&w.repo]);
    assert_eq!(code(save(&r, &WorkflowUseSave { id: "wu-1".into(), version: 0, ..other.clone() })), ErrorCode::InvalidArgs);
    assert_eq!(code(save(&r, &WorkflowUseSave { version: 3, ..other.clone() })), ErrorCode::InvalidArgs);
    assert_eq!(code(save(&r, &WorkflowUseSave { id: "wu-0123456789ab".into(), version: 3, ..other })), ErrorCode::NotFound);
    assert_eq!(state(&r), before);
}

// ============================ AC117: bounds and shape, before any read ============================

/// Every character of the host's own set of format characters, from the function itself.
fn format_chars() -> Vec<char> {
    (0..=0x10FFFFu32).filter_map(char::from_u32).filter(|c| crate::host::steprun::is_format(*c)).collect()
}

#[test]
fn each_bound_of_a_use_is_refused_before_any_read_and_writes_nothing() {
    let r = rig("a117");
    let w = world(&r);
    let ok = req(&w.dept.id, "wf-a", &[&w.repo]);
    let long = "x".repeat(65);
    let sub = text(&w.repo.join("sub"));
    let mut bad: Vec<(String, WorkflowUseSave)> = vec![
        ("a department id over 64 bytes".into(), WorkflowUseSave { department: long.clone(), ..ok.clone() }),
        ("a department id that is not plain".into(), WorkflowUseSave { department: "dp/1".into(), ..ok.clone() }),
        ("an empty department id".into(), WorkflowUseSave { department: String::new(), ..ok.clone() }),
        ("a team id over 64 bytes".into(), WorkflowUseSave { team: Some(long.clone()), ..ok.clone() }),
        ("a workflow id over 64 bytes".into(), WorkflowUseSave { workflow: Some(long), ..ok.clone() }),
        ("a repo id of 31 characters".into(), WorkflowUseSave { workflow: None, folders: vec![], repo_id: Some("a".repeat(31)), file_name: Some("f".into()), ..ok.clone() }),
        ("a repo id in upper case".into(), WorkflowUseSave { workflow: None, folders: vec![], repo_id: Some("A".repeat(32)), file_name: Some("f".into()), ..ok.clone() }),
        ("5 folders as sent, all one folder".into(), WorkflowUseSave { folders: vec![sub.clone(); 5], ..ok.clone() }),
        ("a folder of 1025 bytes".into(), WorkflowUseSave { folders: vec!["a".repeat(1025)], ..ok.clone() }),
        ("an empty file name".into(), repo_req(&w.dept.id, &hex32('a'), "")),
        ("a file name of spaces".into(), repo_req(&w.dept.id, &hex32('a'), "   ")),
        ("a file name of 121 bytes".into(), repo_req(&w.dept.id, &hex32('a'), &"n".repeat(121))),
        ("a new line in a file name".into(), repo_req(&w.dept.id, &hex32('a'), "a\nb")),
        ("a tab in a file name".into(), repo_req(&w.dept.id, &hex32('a'), "a\tb")),
        ("an id with a version of 0".into(), WorkflowUseSave { id: w.used.id.clone(), version: 0, ..ok.clone() }),
        ("an id that is not the shape the host makes".into(), WorkflowUseSave { id: "wu-XYZ".into(), version: 1, ..ok.clone() }),
    ];
    for c in format_chars() {
        bad.push((format!("format character U+{:04X} in a file name", c as u32), repo_req(&w.dept.id, &hex32('a'), &format!("a{c}b"))));
    }
    let before = state(&r);
    for (label, q) in &bad {
        let e = save(&r, q).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "{label}: {e:?}");
    }
    assert_eq!(state(&r), before, "nothing was written");
    // 120 bytes passes, and a file name is trimmed first
    assert!(save(&r, &repo_req(&w.dept.id, &hex32('a'), &format!("  {}  ", "n".repeat(120)))).is_ok());
}

// ============================ AC118: two kinds, never mixed ============================

#[test]
fn the_two_kinds_are_never_mixed_and_a_repo_use_reads_no_folder() {
    let r = rig("a118");
    let w = world(&r);
    let (d, rp) = (w.dept.id.as_str(), &w.repo);
    let ik = req(d, "wf-a", &[rp]);
    let repo_use = repo_req(d, &hex32('c'), "ship.json");
    let cases: Vec<(&str, WorkflowUseSave)> = vec![
        ("an ikeTerm use with no workflow", WorkflowUseSave { workflow: None, ..ik.clone() }),
        ("an ikeTerm use with no folder", WorkflowUseSave { folders: vec![], ..ik.clone() }),
        ("an ikeTerm use with a repo id", WorkflowUseSave { repo_id: Some(hex32('c')), ..ik.clone() }),
        ("an ikeTerm use with a file name", WorkflowUseSave { file_name: Some("f".into()), ..ik.clone() }),
        ("a repo use with no repo id", WorkflowUseSave { repo_id: None, ..repo_use.clone() }),
        ("a repo use with no file name", WorkflowUseSave { file_name: None, ..repo_use.clone() }),
        ("a repo use with a workflow", WorkflowUseSave { workflow: Some("wf-a".into()), ..repo_use.clone() }),
        ("a repo use with a folder", WorkflowUseSave { folders: vec![text(rp)], ..repo_use.clone() }),
        ("a repo use with a folder that does not exist", WorkflowUseSave { folders: vec![text(&rp.join("missing"))], ..repo_use.clone() }),
        ("neither kind", WorkflowUseSave { workflow: None, folders: vec![], ..ik.clone() }),
    ];
    let before = state(&r);
    for (label, q) in &cases {
        let e = save(&r, q).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "{label}: {e:?}");
    }
    assert_eq!(state(&r), before);
    // a repo use is a label: it saves for a repo id of no repo on this machine, with no folder read
    let u = save(&r, &repo_use).unwrap();
    assert_eq!((u.workflow.clone(), u.repo_id.clone(), u.file_name.clone(), u.folders.len()), (None, Some(hex32('c')), Some("ship.json".into()), 0));
}

// ============================ AC119: approved folders ============================

#[test]
fn a_folder_is_stored_as_the_exact_canonical_folder_typed_and_every_unapprovable_folder_is_refused_by_item() {
    let r = rig("a119");
    let w = world(&r);
    let (rp, d) = (&w.repo, w.dept.id.as_str());
    // a subfolder stays a subfolder; two spellings are one; a folder and its subfolder are both kept; sorted
    let spelled = format!("{}{}", text(&rp.join("sub")), std::path::MAIN_SEPARATOR);
    let u = save(&r, &WorkflowUseSave { folders: vec![text(&rp.join("sub").join("x")), text(rp), text(&rp.join("sub")), spelled], ..req(d, "wf-a", &[]) }).unwrap();
    flow(&r, "wf-d");
    let dotted = save(&r, &WorkflowUseSave { folders: vec![text(&rp.join("sub").join("."))], ..req(d, "wf-d", &[]) });
    assert_eq!(dotted.map(|u| u.folders[0].path.clone()).unwrap_or_default(), canon(&rp.join("sub")), "a `.` component is the same folder");
    let mut want = vec![canon(&rp.join("sub").join("x")), canon(rp), canon(&rp.join("sub"))];
    want.sort();
    assert_eq!(u.folders.iter().map(|f| f.path.clone()).collect::<Vec<_>>(), want);
    assert!(u.folders.iter().all(|f| !f.path.starts_with(r"\\?\")), "no verbatim prefix");
    assert!(want.contains(&canon(&rp.join("sub"))) && !want.iter().all(|p| *p == w.root), "never widened to the main worktree");
    // every folder that cannot be approved is refused with its item number, and the answer holds no path
    let plain = r.d.join("plain");
    std::fs::create_dir_all(&plain).unwrap();
    std::fs::write(rp.join("file.txt"), "x").unwrap();
    let bad = [
        ("relative", "relative/path".to_string()),
        ("a dot", ".".into()),
        ("dot dot", text(&rp.join("sub").join("..").join("sub"))),
        ("a control character", format!("{}/a\nb", text(rp))),
        ("a network path", r"\\srv\share\repo".into()),
        ("a network path with slashes", "//srv/share/repo".into()),
        ("a verbatim network path", r"\\?\UNC\srv\share\repo".into()),
        ("a network path, backslash then slash", r"\/srv\share".into()),
        ("a network path, slash then backslash", r"/\srv\share".into()),
        ("a verbatim network path in lower case", r"\\?\unc\srv\share".into()),
        ("an NT namespace path", r"\\?\GLOBALROOT\Device\Mup\srv\share".into()),
        ("missing", text(&rp.join("missing"))),
        ("a file", text(&rp.join("file.txt"))),
        ("outside any repo", text(&plain)),
        ("over the cap", format!("{}/{}", text(rp), "x".repeat(1024))),
    ];
    for (label, b) in bad {
        let e = save(&r, &WorkflowUseSave { folders: vec![text(rp), b.clone()], ..req(d, "wf-b", &[]) }).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "{label}: {e:?}");
        assert!(names_item(&e, 2) || label == "over the cap", "{label}: names the item: {e:?}");
        assert!(!e.message.contains(&text(rp)) && !e.message.contains("srv"), "{label}: no path in the text: {e:?}");
    }
}

// ============================ AC120: no secret and no echo ============================

#[test]
fn a_secret_in_the_file_name_is_refused_by_field_and_a_canary_in_any_field_is_in_no_error() {
    let r = rig("a120");
    let w = world(&r);
    let d = w.dept.id.as_str();
    let before = state(&r);
    for (label, name) in [
        ("a URL with a user part", "https://user:pass@example.com/x"),
        ("a token as a query value", "https://example.com/x?access_token=abcdef1234567890abcdef"),
        ("a private key block", "-----BEGIN PRIVATE KEY-----abc-----END PRIVATE KEY-----"),
    ] {
        let e = save(&r, &repo_req(d, &hex32('a'), name)).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "{label}: {e:?}");
        assert!(!e.message.contains("pass") && !e.message.contains("abcdef") && !e.message.contains("PRIVATE"), "{label}: {e:?}");
    }
    assert_eq!(state(&r), before);
    // a canary in the file name, the repo id, a folder and an id never reaches a text
    let canary = "CANARY-USE-4417";
    let mut texts = vec![];
    for q in [repo_req(d, &hex32('a'), &format!("{canary}\n{canary}")), repo_req(d, &format!("{canary}{canary}"), "f"), WorkflowUseSave { folders: vec![format!("{}/{canary}", text(&w.repo))], ..req(d, "wf-b", &[]) }, WorkflowUseSave { team: Some(format!("{canary}/x")), ..req(d, "wf-a", &[&w.repo]) }, WorkflowUseSave { workflow: Some(format!("{canary}-wf")), ..req(d, "wf-a", &[&w.repo]) }] {
        texts.push(save(&r, &q).unwrap_err().message);
    }
    texts.push(r.t.workflow_use_delete(&del(&format!("wu-{canary}"), 1), &r.desk).unwrap_err().message);
    assert!(texts.iter().all(|t| !t.contains("CANARY")), "{texts:?}");
}

// ============================ AC121: the links, in one transaction ============================

#[test]
fn the_department_the_team_and_the_workflow_must_exist_and_belong_and_a_team_deleted_in_the_window_refuses_the_save() {
    let r = rig("a121");
    let w = world(&r);
    let (d, rp) = (w.dept.id.as_str(), &w.repo);
    let other = mk_dept(&r, "Ops");
    let t2 = mk_team(&r, "Late", Some(&w.dept.id));
    for id in ["wf-b", "wf-c", "wf-e"] {
        flow(&r, id);
    }
    let ok = req(d, "wf-b", &[rp]);
    assert_eq!(code(save(&r, &WorkflowUseSave { department: "dp-0123456789ab".into(), ..ok.clone() })), ErrorCode::NotFound);
    assert_eq!(code(save(&r, &WorkflowUseSave { team: Some("tm-0123456789ab".into()), ..ok.clone() })), ErrorCode::NotFound);
    assert_eq!(code(save(&r, &WorkflowUseSave { workflow: Some("wf-none".into()), ..ok.clone() })), ErrorCode::NotFound);
    let elsewhere = save(&r, &WorkflowUseSave { team: Some(w.team.id.clone()), department: other.id.clone(), ..ok.clone() }).unwrap_err();
    assert_eq!(elsewhere.code, ErrorCode::InvalidArgs, "an Đội of another department");
    assert_eq!(uses(&r).len(), 1);
    // an Đội of the department, and none, are accepted; a lead that is paused does not matter
    assert!(save(&r, &WorkflowUseSave { team: Some(w.team.id.clone()), ..ok.clone() }).is_ok());
    assert!(save(&r, &WorkflowUseSave { workflow: Some("wf-c".into()), ..ok.clone() }).is_ok());
    let v = r.t.agent_def_list(&r.desk).unwrap().agents.into_iter().find(|a| a.role == "dev").unwrap().version;
    r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: v, to: AgentState::Paused }, &r.desk).unwrap();
    assert!(save(&r, &req(d, "wf-e", &[rp])).is_ok(), "a department whose lead is paused saves");
    // the Đội is deleted between the pre-check and the write: the save is refused and leaves no row
    flow(&r, "wf-d");
    let before = uses(&r).len();
    let (t, desk, id) = (r.t.clone(), ItemDecider::raw("desktop", r.desk.id()), t2.id.clone());
    r.t.workflow_uses.set_after_check(Some(Arc::new(move || {
        t.team_delete(&RecordDelete { id: id.clone(), version: 1 }, &desk).unwrap();
    })));
    let e = save(&r, &WorkflowUseSave { team: Some(t2.id.clone()), ..req(d, "wf-d", &[rp]) }).unwrap_err();
    r.t.workflow_uses.set_after_check(None);
    assert_eq!(e.code, ErrorCode::NotFound, "{e:?}");
    assert_eq!(uses(&r).len(), before);
}

// ============================ AC122: unique ============================

#[test]
fn a_second_use_of_one_department_workflow_and_team_is_taken_and_a_different_team_or_department_passes() {
    let r = rig("a122");
    let w = world(&r);
    let (d, rp) = (w.dept.id.as_str(), &w.repo);
    let same = WorkflowUseSave { team: Some(w.team.id.clone()), ..req(d, "wf-a", &[&rp.join("sub2")]) };
    let before = state(&r);
    let e = save(&r, &same).unwrap_err();
    assert_eq!(e.code, ErrorCode::Exists, "{e:?}");
    assert!(!e.message.contains(d) && !e.message.contains("wf-a"), "{e:?}");
    assert_eq!(state(&r), before);
    // the same use saved again passes
    assert!(save(&r, &as_req(&w.used)).is_ok());
    // another Đội (or none) passes; so does the same workflow in another department
    let t2 = mk_team(&r, "Two", Some(d));
    assert!(save(&r, &WorkflowUseSave { team: Some(t2.id.clone()), ..same.clone() }).is_ok());
    assert!(save(&r, &req(d, "wf-a", &[rp])).is_ok());
    let ops = mk_dept(&r, "Ops");
    assert!(save(&r, &req(&ops.id, "wf-a", &[rp])).is_ok());
    // a repo use: the same repo id and file name is taken, compared exactly after the trim; another name passes
    assert!(save(&r, &repo_req(d, &hex32('a'), "ship.json")).is_ok());
    assert_eq!(code(save(&r, &repo_req(d, &hex32('a'), "  ship.json "))), ErrorCode::Exists);
    assert!(save(&r, &repo_req(d, &hex32('a'), "Ship.json")).is_ok(), "a different spelling is another use");
    // an update that makes it equal to another use is taken too
    let u = save(&r, &repo_req(d, &hex32('b'), "x")).unwrap();
    assert_eq!(code(save(&r, &WorkflowUseSave { repo_id: Some(hex32('a')), file_name: Some("ship.json".into()), ..as_req(&u) })), ErrorCode::Exists);
}

// ============================ AC123: caps and one frame ============================

#[test]
fn the_65th_use_is_refused_and_the_worst_case_list_fits_one_frame() {
    let r = rig("a123");
    agent(&r, "dev");
    let d = mk_dept(&r, "Eng");
    let mut made = vec![];
    for i in 0..USES_MAX {
        made.push(save(&r, &repo_req(&d.id, &hex32('a'), &format!("f{i}"))).unwrap());
    }
    let before = state(&r);
    assert_eq!(code(save(&r, &repo_req(&d.id, &hex32('a'), "one more"))), ErrorCode::InvalidArgs);
    assert_eq!(state(&r), before);
    // a save of an existing use at the cap passes
    let again = save(&r, &WorkflowUseSave { file_name: Some("renamed".into()), ..as_req(&made[0]) }).unwrap();
    assert_eq!(again.version, 2);
    // the worst case: 64 uses of 4 folders of 1024 bytes of a character that JSON escapes to two bytes, one row over a cap
    r.t.store.conn_for_tests().execute("DELETE FROM workflow_uses", []).unwrap();
    let folders = serde_json::to_string(&vec!["\"".repeat(USE_FOLDER_MAX); USE_FOLDERS_MAX]).unwrap();
    for i in 0..USES_MAX {
        sql_use(&r, &format!("wu-{i:012x}"), &format!("dp-{i}"), "wf-a", "", &folders, "");
    }
    let listed = r.t.workflow_use_list(&r.desk).unwrap();
    assert_eq!((listed.uses.len(), listed.unreadable.len()), (USES_MAX, 0));
    let frame = crate::host_proto::encode(&Frame::Res(Response::ok(1, &listed))).unwrap();
    assert!(frame.len() < crate::host_proto::MAX_FRAME, "{} bytes", frame.len());
    assert!(frame.len() > USES_MAX * USE_FOLDERS_MAX * USE_FOLDER_MAX * 2, "the escapes are counted");
    // a stored row that breaks a cap once parsed is unreadable, and none of its folders is made canonical
    r.t.store.conn_for_tests().execute("DELETE FROM workflow_uses", []).unwrap();
    sql_use(&r, "wu-000000000001", "dp-1", "wf-a", "", &serde_json::to_string(&vec!["/a"; 5]).unwrap(), "");
    sql_use(&r, "wu-000000000002", "dp-2", "wf-a", "", &serde_json::to_string(&vec!["a".repeat(USE_FOLDER_MAX + 1)]).unwrap(), "");
    let listed = r.t.workflow_use_list(&r.desk).unwrap();
    assert_eq!((listed.uses.len(), listed.unreadable.iter().map(|u| u.id.as_str()).collect::<Vec<_>>()), (0, vec!["wu-000000000001", "wu-000000000002"]));
}

// ============================ AC124: one form, version and replay ============================

#[test]
fn an_equal_save_with_the_version_seen_writes_nothing_and_asks_no_key_store_and_another_version_is_exists() {
    let r = rig("a124");
    let w = world(&r);
    let n = restarted(&r);
    let (before, calls) = (state(&n), n.keys.calls().len());
    // equal content, the version seen: the use as it is, no step, no row, no event, no key store
    let same = n.t.workflow_use_save(&as_req(&w.used), &n.desk).unwrap();
    assert_eq!(same, w.used);
    assert_eq!((state(&n), n.keys.calls().len()), (before.clone(), calls));
    // the folders are sorted and de-duplicated: the same folders in another order, with a repeat, are equal
    let rp = &w.repo;
    let two = n.t.workflow_use_save(&WorkflowUseSave { folders: vec![text(&rp.join("sub2")), text(&rp.join("sub")), text(&rp.join("sub2"))], ..as_req(&w.used) }, &n.desk).unwrap();
    assert_eq!((two.version, two.folders.len()), (2, 2));
    let calls2 = n.keys.calls().len();
    let again = n.t.workflow_use_save(&WorkflowUseSave { folders: vec![text(&rp.join("sub")), text(&rp.join("sub2"))], ..as_req(&two) }, &n.desk).unwrap();
    assert_eq!((again.version, n.keys.calls().len()), (2, calls2), "equal in another order: nothing written");
    // the version is compared before "equal": another version is refused, even with equal content
    assert_eq!(code(n.t.workflow_use_save(&WorkflowUseSave { version: 9, ..as_req(&two) }, &n.desk)), ErrorCode::Exists);
    // the second send of an applied change answers exists; a client cannot set the version
    assert_eq!(code(n.t.workflow_use_save(&WorkflowUseSave { folders: vec![text(rp)], ..as_req(&w.used) }, &n.desk)), ErrorCode::Exists);
    // the same create sent twice answers exists the second time
    let c = req(&w.dept.id, "wf-a", &[rp]);
    assert!(n.t.workflow_use_save(&c, &n.desk).is_ok());
    assert_eq!(code(n.t.workflow_use_save(&c, &n.desk)), ErrorCode::Exists);
    // each change raises the version by exactly one
    let third = n.t.workflow_use_save(&WorkflowUseSave { folders: vec![text(rp)], ..as_req(&two) }, &n.desk).unwrap();
    assert_eq!(third.version, 3);
}

// ============================ AC125: the list shows, and stores nothing ============================

#[test]
fn the_list_shows_a_gone_workflow_and_each_folders_repo_id_and_a_broken_or_over_cap_row_is_unreadable_deleted_and_rewritten() {
    let r = rig("a125");
    let w = world(&r);
    let first = uses(&r).remove(0);
    assert_eq!((first.workflow_gone, first.folders.len()), (false, 1));
    assert_eq!(first.folders[0].repo_id, repoid::repo_id(Path::new(&w.sub)), "the repo id is computed at the list");
    assert!(first.folders[0].repo_id.is_some());
    let wire = serde_json::to_value(&first).unwrap();
    assert!(wire.get("workflowGone").is_none(), "absent when the workflow exists");
    assert!(!dump(&r, "workflow_uses").contains(&first.folders[0].repo_id.clone().unwrap()), "no column holds a folder's repo id");
    // the workflow is deleted: the use is answered with it missing; its row, version and times are byte-equal
    let row = dump(&r, "workflow_uses");
    r.t.workflow_delete("wf-a").unwrap();
    assert_eq!(dump(&r, "workflow_uses"), row);
    let gone = uses(&r).remove(0);
    assert_eq!((gone.workflow_gone, gone.version, gone.created_at.clone(), gone.updated_at.clone()), (true, 1, first.created_at, first.updated_at));
    assert_eq!(serde_json::to_value(&gone).unwrap()["workflowGone"], true);
    // the department and the Đội are not looked at: delete them by SQL and the use is shown as it is stored
    {
        let c = r.t.store.conn_for_tests();
        c.execute("DELETE FROM teams", []).unwrap();
        c.execute("DELETE FROM departments", []).unwrap();
    }
    assert_eq!((uses(&r).len(), serde_json::to_value(&uses(&r)[0]).unwrap().get("departmentGone").is_none()), (1, true));
    // rows that do not read: a broken folder list, both kinds, neither, a repo use with a folder, an ikeTerm use with none
    for (i, (workflow, repo, folders, file)) in [("wf-x", "", "not json", ""), ("wf-x", &*hex32('a'), "[\"/a\"]", "f"), ("", "", "[]", ""), ("", &*hex32('b'), "[\"/a\"]", "f"), ("wf-y", "", "[]", "")].into_iter().enumerate() {
        sql_use(&r, &format!("wu-00000000000{i}"), &format!("dp-b{i}"), workflow, repo, folders, file);
    }
    let l = r.t.workflow_use_list(&r.desk).unwrap();
    assert_eq!(l.uses.len(), 1, "the other rows are answered as usual");
    assert_eq!(l.unreadable.iter().map(|u| (u.id.as_str(), u.version)).collect::<Vec<_>>(), (0..5).map(|i| (["wu-000000000000", "wu-000000000001", "wu-000000000002", "wu-000000000003", "wu-000000000004"][i], 1)).collect::<Vec<_>>());
    // a delete reads no JSON: it removes a broken row by its version
    r.t.workflow_use_delete(&del("wu-000000000000", 1), &r.desk).unwrap();
    // a change made with its version rewrites a broken one
    flow(&r, "wf-x");
    let _ = (agent(&r, "qa"), mk_dept(&r, "Back"));
    let dept = r.t.department_list(&r.desk).unwrap().departments.remove(0);
    let fixed = save(&r, &WorkflowUseSave { id: "wu-000000000001".into(), version: 1, ..req(&dept.id, "wf-x", &[&w.repo]) }).unwrap();
    assert_eq!((fixed.version, fixed.id.as_str()), (2, "wu-000000000001"));
    assert_eq!(r.t.workflow_use_list(&r.desk).unwrap().unreadable.len(), 3);
}

// ============================ AC126: delete ============================

#[test]
fn a_use_is_deleted_whatever_its_runs_and_links_and_a_second_or_stale_delete_writes_nothing() {
    let r = rig("a126");
    let w = world(&r);
    let run = go(&r, &args("wf-a", &w.sub, Some(&w.used.id))).unwrap();
    let going = r.t.wfrun_get(&run.id).unwrap();
    // a stale version is refused and writes nothing
    let before = state(&r);
    assert_eq!(code(r.t.workflow_use_delete(&del(&w.used.id, 7), &r.desk)), ErrorCode::Exists);
    assert_eq!(state(&r), before);
    // the delete is made at once, with a run going, the workflow gone and the Đội unlinked
    r.t.workflow_delete("wf-a").unwrap();
    r.t.workflow_use_delete(&del(&w.used.id, 1), &r.desk).unwrap();
    assert!(uses(&r).is_empty());
    assert_eq!(events(&r, "workflow_use.deleted").len(), 1);
    assert_eq!(r.t.store.audit_rows().unwrap().iter().filter(|x| x.kind == "workflow_use.deleted").count(), 1);
    assert_eq!(r.t.wfrun_get(&run.id).unwrap().workflow_use, going.workflow_use, "a run that is going is not touched");
    // a later save of that id with a version above 0 answers not found, and so does a second delete
    assert_eq!(code(save(&r, &WorkflowUseSave { id: w.used.id.clone(), version: 1, ..req(&w.dept.id, "wf-a", &[&w.repo]) })), ErrorCode::NotFound);
    let after = state(&r);
    assert_eq!(code(r.t.workflow_use_delete(&del(&w.used.id, 1), &r.desk)), ErrorCode::NotFound);
    assert_eq!(state(&r), after);
    ended(&r, &run.id);
}

// ============================ AC127: a use blocks the delete of its department and of its Đội ============================

#[test]
fn a_department_or_team_a_use_names_is_not_deleted_or_moved_and_v2_3_answers_otherwise_are_unchanged() {
    let r = rig("a127");
    let w = world(&r);
    let other = mk_dept(&r, "Ops");
    let (t, d) = (&w.team, &w.dept);
    let rows = |r: &Rig| (dump(r, "teams"), dump(r, "departments"));
    let records = rows(&r);
    let before = state(&r);
    // the Đội still names the department: V2-3's refusal comes first, with its own text
    let busy = r.t.department_delete(&del(&d.id, d.version), &r.desk).unwrap_err();
    assert_eq!(busy.code, ErrorCode::Exists);
    assert!(!busy.message.contains(&tr("còn cách dùng quy trình", "a use still names")), "the Đội guard answers first: {busy:?}");
    // the Đội is named by the use
    let named = r.t.team_delete(&del(&t.id, t.version), &r.desk).unwrap_err();
    assert_eq!(named.code, ErrorCode::Exists);
    assert!(named.message.contains(&tr("còn cách dùng quy trình", "a use still names")), "{named:?}");
    // a move to another department is refused, a save that changes nothing about the department passes
    let moved = r.t.team_save(&TeamSave { id: t.id.clone(), version: t.version, name: t.name.clone(), description: t.description.clone(), lead: t.lead.clone(), members: t.members.clone(), repos: t.repos.clone(), department: Some(other.id.clone()) }, &r.desk).unwrap_err();
    assert_eq!(moved.code, ErrorCode::Exists, "{moved:?}");
    assert_eq!((state(&r), rows(&r)), (before, records.clone()), "the refusals wrote nothing");
    let renamed = r.t.team_save(&TeamSave { id: t.id.clone(), version: t.version, name: "Core2".into(), description: t.description.clone(), lead: t.lead.clone(), members: t.members.clone(), repos: t.repos.clone(), department: t.department.clone() }, &r.desk).unwrap();
    assert_eq!(renamed.department, t.department);
    assert_eq!((rows(&r).0 != records.0, rows(&r).1), (true, records.1.clone()), "only the rename was written");
    // a department with a use and no Đội is blocked too
    let alone = mk_dept(&r, "Alone");
    flow(&r, "wf-b");
    let lone = save(&r, &req(&alone.id, "wf-b", &[&w.repo])).unwrap();
    let guarded = state(&r);
    let e = r.t.department_delete(&del(&alone.id, alone.version), &r.desk).unwrap_err();
    assert_eq!(e.code, ErrorCode::Exists);
    assert!(e.message.contains(&tr("còn cách dùng quy trình", "a use still names")), "{e:?}");
    assert_eq!(state(&r), guarded, "the refusal wrote nothing");
    // each passes once no use names it
    r.t.workflow_use_delete(&del(&lone.id, 1), &r.desk).unwrap();
    r.t.department_delete(&del(&alone.id, alone.version), &r.desk).unwrap();
    r.t.workflow_use_delete(&del(&w.used.id, 1), &r.desk).unwrap();
    let now = r.t.team_list(&r.desk).unwrap().teams.remove(0);
    r.t.team_delete(&del(&now.id, now.version), &r.desk).unwrap();
    r.t.department_delete(&del(&d.id, d.version), &r.desk).unwrap();
    // the refusal asks no key store (a restarted host counts it)
    let n = restarted(&r);
    let dd = mk_dept(&n, "Again");
    flow(&n, "wf-c");
    let u = save(&n, &req(&dd.id, "wf-c", &[&w.repo])).unwrap();
    let calls = n.keys.calls().len();
    assert_eq!(code(n.t.department_delete(&del(&dd.id, dd.version), &n.desk)), ErrorCode::Exists);
    assert_eq!(n.keys.calls().len(), calls);
    assert!(u.version == 1);
}

// ============================ AC128: a workflow is not guarded ============================

fn extension(id: &str, workflow: &str) -> Extension {
    Extension {
        id: id.into(),
        name: id.into(),
        version: "1".into(),
        description: String::new(),
        source: "test".into(),
        permissions: ExtPermissions { level: "low".into(), commands: vec![], network: vec![], env: vec![], actions: vec![] },
        workflows: vec![workflow.into()],
        roles: vec![],
        mcp: vec![],
        on: vec![],
        panels: vec![],
        installed_at: "t".into(),
    }
}

#[test]
fn a_used_workflow_is_deleted_or_dropped_by_an_extension_as_before_and_the_use_then_answers_not_found() {
    let r = rig("a128");
    let w = world(&r);
    flow(&r, "wf-free");
    // a workflow no use names: the answers to compare with
    r.t.workflow_delete("wf-free").unwrap();
    assert_eq!(code(r.t.workflow_delete("wf-free")), ErrorCode::NotFound);
    // the used one goes the same way
    let run_args = args("wf-a", &w.sub, Some(&w.used.id));
    r.t.workflow_delete("wf-a").unwrap();
    assert_eq!(code(r.t.workflow_delete("wf-a")), ErrorCode::NotFound);
    let listed = uses(&r).remove(0);
    assert!(listed.workflow_gone);
    let before = made(&r);
    assert_eq!(code(go(&r, &run_args)), ErrorCode::NotFound, "a start from it is not found");
    assert_eq!(made(&r), before, "no Task and no run");
    // an extension that holds a used workflow is removed as one that holds a free one
    for (id, wf) in [("ext-free", "wf-e1"), ("ext-used", "wf-e2")] {
        let flow_of = |wid: &str| Workflow { id: wid.into(), name: format!("Flow {wid}"), description: String::new(), stages: vec![], builtin: None };
        r.t.store.ext_apply(id, Some((&extension(id, wf), None)), &[], &[], &[], &[flow_of(wf)]).unwrap();
    }
    save(&r, &req(&w.dept.id, "wf-e2", &[&w.repo])).unwrap();
    assert!(r.t.extension_remove("ext-free").is_ok());
    assert!(r.t.extension_remove("ext-used").is_ok(), "a workflow a use names is not guarded");
    assert_eq!(code(r.t.extension_remove("ext-used")), ErrorCode::NotFound);
    assert!(uses(&r).iter().any(|u| u.workflow.as_deref() == Some("wf-e2") && u.workflow_gone));
    // an update of an extension that drops a used workflow: it goes through, and the use then reads as gone
    let flow_of = |wid: &str| Workflow { id: wid.into(), name: format!("Flow {wid}"), description: String::new(), stages: vec![], builtin: None };
    r.t.store.ext_apply("ext-up", Some((&extension("ext-up", "wf-u1"), None)), &[], &[], &[], &[flow_of("wf-u1")]).unwrap();
    let held = save(&r, &req(&w.dept.id, "wf-u1", &[&w.repo])).unwrap();
    assert!(!uses(&r).iter().find(|u| u.id == held.id).unwrap().workflow_gone);
    r.t.store.ext_apply("ext-up", Some((&extension("ext-up", "wf-u2"), None)), &["wf-u1".to_string()], &[], &[], &[flow_of("wf-u2")]).unwrap();
    assert!(uses(&r).iter().find(|u| u.id == held.id).unwrap().workflow_gone, "the update dropped the used workflow");
    assert_eq!(code(go(&r, &args("wf-u1", &w.sub, Some(&held.id)))), ErrorCode::NotFound);
}

// ============================ AC129: the contract ============================

#[test]
fn use_writes_change_nothing_outside_their_table_the_audit_and_the_log() {
    let r = rig("a129");
    let w = world(&r);
    // a column rule (approved) and a monitor rule exist before: what the writes leave equal is something, and nothing is voided
    let RuleSaved::Saved(rule) = r.t.store.column_rule_save(None, &text(&w.repo), "doing", "{}", 50).unwrap() else { panic!("the rule was not saved") };
    r.t.store.column_rule_approve(&rule.id, "hash", "content", "fp", &Signer::test()).unwrap().unwrap();
    let monitor = HostMonitor {
        name: "Feed".into(),
        repo: text(&w.repo),
        every_sec: 60,
        kind: "custom".into(),
        tool: "shell".into(),
        requests: vec![MonitorRequest { argv: vec!["x".into()], ..Default::default() }],
        workflow: "wf-a".into(),
        prompt: "p".into(),
        rule: Some(MonitorRule { per_hour: 2, ..Default::default() }),
        ..Default::default()
    };
    r.t.monitor_save(&monitor, CLIENT_DESKTOP).unwrap();
    let t_before = uses(&r);
    assert!(count(&r, "column_rules") == 1 && count(&r, "host_monitors") == 1, "the rules exist");
    let (tables_before, defs) = (outside(&r), r.t.agent_def_list(&r.desk).unwrap());
    let ev_before = r.log.tail(0, 5000).len();
    let second = save(&r, &req(&w.dept.id, "wf-a", &[&w.repo])).unwrap();
    let changed = save(&r, &WorkflowUseSave { folders: vec![text(&w.repo.join("sub2"))], ..as_req(&second) }).unwrap();
    r.t.workflow_use_delete(&del(&changed.id, changed.version), &r.desk).unwrap();
    save(&r, &repo_req(&w.dept.id, &hex32('d'), "f")).unwrap();
    assert_eq!(outside(&r), tables_before, "every other table is byte-equal, the rules among them");
    assert_eq!(r.t.agent_def_list(&r.desk).unwrap(), defs, "versions, states and limits");
    let new: Vec<String> = r.log.tail(0, 5000).into_iter().skip(ev_before).map(|e| e["type"].as_str().unwrap_or("").to_string()).collect();
    assert!(!new.iter().any(|k| ["agent_def.", "team.", "department.", "rule."].iter().any(|p| k.starts_with(p))), "{new:?}");
    assert_eq!(new.iter().filter(|k| k.starts_with("workflow_use.")).count(), 4, "{new:?}");
    assert_eq!(uses(&r)[0], t_before[0], "the first use is as it was");
}

// ============================ AC130: a start from a use records it ============================

#[test]
fn a_start_from_a_use_keeps_the_use_department_and_team_on_the_run_and_the_task_works_in_the_canonical_cwd() {
    let r = rig("a130");
    let w = world(&r);
    // a `cwd` in another spelling of a folder inside the use: a `.` component
    let typed = format!("{}{}{}", w.sub, std::path::MAIN_SEPARATOR, ".");
    let a = WfRunStart { grant: grant_dirs(&[&format!("{}{}.", w.sub, std::path::MAIN_SEPARATOR)]), ..args("wf-a", &typed, Some(&w.used.id)) };
    let run = go(&r, &a).unwrap();
    let ids = (run.workflow_use.clone(), run.department.clone(), run.team.clone());
    assert_eq!(ids, (Some(w.used.id.clone()), Some(w.dept.id.clone()), Some(w.team.id.clone())));
    let (get, list) = (r.t.wfrun_get(&run.id).unwrap(), r.t.wfrun_list(&WfRunList::default()).unwrap());
    assert_eq!((get.workflow_use, get.department, get.team), ids.clone());
    assert_eq!(list.iter().find(|x| x.id == run.id).map(|x| (x.workflow_use.clone(), x.department.clone(), x.team.clone())), Some(ids));
    let row: (String, String, Option<String>) = r.t.store.conn_for_tests().query_row("SELECT use_id, department_id, team_id FROM wf_runs WHERE id = ?1", [&run.id], |x| Ok((x.get(0)?, x.get(1)?, x.get(2)?))).unwrap();
    assert_eq!(row, (w.used.id.clone(), w.dept.id.clone(), Some(w.team.id.clone())));
    let task = r.t.task(&run.task_id).unwrap();
    assert_eq!(task.cwd, w.sub, "the Task works in the canonical spelling");
    assert_eq!(task.grant.as_ref().map(|g| g.dirs.clone()), Some(vec![w.sub.clone()]), "and its Grant holds the canonical dirs");
    // a use with no Đội leaves the team column NULL
    let none = save(&r, &req(&w.dept.id, "wf-a", &[&w.repo])).unwrap();
    let run2 = go(&r, &args("wf-a", &w.root, Some(&none.id))).unwrap();
    assert_eq!((run2.workflow_use.clone(), run2.team.clone()), (Some(none.id.clone()), None));
    assert!(serde_json::to_value(&run2).unwrap().get("team").is_none());
    ended(&r, &run.id);
    ended(&r, &run2.id);
}

// ============================ AC131: a start with no use is as before ============================

#[test]
fn a_start_with_no_use_leaves_the_three_columns_null() {
    let r = rig("a131");
    let w = world(&r);
    let run = r.t.wfrun_start(&args("wf-a", &w.root, None), "desktop").unwrap();
    let row: (Option<String>, Option<String>, Option<String>) = r.t.store.conn_for_tests().query_row("SELECT use_id, department_id, team_id FROM wf_runs WHERE id = ?1", [&run.id], |x| Ok((x.get(0)?, x.get(1)?, x.get(2)?))).unwrap();
    assert_eq!(row, (None, None, None));
    for v in [serde_json::to_value(&run).unwrap(), serde_json::to_value(r.t.wfrun_get(&run.id).unwrap()).unwrap(), serde_json::to_value(&r.t.wfrun_list(&WfRunList::default()).unwrap()[0]).unwrap()] {
        assert!(["workflowUse", "department", "team"].iter().all(|k| v.get(k).is_none()), "{v}");
    }
    ended(&r, &run.id);
}

// ============================ AC132: refusals come first and write nothing ============================

#[test]
fn every_refusal_of_a_use_start_comes_first_and_leaves_no_task_run_row_or_event() {
    let r = rig("a132");
    let w = world(&r);
    flow(&r, "wf-b");
    let repo_use = save(&r, &repo_req(&w.dept.id, &hex32('e'), "ship.json")).unwrap();
    // rows no command can make
    let moved = r.d.join("moved-away");
    let gone_dir = repo(&r, "gone-repo");
    let gone_use = save(&r, &req(&w.dept.id, "wf-b", &[&gone_dir])).unwrap();
    std::fs::rename(&gone_dir, &moved).unwrap();
    sql_use(&r, "wu-00000000aaaa", "dp-x", "wf-a", "", "not json", "");
    sql_use(&r, "wu-00000000bbbb", "dp-y", "wf-a", "", &serde_json::to_string(&vec![w.sub.as_str(); 5]).unwrap(), "");
    flow(&r, "wf-del");
    let dead = save(&r, &req(&w.dept.id, "wf-del", &[&w.repo])).unwrap();
    r.t.workflow_delete("wf-del").unwrap();
    let rel = if cfg!(windows) { "rel\\x" } else { "rel/x" };
    let dotdot = format!("{}{}..{}sub", w.sub, std::path::MAIN_SEPARATOR, std::path::MAIN_SEPARATOR);
    let sub = w.sub.as_str();
    // (label, the start, the code it is refused with)
    let cases: Vec<(&str, WfRunStart, ErrorCode)> = vec![
        ("an id that names no use", args("wf-a", sub, Some("wu-0123456789ab")), ErrorCode::NotFound),
        ("an id that is not the shape of one", args("wf-a", sub, Some("wu-NOT-A-USE")), ErrorCode::NotFound),
        ("an empty id", args("wf-a", sub, Some("")), ErrorCode::NotFound),
        ("a repo use", args("wf-a", sub, Some(&repo_use.id)), ErrorCode::Forbidden),
        ("a workflow that is not the use's", args("wf-b", sub, Some(&w.used.id)), ErrorCode::Forbidden),
        ("a workflow that no longer exists", args("wf-del", &w.root, Some(&dead.id)), ErrorCode::NotFound),
        ("a cwd outside every folder (the root)", args("wf-a", &w.root, Some(&w.used.id)), ErrorCode::Forbidden),
        ("a cwd outside every folder (a sibling)", args("wf-a", &w.sub2, Some(&w.used.id)), ErrorCode::Forbidden),
        ("a cwd that is not absolute", args("wf-a", rel, Some(&w.used.id)), ErrorCode::Forbidden),
        ("a cwd with ..", args("wf-a", &dotdot, Some(&w.used.id)), ErrorCode::Forbidden),
        ("a grant dir outside every folder", WfRunStart { grant: grant_dirs(&[&w.sub2]), ..args("wf-a", sub, Some(&w.used.id)) }, ErrorCode::Forbidden),
        ("a use whose folder is missing now", args("wf-b", &text(&moved), Some(&gone_use.id)), ErrorCode::Forbidden),
        ("a row that does not parse", args("wf-a", sub, Some("wu-00000000aaaa")), ErrorCode::Forbidden),
        ("a row over a cap", args("wf-a", sub, Some("wu-00000000bbbb")), ErrorCode::Forbidden),
    ];
    let n = restarted(&r);
    let (before, calls) = (made(&n), n.keys.calls().len());
    for (label, a, want) in &cases {
        let e = go(&n, a).unwrap_err();
        assert_eq!(e.code, *want, "{label}: {e:?}");
        assert_eq!(made(&n), before, "{label} made something");
        assert_eq!(n.keys.calls().len(), calls, "{label} asked the key store");
    }
    // the same start with a good request passes, and then it asks the key store
    let run = go(&n, &args("wf-a", sub, Some(&w.used.id))).unwrap();
    assert!(n.keys.calls().len() > calls);
    ended(&n, &run.id);
}

// ============================ AC133: the Grant is narrowed too ============================

#[test]
fn a_use_start_whose_grant_dirs_leave_the_use_folders_is_refused_and_makes_nothing() {
    let r = rig("a133");
    let w = world(&r);
    let before = made(&r);
    // outside: refused, nothing made
    let e = go(&r, &WfRunStart { grant: grant_dirs(&[&w.sub, &w.sub2]), ..args("wf-a", &w.sub, Some(&w.used.id)) }).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden, "{e:?}");
    assert_eq!(made(&r), before);
    // a folder that is outside and does not exist is outside too
    let e = go(&r, &WfRunStart { grant: grant_dirs(&[&text(&w.repo.join("sub").join("nope").join("..").join("..").join("sub2"))]), ..args("wf-a", &w.sub, Some(&w.used.id)) }).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden, "{e:?}");
    // inside: passes, and the Task's Grant holds the canonical dirs
    let inside = text(&w.repo.join("sub").join("x"));
    let run = go(&r, &WfRunStart { grant: grant_dirs(&[&inside]), ..args("wf-a", &w.sub, Some(&w.used.id)) }).unwrap();
    assert_eq!(r.t.task(&run.task_id).unwrap().grant.unwrap().dirs, vec![canon(&w.repo.join("sub").join("x"))]);
    ended(&r, &run.id);
    // a start with no use and the same Grant is unchanged
    let free = r.t.wfrun_start(&WfRunStart { grant: grant_dirs(&[&w.sub, &w.sub2]), ..args("wf-a", &w.sub, None) }, "desktop").unwrap();
    ended(&r, &free.id);
    // a cwd of the subfolder's own subfolder passes; the repo root and the sibling are refused
    let run = go(&r, &args("wf-a", &canon(&w.repo.join("sub").join("x")), Some(&w.used.id))).unwrap();
    ended(&r, &run.id);
    assert_eq!(code(go(&r, &args("wf-a", &w.root, Some(&w.used.id)))), ErrorCode::Forbidden);
    assert_eq!(code(go(&r, &args("wf-a", &w.sub2, Some(&w.used.id)))), ErrorCode::Forbidden);
}

// ============================ AC134: a use changes no other refusal and no other setting ============================

/// A text with the ids of the host's own records (`tk-` and 12 hex) taken out, so two starts' refusals compare.
fn masked(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(i) = rest.find("tk-") {
        out.push_str(&rest[..i]);
        let tail = &rest[i + 3..];
        let n = tail.bytes().take_while(|b| b.is_ascii_hexdigit()).count();
        out.push_str("tk-?");
        rest = &tail[n..];
    }
    out.push_str(rest);
    out
}

#[test]
fn a_use_start_meets_every_refusal_of_a_start_without_one_and_composes_the_same_request() {
    // each cause makes a start refused; the start with the use must be refused with the same code and text as the one without
    type Arrange = fn(&Rig, &mut WfRunStart) -> Option<Rig>;
    let causes: Vec<(&str, Arrange)> = vec![
        ("an audit key that cannot be used", |r, _| {
            let n = restarted(r);
            n.keys.answer(KeyMode::Locked);
            Some(n)
        }),
        ("a Role that is paused", |r, _| {
            let v = r.t.agent_def_list(&r.desk).unwrap().agents.into_iter().find(|a| a.role == "dev").unwrap().version;
            r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: v, to: AgentState::Paused }, &r.desk).unwrap();
            None
        }),
        ("a Role that is terminated", |r, _| {
            let v = r.t.agent_def_list(&r.desk).unwrap().agents.into_iter().find(|a| a.role == "dev").unwrap().version;
            r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: v, to: AgentState::Terminated }, &r.desk).unwrap();
            None
        }),
        ("a request above a definition's ceiling", |r, a| {
            a.limits = Some(LimitsArg { max_seconds: Some(99_999), ..Default::default() });
            let _ = r;
            None
        }),
        ("a request above the Grant", |_, a| {
            a.grant = Some(Grant { model: Some("haiku".into()), ..Default::default() });
            a.model = Some("opus".into());
            None
        }),
        ("a runtime the host lacks", |_, a| {
            a.runtime = Some("no-such-runtime".into());
            None
        }),
    ];
    for (n, (label, arrange)) in causes.into_iter().enumerate() {
        let r = rig(&format!("a134-{n}"));
        let w = world(&r);
        let mut plain = args("wf-a", &w.sub, None);
        let host = arrange(&r, &mut plain);
        let host = host.as_ref().unwrap_or(&r);
        let with = WfRunStart { workflow_use: Some(w.used.id.clone()), ..plain.clone() };
        let (a, b) = (host.t.wfrun_start(&plain, "desktop"), go(host, &with));
        let (a, b) = (a.err().unwrap_or_else(|| panic!("{label}: the start with no use was not refused")), b.err().unwrap_or_else(|| panic!("{label}: the start with the use was not refused")));
        assert_eq!((a.code, masked(&a.message)), (b.code, masked(&b.message)), "{label}");
    }
    // the kill switch does not refuse a start by hand, with a use or without: the two meet the same answer
    {
        let r = rig("a134-stop");
        let w = world(&r);
        r.t.automatic_stop_and_wait(&Stopper::Desktop).unwrap();
        let (a, b) = (r.t.wfrun_start(&args("wf-a", &w.sub, None), "desktop"), go(&r, &args("wf-a", &w.sub, Some(&w.used.id))));
        assert_eq!((a.is_ok(), b.is_ok()), (true, true));
        for run in [a.unwrap().id, b.unwrap().id] {
            ended(&r, &run);
        }
    }
    // a host that cannot fence a run does not refuse a start by hand either, with a use or without: the two meet the same answer
    {
        let r = rig("a134-unfenced");
        let w = world(&r);
        crate::host::runtime::claude::sandbox::set(&r.d, &SandboxSet { off: true, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None }).unwrap();
        let (a, b) = (r.t.wfrun_start(&args("wf-a", &w.sub, None), "desktop"), go(&r, &args("wf-a", &w.sub, Some(&w.used.id))));
        assert_eq!((a.is_ok(), b.is_ok()), (true, true), "{:?} {:?}", a.as_ref().err(), b.as_ref().err());
        for run in [a.unwrap().id, b.unwrap().id] {
            ended(&r, &run);
        }
    }
    // a start that passes composes the same: the same settings, snapshot, and Task but for the ids
    let r = rig("a134-ok");
    let w = world(&r);
    let grant = grant_dirs(&[&w.sub]);
    let plain = WfRunStart { grant: grant.clone(), model: Some("haiku".into()), ..args("wf-a", &w.sub, None) };
    let (x, y) = (r.t.wfrun_start(&plain, "desktop").unwrap(), go(&r, &WfRunStart { workflow_use: Some(w.used.id.clone()), ..plain }).unwrap());
    assert_eq!(x.settings, y.settings);
    let snap = |id: &str| -> String { r.t.store.conn_for_tests().query_row("SELECT snapshot FROM wf_runs WHERE id = ?1", [id], |q| q.get(0)).unwrap() };
    assert_eq!(snap(&x.id), snap(&y.id));
    let (tx, ty) = (r.t.task(&x.task_id).unwrap(), r.t.task(&y.task_id).unwrap());
    assert_eq!((tx.grant, tx.cwd, tx.prompt, tx.title), (ty.grant, ty.cwd, ty.prompt, ty.title));
    // the folder of the use is in no Grant: the Grant holds only what the request gave
    let bare = go(&r, &args("wf-a", &w.sub, Some(&w.used.id))).unwrap();
    assert!(r.t.task(&bare.task_id).unwrap().grant.is_none());
    for run in [x.id, y.id, bare.id] {
        ended(&r, &run);
    }
}

// ============================ AC135: the race ============================

#[test]
fn a_use_deleted_or_changed_after_the_check_cancels_the_root_and_leaves_no_run() {
    for change in ["delete", "folders", "nothing"] {
        let r = rig(&format!("a135-{change}"));
        let w = world(&r);
        let before = count(&r, "wf_runs");
        let (t, desk, u, sub2) = (r.t.clone(), ItemDecider::raw("desktop", r.desk.id()), w.used.clone(), text(&w.repo.join("sub2")));
        *r.t.column_rules.after_root.lock().unwrap() = Some(Box::new(move || match change {
            "delete" => t.workflow_use_delete(&RecordDelete { id: u.id.clone(), version: u.version }, &desk).unwrap(),
            "folders" => {
                t.workflow_use_save(&WorkflowUseSave { folders: vec![sub2], ..as_req(&u) }, &desk).unwrap();
            }
            _ => {}
        }));
        let res = go(&r, &args("wf-a", &w.sub, Some(&w.used.id)));
        if change == "nothing" {
            let run = res.unwrap();
            ended(&r, &run.id);
            continue;
        }
        let e = res.unwrap_err();
        assert_eq!(e.code, ErrorCode::Exists, "{change}: {e:?}");
        assert_eq!(count(&r, "wf_runs"), before, "{change}: no run exists");
        // the Task made for it is cancelled
        waiting("the root Task to be cancelled", || {
            let all = r.t.list(&TaskList::default()).unwrap();
            !all.is_empty() && all.iter().all(|t| t.desired == TaskDesired::Cancelled)
        });
    }
}

// ============================ AC136: a use with a Việc, and a resume ============================

#[test]
fn a_start_with_a_use_and_a_viec_links_as_v1_5_and_a_refused_use_leaves_the_viec_unlinked_and_a_resume_keeps_the_ids() {
    let r = rig("a136");
    let w = world(&r);
    let item = r
        .t
        .item_create(&ItemCreate { title: "Ship it".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: Some(ItemStatus::Todo), parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: Some(w.root.clone()), assignee_target: None }, &r.desk)
        .map(|i| i.id)
        .unwrap_or_else(|e| panic!("{e:?}"));
    // a refused use leaves the Việc unlinked
    let bad = WfRunStart { item: Some(item.clone()), ..args("wf-a", &w.sub2, Some(&w.used.id)) };
    assert_eq!(code(go(&r, &bad)), ErrorCode::Forbidden);
    assert_eq!(count(&r, "wf_runs"), 0);
    assert_eq!(r.t.item_get(&item, &r.desk).unwrap().status, ItemStatus::Todo, "the Việc is as it was");
    assert_eq!(count(&r, "tasks"), 0);
    // a start that names both is made as V1-5 makes it, and records the three ids
    let run = go(&r, &WfRunStart { item: Some(item.clone()), ..args("wf-a", &w.sub, Some(&w.used.id)) }).unwrap();
    assert_eq!(r.t.store.item_of_task(&run.task_id).unwrap(), Some(item));
    assert_eq!((run.workflow_use.clone(), run.department.clone(), run.team.clone()), (Some(w.used.id.clone()), Some(w.dept.id.clone()), Some(w.team.id.clone())));
    // a resume keeps the same three ids
    ended(&r, &run.id);
    let mut back = None;
    waiting("the stopped step to settle", || match r.t.wfrun_resume(&run.id, "desktop") {
        Ok(b) => {
            back = Some(b);
            true
        }
        Err(e) if e.message.contains("still stopping") => false,
        Err(e) => panic!("{e:?}"),
    });
    let back = back.unwrap();
    assert_eq!((back.id.clone(), back.workflow_use, back.department, back.team), (run.id.clone(), Some(w.used.id.clone()), Some(w.dept.id.clone()), Some(w.team.id.clone())));
    ended(&r, &run.id);
}

// ============================ AC137: the ids stay ============================

#[test]
fn the_ids_stay_on_a_run_after_the_use_team_and_department_are_gone() {
    let r = rig("a137");
    let w = world(&r);
    let run = go(&r, &args("wf-a", &w.sub, Some(&w.used.id))).unwrap();
    ended(&r, &run.id);
    // the three columns only: a trace write of the run that ended may still land, and it is not what this test is about
    let row = || r.t.store.conn_for_tests().query_row("SELECT use_id, department_id, team_id FROM wf_runs WHERE id = ?1", [&run.id], |x| Ok((x.get::<_, Option<String>>(0)?, x.get::<_, Option<String>>(1)?, x.get::<_, Option<String>>(2)?))).unwrap();
    let (before, ids) = (row(), (run.workflow_use.clone(), run.department.clone(), run.team.clone()));
    r.t.workflow_use_delete(&del(&w.used.id, 1), &r.desk).unwrap();
    {
        let c = r.t.store.conn_for_tests();
        c.execute("DELETE FROM teams", []).unwrap();
        c.execute("DELETE FROM departments", []).unwrap();
    }
    let now = r.t.wfrun_get(&run.id).unwrap();
    assert_eq!((now.workflow_use, now.department, now.team), ids);
    assert_eq!(row(), before, "the three columns of a run that ended are as they were");
}

// ============================ AC138, AC140: who decides ============================

/// Every `by` that is not the proven Desktop, as the closed sets of V0-4 list them, plus the spellings that are close to `desktop`.
const NOT_DESKTOP: [&str; 24] = [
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
    "dev",
    "agent:dev",
    "lead:dev",
    "agent:qa",
    "column-rule:r-1",
];

fn deciders(r: &Rig) -> Vec<ItemDecider> {
    let mut all: Vec<ItemDecider> = NOT_DESKTOP.iter().map(|b| ItemDecider::raw(b, r.desk.id())).collect();
    all.push(ItemDecider::raw("desktop", "dev"));
    all.push(ItemDecider::raw("desktop", ""));
    // a key that waits for the owner's word, and one that was accepted and then removed
    let k = crate::host_proto::proof::DesktopKey::ensure(&r.d, "waiting").unwrap();
    let p = DesktopProve { public_key: k.public(), signature: k.sign("n"), label: "w".into() };
    assert_eq!(crate::host::desktops::prove(&r.d, "n", &p), Ok(false));
    all.push(ItemDecider::from_proven_key(&k.public()));
    let k = crate::host_proto::proof::DesktopKey::ensure(&r.d, "gone").unwrap();
    let p = DesktopProve { public_key: k.public(), signature: k.sign("n"), label: "g".into() };
    assert_eq!(crate::host::desktops::prove(&r.d, "n", &p), Ok(false));
    crate::host::desktops::accept(&r.d, &k.public()).unwrap();
    let removed = ItemDecider::from_proven_key(&k.public());
    crate::host::desktops::remove(&r.d, &k.public()).unwrap();
    all.push(removed);
    all
}

#[test]
fn a_repo_use_is_refused_from_every_decider_and_makes_nothing() {
    let r = rig("a138");
    let w = world(&r);
    let repo_use = save(&r, &repo_req(&w.dept.id, &hex32('e'), "ship.json")).unwrap();
    let a = args("wf-a", &w.sub, Some(&repo_use.id));
    let before = made(&r);
    for by in deciders(&r) {
        assert_eq!(code(r.t.wfrun_start_item(&a, &by)), ErrorCode::Forbidden, "{} / {}", by.by(), by.id());
    }
    // the proven Desktop is refused with the repo text and no Task
    let e = go(&r, &a).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    assert!(e.message.contains(&tr("chỉ là nhãn", "is a label")), "{e:?}");
    // the starts that no Desktop key leads to
    for by in ["rule:r-1", "extension:ext-1", "discord", "monitor:m-1", "desktop"] {
        assert_eq!(code(r.t.wfrun_start_by(&a, &Decider::by(by)).map_err(ErrorBody::from)), ErrorCode::Forbidden, "{by}");
    }
    assert_eq!(code(r.t.wfrun_start(&a, "desktop")), ErrorCode::Forbidden);
    assert_eq!(made(&r), before);
}

#[test]
fn only_the_proven_desktop_saves_lists_deletes_or_starts_from_a_use() {
    let r = rig("a140");
    let w = world(&r);
    let before = (state(&r), made(&r));
    for by in deciders(&r) {
        let who = format!("{} / {}", by.by(), by.id());
        let all: Vec<(&str, Result<(), ErrorBody>)> = vec![
            ("workflow_use.list", r.t.workflow_use_list(&by).map(|_| ())),
            ("workflow_use.save", r.t.workflow_use_save(&req(&w.dept.id, "wf-a", &[&w.repo]), &by).map(|_| ())),
            ("workflow_use.save a change", r.t.workflow_use_save(&WorkflowUseSave { folders: vec![text(&w.repo)], ..as_req(&w.used) }, &by).map(|_| ())),
            ("workflow_use.delete", r.t.workflow_use_delete(&del(&w.used.id, 1), &by)),
            ("wfrun.start naming a use", r.t.wfrun_start_item(&args("wf-a", &w.sub, Some(&w.used.id)), &by).map(|_| ())),
        ];
        for (name, got) in all {
            assert_eq!(got.unwrap_err().code, ErrorCode::Forbidden, "{name} by {who}");
        }
    }
    // the host's own callers meet the one refusal in the start
    let a = args("wf-a", &w.sub, Some(&w.used.id));
    for by in ["rule:r-1", "extension:ext-1", "discord", "monitor:m-1", "phone:Pixel 7", "plan:p-1", "reconcile", "engine", "desktop"] {
        let e = r.t.wfrun_start_by(&a, &Decider::by(by)).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "{by}: {:?}", e.body);
    }
    assert_eq!(code(r.t.wfrun_start(&a, "desktop")), ErrorCode::Forbidden);
    assert_eq!((state(&r), made(&r)), before, "nothing was written");
    // the API approve of a run that carries a use is refused before the request is read, with the Forbidden of the use text
    let e = r.t.api_request_approve(&ApiRequestApprove { id: "no-such-request".into(), run: Some(a.clone()) }, "desktop").unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden, "{e:?}");
    assert!(e.message.contains(&tr("cách dùng quy trình", "from a use")), "{e:?}");
    // the Việc's guard there is unchanged
    let e = r.t.api_request_approve(&ApiRequestApprove { id: "no-such-request".into(), run: Some(WfRunStart { item: Some("it-1".into()), ..args("wf-a", &w.sub, None) }) }, "desktop").unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs);
    // the proven Desktop passes all four
    assert!(r.t.workflow_use_list(&r.desk).is_ok());
    let run = go(&r, &a).unwrap();
    ended(&r, &run.id);
}

// ============================ AC142: events ============================

#[test]
fn each_use_change_writes_one_event_of_ids_only_and_a_change_with_key_b_holds_b() {
    let r = rig("a142");
    let w = world(&r);
    let me = r.desk.id().to_string();
    let data = |k: &str| -> Vec<Value> { events(&r, k).iter().map(|e| e["data"].clone()).collect() };
    assert_eq!(data("workflow_use.saved"), [json!({ "use": w.used.id, "version": 1, "department": w.dept.id, "decider": me })]);
    // a save that writes nothing and a refused request write none
    let n = events_of_family(&r);
    save(&r, &as_req(&w.used)).unwrap();
    let _ = save(&r, &WorkflowUseSave { folders: vec![], ..as_req(&w.used) });
    let _ = save(&r, &WorkflowUseSave { version: 9, ..as_req(&w.used) });
    assert_eq!(events_of_family(&r), n);
    let b = second_desktop(&r);
    let changed = r.t.workflow_use_save(&WorkflowUseSave { folders: vec![text(&w.repo)], ..as_req(&w.used) }, &b).unwrap();
    assert_eq!(data("workflow_use.saved")[1], json!({ "use": w.used.id, "version": 2, "department": w.dept.id, "decider": b.id() }));
    r.t.workflow_use_delete(&del(&changed.id, changed.version), &b).unwrap();
    assert_eq!(data("workflow_use.deleted"), [json!({ "use": w.used.id, "version": 2, "department": w.dept.id, "decider": b.id() })]);
    let rows = r.t.store.audit_rows().unwrap();
    assert!(rows.iter().filter(|x| x.kind.starts_with("workflow_use.")).skip(1).all(|x| x.decider_id.as_deref() == Some(b.id())));
}

// ============================ AC143: audit ============================

#[test]
fn each_use_write_has_its_audit_row_in_its_transaction_and_an_unusable_key_still_writes_unchained() {
    let r = rig("a143");
    let w = world(&r);
    let rows = |r: &Rig| -> Vec<crate::host::audit::Row> { r.t.store.audit_rows().unwrap().into_iter().filter(|x| x.kind.starts_with("workflow_use.")).collect() };
    let u2 = save(&r, &WorkflowUseSave { folders: vec![text(&w.repo)], ..as_req(&w.used) }).unwrap();
    r.t.workflow_use_delete(&del(&u2.id, u2.version), &r.desk).unwrap();
    let got = rows(&r);
    let shape = |x: &crate::host::audit::Row| (x.kind.clone(), x.actor.clone(), x.decider_id.clone().unwrap_or_default(), x.target_kind.clone(), x.target_id.clone(), x.rev_before, x.rev_after, x.outcome.as_ref().map(|h| h.len()), x.keyed);
    let me = r.desk.id().to_string();
    assert_eq!(
        got.iter().map(shape).collect::<Vec<_>>(),
        [
            ("workflow_use.saved".to_string(), "desktop".to_string(), me.clone(), "workflow_use".to_string(), w.used.id.clone(), None, Some(1), Some(64), true),
            ("workflow_use.saved".into(), "desktop".into(), me.clone(), "workflow_use".into(), w.used.id.clone(), Some(1), Some(2), Some(64), true),
            ("workflow_use.deleted".into(), "desktop".into(), me.clone(), "workflow_use".into(), w.used.id.clone(), Some(2), None, Some(64), true),
        ]
    );
    assert_ne!(got[0].outcome, got[1].outcome, "the hash follows the content");
    // the hash is of the id, the version, the kind, the workflow, the department and the Đội: a folder change that keeps the version would not move it; no folder is in the table
    let audit = dump(&r, "audit_log");
    for f in [&w.sub, &w.root] {
        assert!(!audit.contains(f.as_str()), "no folder text in the audit table: {f}");
    }
    assert_eq!(r.t.audit_verify("desktop").unwrap().status, crate::host_proto::audit::AuditStatus::Ok);
    // the audit row fails: the use does not change, for a create, a change and a delete
    let u3 = save(&r, &req(&w.dept.id, "wf-a", &[&w.repo])).unwrap();
    let (table, n) = (dump(&r, "workflow_uses"), rows(&r).len());
    r.t.store.fail_audit_for_tests(true);
    assert!(save(&r, &repo_req(&w.dept.id, &hex32('a'), "f")).is_err());
    assert!(save(&r, &WorkflowUseSave { folders: vec![text(&w.repo.join("sub2"))], ..as_req(&u3) }).is_err());
    assert!(r.t.workflow_use_delete(&del(&u3.id, u3.version), &r.desk).is_err());
    r.t.store.fail_audit_for_tests(false);
    assert_eq!((dump(&r, "workflow_uses"), rows(&r).len()), (table, n));
    // an unusable key: every change succeeds and its row is unchained
    let locked = restarted(&r);
    locked.keys.answer(KeyMode::Locked);
    let first = rows(&locked).len();
    let u4 = save(&locked, &repo_req(&w.dept.id, &hex32('b'), "g")).unwrap();
    locked.t.workflow_use_delete(&del(&u4.id, 1), &locked.desk).unwrap();
    let after = rows(&locked);
    assert_eq!(after.len(), first + 2);
    assert!(after[first..].iter().all(|x| !x.keyed), "unchained rows");
    // a host with no key store writes unchained rows too
    let m = rig("a143-none");
    m.t.audit_source_for_tests(KeySource::NoStore);
    let w2 = world(&m);
    let none = rows(&m);
    assert_eq!((none.len(), none.iter().all(|x| x.key_id.as_deref() == Some("none"))), (1, true));
    assert!(!w2.used.id.is_empty());
}

// ============================ review follow-ups ============================

#[test]
fn every_refusal_by_shape_has_a_text_that_names_the_field_and_never_a_value() {
    let r = rig("texts");
    let w = world(&r);
    let long = "Z".repeat(65);
    for q in [
        WorkflowUseSave { department: long.clone(), ..req(&w.dept.id, "wf-a", &[&w.repo]) },
        repo_req(&w.dept.id, &long, "f"),
        repo_req(&w.dept.id, &hex32('a'), "a\u{200b}b"),
        WorkflowUseSave { folders: vec![long.clone(); 5], ..req(&w.dept.id, "wf-a", &[]) },
    ] {
        let e = save(&r, &q).unwrap_err();
        assert!(!e.message.contains(&long) && !e.message.contains('\u{200b}'), "{e:?}");
    }
}

// ============================ review fixes: the caps and shapes, the S4 key, and the in-transaction guards ============================

/// A Grant whose `dirs` is over the Grant's own cap is refused before any entry is canonicalised: the refusal is the use's own `Forbidden`, whatever the
/// entries are, and nothing is made. (Asserted by what is answered, not by time: the list is 1 MiB-style, the same approved path again and again.)
#[test]
fn a_use_start_with_more_grant_dirs_than_the_grant_allows_is_refused_whole_and_makes_nothing() {
    let r = rig("a133-cap");
    let w = world(&r);
    let before = made(&r);
    let many: Vec<String> = (0..crate::host::grant::LIST_MAX + 1).map(|_| w.sub.clone()).collect();
    let refs: Vec<&str> = many.iter().map(String::as_str).collect();
    let e = go(&r, &WfRunStart { grant: grant_dirs(&refs), ..args("wf-a", &w.sub, Some(&w.used.id)) }).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden, "{e:?}");
    assert_eq!(made(&r), before);
    // a pin made at the cap passes: the refusal is the count
    let ok: Vec<&str> = refs[..crate::host::grant::LIST_MAX].to_vec();
    let run = go(&r, &WfRunStart { grant: grant_dirs(&ok), ..args("wf-a", &w.sub, Some(&w.used.id)) }).unwrap();
    ended(&r, &run.id);
}

/// A row edited by SQL to a folder that is not `path_ok` (a network path) is listed with no repo id and read by nothing: a list never touches it.
#[test]
fn a_listed_folder_that_is_not_a_local_path_is_answered_with_no_repo_id_and_read_by_nothing() {
    let r = rig("a132-net");
    let w = world(&r);
    let net = if cfg!(windows) { r"\\srv\share\repo" } else { "//srv/share/repo" };
    r.t.store.conn_for_tests().execute("UPDATE workflow_uses SET folders = ?1 WHERE id = ?2", rusqlite::params![serde_json::to_string(&[net]).unwrap(), w.used.id]).unwrap();
    let listed = uses(&r);
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].folders, vec![UseFolder { path: net.to_string(), repo_id: None }]);
}

/// S4: a start that names a use and no Việc asks the key again after the audit key was awaited: a Desktop key removed while the start waited for the
/// key store does not start a run. Deleting the re-check makes this start succeed.
#[test]
fn a_desktop_key_removed_while_a_use_start_waits_for_the_audit_key_starts_nothing() {
    let r = rig("a135-key");
    let w = world(&r);
    let n = restarted(&r);
    let second = second_desktop(&n);
    let public = crate::host_proto::proof::DesktopKey::load(&n.d, "second").unwrap().unwrap().public();
    n.keys.answer(KeyMode::Held);
    let before = made(&n);
    let base = n.keys.calls().len();
    let a = args("wf-a", &w.sub, Some(&w.used.id));
    let t = n.t.clone();
    let start = std::thread::spawn(move || t.wfrun_start_item(&a, &second));
    waiting("the start to ask the key store", || n.keys.calls().len() > base);
    crate::host::desktops::remove(&n.d, &public).unwrap();
    n.keys.answer(KeyMode::Usable);
    let e = start.join().unwrap().unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden, "{e:?}");
    assert_eq!(made(&n), before, "no Task, no run, no row, no event");
}

/// The guards of V2-3 deletes and moves hold inside the store's own transaction, whatever the caller checked before.
#[test]
fn the_store_refuses_a_team_delete_a_department_delete_and_a_team_move_while_a_use_names_them() {
    let r = rig("a121-store");
    let w = world(&r);
    let other = mk_dept(&r, "Ops");
    let (s, template) = (r.t.stop_signer(), NewRow::new("team.deleted", "desktop", Some(r.desk.id()), "team", ""));
    let c = |p: &str| count(&r, p);
    let (teams, depts) = (c("teams"), c("departments"));
    assert!(matches!(r.t.store.team_delete(&w.team.id, w.team.version, &s, &template).unwrap(), TeamWrite::UseNamed));
    // a use that names the department only (no Đội) still stops the department delete; the Đội of it is moved out first, which the use names too
    let alone = save(&r, &req(&other.id, "wf-a", &[&w.repo])).unwrap();
    assert!(matches!(r.t.store.department_delete(&other.id, other.version, &s, &template).unwrap(), TeamWrite::UseNamed));
    let moved = TeamSave { id: w.team.id.clone(), version: w.team.version, name: w.team.name.clone(), description: w.team.description.clone(), lead: w.team.lead.clone(), members: w.team.members.clone(), repos: w.team.repos.clone(), department: Some(other.id.clone()) };
    assert!(matches!(r.t.store.team_save(&moved, &s, &template).unwrap(), TeamWrite::UseNamed));
    assert_eq!((c("teams"), c("departments")), (teams, depts), "nothing was deleted or moved");
    assert_eq!(r.t.team_list(&r.desk).unwrap().teams[0].department.as_deref(), Some(w.dept.id.as_str()));
    // once no use names them, the same calls go through
    r.t.workflow_use_delete(&del(&alone.id, alone.version), &r.desk).unwrap();
    assert!(matches!(r.t.store.department_delete(&other.id, other.version, &s, &template).unwrap(), TeamWrite::Deleted { .. }));
}

#[test]
fn a_run_names_its_use_department_and_doi_only_where_the_read_may_speak_of_them() {
    use crate::host::store::db_path;
    use crate::host::tasks::bot_tests::{read, rig, row, run, task};
    let r = rig("units");
    let c = rusqlite::Connection::open(db_path(&r.d)).unwrap();
    c.busy_timeout(Duration::from_secs(10)).unwrap();
    let with_repo = format!("[\"{}\"]", "a".repeat(32));
    let folders = |repo: &str| serde_json::to_string(&[repo]).unwrap();
    for (id, repos) in [("dp-000000000001", "[]"), ("dp-000000000002", with_repo.as_str())] {
        c.execute("INSERT INTO departments (id, version, name, name_key, description, lead, repos, created_at, updated_at) VALUES (?1, 1, ?1, ?1, '', 'dev', ?2, 'x', 'x')", [id, repos]).unwrap();
    }
    for (id, repos) in [("tm-000000000001", "[]"), ("tm-000000000002", with_repo.as_str())] {
        c.execute("INSERT INTO teams (id, version, name, name_key, description, lead, members, repos, department, created_at, updated_at) VALUES (?1, 1, ?1, ?1, '', 'dev', '[]', ?2, NULL, 'x', 'x')", [id, repos]).unwrap();
    }
    for (id, folder) in [("wu-000000000001", &r.a), ("wu-000000000002", &r.b)] {
        c.execute("INSERT INTO workflow_uses (id, version, department, team, workflow, folders, repo, file_name, created_at, updated_at) VALUES (?1, 1, ?1, '', 'wf-1', ?2, '', '', 'x', 'x')", [id, &folders(folder)]).unwrap();
    }
    let root = task(&r, &r.a, "t");
    let of = |n: u8| {
        let made = run(&r, &root, "Ship", "");
        c.execute("UPDATE wf_runs SET use_id = ?1, department_id = ?2, team_id = ?3 WHERE id = ?4", [format!("wu-00000000000{n}"), format!("dp-00000000000{n}"), format!("tm-00000000000{n}"), made.id.clone()]).unwrap();
        made.id
    };
    let (named, not_named) = (of(1), of(2));

    let out = read(&r, "m1");
    let first = row(&out, "runs", &named);
    assert_eq!((&first["workflowUse"], &first["department"], &first["team"]), (&json!("wu-000000000001"), &json!("dp-000000000001"), &json!("tm-000000000001")));
    let second = row(&out, "runs", &not_named);
    assert!(["workflowUse", "department", "team"].iter().all(|k| second.get(k).is_none()), "{second}");
    assert!(out.seen.iter().any(|s| s.kind == "team" && s.id == "tm-000000000001") && !out.seen.iter().any(|s| s.id == "tm-000000000002" || s.id == "wu-000000000002"));
}

#[test]
fn a_viec_names_what_it_is_given_to_only_where_the_read_may_speak_of_it() {
    use crate::host::store::db_path;
    use crate::host::tasks::bot_tests::{called, rig, viec};
    let r = rig("given-to");
    let c = rusqlite::Connection::open(db_path(&r.d)).unwrap();
    c.busy_timeout(Duration::from_secs(10)).unwrap();
    let with_repo = format!("[\"{}\"]", "a".repeat(32));
    for (id, repos) in [("tm-000000000001", "[]"), ("tm-000000000002", with_repo.as_str())] {
        c.execute("INSERT INTO teams (id, version, name, name_key, description, lead, members, repos, department, created_at, updated_at) VALUES (?1, 1, ?1, ?1, '', 'dev', '[]', ?2, NULL, 'x', 'x')", [id, repos]).unwrap();
    }
    for (id, folder) in [("wu-000000000001", &r.a), ("wu-000000000002", &r.b)] {
        c.execute("INSERT INTO workflow_uses (id, version, department, team, workflow, folders, repo, file_name, created_at, updated_at) VALUES (?1, 1, ?1, '', 'wf-1', ?2, '', '', 'x', 'x')", [id, &serde_json::to_string(&[folder]).unwrap()]).unwrap();
    }
    for (n, (kind, of, named)) in [("team", "tm-000000000001", true), ("team", "tm-000000000002", false), ("use", "wu-000000000001", true), ("use", "wu-000000000002", false)].into_iter().enumerate() {
        let item = viec(&r, &r.a, "t");
        c.execute("UPDATE work_items SET assignee_kind = ?1, assignee_id = ?2, assignee = 'its name' WHERE id = ?3", [kind, of, &item.id]).unwrap();
        let out = called(&r, &format!("m{n}"), "item.get", json!({ "id": item.id }));
        let card = &out.answer["untrusted"]["item"];
        assert_eq!((card.get("assigneeTarget").is_some(), card.get("assignee").is_some(), &out.answer["hidden"]), (named, named, &json!(!named)), "{of}: {card}");
        assert_eq!(serde_json::to_string(&out).unwrap().contains(of), named, "{of}");
    }
}
