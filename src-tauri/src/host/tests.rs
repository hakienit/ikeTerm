use super::*;
use std::collections::BTreeMap;
use std::sync::mpsc;

#[derive(Default)]
struct Log(Mutex<Vec<(String, String)>>);

impl Observer for Log {
    fn lifecycle(&self, session: &str, kind: &str, _: Value) {
        self.0.lock().unwrap().push((session.to_string(), kind.to_string()));
    }
}

impl Log {
    fn kinds(&self, session: &str) -> Vec<String> {
        self.0.lock().unwrap().iter().filter(|(s, k)| s == session && !k.starts_with("client.")).map(|(_, k)| k.clone()).collect()
    }
}

fn host_with(ring: usize) -> (Host, Arc<Log>) {
    let log = Arc::new(Log::default());
    (Host::new(log.clone(), ring), log)
}

fn spawn_args(session: &str, argv: &[String]) -> Spawn {
    Spawn { session: session.into(), cols: 80, rows: 24, argv: argv.to_vec(), cwd: None, env: BTreeMap::new(), env_remove: vec![], allow_env: None }
}

/// The same program for every system: what a test wants, spelled for the shell each one has.
fn on(unix: &[&str], windows: &[&str]) -> Vec<String> {
    (if cfg!(windows) { windows } else { unix }).iter().map(|s| s.to_string()).collect()
}

/// Prints `tick N` five times a second, forever.
fn ticker() -> Vec<String> {
    on(
        &["sh", "-c", "i=0; while :; do echo tick $i; i=$((i+1)); sleep 0.2; done"],
        &["powershell", "-NoProfile", "-Command", "$i=0; while ($true) { 'tick ' + $i; $i++; Start-Sleep -Milliseconds 200 }"],
    )
}

fn sleeper() -> Vec<String> {
    on(&["sh", "-c", "sleep 60"], &["powershell", "-NoProfile", "-Command", "Start-Sleep -Seconds 60"])
}

fn wait_until(secs: u64, what: &str, mut f: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(secs);
    while Instant::now() < end {
        if f() {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("gave up waiting for {what}");
}

/// What a client attaching at `since` receives as a replay: the answer and the text.
fn replay(h: &Host, session: &str, since: u64) -> (AttachOk, String) {
    let (tx, rx) = mpsc::channel();
    let ok = h.attach(session, 9000, since, false, tx).unwrap();
    h.detach(session, 9000).unwrap();
    let text: String = rx.try_iter().filter_map(|e| if let Event::Output { text, .. } = e { Some(text) } else { None }).collect();
    (ok, text)
}

fn info(h: &Host, session: &str) -> SessionInfo {
    h.list().into_iter().find(|s| s.session == session).unwrap()
}

fn code(r: Result<impl std::fmt::Debug, ErrorBody>) -> ErrorCode {
    r.unwrap_err().code
}

/// A session of a run of the host starts from the allowed environment, a terminal tab from the host's own (IKE-272).
#[test]
fn a_session_asked_for_the_allowed_environment_does_not_inherit_the_rest_of_the_hosts() {
    use crate::host::runtime::claude::envallow::tests::leaked_name;
    let leaked = leaked_name();
    // one variable on one line: a whole listing through a small console is not read the same on every platform
    let shown = format!("MARK[{}]", std::env::var(&leaked).unwrap());
    let argv = on(&["sh", "-c", &format!("echo \"MARK[${leaked}]\"")], &["cmd", "/c", &format!("echo MARK[%{leaked}%]")]);
    let (h, _) = host_with(RING_BYTES);
    let run = |session: &str, allow: Option<Vec<String>>| {
        h.spawn(&Spawn { allow_env: allow, ..spawn_args(session, &argv) }).unwrap();
        wait_until(15, "the session to end", || info(&h, session).observed == Observed::Exited);
        replay(&h, session, 0).1
    };
    let tab = run("tab", None);
    assert!(tab.contains(&shown), "a terminal tab has {leaked}: {tab}");
    let agent = run("agent", Some(vec![]));
    assert!(agent.contains("MARK[") && !agent.contains(&shown), "a run of the host does not have {leaked}: {agent}");
}

#[test]
fn a_session_that_ends_is_recorded_with_its_exit_code_and_its_output() {
    let (h, log) = host_with(RING_BYTES);
    let argv = on(&["sh", "-c", "echo hello; exit 3"], &["cmd", "/c", "echo hello& exit 3"]);
    assert!(h.spawn(&spawn_args("one", &argv)).unwrap().pid.is_some());
    wait_until(15, "the session to end", || info(&h, "one").observed == Observed::Exited);
    let i = info(&h, "one");
    assert_eq!((i.exit_code, i.desired), (Some(3), Desired::Running));
    assert!(i.exited_at.is_some());
    assert!(replay(&h, "one", 0).1.contains("hello"));
    assert_eq!(log.kinds("one"), ["session.spawned", "session.running", "session.exited"]);
}

#[test]
fn output_with_no_client_attached_keeps_flowing_and_is_kept() {
    // On Windows this is the ConPTY cursor query: without the host's answer the session stalls on its first line.
    let (h, _) = host_with(RING_BYTES);
    h.spawn(&spawn_args("tick", &ticker())).unwrap();
    wait_until(20, "several ticks with nobody attached", || replay(&h, "tick", 0).1.matches("tick").count() >= 3);
    h.stop_all(Duration::from_secs(10));
}

#[test]
fn an_attached_client_gets_the_replay_then_every_new_byte_once_in_order() {
    let (h, _) = host_with(RING_BYTES);
    h.spawn(&spawn_args("tick", &ticker())).unwrap();
    wait_until(20, "some output", || info(&h, "tick").next_seq > 0);
    let (tx, rx) = mpsc::channel();
    let ok = h.attach("tick", 1, 0, false, tx).unwrap();
    assert!(!ok.truncated && ok.from_seq == 0);
    // listen until a few more lines have come (a slow runner takes its time), checking each event on arrival
    let (mut next, mut got) = (0u64, String::new());
    let end = Instant::now() + Duration::from_secs(30);
    while got.matches("tick").count() < 4 && Instant::now() < end {
        if let Ok(Event::Output { seq, end, text, .. }) = rx.recv_timeout(Duration::from_millis(200)) {
            assert_eq!(seq, next, "no gap and no repeat");
            assert!(end >= seq + text.len() as u64, "end covers the text, and more when questions were taken out");
            next = end;
            got.push_str(&text);
        }
    }
    h.detach("tick", 1).unwrap();
    h.stop_all(Duration::from_secs(10));
    let (_, all) = replay(&h, "tick", 0);
    assert!(all.starts_with(&got), "what the client saw is the start of what the host kept");
    assert!(got.matches("tick").count() >= 4, "{got:?}");
}

#[test]
fn attaching_from_where_you_left_off_gets_only_what_is_new() {
    let (h, _) = host_with(RING_BYTES);
    h.spawn(&spawn_args("tick", &ticker())).unwrap();
    wait_until(20, "some output", || info(&h, "tick").next_seq > 20);
    let (first, _) = replay(&h, "tick", 0);
    std::thread::sleep(Duration::from_millis(700));
    // Stopped first: a running ticker would print between the two replays below and the tail would no longer end the whole.
    h.stop_all(Duration::from_secs(10));
    let (second, tail) = replay(&h, "tick", first.next_seq);
    assert_eq!((second.from_seq, second.truncated), (first.next_seq, false));
    let (_, all) = replay(&h, "tick", 0);
    // (a replay leaves out terminal questions, so offsets in its text are not byte offsets: compare the end, not the position)
    assert!(!tail.is_empty() && all.ends_with(&tail), "the tail is the end of the whole replay");
}

#[test]
fn a_small_ring_drops_the_old_output_and_says_so() {
    let (h, _) = host_with(64);
    h.spawn(&spawn_args("tick", &ticker())).unwrap();
    wait_until(20, "more than the ring holds", || info(&h, "tick").next_seq > 200);
    let (ok, text) = replay(&h, "tick", 0);
    assert!(ok.truncated && ok.from_seq > 0);
    assert!(text.len() <= 64 && !text.is_empty());
    assert_eq!(info(&h, "tick").buffer_bytes, 64);
    h.stop_all(Duration::from_secs(10));
}

#[test]
fn stopping_is_asked_at_once_and_confirmed_only_when_the_process_is_gone() {
    let (h, log) = host_with(RING_BYTES);
    h.spawn(&spawn_args("long", &sleeper())).unwrap();
    h.kill("long").unwrap();
    let i = info(&h, "long");
    assert_eq!(i.desired, Desired::Stopped, "asked at once");
    wait_until(20, "the session to be gone", || info(&h, "long").observed == Observed::Exited);
    assert_eq!(log.kinds("long"), ["session.spawned", "session.running", "session.stop_requested", "session.exited"]);
    h.kill("long").unwrap(); // stopping what has stopped is not an error
}

#[test]
fn a_running_session_id_is_taken_and_an_ended_one_can_be_used_again() {
    let (h, _) = host_with(RING_BYTES);
    h.spawn(&spawn_args("x", &sleeper())).unwrap();
    assert_eq!(code(h.spawn(&spawn_args("x", &sleeper()))), ErrorCode::Exists);
    h.stop_all(Duration::from_secs(10));
    let argv = on(&["sh", "-c", "echo again"], &["cmd", "/c", "echo again"]);
    h.spawn(&spawn_args("x", &argv)).unwrap();
    wait_until(15, "the new run to end", || info(&h, "x").observed == Observed::Exited && replay(&h, "x", 0).1.contains("again"));
    assert_eq!(h.list().len(), 1);
}

#[test]
fn what_is_not_valid_or_not_there_is_an_error_with_a_code() {
    let (h, _) = host_with(RING_BYTES);
    assert_eq!(code(h.spawn(&spawn_args("", &ticker()))), ErrorCode::InvalidArgs);
    assert_eq!(code(h.spawn(&spawn_args("a b", &ticker()))), ErrorCode::InvalidArgs);
    assert_eq!(code(h.spawn(&Spawn { cols: 0, ..spawn_args("a", &ticker()) })), ErrorCode::InvalidArgs);
    assert_eq!(code(h.spawn(&spawn_args("nope", &["/no/such/program".to_string()]))), ErrorCode::SpawnFailed);
    assert_eq!(h.list().len(), 0, "a failed spawn leaves nothing behind");
    assert_eq!(code(h.write("ghost", "x")), ErrorCode::NotFound);
    assert_eq!(code(h.resize("ghost", 80, 24)), ErrorCode::NotFound);
    assert_eq!(code(h.kill("ghost")), ErrorCode::NotFound);
    assert_eq!(code(h.detach("ghost", 1)), ErrorCode::NotFound);
    let (tx, _rx) = mpsc::channel();
    assert_eq!(code(h.attach("ghost", 1, 0, false, tx)), ErrorCode::NotFound);
    h.spawn(&spawn_args("real", &sleeper())).unwrap();
    assert_eq!(code(h.resize("real", 0, 24)), ErrorCode::InvalidArgs);
    h.resize("real", 100, 30).unwrap();
    assert_eq!((info(&h, "real").cols, info(&h, "real").rows), (100, 30));
    h.stop_all(Duration::from_secs(10));
    assert_eq!(code(h.write("real", "x")), ErrorCode::InvalidArgs, "writing to an ended session");
}

#[test]
fn what_a_client_types_reaches_the_program() {
    let (h, _) = host_with(RING_BYTES);
    let argv = on(&["sh", "-c", "read x; echo GOT-$x"], &["powershell", "-NoProfile", "-Command", "$x = Read-Host; Write-Output ('GOT-' + $x)"]);
    h.spawn(&spawn_args("ask", &argv)).unwrap();
    std::thread::sleep(Duration::from_millis(500));
    h.write("ask", "abc\r").unwrap();
    wait_until(20, "the program to answer", || replay(&h, "ask", 0).1.contains("GOT-abc"));
    h.stop_all(Duration::from_secs(10));
}

#[test]
fn the_environment_is_what_the_client_asked_for() {
    let (h, _) = host_with(RING_BYTES);
    // the host process's own variable, which the client asks to drop; no other test reads it
    unsafe { std::env::set_var("IKETERM_HOST_TEST_DROP", "dropped") };
    let mut a = spawn_args("env", &on(&["sh", "-c", "echo SET=$IKETERM_HOST_TEST_SET DROP=$IKETERM_HOST_TEST_DROP TERM=$TERM"], &["cmd", "/c", "echo SET=%IKETERM_HOST_TEST_SET% DROP=%IKETERM_HOST_TEST_DROP% TERM=%TERM%"]));
    a.env.insert("IKETERM_HOST_TEST_SET".into(), "yes".into());
    a.env_remove.push("IKETERM_HOST_TEST_DROP".into());
    h.spawn(&a).unwrap();
    wait_until(15, "the output", || replay(&h, "env", 0).1.contains("SET=yes"));
    let text = replay(&h, "env", 0).1;
    assert!(!text.contains("DROP=dropped"), "{text:?}");
    if !cfg!(windows) {
        assert!(text.contains("TERM=xterm-256color"), "{text:?}");
    }
}

#[cfg(unix)]
#[test]
fn the_host_answers_the_cursor_query_only_when_no_client_is_attached() {
    // The program asks where the cursor is, then echoes the six bytes it gets back.
    let ask = "stty raw -echo; printf '\\033[6n'; dd bs=1 count=6 2>/dev/null | od -c | head -1; echo END";
    let argv = ["sh".to_string(), "-c".to_string(), ask.to_string()];
    let (h, _) = host_with(RING_BYTES);
    h.spawn(&spawn_args("none", &argv)).unwrap();
    wait_until(10, "the host's answer", || replay(&h, "none", 0).1.contains("END"));
    let text = replay(&h, "none", 0).1;
    assert!(text.contains("1   ;   1   R") || text.contains("1 ; 1 R") || text.contains(";"), "the program got the host's 1;1: {text:?}");
    // with a client attached the host stays silent: the program keeps waiting until the client's own terminal answers
    let (tx, rx) = mpsc::channel();
    h.spawn(&spawn_args("some", &argv)).unwrap();
    h.attach("some", 1, 0, true, tx).unwrap();
    std::thread::sleep(Duration::from_millis(800));
    let seen: String = rx.try_iter().filter_map(|e| if let Event::Output { text, .. } = e { Some(text) } else { None }).collect();
    assert!(!seen.contains("END"), "no answer from the host while a client is attached: {seen:?}");
    h.write("some", "\x1b[9;9R").unwrap();
    wait_until(10, "the client's answer to arrive", || info(&h, "some").observed == Observed::Exited || replay(&h, "some", 0).1.contains("END"));
    h.stop_all(Duration::from_secs(10));
}

#[cfg(unix)]
#[test]
fn a_replay_leaves_out_the_questions_a_terminal_would_answer() {
    let (h, _) = host_with(RING_BYTES);
    let argv = ["sh".to_string(), "-c".to_string(), "printf 'a\\033[6nb\\033[cc'; sleep 30".to_string()];
    h.spawn(&spawn_args("q", &argv)).unwrap();
    wait_until(10, "the output", || info(&h, "q").next_seq >= 8);
    let (_, text) = replay(&h, "q", 0);
    // the terminal itself echoes the host's typed-in answers (`^[[1;1R`): that is input, not a question
    assert!(text.starts_with("abc") && !text.contains("\x1b[6n") && !text.contains("\x1b[c"), "the queries are not replayed: {text:?}");
    h.stop_all(Duration::from_secs(10));
}

// ---- the event log (IKE-90) ----

mod log {
    use super::super::agentwatch::AgentWatcher;
    use super::super::eventlog::{EventLog, Limits};
    use super::*;
    use chrono::{DateTime, Local, TimeZone};
    use serde_json::json;

    type Now = Arc<Mutex<DateTime<Local>>>;

    fn at(y: i32, m: u32, d: u32) -> DateTime<Local> {
        Local.with_ymd_and_hms(y, m, d, 12, 0, 0).unwrap()
    }

    fn dir(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("iketerm-eventlog-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    fn open(d: &std::path::Path, limits: Limits, now: &Now) -> Arc<EventLog> {
        let n = now.clone();
        EventLog::open_with(d, 77, limits, Box::new(move || *n.lock().unwrap())).unwrap()
    }

    fn clock(t: DateTime<Local>) -> Now {
        Arc::new(Mutex::new(t))
    }

    fn lines(d: &std::path::Path, day: &str) -> Vec<Value> {
        std::fs::read_to_string(d.join(format!("{day}.jsonl"))).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect()
    }

    #[test]
    fn an_event_is_one_json_line_with_the_fields_of_the_spec() {
        let (d, now) = (dir("line"), clock(at(2026, 12, 2)));
        let log = open(&d, Limits::default(), &now);
        assert_eq!(log.append(Some("tab-1"), "session.spawned", json!({ "argv0": "claude", "cwd": "/r/app" })).unwrap(), 1);
        assert_eq!(log.append(None, "host.started", json!({})).unwrap(), 2);
        let l = lines(&d, "2026-12-02");
        assert_eq!(l.len(), 2);
        assert_eq!((l[0]["v"].clone(), l[0]["seq"].clone(), l[0]["host"].clone(), l[0]["session"].clone(), l[0]["type"].clone()), (json!(1), json!(1), json!(77), json!("tab-1"), json!("session.spawned")));
        assert_eq!(l[0]["data"], json!({ "argv0": "claude", "cwd": "/r/app" }));
        assert!(l[1]["session"].is_null());
        let ts = l[0]["ts"].as_str().unwrap();
        assert!(ts.ends_with('Z') && ts.len() == 24 && ts.as_bytes()[10] == b'T', "{ts}");
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_page_is_the_newest_events_below_a_seq_or_the_oldest_above_one_and_each_day_has_the_cost_of_its_ended_runs() {
        let (d, now) = (dir("page"), clock(at(2026, 12, 2)));
        let log = open(&d, Limits::default(), &now);
        let run = |id: &str, cost: Option<f64>| json!({ "task": "tk", "execution": { "id": id, "costUsd": cost } });
        log.append(None, "execution.usage", run("ex-1", Some(0.5))).unwrap(); // 1: the cost so far, not counted
        log.append(None, "execution.exited", run("ex-1", Some(0.5))).unwrap(); // 2
        log.append(Some("s"), "agent.status", json!({})).unwrap(); // 3
        *now.lock().unwrap() = at(2026, 12, 3);
        log.append(None, "execution.exited", run("ex-2", Some(0.25))).unwrap(); // 4
        log.append(None, "execution.exited", run("ex-3", None)).unwrap(); // 5: a run with no cost
        log.append(Some("s"), "agent.status", json!({})).unwrap(); // 6
        let seqs = |v: &[Value]| v.iter().map(|e| e["seq"].as_u64().unwrap()).collect::<Vec<_>>();
        let all = |_: &Value| true;
        let (newest, days, head) = log.page(None, None, 2, all);
        assert_eq!(head, 6);
        assert_eq!(seqs(&newest), [5, 6]);
        assert_eq!(newest[0]["day"], "2026-12-03");
        assert_eq!(days, [("2026-12-03".to_string(), 0.25, 1)], "only the files read");
        let (older, days, _) = log.page(None, Some(5), 3, all);
        assert_eq!(seqs(&older), [2, 3, 4], "below 5, across the day");
        assert_eq!(days, [("2026-12-03".to_string(), 0.25, 1), ("2026-12-02".to_string(), 0.5, 1)], "the day totals whatever the filter");
        let not_status = |v: &Value| v["type"] != "agent.status";
        let (filtered, _, _) = log.page(None, None, 3, not_status);
        let (none, _, head) = log.page(None, None, 3, |_| false);
        assert_eq!((none.len(), head), (0, 6), "an empty page still says where the log is");
        assert_eq!(log.page(Some(head), None, 3, |_| false).1.len(), 1, "what is new is read from the newest file only");
        assert_eq!(seqs(&filtered), [2, 4, 5], "the filter is applied before the limit");
        let (newer, _, _) = log.page(Some(3), None, 2, all);
        assert_eq!(seqs(&newer), [4, 5], "above 3, oldest first");
        assert!(log.page(Some(6), None, 10, all).0.is_empty());
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn seq_goes_on_after_a_restart_and_across_days() {
        let (d, now) = (dir("seq"), clock(at(2026, 12, 2)));
        let log = open(&d, Limits::default(), &now);
        log.append(None, "a", json!({})).unwrap();
        log.append(None, "b", json!({})).unwrap();
        *now.lock().unwrap() = at(2026, 12, 3);
        assert_eq!(log.append(None, "c", json!({})).unwrap(), 3, "a new day is a new file, the same count");
        assert_eq!((lines(&d, "2026-12-02").len(), lines(&d, "2026-12-03").len()), (2, 1));
        let again = open(&d, Limits::default(), &now);
        assert_eq!(again.append(None, "d", json!({})).unwrap(), 4, "a new host carries on");
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_line_cut_by_a_crash_is_skipped_and_does_not_swallow_the_next_event() {
        let (d, now) = (dir("cut"), clock(at(2026, 12, 2)));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("2026-12-02.jsonl"), "{\"v\":1,\"seq\":1,\"type\":\"a\",\"data\":{}}\n{\"v\":1,\"seq\":2,\"type\":\"b\",\"da").unwrap();
        let log = open(&d, Limits::default(), &now);
        assert_eq!(log.append(None, "c", json!({})).unwrap(), 2, "the cut line had no seq of its own to keep");
        let text = std::fs::read_to_string(d.join("2026-12-02.jsonl")).unwrap();
        assert_eq!(text.lines().count(), 3);
        let seqs: Vec<u64> = log.tail(0, 10).iter().map(|v| v["seq"].as_u64().unwrap()).collect();
        assert_eq!(seqs, [1, 2], "the cut line is not an event; the new one is intact");
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn tail_gives_what_is_newer_than_since_in_order_and_up_to_the_limit() {
        let (d, now) = (dir("tail"), clock(at(2026, 12, 2)));
        let log = open(&d, Limits::default(), &now);
        for i in 0..3 {
            log.append(None, "x", json!({ "i": i })).unwrap();
        }
        *now.lock().unwrap() = at(2026, 12, 3);
        for i in 3..6 {
            log.append(None, "x", json!({ "i": i })).unwrap();
        }
        let seqs = |since, limit| log.tail(since, limit).iter().map(|v| v["seq"].as_u64().unwrap()).collect::<Vec<_>>();
        assert_eq!(seqs(0, 100), [1, 2, 3, 4, 5, 6]);
        assert_eq!(seqs(2, 100), [3, 4, 5, 6], "across the two days");
        assert_eq!(seqs(4, 100), [5, 6], "only the newest file is read");
        assert_eq!(seqs(0, 2), [1, 2]);
        assert_eq!(seqs(6, 10), Vec::<u64>::new());
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn files_older_than_the_retention_go_and_the_rest_stay() {
        let (d, now) = (dir("keep"), clock(at(2026, 12, 2)));
        std::fs::create_dir_all(&d).unwrap();
        for day in ["2026-10-01", "2026-11-01", "2026-11-02", "2026-12-01"] {
            std::fs::write(d.join(format!("{day}.jsonl")), "{\"seq\":1}\n").unwrap();
        }
        std::fs::write(d.join("notes.txt"), "not a log").unwrap();
        let log = open(&d, Limits::default(), &now); // opening prunes
        let left: Vec<String> = { let mut v: Vec<String> = std::fs::read_dir(&d).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect(); v.sort(); v };
        // 2026-11-01 is 31 days before 12-02: gone. 11-02 is 30: kept.
        assert_eq!(left, ["2026-11-02.jsonl", "2026-12-01.jsonl", "notes.txt"]);
        assert_eq!(log.prune(), 0, "nothing more to remove");
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn over_the_size_cap_the_oldest_files_go_first_and_today_stays() {
        let (d, now) = (dir("cap"), clock(at(2026, 12, 5)));
        std::fs::create_dir_all(&d).unwrap();
        for day in ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-05"] {
            std::fs::write(d.join(format!("{day}.jsonl")), "x".repeat(1000)).unwrap();
        }
        let log = open(&d, Limits { retention_days: 30, max_bytes: 2500 }, &now);
        assert_eq!(log.prune(), 0, "the first prune already ran when it was opened");
        let mut left: Vec<String> = std::fs::read_dir(&d).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        left.sort();
        assert_eq!(left, ["2026-12-03.jsonl", "2026-12-05.jsonl"].map(String::from), "{left:?}");
        // a cap so small that only today's file is left still keeps today's
        let tiny = open(&d, Limits { retention_days: 30, max_bytes: 1 }, &now);
        tiny.prune();
        assert!(d.join("2026-12-05.jsonl").exists());
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_session_left_open_by_a_dead_host_is_reconciled_once() {
        let (d, now) = (dir("reconcile"), clock(at(2026, 12, 2)));
        let log = open(&d, Limits::default(), &now);
        log.append(Some("a"), "session.spawned", json!({})).unwrap();
        log.append(Some("b"), "session.spawned", json!({})).unwrap();
        log.append(Some("b"), "session.exited", json!({})).unwrap();
        log.append(None, "agent.status", json!({})).unwrap();
        log.close();
        // the next host
        let log = open(&d, Limits::default(), &now);
        assert_eq!(log.reconcile(), vec!["a".to_string()]);
        let l = lines(&d, "2026-12-02");
        let r = l.last().unwrap();
        assert_eq!((r["type"].as_str(), r["session"].as_str(), r["data"]["reason"].as_str()), (Some("state.reconciled"), Some("a"), Some("host_restarted")));
        // a third host finds nothing left open
        log.close();
        assert!(open(&d, Limits::default(), &now).reconcile().is_empty());
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn what_was_written_is_synced_and_the_log_can_be_closed() {
        let (d, now) = (dir("sync"), clock(at(2026, 12, 2)));
        let log = open(&d, Limits::default(), &now);
        assert!(!log.is_dirty());
        log.append(None, "a", json!({})).unwrap();
        assert!(log.is_dirty());
        log.sync();
        assert!(!log.is_dirty());
        log.close();
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_host_writes_the_life_of_a_session_with_its_folder_and_no_command_line() {
        let (d, now) = (dir("host"), clock(at(2026, 12, 2)));
        let log = open(&d, Limits::default(), &now);
        let h = Host::new(log.clone(), RING_BYTES);
        let argv = on(&["sh", "-c", "echo secret-token-123; exit 0"], &["cmd", "/c", "echo secret-token-123"]);
        let mut a = spawn_args("one", &argv);
        a.cwd = Some(std::env::temp_dir().to_string_lossy().into_owned());
        a.env.insert("MY_TOKEN".into(), "do-not-log-me".into());
        h.spawn(&a).unwrap();
        wait_until(15, "the session to end", || info(&h, "one").observed == Observed::Exited);
        let (tx, _rx) = mpsc::channel();
        h.attach("one", 5, 0, false, tx).unwrap();
        h.detach("one", 5).unwrap();
        let events = log.tail(0, 100);
        let kinds: Vec<&str> = events.iter().map(|e| e["type"].as_str().unwrap()).collect();
        assert_eq!(kinds, ["session.spawned", "session.running", "session.exited", "client.attached", "client.detached"]);
        let spawned = &events[0]["data"];
        assert_eq!((spawned["argv0"].as_str().is_some(), spawned["cwd"].is_string(), spawned.get("argv").is_none()), (true, true, true));
        let raw = std::fs::read_to_string(d.join("2026-12-02.jsonl")).unwrap();
        assert!(!raw.contains("secret-token-123") && !raw.contains("do-not-log-me"), "no terminal output, no environment, in the log");
        std::fs::remove_dir_all(&d).unwrap();
    }

    fn fake_claude(root: &std::path::Path, pid: u32, status: &str, waiting: Option<&str>) {
        let sessions = root.join("sessions");
        std::fs::create_dir_all(&sessions).unwrap();
        let body = json!({ "pid": pid, "status": status, "waitingFor": waiting, "sessionId": "claude-abc" });
        std::fs::write(sessions.join(format!("{pid}.json")), body.to_string()).unwrap();
    }

    fn running(session: &str, pid: u32) -> SessionInfo {
        SessionInfo { session: session.into(), pid: Some(pid), desired: Desired::Running, observed: Observed::Running, started_at: String::new(), exited_at: None, exit_code: None, cols: 80, rows: 24, next_seq: 0, buffer_bytes: 0, argv0: "claude".into(), argv: vec![], cwd: None }
    }

    #[test]
    fn agent_status_is_written_once_per_change_and_forgotten_when_the_session_goes() {
        let root = dir("claude");
        fake_claude(&root, 4242, "busy", None);
        let mut w = AgentWatcher::new(vec![root.clone()], vec![]);
        let s = running("tab-1", 4242);
        let first = w.tick(std::slice::from_ref(&s));
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].0, "tab-1");
        assert_eq!(first[0].1["status"], "busy");
        assert!(w.tick(std::slice::from_ref(&s)).is_empty(), "no change, no event");
        fake_claude(&root, 4242, "waiting", Some("permission prompt"));
        let changed = w.tick(std::slice::from_ref(&s));
        assert_eq!((changed[0].1["status"].clone(), changed[0].1["waitingFor"].clone()), (json!("waiting"), json!("permission prompt")));
        // the session ends: forgotten, and a new run of the same id is written again
        let gone = SessionInfo { observed: Observed::Exited, ..s.clone() };
        assert!(w.tick(&[gone]).is_empty());
        assert_eq!(w.tick(&[s]).len(), 1);
        // a session with no Claude status file writes nothing
        assert!(w.tick(&[running("tab-2", 1)]).is_empty());
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn the_watch_thread_writes_agent_status_into_the_log() {
        let (d, now) = (dir("watch"), clock(at(2026, 12, 2)));
        let log = open(&d, Limits::default(), &now);
        let h = Arc::new(Host::new(log.clone(), RING_BYTES));
        h.spawn(&spawn_args("w", &sleeper())).unwrap();
        let pid = info(&h, "w").pid.unwrap();
        let root = dir("watch-claude");
        fake_claude(&root, pid, "idle", None);
        let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let handle = super::super::agentwatch::spawn_watch(h.clone(), log.clone(), AgentWatcher::new(vec![root.clone()], vec![]), Duration::from_millis(100), stop.clone());
        wait_until(10, "the status in the log", || log.tail(0, 100).iter().any(|e| e["type"] == "agent.status" && e["data"]["status"] == "idle"));
        stop.store(true, std::sync::atomic::Ordering::Relaxed);
        handle.join().unwrap();
        h.stop_all(Duration::from_secs(10));
        std::fs::remove_dir_all(&d).unwrap();
        std::fs::remove_dir_all(&root).unwrap();
    }
}

// ---- the host as a running service (IKE-91) ----

mod service {
    use super::super::client::{ClientError, HostClient};
    use super::super::lifecycle::{start, HostOptions, HostRuntime, StartError};
    use super::*;
    use crate::host_proto::auth::{host_info_path, read_host_info, HostInfo};

    /// The host's event log as it is on disk, every day's file.
    fn logged(d: &std::path::Path) -> String {
        std::fs::read_dir(d.join("events")).unwrap().flatten().filter_map(|f| std::fs::read_to_string(f.path()).ok()).collect()
    }

    /// A short folder name: a Unix socket path may not be long, and macOS temp folders already are.
    fn dir(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("ikh-{name}-{}", std::process::id() % 100000));
        let _ = std::fs::remove_dir_all(&d);
        // the Desktop's key, as the app makes it at its start: a test that connects as the Desktop proves it (IKE-203)
        crate::host_proto::proof::DesktopKey::ensure(&d, "local").unwrap();
        d
    }

    fn running(d: &std::path::Path, idle_ms: u64) -> HostRuntime {
        let mut o = HostOptions::new(d);
        o.idle = Duration::from_millis(idle_ms);
        start(o).unwrap()
    }

    /// IKE-276 AC23b: the host's own start sequence (`lifecycle::start`) makes no call to the key store when the folder has no `secrets.json`
    /// and nobody asks, so a host that starts in a test, a CI runner or a fresh install never raises a keychain prompt. With a file it moves
    /// the tokens in (macOS), through the same one call.
    #[cfg(not(windows))]
    #[test]
    fn a_host_started_on_an_empty_folder_makes_no_call_to_the_key_store_and_one_with_a_file_moves_it() {
        let d = dir("keystart");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        assert!(c.hello.caps.iter().any(|x| x == CAP_SECRETS));
        std::thread::sleep(Duration::from_millis(500));
        assert_eq!(crate::keychain::fake_calls_for(&d), 0, "no file and no request: no call, and the stand-in's log has no line");
        let _ = c.request(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill }));
        rt.wait();
        let d2 = dir("keystart2");
        std::fs::create_dir_all(&d2).unwrap();
        std::fs::write(d2.join(crate::keychain::FILE), r#"{"linear:api":"L"}"#).unwrap();
        let rt = running(&d2, 60_000);
        let c = HostClient::connect(&d2).unwrap();
        assert_eq!(d2.join(crate::keychain::FILE).exists(), !cfg!(target_os = "macos"), "macOS moved it at the start; Linux keeps its file");
        assert_eq!(crate::keychain::fake_calls_for(&d2) > 0, cfg!(target_os = "macos"));
        let _ = c.request(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill }));
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_dir_all(&d2);
    }

    /// A folder for a host that takes over from one that ended: the database and the event log it left, in a folder of another name.
    /// Not the same folder: the client of the first host is still open in this process, and Windows keeps the pipe name of a host while
    /// any connection to it is open, so a second host of the same folder cannot listen (a separate Desktop process closes its end).
    fn successor(d: &std::path::Path, name: &str) -> std::path::PathBuf {
        let n = dir(name);
        std::fs::create_dir_all(n.join("events")).unwrap();
        for f in ["host.db", "host.db-wal", "host.db-shm"] {
            if d.join(f).exists() {
                std::fs::copy(d.join(f), n.join(f)).unwrap();
            }
        }
        for f in std::fs::read_dir(d.join("events")).unwrap().flatten() {
            std::fs::copy(f.path(), n.join("events").join(f.file_name())).unwrap();
        }
        n
    }

    fn open_until_down(d: &std::path::Path, rt: HostRuntime) {
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(d);
    }

    fn output_until(c: &HostClient, session: &str, what: &str) -> String {
        let mut text = String::new();
        let end = Instant::now() + Duration::from_secs(20);
        while Instant::now() < end {
            if let Ok(Event::Output { session: s, text: t, .. }) = c.recv_event(Duration::from_millis(200))
                && s == session
            {
                text.push_str(&t);
            }
            if text.contains(what) {
                return text;
            }
        }
        panic!("never saw {what:?} in {text:?}");
    }

    fn spawn(c: &HostClient, session: &str, argv: Vec<String>) {
        let _: SpawnOk = c.call(Command::Spawn(spawn_args(session, &argv))).unwrap();
    }

    fn attach(c: &HostClient, session: &str, since: u64) -> AttachOk {
        c.call(Command::Attach(Attach { session: session.into(), since_seq: since, answers_queries: false })).unwrap()
    }

    #[test]
    fn a_client_spawns_attaches_types_and_sees_the_end_through_the_socket() {
        let d = dir("rt");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        assert!(c.hello.sessions.is_empty() && c.hello.proto == PROTO);
        spawn(&c, "ask", on(&["sh", "-c", "read x; echo GOT-$x; exit 4"], &["powershell", "-NoProfile", "-Command", "$x = Read-Host; Write-Output ('GOT-' + $x); exit 4"]));
        let ok = attach(&c, "ask", 0);
        assert!(!ok.truncated);
        std::thread::sleep(Duration::from_millis(400));
        let _: Empty = c.call(Command::Write(Write { session: "ask".into(), data: "abc\r".into() })).unwrap();
        output_until(&c, "ask", "GOT-abc");
        wait_until(15, "the exit event", || matches!(c.recv_event(Duration::from_millis(100)), Ok(Event::Exit { code: Some(4), .. })));
        let list: ListOk = c.call(Command::List(Empty {})).unwrap();
        assert_eq!((list.sessions[0].observed, list.sessions[0].exit_code), (Observed::Exited, Some(4)));
        // the exit is sent to the clients before it is written to the log (session.rs): the log line follows shortly
        let tail = || -> EventsTailOk { c.call(Command::EventsTail(EventsTail { since_seq: 0, limit: 50 })).unwrap() };
        wait_until(5, "session.exited in the log", || tail().events.iter().any(|e| e["type"] == "session.exited"));
        let tail = tail();
        let kinds: Vec<&str> = tail.events.iter().filter_map(|e| e["type"].as_str()).collect();
        assert!(kinds.contains(&"host.started") && kinds.contains(&"session.exited"), "{kinds:?}");
        // the timeline's page (IKE-197): filtered by the start of the type and by words, on the host
        let page = |kinds: &[&str], search: &str| -> Vec<String> {
            let p: EventsPageOk = c.call(Command::EventsPage(EventsPage { limit: 50, kinds: kinds.iter().map(|k| k.to_string()).collect(), search: search.into(), ..Default::default() })).unwrap();
            p.events.iter().filter_map(|e| e["type"].as_str().map(String::from)).collect()
        };
        let sessions = page(&["session."], "");
        assert!(!sessions.is_empty() && sessions.iter().all(|k| k.starts_with("session.")), "{sessions:?}");
        assert!(page(&[], "ASK").iter().any(|k| k == "session.exited"), "words match the session id, in any case");
        assert!(page(&[], "no-such-words").is_empty());
        open_until_down(&d, rt);
    }

    #[test]
    fn a_wrong_token_or_protocol_is_refused_and_a_command_before_hello_is_not_served() {
        let d = dir("auth");
        let rt = running(&d, 60_000);
        let good = read_host_info(&d).unwrap();
        // wrong token
        std::fs::write(host_info_path(&d), serde_json::to_vec(&HostInfo { token: "0".repeat(32), ..good.clone() }).unwrap()).unwrap();
        match HostClient::connect(&d) {
            Err(ClientError::Rejected(e)) => assert_eq!(e.code, ErrorCode::BadToken),
            other => panic!("expected a refusal, got {:?}", other.map(|_| ())),
        }
        // a command before hello: the connection is dropped without an answer
        std::fs::write(host_info_path(&d), serde_json::to_vec(&good).unwrap()).unwrap();
        let stream = super::super::transport::connect(&d).unwrap();
        write_frame(&mut &stream, &Frame::Req(Request { id: 1, cmd: Command::List(Empty {}) })).unwrap();
        assert_eq!(read_frame(&mut &stream).unwrap_or(None), None);
        // and the host is still fine
        assert!(HostClient::connect(&d).is_ok());
        open_until_down(&d, rt);
    }

    #[test]
    fn leaving_does_not_stop_the_session_and_a_new_client_picks_up_where_the_first_left() {
        let d = dir("re");
        let rt = running(&d, 60_000);
        let first = HostClient::connect(&d).unwrap();
        spawn(&first, "tick", ticker());
        attach(&first, "tick", 0);
        output_until(&first, "tick", "tick 1");
        let seen_to = loop {
            // the end of the last output the first client got
            match first.recv_event(Duration::from_millis(300)) {
                Ok(Event::Output { end, .. }) => break end,
                _ => continue,
            }
        };
        drop(first); // the Desktop closes
        std::thread::sleep(Duration::from_millis(800));
        let second = HostClient::connect(&d).unwrap();
        assert_eq!(second.hello.sessions.len(), 1);
        let s = &second.hello.sessions[0];
        assert_eq!((s.observed, s.desired), (Observed::Running, Desired::Running));
        assert!(s.next_seq > seen_to, "the session went on without a client");
        let ok = attach(&second, "tick", seen_to);
        assert_eq!((ok.from_seq, ok.truncated), (seen_to, false));
        output_until(&second, "tick", "tick");
        open_until_down(&d, rt);
    }

    #[test]
    fn two_clients_see_the_same_output() {
        let d = dir("two");
        let rt = running(&d, 60_000);
        let a = HostClient::connect(&d).unwrap();
        let b = HostClient::connect(&d).unwrap();
        spawn(&a, "tick", ticker());
        attach(&a, "tick", 0);
        attach(&b, "tick", 0);
        output_until(&a, "tick", "tick 2");
        output_until(&b, "tick", "tick 2");
        let _: Empty = b.call(Command::Detach(SessionRef { session: "tick".into() })).unwrap();
        open_until_down(&d, rt);
    }

    #[test]
    fn one_host_per_folder_and_what_a_dead_host_left_behind_is_cleared() {
        let d = dir("one");
        let rt = running(&d, 60_000);
        match start(HostOptions::new(&d)) {
            Err(StartError::AlreadyRunning) => {}
            other => panic!("a second host must not start: {:?}", other.map(|_| ())),
        }
        open_until_down(&d, rt);
        // a host that died leaves host.json and, on Unix, a socket file; the lock is free again, so a new host takes over
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(host_info_path(&d), r#"{"proto":1,"pid":1,"token":"old","startedAt":"x","version":"0"}"#).unwrap();
        #[cfg(unix)]
        std::fs::write(super::super::transport::socket_path(&d), b"").unwrap();
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        assert_ne!(read_host_info(&d).unwrap().token, "old");
        drop(c);
        open_until_down(&d, rt);
    }

    #[test]
    fn with_nothing_to_do_the_host_ends_by_itself_and_leaves_nothing_for_a_client_to_find() {
        let d = dir("idle");
        let rt = running(&d, 600);
        assert!(read_host_info(&d).is_some());
        rt.wait();
        assert!(read_host_info(&d).is_none(), "host.json is gone");
        assert!(matches!(HostClient::connect(&d), Err(ClientError::NoHost(_))));
        let log: Vec<String> = std::fs::read_dir(d.join("events")).unwrap().flatten().flat_map(|f| std::fs::read_to_string(f.path()).unwrap().lines().map(String::from).collect::<Vec<_>>()).collect();
        let kinds: Vec<String> = log.iter().map(|l| serde_json::from_str::<Value>(l).unwrap()["type"].as_str().unwrap().to_string()).collect();
        assert_eq!(kinds, ["host.started", "host.stopping", "host.stopped"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_running_session_or_a_connected_client_keeps_the_host_alive() {
        let d = dir("busy");
        let rt = running(&d, 600);
        let c = HostClient::connect(&d).unwrap();
        std::thread::sleep(Duration::from_millis(1500));
        assert!(HostClient::connect(&d).is_ok(), "a connected client: still up");
        spawn(&c, "s", sleeper());
        drop(c);
        std::thread::sleep(Duration::from_millis(1500));
        let again = HostClient::connect(&d).expect("a running session: still up");
        assert_eq!(again.hello.sessions[0].observed, Observed::Running);
        open_until_down(&d, rt);
    }

    /// A hello of another protocol than the host's, as an app of another version sends it.
    fn hello_of_protocol(d: &std::path::Path, proto: u32) -> ErrorCode {
        let info = read_host_info(d).unwrap();
        let stream = super::super::transport::connect(d).unwrap();
        let hello = Request { id: 1, cmd: Command::Hello(Hello { proto, token: info.token, client: "desktop".into(), version: "x".into() }) };
        write_frame(&mut &stream, &Frame::Req(hello)).unwrap();
        match read_frame(&mut &stream) {
            Ok(Some(Frame::Res(r))) => r.error.expect("refused").code,
            other => panic!("no answer to the hello: {:?}", other.map(|_| ())),
        }
    }

    #[test]
    fn a_host_of_another_protocol_with_nothing_to_run_ends_and_one_with_sessions_stays() {
        let d = dir("mismatch");
        let rt = running(&d, 60_000);
        assert_eq!(hello_of_protocol(&d, PROTO + 1), ErrorCode::ProtoMismatch);
        wait_until(10, "the host to end", || read_host_info(&d).is_none());
        rt.wait();
        // the same refusal while a session runs: the host stays, the session is the user's
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        spawn(&c, "mine", sleeper());
        drop(c);
        assert_eq!(hello_of_protocol(&d, PROTO + 1), ErrorCode::ProtoMismatch);
        std::thread::sleep(Duration::from_millis(1500));
        assert!(HostClient::connect(&d).is_ok(), "a host with a session is not ended by a refusal");
        open_until_down(&d, rt);
    }

    #[test]
    fn a_client_refused_for_its_protocol_waits_for_an_idle_host_to_end_and_not_for_one_with_a_session() {
        use super::super::client::wait_until_gone;
        let refusal = || ErrorBody { code: ErrorCode::ProtoMismatch, message: "x".into(), host_proto: Some(PROTO) };
        // idle: the refusal ends it, and the wait returns once it is gone
        let d = dir("handover");
        let old = running(&d, 60_000);
        let dd = d.clone();
        let waiter = std::thread::spawn(move || wait_until_gone(&dd, refusal()));
        assert_eq!(hello_of_protocol(&d, PROTO + 1), ErrorCode::ProtoMismatch);
        old.wait();
        assert!(waiter.join().unwrap().is_ok(), "the host ended: the client may start its own");
        // a session runs: the host stays, and the wait gives the refusal back after its few seconds
        let d = dir("handover2");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        spawn(&c, "mine", sleeper());
        drop(c);
        let started = Instant::now();
        let dd = d.clone();
        let waiter = std::thread::spawn(move || wait_until_gone(&dd, refusal()));
        assert_eq!(hello_of_protocol(&d, PROTO + 1), ErrorCode::ProtoMismatch);
        match waiter.join().unwrap() {
            Err(ClientError::Rejected(e)) => assert_eq!(e.code, ErrorCode::ProtoMismatch),
            other => panic!("expected the refusal to stand: {:?}", other.map(|_| ())),
        }
        assert!(started.elapsed() >= Duration::from_secs(4), "it waited for the host to end before giving up");
        open_until_down(&d, rt);
    }

    #[test]
    fn a_resident_host_has_no_idle_end() {
        let d = dir("resident");
        let mut o = HostOptions::new(&d);
        o.idle = Duration::MAX; // what `--resident` sets
        let rt = start(o).unwrap();
        std::thread::sleep(Duration::from_millis(1500));
        assert!(HostClient::connect(&d).is_ok());
        open_until_down(&d, rt);
    }

    #[test]
    fn graceful_shutdown_waits_for_the_last_session_and_refuses_new_ones() {
        let d = dir("grace");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        spawn(&c, "short", on(&["sh", "-c", "sleep 2"], &["powershell", "-NoProfile", "-Command", "Start-Sleep -Seconds 2"]));
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Graceful })).unwrap();
        std::thread::sleep(Duration::from_millis(500));
        match c.call::<SpawnOk>(Command::Spawn(spawn_args("late", &sleeper()))) {
            Err(ClientError::Failed(e)) => assert_eq!(e.code, ErrorCode::HostStopping),
            other => panic!("a new session must be refused, got {:?}", other.map(|_| ())),
        }
        rt.wait(); // ends once "short" has
        assert!(read_host_info(&d).is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_kill_shutdown_stops_the_sessions_and_tells_the_clients() {
        let d = dir("kill");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        spawn(&c, "long", sleeper());
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        wait_until(15, "the host stopping event", || matches!(c.recv_event(Duration::from_millis(100)), Ok(Event::Host { state: HostState::Stopping })));
        rt.wait();
        assert!(read_host_info(&d).is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plan_is_proposed_through_the_socket_and_read_back_by_id_and_in_a_list() {
        let d = dir("plan");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        let plan = r#"{"steps":[{"key":"a","title":"A","prompt":"do a","dependsOn":[],"gate":false},{"key":"b","title":"B","prompt":"do b","dependsOn":["a"],"gate":true}]}"#;
        let script = serde_json::json!([{ "event": "finished", "outcome": "succeeded", "result": plan }]).to_string();
        let made: TaskOk = c.call(Command::TaskCreate(NewTask { title: "Plan me".into(), prompt: script, cwd: "/tmp".into(), repo: None, legacy: None, grant: None })).unwrap();
        let run: ExecutionOk = c.call(Command::PlanPropose(PlanPropose { task: made.task.id.clone(), runtime: Some("fake".into()), ..Default::default() })).unwrap();
        assert_eq!((run.execution.runtime.as_str(), run.execution.mode), ("fake", RunMode::Headless));
        let end = Instant::now() + Duration::from_secs(60);
        let listed = loop {
            let l: PlanListOk = c.call(Command::PlanList(PlanList { task: Some(made.task.id.clone()), ..Default::default() })).unwrap();
            if !l.plans.is_empty() || Instant::now() > end {
                break l;
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        assert_eq!(listed.plans.len(), 1);
        assert!(listed.plans[0].steps.is_empty(), "a list has no steps");
        let got: PlanOk = c.call(Command::PlanGet(IdRef { id: listed.plans[0].id.clone() })).unwrap();
        assert_eq!((got.plan.state, got.plan.execution.as_deref(), got.plan.steps.len()), (PlanState::Proposed, Some(run.execution.id.as_str()), 2));
        assert_eq!(got.plan.steps[1].depends_on, ["a"]);
        match c.call::<PlanOk>(Command::PlanGet(IdRef { id: "pl-none".into() })) {
            Err(ClientError::Failed(e)) => assert_eq!(e.code, ErrorCode::NotFound),
            other => panic!("{:?}", other.map(|_| ())),
        }
        match c.call::<ExecutionOk>(Command::PlanPropose(PlanPropose { task: "tk-none".into(), ..Default::default() })) {
            Err(ClientError::Failed(e)) => assert_eq!(e.code, ErrorCode::NotFound),
            other => panic!("{:?}", other.map(|_| ())),
        }
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
    }

    // ---- the orchestrator, through the socket (Phase 3, W3) ----

    const STEP_OK: &str = r#"[{"event":"started"},{"event":"finished","outcome":"succeeded"}]"#;
    const STEP_FAIL: &str = r#"[{"event":"started"},{"event":"finished","outcome":"failed","reason":"boom"}]"#;
    const STEP_HANG: &str = r#"[{"event":"started"},{"event":"hang"}]"#;

    /// A Plan proposed through the socket: the Task's script answers with `steps` as its plan. Returns the Plan, proposed.
    fn proposed_plan(c: &HostClient, title: &str, steps: &[(&str, &str, &[&str])]) -> Plan {
        let plan = serde_json::json!({ "steps": steps.iter().map(|(k, script, deps)| serde_json::json!({ "key": k, "title": format!("Do {k}"), "prompt": script, "dependsOn": deps, "gate": false })).collect::<Vec<_>>() }).to_string();
        let script = serde_json::json!([{ "event": "finished", "outcome": "succeeded", "result": plan }]).to_string();
        let made: TaskOk = c.call(Command::TaskCreate(NewTask { title: title.into(), prompt: script, cwd: "/tmp".into(), repo: None, legacy: None, grant: None })).unwrap();
        let _: ExecutionOk = c.call(Command::PlanPropose(PlanPropose { task: made.task.id.clone(), runtime: Some("fake".into()), ..Default::default() })).unwrap();
        wait_value("the plan to be proposed", || {
            let l: PlanListOk = c.call(Command::PlanList(PlanList { task: Some(made.task.id.clone()), ..Default::default() })).unwrap();
            l.plans.first().cloned()
        })
    }

    fn wait_value<T>(what: &str, mut f: impl FnMut() -> Option<T>) -> T {
        let end = Instant::now() + Duration::from_secs(15);
        loop {
            if let Some(v) = f() {
                return v;
            }
            assert!(Instant::now() < end, "gave up waiting for {what}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn plan_now(c: &HostClient, id: &str) -> Plan {
        c.call::<PlanOk>(Command::PlanGet(IdRef { id: id.into() })).unwrap().plan
    }

    fn code_of<T: std::fmt::Debug>(r: Result<T, ClientError>) -> ErrorCode {
        match r {
            Err(ClientError::Failed(e)) => e.code,
            other => panic!("{other:?}"),
        }
    }

    fn approve(id: &str) -> Command {
        Command::PlanDecide(PlanDecide { id: id.into(), approve: true, runtime: Some("fake".into()), ..Default::default() })
    }

    #[test]
    fn a_plan_is_approved_by_the_desktop_only_and_runs_to_the_end_with_the_steps_as_tasks() {
        let d = dir("orch-cycle");
        let rt = running(&d, 60_000);
        let desktop = HostClient::connect(&d).unwrap();
        let hook = HostClient::connect_as(&d, Duration::from_secs(5), "hook").unwrap();
        let _: Empty = desktop.call(Command::TaskWatch(Empty {})).unwrap();
        let plan = proposed_plan(&desktop, "Ship", &[("a", STEP_OK, &[]), ("b", STEP_OK, &["a"]), ("c", STEP_OK, &["a"])]);
        assert_eq!(plan.state, PlanState::Proposed);
        // a client that is not the Desktop cannot approve, and the plan stays as it was
        assert_eq!(code_of(hook.call::<PlanOk>(approve(&plan.id))), ErrorCode::Forbidden);
        assert_eq!(plan_now(&hook, &plan.id).state, PlanState::Proposed);
        let approved: PlanOk = desktop.call(approve(&plan.id)).unwrap();
        assert_eq!((approved.plan.state, approved.plan.decided_by.as_deref()), (PlanState::Approved, Some("desktop")));
        assert_eq!(code_of(desktop.call::<PlanOk>(approve(&plan.id))), ErrorCode::Exists);
        let done = wait_value("the plan to be done", || Some(plan_now(&desktop, &plan.id)).filter(|p| p.state == PlanState::Done));
        assert!(done.steps.iter().all(|s| s.state == StepState::Succeeded && s.task.is_some()), "{:?}", done.steps);
        // the steps are Tasks that name their step, and their runs are Executions like any other
        let tasks: TaskListOk = desktop.call(Command::TaskList(TaskList::default())).unwrap();
        let mine: Vec<_> = tasks.tasks.iter().filter(|t| t.plan.as_ref().is_some_and(|l| l.plan == plan.id)).collect();
        assert_eq!(mine.len(), 3);
        let got: TaskWithExecutions = desktop.call(Command::TaskGet(IdRef { id: mine[0].id.clone() })).unwrap();
        assert_eq!((got.task.observed, got.executions[0].runtime.as_str(), got.executions[0].mode), (TaskObserved::Succeeded, "fake", RunMode::Headless));
        // the Desktop heard it: the plan comes with the push and has no steps
        let mut kinds = Vec::new();
        let end = Instant::now() + Duration::from_secs(5);
        while !kinds.iter().any(|k: &String| k == "plan.done") && Instant::now() < end {
            if let Ok(Event::TaskEvent { kind, plan: p, .. }) = desktop.recv_event(Duration::from_millis(100))
                && kind.starts_with("plan.")
            {
                assert!(p.is_some_and(|p| p.steps.is_empty()), "{kind}");
                kinds.push(kind);
            }
        }
        assert!(kinds.iter().any(|k| k == "plan.approved") && kinds.iter().any(|k| k == "plan.step") && kinds.last().map(String::as_str) == Some("plan.done"), "{kinds:?}");
        let listed: PlanListOk = desktop.call(Command::PlanList(PlanList { state: Some(PlanState::Done), ..Default::default() })).unwrap();
        assert_eq!(listed.plans.len(), 1);
        assert!(listed.plans[0].steps.is_empty());
        let _: Empty = desktop.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
    }

    #[test]
    fn a_failing_step_fails_the_plan_and_a_plan_can_be_cancelled_by_any_client_while_it_runs() {
        let d = dir("orch-fail");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        let hook = HostClient::connect_as(&d, Duration::from_secs(5), "hook").unwrap();
        // a step fails: the ones after it are skipped and the plan fails
        let bad = proposed_plan(&c, "Bad", &[("a", STEP_FAIL, &[]), ("b", STEP_OK, &["a"])]);
        let _: PlanOk = c.call(Command::PlanDecide(PlanDecide { id: bad.id.clone(), approve: true, runtime: Some("fake".into()), max_parallel: Some(1), ..Default::default() })).unwrap();
        let failed = wait_value("the plan to fail", || Some(plan_now(&c, &bad.id)).filter(|p| p.state == PlanState::Failed));
        assert_eq!(failed.steps.iter().map(|s| s.state).collect::<Vec<_>>(), [StepState::Failed, StepState::Skipped]);
        assert!(failed.steps[1].task.is_none());
        // a plan that runs a step that does not end is cancelled by a client that is not the Desktop, and the run is cancelled with it
        let hung = proposed_plan(&c, "Hung", &[("a", STEP_HANG, &[]), ("b", STEP_OK, &["a"])]);
        let _: PlanOk = c.call(approve(&hung.id)).unwrap();
        let live = wait_value("a to run", || Some(plan_now(&c, &hung.id)).filter(|p| p.steps[0].state == StepState::Running));
        let a_task = live.steps[0].task.clone().unwrap();
        let cancelled: PlanOk = hook.call(Command::PlanCancel(IdRef { id: hung.id.clone() })).unwrap();
        assert_eq!(cancelled.plan.state, PlanState::Cancelled);
        let run = wait_value("the run to end", || {
            let g: TaskWithExecutions = c.call(Command::TaskGet(IdRef { id: a_task.clone() })).unwrap();
            Some(g).filter(|g| g.executions[0].observed == ExecutionObserved::Exited)
        });
        assert_eq!((run.executions[0].outcome, run.task.observed), (Some(RunOutcome::Cancelled), TaskObserved::Cancelled));
        assert_eq!(code_of(c.call::<PlanOk>(Command::PlanCancel(IdRef { id: hung.id.clone() }))), ErrorCode::Exists);
        assert_eq!(code_of(c.call::<PlanOk>(Command::PlanCancel(IdRef { id: "pl-none".into() }))), ErrorCode::NotFound);
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
    }

    #[test]
    fn roles_and_workflows_are_kept_through_the_socket_exported_and_imported() {
        use crate::host::workflow::tests::{flow, role};
        let d = dir("library");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        assert!(c.hello.caps.iter().any(|x| x == CAP_WORKFLOWS));
        let _: RoleOk = c.call(Command::RoleSave(role("dev"))).unwrap();
        let roles: RoleListOk = c.call(Command::RoleList(Empty {})).unwrap();
        assert_eq!(roles.roles.len(), 1);
        let saved: WorkflowOk = c.call(Command::WorkflowSave(flow())).unwrap();
        assert_eq!(saved.workflow, flow());
        assert_eq!(code_of(c.call::<WorkflowOk>(Command::WorkflowSave(Workflow { id: "wf-2".into(), ..flow() }))), ErrorCode::Exists, "the name is taken");
        assert_eq!(code_of(c.call::<Empty>(Command::RoleDelete(IdRef { id: "dev".into() }))), ErrorCode::InvalidArgs, "a workflow uses it");
        let list: WorkflowListOk = c.call(Command::WorkflowList(Empty {})).unwrap();
        assert_eq!((list.workflows.len(), list.workflows[0].steps), (1, 1));
        let got: WorkflowOk = c.call(Command::WorkflowGet(IdRef { id: "wf-1".into() })).unwrap();
        assert_eq!(got.workflow, flow());
        let out: BundleOk = c.call(Command::WorkflowExport(IdRef { id: "wf-1".into() })).unwrap();
        assert_eq!(out.bundle.version, 2);
        let copy: WorkflowOk = c.call(Command::WorkflowImport(out.bundle.clone())).unwrap();
        assert_eq!(copy.workflow.name, "Ship (2)");
        assert_eq!(code_of(c.call::<ImportedOk>(Command::FrameworkImport(FrameworkImport::default()))), ErrorCode::Exists, "the host has workflows");
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
    }

    #[test]
    fn an_extension_with_a_module_near_the_limit_goes_through_the_socket_and_one_over_a_frame_is_refused_with_the_link_kept() {
        use base64::Engine as _;
        let d = dir("extbig");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        let wat = format!(
            r#"(module (import "iketerm" "call" (func (param i32 i32) (result i64))) (memory (export "memory") 16) (data (i32.const 0) "{}") (func (export "alloc") (param i32) (result i32) i32.const 0) (func (export "react") (param i32 i32)))"#,
            "a".repeat(500_000)
        );
        let module = wat::parse_str(wat).unwrap();
        assert!(module.len() > 490_000 && module.len() <= crate::host::workflow::MODULE_MAX);
        let manifest = |id: &str| ExtManifest {
            schema: 1,
            id: id.into(),
            name: id.into(),
            version: "1".into(),
            description: String::new(),
            contributes: ExtContributes { reactions: Some(ExtReactions { module: "r.wasm".into(), on: vec!["wfrun.done".into()] }), ..Default::default() },
            permissions: ExtPermissions { level: "read".into(), commands: vec![], network: vec![], env: vec![], actions: vec![] },
        };
        let b64 = base64::engine::general_purpose::STANDARD.encode(&module);
        let ok: ExtensionOk = c.call(Command::ExtensionInstall(ExtInstall { manifest: manifest("acme.big"), bundles: vec![], source: "/src/big".into(), module: Some(b64.clone()) })).unwrap();
        assert_eq!(ok.extension.on, ["wfrun.done"]);
        // with more than a frame holds, the call fails and the link stays
        let mut over = manifest("acme.over");
        over.description = "d".repeat(400_000);
        let e = c.call::<ExtensionOk>(Command::ExtensionInstall(ExtInstall { manifest: over, bundles: vec![], source: "/src/o".into(), module: Some(b64) })).unwrap_err();
        assert!(format!("{e:?}").contains("limit"), "{e:?}");
        let list: ExtensionListOk = c.call(Command::ExtensionList(Empty {})).unwrap();
        assert_eq!(list.extensions.len(), 1);
        // a panel's draw may write and start runs: the Desktop's only
        let hook = HostClient::connect_as(&d, Duration::from_secs(5), "hook").unwrap();
        let ask = ExtPanelAsk { extension: "acme.big".into(), panel: "p".into(), ..Default::default() };
        assert_eq!(code_of(hook.call::<ExtPanelOk>(Command::ExtensionPanel(ask.clone()))), ErrorCode::Forbidden);
        assert_eq!(code_of(c.call::<ExtPanelOk>(Command::ExtensionPanel(ask))), ErrorCode::NotFound, "the Desktop is answered, off its thread");
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
    }

    #[test]
    fn a_workflow_is_started_by_the_desktop_only_and_runs_to_the_end_through_the_socket() {
        use crate::host::workflow::tests::role;
        let d = dir("wfrun");
        let rt = running(&d, 60_000);
        let desktop = HostClient::connect(&d).unwrap();
        let hook = HostClient::connect_as(&d, Duration::from_secs(5), "hook").unwrap();
        let _: Empty = desktop.call(Command::TaskWatch(Empty {})).unwrap();
        let _: RoleOk = desktop.call(Command::RoleSave(role("dev"))).unwrap();
        let answer = serde_json::json!({ "summary": "done", "findings": [], "trace": { "branch": "b1" } }).to_string();
        let script = serde_json::json!([{ "event": "started" }, { "event": "finished", "outcome": "succeeded", "result": answer }]).to_string();
        let step = |id: &str| WorkflowStep { id: id.into(), role: "dev".into(), task: script.clone() };
        let stage = |id: &str, steps: Vec<WorkflowStep>| Stage { id: id.into(), name: id.into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, steps, fix_loop: None, gate: String::new(), push: false };
        let _: WorkflowOk = desktop.call(Command::WorkflowSave(Workflow { id: "wf-1".into(), name: "Ship".into(), description: String::new(), stages: vec![stage("s1", vec![step("a")]), stage("s2", vec![step("b")])], builtin: None })).unwrap();
        let start = WfRunStart { workflow: "wf-1".into(), task: "fix it".into(), ticket: "IKE-9".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() };
        // a client that is not the Desktop cannot start a run, and nothing is made
        assert_eq!(code_of(hook.call::<WfRunOk>(Command::WfRunStart(start.clone()))), ErrorCode::Forbidden);
        // nor edit roles and workflows: what they say goes into every later prompt
        assert_eq!(code_of(hook.call::<RoleOk>(Command::RoleSave(role("evil")))), ErrorCode::Forbidden);
        assert_eq!(code_of(hook.call::<Empty>(Command::RoleDelete(IdRef { id: "dev".into() }))), ErrorCode::Forbidden);
        assert_eq!(code_of(hook.call::<Empty>(Command::WorkflowDelete(IdRef { id: "wf-1".into() }))), ErrorCode::Forbidden);
        assert_eq!(code_of(hook.call::<ImportedOk>(Command::FrameworkImport(FrameworkImport::default()))), ErrorCode::Forbidden);
        // what a task folder would push (IKE-199) is read from the Desktop only
        assert_eq!(code_of(hook.call::<ReviewOk>(Command::ReviewRead(ReviewRead { task: "t".into(), base: None }))), ErrorCode::Forbidden);
        assert_eq!(code_of(hook.call::<ReviewDiffOk>(Command::ReviewDiff(ReviewDiff { task: "t".into(), base: "origin/main".into(), file: "a".into() }))), ErrorCode::Forbidden);
        let pr = ReviewPrCreate { task: "t".into(), stamp: "s".into(), base: "origin/main".into(), branch: None, head: None, remote: None, title: "x".into(), body: String::new() };
        assert_eq!(code_of(hook.call::<ReviewPrOk>(Command::ReviewPrCreate(pr))), ErrorCode::Forbidden);
        // nor make a Task, start one, or have a Plan proposed: work starts from the proven Desktop only, which the Task records (IKE-223)
        let new = NewTask { title: "x".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None };
        assert_eq!(code_of(hook.call::<TaskOk>(Command::TaskCreate(new.clone()))), ErrorCode::Forbidden);
        let mine: TaskOk = desktop.call(Command::TaskCreate(new)).unwrap();
        assert_eq!((mine.task.decided_by.as_deref(), mine.task.origin.as_deref()), (Some("desktop"), None));
        let on_mine = ExecutionStart { task: mine.task.id.clone(), runtime: Some("fake".into()), ..Default::default() };
        assert_eq!(code_of(hook.call::<ExecutionOk>(Command::ExecutionStart(on_mine))), ErrorCode::Forbidden);
        assert_eq!(code_of(hook.call::<ExecutionOk>(Command::PlanPropose(PlanPropose { task: mine.task.id.clone(), runtime: Some("fake".into()), ..Default::default() }))), ErrorCode::Forbidden);
        let _ = desktop.call::<Empty>(Command::TaskCancel(IdRef { id: mine.task.id }));
        assert!(desktop.call::<WfRunListOk>(Command::WfRunList(WfRunList::default())).unwrap().runs.is_empty());
        let started: WfRunOk = desktop.call(Command::WfRunStart(start)).unwrap();
        assert_eq!((started.run.state, started.run.decided_by.as_str()), (RunState::Running, "desktop"));
        let run = wait_value("the run to end", || {
            let r = hook.call::<WfRunOk>(Command::WfRunGet(IdRef { id: started.run.id.clone() })).unwrap().run;
            (r.state != RunState::Running).then_some(r)
        });
        assert_eq!(run.state, RunState::Done, "{run:?}");
        assert_eq!(run.trace.branch.as_deref(), Some("b1"));
        assert!(run.stages.iter().all(|st| st.state == StepState::Succeeded && st.steps.iter().all(|p| p.task.is_some())));
        // the Task of a step says which step it is for, and a client cannot start a run on it
        let step_task = run.stages[0].steps[0].task.clone().unwrap();
        let got: TaskWithExecutions = desktop.call(Command::TaskGet(IdRef { id: step_task.clone() })).unwrap();
        assert_eq!(got.task.run, Some(RunLink { run: run.id.clone(), stage: "s1".into(), step: "a".into(), round: 0 }));
        // a step and its run are decided as the run was
        assert_eq!((got.task.decided_by.as_deref(), got.executions[0].decided_by.as_deref()), (Some("desktop"), Some("desktop")));
        assert_eq!(code_of(desktop.call::<ExecutionOk>(Command::ExecutionStart(ExecutionStart { task: step_task, runtime: Some("fake".into()), ..Default::default() }))), ErrorCode::Forbidden);
        // a list has the runs without their stages; any client may cancel, and an ended run stays as it ended
        let list: WfRunListOk = hook.call(Command::WfRunList(WfRunList { workflow: Some("wf-1".into()), ..Default::default() })).unwrap();
        assert_eq!((list.runs.len(), list.runs[0].stages.len()), (1, 0));
        assert_eq!(code_of(hook.call::<WfRunOk>(Command::WfRunCancel(IdRef { id: run.id.clone() }))), ErrorCode::Exists);
        assert_eq!(code_of(hook.call::<WfRunOk>(Command::WfRunGet(IdRef { id: "wr-none".into() }))), ErrorCode::NotFound);
        // the Desktop heard the run: started, its steps, and done, each with the run and no stages
        let mut heard: Vec<String> = vec![];
        while let Ok(Event::TaskEvent { kind, run, .. }) = desktop.recv_event(Duration::from_millis(300)) {
            if kind.starts_with("wfrun.") {
                assert!(run.as_ref().is_some_and(|r| r.stages.is_empty()), "{kind}");
                heard.push(kind);
            }
        }
        assert!(heard.first().is_some_and(|k| k == "wfrun.started") && heard.last().is_some_and(|k| k == "wfrun.done") && heard.iter().any(|k| k == "wfrun.step"), "{heard:?}");
        // deleting an ended run is the Desktop's decision; it takes the run and its Tasks with it
        assert_eq!(code_of(hook.call::<Empty>(Command::WfRunDelete(IdRef { id: run.id.clone() }))), ErrorCode::Forbidden);
        assert!(desktop.call::<WfRunOk>(Command::WfRunGet(IdRef { id: run.id.clone() })).is_ok(), "still there");
        let _: Empty = desktop.call(Command::WfRunDelete(IdRef { id: run.id.clone() })).unwrap();
        assert_eq!(code_of(desktop.call::<WfRunOk>(Command::WfRunGet(IdRef { id: run.id.clone() }))), ErrorCode::NotFound);
        assert_eq!(code_of(desktop.call::<TaskWithExecutions>(Command::TaskGet(IdRef { id: run.task_id.clone() }))), ErrorCode::NotFound, "its root Task went too");
        assert_eq!(code_of(desktop.call::<Empty>(Command::WfRunDelete(IdRef { id: run.id.clone() }))), ErrorCode::NotFound);
        let _: Empty = desktop.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
    }

    #[test]
    fn a_gate_is_decided_only_by_a_connection_that_said_desktop_and_the_push_carries_the_gate() {
        let d = dir("gate");
        let rt = running(&d, 60_000);
        let desktop = HostClient::connect(&d).unwrap();
        assert!(desktop.hello.caps.iter().any(|x| x == CAP_DELEGATION));
        let hook = HostClient::connect_as(&d, Duration::from_secs(5), "hook").unwrap();
        let _: Empty = desktop.call(Command::TaskWatch(Empty {})).unwrap();
        let grant = Grant { gates: vec![GateKind::BeforeRun], ..Default::default() };
        let made: TaskOk = desktop
            .call(Command::TaskCreate(NewTask { title: "Held".into(), prompt: r#"[{"event":"finished","outcome":"succeeded"}]"#.into(), cwd: crate::host::grant::abs("/tmp"), repo: None, legacy: None, grant: Some(grant.clone()) }))
            .unwrap();
        assert_eq!(made.task.grant, Some(grant));
        let start = ExecutionStart { task: made.task.id.clone(), runtime: Some("fake".into()), ..Default::default() };
        let code = |r: Result<ExecutionOk, ClientError>| match r {
            Err(ClientError::Failed(e)) => e.code,
            other => panic!("{:?}", other.map(|_| ())),
        };
        assert_eq!(code(desktop.call(Command::ExecutionStart(start.clone()))), ErrorCode::GateRequired);
        let listed: GateListOk = desktop.call(Command::GateList(GateList { task: Some(made.task.id.clone()), ..Default::default() })).unwrap();
        assert_eq!(listed.gates.len(), 1);
        let gate = listed.gates[0].clone();
        // the helper that says `hook` cannot decide, and reads what it likes
        match hook.call::<GateOk>(Command::GateDecide(GateDecide { id: gate.id.clone(), approve: true, ..Default::default() })) {
            Err(ClientError::Failed(e)) => assert_eq!(e.code, ErrorCode::Forbidden),
            other => panic!("{:?}", other.map(|_| ())),
        }
        let still: GateListOk = hook.call(Command::GateList(GateList::default())).unwrap();
        assert_eq!(still.gates[0].state, GateState::Pending);
        let decided: GateOk = desktop.call(Command::GateDecide(GateDecide { id: gate.id.clone(), approve: true, ..Default::default() })).unwrap();
        assert_eq!((decided.gate.state, decided.gate.decided_by.as_deref()), (GateState::Approved, Some("desktop")));
        let run: ExecutionOk = desktop.call(Command::ExecutionStart(start)).unwrap();
        assert_eq!(run.execution.runtime, "fake");
        // the watcher heard the gate made and decided, each with the gate in it
        let mut seen = Vec::new();
        let end = Instant::now() + Duration::from_secs(60);
        while !seen.iter().any(|(k, _): &(String, Option<Gate>)| k == "gate.decided") && Instant::now() < end {
            if let Ok(Event::TaskEvent { kind, gate, .. }) = desktop.recv_event(Duration::from_millis(100))
                && kind.starts_with("gate.")
            {
                seen.push((kind, gate.map(|g| *g)));
            }
        }
        assert_eq!(seen.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>(), ["gate.created", "gate.decided"]);
        assert_eq!(seen[0].1.as_ref().map(|g| g.state), Some(GateState::Pending));
        assert_eq!(seen[1].1.as_ref().map(|g| (g.state, g.decided_by.clone())), Some((GateState::Approved, Some("desktop".to_string()))));
        let _: Empty = desktop.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
    }

    fn task_kinds(c: &HostClient, n: usize, secs: u64) -> Vec<String> {
        let mut kinds = Vec::new();
        let end = Instant::now() + Duration::from_secs(secs);
        while kinds.len() < n && Instant::now() < end {
            if let Ok(Event::TaskEvent { kind, .. }) = c.recv_event(Duration::from_millis(100)) {
                kinds.push(kind);
            }
        }
        kinds
    }

    #[test]
    fn tasks_are_made_listed_watched_and_cancelled_through_the_socket_and_outlive_the_host() {
        let d = dir("tk");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        let _: Empty = c.call(Command::TaskWatch(Empty {})).unwrap();
        // a second ask does not send every event twice
        let _: Empty = c.call(Command::TaskWatch(Empty {})).unwrap();
        let made: TaskOk = c.call(Command::TaskCreate(NewTask { title: "Fix".into(), prompt: "p".into(), cwd: "/r".into(), repo: None, legacy: None, grant: None })).unwrap();
        assert_eq!(made.task.observed, TaskObserved::New);
        let got: TaskWithExecutions = c.call(Command::TaskGet(IdRef { id: made.task.id.clone() })).unwrap();
        assert_eq!((got.task.title.as_str(), got.executions.len()), ("Fix", 0));
        let list: TaskListOk = c.call(Command::TaskList(TaskList::default())).unwrap();
        assert_eq!(list.tasks.len(), 1);
        let _: Empty = c.call(Command::TaskCancel(IdRef { id: made.task.id.clone() })).unwrap();
        assert_eq!(task_kinds(&c, 2, 10), ["task.created", "task.cancelled"]);
        assert!(task_kinds(&c, 1, 1).is_empty(), "no event twice");
        match c.call::<TaskWithExecutions>(Command::TaskGet(IdRef { id: "tk-nope".into() })) {
            Err(ClientError::Failed(e)) => assert_eq!(e.code, ErrorCode::NotFound),
            other => panic!("{:?}", other.map(|_| ())),
        }
        match c.call::<Empty>(Command::ExecutionStart(ExecutionStart { task: made.task.id.clone(), session: Some("s".into()), cols: Some(80), rows: Some(24), argv: vec!["sh".into()], ..Default::default() })) {
            Err(ClientError::Failed(e)) => assert_eq!(e.code, ErrorCode::InvalidArgs),
            other => panic!("{:?}", other.map(|_| ())),
        }
        let tail: EventsTailOk = c.call(Command::EventsTail(EventsTail { since_seq: 0, limit: 50 })).unwrap();
        let kinds: Vec<&str> = tail.events.iter().filter_map(|e| e["type"].as_str()).collect();
        assert!(kinds.contains(&"task.created") && kinds.contains(&"task.cancelled"), "{kinds:?}");
        drop(c);
        rt.stop();
        rt.wait();
        // a new host that takes over what the first left still has the Task
        let d2 = successor(&d, "tk2");
        let rt = running(&d2, 60_000);
        let c = HostClient::connect(&d2).unwrap();
        let got: TaskWithExecutions = c.call(Command::TaskGet(IdRef { id: made.task.id.clone() })).unwrap();
        assert_eq!(got.task.observed, TaskObserved::Cancelled);
        open_until_down(&d2, rt);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_host_whose_database_will_not_open_still_runs_terminals_and_says_why_tasks_are_off() {
        let d = dir("tkdb");
        std::fs::create_dir_all(&d).unwrap();
        // a database of a newer host
        {
            let c = rusqlite::Connection::open(d.join("host.db")).unwrap();
            c.pragma_update(None, "user_version", 99).unwrap();
        }
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        match c.call::<TaskListOk>(Command::TaskList(TaskList::default())) {
            Err(ClientError::Failed(e)) => assert!(e.message.contains("newer"), "{}", e.message),
            other => panic!("{:?}", other.map(|_| ())),
        }
        spawn(&c, "t", on(&["sh", "-c", "exit 0"], &["powershell", "-NoProfile", "-Command", "exit 0"]));
        let list: ListOk = c.call(Command::List(Empty {})).unwrap();
        assert_eq!(list.sessions.len(), 1);
        let tail: EventsTailOk = c.call(Command::EventsTail(EventsTail { since_seq: 0, limit: 50 })).unwrap();
        assert!(tail.events.iter().any(|e| e["type"] == "host.db_failed"));
        open_until_down(&d, rt);
    }

    // ---- Executions (Phase 1, W4) ----

    fn make_task(c: &HostClient, title: &str) -> Task {
        c.call::<TaskOk>(Command::TaskCreate(NewTask { title: title.into(), prompt: "the secret prompt".into(), cwd: "/tmp".into(), repo: None, legacy: None, grant: None })).unwrap().task
    }

    fn start_run(c: &HostClient, task: &str, session: &str, argv: Vec<String>) -> Result<Execution, ClientError> {
        c.call::<ExecutionOk>(Command::ExecutionStart(ExecutionStart {
            task: task.into(),
            session: Some(session.into()),
            cols: Some(80),
            rows: Some(24),
            argv,
            claude_session: Some("claude-1".into()),
            ..Default::default()
        }))
        .map(|o| o.execution)
    }

    fn state_of(c: &HostClient, task: &str) -> (TaskObserved, Vec<(u32, ExecutionObserved, Option<i32>)>) {
        let g: TaskWithExecutions = c.call(Command::TaskGet(IdRef { id: task.into() })).unwrap();
        (g.task.observed, g.executions.iter().map(|e| (e.attempt, e.observed, e.exit_code)).collect())
    }

    fn exits_with(code: i32) -> Vec<String> {
        let c = code.to_string();
        on(&["sh", "-c", &format!("exit {c}")], &["powershell", "-NoProfile", "-Command", &format!("exit {c}")])
    }

    fn failed(r: Result<Execution, ClientError>) -> ErrorCode {
        match r {
            Err(ClientError::Failed(e)) => e.code,
            other => panic!("expected a refusal, got {:?}", other.map(|e| e.id)),
        }
    }

    #[test]
    fn a_desktop_is_the_desktop_only_once_it_signs_and_a_second_key_waits_for_the_first_to_accept_it() {
        use crate::host::client::Proof;
        use crate::host_proto::proof::DesktopKey;
        let d = dir("proof");
        let rt = start(HostOptions::new(&d)).unwrap();
        let c = HostClient::connect(&d).unwrap();
        assert_eq!(c.proof, Proof::Accepted, "the first key is accepted");
        assert!(c.call::<SandboxState>(Command::SandboxGet(Empty {})).is_ok());
        let helper = HostClient::connect_as(&d, Duration::from_secs(15), "hook").unwrap();
        assert!(helper.hello.nonce.is_none(), "only a hello that says desktop gets a nonce");
        // a Desktop with another key: another data folder's, as a dev build has
        let other_dir = dir("proof-other");
        let other = DesktopKey::ensure(&other_dir, "local").unwrap();
        let key = d.join("desktop-keys/local.key");
        let keyless = |d: &std::path::Path| {
            std::fs::rename(&key, key.with_extension("bak")).unwrap();
            let c = HostClient::connect(d).unwrap();
            std::fs::rename(key.with_extension("bak"), &key).unwrap();
            c
        };
        let mut stranger = keyless(&d);
        assert_eq!(stranger.proof, Proof::NotAsked);
        assert!(stranger.call::<SandboxState>(Command::SandboxGet(Empty {})).is_err(), "an unproven desktop is not the Desktop");
        let _: Vec<SessionInfo> = stranger.call::<ListOk>(Command::List(Empty {})).unwrap().sessions;
        stranger.prove(&other);
        assert_eq!(stranger.proof, Proof::Waiting);
        assert!(stranger.call::<SandboxState>(Command::SandboxGet(Empty {})).is_err());
        stranger.prove(&other);
        assert!(matches!(stranger.proof, Proof::Failed(_)), "one proof per connection");
        assert!(stranger.call::<DesktopKeysOk>(Command::DesktopKeys(Empty {})).is_err(), "only a proven Desktop sees the list");
        let keys: DesktopKeysOk = c.call(Command::DesktopKeys(Empty {})).unwrap();
        assert_eq!(keys.keys.iter().map(|k| k.accepted).collect::<Vec<_>>(), [true, false]);
        let _: DesktopKeysOk = c.call(Command::DesktopKeyAccept(DesktopKeyRef { public_key: other.public() })).unwrap();
        // a new Desktop waiting, then accepted, is in the log by the start of its key (IKE-224)
        let short: String = other.public().chars().take(12).collect();
        let log = logged(&d);
        assert!(log.lines().any(|l| l.contains("\"desktop.key_added\"") && l.contains(&short) && l.contains(r#""accepted":false"#)), "{log}");
        assert!(log.lines().any(|l| l.contains("\"desktop.key_accepted\"") && l.contains(&short)), "{log}");
        assert!(stranger.call::<SandboxState>(Command::SandboxGet(Empty {})).is_ok(), "the waiting connection is let in once accepted");
        let mut again = keyless(&d);
        again.prove(&other);
        assert_eq!(again.proof, Proof::Accepted);
        assert!(again.call::<SandboxState>(Command::SandboxGet(Empty {})).is_ok());
        drop((c, helper, stranger, again));
        rt.stop();
        let _ = std::fs::remove_dir_all(&other_dir);
    }

    #[test]
    fn the_run_sandbox_is_listed_and_only_the_desktop_reads_or_changes_it() {
        let d = dir("sandbox");
        let rt = start(HostOptions::new(&d)).unwrap();
        let c = HostClient::connect(&d).unwrap();
        assert!(c.hello.caps.iter().any(|x| x == CAP_SANDBOX));
        let st: SandboxState = c.call(Command::SandboxGet(Empty {})).unwrap();
        assert!(!st.set.off && st.set.domains == st.defaults, "{st:?}");
        let other = HostClient::connect_as(&d, Duration::from_secs(15), "helper").unwrap();
        let off = SandboxSet { off: true, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None };
        assert!(other.call::<SandboxState>(Command::SandboxSet(off.clone())).is_err());
        assert!(other.call::<SandboxState>(Command::SandboxGet(Empty {})).is_err());
        let st: SandboxState = c.call(Command::SandboxSet(off)).unwrap();
        assert!(st.set.off && st.set.domains.is_empty());
        assert!(d.join("sandbox.json").exists());
        // turning it off is in the log; the refused tries are not (IKE-224)
        let log = logged(&d);
        assert_eq!(log.matches("\"sandbox.set\"").count(), 1, "{log}");
        assert!(log.contains(r#""off":true"#) && log.contains(r#""onlyFenced":false"#));
        drop((c, other));
        rt.stop();
    }

    #[test]
    fn the_host_of_this_machine_lists_the_api_and_opens_it_and_closes_it_when_it_ends() {
        let d = dir("api");
        let mut o = HostOptions::new(&d);
        o.api = true;
        let rt = start(o).unwrap();
        let c = HostClient::connect(&d).unwrap();
        assert!(c.hello.caps.iter().any(|x| x == CAP_API));
        assert!(c.hello.caps.iter().any(|x| x == CAP_PHONE));
        let st: PhoneState = c.call(Command::PhoneStatus(Empty {})).unwrap();
        assert!(!st.paired && !st.running && !st.enabled, "{st:?}");
        assert!(c.hello.caps.iter().any(|x| x == CAP_PHONE_APPROVE));
        let p: PhoneProfile = c.call(Command::PhoneProfileGet(Empty {})).unwrap();
        assert!(p.dirs.is_empty() && p.start.permissions.is_some(), "read only until the app says otherwise: {p:?}");
        let set: PhoneProfile = c.call(Command::PhoneProfileSet(PhoneProfile { dirs: vec![d.to_string_lossy().into()], ..Default::default() })).unwrap();
        assert_eq!(set.dirs.len(), 1);
        assert!(c.call::<PhoneProfile>(Command::PhoneProfileSet(PhoneProfile { dirs: vec!["relative".into()], ..Default::default() })).is_err());
        let ok: ApiTokenOk = c.call(Command::ApiTokenCreate(ApiTokenCreate { name: "bot".into(), scopes: vec!["read".into()] })).unwrap();
        let list: ApiTokenListOk = c.call(Command::ApiTokenList(Empty {})).unwrap();
        assert_eq!((list.tokens.len(), list.tokens[0].id.as_str()), (1, ok.token.id.as_str()));
        let port = list.port.unwrap();
        assert!(std::fs::read_to_string(d.join("api.json")).unwrap().contains(&port.to_string()));
        // 20 requests as large as a body may be, of texts JSON writes six bytes for one: the list still fits one frame
        let task: ApiTokenOk = c.call(Command::ApiTokenCreate(ApiTokenCreate { name: "big".into(), scopes: vec!["task".into()] })).unwrap();
        let prompt = "\u{1}".repeat(60 * 1024 / 6);
        for _ in 0..20 {
            let body = serde_json::json!({ "title": "\u{1}".repeat(30), "prompt": prompt, "cwd": d.to_string_lossy() }).to_string();
            let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
            std::io::Write::write_all(&mut s, format!("POST /v1/tasks HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {}\r\nContent-Length: {}\r\n\r\n{body}", task.secret, body.len()).as_bytes()).unwrap();
            let mut out = String::new();
            let _ = std::io::Read::read_to_string(&mut s, &mut out);
            assert!(out.starts_with("HTTP/1.1 202"), "{out}");
        }
        let list: ApiRequestListOk = c.call(Command::ApiRequestList(ApiRequestList::default())).unwrap();
        assert_eq!(list.requests.len(), 20);
        assert_eq!(list.requests[0].body["prompt"].as_str().unwrap().chars().count(), 301, "cut, with a mark");
        let whole: ApiRequestOk = c.call(Command::ApiRequestGet(IdRef { id: list.requests[0].id.clone() })).unwrap();
        assert_eq!(whole.request.body["prompt"].as_str().unwrap(), prompt);
        drop(c);
        rt.stop();
        rt.wait();
        assert!(!d.join("api.json").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_task_runs_on_a_host_session_and_follows_its_exit_code_and_runs_again() {
        let d = dir("run");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        assert_eq!(c.hello.caps, [CAP_TASKS, CAP_RUNTIME, CAP_DELEGATION, CAP_WORKFLOWS, CAP_EXTENSIONS, CAP_SANDBOX, CAP_WFRUN_RESUME, CAP_EVAL_STATS, CAP_NOTES, CAP_HOST_LOAD, CAP_DESKTOP_PROOF, CAP_EVENTS_PAGE, CAP_QUEUE, CAP_MONITORS, CAP_REVIEW, CAP_WEBHOOK, CAP_SECRETS]);
        assert_eq!(c.hello.runtimes, ["claude", "fake"], "a debug build has Claude Code and the fake runtime");
        let _: Empty = c.call(Command::TaskWatch(Empty {})).unwrap();
        let t = make_task(&c, "Fix");
        let e = start_run(&c, &t.id, "run-1", exits_with(0)).unwrap();
        assert_eq!((e.attempt, e.session.as_str(), e.claude_session.as_deref()), (1, "run-1", Some("claude-1")));
        wait_until(15, "the first run to end", || state_of(&c, &t.id).0 == TaskObserved::Succeeded);
        assert_eq!(state_of(&c, &t.id).1, [(1, ExecutionObserved::Exited, Some(0))]);
        // run again: a new Execution, the Task is running, then failed by the exit code
        let e2 = start_run(&c, &t.id, "run-2", exits_with(3)).unwrap();
        assert_eq!(e2.attempt, 2);
        wait_until(15, "the second run to end", || state_of(&c, &t.id).0 == TaskObserved::Failed);
        assert_eq!(state_of(&c, &t.id).1, [(1, ExecutionObserved::Exited, Some(0)), (2, ExecutionObserved::Exited, Some(3))]);
        let kinds = task_kinds(&c, 40, 1);
        for k in ["execution.started", "execution.running", "execution.exited", "task.updated"] {
            assert!(kinds.iter().any(|x| x == k), "{k} in {kinds:?}");
        }
        let tail: EventsTailOk = c.call(Command::EventsTail(EventsTail { since_seq: 0, limit: 500 })).unwrap();
        assert!(!serde_json::to_string(&tail.events).unwrap().contains("the secret prompt"));
        open_until_down(&d, rt);
    }

    #[test]
    fn a_task_has_one_run_at_a_time_and_a_cancelled_task_does_not_run() {
        let d = dir("one-run");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        let t = make_task(&c, "Long");
        let e = start_run(&c, &t.id, "long-1", ticker()).unwrap();
        wait_until(15, "the run to be running", || state_of(&c, &t.id).1.first().is_some_and(|r| r.1 == ExecutionObserved::Running));
        // a second start, on the same or another session, is refused; so is a session that is taken
        assert_eq!(failed(start_run(&c, &t.id, "long-2", ticker())), ErrorCode::Exists);
        let other = make_task(&c, "Other");
        assert_eq!(failed(start_run(&c, &other.id, "long-1", ticker())), ErrorCode::Exists);
        assert_eq!(state_of(&c, &other.id), (TaskObserved::New, vec![]), "a refused start leaves nothing behind");
        assert_eq!(failed(start_run(&c, "tk-nope", "x", ticker())), ErrorCode::NotFound);
        assert_eq!(failed(start_run(&c, &t.id, "bad id!", ticker())), ErrorCode::InvalidArgs);
        // cancelling the Task stops the run; the Task stays cancelled when the session ends
        let _: Empty = c.call(Command::TaskCancel(IdRef { id: t.id.clone() })).unwrap();
        wait_until(20, "the session to end", || state_of(&c, &t.id).1.first().is_some_and(|r| r.1 == ExecutionObserved::Exited));
        assert_eq!(state_of(&c, &t.id).0, TaskObserved::Cancelled);
        assert_eq!(failed(start_run(&c, &t.id, "long-3", ticker())), ErrorCode::InvalidArgs);
        let _ = e;
        open_until_down(&d, rt);
    }

    #[test]
    fn a_session_that_cannot_start_ends_its_run_and_fails_the_task() {
        let d = dir("nospawn");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        let t = make_task(&c, "Nothing to run");
        assert_eq!(failed(start_run(&c, &t.id, "no-1", vec!["/no/such/program-iketerm".into()])), ErrorCode::SpawnFailed);
        assert_eq!(state_of(&c, &t.id), (TaskObserved::Failed, vec![(1, ExecutionObserved::Exited, None)]));
        // the Task can run again
        assert!(start_run(&c, &t.id, "no-2", exits_with(0)).is_ok());
        wait_until(15, "the rerun to end", || state_of(&c, &t.id).0 == TaskObserved::Succeeded);
        open_until_down(&d, rt);
    }

    #[test]
    fn a_session_killed_by_hand_ends_its_run_and_fails_the_task() {
        let d = dir("byhand");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        let t = make_task(&c, "Closed tab");
        start_run(&c, &t.id, "hand-1", ticker()).unwrap();
        wait_until(15, "the run to be running", || state_of(&c, &t.id).0 == TaskObserved::Running);
        let _: Empty = c.call(Command::Kill(SessionRef { session: "hand-1".into() })).unwrap();
        wait_until(20, "the run to end", || state_of(&c, &t.id).0 == TaskObserved::Failed);
        assert_eq!(state_of(&c, &t.id).1[0].1, ExecutionObserved::Exited);
        open_until_down(&d, rt);
    }

    #[test]
    fn a_host_that_starts_again_marks_the_runs_the_last_one_left_open_as_lost() {
        let d = dir("lost");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        let t = make_task(&c, "Cut off");
        start_run(&c, &t.id, "lost-1", ticker()).unwrap();
        wait_until(15, "the run to be running", || state_of(&c, &t.id).0 == TaskObserved::Running);
        drop(c);
        // the host dies with its sessions; what it wrote stays
        rt.stop();
        rt.wait();
        let d2 = successor(&d, "lost2");
        let _ = std::fs::remove_dir_all(&d);
        {
            // the old host recorded the exit as it stopped its sessions; put the run back as it would be after a crash
            let db = rusqlite::Connection::open(d2.join("host.db")).unwrap();
            db.execute("UPDATE executions SET observed = 'running', exit_code = NULL, ended_at = NULL", []).unwrap();
            db.execute("UPDATE tasks SET observed = 'running'", []).unwrap();
        }
        let (d, rt) = (d2.clone(), running(&d2, 60_000));
        let c = HostClient::connect(&d).unwrap();
        assert_eq!(state_of(&c, &t.id), (TaskObserved::Failed, vec![(1, ExecutionObserved::Lost, None)]));
        let tail: EventsTailOk = c.call(Command::EventsTail(EventsTail { since_seq: 0, limit: 500 })).unwrap();
        assert!(tail.events.iter().any(|e| e["type"] == "execution.lost"));
        // and it runs again
        assert!(start_run(&c, &t.id, "lost-2", exits_with(0)).is_ok());
        open_until_down(&d, rt);
    }

    /// A connection of its own, opened with the protocol by hand: a `HostClient` keeps its stream open on a thread after it is dropped, so it
    /// cannot stand for a Desktop that goes away.
    fn raw_connection_watching_tasks(d: &std::path::Path) -> interprocess::local_socket::Stream {
        let info = read_host_info(d).unwrap();
        let stream = super::super::transport::connect(d).unwrap();
        let hello = Request { id: 1, cmd: Command::Hello(Hello { proto: PROTO, token: info.token, client: "desktop".into(), version: "x".into() }) };
        write_frame(&mut &stream, &Frame::Req(hello)).unwrap();
        assert!(matches!(read_frame(&mut &stream), Ok(Some(Frame::Res(r))) if r.ok));
        write_frame(&mut &stream, &Frame::Req(Request { id: 2, cmd: Command::TaskWatch(Empty {}) })).unwrap();
        assert!(matches!(read_frame(&mut &stream), Ok(Some(Frame::Res(r))) if r.ok));
        stream
    }

    #[test]
    fn what_a_connection_watches_ends_with_the_connection() {
        let d = dir("watchend");
        let rt = running(&d, 60_000);
        let gone = raw_connection_watching_tasks(&d);
        assert_eq!(rt.task_watchers(), 1);
        drop(gone);
        // the watcher notices the end of its connection, and the list drops it at the next change
        std::thread::sleep(Duration::from_millis(1200));
        let b = HostClient::connect(&d).unwrap();
        make_task(&b, "any");
        assert_eq!(rt.task_watchers(), 0, "no watcher is left for a connection that is gone");
        open_until_down(&d, rt);
    }

    #[test]
    fn a_host_that_takes_the_connection_and_never_answers_does_not_hold_the_client_for_ever() {
        let d = dir("stuck");
        std::fs::create_dir_all(&d).unwrap();
        // a listener that nobody serves: the connection is taken, the hello is never read
        let _listener = super::super::transport::listen(&d).unwrap();
        crate::host_proto::auth::write_host_info(&d, &HostInfo { proto: PROTO, pid: std::process::id(), token: "t".repeat(32), started_at: "x".into(), version: "x".into() }).unwrap();
        let started = Instant::now();
        match HostClient::connect_within(&d, Duration::from_millis(800)) {
            Err(ClientError::Io(m)) => assert!(m.contains("in time"), "{m}"),
            other => panic!("expected a timeout: {:?}", other.map(|_| ())),
        }
        assert!(started.elapsed() < Duration::from_secs(5), "it gave up after about the time given");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_line_in_host_log_from_an_earlier_start_is_not_given_as_the_reason() {
        use super::super::client::ensure_host;
        let d = dir("oldlog");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("host.log"), "host: cannot start: Is a directory (os error 21)\n").unwrap();
        // a program that is not a host: it starts, writes nothing and no host answers
        let exe = if cfg!(windows) { std::path::PathBuf::from("cmd.exe") } else { std::path::PathBuf::from("/usr/bin/true") };
        std::thread::sleep(Duration::from_millis(1500)); // the old line is older than the start by more than the tolerance
        match ensure_host(&d, &exe) {
            Err(ClientError::NoHost(m)) | Err(ClientError::Io(m)) => assert!(!m.contains("Is a directory"), "an old line was shown as the cause: {m}"),
            other => panic!("expected a failure: {:?}", other.map(|_| ())),
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    // ---- runs of a runtime through the socket (Phase 2, W2) ----

    fn start_runtime(c: &HostClient, task: &str) -> Result<Execution, ClientError> {
        c.call::<ExecutionOk>(Command::ExecutionStart(ExecutionStart { task: task.into(), runtime: Some("fake".into()), ..Default::default() })).map(|o| o.execution)
    }

    fn task_with_script(c: &HostClient, script: &str) -> Task {
        c.call::<TaskOk>(Command::TaskCreate(NewTask { title: "Run".into(), prompt: script.into(), cwd: "/tmp".into(), repo: None, legacy: None, grant: None })).unwrap().task
    }

    #[test]
    fn a_runtime_runs_a_task_through_the_socket_and_the_result_comes_back_only_by_task_get() {
        let d = dir("rtrun");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        assert!(c.hello.caps.iter().any(|x| x == CAP_RUNTIME));
        let _: Empty = c.call(Command::TaskWatch(Empty {})).unwrap();
        let t = task_with_script(&c, r#"[{"event":"started","runtime_session":"s-9"},{"event":"usage","cost_usd":0.5,"turns":2},{"event":"finished","outcome":"succeeded","result":"secret result"}]"#);
        let e = start_runtime(&c, &t.id).unwrap();
        assert_eq!((e.runtime.as_str(), e.mode), ("fake", RunMode::Headless));
        wait_until(15, "the Task to succeed", || state_of(&c, &t.id).0 == TaskObserved::Succeeded);
        let got: TaskWithExecutions = c.call(Command::TaskGet(IdRef { id: t.id.clone() })).unwrap();
        let x = &got.executions[0];
        assert_eq!((x.result.as_deref(), x.runtime_session.as_deref(), x.cost_usd, x.outcome), (Some("secret result"), Some("s-9"), Some(0.5), Some(RunOutcome::Succeeded)));
        // every push of the run is public
        let mut pushed = 0;
        while let Ok(ev) = c.recv_event(Duration::from_millis(300)) {
            if let Event::TaskEvent { execution: Some(x), .. } = ev {
                assert!(x.result.is_none() && x.denied.is_empty());
                pushed += 1;
            }
        }
        assert!(pushed >= 3, "started, running, usage, exited: {pushed}");
        let tail: EventsTailOk = c.call(Command::EventsTail(EventsTail { since_seq: 0, limit: 200 })).unwrap();
        assert!(!serde_json::to_string(&tail.events).unwrap().contains("secret result"));
        // asked for what the host cannot do: an answer, not a dropped connection
        match c.call::<ExecutionOk>(Command::ExecutionStart(ExecutionStart { task: t.id.clone(), runtime: Some("nothing".into()), ..Default::default() })) {
            Err(ClientError::Failed(e)) => assert_eq!(e.code, ErrorCode::InvalidArgs),
            other => panic!("{:?}", other.map(|_| ())),
        }
        open_until_down(&d, rt);
    }

    #[test]
    fn a_host_told_to_stop_cancels_the_runs_it_has_and_says_so_in_its_log() {
        let d = dir("rtdown");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        let t = task_with_script(&c, r#"[{"event":"started"},{"event":"hang"}]"#);
        start_runtime(&c, &t.id).unwrap();
        wait_until(15, "the run to be running", || state_of(&c, &t.id).1.first().is_some_and(|r| r.1 == ExecutionObserved::Running));
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
        let log: String = std::fs::read_dir(d.join("events")).unwrap().flatten().filter_map(|f| std::fs::read_to_string(f.path()).ok()).collect();
        let exited = log.lines().find(|l| l.contains("\"execution.exited\"")).expect("the run's end is in the log");
        assert!(exited.contains("\"outcome\":\"cancelled\""), "{exited}");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// One request on a connection of its own (a `HostClient` keeps its stream open on a thread after it is dropped, so it cannot stand for a
    /// Desktop that goes away): the answer's `ok` and data.
    fn raw_call(stream: &interprocess::local_socket::Stream, id: u64, cmd: Command) -> serde_json::Value {
        write_frame(&mut &*stream, &Frame::Req(Request { id, cmd })).unwrap();
        loop {
            match read_frame(&mut &*stream) {
                Ok(Some(Frame::Res(r))) if r.id == id => {
                    assert!(r.ok, "{:?}", r.error);
                    return r.data.unwrap_or_default();
                }
                Ok(Some(_)) => continue,
                other => panic!("no answer: {:?}", other.map(|_| ())),
            }
        }
    }

    #[test]
    fn a_host_with_a_run_going_and_nobody_connected_does_not_end_by_itself() {
        let d = dir("rtidle");
        let rt = running(&d, 1_500);
        let info = read_host_info(&d).unwrap();
        let stream = super::super::transport::connect(&d).unwrap();
        let hello = Request { id: 1, cmd: Command::Hello(Hello { proto: PROTO, token: info.token, client: "desktop".into(), version: "x".into() }) };
        write_frame(&mut &stream, &Frame::Req(hello)).unwrap();
        let Ok(Some(Frame::Res(r))) = read_frame(&mut &stream) else { panic!("no hello") };
        assert!(r.ok);
        // work starts from a proven Desktop only (IKE-223): this connection proves itself with the folder's key, as the app does
        let nonce = r.data.unwrap()["nonce"].as_str().unwrap().to_string();
        let key = crate::host_proto::proof::DesktopKey::load(&d, "local").unwrap().unwrap();
        let prove = DesktopProve { public_key: key.public(), signature: key.sign(&nonce), label: "test".into() };
        assert_eq!(raw_call(&stream, 9, Command::DesktopProve(prove))["accepted"], true);
        let task = raw_call(&stream, 2, Command::TaskCreate(NewTask { title: "T".into(), prompt: r#"[{"event":"started"},{"event":"hang"}]"#.into(), cwd: "/tmp".into(), repo: None, legacy: None, grant: None }));
        let task_id = task["task"]["id"].as_str().unwrap().to_string();
        let exec = raw_call(&stream, 3, Command::ExecutionStart(ExecutionStart { task: task_id.clone(), runtime: Some("fake".into()), ..Default::default() }));
        let exec_id = exec["execution"]["id"].as_str().unwrap().to_string();
        drop(stream);
        // no connection and no session, but a run: well past the idle time the host is still there
        std::thread::sleep(Duration::from_millis(3_500));
        let c = HostClient::connect(&d).expect("a host with a run going stays");
        let _: Empty = c.call(Command::ExecutionCancel(IdRef { id: exec_id })).unwrap();
        wait_until(10, "the run to end", || state_of(&c, &task_id).1.first().is_some_and(|r| r.1 == ExecutionObserved::Exited));
        open_until_down(&d, rt);
    }
}
