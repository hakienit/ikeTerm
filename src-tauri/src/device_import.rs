//! Imports a Claude profile another app keeps on this Mac into ikeTerm, the way PLAN.md 12.2 step 5 did it by hand: that
//! app must be closed and nothing may run on the profile, the folder is copied once with its symlinks, the token is copied
//! to the Keychain item named after the new folder, and the source folder and Keychain item are left as they are. macOS only.
//! The UI calls it "import from this device" and names no other app.
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::lang::tr;
use crate::quota::keychain_service;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceProfile {
    id: String,
    email: Option<String>,
    /// ikeTerm already has a profile with this id.
    imported: bool,
}

fn source_root(home: &Path) -> PathBuf {
    home.join("Library/Application Support/orca/claude-profiles")
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Profiles found on this Mac, read from files only. Empty when there are none or elsewhere than macOS.
#[tauri::command(async)]
pub fn device_profiles(app: AppHandle) -> Result<Vec<DeviceProfile>, String> {
    if !cfg!(target_os = "macos") {
        return Ok(vec![]);
    }
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let ours = crate::accounts::profiles_dir(&app)?;
    Ok(list(&source_root(&home), &ours))
}

fn list(root: &Path, ours: &Path) -> Vec<DeviceProfile> {
    let mut out: Vec<DeviceProfile> = std::fs::read_dir(root)
        .map(|d| {
            d.flatten()
                .filter_map(|e| {
                    let id = e.file_name().to_str()?.to_string();
                    let home = e.path().join("home");
                    (valid_id(&id) && home.is_dir()).then(|| DeviceProfile { email: crate::accounts::email_in(&home.join(".claude.json")), imported: ours.join(&id).exists(), id })
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

/// Why the import must wait: the source app still runs, or some process still has the profile in its command line or environment.
fn busy(source: &Path) -> Option<String> {
    let out = Command::new("ps").args(["-axww", "-E", "-o", "command="]).output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let src = source.display().to_string();
    if text.lines().any(|l| l.contains("/Orca.app/")) {
        return Some(tr("App đang giữ tài khoản này vẫn chạy. Thoát hẳn app đó rồi thử lại.", "The app that holds this account is still running. Quit it completely, then try again."));
    }
    text.lines()
        .any(|l| l.contains(&src))
        .then(|| tr("Còn tiến trình đang dùng profile này. Đóng mọi phiên claude của nó rồi thử lại.", "A process still uses this profile. Close its claude sessions, then try again."))
}

fn user() -> Result<String, String> {
    std::env::var("USER").map_err(|_| "USER is not set".to_string())
}

fn keychain_read(service: &str) -> Option<String> {
    let out = crate::keychain::tool().args(["find-generic-password", "-a", &user().ok()?, "-s", service, "-w"]).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).strip_suffix('\n').map(str::to_string).unwrap_or_default())
}

/// Writes a Keychain item through `security -i` on stdin, the value hex-encoded (`-X`), so it is never on a command line.
fn keychain_add(service: &str, value: &str) -> Result<(), String> {
    let hex: String = value.bytes().map(|b| format!("{b:02x}")).collect();
    let mut child = crate::keychain::tool().arg("-i").stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
    let line = format!("add-generic-password -a \"{}\" -s \"{service}\" -X {hex}\n", user()?);
    child.stdin.take().ok_or("no stdin")?.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
    child.wait().map_err(|e| e.to_string())?;
    Ok(())
}

/// Copies profile `id` to `~/.iketerm/claude-profiles/<id>/home` with its token. Returns the new config dir.
#[tauri::command(async)]
pub fn device_import(app: AppHandle, id: String) -> Result<String, String> {
    if crate::accounts::is_dev_app(&app) {
        return Err(tr("Bản Dev chỉ dùng tài khoản hệ thống.", "The Dev app only uses the system account."));
    }
    if !cfg!(target_os = "macos") {
        return Err(tr("Chỉ có trên macOS.", "macOS only."));
    }
    if !valid_id(&id) {
        return Err(format!("invalid profile id: {id}"));
    }
    let home_dir = app.path().home_dir().map_err(|e| e.to_string())?;
    let home = home_dir.display().to_string();
    let source = source_root(&home_dir).join(&id).join("home");
    let dir = crate::accounts::profiles_dir(&app)?.join(&id);
    let target = dir.join("home");
    if !source.is_dir() {
        return Err(tr("Không thấy tài khoản này trên máy.", "This account is not on this device."));
    }
    if dir.exists() {
        return Err(tr("ikeTerm đã có profile này.", "ikeTerm already has this profile."));
    }
    if let Some(why) = busy(&source) {
        return Err(why);
    }
    let token = keychain_read(&keychain_service(&source.display().to_string(), &home))
        .filter(|t| !t.is_empty())
        .ok_or_else(|| tr("Tài khoản này chưa có token trong Keychain.", "This account has no token in the keychain."))?;
    let new_service = keychain_service(&target.display().to_string(), &home);
    if keychain_read(&new_service).is_some() {
        return Err(tr("Keychain đã có mục cho đường dẫn mới; không ghi đè.", "The keychain already has an item for the new path; it is not overwritten."));
    }
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // `cp -a` keeps the symlinks (projects, agents, hooks… point at ~/.claude) instead of copying what they point to.
    let copied = Command::new("cp").arg("-a").arg(&source).arg(&target).status().map_err(|e| e.to_string())?;
    let undo = |msg: String| {
        let _ = std::fs::remove_dir_all(&dir);
        if keychain_read(&new_service).is_some() {
            let _ = crate::keychain::tool().args(["delete-generic-password", "-a", &user().unwrap_or_default(), "-s", &new_service]).output();
        }
        Err(msg)
    };
    if !copied.success() {
        return undo(tr("Chép thư mục profile không được.", "Could not copy the profile folder."));
    }
    if let Err(e) = std::fs::write(dir.join("profile.json"), r#"{"source":"iketerm"}"#) {
        return undo(e.to_string());
    }
    if let Err(e) = keychain_add(&new_service, &token) {
        return undo(e);
    }
    if keychain_read(&new_service).as_deref() != Some(token.as_str()) {
        return undo(tr("Token chép sang Keychain không khớp; đã huỷ, bản gốc không đổi.", "The copied token did not match; undone, the original is unchanged."));
    }
    Ok(target.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_device_profiles_with_their_email_and_whether_iketerm_has_them() {
        let root = std::env::temp_dir().join(format!("iketerm-device-{}", std::process::id()));
        let source = root.join("source");
        let ours = root.join("ours");
        for id in ["aaa-1", "bbb-2"] {
            std::fs::create_dir_all(source.join(id).join("home")).unwrap();
        }
        std::fs::create_dir_all(source.join("no home")).unwrap();
        std::fs::write(source.join("aaa-1/home/.claude.json"), r#"{"oauthAccount":{"emailAddress":"me@side.example"}}"#).unwrap();
        std::fs::create_dir_all(ours.join("bbb-2")).unwrap();
        let got: Vec<_> = list(&source, &ours).into_iter().map(|p| (p.id, p.email, p.imported)).collect();
        assert_eq!(got, vec![("aaa-1".into(), Some("me@side.example".into()), false), ("bbb-2".into(), None, true)]);
        assert!(list(&root.join("missing"), &ours).is_empty());
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn profile_ids_cannot_leave_the_profiles_folder() {
        assert!(valid_id("cf04cbc1-dd56-4a91-88d4-90c1e041c995"));
        assert!(!valid_id("../x") && !valid_id("") && !valid_id("a/b"));
    }

    /// Nothing is started and no key store is asked: the program's name and the sources are looked at.
    #[test]
    fn the_key_tool_is_only_started_by_its_absolute_path() {
        assert_eq!(crate::keychain::tool().get_program(), "/usr/bin/security");
        for source in [include_str!("device_import.rs"), include_str!("quota.rs")] {
            assert!(!source.contains(concat!("new(\"", "security\")")));
        }
    }
}
