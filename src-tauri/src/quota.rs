//! Quota of each Claude account, for the top bar and the Accounts settings. Read only, and safe with
//! refresh tokens: it reads the access token and never refreshes, writes or prints anything.
//! When the access token has expired, it says so and waits for Claude Code to refresh it.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use std::process::Command;

use serde::Serialize;

/// `cedar_ember=1` adds the reset bank (Claude Code /usage reads it the same way); the windows stay in the response.
const USAGE_URL: &str = "https://api.anthropic.com/api/oauth/usage?cedar_ember=1";
const CACHE_FOR: Duration = Duration::from_secs(2 * 60);
const USER_AGENT: &str = concat!("ikeTerm/", env!("CARGO_PKG_VERSION"));

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    /// Share of the window already used, 0 to 100.
    pub used_percent: f64,
    /// When the window resets, as the server sent it (RFC 3339).
    pub resets_at: Option<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Quota {
    pub five_hour: Option<Window>,
    pub seven_day: Option<Window>,
    /// Weekly limits scoped to one model (Fable on plans that have it), named by the model.
    pub scoped: Vec<ScopedWindow>,
    /// Reset bank: grants that can reset the limits, with uses left. Empty when the account has none.
    pub resets: Vec<ResetGrant>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ResetGrant {
    pub label: Option<String>,
    pub left: u64,
    pub total: u64,
    /// When the unused resets expire (RFC 3339).
    pub ends_at: Option<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScopedWindow {
    pub name: String,
    pub window: Window,
}

/// `status` is "ok", "expired" (wait for Claude Code to refresh), "unreadable" (no token or Keychain refused) or "error".
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AccountQuota {
    pub config_dir: String,
    pub status: String,
    pub quota: Option<Quota>,
}

fn window(v: &serde_json::Value) -> Option<Window> {
    let used = v["utilization"].as_f64()?;
    Some(Window { used_percent: used.clamp(0.0, 100.0), resets_at: v["resets_at"].as_str().map(String::from) })
}

/// A `weekly_scoped` entry of `limits`: the model's display name and its window.
fn scoped(v: &serde_json::Value) -> Option<ScopedWindow> {
    if v["kind"] != "weekly_scoped" {
        return None;
    }
    let name = v["scope"]["model"]["display_name"].as_str()?.to_string();
    let used = v["percent"].as_f64()?;
    Some(ScopedWindow { name, window: Window { used_percent: used.clamp(0.0, 100.0), resets_at: v["resets_at"].as_str().map(String::from) } })
}

/// A grant of `cedar_ember.grants`; one without `resets_left` is skipped.
fn reset_grant(v: &serde_json::Value) -> Option<ResetGrant> {
    let left = v["resets_left"].as_u64()?;
    Some(ResetGrant {
        label: v["label"].as_str().map(String::from),
        left,
        total: v["resets_total"].as_u64().unwrap_or(left),
        ends_at: v["ends_at"].as_str().map(String::from),
    })
}

/// The usage response: `five_hour` and `seven_day` windows, plus per-model weekly limits from `limits`.
/// Missing or odd fields give None or are skipped, never a panic.
pub fn parse_usage(text: &str) -> Option<Quota> {
    let v: serde_json::Value = serde_json::from_str(text).ok()?;
    let scoped = v["limits"].as_array().map_or(vec![], |l| l.iter().filter_map(scoped).collect());
    let resets = v["cedar_ember"]["grants"].as_array().map_or(vec![], |g| g.iter().filter_map(reset_grant).collect());
    Some(Quota { five_hour: window(&v["five_hour"]), seven_day: window(&v["seven_day"]), scoped, resets })
}

/// The Keychain item name Claude Code uses: the plain name for ~/.claude, else a suffix from the config dir path.
pub fn keychain_service(config_dir: &str, home: &str) -> String {
    use sha2::{Digest, Sha256};
    if config_dir == format!("{home}/.claude") {
        return "Claude Code-credentials".into();
    }
    let hash = Sha256::digest(config_dir.as_bytes());
    let hex: String = hash.iter().take(4).map(|b| format!("{b:02x}")).collect();
    format!("Claude Code-credentials-{hex}")
}

#[derive(Debug, PartialEq)]
pub enum Token {
    Ok(String),
    Expired,
    Unreadable,
}

/// The access token from the credentials JSON, checked against `now_ms`. The refresh token is never read.
pub fn access_token(json: &str, now_ms: u64) -> Token {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(json) else { return Token::Unreadable };
    let oauth = &v["claudeAiOauth"];
    let (Some(token), Some(expires)) = (oauth["accessToken"].as_str(), oauth["expiresAt"].as_u64()) else { return Token::Unreadable };
    if token.is_empty() {
        return Token::Unreadable;
    }
    if expires <= now_ms {
        Token::Expired
    } else {
        Token::Ok(token.to_string())
    }
}

/// Cache per config dir, so the usage endpoint is asked at most once per window of `CACHE_FOR`.
/// A refresh skips the cache, but only once per `CACHE_FOR` too, so the button cannot flood the endpoint.
#[derive(Default)]
pub struct QuotaCache {
    entries: Mutex<HashMap<String, (Instant, AccountQuota)>>,
    refreshed: Mutex<Option<Instant>>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Quotas {
    pub accounts: Vec<AccountQuota>,
    /// Seconds until the refresh button may be used again; 0 when it may be used now.
    pub refresh_in_secs: u64,
    /// Age of the oldest cached quota returned, so the panel can say when it was read.
    pub age_secs: u64,
}

impl QuotaCache {
    pub fn get_or_fetch(&self, config_dir: &str, fetch: impl FnOnce() -> AccountQuota) -> AccountQuota {
        let mut map = self.entries.lock().unwrap();
        if let Some((_, hit)) = map.get(config_dir).filter(|(at, _)| at.elapsed() < CACHE_FOR) {
            return hit.clone();
        }
        let fresh = fetch();
        map.insert(config_dir.to_string(), (Instant::now(), fresh.clone()));
        fresh
    }

    /// Seconds left before another refresh is allowed.
    fn refresh_wait(&self) -> u64 {
        self.refreshed.lock().unwrap().map_or(0, |at| CACHE_FOR.saturating_sub(at.elapsed()).as_secs())
    }

    /// Quota of each dir. With `refresh`, and when allowed, every dir is fetched again and the wait restarts.
    pub fn all(&self, dirs: &[String], refresh: bool, fetch: impl Fn(&str) -> AccountQuota) -> Quotas {
        if refresh && self.refresh_wait() == 0 {
            *self.refreshed.lock().unwrap() = Some(Instant::now());
            let mut map = self.entries.lock().unwrap();
            for d in dirs {
                map.remove(d);
            }
        }
        let accounts = dirs.iter().map(|d| self.get_or_fetch(d, || fetch(d))).collect();
        let map = self.entries.lock().unwrap();
        let age_secs = dirs.iter().filter_map(|d| map.get(d)).map(|(at, _)| at.elapsed().as_secs()).max().unwrap_or(0);
        Quotas { accounts, refresh_in_secs: self.refresh_wait(), age_secs }
    }
}

/// What sends the usage request. It reads what to send on stdin.
fn request_command() -> Result<Command, String> {
    let mut cmd = crate::git::hardened::own_program("curl")?;
    cmd.args(["-K", "-"]).stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    Ok(cmd)
}

/// One usage request. The token goes in on stdin (curl config), not on the command line, so `ps` does not show it.
pub fn fetch_usage(token: &str) -> Result<Quota, String> {
    use std::io::Write;
    let config = format!(
        "url = \"{USAGE_URL}\"\nheader = \"Authorization: Bearer {token}\"\nheader = \"anthropic-beta: oauth-2025-04-20\"\nheader = \"User-Agent: {USER_AGENT}\"\nmax-time = 10\nsilent\nshow-error\n"
    );
    let mut child = request_command()?.spawn().map_err(|e| e.to_string())?;
    child.stdin.take().ok_or("no stdin")?.write_all(config.as_bytes()).map_err(|e| e.to_string())?;
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err("request failed".into());
    }
    parse_usage(&String::from_utf8_lossy(&out.stdout)).ok_or_else(|| "unexpected response".into())
}

/// What `security` reads from the login keychain for this account's credentials. macOS only; empty elsewhere.
fn credentials_json(config_dir: &str, home: &str) -> Option<String> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let user = std::env::var("USER").ok()?;
    let out = crate::keychain::tool().args(["find-generic-password", "-a", &user, "-s", &keychain_service(config_dir, home), "-w"]).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Quota of one account, read only. Never refreshes a token and never logs or returns one.
pub fn account_quota(config_dir: &str, home: &str, now_ms: u64) -> AccountQuota {
    let status_only = |status: &str| AccountQuota { config_dir: config_dir.to_string(), status: status.into(), quota: None };
    let Some(json) = credentials_json(config_dir, home) else { return status_only("unreadable") };
    match access_token(&json, now_ms) {
        Token::Unreadable => status_only("unreadable"),
        Token::Expired => status_only("expired"),
        Token::Ok(token) => match fetch_usage(&token) {
            Ok(quota) => AccountQuota { config_dir: config_dir.to_string(), status: "ok".into(), quota: Some(quota) },
            Err(_) => status_only("error"),
        },
    }
}

/// Quota of every account ikeTerm knows, from the cache when it is fresh.
#[tauri::command(async)]
pub fn account_quotas(app: tauri::AppHandle, cache: tauri::State<QuotaCache>, refresh: bool) -> Result<Quotas, String> {
    use tauri::Manager;
    let home = app.path().home_dir().map_err(|e| e.to_string())?.display().to_string();
    let now_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
    let dirs: Vec<String> = crate::accounts::claude_dirs(&app)?.iter().map(|d| d.display().to_string()).collect();
    Ok(cache.all(&dirs, refresh, |dir| account_quota(dir, &home, now_ms)))
}

#[cfg(test)]
mod tests {
    use super::*;

    const CREDS: &str = r#"{"claudeAiOauth":{"accessToken":"AT","refreshToken":"RT","expiresAt":2000}}"#;

    #[test]
    fn usage_response_gives_both_windows_and_tolerates_missing_ones() {
        let q = parse_usage(r#"{"five_hour":{"utilization":16.0,"resets_at":"2026-11-16T17:30:00Z"},"seven_day":{"utilization":87}}"#).unwrap();
        assert_eq!(q.five_hour, Some(Window { used_percent: 16.0, resets_at: Some("2026-11-16T17:30:00Z".into()) }));
        assert_eq!(q.seven_day, Some(Window { used_percent: 87.0, resets_at: None }));
        let only = parse_usage(r#"{"seven_day":{"utilization":"x"}}"#).unwrap();
        assert_eq!((only.five_hour, only.seven_day), (None, None));
        assert!(parse_usage("not json").is_none());
        assert_eq!(parse_usage(r#"{"five_hour":{"utilization":250}}"#).unwrap().five_hour.unwrap().used_percent, 100.0);
    }

    #[test]
    fn model_scoped_weekly_limits_are_read_from_limits() {
        let q = parse_usage(r#"{"limits":[
            {"kind":"session","percent":39,"scope":null},
            {"kind":"weekly_scoped","percent":30,"resets_at":"2026-11-22T23:00:00Z","scope":{"model":{"id":null,"display_name":"Fable"}}},
            {"kind":"weekly_scoped","percent":"x","scope":{"model":{"display_name":"Odd"}}}
        ]}"#).unwrap();
        assert_eq!(q.scoped, vec![ScopedWindow { name: "Fable".into(), window: Window { used_percent: 30.0, resets_at: Some("2026-11-22T23:00:00Z".into()) } }]);
        assert!(parse_usage("{}").unwrap().scoped.is_empty());
    }

    #[test]
    fn reset_bank_grants_are_read_from_cedar_ember() {
        let q = parse_usage(r#"{"cedar_ember":{"eligible":true,"grants":[
            {"id":"g1","label":"Weekly reset","resets_total":3,"resets_left":2,"ends_at":"2026-12-01T00:00:00Z"},
            {"id":"g2","resets_left":"x"}
        ]}}"#).unwrap();
        assert_eq!(q.resets, vec![ResetGrant { label: Some("Weekly reset".into()), left: 2, total: 3, ends_at: Some("2026-12-01T00:00:00Z".into()) }]);
        assert!(parse_usage(r#"{"cedar_ember":{"eligible":false,"grants":[]}}"#).unwrap().resets.is_empty());
        assert!(parse_usage(r#"{"cedar_ember":null}"#).unwrap().resets.is_empty());
    }

    #[test]
    fn keychain_names_match_claude_code() {
        assert_eq!(keychain_service("/Users/me/.claude", "/Users/me"), "Claude Code-credentials");
        assert_eq!(keychain_service("/x/profile/home", "/Users/me"), keychain_service("/x/profile/home", "/Users/me"));
        assert_ne!(keychain_service("/x/a/home", "/Users/me"), keychain_service("/x/b/home", "/Users/me"));
        assert_eq!(keychain_service("/x/a/home", "/Users/me").len(), "Claude Code-credentials-".len() + 8);
    }

    #[test]
    fn an_expired_access_token_is_not_used_and_no_refresh_token_is_read() {
        assert_eq!(access_token(CREDS, 1000), Token::Ok("AT".into()));
        assert_eq!(access_token(CREDS, 3000), Token::Expired, "expired: wait for Claude Code, never refresh");
        assert_eq!(access_token("not json", 1000), Token::Unreadable);
        assert_eq!(access_token(r#"{"claudeAiOauth":{"refreshToken":"RT"}}"#, 1000), Token::Unreadable);
        assert_eq!(access_token(r#"{"claudeAiOauth":{"accessToken":"","expiresAt":9000}}"#, 1000), Token::Unreadable);
    }

    #[test]
    fn refresh_fetches_again_but_only_once_per_window() {
        let cache = QuotaCache::default();
        let calls = std::cell::Cell::new(0);
        let dirs = ["a".to_string(), "b".to_string()];
        let fetch = |d: &str| {
            calls.set(calls.get() + 1);
            AccountQuota { config_dir: d.into(), status: "ok".into(), quota: None }
        };
        let first = cache.all(&dirs, false, fetch);
        assert_eq!((calls.get(), first.refresh_in_secs), (2, 0), "an open reads each account once");
        cache.all(&dirs, false, fetch);
        assert_eq!(calls.get(), 2, "cached");
        let refreshed = cache.all(&dirs, true, fetch);
        assert_eq!(calls.get(), 4, "a refresh asks again");
        assert!(refreshed.refresh_in_secs > 110);
        assert_eq!(refreshed.age_secs, 0, "just read");
        cache.all(&dirs, true, fetch);
        assert_eq!(calls.get(), 4, "a second refresh within 2 minutes is ignored");
    }

    #[test]
    fn the_cache_asks_once_per_window() {
        let cache = QuotaCache::default();
        let mut calls = 0;
        let mk = |n: u32| AccountQuota { config_dir: "d".into(), status: format!("ok{n}"), quota: None };
        let a = cache.get_or_fetch("d", || { calls += 1; mk(1) });
        let b = cache.get_or_fetch("d", || { calls += 1; mk(2) });
        assert_eq!((calls, a.status.as_str(), b.status.as_str()), (1, "ok1", "ok1"));
    }

    #[cfg(unix)]
    #[test]
    fn the_usage_request_is_started_from_the_cleaned_path() {
        let bin = std::env::temp_dir().join(format!("iketerm-own-quota-{}", std::process::id()));
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(bin.join("curl"), "").unwrap();
        std::fs::set_permissions(bin.join("curl"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        let login = format!(".:tools:{}:/usr/bin", bin.display());
        let cmd = crate::pty::test_login::with(login, super::request_command).unwrap();
        assert_eq!(cmd.get_program(), bin.join("curl"));
        let path = cmd.get_envs().find(|(name, _)| *name == "PATH").and_then(|(_, value)| value).unwrap();
        assert_eq!(path.to_string_lossy(), format!("{}:/usr/bin", bin.display()));
        std::fs::remove_dir_all(&bin).unwrap();
    }
}
