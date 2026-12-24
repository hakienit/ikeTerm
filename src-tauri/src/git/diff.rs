//! What a worktree changed: status, changed files, a file's source and diff, diff size against the repo.

use std::collections::HashMap;
use std::fs;
use std::path::Path;

use serde::Serialize;

use super::guard::{self, Who};

use crate::pty::login_path;
use crate::lang::tr;

use super::*;

#[derive(Serialize, Debug, PartialEq, Default)]
pub struct WorktreeStatus {
    /// Modified, staged, untracked and conflicted entries.
    /// None when the folder's changes are not read (`refused`).
    pub changed: Option<u32>,
    /// Commits ahead of and behind upstream. None when the branch has no upstream.
    pub ahead: Option<u32>,
    pub behind: Option<u32>,
    /// Why ikeTerm does not read this folder by itself.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub refused: Option<String>,
    /// Why timed fetches skip this repo.
    #[serde(rename = "noFetch", skip_serializing_if = "Option::is_none")]
    pub no_fetch: Option<String>,
}

/// Parses `git status --porcelain=v2 --branch`. Header lines start with '#'; every other line is one entry.
pub(super) fn parse_status(text: &str) -> WorktreeStatus {
    let mut status = WorktreeStatus { changed: Some(0), ..Default::default() };
    for line in text.lines() {
        if let Some(ab) = line.strip_prefix("# branch.ab ") {
            let mut n = ab.split(' ').map(|part| part[1..].parse::<u32>().ok());
            (status.ahead, status.behind) = (n.next().flatten(), n.next().flatten());
        } else if !line.starts_with('#') && !line.is_empty() {
            status.changed = status.changed.map(|n| n + 1);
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
pub(super) fn parse_changes(text: &str) -> Vec<Change> {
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

pub(super) const MAX_DIFF_BYTES: usize = 200_000;

/// Only paths inside the worktree: no absolute path, no `..`.
pub(super) fn inside_worktree(file: &str) -> bool {
    let p = Path::new(file);
    !file.is_empty() && p.is_relative() && p.components().all(|c| matches!(c, std::path::Component::Normal(_)))
}

pub(super) const MAX_SOURCE_BYTES: u64 = 1_000_000;

/// Text of one file of the worktree, for the Sources view. Nothing outside the worktree is read, also not through a symlink.
pub(super) fn read_source(path: &str, file: &str) -> Result<String, String> {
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
pub(super) fn diff_untracked(path: &str, flag: &str, file: &str) -> Result<String, String> {
    diff_untracked_bytes(path, flag, file, Who::Auto).map(|out| String::from_utf8_lossy(&out).into_owned())
}

pub(super) fn diff_untracked_bytes(path: &str, flag: &str, file: &str, who: Who) -> Result<Vec<u8>, String> {
    // `--no-index` exits 1 when the files differ, so git() would call that a failure.
    let mut cmd = guard::at(Path::new(path), &["diff", "--no-index", flag, "--", "/dev/null", file], who)?;
    if let Some(p) = login_path() {
        cmd.env("PATH", p);
    }
    let out = cmd.output().map_err(|e| guard::broken(&e.to_string()))?;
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
pub(super) fn parse_numstat(text: &str, stat: &mut DiffStat) {
    for line in text.lines() {
        let mut cols = line.split('\t');
        let (Some(a), Some(r), Some(_)) = (cols.next(), cols.next(), cols.next()) else { continue };
        stat.files += 1;
        stat.added += a.parse().unwrap_or(0);
        stat.removed += r.parse().unwrap_or(0);
    }
}

/// What a worktree changed since it left the repo's own HEAD: commits and uncommitted work, untracked files included.
pub(super) fn diff_stat(repo: &str, path: &str) -> Result<DiffStat, String> {
    let base = git(path, &["merge-base", "HEAD", &git(repo, &["rev-parse", "HEAD"])?])?;
    let mut stat = DiffStat::default();
    parse_numstat(&git(path, &["--no-optional-locks", "diff", "--numstat", &base])?, &mut stat);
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
pub(super) fn file_diff_side(path: &str, file: &str, untracked: bool, ignore_ws: bool, side: Option<bool>) -> Result<String, String> {
    if !inside_worktree(file) {
        return Err(tr(format!("Đường dẫn không hợp lệ: {file}"), format!("Invalid path: {file}")));
    }
    let text = if untracked {
        diff_untracked(path, "--no-color", file)?
    } else {
        let mut args = vec!["--no-optional-locks", "diff", "--no-color"];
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

/// The status of one folder. A folder that is refused is told with its sentence, and with what can still be read: how far it is from its
/// upstream. `None` when there is no repo to read.
fn status_of(path: &str) -> Option<WorktreeStatus> {
    // untracked files as the owner's config says: one who hides them may do it for a worktree too large to walk at every poll
    let args = ["--no-optional-locks", "status", "--porcelain=v2", "--branch"];
    let dir = Path::new(path);
    let (command, no_fetch) = guard::poll(dir, &args);
    let mut status = match command {
        Ok(cmd) => parse_status(String::from_utf8_lossy(&run(cmd, dir, &args, Who::Auto).ok()?).trim_end()),
        Err(no) if no.refused => {
            let counts = git(path, &["--no-optional-locks", "rev-list", "--left-right", "--count", "HEAD...@{u}"]).ok();
            let mut counts = counts.iter().flat_map(|c| c.split_whitespace()).map(|n| n.parse().ok());
            WorktreeStatus { ahead: counts.next().flatten(), behind: counts.next().flatten(), refused: Some(no.text), ..Default::default() }
        }
        Err(_) => return None,
    };
    status.no_fetch = no_fetch;
    Some(status)
}

/// Status of each path, one after another so many agents do not start many git processes at once.
/// A path that fails (moved or deleted) is left out of the result.
#[cfg_attr(feature = "gui", tauri::command(async))]
pub fn worktree_status(paths: Vec<String>) -> HashMap<String, WorktreeStatus> {
    // eight git processes at a time: 10 repos with a few worktrees each ran 20 to 30 of them one after another
    paths
        .chunks(8)
        .flat_map(|chunk| {
            std::thread::scope(|s| {
                let jobs: Vec<_> = chunk
                    .iter()
                    .map(|path| s.spawn(move || status_of(path).map(|status| (path.clone(), status))))
                    .collect();
                jobs.into_iter().filter_map(|j| j.join().ok().flatten()).collect::<Vec<_>>()
            })
        })
        .collect()
}

#[cfg_attr(feature = "gui", tauri::command(async))]
pub fn worktree_changes(path: String) -> Result<Vec<Change>, String> {
    Ok(parse_changes(&git(&path, &["--no-optional-locks", "status", "--porcelain=v1", "-uall", "-z"])?))
}

/// Tracked and untracked files of the worktree, relative to it. Ignored files are left out.
#[cfg_attr(feature = "gui", tauri::command(async))]
pub fn worktree_files(path: String) -> Result<Vec<String>, String> {
    let out = git(&path, &["--no-optional-locks", "ls-files", "--cached", "--others", "--exclude-standard", "-z"])?;
    Ok(out.split('\0').filter(|f| !f.is_empty()).map(str::to_owned).collect())
}

#[cfg_attr(feature = "gui", tauri::command(async))]
pub fn file_read(path: String, file: String) -> Result<String, String> {
    read_source(&path, &file)
}

#[cfg_attr(feature = "gui", tauri::command(async))]
pub fn file_diff(path: String, file: String, untracked: bool, ignore_ws: bool, staged: Option<bool>) -> Result<String, String> {
    file_diff_side(&path, &file, untracked, ignore_ws, staged)
}

/// Diff size of each worktree against `repo`'s HEAD, one after another. A path that fails is left out.
#[cfg_attr(feature = "gui", tauri::command(async))]
pub fn worktree_diffstat(repo: String, paths: Vec<String>) -> HashMap<String, DiffStat> {
    paths
        .into_iter()
        .filter_map(|path| Some((path.clone(), diff_stat(&repo, &path).ok()?)))
        .collect()
}
