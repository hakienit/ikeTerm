//! The stamp against real repos. git's own `add` and `commit` are the oracle: what they keep must be what the stamp saw before.

use super::*;
use std::collections::BTreeMap;
use std::fs;
use std::process::Command;

struct Repo {
    root: PathBuf,
    work: PathBuf,
    data: PathBuf,
}

impl Drop for Repo {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn git(dir: &Path, args: &[&str]) -> String {
    let out = Command::new("git").arg("-C").arg(dir).args(["-c", "protocol.file.allow=always"]).args(args).output().unwrap();
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).into_owned()
}

fn init(dir: &Path) {
    fs::create_dir_all(dir).unwrap();
    git(dir, &["init", "-q", "-b", "main"]);
    for (key, value) in [("user.name", "t"), ("user.email", "t@t.invalid"), ("commit.gpgsign", "false"), ("core.autocrlf", "false")] {
        git(dir, &["config", key, value]);
    }
}

fn write(dir: &Path, path: &str, text: &str) {
    let path = dir.join(path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn commit(dir: &Path) {
    git(dir, &["add", "-A"]);
    git(dir, &["commit", "-q", "--allow-empty", "-m", "c"]);
}

impl Repo {
    fn new(name: &str, files: &[(&str, &str)]) -> Repo {
        let root = std::env::temp_dir().join(format!("iketerm-content-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let (work, data) = (root.join("work"), root.join("data"));
        fs::create_dir_all(&data).unwrap();
        init(&work);
        for (path, text) in files {
            write(&work, path, text);
        }
        commit(&work);
        Repo { root, work, data }
    }

    fn read(&self) -> Result<Content, String> {
        read(&self.data, self.work.to_str().unwrap())
    }

    fn stamp(&self) -> String {
        self.read().unwrap().stamp
    }

    /// `change` makes the stamp another one, and neither `git add` nor `git commit` of it changes it again (AC19).
    fn holds(&self, what: &str, change: impl FnOnce(&Path)) {
        let before = self.stamp();
        change(&self.work);
        let changed = self.stamp();
        assert_ne!(changed, before, "{what}: not seen");
        git(&self.work, &["add", "-A"]);
        assert_eq!(self.stamp(), changed, "{what}: after git add");
        git(&self.work, &["commit", "-q", "-m", what]);
        assert_eq!(self.stamp(), changed, "{what}: after git commit");
    }
}

/// Every file under `dir` with its bytes.
fn files(dir: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    let mut all = BTreeMap::new();
    let mut folders = vec![dir.to_path_buf()];
    while let Some(folder) = folders.pop() {
        for entry in fs::read_dir(folder).unwrap().flatten() {
            if entry.file_type().unwrap().is_dir() {
                folders.push(entry.path());
            } else {
                all.insert(entry.path(), fs::read(entry.path()).unwrap_or_default());
            }
        }
    }
    all
}

#[test]
fn every_change_of_content_is_seen_and_survives_add_and_commit() {
    let repo = Repo::new("changes", &[("a.txt", "one\r\ntwo\r\n"), ("gone", "x"), ("was-file", "x"), ("was-folder/in", "x"), ("kept", "x")]);
    // the index holds CRLF, and only then is git told to convert
    git(&repo.work, &["config", "core.autocrlf", "true"]);
    repo.holds("a file the index holds with CRLF", |w| write(w, "a.txt", "one\r\nthree\r\n"));
    repo.holds("a new file with CRLF", |w| write(w, "sub/new.txt", "a\r\nb\r\n"));
    repo.holds("a deleted file", |w| fs::remove_file(w.join("gone")).unwrap());
    repo.holds("a file that became a folder", |w| {
        fs::remove_file(w.join("was-file")).unwrap();
        write(w, "was-file/in", "y");
    });
    repo.holds("a folder that became a file", |w| {
        fs::remove_dir_all(w.join("was-folder")).unwrap();
        write(w, "was-folder", "y");
    });
    repo.holds("a renamed file", |w| {
        git(w, &["mv", "kept", "moved"]);
    });
    #[cfg(unix)]
    {
        use std::os::unix::fs::{PermissionsExt, symlink};
        repo.holds("an executable file", |w| fs::set_permissions(w.join("moved"), fs::Permissions::from_mode(0o755)).unwrap());
        repo.holds("a link", |w| symlink("a.txt", w.join("link")).unwrap());
        repo.holds("a link that points nowhere", |w| symlink("/no/such/place", w.join("nowhere")).unwrap());
        repo.holds("a name with a line break", |w| write(w, "two\nlines", "y"));
        repo.holds("a folder that became a link", |w| {
            fs::rename(w.join("sub"), w.join("aside")).unwrap();
            symlink("aside", w.join("sub")).unwrap();
        });
    }
    // what git ignores does not count
    write(&repo.work, ".git/info/exclude", "ignored\n");
    let before = repo.stamp();
    write(&repo.work, "ignored", "y");
    assert_eq!(repo.stamp(), before);
    // a rewrite of the same size, right after the commit that holds the file
    write(&repo.work, "a.txt", "one\r\nTHREE\r\n");
    assert_ne!(repo.stamp(), before);
    // and putting content back gives the stamp it had
    let before = repo.stamp();
    write(&repo.work, "a.txt", "other");
    write(&repo.work, "a.txt", "one\r\nTHREE\r\n");
    assert_eq!(repo.stamp(), before);
}

#[test]
fn a_submodule_counts_as_its_commit_and_a_merge_once_resolved() {
    let repo = Repo::new("sub", &[("a.txt", "base\n")]);
    let lib = repo.root.join("lib");
    init(&lib);
    write(&lib, "l", "one");
    commit(&lib);
    git(&repo.work, &["submodule", "add", "-q", lib.to_str().unwrap(), "dep"]);
    commit(&repo.work);
    let dep = repo.work.join("dep");
    for (key, value) in [("user.name", "t"), ("user.email", "t@t.invalid"), ("commit.gpgsign", "false")] {
        git(&dep, &["config", key, value]);
    }
    repo.holds("a submodule that moved", |_| {
        write(&dep, "l", "two");
        commit(&dep);
    });

    git(&repo.work, &["checkout", "-q", "-b", "other"]);
    write(&repo.work, "a.txt", "theirs\n");
    commit(&repo.work);
    git(&repo.work, &["checkout", "-q", "main"]);
    write(&repo.work, "a.txt", "ours\n");
    commit(&repo.work);
    let merge = Command::new("git").arg("-C").arg(&repo.work).args(["merge", "-q", "other"]).output().unwrap();
    assert!(!merge.status.success(), "a conflict");
    write(&repo.work, "a.txt", "both\n");
    let unmerged = repo.stamp();
    git(&repo.work, &["add", "-A"]);
    assert_eq!(repo.stamp(), unmerged);
    git(&repo.work, &["commit", "-q", "-m", "merged"]);
    assert_eq!(repo.stamp(), unmerged);
}

#[test]
fn measuring_writes_nothing_into_the_repo_and_leaves_nothing_in_the_data_folder() {
    let repo = Repo::new("writes", &[("a", "one"), ("b", "two")]);
    git(&repo.work, &["config", "core.splitIndex", "true"]);
    git(&repo.work, &["update-index", "--split-index"]);
    write(&repo.work, "a", "changed");
    write(&repo.work, "new", "new");
    let before = files(&repo.work.join(".git"));
    let one = repo.stamp();
    assert!(files(&repo.work.join(".git")) == before, "no object, no index, no other file");
    assert_eq!(repo.stamp(), one);
    assert!(files(&repo.data.join("content")).is_empty() && fs::read_dir(repo.data.join("content")).unwrap().next().is_none());
    // also after a command that failed
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(repo.work.join("new"), fs::Permissions::from_mode(0o000)).unwrap();
        let why = repo.read().unwrap_err();
        assert!(why.starts_with(&cannot("", "")) && why.contains("new"), "the folder's fault, not git's: {why}");
        assert!(fs::read_dir(repo.data.join("content")).unwrap().next().is_none());
    }
}

#[test]
fn a_marked_file_is_read_from_disk_and_one_that_is_not_there_is_seen_as_gone() {
    let repo = Repo::new("marked", &[("assumed", "one"), ("skipped/far", "far"), ("here", "x")]);
    let clean = repo.stamp();
    git(&repo.work, &["update-index", "--assume-unchanged", "assumed"]);
    git(&repo.work, &["update-index", "--skip-worktree", "skipped/far"]);
    assert_eq!(repo.stamp(), clean, "a mark changes nothing");
    write(&repo.work, "assumed", "two, and longer");
    assert_ne!(repo.stamp(), clean);
    write(&repo.work, "assumed", "one");
    assert_eq!(repo.stamp(), clean);
    for (file, text) in [("assumed", "one"), ("skipped/far", "far")] {
        fs::remove_file(repo.work.join(file)).unwrap();
        let gone = repo.stamp();
        assert_ne!(gone, clean, "{file}: deleted");
        commit(&repo.work);
        assert_eq!(repo.stamp(), gone, "{file}: after git add and commit");
        write(&repo.work, file, text);
        assert_eq!(repo.stamp(), clean, "{file}: back");
    }
    // nor when `status` names it, for a change staged before the mark
    write(&repo.work, "here", "staged");
    git(&repo.work, &["add", "here"]);
    git(&repo.work, &["update-index", "--skip-worktree", "here"]);
    fs::remove_file(repo.work.join("here")).unwrap();
    let gone = repo.stamp();
    git(&repo.work, &["commit", "-q", "-m", "staged"]);
    assert_eq!(repo.stamp(), gone);
}

#[cfg(unix)]
#[test]
fn a_marked_file_behind_a_folder_that_is_now_a_link_counts_as_not_on_disk() {
    let repo = Repo::new("behind", &[("sub/a", "a"), ("here", "x")]);
    git(&repo.work, &["update-index", "--skip-worktree", "sub/a"]);
    let outside = repo.root.join("outside");
    write(&outside, "a", "one");
    fs::remove_dir_all(repo.work.join("sub")).unwrap();
    std::os::unix::fs::symlink(&outside, repo.work.join("sub")).unwrap();
    let one = repo.stamp();
    write(&outside, "a", "two, and longer");
    assert_eq!(repo.stamp(), one);
    fs::remove_file(outside.join("a")).unwrap();
    assert_eq!(repo.stamp(), one, "what lies behind the link decides nothing");
}

#[cfg(unix)]
#[test]
fn the_walk_to_a_file_ends_at_the_first_link() {
    let repo = Repo::new("walk", &[("y/f", "f")]);
    let top = &repo.work;
    fs::create_dir(top.join("x")).unwrap();
    std::os::unix::fs::symlink("x", top.join("a")).unwrap();
    std::os::unix::fs::symlink("../y", top.join("x/b")).unwrap();
    assert_eq!(link_on_the_way(top, "a/b/f"), Some(top.join("a")));
    assert_eq!(link_on_the_way(top, "x/b/f"), Some(top.join("x/b")));
    assert_eq!((link_on_the_way(top, "y/f"), link_on_the_way(top, "none/deep/f"), link_on_the_way(top, "a")), (None, None, None));
}

#[test]
fn a_name_git_leaves_out_gives_no_stamp() {
    let repo = Repo::new("refused", &[("a", "one")]);
    let refused = |named: &str| {
        let why = repo.read().unwrap_err();
        assert!(why.starts_with("Git ") && why.contains(named), "{named}: {why}");
    };
    write(&repo.work, "x/git~1/f", "x");
    refused("x/git~1/f");
    fs::remove_dir_all(repo.work.join("x")).unwrap();
    #[cfg(unix)]
    {
        write(&repo.work, ".git./x", "x");
        refused(".git./x");
        fs::remove_dir_all(repo.work.join(".git.")).unwrap();
        std::os::unix::fs::symlink("a", repo.work.join(".gitmodules")).unwrap();
        refused(".gitmodules");
        fs::remove_file(repo.work.join(".gitmodules")).unwrap();
        write(&repo.work, "git~1/two\nlines", "x");
        refused("git~1/two\\nlines");
    }
}

/// No LFS filter runs for a stamp: a file under it that git holds as a pointer keeps that id, and of any other the pointer is made here,
/// so the stamp is the same after `git commit`.
#[cfg(unix)]
#[test]
fn a_file_under_the_lfs_filter_is_stamped_as_its_commit_holds_it() {
    use super::lfs::OFF;
    use std::os::unix::fs::PermissionsExt;
    let pointer = |content: &str| {
        let (size, oid) = super::lfs::digest(content.as_bytes(), None).unwrap();
        super::lfs::pointer_of(size, &oid)
    };
    let held = pointer("content a");
    // committed with the filter off: the machine's own takes no part
    let repo = Repo::new("lfs", &[]);
    for (path, text) in [(".gitattributes", "*.bin filter=lfs\npackage.json filter=lfs\n"), ("a.bin", &held), ("package.json", &pointer("{}"))] {
        write(&repo.work, path, text);
    }
    git(&repo.work, &[&OFF[..], &["add", "-A"]].concat());
    git(&repo.work, &[&OFF[..], &["commit", "-q", "-m", "held"]].concat());
    let canary = repo.root.join("ran");
    let program = repo.root.join("bin/git-lfs");
    write(&repo.root, "bin/git-lfs", &format!("#!/bin/sh\necho ran >> '{}'\ncat\n", canary.display()));
    fs::set_permissions(program, fs::Permissions::from_mode(0o755)).unwrap();
    for var in ["clean", "smudge"] {
        git(&repo.work, &["config", &format!("filter.lfs.{var}"), &format!("git-lfs {var} -- %f")]);
    }
    let raw = format!("{}:{}", repo.root.join("bin").display(), std::env::var("PATH").unwrap());
    let env = [("PATH", Path::new(&raw)), ("GIT_CONFIG_NOSYSTEM", Path::new("1")), ("GIT_CONFIG_GLOBAL", Path::new("/dev/null"))];
    let stamp = || read_with(&repo.data, repo.work.to_str().unwrap(), &env).unwrap().stamp;
    // as the filter's `git add` and `git commit` would: the pointer is committed, the content stays on disk
    let commit_as_pointers = |files: &[(&str, &str)]| {
        for (path, content) in files {
            write(&repo.work, path, &pointer(content));
            git(&repo.work, &[&OFF[..], &["add", "--", path]].concat());
            git(&repo.work, &[&OFF[..], &["commit", "-q", "-m", "c"]].concat());
            write(&repo.work, path, content);
        }
    };
    // a pointer on disk, then its content
    let clean = stamp();
    write(&repo.work, "a.bin", "content a");
    write(&repo.work, "package.json", "{}");
    // not one of the changed files either: it would be named as one that decides what a check runs
    assert!(read_with(&repo.data, repo.work.to_str().unwrap(), &env).unwrap().flagged.is_empty());
    assert_eq!(stamp(), clean, "only read as changed");
    write(&repo.work, "a.bin", "content A");
    write(&repo.work, "new.bin", "new content");
    write(&repo.work, "empty.bin", "");
    write(&repo.work, "skipped.bin", &pointer("not fetched"));
    let changed = stamp();
    assert_ne!(changed, clean);
    assert!(!canary.exists(), "the filter ran");
    commit_as_pointers(&[("a.bin", "content A"), ("new.bin", "new content")]);
    git(&repo.work, &[&OFF[..], &["add", "--", "empty.bin", "skipped.bin"]].concat());
    git(&repo.work, &[&OFF[..], &["commit", "-q", "-m", "c"]].concat());
    assert_eq!(stamp(), changed, "after the commit");
    assert!(!canary.exists(), "the filter ran");
}

#[test]
fn a_sparse_checkout_is_measured_and_is_another_content_than_the_whole_one() {
    let repo = Repo::new("sparse", &[("in/a", "a"), ("out/b", "b")]);
    let clean = repo.stamp();
    git(&repo.work, &["sparse-checkout", "set", "in"]);
    assert!(!repo.work.join("out").exists());
    let sparse = repo.stamp();
    assert_ne!(sparse, clean, "other files are on disk");
    commit(&repo.work);
    assert_eq!(repo.stamp(), sparse);
    git(&repo.work, &["sparse-checkout", "disable"]);
    assert_eq!(repo.stamp(), clean);
    git(&repo.work, &["sparse-checkout", "set", "in"]);
    repo.holds("an edit inside it", |w| write(w, "in/a", "changed"));
}

/// The owner's config, which the guard does not judge (in the repo's own, the guard refuses the folder).
#[test]
fn an_owner_who_marks_every_file_the_index_gets_still_has_the_edits_seen() {
    let repo = Repo::new("ignorestat", &[("a", "one")]);
    write(&repo.work, "a", "two, and longer");
    write(&repo.work, "b", "new");
    let config = repo.root.join("gitconfig");
    fs::write(&config, "[core]\n\tignoreStat = true\n").unwrap();
    let read = read_with(&repo.data, repo.work.to_str().unwrap(), &[("GIT_CONFIG_GLOBAL", &config)]).unwrap();
    assert_eq!(read.stamp, repo.stamp());
}

#[test]
fn an_attributes_file_that_is_not_on_disk_still_decides_the_line_ends() {
    let repo = Repo::new("attributes", &[(".gitattributes", "* text\n")]);
    git(&repo.work, &["update-index", "--skip-worktree", ".gitattributes"]);
    fs::remove_file(repo.work.join(".gitattributes")).unwrap();
    repo.holds("a new file under it", |w| write(w, "f", "a\r\nb\r\n"));
}

#[test]
fn no_program_of_the_repos_settings_runs_and_a_folder_the_guard_refuses_says_why() {
    let repo = Repo::new("programs", &[("a", "one")]);
    let canary = repo.root.join("ran");
    let script = format!("#!/bin/sh\necho ran >> '{}'\n", canary.display());
    write(&repo.work, ".git/hooks/post-index-change", &script);
    write(&repo.root, "monitor", &script);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        for program in [repo.work.join(".git/hooks/post-index-change"), repo.root.join("monitor")] {
            fs::set_permissions(program, fs::Permissions::from_mode(0o755)).unwrap();
        }
    }
    write(&repo.work, "a", "two");
    git(&repo.work, &["config", "core.fsmonitor", repo.root.join("monitor").to_str().unwrap()]);
    repo.read().unwrap();
    assert!(!canary.exists(), "a hook or a monitor ran");

    git(&repo.work, &["config", "--unset", "core.fsmonitor"]);
    git(&repo.work, &["config", "filter.x.clean", &format!("sh -c 'echo ran >> \"{}\"; cat'", canary.display())]);
    write(&repo.work, ".gitattributes", "* filter=x\n");
    let why = repo.read().unwrap_err();
    assert!(why.contains("filter.x.clean"), "{why}");
    assert!(!canary.exists(), "a filter ran");
}

#[test]
fn a_folder_that_cannot_be_measured_gives_no_stamp() {
    let repo = Repo::new("cannot", &[("a", "one")]);
    assert!(read(&repo.data, repo.data.to_str().unwrap()).is_err(), "no repo");
    init(&repo.work.join("inside"));
    write(&repo.work, "inside/f", "x");
    let why = repo.read().unwrap_err();
    assert!(why.contains("inside/"), "{why}");
    fs::remove_dir_all(repo.work.join("inside")).unwrap();
    for i in 0..=CHANGED_MAX {
        write(&repo.work, &format!("many/{i}"), "");
    }
    let why = repo.read().unwrap_err();
    assert!(why.contains("5000"), "{why}");
}

#[test]
fn the_files_that_decide_what_a_check_runs_are_named_when_the_work_changed_them() {
    let repo = Repo::new("flagged", &[("package.json", "{}"), ("sub/Makefile", "a:"), ("readme", "x")]);
    let w = &repo.work;
    assert_eq!(repo.read().unwrap().flagged, Vec::<String>::new());
    // with no origin, what is committed is not the work's
    write(w, "package.json", "{ }");
    commit(w);
    assert_eq!(repo.read().unwrap().flagged, Vec::<String>::new());
    git(w, &["update-ref", "refs/remotes/origin/main", "HEAD~1"]);
    git(w, &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
    assert_eq!(repo.read().unwrap().flagged, ["package.json"], "committed since the branch left origin");
    write(w, "sub/Makefile", "b:");
    write(w, "deep/er/Cargo.toml", "");
    write(w, "readme", "y");
    assert_eq!(repo.read().unwrap().flagged, ["deep/er/Cargo.toml", "package.json", "sub/Makefile"]);
    git(w, &["update-index", "--assume-unchanged", "sub/Makefile"]);
    assert!(repo.read().unwrap().flagged.contains(&"sub/Makefile".to_owned()), "marked and changed");
    for i in 0..6 {
        write(w, &format!("{i}/go.mod"), "");
    }
    assert_eq!(repo.read().unwrap().flagged.len(), 5);
}
