//! Settings › Integrations: runs `claude plugin ...` and `claude mcp ...` for the active account (PLAN §13).
//! Only the commands below run, from the home folder. Writes must carry `--scope user`, so nothing lands in a
//! repo's files. Rust runs the argv as given, so the app can show the user exactly what will run before a write.
use std::process::Stdio;
use std::time::Duration;

use tauri::{AppHandle, Manager};

use crate::lang::tr;
use crate::monitor::ExecOutput;

/// The allowed commands: (words, writes, needs `--scope user`). Writes get a longer timeout.
const COMMANDS: &[(&[&str], bool, bool)] = &[
    (&["plugin", "list"], false, false),
    (&["plugin", "details"], false, false),
    (&["plugin", "install"], true, true),
    (&["plugin", "uninstall"], true, true),
    (&["plugin", "enable"], true, true),
    (&["plugin", "disable"], true, true),
    (&["plugin", "update"], true, true),
    (&["plugin", "marketplace", "list"], false, false),
    (&["plugin", "marketplace", "add"], true, true),
    (&["plugin", "marketplace", "remove"], true, true),
    (&["plugin", "marketplace", "update"], true, false),
    (&["mcp", "list"], false, false),
    (&["mcp", "get"], false, false),
    (&["mcp", "add"], true, true),
    (&["mcp", "add-json"], true, true),
    (&["mcp", "remove"], true, true),
    (&["mcp", "login"], true, false),
    (&["mcp", "logout"], true, false),
];

/// Whether `args` may run, and whether it writes. A scoped write must say `--scope user` exactly once; any other
/// scope, and `-y` (an install's command is accepted by hash with `--accept-command` after the user saw it), is refused.
/// Words after `--` belong to an MCP server's own command (`npx -y pkg`) and are not checked.
fn check_args(args: &[String]) -> Result<bool, String> {
    let (words, writes, scoped) = COMMANDS
        .iter()
        .filter(|(words, ..)| args.len() >= words.len() && args.iter().zip(words.iter()).all(|(a, w)| a == w))
        .max_by_key(|(words, ..)| words.len())
        .ok_or_else(|| tr(format!("Lệnh không được phép: claude {}", args.join(" ")), format!("Command not allowed: claude {}", args.join(" "))))?;
    let own: Vec<&str> = args[words.len()..].iter().map(String::as_str).take_while(|a| *a != "--").collect();
    let flag = |a: &str, names: &[&str]| names.iter().any(|n| a == *n || a.starts_with(&format!("{n}=")));
    if let Some(bad) = own.iter().find(|a| flag(a, &["-y", "--yes", "-s"]) || a.starts_with("--scope=")) {
        return Err(tr(format!("Không được dùng {bad}"), format!("{bad} is not allowed")));
    }
    let scopes: Vec<_> = own.windows(2).filter(|w| w[0] == "--scope").map(|w| w[1]).collect();
    let scope_ok = if *scoped { scopes == ["user"] && own.iter().filter(|a| **a == "--scope").count() == 1 } else { !own.contains(&"--scope") };
    if !scope_ok {
        return Err(tr("Lệnh ghi phải có đúng --scope user.", "A write must carry exactly --scope user."));
    }
    Ok(*writes)
}

/// Runs one allowed `claude` command for the active account and returns its exit code and output.
#[tauri::command(async)]
pub fn claude_admin(app: AppHandle, args: Vec<String>) -> Result<ExecOutput, String> {
    let writes = check_args(&args)?;
    let (dir, set_dir) = crate::activity::active_claude_dir(&app)?;
    let mut cmd = crate::claude::claude_base();
    if set_dir {
        cmd.env("CLAUDE_CONFIG_DIR", &dir);
    }
    if let Ok(home) = app.path().home_dir() {
        cmd.current_dir(home);
    }
    cmd.args(&args).stdin(Stdio::null());
    // An install clones a repo; a read only lists.
    crate::monitor::run_capped(cmd, None, Duration::from_secs(if writes { 180 } else { 30 }))
}

/// Where `claude` keeps an account's MCP servers: `<config dir>/.claude.json`, or `~/.claude.json` for the system
/// account, whose config dir `~/.claude` is used without the variable.
fn mcp_config_file(dir: &std::path::Path, set_dir: bool) -> std::path::PathBuf {
    if set_dir { dir.join(".claude.json") } else { dir.parent().unwrap_or(dir).join(".claude.json") }
}

/// The names of the user-scope MCP servers in that file. Only names: the commands, URLs, headers and env stay put.
fn mcp_names(text: &str) -> Vec<String> {
    let v: serde_json::Value = serde_json::from_str(text).unwrap_or_default();
    let mut names: Vec<String> = v["mcpServers"].as_object().map(|m| m.keys().cloned().collect()).unwrap_or_default();
    names.sort();
    names
}

/// The active account's own (user-scope) MCP servers, by name. A missing file means none.
#[tauri::command(async)]
pub fn claude_mcp_user_names(app: AppHandle) -> Result<Vec<String>, String> {
    let (dir, set_dir) = crate::activity::active_claude_dir(&app)?;
    Ok(std::fs::read_to_string(mcp_config_file(&dir, set_dir)).map(|t| mcp_names(&t)).unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn user_mcp_names_come_from_the_account_file() {
        use std::path::Path;
        assert_eq!(mcp_config_file(Path::new("/h/p1/home"), true), Path::new("/h/p1/home/.claude.json"));
        assert_eq!(mcp_config_file(Path::new("/Users/me/.claude"), false), Path::new("/Users/me/.claude.json"));
        let text = r#"{"mcpServers":{"sentry":{"type":"http","url":"u","headers":{"A":"secret"}},"db":{"command":"x"}},"projects":{"/r":{"mcpServers":{"local-one":{}}}}}"#;
        assert_eq!(mcp_names(text), ["db", "sentry"]);
        assert!(mcp_names("not json").is_empty());
        assert!(mcp_names("{}").is_empty());
    }

    fn run(args: &[&str]) -> Result<bool, String> {
        check_args(&args.iter().map(|s| s.to_string()).collect::<Vec<_>>())
    }

    #[test]
    fn reads_and_scoped_writes_pass() {
        assert_eq!(run(&["plugin", "list", "--json", "--available"]), Ok(false));
        assert_eq!(run(&["plugin", "marketplace", "list", "--json"]), Ok(false));
        assert_eq!(run(&["plugin", "install", "a@b", "--scope", "user", "--json"]), Ok(true));
        // The longest match wins: `plugin marketplace add`, which needs a scope.
        assert_eq!(run(&["plugin", "marketplace", "add", "--scope", "user", "o/r"]), Ok(true));
        assert_eq!(run(&["mcp", "login", "srv"]), Ok(true));
        assert_eq!(run(&["plugin", "install", "a", "--scope", "user", "--accept-command", "abc"]), Ok(true));
        // After `--` the words are the server's own command.
        assert_eq!(run(&["mcp", "add", "--scope", "user", "n", "--", "npx", "-y", "pkg", "--scope", "x"]), Ok(true));
    }

    #[test]
    fn other_commands_are_refused() {
        for bad in [&["plugin"][..], &["plugin", "eval", "x"], &["plugin", "init", "x"], &["mcp", "serve"], &["--dangerously-skip-permissions"], &[], &["config", "set"], &["plugin", "marketplace"]] {
            assert!(run(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn wrong_scope_and_blind_accept_are_refused() {
        for bad in [
            &["plugin", "install", "a"][..],
            &["plugin", "install", "a", "--scope", "user", "-y"],
            &["plugin", "install", "a", "--scope", "user", "--yes"],
            &["mcp", "add", "-s", "user", "n", "u"],
            &["mcp", "add", "--scope=user", "n", "u"],
            &["mcp", "add", "--scope", "project", "n", "u"],
            &["plugin", "uninstall", "a", "--scope", "user", "--scope", "local"],
            &["plugin", "list", "--scope", "user"],
        ] {
            assert!(run(bad).is_err(), "{bad:?}");
        }
    }
}
