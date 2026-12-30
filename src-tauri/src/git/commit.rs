//! Changing a worktree: stage, unstage, discard, commit, push, stage a hunk, copy a change to another worktree.

use std::fs;
use std::path::Path;

use crate::lang::tr;

use super::guard::Who;
use super::*;

/// Copies one changed file of worktree `from` onto worktree `to` as a patch (`git diff`, then `git apply`).
/// Nothing is committed and `from` is left as it is. `git apply` changes nothing when the patch does not fit.
/// Refused when either path is not a worktree of the repo, when they are the same, or when `to` already changed the file.
pub(super) fn apply_change(repo: &str, from: &str, to: &str, file: &str, untracked: bool) -> Result<(), String> {
    if !inside_worktree(file) {
        return Err(tr(format!("Đường dẫn không hợp lệ: {file}"), format!("Invalid path: {file}")));
    }
    let worktrees = list_worktrees(repo)?;
    let live = |p: &str| worktrees.iter().any(|w| w.path == p && !w.prunable);
    if from == to || !live(from) || !live(to) {
        return Err(tr("Cần hai worktree khác nhau của cùng repo.", "Needs two different worktrees of the same repo."));
    }
    if !press(to, &["--no-optional-locks", "status", "--porcelain", "-unormal", "--", file])?.is_empty() {
        return Err(tr(format!("Worktree đích đã có thay đổi ở {file}."), format!("The target worktree already has changes in {file}.")));
    }
    let patch = if untracked { diff_untracked_bytes(from, "--binary", file, Who::Press)? } else { git_bytes_as(from, &["--no-optional-locks", "diff", "--binary", "--no-color", "HEAD", "--", file], &[], Who::Press)? };
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let patch_file = std::env::temp_dir().join(format!("iketerm-apply-{}-{nanos}.patch", std::process::id()));
    fs::write(&patch_file, &patch).map_err(|e| e.to_string())?;
    let applied = press(to, &["apply", &patch_file.to_string_lossy()]);
    let _ = fs::remove_file(&patch_file);
    applied.map(|_| ())
}

/// Checks every path, so a page cannot reach outside the worktree.
pub(super) fn checked(files: &[String]) -> Result<Vec<&str>, String> {
    files
        .iter()
        .map(|f| if inside_worktree(f) { Ok(f.as_str()) } else { Err(tr(format!("Đường dẫn không hợp lệ: {f}"), format!("Invalid path: {f}"))) })
        .collect()
}

/// `git add` of the files, or of every change when `files` is empty. Deletions are staged too.
pub(super) fn stage(path: &str, files: &[String]) -> Result<(), String> {
    let mut args = vec!["add", "-A", "--"];
    args.extend(if files.is_empty() { vec!["."] } else { checked(files)? });
    press(path, &args).map(|_| ())
}

/// Takes the files out of the index, or every file when `files` is empty. The working tree keeps the edits.
pub(super) fn unstage(path: &str, files: &[String]) -> Result<(), String> {
    let files = if files.is_empty() { vec!["."] } else { checked(files)? };
    let mut args = vec!["restore", "--staged", "--"];
    args.extend(&files);
    // A repo with no commit yet has no HEAD to restore from.
    press(path, &args).or_else(|_| press(path, &[["rm", "--cached", "-r", "-q", "--"].as_slice(), &files].concat())).map(|_| ())
}

/// Throws away the file's changes: back to HEAD, or deleted when git does not track it. Cannot be undone.
pub(super) fn discard(path: &str, file: &str, untracked: bool) -> Result<(), String> {
    checked(&[file.to_owned()])?;
    if untracked {
        let target = Path::new(path).join(file);
        // Only a plain file. A folder or a symlink is left alone.
        if !fs::symlink_metadata(&target).is_ok_and(|m| m.is_file()) {
            return Err(tr(format!("Không phải file: {file}"), format!("Not a file: {file}")));
        }
        return fs::remove_file(target).map_err(|e| e.to_string());
    }
    press(path, &["restore", "--source=HEAD", "--staged", "--worktree", "--", file]).map(|_| ())
}

/// Commits what is staged. The repo's own commit hooks run, as on the command line.
pub(super) fn commit(path: &str, message: &str) -> Result<String, String> {
    if message.trim().is_empty() {
        return Err(tr("Cần nội dung commit.", "A commit message is needed."));
    }
    press(path, &["commit", "-q", "-m", message])?;
    // the commit is made: a hash that cannot be read is no failure of it
    Ok(press(path, &["rev-parse", "--short", "HEAD"]).unwrap_or_default())
}

/// Pushes the current branch. A branch with no upstream goes to `origin` under its own name and tracks it.
pub(super) fn push(path: &str) -> Result<(), String> {
    // asked as a part of the press: on "no upstream" the push goes to another place, so that must be git's own answer
    let has_upstream = answers(path, &["rev-parse", "--verify", "--quiet", "@{u}"], Who::Press)?;
    let args: &[&str] = if has_upstream { &["push", "-q"] } else { &["push", "-q", "-u", "origin", "HEAD"] };
    press(path, args).map(|_| ())
}

/// Splits a one-file diff into its header (`diff --git` … `+++`) and its hunks, each starting at an `@@` line.
pub(super) fn split_hunks(diff: &str) -> (String, Vec<String>) {
    let mut header = String::new();
    let mut hunks: Vec<String> = Vec::new();
    for line in diff.split_inclusive('\n') {
        if line.starts_with("@@") {
            hunks.push(String::new());
        }
        match hunks.last_mut() {
            Some(h) => h.push_str(line),
            None => header.push_str(line),
        }
    }
    (header, hunks)
}

/// Stages hunk `index` of the file's unstaged diff, or with `unstage` takes hunk `index` of its staged diff back
/// out of the index. The working tree is never touched. Hunks count as `git diff` shows them, without `-w`.
pub(super) fn stage_hunk(path: &str, file: &str, index: usize, unstage: bool) -> Result<(), String> {
    checked(&[file.to_owned()])?;
    let mut args = vec!["--no-optional-locks", "diff", "--no-color"];
    if unstage {
        args.push("--cached");
    }
    args.extend(["--", file]);
    let bytes = git_bytes_as(path, &args, &[], Who::Press)?;
    let diff = String::from_utf8(bytes).map_err(|_| tr("File không phải văn bản UTF-8, hãy stage cả file.", "The file is not UTF-8 text. Stage the whole file."))?;
    let (header, hunks) = split_hunks(&diff);
    let hunk = hunks.get(index).ok_or_else(|| tr("Diff đã đổi, hãy thử lại.", "The diff changed. Try again."))?;
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let patch_file = std::env::temp_dir().join(format!("iketerm-hunk-{}-{nanos}.patch", std::process::id()));
    fs::write(&patch_file, format!("{header}{hunk}")).map_err(|e| e.to_string())?;
    let patch = patch_file.to_string_lossy().into_owned();
    let mut apply = vec!["apply", "--cached"];
    if unstage {
        apply.push("-R");
    }
    apply.push(&patch);
    let done = press(path, &apply);
    let _ = fs::remove_file(&patch_file);
    done.map(|_| ())
}

#[tauri::command(async)]
pub fn git_stage_hunk(path: String, file: String, index: usize, unstage: bool) -> Result<(), String> {
    stage_hunk(&path, &file, index, unstage)
}

#[tauri::command(async)]
pub fn git_stage(path: String, files: Vec<String>) -> Result<(), String> {
    stage(&path, &files)
}

#[tauri::command(async)]
pub fn git_unstage(path: String, files: Vec<String>) -> Result<(), String> {
    unstage(&path, &files)
}

#[tauri::command(async)]
pub fn git_discard(path: String, file: String, untracked: bool) -> Result<(), String> {
    discard(&path, &file, untracked)
}

#[tauri::command(async)]
pub fn git_commit(path: String, message: String) -> Result<String, String> {
    commit(&path, &message)
}

#[tauri::command(async)]
pub fn git_push(path: String) -> Result<(), String> {
    push(&path)
}

#[tauri::command(async)]
pub fn worktree_apply(repo: String, from: String, to: String, file: String, untracked: bool) -> Result<(), String> {
    apply_change(&repo, &from, &to, &file, untracked)
}
