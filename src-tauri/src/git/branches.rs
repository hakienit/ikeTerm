//! Branches of a worktree: list local and origin's, switch, merge, fetch, pull.

use serde::Serialize;

use crate::lang::tr;

use super::*;

/// origin's branches as `origin/<name>`, sorted, without `origin/HEAD`. Empty when there is no origin.
pub(super) fn remote_branches(path: &str) -> Result<Vec<String>, String> {
    let out = git(path, &["--no-optional-locks", "for-each-ref", "--format=%(refname:short)", "refs/remotes/origin/"])?;
    Ok(out.lines().filter(|b| b.starts_with("origin/") && *b != "origin/HEAD").map(str::to_owned).collect())
}

#[tauri::command(async)]
pub fn git_remote_branches(path: String) -> Result<Vec<String>, String> {
    remote_branches(&path)
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Branches {
    /// None on a detached HEAD.
    pub current: Option<String>,
    /// Local branches, sorted by name.
    pub local: Vec<String>,
    /// A merge stopped on conflicts and waits for a commit or an abort.
    pub merging: bool,
    /// A rebase stopped (on conflicts, or to edit) and waits for continue, skip or abort.
    pub rebasing: bool,
    /// The branch it tracks, like `origin/main`. None before the first push.
    pub upstream: Option<String>,
    /// Commits on this branch not on its upstream, and the other way round, as of the last fetch. None without an upstream.
    pub ahead: Option<u32>,
    pub behind: Option<u32>,
}

pub(super) fn branches(path: &str) -> Result<Branches, String> {
    let local = git(path, &["--no-optional-locks", "branch", "--format=%(refname:short)"])?;
    let upstream = git(path, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).ok().map(|u| u.trim().to_owned()).filter(|u| !u.is_empty());
    // "<ahead>\t<behind>": the left side of HEAD...@{u} is what only HEAD has.
    let counts = upstream.as_ref().and_then(|_| git(path, &["--no-optional-locks", "rev-list", "--left-right", "--count", "HEAD...@{u}"]).ok());
    let mut n = counts.as_deref().unwrap_or("").split_whitespace().map(|x| x.parse::<u32>().ok());
    Ok(Branches {
        current: git(path, &["symbolic-ref", "--short", "-q", "HEAD"]).ok().filter(|b| !b.is_empty()),
        local: local.lines().map(str::to_owned).collect(),
        merging: git(path, &["rev-parse", "-q", "--verify", "MERGE_HEAD"]).is_ok(),
        rebasing: ["rebase-merge", "rebase-apply"]
            .iter()
            .any(|d| git(path, &["rev-parse", "--git-path", d]).is_ok_and(|p| std::path::Path::new(path).join(p.trim()).exists())),
        ahead: n.next().flatten(),
        behind: n.next().flatten(),
        upstream,
    })
}

/// Only a branch git lists, so a name cannot be read as an option.
pub(super) fn known_branch(path: &str, branch: &str) -> Result<(), String> {
    if branch.starts_with('-') || !branches(path)?.local.iter().any(|b| b == branch) {
        return Err(tr(format!("Không có branch {branch}"), format!("No branch {branch}")));
    }
    Ok(())
}

/// Checks out another local branch. Git refuses when uncommitted work would be overwritten,
/// or when another worktree has the branch checked out.
pub(super) fn switch(path: &str, branch: &str) -> Result<(), String> {
    known_branch(path, branch)?;
    git(path, &["switch", "-q", branch]).map(|_| ())
}

/// Merges a local branch into the current one. On conflicts the merge stays open: the files show as conflicted,
/// and the user fixes and commits them, or aborts.
pub(super) fn merge(path: &str, branch: &str) -> Result<(), String> {
    known_branch(path, branch)?;
    git(path, &["merge", "--no-edit", branch]).map(|_| ())
}

#[tauri::command(async)]
pub fn git_branches(path: String) -> Result<Branches, String> {
    branches(&path)
}

#[tauri::command(async)]
pub fn git_switch(path: String, branch: String) -> Result<(), String> {
    switch(&path, &branch)
}

#[tauri::command(async)]
pub fn git_merge(path: String, branch: String) -> Result<(), String> {
    merge(&path, &branch)
}

#[tauri::command(async)]
pub fn git_merge_abort(path: String) -> Result<(), String> {
    git(&path, &["merge", "--abort"]).map(|_| ())
}

/// Updates the remote branches. Changes nothing in the worktree. `auto` is a timer's call, not a button's: see `timed_pin`.
#[tauri::command(async)]
pub fn git_fetch(app: tauri::AppHandle, path: String, auto: Option<bool>) -> Result<(), String> {
    fetch_as(&path, auto, &crate::state::data_dir(&app)?)
}

/// `git_fetch` with the app's data folder: only a call that says it is a timer's is pinned.
pub(super) fn fetch_as(path: &str, auto: Option<bool>, data: &std::path::Path) -> Result<(), String> {
    let pin = auto_pin(auto, data)?;
    fetch(path, &pin)
}

pub(super) fn fetch(path: &str, pin: &[String]) -> Result<(), String> {
    git(path, &pinned(pin, &["fetch", "-q", "--prune"])).map(|_| ())
}

/// Pulls the upstream. By default only a fast-forward, so a pull never starts a merge or a rebase on its own; once
/// the branches have split, the user picks `rebase` (theirs first, then mine) or `merge` (a merge commit).
#[tauri::command(async)]
pub fn git_pull(path: String, how: Option<String>) -> Result<(), String> {
    let mode = match how.as_deref() {
        None => "--ff-only",
        Some("rebase") => "--rebase",
        Some("merge") => "--no-rebase",
        Some(other) => return Err(format!("unknown pull mode {other}")),
    };
    git(&path, &["pull", "-q", "--no-edit", mode]).map(|_| ())
}

/// A name git accepts for a new branch, and none it would read as an option.
fn valid_new_branch(path: &str, name: &str) -> Result<(), String> {
    if name.starts_with('-') || git(path, &["check-ref-format", "--branch", name]).is_err() {
        return Err(tr(format!("Tên branch không hợp lệ: {name}"), format!("Invalid branch name: {name}")));
    }
    if branches(path)?.local.iter().any(|b| b == name) {
        return Err(tr(format!("Đã có branch {name}"), format!("Branch {name} already exists")));
    }
    Ok(())
}

/// Makes branch `name` at the tip of local branch `base` (or at commit `base`), and checks it out when `switch` is set.
#[tauri::command(async)]
pub fn git_branch_create(path: String, name: String, base: String, switch: bool) -> Result<(), String> {
    valid_new_branch(&path, &name)?;
    // The base is a local branch, or a commit picked in History (a hash only, never an expression).
    let commit = (4..=40).contains(&base.len()) && base.chars().all(|c| c.is_ascii_hexdigit());
    if !(commit && git(&path, &["rev-parse", "--verify", "--quiet", &format!("{base}^{{commit}}")]).is_ok()) {
        known_branch(&path, &base)?;
    }
    git(&path, &["branch", &name, &base])?;
    if switch {
        self::switch(&path, &name)?;
    }
    Ok(())
}

/// How many commits of `branch` the current branch does not have: what a forced delete would drop.
#[tauri::command(async)]
pub fn git_branch_unmerged(path: String, branch: String) -> Result<u32, String> {
    known_branch(&path, &branch)?;
    let n = git(&path, &["rev-list", "--count", &branch, "--not", "HEAD"])?;
    n.trim().parse().map_err(|e| format!("{e}"))
}

/// Deletes a local branch other than the current one. Without `force` git keeps a branch whose commits are not merged.
/// Git also refuses a branch checked out in another worktree.
#[tauri::command(async)]
pub fn git_branch_delete(path: String, branch: String, force: bool) -> Result<(), String> {
    known_branch(&path, &branch)?;
    if branches(&path)?.current.as_deref() == Some(branch.as_str()) {
        return Err(tr("Không xoá được branch đang dùng.", "The branch in use cannot be deleted."));
    }
    git(&path, &["branch", if force { "-D" } else { "-d" }, &branch]).map(|_| ())
}

/// Settles a conflicted file with one side whole: `ours` (the current branch) or `theirs` (the branch merged in), and
/// marks it resolved.
#[tauri::command(async)]
pub fn git_resolve(path: String, file: String, side: String) -> Result<(), String> {
    if side != "ours" && side != "theirs" {
        return Err(format!("unknown side {side}"));
    }
    if file.starts_with('-') {
        return Err("bad file".into());
    }
    git(&path, &["checkout", &format!("--{side}"), "--", &file])?;
    git(&path, &["add", "--", &file]).map(|_| ())
}

/// Finishes a merge whose conflicts are all resolved, with git's own merge message. Git refuses while one is left.
#[tauri::command(async)]
pub fn git_merge_continue(path: String) -> Result<(), String> {
    git(&path, &["commit", "-q", "--no-edit"]).map(|_| ())
}

/// Writes the settled text of a conflicted file and stages it. Only a file that is there, inside the worktree (also
/// through a symlink), and never text that still holds a conflict marker.
#[tauri::command(async)]
pub fn git_write_resolved(path: String, file: String, text: String) -> Result<(), String> {
    // read_source checks the path the same way the Sources view does.
    super::diff::read_source(&path, &file)?;
    if text.lines().any(|l| ["<<<<<<<", "=======", ">>>>>>>"].iter().any(|m| l == *m || l.starts_with(&format!("{m} ")))) {
        return Err(tr("Còn dấu conflict trong file.", "The file still has conflict markers."));
    }
    let real = std::fs::canonicalize(std::path::Path::new(&path).join(&file)).map_err(|e| e.to_string())?;
    std::fs::write(&real, text).map_err(|e| e.to_string())?;
    git(&path, &["add", "--", &file]).map(|_| ())
}
