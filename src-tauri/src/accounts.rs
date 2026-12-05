//! Claude accounts, phase 1: ikeTerm runs and watches only the system account in ~/.claude.
//! Accounts shown in Settings: the system account and the profiles ikeTerm keeps. Nothing from Orca is listed.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
#[cfg(feature = "gui")]
use tauri::{AppHandle, Manager};

/// Claude Code config dirs ikeTerm reads: the system account's ~/.claude, then each profile saved in
/// `<profiles>/<id>/home`. A tab runs with one of them; status, transcripts and usage are looked up in all.
pub(crate) fn config_dirs(home: &Path, profiles: &Path) -> Vec<PathBuf> {
    std::iter::once(home.join(".claude")).chain(profile_homes(profiles).into_iter().map(|(_, h)| h)).collect()
}

/// The CLAUDE_CONFIG_DIR a tab asked for, checked against the known config dirs (`dirs[0]` is the system one,
/// which needs no variable). Anything else is refused, so the page cannot point a tab at an arbitrary folder.
pub fn allowed_config_dir(dirs: &[PathBuf], requested: &str) -> Result<Option<PathBuf>, String> {
    let requested = Path::new(requested);
    match dirs.iter().position(|d| d == requested) {
        Some(0) => Ok(None),
        Some(i) => Ok(Some(dirs[i].clone())),
        None => Err(crate::lang::tr("Không có tài khoản Claude này trong ikeTerm.", "ikeTerm has no such Claude account.")),
    }
}

/// What a profile shares with the system account through a symlink, as Orca does: transcripts (so a session
/// resumes after switching accounts), history, settings folders and instructions. Sessions, settings.json and
/// `.claude.json` (the login) stay the account's own.
const SHARED: &[&str] = &[
    "projects", "history.jsonl", "file-history", "agents", "hooks", "skills", "plugins", "plans", "todos", "tasks",
    "transcripts", "shell-snapshots", "session-env", "paste-cache", "CLAUDE.md",
];

/// Creates `<profiles>/<id>/home` for a new account to sign in to: links to what the system account shares,
/// and a copy of its settings.json. Its token goes to its own Keychain item (named after this folder),
/// so the accounts already signed in are not touched. Nothing in `system` is changed.
fn new_profile(profiles: &Path, id: &str, system: &Path) -> Result<PathBuf, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(format!("invalid profile id: {id}"));
    }
    let dir = profiles.join(id);
    if dir.exists() {
        return Err(format!("profile {id} already exists"));
    }
    let home = dir.join("home");
    fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    for name in SHARED {
        let target = system.join(name);
        if fs::symlink_metadata(&target).is_ok() {
            link(&target, &home.join(name))?;
        }
    }
    if system.join("settings.json").is_file() {
        fs::copy(system.join("settings.json"), home.join("settings.json")).map_err(|e| e.to_string())?;
    }
    fs::write(dir.join("profile.json"), r#"{"source":"iketerm"}"#).map_err(|e| e.to_string())?;
    Ok(home)
}

#[cfg(unix)]
fn link(target: &Path, at: &Path) -> Result<(), String> {
    std::os::unix::fs::symlink(target, at).map_err(|e| e.to_string())
}

// ponytail: Windows symlinks need Developer Mode; profiles there share nothing until that is handled.
#[cfg(not(unix))]
fn link(_target: &Path, _at: &Path) -> Result<(), String> {
    Ok(())
}

/// Each account's transcript folder once: a profile's `projects` links to the system one.
pub(crate) fn projects_of(dirs: &[PathBuf]) -> Vec<PathBuf> {
    let mut seen = std::collections::HashSet::new();
    dirs.iter().map(|d| d.join("projects")).filter(|p| seen.insert(fs::canonicalize(p).unwrap_or_else(|_| p.clone()))).collect()
}

#[cfg(feature = "gui")]
pub fn projects_dirs(app: &AppHandle) -> Result<Vec<PathBuf>, String> {
    Ok(projects_of(&claude_dirs(app)?))
}

/// The config dir a new `claude` tab runs with: the chosen account while multiple accounts are on, else the system one.
/// A chosen account that is gone is an error, so a tab never runs with another account without saying so.
pub fn launch_config_dir(is_claude: bool, enabled: bool, chosen: Option<&str>, dirs: &[PathBuf]) -> Result<Option<PathBuf>, String> {
    match (is_claude && enabled, chosen) {
        (true, Some(dir)) => allowed_config_dir(dirs, dir),
        _ => Ok(None),
    }
}

#[cfg(feature = "gui")]
/// "ikeTerm Dev": the build for working on ikeTerm itself, which only uses the system account.
pub fn is_dev_app(app: &AppHandle) -> bool {
    app.config().identifier.ends_with(".dev")
}

#[cfg(feature = "gui")]
/// Adds an empty account. The page then opens a tab that runs `claude auth login --claudeai` in it.
#[tauri::command(async)]
pub fn account_add(app: AppHandle) -> Result<String, String> {
    if is_dev_app(&app) {
        return Err(crate::lang::tr("Bản Dev chỉ dùng tài khoản hệ thống.", "The Dev app only uses the system account."));
    }
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let system = app.path().home_dir().map_err(|e| e.to_string())?.join(".claude");
    Ok(new_profile(&profiles_dir(&app)?, &format!("{nanos:x}"), &system)?.display().to_string())
}

#[cfg(feature = "gui")]
/// Where ikeTerm keeps copied Claude profiles: `~/.iketerm/claude-profiles` (`~/.iketerm-dev/…` for a debug build).
pub fn profiles_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(crate::state::data_dir(app)?.join("claude-profiles"))
}

#[cfg(feature = "gui")]
pub fn claude_dirs(app: &AppHandle) -> Result<Vec<PathBuf>, String> {
    Ok(config_dirs(&app.path().home_dir().map_err(|e| e.to_string())?, &profiles_dir(app)?))
}

#[cfg(feature = "gui")]
/// Transcript folders of every account: `<config dir>/projects/<project>`.
pub fn all_project_dirs(app: &AppHandle) -> Result<Vec<PathBuf>, String> {
    Ok(projects_dirs(app)?.iter().flat_map(|p| crate::agents::project_dirs(p)).collect())
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    /// "system" or "iketerm:<profile id>".
    id: String,
    /// "system" or "iketerm" (saved in ~/.iketerm/claude-profiles).
    source: String,
    /// What CLAUDE_CONFIG_DIR would be for this account.
    config_dir: String,
    /// The signed-in email, from `.claude.json`. None when not signed in or unreadable.
    email: Option<String>,
    /// The account ikeTerm uses now.
    active: bool,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct ClaudeJson {
    oauth_account: Option<OauthAccount>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct OauthAccount {
    email_address: Option<String>,
}

pub fn email_in(path: &Path) -> Option<String> {
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str::<ClaudeJson>(&text).ok()?.oauth_account?.email_address
}

/// Folders with a `home` dir under `root`, sorted, as (id, config dir).
fn profile_homes(root: &Path) -> Vec<(String, PathBuf)> {
    let mut out: Vec<(String, PathBuf)> = fs::read_dir(root)
        .map(|d| d.flatten().filter_map(|e| Some((e.file_name().to_str()?.to_string(), e.path().join("home")))).filter(|(_, h)| h.is_dir()).collect())
        .unwrap_or_default();
    out.sort();
    out
}

/// The system account, then ikeTerm's saved profiles. Only reads files: nothing is written, and tokens in the Keychain are not read.
fn list_accounts(home: &Path, saved: &Path) -> Vec<Account> {
    // The system account keeps `.claude.json` beside ~/.claude; a CLAUDE_CONFIG_DIR profile keeps it inside.
    let mut out = vec![Account {
        id: "system".into(),
        source: "system".into(),
        config_dir: home.join(".claude").display().to_string(),
        email: email_in(&home.join(".claude.json")),
        active: true,
    }];
    for (id, config_dir) in profile_homes(saved) {
        out.push(Account {
            id: format!("iketerm:{id}"),
            source: "iketerm".into(),
            email: email_in(&config_dir.join(".claude.json")),
            config_dir: config_dir.display().to_string(),
            active: false,
        });
    }
    out
}

#[cfg(feature = "gui")]
/// Accounts for the Settings page.
#[tauri::command(async)]
pub fn claude_accounts(app: AppHandle) -> Result<Vec<Account>, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    Ok(list_accounts(&home, &profiles_dir(&app)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("iketerm-accounts-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_new_profile_shares_the_system_folders_like_orca_and_keeps_its_own_login() {
        let home = temp("new-home");
        let profiles = temp("new-profiles");
        let system = home.join(".claude");
        fs::create_dir_all(system.join("projects")).unwrap();
        fs::create_dir_all(system.join("sessions")).unwrap();
        fs::write(system.join("settings.json"), r#"{"hooks":{}}"#).unwrap();
        fs::write(system.join("CLAUDE.md"), "rules").unwrap();
        let dir = new_profile(&profiles, "p9", &system).unwrap();
        assert_eq!(dir, profiles.join("p9").join("home"));
        // Transcripts are shared, so a session resumes after switching accounts.
        #[cfg(unix)]
        {
            assert_eq!(fs::read_link(dir.join("projects")).unwrap(), system.join("projects"));
            assert_eq!(fs::read_link(dir.join("CLAUDE.md")).unwrap(), system.join("CLAUDE.md"));
        }
        #[cfg(not(unix))]
        {
            assert!(!dir.join("projects").exists(), "Windows: symlinks need dev mode, not created");
            assert!(!dir.join("CLAUDE.md").exists());
        }
        // The account's own files: settings copied, no sessions link, no login copied.
        assert!(fs::symlink_metadata(dir.join("settings.json")).unwrap().is_file());
        assert_eq!(fs::read_to_string(dir.join("settings.json")).unwrap(), r#"{"hooks":{}}"#);
        assert!(!dir.join("sessions").exists() && !dir.join(".claude.json").exists());
        assert!(!dir.join("plugins").exists(), "a folder the system account lacks is not linked");
        assert!(new_profile(&profiles, "p9", &system).is_err(), "an existing profile is never reused");
        assert!(new_profile(&profiles, "../x", &system).is_err() && new_profile(&profiles, "", &system).is_err());
        assert_eq!(fs::read_to_string(system.join("settings.json")).unwrap(), r#"{"hooks":{}}"#, "the system account is left as it was");
        let got = list_accounts(&home, &profiles);
        assert_eq!(got.iter().map(|a| (a.id.as_str(), a.source.as_str(), a.email.is_none())).collect::<Vec<_>>(), [("system", "system", true), ("iketerm:p9", "iketerm", true)]);
        fs::remove_dir_all(&home).unwrap();
        fs::remove_dir_all(&profiles).unwrap();
    }

    #[test]
    fn shared_transcript_folders_are_listed_once() {
        let home = temp("share-home");
        let profiles = temp("share-profiles");
        fs::create_dir_all(home.join(".claude").join("projects").join("-w-app")).unwrap();
        new_profile(&profiles, "p1", &home.join(".claude")).unwrap();
        fs::create_dir_all(profiles.join("p1").join("home").join("sessions")).unwrap();
        let dirs = config_dirs(&home, &profiles);
        assert_eq!(dirs.len(), 2);
        #[cfg(unix)]
        assert_eq!(projects_of(&dirs).len(), 1, "the profile's projects link is the system folder");
        #[cfg(not(unix))]
        assert_eq!(projects_of(&dirs).len(), 2, "Windows: symlinks don't work, each account has its own path");
        fs::remove_dir_all(&home).unwrap();
        fs::remove_dir_all(&profiles).unwrap();
    }

    #[test]
    fn a_claude_tab_runs_with_the_chosen_account_only_when_accounts_are_on() {
        let dirs = [PathBuf::from("/h/.claude"), PathBuf::from("/p/a/home")];
        let chosen = Some("/p/a/home");
        assert_eq!(launch_config_dir(true, true, chosen, &dirs), Ok(Some(PathBuf::from("/p/a/home"))));
        assert_eq!(launch_config_dir(true, false, chosen, &dirs), Ok(None), "switch off: the system account");
        assert_eq!(launch_config_dir(false, true, chosen, &dirs), Ok(None), "not a claude tab");
        assert_eq!(launch_config_dir(true, true, None, &dirs), Ok(None));
        assert!(launch_config_dir(true, true, Some("/gone"), &dirs).is_err(), "a removed account is not silently swapped");
    }

    #[test]
    fn a_tab_may_only_ask_for_a_saved_profile() {
        let dirs = [PathBuf::from("/h/.claude"), PathBuf::from("/p/a/home")];
        assert_eq!(allowed_config_dir(&dirs, "/p/a/home"), Ok(Some(PathBuf::from("/p/a/home"))));
        assert_eq!(allowed_config_dir(&dirs, "/h/.claude"), Ok(None), "the system account needs no variable");
        assert!(allowed_config_dir(&dirs, "/elsewhere").is_err());
    }

    #[test]
    fn config_dirs_are_the_system_one_then_each_saved_profile() {
        let home = temp("dirs-home");
        let profiles = temp("dirs-profiles");
        fs::create_dir_all(profiles.join("b").join("home")).unwrap();
        fs::create_dir_all(profiles.join("a").join("home")).unwrap();
        fs::create_dir_all(profiles.join("no-home")).unwrap();
        fs::write(profiles.join("stray.json"), "{}").unwrap();
        assert_eq!(config_dirs(&home, &profiles), [home.join(".claude"), profiles.join("a").join("home"), profiles.join("b").join("home")]);
        assert_eq!(config_dirs(&home, &profiles.join("missing")), [home.join(".claude")]);
        fs::remove_dir_all(&home).unwrap();
        fs::remove_dir_all(&profiles).unwrap();
    }

    #[test]
    fn lists_the_system_account_first_and_never_orcas_profiles() {
        let home = temp("list-home");
        let orca = temp("list-orca");
        fs::write(home.join(".claude.json"), r#"{"oauthAccount":{"emailAddress":"me@work.example"}}"#).unwrap();
        // An Orca profile sits in its own folder; it is never listed or read.
        let orca_profile = orca.join("p1").join("home");
        fs::create_dir_all(&orca_profile).unwrap();
        fs::write(orca_profile.join(".claude.json"), r#"{"oauthAccount":{"emailAddress":"me@side.example"}}"#).unwrap();
        let saved = home.join("saved");
        fs::create_dir_all(saved.join("s1").join("home")).unwrap();
        fs::write(saved.join("s1").join("home").join(".claude.json"), r#"{"oauthAccount":{"emailAddress":"me@ike.example"}}"#).unwrap();
        let got = list_accounts(&home, &saved);
        let short: Vec<(&str, &str, Option<&str>, bool)> = got.iter().map(|x| (x.id.as_str(), x.source.as_str(), x.email.as_deref(), x.active)).collect();
        assert_eq!(short, [("system", "system", Some("me@work.example"), true), ("iketerm:s1", "iketerm", Some("me@ike.example"), false)]);
        assert!(got.iter().all(|a| !a.config_dir.contains("orca")));
        assert_eq!(list_accounts(&orca.join("none"), &orca.join("none")).len(), 1);
        fs::remove_dir_all(&home).unwrap();
        fs::remove_dir_all(&orca).unwrap();
    }
}
