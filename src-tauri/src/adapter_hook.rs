//! `iketerm --adapter-hook <execution> <event>`: what a hook of Claude Code runs in an interactive run (Phase 2 W4,
//! docs/p2-runtime-adapter-spec.md section 12). It reads the hook's input on stdin, keeps the two fields the host needs (the session id and
//! the kind of a notification: never a prompt, never the arguments of a tool) and tells the host with `runtime.event`.
//!
//! It must never hold Claude up or fail it: it ends with 0 whatever happens (no host, no folder, a host that does not answer). The hook is
//! `async`, so Claude does not wait for it; it connects within 2 seconds and waits for the answer for at most 20.
use crate::host::client::HostClient;
use crate::host::runtime::claude::interactive::HOST_DIR_ENV;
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
    let (Some(execution), Some(event)) = (execution, event) else { return 0 };
    let Some(dir) = std::env::var_os(HOST_DIR_ENV).map(PathBuf::from) else { return 0 };
    let mut input = String::new();
    let _ = std::io::stdin().take(INPUT_MAX).read_to_string(&mut input);
    let (session_id, notification_type) = fields(&input);
    if let Ok(client) = HostClient::connect_as(&dir, Duration::from_secs(2), "hook") {
        let _ = client.request(Command::RuntimeEvent(RuntimeEventArgs { execution: execution.into(), event: event.into(), session_id, notification_type }));
    }
    0
}
