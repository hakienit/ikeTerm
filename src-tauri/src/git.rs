use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::AppHandle;

use crate::pty::login_path;
use crate::lang::tr;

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
}

/// Runs `git -C path args…` and returns stdout without trailing whitespace. A failure returns git's own message.
fn git(path: &str, args: &[&str]) -> Result<String, String> {
    // Only the end is trimmed: `status --porcelain` lines start with a significant space.
    git_bytes(path, args).map(|out| String::from_utf8_lossy(&out).trim_end().to_owned())
}

/// Repo config cannot make a poll run a program: `core.fsmonitor` may name a hook command. Diffs also pass
/// `--no-ext-diff --no-textconv`, so `diff.external` and textconv drivers do not run either.
/// ponytail: also turns off git's built-in fsmonitor, so `git status` is slower on very large repos.
const SAFE: [&str; 2] = ["-c", "core.fsmonitor=false"];

/// Like `git`, but stdout comes back untouched. A patch needs its trailing whitespace and non-UTF-8 bytes.
fn git_bytes(path: &str, args: &[&str]) -> Result<Vec<u8>, String> {
    let mut cmd = Command::new("git");
    crate::platform::hide_window(&mut cmd);
    cmd.args(["-C", path]).args(SAFE).args(args);
    if let Some(p) = login_path() {
        cmd.env("PATH", p);
    }
    // A push that needs a password fails at once instead of waiting for a prompt nobody sees.
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    let out = cmd.output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_owned();
        return Err(if err.is_empty() { tr(format!("git {} lỗi", args.join(" ")), format!("git {} failed", args.join(" "))) } else { err });
    }
    Ok(out.stdout)
}

/// Top-level directory of the git repo that contains `path`.
#[tauri::command(async)]
pub fn repo_root(path: String) -> Result<String, String> {
    git(&path, &["rev-parse", "--show-toplevel"]).map_err(|_| tr(format!("Không phải git repo: {path}"), format!("Not a git repo: {path}")))
}

fn parse_worktrees(text: &str) -> Vec<Worktree> {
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

fn list_worktrees(repo: &str) -> Result<Vec<Worktree>, String> {
    Ok(parse_worktrees(&git(repo, &["worktree", "list", "--porcelain"])?))
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && !name.starts_with(['-', '.'])
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// Creates `<root>/<repo name>/<name>` on a new branch. An existing branch name is an error.
#[cfg(test)]
fn add_worktree(repo: &str, root: &Path, name: &str, branch: &str) -> Result<Worktree, String> {
    add_worktree_from(repo, root, name, branch, None)
}

/// A new worktree with a new branch, started from `base` (a branch, tag or commit) or from HEAD when None.
/// A new worktree starts from origin's copy of `base`, fetched now, so it never starts from a stale local branch.
/// The local `base` is fast-forwarded to it as well: in the worktree that has it checked out, or as a plain ref.
/// Returns the ref to start from: `origin/<base>`, or `base` itself when origin has no such branch or `base` is not a
/// local branch (a commit, a tag). Offline, the last fetched `origin/<base>` is used.
/// `base` may name the local branch or `origin/<branch>`.
fn latest_base(repo: &str, base: &str) -> String {
    let has = |r: &str| git(repo, &["show-ref", "--verify", "--quiet", r]).is_ok();
    let name = base.strip_prefix("origin/").unwrap_or(base);
    let local = has(&format!("refs/heads/{name}"));
    if name == base && !local {
        return base.to_owned();
    }
    let _ = git(repo, &["fetch", "-q", "origin", name]);
    let remote = format!("origin/{name}");
    if !has(&format!("refs/remotes/{remote}")) {
        return base.to_owned();
    }
    // ff-only: a local branch with its own commits, or a checkout whose edits would be overwritten, stays as it is.
    if local {
        match list_worktrees(repo).ok().and_then(|l| l.into_iter().find(|w| w.branch.as_deref() == Some(name))) {
            Some(w) => drop(git(&w.path, &["merge", "--ff-only", "-q", &remote])),
            None => drop(git(repo, &["fetch", "-q", ".", &format!("refs/remotes/{remote}:refs/heads/{name}")])),
        }
    }
    remote
}

/// Keeps each repo's primary branch at origin's tip: fetch, then fast-forward only. One repo after another.
#[tauri::command(async)]
pub fn branch_sync(items: Vec<(String, String)>) {
    for (repo, branch) in items {
        latest_base(&repo, &branch);
    }
}

/// origin's branches as `origin/<name>`, sorted, without `origin/HEAD`. Empty when there is no origin.
fn remote_branches(path: &str) -> Result<Vec<String>, String> {
    let out = git(path, &["--no-optional-locks", "for-each-ref", "--format=%(refname:short)", "refs/remotes/origin/"])?;
    Ok(out.lines().filter(|b| b.starts_with("origin/") && *b != "origin/HEAD").map(str::to_owned).collect())
}

#[tauri::command(async)]
pub fn git_remote_branches(path: String) -> Result<Vec<String>, String> {
    remote_branches(&path)
}

fn add_worktree_from(repo: &str, root: &Path, name: &str, branch: &str, base: Option<&str>) -> Result<Worktree, String> {
    if let Some(b) = base {
        // A ref that looks like an option, or names no commit, is refused before git sees it.
        if b.starts_with('-') || git(repo, &["rev-parse", "--verify", "--quiet", &format!("{b}^{{commit}}")]).is_err() {
            return Err(tr(format!("Không thấy nhánh hoặc commit gốc: {b}"), format!("No such base branch or commit: {b}")));
        }
    }
    if !valid_name(name) {
        return Err(tr("Tên task chỉ gồm chữ, số, '-', '_', '.' và không bắt đầu bằng '-' hoặc '.'.", "A task name has only letters, digits, '-', '_' and '.', and does not start with '-' or '.'."));
    }
    if branch.starts_with('-') || git(repo, &["check-ref-format", "--branch", branch]).is_err() {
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
    let start = base.map(|b| latest_base(repo, b));
    let mut args = vec!["worktree", "add", "--no-track", "-b", branch, &path];
    if let Some(s) = &start {
        args.push(s);
    }
    git(repo, &args)?;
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
fn copy_worktree_include(repo: &Path, wt: &Path) {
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

fn check_worktree(path: &str) -> Result<WorktreeState, String> {
    Ok(WorktreeState {
        dirty: !git(path, &["status", "--porcelain"])?.is_empty(),
        unpushed: !git(path, &["rev-list", "--max-count=1", "HEAD", "--not", "--remotes"])?.is_empty(),
    })
}

#[derive(Serialize, Debug, PartialEq, Default)]
pub struct WorktreeStatus {
    /// Modified, staged, untracked and conflicted entries.
    pub changed: u32,
    /// Commits ahead of and behind upstream. None when the branch has no upstream.
    pub ahead: Option<u32>,
    pub behind: Option<u32>,
}

/// Parses `git status --porcelain=v2 --branch`. Header lines start with '#'; every other line is one entry.
fn parse_status(text: &str) -> WorktreeStatus {
    let mut status = WorktreeStatus::default();
    for line in text.lines() {
        if let Some(ab) = line.strip_prefix("# branch.ab ") {
            let mut n = ab.split(' ').map(|part| part[1..].parse::<u32>().ok());
            (status.ahead, status.behind) = (n.next().flatten(), n.next().flatten());
        } else if !line.starts_with('#') && !line.is_empty() {
            status.changed += 1;
        }
    }
    status
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Change {
    pub path: String,
    /// `M` modified, `A` added, `D` deleted, `R` renamed, `U` conflicted, `?` untracked.
    pub status: char,
    /// Something of the file is in the index, ready to commit.
    pub staged: bool,
    /// The working tree differs from the index: an edit not staged yet, or an untracked file.
    pub unstaged: bool,
}

/// Parses `git status --porcelain=v1 -uall -z`. Each entry is `XY path`; a rename or copy is followed by its old path.
fn parse_changes(text: &str) -> Vec<Change> {
    let mut out = Vec::new();
    let mut parts = text.split('\0');
    while let Some(entry) = parts.next() {
        let (Some(xy), Some(path)) = (entry.get(..2), entry.get(3..)) else { continue };
        let (x, y) = (xy.as_bytes()[0] as char, xy.as_bytes()[1] as char);
        if matches!(x, 'R' | 'C') {
            parts.next();
        }
        let status = match (x, y) {
            ('?', _) => '?',
            ('U', _) | (_, 'U') | ('A', 'A') | ('D', 'D') => 'U',
            ('R' | 'C', _) => 'R',
            ('A', _) => 'A',
            ('D', _) | (_, 'D') => 'D',
            _ => 'M',
        };
        let conflicted = status == 'U';
        out.push(Change { path: path.to_owned(), status, staged: !conflicted && !matches!(x, ' ' | '?'), unstaged: conflicted || y != ' ' });
    }
    out
}

const MAX_DIFF_BYTES: usize = 200_000;

/// Only paths inside the worktree: no absolute path, no `..`.
fn inside_worktree(file: &str) -> bool {
    let p = Path::new(file);
    !file.is_empty() && p.is_relative() && p.components().all(|c| matches!(c, std::path::Component::Normal(_)))
}

const MAX_SOURCE_BYTES: u64 = 1_000_000;

/// Text of one file of the worktree, for the Sources view. Nothing outside the worktree is read, also not through a symlink.
fn read_source(path: &str, file: &str) -> Result<String, String> {
    let invalid = || tr(format!("Đường dẫn không hợp lệ: {file}"), format!("Invalid path: {file}"));
    if !inside_worktree(file) {
        return Err(invalid());
    }
    let root = fs::canonicalize(path).map_err(|e| e.to_string())?;
    let real = fs::canonicalize(root.join(file)).map_err(|_| tr("File không còn trên đĩa.", "The file is no longer on disk."))?;
    if !real.starts_with(&root) {
        return Err(invalid());
    }
    let meta = fs::metadata(&real).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err(invalid());
    }
    if meta.len() > MAX_SOURCE_BYTES {
        let kb = meta.len() / 1000;
        return Err(tr(format!("File quá lớn để xem ({kb} KB)."), format!("The file is too large to show ({kb} KB).")));
    }
    let bytes = fs::read(&real).map_err(|e| e.to_string())?;
    if bytes.contains(&0) {
        return Err(tr("File nhị phân, không xem được.", "A binary file cannot be shown."));
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// `git diff --no-index <flag> /dev/null file`: an untracked file against nothing.
fn diff_untracked(path: &str, flag: &str, file: &str) -> Result<String, String> {
    diff_untracked_bytes(path, flag, file).map(|out| String::from_utf8_lossy(&out).into_owned())
}

fn diff_untracked_bytes(path: &str, flag: &str, file: &str) -> Result<Vec<u8>, String> {
    // `--no-index` exits 1 when the files differ, so git() would call that a failure.
    let mut cmd = Command::new("git");
    crate::platform::hide_window(&mut cmd);
    cmd.args(["-C", path]).args(SAFE).args(["diff", "--no-ext-diff", "--no-textconv", "--no-index", flag, "--", "/dev/null", file]);
    if let Some(p) = login_path() {
        cmd.env("PATH", p);
    }
    let out = cmd.output().map_err(|e| e.to_string())?;
    if out.status.code().is_none_or(|c| c > 1) {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_owned());
    }
    Ok(out.stdout)
}

#[derive(Serialize, Debug, PartialEq, Default)]
pub struct DiffStat {
    pub files: u32,
    pub added: u32,
    pub removed: u32,
}

/// Adds up `git diff --numstat` lines (`added<TAB>removed<TAB>path`). A binary file shows `-` and counts as a file with no lines.
fn parse_numstat(text: &str, stat: &mut DiffStat) {
    for line in text.lines() {
        let mut cols = line.split('\t');
        let (Some(a), Some(r), Some(_)) = (cols.next(), cols.next(), cols.next()) else { continue };
        stat.files += 1;
        stat.added += a.parse().unwrap_or(0);
        stat.removed += r.parse().unwrap_or(0);
    }
}

/// What a worktree changed since it left the repo's own HEAD: commits and uncommitted work, untracked files included.
fn diff_stat(repo: &str, path: &str) -> Result<DiffStat, String> {
    let base = git(path, &["merge-base", "HEAD", &git(repo, &["rev-parse", "HEAD"])?])?;
    let mut stat = DiffStat::default();
    parse_numstat(&git(path, &["--no-optional-locks", "diff", "--no-ext-diff", "--no-textconv", "--numstat", &base])?, &mut stat);
    for change in parse_changes(&git(path, &["--no-optional-locks", "status", "--porcelain=v1", "-uall", "-z"])?) {
        if change.status == '?' && inside_worktree(&change.path) {
            parse_numstat(&diff_untracked(path, "--numstat", &change.path)?, &mut stat);
        }
    }
    Ok(stat)
}

/// Diff of one file against HEAD. An untracked file is diffed against nothing, so it shows as all added.
/// `ignore_ws` hides lines that differ only in whitespace (`git diff -w`). An untracked file is all new lines, so it has no effect there.
/// `side` None diffs against HEAD. `Some(true)` is what is staged (index against HEAD), `Some(false)` what is not
/// staged yet (working tree against index). The panel shows one side, so its hunks can be staged or unstaged.
fn file_diff_side(path: &str, file: &str, untracked: bool, ignore_ws: bool, side: Option<bool>) -> Result<String, String> {
    if !inside_worktree(file) {
        return Err(tr(format!("Đường dẫn không hợp lệ: {file}"), format!("Invalid path: {file}")));
    }
    let text = if untracked {
        diff_untracked(path, "--no-color", file)?
    } else {
        let mut args = vec!["--no-optional-locks", "diff", "--no-ext-diff", "--no-textconv", "--no-color"];
        if ignore_ws {
            args.push("-w");
        }
        match side {
            None => args.push("HEAD"),
            Some(true) => args.push("--cached"),
            Some(false) => {}
        }
        args.extend(["--", file]);
        git(path, &args)?
    };
    Ok(match text.char_indices().nth(MAX_DIFF_BYTES) {
        Some((i, _)) => tr(format!("{}\n… cắt bớt, diff quá dài", &text[..i]), format!("{}\n… truncated, the diff is too long", &text[..i])),
        None => text,
    })
}

/// Pid of the Claude Code session that locked a worktree, from git's lock reason:
/// "claude session <name> (pid 3600 start Tue Nov 17 01:39:53 2026)". None for any other lock.
fn claude_lock_pid(reason: &str) -> Option<u32> {
    reason.strip_prefix("claude session ")?.rsplit_once("(pid ")?.1.split(' ').next()?.parse().ok()
}

/// ponytail: the pid alone, so a pid reused by another process reads as a running session; compare the lock's start time if that ever bites.
fn pid_alive(pid: u32) -> bool {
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
fn drop_stale_lock(repo: &str, path: &str) -> Result<(), String> {
    let list = git(repo, &["worktree", "list", "--porcelain"])?;
    let entry = format!("worktree {path}");
    let reason = list.split("\n\n").find(|b| b.lines().next() == Some(&entry)).and_then(|b| b.lines().find_map(|l| l.strip_prefix("locked ")));
    match reason.and_then(claude_lock_pid) {
        Some(pid) if pid_alive(pid) => Err(tr(
            format!("Một phiên Claude đang chạy trong worktree này (pid {pid}). Thoát phiên đó rồi xóa lại."),
            format!("A Claude session is running in this worktree (pid {pid}). Exit it, then delete again."),
        )),
        Some(_) => git(repo, &["worktree", "unlock", "--", path]).map(|_| ()),
        None => Ok(()),
    }
}

/// Removes the worktree directory. The branch stays. Without `force`, git refuses a dirty tree.
/// With `force`, uncommitted work (untracked files included) is stashed first, so it survives in `git stash list`.
/// If the stash fails, nothing is removed.
fn remove_worktree(repo: &str, path: &str, force: bool) -> Result<(), String> {
    let name = match list_worktrees(repo)?.iter().find(|w| w.path == path) {
        None => return Err(tr("Không phải worktree của repo này.", "Not a worktree of this repo.")),
        Some(w) if w.is_main => return Err(tr("Không xóa được worktree chính của repo.", "The main worktree of the repo cannot be deleted.")),
        Some(w) => w.branch.clone().unwrap_or_else(|| path.to_owned()),
    };
    drop_stale_lock(repo, path)?;
    let mut args = vec!["worktree", "remove"];
    if force {
        args.push("--force");
        // A directory that is already gone has nothing to save. Ignored files are not saved.
        if Path::new(path).exists() {
            let message = format!("iketerm: before removing {name}");
            // The identity lets the stash commit on a machine with no git user configured.
            git(path, &["-c", "user.name=ikeTerm", "-c", "user.email=iketerm@localhost", "stash", "push", "--include-untracked", "-m", &message])?;
        }
    }
    args.extend(["--", path]);
    git(repo, &args).map(|_| ())
}

/// Copies one changed file of worktree `from` onto worktree `to` as a patch (`git diff`, then `git apply`).
/// Nothing is committed and `from` is left as it is. `git apply` changes nothing when the patch does not fit.
/// Refused when either path is not a worktree of the repo, when they are the same, or when `to` already changed the file.
fn apply_change(repo: &str, from: &str, to: &str, file: &str, untracked: bool) -> Result<(), String> {
    if !inside_worktree(file) {
        return Err(tr(format!("Đường dẫn không hợp lệ: {file}"), format!("Invalid path: {file}")));
    }
    let worktrees = list_worktrees(repo)?;
    let live = |p: &str| worktrees.iter().any(|w| w.path == p && !w.prunable);
    if from == to || !live(from) || !live(to) {
        return Err(tr("Cần hai worktree khác nhau của cùng repo.", "Needs two different worktrees of the same repo."));
    }
    if !git(to, &["--no-optional-locks", "status", "--porcelain", "--", file])?.is_empty() {
        return Err(tr(format!("Worktree đích đã có thay đổi ở {file}."), format!("The target worktree already has changes in {file}.")));
    }
    let patch = if untracked { diff_untracked_bytes(from, "--binary", file)? } else { git_bytes(from, &["--no-optional-locks", "diff", "--no-ext-diff", "--no-textconv", "--binary", "--no-color", "HEAD", "--", file])? };
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let patch_file = std::env::temp_dir().join(format!("iketerm-apply-{}-{nanos}.patch", std::process::id()));
    fs::write(&patch_file, &patch).map_err(|e| e.to_string())?;
    let applied = git(to, &["apply", &patch_file.to_string_lossy()]);
    let _ = fs::remove_file(&patch_file);
    applied.map(|_| ())
}

/// Checks every path, so a page cannot reach outside the worktree.
fn checked(files: &[String]) -> Result<Vec<&str>, String> {
    files
        .iter()
        .map(|f| if inside_worktree(f) { Ok(f.as_str()) } else { Err(tr(format!("Đường dẫn không hợp lệ: {f}"), format!("Invalid path: {f}"))) })
        .collect()
}

/// `git add` of the files, or of every change when `files` is empty. Deletions are staged too.
fn stage(path: &str, files: &[String]) -> Result<(), String> {
    let mut args = vec!["add", "-A", "--"];
    args.extend(if files.is_empty() { vec!["."] } else { checked(files)? });
    git(path, &args).map(|_| ())
}

/// Takes the files out of the index, or every file when `files` is empty. The working tree keeps the edits.
fn unstage(path: &str, files: &[String]) -> Result<(), String> {
    let files = if files.is_empty() { vec!["."] } else { checked(files)? };
    let mut args = vec!["restore", "--staged", "--"];
    args.extend(&files);
    // A repo with no commit yet has no HEAD to restore from.
    git(path, &args).or_else(|_| git(path, &[["rm", "--cached", "-r", "-q", "--"].as_slice(), &files].concat())).map(|_| ())
}

/// Throws away the file's changes: back to HEAD, or deleted when git does not track it. Cannot be undone.
fn discard(path: &str, file: &str, untracked: bool) -> Result<(), String> {
    checked(&[file.to_owned()])?;
    if untracked {
        let target = Path::new(path).join(file);
        // Only a plain file. A folder or a symlink is left alone.
        if !fs::symlink_metadata(&target).is_ok_and(|m| m.is_file()) {
            return Err(tr(format!("Không phải file: {file}"), format!("Not a file: {file}")));
        }
        return fs::remove_file(target).map_err(|e| e.to_string());
    }
    git(path, &["restore", "--source=HEAD", "--staged", "--worktree", "--", file]).map(|_| ())
}

/// Commits what is staged. The repo's own commit hooks run, as on the command line.
fn commit(path: &str, message: &str) -> Result<String, String> {
    if message.trim().is_empty() {
        return Err(tr("Cần nội dung commit.", "A commit message is needed."));
    }
    git(path, &["commit", "-q", "-m", message])?;
    git(path, &["rev-parse", "--short", "HEAD"])
}

/// Pushes the current branch. A branch with no upstream goes to `origin` under its own name and tracks it.
fn push(path: &str) -> Result<(), String> {
    let has_upstream = git(path, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).is_ok();
    let args: &[&str] = if has_upstream { &["push", "-q"] } else { &["push", "-q", "-u", "origin", "HEAD"] };
    git(path, args).map(|_| ())
}

/// Splits a one-file diff into its header (`diff --git` … `+++`) and its hunks, each starting at an `@@` line.
fn split_hunks(diff: &str) -> (String, Vec<String>) {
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
fn stage_hunk(path: &str, file: &str, index: usize, unstage: bool) -> Result<(), String> {
    checked(&[file.to_owned()])?;
    let mut args = vec!["--no-optional-locks", "diff", "--no-ext-diff", "--no-textconv", "--no-color"];
    if unstage {
        args.push("--cached");
    }
    args.extend(["--", file]);
    let bytes = git_bytes(path, &args)?;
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
    let done = git(path, &apply);
    let _ = fs::remove_file(&patch_file);
    done.map(|_| ())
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

fn branches(path: &str) -> Result<Branches, String> {
    let local = git(path, &["--no-optional-locks", "branch", "--format=%(refname:short)"])?;
    Ok(Branches {
        current: git(path, &["symbolic-ref", "--short", "-q", "HEAD"]).ok().filter(|b| !b.is_empty()),
        local: local.lines().map(str::to_owned).collect(),
        merging: git(path, &["rev-parse", "-q", "--verify", "MERGE_HEAD"]).is_ok(),
    })
}

/// Only a branch git lists, so a name cannot be read as an option.
fn known_branch(path: &str, branch: &str) -> Result<(), String> {
    if branch.starts_with('-') || !branches(path)?.local.iter().any(|b| b == branch) {
        return Err(tr(format!("Không có branch {branch}"), format!("No branch {branch}")));
    }
    Ok(())
}

/// Checks out another local branch. Git refuses when uncommitted work would be overwritten,
/// or when another worktree has the branch checked out.
fn switch(path: &str, branch: &str) -> Result<(), String> {
    known_branch(path, branch)?;
    git(path, &["switch", "-q", branch]).map(|_| ())
}

/// Merges a local branch into the current one. On conflicts the merge stays open: the files show as conflicted,
/// and the user fixes and commits them, or aborts.
fn merge(path: &str, branch: &str) -> Result<(), String> {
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

#[tauri::command(async)]
pub fn worktree_list(repo: String) -> Result<Vec<Worktree>, String> {
    list_worktrees(&repo)
}

#[tauri::command(async)]
pub fn worktree_add(app: AppHandle, repo: String, name: String, branch: Option<String>, base: Option<String>) -> Result<Worktree, String> {
    let root = crate::config::worktree_root(&app)?;
    add_worktree_from(&repo, &root, &name, branch.as_deref().unwrap_or(&name), base.as_deref().filter(|b| !b.is_empty()))
}

/// Renames the branch checked out in worktree `path` from `from` to `to`, only while it is still `from` and has no
/// upstream (never pushed), so nothing outside this Mac knows the old name. A taken `to` gets `-2`, `-3`… Returns the name used.
fn rename_branch(path: &str, from: &str, to: &str) -> Result<String, String> {
    if to.starts_with('-') || git(path, &["check-ref-format", "--branch", to]).is_err() {
        return Err(tr(format!("Tên branch không hợp lệ: {to}"), format!("Invalid branch name: {to}")));
    }
    let current = git(path, &["rev-parse", "--abbrev-ref", "HEAD"])?;
    if current.trim() != from {
        return Err(tr("Branch đã đổi, không đổi tên nữa.", "The branch changed; it is not renamed."));
    }
    if git(path, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).is_ok() {
        return Err(tr("Branch đã push, không tự đổi tên.", "The branch was pushed; it is not renamed."));
    }
    let taken = |name: &str| git(path, &["show-ref", "--verify", "--quiet", &format!("refs/heads/{name}")]).is_ok();
    let mut name = to.to_owned();
    for n in 2.. {
        if !taken(&name) {
            break;
        }
        name = format!("{to}-{n}");
    }
    git(path, &["branch", "-m", from, &name])?;
    Ok(name)
}

#[tauri::command(async)]
pub fn branch_rename(path: String, from: String, to: String) -> Result<String, String> {
    rename_branch(&path, &from, &to)
}

#[tauri::command(async)]
pub fn worktree_check(path: String) -> Result<WorktreeState, String> {
    check_worktree(&path)
}

#[tauri::command(async)]
pub fn worktree_remove(repo: String, path: String, force: bool) -> Result<(), String> {
    remove_worktree(&repo, &path, force)
}

/// Status of each path, one after another so many agents do not start many git processes at once.
/// A path that fails (moved or deleted) is left out of the result.
#[tauri::command(async)]
pub fn worktree_status(paths: Vec<String>) -> HashMap<String, WorktreeStatus> {
    // eight git processes at a time: 10 repos with a few worktrees each ran 20 to 30 of them one after another
    paths
        .chunks(8)
        .flat_map(|chunk| {
            std::thread::scope(|s| {
                let jobs: Vec<_> = chunk
                    .iter()
                    .map(|path| s.spawn(move || git(path, &["--no-optional-locks", "status", "--porcelain=v2", "--branch"]).ok().map(|t| (path.clone(), parse_status(&t)))))
                    .collect();
                jobs.into_iter().filter_map(|j| j.join().ok().flatten()).collect::<Vec<_>>()
            })
        })
        .collect()
}

#[tauri::command(async)]
pub fn worktree_changes(path: String) -> Result<Vec<Change>, String> {
    Ok(parse_changes(&git(&path, &["--no-optional-locks", "status", "--porcelain=v1", "-uall", "-z"])?))
}

/// Tracked and untracked files of the worktree, relative to it. Ignored files are left out.
#[tauri::command(async)]
pub fn worktree_files(path: String) -> Result<Vec<String>, String> {
    let out = git(&path, &["--no-optional-locks", "ls-files", "--cached", "--others", "--exclude-standard", "-z"])?;
    Ok(out.split('\0').filter(|f| !f.is_empty()).map(str::to_owned).collect())
}

#[tauri::command(async)]
pub fn file_read(path: String, file: String) -> Result<String, String> {
    read_source(&path, &file)
}

#[tauri::command(async)]
pub fn file_diff(path: String, file: String, untracked: bool, ignore_ws: bool, staged: Option<bool>) -> Result<String, String> {
    file_diff_side(&path, &file, untracked, ignore_ws, staged)
}

/// Disk use of every file under `dir`, as `du` counts it: allocated blocks, each hard-linked file once.
/// Cargo hard-links its build output, so counting per link doubled `target/`. Symlinks are counted, not followed.
fn dir_size(dir: &Path) -> u64 {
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
fn disk_bytes(m: &fs::Metadata, seen: &mut std::collections::HashSet<(u64, u64)>) -> u64 {
    use std::os::unix::fs::MetadataExt;
    if m.nlink() > 1 && !seen.insert((m.dev(), m.ino())) {
        return 0;
    }
    m.blocks() * 512
}

/// ponytail: apparent size on Windows, hard links counted per link. Use file IDs if a Windows worktree looks too big.
#[cfg(not(unix))]
fn disk_bytes(m: &fs::Metadata, _seen: &mut std::collections::HashSet<(u64, u64)>) -> u64 {
    m.len()
}

/// Disk use of each worktree folder in bytes, one after another. A missing folder is left out.
#[tauri::command(async)]
pub fn worktree_disk(paths: Vec<String>) -> HashMap<String, u64> {
    paths.into_iter().filter(|p| Path::new(p).is_dir()).map(|p| (p.clone(), dir_size(Path::new(&p)))).collect()
}

/// Diff size of each worktree against `repo`'s HEAD, one after another. A path that fails is left out.
#[tauri::command(async)]
pub fn worktree_diffstat(repo: String, paths: Vec<String>) -> HashMap<String, DiffStat> {
    paths
        .into_iter()
        .filter_map(|path| Some((path.clone(), diff_stat(&repo, &path).ok()?)))
        .collect()
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    pub ok: bool,
    pub timed_out: bool,
    /// Last part of stdout then stderr.
    pub tail: String,
}

const CHECK_TIMEOUT: Duration = Duration::from_secs(300);
const TAIL_BYTES: usize = 2000;

fn tail(bytes: &[u8]) -> String {
    String::from_utf8_lossy(&bytes[bytes.len().saturating_sub(TAIL_BYTES)..]).into_owned()
}

fn drain(mut pipe: impl Read + Send + 'static, index: usize, tx: mpsc::Sender<(usize, Vec<u8>)>) {
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = pipe.read_to_end(&mut buf);
        let _ = tx.send((index, buf));
    });
}

/// Runs `command` through the shell in `path`. Past `timeout` the shell is killed.
/// ponytail: only the shell dies, not what it started. Put the check in its own process group if that leaks.
fn run_check(path: &str, command: &str, timeout: Duration) -> Result<CheckResult, String> {
    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.args(["/C", command]);
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", command]);
        c
    };
    crate::platform::hide_window(&mut cmd);
    cmd.current_dir(path).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Some(p) = login_path() {
        cmd.env("PATH", p);
    }
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    // Readers run apart so a full pipe cannot stall the child.
    let (tx, rx) = mpsc::channel();
    drain(child.stdout.take().expect("stdout is piped"), 0, tx.clone());
    drain(child.stderr.take().expect("stderr is piped"), 1, tx);
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if start.elapsed() >= timeout {
            let _ = child.kill();
            let _ = child.wait();
            return Ok(CheckResult { ok: false, timed_out: true, tail: String::new() });
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    // A leftover background process can keep a pipe open, so do not wait for the readers for long.
    let mut out = [Vec::new(), Vec::new()];
    for _ in 0..2 {
        if let Ok((i, buf)) = rx.recv_timeout(Duration::from_secs(2)) {
            out[i] = buf;
        }
    }
    Ok(CheckResult { ok: status.success(), timed_out: false, tail: tail(&[out[0].as_slice(), out[1].as_slice()].concat()) })
}

/// Commands guessed from the files at a repo's root, used when config.json leaves `worktreePostCreate` or `compareCommand` empty.
/// Each command is a fixed string from the table below; nothing from the repo's files is run as given.
#[derive(Serialize, Debug, PartialEq, Default)]
pub struct RepoScripts {
    pub install: Option<String>,
    pub test: Option<String>,
}

/// npm writes this test script into a new package.json; it only fails.
const NPM_PLACEHOLDER_TEST: &str = "no test specified";

fn detect_scripts(dir: &Path) -> RepoScripts {
    let has = |name: &str| dir.join(name).exists();
    let both = |install: Option<&str>, test: Option<&str>| RepoScripts { install: install.map(str::to_string), test: test.map(str::to_string) };
    if has("package.json") {
        let pm = [("pnpm-lock.yaml", "pnpm"), ("yarn.lock", "yarn"), ("bun.lock", "bun"), ("bun.lockb", "bun")]
            .iter()
            .find(|(lock, _)| has(lock))
            .map_or("npm", |(_, pm)| pm);
        let test = fs::read_to_string(dir.join("package.json"))
            .ok()
            .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
            .and_then(|v| v["scripts"]["test"].as_str().map(|t| !t.contains(NPM_PLACEHOLDER_TEST)))
            .unwrap_or(false);
        // `bun test` runs Bun's own runner, so the script goes through `bun run`.
        let run_test = if pm == "bun" { "bun run test".to_string() } else { format!("{pm} test") };
        return RepoScripts { install: Some(format!("{pm} install")), test: test.then_some(run_test) };
    }
    if has("Cargo.toml") {
        return both(None, Some("cargo test"));
    }
    if has("go.mod") {
        return both(Some("go mod download"), Some("go test ./..."));
    }
    if has("uv.lock") {
        return both(Some("uv sync"), Some("uv run pytest"));
    }
    if has("poetry.lock") {
        return both(Some("poetry install"), Some("poetry run pytest"));
    }
    RepoScripts::default()
}

#[tauri::command(async)]
pub fn repo_scripts(path: String) -> RepoScripts {
    detect_scripts(Path::new(&path))
}

/// Runs the `compareCommand` from config.json in a worktree, or the test command guessed from the worktree when it is empty.
/// The command comes from the file or the fixed table, never from the page.
#[tauri::command(async)]
pub fn worktree_run_check(app: AppHandle, path: String) -> Result<CheckResult, String> {
    let set = crate::config::compare_command(&app)?;
    let command = match set.trim() {
        "" => detect_scripts(Path::new(&path)).test,
        _ => Some(set),
    };
    let Some(command) = command else {
        return Err(tr("Không nhận ra lệnh kiểm tra của repo này. Đặt lệnh trong Cài đặt > Worktree.", "No test command found for this repo. Set one in Settings > Worktree."));
    };
    run_check(&path, &command, CHECK_TIMEOUT)
}

#[cfg(test)]
mod tests {

    #[test]
    fn worktree_status_reads_every_repo_when_they_run_in_parallel() {
        let root = std::env::temp_dir().join(format!("iketerm-wtstatus-{}", std::process::id()));
        let paths: Vec<String> = (0..11)
            .map(|i| {
                let d = root.join(format!("r{i}"));
                fs::create_dir_all(&d).unwrap();
                git(d.to_str().unwrap(), &["init", "-q"]).unwrap();
                if i % 2 == 1 {
                    fs::write(d.join("a.txt"), "x").unwrap();
                }
                d.to_string_lossy().into_owned()
            })
            .collect();
        let st = worktree_status(paths.clone());
        assert_eq!(st.len(), 11); // 8 + 3: both chunks
        for (i, p) in paths.iter().enumerate() {
            assert_eq!(st[p].changed, (i % 2) as u32, "{p}");
        }
        fs::remove_dir_all(&root).unwrap();
    }
    use super::*;

    #[test]
    fn repo_scripts_follow_the_lock_file_and_skip_a_placeholder_test() {
        let dir = std::env::temp_dir().join(format!("iketerm-scripts-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let got = |d: &Path| detect_scripts(d);
        assert_eq!(got(&dir), RepoScripts { install: None, test: None });
        fs::write(dir.join("package.json"), r#"{"scripts":{"test":"echo \"Error: no test specified\" && exit 1"}}"#).unwrap();
        assert_eq!(got(&dir), RepoScripts { install: Some("npm install".into()), test: None });
        fs::write(dir.join("package.json"), r#"{"scripts":{"test":"vitest run"}}"#).unwrap();
        fs::write(dir.join("pnpm-lock.yaml"), "").unwrap();
        assert_eq!(got(&dir), RepoScripts { install: Some("pnpm install".into()), test: Some("pnpm test".into()) });
        fs::remove_dir_all(&dir).unwrap();
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("Cargo.toml"), "").unwrap();
        assert_eq!(got(&dir), RepoScripts { install: None, test: Some("cargo test".into()) });
        fs::write(dir.join("package.json"), "not json").unwrap();
        // A broken package.json still names the package manager; Cargo is not looked at once Node matched.
        assert_eq!(got(&dir), RepoScripts { install: Some("npm install".into()), test: None });
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn parse_numstat_sums_lines_and_counts_binary_as_a_file() {
        let mut stat = DiffStat::default();
        parse_numstat("3\t1\ta.txt\n-\t-\timg.png\n0\t2\tdir/b.txt\n", &mut stat);
        assert_eq!(stat, DiffStat { files: 3, added: 3, removed: 3 });
    }

    #[test]
    fn run_check_reports_exit_status_output_and_timeout() {
        let dir = std::env::temp_dir();
        let dir = dir.to_str().unwrap();
        // cmd.exe chains with `&`, redirects with `1>&2`, and has no `sleep`.
        let (both, fail, wait) = if cfg!(windows) {
            ("echo out & echo err 1>&2", "echo nope & exit 3", "ping -n 6 127.0.0.1 >nul")
        } else {
            ("echo out; echo err >&2", "echo nope; exit 3", "sleep 5")
        };
        let ok = run_check(dir, both, Duration::from_secs(10)).unwrap();
        assert!(ok.ok && ok.tail.contains("out") && ok.tail.contains("err"), "{:?}", ok.tail);
        let bad = run_check(dir, fail, Duration::from_secs(10)).unwrap();
        assert!(!bad.ok && !bad.timed_out && bad.tail.contains("nope"), "{:?}", bad.tail);
        let slow = run_check(dir, wait, Duration::from_millis(200)).unwrap();
        assert!(slow.timed_out && !slow.ok);
    }

    #[test]
    fn parse_changes_maps_status_and_skips_rename_source() {
        let sample = " M a.txt\0?? new file.txt\0A  b.txt\0 D gone.txt\0R  new.txt\0old.txt\0UU c.txt\0";
        let got: Vec<_> = parse_changes(sample).into_iter().map(|c| (c.path, c.status, c.staged, c.unstaged)).collect();
        let want = [("a.txt", 'M', false, true), ("new file.txt", '?', false, true), ("b.txt", 'A', true, false), ("gone.txt", 'D', false, true), ("new.txt", 'R', true, false), ("c.txt", 'U', false, true)];
        assert_eq!(got, want.map(|(p, s, i, w)| (p.to_owned(), s, i, w)));
        let both: Vec<_> = parse_changes("MM both.txt\0").into_iter().map(|c| (c.staged, c.unstaged)).collect();
        assert_eq!(both, [(true, true)], "staged, then edited again");
    }

    #[test]
    fn inside_worktree_rejects_escapes() {
        assert!(inside_worktree("src/a b.rs"));
        for bad in ["", "/etc/passwd", "../x", "a/../../x", "./a/.."] {
            assert!(!inside_worktree(bad), "{bad:?}");
        }
    }

    #[test]
    fn parse_status_counts_entries_and_reads_ahead_behind() {
        let sample = "# branch.oid abc\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +2 -1\n\
                      1 .M N... 100644 100644 100644 a b a.txt\n? new.txt\nu UU N... 1 2 3 4 c b.txt";
        assert_eq!(parse_status(sample), WorktreeStatus { changed: 3, ahead: Some(2), behind: Some(1) });
        let no_upstream = parse_status("# branch.oid abc\n# branch.head main");
        assert_eq!(no_upstream, WorktreeStatus::default());
    }

    #[test]
    fn parse_worktrees_reads_branch_detached_and_main() {
        let sample = "worktree /r/main\nHEAD aaa\nbranch refs/heads/main\n\n\
                      worktree /w/task\nHEAD bbb\nbranch refs/heads/feat/task\n\n\
                      worktree /w/detached\nHEAD ccc\ndetached\n\n\
                      worktree /w/gone\nHEAD ddd\nbranch refs/heads/gone\nprunable gitdir file points to non-existent location\n";
        let list = parse_worktrees(sample);
        assert_eq!(list.len(), 4);
        assert_eq!(list[0], Worktree { path: "/r/main".into(), branch: Some("main".into()), is_main: true, prunable: false });
        assert_eq!(list[1].branch.as_deref(), Some("feat/task"));
        assert!(!list[1].is_main);
        assert_eq!(list[2].branch, None);
        assert!(list[3].prunable && !list[1].prunable);
    }

    #[test]
    fn valid_name_rejects_path_tricks() {
        assert!(valid_name("fix-login_2.1"));
        for bad in ["", "-x", ".hidden", "a/b", "a b", "..", "x\n"] {
            assert!(!valid_name(bad), "{bad:?}");
        }
    }

    #[test]
    fn worktree_include_copies_listed_files_without_overwriting_or_escaping() {
        let base = std::env::temp_dir().join(format!("iketerm-inc-{}", std::process::id()));
        let (repo, wt) = (base.join("repo"), base.join("deep/wt"));
        fs::create_dir_all(repo.join("cfg")).unwrap();
        fs::create_dir_all(wt.join("cfg")).unwrap();
        fs::write(base.join("outside.txt"), "no").unwrap();
        fs::write(repo.join(".env"), "secret").unwrap();
        fs::write(repo.join("cfg/local.json"), "{}").unwrap();
        fs::write(repo.join("keep.txt"), "repo").unwrap();
        fs::write(wt.join("keep.txt"), "wt").unwrap();
        fs::write(repo.join(".worktreeinclude"), "# comment\n.env\ncfg/local.json\nkeep.txt\n../outside.txt\nmissing\n").unwrap();
        copy_worktree_include(&repo, &wt);
        assert_eq!(fs::read_to_string(wt.join(".env")).unwrap(), "secret");
        assert_eq!(fs::read_to_string(wt.join("cfg/local.json")).unwrap(), "{}");
        assert_eq!(fs::read_to_string(wt.join("keep.txt")).unwrap(), "wt", "existing file is kept");
        assert!(!base.join("deep/outside.txt").exists(), "path outside the repo is refused");
        assert!(!wt.join("missing").exists());
        fs::remove_dir_all(&base).unwrap();
    }

    fn run(dir: &Path, args: &[&str]) {
        let ok = Command::new("git")
            .current_dir(dir)
            .args(["-c", "user.name=t", "-c", "user.email=t@t"])
            .args(args)
            .status()
            .unwrap()
            .success();
        assert!(ok, "git {args:?}");
    }

    #[test]
    fn stage_unstage_discard_commit_and_push() {
        let base = std::env::temp_dir().join(format!("iketerm-actions-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let (remote, repo) = (base.join("remote.git"), base.join("repo"));
        fs::create_dir_all(&repo).unwrap();
        run(&base, &["init", "-q", "--bare", "-b", "main", remote.to_str().unwrap()]);
        run(&repo, &["init", "-q", "-b", "main"]);
        run(&repo, &["config", "user.name", "t"]);
        run(&repo, &["config", "user.email", "t@t"]);
        run(&repo, &["remote", "add", "origin", remote.to_str().unwrap()]);
        fs::write(repo.join("a.txt"), "a").unwrap();
        let p = repo.to_str().unwrap();
        let state = || parse_changes(&git(p, &["status", "--porcelain=v1", "-uall", "-z"]).unwrap()).into_iter().map(|c| (c.path, c.staged, c.unstaged)).collect::<Vec<_>>();

        stage(p, &[]).unwrap();
        assert_eq!(state(), [("a.txt".into(), true, false)]);
        unstage(p, &[]).unwrap();
        assert_eq!(state(), [("a.txt".into(), false, true)], "unstage works before the first commit");
        stage(p, &["a.txt".into()]).unwrap();
        assert!(commit(p, "  ").is_err(), "empty message");
        assert!(!commit(p, "first").unwrap().is_empty());
        assert!(stage(p, &["../x".into()]).is_err(), "path outside the worktree");

        fs::write(repo.join("a.txt"), "changed").unwrap();
        fs::write(repo.join("new.txt"), "n").unwrap();
        discard(p, "a.txt", false).unwrap();
        assert_eq!(fs::read_to_string(repo.join("a.txt")).unwrap(), "a");
        discard(p, "new.txt", true).unwrap();
        assert!(!repo.join("new.txt").exists());
        assert!(discard(p, ".", true).is_err(), "a folder is not deleted");
        assert!(state().is_empty());

        push(p).unwrap();
        assert_eq!(git(remote.to_str().unwrap(), &["log", "--format=%s", "main"]).unwrap(), "first", "first push sets the upstream");
        fs::write(repo.join("a.txt"), "b").unwrap();
        stage(p, &[]).unwrap();
        commit(p, "second").unwrap();
        push(p).unwrap();
        assert_eq!(git(remote.to_str().unwrap(), &["log", "-1", "--format=%s", "main"]).unwrap(), "second");
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn hunks_stage_one_at_a_time_and_branches_switch_merge_and_pull() {
        let base = std::env::temp_dir().join(format!("iketerm-hunks-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let (remote, repo) = (base.join("remote.git"), base.join("repo"));
        fs::create_dir_all(&repo).unwrap();
        run(&base, &["init", "-q", "--bare", "-b", "main", remote.to_str().unwrap()]);
        run(&repo, &["init", "-q", "-b", "main"]);
        run(&repo, &["config", "user.name", "t"]);
        run(&repo, &["config", "user.email", "t@t"]);
        let p = repo.to_str().unwrap();
        let lines: Vec<String> = (1..=20).map(|n| format!("line {n}\n")).collect();
        fs::write(repo.join("a.txt"), lines.concat()).unwrap();
        stage(p, &[]).unwrap();
        commit(p, "init").unwrap();

        // Two edits far apart make two hunks.
        let mut edited = lines.clone();
        edited[1] = "TWO\n".into();
        edited[17] = "EIGHTEEN\n".into();
        fs::write(repo.join("a.txt"), edited.concat()).unwrap();
        assert_eq!(split_hunks(&file_diff_side(p, "a.txt", false, false, Some(false)).unwrap()).1.len(), 2);
        stage_hunk(p, "a.txt", 1, false).unwrap();
        let staged = file_diff_side(p, "a.txt", false, false, Some(true)).unwrap();
        assert!(staged.contains("+EIGHTEEN") && !staged.contains("+TWO"), "only the second hunk is staged");
        let unstaged = file_diff_side(p, "a.txt", false, false, Some(false)).unwrap();
        assert!(unstaged.contains("+TWO") && !unstaged.contains("+EIGHTEEN"));
        stage_hunk(p, "a.txt", 0, true).unwrap();
        assert!(file_diff_side(p, "a.txt", false, false, Some(true)).unwrap().is_empty(), "unstaged again");
        assert_eq!(fs::read_to_string(repo.join("a.txt")).unwrap(), edited.concat(), "the working tree is untouched");
        assert!(stage_hunk(p, "a.txt", 5, false).is_err(), "no such hunk");
        discard(p, "a.txt", false).unwrap();

        // Branches: switch, merge, conflict, abort.
        run(&repo, &["branch", "feature"]);
        assert!(switch(p, "--orphan").is_err() && merge(p, "nope").is_err(), "unknown names are refused");
        switch(p, "feature").unwrap();
        assert_eq!(branches(p).unwrap().current.as_deref(), Some("feature"));
        fs::write(repo.join("a.txt"), "feature\n").unwrap();
        stage(p, &[]).unwrap();
        commit(p, "on feature").unwrap();
        switch(p, "main").unwrap();
        fs::write(repo.join("a.txt"), "main\n").unwrap();
        stage(p, &[]).unwrap();
        commit(p, "on main").unwrap();
        assert!(merge(p, "feature").is_err(), "conflict");
        assert!(branches(p).unwrap().merging);
        git_merge_abort(p.into()).unwrap();
        let b = branches(p).unwrap();
        assert!(!b.merging);
        assert_eq!(b.local, ["feature", "main"]);

        // Fetch and a fast-forward pull from a second clone.
        run(&repo, &["remote", "add", "origin", remote.to_str().unwrap()]);
        push(p).unwrap();
        let other = base.join("other");
        run(&base, &["clone", "-q", remote.to_str().unwrap(), other.to_str().unwrap()]);
        fs::write(other.join("b.txt"), "b").unwrap();
        run(&other, &["add", "."]);
        run(&other, &["commit", "-q", "-m", "from other"]);
        run(&other, &["push", "-q"]);
        git_fetch(p.into()).unwrap();
        git_pull(p.into()).unwrap();
        assert!(repo.join("b.txt").exists(), "pulled");
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn a_worktree_starts_from_the_chosen_base_and_a_bad_base_is_refused() {
        let base = std::env::temp_dir().join(format!("iketerm-wtbase-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        let base = fs::canonicalize(&base).unwrap();
        let base = std::path::PathBuf::from(base.to_string_lossy().trim_start_matches(r"\\?\"));
        let repo = base.join("repo");
        fs::create_dir_all(&repo).unwrap();
        run(&repo, &["init", "-q", "-b", "main"]);
        fs::write(repo.join("a.txt"), "a").unwrap();
        run(&repo, &["add", "."]);
        run(&repo, &["commit", "-q", "-m", "init"]);
        run(&repo, &["checkout", "-q", "-b", "develop"]);
        fs::write(repo.join("d.txt"), "d").unwrap();
        run(&repo, &["add", "."]);
        run(&repo, &["commit", "-q", "-m", "dev"]);
        run(&repo, &["checkout", "-q", "main"]);
        let r = repo.to_str().unwrap();
        let wt = add_worktree_from(r, &base.join("wts"), "fix", "fix/a", Some("develop")).unwrap();
        assert!(Path::new(&wt.path).join("d.txt").exists(), "started from develop, not from HEAD (main)");
        assert!(add_worktree_from(r, &base.join("wts"), "x", "x", Some("--upload-pack=evil")).is_err());
        assert!(add_worktree_from(r, &base.join("wts"), "y", "y", Some("no-such-branch")).is_err());
        // With origin ahead, the worktree starts from origin, and the local branches catch up by fast-forward:
        // main is checked out here, develop is not.
        let remote = base.join("remote.git");
        run(&base, &["init", "-q", "--bare", remote.to_str().unwrap()]);
        run(&repo, &["remote", "add", "origin", remote.to_str().unwrap()]);
        run(&repo, &["push", "-q", "origin", "main", "develop"]);
        let other = base.join("other");
        run(&base, &["clone", "-q", remote.to_str().unwrap(), other.to_str().unwrap()]);
        for b in ["main", "develop"] {
            run(&other, &["checkout", "-q", b]);
            fs::write(other.join(format!("{b}-new.txt")), b).unwrap();
            run(&other, &["add", "."]);
            run(&other, &["commit", "-q", "-m", b]);
            run(&other, &["push", "-q", "origin", b]);
        }
        let wt = add_worktree_from(r, &base.join("wts"), "fresh", "fresh", Some("main")).unwrap();
        assert!(Path::new(&wt.path).join("main-new.txt").exists(), "started from origin/main");
        assert!(repo.join("main-new.txt").exists(), "the checked-out main was fast-forwarded");
        assert!(git(&wt.path, &["rev-parse", "--abbrev-ref", "@{u}"]).is_err(), "no upstream on the new branch");
        assert_eq!(remote_branches(r).unwrap(), ["origin/develop", "origin/main"]);
        let wt = add_worktree_from(r, &base.join("wts"), "fresh2", "fresh2", Some("origin/develop")).unwrap();
        assert!(Path::new(&wt.path).join("develop-new.txt").exists(), "started from origin/develop");
        assert_eq!(git(r, &["rev-parse", "develop"]).unwrap(), git(r, &["rev-parse", "origin/develop"]).unwrap(), "develop ref fast-forwarded");
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn an_unpushed_branch_is_renamed_once_and_a_taken_name_gets_a_number() {
        let base = std::env::temp_dir().join(format!("iketerm-rename-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        let repo = base.join("repo");
        fs::create_dir_all(&repo).unwrap();
        run(&repo, &["init", "-q", "-b", "kelomi"]);
        fs::write(repo.join("a.txt"), "a").unwrap();
        run(&repo, &["add", "."]);
        run(&repo, &["commit", "-q", "-m", "init"]);
        run(&repo, &["branch", "fix-login"]);
        let r = repo.to_str().unwrap();
        assert_eq!(rename_branch(r, "kelomi", "fix-login").unwrap(), "fix-login-2", "fix-login is taken");
        assert!(rename_branch(r, "kelomi", "other").is_err(), "no longer on kelomi");
        assert!(rename_branch(r, "fix-login-2", "--evil").is_err());
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn worktree_lifecycle_blocks_dirty_and_keeps_branch() {
        let base = std::env::temp_dir().join(format!("iketerm-wt-{}", std::process::id()));
        fs::create_dir_all(&base).unwrap();
        let base = fs::canonicalize(&base).unwrap();
        // Windows canonicalizes to a `\\?\` path, which git does not take.
        let base = std::path::PathBuf::from(base.to_string_lossy().trim_start_matches(r"\\?\"));
        let repo = base.join("repo");
        fs::create_dir_all(&repo).unwrap();
        run(&repo, &["init", "-q", "-b", "main"]);
        fs::write(repo.join("a.txt"), "a").unwrap();
        run(&repo, &["add", "."]);
        run(&repo, &["commit", "-q", "-m", "init"]);
        let repo_str = repo.to_str().unwrap();

        let wt = add_worktree(repo_str, &base.join("wts"), "task-1", "task-1").unwrap();
        let list = list_worktrees(repo_str).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[1].branch.as_deref(), Some("task-1"));
        assert!(add_worktree(repo_str, &base.join("wts"), "task-1", "other").is_err(), "same directory");
        assert!(add_worktree(repo_str, &base.join("wts"), "task-2", "task-1").is_err(), "same branch");

        fs::write(Path::new(&wt.path).join("x.txt"), "x").unwrap();
        fs::write(Path::new(&wt.path).join("a.txt"), "changed").unwrap();
        let changes: Vec<_> = parse_changes(&git(&wt.path, &["status", "--porcelain=v1", "-uall", "-z"]).unwrap())
            .into_iter()
            .map(|c| (c.path, c.status))
            .collect();
        assert_eq!(changes, [("a.txt".to_owned(), 'M'), ("x.txt".to_owned(), '?')]);
        assert!(file_diff_side(&wt.path, "a.txt", false, false, None).unwrap().contains("+changed"));
        assert!(file_diff_side(&wt.path, "x.txt", true, false, None).unwrap().contains("+x"), "untracked file shows as added");
        assert!(file_diff_side(&wt.path, "../repo/a.txt", false, false, None).is_err());
        fs::write(Path::new(&wt.path).join("a.txt"), "a  ").unwrap();
        assert!(file_diff_side(&wt.path, "a.txt", false, false, None).unwrap().contains("+a  "));
        assert!(!file_diff_side(&wt.path, "a.txt", false, true, None).unwrap().contains("+a"), "whitespace-only change hidden");
        // Repo config that would run programs: an fsmonitor hook and an external diff tool. Neither may run.
        let marker = base.join("ran");
        let tool = format!("touch '{}'", marker.display());
        run(&repo, &["config", "core.fsmonitor", &tool]);
        run(&repo, &["config", "diff.external", &tool]);
        assert!(file_diff_side(&wt.path, "a.txt", false, false, None).unwrap().contains("+a  "));
        worktree_status(vec![wt.path.clone()]);
        assert!(!marker.exists(), "repo config ran a program");
        run(&repo, &["config", "--unset", "core.fsmonitor"]);
        run(&repo, &["config", "--unset", "diff.external"]);
        // disk use, as `du` counts it: the blocks of a.txt, x.txt and the .git file
        let on_disk = |f: &str| {
            let m = fs::metadata(Path::new(&wt.path).join(f)).unwrap();
            #[cfg(unix)]
            return std::os::unix::fs::MetadataExt::blocks(&m) * 512;
            #[cfg(not(unix))]
            return m.len();
        };
        assert_eq!(dir_size(Path::new(&wt.path)), on_disk("a.txt") + on_disk("x.txt") + on_disk(".git"), "a.txt, x.txt and the .git file");
        fs::write(Path::new(&wt.path).join("a.txt"), "changed").unwrap();
        assert_eq!(diff_stat(repo_str, &wt.path).unwrap(), DiffStat { files: 2, added: 2, removed: 1 }, "edited a.txt plus untracked x.txt");
        fs::write(Path::new(&wt.path).join("a.txt"), "a").unwrap();
        assert!(check_worktree(&wt.path).unwrap().dirty);
        assert!(remove_worktree(repo_str, &wt.path, false).is_err(), "dirty tree is refused");
        assert!(remove_worktree(repo_str, repo_str, true).is_err(), "main worktree is refused");
        assert!(remove_worktree(repo_str, "/tmp", true).is_err(), "unknown path is refused");

        fs::remove_file(Path::new(&wt.path).join("x.txt")).unwrap();
        remove_worktree(repo_str, &wt.path, false).unwrap();
        assert!(!Path::new(&wt.path).exists());
        git(repo_str, &["rev-parse", "--verify", "task-1"]).expect("branch stays");
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn apply_change_copies_one_file_onto_another_worktree_without_committing() {
        let base = std::env::temp_dir().join(format!("iketerm-apply-{}", std::process::id()));
        fs::create_dir_all(&base).unwrap();
        let base = fs::canonicalize(&base).unwrap();
        let base = std::path::PathBuf::from(base.to_string_lossy().trim_start_matches(r"\\?\"));
        let repo = base.join("repo");
        fs::create_dir_all(&repo).unwrap();
        run(&repo, &["init", "-q", "-b", "main"]);
        fs::write(repo.join("a.txt"), "a\n").unwrap();
        fs::write(repo.join("d.txt"), "d\n").unwrap();
        run(&repo, &["add", "."]);
        run(&repo, &["commit", "-q", "-m", "init"]);
        let repo_str = repo.to_str().unwrap();
        let wts = base.join("wts");
        let from = add_worktree(repo_str, &wts, "wa", "wa").unwrap().path;
        let to = add_worktree(repo_str, &wts, "wb", "wb").unwrap().path;
        let head = git(&to, &["rev-parse", "HEAD"]).unwrap();
        // Git on Windows may check files out with CRLF, and apply writes the same.
        let read = |dir: &str, file: &str| fs::read_to_string(Path::new(dir).join(file)).unwrap().replace("\r\n", "\n");

        fs::write(Path::new(&from).join("a.txt"), "changed\n").unwrap();
        fs::write(Path::new(&from).join("x.txt"), "x\n").unwrap();
        fs::remove_file(Path::new(&from).join("d.txt")).unwrap();
        apply_change(repo_str, &from, &to, "a.txt", false).unwrap();
        apply_change(repo_str, &from, &to, "x.txt", true).unwrap();
        apply_change(repo_str, &from, &to, "d.txt", false).unwrap();
        assert_eq!(read(&to, "a.txt"), "changed\n", "tracked edit");
        assert_eq!(read(&to, "x.txt"), "x\n", "untracked file");
        assert!(!Path::new(&to).join("d.txt").exists(), "deleted file");
        assert_eq!(git(&to, &["rev-parse", "HEAD"]).unwrap(), head, "nothing is committed");
        assert_eq!(read(&from, "a.txt"), "changed\n", "source keeps its change");

        assert!(apply_change(repo_str, &from, &to, "a.txt", false).is_err(), "target already changed that file");
        assert!(apply_change(repo_str, &from, &from, "a.txt", false).is_err(), "same worktree");
        assert!(apply_change(repo_str, &from, "/tmp", "a.txt", false).is_err(), "not a worktree of the repo");
        assert!(apply_change(repo_str, &from, &to, "../a.txt", false).is_err(), "path escapes the worktree");
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn sources_list_files_and_read_only_text_inside_the_worktree() {
        let base = std::env::temp_dir().join(format!("iketerm-src-{}", std::process::id()));
        let repo = base.join("repo");
        fs::create_dir_all(repo.join("src")).unwrap();
        run(&repo, &["init", "-q", "-b", "main"]);
        fs::write(repo.join("src/a.ts"), "let a = 1;\n").unwrap();
        fs::write(repo.join(".gitignore"), "secret.env\n").unwrap();
        run(&repo, &["add", "."]);
        run(&repo, &["commit", "-q", "-m", "init"]);
        fs::write(repo.join("new.txt"), "new").unwrap();
        fs::write(repo.join("secret.env"), "KEY=1").unwrap();
        fs::write(repo.join("bin.dat"), [1u8, 0, 2]).unwrap();
        fs::write(base.join("outside.txt"), "outside").unwrap();
        let repo_str = repo.to_str().unwrap();

        let mut files = worktree_files(repo_str.to_owned()).unwrap();
        files.sort();
        assert_eq!(files, [".gitignore", "bin.dat", "new.txt", "src/a.ts"], "tracked and untracked, not ignored");
        assert_eq!(read_source(repo_str, "src/a.ts").unwrap(), "let a = 1;\n");
        assert!(read_source(repo_str, "../outside.txt").is_err(), "a path out of the worktree");
        assert!(read_source(repo_str, "src").is_err(), "a folder");
        assert!(read_source(repo_str, "gone.txt").is_err(), "a missing file");
        assert!(read_source(repo_str, "bin.dat").is_err(), "a binary file");
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(base.join("outside.txt"), repo.join("link.txt")).unwrap();
            assert!(read_source(repo_str, "link.txt").is_err(), "a symlink out of the worktree");
        }
        fs::write(repo.join("big.txt"), vec![b'x'; MAX_SOURCE_BYTES as usize + 1]).unwrap();
        assert!(read_source(repo_str, "big.txt").is_err(), "a file over the size limit");
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn removal_drops_a_lock_left_by_a_dead_claude_session_only() {
        assert_eq!(claude_lock_pid("claude session fix-x (pid 3600 start Tue Nov 17 01:39:53 2026)"), Some(3600));
        assert_eq!(claude_lock_pid("on a USB drive (pid 12 start now)"), None, "someone else's lock");
        let base = std::env::temp_dir().join(format!("iketerm-lock-{}", std::process::id()));
        fs::create_dir_all(&base).unwrap();
        let base = fs::canonicalize(&base).unwrap();
        let base = std::path::PathBuf::from(base.to_string_lossy().trim_start_matches(r"\\?\"));
        let repo = base.join("repo");
        fs::create_dir_all(&repo).unwrap();
        run(&repo, &["init", "-q", "-b", "main"]);
        fs::write(repo.join("a.txt"), "a").unwrap();
        run(&repo, &["add", "."]);
        run(&repo, &["commit", "-q", "-m", "init"]);
        let repo_str = repo.to_str().unwrap();
        let wt = add_worktree(repo_str, &base.join("wts"), "locked", "locked").unwrap();
        let lock = |reason: &str| run(&repo, &["worktree", "lock", "--reason", reason, &wt.path]);

        lock(&format!("claude session live (pid {} start now)", std::process::id()));
        let err = remove_worktree(repo_str, &wt.path, false).unwrap_err();
        assert!(err.contains(&std::process::id().to_string()), "a running session keeps its worktree: {err}");
        run(&repo, &["worktree", "unlock", &wt.path]);

        lock("kept by hand");
        assert!(remove_worktree(repo_str, &wt.path, false).is_err(), "a lock that is not Claude's stays");
        run(&repo, &["worktree", "unlock", &wt.path]);

        let mut child = Command::new(if cfg!(windows) { "cmd" } else { "true" }).args(if cfg!(windows) { &["/c", "exit"][..] } else { &[] }).spawn().unwrap();
        let dead = child.id();
        child.wait().unwrap();
        lock(&format!("claude session done (pid {dead} start now)"));
        remove_worktree(repo_str, &wt.path, false).unwrap();
        assert!(!Path::new(&wt.path).exists());
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn forced_removal_stashes_uncommitted_work_first() {
        let base = std::env::temp_dir().join(format!("iketerm-stash-{}", std::process::id()));
        fs::create_dir_all(&base).unwrap();
        let base = fs::canonicalize(&base).unwrap();
        let base = std::path::PathBuf::from(base.to_string_lossy().trim_start_matches(r"\\?\"));
        let repo = base.join("repo");
        fs::create_dir_all(&repo).unwrap();
        run(&repo, &["init", "-q", "-b", "main"]);
        fs::write(repo.join("a.txt"), "a").unwrap();
        run(&repo, &["add", "."]);
        run(&repo, &["commit", "-q", "-m", "init"]);
        let repo_str = repo.to_str().unwrap();
        let wts = base.join("wts");

        let clean = add_worktree(repo_str, &wts, "clean", "clean").unwrap();
        remove_worktree(repo_str, &clean.path, true).unwrap();
        assert_eq!(git(repo_str, &["stash", "list"]).unwrap(), "", "a clean tree leaves no stash");

        let gone = add_worktree(repo_str, &wts, "gone", "gone").unwrap();
        fs::remove_dir_all(&gone.path).unwrap();
        remove_worktree(repo_str, &gone.path, true).unwrap();
        assert_eq!(git(repo_str, &["stash", "list"]).unwrap(), "", "a missing directory has nothing to stash");

        let wt = add_worktree(repo_str, &wts, "task-1", "task-1").unwrap();
        fs::write(Path::new(&wt.path).join("a.txt"), "changed").unwrap();
        fs::write(Path::new(&wt.path).join("x.txt"), "x").unwrap();
        remove_worktree(repo_str, &wt.path, true).unwrap();
        assert!(!Path::new(&wt.path).exists());
        assert!(git(repo_str, &["stash", "list"]).unwrap().contains("task-1"), "stash names the worktree");
        assert_eq!(git(repo_str, &["show", "stash@{0}:a.txt"]).unwrap(), "changed", "tracked edit is kept");
        assert_eq!(git(repo_str, &["show", "stash@{0}^3:x.txt"]).unwrap(), "x", "untracked file is kept");
        fs::remove_dir_all(&base).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn dir_size_counts_a_hard_linked_file_once() {
        let dir = std::env::temp_dir().join(format!("iketerm-dirsize-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("a"), vec![1u8; 100_000]).unwrap();
        let one = super::dir_size(&dir);
        fs::hard_link(dir.join("a"), dir.join("b")).unwrap();
        assert_eq!(super::dir_size(&dir), one, "a hard link adds no disk use");
        fs::remove_dir_all(&dir).unwrap();
    }
}
