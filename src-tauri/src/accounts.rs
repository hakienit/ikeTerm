//! Claude accounts, phase 1: ikeTerm runs and watches only the system account in ~/.claude.
//! Orca's profiles are listed read-only. Switching comes once Orca is no longer used (see HANDOFF).

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

/// The Claude Code config dir that ikeTerm runs and watches: the system account's ~/.claude.
/// ponytail: always the system account in phase 1, whatever `claudeAccounts` says. Phase 2 picks one per tab.
pub fn claude_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().home_dir().map_err(|e| e.to_string())?.join(".claude"))
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    /// "system", or "orca:<profile id>".
    id: String,
    /// "system" or "orca".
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

fn email_in(path: &Path) -> Option<String> {
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str::<ClaudeJson>(&text).ok()?.oauth_account?.email_address
}

/// The system account, then each Orca profile (a folder with a `home` dir under `orca_profiles`).
/// Only reads files: nothing is written, in ~/.claude or in Orca's folder. Tokens in the Keychain are not read.
fn list_accounts(home: &Path, orca_profiles: &Path) -> Vec<Account> {
    // The system account keeps `.claude.json` beside ~/.claude; a CLAUDE_CONFIG_DIR profile keeps it inside.
    let mut out = vec![Account {
        id: "system".into(),
        source: "system".into(),
        config_dir: home.join(".claude").display().to_string(),
        email: email_in(&home.join(".claude.json")),
        active: true,
    }];
    let mut profiles: Vec<PathBuf> = fs::read_dir(orca_profiles)
        .map(|d| d.flatten().map(|e| e.path()).filter(|p| p.join("home").is_dir()).collect())
        .unwrap_or_default();
    profiles.sort();
    for dir in profiles {
        let Some(id) = dir.file_name().and_then(|n| n.to_str()) else { continue };
        let config_dir = dir.join("home");
        out.push(Account {
            id: format!("orca:{id}"),
            source: "orca".into(),
            email: email_in(&config_dir.join(".claude.json")),
            config_dir: config_dir.display().to_string(),
            active: false,
        });
    }
    out
}

/// Accounts for the Settings page. Orca keeps its profiles in its app data folder.
#[tauri::command(async)]
pub fn claude_accounts(app: AppHandle) -> Result<Vec<Account>, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let orca = app.path().data_dir().map_err(|e| e.to_string())?.join("orca").join("claude-profiles");
    Ok(list_accounts(&home, &orca))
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
    fn lists_the_system_account_first_then_orca_profiles_and_writes_nothing() {
        let home = temp("home");
        let orca = temp("orca");
        fs::write(home.join(".claude.json"), r#"{"oauthAccount":{"emailAddress":"me@work.example"}}"#).unwrap();
        let profile = orca.join("p1").join("home");
        fs::create_dir_all(&profile).unwrap();
        fs::write(profile.join(".claude.json"), r#"{"oauthAccount":{"emailAddress":"me@side.example"},"other":1}"#).unwrap();
        fs::write(orca.join("selected-host"), "x").unwrap();
        fs::create_dir_all(orca.join("not-a-profile")).unwrap();
        let before = |p: &Path| (fs::read(p).unwrap(), fs::metadata(p).unwrap().modified().unwrap());
        let (a, b) = (before(&profile.join(".claude.json")), before(&orca.join("selected-host")));

        let got = list_accounts(&home, &orca);
        let short: Vec<(&str, &str, Option<&str>, bool)> = got.iter().map(|x| (x.id.as_str(), x.source.as_str(), x.email.as_deref(), x.active)).collect();
        assert_eq!(short, [("system", "system", Some("me@work.example"), true), ("orca:p1", "orca", Some("me@side.example"), false)]);
        assert_eq!(got[0].config_dir, home.join(".claude").display().to_string());
        assert_eq!(got[1].config_dir, profile.display().to_string());
        // Orca's files are only read.
        assert_eq!((before(&profile.join(".claude.json")), before(&orca.join("selected-host"))), (a, b));
        // No Orca folder and no system login: the system account is still listed.
        assert_eq!(list_accounts(&orca.join("none"), &orca.join("none")).len(), 1);
        fs::remove_dir_all(&home).unwrap();
        fs::remove_dir_all(&orca).unwrap();
    }
}
