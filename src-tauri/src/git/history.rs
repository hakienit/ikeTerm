//! History of a worktree for the Changes panel's History tab: commits page by page (one branch or all), search by
//! message, author or hash, one commit's message and files, a file's diff in it, and a revert.

use serde::Serialize;

use crate::lang::tr;

use super::guard::Who;
use super::*;

#[derive(Serialize, Debug, PartialEq)]
pub struct Commit {
    pub hash: String,
    pub parents: Vec<String>,
    pub author: String,
    /// Commit time, in ms since the epoch.
    pub at: u64,
    pub subject: String,
    /// Branch and tag names pointing at it, as `git log --format=%D` prints them ("HEAD -> main", "origin/main", "tag: v1").
    pub refs: Vec<String>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct CommitFile {
    pub path: String,
    pub added: u32,
    pub removed: u32,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct CommitDetail {
    pub hash: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    pub at: u64,
    /// The whole message: subject, blank line, body.
    pub message: String,
    pub files: Vec<CommitFile>,
}

const FORMAT: &str = "--format=%H%x1f%P%x1f%an%x1f%ct%x1f%s%x1f%D%x1e";

pub(super) fn parse_log(out: &str) -> Vec<Commit> {
    out.split('\x1e')
        .filter_map(|rec| {
            let mut f = rec.trim_start_matches('\n').split('\x1f');
            let hash = f.next()?.trim().to_owned();
            if hash.is_empty() {
                return None;
            }
            let parents = f.next()?.split_whitespace().map(str::to_owned).collect();
            let author = f.next()?.to_owned();
            let at = f.next()?.trim().parse::<u64>().ok()? * 1000;
            let subject = f.next()?.to_owned();
            let refs = f.next().unwrap_or("").split(", ").map(str::trim).filter(|r| !r.is_empty()).map(str::to_owned).collect();
            Some(Commit { hash, parents, author, at, subject, refs })
        })
        .collect()
}

/// A full or abbreviated commit hash: hex only, so it can never be read as an option or a revision expression.
fn is_hash(s: &str) -> bool {
    (4..=40).contains(&s.len()) && s.chars().all(|c| c.is_ascii_hexdigit())
}

/// Commits newest first, `limit` of them after `skip`: of HEAD, or of every branch and tag with `all`. A `query` keeps the
/// commits whose message or author holds it (any case, as plain text), and a commit whose hash starts with it. A `file`
/// keeps the commits that touched it, following its renames.
#[tauri::command(async)]
pub fn git_log(path: String, all: bool, query: Option<String>, skip: u32, limit: u32, file: Option<String>) -> Result<Vec<Commit>, String> {
    let file = file.filter(|f| !f.is_empty());
    if file.as_deref().is_some_and(|f| !inside_worktree(f)) {
        return Err(tr("Đường dẫn không hợp lệ.", "Invalid path."));
    }
    let query = query.map(|q| q.trim().to_owned()).filter(|q| !q.is_empty());
    if query.as_deref().is_some_and(|q| q.starts_with('-')) {
        return Ok(vec![]);
    }
    let limit = limit.min(1000);
    // Not `--all`: that also walks refs/stash, and a stash is no history.
    let tips: &[&str] = if all { &["--branches", "--tags", "--remotes", "HEAD"] } else { &["HEAD"] };
    // a folder git is not run in has no empty history: said before the list is asked for
    answers(&path, &["rev-parse", "--verify", "--quiet", "HEAD"], Who::Auto)?;
    let run = |extra: &[&str], n: u32, from: u32| -> Vec<Commit> {
        let (n, from) = (n.to_string(), from.to_string());
        let mut args = vec!["--no-optional-locks", "log", "--date-order", FORMAT, "-n", &n, "--skip", &from];
        args.extend(extra);
        args.extend(tips);
        // One file's commits, across its renames.
        if let Some(f) = &file {
            args.extend(["--follow", "--", f.as_str()]);
        }
        // A repo with no commit has no HEAD: no history yet.
        git(&path, &args).map(|out| parse_log(&out)).unwrap_or_default()
    };
    let mut list = match &query {
        None => run(&[], limit, skip),
        // Git ANDs --grep with --author, so each runs alone and the two lists merge, newest first, each commit once.
        // ponytail: deep pages of a search read skip+limit commits twice; fine for the 200-a-page History tab.
        Some(q) => {
            let (grep, author) = (format!("--grep={q}"), format!("--author={q}"));
            let mut both = run(&["-i", "--fixed-strings", &grep], skip + limit, 0);
            for c in run(&["-i", "--fixed-strings", &author], skip + limit, 0) {
                if !both.iter().any(|b| b.hash == c.hash) {
                    both.push(c);
                }
            }
            both.sort_by_key(|c| std::cmp::Reverse(c.at));
            both.into_iter().skip(skip as usize).take(limit as usize).collect()
        }
    };
    if let Some(q) = query.as_deref().filter(|q| is_hash(q) && skip == 0)
        && let Ok(full) = git(&path, &["rev-parse", "--verify", "--quiet", &format!("{q}^{{commit}}")])
            && !list.iter().any(|c| c.hash == full) {
                list.splice(0..0, git(&path, &["log", "-1", FORMAT, &full]).map(|out| parse_log(&out)).unwrap_or_default());
            }
    // a log git did not finish is no empty history
    super::limit::answered(std::path::Path::new(&path))?;
    Ok(list)
}

fn check_hash(hash: &str) -> Result<(), String> {
    if is_hash(hash) { Ok(()) } else { Err(tr(format!("Không phải hash commit: {hash}"), format!("Not a commit hash: {hash}"))) }
}

/// One commit: its whole message, author and files with lines added and removed. A merge compares with its first parent.
#[tauri::command(async)]
pub fn git_commit_detail(path: String, hash: String) -> Result<CommitDetail, String> {
    check_hash(&hash)?;
    let head = git(&path, &["show", "-s", "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%ct%x1f%B", &hash])?;
    let mut f = head.splitn(6, '\x1f');
    let mut next = || f.next().unwrap_or("").to_owned();
    let (full, parents, author, email, at, message) = (next(), next(), next(), next(), next(), next());
    let stat = git(&path, &["show", "--format=", "--numstat", "--diff-merges=first-parent", &full])?;
    let files = stat
        .lines()
        .filter_map(|l| {
            let mut c = l.splitn(3, '\t');
            let added = c.next()?.parse().unwrap_or(0);
            let removed = c.next()?.parse().unwrap_or(0);
            Some(CommitFile { added, removed, path: c.next()?.to_owned() })
        })
        .collect();
    Ok(CommitDetail {
        hash: full,
        parents: parents.split_whitespace().map(str::to_owned).collect(),
        author,
        email,
        at: at.trim().parse::<u64>().unwrap_or(0) * 1000,
        message,
        files,
    })
}

/// The patch one file got in a commit (against the first parent for a merge).
#[tauri::command(async)]
pub fn git_commit_diff(path: String, hash: String, file: String) -> Result<String, String> {
    check_hash(&hash)?;
    if file.starts_with('-') {
        return Err("bad file".into());
    }
    let out = git_bytes(&path, &["show", "--format=", "--diff-merges=first-parent", &hash, "--", &file])?;
    Ok(String::from_utf8_lossy(&out).into_owned())
}

/// Makes a commit that undoes `hash` (a merge is undone against its first parent). A revert that stops on conflicts is
/// aborted, so the worktree is left as it was, and the error says so.
#[tauri::command(async)]
pub fn git_revert(path: String, hash: String) -> Result<(), String> {
    check_hash(&hash)?;
    let merge = git(&path, &["rev-list", "--parents", "-n", "1", &hash])?.split_whitespace().count() > 2;
    let mut args = vec!["revert", "--no-edit"];
    if merge {
        args.extend(["-m", "1"]);
    }
    args.push(&hash);
    press(&path, &args).map(|_| ()).map_err(|e| {
        let _ = press(&path, &["revert", "--abort"]);
        tr(format!("Revert gặp conflict nên đã huỷ, worktree giữ nguyên.\n{e}"), format!("The revert hit conflicts and was aborted; the worktree is unchanged.\n{e}"))
    })
}

#[cfg(test)]
pub(super) fn git_log_file(path: String, file: String) -> Vec<Commit> {
    git_log(path, false, None, 0, 200, Some(file)).unwrap()
}

#[derive(Serialize, Debug, PartialEq)]
pub struct BlameCommit {
    pub author: String,
    pub at: u64,
    pub subject: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Blame {
    /// The commit of each line, by line (0-based); None for a line not committed yet.
    pub lines: Vec<Option<String>>,
    pub commits: std::collections::HashMap<String, BlameCommit>,
}

/// Who last changed each line of a file in the worktree, and in which commit (`git blame --porcelain`).
#[tauri::command(async)]
pub fn git_blame(path: String, file: String) -> Result<Blame, String> {
    if !inside_worktree(&file) {
        return Err(tr("Đường dẫn không hợp lệ.", "Invalid path."));
    }
    not_shown(&path, &file, "HEAD")?;
    let out = git(&path, &["blame", "--porcelain", "--", &file])?;
    let mut lines = Vec::new();
    let mut commits = std::collections::HashMap::new();
    let mut current: Option<(String, String, u64, String)> = None;
    for l in out.lines() {
        // A line's text closes its record.
        if l.starts_with('\t') {
            if let Some((hash, author, at, subject)) = current.take() {
                let mine = hash.chars().all(|c| c == '0');
                if !mine {
                    commits.entry(hash.clone()).or_insert(BlameCommit { author, at, subject });
                }
                lines.push((!mine).then_some(hash));
            }
            continue;
        }
        let mut words = l.splitn(2, ' ');
        let head = words.next().unwrap_or("");
        let rest = words.next().unwrap_or("");
        if head.len() == 40 && head.chars().all(|c| c.is_ascii_hexdigit()) {
            let known = commits.get(head).map(|c: &BlameCommit| (c.author.clone(), c.at, c.subject.clone()));
            let (author, at, subject) = known.unwrap_or_default();
            current = Some((head.to_owned(), author, at, subject));
        } else if let Some(c) = current.as_mut() {
            match head {
                "author" => c.1 = rest.to_owned(),
                "author-time" => c.2 = rest.parse::<u64>().unwrap_or(0) * 1000,
                "summary" => c.3 = rest.to_owned(),
                _ => {}
            }
        }
    }
    Ok(Blame { lines, commits })
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Compare {
    /// Commits only on the current branch, and only on the other.
    pub ahead: u32,
    pub behind: u32,
    /// Files the current branch changed since it split from the other, as a pull request would show them.
    pub files: Vec<CommitFile>,
}

/// A branch the compare may name: one git lists, local or remote, so it is never read as an option.
fn known_ref(path: &str, name: &str) -> Result<(), String> {
    let refs = git(path, &["for-each-ref", "--format=%(refname:short)", "refs/heads/", "refs/remotes/"])?;
    if name.starts_with('-') || !refs.lines().any(|r| r == name) {
        return Err(tr(format!("Không có branch {name}"), format!("No branch {name}")));
    }
    Ok(())
}

#[tauri::command(async)]
pub fn git_compare(path: String, other: String) -> Result<Compare, String> {
    known_ref(&path, &other)?;
    let counts = git(&path, &["rev-list", "--left-right", "--count", &format!("HEAD...{other}")])?;
    let mut n = counts.split_whitespace().map(|x| x.parse::<u32>().unwrap_or(0));
    let (ahead, behind) = (n.next().unwrap_or(0), n.next().unwrap_or(0));
    let stat = git(&path, &["diff", "--numstat", &format!("{other}...HEAD")])?;
    let files = stat
        .lines()
        .filter_map(|l| {
            let mut c = l.splitn(3, '\t');
            let added = c.next()?.parse().unwrap_or(0);
            let removed = c.next()?.parse().unwrap_or(0);
            Some(CommitFile { added, removed, path: c.next()?.to_owned() })
        })
        .collect();
    Ok(Compare { ahead, behind, files })
}

/// One file's patch on the current branch since it split from `other`.
#[tauri::command(async)]
pub fn git_compare_diff(path: String, other: String, file: String) -> Result<String, String> {
    known_ref(&path, &other)?;
    if file.starts_with('-') {
        return Err("bad file".into());
    }
    let out = git_bytes(&path, &["diff", &format!("{other}...HEAD"), "--", &file])?;
    Ok(String::from_utf8_lossy(&out).into_owned())
}
