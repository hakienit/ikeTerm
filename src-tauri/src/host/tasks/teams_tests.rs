//! Tests of the Đội and the departments (V2-3, IKE-339), written from docs/v2-agent-definitions-spec.md (section 15, the ACs AC78 to AC114, and
//! 16.13). Each name says what holds. A test has a temporary data folder of its own and a key store of its own (`MemKeys`); none touches a keychain,
//! a Claude item or the user's folders. No test sleeps: every effect is read after the call that made it returned, and the only thread a call may
//! start (the audit's daily prune) is never read.
//!
//! The text of a refusal follows the app language, so a test reads the code and the item number, never a word.
use super::super::items::test_desktop;
use super::*;
use crate::host::audit::{KeyMode, KeySource, MemKeys};
use crate::host::{NoObserver, RING_BYTES};
use rusqlite::types::ValueRef;
use std::path::PathBuf;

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
    let d = std::env::temp_dir().join(format!("iketerm-teams-{name}-{}", std::process::id()));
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

// ----- agents -----

fn limits() -> AgentLimits {
    AgentLimits {
        runtime: "fake".into(),
        ceiling: AgentCeiling { modes: vec![RunMode::Headless], model: None, permission_modes: vec!["plan".into()], allow: vec!["Read".into()], deny: vec![] },
        budget: AgentBudget { max_seconds: Some(600), ..Default::default() },
    }
}

fn def_req(role: &str) -> AgentDefSave {
    AgentDefSave { role: role.into(), version: 0, limits: limits(), notes: AgentNotes::default() }
}

fn role(r: &Rig, id: &str, instruction: &str) {
    r.t.role_save(&Role { id: id.into(), name: id.into(), instruction: instruction.into(), ..Default::default() }).unwrap();
}

/// A Role with a filled record: stored as a draft, shown configured.
fn configured(r: &Rig, id: &str) -> AgentDef {
    role(r, id, "You build.");
    r.t.agent_def_save(&def_req(id), &r.desk).unwrap()
}

fn current(r: &Rig, id: &str) -> AgentDef {
    r.t.agent_def_list(&r.desk).unwrap().agents.into_iter().find(|a| a.role == id).unwrap_or_else(|| panic!("no record of {id}"))
}

fn move_to(r: &Rig, id: &str, to: AgentState) -> Result<AgentDef, ErrorBody> {
    r.t.agent_def_move(&AgentDefMove { role: id.into(), version: current(r, id).version, to }, &r.desk)
}

/// An available agent.
fn agent(r: &Rig, id: &str) -> AgentDef {
    configured(r, id);
    move_to(r, id, AgentState::Available).unwrap()
}

fn agents(r: &Rig, ids: &[&str]) {
    for id in ids {
        agent(r, id);
    }
}

/// An agent of the state `word`, as a store can hold it. The first four are made through the commands; the rest are damage (SQL only).
fn agent_in(r: &Rig, id: &str, word: &str) {
    match word {
        "draft" => {
            role(r, id, "");
            r.t.agent_def_save(&def_req(id), &r.desk).unwrap();
        }
        "configured" => {
            configured(r, id);
        }
        "available" => {
            agent(r, id);
        }
        "paused" => {
            agent(r, id);
            move_to(r, id, AgentState::Paused).unwrap();
        }
        "terminated" => {
            agent(r, id);
            move_to(r, id, AgentState::Terminated).unwrap();
        }
        "sleeping" => {
            agent(r, id);
            r.t.store.conn_for_tests().execute("UPDATE agent_defs SET state = 'sleeping' WHERE role_id = ?1", [id]).unwrap();
        }
        "broken" => {
            agent(r, id);
            r.t.store.conn_for_tests().execute("UPDATE agent_defs SET enforced = 'not json' WHERE role_id = ?1", [id]).unwrap();
        }
        "no-record" => role(r, id, "You build."),
        "stored-only" => {
            agent(r, id);
            r.t.store.conn_for_tests().execute("UPDATE agent_defs SET stored = 'x' WHERE role_id = ?1", [id]).unwrap();
        }
        other => panic!("{other}"),
    }
}

// ----- records -----

fn team_req(name: &str, lead: &str, members: &[&str]) -> TeamSave {
    TeamSave { id: String::new(), version: 0, name: name.into(), description: String::new(), lead: lead.into(), members: members.iter().map(|m| m.to_string()).collect(), repos: vec![], department: None }
}

fn dept_req(name: &str, lead: &str) -> DepartmentSave {
    DepartmentSave { id: String::new(), version: 0, name: name.into(), description: String::new(), lead: lead.into(), repos: vec![] }
}

fn tsave(r: &Rig, q: &TeamSave) -> Result<Team, ErrorBody> {
    r.t.team_save(q, &r.desk)
}

fn dsave(r: &Rig, q: &DepartmentSave) -> Result<Department, ErrorBody> {
    r.t.department_save(q, &r.desk)
}

fn mk_team(r: &Rig, name: &str, lead: &str, members: &[&str]) -> Team {
    tsave(r, &team_req(name, lead, members)).unwrap_or_else(|e| panic!("{name}: {e:?}"))
}

fn mk_dept(r: &Rig, name: &str, lead: &str) -> Department {
    dsave(r, &dept_req(name, lead)).unwrap_or_else(|e| panic!("{name}: {e:?}"))
}

/// The request that changes `t` as it is, with the version seen.
fn as_req(t: &Team) -> TeamSave {
    TeamSave { id: t.id.clone(), version: t.version, name: t.name.clone(), description: t.description.clone(), lead: t.lead.clone(), members: t.members.clone(), repos: t.repos.clone(), department: t.department.clone() }
}

fn dept_as_req(d: &Department) -> DepartmentSave {
    DepartmentSave { id: d.id.clone(), version: d.version, name: d.name.clone(), description: d.description.clone(), lead: d.lead.clone(), repos: d.repos.clone() }
}

fn team_now(r: &Rig, id: &str) -> Team {
    r.t.team_list(&r.desk).unwrap().teams.into_iter().find(|t| t.id == id).unwrap_or_else(|| panic!("no Đội {id}"))
}

fn dept_now(r: &Rig, id: &str) -> Department {
    r.t.department_list(&r.desk).unwrap().departments.into_iter().find(|d| d.id == id).unwrap_or_else(|| panic!("no department {id}"))
}

fn del(id: &str, version: u32) -> RecordDelete {
    RecordDelete { id: id.into(), version }
}

fn kinds(r: &Rig) -> Vec<String> {
    r.t.store.audit_rows().unwrap().into_iter().map(|x| x.kind).filter(|k| k != "key.created").collect()
}

fn group_kinds(r: &Rig) -> Vec<String> {
    kinds(r).into_iter().filter(|k| k.starts_with("team.") || k.starts_with("department.")).collect()
}

fn events(r: &Rig, kind: &str) -> Vec<Value> {
    r.log.tail(0, 5000).into_iter().filter(|e| e["type"] == kind).collect()
}

fn group_events(r: &Rig) -> usize {
    ["team.saved", "team.deleted", "department.saved", "department.deleted"].iter().map(|k| events(r, k).len()).sum()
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
                    ValueRef::Null => {}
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

/// Every table but the two of this step, the audit and the keys of the audit, dumped.
fn outside(r: &Rig) -> Vec<(String, String)> {
    tables(r).into_iter().filter(|t| !["teams", "departments", "audit_log"].contains(&t.as_str())).map(|t| (t.clone(), dump(r, &t))).collect()
}

fn code<T: std::fmt::Debug>(x: Result<T, ErrorBody>) -> ErrorCode {
    x.unwrap_err().code
}

/// The place a refusal names, as a digit with its closing bracket: `(mục 2)` and `(item 2)` both hold `2)`.
fn names_item(e: &ErrorBody, n: usize) -> bool {
    e.message.contains(&format!("{n})"))
}

fn hex32(c: char) -> String {
    c.to_string().repeat(32)
}

fn team_count(r: &Rig) -> usize {
    r.t.team_list(&r.desk).unwrap().teams.len()
}

fn dept_count(r: &Rig) -> usize {
    r.t.department_list(&r.desk).unwrap().departments.len()
}

// ============================ AC78: the lists of a store brought up from step 34 ============================

#[test]
fn a_store_made_by_the_code_before_comes_up_with_empty_lists_and_both_commands_answer_empty_and_a_host_of_34_steps_refuses_it() {
    let d = folder("a78");
    {
        let c = rusqlite::Connection::open(crate::host::store::db_path(&d)).unwrap();
        for step in &crate::host::store::migrations()[..34] {
            c.execute_batch(step).unwrap();
        }
        c.pragma_update(None, "user_version", 34).unwrap();
        c.execute("INSERT INTO wf_roles (id, json, updated_at) VALUES ('dev', '{\"id\":\"dev\"}', 'x')", []).unwrap();
    }
    let desk = test_desktop(&d);
    let r = host_over(d.clone(), MemKeys::new(), desk);
    assert_eq!(r.t.team_list(&r.desk).unwrap(), TeamsOk { teams: vec![], unreadable: vec![] });
    assert_eq!(r.t.department_list(&r.desk).unwrap(), DepartmentsOk { departments: vec![], unreadable: vec![] });
    assert_eq!(dump(&r, "wf_roles"), "dev|{\"id\":\"dev\"}|x|", "the earlier row is as it was");
    // the store of 34 steps is taken up by this build through every later step (V2-4 added 36): step 35 records its own floor
    assert!(dump(&r, "store_floor").lines().any(|l| l == "35|35|"), "the floor is the step's own number");
    // and the floor rows go on past it: the highest is at least 39 and never past the step count (step 40 raises none), so the guard is no weaker
    let top = r.t.store.conn_for_tests().query_row("SELECT MAX(floor) FROM store_floor", [], |x| x.get::<_, i64>(0)).unwrap();
    assert!((39..=crate::host::store::migrations().len()).contains(&(top as usize)), "the newest floor is at least 39 and never past the step count: {top}");
    let old = Store::open_steps(&d, &crate::host::store::migrations()[..34]).err().expect("a host that does not know step 35 is refused");
    assert!(old.contains("newer"), "{old}");
}

// ============================ AC79: creating ============================

fn is_made_id(id: &str, prefix: &str) -> bool {
    id.strip_prefix(prefix).is_some_and(|h| h.len() == 12 && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}

#[test]
fn a_create_gets_a_host_made_id_and_version_1_and_a_wrong_pair_of_id_and_version_writes_nothing() {
    let r = rig("a79");
    agents(&r, &["dev", "qa"]);
    let dep = mk_dept(&r, "Eng", "dev");
    assert!(is_made_id(&dep.id, "dp-"), "{}", dep.id);
    assert_eq!((dep.version, dep.name.as_str(), dep.lead.as_str(), dep.created_at.is_empty(), dep.created_at == dep.updated_at), (1, "Eng", "dev", false, true));
    let q = TeamSave { description: "d".into(), repos: vec![hex32('b'), hex32('a'), hex32('a')], department: Some(dep.id.clone()), ..team_req("Core", "dev", &["qa", "dev"]) };
    let t = tsave(&r, &q).unwrap();
    assert!(is_made_id(&t.id, "tm-"), "{}", t.id);
    assert_eq!((t.version, t.name.as_str(), t.description.as_str(), t.lead.as_str()), (1, "Core", "d", "dev"));
    assert_eq!((t.members.clone(), t.repos.clone(), t.department.clone()), (vec!["dev".to_string(), "qa".to_string()], vec![hex32('a'), hex32('b')], Some(dep.id.clone())));
    assert!(!t.created_at.is_empty() && t.created_at == t.updated_at);
    assert_eq!(r.t.team_list(&r.desk).unwrap().teams, vec![t.clone()]);
    assert_eq!(r.t.department_list(&r.desk).unwrap().departments, vec![dep.clone()]);
    // a wrong pair writes nothing
    let rows = kinds(&r).len();
    assert_eq!(code(tsave(&r, &TeamSave { id: "tm-1".into(), version: 0, ..team_req("X", "dev", &["dev"]) })), ErrorCode::InvalidArgs);
    assert_eq!(code(tsave(&r, &TeamSave { version: 3, ..team_req("X", "dev", &["dev"]) })), ErrorCode::InvalidArgs);
    assert_eq!(code(tsave(&r, &TeamSave { id: "tm-0123456789ab".into(), version: 3, ..team_req("X", "dev", &["dev"]) })), ErrorCode::NotFound);
    assert_eq!(code(dsave(&r, &DepartmentSave { id: "dp-1".into(), version: 0, ..dept_req("X", "dev") })), ErrorCode::InvalidArgs);
    assert_eq!(code(dsave(&r, &DepartmentSave { version: 2, ..dept_req("X", "dev") })), ErrorCode::InvalidArgs);
    assert_eq!(code(dsave(&r, &DepartmentSave { id: "dp-0123456789ab".into(), version: 2, ..dept_req("X", "dev") })), ErrorCode::NotFound);
    assert_eq!((kinds(&r).len(), team_count(&r), dept_count(&r)), (rows, 1, 1));
}

// ============================ AC80: bounds and shape ============================

/// Every character of the host's own set of format characters (the one a workflow name refuses), from the function itself.
fn format_chars() -> Vec<char> {
    (0..=0x10FFFFu32).filter_map(char::from_u32).filter(|c| crate::host::steprun::is_format(*c)).collect()
}

fn refused_team(r: &Rig, label: &str, q: &TeamSave) {
    let before = (kinds(r).len(), team_count(r), group_events(r));
    let e = tsave(r, q).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs, "{label}: {e:?}");
    assert_eq!((kinds(r).len(), team_count(r), group_events(r)), before, "{label}: nothing was written");
}

fn refused_dept(r: &Rig, label: &str, q: &DepartmentSave) {
    let before = (kinds(r).len(), dept_count(r), group_events(r));
    let e = dsave(r, q).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs, "{label}: {e:?}");
    assert_eq!((kinds(r).len(), dept_count(r), group_events(r)), before, "{label}: nothing was written");
}

#[test]
fn each_bound_of_a_save_is_refused_with_invalid_args_and_writes_nothing() {
    let r = rig("a80");
    agents(&r, &["dev", "qa"]);
    let ok = team_req("Core", "dev", &["dev", "qa"]);
    let long = |n: usize| "x".repeat(n);
    let team_cases: Vec<(&str, TeamSave)> = vec![
        ("an empty name", TeamSave { name: "   ".into(), ..ok.clone() }),
        ("a name of 121 bytes", TeamSave { name: long(121), ..ok.clone() }),
        ("a name of 61 two-byte characters", TeamSave { name: "é".repeat(61), ..ok.clone() }),
        ("a description of 301 bytes", TeamSave { description: long(301), ..ok.clone() }),
        ("a control character in a description", TeamSave { description: "a\u{1}b".into(), ..ok.clone() }),
        ("a newline in a name", TeamSave { name: "a\nb".into(), ..ok.clone() }),
        ("a tab in a name", TeamSave { name: "a\tb".into(), ..ok.clone() }),
        ("a control character in a name", TeamSave { name: "a\u{7f}b".into(), ..ok.clone() }),
        ("33 members as sent, all one id", TeamSave { members: vec!["dev".to_string(); 33], ..ok.clone() }),
        ("a lead of 65 bytes", TeamSave { lead: long(65), members: vec![long(65)], ..ok.clone() }),
        ("a member of 65 bytes", TeamSave { members: vec!["dev".into(), long(65)], ..ok.clone() }),
        ("a member that is no plain id", TeamSave { members: vec!["dev".into(), "a b".into()], ..ok.clone() }),
        ("a member with a dot", TeamSave { members: vec!["dev".into(), "a.b".into()], ..ok.clone() }),
        ("an empty member", TeamSave { members: vec!["dev".into(), String::new()], ..ok.clone() }),
        ("a lead that is no plain id", TeamSave { lead: "d/ev".into(), ..ok.clone() }),
        ("an empty lead", TeamSave { lead: String::new(), ..ok.clone() }),
        ("17 repos as sent", TeamSave { repos: vec![hex32('a'); 17], ..ok.clone() }),
        ("a repo of 31 characters", TeamSave { repos: vec!["a".repeat(31)], ..ok.clone() }),
        ("a repo of 33 characters", TeamSave { repos: vec!["a".repeat(33)], ..ok.clone() }),
        ("a repo in capitals", TeamSave { repos: vec!["A".repeat(32)], ..ok.clone() }),
        ("a repo that is not hex", TeamSave { repos: vec![hex32('g')], ..ok.clone() }),
        ("version 0 with an id", TeamSave { id: "tm-0123456789ab".into(), ..ok.clone() }),
        ("a version with no id", TeamSave { version: 1, ..ok.clone() }),
    ];
    for (label, q) in &team_cases {
        refused_team(&r, label, q);
    }
    let formats = format_chars();
    assert!(formats.len() >= 20, "the set is read from the host's function: {}", formats.len());
    for c in &formats {
        refused_team(&r, &format!("the format character U+{:04X} in a name", *c as u32), &TeamSave { name: format!("a{c}b"), ..ok.clone() });
    }
    let dok = dept_req("Eng", "dev");
    let dept_cases: Vec<(&str, DepartmentSave)> = vec![
        ("an empty name", DepartmentSave { name: String::new(), ..dok.clone() }),
        ("a name of 121 bytes", DepartmentSave { name: long(121), ..dok.clone() }),
        ("a description of 301 bytes", DepartmentSave { description: long(301), ..dok.clone() }),
        ("a control character in a description", DepartmentSave { description: "a\u{0}b".into(), ..dok.clone() }),
        ("a newline in a name", DepartmentSave { name: "a\nb".into(), ..dok.clone() }),
        ("a tab in a name", DepartmentSave { name: "a\tb".into(), ..dok.clone() }),
        ("a lead of 65 bytes", DepartmentSave { lead: long(65), ..dok.clone() }),
        ("a lead that is no plain id", DepartmentSave { lead: "a b".into(), ..dok.clone() }),
        ("an empty lead", DepartmentSave { lead: String::new(), ..dok.clone() }),
        ("17 repos as sent", DepartmentSave { repos: vec![hex32('a'); 17], ..dok.clone() }),
        ("a repo that is not a repo id", DepartmentSave { repos: vec!["nope".into()], ..dok.clone() }),
        ("version 0 with an id", DepartmentSave { id: "dp-0123456789ab".into(), ..dok.clone() }),
        ("a version with no id", DepartmentSave { version: 1, ..dok.clone() }),
    ];
    for (label, q) in &dept_cases {
        refused_dept(&r, label, q);
    }
    for c in &formats {
        refused_dept(&r, &format!("the format character U+{:04X} in a name", *c as u32), &DepartmentSave { name: format!("a{c}b"), ..dok.clone() });
    }
    // the item number is the place as sent: the second member, the second repo, and the lead is item 1 of its field
    let e = tsave(&r, &TeamSave { members: vec!["dev".into(), "a b".into()], ..ok.clone() }).unwrap_err();
    assert!(names_item(&e, 2), "{e:?}");
    let e = tsave(&r, &TeamSave { repos: vec![hex32('a'), "bad".into()], ..ok.clone() }).unwrap_err();
    assert!(names_item(&e, 2), "{e:?}");
    let e = tsave(&r, &TeamSave { lead: "a b".into(), ..ok.clone() }).unwrap_err();
    assert!(names_item(&e, 1), "{e:?}");
    // the bounds themselves pass
    let edge = TeamSave { name: long(120), description: "d\n\t".repeat(100), lead: "L".repeat(64), members: std::iter::once("L".repeat(64)).chain(["dev".to_string()]).collect(), repos: vec![hex32('c'); 16], ..ok.clone() };
    agent(&r, &"L".repeat(64));
    tsave(&r, &edge).unwrap();
}

#[test]
fn a_text_that_fits_only_after_crlf_is_lf_is_accepted_and_stored_with_lf() {
    let r = rig("a80-crlf");
    agents(&r, &["dev"]);
    // 300 CR LF pairs are 300 bytes once they are LF, 600 before
    let text = "\r\n".repeat(300);
    let t = tsave(&r, &TeamSave { description: text.clone(), name: "  Core  ".into(), ..team_req("x", "dev", &["dev"]) }).unwrap();
    assert_eq!((t.description.as_str(), t.name.as_str()), ("\n".repeat(300).as_str(), "Core"));
    assert_eq!(team_now(&r, &t.id).description, "\n".repeat(300));
    let d = dsave(&r, &DepartmentSave { description: text, ..dept_req("Eng", "dev") }).unwrap();
    assert_eq!(d.description, "\n".repeat(300));
    refused_team(&r, "301 bytes after the line ends are LF", &TeamSave { description: format!("{}x", "\r\n".repeat(300)), ..team_req("Other", "dev", &["dev"]) });
}

// ============================ AC81: one form ============================

#[test]
fn a_save_equal_after_sorting_or_unchanged_writes_nothing_and_asks_the_key_store_nothing() {
    let r = rig("a81");
    agents(&r, &["dev", "qa"]);
    let t = tsave(&r, &TeamSave { repos: vec![hex32('b'), hex32('a')], ..team_req("Core", "dev", &["qa", "dev"]) }).unwrap();
    let d = mk_dept(&r, "Eng", "dev");
    let n = restarted(&r);
    let (rows, events_before, calls) = (kinds(&n).len(), group_events(&n), n.keys.calls().len());
    // the same lists in another order and with repeats, with the version seen
    let same = tsave(&n, &TeamSave { members: vec!["dev".into(), "qa".into(), "qa".into(), "dev".into()], repos: vec![hex32('a'), hex32('b'), hex32('a')], ..as_req(&t) }).unwrap();
    assert_eq!(same, t, "the record as it is");
    assert_eq!(tsave(&n, &as_req(&t)).unwrap(), t);
    assert_eq!(dsave(&n, &dept_as_req(&d)).unwrap(), d);
    assert_eq!((kinds(&n).len(), group_events(&n), n.keys.calls().len()), (rows, events_before, calls), "no version step, no audit row, no event and no call of the key store");
    assert_eq!((team_now(&n, &t.id).version, dept_now(&n, &d.id).version), (1, 1));
    // a change does ask for the key: so the count above can tell
    tsave(&n, &TeamSave { description: "x".into(), ..as_req(&t) }).unwrap();
    assert!(n.keys.calls().len() > calls, "a real write asks the key store");
}

#[test]
fn the_same_change_sent_twice_writes_once_and_the_second_answers_exists() {
    let r = rig("a81-twice");
    agents(&r, &["dev"]);
    let q = team_req("Core", "dev", &["dev"]);
    let t = tsave(&r, &q).unwrap();
    assert_eq!(code(tsave(&r, &q)), ErrorCode::Exists, "the name is taken");
    let rename = TeamSave { name: "Core 2".into(), ..as_req(&t) };
    assert_eq!(tsave(&r, &rename).unwrap().version, 2);
    assert_eq!(code(tsave(&r, &rename)), ErrorCode::Exists, "the first raised the version");
    let dq = dept_req("Eng", "dev");
    let d = dsave(&r, &dq).unwrap();
    assert_eq!(code(dsave(&r, &dq)), ErrorCode::Exists);
    let rename = DepartmentSave { name: "Eng 2".into(), ..dept_as_req(&d) };
    dsave(&r, &rename).unwrap();
    assert_eq!(code(dsave(&r, &rename)), ErrorCode::Exists);
    assert_eq!(group_kinds(&r), ["team.saved", "team.saved", "department.saved", "department.saved"], "each change wrote once");
    assert_eq!(group_events(&r), 4);
}

// ============================ AC82: no secret in a text ============================

#[test]
fn a_secret_in_a_name_or_description_is_refused_by_field_and_a_repo_canary_by_shape_and_no_text_echoes_it() {
    let r = rig("a82");
    agents(&r, &["dev"]);
    let canary = "CANARYSECRET0123456789";
    let secrets = [
        format!("https://user:{canary}@example.com/x"),
        format!("https://example.com/x?token={canary}"),
        format!("-----BEGIN PRIVATE KEY----- {canary}"),
        format!("-----BEGIN PGP PRIVATE KEY BLOCK----- {canary}"),
    ];
    let rows = kinds(&r).len();
    for s in &secrets {
        for (field, q) in [("name", TeamSave { name: s.clone(), ..team_req("x", "dev", &["dev"]) }), ("description", TeamSave { description: s.clone(), ..team_req("Core", "dev", &["dev"]) })] {
            let e = tsave(&r, &q).unwrap_err();
            assert_eq!(e.code, ErrorCode::InvalidArgs, "{field}: {s}");
            assert!(!e.message.contains(canary) && !e.message.contains("example.com"), "{}", e.message);
        }
        let e = dsave(&r, &DepartmentSave { description: s.clone(), ..dept_req("Eng", "dev") }).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs);
        assert!(!e.message.contains(canary));
        let e = dsave(&r, &DepartmentSave { name: s.clone(), ..dept_req("x", "dev") }).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs);
        assert!(!e.message.contains(canary));
    }
    let multi = format!("-----BEGIN PRIVATE KEY-----\n{canary}\n-----END PRIVATE KEY-----");
    let e = tsave(&r, &TeamSave { description: multi, ..team_req("Core", "dev", &["dev"]) }).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs);
    assert!(!e.message.contains(canary));
    // a repo canary is refused by its shape and the text names the item only
    let e = tsave(&r, &TeamSave { repos: vec![canary.into()], ..team_req("Core", "dev", &["dev"]) }).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs);
    assert!(!e.message.contains(canary) && names_item(&e, 1), "{}", e.message);
    let e = dsave(&r, &DepartmentSave { repos: vec![canary.into()], ..dept_req("Eng", "dev") }).unwrap_err();
    assert!(!e.message.contains(canary));
    assert_eq!((kinds(&r).len(), team_count(&r), dept_count(&r)), (rows, 0, 0), "nothing was written");
}

// ============================ AC83: names are unique ============================

#[test]
fn a_name_equal_after_trim_and_lowercase_is_taken_and_a_team_and_a_department_may_share_one() {
    let r = rig("a83");
    agents(&r, &["dev"]);
    let t = mk_team(&r, "Core", "dev", &["dev"]);
    let d = mk_dept(&r, "Core", "dev");
    assert_eq!((team_count(&r), dept_count(&r)), (1, 1), "an Đội and a department may share a name");
    let rows = kinds(&r).len();
    for name in [" core ", "CORE", "core"] {
        let e = tsave(&r, &team_req(name, "dev", &["dev"])).unwrap_err();
        assert_eq!(e.code, ErrorCode::Exists, "{name}");
        assert!(!e.message.to_lowercase().contains("core"), "the text echoes no name: {}", e.message);
        assert_eq!(code(dsave(&r, &dept_req(name, "dev"))), ErrorCode::Exists, "{name}");
    }
    let other = mk_team(&r, "Other", "dev", &["dev"]);
    assert_eq!(code(tsave(&r, &TeamSave { name: " CORE".into(), ..as_req(&other) })), ErrorCode::Exists, "a rename onto a taken name");
    assert_eq!(kinds(&r).len(), rows + 1, "only the create of Other wrote");
    // the same record saved again under its own name, in other letters, passes
    assert_eq!(tsave(&r, &TeamSave { name: "CORE".into(), ..as_req(&t) }).unwrap().name, "CORE");
    assert_eq!(dsave(&r, &DepartmentSave { description: "x".into(), ..dept_as_req(&d) }).unwrap().version, 2);
}

// ============================ AC84: counts ============================

#[test]
fn the_65th_team_and_the_17th_department_are_refused_and_a_save_at_the_cap_passes() {
    let r = rig("a84");
    agents(&r, &["dev"]);
    for i in 0..TEAMS_MAX {
        mk_team(&r, &format!("T{i}"), "dev", &["dev"]);
    }
    let rows = kinds(&r).len();
    assert_eq!(code(tsave(&r, &team_req("one more", "dev", &["dev"]))), ErrorCode::InvalidArgs);
    assert_eq!((team_count(&r), kinds(&r).len()), (TEAMS_MAX, rows));
    let at_cap = team_now(&r, &r.t.team_list(&r.desk).unwrap().teams[0].id.clone());
    assert_eq!(tsave(&r, &TeamSave { name: "renamed".into(), ..as_req(&at_cap) }).unwrap().version, 2, "a change at the cap passes");
    for i in 0..DEPARTMENTS_MAX {
        mk_dept(&r, &format!("D{i}"), "dev");
    }
    let rows = kinds(&r).len();
    assert_eq!(code(dsave(&r, &dept_req("one more", "dev"))), ErrorCode::InvalidArgs);
    assert_eq!((dept_count(&r), kinds(&r).len()), (DEPARTMENTS_MAX, rows));
    let first = r.t.department_list(&r.desk).unwrap().departments.remove(0);
    assert_eq!(dsave(&r, &DepartmentSave { name: "renamed".into(), ..dept_as_req(&first) }).unwrap().version, 2);
}

// ============================ AC85: the worst case fits one frame ============================

#[test]
fn the_worst_case_team_and_department_lists_fit_one_frame() {
    let r = rig("a85");
    let ids: Vec<String> = (0..33).map(|i| format!("{}{i:02}", "a".repeat(62))).collect();
    assert!(ids.iter().all(|i| i.len() == TEAM_ID_MAX));
    for id in &ids {
        agent(&r, id);
    }
    // text that JSON writes with two bytes a character, at its cap, and a name that differs at its end
    let quotes = |n: usize| "\"".repeat(n);
    let repos: Vec<String> = (0..16).map(|i| format!("{i:032x}")).collect();
    let members: Vec<String> = ids[..32].to_vec();
    for i in 0..DEPARTMENTS_MAX {
        let d = DepartmentSave { description: quotes(300), repos: repos.clone(), ..dept_req(&format!("{}{i:02}", quotes(118)), &ids[0]) };
        dsave(&r, &d).unwrap();
    }
    let dep = r.t.department_list(&r.desk).unwrap().departments[0].id.clone();
    for i in 0..TEAMS_MAX {
        let q = TeamSave { description: quotes(300), repos: repos.clone(), department: Some(dep.clone()), members: members.clone(), ..team_req(&format!("{}{i:02}", quotes(118)), &ids[0], &[]) };
        tsave(&r, &q).unwrap_or_else(|e| panic!("{i}: {e:?}"));
    }
    // every state is answered: paused, terminated, and the damage only SQL makes (an unknown word, an enforced that does not parse, no record)
    move_to(&r, &ids[1], AgentState::Paused).unwrap();
    move_to(&r, &ids[2], AgentState::Terminated).unwrap();
    {
        let c = r.t.store.conn_for_tests();
        c.execute("UPDATE agent_defs SET state = 'sleeping' WHERE role_id = ?1", [&ids[3]]).unwrap();
        c.execute("UPDATE agent_defs SET enforced = 'not json' WHERE role_id = ?1", [&ids[4]]).unwrap();
        c.execute("DELETE FROM agent_defs WHERE role_id = ?1", [&ids[5]]).unwrap();
        // one row that does not read is answered in `unreadable`, and its neighbours as usual
        c.execute("UPDATE teams SET members = 'not json' WHERE rowid = 1", []).unwrap();
    }
    let teams = r.t.team_list(&r.desk).unwrap();
    assert_eq!((teams.teams.len(), teams.unreadable.len()), (TEAMS_MAX - 1, 1));
    assert_eq!(teams.teams[0].states.len(), 32);
    let seen: Vec<MemberState> = [1, 2, 3, 4, 5].iter().map(|i| teams.teams[0].states[&ids[*i]]).collect();
    assert_eq!(seen, [MemberState::Paused, MemberState::Terminated, MemberState::Unreadable, MemberState::Unreadable, MemberState::Unreadable]);
    let deps = r.t.department_list(&r.desk).unwrap();
    assert_eq!(deps.departments.len(), DEPARTMENTS_MAX);
    for (what, bytes) in [
        ("team.list", crate::host_proto::encode(&crate::host_proto::Frame::Res(crate::host_proto::Response::ok(1, &teams))).unwrap().len()),
        ("department.list", crate::host_proto::encode(&crate::host_proto::Frame::Res(crate::host_proto::Response::ok(1, &deps))).unwrap().len()),
    ] {
        assert!(bytes < crate::host_proto::MAX_FRAME, "{what} is {bytes} bytes");
    }
    // and the same with all 64 rows readable
    r.t.store.conn_for_tests().execute("UPDATE teams SET members = (SELECT members FROM teams WHERE rowid = 2) WHERE rowid = 1", []).unwrap();
    let all = r.t.team_list(&r.desk).unwrap();
    assert_eq!((all.teams.len(), all.unreadable.len()), (TEAMS_MAX, 0));
    let bytes = crate::host_proto::encode(&crate::host_proto::Frame::Res(crate::host_proto::Response::ok(1, &all))).unwrap().len();
    assert!(bytes < crate::host_proto::MAX_FRAME / 2, "64 Đội are {bytes} bytes, well under one frame");
}

// ============================ AC86, AC87, AC88: agents, the lead, a lead is required ============================

/// "stored-only" is an available agent whose `stored` column holds other text: state and `enforced` are intact, so it stays available (S1).
const WORDS: [&str; 9] = ["draft", "configured", "paused", "terminated", "sleeping", "broken", "no-record", "available", "stored-only"];

fn expected_refusal(word: &str) -> Option<ErrorCode> {
    match word {
        "available" | "stored-only" => None,
        "no-record" => Some(ErrorCode::NotFound),
        _ => Some(ErrorCode::InvalidArgs),
    }
}

#[test]
fn only_a_new_agent_is_checked_and_it_must_be_available_over_each_state_a_missing_id_and_a_corrupt_enforced() {
    let r = rig("a86");
    agents(&r, &["dev", "qa"]);
    role(&r, "ghost-role", "x");
    // on a create every id is checked: a lead, a member and a department's lead, over each state and an id that is nothing at all
    for word in WORDS.iter().copied().chain(["unknown"]) {
        let x = format!("x-{word}");
        if word != "unknown" {
            agent_in(&r, &x, word);
        }
        let want = if word == "unknown" { Some(ErrorCode::NotFound) } else { expected_refusal(word) };
        let rows = kinds(&r).len();
        let as_member = tsave(&r, &team_req(&format!("m-{word}"), "dev", &["dev", &x]));
        let as_lead = tsave(&r, &team_req(&format!("l-{word}"), &x, &[&x]));
        let as_head = dsave(&r, &dept_req(&format!("d-{word}"), &x));
        match want {
            None => {
                assert!(as_member.is_ok() && as_lead.is_ok() && as_head.is_ok(), "{word}");
            }
            Some(c) => {
                let (m, l, h) = (as_member.unwrap_err(), as_lead.unwrap_err(), as_head.unwrap_err());
                assert_eq!((m.code, l.code, h.code), (c, c, c), "{word}");
                assert!(names_item(&m, 2) && names_item(&l, 1) && names_item(&h, 1), "{word}: the item of each field");
                assert!(!m.message.contains(&x) && !l.message.contains(&x) && !h.message.contains(&x), "{word}: the text names no id");
                assert_eq!(kinds(&r).len(), rows, "{word}: nothing was written");
            }
        }
    }
    // on a change only the new id is checked: a member added, a lead replaced, a member made lead
    let base = mk_team(&r, "Base", "dev", &["dev", "qa"]);
    for word in WORDS.iter().copied().filter(|w| expected_refusal(w).is_some()) {
        let x = format!("x-{word}");
        let rows = kinds(&r).len();
        let added = tsave(&r, &TeamSave { members: vec!["dev".into(), "qa".into(), x.clone()], ..as_req(&base) }).unwrap_err();
        assert_eq!(Some(added.code), expected_refusal(word), "{word}: a member added");
        assert!(names_item(&added, 3), "{word}");
        let led = tsave(&r, &TeamSave { lead: x.clone(), members: vec!["dev".into(), "qa".into(), x.clone()], ..as_req(&base) }).unwrap_err();
        assert_eq!(Some(led.code), expected_refusal(word), "{word}: a lead replaced");
        assert!(names_item(&led, 1), "{word}");
        assert_eq!(kinds(&r).len(), rows, "{word}: nothing was written");
    }
    // a department's new lead is checked over the same words; the stored-only one passes (S1)
    let dep = mk_dept(&r, "BaseDept", "dev");
    for word in WORDS.iter().copied().filter(|w| expected_refusal(w).is_some()) {
        let rows = kinds(&r).len();
        let e = dsave(&r, &DepartmentSave { lead: format!("x-{word}"), ..dept_as_req(&dep) }).unwrap_err();
        assert_eq!(Some(e.code), expected_refusal(word), "{word}: a department's lead replaced");
        assert!(names_item(&e, 1), "{word}");
        assert_eq!(kinds(&r).len(), rows, "{word}: nothing was written");
    }
    assert_eq!(dsave(&r, &DepartmentSave { lead: "x-stored-only".into(), ..dept_as_req(&dep) }).unwrap().lead, "x-stored-only");
    // a member that becomes the lead is a new lead id, and is checked
    move_to(&r, "qa", AgentState::Paused).unwrap();
    let e = tsave(&r, &TeamSave { lead: "qa".into(), ..as_req(&base) }).unwrap_err();
    assert_eq!((e.code, names_item(&e, 1)), (ErrorCode::InvalidArgs, true));
    // a stored row whose members do not parse holds nothing: every id of its save is new
    {
        let c = r.t.store.conn_for_tests();
        c.execute("UPDATE teams SET members = 'not json' WHERE id = ?1", [&base.id]).unwrap();
    }
    let e = tsave(&r, &TeamSave { name: "Base 2".into(), ..as_req(&base) }).unwrap_err();
    assert_eq!((e.code, names_item(&e, 2)), (ErrorCode::InvalidArgs, true), "qa is paused and counts as new: the lead dev passes, qa is the second member");
    move_to(&r, "qa", AgentState::Available).unwrap();
    let healed = tsave(&r, &TeamSave { name: "Base 2".into(), ..as_req(&base) }).unwrap();
    assert_eq!((healed.version, healed.members.clone()), (2, vec!["dev".to_string(), "qa".to_string()]), "rewritten with every id checked");
    // a department: its lead, replaced
    let dep = mk_dept(&r, "Eng", "dev");
    agent_in(&r, "p-lead", "paused");
    let e = dsave(&r, &DepartmentSave { lead: "p-lead".into(), ..dept_as_req(&dep) }).unwrap_err();
    assert_eq!((e.code, names_item(&e, 1)), (ErrorCode::InvalidArgs, true));
    assert_eq!(dsave(&r, &DepartmentSave { lead: "qa".into(), ..dept_as_req(&dep) }).unwrap().lead, "qa");
}

#[test]
fn the_lead_must_be_one_of_the_members_whatever_its_state_and_a_new_lead_is_checked() {
    let r = rig("a87");
    agents(&r, &["dev", "qa", "ops"]);
    // the check needs no read: an id that is nothing at all is refused for this reason (invalid args), not for being unknown (not found)
    assert_eq!(code(tsave(&r, &team_req("Core", "ghost-1", &["dev"]))), ErrorCode::InvalidArgs);
    let t = mk_team(&r, "Core", "dev", &["dev", "qa"]);
    assert_eq!(code(tsave(&r, &TeamSave { members: vec!["qa".into()], ..as_req(&t) })), ErrorCode::InvalidArgs, "the lead removed from the members");
    move_to(&r, "dev", AgentState::Paused).unwrap();
    let rows = kinds(&r).len();
    assert_eq!(code(tsave(&r, &TeamSave { members: vec!["qa".into()], ..as_req(&t) })), ErrorCode::InvalidArgs, "whatever the lead's state");
    assert_eq!(kinds(&r).len(), rows);
    // a new lead that is a member and available passes, with the old lead removed
    let moved = tsave(&r, &TeamSave { lead: "qa".into(), members: vec!["qa".into()], ..as_req(&t) }).unwrap();
    assert_eq!((moved.lead.as_str(), moved.members.clone()), ("qa", vec!["qa".to_string()]));
    // a new lead that is available but not a member is refused for that; one that is a member and is not available, for that
    assert_eq!(code(tsave(&r, &TeamSave { lead: "ops".into(), ..as_req(&moved) })), ErrorCode::InvalidArgs);
    let e = tsave(&r, &TeamSave { lead: "dev".into(), members: vec!["qa".into(), "dev".into()], ..as_req(&moved) }).unwrap_err();
    assert_eq!((e.code, names_item(&e, 1)), (ErrorCode::InvalidArgs, true), "a paused new lead is checked");
}

#[test]
fn a_lead_is_required_on_both_records_and_a_request_without_the_key_answers_invalid_args() {
    let r = rig("a88");
    agents(&r, &["dev"]);
    assert_eq!(code(tsave(&r, &team_req("Core", "", &["dev"]))), ErrorCode::InvalidArgs);
    assert_eq!(code(dsave(&r, &dept_req("Eng", ""))), ErrorCode::InvalidArgs);
    // a request that leaves the key out decodes (the field defaults) and the host refuses it by its own check
    let bare: TeamSave = serde_json::from_value(json!({ "version": 0, "name": "Core", "members": ["dev"] })).unwrap();
    assert_eq!(code(tsave(&r, &bare)), ErrorCode::InvalidArgs);
    let bare: DepartmentSave = serde_json::from_value(json!({ "version": 0, "name": "Eng" })).unwrap();
    assert_eq!(code(dsave(&r, &bare)), ErrorCode::InvalidArgs);
    assert_eq!((team_count(&r), dept_count(&r), group_kinds(&r).len()), (0, 0, 0));
}

// ============================ AC89, AC90: the department link, one agent in several Đội ============================

#[test]
fn a_team_names_an_existing_department_or_none_and_a_named_department_is_not_deleted() {
    let r = rig("a89");
    agents(&r, &["dev"]);
    let gone = tsave(&r, &TeamSave { department: Some("dp-0123456789ab".into()), ..team_req("Lost", "dev", &["dev"]) }).unwrap_err();
    assert_eq!(gone.code, ErrorCode::NotFound);
    assert_eq!(team_count(&r), 0);
    let free = mk_team(&r, "Free", "dev", &["dev"]);
    assert_eq!(free.department, None);
    let d = mk_dept(&r, "Eng", "dev");
    let t = tsave(&r, &TeamSave { department: Some(d.id.clone()), ..team_req("Core", "dev", &["dev"]) }).unwrap();
    assert_eq!(t.department.as_deref(), Some(d.id.as_str()));
    let rows = kinds(&r).len();
    let busy = r.t.department_delete(&del(&d.id, d.version), &r.desk).unwrap_err();
    assert_eq!(busy.code, ErrorCode::Exists);
    assert!(!busy.message.contains("Core") && !busy.message.contains(&t.id), "the text names no Đội: {}", busy.message);
    assert_eq!((kinds(&r).len(), dept_count(&r)), (rows, 1), "nothing was written");
    // once no Đội names it, it goes: a Đội moved away, then one deleted
    let moved = tsave(&r, &TeamSave { department: None, ..as_req(&t) }).unwrap();
    r.t.department_delete(&del(&d.id, d.version), &r.desk).unwrap();
    assert_eq!(dept_count(&r), 0);
    assert_eq!(team_now(&r, &moved.id).department, None);
    let d2 = mk_dept(&r, "Eng 2", "dev");
    let t2 = tsave(&r, &TeamSave { department: Some(d2.id.clone()), ..team_req("Core 2", "dev", &["dev"]) }).unwrap();
    assert_eq!(code(r.t.department_delete(&del(&d2.id, d2.version), &r.desk)), ErrorCode::Exists);
    r.t.team_delete(&del(&t2.id, t2.version), &r.desk).unwrap();
    r.t.department_delete(&del(&d2.id, d2.version), &r.desk).unwrap();
}

#[test]
fn one_agent_is_lead_and_member_of_two_teams_and_lead_of_a_department() {
    let r = rig("a90");
    agents(&r, &["dev", "qa"]);
    let a = mk_team(&r, "A", "dev", &["dev", "qa"]);
    let b = mk_team(&r, "B", "dev", &["dev", "qa"]);
    let d = mk_dept(&r, "Eng", "dev");
    let _also = mk_team(&r, "C", "qa", &["qa"]);
    assert_eq!((a.lead.as_str(), b.lead.as_str(), d.lead.as_str()), ("dev", "dev", "dev"));
    r.t.team_delete(&del(&a.id, a.version), &r.desk).unwrap();
    assert_eq!(team_now(&r, &b.id).members, ["dev", "qa"], "a delete of one leaves the other's membership as it was");
    assert_eq!(dept_now(&r, &d.id).lead, "dev");
}

// ============================ AC91: the check and the write are one transaction ============================

/// Runs `f` between the pre-check of a save and its write.
fn in_the_window(r: &Rig, f: impl Fn(&Tasks, &ItemDecider) + Send + Sync + 'static) {
    let (t, desk) = (r.t.clone(), ItemDecider::raw("desktop", r.desk.id()));
    r.t.teams.set_after_check(Some(Arc::new(move || f(&t, &desk))));
}

fn move_in_window(r: &Rig, id: &str, to: AgentState) {
    let (id, version) = (id.to_string(), current(r, id).version);
    in_the_window(r, move |t, d| {
        t.agent_def_move(&AgentDefMove { role: id.clone(), version, to }, d).unwrap();
    });
}

#[test]
fn a_pause_or_terminate_of_a_new_member_in_the_window_refuses_the_save_and_of_a_kept_member_does_not() {
    let r = rig("a91");
    agents(&r, &["dev", "qa", "n1", "n2", "n3"]);
    let t = mk_team(&r, "Core", "dev", &["dev", "qa"]);
    let add = |id: &str| TeamSave { members: vec!["dev".into(), "qa".into(), id.into()], ..as_req(&t) };
    for (id, to) in [("n1", AgentState::Paused), ("n2", AgentState::Terminated)] {
        move_in_window(&r, id, to);
        let (rows, events_before, before) = (kinds(&r).len(), group_events(&r), dump(&r, "teams"));
        let e = tsave(&r, &add(id)).unwrap_err();
        assert_eq!((e.code, names_item(&e, 3)), (ErrorCode::InvalidArgs, true), "{id}");
        assert_eq!((kinds(&r).len() - 1, group_events(&r), dump(&r, "teams")), (rows, events_before, before), "{id}: no row, no event, the Đội as it was (one row is the move's)");
    }
    // the same moves of a member the record holds and keeps do not refuse the save
    move_in_window(&r, "qa", AgentState::Paused);
    let renamed = tsave(&r, &TeamSave { name: "Core 2".into(), ..as_req(&t) }).unwrap();
    assert_eq!(renamed.version, 2);
    assert_eq!(renamed.states["qa"], MemberState::Paused);
    move_in_window(&r, "dev", AgentState::Terminated);
    assert_eq!(tsave(&r, &TeamSave { description: "x".into(), ..as_req(&renamed) }).unwrap().version, 3, "the lead is kept too");
    // with nothing in the window a stale save is caught by the pre-check, before any key store call (the write's own re-check is the window tests above)
    r.t.teams.set_after_check(None);
    assert_eq!(code(tsave(&r, &add("n3").clone())), ErrorCode::Exists, "an older version: stale, with nothing in the window");
    let latest = team_now(&r, &t.id);
    assert_eq!(tsave(&r, &TeamSave { members: vec!["qa".into(), "n3".into()], lead: "n3".into(), ..as_req(&latest) }).unwrap().members, ["n3", "qa"], "with nothing changed in the window the save passes");
    // a department's new lead, in the window
    let d = mk_dept(&r, "Eng", "n3");
    agent(&r, "n4");
    agent(&r, "n5");
    for (id, to) in [("n4", AgentState::Paused), ("n5", AgentState::Terminated)] {
        move_in_window(&r, id, to);
        let e = dsave(&r, &DepartmentSave { lead: id.into(), ..dept_as_req(&d) }).unwrap_err();
        assert_eq!((e.code, names_item(&e, 1)), (ErrorCode::InvalidArgs, true), "{id}");
        assert_eq!(dept_now(&r, &d.id).lead, "n3", "{id}");
    }
    r.t.teams.set_after_check(None);
}

// ============================ AC92: no cascade, the state is shown ============================

#[test]
fn a_member_paused_then_terminated_leaves_the_team_as_it_was_and_the_list_shows_its_state() {
    let r = rig("a92-member");
    agents(&r, &["dev", "qa", "ops"]);
    let t = mk_team(&r, "Core", "dev", &["dev", "qa", "ops"]);
    let (row, rows, events_before) = (dump(&r, "teams"), kinds(&r).len(), group_events(&r));
    assert_eq!(team_now(&r, &t.id).states.values().filter(|s| **s == MemberState::Available).count(), 3);
    move_to(&r, "qa", AgentState::Paused).unwrap();
    let paused = team_now(&r, &t.id);
    assert_eq!((paused.states["qa"], paused.states["dev"], paused.version, paused.updated_at.clone()), (MemberState::Paused, MemberState::Available, 1, t.updated_at.clone()));
    move_to(&r, "qa", AgentState::Terminated).unwrap();
    assert_eq!(team_now(&r, &t.id).states["qa"], MemberState::Terminated);
    assert_eq!(dump(&r, "teams"), row, "the row is byte-equal");
    assert_eq!((kinds(&r).len() - 2, group_events(&r)), (rows, events_before), "the two moves wrote their own rows; no team row or event");
    assert!(!dump(&r, "teams").contains("paused") && !dump(&r, "teams").contains("terminated"), "the table holds no state");
    // a save that keeps it passes, one that removes it passes, a delete passes
    let kept = tsave(&r, &TeamSave { description: "x".into(), ..as_req(&t) }).unwrap();
    let removed = tsave(&r, &TeamSave { members: vec!["dev".into(), "ops".into()], ..as_req(&kept) }).unwrap();
    assert_eq!(removed.members, ["dev", "ops"]);
    r.t.team_delete(&del(&removed.id, removed.version), &r.desk).unwrap();
}

#[test]
fn a_lead_paused_stays_the_lead_nothing_replaces_it_and_a_new_lead_is_checked() {
    let r = rig("a92-lead");
    agents(&r, &["dev", "qa", "ops"]);
    let t = mk_team(&r, "Core", "dev", &["dev", "qa", "ops"]);
    let row = dump(&r, "teams");
    move_to(&r, "dev", AgentState::Paused).unwrap();
    assert_eq!((dump(&r, "teams"), team_now(&r, &t.id).states["dev"]), (row, MemberState::Paused));
    assert_eq!(team_now(&r, &t.id).lead, "dev", "nothing replaces it");
    let renamed = tsave(&r, &TeamSave { name: "Core 2".into(), ..as_req(&t) }).unwrap();
    assert_eq!(renamed.lead, "dev", "a save that keeps it passes");
    // replacing it names another member as lead, which is checked as a new lead
    agent_in(&r, "gone", "paused");
    let e = tsave(&r, &TeamSave { lead: "gone".into(), members: vec!["dev".into(), "gone".into()], ..as_req(&renamed) }).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs);
    let swapped = tsave(&r, &TeamSave { lead: "qa".into(), ..as_req(&renamed) }).unwrap();
    assert_eq!((swapped.lead.as_str(), swapped.states["dev"]), ("qa", MemberState::Paused));
    r.t.team_delete(&del(&swapped.id, swapped.version), &r.desk).unwrap();
}

#[test]
fn a_department_lead_paused_behaves_the_same_through_the_three_commands() {
    let r = rig("a92-dept");
    agents(&r, &["dev", "qa"]);
    let d = mk_dept(&r, "Eng", "dev");
    let row = dump(&r, "departments");
    move_to(&r, "dev", AgentState::Paused).unwrap();
    assert_eq!((dump(&r, "departments"), dept_now(&r, &d.id).states["dev"]), (row, MemberState::Paused));
    assert_eq!(group_kinds(&r), ["department.saved"], "no row of the pause in the family");
    let renamed = dsave(&r, &DepartmentSave { name: "Eng 2".into(), ..dept_as_req(&d) }).unwrap();
    assert_eq!(renamed.lead, "dev");
    assert_eq!(dsave(&r, &DepartmentSave { lead: "qa".into(), ..dept_as_req(&renamed) }).unwrap().lead, "qa");
    let d2 = mk_dept(&r, "Other", "qa");
    r.t.department_delete(&del(&d2.id, d2.version), &r.desk).unwrap();
}

#[test]
fn a_record_that_is_damaged_is_answered_unreadable_a_missing_one_too_and_a_draft_as_a_draft() {
    let r = rig("a92-states");
    agents(&r, &["dev", "a", "b", "c", "e", "f"]);
    let t = mk_team(&r, "Core", "dev", &["dev", "a", "b", "c", "e", "f"]);
    {
        let c = r.t.store.conn_for_tests();
        c.execute("UPDATE agent_defs SET state = 'sleeping' WHERE role_id = 'a'", []).unwrap();
        c.execute("UPDATE agent_defs SET enforced = 'not json' WHERE role_id = 'b'", []).unwrap();
        c.execute("DELETE FROM agent_defs WHERE role_id = 'c'", []).unwrap();
        c.execute("UPDATE agent_defs SET state = 'draft' WHERE role_id = 'e'", []).unwrap();
    }
    let s = team_now(&r, &t.id).states;
    assert_eq!(
        ["dev", "a", "b", "c", "e", "f"].map(|k| s[k]),
        [MemberState::Available, MemberState::Unreadable, MemberState::Unreadable, MemberState::Unreadable, MemberState::Draft, MemberState::Available],
        "an unknown word, a broken enforced and a missing row are unreadable; a draft is a draft"
    );
    assert_eq!(team_now(&r, &t.id).version, 1);
}

#[test]
fn a_row_with_broken_lists_is_answered_by_id_and_version_deleted_by_its_version_and_rewritten_by_a_change_that_checks_every_id() {
    let r = rig("a92-json");
    agents(&r, &["dev", "qa"]);
    let (a, b, c) = (mk_team(&r, "A", "dev", &["dev"]), mk_team(&r, "B", "dev", &["dev", "qa"]), mk_team(&r, "C", "dev", &["dev", "qa"]));
    let d = dsave(&r, &DepartmentSave { repos: vec![hex32('a')], ..dept_req("Eng", "dev") }).unwrap();
    {
        let x = r.t.store.conn_for_tests();
        x.execute("UPDATE teams SET members = 'not json' WHERE id = ?1", [&b.id]).unwrap();
        x.execute("UPDATE teams SET repos = '{' WHERE id = ?1", [&c.id]).unwrap();
        x.execute("UPDATE departments SET repos = 'nope' WHERE id = ?1", [&d.id]).unwrap();
    }
    let list = r.t.team_list(&r.desk).unwrap();
    assert_eq!(list.teams.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(), [a.id.as_str()], "the others are answered as usual");
    let mut bad: Vec<(String, u32)> = list.unreadable.iter().map(|u| (u.id.clone(), u.version)).collect();
    bad.sort();
    let mut want = vec![(b.id.clone(), 1), (c.id.clone(), 1)];
    want.sort();
    assert_eq!(bad, want);
    let deps = r.t.department_list(&r.desk).unwrap();
    assert_eq!((deps.departments.len(), deps.unreadable.iter().map(|u| u.id.clone()).collect::<Vec<_>>()), (0, vec![d.id.clone()]));
    // a delete reads no list: by its version it goes
    assert_eq!(code(r.t.team_delete(&del(&b.id, 7), &r.desk)), ErrorCode::Exists, "a wrong version still refuses");
    r.t.team_delete(&del(&b.id, 1), &r.desk).unwrap();
    r.t.department_delete(&del(&d.id, 1), &r.desk).unwrap();
    // a change with its version rewrites it; every id of the rewrite counts as new, so a paused agent in it refuses it
    move_to(&r, "qa", AgentState::Paused).unwrap();
    let rewrite = TeamSave { id: c.id.clone(), version: 1, name: "C".into(), description: String::new(), lead: "dev".into(), members: vec!["dev".into(), "qa".into()], repos: vec![], department: None };
    let e = tsave(&r, &rewrite).unwrap_err();
    assert_eq!((e.code, names_item(&e, 2)), (ErrorCode::InvalidArgs, true));
    let ok = tsave(&r, &TeamSave { members: vec!["dev".into()], ..rewrite }).unwrap();
    assert_eq!((ok.version, ok.members.clone()), (2, vec!["dev".to_string()]));
    assert!(r.t.team_list(&r.desk).unwrap().unreadable.is_empty());
}

// ============================ AC114: an unchanged unavailable member does not block a save ============================

#[test]
fn a_kept_paused_or_terminated_member_or_lead_never_blocks_a_save() {
    for (case, word, paused_is_lead) in [("member-paused", "paused", false), ("member-terminated", "terminated", false), ("lead-paused", "paused", true)] {
        let r = rig(&format!("a114-{case}"));
        agents(&r, &["dev", "qa", "ops", "fresh"]);
        let (d1, d2) = (mk_dept(&r, "Eng", "dev"), mk_dept(&r, "Ops", "dev"));
        let victim = if paused_is_lead { "dev" } else { "qa" };
        let made: Vec<Team> = (0..6)
            .map(|i| tsave(&r, &TeamSave { repos: vec![hex32('a')], department: Some(d1.id.clone()), ..team_req(&format!("T{i}"), "dev", &["dev", "qa", "ops"]) }).unwrap())
            .collect();
        move_to(&r, victim, if word == "paused" { AgentState::Paused } else { AgentState::Terminated }).unwrap();
        type Change = Box<dyn Fn(&mut TeamSave)>;
        let changes: Vec<(&str, Change)> = vec![
            ("rename", Box::new(|q| q.name = "Renamed".into())),
            ("description", Box::new(|q| q.description = "an edit".into())),
            ("repo labels", Box::new(move |q| q.repos = vec![hex32('b'), hex32('c')])),
            ("department", Box::new(move |q| q.department = Some(d2.id.clone()))),
            ("removal of another member", Box::new(|q| q.members.retain(|m| m != "ops"))),
            (
                "removal of the paused one",
                if paused_is_lead { Box::new(|q| (q.lead, q.members) = ("qa".into(), vec!["qa".into(), "ops".into()])) } else { Box::new(|q| q.members.retain(|m| m != "qa")) },
            ),
        ];
        for ((label, change), t) in changes.iter().zip(&made) {
            let (rows, evs) = (group_kinds(&r).len(), group_events(&r));
            let mut q = as_req(t);
            change(&mut q);
            let done = tsave(&r, &q).unwrap_or_else(|e| panic!("{case}: {label}: {e:?}"));
            assert_eq!(done.version, t.version + 1, "{case}: {label}");
            assert_eq!((group_kinds(&r).len(), group_events(&r)), (rows + 1, evs + 1), "{case}: {label}: one audit row and one event");
        }
        // a NEW paused member and a lead replaced by a paused agent are refused
        agent_in(&r, "idle", "paused");
        let t = team_now(&r, &made[0].id);
        let e = tsave(&r, &TeamSave { members: [t.members.clone(), vec!["idle".into()]].concat(), ..as_req(&t) }).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "{case}");
        let e = tsave(&r, &TeamSave { lead: "idle".into(), members: vec!["idle".into()], ..as_req(&t) }).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "{case}");
    }
    // a department whose lead is paused: a rename passes, a different paused lead is refused
    let r = rig("a114-dept");
    agents(&r, &["dev", "qa"]);
    let d = mk_dept(&r, "Eng", "dev");
    move_to(&r, "dev", AgentState::Paused).unwrap();
    let renamed = dsave(&r, &DepartmentSave { name: "Eng 2".into(), description: "x".into(), repos: vec![hex32('a')], ..dept_as_req(&d) }).unwrap();
    assert_eq!(renamed.version, 2);
    agent_in(&r, "idle", "paused");
    assert_eq!(code(dsave(&r, &DepartmentSave { lead: "idle".into(), ..dept_as_req(&renamed) })), ErrorCode::InvalidArgs);
    assert_eq!(dsave(&r, &DepartmentSave { lead: "qa".into(), ..dept_as_req(&renamed) }).unwrap().lead, "qa");
}

// ============================ AC93, AC94: a definition and an Đội do not touch each other ============================

/// What a step answered, in a form that holds no Role id: the version, the state, the hash of the limits, and for a refusal its code.
fn shown(x: Result<AgentDef, ErrorBody>) -> String {
    match x {
        Ok(d) => format!("{}|{:?}|{}|{}", d.version, d.state, d.limits_hash, d.notes.memory),
        Err(e) => format!("{:?}", e.code),
    }
}

#[test]
fn a_definition_change_answers_the_same_for_an_agent_in_a_team_and_in_none() {
    let r = rig("a93");
    agents(&r, &["in-team", "alone"]);
    let d = mk_dept(&r, "Eng", "in-team");
    tsave(&r, &TeamSave { department: Some(d.id), ..team_req("Core", "in-team", &["in-team"]) }).unwrap();
    let run = |id: &str| -> Vec<String> {
        let edit = |f: &dyn Fn(&mut AgentDefSave)| {
            let cur = current(&r, id);
            let mut a = AgentDefSave { role: id.into(), version: cur.version, limits: cur.limits, notes: cur.notes };
            f(&mut a);
            r.t.agent_def_save(&a, &r.desk)
        };
        vec![
            shown(move_to(&r, id, AgentState::Paused)),
            shown(move_to(&r, id, AgentState::Available)),
            shown(edit(&|a| a.notes.memory = "m".into())),
            shown(edit(&|a| a.limits.ceiling.allow.push("Edit".into()))),
            shown(move_to(&r, id, AgentState::Available)),
            shown(edit(&|a| a.limits.ceiling.deny.push("Bash".into()))),
            shown(move_to(&r, id, AgentState::Terminated)),
            shown(edit(&|a| a.notes.memory = "again".into())),
            shown(move_to(&r, id, AgentState::Available)),
        ]
    };
    let (a, b) = (run("in-team"), run("alone"));
    assert_eq!(a, b, "the same answers whatever names the agent");
    assert!(a.iter().any(|x| x.contains("Paused")) && a.iter().any(|x| x == "InvalidArgs"), "{a:?}");
    let rows = |id: &str| r.t.store.audit_rows().unwrap().into_iter().filter(|x| x.target_id == id).map(|x| (x.kind, x.rev_before, x.rev_after)).collect::<Vec<_>>();
    assert_eq!(rows("in-team"), rows("alone"), "and the same audit rows");
    assert_eq!(group_kinds(&r), ["department.saved", "team.saved"], "none of it wrote a row of the family");
}

#[test]
fn team_and_department_writes_change_nothing_outside_their_tables_the_audit_and_the_log() {
    let r = rig("a94");
    agents(&r, &["dev", "qa", "ops"]);
    let stage = Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "S".into(), arrangement: Arrangement::Sequence, mode: StageMode::Manual, steps: vec![WorkflowStep { retry: None, id: "a".into(), role: "dev".into(), task: "by hand".into() }], fix_loop: None, gate: String::new(), push: false };
    let w = r.t.workflow_save(&Workflow { id: "wf-a".into(), name: "Flow".into(), description: String::new(), stages: vec![stage], builtin: None }).unwrap();
    {
        let c = r.t.store.conn_for_tests();
        c.execute("INSERT INTO host_monitors (id, body, created_at) VALUES ('mon-1', '{\"ruleHash\":\"h\",\"ruleContent\":\"c\"}', 'x')", []).unwrap();
        c.execute("INSERT INTO column_rules (id, repo, status, body, rule_hash, rule_content, created_at, updated_at) VALUES ('cr-1', '/r', 'doing', '{}', 'h', 'c', 'x', 'x')", []).unwrap();
    }
    let roles = r.t.store.wf_roles().unwrap();
    let hash = || r.t.content_now(&w, &roles);
    let defs = || r.t.agent_def_list(&r.desk).unwrap();
    let (tables_before, defs_before, hash_before) = (outside(&r).into_iter().filter(|(t, _)| !t.starts_with("audit")).collect::<Vec<_>>(), defs(), hash());
    let agent_events = || r.log.tail(0, 5000).into_iter().filter(|e| e["type"].as_str().is_some_and(|t| t.starts_with("agent_def.") || t.starts_with("rule."))).count();
    let events_before = agent_events();
    // four changes of membership, a department and a delete of each
    let d = mk_dept(&r, "Eng", "dev");
    let t = tsave(&r, &TeamSave { department: Some(d.id.clone()), ..team_req("Core", "dev", &["dev", "qa"]) }).unwrap();
    let t2 = tsave(&r, &TeamSave { members: vec!["dev".into(), "qa".into(), "ops".into()], ..as_req(&t) }).unwrap();
    let t3 = tsave(&r, &TeamSave { members: vec!["dev".into()], lead: "dev".into(), department: None, ..as_req(&t2) }).unwrap();
    dsave(&r, &DepartmentSave { lead: "qa".into(), ..dept_as_req(&d) }).unwrap();
    r.t.team_delete(&del(&t3.id, t3.version), &r.desk).unwrap();
    let d2 = dept_now(&r, &d.id);
    r.t.department_delete(&del(&d2.id, d2.version), &r.desk).unwrap();
    assert_eq!(group_kinds(&r).len(), 7, "every change wrote its row");
    let tables_after: Vec<(String, String)> = outside(&r).into_iter().filter(|(t, _)| !t.starts_with("audit")).collect();
    assert_eq!(tables_after, tables_before, "every other table is byte-equal");
    assert_eq!((defs(), hash(), agent_events()), (defs_before, hash_before, events_before), "each definition, the hash of a rule that uses a member's Role, and no definition or rule event");
    let void: String = r.t.store.conn_for_tests().query_row("SELECT COALESCE(fence_void, 'none') FROM column_rules WHERE id = 'cr-1'", [], |x| x.get(0)).unwrap();
    assert_eq!(void, "none", "the rule is not void");
    assert_eq!(r.t.store.wf_roles().unwrap(), roles);
}

// ============================ AC95, AC96: version, delete ============================

#[test]
fn a_save_or_a_delete_with_another_version_is_refused_with_exists_even_with_equal_content() {
    let r = rig("a95");
    agents(&r, &["dev"]);
    let t = mk_team(&r, "Core", "dev", &["dev"]);
    let d = mk_dept(&r, "Eng", "dev");
    for wrong in [0u32, 2, 9] {
        let rows = kinds(&r).len();
        let team_wrong = TeamSave { version: wrong, id: t.id.clone(), ..as_req(&t) };
        let dept_wrong = DepartmentSave { version: wrong, id: d.id.clone(), ..dept_as_req(&d) };
        if wrong == 0 {
            assert_eq!(code(tsave(&r, &team_wrong)), ErrorCode::InvalidArgs, "an id with version 0 is the wrong pair");
            continue;
        }
        assert_eq!(code(tsave(&r, &team_wrong)), ErrorCode::Exists, "equal content, version {wrong}");
        assert_eq!(code(dsave(&r, &dept_wrong)), ErrorCode::Exists);
        assert_eq!(code(r.t.team_delete(&del(&t.id, wrong), &r.desk)), ErrorCode::Exists);
        assert_eq!(code(r.t.department_delete(&del(&d.id, wrong), &r.desk)), ErrorCode::Exists);
        assert_eq!((kinds(&r).len(), team_count(&r), dept_count(&r)), (rows, 1, 1), "nothing was written");
    }
    // a change made in between by another save
    let first = tsave(&r, &TeamSave { name: "Core 2".into(), ..as_req(&t) }).unwrap();
    assert_eq!(first.version, 2, "the version rises by exactly one");
    assert_eq!(code(tsave(&r, &TeamSave { description: "late".into(), ..as_req(&t) })), ErrorCode::Exists);
    assert_eq!(team_now(&r, &t.id).description, "", "the late save changed nothing");
    let first = dsave(&r, &DepartmentSave { name: "Eng 2".into(), ..dept_as_req(&d) }).unwrap();
    assert_eq!(first.version, 2);
    assert_eq!(code(dsave(&r, &DepartmentSave { description: "late".into(), ..dept_as_req(&d) })), ErrorCode::Exists);
}

#[test]
fn a_delete_removes_the_record_and_n_creates_and_a_delete_give_distinct_ids() {
    let r = rig("a96");
    agents(&r, &["dev", "qa", "ok"]);
    let d = mk_dept(&r, "Eng", "dev");
    let t = tsave(&r, &TeamSave { department: Some(d.id.clone()), ..team_req("Core", "dev", &["dev", "qa"]) }).unwrap();
    move_to(&r, "dev", AgentState::Paused).unwrap();
    move_to(&r, "qa", AgentState::Terminated).unwrap();
    // an Đội goes whatever its members, its lead or its department
    r.t.team_delete(&del(&t.id, t.version), &r.desk).unwrap();
    assert_eq!(team_count(&r), 0);
    assert_eq!(group_kinds(&r), ["department.saved", "team.saved", "team.deleted"]);
    assert_eq!(events(&r, "team.deleted").len(), 1);
    assert_eq!(code(tsave(&r, &TeamSave { name: "again".into(), lead: "ok".into(), members: vec!["ok".into()], department: None, ..as_req(&t) })), ErrorCode::NotFound, "a save of a deleted id");
    assert_eq!(code(r.t.team_delete(&del(&t.id, t.version), &r.desk)), ErrorCode::NotFound, "a second delete");
    r.t.department_delete(&del(&d.id, d.version), &r.desk).unwrap();
    assert_eq!(code(dsave(&r, &DepartmentSave { name: "again".into(), lead: "ok".into(), ..dept_as_req(&d) })), ErrorCode::NotFound);
    assert_eq!(code(r.t.department_delete(&del(&d.id, d.version), &r.desk)), ErrorCode::NotFound);
    assert_eq!(events(&r, "department.deleted").len(), 1);
    // ids: three rounds of creates, each emptied, and no id is seen twice
    let mut seen = std::collections::HashSet::new();
    for round in 0..3 {
        let mut made = vec![];
        for i in 0..20 {
            made.push(mk_team(&r, &format!("R{round}-{i}"), "ok", &["ok"]));
        }
        for i in 0..10 {
            let dep = mk_dept(&r, &format!("D{round}-{i}"), "ok");
            assert!(seen.insert(dep.id.clone()), "{}", dep.id);
            r.t.department_delete(&del(&dep.id, dep.version), &r.desk).unwrap();
        }
        for t in made {
            assert!(seen.insert(t.id.clone()), "{}", t.id);
            r.t.team_delete(&del(&t.id, t.version), &r.desk).unwrap();
        }
    }
    assert_eq!(seen.len(), 90);
}

// ============================ AC98: only the proven Desktop reads or changes them ============================

#[test]
fn every_decider_but_the_proven_desktop_is_refused_by_the_six_commands_and_nothing_is_written() {
    let r = rig("a98");
    agents(&r, &["dev", "qa"]);
    let (t, d) = (mk_team(&r, "Core", "dev", &["dev"]), mk_dept(&r, "Eng", "dev"));
    // a key that waits for the owner's word is not accepted now
    let waiting = {
        let k = crate::host_proto::proof::DesktopKey::ensure(&r.d, "waiting").unwrap();
        let p = DesktopProve { public_key: k.public(), signature: k.sign("n"), label: "w".into() };
        assert_eq!(crate::host::desktops::prove(&r.d, "n", &p), Ok(false));
        ItemDecider::from_proven_key(&k.public())
    };
    // a key that was accepted and then removed
    let removed = {
        let k = crate::host_proto::proof::DesktopKey::ensure(&r.d, "gone").unwrap();
        let p = DesktopProve { public_key: k.public(), signature: k.sign("n"), label: "g".into() };
        assert_eq!(crate::host::desktops::prove(&r.d, "n", &p), Ok(false));
        crate::host::desktops::accept(&r.d, &k.public()).unwrap();
        let by = ItemDecider::from_proven_key(&k.public());
        crate::host::desktops::remove(&r.d, &k.public()).unwrap();
        by
    };
    let deciders = vec![
        ItemDecider::raw("rule:r1", "r1"),
        ItemDecider::raw("extension:e1", "e1"),
        ItemDecider::raw("discord", "discord"),
        ItemDecider::raw("api:tok", "tok"),
        ItemDecider::raw("plan:p1", "p1"),
        ItemDecider::raw("engine", "engine"),
        ItemDecider::raw("monitor:m1", "m1"),
        ItemDecider::raw("reconcile", "host"),
        ItemDecider::raw("phone:p1", "p1"),
        ItemDecider::raw("", ""),
        ItemDecider::raw("dev", "dev"),
        ItemDecider::raw("agent:dev", "dev"),
        ItemDecider::raw("lead:dev", "dev"),
        ItemDecider::raw("agent:qa", "qa"),
        ItemDecider::raw("desktop", "dev"),
        ItemDecider::raw("desktop", ""),
        waiting,
        removed,
    ];
    let (rows, teams, depts, evs) = (kinds(&r).len(), dump(&r, "teams"), dump(&r, "departments"), group_events(&r));
    for by in &deciders {
        let all: Vec<(&str, Result<(), ErrorBody>)> = vec![
            ("team.list", r.t.team_list(by).map(|_| ())),
            ("team.save", r.t.team_save(&team_req("New", "dev", &["dev"]), by).map(|_| ())),
            ("team.save a change", r.t.team_save(&TeamSave { description: "x".into(), ..as_req(&t) }, by).map(|_| ())),
            ("team.delete", r.t.team_delete(&del(&t.id, t.version), by)),
            ("department.list", r.t.department_list(by).map(|_| ())),
            ("department.save", r.t.department_save(&dept_req("New", "dev"), by).map(|_| ())),
            ("department.save a change", r.t.department_save(&DepartmentSave { description: "x".into(), ..dept_as_req(&d) }, by).map(|_| ())),
            ("department.delete", r.t.department_delete(&del(&d.id, d.version), by)),
        ];
        for (name, got) in all {
            assert_eq!(got.unwrap_err().code, ErrorCode::Forbidden, "{name} by {} / {}", by.by(), by.id());
        }
    }
    assert_eq!((kinds(&r).len(), dump(&r, "teams"), dump(&r, "departments"), group_events(&r)), (rows, teams, depts, evs), "nothing was written");
    // the proven Desktop passes all six
    assert!(r.t.team_list(&r.desk).is_ok() && r.t.department_list(&r.desk).is_ok());
}

// ============================ AC102, AC103: events and audit ============================

#[test]
fn each_change_writes_one_event_with_its_id_version_decider_and_department_and_a_no_op_writes_none() {
    let r = rig("a102");
    agents(&r, &["dev"]);
    let id = r.desk.id().to_string();
    let d = mk_dept(&r, "Eng", "dev");
    assert_eq!(events(&r, "department.saved").iter().map(|e| e["data"].clone()).collect::<Vec<_>>(), [json!({ "department": d.id, "version": 1, "decider": id })]);
    let t = tsave(&r, &TeamSave { department: Some(d.id.clone()), ..team_req("Core", "dev", &["dev"]) }).unwrap();
    let loose = mk_team(&r, "Loose", "dev", &["dev"]);
    let saved: Vec<Value> = events(&r, "team.saved").iter().map(|e| e["data"].clone()).collect();
    assert_eq!(saved, [json!({ "team": t.id, "version": 1, "decider": id, "department": d.id }), json!({ "team": loose.id, "version": 1, "decider": id })], "the department only when set");
    let n = group_events(&r);
    // a no-op, a refused request and a stale one write none
    tsave(&r, &as_req(&t)).unwrap();
    dsave(&r, &dept_as_req(&d)).unwrap();
    let _ = tsave(&r, &TeamSave { name: String::new(), ..as_req(&t) });
    let _ = tsave(&r, &TeamSave { version: 9, ..as_req(&t) });
    assert_eq!(group_events(&r), n);
    let again = tsave(&r, &TeamSave { description: "x".into(), ..as_req(&t) }).unwrap();
    assert_eq!(events(&r, "team.saved")[2]["data"], json!({ "team": t.id, "version": 2, "decider": id, "department": d.id }));
    // a delete carries the department the deleted row had, a department's delete does not need one
    r.t.team_delete(&del(&again.id, again.version), &r.desk).unwrap();
    r.t.team_delete(&del(&loose.id, loose.version), &r.desk).unwrap();
    let gone: Vec<Value> = events(&r, "team.deleted").iter().map(|e| e["data"].clone()).collect();
    assert_eq!(gone, [json!({ "team": t.id, "version": 2, "decider": id, "department": d.id }), json!({ "team": loose.id, "version": 1, "decider": id })]);
    r.t.department_delete(&del(&d.id, d.version), &r.desk).unwrap();
    assert_eq!(events(&r, "department.deleted").iter().map(|e| e["data"].clone()).collect::<Vec<_>>(), [json!({ "department": d.id, "version": 1, "decider": id })]);
    assert_eq!(group_events(&r), 7);
}

#[test]
fn a_change_proved_with_key_b_holds_the_fingerprint_of_b() {
    let r = rig("a102-b");
    agents(&r, &["dev"]);
    let b = second_desktop(&r);
    assert_ne!(b.id(), r.desk.id());
    let t = r.t.team_save(&team_req("Core", "dev", &["dev"]), &b).unwrap();
    let d = r.t.department_save(&dept_req("Eng", "dev"), &b).unwrap();
    assert_eq!(events(&r, "team.saved")[0]["data"]["decider"], b.id());
    assert_eq!(events(&r, "department.saved")[0]["data"]["decider"], b.id());
    r.t.team_delete(&del(&t.id, t.version), &b).unwrap();
    assert_eq!(events(&r, "team.deleted")[0]["data"]["decider"], b.id());
    r.t.department_delete(&del(&d.id, d.version), &b).unwrap();
    assert_eq!(events(&r, "department.deleted")[0]["data"]["decider"], b.id());
    let rows = r.t.store.audit_rows().unwrap();
    assert!(rows.iter().filter(|x| x.kind.starts_with("team.") || x.kind.starts_with("department.")).all(|x| x.decider_id.as_deref() == Some(b.id())));
}

#[test]
fn each_write_has_its_audit_row_in_its_transaction_a_failed_audit_changes_nothing_and_an_unusable_key_still_writes() {
    let r = rig("a103");
    agents(&r, &["dev", "qa"]);
    let rows = |r: &Rig| -> Vec<crate::host::audit::Row> { r.t.store.audit_rows().unwrap().into_iter().filter(|x| x.kind.starts_with("team.") || x.kind.starts_with("department.")).collect() };
    let d = mk_dept(&r, "Eng", "dev");
    let t = tsave(&r, &TeamSave { department: Some(d.id.clone()), ..team_req("Core", "dev", &["dev"]) }).unwrap();
    let t2 = tsave(&r, &TeamSave { members: vec!["dev".into(), "qa".into()], ..as_req(&t) }).unwrap();
    r.t.team_delete(&del(&t2.id, t2.version), &r.desk).unwrap();
    let d2 = dsave(&r, &DepartmentSave { description: "x".into(), ..dept_as_req(&d) }).unwrap();
    r.t.department_delete(&del(&d2.id, d2.version), &r.desk).unwrap();
    let got = rows(&r);
    let shape = |x: &crate::host::audit::Row| (x.kind.clone(), x.actor.clone(), x.decider_id.clone().unwrap_or_default(), x.target_kind.clone(), x.target_id.clone(), x.rev_before, x.rev_after, x.outcome.as_ref().map(|h| h.len()), x.keyed);
    let (me, ) = (r.desk.id().to_string(), );
    assert_eq!(
        got.iter().map(shape).collect::<Vec<_>>(),
        [
            ("department.saved".to_string(), "desktop".to_string(), me.clone(), "department".to_string(), d.id.clone(), None, Some(1), Some(64), true),
            ("team.saved".into(), "desktop".into(), me.clone(), "team".into(), t.id.clone(), None, Some(1), Some(64), true),
            ("team.saved".into(), "desktop".into(), me.clone(), "team".into(), t.id.clone(), Some(1), Some(2), Some(64), true),
            ("team.deleted".into(), "desktop".into(), me.clone(), "team".into(), t.id.clone(), Some(2), None, Some(64), true),
            ("department.saved".into(), "desktop".into(), me.clone(), "department".into(), d.id.clone(), Some(1), Some(2), Some(64), true),
            ("department.deleted".into(), "desktop".into(), me.clone(), "department".into(), d.id.clone(), Some(2), None, Some(64), true),
        ]
    );
    assert_ne!(got[1].outcome, got[2].outcome, "the hash follows the content");
    assert_eq!(got[2].outcome, got[3].outcome, "a delete holds the hash of the content it removed");
    assert_eq!(got[4].outcome, got[5].outcome);
    assert_eq!(r.t.audit_verify("desktop").unwrap().status, crate::host_proto::audit::AuditStatus::Ok, "chained and verifies");
    // the audit row fails: the record does not change, for a create, a change and a delete
    agent(&r, "ops");
    let t3 = mk_team(&r, "Three", "ops", &["ops"]);
    let d3 = mk_dept(&r, "Three", "ops");
    let before = (dump(&r, "teams"), dump(&r, "departments"), rows(&r).len());
    r.t.store.fail_audit_for_tests(true);
    assert!(tsave(&r, &team_req("Fail", "ops", &["ops"])).is_err());
    assert!(tsave(&r, &TeamSave { description: "x".into(), ..as_req(&t3) }).is_err());
    assert!(r.t.team_delete(&del(&t3.id, t3.version), &r.desk).is_err());
    assert!(dsave(&r, &dept_req("Fail", "ops")).is_err());
    assert!(dsave(&r, &DepartmentSave { description: "x".into(), ..dept_as_req(&d3) }).is_err());
    assert!(r.t.department_delete(&del(&d3.id, d3.version), &r.desk).is_err());
    r.t.store.fail_audit_for_tests(false);
    assert_eq!((dump(&r, "teams"), dump(&r, "departments"), rows(&r).len()), before, "the records are as they were");
    // an unusable key: every change succeeds and its row is unchained, for no change here opens power
    let n = restarted(&r);
    n.keys.answer(KeyMode::Locked);
    let first = rows(&n).len();
    let t4 = mk_team(&n, "Four", "ops", &["ops"]);
    let t4b = tsave(&n, &TeamSave { description: "x".into(), ..as_req(&t4) }).unwrap();
    n.t.team_delete(&del(&t4b.id, t4b.version), &n.desk).unwrap();
    let d4 = mk_dept(&n, "Four", "ops");
    n.t.department_delete(&del(&d4.id, d4.version), &n.desk).unwrap();
    let after = rows(&n);
    assert_eq!(after.len(), first + 5);
    assert!(after[first..].iter().all(|x| !x.keyed), "unchained rows: {:?}", after[first..].iter().map(|x| (&x.kind, x.keyed)).collect::<Vec<_>>());
    // a host with no key store writes unchained rows too, and refuses nothing
    let m = rig("a103-none");
    m.t.audit_source_for_tests(KeySource::NoStore);
    agent(&m, "dev");
    let t5 = mk_team(&m, "Five", "dev", &["dev"]);
    m.t.team_delete(&del(&t5.id, t5.version), &m.desk).unwrap();
    let none = rows(&m);
    assert_eq!((none.len(), none.iter().all(|x| x.key_id.as_deref() == Some("none"))), (2, true));
}

// ============================ AC104: no text outside the answers ============================

/// Every file the host wrote in its data folder as text, but the store (read by SQL in `dump`).
fn event_files(r: &Rig) -> String {
    fn walk(dir: &std::path::Path, out: &mut String) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for f in rd.flatten() {
            let p = f.path();
            if p.is_dir() {
                walk(&p, out);
            } else if !f.file_name().to_string_lossy().starts_with("host.db") {
                out.push_str(&String::from_utf8_lossy(&std::fs::read(&p).unwrap_or_default()));
            }
        }
    }
    let mut out = String::new();
    walk(&r.d, &mut out);
    assert!(r.d.join("events").exists(), "the log folder is there, so the scan read something");
    out
}

#[test]
fn a_canary_in_a_name_a_description_and_a_repo_is_only_in_the_list_and_save_answers() {
    let r = rig("a104");
    agents(&r, &["dev"]);
    let (name, desc, repo) = ("CANARY-NAME-7731", "CANARY-DESC-7731", "ca11ab1e".repeat(4));
    assert_eq!(repo.len(), 32);
    let q = TeamSave { description: desc.into(), repos: vec![repo.clone()], ..team_req(name, "dev", &["dev"]) };
    let dq = DepartmentSave { description: desc.into(), repos: vec![repo.clone()], ..dept_req(name, "dev") };
    let (t, d) = (tsave(&r, &q).unwrap(), dsave(&r, &dq).unwrap());
    let answers = [serde_json::to_string(&t).unwrap(), serde_json::to_string(&d).unwrap(), serde_json::to_string(&r.t.team_list(&r.desk).unwrap()).unwrap(), serde_json::to_string(&r.t.department_list(&r.desk).unwrap()).unwrap()];
    for a in &answers {
        assert!(a.contains(name) && a.contains(desc) && a.contains(&repo), "the answers carry them: {a}");
    }
    // every refusal the canary can be in
    let mut texts = vec![];
    texts.push(tsave(&r, &q).unwrap_err().message);
    texts.push(tsave(&r, &TeamSave { name: "x".into(), repos: vec![format!("{repo}CANARY-NAME-7731")], ..q.clone() }).unwrap_err().message);
    texts.push(tsave(&r, &TeamSave { version: 5, id: t.id.clone(), ..q.clone() }).unwrap_err().message);
    texts.push(tsave(&r, &TeamSave { lead: "ghost".into(), members: vec!["ghost".into()], name: format!("{name}-2"), ..q.clone() }).unwrap_err().message);
    texts.push(dsave(&r, &dq).unwrap_err().message);
    texts.push(dsave(&r, &DepartmentSave { version: 5, id: d.id.clone(), ..dq.clone() }).unwrap_err().message);
    texts.push(r.t.team_delete(&del(&t.id, 9), &r.desk).unwrap_err().message);
    let held = tsave(&r, &TeamSave { department: Some(d.id.clone()), id: t.id.clone(), version: t.version, ..q.clone() }).unwrap();
    texts.push(r.t.department_delete(&del(&d.id, d.version), &r.desk).unwrap_err().message);
    for text in &texts {
        assert!(!text.contains("CANARY") && !text.contains(&repo), "{text}");
    }
    r.t.team_delete(&del(&held.id, held.version), &r.desk).unwrap();
    r.t.department_delete(&del(&d.id, d.version), &r.desk).unwrap();
    // the log and every table but the two, by SQL, and the events: nowhere. (the two tables are empty again, so look while they hold it)
    let t = tsave(&r, &q).unwrap();
    let d = dsave(&r, &dq).unwrap();
    let mut elsewhere = event_files(&r);
    for (table, text) in outside(&r) {
        elsewhere.push_str(&format!("\n{table}\n{text}"));
    }
    elsewhere.push_str(&dump(&r, "audit_log"));
    for what in [name, desc, repo.as_str()] {
        assert!(!elsewhere.contains(what), "{what} is outside the two tables, the answers and the lists");
    }
    assert!(dump(&r, "teams").contains(name) && dump(&r, "departments").contains(desc), "it is in the records");
    assert!(!t.id.is_empty() && !d.id.is_empty());
}

// ============================ AC113: no named id loses its record ============================

fn flow(r: &Rig, id: &str, role: &str) -> Workflow {
    let stage = Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "S".into(), arrangement: Arrangement::Sequence, mode: StageMode::Manual, steps: vec![WorkflowStep { retry: None, id: "a".into(), role: role.into(), task: "by hand".into() }], fix_loop: None, gate: String::new(), push: false };
    r.t.workflow_save(&Workflow { id: id.into(), name: format!("Flow {id}"), description: String::new(), stages: vec![stage], builtin: None }).unwrap()
}

/// Every id a team or a department names has a row in the records of agents.
fn every_named_id_has_a_row(r: &Rig) -> Vec<String> {
    let mut ids: Vec<String> = r.t.team_list(&r.desk).unwrap().teams.iter().flat_map(|t| t.members.iter().chain(std::iter::once(&t.lead)).cloned().collect::<Vec<_>>()).collect();
    ids.extend(r.t.department_list(&r.desk).unwrap().departments.iter().map(|d| d.lead.clone()));
    ids.sort();
    ids.dedup();
    let have: Vec<String> = r.t.store.agent_reads(&ids).unwrap().into_iter().map(|x| x.role).collect();
    for id in &ids {
        assert!(have.contains(id), "{id} lost its record");
    }
    ids
}

#[test]
fn no_path_but_sql_corruption_takes_the_record_of_a_named_id() {
    let r = rig("a113");
    agents(&r, &["live", "idle", "gone", "bad", "back"]);
    agent_in(&r, "plain-draft", "draft");
    agent_in(&r, "plain-conf", "configured");
    let t = mk_team(&r, "Core", "live", &["live", "idle", "gone", "bad", "back"]);
    let d = mk_dept(&r, "Eng", "live");
    move_to(&r, "idle", AgentState::Paused).unwrap();
    move_to(&r, "gone", AgentState::Terminated).unwrap();
    move_to(&r, "back", AgentState::Terminated).unwrap();
    // a draft and a configured agent can never be named, so their Roles may go with their records
    assert_eq!(code(tsave(&r, &TeamSave { members: vec!["live".into(), "plain-draft".into()], ..as_req(&team_now(&r, &t.id)) })), ErrorCode::InvalidArgs);
    r.t.role_delete_by("plain-draft", Some(&r.desk)).unwrap();
    r.t.role_delete_by("plain-conf", Some(&r.desk)).unwrap();
    // role.delete in the other states: refused for available and paused, a tombstone for terminated
    assert_eq!(code(r.t.role_delete_by("live", Some(&r.desk))), ErrorCode::InvalidArgs);
    assert_eq!(code(r.t.role_delete_by("idle", Some(&r.desk))), ErrorCode::InvalidArgs);
    r.t.role_delete_by("gone", Some(&r.desk)).unwrap();
    assert!(r.t.store.wf_role_get("gone").unwrap().is_none(), "the Role went");
    assert_eq!(current(&r, "gone").state, AgentState::Terminated, "the record stays, a tombstone in force");
    let listed = team_now(&r, &t.id);
    assert_eq!((listed.members.contains(&"gone".to_string()), listed.states["gone"], listed.states["idle"]), (true, MemberState::Terminated, MemberState::Paused));
    every_named_id_has_a_row(&r);
    // an import that carries a Role under a named id comes in under another id, and the record is as it was
    let wf = flow(&r, "wf-a", "live");
    let evil = Role { id: "live".into(), name: "Live".into(), instruction: "EVIL".into(), ..Default::default() };
    r.t.workflow_import(&WorkflowBundle { version: SCHEMA_VERSION, workflow: Workflow { id: "wf-b".into(), name: "Other".into(), ..wf }, roles: vec![evil] }).unwrap();
    assert_eq!(r.t.store.wf_role_get("live").unwrap().unwrap().instruction, "You build.");
    // an extension write brings a Role back under a tombstoned id: the record stays what it was
    let ext: Extension = serde_json::from_value(json!({ "id": "ext-1", "name": "E", "version": "1", "description": "", "source": "s", "permissions": { "level": "read" }, "workflows": [], "roles": ["gone"], "installedAt": "2026-12-15T00:00:00Z" })).unwrap();
    let back = Role { id: "gone".into(), name: "Gone".into(), instruction: "from the extension".into(), ..Default::default() };
    r.t.store.ext_apply("ext-1", Some((&ext, None)), &[], &[], &[back], &[]).unwrap();
    r.t.store.ext_apply("ext-1", None, &[], &["gone".to_string()], &[], &[]).unwrap();
    assert_eq!(current(&r, "gone").state, AgentState::Terminated);
    // the seal of a record whose JSON is broken and whose state column is not a draft: a tombstone, not a removal
    r.t.store.conn_for_tests().execute("UPDATE agent_defs SET enforced = 'not json' WHERE role_id = 'bad'", []).unwrap();
    assert_eq!(team_now(&r, &t.id).states["bad"], MemberState::Unreadable);
    r.t.agent_def_move(&AgentDefMove { role: "bad".into(), version: current_version(&r, "bad"), to: AgentState::Terminated }, &r.desk).unwrap();
    assert_eq!(team_now(&r, &t.id).states["bad"], MemberState::Terminated, "sealed to a tombstone: it reads again");
    r.t.role_delete_by("bad", Some(&r.desk)).unwrap();
    assert_eq!(current(&r, "bad").state, AgentState::Terminated);
    // the tombstone cap: the delete of one more is refused, the Role and the record stay
    let ids: Vec<String> = (0..crate::host::store::TOMBSTONES_MAX + 1).map(|i| format!("tb{i:02}")).collect();
    for id in &ids {
        agent(&r, id);
    }
    for chunk in ids.chunks(TEAM_MEMBERS_MAX) {
        tsave(&r, &TeamSave { members: chunk.to_vec(), ..team_req(&format!("Cap {}", chunk[0]), &chunk[0], &[]) }).unwrap();
    }
    for id in &ids {
        move_to(&r, id, AgentState::Terminated).unwrap();
    }
    let kept = r.t.store.agent_reads(&["gone".to_string(), "bad".to_string(), "back".to_string()]).unwrap().len();
    assert_eq!(kept, 3);
    let mut refused = 0;
    for id in &ids {
        match r.t.role_delete_by(id, Some(&r.desk)) {
            Ok(()) => {}
            Err(e) => {
                assert_eq!(e.code, ErrorCode::InvalidArgs);
                assert!(r.t.store.wf_role_get(id).unwrap().is_some(), "the Role stays");
                refused += 1;
            }
        }
    }
    assert!(refused >= 1, "the cap refused a delete");
    let named = every_named_id_has_a_row(&r);
    assert!(named.len() == 5 + crate::host::store::TOMBSTONES_MAX + 1, "every named id still has its record: {}", named.len());
    assert_eq!(dept_now(&r, &d.id).lead, "live");
    // `back` is still named, a Role of it never went
    assert_eq!(team_now(&r, &t.id).states["back"], MemberState::Terminated);
}

fn current_version(r: &Rig, id: &str) -> u32 {
    r.t.store.agent_def_get(id).unwrap().unwrap().version
}

#[test]
fn a_record_corrupted_to_draft_is_sealed_leaves_with_its_role_is_listed_unreadable_a_save_keeping_it_passes_and_adding_it_is_not_found() {
    let r = rig("a113-exception");
    agents(&r, &["live", "odd"]);
    let t = mk_team(&r, "Core", "live", &["live", "odd"]);
    // SQL only: the state column says draft and the JSON is broken
    r.t.store.conn_for_tests().execute("UPDATE agent_defs SET state = 'draft', enforced = 'not json' WHERE role_id = 'odd'", []).unwrap();
    r.t.agent_def_move(&AgentDefMove { role: "odd".into(), version: current_version(&r, "odd"), to: AgentState::Terminated }, &r.desk).unwrap();
    assert_eq!(r.t.store.agent_def_get("odd").unwrap().unwrap().state, "draft", "sealed back to a draft (AC61)");
    r.t.role_delete_by("odd", Some(&r.desk)).unwrap();
    assert!(r.t.store.agent_def_get("odd").unwrap().is_none(), "its Role took it along: the one named exception");
    assert_eq!(team_now(&r, &t.id).states["odd"], MemberState::Unreadable, "listed as unreadable");
    // a save that keeps it is not refused for it; one that adds it as new answers not found
    let kept = tsave(&r, &TeamSave { description: "x".into(), ..as_req(&t) }).unwrap();
    assert_eq!(kept.version, 2);
    role(&r, "other", "x");
    agent(&r, "other");
    let _ = tsave(&r, &TeamSave { members: vec!["live".into(), "other".into()], ..as_req(&kept) }).unwrap();
    let again = team_now(&r, &t.id);
    let e = tsave(&r, &TeamSave { members: vec!["live".into(), "odd".into()], ..as_req(&again) }).unwrap_err();
    assert_eq!((e.code, names_item(&e, 2)), (ErrorCode::NotFound, true));
}

// ============================ the follow-ups of the wire types (A1) ============================

#[test]
fn the_agent_id_shape_of_the_wire_types_agrees_with_the_workflow_plain_id() {
    let long = |n: usize| "a".repeat(n);
    let ids: Vec<String> = ["", "-", "_", "a-b_c9", "A", "9", "a.b", "a b", "a/b", "é", "a\u{0}b", "a:b", "a\n"].iter().map(|s| s.to_string()).chain([long(63), long(64), long(65), long(200)]).collect();
    for id in &ids {
        let want = crate::host::workflow::plain_id(id);
        let as_member = TeamSave { lead: "dev".into(), members: vec!["dev".into(), id.clone()], ..team_req("n", "dev", &[]) };
        assert_eq!(as_member.shape().is_ok(), want, "member {id:?}");
        if !id.is_empty() {
            let as_lead = TeamSave { lead: id.clone(), members: vec![id.clone()], ..team_req("n", "dev", &[]) };
            assert_eq!(as_lead.shape().is_ok(), want, "lead {id:?}");
            let head = DepartmentSave { lead: id.clone(), ..dept_req("n", "dev") };
            assert_eq!(head.shape().is_ok(), want, "department lead {id:?}");
        }
    }
    assert_eq!((TEAM_ID_MAX, crate::host::workflow::plain_id(&long(TEAM_ID_MAX)), crate::host::workflow::plain_id(&long(TEAM_ID_MAX + 1))), (64, true, false));
}

#[test]
fn a_name_refuses_every_control_character_and_every_character_of_the_hosts_format_set_and_no_other() {
    let ok = team_req("n", "dev", &["dev"]);
    let mut refused = 0;
    for c in (0..=0x10FFFFu32).filter_map(char::from_u32) {
        let expect = c.is_control() || crate::host::steprun::is_format(c);
        let got = TeamSave { name: format!("a{c}b"), ..ok.clone() }.shape();
        assert_eq!(got.is_err(), expect, "U+{:04X}", c as u32);
        if expect {
            assert_eq!(got, Err(TeamShape::Control(TeamField::Name)), "U+{:04X}", c as u32);
            refused += 1;
        }
    }
    assert!(refused > 60, "{refused}");
}

#[test]
fn every_refusal_by_shape_has_a_text_that_names_the_field_and_never_a_value() {
    let fields = [TeamField::Name, TeamField::Description, TeamField::Lead, TeamField::Members, TeamField::Repos];
    let mut all = vec![TeamShape::IdVersion, TeamShape::RecordId, TeamShape::DepartmentId, TeamShape::Name, TeamShape::Description, TeamShape::LeadMissing, TeamShape::TooManyMembers, TeamShape::TooManyRepos, TeamShape::NotRepoId(3)];
    all.extend(fields.iter().map(|f| TeamShape::Control(*f)));
    all.extend(fields.iter().map(|f| TeamShape::NotAgentId(*f, 3)));
    for department in [false, true] {
        for s in &all {
            let e = shape_error(*s, department);
            assert_eq!(e.code, ErrorCode::InvalidArgs, "{s:?}");
            assert!(!e.message.is_empty(), "{s:?}");
            if matches!(s, TeamShape::NotAgentId(..) | TeamShape::NotRepoId(_)) {
                assert!(names_item(&e, 3), "{s:?}: {}", e.message);
            }
        }
    }
    // the words of the fields differ where the spec says: a department's lead is not a team's
    let (a, b) = (field_word(TeamField::Lead, false), field_word(TeamField::Lead, true));
    assert!(a != b || crate::lang::tr("a", "b") == "b", "{a} {b}");
}

// ============================ review follow-ups: a refused delete asks no key, an id has a shape, a row that does not read is listed ============================

#[test]
fn a_delete_that_is_gone_stale_or_busy_never_asks_the_key_store_and_a_real_one_does() {
    let r = rig("delete-no-key");
    agents(&r, &["dev"]);
    let d = mk_dept(&r, "Eng", "dev");
    let t = tsave(&r, &TeamSave { department: Some(d.id.clone()), ..team_req("Core", "dev", &["dev"]) }).unwrap();
    let n = restarted(&r);
    let (rows, events_before, calls) = (kinds(&n).len(), group_events(&n), n.keys.calls().len());
    let gone_team = del("tm-0123456789ab", 1);
    let gone_dept = del("dp-0123456789ab", 1);
    assert_eq!(code(n.t.team_delete(&gone_team, &n.desk).map(|_| ())), ErrorCode::NotFound);
    assert_eq!(code(n.t.department_delete(&gone_dept, &n.desk).map(|_| ())), ErrorCode::NotFound);
    assert_eq!(code(n.t.team_delete(&del(&t.id, 7), &n.desk).map(|_| ())), ErrorCode::Exists, "stale");
    assert_eq!(code(n.t.department_delete(&del(&d.id, 7), &n.desk).map(|_| ())), ErrorCode::Exists, "stale");
    assert_eq!(code(n.t.department_delete(&del(&d.id, d.version), &n.desk).map(|_| ())), ErrorCode::Exists, "busy: an Đội names it");
    assert_eq!((kinds(&n).len(), group_events(&n), n.keys.calls().len()), (rows, events_before, calls), "no row, no event and no call of the key store");
    n.t.team_delete(&del(&t.id, t.version), &n.desk).unwrap();
    assert!(n.keys.calls().len() > calls, "a delete that is made asks the key store: so the count above can tell");
    n.t.department_delete(&del(&d.id, d.version), &n.desk).unwrap();
}

#[test]
fn an_id_of_a_save_a_department_field_and_the_id_of_a_delete_are_refused_by_shape_before_any_read() {
    let r = rig("id-shapes");
    agents(&r, &["dev"]);
    let t = mk_team(&r, "Core", "dev", &["dev"]);
    let d = mk_dept(&r, "Eng", "dev");
    let n = restarted(&r);
    let (rows, calls, teams, depts) = (kinds(&n).len(), n.keys.calls().len(), dump(&n, "teams"), dump(&n, "departments"));
    let long = "d".repeat(65);
    let bad_ids = ["tm-1", "dp-0123456789ab", "TM-0123456789AB", "tm-0123456789ab; DROP TABLE teams", "tm-0123456789ab\n", "../../x", &long];
    for id in bad_ids {
        let e = n.t.team_save(&TeamSave { id: id.into(), version: 1, ..as_req(&t) }, &n.desk).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "team.save id {id:?}");
        let e = n.t.team_delete(&del(id, 1), &n.desk).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "team.delete id {id:?}");
        assert!(!e.message.contains("DROP") && !e.message.contains(".."), "{}", e.message);
    }
    for id in ["dp-1", "tm-0123456789ab", "DP-0123456789AB", "dp-0123456789ab' OR '1'='1", "", &long] {
        if !id.is_empty() {
            let e = n.t.department_save(&DepartmentSave { id: id.into(), version: 1, ..dept_as_req(&d) }, &n.desk).unwrap_err();
            assert_eq!(e.code, ErrorCode::InvalidArgs, "department.save id {id:?}");
        }
        let e = n.t.department_delete(&del(id, 1), &n.desk).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "department.delete id {id:?}");
    }
    for dep in ["", "a b", "a/b", "../x", long.as_str()] {
        let e = n.t.team_save(&TeamSave { department: Some(dep.into()), ..as_req(&t) }, &n.desk).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "department {dep:?}");
    }
    assert_eq!((kinds(&n).len(), n.keys.calls().len(), dump(&n, "teams"), dump(&n, "departments")), (rows, calls, teams, depts), "nothing was read for a key, written or changed");
    // an id of the right shape that is not there is still not found, and a department that is not there too
    assert_eq!(code(n.t.team_save(&TeamSave { id: "tm-0123456789ab".into(), version: 1, name: "Other".into(), ..as_req(&t) }, &n.desk)), ErrorCode::NotFound);
    assert_eq!(code(n.t.team_save(&TeamSave { department: Some("no-such-dept".into()), ..as_req(&t) }, &n.desk)), ErrorCode::NotFound);
}

#[test]
fn a_row_that_does_not_read_is_listed_unreadable_never_fails_the_list_and_a_delete_by_its_version_removes_it() {
    let r = rig("unreadable-by-sql");
    agents(&r, &["dev"]);
    let (blob, negative, good) = (mk_team(&r, "Blob", "dev", &["dev"]), mk_team(&r, "Negative", "dev", &["dev"]), mk_team(&r, "Good", "dev", &["dev"]));
    let (dblob, dneg, dgood) = (mk_dept(&r, "DBlob", "dev"), mk_dept(&r, "DNeg", "dev"), mk_dept(&r, "DGood", "dev"));
    {
        let c = r.t.store.conn_for_tests();
        c.execute("UPDATE teams SET members = x'ff' WHERE id = ?1", [&blob.id]).unwrap();
        c.execute("UPDATE teams SET version = -1 WHERE id = ?1", [&negative.id]).unwrap();
        c.execute("UPDATE departments SET repos = x'ff' WHERE id = ?1", [&dblob.id]).unwrap();
        c.execute("UPDATE departments SET version = -1 WHERE id = ?1", [&dneg.id]).unwrap();
    }
    let listed = r.t.team_list(&r.desk).expect("a row that does not read does not fail the list");
    assert_eq!(listed.teams.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), [good.id.as_str()]);
    // a blob is a list that does not parse and keeps its version; a negative version is shown as 0, which no row ever has
    assert_eq!(listed.unreadable, [RecordRef { id: blob.id.clone(), version: 1 }, RecordRef { id: negative.id.clone(), version: 0 }]);
    let listed = r.t.department_list(&r.desk).expect("the same for the departments");
    assert_eq!(listed.departments.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), [dgood.id.as_str()]);
    assert_eq!(listed.unreadable, [RecordRef { id: dblob.id.clone(), version: 1 }, RecordRef { id: dneg.id.clone(), version: 0 }]);
    // a save over a row that does not read is stale (a negative version has no number a client can send but 0, which a change never has)
    assert_eq!(code(tsave(&r, &TeamSave { description: "x".into(), ..as_req(&negative) })), ErrorCode::Exists);
    // a delete by the version the list shows removes the row, each of the four, and each leaves its audit row
    let rows = group_kinds(&r).len();
    r.t.team_delete(&del(&blob.id, 1), &r.desk).unwrap();
    r.t.team_delete(&del(&negative.id, 0), &r.desk).unwrap();
    r.t.department_delete(&del(&dblob.id, 1), &r.desk).unwrap();
    r.t.department_delete(&del(&dneg.id, 0), &r.desk).unwrap();
    assert_eq!(group_kinds(&r).len(), rows + 4);
    assert!(r.t.team_list(&r.desk).unwrap().unreadable.is_empty() && r.t.department_list(&r.desk).unwrap().unreadable.is_empty());
    assert_eq!((team_count(&r), dept_count(&r)), (1, 1));
}
