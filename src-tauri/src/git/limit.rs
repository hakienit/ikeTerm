//! The time a git command the app starts by itself may take (IKE-498). A read over its time is ended with all it started, and its
//! folder is then left alone for a while, so that a folder that does not answer holds up no other. A timed merge or fetch is never
//! ended: it is waited for, then left running. No merge starts beside it in its folder; a timed fetch of its repo waits its turn,
//! and is not started once the one before it is overdue. A new worktree and a branch rename are waited for however long they
//! take, and what a person pressed has no limit.

use std::cell::Cell;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::{mpsc, Condvar, LazyLock, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use super::guard::{self, Who};
use crate::lang::tr;

struct Limits {
    read: Duration,
    fetch: Duration,
    /// How long a folder that did not answer is left alone.
    again: Duration,
    /// The most a refresh by hand can give a folder's timed reads.
    most: Duration,
    /// An output this long is refused, not cut.
    cap: usize,
}

const LIMITS: Limits = Limits { read: Duration::from_secs(60), fetch: Duration::from_secs(300), again: Duration::from_secs(5 * 60), most: Duration::from_secs(10 * 60), cap: 64 << 20 };

/// "As long as it takes", as a span an `Instant` can be moved by.
const WAITED: Duration = Duration::from_secs(365 * 24 * 3600);

/// What the timed reads of a folder go by.
#[derive(Default)]
struct Folder {
    late_until: Option<Instant>,
    /// When a refresh by hand last got an answer here.
    refreshed: Option<Instant>,
    /// What a refresh by hand saw it need, where that is more than the usual.
    allowed: Duration,
}

static FOLDERS: LazyLock<Mutex<HashMap<PathBuf, Folder>>> = LazyLock::new(Mutex::default);

/// The folders a timed merge, and the repos a timed fetch, is at work in, each with when it is overdue.
static WRITING: LazyLock<Mutex<HashMap<PathBuf, Instant>>> = LazyLock::new(Mutex::default);
/// Told each time one of `WRITING` has ended.
static ENDED: Condvar = Condvar::new();

/// The folders a refresh by hand is reading.
#[cfg(any(feature = "gui", test))]
static REFRESHING: LazyLock<Mutex<std::collections::HashSet<PathBuf>>> = LazyLock::new(Mutex::default);

thread_local! {
    static BY_HAND: Cell<bool> = const { Cell::new(false) };
}

/// How a command ended, and what it printed.
pub(crate) struct Done {
    pub code: Option<i32>,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

impl From<Output> for Done {
    fn from(out: Output) -> Done {
        Done { code: out.status.code(), stdout: out.stdout, stderr: out.stderr }
    }
}

fn lock<T>(held: &Mutex<T>) -> MutexGuard<'_, T> {
    held.lock().unwrap_or_else(|e| e.into_inner())
}

fn late(limit: Duration) -> String {
    let secs = limit.as_secs();
    tr(
        format!("Git không trả lời kịp (quá {secs} giây). Làm mới bằng tay sẽ đợi đến khi xong."),
        format!("Git did not answer in time ({secs} s). A refresh by hand waits as long as it takes."),
    )
}

fn left(wait: Duration) -> String {
    let secs = wait.as_secs();
    tr(format!("Git không trả lời sau {secs} giây. Lệnh đang ghi file nên không bị dừng."), format!("Git did not answer in {secs} s. It writes files, so it is left running."))
}

fn busy() -> String {
    tr("Git vẫn đang ghi ở đây. Đợi lệnh đó xong rồi thử lại.", "Git is still writing here. Try again when that has ended.")
}

/// Whether `dir` did not answer in time and is left alone for now.
pub(super) fn late_in(dir: &Path) -> bool {
    lock(&FOLDERS).get(&folder(dir)).is_some_and(|f| f.late_until.is_some_and(|until| Instant::now() < until))
}

/// For who puts an answer together from several reads and takes a failed one for "there is none": an error where `dir` stopped
/// answering on the way.
#[cfg(any(feature = "gui", test))]
pub(super) fn answered(dir: &Path) -> Result<(), String> {
    if late_in(dir) { Err(late(LIMITS.read)) } else { Ok(()) }
}

/// Runs `read`, the reads of `dir` a person asked for, on this thread: none has a limit, one that is answered ends the leaving
/// alone, and what it took is what the timed reads are given from then on. One at a time for a folder: `None`, at once, while
/// another is reading it.
#[cfg(any(feature = "gui", test))]
pub(super) fn by_hand<T>(dir: &Path, read: impl FnOnce() -> T) -> Option<T> {
    let key = folder(dir);
    if !lock(&REFRESHING).insert(key.clone()) {
        return None;
    }
    let before = BY_HAND.replace(true);
    let out = read();
    BY_HAND.set(before);
    lock(&REFRESHING).remove(&key);
    Some(out)
}

/// Runs `cmd`, which `guard::at` built for `args` in `dir`.
pub(crate) fn output(cmd: Command, dir: &Path, args: &[&str], who: Who) -> Result<Done, String> {
    within(&LIMITS, cmd, dir, args, who)
}

fn within(limits: &Limits, mut cmd: Command, dir: &Path, args: &[&str], who: Who) -> Result<Done, String> {
    let at = guard::word(args);
    let name = at.map(|i| args[i]);
    // waited for however long, and in nobody's way: a worktree half made or a branch half renamed is worse than the wait
    let waits = name == Some("worktree") && args.contains(&"add") || name == Some("branch") && args.iter().any(|a| matches!(*a, "-m" | "-M"));
    let fetches = name == Some("fetch");
    let merges = name.is_some_and(|w| guard::WRITES.contains(&w));
    let merged = merges.then(|| folder(dir));
    // not even a person's merge starts beside a timed one; a person's fetch is git's to sort out
    if let Some(own) = &merged
        && lock(&WRITING).contains_key(own)
    {
        return Err(busy());
    }
    if who != Who::Auto || waits {
        return Ok(cmd.output().map_err(|e| guard::broken(&e.to_string()))?.into());
    }
    if fetches {
        return left_running(limits.fetch, cmd, repo_of(dir), true);
    }
    match merged {
        Some(own) => left_running(limits.read, cmd, own, false),
        None => read(limits, cmd, dir),
    }
}

/// The folder as two ways of writing it share it.
fn folder(dir: &Path) -> PathBuf {
    std::fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf())
}

/// The repo of `dir` as its worktrees share it; the folder itself where that cannot be told.
fn repo_of(dir: &Path) -> PathBuf {
    guard::common_dir(dir).unwrap_or_else(|| folder(dir))
}

/// A command that writes: waited for, and left running past `wait`. It is remembered by `key` until it ends. Behind another of
/// its `key` it is refused, or, where it `queues`, waits its turn: while the one ahead is not overdue, and no longer than `wait`.
fn left_running(wait: Duration, mut cmd: Command, key: PathBuf, queues: bool) -> Result<Done, String> {
    {
        // one end for all the turns it waits, so that those queued behind it do not add up
        let end = Instant::now() + wait;
        let mut writing = lock(&WRITING);
        while let Some(due) = writing.get(&key).copied() {
            let rest = due.min(end).saturating_duration_since(Instant::now());
            if !queues || rest.is_zero() {
                return Err(busy());
            }
            writing = ENDED.wait_timeout(writing, rest).unwrap_or_else(|e| e.into_inner()).0;
        }
        writing.insert(key.clone(), Instant::now() + wait);
    }
    let (tx, rx) = mpsc::channel();
    let ended = key.clone();
    let spawned = std::thread::Builder::new().name("git-writes".into()).spawn(move || {
        let out = cmd.output();
        lock(&WRITING).remove(&ended);
        ENDED.notify_all();
        let _ = tx.send(out);
    });
    if let Err(e) = spawned {
        lock(&WRITING).remove(&key);
        ENDED.notify_all();
        return Err(guard::broken(&e.to_string()).into());
    }
    match rx.recv_timeout(wait) {
        Ok(out) => Ok(out.map_err(|e| guard::broken(&e.to_string()))?.into()),
        Err(_) => Err(left(wait)),
    }
}

/// A read: ended past its time.
fn read(limits: &Limits, mut cmd: Command, dir: &Path) -> Result<Done, String> {
    let (key, by_hand) = (folder(dir), BY_HAND.get());
    let limit = if by_hand {
        WAITED
    } else {
        match lock(&FOLDERS).get(&key) {
            Some(f) if f.late_until.is_some_and(|until| Instant::now() < until) => return Err(late(limits.read)),
            Some(f) => f.allowed.max(limits.read),
            None => limits.read,
        }
    };
    // a read that is ended leaves no lock file behind
    cmd.env("GIT_OPTIONAL_LOCKS", "0");
    let started = Instant::now();
    let got = crate::fetch::run_captured(cmd, None, limit, limits.cap)?;
    if got.late {
        let mut folders = lock(&FOLDERS);
        let f = folders.entry(key).or_default();
        // one that started before a refresh by hand got its answer says nothing about the folder now
        if f.refreshed.is_none_or(|at| at < started) {
            f.late_until = Some(Instant::now() + limits.again);
        }
        return Err(late(limit));
    }
    if got.stdout.len() >= limits.cap {
        return Err(tr("git in ra quá dài để đọc đủ", "git printed too much to be read whole"));
    }
    if by_hand {
        let needs = (started.elapsed() * 2).min(limits.most);
        let mut folders = lock(&FOLDERS);
        let f = folders.entry(key).or_default();
        f.late_until = None;
        f.refreshed = Some(Instant::now());
        if needs > limits.read {
            f.allowed = f.allowed.max(needs);
        }
    }
    Ok(Done { code: got.code, stdout: got.stdout, stderr: got.stderr })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const SHORT: Limits = Limits { read: Duration::from_millis(500), fetch: Duration::from_millis(500), again: Duration::from_secs(600), most: Duration::from_secs(600), cap: 1 << 20 };

    fn folder_of(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("iketerm-limit-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A git that runs `script` in its own shell: git, the shell, and what the shell starts.
    fn sh(dir: &Path, script: &str) -> Command {
        let mut cmd = Command::new("git");
        cmd.arg("-C").arg(dir).arg("-c").arg(format!("alias.x=!{script}")).arg("x");
        cmd
    }

    fn said(got: Result<Done, String>) -> Option<String> {
        got.err()
    }

    fn is_writing(dir: &Path) -> bool {
        lock(&WRITING).contains_key(&folder(dir))
    }

    fn until(what: &str, mut held: impl FnMut() -> bool) {
        let end = Instant::now() + Duration::from_secs(60);
        while !held() {
            assert!(Instant::now() < end, "{what}");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /// Says it has started, then goes on until the test lets it (or a minute, so that a failed test leaves nothing running).
    const HELD: &str = ": > started; n=0; while [ ! -f go ] && [ $n -lt 60 ]; do sleep 1; n=$((n+1)); done";

    /// git in `dir`, with an identity of its own.
    fn run_git(dir: &Path, args: &[&str]) -> String {
        let out = Command::new("git").arg("-C").arg(dir).args(["-c", "user.name=t", "-c", "user.email=t@t.invalid", "-c", "commit.gpgsign=false"]).args(args).output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_owned()
    }

    #[test]
    fn a_read_over_its_time_ends_with_all_it_started_and_its_folder_is_left_alone() {
        let dir = folder_of("late");
        assert_eq!(said(within(&SHORT, sh(&dir, "sleep 4; : > outlived"), &dir, &["status"], Who::Auto)), Some(late(SHORT.read)));
        assert!(late_in(&dir));
        assert_eq!(said(within(&SHORT, sh(&dir, ": > asked"), &dir, &["log"], Who::Auto)), Some(late(SHORT.read)), "answered at once");
        let other = folder_of("late-other");
        assert_eq!(within(&LIMITS, sh(&other, "true"), &other, &["status"], Who::Auto).unwrap().code, Some(0));
        std::thread::sleep(Duration::from_secs(5));
        assert!(!dir.join("outlived").exists(), "what git started went on");
        assert!(!dir.join("asked").exists(), "a folder left alone was asked");
        let _ = (fs::remove_dir_all(&dir), fs::remove_dir_all(&other));
    }

    #[test]
    fn a_timed_fetch_waits_its_turn_and_one_over_its_time_is_left_running() {
        let dir = folder_of("fetch");
        let (main, linked) = (dir.join("main"), dir.join("linked"));
        run_git(&dir, &["init", "-q", "main"]);
        run_git(&main, &["commit", "-q", "--allow-empty", "-m", "a"]);
        run_git(&main, &["worktree", "add", "-q", "--detach", "../linked"]);
        let fetch = |at: &Path, script: &str, who| within(&SHORT, sh(at, script), at, &["fetch"], who);
        let at = main.clone();
        let first = std::thread::spawn(move || within(&SHORT, sh(&at, &format!("{HELD}; : > fetched")), &at, &["fetch"], Who::Auto));
        until("the fetch did not start", || main.join("started").exists());
        // behind one still in time it waits, and gives up when that one is overdue
        assert_eq!(said(fetch(&linked, ": > second", Who::Auto)), Some(busy()));
        assert_eq!(said(first.join().unwrap()), Some(left(SHORT.fetch)));
        // beside an overdue one no timed fetch starts, a person's does
        assert_eq!(said(fetch(&main, ": > second", Who::Auto)), Some(busy()));
        assert_eq!(fetch(&linked, ": > pressed", Who::Press).unwrap().code, Some(0));
        assert!(!late_in(&main), "a slow remote says nothing about the folder");
        assert_eq!(within(&LIMITS, sh(&main, "true"), &main, &["status"], Who::Auto).unwrap().code, Some(0));
        fs::write(main.join("go"), "").unwrap();
        let repo = repo_of(&main);
        until("the fetch was not forgotten", || !lock(&WRITING).contains_key(&repo));
        assert!(main.join("fetched").exists(), "it was ended");
        assert!(linked.join("pressed").exists() && !main.join("second").exists() && !linked.join("second").exists());
        // behind one that ends in time, the next one runs after it
        let _ = (fs::remove_file(main.join("go")), fs::remove_file(main.join("started")));
        let at = main.clone();
        let first = std::thread::spawn(move || within(&LIMITS, sh(&at, HELD), &at, &["fetch"], Who::Auto));
        until("the fetch did not start", || main.join("started").exists());
        let at = linked.clone();
        let next = std::thread::spawn(move || within(&LIMITS, sh(&at, "test -f ../main/go && : > waited"), &at, &["fetch"], Who::Auto));
        std::thread::sleep(Duration::from_millis(500));
        assert!(!next.is_finished(), "it did not wait");
        fs::write(main.join("go"), "").unwrap();
        assert_eq!(first.join().unwrap().unwrap().code, Some(0));
        assert_eq!(next.join().unwrap().unwrap().code, Some(0), "it ran beside the first");
        assert!(linked.join("waited").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_refresh_by_hand_waits_and_the_folder_is_given_that_long_from_then_on() {
        let dir = folder_of("hand");
        assert!(within(&SHORT, sh(&dir, "sleep 4"), &dir, &["status"], Who::Auto).is_err());
        assert_eq!(by_hand(&dir, || within(&SHORT, sh(&dir, "sleep 1"), &dir, &["status"], Who::Auto)).unwrap().unwrap().code, Some(0));
        assert!(!late_in(&dir));
        assert_eq!(within(&SHORT, sh(&dir, "sleep 1"), &dir, &["status"], Who::Auto).unwrap().code, Some(0), "given what it needed");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_output_at_the_cap_is_refused_and_not_cut() {
        let dir = folder_of("cap");
        let small = Limits { read: Duration::from_secs(30), cap: 4, ..SHORT };
        let said = said(within(&small, sh(&dir, "echo longer"), &dir, &["log"], Who::Auto)).unwrap();
        assert!(said.contains("git"), "{said}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn what_a_person_pressed_has_no_limit() {
        let dir = folder_of("asked-for");
        assert_eq!(within(&SHORT, sh(&dir, "sleep 1"), &dir, &["status"], Who::Press).unwrap().code, Some(0));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_automatic_new_worktree_and_a_rename_are_waited_for_however_long_they_take() {
        for (name, args) in [("new-worktree", &["worktree", "add", "-q"][..]), ("rename", &["branch", "-m"][..])] {
            let dir = folder_of(name);
            assert_eq!(within(&SHORT, sh(&dir, "sleep 2; : > made"), &dir, args, Who::Auto).unwrap().code, Some(0), "{name}");
            assert!(dir.join("made").exists() && !late_in(&dir), "{name}");
            let failed = within(&SHORT, sh(&dir, "exit 3"), &dir, args, Who::Auto).unwrap();
            assert_ne!(failed.code, Some(0), "git's own answer is passed on");
            let _ = fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn a_new_worktree_being_made_is_in_nobody_s_way() {
        let dir = folder_of("beside");
        let at = dir.clone();
        let first = std::thread::spawn(move || within(&SHORT, sh(&at, HELD), &at, &["worktree", "add"], Who::Auto));
        until("the first did not start", || dir.join("started").exists());
        for args in [&["worktree", "add"][..], &["merge"][..]] {
            assert_eq!(within(&LIMITS, sh(&dir, "true"), &dir, args, Who::Auto).unwrap().code, Some(0), "{args:?}");
        }
        assert!(!first.is_finished(), "the two ran beside the first");
        fs::write(dir.join("go"), "").unwrap();
        assert_eq!(first.join().unwrap().unwrap().code, Some(0));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_folder_is_refreshed_by_hand_once_at_a_time() {
        let (dir, other) = (folder_of("once"), folder_of("once-other"));
        let got = by_hand(&dir, || {
            assert_eq!(by_hand(&dir, || 1), None, "one is reading it");
            by_hand(&other, || 2)
        });
        assert_eq!(got, Some(Some(2)));
        assert_eq!(by_hand(&dir, || Err::<(), _>("no")), Some(Err("no")), "free again");
        assert_eq!(by_hand(&dir, || 3), Some(3), "free after a failure");
        let _ = (fs::remove_dir_all(&dir), fs::remove_dir_all(&other));
    }

    #[test]
    fn what_a_refresh_by_hand_gives_has_a_top() {
        let dir = folder_of("top");
        let small = Limits { read: Duration::from_millis(100), most: Duration::from_millis(300), ..SHORT };
        by_hand(&dir, || within(&small, sh(&dir, "sleep 1"), &dir, &["status"], Who::Auto)).unwrap().unwrap();
        assert_eq!(lock(&FOLDERS)[&folder(&dir)].allowed, small.most);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_read_older_than_a_refresh_by_hand_does_not_leave_the_folder_alone_again() {
        let dir = folder_of("older");
        let at = dir.clone();
        let old = std::thread::spawn(move || {
            let limits = Limits { read: Duration::from_secs(3), ..SHORT };
            within(&limits, sh(&at, ": > started; sleep 30"), &at, &["status"], Who::Auto).map(drop)
        });
        until("the read did not start", || dir.join("started").exists());
        by_hand(&dir, || within(&SHORT, sh(&dir, "true"), &dir, &["status"], Who::Auto)).unwrap().unwrap();
        assert_eq!(old.join().unwrap(), Err(late(Duration::from_secs(3))));
        assert!(!late_in(&dir));
        let _ = fs::remove_dir_all(&dir);
    }

    /// A folder that stopped answering must not turn a push into one to another remote, nor a commit that was made into a failure.
    #[cfg(feature = "gui")]
    #[test]
    fn a_commit_and_a_push_in_a_folder_left_alone_go_as_they_would() {
        let root = folder_of("push");
        let work = root.join("work");
        for bare in ["origin.git", "fork.git"] {
            run_git(&root, &["init", "-q", "--bare", "-b", "main", bare]);
        }
        run_git(&root, &["init", "-q", "-b", "main", "work"]);
        for (key, value) in [("user.name", "t"), ("user.email", "t@t.invalid"), ("commit.gpgsign", "false")] {
            run_git(&work, &["config", key, value]);
        }
        run_git(&work, &["remote", "add", "origin", "../origin.git"]);
        run_git(&work, &["remote", "add", "fork", "../fork.git"]);
        run_git(&work, &["commit", "-q", "--allow-empty", "-m", "a"]);
        run_git(&work, &["push", "-q", "-u", "fork", "main"]);
        let path = work.to_str().unwrap();
        fs::write(work.join("a.txt"), "a").unwrap();
        run_git(&work, &["add", "a.txt"]);
        lock(&FOLDERS).entry(folder(&work)).or_default().late_until = Some(Instant::now() + SHORT.again);
        let hash = crate::git::commit::commit(path, "b").unwrap();
        assert_eq!(hash, run_git(&work, &["rev-parse", "--short", "HEAD"]));
        crate::git::commit::push(path).unwrap();
        assert_eq!(run_git(&root.join("fork.git"), &["rev-parse", "--short", "main"]), hash);
        assert_eq!(run_git(&root.join("origin.git"), &["branch"]), "", "it went to another remote");
        assert_eq!(run_git(&work, &["config", "branch.main.remote"]), "fork");
        assert_eq!(answered(&work), Err(late(LIMITS.read)));
        let _ = fs::remove_dir_all(&root);
    }

    /// The base of a new worktree is not guessed where git did not answer.
    #[cfg(feature = "gui")]
    #[test]
    fn the_base_of_a_new_worktree_in_a_folder_left_alone_is_an_error() {
        let dir = folder_of("base");
        run_git(&dir, &["init", "-q", "-b", "main"]);
        run_git(&dir, &["commit", "-q", "--allow-empty", "-m", "a"]);
        let base = || crate::git::worktrees::latest_base(dir.to_str().unwrap(), "main", Who::Auto);
        assert_eq!(base(), Ok("main".to_owned()));
        lock(&FOLDERS).entry(folder(&dir)).or_default().late_until = Some(Instant::now() + SHORT.again);
        assert_eq!(base(), Err(late(LIMITS.read)));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_merge_over_its_time_is_left_running_and_no_second_one_starts_beside_it() {
        let dir = folder_of("merge");
        run_git(&dir, &["init", "-q"]);
        assert_eq!(said(within(&SHORT, sh(&dir, "sleep 3; : > merged"), &dir, &["merge", "--ff-only"], Who::Auto)), Some(left(SHORT.read)));
        for (word, who) in [("merge", Who::Auto), ("pull", Who::Press)] {
            assert_eq!(said(within(&SHORT, sh(&dir, ": > second"), &dir, &[word], who)), Some(busy()), "{word}");
        }
        // left running is not "did not answer": a refresh would not help, and the row does not offer one
        assert!(!late_in(&dir));
        #[cfg(feature = "gui")]
        {
            let path = dir.to_str().unwrap().to_owned();
            assert!(!crate::git::worktree_status(vec![path.clone()])[&path].late);
        }
        let end = Instant::now() + Duration::from_secs(60);
        while is_writing(&dir) {
            assert!(Instant::now() < end, "the merge was not forgotten");
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(dir.join("merged").exists(), "it was ended");
        assert!(!dir.join("second").exists());
        assert_eq!(within(&LIMITS, sh(&dir, "true"), &dir, &["merge"], Who::Auto).unwrap().code, Some(0));
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(feature = "gui")]
    #[test]
    fn a_row_whose_git_did_not_answer_stays_and_says_so_until_a_refresh_by_hand() {
        let dir = folder_of("row");
        assert!(Command::new("git").arg("-C").arg(&dir).args(["init", "-q"]).status().unwrap().success());
        let path = dir.to_str().unwrap().to_owned();
        let row = || crate::git::worktree_status(vec![path.clone()]).remove(&path).expect("the row stays");
        let sent = || serde_json::to_value(row()).unwrap().get("late").cloned();
        lock(&FOLDERS).entry(folder(&dir)).or_default().late_until = Some(Instant::now() + SHORT.again);
        assert_eq!((row().refused, sent()), (Some(late(LIMITS.read)), Some(true.into())));
        assert_eq!(crate::git::worktree_changes(path.clone()).err(), Some(late(LIMITS.read)));
        let refresh = || tauri::async_runtime::block_on(crate::git::git_refresh(path.clone()));
        assert_eq!(by_hand(&dir, refresh), Some(Ok(false)), "one is reading it already");
        assert_eq!(refresh(), Ok(true));
        assert_eq!((row().refused, row().changed, sent()), (None, Some(0), None));
        fs::remove_dir_all(dir.join(".git")).unwrap();
        assert!(refresh().is_err(), "a folder that cannot be read is a failure");
        let _ = fs::remove_dir_all(&dir);
    }
}
