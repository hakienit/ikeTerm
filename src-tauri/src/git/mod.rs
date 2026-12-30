//! Git for the app: every command runs `git -C <path>` with repo config that could run a program turned off.

use std::process::Command;

use self::guard::Who;

use crate::lang::tr;

// The host (no `gui`) uses the runner, `diff` and `review` only: what reads a task's folder for a pull request (IKE-199).
#[cfg(feature = "gui")]
mod branches;
#[cfg(feature = "gui")]
mod checks;
#[cfg(feature = "gui")]
mod commit;
/// The content stamp of a check (IKE-412).
pub(crate) mod content;
mod diff;
pub(crate) mod guard;
#[cfg(test)]
mod guard_scan_tests;
pub mod hardened;
pub(crate) mod lfs;
#[cfg(feature = "gui")]
mod history;
pub(crate) mod limit;
#[cfg(feature = "gui")]
mod rebase;
pub mod review;
#[cfg(feature = "gui")]
mod stash;
#[cfg(feature = "gui")]
mod worktrees;
#[cfg(all(test, feature = "gui"))]
mod repo_tests;
#[cfg(all(test, feature = "gui"))]
mod tests;
#[cfg(all(test, feature = "gui"))]
mod real_tests;

#[cfg(feature = "gui")]
pub use branches::*;
#[cfg(feature = "gui")]
pub use checks::*;
#[cfg(feature = "gui")]
pub use commit::*;
pub use diff::*;
#[cfg(feature = "gui")]
pub use history::*;
#[cfg(feature = "gui")]
pub use rebase::*;
#[cfg(feature = "gui")]
pub use stash::*;
#[cfg(feature = "gui")]
pub use worktrees::*;

/// Runs `work` off the runtime's workers: a command that may wait long for git, or for a remote, holds none of them while it does.
#[cfg(feature = "gui")]
pub(crate) async fn off_workers<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())?
}

/// Runs `git -C path args…` and returns stdout without trailing whitespace. A failure returns git's own message.
fn git(path: &str, args: &[&str]) -> Result<String, String> {
    git_as(path, args, Who::Auto)
}

/// `git` for one command of a button the owner pressed (`guard::Who`). Written at each such call.
#[cfg(feature = "gui")]
fn press(path: &str, args: &[&str]) -> Result<String, String> {
    git_as(path, args, Who::Press)
}

fn git_as(path: &str, args: &[&str], who: Who) -> Result<String, String> {
    // Only the end is trimmed: `status --porcelain` lines start with a significant space.
    git_bytes_as(path, args, &[], who).map(|out| String::from_utf8_lossy(&out).trim_end().to_owned())
}

/// Repo config cannot make a poll run a program: `core.fsmonitor` may name a hook command. Diffs also pass
/// `--no-ext-diff --no-textconv`, so `diff.external` and textconv drivers do not run either. A submodule's change is shown in the short
/// form and no signature is checked, whatever the git config says.
/// ponytail: also turns off git's built-in fsmonitor, so `git status` is slower on very large repos.
const SAFE: [&str; 6] = ["-c", "core.fsmonitor=false", "-c", "diff.submodule=short", "-c", "log.showSignature=false"];

/// `args` with `--ignore-submodules=dirty` right after `status`, `diff` or `diff-files`: a submodule is compared by its commit only (a moved one is still
/// listed), and no git is run inside it.
pub(crate) fn ignore_dirty<'a>(args: &[&'a str]) -> Vec<&'a str> {
    let mut all = args.to_vec();
    let mut i = 0;
    while let Some(&arg) = all.get(i) {
        match arg {
            "-c" | "-C" => i += 2,
            _ if arg.starts_with('-') => i += 1,
            _ => {
                if matches!(arg, "status" | "diff" | "diff-files") {
                    all.insert(i + 1, "--ignore-submodules=dirty");
                }
                break;
            }
        }
    }
    all
}

/// What the tests read back: the folder and the arguments of every command of the app's git.
#[cfg(test)]
pub(crate) static HANDED: std::sync::Mutex<Vec<(std::path::PathBuf, Vec<String>)>> = std::sync::Mutex::new(Vec::new());

/// A `git` command of the app in `dir`, built for `guard::at`, the one way the app starts git: the fixed `-c` set, `ignore_dirty`, no variable that steers git (the
/// owner's ssh and askpass stay), and no prompt nobody sees.
fn command(dir: &std::path::Path, args: &[&str]) -> Command {
    let mut cmd = Command::new("git");
    crate::platform::hide_window(&mut cmd);
    for (name, _) in std::env::vars_os() {
        if hardened::steers_the_app(&name.to_string_lossy()) {
            cmd.env_remove(&name);
        }
    }
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    // no relative entry and none inside the folder: git runs a filter by its name (`git-lfs`), from the folder
    if let Some(path) = hardened::clean_path_var(dir) {
        cmd.env("PATH", path);
    }
    let all: Vec<&str> = SAFE.into_iter().chain(ignore_dirty(args)).collect();
    #[cfg(test)]
    HANDED.lock().unwrap_or_else(|e| e.into_inner()).push((dir.to_path_buf(), all.iter().map(|a| a.to_string()).collect()));
    cmd.arg("-C").arg(dir).args(all);
    cmd
}

/// The `-c` settings of a command a timer runs: `core.hooksPath` names a file of the host's own, so it has no hooks, no submodule is gone into and no automatic
/// maintenance starts. `Err` when that file cannot be had: the command is then not run.
pub(crate) fn timed_pin(data: &std::path::Path) -> Result<Vec<String>, String> {
    let hooks = format!("core.hooksPath={}", hardened::no_hooks_file(data)?.display());
    Ok([&hooks, "submodule.recurse=false", "gc.auto=0", "maintenance.auto=false"].into_iter().flat_map(|c| ["-c".to_string(), c.to_string()]).collect())
}

/// `args` under `pin` (`timed_pin`; empty for a command the owner pressed, which changes nothing). A timer's `fetch` also says it goes into
/// no submodule.
pub(crate) fn pinned<'a>(pin: &'a [String], args: &[&'a str]) -> Vec<&'a str> {
    let mut all: Vec<&str> = pin.iter().map(String::as_str).chain(args.iter().copied()).collect();
    // the command only: a branch or a folder may be named `fetch`
    if !pin.is_empty() && args.first() == Some(&"fetch") {
        all.insert(pin.len() + 1, "--no-recurse-submodules");
    }
    all
}

/// Whether git says yes to a question. `Err`: it was not asked (the guard's sentence), or git does not work here. The page gets that
/// sentence, and not the caller's own about a name or a base.
#[cfg(feature = "gui")]
fn answers(path: &str, args: &[&str], who: Who) -> Result<bool, String> {
    let dir = std::path::Path::new(path);
    let out = limit::output(guard::at(dir, args, who)?, dir, args, who)?;
    match out.code {
        Some(0) => Ok(true),
        // git's own ways of saying no. With words it may still be one (a warning about the config), or a git that does not work: a Mac
        // whose command line tools are broken answers 1 too, and fails this plain question as well
        Some(1) if out.stderr.is_empty() || git_as(path, &["rev-parse", "--git-dir"], who).is_ok() => Ok(false),
        // a no of git's only where git can work: with settings it cannot read, its reason is passed on
        Some(128 | 129) => git_as(path, &["rev-parse", "--git-dir"], who).map(|_| false),
        code => Err(guard::said(code, &String::from_utf8_lossy(&out.stderr)).into()),
    }
}

/// Like `git`, but stdout comes back untouched. A patch needs its trailing whitespace and non-UTF-8 bytes.
fn git_bytes(path: &str, args: &[&str]) -> Result<Vec<u8>, String> {
    git_bytes_as(path, args, &[], Who::Auto)
}

/// `press` with extra environment variables: a rebase is steered through `GIT_SEQUENCE_EDITOR` and `GIT_EDITOR`.
#[cfg(feature = "gui")]
fn press_env(path: &str, args: &[&str], env: &[(&str, &str)]) -> Result<String, String> {
    git_bytes_as(path, args, env, Who::Press).map(|out| String::from_utf8_lossy(&out).trim_end().to_owned())
}

fn git_bytes_as(path: &str, args: &[&str], env: &[(&str, &str)], who: Who) -> Result<Vec<u8>, String> {
    let dir = std::path::Path::new(path);
    let mut cmd = guard::at(dir, args, who)?;
    // the caller's own after the ones that steer git are taken off
    cmd.envs(env.iter().copied());
    run(cmd, dir, args, who)
}

/// The command `guard::at` built for `args` in `dir`, run: its stdout, or why there is none.
fn run(cmd: Command, dir: &std::path::Path, args: &[&str], who: Who) -> Result<Vec<u8>, String> {
    let out = limit::output(cmd, dir, args, who)?;
    if out.code != Some(0) {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_owned();
        // a partial clone that may not fetch by itself: git's words would not say why
        if who == Who::Auto
            && let Some(why) = guard::missing(dir)
        {
            return Err(why);
        }
        return Err(if err.is_empty() { tr(format!("git {} lỗi", args.join(" ")), format!("git {} failed", args.join(" "))) } else { err });
    }
    Ok(out.stdout)
}
