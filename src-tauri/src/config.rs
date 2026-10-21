use std::fs;
use std::io::ErrorKind;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use crate::lang::tr;

/// A tab type in the "+" menu. An empty `command` opens the default shell.
#[derive(Serialize, Deserialize)]
pub struct Preset {
    pub name: String,
    #[serde(default)]
    pub command: Vec<String>,
}

/// A saved prompt that can be typed into the active tab.
#[derive(Serialize, Deserialize)]
pub struct Snippet {
    pub name: String,
    pub text: String,
}

/// Settings for "Hỏi Claude". Missing keys use the defaults.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AskConfig {
    pub timeout_secs: u64,
    /// Drop ANTHROPIC_API_KEY so `claude -p` uses the subscription login, not the API.
    pub drop_api_key: bool,
    pub model: Option<String>,
}

impl Default for AskConfig {
    fn default() -> Self {
        Self {
            timeout_secs: 120,
            drop_api_key: true,
            model: None,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedConfig {
    presets: Vec<Preset>,
    pub ask: AskConfig,
    /// Shell command to run in a new worktree, for example `npm install`. Empty runs nothing.
    pub worktree_post_create: String,
    /// Where worktrees are created. None means `~/.iketerm/worktrees`.
    pub worktree_root: Option<String>,
    /// Shell command the compare table runs in each worktree, for example `npm test`. Empty runs nothing.
    pub compare_command: String,
    pub snippets: Vec<Snippet>,
    /// Run `claude` tabs in Claude Code's fullscreen renderer, which pins the input box to the bottom of the pane.
    pub claude_fullscreen: bool,
    /// Warn when more agents than this are busy at once. Never blocks.
    pub max_busy_agents: u32,
    /// Set when config.json exists but cannot be used. Defaults are returned then.
    error: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConfigFile {
    presets: Vec<Preset>,
    #[serde(default)]
    ask: AskConfig,
    #[serde(default)]
    worktree_post_create: String,
    #[serde(default)]
    worktree_root: Option<String>,
    #[serde(default)]
    compare_command: String,
    #[serde(default = "default_max_busy")]
    max_busy_agents: u32,
    #[serde(default)]
    snippets: Vec<Snippet>,
    #[serde(default = "default_true")]
    claude_fullscreen: bool,
}

fn default_true() -> bool {
    true
}

fn default_max_busy() -> u32 {
    3
}

fn default_presets() -> Vec<Preset> {
    vec![
        Preset {
            name: "Shell".into(),
            command: vec![],
        },
        Preset {
            name: "Claude".into(),
            command: vec!["claude".into()],
        },
    ]
}

fn parse_config(text: &str) -> Result<ConfigFile, String> {
    let file: ConfigFile = serde_json::from_str(text).map_err(|e| e.to_string())?;
    if file.presets.is_empty() {
        return Err(tr("presets rỗng", "presets is empty"));
    }
    Ok(file)
}

fn default_config() -> ConfigFile {
    ConfigFile {
        presets: default_presets(),
        ask: AskConfig::default(),
        worktree_post_create: String::new(),
        worktree_root: None,
        compare_command: String::new(),
        max_busy_agents: default_max_busy(),
        snippets: vec![],
        claude_fullscreen: true,
    }
}

fn read_config(app: &AppHandle) -> Result<ConfigFile, String> {
    let dir = crate::state::data_dir(app)?;
    match fs::read_to_string(dir.join("config.json")) {
        Ok(text) => parse_config(&text),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(default_config()),
        Err(e) => Err(e.to_string()),
    }
}

/// Directory that holds `<repo>/<task>` worktrees.
pub fn worktree_root(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    match read_config(app)?.worktree_root {
        Some(root) if !root.is_empty() => Ok(root.into()),
        _ => Ok(crate::state::data_dir(app)?.join("worktrees")),
    }
}

pub fn compare_command(app: &AppHandle) -> Result<String, String> {
    Ok(read_config(app)?.compare_command)
}

#[tauri::command]
pub fn load_config(app: AppHandle) -> LoadedConfig {
    let (file, error) = match read_config(&app) {
        Ok(file) => (file, None),
        Err(error) => (default_config(), Some(error)),
    };
    LoadedConfig {
        presets: file.presets,
        ask: file.ask,
        worktree_post_create: file.worktree_post_create,
        worktree_root: file.worktree_root,
        compare_command: file.compare_command,
        max_busy_agents: file.max_busy_agents,
        snippets: file.snippets,
        claude_fullscreen: file.claude_fullscreen,
        error,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_config_reads_presets_and_optional_command() {
        let presets = parse_config(
            r#"{"presets":[{"name":"Shell"},{"name":"Claude","command":["claude","--continue"]}]}"#,
        )
        .unwrap()
        .presets;
        assert_eq!(presets.len(), 2);
        assert!(presets[0].command.is_empty());
        assert_eq!(presets[1].command, ["claude", "--continue"]);
    }

    #[test]
    fn parse_config_rejects_empty_list() {
        assert!(parse_config(r#"{"presets":[]}"#).is_err());
    }

    #[test]
    fn parse_config_reads_worktree_settings() {
        let file = parse_config(
            r#"{"presets":[{"name":"Shell"}],"worktreePostCreate":"npm install","worktreeRoot":"/w","maxBusyAgents":5,"compareCommand":"npm test"}"#,
        )
        .unwrap();
        assert_eq!(file.compare_command, "npm test");
        assert_eq!(file.max_busy_agents, 5);
        assert!(file.snippets.is_empty());
        assert_eq!(file.worktree_post_create, "npm install");
        assert_eq!(file.worktree_root.as_deref(), Some("/w"));
    }

    #[test]
    fn parse_config_fills_missing_ask_keys_with_defaults() {
        let ask = parse_config(
            r#"{"presets":[{"name":"Shell"}],"ask":{"timeoutSecs":30,"model":"claude-haiku-5-5"}}"#,
        )
        .unwrap()
        .ask;
        assert_eq!(ask.timeout_secs, 30);
        assert!(ask.drop_api_key);
        assert_eq!(ask.model.as_deref(), Some("claude-haiku-5-5"));
    }

    #[test]
    fn parse_config_reads_snippets() {
        let file = parse_config(r#"{"presets":[{"name":"Shell"}],"snippets":[{"name":"review","text":"Review the diff"}]}"#).unwrap();
        assert_eq!((file.snippets[0].name.as_str(), file.snippets[0].text.as_str()), ("review", "Review the diff"));
    }
}
