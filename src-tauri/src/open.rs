//! Opening a file named in a terminal: which apps can open it, and opening it in one of them at a line.
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

/// An editor ikeTerm knows how to open a file in, at a line.
struct Editor {
    id: &'static str,
    name: &'static str,
    /// macOS: the app bundle in /Applications or ~/Applications.
    bundle: &'static str,
    /// The command-line tool inside the bundle (macOS) or on PATH (Windows, Linux).
    cli_in_bundle: &'static str,
    cli: &'static str,
    /// How the tool takes a line: `-g path:line:col` (VS Code and its forks) or `path:line:col`.
    goto_flag: bool,
}

const EDITORS: &[Editor] = &[
    Editor { id: "vscode", name: "VS Code", bundle: "Visual Studio Code.app", cli_in_bundle: "Contents/Resources/app/bin/code", cli: "code", goto_flag: true },
    Editor { id: "cursor", name: "Cursor", bundle: "Cursor.app", cli_in_bundle: "Contents/Resources/app/bin/cursor", cli: "cursor", goto_flag: true },
    Editor { id: "windsurf", name: "Windsurf", bundle: "Windsurf.app", cli_in_bundle: "Contents/Resources/app/bin/windsurf", cli: "windsurf", goto_flag: true },
    Editor { id: "zed", name: "Zed", bundle: "Zed.app", cli_in_bundle: "Contents/MacOS/cli", cli: "zed", goto_flag: false },
    Editor { id: "sublime", name: "Sublime Text", bundle: "Sublime Text.app", cli_in_bundle: "Contents/SharedSupport/bin/subl", cli: "subl", goto_flag: false },
];

#[derive(Serialize, Debug, PartialEq)]
pub struct OpenApp {
    id: &'static str,
    name: &'static str,
}

/// The tool that opens `e` at a line on this machine, or None when it is not installed.
fn editor_cli(e: &Editor) -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
        return [PathBuf::from("/Applications"), home.join("Applications")].iter().map(|d| d.join(e.bundle).join(e.cli_in_bundle)).find(|p| p.is_file());
    }
    let path = crate::pty::login_path().map(String::from).or_else(|| std::env::var("PATH").ok())?;
    let names: &[String] = &if cfg!(windows) { vec![format!("{}.cmd", e.cli), format!("{}.exe", e.cli)] } else { vec![e.cli.to_string()] };
    std::env::split_paths(&path).flat_map(|d| names.iter().map(move |n| d.join(n))).find(|p| p.is_file())
}

/// The editors installed here, in a fixed order. The menu adds the system's default app and the file manager itself.
#[tauri::command(async)]
pub fn open_apps() -> Vec<OpenApp> {
    EDITORS.iter().filter(|e| editor_cli(e).is_some()).map(|e| OpenApp { id: e.id, name: e.name }).collect()
}

/// `text` as an existing file or folder: absolute, or under `base`. A trailing `:line` or `:line:col` is kept apart.
fn resolve(text: &str, base: Option<&str>) -> Option<(PathBuf, Option<u32>, Option<u32>)> {
    let mut parts = text.rsplitn(3, ':').collect::<Vec<_>>();
    parts.reverse();
    // "a.ts:12:3", "a.ts:12" or "a.ts"; anything else after a colon is part of the name
    let (name, line, col) = match parts.as_slice() {
        [p, l, c] if l.parse::<u32>().is_ok() && c.parse::<u32>().is_ok() => (*p, l.parse().ok(), c.parse().ok()),
        [p, l] if l.parse::<u32>().is_ok() => (*p, l.parse().ok(), None),
        _ => (text, None, None),
    };
    let name = name.strip_prefix("~/").map(|rest| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(rest))).unwrap_or(Some(PathBuf::from(name)))?;
    let full = if name.is_absolute() { name } else { Path::new(base?).join(name) };
    let full = full.canonicalize().ok()?;
    Some((full, line, col))
}

/// Of the paths a terminal line shows, those that exist, by the text they were found as.
#[tauri::command(async)]
pub fn existing_paths(texts: Vec<String>, base: Option<String>) -> Vec<String> {
    texts.into_iter().filter(|t| resolve(t, base.as_deref()).is_some()).collect()
}

/// The absolute path of `text` (resolved under `base`, its `:line` left out), for ikeTerm's browser panel.
#[tauri::command(async)]
pub fn resolve_path(text: String, base: Option<String>) -> Result<String, String> {
    resolve(&text, base.as_deref()).map(|(p, _, _)| p.to_string_lossy().into_owned()).ok_or_else(|| crate::lang::tr(format!("Không thấy {text}."), format!("{text} was not found.")))
}

/// Opens the file or folder `text` (resolved under `base`) with `app`: an editor id from `open_apps`, "default" for the
/// system's own choice, or "reveal" to show it in Finder, Explorer or the file manager.
#[tauri::command(async)]
pub fn open_with(app: AppHandle, text: String, base: Option<String>, with: String) -> Result<(), String> {
    let missing = || crate::lang::tr(format!("Không thấy {text}."), format!("{text} was not found."));
    let (path, line, col) = resolve(&text, base.as_deref()).ok_or_else(missing)?;
    let p = path.to_string_lossy().into_owned();
    match with.as_str() {
        "default" => app.opener().open_path(&p, None::<&str>).map_err(|e| e.to_string()),
        "reveal" => app.opener().reveal_item_in_dir(&path).map_err(|e| e.to_string()),
        id => {
            let e = EDITORS.iter().find(|e| e.id == id).ok_or_else(|| format!("unknown app {id}"))?;
            let cli = editor_cli(e).ok_or_else(|| crate::lang::tr(format!("Chưa cài {}.", e.name), format!("{} is not installed.", e.name)))?;
            let at = match (line, col) {
                (Some(l), Some(c)) => format!("{p}:{l}:{c}"),
                (Some(l), None) => format!("{p}:{l}"),
                _ => p.clone(),
            };
            let mut cmd = Command::new(cli);
            // the path is absolute (canonical), so it never reads as an option
            if e.goto_flag { cmd.args(["-g", &at]) } else { cmd.arg(&at) };
            if let Some(path) = crate::pty::login_path() {
                cmd.env("PATH", path);
            }
            cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn resolve_keeps_the_line_apart_and_needs_the_file_to_exist() {
        let dir = std::env::temp_dir().join(format!("iketerm-open-{}", std::process::id()));
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::write(dir.join("src/a.ts"), "x").unwrap();
        let base = dir.to_str();
        let file = dir.join("src/a.ts").canonicalize().unwrap();
        assert_eq!(resolve("src/a.ts", base), Some((file.clone(), None, None)));
        assert_eq!(resolve("src/a.ts:12", base), Some((file.clone(), Some(12), None)));
        assert_eq!(resolve("./src/a.ts:12:3", base), Some((file.clone(), Some(12), Some(3))));
        assert_eq!(resolve(file.to_str().unwrap(), None), Some((file, None, None)));
        assert_eq!(resolve("src/missing.ts", base), None);
        assert_eq!(resolve("src/a.ts", None), None); // a relative path needs a folder to start from
        fs::remove_dir_all(&dir).unwrap();
    }
}
