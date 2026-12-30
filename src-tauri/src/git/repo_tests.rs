//! Real repos on disk: staging, hunks, branches, worktrees from a base, renames, removal, copying a change.

use std::fs;
use std::path::Path;
use std::process::Command;

use super::guard::Who;
use tauri::async_runtime::block_on;
use super::*;

fn run(dir: &Path, args: &[&str]) {
    let ok = Command::new("git")
        .current_dir(dir)
        .args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "maintenance.auto=false", "-c", "gc.auto=0"])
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
    fetch(p, Who::Press).unwrap();
    git_pull(p.into(), None).unwrap();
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
    let wt = add_worktree_from(r, &base.join("wts"), "fix", "fix/a", Some("develop"), Who::Press).unwrap();
    assert!(Path::new(&wt.path).join("d.txt").exists(), "started from develop, not from HEAD (main)");
    assert!(add_worktree_from(r, &base.join("wts"), "x", "x", Some("--upload-pack=evil"), Who::Press).is_err());
    assert!(add_worktree_from(r, &base.join("wts"), "y", "y", Some("no-such-branch"), Who::Press).is_err());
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
    let wt = add_worktree_from(r, &base.join("wts"), "fresh", "fresh", Some("main"), Who::Press).unwrap();
    assert!(Path::new(&wt.path).join("main-new.txt").exists(), "started from origin/main");
    assert!(repo.join("main-new.txt").exists(), "the checked-out main was fast-forwarded");
    assert!(git(&wt.path, &["rev-parse", "--abbrev-ref", "@{u}"]).is_err(), "no upstream on the new branch");
    assert_eq!(remote_branches(r).unwrap(), ["origin/develop", "origin/main"]);
    let wt = add_worktree_from(r, &base.join("wts"), "fresh2", "fresh2", Some("origin/develop"), Who::Press).unwrap();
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
    assert_eq!(rename_branch(r, "kelomi", "fix-login", Who::Press).unwrap(), "fix-login-2", "fix-login is taken");
    assert!(rename_branch(r, "kelomi", "other", Who::Press).is_err(), "no longer on kelomi");
    assert!(rename_branch(r, "fix-login-2", "--evil", Who::Press).is_err());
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
    // `core.fsmonitor` is also opened as a file (the guard holds its path): a script, named by its full path with `/`
    let monitor = base.join("monitor.sh");
    fs::write(&monitor, format!("#!/bin/sh\n{tool}\n")).unwrap();
    #[cfg(unix)]
    fs::set_permissions(&monitor, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    run(&repo, &["config", "core.fsmonitor", &monitor.to_string_lossy().replace('\\', "/")]);
    run(&repo, &["config", "diff.external", &tool]);
    // the file is a program git would start
    #[cfg(unix)]
    {
        run(&repo, &["status"]);
        assert!(marker.exists(), "git did not start the monitor");
        fs::remove_file(&marker).unwrap();
    }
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

#[test]
fn sync_counts_ahead_and_behind_pulls_by_rebase_or_merge_and_manages_local_branches() {
    let base = std::env::temp_dir().join(format!("iketerm-sync-{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    let (remote, a, b) = (base.join("remote.git"), base.join("a"), base.join("b"));
    fs::create_dir_all(&a).unwrap();
    run(&base, &["init", "-q", "--bare", "-b", "main", remote.to_str().unwrap()]);
    run(&a, &["init", "-q", "-b", "main"]);
    run(&a, &["config", "user.name", "t"]);
    run(&a, &["config", "user.email", "t@t"]);
    run(&a, &["remote", "add", "origin", remote.to_str().unwrap()]);
    fs::write(a.join("f.txt"), "1\n").unwrap();
    run(&a, &["add", "."]);
    run(&a, &["commit", "-q", "-m", "one"]);
    let p = a.to_str().unwrap();

    // no upstream yet: nothing to count
    let br = branches(p).unwrap();
    assert_eq!((br.upstream.as_deref(), br.ahead, br.behind), (None, None, None));
    run(&a, &["push", "-q", "-u", "origin", "main"]);
    run(&base, &["clone", "-q", remote.to_str().unwrap(), b.to_str().unwrap()]);

    // b pushes one commit, a makes another: a is 1 ahead and, after a fetch, 1 behind
    fs::write(b.join("g.txt"), "theirs\n").unwrap();
    run(&b, &["add", "."]);
    run(&b, &["commit", "-q", "-m", "theirs"]);
    run(&b, &["push", "-q"]);
    fs::write(a.join("h.txt"), "mine\n").unwrap();
    run(&a, &["add", "."]);
    run(&a, &["commit", "-q", "-m", "mine"]);
    fetch(p, Who::Press).unwrap();
    let br = branches(p).unwrap();
    assert_eq!((br.upstream.as_deref(), br.ahead, br.behind), (Some("origin/main"), Some(1), Some(1)));

    // diverged: a plain pull refuses, a rebase pull lines mine up after theirs
    assert!(git_pull(p.into(), None).is_err(), "fast-forward only by default");
    assert!(git_pull(p.into(), Some("--exec=x".into())).is_err(), "only rebase or merge");
    git_pull(p.into(), Some("rebase".into())).unwrap();
    let br = branches(p).unwrap();
    assert_eq!((br.ahead, br.behind), (Some(1), Some(0)));
    assert_eq!(git(p, &["log", "--format=%s", "-3"]).unwrap().lines().collect::<Vec<_>>(), ["mine", "theirs", "one"]);

    // a merge pull makes a merge commit
    fs::write(b.join("i.txt"), "more\n").unwrap();
    run(&b, &["add", "."]);
    run(&b, &["commit", "-q", "-m", "more"]);
    run(&b, &["push", "-q"]);
    fetch(p, Who::Press).unwrap();
    git_pull(p.into(), Some("merge".into())).unwrap();
    assert_eq!(git(p, &["rev-list", "--count", "--merges", "-1", "HEAD"]).unwrap().trim(), "1");

    // a branch is made from a chosen base, and switched to only when asked
    assert!(git_branch_create(p.into(), "-x".into(), "main".into(), false).is_err(), "a name that reads as an option");
    assert!(git_branch_create(p.into(), "bad..name".into(), "main".into(), false).is_err(), "an invalid ref name");
    assert!(git_branch_create(p.into(), "side".into(), "nope".into(), false).is_err(), "an unknown base");
    git_branch_create(p.into(), "side".into(), "main".into(), false).unwrap();
    assert!(git_branch_create(p.into(), "side".into(), "main".into(), false).is_err(), "a taken name");
    assert_eq!(branches(p).unwrap().current.as_deref(), Some("main"));
    git_branch_create(p.into(), "work".into(), "side".into(), true).unwrap();
    assert_eq!(branches(p).unwrap().current.as_deref(), Some("work"));

    // deleting: never the current branch; an unmerged one reports its commits and needs force
    assert!(git_branch_delete(p.into(), "work".into(), false).is_err(), "the current branch");
    fs::write(a.join("w.txt"), "w\n").unwrap();
    run(&a, &["add", "."]);
    run(&a, &["commit", "-q", "-m", "w"]);
    git_switch(p.into(), "main".into()).unwrap();
    assert_eq!(git_branch_unmerged(p.into(), "work".into()).unwrap(), 1);
    assert_eq!(git_branch_unmerged(p.into(), "side".into()).unwrap(), 0);
    assert!(git_branch_delete(p.into(), "work".into(), false).is_err(), "unmerged needs force");
    git_branch_delete(p.into(), "work".into(), true).unwrap();
    git_branch_delete(p.into(), "side".into(), false).unwrap();
    assert_eq!(branches(p).unwrap().local, ["main"]);
    assert!(git_branch_delete(p.into(), "gone".into(), true).is_err(), "an unknown branch");
    fs::remove_dir_all(&base).unwrap();
}

#[test]
fn stash_lists_by_branch_shows_files_and_diffs_and_applies_pops_and_drops() {
    let base = std::env::temp_dir().join(format!("iketerm-stashlist-{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    let repo = base.join("repo");
    fs::create_dir_all(&repo).unwrap();
    run(&repo, &["init", "-q", "-b", "main"]);
    fs::write(repo.join("a.txt"), "one\n").unwrap();
    run(&repo, &["add", "."]);
    run(&repo, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"]);
    let p = repo.to_str().unwrap();
    run(&repo, &["config", "user.name", "t"]);
    run(&repo, &["config", "user.email", "t@t"]);

    assert!(git_stash_list(p.into()).unwrap().is_empty());
    assert!(git_stash_push(p.into(), None, true, false).is_err(), "nothing to stash");

    // a named stash with a new file kept along
    fs::write(repo.join("a.txt"), "one\ntwo\n").unwrap();
    fs::write(repo.join("new.txt"), "fresh\n").unwrap();
    git_stash_push(p.into(), Some("form login".into()), true, false).unwrap();
    assert!(!repo.join("new.txt").exists(), "untracked went into the stash");
    // an unnamed one on another branch, only what was staged
    run(&repo, &["switch", "-q", "-c", "side"]);
    fs::write(repo.join("a.txt"), "staged\n").unwrap();
    run(&repo, &["add", "a.txt"]);
    fs::write(repo.join("b.txt"), "left out\n").unwrap();
    git_stash_push(p.into(), None, false, true).unwrap();
    assert!(repo.join("b.txt").exists(), "staged-only keeps what was not staged");
    fs::remove_file(repo.join("b.txt")).unwrap();

    let list = git_stash_list(p.into()).unwrap();
    let seen: Vec<(u32, String, String)> = list.iter().map(|s| (s.index, s.message.clone(), s.branch.clone())).collect();
    assert_eq!(seen[1], (1, "form login".into(), "main".into()));
    assert_eq!((seen[0].0, seen[0].2.as_str()), (0, "side"));
    assert!(list.iter().all(|s| s.at > 1_600_000_000_000), "ms since the epoch");

    // its files, the untracked one included, and the diff of one
    let files: Vec<(String, u32, u32)> = git_stash_files(p.into(), 1).unwrap().into_iter().map(|f| (f.path, f.added, f.removed)).collect();
    assert_eq!(files, [("a.txt".into(), 1, 0), ("new.txt".into(), 1, 0)]);
    assert!(git_stash_diff(p.into(), 1, "a.txt".into()).unwrap().contains("+two"));
    assert!(git_stash_diff(p.into(), 1, "new.txt".into()).unwrap().contains("+fresh"));
    assert!(git_stash_files(p.into(), 9).is_err(), "no such stash");

    // apply keeps it, pop takes it, drop removes one
    run(&repo, &["switch", "-q", "main"]);
    git_stash_apply(p.into(), 1, false, None).unwrap();
    assert_eq!(fs::read_to_string(repo.join("new.txt")).unwrap(), "fresh\n");
    assert_eq!(git_stash_list(p.into()).unwrap().len(), 2);
    // blocked by local edits: says so, keeps the stash
    let err = git_stash_apply(p.into(), 1, true, None).unwrap_err();
    assert!(!err.is_empty());
    assert_eq!(git_stash_list(p.into()).unwrap().len(), 2);
    run(&repo, &["checkout", "-q", "--", "."]);
    fs::remove_file(repo.join("new.txt")).unwrap();
    git_stash_apply(p.into(), 1, true, None).unwrap();
    assert_eq!(git_stash_list(p.into()).unwrap().len(), 1);
    git_stash_drop(p.into(), 0, None).unwrap();
    assert!(git_stash_list(p.into()).unwrap().is_empty());
    fs::remove_dir_all(&base).unwrap();
}

#[test]
fn conflicts_resolve_to_mine_or_theirs_and_the_merge_finishes_only_when_none_is_left() {
    let base = std::env::temp_dir().join(format!("iketerm-conflict-{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    let repo = base.join("repo");
    fs::create_dir_all(&repo).unwrap();
    run(&repo, &["init", "-q", "-b", "main"]);
    run(&repo, &["config", "user.name", "t"]);
    run(&repo, &["config", "user.email", "t@t"]);
    fs::write(repo.join("a.txt"), "base\n").unwrap();
    fs::write(repo.join("b.txt"), "base\n").unwrap();
    run(&repo, &["add", "."]);
    run(&repo, &["commit", "-q", "-m", "base"]);
    run(&repo, &["switch", "-q", "-c", "feature"]);
    fs::write(repo.join("a.txt"), "theirs\n").unwrap();
    fs::write(repo.join("b.txt"), "theirs\n").unwrap();
    run(&repo, &["commit", "-q", "-am", "theirs"]);
    run(&repo, &["switch", "-q", "main"]);
    fs::write(repo.join("a.txt"), "mine\n").unwrap();
    fs::write(repo.join("b.txt"), "mine\n").unwrap();
    run(&repo, &["commit", "-q", "-am", "mine"]);
    let p = repo.to_str().unwrap();
    assert!(merge(p, "feature").is_err(), "both files conflict");
    let conflicted = || parse_changes(&git(p, &["status", "--porcelain=v1", "-uall", "-z"]).unwrap()).into_iter().filter(|c| c.status == 'U').count();
    assert_eq!(conflicted(), 2);

    assert!(git_resolve(p.into(), "a.txt".into(), "both".into()).is_err(), "only ours or theirs");
    assert!(git_resolve(p.into(), "-x".into(), "ours".into()).is_err(), "a file that reads as an option");
    git_resolve(p.into(), "a.txt".into(), "ours".into()).unwrap();
    assert_eq!(fs::read_to_string(repo.join("a.txt")).unwrap(), "mine\n");
    assert_eq!(conflicted(), 1);
    // one is left: the merge cannot finish yet
    assert!(git_merge_continue(p.into()).is_err());
    git_resolve(p.into(), "b.txt".into(), "theirs".into()).unwrap();
    assert_eq!(fs::read_to_string(repo.join("b.txt")).unwrap(), "theirs\n");
    git_merge_continue(p.into()).unwrap();
    assert!(!branches(p).unwrap().merging);
    assert_eq!(git(p, &["rev-list", "--count", "--merges", "HEAD"]).unwrap().trim(), "1");
    fs::remove_dir_all(&base).unwrap();
}

#[test]
fn a_resolved_file_is_written_inside_the_worktree_and_staged_only_without_markers() {
    let base = std::env::temp_dir().join(format!("iketerm-writeresolved-{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    let repo = base.join("repo");
    fs::create_dir_all(&repo).unwrap();
    run(&repo, &["init", "-q", "-b", "main"]);
    run(&repo, &["config", "user.name", "t"]);
    run(&repo, &["config", "user.email", "t@t"]);
    fs::write(repo.join("a.txt"), "base\n").unwrap();
    run(&repo, &["add", "."]);
    run(&repo, &["commit", "-q", "-m", "base"]);
    run(&repo, &["switch", "-q", "-c", "feature"]);
    fs::write(repo.join("a.txt"), "theirs\n").unwrap();
    run(&repo, &["commit", "-q", "-am", "theirs"]);
    run(&repo, &["switch", "-q", "main"]);
    fs::write(repo.join("a.txt"), "mine\n").unwrap();
    run(&repo, &["commit", "-q", "-am", "mine"]);
    let p = repo.to_str().unwrap();
    assert!(merge(p, "feature").is_err());

    assert!(git_write_resolved(p.into(), "../x.txt".into(), "x".into()).is_err(), "outside the worktree");
    assert!(git_write_resolved(p.into(), "nope.txt".into(), "x".into()).is_err(), "only a file that is there");
    assert!(git_write_resolved(p.into(), "a.txt".into(), "<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> feature\n".into()).is_err(), "markers left");
    git_write_resolved(p.into(), "a.txt".into(), "mine and theirs\n".into()).unwrap();
    assert_eq!(fs::read_to_string(repo.join("a.txt")).unwrap(), "mine and theirs\n");
    let staged: Vec<(String, char, bool)> = parse_changes(&git(p, &["status", "--porcelain=v1", "-uall", "-z"]).unwrap()).into_iter().map(|c| (c.path, c.status, c.staged)).collect();
    assert_eq!(staged, [("a.txt".into(), 'M', true)]);
    git_merge_continue(p.into()).unwrap();
    fs::remove_dir_all(&base).unwrap();
}

#[test]
fn history_lists_pages_and_searches_shows_a_commit_and_its_diff_reverts_and_branches_from_it() {
    let base = std::env::temp_dir().join(format!("iketerm-history-{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    let repo = base.join("repo");
    fs::create_dir_all(&repo).unwrap();
    run(&repo, &["init", "-q", "-b", "main"]);
    run(&repo, &["config", "user.name", "Ann"]);
    run(&repo, &["config", "user.email", "ann@x"]);
    let p = repo.to_str().unwrap();
    for (i, msg) in ["init", "add sync", "fix login"].iter().enumerate() {
        fs::write(repo.join("f.txt"), format!("v{i}\n")).unwrap();
        run(&repo, &["add", "."]);
        run(&repo, &["commit", "-q", "-m", msg, "-m", "body line"]);
    }
    run(&repo, &["switch", "-q", "-c", "side"]);
    fs::write(repo.join("s.txt"), "side\n").unwrap();
    run(&repo, &["add", "."]);
    run(&repo, &["commit", "-q", "-m", "side work"]);
    run(&repo, &["switch", "-q", "main"]);

    let subjects = |list: Vec<Commit>| list.into_iter().map(|c| c.subject).collect::<Vec<_>>();
    assert_eq!(subjects(git_log(p.into(), false, None, 0, 200, None).unwrap()), ["fix login", "add sync", "init"]);
    assert_eq!(subjects(git_log(p.into(), true, None, 0, 200, None).unwrap()).len(), 4, "every branch");
    // A stash is two commits no branch holds ("On main: …" and "index on main: …"): they are not history.
    fs::write(repo.join("f.txt"), "stashed\n").unwrap();
    run(&repo, &["stash", "push", "-q", "-m", "wip"]);
    assert_eq!(subjects(git_log(p.into(), true, None, 0, 200, None).unwrap()).len(), 4, "a stash is not in the history of every branch");
    assert_eq!(subjects(git_log(p.into(), false, None, 1, 1, None).unwrap()), ["add sync"], "a page");
    assert_eq!(subjects(git_log(p.into(), false, Some("LOGIN".into()), 0, 200, None).unwrap()), ["fix login"], "message, any case");
    // `run` commits as t <t@t>: the email matches no message, only the author line
    assert_eq!(git_log(p.into(), false, Some("T@T".into()), 0, 200, None).unwrap().len(), 3, "author, any case");
    let head = git_log(p.into(), false, None, 0, 1, None).unwrap().remove(0);
    assert!(head.refs.iter().any(|r| r.contains("main")), "refs: {:?}", head.refs);
    assert_eq!(head.author, "t");
    assert!(head.at > 1_600_000_000_000);
    let init = git_log(p.into(), false, Some("init".into()), 0, 200, None).unwrap().remove(0);
    assert!(init.parents.is_empty());
    assert_eq!(subjects(git_log(p.into(), false, Some(head.hash[..8].into()), 0, 200, None).unwrap()), ["fix login"], "a hash prefix");
    assert!(git_log(p.into(), false, Some("-x".into()), 0, 200, None).unwrap().is_empty(), "an option-like query finds nothing, runs nothing");

    let d = git_commit_detail(p.into(), head.hash.clone()).unwrap();
    assert_eq!(d.message.trim(), "fix login\n\nbody line");
    assert_eq!(d.files.iter().map(|f| (f.path.as_str(), f.added, f.removed)).collect::<Vec<_>>(), [("f.txt", 1, 1)]);
    assert!(git_commit_diff(p.into(), head.hash.clone(), "f.txt".into()).unwrap().contains("+v2"));
    assert!(git_commit_detail(p.into(), "HEAD; rm".into()).is_err(), "only a hash");

    // a branch from a commit, then a revert of the head
    git_branch_create(p.into(), "from-sync".into(), d.parents[0].clone(), false).unwrap();
    assert_eq!(git(p, &["rev-parse", "from-sync"]).unwrap(), d.parents[0]);
    git_revert(p.into(), head.hash.clone()).unwrap();
    assert_eq!(fs::read_to_string(repo.join("f.txt")).unwrap(), "v1\n");
    assert!(git_log(p.into(), false, None, 0, 1, None).unwrap()[0].subject.starts_with("Revert"));
    fs::remove_dir_all(&base).unwrap();
}

#[test]
fn blame_names_each_line_and_file_history_follows_renames_and_branches_compare_from_their_fork() {
    let base = std::env::temp_dir().join(format!("iketerm-blame-{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    let repo = base.join("repo");
    fs::create_dir_all(&repo).unwrap();
    run(&repo, &["init", "-q", "-b", "main"]);
    run(&repo, &["config", "user.name", "t"]);
    run(&repo, &["config", "user.email", "t@t"]);
    let p = repo.to_str().unwrap();
    fs::write(repo.join("a.txt"), "one\ntwo\n").unwrap();
    run(&repo, &["add", "."]);
    run(&repo, &["commit", "-q", "-m", "first"]);
    fs::write(repo.join("a.txt"), "one\nTWO\nthree\n").unwrap();
    run(&repo, &["commit", "-q", "-am", "second"]);
    fs::write(repo.join("other.txt"), "x\n").unwrap();
    run(&repo, &["add", "."]);
    run(&repo, &["commit", "-q", "-m", "unrelated"]);
    run(&repo, &["mv", "a.txt", "b.txt"]);
    run(&repo, &["commit", "-q", "-m", "rename"]);
    fs::write(repo.join("b.txt"), "one\nTWO\nthree\nfour\n").unwrap();

    // blame: one commit per line; a line not committed yet has none
    let b = git_blame(p.into(), "b.txt".into()).unwrap();
    let subject = |i: usize| b.lines[i].as_ref().map(|h| b.commits[h].subject.clone());
    assert_eq!((subject(0), subject(1), subject(2), subject(3)), (Some("first".into()), Some("second".into()), Some("second".into()), None));
    assert_eq!(b.commits.values().next().unwrap().author, "t");
    assert!(git_blame(p.into(), "../x".into()).is_err());

    // a file's history goes on past its rename, and leaves other files' commits out
    let subjects: Vec<String> = git_log_file(p.into(), "b.txt".into()).into_iter().map(|c| c.subject).collect();
    assert_eq!(subjects, ["rename", "second", "first"]);

    // compare: counts both ways, and files changed on this branch since it split from the other
    run(&repo, &["checkout", "-q", "--", "."]);
    run(&repo, &["switch", "-q", "-c", "feat"]);
    fs::write(repo.join("c.txt"), "new\n").unwrap();
    run(&repo, &["add", "."]);
    run(&repo, &["commit", "-q", "-m", "feat work"]);
    run(&repo, &["switch", "-q", "main"]);
    fs::write(repo.join("other.txt"), "y\n").unwrap();
    run(&repo, &["commit", "-q", "-am", "main work"]);
    run(&repo, &["switch", "-q", "feat"]);
    let c = git_compare(p.into(), "main".into()).unwrap();
    assert_eq!((c.ahead, c.behind), (1, 1));
    assert_eq!(c.files.iter().map(|f| (f.path.as_str(), f.added, f.removed)).collect::<Vec<_>>(), [("c.txt", 1, 0)], "main's own change is left out");
    assert!(git_compare_diff(p.into(), "main".into(), "c.txt".into()).unwrap().contains("+new"));
    assert!(git_compare(p.into(), "--output=/tmp/x".into()).is_err(), "only a branch");
    assert!(git_compare(p.into(), "nope".into()).is_err());
    fs::remove_dir_all(&base).unwrap();
}

#[test]
fn rebase_plain_and_interactive_remote_branches_force_with_lease_and_tags() {
    let base = std::env::temp_dir().join(format!("iketerm-rebase-{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    let (remote, repo) = (base.join("remote.git"), base.join("repo"));
    fs::create_dir_all(&repo).unwrap();
    super::guard::local_remotes(&base);
    run(&base, &["init", "-q", "--bare", "-b", "main", remote.to_str().unwrap()]);
    run(&repo, &["init", "-q", "-b", "main"]);
    run(&repo, &["config", "user.name", "t"]);
    run(&repo, &["config", "user.email", "t@t"]);
    run(&repo, &["remote", "add", "origin", remote.to_str().unwrap()]);
    let p = repo.to_str().unwrap();
    let commit = |file: &str, text: &str, msg: &str| {
        fs::write(repo.join(file), text).unwrap();
        run(&repo, &["add", "."]);
        run(&repo, &["commit", "-q", "-m", msg]);
    };
    let log = || git(p, &["log", "--format=%s", "main..HEAD"]).unwrap().lines().map(str::to_owned).collect::<Vec<_>>();
    commit("base.txt", "b\n", "base");
    run(&repo, &["switch", "-q", "-c", "feat"]);
    commit("a.txt", "a\n", "add a");
    commit("a.txt", "a2\n", "typo");
    commit("dbg.txt", "x\n", "debug log");
    run(&repo, &["switch", "-q", "main"]);
    commit("m.txt", "m\n", "main moves");
    run(&repo, &["switch", "-q", "feat"]);

    // the commits a rebase would replay, oldest first
    let todo = git_rebase_commits(p.into(), "main".into()).unwrap();
    assert_eq!(todo.iter().map(|c| c.subject.as_str()).collect::<Vec<_>>(), ["add a", "typo", "debug log"]);
    let h = |i: usize| todo[i].hash.clone();
    let step = |action: &str, i: usize, message: Option<&str>| RebaseStep { action: action.into(), hash: h(i), message: message.map(str::to_owned) };

    // bad plans are refused before git runs
    assert!(git_rebase(p.into(), "main".into(), Some(vec![step("squash", 0, None)])).is_err(), "nothing to squash into");
    assert!(git_rebase(p.into(), "main".into(), Some(vec![step("exec", 0, None)])).is_err(), "unknown action");
    assert!(git_rebase(p.into(), "main".into(), Some(vec![RebaseStep { action: "pick".into(), hash: "abcd1234".into(), message: None }])).is_err(), "a commit not in the range");
    assert!(git_rebase(p.into(), "--exec=x".into(), None).is_err(), "only a branch");

    // interactive: reword the first, fold the typo into it, drop the debug commit
    git_rebase(p.into(), "main".into(), Some(vec![step("reword", 0, Some("add a, done")), step("fixup", 1, None), step("drop", 2, None)])).unwrap();
    assert_eq!(log(), ["add a, done"]);
    assert_eq!(fs::read_to_string(repo.join("a.txt")).unwrap(), "a2\n");
    assert!(!repo.join("dbg.txt").exists());
    assert!(repo.join("m.txt").exists(), "now on top of main");
    assert!(!branches(p).unwrap().rebasing);

    // a plain rebase that stops on a conflict: rebasing shows, abort goes back
    run(&repo, &["switch", "-q", "main"]);
    commit("a.txt", "main's a\n", "main edits a");
    run(&repo, &["switch", "-q", "feat"]);
    assert!(git_rebase(p.into(), "main".into(), None).is_err());
    assert!(branches(p).unwrap().rebasing);
    git_rebase_abort(p.into()).unwrap();
    assert!(!branches(p).unwrap().rebasing);
    // again, settled with theirs, then continued
    assert!(git_rebase(p.into(), "main".into(), None).is_err());
    git_resolve(p.into(), "a.txt".into(), "theirs".into()).unwrap();
    git_rebase_continue(p.into()).unwrap();
    assert!(!branches(p).unwrap().rebasing);

    // remote branches: push, check one out as a local branch, force-with-lease after a rewrite, delete on origin
    run(&repo, &["push", "-q", "-u", "origin", "main", "feat"]);
    run(&repo, &["switch", "-q", "main"]);
    run(&repo, &["branch", "-q", "-D", "feat"]);
    fetch(p, Who::Press).unwrap();
    git_checkout_remote(p.into(), "origin/feat".into()).unwrap();
    assert_eq!(branches(p).unwrap().current.as_deref(), Some("feat"));
    assert!(git_checkout_remote(p.into(), "origin/feat".into()).is_err(), "a local feat is there now");
    run(&repo, &["commit", "-q", "--amend", "-m", "rewritten"]);
    assert!(git_push(p.into()).is_err(), "a plain push is refused after a rewrite");
    git_push_force(p.into()).unwrap();
    assert_eq!(git(p, &["log", "-1", "--format=%s", "origin/feat"]).unwrap(), "rewritten");
    run(&repo, &["switch", "-q", "main"]);
    git_delete_remote_branch(p.into(), "origin/feat".into()).unwrap();
    fetch(p, Who::Press).unwrap();
    assert!(!git(p, &["branch", "-r"]).unwrap().contains("origin/feat"));
    assert!(git_delete_remote_branch(p.into(), "main".into()).is_err(), "only a remote branch");

    // tags: create (plain and with a note), list, push, delete here and on origin
    let head = git(p, &["rev-parse", "HEAD"]).unwrap();
    git_tag_create(p.into(), "v1".into(), head.clone(), None).unwrap();
    git_tag_create(p.into(), "v2".into(), head.clone(), Some("second".into())).unwrap();
    assert!(git_tag_create(p.into(), "v1".into(), head.clone(), None).is_err(), "taken");
    assert!(git_tag_create(p.into(), "-x".into(), head.clone(), None).is_err(), "bad name");
    let tags = git_tags(p.into()).unwrap();
    assert_eq!(tags.iter().map(|t| (t.name.as_str(), t.hash == head)).collect::<Vec<_>>(), [("v1", true), ("v2", true)]);
    git_tag_push(p.into(), "v1".into()).unwrap();
    assert!(git(p, &["ls-remote", "--tags", "origin"]).unwrap().contains("refs/tags/v1"));
    git_tag_delete(p.into(), "v1".into(), true).unwrap();
    assert!(!git(p, &["ls-remote", "--tags", "origin"]).unwrap().contains("refs/tags/v1"));
    git_tag_delete(p.into(), "v2".into(), false).unwrap();
    assert!(git_tags(p.into()).unwrap().is_empty());
    fs::remove_dir_all(&base).unwrap();
}

/// What the app's git was handed in folders whose path holds `name`, each command as one line.
fn handed(name: &str) -> Vec<String> {
    let all = HANDED.lock().unwrap_or_else(|e| e.into_inner());
    // the listing of the index the check of a folder makes is left out: it is no command a caller asked for
    all.iter().filter(|(dir, _)| dir.to_string_lossy().contains(name)).map(|(_, args)| args.join(" ")).filter(|line| !line.ends_with("ls-files -s -z")).collect()
}

/// IKE-401: every git call of a timed command carries the empty hooks folder, a pressed one's none; a remote and a branch follow `--`.
#[test]
fn timed_commands_hand_git_the_empty_hooks_folder_and_pressed_ones_do_not() {
    let name = format!("iketerm-handed-{}", std::process::id());
    let base = std::env::temp_dir().join(&name);
    let _ = fs::remove_dir_all(&base);
    fs::create_dir_all(base.join("up")).unwrap();
    let up = base.join("up");
    run(&up, &["init", "-q", "-b", "main"]);
    run(&up, &["commit", "-q", "--allow-empty", "-m", "a"]);
    let clone = |to: &str| {
        run(&base, &["clone", "-q", "up", to]);
        base.join(to).to_string_lossy().into_owned()
    };
    let hooks = format!("-c core.hooksPath={}", super::guard::test_data().join("no-hooks-file").display());
    super::guard::local_remotes(&base);
    let (synced, branches, fetched, pressed) = (clone("synced"), clone("branches"), clone("fetched"), clone("pressed"));
    run(&up, &["commit", "-q", "--allow-empty", "-m", "b"]);
    crate::primary::sync(Path::new(&synced)).unwrap();
    block_on(branch_sync(vec![(branches.clone(), "main".into())])).unwrap();
    fetch(&fetched, Who::Auto).unwrap();
    fetch(&pressed, Who::Press).unwrap();
    for _ in 0..2 {
        block_on(git_fetch(pressed.clone(), false)).unwrap();
    }
    let timer = clone("timer");
    block_on(git_fetch(timer.clone(), true)).unwrap();
    assert!(handed(&format!("{name}{}timer", std::path::MAIN_SEPARATOR)).iter().all(|c| c.contains(&hooks)));
    for (repo, wanted) in [("synced", "fetch --no-recurse-submodules -q -- origin"), ("branches", "fetch --no-recurse-submodules -q -- origin main"), ("fetched", "fetch --no-recurse-submodules -q --prune")] {
        let calls = handed(&format!("{name}{}{repo}", std::path::MAIN_SEPARATOR));
        assert!(calls.iter().all(|c| c.starts_with("-c core.fsmonitor=false ") && c.contains(&hooks)), "{repo}: {calls:?}");
        assert!(calls.iter().any(|c| c.ends_with(wanted)), "{repo}: {calls:?}");
        assert!(calls.iter().filter(|c| c.contains(" status")).all(|c| c.contains("status --ignore-submodules=dirty")), "{repo}: {calls:?}");
    }
    let calls = handed(&format!("{name}{}pressed", std::path::MAIN_SEPARATOR));
    assert_eq!(calls, ["-c core.fsmonitor=false -c diff.submodule=short -c log.showSignature=false -c safe.bareRepository=explicit fetch -q --prune"; 3]);
    // a worktree and a rename the page calls automatic are pinned the same way
    let before = handed(&name).len();
    let made = add_worktree_from(&timer, &base.join("wts"), "auto", "auto", Some("main"), Who::Auto).unwrap();
    rename_branch(&made.path, "auto", "named", Who::Auto).unwrap();
    let calls = &handed(&name)[before..];
    assert!(calls.iter().all(|c| c.contains(&hooks)), "{calls:?}");
    for wanted in ["fetch --no-recurse-submodules -q -- origin main", "worktree add --no-track -b auto", "branch -m -- auto named"] {
        assert!(calls.iter().any(|c| c.contains(wanted)), "{wanted}: {calls:?}");
    }
    // a base that is not a plain name is fetched by no command
    let before = handed(&name).len();
    assert_eq!(latest_base(&synced, "origin/-x", Who::Press).unwrap(), "origin/-x");
    assert!(handed(&name)[before..].iter().all(|c| !c.contains(" fetch ")));
    rename_branch(&pressed, "main", "renamed", Who::Press).unwrap_err();
    run(Path::new(&pressed), &["switch", "-q", "-c", "mine"]);
    rename_branch(&pressed, "mine", "theirs", Who::Press).unwrap();
    assert!(handed(&name).iter().any(|c| c.ends_with("branch -m -- mine theirs")));
    fs::remove_dir_all(&base).unwrap();
}

/// IKE-401: the app does not look inside a submodule: it says a worktree holds a checked-out one, and removes it only with `force`.
#[test]
fn a_worktree_with_a_checked_out_submodule_is_removed_only_with_force() {
    let base = std::env::temp_dir().join(format!("iketerm-wtsub-{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    fs::create_dir_all(&base).unwrap();
    // git names worktrees by their real path; Windows canonicalizes to a `\\?\` path, which git does not take
    let base = fs::canonicalize(&base).unwrap();
    let base = std::path::PathBuf::from(base.to_string_lossy().trim_start_matches(r"\\?\"));
    let (lib, repo) = (base.join("lib"), base.join("repo"));
    for dir in [&lib, &repo] {
        fs::create_dir_all(dir).unwrap();
        run(dir, &["init", "-q", "-b", "main"]);
        fs::write(dir.join("a.txt"), "a\n").unwrap();
        run(dir, &["add", "a.txt"]);
        run(dir, &["commit", "-q", "-m", "a"]);
    }
    run(&repo, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", lib.to_str().unwrap(), "dep"]);
    run(&repo, &["commit", "-q", "-m", "dep"]);
    let repo_str = repo.to_str().unwrap();
    let wt = add_worktree(repo_str, &base.join("trees"), "one", "one").unwrap();
    // not checked out there yet: removed as any other
    let other = add_worktree(repo_str, &base.join("trees"), "two", "two").unwrap();
    remove_worktree(repo_str, &other.path, false).unwrap();
    assert!(!check_worktree(&wt.path).unwrap().submodules);
    run(Path::new(&wt.path), &["-c", "protocol.file.allow=always", "submodule", "update", "-q", "--init"]);
    fs::write(Path::new(&wt.path).join("dep/a.txt"), "edited\n").unwrap();
    // an edit inside the submodule is no change of the worktree, so the flag is what the page goes by
    let state = check_worktree(&wt.path).unwrap();
    assert!(state.submodules && !state.dirty, "{state:?}");
    let err = remove_worktree(repo_str, &wt.path, false).unwrap_err();
    assert!(err.contains("submodule") && !err.contains("--force"), "{err}");
    assert_eq!(fs::read_to_string(Path::new(&wt.path).join("dep/a.txt")).unwrap(), "edited\n");
    remove_worktree(repo_str, &wt.path, true).unwrap();
    assert!(!Path::new(&wt.path).exists());
    fs::remove_dir_all(&base).unwrap();
}

/// A folder of its own, at the path git itself names it by.
fn fresh(name: &str) -> std::path::PathBuf {
    let base = std::env::temp_dir().join(format!("iketerm-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    fs::create_dir_all(&base).unwrap();
    // git names worktrees by their real path; Windows canonicalizes to a `\\?\` path, which git does not take
    let base = base.canonicalize().unwrap();
    std::path::PathBuf::from(base.to_string_lossy().trim_start_matches(r"\\?\"))
}

fn repo_of_one_file(dir: &Path) {
    fs::create_dir_all(dir).unwrap();
    run(dir, &["init", "-q", "-b", "main"]);
    run(dir, &["config", "user.name", "t"]);
    run(dir, &["config", "user.email", "t@t"]);
    fs::write(dir.join("a.txt"), "a").unwrap();
    run(dir, &["add", "a.txt"]);
    run(dir, &["commit", "-q", "-m", "a"]);
}

/// IKE-399: a repo that is refused is told with its sentence beside the others, and what a timer asks of it is answered with that.
#[test]
fn a_repo_with_a_setting_of_its_own_is_told_with_its_sentence_and_the_others_are_read() {
    let base = fresh("guarded");
    let up = base.join("up");
    repo_of_one_file(&up);
    let clone = |to: &str| {
        run(&base, &["clone", "-q", "up", to]);
        run(&base.join(to), &["config", "user.name", "t"]);
        run(&base.join(to), &["config", "user.email", "t@t"]);
        base.join(to).to_string_lossy().into_owned()
    };
    super::guard::local_remotes(&base);
    let (good, held) = (clone("good"), clone("held"));
    run(&up, &["commit", "-q", "--allow-empty", "-m", "b"]);
    block_on(git_fetch(held.clone(), true)).unwrap();
    run(Path::new(&held), &["commit", "-q", "--allow-empty", "-m", "mine"]);
    // values that name no program: nothing here may run them
    run(Path::new(&held), &["config", "filter.x.clean", "hidden-value"]);

    let st = worktree_status(vec![good.clone(), held.clone(), base.join("gone").to_string_lossy().into_owned()]);
    assert_eq!(st.len(), 2, "a folder that is gone is left out");
    assert_eq!((st[&good].changed, st[&good].refused.as_ref(), st[&good].no_fetch.as_ref()), (Some(0), None, None));
    let told = &st[&held];
    assert_eq!((told.changed, told.ahead, told.behind), (None, Some(1), Some(1)));
    let why = told.refused.clone().unwrap();
    assert!(why.contains("filter.x.clean") && !why.contains("hidden-value"), "{why}");
    let sent = serde_json::to_value(told).unwrap();
    assert!(sent["changed"].is_null() && sent["refused"] == why.as_str() && sent.get("noFetch").is_none(), "{sent}");
    assert_eq!(worktree_changes(held.clone()).unwrap_err(), why);
    assert_eq!(file_diff(held.clone(), "a.txt".into(), false, false, None).unwrap_err(), why);
    assert!(repo_root(held.clone()).is_ok(), "what only reads git's own store still answers");
    assert!(check_worktree(&held).is_ok(), "the delete button's check is a press");

    run(Path::new(&good), &["config", "core.sshcommand", "hidden-value"]);
    let head = || git(&good, &["rev-parse", "HEAD", "origin/main"]).unwrap();
    let was = head();
    let why = block_on(git_fetch(good.clone(), true)).unwrap_err();
    assert!(why.contains("core.sshcommand") && !why.contains("hidden-value"), "{why}");
    assert_eq!(crate::primary::sync(Path::new(&good)).unwrap_err(), why);
    block_on(branch_sync(vec![(good.clone(), "main".into())])).unwrap();
    assert_eq!(head(), was, "no timer fetched or moved anything");
    let st = &worktree_status(vec![good.clone()])[&good];
    assert_eq!((st.changed, st.refused.as_ref(), st.no_fetch.as_deref()), (Some(0), None, Some(why.as_str())));
    assert_eq!(serde_json::to_value(st).unwrap()["noFetch"], why.as_str());
    block_on(git_fetch(good.clone(), false)).unwrap();
    assert_ne!(head(), was, "the button fetches");

    // an include git itself cannot expand: its reason is said, not that the folder is no repo
    let config = Path::new(&good).join(".git/config");
    let was = fs::read_to_string(&config).unwrap();
    run(Path::new(&good), &["config", "include.path", "~someone/x"]);
    let why = repo_root(good.clone()).unwrap_err();
    assert!(why.contains("include") && !["Không phải git repo", "Not a git repo"].iter().any(|no| why.starts_with(no)), "{why}");
    // git does not run in this repo now, so the file is put back by hand
    fs::write(&config, was).unwrap();

    // a path of a shape the check does not take
    run(Path::new(&good), &["config", "core.worktree", "./x"]);
    let why = repo_root(good).unwrap_err();
    assert!(why.contains(".git") && why.contains("config"), "the folder's own sentence, not that it is no repo: {why}");
    fs::remove_dir_all(&base).unwrap();
}

/// A folder git is not run in is said to be that: not that a name or a base is wrong, or that there is no history.
#[test]
fn a_refused_folder_is_not_reported_as_a_bad_name_a_bad_base_or_an_empty_history() {
    let base = fresh("guarded-words");
    let repo = base.join("repo");
    repo_of_one_file(&repo);
    let p = repo.to_str().unwrap().to_owned();
    let head = git(&p, &["rev-parse", "HEAD"]).unwrap();
    // an include git itself cannot expand: no press reads a failed git as a bad name or a bad base
    let was = fs::read_to_string(repo.join(".git/config")).unwrap();
    run(&repo, &["config", "include.path", "~someone/x"]);
    let trees = base.join("trees");
    for why in [rename_branch(&p, "main", "other", Who::Press).unwrap_err(), add_worktree_from(&p, &trees, "one", "one", Some("main"), Who::Press).unwrap_err(), repo_root(p.clone()).unwrap_err()] {
        assert!(why.contains("include"), "{why}");
    }
    fs::write(repo.join(".git/config"), was).unwrap();
    // a path of a shape the check does not take
    run(&repo, &["config", "core.worktree", "./x"]);
    let why = repo_root(p.clone()).unwrap_err();
    assert_eq!(rename_branch(&p, "main", "other", Who::Press).unwrap_err(), why);
    for from in [Some("main"), None] {
        assert_eq!(add_worktree_from(&p, &trees, "one", "one", from, Who::Press).unwrap_err(), why, "{from:?}");
    }
    assert_eq!(git_branch_create(p.clone(), "new".into(), "main".into(), false).unwrap_err(), why);
    assert_eq!(git_tag_create(p.clone(), "v1".into(), head, None).unwrap_err(), why);
    assert_eq!(git_log(p.clone(), false, None, 0, 10, None).unwrap_err(), why);
    fs::remove_dir_all(&base).unwrap();
}

/// A config that hides untracked files does not make a worktree clean: the delete check, the removal and a copy onto it ask for them on their
/// own. The count of the poll follows the owner's setting.
#[test]
fn an_untracked_file_is_seen_where_the_config_hides_untracked_files() {
    let base = fresh("hidden-untracked");
    let repo = base.join("repo");
    repo_of_one_file(&repo);
    run(&repo, &["config", "status.showUntrackedFiles", "no"]);
    let r = repo.to_str().unwrap();
    let trees = base.join("trees");
    let (one, two) = (add_worktree(r, &trees, "one", "one").unwrap(), add_worktree(r, &trees, "two", "two").unwrap());
    let kept = Path::new(&one.path).join("kept.txt");
    fs::write(&kept, "mine").unwrap();
    assert!(check_worktree(&one.path).unwrap().dirty);
    assert_eq!(worktree_status(vec![one.path.clone()])[&one.path].changed, Some(0), "the poll walks no untracked files the owner hides");
    assert!(remove_worktree(r, &one.path, false).is_err(), "not removed without force");
    assert_eq!(fs::read_to_string(&kept).unwrap(), "mine");
    fs::write(Path::new(&two.path).join("kept.txt"), "theirs").unwrap();
    let why = apply_change(r, &two.path, &one.path, "kept.txt", true).unwrap_err();
    assert!(why.contains("kept.txt") && !why.contains("error:"), "refused before git apply is asked: {why}");
    remove_worktree(r, &one.path, true).unwrap();
    assert_eq!(git(r, &["show", "stash@{0}^3:kept.txt"]).unwrap(), "mine");
    fs::remove_dir_all(&base).unwrap();
}

/// IKE-403: an untracked folder with a repo of its own is warned of as a submodule is: nothing of it is stashed.
#[test]
fn an_untracked_folder_with_its_own_repo_counts_as_a_submodule() {
    let base = fresh("nested");
    let repo = base.join("repo");
    repo_of_one_file(&repo);
    let p = repo.to_str().unwrap();
    let held = || check_worktree(p).unwrap().submodules;
    fs::create_dir_all(repo.join("kept/plain")).unwrap();
    fs::write(repo.join("kept/plain/f"), "x").unwrap();
    assert!(!held(), "a folder of files is stashed");
    run(&repo, &["init", "-q", "kept/inner"]);
    assert!(held());
    // what git ignores is never stashed, a repo or not
    fs::write(repo.join(".git/info/exclude"), "kept/inner/\n").unwrap();
    assert!(!held());
    fs::remove_dir_all(&base).unwrap();
}

/// A repo inside a folder the outer repo tracks: git names nothing of it, and removing the worktree would delete its commits.
#[test]
fn a_repo_inside_a_tracked_folder_is_warned_of_and_keeps_the_worktree_from_a_plain_removal() {
    let base = fresh("nested-tracked");
    let repo = base.join("repo");
    repo_of_one_file(&repo);
    fs::create_dir_all(repo.join("kept/deep")).unwrap();
    fs::write(repo.join("kept/deep/f"), "x").unwrap();
    run(&repo, &["add", "."]);
    run(&repo, &["commit", "-q", "-m", "kept"]);
    let r = repo.to_str().unwrap();
    let wt = add_worktree(r, &base.join("trees"), "one", "one").unwrap();
    assert!(!check_worktree(&wt.path).unwrap().submodules);
    // a repo of its own with a commit, and no file the outer repo does not have
    let inner = Path::new(&wt.path).join("kept");
    repo_of_files(&inner);
    let state = check_worktree(&wt.path).unwrap();
    assert!(!state.dirty && state.submodules);
    assert!(remove_worktree(r, &wt.path, false).is_err(), "not removed without force");
    assert!(inner.join(".git").exists());
    remove_worktree(r, &wt.path, true).unwrap();
    fs::remove_dir_all(&base).unwrap();
}

/// A repo with one commit of the files that lie in `dir`.
fn repo_of_files(dir: &Path) {
    run(dir, &["init", "-q", "-b", "main"]);
    run(dir, &["add", "."]);
    run(dir, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "inner"]);
}

/// An answer of 1 with words is a no while git works in the folder, and else says why git does not.
#[test]
fn an_answer_of_one_with_words_is_a_no_only_where_git_works() {
    let base = fresh("answers");
    let repo = base.join("repo");
    repo_of_one_file(&repo);
    let p = repo.to_str().unwrap();
    let ask = |alias: &str| answers(p, &["-c", &format!("alias.asked=!{alias}"), "asked"], Who::Press);
    assert_eq!(ask("exit 0"), Ok(true));
    assert_eq!(ask("exit 1"), Ok(false));
    assert_eq!(ask("echo 'warning: x' >&2; exit 1"), Ok(false));
    // as broken tools do: words and 1, and the plain question fails too (here: a repo of a format this git does not read)
    let other = base.join("other");
    fs::create_dir_all(&other).unwrap();
    run(&other, &["init", "-q", "-b", "main"]);
    run(&other, &["config", "core.repositoryformatversion", "99"]);
    let why = answers(other.to_str().unwrap(), &["-c", "alias.asked=!echo 'xcrun: error: x' >&2; exit 1", "asked"], Who::Press).unwrap_err();
    assert!(why.contains("found 99"), "{why}");
    // a warning of git itself, in a repo with no commit
    let unborn = base.join("unborn");
    fs::create_dir_all(&unborn).unwrap();
    run(&unborn, &["init", "-q", "-b", "main"]);
    run(&unborn, &["config", "core.fsyncObjectFiles", "true"]);
    let u = unborn.to_str().unwrap().to_string();
    assert_eq!(git_log(u, false, None, 0, 10, None).map(|c| c.len()), Ok(0));
    fs::remove_dir_all(&base).unwrap();
}

/// The stash of a forced removal leaves a checked-out submodule alone, and keeps a staged move of one that is not checked out.
#[test]
fn a_forced_removal_keeps_a_staged_move_of_a_submodule_that_is_not_checked_out() {
    let base = fresh("wtmove");
    let (lib, repo) = (base.join("lib"), base.join("repo"));
    repo_of_one_file(&lib);
    repo_of_one_file(&repo);
    for name in ["inside", "outside"] {
        run(&repo, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", lib.to_str().unwrap(), name]);
    }
    run(&repo, &["commit", "-q", "-m", "subs"]);
    let r = repo.to_str().unwrap();
    let wt = add_worktree(r, &base.join("trees"), "one", "one").unwrap();
    let dir = Path::new(&wt.path);
    run(dir, &["-c", "protocol.file.allow=always", "submodule", "update", "-q", "--init", "inside"]);
    fs::write(dir.join("inside/a.txt"), "edited").unwrap();
    let other = git(r, &["rev-parse", "HEAD"]).unwrap();
    run(dir, &["update-index", "--cacheinfo", &format!("160000,{other},outside")]);
    fs::write(dir.join("new.txt"), "n").unwrap();
    remove_worktree(r, &wt.path, true).unwrap();
    assert!(!dir.exists());
    assert_eq!(git(r, &["stash", "show", "--name-only", "stash@{0}"]).unwrap(), "outside");
    assert_eq!(git(r, &["show", "stash@{0}^3:new.txt"]).unwrap(), "n");
    fs::remove_dir_all(&base).unwrap();
}
