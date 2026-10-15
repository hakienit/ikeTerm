use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::process::Command;

use serde::Serialize;
use tauri::AppHandle;

use crate::pty::login_path;

#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub path: String,
    /// None for a detached HEAD.
    pub branch: Option<String>,
    /// The first entry of `git worktree list` is the repo's own checkout.
    pub is_main: bool,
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
    let mut cmd = Command::new("git");
    cmd.args(["-C", path]).args(args);
    if let Some(p) = login_path() {
        cmd.env("PATH", p);
    }
    let out = cmd.output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_owned();
        return Err(if err.is_empty() { format!("git {} lỗi", args.join(" ")) } else { err });
    }
    // Only the end is trimmed: `status --porcelain` lines start with a significant space.
    Ok(String::from_utf8_lossy(&out.stdout).trim_end().to_owned())
}

/// Top-level directory of the git repo that contains `path`.
#[tauri::command]
pub fn repo_root(path: String) -> Result<String, String> {
    git(&path, &["rev-parse", "--show-toplevel"]).map_err(|_| format!("Không phải git repo: {path}"))
}

fn parse_worktrees(text: &str) -> Vec<Worktree> {
    let mut out = Vec::new();
    for block in text.split("\n\n") {
        let (mut path, mut branch, mut bare) = (None, None, false);
        for line in block.lines() {
            if let Some(p) = line.strip_prefix("worktree ") {
                path = Some(p.to_owned());
            } else if let Some(b) = line.strip_prefix("branch ") {
                branch = Some(b.strip_prefix("refs/heads/").unwrap_or(b).to_owned());
            } else if line == "bare" {
                bare = true;
            }
        }
        if let (Some(path), false) = (path, bare) {
            let is_main = out.is_empty();
            out.push(Worktree { path, branch, is_main });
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
fn add_worktree(repo: &str, root: &Path, name: &str, branch: &str) -> Result<Worktree, String> {
    if !valid_name(name) {
        return Err("Tên task chỉ gồm chữ, số, '-', '_', '.' và không bắt đầu bằng '-' hoặc '.'.".into());
    }
    if branch.starts_with('-') || git(repo, &["check-ref-format", "--branch", branch]).is_err() {
        return Err(format!("Tên branch không hợp lệ: {branch}"));
    }
    let repo_name = Path::new(repo)
        .file_name()
        .ok_or("Đường dẫn repo không hợp lệ")?;
    let path = root.join(repo_name).join(name);
    if path.exists() {
        return Err(format!("Đã có thư mục {}", path.display()));
    }
    fs::create_dir_all(path.parent().expect("path has a parent")).map_err(|e| e.to_string())?;
    let path = path.to_string_lossy().into_owned();
    git(repo, &["worktree", "add", "-b", branch, &path])?;
    Ok(Worktree {
        path,
        branch: Some(branch.to_owned()),
        is_main: false,
    })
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
        out.push(Change { path: path.to_owned(), status });
    }
    out
}

const MAX_DIFF_BYTES: usize = 200_000;

/// Only paths inside the worktree: no absolute path, no `..`.
fn inside_worktree(file: &str) -> bool {
    let p = Path::new(file);
    !file.is_empty() && p.is_relative() && p.components().all(|c| matches!(c, std::path::Component::Normal(_)))
}

/// Diff of one file against HEAD. An untracked file is diffed against nothing, so it shows as all added.
fn file_diff_text(path: &str, file: &str, untracked: bool) -> Result<String, String> {
    if !inside_worktree(file) {
        return Err(format!("Đường dẫn không hợp lệ: {file}"));
    }
    let text = if untracked {
        // `--no-index` exits 1 when the files differ, so git() would call that a failure.
        let mut cmd = Command::new("git");
        cmd.args(["-C", path, "diff", "--no-index", "--no-color", "--", "/dev/null", file]);
        if let Some(p) = login_path() {
            cmd.env("PATH", p);
        }
        let out = cmd.output().map_err(|e| e.to_string())?;
        if out.status.code().is_none_or(|c| c > 1) {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_owned());
        }
        String::from_utf8_lossy(&out.stdout).into_owned()
    } else {
        git(path, &["--no-optional-locks", "diff", "--no-color", "HEAD", "--", file])?
    };
    Ok(match text.char_indices().nth(MAX_DIFF_BYTES) {
        Some((i, _)) => format!("{}\n… cắt bớt, diff quá dài", &text[..i]),
        None => text,
    })
}

/// Removes the worktree directory. The branch stays. Without `force`, git refuses a dirty tree.
fn remove_worktree(repo: &str, path: &str, force: bool) -> Result<(), String> {
    match list_worktrees(repo)?.iter().find(|w| w.path == path) {
        None => return Err("Không phải worktree của repo này.".into()),
        Some(w) if w.is_main => return Err("Không xóa được worktree chính của repo.".into()),
        Some(_) => {}
    }
    let mut args = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.extend(["--", path]);
    git(repo, &args).map(|_| ())
}

#[tauri::command(async)]
pub fn worktree_list(repo: String) -> Result<Vec<Worktree>, String> {
    list_worktrees(&repo)
}

#[tauri::command(async)]
pub fn worktree_add(app: AppHandle, repo: String, name: String, branch: Option<String>) -> Result<Worktree, String> {
    let root = crate::config::worktree_root(&app)?;
    add_worktree(&repo, &root, &name, branch.as_deref().unwrap_or(&name))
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
    paths
        .into_iter()
        .filter_map(|path| {
            let text = git(&path, &["--no-optional-locks", "status", "--porcelain=v2", "--branch"]).ok()?;
            Some((path, parse_status(&text)))
        })
        .collect()
}

#[tauri::command(async)]
pub fn worktree_changes(path: String) -> Result<Vec<Change>, String> {
    Ok(parse_changes(&git(&path, &["--no-optional-locks", "status", "--porcelain=v1", "-uall", "-z"])?))
}

#[tauri::command(async)]
pub fn file_diff(path: String, file: String, untracked: bool) -> Result<String, String> {
    file_diff_text(&path, &file, untracked)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_changes_maps_status_and_skips_rename_source() {
        let sample = " M a.txt\0?? new file.txt\0A  b.txt\0 D gone.txt\0R  new.txt\0old.txt\0UU c.txt\0";
        let got: Vec<_> = parse_changes(sample).into_iter().map(|c| (c.path, c.status)).collect();
        let want = [("a.txt", 'M'), ("new file.txt", '?'), ("b.txt", 'A'), ("gone.txt", 'D'), ("new.txt", 'R'), ("c.txt", 'U')];
        assert_eq!(got, want.map(|(p, s)| (p.to_owned(), s)));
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
                      worktree /w/detached\nHEAD ccc\ndetached\n";
        let list = parse_worktrees(sample);
        assert_eq!(list.len(), 3);
        assert_eq!(list[0], Worktree { path: "/r/main".into(), branch: Some("main".into()), is_main: true });
        assert_eq!(list[1].branch.as_deref(), Some("feat/task"));
        assert!(!list[1].is_main);
        assert_eq!(list[2].branch, None);
    }

    #[test]
    fn valid_name_rejects_path_tricks() {
        assert!(valid_name("fix-login_2.1"));
        for bad in ["", "-x", ".hidden", "a/b", "a b", "..", "x\n"] {
            assert!(!valid_name(bad), "{bad:?}");
        }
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
    fn worktree_lifecycle_blocks_dirty_and_keeps_branch() {
        let base = std::env::temp_dir().join(format!("iketerm-wt-{}", std::process::id()));
        fs::create_dir_all(&base).unwrap();
        let base = fs::canonicalize(&base).unwrap();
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
        assert!(file_diff_text(&wt.path, "a.txt", false).unwrap().contains("+changed"));
        assert!(file_diff_text(&wt.path, "x.txt", true).unwrap().contains("+x"), "untracked file shows as added");
        assert!(file_diff_text(&wt.path, "../repo/a.txt", false).is_err());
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
}
