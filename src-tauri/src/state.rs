use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use crate::lang::tr;

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppState {
    recent_repos: Vec<String>,
}

/// `~/.iketerm`, the same path on macOS and Windows. A debug build (`tauri dev`) uses `~/.iketerm-dev`, so a dev
/// run next to the installed app does not overwrite its session. Its config starts as a copy of the installed one.
pub fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    if !cfg!(debug_assertions) {
        return Ok(home.join(".iketerm"));
    }
    let dir = home.join(".iketerm-dev");
    if !dir.join("config.json").exists() {
        let _ = fs::create_dir_all(&dir);
        if let Ok(text) = fs::read_to_string(home.join(".iketerm/config.json")) {
            let _ = fs::write(dir.join("config.json"), dev_config(&text));
        }
    }
    Ok(dir)
}

/// The installed app's config for a debug build's first start, without the Claude account it picked: that account is a profile of
/// `~/.iketerm/claude-profiles`, which the debug build does not know, so its first Claude tab would be refused (IKE-219).
fn dev_config(text: &str) -> String {
    match serde_json::from_str::<serde_json::Value>(text) {
        Ok(mut v) => {
            if let Some(o) = v.as_object_mut() {
                o.remove("claudeAccount");
            }
            serde_json::to_string_pretty(&v).unwrap_or_else(|_| text.to_owned())
        }
        // a file the installed app cannot read either: copied as it is, so the debug build says the same
        Err(_) => text.to_owned(),
    }
}

fn read_state(path: &Path) -> AppState {
    // A missing or corrupt file only loses the recent list, so start empty.
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn write_state(path: &Path, state: &AppState) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    fs::write(path, text).map_err(|e| e.to_string())
}

/// Most repos ikeTerm holds: each one is polled (git, worktrees).
pub const MAX_REPOS: usize = 10;

/// Moves `path` to the front and drops older copies. The list is the sidebar's workspaces, so nothing falls off; the user
/// removes repos. A new repo past `MAX_REPOS` is refused; one already in the list (from before the limit) stays.
fn push_recent(repos: &mut Vec<String>, path: String) -> Result<(), String> {
    if !repos.contains(&path) && repos.len() >= MAX_REPOS {
        return Err(crate::lang::tr(
            format!("ikeTerm giữ tối đa {MAX_REPOS} repo. Gỡ một repo khỏi sidebar rồi thêm lại."),
            format!("ikeTerm holds at most {MAX_REPOS} repos. Remove one from the sidebar, then add this one."),
        ));
    }
    repos.retain(|p| p != &path);
    repos.insert(0, path);
    Ok(())
}

#[tauri::command(async)]
pub fn recent_repos(app: AppHandle) -> Result<Vec<String>, String> {
    let file = data_dir(&app)?.join("state.json");
    Ok(read_state(&file).recent_repos)
}

#[tauri::command(async)]
pub fn add_recent_repo(app: AppHandle, path: String) -> Result<Vec<String>, String> {
    let file = data_dir(&app)?.join("state.json");
    let mut state = read_state(&file);
    push_recent(&mut state.recent_repos, path)?;
    write_state(&file, &state)?;
    Ok(state.recent_repos)
}

/// Takes `path` off the sidebar. Nothing on disk changes.
#[tauri::command(async)]
pub fn remove_recent_repo(app: AppHandle, path: String) -> Result<Vec<String>, String> {
    let file = data_dir(&app)?.join("state.json");
    let mut state = read_state(&file);
    state.recent_repos.retain(|p| p != &path);
    write_state(&file, &state)?;
    Ok(state.recent_repos)
}

/// Open tabs from the last run, as the UI wrote them. Rust only stores the text.
#[tauri::command(async)]
pub fn load_session(app: AppHandle) -> Result<Option<String>, String> {
    Ok(fs::read_to_string(data_dir(&app)?.join("session.json")).ok())
}

// Sync on purpose: saves must land in the order they were sent, and a small file write is quick.
#[tauri::command]
pub fn save_session(app: AppHandle, json: String) -> Result<(), String> {
    write_atomic(&data_dir(&app)?.join("session.json"), &json)
}

/// Saves a pasted clipboard image under `~/.iketerm/paste` and returns its path, for the UI to paste into a tab.
/// The body is the raw image bytes, the `type` header its MIME type. Files older than a day are deleted on the way.
#[tauri::command]
pub fn save_clipboard_image(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(tr("Thiếu dữ liệu ảnh", "Missing image data"));
    };
    let mime = request.headers().get("type").and_then(|v| v.to_str().ok()).unwrap_or("");
    let ext = match mime {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        _ => return Err(tr(format!("Không hỗ trợ ảnh dạng {mime:?}"), format!("Unsupported image type {mime:?}"))),
    };
    let dir = data_dir(&app)?.join("paste");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let day = std::time::Duration::from_secs(24 * 3600);
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let old = entry.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok());
        if old.is_some_and(|age| age > day) {
            let _ = fs::remove_file(entry.path());
        }
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    let file = dir.join(format!("clipboard-{stamp}.{ext}"));
    fs::write(&file, bytes).map_err(|e| e.to_string())?;
    Ok(file.to_string_lossy().into_owned())
}

/// Writes through a temp file, so a crash never leaves half a file.
pub fn write_atomic(path: &Path, text: &str) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn write_atomic_replaces_the_file_and_leaves_no_temp() {
        let dir = std::env::temp_dir().join(format!("iketerm-state-{}", std::process::id()));
        let file = dir.join("session.json");
        write_atomic(&file, "{\"a\":1}").unwrap();
        write_atomic(&file, "{\"a\":2}").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "{\"a\":2}");
        assert!(!dir.join("session.json.tmp").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn push_recent_moves_repeat_to_front_and_stops_at_the_limit() {
        let mut repos = Vec::new();
        for i in 0..MAX_REPOS {
            push_recent(&mut repos, format!("/repo/{i}")).unwrap();
        }
        // one more new repo is refused; a repo already there still moves to the front
        assert!(push_recent(&mut repos, "/repo/new".into()).is_err());
        push_recent(&mut repos, "/repo/5".into()).unwrap();
        assert_eq!(repos.len(), MAX_REPOS);
        assert_eq!(repos[0], "/repo/5");
        assert_eq!(repos.iter().filter(|p| *p == "/repo/5").count(), 1);
    }

    #[test]
    fn a_debug_builds_first_config_drops_the_installed_apps_claude_account_only() {
        let text = r#"{"claudeAccounts":true,"claudeAccount":"/Users/me/.iketerm/claude-profiles/x/home","fontSize":13}"#;
        let v: serde_json::Value = serde_json::from_str(&dev_config(text)).unwrap();
        assert_eq!(v, serde_json::json!({ "claudeAccounts": true, "fontSize": 13 }));
        assert_eq!(dev_config("{ not json"), "{ not json", "unreadable: left for the loader to report");
    }
}
