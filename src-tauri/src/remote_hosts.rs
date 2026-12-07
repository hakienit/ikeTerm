//! The remote hosts the user added in Settings (Phase 5 W3, docs/p5-remote-host-spec.md 4.3): where each is kept, what is checked before one is
//! kept, and the test of a connection. Kept in `<data>/remote-hosts.json`. No password and no key itself: `identity` is a key file's path.
//!
//! The page never names the command that reaches a host: `HostSpec::ssh_command` (which replaces the whole command, for tests) is not part of
//! a `RemoteHost`, so nothing the page sends can run another program.
use crate::host::remote::{self, HostSpec};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::Duration;
use tauri::AppHandle;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteHost {
    /// Empty when the page adds one: the id is made here.
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub destination: String,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub identity: Option<String>,
    #[serde(default)]
    pub host_path: Option<String>,
}

impl RemoteHost {
    /// How the host is described to `ssh`: what `check` validates. Never carries a command of its own.
    pub fn spec(&self) -> HostSpec {
        HostSpec { destination: self.destination.clone(), port: self.port, identity: self.identity.clone(), host_path: self.host_path.clone(), ssh_command: None, proof_key: None }
    }

    /// `spec`, as the connection is made: in a debug build `IKETERM_TEST_SSH` (a JSON array: the program and its arguments) replaces the whole
    /// `ssh` command, so e2e-real reaches a loop-back host with no sshd. A release build never reads it.
    pub fn run_spec(&self) -> HostSpec {
        HostSpec { ssh_command: test_ssh(), ..self.spec() }
    }
}

#[cfg_attr(not(debug_assertions), allow(dead_code))]
/// The program and arguments in the text of `IKETERM_TEST_SSH`; nothing when it is missing, not a JSON array of text, or empty.
fn parse_test_ssh(text: Option<String>) -> Option<Vec<String>> {
    text.and_then(|v| serde_json::from_str::<Vec<String>>(&v).ok()).filter(|c| !c.is_empty())
}

#[cfg(debug_assertions)]
fn test_ssh() -> Option<Vec<String>> {
    parse_test_ssh(std::env::var("IKETERM_TEST_SSH").ok())
}

#[cfg(not(debug_assertions))]
fn test_ssh() -> Option<Vec<String>> {
    None
}

#[derive(Serialize, Deserialize, Default)]
struct File {
    hosts: Vec<RemoteHost>,
}

fn file(dir: &Path) -> std::path::PathBuf {
    dir.join("remote-hosts.json")
}

/// What is wrong with a host before it is kept, in words for the page; the same checks that guard the `ssh` command.
pub fn check(h: &RemoteHost) -> Result<(), String> {
    let name = h.name.trim();
    if name.is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control) {
        return Err(crate::lang::tr("Tên host phải có từ 1 đến 60 ký tự.", "A host name has 1 to 60 characters."));
    }
    if h.port == Some(0) {
        return Err(crate::lang::tr("Cổng SSH phải từ 1 đến 65535.", "The SSH port is 1 to 65535."));
    }
    remote::command(&h.spec()).map(|_| ()).map_err(|e| e.message)
}

/// The hosts kept; none when the file is missing, and none (not a crash) when it cannot be read.
pub fn load(dir: &Path) -> Vec<RemoteHost> {
    std::fs::read_to_string(file(dir)).ok().and_then(|t| serde_json::from_str::<File>(&t).ok()).map(|f| f.hosts).unwrap_or_default()
}

fn store(dir: &Path, hosts: Vec<RemoteHost>) -> Result<Vec<RemoteHost>, String> {
    crate::state::write_atomic(&file(dir), &serde_json::to_string_pretty(&File { hosts: hosts.clone() }).map_err(|e| e.to_string())?)?;
    Ok(hosts)
}

fn new_id() -> String {
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    format!("h{nanos:x}{:x}", N.fetch_add(1, std::sync::atomic::Ordering::Relaxed))
}

/// Adds a host (no id), or replaces the one with that id. The list as kept now.
pub fn save(dir: &Path, mut host: RemoteHost) -> Result<Vec<RemoteHost>, String> {
    check(&host)?;
    host.name = host.name.trim().to_string();
    let mut hosts = load(dir);
    if host.id.is_empty() {
        host.id = new_id();
        hosts.push(host);
    } else if let Some(at) = hosts.iter().position(|h| h.id == host.id) {
        hosts[at] = host;
    } else {
        return Err(crate::lang::tr("Không có host này.", "No such host."));
    }
    store(dir, hosts)
}

pub fn delete(dir: &Path, id: &str) -> Result<Vec<RemoteHost>, String> {
    let mut hosts = load(dir);
    hosts.retain(|h| h.id != id);
    store(dir, hosts)
}

/// The answer to a test of a connection. `kind` says what to tell the user: `ok`, `hostkey` (the SSH host key is not known or has changed:
/// ssh must be run once by hand), `auth` (the key was refused), `missing` (no `iketerm-host` there), `proto` (another version), `network`.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    pub ok: bool,
    pub kind: String,
    pub message: String,
    pub host_version: Option<String>,
    pub proto: Option<u32>,
    pub runtimes: Vec<String>,
    pub caps: Vec<String>,
}

fn failed(kind: &str, message: String) -> Probe {
    Probe { ok: false, kind: kind.into(), message, host_version: None, proto: None, runtimes: vec![], caps: vec![] }
}

pub fn probe(h: &RemoteHost) -> Probe {
    if let Err(m) = check(h) {
        return failed("invalid", m);
    }
    match remote::connect(&h.run_spec(), Duration::from_secs(15)) {
        Ok(c) => Probe { ok: true, kind: "ok".into(), message: String::new(), host_version: Some(c.hello.host_version.clone()), proto: Some(c.hello.proto), runtimes: c.hello.runtimes.clone(), caps: c.hello.caps.clone() },
        Err(e) => failed(remote::kind(&e.message), e.message),
    }
}

#[tauri::command]
pub fn remote_hosts(app: AppHandle) -> Result<Vec<RemoteHost>, String> {
    Ok(load(&crate::state::data_dir(&app)?))
}

#[tauri::command]
pub fn remote_host_save(app: AppHandle, link: tauri::State<crate::pty_host::HostLink>, host: RemoteHost) -> Result<Vec<RemoteHost>, String> {
    let id = host.id.clone();
    let hosts = save(&crate::state::data_dir(&app)?, host)?;
    // an edited host may be another machine now: the connection to the old one is let go, and the page connects again
    if !id.is_empty() {
        link.stop_remote(&id);
    }
    Ok(hosts)
}

#[tauri::command]
pub fn remote_host_delete(app: AppHandle, link: tauri::State<crate::pty_host::HostLink>, id: String) -> Result<Vec<RemoteHost>, String> {
    let hosts = delete(&crate::state::data_dir(&app)?, &id)?;
    link.stop_remote(&id);
    Ok(hosts)
}

/// Tests a connection: up to 15 seconds, so off the thread of the page. Starts `iketerm-host` on that machine when none runs there.
#[tauri::command]
pub async fn remote_host_probe(host: RemoteHost) -> Probe {
    tauri::async_runtime::spawn_blocking(move || probe(&host)).await.unwrap_or_else(|e| failed("network", e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn host(name: &str, dest: &str) -> RemoteHost {
        RemoteHost { id: String::new(), name: name.into(), destination: dest.into(), port: None, identity: None, host_path: None }
    }

    fn dir(n: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("iketerm-remote-hosts-{n}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn a_host_is_added_replaced_and_deleted_and_the_list_survives_a_reload() {
        let d = dir("crud");
        assert!(load(&d).is_empty());
        let list = save(&d, host("Build box", "me@build.example")).unwrap();
        let id = list[0].id.clone();
        assert!(!id.is_empty() && id != "local");
        save(&d, host("Second", "me@other")).unwrap();
        let ids: std::collections::HashSet<_> = load(&d).iter().map(|h| h.id.clone()).collect();
        assert_eq!(ids.len(), 2, "ids are not shared");
        let mut edited = host("  Renamed  ", "me@build.example");
        edited.id = id.clone();
        edited.port = Some(2222);
        save(&d, edited).unwrap();
        let first = load(&d).into_iter().find(|h| h.id == id).unwrap();
        assert_eq!((first.name.as_str(), first.port), ("Renamed", Some(2222)));
        assert_eq!(delete(&d, &id).unwrap().len(), 1);
        assert_eq!(load(&d).len(), 1);
        let mut ghost = host("x", "me@m");
        ghost.id = "nope".into();
        assert!(save(&d, ghost).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_host_ssh_would_misread_is_not_kept_and_nothing_secret_is_in_the_file() {
        let d = dir("bad");
        for (n, dest) in [("", "me@m"), ("ok", "-oProxyCommand=x"), ("ok", "a b"), ("ok", "")] {
            assert!(save(&d, host(n, dest)).is_err(), "{n:?} {dest:?}");
        }
        let mut zero = host("ok", "me@m");
        zero.port = Some(0);
        assert!(save(&d, zero).is_err());
        assert!(load(&d).is_empty());
        let mut h = host("ok", "me@m");
        h.identity = Some("/home/me/.ssh/id_ed25519".into());
        save(&d, h).unwrap();
        let text = std::fs::read_to_string(file(&d)).unwrap();
        // the file holds the path of a key, and no field that could hold a password, a key or a command
        assert!(!text.contains("sshCommand") && !text.to_lowercase().contains("password") && !text.contains("BEGIN"), "{text}");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_file_that_cannot_be_read_is_an_empty_list_and_a_page_cannot_set_the_command() {
        let d = dir("corrupt");
        std::fs::write(file(&d), "{ not json").unwrap();
        assert!(load(&d).is_empty());
        // a field the page adds is dropped, so `sshCommand` cannot come in through the form
        let h: RemoteHost = serde_json::from_str(r#"{"name":"x","destination":"me@m","sshCommand":["/bin/sh"]}"#).unwrap();
        assert!(h.spec().ssh_command.is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_test_command_is_a_json_array_of_text_and_is_never_in_what_is_checked_or_saved() {
        let h = host("x", "me@m");
        assert!(h.spec().ssh_command.is_none() && remote::command(&h.spec()).unwrap()[0] == "ssh");
        assert_eq!(parse_test_ssh(Some(r#"["/bin/loop","proxy"]"#.into())), Some(vec!["/bin/loop".to_string(), "proxy".into()]));
        for bad in [None, Some("not json".to_string()), Some("[]".into()), Some(r#"["a",1]"#.into()), Some(r#""ssh""#.into())] {
            assert_eq!(parse_test_ssh(bad.clone()), None, "{bad:?}");
        }
    }

    #[test]
    fn a_probe_of_a_host_that_is_not_valid_does_not_run_ssh() {
        let p = probe(&host("x", "-oProxyCommand=evil"));
        assert!((p.ok, p.kind.as_str()) == (false, "invalid"), "{p:?}");
    }
}
