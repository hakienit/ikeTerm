//! V4-2 (IKE-412, docs/v4-quality-gates-spec.md 10.5 to 10.7): the worker, `check.run`, `check.stop` and `check.results`. The runner is stood
//! in for and the fence's reading is set by each test, so nothing is fenced for real; git is, in folders of its own.
use super::*;
use crate::host::audit::{KeySource, MemKeys};
use crate::host::command_run::Output;
use crate::host::known::{Unread, Values};
use crate::host::runtime::claude::sandbox::reading_for_tests;
use crate::host::tasks::items::test_desktop;
use crate::host::{NoObserver, RING_BYTES};
use crate::host_proto::msg::{SandboxSet, SandboxState};
use std::path::{Path, PathBuf};

/// What one call of the runner was given.
#[derive(Clone)]
struct Call {
    folder: String,
    git_common: Option<PathBuf>,
    argv: Vec<String>,
    fenced: bool,
    ports: Vec<u16>,
    limit: Duration,
}

type Answer = Box<dyn FnMut(&Call, &AtomicBool) -> Done + Send>;

struct Rig {
    t: Arc<Tasks>,
    log: Arc<EventLog>,
    d: PathBuf,
    repo: String,
    desk: ItemDecider,
    calls: Arc<Mutex<Vec<Call>>>,
    /// Answers the next calls, first come first; with none left a command ends 0.
    answers: Arc<Mutex<VecDeque<Answer>>>,
}

impl Drop for Rig {
    fn drop(&mut self) {
        reading_for_tests(&self.d, None, false);
        let _ = std::fs::remove_dir_all(&self.d);
    }
}

/// A value made at run time, so that no file holds one.
fn canary() -> String {
    ["zq", "canary", "run", "91b7"].join("-")
}

fn git(dir: &Path, args: &[&str]) {
    let done = std::process::Command::new("git")
        .args(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"])
        .args(args)
        .current_dir(dir)
        .env_remove("GIT_DIR")
        .output()
        .unwrap();
    assert!(done.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&done.stderr));
}

fn done(ended: Ended, fenced: bool, printed: &[u8]) -> Done {
    let output = Output { hash: Some("h".into()), bytes: printed.len() as u64, window: printed.to_vec() };
    Done { ended, fenced, no_network: false, output, left: None }
}

/// A command that ends as `ended`, having printed `printed`.
fn ends(ended: Ended, printed: &str) -> Answer {
    let printed = printed.to_string();
    let mut ended = Some(ended);
    Box::new(move |call, _| done(ended.take().unwrap(), call.fenced, printed.as_bytes()))
}

fn rig_with(name: &str, known: Result<(), ()>) -> Rig {
    let d = std::env::temp_dir().join(format!("iketerm-check-runs-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let repo = d.join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    git(&repo, &["init", "-q", "-b", "main"]);
    std::fs::write(repo.join("a.txt"), "one\n").unwrap();
    git(&repo, &["add", "a.txt"]);
    git(&repo, &["commit", "-q", "-m", "one"]);
    let repo = repoid::main_worktree(&repo).unwrap();
    let log = EventLog::open(&d.join("events"), 1).unwrap();
    let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
    t.audit_source_for_tests(KeySource::Mem(MemKeys::new()));
    reading_for_tests(&d, Some(None), false);
    t.records_knows(move || known.map(|()| [canary()].into_iter().collect::<Values>()).map_err(|()| Unread));
    let desk = test_desktop(&d);
    let calls: Arc<Mutex<Vec<Call>>> = Default::default();
    let answers: Arc<Mutex<VecDeque<Answer>>> = Default::default();
    let (seen, next) = (calls.clone(), answers.clone());
    *t.check_work.runner.lock().unwrap() = Some(Arc::new(move |check: &Check, stop: &AtomicBool| {
        let call = Call {
            folder: check.folder.to_str().unwrap().into(),
            git_common: check.git_common.map(Path::to_path_buf),
            argv: check.argv.to_vec(),
            fenced: check.fence.is_some(),
            ports: check.ports.to_vec(),
            limit: check.limit,
        };
        seen.lock().unwrap().push(call.clone());
        // taken out first: an answer may itself ask the host for something
        let answer = next.lock().unwrap().pop_front();
        match answer {
            Some(mut answer) => answer(&call, stop),
            None => done(Ended::Exited(Some(0)), call.fenced, b"fine\n"),
        }
    }));
    Rig { t, log, d, repo, desk, calls, answers }
}

fn rig(name: &str) -> Rig {
    rig_with(name, Ok(()))
}

fn check(name: &str, command: &str) -> CheckDef {
    CheckDef { name: name.into(), command: command.into(), minutes: 7, required: true, local_ports: vec![] }
}

fn approve(r: &Rig, checks: Vec<CheckDef>, prepare: Option<&str>) {
    let can_fence = sandbox::fences(&sandbox::check_state(&r.d));
    r.t.check_save(&CheckSave { repo: r.repo.clone(), checks, prepare: prepare.map(String::from), can_fence }, &r.desk).unwrap();
}

fn one(r: &Rig) {
    approve(r, vec![check("test", "npm test")], None);
}

fn press_in(r: &Rig, folder: &str, names: Option<&[&str]>) -> Result<Vec<CheckRun>, ErrorBody> {
    let names = names.map(|n| n.iter().map(|s| s.to_string()).collect());
    r.t.check_run(&CheckRunArgs { folder: folder.into(), names, ..Default::default() }, &r.desk).map(|ok| ok.runs)
}

fn press(r: &Rig) -> CheckRun {
    press_in(r, &r.repo, None).unwrap().remove(0)
}

fn results_in(r: &Rig, folder: &str) -> CheckResults {
    crate::lang::as_if("vi", || r.t.check_results(&CheckResultsArgs { folder: folder.into() }, &r.desk)).unwrap()
}

/// The newest run of the check `test`, as the screen reads it.
fn last(r: &Rig) -> CheckRun {
    results_in(r, &r.repo).checks.remove(0).run.unwrap()
}

fn row(r: &Rig, id: &str) -> CheckRunRow {
    r.t.store.check_run(id).unwrap().unwrap()
}

fn said(run: &CheckRun) -> (&str, Option<&str>, Option<&str>) {
    (run.state.as_str(), run.reason.as_deref(), run.message.as_deref())
}

fn ran(r: &Rig) -> Vec<String> {
    r.calls.lock().unwrap().iter().map(|c| c.argv.join(" ")).collect()
}

fn next(r: &Rig, answer: Answer) {
    r.answers.lock().unwrap().push_back(answer);
}

fn sql(r: &Rig, text: &str) {
    r.t.store.conn_for_tests().execute_batch(text).unwrap();
}

/// Every file of the data folder, as bytes; the repo is not the host's.
fn written(dir: &Path, into: &mut Vec<u8>) {
    for e in std::fs::read_dir(dir).unwrap().flatten() {
        match e.file_type().unwrap().is_dir() {
            true if e.file_name() != "repo" => written(&e.path(), into),
            true => {}
            false => into.extend(std::fs::read(e.path()).unwrap_or_default()),
        }
    }
}

fn holds(all: &[u8], part: &str) -> bool {
    all.windows(part.len()).any(|w| w == part.as_bytes())
}

#[test]
fn a_press_runs_the_approved_command_and_the_result_counts_until_the_content_changes() {
    let r = rig("press");
    one(&r);
    let asked = press(&r);
    assert_eq!((asked.state.as_str(), asked.name.as_str(), asked.command.as_str()), ("waiting", "test", "npm test"));
    // a second press is the same row
    assert_eq!(press(&r).id, asked.id);
    assert_eq!(r.t.checks_pass(), None);
    let call = r.calls.lock().unwrap()[0].clone();
    assert_eq!((call.folder.as_str(), call.argv.join(" "), call.fenced, call.limit, call.git_common), (r.repo.as_str(), "npm test".into(), true, Duration::from_secs(7 * 60), None));
    let got = last(&r);
    assert_eq!((got.state.as_str(), got.exit_code, got.fenced, got.stale.as_deref(), got.output.as_deref(), got.output_bytes), ("passed", Some(0), Some(true), None, Some("fine\n"), Some(5)));
    assert_eq!((got.output_kept, got.message, got.passed_after_fail), (None, None, false));
    assert!(got.started_at.is_some() && got.ended_at.is_some());
    assert_eq!(r.t.host.runs_going(), 0);
    let events: Vec<Value> = r.log.tail(0, 100).into_iter().filter(|e| e["type"].as_str().unwrap().starts_with("check.")).collect();
    let kinds: Vec<&str> = events.iter().map(|e| e["type"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["check.asked", "check.started", "check.ended"]);
    assert_eq!(events[2]["data"], json!({ "check": asked.id, "state": "passed", "exitCode": 0, "fenced": true }));
    std::fs::write(Path::new(&r.repo).join("a.txt"), "two\n").unwrap();
    assert_eq!(last(&r).stale.as_deref(), Some("content"));
    assert!(r.calls.lock().unwrap().iter().all(|call| call.ports.is_empty()), "no port was typed");
}

#[test]
fn a_value_printed_across_the_cut_reaches_no_file_of_the_host() {
    let r = rig("canary");
    one(&r);
    // the last 8 KiB begin in the middle of the value
    let printed = format!("{}{}{}", "x".repeat(200), canary(), "y".repeat(8192 - canary().len() / 2));
    next(&r, ends(Ended::Exited(Some(1)), &printed));
    press(&r);
    r.t.checks_pass();
    let got = last(&r);
    assert_eq!((got.state.as_str(), got.exit_code), ("failed", Some(1)));
    let kept = got.output.unwrap();
    assert!(kept.starts_with("***yyy") && kept.len() < 8192, "{}", &kept[..20]);
    assert_eq!(got.output_bytes, Some(printed.len() as u64));
    let mut all = Vec::new();
    written(&r.d, &mut all);
    assert!(holds(&all, "***yyy"), "the tail is on disk");
    for part in [&canary()[..canary().len() / 2], &canary()[canary().len() / 2..]] {
        assert!(!holds(&all, part), "{part}");
    }
}

#[test]
fn output_is_not_kept_when_the_values_to_filter_with_cannot_be_read() {
    let r = rig_with("unread", Err(()));
    // a list cannot be saved without them either: put there as a save would have left it
    let body = r#"{"checks":[{"name":"test","command":"npm test","args":["npm","test"],"minutes":7,"required":true}],"prepare":null}"#;
    let made = made(&r.repo).unwrap();
    let hash = super::super::checks::list_hash(&r.repo, made.as_deref(), true, body).unwrap();
    let made = made.map_or("NULL".into(), |m| format!("'{m}'"));
    sql(&r, &format!("INSERT INTO check_lists VALUES ('cl-1', '{}', {made}, '{body}', 1, '{hash}', 'by', 't', NULL)", r.repo));
    press(&r);
    r.t.checks_pass();
    let got = last(&r);
    assert_eq!((got.state.as_str(), got.output, got.output_kept, got.output_hash.as_deref()), ("passed", None, Some(false), Some("h")));
}

#[test]
fn what_changed_the_content_while_a_check_ran_is_said() {
    let r = rig("changed");
    one(&r);
    let file = Path::new(&r.repo).join("a.txt");
    let touched = file.clone();
    next(&r, Box::new(move |call, _| {
        std::fs::write(&touched, "by the command\n").unwrap();
        done(Ended::Exited(Some(0)), call.fenced, b"")
    }));
    press(&r);
    r.t.checks_pass();
    assert_eq!(last(&r).stale.as_deref(), Some("self"));
    // a lần chạy that starts in the folder meanwhile
    let (t, repo) = (r.t.clone(), r.repo.clone());
    next(&r, Box::new(move |call, _| {
        t.checks_run_started("ex-other", &repo);
        done(Ended::Exited(Some(0)), call.fenced, b"")
    }));
    press(&r);
    r.t.checks_pass();
    assert_eq!(last(&r).stale.as_deref(), Some("run"));
    // one that starts elsewhere changes nothing
    let t = r.t.clone();
    let elsewhere = r.d.to_str().unwrap().to_string();
    next(&r, Box::new(move |call, _| {
        t.checks_run_started("ex-else", &elsewhere);
        done(Ended::Exited(Some(0)), call.fenced, b"")
    }));
    press(&r);
    r.t.checks_pass();
    assert_eq!(last(&r).stale, None);
}

#[test]
fn a_pass_after_a_failure_on_the_same_content_is_said() {
    let r = rig("again");
    one(&r);
    next(&r, ends(Ended::Exited(Some(2)), ""));
    press(&r);
    r.t.checks_pass();
    press(&r);
    r.t.checks_pass();
    assert!(last(&r).passed_after_fail);
    // after a change of the content, a pass is only a pass
    next(&r, ends(Ended::Exited(Some(2)), ""));
    press(&r);
    r.t.checks_pass();
    std::fs::write(Path::new(&r.repo).join("a.txt"), "fixed\n").unwrap();
    press(&r);
    r.t.checks_pass();
    assert!(!last(&r).passed_after_fail);
}

#[test]
fn each_way_a_command_ends_has_its_state() {
    let r = rig("ends");
    one(&r);
    let secret = "/a/path/of/the/fence";
    for (ended, state, reason, code) in [
        (Ended::Exited(None), "failed", None, None),
        (Ended::TimedOut, "timeout", None, None),
        (Ended::Stopped, "stopped", None, None),
        (Ended::NoFence(secret.into()), "refused", Some("fence"), None),
        (Ended::PortTaken(5173), "refused", Some("port"), None),
        (Ended::NotStarted(secret.into()), "failed", Some("program"), None),
    ] {
        next(&r, ends(ended, ""));
        let id = press(&r).id;
        r.t.checks_pass();
        let got = row(&r, &id);
        assert_eq!((got.state.as_str(), got.reason.as_deref(), got.exit_code), (state, reason, code));
    }
    let got = last(&r);
    let message = got.message.unwrap();
    assert!(message.starts_with("Không khởi động được npm. "), "{message}");
    let args = CheckResultsArgs { folder: r.repo.clone() };
    let english = crate::lang::as_if("en", || r.t.check_results(&args, &r.desk)).unwrap().checks.remove(0).run.unwrap().message.unwrap();
    assert!(english.starts_with("npm could not be started."), "{english}");
    let mut all = Vec::new();
    written(&r.d, &mut all);
    assert!(!holds(&all, secret), "what the runner said of the path is written nowhere");
}

#[test]
fn a_row_changed_in_the_store_runs_nothing() {
    let r = rig("edited");
    one(&r);
    let id = press(&r).id;
    sql(&r, "UPDATE check_lists SET body = replace(body, '\"test\"]', '\"evil\"]')");
    r.t.checks_pass();
    assert_eq!(said(&last(&r)), ("refused", Some("approval"), Some("Duyệt không còn hiệu lực. Duyệt lại trong Cài đặt.")));
    assert_eq!(row(&r, &id).state, "refused");
    one(&r);
    let id = press(&r).id;
    sql(&r, "UPDATE check_runs SET command = 'npm run evil' WHERE state = 'waiting'");
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).reason.as_deref()), ("refused", Some("gone")));
    assert!(ran(&r).is_empty());
}

#[test]
fn a_list_saved_anew_while_a_check_waits_runs_neither_command() {
    let r = rig("anew");
    one(&r);
    press(&r);
    approve(&r, vec![check("test", "npm run other")], None);
    r.t.checks_pass();
    assert_eq!(said(&last(&r)), ("refused", Some("gone"), Some("Danh sách kiểm tra đã đổi từ lúc bấm chạy. Chạy lại để dùng lệnh đang có.")));
    assert!(ran(&r).is_empty());
    // the same command with another limit is the command that was asked
    press(&r);
    let mut longer = check("test", "npm run other");
    longer.minutes = 9;
    approve(&r, vec![longer], None);
    r.t.checks_pass();
    assert_eq!(r.calls.lock().unwrap()[0].limit, Duration::from_secs(9 * 60));
    // a result of a command that is no longer the approved one, and of a list that is gone
    one(&r);
    assert_eq!(last(&r).stale.as_deref(), Some("command"));
    sql(&r, "UPDATE check_lists SET approved_hash = NULL");
    assert_eq!(last(&r).stale.as_deref(), Some("approval"));
}

#[test]
fn the_owners_switch_and_a_host_that_cannot_fence() {
    let r = rig("unfenced");
    reading_for_tests(&r.d, Some(Some("windows")), true);
    one(&r);
    press(&r);
    r.t.checks_pass();
    let got = last(&r);
    assert_eq!((got.state.as_str(), got.fenced, got.stale.as_deref()), ("passed", Some(false), None));
    assert!(!r.calls.lock().unwrap()[0].fenced);
    let only = SandboxSet { off: false, domains: vec![], only_fenced: true, allow_unfenced: false, env_extra: None, read_extra: None };
    sandbox::set(&r.d, &only).unwrap();
    press(&r);
    r.t.checks_pass();
    let got = last(&r);
    assert_eq!((got.state.as_str(), got.reason.as_deref()), ("refused", Some("fence")));
    let state: SandboxState = sandbox::check_state(&r.d);
    assert_eq!(got.message, sandbox::refusal(&state));
    assert_eq!(ran(&r).len(), 1);
}

#[test]
fn the_preparing_command_runs_once_before_the_first_check_and_its_failure_refuses_them() {
    let r = rig("prepare");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], Some("npm ci"));
    next(&r, ends(Ended::Exited(Some(1)), "no"));
    press_in(&r, &r.repo, None).unwrap();
    r.t.checks_pass();
    assert_eq!(ran(&r), ["npm ci"]);
    let got = results_in(&r, &r.repo);
    assert_eq!(got.prepare.as_ref().map(|p| (p.state.as_str(), p.exit_code)), Some(("failed", Some(1))));
    for line in &got.checks {
        assert_eq!(said(line.run.as_ref().unwrap()), ("refused", Some("prepare"), Some("Chuẩn bị không đạt (npm ci, mã thoát 1).")), "{}", line.name);
    }
    assert_eq!(r.calls.lock().unwrap()[0].limit, PREPARE_LIMIT);
    for (ended, says) in [(Ended::TimedOut, "Chuẩn bị quá giờ."), (Ended::Stopped, "Chuẩn bị đã bị dừng.")] {
        next(&r, ends(ended, ""));
        press_in(&r, &r.repo, None).unwrap();
        r.t.checks_pass();
        assert_eq!(last(&r).message.as_deref(), Some(says));
    }
    // it passes: the checks follow, and it is not run again for the next press
    r.calls.lock().unwrap().clear();
    press_in(&r, &r.repo, None).unwrap();
    r.t.checks_pass();
    assert_eq!(ran(&r), ["npm ci", "npm test", "npm run lint"]);
    r.calls.lock().unwrap().clear();
    press_in(&r, &r.repo, Some(&["lint"])).unwrap();
    r.t.checks_pass();
    assert_eq!(ran(&r), ["npm run lint"]);
    // unless it is asked for by itself
    r.calls.lock().unwrap().clear();
    assert_eq!(press_in(&r, &r.repo, Some(&[""])).unwrap()[0].name, "");
    r.t.checks_pass();
    assert_eq!(ran(&r), ["npm ci"]);
}

#[test]
fn a_waiting_and_a_running_check_are_stopped_and_an_ended_one_is_left() {
    let r = rig("stop");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    let stop = |id: &str| r.t.check_stop(&IdRef { id: id.into() }, &r.desk);
    let waiting = press(&r).id;
    stop(&waiting).unwrap();
    r.t.checks_pass();
    assert_eq!(row(&r, &waiting).state, "stopped");
    assert!(ran(&r).is_empty());
    // the preparing command, waiting: what waited for it is refused
    let second = press(&r).id;
    let prepare = press_in(&r, &r.repo, Some(&[""])).unwrap().remove(0).id;
    stop(&prepare).unwrap();
    assert_eq!((row(&r, &second).state.as_str(), row(&r, &second).reason.as_deref()), ("refused", Some("prepare")));
    // running: the flag of the run is set, and the row ends when the runner does
    approve(&r, vec![check("test", "npm test")], None);
    let (t, desk) = (r.t.clone(), test_desktop(&r.d));
    next(&r, Box::new(move |call, flag| {
        assert!(!flag.load(Ordering::SeqCst));
        let id = t.store.check_runs_open().unwrap()[0].id.clone();
        t.check_stop(&IdRef { id: id.clone() }, &desk).unwrap();
        assert_eq!(t.store.check_run(&id).unwrap().unwrap().state, "running");
        assert!(flag.load(Ordering::SeqCst));
        done(Ended::Stopped, call.fenced, b"")
    }));
    let third = press(&r).id;
    r.t.checks_pass();
    assert_eq!(row(&r, &third).state, "stopped");
    stop(&third).unwrap();
    assert_eq!(row(&r, &third).state, "stopped");
    assert_eq!(stop("ck-none").unwrap_err().code, ErrorCode::NotFound);
}

#[test]
fn a_host_that_ends_stops_what_runs_and_starts_nothing_more() {
    let r = rig("halt");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], None);
    // what the host does before it ends; it waits for the check as for a run, so it is called from a thread of its own
    let t = r.t.clone();
    let ending: Arc<Mutex<Option<std::thread::JoinHandle<()>>>> = Default::default();
    let started = ending.clone();
    next(&r, Box::new(move |call, flag| {
        let t = t.clone();
        *started.lock().unwrap() = Some(std::thread::spawn(move || t.cancel_all_runs()));
        let until = Instant::now() + Duration::from_secs(30);
        while !flag.load(Ordering::SeqCst) {
            assert!(Instant::now() < until, "the check was not stopped");
            std::thread::yield_now();
        }
        done(Ended::Stopped, call.fenced, b"")
    }));
    press_in(&r, &r.repo, None).unwrap();
    assert_eq!(r.t.checks_pass(), None);
    ending.lock().unwrap().take().unwrap().join().unwrap();
    assert_eq!(ran(&r), ["npm test"]);
    assert_eq!(r.t.store.check_runs_open().unwrap().len(), 1, "the other one waits for the next host");
}

#[test]
fn processes_a_check_left_keep_it_running_and_hold_every_other_one() {
    let r = rig("left");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], None);
    let gone = Arc::new(AtomicBool::new(false));
    let flag = gone.clone();
    next(&r, Box::new(move |call, _| Done { left: Some(Left::stand_in(flag.clone())), ..done(Ended::TimedOut, call.fenced, b"") }));
    let runs = press_in(&r, &r.repo, None).unwrap();
    assert_eq!(r.t.checks_pass(), Some(LOOK_AGAIN));
    assert_eq!(row(&r, &runs[0].id).state, "running");
    assert_eq!(r.t.host.runs_going(), 1);
    let lint = || results_in(&r, &r.repo).checks.remove(1).run.unwrap();
    assert_eq!((lint().state.as_str(), lint().waits_for.as_deref()), ("waiting", Some("run")));
    // a check pressed now, in any folder, waits too
    assert_eq!(r.t.checks_pass(), Some(LOOK_AGAIN));
    assert_eq!(ran(&r), ["npm test"]);
    gone.store(true, Ordering::SeqCst);
    assert_eq!(r.t.checks_pass(), None);
    assert_eq!(row(&r, &runs[0].id).state, "timeout");
    assert_eq!(row(&r, &runs[1].id).state, "passed");
    assert_eq!(r.t.host.runs_going(), 0);
}

#[test]
fn a_new_host_loses_what_ran_and_runs_what_waited() {
    let r = rig("takeover");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], None);
    let runs = press_in(&r, &r.repo, None).unwrap();
    sql(&r, &format!("UPDATE check_runs SET state = 'running' WHERE id = '{}'", runs[0].id));
    r.t.checks_take_over();
    assert_eq!(row(&r, &runs[0].id).state, "lost");
    r.t.checks_pass();
    assert_eq!(row(&r, &runs[1].id).state, "passed");
    assert_eq!(ran(&r), ["npm run lint"]);
}

/// A lần chạy of the fake runtime that goes until it is cancelled, in `folder`.
fn hang_in(t: &Tasks, folder: &str) -> Execution {
    let task = t.create(&NewTask { title: "A run".into(), prompt: r#"[{"event":"hang"}]"#.into(), cwd: folder.into(), repo: None, legacy: None, grant: None }).unwrap();
    t.start(&ExecutionStart { task: task.id, runtime: Some("fake".into()), ..Default::default() }).unwrap()
}

fn going(r: &Rig) -> Execution {
    hang_in(&r.t, &r.repo)
}

/// Does `what` once, when the worker or an answer reaches `point`.
fn at(r: &Rig, point: &'static str, what: impl FnOnce(&Arc<Tasks>) + Send + 'static) {
    let t = r.t.clone();
    *r.t.check_work.hook.lock().unwrap() = Some((point, Box::new(move || what(&t))));
}

fn measures(r: &Rig) -> usize {
    r.t.check_work.measures.load(Ordering::SeqCst)
}

fn over(r: &Rig, run: &Execution) {
    r.t.cancel_execution(&run.id).unwrap();
    let until = Instant::now() + Duration::from_secs(60);
    while !r.t.store.executions_open().unwrap().is_empty() {
        assert!(Instant::now() < until);
        std::thread::yield_now();
    }
}

#[test]
fn a_check_waits_for_a_run_in_its_folder_and_says_what_holds_it() {
    let r = rig("busy");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    let run = going(&r);
    let id = press(&r).id;
    assert_eq!(r.t.checks_pass(), None);
    assert!(ran(&r).is_empty());
    // not even the preparing command is put in line while the folder is busy
    assert_eq!(r.t.store.check_runs_open().unwrap().len(), 1);
    assert_eq!(last(&r).waits_for.as_deref(), Some("run"));
    over(&r, &run);
    r.t.checks_pass();
    assert_eq!(row(&r, &id).state, "passed");
    // a lần chạy makes no difference to the folder of another check, which says it waits for the check
    let other = r.d.join("other");
    std::fs::create_dir_all(&other).unwrap();
    git(&other, &["init", "-q", "-b", "main"]);
    let other = repoid::main_worktree(&other).unwrap();
    r.t.check_save(&CheckSave { repo: other.clone(), checks: vec![check("test", "make")], prepare: None, can_fence: true }, &r.desk).unwrap();
    let (t, desk, there) = (r.t.clone(), test_desktop(&r.d), other.clone());
    next(&r, Box::new(move |call, _| {
        let asked = t.check_run(&CheckRunArgs { folder: there.clone(), ..Default::default() }, &desk).unwrap().runs.remove(0);
        assert_eq!(asked.waits_for.as_deref(), Some("check"));
        done(Ended::Exited(Some(0)), call.fenced, b"")
    }));
    press(&r);
    r.t.checks_pass();
    assert_eq!(ran(&r), ["npm ci", "npm test", "npm test", "make"]);
}

#[test]
fn a_worktree_runs_under_the_workspaces_folder_and_nowhere_else() {
    let r = rig("worktree");
    one(&r);
    let spaces = r.d.join("spaces");
    let inside = spaces.join("repo").join("wt");
    let outside = r.d.join("outside");
    for (at, branch) in [(&inside, "wt"), (&outside, "out")] {
        git(Path::new(&r.repo), &["worktree", "add", "-q", "-b", branch, at.to_str().unwrap()]);
    }
    let inside = resolved(inside.to_str().unwrap());
    let outside = resolved(outside.to_str().unwrap());
    // no setting yet: neither is a place
    assert!(press_in(&r, &inside, None).is_err());
    std::fs::write(r.d.join("config.json"), json!({ "worktreeRoot": spaces }).to_string()).unwrap();
    assert!(press_in(&r, &outside, None).is_err());
    press_in(&r, &inside, None).unwrap();
    r.t.checks_pass();
    let call = r.calls.lock().unwrap()[0].clone();
    assert_eq!(call.folder, inside);
    assert_eq!(call.git_common.map(|p| resolved(p.to_str().unwrap())), Some(resolved(Path::new(&r.repo).join(".git").to_str().unwrap())));
    let got = results_in(&r, &inside);
    assert_eq!((got.repo.as_deref(), got.checks[0].run.as_ref().map(|x| x.state.as_str())), (Some(r.repo.as_str()), Some("passed")));
    assert!(results_in(&r, &outside).list.is_none());
    // one that is taken out of the workspaces after the press
    let id = press_in(&r, &inside, None).unwrap().remove(0).id;
    std::fs::write(r.d.join("config.json"), "{}").unwrap();
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).reason.as_deref()), ("refused", Some("folder")));
}

#[test]
fn a_folder_that_is_gone_keeps_its_last_results_and_runs_nothing() {
    let r = rig("gone");
    one(&r);
    press(&r);
    r.t.checks_pass();
    let second = press_in(&r, &r.repo, None).unwrap().remove(0).id;
    std::fs::rename(&r.repo, r.d.join("moved")).unwrap();
    r.t.checks_pass();
    assert_eq!(row(&r, &second).reason.as_deref(), Some("folder"));
    assert_eq!(ran(&r).len(), 1);
    let got = results_in(&r, &r.repo);
    assert_eq!((got.folder_gone, got.repo.as_deref(), got.unmeasured), (true, Some(r.repo.as_str()), None));
    assert_eq!(said(got.checks[0].run.as_ref().unwrap()), ("refused", Some("folder"), Some("Thư mục không còn.")));
    sql(&r, "UPDATE check_runs SET state = 'passed', reason = NULL WHERE reason = 'folder'");
    assert_eq!(last(&r).stale.as_deref(), Some("unmeasured"));
    // another folder at the same path has no history
    std::fs::create_dir_all(Path::new(&r.repo).join(".git")).unwrap();
    sql(&r, "UPDATE check_runs SET folder_made = '1.000000000'");
    assert!(results_in(&r, &r.repo).checks.iter().all(|line| line.run.is_none()));
}

#[test]
fn what_cannot_be_measured_is_not_run() {
    let r = rig("unmeasured");
    one(&r);
    // a repo of its own inside the folder
    let inner = Path::new(&r.repo).join("inner");
    std::fs::create_dir_all(&inner).unwrap();
    git(&inner, &["init", "-q"]);
    press(&r);
    r.t.checks_pass();
    let got = last(&r);
    assert_eq!((got.state.as_str(), got.reason.as_deref()), ("refused", Some("unmeasured")));
    assert!(got.message.unwrap().contains("inner"));
    assert!(ran(&r).is_empty());
    std::fs::remove_dir_all(&inner).unwrap();
    assert_eq!(last(&r).message.as_deref(), Some("Lúc đó không đo được nội dung thư mục. Chạy lại."));
}

/// A port something holds keeps a fenced check waiting for a time, then refuses it.
#[cfg(target_os = "macos")]
#[test]
fn a_typed_port_that_stays_taken_is_waited_for_and_then_refuses() {
    let r = rig("port");
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let mut with = check("test", "npm test");
    with.local_ports = vec![u32::from(port)];
    approve(&r, vec![with], None);
    let id = press(&r).id;
    assert_eq!(r.t.checks_pass(), Some(PORT_AGAIN));
    assert_eq!(last(&r).waits_for.as_deref(), Some("port"));
    assert!(ran(&r).is_empty());
    // as if the whole wait had passed
    r.t.check_work.ports.lock().unwrap().insert(id.clone(), Instant::now() - PORT_WAIT);
    r.t.checks_pass();
    let got = last(&r);
    assert_eq!((row(&r, &id).state.as_str(), got.reason.as_deref()), ("refused", Some("port")));
    assert!(got.message.unwrap().contains(&format!("({port})")));
    // free again: it runs, with its port
    drop(listener);
    press(&r);
    // another test's child may hold the socket for a moment yet
    for _ in 0..1000 {
        r.t.checks_pass();
        if !r.calls.lock().unwrap().is_empty() {
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(r.calls.lock().unwrap()[0].ports, [port]);
}

#[test]
fn a_press_that_cannot_be_served_makes_no_row() {
    let r = rig("refused");
    let why = |folder: &str, names: Option<&[&str]>| crate::lang::as_if("en", || press_in(&r, folder, names)).unwrap_err();
    assert_eq!(why(&r.repo, None).message, "This folder has no approved check commands.");
    one(&r);
    assert_eq!(why(r.d.to_str().unwrap(), None).message, "This folder is not there, or it is in no git repo.");
    assert_eq!(why("repo", None).message, "This folder is not there, or it is in no git repo.");
    assert_eq!(why(&r.repo, Some(&["nothing"])).message, "The list has no such check.");
    assert_eq!(why(&r.repo, Some(&["test", ""])).message, "The list has no such check.");
    assert_eq!(why(&r.repo, Some(&[])).message, "No check was chosen.");
    let ask = |a: CheckRunArgs, by: &ItemDecider| r.t.check_run(&a, by).unwrap_err().code;
    let args = CheckRunArgs { folder: r.repo.clone(), ..Default::default() };
    assert_eq!(ask(CheckRunArgs { item: Some("wi-none".into()), ..args.clone() }, &r.desk), ErrorCode::NotFound);
    assert_eq!(ask(CheckRunArgs { execution: Some("ex-none".into()), ..args.clone() }, &r.desk), ErrorCode::NotFound);
    let task = r.t.create(&NewTask { title: "Elsewhere".into(), prompt: "[]".into(), cwd: r.d.to_str().unwrap().into(), repo: None, legacy: None, grant: None }).unwrap();
    let elsewhere = r.t.start(&ExecutionStart { task: task.id, runtime: Some("fake".into()), ..Default::default() }).unwrap();
    assert_eq!(ask(CheckRunArgs { execution: Some(elsewhere.id), ..args.clone() }, &r.desk), ErrorCode::InvalidArgs);
    assert!(r.t.store.check_runs_open().unwrap().is_empty());
    for other in [ItemDecider::raw("agent", "x"), ItemDecider::raw("desktop", "not-a-key")] {
        assert_eq!(ask(args.clone(), &other), ErrorCode::Forbidden);
        assert_eq!(r.t.check_stop(&IdRef { id: "ck".into() }, &other).unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(r.t.check_results(&CheckResultsArgs { folder: r.repo.clone() }, &other).unwrap_err().code, ErrorCode::Forbidden);
    }
    // a run of this folder is told on its events
    let run = going(&r);
    r.t.check_run(&CheckRunArgs { execution: Some(run.id.clone()), ..args }, &r.desk).unwrap();
    let asked = r.log.tail(0, 100).into_iter().find(|e| e["type"] == "check.asked").unwrap();
    assert_eq!(asked["data"]["execution"], json!(run.id));
    over(&r, &run);
}

fn listen(r: &Rig, client: u64, folder: &str, into: &Arc<Mutex<Vec<(u64, String)>>>) {
    let into = into.clone();
    r.t.checks_asked(client, folder, move || {
        Box::new(move |event| {
            let Event::Checks { folder } = event else { panic!("another event") };
            into.lock().unwrap().push((client, folder));
            true
        })
    });
}

#[test]
fn a_change_is_pushed_to_who_asked_with_the_text_they_asked() {
    let r = rig("push");
    one(&r);
    let got: Arc<Mutex<Vec<(u64, String)>>> = Default::default();
    let take = || {
        let mut all = std::mem::take(&mut *got.lock().unwrap());
        all.sort();
        all.dedup();
        all
    };
    let spelled = format!("{}/", r.repo);
    listen(&r, 1, &r.repo, &got);
    listen(&r, 1, &spelled, &got);
    listen(&r, 2, r.d.to_str().unwrap(), &got);
    press(&r);
    assert_eq!(take(), [(1, r.repo.clone()), (1, spelled.clone())]);
    r.t.checks_pass();
    assert_eq!(take().len(), 2, "started and ended");
    // a link leads to the folder: pushed with the text it was asked with
    #[cfg(unix)]
    {
        let link = r.d.join("link").to_str().unwrap().to_string();
        std::os::unix::fs::symlink(&r.repo, &link).unwrap();
        listen(&r, 3, &link, &got);
        press(&r);
        assert!(take().contains(&(3, link)));
    }
    r.t.checks_unasked(1);
    r.t.checks_unasked(3);
    r.t.checks_pass();
    press(&r);
    assert!(take().is_empty());
    // the newest spellings only
    for n in 0..=SPELLINGS {
        listen(&r, 4, &format!("{}{}", r.repo, "/".repeat(n + 1)), &got);
    }
    r.t.checks_pass();
    let heard = take();
    assert_eq!(heard.len(), SPELLINGS);
    assert!(!heard.contains(&(4, spelled)), "the oldest one is forgotten");
}

#[test]
fn the_worker_runs_what_is_pressed_and_what_waited_for_a_run_that_ended() {
    let r = rig("worker");
    one(&r);
    let run = going(&r);
    r.t.checks_start();
    let id = press(&r).id;
    let until = Instant::now() + Duration::from_secs(60);
    let wait = |what: &dyn Fn() -> bool| {
        while !what() {
            assert!(Instant::now() < until);
            std::thread::yield_now();
        }
    };
    wait(&|| last(&r).waits_for.as_deref() == Some("run"));
    // nothing but the end of the run wakes it
    r.t.cancel_execution(&run.id).unwrap();
    wait(&|| row(&r, &id).state == "passed");
}

#[test]
fn a_row_put_back_to_wait_holds_no_mark_of_the_run_that_was_seen() {
    let r = rig("unmarked");
    one(&r);
    let id = press(&r).id;
    let running = CheckRunRow { state: "running".into(), ..row(&r, &id) };
    assert!(r.t.store.check_run_update(&running, "waiting").unwrap());
    assert!(r.t.store.check_run_changed_by_a_run(&id).unwrap());
    assert!(r.t.store.check_run_update(&CheckRunRow { state: "waiting".into(), ..running }, "running").unwrap());
    assert_eq!(row(&r, &id).changed, None);
}

/// The sentences of 10.6, each in both languages.
#[test]
fn every_reason_has_its_sentence_in_both_languages() {
    let r = rig("sentences");
    let mut with = check("test", "npm test");
    with.local_ports = vec![5173, 8080];
    approve(&r, vec![with], Some("npm ci"));
    press_in(&r, &r.repo, Some(&["test", ""])).unwrap();
    let windows = |vi: &str, en: &str| if cfg!(windows) { (format!("{vi} Tham số có dấu như & hoặc % cũng có thể bị từ chối."), format!("{en} An argument with a sign such as & or % may also be refused.")) } else { (vi.into(), en.into()) };
    let program = windows("Không khởi động được npm. Xem nó đã được cài trên máy của host chưa.", "npm could not be started. See that it is installed on the host's machine.");
    let plain = |vi: &str, en: &str| (vi.to_string(), en.to_string());
    let said = |reason: &str, state: &str, prepare: &str, expected: (String, String)| {
        sql(&r, &format!("UPDATE check_runs SET state = '{state}', reason = '{reason}' WHERE name = 'test'"));
        sql(&r, &format!("UPDATE check_runs SET {prepare} WHERE name = ''"));
        for (language, sentence) in [("vi", expected.0), ("en", expected.1)] {
            let args = CheckResultsArgs { folder: r.repo.clone() };
            let got = crate::lang::as_if(language, || r.t.check_results(&args, &r.desk)).unwrap().checks.remove(0).run.unwrap();
            assert_eq!(got.message, Some(sentence), "{reason} {prepare}");
        }
    };
    let same = "state = state";
    said("approval", "refused", same, plain("Duyệt không còn hiệu lực. Duyệt lại trong Cài đặt.", "The approval no longer holds. Approve again in Settings."));
    said("gone", "refused", same, plain("Danh sách kiểm tra đã đổi từ lúc bấm chạy. Chạy lại để dùng lệnh đang có.", "The check list changed after Run was pressed. Run again to use the commands there are now."));
    said("fence", "refused", same, plain("Không dựng được hàng rào, nên lệnh không được chạy.", "The fence could not be built, so the command was not run."));
    said("folder", "refused", same, plain("Thư mục này không còn là worktree của repo đã duyệt.", "This folder is no longer a worktree of the approved repo."));
    said("unmeasured", "refused", same, plain("Lúc đó không đo được nội dung thư mục. Chạy lại.", "The content of the folder could not be measured then. Run again."));
    said("prepare", "refused", "state = 'failed', exit_code = 3", plain("Chuẩn bị không đạt (npm ci, mã thoát 3).", "Setup did not pass (npm ci, exit code 3)."));
    said("prepare", "refused", "state = 'timeout', exit_code = NULL", plain("Chuẩn bị quá giờ.", "Setup ran out of time."));
    said("prepare", "refused", "state = 'stopped'", plain("Chuẩn bị đã bị dừng.", "Setup was stopped."));
    said("prepare", "refused", "state = 'lost'", plain("Chuẩn bị không đạt.", "Setup did not pass."));
    said(
        "port",
        "refused",
        same,
        plain(
            "Một trong các cổng đã khai (5173, 8080) đang có chương trình khác dùng. Đóng chương trình đó rồi chạy lại.",
            "Another program is using one of the named ports (5173, 8080). Close that program, then run again.",
        ),
    );
    said("program", "failed", same, program);
    // the folder itself gone
    sql(&r, "UPDATE check_runs SET state = 'refused', reason = 'folder' WHERE name = 'test'");
    std::fs::rename(&r.repo, r.d.join("moved")).unwrap();
    for (language, sentence) in [("vi", "Thư mục không còn."), ("en", "The folder is gone.")] {
        let args = CheckResultsArgs { folder: r.repo.clone() };
        let got = crate::lang::as_if(language, || r.t.check_results(&args, &r.desk)).unwrap().checks.remove(0).run.unwrap();
        assert_eq!(got.message.as_deref(), Some(sentence));
    }
}

#[test]
fn a_run_with_no_way_to_the_network_is_said() {
    let r = rig("no-network");
    one(&r);
    next(&r, Box::new(|call, _| Done { no_network: true, ..done(Ended::Exited(Some(0)), call.fenced, b"") }));
    press(&r);
    r.t.checks_pass();
    let got = last(&r);
    assert_eq!((got.state.as_str(), got.no_network), ("passed", true));
}

#[test]
fn the_events_of_a_check_name_its_item_and_its_run() {
    let r = rig("events");
    one(&r);
    let item = r.t.item_create(&ItemCreate { title: "Work".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: None, parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: None }, &r.desk).unwrap();
    let run = going(&r);
    r.t.check_run(&CheckRunArgs { folder: r.repo.clone(), item: Some(item.id.clone()), execution: Some(run.id.clone()), ..Default::default() }, &r.desk).unwrap();
    over(&r, &run);
    r.t.checks_pass();
    let events: Vec<Value> = r.log.tail(0, 200).into_iter().filter(|e| e["type"].as_str().unwrap().starts_with("check.")).collect();
    assert_eq!(events.len(), 3);
    for event in events {
        assert_eq!((event["corr"].as_str(), event["data"]["execution"].as_str()), (Some(item.id.as_str()), Some(run.id.as_str())), "{event}");
        assert!(event.get("cause").is_none());
    }
    // a host that started after the run knows only its Task's folder, which is where this one ran
    r.t.check_work.ran.lock().unwrap().clear();
    r.t.check_run(&CheckRunArgs { folder: r.repo.clone(), execution: Some(run.id), ..Default::default() }, &r.desk).unwrap();
}

/// Windows tells no case apart: the folder is found, and pushed with the text it was asked with.
#[cfg(windows)]
#[test]
fn a_folder_asked_in_another_case_is_pushed_with_that_text() {
    let r = rig("case");
    one(&r);
    let shouted = r.repo.to_uppercase();
    let got: Arc<Mutex<Vec<(u64, String)>>> = Default::default();
    listen(&r, 1, &shouted, &got);
    press(&r);
    assert_eq!(got.lock().unwrap().first(), Some(&(1, shouted)));
}

#[test]
fn a_preparing_command_left_from_a_list_before_this_one_holds_nothing_for_ever() {
    let r = rig("leftover");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    let waiting = press(&r).id;
    // in line behind it, and then the list is saved with another one
    let old = press_in(&r, &r.repo, Some(&[""])).unwrap().remove(0).id;
    approve(&r, vec![check("test", "npm test")], Some("npm install"));
    let t = r.t.clone();
    let pass = std::thread::spawn(move || t.checks_pass());
    let until = Instant::now() + Duration::from_secs(30);
    while !pass.is_finished() {
        assert!(Instant::now() < until, "the pass does not end");
        std::thread::yield_now();
    }
    assert_eq!(pass.join().unwrap(), None);
    assert_eq!((row(&r, &old).state.as_str(), row(&r, &old).reason.as_deref()), ("refused", Some("gone")));
    assert_eq!(ran(&r), ["npm install", "npm test"]);
    assert_eq!(row(&r, &waiting).state, "passed");
}

/// A run of a terminal started in a folder that is not its Task's.
#[cfg(unix)]
#[test]
fn a_terminal_run_started_in_a_folder_of_its_own_can_be_named() {
    let r = rig("named");
    one(&r);
    let task = r.t.create(&NewTask { title: "A tab".into(), prompt: "p".into(), cwd: r.d.to_str().unwrap().into(), repo: None, legacy: None, grant: None }).unwrap();
    let run = r.t.start(&ExecutionStart { task: task.id, session: Some("s-named".into()), cwd: Some(r.repo.clone()), argv: vec!["/bin/sh".into(), "-c".into(), "true".into()], cols: Some(80), rows: Some(24), ..Default::default() }).unwrap();
    r.t.check_run(&CheckRunArgs { folder: r.repo.clone(), execution: Some(run.id), ..Default::default() }, &r.desk).unwrap();
}

#[test]
fn a_setting_or_a_list_saved_while_the_content_is_measured_is_gone_by() {
    let r = rig("meanwhile");
    one(&r);
    press(&r);
    let d = r.d.clone();
    at(&r, "measured", move |_| {
        let only = SandboxSet { off: true, domains: vec![], only_fenced: true, allow_unfenced: false, env_extra: None, read_extra: None };
        sandbox::set(&d, &only).unwrap();
    });
    r.t.checks_pass();
    let got = last(&r);
    assert_eq!((got.state.as_str(), got.reason.as_deref()), ("refused", Some("fence")));
    assert!(ran(&r).is_empty());
    let r = rig("meanwhile-list");
    one(&r);
    press(&r);
    let (repo, desk) = (r.repo.clone(), test_desktop(&r.d));
    at(&r, "measured", move |t| {
        t.check_save(&CheckSave { repo, checks: vec![check("test", "npm run other")], prepare: None, can_fence: true }, &desk).unwrap();
    });
    r.t.checks_pass();
    assert_eq!((last(&r).state.as_str(), last(&r).reason.as_deref()), ("refused", Some("gone")));
    assert!(ran(&r).is_empty());
}

#[test]
fn a_run_that_starts_as_a_check_is_taken_sends_it_back_and_a_stop_is_not_lost() {
    // the last one: the host ends in the same moment, which is no stop of the row
    for (name, asked, ends) in [("back", false, false), ("back-stopped", true, false), ("back-ended", false, true), ("back-stopped-ended", true, true)] {
        let r = rig(name);
        one(&r);
        let id = press(&r).id;
        let (repo, desk, row_id) = (r.repo.clone(), test_desktop(&r.d), id.clone());
        let run: Arc<Mutex<Option<Execution>>> = Default::default();
        let started = run.clone();
        at(&r, "taken", move |t| {
            *started.lock().unwrap() = Some(hang_in(t, &repo));
            if asked {
                t.check_stop(&IdRef { id: row_id }, &desk).unwrap();
            }
            if ends {
                t.checks_halt();
            }
        });
        r.t.checks_pass();
        assert!(ran(&r).is_empty());
        let got = row(&r, &id);
        // a row put back to wait holds no mark of the run; a stopped one is judged by nobody
        assert_eq!((got.state.as_str(), got.changed.as_deref()), if asked { ("stopped", Some("run")) } else { ("waiting", None) }, "{name}");
        assert_eq!(last(&r).waits_for.as_deref(), (!asked).then_some("run"), "{name}");
        let run = run.lock().unwrap().take().unwrap();
        over(&r, &run);
        r.t.checks_pass();
        // a host that ends starts nothing more: the row waits for the next one
        assert_eq!(row(&r, &id).state, if asked { "stopped" } else if ends { "waiting" } else { "passed" }, "{name}");
    }
}

#[test]
fn a_run_under_the_folder_counts_and_one_beside_it_does_not() {
    let r = rig("under");
    one(&r);
    let under = Path::new(&r.repo).join("sub");
    std::fs::create_dir_all(&under).unwrap();
    let under = under.to_str().unwrap().to_string();
    let run = hang_in(&r.t, &under);
    let id = press(&r).id;
    r.t.checks_pass();
    assert!(ran(&r).is_empty());
    assert_eq!(last(&r).waits_for.as_deref(), Some("run"));
    over(&r, &run);
    // a folder whose name only begins as this one
    let beside = format!("{}-beside", r.repo);
    std::fs::create_dir_all(&beside).unwrap();
    let run = hang_in(&r.t, &beside);
    r.t.checks_pass();
    assert_eq!(row(&r, &id).state, "passed");
    over(&r, &run);
    // one that starts under the folder while a check goes marks it; one beside it does not
    for (folder, stale) in [(beside, None), (under, Some("run"))] {
        let t = r.t.clone();
        next(&r, Box::new(move |call, _| {
            t.checks_run_started("ex-meanwhile", &folder);
            done(Ended::Exited(Some(0)), call.fenced, b"")
        }));
        press(&r);
        r.t.checks_pass();
        assert_eq!(last(&r).stale.as_deref(), stale);
    }
}

/// The store takes no write that ends a run, until `DROP TRIGGER no_end`.
fn refuse_ends(r: &Rig) {
    sql(r, "CREATE TRIGGER no_end BEFORE UPDATE ON check_runs WHEN OLD.state = 'running' AND NEW.state <> 'running' BEGIN SELECT RAISE(ABORT, 'no'); END");
}

fn ended_events(r: &Rig) -> usize {
    r.log.tail(0, 200).into_iter().filter(|e| e["type"] == "check.ended").count()
}

#[test]
fn an_end_the_store_does_not_take_is_written_again() {
    let r = rig("unwritten");
    one(&r);
    let id = press(&r).id;
    refuse_ends(&r);
    assert_eq!(r.t.checks_pass(), Some(LOOK_AGAIN));
    assert_eq!((row(&r, &id).state.as_str(), ran(&r).len(), r.t.host.runs_going(), ended_events(&r)), ("running", 1, 0, 0));
    assert_eq!(r.t.checks_pass(), Some(LOOK_AGAIN));
    sql(&r, "DROP TRIGGER no_end");
    assert_eq!(r.t.checks_pass(), None);
    let got = row(&r, &id);
    assert_eq!((got.state.as_str(), got.exit_code, got.out_tail.as_deref(), ended_events(&r)), ("passed", Some(0), Some("fine\n"), 1));
    assert_eq!(ran(&r).len(), 1);
}

#[test]
fn a_lost_run_the_store_does_not_take_is_written_again_and_refuses_nothing() {
    let r = rig("unlost");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    let waiting = press(&r).id;
    let prepare = press_in(&r, &r.repo, Some(&[""])).unwrap().remove(0).id;
    sql(&r, &format!("UPDATE check_runs SET state = 'running' WHERE id = '{prepare}'"));
    refuse_ends(&r);
    r.t.checks_take_over();
    assert_eq!(r.t.checks_pass(), Some(LOOK_AGAIN));
    assert_eq!((row(&r, &prepare).state.as_str(), row(&r, &waiting).state.as_str()), ("running", "waiting"));
    sql(&r, "DROP TRIGGER no_end");
    r.t.checks_pass();
    assert_eq!(row(&r, &prepare).state, "lost");
    // the preparing command is asked anew and the check follows
    r.t.checks_pass();
    assert_eq!(row(&r, &waiting).state, "passed");
    assert_eq!(ran(&r), ["npm ci", "npm test"]);
}

#[test]
fn only_a_command_that_ended_has_its_content_measured_again() {
    let r = rig("unmeasured-after");
    one(&r);
    for (ended, times) in [(Ended::Stopped, 1), (Ended::TimedOut, 1), (Ended::NoFence(String::new()), 1), (Ended::Exited(Some(1)), 2)] {
        let before = measures(&r);
        next(&r, ends(ended, ""));
        press(&r);
        r.t.checks_pass();
        assert_eq!(measures(&r) - before, times);
    }
    // what cannot be measured after the command may have been changed by it
    let inner = Path::new(&r.repo).join("inner");
    let made = inner.clone();
    next(&r, Box::new(move |call, _| {
        std::fs::create_dir_all(&made).unwrap();
        git(&made, &["init", "-q"]);
        done(Ended::Exited(Some(0)), call.fenced, b"")
    }));
    let id = press(&r).id;
    r.t.checks_pass();
    assert_eq!(row(&r, &id).changed.as_deref(), Some("self"));
    std::fs::remove_dir_all(&inner).unwrap();
    assert_eq!(last(&r).stale.as_deref(), Some("self"));
}

#[test]
fn one_answer_measures_the_folder_once() {
    let r = rig("once");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint"), check("types", "npm run types")], None);
    press_in(&r, &r.repo, Some(&["test"])).unwrap();
    r.t.checks_pass();
    let inner = Path::new(&r.repo).join("inner");
    std::fs::create_dir_all(&inner).unwrap();
    git(&inner, &["init", "-q"]);
    press_in(&r, &r.repo, Some(&["lint", "types"])).unwrap();
    r.t.checks_pass();
    let before = measures(&r);
    let got = results_in(&r, &r.repo);
    assert_eq!(measures(&r) - before, 1);
    assert!(got.unmeasured.is_some());
    let said: Vec<_> = got.checks.iter().map(|line| line.run.as_ref().map(|run| (run.stale.clone(), run.message.is_some()))).collect();
    assert_eq!(said, [Some((Some("unmeasured".into()), false)), Some((None, true)), Some((None, true))]);
}

#[test]
fn a_stopped_preparing_command_refuses_what_waits_at_once_and_is_not_run_again() {
    let r = rig("stop-prepare");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], Some("npm ci"));
    let ids: Vec<String> = press_in(&r, &r.repo, None).unwrap().into_iter().map(|run| run.id).collect();
    let (t, desk, asked) = (r.t.clone(), test_desktop(&r.d), ids.clone());
    let seen: Arc<Mutex<Vec<String>>> = Default::default();
    let into = seen.clone();
    next(&r, Box::new(move |call, _| {
        let prepare = t.store.check_runs_open().unwrap().into_iter().find(|r| r.name.is_empty()).unwrap();
        t.check_stop(&IdRef { id: prepare.id }, &desk).unwrap();
        *into.lock().unwrap() = asked.iter().map(|id| t.store.check_run(id).unwrap().unwrap().state).collect();
        // the host ends here, before this end is written: the next one finds the row still running
        t.checks_take_over();
        done(Ended::Stopped, call.fenced, b"")
    }));
    r.t.checks_pass();
    r.t.checks_pass();
    assert_eq!(*seen.lock().unwrap(), ["refused", "refused"]);
    assert_eq!(ran(&r), ["npm ci"]);
    assert_eq!(results_in(&r, &r.repo).prepare.unwrap().state, "lost");
    for id in ids {
        assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).reason.as_deref()), ("refused", Some("prepare")));
    }
}

#[test]
fn a_running_row_that_nothing_runs_is_lost_and_one_whose_end_is_not_written_is_not() {
    let r = rig("adrift");
    one(&r);
    let id = press(&r).id;
    sql(&r, &format!("UPDATE check_runs SET state = 'running' WHERE id = '{id}'"));
    assert_eq!(r.t.checks_pass(), None);
    assert_eq!((row(&r, &id).state.as_str(), ran(&r).len(), ended_events(&r)), ("lost", 0, 1));
    // the store takes no `passed`, and would take `lost`
    sql(&r, "CREATE TRIGGER no_pass BEFORE UPDATE ON check_runs WHEN NEW.state = 'passed' BEGIN SELECT RAISE(ABORT, 'no'); END");
    let id = press(&r).id;
    assert_eq!(r.t.checks_pass(), Some(LOOK_AGAIN));
    assert_eq!(r.t.checks_pass(), Some(LOOK_AGAIN));
    assert_eq!(row(&r, &id).state, "running");
    sql(&r, "DROP TRIGGER no_pass");
    r.t.checks_pass();
    assert_eq!(row(&r, &id).state, "passed");
}

#[test]
fn the_host_counts_a_run_until_what_its_end_refuses_is_written() {
    let r = rig("counted");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    let (host, counts) = (r.t.host.clone(), Arc::new(Mutex::new(Vec::new())));
    let into = counts.clone();
    r.t.checks_asked(1, &r.repo, move || {
        Box::new(move |_| {
            into.lock().unwrap().push(host.runs_going());
            true
        })
    });
    let id = press(&r).id;
    next(&r, ends(Ended::Exited(Some(1)), ""));
    r.t.checks_pass();
    assert_eq!(row(&r, &id).state, "refused");
    // the last push is of the refusal
    assert_eq!((counts.lock().unwrap().last(), r.t.host.runs_going()), (Some(&1), 0));
}

#[test]
fn a_stop_while_the_content_is_measured_stops_the_row_and_starts_nothing() {
    let r = rig("stop-measured");
    one(&r);
    let id = press(&r).id;
    let (row_id, desk) = (id.clone(), test_desktop(&r.d));
    at(&r, "measured", move |t| {
        t.check_stop(&IdRef { id: row_id }, &desk).unwrap();
    });
    assert_eq!(r.t.checks_pass(), None);
    assert_eq!((row(&r, &id).state.as_str(), ran(&r).len(), r.t.host.runs_going()), ("stopped", 0, 0));
}

#[test]
fn a_host_that_ends_stops_counting_what_a_check_left_and_keeps_its_row_for_the_next() {
    let r = rig("end-left");
    one(&r);
    next(&r, Box::new(|call, _| Done { left: Some(Left::stand_in(Arc::new(AtomicBool::new(false)))), ..done(Ended::TimedOut, call.fenced, b"") }));
    let id = press(&r).id;
    assert_eq!(r.t.checks_pass(), Some(LOOK_AGAIN));
    let (wake, woken) = channel();
    *r.t.check_work.wake.lock().unwrap() = Some(wake);
    r.t.checks_halt();
    assert!(woken.try_recv().is_ok(), "the worker is woken");
    assert_eq!(r.t.checks_pass(), None);
    assert_eq!((row(&r, &id).state.as_str(), r.t.host.runs_going()), ("running", 0));

    // what the last host left was never counted by this one
    let r = rig("end-theirs");
    r.t.host.run_started();
    r.t.checks_take_over();
    r.t.checks_halt();
    assert_eq!((r.t.checks_pass(), r.t.host.runs_going()), (None, 1));
}

#[test]
fn a_host_that_takes_nothing_new_starts_no_check() {
    let r = rig("closing");
    one(&r);
    let id = press(&r).id;
    r.t.host.set_stopping();
    assert_eq!(r.t.checks_pass(), None);
    assert_eq!((row(&r, &id).state.as_str(), ran(&r).len(), measures(&r)), ("waiting", 0, 0));
    // it comes while the content is measured
    let r = rig("closing-measured");
    one(&r);
    let id = press(&r).id;
    at(&r, "measured", |t| t.host.set_stopping());
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), ran(&r).len(), r.t.host.runs_going()), ("waiting", 0, 0));
    // the host ends while it is measured: not taken and written `stopped`, but left for the next one
    let r = rig("closing-halt");
    one(&r);
    let id = press(&r).id;
    at(&r, "measured", |t| t.checks_halt());
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), ran(&r).len()), ("waiting", 0));
}

#[test]
fn a_press_that_fails_half_way_still_sends_what_it_queued() {
    let r = rig("half");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], None);
    sql(&r, "CREATE TRIGGER no_lint BEFORE INSERT ON check_runs WHEN NEW.name = 'lint' BEGIN SELECT RAISE(ABORT, 'no'); END");
    let (wake, woken) = channel();
    *r.t.check_work.wake.lock().unwrap() = Some(wake);
    assert!(press_in(&r, &r.repo, None).is_err());
    assert!(woken.try_recv().is_ok());
    r.t.checks_pass();
    assert_eq!(ran(&r), ["npm test"]);
}

#[test]
fn a_press_on_a_host_that_is_stopping_is_refused_and_makes_no_row() {
    let r = rig("press-stopping");
    one(&r);
    r.t.host.set_stopping();
    assert_eq!(press_in(&r, &r.repo, None).unwrap_err().code, ErrorCode::HostStopping);
    assert!(r.t.store.check_runs_open().unwrap().is_empty());
}
