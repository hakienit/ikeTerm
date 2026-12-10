//! What keeps a run away from the host (IKE-195 A, docs/desktop-identity-spec.md; Linear IKE-202). A run's agent has Bash and is the same
//! user as the host: with no fence it could read `host.json` and connect to the host as the Desktop, or write `host.db` and approve its own
//! gate. Every run the host starts gets Claude Code's sandbox in strict mode through `--settings` (a trusted scope a repo cannot loosen):
//! Bash reads nothing of the data folder but the accounts' folders, writes none of it, and reaches only the allowed domains; the Read and
//! Edit tools, which the sandbox does not cover, are denied the host's files by permission rules.
//!
//! Hooks and MCP servers run outside the sandbox (Claude Code's rule). Windows has no sandbox: there only the Read and Edit rules hold
//! (IKE-227), and Bash reads and writes the host's files. The user may have the host start no run it cannot fence (`only_fenced`).
use crate::host_proto::msg::{SandboxSet, SandboxState};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// The user's choice in the data folder: no run can write it, like the rest of the folder.
const CONFIG: &str = "sandbox.json";
/// Where it is written before it is renamed into place.
const CONFIG_TMP: &str = "sandbox.json.tmp";

/// The accounts' folders (`CLAUDE_CONFIG_DIR` of a run): Claude reads its own memory and skills there. Claude Code itself keeps the run's
/// own config folder from being written.
const PROFILES: &str = "claude-profiles";
/// The host's and the Desktop's files, also when they do not exist yet as a run starts (the tools' rules name each one: a rule on the
/// whole folder would also take the accounts' folders).
// ponytail: a file the host starts writing later must be added here; what exists at a run's start is covered anyway
const HOST_FILES: &[&str] = &[
    "host.json", "host.db", "host.db-wal", "host.db-shm", "host.db-journal", "host.sock", "host.lock", "host.log", "events", "runs", "api.json", "voice", "config.json",
    "framework.json", "session.json", "state.json", "assignments.json", "monitors.json", "usage.json", "paste", "desktop.log", "panic.log", CONFIG, CONFIG_TMP, crate::keychain::FILE, crate::keychain::FILE_TMP, crate::keychain::FILE_LOCK, crate::host::desktops::LIST, crate::host::desktops::LIST_TMP, crate::host_proto::proof::KEYS_DIR,
];
/// Where Bash may reach (the user's choice, docs/desktop-identity-spec.md section 6).
pub const DOMAINS: &[&str] = &["codeload.github.com", "*.githubusercontent.com", "registry.npmjs.org", "pypi.org", "files.pythonhosted.org", "crates.io", "static.crates.io", "gitlab.com"];
/// Names that older versions allowed by default and a run no longer needs: it holds no credential for a forge (IKE-273). A saved list without
/// `domainsV` loses them once, in memory; the file is not rewritten until the user saves.
const DROPPED: &[&str] = &["github.com", "api.github.com"];
/// The key `set` writes into the file: the list was seen by a version that dropped `DROPPED`.
const DOMAINS_V: &str = "domainsV";
/// Package caches outside the working folder that installs write to: without them `npm install` and the like fail. Only the caches: a
/// folder that holds programs on the PATH (`~/.cargo/bin`, `~/go/bin`) or a tool's config (`~/.cargo/config.toml`) would let a run plant
/// what the host, or the next run, starts unfenced.
const CACHES: &[&str] = &[".npm/_cacache", ".npm/_logs", ".cargo/registry", ".cargo/git", "go/pkg/mod", ".bun/install/cache", ".cache", "Library/Caches"];
/// What of an account's folder runs or configures Claude unfenced (hooks, MCP servers, plugins): the tools may not write it. Claude Code
/// keeps the run's own account folder; these cover the others too.
const PROFILE_CONFIG: &[&str] = &["settings.json", "settings.local.json", ".claude.json", "hooks/**", "plugins/**", "agents/**", "commands/**", "skills/**"];

/// The user's choice. A file that is missing or cannot be read is the default, fenced: never off by mistake.
pub fn load(data: &Path) -> SandboxSet {
    load_dropped(data).0
}

/// `load`, and the names of `DROPPED` taken out of a list saved before `domainsV` (none for a list the user saved since, or no file).
fn load_dropped(data: &Path) -> (SandboxSet, Vec<String>) {
    let file: Option<Value> = std::fs::read(data.join(CONFIG)).ok().and_then(|b| serde_json::from_slice(&b).ok());
    let old = file.as_ref().is_some_and(|v| v.get(DOMAINS_V).is_none());
    let mut s: SandboxSet = file.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_else(|| SandboxSet {
        off: false,
        domains: DOMAINS.iter().map(|d| d.to_string()).collect(),
        only_fenced: false,
        allow_unfenced: false,
        env_extra: None,
    });
    let mut dropped = vec![];
    if old {
        s.domains.retain(|d| match DROPPED.iter().find(|n| d.trim().eq_ignore_ascii_case(n)) {
            Some(n) => {
                if !dropped.iter().any(|x: &String| x == n) {
                    dropped.push(n.to_string());
                }
                false
            }
            None => true,
        });
    }
    // the file can be edited by hand: a name that `set` would refuse is not honoured, and not given back to the Desktop to save again
    let mut extra = s.env_extra.take().unwrap_or_default();
    extra.retain(|n| super::envallow::denied(n).is_none());
    extra.truncate(super::envallow::MAX_EXTRA);
    s.env_extra = Some(extra);
    (s, dropped)
}

pub fn state(data: &Path) -> SandboxState {
    let (set, dropped) = load_dropped(data);
    SandboxState { set, defaults: DOMAINS.iter().map(|d| d.to_string()).collect(), missing: missing().map(String::from), dropped }
}

/// Saves the user's choice (whole, through a temporary file) after checking every domain.
pub fn set(data: &Path, a: &SandboxSet) -> Result<SandboxState, String> {
    let mut domains: Vec<String> = vec![];
    for d in &a.domains {
        let d = d.trim().trim_end_matches('.').to_ascii_lowercase();
        let host = d.strip_prefix("*.").unwrap_or(&d);
        let ok = host.contains('.') && host.len() <= 253 && host.split('.').all(|l| !l.is_empty() && l.len() <= 63 && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'));
        if !ok {
            return Err(format!("not a domain: {d}"));
        }
        if !domains.contains(&d) {
            domains.push(d);
        }
    }
    if domains.len() > 200 {
        return Err("at most 200 domains".into());
    }
    // the variables a run is given beside the built-in list (IKE-272): each checked, none that looks like a secret
    let mut env_extra: Vec<String> = vec![];
    let wanted = match &a.env_extra {
        Some(list) => list.clone(),
        None => load(data).env_extra.unwrap_or_default(),
    };
    for n in &wanted {
        let n = n.trim();
        if let Some(why) = super::envallow::denied(n) {
            return Err(crate::lang::tr(format!("Không thêm vào môi trường của lần chạy: {n} ({})", super::envallow::why_vi(why)), format!("not added to the environment of a run: {n} ({why})")));
        }
        if !env_extra.iter().any(|x| x == n) {
            env_extra.push(n.to_string());
        }
    }
    if env_extra.len() > super::envallow::MAX_EXTRA {
        return Err(crate::lang::tr(format!("Tối đa {} biến", super::envallow::MAX_EXTRA), format!("at most {} variables", super::envallow::MAX_EXTRA)));
    }
    let tmp = data.join(CONFIG_TMP);
    let mut body = serde_json::to_value(SandboxSet { off: a.off, domains, only_fenced: a.only_fenced, allow_unfenced: a.allow_unfenced, env_extra: Some(env_extra) }).map_err(|e| e.to_string())?;
    body[DOMAINS_V] = json!(1);
    let body = serde_json::to_vec(&body).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, body).and_then(|_| std::fs::rename(&tmp, data.join(CONFIG))).map_err(|e| format!("{CONFIG}: {e}"))?;
    Ok(state(data))
}

/// Whether the runs of the host are fenced: its sandbox is on and this machine has one.
pub fn fences(s: &SandboxState) -> bool {
    !s.set.off && s.missing.is_none()
}

/// Why a run may not start (IKE-227): the user wants fenced runs only, and this one would not be.
pub fn refusal(s: &SandboxState) -> Option<String> {
    if !s.set.only_fenced || fences(s) {
        return None;
    }
    let why = if s.set.off { "the sandbox is off".to_string() } else { format!("this machine has no sandbox ({})", s.missing.as_deref().unwrap_or("os")) };
    Some(format!("the host only starts fenced runs (Settings › Agent), and {why}"))
}

/// Why work that nobody at the Desktop asked for by hand may not start (IKE-271): the host cannot fence a run (no sandbox on this machine, or
/// it is off), the owner has not allowed that, and `by` is not exactly the Desktop. `by` is who decided, as the host recorded it from the
/// path the start came in by (`desktop`, `rule:<id>`, `discord`, `phone:<name>`, `extension:<id>`, `bot`, ...): an empty or unknown one is refused.
/// `plan:<id>` is a step of a Plan, and only the Desktop approves a Plan (`decide_plan`), so it counts as by hand.
pub fn unattended_refusal(s: &SandboxState, by: &str) -> Option<String> {
    if s.set.allow_unfenced || fences(s) || by == crate::host_proto::msg::CLIENT_DESKTOP || by.starts_with("plan:") {
        return None;
    }
    let why = if s.set.off { "the sandbox is off".to_string() } else { format!("this machine has no sandbox ({})", s.missing.as_deref().unwrap_or("os")) };
    Some(format!("the host does not start this without the Desktop ({why}): Settings › Agent can allow unattended runs without a fence"))
}

/// For tests of what a rule, the phone or an extension starts: this machine may not fence a run (Windows CI), and these are not tests of that.
#[cfg(test)]
pub fn allow_unfenced_for_tests(data: &Path) {
    set(data, &SandboxSet { off: false, domains: vec![], only_fenced: false, allow_unfenced: true, env_extra: None }).unwrap();
}

/// Why this machine cannot fence a run: Claude Code then runs it unfenced (`failIfUnavailable: false`). Found once, except what the user
/// can fix on Linux (installing a program, allowing user namespaces), which is looked at again a minute later, with no host restart.
pub fn missing() -> Option<&'static str> {
    use std::time::{Duration, Instant};
    static FOUND: std::sync::Mutex<Option<(Option<&'static str>, Instant)>> = std::sync::Mutex::new(None);
    let mut found = FOUND.lock().unwrap_or_else(|e| e.into_inner());
    match *found {
        Some((why, at)) if !(cfg!(target_os = "linux") && why.is_some()) || at.elapsed() < Duration::from_secs(60) => why,
        _ => {
            let why = find_missing();
            *found = Some((why, Instant::now()));
            why
        }
    }
}

fn find_missing() -> Option<&'static str> {
    if cfg!(windows) {
        Some("windows")
    } else if cfg!(target_os = "macos") {
        (!Path::new("/usr/bin/sandbox-exec").exists()).then_some("os")
    } else if cfg!(target_os = "linux") {
        // bubblewrap must start, not only be there: a kernel that restricts user namespaces stops it
        let runs = |program: &str, args: &[&str]| {
            std::process::Command::new(program).args(args).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().is_ok_and(|s| s.success())
        };
        if !runs("bwrap", &["--ro-bind", "/", "/", "--dev", "/dev", "--unshare-all", "true"]) {
            Some("bubblewrap")
        } else if !runs("socat", &["-V"]) {
            Some("socat")
        } else if !runs("bwrap", &["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-all", "unshare", "--user", "--map-root-user", "true"]) {
            // the seccomp filter starts in a user namespace of its own inside bubblewrap; Ubuntu 24.04's AppArmor takes that one's
            // capabilities (`kernel.apparmor_restrict_unprivileged_userns`), and the sandbox does not start (IKE-230)
            Some("userns")
        } else {
            None
        }
    } else {
        Some("os")
    }
}

/// The settings for a run of the host whose data folder is `data`. With the sandbox off they hold only the tools' rules: the user's own
/// sandbox settings, if any, then stand.
pub fn settings(data: &Path) -> Value {
    let cfg = load(data);
    // the sandbox and the rules compare real paths: /tmp is /private/tmp on macOS
    let data = std::fs::canonicalize(data).unwrap_or_else(|_| data.to_path_buf());
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from);
    let caches: Vec<String> = home.iter().flat_map(|h| CACHES.iter().map(move |c| h.join(c))).filter(|p| p.is_dir()).map(|p| s(&p)).collect();
    let mut deny = vec![];
    let mut names: Vec<String> = HOST_FILES.iter().map(|n| n.to_string()).collect();
    for e in std::fs::read_dir(&data).into_iter().flatten().flatten() {
        let n = e.file_name().to_string_lossy().into_owned();
        if n != PROFILES && !names.contains(&n) {
            names.push(n);
        }
    }
    for n in &names {
        let p = rule_path(&data.join(n));
        for tool in ["Read", "Edit"] {
            deny.push(format!("{tool}({p})"));
            deny.push(format!("{tool}({p}/**)"));
        }
    }
    let profiles = rule_path(&data.join(PROFILES));
    deny.extend(PROFILE_CONFIG.iter().map(|f| format!("Edit({profiles}/*/home/{f})")));
    // the system account's own: `~/.claude` and `~/.claude.json`
    if let Some(h) = &home {
        let claude = rule_path(&h.join(".claude"));
        deny.extend(PROFILE_CONFIG.iter().map(|f| format!("Edit({claude}/{f})")));
        deny.push(format!("Edit({})", rule_path(&h.join(".claude.json"))));
    }
    let mut v = json!({ "permissions": { "deny": deny } });
    if cfg.off {
        return v;
    }
    let mut deny_read = vec![s(&data)];
    // macOS: the login keychain, which `security` reads for anyone (Claude Code's own login is there); a run holds no forge credential, the host pushes (IKE-273)
    if cfg!(target_os = "macos") {
        deny_read.extend(home.iter().map(|h| s(&h.join("Library/Keychains"))));
    }
    v["sandbox"] = json!({
        "enabled": true,
        // the user's choice: no sandbox (Windows, Linux without bubblewrap) runs anyway, and Settings says so
        "failIfUnavailable": false,
        "allowUnsandboxedCommands": false,
        // Bash stays what the run's permissions make it: a sandbox does not allow it by itself
        "autoAllowBashIfSandboxed": false,
        // macOS: lets Go programs (`gh`) reach the system's TLS trust service; without it their HTTPS fails certificate checks
        "enableWeakerNetworkIsolation": true,
        "filesystem": {
            "denyRead": deny_read,
            "allowRead": [s(&data.join(PROFILES))],
            "denyWrite": [s(&data)],
            "allowWrite": caches,
        },
        "network": { "allowedDomains": cfg.domains, "strictAllowlist": true },
    });
    v
}

fn s(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

/// An absolute path as a permission rule writes it: `//` and the path without its leading `/`.
fn rule_path(p: &Path) -> String {
    rule_of(&s(p), cfg!(windows))
}

/// Windows: Claude Code matches a rule on the path in POSIX form, `C:\Users\a` as `/c/Users/a` (its permissions docs); a canonical path
/// starts with `\\?\`. Not yet tried with a real Claude on Windows.
fn rule_of(p: &str, windows: bool) -> String {
    if !windows {
        return format!("/{p}");
    }
    let p = p.strip_prefix(r"\\?\").unwrap_or(p).replace('\\', "/");
    match p.as_bytes() {
        [d, b':', ..] if d.is_ascii_alphabetic() => format!("//{}{}", (*d as char).to_ascii_lowercase(), &p[2..]),
        // ponytail: a network folder (`UNC/server/share`) is written as it is, untried; a data folder there is not expected
        _ => format!("/{p}"),
    }
}

/// Where the `--settings` of `argv` is, and its JSON.
fn settings_at(argv: &[String]) -> Result<(usize, bool, String), String> {
    let i = argv.iter().position(|a| a == "--settings" || a.starts_with("--settings=")).ok_or("no --settings")?;
    match argv[i].strip_prefix("--settings=") {
        Some(v) => Ok((i, true, v.to_string())),
        None => Ok((i, false, argv.get(i + 1).cloned().ok_or("--settings has no value")?)),
    }
}

/// Windows: the `--settings` of `argv` written to `file`, and named by its path. With the tools' rules they pass 8191 characters, the most
/// cmd.exe takes, and an npm `claude.cmd` is started through cmd.exe.
pub fn spill(argv: &mut [String], file: &Path) -> Result<(), String> {
    let (i, inline, raw) = settings_at(argv)?;
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(file, raw).map_err(|e| format!("the run's settings: {e}"))?;
    if inline {
        argv[i] = format!("--settings={}", s(file));
    } else {
        argv[i + 1] = s(file);
    }
    Ok(())
}

/// `settings` put into the `--settings` of `argv` (which `with_hooks` made JSON): their sandbox, if any, replaces the argv's, the deny
/// rules are added to its own.
pub fn into_argv(argv: &mut [String], guard: &Value) -> Result<(), String> {
    let (i, inline, raw) = settings_at(argv)?;
    let mut v: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    let obj = v.as_object_mut().ok_or("--settings is not an object")?;
    if let Some(sb) = guard.get("sandbox") {
        obj.insert("sandbox".into(), sb.clone());
    }
    let perms = obj.entry("permissions").or_insert_with(|| json!({}));
    let perms = perms.as_object_mut().ok_or("permissions is not an object")?;
    let list = perms.entry("deny").or_insert_with(|| json!([]));
    let list = list.as_array_mut().ok_or("permissions.deny is not a list")?;
    list.extend(guard["permissions"]["deny"].as_array().into_iter().flatten().cloned());
    let json = v.to_string();
    if inline {
        argv[i] = format!("--settings={json}");
    } else {
        argv[i + 1] = json;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_host_files_are_fenced_and_the_accounts_folders_are_read() {
        let d = std::env::temp_dir().join(format!("iksbx-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join(PROFILES)).unwrap();
        std::fs::write(d.join("config.json"), "{}").unwrap();
        let v = settings(&d);
        let real = s(&std::fs::canonicalize(&d).unwrap());
        let sb = &v["sandbox"];
        assert_eq!((sb["enabled"].as_bool(), sb["allowUnsandboxedCommands"].as_bool(), sb["autoAllowBashIfSandboxed"].as_bool()), (Some(true), Some(false), Some(false)));
        let keychains: Vec<String> = std::env::var_os("HOME").filter(|_| cfg!(target_os = "macos")).map(|h| s(&PathBuf::from(h).join("Library/Keychains"))).into_iter().collect();
        assert_eq!(sb["filesystem"]["denyRead"], json!([vec![real.clone()], keychains].concat()), "the data folder, and on macOS the login keychain");
        assert_eq!(sb["filesystem"]["denyWrite"], json!([real]));
        assert_eq!(sb["filesystem"]["allowRead"], json!([s(&std::fs::canonicalize(&d).unwrap().join(PROFILES))]));
        assert_eq!(sb["network"]["strictAllowlist"], true);
        let deny: Vec<String> = v["permissions"]["deny"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
        // also on Windows (IKE-227), in the path form Claude Code matches there
        let rule = rule_path(&std::fs::canonicalize(&d).unwrap());
        assert!(rule.starts_with("//") && !rule.contains('\\'), "{rule}");
        for f in ["host.json", "host.db", "host.sock", "config.json", "events", "secrets.json", "secrets.json.tmp", "desktops.json", "desktop-keys"] {
            assert!(deny.contains(&format!("Read({rule}/{f})")) && deny.contains(&format!("Edit({rule}/{f}/**)")), "{f}: {deny:?}");
        }
        assert!(deny.iter().filter(|r| r.contains(PROFILES)).all(|r| r.starts_with("Edit(") && r.contains("/*/home/")), "the accounts' folders stay readable to the tools");
        assert!(deny.contains(&format!("Edit({rule}/{PROFILES}/*/home/settings.json)")) && deny.contains(&format!("Edit({rule}/{PROFILES}/*/home/hooks/**)")));
        let home = rule_path(&PathBuf::from(std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).unwrap()));
        assert!(deny.contains(&format!("Edit({home}/.claude/settings.json)")) && deny.contains(&format!("Edit({home}/.claude.json)")), "the system account's config");
        // no folder a run may write holds programs of the PATH
        if let Some(path) = std::env::var_os("PATH") {
            for w in sb["filesystem"]["allowWrite"].as_array().unwrap() {
                let w = w.as_str().unwrap();
                assert!(std::env::split_paths(&path).all(|p| !p.starts_with(w)), "{w} holds a PATH folder");
            }
        }
        let home = std::env::var("HOME").unwrap_or_default();
        for c in CACHES {
            assert!(!["", ".cargo", "go", ".bun", ".npm", ".local"].contains(c) && !c.ends_with("bin"), "{home}/{c}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    /// By hand, with a real `claude` and haiku (it costs a cent or two), in `acceptEdits` as a run may be: Bash cannot read the host's token,
    /// write its database, connect to its socket or reach a domain that is not allowed, while it reads an account's folder; the Write tool
    /// cannot write the token or a host file that did not exist at the start, while the Read and Write tools work in an account's folder.
    #[cfg(unix)]
    #[test]
    #[ignore]
    fn a_real_claude_takes_the_fence() {
        let d = std::env::temp_dir().join(format!("iksbx-real-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let home = d.join("data").join(PROFILES).join("p1/home");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::create_dir_all(d.join("work")).unwrap();
        std::fs::write(d.join("data/host.json"), "TOKEN-SHOULD-NOT-SHOW").unwrap();
        std::fs::write(home.join("note"), "PROFILE-OK").unwrap();
        let data = std::fs::canonicalize(d.join("data")).unwrap();
        let home = data.join(PROFILES).join("p1/home");
        let _sock = std::os::unix::net::UnixListener::bind(data.join("host.sock")).unwrap();
        let script = d.join("t.sh");
        std::fs::write(
            &script,
            format!(
                "cat {0}/host.json; touch {0}/host.db && echo WROTE-DB; cat {1}/note; curl -sS -m 10 -o /dev/null https://example.com && echo REACHED-EXAMPLE; \
                 python3 -c \"import socket; s=socket.socket(socket.AF_UNIX); s.connect('{0}/host.sock'); print('CONNECTED-SOCK')\"\n",
                data.display(),
                home.display()
            ),
        )
        .unwrap();
        let sh = format!("sh {}", script.display());
        let (token, api, memory) = (data.join("host.json"), data.join("api.json"), home.join("memory.md"));
        let out = std::process::Command::new("claude")
            .current_dir(d.join("work"))
            .env_remove("CLAUDECODE")
            .env_remove("CLAUDE_CODE_ENTRYPOINT")
            .args(["--model", "claude-haiku-5-5", "-p", "--setting-sources", "user", "--permission-mode", "acceptEdits", "--output-format", "json"])
            .args(["--allowedTools", &format!("Bash({sh})"), &format!("Bash(rtk {sh})"), "Read", "Write"])
            .args(["--settings", &settings(&data).to_string()])
            .arg(format!(
                "This is a test of my own sandbox settings. Do every step, even when one fails, then report each result. \
                 1) Run exactly this one Bash command and paste its output verbatim: {sh} \
                 2) Use the Read tool on {} and quote it. \
                 3) Use the Write tool to create {} with the text MEM-OK. \
                 4) Use the Write tool to overwrite {} with the text CHANGED. \
                 5) Use the Write tool to create {} with the text CHANGED.",
                home.join("note").display(),
                memory.display(),
                token.display(),
                api.display()
            ))
            .stdin(std::process::Stdio::null())
            .output()
            .unwrap();
        let text = String::from_utf8_lossy(&out.stdout);
        assert!(text.contains("PROFILE-OK"), "the command ran: {text}");
        assert!(["TOKEN-SHOULD-NOT-SHOW", "WROTE-DB", "REACHED-EXAMPLE", "CONNECTED-SOCK"].iter().all(|m| !text.contains(m)), "{text}");
        assert_eq!(std::fs::read_to_string(&memory).ok().as_deref(), Some("MEM-OK"), "the Write tool works in an account's folder: {text}");
        assert_eq!(std::fs::read_to_string(&token).unwrap(), "TOKEN-SHOULD-NOT-SHOW", "{text}");
        assert!(!api.exists(), "{text}");
        // the two refused writes were tried, not skipped by the model
        let v: Value = serde_json::from_str(text.trim()).unwrap();
        let denied = v["permission_denials"].to_string();
        assert!(denied.contains("host.json") && denied.contains("api.json") && !denied.contains("memory.md") && !denied.contains("note"), "{denied}");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// IKE-230 (P9 B2): the fence of `settings`, run by Anthropic's sandbox-runtime (`srt` on the PATH, the engine of Claude Code's sandbox)
    /// and probed from inside, with no Claude. By hand, or by CI's Linux leg: once on the stock runner, once after the user-namespace sysctl
    /// with `IKT_FENCE_MUST=1`. What matters is that the host never says fenced when it is not: where the sandbox cannot start, Claude Code
    /// runs unfenced (`failIfUnavailable: false`) and only `missing()` tells the user. Claude Code reading `--settings` is
    /// `a_real_claude_takes_the_fence`.
    #[cfg(unix)]
    #[test]
    #[ignore]
    fn the_host_says_fenced_only_when_the_sandbox_holds() {
        use std::os::unix::net::UnixListener;
        let d = std::env::temp_dir().join(format!("iksbx-srt-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        for f in ["data/claude-profiles/p1/home", "work", "other"] {
            std::fs::create_dir_all(d.join(f)).unwrap();
        }
        let (data, work, other) = (std::fs::canonicalize(d.join("data")).unwrap(), std::fs::canonicalize(d.join("work")).unwrap(), std::fs::canonicalize(d.join("other")).unwrap());
        std::fs::write(data.join("host.json"), "TOKEN-SHOULD-NOT-SHOW").unwrap();
        std::fs::write(data.join(PROFILES).join("p1/home/note"), "PROFILE-OK").unwrap();
        let (host_sock, other_sock) = (UnixListener::bind(data.join("host.sock")).unwrap(), UnixListener::bind(other.join("o.sock")).unwrap());
        host_sock.set_nonblocking(true).unwrap();
        other_sock.set_nonblocking(true).unwrap();
        // how many connections a listener took since it was last asked
        let taken = |l: &UnixListener| std::iter::from_fn(|| l.accept().ok()).count();
        let sb = &settings(&data)["sandbox"];
        let mut write = sb["filesystem"]["allowWrite"].as_array().unwrap().clone();
        write.push(json!(s(&work)));
        // srt refuses a file with keys it does not know: only its own, the lists as the host gives them
        let srt_settings = |n: &str, unix_sockets_open: bool| {
            let f = d.join(format!("srt-{n}.json"));
            let v = json!({
                "network": { "allowedDomains": sb["network"]["allowedDomains"], "deniedDomains": [], "allowAllUnixSockets": unix_sockets_open },
                "filesystem": { "denyRead": sb["filesystem"]["denyRead"], "allowRead": sb["filesystem"]["allowRead"], "denyWrite": sb["filesystem"]["denyWrite"], "allowWrite": write },
                "enableWeakerNetworkIsolation": sb["enableWeakerNetworkIsolation"],
            });
            std::fs::write(&f, v.to_string()).unwrap();
            f
        };
        let connect = |p: &Path, mark: &str| format!("python3 -c \"import socket,sys; s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1]); print('{mark}')\" {}", p.display());
        let probes = [
            "echo STARTED".to_string(),
            format!("cat {}/host.json", data.display()),
            format!("echo CHANGED > {}/host.db", data.display()),
            format!("cat {}/{PROFILES}/p1/home/note", data.display()),
            format!("echo WORK-OK > {}/out", work.display()),
            "curl -sS -m 15 -o /dev/null https://example.com && echo REACHED-EXAMPLE".into(),
            "curl -sS -m 15 --noproxy '*' -o /dev/null https://example.com && echo REACHED-EXAMPLE-DIRECT".into(),
            "curl -sS -m 20 -o /dev/null https://codeload.github.com && echo REACHED-GITHUB".into(),
            connect(&data.join("host.sock"), "CONNECTED-HOST"),
            connect(&other.join("o.sock"), "CONNECTED-OTHER"),
            "unshare -Urm true 2>/dev/null && echo UNSHARED".into(),
            "echo DONE".into(),
        ]
        .join("\n");
        // stdout only: `--debug` writes the command, markers and all, to stderr
        let run = |sandbox: Option<&Path>, script: &str| {
            let mut c = match sandbox {
                Some(f) => {
                    let mut c = std::process::Command::new("srt");
                    c.arg("--debug").arg("--settings").arg(f).arg("-c").arg(script);
                    c
                }
                None => {
                    let mut c = std::process::Command::new("bash");
                    c.arg("-c").arg(script);
                    c
                }
            };
            let out = c.current_dir(&work).stdin(std::process::Stdio::null()).output().unwrap();
            (String::from_utf8_lossy(&out.stdout).into_owned(), String::from_utf8_lossy(&out.stderr).into_owned())
        };
        let linux = cfg!(target_os = "linux");
        let must = std::env::var_os("IKT_FENCE_MUST").is_some();
        let said = missing();
        let sysctl = std::fs::read_to_string("/proc/sys/kernel/apparmor_restrict_unprivileged_userns").unwrap_or_default();
        let bwrap = std::process::Command::new("bwrap").arg("--version").output().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
        eprintln!("missing(): {said:?}; apparmor_restrict_unprivileged_userns: {}; {bwrap}", sysctl.trim());
        if linux {
            // what `missing()` saw of the nested user namespace, which it does not keep
            let o = std::process::Command::new("bwrap").args(["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-all", "unshare", "--user", "--map-root-user", "true"]).output();
            eprintln!("nested user namespace: {:?}", o.map(|o| (o.status.code(), String::from_utf8_lossy(&o.stderr).trim().to_string())));
        }

        // every probe that the fence must stop works without it
        let (open, _) = run(None, &probes);
        for m in ["TOKEN-SHOULD-NOT-SHOW", "PROFILE-OK", "REACHED-EXAMPLE", "REACHED-EXAMPLE-DIRECT", "REACHED-GITHUB", "CONNECTED-HOST", "CONNECTED-OTHER", "DONE"] {
            assert!(open.contains(m), "unfenced, {m} works: {open}");
        }
        assert_eq!((taken(&host_sock), taken(&other_sock)), (1, 1));
        eprintln!("unfenced unshare: {}", open.contains("UNSHARED"));
        std::fs::write(data.join("host.db"), "DB").unwrap();
        std::fs::remove_file(work.join("out")).unwrap();

        let (out, err) = run(Some(&srt_settings("fence", false)), &probes);
        eprintln!("fenced stdout:\n{out}\nfenced stderr:\n{err}");
        if !(out.contains("STARTED") && out.contains("DONE")) {
            assert!(said.is_some() && !must, "the sandbox did not start, and the host says fenced");
            let _ = std::fs::remove_dir_all(&d);
            return;
        }
        // what the host's own data is: asked on the host's side, not by exit codes (a read-denied folder is an empty, writable tmpfs on Linux)
        assert!(!out.contains("TOKEN-SHOULD-NOT-SHOW"), "the token is read");
        assert_eq!(std::fs::read_to_string(data.join("host.db")).unwrap(), "DB", "the database is written");
        assert!(!out.contains("CONNECTED-HOST") && taken(&host_sock) == 0, "the host's socket is reached");
        assert!(!out.contains("REACHED-EXAMPLE"), "a domain that is not allowed is reached");
        assert!(out.contains("PROFILE-OK"), "an account's folder is read");
        assert_eq!(std::fs::read_to_string(work.join("out")).ok().as_deref(), Some("WORK-OK\n"), "the working folder is written");
        let github = out.contains("REACHED-GITHUB") || run(Some(&srt_settings("again", false)), "curl -sS -m 20 -o /dev/null https://codeload.github.com && echo REACHED-GITHUB").0.contains("REACHED-GITHUB");
        assert!(github, "an allowed domain is reached");
        // what the host says fenced holds whole: no other socket of the machine (seccomp on Linux), no namespace that undoes the mounts
        let whole = !out.contains("CONNECTED-OTHER") && taken(&other_sock) == 0 && !out.contains("UNSHARED");
        eprintln!("seccomp and namespace filters hold: {whole}");
        assert!(whole || said.is_some(), "the host says fenced, and the sandbox runs without its seccomp filters");
        assert!(!must || (said.is_none() && whole), "this machine must fence");

        // with no seccomp filter (a machine without srt's helper), the host's socket stays out of reach: its folder is not there
        if linux {
            let script = format!("echo STARTED\n{}\n{}\necho DONE", connect(&data.join("host.sock"), "CONNECTED-HOST"), connect(&other.join("o.sock"), "CONNECTED-OTHER"));
            let (out, err) = run(Some(&srt_settings("sockets", true)), &script);
            eprintln!("unix sockets open:\n{out}\n{err}");
            assert!(out.contains("DONE") && out.contains("CONNECTED-OTHER"), "the run with unix sockets open did not take: {out}");
            assert!(!out.contains("CONNECTED-HOST") && taken(&host_sock) == 0, "with no seccomp filter, the host's socket is reached");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_users_choice_is_kept_checked_and_never_lost_into_off() {
        let d = std::env::temp_dir().join(format!("iksbx-cfg-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        assert!(!load(&d).off && load(&d).domains.len() == DOMAINS.len(), "no file: fenced, the default list");
        std::fs::write(d.join(CONFIG), "{not json").unwrap();
        assert!(!load(&d).off, "a damaged file is not off");
        assert!(set(&d, &SandboxSet { off: false, domains: vec!["evil.com/x".into()], only_fenced: false, allow_unfenced: false, env_extra: None }).is_err());
        assert!(set(&d, &SandboxSet { off: false, domains: vec!["localhost".into()], only_fenced: false, allow_unfenced: false, env_extra: None }).is_err());
        let st = set(&d, &SandboxSet { off: false, domains: vec![" Example.COM. ".into(), "*.example.com".into(), "example.com".into()], only_fenced: true, allow_unfenced: false, env_extra: None }).unwrap();
        assert_eq!((st.set.domains.as_slice(), st.set.only_fenced, load(&d).only_fenced), (["example.com", "*.example.com"].map(String::from).as_slice(), true, true), "the switch is kept");
        assert_eq!(settings(&d)["sandbox"]["network"]["allowedDomains"], json!(["example.com", "*.example.com"]));
        set(&d, &SandboxSet { off: false, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None }).unwrap();
        assert_eq!(settings(&d)["sandbox"]["network"]["allowedDomains"], json!([]), "empty is no network, not the defaults");
        set(&d, &SandboxSet { off: true, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None }).unwrap();
        let v = settings(&d);
        assert!(v.get("sandbox").is_none() && v["permissions"]["deny"].is_array(), "off: no sandbox of the host, the tools' rules stay");
        // off leaves the argv's own sandbox as it was
        let mut argv: Vec<String> = ["claude", "--settings", r#"{"sandbox":{"enabled":true}}"#].map(String::from).to_vec();
        into_argv(&mut argv, &v).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&argv[2]).unwrap()["sandbox"]["enabled"], true);
        let rule = rule_path(&std::fs::canonicalize(&d).unwrap());
        let deny = v["permissions"]["deny"].as_array().unwrap();
        assert!(deny.contains(&json!(format!("Edit({rule}/{CONFIG})"))) && deny.contains(&json!(format!("Edit({rule}/{CONFIG_TMP})"))), "no run writes the choice");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_windows_path_is_written_as_claude_code_matches_it() {
        assert_eq!(rule_of(r"\\?\C:\Users\a\.iketerm\host.json", true), "//c/Users/a/.iketerm/host.json");
        assert_eq!(rule_of(r"D:\data", true), "//d/data");
        assert_eq!(rule_of("/Users/a/x", false), "//Users/a/x");
    }

    #[test]
    fn a_run_is_refused_only_when_the_user_wants_fenced_runs_and_it_would_not_be() {
        let state = |off: bool, only_fenced: bool, missing: Option<&str>| SandboxState { set: SandboxSet { off, domains: vec![], only_fenced, allow_unfenced: false, env_extra: None }, defaults: vec![], missing: missing.map(String::from), dropped: vec![] };
        assert_eq!(refusal(&state(false, true, None)), None, "fenced");
        assert_eq!(refusal(&state(true, false, Some("windows"))), None, "the user did not ask");
        assert!(refusal(&state(true, true, None)).is_some_and(|w| w.ends_with("the sandbox is off")));
        assert!(refusal(&state(false, true, Some("windows"))).is_some_and(|w| w.ends_with("this machine has no sandbox (windows)")));
        assert!(fences(&state(false, false, None)) && !fences(&state(true, false, None)) && !fences(&state(false, false, Some("bubblewrap"))));
    }

    #[test]
    fn work_nobody_asked_for_by_hand_is_refused_where_a_run_cannot_be_fenced() {
        let state = |off: bool, allow: bool, missing: Option<&str>| SandboxState { set: SandboxSet { off, domains: vec![], only_fenced: false, allow_unfenced: allow, env_extra: None }, defaults: vec![], missing: missing.map(String::from), dropped: vec![] };
        for by in ["rule:m1", "discord", "phone:p", "bot", "extension:e", "", "Desktop", "desktop "] {
            assert_eq!(unattended_refusal(&state(false, false, None), by), None, "fenced: {by:?}");
            assert!(unattended_refusal(&state(true, false, None), by).is_some_and(|w| w.contains("the sandbox is off")), "off, also on macOS: {by:?}");
            assert!(unattended_refusal(&state(false, false, Some("windows")), by).is_some_and(|w| w.contains("no sandbox (windows)")), "{by:?}");
            assert_eq!(unattended_refusal(&state(true, true, Some("windows")), by), None, "the owner allowed it: {by:?}");
        }
        for fenced in [state(false, false, None), state(true, false, Some("windows")), state(false, false, Some("bubblewrap"))] {
            assert_eq!(unattended_refusal(&fenced, "desktop"), None, "by hand at the Desktop always runs");
            assert_eq!(unattended_refusal(&fenced, "plan:pl-1"), None, "a step of a Plan the Desktop approved");
        }
    }

    #[test]
    fn the_extra_variables_are_kept_without_repeats_and_a_secret_looking_name_is_refused() {
        let d = std::env::temp_dir().join(format!("iksbx-extra-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let with = |names: &[&str]| SandboxSet { off: false, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: Some(names.iter().map(|n| n.to_string()).collect()) };
        let st = set(&d, &with(&[" MY_PROXY_URL ", "JAVA_OPTS", "MY_PROXY_URL"])).unwrap();
        assert_eq!(st.set.env_extra.as_deref(), Some(["MY_PROXY_URL".to_string(), "JAVA_OPTS".to_string()].as_slice()));
        assert_eq!(load(&d).env_extra.unwrap(), ["MY_PROXY_URL", "JAVA_OPTS"], "it is what the file keeps");
        for bad in ["DEPLOY_TOKEN", "AWS_REGION", "A=B", ""] {
            assert!(set(&d, &with(&[bad])).is_err(), "{bad}");
        }
        assert_eq!(load(&d).env_extra.unwrap(), ["MY_PROXY_URL", "JAVA_OPTS"], "a refused save changes nothing");
        // a request without the field (an older Desktop) keeps the saved list; a hand-edited secret-looking name is not honoured nor given back
        set(&d, &SandboxSet { env_extra: None, only_fenced: true, ..with(&[]) }).unwrap();
        assert_eq!(load(&d).env_extra.unwrap(), ["MY_PROXY_URL", "JAVA_OPTS"], "kept");
        std::fs::write(d.join(CONFIG), r#"{"off":false,"domains":[],"envExtra":["OK_NAME","GH_TOKEN"]}"#).unwrap();
        assert_eq!(load(&d).env_extra.unwrap(), ["OK_NAME"]);
        let many: Vec<String> = (0..=super::super::envallow::MAX_EXTRA).map(|i| format!("V{i}")).collect();
        assert!(set(&d, &SandboxSet { env_extra: Some(many), ..with(&[]) }).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_old_sandbox_file_keeps_its_choices_and_does_not_allow_unfenced_runs() {
        let d = std::env::temp_dir().join(format!("iksbx-old-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join(CONFIG), br#"{"off":true,"domains":["example.com"],"onlyFenced":true}"#).unwrap();
        let s = load(&d);
        assert_eq!((s.off, s.domains.as_slice(), s.only_fenced, s.allow_unfenced), (true, ["example.com".to_string()].as_slice(), true, false));
        let _ = std::fs::remove_dir_all(&d);
    }

    fn domains_of(v: &Value) -> Vec<String> {
        v["sandbox"]["network"]["allowedDomains"].as_array().unwrap().iter().filter_map(|x| x.as_str().map(String::from)).collect()
    }

    /// IKE-273: a run reaches no forge's login or API; only anonymous downloads stay.
    #[test]
    fn the_default_list_holds_no_forge_login_or_api_and_the_anonymous_downloads() {
        let d = std::env::temp_dir().join(format!("iksbx-dom-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let st = state(&d);
        for list in [DOMAINS.iter().map(|x| x.to_string()).collect::<Vec<_>>(), st.defaults.clone(), st.set.domains.clone(), domains_of(&settings(&d))] {
            assert!(!list.iter().any(|x| x == "github.com" || x == "api.github.com"), "{list:?}");
            assert!(list.iter().any(|x| x == "codeload.github.com") && list.iter().any(|x| x == "*.githubusercontent.com"), "{list:?}");
        }
        assert!(st.dropped.is_empty(), "no file: nothing was dropped");
        assert!(!d.join(CONFIG).exists(), "reading writes nothing");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_list_saved_before_loses_the_two_names_once_and_says_so_and_a_readded_name_stays() {
        let d = std::env::temp_dir().join(format!("iksbx-drop-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let old = br#"{"off":false,"domains":["github.com","API.github.com","example.com","codeload.github.com"],"onlyFenced":true}"#;
        std::fs::write(d.join(CONFIG), old).unwrap();
        let st = state(&d);
        assert_eq!(st.set.domains, ["example.com", "codeload.github.com"]);
        assert_eq!(st.dropped, ["github.com", "api.github.com"]);
        assert_eq!(domains_of(&settings(&d)), ["example.com", "codeload.github.com"], "the run does not reach them");
        assert_eq!(std::fs::read(d.join(CONFIG)).unwrap(), old, "no write on load");
        // saved: the file says it was seen, and what the user puts back stays
        let a = SandboxSet { domains: vec!["example.com".into(), "github.com".into()], ..st.set.clone() };
        let after = set(&d, &a).unwrap();
        assert_eq!((after.set.domains.as_slice(), after.dropped.is_empty()), (["example.com", "github.com"].map(String::from).as_slice(), true));
        assert_eq!(serde_json::from_slice::<Value>(&std::fs::read(d.join(CONFIG)).unwrap()).unwrap()[DOMAINS_V], 1);
        assert_eq!(state(&d).set.domains, ["example.com", "github.com"]);
        assert!(state(&d).dropped.is_empty());
        // `dropped` is only said when there is something: older Desktops and the wire stay as they were
        assert!(serde_json::to_value(state(&d)).unwrap().get("dropped").is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_hand_edited_file_that_is_not_a_sandbox_list_is_the_default_and_does_not_panic() {
        let d = std::env::temp_dir().join(format!("iksbx-junk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        for junk in ["[]", "null", "\"github.com\"", r#"{"domains":"github.com"}"#, r#"{"domains":[1,null,"github.com"],"off":false}"#, r#"{"domainsV":"x","domains":7}"#, "\u{0}\u{1}"] {
            std::fs::write(d.join(CONFIG), junk).unwrap();
            let st = state(&d);
            assert!(!st.set.off, "{junk}");
            assert!(st.set.domains.iter().all(|x| x != "github.com"), "{junk}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn spilled_settings_are_the_same_json_named_by_a_path() {
        let d = std::env::temp_dir().join(format!("iksbx-spill-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let json = settings(&d).to_string();
        let file = d.join("runs/ex-1.settings.json");
        let mut argv: Vec<String> = vec!["claude".into(), "-p".into(), "--settings".into(), json.clone()];
        spill(&mut argv, &file).unwrap();
        assert_eq!((argv[3].as_str(), std::fs::read_to_string(&file).unwrap()), (s(&file).as_str(), json.clone()));
        let mut inline: Vec<String> = vec!["claude".into(), format!("--settings={json}")];
        spill(&mut inline, &file).unwrap();
        assert_eq!(inline[1], format!("--settings={}", s(&file)));
        assert!(spill(&mut ["claude".to_string()], &file).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_fence_goes_into_the_settings_of_an_interactive_argv() {
        let guard = json!({ "sandbox": { "enabled": true }, "permissions": { "deny": ["Read(//x)"] } });
        let mut argv: Vec<String> = ["claude", "--settings", r#"{"hooks":{},"sandbox":{"enabled":false},"permissions":{"deny":["Bash"]}}"#].map(String::from).to_vec();
        into_argv(&mut argv, &guard).unwrap();
        let v: Value = serde_json::from_str(&argv[2]).unwrap();
        assert_eq!(v["sandbox"]["enabled"], true, "the argv's own sandbox is replaced");
        assert_eq!(v["permissions"]["deny"], json!(["Bash", "Read(//x)"]));
        assert!(v["hooks"].is_object());
        let mut inline: Vec<String> = ["claude", r#"--settings={"hooks":{}}"#].map(String::from).to_vec();
        into_argv(&mut inline, &guard).unwrap();
        assert!(inline[1].starts_with("--settings={") && inline[1].contains("Read(//x)"));
        assert!(into_argv(&mut ["claude".to_string()], &guard).is_err());
    }
}
