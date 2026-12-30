//! What a worktree changed: status, changed files, a file's source and diff, diff size against the repo.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;

use super::guard::{self, Who};
use super::{hardened, lfs, limit};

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
    /// `refused` says git did not answer in time, which a refresh by hand (`git_refresh`) may end.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub late: bool,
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
    let (dir, args) = (Path::new(path), no_index(flag, file));
    differences(guard::at(dir, &args, who)?, dir, &args, who)
}

fn no_index<'a>(flag: &'a str, file: &'a str) -> [&'a str; 6] {
    ["diff", "--no-index", flag, "--", "/dev/null", file]
}

fn differences(cmd: Command, dir: &Path, args: &[&str], who: Who) -> Result<Vec<u8>, String> {
    // `--no-index` exits 1 when the files differ, so git() would call that a failure.
    let out = limit::output(cmd, dir, args, who)?;
    if out.code.is_none_or(|c| c > 1) {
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

/// git for the compare with the pointers: how long one command of it may take, and the most it may print.
const COMPARE_WITHIN: Duration = Duration::from_secs(60);
const COMPARE_CAP: usize = 64 << 20;
/// Most bytes one read of a folder hashes, past its first file; a kept answer costs none.
const COMPARE_BYTES: u64 = 256 << 20;

/// What is asked of a folder once a minute, not at every poll.
struct Folder {
    at: Instant,
    /// git has an LFS filter to run here: with none, a file reads as changed only when it did.
    set: bool,
    top: Option<PathBuf>,
    /// Files that had no LFS filter. An attribute given to one shows it as changed for the rest of the minute; nothing is hidden by
    /// this, as a file that has the filter is asked about every time.
    plain: HashSet<String>,
}

fn folders() -> std::sync::MutexGuard<'static, HashMap<String, Folder>> {
    static ASKED: LazyLock<Mutex<HashMap<String, Folder>>> = LazyLock::new(Default::default);
    ASKED.lock().unwrap_or_else(|e| e.into_inner())
}

/// `read` of what is kept of `path`; nothing kept is a minute old.
fn folder<T>(path: &str, read: impl FnOnce(&mut Folder) -> T) -> T {
    let old = |f: &Folder| f.at.elapsed() >= Duration::from_secs(60);
    let ask = folders().get(path).is_none_or(old);
    // git is asked outside the lock, which all folders share
    // the guard's own read of the names, which asks no more of the folder than the diff does
    let set = ask && guard::drivers(Path::new(path)).is_ok_and(|names| names.iter().any(|name| name == "lfs"));
    let mut folders = folders();
    if ask {
        // also what is kept of folders nobody asks about any more
        folders.retain(|_, f| !old(f));
    }
    read(folders.entry(path.to_owned()).or_insert_with(|| Folder { at: Instant::now(), set, top: None, plain: HashSet::new() }))
}

/// What `compare` answers with git of the worktree `path` is in.
fn comparing<T>(path: &str, compare: impl FnOnce(lfs::Run, &Path) -> Result<T, String>) -> Result<T, String> {
    let top = match folder(path, |f| f.top.clone()) {
        Some(top) => top,
        None => {
            let top = PathBuf::from(git(path, &["rev-parse", "--show-toplevel"])?);
            folder(path, |f| f.top = Some(top.clone()));
            top
        }
    };
    compare(&|args, input| run_in(&top, args, input), &top)
}

/// git in `top` for a compare: what it printed, all of it.
pub(super) fn run_in(top: &Path, args: &[&str], input: Option<String>) -> Result<String, String> {
    let cmd = guard::at(top, args, Who::Auto)?;
    hardened::ok_within("git", crate::fetch::run_capped_to(cmd, input, COMPARE_WITHIN, COMPARE_CAP)?, COMPARE_CAP)
}

/// Those of `files` of `path` that are under the LFS filter.
fn under_lfs<'a>(path: &str, files: &[&'a str]) -> Result<Vec<&'a str>, String> {
    if files.is_empty() {
        return Ok(vec![]);
    }
    let ask: Vec<&str> = folder(path, |f| if f.set { files.iter().copied().filter(|file| !f.plain.contains(*file)).collect() } else { vec![] });
    if ask.is_empty() {
        return Ok(vec![]);
    }
    let under: HashSet<&str> = comparing(path, |run, _| Ok(lfs::with_filter(run, &ask)?.into_iter().filter(|(_, driver)| driver == "lfs").map(|(file, _)| file).collect()))?;
    folder(path, |f| f.plain.extend(ask.iter().filter(|file| !under.contains(*file)).map(|file| file.to_string())));
    Ok(ask.into_iter().filter(|file| under.contains(file)).collect())
}

/// Those of `under` (files under the LFS filter that read as changed in the working tree of `path`) whose content is what git holds.
fn same_as_held(path: &str, under: &[&str]) -> Result<HashSet<String>, String> {
    if under.is_empty() {
        return Ok(HashSet::new());
    }
    comparing(path, |run, top| {
        let mut limit = lfs::Limit { bytes: COMPARE_BYTES, first: true, until: None };
        lfs::held(run, top, under, Some("lfs"), &mut limit, true)
    })
}

/// Those of `files`, which read as changed in the working tree of `path`, whose content is what git holds.
fn held(path: &str, files: &[&str]) -> Result<HashSet<String>, String> {
    same_as_held(path, &under_lfs(path, files)?)
}

/// What `git status` lists in `path`, without the files that read as changed only because the LFS filter is switched off. What is staged
/// stays.
pub(crate) fn listed(path: &str, untracked: &str) -> Result<Vec<Change>, String> {
    let mut changes = parse_changes(&git(path, &["--no-optional-locks", "status", "--porcelain=v1", untracked, "-z"])?);
    let edited: Vec<&str> = changes.iter().filter(|c| c.unstaged && !matches!(c.status, '?' | 'U' | 'D')).map(|c| c.path.as_str()).collect();
    let same = held(path, &edited)?;
    changes.iter_mut().filter(|c| same.contains(&c.path)).for_each(|c| c.unstaged = false);
    changes.retain(|c| c.staged || c.unstaged);
    Ok(changes)
}

/// The path of an entry of `status --porcelain=v2`: `1 <XY> … <path>` or `2 <XY> … <score> <path>`.
fn entry_path(entry: &str) -> Option<&str> {
    match entry.as_bytes().first() {
        Some(b'1') => entry.splitn(9, ' ').nth(8),
        Some(b'2') => entry.splitn(10, ' ').nth(9),
        _ => None,
    }
}

/// `status --porcelain=v2 -z` as the lines `parse_status` counts, without the entries `listed` leaves out.
fn settled(path: &str, status: &str) -> String {
    let mut entries = vec![];
    let mut parts = status.split_terminator('\0');
    while let Some(entry) = parts.next() {
        entries.push(entry);
        // the name a renamed file had follows its entry
        if entry.starts_with("2 ") {
            parts.next();
        }
    }
    // the third byte is the index, the fourth the working tree
    let edited: Vec<&str> = entries.iter().filter(|e| e.as_bytes().get(3) == Some(&b'M')).filter_map(|e| entry_path(e)).collect();
    // a compare that cannot be made leaves them counted as changed
    let same = held(path, &edited).unwrap_or_default();
    entries.retain(|e| !(e.as_bytes().get(2) == Some(&b'.') && entry_path(e).is_some_and(|p| same.contains(p))));
    entries.iter().map(|e| e.replace('\n', " ")).collect::<Vec<_>>().join("\n")
}

/// The rows of `diff --numstat -z`: added, removed and the path, which for a renamed file is the second of the names after the counts.
pub(super) fn numstat_rows(text: &str) -> Vec<(&str, &str, &str)> {
    let mut rows = vec![];
    let mut parts = text.split('\0');
    while let Some(part) = parts.next() {
        let mut cols = part.splitn(3, '\t');
        let (Some(added), Some(removed), Some(mut file)) = (cols.next(), cols.next(), cols.next()) else { continue };
        if file.is_empty() {
            parts.next();
            file = parts.next().unwrap_or_default();
        }
        rows.push((added, removed, file));
    }
    rows
}

/// What a worktree changed since it left the repo's own HEAD: commits and uncommitted work, untracked files included.
pub(super) fn diff_stat(repo: &str, path: &str) -> Result<DiffStat, String> {
    let base = git(path, &["merge-base", "HEAD", &git(repo, &["rev-parse", "HEAD"])?])?;
    let numstat = git(path, &["--no-optional-locks", "diff", "--numstat", "-z", &base])?;
    let rows = numstat_rows(&numstat);
    let status = parse_changes(&git(path, &["--no-optional-locks", "status", "--porcelain=v1", "-uall", "-z"])?);
    let new: Vec<&str> = status.iter().filter(|c| c.status == '?' && inside_worktree(&c.path)).map(|c| c.path.as_str()).collect();
    // a file under the LFS filter is one file and no lines: the filter that would give them is not run
    let files: Vec<&str> = rows.iter().map(|r| r.2).chain(new.iter().copied()).collect();
    let under = under_lfs(path, &files)?;
    let same = same_as_held(path, &under)?;
    let under: HashSet<&str> = under.into_iter().collect();
    // of what is as the index holds it, only what the index holds otherwise than the base changed
    let staged = if same.is_empty() { String::new() } else { git(path, &["--no-optional-locks", "diff", "--cached", "--name-only", "--no-renames", "-z", &base])? };
    let staged: HashSet<&str> = staged.split('\0').collect();
    let mut stat = DiffStat::default();
    for (added, removed, file) in rows {
        if same.contains(file) && !staged.contains(file) {
            continue;
        }
        stat.files += 1;
        if !under.contains(file) {
            stat.added += added.parse().unwrap_or(0);
            stat.removed += removed.parse().unwrap_or(0);
        }
    }
    for file in new {
        if under.contains(file) {
            stat.files += 1;
        } else {
            parse_numstat(&diff_untracked(path, "--numstat", file)?, &mut stat);
        }
    }
    Ok(stat)
}

/// In place of the differences and the blame of a file a filter is set for, a sentence: without the filter they would set what is on
/// disk against what the filter stores. For git-lfs with the sizes, the one before as the pointer in `rev` has it (`""`: the index).
/// The attribute is asked anew each time (the drivers the config names are up to a minute old): an answer kept from before could
/// show a diff whose hunks are not the ones "stage hunk" takes by number.
pub(super) fn not_shown(path: &str, file: &str, rev: &str) -> Result<(), String> {
    let dir = Path::new(path);
    let drivers = guard::drivers(dir)?;
    if drivers.is_empty() {
        return Ok(());
    }
    let under = lfs::with_filter(&|args, input| run_in(dir, args, input), &[file])?;
    let Some((_, driver)) = lfs::named(under, &drivers) else { return Ok(()) };
    let sizes = || {
        // more than a pointer is long is not one
        let cmd = guard::at(dir, &["cat-file", "blob", &format!("{rev}:./{file}")], Who::Auto).ok()?;
        let held = hardened::ok_within("git", crate::fetch::run_capped_to(cmd, None, COMPARE_WITHIN, 201).ok()?, 201).ok()?;
        let now = fs::symlink_metadata(dir.join(file)).ok().filter(fs::Metadata::is_file)?.len();
        Some((lfs::pointer(&held)?.0, now))
    };
    Err(match (driver == "lfs").then(sizes).flatten() {
        Some((before, now)) => lfs::words(before, now),
        None => tr(
            "File này đi qua filter của git (như Git LFS): ikeTerm không hiện khác biệt của nó. Xem bằng git trong terminal.",
            "This file goes through a git filter (such as Git LFS): ikeTerm does not show its differences. Look with git in a terminal.",
        ),
    })
}

/// Diff of one file against HEAD. An untracked file is diffed against nothing, so it shows as all added.
/// `ignore_ws` hides lines that differ only in whitespace (`git diff -w`). An untracked file is all new lines, so it has no effect there.
/// `side` None diffs against HEAD. `Some(true)` is what is staged (index against HEAD), `Some(false)` what is not
/// staged yet (working tree against index). The panel shows one side, so its hunks can be staged or unstaged.
pub(super) fn file_diff_side(path: &str, file: &str, untracked: bool, ignore_ws: bool, side: Option<bool>) -> Result<String, String> {
    if !inside_worktree(file) {
        return Err(tr(format!("Đường dẫn không hợp lệ: {file}"), format!("Invalid path: {file}")));
    }
    // what is staged is what git holds on both sides; the rest reads the file
    if side != Some(true) {
        not_shown(path, file, if side.is_none() { "HEAD" } else { "" })?;
    }
    let text = if untracked {
        String::from_utf8_lossy(&diff_untracked_bytes(path, "--no-color", file, Who::Auto)?).into_owned()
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
    let args = ["--no-optional-locks", "status", "--porcelain=v2", "--branch", "-z"];
    let dir = Path::new(path);
    let (command, no_fetch) = guard::poll(dir, &args);
    let mut status = match command {
        Ok(cmd) => match run(cmd, dir, &args, Who::Auto) {
            Ok(out) => parse_status(&settled(path, &String::from_utf8_lossy(&out))),
            // git did not answer in time: the row stays and says so
            Err(why) if limit::late_in(dir) => WorktreeStatus { refused: Some(why), late: true, ..Default::default() },
            Err(_) => return None,
        },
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
    listed(&path, "-uall")
}

/// The refresh a person asks for: the row and the changes of `path`, read with no time limit (`limit.rs`).
/// `true` when it has read the folder, `false` at once while another refresh of it is running. Off the runtime's workers: nothing
/// says when it ends.
#[cfg(feature = "gui")]
#[tauri::command]
pub async fn git_refresh(path: String) -> Result<bool, String> {
    off_workers(move || {
        let read = limit::by_hand(Path::new(&path), || {
            let _ = status_of(&path);
            listed(&path, "-uall")
        });
        read.map_or(Ok(false), |read| read.map(|_| true))
    })
    .await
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
