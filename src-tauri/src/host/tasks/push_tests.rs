//! Tests of the push gate (IKE-273, docs/h2b-gated-push-spec.md) with the fake runtime, a bare origin whose address carries `u:tok@`, and a
//! stub `gh` (a shell script, so these run on unix; the Desktop-only rules run everywhere).
// what only the unix tests (stub scripts) use is not used on Windows
#![cfg_attr(not(unix), allow(dead_code, unused_imports))]
use super::*;
use crate::git::review::tests::{leaks, out, run, Repo};
use crate::host::eventlog::EventLog;
use crate::host::store::Store;
use crate::host::{Host, NoObserver, RING_BYTES};
use crate::host_proto::RunState as WfState;
use std::path::Path;
use std::time::{Duration, Instant};

fn rig(repo: &Repo) -> (Arc<Tasks>, Arc<EventLog>) {
    rig_knowing(repo, Some(&[]))
}

/// `values`: what the filter of the run records knows; `None`: there is no filter.
fn rig_knowing(repo: &Repo, values: Option<&[&str]>) -> (Arc<Tasks>, Arc<EventLog>) {
    let d = &repo.data;
    let log = EventLog::open(&d.join("events"), 1).unwrap();
    let t = Tasks::new(Store::open(d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
    // these are not tests of the fence: the phone may approve here whatever this machine can fence
    crate::host::runtime::claude::sandbox::allow_unfenced_for_tests(d);
    t.role_save(&Role { id: "dev".into(), name: "Dev".into(), instruction: "You build.".into(), ..Default::default() }).unwrap();
    if let Some(values) = values {
        let values: Vec<String> = values.iter().map(|v| (*v).to_owned()).collect();
        t.records_knows(move || Ok(values.iter().cloned().collect::<crate::host::known::Values>()));
    }
    (t, log)
}

fn wait_for(what: &str, mut f: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(60);
    while !f() {
        assert!(Instant::now() < end, "gave up waiting for {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn said(summary: &str) -> String {
    json!([{ "event": "started" }, { "event": "finished", "outcome": "succeeded", "result": json!({ "summary": summary, "findings": [], "trace": {} }).to_string() }]).to_string()
}

fn stage(id: &str, summary: &str, push: bool) -> Stage {
    Stage {
        condition: None,
        checks: Default::default(),
        id: id.into(),
        name: format!("Stage {id}"),
        arrangement: Arrangement::Sequence,
        mode: StageMode::Auto,
        steps: vec![WorkflowStep { retry: None, id: "a".into(), role: "dev".into(), task: said(summary) }],
        fix_loop: None,
        gate: String::new(),
        push,
    }
}

fn begin(t: &Tasks, repo: &Repo, stages: Vec<Stage>) -> WorkflowRun {
    t.workflow_save(&Workflow { id: "wf-push".into(), name: "Ship".into(), description: String::new(), stages, builtin: None }).unwrap();
    let a = WfRunStart { workflow: "wf-push".into(), task: "Fix the login".into(), ticket: "IKE-9".into(), cwd: repo.work.clone(), runtime: Some("fake".into()), ..Default::default() };
    t.wfrun_start(&a, CLIENT_DESKTOP).unwrap()
}

fn the_gate(t: &Tasks, run: &WorkflowRun) -> Gate {
    wait_for("the push gate", || t.store.gate_stage_get(&run.id, "s1").unwrap().is_some());
    t.store.gate_stage_get(&run.id, "s1").unwrap().unwrap()
}

fn gate(t: &Tasks, id: &str) -> Gate {
    t.store.gate_get(id).unwrap().unwrap()
}

fn push_of(t: &Tasks, id: &str) -> PushGate {
    gate(t, id).push.unwrap()
}

/// What a client sends to approve what it shows.
fn bound(g: &Gate) -> GateDecide {
    let p = g.push.as_ref().unwrap();
    GateDecide { id: g.id.clone(), approve: true, head: Some(p.head.clone()), stamp: Some(p.stamp.clone()), text_hash: Some(p.text_hash.clone()) }
}

fn ended(t: &Tasks, run: &str) -> WorkflowRun {
    wait_for("the run to end", || t.wfrun_get(run).unwrap().state != WfState::Running);
    t.wfrun_get(run).unwrap()
}

/// The data of the log lines of `kind`.
fn logged(log: &EventLog, kind: &str) -> Vec<Value> {
    log.tail(0, 2000).into_iter().filter(|x| x["type"] == kind).map(|x| x["data"].clone()).collect()
}

fn pushed_or_failed(t: &Tasks, id: &str) {
    wait_for("the push to end", || {
        let p = push_of(t, id);
        !p.pushing && (p.url.is_some() || p.error.is_some())
    });
}

/// AC3, AC4, AC5, AC7, AC14, AC20: a stage with `push` waits at a gate that shows what will go, with no token anywhere; nothing leaves
/// before the Desktop approves; then the approved work is on origin, the link is the stage's note and the log says who approved.
#[cfg(unix)]
#[test]
fn a_push_stage_waits_at_a_gate_that_shows_what_will_go_and_the_desktop_approval_pushes_it() {
    let repo = Repo::new("gate-desktop");
    repo.stub_gh();
    let (t, log) = rig(&repo);
    let p = repo.path();
    run(p, &["checkout", "-q", "-b", "fix/x"]);
    fs_write(p, "a.txt", "one\ntwo\n");
    run(p, &["commit", "-q", "-am", "two"]);
    fs_write(p, "c.txt", "new\n");
    let events = t.watch();
    let r = begin(&t, &repo, vec![stage("s1", "Built the login fix", true)]);
    let g = the_gate(&t, &r);
    let root = t.task(&r.task_id).unwrap();
    let pg = g.push.clone().unwrap();
    assert_eq!((g.kind, g.state, g.label.as_deref()), (GateKind::Stage, GateState::Pending, Some("Push")));
    assert_eq!((pg.remote.as_str(), pg.branch.as_str(), pg.new_branch, pg.base.as_str()), ("https://host/o/r.git", "fix/x", false, "origin/main"));
    assert_eq!(pg.head, out(p, &["rev-parse", "HEAD"]));
    assert_eq!((pg.total, pg.commits.len(), pg.commits[0].subject.as_str(), pg.paths_total, pg.added), (1, 1, "two", 2, 2));
    let path = |n: &str| pg.paths.iter().find(|x| x.path == n).cloned().unwrap();
    assert_eq!((path("a.txt").committed, path("a.txt").uncommitted, path("c.txt").committed, path("c.txt").uncommitted), (true, false, false, true));
    assert_eq!((pg.title.as_str(), pg.body.as_str(), pg.rev, pg.blocked.clone(), pg.ci), (root.title.as_str(), "Built the login fix", 0, None, false));
    assert_eq!(pg.text_hash, crate::git::review::text_hash(&pg.title, &pg.body, &pg.branch));
    // nothing has left while the gate waits
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!((repo.on_origin("fix/x"), repo.gh_calls().contains("pr create")), (None, false));
    assert_eq!(t.wfrun_get(&r.id).unwrap().state, WfState::Running);
    // the Desktop approves what it showed
    let decided = t.gate_decide(&bound(&g), CLIENT_DESKTOP).unwrap();
    assert_eq!((decided.state, decided.decided_by.as_deref(), decided.push.as_ref().map(|p| p.pushing)), (GateState::Approved, Some("desktop"), Some(true)));
    let got = ended(&t, &r.id);
    assert_eq!((got.state, got.stages[0].state, got.stages[0].note.as_deref()), (WfState::Done, StepState::Succeeded, Some("https://host/o/r/pull/7")));
    let done = push_of(&t, &g.id);
    assert_eq!(done.url.as_deref(), Some("https://host/o/r/pull/7"));
    let sha = done.pushed.clone().unwrap();
    assert_eq!(repo.on_origin("fix/x").as_deref(), Some(sha.as_str()));
    assert_eq!(done.committed.as_deref(), Some(sha.as_str()), "the work not committed went in the host's commit");
    assert_eq!(out(p, &["rev-parse", &format!("{sha}^")]), pg.head);
    assert_eq!(std::fs::read_to_string(repo.root.join("body")).unwrap(), "Built the login fix");
    // a decision is final
    assert_eq!(t.gate_decide(&bound(&g), CLIENT_DESKTOP).unwrap_err().code, ErrorCode::Exists);
    // the log: who decided and what was pushed, never a token, the title or the body
    assert!(logged(&log, "gate.decided").iter().any(|x| x["gate"]["decidedBy"] == "desktop" && x["push"]["branch"] == "fix/x"));
    let done_line = logged(&log, "push.done").remove(0);
    assert_eq!((done_line["by"].as_str(), done_line["sha"].as_str(), done_line["url"].as_str(), done_line["run"].as_str()), (Some("desktop"), Some(sha.as_str()), Some("https://host/o/r/pull/7"), Some(r.id.as_str())));
    assert!(done_line.get("title").is_none() && !done_line.to_string().contains("Built the login fix"));
    let all: String = log.tail(0, 2000).iter().map(Value::to_string).collect();
    assert!(!leaks(&all), "the log holds the token");
    let heard: Vec<Event> = std::iter::from_fn(|| events.recv_timeout(Duration::from_millis(200)).ok()).collect();
    assert!(heard.iter().any(|e| matches!(e, Event::TaskEvent { kind, gate: Some(_), .. } if kind == "gate.pushed")));
    assert!(!leaks(&serde_json::to_string(&heard).unwrap()), "an event holds the token");
}

/// V1-7 (AC8 e, AC10, AC9 d): while the host is stopped a phone's approval of a push gate is refused with the stop's words, the gate stays
/// pending and nothing leaves; a rejection from the phone still works elsewhere (the other test), and the Desktop's own approval pushes.
#[cfg(unix)]
#[test]
fn while_stopped_a_phone_cannot_approve_a_push_gate_and_the_desktop_still_can() {
    let repo = Repo::new("gate-stopped");
    repo.stub_gh();
    let (t, log) = rig(&repo);
    fs_write(repo.path(), "c.txt", "new\n");
    let r = begin(&t, &repo, vec![stage("s1", "built", true)]);
    let shown = the_gate(&t, &r);
    t.store.set_stopped_for_tests(true);
    let e = t.gate_decide_by(&bound(&shown), "phone:Pixel").unwrap_err();
    assert_eq!((e.code, e.message), (ErrorCode::Forbidden, super::stopped_text()));
    // the refusal is synchronous and comes before any push thread: no wait is needed to see that nothing began
    assert_eq!((gate(&t, &shown.id).state, push_of(&t, &shown.id).pushing), (GateState::Pending, false), "pending, and no push begun");
    assert!(!repo.gh_calls().contains("pr create"));
    assert!(logged(&log, "unattended.refused").iter().any(|x| x["by"] == "phone:Pixel" && x["what"] == "gate" && x["reason"] == "stopped"));
    // by hand: the Desktop approves while stopped, and the push goes
    let ok = t.gate_decide(&bound(&shown), CLIENT_DESKTOP).unwrap();
    assert_eq!(ok.state, GateState::Approved);
    pushed_or_failed(&t, &shown.id);
    assert!(push_of(&t, &shown.id).url.is_some(), "{:?}", push_of(&t, &shown.id).error);
}

/// AC41: a push the Desktop approved and that has begun is not cancelled by the stop: the run (a rule's) is ended, the push goes on to its end.
#[cfg(unix)]
#[test]
fn a_push_that_is_approved_and_has_begun_is_not_cancelled_by_the_stop() {
    let repo = Repo::new("push-then-stop");
    repo.stub_gh();
    let (t, _log) = rig(&repo);
    fs_write(repo.path(), "c.txt", "new\n");
    t.workflow_save(&Workflow { id: "wf-push".into(), name: "Ship".into(), description: String::new(), stages: vec![stage("s1", "built", true)], builtin: None }).unwrap();
    let a = WfRunStart { workflow: "wf-push".into(), task: "Fix the login".into(), ticket: "IKE-9".into(), cwd: repo.work.clone(), runtime: Some("fake".into()), ..Default::default() };
    let r = t.wfrun_start_by(&a, &Decider::by("rule:hm-1")).unwrap();
    let shown = the_gate(&t, &r);
    // the engine is held off the run: a push that ends fast must not let the run finish (`done`) before the stop under test reaches it
    super::engine::PAUSED_RUNS.lock().unwrap().push(r.id.clone());
    drop(t.sched.lock().unwrap_or_else(|e| e.into_inner()));
    assert_eq!(t.gate_decide(&bound(&shown), CLIENT_DESKTOP).unwrap().state, GateState::Approved);
    let out = t.automatic_stop_and_wait(&super::switch::Stopper::Cli).unwrap();
    assert_eq!(out.state.failed, 0);
    assert_eq!(t.wfrun_get(&r.id).unwrap().end_reason.as_deref(), Some("stop"), "the run is ended by the stop");
    pushed_or_failed(&t, &shown.id);
    super::engine::PAUSED_RUNS.lock().unwrap().retain(|x| x != &r.id);
    let p = push_of(&t, &shown.id);
    assert!(p.url.is_some() && p.error.is_none(), "the push went to its end: {:?}", p.error);
    assert_eq!(gate(&t, &shown.id).state, GateState::Approved, "the stop leaves an approved gate as it is");
}

/// AC14, AC4: a rejected push gate ends its stage "not pushed" and the run goes on; nothing is on origin. A phone may reject.
#[cfg(unix)]
#[test]
fn rejecting_a_push_gate_ends_the_stage_not_pushed_and_the_run_goes_on() {
    let repo = Repo::new("gate-reject");
    repo.stub_gh();
    let (t, _) = rig(&repo);
    fs_write(repo.path(), "c.txt", "new\n");
    let r = begin(&t, &repo, vec![stage("s1", "built", true), stage("s2", "checked", false)]);
    let g = the_gate(&t, &r);
    assert!(g.push.as_ref().unwrap().new_branch, "on main: the host would make a branch");
    let no = t.gate_decide_by(&GateDecide { id: g.id.clone(), approve: false, ..Default::default() }, "phone:Pixel").unwrap();
    assert_eq!((no.state, no.decided_by.as_deref()), (GateState::Rejected, Some("phone:Pixel")));
    let got = ended(&t, &r.id);
    assert_eq!((got.state, got.stages[0].state, got.stages[0].note.as_deref(), got.stages[1].state), (WfState::Done, StepState::Succeeded, Some(NOT_PUSHED), StepState::Succeeded));
    assert_eq!(out(&repo.bare, &["for-each-ref", "--format=%(refname)", "refs/heads/"]), "refs/heads/main");
    assert!(!repo.gh_calls().contains("pr create"));
}

/// AC14: a stage with nothing to push makes no gate.
#[test]
fn a_push_stage_with_nothing_to_push_makes_no_gate() {
    let repo = Repo::new("gate-nothing");
    let (t, _) = rig(&repo);
    let r = begin(&t, &repo, vec![stage("s1", "looked", true)]);
    let got = ended(&t, &r.id);
    assert_eq!((got.state, got.stages[0].note.as_deref()), (WfState::Done, Some(NOTHING_TO_PUSH)));
    assert!(t.gate_list(&GateList { task: Some(r.task_id.clone()), ..Default::default() }).unwrap().is_empty());
}

/// AC16, AC20, AC22: the phone with the PIN approves a push gate as the Desktop does, bound to what it showed: what it read before an edit
/// is refused. No other client decides, and only the Desktop edits or retries.
#[cfg(unix)]
#[test]
fn stale_phone_approval_after_update_is_refused() {
    let repo = Repo::new("gate-phone");
    repo.stub_gh();
    let (t, log) = rig(&repo);
    fs_write(repo.path(), "c.txt", "new\n");
    let r = begin(&t, &repo, vec![stage("s1", "built", true)]);
    let shown = the_gate(&t, &r);
    for who in ["rule:m", "extension:e", "bot", "discord", "plan:pl-1", "hook", "phone:Pixel"] {
        assert_eq!(t.gate_decide(&bound(&shown), who).unwrap_err().code, ErrorCode::Forbidden, "{who}");
        assert_eq!(t.gate_push_edit(&GatePushEdit { id: shown.id.clone(), title: "x".into(), body: String::new(), branch: None }, who).unwrap_err().code, ErrorCode::Forbidden, "{who}");
        assert_eq!(t.gate_push_retry(&shown.id, who).unwrap_err().code, ErrorCode::Forbidden, "{who}");
    }
    assert_eq!(gate(&t, &shown.id).state, GateState::Pending);
    // the Desktop edits the text and the new branch's name
    let bad = |title: &str, body: &str, branch: Option<&str>| t.gate_push_edit(&GatePushEdit { id: shown.id.clone(), title: title.into(), body: body.into(), branch: branch.map(str::to_owned) }, CLIENT_DESKTOP).unwrap_err().code;
    assert_eq!(bad("", "", None), ErrorCode::InvalidArgs);
    assert_eq!(bad("a\nb", "", None), ErrorCode::InvalidArgs);
    assert_eq!(bad("T", &"x".repeat(16 * 1024 + 1), None), ErrorCode::InvalidArgs);
    assert_eq!(bad("T", "", Some("main")), ErrorCode::InvalidArgs);
    let edited = t.gate_push_edit(&GatePushEdit { id: shown.id.clone(), title: "Fix login".into(), body: "Saved body".into(), branch: Some("fix/phone".into()) }, CLIENT_DESKTOP).unwrap();
    let e = edited.push.clone().unwrap();
    assert_eq!((e.rev, e.branch.as_str(), e.text_hash.clone()), (1, "fix/phone", crate::git::review::text_hash("Fix login", "Saved body", "fix/phone")));
    assert!(!logged(&log, "gate.updated").iter().any(|x| x.to_string().contains("Saved body")), "the log never holds the text");
    // what the phone read before the edit, nothing, or only some of it: refused, nothing recorded
    for stale in [bound(&shown), GateDecide { id: shown.id.clone(), approve: true, ..Default::default() }, GateDecide { stamp: None, ..bound(&edited) }] {
        assert_eq!(t.gate_decide_by(&stale, "phone:Pixel").unwrap_err().code, ErrorCode::InvalidArgs);
        assert_eq!(gate(&t, &shown.id).state, GateState::Pending);
    }
    // what it reads now is approved, and the push is the phone's
    let ok = t.gate_decide_by(&bound(&edited), "phone:Pixel").unwrap();
    assert_eq!(ok.decided_by.as_deref(), Some("phone:Pixel"));
    pushed_or_failed(&t, &shown.id);
    assert!(push_of(&t, &shown.id).url.is_some(), "{:?}", push_of(&t, &shown.id).error);
    assert!(repo.on_origin("fix/phone").is_some());
    assert_eq!(std::fs::read_to_string(repo.root.join("body")).unwrap(), "Saved body");
    assert_eq!(logged(&log, "push.done")[0]["by"], "phone:Pixel");
    assert!(logged(&log, "gate.decided").iter().any(|x| x["gate"]["decidedBy"] == "phone:Pixel"));
}

/// AC21: a push that changes a CI file is approved at the Desktop only; the phone's approval is refused and the gate waits.
#[cfg(unix)]
#[test]
fn a_push_that_changes_ci_files_is_refused_from_the_phone_and_approved_at_the_desktop() {
    let repo = Repo::new("gate-ci");
    repo.stub_gh();
    let (t, _) = rig(&repo);
    let p = repo.path();
    for i in 0..60 {
        fs_write(p, &format!("f{i:02}.txt"), "x\n");
    }
    std::fs::create_dir_all(p.join(".github/workflows")).unwrap();
    fs_write(p, ".github/workflows/x.yml", "on: push\n");
    let r = begin(&t, &repo, vec![stage("s1", "built", true)]);
    let g = the_gate(&t, &r);
    let pg = g.push.clone().unwrap();
    assert!(pg.ci && pg.paths[0].ci && pg.paths[0].path == ".github/workflows/x.yml", "CI paths first");
    assert_eq!((pg.paths.len(), pg.paths_total), (50, 61));
    assert_eq!(t.gate_decide_by(&bound(&g), "phone:Pixel").unwrap_err().code, ErrorCode::Forbidden);
    assert_eq!(gate(&t, &g.id).state, GateState::Pending);
    t.gate_decide(&bound(&g), CLIENT_DESKTOP).unwrap();
    pushed_or_failed(&t, &g.id);
    assert!(push_of(&t, &g.id).url.is_some());
}

/// AC17: a folder that changed after the gate was made refreshes it and the approval records nothing; one that changed after the approval
/// and before a retry opens the gate again, and nothing is pushed.
#[cfg(unix)]
#[test]
fn a_folder_that_changed_since_the_gate_refreshes_it_and_the_approval_records_nothing() {
    use std::os::unix::fs::PermissionsExt;
    let repo = Repo::new("gate-changed");
    repo.stub_gh();
    let (t, log) = rig(&repo);
    let p = repo.path();
    run(p, &["checkout", "-q", "-b", "fix/c"]);
    fs_write(p, "c.txt", "new\n");
    let events = t.watch();
    let r = begin(&t, &repo, vec![stage("s1", "built", true)]);
    let g = the_gate(&t, &r);
    fs_write(p, "d.txt", "later\n");
    assert_eq!(t.gate_decide(&bound(&g), CLIENT_DESKTOP).unwrap_err().code, ErrorCode::InvalidArgs);
    let fresh = gate(&t, &g.id);
    let fp = fresh.push.clone().unwrap();
    assert_eq!((fresh.state, fp.rev, fp.paths_total), (GateState::Pending, 1, 2));
    assert_ne!(fp.stamp, g.push.as_ref().unwrap().stamp);
    assert!(!logged(&log, "gate.updated").is_empty());
    assert!(std::iter::from_fn(|| events.recv_timeout(Duration::from_millis(200)).ok()).any(|e| matches!(e, Event::TaskEvent { ref kind, .. } if kind == "gate.updated")));
    // origin refuses the push; then a commit is made in the folder before the retry
    let hook = repo.bare.join("hooks/pre-receive");
    std::fs::write(&hook, "#!/bin/sh\nexit 1\n").unwrap();
    std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    t.gate_decide(&bound(&fresh), CLIENT_DESKTOP).unwrap();
    pushed_or_failed(&t, &g.id);
    assert_eq!(gate(&t, &g.id).state, GateState::Approved);
    std::fs::remove_file(&hook).unwrap();
    fs_write(p, "e.txt", "after\n");
    run(p, &["add", "e.txt"]);
    run(p, &["commit", "-q", "-m", "after the approval"]);
    t.gate_push_retry(&g.id, CLIENT_DESKTOP).unwrap();
    wait_for("the gate to open again", || gate(&t, &g.id).state == GateState::Pending);
    let again = push_of(&t, &g.id);
    assert_eq!((again.rev, again.pushing), (2, false));
    assert_eq!(repo.on_origin("fix/c"), None, "nothing was pushed");
}

/// AC9: a push origin refuses and a `gh` that is not logged in leave the gate approved with the message, redacted; the branch stays local;
/// a retry runs only what is left and the stage ends with the link.
#[cfg(unix)]
#[test]
fn a_push_that_fails_leaves_the_gate_approved_and_a_retry_finishes_it() {
    use std::os::unix::fs::PermissionsExt;
    let repo = Repo::new("gate-retry");
    repo.stub_gh();
    let (t, log) = rig(&repo);
    let p = repo.path();
    fs_write(p, "c.txt", "new\n");
    let hook = repo.bare.join("hooks/pre-receive");
    std::fs::write(&hook, "#!/bin/sh\necho \"refused https://u:tok@host/o/r.git\" >&2\nexit 1\n").unwrap();
    std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    let r = begin(&t, &repo, vec![stage("s1", "built", true)]);
    let g = the_gate(&t, &r);
    t.gate_decide_by(&bound(&g), "phone:Pixel").unwrap();
    pushed_or_failed(&t, &g.id);
    let failed = push_of(&t, &g.id);
    let error = failed.error.clone().unwrap();
    assert!(error.contains("refused") && !leaks(&error), "{error}");
    assert!(failed.committed.is_some() && failed.pushed.is_none() && failed.url.is_none());
    assert_eq!((gate(&t, &g.id).state, repo.on_origin(&failed.branch)), (GateState::Approved, None));
    assert_eq!(t.wfrun_get(&r.id).unwrap().state, WfState::Running, "the stage waits for the push");
    // origin takes it now, gh is not logged in once
    std::fs::remove_file(&hook).unwrap();
    std::fs::write(repo.root.join("fail"), "").unwrap();
    t.gate_push_retry(&g.id, CLIENT_DESKTOP).unwrap();
    wait_for("the retry to end", || push_of(&t, &g.id).error.as_deref().is_some_and(|e| e != error));
    let half = push_of(&t, &g.id);
    assert_eq!(half.pushed, failed.committed, "the host's commit is what went");
    assert_eq!(repo.on_origin(&half.branch), half.pushed);
    // the last retry makes the pull request and pushes nothing again
    t.gate_push_retry(&g.id, CLIENT_DESKTOP).unwrap();
    let got = ended(&t, &r.id);
    assert_eq!(got.stages[0].note.as_deref(), Some("https://host/o/r/pull/7"));
    assert_eq!(logged(&log, "push.failed").len(), 2);
    assert!(!leaks(&logged(&log, "push.failed").iter().map(Value::to_string).collect::<String>()));
    // the push stays the approver's; the log says who asked again
    let done = logged(&log, "push.done");
    assert_eq!((done.len(), done[0]["by"].as_str(), done[0]["retriedBy"].as_str()), (1, Some("phone:Pixel"), Some("desktop")));
}

/// AC10: other work in the folder holds the approval; the gate's own run does not.
#[cfg(unix)]
#[test]
fn a_folder_with_other_work_going_in_it_is_not_pushed() {
    let repo = Repo::new("gate-busy");
    repo.stub_gh();
    let (t, _) = rig(&repo);
    fs_write(repo.path(), "c.txt", "new\n");
    let r = begin(&t, &repo, vec![stage("s1", "built", true)]);
    let g = the_gate(&t, &r);
    let busy = t.create(&NewTask { title: "Busy".into(), prompt: r#"[{"event":"started"},{"event":"hang"}]"#.into(), cwd: repo.work.clone(), repo: None, legacy: None, grant: None }).unwrap();
    t.start(&ExecutionStart { task: busy.id.clone(), runtime: Some("fake".into()), ..Default::default() }).unwrap();
    wait_for("the other task to run", || t.task(&busy.id).unwrap().observed == TaskObserved::Running);
    assert_eq!(t.gate_decide(&bound(&g), CLIENT_DESKTOP).unwrap_err().code, ErrorCode::InvalidArgs);
    assert_eq!(gate(&t, &g.id).state, GateState::Pending);
    t.cancel_task(&busy.id).unwrap();
    wait_for("the other task to end", || t.task(&busy.id).unwrap().observed != TaskObserved::Running);
    t.gate_decide(&bound(&g), CLIENT_DESKTOP).unwrap();
    assert_eq!(ended(&t, &r.id).state, WfState::Done);
}

/// AC8: where no fence holds and the owner has not allowed it, a phone's approval of a push gate changes nothing and is logged.
#[test]
fn where_no_fence_holds_a_phone_cannot_approve_a_push_gate() {
    use crate::host_proto::msg::SandboxSet;
    let repo = Repo::new("gate-unfenced");
    let (t, log) = rig(&repo);
    let task = t.create(&NewTask { title: "T".into(), prompt: "p".into(), cwd: repo.work.clone(), repo: None, legacy: None, grant: None }).unwrap();
    let (g, _) = t.store.gate_ensure_stage(&task.id, "wr-1", "s1", "Push", Some(&PushGate { head: "h".into(), stamp: "s".into(), text_hash: "x".into(), ..Default::default() })).unwrap();
    crate::host::runtime::claude::sandbox::set(&repo.data, &SandboxSet { off: true, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None }).unwrap();
    assert_eq!(t.gate_decide_by(&bound(&g), "phone:Pixel").unwrap_err().code, ErrorCode::Forbidden);
    assert_eq!(gate(&t, &g.id).state, GateState::Pending);
    assert!(!logged(&log, "unattended.refused").is_empty());
}

/// AC28 (and AC19 on the gate's path): a gate blocked by a key of the folder's config clears once the key is gone and the Desktop checks
/// again; the push then makes the new branch with no hook of the folder run.
#[cfg(unix)]
#[test]
fn a_blocked_push_gate_clears_when_checked_again_and_its_push_runs_no_hook() {
    use std::os::unix::fs::PermissionsExt;
    let repo = Repo::new("gate-blocked");
    repo.stub_gh();
    let (t, _) = rig(&repo);
    let p = repo.path();
    run(p, &["config", "pull.rebase", "true"]);
    let mark = repo.root.join("hook-ran");
    for hook in ["pre-push", "post-checkout", "pre-commit"] {
        let h = p.join(".git/hooks").join(hook);
        std::fs::write(&h, format!("#!/bin/sh\ntouch {}\n", mark.display())).unwrap();
        std::fs::set_permissions(&h, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    fs_write(p, "c.txt", "new\n");
    let r = begin(&t, &repo, vec![stage("s1", "built", true)]);
    let g = the_gate(&t, &r);
    assert!(g.push.as_ref().unwrap().blocked.as_deref().is_some_and(|b| b.contains("pull.rebase")));
    assert_eq!(t.gate_decide(&bound(&g), CLIENT_DESKTOP).unwrap_err().code, ErrorCode::InvalidArgs);
    run(p, &["config", "--unset", "pull.rebase"]);
    t.gate_push_retry(&g.id, CLIENT_DESKTOP).unwrap();
    wait_for("the gate to be read again", || push_of(&t, &g.id).rev == 1);
    let clear = gate(&t, &g.id);
    let cp = clear.push.clone().unwrap();
    assert_eq!((cp.blocked, cp.new_branch, cp.paths_total), (None, true, 1));
    t.gate_decide(&bound(&clear), CLIENT_DESKTOP).unwrap();
    assert_eq!(ended(&t, &r.id).state, WfState::Done);
    assert!(repo.on_origin(&cp.branch).is_some() && cp.branch.starts_with("iketerm/"));
    assert!(!mark.exists(), "a hook of the folder ran");
}

#[test]
fn the_default_body_is_what_the_steps_said_else_the_tasks_words() {
    assert_eq!(body_of(&["One".into(), " ".into(), "Two".into()], "words"), "One\n\nTwo");
    assert_eq!(body_of(&[], "words"), "words");
    // not cut here: the gate is cut after the filter
    assert_eq!(body_of(&["x".repeat(20_000)], "").len(), 20_000);
}

fn fs_write(dir: &Path, name: &str, text: &str) {
    std::fs::write(dir.join(name), text).unwrap();
}

/// AC19 and AC7 on the Desktop's "Tạo PR": the same allowlist refuses a local credential helper with nothing pushed and no `gh` call, and
/// the pull request made logs who asked.
#[cfg(unix)]
#[test]
fn the_desktops_pull_request_goes_through_the_same_hardened_push_and_logs_who_asked() {
    let repo = Repo::new("hand");
    repo.stub_gh();
    let (t, log) = rig(&repo);
    let p = repo.path();
    let task = t.create(&NewTask { title: "Fix".into(), prompt: "p".into(), cwd: repo.work.clone(), repo: None, legacy: None, grant: None }).unwrap();
    fs_write(p, "c.txt", "new\n");
    run(p, &["config", "credential.helper", "!echo password=x"]);
    let r = t.review_read(&ReviewRead { task: task.id.clone(), base: None }, CLIENT_DESKTOP).unwrap();
    assert!(r.blocked.as_deref().is_some_and(|b| b.contains("credential.helper")));
    // the address the review showed is sent back: none (an older Desktop) or another one is refused, nothing pushed
    let r0 = t.review_read(&ReviewRead { task: task.id.clone(), base: None }, CLIENT_DESKTOP).unwrap();
    assert_eq!(r0.remote, None, "a refused folder is read as blocked, nothing else");
    let ask = |r: &ReviewOk| ReviewPrCreate { task: task.id.clone(), stamp: r.stamp.clone(), base: "origin/main".into(), branch: Some("fix/hand".into()), title: "Fix".into(), body: "B".into(), head: Some(r.head.clone()), remote: r.remote.clone() };
    let no = t.review_pr_create(&ask(&r), CLIENT_DESKTOP).unwrap_err();
    assert!(no.message.contains("credential.helper"), "{}", no.message);
    assert_eq!((repo.on_origin("fix/hand"), repo.gh_calls()), (None, String::new()));
    run(p, &["config", "--unset", "credential.helper"]);
    let r = t.review_read(&ReviewRead { task: task.id.clone(), base: None }, CLIENT_DESKTOP).unwrap();
    assert_eq!(r.remote.as_deref(), Some("https://host/o/r.git"), "the address, without its login");
    let e = t.review_pr_create(&ReviewPrCreate { remote: None, ..ask(&r) }, CLIENT_DESKTOP).unwrap_err();
    assert!(e.message.contains("Desktop") && !e.message.contains("()"), "{}", e.message);
    let e = t.review_pr_create(&ReviewPrCreate { remote: Some("https://u:tok@host/other/r.git".into()), ..ask(&r) }, CLIENT_DESKTOP).unwrap_err();
    assert!(e.message.contains("https://host/o/r.git") && e.message.contains("https://host/other/r.git") && !leaks(&e.message), "{}", e.message);
    assert_eq!(repo.on_origin("fix/hand"), None);
    assert_eq!(t.review_pr_create(&ask(&r), CLIENT_DESKTOP).unwrap().url, "https://host/o/r/pull/7");
    assert!(repo.on_origin("fix/hand").is_some());
    let made = logged(&log, "review.pr_created");
    assert_eq!((made[0]["by"].as_str(), made[0]["branch"].as_str()), (Some("desktop"), Some("fix/hand")));
}

/// M2a: a run going in a linked worktree of the same repo (it shares the config and the refs) holds the approval, as other work in the
/// folder or its repo's top does; and an approved gate is not pushed again while it goes.
#[cfg(unix)]
#[test]
fn work_in_a_linked_worktree_of_the_repo_holds_the_push() {
    let repo = Repo::new("gate-worktree");
    repo.stub_gh();
    let (t, _) = rig(&repo);
    let p = repo.path();
    let wt = repo.root.join("wt");
    run(p, &["worktree", "add", "-q", "-b", "other", wt.to_str().unwrap()]);
    run(p, &["checkout", "-q", "-b", "fix/w"]);
    fs_write(p, "c.txt", "new\n");
    let r = begin(&t, &repo, vec![stage("s1", "built", true)]);
    let g = the_gate(&t, &r);
    let busy = t.create(&NewTask { title: "Busy".into(), prompt: r#"[{"event":"started"},{"event":"hang"}]"#.into(), cwd: wt.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
    t.start(&ExecutionStart { task: busy.id.clone(), runtime: Some("fake".into()), ..Default::default() }).unwrap();
    wait_for("the other task to run", || t.task(&busy.id).unwrap().observed == TaskObserved::Running);
    assert_eq!(t.gate_decide(&bound(&g), CLIENT_DESKTOP).unwrap_err().code, ErrorCode::InvalidArgs);
    assert_eq!(gate(&t, &g.id).state, GateState::Pending);
    // approved while nothing went, its push failed; a retry while the worktree is busy again is refused
    t.cancel_task(&busy.id).unwrap();
    wait_for("the other task to end", || t.task(&busy.id).unwrap().observed != TaskObserved::Running);
    let hook = repo.bare.join("hooks/pre-receive");
    std::fs::write(&hook, "#!/bin/sh\nexit 1\n").unwrap();
    std::fs::set_permissions(&hook, <std::fs::Permissions as std::os::unix::fs::PermissionsExt>::from_mode(0o755)).unwrap();
    t.gate_decide(&bound(&g), CLIENT_DESKTOP).unwrap();
    pushed_or_failed(&t, &g.id);
    let again = t.create(&NewTask { title: "Busy".into(), prompt: r#"[{"event":"started"},{"event":"hang"}]"#.into(), cwd: wt.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
    t.start(&ExecutionStart { task: again.id.clone(), runtime: Some("fake".into()), ..Default::default() }).unwrap();
    wait_for("the other task to run", || t.task(&again.id).unwrap().observed == TaskObserved::Running);
    assert_eq!(t.gate_push_retry(&g.id, CLIENT_DESKTOP).unwrap_err().code, ErrorCode::InvalidArgs);
    t.cancel_task(&again.id).unwrap();
}

/// IKE-303: a linked worktree whose pointers do not hold (moved by hand: its back-reference names the old place) is no longer known as one
/// of the repo, and the push still waits while a run goes in it: the check fails closed.
#[cfg(unix)]
#[test]
fn work_in_a_worktree_with_a_stale_pointer_still_holds_the_push() {
    let repo = Repo::new("gate-stale-worktree");
    repo.stub_gh();
    let (t, _) = rig(&repo);
    let p = repo.path();
    let wt = repo.root.join("wt");
    run(p, &["worktree", "add", "-q", "-b", "other", wt.to_str().unwrap()]);
    std::fs::write(p.join(".git/worktrees/wt/gitdir"), format!("{}\n", repo.root.join("moved/.git").display())).unwrap();
    assert!(crate::git::hardened::repo_dirs(&wt).is_none(), "the stale worktree is refused");
    run(p, &["checkout", "-q", "-b", "fix/w"]);
    fs_write(p, "c.txt", "new\n");
    let r = begin(&t, &repo, vec![stage("s1", "built", true)]);
    let g = the_gate(&t, &r);
    let busy = t.create(&NewTask { title: "Busy".into(), prompt: r#"[{"event":"started"},{"event":"hang"}]"#.into(), cwd: wt.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
    t.start(&ExecutionStart { task: busy.id.clone(), runtime: Some("fake".into()), ..Default::default() }).unwrap();
    wait_for("the other task to run", || t.task(&busy.id).unwrap().observed == TaskObserved::Running);
    let e = t.gate_decide(&bound(&g), CLIENT_DESKTOP).unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs);
    assert!(e.message.contains(wt.to_str().unwrap()), "the message names the folder: {}", e.message);
    // the phone is not given another Task's folder
    let e = t.gate_decide_by(&bound(&g), "phone:Pixel").unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgs);
    assert!(!e.message.contains(wt.to_str().unwrap()) && !e.message.contains(&repo.root.to_string_lossy().into_owned()), "no path to the phone: {}", e.message);
    assert_eq!(gate(&t, &g.id).state, GateState::Pending);
    t.cancel_task(&busy.id).unwrap();
}

/// IKE-303: a folder whose `.git` the host refuses and that the repo does not name (a `--separate-git-dir` repo of another project) does
/// not hold the push.
#[cfg(unix)]
#[test]
fn work_in_an_unrelated_folder_with_a_refused_git_does_not_hold_the_push() {
    let repo = Repo::new("gate-unrelated");
    repo.stub_gh();
    let (t, _) = rig(&repo);
    let p = repo.path();
    let other = repo.root.join("other");
    run(&repo.root, &["init", "-q", "--separate-git-dir", repo.root.join("other.git").to_str().unwrap(), other.to_str().unwrap()]);
    assert!(crate::git::hardened::repo_dirs(&other).is_none(), "the separate-git-dir repo is refused");
    run(p, &["checkout", "-q", "-b", "fix/w"]);
    fs_write(p, "c.txt", "new\n");
    let r = begin(&t, &repo, vec![stage("s1", "built", true)]);
    let g = the_gate(&t, &r);
    let busy = t.create(&NewTask { title: "Busy".into(), prompt: r#"[{"event":"started"},{"event":"hang"}]"#.into(), cwd: other.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
    t.start(&ExecutionStart { task: busy.id.clone(), runtime: Some("fake".into()), ..Default::default() }).unwrap();
    wait_for("the other task to run", || t.task(&busy.id).unwrap().observed == TaskObserved::Running);
    t.gate_decide(&bound(&g), CLIENT_DESKTOP).unwrap();
    pushed_or_failed(&t, &g.id);
    t.cancel_task(&busy.id).unwrap();
}

/// A run cancelled while its push gate waited leaves the gate settled by the host; the run that goes on asks again (a new pending gate),
/// never ends "not pushed" on the host's settling.
#[cfg(unix)]
#[test]
fn a_resumed_run_asks_again_at_a_push_gate_its_cancel_settled() {
    let repo = Repo::new("gate-resume");
    repo.stub_gh();
    let (t, _) = rig(&repo);
    fs_write(repo.path(), "c.txt", "new\n");
    let r = begin(&t, &repo, vec![stage("s1", "built", true)]);
    let g = the_gate(&t, &r);
    t.wfrun_cancel(&r.id).unwrap();
    let settled = gate(&t, &g.id);
    assert_eq!((settled.state, settled.decided_by.as_deref()), (GateState::Rejected, Some("host")));
    t.wfrun_resume(&r.id, CLIENT_DESKTOP).unwrap();
    wait_for("the gate to be asked again", || t.store.gate_stage_get(&r.id, "s1").unwrap().is_some_and(|g| g.state == GateState::Pending));
    let asked = t.store.gate_stage_get(&r.id, "s1").unwrap().unwrap();
    assert_eq!((asked.decided_by.clone(), t.wfrun_get(&r.id).unwrap().state), (None, WfState::Running));
    t.gate_decide(&bound(&asked), CLIENT_DESKTOP).unwrap();
    let got = ended(&t, &r.id);
    assert_eq!((got.state, got.stages[0].note.as_deref()), (WfState::Done, Some("https://host/o/r/pull/7")));
}

/// AC24 and m3: a push gate is built and re-read off the engine lock and off the push lock, each git command capped: with a `git` that
/// sleeps, another run's pass finishes and another gate is edited meanwhile, and the slow gate ends blocked.
#[cfg(unix)]
#[test]
fn a_slow_git_holds_neither_another_runs_pass_nor_another_gate() {
    use std::os::unix::fs::PermissionsExt;
    let slow = Repo::new("gate-slow");
    let fast = Repo::new("gate-fast");
    fast.stub_gh();
    let (t, _) = rig(&slow);
    crate::git::hardened::SLOW.lock().unwrap().push((slow.root.clone(), 5));
    let stub = slow.bin.join("git");
    std::fs::write(&stub, "#!/bin/sh\nsleep 30\n").unwrap();
    std::fs::set_permissions(&stub, std::fs::Permissions::from_mode(0o755)).unwrap();
    fs_write(slow.path(), "c.txt", "new\n");
    fs_write(fast.path(), "c.txt", "new\n");
    let started = Instant::now();
    let r = begin(&t, &slow, vec![stage("s1", "built", true)]);
    // another workflow in another folder starts and ends while the slow gate is built
    t.workflow_save(&Workflow { id: "wf-other".into(), name: "Other".into(), description: String::new(), stages: vec![stage("s1", "x", false)], builtin: None }).unwrap();
    let other = t.wfrun_start(&WfRunStart { workflow: "wf-other".into(), task: "t".into(), cwd: fast.work.clone(), runtime: Some("fake".into()), ..Default::default() }, CLIENT_DESKTOP).unwrap();
    assert_eq!(ended(&t, &other.id).state, WfState::Done);
    assert!(t.store.gate_stage_get(&r.id, "s1").unwrap().is_none(), "the slow gate is still being built ({:?})", started.elapsed());
    let g = the_gate(&t, &r);
    assert!(g.push.as_ref().unwrap().blocked.is_some(), "the timeout blocks the gate");
    // a gate elsewhere is edited while the slow folder is read for an approval
    let rf = t.wfrun_start(&WfRunStart { workflow: "wf-push".into(), task: "t".into(), cwd: fast.work.clone(), runtime: Some("fake".into()), ..Default::default() }, CLIENT_DESKTOP).unwrap();
    let gf = the_gate(&t, &rf);
    let mut p = g.push.clone().unwrap();
    p.blocked = None;
    t.store.gate_push_set(&g.id, &p).unwrap();
    let (t2, slow_gate) = (t.clone(), gate(&t, &g.id));
    let approving = std::thread::spawn(move || t2.gate_decide(&bound(&slow_gate), CLIENT_DESKTOP));
    std::thread::sleep(Duration::from_millis(500));
    let edit_started = Instant::now();
    t.gate_push_edit(&GatePushEdit { id: gf.id.clone(), title: "Other".into(), body: String::new(), branch: None }, CLIENT_DESKTOP).unwrap();
    assert!(edit_started.elapsed() < Duration::from_secs(3), "{:?}", edit_started.elapsed());
    assert_eq!(approving.join().unwrap().unwrap_err().code, ErrorCode::InvalidArgs, "the slow folder could not be read");
}

/// A push gate opened again after its run ended (its push found the folder changed while the run was cancelled) is not decided.
#[cfg(unix)]
#[test]
fn a_push_gate_of_a_run_that_ended_is_not_approved() {
    let repo = Repo::new("gate-ended");
    let (t, _) = rig(&repo);
    fs_write(repo.path(), "c.txt", "new\n");
    let r = begin(&t, &repo, vec![stage("s1", "built", true)]);
    let g = the_gate(&t, &r);
    t.store.gate_decide(&g.id, GateState::Approved, CLIENT_DESKTOP, &crate::host::audit::Signer::test()).unwrap();
    t.wfrun_cancel(&r.id).unwrap();
    assert!(t.store.gate_push_reopen(&g.id, g.push.as_ref().unwrap()).unwrap());
    assert_eq!(t.gate_decide_by(&bound(&g), "phone:Pixel").unwrap_err().code, ErrorCode::Exists);
    assert_eq!(t.gate_decide(&GateDecide { id: g.id.clone(), approve: false, ..Default::default() }, CLIENT_DESKTOP).unwrap_err().code, ErrorCode::Exists);
}

/// A run whose first stage ends in a plain gate (approved here), then a stage that pushes, then one with a gate of its own. `before` is done
/// while the first gate waits. Answers when the push gate of the second stage is there.
#[cfg(unix)]
fn at_the_later_push(t: &Tasks, repo: &Repo, before: impl FnOnce(&Path)) -> (WorkflowRun, Gate) {
    let mut first = stage("s1", "built", false);
    first.gate = "Review".into();
    let mut last = stage("s3", "after", false);
    last.gate = "Later".into();
    fs_write(repo.path(), "c.txt", "new\n");
    let r = begin(t, repo, vec![first, stage("s2", "shipped", true), last]);
    let review = the_gate(t, &r);
    before(repo.path());
    t.gate_decide(&GateDecide { id: review.id, approve: true, ..Default::default() }, CLIENT_DESKTOP).unwrap();
    wait_for("the push gate", || t.store.gate_stage_get(&r.id, "s2").unwrap().is_some());
    let push = t.store.gate_stage_get(&r.id, "s2").unwrap().unwrap();
    (r, push)
}

/// What IKE-373 reads of a running run (spec 4H.1): `gate.list` with its root `task`, `state: approved`, `limit: 1`.
#[cfg(unix)]
fn newest_approved(t: &Tasks, r: &WorkflowRun) -> Vec<(String, Option<String>)> {
    t.gate_list(&GateList { task: Some(r.task_id.clone()), state: Some(GateState::Approved), limit: Some(1) }).unwrap().into_iter().map(|g| (g.id, g.label)).collect()
}

/// IKE-373: while a push of a later stage has failed, and again after a retry that failed, the newest approved gate of the run's root Task
/// is that push. The run stands at that stage, so no gate of a later one is made while it waits.
#[cfg(unix)]
#[test]
fn a_failed_push_of_a_later_stage_is_the_newest_approved_gate_of_the_root() {
    use std::os::unix::fs::PermissionsExt;
    let repo = Repo::new("gate-newest-failed");
    repo.stub_gh();
    let (t, _) = rig(&repo);
    run(repo.path(), &["checkout", "-q", "-b", "fix/x"]);
    let hook = repo.bare.join("hooks/pre-receive");
    std::fs::write(&hook, "#!/bin/sh\nexit 1\n").unwrap();
    std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    let (r, push) = at_the_later_push(&t, &repo, |_| {});
    t.gate_decide(&bound(&push), CLIENT_DESKTOP).unwrap();
    pushed_or_failed(&t, &push.id);
    let want = vec![(push.id.clone(), Some("Push".to_string()))];
    for again in [false, true] {
        if again {
            t.gate_push_retry(&push.id, CLIENT_DESKTOP).unwrap();
            pushed_or_failed(&t, &push.id);
        }
        assert!(push_of(&t, &push.id).error.is_some() && gate(&t, &push.id).state == GateState::Approved, "{again}");
        assert_eq!(newest_approved(&t, &r), want, "{again}");
        // Home asks this only of the runs `wfrun.list` gives as running
        let running = t.wfrun_list(&WfRunList { workflow: None, state: Some(WfState::Running), limit: Some(200) }).unwrap();
        assert!(running.iter().any(|x| x.id == r.id && x.state == WfState::Running), "{again}: {running:?}");
        assert_eq!((t.store.gate_stage_get(&r.id, "s3").unwrap(), t.wfrun_get(&r.id).unwrap().state), (None, WfState::Running), "{again}");
    }
}

/// IKE-373: a push that is blocked is never approved (`push.rs`). It is a pending gate of the run's root Task, which the screens read apart,
/// and the newest approved gate is still the earlier stage's.
#[cfg(unix)]
#[test]
fn a_blocked_push_of_a_later_stage_is_a_pending_gate_of_the_root() {
    let repo = Repo::new("gate-newest-blocked");
    repo.stub_gh();
    let (t, _) = rig(&repo);
    let (r, push) = at_the_later_push(&t, &repo, |p| {
        run(p, &["config", "pull.rebase", "true"]);
    });
    let pending: Vec<(String, bool)> = t.gate_list(&GateList { task: Some(r.task_id.clone()), state: Some(GateState::Pending), limit: None }).unwrap().into_iter().map(|g| (g.id, g.push.is_some_and(|p| p.blocked.is_some()))).collect();
    assert_eq!(pending, vec![(push.id, true)]);
    let review = t.store.gate_stage_get(&r.id, "s1").unwrap().unwrap();
    assert_eq!(newest_approved(&t, &r), vec![(review.id, Some("Review".to_string()))]);
}

/// The rig with an approved list of one check, `test`, which a stand-in passes, the repo's folder as the list keeps it, and a push stage
/// that names the check.
#[cfg(unix)]
fn checked_rig(repo: &Repo) -> (Arc<Tasks>, String, Stage) {
    use crate::host::command_run::{Check, Done as CheckDone, Ended, Output};
    let p = repo.path();
    let (t, _) = rig(repo);
    // an approved list of one check, which a stand-in passes
    crate::host::runtime::claude::sandbox::reading_for_tests(&repo.data, Some(Some("windows")), true);
    t.audit_source_for_tests(crate::host::audit::KeySource::Mem(crate::host::audit::MemKeys::new()));
    *t.check_work.runner.lock().unwrap() = Some(Arc::new(|_: &Check, _: &std::sync::atomic::AtomicBool| CheckDone { ended: Ended::Exited(Some(0)), fenced: false, no_network: false, output: Output::default(), left: None }));
    let folder = crate::host::repoid::main_worktree(p).unwrap();
    let body = r#"{"checks":[{"name":"test","command":"npm test","args":["npm","test"],"minutes":1,"required":true}],"prepare":null}"#;
    let made = super::super::checks::made(&folder).unwrap();
    let hash = super::super::checks::list_hash(&folder, made.as_deref(), false, body).unwrap();
    let made = made.map_or("NULL".into(), |m| format!("'{m}'"));
    t.store.conn_for_tests().execute_batch(&format!("INSERT INTO check_lists VALUES ('cl-1', '{folder}', {made}, '{body}', 0, '{hash}', 'by', 't', NULL)")).unwrap();
    t.checks_start();
    let mut s = stage("s1", "built", true);
    s.checks = vec!["test".into()];
    (t, folder, s)
}

/// The engine leaves the run alone until `let_go`.
#[cfg(unix)]
fn hold(t: &Tasks, run: &str) {
    super::engine::PAUSED_RUNS.lock().unwrap().push(run.to_string());
    drop(t.sched.lock().unwrap_or_else(|e| e.into_inner()));
}

/// Lets the engine at the run again, and has made one pass over it when this returns.
#[cfg(unix)]
fn let_go(t: &Tasks, run: &str) {
    super::engine::PAUSED_RUNS.lock().unwrap().retain(|x| x != run);
    t.engine_pass(run);
}

#[cfg(unix)]
fn a_hook_on_origin(repo: &Repo, text: &str) {
    use std::os::unix::fs::PermissionsExt;
    let hook = repo.bare.join("hooks/pre-receive");
    std::fs::write(&hook, format!("#!/bin/sh\n{text}\n")).unwrap();
    std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// The row and the word of each check the stage shows. Not the rows of the folder: a run that is done asks for the new content there.
#[cfg(unix)]
fn stage_answer(t: &Tasks, run: &str) -> Vec<(Option<String>, String)> {
    t.wfrun_get(run).unwrap().stages[0].checks.iter().map(|c| (c.id.clone(), c.state.clone())).collect()
}

#[cfg(unix)]
fn requests_made(repo: &Repo) -> usize {
    repo.gh_calls().matches("pr create").count()
}

/// A push gate of a stage with checks can be approved only for a push stamp at which every one of them passed: one story for each way
/// new content comes into the gate.
#[cfg(unix)]
#[test]
fn a_push_gate_of_a_checked_stage_is_approved_only_for_content_its_checks_passed_on() {
    use std::os::unix::fs::PermissionsExt;
    let repo = Repo::new("gate-checked");
    repo.stub_gh();
    let p = repo.path();
    run(p, &["checkout", "-q", "-b", "fix/k"]);
    fs_write(p, "c.txt", "new\n");
    let (t, folder, s) = checked_rig(&repo);

    let rows = || t.store.check_runs_of(&folder).unwrap();
    let rerun = || {
        let before = rows().len();
        t.check_run(&crate::host_proto::CheckRunArgs { folder: folder.clone(), ..Default::default() }, &super::super::items::test_desktop(&repo.data)).unwrap();
        wait_for("the check to pass", || rows().len() > before && rows().iter().all(|x| x.state == "passed"));
    };
    // the folder changes while the gate is read, after the checks were asked
    let moves = |file: &'static str| {
        let at = p.join(file);
        *t.check_work.hook.lock().unwrap() = Some(("pushed-checked", Box::new(move || std::fs::write(at, "moved\n").unwrap())));
    };
    let again = |id: &str| {
        let rev = push_of(&t, id).rev;
        t.gate_push_retry(id, CLIENT_DESKTOP).unwrap();
        wait_for("the gate read again", || push_of(&t, id).rev > rev);
        push_of(&t, id).blocked
    };
    let unchecked = Some(unchecked());

    // built, with the content moved meanwhile
    moves("d.txt");
    let r = begin(&t, &repo, vec![s]);
    let g = the_gate(&t, &r);
    assert_eq!(push_of(&t, &g.id).blocked, unchecked);
    assert_eq!(Some(t.gate_decide(&bound(&g), CLIENT_DESKTOP).unwrap_err().message), unchecked);
    // "Kiểm tra lại": stays while a check does not count, lifted once it passed for this content, with no other run of it
    assert_eq!(again(&g.id), unchecked);
    rerun();
    let before = rows().len();
    assert_eq!(again(&g.id), None);
    assert_eq!(rows().len(), before);
    moves("e.txt");
    assert_eq!(again(&g.id), unchecked, "the content moved while it was read again");
    rerun();
    assert_eq!(again(&g.id), None);

    // an edit measures nothing and lifts nothing; an approval that finds other content refreshes the gate, and runs nothing
    fs_write(p, "f.txt", "new\n");
    let shown = push_of(&t, &g.id);
    t.gate_push_edit(&GatePushEdit { id: g.id.clone(), title: "Other".into(), body: shown.body.clone(), branch: None }, CLIENT_DESKTOP).unwrap();
    assert_eq!((push_of(&t, &g.id).stamp, push_of(&t, &g.id).blocked), (shown.stamp, None));
    let before = rows().len();
    assert_eq!(Some(t.gate_decide(&bound(&gate(&t, &g.id)), CLIENT_DESKTOP).unwrap_err().message), unchecked);
    assert_eq!((gate(&t, &g.id).state, push_of(&t, &g.id).blocked, rows().len()), (GateState::Pending, unchecked.clone(), before));
    rerun();
    assert_eq!(again(&g.id), None);

    // what a check fixer changed is said on a push gate too
    t.store.conn_for_tests().execute_batch("UPDATE wf_run_stages SET checks = json_set(checks, '$.changed', 'files')").unwrap();
    assert_eq!(gate(&t, &g.id).check_fix.map(|f| f.deciding), Some(false));

    // a commit of the same content moves the push stamp alone: refused, and "Kiểm tra lại" lifts that with no check run again
    run(p, &["add", "-A"]);
    run(p, &["commit", "-q", "-m", "the same content"]);
    let before = rows().len();
    assert_eq!(Some(t.gate_decide(&bound(&gate(&t, &g.id)), CLIENT_DESKTOP).unwrap_err().message), unchecked);
    assert_eq!((again(&g.id), rows().len()), (None, before));

    // a push that finds other content opens the gate again, blocked
    let hook = repo.bare.join("hooks/pre-receive");
    std::fs::write(&hook, "#!/bin/sh\nexit 1\n").unwrap();
    std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    t.gate_decide(&bound(&gate(&t, &g.id)), CLIENT_DESKTOP).unwrap();
    pushed_or_failed(&t, &g.id);
    std::fs::remove_file(&hook).unwrap();
    fs_write(p, "h.txt", "after\n");
    run(p, &["add", "h.txt"]);
    run(p, &["commit", "-q", "-m", "after the approval"]);
    t.gate_push_retry(&g.id, CLIENT_DESKTOP).unwrap();
    wait_for("the gate open again", || gate(&t, &g.id).state == GateState::Pending);
    assert_eq!(push_of(&t, &g.id).blocked, unchecked);
    assert_eq!(repo.on_origin("fix/k"), None, "nothing left");
}

/// Gone on with, a stage with checks whose commit went out only finishes it: the same gate, no check run again and no fixer, whatever the
/// folder holds now or a check said since.
#[cfg(unix)]
#[test]
fn a_push_that_went_out_is_only_finished_when_the_run_goes_on() {
    use crate::host::command_run::{Check, Done as CheckDone, Ended, Output};
    const LINK: &str = "https://host/o/r/pull/7";
    for (name, pr_fails) in [("went-done", false), ("went-no-request", true)] {
        let repo = Repo::new(name);
        repo.stub_gh();
        let p = repo.path();
        run(p, &["checkout", "-q", "-b", "fix/w"]);
        fs_write(p, "c.txt", "new\n");
        let (t, folder, mut s) = checked_rig(&repo);
        t.role_save(&Role { id: "fixer".into(), name: "Fixer".into(), instruction: "You fix.".into(), ..Default::default() }).unwrap();
        s.fix_loop = Some(FixLoop { fixer: "fixer".into(), max: 1 });
        let r = begin(&t, &repo, vec![s]);
        let g = the_gate(&t, &r);
        if pr_fails {
            std::fs::write(repo.root.join("fail"), "").unwrap();
        }
        hold(&t, &r.id);
        t.gate_decide(&bound(&g), CLIENT_DESKTOP).unwrap();
        pushed_or_failed(&t, &g.id);
        assert_eq!(push_of(&t, &g.id).error.is_some(), pr_fails, "{name}");
        let asked = stage_answer(&t, &r.id);
        assert!(asked[0].0.is_some() && asked[0].1 == "passed", "{name}: {asked:?}");
        t.wfrun_cancel(&r.id).unwrap();
        // since the approval: the folder holds more, and the owner's own run of the check did not pass
        fs_write(p, "d.txt", "later\n");
        *t.check_work.runner.lock().unwrap() = Some(Arc::new(|_: &Check, _: &std::sync::atomic::AtomicBool| CheckDone { ended: Ended::Exited(Some(1)), fenced: false, no_network: false, output: Output::default(), left: None }));
        let rows = || t.store.check_runs_of(&folder).unwrap();
        let before = rows().len();
        t.check_run(&crate::host_proto::CheckRunArgs { folder: folder.clone(), ..Default::default() }, &super::super::items::test_desktop(&repo.data)).unwrap();
        wait_for("the owner's run to fail", || rows().len() > before && rows()[0].state == "failed");
        t.wfrun_resume(&r.id, CLIENT_DESKTOP).unwrap();
        assert_eq!(gate(&t, &g.id).state, GateState::Approved, "{name}: the gate stays");
        let_go(&t, &r.id);
        if pr_fails {
            // the stage waits for the pull request, which is all that is left
            assert_eq!(t.wfrun_get(&r.id).unwrap().state, WfState::Running);
            t.gate_push_retry(&g.id, CLIENT_DESKTOP).unwrap();
        }
        let got = ended(&t, &r.id);
        assert_eq!((got.state, got.stages[0].note.as_deref()), (WfState::Done, Some(LINK)), "{name}: {:?}", push_of(&t, &g.id));
        assert_eq!((gate(&t, &g.id).state, requests_made(&repo)), (GateState::Approved, if pr_fails { 2 } else { 1 }), "{name}");
        assert_eq!((got.stages[0].check_fixes.len(), stage_answer(&t, &r.id)), (0, asked), "{name}: nothing runs again");
    }
}

/// A push still going when the run is gone on with keeps its gate and the answer of the checks. Once it lands the stage ends on it; when it
/// fails, "Thử lại" pushes what was approved.
#[cfg(unix)]
#[test]
fn a_push_that_is_going_keeps_its_gate_when_the_run_goes_on() {
    const LINK: &str = "https://host/o/r/pull/7";
    for (name, fails) in [("going", false), ("going-fails", true)] {
        let repo = Repo::new(name);
        repo.stub_gh();
        let p = repo.path();
        run(p, &["checkout", "-q", "-b", "fix/g"]);
        fs_write(p, "c.txt", "new\n");
        let (t, _, s) = checked_rig(&repo);
        let r = begin(&t, &repo, vec![s]);
        let g = the_gate(&t, &r);
        let (held, release) = (repo.root.join("held"), repo.root.join("release"));
        a_hook_on_origin(&repo, &format!("touch '{}'\ni=0\nwhile [ ! -e '{}' ] && [ $i -lt 600 ]; do sleep 0.1; i=$((i+1)); done\nexit {}", held.display(), release.display(), u8::from(fails)));
        hold(&t, &r.id);
        t.gate_decide(&bound(&g), CLIENT_DESKTOP).unwrap();
        wait_for("the push to reach origin", || held.exists());
        let asked = stage_answer(&t, &r.id);
        assert!(asked[0].0.is_some() && asked[0].1 == "passed", "{name}: {asked:?}");
        t.wfrun_cancel(&r.id).unwrap();
        t.wfrun_resume(&r.id, CLIENT_DESKTOP).unwrap();
        if !fails {
            // changed while the push is in flight
            fs_write(p, "d.txt", "later\n");
        }
        let_go(&t, &r.id);
        assert_eq!((gate(&t, &g.id).state, push_of(&t, &g.id).pushing), (GateState::Approved, true), "{name}");
        assert_eq!(t.wfrun_get(&r.id).unwrap().state, WfState::Running, "{name}");
        std::fs::write(&release, "").unwrap();
        if fails {
            pushed_or_failed(&t, &g.id);
            assert!(push_of(&t, &g.id).error.is_some(), "{:?}", push_of(&t, &g.id));
            assert_eq!((gate(&t, &g.id).state, t.wfrun_get(&r.id).unwrap().state, requests_made(&repo)), (GateState::Approved, WfState::Running, 0));
            std::fs::remove_file(repo.bare.join("hooks/pre-receive")).unwrap();
            t.gate_push_retry(&g.id, CLIENT_DESKTOP).unwrap();
        }
        let got = ended(&t, &r.id);
        assert_eq!((got.state, got.stages[0].note.as_deref()), (WfState::Done, Some(LINK)), "{name}: {:?}", push_of(&t, &g.id));
        assert_eq!((requests_made(&repo), stage_answer(&t, &r.id)), (1, asked), "{name}: nothing runs again");
    }
}

/// A push that failed with nothing sent is asked again of a stage with checks; a stage without them keeps the approval.
#[cfg(unix)]
#[test]
fn an_approval_whose_push_sent_nothing_is_dropped_only_for_a_stage_with_checks() {
    for (name, checks) in [("sent-checked", true), ("sent-plain", false)] {
        let repo = Repo::new(name);
        repo.stub_gh();
        let p = repo.path();
        run(p, &["checkout", "-q", "-b", "fix/n"]);
        fs_write(p, "c.txt", "new\n");
        let (t, _, mut s) = checked_rig(&repo);
        if !checks {
            s.checks.clear();
        }
        let r = begin(&t, &repo, vec![s]);
        let g = the_gate(&t, &r);
        a_hook_on_origin(&repo, "exit 1");
        hold(&t, &r.id);
        t.gate_decide(&bound(&g), CLIENT_DESKTOP).unwrap();
        pushed_or_failed(&t, &g.id);
        t.wfrun_cancel(&r.id).unwrap();
        t.wfrun_resume(&r.id, CLIENT_DESKTOP).unwrap();
        let now = t.store.gate_stage_get(&r.id, "s1").unwrap().map(|x| (x.id, x.state));
        assert_eq!(now, (!checks).then(|| (g.id.clone(), GateState::Approved)), "{name}");
        super::engine::PAUSED_RUNS.lock().unwrap().retain(|x| x != &r.id);
        t.wfrun_cancel(&r.id).unwrap();
    }
}

/// A run ended while its push gate is read and measured gets no gate.
#[cfg(unix)]
#[test]
fn a_run_ended_while_its_push_gate_is_built_gets_no_gate() {
    let repo = Repo::new("ended-in-build");
    repo.stub_gh();
    let p = repo.path();
    run(p, &["checkout", "-q", "-b", "fix/e"]);
    fs_write(p, "c.txt", "new\n");
    let (t, _, mut s) = checked_rig(&repo);
    s.checks.clear();
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    let (done_tx, done_rx) = std::sync::mpsc::channel::<bool>();
    let me = t.clone();
    *t.check_work.hook.lock().unwrap() = Some((
        "built",
        Box::new(move || {
            let run = rx.recv().unwrap();
            // a stage the run does not have is no stage without checks
            let unknown = me.push_checks(&run, "nope").is_err();
            me.wfrun_cancel(&run).unwrap();
            done_tx.send(unknown).unwrap();
        }),
    ));
    let r = begin(&t, &repo, vec![s]);
    tx.send(r.id.clone()).unwrap();
    let unknown = done_rx.recv_timeout(Duration::from_secs(20)).unwrap();
    wait_for("the build to end", || t.push.building.lock().unwrap().is_empty());
    assert!(t.store.gate_stage_get(&r.id, "s1").unwrap().is_none());
    assert!(unknown);
}

/// A value no real service made, put together at run time.
fn made_up() -> String {
    ["zq", "made", "up", "value", "71c4e9"].join("-")
}

/// A run with no ticket, so that its title holds the words of `task`, of one push stage with a step for each of `summaries`.
fn begin_saying(t: &Tasks, repo: &Repo, task: &str, summaries: &[&str]) -> WorkflowRun {
    let mut s = stage("s1", "", true);
    s.steps = summaries.iter().enumerate().map(|(i, x)| WorkflowStep { retry: None, id: format!("a{i}"), role: "dev".into(), task: said(x) }).collect();
    t.workflow_save(&Workflow { id: "wf-push".into(), name: "Ship".into(), description: String::new(), stages: vec![s], builtin: None }).unwrap();
    let a = WfRunStart { workflow: "wf-push".into(), task: task.into(), cwd: repo.work.clone(), runtime: Some("fake".into()), ..Default::default() };
    t.wfrun_start(&a, CLIENT_DESKTOP).unwrap()
}

/// The push part of a gate, as the store holds it.
fn stored(t: &Tasks, id: &str) -> String {
    t.store.conn_for_tests().query_row("SELECT push FROM gates WHERE id = ?1", [id], |r| r.get(0)).unwrap()
}

/// The switch for keeping the records of runs says nothing about what filters the words of a gate.
#[cfg(unix)]
#[test]
fn a_gate_keeps_its_filtered_words_with_the_records_of_runs_off() {
    let value = made_up();
    let made = [true, false].map(|keep| {
        let repo = Repo::new(if keep { "gate-kept" } else { "gate-not-kept" });
        repo.stub_gh();
        let (t, _log) = rig_knowing(&repo, Some(&[&value]));
        t.transcript_keep(&crate::host_proto::TranscriptKeep { keep: Some(keep.into()) }, &ItemDecider::from_proven_key("a-desktop-key")).unwrap();
        fs_write(repo.path(), "c.txt", "new\n");
        let r = begin_saying(&t, &repo, &format!("Ship with {value}"), &[&format!("did it with {value}")]);
        let p = the_gate(&t, &r).push.unwrap();
        t.cancel_all_runs();
        (p.title, p.body)
    });
    assert!(made[0].0.contains("***") && made[0].1 == "did it with ***");
    assert_eq!(made[1], made[0]);
}

#[cfg(unix)]
#[test]
fn a_value_the_filter_knows_is_in_no_part_of_a_push_gate_or_of_what_is_made_from_it() {
    let (repo, value) = (Repo::new("gate-text"), made_up());
    repo.stub_gh();
    let (t, _log) = rig_knowing(&repo, Some(&[&value]));
    fs_write(repo.path(), "c.txt", "new\n");
    let r = begin_saying(&t, &repo, &format!("Ship with {value}"), &[&format!("did it with {value}")]);
    let g = the_gate(&t, &r);
    let p = g.push.clone().unwrap();
    assert!(p.title.contains("***") && p.body == "did it with ***", "title and body of the gate as made");
    assert!(!stored(&t, &g.id).contains(&value), "gates.push");
    // what a phone is answered with for a gate that waits
    let answered = serde_json::to_string(&t.gate_list(&GateList { task: None, state: Some(GateState::Pending), limit: Some(20) }).unwrap()).unwrap();
    assert!(answered.contains(&g.id) && !answered.contains(&value), "the gates of the page answer");
    t.gate_decide(&bound(&g), CLIENT_DESKTOP).unwrap();
    ended(&t, &r.id);
    let asked = [repo.gh_calls(), std::fs::read_to_string(repo.root.join("body")).unwrap(), out(&repo.bare, &["log", "--all", "--format=%B%d"])].join("\n");
    assert!(asked.contains("pr create") && !asked.contains(&value), "the pull request asked for, or a commit");
}

#[test]
fn a_value_that_lies_across_a_cut_leaves_no_part_of_itself_in_a_push_gate() {
    let (repo, value) = (Repo::new("gate-cut"), made_up());
    let (t, _log) = rig_knowing(&repo, Some(&[&value]));
    fs_write(repo.path(), "c.txt", "new\n");
    // the body is cut at 16 KiB and the title at 200 bytes: the value lies across each
    let (a, c) = ("a".repeat(7800), format!("{}{value}", "c".repeat(760)));
    let task = format!("{}{value}", "t".repeat(175));
    let r = begin_saying(&t, &repo, &task, &[&a, &a, &c]);
    let g = the_gate(&t, &r);
    let held = stored(&t, &g.id);
    assert!(!held.contains("zq-made"), "gates.push");
    let p = g.push.unwrap();
    assert!(p.body.len() <= 16 * 1024 && p.title.len() <= 200, "{} {}", p.body.len(), p.title.len());
}

#[test]
fn with_no_filter_a_push_gate_holds_a_fixed_title_and_no_body() {
    let repo = Repo::new("gate-unfiltered");
    let (t, _log) = rig_knowing(&repo, None);
    fs_write(repo.path(), "c.txt", "new\n");
    let r = begin_saying(&t, &repo, "Ship it", &["did it"]);
    let p = the_gate(&t, &r).push.unwrap();
    assert!(["Thay đổi từ một lần chạy ikeTerm", "Changes from an ikeTerm run"].contains(&p.title.as_str()), "{}", p.title);
    assert_eq!((p.body.as_str(), p.text_hash == crate::git::review::text_hash(&p.title, "", &p.branch)), ("", true));
}

#[test]
fn a_push_gate_left_from_before_gives_up_its_text_when_the_host_starts() {
    let (repo, value) = (Repo::new("gate-old"), made_up());
    let (t, _log) = rig(&repo);
    fs_write(repo.path(), "c.txt", "new\n");
    let r = begin_saying(&t, &repo, "Ship it", &["did it"]);
    let g = the_gate(&t, &r);
    // as an older host left it: approved, its push failed, its words as they were said
    let mut old = g.push.clone().unwrap();
    (old.title, old.body, old.branch) = (format!("Ship: {value}"), value.clone(), format!("ship-{value}"));
    old.error = Some("the network is away".into());
    assert!(t.store.gate_push_set(&g.id, &old).unwrap());
    t.store.conn_for_tests().execute("UPDATE gates SET state = 'approved' WHERE id = ?1", [&g.id]).unwrap();
    t.reconcile();
    let p = push_of(&t, &g.id);
    assert!(!stored(&t, &g.id).contains(&value), "gates.push");
    assert!(p.body.is_empty() && p.error.as_deref() == Some("the network is away") && p.rev == old.rev + 1, "what else the gate holds stays");
    assert_eq!(p.text_hash, crate::git::review::text_hash(&p.title, &p.body, &p.branch));
    // a rejected one too
    assert!(t.store.gate_push_set(&g.id, &old).unwrap());
    t.store.conn_for_tests().execute("UPDATE gates SET state = 'rejected' WHERE id = ?1", [&g.id]).unwrap();
    t.reconcile();
    assert!(!stored(&t, &g.id).contains(&value), "gates.push of a rejected gate");
    // one whose push is done keeps what was sent, also when no address of it could be kept
    t.store.conn_for_tests().execute("UPDATE gates SET state = 'approved' WHERE id = ?1", [&g.id]).unwrap();
    let mut done = old.clone();
    (done.error, done.pushed, done.url) = (None, Some("0".repeat(40)), None);
    assert!(t.store.gate_push_set(&g.id, &done).unwrap());
    t.reconcile();
    assert!(push_of(&t, &g.id).body == value, "a gate that is done was changed");
}

#[cfg(unix)]
#[test]
fn a_commit_an_older_host_made_and_did_not_push_is_shown_again_before_it_goes() {
    use std::os::unix::fs::PermissionsExt;
    let repo = Repo::new("gate-old-commit");
    repo.stub_gh();
    let (t, _log) = rig(&repo);
    let hook = repo.bare.join("hooks/pre-receive");
    fs_write(&repo.bare.join("hooks"), "pre-receive", "#!/bin/sh\nexit 1\n");
    std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    fs_write(repo.path(), "c.txt", "new\n");
    let r = begin_saying(&t, &repo, "Ship it", &["did it"]);
    let g = the_gate(&t, &r);
    t.gate_decide(&bound(&g), CLIENT_DESKTOP).unwrap();
    wait_for("the push to fail", || push_of(&t, &g.id).error.is_some());
    let mut old = push_of(&t, &g.id);
    assert!(old.committed.is_some() && old.pushed.is_none(), "committed, and not pushed");
    // as an older host held it
    (old.title, old.text_hash) = ("Ship: Ship it".into(), "older".into());
    assert!(t.store.gate_push_set(&g.id, &old).unwrap());
    t.store.gates_push_interrupted().unwrap();
    assert_eq!(push_of(&t, &g.id).committed, None);
    std::fs::remove_file(&hook).unwrap();
    t.gate_push_retry(&g.id, CLIENT_DESKTOP).unwrap();
    wait_for("the gate to open again", || t.store.gate_get(&g.id).unwrap().unwrap().state == GateState::Pending);
    let p = push_of(&t, &g.id);
    assert!(p.commits.iter().any(|c| c.subject == "Ship: Ship it"), "{:?}", p.commits);
    assert!(repo.on_origin(&old.branch).is_none() && repo.on_origin(&p.branch).is_none(), "nothing went");
}
