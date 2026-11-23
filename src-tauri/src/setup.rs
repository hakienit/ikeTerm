//! The user's Claude Code setup, as the Office's Environment Discovery Center shows it (GDD v0.6 §2.2, master plan G1):
//! skills, agents, MCP servers, hooks, plugins and instructions of the system account. Read only: nothing is imported,
//! changed or written, and no secret leaves this module (an MCP server shows its transport, never its command, URL,
//! environment or headers; a hook shows its event and count, never its command).

use std::fs;
use std::path::Path;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SetupItem {
    /// "skill", "agent", "mcp", "hook", "plugin", "instructions" or "settings".
    kind: &'static str,
    name: String,
    /// A short, secret-free note: an MCP server's transport, a hook's count.
    detail: String,
    /// "connected" (Claude Code loads it), "discovered" (configured, off or not checked) or "error".
    state: &'static str,
}

fn item(kind: &'static str, name: impl Into<String>, detail: impl Into<String>, state: &'static str) -> SetupItem {
    SetupItem { kind, name: name.into(), detail: detail.into(), state }
}

/// The entries of `dir` as (name, path), sorted, hidden ones left out; none when it cannot be read.
fn entries(dir: &Path) -> Vec<(String, std::path::PathBuf)> {
    let mut out: Vec<_> = fs::read_dir(dir)
        .map(|d| d.flatten().filter_map(|e| Some((e.file_name().to_str()?.to_string(), e.path()))).filter(|(n, _)| !n.starts_with('.')).collect())
        .unwrap_or_default();
    out.sort();
    out
}

/// A JSON file, None when missing, Err when it does not parse.
fn json(path: &Path) -> Option<Result<Value, ()>> {
    let text = fs::read_to_string(path).ok()?;
    Some(serde_json::from_str(&text).map_err(|_| ()))
}

/// The setup under `home` (the user's home folder): ~/.claude and ~/.claude.json.
pub fn read_setup(home: &Path) -> Vec<SetupItem> {
    let dir = home.join(".claude");
    let mut out = vec![];
    if dir.join("CLAUDE.md").is_file() {
        out.push(item("instructions", "CLAUDE.md", "", "connected"));
    }
    for (name, path) in entries(&dir.join("skills")) {
        if path.is_dir() {
            let ok = path.join("SKILL.md").is_file();
            out.push(item("skill", name, "", if ok { "connected" } else { "error" }));
        }
    }
    for (name, path) in entries(&dir.join("agents")) {
        if let Some(stem) = name.strip_suffix(".md").filter(|_| path.is_file()) {
            out.push(item("agent", stem, "", "connected"));
        }
    }
    match json(&dir.join("settings.json")) {
        Some(Ok(s)) => {
            if let Some(hooks) = s.get("hooks").and_then(Value::as_object) {
                for (event, list) in hooks {
                    let n: usize = list.as_array().map(|a| a.iter().map(|m| m.get("hooks").and_then(Value::as_array).map_or(1, Vec::len)).sum()).unwrap_or(0);
                    out.push(item("hook", event.clone(), n.to_string(), "connected"));
                }
            }
            if let Some(plugins) = s.get("enabledPlugins").and_then(Value::as_object) {
                for (name, on) in plugins {
                    out.push(item("plugin", name.clone(), "", if on.as_bool() == Some(true) { "connected" } else { "discovered" }));
                }
            }
        }
        Some(Err(())) => out.push(item("settings", "settings.json", "", "error")),
        None => {}
    }
    match json(&home.join(".claude.json")) {
        Some(Ok(c)) => {
            if let Some(servers) = c.get("mcpServers").and_then(Value::as_object) {
                for (name, s) in servers {
                    let transport = s.get("type").and_then(Value::as_str).unwrap_or(if s.get("url").is_some() { "http" } else { "stdio" });
                    out.push(item("mcp", name.clone(), transport, "discovered"));
                }
            }
        }
        Some(Err(())) => out.push(item("settings", ".claude.json", "", "error")),
        None => {}
    }
    out
}

/// The Office's Environment Discovery Center.
#[tauri::command(async)]
pub fn claude_setup(app: AppHandle) -> Result<Vec<SetupItem>, String> {
    Ok(read_setup(&app.path().home_dir().map_err(|e| e.to_string())?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_setup_without_secrets() {
        let home = std::env::temp_dir().join(format!("iketerm-setup-{}", std::process::id()));
        let _ = fs::remove_dir_all(&home);
        let dir = home.join(".claude");
        fs::create_dir_all(dir.join("skills/review")).unwrap();
        fs::write(dir.join("skills/review/SKILL.md"), "x").unwrap();
        fs::create_dir_all(dir.join("skills/broken")).unwrap();
        fs::create_dir_all(dir.join("agents")).unwrap();
        fs::write(dir.join("agents/planner.md"), "x").unwrap();
        fs::write(dir.join("CLAUDE.md"), "x").unwrap();
        fs::write(
            dir.join("settings.json"),
            r#"{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"secret-cmd"},{"type":"command","command":"b"}]}]},"enabledPlugins":{"a@m":true,"b@m":false}}"#,
        )
        .unwrap();
        fs::write(
            home.join(".claude.json"),
            r#"{"mcpServers":{"gitlab":{"command":"npx","env":{"TOKEN":"secret"}},"figma":{"type":"http","url":"https://secret.example","headers":{"Authorization":"secret"}}}}"#,
        )
        .unwrap();
        let got = read_setup(&home);
        let row = |k: &str, n: &str| got.iter().find(|i| i.kind == k && i.name == n).map(|i| (i.detail.as_str(), i.state));
        assert_eq!(row("instructions", "CLAUDE.md"), Some(("", "connected")));
        assert_eq!(row("skill", "review"), Some(("", "connected")));
        assert_eq!(row("skill", "broken"), Some(("", "error")));
        assert_eq!(row("agent", "planner"), Some(("", "connected")));
        assert_eq!(row("hook", "Stop"), Some(("2", "connected")));
        assert_eq!(row("plugin", "a@m"), Some(("", "connected")));
        assert_eq!(row("plugin", "b@m"), Some(("", "discovered")));
        assert_eq!(row("mcp", "gitlab"), Some(("stdio", "discovered")));
        assert_eq!(row("mcp", "figma"), Some(("http", "discovered")));
        assert!(!format!("{got:?}").contains("secret"), "no command, URL, env or header leaves the module");
        fs::write(dir.join("settings.json"), "{not json").unwrap();
        assert!(read_setup(&home).iter().any(|i| i.kind == "settings" && i.state == "error"));
        let _ = fs::remove_dir_all(&home);
    }
}
