//! The compare with the pointer, and the reads of the app that use it. No git-lfs is needed: the index gets the pointer by hand.

use super::*;
use crate::git::{press, worktree_changes, worktree_diffstat, worktree_status, DiffStat, HANDED};
use std::fs;
use std::process::Command;

/// A repo whose `*.bin` files are held as pointers, with the settings of the LFS filter.
struct Repo {
    root: PathBuf,
    work: PathBuf,
}

impl Drop for Repo {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let out = Command::new("git").arg("-C").arg(dir).args(OFF).args(args).output().map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(if out.status.success() { &out.stdout } else { &out.stderr }).into_owned();
    if out.status.success() { Ok(text) } else { Err(text) }
}

fn pointer_to(content: &str) -> String {
    let (size, oid) = digest(content.as_bytes(), None).unwrap();
    pointer_of(size, &oid)
}

impl Repo {
    fn new(name: &str, files: &[(&str, &str)]) -> Repo {
        let root = std::env::temp_dir().join(format!("iketerm-lfs-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let repo = Repo { work: root.join("work"), root };
        fs::create_dir_all(&repo.work).unwrap();
        for args in [&["init", "-q", "-b", "main"][..], &["config", "user.name", "t"], &["config", "user.email", "t@t.invalid"], &["config", "commit.gpgsign", "false"], &["config", "core.autocrlf", "false"]] {
            git(&repo.work, args).unwrap();
        }
        fs::write(repo.work.join(".gitattributes"), "*.bin filter=lfs\n").unwrap();
        fs::write(repo.work.join("a.txt"), "one\n").unwrap();
        repo.index(files);
        git(&repo.work, &["add", ".gitattributes", "a.txt"]).unwrap();
        git(&repo.work, &["commit", "-q", "-m", "c"]).unwrap();
        git(&repo.work, &["config", "filter.lfs.clean", "git-lfs clean -- %f"]).unwrap();
        git(&repo.work, &["config", "filter.lfs.smudge", "git-lfs smudge -- %f"]).unwrap();
        repo
    }

    /// The pointer of each content goes into the index, as `git add` with the filter would put it, and the content stays on disk.
    fn index(&self, files: &[(&str, &str)]) {
        for (path, content) in files {
            fs::write(self.work.join(path), pointer_to(content)).unwrap();
        }
        let paths: Vec<&str> = files.iter().map(|(path, _)| *path).collect();
        if !paths.is_empty() {
            git(&self.work, &[&["add", "--"][..], &paths].concat()).unwrap();
        }
        for (path, content) in files {
            fs::write(self.work.join(path), content).unwrap();
        }
    }

    fn path(&self) -> String {
        self.work.to_str().unwrap().to_owned()
    }

    fn rows(&self) -> Vec<(String, char, bool, bool)> {
        worktree_changes(self.path()).unwrap().into_iter().map(|c| (c.path, c.status, c.staged, c.unstaged)).collect()
    }

    fn counts(&self) -> (Option<u32>, DiffStat) {
        let path = self.path();
        (worktree_status(vec![path.clone()])[&path].changed, worktree_diffstat(path.clone(), vec![path.clone()]).remove(&path).unwrap())
    }

    /// What git was asked in this repo.
    fn handed(&self) -> Vec<Vec<String>> {
        let name = self.root.file_name().unwrap().to_string_lossy().into_owned();
        HANDED.lock().unwrap_or_else(|e| e.into_inner()).iter().filter(|(dir, _)| dir.to_string_lossy().contains(&name)).map(|(_, args)| args.clone()).collect()
    }
}

fn row(path: &str, status: char, staged: bool, unstaged: bool) -> (String, char, bool, bool) {
    (path.to_owned(), status, staged, unstaged)
}

fn stat(files: u32, added: u32, removed: u32) -> DiffStat {
    DiffStat { files, added, removed }
}

fn off(args: &[String]) -> bool {
    args.iter().any(|a| a == "filter.lfs.clean=")
}

#[test]
fn a_file_that_is_what_git_holds_is_not_listed_and_one_that_changed_is() {
    let repo = Repo::new("rows", &[("a.bin", "content a"), ("b.bin", "content b"), ("c.bin", "content c")]);
    assert_eq!(repo.rows(), []);
    assert_eq!(repo.counts(), (Some(0), stat(0, 0, 0)));
    // one byte, at the same size
    fs::write(repo.work.join("a.bin"), "content A").unwrap();
    assert_eq!(repo.rows(), [row("a.bin", 'M', false, true)]);
    assert_eq!(repo.counts(), (Some(1), stat(1, 0, 0)));
    // staged, and then only touched: what is staged stays, and nothing else of it
    repo.index(&[("b.bin", "content of another size")]);
    assert_eq!(repo.rows(), [row("a.bin", 'M', false, true), row("b.bin", 'M', true, false)]);
    // a new file under the filter is one file and no lines; lines of any other file are counted
    fs::write(repo.work.join("d.bin"), "1\n2\n3\n").unwrap();
    fs::write(repo.work.join("a.txt"), "one\ntwo\n").unwrap();
    assert_eq!(repo.counts(), (Some(4), stat(4, 1, 0)));
    // and by what was asked: every read without the filter
    let handed = repo.handed();
    for word in ["status", "diff", "diff-files", "check-attr", "cat-file"] {
        let asked: Vec<_> = handed.iter().filter(|args| args.iter().any(|a| a == word)).collect();
        assert!(!asked.is_empty() && asked.iter().all(|args| off(args)), "{word}");
    }
    assert!(handed.iter().filter(|args| args.iter().any(|a| a == "diff-files")).all(|args| args.iter().any(|a| a == "--ignore-submodules=dirty")));
    assert!(handed.iter().filter(|args| args.iter().any(|a| a == "--get-regexp")).all(|args| !off(args)));
}

#[test]
fn a_button_keeps_the_filter() {
    let repo = Repo::new("keep", &[("a.bin", "content a")]);
    press(&repo.path(), &["add", "-A"]).unwrap();
    let added: Vec<_> = repo.handed().into_iter().filter(|args| args.iter().any(|a| a == "add")).collect();
    assert!(!added.is_empty() && added.iter().all(|args| !off(args)), "{added:?}");
}

#[test]
fn the_differences_and_blame_of_a_file_under_the_filter_are_one_sentence() {
    let repo = Repo::new("sentence", &[("a.bin", "content a")]);
    // an attribute that names no filter git has
    fs::write(repo.work.join(".gitattributes"), "*.bin filter=lfs\n*.txt filter=none\n").unwrap();
    fs::write(repo.work.join("a.bin"), "content AB").unwrap();
    fs::write(repo.work.join("new.bin"), "new").unwrap();
    fs::write(repo.work.join("a.txt"), "two\n").unwrap();
    let path = repo.path();
    let diff = |file: &str, untracked, side| crate::git::file_diff(path.clone(), file.into(), untracked, false, side);
    for side in [None, Some(false)] {
        let said = diff("a.bin", false, side).unwrap_err();
        assert!(said.contains("Git LFS") && said.contains(": 9 byte") && said.contains(": 10 byte"), "{said}");
    }
    let said = crate::git::git_blame(path.clone(), "a.bin".into()).unwrap_err();
    assert!(said.contains(": 9 byte"), "{said}");
    let said = diff("new.bin", true, None).unwrap_err();
    assert!(said.contains("filter") && !said.contains("byte"), "{said}");
    // what is staged is read from git alone
    diff("a.bin", false, Some(true)).unwrap();
    assert!(diff("a.txt", false, Some(false)).unwrap().contains("+two"));
    crate::git::git_blame(path, "a.txt".into()).unwrap();
    let read: Vec<_> = repo.handed().into_iter().filter(|args| args.iter().any(|a| a == "--no-color" || a == "blame")).collect();
    assert!(read.len() == 3 && read.iter().all(|args| off(args)), "{read:?}");
}

#[test]
fn hundreds_of_new_files_are_none_changed_and_one_byte_is_one() {
    let names: Vec<(String, String)> = (0..500).map(|i| (format!("{i:03}.bin"), format!("content {i:03}"))).collect();
    let files: Vec<(&str, &str)> = names.iter().map(|(p, c)| (p.as_str(), c.as_str())).collect();
    let repo = Repo::new("many", &files);
    assert_eq!(repo.rows(), []);
    fs::write(repo.work.join("250.bin"), "content 25O").unwrap();
    assert_eq!(repo.rows(), [row("250.bin", 'M', false, true)]);
}

#[test]
fn a_staged_rename_is_one_change() {
    let repo = Repo::new("rename", &[]);
    git(&repo.work, &["mv", "a.txt", "e.txt"]).unwrap();
    assert_eq!(repo.counts().0, Some(1));
}

/// Sets the time of `path`, past the age an answer is kept at.
#[cfg(unix)]
fn aged(path: &Path, at: SystemTime) {
    fs::File::options().write(true).open(path).unwrap().set_modified(at).unwrap();
}

#[cfg(unix)]
#[test]
fn a_kept_answer_is_not_taken_for_other_bytes_with_the_old_time() {
    let repo = Repo::new("kept", &[("a.bin", "content a")]);
    let (file, then) = (repo.work.join("a.bin"), SystemTime::now() - Duration::from_secs(3600));
    aged(&file, then);
    assert_eq!(repo.rows(), []);
    assert!(kept().keys().any(|path| path.ends_with("a.bin") && path.to_string_lossy().contains("iketerm-lfs-kept-")), "no answer was kept");
    fs::write(&file, "content A").unwrap();
    aged(&file, then);
    assert_eq!(repo.rows(), [row("a.bin", 'M', false, true)]);
}

#[cfg(unix)]
#[test]
fn files_past_what_one_read_hashes_are_reached_by_the_next_ones() {
    let repo = Repo::new("limit", &[("a.bin", "content a"), ("b.bin", "content b"), ("c.bin", "content c")]);
    for name in ["a.bin", "b.bin", "c.bin"] {
        aged(&repo.work.join(name), SystemTime::now() - Duration::from_secs(3600));
    }
    let run = |args: &[&str], input: Option<String>| {
        let mut cmd = Command::new("git");
        cmd.arg("-C").arg(&repo.work).args(OFF).args(args);
        let out = crate::fetch::run_capped_to(cmd, input, Duration::from_secs(60), 1 << 20)?;
        hardened::ok_within("git", out, 1 << 20)
    };
    let poll = || {
        let mut limit = Limit { bytes: 1, first: true, until: None };
        held(&run, &repo.work, &["a.bin", "b.bin", "c.bin"], Some("lfs"), &mut limit, true).unwrap().len()
    };
    assert_eq!([poll(), poll(), poll(), poll()], [1, 2, 3, 3]);
}

#[test]
fn a_git_that_fails_is_an_error_and_not_a_file_held() {
    let fails = |_: &[&str], _: Option<String>| Err("no".to_owned());
    let mut limit = Limit { bytes: 1, first: true, until: None };
    assert_eq!(held(&fails, Path::new("."), &["a.bin"], None, &mut limit, false), Err("no".to_owned()));
    let oid = "0".repeat(64);
    assert_eq!(pointer(&pointer_of(7, &oid)), Some((7, oid.as_str())));
    assert_eq!(pointer(&format!("{}more\n", pointer_of(7, &oid))), None);
}

/// How often git was asked, by command word, since `from`.
fn asked(repo: &Repo, from: usize) -> Vec<String> {
    let words = ["status", "rev-parse", "diff-files", "check-attr", "cat-file", "config"];
    repo.handed()[from..].iter().filter_map(|args| args.iter().find(|a| words.contains(&a.as_str())).cloned()).collect()
}

#[test]
fn a_poll_of_changed_files_without_the_filter_is_one_git() {
    let repo = Repo::new("cost", &[]);
    fs::write(repo.work.join("a.txt"), "one\ntwo\n").unwrap();
    let poll = || {
        let from = repo.handed().len();
        assert_eq!(worktree_status(vec![repo.path()])[&repo.path()].changed, Some(1));
        asked(&repo, from)
    };
    assert_eq!(poll(), ["status", "config", "rev-parse", "check-attr"]);
    assert_eq!(poll(), ["status"]);
    // a file that was not asked about yet is, and one under the filter is at every poll
    repo.index(&[("a.bin", "content a")]);
    fs::write(repo.work.join("a.bin"), "content A").unwrap();
    let from = repo.handed().len();
    assert_eq!(repo.rows(), [row("a.bin", 'A', true, true), row("a.txt", 'M', false, true)]);
    assert_eq!(asked(&repo, from), ["status", "check-attr", "diff-files", "check-attr", "cat-file", "cat-file"]);
    let from = repo.handed().len();
    assert_eq!(repo.rows().len(), 2);
    assert_eq!(asked(&repo, from).iter().filter(|word| *word == "check-attr").count(), 2);
}

#[test]
fn a_file_no_answer_is_kept_for_is_hashed_after_the_others() {
    let repo = Repo::new("last", &[("a.bin", "content a"), ("b.bin", "content b")]);
    let run = |args: &[&str], input: Option<String>| {
        let cmd = crate::git::guard::at(&repo.work, args, crate::git::Who::Auto)?;
        crate::git::hardened::ok_within("git", crate::fetch::run_capped_to(cmd, input, Duration::from_secs(60), 1 << 20)?, 1 << 20)
    };
    // written a minute ago, and written "tomorrow", which counts as just now: its bytes are what one call may hash
    let touch = |file: &str, at| fs::File::options().write(true).open(repo.work.join(file)).unwrap().set_modified(at).unwrap();
    let now = std::time::SystemTime::now();
    touch("a.bin", now + Duration::from_secs(86_400));
    touch("b.bin", now - Duration::from_secs(60));
    let mut limit = Limit { bytes: 9, first: true, until: None };
    let same = held(&run, &repo.work, &["a.bin", "b.bin"], Some("lfs"), &mut limit, true).unwrap();
    assert_eq!(same, HashSet::from(["b.bin".to_owned()]));
}

#[test]
fn a_blob_that_is_not_text_does_not_end_the_compare() {
    let repo = Repo::new("not-text", &[("a.bin", "content a"), ("b.bin", "content b")]);
    fs::write(repo.root.join("raw"), [0xff_u8, 0xfe, 0x00, 0xc3]).unwrap();
    let id = git(&repo.work, &["hash-object", "-w", "../raw"]).unwrap();
    git(&repo.work, &["update-index", "--cacheinfo", &format!("100644,{},a.bin", id.trim())]).unwrap();
    assert_eq!(repo.rows(), [row("a.bin", 'M', true, true)]);
}

#[test]
fn what_the_filter_takes_for_a_pointer() {
    let exact = pointer_to("x");
    let kept = [exact.replace('\n', "\r\n"), exact.replace("git-lfs.github", "hawser.github"), exact.trim_end().to_owned(), format!("{exact}\n"), exact.replace("oid ", "ext-0-a sha256:b\noid "), exact.clone()];
    let converted = [format!("{exact}more\n"), exact.replace("oid ", "more\noid "), exact.split("size").next().unwrap().to_owned(), format!("{HEAD}more\n"), String::new()];
    for (texts, yes) in [(&kept[..], true), (&converted[..], false)] {
        for text in texts {
            assert_eq!(is_pointer(text.as_bytes(), text.len() as u64), yes, "{text:?}");
        }
    }
    assert!(!is_pointer(exact.as_bytes(), 1024));
}

#[test]
fn a_timed_fast_forward_stays_behind_where_a_filter_would_matter() {
    // what the new commit changes, whether the folder has dropped the filter without staging that, and whether the branch moves
    for (name, file, dropped, moves) in [
        ("text", "a.txt", false, true),
        ("filtered", "a.bin", false, false),
        ("attributes", "sub/.gitattributes", false, false),
        ("letters", "sub/.GitAttributes", false, false),
        ("dropped", "a.bin", true, false),
    ] {
        let origin = Repo::new(&format!("forward-{name}"), &[("a.bin", "content a")]);
        // the remote of the clone is a folder
        crate::git::guard::local_remotes(&origin.root);
        let primary = origin.root.join("primary");
        git(&origin.root, &["clone", "-q", "work", "primary"]).unwrap();
        git(&primary, &["config", "filter.lfs.clean", "git-lfs clean -- %f"]).unwrap();
        let head = |dir: &Path| git(dir, &["rev-parse", "HEAD"]).unwrap();
        let was = head(&primary);
        if file == "a.bin" {
            origin.index(&[("a.bin", "content b")]);
        } else {
            fs::create_dir_all(origin.work.join("sub")).unwrap();
            fs::write(origin.work.join(file), "*.md text\n").unwrap();
            git(&origin.work, &["add", file]).unwrap();
        }
        git(&origin.work, &["commit", "-q", "-m", "more"]).unwrap();
        let new = head(&origin.work);
        if dropped {
            fs::write(primary.join(".gitattributes"), "").unwrap();
        }
        tauri::async_runtime::block_on(crate::git::branch_sync(vec![(primary.to_str().unwrap().to_owned(), "main".into())])).unwrap();
        assert_eq!(head(&primary) == new, moves, "{name}: the timer of the branches");
        git(&primary, &["reset", "-q", "--hard", was.trim()]).unwrap();
        if dropped {
            fs::write(primary.join(".gitattributes"), "").unwrap();
        }
        crate::primary::sync(&primary).unwrap();
        assert_eq!(head(&primary) == new, moves, "{name}: the timer of the primary");
        let merges: Vec<_> = origin.handed().into_iter().filter(|args| args.iter().any(|a| a == "merge")).collect();
        assert!(merges.len() == if moves { 2 } else { 0 } && merges.iter().all(|args| off(args)), "{name}: {merges:?}");
    }
}

#[test]
fn a_path_counts_under_any_driver_the_config_names() {
    let drivers = ["lfs".to_owned(), "other".to_owned()];
    for (driver, counts) in [("lfs", true), ("other", true), ("set", false), ("none", false)] {
        assert_eq!(named(vec![("a", driver.to_owned())], &drivers).is_some(), counts, "{driver}");
    }
}

#[test]
fn a_timed_fast_forward_with_nothing_to_bring_is_one_git() {
    let repo = Repo::new("idle", &[]);
    assert!(crate::git::timed_fast_forward(&repo.path(), "HEAD").unwrap().is_none());
    let handed = repo.handed();
    assert!(handed.iter().all(|args| !args.iter().any(|a| a == "merge" || a == "diff" || a == "check-attr")), "{handed:?}");
    assert_eq!(handed.iter().filter(|args| args.iter().any(|a| a == "rev-parse")).count(), 1);
}
