//! Worktrees: list, add (from the latest base), remove (a stale Claude lock dropped), rename a branch, the
//! primary kept at origin's tip, disk use.

use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::process::Command;

use serde::Serialize;
use tauri::AppHandle;

use crate::lang::tr;

use super::guard::{self, Who};
use super::lfs;
use super::*;

#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub path: String,
    /// None for a detached HEAD.
    pub branch: Option<String>,
    /// The first entry of `git worktree list` is the repo's own checkout.
    pub is_main: bool,
    /// The directory is gone but git still lists the worktree. Removing it only drops git's record.
    pub prunable: bool,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct WorktreeState {
    /// Uncommitted or untracked files.
    pub dirty: bool,
    /// Commits that no remote branch has.
    pub unpushed: bool,
    /// A submodule is checked out, or a folder holds a repo of its own. What is edited or committed inside is in neither field
    /// above, and is not stashed on removal.
    pub submodules: bool,
}

/// Top-level directory of the git repo that contains `path`.
#[tauri::command(async)]
pub fn repo_root(path: String) -> Result<String, String> {
    let args = ["rev-parse", "--show-toplevel"];
    // a folder that is refused has a repo: its own sentence says what to do
    if let Err(no) = guard::at(Path::new(&path), &args, Who::Auto)
        && no.refused
    {
        return Err(no.text);
    }
    git(&path, &args).or_else(|_| {
        // a git that does not work is said as that
        answers(&path, &args, Who::Auto)?;
        Err(tr(format!("Không phải git repo: {path}"), format!("Not a git repo: {path}")))
    })
}

pub(super) fn parse_worktrees(text: &str) -> Vec<Worktree> {
    let mut out = Vec::new();
    for block in text.split("\n\n") {
        let (mut path, mut branch, mut bare, mut prunable) = (None, None, false, false);
        for line in block.lines() {
            if let Some(p) = line.strip_prefix("worktree ") {
                path = Some(p.to_owned());
            } else if let Some(b) = line.strip_prefix("branch ") {
                branch = Some(b.strip_prefix("refs/heads/").unwrap_or(b).to_owned());
            } else if line == "bare" {
                bare = true;
            } else if line.starts_with("prunable") {
                prunable = true;
            }
        }
        if let (Some(path), false) = (path, bare) {
            let is_main = out.is_empty();
            out.push(Worktree { path, branch, is_main, prunable });
        }
    }
    out
}

pub(super) fn list_worktrees(repo: &str) -> Result<Vec<Worktree>, String> {
    Ok(parse_worktrees(&git(repo, &["worktree", "list", "--porcelain"])?))
}

pub(super) fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && !name.starts_with(['-', '.'])
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// Creates `<root>/<repo name>/<name>` on a new branch. An existing branch name is an error.
#[cfg(test)]
pub(super) fn add_worktree(repo: &str, root: &Path, name: &str, branch: &str) -> Result<Worktree, String> {
    add_worktree_from(repo, root, name, branch, None, Who::Press)
}

/// A new worktree with a new branch, started from `base` (a branch, tag or commit) or from HEAD when None.
/// A new worktree starts from origin's copy of `base`, fetched now, so it never starts from a stale local branch.
/// The local `base` is fast-forwarded to it as well: in the worktree that has it checked out, or as a plain ref.
/// Returns the ref to start from: `origin/<base>`, or `base` itself when origin has no such branch or `base` is not a
/// local branch (a commit, a tag). Offline, the last fetched `origin/<base>` is used.
/// `base` may name the local branch or `origin/<branch>`.
pub(super) fn latest_base(repo: &str, base: &str, who: Who) -> Result<String, String> {
    let run = |dir: &str, args: &[&str]| git_as(dir, args, who);
    // an error is not "there is no such ref": a new worktree would start from the wrong place
    let has = |r: &str| answers(repo, &["show-ref", "--verify", "--quiet", r], who);
    let name = base.strip_prefix("origin/").unwrap_or(base);
    // a plain name only
    if name.starts_with('-') {
        return Ok(base.to_owned());
    }
    let local = has(&format!("refs/heads/{name}"))?;
    if name == base && !local {
        return Ok(base.to_owned());
    }
    let _ = run(repo, &["fetch", "-q", "--", "origin", name]);
    let remote = format!("origin/{name}");
    if !has(&format!("refs/remotes/{remote}"))? {
        return Ok(base.to_owned());
    }
    // ff-only: a local branch with its own commits, or a checkout whose edits would be overwritten, stays as it is.
    if local {
        let list = run(repo, &["worktree", "list", "--porcelain"])?;
        match parse_worktrees(&list).into_iter().find(|w| w.branch.as_deref() == Some(name)) {
            // what nobody pressed may leave the branch behind
            Some(w) if who == Who::Auto => drop(timed_fast_forward(&w.path, &remote).map(|merge| merge.map(|merge| limit::output(merge, Path::new(&w.path), &["merge"], who)))),
            Some(w) => drop(run(&w.path, &["merge", "--ff-only", "-q", &remote])),
            None => drop(run(repo, &["fetch", "-q", ".", &format!("refs/remotes/{remote}:refs/heads/{name}")])),
        }
    }
    Ok(remote)
}

/// The fast-forward a timer does of the checkout `dir` to `target`, to be run. It runs no LFS filter, so it is left out (`None`)
/// where a filter would matter: where the commits change a `.gitattributes`, or a file a filter is set for. The branch then shows
/// as behind, and the owner's Pull brings it. `None` also where there is a filter and nothing to bring.
pub(crate) fn timed_fast_forward(dir: &str, target: &str) -> Result<Option<Command>, String> {
    let drivers = guard::drivers(Path::new(dir))?;
    let mut target = target.to_owned();
    if !drivers.is_empty() {
        // one commit for the look and for the merge: a fetch may move the name in between
        let both = git_as(dir, &["rev-parse", "HEAD", &format!("{target}^{{commit}}")], Who::Auto)?;
        let Some((head, id)) = both.split_once('\n') else { return Ok(None) };
        // nothing to bring: the timer's usual turn ends with this one git
        if head == id {
            return Ok(None);
        }
        target = id.to_owned();
        // from the top, as the names of the commits are
        let top = git_as(dir, &["rev-parse", "--show-toplevel"], Who::Auto)?;
        let names = git_as(&top, &["--no-optional-locks", "diff", "--name-only", "--no-renames", "-z", "HEAD", &target, "--"], Who::Auto)?;
        let paths: Vec<&str> = names.split_terminator('\0').collect();
        // by the attributes in the folder and by those in the index: the merge writes by the latter
        let filtered = |cached: &[&str]| {
            let run = |args: &[&str], input: Option<String>| run_in(Path::new(&top), &[&args[..1], cached, &args[1..]].concat(), input);
            lfs::with_filter(&run, &paths).map(|under| lfs::named(under, &drivers).is_some())
        };
        let attributes = |path: &&str| path.rsplit('/').next().is_some_and(|name| name.eq_ignore_ascii_case(".gitattributes"));
        if paths.iter().any(attributes) || filtered(&[])? || filtered(&["--cached"])? {
            return Ok(None);
        }
    }
    Ok(Some(guard::at_unfiltered(Path::new(dir), &["merge", "--ff-only", "-q", &target])?))
}

/// Keeps each repo's primary branch at origin's tip: fetch, then fast-forward only. One repo after another. A timer's call.
#[tauri::command]
pub async fn branch_sync(items: Vec<(String, String)>) -> Result<(), String> {
    off_workers(move || {
        for (repo, branch) in &items {
            // one repo that cannot be synced now does not hold up the others
            let _ = latest_base(repo, branch, Who::Auto);
        }
        Ok(())
    })
    .await
}

pub(super) fn add_worktree_from(repo: &str, root: &Path, name: &str, branch: &str, base: Option<&str>, who: Who) -> Result<Worktree, String> {
    let run = |args: &[&str]| git_as(repo, args, who);
    if let Some(b) = base {
        // A ref that looks like an option, or names no commit, is refused before git sees it.
        if b.starts_with('-') || !answers(repo, &["rev-parse", "--verify", "--quiet", &format!("{b}^{{commit}}")], who)? {
            return Err(tr(format!("Không thấy nhánh hoặc commit gốc: {b}"), format!("No such base branch or commit: {b}")));
        }
    }
    if !valid_name(name) {
        return Err(tr("Tên task chỉ gồm chữ, số, '-', '_', '.' và không bắt đầu bằng '-' hoặc '.'.", "A task name has only letters, digits, '-', '_' and '.', and does not start with '-' or '.'."));
    }
    if branch.starts_with('-') || !answers(repo, &["check-ref-format", "--branch", branch], who)? {
        return Err(tr(format!("Tên branch không hợp lệ: {branch}"), format!("Invalid branch name: {branch}")));
    }
    let repo_name = Path::new(repo)
        .file_name()
        .ok_or_else(|| tr("Đường dẫn repo không hợp lệ", "Invalid repo path"))?;
    let path = root.join(repo_name).join(name);
    if path.exists() {
        return Err(tr(format!("Đã có thư mục {}", path.display()), format!("Folder {} already exists", path.display())));
    }
    fs::create_dir_all(path.parent().expect("path has a parent")).map_err(|e| e.to_string())?;
    // `git worktree list` prints `C:/a/b` on Windows, and the app compares paths as text, so use that form here too.
    let path = path.to_string_lossy().into_owned();
    let path = if cfg!(windows) { path.replace('\\', "/") } else { path };
    // --no-track: starting from origin/<base> must not make <base> the new branch's upstream.
    let start = base.map(|b| latest_base(repo, b, who)).transpose()?;
    let mut args = vec!["worktree", "add", "--no-track", "-b", branch, &path];
    if let Some(s) = &start {
        args.push(s);
    }
    run(&args)?;
    copy_worktree_include(Path::new(repo), Path::new(&path));
    Ok(Worktree {
        path,
        branch: Some(branch.to_owned()),
        is_main: false,
        prunable: false,
    })
}

/// Copies the files named in `<repo>/.worktreeinclude` (one relative path per line, `#` comments) into a new
/// worktree, so untracked files such as `.env` come along. Never overwrites, never follows a symlink, and
/// skips anything missing or outside the repo. ponytail: plain file paths, best effort. Add globs and
/// directories if people list `node_modules`.
pub(super) fn copy_worktree_include(repo: &Path, wt: &Path) {
    let Ok(list) = fs::read_to_string(repo.join(".worktreeinclude")) else { return };
    for rel in list.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')) {
        let (from, to) = (repo.join(rel), wt.join(rel));
        let is_file = fs::symlink_metadata(&from).is_ok_and(|m| m.is_file());
        if !inside_worktree(rel) || !is_file || to.exists() {
            continue;
        }
        if let Some(dir) = to.parent() {
            let _ = fs::create_dir_all(dir);
        }
        if let Err(e) = fs::copy(&from, &to) {
            eprintln!("worktreeinclude: {rel}: {e}");
        }
    }
}

/// The submodules of the index that are checked out (each folder has a `.git`). Reads the index only.
fn checked_out(path: &str) -> Result<Vec<String>, String> {
    let list = git(path, &["ls-files", "-s", "-z"])?;
    let subs = super::hardened::listed_submodules(&list).map_err(|what| tr(format!("Không đọc được index của worktree: {what}"), format!("Cannot read the worktree's index: {what}")))?;
    Ok(subs.into_iter().filter(|sub| Path::new(path).join(sub).join(".git").symlink_metadata().is_ok()).map(|sub| sub.to_string()).collect())
}

/// Whether a folder of the worktree holds a repo of its own: a stash takes nothing of it, and a forced removal deletes it.
fn holds_own_repo(path: &str) -> Result<bool, String> {
    let own = |folder: &str| Path::new(path).join(folder).join(".git").symlink_metadata().is_ok();
    // one git does not track is named as a folder, and what is in it is not listed
    let others = git(path, &["--no-optional-locks", "ls-files", "--others", "--exclude-standard", "-z"])?;
    if others.split('\0').any(|e| e.ends_with('/') && own(e)) {
        return Ok(true);
    }
    // one in a folder git tracks is named nowhere: every folder above a tracked file is looked at, each once
    let tracked = git(path, &["ls-files", "-s", "-z"])?;
    let mut seen = std::collections::HashSet::new();
    for file in tracked.split('\0').filter_map(|entry| entry.split_once('\t')) {
        let mut at = file.1;
        while let Some((folder, _)) = at.rsplit_once('/') {
            if !seen.insert(folder) {
                break;
            }
            if own(folder) {
                return Ok(true);
            }
            at = folder;
        }
    }
    Ok(false)
}

pub(super) fn check_worktree(path: &str) -> Result<WorktreeState, String> {
    Ok(WorktreeState {
        // asked by the delete button alone
        // said in full: a config that hides untracked files would have the folder read as clean
        dirty: !press(path, &["--no-optional-locks", "status", "--porcelain", "-unormal"])?.is_empty(),
        unpushed: !git(path, &["rev-list", "--max-count=1", "HEAD", "--not", "--remotes"])?.is_empty(),
        submodules: !checked_out(path)?.is_empty() || holds_own_repo(path)?,
    })
}

/// Pid of the Claude Code session that locked a worktree, from git's lock reason:
/// "claude session <name> (pid 3600 start Tue Nov 17 01:39:53 2026)". None for any other lock.
pub(super) fn claude_lock_pid(reason: &str) -> Option<u32> {
    reason.strip_prefix("claude session ")?.rsplit_once("(pid ")?.1.split(' ').next()?.parse().ok()
}

/// ponytail: the pid alone, so a pid reused by another process reads as a running session; compare the lock's start time if that ever bites.
pub(super) fn pid_alive(pid: u32) -> bool {
    let mut cmd = Command::new(if cfg!(windows) { "tasklist" } else { "kill" });
    crate::platform::hide_window(&mut cmd);
    if cfg!(windows) {
        let out = cmd.args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"]).output();
        out.is_ok_and(|o| String::from_utf8_lossy(&o.stdout).contains(&format!("\"{pid}\"")))
    } else {
        cmd.args(["-0", &pid.to_string()]).stderr(std::process::Stdio::null()).status().is_ok_and(|s| s.success())
    }
}

/// Claude Code locks a worktree while a session works in it, and a session that was killed leaves its lock behind.
/// That stale lock is dropped. A running session keeps its worktree, and a lock from anyone else is left to git.
pub(super) fn drop_stale_lock(repo: &str, path: &str) -> Result<(), String> {
    let list = git(repo, &["worktree", "list", "--porcelain"])?;
    let entry = format!("worktree {path}");
    let reason = list.split("\n\n").find(|b| b.lines().next() == Some(&entry)).and_then(|b| b.lines().find_map(|l| l.strip_prefix("locked ")));
    match reason.and_then(claude_lock_pid) {
        Some(pid) if pid_alive(pid) => Err(tr(
            format!("Một phiên Claude đang chạy trong worktree này (pid {pid}). Thoát phiên đó rồi xóa lại."),
            format!("A Claude session is running in this worktree (pid {pid}). Exit it, then delete again."),
        )),
        Some(_) => press(repo, &["worktree", "unlock", "--", path]).map(|_| ()),
        None => Ok(()),
    }
}

/// Removes the worktree directory. The branch stays. Without `force`, git refuses a dirty tree.
/// With `force`, uncommitted work (untracked files included) is stashed first, so it survives in `git stash list`.
/// If the stash fails, nothing is removed. The stash holds nothing from inside a submodule, so a worktree with a checked-out one is
/// removed only with `force`: the page says beforehand what is lost (`WorktreeState::submodules`).
pub(super) fn remove_worktree(repo: &str, path: &str, force: bool) -> Result<(), String> {
    let name = match list_worktrees(repo)?.iter().find(|w| w.path == path) {
        None => return Err(tr("Không phải worktree của repo này.", "Not a worktree of this repo.")),
        Some(w) if w.is_main => return Err(tr("Không xóa được worktree chính của repo.", "The main worktree of the repo cannot be deleted.")),
        Some(w) => w.branch.clone().unwrap_or_else(|| path.to_owned()),
    };
    // ikeTerm does not look inside a submodule or a repo of its own, so it cannot say that removing loses nothing there
    if !force && Path::new(path).exists() && (!checked_out(path)?.is_empty() || holds_own_repo(path)?) {
        return Err(tr("Worktree này có submodule đã tải về hoặc một thư mục có repo git riêng; ikeTerm không xem bên trong nên không xoá.", "This worktree holds a checked-out submodule or a folder with a repo of its own; ikeTerm does not look inside it, so it does not remove it."));
    }
    drop_stale_lock(repo, path)?;
    // git looks at the worktree itself before it removes it, and by this config an untracked file would not be seen
    let mut args = vec!["-c", "status.showUntrackedFiles=normal", "worktree", "remove"];
    if force {
        args.push("--force");
        // A directory that is already gone has nothing to save. Ignored files are not saved.
        if Path::new(path).exists() {
            let message = format!("iketerm: before removing {name}");
            // The identity lets the stash commit on a machine with no git user configured.
            // a checked-out submodule is left out: the stash holds nothing from inside it, and git does not look there
            let left: Vec<String> = checked_out(path)?.iter().map(|sub| format!(":(top,exclude,literal){sub}")).collect();
            let mut stash = vec!["-c", "user.name=ikeTerm", "-c", "user.email=iketerm@localhost", "stash", "push", "--include-untracked", "-m", &message];
            if !left.is_empty() {
                stash.extend(["--", ":(top)"]);
                stash.extend(left.iter().map(String::as_str));
            }
            press(path, &stash)?;
        }
    }
    args.extend(["--", path]);
    press(repo, &args).map(|_| ())
}

#[tauri::command(async)]
pub fn worktree_list(repo: String) -> Result<Vec<Worktree>, String> {
    list_worktrees(&repo)
}

#[tauri::command]
pub async fn worktree_add(app: AppHandle, repo: String, name: String, branch: Option<String>, base: Option<String>, auto: bool) -> Result<Worktree, String> {
    let root = crate::config::worktree_root(&app)?;
    off_workers(move || add_worktree_from(&repo, &root, &name, branch.as_deref().unwrap_or(&name), base.as_deref().filter(|b| !b.is_empty()), Who::of(auto))).await
}

/// Renames the branch checked out in worktree `path` from `from` to `to`, only while it is still `from` and has no
/// upstream (never pushed), so nothing outside this Mac knows the old name. A taken `to` gets `-2`, `-3`… Returns the name used.
pub(super) fn rename_branch(path: &str, from: &str, to: &str, who: Who) -> Result<String, String> {
    let run = |args: &[&str]| git_as(path, args, who);
    if to.starts_with('-') || !answers(path, &["check-ref-format", "--branch", to], who)? {
        return Err(tr(format!("Tên branch không hợp lệ: {to}"), format!("Invalid branch name: {to}")));
    }
    let current = run(&["rev-parse", "--abbrev-ref", "HEAD"])?;
    if current.trim() != from {
        return Err(tr("Branch đã đổi, không đổi tên nữa.", "The branch changed; it is not renamed."));
    }
    if answers(path, &["rev-parse", "--verify", "--quiet", "@{u}"], who)? {
        return Err(tr("Branch đã push, không tự đổi tên.", "The branch was pushed; it is not renamed."));
    }
    let taken = |name: &str| answers(path, &["show-ref", "--verify", "--quiet", &format!("refs/heads/{name}")], who);
    let mut name = to.to_owned();
    for n in 2.. {
        if !taken(&name)? {
            break;
        }
        name = format!("{to}-{n}");
    }
    run(&["branch", "-m", "--", from, &name])?;
    Ok(name)
}

#[tauri::command(async)]
pub fn branch_rename(path: String, from: String, to: String, auto: bool) -> Result<String, String> {
    rename_branch(&path, &from, &to, Who::of(auto))
}

#[tauri::command(async)]
pub fn worktree_check(path: String) -> Result<WorktreeState, String> {
    check_worktree(&path)
}

#[tauri::command(async)]
pub fn worktree_remove(repo: String, path: String, force: bool) -> Result<(), String> {
    remove_worktree(&repo, &path, force)
}

/// Disk use of every file under `dir`, as `du` counts it: allocated blocks, each hard-linked file once.
/// Cargo hard-links its build output, so counting per link doubled `target/`. Symlinks are counted, not followed.
pub(super) fn dir_size(dir: &Path) -> u64 {
    let mut total = 0;
    let mut seen = std::collections::HashSet::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(entries) = fs::read_dir(&d) else { continue };
        for e in entries.flatten() {
            // `DirEntry::metadata` does not follow symlinks.
            let Ok(m) = e.metadata() else { continue };
            if m.is_dir() {
                stack.push(e.path());
            } else {
                total += disk_bytes(&m, &mut seen);
            }
        }
    }
    total
}

#[cfg(unix)]
pub(super) fn disk_bytes(m: &fs::Metadata, seen: &mut std::collections::HashSet<(u64, u64)>) -> u64 {
    use std::os::unix::fs::MetadataExt;
    if m.nlink() > 1 && !seen.insert((m.dev(), m.ino())) {
        return 0;
    }
    m.blocks() * 512
}

/// ponytail: apparent size on Windows, hard links counted per link. Use file IDs if a Windows worktree looks too big.
#[cfg(not(unix))]
pub(super) fn disk_bytes(m: &fs::Metadata, _seen: &mut std::collections::HashSet<(u64, u64)>) -> u64 {
    m.len()
}

/// Disk use of each worktree folder in bytes, one after another. A missing folder is left out.
#[tauri::command(async)]
pub fn worktree_disk(paths: Vec<String>) -> HashMap<String, u64> {
    paths.into_iter().filter(|p| Path::new(p).is_dir()).map(|p| (p.clone(), dir_size(Path::new(&p)))).collect()
}
