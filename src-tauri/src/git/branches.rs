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
}

pub(super) fn branches(path: &str) -> Result<Branches, String> {
    let local = git(path, &["--no-optional-locks", "branch", "--format=%(refname:short)"])?;
    Ok(Branches {
        current: git(path, &["symbolic-ref", "--short", "-q", "HEAD"]).ok().filter(|b| !b.is_empty()),
        local: local.lines().map(str::to_owned).collect(),
        merging: git(path, &["rev-parse", "-q", "--verify", "MERGE_HEAD"]).is_ok(),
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

/// Updates the remote branches. Changes nothing in the worktree.
#[tauri::command(async)]
pub fn git_fetch(path: String) -> Result<(), String> {
    git(&path, &["fetch", "-q", "--prune"]).map(|_| ())
}

/// Pulls the upstream only when it is a fast-forward, so a pull never starts a merge or a rebase.
#[tauri::command(async)]
pub fn git_pull(path: String) -> Result<(), String> {
    git(&path, &["pull", "-q", "--ff-only"]).map(|_| ())
}
