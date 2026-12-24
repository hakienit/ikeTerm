//! Git for the app: every command runs `git -C <path>` with repo config that could run a program turned off.

use std::process::Command;

use crate::pty::login_path;
use crate::lang::tr;

// The host (no `gui`) uses the runner, `diff` and `review` only: what reads a task's folder for a pull request (IKE-199).
#[cfg(feature = "gui")]
mod branches;
#[cfg(feature = "gui")]
mod checks;
#[cfg(feature = "gui")]
mod commit;
mod diff;
pub mod hardened;
#[cfg(feature = "gui")]
mod history;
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

/// Runs `git -C path args…` and returns stdout without trailing whitespace. A failure returns git's own message.
fn git(path: &str, args: &[&str]) -> Result<String, String> {
    // Only the end is trimmed: `status --porcelain` lines start with a significant space.
    git_bytes(path, args).map(|out| String::from_utf8_lossy(&out).trim_end().to_owned())
}

/// Repo config cannot make a poll run a program: `core.fsmonitor` may name a hook command. Diffs also pass
/// `--no-ext-diff --no-textconv`, so `diff.external` and textconv drivers do not run either. A submodule's change is shown in the short
/// form and no signature is checked, whatever the git config says.
/// ponytail: also turns off git's built-in fsmonitor, so `git status` is slower on very large repos.
const SAFE: [&str; 6] = ["-c", "core.fsmonitor=false", "-c", "diff.submodule=short", "-c", "log.showSignature=false"];

/// `args` with `--ignore-submodules=dirty` right after `status` or `diff`: a submodule is compared by its commit only (a moved one is still
/// listed), and no git is run inside it.
pub(crate) fn ignore_dirty<'a>(args: &[&'a str]) -> Vec<&'a str> {
    let mut all = args.to_vec();
    let mut i = 0;
    while let Some(&arg) = all.get(i) {
        match arg {
            "-c" | "-C" => i += 2,
            _ if arg.starts_with('-') => i += 1,
            _ => {
                if matches!(arg, "status" | "diff") {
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

/// A `git` command of the app in `dir`, the one way it starts git: the fixed `-c` set, `ignore_dirty`, no variable that steers git (the
/// owner's ssh and askpass stay), and no prompt nobody sees.
pub(crate) fn command(dir: &std::path::Path, args: &[&str]) -> Command {
    let mut cmd = Command::new("git");
    crate::platform::hide_window(&mut cmd);
    for (name, _) in std::env::vars_os() {
        if hardened::steers_the_app(&name.to_string_lossy()) {
            cmd.env_remove(&name);
        }
    }
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    let all: Vec<&str> = SAFE.into_iter().chain(ignore_dirty(args)).collect();
    #[cfg(test)]
    HANDED.lock().unwrap_or_else(|e| e.into_inner()).push((dir.to_path_buf(), all.iter().map(|a| a.to_string()).collect()));
    cmd.arg("-C").arg(dir).args(all);
    cmd
}

/// The `-c` settings of a command a timer runs: hooks come from the host's empty folder, no submodule is gone into and no automatic
/// maintenance starts. `Err` when that folder cannot be had: the command is then not run.
#[cfg(feature = "gui")]
pub(crate) fn timed_pin(data: &std::path::Path) -> Result<Vec<String>, String> {
    let hooks = format!("core.hooksPath={}", hardened::hooks_dir(data)?.display());
    Ok([&hooks, "submodule.recurse=false", "gc.auto=0", "maintenance.auto=false"].into_iter().flat_map(|c| ["-c".to_string(), c.to_string()]).collect())
}

/// `timed_pin` when the page says a command is automatic, else nothing.
#[cfg(feature = "gui")]
pub(crate) fn auto_pin(auto: Option<bool>, data: &std::path::Path) -> Result<Vec<String>, String> {
    if auto == Some(true) { timed_pin(data) } else { Ok(vec![]) }
}

/// `args` under `pin` (`timed_pin`; empty for a command the owner pressed, which changes nothing). A timer's `fetch` also says it goes into
/// no submodule.
#[cfg(feature = "gui")]
pub(crate) fn pinned<'a>(pin: &'a [String], args: &[&'a str]) -> Vec<&'a str> {
    let mut all: Vec<&str> = pin.iter().map(String::as_str).chain(args.iter().copied()).collect();
    // the command only: a branch or a folder may be named `fetch`
    if !pin.is_empty() && args.first() == Some(&"fetch") {
        all.insert(pin.len() + 1, "--no-recurse-submodules");
    }
    all
}

/// Like `git`, but stdout comes back untouched. A patch needs its trailing whitespace and non-UTF-8 bytes.
fn git_bytes(path: &str, args: &[&str]) -> Result<Vec<u8>, String> {
    git_bytes_env(path, args, &[])
}

/// Like `git`, with extra environment variables: a rebase is steered through `GIT_SEQUENCE_EDITOR` and `GIT_EDITOR`.
fn git_env(path: &str, args: &[&str], env: &[(&str, &str)]) -> Result<String, String> {
    git_bytes_env(path, args, env).map(|out| String::from_utf8_lossy(&out).trim_end().to_owned())
}

fn git_bytes_env(path: &str, args: &[&str], env: &[(&str, &str)]) -> Result<Vec<u8>, String> {
    let mut cmd = command(std::path::Path::new(path), args);
    // the caller's own after `command` took the ones that steer git
    cmd.envs(env.iter().copied());
    if let Some(p) = login_path() {
        cmd.env("PATH", p);
    }
    let out = cmd.output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_owned();
        return Err(if err.is_empty() { tr(format!("git {} lỗi", args.join(" ")), format!("git {} failed", args.join(" "))) } else { err });
    }
    Ok(out.stdout)
}
