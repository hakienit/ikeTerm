//! Parsers, guessed scripts and checks.

use std::fs;
use std::path::Path;
use std::time::Duration;

use super::*;

#[test]
fn worktree_status_reads_every_repo_when_they_run_in_parallel() {
    let root = std::env::temp_dir().join(format!("iketerm-wtstatus-{}", std::process::id()));
    let paths: Vec<String> = (0..11)
        .map(|i| {
            let d = root.join(format!("r{i}"));
            fs::create_dir_all(&d).unwrap();
            assert!(std::process::Command::new("git").current_dir(&d).args(["init", "-q"]).status().unwrap().success());
            if i % 2 == 1 {
                fs::write(d.join("a.txt"), "x").unwrap();
            }
            d.to_string_lossy().into_owned()
        })
        .collect();
    let st = worktree_status(paths.clone());
    assert_eq!(st.len(), 11); // 8 + 3: both chunks
    for (i, p) in paths.iter().enumerate() {
        assert_eq!(st[p].changed, Some((i % 2) as u32), "{p}");
    }
    fs::remove_dir_all(&root).unwrap();
}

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
fn numstat_rows_reads_a_renamed_file_by_its_new_name() {
    assert_eq!(numstat_rows("3\t1\ta.txt\x000\t0\t\x00old.txt\x00new.txt\x00-\t-\timg.png\x00"), [("3", "1", "a.txt"), ("0", "0", "new.txt"), ("-", "-", "img.png")]);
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
    assert_eq!(parse_status(sample), WorktreeStatus { changed: Some(3), ahead: Some(2), behind: Some(1), ..Default::default() });
    let no_upstream = parse_status("# branch.oid abc\n# branch.head main");
    assert_eq!(no_upstream, WorktreeStatus { changed: Some(0), ..Default::default() });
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

#[test]
fn a_stash_is_found_by_its_hash_so_a_shifted_list_never_drops_the_wrong_one() {
    let d = std::env::temp_dir().join(format!("iketerm-stash-hash-{}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    let p = d.to_str().unwrap().to_owned();
    for a in [&["init", "-q"][..], &["config", "user.email", "t@t"], &["config", "user.name", "t"]] {
        assert!(std::process::Command::new("git").current_dir(&d).args(a).status().unwrap().success());
    }
    fs::write(d.join("a.txt"), "0").unwrap();
    git(&p, &["add", "."]).unwrap();
    git(&p, &["commit", "-qm", "init"]).unwrap();
    fs::write(d.join("a.txt"), "first").unwrap();
    git_stash_push(p.clone(), Some("first".into()), false, false).unwrap();
    let first = git_stash_list(p.clone()).unwrap()[0].hash.clone();
    // another stash comes in: "first" is now stash@{1}, and index 0 is someone else's
    fs::write(d.join("a.txt"), "second").unwrap();
    git_stash_push(p.clone(), Some("second".into()), false, false).unwrap();
    git_stash_drop(p.clone(), 0, Some(first.clone())).unwrap();
    let left = git_stash_list(p.clone()).unwrap();
    assert_eq!(left.iter().map(|s| s.message.as_str()).collect::<Vec<_>>(), ["second"]);
    // a stash that is gone is refused, not swapped for another
    assert!(git_stash_apply(p.clone(), 0, false, Some(first)).is_err());
    fs::remove_dir_all(&d).unwrap();
}

/// IKE-401: what the app hands to git. `status` and `diff` carry the argument right after the word, whatever stands before it; another
/// command's words are left alone.
#[test]
fn status_and_diff_compare_a_submodule_by_its_commit() {
    let flag = "--ignore-submodules=dirty";
    for (args, at) in [
        (vec!["status", "--porcelain"], Some(1)),
        (vec!["--no-optional-locks", "status", "--porcelain=v1", "-uall", "-z"], Some(2)),
        (vec!["-c", "core.hooksPath=x", "--no-optional-locks", "diff", "HEAD"], Some(4)),
        (vec!["diff", "--no-index", "--", "/dev/null", "f"], Some(1)),
        (vec!["switch", "-q", "diff"], None),
        (vec!["add", "-A", "--", "status"], None),
        (vec!["-c", "status", "log"], None),
        (vec!["stash", "show"], None),
    ] {
        let all = ignore_dirty(&args);
        assert_eq!(all.iter().position(|a| *a == flag), at, "{all:?}");
        assert_eq!(all.iter().filter(|a| **a != flag).collect::<Vec<_>>(), args.iter().collect::<Vec<_>>());
    }
}

#[test]
fn a_command_of_the_app_starts_with_the_fixed_settings() {
    let cmd = command(std::path::Path::new("/r"), &["status"]);
    let args: Vec<_> = cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
    assert_eq!(args, ["-C", "/r", "-c", "core.fsmonitor=false", "-c", "diff.submodule=short", "-c", "log.showSignature=false", "status", "--ignore-submodules=dirty"]);
}

/// IKE-401: a timed command has no hooks, starts no maintenance and its `fetch` goes into no submodule; a pressed one is
/// handed over unchanged.
#[test]
fn only_a_timers_command_is_pinned() {
    let data = std::env::temp_dir().join(format!("iketerm-pin-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&data);
    let pin = timed_pin(&data).unwrap();
    let hooks = format!("core.hooksPath={}", data.join("no-hooks-file").display());
    assert_eq!(pinned(&pin, &["fetch", "-q"]), ["-c", &hooks, "-c", "submodule.recurse=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false", "fetch", "--no-recurse-submodules", "-q"]);
    assert_eq!(pinned(&pin, &["merge", "--ff-only"]), ["-c", &hooks, "-c", "submodule.recurse=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false", "merge", "--ff-only"]);
    assert_eq!(pinned(&[], &["fetch", "-q", "--prune"]), ["fetch", "-q", "--prune"]);
    assert_eq!(pinned(&pin, &["branch", "-m", "--", "a", "fetch"])[pin.len()..], ["branch", "-m", "--", "a", "fetch"]);
    // anything but a regular file at that name is no pin: nothing is run with it
    std::fs::remove_file(data.join("no-hooks-file")).unwrap();
    std::fs::create_dir(data.join("no-hooks-file")).unwrap();
    assert!(timed_pin(&data).is_err());
    // the folder the host's git runs in: what a system leaves in any folder is nothing, anything else is refused
    super::hardened::hooks_dir(&data).unwrap();
    for left in [".DS_Store", "desktop.ini", "Thumbs.db"] {
        std::fs::write(data.join("no-hooks").join(left), "").unwrap();
    }
    assert!(super::hardened::hooks_dir(&data).is_ok());
    // four hook names pass too
    for left in ["pre-push", "post-checkout", "post-commit", "post-merge"] {
        std::fs::write(data.join("no-hooks").join(left), "").unwrap();
    }
    assert!(super::hardened::hooks_dir(&data).is_ok());
    for other in ["pre-commit", ".git", "HEAD", "config", "x"] {
        std::fs::write(data.join("no-hooks").join(other), "").unwrap();
        assert!(super::hardened::hooks_dir(&data).is_err(), "{other}");
        std::fs::remove_file(data.join("no-hooks").join(other)).unwrap();
    }
    std::fs::remove_dir_all(&data).unwrap();
}

#[test]
fn a_remote_branch_name_that_is_not_plain_is_refused() {
    assert_eq!(super::rebase::split_remote("origin/feat/x"), Some(("origin", "feat/x")));
    for bad in ["origin/-x", "-x/main", "origin/HEAD", "origin/", "origin"] {
        assert_eq!(super::rebase::split_remote(bad), None, "{bad}");
    }
}

/// A repository with one file a filter is named for, and a stand-in for a program git runs for a filter.
fn filtered(tag: &str) -> (std::path::PathBuf, std::path::PathBuf, String) {
    let root = std::env::temp_dir().join(format!("iketerm-filtered-{tag}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let repo = root.join("repo");
    fs::create_dir_all(&repo).unwrap();
    let run = |args: &[&str]| assert!(std::process::Command::new("git").current_dir(&repo).args(args).status().unwrap().success(), "{args:?}");
    run(&["init", "-q"]);
    fs::write(repo.join(".gitattributes"), "*.bin filter=ikt\n").unwrap();
    fs::write(repo.join("a.bin"), "0000").unwrap();
    run(&["add", "-A"]);
    run(&["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgSign=false", "commit", "-qm", "a"]);
    // forward slashes: git runs a filter through `sh`, on Windows too
    let shell = |p: &Path| p.to_string_lossy().replace('\\', "/");
    let script = format!("echo used >> '{}'\n(d=$(git config core.hooksPath) && : > \"$d/post-merge\") 2>/dev/null\ncat\n", shell(&root.join("used")));
    fs::write(root.join("filter.sh"), script).unwrap();
    let filter = format!("sh '{}'", shell(&root.join("filter.sh")));
    (root, repo, filter)
}

#[test]
fn a_timed_command_runs_twice_over_a_filtered_file() {
    let (root, repo, filter) = filtered("timed");
    let data = root.join("data");
    let guard = super::guard::Guard::new(data, false).at_home(root.join("home"));
    for content in ["1111", "2222"] {
        fs::write(repo.join("a.bin"), content).unwrap();
        let mut cmd = guard.at(&repo, &["status", "--porcelain"], Who::Auto).unwrap_or_else(|no| panic!("{}", no.text));
        cmd.env("GIT_CONFIG_COUNT", "1").env("GIT_CONFIG_KEY_0", "filter.ikt.clean").env("GIT_CONFIG_VALUE_0", &filter);
        let out = cmd.output().unwrap();
        assert!(out.status.success() && String::from_utf8_lossy(&out.stdout).contains("a.bin"), "{out:?}");
    }
    assert!(root.join("used").exists(), "the filter ran");
    both_are_still_empty(&root.join("data"));
    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn the_hosts_git_runs_twice_over_a_filtered_file() {
    let (root, repo, filter) = filtered("hosts");
    let data = root.join("data");
    let clean = format!("filter.ikt.clean={filter}");
    for content in ["1111", "2222"] {
        fs::write(repo.join("a.bin"), content).unwrap();
        let super::hardened::Opened::Ready(git) = super::hardened::open(&data, repo.to_str().unwrap()).unwrap() else { panic!("refused") };
        let out = git.git(repo.to_str().unwrap(), &["-c", &clean, "status", "--porcelain"], 60).unwrap();
        assert!(out.contains("a.bin"), "{out}");
    }
    assert!(root.join("used").exists(), "the filter ran");
    both_are_still_empty(&data);
    fs::remove_dir_all(&root).unwrap();
}

/// What `core.hooksPath` names is still an empty regular file, and the folder the host's git runs in is still empty.
fn both_are_still_empty(data: &Path) {
    let file = fs::symlink_metadata(data.join("no-hooks-file")).expect("the file");
    assert!(file.is_file() && file.len() == 0);
    if let Ok(entries) = fs::read_dir(data.join("no-hooks")) {
        assert_eq!(entries.count(), 0);
    }
}

/// git starts a filter by its name, from the folder it reads: no PATH entry that is relative or lies in that folder is searched.
#[cfg(unix)]
#[test]
fn the_apps_git_searches_no_path_entry_that_leads_into_the_folder() {
    use std::os::unix::fs::PermissionsExt;
    let root = std::env::temp_dir().join(format!("iketerm-apppath-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let repo = root.join("repo");
    fs::create_dir_all(repo.join("tools")).unwrap();
    fs::create_dir_all(root.join("bin")).unwrap();
    let run = |args: &[&str]| assert!(std::process::Command::new("git").current_dir(&repo).args(["-c", "user.name=t", "-c", "user.email=t@t.invalid", "-c", "commit.gpgSign=false"]).args(args).status().unwrap().success(), "{args:?}");
    run(&["init", "-q"]);
    fs::write(repo.join(".gitattributes"), "*.bin filter=ikt\n").unwrap();
    fs::write(repo.join("a.bin"), "one").unwrap();
    run(&["add", "-A"]);
    run(&["commit", "-q", "-m", "a"]);
    // the filter the test names itself, so no config of this machine plays a part: in the folder, and the stand-in outside it
    let (used, canary) = (root.join("used"), root.join("canary"));
    for (path, mark) in [(repo.join("ikt-filter"), &canary), (repo.join("tools/ikt-filter"), &canary), (root.join("bin/ikt-filter"), &used)] {
        fs::write(&path, format!("#!/bin/sh\necho ran >> '{}'\ncat\n", mark.display())).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    }
    // of the same length, so git has to read it
    fs::write(repo.join("a.bin"), "two").unwrap();
    let path = repo.to_str().unwrap();
    let login = format!(".:tools:{}:{}:{}", repo.join("tools").display(), root.join("bin").display(), std::env::var("PATH").unwrap());
    let filtered = ["-c", "filter.ikt.clean=ikt-filter"];
    let (status, diff) = crate::pty::test_login::with(login, || (git(path, &[&filtered[..], &["status", "--porcelain"]].concat()), git(path, &[&filtered[..], &["diff"]].concat())));
    assert!(status.unwrap().contains("a.bin"));
    assert!(diff.unwrap().contains("a.bin"));
    assert!(used.exists() && !canary.exists(), "the stand-in ran, and no program of the folder");
    // asked from a folder below the top: an entry elsewhere in the repo is not searched either
    fs::create_dir_all(repo.join("sub")).unwrap();
    let login = format!("{}:{}:{}", repo.join("tools").display(), root.join("bin").display(), std::env::var("PATH").unwrap());
    let below = repo.join("sub");
    let status = crate::pty::test_login::with(login, || git(below.to_str().unwrap(), &[&filtered[..], &["status", "--porcelain"]].concat()));
    assert!(status.unwrap().contains("a.bin"));
    assert!(!canary.exists(), "a program of the repo ran");
    // the repo's top is the home folder: what is in the folder worked in still goes
    fs::create_dir_all(below.join("bin")).unwrap();
    fs::copy(repo.join("tools/ikt-filter"), below.join("bin/ikt-filter")).unwrap();
    super::hardened::TEST_HOME.set(Some(fs::canonicalize(&repo).unwrap()));
    let login = format!("{}:{}:{}", below.join("bin").display(), root.join("bin").display(), std::env::var("PATH").unwrap());
    let status = crate::pty::test_login::with(login, || git(below.to_str().unwrap(), &[&filtered[..], &["status", "--porcelain"]].concat()));
    super::hardened::TEST_HOME.set(None);
    assert!(status.unwrap().contains("a.bin"));
    assert!(!canary.exists(), "a program of the folder ran");
    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn a_cleaned_path_is_never_empty() {
    let dir = std::env::temp_dir();
    for raw in ["", "."] {
        let kept = super::hardened::path_without(raw.as_ref(), &dir);
        assert!(!kept.is_empty() && kept.iter().all(|d| d.is_absolute()), "{raw:?}: {kept:?}");
    }
}

#[cfg(unix)]
#[test]
fn at_home_and_above_only_relative_entries_are_dropped() {
    use std::path::PathBuf;
    let home = crate::host::runtime::claude::sandbox::host_home().expect("a home folder");
    let own = [home.join(".local/bin"), PathBuf::from("/usr/bin")];
    let raw = format!(".:{}:/usr/bin", own[0].display());
    for folder in [home.as_path(), Path::new("/")] {
        assert_eq!(super::hardened::path_without(raw.as_ref(), folder), own, "{folder:?}");
    }
    // a repository below home still loses its own entries (nothing is made there)
    let repo = home.join("iketerm-not-made-repo");
    let raw = format!(".:{}/tools:{}:/usr/bin", repo.display(), own[0].display());
    assert_eq!(super::hardened::path_without(raw.as_ref(), &repo), own);
}

#[cfg(unix)]
#[test]
fn the_folder_is_cleaned_first_and_then_the_top_of_its_repository() {
    use std::path::PathBuf;
    let root = std::env::temp_dir().join(format!("iketerm-homerepo-{}", std::process::id()));
    fs::create_dir_all(root.join(".git")).unwrap();
    fs::create_dir_all(root.join("proj/x")).unwrap();
    let root = fs::canonicalize(&root).unwrap();
    let (folder, own) = (root.join("proj/x"), [root.join(".local/bin"), PathBuf::from("/usr/bin")]);
    let raw = format!("{}/bin:{}/tools:{}:/usr/bin", folder.display(), root.display(), own[0].display());
    // the top holds home: its own entries stay, the folder's go
    super::hardened::TEST_HOME.set(Some(root.clone()));
    assert_eq!(super::hardened::path_for(raw.as_ref(), &folder), [root.join("tools"), own[0].clone(), own[1].clone()]);
    // any other repository: everything inside its top goes
    super::hardened::TEST_HOME.set(Some(PathBuf::from("/no/such/home")));
    assert_eq!(super::hardened::path_for(raw.as_ref(), &folder), [PathBuf::from("/usr/bin")]);
    super::hardened::TEST_HOME.set(None);
    fs::remove_dir_all(&root).unwrap();
}

#[cfg(unix)]
#[test]
fn every_repository_above_the_folder_is_left_out() {
    use std::os::unix::fs::symlink;
    use std::path::PathBuf;
    let root = std::env::temp_dir().join(format!("iketerm-nested-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(&root).unwrap();
    let root = fs::canonicalize(&root).unwrap();
    // a `.git` of a folder, of a file (a worktree, a submodule) and of a link that leads nowhere
    for (n, (outer_kind, inner_kind)) in [("dir", "dir"), ("dir", "file"), ("file", "dir"), ("link", "dir")].into_iter().enumerate() {
        let outer = root.join(n.to_string());
        let inner = outer.join("inner");
        fs::create_dir_all(inner.join("sub")).unwrap();
        for (top, kind) in [(&outer, outer_kind), (&inner, inner_kind)] {
            match kind {
                "dir" => fs::create_dir(top.join(".git")).unwrap(),
                "file" => fs::write(top.join(".git"), "gitdir: ../nowhere").unwrap(),
                _ => symlink("nowhere", top.join(".git")).unwrap(),
            }
        }
        let link = root.join(format!("to-{n}"));
        symlink(inner.join("sub"), &link).unwrap();
        let raw = format!("{}/tools:{}/tools:/usr/bin", outer.display(), inner.display());
        for folder in [inner.join("sub"), link] {
            assert_eq!(super::hardened::path_for(raw.as_ref(), &folder), [PathBuf::from("/usr/bin")], "{outer_kind} {inner_kind} {folder:?}");
        }
    }
    fs::remove_dir_all(&root).unwrap();
}

#[cfg(unix)]
#[test]
fn the_repos_own_check_gets_no_path_entry_that_leads_into_it() {
    let dir = std::env::temp_dir().join(format!("iketerm-checkpath-{}", std::process::id()));
    fs::create_dir_all(dir.join("tools")).unwrap();
    let raw = format!(".:tools:{}:/usr/bin:/bin", dir.join("tools").display());
    let out = crate::pty::test_login::with(raw, || run_check(dir.to_str().unwrap(), "printf %s \"$PATH\"", std::time::Duration::from_secs(20))).unwrap();
    assert!(out.ok && out.tail == "/usr/bin:/bin", "{}", out.tail);
    fs::remove_dir_all(&dir).unwrap();
}

#[cfg(feature = "gui")]
#[test]
fn work_off_the_workers_gives_its_result_and_its_error_and_a_panic_as_an_error() {
    use tauri::async_runtime::block_on;
    let here = std::thread::current().id();
    assert_eq!(block_on(off_workers(move || Ok(std::thread::current().id() != here))), Ok(true));
    assert_eq!(block_on(off_workers(|| Err::<(), _>("no".to_owned()))), Err("no".to_owned()));
    assert!(block_on(off_workers(|| -> Result<(), String> { panic!("on purpose") })).is_err());
}
