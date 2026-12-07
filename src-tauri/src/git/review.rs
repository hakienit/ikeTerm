//! What a task's folder would put in a pull request (IKE-199): its branch against a base of origin's, commits and the work not
//! committed yet, untracked files included. The host reads it for the Desktop, on whichever machine the folder is.

use std::collections::{BTreeMap, HashSet};
use std::process::Command;
use std::sync::Mutex;
use std::time::Duration;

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

/// `github` or `gitlab`, from the host of origin's URL (`https://host/…`, `ssh://user@host/…` or `user@host:…`), never its path.
fn forge(path: &str) -> Option<String> {
    let url = git(path, &["remote", "get-url", "origin"]).ok()?.to_lowercase();
    let rest = url.split_once("://").map_or(url.as_str(), |(_, r)| r);
    let host = rest.split(['/', ':']).next()?.rsplit('@').next()?;
    ["github", "gitlab"].into_iter().find(|f| host.contains(f)).map(str::to_owned)
}

/// More changed paths than this is a folder no pull request should hold whole (a dependency folder not ignored, say).
const PATHS_MAX: usize = 2000;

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
/// Only a regular file of at most 2 MB is read: a link may lead to a pipe or a device, and a big file is not counted.
fn untracked_lines(top: &str, file: &str) -> Option<u32> {
    let path = std::path::Path::new(top).join(file);
    let meta = std::fs::symlink_metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > 2_000_000 {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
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
    let many = parse_changes(&status).len();
    if many > PATHS_MAX {
        r.blocked = Some(tr(
            format!("{many} file thay đổi, quá nhiều cho một PR; thêm thư mục không cần vào .gitignore rồi xem lại"),
            format!("{many} changed files, too many for one pull request; add the folders it should not hold to .gitignore, then review again"),
        ));
    }
    let head = git(&cwd, &["rev-parse", "-q", "--verify", "HEAD"]).unwrap_or_default();
    // what each changed file holds now, so an edit after the review shows too
    // ponytail: every changed path is one argument; a folder with tens of thousands of changes would need --stdin-paths
    let changed: Vec<String> = parse_changes(&status).into_iter().map(|c| c.path).filter(|p| inside_worktree(p) && std::path::Path::new(&cwd).join(p).is_file()).collect();
    let mut args = vec!["hash-object", "--no-filters", "--"];
    args.extend(changed.iter().map(String::as_str));
    let blobs = if changed.is_empty() || many > PATHS_MAX { String::new() } else { git(&cwd, &args)? };
    r.stamp = format!("{:x}", Sha256::digest(format!("{head}\0{}\0{status}\0{blobs}", base.as_deref().unwrap_or("")).as_bytes()));
    if let Some(base) = &base {
        let mb = git(&cwd, &["merge-base", "HEAD", base])?;
        r.ahead = git(&cwd, &["rev-list", "--count", &format!("{mb}..HEAD")])?.parse().unwrap_or(0);
        // on the base's own branch, or on origin's default one with another base picked: commits there would go straight to it
        let default = git(&cwd, &["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"]).unwrap_or_default();
        r.on_base = [base.as_str(), default.as_str()].iter().any(|b| b.strip_prefix("origin/").is_some_and(|b| branch.as_deref() == Some(b)));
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
            let added = if many > PATHS_MAX { None } else { untracked_lines(&cwd, &c.path) };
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

/// What the user confirmed: the review it saw (its stamp, against `base`), the branch to make when the folder is on the base's own, and
/// the pull request's text.
pub struct PrAsk<'a> {
    pub stamp: &'a str,
    pub base: &'a str,
    pub branch: Option<&'a str>,
    pub title: &'a str,
    pub body: &'a str,
}

/// One pull request made at a time on this host: a second click waits for nothing, it is refused.
static MAKING: Mutex<()> = Mutex::new(());

/// A program run in the folder, killed after `secs`: a commit hook or a prompt nobody sees cannot hold the host. Its stdout, or why not.
fn capped(top: &str, program: &str, args: &[&str], stdin: Option<&str>, secs: u64) -> Result<String, String> {
    let mut cmd = Command::new(crate::platform::program(&forge_program(program)));
    if program == "git" {
        cmd.args(["-C", top]).args(SAFE);
    }
    cmd.current_dir(top).args(args);
    if let Some(p) = crate::pty::login_path() {
        cmd.env("PATH", p);
    }
    // no prompt can wait for an answer nobody gives
    cmd.envs([("GIT_TERMINAL_PROMPT", "0"), ("GH_PROMPT_DISABLED", "1"), ("NO_COLOR", "1")]);
    crate::platform::hide_window(&mut cmd);
    let out = crate::fetch::run_capped(cmd, stdin.map(str::to_owned), Duration::from_secs(secs))?;
    let shown = || format!("{program} {}", args.first().copied().unwrap_or(""));
    match out.code {
        Some(0) => Ok(out.stdout.trim_end().to_owned()),
        None => Err(tr(format!("{} chạy quá {secs} giây nên đã dừng", shown()), format!("{} ran over {secs} seconds and was stopped", shown()))),
        Some(_) => Err(Some(out.stderr.trim()).filter(|e| !e.is_empty()).map(str::to_owned).unwrap_or_else(|| tr(format!("{} lỗi", shown()), format!("{} failed", shown())))),
    }
}

/// Where a test keeps its stub `gh` and `glab`.
#[cfg(test)]
static FORGE_DIR: Mutex<Option<String>> = Mutex::new(None);

/// `gh` and `glab` by name; a test points them at stubs.
fn forge_program(name: &str) -> String {
    #[cfg(test)]
    if let (true, Some(dir)) = (name != "git", FORGE_DIR.lock().unwrap().clone()) {
        return format!("{dir}/{name}");
    }
    name.to_owned()
}

/// Every path `git status -z` names, a rename's old path too, so its deletion is committed with it.
fn status_paths(status: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut parts = status.split('\0');
    while let Some(entry) = parts.next() {
        let Some(path) = entry.get(3..) else { continue };
        out.push(path.to_owned());
        if matches!(entry.as_bytes()[0], b'R' | b'C') {
            out.extend(parts.next().map(str::to_owned));
        }
    }
    out
}

fn url_in(text: &str) -> Option<String> {
    text.split_whitespace().rev().find(|w| w.starts_with("https://") || w.starts_with("http://")).map(str::to_owned)
}

/// The open pull request of `branch`, if one is there already.
fn open_pr(top: &str, forge: &str, branch: &str) -> Result<Option<String>, String> {
    if forge == "github" {
        let out = capped(top, "gh", &["pr", "list", &format!("--head={branch}"), "--state=open", "--json=url", "--jq=.[0].url"], None, 60)?;
        return Ok(url_in(&out));
    }
    let out = capped(top, "glab", &["mr", "list", &format!("--source-branch={branch}"), "--output=json"], None, 60)?;
    let list: Vec<serde_json::Value> = serde_json::from_str(&out).unwrap_or_default();
    Ok(list.first().and_then(|m| m["web_url"].as_str()).map(str::to_owned))
}

/// Makes the pull request the user confirmed, from the folder as it was reviewed: a new branch when the folder is on the base's own,
/// a commit of everything not committed, a push, then the pull request. Each step runs only when needed, so a retry after a failed push
/// finishes the work, and a pull request already open is given back. Returns the branch and the link.
pub fn create_pr(path: &str, ask: &PrAsk) -> Result<(String, String), String> {
    let Ok(_one) = MAKING.try_lock() else {
        return Err(tr("Đang tạo một PR khác trên host này", "Another pull request is being made on this host"));
    };
    let r = read(path, Some(ask.base))?;
    if r.stamp != ask.stamp {
        return Err(tr("Thư mục đã đổi từ lúc bạn xem; xem lại rồi tạo PR", "The folder changed since you reviewed it; review it again, then create the PR"));
    }
    if let Some(why) = r.blocked {
        return Err(why);
    }
    let forge = r.forge.as_deref().ok_or_else(|| tr("Origin không phải GitHub hay GitLab", "origin is neither GitHub nor GitLab"))?;
    if ask.title.trim().is_empty() {
        return Err(tr("PR cần tiêu đề", "A pull request needs a title"));
    }
    if r.ahead == 0 && r.files.is_empty() {
        return Err(tr("Không có thay đổi nào để tạo PR", "There is nothing to put in a pull request"));
    }
    let top = r.cwd.as_str();
    let branch = if r.on_base {
        let b = ask.branch.map(str::trim).filter(|b| !b.is_empty()).ok_or_else(|| tr("Cần tên nhánh mới", "A new branch name is needed"))?;
        if b.starts_with('-') || git(top, &["check-ref-format", "--branch", b]).is_err() {
            return Err(tr(format!("Tên nhánh không hợp lệ: {b}"), format!("Not a valid branch name: {b}")));
        }
        capped(top, "git", &["checkout", "-q", "-b", b], None, 30)?;
        b.to_owned()
    } else {
        r.branch.clone().unwrap_or_default()
    };
    // what is not committed yet: every path git names now, which the stamp says is what the user saw
    let paths = status_paths(&git(top, &["--no-optional-locks", "status", "--porcelain=v1", "-uall", "-z"])?);
    if !paths.is_empty() {
        let mut add = vec!["--literal-pathspecs", "add", "-A", "--"];
        // a nested repo (`dir/`) would go in as a link to its commit: it stays out
        add.extend(paths.iter().filter(|p| !p.ends_with('/')).map(String::as_str));
        capped(top, "git", &add, None, 60)?;
        capped(top, "git", &["commit", "-q", "-m", ask.title], None, 120)?;
    }
    capped(top, "git", &["push", "-q", "-u", "origin", &branch], None, 180)?;
    if let Some(url) = open_pr(top, forge, &branch)? {
        return Ok((branch, url));
    }
    let base = ask.base.strip_prefix("origin/").unwrap_or(ask.base);
    let (title, head) = (format!("--title={}", ask.title), format!("--head={branch}"));
    let out = if forge == "github" {
        capped(top, "gh", &["pr", "create", &format!("--base={base}"), &head, &title, "--body-file=-"], Some(ask.body), 120)?
    } else {
        let (source, target) = (format!("--source-branch={branch}"), format!("--target-branch={base}"));
        capped(top, "glab", &["mr", "create", &source, &target, &title, "--description-file=-", "--yes"], Some(ask.body), 120)?
    };
    let url = url_in(&out).ok_or_else(|| tr("Đã tạo PR nhưng không đọc được link", "The pull request was made, but its link could not be read"))?;
    Ok((branch, url))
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
        let (bare, work) = (root.join("github.git"), root.join("work"));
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

    #[cfg(unix)]
    #[test]
    fn a_pull_request_is_made_from_what_was_reviewed_once_and_a_retry_gives_back_the_open_one() {
        use std::os::unix::fs::PermissionsExt;
        let (root, w) = clone("pr");
        let p = Path::new(&w);
        // a GitHub origin to read, the bare one to push to
        let bare = root.join("github.git").to_str().unwrap().to_owned();
        run(p, &["remote", "set-url", "origin", "https://github.com/o/r.git"]);
        run(p, &["remote", "set-url", "--push", "origin", &bare]);
        let stubs = root.join("bin");
        fs::create_dir_all(&stubs).unwrap();
        let log = root.join("gh.log");
        let gh = format!(
            "#!/bin/sh\necho \"$@\" >> {log}\nif [ \"$1 $2\" = \"pr list\" ]; then cat {open} 2>/dev/null; exit 0; fi\ncat > {body}\necho https://github.com/o/r/pull/7\n",
            log = log.display(),
            open = root.join("open").display(),
            body = root.join("body").display()
        );
        fs::write(stubs.join("gh"), gh).unwrap();
        fs::set_permissions(stubs.join("gh"), fs::Permissions::from_mode(0o755)).unwrap();
        *FORGE_DIR.lock().unwrap() = Some(stubs.to_str().unwrap().to_owned());
        // nothing to send: no branch is made
        let clean: &'static str = Box::leak(read(&w, None).unwrap().stamp.into_boxed_str());
        assert!(create_pr(&w, &PrAsk { stamp: clean, base: "origin/main", branch: Some("fix/x"), title: "t", body: "" }).is_err());
        assert_eq!(git(&w, &["symbolic-ref", "--short", "HEAD"]).unwrap(), "main");
        fs::write(p.join("a.txt"), "one\ntwo\n").unwrap();
        fs::write(p.join("c.txt"), "new\n").unwrap();
        let r = read(&w, None).unwrap();
        assert!(r.on_base);
        // on origin's default branch with another base picked, a new branch is still needed: nothing goes to main
        run(p, &["push", "-q", "origin", "main:develop"]);
        run(p, &["fetch", "-q", &bare, "+refs/heads/*:refs/remotes/origin/*"]);
        let r2 = read(&w, Some("origin/develop")).unwrap();
        assert!(r2.on_base);
        let s2: &'static str = Box::leak(r2.stamp.into_boxed_str());
        assert!(create_pr(&w, &PrAsk { stamp: s2, base: "origin/develop", branch: None, title: "t", body: "" }).is_err());
        assert_eq!(git(&w, &["symbolic-ref", "--short", "HEAD"]).unwrap(), "main");
        let ask = |stamp: &'static str, branch: Option<&'static str>| PrAsk { stamp, base: "origin/main", branch, title: "-Fix login", body: "Body\n" };
        // a folder changed since the review is refused, as is a branch name read as an option
        assert!(create_pr(&w, &ask("old", Some("fix/x"))).is_err());
        assert_eq!(git(&w, &["symbolic-ref", "--short", "HEAD"]).unwrap(), "main");
        let stamp: &'static str = Box::leak(r.stamp.into_boxed_str());
        assert!(create_pr(&w, &ask(stamp, Some("-x"))).is_err());
        let (branch, url) = create_pr(&w, &ask(stamp, Some("fix/x"))).unwrap();
        assert_eq!((branch.as_str(), url.as_str()), ("fix/x", "https://github.com/o/r/pull/7"));
        // the folder stays on the new branch, everything committed and pushed
        assert_eq!(git(&w, &["symbolic-ref", "--short", "HEAD"]).unwrap(), "fix/x");
        assert_eq!(git(&w, &["status", "--porcelain"]).unwrap(), "");
        assert!(!git(&w, &["ls-remote", &bare, "fix/x"]).unwrap().is_empty());
        assert_eq!(git(&w, &["log", "-1", "--format=%s"]).unwrap(), "-Fix login");
        let calls = fs::read_to_string(&log).unwrap();
        assert!(calls.contains("pr create --base=main --head=fix/x --title=-Fix login --body-file=-"), "{calls}");
        assert_eq!(fs::read_to_string(root.join("body")).unwrap(), "Body\n");
        // a retry finds the open one and makes no second
        fs::write(root.join("open"), "https://github.com/o/r/pull/7\n").unwrap();
        let stamp: &'static str = Box::leak(read(&w, None).unwrap().stamp.into_boxed_str());
        assert_eq!(create_pr(&w, &ask(stamp, None)).unwrap().1, "https://github.com/o/r/pull/7");
        assert_eq!(fs::read_to_string(&log).unwrap().matches("pr create").count(), 1);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn the_forge_is_read_from_origins_host_only() {
        let (root, w) = clone("forge");
        let p = Path::new(&w);
        for (url, want) in [
            ("git@github.com:o/r.git", Some("github")),
            ("https://gitlab.example.com/g/github-mirror.git", Some("gitlab")),
            ("ssh://git@code.example.com/github/r.git", None),
            ("https://user@github.com/o/r", Some("github")),
        ] {
            run(p, &["remote", "set-url", "origin", url]);
            assert_eq!(forge(&w).as_deref(), want, "{url}");
        }
        let _ = fs::remove_dir_all(root);
    }
}
