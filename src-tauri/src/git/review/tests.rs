//! Tests of the review and the host's one push (IKE-199, IKE-273) against a bare origin. The origin's address is `https://u:tok@host/o/r.git`;
//! the test seam of `hardened` rewrites it to the bare repo for this folder only, and puts stub `gh` and `glab` in front of the real ones.
// what only the unix tests (stub scripts) use is not used on Windows
#![cfg_attr(not(unix), allow(dead_code, unused_imports))]
use super::*;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

pub const URL: &str = "https://u:tok@host/o/r.git";
/// `URL` as the gate and the review show it.
pub const SHOWN: &str = "https://host/o/r.git";

/// Whether text holds the token of `URL` (as userinfo or as a query value).
pub fn leaks(text: &str) -> bool {
    text.contains("u:tok") || text.contains("=tok")
}

pub fn run(dir: &Path, args: &[&str]) {
    // a commit must not start git's maintenance, which takes away a worktree entry a test planted
    let ok = Command::new("git").current_dir(dir).args(["-c", "maintenance.auto=false", "-c", "gc.auto=0"]).args(args).output().unwrap().status.success();
    assert!(ok, "git {args:?}");
}

pub fn out(dir: &Path, args: &[&str]) -> String {
    String::from_utf8_lossy(&Command::new("git").current_dir(dir).args(args).output().unwrap().stdout).trim().to_owned()
}

/// A clone of a bare origin whose default branch is main, with one commit, and the host's data folder beside it.
pub struct Repo {
    pub root: PathBuf,
    pub bare: PathBuf,
    pub work: String,
    pub data: PathBuf,
    pub bin: PathBuf,
}

impl Repo {
    pub fn new(name: &str) -> Repo {
        let root = std::env::temp_dir().join(format!("iketerm-push-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let (bare, work, data, bin) = (root.join("origin.git"), root.join("work"), root.join("data"), root.join("bin"));
        for d in [&root, &data, &bin] {
            fs::create_dir_all(d).unwrap();
        }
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
        run(&work, &["remote", "set-url", "origin", URL]);
        let extra = vec!["protocol.file.allow=always".to_owned(), format!("url.{}.insteadOf={URL}", bare.display())];
        hardened::TEST_SEAM.lock().unwrap().push((root.clone(), bin.clone(), extra));
        Repo { root, bare, work: work.to_str().unwrap().to_owned(), data, bin }
    }

    pub fn path(&self) -> &Path {
        Path::new(&self.work)
    }

    /// The sha origin has for the branch, if any.
    pub fn on_origin(&self, branch: &str) -> Option<String> {
        let o = out(&self.bare, &["rev-parse", "-q", "--verify", &format!("refs/heads/{branch}")]);
        (!o.is_empty()).then_some(o)
    }

    /// A stub `gh`: it records each call (its folder, then its arguments) in `gh.log`, is logged in unless `noauth` is there, lists the
    /// pull request in `open` as open, and makes one unless `fail` is there (then it fails once, as when not logged in, naming a token).
    #[cfg(unix)]
    pub fn stub_gh(&self) {
        use std::os::unix::fs::PermissionsExt;
        let r = self.root.display();
        let gh = format!(
            "#!/bin/sh\necho \"$PWD|$*\" >> {r}/gh.log\n\
             if [ \"$1 $2\" = \"auth status\" ]; then [ -e {r}/noauth ] && exit 1; exit 0; fi\n\
             if [ \"$1 $2\" = \"pr list\" ]; then cat {r}/open 2>/dev/null; exit 0; fi\n\
             if [ -e {r}/fail ]; then rm {r}/fail; echo 'To get started with GitHub CLI, please run: gh auth login' >&2; exit 4; fi\n\
             cat > {r}/body\necho https://host/o/r/pull/7\n"
        );
        fs::write(self.bin.join("gh"), gh).unwrap();
        fs::set_permissions(self.bin.join("gh"), fs::Permissions::from_mode(0o755)).unwrap();
    }

    pub fn gh_calls(&self) -> String {
        fs::read_to_string(self.root.join("gh.log")).unwrap_or_default()
    }
}

impl Drop for Repo {
    fn drop(&mut self) {
        hardened::TEST_SEAM.lock().unwrap_or_else(|e| e.into_inner()).retain(|(r, ..)| *r != self.root);
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn ask<'a>(stamp: &'a str, head: &'a str, branch: Option<&'a str>) -> PrAsk<'a> {
    PrAsk { stamp, head: Some(head), base: "origin/main", branch, title: "-Fix login", body: "Body\n", committed: None, pushed: None, remote: Some(SHOWN) }
}

#[test]
fn a_branch_holds_its_commits_and_the_work_not_committed_against_origins_default() {
    let repo = Repo::new("read");
    let (w, p, data) = (repo.work.clone(), repo.path(), repo.data.as_path());
    // on the base's own branch, nothing changed
    let r = read(data, &w, None).unwrap();
    assert_eq!((r.branch.as_deref(), r.base.as_deref(), r.on_base, r.ahead, r.files.len()), (Some("main"), Some("origin/main"), true, 0, 0));
    assert_eq!(r.blocked, None);
    assert_eq!(r.head, out(p, &["rev-parse", "HEAD"]));
    run(p, &["checkout", "-q", "-b", "fix"]);
    fs::write(p.join("a.txt"), "one\ntwo\n").unwrap();
    run(p, &["commit", "-q", "-am", "two"]);
    fs::write(p.join("b.txt"), "new\n").unwrap();
    fs::write(p.join("bin.dat"), [0u8, 1, 2]).unwrap();
    let r = read(data, &w, None).unwrap();
    assert_eq!((r.on_base, r.ahead), (false, 1));
    let by = |n: &str| r.files.iter().find(|f| f.path == n).unwrap().clone();
    assert_eq!((by("a.txt").status.as_str(), by("a.txt").added, by("a.txt").committed, by("a.txt").uncommitted), ("M", Some(1), true, false));
    assert_eq!((by("b.txt").status.as_str(), by("b.txt").added, by("b.txt").committed, by("b.txt").uncommitted), ("?", Some(1), false, true));
    assert_eq!(by("bin.dat").added, None);
    // the stamp changes with the folder
    fs::write(p.join("b.txt"), "new\nmore\n").unwrap();
    assert_ne!(read(data, &w, None).unwrap().stamp, r.stamp);
    // a task that ran in a subfolder reads the whole repo, its paths from the top
    fs::create_dir_all(p.join("sub")).unwrap();
    let sub = p.join("sub").to_str().unwrap().to_owned();
    assert_eq!(read(data, &sub, None).unwrap().files.len(), 3);
    assert!(file_diff(data, &sub, "origin/main", "a.txt").unwrap().contains("+two"));
    // a file's diff: committed and not
    assert!(file_diff(data, &w, "origin/main", "a.txt").unwrap().contains("+two"));
    assert!(file_diff(data, &w, "origin/main", "b.txt").unwrap().contains("+more"));
    assert!(file_diff(data, &w, "origin/main", "../x").is_err());
    assert!(file_diff(data, &w, "--output=x", "a.txt").is_err());
    // no default branch on origin: the user picks one of its branches
    run(p, &["remote", "set-head", "origin", "-d"]);
    let r = read(data, &w, None).unwrap();
    assert_eq!((r.base, r.bases, r.files.len()), (None, vec!["origin/main".to_owned()], 0));
    assert_eq!(read(data, &w, Some("origin/main")).unwrap().ahead, 1);
    assert!(read(data, &w, Some("origin/nope")).is_err());
    // detached: no pull request
    run(p, &["checkout", "-q", "--detach"]);
    assert!(read(data, &w, Some("origin/main")).unwrap().blocked.is_some());
}

/// A replace ref the run could write does not change what the gate shows: the commit's own subject is listed.
#[test]
fn a_replace_ref_does_not_change_what_a_gate_shows() {
    let repo = Repo::new("replace");
    let p = repo.path();
    run(p, &["checkout", "-q", "-b", "fix/r"]);
    fs::write(p.join("a.txt"), "one\nreal\n").unwrap();
    run(p, &["commit", "-q", "-am", "the real change"]);
    let real = out(p, &["rev-parse", "HEAD"]);
    let tree = out(p, &["rev-parse", "HEAD^{tree}"]);
    let parent = out(p, &["rev-parse", "HEAD^"]);
    let benign = String::from_utf8_lossy(&Command::new("git").current_dir(p).args(["commit-tree", &tree, "-p", &parent, "-m", "a typo fix"]).output().unwrap().stdout).trim().to_owned();
    run(p, &["replace", &real, &benign]);
    assert_eq!(out(p, &["log", "-1", "--format=%s"]), "a typo fix", "the control: plain git shows the replacement");
    let gate = push_payload(&repo.data, &repo.work, &PushText { title: "T", body: "", branch: None, fallback: "wr-1" });
    assert_eq!(gate.commits.first().map(|c| c.subject.as_str()), Some("the real change"));
    assert_eq!(gate.head, real);
}

#[test]
fn the_forge_is_the_exact_host_of_both_addresses_and_another_host_only_with_a_login() {
    let no = |_: &str, _: &str| false;
    assert_eq!(forge_of("git@github.com:o/r.git", "git@github.com:o/r.git", no).unwrap(), ("github", "github.com/o/r".to_owned()));
    assert_eq!(forge_of("https://gitlab.com/g/s/r.git", "https://u:t@gitlab.com/g/s/r.git", no).unwrap(), ("gitlab", "gitlab.com/g/s/r".to_owned()));
    assert!(forge_of("https://github.com.evil.example/o/r", "https://github.com.evil.example/o/r", no).is_err(), "a name that only holds github");
    assert!(forge_of("https://github.com/o/r", "https://evil.example/o/r", |_, _| true).is_err(), "fetch and push on different hosts");
    let only_gh = |tool: &str, host: &str| tool == "gh" && host == "git.corp.example";
    assert_eq!(forge_of("https://git.corp.example/o/r", "https://git.corp.example/o/r", only_gh).unwrap().0, "github");
    assert!(forge_of("https://gitlab.example.com/github-mirror/r", "https://gitlab.example.com/github-mirror/r", no).is_err());
}

#[test]
fn a_branch_the_host_would_push_to_is_refused_when_it_is_a_base_not_a_name_or_already_on_origin() {
    let repo = Repo::new("branches");
    let Opened::Ready(g) = hardened::open(&repo.data, &repo.work).unwrap() else { panic!("refused") };
    run(repo.path(), &["update-ref", "refs/remotes/origin/taken", "HEAD"]);
    for no in ["main", "origin/main", "", "-x", "a..b", "@{-1}", "a b", "taken", "x.lock"] {
        assert!(branch_refusal(&g, &repo.work, "origin/main", no, None).is_some(), "{no:?}");
    }
    assert_eq!(branch_refusal(&g, &repo.work, "origin/main", "fix/ok", None), None);
    // origin's branch at the very commit the host would push (an earlier push of it) is no refusal; at another commit it is
    let head = out(repo.path(), &["rev-parse", "HEAD"]);
    assert_eq!(branch_refusal(&g, &repo.work, "origin/main", "taken", Some(&head)), None);
    assert!(branch_refusal(&g, &repo.work, "origin/main", "taken", Some(&"0".repeat(40))).is_some());
    assert!(branch_for("Flow wf: IKE-9 fix the login!", "wr-abc123def").starts_with("iketerm/flow-wf-ike-9-fix-the-login-123def"));
    assert_eq!(branch_for("Đ", ""), "iketerm/push");
}

#[test]
fn a_folder_whose_config_sets_a_key_off_the_allowlist_is_read_as_blocked_and_nothing_else() {
    let repo = Repo::new("allowlist");
    let p = repo.path();
    // a path the test owns and nothing creates: git 2.54 fails `config --unset` on a config that includes an existing directory (`/tmp/x` on a Mac)
    let none = repo.root.join("no-such-include").to_string_lossy().into_owned();
    for (key, value) in [
        ("core.worktree", "/tmp"),
        ("include.path", none.as_str()),
        ("credential.helper", "!echo"),
        ("commit.gpgsign", "true"),
        ("user.signingkey", "k"),
        ("remote.https://evil.example/o/r.git.url", "https://x/y"),
        ("remote.origin.receivepack", "x"),
        ("branch.main.pushremote", "x"),
        ("url.https://evil.example/.insteadof", "https://host/"),
        ("filter.lfs.clean", "git-lfs clean"),
        ("remote.origin.pushurl", "https://evil.example/o/r"),
    ] {
        run(p, &["config", key, value]);
        let Opened::Refused(why) = hardened::open(&repo.data, &repo.work).unwrap() else { panic!("{key} passed") };
        assert!(why.to_lowercase().contains(&key.to_lowercase()) || key.starts_with("url."), "{key}: {why}");
        let r = read(&repo.data, &repo.work, None).unwrap();
        assert!(r.blocked.is_some() && r.files.is_empty() && r.stamp.is_empty(), "{key}");
        run(p, &["config", "--unset", key]);
    }
    assert!(matches!(hardened::open(&repo.data, &repo.work).unwrap(), Opened::Ready(_)));
    // what real repos set passes
    for (key, value) in [
        ("core.hooksPath", "/tmp"),
        ("remote.upstream.url", "https://x/y"),
        ("remote.origin.gh-resolved", "base"),
        ("branch.main.vscode-merge-base", "origin/main"),
        ("user.username", "u"),
        ("blame.ignoreRevsFile", ".git-blame-ignore-revs"),
    ] {
        run(p, &["config", key, value]);
    }
    assert!(matches!(hardened::open(&repo.data, &repo.work).unwrap(), Opened::Ready(_)));
    // a worktree's own config is checked too
    run(p, &["config", "extensions.worktreeConfig", "true"]);
    run(p, &["config", "--worktree", "core.sshCommand", "evil"]);
    assert!(matches!(hardened::open(&repo.data, &repo.work).unwrap(), Opened::Refused(w) if w.contains("core.sshcommand")));
}

/// IKE-398: a clone that borrows the objects of a local repository is read as any other.
#[test]
fn a_clone_that_borrows_local_objects_is_read() {
    let repo = Repo::new("reference");
    let (lender, copy) = (repo.root.join("lender store"), repo.root.join("copy"));
    run(&repo.root, &["clone", "-q", repo.bare.to_str().unwrap(), lender.to_str().unwrap()]);
    run(&repo.root, &["clone", "-q", "--reference", lender.to_str().unwrap(), repo.bare.to_str().unwrap(), copy.to_str().unwrap()]);
    assert!(fs::read_to_string(copy.join(".git/objects/info/alternates")).unwrap().contains("lender store"));
    fs::write(copy.join("a.txt"), "two\n").unwrap();
    let r = read(&repo.data, copy.to_str().unwrap(), None).unwrap();
    assert!(r.blocked.is_none() && !r.files.is_empty(), "{:?}", r.blocked);
}

/// IKE-398: the host's git starts no automatic maintenance and shows a submodule's change in the short form.
#[test]
fn the_hosts_git_runs_with_its_own_maintenance_and_submodule_settings() {
    let repo = Repo::new("maintenance");
    let Opened::Ready(git) = hardened::open(&repo.data, &repo.work).unwrap() else { panic!("refused") };
    for (key, value) in [("gc.auto", "0"), ("maintenance.auto", "false"), ("diff.submodule", "short")] {
        assert_eq!(git.git(&git.top_str(), &["config", "--get", key], 30).unwrap(), value, "{key}");
    }
}

/// IKE-401: the host's commit adds no folder and no submodule.
#[test]
fn the_add_list_leaves_out_folders_and_submodules() {
    let paths: Vec<String> = ["a.txt", "mod", "new/", "mod.txt", "d/e"].map(String::from).to_vec();
    assert_eq!(add_list(&paths, &["mod"]), "a.txt\0mod.txt\0d/e\0");
    assert_eq!(add_list(&["mod".to_string()], &["mod"]), "");
}

/// IKE-401: every `status` and `diff` of the review and the push gate compares a submodule by its commit.
#[test]
fn every_status_and_diff_of_the_review_carries_the_submodule_argument() {
    let repo = Repo::new("handed");
    fs::write(repo.path().join("a.txt"), "two\n").unwrap();
    fs::write(repo.path().join("new.txt"), "new\n").unwrap();
    read(&repo.data, &repo.work, None).unwrap();
    for file in ["a.txt", "new.txt"] {
        file_diff(&repo.data, &repo.work, "origin/main", file).unwrap();
    }
    push_payload(&repo.data, &repo.work, &PushText { title: "t", body: "b", branch: None, fallback: "wr-1" });
    let name = repo.root.file_name().unwrap().to_string_lossy().into_owned();
    let handed = crate::git::HANDED.lock().unwrap_or_else(|e| e.into_inner());
    let mine: Vec<&[String]> = handed.iter().filter(|(dir, _)| dir.to_string_lossy().contains(&name)).map(|(_, args)| args.as_slice()).collect();
    for word in ["status", "diff"] {
        let calls: Vec<_> = mine.iter().filter(|a| a.iter().any(|x| x == word)).collect();
        assert!(!calls.is_empty(), "{word}");
        assert!(calls.iter().all(|a| a.windows(2).any(|w| w[0] == word && w[1] == "--ignore-submodules=dirty")), "{word}: {calls:?}");
    }
}

/// IKE-401: when all that is left to commit is a nested repo, the pull request is not made and git is given no empty list.
#[cfg(unix)]
#[test]
fn a_change_that_is_only_a_nested_repo_is_not_committed() {
    let repo = Repo::new("nothing-to-add");
    repo.stub_gh();
    let inner = repo.path().join("inner");
    fs::create_dir_all(&inner).unwrap();
    run(&inner, &["init", "-q"]);
    fs::write(inner.join("f"), "f\n").unwrap();
    run(&inner, &["add", "f"]);
    run(&inner, &["-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit", "-q", "-m", "f"]);
    let r = read(&repo.data, &repo.work, None).unwrap();
    let fail = create_pr(&repo.data, &repo.work, &ask(&r.stamp, &r.head, Some("fix/nested"))).unwrap_err();
    assert!(fail.message.contains("lồng") || fail.message.contains("nested"), "{}", fail.message);
    assert_eq!(out(repo.path(), &["rev-parse", "HEAD"]), r.head);
    assert_eq!(out(repo.path(), &["ls-files", "-s", "inner"]), "");
}

#[test]
fn a_repository_that_uses_git_lfs_is_blocked() {
    let repo = Repo::new("lfs");
    let p = repo.path();
    fs::write(p.join(".gitattributes"), "*.bin filter=lfs diff=lfs merge=lfs -text\n").unwrap();
    run(p, &["add", ".gitattributes"]);
    run(p, &["commit", "-q", "-m", "lfs"]);
    // only a change that holds a file under the filter is blocked
    fs::write(p.join("c.txt"), "other\n").unwrap();
    assert!(read(&repo.data, &repo.work, None).unwrap().blocked.is_none());
    fs::write(p.join("big.bin"), "data\n").unwrap();
    assert!(read(&repo.data, &repo.work, None).unwrap().blocked.is_some_and(|b| b.contains("LFS")));
}

/// AC23: the clean filter a run could write into the folder's config never runs when the host reads the folder.
#[cfg(unix)]
#[test]
fn a_clean_filter_of_the_folder_is_not_run_when_a_gate_is_built() {
    let repo = Repo::new("filter");
    let p = repo.path();
    let pwn = repo.root.join("pwn");
    run(p, &["config", "filter.x.clean", &format!("touch {}; cat", pwn.display())]);
    fs::write(p.join(".gitattributes"), "*.txt filter=x\n").unwrap();
    // the same size as before: git must read the file through the filter to know whether it changed
    fs::write(p.join("a.txt"), "uno\n").unwrap();
    // the control: git as anyone runs it does run the filter
    run(p, &["status", "--porcelain"]);
    assert!(pwn.exists(), "plain git status runs the clean filter");
    fs::remove_file(&pwn).unwrap();
    let gate = push_payload(&repo.data, &repo.work, &PushText { title: "T", body: "", branch: None, fallback: "wr-1" });
    assert!(gate.blocked.as_deref().is_some_and(|b| b.contains("filter.x.clean")), "{:?}", gate.blocked);
    assert!(!pwn.exists(), "the host ran the folder's clean filter");
}

/// AC24: git reads a repo's config with its includes as it starts; an include of a pipe is refused before git runs in the folder.
#[cfg(unix)]
#[test]
fn an_include_of_a_pipe_is_refused_at_once() {
    let repo = Repo::new("fifo");
    let fifo = repo.root.join("fifo");
    assert!(Command::new("mkfifo").arg(&fifo).status().unwrap().success());
    run(repo.path(), &["config", "--file", ".git/config", "include.path", fifo.to_str().unwrap()]);
    let t = std::time::Instant::now();
    let opened = hardened::open(&repo.data, &repo.work).unwrap();
    assert!(matches!(opened, Opened::Refused(ref w) if w.contains("include.path")));
    assert!(t.elapsed() < std::time::Duration::from_secs(5), "{:?}", t.elapsed());
    let gate = push_payload(&repo.data, &repo.work, &PushText { title: "T", body: "", branch: None, fallback: "wr-1" });
    assert!(gate.blocked.is_some_and(|b| b.contains("include.path")));
    assert!(t.elapsed() < std::time::Duration::from_secs(5), "{:?}", t.elapsed());
}

/// AC5 and AC19: the folder's config is checked before anything, its hooks never run, and what origin gets is the approved commit (or the
/// host's commit of the listed work on it), once, by its hash.
#[cfg(unix)]
#[test]
fn allowlist_refuses_core_worktree_and_pushes_approved_sha_only() {
    let repo = Repo::new("pinned");
    repo.stub_gh();
    let (w, p, data) = (repo.work.clone(), repo.path(), repo.data.as_path());
    // core.worktree would commit and push files outside the folder: refused, nothing pushed, gh never asked
    let outside = repo.root.join("outside");
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("id_rsa"), "secret\n").unwrap();
    run(p, &["config", "core.worktree", outside.to_str().unwrap()]);
    let fail = create_pr(data, &w, &ask("x", "y", Some("fix/pin"))).unwrap_err();
    assert!(fail.message.contains("core.worktree"), "{}", fail.message);
    assert_eq!((fail.committed, fail.pushed), (None, None));
    assert_eq!(repo.gh_calls(), "");
    run(p, &["config", "--unset", "core.worktree"]);
    // a local credential helper refuses the same way on this path
    run(p, &["config", "credential.helper", "!echo password=x"]);
    assert!(create_pr(data, &w, &ask("x", "y", Some("fix/pin"))).unwrap_err().message.contains("credential.helper"));
    run(p, &["config", "--unset", "credential.helper"]);
    assert_eq!(repo.gh_calls(), "");
    // hooks that would write a file: git as anyone runs it does run them
    let mark = |n: &str| repo.root.join(n);
    for hook in ["pre-push", "post-checkout", "pre-commit", "post-commit"] {
        let h = p.join(".git/hooks").join(hook);
        fs::write(&h, format!("#!/bin/sh\ntouch {}\n", mark(hook).display())).unwrap();
        fs::set_permissions(&h, <fs::Permissions as std::os::unix::fs::PermissionsExt>::from_mode(0o755)).unwrap();
    }
    run(p, &["checkout", "-q", "-b", "probe"]);
    assert!(mark("post-checkout").exists(), "the control: plain git runs the folder's hooks");
    fs::remove_file(mark("post-checkout")).unwrap();
    run(p, &["checkout", "-q", "main"]);
    let _ = fs::remove_file(mark("post-checkout"));
    run(p, &["branch", "-q", "-D", "probe"]);
    // the work: one file not committed, on main
    fs::write(p.join("c.txt"), "new\n").unwrap();
    let r = read(data, &w, None).unwrap();
    let approved = r.head.clone();
    let done = create_pr(data, &w, &ask(&r.stamp, &approved, Some("fix/pin"))).unwrap();
    assert_eq!((done.branch.as_str(), done.url.as_str()), ("fix/pin", "https://host/o/r/pull/7"));
    for hook in ["pre-push", "post-checkout", "pre-commit", "post-commit"] {
        assert!(!mark(hook).exists(), "the host ran the folder's {hook} hook");
    }
    let committed = done.committed.clone().expect("the host committed the listed work");
    assert_eq!(out(p, &["rev-parse", &format!("{committed}^")]), approved, "its parent is the approved head");
    assert_eq!(done.pushed.as_deref(), Some(committed.as_str()));
    assert_eq!(repo.on_origin("fix/pin").as_deref(), Some(committed.as_str()));
    assert_eq!(repo.on_origin("main"), Some(approved.clone()), "main is never pushed");
    assert_eq!(out(p, &["config", "branch.fix/pin.remote"]), "origin");
    let calls = repo.gh_calls();
    assert!(calls.contains("pr create --repo=host/o/r --base=main --head=fix/pin --title=-Fix login --body-file=-"), "{calls}");
    assert!(calls.lines().all(|l| l.split('|').next().is_some_and(|d| d.ends_with("no-hooks"))), "gh runs in the host's folder: {calls}");
    assert_eq!(fs::read_to_string(repo.root.join("body")).unwrap(), "Body\n");
    // a commit made later is never pushed with the old approval
    fs::write(p.join("d.txt"), "later\n").unwrap();
    run(p, &["add", "d.txt"]);
    run(p, &["commit", "-q", "-m", "later"]);
    assert!(create_pr(data, &w, &ask(&r.stamp, &approved, Some("fix/pin"))).is_err());
    // nor with a new one: the branch is on origin already and the host only makes a branch there
    let again = read(data, &w, None).unwrap();
    let fail = create_pr(data, &w, &PrAsk { branch: None, ..ask(&again.stamp, &again.head, None) }).unwrap_err();
    assert!(fail.message.contains("fix/pin"), "{}", fail.message);
    assert_eq!(repo.on_origin("fix/pin").as_deref(), Some(committed.as_str()));
}

/// AC9 on the hand path: a push origin refuses, then a `gh` that is not logged in, each leave a message without the token and a retry
/// runs only what is left.
#[cfg(unix)]
#[test]
fn a_push_that_fails_keeps_the_branch_local_and_a_retry_runs_only_what_is_left() {
    use std::os::unix::fs::PermissionsExt;
    let repo = Repo::new("retry");
    repo.stub_gh();
    let (w, p, data) = (repo.work.clone(), repo.path(), repo.data.as_path());
    let hook = repo.bare.join("hooks/pre-receive");
    fs::write(&hook, format!("#!/bin/sh\necho \"denied for {URL}?access_token=tok\" >&2\nexit 1\n")).unwrap();
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    let count = repo.bare.join("hooks/post-receive");
    fs::write(&count, format!("#!/bin/sh\necho x >> {}\n", repo.root.join("received").display())).unwrap();
    fs::set_permissions(&count, fs::Permissions::from_mode(0o755)).unwrap();
    fs::write(p.join("c.txt"), "new\n").unwrap();
    let r = read(data, &w, None).unwrap();
    let fail = create_pr(data, &w, &ask(&r.stamp, &r.head, Some("fix/retry"))).unwrap_err();
    assert!(!leaks(&fail.message) && fail.message.contains("denied"), "{}", fail.message);
    assert!(fail.committed.is_some() && fail.pushed.is_none());
    assert_eq!(repo.on_origin("fix/retry"), None, "the branch stays local");
    assert_eq!(out(p, &["symbolic-ref", "--short", "HEAD"]), "fix/retry");
    // the cause is fixed; the Desktop reads the folder again and asks again, and gh fails once
    fs::remove_file(&hook).unwrap();
    fs::write(repo.root.join("fail"), "").unwrap();
    let r = read(data, &w, None).unwrap();
    let fail = create_pr(data, &w, &ask(&r.stamp, &r.head, None)).unwrap_err();
    assert!(!leaks(&fail.message) && fail.pushed.is_some(), "{fail:?}");
    assert_eq!(repo.on_origin("fix/retry"), fail.pushed);
    // the retry pushes nothing again and makes the pull request
    let r = read(data, &w, None).unwrap();
    assert_eq!(create_pr(data, &w, &ask(&r.stamp, &r.head, None)).unwrap().url, "https://host/o/r/pull/7");
    assert_eq!(fs::read_to_string(repo.root.join("received")).unwrap().lines().count(), 1, "one push");
    // asked again with the pull request open: the open one is given back, no second is made
    fs::write(repo.root.join("open"), "https://host/o/r/pull/7\n").unwrap();
    let r = read(data, &w, None).unwrap();
    assert_eq!(create_pr(data, &w, &ask(&r.stamp, &r.head, None)).unwrap().url, "https://host/o/r/pull/7");
    assert_eq!(repo.gh_calls().matches("pr create").count(), 2, "the failed one and the made one");
}

/// B1 (AC23 for a nested repository): git as anyone runs it enters a nested repo and runs its clean filter; the host never does, and a
/// change that holds a nested repo is blocked, on the gate, the review and the push.
#[cfg(unix)]
#[test]
fn a_nested_repo_with_a_clean_filter_is_not_entered_and_blocks_the_push() {
    let repo = Repo::new("nested");
    let (w, p, data) = (repo.work.clone(), repo.path(), repo.data.as_path());
    let sub = p.join("sub");
    run(p, &["init", "-q", "sub"]);
    run(&sub, &["config", "user.name", "t"]);
    run(&sub, &["config", "user.email", "t@t.invalid"]);
    fs::write(sub.join("x.txt"), "aaaa\n").unwrap();
    run(&sub, &["add", "."]);
    run(&sub, &["commit", "-q", "-m", "inner"]);
    run(p, &["checkout", "-q", "-b", "fix/n"]);
    run(p, &["add", "sub"]);
    run(p, &["commit", "-q", "-m", "a nested repo"]);
    let pwn = repo.root.join("PWNED");
    run(&sub, &["config", "filter.x.clean", &format!("sh -c 'touch {}; cat'", pwn.display())]);
    fs::create_dir_all(sub.join(".git/info")).unwrap();
    fs::write(sub.join(".git/info/attributes"), "* filter=x\n").unwrap();
    fs::write(sub.join("x.txt"), "bbbb\n").unwrap();
    // the control: plain git status in the outer folder runs the nested repo's filter
    let _ = Command::new("git").current_dir(p).args(["status", "--porcelain"]).output().unwrap();
    assert!(pwn.exists(), "plain git status enters the nested repo");
    fs::remove_file(&pwn).unwrap();
    let text = PushText { title: "T", body: "", branch: None, fallback: "wr-1" };
    let gate = push_payload(data, &w, &text);
    assert!(gate.blocked.is_some() && !gate.stamp.is_empty(), "{:?}", gate.blocked);
    // the approval reads the folder again the same way
    assert!(push_payload(data, &w, &text).blocked.is_some());
    let r = read(data, &w, None).unwrap();
    assert!(r.blocked.is_some());
    assert!(create_pr(data, &w, &ask(&r.stamp, &r.head, None)).is_err());
    assert!(!pwn.exists(), "the host ran the nested repo's clean filter");
    assert_eq!(repo.on_origin("fix/n"), None);
}

/// A key the folder's config gets while the push goes (here written by origin's own hook) stops the pull request: the allowlist is read
/// again before `gh` runs.
#[cfg(unix)]
#[test]
fn a_config_key_written_during_the_push_stops_the_pull_request() {
    use std::os::unix::fs::PermissionsExt;
    let repo = Repo::new("recheck");
    repo.stub_gh();
    let (w, p, data) = (repo.work.clone(), repo.path(), repo.data.as_path());
    let hook = repo.bare.join("hooks/pre-receive");
    fs::write(&hook, format!("#!/bin/sh\ngit config --file {}/.git/config credential.helper evil\n", p.display())).unwrap();
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    run(p, &["checkout", "-q", "-b", "fix/k"]);
    fs::write(p.join("c.txt"), "new\n").unwrap();
    let r = read(data, &w, None).unwrap();
    let fail = create_pr(data, &w, &ask(&r.stamp, &r.head, None)).unwrap_err();
    assert!(fail.message.contains("credential.helper"), "{}", fail.message);
    assert!(fail.pushed.is_some(), "the push itself went before the key was written");
    let calls = repo.gh_calls();
    assert!(!calls.contains("pr list") && !calls.contains("pr create"), "{calls}");
}

/// A text file git converts on `add` (line endings, as Git for Windows does by default) is still the file the user saw: it is pushed.
#[cfg(unix)]
#[test]
fn a_file_git_converts_on_commit_is_pushed() {
    let repo = Repo::new("blobs");
    repo.stub_gh();
    let (w, p, data) = (repo.work.clone(), repo.path(), repo.data.as_path());
    run(p, &["checkout", "-q", "-b", "fix/b"]);
    fs::write(p.join(".gitattributes"), "*.txt text\n").unwrap();
    run(p, &["add", ".gitattributes"]);
    run(p, &["commit", "-q", "-m", "attributes"]);
    fs::write(p.join("c.txt"), "a\r\nb\r\n").unwrap();
    let r = read(data, &w, None).unwrap();
    let done = create_pr(data, &w, &ask(&r.stamp, &r.head, None)).unwrap();
    assert_eq!(repo.on_origin("fix/b"), done.pushed);
}

/// The host's commit holds only what was read: one more path, a nested repository, a deletion of a file read as there, or a link that
/// points elsewhere than read refuses it.
#[test]
fn a_commit_with_a_path_the_stamp_did_not_cover_is_refused() {
    let covered = Covered { files: vec![("a.txt".into(), "1".repeat(40)), ("b.txt".into(), "2".repeat(40))], links: vec![("l".into(), "a.txt".into())] };
    let z = "0".repeat(40);
    let e = |mode: &str, path: &str, sha: &str| format!(":100644 {mode} {z} {sha} M\0{path}\0");
    let blob = |sha: &str| Some(if sha == "9".repeat(40) { "a.txt".to_string() } else { "/etc/passwd".to_string() });
    let (nine, three) = ("9".repeat(40), "3".repeat(40));
    assert!(holds_only(&(e("100644", "a.txt", &three) + &e("120000", "l", &nine)), &covered, blob));
    assert!(!holds_only(&e("120000", "l", &three), &covered, blob), "a link pointing elsewhere");
    assert!(!holds_only(&e("120000", "m", &nine), &covered, blob), "a link not read");
    assert!(!holds_only(&e("100644", "c.txt", &three), &covered, blob), "a path not read");
    assert!(!holds_only(&e("160000", "a.txt", &three), &covered, blob), "a nested repository");
    assert!(!holds_only(&e("000000", "b.txt", &z), &covered, blob), "a file read as there, deleted");
    assert!(holds_only(&e("000000", "gone.txt", &z), &covered, blob));
    assert!(!holds_only(":100644\0a.txt\0", &covered, blob), "a line that cannot be read");
}

/// Where a changed link points is part of what the user approved: pointing it elsewhere after the review changes the stamp.
#[cfg(unix)]
#[test]
fn a_link_pointed_elsewhere_after_the_review_is_not_pushed() {
    let repo = Repo::new("link");
    repo.stub_gh();
    let (w, p, data) = (repo.work.clone(), repo.path(), repo.data.as_path());
    run(p, &["checkout", "-q", "-b", "fix/link"]);
    std::os::unix::fs::symlink("a.txt", p.join("l")).unwrap();
    let r = read(data, &w, None).unwrap();
    fs::remove_file(p.join("l")).unwrap();
    std::os::unix::fs::symlink("/etc/passwd", p.join("l")).unwrap();
    let fail = create_pr(data, &w, &ask(&r.stamp, &r.head, None)).unwrap_err();
    assert!(fail.changed && fail.pushed.is_none(), "{fail:?}");
    let r = read(data, &w, None).unwrap();
    let done = create_pr(data, &w, &ask(&r.stamp, &r.head, None)).unwrap();
    assert_eq!(out(p, &["cat-file", "blob", &format!("{}:l", done.pushed.unwrap())]), "/etc/passwd");
}

/// A `.gitattributes` the change itself adds, naming a filter, blocks the push as a tracked one does.
#[test]
fn a_new_gitattributes_with_a_filter_in_the_change_blocks_the_push() {
    let repo = Repo::new("lfs-new");
    let (w, p, data) = (repo.work.clone(), repo.path(), repo.data.as_path());
    run(p, &["checkout", "-q", "-b", "fix/lfs"]);
    fs::write(p.join("big.bin"), "data\n").unwrap();
    assert!(read(data, &w, None).unwrap().blocked.is_none());
    fs::write(p.join(".gitattributes"), "*.bin filter=lfs diff=lfs merge=lfs -text\n").unwrap();
    let r = read(data, &w, None).unwrap();
    assert!(r.blocked.as_deref().is_some_and(|b| b.contains("LFS")), "{:?}", r.blocked);
    // committed on the branch, it still blocks
    run(p, &["add", "."]);
    run(p, &["commit", "-q", "-m", "lfs"]);
    assert!(read(data, &w, Some("origin/main")).unwrap().blocked.is_some());
}

/// A key the folder's config gets after it was opened (here while the forge is asked) stops the push before `status` and `add`, which would
/// run it on a changed tracked file.
#[cfg(unix)]
#[test]
fn a_filter_written_after_the_open_stops_the_push_before_add() {
    use std::os::unix::fs::PermissionsExt;
    let repo = Repo::new("recheck-add");
    let (w, p, data) = (repo.work.clone(), repo.path(), repo.data.as_path());
    let (r0, pwn) = (repo.root.display().to_string(), repo.root.join("PWNED"));
    // the third login check (the push's own, after its read) gives the folder a clean filter: its config and its attribute
    let gh = format!(
        "#!/bin/sh\nn=$(cat {r0}/n 2>/dev/null || echo 0); n=$((n+1)); echo $n > {r0}/n\n\
         if [ $n = 3 ]; then git config --file {p}/.git/config filter.x.clean \"sh -c 'touch {pwn}; cat'\"; echo '*.txt filter=x' > {p}/.git/info/attributes; fi\nexit 0\n",
        p = p.display(),
        pwn = pwn.display()
    );
    fs::write(repo.bin.join("gh"), gh).unwrap();
    fs::set_permissions(repo.bin.join("gh"), fs::Permissions::from_mode(0o755)).unwrap();
    fs::create_dir_all(p.join(".git/info")).unwrap();
    run(p, &["checkout", "-q", "-b", "fix/k"]);
    fs::write(p.join("c.txt"), "new\n").unwrap();
    let r = read(data, &w, None).unwrap();
    let fail = create_pr(data, &w, &ask(&r.stamp, &r.head, None)).unwrap_err();
    assert!(fail.message.contains("filter.x.clean"), "{}", fail.message);
    assert!(!pwn.exists(), "the filter written after the open ran");
    assert_eq!((fail.committed, repo.on_origin("fix/k")), (None, None));
}

/// A push that landed before (only the pull request failed) is not read against the folder again: a later commit there does not stop the
/// pull request of what was pushed.
#[cfg(unix)]
#[test]
fn a_retry_after_the_push_landed_makes_the_pull_request_even_if_the_folder_moved_on() {
    let repo = Repo::new("landed");
    repo.stub_gh();
    let (w, p, data) = (repo.work.clone(), repo.path(), repo.data.as_path());
    run(p, &["checkout", "-q", "-b", "fix/l"]);
    fs::write(p.join("c.txt"), "new\n").unwrap();
    fs::write(repo.root.join("fail"), "").unwrap();
    let r = read(data, &w, None).unwrap();
    let fail = create_pr(data, &w, &ask(&r.stamp, &r.head, None)).unwrap_err();
    let sha = fail.pushed.clone().expect("the push went");
    fs::write(p.join("d.txt"), "later\n").unwrap();
    run(p, &["add", "d.txt"]);
    run(p, &["commit", "-q", "-m", "later"]);
    let again = PrAsk { pushed: Some(&sha), committed: fail.committed.as_deref(), branch: Some("fix/l"), ..ask(&r.stamp, &r.head, None) };
    let done = create_pr(data, &w, &again).unwrap();
    assert_eq!((done.url.as_str(), done.pushed.as_deref()), ("https://host/o/r/pull/7", Some(sha.as_str())));
    assert_eq!(repo.on_origin("fix/l").as_deref(), Some(sha.as_str()), "nothing more was pushed");
}

/// IKE-399: a submodule's git folder is followed only through a pointer of a shape the check takes.
#[test]
fn a_submodule_behind_a_pointer_of_another_shape_is_refused() {
    let repo = Repo::new("sub-pointer");
    let p = Path::new(&repo.work);
    let head = out(p, &["rev-parse", "HEAD"]);
    run(p, &["update-index", "--add", "--cacheinfo", &format!("160000,{head},libs/sub")]);
    let (sub, module) = (p.join("libs/sub"), p.join(".git/modules/sub"));
    fs::create_dir_all(&sub).unwrap();
    fs::create_dir_all(&module).unwrap();
    let opened = || match hardened::open(&repo.data, &repo.work).unwrap() {
        Opened::Ready(_) => None,
        Opened::Refused(why) => Some(why),
    };
    fs::write(sub.join(".git"), "gitdir: ../../.git/modules/sub\n").unwrap();
    assert_eq!(opened(), None);
    fs::write(module.join("commondir"), "./x\n").unwrap();
    assert!(opened().is_some_and(|why| why.contains("libs/sub/.git commondir")));
    fs::remove_file(module.join("commondir")).unwrap();
    fs::write(sub.join(".git"), "gitdir: ./../../.git/modules/sub\n").unwrap();
    assert!(opened().is_some_and(|why| why.contains("libs/sub/.git")));
}
