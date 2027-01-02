use super::auth::*;
use super::*;
use serde_json::json;
use std::collections::BTreeMap;

fn req(id: u64, cmd: Command) -> Frame {
    Frame::Req(Request { id, cmd })
}

/// The JSON a frame becomes, as a value, so tests state the wire format and not its key order.
fn wire(frame: &Frame) -> serde_json::Value {
    serde_json::from_slice(&encode(frame).unwrap()[4..]).unwrap()
}

fn roundtrip(frame: Frame) {
    let mut r = FrameReader::new();
    r.push(&encode(&frame).unwrap());
    assert_eq!(r.next_frame().unwrap(), Some(frame));
    assert_eq!(r.next_frame().unwrap(), None);
}

#[test]
fn every_command_has_the_wire_shape_of_the_spec_and_comes_back_equal() {
    let spawn = Spawn {
        session: "tab-1".into(),
        cols: 80,
        rows: 24,
        argv: vec!["claude".into(), "--resume".into(), "abc".into()],
        cwd: Some("/r/app".into()),
        env: BTreeMap::from([("CLAUDE_CONFIG_DIR".to_string(), "/p".to_string())]),
        env_remove: vec!["ANTHROPIC_API_KEY".into()],
        allow_env: None,
    };
    let cases = vec![
        (
            req(1, Command::Hello(Hello { proto: 1, token: "t".into(), client: "desktop".into(), version: "0.0.7".into() })),
            json!({ "t": "req", "id": 1, "cmd": "hello", "args": { "proto": 1, "token": "t", "client": "desktop", "version": "0.0.7" } }),
        ),
        (
            req(2, Command::Spawn(spawn)),
            json!({ "t": "req", "id": 2, "cmd": "spawn", "args": { "session": "tab-1", "cols": 80, "rows": 24, "argv": ["claude", "--resume", "abc"], "cwd": "/r/app", "env": { "CLAUDE_CONFIG_DIR": "/p" }, "envRemove": ["ANTHROPIC_API_KEY"] } }),
        ),
        (req(3, Command::Write(Write { session: "tab-1".into(), data: "ls\r".into() })), json!({ "t": "req", "id": 3, "cmd": "write", "args": { "session": "tab-1", "data": "ls\r" } })),
        (req(4, Command::Resize(Resize { session: "tab-1".into(), cols: 120, rows: 40 })), json!({ "t": "req", "id": 4, "cmd": "resize", "args": { "session": "tab-1", "cols": 120, "rows": 40 } })),
        (req(5, Command::Attach(Attach { session: "tab-1".into(), since_seq: 4096, answers_queries: true, window: true })), json!({ "t": "req", "id": 5, "cmd": "attach", "args": { "session": "tab-1", "sinceSeq": 4096, "answersQueries": true, "window": true } })),
        (req(6, Command::Detach(SessionRef { session: "tab-1".into() })), json!({ "t": "req", "id": 6, "cmd": "detach", "args": { "session": "tab-1" } })),
        (req(7, Command::Kill(SessionRef { session: "tab-1".into() })), json!({ "t": "req", "id": 7, "cmd": "kill", "args": { "session": "tab-1" } })),
        (req(8, Command::List(Empty {})), json!({ "t": "req", "id": 8, "cmd": "list", "args": {} })),
        (req(11, Command::Seen(Seen { session: "tab-1".into(), n: 7 })), json!({ "t": "req", "id": 11, "cmd": "seen", "args": { "session": "tab-1", "n": 7 } })),
        (req(9, Command::EventsTail(EventsTail { since_seq: 10, limit: 50 })), json!({ "t": "req", "id": 9, "cmd": "events.tail", "args": { "sinceSeq": 10, "limit": 50 } })),
        (req(10, Command::Shutdown(Shutdown { mode: ShutdownMode::Graceful })), json!({ "t": "req", "id": 10, "cmd": "shutdown", "args": { "mode": "graceful" } })),
    ];
    for (frame, want) in cases {
        assert_eq!(wire(&frame), want);
        roundtrip(frame);
    }
}

/// IKE-419: a host reads an `attach` of a newer app, and an app that says nothing of a window is sent everything.
#[test]
fn an_attach_with_a_field_nobody_knows_is_read_and_one_without_a_window_has_none() {
    let cmd: Command = serde_json::from_value(json!({ "cmd": "attach", "args": { "session": "s", "sinceSeq": 0, "somethingNew": true } })).unwrap();
    assert!(matches!(cmd, Command::Attach(a) if !a.window && a.answers_queries));
    assert!(serde_json::from_value::<Command>(json!({ "cmd": "seen", "args": { "session": "s" } })).is_err(), "a `seen` names its mark");
    // a push too large for a frame is dropped without a word: the largest skip is not, however its state is escaped
    let state = "\u{1b}".repeat(OUTPUT_CHUNK);
    assert!(encode(&Frame::Evt(Event::Skipped { session: "x".repeat(64), seq: u64::MAX, end: u64::MAX, bytes: u64::MAX, state })).is_ok());
}

#[test]
fn responses_and_events_have_the_wire_shape_of_the_spec() {
    let ok = Frame::Res(Response::ok(7, &SpawnOk { pid: Some(4242) }));
    assert_eq!(wire(&ok), json!({ "t": "res", "id": 7, "ok": true, "data": { "pid": 4242 } }));
    let err = Frame::Res(Response::err(7, ErrorCode::NotFound, "no session tab-9"));
    assert_eq!(wire(&err), json!({ "t": "res", "id": 7, "ok": false, "error": { "code": "not_found", "message": "no session tab-9" } }));
    let attach = Frame::Res(Response::ok(5, &AttachOk { from_seq: 100, truncated: true, next_seq: 9000 }));
    assert_eq!(wire(&attach), json!({ "t": "res", "id": 5, "ok": true, "data": { "fromSeq": 100, "truncated": true, "nextSeq": 9000 } }));
    let output = Frame::Evt(Event::Output { session: "tab-1".into(), seq: 4096, end: 4103, text: "héllo\n".into() });
    assert_eq!(wire(&output), json!({ "t": "evt", "type": "output", "session": "tab-1", "seq": 4096, "end": 4103, "text": "héllo\n" }));
    let exit = Frame::Evt(Event::Exit { session: "tab-1".into(), code: Some(0), signal: None });
    assert_eq!(wire(&exit), json!({ "t": "evt", "type": "exit", "session": "tab-1", "code": 0, "signal": null }));
    let state = Frame::Evt(Event::State { session: "tab-1".into(), desired: Desired::Stopped, observed: Observed::Running });
    assert_eq!(wire(&state), json!({ "t": "evt", "type": "state", "session": "tab-1", "desired": "stopped", "observed": "running" }));
    let host = Frame::Evt(Event::Host { state: HostState::Stopping });
    assert_eq!(wire(&host), json!({ "t": "evt", "type": "host", "state": "stopping" }));
    let mark = Frame::Evt(Event::Mark { session: "tab-1".into(), n: 7 });
    assert_eq!(wire(&mark), json!({ "t": "evt", "type": "mark", "session": "tab-1", "n": 7 }));
    let skipped = Frame::Evt(Event::Skipped { session: "tab-1".into(), seq: 4103, end: 9000, bytes: 4897, state: "\u{1b}[?2004h".into() });
    assert_eq!(wire(&skipped), json!({ "t": "evt", "type": "skipped", "session": "tab-1", "seq": 4103, "end": 9000, "bytes": 4897, "state": "\u{1b}[?2004h" }));
    for f in [ok, err, attach, output, exit, state, host, mark, skipped] {
        roundtrip(f);
    }
}

#[test]
fn a_session_info_uses_the_camel_case_of_the_spec() {
    let info = SessionInfo {
        session: "tab-1".into(),
        pid: Some(11),
        desired: Desired::Running,
        observed: Observed::Starting,
        started_at: "2026-12-02T09:00:00Z".into(),
        exited_at: None,
        exit_code: None,
        cols: 80,
        rows: 24,
        next_seq: 0,
        buffer_bytes: 0,
        argv0: "claude".into(),
        argv: vec!["claude".into(), "--resume".into(), "x".into()],
        cwd: Some("/r/app".into()),
    };
    let v = serde_json::to_value(&info).unwrap();
    for key in ["session", "pid", "desired", "observed", "startedAt", "exitedAt", "exitCode", "cols", "rows", "nextSeq", "bufferBytes", "argv0", "argv", "cwd"] {
        assert!(v.get(key).is_some(), "missing {key}");
    }
    assert_eq!(serde_json::from_value::<SessionInfo>(v).unwrap(), info);
}

#[test]
fn a_frame_in_pieces_or_in_a_pile_comes_out_whole_and_in_order() {
    let a = req(1, Command::List(Empty {}));
    let b = Frame::Evt(Event::Output { session: "s".into(), seq: 0, end: 5000, text: "x".repeat(5000) });
    let bytes = [encode(&a).unwrap(), encode(&b).unwrap()].concat();
    // byte by byte
    let mut r = FrameReader::new();
    let mut got = vec![];
    for byte in &bytes {
        r.push(&[*byte]);
        while let Some(f) = r.next_frame().unwrap() {
            got.push(f);
        }
    }
    assert_eq!(got, vec![a.clone(), b.clone()]);
    // both at once, then nothing left
    let mut r = FrameReader::new();
    r.push(&bytes);
    assert_eq!((r.next_frame().unwrap(), r.next_frame().unwrap(), r.next_frame().unwrap()), (Some(a), Some(b), None));
    // a header alone, then the rest
    let mut r = FrameReader::new();
    let one = encode(&req(2, Command::List(Empty {}))).unwrap();
    r.push(&one[..4]);
    assert_eq!(r.next_frame().unwrap(), None);
    r.push(&one[4..]);
    assert!(r.next_frame().unwrap().is_some());
}

#[test]
fn a_length_over_the_limit_is_refused_from_the_header_alone() {
    let mut r = FrameReader::new();
    r.push(&((MAX_FRAME as u32) + 1).to_be_bytes());
    assert_eq!(r.next_frame(), Err(FrameError::TooLarge(MAX_FRAME + 1)));
    // exactly the limit is only waiting for its body
    let mut r = FrameReader::new();
    r.push(&(MAX_FRAME as u32).to_be_bytes());
    assert_eq!(r.next_frame(), Ok(None));
    // a frame too big to send is not sent
    let big = Frame::Evt(Event::Output { session: "s".into(), seq: 0, end: 0, text: "x".repeat(MAX_FRAME) });
    assert!(matches!(encode(&big), Err(FrameError::TooLarge(_))));
}

#[test]
fn what_is_not_a_frame_of_this_protocol_is_an_error_not_a_panic() {
    let bad = |body: &[u8]| {
        let mut r = FrameReader::new();
        r.push(&(body.len() as u32).to_be_bytes());
        r.push(body);
        r.next_frame()
    };
    assert!(matches!(bad(b"not json"), Err(FrameError::Invalid(_))));
    assert!(matches!(bad(b""), Err(FrameError::Invalid(_))));
    assert!(matches!(bad(br#"{"t":"req","id":1,"cmd":"format_disk","args":{}}"#), Err(FrameError::Invalid(_))));
    assert!(matches!(bad(br#"{"t":"zap"}"#), Err(FrameError::Invalid(_))));
    assert!(matches!(bad(br#"{"t":"req","id":1,"cmd":"kill","args":{}}"#), Err(FrameError::Invalid(_))), "missing session");
    assert!(matches!(bad(br#"{"t":"req","cmd":"list","args":{}}"#), Err(FrameError::Invalid(_))), "missing id");
}

#[test]
fn blocking_read_and_write_agree_and_end_cleanly() {
    let frames = vec![req(1, Command::List(Empty {})), Frame::Res(Response::ok(1, &ListOk { sessions: vec![] }))];
    let mut wire = Vec::new();
    for f in &frames {
        write_frame(&mut wire, f).unwrap();
    }
    let mut src = std::io::Cursor::new(wire.clone());
    assert_eq!(read_frame(&mut src).unwrap(), Some(frames[0].clone()));
    assert_eq!(read_frame(&mut src).unwrap(), Some(frames[1].clone()));
    assert_eq!(read_frame(&mut src).unwrap(), None, "a clean end between frames");
    // the stream ends inside a frame
    let mut cut = std::io::Cursor::new(wire[..wire.len() - 3].to_vec());
    read_frame(&mut cut).unwrap();
    assert!(matches!(read_frame(&mut cut), Err(FrameError::Io(_))));
    // a header cut in two reads still counts as a header
    struct Dribble(Vec<u8>);
    impl std::io::Read for Dribble {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            if self.0.is_empty() {
                return Ok(0);
            }
            buf[0] = self.0.remove(0);
            Ok(1)
        }
    }
    assert_eq!(read_frame(&mut Dribble(wire[..wire.len() / 2].to_vec())).unwrap(), Some(frames[0].clone()));
}

#[test]
fn output_is_split_between_characters_and_seq_counts_bytes() {
    let text = "aé中😀".repeat(100); // 1, 2, 3 and 4 byte characters
    let events = split_output("tab-1", 1000, &text, 37);
    let mut seq = 1000;
    let mut joined = String::new();
    for e in &events {
        let Event::Output { session, seq: s, end, text: t } = e else { panic!("not output") };
        assert_eq!((session.as_str(), *s), ("tab-1", seq));
        assert!(t.len() <= 37 && !t.is_empty());
        seq += t.len() as u64;
        assert_eq!(*end, seq, "end is where the next chunk starts");
        joined.push_str(t);
    }
    assert_eq!(joined, text);
    assert_eq!(seq, 1000 + text.len() as u64);
    assert!(split_output("s", 0, "", 10).is_empty());
    // the worst case for JSON, every byte a control character, still fits in one frame
    let worst = "\u{1}".repeat(OUTPUT_CHUNK);
    for e in split_output("s", 0, &worst, OUTPUT_CHUNK) {
        assert!(encode(&Frame::Evt(e)).is_ok());
    }
}

#[test]
fn tokens_are_random_hex_and_compared_without_leaking_length() {
    let (a, b) = (new_token().unwrap(), new_token().unwrap());
    assert_eq!((a.len(), b.len()), (32, 32));
    assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
    assert_ne!(a, b);
    assert!(token_eq(&a, &a.clone()));
    assert!(!token_eq(&a, &b));
    assert!(!token_eq(&a, &a[..31]), "a prefix is not equal");
    assert!(!token_eq(&a[..31], &a));
    assert!(!token_eq("", &a));
    assert!(token_eq("", ""));
}

/// IKE-277: lengths are compared whole. Folded into a byte, a token and the same token padded with 256 NULs would look equal.
#[test]
fn a_token_and_the_same_token_padded_with_nul_bytes_to_a_length_256_longer_are_not_equal() {
    let a = new_token().unwrap();
    for pad in [1usize, 255, 256, 512] {
        let padded = format!("{a}{}", "\0".repeat(pad));
        assert!(!token_eq(&a, &padded), "{pad}");
        assert!(!token_eq(&padded, &a), "{pad}");
    }
    assert!(!token_eq("", &"\0".repeat(256)));
}

#[test]
fn hello_checks_the_token_before_the_protocol() {
    let hello = |token: &str, proto: u32| Hello { proto, token: token.into(), client: "desktop".into(), version: "0.0.7".into() };
    assert_eq!(check_hello(&hello("secret", PROTO), "secret"), Ok(()));
    let bad = check_hello(&hello("guess", PROTO), "secret").unwrap_err();
    assert_eq!((bad.code, bad.host_proto), (ErrorCode::BadToken, None));
    // a stranger with the wrong protocol learns nothing about it
    let both = check_hello(&hello("guess", PROTO + 1), "secret").unwrap_err();
    assert_eq!((both.code, both.host_proto), (ErrorCode::BadToken, None));
    // a friend with an old protocol is told which one to speak
    let old = check_hello(&hello("secret", PROTO + 1), "secret").unwrap_err();
    assert_eq!((old.code, old.host_proto), (ErrorCode::ProtoMismatch, Some(PROTO)));
    assert!(!bad.message.contains("secret") && !old.message.contains("secret"), "a message never holds the token");
}

#[test]
fn a_whole_handshake_over_the_wire() {
    // client side: a hello; host side: read it, check it, answer; client: read the answer
    let hello = Hello { proto: PROTO, token: "tok".into(), client: "desktop".into(), version: "0.0.7".into() };
    let mut to_host = Vec::new();
    write_frame(&mut to_host, &req(1, Command::Hello(hello))).unwrap();
    let Some(Frame::Req(Request { id, cmd: Command::Hello(h) })) = read_frame(&mut std::io::Cursor::new(to_host)).unwrap() else { panic!("not a hello") };
    let answer = match check_hello(&h, "tok") {
        Ok(()) => Response::ok(id, &HelloOk { proto: PROTO, host_version: "0.0.7".into(), pid: 7, sessions: vec![], caps: vec![], runtimes: vec![], nonce: None, host_uid: None, os: None }),
        Err(e) => Response::from_error(id, e),
    };
    let mut to_client = Vec::new();
    write_frame(&mut to_client, &Frame::Res(answer)).unwrap();
    let Some(Frame::Res(res)) = read_frame(&mut std::io::Cursor::new(to_client)).unwrap() else { panic!("not an answer") };
    assert!(res.ok && res.id == 1);
    let ok: HelloOk = serde_json::from_value(res.data.unwrap()).unwrap();
    assert_eq!((ok.proto, ok.pid), (PROTO, 7));
}

/// A link planted at `host.json.tmp` is replaced, not written through: its target keeps its content.
#[cfg(unix)]
#[test]
fn host_json_is_not_written_through_a_link_planted_at_its_temporary_name() {
    let dir = std::env::temp_dir().join(format!("iketerm-hostproto-link-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let victim = dir.join("victim");
    std::fs::write(&victim, "KEEP").unwrap();
    std::os::unix::fs::symlink(&victim, dir.join("host.json.tmp")).unwrap();
    let info = HostInfo { proto: PROTO, pid: 1, token: new_token().unwrap(), started_at: "x".into(), version: "0.0.1".into(), host_uid: None };
    write_host_info(&dir, &info).unwrap();
    assert_eq!(std::fs::read_to_string(&victim).unwrap(), "KEEP");
    assert_eq!(read_host_info(&dir), Some(info));
    assert!(!dir.join("host.json.tmp").exists());
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn host_json_is_written_whole_read_back_and_private() {
    let dir = std::env::temp_dir().join(format!("iketerm-hostproto-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    assert_eq!(read_host_info(&dir), None, "no file, no host");
    let info = HostInfo { proto: PROTO, pid: 4242, token: new_token().unwrap(), started_at: "2026-12-02T09:00:00Z".into(), version: "0.0.7".into(), host_uid: None };
    write_host_info(&dir, &info).unwrap();
    assert_eq!(read_host_info(&dir), Some(info.clone()));
    assert!(!dir.join("host.json.tmp").exists(), "the temporary file is gone");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(host_info_path(&dir)).unwrap().permissions().mode() & 0o777, 0o600);
    }
    // a second write replaces it
    let next = HostInfo { pid: 1, ..info };
    write_host_info(&dir, &next).unwrap();
    assert_eq!(read_host_info(&dir), Some(next));
    // a damaged file is no host
    std::fs::write(host_info_path(&dir), b"{").unwrap();
    assert_eq!(read_host_info(&dir), None);
    std::fs::remove_dir_all(&dir).unwrap();
}

/// AC12a, AC12c: `host.json` and `HelloOk` carry the host id when there is one; an older `host.json` and an older `HelloOk` (none) read as none.
#[test]
fn the_host_id_is_in_host_json_and_hello_ok_and_an_older_one_without_it_still_reads() {
    let dir = std::env::temp_dir().join(format!("iketerm-hostuid-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let uid = new_uuid().unwrap();
    let info = HostInfo { proto: PROTO, pid: 1, token: new_token().unwrap(), started_at: "2026-12-11T09:00:00Z".into(), version: "0.0.19".into(), host_uid: Some(uid.clone()) };
    write_host_info(&dir, &info).unwrap();
    let text = std::fs::read_to_string(host_info_path(&dir)).unwrap();
    assert!(text.contains(&format!("\"hostUid\":\"{uid}\"")), "{text}");
    assert_eq!(read_host_info(&dir), Some(info));
    // a host.json of a release before the id
    std::fs::write(host_info_path(&dir), br#"{"proto":1,"pid":4242,"token":"t","startedAt":"x","version":"0.0.18"}"#).unwrap();
    assert_eq!(read_host_info(&dir).map(|i| (i.pid, i.host_uid)), Some((4242, None)));
    std::fs::remove_dir_all(&dir).unwrap();
    // the answer of an older host reads in the new type, and a new one without an id writes no key
    let old: HelloOk = serde_json::from_value(serde_json::json!({ "proto": 1, "hostVersion": "0.0.18", "pid": 7, "sessions": [] })).unwrap();
    assert_eq!(old.host_uid, None);
    assert!(serde_json::to_value(&old).unwrap().get("hostUid").is_none());
    let new: HelloOk = serde_json::from_value(serde_json::json!({ "proto": 1, "hostVersion": "0.0.19", "pid": 7, "sessions": [], "hostUid": uid })).unwrap();
    assert_eq!(new.host_uid.as_deref(), Some(uid.as_str()));
}

/// V4 R12: `hello` says which system the host is on. A host before the field is not known; a value from a later host still reads.
#[test]
fn the_system_of_the_host_is_optional_in_its_hello() {
    let old = serde_json::json!({ "proto": 1, "hostVersion": "0.0.20", "pid": 7, "sessions": [] });
    let ok: HelloOk = serde_json::from_value(old.clone()).unwrap();
    assert_eq!(ok.os, None);
    assert!(serde_json::to_value(&ok).unwrap().get("os").is_none());
    for system in ["macos", "windows", "linux", "later-system"] {
        let mut wire = old.clone();
        wire["os"] = system.into();
        // a field this build does not know is passed over, as an older app passes over `os`
        wire["fromALaterHost"] = 1.into();
        let ok: HelloOk = serde_json::from_value(wire).unwrap();
        assert_eq!((ok.os.as_deref(), serde_json::to_value(&ok).unwrap()["os"].as_str()), (Some(system), Some(system)));
    }
}

/// The id is a version 4 UUID in the form `is_uuid` accepts; what is not that form is refused.
#[test]
fn a_new_uuid_is_version_4_lowercase_and_is_uuid_refuses_anything_else() {
    let a = new_uuid().unwrap();
    assert!(is_uuid(&a) && a.as_bytes()[14] == b'4' && matches!(a.as_bytes()[19], b'8' | b'9' | b'a' | b'b'), "{a}");
    assert_ne!(a, new_uuid().unwrap());
    for bad in ["", "x", &a.to_uppercase(), &a[..35], &format!("{a}0"), &a.replace('-', "_"), "0123456789abcdef0123456789abcdef0123", &format!("{}g", &a[..35]), &format!(" {}", &a[..35])] {
        assert!(!is_uuid(bad), "{bad:?}");
    }
}

fn sample_task() -> Task {
    Task {
        id: "tk-0123456789ab".into(),
        title: "Fix the login".into(),
        prompt: "p".into(),
        cwd: "/r/app".into(),
        repo: None,
        desired: TaskDesired::Active,
        observed: TaskObserved::New,
        created_at: "2026-12-03T09:00:00Z".into(),
        updated_at: "2026-12-03T09:00:00Z".into(),
        legacy: Some(Legacy { kind: "card".into(), id: "c1".into() }),
        grant: None,
        plan: None,
        run_root: false,
        run: None,
        decided_by: None,
        origin: None,
    }
}

#[test]
fn the_task_commands_have_the_wire_shape_of_the_spec_and_come_back_equal() {
    let cases = [
        (
            Command::TaskCreate(NewTask { title: "t".into(), prompt: "p".into(), cwd: "/r".into(), repo: None, legacy: None, grant: None }),
            json!({ "cmd": "task.create", "args": { "title": "t", "prompt": "p", "cwd": "/r", "repo": null, "legacy": null } }),
        ),
        (Command::TaskGet(IdRef { id: "tk-1".into() }), json!({ "cmd": "task.get", "args": { "id": "tk-1" } })),
        (
            Command::TaskList(TaskList { observed: Some(TaskObserved::Running), limit: Some(20), before: None }),
            json!({ "cmd": "task.list", "args": { "observed": "running", "limit": 20, "before": null } }),
        ),
        (Command::TaskCancel(IdRef { id: "tk-1".into() }), json!({ "cmd": "task.cancel", "args": { "id": "tk-1" } })),
        (Command::TaskWatch(Empty {}), json!({ "cmd": "task.watch", "args": {} })),
        (
            Command::ExecutionStart(ExecutionStart {
                task: "tk-1".into(),
                session: Some("ex-tab".into()),
                cols: Some(80),
                rows: Some(24),
                argv: vec!["claude".into()],
                claude_session: Some("c-1".into()),
                ..Default::default()
            }),
            json!({ "cmd": "execution.start", "args": {
                "task": "tk-1", "session": "ex-tab", "cols": 80, "rows": 24, "argv": ["claude"], "cwd": null, "env": {}, "envRemove": [], "claudeSession": "c-1",
                "runtime": null, "mode": null, "model": null, "permissions": null, "limits": null, "resume": null, "prompt": null, "account": null
            } }),
        ),
        (Command::ExecutionCancel(IdRef { id: "ex-1".into() }), json!({ "cmd": "execution.cancel", "args": { "id": "ex-1" } })),
        (
            Command::RuntimeEvent(RuntimeEventArgs { execution: "ex-1".into(), event: "Notification".into(), session_id: Some("s".into()), notification_type: Some("idle_prompt".into()) }),
            json!({ "cmd": "runtime.event", "args": { "execution": "ex-1", "event": "Notification", "sessionId": "s", "notificationType": "idle_prompt" } }),
        ),
        // V2-4 (AC145): the three use commands, and a start that names a use
        (Command::WorkflowUseList(Empty {}), json!({ "cmd": "workflow_use.list", "args": {} })),
        (Command::WorkflowUseDelete(RecordDelete { id: "wu-0123456789ab".into(), version: 3 }), json!({ "cmd": "workflow_use.delete", "args": { "id": "wu-0123456789ab", "version": 3 } })),
    ];
    for (cmd, expected) in cases {
        let frame = req(7, cmd);
        let mut want = expected;
        want["t"] = json!("req");
        want["id"] = json!(7);
        assert_eq!(wire(&frame), want);
        roundtrip(frame);
    }
}

#[test]
fn a_task_and_its_execution_are_camel_case_on_the_wire() {
    let t = serde_json::to_value(sample_task()).unwrap();
    assert_eq!(t["createdAt"], "2026-12-03T09:00:00Z");
    assert_eq!((t["desired"].as_str(), t["observed"].as_str()), (Some("active"), Some("new")));
    assert_eq!(t["legacy"], json!({ "kind": "card", "id": "c1" }));
    let e = Execution {
        id: "ex-1".into(),
        task_id: "tk-1".into(),
        attempt: 1,
        session: "s".into(),
        desired: ExecutionDesired::Running,
        observed: ExecutionObserved::Lost,
        claude_session: None,
        started_at: "2026-12-03T09:00:00Z".into(),
        ended_at: None,
        exit_code: None,
        runtime: "terminal".into(),
        mode: RunMode::Terminal,
        runtime_session: None,
        cost_usd: None,
        turns: None,
        result: None,
        denied: vec![],
        outcome: None,
        failure: None,
        limit_kind: None,
        limit_resets_at: None,
        run_phase: None,
        decided_by: None,
        fenced: None,
        env_dropped: None,
        agent_id: None,
        agent_version: None,
    };
    let v = serde_json::to_value(&e).unwrap();
    assert_eq!((v["taskId"].as_str(), v["observed"].as_str(), v["claudeSession"].is_null()), (Some("tk-1"), Some("lost"), true));
    assert_eq!(serde_json::from_value::<Execution>(v).unwrap(), e);
}

#[test]
fn a_grant_and_the_gate_commands_have_their_wire_shape_and_an_older_task_reads_without_a_grant() {
    let grant = Grant {
        runtimes: vec!["claude".into()],
        modes: vec![RunMode::Headless],
        model: Some("m".into()),
        permission_modes: vec!["plan".into()],
        allow: vec!["Read".into()],
        deny: vec!["Bash".into()],
        limits: LimitsArg { max_turns: Some(3), max_budget_usd: Some(0.5), max_seconds: Some(60) },
        dirs: vec!["/x".into()],
        gates: vec![GateKind::BeforeRun, GateKind::AfterResult],
    };
    let new = Command::TaskCreate(NewTask { title: "t".into(), prompt: "p".into(), cwd: "/r".into(), repo: None, legacy: None, grant: Some(grant.clone()) });
    let w = serde_json::to_value(&new).unwrap();
    assert_eq!(
        w["args"]["grant"],
        json!({
            "runtimes": ["claude"], "modes": ["headless"], "model": "m", "permissionModes": ["plan"], "allow": ["Read"], "deny": ["Bash"],
            "limits": { "maxTurns": 3, "maxBudgetUsd": 0.5, "maxSeconds": 60 }, "dirs": ["/x"], "gates": ["before_run", "after_result"]
        })
    );
    assert_eq!(serde_json::from_value::<Command>(w).unwrap(), new);
    // an empty grant is all defaults, and no grant is no key
    assert_eq!(serde_json::from_value::<Grant>(json!({})).unwrap(), Grant::default());
    assert!(serde_json::to_value(Command::TaskCreate(NewTask { title: "t".into(), prompt: "p".into(), cwd: "/r".into(), repo: None, legacy: None, grant: None })).unwrap()["args"].get("grant").is_none());
    // a Task from a host or a database from before has no `grant`
    let mut t = serde_json::to_value(sample_task()).unwrap();
    t.as_object_mut().unwrap().remove("grant");
    assert_eq!(serde_json::from_value::<Task>(t).unwrap().grant, None);
    let list = Command::GateList(GateList { task: Some("tk-1".into()), state: Some(GateState::Pending), limit: None });
    assert_eq!(serde_json::to_value(&list).unwrap(), json!({ "cmd": "gate.list", "args": { "task": "tk-1", "state": "pending", "limit": null } }));
    let decide = Command::GateDecide(GateDecide { id: "gt-1".into(), approve: false, ..Default::default() });
    assert_eq!(serde_json::to_value(&decide).unwrap(), json!({ "cmd": "gate.decide", "args": { "id": "gt-1", "approve": false } }));
    assert_eq!(serde_json::to_value(ErrorCode::GateRequired).unwrap(), "gate_required");
    assert_eq!(serde_json::to_value(ErrorCode::Forbidden).unwrap(), "forbidden");
    // a push from a host of before reads without a gate; one with a gate carries it
    let old = json!({ "t": "evt", "type": "task_event", "kind": "task.created", "task": serde_json::to_value(sample_task()).unwrap(), "execution": null });
    let Frame::Evt(Event::TaskEvent { gate, .. }) = serde_json::from_value(old).unwrap() else { panic!("not a task event") };
    assert!(gate.is_none());
}

#[test]
fn a_task_event_is_pushed_with_its_kind_and_the_execution_it_is_about() {
    let evt = Frame::Evt(Event::TaskEvent { kind: "task.created".into(), task: Box::new(sample_task()), execution: None, gate: None, plan: None, run: None });
    let w = wire(&evt);
    assert_eq!((w["t"].as_str(), w["type"].as_str(), w["kind"].as_str()), (Some("evt"), Some("task_event"), Some("task.created")));
    assert_eq!(w["task"]["id"], "tk-0123456789ab");
    roundtrip(evt);
}

#[test]
fn a_hello_answer_from_before_caps_reads_as_no_caps_and_a_new_one_lists_them() {
    let old = json!({ "proto": 1, "hostVersion": "0.0.9", "pid": 9, "sessions": [] });
    assert!(serde_json::from_value::<HelloOk>(old).unwrap().caps.is_empty());
    let new = HelloOk { proto: PROTO, host_version: "0.0.10".into(), pid: 9, sessions: vec![], caps: vec![CAP_TASKS.into()], runtimes: vec![], nonce: None, host_uid: None, os: None };
    assert_eq!(serde_json::to_value(&new).unwrap()["caps"], json!(["tasks"]));
}

#[test]
fn an_execution_from_a_host_before_phase_two_reads_as_a_terminal_run_and_a_new_one_has_its_new_fields() {
    let old = json!({
        "id": "ex-1", "taskId": "tk-1", "attempt": 1, "session": "s", "desired": "running", "observed": "exited",
        "claudeSession": "c", "startedAt": "x", "endedAt": null, "exitCode": 0
    });
    let e: Execution = serde_json::from_value(old).unwrap();
    assert_eq!((e.runtime.as_str(), e.mode, e.runtime_session, e.cost_usd, e.result, e.denied.len()), ("terminal", RunMode::Terminal, None, None, None, 0));
    let new = Execution { runtime: "claude".into(), mode: RunMode::Headless, runtime_session: Some("rs".into()), cost_usd: Some(0.1), turns: Some(2), result: Some("r".into()), denied: vec!["Bash".into()], ..e };
    let v = serde_json::to_value(&new).unwrap();
    assert_eq!((v["runtime"].as_str(), v["mode"].as_str(), v["runtimeSession"].as_str(), v["costUsd"].as_f64(), v["turns"].as_u64()), (Some("claude"), Some("headless"), Some("rs"), Some(0.1), Some(2)));
    assert_eq!(serde_json::from_value::<Execution>(v).unwrap(), new);
}

#[test]
fn a_runtime_event_needs_only_its_execution_and_event() {
    let c: Command = serde_json::from_value(json!({ "cmd": "runtime.event", "args": { "execution": "ex-1", "event": "Stop" } })).unwrap();
    assert_eq!(c, Command::RuntimeEvent(RuntimeEventArgs { execution: "ex-1".into(), event: "Stop".into(), session_id: None, notification_type: None }));
}

#[test]
fn the_plan_commands_and_a_plan_have_their_wire_shape_and_a_list_leaves_out_the_steps() {
    let propose = Command::PlanPropose(PlanPropose { task: "tk-1".into(), runtime: Some("claude".into()), model: Some("m".into()), account: None, env: BTreeMap::new(), env_remove: vec![] });
    assert_eq!(
        serde_json::to_value(&propose).unwrap(),
        json!({ "cmd": "plan.propose", "args": { "task": "tk-1", "runtime": "claude", "model": "m", "account": null, "env": {}, "envRemove": [] } })
    );
    // only the Task is needed
    let c: Command = serde_json::from_value(json!({ "cmd": "plan.propose", "args": { "task": "tk-1" } })).unwrap();
    assert_eq!(c, Command::PlanPropose(PlanPropose { task: "tk-1".into(), ..Default::default() }));
    assert_eq!(serde_json::to_value(Command::PlanGet(IdRef { id: "pl-1".into() })).unwrap(), json!({ "cmd": "plan.get", "args": { "id": "pl-1" } }));
    let list = Command::PlanList(PlanList { task: Some("tk-1".into()), state: Some(PlanState::Proposed), limit: None });
    assert_eq!(serde_json::to_value(&list).unwrap(), json!({ "cmd": "plan.list", "args": { "task": "tk-1", "state": "proposed", "limit": null } }));
    let plan = Plan {
        id: "pl-1".into(),
        task_id: "tk-1".into(),
        state: PlanState::Proposed,
        execution: Some("ex-1".into()),
        created_at: "t".into(),
        decided_at: None,
        decided_by: None,
        steps: vec![Step::new("a", "A", "p", vec!["b".into()], true)],
    };
    assert_eq!(
        serde_json::to_value(&plan).unwrap(),
        json!({ "id": "pl-1", "taskId": "tk-1", "state": "proposed", "execution": "ex-1", "createdAt": "t", "steps": [{ "key": "a", "title": "A", "prompt": "p", "dependsOn": ["b"], "gate": true, "state": "pending" }] })
    );
    let listed = Plan { steps: vec![], ..plan.clone() };
    assert!(serde_json::to_value(&listed).unwrap().get("steps").is_none(), "a list has no steps key");
    assert_eq!(serde_json::from_value::<Plan>(serde_json::to_value(&listed).unwrap()).unwrap(), listed);
    for (s, w) in [(PlanState::Proposed, "proposed"), (PlanState::Approved, "approved"), (PlanState::Running, "running"), (PlanState::Done, "done"), (PlanState::Failed, "failed"), (PlanState::Cancelled, "cancelled")] {
        assert_eq!((serde_json::to_value(s).unwrap(), PlanState::parse(w)), (json!(w), Some(s)));
    }
}

#[test]
fn a_plan_decision_a_cancel_and_a_task_of_a_step_have_their_wire_shape() {
    let c: Command = serde_json::from_value(json!({ "cmd": "plan.decide", "args": { "id": "pl-1", "approve": true } })).unwrap();
    assert_eq!(c, Command::PlanDecide(PlanDecide { id: "pl-1".into(), approve: true, ..Default::default() }));
    let full = Command::PlanDecide(PlanDecide {
        id: "pl-1".into(),
        approve: true,
        runtime: Some("claude".into()),
        model: Some("m".into()),
        account: None,
        env: BTreeMap::from([("A".to_string(), "b".to_string())]),
        env_remove: vec!["X".into()],
        permissions: Some(PermissionsArg { mode: Some("acceptEdits".into()), allow: vec!["Edit".into()], deny: vec![] }),
        limits: Some(LimitsArg { max_turns: Some(5), max_budget_usd: None, max_seconds: None }),
        max_parallel: Some(3),
        placement: Some(Placement { host: Some("local".into()), cwd: Some("/r/app".into()) }),
    });
    let w = serde_json::to_value(&full).unwrap();
    assert_eq!(w["cmd"], "plan.decide");
    assert_eq!((w["args"]["maxParallel"].clone(), w["args"]["envRemove"].clone(), w["args"]["permissions"]["mode"].clone()), (json!(3), json!(["X"]), json!("acceptEdits")));
    assert_eq!(w["args"]["placement"], json!({ "host": "local", "cwd": "/r/app" }));
    // no placement is no key, and a placement with nothing in it is the local host in the Task's folder
    assert!(serde_json::to_value(Command::PlanDecide(PlanDecide { id: "pl-1".into(), approve: true, ..Default::default() })).unwrap()["args"].get("placement").is_none());
    assert_eq!(serde_json::from_value::<Placement>(json!({})).unwrap(), Placement::default());
    assert_eq!(serde_json::from_value::<Command>(w).unwrap(), full);
    assert_eq!(serde_json::to_value(Command::PlanCancel(IdRef { id: "pl-1".into() })).unwrap(), json!({ "cmd": "plan.cancel", "args": { "id": "pl-1" } }));
    // a step says where it stands; a Task says which step it is for, and a Task that is not one has no `plan` key
    for (s, w) in [(StepState::Pending, "pending"), (StepState::Running, "running"), (StepState::Succeeded, "succeeded"), (StepState::Failed, "failed"), (StepState::Skipped, "skipped"), (StepState::Cancelled, "cancelled")] {
        assert_eq!((serde_json::to_value(s).unwrap(), StepState::parse(w)), (json!(w), Some(s)));
    }
    let mut step = Step::new("a", "A", "p", vec![], false);
    assert_eq!(serde_json::to_value(&step).unwrap(), json!({ "key": "a", "title": "A", "prompt": "p", "dependsOn": [], "gate": false, "state": "pending" }));
    step.task = Some("tk-2".into());
    step.note = Some("why".into());
    assert_eq!(serde_json::to_value(&step).unwrap()["task"], "tk-2");
    // a step from a host of before has no state: it has not started
    let old: Step = serde_json::from_value(json!({ "key": "a", "title": "A", "prompt": "p", "dependsOn": [], "gate": false })).unwrap();
    assert_eq!(old, Step::new("a", "A", "p", vec![], false));
    let mut t = sample_task();
    assert!(serde_json::to_value(&t).unwrap().get("plan").is_none());
    t.plan = Some(PlanLink { plan: "pl-1".into(), step: "a".into() });
    assert_eq!(serde_json::to_value(&t).unwrap()["plan"], json!({ "plan": "pl-1", "step": "a" }));
    // a push of a plan carries it without steps
    let plan = Plan { id: "pl-1".into(), task_id: "tk-1".into(), state: PlanState::Running, execution: None, created_at: "t".into(), decided_at: Some("d".into()), decided_by: Some("desktop".into()), steps: vec![] };
    let evt = Frame::Evt(Event::TaskEvent { kind: "plan.step".into(), task: Box::new(sample_task()), execution: None, gate: None, plan: Some(Box::new(plan)), run: None });
    let w = wire(&evt);
    assert_eq!((w["plan"]["state"].as_str(), w["plan"]["decidedBy"].as_str(), w["plan"].get("steps").is_none()), (Some("running"), Some("desktop"), true));
    roundtrip(evt);
}

#[test]
fn the_workflow_commands_have_their_wire_shape_and_read_the_desktops_framework_json() {
    let roles = json!([{ "id": "dev", "name": "Dev", "summary": "s", "instruction": "i", "mcp": [], "avoidMcp": ["x"], "inputs": "", "outputs": "", "done": "", "keys": ["dev"], "skills": [{ "scope": "global", "name": "tdd" }], "builtin": true }]);
    let workflows = json!([{ "id": "wf-1", "name": "Ship", "description": "", "builtin": true, "stages": [
        { "id": "s1", "name": "Build", "arrangement": "parallel", "mode": "manual", "steps": [{ "id": "a", "role": "dev", "task": "t" }], "fixLoop": { "fixer": "dev", "max": 2 }, "gate": "G" },
        { "id": "s2", "name": "Test", "arrangement": "sequence", "mode": "auto", "steps": [{ "id": "b", "role": "dev", "task": "t" }], "fixLoop": null, "gate": "" }] }]);
    let c: Command = serde_json::from_value(json!({ "cmd": "framework.import", "args": { "roles": roles, "workflows": workflows } })).unwrap();
    let Command::FrameworkImport(fi) = &c else { panic!() };
    assert_eq!((fi.roles[0].avoid_mcp.clone(), fi.roles[0].skills.as_ref().unwrap()[0].scope.as_str(), fi.roles[0].builtin), (vec!["x".to_string()], "global", Some(true)));
    assert_eq!((fi.workflows[0].stages[0].arrangement, fi.workflows[0].stages[0].mode, fi.workflows[0].stages[1].fix_loop.clone()), (Arrangement::Parallel, StageMode::Manual, None));
    let req = |cmd: Command| Frame::Req(Request { id: 1, cmd });
    assert_eq!(wire(&req(c.clone()))["cmd"], "framework.import");
    roundtrip(req(c));
    // a role needs only an id and a name; a field it does not know is refused, not dropped
    let c: Command = serde_json::from_value(json!({ "cmd": "role.save", "args": { "id": "dev", "name": "Dev" } })).unwrap();
    assert_eq!(c, Command::RoleSave(Role { id: "dev".into(), name: "Dev".into(), ..Default::default() }));
    assert!(serde_json::from_value::<Command>(json!({ "cmd": "role.save", "args": { "id": "dev", "name": "Dev", "admin": true } })).is_err());
    let step_extra = json!({ "id": "s", "name": "S", "arrangement": "sequence", "mode": "auto", "steps": [{ "id": "a", "role": "dev", "task": "t", "grant": {} }] });
    assert!(serde_json::from_value::<Stage>(step_extra).is_err(), "a step cannot carry what the shape does not have");
    for (cmd, args) in [("workflow.get", json!({ "id": "wf-1" })), ("workflow.export", json!({ "id": "wf-1" })), ("workflow.delete", json!({ "id": "wf-1" })), ("role.delete", json!({ "id": "dev" }))] {
        let c: Command = serde_json::from_value(json!({ "cmd": cmd, "args": args })).unwrap();
        assert_eq!(wire(&req(c))["cmd"], cmd);
    }
    let _: Command = serde_json::from_value(json!({ "cmd": "workflow.list", "args": {} })).unwrap();
    let bundle = WorkflowBundle { version: SCHEMA_VERSION, workflow: serde_json::from_value(workflows[0].clone()).unwrap(), roles: vec![] };
    roundtrip(req(Command::WorkflowImport(bundle)));
}


#[test]
fn the_run_commands_have_their_wire_shape_and_a_run_comes_back_equal() {
    let req = |cmd: Command| Frame::Req(Request { id: 1, cmd });
    let c: Command = serde_json::from_value(json!({ "cmd": "wfrun.start", "args": { "workflow": "wf-1", "task": "fix it", "cwd": "/r/app", "maxParallel": 3, "envRemove": ["X"], "grant": { "deny": ["Bash"] } } })).unwrap();
    let Command::WfRunStart(a) = &c else { panic!() };
    assert_eq!((a.workflow.as_str(), a.ticket.as_str(), a.max_parallel, a.env_remove.clone(), a.grant.as_ref().unwrap().deny.clone()), ("wf-1", "", Some(3), vec!["X".to_string()], vec!["Bash".to_string()]));
    assert_eq!(wire(&req(c.clone()))["cmd"], "wfrun.start");
    roundtrip(req(c));
    // a field it does not know is refused, not dropped: a start cannot carry what the shape does not have
    assert!(serde_json::from_value::<Command>(json!({ "cmd": "wfrun.start", "args": { "workflow": "w", "task": "t", "cwd": "/r", "steps": [] } })).is_err());
    for (cmd, args) in [("wfrun.get", json!({ "id": "wr-1" })), ("wfrun.nodes", json!({ "id": "wr-1" })), ("wfrun.node_text", json!({ "id": "wr-1", "node": "s:a" })), ("wfrun.compare", json!({ "id": "wr-1", "with": "wr-2" })), ("wfrun.cancel", json!({ "id": "wr-1" })), ("wfrun.resume", json!({ "id": "wr-1" })), ("eval.stats", json!({ "days": 30, "by": "role" })), ("note.list", json!({ "repo": "/r" })), ("note.add", json!({ "repo": "/r", "text": "t" })), ("note.update", json!({ "id": "nt-1", "text": "t" })), ("note.delete", json!({ "id": "nt-1" })), ("host.load", json!({ "cwd": "/r" })), ("wfrun.list", json!({ "workflow": "wf-1", "state": "failed", "limit": 5 }))] {
        let c: Command = serde_json::from_value(json!({ "cmd": cmd, "args": args })).unwrap();
        assert_eq!(wire(&req(c.clone()))["cmd"], cmd);
        roundtrip(req(c));
    }
    let run = WorkflowRun {
        failed_checks: Default::default(), node: None,
        id: "wr-1".into(),
        workflow_id: "wf-1".into(),
        name: "Ship".into(),
        task_id: "tk-1".into(),
        state: RunState::Running,
        ticket: "IKE-9".into(),
        created_at: "t".into(),
        ended_at: None,
        decided_by: "desktop".into(),
        origin: None,
        end_reason: None,
        workflow_use: None,
        department: None,
        team: None,
        trace: RunTrace { branch: Some("b1".into()), live_test: Some("pass".into()), ..Default::default() },
        settings: Some(RunSettings { model: Some("haiku".into()), effort: Some("low".into()), limits: Some(LimitsArg { max_turns: Some(25), max_budget_usd: None, max_seconds: Some(600) }), ..Default::default() }),
        progress: Some(RunProgress { done: 0, total: 1 }),
        stages: vec![RunStage { condition: None, passed_over: false, checks: Default::default(), check_fixes: Default::default(), id: "s1".into(), name: "Build".into(), state: StepState::Running, round: 1, manual: true, note: None, steps: vec![RunStep { id: "a".into(), role: "dev".into(), task: Some("tk-2".into()), state: StepState::Running, note: None, retry: None }], loop_tasks: vec![] }],
    };
    let w = serde_json::to_value(&run).unwrap();
    assert_eq!((w["workflowId"].as_str(), w["state"].as_str(), w["trace"]["liveTest"].as_str(), w["trace"].get("commit").is_none(), w.get("endedAt").is_none()), (Some("wf-1"), Some("running"), Some("pass"), true, true));
    assert_eq!(w["stages"][0]["steps"][0]["task"], "tk-2");
    // how the run was started: camelCase, and what is not there is not sent (a run from before has no `settings` at all)
    assert_eq!(w["settings"], json!({ "limits": { "maxTurns": 25, "maxBudgetUsd": null, "maxSeconds": 600 }, "model": "haiku", "effort": "low" }));
    assert!(serde_json::to_value(WorkflowRun { settings: None, ..run.clone() }).unwrap().get("settings").is_none());
    assert_eq!((w["stages"][0]["round"].as_u64(), w["stages"][0]["manual"].as_bool()), (Some(1), Some(true)));
    // how far the run got goes with a list and a push; a host that does not say it is read as none
    assert_eq!(w["progress"], json!({ "done": 0, "total": 1 }));
    assert!(serde_json::to_value(WorkflowRun { progress: None, ..run.clone() }).unwrap().get("progress").is_none());
    // the reason a kill switch ended the run (V1-7) is sent only when there is one, and a run of a host from before reads as none
    assert!(w.get("endReason").is_none());
    let stopped = serde_json::to_value(WorkflowRun { end_reason: Some("stop".into()), ..run.clone() }).unwrap();
    assert_eq!(stopped["endReason"], "stop");
    assert_eq!(serde_json::from_value::<WorkflowRun>(stopped).unwrap().end_reason.as_deref(), Some("stop"));
    assert_eq!(serde_json::from_value::<WorkflowRun>(w.clone()).unwrap().end_reason, None);
    // a push carries the run without stages, and a Task made for a step says which one
    let evt = Frame::Evt(Event::TaskEvent { kind: "wfrun.step".into(), task: Box::new(sample_task()), execution: None, gate: None, plan: None, run: Some(Box::new(WorkflowRun { stages: vec![], ..run })) });
    assert_eq!(wire(&evt)["run"]["stages"], json!([]));
    roundtrip(evt);
    let mut t = sample_task();
    t.run = Some(RunLink { run: "wr-1".into(), stage: "s1".into(), step: "a".into(), round: 2 });
    assert_eq!(serde_json::to_value(&t).unwrap()["run"], json!({ "run": "wr-1", "stage": "s1", "step": "a", "round": 2 }));
    assert!(serde_json::to_value(sample_task()).unwrap().get("run").is_none());
}

#[test]
fn the_stage_done_command_the_stage_gate_and_defects_left_have_their_wire_shape() {
    let req = |cmd: Command| Frame::Req(Request { id: 1, cmd });
    let c: Command = serde_json::from_value(json!({ "cmd": "wfrun.stage_done", "args": { "id": "wr-1", "stage": "s2", "ok": false, "note": "refused" } })).unwrap();
    assert_eq!(c, Command::WfRunStageDone(WfStageDone { id: "wr-1".into(), stage: "s2".into(), ok: false, note: Some("refused".into()) }));
    assert_eq!(wire(&req(c.clone()))["cmd"], "wfrun.stage_done");
    roundtrip(req(c));
    let c: Command = serde_json::from_value(json!({ "cmd": "wfrun.stage_done", "args": { "id": "wr-1", "stage": "s2", "ok": true } })).unwrap();
    assert!(matches!(c, Command::WfRunStageDone(WfStageDone { note: None, .. })));
    assert!(serde_json::from_value::<Command>(json!({ "cmd": "wfrun.stage_done", "args": { "id": "wr-1", "stage": "s2", "ok": true, "force": 1 } })).is_err());
    // a gate that ends a stage says which run and stage; one of a Task says nothing of them
    let gate = Gate { passed_over: vec![], check_fix: None, id: "gt-1".into(), task_id: "tk-1".into(), kind: GateKind::Stage, state: GateState::Pending, execution: None, created_at: "t".into(), decided_at: None, decided_by: None, run: Some("wr-1".into()), stage: Some("s1".into()), label: Some("Review".into()), push: None };
    let w = serde_json::to_value(&gate).unwrap();
    assert_eq!((w["kind"].as_str(), w["run"].as_str(), w["stage"].as_str(), w["label"].as_str()), (Some("stage"), Some("wr-1"), Some("s1"), Some("Review")));
    let plain = Gate { kind: GateKind::BeforeRun, run: None, stage: None, label: None, ..gate };
    let w = serde_json::to_value(&plain).unwrap();
    assert!(w.get("run").is_none() && w.get("stage").is_none() && w.get("label").is_none());
    assert_eq!(serde_json::from_value::<Gate>(w).unwrap(), plain, "a gate of Phase 3 reads as before");
    // a stage that ran out of fixes is `defects_left`, and a Task made before rounds were is in round 0
    assert_eq!(serde_json::to_value(StepState::DefectsLeft).unwrap(), "defects_left");
    assert_eq!(serde_json::from_value::<RunLink>(json!({ "run": "r", "stage": "s", "step": "a" })).unwrap().round, 0);
    assert_eq!(serde_json::from_value::<RunStage>(json!({ "id": "s", "name": "S", "state": "defects_left", "steps": [] })).unwrap().round, 0);
}

/// IKE-273: a push gate's payload, the binding of a decision and the stage's `push` keep older peers reading what they read before.
#[test]
fn a_push_gate_and_its_commands_round_trip_and_what_is_off_has_no_key() {
    let push = PushGate {
        remote: "https://host/x.git".into(),
        branch: "fix/a".into(),
        new_branch: true,
        base: "origin/main".into(),
        head: "a".repeat(40),
        stamp: "s".into(),
        text_hash: "h".into(),
        rev: 2,
        commits: vec![PushCommit { hash: "abc1234".into(), subject: "Fix".into(), author: "t".into() }],
        total: 1,
        paths: vec![PushPath { path: ".github/workflows/x.yml".into(), committed: true, uncommitted: false, ci: true }],
        paths_total: 1,
        added: 3,
        removed: 1,
        ci: true,
        title: "Fix".into(),
        body: "Body".into(),
        blocked: None,
        pushing: false,
        committed: None,
        pushed: None,
        url: Some("https://host/x/pull/1".into()),
        error: None,
    };
    let w = serde_json::to_value(&push).unwrap();
    assert_eq!((w["newBranch"].as_bool(), w["textHash"].as_str(), w["pathsTotal"].as_u64(), w["paths"][0]["uncommitted"].as_bool()), (Some(true), Some("h"), Some(1), Some(false)));
    assert!(w.get("blocked").is_none() && w.get("committed").is_none() && w.get("error").is_none());
    assert_eq!(serde_json::from_value::<PushGate>(w).unwrap(), push);
    let gate = Gate { passed_over: vec![], check_fix: None, id: "gt-1".into(), task_id: "tk-1".into(), kind: GateKind::Stage, state: GateState::Pending, execution: None, created_at: "t".into(), decided_at: None, decided_by: None, run: Some("wr-1".into()), stage: Some("s1".into()), label: Some("Push".into()), push: Some(push) };
    assert_eq!(serde_json::from_value::<Gate>(serde_json::to_value(&gate).unwrap()).unwrap(), gate);
    // a decision without the binding is the decision of before, on the wire too
    let plain = Command::GateDecide(GateDecide { id: "gt-1".into(), approve: true, ..Default::default() });
    assert_eq!(serde_json::to_value(&plain).unwrap(), json!({ "cmd": "gate.decide", "args": { "id": "gt-1", "approve": true } }));
    let bound: Command = serde_json::from_value(json!({ "cmd": "gate.decide", "args": { "id": "gt-1", "approve": true, "head": "a", "stamp": "s", "textHash": "h" } })).unwrap();
    assert_eq!(bound, Command::GateDecide(GateDecide { id: "gt-1".into(), approve: true, head: Some("a".into()), stamp: Some("s".into()), text_hash: Some("h".into()) }));
    let edit = req(1, Command::GatePushEdit(GatePushEdit { id: "gt-1".into(), title: "T".into(), body: "B".into(), branch: Some("fix/b".into()) }));
    assert_eq!(wire(&edit)["cmd"], "gate.push_edit");
    roundtrip(edit);
    let retry = req(2, Command::GatePushRetry(IdRef { id: "gt-1".into() }));
    assert_eq!(wire(&retry)["cmd"], "gate.push_retry");
    roundtrip(retry);
    let short: Command = serde_json::from_value(json!({ "cmd": "gate.push_edit", "args": { "id": "gt-1", "title": "T" } })).unwrap();
    assert!(matches!(short, Command::GatePushEdit(GatePushEdit { ref body, branch: None, .. }) if body.is_empty()));
    // a stage of before parses; one with push off writes no key; an unknown key is still refused
    let stage: Stage = serde_json::from_value(json!({ "id": "s", "name": "S", "arrangement": "sequence", "mode": "auto", "steps": [] })).unwrap();
    assert!(!stage.push);
    assert!(serde_json::to_value(&stage).unwrap().get("push").is_none());
    let on = Stage { push: true, ..stage };
    assert_eq!(serde_json::to_value(&on).unwrap()["push"], true);
    assert!(serde_json::from_value::<Stage>(json!({ "id": "s", "name": "S", "arrangement": "sequence", "mode": "auto", "steps": [], "pushIt": true })).is_err());
    // a review and a pull request of an older peer read without a head
    assert_eq!(serde_json::from_value::<ReviewOk>(json!({ "cwd": "/", "branch": null, "base": null, "bases": [], "onBase": false, "blocked": null, "ahead": 0, "files": [], "forge": null, "stamp": "" })).unwrap().head, "");
    let pr: ReviewPrCreate = serde_json::from_value(json!({ "task": "tk", "stamp": "s", "base": "origin/main", "title": "T" })).unwrap();
    assert_eq!((pr.head, pr.remote), (None, None));
    // the push address the review shows, and none: no key
    let r = ReviewOk { remote: Some("https://host/o/r.git".into()), ..Default::default() };
    assert_eq!(serde_json::to_value(&r).unwrap()["remote"], "https://host/o/r.git");
    assert!(serde_json::to_value(ReviewOk::default()).unwrap().get("remote").is_none());
}

/// IKE-274: the read list travels as `readExtra` only when given; the host's lists are left out when empty, and an older payload parses.
#[test]
fn the_read_fence_fields_are_optional_on_the_wire_both_ways() {
    use super::msg::{SandboxSet, SandboxState};
    let set = SandboxSet { off: false, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None };
    assert!(serde_json::to_value(&set).unwrap().get("readExtra").is_none(), "None keeps the saved list");
    let with = SandboxSet { read_extra: Some(vec!["work/shared".into()]), ..set.clone() };
    assert_eq!(serde_json::to_value(&with).unwrap()["readExtra"], json!(["work/shared"]));
    roundtrip(req(1, Command::SandboxSet(with)));
    let old: SandboxState = serde_json::from_value(json!({ "off": false, "domains": [], "defaults": [], "missing": null })).unwrap();
    assert!(old.set.read_extra.is_none() && old.read_builtin.is_empty() && old.read_dropped.is_empty() && old.widened_by.is_empty());
    let v = serde_json::to_value(&old).unwrap();
    assert!(["readExtra", "readBuiltin", "readDropped", "widenedBy"].iter().all(|k| v.get(k).is_none()), "{v}");
    let full = SandboxState { read_builtin: vec![".rustup".into()], read_dropped: vec!["(not text)".into()], widened_by: vec!["f: sandbox.enabled: false".into()], ..old };
    let v = serde_json::to_value(&full).unwrap();
    assert_eq!((v["readBuiltin"][0].as_str(), v["readDropped"][0].as_str(), v["widenedBy"][0].as_str()), (Some(".rustup"), Some("(not text)"), Some("f: sandbox.enabled: false")));
}

/// IKE-276: `secrets.store` carries its two optional asks, and a state travels without a reason when it has none.
#[test]
fn the_secret_store_command_and_state_round_trip_and_leave_out_what_is_not_asked() {
    use super::msg::{SecretStoreArgs, SecretStoreState, CAP_SECRETS};
    assert_eq!(CAP_SECRETS, "secrets");
    let ask = SecretStoreArgs { retry: true, in_file: Some(true) };
    roundtrip(req(1, Command::SecretStore(ask)));
    roundtrip(req(2, Command::SecretStore(SecretStoreArgs::default())));
    let v = wire(&req(3, Command::SecretStore(SecretStoreArgs::default())));
    assert_eq!(v["cmd"], "secrets.store");
    assert!(!v.to_string().contains("inFile"), "None keeps the switch: {v}");
    // an older Desktop sends nothing at all
    let none: SecretStoreArgs = serde_json::from_value(json!({})).unwrap();
    assert_eq!(none, SecretStoreArgs::default());
    let st = SecretStoreState { kind: "keychain".into(), reason: None, in_file: false, pending: 2 };
    assert_eq!(serde_json::to_value(&st).unwrap(), json!({ "kind": "keychain", "inFile": false, "pending": 2 }));
    let locked = SecretStoreState { kind: "unavailable".into(), reason: Some("locked".into()), in_file: false, pending: 0 };
    assert_eq!(serde_json::from_value::<SecretStoreState>(serde_json::to_value(&locked).unwrap()).unwrap(), locked);
    assert!(serde_json::from_value::<SecretStoreArgs>(json!({ "inFile": "yes" })).is_err(), "a wrong type is an error, not a guess");
}

/// IKE-277 (AC17): the protocol number stays, the `hello` of today and the answer of a host from before roles are read as they were, and the
/// two new words are the ones the spec names.
#[test]
fn roles_change_no_field_of_the_hello_and_a_host_without_the_cap_is_read_as_before() {
    assert_eq!(PROTO, 1);
    assert_eq!((CAP_ROLES, CLIENT_HOOK), ("roles", "hook"));
    let today = json!({ "t": "req", "id": 1, "cmd": "hello", "args": { "proto": 1, "token": "t", "client": "desktop", "version": "0.0.18" } });
    let bytes = serde_json::to_vec(&today).unwrap();
    let mut r = FrameReader::new();
    r.push(&(bytes.len() as u32).to_be_bytes());
    r.push(&bytes);
    let Some(Frame::Req(Request { cmd: Command::Hello(h), .. })) = r.next_frame().unwrap() else { panic!("not a hello") };
    assert_eq!((h.proto, h.token.as_str(), h.client.as_str()), (1, "t", "desktop"));
    // the answer of a host from before roles has no `roles` in its caps, and the new client reads it
    let old = json!({ "proto": 1, "hostVersion": "0.0.18", "pid": 7, "sessions": [], "caps": ["tasks", "desktop.proof"], "runtimes": ["claude"], "nonce": "n" });
    let ok: HelloOk = serde_json::from_value(old).unwrap();
    assert!(!ok.caps.iter().any(|c| c == CAP_ROLES));
    // a host that lists it round-trips, and a hook's own hello has the same four fields
    let new = HelloOk { caps: vec![CAP_ROLES.into()], ..ok };
    assert_eq!(serde_json::from_value::<HelloOk>(serde_json::to_value(&new).unwrap()).unwrap(), new);
    let hook = serde_json::to_value(Hello { proto: PROTO, token: "cred".into(), client: CLIENT_HOOK.into(), version: "v".into() }).unwrap();
    assert_eq!(hook.as_object().unwrap().len(), 4);
    // an unknown cap from a newer host is ignored, not an error
    assert!(serde_json::from_value::<HelloOk>(json!({ "proto": 1, "hostVersion": "x", "pid": 1, "sessions": [], "caps": ["roles", "from-the-future"] })).is_ok());
}

/// IKE-306: the two reader commands of the audit record have the wire shape of the spec and come back equal; `audit.list` refuses a field it does
/// not know; the cap is `audit`; `PROTO` stays 1 and no existing type gained a field.
#[test]
fn the_two_commands_of_the_audit_record_have_their_wire_shape_and_refuse_a_field_they_do_not_know() {
    assert_eq!(PROTO, 1);
    assert_eq!(CAP_AUDIT, "audit");
    let cases = [
        json!({ "cmd": "audit.list", "args": { "limit": 20, "before": 9, "item": "wi-1", "target": "gt-1", "kind": "gate.decided" } }),
        json!({ "cmd": "audit.list", "args": {} }),
        json!({ "cmd": "audit.verify", "args": {} }),
    ];
    for c in &cases {
        let cmd: Command = serde_json::from_value(c.clone()).unwrap_or_else(|e| panic!("{c}: {e}"));
        assert_eq!(&serde_json::to_value(&cmd).unwrap()["cmd"], &c["cmd"]);
        roundtrip(req(1, cmd));
    }
    let mut extra = cases[0].clone();
    extra["args"]["key"] = json!("x");
    assert!(serde_json::from_value::<Command>(extra).is_err(), "a field the host does not know is refused, not dropped");
}

/// IKE-305: the nine commands of the Việc have the wire shape of the spec and come back equal; every args type refuses a field it does not
/// know; the target of a move has no `done`; `PROTO` stays 1.
#[test]
fn the_nine_commands_of_the_viec_have_their_wire_shape_and_refuse_a_field_they_do_not_know() {
    assert_eq!(PROTO, 1);
    assert_eq!(CAP_WORK_ITEMS, "work_items");
    let item = WorkItem {
        id: "wi-0123456789ab".into(),
        key: "VIEC-1".into(),
        item_type: ItemType::Bug,
        parent: None,
        title: "t".into(),
        description: String::new(),
        criteria: String::new(),
        status: ItemStatus::Backlog,
        rev: 1,
        priority: 0,
        labels: vec!["a".into()],
        assignee: None,
        source: Some(ItemSource { tracker: "jira".into(), key: "K-1".into(), url: Some("https://h/o".into()) }),
        blocked: false,
        blocked_reason: None,
        repo: Some("/r".into()),
        repo_id: Some("0".repeat(32)),
        decided_by: "desktop".into(),
        decider_id: "f".repeat(64),
        decided_at: "x".into(),
        created_at: "x".into(),
        updated_at: "x".into(),
        assignee_target: None,
    };
    let back: WorkItem = serde_json::from_value(serde_json::to_value(&item).unwrap()).unwrap();
    assert_eq!(back, item);
    let v = serde_json::to_value(&item).unwrap();
    assert_eq!((v["type"].as_str(), v["blockedReason"].is_null(), v["repoId"].as_str().map(str::len), v["decidedBy"].as_str()), (Some("bug"), true, Some(32), Some("desktop")));
    let cases = [
        json!({ "cmd": "item.create", "args": { "title": "x", "type": "story", "status": "todo", "labels": ["a"], "repo": "/r" } }),
        json!({ "cmd": "item.get", "args": { "id": "wi-1" } }),
        json!({ "cmd": "item.list", "args": { "status": "doing", "limit": 10 } }),
        json!({ "cmd": "item.edit", "args": { "id": "wi-1", "title": "y", "clear": ["repo"] } }),
        json!({ "cmd": "item.move", "args": { "id": "wi-1", "to": "doing", "shownStatus": "todo", "shownRev": 3 } }),
        json!({ "cmd": "item.close", "args": { "id": "wi-1", "shownStatus": "review", "shownRev": 4 } }),
        json!({ "cmd": "item.block", "args": { "id": "wi-1", "blocked": true, "reason": "waits" } }),
        json!({ "cmd": "item.link", "args": { "item": "wi-1", "task": "tk-1" } }),
        json!({ "cmd": "item.unlink", "args": { "task": "tk-1" } }),
    ];
    for c in &cases {
        let cmd: Command = serde_json::from_value(c.clone()).unwrap_or_else(|e| panic!("{c}: {e}"));
        assert_eq!(&serde_json::to_value(&cmd).unwrap()["cmd"], &c["cmd"]);
        roundtrip(req(1, cmd));
        // a field a newer Desktop adds is refused by this host, not dropped
        let mut with_extra = c.clone();
        with_extra["args"]["repoId"] = json!("x");
        assert!(serde_json::from_value::<Command>(with_extra).is_err(), "{c}");
    }
    assert!(serde_json::from_value::<Command>(json!({ "cmd": "item.move", "args": { "id": "x", "to": "done", "shownStatus": "doing", "shownRev": 1 } })).is_err(), "the move path has no Xong");
    assert!(serde_json::from_value::<Command>(json!({ "cmd": "item.create", "args": { "title": "x", "type": "saga" } })).is_err(), "a type outside the list");
    assert_eq!(ItemStatus::from(ItemTarget::Cancelled), ItemStatus::Cancelled);
}

/// IKE-308: the three reads of the read model have the wire shape of the spec and come back equal; `item.events` refuses a field it does not know;
/// the cap is `item.view`; `PROTO` stays 1; the answers carry camelCase keys, and a cost without `prunedUsd` leaves the key out.
#[test]
fn the_three_reads_of_the_read_model_have_their_wire_shape_and_their_answers_come_back_equal() {
    assert_eq!(PROTO, 1);
    assert_eq!(CAP_ITEM_VIEW, "item.view");
    let cases = [
        json!({ "cmd": "item.board", "args": {} }),
        json!({ "cmd": "item.board", "args": { "status": "doing", "parent": "wi-1", "limit": 20, "before": "wi-2" } }),
        json!({ "cmd": "item.detail", "args": { "id": "wi-1" } }),
        json!({ "cmd": "item.events", "args": { "item": "wi-1", "limit": 50, "before": 9 } }),
        json!({ "cmd": "item.events", "args": { "item": "wi-1" } }),
    ];
    for c in &cases {
        let cmd: Command = serde_json::from_value(c.clone()).unwrap_or_else(|e| panic!("{c}: {e}"));
        assert_eq!(&serde_json::to_value(&cmd).unwrap()["cmd"], &c["cmd"]);
        roundtrip(req(1, cmd));
    }
    for bad in [json!({ "cmd": "item.events", "args": { "item": "wi-1", "key": "x" } }), json!({ "cmd": "item.detail", "args": { "id": "wi-1", "x": 1 } }), json!({ "cmd": "item.events", "args": {} })] {
        assert!(serde_json::from_value::<Command>(bad.clone()).is_err(), "{bad}");
    }
    let item = WorkItem {
        id: "wi-1".into(),
        key: "VIEC-1".into(),
        item_type: ItemType::Task,
        parent: None,
        title: "t".into(),
        description: String::new(),
        criteria: String::new(),
        status: ItemStatus::Doing,
        rev: 2,
        priority: 0,
        labels: vec![],
        assignee: None,
        source: None,
        blocked: false,
        blocked_reason: None,
        repo: None,
        repo_id: None,
        decided_by: "desktop".into(),
        decider_id: "f".repeat(64),
        decided_at: "x".into(),
        created_at: "x".into(),
        updated_at: "x".into(),
        assignee_target: None,
    };
    let card = ItemCard {
        item,
        newest: Some(ItemNewest {
            task: "tk-1".into(),
            state: TaskObserved::Failed,
            created_at: "x".into(),
            execution: Some(ItemRunBrief { id: "ex-1".into(), attempt: 1, observed: ExecutionObserved::Exited, outcome: Some(RunOutcome::Failed), run_phase: None, failure: Some("boom".into()), started_at: "x".into(), ended_at: None }),
            run: Some(ItemWfBrief { id: "wr-1".into(), state: RunState::Running }),
        }),
        linked: 1,
        needs_you: true,
        why: vec![ItemNeed::GatePending, ItemNeed::PlanProposed, ItemNeed::Failed, ItemNeed::Waiting],
        cost: ItemCost { usd: 1.5, runs: 2, costed: 1, pruned: 0, pruned_usd: None },
        pr: Some("https://h/o/r/pull/1".into()),
        rule_refused: None,
    };
    let wire = serde_json::to_value(&card).unwrap();
    assert!(wire.get("ruleRefused").is_none(), "no refusal leaves the key out (V1-8)");
    let refused = ItemCard { rule_refused: Some("given".into()), ..card.clone() };
    assert_eq!(serde_json::to_value(&refused).unwrap()["ruleRefused"], "given");
    assert_eq!(serde_json::from_value::<ItemCard>(serde_json::to_value(&refused).unwrap()).unwrap(), refused);
    assert_eq!(wire["needsYou"], true);
    assert_eq!(wire["why"], json!(["gate_pending", "plan_proposed", "failed", "waiting"]));
    assert!(wire["cost"].get("prunedUsd").is_none(), "a cost with no pruned amount leaves the key out");
    assert_eq!((wire["newest"]["execution"]["runPhase"].clone(), wire["newest"]["state"].clone()), (json!(null), json!("failed")));
    let board = ItemBoardOk { cards: vec![card.clone()], next: None };
    assert!(serde_json::to_value(&board).unwrap().get("next").is_none());
    assert_eq!(serde_json::from_value::<ItemBoardOk>(serde_json::to_value(&board).unwrap()).unwrap(), board);
    let detail = ItemDetailOk {
        card: ItemCard { cost: ItemCost { pruned_usd: Some(0.25), ..card.cost.clone() }, ..card },
        tasks: vec![ChainTask { id: "tk-1".into(), title: "t".into(), desired: TaskDesired::Active, state: TaskObserved::Running, created_at: "x".into(), updated_at: "x".into() }],
        runs: vec![ChainRun {
            id: "ex-1".into(),
            task: "tk-1".into(),
            attempt: 1,
            desired: ExecutionDesired::Running,
            observed: ExecutionObserved::Running,
            outcome: None,
            run_phase: Some(RunPhase::Waiting),
            mode: RunMode::Headless,
            runtime: "claude".into(),
            started_at: "x".into(),
            ended_at: None,
            exit_code: None,
            cost_usd: Some(0.5),
            turns: Some(3),
            failure: None,
            limit_kind: None,
            limit_resets_at: None,
        }],
        plans: vec![ChainPlan { id: "pl-1".into(), task: "tk-1".into(), state: PlanState::Proposed, created_at: "x".into(), steps: vec![ChainStep { key: "a".into(), title: "A".into(), state: StepState::Pending, gate: true, task: None }], steps_cut: false }],
        gates: vec![ChainGate {
            id: "gt-1".into(),
            task: "tk-1".into(),
            kind: GateKind::Stage,
            state: GateState::Pending,
            execution: None,
            created_at: "x".into(),
            decided_at: None,
            decided_by: None,
            run: Some("wr-1".into()),
            stage: Some("s1".into()),
            label: Some("Push".into()),
            push: Some(ChainPush { branch: "b".into(), url: None, pushing: false, blocked: Some("why".into()), error: None }),
        }],
        wfruns: vec![ChainWfRun { id: "wr-1".into(), name: "Ship".into(), state: RunState::Running, task: "tk-1".into(), started_at: "x".into(), ended_at: None, stages: vec![ChainStage { id: "s1".into(), state: StepState::Running }] }],
        prs: vec![ItemPr { task: None, url: "https://h/o/r/pull/1".into(), at: None }],
        diff_task: Some("tk-1".into()),
        cut: vec!["runs".into()],
    };
    let wire = serde_json::to_value(&detail).unwrap();
    assert_eq!(wire["card"]["cost"]["prunedUsd"], 0.25);
    assert_eq!((wire["diffTask"].clone(), wire["plans"][0]["stepsCut"].clone(), wire["gates"][0]["push"]["blocked"].clone()), (json!("tk-1"), json!(false), json!("why")));
    assert_eq!(serde_json::from_value::<ItemDetailOk>(wire).unwrap(), detail);
    let events = ItemEventsOk { events: vec![json!({ "seq": 7, "corr": "wi-1" })], next: Some(7) };
    assert_eq!(serde_json::from_value::<ItemEventsOk>(serde_json::to_value(&events).unwrap()).unwrap(), events);
    assert!(serde_json::to_value(ItemEventsOk { events: vec![], next: None }).unwrap().get("next").is_none());
    // an answer of a newer host that holds a word this one does not know is an error, not a guess
    assert!(serde_json::from_value::<ItemNeed>(json!("sleepy")).is_err());
}

/// IKE-311 (V1-5, AC31 b and AC24): `wfrun.start` takes an optional Việc id; the cap is `wfrun.item`; `PROTO` stays 1; the field is left out of
/// the JSON when none (an older host refuses a field it does not know); the wire JSON of a start with an id decodes through `Command`; a
/// field the shape does not have is still refused.
#[test]
fn a_run_start_may_carry_a_viec_id_and_leaves_the_field_out_when_none() {
    assert_eq!(PROTO, 1);
    assert_eq!(CAP_WFRUN_ITEM, "wfrun.item");
    let with = json!({ "cmd": "wfrun.start", "args": { "workflow": "w", "task": "t", "cwd": "/x", "item": "x" } });
    let c: Command = serde_json::from_value(with.clone()).unwrap();
    let Command::WfRunStart(a) = &c else { panic!() };
    assert_eq!(a.item.as_deref(), Some("x"));
    assert_eq!(wire(&req(1, c.clone()))["args"]["item"], "x");
    roundtrip(req(1, c));
    // none: the key is absent from the JSON, not null
    let none: Command = serde_json::from_value(json!({ "cmd": "wfrun.start", "args": { "workflow": "w", "task": "t", "cwd": "/x" } })).unwrap();
    let Command::WfRunStart(a) = &none else { panic!() };
    assert_eq!(a.item, None);
    assert!(wire(&req(1, none.clone()))["args"].as_object().unwrap().get("item").is_none(), "{}", wire(&req(1, none.clone())));
    roundtrip(req(1, none.clone()));
    // an unknown field is still refused
    assert!(serde_json::from_value::<Command>(json!({ "cmd": "wfrun.start", "args": { "workflow": "w", "task": "t", "cwd": "/x", "items": "x" } })).is_err());
    // the old shape (a host before V1-5, which does not know `item`): it takes a start with no id and refuses one with an id, which is why the
    // Desktop sends the field only to a host that lists the cap
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    #[allow(dead_code)]
    struct OldStart {
        workflow: String,
        task: String,
        #[serde(default)]
        ticket: String,
        cwd: String,
    }
    assert!(serde_json::from_value::<OldStart>(json!({ "workflow": "w", "task": "t", "cwd": "/x" })).is_ok());
    assert!(serde_json::from_value::<OldStart>(with["args"].clone()).is_err(), "a host that does not know `item` refuses it");
    // the field of an `api.request_approve` that carries a run is left out as well
    let approve = Command::ApiRequestApprove(ApiRequestApprove { id: "r".into(), run: Some(WfRunStart { workflow: "w".into(), task: "t".into(), cwd: "/x".into(), ..Default::default() }) });
    assert!(wire(&req(1, approve))["args"]["run"].as_object().unwrap().get("item").is_none());
}

/// V1-7 (AC39): the three commands are plain names, and the state is camelCase and reads from a host that sends less.
#[test]
fn the_automatic_commands_and_state_have_their_wire_names_and_an_older_state_reads_with_defaults() {
    for (cmd, name) in [(Command::AutomaticGet(Empty {}), "automatic.get"), (Command::AutomaticStop(Empty {}), "automatic.stop"), (Command::AutomaticRearm(Empty {}), "automatic.rearm")] {
        let v = serde_json::to_value(Frame::Req(Request { id: 1, cmd: cmd.clone() })).unwrap();
        assert_eq!(v["cmd"], name);
        roundtrip(Frame::Req(Request { id: 1, cmd }));
    }
    let st = AutomaticState { stopped: true, since: Some("2026-12-14T04:00:00Z".into()), channel: Some("cli".into()), ended: 2, failed: 1, sweeping: true, paused_linked: 3, fenced: true };
    let v = serde_json::to_value(&st).unwrap();
    assert_eq!((v["pausedLinked"].as_u64(), v["sweeping"].as_bool()), (Some(3), Some(true)));
    assert_eq!(serde_json::from_value::<AutomaticState>(v).unwrap(), st);
    assert_eq!(serde_json::from_value::<AutomaticState>(json!({ "stopped": true })).unwrap(), AutomaticState { stopped: true, ..Default::default() });
    assert!(serde_json::from_value::<AutomaticStopOk>(json!({ "state": { "stopped": true }, "ending": 4 })).is_ok());
}

/// V4-1 (11.3): the two commands have their wire names; their args refuse a field they do not know and ask for every field of a check; the
/// answers are camelCase, with `void` left out of an approved list; the cap is `checks` alone and `PROTO` stays 1.
#[test]
fn the_check_list_commands_have_their_wire_shapes_and_refuse_a_field_they_do_not_know() {
    assert_eq!((PROTO, CAP_CHECKS), (1, "checks"));
    let def = CheckDef { name: "test".into(), command: "npm test".into(), minutes: 5, required: true, local_ports: vec![] };
    let save = CheckSave { repo: "/r".into(), checks: vec![def.clone()], prepare: None, can_fence: true };
    let cmds = [(Command::CheckList(CheckListArgs::default()), "check.list"), (Command::CheckSave(save.clone()), "check.save")];
    for (c, name) in cmds {
        assert_eq!(wire(&req(1, c.clone()))["cmd"], name);
        roundtrip(req(1, c));
    }
    assert_eq!(serde_json::to_value(&save).unwrap(), json!({ "repo": "/r", "checks": [{ "name": "test", "command": "npm test", "minutes": 5, "required": true }], "prepare": null, "canFence": true }));
    let list = CheckList { id: "cl-1".into(), repo: "/r".into(), checks: vec![def], prepare: None, state: "approved".into(), void: None, approved_at: "x".into() };
    let v = serde_json::to_value(ChecksOk { can_fence: false, repo: None, lists: vec![list] }).unwrap();
    assert_eq!((v["canFence"].clone(), v["repo"].clone(), v["lists"][0]["approvedAt"].clone(), v["lists"][0].get("void")), (json!(false), json!(null), json!("x"), None));
    assert_eq!(serde_json::to_value(CheckSaved { list: None }).unwrap(), json!({ "list": null }));
    for bad in [
        json!({ "repo": "/r", "checks": [], "prepare": null, "canFence": true, "extra": 1 }),
        json!({ "repo": "/r", "checks": [{ "name": "t", "command": "x", "minutes": 5 }], "prepare": null, "canFence": true }),
        json!({ "repo": "/r", "checks": [{ "name": "t", "command": "x", "minutes": 5, "required": true, "cwd": "/" }], "prepare": null, "canFence": true }),
        json!({ "repo": "/r", "checks": [{ "name": "t", "command": "x", "minutes": -1, "required": true }], "prepare": null, "canFence": true }),
        json!({ "repo": "/r", "checks": [] }),
    ] {
        assert!(serde_json::from_value::<CheckSave>(bad.clone()).is_err(), "{bad}");
    }
    assert!(serde_json::from_value::<CheckListArgs>(json!({ "path": "/r" })).is_err());
}

/// V1-8 (AC2, AC3, 12.4): the five commands have their wire names; the answers are camelCase and leave out the host's optional fields when they
/// are none; a rule that is saved refuses a field it does not know, and so does the list and the approval; a status the host has no rule for is a
/// word the shape knows (the host refuses it, not the decoder); the cap is one name and `PROTO` stays 1.
#[test]
fn the_column_rule_commands_have_their_wire_shapes_and_refuse_a_field_they_do_not_know() {
    assert_eq!((PROTO, CAP_COLUMN_RULES), (1, "column_rules"));
    let rule = ColumnRule {
        id: "cr-1".into(),
        repo: "/r".into(),
        status: ItemStatus::Doing,
        workflow: "wf".into(),
        prompt: "Fix it".into(),
        rule: MonitorRule { per_hour: 2, permissions: Some(PermissionsArg { mode: Some("plan".into()), ..Default::default() }), limits: Some(LimitsArg { max_seconds: Some(600), ..Default::default() }), model: None, effort: None },
        state: "armed".into(),
        approval_hash: "h".into(),
        void: None,
        approved_at: Some("2026-12-15T10:00:00Z".into()),
        refused: Some(RuleRefused { item: "wi-1".into(), reason: "hour_cap".into(), at: "2026-12-15T10:01:00Z".into() }),
        created_at: "2026-12-15T09:00:00Z".into(),
    };
    let cmds = [
        (Command::ColumnRuleList(ColumnRuleList { repo: Some("/r".into()) }), "column_rule.list"),
        (Command::ColumnRuleSave(rule.clone()), "column_rule.save"),
        (Command::ColumnRuleApprove(ColumnRuleApprove { id: "cr-1".into(), approval_hash: "h".into() }), "column_rule.approve"),
        (Command::ColumnRuleDisable(IdRef { id: "cr-1".into() }), "column_rule.disable"),
        (Command::ColumnRuleDelete(IdRef { id: "cr-1".into() }), "column_rule.delete"),
    ];
    for (c, name) in cmds {
        assert_eq!(wire(&req(1, c.clone()))["cmd"], name);
        roundtrip(req(1, c));
    }
    let v = serde_json::to_value(&rule).unwrap();
    assert_eq!((v["approvalHash"].as_str(), v["approvedAt"].as_str(), v["createdAt"].as_str(), v["status"].as_str(), v["rule"]["perHour"].as_u64()), (Some("h"), Some("2026-12-15T10:00:00Z"), Some("2026-12-15T09:00:00Z"), Some("doing"), Some(2)));
    assert_eq!(v["refused"], json!({ "item": "wi-1", "reason": "hour_cap", "at": "2026-12-15T10:01:00Z" }));
    assert!(v.get("void").is_none(), "no void: the key is absent, not null");
    assert_eq!(serde_json::from_value::<ColumnRule>(v).unwrap(), rule);
    // what a Desktop saves: only the owner's fields; the host's default
    let saved: ColumnRule = serde_json::from_value(json!({ "repo": "/r", "status": "todo", "workflow": "w", "prompt": "p", "rule": { "perHour": 1 } })).unwrap();
    assert_eq!((saved.id.as_str(), saved.state.as_str(), saved.approval_hash.as_str(), saved.void.clone(), saved.refused.clone()), ("", "", "", None, None));
    // an unknown field is refused on each args type
    assert!(serde_json::from_value::<ColumnRule>(json!({ "repo": "/r", "status": "todo", "workflow": "w", "prompt": "p", "rule": { "perHour": 1 }, "extra": 1 })).is_err());
    assert!(serde_json::from_value::<ColumnRuleList>(json!({ "repo": "/r", "extra": 1 })).is_err());
    assert!(serde_json::from_value::<ColumnRuleApprove>(json!({ "id": "x", "approvalHash": "h", "extra": 1 })).is_err());
    assert!(serde_json::from_value::<ColumnRuleApprove>(json!({ "id": "x" })).is_err(), "the approval needs its hash");
    // a list with no repo is every repo; a status word the shape does not have is an error
    assert_eq!(serde_json::from_value::<ColumnRuleList>(json!({})).unwrap(), ColumnRuleList { repo: None });
    assert!(serde_json::from_value::<ColumnRule>(json!({ "repo": "/r", "status": "sleepy", "workflow": "w", "prompt": "p", "rule": { "perHour": 1 } })).is_err());
    // the answers
    let ok = ColumnRulesOk { rules: vec![rule.clone()] };
    assert_eq!(serde_json::from_value::<ColumnRulesOk>(serde_json::to_value(&ok).unwrap()).unwrap(), ok);
    let one = ColumnRuleOk { rule };
    assert_eq!(serde_json::from_value::<ColumnRuleOk>(serde_json::to_value(&one).unwrap()).unwrap(), one);
}

/// V2-1 (AC4, AC14, AC24 a, AC33): the three commands have their wire names and round-trip; every args type refuses a field it does not know, at
/// every level, one per key the spec names (so such a request fails to decode and the connection is dropped before anything is written); the cap is
/// one name and `PROTO` stays 1; and the six stored-only fields are the ones that are not bound.
#[test]
fn the_agent_def_commands_have_their_wire_shapes_and_refuse_a_field_they_do_not_know() {
    assert_eq!((PROTO, CAP_AGENT_DEFS), (1, "agent_defs"));
    let limits = AgentLimits {
        runtime: "claude".into(),
        ceiling: AgentCeiling { modes: vec![RunMode::Headless], model: Some("sonnet".into()), permission_modes: vec!["plan".into()], allow: vec!["Read".into()], deny: vec!["Bash".into()] },
        budget: AgentBudget { max_turns: Some(5), max_budget_usd: Some(1.5), max_seconds: Some(600) },
    };
    let notes = AgentNotes { system_prompt: "s".into(), rules: vec![SkillRef { scope: "iketerm".into(), name: "r".into() }], memory: "m".into(), delegation: "d".into(), output_contract: "o".into(), evaluation: "e".into() };
    let save = AgentDefSave { role: "dev".into(), version: 0, limits: limits.clone(), notes: notes.clone() };
    let mv = AgentDefMove { role: "dev".into(), version: 2, to: AgentState::Paused };
    for (c, name) in [(Command::AgentDefList(Empty {}), "agent_def.list"), (Command::AgentDefSave(save.clone()), "agent_def.save"), (Command::AgentDefMove(mv.clone()), "agent_def.move")] {
        assert_eq!(wire(&req(1, c.clone()))["cmd"], name);
        roundtrip(req(1, c));
    }
    let v = serde_json::to_value(&save).unwrap();
    assert_eq!(v["limits"]["ceiling"]["permissionModes"], json!(["plan"]));
    assert_eq!(v["limits"]["budget"]["maxBudgetUsd"], json!(1.5));
    assert_eq!(v["notes"]["outputContract"], json!("o"));
    assert_eq!(serde_json::from_value::<AgentDefSave>(v.clone()).unwrap(), save);
    // an empty ceiling and budget leave their keys out: the hash of a record never carries a field that was not set
    let bare = serde_json::to_value(AgentLimits { runtime: "claude".into(), ..Default::default() }).unwrap();
    assert_eq!(bare, json!({ "runtime": "claude", "ceiling": {}, "budget": {} }));
    // an unknown key is refused at the top of the request and inside each part, for each key the spec names
    for key in ["token", "secret", "env", "dirs", "gates", "password"] {
        let at = |path: &[&str]| {
            let mut x = v.clone();
            let mut node = &mut x;
            for p in path {
                node = &mut node[*p];
            }
            node[key] = json!("CANARY");
            x
        };
        for path in [&[][..], &["limits"], &["limits", "ceiling"], &["limits", "budget"], &["notes"]] {
            assert!(serde_json::from_value::<AgentDefSave>(at(path)).is_err(), "{key} at {path:?}");
        }
        assert!(serde_json::from_value::<AgentDefMove>(json!({ "role": "dev", "version": 1, "to": "paused", key: 1 })).is_err(), "{key} in a move");
    }
    assert!(serde_json::from_value::<AgentDefMove>(json!({ "role": "dev", "version": 1, "to": "sleepy" })).is_err(), "a state the shape does not have");
    assert_eq!(serde_json::from_value::<AgentDefSave>(json!({ "role": "dev", "version": 0, "limits": { "runtime": "claude" } })).unwrap().notes, AgentNotes::default(), "the notes default to empty");
    // the answers
    let def = AgentDef { role: "dev".into(), version: 3, state: AgentState::Available, limits, notes, limits_hash: "h".repeat(64), decided_by: Some("desktop".into()), decider_id: Some("fp".into()), decided_at: Some("2026-12-15T10:00:00Z".into()), created_at: "a".into(), updated_at: "b".into() };
    let ok = AgentDefOk { agent: def.clone(), fields: agent_fields() };
    assert_eq!(serde_json::from_value::<AgentDefOk>(serde_json::to_value(&ok).unwrap()).unwrap(), ok);
    let list = AgentDefsOk { agents: vec![def], fields: agent_fields(), unreadable: vec![] };
    assert_eq!(serde_json::from_value::<AgentDefsOk>(serde_json::to_value(&list).unwrap()).unwrap(), list);
}

/// AC33: the host's one list. The flag is `bound`; true for exactly the nine paths of `AgentLimits` and false for each stored-only field; the bound
/// names are the JSON paths of a fully filled record, so a field cannot join the hash without joining the list.
#[test]
fn the_agent_field_list_flags_exactly_the_nine_bound_paths_and_they_are_the_json_paths_of_the_limits() {
    let fields = agent_fields();
    assert_eq!((fields.len(), fields.iter().filter(|f| f.bound).count()), (15, 9));
    assert!(fields.iter().filter(|f| !f.bound).map(|f| f.name.as_str()).eq(AGENT_STORED_ONLY.iter().copied()));
    assert_eq!(AGENT_STORED_ONLY, ["notes.systemPrompt", "notes.rules", "notes.memory", "notes.delegation", "notes.outputContract", "notes.evaluation"]);
    let full = serde_json::to_value(AgentLimits {
        runtime: "claude".into(),
        ceiling: AgentCeiling { modes: vec![RunMode::Headless], model: Some("m".into()), permission_modes: vec!["plan".into()], allow: vec!["a".into()], deny: vec!["d".into()] },
        budget: AgentBudget { max_turns: Some(1), max_budget_usd: Some(1.0), max_seconds: Some(1) },
    })
    .unwrap();
    let mut paths = Vec::new();
    for (k, v) in full.as_object().unwrap() {
        match v.as_object() {
            Some(o) => paths.extend(o.keys().map(|c| format!("{k}.{c}"))),
            None => paths.push(k.clone()),
        }
    }
    paths.sort();
    let mut bound: Vec<String> = AGENT_BOUND.iter().map(|s| s.to_string()).collect();
    bound.sort();
    assert_eq!(paths, bound);
    // the notes' own JSON paths are the stored-only list
    let notes = serde_json::to_value(AgentNotes::default()).unwrap();
    let mut stored: Vec<String> = notes.as_object().unwrap().keys().map(|k| format!("notes.{k}")).collect();
    stored.sort();
    let mut listed: Vec<String> = AGENT_STORED_ONLY.iter().map(|s| s.to_string()).collect();
    listed.sort();
    assert_eq!(stored, listed);
}

/// AC23: the record has no field for a credential, an environment value, a folder or a gate: the words are in no line of the type's file.
#[test]
fn the_agent_def_types_declare_no_field_for_a_credential_an_environment_value_or_a_folder() {
    let text = include_str!("agent_def.rs");
    for w in ["token", "secret", "password", "env", "dirs", "gates"] {
        assert!(!text.contains(w), "`{w}` is in agent_def.rs");
    }
}

/// IKE-338 A1 (AC68): what V2-2 adds to the wire is additive. An Execution names its definition only when it has one; a monitor carries its
/// `approvalHash` only when the host shows one; `agent_def.list` has `unreadable` only when a record cannot be read; `monitor.rule_approve`
/// takes the id alone (an older Desktop) or with the hash; the cap has its own word.
#[test]
fn the_fields_of_agent_enforcement_are_absent_when_unset_and_round_trip_when_set() {
    let base = r#"{"attempt":1,"claudeSession":null,"costUsd":null,"decidedBy":"desktop","denied":[],"desired":"running","endedAt":null,"exitCode":null,"failure":null,"id":"ex-1","limitKind":null,"limitResetsAt":null,"mode":"headless","observed":"exited","outcome":null,"result":null,"runPhase":null,"runtime":"fake","runtimeSession":null,"session":"s","startedAt":"2026-12-16T00:00:00Z","taskId":"tk-1","turns":null}"#;
    let e: Execution = serde_json::from_str(base).unwrap();
    assert_eq!((e.agent_id.as_deref(), e.agent_version), (None, None), "an Execution of before has no definition");
    let v = serde_json::to_value(&e).unwrap();
    assert!(v.get("agentId").is_none() && v.get("agentVersion").is_none(), "{v}");
    let held = Execution { agent_id: Some("dev".into()), agent_version: Some(3), ..e };
    let v = serde_json::to_value(&held).unwrap();
    assert_eq!((v["agentId"].as_str(), v["agentVersion"].as_u64()), (Some("dev"), Some(3)));
    assert_eq!(serde_json::from_value::<Execution>(v).unwrap(), held);

    let m = HostMonitor { id: "hm-1".into(), ..Default::default() };
    assert!(serde_json::to_value(&m).unwrap().get("approvalHash").is_none(), "a monitor with no hash says none");
    let shown = HostMonitor { approval_hash: Some("abc".into()), ..m };
    let v = serde_json::to_value(&shown).unwrap();
    assert_eq!(v["approvalHash"], "abc");
    assert_eq!(serde_json::from_value::<HostMonitor>(v).unwrap(), shown);

    let none = AgentDefsOk { agents: vec![], fields: agent_fields(), unreadable: vec![] };
    assert!(serde_json::to_value(&none).unwrap().get("unreadable").is_none(), "the V2-1 shape when every record reads");
    let some = AgentDefsOk { unreadable: vec![AgentUnreadable { role: "dev".into(), version: 2 }], ..none };
    let v = serde_json::to_value(&some).unwrap();
    assert_eq!(v["unreadable"], json!([{ "role": "dev", "version": 2 }]));
    assert_eq!(serde_json::from_value::<AgentDefsOk>(v).unwrap(), some);

    // the command: the id alone decodes (an older Desktop), with the hash too; an unknown field is ignored as `IdRef` ignores it; no id is an error
    let id_only: MonitorApprove = serde_json::from_value(json!({ "id": "hm-1" })).unwrap();
    assert_eq!(id_only, MonitorApprove { id: "hm-1".into(), approval_hash: None });
    assert_eq!(serde_json::to_value(&id_only).unwrap(), json!({ "id": "hm-1" }), "a Desktop that sends no hash sends the id alone");
    let with: MonitorApprove = serde_json::from_value(json!({ "id": "hm-1", "approvalHash": "abc", "later": 1 })).unwrap();
    assert_eq!(with.approval_hash.as_deref(), Some("abc"));
    assert!(serde_json::from_value::<MonitorApprove>(json!({ "approvalHash": "abc" })).is_err());
    let f = req(7, Command::MonitorRuleApprove(id_only));
    assert_eq!(wire(&f), json!({ "t": "req", "id": 7, "cmd": "monitor.rule_approve", "args": { "id": "hm-1" } }));
    assert_eq!(CAP_MONITOR_RULE_HASH, "monitor_rule_hash");
    assert_ne!(CAP_MONITOR_RULE_HASH, CAP_AGENT_DEFS);
}

fn team_save() -> TeamSave {
    TeamSave { id: String::new(), version: 0, name: "Core".into(), description: "d".into(), lead: "dev".into(), members: vec!["dev".into(), "qa".into()], repos: vec!["a".repeat(32)], department: Some("dp-1".into()) }
}

fn department_save() -> DepartmentSave {
    DepartmentSave { id: String::new(), version: 0, name: "Eng".into(), description: String::new(), lead: "dev".into(), repos: vec![] }
}

/// V2-3 (AC80, AC88, AC105): the request types have camelCase wire shapes, default what 16.3 says, and refuse a key they do not know (so such a request
/// fails to decode, one per key, and nothing is written); the cap is one name and `PROTO` stays 1.
#[test]
fn the_team_and_department_requests_default_what_the_spec_says_and_refuse_a_key_they_do_not_know() {
    assert_eq!((PROTO, CAP_TEAMS), (1, "teams"));
    assert_ne!(CAP_TEAMS, CAP_AGENT_DEFS);
    let v = serde_json::to_value(team_save()).unwrap();
    assert_eq!(v["department"], "dp-1");
    assert_eq!(serde_json::from_value::<TeamSave>(v.clone()).unwrap(), team_save());
    // AC88: no `lead` decodes (the host answers invalid_args), and so do no id, description, repos and department
    let bare: TeamSave = serde_json::from_value(json!({ "version": 0, "name": "x", "members": [] })).unwrap();
    assert_eq!((bare.lead.as_str(), bare.id.as_str(), bare.description.as_str(), bare.repos.len(), bare.department.as_deref()), ("", "", "", 0, None));
    assert_eq!(bare.shape(), Err(TeamShape::LeadMissing));
    let bare: DepartmentSave = serde_json::from_value(json!({ "version": 0, "name": "x" })).unwrap();
    assert_eq!((bare.lead.as_str(), bare.repos.len()), ("", 0));
    assert!(serde_json::from_value::<TeamSave>(json!({ "version": 0, "name": "x" })).is_err(), "members have no default");
    assert!(serde_json::from_value::<TeamSave>(json!({ "version": 0, "members": [] })).is_err(), "a name has no default");
    // an unknown key, each of the 13 AC80 names (and some more) in each of the three requests, answer-only keys among them
    let keys = [
        "state", "status", "token", "secret", "env", "dirs", "gates", "ceiling", "budget", "limits", "decider", "decidedBy", "createdAt", // the 13 of AC80
        "password", "states", "updatedAt", "unreadable", "enforced", "Lead",
    ];
    let dep = serde_json::to_value(department_save()).unwrap();
    let del = json!({ "id": "tm-1", "version": 1 });
    for key in keys {
        for (name, mut x) in [("team", v.clone()), ("department", dep.clone()), ("delete", del.clone())] {
            x[key] = json!("CANARY");
            let refused = match name {
                "team" => serde_json::from_value::<TeamSave>(x).is_err(),
                "department" => serde_json::from_value::<DepartmentSave>(x).is_err(),
                _ => serde_json::from_value::<RecordDelete>(x).is_err(),
            };
            assert!(refused, "{key} in a {name} request");
        }
    }
    // a department has no members or department key
    for key in ["members", "department"] {
        let mut x = dep.clone();
        x[key] = json!([]);
        assert!(serde_json::from_value::<DepartmentSave>(x).is_err(), "{key} in a department request");
    }
    assert!(serde_json::from_value::<RecordDelete>(json!({ "id": "tm-1" })).is_err(), "a delete names the version");
}

/// AC92, AC105: the answers round-trip; `department` and `unreadable` are absent when empty (the older shapes); the member states are the six words,
/// and a seventh does not decode.
#[test]
fn the_team_and_department_answers_round_trip_and_leave_an_empty_department_and_unreadable_list_out() {
    let states: BTreeMap<String, MemberState> = [("dev", MemberState::Available), ("qa", MemberState::Paused), ("old", MemberState::Terminated), ("gone", MemberState::Unreadable)].into_iter().map(|(k, s)| (k.to_string(), s)).collect();
    let team = Team { id: "tm-1".into(), version: 2, name: "Core".into(), description: String::new(), lead: "dev".into(), members: vec!["dev".into()], repos: vec![], department: None, created_at: "a".into(), updated_at: "b".into(), states: states.clone() };
    let v = serde_json::to_value(&team).unwrap();
    assert!(v.get("department").is_none());
    assert_eq!((v["createdAt"].as_str(), v["states"]["gone"].as_str(), v["states"]["qa"].as_str()), (Some("a"), Some("unreadable"), Some("paused")));
    assert_eq!(serde_json::from_value::<Team>(v).unwrap(), team);
    let held = Team { department: Some("dp-1".into()), ..team.clone() };
    assert_eq!(serde_json::to_value(&held).unwrap()["department"], "dp-1");
    let dep = Department { id: "dp-1".into(), version: 1, name: "Eng".into(), description: String::new(), lead: "dev".into(), repos: vec![], created_at: "a".into(), updated_at: "b".into(), states };
    let ok = TeamsOk { teams: vec![team.clone()], unreadable: vec![] };
    assert!(serde_json::to_value(&ok).unwrap().get("unreadable").is_none());
    let bad = TeamsOk { unreadable: vec![RecordRef { id: "tm-9".into(), version: 4 }], ..ok };
    let v = serde_json::to_value(&bad).unwrap();
    assert_eq!(v["unreadable"], json!([{ "id": "tm-9", "version": 4 }]));
    assert_eq!(serde_json::from_value::<TeamsOk>(v).unwrap(), bad);
    let dps = DepartmentsOk { departments: vec![dep.clone()], unreadable: vec![] };
    assert!(serde_json::to_value(&dps).unwrap().get("unreadable").is_none());
    assert_eq!(serde_json::from_value::<DepartmentsOk>(serde_json::to_value(&dps).unwrap()).unwrap(), dps);
    let one = TeamOk { team };
    assert_eq!(serde_json::from_value::<TeamOk>(serde_json::to_value(&one).unwrap()).unwrap(), one);
    let one = DepartmentOk { department: dep };
    assert_eq!(serde_json::from_value::<DepartmentOk>(serde_json::to_value(&one).unwrap()).unwrap(), one);
    for w in ["draft", "configured", "available", "paused", "terminated", "unreadable"] {
        assert_eq!(MemberState::parse(w).map(MemberState::as_str), Some(w));
    }
    assert!(serde_json::from_value::<MemberState>(json!("sleepy")).is_err());
}

/// AC80, AC84, S3, S6: each bound of the pure shape check is refused with a typed reason, at its edge and one past it, and the item number is the
/// position as sent (the lead is item 1). A save at every bound passes.
#[test]
fn the_shape_check_refuses_each_bound_with_its_reason_and_passes_a_save_at_every_bound() {
    let ok = team_save();
    assert_eq!(ok.shape(), Ok(()));
    let edge = TeamSave {
        name: "n".repeat(TEAM_NAME_MAX),
        description: "d\n\t".repeat(100),
        lead: "L".repeat(TEAM_ID_MAX),
        members: (0..TEAM_MEMBERS_MAX).map(|i| format!("m{i}")).collect(),
        repos: vec!["0123456789abcdef0123456789abcdef".into(); TEAM_REPOS_MAX],
        ..ok.clone()
    };
    assert_eq!(edge.shape(), Ok(()));
    let t = |f: &dyn Fn(&mut TeamSave)| {
        let mut x = ok.clone();
        f(&mut x);
        x.shape()
    };
    assert_eq!(t(&|x| x.version = 1), Err(TeamShape::IdVersion), "a version with no id");
    assert_eq!(t(&|x| x.id = "tm-1".into()), Err(TeamShape::IdVersion), "an id with version 0");
    assert_eq!(t(&|x| {
        x.id = "tm-0123456789ab".into();
        x.version = 3
    }), Ok(()));
    // the id of a change is the shape the host makes: its prefix and 12 lower-case hex digits; the department of an Đội is an id shape (64 bytes at most)
    for bad in ["tm-1", "dp-0123456789ab", "tm-0123456789AB", "tm-0123456789abc", "tm-0123456789a", "0123456789ab", "tm-../etc/passwd", "tm-0123456789a\u{e9}"] {
        assert_eq!(t(&|x| {
            x.id = bad.into();
            x.version = 3
        }), Err(TeamShape::RecordId), "{bad}");
    }
    assert_eq!(DepartmentSave { id: "tm-0123456789ab".into(), version: 2, ..department_save() }.shape(), Err(TeamShape::RecordId), "a department id has the `dp-` prefix");
    assert_eq!(DepartmentSave { id: "dp-0123456789ab".into(), version: 2, ..department_save() }.shape(), Ok(()));
    for bad in ["", "a b", "a/b", "../x", "d".repeat(TEAM_ID_MAX + 1).as_str()] {
        assert_eq!(t(&|x| x.department = Some(bad.into())), Err(TeamShape::DepartmentId), "{bad:?}");
    }
    assert_eq!(t(&|x| x.department = Some("d".repeat(TEAM_ID_MAX))), Ok(()));
    assert_eq!(t(&|x| x.department = None), Ok(()));
    let del = |id: &str| RecordDelete { id: id.into(), version: 1 };
    assert_eq!((del("tm-0123456789ab").shape("tm-"), del("dp-0123456789ab").shape("tm-"), del("").shape("dp-"), del("dp-0123456789ab").shape("dp-")), (Ok(()), Err(TeamShape::RecordId), Err(TeamShape::RecordId), Ok(())));
    assert_eq!(t(&|x| x.name.clear()), Err(TeamShape::Name));
    assert_eq!(t(&|x| x.name = "n".repeat(TEAM_NAME_MAX + 1)), Err(TeamShape::Name));
    assert_eq!(t(&|x| x.description = "d".repeat(TEAM_DESCRIPTION_MAX + 1)), Err(TeamShape::Description));
    assert_eq!(t(&|x| x.description = "d".repeat(TEAM_DESCRIPTION_MAX)), Ok(()));
    assert_eq!(t(&|x| x.description = "a\rb".into()), Err(TeamShape::Control(TeamField::Description)), "a lone CR is control");
    assert_eq!(t(&|x| x.name = "a\nb".into()), Err(TeamShape::Control(TeamField::Name)), "a name has no line break");
    assert_eq!(t(&|x| x.name = "a\tb".into()), Err(TeamShape::Control(TeamField::Name)));
    for c in ['\u{200b}', '\u{200c}', '\u{200d}', '\u{202a}', '\u{202e}', '\u{2066}', '\u{2069}', '\u{feff}'] {
        assert_eq!(t(&|x| x.name = format!("a{c}b")), Err(TeamShape::Control(TeamField::Name)), "U+{:04X}", c as u32);
    }
    assert_eq!(t(&|x| x.name = "Đội ngũ".into()), Ok(()), "letters of the app language pass");
    assert_eq!(t(&|x| x.lead.clear()), Err(TeamShape::LeadMissing));
    assert_eq!(t(&|x| x.lead = "l".repeat(TEAM_ID_MAX + 1)), Err(TeamShape::NotAgentId(TeamField::Lead, 1)));
    assert_eq!(t(&|x| x.lead = "a/b".into()), Err(TeamShape::NotAgentId(TeamField::Lead, 1)));
    // the count is of the list as sent, before any de-duplication, and comes before the shape of an id
    assert_eq!(t(&|x| x.members = vec!["dev".into(); TEAM_MEMBERS_MAX + 1]), Err(TeamShape::TooManyMembers));
    assert_eq!(t(&|x| x.members = vec!["a b".into(); TEAM_MEMBERS_MAX + 1]), Err(TeamShape::TooManyMembers));
    assert_eq!(t(&|x| x.members = vec!["dev".into(), "ok".into(), "bad id".into()]), Err(TeamShape::NotAgentId(TeamField::Members, 3)));
    assert_eq!(t(&|x| x.members = vec![String::new()]), Err(TeamShape::NotAgentId(TeamField::Members, 1)));
    assert_eq!(t(&|x| x.members = vec!["m".repeat(TEAM_ID_MAX + 1)]), Err(TeamShape::NotAgentId(TeamField::Members, 1)));
    assert_eq!(t(&|x| x.repos = vec!["a".repeat(32); TEAM_REPOS_MAX + 1]), Err(TeamShape::TooManyRepos));
    for bad in ["A".repeat(32), "a".repeat(31), "a".repeat(33), "g".repeat(32), "a".repeat(31) + "é"] {
        assert_eq!(t(&|x| x.repos = vec!["b".repeat(32), bad.clone()]), Err(TeamShape::NotRepoId(2)), "{bad}");
    }
    // a department: the same bounds with no members; its lead is an agent id too
    let d = department_save();
    assert_eq!(d.shape(), Ok(()));
    assert_eq!(DepartmentSave { lead: String::new(), ..d.clone() }.shape(), Err(TeamShape::LeadMissing));
    assert_eq!(DepartmentSave { lead: "x y".into(), ..d.clone() }.shape(), Err(TeamShape::NotAgentId(TeamField::Lead, 1)));
    assert_eq!(DepartmentSave { name: "n".repeat(TEAM_NAME_MAX + 1), ..d.clone() }.shape(), Err(TeamShape::Name));
    assert_eq!(DepartmentSave { repos: vec!["zz".into()], ..d.clone() }.shape(), Err(TeamShape::NotRepoId(1)));
    assert_eq!(DepartmentSave { version: 2, ..d }.shape(), Err(TeamShape::IdVersion));
}

/// AC80, AC83: `\r\n` becomes `\n` in the description and the name is trimmed; the name key is trimmed and lower-cased; the stored lists are sorted
/// with no duplicate.
#[test]
fn normalising_a_save_trims_the_name_turns_crlf_into_lf_and_sorts_the_lists() {
    let n = TeamSave { name: "  Core \t".into(), description: "a\r\nb\r\n".into(), ..team_save() }.normalized();
    assert_eq!((n.name.as_str(), n.description.as_str()), ("Core", "a\nb\n"));
    assert_eq!(n.shape(), Ok(()), "a CRLF text fits once it is LF");
    let raw = TeamSave { description: "a\r\nb".into(), ..team_save() };
    assert_eq!(raw.shape(), Err(TeamShape::Control(TeamField::Description)), "before it is normalised the CR is control");
    assert_eq!(DepartmentSave { name: " Eng ".into(), description: "x\r\ny".into(), ..department_save() }.normalized().description, "x\ny");
    assert_eq!(name_key("  CORE "), name_key("core"));
    assert_ne!(name_key("core"), name_key("cores"));
    assert_eq!(sorted_unique(&["b".into(), "a".into(), "b".into()]), ["a", "b"]);
    assert!(sorted_unique(&[]).is_empty());
    // the lists stay as sent, so an item number is the client's
    assert_eq!(n.members, ["dev", "qa"]);
}

/// AC85: the worst Đội and department lists (every bound at its cap, every character escaped, every state answered, plus one unreadable row) fit
/// one frame, with room to spare.
#[test]
fn the_worst_case_team_and_department_lists_fit_one_frame() {
    let ids: Vec<String> = (0..TEAM_MEMBERS_MAX).map(|i| format!("{i:02}{}", "m".repeat(TEAM_ID_MAX - 2))).collect();
    let states: BTreeMap<String, MemberState> = ids.iter().map(|i| (i.clone(), MemberState::Unreadable)).collect();
    let quotes = |n: usize| "\"".repeat(n);
    let team = Team {
        id: "tm-ffffffffffff".into(),
        version: u32::MAX,
        name: quotes(TEAM_NAME_MAX),
        description: quotes(TEAM_DESCRIPTION_MAX),
        lead: ids[0].clone(),
        members: ids.clone(),
        repos: vec!["f".repeat(32); TEAM_REPOS_MAX],
        department: Some("dp-ffffffffffff".into()),
        created_at: "2026-12-16T10:00:00.000000000Z".into(),
        updated_at: "2026-12-16T10:00:00.000000000Z".into(),
        states: states.clone(),
    };
    let unreadable = vec![RecordRef { id: "tm-ffffffffffff".into(), version: u32::MAX }];
    let teams = TeamsOk { teams: vec![team.clone(); TEAMS_MAX], unreadable: unreadable.clone() };
    let size = encode(&Frame::Res(Response::ok(u64::MAX, &teams))).expect("64 Đội fit one frame").len();
    assert!(size < MAX_FRAME / 2, "{size} bytes leave half the frame free");
    let dep = Department { id: "dp-ffffffffffff".into(), version: u32::MAX, name: team.name.clone(), description: team.description.clone(), lead: ids[0].clone(), repos: team.repos.clone(), created_at: team.created_at.clone(), updated_at: team.updated_at.clone(), states: [(ids[0].clone(), MemberState::Terminated)].into() };
    let deps = DepartmentsOk { departments: vec![dep; DEPARTMENTS_MAX], unreadable };
    assert!(encode(&Frame::Res(Response::ok(u64::MAX, &deps))).expect("16 departments fit one frame").len() < MAX_FRAME / 8);
}

/// V2-3 (AC105): the six commands have their names and come back equal, and no variant is added to an enum an older Desktop reads in an answer.
#[test]
fn the_six_team_and_department_commands_have_their_wire_names_and_round_trip() {
    let del = RecordDelete { id: "tm-1".into(), version: 3 };
    for (c, name) in [
        (Command::TeamList(Empty {}), "team.list"),
        (Command::TeamSave(team_save()), "team.save"),
        (Command::TeamDelete(del.clone()), "team.delete"),
        (Command::DepartmentList(Empty {}), "department.list"),
        (Command::DepartmentSave(department_save()), "department.save"),
        (Command::DepartmentDelete(del.clone()), "department.delete"),
    ] {
        let w = wire(&req(1, c.clone()));
        assert_eq!(w["cmd"], name);
        roundtrip(req(1, c));
    }
    assert_eq!(wire(&req(2, Command::TeamDelete(del)))["args"], json!({ "id": "tm-1", "version": 3 }));
    assert_eq!(wire(&req(3, Command::TeamSave(team_save())))["args"]["members"], json!(["dev", "qa"]));
}

/// V2-4 (AC139 c, AC145): the three use commands have their wire names and come back equal; none of the names is a start or a run, and `Command` has no
/// other variant of the family (the source is counted).
#[test]
fn the_three_use_commands_have_their_wire_names_round_trip_and_none_is_a_start() {
    let del = RecordDelete { id: "wu-0123456789ab".into(), version: 3 };
    let names = ["workflow_use.list", "workflow_use.save", "workflow_use.delete"];
    for (c, name) in [(Command::WorkflowUseList(Empty {}), names[0]), (Command::WorkflowUseSave(use_save()), names[1]), (Command::WorkflowUseDelete(del.clone()), names[2])] {
        assert_eq!(wire(&req(1, c.clone()))["cmd"], name);
        roundtrip(req(1, c));
    }
    assert_eq!(wire(&req(2, Command::WorkflowUseDelete(del)))["args"], json!({ "id": "wu-0123456789ab", "version": 3 }));
    assert!(names.iter().all(|n| !n.contains("start") && !n.contains("run")), "no use command is a start");
    let msg = include_str!("msg.rs");
    assert_eq!(msg.matches("#[serde(rename = \"workflow_use.").count(), 3, "Command gains only these three variants of the family");
    assert_eq!(msg.matches("CAP_WORKFLOW_USES").count(), 1, "one cap");
}

/// V2-4 (AC117 r, AC131, AC145): `WfRunStart` has the optional key `workflowUse`: a well-typed one decodes and round-trips, one of the wrong type fails,
/// a start with none encodes no such key; and `WorkflowRun` has three optional keys that are skipped when empty and read back when there.
#[test]
fn a_start_names_a_use_by_workflow_use_and_a_run_says_it_in_three_optional_keys() {
    let base = json!({ "workflow": "wf-1", "task": "t", "cwd": "/r" });
    let none: WfRunStart = serde_json::from_value(base.clone()).unwrap();
    assert_eq!(none.workflow_use, None);
    assert!(serde_json::to_value(&none).unwrap().get("workflowUse").is_none(), "a start with no use encodes no key");
    let mut with = base.clone();
    with["workflowUse"] = json!("wu-0123456789ab");
    let a: WfRunStart = serde_json::from_value(with.clone()).unwrap();
    assert_eq!(a.workflow_use.as_deref(), Some("wu-0123456789ab"));
    let back = serde_json::to_value(&a).unwrap();
    assert_eq!(back["workflowUse"], "wu-0123456789ab");
    assert_eq!(serde_json::from_value::<WfRunStart>(back).unwrap(), a, "it comes back as it went in");
    let c = Command::WfRunStart(a);
    assert_eq!(wire(&req(1, c.clone()))["args"]["workflowUse"], "wu-0123456789ab");
    roundtrip(req(1, c));
    for bad in [json!(3), json!([]), json!({}), json!(true)] {
        let mut x = base.clone();
        x["workflowUse"] = bad;
        assert!(serde_json::from_value::<WfRunStart>(x).is_err(), "a use of the wrong type");
    }
    let run = |v: serde_json::Value| -> WorkflowRun {
        let mut r = json!({ "id": "wr-1", "workflowId": "wf-1", "name": "n", "taskId": "tk-1", "state": "running", "ticket": "", "createdAt": "t", "decidedBy": "desktop", "stages": [] });
        for (k, x) in v.as_object().unwrap() {
            r[k] = x.clone();
        }
        serde_json::from_value(r).unwrap()
    };
    let plain = run(json!({}));
    assert_eq!((plain.workflow_use.clone(), plain.department.clone(), plain.team.clone()), (None, None, None), "a run from before reads as none");
    let w = serde_json::to_value(&plain).unwrap();
    assert!(["workflowUse", "department", "team"].iter().all(|k| w.get(k).is_none()), "skipped when empty");
    let used = run(json!({ "workflowUse": "wu-1", "department": "dp-1", "team": "tm-1" }));
    assert_eq!((used.workflow_use.as_deref(), used.department.as_deref(), used.team.as_deref()), (Some("wu-1"), Some("dp-1"), Some("tm-1")));
    let w = serde_json::to_value(&used).unwrap();
    assert_eq!((w["workflowUse"].as_str(), w["department"].as_str(), w["team"].as_str()), (Some("wu-1"), Some("dp-1"), Some("tm-1")));
}

fn use_save() -> WorkflowUseSave {
    WorkflowUseSave { department: "dp-1".into(), workflow: Some("wf-1".into()), folders: vec!["/r/a".into()], ..Default::default() }
}

fn repo_use_save() -> WorkflowUseSave {
    WorkflowUseSave { department: "dp-1".into(), repo_id: Some("a".repeat(32)), file_name: Some("build.yml".into()), ..Default::default() }
}

/// V2-4 (AC117, AC145): the request has camelCase keys, defaults what 18.3 says, and refuses each key it does not know (so it fails to decode and nothing
/// is written); a wrong-typed known key fails too; the cap is one name and `PROTO` stays 1.
#[test]
fn the_use_request_defaults_what_the_spec_says_and_refuses_each_key_it_does_not_know_or_types_wrong() {
    assert_eq!((PROTO, CAP_WORKFLOW_USES), (1, "workflow_uses"));
    assert_ne!(CAP_WORKFLOW_USES, CAP_TEAMS);
    let full = WorkflowUseSave { id: "wu-0123456789ab".into(), version: 2, team: Some("tm-1".into()), file_name: Some("f".into()), repo_id: Some("b".repeat(32)), ..use_save() };
    let v = serde_json::to_value(&full).unwrap();
    for k in ["id", "version", "department", "team", "workflow", "folders", "repoId", "fileName"] {
        assert!(v.get(k).is_some(), "{k}");
    }
    assert_eq!(serde_json::from_value::<WorkflowUseSave>(v.clone()).unwrap(), full);
    let bare: WorkflowUseSave = serde_json::from_value(json!({ "version": 0, "department": "dp-1" })).unwrap();
    assert_eq!(bare, WorkflowUseSave { department: "dp-1".into(), ..Default::default() });
    assert_eq!(bare.shape(), Err(UseShape::Kind));
    assert!(serde_json::from_value::<WorkflowUseSave>(json!({ "department": "dp-1" })).is_err(), "the version is required");
    assert!(serde_json::from_value::<WorkflowUseSave>(json!({ "version": 0 })).is_err(), "the department is required");
    // the 14 keys of AC117 and some more, answer-only ones among them
    for key in [
        "name", "description", "grant", "dirs", "cwd", "env", "command", "script", "path", "ceiling", "state", "decider", "decidedBy", "createdAt", // the 14
        "updatedAt", "workflowGone", "workflowUse", "workflow_use", "Folders",
    ] {
        let mut x = v.clone();
        x[key] = json!("CANARY");
        assert!(serde_json::from_value::<WorkflowUseSave>(x).is_err(), "{key}");
    }
    for (key, bad) in [("version", json!("1")), ("folders", json!("/r")), ("workflow", json!(3)), ("team", json!([])), ("id", json!(null)), ("fileName", json!({}))] {
        let mut x = v.clone();
        x[key] = bad;
        assert!(serde_json::from_value::<WorkflowUseSave>(x).is_err(), "{key} of the wrong type");
    }
}

/// AC117, AC118: each bound of the pure shape check is refused with a typed reason, at its edge and one past it; the kinds are never mixed (both kinds,
/// one const list); the count of folders is of the list as sent and comes before the length of a folder; a save at every bound passes.
#[test]
fn the_use_shape_check_refuses_each_bound_and_a_mixed_kind_and_passes_a_save_at_every_bound() {
    assert_eq!(use_save().shape(), Ok(()));
    assert_eq!(repo_use_save().shape(), Ok(()));
    let edge = WorkflowUseSave {
        id: "wu-0123456789ab".into(),
        version: 9,
        department: "d".repeat(TEAM_ID_MAX),
        team: Some("t".repeat(TEAM_ID_MAX)),
        workflow: Some("w".repeat(TEAM_ID_MAX)),
        folders: vec!["x".repeat(USE_FOLDER_MAX); USE_FOLDERS_MAX],
        ..Default::default()
    };
    assert_eq!(edge.shape(), Ok(()));
    let edge_repo = WorkflowUseSave { file_name: Some("n".repeat(USE_FILE_NAME_MAX)), ..repo_use_save() };
    assert_eq!(edge_repo.shape(), Ok(()));
    let t = |base: &WorkflowUseSave, f: &dyn Fn(&mut WorkflowUseSave)| {
        let mut x = base.clone();
        f(&mut x);
        x.normalized().shape()
    };
    let (iku, repo) = (use_save(), repo_use_save());
    for base in [&iku, &repo] {
        assert_eq!(t(base, &|x| x.version = 1), Err(UseShape::IdVersion), "a version with no id");
        assert_eq!(t(base, &|x| x.id = "wu-0123456789ab".into()), Err(UseShape::IdVersion), "an id with version 0");
        for bad in ["wu-1", "tm-0123456789ab", "wu-0123456789AB", "wu-0123456789abc", "0123456789ab", "wu-../etc/passwd"] {
            assert_eq!(t(base, &|x| {
                x.id = bad.into();
                x.version = 3
            }), Err(UseShape::RecordId), "{bad}");
        }
        assert_eq!(t(base, &|x| {
            x.id = "wu-0123456789ab".into();
            x.version = 3
        }), Ok(()));
        for bad in ["", "a b", "a/b", "../x", &"d".repeat(TEAM_ID_MAX + 1)] {
            assert_eq!(t(base, &|x| x.department = bad.into()), Err(UseShape::NotId(UseField::Department)), "{bad:?}");
            assert_eq!(t(base, &|x| x.team = Some(bad.into())), Err(UseShape::NotId(UseField::Team)), "{bad:?}");
        }
        assert_eq!(t(base, &|x| x.team = Some("tm-1".into())), Ok(()));
        for bad in ["A".repeat(32), "a".repeat(31), "a".repeat(33), "g".repeat(32), "a".repeat(31) + "é", String::new()] {
            assert_eq!(t(base, &|x| x.repo_id = Some(bad.clone())), Err(UseShape::NotId(UseField::RepoId)), "{bad}");
        }
        assert_eq!(t(base, &|x| x.workflow = Some("a/b".into())), Err(UseShape::NotId(UseField::Workflow)));
        assert_eq!(t(base, &|x| x.workflow = Some(String::new())), Err(UseShape::NotId(UseField::Workflow)));
    }
    // the count is of the list as sent, and comes before the length of a folder
    assert_eq!(t(&iku, &|x| x.folders = vec!["/r".into(); USE_FOLDERS_MAX + 1]), Err(UseShape::TooManyFolders));
    assert_eq!(t(&iku, &|x| x.folders = vec!["x".repeat(USE_FOLDER_MAX + 1); USE_FOLDERS_MAX + 1]), Err(UseShape::TooManyFolders));
    assert_eq!(t(&iku, &|x| x.folders = vec!["/r".into(), "/s".into(), "x".repeat(USE_FOLDER_MAX + 1)]), Err(UseShape::FolderTooLong(3)));
    assert_eq!(t(&iku, &|x| x.folders = vec!["é".repeat(USE_FOLDER_MAX / 2 + 1)]), Err(UseShape::FolderTooLong(1)), "bytes, not characters");
    // the file name: trimmed, 1 to 120 bytes, no control character, none of the invisible ones
    assert_eq!(t(&repo, &|x| x.file_name = Some(" \t ".into())), Err(UseShape::FileName), "empty after the trim");
    assert_eq!(t(&repo, &|x| x.file_name = Some("n".repeat(USE_FILE_NAME_MAX + 1))), Err(UseShape::FileName));
    assert_eq!(t(&repo, &|x| x.file_name = Some(format!("  {}  ", "n".repeat(USE_FILE_NAME_MAX)))), Ok(()), "the trim comes first");
    assert_eq!(t(&repo, &|x| x.file_name = Some("a\nb".into())), Err(UseShape::Control(UseField::FileName)));
    assert_eq!(t(&repo, &|x| x.file_name = Some("a\tb".into())), Err(UseShape::Control(UseField::FileName)));
    assert_eq!(t(&repo, &|x| x.file_name = Some("a\u{7}b".into())), Err(UseShape::Control(UseField::FileName)));
    for c in ['\u{ad}', '\u{200b}', '\u{202e}', '\u{2066}', '\u{feff}'] {
        assert_eq!(t(&repo, &|x| x.file_name = Some(format!("a{c}b"))), Err(UseShape::Control(UseField::FileName)), "U+{:04X}", c as u32);
    }
    assert_eq!(t(&repo, &|x| x.file_name = Some("Quy trình.yml".into())), Ok(()), "letters of the app language pass");
    // AC118: both kinds, one list; each wrong mix is refused and names no text
    type Edit = dyn Fn(&mut WorkflowUseSave);
    let cases: [(&str, &WorkflowUseSave, &Edit, UseShape); 10] = [
        ("an ikeTerm use with no workflow", &iku, &|x| x.workflow = None, UseShape::Kind),
        ("an ikeTerm use with no folder", &iku, &|x| x.folders.clear(), UseShape::Missing(UseField::Folders)),
        ("an ikeTerm use with a repo id", &iku, &|x| x.repo_id = Some("a".repeat(32)), UseShape::Kind),
        ("an ikeTerm use with a file name", &iku, &|x| x.file_name = Some("f".into()), UseShape::NotForKind(UseField::FileName)),
        ("a repo use with no repo id", &repo, &|x| x.repo_id = None, UseShape::Kind),
        ("a repo use with no file name", &repo, &|x| x.file_name = None, UseShape::Missing(UseField::FileName)),
        ("a repo use with a workflow", &repo, &|x| x.workflow = Some("wf-1".into()), UseShape::Kind),
        ("a repo use with a folder", &repo, &|x| x.folders = vec!["/r".into()], UseShape::NotForKind(UseField::Folders)),
        ("a use of neither kind", &iku, &|x| x.workflow = None, UseShape::Kind),
        ("both kinds", &repo, &|x| x.folders = vec!["/r".into()], UseShape::NotForKind(UseField::Folders)),
    ];
    for (what, base, f, want) in cases {
        assert_eq!(t(base, f), Err(want), "{what}");
    }
}

/// AC124: the file name is trimmed; the folders stay as sent, so an item number is the client's.
#[test]
fn normalising_a_use_trims_the_file_name_and_keeps_the_folders_as_sent() {
    let n = WorkflowUseSave { file_name: Some("  a.yml \n".into()), folders: vec![" /b ".into(), "/a".into(), "/a".into()], ..repo_use_save() }.normalized();
    assert_eq!(n.file_name.as_deref(), Some("a.yml"));
    assert_eq!(n.folders, [" /b ", "/a", "/a"]);
    assert_eq!(use_save().normalized().file_name, None);
}

/// AC117, AC145: the answers round-trip and leave the optional keys and an empty `unreadable` and a false `workflowGone` absent.
#[test]
fn the_use_answers_round_trip_and_leave_an_empty_optional_key_absent() {
    let plain = WorkflowUse {
        id: "wu-0123456789ab".into(),
        version: 1,
        department: "dp-1".into(),
        team: None,
        workflow: Some("wf-1".into()),
        folders: vec![UseFolder { path: "/r".into(), repo_id: None }],
        repo_id: None,
        file_name: None,
        created_at: "t".into(),
        updated_at: "t".into(),
        workflow_gone: false,
    };
    let v = serde_json::to_value(&plain).unwrap();
    for k in ["team", "repoId", "fileName", "workflowGone"] {
        assert!(v.get(k).is_none(), "{k} is absent");
    }
    assert!(v["folders"][0].get("repoId").is_none());
    assert_eq!(serde_json::from_value::<WorkflowUse>(v).unwrap(), plain);
    let full = WorkflowUse {
        team: Some("tm-1".into()),
        folders: vec![UseFolder { path: "/r".into(), repo_id: Some("a".repeat(32)) }],
        workflow_gone: true,
        ..plain.clone()
    };
    let v = serde_json::to_value(&full).unwrap();
    assert_eq!((v["team"].as_str(), v["workflowGone"].as_bool(), v["folders"][0]["repoId"].as_str()), (Some("tm-1"), Some(true), Some("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")));
    assert_eq!(serde_json::from_value::<WorkflowUse>(v).unwrap(), full);
    let ok = WorkflowUsesOk { uses: vec![plain.clone()], unreadable: vec![] };
    let v = serde_json::to_value(&ok).unwrap();
    assert!(v.get("unreadable").is_none());
    assert_eq!(serde_json::from_value::<WorkflowUsesOk>(v).unwrap(), ok);
    let bad = WorkflowUsesOk { unreadable: vec![RecordRef { id: "wu-9".into(), version: 4 }], ..ok };
    let v = serde_json::to_value(&bad).unwrap();
    assert_eq!(v["unreadable"], json!([{ "id": "wu-9", "version": 4 }]));
    assert_eq!(serde_json::from_value::<WorkflowUsesOk>(v).unwrap(), bad);
    let one = WorkflowUseOk { workflow_use: plain };
    let v = serde_json::to_value(&one).unwrap();
    assert!(v.get("workflowUse").is_some());
    assert_eq!(serde_json::from_value::<WorkflowUseOk>(v).unwrap(), one);
}

/// AC123: 64 uses of 4 folders of 1024 bytes each, made of characters JSON escapes to two bytes, each folder with a repo id, fit one frame with room to
/// spare, and the caps are the spec's.
#[test]
fn the_worst_case_use_list_fits_one_frame() {
    assert_eq!((USES_MAX, USE_FOLDERS_MAX, USE_FOLDER_MAX, USE_FILE_NAME_MAX), (64, 4, 1024, 120));
    let ids = "i".repeat(TEAM_ID_MAX);
    let uses: Vec<WorkflowUse> = (0..USES_MAX)
        .map(|i| WorkflowUse {
            id: format!("wu-{i:012x}"),
            version: u32::MAX,
            department: ids.clone(),
            team: Some(ids.clone()),
            workflow: Some(ids.clone()),
            folders: vec![UseFolder { path: "\"".repeat(USE_FOLDER_MAX), repo_id: Some("f".repeat(32)) }; USE_FOLDERS_MAX],
            repo_id: None,
            file_name: None,
            created_at: "2026-12-17T00:00:00.000000000+00:00".into(),
            updated_at: "2026-12-17T00:00:00.000000000+00:00".into(),
            workflow_gone: true,
        })
        .collect();
    let unreadable = (0..USES_MAX).map(|i| RecordRef { id: format!("wu-{i:012x}"), version: u32::MAX }).collect();
    let all = WorkflowUsesOk { uses, unreadable };
    let size = encode(&Frame::Res(Response::ok(u64::MAX, &all))).expect("64 uses fit one frame").len();
    assert!(size < MAX_FRAME * 6 / 10, "{size} bytes leave room in the frame");
    assert!(size > USES_MAX * USE_FOLDERS_MAX * USE_FOLDER_MAX * 2, "the escapes are counted: {size}");
}

// ---- V2-5: the typed assignee of a Việc (IKE-344, docs/v2-agent-definitions-spec.md 20.3) ----

fn typed(kind: AssigneeKind, id: &str) -> AssigneeRef {
    AssigneeRef { kind, id: id.into() }
}

/// V2-5 (AC178, AC155): a request with no typed value encodes with no `assigneeTarget` key (the test fails if the skip is dropped); a well-typed one
/// decodes and round-trips; `department` and `person` are no kind and each key inside the object that is not `kind` or `id` fails; the kind is a closed word list.
#[test]
fn the_typed_assignee_encodes_nothing_when_absent_and_decodes_only_a_closed_kind_and_two_keys() {
    let create: ItemCreate = serde_json::from_value(json!({ "title": "x", "type": "task" })).unwrap();
    assert!(serde_json::to_value(&create).unwrap().get("assigneeTarget").is_none(), "a create with no typed value encodes no key");
    let edit: ItemEdit = serde_json::from_value(json!({ "id": "wi-1" })).unwrap();
    assert!(serde_json::to_value(&edit).unwrap().get("assigneeTarget").is_none(), "an edit with no typed value encodes no key");
    for kind in [AssigneeKind::Agent, AssigneeKind::Team, AssigneeKind::Use] {
        let t = typed(kind, "id-1_a");
        let with = ItemCreate { assignee_target: Some(t.clone()), ..create.clone() };
        let v = serde_json::to_value(&with).unwrap();
        assert_eq!(v["assigneeTarget"], json!({ "kind": kind.as_str(), "id": "id-1_a" }));
        assert_eq!(serde_json::from_value::<ItemCreate>(v).unwrap(), with);
        let with = ItemEdit { assignee_target: Some(t), ..edit.clone() };
        assert_eq!(serde_json::from_value::<ItemEdit>(serde_json::to_value(&with).unwrap()).unwrap(), with);
    }
    for bad in ["department", "person", "Agent", "", "name"] {
        assert!(serde_json::from_value::<AssigneeRef>(json!({ "kind": bad, "id": "a" })).is_err(), "{bad} is no kind");
    }
    for key in ["name", "state", "lead", "members", "decider", "decidedBy"] {
        assert!(serde_json::from_value::<AssigneeRef>(json!({ "kind": "agent", "id": "a", key: "x" })).is_err(), "{key}");
    }
    assert!(serde_json::from_value::<AssigneeRef>(json!({ "kind": "agent" })).is_err(), "no id");
    assert!(serde_json::from_value::<ItemEdit>(json!({ "id": "wi-1", "assigneeTarget": { "kind": "team", "id": 5 } })).is_err(), "a wrong-typed id");
    assert!(serde_json::from_value::<ItemEdit>(json!({ "id": "wi-1", "assigneeTarget": { "kind": "team", "id": "a" }, "other": 1 })).is_err(), "an unknown key still fails");
    assert_eq!(AssigneeKind::parse("use"), Some(AssigneeKind::Use));
    assert_eq!(AssigneeKind::parse("department"), None);
}

/// V2-5 (20.1 decision 3): the shape is 1 to 64 bytes of ASCII letters, digits, `-` and `_`, for every kind.
#[test]
fn the_shape_of_a_typed_id_is_a_plain_id_of_at_most_64_bytes() {
    let ok = |id: &str| typed(AssigneeKind::Agent, id).shape();
    assert!(ok("dev") && ok("wu-0123456789ab") && ok("A_b-1") && ok(&"a".repeat(64)));
    for bad in ["", " ", "a b", "a.b", "a/b", "é", "a\n", &"a".repeat(65)] {
        assert!(!ok(bad), "{bad:?}");
    }
}

/// V2-5 (AC162, 20.1 decision 7): the text is trimmed, cut to 80 characters (never bytes), trimmed again; a name that cannot be read is `None`.
#[test]
fn the_assignee_text_is_trimmed_cut_at_80_characters_and_trimmed_again_and_none_for_a_name_that_cannot_be_read() {
    assert_eq!(ASSIGNEE_MAX, 80);
    assert_eq!(assignee_text("  Dev  ").as_deref(), Some("Dev"));
    let long = "a".repeat(120);
    assert_eq!(assignee_text(&long).map(|t| t.chars().count()), Some(80));
    // a cut that lands after a space: no outer space is left
    let at_space = format!("{} {}", "b".repeat(79), "c".repeat(40));
    let cut = assignee_text(&at_space).unwrap();
    assert_eq!((cut.chars().count(), cut == cut.trim()), (79, true), "{cut:?}");
    // characters, not bytes: 120 two-byte characters keep 80 of them
    assert_eq!(assignee_text(&"é".repeat(120)).map(|t| (t.chars().count(), t.len())), Some((80, 160)));
    for none in ["", "   ", "a\nb", "a\tb", "a\u{202e}b", "\u{200b}", "a\u{0}b", "\u{ad}x"] {
        assert_eq!(assignee_text(none), None, "{none:?}");
    }
    // a control character past the cut is cut away with the rest: the text is what is kept
    assert_eq!(assignee_text(&format!("{}\n", "z".repeat(80))).map(|t| t.len()), Some(80));
}

/// V2-5 (20.3): what each kind answers, and the key set of a Việc with none (the encode of a `WorkItem` with no typed value is what it was).
#[test]
fn the_assignee_answer_holds_what_the_kind_finds_and_a_viec_with_none_encodes_no_key() {
    let enc = |n: AssigneeNow| serde_json::to_value(n).unwrap();
    assert_eq!(enc(AssigneeNow::agent("dev", Some("available"))), json!({ "kind": "agent", "id": "dev", "state": "available" }));
    assert_eq!(enc(AssigneeNow::agent("dev", Some("no-such-word"))), json!({ "kind": "agent", "id": "dev", "state": "unreadable" }));
    assert_eq!(enc(AssigneeNow::agent("dev", None)), json!({ "kind": "agent", "id": "dev", "missing": true }));
    assert_eq!(enc(AssigneeNow::team("tm-1", true)), json!({ "kind": "team", "id": "tm-1" }), "an Đội that exists encodes kind and id only");
    assert_eq!(enc(AssigneeNow::team("tm-1", false)), json!({ "kind": "team", "id": "tm-1", "missing": true }));
    assert_eq!(enc(AssigneeNow::of_use("wu-1", true, true)), json!({ "kind": "use", "id": "wu-1", "workflowMissing": true }));
    assert_eq!(enc(AssigneeNow::of_use("wu-1", true, false)), json!({ "kind": "use", "id": "wu-1" }));
    assert_eq!(enc(AssigneeNow::of_use("wu-1", false, true)), json!({ "kind": "use", "id": "wu-1", "missing": true }), "no row: missing, and no flag for a workflow of a use that is not there");
    assert_eq!(enc(AssigneeNow::unreadable()), json!({ "unreadable": true }));
    for n in [AssigneeNow::agent("a", Some("paused")), AssigneeNow::team("t", false), AssigneeNow::of_use("u", true, true), AssigneeNow::unreadable()] {
        assert_eq!(serde_json::from_value::<AssigneeNow>(enc(n.clone())).unwrap(), n);
    }
}

/// V2-5 (AC178): `PROTO` stays 1, the cap is one name after `workflow_uses`' constant, `Command` gains no variant for it and `WorkItem` carries the key
/// only when set. The source is counted: the three new types and the cap are the whole diff of `msg.rs`.
#[test]
fn the_typed_assignee_adds_one_cap_one_optional_key_each_and_no_command() {
    assert_eq!((PROTO, CAP_ITEM_ASSIGNEE), (1, "item_assignee"));
    assert_ne!(CAP_ITEM_ASSIGNEE, CAP_WORKFLOW_USES);
    let msg = include_str!("msg.rs");
    assert_eq!(msg.matches("CAP_ITEM_ASSIGNEE").count(), 1, "one cap");
    assert!(!msg.contains("rename = \"assignee"), "no command of its own");
    let item = |target: Option<AssigneeNow>| WorkItem {
        id: "wi-0123456789ab".into(),
        key: "VIEC-1".into(),
        item_type: ItemType::Task,
        parent: None,
        title: "t".into(),
        description: String::new(),
        criteria: String::new(),
        status: ItemStatus::Backlog,
        rev: 1,
        priority: 0,
        labels: vec![],
        assignee: Some("Dev".into()),
        source: None,
        blocked: false,
        blocked_reason: None,
        repo: None,
        repo_id: None,
        decided_by: "desktop".into(),
        decider_id: "f".repeat(64),
        decided_at: "x".into(),
        created_at: "x".into(),
        updated_at: "x".into(),
        assignee_target: target,
    };
    let plain = serde_json::to_value(item(None)).unwrap();
    let mut keys: Vec<&str> = plain.as_object().unwrap().keys().map(String::as_str).collect();
    keys.sort();
    assert_eq!(
        keys,
        ["assignee", "blocked", "blockedReason", "createdAt", "criteria", "decidedAt", "decidedBy", "deciderId", "description", "id", "key", "labels", "parent", "priority", "repo", "repoId", "rev", "source", "status", "title", "type", "updatedAt"],
        "the exact keys of before"
    );
    let typed = serde_json::to_value(item(Some(AssigneeNow::agent("dev", Some("available"))))).unwrap();
    assert_eq!(typed["assigneeTarget"], json!({ "kind": "agent", "id": "dev", "state": "available" }));
    assert_eq!(typed["assignee"], "Dev", "the old text is still there");
    // a copy of the key list of before decodes the new answer: an older Desktop drops the key, it does not fail
    assert!(serde_json::from_value::<WorkItem>(typed).is_ok());
}

/// docs/host-language-spec.md 7.1: one command, its argument a String so an unknown word is answered and not a broken frame.
#[test]
fn the_language_is_one_command_with_one_word() {
    assert_eq!(CAP_LANGUAGE, "language");
    let wire = serde_json::json!({ "cmd": "language.set", "args": { "lang": "ja" } });
    let cmd: Command = serde_json::from_value(wire.clone()).unwrap();
    assert_eq!(cmd, Command::LanguageSet(LanguageSet { lang: "ja".into() }));
    assert_eq!(serde_json::to_value(&cmd).unwrap(), wire);
    assert!(serde_json::from_value::<Command>(serde_json::json!({ "cmd": "language.set", "args": {} })).is_err());
}

/// V3-2: `agent.activity` and its answer on the wire; an optional key is absent when unset, a key a later host adds is passed over, the cap is one
/// name and `PROTO` stays 1.
#[test]
fn the_agent_activity_command_and_answer_have_their_wire_shapes() {
    assert_eq!((PROTO, CAP_AGENT_ACTIVITY), (1, "agent_activity"));
    let c = Command::AgentActivity(Empty {});
    assert_eq!((wire(&req(1, c.clone()))["cmd"].clone(), wire(&req(1, c.clone()))["args"].clone()), (json!("agent.activity"), json!({})));
    roundtrip(req(1, c));
    let full = AgentActivityOk {
        agents: vec![AgentActivity {
            role: "dev".into(),
            now: AgentNowWord::Waiting,
            going: vec![AgentGoing { execution: "ex-1".into(), task: "tk-1".into(), run: Some("wr-1".into()), started_at: "a".into(), state: AgentNowWord::Waiting }],
            last: Some(AgentLast { ended_at: "b".into(), outcome: Some(AgentLastOutcome::LimitReached) }),
        }],
    };
    let shape = json!({ "agents": [{ "role": "dev", "now": "waiting", "going": [{ "execution": "ex-1", "task": "tk-1", "run": "wr-1", "startedAt": "a", "state": "waiting" }], "last": { "endedAt": "b", "outcome": "limit_reached" } }] });
    assert_eq!(serde_json::to_value(&full).unwrap(), shape);
    assert_eq!(serde_json::from_value::<AgentActivityOk>(shape).unwrap(), full);
    let bare = json!({ "agents": [{ "role": "qa", "now": "idle", "going": [] }] });
    assert_eq!(serde_json::to_value(serde_json::from_value::<AgentActivityOk>(bare.clone()).unwrap()).unwrap(), bare);
    let later = json!({ "agents": [{ "role": "qa", "now": "idle", "going": [], "since": "x", "last": { "endedAt": "b", "note": 1 } }], "more": 1 });
    assert_eq!(serde_json::from_value::<AgentActivityOk>(later).unwrap().agents[0].last, Some(AgentLast { ended_at: "b".into(), outcome: None }));
    let words = |w: &[AgentNowWord]| w.iter().map(|w| w.as_str()).collect::<Vec<_>>();
    assert_eq!(words(&[AgentNowWord::Idle, AgentNowWord::Starting, AgentNowWord::Running, AgentNowWord::Waiting, AgentNowWord::Unreadable]), ["idle", "starting", "running", "waiting", "unreadable"]);
}

/// V3-6: the cap and the two commands as the contract writes them.
#[test]
fn the_transcript_commands_and_their_cap_are_as_the_contract_writes_them() {
    assert_eq!(CAP_TRANSCRIPTS, "transcripts");
    for (c, want) in [
        (Command::TranscriptGet(TranscriptGet { execution: "ex-1".into(), after: None }), json!({ "cmd": "transcript.get", "args": { "execution": "ex-1" } })),
        (Command::TranscriptGet(TranscriptGet { execution: "ex-1".into(), after: Some(json!(4)) }), json!({ "cmd": "transcript.get", "args": { "execution": "ex-1", "after": 4 } })),
        (Command::TranscriptKeep(TranscriptKeep { keep: None }), json!({ "cmd": "transcript.keep", "args": {} })),
        (Command::TranscriptKeep(TranscriptKeep { keep: Some(json!(false)) }), json!({ "cmd": "transcript.keep", "args": { "keep": false } })),
    ] {
        let sent = wire(&req(1, c.clone()));
        assert_eq!(json!({ "cmd": sent["cmd"], "args": sent["args"] }), want);
        roundtrip(req(1, c));
    }
}

/// V3-4: the two commands of the limit of runs under their wire names, `null` clears it, and `place.list` leaves out what it does not have. `PROTO`
/// stays 1.
#[test]
fn the_place_commands_and_their_answer_have_their_wire_shapes() {
    assert_eq!((PROTO, CAP_PLACES), (1, "places"));
    for (c, shape) in [
        (Command::PlaceList(Empty {}), json!({ "cmd": "place.list", "args": {} })),
        (Command::PlaceLimit(PlaceLimit { limit: Some(2) }), json!({ "cmd": "place.limit", "args": { "limit": 2 } })),
        (Command::PlaceLimit(PlaceLimit { limit: None }), json!({ "cmd": "place.limit", "args": { "limit": null } })),
    ] {
        let sent = wire(&req(1, c.clone()));
        assert_eq!(json!({ "cmd": sent["cmd"], "args": sent["args"] }), shape);
        roundtrip(req(1, c));
    }
    for bad in [json!({}), json!({ "limit": -1 }), json!({ "limit": 1.5 }), json!({ "limit": "3" }), json!({ "limit": 4294967297u64 })] {
        assert_eq!(serde_json::from_value::<PlaceLimit>(bad.clone()).unwrap().limit, Some(0), "{bad}");
    }
    // `canWait` goes only when true; `place.cancel` names the request; the answer of a start is the run as before, or what waits
    assert!(serde_json::from_value::<ExecutionStart>(json!({ "task": "tk-1", "canWait": true })).unwrap().can_wait);
    assert!(serde_json::to_value(ExecutionStart { task: "tk-1".into(), ..Default::default() }).unwrap().get("canWait").is_none());
    assert_eq!(serde_json::to_value(ExecutionStart { task: "tk-1".into(), can_wait: true, ..Default::default() }).unwrap()["canWait"], true);
    let cancel = Command::PlaceCancel(IdRef { id: "rq-1".into() });
    let sent = wire(&req(1, cancel.clone()));
    assert_eq!(json!({ "cmd": sent["cmd"], "args": sent["args"] }), json!({ "cmd": "place.cancel", "args": { "id": "rq-1" } }));
    roundtrip(req(1, cancel));
    let waits = Started::Waits { waiting: PlaceWaiting { task: "tk-1".into(), request: Some("rq-1".into()), asked_at: "a".into(), ..Default::default() } };
    let shape = json!({ "waiting": { "task": "tk-1", "request": "rq-1", "askedAt": "a" } });
    assert_eq!(serde_json::to_value(&waits).unwrap(), shape);
    assert_eq!(serde_json::from_value::<Started>(shape).unwrap(), waits);
    assert!(serde_json::from_value::<Started>(json!({})).is_err());
    let full = PlacesOk { limit: Some(2), going: 2, waiting: vec![PlaceWaiting { task: "tk-1".into(), run: Some("wr-1".into()), asked_at: "a".into(), ..Default::default() }, PlaceWaiting { task: "tk-2".into(), plan: Some("pl-1".into()), asked_at: "b".into(), ..Default::default() }], removed: vec![] };
    let shape = json!({ "limit": 2, "going": 2, "waiting": [{ "task": "tk-1", "run": "wr-1", "askedAt": "a" }, { "task": "tk-2", "plan": "pl-1", "askedAt": "b" }], "removed": [] });
    assert_eq!(serde_json::to_value(&full).unwrap(), shape);
    assert_eq!(serde_json::from_value::<PlacesOk>(shape).unwrap(), full);
    assert_eq!(serde_json::to_value(PlacesOk::default()).unwrap(), json!({ "going": 0, "waiting": [], "removed": [] }));
}

/// AC242 (IKE-389): the wire of a stage's fix loop Tasks.
#[test]
fn a_stage_says_the_tasks_of_its_fix_loop_and_one_with_none_has_no_key() {
    let none = RunStage { condition: None, passed_over: false, checks: Default::default(), check_fixes: Default::default(), id: "s1".into(), name: "Build".into(), state: StepState::Running, round: 1, manual: false, note: None, steps: vec![], loop_tasks: vec![] };
    let plain = r#"{"id":"s1","name":"Build","state":"running","round":1,"manual":false,"steps":[]}"#;
    assert_eq!(serde_json::to_string(&none).unwrap(), plain);
    let one = RunStage { loop_tasks: vec![LoopTask { step: "a".into(), round: 0, task: "tk-1".into() }], ..none.clone() };
    let wire = r#"{"id":"s1","name":"Build","state":"running","round":1,"manual":false,"steps":[],"loopTasks":[{"step":"a","round":0,"task":"tk-1"}]}"#;
    assert_eq!(serde_json::to_string(&one).unwrap(), wire);
    assert_eq!(serde_json::from_str::<RunStage>(wire).unwrap(), one);
    // a host from before sends no key, and a key this Desktop does not know is passed over
    assert_eq!(serde_json::from_str::<RunStage>(plain).unwrap(), none);
    assert_eq!(serde_json::from_str::<RunStage>(&plain.replace("[]", "[],\"later\":1")).unwrap(), none);
}

/// V4-2 (10.7): the wire of running checks. The shapes the page is written against are read and written back unchanged.
#[test]
fn the_check_run_commands_and_rows_have_their_wire_shapes() {
    assert_eq!(CAP_CHECKS_RUN, "checks.run");
    let run = CheckRunArgs { folder: "/r".into(), names: Some(vec!["test".into()]), item: Some("wi-1".into()), execution: Some("ex-1".into()) };
    let cmds = [
        (Command::CheckRun(run), "check.run", json!({ "folder": "/r", "names": ["test"], "item": "wi-1", "execution": "ex-1" })),
        (Command::CheckRun(CheckRunArgs { folder: "/r".into(), ..Default::default() }), "check.run", json!({ "folder": "/r" })),
        (Command::CheckStop(IdRef { id: "ck-1".into() }), "check.stop", json!({ "id": "ck-1" })),
        (Command::CheckResults(CheckResultsArgs { folder: "/r".into() }), "check.results", json!({ "folder": "/r" })),
    ];
    for (c, name, args) in cmds {
        let sent = wire(&req(1, c.clone()));
        assert_eq!((&sent["cmd"], &sent["args"]), (&json!(name), &args));
        roundtrip(req(1, c));
    }
    assert!(serde_json::from_value::<CheckRunArgs>(json!({ "folder": "/r", "shell": true })).is_err(), "a field it does not know");
    assert!(serde_json::from_value::<CheckResultsArgs>(json!({})).is_err());

    // the ports of a check: left out when there is none
    let def = CheckDef { name: "e2e".into(), command: "npm run e2e".into(), minutes: 5, required: true, local_ports: vec![4173] };
    assert_eq!(serde_json::to_value(&def).unwrap()["localPorts"], json!([4173]));
    assert!(serde_json::to_value(CheckDef { local_ports: vec![], ..def }).unwrap().get("localPorts").is_none());

    let shapes: serde_json::Value = serde_json::from_str(include_str!("../../../src/lib/check_fixtures.json")).unwrap();
    let event: Event = serde_json::from_value(shapes["event"].clone()).unwrap();
    assert_eq!(serde_json::to_value(&event).unwrap(), shapes["event"]);
    assert_eq!(event, Event::Checks { folder: shapes["folder"].as_str().unwrap().into() });
    for (what, shape) in shapes["runs"].as_object().unwrap() {
        let row: CheckRun = serde_json::from_value(shape.clone()).unwrap();
        assert_eq!(&serde_json::to_value(&row).unwrap(), shape, "{what}");
    }
    for (what, shape) in shapes["results"].as_object().unwrap() {
        let answer: CheckResults = serde_json::from_value(shape.clone()).unwrap();
        assert_eq!(&serde_json::to_value(&answer).unwrap(), shape, "{what}");
    }

    // a word a newer host adds is read, and passed on
    let later = json!({ "id": "ck-1", "name": "test", "command": "npm test", "state": "stopped", "reason": "stop", "waitsFor": "place", "noNetwork": true, "askedAt": "x", "later": 1 });
    let row: CheckRun = serde_json::from_value(later).unwrap();
    assert_eq!((row.reason.as_deref(), row.waits_for.as_deref(), row.no_network), (Some("stop"), Some("place"), true));
    assert_eq!(serde_json::to_value(&row).unwrap()["noNetwork"], true);
}

/// V4-4 to V4-6: the new wire names, as the spec's examples write them (13.5, 13.6, 14.4).
#[test]
fn the_stage_check_examples_read_and_write_the_same_names() {
    use serde_json::{json, Value};
    fn back<T: serde::Serialize + serde::de::DeserializeOwned>(value: &Value) -> Value {
        serde_json::to_value(serde_json::from_value::<T>(value.clone()).unwrap()).unwrap()
    }
    let stage = json!({ "id": "s2", "name": "Build", "state": "running", "round": 1, "manual": false, "steps": [],
        "checks": [{ "name": "typecheck", "state": "passed", "id": "ck-1", "exitCode": 0 }, { "name": "test", "state": "waiting", "id": "ck-2", "flagged": ["package.json"], "fenced": false }],
        "checkFixes": ["tk-fix-1"] });
    let written = back::<super::RunStage>(&stage);
    assert_eq!((&written["checks"], &written["checkFixes"]), (&stage["checks"], &stage["checkFixes"]));
    let run = json!({ "id": "wr-1", "workflowId": "wf-1", "name": "Feature", "state": "failed", "failedChecks": ["test"], "stages": [], "taskId": "tk-1", "ticket": "", "createdAt": "x", "decidedBy": "desktop", "trace": {} });
    assert_eq!(back::<super::WorkflowRun>(&run)["failedChecks"], run["failedChecks"]);
    let gate = json!({ "id": "gt-1", "taskId": "tk-1", "kind": "stage", "state": "pending", "createdAt": "2026-12-27T08:00:00Z", "run": "wr-1", "stage": "s2", "label": "Duyệt kết quả", "checkFix": { "deciding": true } });
    assert_eq!(back::<super::Gate>(&gate)["checkFix"], gate["checkFix"]);
    for look in [json!({ "state": "absent", "roles": [], "stageChecks": false }), json!({ "state": "unreadable", "roles": [], "stageChecks": true, "graph": true, "conditions": true })] {
        assert_eq!(back::<super::HostWorkflow>(&look), look);
    }
    let put = json!({ "workflow": { "id": "wf-1", "name": "Feature", "description": "", "stages": [] }, "added": ["qa"], "kept": ["dev"] });
    let written = back::<super::WorkflowPutOk>(&put);
    assert_eq!((&written["added"], &written["kept"]), (&put["added"], &put["kept"]));
    for answer in [json!({ "unmet": [{ "name": "test", "state": "failed" }, { "name": "lint", "state": "never" }] }), json!({ "unmet": [] })] {
        assert_eq!(back::<super::CheckUnmetOk>(&answer), answer);
    }
    assert_eq!(back::<super::CheckGot>(&json!({ "run": null })), json!({ "run": null }));
}

/// AC44, 13.8: a host or Desktop from before stage checks reads a workflow without them and refuses one with them.
#[test]
fn a_stage_type_from_before_checks_refuses_a_stage_that_has_them() {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    #[allow(dead_code)]
    struct OldStage {
        id: String,
        name: String,
        arrangement: super::Arrangement,
        mode: super::StageMode,
        steps: Vec<super::WorkflowStep>,
        #[serde(default)]
        fix_loop: Option<super::FixLoop>,
        #[serde(default)]
        gate: String,
        #[serde(default)]
        push: bool,
    }
    let mut stage: super::Stage = serde_json::from_value(serde_json::json!({ "id": "s1", "name": "Build", "arrangement": "sequence", "mode": "auto", "steps": [] })).unwrap();
    assert!(serde_json::from_value::<OldStage>(serde_json::to_value(&stage).unwrap()).is_ok());
    stage.checks = vec!["test".into()];
    let refused = serde_json::from_value::<OldStage>(serde_json::to_value(&stage).unwrap()).err().unwrap();
    assert!(refused.to_string().contains("checks"), "{refused}");
}

/// 17.1: a step without a retry has no key for it, and a retry holds its two numbers and no other word.
#[test]
fn a_retry_is_a_key_of_a_step_only_when_it_has_one() {
    let plain = serde_json::json!({ "id": "a", "role": "dev", "task": "do" });
    let mut step: super::WorkflowStep = serde_json::from_value(plain.clone()).unwrap();
    assert_eq!(serde_json::to_value(&step).unwrap(), plain);
    step.retry = Some(super::Retry { extra: 2, wait: 30 });
    let sent = serde_json::to_value(&step).unwrap();
    assert_eq!(sent["retry"], serde_json::json!({ "extra": 2, "wait": 30 }));
    assert_eq!(serde_json::from_value::<super::WorkflowStep>(sent).unwrap(), step);
    for bad in [serde_json::json!({ "extra": 1 }), serde_json::json!({ "extra": 1, "wait": 0, "after": "failed" }), serde_json::json!({ "extra": -1, "wait": 0 })] {
        assert!(serde_json::from_value::<super::Retry>(bad.clone()).is_err(), "{bad}");
    }
}

/// 14.2: `item.close` with and without what the owner saw unmet.
#[test]
fn a_close_names_what_is_unmet_only_when_it_has_something_to_say() {
    use serde_json::json;
    let plain = json!({ "id": "wi-1", "shownStatus": "review", "shownRev": 4 });
    let over = json!({ "id": "wi-1", "shownStatus": "review", "shownRev": 4, "unmet": [{ "name": "test", "state": "failed" }, { "name": "lint", "state": "never" }] });
    for wire in [plain, over] {
        assert_eq!(serde_json::to_value(serde_json::from_value::<super::ItemClose>(wire.clone()).unwrap()).unwrap(), wire);
    }
}

/// The answers of docs/v5-run-canvas-spec.md 14.2, read and written back the same: what is `None`, empty or false has no key.
#[test]
fn the_reads_of_a_run_as_nodes_have_the_wire_shape_of_the_spec() {
    fn same<T: serde::Serialize + serde::de::DeserializeOwned>(wire: serde_json::Value) {
        assert_eq!(serde_json::to_value(serde_json::from_value::<T>(wire.clone()).unwrap()).unwrap(), wire);
    }
    same::<RunNodesOk>(serde_json::json!({"run": "wr-1", "cut": true, "roles": {"dev": "UI"}, "edges": [{"from": "b:.fork", "to": "b:ui"}], "nodes": [
        {"id": "b:.fork", "kind": "fork", "stage": "b", "state": "succeeded", "attempts": 0},
        {"id": "b:ui", "kind": "agent", "stage": "b", "role": "dev", "state": "failed", "why": "restarted", "attempts": 1, "tries": [
            {"execution": "ex-1", "round": 0, "attempt": 1, "outcome": "failed", "startedAt": "s", "endedAt": "e", "ms": 5, "costUsd": 0.5, "turns": 7}]},
        {"id": "b:.fix", "kind": "loop", "stage": "b", "max": 3, "round": 0, "state": "pending", "attempts": 0},
        {"id": "b:.wait", "kind": "wait", "stage": "b", "steps": [{"id": "m", "role": "dev"}], "checks": ["lint"], "state": "waiting", "attempts": 0},
        {"id": "b:.push", "kind": "push", "stage": "b", "label": "Push", "state": "succeeded", "attempts": 0,
            "gate": {"id": "gt-1", "askedAt": "a", "decidedAt": "d", "by": "desktop"}}]}));
    same::<RunNodesOk>(serde_json::json!({"run": "wr-1", "roles": {}, "nodes": [], "edges": [], "conditions": [
        {"stage": "b", "condition": {"fact": "stage", "stage": "a", "is": "ran"}},
        {"stage": "c", "condition": {"fact": "check", "check": "lint", "is": "not_passed"}, "result": {"holds": true, "word": "never", "missing": true}}]}));
    same::<RunNodeGet>(serde_json::json!({"id": "wr-1", "node": "b:ui"}));
    same::<RunPair>(serde_json::json!({"id": "wr-1", "with": "wr-2"}));
    let found = |n: u32| serde_json::json!({"blocker": 0, "high": n, "medium": 0, "low": 0});
    same::<RunCompareOk>(serde_json::json!({"changed": false, "findings": found(1), "withFindings": found(2)}));
    same::<RunNodeGet>(serde_json::json!({"id": "wr-1", "node": "b:ui", "whole": true}));
    same::<RunNodeTextOk>(serde_json::json!({"state": "secrets_unread"}));
    same::<RunNodeTextOk>(serde_json::json!({"state": "ok", "execution": "ex-2", "round": 0, "attempt": 2, "input": {"text": "t"},
        "output": {"text": "head", "left": 3, "tail": "end"}, "failure": {"text": "f"}, "note": {"text": "n"}}));
    let held = NodeText { text: "words".into(), left: None, tail: None };
    assert!(!format!("{held:?}").contains("words"));
}

/// AC11: a push of a host from before the key reads as before, one with the key keeps it, and no key is written where none is.
#[test]
fn the_node_of_a_pushed_run_is_there_only_where_a_host_sent_one() {
    let old = serde_json::json!({"id": "wr-1", "workflowId": "wf-1", "name": "Ship", "taskId": "tk-1", "state": "running", "ticket": "", "createdAt": "t", "decidedBy": "desktop", "stages": [], "trace": {}});
    let read: WorkflowRun = serde_json::from_value(old.clone()).unwrap();
    assert_eq!(read.node, None);
    assert!(serde_json::to_value(&read).unwrap().get("node").is_none());
    let mut new = old;
    new["node"] = serde_json::json!("s1:a");
    let read: WorkflowRun = serde_json::from_value(new).unwrap();
    assert_eq!((read.node.as_deref(), serde_json::to_value(&read).unwrap()["node"].as_str()), (Some("s1:a"), Some("s1:a")));
}

/// 16.3 and 16.4: the four shapes of a result as the store keeps them, and what a run and a gate say of a passed-over stage.
#[test]
fn what_a_condition_came_to_and_the_stages_passed_over_go_as_the_design_writes_them() {
    for text in [r#"{"holds":true,"count":2}"#, r#"{"holds":false,"word":"content"}"#, r#"{"holds":true,"word":"ran"}"#, r#"{"holds":true,"word":"approval","missing":true}"#] {
        let read: ConditionResult = serde_json::from_str(text).unwrap();
        assert_eq!(serde_json::to_value(&read).unwrap(), serde_json::from_str::<serde_json::Value>(text).unwrap(), "{text}");
    }
    let gate = serde_json::json!({ "id": "gt-1", "taskId": "tk-1", "kind": "stage", "state": "pending", "execution": null, "createdAt": "x", "decidedAt": null, "decidedBy": null });
    let stage = serde_json::json!({ "id": "s1", "name": "Build", "state": "skipped", "round": 0, "manual": false, "steps": [] });
    let read: Gate = serde_json::from_value(gate.clone()).unwrap();
    assert!(read.passed_over.is_empty() && serde_json::to_value(&read).unwrap().get("passedOver").is_none());
    let mut named = gate;
    named["passedOver"] = serde_json::json!([{ "name": "Review" }, { "name": "Fix", "reported": true }]);
    assert_eq!(serde_json::to_value(serde_json::from_value::<Gate>(named.clone()).unwrap()).unwrap()["passedOver"], named["passedOver"]);
    let mut read: RunStage = serde_json::from_value(stage.clone()).unwrap();
    assert!(!read.passed_over && serde_json::to_value(&read).unwrap().get("passedOver").is_none());
    read.passed_over = true;
    read.condition = Some(ConditionResult { holds: false, count: None, word: Some("ran".into()), missing: false });
    let sent = serde_json::to_value(&read).unwrap();
    assert!(sent["passedOver"] == true && sent.get("condition").is_none(), "{sent}");
    assert_eq!(serde_json::from_value::<RunStage>(sent).unwrap(), RunStage { condition: None, ..read });
}

/// `bot.read` and `bot.filter` (IKE-514): the frames, and the answers a client reads.
#[test]
fn the_bot_commands_have_their_wire_shape_and_their_answers_come_back_equal() {
    assert_eq!((PROTO, CAP_BOT_READ), (1, "bot.read"));
    for c in [
        json!({ "cmd": "bot.read", "args": { "tool": "board.list", "args": { "status": "doing", "limit": 20 }, "repos": ["/r/app"], "turn": "bot-1798700000000" } }),
        json!({ "cmd": "bot.filter", "args": { "texts": ["a", ""] } }),
    ] {
        let cmd: Command = serde_json::from_value(c.clone()).unwrap_or_else(|e| panic!("{c}: {e}"));
        assert_eq!(serde_json::to_value(&cmd).unwrap(), c);
        roundtrip(req(1, cmd));
    }
    // a word or a key the host does not know still decodes, so it can be answered
    let Command::BotRead(read) = serde_json::from_value(json!({ "cmd": "bot.read", "args": { "tool": "no.such" } })).unwrap() else { panic!("bot.read") };
    assert_eq!(read, BotRead { tool: "no.such".into(), ..Default::default() });
    assert!(serde_json::from_value::<Command>(json!({ "cmd": "bot.filter", "args": { "texts": "a" } })).is_err());

    let answer = json!({ "origin": "host", "tool": "overview", "outcome": "ok" });
    let out = BotReadOk { outcome: "ok".into(), count: 1, bytes: 2, keys: vec!["IKE-1".into()], seen: vec![BotSeen { kind: "item".into(), id: "wi-1".into() }], answer, tools: Some(vec!["overview".into()]) };
    assert_eq!(serde_json::from_value::<BotReadOk>(serde_json::to_value(&out).unwrap()).unwrap(), out);
    let unread = BotFilterOk { state: "unread".into(), texts: None };
    assert_eq!(serde_json::to_value(&unread).unwrap(), json!({ "state": "unread" }));
    assert_eq!(serde_json::from_value::<BotFilterOk>(json!({ "state": "ok", "texts": [] })).unwrap().texts, Some(vec![]));
}

/// IKE-521: `card` is skipped when absent, so an edit without it has the bytes it had; with it, `card` and `shown` take their keys only,
/// every field of `shown` is there and `null` is a value.
#[test]
fn a_card_of_the_bot_is_skipped_when_absent_and_decodes_only_whole() {
    let plain = ItemEdit { id: "wi-1".into(), assignee_target: Some(typed(AssigneeKind::Team, "t-1")), ..Default::default() };
    assert!(serde_json::to_value(&plain).unwrap().get("card").is_none());
    let shown = json!({ "status": "todo", "rev": 2, "title": "x", "assignee": null, "assigneeKind": null, "assigneeId": null, "repo": null });
    let edit = |card: serde_json::Value| serde_json::from_value::<ItemEdit>(json!({ "id": "wi-1", "assigneeTarget": { "kind": "team", "id": "t-1" }, "card": card }));
    let with = edit(json!({ "shown": shown })).unwrap();
    let got = &with.card.as_ref().unwrap().shown;
    assert_eq!((got.rev, got.assignee.as_deref(), got.repo.as_deref()), (2, None, None));
    assert_eq!(serde_json::to_value(&with).unwrap()["card"], json!({ "shown": shown }));
    for key in ["status", "rev", "title", "assignee", "assigneeKind", "assigneeId", "repo"] {
        let mut missing = shown.clone();
        missing.as_object_mut().unwrap().remove(key);
        assert!(edit(json!({ "shown": missing })).is_err(), "without {key}");
    }
    let mut more = shown.clone();
    more["description"] = json!("x");
    assert!(edit(json!({ "shown": more })).is_err(), "an unknown key of shown");
    assert!(edit(json!({ "shown": shown, "force": true })).is_err(), "an unknown key of card");
    assert!(edit(json!({})).is_err(), "no shown");
    assert!(edit(json!(null)).is_err(), "a null card is not a plain edit");
}

/// A host of 0.0.22 decodes `item.edit` into these keys and no other, and a frame it cannot decode ends its link: the edit of a card never
/// reaches it as an edit without the check.
#[test]
fn a_released_host_cannot_decode_an_edit_with_a_card() {
    #[derive(serde::Deserialize, Debug)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    #[allow(dead_code)]
    struct Released {
        id: String,
        #[serde(default)]
        title: Option<String>,
        #[serde(rename = "type", default)]
        item_type: Option<ItemType>,
        #[serde(default)]
        description: Option<String>,
        #[serde(default)]
        criteria: Option<String>,
        #[serde(default)]
        parent: Option<String>,
        #[serde(default)]
        priority: Option<u8>,
        #[serde(default)]
        labels: Option<Vec<String>>,
        #[serde(default)]
        assignee: Option<String>,
        #[serde(default)]
        source: Option<ItemSource>,
        #[serde(default)]
        repo: Option<String>,
        #[serde(default)]
        clear: Vec<String>,
        #[serde(default)]
        assignee_target: Option<AssigneeRef>,
    }
    let shown = ItemShown { status: "todo".into(), rev: 1, title: "x".into(), assignee: None, assignee_kind: None, assignee_id: None, repo: None };
    let mut edit = ItemEdit { id: "wi-1".into(), assignee_target: Some(typed(AssigneeKind::Team, "t-1")), ..Default::default() };
    assert!(serde_json::from_value::<Released>(serde_json::to_value(&edit).unwrap()).is_ok(), "the edit it knows");
    edit.card = Some(EditCard { shown });
    let e = serde_json::from_value::<Released>(serde_json::to_value(&edit).unwrap()).unwrap_err();
    assert!(e.to_string().contains("unknown field `card`"), "{e}");
}

/// `bot.cancel` (IKE-524): the frame and its answer, and no key missing or added.
#[test]
fn the_card_that_stops_has_its_wire_shape_and_takes_no_other() {
    assert_eq!(CAP_BOT_CANCEL, "bot.cancel");
    for (kind, shown) in [("task", "ex-1"), ("execution", "ex-1"), ("place", "rq-1"), ("plan", "going"), ("run", "running")] {
        let c = json!({ "cmd": "bot.cancel", "args": { "kind": kind, "id": "x-1", "shown": shown } });
        let cmd: Command = serde_json::from_value(c.clone()).unwrap_or_else(|e| panic!("{c}: {e}"));
        assert_eq!(serde_json::to_value(&cmd).unwrap(), c);
        roundtrip(req(1, cmd));
    }
    let whole = json!({ "kind": "task", "id": "tk-1", "shown": "ex-1" });
    let decodes = |args: &serde_json::Value| serde_json::from_value::<Command>(json!({ "cmd": "bot.cancel", "args": args })).is_ok();
    for key in ["kind", "id", "shown"] {
        let mut missing = whole.clone();
        missing.as_object_mut().unwrap().remove(key);
        assert!(!decodes(&missing), "without {key}");
    }
    let mut more = whole.clone();
    more["force"] = json!(true);
    assert!(!decodes(&more), "an unknown key");
    let mut other = whole;
    other["kind"] = json!("gate");
    assert!(!decodes(&other), "an unknown kind");
    // the commands that stop with no check ignore what they do not know, so no card is ever sent as one of them
    assert!(serde_json::from_value::<Command>(json!({ "cmd": "task.cancel", "args": { "id": "tk-1", "card": {} } })).is_ok());
    for (outcome, word) in [(CancelOutcome::Cancelled, "cancelled"), (CancelOutcome::Ended, "ended")] {
        assert_eq!(serde_json::to_value(BotCancelOk { outcome }).unwrap(), json!({ "outcome": word }));
    }
    assert_eq!(serde_json::to_value(ErrorCode::NotStopped).unwrap(), json!("not_stopped"));
}
