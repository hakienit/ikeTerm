//! Keeps a repo's primary worktree as it is and up to date, as Orca does. A Claude tab in the primary gets a PreToolUse
//! hook (ikeTerm's own binary, run as `iketerm --keep-primary-hook <worktree root> <primary>`) that refuses a Bash
//! command moving the primary's branch (switch, checkout of a branch, rebase, reset to a commit) and tells Claude to do
//! that work in a new worktree. `primary_sync` fast-forwards a clean primary to its upstream.
use std::path::{Path, PathBuf};


use crate::git::guard::{self, Who};
use crate::git::limit;
use crate::lang::tr;

pub const FLAG: &str = "--keep-primary-hook";

/// git's trimmed output. The error is the guard's sentence, or empty when git itself failed.
fn git_out(dir: &Path, args: &[&str]) -> Result<String, String> {
    let out = limit::output(guard::at(dir, args, Who::Auto)?, dir, args, Who::Auto)?;
    if out.code == Some(0) { Ok(String::from_utf8_lossy(&out.stdout).trim().to_owned()) } else { Err(String::new()) }
}

/// Whether `dir` is in the worktree `primary`. Told without git, so that settings that keep git from starting there do not lift the hook;
/// when it cannot be told, yes.
fn in_primary(dir: &Path, primary: &Path) -> bool {
    guard::same_worktree(dir, primary).unwrap_or(true)
}

/// The arguments that add the hook to a `claude` command started in `cwd`, when `cwd` is the primary worktree:
/// `primary` as the sidebar marks it, or the repo's main worktree when it marks none (or the marked one is gone).
pub fn claude_args(cwd: Option<&str>, primary: Option<&str>, root: &Path) -> Vec<String> {
    let Some(cwd) = cwd.map(Path::new) else { return vec![] };
    let Some(primary) = primary.and_then(|p| PathBuf::from(p).canonicalize().ok()).or_else(|| guard::main_worktree(cwd)) else { return vec![] };
    if !in_primary(cwd, &primary) {
        return vec![];
    }
    let Ok(exe) = std::env::current_exe() else { return vec![] };
    let command = format!("\"{}\" {FLAG} \"{}\" \"{}\"", exe.display(), root.display(), primary.display());
    let settings = serde_json::json!({ "hooks": { "PreToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": command }] }] } });
    vec!["--settings".into(), settings.to_string()]
}

/// The words of one shell command line, split into the commands it chains (`&&`, `||`, `;`, `|`, new lines). Quotes
/// keep spaces; anything subtler (substitutions, variables) is taken as plain words.
fn commands(line: &str) -> Vec<Vec<String>> {
    let (mut all, mut cmd, mut word) = (vec![], vec![], String::new());
    let mut quote: Option<char> = None;
    let mut chars = line.chars().peekable();
    let end_word = |cmd: &mut Vec<String>, word: &mut String| {
        if !word.is_empty() {
            cmd.push(std::mem::take(word));
        }
    };
    while let Some(c) = chars.next() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (Some(_), c) => word.push(c),
            (None, '\'' | '"') => quote = Some(c),
            (None, ' ' | '\t') => end_word(&mut cmd, &mut word),
            (None, ';' | '\n' | '|' | '&') => {
                if matches!(chars.peek(), Some('|' | '&')) {
                    chars.next();
                }
                end_word(&mut cmd, &mut word);
                if !cmd.is_empty() {
                    all.push(std::mem::take(&mut cmd));
                }
            }
            (None, c) => word.push(c),
        }
    }
    end_word(&mut cmd, &mut word);
    if !cmd.is_empty() {
        all.push(cmd);
    }
    all
}

/// The command in `line`, run in `cwd`, that would move the branch of the worktree `primary`, or None. `cd` and
/// `git -C` are followed, so a command meant for another worktree passes.
pub fn moves_primary(line: &str, cwd: &Path, primary: &Path) -> Option<String> {
    let mut dir = cwd.to_path_buf();
    for words in commands(line) {
        let mut w: Vec<&str> = words.iter().map(String::as_str).collect();
        // wrappers that run the rest as a command: `rtk git …`, `rtk proxy git …`, `env A=1 git …`, `command git …`
        while let Some(first) = w.first() {
            match *first {
                "rtk" | "proxy" | "command" | "exec" | "env" | "nohup" | "time" => w.remove(0),
                a if a.contains('=') && !a.starts_with('-') => w.remove(0),
                _ => break,
            };
        }
        match w.as_slice() {
            ["cd", to, ..] => dir = dir.join(to.replace('~', &std::env::var("HOME").unwrap_or_default())),
            ["gh", "pr", "checkout", ..] if in_primary(&dir, primary) => return Some(words.join(" ")),
            ["git", rest @ ..] => {
                // global options before the subcommand: `-C dir` moves, `-c k=v` and the rest are skipped
                let (mut at, mut here) = (0, dir.clone());
                while let Some(a) = rest.get(at).filter(|a| a.starts_with('-')) {
                    if *a == "-C" {
                        here = here.join(rest.get(at + 1).copied().unwrap_or("."));
                        at += 2;
                    } else if *a == "-c" {
                        at += 2;
                    } else {
                        at += 1;
                    }
                }
                let (Some(sub), args) = (rest.get(at), rest.get(at + 1..).unwrap_or(&[])) else { continue };
                let help = args.iter().any(|a| matches!(*a, "-h" | "--help"));
                let moves = !help
                    && match *sub {
                        "switch" => true,
                        "checkout" => checkout_moves(args, &here),
                        // a rebase that is already running may still be finished or undone
                        "rebase" => !args.iter().any(|a| matches!(*a, "--abort" | "--continue" | "--skip" | "--quit")),
                        "reset" => reset_moves(args, &here),
                        _ => false,
                    };
                if moves && in_primary(&here, primary) {
                    return Some(words.join(" "));
                }
            }
            _ => {}
        }
    }
    None
}

/// A single name in `args` (no `--`, no path after it) that is a commit in `dir`.
fn one_commit(args: &[&str], dir: &Path) -> bool {
    if args.contains(&"--") {
        return false;
    }
    match args.iter().filter(|a| !a.starts_with('-')).collect::<Vec<_>>().as_slice() {
        // a name the guard does not let git look up counts as a commit
        [one] => git_out(dir, &["rev-parse", "--verify", "--quiet", &format!("{one}^{{commit}}")]).map_or_else(|why| !why.is_empty(), |_| true),
        _ => false,
    }
}

/// `git checkout` with `args` moves HEAD (rather than restoring files): a new branch, `-`, or a single commit name.
fn checkout_moves(args: &[&str], dir: &Path) -> bool {
    !args.contains(&"--") && (args.iter().any(|a| matches!(*a, "-b" | "-B" | "--orphan" | "--detach" | "-")) || one_commit(args, dir))
}

/// `git reset` with `args` moves the branch: to a commit other than HEAD's. `git reset`, `git reset --hard` (which only
/// drops edits) and `git reset <paths>` leave the branch where it is.
fn reset_moves(args: &[&str], dir: &Path) -> bool {
    if args.contains(&"--") {
        return false;
    }
    let commit = |r: &str| git_out(dir, &["rev-parse", "--verify", "--quiet", &format!("{r}^{{commit}}")]);
    match args.iter().filter(|a| !a.starts_with('-')).collect::<Vec<_>>().as_slice() {
        [one] => match (commit(one), commit("HEAD")) {
            // the guard does not let git look: the branch may move
            (Err(why), _) | (_, Err(why)) if !why.is_empty() => true,
            (Ok(to), head) => Some(to) != head.ok(),
            _ => false,
        },
        _ => false,
    }
}

/// The hook itself: reads Claude Code's PreToolUse payload from stdin. Exit 2 refuses the command, and Claude reads
/// the reason from stderr; 0 lets it run.
pub fn hook(root: Option<&str>, primary: Option<&str>) -> i32 {
    use std::io::Read;
    guard::start_app();
    let mut payload = String::new();
    if std::io::stdin().read_to_string(&mut payload).is_err() {
        return 0;
    }
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&payload) else { return 0 };
    let (Some(line), Some(cwd)) = (v["tool_input"]["command"].as_str(), v["cwd"].as_str()) else { return 0 };
    let cwd = Path::new(cwd);
    let Some(primary) = primary.map(PathBuf::from).or_else(|| guard::main_worktree(cwd)) else { return 0 };
    let Some(what) = moves_primary(line, cwd, &primary) else { return 0 };
    let name = guard::main_worktree(&primary).and_then(|m| m.file_name().map(|n| n.to_string_lossy().into_owned())).unwrap_or_default();
    let root = root.map(PathBuf::from).unwrap_or_default().join(&name);
    eprintln!(
        "ikeTerm: `{what}` would move the branch of {}, the primary worktree, which ikeTerm keeps as it is and up to date. \
         Do this work in a new worktree instead: use the EnterWorktree tool if you have it, or run \
         `git worktree add {}/<name> -b <branch>` and work in that folder. Do not switch, rebase or reset the branch here.",
        primary.display(),
        root.display()
    );
    2
}

/// What `primary_sync` did.
#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Synced {
    branch: String,
    /// Commits it moved forward; 0 when it was up to date or left alone.
    pulled: u32,
}

/// Fetches the primary worktree's upstream and fast-forwards to it, only when nothing can be lost: no edits to tracked
/// files, no commits of its own, no rebase or merge running (`merge --ff-only` refuses the rest).
/// A timer's call.
#[tauri::command]
pub async fn primary_sync(path: String) -> Result<Synced, String> {
    crate::git::off_workers(move || sync(Path::new(&path))).await
}

/// The remote of an upstream `<remote>/<branch>`; `None` when the remote is not a plain name.
fn remote_of(upstream: &str) -> Option<&str> {
    upstream.split('/').next().filter(|r| !r.starts_with('-'))
}

pub(crate) fn sync(dir: &Path) -> Result<Synced, String> {
    // what the guard refused is the answer; `failed` names the step when git itself did not do it
    let git = |args: &[&str], failed: &str| git_out(dir, args).map_err(|why| if why.is_empty() { failed.to_owned() } else { why });
    let branch = git(&["symbolic-ref", "--short", "-q", "HEAD"], "detached")?;
    let upstream = git(&["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], "no upstream")?;
    if !crate::git::listed(&dir.to_string_lossy(), "-uno")?.is_empty() {
        return Ok(Synced { branch, pulled: 0 });
    }
    let remote = remote_of(&upstream).ok_or_else(|| tr("Tên remote không hợp lệ", "The remote's name is not valid"))?;
    git(&["fetch", "-q", "--", remote], "fetch failed")?;
    let counts = git(&["rev-list", "--left-right", "--count", "HEAD...@{u}"], "rev-list")?;
    let (ahead, behind) = counts.split_once('\t').map(|(a, b)| (a.parse::<u32>().unwrap_or(1), b.parse::<u32>().unwrap_or(0))).unwrap_or((1, 0));
    if ahead > 0 || behind == 0 {
        return Ok(Synced { branch, pulled: 0 });
    }
    // left out where it would need a filter: the branch stays behind, for the owner to pull
    let Some(merge) = crate::git::timed_fast_forward(&dir.to_string_lossy(), "@{u}")? else { return Ok(Synced { branch, pulled: 0 }) };
    // never ended: over its time it is left running, and the next turn finds the folder busy
    if limit::output(merge, dir, &["merge"], Who::Auto)?.code != Some(0) {
        return Err("merge --ff-only failed".to_owned());
    }
    Ok(Synced { branch, pulled: behind })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::process::Command;

    fn sh(dir: &Path, args: &[&str]) {
        let out = Command::new("git").arg("-C").arg(dir).args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "maintenance.auto=false", "-c", "gc.auto=0"]).args(args).output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    fn repo(name: &str) -> (PathBuf, PathBuf) {
        let dir = std::env::temp_dir().join(format!("iketerm-primary-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let main = dir.join("repo");
        fs::create_dir_all(&main).unwrap();
        sh(&main, &["init", "-q", "-b", "main"]);
        fs::write(main.join("a.txt"), "a").unwrap();
        sh(&main, &["add", "a.txt"]);
        sh(&main, &["commit", "-qm", "a"]);
        (dir, main)
    }

    /// A file under the LFS filter that only reads as changed, its content on disk and a pointer in the index, is no edit.
    #[test]
    fn a_file_that_is_what_git_holds_does_not_keep_a_primary_from_syncing() {
        use crate::git::lfs::OFF;
        use sha2::{Digest, Sha256};
        let (dir, upstream) = repo("lfs");
        crate::git::guard::local_remotes(&dir);
        let pointer = format!("version https://git-lfs.github.com/spec/v1\noid sha256:{:x}\nsize 7\n", Sha256::digest(b"content"));
        fs::write(upstream.join(".gitattributes"), "*.bin filter=lfs\n").unwrap();
        fs::write(upstream.join("a.bin"), pointer).unwrap();
        sh(&upstream, &[&OFF[..], &["add", ".gitattributes", "a.bin"]].concat());
        sh(&upstream, &[&OFF[..], &["commit", "-qm", "bin"]].concat());
        let primary = dir.join("primary");
        sh(&dir, &[&OFF[..], &["clone", "-q", upstream.to_str().unwrap(), "primary"]].concat());
        sh(&primary, &["config", "filter.lfs.clean", "git-lfs clean -- %f"]);
        fs::write(primary.join("a.bin"), "content").unwrap();
        fs::write(upstream.join("b.txt"), "b").unwrap();
        sh(&upstream, &[&OFF[..], &["add", "b.txt"]].concat());
        sh(&upstream, &[&OFF[..], &["commit", "-qm", "b"]].concat());
        assert_eq!(sync(&primary).unwrap().pulled, 1);
        assert!(primary.join("b.txt").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_remote_that_is_not_a_plain_name_is_refused() {
        assert_eq!(remote_of("origin/feat/x"), Some("origin"));
        assert_eq!(remote_of("-x/main"), None);
    }

    #[test]
    fn splits_a_line_into_its_commands() {
        assert_eq!(commands("cd a && git switch -c 'x y'; ls | wc"), vec![vec!["cd", "a"], vec!["git", "switch", "-c", "x y"], vec!["ls"], vec!["wc"]]);
    }

    #[test]
    fn refuses_moving_the_primary_only() {
        let (dir, main) = repo("hook");
        sh(&main, &["branch", "dev"]);
        sh(&main, &["commit", "-q", "--allow-empty", "-m", "b"]);
        sh(&main, &["worktree", "add", "-q", "../wt", "-b", "feat"]);
        let wt = dir.join("wt");
        for line in [
            "git checkout -b feat2",
            "git switch dev",
            "git switch -c x",
            "git checkout dev",
            "git checkout -",
            "npm test && git checkout -B y",
            "git -C . switch dev",
            "gh pr checkout 12",
            "rtk git checkout -b z",
            "rtk proxy git switch dev",
            "GIT_X=1 git switch dev",
            "git rebase dev",
            "git pull --rebase && git rebase -i HEAD~1",
            "git reset --hard dev",
            "git reset --soft HEAD~1",
        ] {
            assert!(moves_primary(line, &main, &main).is_some(), "{line} refused in the primary");
        }
        for line in [
            "git checkout -- a.txt",
            "git checkout a.txt",
            "git checkout .",
            "git checkout dev -- a.txt",
            "git status",
            "git worktree add ../w2 -b w2",
            "git switch --help",
            "echo git switch dev",
            "git rebase --abort",
            "git reset",
            "git reset a.txt",
            "git reset -- a.txt",
            "git reset --hard",
            "git reset --hard HEAD",
            "git pull --ff-only",
        ] {
            assert_eq!(moves_primary(line, &main, &main), None, "{line} passes in the primary");
        }
        // another worktree may move, from itself or reached by cd or -C
        assert_eq!(moves_primary("git switch -c z", &wt, &main), None);
        assert_eq!(moves_primary("cd ../wt && git checkout -b z2", &main, &main), None);
        assert_eq!(moves_primary("git -C ../wt switch -c z3", &main, &main), None);
        // a worktree the sidebar marks primary is kept instead of the main one
        assert!(moves_primary("git switch -c z4", &wt, &wt).is_some());
        assert_eq!(moves_primary("git switch -c z5", &main, &wt), None);
        // the hook goes on a Claude tab in the primary only
        let root = Path::new("/r");
        assert!(claude_args(main.to_str(), None, root).first().is_some_and(|a| a == "--settings"));
        assert!(claude_args(wt.to_str(), None, root).is_empty());
        assert!(claude_args(wt.to_str(), wt.to_str(), root).first().is_some_and(|a| a == "--settings"));
        assert!(claude_args(main.to_str(), wt.to_str(), root).is_empty());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_repo_the_guard_refuses_keeps_the_hook_on_its_primary_and_leaves_its_worktrees_free() {
        let (dir, main) = repo("refused");
        sh(&main, &["branch", "dev"]);
        sh(&main, &["worktree", "add", "-q", "../wt", "-b", "feat"]);
        let wt = dir.join("wt");
        // an include that is no file the check can read, so no git is started in the repo or in its worktrees
        sh(&main, &["config", "include.path", "refs"]);
        for at in [&main, &wt] {
            assert!(guard::at(at, &["rev-parse", "HEAD"], Who::Press).is_err(), "{at:?}");
        }
        for line in ["git switch dev", "git checkout dev", "git checkout -b x", "git reset --hard dev", "git rebase dev", "gh pr checkout 1"] {
            assert!(moves_primary(line, &main, &main).is_some(), "{line} refused in the primary");
            assert_eq!(moves_primary(line, &wt, &main), None, "{line} passes in another worktree");
        }
        assert_eq!(moves_primary("git -C ../wt switch dev", &main, &main), None);
        assert_eq!(moves_primary("git status", &main, &main), None);
        let root = Path::new("/r");
        assert!(!claude_args(main.to_str(), None, root).is_empty() && claude_args(wt.to_str(), None, root).is_empty());
        // where the folders cannot be compared, the hook stays
        fs::write(wt.join(".git"), "x").unwrap();
        assert!(moves_primary("git switch dev", &wt, &main).is_some());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn sync_fast_forwards_a_clean_primary_only() {
        let (dir, upstream) = repo("sync");
        crate::git::guard::local_remotes(&dir);
        let primary = dir.join("primary");
        sh(&dir, &["clone", "-q", upstream.to_str().unwrap(), "primary"]);
        let commit = |n: &str| {
            fs::write(upstream.join(n), n).unwrap();
            sh(&upstream, &["add", n]);
            sh(&upstream, &["commit", "-qm", n]);
        };
        let primary_sync = |p: &Path| sync(p);
        commit("b.txt");
        commit("c.txt");
        assert_eq!(primary_sync(&primary).unwrap(), Synced { branch: "main".into(), pulled: 2 });
        assert!(primary.join("c.txt").exists());
        assert_eq!(primary_sync(&primary).unwrap().pulled, 0, "up to date");
        // an edit to a tracked file: left alone
        commit("d.txt");
        fs::write(primary.join("a.txt"), "edited").unwrap();
        assert_eq!(primary_sync(&primary).unwrap().pulled, 0);
        assert!(!primary.join("d.txt").exists());
        // a commit of its own: left alone (it would need a merge)
        sh(&primary, &["commit", "-qam", "own"]);
        assert_eq!(primary_sync(&primary).unwrap().pulled, 0);
        assert!(!primary.join("d.txt").exists());
        fs::remove_dir_all(&dir).unwrap();
    }
}
