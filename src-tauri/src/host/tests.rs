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

/// IKE-367: the thread that writes the input is stuck in a write when the terminal is stopped, and it still ends.
#[test]
fn a_terminal_stuck_on_its_input_is_stopped_and_holds_no_thread() {
    let (h, _log) = host_with(1 << 20);
    h.spawn(&spawn_args("stuck", &sleeper())).unwrap();
    h.write("stuck", &("x".repeat(63) + "\n").repeat(4096)).expect("accepted, not waited for");
    // Unix echoes what the terminal took: the write is under way, and far from done. ConPTY takes all input itself.
    if cfg!(unix) {
        wait_until(10, "the write to start", || replay(&h, "stuck", 0).1.contains("xxxx"));
    }
    h.kill("stuck").unwrap();
    let s = h.get("stuck").unwrap();
    assert!(s.wait_exited(Duration::from_secs(10)), "not stopped");
    assert!(s.input_ended(Duration::from_secs(5)), "the writing thread is still there");
    assert!(h.write("stuck", "x").is_err(), "an ended terminal takes no input");
    // and one that had no input at all
    h.spawn(&spawn_args("quiet", &on(&["sh", "-c", "exit 0"], &["cmd", "/c", "exit 0"]))).unwrap();
    let s = h.get("quiet").unwrap();
    assert!(s.wait_exited(Duration::from_secs(20)) && s.input_ended(Duration::from_secs(5)));
}

/// IKE-367: the program ends and leaves a child that holds the terminal and reads nothing. The write under way still ends.
#[cfg(unix)]
#[test]
fn a_terminal_whose_program_left_a_child_holding_it_keeps_no_writing_thread() {
    let (h, _log) = host_with(1 << 20);
    h.spawn(&spawn_args("left", &on(&["sh", "-c", "trap '' HUP; sleep 10 & sleep 1"], &[]))).unwrap();
    h.write("left", &("x".repeat(63) + "\n").repeat(4096)).expect("accepted, not waited for");
    let s = h.get("left").unwrap();
    assert!(s.wait_exited(Duration::from_secs(15)), "the program did not end");
    assert!(s.input_ended(Duration::from_secs(5)), "the writing thread is still there");
}

#[test]
fn many_writes_reach_a_program_that_reads_whole_and_in_order() {
    let (h, _log) = host_with(1 << 20);
    let reads = on(
        &["sh", "-c", "echo ready; i=0; ok=yes; while [ $i -lt 200 ]; do read x; [ \"$x\" = \"line $i\" ] || ok=\"no at $i\"; i=$((i+1)); done; echo all-$ok"],
        &["powershell", "-NoProfile", "-Command", "Write-Output 'ready'; $ok = 'yes'; for ($i = 0; $i -lt 200; $i++) { if ((Read-Host) -ne ('line ' + $i)) { $ok = 'no at ' + $i } }; Write-Output ('all-' + $ok)"],
    );
    h.spawn(&spawn_args("reads", &reads)).unwrap();
    wait_until(30, "the program to start", || replay(&h, "reads", 0).1.contains("ready"));
    for i in 0..200 {
        h.write("reads", &format!("line {i}\r")).unwrap();
    }
    assert!(h.get("reads").unwrap().wait_exited(Duration::from_secs(60)), "the program did not get every line");
    let said = replay(&h, "reads", 0).1;
    assert!(said.contains("all-yes"), "{said}");
}

/// A program that ignores the hangup stays `running` for the length of the grace: the stop is under way, and takes no input.
#[cfg(unix)]
#[test]
fn a_terminal_that_is_being_stopped_takes_no_input() {
    let (h, _log) = host_with(1 << 20);
    h.spawn(&spawn_args("deaf", &on(&["sh", "-c", "trap '' HUP; echo ready; sleep 60"], &[]))).unwrap();
    wait_until(10, "the program to start", || replay(&h, "deaf", 0).1.contains("ready"));
    h.kill("deaf").unwrap();
    let refused = h.write("deaf", "x").expect_err("input was taken while stopping");
    assert_eq!(refused.message, "Terminal đang được dừng");
    assert!(h.get("deaf").unwrap().wait_exited(Duration::from_secs(10)));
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
            // (`end - seq` is what the ring took: less than the text when a read ended inside an escape sequence, ConPTY prints them)
            assert!(end >= seq, "an event does not end before it starts");
            next = end;
            got.push_str(&text);
        }
    }
    h.detach("tick", 1).unwrap();
    h.stop_all(Duration::from_secs(10));
    let (_, all) = replay(&h, "tick", 0);
    assert!(all.starts_with(&got), "what the client saw is the start of what the host kept");
    assert!(next <= info(&h, "tick").next_seq, "the events end inside the stream the host stored");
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

    /// AC1, AC7: a new line is the old fields with the same values, plus the line's id and the host's stable id, and nothing else: no key
    /// appears in `data`, and `host` is still the pid, a number.
    #[test]
    fn a_new_line_adds_an_id_and_the_host_id_to_the_old_fields_and_nothing_else() {
        use crate::host_proto::auth::is_uuid;
        let (d, now) = (dir("newline"), clock(at(2026, 12, 2)));
        let log = open(&d, Limits::default(), &now);
        log.append(Some("tab-1"), "session.spawned", json!({ "argv0": "claude", "cwd": "/r/app" })).unwrap();
        log.append(None, "host.started", json!({})).unwrap();
        let l = lines(&d, "2026-12-02");
        let mut keys: Vec<&str> = l[0].as_object().unwrap().keys().map(|k| k.as_str()).collect();
        keys.sort();
        assert_eq!(keys, ["data", "host", "hostUid", "id", "seq", "session", "ts", "type", "v"], "no corr and no cause: absent, not null");
        assert_eq!((l[0]["v"].clone(), l[0]["seq"].clone(), l[0]["host"].clone(), l[0]["session"].clone(), l[0]["type"].clone()), (json!(1), json!(1), json!(77), json!("tab-1"), json!("session.spawned")));
        assert!(l[0]["host"].is_u64(), "the pid, as a number");
        assert_eq!(l[0]["data"], json!({ "argv0": "claude", "cwd": "/r/app" }));
        assert!(is_uuid(l[0]["id"].as_str().unwrap()) && is_uuid(l[0]["hostUid"].as_str().unwrap()));
        assert_eq!(l[0]["hostUid"].as_str(), Some(log.host_uid()));
        assert_eq!(l[0]["hostUid"], l[1]["hostUid"], "one host id for the whole log");
        assert_ne!(l[0]["id"], l[1]["id"]);
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// AC2: 10 000 events through one log, 10 000 through the same folder opened again (the `seq` goes on, the ids do not repeat) and 10 000
    /// through a second log with another host id: no id twice.
    #[test]
    fn event_ids_do_not_repeat_through_one_log_a_reopened_folder_or_a_second_host() {
        let (d, now) = (dir("uniq"), clock(at(2026, 12, 2)));
        let mut seen = std::collections::HashSet::new();
        let run = |log: &Arc<EventLog>, d: &std::path::Path| -> Vec<String> {
            for _ in 0..10_000 {
                log.append(None, "x", json!({})).unwrap();
            }
            let all: Vec<Value> = std::fs::read_dir(d).unwrap().flatten().flat_map(|f| std::fs::read_to_string(f.path()).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect::<Vec<Value>>()).collect();
            all.iter().map(|v| v["id"].as_str().unwrap().to_string()).collect()
        };
        let first = open(&d, Limits::default(), &now);
        seen.extend(run(&first, &d));
        assert_eq!(seen.len(), 10_000);
        let again = open(&d, Limits::default(), &now);
        seen.extend(run(&again, &d));
        assert_eq!(seen.len(), 20_000, "a folder opened again: new ids, the old ones kept");
        let d2 = dir("uniq2");
        let second = EventLog::open_with_uid(&d2, 78, &crate::host_proto::auth::new_uuid().unwrap(), Limits::default(), Box::new(Local::now)).unwrap();
        assert_ne!(first.host_uid(), second.host_uid());
        seen.extend(run(&second, &d2));
        assert_eq!(seen.len(), 30_000, "a second host: no id of the first");
        std::fs::remove_dir_all(&d).unwrap();
        std::fs::remove_dir_all(&d2).unwrap();
    }

    /// AC3, security note 4: `corr` and `cause` are optional. Given and valid, both are kept and read back; absent or not valid, the key is
    /// not in the line (not `null`) and nothing of the bad value is written. No event the host writes fills them (V0).
    #[test]
    fn corr_and_cause_are_kept_when_valid_and_are_absent_otherwise() {
        let (d, now) = (dir("corr"), clock(at(2026, 12, 2)));
        let log = open(&d, Limits::default(), &now);
        let cause = crate::host_proto::auth::new_uuid().unwrap();
        log.append_linked(None, "a", json!({}), Some("task-1.run:2_x"), Some(&cause)).unwrap();
        log.append(None, "b", json!({})).unwrap();
        let long = "x".repeat(65);
        for (corr, cause) in [(Some(""), Some("")), (Some("a b"), Some("not-a-uuid")), (Some("a/b"), Some("AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA")), (Some("é"), None), (Some(long.as_str()), Some("../../etc"))] {
            log.append_linked(None, "c", json!({}), corr, cause).unwrap();
        }
        let l = lines(&d, "2026-12-02");
        assert_eq!((l[0]["corr"].as_str(), l[0]["cause"].as_str()), (Some("task-1.run:2_x"), Some(cause.as_str())));
        for v in &l[1..] {
            let o = v.as_object().unwrap();
            assert!(!o.contains_key("corr") && !o.contains_key("cause"), "{v}");
        }
        let read = log.tail(0, 100);
        assert_eq!(read[0]["cause"], json!(cause), "read back");
        let max = "y".repeat(64);
        log.append_linked(None, "d", json!({}), Some(&max), None).unwrap();
        assert_eq!(lines(&d, "2026-12-02").last().unwrap()["corr"], json!(max), "64 characters are kept");
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// A copy of the committed old-shape log (`testdata/v0-2-old-log`, lines from before ids) in a folder of this test.
    fn old_fixture(name: &str) -> std::path::PathBuf {
        let d = dir(name);
        std::fs::create_dir_all(&d).unwrap();
        for f in std::fs::read_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/host/testdata/v0-2-old-log/events")).unwrap().flatten() {
            std::fs::write(d.join(f.file_name()), std::fs::read(f.path()).unwrap()).unwrap();
        }
        d
    }

    /// AC4: a log of old lines (two day files, the newest ending in a line a crash cut) is read as it is: each old line comes back as the JSON
    /// it was, with no id added; the next `seq` is the old last plus one; a file of old and new lines in turn reads whole; `reconcile` still
    /// finds the session that never ended.
    #[test]
    fn an_old_log_without_ids_still_reads_and_a_new_line_goes_on_after_it() {
        let d = old_fixture("oldlog");
        let whole = |f: &str| -> Vec<Value> { std::fs::read_to_string(d.join(f)).unwrap().lines().filter_map(|l| serde_json::from_str(l).ok()).collect() };
        let old: Vec<Value> = [whole("2026-12-09.jsonl"), whole("2026-12-10.jsonl")].concat();
        assert_eq!(old.len(), 12, "the cut line is not a line");
        let now = clock(at(2026, 12, 10));
        let log = open(&d, Limits::default(), &now);
        assert_eq!(log.tail(0, 100), old, "each old line is the value it was");
        assert!(log.tail(0, 100).iter().all(|v| v.get("id").is_none() && v.get("hostUid").is_none()));
        let (page, days, head) = log.page(None, None, 100, |_| true);
        assert_eq!((page.len(), head, days.len()), (12, 12, 2));
        assert!(page.iter().all(|v| v.get("id").is_none()), "a page adds the day and no id");
        assert_eq!(log.append(Some("tab-2"), "session.exited", json!({ "code": 0 })).unwrap(), 13, "the old last plus one");
        let last = std::fs::read_to_string(d.join("2026-12-10.jsonl")).unwrap();
        let rows: Vec<&str> = last.lines().collect();
        assert!(rows[5].ends_with("\"sess") && serde_json::from_str::<Value>(rows[6]).is_ok(), "the cut line is closed, the new line is whole on its own line");
        let mixed = log.tail(0, 100);
        assert_eq!(mixed.len(), 13);
        assert_eq!(mixed[12]["seq"], 13);
        assert!(mixed[12]["id"].is_string() && mixed[11].get("id").is_none());
        // tab-1 ended on the first day; tab-2 was spawned and ended above, so nothing is open now
        assert!(log.reconcile().is_empty());
        let d2 = old_fixture("oldlog2");
        let reopened = open(&d2, Limits::default(), &now);
        assert_eq!(reopened.reconcile(), ["tab-2"], "the session the old host left open");
        std::fs::remove_dir_all(&d).unwrap();
        std::fs::remove_dir_all(&d2).unwrap();
    }

    /// AC5b: on new lines every old key has its old value and the new keys are extra; the tail and the page carry them whole.
    #[test]
    fn the_tail_and_the_page_of_new_lines_keep_every_old_key_and_add_the_ids() {
        let (d, now) = (dir("newkeys"), clock(at(2026, 12, 2)));
        let log = open(&d, Limits::default(), &now);
        log.append(Some("tab-1"), "session.spawned", json!({ "argv0": "claude" })).unwrap();
        log.append(None, "execution.exited", json!({ "execution": { "id": "ex-1", "costUsd": 0.5 } })).unwrap();
        let (page, days, head) = log.page(None, None, 10, |_| true);
        assert_eq!((head, days[0].1, days[0].2), (2, 0.5, 1), "the cost of the day is as it was");
        for v in log.tail(0, 10).iter().chain(page.iter()) {
            for k in ["v", "seq", "ts", "host", "session", "type", "data"] {
                assert!(v.get(k).is_some(), "{k}");
            }
            assert_eq!(v["host"], 77);
            assert!(v["id"].is_string() && v["hostUid"].is_string());
        }
        assert_eq!(page[0]["day"], "2026-12-02");
        assert_eq!(log.tail(0, 10)[1]["data"], json!({ "execution": { "id": "ex-1", "costUsd": 0.5 } }));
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

    /// Reads `rx` into `got` until it holds `needle`, or fails after `secs`. Each event must start where the one before ended.
    fn read_until(rx: &mpsc::Receiver<Event>, got: &mut String, next: &mut u64, needle: &str, secs: u64) {
        let end = Instant::now() + Duration::from_secs(secs);
        while !got.contains(needle) {
            assert!(Instant::now() < end, "gave up waiting for {needle} ({} bytes came)", got.len());
            if let Ok(Event::Output { seq, end, text, .. }) = rx.recv_timeout(Duration::from_millis(200)) {
                assert_eq!(seq, *next, "no gap and no repeat");
                *next = end;
                got.push_str(&text);
            }
        }
    }

    /// AC29 and AC33 (IKE-343). A picture of 3 MB (more than `OUTPUT_CHUNK` and than `MAX_FRAME`) printed in a host terminal reaches a
    /// client that is attached from the start whole and in order; the host then keeps none of it in its ring, its replay or its event
    /// log. The picture comes from a file with no line feed (not a 3 MB argument), and the program prints it only after the client
    /// has attached. On Windows, ConPTY may rewrite or drop picture sequences: there the text around the picture is asserted and
    /// whether the picture came through is printed (AC41 is a finding there, not a failure).
    #[test]
    fn a_picture_of_3_mb_reaches_an_attached_client_whole_and_in_order() {
        let (d, now) = (dir("picture"), clock(at(2026, 12, 2)));
        let log = open(&d, Limits::default(), &now);
        let files = dir("picture-files");
        std::fs::create_dir_all(&files).unwrap();
        let h = Host::new(log.clone(), RING_BYTES);
        let base64: String = ('A'..='Z').chain('a'..='z').chain('0'..='9').chain(['+', '/']).collect();
        let sixel_chars: String = ('?'..='~').collect();
        assert_eq!((base64.len(), sixel_chars.len()), (64, 64));
        let pictures = [
            ("kitty", format!("\x1b_Ga=T,f=100;{base64}{}\x1b\\", "A".repeat(3 << 20)), base64),
            ("sixel", format!("\x1bPq#0;2;0;0;0{sixel_chars}{}\x1b\\", "~".repeat(3 << 20)), sixel_chars),
        ];
        let argv = on(
            &["sh", "-c", "printf READY; read x; cat \"$PICTURE_FILE\""],
            &["powershell", "-NoProfile", "-Command", "[Console]::Out.Write('READY'); [void][Console]::ReadLine(); [Console]::Out.Write([IO.File]::ReadAllText($env:PICTURE_FILE))"],
        );
        for (kind, picture, prefix) in &pictures {
            let (before, after) = (format!("BEFORE-{kind}"), format!("AFTER-{kind}"));
            let content = format!("{before}{picture}{after}");
            assert!(!content.contains('\n') && content.len() > 3 << 20);
            let file = files.join(format!("{kind}.txt"));
            std::fs::write(&file, &content).unwrap();
            let mut a = spawn_args(kind, &argv);
            a.env.insert("PICTURE_FILE".into(), file.to_string_lossy().into_owned());
            h.spawn(&a).unwrap();
            let (tx, rx) = mpsc::channel();
            h.attach(kind, 7, 0, false, tx).unwrap();
            let (mut got, mut next) = (String::new(), 0u64);
            read_until(&rx, &mut got, &mut next, "READY", 30);
            h.write(kind, "go\r").unwrap();
            read_until(&rx, &mut got, &mut next, &after, 90);
            let start = got.find(&before).expect("the text before the picture came");
            let stop = got.rfind(&after).expect("the text after the picture came") + after.len();
            assert!(start < stop);
            let whole = got[start..stop] == content;
            if cfg!(windows) {
                println!("AC41 record: the {kind} picture came through ConPTY whole: {whole}");
            } else {
                assert!(whole, "the {kind} picture arrived changed: {} bytes of {}", stop - start, content.len());
            }
            // the host kept none of it
            let (_, kept) = replay(&h, kind, 0);
            assert!(kept.contains("READY"), "{kind}: the replay holds what came before");
            if !cfg!(windows) {
                // (conhost may print the body of a sequence it does not know as text: only Unix is asserted)
                assert!(!kept.contains(prefix.as_str()), "{kind}: the replay holds no picture");
                assert!(info(&h, kind).buffer_bytes < 4096, "{kind}: the ring holds {} bytes", info(&h, kind).buffer_bytes);
                assert!(kept.contains(&before) && kept.contains(&after) && kept.find(&before) < kept.find(&after));
                assert!(kept.ends_with(crate::host::replay::REPLAY_MARK), "{kind}: the replay says a picture was left out");
            }
            // AC33: nor the event log
            log.sync();
            let mut raw = String::new();
            for entry in std::fs::read_dir(&d).unwrap().flatten().filter(|e| e.path().extension().is_some_and(|x| x == "jsonl")) {
                raw.push_str(&std::fs::read_to_string(entry.path()).unwrap());
            }
            assert!(raw.contains("session.spawned"), "the log was read");
            assert!(!raw.contains(prefix.as_str()), "{kind}: the log holds no picture bytes");
        }
        h.stop_all(Duration::from_secs(10));
        log.close();
        std::fs::remove_dir_all(&d).unwrap();
        std::fs::remove_dir_all(&files).unwrap();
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

/// AC31: work being asked for checks holds the host; a waiting check only until the host is stopping.
#[test]
fn a_waiting_check_keeps_a_host_busy_until_it_is_stopping_and_work_being_asked_always() {
    let host = Arc::new(host_with(4096).0);
    assert!(!host.any_running());
    let asking = host.asking();
    assert!(host.any_running());
    drop(asking);
    host.set_checks_waiting(true);
    assert!(host.any_running());
    host.set_stopping();
    assert!(!host.any_running());
    let _asking = host.asking();
    assert!(host.any_running());
}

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

    /// The host that takes over a folder whose last host has just ended. A test beside this one may fork at that moment (a PTY spawn does):
    /// until its `exec` the child holds a copy of that host's `host.lock`, so the lock can stay taken a moment after the host has ended.
    fn taking_over(d: &std::path::Path, idle_ms: u64) -> HostRuntime {
        let mut next = None;
        wait_until(10, "the ended host's lock", || {
            let mut o = HostOptions::new(d);
            o.idle = Duration::from_millis(idle_ms);
            match start(o) {
                Ok(rt) => next = Some(rt),
                Err(StartError::AlreadyRunning) => {}
                Err(e) => panic!("{e:?}"),
            }
            next.is_some()
        });
        next.unwrap()
    }

    /// The events of a host's folder, oldest `seq` first.
    fn events_of(d: &std::path::Path) -> Vec<Value> {
        let mut all: Vec<Value> = logged(d).lines().filter_map(|l| serde_json::from_str(l).ok()).collect();
        all.sort_by_key(|v| v["seq"].as_u64());
        all
    }

    fn uid_file(d: &std::path::Path) -> String {
        std::fs::read_to_string(d.join(super::super::lifecycle::UID_FILE)).unwrap().trim().to_string()
    }

    fn stop(rt: HostRuntime) {
        rt.stop();
        rt.wait();
    }

    /// A folder that holds `host.uid` and nothing else of `from`'s: a host that restarts in a folder is started on a copy, because on Windows a
    /// host that ended in this process may still hold a file (a real host is another process).
    fn copy_of_the_id(from: &std::path::Path, name: &str) -> std::path::PathBuf {
        let to = dir(name);
        std::fs::create_dir_all(&to).unwrap();
        std::fs::copy(from.join(super::super::lifecycle::UID_FILE), to.join(super::super::lifecycle::UID_FILE)).unwrap();
        to
    }

    /// AC11a, AC11b, AC16: a host in an empty folder has an id before its first log line, in `host.json`, and writes no event about it; the id
    /// is the same at the next start (`host.json` was removed in between and written again); a deleted folder gives another id.
    #[test]
    fn a_host_has_its_id_before_its_first_line_and_keeps_it_across_a_restart_and_a_copy_but_not_a_deleted_folder() {
        let d = dir("uid-a");
        let rt = running(&d, 60_000);
        let uid = uid_file(&d);
        assert!(crate::host_proto::auth::is_uuid(&uid));
        assert_eq!(read_host_info(&d).unwrap().host_uid.as_deref(), Some(uid.as_str()));
        let lines = events_of(&d);
        assert!(lines.iter().all(|v| v["hostUid"] == uid.as_str()), "every line has it, the first too");
        assert!(lines.iter().all(|v| v["type"] != "host.uid_renewed"), "made, not renewed: no event");
        assert!(!d.join("host.uid.tmp").exists());
        stop(rt);
        assert!(!host_info_path(&d).exists(), "host.json goes when the host ends: it cannot be where the id is kept");
        // the next start, over a copy of what the folder kept
        let d2 = copy_of_the_id(&d, "uid-b");
        let rt = running(&d2, 60_000);
        assert_eq!(read_host_info(&d2).unwrap().host_uid.as_deref(), Some(uid.as_str()), "the same id, host.json written again");
        assert!(events_of(&d2).iter().all(|v| v["hostUid"] == uid.as_str()));
        assert_eq!(HostClient::connect(&d2).unwrap().hello.host_uid.as_deref(), Some(uid.as_str()));
        stop(rt);
        // the folder deleted, as the e2e reset does: a new id
        let d3 = dir("uid-c");
        let rt = running(&d3, 60_000);
        assert_ne!(uid_file(&d3), uid);
        stop(rt);
        for x in [&d, &d2, &d3] {
            let _ = std::fs::remove_dir_all(x);
        }
    }

    /// IKE-496: a store that is owed a rewrite gets it once the host listens, and one owed later gets it too.
    #[test]
    fn a_host_rewrites_the_store_it_owes_once_it_accepts_connections() {
        let d = dir("owed");
        let file = crate::host::store::db_path(&d);
        drop(crate::host::store::Store::open(&d).unwrap());
        let db = rusqlite::Connection::open(&file).unwrap();
        let mark = || db.query_row("PRAGMA application_id", [], |r| r.get::<_, i64>(0)).unwrap_or(0);
        db.execute_batch("PRAGMA application_id = 0").unwrap();
        let rt = running(&d, 60_000);
        wait_until(30, "the rewrite", || mark() != 0);
        db.execute_batch("PRAGMA application_id = 0").unwrap();
        wait_until(30, "the next pass", || mark() != 0);
        stop(rt);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC11c: with `host.db` unable to open the host still runs, and its first line and the next start have the id.
    #[test]
    fn a_host_whose_database_does_not_open_still_has_its_id_in_its_first_line_and_after_a_restart() {
        let d = dir("uid-db");
        std::fs::create_dir_all(d.join("host.db")).unwrap();
        let rt = running(&d, 60_000);
        let uid = uid_file(&d);
        let lines = events_of(&d);
        assert!(lines.iter().any(|v| v["type"] == "host.db_failed"), "the database did not open");
        assert!(!lines.is_empty() && lines.iter().all(|v| v["hostUid"] == uid.as_str()));
        stop(rt);
        let d2 = copy_of_the_id(&d, "uid-db2");
        std::fs::create_dir_all(d2.join("host.db")).unwrap();
        let rt = running(&d2, 60_000);
        assert_eq!(uid_file(&d2), uid);
        assert!(events_of(&d2).iter().any(|v| v["type"] == "host.db_failed" && v["hostUid"] == uid.as_str()));
        stop(rt);
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_dir_all(&d2);
    }

    /// AC11d: two hosts started at once in one folder: one runs, the other ends with `AlreadyRunning`, and the folder has one id.
    #[test]
    fn two_hosts_started_at_once_in_one_folder_leave_one_host_and_one_id() {
        let d = dir("uid-two");
        std::fs::create_dir_all(&d).unwrap();
        let go = Arc::new(std::sync::Barrier::new(2));
        let handles: Vec<_> = (0..2)
            .map(|_| {
                let (d, go) = (d.clone(), go.clone());
                std::thread::spawn(move || {
                    let mut o = HostOptions::new(&d);
                    o.idle = Duration::from_millis(60_000);
                    go.wait();
                    start(o)
                })
            })
            .collect();
        let results: Vec<_> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        assert_eq!(results.iter().filter(|r| matches!(r, Err(StartError::AlreadyRunning))).count(), 1);
        let mut up: Vec<HostRuntime> = results.into_iter().flatten().collect();
        assert_eq!(up.len(), 1, "one host runs");
        let uid = uid_file(&d);
        assert_eq!(read_host_info(&d).unwrap().host_uid.as_deref(), Some(uid.as_str()));
        assert!(!d.join("host.uid.tmp").exists());
        stop(up.remove(0));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC15: a file that is there and is not an id (here with text in it): the host starts, makes another id, writes one event that says so,
    /// and the event holds nothing of what the file held.
    #[test]
    fn a_host_over_a_damaged_id_file_starts_with_a_new_id_and_one_event_that_carries_nothing_from_the_file() {
        let d = dir("uid-bad");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("host.uid"), "CANARY-NOT-AN-ID").unwrap();
        let rt = running(&d, 60_000);
        let uid = uid_file(&d);
        assert!(crate::host_proto::auth::is_uuid(&uid));
        let renewed: Vec<Value> = events_of(&d).into_iter().filter(|v| v["type"] == "host.uid_renewed").collect();
        assert_eq!(renewed.len(), 1);
        assert_eq!((renewed[0]["data"].clone(), renewed[0]["hostUid"].clone()), (serde_json::json!({}), serde_json::json!(uid)));
        assert!(!logged(&d).contains("CANARY"));
        assert_eq!(events_of(&d)[0]["type"], "host.uid_renewed", "before any other event");
        stop(rt);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC13a, AC13b, AC13c, AC12b: two hosts in two folders named like the installed app's and the debug build's have different ids; the
    /// `hello` of a Desktop and of a connection that holds only the token both answer the id, and the only new key is that one; the id sent as
    /// a token is refused. (An older Desktop's `hello` is in `an_old_desktop_against_a_new_host_keeps_working`.)
    #[test]
    fn the_host_id_is_random_per_folder_answered_in_hello_and_is_no_credential() {
        let (a, b) = (dir("uid-iketerm"), dir("uid-iketerm-dev"));
        let (rt_a, rt_b) = (running(&a, 60_000), running(&b, 60_000));
        let (ua, ub) = (uid_file(&a), uid_file(&b));
        assert_ne!(ua, ub, "an id belongs to a folder, and to nothing of the user or the machine");
        let token = read_host_info(&a).unwrap().token;
        assert_ne!(ua, token);
        let keys = |r: &Response| -> Vec<String> {
            let mut k: Vec<String> = r.data.as_ref().unwrap().as_object().unwrap().keys().cloned().collect();
            k.sort();
            k
        };
        let (_desktop, d_hello) = Raw::open(&a, "desktop", &token);
        let (_helper, h_hello) = Raw::open(&a, "helper", &token);
        for r in [&d_hello, &h_hello] {
            assert!(r.ok, "{r:?}");
            assert_eq!(r.data.as_ref().unwrap()["hostUid"], ua.as_str());
        }
        // the token-only answer is the old one, the id and the system, nothing else
        assert_eq!(keys(&h_hello), ["caps", "hostUid", "hostVersion", "os", "pid", "proto", "runtimes", "sessions"]);
        assert_eq!(keys(&d_hello), ["caps", "hostUid", "hostVersion", "nonce", "os", "pid", "proto", "runtimes", "sessions"]);
        let system = if cfg!(target_os = "macos") { "macos" } else if cfg!(windows) { "windows" } else { "linux" };
        assert_eq!(d_hello.data.as_ref().unwrap()["os"], system);
        let (_, as_token) = Raw::open(&a, "desktop", &ua);
        assert_eq!(refusal(&as_token).0, ErrorCode::BadToken, "the id is no credential");
        let (_, as_token) = Raw::open(&a, "helper", &ub);
        assert_eq!(refusal(&as_token).0, ErrorCode::BadToken);
        stop(rt_a);
        stop(rt_b);
        let _ = std::fs::remove_dir_all(&a);
        let _ = std::fs::remove_dir_all(&b);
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
        c.call(Command::Attach(Attach { session: session.into(), since_seq: since, answers_queries: false, window: false })).unwrap()
    }

    /// IKE-367: a program that does not read its input holds its own terminal's input, not the connection.
    #[test]
    fn a_program_that_does_not_read_its_input_holds_no_other_command_of_the_connection() {
        let d = dir("noread");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        spawn(&c, "a", sleeper());
        spawn(&c, "b", sleeper());
        attach(&c, "a", 0);
        // sent first and not waited for: the client sends frames in the order of the calls
        let data = ("x".repeat(63) + "\n").repeat(4096);
        let _ = c.request_within(Command::Write(Write { session: "a".into(), data }), Duration::ZERO);
        let within = Duration::from_secs(5);
        c.call_within::<Empty>(Command::Resize(Resize { session: "b".into(), cols: 100, rows: 30 }), within).expect("a command for another terminal is answered");
        c.call_within::<Empty>(Command::Kill(SessionRef { session: "a".into() }), within).expect("the stuck terminal can be stopped");
        let end = Instant::now() + Duration::from_secs(10);
        while !matches!(c.recv_event(end.saturating_duration_since(Instant::now())), Ok(Event::Exit { session, .. }) if session == "a") {
            assert!(Instant::now() < end, "the stuck terminal did not end");
        }
        open_until_down(&d, rt);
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
        let rt = taking_over(&d, 60_000);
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
        let rt = taking_over(&d, 60_000);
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
        let waiter = std::thread::spawn(move || wait_until_gone(&dd, refusal(), Instant::now() + Duration::from_secs(30)));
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
        let waiter = std::thread::spawn(move || wait_until_gone(&dd, refusal(), Instant::now() + Duration::from_secs(30)));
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
        // it ends when the test says, so the host is still waiting for it however late the next lines run
        spawn(&c, "short", sleeper());
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Graceful })).unwrap();
        std::thread::sleep(Duration::from_millis(500));
        match c.call::<SpawnOk>(Command::Spawn(spawn_args("late", &sleeper()))) {
            Err(ClientError::Failed(e)) => assert_eq!(e.code, ErrorCode::HostStopping),
            other => panic!("a new session must be refused, got {:?}", other.map(|_| ())),
        }
        let _: Empty = c.call(Command::Kill(SessionRef { session: "short".into() })).unwrap();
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
        assert_eq!(plan_now(&desktop, &plan.id).state, PlanState::Proposed);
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
    fn a_failing_step_fails_the_plan_and_a_plan_is_cancelled_by_the_desktop_only_while_it_runs() {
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
        // a plan that runs a step that does not end is cancelled by the Desktop (a connection with the token only may not: IKE-277), and the run with it
        let hung = proposed_plan(&c, "Hung", &[("a", STEP_HANG, &[]), ("b", STEP_OK, &["a"])]);
        let _: PlanOk = c.call(approve(&hung.id)).unwrap();
        let live = wait_value("a to run", || Some(plan_now(&c, &hung.id)).filter(|p| p.steps[0].state == StepState::Running));
        let a_task = live.steps[0].task.clone().unwrap();
        assert_eq!(code_of(hook.call::<PlanOk>(Command::PlanCancel(IdRef { id: hung.id.clone() }))), ErrorCode::Forbidden);
        let cancelled: PlanOk = c.call(Command::PlanCancel(IdRef { id: hung.id.clone() })).unwrap();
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

    /// AC66: the wait for saved keys holds no lock of the host, not the connection that asked and no run.
    #[test]
    fn a_node_text_that_waits_for_saved_keys_holds_up_neither_the_connection_nor_a_run() {
        use crate::host::workflow::tests::role;
        let d = dir("node-wait");
        let log = super::super::eventlog::EventLog::open(&d.join("events"), std::process::id()).unwrap();
        let host = Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES));
        let tasks = super::super::tasks::Tasks::new(super::super::store::Store::open(&d).unwrap(), log.clone(), host.clone());
        let (entered_tx, entered) = mpsc::channel();
        let (release, held) = mpsc::channel::<()>();
        let held = Mutex::new(held);
        tasks.records_knows(move || {
            let _ = entered_tx.send(());
            let _ = held.lock().unwrap().recv_timeout(Duration::from_secs(10));
            Ok(std::iter::empty::<String>().collect())
        });
        let rig = rig_serving(d.clone(), host, log, tasks);
        let desktop = rig.desktop();
        let _: RoleOk = desktop.call(Command::RoleSave(role("dev"))).unwrap();
        let script = serde_json::json!([{ "event": "started" }, { "event": "finished", "outcome": "succeeded", "result": "{\"summary\":\"done\",\"findings\":[]}" }]).to_string();
        let stage = Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "s1".into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, steps: vec![WorkflowStep { retry: None, id: "a".into(), role: "dev".into(), task: script }], fix_loop: None, gate: String::new(), push: false };
        let _: WorkflowOk = desktop.call(Command::WorkflowSave(Workflow { id: "wf-1".into(), name: "Ship".into(), description: String::new(), stages: vec![stage], builtin: None })).unwrap();
        let ran = || {
            let start = WfRunStart { workflow: "wf-1".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() };
            let id = desktop.call::<WfRunOk>(Command::WfRunStart(start)).unwrap().run.id;
            wait_value("the run to end", || (desktop.call::<WfRunOk>(Command::WfRunGet(IdRef { id: id.clone() })).unwrap().run.state == RunState::Done).then_some(()));
            id
        };
        let first = ran();
        std::thread::scope(|s| {
            let asked = s.spawn(|| desktop.call_within::<RunNodeTextOk>(Command::WfRunNodeText(RunNodeGet { id: first.clone(), node: "s1:a".into(), whole: false }), Duration::from_secs(60)));
            entered.recv_timeout(Duration::from_secs(10)).expect("the saved keys are asked for");
            // on the same connection, and a run that starts now ends
            ran();
            assert!(!asked.is_finished(), "the text still waits");
            release.send(()).unwrap();
            assert_eq!(asked.join().unwrap().unwrap().state, "ok");
        });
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
        let step = |id: &str| WorkflowStep { retry: None, id: id.into(), role: "dev".into(), task: script.clone() };
        let stage = |id: &str, steps: Vec<WorkflowStep>| Stage { condition: None, checks: Default::default(), id: id.into(), name: id.into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, steps, fix_loop: None, gate: String::new(), push: false };
        let _: WorkflowOk = desktop.call(Command::WorkflowSave(Workflow { id: "wf-1".into(), name: "Ship".into(), description: String::new(), stages: vec![stage("s1", vec![step("a")]), stage("s2", vec![step("b")])], builtin: None })).unwrap();
        let start = WfRunStart { workflow: "wf-1".into(), task: "fix it".into(), ticket: "IKE-9".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() };
        // a client that is not the Desktop cannot start a run, and nothing is made
        assert_eq!(code_of(hook.call::<WfRunOk>(Command::WfRunStart(start.clone()))), ErrorCode::Forbidden);
        // nor edit roles and workflows: what they say goes into every later prompt
        assert_eq!(code_of(hook.call::<RoleOk>(Command::RoleSave(role("evil")))), ErrorCode::Forbidden);
        assert_eq!(code_of(hook.call::<Empty>(Command::RoleDelete(IdRef { id: "dev".into() }))), ErrorCode::Forbidden);
        assert_eq!(code_of(hook.call::<Empty>(Command::WorkflowDelete(IdRef { id: "wf-1".into() }))), ErrorCode::Forbidden);
        assert_eq!(code_of(hook.call::<ImportedOk>(Command::FrameworkImport(FrameworkImport::default()))), ErrorCode::Forbidden);
        let mut tried = Workflow { id: "wf-2".into(), name: "Tried".into(), description: String::new(), stages: vec![stage("s1", vec![step("a")])], builtin: None };
        tried.stages[0].steps[0].retry = Some(Retry { extra: 1, wait: 0 });
        assert_eq!(code_of(hook.call::<WorkflowPutOk>(Command::WorkflowPut(WorkflowPut { workflow: tried.clone(), roles: vec![], seen: None }))), ErrorCode::Forbidden);
        assert_eq!(code_of(hook.call::<WorkflowOk>(Command::WorkflowSave(tried))), ErrorCode::Forbidden);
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
            let r = desktop.call::<WfRunOk>(Command::WfRunGet(IdRef { id: started.run.id.clone() })).unwrap().run;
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
        // a list has the runs without their stages (read-only); a cancel is the Desktop's (IKE-277), and an ended run stays as it ended
        let list: WfRunListOk = hook.call(Command::WfRunList(WfRunList { workflow: Some("wf-1".into()), ..Default::default() })).unwrap();
        assert_eq!((list.runs.len(), list.runs[0].stages.len()), (1, 0));
    // the names of a repo's checks reach a proven Desktop only (C15)
    rusqlite::Connection::open(d.join("host.db")).unwrap().execute_batch(r#"UPDATE wf_runs SET state = 'failed'; UPDATE wf_run_stages SET state = 'failed', checks = '{"rows":[{"name":"test","state":"failed"}]}'"#).unwrap();
    let named = |c: &HostClient| c.call::<WfRunListOk>(Command::WfRunList(WfRunList::default())).unwrap().runs[0].failed_checks.clone();
    assert_eq!((named(&desktop), named(&hook)), (vec!["test".to_string()], vec![]));
        assert_eq!(code_of(hook.call::<WfRunOk>(Command::WfRunCancel(IdRef { id: run.id.clone() }))), ErrorCode::Forbidden);
        assert_eq!(code_of(desktop.call::<WfRunOk>(Command::WfRunCancel(IdRef { id: run.id.clone() }))), ErrorCode::Exists);
        assert_eq!(code_of(hook.call::<WfRunOk>(Command::WfRunGet(IdRef { id: "wr-none".into() }))), ErrorCode::Forbidden, "by id is the Desktop's");
        assert_eq!(code_of(desktop.call::<WfRunOk>(Command::WfRunGet(IdRef { id: "wr-none".into() }))), ErrorCode::NotFound);
    assert_eq!(code_of(hook.call::<RunNodesOk>(Command::WfRunNodes(IdRef { id: "wr-none".into() }))), ErrorCode::Forbidden);
    assert_eq!(code_of(desktop.call::<RunNodesOk>(Command::WfRunNodes(IdRef { id: "wr-none".into() }))), ErrorCode::NotFound);
    let pair = || Command::WfRunCompare(RunPair { id: "wr-none".into(), with: "wr-none".into() });
    assert_eq!(code_of(hook.call::<RunCompareOk>(pair())), ErrorCode::Forbidden);
    assert_eq!(code_of(desktop.call::<RunCompareOk>(pair())), ErrorCode::NotFound);
    let of_node = || Command::WfRunNodeText(RunNodeGet { id: "wr-none".into(), node: "s1:a".into(), whole: false });
    assert_eq!(code_of(hook.call::<RunNodeTextOk>(of_node())), ErrorCode::Forbidden);
    assert_eq!(code_of(desktop.call::<RunNodeTextOk>(of_node())), ErrorCode::NotFound);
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
        assert_eq!(code_of(hook.call::<GateListOk>(Command::GateList(GateList::default()))), ErrorCode::Forbidden, "the list carries a push gate's text: the Desktop's");
        let still: GateListOk = desktop.call(Command::GateList(GateList::default())).unwrap();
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

    /// AC31 on a real host that nothing but a waiting check holds: it stays up until the check has run, and a graceful shutdown leaves the
    /// check to the next host.
    #[test]
    fn a_waiting_check_alone_holds_an_idle_host_and_does_not_hold_a_graceful_shutdown() {
        const IDLE_MS: u64 = 2000;
        for graceful in [false, true] {
            let d = dir(if graceful { "check-grace" } else { "check-idle" });
            // made before the host starts: nothing holds it while git runs
            let repo = d.join("repo");
            std::fs::create_dir_all(&repo).unwrap();
            for args in [&["init", "-q"][..], &["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "one"]] {
                assert!(std::process::Command::new("git").args(args).current_dir(&repo).env_remove("GIT_DIR").status().unwrap().success());
            }
            let repo = crate::host::repoid::main_worktree(&repo).unwrap();
            let rt = running(&d, if graceful { 60_000 } else { IDLE_MS });
            let t = rt.tasks().unwrap();
            // held until the check is in line, so that a slow machine's setup is no idle time
            let setting_up = t.busy_for_tests();
            // its commands start no process, and the store takes no start until let
            t.check_list_for_tests(&repo);
            t.check_starts_for_tests(false);
            t.check_press_for_tests(&repo);
            drop(setting_up);
            let (ended, told) = mpsc::channel();
            if graceful {
                let c = HostClient::connect(&d).unwrap();
                let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Graceful })).unwrap();
            }
            std::thread::spawn(move || {
                rt.wait();
                let _ = ended.send(());
            });
            if !graceful {
                assert!(told.recv_timeout(Duration::from_millis(3 * IDLE_MS)).is_err(), "held by the check that waits");
                t.check_starts_for_tests(true);
            }
            told.recv_timeout(Duration::from_secs(60)).unwrap_or_else(|_| panic!("the host does not end (graceful {graceful}): {:?}", t.check_states_for_tests(&repo)));
            assert_eq!(t.check_states_for_tests(&repo), [if graceful { "waiting" } else { "passed" }]);
            let _ = std::fs::remove_dir_all(&d);
        }
    }

    /// V4-2: a connection hears of a change of the folder it asked about, with its own text, and only when it is the Desktop.
    #[test]
    fn a_change_of_a_checks_row_is_pushed_to_the_connection_that_asked() {
        let d = dir("checks-push");
        let rt = running(&d, 60_000);
        let repo = d.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        for args in [&["init", "-q"][..], &["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "one"]] {
            assert!(std::process::Command::new("git").args(args).current_dir(&repo).env_remove("GIT_DIR").status().unwrap().success());
        }
        let repo = crate::host::repoid::main_worktree(&repo).unwrap();
        rt.tasks().unwrap().check_list_for_tests(&repo);
        let asked = format!("{repo}/");
        let ask = || Command::CheckResults(crate::host_proto::CheckResultsArgs { folder: asked.clone() });
        // not the Desktop: refused, and not remembered
        let stranger = HostClient::connect_as(&d, Duration::from_secs(15), "cli").unwrap();
        assert!(matches!(stranger.call::<crate::host_proto::CheckResults>(ask()), Err(ClientError::Failed(e)) if e.code == ErrorCode::Forbidden));
        // the folder has the Desktop's key already (`running`)
        let c = HostClient::connect(&d).unwrap();
        let quiet = HostClient::connect(&d).unwrap();
        let got: crate::host_proto::CheckResults = c.call(ask()).unwrap();
        assert_eq!(got.checks[0].name, "test");
        let run = crate::host_proto::CheckRunArgs { folder: repo.clone(), ..Default::default() };
        let _: crate::host_proto::CheckRunsOk = c.call(Command::CheckRun(run)).unwrap();
        // the row made, started and ended
        let mut heard = 0;
        let end = Instant::now() + Duration::from_secs(30);
        while heard < 3 {
            if let Ok(Event::Checks { folder }) = c.recv_event(Duration::from_millis(200)) {
                assert_eq!(folder, asked);
                heard += 1;
            }
            assert!(Instant::now() < end, "{heard} pushes");
        }
        let got: crate::host_proto::CheckResults = c.call(ask()).unwrap();
        assert_eq!(got.checks[0].run.as_ref().map(|run| run.state.as_str()), Some("passed"));
        for other in [&stranger, &quiet] {
            assert!(!matches!(other.recv_event(Duration::from_millis(200)), Ok(Event::Checks { .. })));
        }
        rt.stop();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_task_runs_on_a_host_session_and_follows_its_exit_code_and_runs_again() {
        let d = dir("run");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        let mut all = vec![CAP_TASKS, CAP_RUNTIME, CAP_DELEGATION, CAP_WORKFLOWS, CAP_EXTENSIONS, CAP_SANDBOX, CAP_WFRUN_RESUME, CAP_WFRUN_NODES, CAP_WFRUN_COMPARE, CAP_EVAL_STATS, CAP_NOTES, CAP_HOST_LOAD, CAP_DESKTOP_PROOF, CAP_EVENTS_PAGE, CAP_QUEUE, CAP_MONITORS, CAP_REVIEW, CAP_WEBHOOK, CAP_SECRETS, CAP_ROLES, CAP_WORK_ITEMS, CAP_AUDIT, CAP_ITEM_VIEW, CAP_WFRUN_ITEM, CAP_AUTOMATIC_STOP, CAP_COLUMN_RULES, CAP_AGENT_DEFS, CAP_MONITOR_RULE_HASH, CAP_TEAMS, CAP_WORKFLOW_USES, CAP_ITEM_ASSIGNEE, CAP_AGENT_ACTIVITY, CAP_PLACES, CAP_TRANSCRIPTS, CAP_CHECKS, CAP_WORKFLOW_PUT, CAP_GRAPHS, CAP_ITEM_CLOSE_UNMET, CAP_CHECKS_RUN, CAP_WORKFLOW_CHECKS, CAP_BOT_READ, CAP_BOT_CARDS, CAP_BOT_CANCEL, CAP_LANGUAGE];
        // a retry policy is taken only where this system confirms the ends of a run
        if crate::host::runtime::Registry::standard(Default::default()).confirms_ends("claude") {
            all.insert(all.len() - 1, CAP_RETRIES);
        }
        assert_eq!(c.hello.caps, all);
        assert_eq!(c.hello.runtimes, ["claude", "fake"], "a debug build has Claude Code and the fake runtime");
        let _: Empty = c.call(Command::TaskWatch(Empty {})).unwrap();
        let t = make_task(&c, "Fix");
        let e = start_run(&c, &t.id, "run-1", exits_with(0)).unwrap();
        assert_eq!((e.attempt, e.session.as_str(), e.claude_session.as_deref()), (1, "run-1", Some("claude-1")));
        wait_until(15, "the first run to end", || state_of(&c, &t.id).0 == TaskObserved::Succeeded);
        assert_eq!(state_of(&c, &t.id).1, [(1, ExecutionObserved::Exited, Some(0))]);
        // a cancel that comes after the success is refused (IKE-377)
        assert_eq!(code_of(c.call::<Empty>(Command::TaskCancel(IdRef { id: t.id.clone() }))), ErrorCode::Exists);
        assert_eq!(state_of(&c, &t.id).0, TaskObserved::Succeeded);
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

    /// V3-4 (AC100, AC110): the proven Desktop sets the limit over the socket and reads it, and a start above it is refused as `exists`.
    #[test]
    fn the_limit_of_runs_is_set_and_read_over_the_socket_and_refuses_the_start_above_it() {
        let d = dir("places");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        let _: Empty = c.call(Command::PlaceLimit(PlaceLimit { limit: Some(1) })).unwrap();
        assert_eq!(code_of(c.call::<Empty>(Command::PlaceLimit(PlaceLimit { limit: Some(65) }))), ErrorCode::InvalidArgs);
        let got: PlacesOk = c.call(Command::PlaceList(Empty {})).unwrap();
        assert_eq!(got, PlacesOk { limit: Some(1), ..Default::default() });
        let hang = task_with_script(&c, r#"[{"event":"started"},{"event":"hang"}]"#);
        let first = start_runtime(&c, &hang.id).unwrap();
        let next = task_with_script(&c, "[]");
        assert_eq!(failed(start_runtime(&c, &next.id)), ErrorCode::Exists);
        assert_eq!(c.call::<PlacesOk>(Command::PlaceList(Empty {})).unwrap().going, 1);
        let _: Empty = c.call(Command::ExecutionCancel(IdRef { id: first.id })).unwrap();
        // a limit that is no number, or none named: refused, the connection lives on and the limit stays
        let (mut raw, hello) = Raw::open(&d, CLIENT_DESKTOP, &read_host_info(&d).unwrap().token);
        let nonce = hello.data.unwrap()["nonce"].as_str().unwrap().to_string();
        let key = crate::host_proto::proof::DesktopKey::load(&d, "local").unwrap().unwrap();
        let proof = raw.send_json(serde_json::json!({ "cmd": "desktop.prove", "args": { "publicKey": key.public(), "signature": key.sign(&nonce), "label": "raw" } }));
        assert_eq!(proof.data.unwrap()["accepted"], true);
        for bad in [serde_json::json!({}), serde_json::json!({ "limit": -1 }), serde_json::json!({ "limit": 1.5 })] {
            let r = raw.send_json(serde_json::json!({ "cmd": "place.limit", "args": bad }));
            assert_eq!(r.error.map(|e| e.code), Some(ErrorCode::InvalidArgs), "{bad}");
        }
        let r = raw.send_json(serde_json::json!({ "cmd": "place.list", "args": {} }));
        assert_eq!(r.data.unwrap()["limit"], 1);
        // V3-4: with `canWait` the same start above the limit answers what waits, and `place.cancel` removes it
        wait_until(15, "the cancelled run to end", || c.call::<PlacesOk>(Command::PlaceList(Empty {})).unwrap().going == 0);
        let holder = start_runtime(&c, &task_with_script(&c, r#"[{"event":"started"},{"event":"hang"}]"#).id);
        let kept = task_with_script(&c, "[]");
        let ask = ExecutionStart { task: kept.id.clone(), runtime: Some("fake".into()), can_wait: true, ..Default::default() };
        let answer: serde_json::Value = c.call(Command::ExecutionStart(ask)).unwrap();
        let request = answer["waiting"]["request"].as_str().unwrap().to_string();
        assert_eq!((answer["waiting"]["task"].as_str(), answer.get("execution")), (Some(kept.id.as_str()), None), "{answer}");
        let listed: PlacesOk = c.call(Command::PlaceList(Empty {})).unwrap();
        assert_eq!(listed.waiting.iter().map(|w| w.request.clone()).collect::<Vec<_>>(), [Some(request.clone())]);
        let _: Empty = c.call(Command::PlaceCancel(IdRef { id: request.clone() })).unwrap();
        assert_eq!(code_of(c.call::<Empty>(Command::PlaceCancel(IdRef { id: request }))), ErrorCode::NotFound);
        let _: Empty = c.call(Command::ExecutionCancel(IdRef { id: holder.unwrap().id })).unwrap();
        stop(rt);
    }

    /// V3-6 (AC190, AC193, AC195): the two commands over the wire: what is of the wrong kind is refused and the link lives on, the switch holds
    /// for the host, and a run without a record says so.
    #[test]
    fn the_transcript_commands_refuse_the_wrong_kind_and_keep_the_link() {
        let d = dir("transcripts-wire");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        let task = task_with_script(&c, r#"[{"event":"started"},{"event":"hang"}]"#);
        let run = start_runtime(&c, &task.id).unwrap();
        let got: TranscriptOk = c.call(Command::TranscriptGet(TranscriptGet { execution: run.id.clone(), after: None })).unwrap();
        assert_eq!((got.state, got.reason, got.entries.len()), (TranscriptState::Going, None, 0), "a run that has said nothing yet");
        assert_eq!(code_of(c.call::<TranscriptOk>(Command::TranscriptGet(TranscriptGet { execution: "ex-0".into(), after: None }))), ErrorCode::NotFound);
        let (mut raw, hello) = Raw::open(&d, CLIENT_DESKTOP, &read_host_info(&d).unwrap().token);
        let nonce = hello.data.unwrap()["nonce"].as_str().unwrap().to_string();
        let key = crate::host_proto::proof::DesktopKey::load(&d, "local").unwrap().unwrap();
        let proof = raw.send_json(serde_json::json!({ "cmd": "desktop.prove", "args": { "publicKey": key.public(), "signature": key.sign(&nonce), "label": "raw" } }));
        assert_eq!(proof.data.unwrap()["accepted"], true);
        for bad in [serde_json::json!({ "keep": null }), serde_json::json!({ "keep": 0 }), serde_json::json!({ "keep": "false" })] {
            let r = raw.send_json(serde_json::json!({ "cmd": "transcript.keep", "args": bad }));
            assert_eq!(r.error.map(|e| e.code), Some(ErrorCode::InvalidArgs), "{bad}");
        }
        for after in [serde_json::json!(null), serde_json::json!(-1), serde_json::json!(1.5), serde_json::json!("1")] {
            let r = raw.send_json(serde_json::json!({ "cmd": "transcript.get", "args": { "execution": run.id.as_str(), "after": after } }));
            assert_eq!(r.error.map(|e| e.code), Some(ErrorCode::InvalidArgs), "{after}");
        }
        let r = raw.send_json(serde_json::json!({ "cmd": "transcript.keep", "args": {} }));
        assert_eq!(r.data.unwrap(), serde_json::json!({ "keep": true }));
        let set: TranscriptKeepOk = c.call(Command::TranscriptKeep(TranscriptKeep { keep: Some(false.into()) })).unwrap();
        assert_eq!(set, TranscriptKeepOk { keep: false, left: None });
        let r = raw.send_json(serde_json::json!({ "cmd": "transcript.keep", "args": {} }));
        assert_eq!(r.data.unwrap(), serde_json::json!({ "keep": false }), "one setting for the host");
        let _: Empty = c.call(Command::ExecutionCancel(IdRef { id: run.id })).unwrap();
        stop(rt);
    }

    /// V3-4 (AC122): a start that waits outlives the host, and the next host gives it a place once it has settled the last host's runs.
    #[test]
    fn a_waiting_start_outlives_the_host_and_the_next_one_starts_it() {
        let d = dir("places-again");
        // a machine able to fence, on every system: on the real reading of one that cannot, what waits would never start
        crate::host::runtime::claude::sandbox::reading_for_tests(&d, Some(None), false);
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        let _: Empty = c.call(Command::PlaceLimit(PlaceLimit { limit: Some(1) })).unwrap();
        start_runtime(&c, &task_with_script(&c, r#"[{"event":"started"},{"event":"hang"}]"#).id).unwrap();
        let kept = task_with_script(&c, r#"[{"event":"started"},{"event":"hang"}]"#);
        let ask = ExecutionStart { task: kept.id.clone(), runtime: Some("fake".into()), can_wait: true, ..Default::default() };
        let answer: serde_json::Value = c.call(Command::ExecutionStart(ask)).unwrap();
        assert!(answer["waiting"]["request"].is_string(), "{answer}");
        drop(c);
        stop(rt);
        // over a copy, as on Windows a host that ended in this process may still hold a file; with the Desktop's key and the list that accepts it,
        // which the kept start is judged by
        let d2 = successor(&d, "places-again2");
        for f in ["desktops.json", "desktop-keys/local.key"] {
            std::fs::create_dir_all(d2.join("desktop-keys")).unwrap();
            std::fs::copy(d.join(f), d2.join(f)).unwrap();
        }
        crate::host::runtime::claude::sandbox::reading_for_tests(&d2, Some(None), false);
        let rt = running(&d2, 60_000);
        let c = HostClient::connect(&d2).unwrap();
        wait_until(15, "the kept start to run", || c.call::<PlacesOk>(Command::PlaceList(Empty {})).unwrap().waiting.is_empty() && state_of(&c, &kept.id).1.first().is_some_and(|r| r.1 == ExecutionObserved::Running));
        assert_eq!(state_of(&c, &kept.id).1.len(), 1, "once");
        drop(c);
        open_until_down(&d2, rt);
        let _ = std::fs::remove_dir_all(&d);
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
        let b = HostClient::connect(&d).unwrap();
        // the watcher notices the end of its connection in its own time, and the list drops it at a change after that
        wait_until(20, "no watcher is left for a connection that is gone", || {
            make_task(&b, "any");
            rt.task_watchers() == 0
        });
        open_until_down(&d, rt);
    }

    #[test]
    fn a_host_that_takes_the_connection_and_never_answers_does_not_hold_the_client_for_ever() {
        let d = dir("stuck");
        std::fs::create_dir_all(&d).unwrap();
        // a listener that nobody serves: the connection is taken, the hello is never read
        let _listener = super::super::transport::listen(&d).unwrap();
        crate::host_proto::auth::write_host_info(&d, &HostInfo { proto: PROTO, pid: std::process::id(), token: "t".repeat(32), started_at: "x".into(), version: "x".into(), host_uid: None }).unwrap();
        let started = Instant::now();
        match HostClient::connect_within(&d, Duration::from_millis(800)) {
            Err(ClientError::Io(m)) => assert!(m.contains("in time"), "{m}"),
            other => panic!("expected a timeout: {:?}", other.map(|_| ())),
        }
        assert!(started.elapsed() < Duration::from_secs(5), "it gave up after about the time given");
        let _ = std::fs::remove_dir_all(&d);
    }

    type Reader = Box<dyn std::io::Read + Send>;
    type Writer = Box<dyn std::io::Write + Send>;
    /// What a stuck writer recorded.
    type Wrote = Arc<Mutex<Vec<u64>>>;

    /// A host in memory. It answers the hello and then nothing, until the sender it gives back is dropped (the connection ends). Every
    /// write of the client goes to `write`.
    fn wired(write: impl FnMut(&[u8]) -> std::io::Result<()> + Send + 'static) -> (mpsc::Sender<Vec<u8>>, Reader, Writer) {
        struct Reads(mpsc::Receiver<Vec<u8>>, Vec<u8>);
        impl std::io::Read for Reads {
            fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
                if self.1.is_empty() {
                    self.1 = self.0.recv().unwrap_or_default();
                }
                let n = buf.len().min(self.1.len());
                buf[..n].copy_from_slice(&self.1[..n]);
                self.1.drain(..n);
                Ok(n)
            }
        }
        struct Writes<F>(F);
        impl<F: FnMut(&[u8]) -> std::io::Result<()>> std::io::Write for Writes<F> {
            fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
                (self.0)(bytes).map(|()| bytes.len())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }
        let (host, reads) = mpsc::channel();
        let hello = HelloOk { proto: PROTO, host_version: "x".into(), pid: 1, sessions: vec![], caps: vec![], runtimes: vec![], nonce: None, host_uid: None, os: None };
        host.send(encode(&Frame::Res(Response::ok(1, &hello))).unwrap()).unwrap();
        (host, Box::new(Reads(reads, vec![])), Box::new(Writes(write)))
    }

    fn client_over(reader: Reader, writer: Writer, within: Duration) -> Result<HostClient, ClientError> {
        HostClient::over(reader, writer, Box::new(()), "t".into(), within, "desktop")
    }

    /// Runs `call` and fails the test when it has not returned in 5 s: a write that blocks its caller never does.
    fn returns<T: Send + 'static>(call: impl FnOnce() -> T + Send + 'static) -> T {
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || tx.send(call()));
        rx.recv_timeout(Duration::from_secs(5)).expect("the call did not return")
    }

    /// A writer that records each frame and, from the frame numbered `stuck_at` on, waits until `release` is dropped.
    fn stuck(stuck_at: usize) -> (Wrote, mpsc::Sender<()>, impl FnMut(&[u8]) -> std::io::Result<()> + Send + 'static) {
        let wrote = Wrote::default();
        let (release, held) = mpsc::channel::<()>();
        let w = wrote.clone();
        let write = move |bytes: &[u8]| {
            let Ok(Some(Frame::Req(r))) = read_frame(&mut &bytes[..]) else { return Err(std::io::Error::other("not a request")) };
            let n = {
                let mut w = w.lock().unwrap();
                w.push(r.id);
                w.len()
            };
            if n >= stuck_at {
                let _ = held.recv();
            }
            Ok(())
        };
        (wrote, release, write)
    }

    /// A peer that takes the connection and never reads: no caller waits on the write.
    #[test]
    fn a_hello_and_a_command_that_cannot_be_written_wait_only_their_own_time() {
        let (_wrote, _release, write) = stuck(1);
        let (_host, reader, writer) = wired(write);
        // the answer is there, the hello is still being written: the answer is what counts
        returns(move || client_over(reader, writer, Duration::from_millis(200)).map(drop)).unwrap();

        let (_wrote, _release, write) = stuck(2);
        let (_host, reader, writer) = wired(write);
        let client = Arc::new(client_over(reader, writer, Duration::from_secs(5)).unwrap());
        for _ in 0..2 {
            let c = client.clone();
            let got = returns(move || c.request_within(Command::TaskWatch(Empty {}), Duration::from_millis(200)));
            assert!(matches!(got, Err(ClientError::Io(_))), "{got:?}");
        }
    }

    #[test]
    fn frames_leave_in_the_order_sent_and_none_after_the_client_is_dropped() {
        let (wrote, release, write) = stuck(100);
        let (_host, reader, writer) = wired(write);
        let client = client_over(reader, writer, Duration::from_secs(5)).unwrap();
        for _ in 0..200 {
            let _ = client.request_within(Command::List(Empty {}), Duration::ZERO);
        }
        let until = |done: &dyn Fn() -> bool| assert!((0..500).any(|_| done() || { std::thread::sleep(Duration::from_millis(10)); false }));
        until(&|| wrote.lock().unwrap().len() == 100);
        drop(client);
        drop(release);
        until(&|| Arc::strong_count(&wrote) == 1); // the writer thread has ended
        // the hello is 1; 100 was being written when the client was dropped, the rest only waited
        assert_eq!(*wrote.lock().unwrap(), (1..=100).collect::<Vec<u64>>());
    }

    #[test]
    fn a_write_that_fails_fails_the_waiting_calls_at_once_and_ends_the_connection() {
        let mut writes = 0;
        let (_host, reader, writer) = wired(move |_| {
            writes += 1;
            if writes == 1 { Ok(()) } else { Err(std::io::ErrorKind::BrokenPipe.into()) }
        });
        // the reader stays blocked: the failed write alone has to end it
        let client = Arc::new(client_over(reader, writer, Duration::from_secs(5)).unwrap());
        for _ in 0..2 {
            let c = client.clone();
            let got = returns(move || c.request_within(Command::List(Empty {}), Duration::from_secs(60)));
            assert!(matches!(got, Err(ClientError::Io(_))), "{got:?}");
        }
        assert_eq!(client.recv_event(Duration::from_millis(200)), Err(mpsc::RecvTimeoutError::Disconnected));
    }

    #[test]
    fn a_refusal_stands_when_the_next_hello_takes_all_the_time_left() {
        use super::super::client::wait_until_gone;
        let d = dir("refusedlate");
        std::fs::create_dir_all(&d).unwrap();
        // a listener that nobody serves: the connection is taken, the hello is never answered
        let _listener = super::super::transport::listen(&d).unwrap();
        written_info(&d);
        let refusal = ErrorBody { code: ErrorCode::ProtoMismatch, message: "old".into(), host_proto: None };
        let got = wait_until_gone(&d, refusal, Instant::now() + Duration::from_millis(400));
        assert!(matches!(got, Err(ClientError::Rejected(_))), "{got:?}");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A program that is no host, for the tests in which none may be started.
    fn not_a_host() -> std::path::PathBuf {
        std::path::PathBuf::from(if cfg!(windows) { "cmd.exe" } else { "/usr/bin/true" })
    }

    fn written_info(d: &std::path::Path) {
        crate::host_proto::auth::write_host_info(d, &HostInfo { proto: PROTO, pid: std::process::id(), token: "t".repeat(32), started_at: "x".into(), version: "x".into(), host_uid: None }).unwrap();
    }

    /// The test is the host: it takes one connection, reads the hello, says so, and answers when told to, naming `caps`. An old host
    /// (no caps) is also sent `shutdown`, which it answers. Later connections are never served; the listener lives until `release` is dropped.
    fn scripted_host(d: &std::path::Path, caps: &[&str]) -> (mpsc::Receiver<()>, mpsc::Sender<()>) {
        use interprocess::local_socket::{traits::Listener as _, ListenerNonblockingMode};
        std::fs::create_dir_all(d).unwrap();
        let listener = super::super::transport::listen(d).unwrap();
        listener.set_nonblocking(ListenerNonblockingMode::Neither).unwrap();
        written_info(d);
        let (heard, hello_heard) = mpsc::channel();
        let (release, released) = mpsc::channel::<()>();
        let caps: Vec<String> = caps.iter().map(|c| c.to_string()).collect();
        std::thread::spawn(move || {
            let mut stream = listener.accept().unwrap();
            let Ok(Some(Frame::Req(hello))) = read_frame(&mut stream) else { panic!("no hello") };
            let _ = heard.send(());
            if released.recv().is_err() {
                return;
            }
            let old = caps.is_empty();
            let ok = HelloOk { proto: PROTO, host_version: "x".into(), pid: std::process::id(), sessions: vec![], caps, runtimes: vec![], nonce: None, host_uid: None, os: None };
            write_frame(&mut stream, &Frame::Res(Response::ok(hello.id, &ok))).unwrap();
            if old && let Ok(Some(Frame::Req(shutdown))) = read_frame(&mut stream) {
                write_frame(&mut stream, &Frame::Res(Response::ok(shutdown.id, &Empty {}))).unwrap();
            }
            let _ = released.recv();
        });
        (hello_heard, release)
    }

    #[test]
    fn a_hello_answered_within_the_budget_connects_and_one_held_past_it_starts_no_process() {
        use super::super::client::ensure_host_within;
        // answered late, within the budget
        let d = dir("late");
        let (heard, release) = scripted_host(&d, &[CAP_RUNTIME]);
        let dd = d.clone();
        let client = std::thread::spawn(move || ensure_host_within(&dd, &not_a_host(), Duration::from_secs(30)));
        heard.recv_timeout(Duration::from_secs(5)).unwrap();
        release.send(()).unwrap();
        assert!(client.join().unwrap().is_ok());
        assert!(!d.join("host.log").exists(), "a host that answers: no process is started");
        let _ = std::fs::remove_dir_all(&d);
        // held: the start ends at the budget, and nothing is started beside the host that took the connection
        let d = dir("held");
        let (_heard, _release) = scripted_host(&d, &[CAP_RUNTIME]);
        let begun = Instant::now();
        match ensure_host_within(&d, &not_a_host(), Duration::from_millis(300)) {
            Err(ClientError::Io(m)) => assert!(m.contains("in time"), "{m}"),
            other => panic!("expected a timeout: {:?}", other.map(|_| ())),
        }
        assert!(begun.elapsed() < Duration::from_secs(2), "{:?}", begun.elapsed());
        assert!(!d.join("host.log").exists(), "no second host");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_hello_while_waiting_for_an_old_host_to_end_gets_only_what_is_left_of_the_budget() {
        use super::super::client::ensure_host_within;
        let d = dir("oldsilent");
        // it answers as a host from before runtimes, takes `shutdown`, and then neither ends nor answers the next hello
        let (_heard, release) = scripted_host(&d, &[]);
        release.send(()).unwrap();
        let begun = Instant::now();
        assert!(matches!(ensure_host_within(&d, &not_a_host(), Duration::from_millis(600)), Err(ClientError::Io(_))));
        assert!(begun.elapsed() < Duration::from_secs(2), "{:?}", begun.elapsed());
        assert!(!d.join("host.log").exists(), "a silent host is not a gone one: no second host");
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
        // a folder that is there on every system: a start in one that is not cannot wait for a place
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        c.call::<TaskOk>(Command::TaskCreate(NewTask { title: "Run".into(), prompt: script.into(), cwd, repo: None, legacy: None, grant: None })).unwrap().task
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
    /// AC3, AC38: what a client from before conditions reads, before and after one is saved.
    #[test]
    fn a_workflow_that_gains_a_condition_leaves_the_old_reads_and_every_other_one_reads_as_it_did() {
        // the shapes of the release before, which refuse a key they do not know
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        #[allow(dead_code)]
        struct OldStage { id: String, name: String, arrangement: String, mode: String, steps: Vec<Value>, fix_loop: Option<Value>, #[serde(default)] gate: String, #[serde(default)] push: bool, #[serde(default)] checks: Vec<String> }
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        #[allow(dead_code)]
        struct OldWorkflow { id: String, name: String, #[serde(default)] description: String, stages: Vec<OldStage>, builtin: Option<bool> }
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        #[allow(dead_code)]
        struct OldSummary { id: String, name: String, description: String, stages: u32, steps: u32, builtin: bool, extension: Option<String> }

        let d = dir("graph-wire");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        let ask = |cmd: Command| c.request(cmd).unwrap();
        let data = |cmd: Command| {
            let r = c.request(cmd).unwrap();
            assert!(r.ok, "{:?}", r.error);
            r.data.unwrap()
        };
        let stage = |id: &str| serde_json::json!({ "id": id, "name": id, "arrangement": "sequence", "mode": "auto", "steps": [{ "id": "a", "role": "dev", "task": "work" }] });
        let workflow = |id: &str, condition: bool| -> Workflow {
            let mut second = stage("s2");
            if condition {
                second["condition"] = serde_json::json!({ "fact": "stage", "stage": "s1", "is": "ran" });
            }
            serde_json::from_value(serde_json::json!({ "id": id, "name": id, "description": "", "stages": [stage("s1"), second] })).unwrap()
        };
        let role = Role { id: "dev".into(), name: "Dev".into(), instruction: "You write.".into(), ..Default::default() };
        let put = |workflow: Workflow, seen: Option<Workflow>| data(Command::WorkflowPut(WorkflowPut { workflow, roles: vec![role.clone()], seen }));
        put(workflow("wf-c", false), None);
        put(workflow("wf-o", false), None);
        let listed = || data(Command::WorkflowList(Empty {}))["workflows"].as_array().unwrap().iter().map(|w| w.to_string()).collect::<Vec<_>>();
        let id = |id: &str| IdRef { id: id.into() };
        let other = || (data(Command::WorkflowGet(id("wf-o"))).to_string(), data(Command::WorkflowExport(id("wf-o"))).to_string());
        let (before, other_before) = (listed(), other());

        put(workflow("wf-c", true), Some(workflow("wf-c", false)));
        let after = listed();
        assert_eq!(after, before.iter().filter(|w| !w.contains("\"wf-c\"")).cloned().collect::<Vec<_>>(), "it left the list, and the others are as they were");
        assert_eq!(after.len() + 1, before.len());
        assert_eq!(other(), other_before);
        for w in &after {
            serde_json::from_str::<OldSummary>(w).unwrap();
        }
        serde_json::from_value::<OldWorkflow>(data(Command::WorkflowGet(id("wf-o")))["workflow"].clone()).unwrap();
        for (what, cmd) in [("get", Command::WorkflowGet(id("wf-c"))), ("export", Command::WorkflowExport(id("wf-c")))] {
            assert_eq!(refusal(&ask(cmd)).0, ErrorCode::NotFound, "workflow.{what}");
        }

        let graphs = data(Command::GraphList(Empty {}));
        assert_eq!(graphs["workflows"].as_array().unwrap().iter().map(|w| w["id"].clone()).collect::<Vec<_>>(), vec!["wf-c"]);
        assert_eq!(data(Command::GraphGet(id("wf-c")))["workflow"], serde_json::to_value(workflow("wf-c", true)).unwrap());
        assert_eq!(refusal(&ask(Command::GraphGet(id("wf-o")))).0, ErrorCode::NotFound, "a stage chain is no graph");
        rt.stop();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC62 but for a step that waits to be tried again, and what AC69 leaves to a Desktop from before conditions: the shapes below are those of the release before, with their closed
    /// words. A word they do not know would cost that client the whole answer.
    #[test]
    fn a_client_from_before_conditions_reads_a_run_of_a_graph_and_decides_its_approval() {
        use crate::host_proto::{GateDecide, GateList, GateState, WfRunList, WfRunStart};
        #[derive(serde::Deserialize, Debug, PartialEq, Clone, Copy)]
        #[serde(rename_all = "snake_case")]
        #[allow(dead_code)]
        enum OldState { Pending, Running, Succeeded, Failed, Skipped, Cancelled, DefectsLeft }
        #[derive(serde::Deserialize, Debug, PartialEq, Clone, Copy)]
        #[serde(rename_all = "snake_case")]
        #[allow(dead_code)]
        enum OldRunState { Running, Done, Failed, Cancelled }
        #[derive(serde::Deserialize, Debug, PartialEq)]
        #[serde(rename_all = "snake_case")]
        #[allow(dead_code)]
        enum OldGateKind { BeforeRun, AfterResult, Stage }
        #[derive(serde::Deserialize, Debug, PartialEq)]
        #[serde(rename_all = "snake_case")]
        #[allow(dead_code)]
        enum OldGateState { Pending, Approved, Rejected }
        #[derive(serde::Deserialize)]
        #[allow(dead_code)]
        struct OldStep { id: String, role: String, task: Option<String>, state: OldState, note: Option<String> }
        #[derive(serde::Deserialize)]
        #[allow(dead_code)]
        struct OldLoopTask { step: String, round: u32, task: String }
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        #[allow(dead_code)]
        struct OldStage { id: String, name: String, state: OldState, #[serde(default)] round: u32, #[serde(default)] manual: bool, note: Option<String>, steps: Vec<OldStep>, #[serde(default)] loop_tasks: Vec<OldLoopTask> }
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        #[allow(dead_code)]
        struct OldRun { id: String, workflow_id: String, name: String, task_id: String, state: OldRunState, ticket: String, created_at: String, decided_by: String, stages: Vec<OldStage> }
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        #[allow(dead_code)]
        struct OldGate { id: String, task_id: String, kind: OldGateKind, state: OldGateState, execution: Option<String>, created_at: String, run: Option<String>, stage: Option<String> }

        let d = dir("graph-old");
        let work = dir("graph-old-work");
        std::fs::create_dir_all(&work).unwrap();
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        let data = |cmd: Command| {
            let r = c.request(cmd).unwrap();
            assert!(r.ok, "{:?}", r.error);
            r.data.unwrap()
        };
        let answer = serde_json::json!({ "summary": "done", "findings": [], "trace": {} }).to_string();
        let script = serde_json::json!([{ "event": "started" }, { "event": "finished", "outcome": "succeeded", "result": answer }]).to_string();
        let stage = |id: &str| serde_json::json!({ "id": id, "name": id, "arrangement": "sequence", "mode": "auto", "steps": [{ "id": "a", "role": "dev", "task": script }] });
        // the second stage is passed over (the first one did run), and the third asks for an approval
        let mut second = stage("s2");
        second["condition"] = serde_json::json!({ "fact": "stage", "stage": "s1", "is": "passed_over" });
        let mut third = stage("s3");
        third["gate"] = "OK?".into();
        let workflow: Workflow = serde_json::from_value(serde_json::json!({ "id": "wf-old", "name": "wf-old", "description": "", "stages": [stage("s1"), second, third] })).unwrap();
        let role = Role { id: "dev".into(), name: "Dev".into(), instruction: "You write.".into(), ..Default::default() };
        data(Command::WorkflowPut(WorkflowPut { workflow, roles: vec![role], seen: None }));
        let start = WfRunStart { workflow: "wf-old".into(), task: "job".into(), cwd: work.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() };
        let id = data(Command::WfRunStart(start))["run"]["id"].as_str().unwrap().to_string();

        let gates = || data(Command::GateList(GateList { state: Some(GateState::Pending), ..Default::default() }))["gates"].clone();
        wait_until(30, "the approval", || gates().as_array().is_some_and(|g| !g.is_empty()));
        // the host does tell of the stage it passed over: that client has no field for it
        assert_eq!(gates()[0]["passedOver"][0]["name"], "s2");
        let asked: Vec<OldGate> = serde_json::from_value(gates()).unwrap();
        assert_eq!(asked.len(), 1);
        assert_eq!((&asked[0].kind, &asked[0].state, asked[0].stage.as_deref()), (&OldGateKind::Stage, &OldGateState::Pending, Some("s3")));

        let read = || serde_json::from_value::<OldRun>(data(Command::WfRunGet(IdRef { id: id.clone() }))["run"].clone()).unwrap();
        let states = |r: &OldRun| r.stages.iter().map(|s| s.state).collect::<Vec<_>>();
        let held = read();
        assert_eq!(held.state, OldRunState::Running);
        assert_eq!(states(&held), [OldState::Succeeded, OldState::Skipped, OldState::Running]);
        assert_eq!((held.stages[1].steps[0].state, held.stages[1].steps[0].task.as_deref()), (OldState::Skipped, None));
        let listed: Vec<OldRun> = serde_json::from_value(data(Command::WfRunList(WfRunList::default()))["runs"].clone()).unwrap();
        assert_eq!(listed.len(), 1);

        // what it sends: the gate and a yes, with no word of what was passed over
        let yes: GateDecide = serde_json::from_value(serde_json::json!({ "id": asked[0].id, "approve": true })).unwrap();
        data(Command::GateDecide(yes));
        wait_until(30, "the run to end", || read().state != OldRunState::Running);
        let end = read();
        assert_eq!(end.state, OldRunState::Done);
        assert_eq!(states(&end), [OldState::Succeeded, OldState::Skipped, OldState::Succeeded]);
        rt.stop();
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_dir_all(&work);
    }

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
    /// One command of every kind that is the Desktop's (`Need::Desktop`), with arguments that parse: none is meant to succeed, a refusal is
    /// the point. A command that is added to the enum has no role until `roles::need` gives it one (it does not compile); this list only has to
    /// hold the Desktop's: every row must parse and be `Need::Desktop`, and the tests that use it fail when one is refused with another reason.
    fn desktop_commands(d: &std::path::Path) -> Vec<Command> {
        let id = serde_json::json!({ "id": "x-1" });
        let wf = serde_json::json!({ "id": "wf-x", "name": "n", "description": "", "stages": [] });
        let hm = serde_json::json!({ "id": "m-x", "name": "n", "repo": "r", "on": false, "everySec": 600, "kind": "k", "tool": "t", "workflow": "w", "prompt": "p" });
        let rows: Vec<(&str, serde_json::Value)> = vec![
            ("spawn", serde_json::json!({ "session": "r1", "cols": 80, "rows": 24, "argv": ["sh", "-c", "sleep 60"] })),
            ("write", serde_json::json!({ "session": "r1", "data": "id\r" })),
            ("resize", serde_json::json!({ "session": "r1", "cols": 90, "rows": 30 })),
            ("attach", serde_json::json!({ "session": "r1", "sinceSeq": 0, "answersQueries": false })),
            ("kill", serde_json::json!({ "session": "r1" })),
            ("seen", serde_json::json!({ "session": "r1", "n": 1 })),
            ("events.tail", serde_json::json!({ "sinceSeq": 0, "limit": 10 })),
            ("events.page", serde_json::json!({ "limit": 10 })),
            ("shutdown", serde_json::json!({ "mode": "kill" })),
            ("task.create", serde_json::json!({ "title": "t", "prompt": "p", "cwd": d.to_string_lossy() })),
            ("task.get", id.clone()),
            ("task.cancel", id.clone()),
            ("execution.start", serde_json::json!({ "task": "x-1", "runtime": "fake" })),
            ("execution.cancel", id.clone()),
            ("gate.list", serde_json::json!({})),
            ("gate.decide", serde_json::json!({ "id": "x-1", "approve": true })),
            ("gate.push_edit", serde_json::json!({ "id": "x-1", "title": "t", "body": "b", "branch": "b" })),
            ("gate.push_retry", id.clone()),
            ("plan.propose", serde_json::json!({ "task": "x-1" })),
            ("plan.get", id.clone()),
            ("plan.decide", serde_json::json!({ "id": "x-1", "approve": true })),
            ("plan.cancel", id.clone()),
            ("role.save", serde_json::json!({ "id": "r", "name": "r", "instruction": "i" })),
            ("role.list", serde_json::json!({})),
            ("role.delete", id.clone()),
            ("workflow.save", wf.clone()),
            ("workflow.get", id.clone()),
            ("workflow.delete", id.clone()),
            ("graph.list", serde_json::json!({})),
            ("graph.get", id.clone()),
            ("workflow.export", id.clone()),
            ("workflow.put", serde_json::json!({ "workflow": wf, "roles": [], "seen": null })),
            ("check.get", id.clone()),
            ("check.unmet", serde_json::json!({ "item": "x-1" })),
            ("workflow.import", serde_json::json!({ "version": 2, "workflow": wf, "roles": [] })),
            ("extension.install", serde_json::json!({ "manifest": { "schema": 1, "id": "e", "name": "e", "version": "1", "permissions": { "level": "none" } }, "source": "s" })),
            ("extension.list", serde_json::json!({})),
            ("extension.remove", id.clone()),
            ("extension.panel", serde_json::json!({ "extension": "e", "panel": "p" })),
            ("framework.import", serde_json::json!({})),
            ("wfrun.start", serde_json::json!({ "workflow": "wf-x", "task": "t", "ticket": "", "cwd": d.to_string_lossy() })),
            ("wfrun.get", id.clone()),
            ("wfrun.cancel", id.clone()),
            ("wfrun.resume", id.clone()),
            ("wfrun.nodes", id.clone()),
            ("wfrun.node_text", serde_json::json!({ "id": "x-1", "node": "s:a" })),
            ("wfrun.compare", serde_json::json!({ "id": "x-1", "with": "x-2" })),
            ("wfrun.stage_done", serde_json::json!({ "id": "x-1", "stage": "s", "ok": true })),
            ("WfRunDelete", id.clone()),
            ("eval.stats", serde_json::json!({ "days": 7, "by": "workflow" })),
            ("note.list", serde_json::json!({ "repo": "r" })),
            ("note.add", serde_json::json!({ "repo": "r", "text": "t" })),
            ("note.update", serde_json::json!({ "id": "x-1", "text": "t" })),
            ("note.delete", id.clone()),
            ("host.load", serde_json::json!({})),
            ("api.token_create", serde_json::json!({ "name": "n", "scopes": ["read"] })),
            ("api.token_list", serde_json::json!({})),
            ("api.token_revoke", id.clone()),
            ("api.request_list", serde_json::json!({})),
            ("api.request_get", id.clone()),
            ("api.request_approve", serde_json::json!({ "id": "x-1" })),
            ("api.request_reject", id.clone()),
            ("phone.status", serde_json::json!({})),
            ("phone.pair", serde_json::json!({ "userId": "u" })),
            ("phone.enable", serde_json::json!({ "enabled": true })),
            ("phone.profile_get", serde_json::json!({})),
            ("phone.profile_set", serde_json::json!({})),
            ("phone.revoke", serde_json::json!({})),
            ("phone_web.status", serde_json::json!({})),
            ("phone_web.enable", serde_json::json!({ "enabled": true })),
            ("phone_web.pair", serde_json::json!({})),
            ("phone_web.set", serde_json::json!({})),
            ("phone_web.unlock", serde_json::json!({})),
            ("phone_web.revoke", serde_json::json!({ "device": "d" })),
            ("monitor.list", serde_json::json!({})),
            ("monitor.save", hm.clone()),
            ("monitor.delete", id.clone()),
            ("monitor.run", id.clone()),
            ("monitor.secret_set", serde_json::json!({ "name": "n", "value": "v" })),
            ("monitor.rule_approve", id.clone()),
            ("monitor.test", hm),
            ("monitor.webhook_secret", serde_json::json!({ "id": "x-1", "action": "show" })),
            ("review.read", serde_json::json!({ "task": "x-1" })),
            ("review.diff", serde_json::json!({ "task": "x-1", "base": "b", "file": "f" })),
            ("review.pr_create", serde_json::json!({ "task": "x-1", "stamp": "s", "base": "b", "title": "t", "body": "" })),
            ("sandbox.get", serde_json::json!({})),
            ("sandbox.set", serde_json::json!({ "off": false, "domains": [], "onlyFenced": false })),
            ("secrets.store", serde_json::json!({})),
            ("transcript.get", serde_json::json!({ "execution": "ex-1" })),
            ("transcript.keep", serde_json::json!({ "keep": false })),
            ("desktop.keys", serde_json::json!({})),
            ("desktop.key_accept", serde_json::json!({ "publicKey": "k" })),
            ("desktop.key_remove", serde_json::json!({ "publicKey": "k" })),
            // V1-7: the lift is the proven Desktop's; the stop and the state are not in this list (a token-only connection sends them)
            ("automatic.rearm", serde_json::json!({})),
            // V1-8: column rules are the proven Desktop's, the read too
            ("column_rule.list", serde_json::json!({})),
            ("column_rule.save", serde_json::json!({ "repo": "/r", "status": "doing", "workflow": "wf-x", "prompt": "p", "rule": { "perHour": 1 } })),
            ("column_rule.approve", serde_json::json!({ "id": "x-1", "approvalHash": "h" })),
            ("column_rule.disable", id.clone()),
            ("column_rule.delete", id.clone()),
            // V2-4: the uses of a workflow by a department are the proven Desktop's, the read too
            ("workflow_use.list", serde_json::json!({})),
            ("workflow_use.save", serde_json::json!({ "version": 0, "department": "dp-0123456789ab", "workflow": "wf-x", "folders": ["/r"] })),
            ("workflow_use.delete", serde_json::json!({ "id": "wu-0123456789ab", "version": 1 })),
        ];
        let mut bad = Vec::new();
        let cmds: Vec<Command> = rows
            .into_iter()
            .filter_map(|(name, args)| match serde_json::from_value::<Command>(serde_json::json!({ "cmd": name, "args": args })) {
                Ok(c) => Some(c),
                Err(e) => {
                    bad.push(format!("{name}: {e}"));
                    None
                }
            })
            .collect();
        assert!(bad.is_empty(), "arguments that do not parse: {bad:#?}");
        assert!(cmds.iter().all(|c| super::super::roles::need(c) == super::super::roles::Need::Desktop), "every row is the Desktop's");
        cmds
    }


    // -----------------------------------------------------------------------------------------------------------------------------
    // Roles on the socket (IKE-277, docs/h5-host-roles-spec.md)

    use super::super::roles::NOT_ACCEPTED;
    use super::super::server::Server;
    use interprocess::local_socket::traits::{Listener as _, Stream as _};
    use std::sync::atomic::Ordering;
    use super::super::runtime::claude::{ClaudeAdapter, Launcher};
    use super::super::runtime::{Registry, SessionHost};

    /// A connection written by hand, the way a client that is not the app would: frames of JSON, no `HostClient`.
    struct Raw {
        stream: interprocess::local_socket::Stream,
        next: u64,
    }

    impl Raw {
        /// Opens a connection and says `hello` as `client` with `token`; returns it with the host's answer.
        fn open(d: &std::path::Path, client: &str, token: &str) -> (Raw, Response) {
            Raw::open_proto(d, client, token, PROTO)
        }

        fn open_proto(d: &std::path::Path, client: &str, token: &str, proto: u32) -> (Raw, Response) {
            let stream = super::super::transport::connect(d).unwrap();
            let hello = Request { id: 1, cmd: Command::Hello(Hello { proto, token: token.into(), client: client.into(), version: "x".into() }) };
            write_frame(&mut &stream, &Frame::Req(hello)).unwrap();
            let Ok(Some(Frame::Res(r))) = read_frame(&mut &stream) else { panic!("no answer to the hello") };
            (Raw { stream, next: 2 }, r)
        }

        fn send(&mut self, cmd: Command) -> Response {
            let id = self.next;
            self.next += 1;
            write_frame(&mut &self.stream, &Frame::Req(Request { id, cmd })).unwrap();
            self.read(id)
        }

        /// A frame of JSON text, as the bytes a client from an older release writes: the length, then the object.
        fn send_json(&mut self, json: serde_json::Value) -> Response {
            let id = self.next;
            self.next += 1;
            let mut body = json;
            body["t"] = "req".into();
            body["id"] = id.into();
            let bytes = serde_json::to_vec(&body).unwrap();
            std::io::Write::write_all(&mut &self.stream, &(bytes.len() as u32).to_be_bytes()).unwrap();
            std::io::Write::write_all(&mut &self.stream, &bytes).unwrap();
            self.read(id)
        }

        /// `send_json` that does not wait for an answer: for a frame the host may not answer at all.
        fn send_json_unanswered(&mut self, json: serde_json::Value) {
            let mut body = json;
            body["t"] = "req".into();
            body["id"] = self.next.into();
            self.next += 1;
            let bytes = serde_json::to_vec(&body).unwrap();
            std::io::Write::write_all(&mut &self.stream, &(bytes.len() as u32).to_be_bytes()).unwrap();
            std::io::Write::write_all(&mut &self.stream, &bytes).unwrap();
        }

        fn read(&mut self, id: u64) -> Response {
            loop {
                match read_frame(&mut &self.stream) {
                    Ok(Some(Frame::Res(r))) if r.id == id => return r,
                    Ok(Some(_)) => continue,
                    other => panic!("no answer: {:?}", other.map(|_| ())),
                }
            }
        }
    }

    fn refusal(r: &Response) -> (ErrorCode, String) {
        let e = r.error.clone().unwrap_or_else(|| panic!("expected a refusal, got {r:?}"));
        (e.code, e.message)
    }

    fn host_token(d: &std::path::Path) -> String {
        read_host_info(d).unwrap().token
    }

    /// What the host holds that a refused command must not change, as the Desktop reads it.
    fn standing(c: &HostClient) -> Vec<Value> {
        let v = |r: Result<Response, ClientError>| serde_json::to_value(r.unwrap().data).unwrap();
        vec![
            v(c.request(Command::List(Empty {}))),
            v(c.request(Command::TaskList(TaskList::default()))),
            v(c.request(Command::GateList(GateList::default()))),
            v(c.request(Command::PlanList(PlanList::default()))),
            v(c.request(Command::RoleList(Empty {}))),
            v(c.request(Command::WorkflowList(Empty {}))),
            v(c.request(Command::WfRunList(WfRunList::default()))),
            v(c.request(Command::MonitorList(Empty {}))),
            v(c.request(Command::DesktopKeys(Empty {}))),
            serde_json::json!(c.call::<EventsTailOk>(Command::EventsTail(EventsTail { since_seq: 0, limit: 1000 })).unwrap().events.len()),
        ]
    }

    fn stop_of(r: Response) -> AutomaticStopOk {
        assert!(r.ok, "{r:?}");
        serde_json::from_value(r.data.unwrap()).unwrap()
    }

    /// V1-7 (AC30, AC4, AC13): the token reads the state and stops, and says "cli"; a Desktop that did not prove is recorded as "cli" too and
    /// cannot re-arm; only the proven Desktop lifts it, and its own stop says "desktop". A second stop keeps the first one's time and channel.
    #[test]
    fn a_token_reads_and_stops_and_only_the_proven_desktop_lifts_the_stop_and_the_stop_says_who_did_it() {
        let d = dir("auto-roles");
        let rt = running(&d, 60_000);
        let desktop = HostClient::connect(&d).unwrap();
        assert!(desktop.hello.caps.iter().any(|x| x == CAP_AUTOMATIC_STOP));
        let (mut raw, hello) = Raw::open(&d, "x", &host_token(&d));
        assert!(hello.ok);
        assert!(hello.data.unwrap()["caps"].as_array().unwrap().iter().any(|c| c == CAP_AUTOMATIC_STOP), "a CLI finds the cap before it sends");
        let state = |r: Response| -> AutomaticState {
            assert!(r.ok, "{r:?}");
            serde_json::from_value(r.data.unwrap()).unwrap()
        };
        assert!(!state(raw.send(Command::AutomaticGet(Empty {}))).stopped);
        let first = stop_of(raw.send(Command::AutomaticStop(Empty {})));
        assert_eq!((first.state.stopped, first.state.channel.as_deref()), (true, Some("cli")));
        let again = stop_of(raw.send(Command::AutomaticStop(Empty {})));
        assert_eq!((again.state.since.clone(), again.state.channel.as_deref()), (first.state.since.clone(), Some("cli")), "the first stop's time and channel stay");
        // the token cannot lift it, and an unproven Desktop is told the way out
        assert_eq!(refusal(&raw.send(Command::AutomaticRearm(Empty {}))).0, ErrorCode::Forbidden);
        let (mut unproven, _) = Raw::open(&d, "desktop", &host_token(&d));
        assert_eq!(refusal(&unproven.send(Command::AutomaticRearm(Empty {}))), (ErrorCode::Forbidden, NOT_ACCEPTED.to_string()));
        assert!(state(raw.send(Command::AutomaticGet(Empty {}))).stopped);
        // the proven Desktop lifts it, and then stops it as "desktop"
        let lifted: AutomaticState = desktop.call(Command::AutomaticRearm(Empty {})).unwrap();
        assert!(!lifted.stopped);
        // a Desktop that said "desktop" but did not prove records "cli": the channel is what the connection proved
        assert_eq!(stop_of(unproven.send(Command::AutomaticStop(Empty {}))).state.channel.as_deref(), Some("cli"));
        let _: AutomaticState = desktop.call(Command::AutomaticRearm(Empty {})).unwrap();
        let mine: AutomaticStopOk = desktop.call(Command::AutomaticStop(Empty {})).unwrap();
        assert_eq!((mine.state.stopped, mine.state.channel.as_deref()), (true, Some("desktop")));
        let _: Empty = desktop.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC3 (restart): the stop is in the store; the next host starts stopped and says so in `host.started`.
    #[test]
    fn a_stopped_host_that_restarts_is_still_stopped_and_says_so_in_its_first_event() {
        let d = dir("auto-restart");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        let first = events_of(&d).into_iter().find(|e| e["type"] == "host.started").unwrap();
        assert_eq!(first["data"]["stopped"], false);
        let out: AutomaticStopOk = c.call(Command::AutomaticStop(Empty {})).unwrap();
        assert!(out.state.stopped);
        drop(c);
        stop(rt);
        let d2 = successor(&d, "auto-restart2");
        let _ = std::fs::remove_dir_all(&d);
        let rt = running(&d2, 60_000);
        let c = HostClient::connect(&d2).unwrap();
        let st: AutomaticState = c.call(Command::AutomaticGet(Empty {})).unwrap();
        assert!(st.stopped && st.channel.as_deref() == Some("desktop"), "{st:?}");
        let started: Vec<Value> = events_of(&d2).into_iter().filter(|e| e["type"] == "host.started").collect();
        assert_eq!(started.last().unwrap()["data"]["stopped"], true, "{started:?}");
        let _: AutomaticState = c.call(Command::AutomaticRearm(Empty {})).unwrap();
        drop(c);
        open_until_down(&d2, rt);
    }

    /// AC3, AC4, AC11, AC20: a connection that shows the host's token and nothing more, whatever it says it is, is refused every command
    /// that needs the Desktop, one case per command, and nothing changes; it reads what is read-only.
    #[test]
    fn a_connection_with_only_the_token_is_refused_every_desktop_command_and_the_host_is_unchanged() {
        let d = dir("roles-r");
        let rt = running(&d, 60_000);
        let desktop = HostClient::connect(&d).unwrap();
        let before = standing(&desktop);
        for client in ["desktop", "hook", "", "x"] {
            let (mut raw, hello) = Raw::open(&d, client, &host_token(&d));
            assert!(hello.ok, "{client:?}: {hello:?}");
            for cmd in desktop_commands(&d) {
                let name = format!("{client:?}: {cmd:?}");
                let (code, message) = refusal(&raw.send(cmd));
                assert_eq!(code, ErrorCode::Forbidden, "{name}");
                assert_eq!(message == NOT_ACCEPTED, client == "desktop", "the Desktop that did not prove is told the way out, no one else: {name}: {message}");
            }
            // the hook's own command is the hook's alone
            let event = Command::RuntimeEvent(RuntimeEventArgs { execution: "ex-1".into(), event: "Stop".into(), session_id: None, notification_type: None });
            assert_eq!(refusal(&raw.send(event)).0, ErrorCode::Forbidden, "{client:?}");
            // what is read-only works, and moves nothing
            assert!(raw.send(Command::List(Empty {})).ok);
            assert!(raw.send(Command::TaskList(TaskList::default())).ok);
            assert!(raw.send(Command::PlanList(PlanList::default())).ok);
            assert!(raw.send(Command::WorkflowList(Empty {})).ok);
            assert!(raw.send(Command::WfRunList(WfRunList::default())).ok);
            assert!(raw.send(Command::TaskWatch(Empty {})).ok);
            let gone = raw.send(Command::Detach(SessionRef { session: "none".into() }));
            assert_ne!(gone.error.map(|e| e.code), Some(ErrorCode::Forbidden), "detach is read-only");
            // a connection that did not say desktop has no nonce: one proof, not heard
            if client != "desktop" {
                let key = crate::host_proto::proof::DesktopKey::load(&d, "local").unwrap().unwrap();
                let prove = Command::DesktopProve(DesktopProve { public_key: key.public(), signature: key.sign("x"), label: "t".into() });
                assert_eq!(refusal(&raw.send(prove)).0, ErrorCode::InvalidArgs, "{client:?}");
            }
        }
        assert_eq!(standing(&desktop), before, "no session, task, gate, plan, run, monitor, role, workflow, key or log line from a refused command");
        assert!(desktop.call::<ListOk>(Command::List(Empty {})).unwrap().sessions.is_empty());
        // an older hook (the host's token, `hook`) is read-only too, and its failure is its own
        let old_hook = HostClient::connect_as(&d, Duration::from_secs(5), "hook").unwrap();
        let event = Command::RuntimeEvent(RuntimeEventArgs { execution: "ex-1".into(), event: "Stop".into(), session_id: None, notification_type: None });
        assert_eq!(code_of(old_hook.call::<Empty>(event)), ErrorCode::Forbidden);
        let _: Empty = desktop.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
    }

    /// AC2: a proven Desktop calls one command of every group and gets what it got before; the hook's own command is refused to it.
    #[test]
    fn a_proven_desktop_keeps_every_command_and_is_refused_the_hooks_event() {
        let d = dir("roles-d");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        assert!(c.hello.caps.iter().any(|x| x == CAP_ROLES));
        spawn(&c, "keep", sleeper());
        let _ = attach(&c, "keep", 0);
        let _: Empty = c.call(Command::Resize(Resize { session: "keep".into(), cols: 100, rows: 30 })).unwrap();
        let _: Empty = c.call(Command::Write(Write { session: "keep".into(), data: "x".into() })).unwrap();
        let _: Empty = c.call(Command::Detach(SessionRef { session: "keep".into() })).unwrap();
        assert_eq!(c.call::<ListOk>(Command::List(Empty {})).unwrap().sessions.len(), 1);
        let _: EventsTailOk = c.call(Command::EventsTail(EventsTail { since_seq: 0, limit: 10 })).unwrap();
        let _: EventsPageOk = c.call(Command::EventsPage(EventsPage { limit: 10, ..Default::default() })).unwrap();
        assert_eq!(code_of(c.call::<TaskWithExecutions>(Command::TaskGet(IdRef { id: "none".into() }))), ErrorCode::NotFound);
        assert_eq!(code_of(c.call::<Empty>(Command::TaskCancel(IdRef { id: "none".into() }))), ErrorCode::NotFound);
        let _: Empty = c.call(Command::Kill(SessionRef { session: "keep".into() })).unwrap();
        let event = Command::RuntimeEvent(RuntimeEventArgs { execution: "ex-1".into(), event: "Stop".into(), session_id: None, notification_type: None });
        assert_eq!(code_of(c.call::<Empty>(event)), ErrorCode::Forbidden, "only the hook of a run sends it");
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
    }

    /// The terminals of a rig, driven by hand, that remember what they were asked to start (the credential is in the environment of each).
    #[derive(Default)]
    struct Terms {
        spawned: Mutex<Vec<Spawn>>,
        table: Mutex<HashMap<String, (Observed, Option<i32>)>>,
        refuse: std::sync::atomic::AtomicBool,
    }

    impl Terms {
        fn end(&self, session: &str, code: Option<i32>) {
            self.table.lock().unwrap().insert(session.into(), (Observed::Exited, code));
        }

        fn credential(&self, session: &str) -> String {
            let spawned = self.spawned.lock().unwrap();
            spawned.iter().rev().find(|s| s.session == session).and_then(|s| s.env.get("IKETERM_HOOK_CREDENTIAL").cloned()).expect("the session was asked to start with a credential")
        }
    }

    impl SessionHost for Terms {
        fn spawn(&self, spawn: &Spawn) -> Result<(), String> {
            self.spawned.lock().unwrap().push(spawn.clone());
            if self.refuse.load(std::sync::atomic::Ordering::Relaxed) {
                return Err("no terminal".into());
            }
            self.table.lock().unwrap().insert(spawn.session.clone(), (Observed::Running, None));
            Ok(())
        }
        fn kill(&self, session: &str) {
            self.end(session, Some(143));
        }
        fn state(&self, session: &str) -> Option<(Observed, Option<i32>)> {
            self.table.lock().unwrap().get(session).copied()
        }
    }

    /// A host on a socket with the Claude adapter over `sessions`, run in this process: what a test of a hook needs, since no `claude` runs.
    struct Rig {
        d: std::path::PathBuf,
        server: Arc<Server>,
        accept: Option<std::thread::JoinHandle<()>>,
        stop: Arc<std::sync::atomic::AtomicBool>,
    }

    impl Rig {
        fn desktop(&self) -> HostClient {
            HostClient::connect(&self.d).unwrap()
        }

        /// Ends the host and waits until its socket is free, so a host of the same folder can follow.
        fn end(mut self) {
            self.stop.store(true, Ordering::Relaxed);
            if let Some(a) = self.accept.take() {
                let _ = a.join();
            }
        }
    }

    impl Drop for Rig {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::Relaxed);
        }
    }

    fn rig_over(d: std::path::PathBuf, host: Arc<Host>, sessions: Arc<dyn SessionHost>, launcher: Launcher) -> Rig {
        use super::super::eventlog::EventLog;
        use super::super::store::Store;
        use super::super::tasks::Tasks;
        std::fs::create_dir_all(&d).unwrap();
        // the sandbox off: these tests are not about the fence, and a fenced run needs a home this machine may not have
        std::fs::write(d.join("sandbox.json"), r#"{"off":true,"domains":[]}"#).unwrap();
        let log = EventLog::open(&d.join("events"), std::process::id()).unwrap();
        let mut registry = Registry::new();
        registry.register(Arc::new(ClaudeAdapter::with_launcher(launcher, None).with_sessions(sessions, Some(d.clone()), Some("/bin/iketerm".into()))));
        let tasks = Tasks::with_registry(Store::open(&d).unwrap(), log.clone(), host.clone(), registry);
        rig_serving(d, host, log, tasks)
    }

    /// A host on a socket in this process, over `tasks` (made by the test, which keeps its own handle on them).
    fn rig_serving(d: std::path::PathBuf, host: Arc<Host>, log: Arc<super::super::eventlog::EventLog>, tasks: Arc<super::super::tasks::Tasks>) -> Rig {
        let listener = super::super::transport::listen(&d).unwrap();
        let token = crate::host_proto::auth::new_token().unwrap();
        crate::host_proto::auth::write_host_info(&d, &HostInfo { proto: PROTO, pid: std::process::id(), token: token.clone(), started_at: "x".into(), version: "t".into(), host_uid: None }).unwrap();
        let server = Server::new(host, log, Ok(tasks), token, "t".into(), d.clone());
        let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let (s, flag) = (server.clone(), stop.clone());
        let accept = std::thread::spawn(move || {
            while !flag.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok(stream) => {
                        let _ = stream.set_nonblocking(false);
                        let s = s.clone();
                        std::thread::spawn(move || s.serve(stream));
                    }
                    Err(_) => std::thread::sleep(Duration::from_millis(10)),
                }
            }
        });
        Rig { d, server, accept: Some(accept), stop }
    }

    fn rig(name: &str) -> (Rig, Arc<Terms>) {
        let terms = Arc::new(Terms::default());
        let host = Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES));
        (rig_over(dir(name), host, terms.clone(), Launcher { program: "claude".into(), lead: vec![] }), terms)
    }

    /// A Task in the folder and an interactive run of it in `session`.
    fn interactive_run(c: &HostClient, d: &std::path::Path, session: &str) -> Execution {
        let made: TaskOk = c.call(Command::TaskCreate(NewTask { title: "T".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None })).unwrap();
        let start = ExecutionStart {
            task: made.task.id,
            runtime: Some("claude".into()),
            mode: Some(RunMode::Interactive),
            session: Some(session.into()),
            cols: Some(80),
            rows: Some(24),
            argv: vec!["claude".into()],
            cwd: Some(d.to_string_lossy().into()),
            ..Default::default()
        };
        c.call::<ExecutionOk>(Command::ExecutionStart(start)).unwrap().execution
    }

    fn run_of(c: &HostClient, e: &Execution) -> Execution {
        let got: TaskWithExecutions = c.call(Command::TaskGet(IdRef { id: e.task_id.clone() })).unwrap();
        got.executions.into_iter().find(|x| x.id == e.id).unwrap()
    }

    fn event(execution: &str, name: &str, session: Option<&str>) -> Command {
        Command::RuntimeEvent(RuntimeEventArgs { execution: execution.into(), event: name.into(), session_id: session.map(String::from), notification_type: None })
    }

    /// Everything that is on disk under `d`, as bytes.
    fn files_under(d: &std::path::Path) -> Vec<(std::path::PathBuf, Vec<u8>)> {
        let mut out = Vec::new();
        let mut todo = vec![d.to_path_buf()];
        while let Some(p) = todo.pop() {
            let Ok(rd) = std::fs::read_dir(&p) else { continue };
            for f in rd.flatten() {
                let path = f.path();
                match f.file_type() {
                    Ok(t) if t.is_dir() => todo.push(path),
                    Ok(t) if t.is_file() => out.push((path.clone(), std::fs::read(&path).unwrap_or_default())),
                    _ => {}
                }
            }
        }
        out
    }

    fn holds(haystack: &[u8], needle: &str) -> bool {
        !needle.is_empty() && haystack.windows(needle.len()).any(|w| w == needle.as_bytes())
    }

    /// AC6 to AC9, AC11, AC12, AC15, AC16 and the role of a hook (AC8): a credential belongs to one run, and a connection that shows it may
    /// send `runtime.event` for that run and nothing else.
    #[test]
    fn a_hook_with_the_credential_of_its_run_reports_that_run_and_nothing_else_is_open_to_it() {
        let (rig, terms) = rig("hook-role");
        let c = rig.desktop();
        let token = host_token(&rig.d);
        let one = interactive_run(&c, &rig.d, "run-one");
        let two = interactive_run(&c, &rig.d, "run-two");
        let (c1, c2) = (terms.credential("run-one"), terms.credential("run-two"));
        assert!(c1.len() >= 32 && c2.len() >= 32 && c1 != c2 && c1 != token && c2 != token, "128 bits, one per run, not the host's token");
        // accepted, and what it tells moves the phase as before
        let hook = HostClient::connect_hook(&rig.d, &c1, Duration::from_secs(5)).unwrap();
        assert!(hook.hello.sessions.is_empty() && hook.hello.runtimes.is_empty() && hook.hello.nonce.is_none(), "a hook is told nothing of the host");
        assert!(hook.hello.host_uid.is_none() && c.hello.host_uid.is_some(), "a hook is told no host id; the Desktop is");
        assert!(hook.hello.caps.iter().any(|x| x == CAP_ROLES));
        let phase = |e: &Execution| run_of(&c, e).run_phase;
        let tell = |name: &str, session: Option<&str>| hook.call::<Empty>(event(&one.id, name, session)).unwrap();
        tell("SessionStart", Some("sid-1"));
        wait_until(5, "the run to be running", || phase(&one) == Some(RunPhase::Running));
        assert_eq!(run_of(&c, &one).runtime_session.as_deref(), Some("sid-1"));
        tell("PermissionRequest", None);
        wait_until(5, "waiting", || phase(&one) == Some(RunPhase::Waiting));
        tell("Stop", None);
        wait_until(5, "idle", || phase(&one) == Some(RunPhase::Idle));
        tell("UserPromptSubmit", None);
        wait_until(5, "running again", || phase(&one) == Some(RunPhase::Running));
        // a forged second start does not replace the session id (AC16e)
        tell("SessionStart", Some("forged"));
        assert_eq!(run_of(&c, &one).runtime_session.as_deref(), Some("sid-1"));
        // AC9: another run, a live one, an ended one and one that is not there, are refused and nothing moves
        let (before_one, before_two) = (run_of(&c, &one), run_of(&c, &two));
        for other in [two.id.as_str(), "ex-none"] {
            assert_eq!(code_of(hook.call::<Empty>(event(other, "Stop", None))), ErrorCode::Forbidden, "{other}");
        }
        assert_eq!((run_of(&c, &one), run_of(&c, &two)), (before_one, before_two));
        // AC8: nothing else, one case per command, among them the hello and the proof
        let (mut raw, hello) = Raw::open(&rig.d, "hook", &c1);
        assert!(hello.ok);
        // a run's own credential is told neither the host's id nor its system
        let told = hello.data.as_ref().unwrap();
        assert_eq!((told.get("hostUid"), told.get("os")), (None, None));
        let spawned = terms.spawned.lock().unwrap().len();
        for cmd in desktop_commands(&rig.d) {
            let name = format!("{cmd:?}");
            let (code, message) = refusal(&raw.send(cmd));
            assert_eq!((code, message.as_str()), (ErrorCode::Forbidden, "a hook reports only the run it belongs to"), "{name}");
        }
        for cmd in [Command::List(Empty {}), Command::TaskList(TaskList::default()), Command::TaskWatch(Empty {}), Command::PlanList(PlanList::default()), Command::WorkflowList(Empty {}), Command::WfRunList(WfRunList::default()), Command::Detach(SessionRef { session: "x".into() }), Command::AutomaticGet(Empty {}), Command::AutomaticStop(Empty {})] {
            assert_eq!(refusal(&raw.send(cmd)).0, ErrorCode::Forbidden, "not even a read");
        }
        let hello_again = Command::Hello(Hello { proto: PROTO, token: c1.clone(), client: "hook".into(), version: "x".into() });
        assert_eq!(refusal(&raw.send(hello_again)).0, ErrorCode::Forbidden);
        let key = crate::host_proto::proof::DesktopKey::load(&rig.d, "local").unwrap().unwrap();
        let prove = Command::DesktopProve(DesktopProve { public_key: key.public(), signature: key.sign("x"), label: "t".into() });
        assert_eq!(refusal(&raw.send(prove)).0, ErrorCode::Forbidden, "a hook never becomes the Desktop");
        assert!(raw.send(event(&one.id, "Stop", None)).ok, "and it still reports its own run");
        assert_eq!(terms.spawned.lock().unwrap().len(), spawned, "no session appeared");
        assert!(c.call::<ListOk>(Command::List(Empty {})).is_ok(), "the host answers");
        // AC11: the host's token is not a credential, and a credential is not the host's token
        let (_, r) = Raw::open(&rig.d, "desktop", &c1);
        assert_eq!(refusal(&r).0, ErrorCode::BadToken);
        assert!(r.data.is_none(), "no nonce");
        let (_, r) = Raw::open(&rig.d, "x", &c1);
        assert_eq!(refusal(&r).0, ErrorCode::BadToken, "a credential is shown by a hook only");
        let (mut as_hook, r) = Raw::open(&rig.d, "hook", &token);
        assert!(r.ok);
        assert_eq!(refusal(&as_hook.send(event(&one.id, "Stop", None))).0, ErrorCode::Forbidden, "the host's token under the name hook is read-only");
        // AC12: a wrong credential says nothing about whether the run exists
        let (_, wrong) = Raw::open(&rig.d, "hook", &"0".repeat(32));
        let (_, other) = Raw::open(&rig.d, "hook", &format!("{}{}", &c1[..c1.len() - 1], if c1.ends_with('0') { '1' } else { '0' }));
        assert!(refusal(&wrong) == refusal(&other), "a wrong value is answered the same whether or not the run exists");
        // AC15, AC16: the value is nowhere the host writes or answers
        let mut said = vec![format!("{:?}", c.hello), format!("{:?}", hook.hello), format!("{wrong:?}")];
        said.push(serde_json::to_string(&c.call::<ListOk>(Command::List(Empty {})).unwrap()).unwrap());
        for e in [&one, &two] {
            said.push(serde_json::to_string(&c.call::<TaskWithExecutions>(Command::TaskGet(IdRef { id: e.task_id.clone() })).unwrap()).unwrap());
        }
        said.push(serde_json::to_string(&c.call::<EventsTailOk>(Command::EventsTail(EventsTail { since_seq: 0, limit: 1000 })).unwrap()).unwrap());
        let argv: Vec<String> = terms.spawned.lock().unwrap().iter().flat_map(|s| s.argv.clone()).collect();
        let mut files = files_under(&rig.d);
        let store = super::super::store::searchable_store(&rig.d);
        assert!(holds(&store, &one.id), "the search finds the run's row");
        files.push((super::super::store::db_path(&rig.d), store));
        for secret in [&c1, &c2] {
            assert!(said.iter().chain(argv.iter()).all(|t| !t.contains(secret.as_str())), "an answer, a log line or an argument holds a credential");
            let found: Vec<_> = files.iter().filter(|(_, bytes)| holds(bytes, secret)).map(|(p, _)| p.clone()).collect();
            assert!(found.is_empty(), "a file holds a credential: {found:?}");
        }
        assert!(said.iter().chain(argv.iter()).all(|t| !t.contains(&token)));
        // a spawn is given its own credential and the other run's is not in it
        for (session, own, other) in [("run-one", &c1, &c2), ("run-two", &c2, &c1)] {
            let s = terms.spawned.lock().unwrap().iter().find(|s| s.session == session).cloned().unwrap();
            assert!(s.env.values().filter(|v| *v == own).count() == 1 && s.env.values().all(|v| v != other && *v != token));
        }
        rig.end();
    }

    /// AC10: a credential dies with its run, however the run ends, and with the host.
    #[test]
    fn a_credential_is_refused_once_its_run_has_ended_however_it_ended_and_after_a_restart() {
        let (rig, terms) = rig("hook-end");
        let c = rig.desktop();
        let gone = |cred: &str| refusal(&Raw::open(&rig.d, "hook", cred).1);
        let mut credentials = Vec::new();
        // succeeded, failed, cancelled
        for (session, how) in [("e-ok", 0), ("e-bad", 2), ("e-cancel", -1)] {
            let e = interactive_run(&c, &rig.d, session);
            let cred = terms.credential(session);
            let hook = HostClient::connect_hook(&rig.d, &cred, Duration::from_secs(5)).unwrap();
            hook.call::<Empty>(event(&e.id, "SessionStart", Some("s"))).unwrap();
            if how < 0 {
                let _: Empty = c.call(Command::ExecutionCancel(IdRef { id: e.id.clone() })).unwrap();
            } else {
                terms.end(session, Some(how));
            }
            wait_until(10, "the run to end", || run_of(&c, &e).observed == ExecutionObserved::Exited);
            assert_eq!(code_of(hook.call::<Empty>(event(&e.id, "Stop", None))), ErrorCode::Forbidden, "{session}: an open connection is refused at its next event");
            assert_eq!(gone(&cred).0, ErrorCode::BadToken, "{session}");
            credentials.push(cred);
        }
        // the session could not start
        terms.refuse.store(true, Ordering::Relaxed);
        let made: TaskOk = c.call(Command::TaskCreate(NewTask { title: "T".into(), prompt: "p".into(), cwd: rig.d.to_string_lossy().into(), repo: None, legacy: None, grant: None })).unwrap();
        let start = ExecutionStart { task: made.task.id, runtime: Some("claude".into()), mode: Some(RunMode::Interactive), session: Some("e-none".into()), cols: Some(80), rows: Some(24), argv: vec!["claude".into()], cwd: Some(rig.d.to_string_lossy().into()), ..Default::default() };
        let _ = c.call::<ExecutionOk>(Command::ExecutionStart(start));
        let refused = terms.credential("e-none");
        assert_eq!(gone(&refused).0, ErrorCode::BadToken, "a session that did not start leaves no credential");
        terms.refuse.store(false, Ordering::Relaxed);
        // one run that goes on, then the host ends: after a restart in the same folder nothing from before is accepted
        let live = interactive_run(&c, &rig.d, "e-live");
        let live_cred = terms.credential("e-live");
        assert!(Raw::open(&rig.d, "hook", &live_cred).1.ok);
        let _ = live;
        // the same folder; Windows keeps the pipe name of a folder while any connection to it is open, so there the next host has a folder of its own
        let d = if cfg!(windows) { dir("hook-end2") } else { rig.d.clone() };
        drop(c);
        rig.end();
        let again = rig_over(d.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)), Arc::new(Terms::default()), Launcher { program: "claude".into(), lead: vec![] });
        for cred in credentials.iter().chain([&refused, &live_cred]) {
            assert_eq!(refusal(&Raw::open(&d, "hook", cred).1).0, ErrorCode::BadToken);
        }
        // the same text whether the run is gone, never was or is from a host before
        let texts: std::collections::HashSet<String> = [&credentials[0], &live_cred, &"1".repeat(32)].iter().map(|c| refusal(&Raw::open(&d, "hook", c).1).1).collect();
        assert_eq!(texts.len(), 1, "{texts:?}");
        again.end();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC16f: a stranger's hello does not end an idle host unless it showed the host's token, and a credential never does.
    #[test]
    fn a_hello_of_another_protocol_with_a_credential_does_not_end_the_host_and_one_with_the_token_still_does() {
        let (rig, terms) = rig("hook-proto");
        let c = rig.desktop();
        let _ = interactive_run(&c, &rig.d, "p-1");
        let cred = terms.credential("p-1");
        let (_, r) = Raw::open_proto(&rig.d, "hook", &cred, PROTO + 1);
        assert_eq!(refusal(&r).0, ErrorCode::ProtoMismatch);
        std::thread::sleep(Duration::from_millis(300));
        assert!(rig.server.shutdown.lock().unwrap().is_none(), "a credential never ends the host");
        // the run holds the host (a run going), so the token's hello leaves it too; with nothing going the existing test says it ends
        let (_, r) = Raw::open_proto(&rig.d, "desktop", &host_token(&rig.d), PROTO + 1);
        assert_eq!(refusal(&r).0, ErrorCode::ProtoMismatch);
        assert!(rig.server.shutdown.lock().unwrap().is_none(), "a run is going");
        drop(c);
        rig.end();
    }

    /// AC5: a waiting key, once accepted, is the Desktop at the next command; a key that is removed is not, at once: no command of its own is needed.
    #[test]
    fn a_desktop_accepted_while_connected_works_at_once_and_one_removed_loses_its_rights_at_once() {
        use crate::host::client::Proof;
        use crate::host_proto::proof::DesktopKey;
        let d = dir("roles-key");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        let other_dir = dir("roles-key2");
        let other = DesktopKey::ensure(&other_dir, "local").unwrap();
        let key = d.join("desktop-keys/local.key");
        std::fs::rename(&key, key.with_extension("bak")).unwrap();
        let mut second = HostClient::connect(&d).unwrap();
        std::fs::rename(key.with_extension("bak"), &key).unwrap();
        second.prove(&other);
        assert_eq!(second.proof, Proof::Waiting);
        let term = |c: &HostClient, s: &str| c.call::<SpawnOk>(Command::Spawn(spawn_args(s, &sleeper())));
        assert!(matches!(term(&second, "w-1"), Err(ClientError::Failed(e)) if e.code == ErrorCode::Forbidden && e.message == NOT_ACCEPTED), "a waiting Desktop opens no terminal");
        assert!(second.call::<ListOk>(Command::List(Empty {})).is_ok(), "it may look");
        let _: DesktopKeysOk = c.call(Command::DesktopKeyAccept(DesktopKeyRef { public_key: other.public() })).unwrap();
        assert!(term(&second, "w-2").is_ok(), "accepted: its next command works, with no reconnect");
        let _: DesktopKeysOk = c.call(Command::DesktopKeyRemove(DesktopKeyRef { public_key: other.public() })).unwrap();
        assert!(matches!(term(&second, "w-3"), Err(ClientError::Failed(e)) if e.code == ErrorCode::Forbidden), "removed: refused at the next command");
        assert!(second.call::<ListOk>(Command::List(Empty {})).is_ok());
        assert!(term(&c, "w-4").is_ok(), "the Desktop whose key stays is not touched");
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
        let _ = std::fs::remove_dir_all(&other_dir);
    }

    /// A Desktop from before unmet checks sends `item.close` with no `unmet`, and reads a refusal it can show.
    #[test]
    fn an_old_desktop_gets_the_sentence_of_a_close_refused_for_checks() {
        let d = dir("close-old");
        let rt = running(&d, 60_000);
        let repo = d.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        for args in [&["init", "-q"][..], &["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "one"]] {
            assert!(std::process::Command::new("git").args(args).current_dir(&repo).env_remove("GIT_DIR").status().unwrap().success());
        }
        let repo = crate::host::repoid::main_worktree(&repo).unwrap();
        rt.tasks().unwrap().check_list_for_tests(&repo);
        let c = HostClient::connect(&d).unwrap();
        let made: ItemOk = c.call(Command::ItemCreate(ItemCreate { title: "Fix".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: Some(ItemStatus::Todo), parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: Some(repo.clone()), assignee_target: None })).unwrap();
        let doing: ItemOk = c.call(Command::ItemMove(ItemMove { id: made.item.id.clone(), to: ItemTarget::Doing, shown_status: ItemStatus::Todo, shown_rev: made.item.rev })).unwrap();
        let task: TaskOk = c.call(Command::TaskCreate(NewTask { title: "Run".into(), prompt: "p".into(), cwd: repo, repo: None, legacy: None, grant: None })).unwrap();
        let _: serde_json::Value = c.call(Command::ItemLink(ItemLink { item: made.item.id.clone(), task: task.task.id })).unwrap();
        let info = read_host_info(&d).unwrap();
        let mut raw = Raw { stream: super::super::transport::connect(&d).unwrap(), next: 1 };
        let hello = raw.send_json(serde_json::json!({ "cmd": "hello", "args": { "proto": 1, "token": info.token, "client": "desktop", "version": "0.0.15" } }));
        let nonce = hello.data.unwrap()["nonce"].as_str().unwrap().to_string();
        let key = crate::host_proto::proof::DesktopKey::load(&d, "local").unwrap().unwrap();
        let proof = raw.send_json(serde_json::json!({ "cmd": "desktop.prove", "args": { "publicKey": key.public(), "signature": key.sign(&nonce), "label": "old" } }));
        assert_eq!(proof.data.unwrap()["accepted"], true);
        let close = serde_json::json!({ "id": made.item.id, "shownStatus": "doing", "shownRev": doing.item.rev });
        let mut shown_none = close.clone();
        shown_none["unmet"] = serde_json::json!([]);
        for args in [close, shown_none] {
            let r = raw.send_json(serde_json::json!({ "cmd": "item.close", "args": args }));
            assert!(!r.ok, "{r:?}");
            let e = serde_json::to_value(r.error.unwrap()).unwrap();
            assert_eq!(e["code"], "gate_required");
            assert!(e["message"].as_str().unwrap().ends_with("Kiểm tra chưa đạt: test (Chưa chạy)."), "{e}");
        }
        rt.stop();
        rt.wait();
    }

    /// AC18: a Desktop of a release from before roles, written from its handshake alone (one connection, `hello` as `desktop`, `desktop.prove`,
    /// then everything on that connection, no knowledge of the new cap), is the Desktop on a new host and loses nothing.
    #[test]
    fn an_old_desktop_against_a_new_host_keeps_working() {
        let d = dir("roles-old");
        let rt = running(&d, 60_000);
        let info = read_host_info(&d).unwrap();
        let stream = super::super::transport::connect(&d).unwrap();
        let mut raw = Raw { stream, next: 1 };
        let hello = raw.send_json(serde_json::json!({ "cmd": "hello", "args": { "proto": 1, "token": info.token, "client": "desktop", "version": "0.0.15" } }));
        assert!(hello.ok, "{hello:?}");
        let data = hello.data.unwrap();
        // what the answer was, with its old values, and the host id and system beside them (AC18: an older Desktop ignores a key it does not know)
        let mut keys: Vec<&str> = data.as_object().unwrap().keys().map(|k| k.as_str()).collect();
        keys.sort();
        assert_eq!(keys, ["caps", "hostUid", "hostVersion", "nonce", "os", "pid", "proto", "runtimes", "sessions"]);
        assert_eq!((data["proto"].clone(), data["pid"].clone(), data["sessions"].clone()), (serde_json::json!(1), serde_json::json!(std::process::id()), serde_json::json!([])));
        assert_eq!(data["hostUid"], uid_file(&d).as_str());
        // the caps are the ones of before and the new ones (IKE-305, IKE-306); an older Desktop ignores a cap it does not know
        let mut caps: Vec<String> = data["caps"].as_array().unwrap().iter().filter_map(|c| c.as_str().map(String::from)).collect();
        caps.sort();
        let mut before: Vec<&str> = vec!["tasks", "runtime", "delegation", "workflows", "extensions", "sandbox", "wfrun.resume", "eval.stats", "notes", "host.load", "desktop.proof", "events.page", "queue", "monitors", "review", "webhook", "secrets", "roles"];
        if caps.iter().any(|c| c == "api") {
            before.extend(["api", "phone", "phone.approve", "phone.web"]);
        }
        before.push(CAP_WORK_ITEMS);
        before.push(CAP_AUDIT);
        before.push(CAP_ITEM_VIEW);
        before.push(CAP_WFRUN_ITEM);
        before.push(CAP_AUTOMATIC_STOP);
        before.push(CAP_COLUMN_RULES);
        before.push(CAP_AGENT_DEFS);
        before.push(CAP_MONITOR_RULE_HASH);
        before.push(CAP_TEAMS);
        before.push(CAP_WORKFLOW_USES);
        before.push(CAP_ITEM_ASSIGNEE);
        before.push(CAP_AGENT_ACTIVITY);
        before.push(CAP_PLACES);
        before.push(CAP_TRANSCRIPTS);
        before.push(CAP_CHECKS);
        before.push(CAP_WORKFLOW_PUT);
        before.push(CAP_GRAPHS);
        before.push(CAP_ITEM_CLOSE_UNMET);
        before.push(CAP_CHECKS_RUN);
        before.push(CAP_WFRUN_NODES);
        before.push(CAP_WFRUN_COMPARE);
        before.push(CAP_WORKFLOW_CHECKS);
        before.push(CAP_BOT_READ);
        before.push(CAP_BOT_CARDS);
    before.push(CAP_BOT_CANCEL);
        before.push(CAP_LANGUAGE);
        if crate::host::runtime::Registry::standard(Default::default()).confirms_ends("claude") {
            before.push(CAP_RETRIES);
        }
        before.sort();
        assert_eq!(caps, before, "the exact caps list: the old ones, `work_items`, `audit`, `item.view`, `wfrun.item`, `automatic.stop` (V1-7), `column_rules` (V1-8), `agent_defs` (V2-1), `monitor_rule_hash` (V2-2), `teams` (V2-3), `workflow_uses` (V2-4) `item_assignee` (V2-5), `agent_activity` (V3-2), `places` (V3-4), `transcripts` (V3-6), `checks` (V4-1), `checks.run` (V4-2) and `language`");
        let nonce = data["nonce"].as_str().unwrap().to_string();
        let key = crate::host_proto::proof::DesktopKey::load(&d, "local").unwrap().unwrap();
        let proof = raw.send_json(serde_json::json!({ "cmd": "desktop.prove", "args": { "publicKey": key.public(), "signature": key.sign(&nonce), "label": "old" } }));
        assert_eq!(proof.data.unwrap()["accepted"], true);
        let ok = |raw: &mut Raw, cmd: &str, args: serde_json::Value| -> serde_json::Value {
            let r = raw.send_json(serde_json::json!({ "cmd": cmd, "args": args }));
            assert!(r.ok, "{cmd}: {:?}", r.error);
            r.data.unwrap_or_default()
        };
        let argv = serde_json::json!(on(&["sh", "-c", "sleep 60"], &["powershell", "-NoProfile", "-Command", "Start-Sleep -Seconds 60"]));
        let _ = ok(&mut raw, "spawn", serde_json::json!({ "session": "old-1", "cols": 80, "rows": 24, "argv": argv, "cwd": null, "env": {}, "envRemove": [] }));
        let attached = ok(&mut raw, "attach", serde_json::json!({ "session": "old-1", "sinceSeq": 0, "answersQueries": false }));
        assert_eq!(attached["truncated"], false);
        let _ = ok(&mut raw, "write", serde_json::json!({ "session": "old-1", "data": "x" }));
        let _ = ok(&mut raw, "resize", serde_json::json!({ "session": "old-1", "cols": 100, "rows": 30 }));
        let list = ok(&mut raw, "list", serde_json::json!({}));
        assert_eq!(list["sessions"][0]["session"], "old-1");
        let _ = ok(&mut raw, "detach", serde_json::json!({ "session": "old-1" }));
        let _ = ok(&mut raw, "kill", serde_json::json!({ "session": "old-1" }));
        let tail = ok(&mut raw, "events.tail", serde_json::json!({ "sinceSeq": 0, "limit": 100 }));
        assert!(tail["events"].as_array().is_some_and(|e| !e.is_empty()));
        // every line has the old keys and the two ids; no event of the host or of a session carries `corr` or `cause` (V0)
        for e in tail["events"].as_array().unwrap() {
            for k in ["v", "seq", "ts", "host", "session", "type", "data", "id", "hostUid"] {
                assert!(e.get(k).is_some(), "{k} in {e}");
            }
            assert!(e["host"].is_u64() && e.get("corr").is_none() && e.get("cause").is_none(), "{e}");
        }
        // a Task with a gate before its run: made, held, the gate listed and decided, the run started, then cancelled
        let made = ok(&mut raw, "task.create", serde_json::json!({ "title": "Held", "prompt": r#"[{"event":"started"},{"event":"hang"}]"#, "cwd": d.to_string_lossy(), "grant": { "gates": ["before_run"] } }));
        let task = made["task"]["id"].as_str().unwrap().to_string();
        // a Task has the keys it had before the Việc (IKE-305): none was added to the answers of `task.create` and `task.list` nor to a push
        let keys_of = |v: &serde_json::Value| -> Vec<String> {
            let mut k: Vec<String> = v.as_object().unwrap().keys().cloned().collect();
            k.sort();
            k
        };
        const TASK_KEYS: [&str; 12] = ["createdAt", "cwd", "decidedBy", "desired", "grant", "id", "legacy", "observed", "prompt", "repo", "title", "updatedAt"];
        assert_eq!(keys_of(&made["task"]), TASK_KEYS, "task.create");
        let listed = ok(&mut raw, "task.list", serde_json::json!({}));
        let list_keys = keys_of(&listed["tasks"][0]);
        let without_grant: Vec<&str> = TASK_KEYS.iter().copied().filter(|k| *k != "grant").collect();
        assert_eq!(list_keys, without_grant, "task.list: the same keys but the grant, which a list leaves out");
        let watcher = crate::host::client::HostClient::connect(&d).unwrap();
        let _: Empty = watcher.call(Command::TaskWatch(Empty {})).unwrap();
        let pushed = watcher.call::<TaskOk>(Command::TaskCreate(NewTask { title: "pushed".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None })).unwrap().task.id;
        let end = Instant::now() + Duration::from_secs(10);
        let push = loop {
            assert!(Instant::now() < end, "no push of the new Task");
            if let Ok(Event::TaskEvent { kind, task, .. }) = watcher.recv_event(Duration::from_millis(200))
                && kind == "task.created"
                && task.id == pushed
            {
                break serde_json::to_value(&*task).unwrap();
            }
        };
        assert_eq!(keys_of(&push), list_keys, "task.watch pushes a Task with the keys of the list");
        drop(watcher);
        let refused = raw.send_json(serde_json::json!({ "cmd": "execution.start", "args": { "task": task, "runtime": "fake" } }));
        assert_eq!(refusal(&refused).0, ErrorCode::GateRequired);
        let gates = ok(&mut raw, "gate.list", serde_json::json!({ "task": task }));
        let gate = gates["gates"][0]["id"].as_str().unwrap().to_string();
        let decided = ok(&mut raw, "gate.decide", serde_json::json!({ "id": gate, "approve": true }));
        assert_eq!(decided["gate"]["decidedBy"], "desktop");
        let exec = ok(&mut raw, "execution.start", serde_json::json!({ "task": task, "runtime": "fake" }));
        let exec = exec["execution"]["id"].as_str().unwrap().to_string();
        let _ = ok(&mut raw, "execution.cancel", serde_json::json!({ "id": exec }));
        let _ = ok(&mut raw, "task.cancel", serde_json::json!({ "id": task }));
        // the events of the Task and of its run, now in the log, carry neither
        let after = ok(&mut raw, "events.tail", serde_json::json!({ "sinceSeq": 0, "limit": 1000 }));
        let after = after["events"].as_array().unwrap();
        assert!(after.iter().any(|e| e["type"].as_str().is_some_and(|k| k.starts_with("task.") || k.starts_with("execution."))));
        assert!(after.iter().all(|e| e.get("corr").is_none() && e.get("cause").is_none()));
        let _ = ok(&mut raw, "shutdown", serde_json::json!({ "mode": "kill" }));
        rt.wait();
    }

    /// IKE-338 A0 (AC68), captured before the new `Execution`, `HostMonitor` and `agent_def.list` fields: what a Desktop of before reads. Each
    /// literal decodes into today's type and encodes to the same JSON, so a field that V2-2 adds appears only when it is set (the Execution of
    /// a Role with no record, a monitor with no hash, a list with no unreadable record), and an `ErrorBody` is the one an older Desktop decodes.
    #[test]
    fn the_answers_of_before_agent_definitions_enforced_decode_and_encode_to_the_same_json() {
        fn same<T: serde::Serialize + serde::de::DeserializeOwned>(what: &str, literal: &str) {
            let want: serde_json::Value = serde_json::from_str(literal).unwrap();
            let got: T = serde_json::from_value(want.clone()).unwrap_or_else(|e| panic!("{what}: {e}"));
            assert_eq!(serde_json::to_value(&got).unwrap(), want, "{what}");
        }
        // the Execution of a step (the task.get literal of AC40, ids made plain)
        same::<Execution>(
            "execution",
            r#"{"attempt":1,"claudeSession":null,"costUsd":null,"decidedBy":"desktop","denied":[],"desired":"running","endedAt":"2026-12-16T00:00:01Z","exitCode":null,"failure":null,"fenced":true,"id":"ex-a1","limitKind":null,"limitResetsAt":null,"mode":"headless","observed":"exited","outcome":"succeeded","result":"{}","runPhase":null,"runtime":"fake","runtimeSession":null,"session":"run:ex-a1","startedAt":"2026-12-16T00:00:00Z","taskId":"tk-a1","turns":null}"#,
        );
        // a monitor with a rule, as the host stored and shows it
        same::<HostMonitor>(
            "monitor",
            r#"{"id":"hm-1","name":"Fix","repo":"/repo","on":true,"everySec":300,"kind":"custom","tool":"shell","params":{"a":"1"},"jiraHost":null,"requests":[],"workflow":"wf-fix","prompt":"{{events}}","lastRun":null,"lastError":null,"createdAt":"2026-12-01T00:00:00Z","rule":null,"ruleHash":"43f57188582fbfb95fca9ff9e1990f17852a2612c3e29d5d34a33eb214ee7b60","ruleOn":true,"ruleContent":"c","ruleVoid":null,"webhook":null,"webhookSecret":false,"webhookPort":null,"webhookError":null,"webhookAt":null,"webhookRefused":0}"#,
        );
        // the answer of `agent_def.list` of V2-1 and a refusal of any command
        same::<AgentDefsOk>("agent_def.list", r#"{"agents":[],"fields":[{"name":"runtime","bound":true},{"name":"notes.memory","bound":false}]}"#);
        same::<ErrorBody>("error", r#"{"code":"invalid_args","message":"the run asks for more"}"#);
        // the command of before: `monitor.rule_approve` with the id only
        assert!(matches!(serde_json::from_str::<Command>(r#"{"cmd":"monitor.rule_approve","args":{"id":"hm-1"}}"#), Ok(Command::MonitorRuleApprove(_))));
        // and a literal that is not the shape of one is refused, not read as another
        assert!(serde_json::from_str::<Execution>(r#"{"attempt":"one"}"#).is_err());
    }

    /// A host with the real steps (the release back) over a store a host one step ahead made and left a Lượt giao in: it answers `hello`,
    /// `task.list` and `wfrun.list`, makes a Việc and a Lượt giao and runs it. Returns the folder the next host takes over, the two Task ids and
    /// the id of the Việc.
    fn host_one_release_back_works_on_a_store_of_one_more_step(name: &str) -> (std::path::PathBuf, String, String, String) {
        use super::super::store::{Decider, Store};
        let d = dir(name);
        let theirs = {
            let s = Store::open_steps(&d, &super::super::store::steps_one_ahead()).unwrap();
            s.task_create(&NewTask { title: "theirs".into(), prompt: "p".into(), cwd: "/tmp".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap().id
        };
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).expect("the host opens a store of one more step that records a low floor");
        assert_eq!(c.hello.proto, PROTO);
        let listed: TaskListOk = c.call(Command::TaskList(TaskList::default())).unwrap();
        assert!(listed.tasks.iter().any(|t| t.id == theirs), "the Lượt giao the newer host made is listed");
        assert!(c.call::<WfRunListOk>(Command::WfRunList(WfRunList::default())).unwrap().runs.is_empty());
        let mine = make_task(&c, "mine");
        let viec: ItemOk = c
            .call(Command::ItemCreate(ItemCreate { title: "mine".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: None, parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: None }))
            .unwrap();
        start_run(&c, &mine.id, "back-1", exits_with(0)).unwrap();
        wait_until(20, "the run to end", || state_of(&c, &mine.id).1.first().is_some_and(|e| e.1 == ExecutionObserved::Exited));
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        drop(c);
        rt.wait();
        let next = successor(&d, &format!("{name}2"));
        let _ = std::fs::remove_dir_all(&d);
        (next, theirs, mine.id, viec.item.id)
    }

    /// AC5: rollback by one release.
    #[test]
    fn a_host_one_release_back_serves_a_store_of_one_more_step_and_the_newer_host_reads_its_work() {
        use super::super::store::Store;
        let (d, theirs, mine, viec) = host_one_release_back_works_on_a_store_of_one_more_step("floor-back");
        let s = Store::open_steps(&d, &super::super::store::steps_one_ahead()).expect("the newer host opens what the older one worked on");
        assert_eq!(s.task_get(&theirs).unwrap().unwrap().title, "theirs");
        assert_eq!(s.task_get(&mine).unwrap().unwrap().title, "mine", "the Lượt giao the older host made is read back");
        assert_eq!(s.executions_of(&mine).unwrap().len(), 1, "and its run");
        assert_eq!(s.item_get(&viec).unwrap().map(|i| i.title), Some("mine".to_string()), "and its Việc");
        drop(s);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC5 (round trip): the older host never sets `user_version` to its own count and runs no step again.
    #[test]
    fn a_store_written_by_a_host_that_knows_fewer_steps_opens_again_in_the_newer_host_unchanged() {
        use super::super::store::Store;
        let (d, theirs, mine, viec) = host_one_release_back_works_on_a_store_of_one_more_step("floor-trip");
        let ahead = super::super::store::steps_one_ahead().len() as i64;
        let version = |d: &std::path::Path| -> i64 { rusqlite::Connection::open(d.join("host.db")).unwrap().query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap() };
        assert_eq!(version(&d), ahead, "after the older host ran, the store is still at the newer count");
        let s = Store::open_steps(&d, &super::super::store::steps_one_ahead()).unwrap();
        assert!(s.task_get(&theirs).unwrap().is_some() && s.task_get(&mine).unwrap().is_some());
        assert!(s.item_get(&viec).unwrap().is_some(), "the Việc the older host made is intact");
        drop(s);
        assert_eq!(version(&d), ahead);
        let marker: i64 = rusqlite::Connection::open(d.join("host.db")).unwrap().query_row("SELECT COUNT(*) FROM extra_things", [], |r| r.get(0)).unwrap();
        assert_eq!(marker, 1, "step 29 ran once, and not again");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The Desktop's commands of a Việc as a client sends them: made in Chưa giao, moved to Đang làm, closed.
    fn viec_closed_by(c: &HostClient, title: &str) -> WorkItem {
        let created: ItemOk = c
            .call(Command::ItemCreate(ItemCreate { title: title.into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: Some(ItemStatus::Todo), parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: None }))
            .unwrap();
        let doing: ItemOk = c.call(Command::ItemMove(ItemMove { id: created.item.id.clone(), to: ItemTarget::Doing, shown_status: ItemStatus::Todo, shown_rev: created.item.rev })).unwrap();
        let close = |unmet| Command::ItemClose(ItemClose { id: created.item.id.clone(), shown_status: ItemStatus::Doing, shown_rev: doing.item.rev, unmet });
        let odd = crate::host_proto::CheckUnmet { name: "test".into(), state: "fine".into() };
        assert_eq!(code_of(c.call::<ItemOk>(close(Some(vec![odd])))), ErrorCode::InvalidArgs, "a word that is no check state");
        // nothing is unmet here, so an empty list of what was shown closes too
        c.call::<ItemOk>(close(Some(vec![]))).unwrap().item
    }

    /// A Việc made through a connection (IKE-308 tests).
    fn viec_on(c: &HostClient, title: &str) -> WorkItem {
        c.call::<ItemOk>(Command::ItemCreate(ItemCreate { title: title.into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: Some(ItemStatus::Todo), parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None, assignee_target: None })).unwrap().item
    }

    fn events_of_viec(c: &HostClient, item: &str) -> Result<ItemEventsOk, ClientError> {
        c.call::<ItemEventsOk>(Command::ItemEvents(ItemEvents { item: item.into(), limit: None, before: None }))
    }

    /// A data folder with the usual modes: once a host has run over it, each folder is 0700 and no file has a group or other bit.
    #[cfg(unix)]
    #[test]
    fn a_host_sets_the_modes_of_its_data_folder() {
        use std::os::unix::fs::PermissionsExt;
        let d = dir("modes");
        let set = |p: &std::path::Path, m: u32| std::fs::set_permissions(p, std::fs::Permissions::from_mode(m)).unwrap();
        std::fs::create_dir_all(d.join("events")).unwrap();
        std::fs::create_dir_all(d.join("runs")).unwrap();
        let yesterday = (chrono::Local::now() - chrono::Duration::days(1)).format("events/%Y-%m-%d.jsonl").to_string();
        for name in [yesterday.as_str(), "host.log", "host.lock"] {
            std::fs::write(d.join(name), "").unwrap();
            set(&d.join(name), 0o644);
        }
        for folder in ["", "events", "runs"] {
            set(&d.join(folder), 0o755);
        }
        super::super::detach::host_command(std::path::Path::new("iketerm-host"), &d).unwrap();
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        viec_on(&c, "Modes");
        let mut wrong = vec![];
        let mut folders = vec![d.clone()];
        let mut seen = 0;
        while let Some(folder) = folders.pop() {
            // the host is running: what went away meanwhile is passed over
            let Ok(meta) = std::fs::metadata(&folder) else { continue };
            let mode = meta.permissions().mode() & 0o777;
            if mode != 0o700 {
                wrong.push(format!("{} {mode:o}", folder.display()));
            }
            for entry in std::fs::read_dir(&folder).into_iter().flatten().flatten() {
                let Ok(meta) = entry.metadata() else { continue };
                seen += 1;
                if meta.is_dir() {
                    folders.push(entry.path());
                } else if meta.permissions().mode() & 0o077 != 0 {
                    wrong.push(format!("{} {:o}", entry.path().display(), meta.permissions().mode() & 0o777));
                }
            }
        }
        assert!(seen > 5 && wrong.is_empty(), "{seen} seen, other modes: {wrong:?}");
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC21 (a): a terminal command of a connection is answered at once while an events read of the same connection runs: the read is off the
    /// connection's thread. The read is held at a test hook, so nothing here is a sleep.
    #[test]
    fn a_terminal_write_is_answered_while_an_events_read_runs() {
        let d = dir("evt-term");
        let rt = running(&d, 60_000);
        let c = Arc::new(HostClient::connect(&d).unwrap());
        let item = viec_on(&c, "Events");
        let held = super::super::tasks::events_in(&d);
        let reader = {
            let (c, id) = (c.clone(), item.id.clone());
            std::thread::spawn(move || events_of_viec(&c, &id))
        };
        held.wait_started(1);
        let spawn = Spawn { session: "ev-1".into(), cols: 80, rows: 24, argv: sleeper(), cwd: None, env: Default::default(), env_remove: vec![], allow_env: None };
        c.call::<SpawnOk>(Command::Spawn(spawn)).expect("a terminal starts while the read waits");
        c.call::<Empty>(Command::Write(Write { session: "ev-1".into(), data: "x".into() })).expect("a write is answered while the read waits");
        assert!(!reader.is_finished(), "the read is still waiting at the hook");
        held.release();
        assert!(reader.join().unwrap().is_ok(), "and ends with its answer");
        let _: Empty = c.call(Command::Kill(SessionRef { session: "ev-1".into() })).unwrap_or(Empty {});
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        drop(held);
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// One comparison at a time for the whole host: a second one, from any connection, is refused while one runs.
    #[test]
    fn a_second_comparison_of_runs_is_refused_while_one_runs_on_the_host() {
        let d = dir("compare-two");
        let run = {
            let store = super::super::store::Store::open(&d).unwrap();
            let root = store.task_create(&NewTask { title: "root".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None }, &super::super::store::Decider::desktop()).unwrap();
            let snapshot = r#"{"workflow":{"id":"w","name":"W","stages":[]},"roles":[]}"#;
            store.wfrun_create(&super::super::store::NewRun { workflow_id: "w", name: "W", snapshot, task_id: &root.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &[] }, &super::super::audit::Signer::test()).unwrap().id
        };
        let rt = running(&d, 60_000);
        let c = Arc::new(HostClient::connect(&d).unwrap());
        let other = HostClient::connect(&d).unwrap();
        let pair = || Command::WfRunCompare(RunPair { id: run.clone(), with: run.clone() });
        let held = super::super::tasks::events_in(&d);
        let first = {
            let (c, pair) = (c.clone(), pair());
            std::thread::spawn(move || c.call::<RunCompareOk>(pair))
        };
        held.wait_started(1);
        match other.call::<RunCompareOk>(pair()) {
            Err(ClientError::Failed(e)) => assert_eq!((e.code, e.message.contains("so sánh") || e.message.contains("comparison")), (ErrorCode::InvalidArgs, true), "{e:?}"),
            answered => panic!("not refused: {answered:?}"),
        }
        held.release();
        assert!(first.join().unwrap().is_ok(), "the first ends with its answer");
        assert!(other.call::<RunCompareOk>(pair()).is_ok(), "and the next is taken");
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        drop(held);
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC21 (b): one events read of a connection at a time: a second one while the first runs is refused with `invalid_args` and a fixed message, is
    /// answered after the first ended, and another connection is not refused because of it. The board and the detail are not limited.
    #[test]
    fn a_second_events_read_on_one_connection_is_refused_while_one_runs() {
        let d = dir("evt-two");
        let rt = running(&d, 60_000);
        let c = Arc::new(HostClient::connect(&d).unwrap());
        let other = Arc::new(HostClient::connect(&d).unwrap());
        let item = viec_on(&c, "Events");
        let held = super::super::tasks::events_in(&d);
        let first = {
            let (c, id) = (c.clone(), item.id.clone());
            std::thread::spawn(move || events_of_viec(&c, &id))
        };
        held.wait_started(1);
        match events_of_viec(&c, &item.id) {
            Err(ClientError::Failed(e)) => assert_eq!(e.code, ErrorCode::InvalidArgs, "{e:?}"),
            other => panic!("a second read on the connection was not refused: {other:?}"),
        }
        assert!(c.call::<ItemBoardOk>(Command::ItemBoard(ItemList::default())).is_ok() && c.call::<ItemDetailOk>(Command::ItemDetail(ItemGet { id: item.id.clone() })).is_ok(), "the board and the detail are not limited");
        // another connection reads: it gets to the hook, so it was not refused
        let second = {
            let (o, id) = (other.clone(), item.id.clone());
            std::thread::spawn(move || events_of_viec(&o, &id))
        };
        held.wait_started(2);
        held.release();
        assert!(first.join().unwrap().is_ok() && second.join().unwrap().is_ok());
        assert!(events_of_viec(&c, &item.id).is_ok(), "after the first ended, the next one is answered");
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        drop(held);
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC35 (the host's side): the new reads answer on the wire with the three keys of the spec, an old Desktop's `item.get` and `item.list` keep
    /// their keys (the read model added no field to a Việc), and a connection that is not the Desktop is refused the three reads.
    #[test]
    fn the_read_model_answers_on_the_wire_and_adds_no_field_to_the_viec() {
        let d = dir("view-wire");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        assert!(c.hello.caps.iter().any(|x| x == CAP_ITEM_VIEW));
        let item = viec_on(&c, "Wire");
        let keys = |v: &serde_json::Value| -> Vec<String> {
            let mut k: Vec<String> = v.as_object().unwrap().keys().cloned().collect();
            k.sort();
            k
        };
        let board = c.request(Command::ItemBoard(ItemList::default())).unwrap();
        let board = board.data.unwrap();
        assert_eq!(keys(&board["cards"][0]), ["cost", "item", "linked", "needsYou", "newest", "pr", "why"]);
        assert_eq!(board["cards"][0]["item"]["description"], "", "a card has no text of the Việc");
        let detail = c.request(Command::ItemDetail(ItemGet { id: item.id.clone() })).unwrap().data.unwrap();
        assert_eq!(keys(&detail), ["card", "cut", "diffTask", "gates", "plans", "prs", "runs", "tasks", "wfruns"]);
        let events = c.request(Command::ItemEvents(ItemEvents { item: item.id.clone(), limit: Some(5), before: None })).unwrap().data.unwrap();
        assert!(events["events"].as_array().is_some_and(|e| !e.is_empty() && e.iter().all(|l| l["corr"] == item.id.as_str())));
        // a Việc as an old Desktop reads it: the keys of before
        let get = c.request(Command::ItemGet(ItemGet { id: item.id.clone() })).unwrap().data.unwrap();
        assert_eq!(keys(&get["item"]), ["assignee", "blocked", "blockedReason", "createdAt", "criteria", "decidedAt", "decidedBy", "deciderId", "description", "id", "key", "labels", "parent", "priority", "repo", "repoId", "rev", "source", "status", "title", "type", "updatedAt"]);
        let list = c.request(Command::ItemList(ItemList::default())).unwrap().data.unwrap();
        assert_eq!(keys(&list["items"][0]), keys(&get["item"]));
        // a connection with only the token is read-only: the three reads are refused to it
        let info = read_host_info(&d).unwrap();
        let stream = super::super::transport::connect(&d).unwrap();
        let mut raw = Raw { stream, next: 1 };
        let hello = raw.send_json(serde_json::json!({ "cmd": "hello", "args": { "proto": 1, "token": info.token, "client": "tool", "version": "x" } }));
        assert!(hello.ok, "{hello:?}");
        for (cmd, args) in [("item.board", serde_json::json!({})), ("item.detail", serde_json::json!({ "id": item.id })), ("item.events", serde_json::json!({ "item": item.id }))] {
            let r = raw.send_json(serde_json::json!({ "cmd": cmd, "args": args }));
            assert_eq!(refusal(&r).0, ErrorCode::Forbidden, "{cmd}");
        }
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC179 (V2-5): a Việc with a typed assignee answers every key an older Desktop knew, the old text among them, plus the one new key; a Việc with none
    /// answers the keys of before, unedited. The host lists the cap, and the typed key is accepted on the wire.
    #[test]
    fn a_viec_with_a_typed_assignee_answers_the_old_keys_and_the_old_text_plus_one_key_on_the_wire() {
        let d = dir("typed-wire");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        assert!(c.hello.caps.iter().any(|x| x == CAP_ITEM_ASSIGNEE));
        let keys = |v: &serde_json::Value| -> Vec<String> {
            let mut k: Vec<String> = v.as_object().unwrap().keys().cloned().collect();
            k.sort();
            k
        };
        let old = ["assignee", "blocked", "blockedReason", "createdAt", "criteria", "decidedAt", "decidedBy", "deciderId", "description", "id", "key", "labels", "parent", "priority", "repo", "repoId", "rev", "source", "status", "title", "type", "updatedAt"];
        let _: RoleOk = c.call(Command::RoleSave(Role { id: "dev".into(), name: "Dev".into(), instruction: "You build.".into(), ..Default::default() })).unwrap();
        let limits = AgentLimits {
            runtime: "fake".into(),
            ceiling: AgentCeiling { modes: vec![RunMode::Headless], model: None, permission_modes: vec!["plan".into()], allow: vec!["Read".into()], deny: vec![] },
            budget: AgentBudget { max_seconds: Some(600), ..Default::default() },
        };
        let saved: AgentDefOk = c.call(Command::AgentDefSave(AgentDefSave { role: "dev".into(), version: 0, limits, notes: AgentNotes::default() })).unwrap();
        let _: AgentDefOk = c.call(Command::AgentDefMove(AgentDefMove { role: "dev".into(), version: saved.agent.version, to: AgentState::Available })).unwrap();
        let plain = viec_on(&c, "Plain");
        let typed = c
            .call::<ItemOk>(Command::ItemCreate(ItemCreate {
                title: "Typed".into(),
                item_type: ItemType::Task,
                description: String::new(),
                criteria: String::new(),
                status: Some(ItemStatus::Todo),
                parent: None,
                priority: None,
                labels: vec![],
                assignee: None,
                source: None,
                repo: None,
                assignee_target: Some(AssigneeRef { kind: AssigneeKind::Agent, id: "dev".into() }),
            }))
            .unwrap()
            .item;
        assert_eq!(typed.assignee.as_deref(), Some("Dev"), "the old text is the name");
        let get = |id: &str| c.request(Command::ItemGet(ItemGet { id: id.into() })).unwrap().data.unwrap()["item"].clone();
        assert_eq!(keys(&get(&plain.id)), old, "a Việc with none answers the keys of before");
        let mut with = old.iter().map(|k| k.to_string()).collect::<Vec<_>>();
        with.push("assigneeTarget".into());
        with.sort();
        let (t, list) = (get(&typed.id), c.request(Command::ItemList(ItemList::default())).unwrap().data.unwrap());
        assert_eq!(keys(&t), with);
        assert_eq!(t["assigneeTarget"], serde_json::json!({ "kind": "agent", "id": "dev", "state": "available" }));
        assert_eq!(t["assignee"], "Dev");
        assert!(list["items"].as_array().unwrap().iter().any(|i| i["id"] == typed.id.as_str() && keys(i) == with));
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC19: the fingerprint names the key that proved the connection, the same after a host restart, and is a digest of a public key.
    #[test]
    fn a_close_records_the_fingerprint_of_the_key_that_proved_the_connection() {
        use crate::host::client::Proof;
        use crate::host_proto::proof::DesktopKey;
        use sha2::{Digest, Sha256};
        let fp = |public: &str| format!("{:x}", Sha256::digest(public.as_bytes()));
        let d = dir("fp");
        let rt = running(&d, 60_000);
        let a = HostClient::connect(&d).unwrap();
        assert_eq!(a.proof, Proof::Accepted);
        let a_public = DesktopKey::load(&d, "local").unwrap().unwrap().public();
        // a Desktop with another key (a dev build's): it proves, waits, and the first accepts it
        let other_dir = dir("fp-other");
        let other = DesktopKey::ensure(&other_dir, "local").unwrap();
        let key = d.join("desktop-keys/local.key");
        std::fs::rename(&key, key.with_extension("bak")).unwrap();
        let mut b = HostClient::connect(&d).unwrap();
        std::fs::rename(key.with_extension("bak"), &key).unwrap();
        b.prove(&other);
        assert_eq!(b.proof, Proof::Waiting);
        let _: DesktopKeysOk = a.call(Command::DesktopKeyAccept(DesktopKeyRef { public_key: other.public() })).unwrap();
        let by_a = viec_closed_by(&a, "closed by A");
        let by_b = viec_closed_by(&b, "closed by B");
        assert_eq!((by_a.decided_by.as_str(), by_a.decider_id.as_str()), ("desktop", fp(&a_public).as_str()));
        assert_eq!((by_b.decided_by.as_str(), by_b.decider_id.as_str()), ("desktop", fp(&other.public()).as_str()), "B's fingerprint, not A's");
        assert_ne!(by_a.decider_id, by_b.decider_id);
        assert_eq!(by_b.decider_id.len(), 64, "a digest, not a key");
        assert!(!by_b.decider_id.contains(&other.public()) && !logged(&d).contains(&other.public()), "the key itself is in no field and no event");
        // a host that starts again over what this one left: the stored value is the same, and the same key gives the same value
        drop((a, b));
        rt.stop();
        rt.wait();
        let d2 = successor(&d, "fp2");
        for f in ["desktops.json", "desktop-keys/local.key"] {
            std::fs::create_dir_all(d2.join("desktop-keys")).unwrap();
            std::fs::copy(d.join(f), d2.join(f)).unwrap();
        }
        let _ = std::fs::remove_dir_all(&d);
        let rt = running(&d2, 60_000);
        let a2 = HostClient::connect(&d2).unwrap();
        assert_eq!(a2.call::<ItemOk>(Command::ItemGet(ItemGet { id: by_a.id.clone() })).unwrap().item.decider_id, by_a.decider_id, "kept as it was written");
        assert_eq!(viec_closed_by(&a2, "closed by A after a restart").decider_id, by_a.decider_id, "the same key, the same value");
        let _ = a2.call::<Empty>(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill }));
        rt.wait();
        let _ = std::fs::remove_dir_all(&d2);
        let _ = std::fs::remove_dir_all(&other_dir);
    }

    /// AC25 d: the one command whose meaning changes for an old Desktop: `execution.start` of a Lượt giao that a new Desktop linked to a closed
    /// Việc is refused, with an existing code, and made nothing; after a reopen it works.
    #[test]
    fn an_old_desktops_start_is_refused_for_a_luot_giao_linked_to_a_closed_viec() {
        let d = dir("roles-closed");
        let rt = running(&d, 60_000);
        let info = read_host_info(&d).unwrap();
        let stream = super::super::transport::connect(&d).unwrap();
        let mut raw = Raw { stream, next: 1 };
        let hello = raw.send_json(serde_json::json!({ "cmd": "hello", "args": { "proto": 1, "token": info.token, "client": "desktop", "version": "0.0.15" } }));
        assert!(hello.ok);
        let nonce = hello.data.unwrap()["nonce"].as_str().unwrap().to_string();
        let key = crate::host_proto::proof::DesktopKey::load(&d, "local").unwrap().unwrap();
        let proof = raw.send_json(serde_json::json!({ "cmd": "desktop.prove", "args": { "publicKey": key.public(), "signature": key.sign(&nonce), "label": "t" } }));
        assert_eq!(proof.data.unwrap()["accepted"], true);
        let ok = |raw: &mut Raw, cmd: &str, args: serde_json::Value| -> serde_json::Value {
            let r = raw.send_json(serde_json::json!({ "cmd": cmd, "args": args }));
            assert!(r.ok, "{cmd}: {:?}", r.error);
            r.data.unwrap_or_default()
        };
        let repo = d.join("r");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        std::fs::write(repo.join(".git").join("config"), "").unwrap();
        let item = ok(&mut raw, "item.create", serde_json::json!({ "title": "T", "type": "task", "status": "todo", "repo": repo.to_string_lossy() }))["item"].clone();
        let (item_id, rev) = (item["id"].as_str().unwrap().to_string(), item["rev"].as_u64().unwrap());
        let task = ok(&mut raw, "task.create", serde_json::json!({ "title": "Held", "prompt": r#"[{"event":"started"},{"event":"hang"}]"#, "cwd": d.to_string_lossy() }))["task"]["id"].as_str().unwrap().to_string();
        let _ = ok(&mut raw, "item.link", serde_json::json!({ "item": item_id, "task": task }));
        let _ = ok(&mut raw, "item.move", serde_json::json!({ "id": item_id, "to": "doing", "shownStatus": "todo", "shownRev": rev }));
        let closed = ok(&mut raw, "item.close", serde_json::json!({ "id": item_id, "shownStatus": "doing", "shownRev": rev + 1 }));
        assert_eq!(closed["item"]["status"], "done");
        // an older Desktop starts it: refused with a code it knows, and no run was made
        let refused = raw.send_json(serde_json::json!({ "cmd": "execution.start", "args": { "task": task, "runtime": "fake" } }));
        assert_eq!(refusal(&refused).0, ErrorCode::InvalidArgs);
        let got = ok(&mut raw, "task.get", serde_json::json!({ "id": task }));
        assert_eq!(got["executions"].as_array().map(|e| e.len()), Some(0), "no run was made");
        // reopened (A8), it starts
        let _ = ok(&mut raw, "item.move", serde_json::json!({ "id": item_id, "to": "todo", "shownStatus": "done", "shownRev": rev + 2 }));
        let exec = ok(&mut raw, "execution.start", serde_json::json!({ "task": task, "runtime": "fake" }));
        let _ = ok(&mut raw, "execution.cancel", serde_json::json!({ "id": exec["execution"]["id"] }));
        let _ = ok(&mut raw, "shutdown", serde_json::json!({ "mode": "kill" }));
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V1-5 (AC24, AC26, AC29, AC31 b), over a real host: `hello` lists `wfrun.item`; a `wfrun.start` that names a Việc from a connection that did
    /// not prove its key is refused `forbidden` and makes nothing; from the proven Desktop it makes the run and links its root in the one call; and
    /// the wire JSON of the old shape (no `item`) is still taken.
    #[test]
    fn a_start_that_names_a_viec_needs_a_proven_desktop_and_links_in_the_same_call() {
        let d = dir("give-wire");
        let rt = running(&d, 60_000);
        let info = read_host_info(&d).unwrap();
        let repo = d.join("r");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        std::fs::write(repo.join(".git").join("config"), "").unwrap();
        let c = HostClient::connect(&d).unwrap();
        assert!(c.hello.caps.iter().any(|x| x == CAP_WFRUN_ITEM), "the host lists the cap");
        let item = c.call::<ItemOk>(Command::ItemCreate(ItemCreate { title: "T".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: Some(ItemStatus::Todo), parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: Some(repo.to_string_lossy().into()), assignee_target: None })).unwrap().item;
        let _: RoleOk = c.call(Command::RoleSave(Role { id: "dev".into(), name: "Dev".into(), instruction: "You build.".into(), ..Default::default() })).unwrap();
        let stage = Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "S".into(), arrangement: Arrangement::Sequence, mode: StageMode::Manual, steps: vec![WorkflowStep { retry: None, id: "a".into(), role: "dev".into(), task: "by hand".into() }], fix_loop: None, gate: String::new(), push: false };
        let _: WorkflowOk = c.call(Command::WorkflowSave(Workflow { id: "wf-w".into(), name: "W".into(), description: String::new(), stages: vec![stage], builtin: None })).unwrap();
        let start = |item: Option<&str>| WfRunStart { workflow: "wf-w".into(), task: "t".into(), ticket: "VIEC-1".into(), cwd: repo.to_string_lossy().into(), runtime: Some("fake".into()), item: item.map(String::from), ..Default::default() };
        let tasks_before = c.call::<TaskListOk>(Command::TaskList(TaskList::default())).unwrap().tasks.len();
        // said `desktop`, never proved
        let (mut raw, hello) = Raw::open(&d, "desktop", &info.token);
        assert!(hello.ok, "{hello:?}");
        let r = raw.send(Command::WfRunStart(start(Some(&item.id))));
        assert_eq!(refusal(&r).0, ErrorCode::Forbidden, "{r:?}");
        let r = raw.send(Command::WfRunStart(start(None)));
        assert_eq!(refusal(&r).0, ErrorCode::Forbidden, "the start with no id was the Desktop's too");
        assert_eq!(c.call::<TaskListOk>(Command::TaskList(TaskList::default())).unwrap().tasks.len(), tasks_before, "nothing was made");
        // the proven Desktop: one call
        let run = c.call::<WfRunOk>(Command::WfRunStart(start(Some(&item.id)))).unwrap().run;
        let again = c.call::<ItemOk>(Command::ItemLink(ItemLink { item: item.id.clone(), task: run.task_id.clone() }));
        assert!(matches!(again, Err(crate::host::client::ClientError::Failed(e)) if e.code == ErrorCode::Exists), "the root is linked already");
        let seen = c.call::<ItemOk>(Command::ItemGet(ItemGet { id: item.id.clone() })).unwrap().item;
        assert_eq!((seen.status, seen.rev), (item.status, item.rev), "the Việc is as it was");
        // the JSON an older Desktop sends (no `item`): taken from the proven connection, refused for the proof from this one
        let old = raw.send_json(serde_json::json!({ "cmd": "wfrun.start", "args": { "workflow": "wf-w", "task": "t", "cwd": repo.to_string_lossy() } }));
        assert_eq!(refusal(&old).0, ErrorCode::Forbidden, "refused for the proof, not for its shape: {old:?}");
        let plain = c.call::<WfRunOk>(Command::WfRunStart(start(None))).unwrap().run;
        let _ = c.call::<WfRunOk>(Command::WfRunCancel(IdRef { id: plain.id }));
        let _ = c.call::<WfRunOk>(Command::WfRunCancel(IdRef { id: run.id }));
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V1-8 (AC2, AC3, AC4, AC5): over a real host the proven Desktop lists, saves, is refused a bad rule and an approval on a stale hash (each
    /// `InvalidArgs`, the rule unchanged); the five commands are refused to a token-only connection, an unproven Desktop and a hook by
    /// `a_connection_with_only_the_token_is_refused_every_desktop_command_and_the_host_is_unchanged`, which lists them.
    #[test]
    fn the_proven_desktop_manages_column_rules_over_a_real_host() {
        let d = dir("column-rules-wire");
        let rt = running(&d, 60_000);
        let repo = d.join("r");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        std::fs::write(repo.join(".git").join("config"), "").unwrap();
        let c = HostClient::connect(&d).unwrap();
        assert!(c.hello.caps.iter().any(|x| x == CAP_COLUMN_RULES), "the host lists the cap");
        let _: RoleOk = c.call(Command::RoleSave(Role { id: "dev".into(), name: "Dev".into(), instruction: "You build.".into(), ..Default::default() })).unwrap();
        let stage = Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "S".into(), arrangement: Arrangement::Sequence, mode: StageMode::Manual, steps: vec![WorkflowStep { retry: None, id: "a".into(), role: "dev".into(), task: "by hand".into() }], fix_loop: None, gate: String::new(), push: false };
        let _: WorkflowOk = c.call(Command::WorkflowSave(Workflow { id: "wf-w".into(), name: "W".into(), description: String::new(), stages: vec![stage], builtin: None })).unwrap();
        let rule = |status: ItemStatus| ColumnRule {
            id: String::new(),
            repo: repo.to_string_lossy().into(),
            status,
            workflow: "wf-w".into(),
            prompt: "Fix the ticket".into(),
            rule: MonitorRule { per_hour: 2, permissions: Some(PermissionsArg { mode: Some("plan".into()), ..Default::default() }), limits: Some(LimitsArg { max_seconds: Some(600), ..Default::default() }), model: None, effort: None },
            state: String::new(),
            approval_hash: String::new(),
            void: None,
            approved_at: None,
            refused: None,
            created_at: String::new(),
        };
        assert!(c.call::<ColumnRulesOk>(Command::ColumnRuleList(ColumnRuleList::default())).unwrap().rules.is_empty());
        let saved = c.call::<ColumnRuleOk>(Command::ColumnRuleSave(rule(ItemStatus::Doing))).unwrap().rule;
        assert!(saved.id.starts_with("cr-") && saved.approval_hash.len() == 64, "{saved:?}");
        assert_eq!((saved.state.as_str(), saved.status, saved.prompt.as_str()), ("waiting", ItemStatus::Doing, "Fix the ticket"));
        let listed = c.call::<ColumnRulesOk>(Command::ColumnRuleList(ColumnRuleList { repo: Some(saved.repo.clone()) })).unwrap().rules;
        assert_eq!(listed, vec![saved.clone()]);
        assert!(c.call::<ColumnRulesOk>(Command::ColumnRuleList(ColumnRuleList { repo: Some("/none".into()) })).unwrap().rules.is_empty());
        assert_eq!(code_of(c.call::<ColumnRuleOk>(Command::ColumnRuleSave(rule(ItemStatus::Done)))), ErrorCode::InvalidArgs, "no rule on Xong");
        assert_eq!(code_of(c.call::<ColumnRuleOk>(Command::ColumnRuleSave(rule(ItemStatus::Doing)))), ErrorCode::InvalidArgs, "a second rule for the place");
        let stale = Command::ColumnRuleApprove(ColumnRuleApprove { id: saved.id.clone(), approval_hash: "not-the-hash".into() });
        assert_eq!(code_of(c.call::<ColumnRuleOk>(stale)), ErrorCode::InvalidArgs);
        assert_eq!(code_of(c.call::<ColumnRuleOk>(Command::ColumnRuleApprove(ColumnRuleApprove { id: "cr-none".into(), approval_hash: "h".into() }))), ErrorCode::NotFound);
        assert_eq!(c.call::<ColumnRulesOk>(Command::ColumnRuleList(ColumnRuleList::default())).unwrap().rules, vec![saved], "a refusal changed nothing");
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
    }

    /// AC23c: a new host over a folder an older release left (its `desktops.json`, `desktop-keys/local.key`, `host.db`) takes that Desktop as
    /// the Desktop at once: no step, no file format changed.
    #[test]
    fn a_new_host_over_the_folder_an_older_release_left_accepts_its_desktop_at_once() {
        use crate::host::client::Proof;
        let d = dir("roles-upd");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        assert_eq!(c.proof, Proof::Accepted);
        let _: TaskOk = c.call(Command::TaskCreate(NewTask { title: "kept".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None })).unwrap();
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        drop(c);
        rt.wait();
        // the files an older release writes are these three, byte for byte what the host just left
        for f in ["desktops.json", "desktop-keys/local.key", "host.db"] {
            assert!(d.join(f).exists(), "{f}");
        }
        // a folder the older release left: a fresh one holding those files and nothing else (on Windows a host that ended in this process may still
        // hold its pipe or database, so the same folder is not started twice; a real host is another process)
        let d2 = std::env::temp_dir().join(format!("ikh-roles-upd2-{}", std::process::id() % 100000));
        let _ = std::fs::remove_dir_all(&d2);
        std::fs::create_dir_all(d2.join("desktop-keys")).unwrap();
        for f in ["desktops.json", "desktop-keys/local.key", "host.db", "host.db-wal", "host.db-shm"] {
            if d.join(f).exists() {
                std::fs::copy(d.join(f), d2.join(f)).unwrap();
            }
        }
        let rt = running(&d2, 60_000);
        let c = HostClient::connect(&d2).unwrap();
        assert_eq!(c.proof, Proof::Accepted, "the same key, the same list");
        assert_eq!(c.call::<TaskListOk>(Command::TaskList(TaskList::default())).unwrap().tasks.len(), 1, "the database is read as before");
        spawn(&c, "upd-1", sleeper());
        let _: Empty = c.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_dir_all(&d2);
    }

    /// AC23b: a Desktop that cannot prove itself to its own host (a damaged key, a key the list does not hold) is read-only: the host stays,
    /// `ensure_host` hands back the client, and the cause is in its proof.
    #[test]
    fn a_desktop_with_a_damaged_key_or_one_the_host_does_not_hold_is_read_only_and_the_host_stays() {
        use crate::host::client::{ensure_host, Proof};
        let d = dir("roles-lost");
        let rt = running(&d, 60_000);
        let first = HostClient::connect(&d).unwrap();
        assert_eq!(first.proof, Proof::Accepted);
        let key = d.join("desktop-keys/local.key");
        let saved = std::fs::read(&key).unwrap();
        std::fs::write(&key, b"not a key").unwrap();
        let exe = std::path::Path::new("/nonexistent/iketerm");
        let broken = ensure_host(&d, exe).unwrap();
        assert!(matches!(broken.proof, Proof::Failed(_)), "{:?}", broken.proof);
        assert!(broken.call::<SpawnOk>(Command::Spawn(spawn_args("lost-1", &sleeper()))).is_err(), "read-only");
        assert!(broken.call::<ListOk>(Command::List(Empty {})).is_ok());
        // a key the host's list does not hold: another Desktop is first in it
        let other_dir = dir("roles-lost2");
        std::fs::write(&key, &saved).unwrap();
        std::fs::remove_file(d.join("desktops.json")).unwrap();
        let _ = std::fs::remove_dir_all(&other_dir);
        let stranger = crate::host_proto::proof::DesktopKey::ensure(&other_dir, "x").unwrap();
        std::fs::rename(&key, key.with_extension("bak")).unwrap();
        let mut me = HostClient::connect(&d).unwrap();
        std::fs::rename(key.with_extension("bak"), &key).unwrap();
        me.prove(&stranger);
        assert_eq!(me.proof, Proof::Accepted, "an empty list takes the first (A1.3, as before)");
        let waiting = HostClient::connect(&d).unwrap();
        assert!(matches!(waiting.proof, Proof::Waiting), "{:?}", waiting.proof);
        assert!(waiting.call::<SpawnOk>(Command::Spawn(spawn_args("lost-2", &sleeper()))).is_err());
        assert!(HostClient::connect(&d).is_ok(), "the host is still there, and nothing started a second one");
        let _: Empty = me.call(Command::Shutdown(Shutdown { mode: ShutdownMode::Kill })).unwrap();
        rt.wait();
        let _ = std::fs::remove_dir_all(&other_dir);
    }

    /// V3-6 (AC167, AC168): a headless run of `claude`, here a script in its place, is recorded from the lines it prints, and an
    /// interactive one leaves no file.
    #[cfg(unix)]
    #[test]
    fn a_headless_run_of_the_claude_adapter_is_recorded_and_an_interactive_one_is_not() {
        use super::super::eventlog::EventLog;
        use super::super::store::Store;
        use super::super::tasks::Tasks;
        use std::os::unix::fs::PermissionsExt;
        let d = dir("record-real");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("sandbox.json"), r#"{"off":true,"domains":[]}"#).unwrap();
        let script = d.join("fake-claude.sh");
        let lines = [
            r#"{"type":"system","subtype":"init","session_id":"s-1"}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"pong from the stand-in"},{"type":"tool_use","id":"toolu_1","name":"Bash","input":{"command":"ls"}}]}}"#,
            r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_1","content":"a.txt"}]}}"#,
            r#"{"type":"result","subtype":"success","is_error":false,"result":"done","num_turns":1,"total_cost_usd":0.01,"session_id":"s-1","permission_denials":[]}"#,
        ];
        std::fs::write(&script, format!("#!/bin/sh\nprintf '%s\\n' '{}'\n", lines.join("' '"))).unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        let host = Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES));
        let log = EventLog::open(&d.join("events"), std::process::id()).unwrap();
        let mut registry = Registry::new();
        registry.register(Arc::new(ClaudeAdapter::with_launcher(Launcher { program: script.clone(), lead: vec![] }, None).with_sessions(host.clone(), Some(d.clone()), Some("/bin/iketerm".into()))));
        let tasks = Tasks::with_registry(Store::open(&d).unwrap(), log.clone(), host.clone(), registry);
        tasks.records_token("the-token-of-a-test-host");
        let rig = rig_serving(d.clone(), host.clone(), log, tasks);
        let c = rig.desktop();
        let made: TaskOk = c.call(Command::TaskCreate(NewTask { title: "T".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None })).unwrap();
        let start = ExecutionStart { task: made.task.id.clone(), runtime: Some("claude".into()), ..Default::default() };
        let run = c.call::<ExecutionOk>(Command::ExecutionStart(start)).unwrap().execution;
        let read = |id: &str| c.call::<TranscriptOk>(Command::TranscriptGet(TranscriptGet { execution: id.into(), after: None })).unwrap();
        wait_until(30, "the record of the run", || read(&run.id).state == TranscriptState::Kept);
        let entries = read(&run.id).entries;
        assert_eq!(entries.iter().map(|e| e.kind).collect::<Vec<_>>(), [TranscriptKind::Text, TranscriptKind::Call, TranscriptKind::Result, TranscriptKind::End]);
        assert_eq!((entries[0].text.as_deref(), entries[1].tool.as_deref(), entries[2].text.as_deref()), (Some("pong from the stand-in"), Some("Bash"), Some("a.txt")));
        assert_eq!(entries[3].outcome.as_deref(), Some("succeeded"));
        let files = || std::fs::read_dir(d.join("transcripts")).unwrap().count();
        let before = files();
        let start = ExecutionStart { task: made.task.id, runtime: Some("claude".into()), mode: Some(RunMode::Interactive), session: Some("rec-1".into()), cols: Some(80), rows: Some(24), argv: vec!["claude".into()], ..Default::default() };
        let run = c.call::<ExecutionOk>(Command::ExecutionStart(start)).unwrap().execution;
        wait_until(30, "the end of the interactive run", || !host.is_running("rec-1"));
        assert_eq!(read(&run.id).reason, Some(TranscriptReason::NotHeadless));
        assert_eq!(files(), before);
        drop(c);
        host.stop_all(Duration::from_secs(5));
        rig.end();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC16c, AC16d: an interactive run started through the real `Host::spawn` and `Session::launch` has the credential and the folder in the
    /// environment of its child (and a request's own values of them are not what it gets); a headless run has neither.
    #[cfg(unix)]
    #[test]
    fn an_interactive_run_through_the_real_launch_has_the_credential_in_its_child_and_a_headless_one_has_neither() {
        use std::os::unix::fs::PermissionsExt;
        let d = dir("roles-real");
        std::fs::create_dir_all(&d).unwrap();
        let (seen, seen_headless) = (d.join("seen-interactive.txt"), d.join("seen-headless.txt"));
        let script = d.join("fake-claude.sh");
        // prints its environment where the test says (the allowlist keeps a variable of the test out of the child), then stays or ends
        std::fs::write(&script, format!("#!/bin/sh\nif [ \"$1\" = \"-p\" ]; then env > '{}'; exit 0; fi\nenv > '{}'\nsleep 30\n", seen_headless.display(), seen.display())).unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        let host = Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES));
        let rig = rig_over(d.clone(), host.clone(), host.clone(), Launcher { program: script.clone(), lead: vec![] });
        let c = rig.desktop();
        let forged = [("IKETERM_HOOK_CREDENTIAL".to_string(), "FORGED".to_string()), ("IKETERM_HOST_DIR".to_string(), "/forged".to_string())];
        let made: TaskOk = c.call(Command::TaskCreate(NewTask { title: "T".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None })).unwrap();
        let mut start = ExecutionStart {
            task: made.task.id.clone(),
            runtime: Some("claude".into()),
            mode: Some(RunMode::Interactive),
            session: Some("real-1".into()),
            cols: Some(80),
            rows: Some(24),
            argv: vec!["claude".into()],
            cwd: Some(d.to_string_lossy().into()),
            ..Default::default()
        };
        start.env = forged.iter().cloned().collect();
        let e = c.call::<ExecutionOk>(Command::ExecutionStart(start)).unwrap().execution;
        wait_until(20, "the child to print its environment", || std::fs::read_to_string(&seen).is_ok_and(|t| t.contains("IKETERM_HOST_DIR=")));
        let env = std::fs::read_to_string(&seen).unwrap();
        let value = |name: &str| env.lines().find_map(|l| l.strip_prefix(&format!("{name}="))).map(String::from);
        let cred = value("IKETERM_HOOK_CREDENTIAL").expect("the credential survived the allowlist and the empty environment");
        assert!(cred.len() >= 32 && cred != "FORGED", "the host's own value, not the request's: {cred}");
        assert_eq!(value("IKETERM_HOST_DIR").as_deref(), Some(d.to_string_lossy().as_ref()));
        assert!(Raw::open(&d, "hook", &cred).1.ok, "and it is the one the host knows");
        // nothing the host tells holds a value of the child's environment
        let said = [format!("{:?}", c.hello), serde_json::to_string(&c.call::<ListOk>(Command::List(Empty {})).unwrap()).unwrap(), serde_json::to_string(&c.call::<TaskWithExecutions>(Command::TaskGet(IdRef { id: e.task_id.clone() })).unwrap()).unwrap(), logged(&d)];
        assert!(said.iter().all(|t| !t.contains(&cred)));
        let _: Empty = c.call(Command::ExecutionCancel(IdRef { id: e.id.clone() })).unwrap();
        // a headless run
        let made: TaskOk = c.call(Command::TaskCreate(NewTask { title: "H".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None })).unwrap();
        let mut start = ExecutionStart { task: made.task.id, runtime: Some("claude".into()), ..Default::default() };
        start.env = forged.iter().cloned().collect();
        let _ = c.call::<ExecutionOk>(Command::ExecutionStart(start)).unwrap();
        wait_until(20, "the headless child to print its environment", || std::fs::read_to_string(&seen_headless).is_ok_and(|t| t.contains("PATH=")));
        let headless = std::fs::read_to_string(&seen_headless).unwrap();
        assert!(!headless.contains("IKETERM_HOOK_CREDENTIAL") && !headless.contains("IKETERM_HOST_DIR") && !headless.contains("FORGED"), "{headless}");
        drop(c);
        host.stop_all(Duration::from_secs(5));
        rig.end();
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    fn said(summary: &str) -> String {
        serde_json::json!([{ "event": "started" }, { "event": "finished", "outcome": "succeeded", "result": serde_json::json!({ "summary": summary, "findings": [], "trace": {} }).to_string() }]).to_string()
    }

    #[cfg(unix)]
    fn start_push_run(tasks: &super::super::tasks::Tasks, repo: &crate::git::review::tests::Repo) -> WorkflowRun {
        let stage = Stage {
            condition: None,
            checks: Default::default(),
            id: "s1".into(),
            name: "Stage s1".into(),
            arrangement: Arrangement::Sequence,
            mode: StageMode::Auto,
            steps: vec![WorkflowStep { retry: None, id: "a".into(), role: "dev".into(), task: said("Built it") }],
            fix_loop: None,
            gate: String::new(),
            push: true,
        };
        tasks.workflow_save(&Workflow { id: "wf-push".into(), name: "Ship".into(), description: String::new(), stages: vec![stage], builtin: None }).unwrap();
        let a = WfRunStart { workflow: "wf-push".into(), task: "Fix the login".into(), ticket: "IKE-9".into(), cwd: repo.work.clone(), runtime: Some("fake".into()), ..Default::default() };
        tasks.wfrun_start(&a, CLIENT_DESKTOP).unwrap()
    }

    #[cfg(unix)]
    /// The next `gate.created` this client is pushed (what else comes is dropped), and how many terminal outputs came meanwhile.
    fn next_gate(c: &HostClient) -> (Gate, Task, usize) {
        let end = Instant::now() + Duration::from_secs(60);
        let mut outputs = 0;
        while Instant::now() < end {
            match c.recv_event(Duration::from_millis(100)) {
                Ok(Event::TaskEvent { kind, gate: Some(g), task, .. }) if kind == "gate.created" => return (*g, *task, outputs),
                Ok(Event::Output { .. }) => outputs += 1,
                _ => {}
            }
        }
        panic!("no gate was pushed");
    }

    /// IKE-277 (AC5, 8.2): what is pushed has the role of its pull twin. A push gate's text (title, body, commits) goes to the Desktop only;
    /// a connection that has the token and nothing more is pushed the gate without it, and a Desktop whose key is removed is that connection
    /// from the removal, with no command of its own: its next gate push has no push part and no terminal output reaches it any more.
    #[cfg(unix)]
    #[test]
    fn a_push_gates_text_is_pushed_to_the_desktop_only_and_a_removed_desktop_is_cut_off_with_no_command_of_its_own() {
        use crate::git::review::tests::{run, Repo};
        use crate::host::client::Proof;
        use crate::host_proto::proof::DesktopKey;
        let repo = Repo::new("wsr");
        repo.stub_gh();
        let d = repo.data.clone();
        DesktopKey::ensure(&d, "local").unwrap();
        crate::host::runtime::claude::sandbox::allow_unfenced_for_tests(&d);
        let p = repo.path();
        run(p, &["checkout", "-q", "-b", "fix/x"]);
        std::fs::write(p.join("a.txt"), "one\ntwo\n").unwrap();
        run(p, &["commit", "-q", "-am", "two"]);
        std::fs::write(p.join("c.txt"), "new\n").unwrap();
        let host = Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES));
        let log = super::super::eventlog::EventLog::open(&d.join("events"), 1).unwrap();
        let tasks = super::super::tasks::Tasks::new(super::super::store::Store::open(&d).unwrap(), log.clone(), host.clone());
        tasks.role_save(&Role { id: "dev".into(), name: "Dev".into(), instruction: "You build.".into(), ..Default::default() }).unwrap();
        let rig = rig_serving(d.clone(), host.clone(), log, tasks.clone());
        // the Desktop (the first key), a second Desktop that waits and is then accepted, and a connection that has the token and nothing more
        let first = rig.desktop();
        let other_dir = dir("wsr-key");
        let other = DesktopKey::ensure(&other_dir, "local").unwrap();
        let key = d.join("desktop-keys/local.key");
        std::fs::rename(&key, key.with_extension("bak")).unwrap();
        let mut second = HostClient::connect(&d).unwrap();
        std::fs::rename(key.with_extension("bak"), &key).unwrap();
        second.prove(&other);
        assert_eq!(second.proof, Proof::Waiting);
        let reader = HostClient::connect_as(&d, Duration::from_secs(5), "x").unwrap();
        for c in [&first, &second, &reader] {
            let _: Empty = c.call(Command::TaskWatch(Empty {})).unwrap();
        }
        let _: DesktopKeysOk = first.call(Command::DesktopKeyAccept(DesktopKeyRef { public_key: other.public() })).unwrap();
        assert!(second.call::<ListOk>(Command::List(Empty {})).is_ok(), "its next command is the one that lets it in");
        // a gate with a push part exists: the Desktops are pushed it whole, the token holder without its text
        let run1 = start_push_run(&tasks, &repo);
        let (whole, _, _) = next_gate(&first);
        assert!(whole.push.as_ref().is_some_and(|x| x.branch == "fix/x"), "{whole:?}");
        let (accepted, _, _) = next_gate(&second);
        assert_eq!(accepted.push, whole.push, "a Desktop accepted while connected is pushed the text");
        let (cut, task, _) = next_gate(&reader);
        assert!(cut.push.is_none() && cut.id == whole.id && cut.kind == GateKind::Stage, "the gate comes, its text does not: {cut:?}");
        assert!(task.prompt.is_empty(), "and no prompt");
        // terminal output reaches the Desktop that attached
        spawn(&second, "wsr-t", ticker());
        let _ = attach(&second, "wsr-t", 0);
        output_until(&second, "wsr-t", "tick");
        // the first Desktop removes its key. Nothing is sent by `second` from here on until the checks are done.
        let _: DesktopKeysOk = first.call(Command::DesktopKeyRemove(DesktopKeyRef { public_key: other.public() })).unwrap();
        // what was already on its way is let through; after that, none
        let settle = Instant::now() + Duration::from_millis(800);
        while Instant::now() < settle {
            let _ = second.recv_event(Duration::from_millis(50));
        }
        let _ = tasks.wfrun_cancel(&run1.id);
        let _run2 = start_push_run(&tasks, &repo);
        let (again, _, outputs) = next_gate(&second);
        assert!(again.push.is_none(), "a removed Desktop is pushed no text, with no command of its own: {again:?}");
        assert_eq!(outputs, 0, "no terminal output reaches it after the removal (a ticker prints five times a second)");
        // the Desktop that kept its key is pushed the whole gate
        let (kept, _, _) = next_gate(&first);
        assert!(kept.push.is_some() && kept.id == again.id && kept.id != whole.id, "the Desktop that kept its key is pushed the same new gate whole: {kept:?}");
        // and it is read-only now: it reads, and its terminal commands are refused
        assert!(second.call::<ListOk>(Command::List(Empty {})).is_ok());
        assert!(matches!(second.call::<SpawnOk>(Command::Spawn(spawn_args("wsr-2", &sleeper()))), Err(ClientError::Failed(e)) if e.code == ErrorCode::Forbidden));
        drop((first, second, reader));
        host.stop_all(Duration::from_secs(5));
        rig.end();
        let _ = std::fs::remove_dir_all(&other_dir);
        let _ = std::fs::remove_dir_all(&repo.root);
    }

    /// AC16f: a hello of another protocol that shows the host's token ends an idle host, and not one that has a monitor on (nothing else runs).
    #[cfg(unix)]
    #[test]
    fn a_hello_of_another_protocol_does_not_end_a_host_that_has_a_monitor_on_and_nothing_else_running() {
        let d = dir("proto-mon");
        let host = Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES));
        let log = super::super::eventlog::EventLog::open(&d.join("events"), 1).unwrap();
        std::fs::create_dir_all(&d).unwrap();
        let tasks = super::super::tasks::Tasks::new(super::super::store::Store::open(&d).unwrap(), log.clone(), host.clone());
        tasks.role_save(&Role { id: "qa".into(), name: "QA".into(), instruction: "You test.".into(), ..Default::default() }).unwrap();
        let stage = Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "s1".into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, steps: vec![WorkflowStep { retry: None, id: "a".into(), role: "qa".into(), task: said("x") }], fix_loop: None, gate: String::new(), push: false };
        tasks.workflow_save(&Workflow { id: "wf-fix".into(), name: "Fix".into(), description: String::new(), stages: vec![stage], builtin: None }).unwrap();
        let rig = rig_serving(d.clone(), host, log, tasks.clone());
        let monitor = HostMonitor {
            name: "Echo".into(),
            repo: d.to_string_lossy().into(),
            on: true,
            every_sec: 3600,
            kind: "custom".into(),
            tool: "shell".into(),
            requests: vec![MonitorRequest { argv: vec!["sh".into(), "-c".into(), "echo '[]'".into()], ..Default::default() }],
            workflow: "wf-fix".into(),
            prompt: "{{events}}".into(),
            ..Default::default()
        };
        let saved = tasks.monitor_save(&monitor, CLIENT_DESKTOP).unwrap();
        assert!(rig.server.phone_running(), "a monitor that is on keeps the host");
        let token = host_token(&d);
        let (_, r) = Raw::open_proto(&d, "desktop", &token, PROTO + 1);
        assert_eq!(refusal(&r).0, ErrorCode::ProtoMismatch);
        std::thread::sleep(Duration::from_millis(400));
        assert!(rig.server.shutdown.lock().unwrap().is_none(), "no session, no run, but a monitor: the host stays");
        // the same hello, with the monitor off: it ends (what the existing test says of an idle host), so the test above is not vacuous
        tasks.monitor_delete(&saved.id, CLIENT_DESKTOP).unwrap();
        assert!(!rig.server.phone_running());
        let (_, r) = Raw::open_proto(&d, "desktop", &token, PROTO + 1);
        assert_eq!(refusal(&r).0, ErrorCode::ProtoMismatch);
        wait_until(5, "the idle host to be told to end", || rig.server.shutdown.lock().unwrap().is_some());
        rig.end();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A host on a socket over `tasks` whose key store is the stand-in `keys`; the Desktop proves its key on a raw connection, as an older release did.
    fn raw_desktop_over_a_stand_in_key_store(name: &str, keys: &Arc<crate::host::audit::MemKeys>) -> (Rig, Arc<super::super::tasks::Tasks>, Raw) {
        use super::super::eventlog::EventLog;
        use super::super::store::Store;
        let d = dir(name);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("sandbox.json"), r#"{"off":true,"domains":[]}"#).unwrap();
        let host = Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES));
        let log = EventLog::open(&d.join("events"), std::process::id()).unwrap();
        let tasks = super::super::tasks::Tasks::new(Store::open(&d).unwrap(), log.clone(), host.clone());
        tasks.audit_source_for_tests(crate::host::audit::KeySource::Mem(keys.clone()));
        let rig = rig_serving(d.clone(), host, log, tasks.clone());
        let (mut raw, hello) = Raw::open(&d, "desktop", &host_token(&d));
        let nonce = hello.data.unwrap()["nonce"].as_str().unwrap().to_string();
        let key = crate::host_proto::proof::DesktopKey::load(&d, "local").unwrap().unwrap();
        let proof = raw.send_json(serde_json::json!({ "cmd": "desktop.prove", "args": { "publicKey": key.public(), "signature": key.sign(&nonce), "label": "old" } }));
        assert_eq!(proof.data.unwrap()["accepted"], true);
        (rig, tasks, raw)
    }

    fn held_gate(tasks: &super::super::tasks::Tasks, d: &std::path::Path) -> String {
        let t = tasks.create(&NewTask { title: "Held".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
        super::super::store::Store::open(d).unwrap().gate_ensure(&t.id, GateKind::BeforeRun, None).unwrap().0.id
    }

    /// AC30 (IKE-306), the locked half: with a usable key an old Desktop's gate approval works (the test above); with a locked key store it is
    /// refused with the existing code `forbidden` and the fixed text, and a rejection is still written, unchained.
    #[test]
    fn an_old_desktops_gate_approval_is_refused_with_the_existing_code_while_the_key_store_is_locked_and_a_no_is_written() {
        let keys = crate::host::audit::MemKeys::new();
        keys.answer(crate::host::audit::KeyMode::Locked);
        let (rig, tasks, mut raw) = raw_desktop_over_a_stand_in_key_store("roles-old-lock", &keys);
        let d = rig.d.clone();
        let (yes, no) = (held_gate(&tasks, &d), held_gate(&tasks, &d));
        let refused = raw.send_json(serde_json::json!({ "cmd": "gate.decide", "args": { "id": yes, "approve": true } }));
        let (code, message) = refusal(&refused);
        assert_eq!(code, ErrorCode::Forbidden);
        let locked_vi = "Keychain đang khóa nên chưa ghi được dấu vết; quyết định này bị từ chối. Mở khóa máy Mac rồi bấm Thử lại trong Cài đặt.";
        let locked_en = "The Keychain is locked, so the decision cannot be recorded and is refused. Unlock the Mac, then press Thử lại in Settings.";
        assert!(message == locked_vi || message == locked_en, "{message}");
        assert_eq!(super::super::store::Store::open(&d).unwrap().gate_get(&yes).unwrap().unwrap().state, GateState::Pending, "nothing is approved");
        let said_no = raw.send_json(serde_json::json!({ "cmd": "gate.decide", "args": { "id": no, "approve": false } }));
        assert!(said_no.ok, "{said_no:?}");
        let rows: Vec<(String, i64, Option<String>)> = rusqlite::Connection::open(d.join("host.db"))
            .unwrap()
            .prepare("SELECT kind, keyed, key_id FROM audit_log ORDER BY num")
            .unwrap()
            .query_map([], |x| Ok((x.get(0)?, x.get(1)?, x.get(2)?)))
            .unwrap()
            .map(|x| x.unwrap())
            .collect();
        assert_eq!(rows, vec![("gate.decided".to_string(), 0, None)], "one unchained row, for the no");
        rig.end();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V2-1 (AC24, IKE-336): the answers of the Role and the workflow commands over a proven Desktop connection are the ones that were stored before
    /// the definition existed, byte for byte as JSON, with no record anywhere; and the new commands answer over the same connection.
    #[test]
    fn the_role_and_workflow_commands_answer_as_they_did_before_agent_definitions_and_the_new_commands_work_over_the_wire() {
        use serde_json::json;
        let keys = crate::host::audit::MemKeys::new();
        let (rig, tasks, mut raw) = raw_desktop_over_a_stand_in_key_store("a24-wire", &keys);
        let ok = |r: Response| -> serde_json::Value { assert!(r.ok, "{r:?}"); r.data.unwrap_or(json!({})) };
        let role = json!({ "avoidMcp": [], "done": "", "id": "dev", "inputs": "", "instruction": "You build.", "keys": [], "mcp": [], "name": "Dev", "outputs": "", "summary": "" });
        assert_eq!(ok(raw.send_json(json!({ "cmd": "role.list", "args": {} }))), json!({ "roles": [] }));
        assert_eq!(ok(raw.send_json(json!({ "cmd": "role.save", "args": { "id": "dev", "name": "Dev", "instruction": "You build." } }))), json!({ "role": role }));
        assert_eq!(ok(raw.send_json(json!({ "cmd": "role.list", "args": {} }))), json!({ "roles": [role] }));
        let wf = json!({ "description": "", "id": "wf-w", "name": "W", "stages": [{ "arrangement": "sequence", "fixLoop": null, "gate": "", "id": "s1", "mode": "manual", "name": "S", "steps": [{ "id": "a", "role": "dev", "task": "by hand" }] }] });
        let saved = raw.send_json(json!({ "cmd": "workflow.save", "args": { "id": "wf-w", "name": "W", "stages": [{ "id": "s1", "name": "S", "arrangement": "sequence", "mode": "manual", "steps": [{ "id": "a", "role": "dev", "task": "by hand" }] }] } }));
        assert_eq!(ok(saved), json!({ "workflow": wf }));
        assert_eq!(ok(raw.send_json(json!({ "cmd": "workflow.list", "args": {} }))), json!({ "workflows": [{ "builtin": false, "description": "", "id": "wf-w", "name": "W", "stages": 1, "steps": 1 }] }));
        assert_eq!(ok(raw.send_json(json!({ "cmd": "workflow.get", "args": { "id": "wf-w" } }))), json!({ "workflow": wf }));
        assert_eq!(ok(raw.send_json(json!({ "cmd": "task.list", "args": {} }))), json!({ "tasks": [] }));
        assert_eq!(ok(raw.send_json(json!({ "cmd": "task.watch", "args": {} }))), json!({}), "task.watch answers as it did");
        // a Role no workflow uses is deleted as before: the answer is `{}`, and the list holds the Role that stays
        let solo = json!({ "avoidMcp": [], "done": "", "id": "solo", "inputs": "", "instruction": "x", "keys": [], "mcp": [], "name": "Solo", "outputs": "", "summary": "" });
        assert_eq!(ok(raw.send_json(json!({ "cmd": "role.save", "args": { "id": "solo", "name": "Solo", "instruction": "x" } }))), json!({ "role": solo }));
        assert_eq!(ok(raw.send_json(json!({ "cmd": "role.delete", "args": { "id": "solo" } }))), json!({}));
        assert_eq!(ok(raw.send_json(json!({ "cmd": "role.list", "args": {} }))), json!({ "roles": [role] }));
        assert!(!raw.send_json(json!({ "cmd": "role.delete", "args": { "id": "dev" } })).ok, "a Role a workflow uses stays");
        assert_eq!(ok(raw.send_json(json!({ "cmd": "workflow.delete", "args": { "id": "wf-w" } }))), json!({}));
        let store = super::super::store::Store::open(&rig.d).unwrap();
        assert!(store.agent_def_list().unwrap().is_empty(), "no record was made by any of it");
        assert!(store.audit_rows().unwrap().iter().all(|x| !x.kind.starts_with("agent_def")), "no row of the family");
        // the hello of a new connection: the same fields as before, the old capabilities all there and the new one once, the protocol number the same
        let d = rig.d.clone();
        let (_second, hello) = Raw::open(&d, "desktop", &host_token(&d));
        let hello = hello.data.unwrap();
        let mut fields: Vec<&str> = hello.as_object().unwrap().keys().map(String::as_str).collect();
        fields.sort();
        assert_eq!(fields, ["caps", "hostUid", "hostVersion", "nonce", "os", "pid", "proto", "runtimes", "sessions"]);
        assert_eq!(hello["proto"], 1);
        let caps: Vec<&str> = hello["caps"].as_array().unwrap().iter().filter_map(|c| c.as_str()).collect();
        assert_eq!(caps.iter().filter(|c| **c == "agent_defs").count(), 1);
        for old in ["tasks", "roles", "workflows", "work_items", "audit", "column_rules", "automatic.stop"] {
            assert!(caps.contains(&old), "{old}");
        }
        // the new commands: list and save and move answer (an unknown key is a decode refusal, tested in host_proto)
        let listed = ok(raw.send_json(json!({ "cmd": "agent_def.list", "args": {} })));
        assert_eq!(listed["agents"], json!([]));
        assert_eq!(listed["fields"].as_array().unwrap().iter().filter(|f| f["bound"] == true).count(), 9);
        // V3-2: `agent.activity` answers over the same connection, through the host's own dispatch
        assert_eq!(ok(raw.send_json(json!({ "cmd": "agent.activity", "args": {} }))), json!({ "agents": [] }));
        let limits = json!({ "runtime": "fake", "ceiling": { "modes": ["headless"], "model": null, "permissionModes": ["plan"], "allow": ["Read"], "deny": [] }, "budget": { "maxTurns": null, "maxBudgetUsd": null, "maxSeconds": 600 } });
        let made = ok(raw.send_json(json!({ "cmd": "agent_def.save", "args": { "role": "dev", "version": 0, "limits": limits, "notes": {} } })));
        assert_eq!((made["agent"]["version"].clone(), made["agent"]["state"].clone()), (json!(1), json!("configured")));
        assert_eq!(ok(raw.send_json(json!({ "cmd": "agent.activity", "args": {} }))), json!({ "agents": [{ "role": "dev", "now": "idle", "going": [] }] }));
        let moved = ok(raw.send_json(json!({ "cmd": "agent_def.move", "args": { "role": "dev", "version": 1, "to": "available" } })));
        assert_eq!((moved["agent"]["version"].clone(), moved["agent"]["state"].clone()), (json!(2), json!("available")));
        assert_eq!(refusal(&raw.send_json(json!({ "cmd": "agent_def.move", "args": { "role": "dev", "version": 1, "to": "paused" } }))).0, ErrorCode::Exists, "a stale version");
        // V2-3: the six commands of the Đội and the departments answer over the same connection, and the cap is listed once
        assert_eq!(caps.iter().filter(|c| **c == "teams").count(), 1);
        assert_eq!(ok(raw.send_json(json!({ "cmd": "team.list", "args": {} }))), json!({ "teams": [] }));
        assert_eq!(ok(raw.send_json(json!({ "cmd": "department.list", "args": {} }))), json!({ "departments": [] }));
        let dept = ok(raw.send_json(json!({ "cmd": "department.save", "args": { "version": 0, "name": "Eng", "lead": "dev", "repos": [] } })));
        assert_eq!((dept["department"]["version"].clone(), dept["department"]["states"]["dev"].clone()), (json!(1), json!("available")));
        let dept_id = dept["department"]["id"].as_str().unwrap().to_string();
        let team = ok(raw.send_json(json!({ "cmd": "team.save", "args": { "version": 0, "name": "Core", "lead": "dev", "members": ["dev"], "department": dept_id } })));
        assert_eq!((team["team"]["version"].clone(), team["team"]["department"].clone()), (json!(1), json!(dept_id)));
        let team_id = team["team"]["id"].as_str().unwrap().to_string();
        assert_eq!(refusal(&raw.send_json(json!({ "cmd": "department.delete", "args": { "id": dept_id, "version": 1 } }))).0, ErrorCode::Exists, "an Đội still names it");
        assert_eq!(ok(raw.send_json(json!({ "cmd": "team.delete", "args": { "id": team_id, "version": 1 } }))), json!({}));
        assert_eq!(ok(raw.send_json(json!({ "cmd": "department.delete", "args": { "id": dept_id, "version": 1 } }))), json!({}));
        let _ = &tasks;
        rig.end();
    }

    /// V2-3 (AC80, 16.9 A2 (d)): a request of the Đội or the departments with a key the host does not know fails to decode. What the host does with such
    /// a frame is the one it does with every undecodable frame: it ends the connection and answers nothing, and writes nothing. (Seen: no answer comes, the
    /// connection ends; the test accepts an end or a read error, since a Windows pipe says it differently.)
    #[test]
    fn a_team_or_department_request_with_an_unknown_key_drops_the_connection_and_writes_nothing() {
        use serde_json::json;
        let keys = crate::host::audit::MemKeys::new();
        let (rig, tasks, mut first) = raw_desktop_over_a_stand_in_key_store("teams-unknown-key", &keys);
        let d = rig.d.clone();
        let ok = |r: Response| -> serde_json::Value { assert!(r.ok, "{r:?}"); r.data.unwrap_or(json!({})) };
        assert_eq!(ok(first.send_json(json!({ "cmd": "team.list", "args": {} }))), json!({ "teams": [] }), "a good frame answers");
        for (cmd, key, args) in [
            ("team.save", "state", json!({ "version": 0, "name": "Core", "lead": "dev", "members": ["dev"] })),
            ("department.save", "token", json!({ "version": 0, "name": "Eng", "lead": "dev" })),
            ("team.delete", "decidedBy", json!({ "id": "tm-0123456789ab", "version": 1 })),
        ] {
            let (mut raw, hello) = Raw::open(&d, "desktop", &host_token(&d));
            let nonce = hello.data.unwrap()["nonce"].as_str().unwrap().to_string();
            let k = crate::host_proto::proof::DesktopKey::load(&d, "local").unwrap().unwrap();
            let proof = raw.send_json(json!({ "cmd": "desktop.prove", "args": { "publicKey": k.public(), "signature": k.sign(&nonce), "label": "old" } }));
            assert_eq!(proof.data.unwrap()["accepted"], true);
            let mut args = args;
            args[key] = json!("CANARY");
            raw.send_json_unanswered(json!({ "cmd": cmd, "args": args }));
            // read until the connection ends (an event may come first): no answer to the request, and the end is the drop. The read blocks, so it runs
            // on its own thread and the test waits for it with a deadline: a host that keeps the connection open fails here, it does not hang.
            let (tx, rx) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let mut answered = false;
                while let Ok(Some(frame)) = read_frame(&mut &raw.stream) {
                    answered |= matches!(frame, Frame::Res(_));
                }
                let _ = tx.send(answered);
            });
            match rx.recv_timeout(std::time::Duration::from_secs(20)) {
                Ok(answered) => assert!(!answered, "{cmd} with {key} was answered"),
                Err(_) => panic!("{cmd} with {key}: the connection was not dropped within 20 seconds"),
            }
        }
        assert_eq!(ok(first.send_json(json!({ "cmd": "team.list", "args": {} }))), json!({ "teams": [] }), "nothing was written, and the other connection lives");
        assert_eq!(ok(first.send_json(json!({ "cmd": "department.list", "args": {} }))), json!({ "departments": [] }));
        let store = super::super::store::Store::open(&d).unwrap();
        assert!(store.audit_rows().unwrap().iter().all(|x| !x.kind.starts_with("team.") && !x.kind.starts_with("department.")), "no row of the families");
        let _ = &tasks;
        rig.end();
    }

    /// V2-4 (AC117): a use request with a key the host does not know, or a start with a key of a wrong type, ends the connection with no answer and writes
    /// nothing; a good frame on another connection still answers. The read waits with a deadline.
    #[test]
    fn a_use_request_with_an_unknown_key_drops_the_connection_and_writes_nothing() {
        use serde_json::json;
        let keys = crate::host::audit::MemKeys::new();
        let (rig, tasks, mut first) = raw_desktop_over_a_stand_in_key_store("uses-unknown-key", &keys);
        let d = rig.d.clone();
        let ok = |r: Response| -> serde_json::Value { assert!(r.ok, "{r:?}"); r.data.unwrap_or(json!({})) };
        assert_eq!(ok(first.send_json(json!({ "cmd": "workflow_use.list", "args": {} }))), json!({ "uses": [] }), "a good frame answers");
        for (cmd, args) in [
            ("workflow_use.save", json!({ "version": 0, "department": "dp-0123456789ab", "workflow": "wf-1", "folders": ["/r"], "state": "CANARY" })),
            ("workflow_use.delete", json!({ "id": "wu-0123456789ab", "version": 1, "decidedBy": "CANARY" })),
            ("workflow_use.save", json!({ "version": "0", "department": "dp-0123456789ab" })),
            ("wfrun.start", json!({ "workflow": "wf-1", "task": "t", "ticket": "", "cwd": "/r", "workflowUse": 5 })),
        ] {
            let (mut raw, hello) = Raw::open(&d, "desktop", &host_token(&d));
            let nonce = hello.data.unwrap()["nonce"].as_str().unwrap().to_string();
            let k = crate::host_proto::proof::DesktopKey::load(&d, "local").unwrap().unwrap();
            let proof = raw.send_json(json!({ "cmd": "desktop.prove", "args": { "publicKey": k.public(), "signature": k.sign(&nonce), "label": "old" } }));
            assert_eq!(proof.data.unwrap()["accepted"], true);
            raw.send_json_unanswered(json!({ "cmd": cmd, "args": args }));
            let (tx, rx) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let mut answered = false;
                while let Ok(Some(frame)) = read_frame(&mut &raw.stream) {
                    answered |= matches!(frame, Frame::Res(_));
                }
                let _ = tx.send(answered);
            });
            match rx.recv_timeout(std::time::Duration::from_secs(20)) {
                Ok(answered) => assert!(!answered, "{cmd} {args} was answered"),
                Err(_) => panic!("{cmd}: the connection was not dropped within 20 seconds"),
            }
        }
        assert_eq!(ok(first.send_json(json!({ "cmd": "workflow_use.list", "args": {} }))), json!({ "uses": [] }), "nothing was written, and the other connection lives");
        let store = super::super::store::Store::open(&d).unwrap();
        assert!(store.audit_rows().unwrap().iter().all(|x| !x.kind.starts_with("workflow_use.")), "no row of the family");
        assert!(tasks.wfrun_list(&WfRunList::default()).unwrap().is_empty(), "no run was started");
        rig.end();
    }

    /// Every file under `d` that is not the database (the tables are dumped by SQL), as text: the event log, the audit files, any log the rig writes.
    fn files_but_the_database(d: &std::path::Path) -> Vec<(String, String)> {
        fn walk(dir: &std::path::Path, out: &mut Vec<(String, String)>) {
            for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
                let p = e.path();
                if p.is_dir() {
                    walk(&p, out);
                    continue;
                }
                let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                if name.starts_with("host.db") || name.ends_with(".key") {
                    continue;
                }
                if let Ok(bytes) = std::fs::read(&p) {
                    out.push((p.display().to_string(), String::from_utf8_lossy(&bytes).into_owned()));
                }
            }
        }
        let mut out = vec![];
        walk(d, &mut out);
        out
    }

    /// V2-4 (AC144, S2): a canary in a folder name, a file name and a repo id is only in the answers of `workflow_use.save|list`, in the Task's `cwd`, a folder name also in `executions.cwd`, and,
    /// for the folder, in the sender's own answer to a start that a Grant refuses. It is in no event, no file the host wrote, no audit row, no other table
    /// and no error text of another kind. (A frame is read with `read`, which has the connection's own deadline: the host answers or the test fails.)
    #[test]
    fn a_canary_in_a_folder_and_a_file_name_is_only_in_the_use_answers_the_tasks_and_runs_cwd_and_the_senders_own_refusal() {
        use serde_json::json;
        let keys = crate::host::audit::MemKeys::new();
        let (rig, tasks, mut raw) = raw_desktop_over_a_stand_in_key_store("use-canary", &keys);
        let d = rig.d.clone();
        let (folder_canary, file_canary, repo_canary) = ("canaryfolder9f3a", "canaryfile9f3a.yml", "deadbeef".repeat(4));
        let repo = d.join(folder_canary);
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        std::fs::write(repo.join(".git").join("config"), "").unwrap();
        std::fs::create_dir_all(repo.join("sub")).unwrap();
        std::fs::create_dir_all(repo.join("sub2")).unwrap();
        let canon = |p: &std::path::Path| crate::host::repoid::approved_folder(p.to_str().unwrap()).unwrap();
        let (root, sub, sub2) = (canon(&repo), canon(&repo.join("sub")), canon(&repo.join("sub2")));
        let ok = |r: Response| -> serde_json::Value { assert!(r.ok, "{r:?}"); r.data.unwrap_or(json!({})) };
        // the world: a Role with an available definition, a department, a workflow that hangs
        ok(raw.send_json(json!({ "cmd": "role.save", "args": { "id": "dev", "name": "dev", "instruction": "x" } })));
        let limits = json!({ "runtime": "fake", "ceiling": { "modes": ["headless"], "model": null, "permissionModes": ["plan", "default"], "allow": ["Read"], "deny": [] }, "budget": { "maxTurns": null, "maxBudgetUsd": null, "maxSeconds": 600 } });
        let made = ok(raw.send_json(json!({ "cmd": "agent_def.save", "args": { "role": "dev", "version": 0, "limits": limits, "notes": {} } })));
        let v = made["agent"]["version"].clone();
        ok(raw.send_json(json!({ "cmd": "agent_def.move", "args": { "role": "dev", "version": v, "to": "available" } })));
        let dept = ok(raw.send_json(json!({ "cmd": "department.save", "args": { "version": 0, "name": "Eng", "lead": "dev", "repos": [] } })));
        let dept_id = dept["department"]["id"].as_str().unwrap().to_string();
        let script = json!([{ "event": "started" }, { "event": "hang" }]).to_string();
        let stage = Stage { condition: None, checks: Default::default(), id: "s0".into(), name: "S0".into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, steps: vec![WorkflowStep { retry: None, id: "p00".into(), role: "dev".into(), task: script }], fix_loop: None, gate: String::new(), push: false };
        let flow = Workflow { id: "wf-c".into(), name: "C".into(), description: String::new(), stages: vec![stage], builtin: None };
        ok(raw.send_json(json!({ "cmd": "workflow.save", "args": serde_json::to_value(&flow).unwrap() })));
        ok(raw.send_json(json!({ "cmd": "workflow.save", "args": serde_json::to_value(Workflow { id: "wf-n".into(), name: "N".into(), ..flow.clone() }).unwrap() })));
        // the use of the folder (the repo itself) and a repo use with the canary file name and repo id
        let saved = ok(raw.send_json(json!({ "cmd": "workflow_use.save", "args": { "version": 0, "department": dept_id, "workflow": "wf-c", "folders": [repo.to_string_lossy()] } })));
        let use_id = saved["workflowUse"]["id"].as_str().unwrap_or_else(|| panic!("{saved}")).to_string();
        assert!(saved.to_string().contains(folder_canary), "the save answer names the folder");
        let repo_use = ok(raw.send_json(json!({ "cmd": "workflow_use.save", "args": { "version": 0, "department": dept_id, "repoId": repo_canary, "fileName": file_canary } })));
        assert!(repo_use.to_string().contains(file_canary) && repo_use.to_string().contains(&repo_canary), "the save answer names the file and the repo");
        let listed = ok(raw.send_json(json!({ "cmd": "workflow_use.list", "args": {} }))).to_string();
        assert!(listed.contains(folder_canary) && listed.contains(file_canary), "the list answers with them");
        // a second connection that watches the Tasks: what the host pushes to it is not an answer to the sender, so it never holds a refusal text
        let (mut watcher, _) = Raw::open(&d, "desktop", &host_token(&d));
        ok(watcher.send_json(json!({ "cmd": "task.watch", "args": {} })));
        let heard: Arc<Mutex<Vec<String>>> = Arc::default();
        let log = heard.clone();
        std::thread::spawn(move || {
            while let Ok(Some(frame)) = read_frame(&mut &watcher.stream) {
                log.lock().unwrap().push(serde_json::to_string(&frame).unwrap_or_default());
            }
        });
        // a use that holds `sub` only: a start in `sub2` is the use's own refusal, and its text holds no folder
        let narrow = ok(raw.send_json(json!({ "cmd": "workflow_use.save", "args": { "version": 0, "department": dept_id, "workflow": "wf-n", "folders": [repo.join("sub").to_string_lossy()] } })));
        let narrow_id = narrow["workflowUse"]["id"].as_str().unwrap().to_string();
        let outside = raw.send_json(json!({ "cmd": "wfrun.start", "args": { "workflow": "wf-n", "task": "t", "ticket": "", "cwd": sub2, "runtime": "fake", "workflowUse": narrow_id } }));
        let (code, text) = refusal(&outside);
        assert_eq!(code, ErrorCode::Forbidden, "{text}");
        for c in [folder_canary, file_canary, repo_canary.as_str()] {
            assert!(!text.contains(c), "the use's own refusal names no folder: {text}");
        }
        // the refused start: a Grant that does not allow the run's runtime. The Grant texts that name a folder (`grant.rs`) are reached by no headless start
        // from a use (the Task's own folder is always inside its Grant), so this text holds none; if one did name the folder it would be only the sender's
        // own cwd, in this answer, and the scans below would still find it nowhere else
        let refused = raw.send_json(json!({ "cmd": "wfrun.start", "args": { "workflow": "wf-c", "task": "t", "ticket": "", "cwd": sub, "runtime": "fake", "workflowUse": use_id, "grant": { "runtimes": ["claude"], "dirs": [sub2] } } }));
        let (code, text) = refusal(&refused);
        assert_eq!(code, ErrorCode::InvalidArgs, "{text}");
        assert!(text.replace(&sub, "").replace(&sub2, "").replace(&root, "").matches(folder_canary).count() == 0, "nothing but the sender's own spelling: {text}");
        assert!(tasks.wfrun_list(&WfRunList::default()).unwrap().is_empty(), "no refused start made a run");
        let (outside_text, grant_text) = (refusal(&outside).1, text);
        // the passing start
        let started = ok(raw.send_json(json!({ "cmd": "wfrun.start", "args": { "workflow": "wf-c", "task": "t", "ticket": "", "cwd": sub, "runtime": "fake", "workflowUse": use_id } })));
        let run_id = started["run"]["id"].as_str().unwrap().to_string();
        let task_id = started["run"]["taskId"].as_str().unwrap().to_string();
        // the watcher heard of the passing start's Task (so the pushes had time to come), and no frame it was sent holds a refusal text
        wait_value("the watcher to hear of the Task of the passing start", || heard.lock().unwrap().iter().any(|f| f.contains(&task_id)).then_some(()));
        for f in heard.lock().unwrap().iter() {
            assert!(!f.contains(&outside_text) && !f.contains(&grant_text), "a pushed frame holds a refusal text: {f}");
        }
        assert!(!started["run"].to_string().contains(folder_canary), "the run's answer holds ids only: {started}");
        // the start answers before the engine's first pass: a cancel that comes before it leaves no execution to look at
        wait_value("the step to run", || (tasks.wfrun_get(&run_id).unwrap().stages[0].steps[0].state == StepState::Running).then_some(()));
        ok(raw.send_json(json!({ "cmd": "wfrun.cancel", "args": { "id": run_id } })));
        wait_value("the run to end", || (tasks.wfrun_get(&run_id).unwrap().state != RunState::Running).then_some(()));
        // nothing outside: every table by SQL but `tasks` (the Task's cwd) and `workflow_uses` (the use), the files the host wrote, the events
        let store = super::super::store::Store::open(&d).unwrap();
        let dump = |table: &str| -> String {
            use rusqlite::types::ValueRef;
            let c = store.conn_for_tests();
            let mut st = c.prepare(&format!("SELECT * FROM {table}")).unwrap();
            let n = st.column_count();
            // where a lần chạy was started is kept for the checks and never sent: the one column left out here, looked at below
            let left_out = st.column_names().iter().position(|c| table == "executions" && *c == "cwd");
            let rows = st
                .query_map([], |row| {
                    let mut out = String::new();
                    for i in (0..n).filter(|i| Some(*i) != left_out) {
                        match row.get_ref(i)? {
                            ValueRef::Text(b) | ValueRef::Blob(b) => out.push_str(&String::from_utf8_lossy(b)),
                            ValueRef::Integer(x) => out.push_str(&x.to_string()),
                            _ => {}
                        }
                        out.push('|');
                    }
                    Ok(out)
                })
                .unwrap();
            rows.map(|x| x.unwrap()).collect::<Vec<_>>().join("\n")
        };
        let names: Vec<String> = {
            let c = store.conn_for_tests();
            let mut st = c.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").unwrap();
            st.query_map([], |x| x.get::<_, String>(0)).unwrap().map(|x| x.unwrap()).collect()
        };
        for table in names {
            if table == "tasks" || table == "workflow_uses" {
                continue;
            }
            let rows = dump(&table);
            for c in [folder_canary, file_canary, repo_canary.as_str()] {
                assert!(!rows.contains(c), "{c} is in the table {table}");
            }
        }
        let audit = store.audit_rows().unwrap();
        assert!(audit.iter().any(|a| a.kind.starts_with("workflow_use.")), "the changes were audited");
        let files = files_but_the_database(&d);
        let all: String = files.iter().map(|(_, t)| t.as_str()).collect();
        assert!(all.contains("wfrun.started") && all.contains(&run_id) && all.contains("workflow_use.saved"), "the scan reads the events of the start and of the saves");
        for (path, text) in files {
            for c in [folder_canary, file_canary, repo_canary.as_str()] {
                assert!(!text.contains(c), "{c} is in {path}");
            }
        }
        let ran_in: String = store.conn_for_tests().query_row("SELECT group_concat(cwd, '|') FROM executions", [], |x| x.get(0)).unwrap();
        assert!(ran_in.contains(folder_canary), "a run keeps the folder it was started in, by design");
        assert!(!ran_in.contains(file_canary) && !ran_in.contains(repo_canary.as_str()), "and nothing else of the use");
        let task_cwd = dump("tasks");
        assert!(task_cwd.contains(folder_canary), "the Task keeps its cwd, by design");
        rig.end();
    }

    /// AC34 (IKE-306): while an audited command waits on the key store, a terminal write on the same connection is answered at once.
    #[cfg(unix)]
    #[test]
    fn a_terminal_write_is_answered_while_an_audited_command_waits_on_the_key_store() {
        let keys = crate::host::audit::MemKeys::new();
        keys.answer(crate::host::audit::KeyMode::Locked);
        let (rig, tasks, mut raw) = raw_desktop_over_a_stand_in_key_store("roles-old-hang", &keys);
        let d = rig.d.clone();
        let gate = held_gate(&tasks, &d);
        let spawned = raw.send_json(serde_json::json!({ "cmd": "spawn", "args": { "session": "hang-1", "cols": 80, "rows": 24, "argv": ["sh", "-c", "sleep 60"], "cwd": null, "env": {}, "envRemove": [] } }));
        assert!(spawned.ok, "{spawned:?}");
        // the approval first, then the write, on the one connection; the answer to the write must not wait for the key store
        let (gate_id, write_id) = (raw.next, raw.next + 1);
        let before = keys.calls().len();
        raw.next += 2;
        keys.answer(crate::host::audit::KeyMode::Held);
        // the key store lets go when the write is answered, or after 30 s, so that a write left waiting fails here and does not hang
        let (answered, release) = std::sync::mpsc::channel::<()>();
        let held = keys.clone();
        let releaser = std::thread::spawn(move || {
            let _ = release.recv_timeout(Duration::from_secs(30));
            held.answer(crate::host::audit::KeyMode::Locked);
        });
        write_frame(&mut &raw.stream, &Frame::Req(Request { id: gate_id, cmd: Command::GateDecide(GateDecide { id: gate.clone(), approve: true, ..Default::default() }) })).unwrap();
        write_frame(&mut &raw.stream, &Frame::Req(Request { id: write_id, cmd: Command::Write(Write { session: "hang-1".into(), data: "x".into() }) })).unwrap();
        // the next answer is the write's: the approval is still inside the key store
        let wrote = loop {
            match read_frame(&mut &raw.stream) {
                Ok(Some(Frame::Res(r))) => break r,
                Ok(Some(_)) => {}
                other => panic!("no answer: {:?}", other.map(|_| ())),
            }
        };
        assert_eq!(wrote.id, write_id, "the write waited behind the audited command");
        assert!(wrote.ok, "{wrote:?}");
        let end = Instant::now() + Duration::from_secs(30);
        while keys.calls().len() == before {
            assert!(Instant::now() < end, "the approval never reached the key store");
            std::thread::sleep(Duration::from_millis(2));
        }
        drop(answered);
        let decided = raw.read(gate_id);
        assert_eq!(refusal(&decided).0, ErrorCode::Forbidden);
        releaser.join().unwrap();
        let _ = raw.send_json(serde_json::json!({ "cmd": "kill", "args": { "session": "hang-1" } }));
        rig.end();
        let _ = std::fs::remove_dir_all(&d);
    }

    // ---- a terminal that is behind (IKE-419, docs/terminal-output-spec.md 10). `yes` and `head` are what make the flood: unix only

    #[cfg(unix)]
    const WINDOW: usize = crate::host::backlog::WINDOW as usize;

    #[cfg(unix)]
    fn attach_window(c: &HostClient, session: &str) {
        let _: AttachOk = c.call(Command::Attach(Attach { session: session.into(), since_seq: 0, answers_queries: false, window: true })).unwrap();
    }

    /// The text of `session` that arrives until nothing has come for a second; its marks are confirmed when `confirm`.
    #[cfg(unix)]
    fn taken(c: &HostClient, session: &str, confirm: bool) -> String {
        let mut text = String::new();
        let end = Instant::now() + Duration::from_secs(60);
        let mut quiet = Instant::now() + Duration::from_secs(10);
        while Instant::now() < quiet.min(end) {
            match c.recv_event(Duration::from_millis(50)) {
                Ok(Event::Output { session: s, text: t, .. }) if s == session => text.push_str(&t),
                Ok(Event::Mark { session: s, n }) if s == session && confirm => {
                    let _: Empty = c.call(Command::Seen(Seen { session: s, n })).unwrap();
                }
                Ok(Event::Output { session: s, .. } | Event::Mark { session: s, .. }) if s == session => {}
                _ => continue,
            }
            quiet = Instant::now() + Duration::from_secs(1);
        }
        text
    }

    /// Prints `n` lines of one `y`, and then what `then` does.
    #[cfg(unix)]
    fn lines(n: u32, then: &str) -> Vec<String> {
        ["sh", "-c", &format!("sleep 0.5; yes | head -n {n}; {then}")].map(String::from).to_vec()
    }

    #[cfg(unix)]
    fn count(text: &str) -> usize {
        text.matches('y').count()
    }

    /// AC16 and AC19.
    #[cfg(unix)]
    #[test]
    fn a_page_that_confirms_nothing_is_sent_one_window_and_holds_up_nothing_else() {
        let d = dir("behind-flood");
        let rt = running(&d, 60_000);
        let c = HostClient::connect(&d).unwrap();
        spawn(&c, "flood", ["sh", "-c", "sleep 0.5; exec yes"].map(String::from).to_vec());
        spawn(&c, "other", ticker());
        attach_window(&c, "flood");
        attach(&c, "other", 0);
        let mut flood = 0;
        let end = Instant::now() + Duration::from_secs(30);
        let mut settled = end;
        while Instant::now() < settled.min(end) {
            if let Ok(Event::Output { session, text, .. }) = c.recv_event(Duration::from_millis(50))
                && session == "flood"
            {
                flood += text.len();
                if flood >= WINDOW && settled == end {
                    settled = Instant::now() + Duration::from_secs(1);
                }
            }
        }
        assert!((WINDOW..=WINDOW + OUTPUT_CHUNK).contains(&flood), "{flood}");
        let asked = Instant::now();
        c.call_within::<Empty>(Command::Resize(Resize { session: "flood".into(), cols: 100, rows: 30 }), Duration::from_secs(1)).expect("answered during the flood");
        output_until(&c, "other", "tick");
        assert!(asked.elapsed() < Duration::from_secs(1), "{:?}", asked.elapsed());
        let _: Empty = c.call(Command::Kill(SessionRef { session: "flood".into() })).unwrap();
        let _: Empty = c.call(Command::Kill(SessionRef { session: "other".into() })).unwrap();
        open_until_down(&d, rt);
    }

    /// AC23c, and AC20: the client without a window gets every byte.
    #[cfg(unix)]
    #[test]
    fn a_new_attach_opens_the_window_and_a_client_without_one_gets_everything() {
        let d = dir("behind-again");
        let rt = running(&d, 60_000);
        let (page, other) = (HostClient::connect(&d).unwrap(), HostClient::connect(&d).unwrap());
        spawn(&page, "big", lines(600_000, "echo END; sleep 30"));
        attach_window(&page, "big");
        attach(&other, "big", 0);
        let all = taken(&other, "big", false);
        assert!(all.contains("END") && count(&all) == 600_000, "{}", count(&all));
        let first = taken(&page, "big", false);
        assert!(first.len() <= WINDOW + OUTPUT_CHUNK, "{}", first.len());
        attach_window(&page, "big");
        let again = taken(&page, "big", true);
        assert!(again.contains("END") && count(&again) == 600_000, "{}", count(&again));
        let _: Empty = page.call(Command::Kill(SessionRef { session: "big".into() })).unwrap();
        open_until_down(&d, rt);
    }

    /// AC22, and the list of a connection is left: by a session that was sent whole, by a `detach` the host cannot do, and with the key.
    #[cfg(unix)]
    #[test]
    fn what_waits_goes_with_the_key_and_with_a_detach_the_host_no_longer_knows() {
        use crate::host_proto::proof::DesktopKey;
        let d = dir("behind-list");
        let log = Arc::new(Log::default());
        let host = Arc::new(Host::new(log.clone(), RING_BYTES));
        let rig = rig_over(d.clone(), host.clone(), Arc::new(Terms::default()), Launcher { program: "claude".into(), lead: vec![] });
        let waiting = || rig.server.backlogs_seen.lock().unwrap().iter().map(crate::host::backlog::Backlogs::count).sum::<usize>();
        let detached = |session: &str| log.0.lock().unwrap().iter().any(|(s, k)| s == session && k == "client.detached");
        let c = rig.desktop();

        // Linux: the shell ends at once, and the child it left prints on. macOS takes the terminal away with the shell (nothing printed
        // after it arrives), so there the shell prints all of it itself; `Backlog` alone holds output after an exit on every system.
        let left = if cfg!(target_os = "linux") {
            "trap '' HUP; (sleep 4; yes | head -n 600000; echo END) & sleep 0.3"
        } else {
            "sleep 0.5; yes | head -n 600000; echo END"
        };
        spawn(&c, "left", ["sh", "-c", left].map(String::from).to_vec());
        attach_window(&c, "left");
        wait_until(20, "the shell to end", || host.list().iter().any(|s| s.session == "left" && s.observed == Observed::Exited));
        let text = taken(&c, "left", true);
        assert!(text.contains("END") && count(&text) == 600_000, "{}", count(&text));
        assert_eq!(waiting(), 1, "it stays until the detach");
        let _: Empty = c.call(Command::Detach(SessionRef { session: "left".into() })).unwrap();
        assert_eq!(waiting(), 0);

        // a closed tab sends `kill` and then `detach`: here the host forgets the session before the detach
        spawn(&c, "gone", ["sh", "-c", "sleep 10"].map(String::from).to_vec());
        attach_window(&c, "gone");
        // the host answers an attach before it lists what waits for it
        wait_until(10, "the attach to be listed", || waiting() == 1);
        let kept = host.sessions.lock().unwrap().remove("gone");
        assert_eq!(code_of(c.call::<Empty>(Command::Detach(SessionRef { session: "gone".into() }))), ErrorCode::NotFound);
        assert_eq!(waiting(), 0);
        drop(kept);

        let other_dir = dir("behind-list2");
        let other = DesktopKey::ensure(&other_dir, "local").unwrap();
        let key = d.join("desktop-keys/local.key");
        std::fs::rename(&key, key.with_extension("bak")).unwrap();
        let mut second = HostClient::connect(&d).unwrap();
        std::fs::rename(key.with_extension("bak"), &key).unwrap();
        second.prove(&other);
        let _: DesktopKeysOk = c.call(Command::DesktopKeyAccept(DesktopKeyRef { public_key: other.public() })).unwrap();
        let go = d.join("go");
        spawn(&c, "quiet", lines(600_000, "sleep 30"));
        spawn(&c, "late", lines(600_000, &format!("while [ ! -e '{}' ]; do sleep 0.1; done; echo late; sleep 30", go.display())));
        attach_window(&second, "quiet");
        attach_window(&second, "late");
        let mut got = HashMap::<String, usize>::new();
        let end = Instant::now() + Duration::from_secs(30);
        while Instant::now() < end && ["quiet", "late"].iter().any(|s| got.get(*s).copied().unwrap_or(0) < WINDOW) {
            if let Ok(Event::Output { session, text, .. }) = second.recv_event(Duration::from_millis(50)) {
                *got.entry(session).or_default() += text.len();
            }
        }
        // read from the terminal, and taken by the attach's thread
        wait_until(60, "all of both to wait in the backlogs", || ["quiet", "late"].iter().all(|s| host.list().iter().any(|x| x.session == *s && x.next_seq >= 1_800_000) && counts(&host, s) == [0]));
        while second.recv_event(Duration::from_millis(100)).is_ok() {}
        assert_eq!(waiting(), 2);
        let _: DesktopKeysOk = c.call(Command::DesktopKeyRemove(DesktopKeyRef { public_key: other.public() })).unwrap();
        // new output, with no command of the connection
        std::fs::write(&go, "").unwrap();
        wait_until(10, "the output to drop what waited", || waiting() == 1 && detached("late"));
        assert!(!detached("quiet"));
        // a command of the connection, with no output
        let _: ListOk = second.call(Command::List(Empty {})).unwrap();
        wait_until(10, "the command to drop what waited", || waiting() == 0 && detached("quiet"));
        assert_eq!(code_of(second.call::<Empty>(Command::Seen(Seen { session: "quiet".into(), n: 1 }))), ErrorCode::Forbidden);
        while let Ok(event) = second.recv_event(Duration::from_millis(500)) {
            assert!(!matches!(event, Event::Output { .. } | Event::Mark { .. } | Event::Skipped { .. }), "{event:?}");
        }
        host.stop_all(Duration::from_secs(5));
        rig.end();
        let _ = std::fs::remove_dir_all(&other_dir);
        let _ = std::fs::remove_dir_all(&d);
    }

    // ---- the brake with a real host (IKE-419, AC24)

    /// Coloured lines without end.
    #[cfg(unix)]
    const COLOURED: &str = r#"yes "$(printf '\033[31mxxxxxxxxxxxxxxxxxxxx\033[32mxxxxxxxxxxxxxxxxxxxx\033[0m')""#;

    #[cfg(unix)]
    fn counts(host: &Host, session: &str) -> Vec<usize> {
        host.sessions.lock().unwrap().get(session).map(|s| s.behind()).unwrap_or_default()
    }

    #[cfg(unix)]
    #[test]
    fn a_flood_nobody_confirms_stays_near_the_limit_and_holds_up_no_kill_detach_or_removed_key() {
        use crate::host_proto::proof::DesktopKey;
        let d = dir("brake");
        let log = Arc::new(Log::default());
        let host = Arc::new(Host::new(log.clone(), RING_BYTES));
        let rig = rig_over(d.clone(), host.clone(), Arc::new(Terms::default()), Launcher { program: "claude".into(), lead: vec![] });
        let c = rig.desktop();
        let other_dir = dir("brake2");
        let other = DesktopKey::ensure(&other_dir, "local").unwrap();
        let key = d.join("desktop-keys/local.key");
        std::fs::rename(&key, key.with_extension("bak")).unwrap();
        let mut second = HostClient::connect(&d).unwrap();
        std::fs::rename(key.with_extension("bak"), &key).unwrap();
        second.prove(&other);
        let _: DesktopKeysOk = c.call(Command::DesktopKeyAccept(DesktopKeyRef { public_key: other.public() })).unwrap();

        let flood = ["sh", "-c", &format!("sleep 0.5; exec {COLOURED}")].map(String::from).to_vec();
        for session in ["killed", "detached", "cut"] {
            spawn(&c, session, flood.clone());
        }
        attach_window(&c, "killed");
        attach_window(&c, "detached");
        attach_window(&second, "cut");
        let end = Instant::now() + Duration::from_secs(5);
        let mut most = 0;
        while Instant::now() < end {
            most = ["killed", "detached", "cut"].iter().flat_map(|s| counts(&host, s)).fold(most, usize::max);
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(most > 0 && most <= crate::host::session::BRAKE_AT + 3 * 8192 + 512, "{most}");

        let soon = |what: &str, cmd: Command, c: &HostClient| {
            let asked = Instant::now();
            c.call_within::<serde_json::Value>(cmd, Duration::from_secs(1)).unwrap_or_else(|e| panic!("{what}: {e:?} after {:?}", asked.elapsed()));
        };
        soon("kill", Command::Kill(SessionRef { session: "killed".into() }), &c);
        soon("detach", Command::Detach(SessionRef { session: "detached".into() }), &c);
        assert!(counts(&host, "detached").is_empty());
        soon("key removal", Command::DesktopKeyRemove(DesktopKeyRef { public_key: other.public() }), &c);
        // at the next output its thread takes, with no command of that connection. Not within 1 s here: the thread may be reading a skip,
        // which takes a debug build some seconds (an optimised one, a fraction of one)
        wait_until(10, "the removed key to let the program go", || counts(&host, "cut").is_empty());
        let read = |s: &str| host.list().into_iter().find(|x| x.session == s).map_or(0, |x| x.next_seq);
        let at = read("cut");
        wait_until(10, "the program to run on", || read("cut") > at);
        host.stop_all(Duration::from_secs(10));
        rig.end();
        let _ = std::fs::remove_dir_all(&other_dir);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC24c and d.
    #[cfg(unix)]
    #[test]
    fn a_page_that_confirms_nothing_and_a_client_that_reads_nothing_never_stop_the_program() {
        let d = dir("brake-run");
        let log = Arc::new(Log::default());
        let host = Arc::new(Host::new(log.clone(), RING_BYTES));
        let rig = rig_over(d.clone(), host.clone(), Arc::new(Terms::default()), Launcher { program: "claude".into(), lead: vec![] });
        let c = rig.desktop();
        let token = read_host_info(&d).unwrap().token;
        let ended = |s: &str| host.list().iter().any(|x| x.session == s && x.observed == Observed::Exited);

        // more than all the limits together
        spawn(&c, "big", ["sh", "-c", &format!("sleep 0.5; {COLOURED} | head -c 67108864")].map(String::from).to_vec());
        attach_window(&c, "big");
        wait_until(120, "a program nobody confirms to run to its end", || ended("big"));
        wait_until(60, "what was counted to be taken off", || counts(&host, "big") == [0]);

        spawn(&c, "deaf", ["sh", "-c", &format!("sleep 0.5; {COLOURED} | head -c 12582912")].map(String::from).to_vec());
        // proves itself by hand, as the app does, and then never reads again
        let (mut raw, hello) = Raw::open(&d, CLIENT_DESKTOP, &token);
        let nonce = hello.data.unwrap()["nonce"].as_str().unwrap().to_string();
        let key = crate::host_proto::proof::DesktopKey::load(&d, "local").unwrap().unwrap();
        assert!(raw.send(Command::DesktopProve(DesktopProve { public_key: key.public(), signature: key.sign(&nonce), label: "test".into() })).ok);
        assert!(raw.send(Command::Attach(Attach { session: "deaf".into(), since_seq: 0, answers_queries: false, window: false })).ok);
        wait_until(60, "a program whose client reads nothing to run to its end", || ended("deaf"));
        host.stop_all(Duration::from_secs(10));
        rig.end();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// IKE-462: the old `host.json` is read, and the host that took a killed one's place is dialed. The stand-in puts the new file there as the
    /// old token reaches it: after the client read the file, and, as the real host does, before it answers.
    #[test]
    fn a_token_read_before_a_new_host_took_over_is_read_once_more_and_a_wrong_one_stays_refused() {
        use crate::host_proto::auth::write_host_info;
        use interprocess::local_socket::traits::{Listener as _, Stream as _};
        for replaced in [true, false] {
            let d = dir(if replaced { "replaced" } else { "refused" });
            let listener = super::super::transport::listen(&d).unwrap();
            let info = |token: &str| HostInfo { proto: PROTO, pid: 4242, token: token.repeat(32), started_at: "x".into(), version: "0.0.1".into(), host_uid: None };
            let (old, new) = (info("a"), info("b"));
            write_host_info(&d, &old).unwrap();
            let shown: Arc<Mutex<Vec<String>>> = Arc::default();
            let (heard, at) = (shown.clone(), d.clone());
            std::thread::spawn(move || {
                let end = Instant::now() + Duration::from_secs(20);
                while Instant::now() < end {
                    let Ok(stream) = listener.accept() else {
                        std::thread::sleep(Duration::from_millis(10));
                        continue;
                    };
                    let _ = stream.set_nonblocking(false);
                    let Ok(Some(Frame::Req(Request { id, cmd: Command::Hello(hello) }))) = read_frame(&mut &stream) else { continue };
                    heard.lock().unwrap().push(hello.token.clone());
                    if replaced {
                        write_host_info(&at, &new).unwrap();
                    }
                    let res = if replaced && hello.token == new.token {
                        Response { id, ok: true, data: Some(serde_json::json!({ "proto": PROTO, "hostVersion": "0.0.1", "pid": 4242, "sessions": [], "caps": [], "runtimes": [] })), error: None }
                    } else {
                        Response::from_error(id, ErrorBody { code: ErrorCode::BadToken, message: "the token is not the host's".into(), host_proto: None })
                    };
                    let _ = write_frame(&mut &stream, &Frame::Res(res));
                }
            });
            let got = HostClient::connect_within(&d, Duration::from_secs(10)).map(|c| c.hello.pid);
            let tokens = shown.lock().unwrap().clone();
            if replaced {
                assert!(matches!(got, Ok(4242)), "{got:?}");
                assert_eq!(tokens, [old.token.clone(), "b".repeat(32)]);
            } else {
                assert!(matches!(&got, Err(ClientError::Rejected(e)) if e.code == ErrorCode::BadToken), "{got:?}");
                assert_eq!(tokens, std::slice::from_ref(&old.token), "asked once");
            }
            let _ = std::fs::remove_dir_all(&d);
        }
    }

    /// `bot.cancel` (IKE-524) over the wire, and the Việc `task.get` says: both are for the proven Desktop only (no other connection is
    /// given a Task at all).
    #[test]
    fn the_card_that_stops_and_the_item_of_a_task_are_the_proven_desktops() {
        use super::super::eventlog::EventLog;
        use super::super::store::Store;
        let d = dir("card-stop-wire");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("sandbox.json"), r#"{"off":true,"domains":[]}"#).unwrap();
        let host = Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES));
        let log = EventLog::open(&d.join("events"), std::process::id()).unwrap();
        let tasks = super::super::tasks::Tasks::new(Store::open(&d).unwrap(), log.clone(), host.clone());
        tasks.audit_source_for_tests(crate::host::audit::KeySource::Mem(crate::host::audit::MemKeys::new()));
        let _rig = rig_serving(d.clone(), host, log, tasks.clone());
        let task = tasks.create(&NewTask { title: "Owner".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
        let get = serde_json::json!({ "cmd": "task.get", "args": { "id": task.id } });
        let (mut desk, hello) = Raw::open(&d, "desktop", &host_token(&d));
        let nonce = hello.data.unwrap()["nonce"].as_str().unwrap().to_string();
        let key = crate::host_proto::proof::DesktopKey::load(&d, "local").unwrap().unwrap();
        let proof = desk.send_json(serde_json::json!({ "cmd": "desktop.prove", "args": { "publicKey": key.public(), "signature": key.sign(&nonce), "label": "first" } }));
        assert_eq!(proof.data.unwrap()["accepted"], true);
        assert!(desk.send_json(get.clone()).data.unwrap().get("item").is_none(), "a Task of no Việc");
        std::fs::create_dir_all(d.join("work").join(".git")).unwrap();
        let made = desk.send_json(serde_json::json!({ "cmd": "item.create", "args": { "title": "A", "type": "task", "repo": d.join("work").to_string_lossy(), "status": "todo" } }));
        assert!(made.ok, "{:?}", made.error);
        let item = made.data.unwrap()["item"]["id"].as_str().unwrap().to_string();
        assert!(desk.send_json(serde_json::json!({ "cmd": "item.link", "args": { "item": item, "task": task.id } })).ok);
        assert_eq!(desk.send_json(get.clone()).data.unwrap()["item"], item.as_str());

        // a Việc that cannot be read is left out, and the Task is still answered
        let db = rusqlite::Connection::open(d.join("host.db")).unwrap();
        assert_eq!(db.execute("UPDATE tasks SET work_item_id = x'00' WHERE id = ?1", [&task.id]).unwrap(), 1);
        let got = desk.send_json(get.clone()).data.unwrap();
        assert_eq!((got["task"]["id"].as_str(), got.get("item")), (Some(task.id.as_str()), None));

        let press = serde_json::json!({ "cmd": "bot.cancel", "args": { "kind": "task", "id": task.id, "shown": "ex-none" } });
        let said = desk.send_json(press.clone());
        assert_eq!(said.data.unwrap(), serde_json::json!({ "outcome": "ended" }));

        for client in ["desktop", "cli"] {
            let (mut other, _) = Raw::open(&d, client, &host_token(&d));
            for refused in [&get, &press] {
                assert_eq!(other.send_json(refused.clone()).error.unwrap().code, ErrorCode::Forbidden, "{client} {refused}");
            }
        }
    }
}

/// Only a Linux under WSL, or on a processor with no filter, runs no checks; the tests run on neither.
#[test]
fn runs_checks_follows_the_lasting_reasons() {
    assert!(runs_checks());
}
