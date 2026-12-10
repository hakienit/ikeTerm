//! The host's own git, gh and glab in a folder an agent run could have written (IKE-273, docs/h2b-gated-push-spec.md sections 8.4 to 8.6).
//! The push gate and the Desktop's "Tạo PR" both go through here, and so does the review the Desktop reads.
//!
//! - The folder's own config (scopes `local` and `worktree`) is read first, from outside the repo and with no includes (git reads a repo's
//!   config with its includes as it starts, so an include of a pipe would hold any git run inside it), and must set only the keys of
//!   `ALLOWED`. Then git runs there.
//! - Every git command has hooks off (an empty folder of the host's own), a fixed `-c` set and a time limit; `git`, `gh` and `glab` are run by
//!   absolute path from a PATH with no relative entry and none inside the folder, in an environment cleaned of what steers git.
//! - What comes back is redacted (`redact`): a remote's `user:token@` and a token in a query never reach a gate, an event or the log.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use crate::fetch::{run_capped, ExecOutput};
use crate::lang::tr;

/// The keys the folder's own config may set, besides `blame.*`, `branch.<name>.*` but `pushremote`, and a remote's `url`, `fetch` and the
/// forges' `*-resolved*` marks (see `allowed`). Any other key refuses the push (and the review): `core.worktree` would make the host commit
/// and push files outside the folder; `include.path`, `credential.*`, `url.*`, `filter.*`, `core.sshcommand`, a remote's `pushurl`,
/// `receivepack`, `uploadpack`, `proxy`, `vcs`, `promisor`, `mirror` or `push`, `extensions.partialclone` would each run a program or move the
/// login or the push. `core.hookspath` is set by the host on every command over the folder's own. The knob for false refusals
/// (docs/h2b-gated-push-spec.md section 10).
pub const ALLOWED: &[&str] = &[
    "core.repositoryformatversion", "core.filemode", "core.bare", "core.logallrefupdates", "core.ignorecase", "core.precomposeunicode", "core.symlinks",
    "core.hookspath", "user.name", "user.email", "user.username", "extensions.worktreeconfig", "extensions.refstorage", "extensions.objectformat",
];

/// The paths a CI system runs (a folder ends in `/`, `*` is any name without a folder). A push that changes one is approved at the Desktop
/// only. For the review to adjust.
/// ponytail: by path only; a file a GitLab `include:` (or a CI config of another file) pulls in from elsewhere is not marked CI (a known limit)
pub const CI_PATHS: &[&str] = &[
    ".github/workflows/", ".github/actions/", ".gitlab-ci.yml", ".gitlab/ci/", ".circleci/", "azure-pipelines*.yml", ".azure-pipelines/", "Jenkinsfile",
    ".buildkite/", ".drone.yml", ".travis.yml", "bitbucket-pipelines.yml",
];

/// Where the host keeps its empty hooks folder, in its data folder (a fenced run cannot write there).
pub const NO_HOOKS: &str = "no-hooks";

/// Each git read has this long; a commit, a push and `gh` have their own.
pub const READ_SECS: u64 = 30;

/// Whether a path of the repo is one a CI system runs. Case is ignored: a folder on macOS or Windows may write it either way.
pub fn is_ci(path: &str) -> bool {
    let p = path.to_ascii_lowercase();
    CI_PATHS.iter().any(|c| {
        let c = c.to_ascii_lowercase();
        if c.ends_with('/') {
            p.starts_with(&c)
        } else if let Some((a, b)) = c.split_once('*') {
            p.len() >= a.len() + b.len() && p.starts_with(a) && p.ends_with(b) && !p.contains('/')
        } else {
            p == c
        }
    })
}

/// Whether the folder's config may set `key` (lowercase but the subsection, as `git config --name-only` lists it).
fn allowed(key: &str) -> bool {
    if ALLOWED.contains(&key) || key.starts_with("blame.") {
        return true;
    }
    let sub = |s: &str| key.strip_prefix(s).and_then(|r| r.rsplit_once('.'));
    if let Some((_, k)) = sub("branch.") {
        return k != "pushremote";
    }
    // a remote named like an address would take that address over in `ls-remote` and `push`: a plain name only
    if let Some((name, k)) = sub("remote.") {
        return !name.is_empty()
            && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
            && matches!(k, "url" | "fetch" | "gh-resolved" | "glab-resolved-head" | "glab-resolved-base");
    }
    false
}

/// The query parameters whose values are tokens.
const SECRET_PARAMS: &[&str] = &["access_token", "private_token", "oauth_token", "token"];

/// `text` with the userinfo of every `scheme://userinfo@host` taken out (percent-encoded too) and the values of the token parameters of a
/// query replaced by `***`. `git@host:path` stays as it is.
pub fn redact(text: &str) -> String {
    let stop = |c: char| c.is_whitespace() || matches!(c, '/' | '?' | '#' | '\'' | '"' | '<' | '>' | '`' | ')' | ']');
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(i) = rest.find("://") {
        let (head, tail) = rest.split_at(i + 3);
        out.push_str(head);
        let end = tail.find(stop).unwrap_or(tail.len());
        let authority = &tail[..end];
        out.push_str(authority.rfind('@').map_or(authority, |at| &authority[at + 1..]));
        rest = &tail[end..];
    }
    out.push_str(rest);
    redact_query(&out)
}

fn redact_query(text: &str) -> String {
    let lower = text.to_ascii_lowercase();
    let b = lower.as_bytes();
    let (mut out, mut last, mut i) = (String::with_capacity(text.len()), 0, 0);
    while i < b.len() {
        if matches!(b[i], b'?' | b'&')
            && let Some(k) = SECRET_PARAMS.iter().find(|k| lower[i + 1..].starts_with(*k) && lower[i + 1 + k.len()..].starts_with('='))
        {
            let start = i + 1 + k.len() + 1;
            let end = lower[start..].find(|c: char| c == '&' || c == '#' || c.is_whitespace() || matches!(c, '\'' | '"' | '<' | '>')).map_or(lower.len(), |e| start + e);
            out.push_str(&text[last..start]);
            out.push_str("***");
            (last, i) = (end, end);
            continue;
        }
        i += 1;
    }
    out.push_str(&text[last..]);
    out
}

/// A push address the host uses: `https://`, `ssh://` or `user@host:path`. Never an option, another transport or a local path.
pub fn remote_ok(url: &str) -> bool {
    if url.starts_with('-') || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    if let Some(rest) = url.strip_prefix("https://").or_else(|| url.strip_prefix("ssh://")) {
        return host_of(url).is_some() && rest.contains('/');
    }
    let plain = |s: &str, extra: &[char]| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') || extra.contains(&c));
    match url.split_once(':') {
        Some((who, path)) if !url.contains("://") => who.split_once('@').is_some_and(|(u, h)| plain(u, &[]) && plain(h, &[])) && !path.is_empty() && !path.starts_with('-'),
        _ => false,
    }
}

/// The host of an address, lower case: after the scheme and any `user@`, before a port or the path.
pub fn host_of(url: &str) -> Option<String> {
    let host = match url.split_once("://") {
        Some((_, rest)) => {
            let authority = rest.split(['/', '?', '#']).next()?;
            let h = authority.rsplit('@').next()?;
            h.split(':').next()?
        }
        None => url.split_once(':')?.0.rsplit('@').next()?,
    };
    (!host.is_empty()).then(|| host.to_ascii_lowercase())
}

/// `<host>/<owner>/<name>` of an address, for `gh --repo` and `glab --repo`.
pub fn repo_of(url: &str) -> Option<String> {
    let host = host_of(url)?;
    let path = match url.split_once("://") {
        Some((_, rest)) => rest.split_once('/')?.1,
        None => url.split_once(':')?.1,
    };
    let path = path.trim_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    (path.contains('/') && !path.starts_with('-') && path.split('/').all(|p| !p.is_empty() && p != "..")).then(|| format!("{host}/{path}"))
}

/// Where the test of a folder keeps its stub programs and the `-c` it adds (a remote's address rewritten to a bare repo here): a test may
/// not change the process's environment, and the push runs on a thread of its own.
#[cfg(test)]
pub static TEST_SEAM: std::sync::Mutex<Vec<(PathBuf, PathBuf, Vec<String>)>> = std::sync::Mutex::new(Vec::new());

#[cfg(test)]
fn seam(folder: &Path) -> Option<(PathBuf, Vec<String>)> {
    let list = TEST_SEAM.lock().unwrap_or_else(|e| e.into_inner());
    list.iter().find(|(root, ..)| folder.starts_with(root)).map(|(_, bin, extra)| (bin.clone(), extra.clone()))
}

/// The names that steer git or a forge tool that the host does not hand on: what a run might have set in the host's own environment is not
/// the question (it cannot), but the host's git must go where the folder's config says, under the fixed `-c` set, and print no trace.
fn removed(name: &str) -> bool {
    let n = name.to_ascii_uppercase();
    if n == "GIT_CONFIG_GLOBAL" || n == "GIT_CONFIG_SYSTEM" {
        return false;
    }
    ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_EXEC_PATH", "GIT_CURL_VERBOSE", "GH_DEBUG", "GIT_ASKPASS", "SSH_ASKPASS", "CLAUDECODE"].contains(&n.as_str())
        || ["GIT_ALTERNATE_", "GIT_CONFIG_", "GIT_TRACE", "CLAUDE_CODE_"].iter().any(|p| n.starts_with(p))
}

/// The host's environment, less `removed`, plus what keeps every tool from waiting for an answer nobody gives.
pub fn clean_env(host: impl IntoIterator<Item = (OsString, OsString)>) -> Vec<(OsString, OsString)> {
    let mut env: Vec<(OsString, OsString)> = host.into_iter().filter(|(k, _)| !removed(&k.to_string_lossy())).collect();
    for (k, v) in [("GIT_TERMINAL_PROMPT", "0"), ("SSH_ASKPASS_REQUIRE", "never"), ("GCM_INTERACTIVE", "never"), ("GH_PROMPT_DISABLED", "1"), ("NO_COLOR", "1")] {
        env.retain(|(n, _)| !n.to_string_lossy().eq_ignore_ascii_case(k));
        env.push((k.into(), v.into()));
    }
    env
}

/// The PATH the host's programs are found on and get: the login one, less a relative entry and any entry inside `folder`.
fn clean_path(folder: &Path) -> Vec<PathBuf> {
    let raw = crate::pty::login_path().map(OsString::from).or_else(|| std::env::var_os("PATH")).unwrap_or_default();
    path_without(&raw, folder)
}

fn path_without(raw: &std::ffi::OsStr, folder: &Path) -> Vec<PathBuf> {
    let real = std::fs::canonicalize(folder).unwrap_or_else(|_| folder.to_path_buf());
    let inside = |d: &Path| d.starts_with(folder) || std::fs::canonicalize(d).is_ok_and(|c| c.starts_with(&real));
    std::env::split_paths(raw).filter(|d| d.is_absolute() && !inside(d)).collect()
}

/// `name` by absolute path on `path`, or why not (the host has no git, or no `gh` login to make a pull request with).
fn find_program(name: &str, path: &[PathBuf], folder: &Path) -> Result<PathBuf, String> {
    #[cfg(test)]
    if let Some((bin, _)) = seam(folder)
        && bin.join(name).is_file()
    {
        return Ok(bin.join(name));
    }
    let _ = folder;
    let exts: Vec<String> = if cfg!(windows) {
        std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into()).split(';').filter(|e| !e.is_empty()).map(str::to_owned).collect()
    } else {
        vec![String::new()]
    };
    path.iter()
        .flat_map(|d| exts.iter().map(move |e| d.join(format!("{name}{e}"))))
        .find(|f| f.is_file())
        .ok_or_else(|| tr(format!("Máy host không có {name}"), format!("This host has no {name}")))
}

/// A plain file of at most `max` bytes, read whole; `None` when it is not there, not a plain file, or larger. It is opened first and the
/// opened handle is looked at, so a pipe swapped in after a check cannot hold the read (unix: opened without waiting for a writer).
/// `follow`: a link is followed; else a link is not read.
pub fn read_regular(p: &Path, max: u64, follow: bool) -> Option<Vec<u8>> {
    use std::io::Read;
    let mut o = std::fs::OpenOptions::new();
    o.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.custom_flags(libc::O_NONBLOCK | if follow { 0 } else { libc::O_NOFOLLOW });
    }
    #[cfg(not(unix))]
    {
        if !follow && std::fs::symlink_metadata(p).ok()?.file_type().is_symlink() {
            return None;
        }
    }
    let f = o.open(p).ok()?;
    let m = f.metadata().ok()?;
    if !m.is_file() || m.len() > max {
        return None;
    }
    let mut buf = Vec::new();
    f.take(max).read_to_end(&mut buf).ok()?;
    Some(buf)
}

/// A small file read whole, or none when it is not there; an error when it is there but is not a plain small file.
fn small_file(p: &Path) -> Result<Option<String>, String> {
    if std::fs::symlink_metadata(p).is_err() {
        return Ok(None);
    }
    read_regular(p, 64 * 1024, true)
        .map(|b| Some(String::from_utf8_lossy(&b).into_owned()))
        .ok_or_else(|| tr(format!("{} không phải file thường", p.display()), format!("{} is not a plain file", p.display())))
}

/// The top of the worktree and the common git folder of `folder` (canonical), as git would find them, without running git: two folders
/// with the same common folder share one config (a linked worktree).
pub fn repo_dirs(folder: &Path) -> Option<(PathBuf, PathBuf)> {
    let (top, _, common) = git_dirs(folder).ok()?;
    Some((std::fs::canonicalize(top).ok()?, std::fs::canonicalize(common).ok()?))
}

/// The top of the worktree, its git folder and the common one, found as git finds them (the first `.git` up from the folder), without
/// running git there.
fn git_dirs(folder: &Path) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    for top in folder.ancestors() {
        let dot = top.join(".git");
        let Ok(meta) = std::fs::metadata(&dot) else { continue };
        let gitdir = if meta.is_dir() {
            dot
        } else {
            let text = small_file(&dot)?.unwrap_or_default();
            let rel = text.trim_end().strip_prefix("gitdir: ").ok_or_else(|| tr(format!("{} không đọc được", dot.display()), format!("{} cannot be read", dot.display())))?;
            top.join(rel)
        };
        let common = match small_file(&gitdir.join("commondir"))? {
            Some(c) => gitdir.join(c.trim_end()),
            None => gitdir.clone(),
        };
        return Ok((top.to_path_buf(), gitdir, common));
    }
    Err(tr(format!("{} không phải repo git", folder.display()), format!("{} is not a git repo", folder.display())))
}

/// Git, gh and glab for one folder, once its config passed the allowlist (`open`).
pub struct Git {
    top: PathBuf,
    gitdir: PathBuf,
    common: PathBuf,
    hooks: PathBuf,
    path: Vec<PathBuf>,
    extra: Vec<String>,
    /// Whether the user names their own ssh command (any scope, or the environment): then no `BatchMode` override. Asked once per folder.
    own_ssh: std::sync::OnceLock<bool>,
}

pub enum Opened {
    Ready(Git),
    /// Why the folder is not pushed (or read) by the host: a key of its config, named.
    Refused(String),
}

fn refused(key: &str) -> String {
    let key = redact(&crate::host::runtime::cut_text(&key.replace(|c: char| c.is_control(), " "), 200));
    tr(
        format!("Cấu hình git của thư mục có khoá {key}: host không push từ thư mục này. Push tay từ Changes, hoặc xoá khoá đó"),
        format!("The folder's git config sets {key}: the host does not push from it. Push it by hand from Changes, or remove that key"),
    )
}

/// The empty hooks folder in the host's data folder: made when missing, and refused when it is not an empty real folder.
fn hooks_dir(data: &Path) -> Result<PathBuf, String> {
    let dir = data.join(NO_HOOKS);
    let _ = std::fs::create_dir_all(&dir);
    let real = std::fs::symlink_metadata(&dir).is_ok_and(|m| m.is_dir());
    let empty = std::fs::read_dir(&dir).is_ok_and(|mut d| d.next().is_none());
    if !(real && empty) {
        return Err(tr(format!("{} phải là một thư mục rỗng", dir.display()), format!("{} must be an empty folder", dir.display())));
    }
    Ok(dir)
}

/// Checks the folder's own config, then gives its git. `Err`: the check could not be made (no repo, no git on this host).
pub fn open(data: &Path, folder: &str) -> Result<Opened, String> {
    let hooks = hooks_dir(data)?;
    let (top, gitdir, common) = git_dirs(Path::new(folder))?;
    let path = clean_path(&top);
    #[cfg(test)]
    let extra = seam(&top).map(|s| s.1).unwrap_or_default();
    #[cfg(not(test))]
    let extra = vec![];
    let g = Git { top, gitdir, common, hooks, path, extra, own_ssh: std::sync::OnceLock::new() };
    Ok(match g.config_refusal()? {
        Some(why) => Opened::Refused(why),
        None => Opened::Ready(g),
    })
}

fn ok_of(shown: &str, out: ExecOutput) -> Result<String, String> {
    match out.code {
        Some(0) => Ok(out.stdout),
        None => Err(tr(format!("{shown} chạy quá giờ nên đã dừng"), format!("{shown} ran over its time and was stopped"))),
        Some(_) => Err(redact(Some(out.stderr.trim()).filter(|e| !e.is_empty()).unwrap_or(&tr(format!("{shown} lỗi"), format!("{shown} failed"))))),
    }
}

impl Git {
    /// The folder's own config files against `ALLOWED`, then the git folders git finds against the ones read: `Some` names what refuses.
    fn config_refusal(&self) -> Result<Option<String>, String> {
        let mut files = vec![self.common.join("config"), self.gitdir.join("config.worktree"), self.common.join("config.worktree")];
        files.dedup();
        for f in files.iter().filter(|f| std::fs::symlink_metadata(f).is_ok()) {
            if !std::fs::metadata(f).is_ok_and(|m| m.is_file()) {
                return Ok(Some(refused(&f.display().to_string())));
            }
            // run in the host's own empty folder, not in the repo: git would read the repo's config with its includes as it starts
            let file = f.to_string_lossy();
            let out = self.run_in(&self.hooks, "git", &["config", "--file", &file, "--list", "--no-includes", "--name-only", "-z"], None, READ_SECS)?;
            let keys = ok_of("git config", out)?;
            if let Some(key) = keys.split('\0').map(str::trim).filter(|k| !k.is_empty()).find(|k| !allowed(k)) {
                return Ok(Some(refused(key)));
            }
        }
        // git must find the same folders: anything else and the check above read the wrong config
        // ponytail: `--path-format` needs git 2.31 or later; an older git fails here and the host does not push (a known limit)
        let seen = self.git(&self.top_str(), &["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"], READ_SECS)?;
        let same = |a: &str, b: &Path| std::fs::canonicalize(a).ok() == std::fs::canonicalize(b).ok();
        let mut lines = seen.lines();
        if !(lines.next().is_some_and(|d| same(d, &self.gitdir)) && lines.next().is_some_and(|d| same(d, &self.common))) {
            return Ok(Some(refused("core.worktree / .git")));
        }
        Ok(None)
    }

    /// The allowlist again, just before something leaves the machine: the config may have changed since `open`.
    pub fn recheck(&self) -> Result<(), String> {
        match self.config_refusal()? {
            Some(why) => Err(why),
            None => Ok(()),
        }
    }

    /// The top of the worktree: every path of a review is relative to it.
    pub fn top_str(&self) -> String {
        self.top.to_string_lossy().into_owned()
    }

    fn command(&self, program: &str) -> Result<Command, String> {
        let mut cmd = Command::new(find_program(program, &self.path, &self.top)?);
        cmd.env_clear().envs(clean_env(std::env::vars_os()));
        if let Ok(p) = std::env::join_paths(&self.path) {
            cmd.env("PATH", p);
        }
        crate::platform::hide_window(&mut cmd);
        Ok(cmd)
    }

    fn run_in(&self, cwd: &Path, program: &str, args: &[&str], stdin: Option<&str>, secs: u64) -> Result<ExecOutput, String> {
        let mut cmd = self.command(program)?;
        cmd.current_dir(cwd).args(args);
        #[cfg(test)]
        let secs = slow_cap(&self.top).map_or(secs, |c| c.min(secs));
        run_capped(cmd, stdin.map(str::to_owned), Duration::from_secs(secs))
    }

    /// `git -C dir` with the hardened set; the exit code is the caller's to read.
    pub fn run(&self, dir: &str, args: &[&str], stdin: Option<&str>, secs: u64) -> Result<ExecOutput, String> {
        let hooks = format!("core.hooksPath={}", self.hooks.display());
        let mut all: Vec<&str> = vec!["-C", dir, "-c", &hooks, "-c", "core.fsmonitor=false", "-c", "protocol.allow=never", "-c", "protocol.https.allow=always"];
        // no replace refs: what the gate shows is what the objects are, and what is pushed
        all.extend(["-c", "protocol.ssh.allow=always", "-c", "push.recurseSubmodules=no", "-c", "commit.gpgSign=false", "--no-optional-locks", "--no-replace-objects"]);
        // never into a nested repo: its own config (a clean filter) would run. `dirty`, not `all`: a moved nested repo is still listed
        all.extend(["-c", "diff.ignoreSubmodules=dirty", "-c", "submodule.recurse=false"]);
        if !self.own_ssh() {
            all.extend(["-c", "core.sshCommand=ssh -o BatchMode=yes"]);
        }
        // a test's rewrite of origin's address to a bare repo reaches only what talks to origin, never what reads the address
        if matches!(args.first(), Some(&"push" | &"ls-remote")) {
            for e in &self.extra {
                all.extend(["-c", e.as_str()]);
            }
        }
        all.extend(args);
        self.run_in(&self.hooks, "git", &all, stdin, secs)
    }

    /// `git -C dir args…`: its stdout without the trailing whitespace, or git's words, redacted.
    /// `git` with `input` on its stdin (a list of paths: the command line has a limit, 32K characters on Windows).
    pub fn git_with(&self, dir: &str, args: &[&str], input: &str, secs: u64) -> Result<String, String> {
        let shown = format!("git {}", args.iter().find(|a| !a.starts_with('-')).copied().unwrap_or(""));
        ok_of(&shown, self.run(dir, args, Some(input), secs)?).map(|o| o.trim_end().to_owned())
    }

    pub fn git(&self, dir: &str, args: &[&str], secs: u64) -> Result<String, String> {
        let shown = format!("git {}", args.first().copied().unwrap_or(""));
        ok_of(&shown, self.run(dir, args, None, secs)?).map(|o| o.trim_end().to_owned())
    }

    /// `gh` or `glab`, run in the host's empty folder.
    pub fn tool(&self, program: &str, args: &[&str], stdin: Option<&str>, secs: u64) -> Result<String, String> {
        let shown = format!("{program} {}", args.first().copied().unwrap_or(""));
        ok_of(&shown, self.run_in(&self.hooks, program, args, stdin, secs)?).map(|o| o.trim_end().to_owned())
    }
}

impl Git {
    /// Whether the user names their own ssh command: `GIT_SSH` or `GIT_SSH_COMMAND` in the host's environment, or `core.sshCommand` at any
    /// scope git reads (the folder's own is refused by the allowlist). Then the host adds no `BatchMode` of its own.
    fn own_ssh(&self) -> bool {
        *self.own_ssh.get_or_init(|| {
            user_ssh(|k| std::env::var_os(k), || {
                self.run_in(&self.hooks, "git", &["-C", &self.top_str(), "config", "--get", "core.sshCommand"], None, READ_SECS).is_ok_and(|o| o.code == Some(0) && !o.stdout.trim().is_empty())
            })
        })
    }
}

/// Whether the user names an ssh command of their own: in the environment, else in git's config (asked only when the environment says
/// nothing).
fn user_ssh(env: impl Fn(&str) -> Option<OsString>, config: impl FnOnce() -> bool) -> bool {
    ["GIT_SSH", "GIT_SSH_COMMAND"].iter().any(|k| env(k).is_some_and(|v| !v.is_empty())) || config()
}

/// A test's cap on every program of a folder, in seconds: a stub `git` that sleeps is stopped then.
#[cfg(test)]
pub static SLOW: std::sync::Mutex<Vec<(PathBuf, u64)>> = std::sync::Mutex::new(Vec::new());

#[cfg(test)]
fn slow_cap(top: &Path) -> Option<u64> {
    SLOW.lock().unwrap_or_else(|e| e.into_inner()).iter().find(|(r, _)| top.starts_with(r)).map(|(_, s)| *s)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A pipe is never read: it is opened without waiting for a writer, and the opened handle is not a plain file.
    #[cfg(unix)]
    #[test]
    fn a_pipe_where_a_file_was_is_not_read_and_does_not_hold_the_reader() {
        let dir = std::env::temp_dir().join(format!("iketerm-hardened-fifo-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let fifo = dir.join("x.txt");
        assert!(Command::new("mkfifo").arg(&fifo).status().unwrap().success());
        let t = std::time::Instant::now();
        assert_eq!(read_regular(&fifo, 1000, true), None);
        assert!(small_file(&fifo).is_err());
        assert!(t.elapsed() < Duration::from_secs(2));
        std::fs::write(dir.join("a"), "abc").unwrap();
        std::os::unix::fs::symlink(dir.join("a"), dir.join("l")).unwrap();
        assert_eq!(read_regular(&dir.join("a"), 1000, false).as_deref(), Some(&b"abc"[..]));
        assert_eq!(read_regular(&dir.join("l"), 1000, false), None, "a link is not followed when asked");
        assert_eq!(read_regular(&dir.join("a"), 2, true), None, "larger than allowed");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_users_own_ssh_command_at_any_scope_or_in_the_environment_keeps_the_hosts_batch_mode_out() {
        let none = |_: &str| None;
        assert!(!user_ssh(none, || false));
        assert!(user_ssh(none, || true), "core.sshCommand at any scope");
        assert!(user_ssh(|k| (k == "GIT_SSH_COMMAND").then(|| OsString::from("ssh -i k")), || panic!("config is not asked")));
        assert!(user_ssh(|k| (k == "GIT_SSH").then(|| OsString::from("plink")), || false));
        assert!(!user_ssh(|_| Some(OsString::new()), || false), "an empty value names nothing");
    }

    /// The allowlist is read again on demand: a key written after the folder was opened refuses what comes next.
    #[test]
    fn a_key_written_after_the_check_is_found_by_the_check_again() {
        let dir = std::env::temp_dir().join(format!("iketerm-hardened-recheck-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("data")).unwrap();
        let repo = dir.join("repo");
        assert!(Command::new("git").args(["init", "-q"]).arg(&repo).status().unwrap().success());
        let Opened::Ready(g) = open(&dir.join("data"), repo.to_str().unwrap()).unwrap() else { panic!("refused") };
        assert!(g.recheck().is_ok());
        assert!(Command::new("git").arg("-C").arg(&repo).args(["config", "credential.helper", "x"]).status().unwrap().success());
        assert!(g.recheck().unwrap_err().contains("credential.helper"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_allowlist_takes_what_real_repos_set_and_nothing_that_runs_a_program_or_moves_the_push() {
        for k in [
            "core.hookspath", "extensions.refstorage", "extensions.objectformat", "user.username", "blame.ignorerevsfile", "branch.main.remote",
            "branch.fix/a.vscode-merge-base", "branch.x.base", "remote.origin.url", "remote.upstream.url", "remote.my_fork-2.fetch",
            "remote.origin.gh-resolved", "remote.origin.glab-resolved-head", "remote.origin.glab-resolved-base",
        ] {
            assert!(allowed(k), "{k}");
        }
        for k in [
            "remote.https://github.com/o/r.git.url", "remote.host/o.url", "remote..url", "remote.origin.pushurl", "remote.origin.receivepack",
            "remote.origin.uploadpack", "remote.origin.proxy", "remote.origin.vcs", "remote.origin.promisor", "remote.origin.partialclonefilter",
            "remote.origin.mirror", "remote.origin.push", "branch.main.pushremote", "extensions.partialclone", "url.https://x/.insteadof",
            "credential.helper", "filter.lfs.clean", "include.path", "includeif.gitdir:/x.path", "core.sshcommand", "core.worktree", "core.fsmonitor",
            "remote.pushdefault", "branch.autosetupmerge",
        ] {
            assert!(!allowed(k), "{k}");
        }
    }

    #[test]
    fn redact_takes_out_userinfo_and_query_tokens_and_leaves_scp_addresses() {
        assert_eq!(redact("fatal: unable to access 'https://u:tok@host/x.git/': 403"), "fatal: unable to access 'https://host/x.git/': 403");
        assert_eq!(redact("https://u%40x:t%3A@host/x"), "https://host/x");
        assert_eq!(redact("To ssh://git@host:22/o/r"), "To ssh://host:22/o/r");
        assert_eq!(redact("git@github.com:o/r.git"), "git@github.com:o/r.git");
        assert_eq!(redact("https://h/x?access_token=abc&b=1#f"), "https://h/x?access_token=***&b=1#f");
        assert_eq!(redact("https://h/x?a=1&PRIVATE_TOKEN=abc def&oauth_token=q&token=z"), "https://h/x?a=1&PRIVATE_TOKEN=*** def&oauth_token=***&token=***");
        assert_eq!(redact("no url, token=x"), "no url, token=x", "only a query's parameter is a token");
        assert!(!redact("x https://a:b@c@host/p y https://u:tok@h2/q").contains("tok"));
    }

    #[test]
    fn a_push_address_is_https_ssh_or_scp_and_its_host_and_repo_are_exact() {
        for ok in ["https://github.com/o/r.git", "ssh://git@host:22/o/r", "git@github.com:o/r.git"] {
            assert!(remote_ok(ok), "{ok}");
        }
        for no in ["-uhttps://x/y", "file:///tmp/x", "/tmp/bare", "http://github.com/o/r", "ext::sh -c x", "git@host:-o", "u@h o:x", "a b@h:x", "https://host"] {
            assert!(!remote_ok(no), "{no}");
        }
        assert_eq!(host_of("https://u:t@GitHub.com.evil.example/o/r").as_deref(), Some("github.com.evil.example"));
        assert_eq!(host_of("ssh://git@host:2222/o/r").as_deref(), Some("host"));
        assert_eq!(host_of("git@gitlab.com:g/s/r.git").as_deref(), Some("gitlab.com"));
        assert_eq!(repo_of("https://u:t@host/o/r.git").as_deref(), Some("host/o/r"));
        assert_eq!(repo_of("git@gitlab.com:g/s/r.git").as_deref(), Some("gitlab.com/g/s/r"));
        assert_eq!(repo_of("https://host/r"), None);
    }

    #[test]
    fn ci_paths_are_marked_whatever_their_case_and_other_paths_are_not() {
        for ci in [".github/workflows/x.yml", ".GitHub/Workflows/x.yml", ".gitlab-ci.yml", "azure-pipelines-pr.yml", "Jenkinsfile", ".circleci/config.yml"] {
            assert!(is_ci(ci), "{ci}");
        }
        for no in ["src/.github/workflows/x.yml", "docs/Jenkinsfile.md", "a/azure-pipelines.yml", ".github/CODEOWNERS"] {
            assert!(!is_ci(no), "{no}");
        }
    }

    #[test]
    fn the_hosts_tools_get_no_variable_that_steers_git_and_never_wait_for_a_prompt() {
        let host = ["GIT_DIR", "GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_CONFIG_PARAMETERS", "GIT_TRACE2_EVENT", "GIT_ASKPASS", "SSH_ASKPASS", "CLAUDE_CODE_X", "CLAUDECODE", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_TERMINAL_PROMPT"]
            .iter()
            .map(|k| (OsString::from(k), OsString::from("1")))
            .chain(["HOME", "SSH_AUTH_SOCK", "GIT_CONFIG_GLOBAL", "PATH"].iter().map(|k| (OsString::from(k), OsString::from("kept"))));
        let env = clean_env(host);
        let get = |k: &str| env.iter().find(|(n, _)| n == k).map(|(_, v)| v.to_string_lossy().into_owned());
        for gone in ["GIT_DIR", "GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_CONFIG_PARAMETERS", "GIT_TRACE2_EVENT", "GIT_ASKPASS", "SSH_ASKPASS", "CLAUDE_CODE_X", "CLAUDECODE", "GIT_ALTERNATE_OBJECT_DIRECTORIES"] {
            assert_eq!(get(gone), None, "{gone}");
        }
        for kept in ["HOME", "SSH_AUTH_SOCK", "GIT_CONFIG_GLOBAL"] {
            assert_eq!(get(kept).as_deref(), Some("kept"), "{kept}");
        }
        for (k, v) in [("GIT_TERMINAL_PROMPT", "0"), ("SSH_ASKPASS_REQUIRE", "never"), ("GCM_INTERACTIVE", "never")] {
            assert_eq!(get(k).as_deref(), Some(v), "{k}");
        }
        assert_eq!(env.iter().filter(|(n, _)| n == "GIT_TERMINAL_PROMPT").count(), 1);
    }

    #[test]
    fn a_program_is_found_by_absolute_path_never_in_the_folder_or_a_relative_entry() {
        let root = std::env::temp_dir().join(format!("iketerm-hardened-path-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (inside, outside) = (root.join("repo/bin"), root.join("tools"));
        std::fs::create_dir_all(&inside).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        let name = if cfg!(windows) { "tool.exe" } else { "tool" };
        std::fs::write(inside.join(name), "x").unwrap();
        std::fs::write(outside.join(name), "x").unwrap();
        // the folder's own bin comes first on the PATH, and a relative entry before it: neither is used
        let raw = std::env::join_paths([PathBuf::from("bin"), inside.clone(), outside.clone()]).unwrap();
        let kept = path_without(&raw, &root.join("repo"));
        assert_eq!(kept, vec![outside.clone()]);
        // Windows names the file with PATHEXT's spelling (`tool.EXE`); its file names do not differ by case
        let found = find_program("tool", &kept, &root.join("repo")).unwrap();
        assert!(found.to_string_lossy().eq_ignore_ascii_case(&outside.join(name).to_string_lossy()), "{found:?}");
        assert!(find_program("nope-not-here", &kept, &root.join("repo")).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }
}
