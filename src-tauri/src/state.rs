use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;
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

// at once, and never half: the git guard reads this file too, also from the host and a hook
fn write_state(path: &Path, state: &AppState) -> Result<(), String> {
    write_atomic(path, &serde_json::to_string_pretty(state).map_err(|e| e.to_string())?)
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

/// The most bytes a picture may have on its way in: a pasted clipboard image, or the PNG the page sends to `save_picture`.
const PICTURE_MAX: usize = 50 * 1024 * 1024;
/// A pasted image older than this is deleted, on each save and once when the app starts.
const PASTE_KEEP: std::time::Duration = std::time::Duration::from_secs(24 * 3600);
const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

fn check_size(len: usize, max: usize) -> Result<(), String> {
    if len > max {
        return Err(tr("Ảnh quá lớn", "The picture is too large"));
    }
    Ok(())
}

/// The body of `save_picture`: at most `max` bytes and a PNG signature. Nothing is read past the first 8 bytes.
fn check_png(bytes: &[u8], max: usize) -> Result<(), String> {
    check_size(bytes.len(), max)?;
    if !bytes.starts_with(&PNG_SIGNATURE) {
        return Err(tr("Ảnh không phải PNG", "The picture is not a PNG"));
    }
    Ok(())
}

/// Creates `dir` (and its parents) readable by its owner only on macOS and Linux, and narrows one that already exists.
/// Windows has no mode bits: a folder under the user's profile keeps the profile's own access list, which only that
/// user (and the system and administrators) can read, so nothing is set there.
/// A path that exists and is a link or not a folder is refused: nothing is created, narrowed or written through it.
fn ensure_private_dir(dir: &Path) -> std::io::Result<()> {
    if let Ok(meta) = fs::symlink_metadata(dir)
        && !meta.file_type().is_dir()
    {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "the paste folder is a link or not a folder"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
        fs::DirBuilder::new().recursive(true).mode(0o700).create(dir)?;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700))
    }
    #[cfg(not(unix))]
    {
        fs::create_dir_all(dir)
    }
}

const PASTE_EXTS: [&str; 4] = ["png", "jpg", "gif", "webp"];

/// A name the paste writer makes: `clipboard-<stamp>[-<n>].<ext>` with an image extension it uses.
fn is_paste_name(name: &str) -> bool {
    let path = Path::new(name);
    name.starts_with("clipboard-") && path.extension().and_then(|e| e.to_str()).is_some_and(|e| PASTE_EXTS.contains(&e))
}

/// Deletes the files the paste writer made in `dir` that were last written more than `keep` ago: regular files only (a link is
/// never followed or removed), named as the writer names them. Any other file of the folder stays. A file that cannot be read or removed stays.
fn remove_older_than(dir: &Path, keep: std::time::Duration) -> std::io::Result<()> {
    for entry in fs::read_dir(dir)?.flatten() {
        if !entry.file_name().to_str().is_some_and(is_paste_name) {
            continue;
        }
        // `DirEntry::file_type` and `metadata` do not follow a link.
        if !entry.file_type().is_ok_and(|t| t.is_file()) {
            continue;
        }
        let old = entry.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok());
        if old.is_some_and(|age| age > keep) {
            let _ = fs::remove_file(entry.path());
        }
    }
    Ok(())
}

/// Creates a new file in `dir` that did not exist (`create_new`: an existing file, or a link at the name, is never written through),
/// trying `name(0)`, `name(1)`, ... up to `tries` names.
fn create_new_file(dir: &Path, tries: u32, name: impl Fn(u32) -> String) -> std::io::Result<(fs::File, PathBuf)> {
    for n in 0..tries {
        let path = dir.join(name(n));
        match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => return Ok((file, path)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, "no free file name"))
}

const NAME_TRIES: u32 = 100;

/// Writes a pasted image as `clipboard-<stamp>.<ext>`, or `clipboard-<stamp>-<n>.<ext>` when that name is taken.
fn write_paste(dir: &Path, stamp: u128, ext: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    use std::io::Write;
    let (mut file, path) = create_new_file(dir, NAME_TRIES, |n| if n == 0 { format!("clipboard-{stamp}.{ext}") } else { format!("clipboard-{stamp}-{n}.{ext}") })
        .map_err(|e| e.to_string())?;
    if let Err(e) = file.write_all(bytes) {
        drop(file);
        let _ = fs::remove_file(&path);
        return Err(e.to_string());
    }
    Ok(path)
}

/// Writes `bytes` to `path` through a new sibling file and a rename, so a failure leaves the old file whole and no temp behind.
/// The rename replaces an existing file (std uses a replacing move on Windows too, so no remove is needed); a link at `path` is
/// replaced, not written through. The owner confirmed the overwrite in the save dialog.
fn write_replacing(path: &Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let dir = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    // The temp name holds no part of the chosen name (a name that is not UTF-8, or near the length limit, still saves).
    let pid = std::process::id();
    let (mut file, tmp) = create_new_file(dir, NAME_TRIES, |n| format!(".iketerm-save-{pid}-{n}.tmp")).map_err(|e| e.to_string())?;
    let done = file.write_all(bytes).and_then(|()| file.flush());
    drop(file);
    match done.and_then(|()| fs::rename(&tmp, path)) {
        Ok(()) => Ok(()),
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            Err(e.to_string())
        }
    }
}

fn paste_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("paste"))
}

/// The paste folder at app start: made private when it exists, and its old files deleted, so a picture does not wait for the
/// next paste to go. A folder that is not there is left alone: nothing was pasted.
pub fn clean_paste_dir(app: &AppHandle) -> Result<(), String> {
    tidy_paste_dir(&paste_dir(app)?)
}

fn tidy_paste_dir(dir: &Path) -> Result<(), String> {
    // Not followed: a link (or a file) at the folder's place is left alone, nothing is narrowed or deleted through it.
    if !fs::symlink_metadata(dir).is_ok_and(|m| m.file_type().is_dir()) {
        return Ok(());
    }
    ensure_private_dir(dir).map_err(|e| e.to_string())?;
    remove_older_than(dir, PASTE_KEEP).map_err(|e| e.to_string())
}

/// The part of `save_clipboard_image` after the request: refuses a body over `max`, then an unknown `mime`, makes `dir` private,
/// deletes its old files and writes the image under a new name. Nothing is written when it fails.
fn store_paste(dir: &Path, mime: &str, bytes: &[u8], max: usize) -> Result<PathBuf, String> {
    check_size(bytes.len(), max)?;
    let ext = match mime {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        _ => return Err(tr(format!("Không hỗ trợ ảnh dạng {mime:?}"), format!("Unsupported image type {mime:?}"))),
    };
    ensure_private_dir(dir).map_err(|e| e.to_string())?;
    remove_older_than(dir, PASTE_KEEP).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    write_paste(dir, stamp, ext, bytes)
}

/// Saves a pasted clipboard image under `~/.iketerm/paste` and returns its path, for the UI to paste into a tab.
/// The body is the raw image bytes, the `type` header its MIME type. Files older than a day are deleted on the way.
/// A body over 50 MiB is refused: nothing is saved and no path comes back.
#[tauri::command]
pub fn save_clipboard_image(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(tr("Thiếu dữ liệu ảnh", "Missing image data"));
    };
    let mime = request.headers().get("type").and_then(|v| v.to_str().ok()).unwrap_or("");
    let file = store_paste(&paste_dir(&app)?, mime, bytes, PICTURE_MAX)?;
    Ok(file.to_string_lossy().into_owned())
}

/// What `save_picture` does with the body: refuses one that is over `max` or not a PNG **before** `choose` (the save dialog) is
/// called, then writes only to the path `choose` gives. `Ok(false)` when it gives none (Cancel): nothing is written.
fn save_picture_with(bytes: &[u8], max: usize, choose: impl FnOnce() -> Result<Option<PathBuf>, String>) -> Result<bool, String> {
    check_png(bytes, max)?;
    let Some(path) = choose()? else {
        return Ok(false);
    };
    write_replacing(&path, bytes)?;
    Ok(true)
}

/// "Lưu ảnh…": writes the PNG the page sends to a file the owner picks in the system save dialog, which this side opens.
/// The page never names a path. The body is the raw PNG bytes (the page encodes the picture again, so no metadata of
/// the original goes with it). True after a write, false when the owner cancels (nothing is written); a body that is not a PNG, or
/// is over 50 MiB, is refused before any dialog opens. Errors carry no bytes.
#[tauri::command(async)]
pub fn save_picture(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<bool, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(tr("Thiếu dữ liệu ảnh", "Missing image data"));
    };
    save_picture_with(bytes, PICTURE_MAX, || {
        let chosen = app.dialog().file().add_filter("PNG", &["png"]).set_file_name("anh.png").blocking_save_file();
        chosen.map(|c| c.into_path().map_err(|e| e.to_string())).transpose()
    })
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

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("iketerm-state-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    fn make_old(path: &Path, age: std::time::Duration) {
        let file = fs::File::options().write(true).open(path).unwrap();
        file.set_modified(std::time::SystemTime::now() - age).unwrap();
    }

    #[test]
    fn save_picture_refuses_bytes_that_are_not_png() {
        let mut png = PNG_SIGNATURE.to_vec();
        png.extend_from_slice(b"rest");
        assert!(check_png(&png, 100).is_ok());
        for bad in [&b""[..], b"GIF89a....", b"\x89PNG", b"not a picture at all", b"\xff\xd8\xff\xe0 jpeg"] {
            assert_eq!(check_png(bad, 100), Err(tr("Ảnh không phải PNG", "The picture is not a PNG")), "{bad:?}");
        }
        // the cap is on the length, and a PNG at the cap passes
        assert_eq!(check_png(&png, png.len()), Ok(()));
        assert_eq!(check_png(&png, png.len() - 1), Err(tr("Ảnh quá lớn", "The picture is too large")));
    }

    #[test]
    fn a_picture_over_the_cap_is_saved_nowhere_and_a_non_png_opens_no_dialog() {
        // the paste: 51 bytes against a cap of 50 save nothing, not even the folder
        let dir = scratch("cap").join("paste");
        let too_big = tr("Ảnh quá lớn", "The picture is too large");
        assert_eq!(store_paste(&dir, "image/png", &[0u8; 51], 50), Err(too_big.clone()));
        assert!(!dir.exists(), "nothing was written");
        let ok = store_paste(&dir, "image/png", &[0u8; 50], 50).unwrap();
        assert_eq!(fs::read(&ok).unwrap().len(), 50);
        assert!(store_paste(&dir, "image/bmp", b"x", 50).is_err(), "an unknown type is refused");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(dir.parent().unwrap()).unwrap();

        // save_picture: refusals come before the dialog (`choose` is never called), Cancel writes nothing, a choice is written
        let root = scratch("dialog");
        fs::create_dir_all(&root).unwrap();
        let target = root.join("out.png");
        let mut png = PNG_SIGNATURE.to_vec();
        png.extend_from_slice(b"body");
        let never = || -> Result<Option<PathBuf>, String> { panic!("the dialog must not open") };
        assert_eq!(save_picture_with(b"GIF89a....", 100, never), Err(tr("Ảnh không phải PNG", "The picture is not a PNG")));
        assert_eq!(save_picture_with(&png, png.len() - 1, never), Err(too_big));
        assert_eq!(save_picture_with(&png, 100, || Ok(None)), Ok(false));
        assert!(!target.exists(), "Cancel writes nothing");
        assert_eq!(save_picture_with(&png, 100, || Err("no dialog here".into())), Err("no dialog here".to_string()));
        assert_eq!(save_picture_with(&png, 100, || Ok(Some(target.clone()))), Ok(true));
        assert_eq!(fs::read(&target).unwrap(), png);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_chosen_name_that_is_long_does_not_stop_the_save_and_the_temp_name_holds_no_part_of_it() {
        let dir = scratch("long");
        fs::create_dir_all(&dir).unwrap();
        let long = dir.join(format!("{}.png", "a".repeat(240)));
        write_replacing(&long, b"pic").unwrap();
        assert_eq!(fs::read(&long).unwrap(), b"pic");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1, "no temp stays");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_pasted_image_over_50_mb_is_refused_and_the_folder_is_private() {
        assert_eq!(PICTURE_MAX, 50 * 1024 * 1024);
        assert_eq!(check_size(PICTURE_MAX, PICTURE_MAX), Ok(()));
        assert_eq!(check_size(PICTURE_MAX + 1, PICTURE_MAX), Err(tr("Ảnh quá lớn", "The picture is too large")));

        let dir = scratch("private").join("paste");
        ensure_private_dir(&dir).unwrap();
        assert!(dir.is_dir());
        // a second call on an existing folder is fine
        ensure_private_dir(&dir).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
            // a folder an older version made with the default mode is narrowed
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
            ensure_private_dir(&dir).unwrap();
            assert_eq!(fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
        }
        fs::remove_dir_all(dir.parent().unwrap()).unwrap();
    }

    #[test]
    fn old_pasted_files_are_cleaned_by_age_at_start_and_a_missing_folder_is_left_alone() {
        let dir = scratch("clean");
        assert_eq!(tidy_paste_dir(&dir), Ok(()));
        assert!(!dir.exists(), "nothing was pasted: the start clean-up creates no folder");
        assert!(remove_older_than(&dir, PASTE_KEEP).is_err(), "reading a missing folder is an error for the caller");

        fs::create_dir_all(&dir).unwrap();
        let (old, fresh) = (dir.join("clipboard-1.png"), dir.join("clipboard-2.png"));
        fs::write(&old, b"x").unwrap();
        fs::write(&fresh, b"y").unwrap();
        make_old(&old, PASTE_KEEP + std::time::Duration::from_secs(60));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
        }
        tidy_paste_dir(&dir).unwrap();
        assert!(!old.exists(), "a file older than a day goes at start");
        assert!(fresh.exists(), "a fresh file stays");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
        }
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_start_clean_up_never_goes_through_a_link_and_deletes_only_what_the_writer_made() {
        let root = scratch("link");
        let real = root.join("elsewhere");
        fs::create_dir_all(&real).unwrap();
        let outside = real.join("clipboard-1.png");
        fs::write(&outside, b"x").unwrap();
        make_old(&outside, PASTE_KEEP + std::time::Duration::from_secs(60));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&real, fs::Permissions::from_mode(0o755)).unwrap();
            let link = root.join("paste");
            std::os::unix::fs::symlink(&real, &link).unwrap();
            assert_eq!(tidy_paste_dir(&link), Ok(()));
            assert!(outside.exists(), "a file behind a link is not deleted");
            assert_eq!(fs::metadata(&real).unwrap().permissions().mode() & 0o777, 0o755, "the target is not narrowed");
            assert!(ensure_private_dir(&link).is_err(), "a save is refused through a link too");
        }
        let dir = root.join("paste-real");
        fs::create_dir_all(&dir).unwrap();
        let age = PASTE_KEEP + std::time::Duration::from_secs(60);
        let (mine, taken, foreign, other_ext) = (dir.join("clipboard-5.png"), dir.join("clipboard-5-1.webp"), dir.join("notes.png"), dir.join("clipboard-6.txt"));
        for f in [&mine, &taken, &foreign, &other_ext] {
            fs::write(f, b"x").unwrap();
            make_old(f, age);
        }
        fs::create_dir(dir.join("clipboard-7.png")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, dir.join("clipboard-8.png")).unwrap();
        tidy_paste_dir(&dir).unwrap();
        assert!(!mine.exists() && !taken.exists(), "the writer's own old files go");
        assert!(foreign.exists() && other_ext.exists(), "other files of the user stay");
        assert!(dir.join("clipboard-7.png").is_dir(), "a folder with a paste name stays");
        #[cfg(unix)]
        {
            assert!(dir.join("clipboard-8.png").symlink_metadata().is_ok(), "a link stays");
            assert!(outside.exists(), "and so does what it points at");
        }
        assert!(is_paste_name("clipboard-1-2.jpg") && !is_paste_name("clipboard-1") && !is_paste_name("x-clipboard-1.png"));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn two_pastes_in_one_millisecond_get_two_names_and_a_link_at_the_name_is_not_followed() {
        let dir = scratch("names");
        fs::create_dir_all(&dir).unwrap();
        let (a, b) = (write_paste(&dir, 42, "png", b"first").unwrap(), write_paste(&dir, 42, "png", b"second").unwrap());
        assert_ne!(a, b);
        assert_eq!((fs::read(&a).unwrap(), fs::read(&b).unwrap()), (b"first".to_vec(), b"second".to_vec()));
        assert!(is_paste_name(b.file_name().and_then(|n| n.to_str()).unwrap_or("")));
        // names run out after NAME_TRIES: an error, not an overwrite
        for _ in 2..NAME_TRIES {
            write_paste(&dir, 42, "png", b"more").unwrap();
        }
        assert!(write_paste(&dir, 42, "png", b"late").is_err());
        assert_eq!(fs::read(&a).unwrap(), b"first");
        #[cfg(unix)]
        {
            let target = dir.join("target.txt");
            fs::write(&target, b"mine").unwrap();
            std::os::unix::fs::symlink(&target, dir.join("clipboard-43.png")).unwrap();
            let c = write_paste(&dir, 43, "png", b"pic").unwrap();
            assert_ne!(c, dir.join("clipboard-43.png"));
            assert_eq!(fs::read(&target).unwrap(), b"mine");
        }
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_saved_picture_replaces_the_file_whole_and_a_failed_save_leaves_no_temp() {
        let dir = scratch("save");
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("anh.png");
        write_replacing(&file, b"one").unwrap();
        write_replacing(&file, b"two").unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"two");
        let names = |d: &Path| fs::read_dir(d).unwrap().flatten().map(|e| e.file_name()).collect::<Vec<_>>();
        assert_eq!(names(&dir).len(), 1, "no temp file stays");
        // the chosen path is a folder: the rename fails, the folder stays, the temp goes
        let folder = dir.join("taken");
        fs::create_dir(&folder).unwrap();
        assert!(write_replacing(&folder, b"x").is_err());
        assert!(folder.is_dir());
        assert_eq!(names(&dir).len(), 2, "only the file and the folder");
        // the folder is not there: the error is returned, nothing is created
        assert!(write_replacing(&dir.join("missing").join("a.png"), b"x").is_err());
        assert!(!dir.join("missing").exists());
        #[cfg(unix)]
        {
            let target = dir.join("target.png");
            fs::write(&target, b"mine").unwrap();
            let link = dir.join("link.png");
            std::os::unix::fs::symlink(&target, &link).unwrap();
            write_replacing(&link, b"new").unwrap();
            assert_eq!(fs::read(&target).unwrap(), b"mine", "a link at the chosen path is replaced, not written through");
            assert_eq!(fs::read(&link).unwrap(), b"new");
        }
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_list_is_written_under_the_name_the_git_guard_reads() {
        let state = AppState { recent_repos: vec!["a".into()] };
        assert_eq!(serde_json::to_value(&state).unwrap()["recentRepos"][0], "a");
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
