//! What a task's folder would put in a pull request (IKE-199): its branch against a base of origin's, commits and the work not
//! committed yet, untracked files included. The host reads it for the Desktop, on whichever machine the folder is.

use std::collections::{BTreeMap, HashSet};

use sha2::{Digest, Sha256};

use crate::host_proto::msg::{ReviewFile, ReviewOk};
use crate::lang::tr;

use super::*;

/// origin's branches as `origin/<name>`, without `origin/HEAD`.
fn origin_branches(path: &str) -> Result<Vec<String>, String> {
    let out = git(path, &["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin/"])?;
    Ok(out.lines().filter(|b| b.starts_with("origin/") && *b != "origin/HEAD").map(str::to_owned).collect())
}

/// Why no pull request can be made from the folder now, or none.
fn blocked(path: &str, branch: &Option<String>) -> Option<String> {
    if branch.is_none() {
        return Some(tr("HEAD đang tách khỏi nhánh", "HEAD is detached"));
    }
    let busy = ["MERGE_HEAD", "rebase-merge", "rebase-apply", "CHERRY_PICK_HEAD"].iter().any(|p| {
        git(path, &["rev-parse", "--git-path", p]).is_ok_and(|rel| std::path::Path::new(path).join(rel).exists())
    });
    busy.then(|| tr("Đang merge hoặc rebase dở", "A merge or rebase is in progress"))
}

fn forge(path: &str) -> Option<String> {
    let url = git(path, &["remote", "get-url", "origin"]).ok()?.to_lowercase();
    ["github", "gitlab"].into_iter().find(|f| url.contains(f)).map(str::to_owned)
}

/// Splits `-z` output of `--name-status` into (status, path) pairs.
fn name_status(text: &str) -> Vec<(String, String)> {
    let parts: Vec<&str> = text.split('\0').filter(|p| !p.is_empty()).collect();
    parts.chunks(2).filter(|c| c.len() == 2).map(|c| (c[0][..1].to_owned(), c[1].to_owned())).collect()
}

/// The top of the repo the folder is in: every path of a review is relative to it, whichever subfolder a task ran in.
pub fn top(path: &str) -> Result<String, String> {
    git(path, &["rev-parse", "--show-toplevel"]).map_err(|_| tr(format!("{path} không phải repo git"), format!("{path} is not a git repo")))
}

/// Lines added in an untracked file, read from the file itself (one git process per file is too slow for many); none for a binary
/// or one that cannot be read, such as a nested repo git lists as `dir/`.
fn untracked_lines(top: &str, file: &str) -> Option<u32> {
    let bytes = std::fs::read(std::path::Path::new(top).join(file)).ok()?;
    if bytes.contains(&0) {
        return None;
    }
    let n = bytes.iter().filter(|b| **b == b'\n').count() + usize::from(bytes.last().is_some_and(|b| *b != b'\n'));
    u32::try_from(n).ok()
}

/// Reads the folder's pull request against `base`, or origin's default branch.
pub fn read(path: &str, base: Option<&str>) -> Result<ReviewOk, String> {
    let cwd = top(path)?;
    let branch = git(&cwd, &["symbolic-ref", "--short", "-q", "HEAD"]).ok().filter(|b| !b.is_empty());
    let bases = origin_branches(&cwd)?;
    let base = match base {
        Some(b) if bases.iter().any(|x| x == b) => Some(b.to_owned()),
        Some(b) => return Err(tr(format!("Không có branch {b}"), format!("No branch {b}"))),
        None => git(&cwd, &["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"]).ok().filter(|b| bases.contains(b)),
    };
    let mut r = ReviewOk { blocked: blocked(&cwd, &branch), forge: forge(&cwd), ..Default::default() };
    let status = git(&cwd, &["--no-optional-locks", "status", "--porcelain=v1", "-uall", "-z"])?;
    let head = git(&cwd, &["rev-parse", "-q", "--verify", "HEAD"]).unwrap_or_default();
    // what each changed file holds now, so an edit after the review shows too
    // ponytail: every changed path is one argument; a folder with tens of thousands of changes would need --stdin-paths
    let changed: Vec<String> = parse_changes(&status).into_iter().map(|c| c.path).filter(|p| inside_worktree(p) && std::path::Path::new(&cwd).join(p).is_file()).collect();
    let mut args = vec!["hash-object", "--no-filters", "--"];
    args.extend(changed.iter().map(String::as_str));
    let blobs = if changed.is_empty() { String::new() } else { git(&cwd, &args)? };
    r.stamp = format!("{:x}", Sha256::digest(format!("{head}\0{}\0{status}\0{blobs}", base.as_deref().unwrap_or("")).as_bytes()));
    if let Some(base) = &base {
        let mb = git(&cwd, &["merge-base", "HEAD", base])?;
        r.ahead = git(&cwd, &["rev-list", "--count", &format!("{mb}..HEAD")])?.parse().unwrap_or(0);
        r.on_base = branch.as_deref() == base.strip_prefix("origin/");
        let committed: HashSet<String> = git(&cwd, &["diff", "--no-ext-diff", "--no-renames", "--name-only", "-z", &mb, "HEAD"])?.split('\0').filter(|p| !p.is_empty()).map(str::to_owned).collect();
        let changes = parse_changes(&status);
        let uncommitted: HashSet<&str> = changes.iter().map(|c| c.path.as_str()).collect();
        // the working tree against where the branch left its base: commits and work not committed, as the pull request will hold it
        let mut files: BTreeMap<String, ReviewFile> = BTreeMap::new();
        for (st, p) in name_status(&git(&cwd, &["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--name-status", "-z", &mb])?) {
            let file = ReviewFile { committed: committed.contains(&p), uncommitted: uncommitted.contains(p.as_str()), path: p.clone(), status: st, added: None, removed: None };
            files.insert(p, file);
        }
        let numstat = git(&cwd, &["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--numstat", "-z", &mb])?;
        for rec in numstat.split('\0') {
            let mut c = rec.splitn(3, '\t');
            let (Some(a), Some(d), Some(p)) = (c.next(), c.next(), c.next()) else { continue };
            if let Some(f) = files.get_mut(p) {
                (f.added, f.removed) = (a.parse().ok(), d.parse().ok());
            }
        }
        for c in changes.iter().filter(|c| c.status == '?' && inside_worktree(&c.path)) {
            let added = untracked_lines(&cwd, &c.path);
            let removed = added.map(|_| 0);
            files.insert(c.path.clone(), ReviewFile { path: c.path.clone(), status: "?".into(), added, removed, committed: false, uncommitted: true });
        }
        r.files = files.into_values().collect();
    }
    Ok(ReviewOk { cwd, branch, base, bases, ..r })
}

/// One file's patch: the working tree against where the branch left `base`; an untracked file against nothing. Cut when too long.
pub fn file_diff(path: &str, base: &str, file: &str) -> Result<String, String> {
    let top = top(path)?;
    let path = top.as_str();
    if !inside_worktree(file) {
        return Err(tr(format!("Đường dẫn không hợp lệ: {file}"), format!("Invalid path: {file}")));
    }
    if !origin_branches(path)?.iter().any(|b| b == base) {
        return Err(tr(format!("Không có branch {base}"), format!("No branch {base}")));
    }
    let untracked = git(path, &["--no-optional-locks", "status", "--porcelain=v1", "-uall", "-z", "--", file])?.starts_with("??");
    let text = if untracked {
        diff_untracked(path, "--no-color", file)?
    } else {
        let mb = git(path, &["merge-base", "HEAD", base])?;
        git(path, &["--no-optional-locks", "diff", "--no-ext-diff", "--no-textconv", "--no-color", &mb, "--", file])?
    };
    Ok(match text.char_indices().nth(MAX_DIFF_BYTES) {
        Some((i, _)) => tr(format!("{}\n… cắt bớt, diff quá dài", &text[..i]), format!("{}\n… truncated, the diff is too long", &text[..i])),
        None => text,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::process::Command;

    fn run(dir: &Path, args: &[&str]) {
        let ok = Command::new("git").current_dir(dir).args(args).output().unwrap().status.success();
        assert!(ok, "git {args:?}");
    }

    /// A clone of a bare origin whose default branch is main, with one commit.
    fn clone(name: &str) -> (PathBuf, String) {
        let root = std::env::temp_dir().join(format!("iketerm-review-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let (bare, work) = (root.join("origin.git"), root.join("work"));
        fs::create_dir_all(&root).unwrap();
        run(&root, &["init", "-q", "--bare", "-b", "main", bare.to_str().unwrap()]);
        run(&root, &["clone", "-q", bare.to_str().unwrap(), work.to_str().unwrap()]);
        run(&work, &["config", "user.name", "t"]);
        run(&work, &["config", "user.email", "t@t.invalid"]);
        run(&work, &["checkout", "-q", "-b", "main"]);
        fs::write(work.join("a.txt"), "one\n").unwrap();
        run(&work, &["add", "."]);
        run(&work, &["commit", "-q", "-m", "first"]);
        run(&work, &["push", "-q", "-u", "origin", "main"]);
        run(&work, &["remote", "set-head", "origin", "main"]);
        (root, work.to_str().unwrap().to_owned())
    }

    #[test]
    fn a_branch_holds_its_commits_and_the_work_not_committed_against_origins_default() {
        let (root, w) = clone("read");
        let p = Path::new(&w);
        // on the base's own branch, nothing changed
        let r = read(&w, None).unwrap();
        assert_eq!((r.branch.as_deref(), r.base.as_deref(), r.on_base, r.ahead, r.files.len()), (Some("main"), Some("origin/main"), true, 0, 0));
        assert_eq!(r.blocked, None);
        run(p, &["checkout", "-q", "-b", "fix"]);
        fs::write(p.join("a.txt"), "one\ntwo\n").unwrap();
        run(p, &["commit", "-q", "-am", "two"]);
        fs::write(p.join("b.txt"), "new\n").unwrap();
        fs::write(p.join("bin.dat"), [0u8, 1, 2]).unwrap();
        let r = read(&w, None).unwrap();
        assert_eq!((r.on_base, r.ahead), (false, 1));
        let by = |n: &str| r.files.iter().find(|f| f.path == n).unwrap().clone();
        assert_eq!((by("a.txt").status.as_str(), by("a.txt").added, by("a.txt").committed, by("a.txt").uncommitted), ("M", Some(1), true, false));
        assert_eq!((by("b.txt").status.as_str(), by("b.txt").added, by("b.txt").committed, by("b.txt").uncommitted), ("?", Some(1), false, true));
        assert_eq!(by("bin.dat").added, None);
        // the stamp changes with the folder
        fs::write(p.join("b.txt"), "new\nmore\n").unwrap();
        assert_ne!(read(&w, None).unwrap().stamp, r.stamp);
        // a task that ran in a subfolder reads the whole repo, its paths from the top
        fs::create_dir_all(p.join("sub")).unwrap();
        let sub = p.join("sub").to_str().unwrap().to_owned();
        assert_eq!(read(&sub, None).unwrap().files.len(), 3);
        assert!(file_diff(&sub, "origin/main", "a.txt").unwrap().contains("+two"));
        // a nested repo is listed, with no counts, and fails nothing
        run(p, &["init", "-q", "nested"]);
        fs::write(p.join("nested/x"), "x\n").unwrap();
        assert!(read(&w, None).unwrap().files.iter().any(|f| f.path.starts_with("nested") && f.added.is_none()));
        fs::remove_dir_all(p.join("nested")).unwrap();
        // a file's diff: committed and not
        assert!(file_diff(&w, "origin/main", "a.txt").unwrap().contains("+two"));
        assert!(file_diff(&w, "origin/main", "b.txt").unwrap().contains("+more"));
        assert!(file_diff(&w, "origin/main", "../x").is_err());
        assert!(file_diff(&w, "--output=x", "a.txt").is_err());
        // no default branch on origin: the user picks one of its branches
        run(p, &["remote", "set-head", "origin", "-d"]);
        let r = read(&w, None).unwrap();
        assert_eq!((r.base, r.bases, r.files.len()), (None, vec!["origin/main".to_owned()], 0));
        assert_eq!(read(&w, Some("origin/main")).unwrap().ahead, 1);
        assert!(read(&w, Some("origin/nope")).is_err());
        // detached: no pull request
        run(p, &["checkout", "-q", "--detach"]);
        assert!(read(&w, Some("origin/main")).unwrap().blocked.is_some());
        let _ = fs::remove_dir_all(root);
    }
}
