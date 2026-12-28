//! `iketerm --adapter-hook <execution> <event>`: what a hook of Claude Code runs in an interactive run (Phase 2 W4,
//! docs/p2-runtime-adapter-spec.md section 12). It reads the hook's input on stdin, keeps the two fields the host needs (the session id and
//! the kind of a notification: never a prompt, never the arguments of a tool) and tells the host with `runtime.event`.
//!
//! It must never hold Claude up or fail it: it ends with 0 whatever happens (no host, no folder, a host that does not answer). The hook is
//! `async`, so Claude does not wait for it; it connects within 2 seconds and waits for the answer for at most 20.
//!
//! It never holds the host's token (IKE-277): it shows the credential of its own run, from `IKETERM_HOOK_CREDENTIAL`, and never opens
//! `host.json`. With no credential (a run an older host started) it says nothing.
use crate::host::client::HostClient;
use crate::host::runtime::claude::interactive::{HOOK_CREDENTIAL_ENV, HOST_DIR_ENV};
use crate::host_proto::{Command, RuntimeEventArgs};
use std::io::Read;
use std::path::PathBuf;
use std::time::Duration;

/// The hook's input is a small JSON object; what is past this is not read.
const INPUT_MAX: u64 = 1024 * 1024;

pub const FLAG: &str = crate::host::runtime::claude::interactive::HOOK_FLAG;

/// The fields of the hook's input that go to the host.
pub fn fields(input: &str) -> (Option<String>, Option<String>) {
    let v: serde_json::Value = serde_json::from_str(input).unwrap_or_default();
    let text = |k: &str| v.get(k).and_then(|x| x.as_str()).map(String::from);
    (text("session_id"), text("notification_type"))
}

pub fn run(execution: Option<&str>, event: Option<&str>) -> i32 {
    let credential = std::env::var(HOOK_CREDENTIAL_ENV).ok();
    let dir = std::env::var_os(HOST_DIR_ENV).map(PathBuf::from);
    run_with(credential.as_deref(), dir, execution, event, std::io::stdin())
}

/// `run` with what it reads from the environment and stdin given.
fn run_with(credential: Option<&str>, dir: Option<PathBuf>, execution: Option<&str>, event: Option<&str>, stdin: impl Read) -> i32 {
    let (Some(execution), Some(event)) = (execution, event) else { return 0 };
    let (Some(credential), Some(dir)) = (credential.filter(|c| !c.is_empty()), dir) else { return 0 };
    let mut input = String::new();
    let _ = stdin.take(INPUT_MAX).read_to_string(&mut input);
    let (session_id, notification_type) = fields(&input);
    if let Ok(client) = HostClient::connect_hook(&dir, credential, Duration::from_secs(2)) {
        let _ = client.request(Command::RuntimeEvent(RuntimeEventArgs { execution: execution.into(), event: event.into(), session_id, notification_type }));
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::transport;
    use std::path::Path;
    use crate::host_proto::{read_frame, write_frame, Frame, HelloOk, Response, PROTO};
    use interprocess::local_socket::prelude::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    /// A host that answers one connection at a time: the hello, then one command, and records what it was told.
    struct Fake {
        hellos: Arc<Mutex<Vec<(String, String)>>>,
        events: Arc<Mutex<Vec<RuntimeEventArgs>>>,
        accepts: Arc<AtomicUsize>,
        stop: Arc<AtomicBool>,
    }

    impl Drop for Fake {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::Relaxed);
        }
    }

    fn folder(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ikhk-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn fake(dir: &Path) -> Fake {
        let f = Fake { hellos: Default::default(), events: Default::default(), accepts: Default::default(), stop: Default::default() };
        let listener = transport::listen(dir).unwrap();
        let (hellos, events, accepts, stop) = (f.hellos.clone(), f.events.clone(), f.accepts.clone(), f.stop.clone());
        std::thread::spawn(move || {
            while !stop.load(Ordering::Relaxed) {
                let Ok(stream) = listener.accept() else {
                    std::thread::sleep(Duration::from_millis(5));
                    continue;
                };
                accepts.fetch_add(1, Ordering::Relaxed);
                let _ = stream.set_nonblocking(false);
                let mut conn = &stream;
                for _ in 0..2 {
                    let Ok(Some(Frame::Req(r))) = read_frame(&mut conn) else { break };
                    let data = match r.cmd {
                        Command::Hello(h) => {
                            hellos.lock().unwrap().push((h.client, h.token));
                            serde_json::to_value(HelloOk { proto: PROTO, host_version: "t".into(), pid: 1, sessions: vec![], caps: vec![], runtimes: vec![], nonce: None, host_uid: None, os: None }).unwrap()
                        }
                        Command::RuntimeEvent(a) => {
                            events.lock().unwrap().push(a);
                            serde_json::json!({})
                        }
                        _ => break,
                    };
                    let _ = write_frame(&mut conn, &Frame::Res(Response { id: r.id, ok: true, data: Some(data), error: None }));
                }
            }
        });
        f
    }

    const INPUT: &str = r#"{"session_id":"sid-7","prompt":"never sent","notification_type":"idle_prompt"}"#;

    #[test]
    fn a_hook_with_a_credential_says_hello_with_it_and_posts_with_no_host_json() {
        let dir = folder("a");
        let host = fake(&dir);
        assert!(!dir.join("host.json").exists());
        assert_eq!(run_with(Some("cred-1"), Some(dir.clone()), Some("ex-1"), Some("Notification"), INPUT.as_bytes()), 0);
        assert_eq!(*host.hellos.lock().unwrap(), [("hook".to_string(), "cred-1".to_string())]);
        let got = host.events.lock().unwrap().clone();
        assert_eq!(got, [RuntimeEventArgs { execution: "ex-1".into(), event: "Notification".into(), session_id: Some("sid-7".into()), notification_type: Some("idle_prompt".into()) }]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_hook_never_reads_the_host_token_that_is_in_the_folder() {
        let dir = folder("b");
        std::fs::write(dir.join("host.json"), r#"{"token":"CANARY-HOST-TOKEN","pid":1}"#).unwrap();
        let host = fake(&dir);
        run_with(Some("cred-2"), Some(dir.clone()), Some("ex-2"), Some("Stop"), &b"{}"[..]);
        let hellos = host.hellos.lock().unwrap().clone();
        assert_eq!(hellos.len(), 1);
        assert!(hellos.iter().all(|(c, t)| c == "hook" && t == "cred-2" && !t.contains("CANARY")), "{hellos:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_hook_with_no_credential_ends_with_zero_and_makes_no_connection() {
        let dir = folder("c");
        std::fs::write(dir.join("host.json"), r#"{"token":"CANARY-HOST-TOKEN","pid":1}"#).unwrap();
        let host = fake(&dir);
        for credential in [None, Some("")] {
            assert_eq!(run_with(credential, Some(dir.clone()), Some("ex-3"), Some("Stop"), &b"{}"[..]), 0);
        }
        // no folder, no event: nothing either
        assert_eq!(run_with(Some("cred"), None, Some("ex-3"), Some("Stop"), &b"{}"[..]), 0);
        assert_eq!(run_with(Some("cred"), Some(dir.clone()), Some("ex-3"), None, &b"{}"[..]), 0);
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(host.accepts.load(Ordering::Relaxed), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_hook_that_finds_no_host_ends_with_zero() {
        let dir = folder("d");
        assert_eq!(run_with(Some("cred"), Some(dir.clone()), Some("ex-4"), Some("Stop"), &b"{}"[..]), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_fields_kept_are_the_session_id_and_the_notification_and_bad_input_gives_none() {
        assert_eq!(fields(INPUT), (Some("sid-7".into()), Some("idle_prompt".into())));
        assert_eq!(fields("not json"), (None, None));
    }
}
