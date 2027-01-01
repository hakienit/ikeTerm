//! The read tools about who and what runs (IKE-514): workflows, assignee options, the decision log, check results and the line of starts.
use super::bot_more::check_lines;
use super::bot_tests::{ask, db, exec, full, keys_of, list, paths, rig, gate, repo, row, saved, sql, task, viec, Full, Rig};
use super::items::assignee_tests::{drop_unit, made_agent, made_department, made_own_file_use, made_team, made_use, spoil_agent, spoil_team};
use super::places::Of;
use super::*;
use crate::host::audit::{NewRow, Signer};
use crate::host::store::bot::audit_sql;
use std::collections::BTreeMap;
use std::sync::atomic::Ordering;

const OFFERED: [&str; 14] = ["overview", "board.list", "item.get", "item.history", "run.list", "run.get", "run.nodes", "task.list", "task.get", "workflow.list", "assignee.options", "audit.list", "check.results", "queue.get"];
const NEW: [&str; 5] = ["workflow.list", "assignee.options", "audit.list", "check.results", "queue.get"];
const AT: &str = "2026-03-01T10:00:00Z";
const LATER: &str = "2026-03-01T10:05:00Z";

pub(super) fn offered() -> Vec<String> {
    OFFERED.map(String::from).to_vec()
}

fn asked(r: &Rig, turn: &str, tool: &str, args: Value) -> BotReadOk {
    r.t.bot_read(&BotRead { tool: tool.into(), args, ..ask(r, turn) }, &r.desk).unwrap()
}

/// Each call for a message of its own, so that no limit of reads is met.
fn got(r: &Rig, tool: &str, args: Value) -> BotReadOk {
    static TURN: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    asked(r, &format!("t{}", TURN.fetch_add(1, Ordering::SeqCst)), tool, args)
}

/// The answer of `tool` with the arguments the fixture needs.
fn of(r: &Rig, tool: &str) -> BotReadOk {
    got(r, tool, if tool == "check.results" { json!({ "repo": r.a }) } else { Value::Null })
}

fn team(r: &Rig, name: &str, repos: &[&str]) -> String {
    made_team(&r.t, &r.desk, name, repos)
}

fn agent(r: &Rig, id: &str) {
    made_agent(&r.t, &r.desk, id);
}

fn department(r: &Rig, name: &str) -> String {
    made_department(&r.t, &r.desk, name)
}

fn use_of(r: &Rig, department: &str, folder: &str) -> String {
    made_use(&r.t, &r.desk, department, &[folder])
}

fn row_of(r: &Rig, row: NewRow) {
    r.t.store.audit_write(&row, &Signer::test()).unwrap();
}

fn decision(kind: &str, target_kind: &str, target: &str, item: Option<&str>, task: Option<&str>) -> NewRow {
    NewRow { item_id: item.map(String::from), task_id: task.map(String::from), ..NewRow::new(kind, "desktop", Some("DECIDER-CANARY"), target_kind, target) }
}

/// Approves one check for the repo `at`, as the screen does: with what it was told of fencing on this computer.
fn approve(r: &Rig, at: &str, check: CheckDef) {
    // by its real path, as the store keeps a repo
    let repo = crate::host::repoid::repo_key(at).unwrap();
    let save = |can_fence| r.t.check_save(&CheckSave { repo: repo.clone(), checks: vec![check.clone()], prepare: None, can_fence }, &r.desk);
    save(true).or_else(|_| save(false)).unwrap();
}

/// The records of `full`, and one of everything the five tools read besides them.
struct More {
    of: Full,
    gate: String,
    team: String,
    use_id: String,
}

fn more(r: &Rig) -> More {
    let of = full(r);
    agent(r, "dev");
    // the agent's last result, and one going
    exec(r, "UPDATE executions SET agent_id = ?1, agent_version = 1", &["dev"]);
    let going = task(r, &r.a, "TITLE-CANARY");
    let now = r.t.store.execution_create(&going.id, "session-three", None).unwrap();
    exec(r, "UPDATE executions SET agent_id = 'dev', observed = 'running', run_phase = 'waiting' WHERE id = ?1", &[&now.id]);
    let team = team(r, "shown-team", &[]);
    let use_id = use_of(r, &department(r, "DEPT-CANARY name"), &r.a);

    // decisions, with what a row of the log may hold and may not give
    let item = Some(of.item.as_str());
    let in_task = Some(of.task.as_str());
    let ran: String = db(r).query_row("SELECT id FROM executions WHERE task_id = ?1", [&of.task], |x| x.get(0)).unwrap();
    row_of(r, NewRow { actor: "phone:DEVICE-CANARY".into(), from_state: Some("todo".into()), to_state: Some("doing".into()), ..decision("item.moved", "item", &of.item, item, None) });
    let decided: String = db(r).query_row("SELECT id FROM gates WHERE task_id = ?1", [&of.task], |x| x.get(0)).unwrap();
    row_of(r, NewRow { actor: "rule:RULE-CANARY".into(), execution_id: Some(ran), from_state: Some("pending".into()), to_state: Some("approved".into()), outcome: Some("approved".into()), ..decision("gate.decided", "gate", &decided, item, in_task) });
    row_of(r, NewRow { outcome: Some("HASH-CANARY".into()), ..decision("agent_def.run", "agent_def", "dev", item, in_task) });
    row_of(r, NewRow { from_state: Some("failed".into()), to_state: Some("LISTHASH-CANARY".into()), ..decision("item.closed_unmet", "check", "CHECKNAME-CANARY", item, None) });
    row_of(r, decision("team.saved", "team", "tm-CANARY", None, None));
    exec(r, "UPDATE audit_log SET host_uid = ?1", &["HOSTUID-CANARY"]);

    // an approved list and one result of it, which failed
    let check = CheckDef { name: "shown-check".into(), command: "echo COMMAND-CANARY".into(), minutes: 5, required: true, local_ports: vec![] };
    approve(r, &r.a, check);
    exec(r, "INSERT INTO check_runs (id, repo, folder, folder_made, name, command, approval, by, state, asked_at, started_at, ended_at, exit_code, stamp, out_tail) \
         SELECT 'ck-1', repo, repo, repo_made, 'shown-check', 'echo COMMAND-CANARY', approved_hash, 'BY-CANARY', 'failed', ?1, ?1, ?2, 1, 'STAMP-CANARY', 'OUTPUT-CANARY' FROM check_lists", &[AT, LATER]);

    // the line of starts, one taken off it, and the stop
    r.t.store.run_limit_set(Some(2)).unwrap();
    r.t.places.line_up(Of::Run(of.run.clone()), &of.task, AT);
    r.t.places.line_up(Of::Plan("pl-1".into()), &of.task, AT);
    exec(r, "INSERT INTO run_requests (id, task_id, asked_at, removed_at, reason) VALUES ('rq-CANARY', ?1, ?2, ?3, 'cancelled')", &[&of.task, AT, &crate::host::time::iso(std::time::SystemTime::now())]);
    exec(r, "UPDATE host_guard SET stopped_at = ?1, stopped_by = ?2", &[AT, "STOPPER-CANARY"]);
    More { of, gate: decided, team, use_id }
}

/// Every key an answer of `tool` may hold.
fn stored(tool: &str) -> HashSet<String> {
    let (lists, rest): (&[(&str, &str)], &[&str]) = match tool {
        "workflow.list" => (&[("workflows", "id name kind stages builtin extension")], &[]),
        "assignee.options" => (&[("options", "kind id name state now lastOutcome lastAt canAssign")], &[]),
        "audit.list" => (&[("rows", "at kind who targetKind targetId item task execution from to outcome")], &["next"]),
        "check.results" => (&[("checks", "name required state stale exitCode startedAt endedAt passedAfterFail")], &["untrusted.repo"]),
        "queue.get" => (&[("waiting", "task run plan askedAt"), ("removed", "task askedAt removedAt reason")], &["untrusted.limit", "untrusted.going", "untrusted.stopped", "untrusted.since"]),
        _ => unreachable!(),
    };
    let mut all: HashSet<String> = ["origin", "tool", "outcome", "cut", "hidden", "untrusted"].iter().chain(rest).map(|s| s.to_string()).collect();
    for (list, keys) in lists {
        all.insert(format!("untrusted.{list}"));
        all.extend(keys.split(' ').map(|k| format!("untrusted.{list}[].{k}")));
    }
    all
}

/// Every table the five tools read, as text.
fn everything(r: &Rig) -> String {
    let c = db(r);
    let mut all = String::new();
    for table in ["work_items", "tasks", "executions", "gates", "plans", "wf_runs", "wf_workflows", "wf_graphs", "wf_roles", "agent_defs", "teams", "departments", "workflow_uses", "audit_log", "check_lists", "check_runs", "run_requests", "run_limit", "host_guard"] {
        let mut st = c.prepare(&format!("SELECT * FROM {table}")).unwrap();
        let n = st.column_count();
        let mut rows = st.query([]).unwrap();
        while let Some(row) = rows.next().unwrap() {
            all.push_str(table);
            (0..n).for_each(|i| all.push_str(&format!("|{:?}", row.get_ref(i).unwrap())));
            all.push('\n');
        }
    }
    all
}

#[test]
fn the_names_offered_are_a_fixed_list_and_a_host_with_no_checks_offers_no_check_results() {
    let r = rig("offered");
    r.t.check_work.off.store(false, Ordering::SeqCst);
    assert_eq!(of(&r, "overview").tools, Some(offered()));

    r.t.check_work.off.store(true, Ordering::SeqCst);
    let without: Vec<String> = offered().into_iter().filter(|t| t != "check.results").collect();
    assert_eq!(of(&r, "overview").tools, Some(without));
    // the same bytes as any name the host does not know
    let out = of(&r, "check.results");
    assert_eq!(out.answer, json!({ "origin": "host", "tool": "unknown", "outcome": "invalid" }));
    assert_eq!(out.answer, got(&r, "gate.decide", json!({ "repo": r.a })).answer);
    assert_eq!(out.tools, None);

    // arguments a tool does not take, and what it needs and was not given
    r.t.check_work.off.store(false, Ordering::SeqCst);
    for (tool, args) in [("workflow.list", json!({ "limit": 1 })), ("assignee.options", json!({ "repo": r.a })), ("queue.get", json!({ "after": "c1" })), ("audit.list", json!({ "id": "wi-1" })), ("audit.list", json!({ "item": "../x" })), ("check.results", Value::Null), ("check.results", json!({ "repo": "" })), ("check.results", json!({ "repo": "x".repeat(5000) }))] {
        assert_eq!(got(&r, tool, args.clone()).outcome, "invalid", "{tool} {args}");
    }
}

#[test]
fn the_five_tools_give_the_keys_of_their_lists_and_of_the_texts_of_a_record_only_the_named_ones() {
    let r = rig("morekeys");
    let _still = r.t.places.hold_passes();
    let made = more(&r);
    let before = everything(&r);
    let answers: Vec<(&str, BotReadOk)> = NEW.iter().map(|&tool| (tool, of(&r, tool))).collect();
    for ((tool, out), again) in answers.iter().zip(NEW.iter().map(|&tool| of(&r, tool))) {
        assert_eq!(serde_json::to_string(&out.answer).unwrap(), serde_json::to_string(&again.answer).unwrap(), "{tool}");
    }
    assert_eq!(everything(&r), before, "a read changes nothing");

    let mut all = String::new();
    for (tool, out) in &answers {
        assert_eq!(out.outcome, "ok", "{tool}: {}", out.answer);
        let mut keys = HashSet::new();
        paths(&out.answer, "", &mut keys);
        // `audit.list` has its `next` there also at its end, and the pages have a test of their own
        let listed = stored(tool);
        assert_eq!(keys.symmetric_difference(&listed).collect::<Vec<_>>(), Vec::<&String>::new(), "{tool}");
        all.push_str(&serde_json::to_string(out).unwrap());
    }
    let shown = all.replace("shown-check", "").replace("shown-team", "").replace("shown-agent", "");
    for canary in ["CANARY", "zz-canary", "COMMAND", "session-", r.desk.id(), &r.b] {
        assert!(!shown.contains(canary), "{canary}: {}", &shown[shown.find(canary).map_or(0, |at| at.saturating_sub(80))..]);
    }

    let by_tool = |tool: &str| &answers.iter().find(|(t, _)| *t == tool).unwrap().1;
    let options = by_tool("assignee.options");
    let dev = row(options, "options", "dev");
    assert_eq!((&dev["kind"], &dev["name"], &dev["state"], &dev["now"], &dev["canAssign"]), (&json!("agent"), &json!("shown-agent dev"), &json!("available"), &json!("waiting"), &json!(true)));
    assert_eq!((&dev["lastOutcome"], &dev["lastAt"]), (&json!("succeeded"), &json!(LATER)));
    assert_eq!(keys_of(row(options, "options", &made.team)), ["canAssign", "id", "kind", "name", "state"]);
    let used = row(options, "options", &made.use_id);
    assert_eq!((&used["kind"], &used["state"], &used["canAssign"]), (&json!("use"), &json!("ok"), &json!(true)));
    for (kind, id) in [("agent", "dev"), ("team", &made.team), ("workflow_use", &made.use_id)] {
        assert!(options.seen.iter().any(|s| s.kind == kind && s.id == id), "{kind}");
    }

    let audit = by_tool("audit.list");
    let decided = |kind: &str| list(audit, "rows").iter().find(|v| v["kind"] == kind).unwrap();
    let gate = decided("gate.decided");
    assert_eq!((&gate["who"], &gate["targetKind"], &gate["targetId"], &gate["from"], &gate["to"], &gate["outcome"]), (&json!("rule"), &json!("gate"), &json!(made.gate), &json!("pending"), &json!("approved"), &json!("approved")));
    let moved = list(audit, "rows").iter().find(|v| v["who"] == "phone").unwrap();
    assert_eq!((&moved["kind"], &moved["to"], &moved["item"]), (&json!("item.moved"), &json!("doing"), &json!(made.of.item)));
    let over = decided("item.closed_unmet");
    assert_eq!((&over["from"], over.get("to"), over.get("targetId")), (&json!("failed"), None, None));
    assert_eq!(decided("agent_def.run").get("outcome"), None);
    assert!(list(audit, "rows").iter().all(|v| v["kind"] != "team.saved"), "a row of neither a Việc nor a Task");
    assert_eq!(audit.answer["hidden"], false);
    assert_eq!(audit.keys.len(), 2, "the Việc of the rows and its parent");

    let checks = by_tool("check.results");
    let first = &list(checks, "checks")[0];
    assert_eq!((&first["name"], &first["required"], &first["state"], &first["exitCode"], &first["passedAfterFail"]), (&json!("shown-check"), &json!(true), &json!("failed"), &json!(1), &json!(false)));
    assert_eq!(checks.answer["untrusted"]["repo"], json!(r.a));

    let queue = &by_tool("queue.get").answer["untrusted"];
    assert_eq!(queue["waiting"], json!([{ "task": made.of.task, "run": made.of.run, "askedAt": AT }, { "task": made.of.task, "plan": "pl-1", "askedAt": AT }]).as_array().map(|a| Value::Array(a.clone())).unwrap());
    assert_eq!((&queue["removed"][0]["reason"], &queue["stopped"], &queue["since"], &queue["limit"]), (&json!("cancelled"), &json!(true), &json!(AT), &json!(2)));
}

#[test]
fn a_unit_that_may_not_be_named_is_left_out_and_only_hidden_says_so() {
    let r = rig("units");
    agent(&r, "dev");
    super::bot_tests::workflow(&r, "wf-ship");
    let dp = department(&r, "Eng");
    team(&r, "In", &[]);
    use_of(&r, &dp, &r.a);
    let before = of(&r, "assignee.options");
    assert_eq!((before.answer["hidden"].as_bool(), list(&before, "options").len()), (Some(false), 3));
    let only_hidden = |what: &str| {
        let after = of(&r, "assignee.options");
        assert_eq!(after.answer["hidden"], true, "{what}");
        let mut plain = after.answer.clone();
        plain["hidden"] = false.into();
        assert_eq!(plain, before.answer, "{what}");
        assert_eq!((after.count, &after.seen), (before.count, &before.seen), "{what}");
    };

    // a Đội that lists a repo which is not open in the app
    let listed = team(&r, "OUT-TEAM", &[&"ab12".repeat(8)]);
    only_hidden("a Đội that lists a repo");
    drop_unit(&r.t, &listed);
    assert_eq!(of(&r, "assignee.options").answer, before.answer);

    // a Đội whose stored list of repos cannot be read
    let broken = team(&r, "BROKEN-TEAM", &[]);
    spoil_team(&r.t, &broken);
    only_hidden("a Đội that cannot be read");
    drop_unit(&r.t, &broken);

    // a use with a folder of another repo only
    let other = department(&r, "Ops");
    let with_other = of(&r, "assignee.options").answer;
    assert_eq!(with_other, before.answer, "a department is not an option");
    let outside = use_of(&r, &other, &r.b);
    only_hidden("a use of another repo");
    drop_unit(&r.t, &outside);

    // a use of a repo's own file names its repo by an id only
    let own = made_own_file_use(&r.t, &r.desk, &other, &"cd34".repeat(8), "OUT-FILE.yml");
    only_hidden("a use of a repo's own file");
    drop_unit(&r.t, &own);

    // one with a folder here and one elsewhere may be named, and no folder is given
    let both = made_use(&r.t, &r.desk, &other, &[&r.a, &r.b]);
    let out = of(&r, "assignee.options");
    assert_eq!((out.answer["hidden"].as_bool(), keys_of(row(&out, "options", &both))), (Some(false), vec!["canAssign", "id", "kind", "name", "state"]));
    let text = serde_json::to_string(&of(&r, "assignee.options")).unwrap();
    for absent in [r.b.as_str(), "OUT-TEAM", "OUT-FILE", &"ab12".repeat(8), &"cd34".repeat(8)] {
        assert!(!text.contains(absent), "{absent}: {text}");
    }
}

#[test]
fn what_an_agent_does_now_and_did_last_counts_only_tasks_in_scope() {
    let r = rig("activity");
    agent(&r, "dev");
    let before = of(&r, "assignee.options");
    assert_eq!(row(&before, "options", "dev").get("now"), Some(&json!("idle")));

    // nothing of the repo `b` is told; that something was left out is, and the agent is not called idle
    let left_out = |what: &str| {
        let out = of(&r, "assignee.options");
        assert_eq!(out.answer["hidden"], true, "{what}");
        let mut want = before.answer.clone();
        want["hidden"] = true.into();
        want["untrusted"]["options"][0].as_object_mut().unwrap().remove("now");
        assert_eq!(out.answer, want, "{what}");
    };
    let there = task(&r, &r.b, "t");
    let going = r.t.store.execution_create(&there.id, "session-one", None).unwrap();
    exec(&r, "UPDATE executions SET agent_id = 'dev', observed = 'running' WHERE id = ?1", &[&going.id]);
    left_out("busy elsewhere");
    exec(&r, "UPDATE executions SET observed = 'exited', outcome = 'failed', ended_at = ?1 WHERE id = ?2", &[LATER, &going.id]);
    left_out("a last result elsewhere");

    // an older result here is the last one said
    let here = task(&r, &r.a, "t");
    let mine = r.t.store.execution_create(&here.id, "session-two", None).unwrap();
    exec(&r, "UPDATE executions SET agent_id = 'dev', observed = 'lost', ended_at = ?1 WHERE id = ?2", &[AT, &mine.id]);
    let out = of(&r, "assignee.options");
    let dev = row(&out, "options", "dev");
    assert_eq!((out.answer["hidden"].as_bool(), dev.get("now"), &dev["lastOutcome"], &dev["lastAt"]), (Some(true), None, &json!("lost"), &json!(AT)));

    // busy here as well: what it does here is said, and that something was left out
    let also = task(&r, &r.a, "t");
    let now = r.t.store.execution_create(&also.id, "session-three", None).unwrap();
    exec(&r, "UPDATE executions SET agent_id = 'dev', observed = 'running' WHERE id = ?1", &[&now.id]);
    let out = of(&r, "assignee.options");
    assert_eq!((out.answer["hidden"].as_bool(), &row(&out, "options", "dev")["now"]), (Some(true), &json!("running")));
}

#[test]
fn a_row_of_another_repo_is_left_out_of_the_log_and_the_line_and_its_viec_is_not_found() {
    let r = rig("morescope");
    let _still = r.t.places.hold_passes();
    let (mine, theirs) = (viec(&r, &r.a, "t"), viec(&r, &r.b, "t"));
    let (here, there) = (task(&r, &r.a, "t"), task(&r, &r.b, "t"));
    let (queue, log) = (of(&r, "queue.get"), of(&r, "audit.list"));
    assert_eq!((queue.answer["hidden"].as_bool(), list(&queue, "waiting").len()), (Some(false), 0));
    assert_eq!(list(&log, "rows").len(), 1, "the create of the Việc here");
    assert_eq!(log.answer["hidden"], true, "the create of the other one is left out");

    r.t.places.line_up(Of::Run("wr-there".into()), &there.id, AT);
    let gone = crate::host::time::iso(std::time::SystemTime::now());
    exec(&r, "INSERT INTO run_requests (id, task_id, asked_at, removed_at, reason) VALUES ('rq-1', ?1, ?2, ?3, 'gone')", &[&there.id, AT, &gone]);
    let after = of(&r, "queue.get");
    let mut plain = after.answer.clone();
    assert_eq!(plain["hidden"], true);
    plain["hidden"] = false.into();
    assert_eq!(plain, queue.answer);

    // rows that name a record here and one of another repo, a Task that is gone, records of the other repo under a Task here
    let their_run = r.t.store.execution_create(&there.id, "session-one", None).unwrap().id;
    let their_gate = gate(&r, &there).id;
    row_of(&r, decision("item.linked", "item", &mine.id, Some(&mine.id), Some(&there.id)));
    row_of(&r, decision("wfrun.deleted", "run", "wr-gone", Some(&mine.id), Some("tk-gone")));
    row_of(&r, NewRow { execution_id: Some("ex-gone".into()), ..decision("gate.decided", "gate", "gt-gone", Some(&mine.id), Some("tk-gone")) });
    row_of(&r, decision("wfrun.deleted", "run", "wr-lost", None, Some("tk-gone")));
    row_of(&r, decision("gate.decided", "gate", &their_gate, None, Some(&there.id)));
    row_of(&r, NewRow { execution_id: Some(their_run.clone()), ..decision("gate.decided", "gate", &their_gate, None, Some(&here.id)) });
    let out = of(&r, "audit.list");
    let rows: Vec<Value> = list(&out, "rows").iter().map(|v| {
        let mut v = v.clone();
        v.as_object_mut().unwrap().remove("at");
        v
    }).collect();
    let bare = |kind: &str, target: &str| json!({ "kind": kind, "who": "desktop", "targetKind": target });
    let with = |mut row: Value, key: &str, value: &str| {
        row[key] = value.into();
        row
    };
    assert_eq!(rows[..3], [
        with(bare("gate.decided", "gate"), "task", &here.id),
        with(bare("gate.decided", "gate"), "item", &mine.id),
        with(bare("wfrun.deleted", "run"), "item", &mine.id),
    ]);
    assert_eq!((rows.len(), &rows[3]["kind"], out.answer["hidden"].as_bool()), (4, &json!("item.created"), Some(true)));
    let text = serde_json::to_string(&out).unwrap();
    for absent in [theirs.id.as_str(), &there.id, &their_run, &their_gate, "tk-gone", "wr-gone", "ex-gone", "gt-gone", "wr-lost"] {
        assert!(!text.contains(absent), "{absent}");
    }

    // the log of one Việc; of another repo's it is the answer of one that is not there
    assert_eq!(list(&got(&r, "audit.list", json!({ "item": mine.id })), "rows").len(), 3);
    // the log keeps the id asked for only of a read that was answered
    let logged = || r.log.tail(0, 5000).into_iter().rfind(|e| e["type"] == "agent.tool_read").unwrap()["data"]["id"].clone();
    assert_eq!(logged(), json!(mine.id));
    let missing = got(&r, "audit.list", json!({ "item": "wi-none" }));
    assert_eq!(logged(), json!("invalid"));
    assert_eq!(missing.outcome, "not_found");
    assert_eq!(got(&r, "audit.list", json!({ "item": theirs.id })).answer, missing.answer);
}

#[test]
fn check_results_are_of_a_repo_the_app_named_and_of_an_approved_list_only() {
    let r = rig("checkrepo");
    let none = of(&r, "check.results");
    assert_eq!((none.outcome.as_str(), &none.answer["untrusted"]["checks"]), ("ok", &json!([])));

    let missing = got(&r, "check.results", json!({ "repo": r.d.join("none").to_str().unwrap() }));
    assert_eq!(missing.outcome, "not_found");
    let inside = r.d.join("a").join("sub");
    std::fs::create_dir_all(&inside).unwrap();
    // a repo the app did not name, and a folder of a named one: neither is a string the app sent
    for repo in [r.b.clone(), inside.to_string_lossy().into_owned()] {
        assert_eq!(got(&r, "check.results", json!({ "repo": repo })).answer, missing.answer);
    }
    // a string the app sent that is in no repo
    let plain = r.d.join("plain");
    std::fs::create_dir_all(&plain).unwrap();
    let plain = plain.to_string_lossy().into_owned();
    let a = BotRead { tool: "check.results".into(), args: json!({ "repo": plain }), repos: vec![plain.clone()], turn: "plain".into() };
    assert_eq!(r.t.bot_read(&a, &r.desk).unwrap().answer, missing.answer);

    let check = CheckDef { name: "unit".into(), command: "echo x".into(), minutes: 5, required: false, local_ports: vec![] };
    approve(&r, &r.a, check);
    let approved = of(&r, "check.results");
    assert_eq!(approved.answer["untrusted"]["checks"], json!([{ "name": "unit", "required": false, "passedAfterFail": false }]));
    exec(&r, "UPDATE check_lists SET approved_hash = ?1", &["other"]);
    assert_eq!(of(&r, "check.results").answer["untrusted"]["checks"], json!([]), "a list that was changed since it was approved");
}

/// Everything under `at` but the database and the event log, which are looked at by what they record: each name with what it holds.
fn files(root: &std::path::Path, at: &std::path::Path, out: &mut BTreeMap<String, Vec<u8>>) {
    for e in std::fs::read_dir(at).unwrap().flatten() {
        let name = e.path().strip_prefix(root).unwrap().to_string_lossy().into_owned();
        if name.starts_with("host.db") || name == "events" {
            continue;
        }
        if e.file_type().unwrap().is_dir() {
            out.insert(format!("{name}/"), vec![]);
            files(root, &e.path(), out);
        } else {
            out.insert(name, std::fs::read(e.path()).unwrap_or_default());
        }
    }
}

fn git(dir: &std::path::Path, args: &[&str]) {
    let done = std::process::Command::new("git")
        .args(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"])
        .args(args)
        .current_dir(dir)
        .env_remove("GIT_DIR")
        .output()
        .unwrap();
    assert!(done.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&done.stderr));
}

#[test]
fn a_read_of_check_results_measures_a_real_repo_and_changes_no_file_of_it_or_of_the_host() {
    let r = rig("checkreal");
    let dir = r.d.join("real");
    std::fs::create_dir_all(&dir).unwrap();
    git(&dir, &["init", "-q"]);
    std::fs::write(dir.join("kept.txt"), "one\n").unwrap();
    git(&dir, &["add", "kept.txt"]);
    git(&dir, &["commit", "-qm", "one"]);
    // a changed file and a new one, so the measurement writes an index of its own
    std::fs::write(dir.join("kept.txt"), "two\n").unwrap();
    std::fs::write(dir.join("new.txt"), "new\n").unwrap();
    let named = dir.to_string_lossy().into_owned();
    approve(&r, &named, CheckDef { name: "unit".into(), command: "echo x".into(), minutes: 5, required: true, local_ports: vec![] });
    // a result of the content as it is now: it is not stale only if the read measures the same
    let stamp = crate::git::content::read(&r.d, &crate::host::repoid::repo_key(&named).unwrap()).unwrap().stamp;
    exec(&r, "INSERT INTO check_runs (id, repo, folder, folder_made, name, command, approval, by, state, asked_at, started_at, ended_at, exit_code, stamp) \
         SELECT 'ck-1', repo, repo, repo_made, 'unit', 'echo x', approved_hash, 'desktop', 'passed', ?1, ?1, ?2, 0, ?3 FROM check_lists", &[AT, LATER, &stamp]);
    // where the measurement's index was: the read is to leave no more than the empty folder
    std::fs::remove_dir_all(r.d.join("content")).unwrap();

    let look = |r: &Rig| {
        let mut all = BTreeMap::new();
        files(&r.d, &r.d, &mut all);
        all
    };
    let (rows, held, events) = (everything(&r), look(&r), r.log.tail(0, 5000).len());
    let measured = r.t.check_work.measures.load(Ordering::SeqCst);
    let a = BotRead { tool: "check.results".into(), args: json!({ "repo": named }), repos: vec![named.clone()], turn: "real".into() };
    let out = r.t.bot_read(&a, &r.desk).unwrap();
    assert_eq!(out.answer["untrusted"]["checks"], json!([{ "name": "unit", "required": true, "state": "passed", "exitCode": 0, "startedAt": AT, "endedAt": LATER, "passedAfterFail": false }]), "{}", out.answer);
    assert_eq!(r.t.check_work.measures.load(Ordering::SeqCst), measured + 1, "the folder was measured");

    assert_eq!(everything(&r), rows);
    let mut after = look(&r);
    after.remove("content/");
    // by name only: a folder of the host holds a key
    let changed: Vec<&String> = held.keys().chain(after.keys()).filter(|name| held.get(*name) != after.get(*name)).collect();
    assert_eq!(changed, Vec::<&String>::new());
    let new = r.log.tail(0, 5000);
    assert_eq!((new.len(), &new.last().unwrap()["type"]), (events + 1, &json!("agent.tool_read")));
}

#[test]
fn the_path_of_the_repo_in_check_results_goes_through_the_filter() {
    let r = rig("checkpath");
    let named = repo(&r.d, &saved());
    let a = BotRead { tool: "check.results".into(), args: json!({ "repo": named }), repos: vec![named.clone()], turn: "path".into() };
    let out = r.t.bot_read(&a, &r.desk).unwrap();
    assert_eq!(out.outcome, "ok");
    let told = out.answer["untrusted"]["repo"].as_str().unwrap();
    assert!(told.ends_with("***") && !told.contains(&saved()), "{told}");
}

#[test]
fn a_check_name_goes_through_the_filter_and_an_unknown_state_or_cause_is_unreadable() {
    let r = rig("checkwords");
    let filter = r.t.filter_out().unwrap();
    // results made by hand: a save refuses such a name, and the store such a state
    let told = |name: String, state: &str, stale: &str| {
        let run = CheckRun { state: state.into(), stale: Some(stale.into()), exit_code: Some(1), ..Default::default() };
        let list = CheckList { id: "cl-1".into(), repo: r.a.clone(), checks: vec![], prepare: None, state: "approved".into(), void: None, approved_at: AT.into() };
        let got = CheckResults { list: Some(list), checks: vec![CheckLine { name, required: true, run: Some(run) }], ..Default::default() };
        serde_json::to_value(check_lines(got, &filter)).unwrap()
    };
    let line = |name: &str, state: &str, stale: &str| json!([{ "name": name, "required": true, "state": state, "stale": stale, "exitCode": 1, "passedAfterFail": false }]);
    assert_eq!(told(format!("unit {} \u{202e}", saved()), "failed", "content"), line("unit *** \u{fffd}", "failed", "content"));
    assert_eq!(told("unit".into(), "zz", "content"), line("unit", "unreadable", "content"));
    assert_eq!(told("unit".into(), "failed", "zz"), line("unit", "failed", "unreadable"));
    assert_eq!(told(String::new(), "failed", "self"), line("unreadable", "failed", "self"));
}

#[test]
fn a_word_or_time_of_the_log_the_agents_or_the_line_that_the_host_does_not_know_changes_into_no_other() {
    let r = rig("moreunknown");
    let _still = r.t.places.hold_passes();
    let made = more(&r);
    let gone = crate::host::time::iso(std::time::SystemTime::now());

    // the decision log: one column of one row at a time
    let num: i64 = db(&r).query_row("SELECT num FROM audit_log WHERE kind = 'gate.decided'", [], |x| x.get(0)).unwrap();
    let at = list(&of(&r, "audit.list"), "rows").iter().position(|v| v["kind"] == "gate.decided").unwrap();
    let decided = |r: &Rig| list(&of(r, "audit.list"), "rows")[at].clone();
    let before = decided(&r);
    for (column, key, shown) in [
        ("kind", "kind", Some("unreadable")),
        ("actor", "who", Some("unreadable")),
        ("target_kind", "targetKind", Some("unreadable")),
        ("target_id", "targetId", None),
        ("from_state", "from", Some("unreadable")),
        ("to_state", "to", Some("unreadable")),
        ("outcome", "outcome", Some("unreadable")),
        ("at", "at", None),
    ] {
        let old: String = db(&r).query_row(&format!("SELECT {column} FROM audit_log WHERE num = ?1"), [num], |x| x.get(0)).unwrap();
        sql(&r, &format!("UPDATE audit_log SET {column} = ?1 WHERE num = ?2"), "zz what", &num.to_string());
        let mut want = before.clone();
        match shown {
            Some(word) => want[key] = word.into(),
            None => drop(want.as_object_mut().unwrap().remove(key)),
        }
        // a target of no known kind has no id
        if column == "target_kind" {
            want.as_object_mut().unwrap().remove("targetId");
        }
        assert_eq!(decided(&r), want, "{column}");
        sql(&r, &format!("UPDATE audit_log SET {column} = ?1 WHERE num = ?2"), &old, &num.to_string());
    }

    // the agent: its state, what it does now and how it ended last
    let dev = |r: &Rig| row(&of(r, "assignee.options"), "options", "dev").clone();
    let going: String = db(&r).query_row("SELECT id FROM executions WHERE observed = 'running'", [], |x| x.get(0)).unwrap();
    for column in ["observed", "run_phase"] {
        let old: String = db(&r).query_row(&format!("SELECT {column} FROM executions WHERE id = ?1"), [&going], |x| x.get(0)).unwrap();
        sql(&r, &format!("UPDATE executions SET {column} = ?1 WHERE id = ?2"), "zz", &going);
        assert_eq!(dev(&r)["now"], "unreadable", "{column}");
        sql(&r, &format!("UPDATE executions SET {column} = ?1 WHERE id = ?2"), &old, &going);
    }
    exec(&r, "UPDATE executions SET outcome = ?1 WHERE observed = 'exited'", &["zz"]);
    assert_eq!(dev(&r)["lastOutcome"], "unreadable");
    spoil_agent(&r.t, "dev");
    assert_eq!((&dev(&r)["state"], &dev(&r)["canAssign"]), (&json!("unreadable"), &json!(false)));

    // the line: the reason and the times
    exec(&r, "UPDATE run_requests SET reason = ?1", &["zz"]);
    assert_eq!(of(&r, "queue.get").answer["untrusted"]["removed"][0]["reason"], "unreadable");
    exec(&r, "UPDATE run_requests SET asked_at = ?1, removed_at = ?2", &["zz what", &gone]);
    assert_eq!(of(&r, "queue.get").answer["untrusted"]["removed"][0], json!({ "task": made.of.task, "removedAt": gone, "reason": "unreadable" }));
    exec(&r, "UPDATE host_guard SET stopped_at = ?1", &["zz what"]);
    let queue = of(&r, "queue.get").answer["untrusted"].clone();
    assert_eq!((&queue["stopped"], queue.get("since")), (&json!(true), None));
}

#[test]
fn the_log_comes_in_pages_that_hold_when_a_row_goes_and_looks_at_500_rows() {
    let r = rig("logpages");
    // the create of each Việc is a row, told apart by its Việc: newest first
    let mut made: Vec<String> = (0..60).map(|_| viec(&r, &r.a, "t").id).collect();
    made.reverse();
    let theirs = viec(&r, &r.b, "t").id;
    let page = |args: Value| asked(&r, "pages", "audit.list", args);
    let items = |out: &BotReadOk| list(out, "rows").iter().map(|v| v["item"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    let first = page(json!({ "limit": 25 }));
    assert_eq!(items(&first), made[..25]);
    let cursor = first.answer["next"].as_str().unwrap().to_string();
    exec(&r, "DELETE FROM audit_log WHERE item_id = ?1", &[&made[24]]);
    assert_eq!(items(&page(json!({ "limit": 25, "after": cursor }))), made[25..50]);
    // the cursor is of the list of all rows alone
    assert_eq!(page(json!({ "item": made[0], "after": cursor })).outcome, "invalid");

    // 500 rows of another repo above: a page that looks at them gives none and says where to go on
    for _ in 0..505 {
        row_of(&r, decision("item.moved", "item", &theirs, Some(&theirs), None));
    }
    let far = asked(&r, "far", "audit.list", Value::Null);
    assert_eq!((items(&far).len(), far.answer["hidden"].as_bool()), (0, Some(true)));
    let on = asked(&r, "far", "audit.list", json!({ "after": far.answer["next"] }));
    assert!(!items(&on).is_empty());
}

#[test]
fn the_log_of_one_viec_and_of_all_are_read_through_an_index_or_the_row_numbers() {
    let r = rig("logplan");
    let c = db(&r);
    for (of_item, uses) in [(true, "audit_log_item"), (false, "INTEGER PRIMARY KEY")] {
        let mut st = c.prepare(&format!("EXPLAIN QUERY PLAN {}", audit_sql(of_item))).unwrap();
        let values: &[&str] = if of_item { &["9", "1", "wi-1"] } else { &["9", "1"] };
        let plan: Vec<String> = st.query_map(rusqlite::params_from_iter(values), |x| x.get(3)).unwrap().map(Result::unwrap).collect();
        assert!(plan.iter().all(|line| line.starts_with("SEARCH")) && plan.iter().any(|line| line.contains(uses)), "{plan:?}");
    }
}

/// A repo with an `origin` of its own (`None`: no `origin`, so its id is that of its path), and the id of it.
fn repo_of(d: &std::path::Path, name: &str, origin: Option<&str>) -> (String, String) {
    let at = repo(d, name);
    let config = origin.map_or(String::new(), |o| format!("[remote \"origin\"]\n\turl = https://example.invalid/one/{o}.git\n"));
    std::fs::write(std::path::Path::new(&at).join(".git").join("config"), config).unwrap();
    let id = crate::host::repoid::repo_id(std::path::Path::new(&at)).unwrap();
    (at, id)
}

/// `tool` for an app with the repos `open`.
fn open_in(r: &Rig, tool: &str, args: Value, open: &[&str]) -> BotReadOk {
    static TURN: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let turn = format!("open{}", TURN.fetch_add(1, Ordering::SeqCst));
    let repos = open.iter().map(|s| s.to_string()).collect();
    r.t.bot_read(&BotRead { tool: tool.into(), args, repos, turn: turn.clone() }, &r.desk).unwrap()
}

/// IKE-520: a Đội keeps repo ids. Its id and name are given when every repo it lists is open in the app, and only then.
#[test]
fn a_doi_that_lists_repos_is_named_only_when_each_of_them_is_open() {
    let r = rig("doi-repos");
    agent(&r, "dev");
    let (mine, mine_id) = repo_of(&r.d, "mine", Some("mine"));
    let (plain, plain_id) = repo_of(&r.d, "plain", None);
    let (other, other_id) = repo_of(&r.d, "other", Some("other"));
    let (clone, _) = repo_of(&r.d, "clone", Some("other"));
    let all = team(&r, "ALL-OPEN", &[&mine_id, &plain_id]);
    let one = team(&r, "ONE-OPEN", &[&mine_id, &other_id]);
    let none = team(&r, "NONE-OPEN", &[&other_id]);
    let item = viec(&r, &mine, "A");
    r.t.item_edit(&ItemEdit { id: item.id.clone(), assignee_target: Some(super::items::assignee_tests::team_target(&one)), ..Default::default() }, &r.desk).unwrap();
    let root = task(&r, &mine, "root");
    let started = super::bot_tests::run(&r, &root, "R", "t");
    sql(&r, "UPDATE wf_runs SET team_id = ?1 WHERE id = ?2", &one, &started.id);

    let named = |open: &[&str]| {
        let out = open_in(&r, "assignee.options", Value::Null, open);
        let teams: Vec<bool> = [&all, &one, &none].iter().map(|t| list(&out, "options").iter().any(|o| o["id"] == t.as_str())).collect();
        (teams, out.answer["hidden"].as_bool().unwrap())
    };
    let open = [mine.as_str(), plain.as_str()];
    assert_eq!(named(&open), (vec![true, false, false], true), "every one, one of two, none");
    assert_eq!(named(&[&mine, &plain, &other]), (vec![true, true, true], false));
    // another clone of the same origin has the same id
    assert_eq!(named(&[&mine, &plain, &clone]), (vec![true, true, true], false), "a clone");
    // a linked worktree of an open repo stands for that repo
    let tree = r.d.join("tree");
    super::bot_tests::linked_tree(&mine, &tree);
    assert_eq!(named(&[tree.to_str().unwrap(), &plain]).0, [true, false, false], "a worktree");

    let text = |tool: &str, args: Value, open: &[&str]| serde_json::to_string(&open_in(&r, tool, args, open).answer).unwrap();
    for (tool, args) in [("item.get", serde_json::json!({ "id": item.id })), ("run.list", Value::Null)] {
        assert!(!text(tool, args.clone(), &open).contains(&one), "{tool}");
        assert!(text(tool, args, &[&mine, &other]).contains(&one), "{tool}");
    }
}

/// No repo id is read while no Đội lists a repo.
#[test]
fn a_repo_id_is_read_only_when_a_doi_lists_a_repo() {
    let r = rig("doi-no-id");
    agent(&r, "dev");
    team(&r, "Free", &[]);
    let mut scope = super::bot_tools::Scope::new(std::slice::from_ref(&r.a));
    r.t.bot_units(&mut scope).unwrap();
    assert!(!scope.ids_read());
    team(&r, "Bound", &[&"ab12".repeat(8)]);
    r.t.bot_units(&mut scope).unwrap();
    assert!(scope.ids_read());
}

/// The one use of a repo id on this path is the name of a Đội: the set is made and read in one function of the scope.
#[test]
fn the_repo_ids_of_the_scope_are_read_only_to_name_a_doi() {
    let text = include_str!("bot_tools.rs");
    let count = |word: &str| text.matches(word).count();
    assert_eq!((count("names_team("), count("self.ids")), (2, 2));
    assert_eq!(count("scope.names_team(repos)"), 1);
    assert!(text.replace("\r\n", "\n").contains("#[cfg(test)]\n    pub(super) fn ids_read(&self) -> bool {\n        self.ids.is_some()"));
    // one read of a repo id in all of the bot's files
    let host = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src").join("host");
    let mut reads = Vec::new();
    for dir in [host.clone(), host.join("store"), host.join("tasks")] {
        for e in std::fs::read_dir(dir).unwrap().flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if !name.starts_with("bot") || !name.ends_with(".rs") || name.ends_with("tests.rs") {
                continue;
            }
            let n = std::fs::read_to_string(e.path()).unwrap().matches("repo_id(").count();
            reads.extend((n > 0).then_some((name, n)));
        }
    }
    assert_eq!(reads, [("bot_tools.rs".to_string(), 1)]);
}

/// A repo whose id cannot be read matches nothing, so a Đội that lists it is not named.
#[test]
fn a_repo_with_no_id_matches_no_doi() {
    let r = rig("doi-none-id");
    agent(&r, "dev");
    let (gone, id) = repo_of(&r.d, "gone", Some("gone"));
    let bound = team(&r, "Bound", &[&id]);
    let free = team(&r, "Free", &[]);
    let mut scope = super::bot_tools::Scope::new(std::slice::from_ref(&gone));
    // in scope when the scope was made, and no longer a repo when its id is read
    std::fs::remove_dir_all(std::path::Path::new(&gone).join(".git")).unwrap();
    let units = r.t.bot_units(&mut scope).unwrap();
    assert_eq!((units.teams.contains(&bound), units.teams.contains(&free)), (false, true));
}

#[test]
fn the_bot_reads_the_row_of_a_card_with_its_outcome() {
    use super::items::assignee_tests::{card_edit, shown_of, team_target};
    let r = rig("card-log");
    agent(&r, "dev");
    let target = team_target(&team(&r, "T", &[]));
    let item = viec(&r, &r.a, "A");
    r.t.item_edit(&card_edit(&item.id, target, shown_of(&r.t, &r.desk, &item.id)), &r.desk).unwrap();
    let out = of(&r, "audit.list");
    let row = list(&out, "rows").iter().find(|x| x["kind"] == "bot_card.approved").unwrap_or_else(|| panic!("{}", out.answer));
    assert_eq!(row["outcome"], "assign");
}
