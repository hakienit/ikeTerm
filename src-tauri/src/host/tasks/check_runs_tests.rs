//! V4-2 (IKE-412, docs/v4-quality-gates-spec.md 10.5 to 10.7): the worker, `check.run`, `check.stop` and `check.results`. The runner is stood
//! in for and the fence's reading is set by each test, so nothing is fenced for real; git is, in folders of its own.
use super::*;
use crate::host::audit::{KeyMode, KeySource, MemKeys};
use crate::host::command_run::Output;
use crate::host::known::{Unread, Values};
use crate::host::runtime::claude::sandbox::reading_for_tests;
use crate::host::runtime::{AdapterCaps, Registry, RegistryOptions, RunHandle, RunRequest, RunSink, RuntimeAdapter, RuntimeError};
use crate::host::tasks::items::test_desktop;
use crate::host::tasks::places::Of;
use crate::host::tasks::switch::Stopper;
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
    rig_over(name, known, Registry::standard(RegistryOptions::default()))
}

fn rig_over(name: &str, known: Result<(), ()>, registry: Registry) -> Rig {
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
    let t = Tasks::with_registry(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)), registry);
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

/// Puts the rig's folder in a worktree of the repo, once its list is approved: there nothing waits for a press of the preparing
/// command, so a row by no hand asks for it.
fn beside(r: &mut Rig) {
    let spaces = r.d.join("spaces");
    let at = spaces.join("wt");
    std::fs::write(r.d.join("config.json"), json!({ "worktreeRoot": spaces }).to_string()).unwrap();
    git(Path::new(&r.repo), &["worktree", "add", "-q", "-b", "wt", at.to_str().unwrap()]);
    r.repo = resolved(at.to_str().unwrap());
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
    assert!(kept.starts_with("***yyy") && kept.len() < 8192, "check_runs.out_tail is not the covered end of the output");
    assert_eq!(got.output_bytes, Some(printed.len() as u64));
    let mut all = crate::host::store::searchable_store(&r.d);
    written(&r.d, &mut all);
    // the control is the whole kept tail, longer than a page
    assert!(holds(&all, &kept), "the search finds the kept tail");
    for part in [&canary()[..canary().len() / 2], &canary()[canary().len() / 2..]] {
        assert!(!holds(&all, part), "a file of the host or a row holds a part of the value");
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
        assert!((got.state.as_str(), got.reason.as_deref(), got.exit_code) == (state, reason, code), "check_runs: state, reason or exit_code of the run to be {state}");
    }
    let got = last(&r);
    let message = got.message.unwrap();
    assert!(message.starts_with("Không khởi động được npm. "), "the message of a program that did not start");
    let args = CheckResultsArgs { folder: r.repo.clone() };
    let english = crate::lang::as_if("en", || r.t.check_results(&args, &r.desk)).unwrap().checks.remove(0).run.unwrap().message.unwrap();
    assert!(english.starts_with("npm could not be started."), "that message in English");
    let mut all = crate::host::store::searchable_store(&r.d);
    assert!(holds(&all, "npm test"), "the search finds the command of the rows");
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
    // in the app's language; the refusal of a run or a gate is the older English one
    assert!(sandbox::refusal(&state).is_some());
    assert_eq!(got.message, Some(super::only_fenced_off()));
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

#[cfg(unix)] // NTFS gives a folder made again under the same name its old creation time back
#[test]
fn a_folder_replaced_while_it_was_measured_runs_nothing() {
    let r = rig("replaced-measured");
    one(&r);
    let id = press(&r).id;
    // where the system gives no creation time, one folder is not told from another
    if row(&r, &id).folder_made.is_none() {
        return;
    }
    let (repo, moved) = (std::path::PathBuf::from(&r.repo), r.d.join("moved"));
    at(&r, "measured", move |_| {
        std::fs::rename(&repo, &moved).unwrap();
        std::fs::create_dir(&repo).unwrap();
        for e in std::fs::read_dir(&moved).unwrap().map(Result::unwrap) {
            std::fs::rename(e.path(), repo.join(e.file_name())).unwrap();
        }
    });
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).reason.as_deref()), ("refused", Some("folder")));
    assert!(ran(&r).is_empty());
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
    said("prepare", "refused", "state = 'lost'", plain("Lệnh chuẩn bị chưa chạy đạt ở thư mục chính của repo. Bấm “Chạy lại” để chạy nó.", "The setup command has not passed in the repo's own folder yet. Press “Run again” to run it."));
    // where the press runs with no fence the sentence says so, and where the owner's switch refuses it, it says that
    fence(&r, false);
    said("prepare", "refused", "state = 'lost'", plain("Lệnh chuẩn bị chưa chạy đạt ở thư mục chính của repo. Bấm “Chạy lại” để chạy không rào.", "The setup command has not passed in the repo's own folder yet. Press “Run again” to run it without the fence."));
    settings(&r, true, false);
    said("prepare", "refused", "state = 'lost'", plain("Máy này không rào được lệnh kiểm tra, mà “Chỉ chạy khi có hàng rào” đang bật, nên lệnh không được chạy.", "This machine cannot fence check commands and “Only run when fenced” is on, so the command is not run."));
    settings(&r, false, false);
    fence(&r, true);
    // the fence turned off: said where the switch refuses the press, not where the press runs with no fence
    let turned_off = |only_fenced| sandbox::set(&r.d, &SandboxSet { off: true, domains: vec![], only_fenced, allow_unfenced: false, env_extra: None, read_extra: None }).unwrap();
    turned_off(true);
    said("prepare", "refused", "state = 'lost'", plain("Máy này đang tắt hàng rào nên lệnh kiểm tra không chạy. Bật hàng rào rồi chạy lại.", "The fence is turned off on this machine, so the check command is not run. Turn the fence on, then run again."));
    turned_off(false);
    said("prepare", "refused", "state = 'lost'", plain("Lệnh chuẩn bị chưa chạy đạt ở thư mục chính của repo. Bấm “Chạy lại” để chạy không rào.", "The setup command has not passed in the repo's own folder yet. Press “Run again” to run it without the fence."));
    settings(&r, false, false);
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
    // the folder is kept with the run, so a host that started after it knows where it ran
    r.t.check_run(&CheckRunArgs { folder: r.repo.clone(), execution: Some(run.id.clone()), ..Default::default() }, &r.desk).unwrap();
    // a run of an older host has none kept: its Task's folder
    sql(&r, "UPDATE executions SET cwd = NULL");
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
    // a changed preparing command waits for its own press in the repo's own folder
    press_in(&r, &r.repo, Some(&["test"])).unwrap();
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

#[cfg(unix)]
#[test]
fn a_terminal_run_started_with_no_folder_is_not_taken_for_one_in_its_tasks() {
    let r = rig("no-folder");
    one(&r);
    let task = r.t.create(&NewTask { title: "A tab".into(), prompt: "p".into(), cwd: r.repo.clone(), repo: None, legacy: None, grant: None }).unwrap();
    let run = r.t.start(&ExecutionStart { task: task.id, session: Some("s-none".into()), cwd: None, argv: vec!["/bin/sh".into(), "-c".into(), "true".into()], cols: Some(80), rows: Some(24), ..Default::default() }).unwrap();
    assert_eq!(r.t.folder_of(&run), None);
    let named = CheckRunArgs { folder: r.repo.clone(), execution: Some(run.id), ..Default::default() };
    assert_eq!(r.t.check_run(&named, &r.desk).unwrap_err().code, ErrorCode::InvalidArgs);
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
    // the restart took the press back, and in the repo's own folder the preparing command needs one again
    press(&r);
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
    assert_eq!(results_in(&r, &r.repo).prepare.unwrap().state, "stopped", "the press was kept, so the next host does not read it as lost");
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

/// The row of the preparing command of the newest ask.
fn preparing(r: &Rig) -> CheckRunRow {
    r.t.store.check_runs_of(&r.repo).unwrap().into_iter().find(|row| row.name.is_empty()).unwrap()
}

#[test]
fn after_a_restart_what_waited_is_no_longer_by_hand_and_a_press_makes_it_so_again() {
    let r = rig("restart-by");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], None);
    let ids: Vec<String> = press_in(&r, &r.repo, None).unwrap().into_iter().map(|run| run.id).collect();
    assert_eq!((row(&r, &ids[0]).by.as_str(), row(&r, &ids[0]).pressed), ("desktop", true));
    r.t.checks_take_over();
    r.t.checks_take_over();
    for id in &ids {
        assert_eq!((row(&r, id).by.as_str(), row(&r, id).pressed), ("restart:desktop", false), "once, however often the host starts");
    }
    assert_eq!(press_in(&r, &r.repo, Some(&["test"])).unwrap()[0].id, ids[0]);
    assert_eq!((row(&r, &ids[0]).by.as_str(), row(&r, &ids[0]).pressed), ("desktop", true));
    assert_eq!((row(&r, &ids[1]).by.as_str(), row(&r, &ids[1]).pressed), ("restart:desktop", false), "only the one pressed");
}

#[test]
fn until_what_waited_is_taken_over_no_check_is_asked_or_started() {
    let r = rig("restart-stuck");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], None);
    let id = press_in(&r, &r.repo, Some(&["test"])).unwrap()[0].id.clone();
    sql(&r, "CREATE TRIGGER no_restart BEFORE UPDATE OF pressed ON check_runs WHEN NEW.pressed = 0 BEGIN SELECT RAISE(ABORT, 'no'); END");
    r.t.checks_take_over();
    assert_eq!(r.t.checks_pass(), Some(LOOK_AGAIN));
    assert!(press_in(&r, &r.repo, None).is_err());
    assert_eq!((ran(&r).len(), r.t.store.check_runs_open().unwrap().len()), (0, 1));
    sql(&r, "DROP TRIGGER no_restart");
    assert_eq!(r.t.checks_pass(), None);
    assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).by.as_str()), ("passed", "restart:desktop"));
    // written once: a later pass leaves a new press as it is
    let id = press(&r).id;
    r.t.checks_pass();
    assert_eq!(row(&r, &id).by, "desktop");
}

#[test]
fn a_run_stopped_by_the_owner_whose_end_was_not_written_reads_stopped_at_the_next_start() {
    let r = rig("stop-lost");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    let waiting = press(&r).id;
    r.t.checks_pass();
    assert_eq!(row(&r, &waiting).state, "passed");
    // `npm test` again, the preparing command having passed: stopped, and the host dies before the end is written
    let id = press(&r).id;
    sql(&r, &format!("UPDATE check_runs SET state = 'running' WHERE id = '{id}'"));
    r.t.check_stop(&IdRef { id: id.clone() }, &r.desk).unwrap();
    assert!(row(&r, &id).stop_asked);
    r.t.checks_take_over();
    assert_eq!(row(&r, &id).state, "stopped");
    // the preparing command, stopped the same way: what waited then is refused, and it is not asked again
    let r = rig("stop-lost-prepare");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    let waiting = press(&r).id;
    sql(&r, &format!("INSERT INTO check_runs (id, repo, folder, folder_made, name, command, approval, by, state, asked_at, stop_asked) SELECT 'ck-prep', repo, folder, folder_made, '', 'npm ci', approval, by, 'running', asked_at, 1 FROM check_runs WHERE id = '{waiting}'"));
    r.t.checks_take_over();
    r.t.checks_pass();
    assert_eq!((preparing(&r).state.as_str(), row(&r, &waiting).state.as_str(), ran(&r).len()), ("stopped", "refused", 0));
    // and when that refusal was not written: still not asked for a check that was waiting then
    sql(&r, &format!("UPDATE check_runs SET state = 'waiting', reason = NULL, asked_at = '2000-01-01T00:00:00Z' WHERE id = '{waiting}'"));
    r.t.checks_pass();
    assert_eq!((row(&r, &waiting).state.as_str(), row(&r, &waiting).reason.as_deref(), ran(&r).len()), ("refused", Some("prepare"), 0));
}

#[test]
fn a_preparing_command_lost_twice_in_a_row_is_not_asked_for_a_third_time() {
    let r = rig("lost-twice");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    let id = press(&r).id;
    // the host dies while the preparing command runs, twice
    for (lost, state) in [(1, "waiting"), (2, "waiting")] {
        let prepare = r.t.store.check_runs_open().unwrap().into_iter().find(|row| row.name.is_empty());
        let prepare = prepare.map(|p| p.id).unwrap_or_else(|| {
            sql(&r, &format!("INSERT INTO check_runs (id, repo, folder, folder_made, name, command, approval, by, state, asked_at) SELECT 'ck-{lost}', repo, folder, folder_made, '', 'npm ci', approval, by, 'waiting', asked_at FROM check_runs WHERE id = '{id}'"));
            format!("ck-{lost}")
        });
        sql(&r, &format!("UPDATE check_runs SET state = 'running' WHERE id = '{prepare}'"));
        r.t.checks_take_over();
        assert_eq!((row(&r, &prepare).state.as_str(), row(&r, &id).state.as_str()), ("lost", state));
    }
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).reason.as_deref(), ran(&r).len()), ("refused", Some("prepare"), 0));
    // pressed by itself it runs, and passes: the checks follow again
    press_in(&r, &r.repo, Some(&[""])).unwrap();
    press(&r);
    r.t.checks_pass();
    assert_eq!(ran(&r), ["npm ci", "npm test"]);
}

#[test]
fn a_list_approved_before_checks_ran_is_void_until_approved_again() {
    let r = rig("v1-list");
    one(&r);
    // every version this system has had before
    for version in 1..super::super::checks::HASH_VERSION {
        let list = r.t.store.check_lists(Some(&r.repo)).unwrap().remove(0);
        let old = super::super::checks::list_hash_as(version, &list.repo, list.repo_made.as_deref(), list.can_fence, &list.body).unwrap();
        assert_ne!(Some(&old), list.approved_hash.as_ref());
        sql(&r, &format!("UPDATE check_lists SET approved_hash = '{old}'"));
        let got = results_in(&r, &r.repo).list.unwrap();
        assert_eq!((got.state.as_str(), got.void.as_deref()), ("void", Some("network")), "version {version}");
        let id = press(&r).id;
        r.t.checks_pass();
        assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).reason.as_deref(), ran(&r).len()), ("refused", Some("approval"), 0));
        one(&r);
        assert_eq!(results_in(&r, &r.repo).list.unwrap().state, "approved");
    }
}

#[test]
fn a_run_whose_folder_cannot_be_read_counts_as_one_that_may_be_here() {
    let r = rig("folder-unread");
    one(&r);
    let elsewhere = r.d.join("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    let run = hang_in(&r.t, elsewhere.to_str().unwrap());
    sql(&r, "ALTER TABLE executions RENAME COLUMN cwd TO cwd_away");
    let id = press(&r).id;
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), last(&r).waits_for.as_deref(), ran(&r).len()), ("waiting", Some("run"), 0));
    sql(&r, "ALTER TABLE executions RENAME COLUMN cwd_away TO cwd");
    r.t.checks_pass();
    assert_eq!(row(&r, &id).state, "passed");
    over(&r, &run);
}

#[test]
fn a_preparing_row_is_made_from_what_was_rewritten_and_a_press_raises_an_open_one() {
    let mut r = rig("restart-prepare");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], Some("npm ci"));
    beside(&mut r);
    press_in(&r, &r.repo, Some(&["test"])).unwrap();
    sql(&r, "CREATE TRIGGER no_restart BEFORE UPDATE OF pressed ON check_runs WHEN NEW.pressed = 0 BEGIN SELECT RAISE(ABORT, 'no'); END");
    r.t.checks_take_over();
    sql(&r, "DROP TRIGGER no_restart");
    let made: Arc<Mutex<Vec<(String, bool)>>> = Default::default();
    let (into, t) = (made.clone(), r.t.clone());
    next(&r, Box::new(move |call, _| {
        let prepare = |t: &Tasks| t.store.check_runs_open().unwrap().into_iter().find(|row| row.name.is_empty()).unwrap();
        into.lock().unwrap().push((prepare(&t).by, prepare(&t).pressed));
        done(Ended::Exited(Some(1)), call.fenced, b"")
    }));
    // the rewrite is written in this very pass
    r.t.checks_pass();
    assert_eq!(*made.lock().unwrap(), [("restart:desktop".to_string(), false)]);
    // a press of another check, a new row, raises the preparing row that waits for the folder
    let r = rig("raise-prepare");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], Some("npm ci"));
    let id = press_in(&r, &r.repo, Some(&["test"])).unwrap()[0].id.clone();
    sql(&r, &format!("INSERT INTO check_runs (id, repo, folder, folder_made, name, command, approval, by, state, asked_at) SELECT 'ck-prep', repo, folder, folder_made, '', 'npm ci', approval, 'restart:desktop', 'waiting', asked_at FROM check_runs WHERE id = '{id}'"));
    press_in(&r, &r.repo, Some(&["lint"])).unwrap();
    assert_eq!((row(&r, "ck-prep").by.as_str(), row(&r, "ck-prep").pressed), ("desktop", true));
}

#[test]
fn a_stopped_preparing_command_is_asked_again_only_for_what_is_asked_after_the_stop() {
    let r = rig("stop-waiting-prepare");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    let id = press(&r).id;
    sql(&r, &format!("INSERT INTO check_runs (id, repo, folder, folder_made, name, command, approval, by, state, asked_at) SELECT 'ck-prep', repo, folder, folder_made, '', 'npm ci', approval, by, 'waiting', asked_at FROM check_runs WHERE id = '{id}'"));
    // the preparing command is stopped while it waits, and the refusal of what waits for it is not written
    sql(&r, "CREATE TRIGGER no_refusal BEFORE UPDATE ON check_runs WHEN NEW.state = 'refused' BEGIN SELECT RAISE(ABORT, 'no'); END");
    r.t.check_stop(&IdRef { id: "ck-prep".into() }, &r.desk).unwrap();
    assert_eq!((row(&r, "ck-prep").state.as_str(), row(&r, &id).state.as_str()), ("stopped", "waiting"));
    sql(&r, "DROP TRIGGER no_refusal");
    // asked in the very second of the stop: it counts as waiting then
    sql(&r, "UPDATE check_runs SET ended_at = asked_at WHERE id = 'ck-prep'");
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).reason.as_deref(), ran(&r).len()), ("refused", Some("prepare"), 0));
    // asked after it: the preparing command is asked anew
    sql(&r, "UPDATE check_runs SET ended_at = '2000-01-01T00:00:00Z' WHERE id = 'ck-prep'");
    press(&r);
    r.t.checks_pass();
    assert_eq!(ran(&r), ["npm ci", "npm test"]);
}

#[test]
fn an_end_that_only_waits_to_be_written_does_not_hold_the_re_arm() {
    let r = rig("rearm-unwritten");
    one(&r);
    r.t.automatic_stop_and_wait(&crate::host::tasks::switch::Stopper::Cli).unwrap();
    let id = press(&r).id;
    refuse_ends(&r);
    r.t.checks_pass();
    assert_eq!(row(&r, &id).state, "running");
    assert!(!r.t.automatic_rearm("desktop").unwrap().stopped);
}

#[test]
fn the_folder_of_a_run_is_kept_and_one_that_cannot_be_written_is_unknown() {
    let r = rig("folder-kept");
    let run = going(&r);
    assert_eq!(r.t.store.execution_folder(&run.id).unwrap(), Some(r.repo.clone()), "the Task's own too: a Task's folder is not proof of where it ran");
    assert_eq!(r.t.folder_of(&run), Some(r.repo.clone()));
    let elsewhere = r.d.join("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    let elsewhere = resolved(elsewhere.to_str().unwrap());
    r.t.checks_run_in(&run.id, &elsewhere);
    assert_eq!(r.t.folder_of(&run), Some(elsewhere.clone()));
    let other = r.d.join("other");
    assert!(!r.t.headless_in(&resolved(other.to_str().unwrap())));
    sql(&r, "CREATE TRIGGER no_folder BEFORE UPDATE OF cwd ON executions BEGIN SELECT RAISE(ABORT, 'no'); END");
    r.t.checks_run_in(&run.id, &elsewhere);
    assert_eq!(r.t.folder_of(&run), None);
    assert!(r.t.headless_in(&resolved(other.to_str().unwrap())), "it may be anywhere");
    sql(&r, "DROP TRIGGER no_folder");
    r.t.checks_run_in(&run.id, &elsewhere);
    assert_eq!(r.t.folder_of(&run), Some(elsewhere));
    over(&r, &run);
}

/// A Việc of `repo`, with no Lượt giao yet.
fn work_item(r: &Rig, repo: Option<&str>) -> String {
    let new = ItemCreate { title: "Fix".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: Some(ItemStatus::Todo), parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: repo.map(String::from), assignee_target: None };
    r.t.item_create(&new, &r.desk).unwrap().id
}

/// Its newest Lượt giao, in `folder`.
fn give(r: &Rig, item: &str, task: &str, folder: &str) {
    sql(r, &format!("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at, work_item_id) VALUES ('{task}', 't', 'p', '{folder}', 'active', 'new', '2030-01-01T00:00:00Z', 'x', '{item}')"));
}

fn asked(r: &Rig, item: &str) -> Vec<(String, String)> {
    r.t.check_unmet(&CheckUnmetArgs { item: item.into() }, &r.desk).unwrap().unmet.into_iter().map(|u| (u.name, u.state)).collect()
}

fn pairs(of: &[(&str, &str)]) -> Vec<(String, String)> {
    of.iter().map(|(name, state)| (name.to_string(), state.to_string())).collect()
}

fn all(r: &Rig) {
    while r.t.store.check_runs_open().unwrap().iter().any(|row| row.state == "waiting") {
        r.t.checks_pass();
    }
}

fn three(r: &Rig) {
    approve(r, vec![check("test", "npm test"), check("lint", "npm run lint"), CheckDef { required: false, ..check("extra", "npm run extra") }], None);
}

/// A second repo with one commit, its own list of one check named `test`, required or not.
fn second(r: &Rig, required: bool) -> String {
    let dir = r.d.join("repo2");
    std::fs::create_dir_all(&dir).unwrap();
    git(&dir, &["init", "-q", "-b", "main"]);
    std::fs::write(dir.join("b.txt"), "b").unwrap();
    git(&dir, &["add", "b.txt"]);
    git(&dir, &["commit", "-q", "-m", "b"]);
    let repo = resolved(dir.to_str().unwrap());
    let can_fence = sandbox::fences(&sandbox::check_state(&r.d));
    r.t.check_save(&CheckSave { repo: repo.clone(), checks: vec![CheckDef { required, ..check("test", "npm test") }], prepare: None, can_fence }, &r.desk).unwrap();
    repo
}

#[test]
fn xong_asks_for_every_required_check_that_does_not_pass_now() {
    let r = rig("unmet-table");
    three(&r);
    let item = work_item(&r, Some(&r.repo));
    assert!(r.t.item_unmet(&item).unwrap().is_none(), "no Lượt giao: as today");
    assert_eq!(asked(&r, &item), pairs(&[]));
    give(&r, &item, "tk-g", &r.repo);
    assert_eq!(asked(&r, &item), pairs(&[("test", "never"), ("lint", "never")]));
    press(&r);
    assert_eq!(asked(&r, &item), pairs(&[("test", "waiting"), ("lint", "waiting")]));
    next(&r, Box::new(|call, _| done(Ended::Exited(Some(0)), call.fenced, b"")));
    next(&r, Box::new(|call, _| done(Ended::Exited(Some(1)), call.fenced, b"")));
    all(&r);
    assert_eq!(asked(&r, &item), pairs(&[("lint", "failed")]));
    std::fs::write(Path::new(&r.repo).join("a.txt"), "changed").unwrap();
    assert_eq!(asked(&r, &item), pairs(&[("test", "stale"), ("lint", "stale")]));
    press(&r);
    all(&r);
    assert_eq!(asked(&r, &item), pairs(&[]), "all pass on this content; the optional one is not asked for");
    // the newest Lượt giao is the one asked about
    let plain = r.d.join("plain");
    std::fs::create_dir_all(&plain).unwrap();
    give(&r, &item, "tk-g2", plain.to_str().unwrap());
    assert_eq!(asked(&r, &item), pairs(&[("test", "never"), ("lint", "never")]));
    give(&r, &item, "tk-g3", &r.repo);
    // results of an earlier folder at this path are not of this one
    sql(&r, "UPDATE check_runs SET folder_made = 'earlier'");
    assert_eq!(asked(&r, &item), pairs(&[("test", "never"), ("lint", "never")]));
}

#[test]
fn a_list_that_is_void_or_unreadable_is_not_the_same_as_no_list() {
    let r = rig("unmet-void");
    three(&r);
    let item = work_item(&r, Some(&r.repo));
    give(&r, &item, "tk-g", &r.repo);
    sql(&r, "UPDATE check_lists SET approved_hash = 'other'");
    assert_eq!(asked(&r, &item), pairs(&[("test", "stale"), ("lint", "stale")]), "void before anything ran: not \"never\"");
    three(&r);
    press(&r);
    all(&r);
    assert_eq!(asked(&r, &item), pairs(&[]));
    sql(&r, "UPDATE check_lists SET approved_hash = 'other'");
    assert_eq!(asked(&r, &item), pairs(&[("test", "stale"), ("lint", "stale")]));
    sql(&r, "UPDATE check_lists SET body = 'no'");
    assert_eq!(asked(&r, &item), pairs(&[("", "stale")]));
    sql(&r, "DELETE FROM check_lists");
    assert_eq!(asked(&r, &item), pairs(&[]), "a list the owner removed is no list");
}

#[test]
fn a_folder_that_requires_nothing_goes_by_the_list_of_the_vis_repo() {
    let r = rig("unmet-repo");
    three(&r);
    let plain = r.d.join("plain");
    std::fs::create_dir_all(&plain).unwrap();
    let item = work_item(&r, Some(&r.repo));
    give(&r, &item, "tk-g", plain.to_str().unwrap());
    assert_eq!(asked(&r, &item), pairs(&[("test", "never"), ("lint", "never")]));
    let none = work_item(&r, None);
    give(&r, &none, "tk-n", plain.to_str().unwrap());
    assert_eq!(asked(&r, &none), pairs(&[]), "a Việc with no repo");
    // another repo with an optional list only: no result of the folder counts for the Việc's list
    let other = second(&r, false);
    let linked = work_item(&r, Some(&r.repo));
    give(&r, &linked, "tk-l", &other);
    press_in(&r, &other, None).unwrap();
    all(&r);
    assert_eq!(asked(&r, &linked), pairs(&[("test", "stale"), ("lint", "never")]));
    // its own repo with optional checks only closes as today
    let own = work_item(&r, Some(&other));
    give(&r, &own, "tk-o", &other);
    assert_eq!(asked(&r, &own), pairs(&[]));
}

#[test]
fn a_folder_with_required_checks_of_its_own_is_asked_for_those() {
    let r = rig("unmet-own");
    three(&r);
    let other = second(&r, true);
    let item = work_item(&r, Some(&r.repo));
    give(&r, &item, "tk-g", &other);
    assert_eq!(asked(&r, &item), pairs(&[("test", "never")]));
    press_in(&r, &other, None).unwrap();
    all(&r);
    assert_eq!(asked(&r, &item), pairs(&[]));
}

#[test]
fn names_a_stage_gives_are_never_met_for_want_of_a_list() {
    let r = rig("unmet-names");
    let names = ["nope".to_string(), "test".to_string()];
    let of = |folder: &str| r.t.checks_unmet(folder, None, Some(&names)).unwrap().unmet.into_iter().map(|u| (u.name, u.state)).collect::<Vec<_>>();
    assert_eq!(of(&r.repo), pairs(&[("nope", "never"), ("test", "never")]));
    let plain = r.d.join("plain");
    std::fs::create_dir_all(&plain).unwrap();
    three(&r);
    assert_eq!(of(&r.repo), pairs(&[("test", "never"), ("nope", "never")]));
    // a stage's names go by the folder's own list, never by the Việc's repo
    let from_repo = r.t.checks_unmet(plain.to_str().unwrap(), Some(&r.repo), Some(&names)).unwrap();
    assert_eq!((from_repo.unmet.len(), from_repo.list), (2, None));
    press(&r);
    all(&r);
    assert_eq!(of(&r.repo), pairs(&[("nope", "never")]));
    sql(&r, "UPDATE check_lists SET approved_hash = 'other'");
    assert_eq!(of(&r.repo), pairs(&[("test", "stale"), ("nope", "never")]));
    sql(&r, "UPDATE check_lists SET body = 'no'");
    assert_eq!(of(&r.repo), pairs(&[("nope", "stale"), ("test", "stale")]));
}

#[test]
fn the_last_results_of_a_folder_that_is_gone_stand() {
    let r = rig("unmet-gone");
    approve(&r, vec![check("test", "npm test")], None);
    let gone = r.d.join("gone");
    let folder = gone.to_str().unwrap();
    let folder = resolved(folder);
    let item = work_item(&r, Some(&r.repo));
    give(&r, &item, "tk-g", &folder);
    assert_eq!(asked(&r, &item), pairs(&[("test", "never")]), "gone and nothing ran there: the Việc's list");
    sql(&r, &format!("INSERT INTO check_runs (id, repo, folder, name, command, approval, by, state, asked_at) VALUES ('ck-g', '{}', '{folder}', 'test', 'npm test', 'h', 'desktop', 'passed', '2030-01-01T00:00:00Z')", r.repo));
    assert_eq!(asked(&r, &item), pairs(&[]));
    sql(&r, "UPDATE check_runs SET state = 'failed'");
    assert_eq!(asked(&r, &item), pairs(&[("test", "failed")]));
    sql(&r, "UPDATE check_runs SET state = 'passed', changed = 'self'");
    assert_eq!(asked(&r, &item), pairs(&[("test", "stale")]));
}

#[test]
fn one_decision_at_a_time_measures_a_folder_and_each_takes_its_own_measure() {
    let r = rig("unmet-turn");
    one(&r);
    press(&r);
    all(&r);
    let (t, folder) = (r.t.clone(), r.repo.clone());
    let held: Arc<Mutex<Option<bool>>> = Default::default();
    let into = held.clone();
    let before = r.t.check_work.measures.load(Ordering::SeqCst);
    *r.t.check_work.hook.lock().unwrap() = Some(("measured", Box::new(move || {
        let turn = t.check_work.turns.lock().unwrap().get(&folder).cloned().unwrap();
        *into.lock().unwrap() = Some(turn.try_lock().is_err());
    })));
    r.t.checks_unmet(&r.repo, None, None).unwrap();
    r.t.checks_unmet(&r.repo, None, None).unwrap();
    assert_eq!(*held.lock().unwrap(), Some(true));
    assert_eq!(r.t.check_work.measures.load(Ordering::SeqCst), before + 2);
}

#[test]
fn an_answer_is_no_longer_the_same_after_a_new_row_or_a_list_saved_again() {
    let r = rig("unmet-same");
    one(&r);
    let u = r.t.checks_unmet(&r.repo, Some(&r.repo), None).unwrap();
    assert!(r.t.checks_same(&u).unwrap());
    press(&r);
    assert!(!r.t.checks_same(&u).unwrap(), "a row was asked");
    let u = r.t.checks_unmet(&r.repo, None, None).unwrap();
    all(&r);
    assert!(!r.t.checks_same(&u).unwrap(), "it ended");
    let u = r.t.checks_unmet(&r.repo, None, None).unwrap();
    assert!(r.t.checks_same(&u).unwrap());
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], None);
    assert!(!r.t.checks_same(&u).unwrap(), "the list");
    // the Việc's repo, when it is another one
    let other = second(&r, true);
    let u = r.t.checks_unmet(&r.repo, Some(&other), None).unwrap();
    assert!(r.t.checks_same(&u).unwrap());
    sql(&r, &format!("DELETE FROM check_lists WHERE repo = '{other}'"));
    assert!(!r.t.checks_same(&u).unwrap());
}

#[test]
fn check_get_gives_the_row_without_measuring_and_nothing_for_a_pruned_one() {
    let r = rig("get");
    one(&r);
    let id = press(&r).id;
    all(&r);
    std::fs::write(Path::new(&r.repo).join("a.txt"), "changed").unwrap();
    let get = |id: &str| r.t.check_get(&IdRef { id: id.into() }, &r.desk).unwrap().run;
    let before = r.t.check_work.measures.load(Ordering::SeqCst);
    let run = get(&id).unwrap();
    assert_eq!((run.state.as_str(), run.stale, run.output.as_deref()), ("passed", None, Some("fine\n")));
    assert_eq!(r.t.check_work.measures.load(Ordering::SeqCst), before);
    assert_eq!(get("ck-none"), None);
    sql(&r, "UPDATE check_runs SET state = 'refused', reason = 'unmeasured'");
    assert!(get(&id).unwrap().message.is_some());
    assert_eq!(r.t.check_work.measures.load(Ordering::SeqCst), before);
    let phone = ItemDecider::phone("p1");
    assert_eq!(r.t.check_get(&IdRef { id }, &phone).unwrap_err().code, ErrorCode::Forbidden);
    assert_eq!(r.t.check_unmet(&CheckUnmetArgs { item: "wi-none".into() }, &r.desk).unwrap_err().code, ErrorCode::NotFound);
    assert_eq!(r.t.check_unmet(&CheckUnmetArgs { item: "wi-none".into() }, &phone).unwrap_err().code, ErrorCode::Forbidden);
}

fn lib_role(id: &str, name: &str) -> Role {
    serde_json::from_value(json!({ "id": id, "name": name, "instruction": "do it" })).unwrap()
}

fn flow(id: &str, role: &str, checks: &[&str]) -> Workflow {
    serde_json::from_value(json!({ "id": id, "name": id, "stages": [{ "id": "s1", "name": "Build", "arrangement": "sequence", "mode": "auto",
        "steps": [{ "id": "p1", "role": role, "task": "{{task}}" }], "checks": checks }] }))
    .unwrap()
}

fn put(r: &Rig, w: &Workflow, roles: Vec<Role>, seen: Option<&Workflow>) -> Result<WorkflowPutOk, ErrorBody> {
    r.t.workflow_put(&WorkflowPut { workflow: w.clone(), roles, seen: seen.cloned() }, Some(&r.desk))
}

fn there(r: &Rig, id: &str) -> Option<Workflow> {
    r.t.workflow_get(id).ok()
}

fn has_role(r: &Rig, id: &str) -> Option<String> {
    r.t.role_list().unwrap().into_iter().find(|x| x.id == id).map(|x| x.name)
}

#[test]
fn a_put_adds_the_roles_the_host_lacks_and_writes_only_over_the_copy_the_owner_saw() {
    let r = rig("put");
    r.t.role_save(&lib_role("kept-role", "Host")).unwrap();
    let mut w = flow("wf-p", "kept-role", &[]);
    w.stages[0].fix_loop = Some(FixLoop { fixer: "new-role".into(), max: 1 });
    let done = put(&r, &w, vec![lib_role("kept-role", "Mine"), lib_role("new-role", "New")], None).unwrap();
    assert_eq!((done.added, done.kept, done.workflow), (vec!["new-role".to_string()], vec!["kept-role".to_string()], w.clone()));
    assert_eq!((has_role(&r, "kept-role").as_deref(), there(&r, "wf-p")), (Some("Host"), Some(w.clone())));
    let mut other = w.clone();
    other.description = "changed".into();
    for seen in [None, Some(&other)] {
        assert_eq!(put(&r, &other, vec![], seen).unwrap_err().code, ErrorCode::Exists);
    }
    assert_eq!(there(&r, "wf-p"), Some(w.clone()), "nothing written");
    put(&r, &other, vec![], Some(&w)).unwrap();
    assert_eq!(there(&r, "wf-p"), Some(other.clone()));
    r.t.workflow_delete("wf-p").unwrap();
    assert_eq!(put(&r, &other, vec![], Some(&other)).unwrap_err().code, ErrorCode::Exists, "gone");
}

#[test]
fn a_put_that_is_refused_writes_neither_a_role_nor_the_workflow() {
    let r = rig("put-refused");
    put(&r, &flow("wf-a", "new-role", &[]), vec![lib_role("new-role", "New")], None).unwrap();
    let q = flow("wf-q", "third", &[]);
    let mut same_name = q.clone();
    same_name.name = "wf-a".into();
    for (w, roles, code) in [
        (&q, vec![], ErrorCode::InvalidArgs),
        (&q, vec![lib_role("third", "T"), lib_role("extra", "E")], ErrorCode::InvalidArgs),
        (&q, vec![lib_role("third", "T"), lib_role("third", "T")], ErrorCode::InvalidArgs),
        (&q, vec![lib_role("third", "")], ErrorCode::InvalidArgs),
        (&flow("wf-q", "third", &["a", "A"]), vec![lib_role("third", "T")], ErrorCode::InvalidArgs),
        (&same_name, vec![lib_role("third", "T")], ErrorCode::Exists),
    ] {
        assert_eq!(put(&r, w, roles, None).unwrap_err().code, code, "{w:?}");
        assert_eq!((has_role(&r, "third"), has_role(&r, "extra"), there(&r, "wf-q")), (None, None, None));
    }
}

#[test]
fn a_put_with_the_role_of_a_terminated_agent_writes_nothing() {
    let r = rig("put-terminated");
    r.t.role_save(&lib_role("old-role", "Old")).unwrap();
    let draft: AgentDefSave = serde_json::from_value(json!({ "role": "old-role", "version": 0, "limits": { "runtime": "claude" } })).unwrap();
    let def = r.t.agent_def_save(&draft, &r.desk).unwrap();
    r.t.agent_def_move(&AgentDefMove { role: "old-role".into(), version: def.version, to: AgentState::Terminated }, &r.desk).unwrap();
    let w = flow("wf-t", "old-role", &[]);
    for gone in [false, true] {
        if gone {
            r.t.role_delete_by("old-role", Some(&r.desk)).unwrap();
        }
        assert_eq!(put(&r, &w, vec![lib_role("old-role", "Again")], None).unwrap_err().code, ErrorCode::InvalidArgs, "{gone}");
        assert_eq!((there(&r, "wf-t"), has_role(&r, "old-role").is_none()), (None, gone));
    }
}

#[test]
fn a_required_check_that_goes_away_is_recorded_without_its_name() {
    let r = rig("checks-removed");
    one(&r);
    // no save takes a stage with checks yet, so one is written as a later host would
    let checked = flow("wf-c", "kept", &["test", "lint"]);
    let plain = flow("wf-c", "kept", &[]);
    let store = || r.t.store.wf_apply(&[lib_role("kept", "K")], std::slice::from_ref(&checked)).unwrap();
    let rows = || r.t.store.audit_rows().unwrap().into_iter().filter(|x| x.kind == "workflow.checks_removed").collect::<Vec<_>>();
    store();
    r.t.workflow_save_by(&plain, Some(&r.desk)).unwrap();
    let row = rows().remove(0);
    assert_eq!((row.target_kind.as_str(), row.target_id.as_str(), row.outcome.as_deref()), ("workflow", "wf-c", Some("2")));
    assert!(row.decider_id.is_some() && row.from_state.is_some() && row.to_state.is_some() && row.from_state != row.to_state);
    assert!(!format!("{row:?}").contains("lint"), "{row:?}");
    // none taken away: no row
    r.t.workflow_save_by(&plain, Some(&r.desk)).unwrap();
    r.t.workflow_delete_by("wf-c", Some(&r.desk)).unwrap();
    assert_eq!(rows().len(), 1);
    store();
    put(&r, &plain, vec![], Some(&checked)).unwrap();
    assert_eq!(rows().len(), 2);
    store();
    r.t.workflow_delete_by("wf-c", Some(&r.desk)).unwrap();
    let row = rows().remove(2);
    assert_eq!((row.outcome.as_deref(), row.to_state), (Some("2"), None));

    // a row that cannot be written takes the change with it
    store();
    sql(&r, "CREATE TRIGGER no_row BEFORE INSERT ON audit_log WHEN NEW.kind = 'workflow.checks_removed' BEGIN SELECT RAISE(ABORT, 'no'); END");
    let before = rows().len();
    assert!(r.t.workflow_save_by(&plain, Some(&r.desk)).is_err());
    assert!(r.t.workflow_delete_by("wf-c", Some(&r.desk)).is_err());
    assert_eq!((there(&r, "wf-c"), rows().len()), (Some(checked.clone()), before));
    sql(&r, "DROP TRIGGER no_row");

    // with a key that cannot be used, what takes a check away is refused and nothing changes
    store();
    // a host that starts with the store locked has no key from before
    crate::host::tasks::engine_tests::host_ended(&r.t);
    let log = EventLog::open(&r.d.join("events-locked"), 1).unwrap();
    let next = Tasks::new(Store::open(&r.d).unwrap(), log, Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
    let locked = MemKeys::new();
    locked.answer(KeyMode::Locked);
    next.audit_source_for_tests(KeySource::Mem(locked));
    assert!(next.workflow_save_by(&plain, Some(&r.desk)).is_err());
    assert!(next.workflow_delete_by("wf-c", Some(&r.desk)).is_err());
    assert_eq!((there(&r, "wf-c"), rows().len()), (Some(checked.clone()), before));
    // what takes no check away asks for no key
    next.workflow_save_by(&flow("wf-d", "kept", &[]), Some(&r.desk)).unwrap();
}

#[test]
fn an_answer_for_a_folder_the_list_does_not_apply_to_is_the_same_right_after() {
    let r = rig("unmet-outside");
    one(&r);
    // a worktree of the approved repo outside the workspaces folder
    let outside = r.d.join("outside");
    git(Path::new(&r.repo), &["worktree", "add", "-q", "-b", "side", outside.to_str().unwrap()]);
    let u = r.t.checks_unmet(outside.to_str().unwrap(), Some(&r.repo), None).unwrap();
    assert_eq!(u.unmet.len(), 1);
    assert!(r.t.checks_same(&u).unwrap());
    sql(&r, "DELETE FROM check_lists");
    assert!(!r.t.checks_same(&u).unwrap());
}

#[test]
fn a_desktop_key_taken_away_during_the_key_wait_saves_puts_and_deletes_no_workflow() {
    // each write drops a required check, so each waits for the key store
    let checked = flow("wf-c", "kept", &["test"]);
    let plain = flow("wf-c", "kept", &[]);
    for (i, what) in ["save", "put", "delete"].into_iter().enumerate() {
        let r = rig(&format!("key-gone-{i}"));
        r.t.store.wf_apply(&[lib_role("kept", "kept")], std::slice::from_ref(&checked)).unwrap();
        let keys = MemKeys::new();
        keys.answer(KeyMode::Held);
        r.t.audit_source_for_tests(KeySource::Mem(keys.clone()));
        let (t, w, seen) = (r.t.clone(), plain.clone(), checked.clone());
        let public = crate::host_proto::proof::DesktopKey::load(&r.d, "local").unwrap().unwrap().public();
        let desk = ItemDecider::from_proven_key(&public);
        let write = std::thread::spawn(move || match what {
            "save" => t.workflow_save_by(&w, Some(&desk)).map(drop),
            "put" => t.workflow_put(&WorkflowPut { workflow: w, roles: vec![], seen: Some(seen) }, Some(&desk)).map(drop),
            _ => t.workflow_delete_by("wf-c", Some(&desk)),
        });
        while keys.calls().is_empty() {
            assert!(!write.is_finished(), "{what}: no wait for the key store");
            std::thread::yield_now();
        }
        // a second Desktop is accepted (the last one cannot be removed), then this one is removed
        let other = crate::host_proto::proof::DesktopKey::ensure(&r.d.join("other-desktop"), "local").unwrap();
        let nonce = crate::host_proto::proof::new_nonce().unwrap();
        let proof = crate::host_proto::DesktopProve { public_key: other.public(), signature: other.sign(&nonce), label: "other".into() };
        crate::host::desktops::prove(&r.d, &nonce, &proof).unwrap();
        crate::host::desktops::accept(&r.d, &other.public()).unwrap();
        crate::host::desktops::remove(&r.d, &public).unwrap();
        keys.answer(KeyMode::Usable);
        assert_eq!(write.join().unwrap().unwrap_err().code, ErrorCode::Forbidden, "{what}");
        assert_eq!(there(&r, "wf-c"), Some(checked.clone()), "{what}");
    }
}

#[test]
fn a_workflow_this_host_cannot_read_goes_with_a_row_and_a_store_that_cannot_be_read_deletes_nothing() {
    let r = rig("checks-unreadable");
    r.t.store.wf_apply(&[lib_role("kept", "kept")], &[flow("wf-c", "kept", &[])]).unwrap();
    let count = || r.t.store.conn_for_tests().query_row("SELECT COUNT(*) FROM wf_workflows", [], |x| x.get::<_, i64>(0)).unwrap();
    let rows = || r.t.store.audit_rows().unwrap().into_iter().filter(|x| x.kind == "workflow.checks_removed").collect::<Vec<_>>();
    let had = count();
    // a column that is no text: the read fails
    sql(&r, "UPDATE wf_workflows SET json = X'ff00' WHERE id = 'wf-c'");
    assert!(r.t.workflow_delete_by("wf-c", Some(&r.desk)).is_err());
    assert_eq!((count(), rows().len()), (had, 0));
    // a text of a later host: there, its checks unknown
    sql(&r, r#"UPDATE wf_workflows SET json = '{"later":1}' WHERE id = 'wf-c'"#);
    r.t.workflow_delete_by("wf-c", Some(&r.desk)).unwrap();
    let row = rows().remove(0);
    assert_eq!((row.outcome.as_deref(), row.from_state.is_some(), row.to_state, count()), (Some("unreadable"), true, None, had - 1));
}

#[test]
fn a_folder_that_leads_off_this_machine_is_no_local_folder() {
    let here = std::env::temp_dir();
    let here = here.to_str().unwrap();
    assert_eq!(local_folder(here, |p| p.into()).as_deref(), Some(here));
    for led in [r"\\server\share\repo", "//server/share/repo", r"Volume{0}\repo"] {
        assert_eq!(local_folder(here, |_| led.into()), None, "{led}");
    }
    assert_eq!(local_folder("//server/share/repo", |_| here.into()), None);
}

#[test]
fn a_path_that_is_no_full_local_one_is_never_read_and_nothing_passes_there() {
    let r = rig("unmet-path");
    one(&r);
    for path in ["relative/repo", "//server/share/repo", ""] {
        let listed = r.t.checks_unmet(path, Some(&r.repo), None).unwrap();
        assert_eq!(listed.unmet, [CheckUnmet { name: String::new(), state: "stale".into() }], "{path:?}");
        assert!(r.t.checks_same(&listed).unwrap());
        let named = r.t.checks_unmet(path, Some(&r.repo), Some(&["test".to_string()])).unwrap();
        assert_eq!(named.unmet, [CheckUnmet { name: "test".into(), state: "never".into() }], "{path:?}");
    }
    assert_eq!(r.t.check_work.measures.load(Ordering::SeqCst), 0);
}

#[test]
fn a_stages_name_that_differs_in_case_only_is_never_run() {
    let r = rig("unmet-case");
    one(&r);
    press(&r);
    all(&r);
    let of = |name: &str| r.t.checks_unmet(&r.repo, None, Some(&[name.to_string()])).unwrap().unmet;
    assert_eq!(of("test"), []);
    assert_eq!(of("Test"), [CheckUnmet { name: "Test".into(), state: "never".into() }]);
}

/// 14.1: what cannot be measured never passes.
#[test]
fn a_passed_result_in_a_folder_whose_content_cannot_be_measured_is_stale() {
    let r = rig("unmet-unmeasured");
    one(&r);
    press(&r);
    all(&r);
    assert!(r.t.checks_unmet(&r.repo, None, None).unwrap().unmet.is_empty());
    // a repo of its own inside the folder
    let inner = Path::new(&r.repo).join("inner");
    std::fs::create_dir_all(&inner).unwrap();
    git(&inner, &["init", "-q"]);
    assert_eq!(r.t.checks_unmet(&r.repo, None, None).unwrap().unmet, [CheckUnmet { name: "test".into(), state: "stale".into() }]);
}

/// 14.5: a worktree that stops being one, with a required check "Đạt": refused as old; with no result, as never run.
#[test]
fn a_worktree_whose_git_is_removed_or_replaced_after_a_pass_does_not_pass() {
    let r = rig("unmet-git-gone");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], None);
    let spaces = r.d.join("spaces");
    std::fs::write(r.d.join("config.json"), json!({ "worktreeRoot": spaces }).to_string()).unwrap();
    let at = spaces.join("repo").join("wt");
    git(Path::new(&r.repo), &["worktree", "add", "-q", "-b", "wt", at.to_str().unwrap()]);
    let wt = resolved(at.to_str().unwrap());
    press_in(&r, &wt, Some(&["test"])).unwrap();
    all(&r);
    let of = || r.t.checks_unmet(&wt, Some(&r.repo), None).unwrap().unmet.into_iter().map(|u| (u.name, u.state)).collect::<Vec<_>>();
    assert_eq!(of(), pairs(&[("lint", "never")]));
    std::fs::remove_file(at.join(".git")).unwrap();
    assert_eq!(of(), pairs(&[("test", "stale"), ("lint", "never")]));
    git(&at, &["init", "-q", "-b", "main"]);
    git(&at, &["add", "-A"]);
    git(&at, &["commit", "-q", "-m", "same files"]);
    assert_eq!(of(), pairs(&[("test", "stale"), ("lint", "never")]));
}

/// Names that differ by an emoji's joiner or selector only look the same, so they are the same.
#[test]
fn names_that_differ_by_a_joiner_or_a_selector_only_are_one_name() {
    let r = rig("names-look-alike");
    r.t.store.wf_apply(&[lib_role("kept", "kept")], &[]).unwrap();
    let named = |id: &str, name: &str| Workflow { name: name.into(), ..flow(id, "kept", &[]) };
    let pairs = [("\u{1f680} Ship", "\u{1f680}\u{fe0f} ship"), ("\u{1f468}\u{200d}\u{1f4bb}", "\u{1f468}\u{1f4bb}"), ("\u{2764}\u{fe0e}", "\u{2764}")];
    // a Framework comes into a host that has no workflow yet
    for (first, second) in pairs {
        let both = FrameworkImport { roles: vec![], workflows: vec![named("wf-a", first), named("wf-b", second)] };
        assert_eq!(r.t.framework_import(&both).unwrap_err().code, ErrorCode::InvalidArgs, "{second:?}");
    }
    for (i, (first, second)) in pairs.into_iter().enumerate() {
        r.t.workflow_save(&named(&format!("wf-{i}"), first)).unwrap();
        assert_eq!(r.t.workflow_save(&named("wf-other", second)).unwrap_err().code, ErrorCode::Exists, "{second:?}");
        let got = r.t.workflow_import(&WorkflowBundle { version: SCHEMA_VERSION, workflow: named("wf-in", second), roles: vec![] }).unwrap();
        assert_eq!(got.name, format!("{second} (2)"), "an import takes a number");
        r.t.workflow_delete(&got.id).unwrap();
    }
}

/// What the rig's machine reads as from now on.
fn fence(r: &Rig, can: bool) {
    reading_for_tests(&r.d, Some((!can).then_some("bubblewrap")), false);
}

fn settings(r: &Rig, only_fenced: bool, allow_unfenced: bool) {
    sandbox::set(&r.d, &SandboxSet { off: false, domains: vec![], only_fenced, allow_unfenced, env_extra: None, read_extra: None }).unwrap();
}

/// Makes a pressed row one that `by` asked, pressed or not; `preparing`: the list's preparing command instead of its check.
fn counts_for(r: &Rig, id: &str, by: &str, pressed: bool, preparing: bool) {
    let prepare = if preparing { ", name = '', command = 'npm ci'" } else { "" };
    sql(r, &format!("UPDATE check_runs SET by = '{by}', pressed = {}{prepare} WHERE id = '{id}'", i32::from(pressed)));
}

#[test]
fn before_a_list_approved_as_fenced_goes_unfenced_the_machine_is_looked_at_again() {
    let r = rig("look-again");
    one(&r);
    // the kept answer says there is no fence, and a new look finds one
    fence(&r, false);
    sandbox::next_probe_for_tests(&r.d, None);
    let id = press(&r).id;
    r.t.checks_pass();
    assert_eq!(row(&r, &id).state, "passed");
    // a new look that finds none either: the press goes without a fence
    fence(&r, false);
    let id = press(&r).id;
    r.t.checks_pass();
    assert_eq!(row(&r, &id).state, "passed");
    let fenced: Vec<bool> = r.calls.lock().unwrap().iter().map(|c| c.fenced).collect();
    assert_eq!((fenced, sandbox::probes_for_tests(&r.d)), (vec![true, false], 2));
}

#[test]
fn the_machine_is_looked_at_once_for_the_rows_that_wait_in_one_pass() {
    let r = rig("look-once");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], None);
    // both rows wait for the folder, and the kept answer says there is no fence
    going(&r);
    press_in(&r, &r.repo, None).unwrap();
    fence(&r, false);
    let before = sandbox::probes_for_tests(&r.d);
    r.t.checks_pass();
    let waiting = r.t.store.check_runs_open().unwrap().iter().filter(|row| row.state == "waiting").count();
    assert_eq!((waiting, ran(&r).len(), sandbox::probes_for_tests(&r.d) - before), (2, 0, 1));
}

#[test]
fn a_check_and_a_preparing_command_start_by_who_they_count_for_and_what_the_host_can_fence() {
    const NOBODY_PRESSED: &str = "Máy này không rào được lệnh kiểm tra, và chưa có ai bấm chạy. Bấm “Chạy lại” để chạy không rào.";
    // (the list was approved on a host that fenced, by, pressed, the allow switch, the host that cannot fence starts it)
    let cells = [
        (true, "desktop", true, false, true),
        (false, "desktop", true, false, true),
        (true, "desktop", false, false, false),
        (true, "plan:1", false, true, false),
        (false, "desktop", false, false, true),
        (false, "plan:1", false, false, true),
        (true, "rule:1", false, true, false),
        (true, "restart:desktop", false, true, false),
        (false, "rule:1", false, false, false),
        (false, "rule:1", false, true, true),
        (false, "restart:desktop", false, false, false),
        (false, "restart:desktop", false, true, true),
        (false, "", false, false, false),
        (false, "", false, true, true),
    ];
    for preparing in [false, true] {
        let mut r = rig(&format!("table-{preparing}"));
        let main = r.repo.clone();
        // the preparing command's turn runs in a worktree: in the repo's own folder it waits for a press
        if preparing {
            beside(&mut r);
        }
        let folder = std::mem::replace(&mut r.repo, main);
        for (n, (fenced_list, by, pressed, allow, starts)) in cells.into_iter().enumerate() {
            for only_fenced in [false, true] {
                let cell = format!("cell {n}, preparing {preparing}, only fenced {only_fenced}");
                fence(&r, fenced_list);
                approve(&r, vec![check("test", "npm test")], preparing.then_some("npm ci"));
                let id = press_in(&r, &folder, None).unwrap().remove(0).id;
                counts_for(&r, &id, by, pressed, preparing);
                fence(&r, false);
                settings(&r, only_fenced, allow);
                r.calls.lock().unwrap().clear();
                r.t.checks_pass();
                let got = row(&r, &id);
                if starts && !only_fenced {
                    assert_eq!((got.state.as_str(), got.fenced, ran(&r).len()), ("passed", Some(false), 1), "{cell}");
                } else {
                    assert_eq!((got.state.as_str(), got.reason.as_deref(), ran(&r).len()), ("refused", Some("fence"), 0), "{cell}");
                }
                if !preparing {
                    let message = last(&r).message;
                    match (starts, only_fenced) {
                        (false, false) if by.starts_with("restart:") => assert_eq!(message.as_deref(), Some("App đã khởi động lại khi kiểm tra đang chờ. Bấm “Chạy lại” để chạy không rào."), "{cell}"),
                        (false, false) => assert_eq!(message.as_deref(), Some(NOBODY_PRESSED), "{cell}"),
                        (_, true) => assert!(message.as_deref().is_some_and(|m| m != NOBODY_PRESSED), "{cell}: the owner's switch says so itself"),
                        _ => {}
                    }
                }
            }
        }
    }
}

#[test]
fn turning_the_fence_off_starts_nothing_unfenced_that_nobody_pressed_for() {
    for pressed in [false, true] {
        let r = rig(&format!("switched-off-{pressed}"));
        one(&r);
        let id = press(&r).id;
        counts_for(&r, &id, "desktop", pressed, false);
        let off = SandboxSet { off: true, domains: vec![], only_fenced: false, allow_unfenced: true, env_extra: None, read_extra: None };
        sandbox::set(&r.d, &off).unwrap();
        r.t.checks_pass();
        let got = row(&r, &id);
        let want = if pressed { ("passed", None, 1) } else { ("refused", Some("fence"), 0) };
        assert_eq!((got.state.as_str(), got.reason.as_deref(), ran(&r).len()), want, "pressed {pressed}");
    }
}

#[test]
fn a_check_nobody_pressed_asks_for_no_preparing_command_where_it_may_not_start() {
    let r = rig("no-prepare");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    let id = press(&r).id;
    counts_for(&r, &id, "desktop", false, false);
    fence(&r, false);
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).reason.as_deref()), ("refused", Some("fence")), "not `prepare`");
    assert_eq!((r.t.store.check_runs_of(&r.repo).unwrap().len(), ran(&r).len()), (1, 0));
}

#[test]
fn the_stop_for_automatic_work_is_asked_as_a_check_starts() {
    let stop = |r: &Rig| r.t.store.set_stopped_for_tests(true);
    let held = |r: &Rig, id: &str| {
        let got = row(r, id);
        (got.state, got.reason, ran(r).len())
    };
    let stopped = || ("stopped".to_string(), Some("stop".to_string()), 0);

    let r = rig("stopped");
    one(&r);
    let id = press(&r).id;
    counts_for(&r, &id, "rule:1", false, false);
    stop(&r);
    r.t.checks_pass();
    assert_eq!(held(&r, &id), stopped());
    assert_eq!(said(&last(&r)), ("stopped", Some("stop"), None));
    for by in ["desktop", "plan:1"] {
        let id = press(&r).id;
        counts_for(&r, &id, by, false, false);
        r.t.checks_pass();
        assert_eq!(row(&r, &id).state, "passed", "{by} is by hand");
    }

    // it lands after every look ahead of the start: no process is made
    let r = rig("stopped-late");
    one(&r);
    let id = press(&r).id;
    counts_for(&r, &id, "rule:1", false, false);
    at(&r, "measured", |t| t.store.set_stopped_for_tests(true));
    r.t.checks_pass();
    assert_eq!(held(&r, &id), stopped());

    // and so does a press: who the row counts for is read at the start, not before it
    let r = rig("pressed-late");
    one(&r);
    let id = press(&r).id;
    counts_for(&r, &id, "rule:1", false, false);
    let (repo, desk) = (r.repo.clone(), test_desktop(&r.d));
    at(&r, "measured", move |t| {
        t.check_run(&CheckRunArgs { folder: repo, ..Default::default() }, &desk).unwrap();
        t.store.set_stopped_for_tests(true);
    });
    r.t.checks_pass();
    assert_eq!(row(&r, &id).state, "passed");
}

#[test]
fn a_preparing_command_the_stop_ended_refuses_no_check_by_its_end() {
    let mut r = rig("stopped-prepare");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    beside(&mut r);
    let id = press(&r).id;
    counts_for(&r, &id, "rule:1", false, false);
    at(&r, "measured", |t| t.store.set_stopped_for_tests(true));
    r.t.checks_pass();
    let rows = r.t.store.check_runs_of(&r.repo).unwrap();
    let got: Vec<_> = rows.iter().map(|r| (r.name.as_str(), r.state.as_str(), r.reason.as_deref())).collect();
    assert_eq!((got, ran(&r).len()), (vec![("", "stopped", Some("stop")), ("test", "stopped", Some("stop"))], 0), "newest first; the check says the stop, not the preparation");
}

#[test]
fn a_press_counts_only_for_the_list_it_was_made_under() {
    const NOBODY_PRESSED: &str = "This machine cannot fence check commands, and nobody has pressed to run it. Press “Run again” to run it without the fence.";
    for preparing in [None, Some("npm ci")] {
        let r = rig(&format!("press-old-{}", preparing.is_some()));
        approve(&r, vec![check("test", "npm test")], preparing);
        let names: &[&str] = if preparing.is_some() { &["", "test"] } else { &["test"] };
        let id = press_in(&r, &r.repo, Some(names)).unwrap().pop().unwrap().id;
        // the same command under another approval, and the host then loses its fence
        approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], preparing);
        fence(&r, false);
        r.t.checks_pass();
        let reason = if preparing.is_some() { "prepare" } else { "fence" };
        assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).reason.as_deref(), ran(&r).len()), ("refused", Some(reason), 0));
        if preparing.is_none() {
            let got = crate::lang::as_if("en", || r.t.check_results(&CheckResultsArgs { folder: r.repo.clone() }, &r.desk)).unwrap();
            assert_eq!(got.checks[0].run.as_ref().unwrap().message.as_deref(), Some(NOBODY_PRESSED), "and it says nobody pressed for it");
        }
    }
}

#[test]
fn a_press_carries_a_waiting_automatic_check_and_its_preparing_command_through_a_stop() {
    let r = rig("carried");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    press_in(&r, &r.repo, Some(&["", "test"])).unwrap();
    sql(&r, "UPDATE check_runs SET by = 'rule:1', pressed = 0");
    press(&r);
    r.t.store.set_stopped_for_tests(true);
    r.t.checks_pass();
    assert_eq!(ran(&r), ["npm ci", "npm test"]);
    let rows = r.t.store.check_runs_of(&r.repo).unwrap();
    let mut got: Vec<_> = rows.iter().map(|row| (row.name.as_str(), row.state.as_str())).collect();
    got.sort_unstable();
    assert_eq!(got, [("", "passed"), ("test", "passed")], "the two that waited, and no other");
}

#[test]
fn a_stop_that_cannot_be_read_at_the_start_leaves_an_automatic_check_waiting() {
    for (by, runs) in [("rule:1", false), ("desktop", true)] {
        let r = rig(&format!("stop-unread-{runs}"));
        one(&r);
        let id = press(&r).id;
        counts_for(&r, &id, by, false, false);
        // the look at the fence needs the same table, so it goes only after that look
        at(&r, "measured", |t| t.store.conn_for_tests().execute_batch("ALTER TABLE host_guard RENAME TO away").unwrap());
        let sleeps = r.t.checks_pass();
        if runs {
            assert_eq!((row(&r, &id).state.as_str(), ran(&r).len()), ("passed", 1), "by hand, the stop is not read");
        } else {
            assert_eq!((row(&r, &id).state.as_str(), ran(&r).len(), sleeps), ("waiting", 0, Some(LOOK_AGAIN)));
        }
    }
}

/// An adapter with something of an earlier host still there until the flag is set, and how often it was asked.
struct Stays(Arc<AtomicBool>, Arc<std::sync::atomic::AtomicUsize>);

impl RuntimeAdapter for Stays {
    fn kind(&self) -> &'static str {
        "stays"
    }

    fn caps(&self) -> AdapterCaps {
        AdapterCaps { modes: vec![], resume: false, structured_usage: false, permission_rules: false, transcript: false }
    }

    fn start(&self, _: RunRequest, _: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
        Err(RuntimeError::Invalid("it starts nothing".into()))
    }

    fn left_behind(&self) -> bool {
        self.1.fetch_add(1, Ordering::SeqCst);
        !self.0.load(Ordering::SeqCst)
    }
}

#[test]
fn what_an_earlier_host_left_of_an_agent_or_of_a_check_holds_every_waiting_check() {
    let (gone, asked) = (Arc::new(AtomicBool::new(false)), Arc::new(std::sync::atomic::AtomicUsize::new(0)));
    let mut registry = Registry::new();
    registry.register(Arc::new(Stays(gone.clone(), asked.clone())));
    let r = rig_over("agents-left", Ok(()), registry);
    one(&r);
    let id = press(&r).id;
    assert_eq!(r.t.checks_pass(), Some(LOOK_AGAIN), "looked at again in 10 s");
    assert_eq!((row(&r, &id).state.as_str(), ran(&r).len()), ("waiting", 0), "a pressed one too");
    assert_eq!(last(&r).waits_for.as_deref(), Some("run"));
    // nothing waits: what is left is still looked at
    r.t.check_stop(&IdRef { id }, &r.desk).unwrap();
    let before = asked.load(Ordering::SeqCst);
    assert_eq!(r.t.checks_pass(), Some(LOOK_AGAIN));
    assert!(asked.load(Ordering::SeqCst) > before);

    // of a check as well: the agents are asked while it holds, and each holds by itself
    let checks = Arc::new(AtomicBool::new(false));
    *r.t.check_work.held.lock().unwrap() = Some(Held { left: Left::stand_in(checks.clone()), row: None });
    let id = press(&r).id;
    let before = asked.load(Ordering::SeqCst);
    r.t.checks_pass();
    assert!(asked.load(Ordering::SeqCst) > before);
    gone.store(true, Ordering::SeqCst);
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), ran(&r).len()), ("waiting", 0), "the check's processes hold it still");
    checks.store(true, Ordering::SeqCst);
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), ran(&r).len()), ("passed", 1), "and then it starts with no press");
}

#[test]
fn after_a_restart_what_waited_starts_only_as_work_that_nobody_started_by_hand() {
    let r = rig("restarted");
    one(&r);
    let id = press(&r).id;
    r.t.checks_take_over();
    r.t.checks_take_over();
    assert_eq!((row(&r, &id).by.as_str(), row(&r, &id).pressed), ("restart:desktop", false), "once, however often");
    r.t.store.set_stopped_for_tests(true);
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).reason.as_deref(), ran(&r).len()), ("stopped", Some("stop"), 0));
    r.t.store.set_stopped_for_tests(false);

    // the fence switched off, with the allow switch on: what was pressed before the restart is not started
    let id = press(&r).id;
    r.t.checks_take_over();
    let off = SandboxSet { off: true, domains: vec![], only_fenced: false, allow_unfenced: true, env_extra: None, read_extra: None };
    sandbox::set(&r.d, &off).unwrap();
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).reason.as_deref(), ran(&r).len()), ("refused", Some("fence"), 0));
    // a press after the restart is a press
    let id = press(&r).id;
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).fenced, ran(&r).len()), ("passed", Some(false), 1));
}

#[test]
fn a_row_whose_list_went_or_changed_while_the_host_was_down_starts_nothing() {
    for (what, reason) in [("removed", "gone"), ("replaced", "gone"), ("voided", "approval")] {
        let r = rig(&format!("down-{what}"));
        one(&r);
        let id = press(&r).id;
        r.t.checks_take_over();
        match what {
            "removed" => approve(&r, vec![], None),
            "replaced" => approve(&r, vec![check("test", "npm run other")], None),
            _ => sql(&r, "UPDATE check_lists SET approved_hash = NULL"),
        }
        r.t.checks_pass();
        assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).reason.as_deref(), ran(&r).len()), ("refused", Some(reason), 0), "{what}");
    }
}

#[test]
fn a_refusal_for_the_fence_says_whether_it_was_turned_off_or_the_app_started_again() {
    let r = rig("fence-said");
    one(&r);
    let said = |id: &str, vi: &str, en: &str| {
        for (language, sentence) in [("vi", vi), ("en", en)] {
            let args = CheckResultsArgs { folder: r.repo.clone() };
            let got = crate::lang::as_if(language, || r.t.check_results(&args, &r.desk)).unwrap().checks.remove(0).run.unwrap();
            assert_eq!((got.id.as_str(), got.reason.as_deref(), got.message.as_deref()), (id, Some("fence"), Some(sentence)));
        }
    };
    let off = ("Máy này đang tắt hàng rào nên lệnh kiểm tra không chạy. Bật hàng rào rồi chạy lại.", "The fence is turned off on this machine, so the check command is not run. Turn the fence on, then run again.");
    let restarted = ("App đã khởi động lại khi kiểm tra đang chờ. Bấm chạy lại để tiếp tục.", "The app restarted while the check was waiting. Press run again to continue.");
    let unfenced = ("App đã khởi động lại khi kiểm tra đang chờ. Bấm “Chạy lại” để chạy không rào.", "The app restarted while the check was waiting. Press “Run again” to run it without the fence.");
    let nobody = ("Máy này không rào được lệnh kiểm tra, và chưa có ai bấm chạy. Bấm “Chạy lại” để chạy không rào.", "This machine cannot fence check commands, and nobody has pressed to run it. Press “Run again” to run it without the fence.");
    let set = |off: bool, only_fenced: bool| {
        let cfg = SandboxSet { off, domains: vec![], only_fenced, allow_unfenced: false, env_extra: None, read_extra: None };
        sandbox::set(&r.d, &cfg).unwrap();
    };

    // nobody pressed for it and the fence is off
    let id = press(&r).id;
    counts_for(&r, &id, "rule:1", false, false);
    set(true, false);
    r.t.checks_pass();
    said(&id, off.0, off.1);

    // it waited across a restart and the fence is off too: the fence is said
    let id = press(&r).id;
    r.t.checks_take_over();
    r.t.checks_pass();
    said(&id, off.0, off.1);

    // fenced runs only: a press starts nothing, also for one that waited across a restart
    set(true, true);
    let id = press(&r).id;
    r.t.checks_pass();
    said(&id, off.0, off.1);
    let id = press(&r).id;
    r.t.checks_take_over();
    r.t.checks_pass();
    said(&id, off.0, off.1);

    // a machine with no fence at all has nothing to turn on: a press runs it unfenced, and the sentence says so
    set(true, false);
    fence(&r, false);
    said(&id, unfenced.0, unfenced.1);
    set(false, false);
    let id = press(&r).id;
    r.t.checks_take_over();
    r.t.checks_pass();
    said(&id, unfenced.0, unfenced.1);
    set(true, false);
    said(&id, unfenced.0, unfenced.1);
    // where it can be fenced again, only that the app started again
    set(false, false);
    fence(&r, true);
    said(&id, restarted.0, restarted.1);
    // one that nobody pressed for and that saw no restart
    fence(&r, false);
    let id = press(&r).id;
    counts_for(&r, &id, "rule:1", false, false);
    r.t.checks_pass();
    set(true, false);
    said(&id, nobody.0, nobody.1);
    assert!(ran(&r).is_empty());
}

#[test]
fn a_run_that_started_and_could_not_be_fenced_never_reads_as_one_nobody_pressed_for() {
    let r = rig("no-fence-pressed");
    one(&r);
    next(&r, ends(Ended::NoFence("x".into()), ""));
    press(&r);
    r.t.checks_pass();
    // the list is approved again, on a host that cannot fence: the press was not for this approval
    fence(&r, false);
    approve(&r, vec![check("test", "npm test")], None);
    let got = crate::lang::as_if("en", || r.t.check_results(&CheckResultsArgs { folder: r.repo.clone() }, &r.desk)).unwrap().checks.remove(0).run.unwrap();
    assert_eq!((got.reason.as_deref(), got.message.as_deref()), (Some("fence"), Some("The fence could not be built, so the command was not run.")));
}

fn stop_all(t: &Tasks) -> crate::host_proto::msg::AutomaticStopOk {
    t.automatic_stop_and_wait(&Stopper::Desktop).unwrap()
}

/// The rows of a folder as `(name, state, reason)`, by name.
fn states(t: &Tasks, folder: &str) -> Vec<(String, String, Option<String>)> {
    let mut rows: Vec<_> = t.store.check_runs_of(folder).unwrap().into_iter().map(|r| (r.name, r.state, r.reason)).collect();
    rows.sort();
    rows
}

fn at_state(name: &str, state: &str, reason: Option<&str>) -> (String, String, Option<String>) {
    (name.into(), state.into(), reason.map(String::from))
}

/// Refuses every write of `stopped` until `drop_trigger`.
fn no_row_can_be_stopped(r: &Rig) {
    sql(r, "CREATE TRIGGER no_stop BEFORE UPDATE OF state ON check_runs WHEN new.state = 'stopped' BEGIN SELECT RAISE(ABORT, 'no'); END");
}

#[test]
fn the_stop_for_automatic_work_ends_what_waits_by_no_hand_and_leaves_the_rest() {
    let r = rig("stop-all");
    approve(&r, ["test", "lint", "build", "e2e"].map(|n| check(n, "npm test")).into(), None);
    press_in(&r, &r.repo, None).unwrap();
    for (name, by, pressed) in [("test", "rule:1", 0), ("lint", "restart:desktop", 0), ("e2e", "plan:1", 0)] {
        sql(&r, &format!("UPDATE check_runs SET by = '{by}', pressed = {pressed} WHERE name = '{name}'"));
    }
    stop_all(&r.t);
    let want = [at_state("build", "waiting", None), at_state("e2e", "waiting", None), at_state("lint", "stopped", Some("stop")), at_state("test", "stopped", Some("stop"))];
    assert_eq!(states(&r.t, &r.repo), want);
    assert_eq!(r.log.tail(0, 100).into_iter().filter(|e| e["type"] == "check.ended").count(), 2, "each that the stop ended is told");
    r.t.checks_pass();
    assert_eq!(ran(&r).len(), 2, "what is by hand goes on");
    // turning it off again asks nothing anew
    r.t.automatic_rearm("desktop").unwrap();
    r.t.checks_pass();
    assert_eq!(ran(&r).len(), 2);
}

#[test]
fn a_press_before_the_stop_keeps_a_waiting_check_and_its_preparing_command_going() {
    let r = rig("stop-pressed");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    let id = press(&r).id;
    counts_for(&r, &id, "rule:1", false, false);
    press(&r);
    stop_all(&r.t);
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), ran(&r)), ("passed", vec!["npm ci".to_string(), "npm test".to_string()]));
}

#[test]
fn a_running_check_by_no_hand_is_told_to_stop_and_one_by_hand_is_not() {
    for (by, ends) in [("rule:1", true), ("desktop", false), ("plan:1", false)] {
        let r = rig(&format!("stop-running-{}", &by[..4]));
        one(&r);
        let id = press(&r).id;
        counts_for(&r, &id, by, false, false);
        let t = r.t.clone();
        next(&r, Box::new(move |call, flag| {
            let answer = stop_all(&t);
            assert_eq!((flag.load(Ordering::SeqCst), answer.ending, answer.state.ended), (ends, u32::from(ends), u32::from(ends)), "counted in the sweep");
            let again = stop_all(&t);
            assert_eq!(again.state.ended, u32::from(ends), "and it counts once, however often the stop is asked");
            done(if ends { Ended::Stopped } else { Ended::Exited(Some(0)) }, call.fenced, b"")
        }));
        r.t.checks_pass();
        let want = if ends { ("stopped", Some("stop"), false) } else { ("passed", None, false) };
        let got = row(&r, &id);
        assert_eq!((got.state.as_str(), got.reason.as_deref(), got.stop_asked), want, "{by}");
    }
}

#[test]
fn a_running_preparing_command_a_check_by_hand_waits_on_is_not_stopped() {
    for waiter in [true, false] {
        let mut r = rig(&format!("stop-preparing-{waiter}"));
        approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], Some("npm ci"));
        beside(&mut r);
        press_in(&r, &r.repo, None).unwrap();
        sql(&r, "UPDATE check_runs SET by = 'rule:1', pressed = 0 WHERE name = 'test'");
        // one by hand under an approval that is gone: the preparing command is not made from it
        if waiter {
            sql(&r, "UPDATE check_runs SET approval = 'old' WHERE name = 'lint'");
        } else {
            sql(&r, "DELETE FROM check_runs WHERE name = 'lint'");
        }
        let t = r.t.clone();
        next(&r, Box::new(move |call, flag| {
            stop_all(&t);
            assert_eq!(flag.load(Ordering::SeqCst), !waiter);
            done(if waiter { Ended::Exited(Some(0)) } else { Ended::Stopped }, call.fenced, b"")
        }));
        r.t.checks_pass();
        let test = at_state("test", "stopped", Some("stop"));
        let want = if waiter { vec![at_state("", "passed", None), at_state("lint", "passed", None), test] } else { vec![at_state("", "stopped", Some("stop")), test] };
        assert_eq!(states(&r.t, &r.repo), want);
    }
}

#[test]
fn a_stop_whose_checks_cannot_be_written_is_done_all_the_same_and_what_it_left_does_not_start() {
    let r = rig("stop-unwritten");
    one(&r);
    let id = press(&r).id;
    counts_for(&r, &id, "rule:1", false, false);
    no_row_can_be_stopped(&r);
    assert!(stop_all(&r.t).state.stopped);
    assert_eq!(row(&r, &id).state, "waiting");
    r.t.checks_pass();
    assert!(ran(&r).is_empty());
    // the re-arm takes it in its own write, and stays refused while it cannot
    assert!(r.t.automatic_rearm("desktop").is_err());
    assert!(r.t.automatic_get().unwrap().stopped);
    sql(&r, "DROP TRIGGER no_stop");
    r.t.automatic_rearm("desktop").unwrap();
    assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).reason.as_deref()), ("stopped", Some("stop")));
}

#[test]
fn the_stop_is_not_lifted_while_a_check_by_no_hand_still_goes() {
    let r = rig("rearm-going");
    one(&r);
    let id = press(&r).id;
    counts_for(&r, &id, "rule:1", false, false);
    stop_all(&r.t);
    // one that reads `running` and that this worker does not hold, as with processes that are still there
    sql(&r, &format!("UPDATE check_runs SET state = 'running', reason = NULL, ended_at = NULL WHERE id = '{id}'"));
    let refused = crate::lang::as_if("vi", || r.t.automatic_rearm("desktop")).unwrap_err();
    assert!(refused.message.contains("còn 1 lần chạy hoặc kiểm tra chưa dừng được"), "{}", refused.message);
    // only its end is not written yet: it goes no more
    let unwritten = CheckRunRow { state: "stopped".into(), ..row(&r, &id) };
    r.t.check_work.unwritten.lock().unwrap().push(unwritten);
    r.t.automatic_rearm("desktop").unwrap();

    // one by hand holds nothing
    stop_all(&r.t);
    sql(&r, &format!("UPDATE check_runs SET by = 'desktop' WHERE id = '{id}'"));
    r.t.check_work.unwritten.lock().unwrap().clear();
    r.t.automatic_rearm("desktop").unwrap();
}

#[test]
fn a_check_pressed_after_the_stop_is_not_refused_by_the_preparing_command_the_stop_ends() {
    let mut r = rig("stop-then-press");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    beside(&mut r);
    let id = press(&r).id;
    counts_for(&r, &id, "rule:1", false, false);
    let (t, desk, repo) = (r.t.clone(), test_desktop(&r.d), r.repo.clone());
    next(&r, Box::new(move |call, flag| {
        stop_all(&t);
        assert!(flag.load(Ordering::SeqCst));
        // the preparing command is still on its way out as the owner presses
        t.check_run(&CheckRunArgs { folder: repo.clone(), ..Default::default() }, &desk).unwrap();
        done(Ended::Stopped, call.fenced, b"")
    }));
    r.t.checks_pass();
    assert_eq!((ran(&r), last(&r).state.as_str()), (vec!["npm ci".to_string(), "npm ci".to_string(), "npm test".to_string()], "passed"), "asked anew for the one by hand");
}

#[test]
fn a_stop_pressed_on_a_preparing_command_after_the_stop_for_all_still_refuses_what_waits() {
    let mut r = rig("stop-then-dung");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    beside(&mut r);
    let id = press(&r).id;
    counts_for(&r, &id, "rule:1", false, false);
    let (t, desk, repo) = (r.t.clone(), test_desktop(&r.d), r.repo.clone());
    next(&r, Box::new(move |call, _| {
        stop_all(&t);
        t.check_run(&CheckRunArgs { folder: repo.clone(), ..Default::default() }, &desk).unwrap();
        let prepare: String = t.store.conn_for_tests().query_row("SELECT id FROM check_runs WHERE name = '' AND state = 'running'", [], |r| r.get(0)).unwrap();
        t.check_stop(&IdRef { id: prepare }, &desk).unwrap();
        done(Ended::Stopped, call.fenced, b"")
    }));
    r.t.checks_pass();
    assert_eq!((ran(&r), last(&r).state.as_str(), last(&r).reason.as_deref()), (vec!["npm ci".to_string()], "refused", Some("prepare")));
}

/// A limit of one run at once, and a lần chạy going away from the repo.
fn one_place(r: &Rig) -> Execution {
    r.t.place_limit(Some(1), &r.desk).unwrap();
    let elsewhere = r.d.join("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    hang_in(&r.t, elsewhere.to_str().unwrap())
}

/// Whether a lần chạy asked now is turned away for a place; one that starts is ended again.
fn no_place(t: &Tasks, folder: &Path) -> bool {
    let task = t.create(&NewTask { title: "Next".into(), prompt: r#"[{"event":"hang"}]"#.into(), cwd: folder.to_str().unwrap().into(), repo: None, legacy: None, grant: None }).unwrap();
    match t.start(&ExecutionStart { task: task.id, runtime: Some("fake".into()), ..Default::default() }) {
        Ok(run) => {
            t.cancel_execution(&run.id).unwrap();
            false
        }
        Err(e) => {
            assert_eq!(e.code, ErrorCode::Exists, "{}", e.message);
            true
        }
    }
}

#[test]
fn a_check_waits_for_a_place_in_its_turn_and_counts_as_going_while_it_runs() {
    let r = rig("place");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    let going = one_place(&r);
    let id = press(&r).id;
    r.t.checks_pass();
    assert_eq!((ran(&r).len(), r.t.places.line_for_tests()), (0, vec![Of::Check]));
    let seen = r.t.place_list().unwrap();
    assert_eq!((seen.going, seen.waiting.len()), (1, 0), "a Desktop is told of no entry of a kind it does not know");
    assert!(r.t.check_results(&CheckResultsArgs { folder: r.repo.clone() }, &r.desk).unwrap().prepare.is_some_and(|p| p.waits_for.as_deref() == Some("place")));
    over(&r, &going);
    // the place is free, and the check asked for it first
    assert!(no_place(&r.t, &r.d));
    let (t, d) = (r.t.clone(), r.d.clone());
    next(&r, Box::new(move |call, _| {
        assert_eq!((t.store.places_going().unwrap(), t.store.headless_going().unwrap(), t.place_list().unwrap().going), (1, 0, 1), "the preparing command counts");
        assert!(no_place(&t, &d));
        done(Ended::Exited(Some(0)), call.fenced, b"")
    }));
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), ran(&r).len()), ("passed", 2), "a limit of one does not lock");
    assert_eq!((r.t.places.line_for_tests(), r.t.store.places_going().unwrap(), no_place(&r.t, &r.d)), (vec![], 0, false));
}

#[test]
fn the_next_check_keeps_its_turn_while_one_runs_and_holds_nobody_back() {
    let r = rig("place-next");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], None);
    r.t.place_limit(Some(2), &r.desk).unwrap();
    press_in(&r, &r.repo, None).unwrap();
    let (t, d) = (r.t.clone(), r.d.clone());
    next(&r, Box::new(move |call, _| {
        assert_eq!(t.places.line_for_tests(), vec![Of::Check]);
        assert!(!no_place(&t, &d), "a place is free, and the next check could not take it");
        done(Ended::Exited(Some(0)), call.fenced, b"")
    }));
    let t = r.t.clone();
    next(&r, Box::new(move |call, _| {
        assert_eq!(t.places.line_for_tests(), vec![], "none waits behind the last");
        done(Ended::Exited(Some(0)), call.fenced, b"")
    }));
    r.t.checks_pass();
    assert_eq!((ran(&r).len(), r.t.places.line_for_tests()), (2, vec![]));
}

#[test]
fn a_press_while_a_check_runs_takes_its_turn_before_what_asks_after_it() {
    let r = rig("place-press");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], None);
    r.t.place_limit(Some(1), &r.desk).unwrap();
    press_in(&r, &r.repo, Some(&["test"])).unwrap();
    let (t, d, repo, desk) = (r.t.clone(), r.d.clone(), r.repo.clone(), test_desktop(&r.d));
    next(&r, Box::new(move |call, _| {
        assert_eq!(t.places.line_for_tests(), vec![]);
        t.check_run(&CheckRunArgs { folder: repo.clone(), names: Some(vec!["lint".into()]), ..Default::default() }, &desk).unwrap();
        assert_eq!(t.places.line_for_tests(), vec![Of::Check]);
        // the second time the folder is measured from here is as the next one starts: the place is its own by then
        let (next, d) = (t.clone(), d.clone());
        *t.check_work.hook.lock().unwrap() = Some(("measured", Box::new(move || {
            let (t, d) = (next.clone(), d.clone());
            *next.check_work.hook.lock().unwrap() = Some(("measured", Box::new(move || assert!(no_place(&t, &d)))));
        })));
        done(Ended::Exited(Some(0)), call.fenced, b"")
    }));
    r.t.checks_pass();
    assert_eq!((ran(&r).len(), r.t.check_work.hook.lock().unwrap().is_none()), (2, true));
}

#[test]
fn a_check_that_waits_for_something_else_or_was_stopped_holds_no_place() {
    let r = rig("place-none");
    one(&r);
    r.t.place_limit(Some(1), &r.desk).unwrap();
    let here = hang_in(&r.t, &r.repo);
    press(&r);
    r.t.checks_pass();
    assert_eq!((last(&r).waits_for.as_deref(), r.t.places.line_for_tests()), (Some("run"), vec![]));
    over(&r, &here);

    let r = rig("place-stopped");
    one(&r);
    let going = one_place(&r);
    let id = press(&r).id;
    r.t.checks_pass();
    assert_eq!(r.t.places.line_for_tests(), vec![Of::Check]);
    r.t.check_stop(&IdRef { id }, &r.desk).unwrap();
    r.t.checks_pass();
    assert_eq!(r.t.places.line_for_tests(), vec![]);
    over(&r, &going);
}

#[test]
fn a_start_that_waited_before_a_check_was_asked_takes_the_place_first() {
    let r = rig("place-behind");
    one(&r);
    let going = one_place(&r);
    let task = r.t.create(&NewTask { title: "Earlier".into(), prompt: r#"[{"event":"hang"}]"#.into(), cwd: r.d.to_str().unwrap().into(), repo: None, legacy: None, grant: None }).unwrap();
    let asked = ExecutionStart { task: task.id, runtime: Some("fake".into()), can_wait: true, ..Default::default() };
    assert!(matches!(r.t.start_or_wait(&asked, Some(&r.desk)), Ok(Started::Waits { .. })));
    let id = press(&r).id;
    r.t.checks_pass();
    let held = r.t.places.hold_passes();
    over(&r, &going);
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), ran(&r).len()), ("waiting", 0), "the place is free, and not its own");
    drop(held);
    assert!((0..1000).any(|_| !r.t.store.executions_open().unwrap().is_empty() || { std::thread::sleep(Duration::from_millis(10)); false }));
    let run = r.t.store.executions_open().unwrap().remove(0);
    over(&r, &run);
    r.t.checks_pass();
    assert_eq!(row(&r, &id).state, "passed");
}

#[test]
fn a_check_takes_its_place_under_the_lock_a_run_takes_its_own_under() {
    let r = rig("place-lock");
    one(&r);
    r.t.place_limit(Some(1), &r.desk).unwrap();
    press(&r);
    let starting = r.t.starting.lock().unwrap();
    let (near, came) = std::sync::mpsc::channel();
    at(&r, "measured", move |_| near.send(()).unwrap());
    let t = r.t.clone();
    let worker = std::thread::spawn(move || {
        t.checks_pass();
    });
    // the last look before the start is done: with the lock free it would start at once
    came.recv_timeout(Duration::from_secs(30)).unwrap();
    std::thread::sleep(Duration::from_millis(500));
    assert!(ran(&r).is_empty());
    drop(starting);
    worker.join().unwrap();
    assert_eq!(ran(&r).len(), 1);
}

#[test]
fn a_higher_limit_starts_the_check_that_waits_for_a_place() {
    let r = rig("place-raised");
    one(&r);
    let going = one_place(&r);
    r.t.checks_start();
    let id = press(&r).id;
    let until = |want: &dyn Fn() -> bool| (0..1000).any(|_| want() || { std::thread::sleep(Duration::from_millis(10)); false });
    let in_line = || r.t.places.line_for_tests() == vec![Of::Check];
    assert!(until(&in_line));
    // stopped while it waited, by "Dừng" or by the stop for all: the worker is told, and its turn goes
    r.t.check_stop(&IdRef { id }, &r.desk).unwrap();
    assert!(until(&|| r.t.places.line_for_tests().is_empty()));
    let id = press(&r).id;
    counts_for(&r, &id, "rule:1", false, false);
    r.t.checks_wake();
    assert!(until(&in_line));
    stop_all(&r.t);
    assert!(until(&|| r.t.places.line_for_tests().is_empty()));
    r.t.automatic_rearm("desktop").unwrap();
    let id = press(&r).id;
    assert!(until(&in_line));
    r.t.place_limit(Some(2), &r.desk).unwrap();
    assert!(until(&|| row(&r, &id).state == "passed"));
    over(&r, &going);
    r.t.checks_halt();
}

#[test]
fn a_check_stopped_as_it_was_about_to_start_leaves_its_place_to_what_waits_behind() {
    let r = rig("place-left");
    one(&r);
    let going = one_place(&r);
    let id = press(&r).id;
    r.t.checks_pass();
    let task = r.t.create(&NewTask { title: "Behind".into(), prompt: r#"[{"event":"hang"}]"#.into(), cwd: r.d.to_str().unwrap().into(), repo: None, legacy: None, grant: None }).unwrap();
    let asked = ExecutionStart { task: task.id, runtime: Some("fake".into()), can_wait: true, ..Default::default() };
    assert!(matches!(r.t.start_or_wait(&asked, Some(&r.desk)), Ok(Started::Waits { .. })));
    let desk = test_desktop(&r.d);
    at(&r, "measured", move |t| {
        t.check_stop(&IdRef { id }, &desk).unwrap();
    });
    over(&r, &going);
    // the pass that this end asked for is done: the place is the check's still
    std::thread::sleep(Duration::from_millis(200));
    assert!((0..1000).any(|_| r.t.places.pending.load(Ordering::SeqCst) == 0 || { std::thread::sleep(Duration::from_millis(10)); false }));
    assert!(r.t.store.executions_open().unwrap().is_empty());
    r.t.checks_pass();
    assert!((0..1000).any(|_| !r.t.store.executions_open().unwrap().is_empty() || { std::thread::sleep(Duration::from_millis(10)); false }), "it waits with a place free");
    assert!(ran(&r).is_empty());
    let run = r.t.store.executions_open().unwrap().remove(0);
    over(&r, &run);
}

#[test]
fn a_check_that_became_by_hand_after_the_stop_listed_it_goes_on() {
    let r = rig("sweep-raised");
    one(&r);
    let id = press(&r).id;
    counts_for(&r, &id, "rule:1", false, false);
    let (t, desk, repo) = (r.t.clone(), test_desktop(&r.d), r.repo.clone());
    next(&r, Box::new(move |call, flag| {
        t.check_run(&CheckRunArgs { folder: repo.clone(), ..Default::default() }, &desk).unwrap();
        assert!(!t.check_sweep(&id) && !flag.load(Ordering::SeqCst));
        done(Ended::Exited(Some(0)), call.fenced, b"")
    }));
    r.t.checks_pass();
    assert_eq!(last(&r).state, "passed");
}

#[test]
fn the_stop_is_not_lifted_while_a_check_is_still_to_be_written_as_waiting() {
    let r = rig("back-unwritten");
    one(&r);
    let id = press(&r).id;
    counts_for(&r, &id, "rule:1", false, false);
    sql(&r, "CREATE TRIGGER no_back BEFORE UPDATE OF state ON check_runs WHEN NEW.state = 'waiting' BEGIN SELECT RAISE(ABORT, 'no'); END");
    let repo = r.repo.clone();
    at(&r, "taken", move |t| {
        hang_in(t, &repo);
    });
    r.t.checks_pass();
    assert_eq!(row(&r, &id).state, "running", "the store has not taken it back");
    stop_all(&r.t);
    assert_eq!(r.t.automatic_rearm("desktop").unwrap_err().code, ErrorCode::Forbidden);
    sql(&r, "DROP TRIGGER no_back");
    let run = r.t.store.executions_open().unwrap().remove(0);
    over(&r, &run);
    r.t.checks_pass();
    r.t.automatic_rearm("desktop").unwrap();
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).reason.as_deref(), ran(&r).len()), ("stopped", Some("stop"), 0));
}

#[test]
fn the_waiting_checks_the_stop_ends_go_all_together_so_each_is_told() {
    let r = rig("stop-half");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], None);
    press_in(&r, &r.repo, None).unwrap();
    sql(&r, "UPDATE check_runs SET by = 'rule:1', pressed = 0");
    // the second of the two cannot be written
    sql(&r, "CREATE TRIGGER half BEFORE UPDATE OF state ON check_runs WHEN NEW.name = 'lint' BEGIN SELECT RAISE(ABORT, 'no'); END");
    stop_all(&r.t);
    assert_eq!(states(&r.t, &r.repo), [at_state("lint", "waiting", None), at_state("test", "waiting", None)]);
    assert_eq!(ended_events(&r), 0);
}

/// Work of `by` ended "Xong" in the rig's folder; its thread is waited for.
fn ended_work(r: &Rig, by: &str) {
    r.t.checks_queue_ended(&r.repo, by, None);
}

fn open_rows(r: &Rig) -> Vec<(String, String, bool)> {
    let mut rows: Vec<_> = r.t.store.check_runs_open().unwrap().into_iter().map(|row| (row.name, row.by, row.pressed)).collect();
    rows.sort();
    rows
}

#[test]
fn a_run_that_ends_well_asks_for_each_check_with_no_result_for_what_it_left() {
    let r = rig("queued");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], None);
    for (outcome, asked) in [("failed", 0), ("succeeded", 2)] {
        let script = format!(r#"[{{"event":"finished","outcome":"{outcome}"}}]"#);
        let task = r.t.create(&NewTask { title: "Fix".into(), prompt: script, cwd: r.repo.clone(), repo: None, legacy: None, grant: None }).unwrap();
        let run = r.t.start(&ExecutionStart { task: task.id, runtime: Some("fake".into()), ..Default::default() }).unwrap();
        let until = Instant::now() + Duration::from_secs(30);
        while r.t.store.check_runs_open().unwrap().len() < asked || !r.t.store.executions_open().unwrap().is_empty() || r.t.host.runs_going() > 0 {
            assert!(Instant::now() < until);
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(r.t.check_work.ended.lock().unwrap().len(), usize::from(asked > 0), "{outcome}");
        if asked > 0 {
            assert!(r.t.store.check_runs_open().unwrap().iter().all(|row| row.execution_id.as_deref() == Some(run.id.as_str())));
        }
    }
    assert_eq!(open_rows(&r), [("lint".into(), "desktop".into(), false), ("test".into(), "desktop".into(), false)]);
    assert!(r.t.host.any_running(), "a check waits: the host is not idle (AC31)");
    r.t.checks_pass();
    assert_eq!((ran(&r).len(), r.t.host.any_running()), (2, false));
    // each has a result for this content
    ended_work(&r, "desktop");
    assert_eq!(open_rows(&r), []);
    // one that was lost or did not run has none; nor has any once the content changed
    sql(&r, "UPDATE check_runs SET state = 'lost' WHERE name = 'lint'");
    ended_work(&r, "rule:1");
    assert_eq!(open_rows(&r), [("lint".into(), "rule:1".into(), false)]);
    r.t.checks_pass();
    std::fs::write(Path::new(&r.repo).join("a.txt"), "two\n").unwrap();
    ended_work(&r, "rule:1");
    assert_eq!(open_rows(&r).len(), 2);
    // the end of work by hand raises what waits, and is no press (12.2)
    ended_work(&r, "plan:1");
    assert_eq!(open_rows(&r), [("lint".into(), "plan:1".into(), false), ("test".into(), "plan:1".into(), false)]);
}

#[test]
fn ended_work_asks_for_nothing_while_stopped_unless_by_hand_or_under_a_list_that_is_void() {
    let r = rig("queued-stopped");
    one(&r);
    r.t.store.set_stopped_for_tests(true);
    ended_work(&r, "rule:1");
    assert_eq!((open_rows(&r), measures(&r)), (vec![], 0), "not even looked at");
    ended_work(&r, "desktop");
    assert_eq!(open_rows(&r).len(), 1);
    // the write itself refuses: a stop that landed after the look makes no row
    let mut new = r.t.store.check_runs_open().unwrap().remove(0);
    (new.name, new.by) = ("other".into(), "rule:1".into());
    assert!(r.t.store.check_run_add(&new).is_err());
    r.t.store.set_stopped_for_tests(false);
    assert!(r.t.store.check_run_add(&new).is_ok());

    let r = rig("queued-void");
    one(&r);
    sql(&r, "UPDATE check_lists SET approved_hash = NULL");
    ended_work(&r, "desktop");
    assert_eq!(open_rows(&r), []);
}

#[test]
fn what_cannot_be_measured_is_asked_and_says_why() {
    let r = rig("queued-unmeasured");
    one(&r);
    ended_work(&r, "desktop");
    r.t.checks_pass();
    std::fs::write(Path::new(&r.repo).join(".git/index"), "not an index").unwrap();
    ended_work(&r, "desktop");
    r.t.checks_pass();
    assert_eq!((last(&r).state.as_str(), last(&r).reason.as_deref(), ran(&r).len()), ("refused", Some("unmeasured"), 1));
}

#[test]
fn in_the_repos_own_folder_nothing_is_asked_until_the_preparing_command_passed_there_from_a_press() {
    let r = rig("own-folder");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    ended_work(&r, "desktop");
    assert_eq!(open_rows(&r), []);
    press(&r);
    r.t.checks_pass();
    std::fs::write(Path::new(&r.repo).join("a.txt"), "two\n").unwrap();
    ended_work(&r, "rule:1");
    assert_eq!(open_rows(&r), [("test".into(), "rule:1".into(), false)]);
    r.t.checks_pass();
    assert_eq!((ran(&r), last(&r).state.as_str()), (vec!["npm ci".to_string(), "npm test".to_string(), "npm test".to_string()], "passed"));
    // another preparing command has no proof
    approve(&r, vec![check("test", "npm test")], Some("npm install"));
    std::fs::write(Path::new(&r.repo).join("a.txt"), "three\n").unwrap();
    ended_work(&r, "desktop");
    assert_eq!(open_rows(&r), []);
}

#[test]
fn a_restart_leaves_the_preparing_command_of_the_repos_own_folder_to_a_press() {
    for names in [["test"], [""]] {
        let r = rig(&format!("own-restart-{}", names[0].len()));
        approve(&r, vec![check("test", "npm test")], Some("npm ci"));
        let id = press_in(&r, &r.repo, Some(&names)).unwrap().remove(0).id;
        r.t.checks_take_over();
        r.t.checks_pass();
        assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).reason.as_deref(), ran(&r).len()), ("refused", Some("prepare"), 0), "{names:?}");
    }
    // while a pressed one is in line, a check nobody pressed waits for it
    let r = rig("own-restart-open");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    let id = press_in(&r, &r.repo, Some(&["test"])).unwrap().remove(0).id;
    r.t.checks_take_over();
    press_in(&r, &r.repo, Some(&[""])).unwrap();
    r.t.checks_pass();
    assert_eq!((ran(&r), row(&r, &id).state.as_str()), (vec!["npm ci".to_string(), "npm test".to_string()], "passed"));
}

#[test]
fn a_preparing_command_that_failed_is_not_run_again_until_it_changes_or_is_pressed() {
    let mut r = rig("prepare-failed");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    beside(&mut r);
    next(&r, ends(Ended::Exited(Some(1)), "no"));
    press(&r);
    r.t.checks_pass();
    // the same command saved anew is the same command
    let main = resolved(r.d.join("repo").to_str().unwrap());
    let same = std::mem::replace(&mut r.repo, main);
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    r.repo = same;
    ended_work(&r, "desktop");
    assert_eq!(open_rows(&r).len(), 1);
    r.t.checks_pass();
    let got = results_in(&r, &r.repo);
    assert_eq!(got.prepare.map(|p| (p.state, p.exit_code)), Some(("failed".into(), Some(1))), "the failure is still shown");
    assert_eq!((ran(&r).len(), last(&r).reason.as_deref()), (1, Some("prepare")));
    // a press runs it
    next(&r, ends(Ended::Exited(Some(1)), "no"));
    press(&r);
    r.t.checks_pass();
    assert_eq!(ran(&r), ["npm ci", "npm ci"]);
    // and so does a changed command
    let same = std::mem::replace(&mut r.repo, resolved(r.d.join("repo").to_str().unwrap()));
    approve(&r, vec![check("test", "npm test")], Some("npm install"));
    r.repo = same;
    ended_work(&r, "desktop");
    r.t.checks_pass();
    assert_eq!(ran(&r), ["npm ci", "npm ci", "npm install", "npm test"]);
}

#[test]
fn a_preparing_command_that_passed_with_no_press_is_no_proof_for_the_repos_own_folder() {
    let r = rig("own-unpressed-pass");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    let id = press_in(&r, &r.repo, Some(&["test"])).unwrap().remove(0).id;
    sql(&r, &format!("INSERT INTO check_runs (id, repo, folder, folder_made, name, command, approval, by, state, asked_at, pressed) SELECT 'ck-prep', repo, folder, folder_made, '', 'npm ci', approval, 'desktop', 'passed', asked_at, 0 FROM check_runs WHERE id = '{id}'"));
    r.t.checks_take_over();
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).reason.as_deref(), ran(&r).len()), ("refused", Some("prepare"), 0));
    ended_work(&r, "desktop");
    assert_eq!(open_rows(&r), []);
}

fn said_of(r: &Rig, id: &str) -> Option<String> {
    crate::lang::as_if("vi", || r.t.check_get(&IdRef { id: id.into() }, &r.desk)).unwrap().run.unwrap().message
}

#[test]
fn a_row_refused_for_the_preparing_command_says_so_no_more_once_that_has_passed() {
    let r = rig("prepare-said");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    let id = press_in(&r, &r.repo, Some(&["test"])).unwrap().remove(0).id;
    r.t.checks_take_over();
    r.t.checks_pass();
    assert!(said_of(&r, &id).is_some());
    press_in(&r, &r.repo, Some(&[""])).unwrap();
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), said_of(&r, &id)), ("refused", None));
    // a pass in an earlier folder at this path is none of this one's
    sql(&r, "UPDATE check_runs SET folder_made = 'earlier' || ifnull(folder_made, '') WHERE name = ''");
    assert!(said_of(&r, &id).is_some());
    sql(&r, "UPDATE check_runs SET folder_made = nullif(substr(folder_made, 8), '') WHERE name = ''");
    // in the repo's own folder a pass with no press is none
    sql(&r, "UPDATE check_runs SET pressed = 0 WHERE name = ''");
    assert!(said_of(&r, &id).is_some());
    // nor is the pass, or the failure, of a preparing command the list no longer has
    sql(&r, "UPDATE check_runs SET pressed = 1 WHERE name = ''");
    approve(&r, vec![check("test", "npm test")], Some("npm install"));
    let id = press_in(&r, &r.repo, Some(&["test"])).unwrap().remove(0).id;
    r.t.checks_take_over();
    r.t.checks_pass();
    let not_passed = Some("Lệnh chuẩn bị chưa chạy đạt ở thư mục chính của repo. Bấm “Chạy lại” để chạy nó.".to_string());
    assert_eq!((row(&r, &id).reason.as_deref(), said_of(&r, &id)), (Some("prepare"), not_passed.clone()));
    sql(&r, "UPDATE check_runs SET state = 'failed', exit_code = 3 WHERE name = ''");
    assert_eq!(said_of(&r, &id), not_passed);
}

/// 12.4: two runs of the preparing command lost in a row are not run a third time by themselves, and a press runs it.
#[test]
fn a_preparing_command_lost_twice_waits_for_a_press_and_the_press_runs_it() {
    let mut r = rig("lost-twice-press");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    beside(&mut r);
    for _ in 0..2 {
        press_in(&r, &r.repo, Some(&[""])).unwrap();
        // ended now: an old one would be pruned (10.6)
        sql(&r, "UPDATE check_runs SET state = 'lost', ended_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE state = 'waiting'");
    }
    // pressed before a restart: the restart takes the press back
    let id = press(&r).id;
    r.t.checks_take_over();
    r.t.checks_pass();
    assert_eq!((row(&r, &id).state.as_str(), row(&r, &id).reason.as_deref(), ran(&r).len()), ("refused", Some("prepare"), 0));
    press(&r);
    r.t.checks_pass();
    assert_eq!((ran(&r), last(&r).state.as_str()), (vec!["npm ci".to_string(), "npm test".to_string()], "passed"));
}

#[test]
fn a_result_written_while_the_content_is_measured_is_not_asked_again() {
    let r = rig("measured-result");
    one(&r);
    press(&r);
    r.t.checks_pass();
    sql(&r, "CREATE TABLE kept AS SELECT * FROM check_runs; DELETE FROM check_runs");
    at(&r, "measured", |t| t.store.conn_for_tests().execute_batch("INSERT INTO check_runs SELECT * FROM kept").unwrap());
    ended_work(&r, "rule:1");
    assert_eq!(open_rows(&r), []);
}

#[test]
fn a_stop_while_the_content_is_measured_leaves_no_row() {
    let r = rig("measured-stop");
    one(&r);
    at(&r, "measured", |t| t.store.set_stopped_for_tests(true));
    ended_work(&r, "rule:1");
    assert_eq!((measures(&r), open_rows(&r)), (1, vec![]));
}

#[test]
fn two_runs_that_end_together_make_one_row_of_each_check() {
    let r = rig("ends-together");
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], None);
    let folder = r.repo.clone();
    // the second ends while the first is measuring
    at(&r, "measured", move |t| t.checks_queue_ended(&folder, "desktop", None));
    ended_work(&r, "desktop");
    assert_eq!((measures(&r), r.t.store.check_runs_of(&r.repo).unwrap().len()), (2, 2));
}

#[test]
fn a_run_of_a_terminal_asks_for_no_check() {
    let r = rig("terminal-end");
    one(&r);
    for (runtime, asked) in [("terminal", 0), ("fake", 1)] {
        let run = going(&r);
        sql(&r, &format!("UPDATE executions SET runtime = '{runtime}' WHERE id = '{}'", run.id));
        r.t.run_ended(&run.id, Outcome::Succeeded, None, None);
        assert_eq!(r.t.check_work.ended.lock().unwrap().len(), asked, "{runtime}");
    }
}

#[test]
fn a_host_that_runs_no_checks_queues_and_starts_none() {
    let r = rig("no-checks");
    one(&r);
    // a row left waiting, as by a host that ran checks; the next host has nothing to be busy with yet
    let id = press(&r).id;
    r.t.check_work.off.store(true, Ordering::SeqCst);
    r.t.host.set_checks_waiting(false);
    r.t.checks_after_work(r.repo.clone(), "desktop".into(), None);
    assert!(r.t.check_work.ended.lock().unwrap().is_empty() && open_rows(&r).len() == 1);
    assert_eq!(r.t.checks_pass(), None);
    assert_eq!((row(&r, &id).state.as_str(), ran(&r).len(), r.t.host.any_running()), ("waiting", 0, false));
    // and it can be ended
    r.t.check_stop(&IdRef { id: id.clone() }, &r.desk).unwrap();
    assert_eq!(row(&r, &id).state, "stopped");
}

#[test]
fn a_host_that_runs_no_checks_refuses_a_run_and_writes_nothing() {
    let r = rig("no-checks-run");
    one(&r);
    r.t.check_work.off.store(true, Ordering::SeqCst);
    let got = press_in(&r, &r.repo, None).unwrap_err();
    assert_eq!((got.code, got.message.as_str()), (ErrorCode::InvalidArgs, "this host does not run checks"));
    assert!(r.t.store.check_runs_of(&r.repo).unwrap().is_empty() && !r.t.host.any_running());
}

#[test]
fn a_proof_of_an_earlier_folder_at_this_path_asks_for_nothing() {
    let r = rig("own-earlier");
    approve(&r, vec![check("test", "npm test")], Some("npm ci"));
    press(&r);
    r.t.checks_pass();
    std::fs::write(Path::new(&r.repo).join("a.txt"), "two\n").unwrap();
    sql(&r, "UPDATE check_runs SET folder_made = 'earlier' WHERE name = ''");
    ended_work(&r, "desktop");
    assert_eq!(open_rows(&r), []);
}

/// 12.1: a proof is of the folder under this creation time; "none" matches only "none", and nothing matches what cannot be read.
#[test]
fn a_proof_counts_only_for_the_folder_it_was_made_in() {
    use super::super::checks::made_of;
    use std::io::{Error, ErrorKind};
    let now = std::time::SystemTime::now();
    for kind in [ErrorKind::NotFound, ErrorKind::PermissionDenied] {
        assert_eq!(made_of(Err(Error::from(kind))), Err(()), "{kind:?}");
    }
    assert_eq!(made_of(Ok((false, Ok(now)))), Err(()), "a file");
    assert_eq!(made_of(Ok((true, Err(Error::from(ErrorKind::Unsupported))))), Ok(None), "the system gives none");
    assert!(made_of(Ok((true, Ok(now)))).unwrap().is_some());

    let passed = |made: Option<&str>| [CheckRunRow { command: "npm ci".into(), state: "passed".into(), pressed: true, folder_made: made.map(String::from), ..Default::default() }];
    let at = |made: &str| Some(made.to_string());
    assert!(proven(&passed(None), "npm ci", &None) && proven(&passed(Some("1")), "npm ci", &at("1")));
    assert!(!proven(&passed(Some("1")), "npm ci", &None), "the folder has none now");
    assert!(!proven(&passed(None), "npm ci", &at("1")));
    assert!(!proven(&passed(Some("1")), "npm ci", &at("2")), "an earlier folder at this path");
}

/// A Việc of `repo` in Đang làm, from where "Xong" may be asked.
fn doing(r: &Rig, repo: Option<&str>) -> String {
    let id = work_item(r, repo);
    let now = r.t.store.item_get(&id).unwrap().unwrap();
    r.t.item_move_by(&ItemMove { id: id.clone(), to: ItemTarget::Doing, shown_status: now.status, shown_rev: now.rev }, &r.desk).unwrap();
    id
}

fn seen(of: &[(&str, &str)]) -> Vec<CheckUnmet> {
    of.iter().map(|(name, state)| CheckUnmet { name: name.to_string(), state: state.to_string() }).collect()
}

/// "Xong" on the Việc as it stands, with what the owner was shown.
fn close(r: &Rig, item: &str, shown: Option<&[CheckUnmet]>) -> Result<ItemStatus, ErrorBody> {
    let now = r.t.store.item_get(item).unwrap().unwrap();
    r.t.item_close_by(item, &r.desk, now.status, now.rev, shown).map(|done| done.status)
}

fn refused(r: &Rig, item: &str, shown: Option<&[CheckUnmet]>) -> (ErrorCode, String) {
    let before = r.t.store.item_get(item).unwrap().unwrap();
    let e = close(r, item, shown).unwrap_err();
    let after = r.t.store.item_get(item).unwrap().unwrap();
    assert_eq!((after.status, after.rev), (before.status, before.rev), "nothing was closed: {}", e.message);
    (e.code, e.message)
}

/// The rows of closes over unmet checks: target kind, target, state word, list hash.
fn over_rows(r: &Rig, item: &str) -> Vec<(String, String, String, Option<String>)> {
    let c = r.t.store.conn_for_tests();
    let mut st = c.prepare("SELECT target_kind, target_id, from_state, to_state FROM audit_log WHERE kind = 'item.closed_unmet' AND item_id = ?1 AND actor = 'desktop' AND decider_id = ?2 ORDER BY num").unwrap();
    st.query_map([item, r.desk.id()], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))).unwrap().map(Result::unwrap).collect()
}

fn list_hash_of(r: &Rig) -> Option<String> {
    r.t.store.check_lists(Some(&r.repo)).unwrap().remove(0).approved_hash
}

fn gates(r: &Rig) -> String {
    approve(r, vec![check("alpha-gate", "npm test"), check("beta-gate", "npm run lint"), CheckDef { required: false, ..check("extra-gate", "npm run extra") }], None);
    let item = doing(r, Some(&r.repo));
    give(r, &item, "tk-g", &r.repo);
    item
}

#[test]
fn xong_is_refused_by_name_and_closes_over_what_the_owner_was_shown_with_a_row_for_each() {
    let r = rig("close-over");
    let item = gates(&r);
    let (code, message) = refused(&r, &item, None);
    let key = r.t.store.item_get(&item).unwrap().unwrap().key;
    assert_eq!(code, ErrorCode::GateRequired);
    assert_eq!(message, format!("Chưa đóng được {key}. Kiểm tra chưa đạt: alpha-gate (Chưa chạy), beta-gate (Chưa chạy)."));
    // one of the two was shown, or one of them in another state
    for shown in [seen(&[("alpha-gate", "never")]), seen(&[("alpha-gate", "never"), ("beta-gate", "failed")])] {
        assert_eq!(refused(&r, &item, Some(&shown)).0, ErrorCode::GateRequired);
    }
    assert_eq!(over_rows(&r, &item), []);
    // more was shown than is unmet now: it closes, and the rows are the host's own answer
    let shown = seen(&[("beta-gate", "never"), ("alpha-gate", "never"), ("no-such-gate", "failed")]);
    assert_eq!(close(&r, &item, Some(&shown)).unwrap(), ItemStatus::Done);
    let hash = list_hash_of(&r);
    assert!(hash.is_some());
    let row = |name: &str| ("check".to_string(), name.to_string(), "never".to_string(), hash.clone());
    assert_eq!(over_rows(&r, &item), [row("alpha-gate"), row("beta-gate")]);
    // no other row and no event holds a name
    let others: i64 = r.t.store.conn_for_tests().query_row("SELECT COUNT(*) FROM audit_log WHERE kind <> 'item.closed_unmet' AND (target_id || COALESCE(from_state, '') || COALESCE(to_state, '')) LIKE '%-gate%'", [], |row| row.get(0)).unwrap();
    assert_eq!(others, 0);
    let mut events = Vec::new();
    written(&r.d.join("events"), &mut events);
    assert!(!events.is_empty() && !holds(&events, "-gate"));
}

#[test]
fn a_close_with_no_unmet_check_writes_no_row_of_checks() {
    let r = rig("close-pass");
    let item = gates(&r);
    press(&r);
    all(&r);
    assert_eq!(close(&r, &item, None).unwrap(), ItemStatus::Done);
    assert_eq!(over_rows(&r, &item), []);
}

#[test]
fn what_the_owner_was_shown_is_held_to_its_size_and_words_before_anything_is_measured_and_is_the_desktops_alone() {
    let r = rig("close-shape");
    let item = gates(&r);
    press(&r);
    all(&r);
    let before = r.t.check_work.measures.load(Ordering::SeqCst);
    let long = "n".repeat(41);
    for bad in [seen(&[("a", "never"); 11]), seen(&[("alpha-gate", "fine")]), seen(&[(&long, "never")])] {
        assert_eq!(refused(&r, &item, Some(&bad)).0, ErrorCode::InvalidArgs, "{bad:?}");
    }
    let device = r.t.store.phone_device_add("Pixel", &"a".repeat(64)).unwrap();
    let now = r.t.store.item_get(&item).unwrap().unwrap();
    let e = r.t.item_close_by(&item, &ItemDecider::phone(&device.id), now.status, now.rev, Some(&[])).unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    assert_eq!(r.t.check_work.measures.load(Ordering::SeqCst), before);
    // the most that is taken
    let longest = "ệ".repeat(40);
    let most = seen(&[(longest.as_str(), "stale"); 10]);
    assert_eq!(close(&r, &item, Some(&most)).unwrap(), ItemStatus::Done);
}

#[test]
fn what_changes_between_the_measuring_and_the_lock_refuses_the_close() {
    let shown = seen(&[("alpha-gate", "never"), ("beta-gate", "never")]);
    type Change = fn(&Rig, &str);
    let changes: [(&str, Change); 4] = [
        ("linked", |r, item| give(r, item, "tk-g2", &r.repo)),
        ("asked", |r, _| drop(press(r))),
        ("ended", |r, _| sql(r, "UPDATE check_runs SET state = 'failed'")),
        ("saved", |r, _| approve(r, vec![check("alpha-gate", "npm test")], None)),
    ];
    for (name, change) in changes {
        let r = Arc::new(rig(&format!("close-race-{name}")));
        let item = gates(&r);
        if name == "ended" {
            r.t.check_starts_for_tests(false);
            press(&r);
        }
        let states = seen(&asked(&r, &item).iter().map(|(n, s)| (n.as_str(), s.as_str())).collect::<Vec<_>>());
        assert!(!states.is_empty(), "{name}");
        let (rig, at) = (Arc::downgrade(&r), item.clone());
        r.t.items.set_after_check(Some(Arc::new(move || change(&rig.upgrade().unwrap(), &at))));
        let e = refused(&r, &item, Some(if name == "ended" { &states } else { &shown }));
        assert_eq!(e, (ErrorCode::Exists, "Việc đã đổi; hãy xem lại".to_string()), "{name}");
        assert_eq!(over_rows(&r, &item), [], "{name}");
        r.t.items.set_after_check(None);
    }
    // a Việc with no Lượt giao when it was looked at
    let r = Arc::new(rig("close-race-first"));
    one(&r);
    let item = doing(&r, Some(&r.repo));
    let (rig, at) = (Arc::downgrade(&r), item.clone());
    r.t.items.set_after_check(Some(Arc::new(move || {
        let r = rig.upgrade().unwrap();
        give(&r, &at, "tk-g", &r.repo);
    })));
    assert_eq!(refused(&r, &item, None).0, ErrorCode::Exists);
    r.t.items.set_after_check(None);
}

#[test]
fn a_row_that_cannot_be_written_closes_nothing() {
    let r = rig("close-row");
    let item = gates(&r);
    let shown = seen(&[("alpha-gate", "never"), ("beta-gate", "never")]);
    let events = || r.t.store.conn_for_tests().query_row("SELECT COUNT(*) FROM audit_log", [], |row| row.get::<_, i64>(0)).unwrap();
    let before = events();
    r.t.store.fail_audit_kind_for_tests(Some("item.closed_unmet"));
    assert_eq!(refused(&r, &item, Some(&shown)).0, ErrorCode::Internal);
    assert_eq!(events(), before, "nor the row of the close");
    r.t.store.fail_audit_kind_for_tests(None);
    assert_eq!(close(&r, &item, Some(&shown)).unwrap(), ItemStatus::Done);
}

#[test]
fn a_list_that_cannot_be_read_and_one_taken_back_give_their_own_rows() {
    let r = rig("close-unread");
    let item = gates(&r);
    // an approval taken back leaves the hash of the list the names come from
    let approved = list_hash_of(&r);
    assert!(approved.is_some());
    sql(&r, "UPDATE check_lists SET approved_hash = NULL");
    let shown = seen(&[("alpha-gate", "stale"), ("beta-gate", "stale")]);
    assert_eq!(close(&r, &item, Some(&shown)).unwrap(), ItemStatus::Done);
    let row = |hash: &Option<String>, name: &str| ("check".to_string(), name.to_string(), "stale".to_string(), hash.clone());
    assert_eq!(over_rows(&r, &item), [row(&approved, "alpha-gate"), row(&approved, "beta-gate")]);

    // a body changed since the approval: the hash of what was read, not of what was approved
    let item = doing(&r, Some(&r.repo));
    give(&r, &item, "tk-c", &r.repo);
    sql(&r, "UPDATE check_lists SET body = json_set(body, '$.checks[0].minutes', 9)");
    let l = r.t.store.check_lists(Some(&r.repo)).unwrap().remove(0);
    let read = super::super::checks::list_hash(&l.repo, l.repo_made.as_deref(), l.can_fence, &l.body);
    assert!(read.is_some() && read != approved);
    assert_eq!(close(&r, &item, Some(&shown)).unwrap(), ItemStatus::Done);
    assert_eq!(over_rows(&r, &item), [row(&read, "alpha-gate"), row(&read, "beta-gate")]);

    let item = doing(&r, Some(&r.repo));
    give(&r, &item, "tk-u", &r.repo);
    sql(&r, "UPDATE check_lists SET body = 'not json'");
    assert!(refused(&r, &item, None).1.ends_with("Kiểm tra chưa đạt: danh sách kiểm tra (Cũ)."));
    assert_eq!(close(&r, &item, Some(&seen(&[("", "stale")]))).unwrap(), ItemStatus::Done);
    let id = r.t.store.check_lists(Some(&r.repo)).unwrap().remove(0).id;
    assert_eq!(over_rows(&r, &item), [("check_list".to_string(), id, "unreadable".to_string(), None)]);
}

#[test]
fn a_folder_whose_own_list_requires_nothing_closes_only_when_the_viecs_repo_requires_nothing() {
    let r = rig("close-other");
    one(&r);
    let other = second(&r, false);
    let held = doing(&r, Some(&r.repo));
    give(&r, &held, "tk-o", &other);
    assert_eq!(refused(&r, &held, None).0, ErrorCode::GateRequired);
    for repo in [Some(other.as_str()), None] {
        let free = doing(&r, repo);
        give(&r, &free, &format!("tk-f{}", repo.is_some()), &other);
        assert_eq!(close(&r, &free, None).unwrap(), ItemStatus::Done, "{repo:?}");
    }
    // a repo with no list at all is no different
    let bare = r.d.join("unlisted");
    std::fs::create_dir_all(&bare).unwrap();
    git(&bare, &["init", "-q", "-b", "main"]);
    let held = doing(&r, Some(&r.repo));
    give(&r, &held, "tk-u", &resolved(bare.to_str().unwrap()));
    assert_eq!(refused(&r, &held, None).0, ErrorCode::GateRequired);
}

#[test]
fn a_folder_that_is_no_full_local_path_holds_a_viec_only_when_its_repo_has_a_required_check() {
    let r = rig("close-path");
    one(&r);
    let held = doing(&r, Some(&r.repo));
    give(&r, &held, "tk-p", "relative/repo");
    assert_eq!(asked(&r, &held), pairs(&[("", "stale")]));
    assert_eq!(refused(&r, &held, None).0, ErrorCode::GateRequired);
    // the list is compared again as for any other
    let rig_item = held.clone();
    let listed = r.t.item_unmet(&rig_item).unwrap().unwrap().unmet;
    approve(&r, vec![check("test", "npm test"), check("lint", "npm run lint")], None);
    assert!(!r.t.checks_same(&listed).unwrap());
    assert_eq!(close(&r, &held, Some(&seen(&[("", "stale")]))).unwrap(), ItemStatus::Done);
    let l = r.t.store.check_lists(Some(&r.repo)).unwrap().remove(0);
    assert_eq!(over_rows(&r, &held), [("check_list".to_string(), l.id, "not_local".to_string(), l.approved_hash)]);
    approve(&r, vec![CheckDef { required: false, ..check("test", "npm test") }], None);
    for (n, repo) in [Some(r.repo.as_str()), None].into_iter().enumerate() {
        let free = doing(&r, repo);
        give(&r, &free, &format!("tk-q{n}"), "relative/repo");
        assert_eq!(asked(&r, &free), pairs(&[]), "{repo:?}");
        assert_eq!(close(&r, &free, None).unwrap(), ItemStatus::Done, "{repo:?}");
    }
    assert_eq!(r.t.check_work.measures.load(Ordering::SeqCst), 0);
}

#[test]
fn a_close_goes_by_the_last_results_of_a_removed_folder() {
    for (n, ends_with) in [0, 1].into_iter().enumerate() {
        let r = rig(&format!("close-gone{n}"));
        let item = gates(&r);
        next(&r, ends(Ended::Exited(Some(ends_with)), ""));
        press(&r);
        all(&r);
        // gone from its path, as the other tests do it: git's files cannot always be deleted on Windows
        std::fs::rename(&r.repo, r.d.join("moved")).unwrap();
        if ends_with == 0 {
            assert_eq!(close(&r, &item, None).unwrap(), ItemStatus::Done);
        } else {
            assert!(refused(&r, &item, None).1.ends_with("Kiểm tra chưa đạt: alpha-gate (Không đạt)."));
        }
    }
}

#[test]
fn a_worktree_that_is_no_longer_one_holds_the_close() {
    let mut r = rig("close-unhooked");
    one(&r);
    let main = r.repo.clone();
    beside(&mut r);
    let item = doing(&r, Some(&main));
    give(&r, &item, "tk-g", &r.repo);
    press(&r);
    all(&r);
    assert_eq!(asked(&r, &item), pairs(&[]));
    std::fs::remove_file(Path::new(&r.repo).join(".git")).unwrap();
    agrees(&r, &item, &[("test", "stale")]);
    own_repo_here(&r.repo);
    agrees(&r, &item, &[("test", "stale")]);
}

/// A new repo in `folder`, with the files it holds.
fn own_repo_here(folder: &str) {
    let at = Path::new(folder);
    git(at, &["init", "-q", "-b", "main"]);
    git(at, &["add", "-A"]);
    git(at, &["commit", "-q", "-m", "again"]);
}

#[test]
fn a_worktree_that_became_a_repo_before_any_check_ran_holds_the_close() {
    let mut r = rig("close-rehooked");
    one(&r);
    let main = r.repo.clone();
    beside(&mut r);
    let item = doing(&r, Some(&main));
    give(&r, &item, "tk-g", &r.repo);
    std::fs::remove_file(Path::new(&r.repo).join(".git")).unwrap();
    own_repo_here(&r.repo);
    agrees(&r, &item, &[("test", "never")]);
}

/// `check.unmet` answers `expected`, and `item.close` agrees: refused naming exactly these, or closed.
fn agrees(r: &Rig, item: &str, expected: &[(&str, &str)]) {
    assert_eq!(asked(r, item), pairs(expected));
    if expected.is_empty() {
        assert_eq!(close(r, item, None).unwrap(), ItemStatus::Done);
        return;
    }
    let said = |(name, state): &(&str, &str)| {
        let name = if name.is_empty() { "danh sách kiểm tra" } else { name };
        let state = match *state {
            "never" => "Chưa chạy",
            "stale" => "Cũ",
            "failed" => "Không đạt",
            other => other,
        };
        format!("{name} ({state})")
    };
    let (code, message) = refused(r, item, None);
    assert_eq!(code, ErrorCode::GateRequired);
    assert!(message.ends_with(&format!("Kiểm tra chưa đạt: {}.", expected.iter().map(said).collect::<Vec<_>>().join(", "))), "{message}");
}

#[test]
fn what_is_asked_and_what_refuses_agree_for_each_folder_and_list() {
    let r = rig("close-table");
    one(&r);
    let task = std::cell::Cell::new(0);
    let linked = |repo: Option<&str>, folder: Option<&str>| {
        let item = doing(&r, repo);
        if let Some(folder) = folder {
            task.set(task.get() + 1);
            give(&r, &item, &format!("tk-{}", task.get()), folder);
        }
        item
    };
    let gone = r.d.join("never-there").to_str().unwrap().to_string();
    let bare = r.d.join("unlisted");
    std::fs::create_dir_all(&bare).unwrap();
    git(&bare, &["init", "-q", "-b", "main"]);
    let bare = resolved(bare.to_str().unwrap());
    let optional = second(&r, false);
    let held = [("test", "never")];
    // no Lượt giao
    agrees(&r, &linked(Some(&r.repo), None), &[]);
    // a folder that was never there, and one of another repo with no list or only optional checks: the Việc's repo decides
    for folder in [&gone, &bare, &optional] {
        agrees(&r, &linked(Some(&r.repo), Some(folder)), &held);
        agrees(&r, &linked(Some(&bare), Some(folder)), &[]);
        agrees(&r, &linked(None, Some(folder)), &[]);
    }
    // its own required check: never run, then passing, then a changed content, then content that cannot be measured
    agrees(&r, &linked(Some(&r.repo), Some(&r.repo)), &held);
    press(&r);
    all(&r);
    agrees(&r, &linked(Some(&r.repo), Some(&r.repo)), &[]);
    std::fs::write(Path::new(&r.repo).join("a.txt"), "two\n").unwrap();
    agrees(&r, &linked(Some(&r.repo), Some(&r.repo)), &[("test", "stale")]);
    press(&r);
    all(&r);
    agrees(&r, &linked(Some(&r.repo), Some(&r.repo)), &[]);
    let inner = Path::new(&r.repo).join("inner");
    std::fs::create_dir_all(&inner).unwrap();
    git(&inner, &["init", "-q"]);
    agrees(&r, &linked(Some(&r.repo), Some(&r.repo)), &[("test", "stale")]);
}

#[test]
fn a_folder_of_another_repo_whose_own_required_checks_pass_closes() {
    let r = rig("close-own-pass");
    one(&r);
    let other = second(&r, true);
    let item = doing(&r, Some(&r.repo));
    give(&r, &item, "tk-o", &other);
    agrees(&r, &doing(&r, None), &[]);
    press_in(&r, &other, None).unwrap();
    all(&r);
    // the Việc's repo has a required check that never ran, and it is not asked
    agrees(&r, &item, &[]);
}

#[test]
fn a_repo_given_to_the_viec_while_the_close_measures_refuses_it() {
    let r = Arc::new(rig("close-race-repo"));
    one(&r);
    let other = second(&r, false);
    let item = doing(&r, None);
    give(&r, &item, "tk-o", &other);
    let (rig, at) = (Arc::downgrade(&r), item.clone());
    r.t.items.set_after_check(Some(Arc::new(move || {
        let r = rig.upgrade().unwrap();
        // the edit looks at the same hook
        r.t.items.set_after_check(None);
        let edit = ItemEdit { id: at.clone(), title: None, item_type: None, description: None, criteria: None, parent: None, priority: None, labels: None, assignee: None, source: None, repo: Some(r.repo.clone()), clear: vec![], assignee_target: None, card: None };
        r.t.item_edit(&edit, &r.desk).unwrap();
    })));
    assert_eq!(refused(&r, &item, None), (ErrorCode::Exists, "Việc đã đổi; hãy xem lại".to_string()));
    agrees(&r, &item, &[("test", "never")]);
}

#[test]
fn a_stale_close_and_one_with_a_run_going_are_refused_before_anything_is_measured() {
    let r = rig("close-early");
    let item = gates(&r);
    press(&r);
    all(&r);
    let before = r.t.check_work.measures.load(Ordering::SeqCst);
    let now = r.t.store.item_get(&item).unwrap().unwrap();
    for (status, rev) in [(now.status, now.rev + 1), (ItemStatus::Review, now.rev)] {
        let e = r.t.item_close_by(&item, &r.desk, status, rev, None).unwrap_err();
        assert_eq!((e.code, e.message.as_str()), (ErrorCode::Exists, "Việc đã đổi; hãy xem lại"));
    }
    let run = r.t.store.execution_create("tk-g", "s", None).unwrap();
    sql(&r, &format!("UPDATE executions SET observed = 'running' WHERE id = '{}'", run.id));
    assert_eq!(refused(&r, &item, None), (ErrorCode::Exists, "dừng Lượt giao trước".to_string()));
    assert_eq!(r.t.check_work.measures.load(Ordering::SeqCst), before);
}

#[test]
fn a_host_that_runs_no_checks_closes_as_it_did_before_them() {
    let r = rig("close-no-runner");
    let item = gates(&r);
    r.t.check_work.off.store(true, Ordering::SeqCst);
    agrees(&r, &item, &[]);
    assert_eq!(over_rows(&r, &item), []);
    assert_eq!(r.t.check_work.measures.load(Ordering::SeqCst), 0);
}

#[test]
fn a_close_whose_checks_cannot_be_read_or_whose_key_cannot_be_used_closes_nothing() {
    let r = rig("close-unread-store");
    let item = gates(&r);
    let shown = seen(&[("alpha-gate", "never"), ("beta-gate", "never")]);
    sql(&r, "ALTER TABLE check_lists RENAME TO check_lists_away");
    assert_eq!(refused(&r, &item, Some(&shown)).0, ErrorCode::Internal);
    assert_eq!(r.t.check_unmet(&CheckUnmetArgs { item: item.clone() }, &r.desk).unwrap_err().code, ErrorCode::Internal);
    sql(&r, "ALTER TABLE check_lists_away RENAME TO check_lists");
    // a host that starts with the key store locked
    crate::host::tasks::engine_tests::host_ended(&r.t);
    let log = EventLog::open(&r.d.join("events-locked"), 1).unwrap();
    let next = Tasks::new(Store::open(&r.d).unwrap(), log, Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
    let locked = MemKeys::new();
    locked.answer(KeyMode::Locked);
    next.audit_source_for_tests(KeySource::Mem(locked));
    let now = r.t.store.item_get(&item).unwrap().unwrap();
    assert_eq!(next.item_close_by(&item, &r.desk, now.status, now.rev, Some(&shown)).unwrap_err().code, ErrorCode::Forbidden);
    assert_eq!(r.t.store.item_get(&item).unwrap().unwrap().rev, now.rev);
    assert_eq!(over_rows(&r, &item), []);
}

#[test]
fn a_folder_that_is_gone_is_never_passed_for_a_stage() {
    let r = rig("gone-stage");
    one(&r);
    press(&r);
    r.t.checks_pass();
    let names = ["test".to_string()];
    let unmet = |names: Option<&[String]>| r.t.checks_unmet(&r.repo, None, names).unwrap().unmet.into_iter().map(|u| u.state).collect::<Vec<_>>();
    assert_eq!((unmet(Some(&names)), unmet(None)), (vec![], vec![]));
    std::fs::rename(&r.repo, r.d.join("moved")).unwrap();
    // "Xong" keeps the last results; a stage takes none of a folder nobody can read
    assert_eq!((unmet(Some(&names)), unmet(None)), (vec!["stale".to_string()], vec![]));
}

#[test]
fn a_cancel_is_not_lost_when_the_row_was_about_to_go_back_in_line() {
    let r = rig("back-cancelled");
    one(&r);
    let id = press(&r).id;
    // as a row a stage asked for: a cancel leaves a pressed one
    sql(&r, "UPDATE check_runs SET pressed = 0");
    let (repo, row_id) = (r.repo.clone(), id.clone());
    let run: Arc<Mutex<Option<Execution>>> = Default::default();
    let started = run.clone();
    at(&r, "taken", move |t| {
        *started.lock().unwrap() = Some(hang_in(t, &repo));
        t.check_cancel(&row_id);
    });
    r.t.checks_pass();
    assert_eq!(row(&r, &id).state, "stopped");
    let run = run.lock().unwrap().take().unwrap();
    over(&r, &run);
    r.t.checks_pass();
    assert_eq!(row(&r, &id).state, "stopped");
    assert!(ran(&r).is_empty());
}

/// For a stage's condition (16.6): what `check.unmet` calls `stale` is told apart by its cause, and `check.unmet` says what it said.
#[test]
fn a_stale_result_keeps_its_cause_beside_the_word_the_wire_has() {
    let r = rig("causes");
    approve(&r, vec![check("test", "npm test")], None);
    let named = |names: &[&str]| {
        let names: Vec<String> = names.iter().map(|n| n.to_string()).collect();
        let got = r.t.checks_unmet(&r.repo, None, Some(&names)).unwrap();
        assert_eq!(got.causes.len(), got.unmet.len());
        got.unmet.into_iter().map(|u| u.state).zip(got.causes).collect::<Vec<_>>()
    };
    let pair = |state: &str, cause: &str| (state.to_string(), cause.to_string());
    assert_eq!(named(&["test", "other"]), [pair("never", "never"), pair("never", "never")]);
    press(&r);
    assert_eq!(r.t.checks_pass(), None);
    assert_eq!(named(&["test"]), []);
    std::fs::write(Path::new(&r.repo).join("a.txt"), "changed\n").unwrap();
    assert_eq!(named(&["test"]), [pair("stale", "content")]);
    sql(&r, "UPDATE check_runs SET changed = 'self'");
    assert_eq!(named(&["test"]), [pair("stale", "content")]);
    // a time out stands for the command that ran, and for no other
    sql(&r, "UPDATE check_runs SET state = 'timeout', changed = NULL");
    assert_eq!(named(&["test"]), [pair("timeout", "timeout")]);
    sql(&r, "UPDATE check_runs SET command = 'npm run other'");
    assert_eq!(named(&["test"]), [pair("timeout", "command")]);
    sql(&r, "UPDATE check_runs SET state = 'passed'");
    assert_eq!(named(&["test"]), [pair("stale", "command")]);
    sql(&r, "UPDATE check_lists SET fence_void = 'x'");
    assert_eq!(named(&["test"]), [pair("stale", "approval")]);
    sql(&r, "UPDATE check_lists SET fence_void = NULL, body = 'not a list'");
    assert_eq!(named(&["test"]), [pair("stale", "unreadable")]);
}
