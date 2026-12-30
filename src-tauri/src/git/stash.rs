//! Stashes of a repo: list them with their branch and age, push one, see its files and their diffs, apply, pop, drop.
//! Git keeps one stash list per repo, shared by its worktrees.

use serde::Serialize;

use crate::lang::tr;

use super::*;

#[derive(Serialize, Debug, PartialEq)]
pub struct Stash {
    /// N of `stash@{N}`: 0 is the newest. Shifts as stashes come and go.
    pub index: u32,
    /// The name it was given, else git's own "WIP on <branch>: <commit>" line.
    pub message: String,
    /// The branch it was made on.
    pub branch: String,
    /// When it was made, in ms since the epoch.
    pub at: u64,
    /// Its commit: what apply, pop and drop check, since the index shifts.
    pub hash: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct StashFile {
    pub path: String,
    pub added: u32,
    pub removed: u32,
}

fn stash_ref(index: u32) -> String {
    format!("stash@{{{index}}}")
}

/// `On main: my name` (named) or `WIP on main: abc123 subject` (unnamed): the branch, and what to show.
fn parse_subject(subject: &str) -> (String, String) {
    let (head, rest) = subject.split_once(": ").unwrap_or((subject, ""));
    let branch = head.strip_prefix("WIP on ").or_else(|| head.strip_prefix("On ")).unwrap_or(head).to_owned();
    let message = if head.starts_with("On ") && !rest.is_empty() { rest.to_owned() } else { subject.to_owned() };
    (branch, message)
}

#[tauri::command(async)]
pub fn git_stash_list(path: String) -> Result<Vec<Stash>, String> {
    let out = git(&path, &["stash", "list", "--format=%gd%x1f%gs%x1f%ct%x1f%H"])?;
    Ok(out
        .lines()
        .filter_map(|line| {
            let mut f = line.split('\x1f');
            let index = f.next()?.strip_prefix("stash@{")?.strip_suffix('}')?.parse().ok()?;
            let (branch, message) = parse_subject(f.next()?);
            let at = f.next()?.trim().parse::<u64>().ok()? * 1000;
            let hash = f.next()?.trim().to_owned();
            Some(Stash { index, message, branch, at, hash })
        })
        .collect())
}

/// Stashes the worktree's changes: with untracked files when `untracked`, or only what is staged when `staged_only`.
#[tauri::command(async)]
pub fn git_stash_push(path: String, message: Option<String>, untracked: bool, staged_only: bool) -> Result<(), String> {
    let before = git_stash_list(path.clone())?.len();
    let mut args = vec!["stash", "push", "-q"];
    if staged_only {
        args.push("--staged");
    } else if untracked {
        args.push("--include-untracked");
    }
    let message = message.map(|m| m.trim().to_owned()).filter(|m| !m.is_empty());
    if let Some(m) = &message {
        args.extend(["-m", m]);
    }
    press(&path, &args)?;
    // With nothing to stash git still exits 0.
    if git_stash_list(path)?.len() == before {
        return Err(tr("Không có thay đổi để stash.", "No changes to stash."));
    }
    Ok(())
}

/// The stash's files with lines added and removed, untracked ones included.
#[tauri::command(async)]
pub fn git_stash_files(path: String, index: u32) -> Result<Vec<StashFile>, String> {
    let out = git(&path, &["stash", "show", "--include-untracked", "--numstat", &stash_ref(index)])?;
    Ok(out
        .lines()
        .filter_map(|line| {
            let mut f = line.splitn(3, '\t');
            // A binary file counts "-".
            let added = f.next()?.parse().unwrap_or(0);
            let removed = f.next()?.parse().unwrap_or(0);
            Some(StashFile { added, removed, path: f.next()?.to_owned() })
        })
        .collect())
}

/// The patch one file of the stash makes.
#[tauri::command(async)]
pub fn git_stash_diff(path: String, index: u32, file: String) -> Result<String, String> {
    if file.starts_with('-') {
        return Err("bad file".into());
    }
    let at = stash_ref(index);
    // A stash is a commit on top of HEAD as it was; its untracked files sit in a third parent, a commit of only them.
    let diff = |from: &str, to: &str| git_bytes(&path, &["diff", from, to, "--", &file]);
    let mut out = diff(&format!("{at}^1"), &at)?;
    if out.is_empty() && git(&path, &["rev-parse", "-q", "--verify", &format!("{at}^3")]).is_ok() {
        // the empty tree, so the untracked file shows as all new
        out = diff("4b825dc642cb6eb9a060e54bf8d69288fbee4904", &format!("{at}^3"))?;
    }
    super::limit::answered(std::path::Path::new(&path))?;
    Ok(String::from_utf8_lossy(&out).into_owned())
}

/// Applies a stash, and drops it too when `pop`. Git refuses when local edits would be overwritten, and keeps a
/// stash whose pop stopped on conflicts: either way the stash stays.
#[tauri::command(async)]
pub fn git_stash_apply(path: String, index: u32, pop: bool, hash: Option<String>) -> Result<(), String> {
    let at = located(&path, index, hash)?;
    press(&path, &["stash", if pop { "pop" } else { "apply" }, "-q", &at]).map(|_| ())
}

#[tauri::command(async)]
pub fn git_stash_drop(path: String, index: u32, hash: Option<String>) -> Result<(), String> {
    let at = located(&path, index, hash)?;
    press(&path, &["stash", "drop", "-q", &at]).map(|_| ())
}

/// The stash's ref now. With its hash, the stash is found wherever it moved to, and refused when it is gone, so a list
/// changed by another tab never makes the action hit another stash.
fn located(path: &str, index: u32, hash: Option<String>) -> Result<String, String> {
    let Some(hash) = hash else { return Ok(stash_ref(index)) };
    git_stash_list(path.to_owned())?
        .into_iter()
        .find(|s| s.hash == hash)
        .map(|s| stash_ref(s.index))
        .ok_or_else(|| crate::lang::tr("Stash này không còn (danh sách đã đổi). Tải lại rồi thử lại.", "This stash is gone (the list changed). Reload and try again."))
}
