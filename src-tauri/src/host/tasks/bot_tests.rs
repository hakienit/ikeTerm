//! `bot.read` and `bot.filter` (IKE-514): what an answer gives, of which repos, through which filter, how long it is, how often it
//! may be asked and what the event log keeps of it.
use super::bot::Reads;
use super::engine_tests::{save, stage};
use super::items::test_desktop;
use super::*;
use crate::host::audit::{KeySource, MemKeys, Signer};
use crate::host::known::{Unread, Values};
use crate::host::store::{db_path, NewRun};
use crate::host::{NoObserver, RING_BYTES};
use serde_json::Map;
use std::path::Path;

/// A host on a temporary folder with two repos of one `origin`: `a`, which the reads name, and `b`, which they do not.
pub(super) struct Rig {
    pub(super) t: Arc<Tasks>,
    log: Arc<EventLog>,
    pub(super) d: std::path::PathBuf,
    pub(super) a: String,
    pub(super) b: String,
    desk: ItemDecider,
}

impl Drop for Rig {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.d);
    }
}

fn saved() -> String {
    format!("saved-{}-value", "Zq7".repeat(5))
}

/// A folder that reads as a repo of one `origin`, made with no process.
fn repo(d: &Path, name: &str) -> String {
    let p = d.join(name);
    std::fs::create_dir_all(p.join(".git")).unwrap();
    std::fs::write(p.join(".git").join("config"), "[remote \"origin\"]\n\turl = https://example.invalid/one/same.git\n").unwrap();
    p.to_string_lossy().into_owned()
}

/// A linked worktree of `main`, as git writes one: with the real paths, also when the temporary folder is behind a link (macOS).
fn linked_tree(main: &str, tree: &Path) {
    std::fs::create_dir_all(tree).unwrap();
    let real = |p: &Path| if cfg!(unix) { p.canonicalize().unwrap() } else { p.to_path_buf() };
    let (main, tree) = (real(Path::new(main)), real(tree));
    let link = main.join(".git").join("worktrees").join("tree");
    std::fs::create_dir_all(&link).unwrap();
    std::fs::write(link.join("commondir"), "../..\n").unwrap();
    std::fs::write(link.join("gitdir"), format!("{}\n", tree.join(".git").display())).unwrap();
    std::fs::write(tree.join(".git"), format!("gitdir: {}\n", link.display())).unwrap();
}

fn rig_with(name: &str, values: Result<(), ()>) -> Rig {
    let d = std::env::temp_dir().join(format!("iketerm-botread-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let log = EventLog::open(&d.join("events"), 1).unwrap();
    let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    t.records_knows(move || values.map(|()| [saved()].into_iter().collect::<Values>()).map_err(|()| Unread));
    let desk = test_desktop(&d);
    let (a, b) = (repo(&d, "a"), repo(&d, "b"));
    Rig { t, log, d, a, b, desk }
}

pub(super) fn rig(name: &str) -> Rig {
    rig_with(name, Ok(()))
}

pub(super) fn task(r: &Rig, cwd: &str, title: &str) -> Task {
    let new = NewTask { title: title.into(), prompt: "PROMPT-CANARY".into(), cwd: cwd.into(), repo: None, legacy: None, grant: None };
    r.t.store.task_create(&new, &Decider::desktop()).unwrap()
}

fn viec(r: &Rig, repo: &str, title: &str) -> WorkItem {
    let new = ItemCreate {
        title: title.into(),
        item_type: ItemType::Task,
        description: "DESCRIPTION-CANARY".into(),
        criteria: "CRITERIA-CANARY".into(),
        status: Some(ItemStatus::Todo),
        parent: None,
        priority: None,
        labels: vec![],
        assignee: None,
        source: None,
        repo: Some(repo.into()),
        assignee_target: None,
    };
    r.t.item_create(&new, &r.desk).unwrap()
}

fn link(r: &Rig, item: &WorkItem, task: &Task) {
    r.t.item_link(&ItemLink { item: item.id.clone(), task: task.id.clone() }, &r.desk).unwrap();
}

pub(super) fn run(r: &Rig, root: &Task, name: &str, ticket: &str) -> WorkflowRun {
    let new = NewRun { workflow_id: "wf-1", name, snapshot: "{}", task_id: &root.id, ticket, decided_by: "desktop", origin: None, settings: "", stages: &[] };
    r.t.store.wfrun_create(&new, &Signer::test()).unwrap()
}

fn gate(r: &Rig, task: &Task) -> Gate {
    r.t.store.gate_ensure(&task.id, GateKind::BeforeRun, None).unwrap().0
}

fn sql(r: &Rig, text: &str, value: &str, id: &str) {
    let c = rusqlite::Connection::open(db_path(&r.d)).unwrap();
    c.busy_timeout(Duration::from_secs(10)).unwrap();
    assert_eq!(c.execute(text, [value, id]).unwrap(), 1, "{text}");
}

fn workflow(r: &Rig, id: &str) {
    r.t.role_save(&Role { id: "dev".into(), name: "Dev".into(), instruction: "INSTRUCTION-CANARY".into(), ..Default::default() }).unwrap();
    save(&r.t, id, vec![stage("s1", Arrangement::Sequence, &[("a", "dev", "STEP-CANARY")])]);
}

fn ask(r: &Rig, turn: &str) -> BotRead {
    BotRead { tool: "overview".into(), args: Value::Null, repos: vec![r.a.clone()], turn: turn.into() }
}

pub(super) fn read(r: &Rig, turn: &str) -> BotReadOk {
    r.t.bot_read(&ask(r, turn), &r.desk).unwrap()
}

fn list<'a>(out: &'a BotReadOk, key: &str) -> &'a Vec<Value> {
    out.answer["untrusted"][key].as_array().unwrap()
}

fn ids(out: &BotReadOk, key: &str) -> Vec<String> {
    let mut all: Vec<String> = list(out, key).iter().map(|v| v["id"].as_str().unwrap().to_string()).collect();
    all.sort();
    all
}

pub(super) fn row<'a>(out: &'a BotReadOk, list_of: &str, id: &str) -> &'a Value {
    list(out, list_of).iter().find(|v| v["id"] == id).unwrap()
}

fn keys_of(v: &Value) -> Vec<&str> {
    let mut keys: Vec<&str> = v.as_object().map(Map::keys).unwrap().map(String::as_str).collect();
    keys.sort_unstable();
    keys
}

fn sorted(mut v: Vec<String>) -> Vec<String> {
    v.sort();
    v
}

/// A real host with a Task, a run and a gate in one repo, for the test of what the app's `claude` is given: `check` gets the repo,
/// the private Desktop key as the host's folder holds it, and the host's `bot.read` and `bot.filter`.
#[cfg(feature = "gui")]
pub(crate) fn on_a_real_host(check: impl FnOnce(&str, &str, &dyn Fn(BotRead) -> Option<BotReadOk>, &dyn Fn(Vec<String>) -> Option<BotFilterOk>)) {
    let r = rig("given");
    let root = task(&r, &r.a, "t");
    gate(&r, &root);
    run(&r, &root, "Ship it", "IKE-1");
    let read = |a: BotRead| r.t.bot_read(&a, &r.desk).ok();
    let filter = |texts: Vec<String>| r.t.bot_filter(&BotFilter { texts }, &r.desk).ok();
    let key = std::fs::read_to_string(r.d.join(crate::host_proto::proof::KEYS_DIR).join("local.key")).unwrap();
    check(&r.a, key.trim(), &read, &filter);
}

#[test]
fn the_overview_gives_the_records_of_the_named_repos_and_of_no_other() {
    let r = rig("scope");
    let tree = r.d.join("a-tree");
    linked_tree(&r.a, &tree);
    let gone = r.d.join("removed").to_string_lossy().into_owned();
    let outside = r.d.join("plain");
    std::fs::create_dir_all(&outside).unwrap();

    let here = task(&r, &r.a, "one");
    let in_tree = task(&r, tree.to_str().unwrap(), "two");
    let there = task(&r, &r.b, "THERE-CANARY");
    let kept = task(&r, &gone, "three");
    let lost = task(&r, &gone, "four");
    let nowhere = task(&r, outside.to_str().unwrap(), "five");
    let (mine, theirs) = (viec(&r, &r.a, "VIEC-A"), viec(&r, &r.b, "THERE-CANARY"));
    link(&r, &mine, &kept);
    link(&r, &mine, &here);
    // a Task in a named repo whose Việc is of another one: the Task is given, its Việc is not
    let crossed = task(&r, &r.a, "six");
    link(&r, &theirs, &crossed);
    let (g_here, g_there) = (gate(&r, &here), gate(&r, &there));
    let (run_here, run_there) = (run(&r, &here, "Ship", "IKE-1"), run(&r, &there, "THERE-CANARY", "IKE-2"));

    let out = read(&r, "m1");
    assert_eq!(out.outcome, "ok");
    assert_eq!(ids(&out, "tasks"), sorted(vec![here.id.clone(), in_tree.id.clone(), kept.id.clone(), crossed.id.clone()]));
    assert_eq!(ids(&out, "runs"), vec![run_here.id.clone()]);
    assert_eq!(ids(&out, "gates"), vec![g_here.id.clone()]);
    assert_eq!(out.answer["hidden"], true);
    assert_eq!(row(&out, "tasks", &here.id)["item"], json!({ "id": mine.id, "key": mine.key }));
    assert!(row(&out, "tasks", &crossed.id).get("item").is_none());
    assert_eq!(out.answer["untrusted"]["needsYou"], 1, "the Việc with the gate");
    let text = serde_json::to_string(&out).unwrap();
    for absent in ["THERE-CANARY", &there.id, &lost.id, &nowhere.id, &g_there.id, &run_there.id, &theirs.id] {
        assert!(!text.contains(absent), "{absent}");
    }
    assert_eq!(out.keys, vec![mine.key.clone()]);
    assert_eq!(out.count as usize, list(&out, "workflows").len() + 4 + 1 + 1);
    assert!(out.seen.iter().any(|s| s.kind == "item" && s.id == mine.id));
    assert_eq!(out.seen.iter().collect::<HashSet<_>>().len(), out.seen.len(), "no doubles");
    assert_eq!(out.tools, Some(vec!["overview".to_string()]));

    // no repo named: no Task, run or gate
    let none = r.t.bot_read(&BotRead { repos: vec![], ..ask(&r, "m2") }, &r.desk).unwrap();
    assert!(ids(&none, "tasks").is_empty() && ids(&none, "runs").is_empty() && ids(&none, "gates").is_empty());
    assert_eq!(none.answer["hidden"], true);
}

#[test]
fn the_overview_names_only_the_fields_of_its_rows_and_changes_nothing() {
    let r = rig("fields");
    let root = task(&r, &r.a, "TITLE-CANARY");
    let item = viec(&r, &r.a, "VIEC-TITLE");
    link(&r, &item, &root);
    gate(&r, &root);
    let made = run(&r, &root, "Ship it", "IKE-7");
    workflow(&r, "wf-ship");
    let before = (r.t.store.task_list(None, 50, None).unwrap(), r.t.store.wfruns_list(None, None, 50).unwrap(), r.t.store.gates_list(None, None, 50).unwrap());

    let out = read(&r, "m1");
    assert_eq!(keys_of(&out.answer), ["cut", "hidden", "origin", "outcome", "tool", "untrusted"]);
    assert_eq!(keys_of(&out.answer["untrusted"]), ["gates", "needsYou", "repos", "runs", "tasks", "workflows"]);
    let run_row = row(&out, "runs", &made.id);
    assert_eq!(keys_of(run_row), ["createdAt", "decidedBy", "id", "name", "state", "ticket", "workflowId"]);
    assert_eq!((&run_row["name"], &run_row["ticket"], &run_row["state"]), (&json!("Ship it"), &json!("IKE-7"), &json!("running")));
    let task_row = row(&out, "tasks", &root.id);
    assert_eq!(keys_of(task_row), ["createdAt", "decidedBy", "desired", "id", "item", "runRoot", "state", "updatedAt"]);
    assert_eq!(keys_of(&list(&out, "gates")[0]), ["createdAt", "id", "kind", "task"]);
    assert_eq!(list(&out, "workflows"), &vec![json!({ "id": "wf-ship", "name": "Flow wf-ship", "kind": "stages", "stages": 1, "builtin": false, "extension": false })]);
    assert!(out.seen.iter().any(|s| s.kind == "workflow" && s.id == "wf-ship"));
    let text = serde_json::to_string(&out).unwrap();
    for absent in ["TITLE-CANARY", "PROMPT-CANARY", "VIEC-TITLE", "DESCRIPTION-CANARY", "CRITERIA-CANARY", "INSTRUCTION-CANARY", "STEP-CANARY"] {
        assert!(!text.contains(absent), "{absent}");
    }
    assert_eq!(out.answer["untrusted"]["repos"], json!([r.a]));
    assert_eq!(out.bytes as usize, serde_json::to_string(&out.answer).unwrap().len());

    let again = read(&r, "m2");
    assert_eq!(serde_json::to_string(&again.answer).unwrap(), serde_json::to_string(&out.answer).unwrap());
    let after = (r.t.store.task_list(None, 50, None).unwrap(), r.t.store.wfruns_list(None, None, 50).unwrap(), r.t.store.gates_list(None, None, 50).unwrap());
    assert_eq!(after, before);
}

#[test]
fn a_name_goes_through_the_filter_and_a_hidden_character_is_never_given_as_it_is() {
    let r = rig("filter");
    let shape = format!("ghp_{}", "a1B2".repeat(9));
    let root = task(&r, &r.a, "t");
    let with_value = run(&r, &root, &format!("deploy {} and {shape}", saved()), "");
    let cut = run(&r, &root, &format!("deploy half-a-value{}", crate::host::runtime::CUT_MARK), "not a key");
    let odd = run(&r, &root, "a \"b\" {untrusted}\u{202e}c\u{200b}d\u{200d}e\nf", "IKE-3");
    let empty = run(&r, &root, "", "");

    let out = read(&r, "m1");
    let name = |run: &WorkflowRun| row(&out, "runs", &run.id)["name"].as_str().unwrap().to_string();
    assert_eq!(name(&with_value), "deploy *** and ***");
    assert!(!name(&cut).contains("half-a-value"), "{}", name(&cut));
    assert_eq!(row(&out, "runs", &cut.id)["ticket"], "other");
    assert_eq!(name(&odd), "a \"b\" {untrusted}\u{fffd}c\u{fffd}d\\u{200d}e\\u{a}f");
    assert_eq!(name(&empty), empty.id, "nothing left of the name: the id");
    let text = serde_json::to_string(&out).unwrap();
    assert!(!text.contains(&saved()) && !text.contains(&shape));
    assert!(!text.chars().any(|c| matches!(c, '\u{202e}' | '\u{200b}' | '\u{200d}')));
}

#[test]
fn with_the_values_unread_a_read_holds_no_record_and_no_text_comes_back() {
    let r = rig_with("unread", Err(()));
    task(&r, &r.a, "t");
    let out = read(&r, "m1");
    assert_eq!((out.outcome.as_str(), out.count, out.keys.len(), out.seen.len()), ("unread", 0, 0, 0));
    assert_eq!(out.answer, json!({ "origin": "host", "tool": "overview", "outcome": "unread" }));
    let filtered = r.t.bot_filter(&BotFilter { texts: vec!["hello".into()] }, &r.desk).unwrap();
    assert_eq!(filtered, BotFilterOk { state: "unread".into(), texts: None });
}

#[test]
fn the_filter_gives_each_text_back_in_order_and_leaves_what_hides_nothing() {
    let r = rig("texts");
    let emoji = "fix \u{1f468}\u{200d}\u{1f469}\u{200d}\u{1f467} \u{2764}\u{fe0f}\r\n\tnow";
    let texts = vec![String::new(), "  \n".into(), emoji.to_string(), format!("use {} now", saved())];
    let out = r.t.bot_filter(&BotFilter { texts }, &r.desk).unwrap();
    assert_eq!(out, BotFilterOk { state: "ok".into(), texts: Some(vec![String::new(), "  \n".into(), emoji.into(), "use *** now".into()]) });
    assert_eq!(r.t.bot_filter(&BotFilter::default(), &r.desk).unwrap().texts, Some(vec![]));

    for too_much in [vec![String::new(); 65], vec!["x".repeat(128 * 1024), "x".repeat(128 * 1024 + 1)]] {
        assert_eq!(r.t.bot_filter(&BotFilter { texts: too_much }, &r.desk).unwrap_err().code, ErrorCode::InvalidArgs);
    }
}

#[test]
fn a_message_has_ten_reads_and_one_overview_and_an_hour_has_120() {
    let start = Instant::now();
    let mut reads = Reads::default();
    assert!(reads.take("m", true, start));
    assert!(!reads.take("m", true, start), "a second overview");
    for n in 1..=10 {
        assert!(reads.take("m", false, start), "read {n}");
    }
    assert!(!reads.take("m", false, start), "read 11");
    // 11 counted so far; 109 more, one for each message
    for n in 0..109 {
        assert!(reads.take(&format!("x{n}"), false, start), "{n}");
    }
    assert!(!reads.take("last", false, start), "read 121 of the hour");
    assert!(!reads.take("last", false, start + Duration::from_secs(3599)));
    assert!(reads.take("last", false, start + Duration::from_secs(3600)), "the hour has moved on");
}

#[test]
fn a_word_or_an_argument_the_host_does_not_know_is_an_answer_and_is_counted() {
    let r = rig("words");
    let asked = |tool: &str, args: Value| r.t.bot_read(&BotRead { tool: tool.into(), args, ..ask(&r, "m1") }, &r.desk).unwrap();
    for tool in ["gate.decide", "board.list", "../", "unknown"] {
        let out = asked(tool, Value::Null);
        assert_eq!(out.answer, json!({ "origin": "host", "tool": "unknown", "outcome": "invalid" }), "{tool}");
        assert_eq!((out.tools, out.count), (None, 0));
    }
    assert_eq!(asked("overview", json!({ "limit": 1 })).outcome, "invalid");
    assert_eq!(asked("overview", json!({})).outcome, "limit", "the refused one was the overview of this message");
    // four unknown words were four of the ten
    for _ in 0..6 {
        assert_eq!(asked("x", Value::Null).outcome, "invalid");
    }
    assert_eq!(asked("x", Value::Null).outcome, "limit");

    // a request the app made wrong is no answer and counts nothing
    for wrong in [BotRead { turn: "a b".into(), ..ask(&r, "") }, ask(&r, ""), ask(&r, &"x".repeat(65)), BotRead { repos: vec![r.a.clone(); 65], ..ask(&r, "m9") }, BotRead { repos: vec!["x".repeat(4097)], ..ask(&r, "m9") }] {
        assert_eq!(r.t.bot_read(&wrong, &r.desk).unwrap_err().code, ErrorCode::InvalidArgs);
    }
    assert_eq!(read(&r, "m9").outcome, "ok");
    let stranger = ItemDecider::raw("desktop", "not-a-key");
    assert_eq!(r.t.bot_read(&ask(&r, "m10"), &stranger).unwrap_err().code, ErrorCode::Forbidden);
    assert_eq!(r.t.bot_filter(&BotFilter::default(), &stranger).unwrap_err().code, ErrorCode::Forbidden);
}

#[test]
fn each_read_is_one_line_of_the_log_with_words_and_numbers_only() {
    let r = rig("log");
    task(&r, &r.a, "TITLE-CANARY");
    let audited = r.t.store.audit_rows().unwrap().len();
    let ok = read(&r, "m1");
    r.t.bot_read(&BotRead { tool: "WORD-CANARY".into(), ..ask(&r, "m1") }, &r.desk).unwrap();
    r.t.bot_filter(&BotFilter { texts: vec!["TEXT-CANARY".into()] }, &r.desk).unwrap();
    let lines: Vec<Value> = r.log.tail(0, 100).into_iter().filter(|e| e["type"] == "agent.tool_read").map(|e| e["data"].clone()).collect();
    assert_eq!(
        lines,
        vec![
            json!({ "tool": "overview", "id": null, "outcome": "ok", "count": ok.count, "bytes": ok.bytes, "turn": "m1" }),
            json!({ "tool": "unknown", "id": null, "outcome": "invalid", "count": 0, "bytes": lines[1]["bytes"], "turn": "m1" }),
        ]
    );
    assert!(!serde_json::to_string(&r.log.tail(0, 100)).unwrap().contains("WORD-CANARY"));
    assert_eq!(r.t.store.audit_rows().unwrap().len(), audited);

    r.log.fail_kind_for_tests(Some("agent.tool_read"));
    let failed = read(&r, "m2");
    assert_eq!(failed.answer, json!({ "origin": "host", "tool": "overview", "outcome": "unavailable" }));
    assert_eq!((failed.count, failed.seen.len(), failed.keys.len()), (0, 0, 0));
    // a refusal is given as it is when its line cannot be written
    assert_eq!(read(&r, "m2").outcome, "limit");
}

#[test]
fn a_long_overview_leaves_whole_records_out_until_it_fits() {
    let r = rig("long");
    let root = task(&r, &r.a, "root");
    let item = viec(&r, &r.a, "v");
    for n in 0..200 {
        run(&r, &root, &format!("{n} {}", "\u{1ec7}".repeat(150)), "IKE-1");
    }
    let more = |n: usize| {
        let mut newest = root.id.clone();
        for _ in 0..n {
            let t = task(&r, &r.a, "t");
            link(&r, &item, &t);
            gate(&r, &t);
            newest = t.id;
        }
        newest
    };
    let fits = |out: &BotReadOk| {
        let length = serde_json::to_string(&out.answer).unwrap().len();
        assert!(length <= 16 * 1024, "{length}");
        assert!(length > 15 * 1024, "cut no further than it has to be: {length}");
        assert_eq!(out.answer["cut"], true);
        assert_eq!(out.bytes as usize, length);
        assert_eq!(out.count as usize, ["tasks", "runs", "gates", "workflows"].iter().map(|k| list(out, k).len()).sum::<usize>());
        assert_eq!(out.answer["untrusted"]["repos"], json!([r.a]), "the repos stay");
    };
    let given = |out: &BotReadOk, id: &str| out.seen.iter().any(|s| s.kind == "task" && s.id == id);

    // the oldest Tasks leave first
    let newest = more(40);
    let out = read(&r, "m1");
    fits(&out);
    assert_eq!((list(&out, "runs").len(), list(&out, "gates").len()), (20, 40));
    assert!((1..30).contains(&list(&out, "tasks").len()), "{}", list(&out, "tasks").len());
    assert_eq!(list(&out, "tasks")[0]["id"], newest.as_str());
    assert_eq!(out.keys, vec![item.key.clone()]);

    // then the runs, and no record that left is counted, seen or has its key given
    let newest = more(90);
    let out = read(&r, "m2");
    fits(&out);
    assert!(list(&out, "tasks").is_empty());
    assert!(list(&out, "runs").len() < 20);
    assert_eq!(list(&out, "gates").len(), 130);
    assert!(out.keys.is_empty() && !out.seen.iter().any(|s| s.kind == "item"));
    assert!(given(&out, &newest), "the Task of the newest gate is named by it");
}

#[test]
fn the_number_that_wait_is_given_only_when_the_whole_board_was_looked_at() {
    let r = rig("board");
    for n in 0..500 {
        viec(&r, &r.a, &n.to_string());
    }
    assert_eq!(read(&r, "m1").answer["untrusted"]["needsYou"], 0);
    viec(&r, &r.a, "one more");
    let out = read(&r, "m2");
    assert!(out.answer["untrusted"].get("needsYou").is_none(), "{}", out.answer);
}

#[test]
fn a_state_word_the_host_does_not_know_is_unreadable_and_a_decider_is_one_word() {
    let r = rig("states");
    let (one, two) = (task(&r, &r.a, "one"), task(&r, &r.a, "two"));
    let g = gate(&r, &one);
    let made = run(&r, &one, "Ship", "");
    sql(&r, "UPDATE tasks SET observed = ?1 WHERE id = ?2", "asleep", &one.id);
    sql(&r, "UPDATE tasks SET desired = ?1 WHERE id = ?2", "paused", &one.id);
    sql(&r, "UPDATE tasks SET decided_by = ?1 WHERE id = ?2", "phone:DEVICE-CANARY", &one.id);
    sql(&r, "UPDATE tasks SET origin = ?1 WHERE id = ?2", "api:TOKEN-CANARY", &one.id);
    sql(&r, "UPDATE tasks SET decided_by = ?1 WHERE id = ?2", "rule:RULE-CANARY", &two.id);
    sql(&r, "UPDATE tasks SET origin = ?1 WHERE id = ?2", "somebody", &two.id);
    sql(&r, "UPDATE gates SET kind = ?1 WHERE id = ?2", "whim", &g.id);
    sql(&r, "UPDATE wf_runs SET state = ?1 WHERE id = ?2", "dreaming", &made.id);
    sql(&r, "UPDATE wf_runs SET end_reason = ?1 WHERE id = ?2", "REASON-CANARY", &made.id);

    let out = read(&r, "m1");
    let first = row(&out, "tasks", &one.id);
    assert_eq!((&first["state"], &first["desired"], &first["decidedBy"], &first["origin"]), (&json!("unreadable"), &json!("unreadable"), &json!("phone"), &json!("api")));
    let second = row(&out, "tasks", &two.id);
    assert_eq!((&second["decidedBy"], &second["origin"]), (&json!("rule"), &json!("unreadable")));
    assert_eq!(row(&out, "gates", &g.id)["kind"], "unreadable");
    let run_row = row(&out, "runs", &made.id);
    assert_eq!((&run_row["state"], &run_row["endReason"]), (&json!("unreadable"), &json!("unreadable")));
    assert!(!serde_json::to_string(&out).unwrap().contains("CANARY"));
}
