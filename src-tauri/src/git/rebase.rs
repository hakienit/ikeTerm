//! Rebase (plain, or with a plan of pick / reword / squash / fixup / drop in the user's order), what a rebase in progress
//! needs (continue, skip, abort), remote branches (check out, delete on origin), push with --force-with-lease, and tags.

use serde::{Deserialize, Serialize};

use crate::lang::tr;

use super::guard::Who;
use super::history::Commit;
use super::*;

/// A branch to rebase onto: one git lists, local or remote, never read as an option.
fn known_ref(path: &str, name: &str) -> Result<(), String> {
    let refs = git(path, &["for-each-ref", "--format=%(refname:short)", "refs/heads/", "refs/remotes/"])?;
    if name.starts_with('-') || !refs.lines().any(|r| r == name) {
        return Err(tr(format!("Không có branch {name}"), format!("No branch {name}")));
    }
    Ok(())
}

/// The commits a rebase onto `onto` would replay, oldest first.
#[tauri::command(async)]
pub fn git_rebase_commits(path: String, onto: String) -> Result<Vec<Commit>, String> {
    known_ref(&path, &onto)?;
    let out = git(&path, &["log", "--reverse", "--format=%H%x1f%P%x1f%an%x1f%ct%x1f%s%x1f%D%x1e", &format!("{onto}..HEAD")])?;
    Ok(super::history::parse_log(&out))
}

#[derive(Deserialize, Debug, Clone)]
pub struct RebaseStep {
    /// pick, reword, squash, fixup or drop.
    pub action: String,
    pub hash: String,
    /// The new message of a reword.
    pub message: Option<String>,
}

/// A rebase scratch file, under the repo's git dir so nothing lands in the worktree.
fn scratch(path: &str, name: &str) -> Result<std::path::PathBuf, String> {
    let dir = git(path, &["rev-parse", "--absolute-git-dir"])?;
    Ok(std::path::Path::new(dir.trim()).join(format!("iketerm-{name}")))
}

/// A path for a shell command line, in single quotes.
fn quoted(p: &std::path::Path) -> String {
    format!("'{}'", p.to_string_lossy().replace('\'', "'\\''"))
}

/// Rebases the current branch onto `onto`. With `plan`, the replay follows it: its order, and per commit pick, reword
/// (with the given message), squash or fixup into the one before, or drop. Every commit of the range must be in the plan
/// once. A rebase that stops on conflicts stays open for continue, skip or abort.
#[tauri::command(async)]
pub fn git_rebase(path: String, onto: String, plan: Option<Vec<RebaseStep>>) -> Result<(), String> {
    known_ref(&path, &onto)?;
    let Some(plan) = plan else {
        return press_env(&path, &["rebase", &onto], &[("GIT_EDITOR", "true")]).map(|_| ());
    };
    let range: Vec<String> = git_rebase_commits(path.clone(), onto.clone())?.into_iter().map(|c| c.hash).collect();
    let mut seen = std::collections::HashSet::new();
    let mut todo = String::new();
    let mut kept = 0;
    for (i, s) in plan.iter().enumerate() {
        if !range.contains(&s.hash) || !seen.insert(s.hash.clone()) {
            return Err(tr(format!("Commit {} không thuộc nhánh này.", s.hash), format!("Commit {} is not on this branch.", s.hash)));
        }
        match s.action.as_str() {
            "pick" | "drop" => todo += &format!("{} {}\n", s.action, s.hash),
            "squash" | "fixup" if kept == 0 => return Err(tr("Commit đầu không gộp vào đâu được.", "The first commit has nothing to fold into.")),
            "squash" | "fixup" => todo += &format!("{} {}\n", s.action, s.hash),
            "reword" => {
                // The new message goes through a file, so no editor opens and no quoting can break it.
                let msg = s.message.as_deref().map(str::trim).filter(|m| !m.is_empty()).ok_or_else(|| tr("Reword cần message mới.", "A reword needs a new message."))?;
                let file = scratch(&path, &format!("reword-{i}"))?;
                std::fs::write(&file, msg).map_err(|e| e.to_string())?;
                todo += &format!("pick {}\nexec git commit --amend --only --no-verify -q -F {}\n", s.hash, quoted(&file));
            }
            other => return Err(format!("unknown action {other}")),
        }
        if s.action != "drop" {
            kept += 1;
        }
    }
    if seen.len() != range.len() {
        return Err(tr("Kế hoạch thiếu commit của nhánh.", "The plan leaves out commits of the branch."));
    }
    let file = scratch(&path, "rebase-todo")?;
    std::fs::write(&file, todo).map_err(|e| e.to_string())?;
    // git runs the sequence editor with the todo's path: copying the plan over it is the whole edit.
    let editor = format!("cp {}", quoted(&file));
    press_env(&path, &["rebase", "-i", &onto], &[("GIT_SEQUENCE_EDITOR", &editor), ("GIT_EDITOR", "true")]).map(|_| ())
}

#[tauri::command(async)]
pub fn git_rebase_continue(path: String) -> Result<(), String> {
    press_env(&path, &["rebase", "--continue"], &[("GIT_EDITOR", "true")]).map(|_| ())
}

#[tauri::command(async)]
pub fn git_rebase_skip(path: String) -> Result<(), String> {
    press_env(&path, &["rebase", "--skip"], &[("GIT_EDITOR", "true")]).map(|_| ())
}

#[tauri::command(async)]
pub fn git_rebase_abort(path: String) -> Result<(), String> {
    press(&path, &["rebase", "--abort"]).map(|_| ())
}

/// A remote branch as `<remote>/<name>`, one git lists.
fn remote_branch(path: &str, full: &str) -> Result<(String, String), String> {
    let refs = git(path, &["for-each-ref", "--format=%(refname:short)", "refs/remotes/"])?;
    let Some((remote, name)) = split_remote(full).filter(|_| refs.lines().any(|r| r == full)) else {
        return Err(tr(format!("Không có branch remote {full}"), format!("No remote branch {full}")));
    };
    Ok((remote.to_owned(), name.to_owned()))
}

/// `<remote>/<name>`, each a plain name.
pub(super) fn split_remote(full: &str) -> Option<(&str, &str)> {
    full.split_once('/').filter(|(remote, name)| !remote.starts_with('-') && !name.is_empty() && !name.starts_with('-') && *name != "HEAD")
}

/// Makes a local branch that tracks `origin/x` and switches to it. Refused when a local `x` is there already.
#[tauri::command(async)]
pub fn git_checkout_remote(path: String, remote: String) -> Result<(), String> {
    let (_, name) = remote_branch(&path, &remote)?;
    if branches(&path)?.local.contains(&name) {
        return Err(tr(format!("Đã có branch {name} ở máy này."), format!("A local branch {name} is there already.")));
    }
    press(&path, &["switch", "-q", "-c", &name, "--track", &remote]).map(|_| ())
}

/// Deletes a branch on its remote: `git push <remote> --delete <name>`.
#[tauri::command(async)]
pub fn git_delete_remote_branch(path: String, remote: String) -> Result<(), String> {
    let (r, name) = remote_branch(&path, &remote)?;
    press(&path, &["push", "-q", &r, "--delete", &name]).map(|_| ())
}

/// Pushes over the upstream after a rewrite, only while it still is what this machine last saw (`--force-with-lease`).
#[tauri::command(async)]
pub fn git_push_force(path: String) -> Result<(), String> {
    press(&path, &["push", "-q", "--force-with-lease"]).map(|_| ())
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Tag {
    pub name: String,
    /// The commit it points at.
    pub hash: String,
    /// The note of an annotated tag, else the commit's subject.
    pub subject: String,
}

#[tauri::command(async)]
pub fn git_tags(path: String) -> Result<Vec<Tag>, String> {
    let out = git(&path, &["for-each-ref", "--sort=-creatordate", "--format=%(refname:short)%1f%(objectname)%1f%(*objectname)%1f%(contents:subject)", "refs/tags/"])?;
    let mut tags: Vec<Tag> = out
        .lines()
        .filter_map(|l| {
            let mut f = l.split('\x1f');
            let name = f.next()?.to_owned();
            let own = f.next()?.to_owned();
            // An annotated tag points at a tag object; `*objectname` is its commit.
            let peeled = f.next().unwrap_or("");
            Some(Tag { name, hash: if peeled.is_empty() { own } else { peeled.to_owned() }, subject: f.next().unwrap_or("").to_owned() })
        })
        .collect();
    tags.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(tags)
}

/// Tags commit `hash` as `name`: a lightweight tag, or an annotated one with `message`.
#[tauri::command(async)]
pub fn git_tag_create(path: String, name: String, hash: String, message: Option<String>) -> Result<(), String> {
    if name.starts_with('-') || !answers(&path, &["check-ref-format", &format!("refs/tags/{name}")], Who::Auto)? {
        return Err(tr(format!("Tên tag không hợp lệ: {name}"), format!("Invalid tag name: {name}")));
    }
    if !(4..=40).contains(&hash.len()) || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(tr(format!("Không phải hash commit: {hash}"), format!("Not a commit hash: {hash}")));
    }
    match message.map(|m| m.trim().to_owned()).filter(|m| !m.is_empty()) {
        Some(m) => press(&path, &["tag", "-a", &name, &hash, "-m", &m]),
        None => press(&path, &["tag", &name, &hash]),
    }
    .map(|_| ())
}

fn known_tag(path: &str, name: &str) -> Result<(), String> {
    if name.starts_with('-') || !git_tags(path.to_owned())?.iter().any(|t| t.name == name) {
        return Err(tr(format!("Không có tag {name}"), format!("No tag {name}")));
    }
    Ok(())
}

#[tauri::command(async)]
pub fn git_tag_push(path: String, name: String) -> Result<(), String> {
    known_tag(&path, &name)?;
    press(&path, &["push", "-q", "origin", &format!("refs/tags/{name}")]).map(|_| ())
}

/// Deletes a tag here, and on origin too with `remote`.
#[tauri::command(async)]
pub fn git_tag_delete(path: String, name: String, remote: bool) -> Result<(), String> {
    known_tag(&path, &name)?;
    if remote {
        press(&path, &["push", "-q", "origin", "--delete", &format!("refs/tags/{name}")])?;
    }
    press(&path, &["tag", "-d", &name]).map(|_| ())
}
