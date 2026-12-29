//! V1-7 R2: the command line's stop (docs/v1-7-kill-switch-spec.md 12.10; AC1, AC6, AC7, AC35, AC37). Every exit code of 12.10 through `run_timed`
//! with captured streams; a fake host (a listener on the folder's own socket that answers by script) stands for the hosts that cannot be made by
//! `lifecycle::start`: an old one, a silent one, one that closes the connection. No fixed port, no real sandbox.
use super::*;
use crate::host::lifecycle::{start, HostOptions, UID_FILE};
use crate::host::transport;
use crate::host_proto::auth::{read_host_info, write_host_info, HostInfo};
use crate::host_proto::frame::{read_frame, write_frame};
use interprocess::local_socket::traits::{Listener as _, Stream as _};
use serde_json::Value;
use std::fs::File;
use std::sync::{Arc, Mutex};

const UID: &str = "123e4567-e89b-12d3-a456-426614174000";
const SECRET: &str = "tok-SECRET-0123456789abcdef";

/// A short folder name: a Unix socket path may not be long, and macOS temp folders already are.
fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("ikh-sc-{name}-{}", std::process::id() % 100000));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// A folder with a store of this build and the host id a host made, as a stopped host leaves it.
fn made(name: &str) -> PathBuf {
    let d = dir(name);
    drop(Store::open(&d).unwrap());
    std::fs::write(d.join(UID_FILE), format!("{UID}\n")).unwrap();
    d
}

fn names(d: &Path) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(d).map(|r| r.flatten().map(|f| f.file_name().to_string_lossy().into_owned()).collect()).unwrap_or_default();
    v.sort();
    v
}

/// `(exit code, stdout, stderr)` of the command with a short budget.
fn go(d: &Path, entry: Entry, total_ms: u64) -> (i32, String, String) {
    // the connect time is its own, never cut to a short total: a loaded runner that connects late must not turn a 17 into a 14
    let (mut out, mut err) = (Vec::new(), Vec::new());
    let code = run_timed(d, entry, Duration::from_millis(total_ms), Duration::from_secs(10), Duration::from_millis(50), &mut out, &mut err);
    (code, String::from_utf8(out).unwrap(), String::from_utf8(err).unwrap())
}

fn one_line(s: &str) {
    assert_eq!(s.lines().count(), 1, "one line: {s:?}");
}

fn db(d: &Path) -> rusqlite::Connection {
    let c = rusqlite::Connection::open(db_path(d)).unwrap();
    c.busy_timeout(Duration::from_secs(10)).unwrap();
    c
}

/// `(user_version, stopped, audit rows)` as stored.
fn stored(d: &Path) -> (i64, bool, i64) {
    let c = db(d);
    let v = c.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
    let stopped = c.query_row("SELECT stopped_at IS NOT NULL FROM host_guard WHERE id = 1", [], |r| r.get(0)).unwrap_or(false);
    (v, stopped, c.query_row("SELECT COUNT(*) FROM audit_log", [], |r| r.get(0)).unwrap())
}

fn logged(d: &Path) -> String {
    std::fs::read_dir(d.join("events")).map(|r| r.flatten().filter_map(|f| std::fs::read_to_string(f.path()).ok()).collect()).unwrap_or_default()
}

// ---------------------------------------------------------------- the fake host

enum Act {
    Reply(Value),
    Fail(ErrorCode, &'static str),
    /// No answer for this long, then the connection ends.
    Silent(Duration),
    /// The connection ends with no answer.
    Close,
}

struct Fake {
    _lock: File,
    calls: Arc<Mutex<Vec<String>>>,
    client: Arc<Mutex<String>>,
}

impl Fake {
    fn calls(&self) -> Vec<String> {
        self.calls.lock().unwrap().clone()
    }
}

/// `host.lock` held by this test, a `host.json` with `SECRET`, and a listener that answers one connection: the `hello` itself, then each command by
/// `script`.
fn fake(d: &Path, caps: &[&str], mut script: impl FnMut(&Command) -> Act + Send + 'static) -> Fake {
    let lock = std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(d.join("host.lock")).unwrap();
    lock.try_lock().unwrap();
    write_host_info(d, &HostInfo { proto: PROTO, pid: 1, token: SECRET.into(), started_at: "x".into(), version: "0.0.0".into(), host_uid: None }).unwrap();
    let listener = transport::listen(d).unwrap();
    let (calls, client) = (Arc::new(Mutex::new(Vec::new())), Arc::new(Mutex::new(String::new())));
    let (c2, cl2) = (calls.clone(), client.clone());
    let caps: Vec<String> = caps.iter().map(|c| c.to_string()).collect();
    std::thread::spawn(move || {
        let end = Instant::now() + Duration::from_secs(20);
        let stream = loop {
            match listener.accept() {
                Ok(s) => break s,
                Err(_) if Instant::now() < end => std::thread::sleep(Duration::from_millis(10)),
                Err(_) => return,
            }
        };
        let _ = stream.set_nonblocking(false);
        let (mut r, mut w) = (&stream, &stream);
        while let Ok(Some(Frame::Req(req))) = read_frame(&mut r) {
            let res = match &req.cmd {
                Command::Hello(h) => {
                    *cl2.lock().unwrap() = h.client.clone();
                    let hello = HelloOk { proto: PROTO, host_version: "0.0.0".into(), pid: 1, sessions: vec![], caps: caps.clone(), runtimes: vec![], nonce: None, host_uid: None, os: None };
                    Response::ok(req.id, &hello)
                }
                cmd => {
                    c2.lock().unwrap().push(serde_json::to_value(cmd).unwrap()["cmd"].as_str().unwrap_or_default().to_string());
                    match script(cmd) {
                        Act::Reply(v) => Response { id: req.id, ok: true, data: Some(v), error: None },
                        Act::Fail(code, text) => Response::err(req.id, code, text),
                        Act::Silent(t) => {
                            std::thread::sleep(t);
                            return;
                        }
                        Act::Close => return,
                    }
                }
            };
            if write_frame(&mut w, &Frame::Res(res)).is_err() {
                return;
            }
        }
    });
    Fake { _lock: lock, calls, client }
}

fn state(stopped_ended: u32, failed: u32, sweeping: bool) -> AutomaticState {
    AutomaticState { stopped: true, since: Some("2026-12-14T10:00:00Z".into()), channel: Some("cli".into()), ended: stopped_ended, failed, sweeping, ..Default::default() }
}

fn stop_ok(s: AutomaticState, ending: u32) -> Value {
    serde_json::to_value(AutomaticStopOk { state: s, ending }).unwrap()
}

/// A script: the stop answers `first`, then each read answers the next of `reads` (the last again and again).
fn scripted(first: Value, reads: Vec<AutomaticState>) -> impl FnMut(&Command) -> Act + Send + 'static {
    let mut n = 0;
    move |cmd| match cmd {
        Command::AutomaticStop(_) => Act::Reply(first.clone()),
        Command::AutomaticGet(_) => {
            let s = reads[n.min(reads.len() - 1)].clone();
            n += 1;
            Act::Reply(serde_json::to_value(s).unwrap())
        }
        _ => Act::Fail(ErrorCode::InvalidArgs, "unexpected"),
    }
}

/// The words every success line carries (AC41), and none of what must never be printed.
fn told_what_still_runs(line: &str) {
    for w in ["Lệnh lấy dữ liệu của monitor và push đã duyệt vẫn chạy", "lần chạy nối với một Việc không bị hủy, dừng ở ranh giới giai đoạn, chạy tiếp khi bật lại, trừ khi host khởi động lại", "Những gì lần chạy đã ghi vẫn còn; hãy xem lại thư mục"] {
        assert!(line.contains(w), "{w} in {line}");
    }
}

// ---------------------------------------------------------------- with a host running

/// AC1: a real host in a temporary folder with a monitor (canary text) and a run of a rule going, and no Desktop connection at all: the command shows the
/// host token only (the CLI, with no proof). Exit 0, one line with the count the sweep ended, no token, no path and no text of the host's work in either
/// stream; the host reads stopped (read by a token-only connection too), and the log holds one event for it. (A due approved rule that does not start is
/// the host tests' AC2: a rule's approval is made by the proven Desktop, which this test never has.)
#[test]
fn the_command_stops_a_running_host_and_prints_one_line_without_a_token_or_a_path() {
    let d = dir("ac1");
    let monitor = HostMonitor { id: "hm-1".into(), name: "CANARY-monitor".into(), prompt: "CANARY-prompt".into(), created_at: "x".into(), ..Default::default() };
    Store::open(&d).unwrap().monitor_put(&monitor, true).unwrap();
    let rt = start(HostOptions::new(&d)).unwrap();
    // a run of a rule, going (made after the start: a start marks what it finds going as lost)
    let store = Store::open(&d).unwrap();
    let root = store.task_create(&NewTask { title: "CANARY-title".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None }, &crate::host::store::Decider::desktop()).unwrap();
    let run = store
        .wfrun_create(&crate::host::store::NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &root.id, ticket: "", decided_by: "rule:hm-1", origin: None, settings: "", stages: &[] }, &crate::host::audit::Signer::test())
        .unwrap();
    let token = read_host_info(&d).unwrap().token;
    let (code, out, err) = go(&d, Entry::App, 30_000);
    assert_eq!(code, 0, "{err}");
    one_line(&out);
    assert!(err.is_empty(), "{err}");
    assert!(out.contains("Đã dừng 1 lần chạy hoặc kiểm tra."), "the sweep's count, after its wait: {out}");
    told_what_still_runs(&out);
    for text in [&out, &err] {
        for secret in [token.as_str(), "CANARY", &*d.to_string_lossy()] {
            assert!(!text.contains(secret), "{secret} in {text}");
        }
    }
    let ended = store.wfrun_get(&run.id).unwrap().unwrap();
    assert_eq!((ended.state, ended.end_reason.as_deref()), (RunState::Cancelled, Some("stop")));
    // read by a connection that shows the token only
    let c = HostClient::connect_as(&d, Duration::from_secs(5), "stop-cli").unwrap();
    let s: AutomaticState = c.call(Command::AutomaticGet(Empty {})).unwrap();
    assert_eq!((s.stopped, s.channel.as_deref(), s.sweeping, s.ended), (true, Some("cli"), false, 1), "the command is a token-only connection: channel cli");
    assert_eq!(logged(&d).matches("\"type\":\"automatic.stopped\"").count(), 1, "one event for the stop");
    drop((c, store));
    rt.stop();
    rt.wait();
    let _ = std::fs::remove_dir_all(&d);
}

/// 12.10 (no key store): the write of the offline stop asks the key store nothing and makes no key row. The control: the same keeper's ordinary
/// signer does ask it, so the count that stays at 0 can move.
#[test]
fn the_offline_write_never_asks_the_key_store() {
    use crate::host::audit::{Class, KeySource, MemKeys};
    let d = made("nokey");
    let store = Store::open_existing(&d).unwrap();
    let (keeper, mem) = (Keeper::new(&d, UID), MemKeys::new());
    keeper.set_source(KeySource::Mem(mem.clone()));
    let state = write_stop(&store, &keeper).unwrap();
    assert!(state.stopped && state.channel.as_deref() == Some("cli"));
    assert!(mem.calls().is_empty(), "no call to the key store: {:?}", mem.calls());
    assert!(mem.names().is_empty(), "no key was made");
    let key_rows: i64 = db(&d).query_row("SELECT COUNT(*) FROM audit_log WHERE kind IN ('key.created', 'key.renewed', 'audit.restarted')", [], |r| r.get(0)).unwrap();
    assert_eq!(key_rows, 0);
    let _ = keeper.signer(&store, Class::Stop);
    assert!(!mem.calls().is_empty(), "the control: an ordinary signer asks the key store");
    let _ = std::fs::remove_dir_all(&d);
}

/// V3-4 (AC123): with no host running, the command's stop removes the starts that wait, and writes no line of its own.
#[test]
fn the_offline_stop_removes_the_starts_that_wait() {
    let d = made("requests");
    let store = Store::open_existing(&d).unwrap();
    store.waiting_add("tk-1", "{}").unwrap();
    write_stop(&store, &Keeper::new(&d, UID)).unwrap();
    let row: (String, Option<String>) = db(&d).query_row("SELECT reason, settings FROM run_requests", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    assert_eq!(row, ("stopped".to_string(), None));
    assert!(!logged(&d).contains("place."));
    let _ = std::fs::remove_dir_all(&d);
}

/// AC6: the 0 line carries the final counts after the `sweeping` wait, the command says `stop-cli` and never `desktop`, and it sends only the stop and
/// the reads.
#[test]
fn the_line_waits_for_the_sweep_and_carries_the_final_counts() {
    let d = made("sweep");
    let f = fake(&d, &[CAP_AUTOMATIC_STOP], scripted(stop_ok(state(0, 0, true), 2), vec![state(1, 0, true), state(2, 0, false)]));
    let (code, out, err) = go(&d, Entry::App, 20_000);
    assert_eq!((code, err.as_str()), (0, ""));
    one_line(&out);
    assert!(out.contains("Đã dừng 2 lần chạy hoặc kiểm tra.") && out.contains("từ 2026-12-14T10:00:00Z"), "{out}");
    told_what_still_runs(&out);
    assert_eq!(f.calls(), ["automatic.stop", "automatic.get", "automatic.get"]);
    assert_eq!(*f.client.lock().unwrap(), "stop-cli");
    assert!(!out.contains(SECRET));
    let _ = std::fs::remove_dir_all(&d);
}

/// A `since` that is not a time is not printed: the line holds no text of the host's but its numbers.
#[test]
fn a_since_that_is_not_a_time_is_left_out_of_the_line() {
    let mut s = state(1, 0, false);
    s.since = Some("\u{1b}[31mHOST-WORDS".into());
    let line = stopped_line(&s, Some((1, 0, 0)));
    assert!(!line.contains("HOST-WORDS") && !line.contains('\u{1b}'), "{line}");
    assert!(line.starts_with("Host đã dừng việc tự chạy."), "{line}");
}

/// AC6: runs the stop could not end: the stopped line, then exit 19 and one line on stderr.
#[test]
fn runs_that_could_not_be_ended_are_told_and_exit_19() {
    let d = made("failed");
    let _f = fake(&d, &[CAP_AUTOMATIC_STOP], scripted(stop_ok(state(0, 0, true), 3), vec![state(1, 2, false)]));
    let (code, out, err) = go(&d, Entry::App, 20_000);
    assert_eq!(code, 19);
    one_line(&out);
    one_line(&err);
    assert!(out.contains("Đã dừng 1 lần chạy hoặc kiểm tra, 2 lần không dừng được."), "{out}");
    let _ = std::fs::remove_dir_all(&d);
}

/// Sec-5: the code is for what THIS call's sweep could not end. A period that already holds a failure (an earlier stop) and a sweep that ended
/// everything exits 0 (the line still shows the period's count).
#[test]
fn a_failure_of_an_earlier_stop_in_the_same_period_does_not_make_this_call_exit_19() {
    let d = made("old-failed");
    let _f = fake(&d, &[CAP_AUTOMATIC_STOP], scripted(stop_ok(state(0, 1, true), 1), vec![state(1, 1, false)]));
    let (code, out, err) = go(&d, Entry::App, 20_000);
    assert_eq!((code, err.as_str()), (0, ""));
    assert!(out.contains("Đã dừng 1 lần chạy hoặc kiểm tra, 1 lần không dừng được."), "the line keeps the period's count: {out}");
    let _ = std::fs::remove_dir_all(&d);
}

/// AC6: a read that fails after the stop answered Ok prints the stop line without counts and exits 0: the stop is stored.
#[test]
fn a_read_that_fails_after_the_stop_answered_prints_the_line_without_counts_and_exits_0() {
    let d = made("readfail");
    let _f = fake(&d, &[CAP_AUTOMATIC_STOP], |cmd| match cmd {
        Command::AutomaticStop(_) => Act::Reply(stop_ok(state(0, 0, true), 1)),
        _ => Act::Close,
    });
    let (code, out, err) = go(&d, Entry::App, 20_000);
    assert_eq!((code, err.as_str()), (0, ""));
    one_line(&out);
    assert!(!out.contains("Đã dừng "), "no count sentence: {out}");
    assert!(out.starts_with("Host đã dừng việc tự chạy"), "{out}");
    told_what_still_runs(&out);
    let _ = std::fs::remove_dir_all(&d);
}

/// AC6 (m3): the wait never passes its budget. A sweep that never ends is reported with the counts so far and how many are still ending.
#[test]
fn the_wait_for_the_sweep_never_passes_the_budget() {
    let d = made("budget");
    let _f = fake(&d, &[CAP_AUTOMATIC_STOP], scripted(stop_ok(state(0, 0, true), 3), vec![state(1, 0, true)]));
    let t = Instant::now();
    let (code, out, err) = go(&d, Entry::App, 1_500);
    assert!(t.elapsed() < Duration::from_secs(4), "{:?}", t.elapsed());
    assert_eq!((code, err.as_str()), (0, ""));
    assert!(out.contains("Đã dừng 1 lần chạy hoặc kiểm tra, còn 2 lần đang dừng."), "{out}");
    let _ = std::fs::remove_dir_all(&d);
}

/// AC6: a host that does not list the cap (a host of the release before): exit 11, the stop is never sent, nothing starts and no file appears.
#[test]
fn a_host_without_the_stop_cap_is_exit_11_and_is_sent_nothing() {
    let d = made("oldhost");
    let f = fake(&d, &[], |_| Act::Fail(ErrorCode::InvalidArgs, "unexpected"));
    let before = names(&d);
    let (code, out, err) = go(&d, Entry::App, 20_000);
    assert_eq!((code, out.as_str()), (11, ""));
    one_line(&err);
    assert!(f.calls().is_empty(), "{:?}", f.calls());
    assert_eq!(names(&d), before, "no file made");
    assert!(!err.contains(SECRET));
    let _ = std::fs::remove_dir_all(&d);
}

/// AC6: no answer in time, and a connection that breaks after the stop was sent, are one code: 17, with the line that says it may have taken effect.
#[test]
fn no_answer_in_time_and_a_broken_connection_are_exit_17() {
    let d = made("silent");
    let _f = fake(&d, &[CAP_AUTOMATIC_STOP], |_| Act::Silent(Duration::from_secs(10)));
    let t = Instant::now();
    let (code, out, err) = go(&d, Entry::App, 700);
    assert_eq!((code, out.as_str()), (17, ""));
    assert!(t.elapsed() < Duration::from_secs(5), "within the budget, not the 20 s of a plain call");
    one_line(&err);
    assert!(err.contains("có thể đã có hiệu lực"), "{err}");
    let _ = std::fs::remove_dir_all(&d);
    let d = made("closed");
    let _f = fake(&d, &[CAP_AUTOMATIC_STOP], |_| Act::Close);
    let (code, out, err) = go(&d, Entry::App, 20_000);
    assert_eq!((code, out.as_str()), (17, ""));
    one_line(&err);
    let _ = std::fs::remove_dir_all(&d);
}

/// AC6: a host error answer is exit 18 and a fixed line by its code, never the host's own words.
#[test]
fn a_host_error_answer_is_exit_18_with_a_fixed_line_and_never_the_hosts_words() {
    let mut lines = Vec::new();
    for (name, code) in [("refused", ErrorCode::Forbidden), ("internal", ErrorCode::Internal)] {
        let d = made(name);
        let _f = fake(&d, &[CAP_AUTOMATIC_STOP], move |_| Act::Fail(code, "HOST-WORDS /Users/secret/path database: no such table"));
        let (c, out, err) = go(&d, Entry::App, 20_000);
        assert_eq!((c, out.as_str()), (18, ""), "{name}");
        one_line(&err);
        for w in ["HOST-WORDS", "/Users/secret", "database", SECRET] {
            assert!(!err.contains(w), "{w} in {err}");
        }
        lines.push(err);
        let _ = std::fs::remove_dir_all(&d);
    }
    assert_ne!(lines[0], lines[1], "a refusal and a failed write say different things");
}

/// AC6: a held lock with no `host.json` is a host that is starting (14), a `host.json` that is not one is 10, a host.json with no listener is 14. None
/// of them writes the state or makes a `host.json`.
#[test]
fn a_held_lock_is_a_host_starting_and_an_unreadable_host_json_is_its_own_code() {
    let d = made("starting");
    let lock = std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(d.join("host.lock")).unwrap();
    lock.try_lock().unwrap();
    let before = names(&d);
    let (code, out, err) = go(&d, Entry::App, 20_000);
    assert_eq!((code, out.as_str()), (14, ""));
    one_line(&err);
    assert_eq!(names(&d), before, "no host.json made, nothing written");
    assert!(!stored(&d).1, "never both a lock refusal and a write");
    std::fs::write(d.join("host.json"), "{ not json").unwrap();
    let (code, _, err) = go(&d, Entry::App, 20_000);
    assert_eq!(code, 10);
    one_line(&err);
    write_host_info(&d, &HostInfo { proto: PROTO, pid: 1, token: SECRET.into(), started_at: "x".into(), version: "0.0.0".into(), host_uid: None }).unwrap();
    let (code, _, err) = go(&d, Entry::App, 20_000);
    assert_eq!(code, 14, "a host.json and nobody listening");
    assert!(!err.contains(SECRET));
    assert!(!stored(&d).1);
    let _ = std::fs::remove_dir_all(&d);
}

// ---------------------------------------------------------------- with no host: the state is written into the store

/// AC37: with no host the command takes the lock, writes the state and its audit row (always unchained, no key store asked) and prints one line; no
/// `host.json` is made, nothing is migrated; a host started afterwards in the folder is stopped, and its `host.started` says so. A second run is
/// harmless.
#[test]
fn with_no_host_the_stop_is_written_into_the_store_and_a_host_started_later_is_stopped() {
    let d = made("offline");
    let before = stored(&d);
    let (code, out, err) = go(&d, Entry::App, 20_000);
    assert_eq!((code, err.as_str()), (0, ""));
    one_line(&out);
    assert!(out.contains("Đã ghi trạng thái dừng vào host.db") && out.contains("không có lần chạy nào đang đi"), "{out}");
    assert!(out.contains("vẫn chạy khi host chạy lại"), "{out}");
    assert!(!names(&d).contains(&"host.json".to_string()), "no host.json");
    let after = stored(&d);
    assert_eq!((after.0, after.1, after.2), (before.0, true, before.2 + 1), "the store is of the same version, stopped, with one row more");
    let c = db(&d);
    let (kind, actor, decider, keyed): (String, String, Option<String>, i64) =
        c.query_row("SELECT kind, actor, decider_id, keyed FROM audit_log ORDER BY num DESC LIMIT 1", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).unwrap();
    assert_eq!((kind.as_str(), actor.as_str(), decider, keyed), ("automatic.stopped", "cli", None, 0), "unchained");
    let key_rows: i64 = c.query_row("SELECT COUNT(*) FROM audit_log WHERE kind IN ('key.created', 'key.renewed', 'audit.restarted')", [], |r| r.get(0)).unwrap();
    assert_eq!(key_rows, 0, "no key was made or renewed: the key store was not asked");
    let by: String = c.query_row("SELECT stopped_by FROM host_guard", [], |r| r.get(0)).unwrap();
    assert_eq!(by, "cli");
    drop(c);
    // the same again: already stopped, exit 0, no second row
    let (code, out2, _) = go(&d, Entry::App, 20_000);
    assert_eq!(code, 0);
    one_line(&out2);
    assert_eq!(stored(&d), after, "no second audit row");
    // a host started afterwards is stopped
    let rt = start(HostOptions::new(&d)).unwrap();
    let c = HostClient::connect(&d).unwrap();
    let s: AutomaticState = c.call(Command::AutomaticGet(Empty {})).unwrap();
    assert!(s.stopped && s.channel.as_deref() == Some("cli"), "{s:?}");
    assert!(logged(&d).contains("\"stopped\":true"), "host.started says it started stopped");
    drop(c);
    rt.stop();
    rt.wait();
    let _ = std::fs::remove_dir_all(&d);
}

/// AC37 (b) and AC6: no data folder, or a folder with no `host.db`, is 13 and nothing is made: no folder, no `host.lock`, no store.
#[test]
fn no_data_folder_or_no_host_db_is_exit_13_and_nothing_is_made() {
    let gone = std::env::temp_dir().join(format!("ikh-sc-gone-{}", std::process::id() % 100000));
    let _ = std::fs::remove_dir_all(&gone);
    let (code, out, err) = go(&gone, Entry::App, 20_000);
    assert_eq!((code, out.as_str()), (13, ""));
    one_line(&err);
    assert!(!gone.exists(), "the folder was not made");
    let d = dir("nostore");
    let (code, _, _) = go(&d, Entry::Headless, 20_000);
    assert_eq!(code, 13);
    assert!(names(&d).is_empty(), "{:?}", names(&d));
    let _ = std::fs::remove_dir_all(&d);
}

/// AC37 (a): a store newer than the command is 12 ("cập nhật ikeTerm-host") and unchanged; a store of the release before (d) is 15, not migrated,
/// with the words of its own entry.
#[test]
fn a_newer_store_is_exit_12_and_an_older_one_is_exit_15_and_neither_is_changed() {
    let d = dir("newer");
    drop(Store::open_steps(&d, &super::super::store::steps_one_ahead()).unwrap());
    std::fs::write(d.join(UID_FILE), format!("{UID}\n")).unwrap();
    let before = (stored(&d), names(&d));
    let (code, out, err) = go(&d, Entry::App, 20_000);
    assert_eq!((code, out.as_str()), (12, ""));
    assert!(err.contains("cập nhật ikeTerm-host"), "{err}");
    one_line(&err);
    assert_eq!(stored(&d), before.0);
    let _ = std::fs::remove_dir_all(&d);

    let d = dir("older");
    drop(Store::open_steps(&d, &super::super::store::steps_one_behind()).unwrap());
    std::fs::write(d.join(UID_FILE), format!("{UID}\n")).unwrap();
    let v = stored(&d).0;
    let (code, out, err) = go(&d, Entry::App, 20_000);
    assert_eq!((code, out.as_str()), (15, ""));
    assert!(err.contains("mở ikeTerm một lần"), "{err}");
    let (code, _, err) = go(&d, Entry::Headless, 20_000);
    assert_eq!(code, 15);
    assert!(err.contains("chạy iketerm-host run một lần") && !err.contains("mở ikeTerm"), "{err}");
    assert_eq!(stored(&d).0, v, "not migrated");
    assert!(!stored(&d).1);
    let _ = std::fs::remove_dir_all(&d);
}

/// AC37 (e): a `host.db` of another user is 16, before the lock is taken: writes nothing and makes no `host.lock`.
#[cfg(unix)]
#[test]
fn a_host_db_of_another_user_is_exit_16_before_any_lock_or_write() {
    let d = made("owner");
    let before = names(&d);
    crate::host::store::EFFECTIVE_UID.with(|c| c.set(Some(u32::MAX - 7)));
    let (code, out, err) = go(&d, Entry::App, 20_000);
    crate::host::store::EFFECTIVE_UID.with(|c| c.set(None));
    assert_eq!((code, out.as_str()), (16, ""));
    one_line(&err);
    assert_eq!(names(&d), before, "no host.lock made");
    assert!(!stored(&d).1);
    let _ = std::fs::remove_dir_all(&d);
}

/// A store with no host id (no `host.uid`) cannot name the audit's host: the write is refused as a store failure (exit 1) and the state stays running.
#[test]
fn a_store_with_no_host_id_is_exit_1_and_stays_running() {
    let d = dir("nouid");
    drop(Store::open(&d).unwrap());
    let (code, out, err) = go(&d, Entry::App, 20_000);
    assert_eq!((code, out.as_str()), (1, ""));
    one_line(&err);
    assert!(!stored(&d).1);
    let _ = std::fs::remove_dir_all(&d);
}

// ---------------------------------------------------------------- arguments and folders

fn args(a: &[&str]) -> Vec<String> {
    a.iter().map(|s| s.to_string()).collect()
}

/// AC7: `--data-dir` with no value or an empty one, a second flag, and any other word after the command are the usage error; `--data-dir` is
/// honoured over the default folder.
#[test]
fn the_arguments_after_the_command_are_strict() {
    let home = Some(PathBuf::from("/home/x/.iketerm"));
    assert_eq!(folder(&args(&[]), home.clone(), &mut std::io::sink()), Ok(PathBuf::from("/home/x/.iketerm")));
    assert_eq!(folder(&args(&["--data-dir", "/elsewhere"]), home.clone(), &mut std::io::sink()), Ok(PathBuf::from("/elsewhere")));
    for bad in [&["--data-dir"][..], &["--data-dir", ""], &["--data-dir", "/a", "--data-dir", "/b"], &["--data-dir", "/a", "extra"], &["--nonsense"], &["--data-dir=/a"], &["x"]] {
        assert_eq!(folder(&args(bad), home.clone(), &mut std::io::sink()), Err(2), "{bad:?}");
    }
    let mut said = Vec::new();
    assert_eq!(folder(&args(&[]), None, &mut said), Err(2), "no home folder");
    // Sec-6: both lines go through `tr` like the others (the tests run in the app's default language, Vietnamese)
    assert!(String::from_utf8(said).unwrap().starts_with("stop-automatic: không có --data-dir"), "the no-home line is in the app's language");
    let mut said = Vec::new();
    assert_eq!(folder(&args(&["--nonsense"]), None, &mut said), Err(2));
    assert!(String::from_utf8(said).unwrap().contains("stop-automatic [--data-dir <thư mục>]"), "the usage line is written to the stream it is given, in the app's language");
}

/// AC7: without `--data-dir`, `iketerm-host stop-automatic` takes the folder `iketerm-host run` takes: both arms of `host_cli` ask `host_data_dir`.
#[test]
fn the_headless_stop_without_a_data_dir_uses_the_folder_run_uses() {
    let os = |s: &str| Some(std::ffi::OsString::from(s));
    let none: Vec<String> = vec![];
    // the folder `run` gets, and the folder the stop's `folder` gets from the same default
    let default = crate::host_data_dir(&none, os("/home/x"), None);
    assert_eq!(default, Some(PathBuf::from("/home/x/.iketerm")));
    assert_eq!(folder(&none, default.clone(), &mut std::io::sink()), Ok(PathBuf::from("/home/x/.iketerm")));
    // an explicit folder wins in both, USERPROFILE is the fallback of both
    assert_eq!(crate::host_data_dir(&args(&["--data-dir", "/elsewhere"]), os("/home/x"), None), Some(PathBuf::from("/elsewhere")));
    assert_eq!(crate::host_data_dir(&none, None, os("C:/Users/x")), Some(PathBuf::from("C:/Users/x/.iketerm")));
    assert_eq!(crate::host_data_dir(&none, None, None), None);
    // and the two arms of `host_cli` take their default from it, not from a copy
    let src = include_str!("../../lib.rs");
    let body = &src[src.find("pub fn host_cli").unwrap()..];
    let body = &body[..body.find("
}
").unwrap()];
    assert_eq!(body.matches("host_data_dir(").count(), 1, "one resolver: {body}");
    assert!(body.contains("Some(\"run\" | \"--host\")") && body.contains("let Some(d) = dir()") && body.contains("host::stop_cli::folder(&args[1..], dir(),"));
}

/// AC7 and AC35: the door of `iketerm-host` and the app's own door exit 13 for an existing folder with no `host.db`, and 2 for a missing value; an
/// argument the app does not know starts the app as before (None). The command never opens a window.
#[test]
fn both_doors_take_the_command_and_the_app_starts_for_anything_else() {
    let d = dir("doors");
    let dd = d.to_string_lossy().into_owned();
    assert_eq!(crate::host_cli(args(&["stop-automatic", "--data-dir", &dd])), 13);
    assert_eq!(crate::host_cli(args(&["stop-automatic", "--data-dir", ""])), 2);
    assert_eq!(crate::host_cli(args(&["stop-automatic", "--data-dir"])), 2);
    assert_eq!(crate::host_cli(args(&["stop-automatic", "--nonsense"])), 2);
    assert!(names(&d).is_empty());
    #[cfg(feature = "gui")]
    {
        assert_eq!(crate::cli_with(&args(&["iketerm", "stop-automatic", "--data-dir", &dd])), Some(13));
        assert_eq!(crate::cli_with(&args(&["iketerm", "stop-automatic", "--data-dir", ""])), Some(2));
        assert_eq!(crate::cli_with(&args(&["iketerm", "stop-automatic", "--data-dir"])), Some(2));
        assert_eq!(crate::cli_with(&args(&["iketerm", "stop-automatic", "--nonsense"])), Some(2));
        assert_eq!(crate::cli_with(&args(&["iketerm", "--nonsense"])), None, "anything else starts the app");
        assert_eq!(crate::cli_with(&args(&["iketerm"])), None);
    }
    assert!(names(&d).is_empty(), "no door made a file");
    assert!(include_str!("../../lib.rs").contains("| stop-automatic [--data-dir <dir>] | version"), "the usage line lists the command");
    let _ = std::fs::remove_dir_all(&d);
}

/// AC7 (C-BL2): the app's default folder is the home folder joined with `.iketerm` (`.iketerm-dev` in a debug build), never canonicalized, so its
/// pipe name is the one the app's own host listens on; the Windows rule reads `USERPROFILE` first. On Windows a canonical path is `\\?\C:\...`, which
/// hashes to another pipe name: the test pins that the two differ, which is why the folder is never canonicalized.
#[test]
fn the_apps_default_folder_is_the_one_its_host_listens_on() {
    let os = |s: &str| Some(OsString::from(s));
    assert_eq!(app_folder(os("/home/x"), None, false, false), Some(PathBuf::from("/home/x/.iketerm")));
    assert_eq!(app_folder(os("/home/x"), None, false, true), Some(PathBuf::from("/home/x/.iketerm-dev")), "a debug build has its own folder");
    assert_eq!(app_folder(None, None, false, false), None, "no home folder");
    assert_eq!(app_folder(os(""), os("/ignored"), false, false), None, "an empty variable is none, and USERPROFILE is a Windows variable");
    // Windows: USERPROFILE first, then HOME (an MSYS HOME does not win)
    let profile = r"C:\Users\Ada";
    let win = app_folder(os("/c/Users/ada"), os(profile), true, false).unwrap();
    assert_eq!(win, PathBuf::from(profile).join(".iketerm"));
    assert_eq!(app_folder(os("/c/Users/ada"), os(""), true, false), Some(PathBuf::from("/c/Users/ada").join(".iketerm")));
    assert_eq!(transport::pipe_name(&win), transport::pipe_name(&PathBuf::from(profile).join(".iketerm")), "the folder the app gives its host");
    assert_ne!(transport::pipe_name(&win), transport::pipe_name(Path::new(r"\\?\C:\Users\Ada\.iketerm")), "a canonical Windows path is another pipe");
}

/// Output that takes a second handle on `host.lock` when the command writes, which it does while it holds the lock.
#[cfg(unix)]
struct Holding<'a>(&'a Path, Option<std::fs::File>);

#[cfg(unix)]
impl std::io::Write for Holding<'_> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        if self.1.is_none() {
            self.1 = Some(super::super::lifecycle::second_handle(self.0));
        }
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[cfg(unix)]
#[test]
fn a_stop_leaves_the_lock_free_while_its_file_is_still_open_elsewhere() {
    let d = made("released");
    let mut out = Holding(&d, None);
    assert_eq!(run_with(&d, Entry::App, &mut out, &mut Vec::new()), 0);
    assert!(out.1.is_some(), "a second handle was taken");
    assert_eq!(go(&d, Entry::App, 20_000).0, 0, "the next call finds no host");
    let _ = std::fs::remove_dir_all(&d);
}
