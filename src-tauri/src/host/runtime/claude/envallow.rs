//! The environment of an agent run (IKE-272, H2a): the host's own variables are not inherited. A run starts from an empty
//! environment and receives the variables below, then what its request sets by name. A secret in the host's environment (a cloud key, a
//! token, `SSH_AUTH_SOCK`) never reaches the agent or what it runs, whatever fence holds. Terminal tabs are not runs: they keep the
//! shell's own environment.
//!
//! Pure: it takes the host's variables and returns the child's, so a test can check it without touching the process environment.

use std::ffi::{OsStr, OsString};

/// Needed for any process to start and behave: the account, the temp folder, the language, the terminal.
const BASIC: &[&str] = &["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "TERM"];
/// The locale variables the standard names. Not the prefix: an SSH session forwards `LC_*` names of any kind.
const LOCALE: &[&str] = &[
    "LC_ALL", "LC_COLLATE", "LC_CTYPE", "LC_MESSAGES", "LC_MONETARY", "LC_NUMERIC", "LC_TIME", "LC_ADDRESS", "LC_IDENTIFICATION", "LC_MEASUREMENT",
    "LC_NAME", "LC_PAPER", "LC_TELEPHONE",
];
/// A machine behind a proxy, with its own certificate authority, or whose Claude goes through a gateway. They hold addresses and file paths, but a proxy URL may carry a
/// `user:password`, which is the account's own proxy login.
const NETWORK: &[&str] = &[
    "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "no_proxy", "all_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR",
    "NODE_EXTRA_CA_CERTS",
    // where the agent talks to: an address, not a key (ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN stay out)
    "ANTHROPIC_BASE_URL",
];
/// Where the language toolchains live: folders, never secrets. A build whose tools are not on `PATH` needs them.
const TOOLCHAIN: &[&str] = &["CARGO_HOME", "RUSTUP_HOME", "NVM_DIR", "GOPATH", "JAVA_HOME", "VIRTUAL_ENV"];
/// Windows starts nothing without these.
const WINDOWS: &[&str] = &[
    "SystemRoot", "windir", "SystemDrive", "ComSpec", "PATHEXT", "USERPROFILE", "USERNAME", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "TEMP",
    "TMP", "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "CommonProgramFiles", "CommonProgramFiles(x86)", "NUMBER_OF_PROCESSORS",
    "PROCESSOR_ARCHITECTURE", "PSModulePath", "COMPUTERNAME", "OS",
    // where Git Bash is, when it is not on the PATH: a path, not a secret, and Claude Code on Windows does not start without Git Bash
    "CLAUDE_CODE_GIT_BASH_PATH",
];

/// The most extra names a Settings list may hold, and the longest name.
pub const MAX_EXTRA: usize = 64;
const MAX_NAME: usize = 128;
/// The most dropped names a run records, and the longest one kept.
const MAX_DROPPED: usize = 100;
const DROPPED_NAME: usize = 64;

pub struct Built {
    /// What the child's environment is made of, from the host's.
    pub env: Vec<(OsString, OsString)>,
    /// The names (never the values) of the host's variables that were left out, sorted, at most `MAX_DROPPED`.
    pub dropped: Vec<String>,
}

fn listed(name: &str, list: &[&str], ci: bool) -> bool {
    list.iter().any(|n| if ci { n.eq_ignore_ascii_case(name) } else { *n == name })
}

/// Whether the name is on the built-in list. `ci`: names are not case-sensitive (Windows).
fn builtin(name: &str, ci: bool) -> bool {
    let windows = if ci { WINDOWS } else { &[] };
    listed(name, BASIC, ci)
        || listed(name, NETWORK, ci)
        || listed(name, TOOLCHAIN, ci)
        || listed(name, windows, ci)
        || listed(name, LOCALE, ci)
}

/// The child's environment: the host's variables on the built-in list, and the ones the Settings list names that `denied` accepts. A name is
/// matched whole. `ci`: case-insensitive, as on Windows.
pub fn clean_env(host: impl IntoIterator<Item = (OsString, OsString)>, extra: &[String], ci: bool) -> Built {
    let extra: Vec<&str> = extra.iter().map(String::as_str).filter(|n| denied(n).is_none()).collect();
    let (mut env, mut dropped) = (Vec::new(), Vec::new());
    for (k, v) in host {
        let name = k.to_string_lossy();
        if (builtin(&name, ci) || listed(&name, &extra, ci)) && !carries_login(&name, &v) {
            env.push((k, v));
        } else {
            dropped.push(name.chars().take(DROPPED_NAME).collect::<String>());
        }
    }
    dropped.sort();
    dropped.dedup();
    dropped.truncate(MAX_DROPPED);
    Built { env, dropped }
}

/// A gateway address that holds a login (`https://user:pass@host/`) would hand it to every tool of the run: it is left out, and said so in the
/// dropped names. A proxy address may hold one (the account's own proxy login, accepted).
fn carries_login(name: &str, value: &OsStr) -> bool {
    name.eq_ignore_ascii_case("ANTHROPIC_BASE_URL") && {
        let v = value.to_string_lossy();
        let after = v.split_once("://").map_or(&*v, |(_, rest)| rest);
        after.split('/').next().is_some_and(|authority| authority.contains('@')) || v.contains('?')
    }
}

/// `denied`'s reason, in Vietnamese, for the message of the Desktop's language.
pub fn why_vi(why: &str) -> &'static str {
    match why {
        "looks like a secret" => "giống khoá bí mật",
        "a credential of a service" => "khoá của một dịch vụ",
        _ => "không phải tên biến",
    }
}

/// Starts `cmd` from an empty environment with the host's variables on the lists (and `extra`), and returns the names it left out. Every
/// start of `claude` for an answer (the bot, the ask box) goes through this, so one test covers them.
pub fn apply(cmd: &mut std::process::Command, extra: &[String]) -> Vec<String> {
    let built = clean_env(std::env::vars_os(), extra, cfg!(windows));
    cmd.env_clear().envs(built.env);
    built.dropped
}

/// The names on the list above that only Claude needs.
const CLAUDE_ONLY: &[&str] = &["ANTHROPIC_BASE_URL", "CLAUDE_CODE_GIT_BASH_PATH"];

/// The environment of a check (V4-2, docs/v4-quality-gates-spec.md 10.4): a run's, without what only Claude needs.
pub fn check_env(host: impl IntoIterator<Item = (OsString, OsString)>, extra: &[String], ci: bool) -> Vec<(OsString, OsString)> {
    let mut env = clean_env(host, extra, ci).env;
    env.retain(|(name, _)| !listed(&name.to_string_lossy(), CLAUDE_ONLY, ci));
    env
}

/// Why a name may not be added to the Settings list, or `None`. A name that looks like a secret, or that belongs to a service whose
/// variables are credentials, would put it in every run: that is what this control removes. Also names that are not a variable name.
pub fn denied(name: &str) -> Option<&'static str> {
    let mut chars = name.chars();
    let shaped = chars.next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_') && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '(' | ')'));
    if !shaped || name.len() > MAX_NAME {
        return Some("not a variable name");
    }
    let up = name.to_ascii_uppercase();
    let secret = ["TOKEN", "SECRET", "PASS", "PWD", "CREDENTIAL", "APIKEY", "API_KEY", "PRIVATE", "DSN", "SESSION", "COOKIE", "AUTH"];
    if secret.iter().any(|s| up.contains(s)) || up.ends_with("_KEY") || up == "KEY" {
        return Some("looks like a secret");
    }
    let service = ["AWS_", "GH_", "GITHUB_", "GITLAB_", "GOOGLE_", "GCP_", "AZURE_", "ANTHROPIC_", "OPENAI_", "CLAUDE_", "SSH_", "GPG_", "NPM_", "DOCKER_", "GHP_", "GHO_", "GHS_", "GHU_", "GHR_", "AKIA", "ASIA", "XOXB", "XOXP", "GLPAT"];
    if service.iter().any(|p| up.starts_with(p)) {
        return Some("a credential of a service");
    }
    None
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    fn host(pairs: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
        pairs.iter().map(|(k, v)| (OsString::from(k), OsString::from(v))).collect()
    }
    fn names(b: &Built) -> Vec<String> {
        b.env.iter().map(|(k, _)| k.to_string_lossy().into_owned()).collect()
    }

    #[test]
    fn a_run_gets_the_built_in_list_and_none_of_the_host_credentials() {
        let b = clean_env(
            host(&[
                ("PATH", "/bin"), ("HOME", "/h"), ("LC_ALL", "C"), ("LC_DEPLOY_TOKEN", "t"), ("HTTPS_PROXY", "http://p"), ("https_proxy", "http://p"), ("NODE_EXTRA_CA_CERTS", "/ca"),
                ("CARGO_HOME", "/c"), ("AWS_SECRET_ACCESS_KEY", "k"), ("GH_TOKEN", "t"), ("GITHUB_TOKEN", "t"), ("SSH_AUTH_SOCK", "/s"), ("ANTHROPIC_API_KEY", "a"),
                ("FOO", "bar"),
            ]),
            &[],
            false,
        );
        assert_eq!(names(&b), ["PATH", "HOME", "LC_ALL", "HTTPS_PROXY", "https_proxy", "NODE_EXTRA_CA_CERTS", "CARGO_HOME"]);
        assert_eq!(b.dropped, ["ANTHROPIC_API_KEY", "AWS_SECRET_ACCESS_KEY", "FOO", "GH_TOKEN", "GITHUB_TOKEN", "LC_DEPLOY_TOKEN", "SSH_AUTH_SOCK"]);
        // names only: no value is in what is recorded
        assert!(b.dropped.iter().all(|n| !["k", "t", "a", "bar", "/s"].contains(&n.as_str())));
    }

    #[test]
    fn a_name_of_the_settings_list_is_given_unless_it_looks_like_a_secret() {
        let h = || host(&[("MY_PROXY_URL", "u"), ("DEPLOY_TOKEN", "t"), ("PATH", "/bin")]);
        let b = clean_env(h(), &["MY_PROXY_URL".into(), "DEPLOY_TOKEN".into()], false);
        assert_eq!(names(&b), ["MY_PROXY_URL", "PATH"]);
        // the list is read from a file the user can edit: a secret-looking name in it is not honoured
        assert_eq!(b.dropped, ["DEPLOY_TOKEN"]);
        // a name is matched whole
        assert_eq!(names(&clean_env(h(), &["MY_PROXY".into()], false)), ["PATH"]);
    }

    #[test]
    fn windows_names_are_not_case_sensitive_and_the_windows_list_is_only_there() {
        let h = || host(&[("Path", "C:\\"), ("SYSTEMROOT", "C:\\Windows"), ("lc_all", "C"), ("USERPROFILE", "C:\\u")]);
        assert_eq!(names(&clean_env(h(), &[], true)), ["Path", "SYSTEMROOT", "lc_all", "USERPROFILE"]);
        // elsewhere the case matters and those Windows names mean nothing
        assert!(names(&clean_env(h(), &[], false)).is_empty());
    }

    #[test]
    fn what_is_recorded_as_dropped_is_cut_and_never_fails_on_a_name_that_is_not_utf8() {
        let many: Vec<(OsString, OsString)> = (0..300).map(|i| (OsString::from(format!("V{i:03}")), OsString::from("x"))).collect();
        assert_eq!(clean_env(many, &[], false).dropped.len(), MAX_DROPPED);
        let long = clean_env(host(&[(&"N".repeat(500), "x")]), &[], false);
        assert_eq!(long.dropped[0].len(), DROPPED_NAME);
        #[cfg(unix)]
        {
            use std::os::unix::ffi::OsStringExt;
            let odd = vec![(OsString::from_vec(vec![b'A', 0xff, b'B']), OsString::from("x"))];
            assert_eq!(clean_env(odd, &[], false).dropped.len(), 1);
        }
    }

    /// Whether a shell's listing has the variable `name` (case ignored): `name=` not in the middle of a longer name.
    pub(crate) fn has_var(listing: &str, name: &str) -> bool {
        let (text, key) = (listing.to_lowercase(), format!("{}=", name.to_lowercase()));
        text.match_indices(&key).any(|(i, _)| !text[..i].chars().next_back().is_some_and(|c| c.is_ascii_alphanumeric() || c == '_'))
    }

    /// A `gh` that prints a token, first on the PATH of this test process (IKE-273: a run must not be given what `gh` would print). The
    /// folder is made once and stays; the stub only prints.
    #[cfg(unix)]
    pub(crate) fn stub_gh_on_path() {
        use std::os::unix::fs::PermissionsExt;
        static ONCE: std::sync::Once = std::sync::Once::new();
        ONCE.call_once(|| {
            let d = std::env::temp_dir().join(format!("ikgh-stub-{}", std::process::id()));
            let _ = std::fs::create_dir_all(&d);
            let gh = d.join("gh");
            let _ = std::fs::write(&gh, "#!/bin/sh\necho gho_STUBTOKEN123\n");
            let _ = std::fs::set_permissions(&gh, std::fs::Permissions::from_mode(0o755));
            let mut paths = vec![d];
            paths.extend(std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect::<Vec<_>>()).unwrap_or_default());
            if let Ok(joined) = std::env::join_paths(paths) {
                // SAFETY: test-only, done once, before the process under test starts
                unsafe { std::env::set_var("PATH", joined) };
            }
        });
    }

    /// The names among `names` that give a run a forge login (IKE-273): `GH_TOKEN` and git's `GIT_CONFIG_*` credential helper.
    #[cfg(unix)]
    pub(crate) fn forge_names<'a>(names: impl Iterator<Item = &'a str>) -> Vec<&'a str> {
        names.filter(|n| *n == "GH_TOKEN" || *n == "GIT_CONFIG_COUNT" || n.starts_with("GIT_CONFIG_KEY_") || n.starts_with("GIT_CONFIG_VALUE_")).collect()
    }

    /// The smallest name of the test process that is not on any list and that a shell can print as `NAME=`.
    pub(crate) fn leaked_name() -> String {
        let mut names: Vec<String> = std::env::vars_os().map(|(k, _)| k.to_string_lossy().into_owned()).collect();
        names.sort();
        names
            .into_iter()
            .find(|k| !k.is_empty() && denied(k).is_none() && std::env::var(k).is_ok_and(|v| !v.is_empty() && v.chars().all(|c| c.is_ascii_alphanumeric() || "/._-:".contains(c))) && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') && clean_env([(k.into(), "x".into())], &[], cfg!(windows)).env.is_empty())
            .expect("the test process has a variable that is not on the list")
    }

    #[test]
    fn a_command_started_through_apply_does_not_inherit_the_rest_of_the_hosts_environment() {
        let leaked = leaked_name();
        #[cfg(unix)]
        let mut cmd = std::process::Command::new("/usr/bin/env");
        #[cfg(windows)]
        let mut cmd = {
            let mut c = std::process::Command::new("cmd");
            c.args(["/C", "set"]);
            c
        };
        let dropped = apply(&mut cmd, &[]);
        assert!(dropped.contains(&leaked));
        let out = cmd.output().unwrap();
        let text = String::from_utf8_lossy(&out.stdout).to_lowercase();
        assert!(out.status.success());
        assert!(!has_var(&text, &leaked), "{leaked} reached the child");
        if std::env::var_os("PATH").is_some() {
            assert!(has_var(&text, "path"), "PATH is on the list");
        }
    }

    #[test]
    fn a_gateway_address_with_a_login_is_left_out_and_one_without_is_given() {
        let b = clean_env(host(&[("ANTHROPIC_BASE_URL", "https://alice:pw@gw.corp/")]), &[], false);
        assert!(b.env.is_empty() && b.dropped == ["ANTHROPIC_BASE_URL"]);
        let b = clean_env(host(&[("ANTHROPIC_BASE_URL", "https://gw.corp/v1?key=abc")]), &[], false);
        assert!(b.env.is_empty());
        let b = clean_env(host(&[("ANTHROPIC_BASE_URL", "https://gw.corp:8443/v1")]), &[], false);
        assert_eq!(names(&b), ["ANTHROPIC_BASE_URL"]);
    }

    #[test]
    fn a_pasted_key_is_not_taken_as_a_name() {
        for pasted in ["ghp_abcdefghijklmnopqrstuvwxyz0123456789", "AKIAIOSFODNN7EXAMPLE", "xoxb123456789", "glpat_abcdefghijklmnopqrst"] {
            assert!(denied(pasted).is_some(), "{pasted}");
        }
    }

    #[test]
    fn the_settings_list_refuses_secret_looking_and_service_names_and_what_is_not_a_name() {
        for bad in ["", "A B", "A=B", "sk-ant-api03-abc", "1ABC", "MY_TOKEN", "db_password", "DB_PASS", "SENTRY_DSN", "OP_SESSION_x", "AUTH_URL", "SECRET", "AWS_REGION", "gh_host", "GITHUB_ENV", "SSH_AUTH_SOCK", "ANTHROPIC_BASE_URL", "STRIPE_KEY", "KEY", "PRIVATE_DIR", &"A".repeat(200)] {
            assert!(denied(bad).is_some(), "{bad}");
        }
        for ok in ["MY_PROXY_URL", "JAVA_OPTS", "PYTHONPATH", "XDG_CONFIG_HOME", "CI", "KEYBOARD"] {
            assert_eq!(denied(ok), None, "{ok}");
        }
    }
}
