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

/// The main worktree of the repo `path` is in (the folder its common `.git` dir sits in), canonical: a linked worktree's runs find the
/// repo's own notes (IKE-242). A submodule keeps its git dir inside its parent's `.git`: it is its own top folder. `None` outside a repo.
pub fn main_worktree(path: &str) -> Option<String> {
    let common = std::path::PathBuf::from(git(path, &["rev-parse", "--path-format=absolute", "--git-common-dir"]).ok()?);
    let root = if common.file_name()? == ".git" { common.parent()?.to_path_buf() } else { git(path, &["rev-parse", "--show-toplevel"]).ok()?.into() };
    let root = root.canonicalize().ok()?;
    let root = root.to_string_lossy();
    // Windows writes a canonical path with the verbatim prefix; the folder is shown to the user as they know it
    Some(root.strip_prefix(r"\\?\").unwrap_or(&root).to_string())
}

/// Repo config cannot make a poll run a program: `core.fsmonitor` may name a hook command. Diffs also pass
/// `--no-ext-diff --no-textconv`, so `diff.external` and textconv drivers do not run either.
/// ponytail: also turns off git's built-in fsmonitor, so `git status` is slower on very large repos.
const SAFE: [&str; 2] = ["-c", "core.fsmonitor=false"];

/// Like `git`, but stdout comes back untouched. A patch needs its trailing whitespace and non-UTF-8 bytes.
fn git_bytes(path: &str, args: &[&str]) -> Result<Vec<u8>, String> {
    git_bytes_env(path, args, &[])
}

/// Like `git`, with extra environment variables: a rebase is steered through `GIT_SEQUENCE_EDITOR` and `GIT_EDITOR`.
fn git_env(path: &str, args: &[&str], env: &[(&str, &str)]) -> Result<String, String> {
    git_bytes_env(path, args, env).map(|out| String::from_utf8_lossy(&out).trim_end().to_owned())
}

fn git_bytes_env(path: &str, args: &[&str], env: &[(&str, &str)]) -> Result<Vec<u8>, String> {
    let mut cmd = Command::new("git");
    cmd.envs(env.iter().copied());
    crate::platform::hide_window(&mut cmd);
    cmd.args(["-C", path]).args(SAFE).args(args);
    if let Some(p) = login_path() {
        cmd.env("PATH", p);
    }
    // A push that needs a password fails at once instead of waiting for a prompt nobody sees.
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    let out = cmd.output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_owned();
        return Err(if err.is_empty() { tr(format!("git {} lỗi", args.join(" ")), format!("git {} failed", args.join(" "))) } else { err });
    }
    Ok(out.stdout)
}
