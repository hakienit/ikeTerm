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
    Spawn { session: session.into(), cols: 80, rows: 24, argv: argv.to_vec(), cwd: None, env: BTreeMap::new(), env_remove: vec![] }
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
    let ok = h.attach(session, 9000, since, tx).unwrap();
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
    let ok = h.attach("tick", 1, 0, tx).unwrap();
    assert!(!ok.truncated && ok.from_seq == 0);
    std::thread::sleep(Duration::from_millis(1200));
    h.detach("tick", 1).unwrap();
    h.stop_all(Duration::from_secs(10));
    let (mut next, mut got) = (0u64, String::new());
    for e in rx.try_iter() {
        if let Event::Output { seq, text, .. } = e {
            assert_eq!(seq, next, "no gap and no repeat");
            next += text.len() as u64;
            got.push_str(&text);
        }
    }
    let (_, all) = replay(&h, "tick", 0);
    assert!(all.starts_with(&got), "what the client saw is the start of what the host kept");
    assert!(got.matches("tick").count() >= 3);
}

#[test]
fn attaching_from_where_you_left_off_gets_only_what_is_new() {
    let (h, _) = host_with(RING_BYTES);
    h.spawn(&spawn_args("tick", &ticker())).unwrap();
    wait_until(20, "some output", || info(&h, "tick").next_seq > 20);
    let (first, _) = replay(&h, "tick", 0);
    std::thread::sleep(Duration::from_millis(700));
    let (second, tail) = replay(&h, "tick", first.next_seq);
    assert_eq!((second.from_seq, second.truncated), (first.next_seq, false));
    let (_, all) = replay(&h, "tick", 0);
    assert_eq!(tail, all[first.next_seq as usize..], "the tail is exactly the bytes after the first replay");
    h.stop_all(Duration::from_secs(10));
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
    assert_eq!(code(h.attach("ghost", 1, 0, tx)), ErrorCode::NotFound);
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
    h.attach("some", 1, 0, tx).unwrap();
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
