//! Tests of agent definitions (V2-1, IKE-336), written from docs/v2-agent-definitions-spec.md (section 4.5, the ACs, and 12.10). Each name says what
//! holds. A test has a temporary data folder of its own and a key store of its own (`MemKeys`); none touches a keychain, a Claude item or the
//! user's folders. The tests of the monitor rule's start (AC36) and of the void of a monitor rule or a column rule are in `monitors.rs` and
//! `column_rules.rs`, where those rigs are.
//!
//! This file is a child of `agent_defs.rs`, so it reaches the private `content_of` (AC19) and the pure rules. Its own words (the names the scans of
//! AC25 and AC34 look for) are therefore not in the two files those scans read.
use super::super::items::test_desktop;
use super::*;
use crate::host::audit::{KeyMode, KeySource, MemKeys};
use crate::host::{NoObserver, RING_BYTES};
use rusqlite::types::ValueRef;
use std::path::{Path, PathBuf};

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
    let d = std::env::temp_dir().join(format!("iketerm-agent-defs-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn rig(name: &str) -> Rig {
    let d = folder(name);
    let keys = MemKeys::new();
    let desk = test_desktop(&d);
    host_over(d, keys, desk)
}

fn host_over(d: PathBuf, keys: Arc<MemKeys>, desk: ItemDecider) -> Rig {
    let log = EventLog::open(&d.join("events"), 1).unwrap();
    let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
    t.audit_source_for_tests(KeySource::Mem(keys.clone()));
    Rig { t, log, keys, d, desk }
}

/// A restarted host over the same folder and the same key store: a new in-memory key, so a key store that is locked now is met at once.
fn restarted(r: &Rig) -> Rig {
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

fn role(r: &Rig, id: &str, instruction: &str) {
    r.t.role_save(&Role { id: id.into(), name: id.into(), instruction: instruction.into(), ..Default::default() }).unwrap();
}

/// A workflow of one manual step by `role`.
fn flow(r: &Rig, id: &str, role: &str) -> Workflow {
    let stage = Stage { id: "s1".into(), name: "S".into(), arrangement: Arrangement::Sequence, mode: StageMode::Manual, steps: vec![WorkflowStep { id: "a".into(), role: role.into(), task: "by hand".into() }], fix_loop: None, gate: String::new(), push: false };
    r.t.workflow_save(&Workflow { id: id.into(), name: format!("Flow {id}"), description: String::new(), stages: vec![stage], builtin: None }).unwrap()
}

/// A ceiling and a budget with everything `configured` needs, and a tool in each list.
fn limits() -> AgentLimits {
    AgentLimits {
        runtime: "fake".into(),
        ceiling: AgentCeiling { modes: vec![RunMode::Headless], model: None, permission_modes: vec!["plan".into()], allow: vec!["Grep".into(), "Read".into()], deny: vec!["Bash".into()] },
        budget: AgentBudget { max_seconds: Some(600), ..Default::default() },
    }
}

fn req(role: &str) -> AgentDefSave {
    AgentDefSave { role: role.into(), version: 0, limits: limits(), notes: AgentNotes::default() }
}

fn save(r: &Rig, a: &AgentDefSave) -> Result<AgentDef, ErrorBody> {
    r.t.agent_def_save(a, &r.desk)
}

/// A Role with an instruction and a filled definition: shown `configured`.
fn make(r: &Rig, id: &str) -> AgentDef {
    role(r, id, "You build.");
    save(r, &req(id)).unwrap()
}

fn move_to(r: &Rig, d: &AgentDef, to: AgentState) -> Result<AgentDef, ErrorBody> {
    r.t.agent_def_move(&AgentDefMove { role: d.role.clone(), version: d.version, to }, &r.desk)
}

fn available(r: &Rig, id: &str) -> AgentDef {
    let d = make(r, id);
    move_to(r, &d, AgentState::Available).unwrap()
}

fn current(r: &Rig, id: &str) -> AgentDef {
    r.t.agent_def_list(&r.desk).unwrap().agents.into_iter().find(|a| a.role == id).unwrap_or_else(|| panic!("no record of {id}"))
}

/// A save from what the record is now, with the edit of `f`.
fn edit(r: &Rig, id: &str, f: impl FnOnce(&mut AgentDefSave)) -> Result<AgentDef, ErrorBody> {
    let cur = current(r, id);
    let mut a = AgentDefSave { role: id.into(), version: cur.version, limits: cur.limits, notes: cur.notes };
    f(&mut a);
    save(r, &a)
}

fn kinds(r: &Rig) -> Vec<String> {
    r.t.store.audit_rows().unwrap().into_iter().map(|x| x.kind).filter(|k| k != "key.created").collect()
}

fn events(r: &Rig, kind: &str) -> Vec<Value> {
    r.log.tail(0, 5000).into_iter().filter(|e| e["type"] == kind).collect()
}

/// Every row of a table as text, by SQL (the file also holds write-ahead pages, which a byte scan would meet).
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

/// Every file the host wrote in its data folder as text (the event log, the lists of Desktops and the rest), but the store: `host.db` is read by SQL
/// in `dump` (the file also holds write-ahead pages, which a byte scan would meet), and a record is where a text belongs.
fn event_files(r: &Rig) -> String {
    fn walk(dir: &Path, out: &mut String) {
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

fn untouched(r: &Rig, rows: usize, id: &str, version: u32) {
    assert_eq!(kinds(r).len(), rows, "no audit row was written");
    assert_eq!(current(r, id).version, version, "the version did not move");
}

// ============================ AC3: create ============================

#[test]
fn a_save_with_version_0_makes_a_draft_at_version_1_for_a_role_that_exists_and_writes_one_row_and_one_event() {
    let r = rig("create");
    role(&r, "dev", "");
    let d = save(&r, &req("dev")).unwrap();
    assert_eq!((d.role.as_str(), d.version, d.state), ("dev", 1, AgentState::Draft), "the Role has no instruction yet");
    assert_eq!((d.decided_by.clone(), d.decider_id.clone(), d.decided_at.clone()), (None, None, None), "a create decides no availability");
    assert_eq!(kinds(&r), ["agent_def.saved"]);
    let e = events(&r, "agent_def.saved");
    assert_eq!(e.len(), 1);
    assert_eq!(e[0]["data"], json!({ "role": "dev", "version": 1, "state": "draft", "decider": r.desk.id() }));
    // the instruction arrives with the Role's own save: configured is read, never stored
    role(&r, "dev", "You build.");
    assert_eq!(current(&r, "dev").state, AgentState::Configured);
    assert_eq!(r.t.store.agent_def_get("dev").unwrap().unwrap().state, "draft", "stored as a draft");
}

#[test]
fn a_create_for_a_role_that_is_not_there_is_not_found_and_for_a_role_with_a_record_is_exists_and_neither_writes() {
    let r = rig("create-errors");
    assert_eq!(save(&r, &req("ghost")).unwrap_err().code, ErrorCode::NotFound);
    assert!(r.t.agent_def_list(&r.desk).unwrap().agents.is_empty());
    make(&r, "dev");
    let before = kinds(&r).len();
    assert_eq!(save(&r, &req("dev")).unwrap_err().code, ErrorCode::Exists);
    assert_eq!(edit_version(&r, "dev", 0).unwrap_err().code, ErrorCode::Exists, "version 0 on a record is the create again");
    assert_eq!(kinds(&r).len(), before);
    assert_eq!(r.t.agent_def_save(&AgentDefSave { version: 3, ..req("ghost") }, &r.desk).unwrap_err().code, ErrorCode::NotFound, "no Role");
    role(&r, "qa", "x");
    assert_eq!(r.t.agent_def_save(&AgentDefSave { version: 3, ..req("qa") }, &r.desk).unwrap_err().code, ErrorCode::NotFound, "a Role with no record has nothing to change");
}

fn edit_version(r: &Rig, id: &str, v: u32) -> Result<AgentDef, ErrorBody> {
    save(r, &AgentDefSave { version: v, notes: AgentNotes { memory: "other".into(), ..Default::default() }, ..req(id) })
}

#[test]
fn a_role_owned_by_an_extension_is_refused_a_definition_and_an_import_never_brings_one() {
    let r = rig("ext-owned");
    let ext: Extension = serde_json::from_value(json!({ "id": "ext-1", "name": "E", "version": "1", "description": "", "source": "s", "permissions": { "level": "read" }, "workflows": [], "roles": ["xr"], "installedAt": "2026-12-15T00:00:00Z" })).unwrap();
    r.t.store.ext_apply("ext-1", Some((&ext, None)), &[], &[], &[Role { id: "xr".into(), name: "X".into(), instruction: "x".into(), ..Default::default() }], &[]).unwrap();
    assert_eq!(save(&r, &req("xr")).unwrap_err().code, ErrorCode::InvalidArgs, "an extension's Role has no record");
    assert!(r.t.agent_def_list(&r.desk).unwrap().agents.is_empty());
    // an import of a Role with the id of one that has a record comes in under another id, and the record and the Role are as they were
    let dev = make(&r, "dev");
    let wf = flow(&r, "wf-a", "dev");
    let evil = Role { id: "dev".into(), name: "Dev".into(), instruction: "EVIL".into(), ..Default::default() };
    let imported = r.t.workflow_import(&WorkflowBundle { version: SCHEMA_VERSION, workflow: Workflow { id: "wf-b".into(), name: "Other".into(), ..wf }, roles: vec![evil] }).unwrap();
    let new_role = imported.stages[0].steps[0].role.clone();
    assert_ne!(new_role, "dev", "renamed");
    assert_eq!(r.t.store.wf_role_get("dev").unwrap().unwrap().instruction, "You build.");
    assert_eq!(current(&r, "dev"), dev, "the record is untouched");
    assert!(r.t.store.agent_def_get(&new_role).unwrap().is_none(), "the imported Role has no record");
    assert_eq!(r.t.agent_def_list(&r.desk).unwrap().agents.len(), 1);
}

// ============================ AC4, AC30: bounds ============================

fn refused(r: &Rig, label: &str, f: impl FnOnce(&mut AgentDefSave)) {
    let mut a = req("dev");
    f(&mut a);
    let before = (kinds(r).len(), r.t.agent_def_list(&r.desk).unwrap().agents.len());
    let e = save(r, &a).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs, "{label}: {e:?}");
    assert_eq!((kinds(r).len(), r.t.agent_def_list(&r.desk).unwrap().agents.len()), before, "{label}: nothing was written");
}

#[test]
fn every_bound_of_a_definition_is_refused_with_invalid_args_and_writes_nothing() {
    let r = rig("bounds");
    role(&r, "dev", "You build.");
    let words = |n: usize| (0..n).map(|i| format!("t{i}")).collect::<Vec<_>>();
    refused(&r, "33 tools", |a| a.limits.ceiling.allow = words(33));
    refused(&r, "33 never allowed", |a| a.limits.ceiling.deny = words(33));
    refused(&r, "33 permission modes", |a| a.limits.ceiling.permission_modes = words(33));
    refused(&r, "a word of 129 bytes", |a| a.limits.ceiling.allow = vec!["x".repeat(129)]);
    refused(&r, "an empty word", |a| a.limits.ceiling.deny = vec![String::new()]);
    refused(&r, "a control character in a word", |a| a.limits.ceiling.allow = vec!["a\u{1}b".into()]);
    refused(&r, "bypassPermissions", |a| a.limits.ceiling.permission_modes = vec!["bypassPermissions".into()]);
    refused(&r, "a model that is no plain word", |a| a.limits.ceiling.model = Some("a\nb".into()));
    refused(&r, "zero turns", |a| a.limits.budget.max_turns = Some(0));
    refused(&r, "zero seconds", |a| a.limits.budget.max_seconds = Some(0));
    refused(&r, "zero cost", |a| a.limits.budget.max_budget_usd = Some(0.0));
    refused(&r, "a cost that is not a number", |a| a.limits.budget.max_budget_usd = Some(f64::NAN));
    refused(&r, "an infinite cost", |a| a.limits.budget.max_budget_usd = Some(f64::INFINITY));
    refused(&r, "an unknown runtime", |a| a.limits.runtime = "nope".into());
    refused(&r, "an empty runtime", |a| a.limits.runtime = String::new());
    refused(&r, "a blank runtime", |a| a.limits.runtime = "  ".into());
    refused(&r, "a runtime that is no plain word", |a| a.limits.runtime = "fa/ke".into());
    refused(&r, "a system prompt of 8193 bytes", |a| a.notes.system_prompt = "x".repeat(8193));
    refused(&r, "a memory of 2049 bytes", |a| a.notes.memory = "x".repeat(2049));
    refused(&r, "a delegation of 2049 bytes", |a| a.notes.delegation = "x".repeat(2049));
    refused(&r, "an output contract of 2049 bytes", |a| a.notes.output_contract = "x".repeat(2049));
    refused(&r, "an evaluation of 2049 bytes", |a| a.notes.evaluation = "x".repeat(2049));
    // the cap is in bytes: 2049 bytes of a two-byte letter are 1025 characters
    refused(&r, "bytes, not characters", |a| a.notes.memory = "é".repeat(1025));
    for (field, set) in [
        ("system prompt", (|a: &mut AgentDefSave| a.notes.system_prompt = "a\u{1}".into()) as fn(&mut AgentDefSave)),
        ("memory", |a| a.notes.memory = "a\u{7}".into()),
        ("delegation", |a| a.notes.delegation = "a\u{1b}".into()),
        ("output contract", |a| a.notes.output_contract = "a\u{0}".into()),
        ("evaluation", |a| a.notes.evaluation = "a\r".into()),
    ] {
        refused(&r, &format!("a control character in the {field}"), set);
    }
    refused(&r, "17 rules", |a| a.notes.rules = (0..17).map(|i| SkillRef { scope: "iketerm".into(), name: format!("r{i}") }).collect());
    refused(&r, "a rule of another scope", |a| a.notes.rules = vec![SkillRef { scope: "repo".into(), name: "r".into() }]);
    refused(&r, "a rule whose name is a path", |a| a.notes.rules = vec![SkillRef { scope: "global".into(), name: "../x".into() }]);
    refused(&r, "a rule name of 101 bytes", |a| a.notes.rules = vec![SkillRef { scope: "global".into(), name: "x".repeat(101) }]);
    // each part is inside its cap and the whole is over 12 KiB
    refused(&r, "a record over 12 KiB", |a| {
        a.notes.system_prompt = "x".repeat(8192);
        a.notes.memory = "x".repeat(2048);
        a.notes.delegation = "x".repeat(2048);
    });
}

#[test]
fn a_text_at_its_cap_is_accepted_and_a_text_that_fits_only_after_crlf_becomes_lf_is_accepted_and_stored_with_lf() {
    let r = rig("crlf");
    role(&r, "dev", "You build.");
    let a = AgentDefSave { notes: AgentNotes { system_prompt: "x".repeat(8192), memory: "y".repeat(2048), ..Default::default() }, ..req("dev") };
    let d = save(&r, &a).unwrap();
    assert_eq!((d.notes.system_prompt.len(), d.notes.memory.len()), (8192, 2048), "exactly at the cap");
    let crlf = "x\r\n".repeat(3000);
    assert!(crlf.len() > 8192 && crlf.replace("\r\n", "\n").len() <= 8192);
    let b = edit(&r, "dev", |a| {
        a.notes.system_prompt = crlf.clone();
        a.notes.delegation = "z\r\n".repeat(700);
        a.notes.memory = String::new();
    })
    .unwrap();
    assert_eq!(b.notes.system_prompt, "x\n".repeat(3000), "stored with line feeds");
    assert!(!b.notes.delegation.contains('\r') && b.notes.delegation.len() == 1400);
    assert!(!dump(&r, "agent_defs").contains('\r'), "no carriage return in the stored record");
    // one text typed on Windows and on macOS is one value: the same save again writes nothing
    let rows = kinds(&r).len();
    let same = save(&r, &AgentDefSave { version: b.version, notes: AgentNotes { system_prompt: "x\n".repeat(3000), delegation: "z\n".repeat(700), ..Default::default() }, ..req("dev") }).unwrap();
    assert_eq!((same.version, kinds(&r).len()), (b.version, rows));
}

#[test]
fn the_six_stored_only_fields_are_stored_and_returned_as_saved_with_the_rules_in_one_order() {
    let r = rig("notes");
    role(&r, "dev", "You build.");
    let notes = AgentNotes {
        system_prompt: "Be brief.".into(),
        rules: vec![SkillRef { scope: "iketerm".into(), name: "b".into() }, SkillRef { scope: "global".into(), name: "a".into() }, SkillRef { scope: "iketerm".into(), name: "b".into() }],
        memory: "m".into(),
        delegation: "d".into(),
        output_contract: "o".into(),
        evaluation: "e".into(),
    };
    let d = save(&r, &AgentDefSave { notes, ..req("dev") }).unwrap();
    assert_eq!((d.notes.system_prompt.as_str(), d.notes.memory.as_str(), d.notes.delegation.as_str(), d.notes.output_contract.as_str(), d.notes.evaluation.as_str()), ("Be brief.", "m", "d", "o", "e"));
    assert_eq!(d.notes.rules, [SkillRef { scope: "global".into(), name: "a".into() }, SkillRef { scope: "iketerm".into(), name: "b".into() }], "sorted by scope and name, no duplicate");
    assert_eq!(current(&r, "dev").notes, d.notes, "the list answers the same");
}

// ============================ AC31, AC21: no secret ============================

#[test]
fn a_secret_in_any_string_of_the_record_is_refused_naming_the_field_never_its_text_and_nothing_reaches_any_table_event_or_error() {
    let r = rig("canary");
    role(&r, "dev", "You build.");
    let payloads = [
        "see https://user:CANARY@h/x",
        "https://CANARY@h/x",
        "https://h/x?access_token=CANARY",
        "-----BEGIN RSA PRIVATE KEY-----\nCANARY\n-----END RSA PRIVATE KEY-----",
        "-----BEGIN PGP PRIVATE KEY BLOCK-----\nCANARY\n-----END PGP PRIVATE KEY BLOCK-----",
    ];
    type Put = fn(&mut AgentDefSave, String);
    let places: [(&str, Put); 12] = [
        ("system prompt", |a, p| a.notes.system_prompt = p),
        ("memory", |a, p| a.notes.memory = p),
        ("delegation", |a, p| a.notes.delegation = p),
        ("output contract", |a, p| a.notes.output_contract = p),
        ("evaluation", |a, p| a.notes.evaluation = p),
        ("runtime", |a, p| a.limits.runtime = p),
        ("model", |a, p| a.limits.ceiling.model = Some(p)),
        ("a tool word", |a, p| a.limits.ceiling.allow = vec![p]),
        ("a never-allowed word", |a, p| a.limits.ceiling.deny = vec![p]),
        ("a permission mode", |a, p| a.limits.ceiling.permission_modes = vec![p]),
        ("a rule name", |a, p| a.notes.rules = vec![SkillRef { scope: "global".into(), name: p }]),
        ("a rule name after others", |a, p| a.notes.rules = vec![SkillRef { scope: "global".into(), name: "ok".into() }, SkillRef { scope: "iketerm".into(), name: p }]),
    ];
    let mut errors = String::new();
    for (place, put) in places {
        for p in payloads {
            let mut a = req("dev");
            put(&mut a, p.to_string());
            let e = save(&r, &a).unwrap_err();
            assert_eq!(e.code, ErrorCode::InvalidArgs, "{place}: {p}");
            errors.push_str(&e.message);
        }
    }
    // the five texts name their field, and a refusal for a secret says so
    let e = save(&r, &{
        let mut a = req("dev");
        a.notes.memory = payloads[0].into();
        a
    })
    .unwrap_err();
    assert!(e.message.contains("notes.memory"), "{}", e.message);
    assert!(!errors.contains("CANARY") && !errors.contains("PRIVATE KEY"), "no error text holds the secret: {errors}");
    // a word with no secret shape in a tool list is accepted: the check is on the shape, not on the words
    save(&r, &AgentDefSave { limits: AgentLimits { ceiling: AgentCeiling { allow: vec!["Bash(git:*)".into(), "mcp__a__b".into()], ..limits().ceiling }, ..limits() }, ..req("dev") }).unwrap();
    // every table, dumped by SQL, the events and their files, and every error text: no canary anywhere
    for table in ["agent_defs", "audit_log", "wf_roles"] {
        assert!(!dump(&r, table).contains("CANARY"), "{table}");
    }
    assert!(!format!("{:?}", r.log.tail(0, 5000)).contains("CANARY") && !event_files(&r).contains("CANARY"));
}

#[test]
fn a_canary_in_the_roles_instruction_and_in_a_tool_name_is_in_no_event_no_audit_row_no_error_and_no_file_the_host_wrote() {
    let r = rig("no-text");
    role(&r, "dev", "CANARYTEXT is the instruction");
    let mut a = req("dev");
    a.limits.ceiling.allow = vec!["CANARYTOOL".into()];
    a.limits.ceiling.model = Some("CANARYMODEL".into());
    a.notes.memory = "CANARYNOTE".into();
    let d = save(&r, &a).unwrap();
    let mut errors = String::new();
    let v = move_to(&r, &d, AgentState::Available).unwrap();
    edit(&r, "dev", |a| a.limits.ceiling.allow.push("CANARYTOOL2".into())).unwrap();
    errors.push_str(&r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: v.version, to: AgentState::Available }, &r.desk).unwrap_err().message);
    errors.push_str(&r.t.agent_def_save(&AgentDefSave { version: 1, ..a.clone() }, &r.desk).unwrap_err().message);
    errors.push_str(&r.t.role_delete("dev").unwrap_err().message);
    role(&r, "dev", "CANARYTEXT again");
    r.t.role_delete_by("dev", Some(&r.desk)).unwrap_err();
    let tomb = move_to(&r, &current(&r, "dev"), AgentState::Terminated).unwrap();
    r.t.role_delete_by("dev", Some(&r.desk)).unwrap();
    assert_eq!(tomb.state, AgentState::Terminated);
    errors.push_str(&r.t.agent_def_save(&AgentDefSave { version: tomb.version, ..a }, &r.desk).unwrap_err().message);
    let scanned = format!("{:?}\n{}\n{}\n{errors}", r.log.tail(0, 5000), event_files(&r), dump(&r, "audit_log"));
    assert!(!scanned.contains("CANARY"), "the text of a field is in an event, a row or an error");
    assert!(dump(&r, "agent_defs").contains("CANARYTOOL"), "it is in the record, where it belongs");
    // what an event and a row do hold: ids, versions, states, the decider and the hash of the bound fields
    for e in events(&r, "agent_def.saved").into_iter().chain(events(&r, "agent_def.moved")).chain(events(&r, "agent_def.deleted")) {
        let keys: Vec<&str> = e["data"].as_object().unwrap().keys().map(|k| k.as_str()).collect();
        assert!(keys.iter().all(|k| ["role", "version", "state", "from", "to", "decider"].contains(k)), "{e}");
        // null: the Role save of the test rig has no connection behind it
        assert!(e["data"]["decider"].is_null() || e["data"]["decider"] == r.desk.id(), "{e}");
    }
}

// ============================ AC5, AC6, AC7: version, compare-and-set, the answer ============================

#[test]
fn each_change_raises_the_version_by_one_and_a_role_save_by_an_older_desktop_raises_it_and_leaves_the_limits_and_the_state() {
    let r = rig("version");
    let d = available(&r, "dev");
    assert_eq!(d.version, 2, "a create and a move");
    let e = edit(&r, "dev", |a| a.notes.memory = "m".into()).unwrap();
    assert_eq!(e.version, 3);
    // the Desktop of the release before sends role.save, which knows no limit
    role(&r, "dev", "You build, and test.");
    let f = current(&r, "dev");
    assert_eq!((f.version, f.state, f.limits.clone(), f.limits_hash.clone(), f.decider_id.clone()), (4, AgentState::Available, e.limits.clone(), e.limits_hash.clone(), Some(r.desk.id().to_string())));
    assert_eq!(f.notes, e.notes);
    // the version a client sends is only what it saw: it cannot set one
    let e = r.t.agent_def_save(&AgentDefSave { version: 50, notes: AgentNotes { memory: "x".into(), ..Default::default() }, ..req("dev") }, &r.desk).unwrap_err();
    assert_eq!(e.code, ErrorCode::Exists);
    assert_eq!(current(&r, "dev").version, 4);
    let g = r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: f.version, to: AgentState::Paused }, &r.desk).unwrap();
    assert_eq!(g.version, 5);
}

#[test]
fn a_role_with_no_record_has_no_version_and_a_role_save_writes_no_record_no_row_and_no_event_of_the_family() {
    let r = rig("no-record");
    role(&r, "dev", "a");
    role(&r, "dev", "b");
    r.t.role_delete("dev").unwrap();
    assert!(r.t.agent_def_list(&r.desk).unwrap().agents.is_empty());
    assert_eq!(dump(&r, "agent_defs"), "");
    assert!(kinds(&r).is_empty(), "no audit row: {:?}", kinds(&r));
    let log = format!("{:?}", r.log.tail(0, 5000));
    assert!(!log.contains("agent_def"), "{log}");
    assert!(log.contains("role.saved") && log.contains("role.deleted"), "the events of today are still written");
}

#[test]
fn a_stale_version_is_refused_with_look_again_and_writes_nothing() {
    let r = rig("stale");
    let d = make(&r, "dev");
    let ok = edit(&r, "dev", |a| a.limits.budget.max_seconds = Some(300)).unwrap();
    let rows = kinds(&r).len();
    let stale = AgentDefSave { version: d.version, limits: AgentLimits { budget: AgentBudget { max_seconds: Some(900), ..Default::default() }, ..limits() }, ..req("dev") };
    let e = save(&r, &stale).unwrap_err();
    assert_eq!((e.code, e.message.as_str()), (ErrorCode::Exists, "định nghĩa đã đổi; hãy xem lại"));
    assert_eq!(current(&r, "dev"), ok);
    assert_eq!(kinds(&r).len(), rows);
    let m = r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: d.version, to: AgentState::Available }, &r.desk).unwrap_err();
    assert_eq!(m.code, ErrorCode::Exists);
    untouched(&r, rows, "dev", ok.version);
}

#[test]
fn the_same_request_sent_twice_writes_once() {
    let r = rig("twice");
    let d = make(&r, "dev");
    let a = AgentDefSave { version: d.version, notes: AgentNotes { memory: "m".into(), ..Default::default() }, ..req("dev") };
    let first = save(&r, &a).unwrap();
    let rows = kinds(&r).len();
    let second = save(&r, &a).unwrap();
    assert_eq!(first, second, "the second answers the record");
    assert_eq!((kinds(&r).len(), events(&r, "agent_def.saved").len()), (rows, 2), "one row and one event for the create and one for the change");
    // a move sent twice too
    let m = AgentDefMove { role: "dev".into(), version: first.version, to: AgentState::Available };
    let a1 = r.t.agent_def_move(&m, &r.desk).unwrap();
    let rows = kinds(&r).len();
    assert_eq!(r.t.agent_def_move(&m, &r.desk).unwrap(), a1);
    assert_eq!(kinds(&r).len(), rows);
}

#[test]
fn a_change_made_by_an_older_desktops_role_save_between_a_clients_read_and_write_refuses_the_newer_client() {
    let r = rig("between");
    let d = make(&r, "dev");
    role(&r, "dev", "changed by the older Desktop");
    let e = save(&r, &AgentDefSave { version: d.version, notes: AgentNotes { memory: "m".into(), ..Default::default() }, ..req("dev") }).unwrap_err();
    assert_eq!(e.code, ErrorCode::Exists);
    assert_eq!(current(&r, "dev").notes, AgentNotes::default());
}

#[test]
fn the_answer_has_the_version_and_the_hash_of_the_bound_fields_only() {
    let r = rig("hash");
    let d = make(&r, "dev");
    assert_eq!(d.limits_hash, super::super::api::sha256_hex(&serde_json::to_string(&d.limits).unwrap()));
    assert_eq!(d.limits_hash.len(), 64);
    let notes = edit(&r, "dev", |a| a.notes.memory = "m".into()).unwrap();
    assert_eq!(notes.limits_hash, d.limits_hash, "a stored-only field is not in it");
    let tool = edit(&r, "dev", |a| a.limits.ceiling.allow.push("Edit".into())).unwrap();
    assert_ne!(tool.limits_hash, d.limits_hash);
    let list = r.t.agent_def_list(&r.desk).unwrap();
    assert_eq!(list.fields, agent_fields());
    assert_eq!(list.agents.len(), 1);
}

// ============================ AC32, AC33, AC12a, AC18: the hash join ============================

#[test]
fn a_stored_only_field_raises_the_version_and_writes_an_event_and_a_row_and_changes_no_hash_and_leaves_an_available_definition_available() {
    let r = rig("notes-table");
    role(&r, "dev", "You build.");
    flow(&r, "wf-a", "dev");
    save(&r, &req("dev")).unwrap();
    let d = current(&r, "dev");
    move_to(&r, &d, AgentState::Available).unwrap();
    let before = r.t.rule_content("wf-a");
    type Put = fn(&mut AgentDefSave);
    let table: [(&str, Put); 6] = [
        ("systemPrompt", |a| a.notes.system_prompt = "s".into()),
        ("rules", |a| a.notes.rules = vec![SkillRef { scope: "global".into(), name: "r".into() }]),
        ("memory", |a| a.notes.memory = "m".into()),
        ("delegation", |a| a.notes.delegation = "d".into()),
        ("outputContract", |a| a.notes.output_contract = "o".into()),
        ("evaluation", |a| a.notes.evaluation = "e".into()),
    ];
    for (name, put) in table {
        let (v, rows, evs) = (current(&r, "dev").version, kinds(&r).len(), events(&r, "agent_def.saved").len());
        let done = edit(&r, "dev", put).unwrap();
        assert_eq!((done.version, done.state), (v + 1, AgentState::Available), "{name}");
        assert_eq!((kinds(&r).len(), events(&r, "agent_def.saved").len()), (rows + 1, evs + 1), "{name}: a row and an event");
        assert_eq!(kinds(&r).last().map(String::as_str), Some("agent_def.saved"), "{name}");
        assert_eq!(r.t.rule_content("wf-a"), before, "{name}: no rule is void");
    }
    // the Role's own text: a version, an event and a row, still available; the Role is in the hash as it is today
    let v = current(&r, "dev").version;
    role(&r, "dev", "You build, carefully.");
    let after = current(&r, "dev");
    assert_eq!((after.version, after.state), (v + 1, AgentState::Available));
    assert_ne!(r.t.rule_content("wf-a"), before, "a change of the Role's text voids a rule as it always did");
}

#[test]
fn each_of_the_nine_bound_paths_changes_the_content_hash_and_a_reorder_of_a_list_changes_nothing() {
    let r = rig("bound-table");
    role(&r, "dev", "You build.");
    flow(&r, "wf-a", "dev");
    let wide = AgentDefSave {
        limits: AgentLimits {
            runtime: "fake".into(),
            ceiling: AgentCeiling { modes: vec![RunMode::Headless, RunMode::Interactive], model: Some("sonnet".into()), permission_modes: vec!["plan".into(), "acceptEdits".into()], allow: vec!["Grep".into(), "Read".into()], deny: vec!["Bash".into(), "Edit".into()] },
            budget: AgentBudget { max_turns: Some(10), max_budget_usd: Some(2.0), max_seconds: Some(600) },
        },
        ..req("dev")
    };
    let d = save(&r, &wide).unwrap();
    move_to(&r, &d, AgentState::Paused).unwrap_err();
    let d = move_to(&r, &d, AgentState::Available).unwrap();
    let base = r.t.rule_content("wf-a");
    type Put = fn(&mut AgentLimits);
    let table: [(&str, Put); 9] = [
        ("runtime", |l| l.runtime = "claude".into()),
        ("ceiling.modes", |l| l.ceiling.modes = vec![RunMode::Headless]),
        ("ceiling.model", |l| l.ceiling.model = None),
        ("ceiling.permissionModes", |l| l.ceiling.permission_modes = vec!["plan".into()]),
        ("ceiling.allow", |l| l.ceiling.allow = vec!["Grep".into()]),
        ("ceiling.deny", |l| l.ceiling.deny = vec!["Bash".into()]),
        ("budget.maxTurns", |l| l.budget.max_turns = Some(9)),
        ("budget.maxBudgetUsd", |l| l.budget.max_budget_usd = Some(1.5)),
        ("budget.maxSeconds", |l| l.budget.max_seconds = Some(500)),
    ];
    assert_eq!(table.len(), AGENT_BOUND.len());
    for (name, put) in table {
        let mut a = AgentDefSave { role: "dev".into(), version: current(&r, "dev").version, limits: wide.limits.clone(), notes: AgentNotes::default() };
        put(&mut a.limits);
        save(&r, &a).unwrap();
        assert_ne!(r.t.rule_content("wf-a"), base, "{name} is bound");
        // put back exactly, it is the approved content again
        let mut back = AgentDefSave { role: "dev".into(), version: current(&r, "dev").version, limits: wide.limits.clone(), notes: AgentNotes::default() };
        back.version = current(&r, "dev").version;
        save(&r, &back).unwrap();
        assert_eq!(r.t.rule_content("wf-a"), base, "{name}: put back heals");
    }
    // a reorder is no change: [A, B] and [B, A] are one value, one hash, no version and no pause
    let v = current(&r, "dev");
    let paused = r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: v.version, to: AgentState::Available }, &r.desk);
    assert!(paused.is_ok(), "an unpause or the same state");
    let live = move_to(&r, &current(&r, "dev"), AgentState::Available).unwrap();
    let rows = kinds(&r).len();
    let reordered = edit(&r, "dev", |a| {
        a.limits.ceiling.allow.reverse();
        a.limits.ceiling.deny.reverse();
        a.limits.ceiling.permission_modes.reverse();
        a.limits.ceiling.modes.reverse();
    })
    .unwrap();
    assert_eq!((reordered.version, reordered.state, reordered.limits_hash.clone(), kinds(&r).len()), (live.version, live.state, live.limits_hash.clone(), rows));
    assert_eq!(d.state, AgentState::Available);
}

#[test]
fn an_edit_never_takes_a_definition_out_of_the_hash_and_a_widening_is_in_it_until_put_back_exactly() {
    let r = rig("a12a");
    role(&r, "dev", "You build.");
    flow(&r, "wf-a", "dev");
    let none = r.t.rule_content("wf-a");
    let draft = save(&r, &req("dev")).unwrap();
    assert_eq!(r.t.rule_content("wf-a"), none, "a draft is not in force");
    let live = move_to(&r, &draft, AgentState::Available).unwrap();
    let first = r.t.rule_content("wf-a");
    assert_ne!(first, none, "the first availability brings the bound fields into the hash");
    // a widening pauses it and the hash holds the new ceiling
    let wide = edit(&r, "dev", |a| a.limits.ceiling.allow.push("Edit".into())).unwrap();
    assert_eq!(wide.state, AgentState::Paused);
    let widened = r.t.rule_content("wf-a");
    assert!(widened != none && widened != first);
    // a pause and an unpause change nothing in it
    let again = move_to(&r, &wide, AgentState::Available).unwrap();
    assert_eq!(r.t.rule_content("wf-a"), widened);
    let paused = move_to(&r, &again, AgentState::Paused).unwrap();
    assert_eq!(r.t.rule_content("wf-a"), widened);
    // a narrowing that puts the content back exactly heals the void, whatever the version
    let back = edit(&r, "dev", |a| a.limits.ceiling.allow.retain(|t| t != "Edit")).unwrap();
    assert_eq!((back.state, back.version > live.version), (AgentState::Paused, true));
    assert_eq!(r.t.rule_content("wf-a"), first);
    // a change of the stored-only fields does not take it out
    edit(&r, "dev", |a| a.notes.memory = "m".into()).unwrap();
    assert_eq!(r.t.rule_content("wf-a"), first);
    assert_eq!(paused.state, AgentState::Paused);
}

#[test]
fn the_record_answer_lists_every_field_with_the_bound_flag_true_for_exactly_nine() {
    let r = rig("fields");
    make(&r, "dev");
    let list = r.t.agent_def_list(&r.desk).unwrap();
    let bound: Vec<&str> = list.fields.iter().filter(|f| f.bound).map(|f| f.name.as_str()).collect();
    assert_eq!(bound, AGENT_BOUND);
    assert_eq!(list.fields.iter().filter(|f| !f.bound).map(|f| f.name.as_str()).collect::<Vec<_>>(), AGENT_STORED_ONLY);
    let text = serde_json::to_string(&list).unwrap();
    assert!(!text.contains("enforced"), "V2-1 calls the nine fields bound, never enforced: {text}");
}

// ============================ AC19, AC20: the hash at upgrade ============================

fn fixture() -> (Workflow, Vec<Role>) {
    let stage = Stage { id: "s1".into(), name: "S".into(), arrangement: Arrangement::Sequence, mode: StageMode::Manual, steps: vec![WorkflowStep { id: "a".into(), role: "dev".into(), task: "by hand".into() }], fix_loop: None, gate: String::new(), push: false };
    let w = Workflow { id: "wf-fix".into(), name: "Fix".into(), description: "d".into(), stages: vec![stage], builtin: None };
    let roles = vec![Role { id: "qa".into(), name: "QA".into(), instruction: "Check.".into(), ..Default::default() }, Role { id: "dev".into(), name: "Dev".into(), instruction: "Build.".into(), ..Default::default() }];
    (w, roles)
}

/// The hash the code of before V2-1 made of this workflow and these roles (kept from that code: a literal, not computed here).
const BEFORE_V2_1: &str = "3663d305d51905b8fb305669ee0ef3fb1685474abe1df5b0c077be929ccc9162";

#[test]
fn the_content_hash_of_a_rule_approved_before_this_step_is_byte_equal_with_no_record_and_with_a_draft_ac19() {
    let (w, roles) = fixture();
    assert_eq!(content_of(&w, &roles, &BTreeMap::new()), BEFORE_V2_1, "no record: the same bytes as before");
    let mut reversed = roles.clone();
    reversed.reverse();
    assert_eq!(content_of(&w, &reversed, &BTreeMap::new()), BEFORE_V2_1, "roles in any order");
    // through the host: a store with the Roles and a draft record for one of them
    let r = rig("a19");
    for ro in &roles {
        r.t.role_save(ro).unwrap();
    }
    r.t.workflow_save(&w).unwrap();
    assert_eq!(r.t.content_now(&w, &roles).0, BEFORE_V2_1, "a store that has no record");
    save(&r, &AgentDefSave { role: "dev".into(), version: 0, limits: limits(), notes: AgentNotes { memory: "m".into(), ..Default::default() } }).unwrap();
    assert_eq!(r.t.content_now(&w, &roles).0, BEFORE_V2_1, "a draft binds nothing");
    assert!(r.t.content_now(&w, &roles).1.is_empty());
    let live = move_to(&r, &current(&r, "dev"), AgentState::Available).unwrap();
    let (now, map) = r.t.content_now(&w, &roles);
    assert_ne!(now, BEFORE_V2_1);
    assert_eq!(map.keys().collect::<Vec<_>>(), ["dev"], "only a Role that has a record in force; the map is the one that was hashed");
    assert_eq!(map["dev"], live.limits);
    // the Role with no record adds nothing: a different workflow of qa only is as before
    let only_qa = Workflow { id: "wf-qa".into(), stages: vec![Stage { steps: vec![WorkflowStep { id: "a".into(), role: "qa".into(), task: "t".into() }], ..w.stages[0].clone() }], ..w.clone() };
    let qa = vec![roles[0].clone()];
    assert_eq!(r.t.content_now(&only_qa, &qa).0, content_of(&only_qa, &qa, &BTreeMap::new()));
}

#[test]
fn a_content_that_cannot_be_read_is_empty_and_equals_no_approval_a_record_that_does_not_parse_fails_the_whole_read() {
    let r = rig("a19-closed");
    let (w, roles) = fixture();
    for ro in &roles {
        r.t.role_save(ro).unwrap();
    }
    let d = save(&r, &AgentDefSave { limits: limits(), ..req("dev") }).unwrap();
    move_to(&r, &d, AgentState::Paused).unwrap_err();
    r.t.store.conn_for_tests().execute("UPDATE agent_defs SET state = 'paused', enforced = 'not json' WHERE role_id = 'dev'", []).unwrap();
    let (hash, map) = r.t.content_now(&w, &roles);
    assert_eq!((hash.as_str(), map.len()), ("", 0), "fail closed: never a map with that row skipped");
    // V2-2 (AC61): the list no longer fails whole: it answers the record it cannot read by its Role and its version
    let l = r.t.agent_def_list(&r.desk).unwrap();
    assert_eq!((l.agents.len(), l.unreadable), (0, vec![AgentUnreadable { role: "dev".into(), version: d.version }]));
}

// ============================ AC8, AC9, AC10, AC11: availability ============================

fn in_state(r: &Rig, id: &str, want: AgentState) -> AgentDef {
    match want {
        AgentState::Draft => {
            role(r, id, "");
            let d = save(r, &req(id)).unwrap();
            assert_eq!(d.state, AgentState::Draft);
            d
        }
        AgentState::Configured => make(r, id),
        AgentState::Available => available(r, id),
        AgentState::Paused => {
            let d = available(r, id);
            move_to(r, &d, AgentState::Paused).unwrap()
        }
        AgentState::Terminated => {
            let d = make(r, id);
            move_to(r, &d, AgentState::Terminated).unwrap()
        }
    }
}

#[test]
fn the_moves_through_the_commands_are_exactly_the_rows_of_the_table_and_a_refused_pair_writes_nothing() {
    use AgentState::*;
    #[derive(Debug, Clone, Copy, PartialEq)]
    enum Want {
        Moves,
        Same,
        Refused,
    }
    use Want::*;
    let r = rig("a8");
    let table = [
        (Draft, [(Available, Refused), (Paused, Refused), (Terminated, Moves)]),
        (Configured, [(Available, Moves), (Paused, Refused), (Terminated, Moves)]),
        (Available, [(Available, Same), (Paused, Moves), (Terminated, Moves)]),
        (Paused, [(Available, Moves), (Paused, Same), (Terminated, Moves)]),
        (Terminated, [(Available, Refused), (Paused, Refused), (Terminated, Same)]),
    ];
    for (from, row) in table {
        for (to, want) in row {
            let id = format!("r_{}_{}", from.as_str(), to.as_str());
            let d = in_state(&r, &id, from);
            assert_eq!(d.state, from, "{id}");
            let rows = kinds(&r).len();
            let got = r.t.agent_def_move(&AgentDefMove { role: id.clone(), version: d.version, to }, &r.desk);
            match want {
                Moves => {
                    let m = got.unwrap_or_else(|e| panic!("{id}: {e:?}"));
                    assert_eq!((m.state, m.version), (to, d.version + 1), "{id}: exactly one version");
                    assert_eq!(kinds(&r).len(), rows + 1, "{id}: one row");
                    assert_eq!((m.decided_by.as_deref(), m.decider_id.as_deref()), (Some("desktop"), Some(r.desk.id())), "{id}");
                }
                Same => {
                    assert_eq!(got.unwrap(), d, "{id}: the record, no change");
                    untouched(&r, rows, &id, d.version);
                }
                Refused => {
                    assert_eq!(got.unwrap_err().code, ErrorCode::InvalidArgs, "{id}");
                    assert_eq!(current(&r, &id), d, "{id}: nothing written");
                    assert_eq!(kinds(&r).len(), rows, "{id}");
                }
            }
        }
        // a move names available, paused or terminated only
        let id = format!("n_{}", from.as_str());
        let d = in_state(&r, &id, from);
        for to in [Draft, Configured] {
            assert_eq!(r.t.agent_def_move(&AgentDefMove { role: id.clone(), version: d.version, to }, &r.desk).unwrap_err().code, ErrorCode::InvalidArgs, "{id} -> {to:?}");
        }
        assert_eq!(current(&r, &id), d);
    }
    // an unknown record
    assert_eq!(r.t.agent_def_move(&AgentDefMove { role: "ghost".into(), version: 1, to: AgentState::Paused }, &r.desk).unwrap_err().code, ErrorCode::NotFound);
}

#[test]
fn a_ceiling_with_no_permission_mode_or_a_budget_with_neither_a_time_nor_a_cost_is_saved_and_stays_draft_and_available_is_refused() {
    let r = rig("a9");
    role(&r, "dev", "You build.");
    let no_mode = save(&r, &AgentDefSave { limits: AgentLimits { ceiling: AgentCeiling { permission_modes: vec![], ..limits().ceiling }, ..limits() }, ..req("dev") }).unwrap();
    assert_eq!(no_mode.state, AgentState::Draft);
    assert_eq!(move_to(&r, &no_mode, AgentState::Available).unwrap_err().code, ErrorCode::InvalidArgs);
    let turns = edit(&r, "dev", |a| {
        a.limits = limits();
        a.limits.budget = AgentBudget { max_turns: Some(5), ..Default::default() };
    })
    .unwrap();
    assert_eq!(turns.state, AgentState::Draft, "turns alone are not a limit");
    assert_eq!(move_to(&r, &turns, AgentState::Available).unwrap_err().code, ErrorCode::InvalidArgs);
    // an empty tool list is accepted and allows no tool
    let empty = edit(&r, "dev", |a| {
        a.limits = limits();
        a.limits.ceiling.allow.clear();
    })
    .unwrap();
    assert_eq!(empty.state, AgentState::Configured);
    assert!(empty.limits.ceiling.allow.is_empty());
    // a paused record whose last permission mode was saved away is refused available
    let live = move_to(&r, &empty, AgentState::Available).unwrap();
    let paused = edit(&r, "dev", |a| a.limits.ceiling.permission_modes.clear()).unwrap();
    assert_eq!((paused.state, paused.version > live.version), (AgentState::Paused, true));
    assert_eq!(move_to(&r, &paused, AgentState::Available).unwrap_err().code, ErrorCode::InvalidArgs);
    assert_eq!(current(&r, "dev"), paused);
    // a Role whose instruction was emptied cannot be made available either
    let fixed = edit(&r, "dev", |a| a.limits.ceiling.permission_modes = vec!["plan".into()]).unwrap();
    role(&r, "dev", "");
    assert_eq!(move_to(&r, &current(&r, "dev"), AgentState::Available).unwrap_err().code, ErrorCode::InvalidArgs);
    role(&r, "dev", "back");
    assert!(move_to(&r, &current(&r, "dev"), AgentState::Available).is_ok());
    assert_eq!(fixed.state, AgentState::Paused);
}

#[test]
fn a_definition_whose_runtime_the_host_has_no_adapter_for_cannot_become_available() {
    let r = rig("a9-runtime");
    let d = make(&r, "dev");
    r.t.store.conn_for_tests().execute("UPDATE agent_defs SET enforced = ?1 WHERE role_id = 'dev'", [serde_json::to_string(&AgentLimits { runtime: "gone".into(), ..limits() }).unwrap()]).unwrap();
    assert_eq!(move_to(&r, &d, AgentState::Available).unwrap_err().code, ErrorCode::InvalidArgs);
    assert_eq!(r.t.store.agent_def_get("dev").unwrap().unwrap().state, "draft");
}

/// A run step that runs, of a run that is not there: foreign keys are off while the guard lives, then on again.
fn running_step<'a>(r: &'a Rig, role: &str) -> crate::host::store::ForeignKeysOff<'a> {
    let fk = crate::host::store::ForeignKeysOff::new(&r.t.store);
    let c = r.t.store.conn_for_tests();
    c.execute("INSERT INTO wf_run_steps (run_id, stage, step, ord, role, state) VALUES ('wr-x', 's1', 'a', 0, ?1, 'running'), ('wr-x', 's1', 'b', 1, ?1, 'pending')", [role]).unwrap();
    fk
}

#[test]
fn terminating_is_refused_while_a_step_of_the_role_runs_and_pausing_is_not_and_a_pending_step_of_no_running_run_does_not_block() {
    let r = rig("a10");
    let d = available(&r, "dev");
    let _fk = running_step(&r, "dev");
    let rows = kinds(&r).len();
    let e = r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: d.version, to: AgentState::Terminated }, &r.desk).unwrap_err();
    assert_eq!((e.code, e.message.as_str()), (ErrorCode::InvalidArgs, "hãy dừng lần chạy trước"));
    untouched(&r, rows, "dev", d.version);
    let p = move_to(&r, &d, AgentState::Paused).unwrap();
    assert_eq!(p.state, AgentState::Paused, "a pause changes nothing that goes");
    assert_eq!(r.t.store.conn_for_tests().query_row::<String, _, _>("SELECT state FROM wf_run_steps WHERE step = 'a'", [], |x| x.get(0)).unwrap(), "running", "the step is untouched");
    r.t.store.conn_for_tests().execute("UPDATE wf_run_steps SET state = 'succeeded' WHERE step = 'a'", []).unwrap();
    assert_eq!(move_to(&r, &p, AgentState::Terminated).unwrap().state, AgentState::Terminated, "the pending step of a run that is not going does not block (V2-2, AC60: the cases of a going run are in agent_runs_tests.rs)");
}

#[test]
fn terminated_is_final_every_save_of_it_is_refused_no_move_leaves_it_and_the_roles_own_save_still_works() {
    let r = rig("a11");
    let d = in_state(&r, "dev", AgentState::Terminated);
    let rows = kinds(&r).len();
    for (label, a) in [
        ("the same", AgentDefSave { version: d.version, limits: d.limits.clone(), notes: d.notes.clone(), role: "dev".into() }),
        ("a limit", AgentDefSave { version: d.version, limits: AgentLimits { budget: AgentBudget { max_seconds: Some(1), ..Default::default() }, ..d.limits.clone() }, notes: d.notes.clone(), role: "dev".into() }),
        ("a stored-only field", AgentDefSave { version: d.version, limits: d.limits.clone(), notes: AgentNotes { memory: "m".into(), ..Default::default() }, role: "dev".into() }),
    ] {
        assert_eq!(save(&r, &a).unwrap_err().code, ErrorCode::InvalidArgs, "{label}");
    }
    for to in [AgentState::Available, AgentState::Paused] {
        assert_eq!(move_to(&r, &d, to).unwrap_err().code, ErrorCode::InvalidArgs);
    }
    untouched(&r, rows, "dev", d.version);
    role(&r, "dev", "the Role's text is still the owner's");
    let after = current(&r, "dev");
    assert_eq!((after.version, after.state, after.limits.clone()), (d.version + 1, AgentState::Terminated, d.limits.clone()));
}

// ============================ AC12: a change pauses ============================

#[test]
fn every_change_of_the_runtime_the_ceiling_or_the_budget_of_an_available_definition_pauses_it_in_the_same_write_with_one_version_and_the_decider() {
    let r = rig("a12");
    let base = limits();
    type Put = fn(&mut AgentLimits);
    // (name, the change, whether it only narrows)
    let cases: [(&str, Put, bool); 14] = [
        ("a new runtime", |l| l.runtime = "claude".into(), false),
        ("a tool removed", |l| l.ceiling.allow.retain(|t| t != "Read"), true),
        ("a tool added", |l| l.ceiling.allow.push("Edit".into()), false),
        ("a tool swapped for another", |l| l.ceiling.allow = vec!["Edit".into(), "Grep".into()], false),
        ("a never-allowed tool added", |l| l.ceiling.deny.push("Edit".into()), true),
        ("a never-allowed tool removed", |l| l.ceiling.deny.clear(), false),
        ("a permission mode added", |l| l.ceiling.permission_modes.push("acceptEdits".into()), false),
        ("a run mode added", |l| l.ceiling.modes.push(RunMode::Interactive), false),
        ("a model named", |l| l.ceiling.model = Some("sonnet".into()), true),
        ("a lower time", |l| l.budget.max_seconds = Some(300), true),
        ("a higher time", |l| l.budget.max_seconds = Some(900), false),
        ("a limit removed", |l| { l.budget.max_seconds = None; l.budget.max_budget_usd = Some(1.0) }, false),
        ("a cost added", |l| l.budget.max_budget_usd = Some(1.0), true),
        ("a turn limit added", |l| l.budget.max_turns = Some(3), true),
    ];
    for (i, (name, put, narrows_only)) in cases.into_iter().enumerate() {
        let id = format!("dev{i}");
        let d = available(&r, &id);
        assert_eq!(d.limits, base);
        let (rows, evs) = (kinds(&r).len(), events(&r, "agent_def.saved").len());
        let done = edit(&r, &id, |a| put(&mut a.limits)).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        assert_eq!((done.state, done.version), (AgentState::Paused, d.version + 1), "{name}: paused in the same write, one version");
        assert_eq!((done.decided_by.as_deref(), done.decider_id.as_deref()), (Some("desktop"), Some(r.desk.id())), "{name}");
        assert!(done.decided_at.is_some(), "{name}");
        assert_eq!(kinds(&r).len(), rows + 1, "{name}: one row");
        let row = r.t.store.audit_rows().unwrap().pop().unwrap();
        assert_eq!(row.kind, if narrows_only { "agent_def.saved" } else { "agent_def.widened" }, "{name}");
        assert_eq!((row.decider_id.as_deref(), row.target_id.as_str(), row.from_state.as_deref(), row.to_state.as_deref()), (Some(r.desk.id()), id.as_str(), Some("available"), Some("paused")), "{name}");
        assert_eq!((row.rev_before, row.rev_after, row.outcome.as_deref()), (Some(i64::from(d.version)), Some(i64::from(done.version)), Some(done.limits_hash.as_str())), "{name}");
        let ev = events(&r, "agent_def.saved");
        assert_eq!(ev.len(), evs + 1, "{name}");
        assert_eq!(ev.last().unwrap()["data"], json!({ "role": id, "version": done.version, "state": "paused", "decider": r.desk.id() }), "{name}");
        // a paused definition stays paused after a change; only the owner's available ends it
        let again = edit(&r, &id, |a| a.notes.memory = "m".into()).unwrap();
        assert_eq!(again.state, AgentState::Paused, "{name}");
        let live = move_to(&r, &again, AgentState::Available).unwrap();
        assert_eq!(live.state, AgentState::Available, "{name}");
    }
}

#[test]
fn a_change_of_a_stored_only_field_or_a_reorder_or_the_same_value_does_not_pause_or_write() {
    let r = rig("a12-no");
    let d = available(&r, "dev");
    let rows = kinds(&r).len();
    let same = edit(&r, "dev", |_| {}).unwrap();
    assert_eq!(same, d, "a value equal to the stored one answers the record");
    let swapped = edit(&r, "dev", |a| {
        a.limits.ceiling.allow.reverse();
        a.limits.ceiling.allow.push("Grep".into());
    })
    .unwrap();
    assert_eq!(swapped, d, "a reorder with a duplicate is the same value");
    untouched(&r, rows, "dev", d.version);
    for put in [
        (|a: &mut AgentDefSave| a.notes.system_prompt = "s".into()) as fn(&mut AgentDefSave),
        |a| a.notes.rules = vec![SkillRef { scope: "global".into(), name: "r".into() }],
        |a| a.notes.memory = "m".into(),
        |a| a.notes.delegation = "d".into(),
        |a| a.notes.output_contract = "o".into(),
        |a| a.notes.evaluation = "e".into(),
    ] {
        assert_eq!(edit(&r, "dev", put).unwrap().state, AgentState::Available);
    }
    // the decider of the availability stays the one that moved it: a stored-only change decides nothing
    assert_eq!(current(&r, "dev").decided_at, d.decided_at);
}

#[test]
fn the_events_saved_and_moved_name_the_key_that_proved_the_connection_with_two_accepted_keys() {
    let r = rig("a12-two");
    let b = second_desktop(&r);
    assert_ne!(b.id(), r.desk.id());
    role(&r, "dev", "You build.");
    let d = r.t.agent_def_save(&req("dev"), &b).unwrap();
    assert_eq!(events(&r, "agent_def.saved").last().unwrap()["data"]["decider"], b.id());
    let live = r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: d.version, to: AgentState::Available }, &b).unwrap();
    assert_eq!(events(&r, "agent_def.moved").last().unwrap()["data"], json!({ "role": "dev", "version": live.version, "from": "configured", "to": "available", "decider": b.id() }));
    assert_eq!(live.decider_id.as_deref(), Some(b.id()), "a change proved with key B records B");
    // key A pauses it by a widening save: the save's event names A
    let p = r.t.agent_def_save(&AgentDefSave { version: live.version, limits: AgentLimits { runtime: "claude".into(), ..limits() }, notes: AgentNotes::default(), role: "dev".into() }, &r.desk).unwrap();
    assert_eq!((p.state, p.decider_id.as_deref()), (AgentState::Paused, Some(r.desk.id())));
    assert_eq!(events(&r, "agent_def.saved").last().unwrap()["data"]["decider"], r.desk.id());
    let rows = r.t.store.audit_rows().unwrap();
    assert_eq!(rows.iter().filter(|x| x.kind.starts_with("agent_def") && x.decider_id.as_deref() == Some(b.id())).count(), 2);
}

// ============================ AC13: delete and the tombstone ============================

fn deleted_rows(r: &Rig) -> usize {
    kinds(r).iter().filter(|k| *k == "agent_def.deleted").count()
}

#[test]
fn deleting_a_role_is_refused_while_its_record_is_available_or_paused_and_takes_a_draft_or_configured_record_with_it() {
    let r = rig("a13");
    in_state(&r, "live", AgentState::Available);
    let e = r.t.role_delete_by("live", Some(&r.desk)).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs);
    assert!(r.t.store.wf_role_get("live").unwrap().is_some() && r.t.store.agent_def_get("live").unwrap().is_some(), "nothing was removed");
    let p = move_to(&r, &current(&r, "live"), AgentState::Paused).unwrap();
    assert_eq!(r.t.role_delete_by("live", Some(&r.desk)).unwrap_err().code, ErrorCode::InvalidArgs);
    assert_eq!(p.state, AgentState::Paused);
    assert_eq!(deleted_rows(&r), 0, "a refused delete writes no row");
    for (id, st) in [("draft", AgentState::Draft), ("conf", AgentState::Configured)] {
        in_state(&r, id, st);
        r.t.role_delete_by(id, Some(&r.desk)).unwrap();
        assert!(r.t.store.wf_role_get(id).unwrap().is_none() && r.t.store.agent_def_get(id).unwrap().is_none(), "{id}: both rows are gone");
    }
    assert_eq!(deleted_rows(&r), 2, "one row for each delete");
    let row = r.t.store.audit_rows().unwrap().into_iter().rev().find(|x| x.kind == "agent_def.deleted").unwrap();
    assert_eq!((row.actor.as_str(), row.decider_id.as_deref(), row.target_id.as_str()), ("desktop", Some(r.desk.id()), "conf"));
    assert_eq!(events(&r, "agent_def.deleted").len(), 2);
    assert_eq!(events(&r, "agent_def.deleted")[0]["data"], json!({ "role": "draft", "decider": r.desk.id() }));
}

#[test]
fn a_terminated_record_outlives_its_role_as_a_tombstone_and_governs_any_role_that_comes_back_under_its_id() {
    let r = rig("a13-tomb");
    role(&r, "dev", "You build.");
    flow(&r, "wf-a", "dev");
    r.t.workflow_delete("wf-a").unwrap();
    let d = make(&r, "dev");
    let live = move_to(&r, &d, AgentState::Available).unwrap();
    let term = move_to(&r, &live, AgentState::Terminated).unwrap();
    r.t.role_delete_by("dev", Some(&r.desk)).unwrap();
    assert!(r.t.store.wf_role_get("dev").unwrap().is_none(), "the Role is gone");
    let tomb = current(&r, "dev");
    assert_eq!((tomb.state, tomb.version, tomb.limits.clone()), (AgentState::Terminated, term.version, term.limits.clone()), "the record is kept, as it was");
    assert_eq!(deleted_rows(&r), 1);
    let ghost = Role { id: "dev".into(), name: "Dev".into(), instruction: "x".into(), ..Default::default() };
    // a new Role under the id by role.save is refused, and the message names the reason
    let e = r.t.role_save_by(&ghost, Some(&r.desk)).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs);
    assert!(e.message.contains("agent đã chấm dứt"), "{}", e.message);
    assert!(r.t.store.wf_role_get("dev").unwrap().is_none());
    // a Role that comes back by an import (no Role of that id exists, so it keeps its id) and by the store's own write is governed by the record
    let wf = Workflow { id: "wf-b".into(), name: "B".into(), description: String::new(), stages: vec![Stage { id: "s1".into(), name: "S".into(), arrangement: Arrangement::Sequence, mode: StageMode::Manual, steps: vec![WorkflowStep { id: "a".into(), role: "dev".into(), task: "t".into() }], fix_loop: None, gate: String::new(), push: false }], builtin: None };
    let back = r.t.workflow_import(&WorkflowBundle { version: SCHEMA_VERSION, workflow: wf.clone(), roles: vec![ghost.clone()] }).unwrap();
    assert!(r.t.store.wf_role_get("dev").unwrap().is_some(), "it came back under the id");
    assert_eq!(save(&r, &AgentDefSave { version: tomb.version, ..req("dev") }).unwrap_err().code, ErrorCode::InvalidArgs, "agent_def.save refuses it");
    assert_eq!(move_to(&r, &tomb, AgentState::Available).unwrap_err().code, ErrorCode::InvalidArgs, "and agent_def.move");
    assert_eq!(current(&r, "dev").state, AgentState::Terminated, "agent_def.list answers it terminated");
    let (_, map) = r.t.content_now(&wf, std::slice::from_ref(&ghost));
    assert_eq!(map["dev"], term.limits, "its limits are in the hash");
    // the same by the store's write that an extension makes, after the Role is deleted again
    r.t.workflow_delete(&back.id).unwrap();
    r.t.role_delete_by("dev", Some(&r.desk)).unwrap();
    assert_eq!(deleted_rows(&r), 2);
    r.t.store.wf_apply(std::slice::from_ref(&ghost), &[]).unwrap();
    assert_eq!(current(&r, "dev").state, AgentState::Terminated);
    assert_eq!(save(&r, &AgentDefSave { version: tomb.version, ..req("dev") }).unwrap_err().code, ErrorCode::InvalidArgs);
    assert_eq!(r.t.content_now(&wf, std::slice::from_ref(&ghost)).1.len(), 1);
}

// ============================ AC15, AC16: who decides ============================

#[test]
fn only_the_proven_accepted_desktop_changes_a_definition_every_other_decider_is_refused_and_nothing_is_written() {
    let r = rig("a15");
    let d = make(&r, "dev");
    let rows = kinds(&r).len();
    let other_key = crate::host_proto::proof::DesktopKey::ensure(&r.d, "unlisted").unwrap();
    let unlisted = ItemDecider::from_proven_key(&other_key.public());
    let deciders = [
        ("a paired phone", ItemDecider::raw("phone:dev-1", "dev-1")),
        ("a phone named by its name", ItemDecider::raw("phone:Ike", "Ike")),
        ("a rule", ItemDecider::raw("rule:hm-1", "hm-1")),
        ("an extension", ItemDecider::raw("extension:ext-1", "ext-1")),
        ("the chat bot", ItemDecider::raw("discord", "discord")),
        ("a Plan", ItemDecider::raw("plan:pl-1", "pl-1")),
        ("the host itself", ItemDecider::raw("host", "host")),
        ("a desktop whose key is not accepted", unlisted),
        ("a desktop with an empty id", ItemDecider::raw("desktop", "")),
        ("nobody", ItemDecider::raw("", "")),
    ];
    for (who, by) in deciders {
        let a = AgentDefSave { version: d.version, notes: AgentNotes { memory: "m".into(), ..Default::default() }, ..req("dev") };
        assert_eq!(r.t.agent_def_save(&a, &by).unwrap_err().code, ErrorCode::Forbidden, "{who}: save");
        assert_eq!(r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: d.version, to: AgentState::Available }, &by).unwrap_err().code, ErrorCode::Forbidden, "{who}: move");
        assert_eq!(r.t.agent_def_list(&by).unwrap_err().code, ErrorCode::Forbidden, "{who}: list");
        assert_eq!(r.t.agent_def_save(&req("qa"), &by).unwrap_err().code, ErrorCode::Forbidden, "{who}: create");
    }
    untouched(&r, rows, "dev", d.version);
    assert_eq!(current(&r, "dev"), d);
}

#[test]
fn each_availability_change_stores_the_decider_and_the_time_in_the_same_write_even_when_the_event_log_fails() {
    let r = rig("a16");
    let b = second_desktop(&r);
    let d = make(&r, "dev");
    assert_eq!((d.decided_by.clone(), d.decider_id.clone(), d.decided_at.clone()), (None, None, None));
    r.log.fail_kind_for_tests(Some("agent_def.moved"));
    let live = r.t.agent_def_move(&AgentDefMove { role: "dev".into(), version: d.version, to: AgentState::Available }, &b).unwrap();
    r.log.fail_kind_for_tests(None);
    assert!(events(&r, "agent_def.moved").is_empty(), "the log failed");
    let stored = r.t.store.agent_def_get("dev").unwrap().unwrap();
    assert_eq!((stored.state.as_str(), stored.decided_by.as_deref(), stored.decider_id.as_deref()), ("available", Some("desktop"), Some(b.id())), "the record holds them anyway");
    assert!(stored.decided_at.is_some() && live.decided_at == stored.decided_at);
    let paused = move_to(&r, &live, AgentState::Paused).unwrap();
    assert_eq!(paused.decider_id.as_deref(), Some(r.desk.id()), "the next one is key A's");
}

// ============================ AC22: the audit key ============================

#[test]
fn with_a_locked_key_store_becoming_available_and_a_widening_are_refused_and_change_nothing_and_every_closing_change_is_written_unchained() {
    let r = rig("a22");
    let d = available(&r, "dev");
    let draft = make(&r, "conf");
    let n = restarted(&r);
    n.keys.answer(KeyMode::Locked);
    let rows = kinds(&n).len();
    // opening: a move to available and a widening save
    let e = n.t.agent_def_move(&AgentDefMove { role: "conf".into(), version: draft.version, to: AgentState::Available }, &n.desk).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    let w = AgentDefSave { version: d.version, limits: AgentLimits { runtime: "claude".into(), ..limits() }, notes: AgentNotes::default(), role: "dev".into() };
    assert_eq!(n.t.agent_def_save(&w, &n.desk).unwrap_err().code, ErrorCode::Forbidden);
    assert_eq!((kinds(&n).len(), current(&n, "conf").version, current(&n, "dev").version, current(&n, "dev").state), (rows, draft.version, d.version, AgentState::Available), "nothing changed");
    // closing: a narrowing, a stored-only change and the Role's own save (written unchained), then a pause and a terminate
    let narrowed = edit(&n, "dev", |a| a.limits.ceiling.allow.retain(|t| t != "Read")).unwrap();
    assert_eq!(narrowed.state, AgentState::Paused, "a narrowing pauses an available one");
    let noted = edit(&n, "dev", |a| a.notes.memory = "m".into()).unwrap();
    role(&n, "dev", "You build, locked.");
    n.t.role_save_by(&Role { id: "dev".into(), name: "dev".into(), instruction: "again".into(), ..Default::default() }, Some(&n.desk)).unwrap();
    let live_conf = move_to(&r, &draft, AgentState::Available).unwrap();
    let p = move_to(&n, &current(&n, "conf"), AgentState::Paused).unwrap();
    let t = move_to(&n, &p, AgentState::Terminated).unwrap();
    assert_eq!((t.state, live_conf.state, noted.state), (AgentState::Terminated, AgentState::Available, AgentState::Paused));
    let unchained: Vec<String> = n.t.store.audit_rows().unwrap().into_iter().skip(rows).filter(|x| !x.keyed).map(|x| x.kind).collect();
    assert!(unchained.iter().all(|k| k.starts_with("agent_def.")) && unchained.len() >= 5, "{unchained:?}");
    for k in ["agent_def.saved", "agent_def.paused", "agent_def.terminated"] {
        assert!(unchained.iter().any(|x| x == k), "{k} {unchained:?}");
    }
    assert!(!unchained.iter().any(|x| x == "agent_def.widened" || x == "agent_def.available"), "an opening row is never unchained");
}

#[test]
fn with_no_key_store_nothing_is_refused_and_a_row_that_cannot_be_written_leaves_the_state_as_it_was() {
    let r = rig("a22-none");
    r.t.audit_source_for_tests(KeySource::NoStore);
    let d = available(&r, "dev");
    assert_eq!(d.state, AgentState::Available);
    let w = edit(&r, "dev", |a| a.limits.ceiling.allow.push("Edit".into())).unwrap();
    assert_eq!(w.state, AgentState::Paused);
    assert!(r.t.store.audit_rows().unwrap().iter().filter(|x| x.kind.starts_with("agent_def")).all(|x| x.key_id.as_deref() == Some("none")), "no-store rows");
    // the audit write fails: the change does not happen
    let rows = kinds(&r).len();
    r.t.store.fail_audit_for_tests(true);
    assert!(move_to(&r, &w, AgentState::Available).is_err());
    assert!(edit(&r, "dev", |a| a.notes.memory = "m".into()).is_err());
    assert!(r.t.role_save_by(&Role { id: "dev".into(), name: "dev".into(), instruction: "z".into(), ..Default::default() }, Some(&r.desk)).is_err());
    assert!(r.t.role_delete_by("dev", Some(&r.desk)).is_err());
    r.t.store.fail_audit_for_tests(false);
    untouched(&r, rows, "dev", w.version);
    assert_eq!(current(&r, "dev").state, AgentState::Paused);
    assert_eq!(r.t.store.wf_role_get("dev").unwrap().unwrap().instruction, "You build.", "the Role did not change either");
}

#[test]
fn a_usable_key_chains_the_rows_of_a_definition_and_the_chain_verifies() {
    let r = rig("a22-chain");
    let d = available(&r, "dev");
    edit(&r, "dev", |a| a.limits.ceiling.allow.push("Edit".into())).unwrap();
    role(&r, "dev", "changed");
    let live = move_to(&r, &current(&r, "dev"), AgentState::Available).unwrap();
    move_to(&r, &live, AgentState::Terminated).unwrap();
    r.t.role_delete_by("dev", Some(&r.desk)).unwrap();
    let rows = r.t.store.audit_rows().unwrap();
    assert!(rows.iter().filter(|x| x.kind.starts_with("agent_def")).all(|x| x.keyed), "chained");
    assert_eq!(rows.iter().filter(|x| x.kind.starts_with("agent_def")).count(), 7, "create, available, widened, role save, available, terminated, delete");
    assert_eq!(r.t.audit_verify("desktop").unwrap().status, crate::host_proto::audit::AuditStatus::Ok);
    assert_eq!(d.version, 2);
}

// ============================ AC24: the Role keeps its shape ============================

#[test]
fn the_roles_wire_shape_and_its_answers_are_the_same_with_a_record_and_without() {
    let r = rig("a24");
    let plain = Role { id: "dev".into(), name: "Dev".into(), instruction: "You build.".into(), ..Default::default() };
    assert_eq!(serde_json::to_value(&plain).unwrap(), json!({ "avoidMcp": [], "done": "", "id": "dev", "inputs": "", "instruction": "You build.", "keys": [], "mcp": [], "name": "Dev", "outputs": "", "summary": "" }));
    role(&r, "dev", "You build.");
    let before = serde_json::to_value(r.t.role_list().unwrap()).unwrap();
    save(&r, &req("dev")).unwrap();
    assert_eq!(serde_json::to_value(r.t.role_list().unwrap()).unwrap(), before, "role.list does not show a record");
    assert_eq!(serde_json::to_value(r.t.role_save(&plain).unwrap()).unwrap(), serde_json::to_value(&plain).unwrap(), "role.save answers the Role as it was sent");
}

// ============================ AC25, AC34: scans ============================

fn host_files() -> Vec<(String, String)> {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, String)>) {
        for e in std::fs::read_dir(dir).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(&p, base, out);
            } else if p.extension().is_some_and(|x| x == "rs") {
                let rel = p.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
                out.push((rel, std::fs::read_to_string(&p).unwrap()));
            }
        }
    }
    let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("src").join("host");
    let mut out = Vec::new();
    walk(&base, &base, &mut out);
    assert!(out.iter().any(|(p, _)| p == "tasks/agent_defs.rs"), "the scan found the files");
    out
}

/// `word` as a whole word: no letter, digit or `_` on either side.
fn has_word(text: &str, word: &str) -> bool {
    let ident = |c: char| c.is_alphanumeric() || c == '_';
    text.match_indices(word).any(|(i, _)| !text[..i].chars().next_back().is_some_and(ident) && !text[i + word.len()..].chars().next().is_some_and(ident))
}

#[test]
fn the_new_files_name_no_start_function_because_the_module_starts_nothing_it_builds_refusals_the_engine_calls() {
    let files = host_files();
    for file in ["tasks/agent_defs.rs", "store/agent_defs.rs"] {
        let text = &files.iter().find(|(p, _)| p == file).unwrap().1;
        for w in ["wfrun_start", "execution_start", "launch("] {
            assert!(!text.contains(w), "{file} names {w}");
        }
    }
    // V2-3 (AC100, Gate C): the two files of the Đội and the departments start nothing and build no refusal of a start
    for file in ["tasks/teams.rs", "store/teams.rs"] {
        let text = &files.iter().find(|(p, _)| p == file).unwrap_or_else(|| panic!("{file}")).1;
        for w in ["wfrun_start", "execution_start", "launch(", "start_run", "start_terminal", "refuse_"] {
            assert!(!text.contains(w), "{file} names {w}");
        }
    }
    // V2-4 (AC139 b, Gate C): the files of the workflow use, and its wire types, start nothing and build no refusal of a start. The scan is a `contains`,
    // so a doc comment that names one of these words trips it too
    let wire = include_str!("../../host_proto/workflow_use.rs");
    for (file, text) in [("tasks/workflow_uses.rs", &files.iter().find(|(p, _)| p == "tasks/workflow_uses.rs").expect("tasks/workflow_uses.rs").1), ("store/workflow_uses.rs", &files.iter().find(|(p, _)| p == "store/workflow_uses.rs").expect("store/workflow_uses.rs").1), ("host_proto/workflow_use.rs", &wire.to_string())] {
        for w in ["wfrun_start", "execution_start", "launch(", "start_run", "start_terminal", "refuse_"] {
            assert!(!text.contains(w), "{file} names {w}");
        }
    }
}

/// `.field` read as a field: a dot, then the word, then no call and no longer word, and no second dot before it (`..field(` is a struct update).
fn has_field(text: &str, field: &str) -> bool {
    let pat = format!(".{field}");
    text.match_indices(&pat).any(|(i, _)| {
        let after = text[i + pat.len()..].chars().next();
        !text[..i].ends_with('.') && !after.is_some_and(|c| c.is_alphanumeric() || c == '_' || c == '(')
    })
}

#[test]
fn nobody_reads_a_stored_only_field_in_v2_the_accessors_are_named_in_the_files_of_the_record_only() {
    let files = host_files();
    let allowed = ["store.rs", "store/agent_defs.rs", "tasks/agent_defs.rs", "tasks/agent_defs_tests.rs", "tasks/agent_runs_tests.rs", "tasks/teams_tests.rs", "tasks/workflow_uses_tests.rs", "server.rs", "tests.rs"];
    for (path, text) in &files {
        let hits = ["AgentNotes", "AgentDefRow", "agent_def_get", "agent_def_list"].iter().filter(|w| has_word(text, w)).count() + usize::from(has_word(text, "AgentDef"));
        if hits > 0 {
            assert!(allowed.contains(&path.as_str()), "{path} names a stored-only accessor");
        }
        // the stored column as a field of a row: the two files of the record read it, nobody else (the store reads it in `get_in` for the row)
        if has_field(text, "stored") {
            assert!(["store/agent_defs.rs", "tasks/agent_defs.rs", "tasks/agent_defs_tests.rs"].contains(&path.as_str()), "{path} reads the stored-only column");
        }
        // SQL on the table: the store's file and the migration; the tests that break a row by SQL, and nothing else
        let sql = ["SELECT", "INSERT INTO", "DELETE FROM", "FROM", "JOIN"].iter().any(|k| text.contains(&format!("{k} agent_defs")));
        if sql {
            assert!(["store.rs", "store/agent_defs.rs", "tasks/agent_defs_tests.rs", "tasks/agent_runs_tests.rs", "tasks/teams_tests.rs"].contains(&path.as_str()), "{path} reads the table of the records");
        }
        if text.contains("UPDATE agent_defs") {
            assert!(["store/agent_defs.rs", "tasks/agent_defs_tests.rs", "tasks/agent_runs_tests.rs", "tasks/teams_tests.rs", "tasks/monitors.rs", "tasks/column_rules/trigger_tests.rs"].contains(&path.as_str()), "{path} writes the table of the records");
        }
    }
    // the limit read of the hash never touches the stored-only column
    let store = &files.iter().find(|(p, _)| p == "store/agent_defs.rs").unwrap().1;
    let read = store.split("fn reads_in").nth(1).and_then(|t| t.split("/// A new record in draft").next()).unwrap();
    assert!(!read.contains("stored"), "the start read reads `enforced` only");
    let records = record_words();
    for path in ["steprun.rs", "tasks.rs", "tasks/engine.rs", "tasks/orchestrator.rs", "grant.rs", "plan.rs", "ceiling.rs"] {
        let text = &files.iter().find(|(p, _)| p == path).unwrap_or_else(|| panic!("{path}")).1;
        assert!(!has_word(text, "AgentNotes") && !has_word(text, "AgentDef"), "{path}");
        // V2-3 (AC101): nobody on the run path reads an Đội or a department
        assert!(!records.iter().any(|w| has_word(text, w)), "{path} names a record of the Đội or the departments");
    }
    assert!(files.iter().filter(|(p, _)| p.starts_with("runtime/")).all(|(_, t)| !has_word(t, "AgentNotes") && !has_word(t, "AgentDef")), "no runtime adapter reads a definition");
    assert!(files.iter().filter(|(p, _)| p.starts_with("runtime/")).all(|(_, t)| !records.iter().any(|w| has_word(t, w))), "no runtime adapter reads a record of the Đội or the departments");
    // the hash has one path: `content_of(` is private to the module and its tests (S2)
    for (path, text) in &files {
        if text.contains("content_of(") {
            assert!(["tasks/agent_defs.rs", "tasks/agent_defs_tests.rs"].contains(&path.as_str()), "{path} hashes without the limits");
        }
    }
}

#[test]
fn the_record_scan_finds_a_word_only_as_a_whole_word() {
    assert!(has_word("a AgentDef b", "AgentDef") && has_word("(AgentDef)", "AgentDef"));
    assert!(!has_word("AgentDefSave", "AgentDef") && !has_word("an_AgentDef", "AgentDef"));
}

#[test]
fn the_field_scan_reads_a_field_and_not_a_call_or_a_struct_update() {
    assert!(has_field("let x = row.stored;", "stored") && has_field("p.stored, a", "stored") && has_field("a.stored)", "stored"));
    assert!(!has_field("..stored(&t)", "stored") && !has_field("row.stored_at", "stored") && !has_field("a.stored(x)", "stored"));
}

// ============================ the state word, the tombstones, the size of the list ============================

#[test]
fn a_state_word_the_host_does_not_know_is_an_unreadable_record_never_a_draft_and_nothing_is_changed_or_deleted_by_it() {
    let r = rig("odd-state");
    let d = make(&r, "dev");
    r.t.store.conn_for_tests().execute("UPDATE agent_defs SET state = 'sleeping' WHERE role_id = 'dev'", []).unwrap();
    let rows = kinds(&r).len();
    assert_eq!(r.t.agent_def_list(&r.desk).unwrap().unreadable, vec![AgentUnreadable { role: "dev".into(), version: d.version }], "V2-2: answered in a list of its own, not a failure");
    assert_eq!(save(&r, &AgentDefSave { version: d.version, notes: AgentNotes { memory: "m".into(), ..Default::default() }, ..req("dev") }).unwrap_err().code, ErrorCode::Internal);
    assert_eq!(move_to(&r, &d, AgentState::Available).unwrap_err().code, ErrorCode::Internal);
    assert_eq!(r.t.role_delete_by("dev", Some(&r.desk)).unwrap_err().code, ErrorCode::Internal, "a Role's delete does not take a record it cannot read");
    assert_eq!(r.t.role_save_by(&Role { id: "dev".into(), name: "dev".into(), instruction: "z".into(), ..Default::default() }, Some(&r.desk)).unwrap_err().code, ErrorCode::Internal);
    assert!(r.t.store.wf_role_get("dev").unwrap().is_some() && r.t.store.agent_def_get("dev").unwrap().is_some());
    assert_eq!(r.t.store.wf_role_get("dev").unwrap().unwrap().instruction, "You build.");
    assert_eq!(kinds(&r).len(), rows, "no row");
    // and the store alone refuses it too: only a draft goes with its Role
    let n = NewRow::new("agent_def.deleted", "desktop", Some("fp"), "agent_def", "dev");
    assert_eq!(r.t.store.wf_role_delete_def("dev", &Signer::test(), &n).unwrap(), DefDelete::Blocked);
}

#[test]
fn terminating_drops_the_stored_only_texts_and_keeps_the_limits_and_their_hash() {
    let r = rig("terminate-drops");
    role(&r, "dev", "You build.");
    let d = save(&r, &AgentDefSave { notes: AgentNotes { system_prompt: "s".into(), memory: "m".into(), rules: vec![SkillRef { scope: "global".into(), name: "r".into() }], ..Default::default() }, ..req("dev") }).unwrap();
    assert_eq!(d.notes.memory, "m");
    let t = move_to(&r, &d, AgentState::Terminated).unwrap();
    assert_eq!((t.limits.clone(), t.limits_hash.clone(), t.state), (d.limits.clone(), d.limits_hash.clone(), AgentState::Terminated));
    assert_eq!(t.notes, AgentNotes::default(), "no text is kept");
    assert_eq!(r.t.store.agent_def_get("dev").unwrap().unwrap().stored, serde_json::to_string(&AgentNotes::default()).unwrap());
    assert!(!dump(&r, "agent_defs").contains("\"m\""), "the text is gone from the row");
    // the version, the decider and the hash of the rule stay what they were
    assert_eq!(t.version, d.version + 1);
    let w = flow(&r, "wf-a", "dev");
    assert_eq!(r.t.content_now(&w, &[r.t.store.wf_role_get("dev").unwrap().unwrap()]).1["dev"], d.limits);
}

#[test]
fn a_role_delete_that_would_keep_one_more_tombstone_than_the_cap_is_refused_and_the_role_and_the_record_stay() {
    let r = rig("tombstone-cap");
    let mut made = vec![];
    for i in 0..=crate::host::store::TOMBSTONES_MAX {
        let id = format!("r{i}");
        let d = make(&r, &id);
        made.push(move_to(&r, &d, AgentState::Terminated).unwrap());
    }
    for d in &made[..crate::host::store::TOMBSTONES_MAX] {
        r.t.role_delete_by(&d.role, Some(&r.desk)).unwrap();
    }
    let last = made.last().unwrap().role.clone();
    let rows = kinds(&r).len();
    let e = r.t.role_delete_by(&last, Some(&r.desk)).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs, "{e:?}");
    assert!(r.t.store.wf_role_get(&last).unwrap().is_some() && r.t.store.agent_def_get(&last).unwrap().is_some());
    assert_eq!(kinds(&r).len(), rows, "no row");
    // a Role that has no record, or a draft, is no tombstone
    role(&r, "plain", "x");
    r.t.role_delete("plain").unwrap();
    role(&r, "drafty", "");
    save(&r, &req("drafty")).unwrap();
    r.t.role_delete_by("drafty", Some(&r.desk)).unwrap();
    assert!(r.t.store.agent_def_get("drafty").unwrap().is_none());
}

/// The largest limits a save is accepted with: words of 128 bytes are added to the tool lists and the permission modes for as long as the bounds of a
/// save (the size of a Grant among them) let them in.
fn biggest_limits() -> AgentLimits {
    let word = |p: &str, i: usize| format!("{p}{i:02}{}", "a".repeat(128 - p.len() - 2));
    let sound = |l: &AgentLimits| validate_def(&AgentDefSave { limits: l.clone(), ..req("dev") }, &|n| n == "fake").is_ok();
    let mut l = limits();
    for i in 0..32 {
        for (which, p) in [(0, "t"), (1, "d"), (2, "p")] {
            let mut next = l.clone();
            let list = match which {
                0 => &mut next.ceiling.allow,
                1 => &mut next.ceiling.deny,
                _ => &mut next.ceiling.permission_modes,
            };
            list.push(word(p, i));
            if sound(&next) {
                l = next;
            }
        }
    }
    l
}

#[test]
fn the_list_of_the_worst_case_fits_one_frame_64_records_of_the_largest_size_and_the_tombstone_cap() {
    let r = rig("worst");
    let big = biggest_limits();
    assert!(serde_json::to_string(&big).unwrap().len() > 3000, "the limits are near the bound of a Grant");
    // the tombstones first: a Role that is terminated and deleted, as many as the cap lets
    for i in 0..crate::host::store::TOMBSTONES_MAX {
        let id = format!("z{i:02}");
        role(&r, &id, "x");
        let d = save(&r, &AgentDefSave { limits: big.clone(), ..req(&id) }).unwrap();
        move_to(&r, &d, AgentState::Terminated).unwrap();
        r.t.role_delete_by(&id, Some(&r.desk)).unwrap();
    }
    // then 64 Roles, each with a record that fills what a record may be: the limits and texts to the bound
    for i in 0..crate::host::workflow::ROLES_MAX {
        let id = format!("r{i:02}");
        role(&r, &id, "x");
        let mut a = AgentDefSave { limits: big.clone(), ..req(&id) };
        let mut room = RECORD_MAX - serde_json::to_string(&json!({ "limits": a.limits, "notes": a.notes })).unwrap().len();
        for (text, cap) in [(&mut a.notes.system_prompt, SYSTEM_PROMPT_MAX), (&mut a.notes.memory, NOTE_MAX), (&mut a.notes.delegation, NOTE_MAX), (&mut a.notes.output_contract, NOTE_MAX), (&mut a.notes.evaluation, NOTE_MAX)] {
            let n = room.min(cap);
            *text = "m".repeat(n);
            room -= n;
        }
        let made = save(&r, &a).unwrap_or_else(|e| panic!("{id}: {e:?}"));
        if i % 2 == 0 {
            move_to(&r, &made, AgentState::Available).unwrap();
        }
    }
    let list = r.t.agent_def_list(&r.desk).unwrap();
    assert_eq!(list.agents.len(), crate::host::workflow::ROLES_MAX + crate::host::store::TOMBSTONES_MAX);
    let body = serde_json::to_string(&list).unwrap();
    let frame = crate::host_proto::Response::ok(1, &list);
    let bytes = crate::host_proto::encode(&crate::host_proto::Frame::Res(frame)).unwrap().len();
    assert!(body.len() < crate::host_proto::MAX_FRAME - 16 * 1024, "the list is {} bytes", body.len());
    assert!(bytes < crate::host_proto::MAX_FRAME, "the frame is {bytes} bytes");
}

// ============================ the tombstone and the paths that bring a Role back ============================

fn tombstone(r: &Rig, id: &str) -> AgentDef {
    let live = available(r, id);
    let term = move_to(r, &live, AgentState::Terminated).unwrap();
    r.t.role_delete_by(id, Some(&r.desk)).unwrap();
    assert!(r.t.store.wf_role_get(id).unwrap().is_none());
    term
}

/// What a workflow made of `role` hashes to now, with the Role as it is in the store.
fn hashed(r: &Rig, role: &str) -> (String, BTreeMap<String, AgentLimits>) {
    let w = Workflow { id: "wf-probe".into(), ..fixture().0 };
    let w = Workflow { stages: vec![Stage { steps: vec![WorkflowStep { id: "a".into(), role: role.into(), task: "t".into() }], ..w.stages[0].clone() }], ..w };
    let roles: Vec<Role> = r.t.store.wf_roles().unwrap().into_iter().filter(|x| x.id == role).collect();
    r.t.content_now(&w, &roles)
}

#[test]
fn a_framework_import_that_brings_a_role_back_under_a_tombstoned_id_is_governed_by_the_record_and_the_rule_hash_still_pins_it() {
    let r = rig("tomb-framework");
    let term = tombstone(&r, "dev");
    assert!(hashed(&r, "dev").1.is_empty(), "no Role, no limits in a hash of a workflow that names it (the Role is not read)");
    let back = Role { id: "dev".into(), name: "Dev".into(), instruction: "came back".into(), ..Default::default() };
    let got = r.t.framework_import(&FrameworkImport { roles: vec![back], workflows: vec![] }).unwrap();
    assert_eq!(got.roles, 1);
    assert_eq!(r.t.store.wf_role_get("dev").unwrap().unwrap().instruction, "came back");
    let cur = current(&r, "dev");
    assert_eq!((cur.state, cur.version, cur.limits.clone()), (AgentState::Terminated, term.version, term.limits.clone()), "the record is as it was");
    let (hash, map) = hashed(&r, "dev");
    assert_eq!(map["dev"], term.limits, "the limits of the record are in the hash of a rule that uses the Role");
    assert!(!hash.is_empty());
    assert_eq!(save(&r, &AgentDefSave { version: cur.version, ..req("dev") }).unwrap_err().code, ErrorCode::InvalidArgs);
    assert_eq!(move_to(&r, &cur, AgentState::Available).unwrap_err().code, ErrorCode::InvalidArgs);
}

#[test]
fn an_extension_write_that_brings_a_role_back_under_a_tombstoned_id_is_governed_by_the_record_and_the_rule_hash_still_pins_it() {
    let r = rig("tomb-extension");
    let term = tombstone(&r, "dev");
    let ext: Extension = serde_json::from_value(json!({ "id": "ext-1", "name": "E", "version": "1", "description": "", "source": "s", "permissions": { "level": "read" }, "workflows": [], "roles": ["dev"], "installedAt": "2026-12-15T00:00:00Z" })).unwrap();
    let back = Role { id: "dev".into(), name: "Dev".into(), instruction: "from the extension".into(), ..Default::default() };
    r.t.store.ext_apply("ext-1", Some((&ext, None)), &[], &[], &[back], &[]).unwrap();
    assert!(r.t.store.wf_role_get("dev").unwrap().is_some(), "it came back under the id");
    let cur = current(&r, "dev");
    assert_eq!((cur.state, cur.version, cur.limits.clone()), (AgentState::Terminated, term.version, term.limits.clone()));
    assert_eq!(hashed(&r, "dev").1["dev"], term.limits, "the rule hash pins it");
    assert_eq!(save(&r, &AgentDefSave { version: cur.version, ..req("dev") }).unwrap_err().code, ErrorCode::InvalidArgs);
    assert_eq!(move_to(&r, &cur, AgentState::Paused).unwrap_err().code, ErrorCode::InvalidArgs);
    // the extension is removed and the Role goes with it: the record is a tombstone again and still in force
    r.t.store.ext_apply("ext-1", None, &[], &["dev".to_string()], &[], &[]).unwrap();
    assert!(r.t.store.wf_role_get("dev").unwrap().is_none());
    assert_eq!(current(&r, "dev").state, AgentState::Terminated);
}

// ============================ V2-3: the Đội and the departments (AC99, AC100, AC101) ============================

/// The names of the records and of the store functions that read or write them. A dot after the first letter keeps each of them from being a whole
/// word in this file, which the scan reads too.
fn record_words() -> Vec<String> {
    [
        "T.eam", "T.eamSave", "T.eamRow", "T.eamsOk", "T.eamOk", "T.eamShape", "T.eamField", "T.eamWrite", "D.epartment", "D.epartmentSave", "D.epartmentRow", "D.epartmentsOk", "D.epartmentOk",
        "M.emberState", "R.ecordDelete", "R.ecordRef", "t.eams_read", "d.epartments_read", "t.eam_check", "d.epartment_check", "t.eam_save", "d.epartment_save", "t.eam_delete", "d.epartment_delete",
        "t.eam_list", "d.epartment_list",
    ]
    .iter()
    .map(|w| w.replace('.', ""))
    .collect()
}

/// The files of the feature: the only ones that name its records or hold its SQL (`tasks/teams_tests.rs` and `store.rs` hold SQL too, see `sql_on_records`).
const TEAM_FILES: [&str; 9] = [
    "tasks/teams.rs",
    "tasks/teams_tests.rs",
    "store/teams.rs",
    "server.rs",
    "roles.rs",
    "tests.rs",
    // V2-4 (18.7 3): the files of the workflow use reuse the delete and unreadable-entry types of the records, and its tests make departments and Đội
    "tasks/workflow_uses.rs",
    "tasks/workflow_uses_tests.rs",
    "store/workflow_uses.rs",
];

/// Whether `text` holds SQL on the two tables: any case, any run of white space (a line break too), a quoted name, and every verb that reaches a table
/// (`from`, `join`, `into` which is `insert into`, `insert or replace into` and `replace into` alike, `update`, `table`, `on`). The name must end there.
fn sql_on_records(text: &str) -> bool {
    sql_on(text, &["teams", "departments"])
}

/// The same for any tables: the scan of the workflow use (V2-4) reads `workflow_uses` with it. A longer name that starts with the table's (an index
/// `workflow_uses_one`) is not the table.
fn sql_on(text: &str, tables: &[&str]) -> bool {
    let flat: String = text.chars().filter(|c| !matches!(c, '"' | '`' | '[' | ']' | '\\')).collect::<String>().to_lowercase().split_whitespace().collect::<Vec<_>>().join(" ");
    ["from", "join", "into", "update", "table", "on"].iter().any(|verb| {
        tables.iter().any(|table| {
            let pat = format!("{verb} {table}");
            flat.match_indices(&pat).any(|(i, _)| !flat[i + pat.len()..].chars().next().is_some_and(|c| c.is_alphanumeric() || c == '_') && !flat[..i].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_'))
        })
    })
}

/// What the scan of the Đội and the departments finds wrong in `files` (path under `host/`, text); empty when clean. The checks of AC99 and AC101: the
/// records and their store functions are named, and the SQL on their tables is written, only in the files of the feature; no file of it makes a decider
/// or calls a decision.
fn team_scan_findings(files: &[(String, String)]) -> Vec<String> {
    let records = record_words();
    let field = format!("{}{}", "mem", "bers");
    let mut out = Vec::new();
    for (path, text) in files {
        let own = TEAM_FILES.contains(&path.as_str());
        let named: Vec<&String> = records.iter().filter(|w| has_word(text, w)).collect();
        if !named.is_empty() && !own {
            out.push(format!("{path} names {named:?}"));
        }
        // the field of an Đội's agents is read by the files of the feature only (no scan of the lead: a launcher has a field of that name)
        if has_field(text, &field) && !own {
            out.push(format!("{path} reads the members of an Đội"));
        }
        if sql_on_records(text) && !["store/teams.rs", "store.rs", "tasks/teams_tests.rs", "tasks/workflow_uses_tests.rs"].contains(&path.as_str()) {
            out.push(format!("{path} has SQL on the two tables"));
        }
        // `store.rs` holds the step and its test, which counts rows by SQL, and names no type or function of the feature
        if path == "store.rs" && records.iter().any(|w| has_word(text, w)) {
            out.push("store.rs names a record of the feature".to_string());
        }
        // no decision call and no decider in the new code: a decision path takes its decider as a text, and the feature neither makes one from a lead
        // nor takes the one of another path (`ItemDecider::raw` and `from_proven_key` make one; the server hands it in)
        if path == "tasks/teams.rs" || path == "store/teams.rs" {
            for w in ["_decide(", "_approve(", "_reject(", "ItemDecider::raw(", "from_proven_key("] {
                if text.contains(w) {
                    out.push(format!("{path} holds {w}"));
                }
            }
            if has_word(text, "Decider") {
                out.push(format!("{path} names a Decider"));
            }
        }
    }
    out
}

#[test]
fn the_team_records_are_named_read_and_written_only_by_their_own_files_and_hold_no_decision_call() {
    let files = host_files();
    for p in TEAM_FILES {
        assert!(files.iter().any(|(f, _)| f == p), "the scan found {p}");
    }
    assert_eq!(team_scan_findings(&files), Vec::<String>::new());
    // the first line of each of the six arms of the server holds no decision call and no decider (the one line that makes the decider, `item_off`, is the connection's)
    let server = &files.iter().find(|(p, _)| p == "server.rs").unwrap().1;
    let arms: Vec<&str> = server.lines().filter(|l| l.trim_start().starts_with("Command::T.eam".replace('.', "").as_str()) || l.trim_start().starts_with("Command::D.epartment".replace('.', "").as_str())).collect();
    assert_eq!(arms.len(), 6, "the six arms: {arms:?}");
    for l in arms {
        assert!(l.contains("item_off("), "{l}");
        for w in ["_decide(", "_approve(", "_reject(", "ItemDecider::raw(", "from_proven_key("] {
            assert!(!l.contains(w), "{l}");
        }
        assert!(!has_word(l, "Decider"), "{l}");
    }
}

/// The scan is only worth its name if it fails on an offending line: each case feeds it a fake file, with no file edited.
#[test]
fn the_team_scan_catches_a_fake_offending_line_of_each_kind_and_passes_a_clean_one() {
    let (t, d) = (["tea", "ms"].concat(), ["depart", "ments"].concat());
    let word = |a: &str, b: &str| [a, b].concat();
    let fake = |path: &str, text: String| vec![(path.to_string(), text)];
    let clean = fake("tasks/other.rs", "let x = agent_defs; // the teams of a football club, from teams_tests".to_string());
    assert_eq!(team_scan_findings(&clean), Vec::<String>::new(), "prose that is no SQL passes");
    for (what, path, text) in [
        ("a record named in the run path", "tasks/engine.rs", format!("let r: {} = x;", word("T", "eamOk"))),
        ("a read of the list in the run path", "steprun.rs", format!("self.store.{}();", word("team", "_list"))),
        ("a delete answer type", "grant.rs", format!("fn f(a: {}) {{}}", word("Record", "Delete"))),
        ("an unreadable entry", "plan.rs", format!("let u: {} = x;", word("Record", "Ref"))),
        ("a write outcome", "ceiling.rs", format!("match w {{ {}::Stale => 1 }}", word("T", "eamWrite"))),
        ("the members field", "tasks/orchestrator.rs", format!("let n = t.{};", word("mem", "bers"))),
        ("SQL in lower case", "tasks/api.rs", format!("c.execute(\"delete from {d} where id = 1\")")),
        ("SQL with a line break before the name", "tasks/api.rs", format!("let q = \"SELECT *\n   FROM\n\t{t}\";")),
        ("SQL with a quoted name", "tasks/api.rs", format!("let q = \"SELECT * FROM \\\"{t}\\\"\";")),
        ("INSERT OR REPLACE", "tasks/api.rs", format!("let q = \"INSERT OR REPLACE INTO {t} (id) VALUES (1)\";")),
        ("REPLACE INTO", "tasks/api.rs", format!("let q = \"replace into {d}(id) VALUES (1)\";")),
        ("an UPDATE", "tasks/api.rs", format!("let q = \"Update  {t} SET name = 'x'\";")),
        ("a decider made in the feature", "tasks/teams.rs", "let by = ItemDecider::raw(\"x\", \"y\");".to_string()),
        ("a decider from a proven key in the feature", "store/teams.rs", "let by = ItemDecider::from_proven_key(k);".to_string()),
        ("a decision call in the feature", "tasks/teams.rs", "self.rule_approve(x);".to_string()),
        ("a Decider in the feature", "store/teams.rs", "let by = Decider::desktop();".to_string()),
    ] {
        assert!(!team_scan_findings(&fake(path, text.clone())).is_empty(), "{what}: {text}");
    }
    // the same lines in a file of the feature pass where the feature may hold them
    assert!(team_scan_findings(&fake("store/teams.rs", format!("let q = \"SELECT * FROM {t}\";"))).is_empty());
    assert!(team_scan_findings(&fake("tasks/teams.rs", format!("fn f(a: {}) {{}}", word("Record", "Delete")))).is_empty());
    // and the real tree plus one offending file is one finding
    let mut files = host_files();
    files.push(("tasks/engine.rs.fake".to_string(), format!("let u = {};", word("team", "_list()"))));
    assert_eq!(team_scan_findings(&files).len(), 1);
}

#[test]
fn the_record_scan_of_the_team_files_finds_a_name_only_as_a_whole_word_and_sql_by_its_verb_and_name_end() {
    let w = record_words();
    assert!(w.len() == 26 && w.iter().all(|x| !x.contains('.')));
    let save = &w[1];
    assert!(has_word(&format!("a {save} b"), save) && !has_word(&format!("{save}Ok"), save) && !has_word(&format!("my_{save}"), save));
    let t = ["tea", "ms"].concat();
    for yes in [format!("FROM {t}"), format!("from\n   {t} x"), format!("INSERT OR REPLACE INTO {t}(id)"), format!("DELETE FROM \"{t}\"")] {
        assert!(sql_on_records(&yes), "{yes}");
    }
    for no in [format!("from {t}_tests"), format!("from my_{t}"), format!("{t} from here"), "from agent_defs".to_string(), format!("inton {t}")] {
        assert!(!sql_on_records(&no), "{no}");
    }
}

// ============================ V2-4: the workflow use (AC139 d, AC141) ============================

/// The names of the use records and of the store functions that read or write them (18.7 1). A dot after the first letter keeps each of them from being a
/// whole word in this file, which the scan reads too.
fn use_words() -> Vec<String> {
    [
        "W.orkflowUse", "W.orkflowUseSave", "W.orkflowUsesOk", "W.orkflowUseOk", "U.seFolder", "U.seShape", "U.seField", "U.seWrite", "U.seRow", "U.sePin", "u.se_check", "u.se_save", "u.se_delete", "u.se_delete_check",
        "u.ses_read", "u.se_start_read", "w.orkflow_use_list", "w.orkflow_use_save", "w.orkflow_use_delete",
    ]
    .iter()
    .map(|w| w.replace('.', ""))
    .collect()
}

/// The files of the feature: the only ones that name its records or hold its SQL (`store.rs` holds the step, its test and the run insert).
const USE_FILES: [&str; 7] = ["tasks/workflow_uses.rs", "tasks/workflow_uses_tests.rs", "store/workflow_uses.rs", "server.rs", "roles.rs", "tests.rs", "tasks/engine.rs"];

/// The text of a file without its test module: cut at the `#[cfg(test)]` line that is followed by `mod` or `#[path` (a `#[cfg(test)]` on a statement is kept).
fn without_test_module(text: &str) -> String {
    let lines: Vec<&str> = text.lines().collect();
    let cut = (0..lines.len()).find(|&i| lines[i].trim() == "#[cfg(test)]" && lines.get(i + 1).is_some_and(|n| n.trim_start().starts_with("mod ") || n.trim_start().starts_with("#[path")));
    lines[..cut.unwrap_or(lines.len())].join("\n")
}

/// How many times `text` reads `.field` as a field (the count of `has_field`).
fn field_reads(text: &str, field: &str) -> usize {
    let pat = format!(".{field}");
    text.match_indices(&pat)
        .filter(|(i, _)| {
            let after = text[i + pat.len()..].chars().next();
            !text[..*i].ends_with('.') && !after.is_some_and(|c| c.is_alphanumeric() || c == '_' || c == '(')
        })
        .count()
}

/// What the scan of the workflow use finds wrong in `files` (path under `host/`, text); empty when clean (AC141 1 to 3, AC139 d).
fn use_scan_findings(files: &[(String, String)]) -> Vec<String> {
    let words = use_words();
    let mut out = Vec::new();
    for (path, text) in files {
        let named: Vec<&String> = words.iter().filter(|w| has_word(text, w)).collect();
        if !named.is_empty() && !USE_FILES.contains(&path.as_str()) {
            out.push(format!("{path} names {named:?}"));
        }
        // SQL on the use table: the store file, the step and its test in `store.rs`, and the tests
        if sql_on(text, &["workflow_uses"]) && !["store/workflow_uses.rs", "store.rs", "tasks/workflow_uses_tests.rs"].contains(&path.as_str()) {
            out.push(format!("{path} has SQL on the use table"));
        }
        // no decision call and no decider in the new code
        if path == "tasks/workflow_uses.rs" || path == "store/workflow_uses.rs" {
            for w in ["_decide(", "_approve(", "_reject(", "ItemDecider::raw(", "from_proven_key("] {
                if text.contains(w) {
                    out.push(format!("{path} holds {w}"));
                }
            }
            if has_word(text, "Decider") {
                out.push(format!("{path} names a Decider"));
            }
        }
        // the use store reads the Đội and the department only through the functions of `store/teams.rs`
        if path == "store/workflow_uses.rs" && sql_on_records(text) {
            out.push(format!("{path} has SQL on the Đội or the departments"));
        }
        // the run path names no record of the use
        if (["orchestrator.rs", "steprun.rs", "grant.rs", "ceiling.rs", "plan.rs"].iter().any(|f| path.ends_with(f)) || path.starts_with("runtime/")) && !named.is_empty() {
            out.push(format!("{path} is on the run path and names {named:?}"));
        }
    }
    out
}

#[test]
fn the_use_records_are_named_read_and_written_only_by_their_own_files_and_hold_no_decision_call() {
    let files = host_files();
    for p in USE_FILES {
        assert!(files.iter().any(|(f, _)| f == p), "the scan found {p}");
    }
    assert_eq!(use_scan_findings(&files), Vec::<String>::new());
    let prod: Vec<(String, String)> = files.iter().filter(|(p, _)| !p.ends_with("tests.rs")).map(|(p, t)| (p.clone(), without_test_module(t))).collect();
    // the three bridge functions have one caller file each, pinned by count (a definition is not a caller)
    let callers = |name: &str| -> Vec<(String, usize)> {
        let pat = format!("{name}(");
        let one = |t: &str| t.matches(&pat).count() - t.matches(&format!("fn {pat}")).count();
        prod.iter().map(|(p, t)| (p.clone(), one(t))).filter(|(_, n)| *n > 0).collect()
    };
    assert_eq!(callers("use_start_check"), [("tasks/engine.rs".to_string(), 1)], "the one use check of a start");
    assert_eq!(callers("use_held_in"), [("store.rs".to_string(), 1)], "the re-read in the run's transaction");
    let mut naming = callers("uses_naming");
    naming.sort();
    assert_eq!(naming, [("store/teams.rs".to_string(), 5)], "the guards of the Q21 deletes and moves: four commands' pre-check and write, and the move");
    // the names of the use records are in no file of the run path and `store.rs` names none (no re-export)
    for (path, text) in &prod {
        if path == "store.rs" {
            assert!(!use_words().iter().any(|w| has_word(text, w)), "store.rs names a use record");
        }
    }
    // the three arms of the server hold no decision call and no decider (the one line that makes the decider, `item_off`, is the connection's)
    let server = &files.iter().find(|(p, _)| p == "server.rs").unwrap().1;
    let arms: Vec<&str> = server.lines().filter(|l| l.trim_start().starts_with("Command::W.orkflowUse".replace('.', "").as_str())).collect();
    assert_eq!(arms.len(), 3, "the three arms: {arms:?}");
    for l in arms {
        assert!(l.contains("item_off("), "{l}");
        for w in ["_decide(", "_approve(", "_reject(", "ItemDecider::raw(", "from_proven_key("] {
            assert!(!l.contains(w), "{l}");
        }
        assert!(!has_word(l, "Decider"), "{l}");
    }
    // the production counts of the deciders are what they were before this step (a use start makes no decider of its own)
    let count = |pat: &str| -> usize { prod.iter().map(|(_, t)| t.matches(pat).count()).sum() };
    let (by, lit) = (count("Decider::by("), count("Decider {"));
    assert!(by > 0 && lit > 0, "the counts were read: {by} {lit}");
    let engine = &prod.iter().find(|(p, _)| p == "tasks/engine.rs").unwrap().1;
    assert_eq!((engine.matches("Decider::by(").count(), engine.matches("Decider {").count()), (2, 1), "engine.rs makes the deciders it made before: a use start makes none");
}

/// The scan is only worth its name if it fails on an offending line: each case feeds it a fake file, with no file edited.
#[test]
fn the_use_scan_catches_a_fake_offending_line_of_each_kind_and_passes_a_clean_one() {
    let word = |a: &str, b: &str| [a, b].concat();
    let (t, tbl) = (word("workflow_", "uses"), word("workflow_", "uses_one"));
    let fake = |path: &str, text: String| vec![(path.to_string(), text)];
    let clean = fake("tasks/other.rs", format!("let x = 1; // a {} of the department; index {tbl} on nothing", word("W", "orkflowUsed")));
    assert_eq!(use_scan_findings(&clean), Vec::<String>::new(), "prose and a longer name pass");
    assert!(!sql_on(&format!("CREATE UNIQUE INDEX {tbl} ON x"), &[&t]), "an index of the table is not the table");
    for (what, path, text) in [
        ("a record named outside", "tasks/api.rs", format!("let u: {} = x;", word("Workflow", "UseOk"))),
        ("a store function named outside", "tasks/orchestrator.rs", format!("self.store.{}();", word("uses", "_read"))),
        ("a record on the run path", "steprun.rs", format!("let p: {};", word("Use", "Pin"))),
        ("a check function on the run path", "runtime/claude/mod.rs", format!("{}();", word("use", "_check"))),
        ("SQL in lower case", "tasks/api.rs", format!("c.execute(\"delete from {t} where id = 1\")")),
        ("SQL with a line break before the name", "tasks/api.rs", format!("let q = \"SELECT *\n   FROM\n\t{t}\";")),
        ("SQL with a quoted name", "tasks/api.rs", format!("let q = \"SELECT * FROM \\\"{t}\\\"\";")),
        ("INSERT OR REPLACE", "tasks/api.rs", format!("let q = \"INSERT OR REPLACE INTO {t} (id) VALUES (1)\";")),
        ("CREATE INDEX ... ON the table", "tasks/api.rs", format!("let q = \"CREATE INDEX i ON {t} (id)\";")),
        ("a decider made in the feature", "tasks/workflow_uses.rs", "let by = ItemDecider::raw(\"x\", \"y\");".to_string()),
        ("a decision call in the feature", "store/workflow_uses.rs", "self.rule_approve(x);".to_string()),
        ("a Decider in the feature", "tasks/workflow_uses.rs", "let by = Decider::desktop();".to_string()),
        ("SQL on the teams in the use store", "store/workflow_uses.rs", format!("let q = \"SELECT department FROM {} WHERE id = 1\";", word("tea", "ms"))),
    ] {
        assert!(!use_scan_findings(&fake(path, text.clone())).is_empty(), "{what}: {text}");
    }
    // the same lines in a file of the feature pass where the feature may hold them
    assert!(use_scan_findings(&fake("store/workflow_uses.rs", format!("let q = \"SELECT * FROM {t}\"; let r: {};", word("Use", "Row")))).is_empty());
    assert!(use_scan_findings(&fake("tasks/engine.rs", format!("let p: {};", word("Use", "Pin")))).is_empty());
    // and the real tree plus one offending file is one finding
    let mut files = host_files();
    files.push(("tasks/engine.rs.fake".to_string(), format!("let u = {};", word("uses", "_read()"))));
    assert_eq!(use_scan_findings(&files).len(), 1);
}

#[test]
fn the_cut_of_the_test_module_and_the_field_count_read_what_they_say() {
    assert_eq!(without_test_module("a\nb\n#[cfg(test)]\n#[path = \"x.rs\"]\nmod tests;\nc"), "a\nb");
    assert_eq!(without_test_module("a\n#[cfg(test)]\nlet x = 1;\nb"), "a\n#[cfg(test)]\nlet x = 1;\nb", "a test attribute on a statement is no module");
    assert_eq!(field_reads("a.f.is_some() || b.f.is_some() || c.f_list(x) || d..f() || e.f_x", "f"), 2);
}

/// AC139 (d): the argument of the start is decided in one place and routed and refused early in two others: `.workflow_use` is read as a field in the
/// three production places and nowhere else, `wfrun_start_item` reads none.
#[test]
fn the_use_field_is_read_in_three_pinned_production_places() {
    let files = host_files();
    let prod: Vec<(String, String)> = files.iter().filter(|(p, _)| !p.ends_with("tests.rs")).map(|(p, t)| (p.clone(), without_test_module(t))).collect();
    let mut got: Vec<(String, usize)> = prod.iter().map(|(p, t)| (p.clone(), field_reads(t, "workflow_use"))).filter(|(_, n)| *n > 0).collect();
    got.sort();
    assert_eq!(got, [("server.rs".to_string(), 1), ("tasks/api.rs".to_string(), 1), ("tasks/engine.rs".to_string(), 1)], "the route, the approve guard and the one `match`");
    // `wfrun_start_item` reads no use: its body holds no `.workflow_use`
    let engine = &prod.iter().find(|(p, _)| p == "tasks/engine.rs").unwrap().1;
    let from = engine.find("fn wfrun_start_item(").expect("the function");
    let body: String = engine[from..].lines().take_while(|l| !l.starts_with("    }")).collect::<Vec<_>>().join("\n");
    assert!(body.contains("wfrun_start_in(") && field_reads(&body, "workflow_use") == 0, "{body}");
    // the self-test: a fourth read fails the pin
    let mut fake = prod.clone();
    fake.push(("tasks/phone_ops.rs".to_string(), "if a.workflow_use.is_some() {}".to_string()));
    let mut with: Vec<(String, usize)> = fake.iter().map(|(p, t)| (p.clone(), field_reads(t, "workflow_use"))).filter(|(_, n)| *n > 0).collect();
    with.sort();
    assert_ne!(with, got, "a fourth read is seen");
    assert_eq!(with.len(), 4);
}
