use std::collections::BTreeMap;
use std::fs;
use std::io::ErrorKind;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use crate::lang::tr;

/// A tab type in the "+" menu. An empty `command` opens the default shell.
#[derive(Serialize, Deserialize)]
pub struct Preset {
    pub name: String,
    #[serde(default)]
    pub command: Vec<String>,
}

/// A saved prompt: typed into the active tab, or sent from the Quick actions panel.
#[derive(Serialize, Deserialize)]
pub struct Snippet {
    pub name: String,
    pub text: String,
    /// "send" submits it (queued while the agent works); "type" or missing types it and leaves Enter to you.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// A repo path: the action shows only for that repo's tabs. Missing: every repo.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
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
    /// Where worktrees are created, as `<root>/<repo>/<task>`. None means `~/iketerm/workspaces`.
    pub worktree_root: Option<String>,
    /// Shell command the compare table runs in each worktree, for example `npm test`. Empty runs nothing.
    pub compare_command: String,
    pub snippets: Vec<Snippet>,
    /// Run `claude` tabs in Claude Code's fullscreen renderer, which pins the input box to the bottom of the pane.
    pub claude_fullscreen: bool,
    /// Draw inline images (the inline image protocol and pasted pictures) in terminals. The page reads it; no Rust code path uses it.
    pub terminal_images: bool,
    /// What quitting does while the host runs sessions: `ask` (the default), `keep` them running in the background, or `stop` them all.
    pub quit_action: String,
    /// The host is registered to start when the user logs in (see `host::autostart`). Off unless the user turns it on.
    pub host_autostart: bool,
    /// Warn when more agents than this are busy at once. Never blocks.
    pub max_busy_agents: u32,
    /// Added to the end of every `claude` tab's command line, resumed ones too.
    pub claude_args: Vec<String>,
    /// Set in every `claude` tab's environment.
    pub claude_env: BTreeMap<String, String>,
    /// Run tabs with other Claude accounts. Off until the owner stops using Orca; phase 1 always uses ~/.claude.
    pub claude_accounts: bool,
    /// CLAUDE_CONFIG_DIR of the account claude tabs run with, while `claude_accounts` is on. None is the system account.
    pub claude_account: Option<String>,
    /// Jira site for monitors: host, flavor (cloud or server) and email. The token is in the keychain, never here.
    pub jira: Option<serde_json::Value>,
    /// Sentry server and organization for monitors. The token is in the keychain.
    pub sentry: Option<serde_json::Value>,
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
    #[serde(default = "default_true")]
    terminal_images: bool,
    #[serde(default)]
    quit_action: Option<String>,
    #[serde(default)]
    host_autostart: Option<bool>,
    #[serde(default)]
    claude_args: Vec<String>,
    #[serde(default)]
    claude_env: BTreeMap<String, String>,
    #[serde(default)]
    claude_accounts: bool,
    #[serde(default)]
    claude_account: Option<String>,
    #[serde(default)]
    jira: Option<serde_json::Value>,
    #[serde(default)]
    sentry: Option<serde_json::Value>,
}

/// Why `claude_env` cannot be used, or None. A name must be a shell variable name.
/// CLAUDE_CONFIG_DIR would move a tab's sessions and transcripts out of ~/.claude, where ikeTerm reads them.
fn env_problem(env: &BTreeMap<String, String>) -> Option<String> {
    let valid = |k: &str| k.chars().next().is_some_and(|c| c == '_' || c.is_ascii_alphabetic()) && k.chars().all(|c| c == '_' || c.is_ascii_alphanumeric());
    env.keys().find_map(|k| match k.as_str() {
        "CLAUDE_CONFIG_DIR" => Some(tr("claudeEnv: CLAUDE_CONFIG_DIR chưa được hỗ trợ", "claudeEnv: CLAUDE_CONFIG_DIR is not supported yet")),
        k if !valid(k) => Some(tr(format!("claudeEnv: tên biến không hợp lệ: {k}"), format!("claudeEnv: invalid variable name: {k}"))),
        _ => None,
    })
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
    if let Some(problem) = env_problem(&file.claude_env) {
        return Err(problem);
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
        terminal_images: true,
        quit_action: None,
        host_autostart: None,
        claude_args: vec![],
        claude_env: BTreeMap::new(),
        claude_accounts: false,
        claude_account: None,
        jira: None,
        sentry: None,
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

/// The workspace folder when config.json sets none: visible in Finder like Orca's `~/orca/workspaces`.
/// A debug build (`tauri dev`) gets its own, as it does for its data.
fn default_root(home: &std::path::Path) -> std::path::PathBuf {
    home.join(if cfg!(debug_assertions) { "iketerm-dev" } else { "iketerm" }).join("workspaces")
}

/// Directory that holds `<repo>/<task>` worktrees.
pub fn worktree_root(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    match read_config(app)?.worktree_root {
        Some(root) if !root.is_empty() => Ok(root.into()),
        _ => Ok(default_root(&app.path().home_dir().map_err(|e| e.to_string())?)),
    }
}

/// The host is registered to start at login.
pub fn host_autostart(app: &AppHandle) -> bool {
    read_config(app).ok().and_then(|f| f.host_autostart).unwrap_or(false)
}

/// What quitting does while the host runs sessions: `keep`, `stop`, or (anything else, the default) `ask`.
pub fn quit_action(app: &AppHandle) -> String {
    read_config(app).ok().and_then(|f| f.quit_action).unwrap_or_else(|| "ask".into())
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
        terminal_images: file.terminal_images,
        quit_action: file.quit_action.unwrap_or_else(|| "ask".into()),
        host_autostart: file.host_autostart.unwrap_or(false),
        claude_args: file.claude_args,
        claude_env: file.claude_env,
        claude_accounts: file.claude_accounts,
        claude_account: file.claude_account,
        jira: file.jira,
        sentry: file.sentry,
        error,
    }
}

/// `text` (config.json, or None when there is none) with the top-level keys of `patch` replaced.
/// Keys the patch does not name stay as they are, unknown ones too. Fails rather than write a file the app could not load.
fn merge_config(text: Option<&str>, patch: serde_json::Map<String, serde_json::Value>) -> Result<String, String> {
    let mut obj: serde_json::Map<String, serde_json::Value> = match text {
        // A file that is not valid JSON is the user's to fix: overwriting it would lose what they wrote.
        Some(text) => serde_json::from_str(text).map_err(|e| tr(format!("config.json không đọc được, sửa tay trước: {e}"), format!("config.json cannot be read, fix it by hand first: {e}")))?,
        None => serde_json::Map::new(),
    };
    obj.extend(patch);
    if !obj.contains_key("presets") {
        obj.insert("presets".into(), serde_json::to_value(default_presets()).map_err(|e| e.to_string())?);
    }
    let out = serde_json::to_string_pretty(&obj).map_err(|e| e.to_string())?;
    parse_config(&out)?;
    Ok(out)
}

/// Saves the Settings screen into config.json and returns the config as the app now loads it.
/// The registration to make for a save: only when the switch changed. The Settings page sends every field on each save, and the system
/// (a process, a console window, a refusal) is not asked again for a value it already has.
fn autostart_to_apply(saved: bool, asked: Option<bool>) -> Option<bool> {
    asked.filter(|on| *on != saved)
}

#[tauri::command]
pub fn save_config(app: AppHandle, patch: serde_json::Map<String, serde_json::Value>) -> Result<LoadedConfig, String> {
    // The registration first: when the system refuses it, nothing is saved, and the switch does not claim what is not so.
    if let Some(on) = autostart_to_apply(host_autostart(&app), patch.get("hostAutostart").and_then(|v| v.as_bool())) {
        let (dir, exe) = (crate::state::data_dir(&app)?, std::env::current_exe().map_err(|e| e.to_string())?);
        if on { crate::host::autostart::enable(&exe, &dir) } else { crate::host::autostart::disable() }.map_err(|e| tr(format!("không đăng ký được việc tự chạy host: {e}"), format!("could not register the host to start at login: {e}")))?;
    }
    let file = crate::state::data_dir(&app)?.join("config.json");
    let text = match fs::read_to_string(&file) {
        Ok(text) => Some(text),
        Err(e) if e.kind() == ErrorKind::NotFound => None,
        Err(e) => return Err(e.to_string()),
    };
    crate::state::write_atomic(&file, &merge_config(text.as_deref(), patch)?)?;
    Ok(load_config(app))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_workspace_folder_is_visible_and_kept_apart_for_debug_builds() {
        let home = std::path::Path::new("/Users/me");
        // Tests build with debug assertions, like `tauri dev`.
        assert_eq!(default_root(home), home.join("iketerm-dev").join("workspaces"));
    }

    #[test]
    fn snippets_keep_quick_action_fields_and_old_ones_still_read() {
        let file = parse_config(r#"{"presets":[{"name":"Shell"}],"snippets":[{"name":"Hi","text":"hi"},{"name":"Test","text":"run tests","mode":"send","icon":"🧪","scope":"/r/app"}]}"#).unwrap();
        assert!(file.snippets[0].mode.is_none());
        assert_eq!(file.snippets[1].mode.as_deref(), Some("send"));
        assert_eq!(file.snippets[1].scope.as_deref(), Some("/r/app"));
        // an old snippet is written back without the new keys
        assert_eq!(serde_json::to_string(&file.snippets[0]).unwrap(), r#"{"name":"Hi","text":"hi"}"#);
    }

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
    fn the_login_registration_is_asked_of_the_system_only_when_the_switch_changes() {
        assert_eq!(autostart_to_apply(false, Some(true)), Some(true));
        assert_eq!(autostart_to_apply(true, Some(false)), Some(false));
        assert_eq!(autostart_to_apply(true, Some(true)), None, "a save that leaves it on does not register again");
        assert_eq!(autostart_to_apply(false, Some(false)), None);
        assert_eq!(autostart_to_apply(false, None), None, "a save without the field leaves it");
    }

    #[test]
    fn the_host_autostart_setting_is_off_until_the_file_says_so() {
        assert_eq!(parse_config(r#"{"presets":[{"name":"Shell"}]}"#).unwrap().host_autostart, None);
        assert_eq!(parse_config(r#"{"presets":[{"name":"Shell"}],"hostAutostart":true}"#).unwrap().host_autostart, Some(true));
        let patch = serde_json::json!({"hostAutostart": true}).as_object().unwrap().clone();
        let out = merge_config(Some(r#"{"presets":[{"name":"Shell"}],"quitAction":"keep"}"#), patch).unwrap();
        assert_eq!(parse_config(&out).unwrap().host_autostart, Some(true), "saved with the rest of the file");
    }

    #[test]
    fn merge_config_keeps_other_keys_and_refuses_bad_input() {
        let patch = |v: serde_json::Value| v.as_object().unwrap().clone();
        let out = merge_config(Some(r#"{"presets":[{"name":"Shell"}],"ask":{"model":"m"},"mine":1}"#), patch(serde_json::json!({"compareCommand":"npm test"}))).unwrap();
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["compareCommand"], "npm test");
        assert_eq!(v["ask"]["model"], "m", "a key the form does not show stays");
        assert_eq!(v["mine"], 1, "an unknown key stays");
        let fresh = merge_config(None, patch(serde_json::json!({"compareCommand":"npm test"}))).unwrap();
        assert_eq!(parse_config(&fresh).unwrap().presets.len(), 2, "no file yet: default presets are written");
        assert!(merge_config(Some("{not json"), patch(serde_json::json!({}))).is_err(), "a broken file is not overwritten");
        assert!(merge_config(None, patch(serde_json::json!({"presets":[]}))).is_err(), "an empty preset list is refused");
    }

    #[test]
    fn parse_config_reads_claude_args_and_env_and_refuses_bad_names() {
        let file = parse_config(r#"{"presets":[{"name":"Shell"}],"claudeArgs":["--model","m"],"claudeEnv":{"FOO":"1"}}"#).unwrap();
        assert_eq!((file.claude_args.len(), file.claude_env["FOO"].as_str()), (2, "1"));
        assert!(parse_config(r#"{"presets":[{"name":"Shell"}],"claudeEnv":{"1BAD":"x"}}"#).is_err());
        // ikeTerm watches ~/.claude, so a tab must not move Claude Code's data elsewhere.
        assert!(parse_config(r#"{"presets":[{"name":"Shell"}],"claudeEnv":{"CLAUDE_CONFIG_DIR":"/x"}}"#).is_err());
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
    fn terminal_images_is_on_unless_config_turns_it_off_and_a_wrong_type_is_an_error() {
        assert!(default_config().terminal_images);
        assert!(parse_config(r#"{"presets":[{"name":"Shell"}]}"#).unwrap().terminal_images);
        assert!(parse_config(r#"{"presets":[{"name":"Shell"}],"terminalImages":true}"#).unwrap().terminal_images);
        assert!(!parse_config(r#"{"presets":[{"name":"Shell"}],"terminalImages":false}"#).unwrap().terminal_images);
        // the page's patch is merged into the file as a plain top-level key
        let patch = serde_json::json!({ "terminalImages": false });
        let merged = merge_config(Some(r#"{"presets":[{"name":"Shell"}]}"#), patch.as_object().cloned().unwrap_or_default()).unwrap();
        assert!(!parse_config(&merged).unwrap().terminal_images);
        assert!(parse_config(r#"{"presets":[{"name":"Shell"}],"terminalImages":"yes"}"#).is_err());
    }

    #[test]
    fn parse_config_reads_snippets() {
        let file = parse_config(r#"{"presets":[{"name":"Shell"}],"snippets":[{"name":"review","text":"Review the diff"}]}"#).unwrap();
        assert_eq!((file.snippets[0].name.as_str(), file.snippets[0].text.as_str()), ("review", "Review the diff"));
    }
}
