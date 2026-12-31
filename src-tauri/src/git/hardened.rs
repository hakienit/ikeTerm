//! The host's own git, gh and glab in a folder an agent run could have written (IKE-273, docs/h2b-gated-push-spec.md sections 8.4 to 8.6).
//! The push gate and the Desktop's "Tạo PR" both go through here, and so does the review the Desktop reads.
//!
//! - The folder's own config (scopes `local` and `worktree`) is read first, from outside the repo and with no includes (git reads a repo's
//!   config with its includes as it starts, so an include of a pipe would hold any git run inside it), and must set only the keys of
//!   `ALLOWED`. Then git runs there.
//! - And (IKE-398) the folder is refused when its git files or index lead outside this machine or the worktree.
//! - Every git command has hooks off (`core.hooksPath` names a file of the host's own), a fixed `-c` set and a time limit; `git`, `gh` and `glab` are run by
//!   absolute path from a PATH with no relative entry and none inside the folder, in an environment cleaned of what steers git.
//! - What comes back is redacted (`redact`): a remote's `user:token@` and a token in a query never reach a gate, an event or the log.

use std::ffi::OsString;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use crate::fetch::{run_capped, run_capped_to, ExecOutput};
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
    // the host's git runs no filter; no other key of git-lfs is taken
    "lfs.repositoryformatversion",
];

/// The paths a CI system runs (a folder ends in `/`, `*` is any name without a folder). A push that changes one is approved at the Desktop
/// only. For the review to adjust.
/// ponytail: by path only; a file a GitLab `include:` (or a CI config of another file) pulls in from elsewhere is not marked CI (a known limit)
pub const CI_PATHS: &[&str] = &[
    ".github/workflows/", ".github/actions/", ".gitlab-ci.yml", ".gitlab/ci/", ".circleci/", "azure-pipelines*.yml", ".azure-pipelines/", "Jenkinsfile",
    ".buildkite/", ".drone.yml", ".travis.yml", "bitbucket-pipelines.yml",
];

/// The folder the host runs `git`, `gh` and `glab` in, in its data folder (a fenced run cannot write there): empty, so that no tool
/// finds anything to read or to start there.
pub const NO_HOOKS: &str = "no-hooks";
/// What `core.hooksPath` names, for the timed commands and the host's own: a regular file in the same data folder.
pub const NO_HOOKS_FILE: &str = "no-hooks-file";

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
    // what git-lfs writes after it signed in to a server: read by git-lfs only, which the host's git never starts
    if let Some((server, k)) = sub("lfs.") {
        return !server.is_empty() && matches!(k, "access" | "locksverify");
    }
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
    ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_EXEC_PATH", "GIT_CURL_VERBOSE", "GH_DEBUG", "GIT_ASKPASS", "SSH_ASKPASS", "CLAUDECODE"].contains(&n.as_str())
        || ["GIT_ALTERNATE_", "GIT_CONFIG_", "GIT_TRACE", "CLAUDE_CODE_"].iter().any(|p| n.starts_with(p))
}

/// What the app's own git drops: `removed`, but the owner's askpass stays (a command the owner pressed may ask through it).
pub(crate) fn steers_the_app(name: &str) -> bool {
    removed(name) && !matches!(name.to_ascii_uppercase().as_str(), "GIT_ASKPASS" | "SSH_ASKPASS")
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

/// The PATH the host's programs are found on and get: the login one, less a relative entry and any entry inside `folder`. Never empty
/// (`path_for`).
pub(crate) fn clean_path(folder: &Path) -> Vec<PathBuf> {
    let raw = crate::pty::login_path().map(OsString::from).or_else(|| std::env::var_os("PATH")).unwrap_or_default();
    path_for(&raw, folder)
}

/// `clean_path` as the value of a `PATH`. `None` only where an entry cannot be joined, which splitting gives none of.
pub(crate) fn clean_path_var(folder: &Path) -> Option<OsString> {
    std::env::join_paths(clean_path(folder)).ok()
}

/// The rule for what is started in `folder`: `path_without` for the folder, then for every folder above it that holds a `.git` of any
/// kind, so a repository inside a repository leaves out both.
pub(crate) fn path_for(raw: &std::ffi::OsStr, folder: &Path) -> Vec<PathBuf> {
    let real = std::fs::canonicalize(folder).unwrap_or_else(|_| folder.to_path_buf());
    let mut kept = path_without(raw, folder);
    // above the folder as it is and as it was named: a folder reached by a link has others
    for top in real.ancestors().chain(folder.ancestors()).filter(|a| a.join(".git").symlink_metadata().is_ok()) {
        let Ok(so_far) = std::env::join_paths(&kept) else { break };
        kept = path_without(&so_far, top);
    }
    kept
}

/// A program the app or the host starts for itself: found on the cleaned `PATH` of the folder it runs in, which the child gets too.
pub(crate) fn own_program(name: &str) -> Result<std::process::Command, String> {
    let here = std::env::current_dir().unwrap_or_default();
    let path = clean_path(&here);
    let mut cmd = std::process::Command::new(find_program(name, &path, &here)?);
    if let Ok(path) = std::env::join_paths(path) {
        cmd.env("PATH", path);
    }
    crate::platform::hide_window(&mut cmd);
    Ok(cmd)
}

#[cfg(test)]
thread_local!(pub(crate) static TEST_HOME: std::cell::RefCell<Option<PathBuf>> = const { std::cell::RefCell::new(None) });

/// The home folder, or what a test of this thread says it is.
fn home() -> Option<PathBuf> {
    #[cfg(test)]
    if let Some(home) = TEST_HOME.with_borrow(Clone::clone) {
        return Some(home);
    }
    crate::host::runtime::claude::sandbox::host_home()
}

/// What a `PATH` with nothing left of it is.
pub(crate) const SYSTEM_PATH: &str = if cfg!(windows) { r"C:\Windows\System32" } else { "/usr/bin:/bin" };

/// `raw` less its relative entries and those that lead into `folder`. Where `folder` is the home folder or holds it, only the relative
/// ones go: the user's own tools live under it. Only `folder` is looked at.
pub(super) fn path_without(raw: &std::ffi::OsStr, folder: &Path) -> Vec<PathBuf> {
    let real = std::fs::canonicalize(folder).unwrap_or_else(|_| folder.to_path_buf());
    let holds_home = home().is_some_and(|home| home.starts_with(&real));
    let inside = |d: &Path| !holds_home && (d.starts_with(folder) || std::fs::canonicalize(d).is_ok_and(|c| c.starts_with(&real)));
    let mut kept: Vec<PathBuf> = std::env::split_paths(raw).filter(|d| d.is_absolute() && !inside(d)).collect();
    // never empty: an empty `PATH` means the folder a program is started in
    if kept.is_empty() {
        kept = std::env::split_paths(SYSTEM_PATH).collect();
    }
    kept
}

/// The program of a command started in `folder`, by its full path, found on the `PATH` that folder gets. A name that holds a path stays.
pub(crate) fn program_in(name: &str, folder: &Path) -> Result<PathBuf, String> {
    if name.contains(['/', '\\']) {
        return Ok(name.into());
    }
    find_program(name, &clean_path(folder), folder)
}

/// `name` by absolute path on `path`, or why not (the host has no git, or no `gh` login to make a pull request with).
pub(crate) fn find_program(name: &str, path: &[PathBuf], folder: &Path) -> Result<PathBuf, String> {
    #[cfg(test)]
    if let Some((bin, _)) = seam(folder)
        && bin.join(name).is_file()
    {
        return Ok(bin.join(name));
    }
    let _ = folder;
    // a name that has its extension is looked for as it is
    let exts: Vec<String> = if cfg!(windows) && Path::new(name).extension().is_none() {
        std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into()).split(';').filter(|e| !e.is_empty()).map(str::to_owned).collect()
    } else {
        vec![String::new()]
    };
    path.iter()
        .flat_map(|d| exts.iter().map(move |e| d.join(format!("{name}{e}"))))
        .find(|f| can_start(f))
        .ok_or_else(|| tr(format!("Máy host không có {name}"), format!("This host has no {name}")))
}

/// A file the system would start: on Unix it needs an execute bit.
pub(crate) fn can_start(file: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    file.is_file()
}

/// A plain file of at most `max` bytes, read whole; `None` when it is not there, not a plain file, or larger. It is opened first and the
/// opened handle is looked at, so a pipe swapped in after a check cannot hold the read (unix: opened without waiting for a writer).
/// `follow`: a link is followed; else a link is not read.
pub fn read_regular(p: &Path, max: u64, follow: bool) -> Option<Vec<u8>> {
    use std::io::Read;
    let (f, m) = open_regular(p, follow)?;
    if m.len() > max {
        return None;
    }
    let mut buf = Vec::new();
    f.take(max).read_to_end(&mut buf).ok()?;
    Some(buf)
}

/// A plain file opened to read, and what it is; see `read_regular`.
pub fn open_regular(p: &Path, follow: bool) -> Option<(std::fs::File, std::fs::Metadata)> {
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
    m.is_file().then_some((f, m))
}

/// A small file read whole, or none when it is not there; an error when it is there but is not a plain small file. `follow`: a link is read
/// through (the pointer files git writes are never links: they are read with `false`).
fn small_file(p: &Path, follow: bool) -> Result<Option<String>, String> {
    if matches!(look(p), Ok(None)) {
        return Ok(None);
    }
    read_regular(p, 64 * 1024, follow)
        .map(|b| Some(String::from_utf8_lossy(&b).into_owned()))
        .ok_or_else(|| tr(format!("{} không phải file thường", p.display()), format!("{} is not a plain file", p.display())))
}

/// The top of the worktree and the common git folder of `folder` (canonical), as git would find them, without running git: two folders
/// with the same common folder share one config (a linked worktree).
pub fn repo_dirs(folder: &Path) -> Option<(PathBuf, PathBuf)> {
    let (top, _, common) = git_dirs(folder).ok()?;
    Some((std::fs::canonicalize(top).ok()?, std::fs::canonicalize(common).ok()?))
}

/// Whether `s`, a path written in a repo's own files (`gitdir:`, `commondir`, `gitdir`), names a local plain path: never `\\server\share`,
/// `//server/share`, a device (`\\.\`) or an NT namespace (`\??\`), and of the `\\?\` forms only `\\?\C:\...`. A UNC path opens an SMB
/// connection when it is merely looked at (it may leak the user's NTLM hash), so this runs before any file call on the text, on every
/// platform (a pure function: a repo cloned on macOS may be opened on Windows, and the tests run on all three with Windows spellings).
pub fn is_local_path(s: &str) -> bool {
    if s.contains(['\0', '\u{fffd}']) {
        return false;
    }
    let s = s.trim_start();
    let b = s.as_bytes();
    let sep = |i: usize| matches!(b.get(i), Some(b'\\' | b'/'));
    if sep(0) && sep(1) {
        return s.strip_prefix(r"\\?\").is_some_and(|r| {
            let r = r.as_bytes();
            r.len() >= 2 && r[0].is_ascii_alphabetic() && r[1] == b':' && r.get(2).is_none_or(|c| matches!(c, b'\\' | b'/'))
        });
    }
    !s.starts_with(r"\??\")
}

/// Whether the system says that there is no such file. Any other answer (no right to look, for one) is not taken for that.
pub(crate) fn absent(e: &std::io::Error) -> bool {
    matches!(e.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory)
}

#[cfg(test)]
thread_local!(pub(crate) static DENIED: std::cell::RefCell<Option<PathBuf>> = const { std::cell::RefCell::new(None) });

/// What lies at `p` itself (a link is not followed), `None` when nothing is there, `Err` when that cannot be told.
pub(crate) fn look(p: &Path) -> std::io::Result<Option<std::fs::Metadata>> {
    // a test has the system refuse one place
    #[cfg(test)]
    if DENIED.with(|denied| denied.borrow().as_deref() == Some(p)) {
        return Err(std::io::ErrorKind::PermissionDenied.into());
    }
    match std::fs::symlink_metadata(p) {
        Ok(found) => Ok(Some(found)),
        Err(e) if absent(&e) => Ok(None),
        Err(e) => Err(e),
    }
}

/// The real path of `p`, without the `\\?\` that Windows puts before a drive or a share.
pub(crate) fn canonical(p: &Path) -> Option<PathBuf> {
    let real = std::fs::canonicalize(p).ok()?;
    let text = real.to_string_lossy();
    Some(match text.strip_prefix(r"\\?\UNC\") {
        Some(rest) => PathBuf::from(format!(r"\\{rest}")),
        None => text.strip_prefix(r"\\?\").filter(|r| r.as_bytes().get(1) == Some(&b':')).map(PathBuf::from).unwrap_or_else(|| real.clone()),
    })
}

/// Whether `text`, a path written in a repo's file, has a shape the check takes: names between single `/`, from a root or after any
/// number of `../`. A `pointer` (`gitdir:`, `commondir`, `core.worktree`, an object folder list) may also be
/// `..` alone or end in one `/`, and on Windows name a share; an include may not start with `~`, `%` or `:`.
pub(crate) fn shape(text: &str, pointer: bool, windows: bool) -> bool {
    let name = |s: &str| {
        !matches!(s, "" | "." | "..") && !s.chars().any(|c| c.is_control() || matches!(c, '\\' | '\u{fffd}') || windows && c == ':') && !(windows && s.ends_with([' ', '.']))
    };
    let names = |t: &str| t.split('/').all(name);
    if !pointer && text.starts_with(['~', '%', ':']) {
        return false;
    }
    let text = text.strip_suffix('/').filter(|_| pointer).unwrap_or(text);
    if windows {
        let b = text.as_bytes();
        if b.len() > 2 && b[0].is_ascii_alphabetic() && b[1..3] == *b":/" {
            return names(&text[3..]);
        }
        if let Some(share) = text.strip_prefix("//").filter(|_| pointer) {
            return names(share) && share.split('/').count() > 2;
        }
    } else if let Some(rest) = text.strip_prefix('/') {
        return names(rest);
    }
    let mut rest = text;
    while let Some(after) = rest.strip_prefix("../") {
        rest = after;
    }
    names(rest) || pointer && rest == ".."
}

/// `shape`, for a text written in a file that lies in `base`: a `..` counts only where `base` is its own real path.
pub(crate) fn plain_path(base: &Path, text: &str, pointer: bool) -> bool {
    shape(text, pointer, cfg!(windows)) && (text.split('/').next() != Some("..") || canonical(base).as_deref() == Some(base))
}

/// What `text`, written in a file that lies in `base`, names: only a local path of a shape the check takes, on a way it follows.
fn pointed_to(base: &Path, text: &str) -> Option<PathBuf> {
    let path = base.join(text);
    (is_local_path(text) && plain_path(base, text, true) && followed(&path)).then_some(path)
}

/// How many links one path may go through.
const LINKS: usize = 40;

/// Whether `path` lies in `/proc`, `/dev` (shared memory apart), `/.nofollow`, `/.resolve` or `/.vol` of a Unix system, where the check
/// does not follow a path. `fold`: the system takes a name in any case.
fn per_process(path: &Path, unix: bool, fold: bool) -> bool {
    let mut names = path.components().filter_map(|c| match c {
        Component::Normal(name) => Some(name.to_string_lossy()),
        _ => None,
    });
    let is = |name: &str, wanted: &str| if fold { name.eq_ignore_ascii_case(wanted) } else { name == wanted };
    let Some(first) = names.next().filter(|_| unix && path.has_root()) else { return false };
    if is(&first, "dev") {
        return names.next().is_some_and(|second| !is(&second, "shm"));
    }
    ["proc", ".nofollow", ".resolve", ".vol"].iter().any(|wanted| is(&first, wanted))
}

/// Judges the way to `path` link by link, from its root; the caller then opens `path` itself. `judge` sees each link and its target before
/// anything beyond it is looked at. `bad` is for a way that cannot be looked at, that `per_process` names, or whose links go round.
pub(crate) fn walk<E>(path: &Path, judge: &dyn Fn(&Path, &Path) -> Result<(), E>, bad: &dyn Fn(&Path) -> E) -> Result<(), E> {
    fn on<E>(at: &mut PathBuf, path: &Path, links: &mut usize, judge: &dyn Fn(&Path, &Path) -> Result<(), E>, bad: &dyn Fn(&Path) -> E) -> Result<(), E> {
        for part in path.components() {
            match part {
                Component::CurDir => {}
                Component::ParentDir => {
                    at.pop();
                }
                Component::Normal(name) => {
                    at.push(name);
                    if per_process(at, cfg!(unix), cfg!(target_os = "macos")) {
                        return Err(bad(at));
                    }
                    let to = match look(at) {
                        Ok(Some(found)) if found.file_type().is_symlink() => std::fs::read_link(&*at).map_err(|_| bad(at))?,
                        Ok(_) => continue,
                        Err(_) => return Err(bad(at)),
                    };
                    *links += 1;
                    if *links > LINKS {
                        return Err(bad(at));
                    }
                    judge(at, &to)?;
                    at.pop();
                    on(at, &to, links, judge, bad)?;
                }
                root => at.push(root),
            }
        }
        Ok(())
    }
    on(&mut PathBuf::new(), path, &mut 0, judge, bad)
}

/// Whether the way to `path` passes `walk`.
fn followed(path: &Path) -> bool {
    walk(path, &|_, _| Ok(()), &|_| ()).is_ok()
}

/// A line of a git pointer file as git reads it: only the line end is dropped (a trailing space is part of the name).
pub(crate) fn line(s: &str) -> &str {
    s.trim_end_matches(['\r', '\n'])
}

/// Whether no component of `p` below the part it shares with one of `trusted` is a link (a symlink or, on Windows, a reparse point).
/// `p` is walked as the file system would walk it. The shared part is the user's own path (`/var` is a link on macOS) and is not asked;
/// what a repo's text adds to it is. A `..` that would step back into that shared part is taken on the canonical form of the folder
/// walked so far, since the user's own spelling may hold a link and its lexical parent is then another folder.
fn no_link_below(trusted: &[&Path], p: &Path) -> bool {
    let comps: Vec<_> = p.components().collect();
    let n = trusted.iter().map(|t| t.components().zip(&comps).take_while(|(a, b)| a == *b).count()).max().unwrap_or(0);
    let mut at: PathBuf = comps[..n].iter().collect();
    for c in &comps[n..] {
        match c {
            Component::ParentDir => {
                if at.components().count() <= n + 1 {
                    let Ok(real) = std::fs::canonicalize(&at) else { return false };
                    at = real;
                }
                at.pop();
            }
            Component::CurDir => {}
            Component::Normal(x) => {
                at.push(x);
                if !matches!(look(&at), Ok(found) if !found.as_ref().is_some_and(|m| m.file_type().is_symlink())) {
                    return false;
                }
            }
            other => at.push(other),
        }
    }
    true
}

/// `text` (a path from a repo's own file, its line end dropped) taken from `base`, canonical: none when it is not a local plain path (checked
/// before any file call), has a link below the parts shared with `base` or `top` (`no_link_below`, also before any file call on it), does not
/// exist, or its canonical form is not local either. `top` is the worktree folder the pointers came from: its own spelling is trusted.
/// ponytail: the walk is a check and then a use (a race with a writer of the repo's folder is not closed, as with any path check); a link
/// swapped in between is still followed by `canonicalize`, and a leak of that kind (a share opened) is possible there. Closing it needs a
/// handle-based open, left until it is seen.
fn local_path(base: &Path, text: &str, top: &Path) -> Option<PathBuf> {
    let text = line(text);
    if !is_local_path(text) {
        return None;
    }
    let (base_real, top_real) = (std::fs::canonicalize(base).ok()?, std::fs::canonicalize(top).ok()?);
    let joined = base_real.join(text);
    if !no_link_below(&[&base_real, base, top, &top_real], &joined) {
        return None;
    }
    let real = std::fs::canonicalize(&joined).ok()?;
    is_local_path(&real.to_string_lossy()).then_some(real)
}

/// The value of `core.worktree` in the `config` of a git folder (last one wins), or none. A quoted or escaped value is not read.
fn core_worktree(gitdir: &Path) -> Option<String> {
    let text = small_file(&gitdir.join("config"), false).ok()??;
    let (mut in_core, mut found) = (false, None);
    for line in text.lines().map(str::trim) {
        if let Some(h) = line.strip_prefix('[') {
            in_core = h.split(']').next().is_some_and(|n| n.trim().eq_ignore_ascii_case("core"));
        } else if let Some((k, v)) = line.split_once('=').filter(|_| in_core)
            && k.trim().eq_ignore_ascii_case("worktree")
        {
            found = Some(v.trim().to_owned());
        }
    }
    found.filter(|v| !v.contains(['"', '\\']))
}

/// Why `pointed` gave none: `Repair` when the folder named has a `commondir` and does not name `dot` back (a worktree moved by hand), else
/// `Other` (the shape is not one that is verified).
enum Unverified {
    Repair,
    Other,
}

/// The git folder and the common one that the `.git` file `dot` of the worktree `top` names (`rel` is its `gitdir:`), only when the folder
/// named points back, as git writes it. Every path is checked local, link-free below the user's own and canonical (`local_path`). Two shapes:
/// - A linked worktree: `<main>/.git/worktrees/<name>` holds a `gitdir` file naming `dot`, and its `commondir` names the folder that holds
///   `worktrees/`.
/// - A submodule: `<super>/.git/modules/<name>` has no `commondir`, and the `core.worktree` of its config names `top`.
///
/// Anything else is refused: another repo, a pointer outside, a `commondir` that leaves the store, and a repo made with
/// `--separate-git-dir`. That last one worked before IKE-303 (the host could push from it and review it); the PM decided to give it up:
/// git writes no `core.worktree` for it and nothing else in the folder names the worktree, so the pointer cannot be verified.
/// The paths returned are the joined ones, in the spelling git gets (no Windows `\\?\` in what `git --file` reads), each checked to be
/// the very folder that was verified.
fn pointed(top: &Path, dot: &Path, rel: &str) -> Result<(PathBuf, PathBuf), Unverified> {
    use Unverified::{Other, Repair};
    let real = local_path(top, rel, top).ok_or(Other)?;
    let gitdir = top.join(line(rel));
    let (common_text, common) = match small_file(&real.join("commondir"), false).map_err(|_| Other)? {
        Some(c) => {
            let common = local_path(&real, &c, top).ok_or(Other)?;
            let store = real.parent().ok_or(Other)?;
            if store.file_name().is_none_or(|n| n != "worktrees") || store.parent() != Some(common.as_path()) {
                return Err(Other);
            }
            let back = small_file(&real.join("gitdir"), false).ok().flatten().and_then(|t| local_path(&real, &t, top));
            if back.is_none() || back != std::fs::canonicalize(dot).ok() {
                return Err(Repair);
            }
            (Some(c), common)
        }
        None => {
            let wt = core_worktree(&real).and_then(|w| local_path(&real, &w, top)).ok_or(Other)?;
            if Some(wt) != std::fs::canonicalize(top).ok() {
                return Err(Other);
            }
            (None, real.clone())
        }
    };
    let common_joined = common_text.map_or_else(|| gitdir.clone(), |c| gitdir.join(line(&c)));
    let same = |a: &Path, b: &Path| std::fs::canonicalize(a).ok().as_deref() == Some(b);
    if same(&gitdir, &real) && same(&common_joined, &common) {
        Ok((gitdir, common_joined))
    } else {
        Err(Other)
    }
}

/// Whether a folder whose `.git` `git_dirs` refuses may still belong to the repo whose common git folder is `common` (canonical): the
/// question of a check that must not fail open (`folder_busy`). Yes when its `.git` is a link or a folder holding a `commondir` (nothing says
/// where it leads), when its `gitdir:` names a path under `common`, or when a `common/worktrees/*/gitdir` names it. The pointer files are read
/// as plain files and their text is only joined and compared by spelling (`lexical`), never opened; a text that is not a local path does not
/// count. git writes real paths there; a spelling through a link of the user's own is not matched (a known limit).
pub fn may_belong_to(folder: &Path, common: &Path) -> bool {
    let Some(top) = folder.ancestors().find(|a| !matches!(look(&a.join(".git")), Ok(None))) else { return false };
    let dot = top.join(".git");
    let Ok(Some(meta)) = look(&dot) else { return true };
    if meta.file_type().is_symlink() {
        return true;
    }
    if meta.is_dir() {
        return !matches!(look(&dot.join("commondir")), Ok(None));
    }
    let Ok(top) = std::fs::canonicalize(top) else { return true };
    let text = |p: &Path| read_regular(p, 64 * 1024, false).map(|b| String::from_utf8_lossy(&b).into_owned());
    if let Some(t) = text(&dot)
        && let Some(rel) = line(&t).strip_prefix("gitdir: ")
        && is_local_path(rel)
        && lexical(&top, rel).starts_with(common)
    {
        return true;
    }
    let want = top.join(".git");
    let entries = match std::fs::read_dir(common.join("worktrees")) {
        Ok(entries) => entries,
        Err(e) => return !absent(&e),
    };
    entries.take(1000).any(|e| {
        let Ok(e) = e else { return true };
        text(&e.path().join("gitdir")).is_some_and(|t| is_local_path(line(&t)) && lexical(&e.path(), line(&t)) == want)
    })
}

/// `text` joined to `base` with `.` and `..` taken out by name only: no file is touched.
fn lexical(base: &Path, text: &str) -> PathBuf {
    let mut out = PathBuf::new();
    for c in base.join(text).components() {
        match c {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            c => out.push(c),
        }
    }
    out
}

/// The top of the worktree, its git folder and the common one, found as git finds them (the first `.git` up from the folder), without
/// running git there. A `.git` file is someone else's text (IKE-303): what it names is followed only when it is local and points back
/// (`pointed`), else the folder is not a repo here, as when there is no `.git`. A `.git` that is a link is refused (git never writes one), and a
/// `.git` folder holding a `commondir` is refused the same way.
/// Accepted limits: a linked worktree or a submodule on a mapped network drive is refused on Windows (its canonical form is `\\?\UNC\...`); a
/// link that a writer swaps in between the check and the use is followed (`local_path`).
pub(crate) fn git_dirs(folder: &Path) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    let not_repo = |why_vi: &str, why_en: &str| tr(format!("{} không phải repo git: {why_vi}", folder.display()), format!("{} is not a git repo: {why_en}", folder.display()));
    for top in folder.ancestors() {
        let dot = top.join(".git");
        let Some(meta) = look(&dot).map_err(|_| not_repo("không xem được .git", ".git cannot be looked at"))? else { continue };
        if meta.file_type().is_symlink() {
            return Err(not_repo(".git là một liên kết", ".git is a link"));
        }
        if meta.is_dir() {
            // a repo's own folder is its common one: a `commondir` in it would take git elsewhere
            if !matches!(look(&dot.join("commondir")), Ok(None)) {
                return Err(not_repo("thư mục .git có commondir", ".git holds a commondir"));
            }
            return Ok((top.to_path_buf(), dot.clone(), dot));
        }
        let text = small_file(&dot, false)?.unwrap_or_default();
        let rel = line(&text).strip_prefix("gitdir: ").ok_or_else(|| tr(format!("{} không đọc được", dot.display()), format!("{} cannot be read", dot.display())))?;
        let (gitdir, common) = pointed(top, &dot, rel).map_err(|why| match why {
            Unverified::Repair => not_repo(
                "thư mục git của nó không trỏ về thư mục này (worktree đã bị dời tay: chạy `git worktree repair`)",
                "its git folder does not name this folder (a worktree moved by hand: run `git worktree repair`)",
            ),
            Unverified::Other => not_repo("thư mục git của nó không xác nhận được thư mục này", "its git folder does not confirm this folder"),
        })?;
        return Ok((top.to_path_buf(), gitdir, common));
    }
    Err(tr(format!("{} không phải repo git", folder.display()), format!("{} is not a git repo", folder.display())))
}

/// Git, gh and glab for one folder, once its config passed the allowlist (`open`).
pub struct Git {
    top: PathBuf,
    gitdir: PathBuf,
    common: PathBuf,
    /// Where its programs are run (`NO_HOOKS`).
    hooks: PathBuf,
    /// What `core.hooksPath` names (`NO_HOOKS_FILE`).
    no_hooks: PathBuf,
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

/// The most of the index's listing that is read; a longer listing refuses the folder.
pub(crate) const INDEX_CAP: usize = 64 << 20;

/// git follows object folder lists this many steps on from the repository's own.
const ALTERNATES_DEPTH: usize = 5;

/// Entries of object folder lists, all steps together, past which the folder is refused.
const ALTERNATES_MAX: usize = 100;

/// Whether `value`, written in a repository's files, names a path on another machine: a plain path, or the path of `<format>://<path>`.
fn names_network(value: &str) -> bool {
    !is_local_path(value.split_once("://").map_or(value, |(_, path)| path))
}

/// Whether an index entry's name is a path under the worktree, by its text. A `\` counts as a separator on every platform.
fn under_top(path: &str) -> bool {
    // a drive form is no relative path to Windows, and a plain name elsewhere
    super::diff::inside_worktree(path) && !path.starts_with('\\') && !path.split('\\').any(|part| part == "..")
}

/// The submodule paths of a `git ls-files -s -z` listing; `Err` with what to name when an entry cannot be taken as a path of the worktree.
pub(crate) fn listed_submodules(list: &str) -> Result<Vec<&str>, &str> {
    let mut subs = Vec::new();
    for entry in list.split('\0').filter(|e| !e.is_empty()) {
        let Some((head, path)) = entry.split_once('\t').filter(|(_, path)| under_top(path)) else { return Err(".git/index") };
        if head.starts_with("160000 ") {
            // a name that is not text cannot be looked at, so it cannot be passed
            if path.contains('\u{fffd}') {
                return Err(path);
            }
            subs.push(path);
        }
    }
    Ok(subs)
}

/// Whether a submodule's config entry is one the folder is refused for: an include, or a path on another machine.
fn points_away(key: &str, value: &str) -> bool {
    key == "include.path" || (key.starts_with("includeif.") && key.ends_with(".path")) || (matches!(key, "core.worktree" | "extensions.refstorage") && names_network(value))
}

/// The refusal for what a file of the repository names, by the file: the path written in it is not repeated.
fn refused_file(what: &str) -> String {
    let what = redact(&crate::host::runtime::cut_text(&what.replace(|c: char| c.is_control(), " "), 200));
    tr(
        format!("Thư mục git ở đây ({what}) trỏ tới một máy khác, hoặc viết theo cách host không kiểm tra được: host không đọc và không push từ thư mục này. Sửa hoặc xoá mục đó"),
        format!("The git files here ({what}) name another machine, or are written in a way the host cannot check: the host does not read or push from this folder. Change or remove that entry"),
    )
}

/// The lists of further object folders (`objects/info/alternates`), which git opens: the one of `objects` and, as git does, those of each
/// folder named. `read` gives the folder git counts from and the text of its list; `next` judges an entry, before anything under it is
/// opened, and says which folder it names; `bad` is for a list that is not followed.
pub(crate) fn object_lists<E>(objects: PathBuf, read: impl Fn(PathBuf) -> Result<Option<(PathBuf, String)>, E>, next: impl Fn(&Path, &str) -> Result<PathBuf, E>, bad: impl Fn(&Path) -> E) -> Result<(), E> {
    let (mut queue, mut seen) = (vec![(objects, 0)], 0);
    while let Some((dir, depth)) = queue.pop() {
        let Some((dir, text)) = read(dir)? else { continue };
        for entry in text.split('\n').map(line).filter(|e| !e.is_empty() && !e.starts_with('#')) {
            seen += 1;
            if entry.starts_with('"') || seen > ALTERNATES_MAX {
                return Err(bad(&dir));
            }
            // a relative entry counts from the object folder that lists it
            let to = next(&dir, entry)?;
            if depth < ALTERNATES_DEPTH {
                queue.push((to, depth + 1));
            }
        }
    }
    Ok(())
}

/// The host's refusal for the object folder lists of `objects`; `what` names the first list in it.
fn alternates_refusal(objects: PathBuf, what: &str) -> Option<String> {
    let read = |dir: PathBuf| {
        if !followed(&dir) {
            return Err(());
        }
        // git counts what a list names from where its folder really lies
        let dir = canonical(&dir).unwrap_or(dir);
        small_file(&dir.join("info/alternates"), false).map(|text| text.map(|text| (dir, text))).map_err(|_| ())
    };
    object_lists(objects, read, |dir, entry| pointed_to(dir, entry).ok_or(()), |_| ()).err().map(|()| refused_file(what))
}

/// What may lie in `NO_HOOKS`: what a system leaves in any folder, and four hook names. git takes no hook from there (`NO_HOOKS_FILE`).
const LEFTOVERS: [&str; 7] = [".DS_Store", "desktop.ini", "Thumbs.db", "pre-push", "post-checkout", "post-commit", "post-merge"];

/// The empty folder `NO_HOOKS`: made when missing, and refused when it is not a real folder or holds more than
/// `LEFTOVERS`.
pub(crate) fn hooks_dir(data: &Path) -> Result<PathBuf, String> {
    let dir = data.join(NO_HOOKS);
    let _ = std::fs::create_dir_all(&dir);
    let real = std::fs::symlink_metadata(&dir).is_ok_and(|m| m.is_dir());
    // what is in the way: the first entry that is not the system's own, or the folder itself
    let extra = match std::fs::read_dir(&dir) {
        Ok(mut entries) if real => entries.find_map(|e| match e {
            Ok(e) => (!LEFTOVERS.iter().any(|n| e.file_name() == *n)).then(|| e.path()),
            Err(_) => Some(dir.clone()),
        }),
        _ => Some(dir.clone()),
    };
    match extra {
        Some(extra) => Err(tr(format!("{} phải là một thư mục rỗng. Hãy xóa {}.", dir.display(), extra.display()), format!("{} must be an empty folder. Delete {}.", dir.display(), extra.display()))),
        None => Ok(dir),
    }
}

/// The file `NO_HOOKS_FILE`: made when missing. git finds no hook under a file, and nothing can be put under one. Anything else at
/// that name is refused: a folder there would hold hooks.
pub(crate) fn no_hooks_file(data: &Path) -> Result<PathBuf, String> {
    let file = data.join(NO_HOOKS_FILE);
    let _ = std::fs::create_dir_all(data);
    let _ = std::fs::OpenOptions::new().write(true).create_new(true).open(&file);
    if std::fs::symlink_metadata(&file).is_ok_and(|m| m.is_file()) {
        return Ok(file);
    }
    Err(tr(format!("{} phải là một tệp thường. Hãy xóa nó.", file.display()), format!("{} must be a regular file. Delete it.", file.display())))
}

/// Checks the folder's own config, then gives its git. `Err`: the check could not be made (no repo, no git on this host).
pub fn open(data: &Path, folder: &str) -> Result<Opened, String> {
    let hooks = hooks_dir(data)?;
    let no_hooks = no_hooks_file(data)?;
    let (top, gitdir, common) = git_dirs(Path::new(folder))?;
    let path = clean_path(Path::new(folder));
    #[cfg(test)]
    let extra = seam(&top).map(|s| s.1).unwrap_or_default();
    #[cfg(not(test))]
    let extra = vec![];
    let g = Git { top, gitdir, common, hooks, no_hooks, path, extra, own_ssh: std::sync::OnceLock::new() };
    Ok(match g.config_refusal()? {
        Some(why) => Opened::Refused(why),
        None => Opened::Ready(g),
    })
}

/// The bytes of an index and its time.
pub type SavedIndex = (Vec<u8>, std::time::SystemTime);

fn index_at(at: &Path) -> Option<SavedIndex> {
    use std::io::Read;
    let (f, m) = open_regular(at, false)?;
    let mut bytes = Vec::new();
    f.take(INDEX_CAP as u64 + 1).read_to_end(&mut bytes).ok()?;
    Some((bytes, m.modified().ok()?)).filter(|(b, _)| b.len() <= INDEX_CAP)
}

/// The settings every git here is given before the command's name, and `extensions.rs` gives its clone. `hooks`: `core.hooksPath=` and
/// `NO_HOOKS_FILE`.
pub(crate) fn fixed(hooks: &str) -> Vec<&str> {
    let mut all: Vec<&str> = vec!["-c", hooks, "-c", "core.fsmonitor=false", "-c", "protocol.allow=never", "-c", "protocol.https.allow=always"];
    // no replace refs: what the gate shows is what the objects are, and what is pushed
    all.extend(["-c", "protocol.ssh.allow=always", "-c", "push.recurseSubmodules=no", "-c", "commit.gpgSign=false", "--no-optional-locks", "--no-replace-objects"]);
    // never into a nested repo: its own config (a clean filter) would run. `dirty`, not `all`: a moved nested repo is still listed
    all.extend(["-c", "diff.ignoreSubmodules=dirty", "-c", "log.showRoot=true", "-c", "submodule.recurse=false"]);
    // the host needs neither a submodule's log nor automatic maintenance, whatever the user's git config says
    all.extend(["-c", "diff.submodule=short", "-c", "gc.auto=0", "-c", "maintenance.auto=false"]);
    all
}

/// The variables that switch off each filter driver of the config that `list` reads (`git config --list --name-only -z`, run with the
/// variables it is given): every scope. In the environment, so that a driver's name may hold any character. An older git does not
/// read them: refused where there is a driver.
pub(crate) fn filters_off(list: impl FnOnce(&[(String, String)]) -> Result<ExecOutput, String>) -> Result<Vec<(String, String)>, String> {
    let probe = config_env([("iketerm.probe".to_owned(), "")]);
    let out = list(&probe)?;
    let keys = ok_of("git config", out)?;
    let names: std::collections::BTreeSet<&str> = keys.split('\0').filter_map(|k| Some(k.strip_prefix("filter.")?.rsplit_once('.')?.0)).collect();
    if !names.is_empty() && !keys.split('\0').any(|k| k == "iketerm.probe") {
        return Err(tr("Git trên máy này quá cũ: ikeTerm cần git 2.31 trở lên cho repo có filter", "This git is too old: ikeTerm needs git 2.31 or newer for a repo with a filter"));
    }
    Ok(config_env(names.iter().flat_map(|n| [("clean", ""), ("smudge", ""), ("process", ""), ("required", "false")].map(|(k, v)| (format!("filter.{n}.{k}"), v)))))
}

/// `pairs` as git reads config from its environment.
fn config_env<'a>(pairs: impl IntoIterator<Item = (String, &'a str)>) -> Vec<(String, String)> {
    let mut env: Vec<_> = pairs.into_iter().enumerate().flat_map(|(i, (k, v))| [(format!("GIT_CONFIG_KEY_{i}"), k), (format!("GIT_CONFIG_VALUE_{i}"), v.to_owned())]).collect();
    env.push(("GIT_CONFIG_COUNT".to_owned(), (env.len() / 2).to_string()));
    env
}

fn ok_of(shown: &str, out: ExecOutput) -> Result<String, String> {
    ok_within(shown, out, crate::fetch::MAX_OUTPUT)
}

/// What a command said, when it said all of it: an answer at the limit it was read with is refused.
pub fn ok_within(shown: &str, out: ExecOutput, limit: usize) -> Result<String, String> {
    match out.code {
        Some(0) if out.stdout.len() >= limit => Err(tr(format!("{shown} in ra quá dài để đọc đủ"), format!("{shown} printed too much to be read whole"))),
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
        for f in files.iter().filter(|f| !matches!(look(f), Ok(None))) {
            if !followed(f) || !std::fs::metadata(f).is_ok_and(|m| m.is_file()) {
                return Ok(Some(refused(&f.display().to_string())));
            }
            // run in the host's own empty folder, not in the repo: git would read the repo's config with its includes as it starts
            let file = f.to_string_lossy();
            let out = self.run_in(&self.hooks, "git", &["config", "--file", &file, "--list", "--no-includes", "--name-only", "-z"], None, READ_SECS)?;
            let keys = ok_of("git config", out)?;
            if let Some(key) = keys.split('\0').map(str::trim).filter(|k| !k.is_empty()).find(|k| !allowed(k)) {
                return Ok(Some(refused(key)));
            }
            // the one allowed key whose value can be a path git opens
            if keys.split('\0').any(|k| k.trim() == "extensions.refstorage") {
                let out = self.run_in(&self.hooks, "git", &["config", "--file", &file, "--no-includes", "-z", "--get-all", "extensions.refstorage"], None, READ_SECS)?;
                if ok_of("git config", out)?.split('\0').any(names_network) {
                    return Ok(Some(refused_file("extensions.refstorage")));
                }
            }
        }
        // before any git command that reads an object
        if let Some(why) = alternates_refusal(self.common.join("objects"), ".git/objects/info/alternates") {
            return Ok(Some(why));
        }
        // git must find the same folders: anything else and the check above read the wrong config
        // ponytail: `--path-format` needs git 2.31 or later; an older git fails here and the host does not push (a known limit)
        let seen = self.git(&self.top_str(), &["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"], READ_SECS)?;
        let same = |a: &str, b: &Path| std::fs::canonicalize(b).ok().is_some_and(|b| std::fs::canonicalize(a).ok() == Some(b));
        let mut lines = seen.lines();
        if !(lines.next().is_some_and(|d| same(d, &self.gitdir)) && lines.next().is_some_and(|d| same(d, &self.common))) {
            return Ok(Some(refused("core.worktree / .git")));
        }
        self.submodules_refusal()
    }

    /// The index's entries, before the host or git joins one to the worktree, then the repositories of its first-level submodules, which
    /// `status` and `diff` open. ponytail: one `git config` for each, on every check.
    fn submodules_refusal(&self) -> Result<Option<String>, String> {
        let Some(list) = self.index_listing()? else { return Ok(Some(refused_file(".git/index"))) };
        let subs = match listed_submodules(&list) {
            Ok(subs) => subs,
            Err(what) => return Ok(Some(refused_file(what))),
        };
        for path in subs {
            if let Some(why) = self.submodule_refusal(&self.top.join(path), path)? {
                return Ok(Some(why));
            }
        }
        Ok(None)
    }

    /// The index as `git ls-files -s -z` lists it; `None` when it is longer than `INDEX_CAP`.
    pub(crate) fn index_listing(&self) -> Result<Option<String>, String> {
        let mut cmd = self.command("git")?;
        cmd.current_dir(&self.hooks).args(["-C", &self.top_str(), "-c", "core.fsmonitor=false", "--no-optional-locks", "ls-files", "-s", "-z"]);
        let list = run_capped_to(cmd, None, Duration::from_secs(READ_SECS), INDEX_CAP)?;
        if list.stdout.len() >= INDEX_CAP {
            return Ok(None);
        }
        ok_within("git ls-files", list, INDEX_CAP).map(Some)
    }

    /// The repository that `<sub>/.git` stands for: where the entry leads, its `commondir`, its config's pointers and its object folders.
    fn submodule_refusal(&self, sub: &Path, shown: &str) -> Result<Option<String>, String> {
        let dot = sub.join(".git");
        let no = |what: &str| Ok(Some(refused_file(&format!("{shown}/{what}"))));
        let meta = match look(&dot) {
            Ok(Some(meta)) => meta,
            // not checked out: git opens nothing there
            Ok(None) => return Ok(None),
            Err(_) => return no(".git"),
        };
        // the user's own way to the top is resolved; what the index adds to it has to be real as it stands
        let Some(base) = canonical(&self.top).map(|top| top.join(shown)) else { return no(".git") };
        let dir = if meta.is_dir() {
            Some(dot)
        } else if meta.is_file() {
            small_file(&dot, false).ok().flatten().and_then(|t| line(&t).strip_prefix("gitdir: ").and_then(|to| pointed_to(&base, to)))
        } else {
            // a link: where it points is read as text, not followed
            std::fs::read_link(&dot).ok().filter(|to| to.to_str().is_some_and(is_local_path)).map(|to| base.join(to)).filter(|d| followed(d))
        };
        // go on with the real folder, as git does
        let Some(dir) = dir.and_then(|d| canonical(&d)) else { return no(".git") };
        let common = match small_file(&dir.join("commondir"), false) {
            Ok(None) => Some(dir.clone()),
            Ok(Some(t)) => pointed_to(&dir, line(&t)),
            Err(_) => None,
        };
        let Some(common) = common else { return no(".git commondir") };
        for f in [common.join("config"), dir.join("config.worktree")] {
            // the way to it is judged before it is looked for
            if !followed(&f) {
                return no(".git config");
            }
            if matches!(look(&f), Ok(None)) {
                continue;
            }
            if !std::fs::metadata(&f).is_ok_and(|m| m.is_file()) {
                return no(".git config");
            }
            let file = f.to_string_lossy();
            let out = self.run_in(&self.hooks, "git", &["config", "--file", &file, "--list", "--no-includes", "-z"], None, READ_SECS)?;
            // each entry is `key\nvalue`; an include is never git's own writing here, and what it holds is not read
            let pointed = ok_of("git config", out)?.split('\0').any(|e| {
                let (k, v) = e.split_once('\n').unwrap_or((e, ""));
                points_away(k, v)
            });
            if pointed {
                return no(".git config");
            }
        }
        Ok(alternates_refusal(common.join("objects"), &format!("{shown}/.git objects/info/alternates")))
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
        self.run_env(cwd, program, args, stdin, secs, &[])
    }

    fn run_env(&self, cwd: &Path, program: &str, args: &[&str], stdin: Option<&str>, secs: u64, env: &[(String, String)]) -> Result<ExecOutput, String> {
        let mut cmd = self.command(program)?;
        cmd.current_dir(cwd).args(args).envs(env.iter().map(|(k, v)| (k, v)));
        #[cfg(test)]
        let secs = slow_cap(&self.top).map_or(secs, |c| c.min(secs));
        run_capped(cmd, stdin.map(str::to_owned), Duration::from_secs(secs))
    }

    /// `git -C dir` with the hardened set; the exit code is the caller's to read.
    pub fn run(&self, dir: &str, args: &[&str], stdin: Option<&str>, secs: u64) -> Result<ExecOutput, String> {
        let hooks = format!("core.hooksPath={}", self.no_hooks.display());
        let mut all: Vec<&str> = vec!["-C", dir];
        all.extend(fixed(&hooks));
        if !self.own_ssh() {
            all.extend(["-c", "core.sshCommand=ssh -o BatchMode=yes"]);
        }
        // a test's rewrite of origin's address to a bare repo reaches only what talks to origin, never what reads the address
        if matches!(args.first(), Some(&"push" | &"ls-remote")) {
            for e in &self.extra {
                all.extend(["-c", e.as_str()]);
            }
        }
        all.extend(crate::git::ignore_dirty(args));
        #[cfg(test)]
        crate::git::HANDED.lock().unwrap_or_else(|e| e.into_inner()).push((dir.into(), all.iter().map(|a| a.to_string()).collect()));
        let off = self.filters_off(dir)?;
        self.run_env(&self.hooks, "git", &all, stdin, secs, &off)
    }

    /// Variables that switch off each filter driver of the config git would use in `dir`, of any scope: the host's git runs no filter.
    /// By the environment, as the name of a driver may hold any character. An older git does not read them: refused where there is one.
    fn filters_off(&self, dir: &str) -> Result<Vec<(String, String)>, String> {
        filters_off(|probe| self.run_env(&self.hooks, "git", &["-C", dir, "config", "--list", "--name-only", "-z"], None, READ_SECS, probe))
    }

    /// The index as it is now, and its time, for `put_index_back`: a plain file of at most `INDEX_CAP`, and no link is followed.
    pub fn saved_index(&self) -> Result<SavedIndex, String> {
        index_at(&self.gitdir.join("index")).ok_or_else(|| tr("Không đọc được index của git", "git's index cannot be read"))
    }

    /// Writes `before` back under git's own lock, so never beside a git that writes the index, and only while the index is still
    /// `left`, as the host's own command left it: what another git staged since is kept. What the owner stages just before or after the host's own
    /// `add` takes git's lock may still be unstaged; the files stay. Its time too: from it git tells which files
    /// to read again.
    pub fn put_index_back(&self, (bytes, time): &SavedIndex, left: &SavedIndex) -> Result<(), String> {
        use std::io::Write;
        let (at, lock) = (self.gitdir.join("index"), self.gitdir.join("index.lock"));
        let said = |e: String| tr(format!("Không bỏ được file khỏi index, chúng vẫn đang staged: {e}"), format!("The files could not be unstaged and stay staged: {e}"));
        let mut file = std::fs::File::create_new(&lock).map_err(|e| said(e.to_string()))?;
        let written = match index_at(&at) {
            Some((now, _)) if now == left.0 => file.write_all(bytes).and_then(|_| file.set_modified(*time)).map_err(|e| e.to_string()),
            _ => Err(tr("index đã đổi trong lúc đó", "the index has changed meanwhile")),
        };
        drop(file);
        written.and_then(|_| std::fs::rename(&lock, &at).map_err(|e| e.to_string())).map_err(|e| {
            let _ = std::fs::remove_file(&lock);
            said(e)
        })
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
    /// IKE-401: the app's git drops what steers git and keeps the owner's ssh and askpass.
    #[test]
    fn the_apps_git_keeps_the_owners_ssh_and_askpass_and_drops_what_steers() {
        for name in ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_CONFIG_COUNT", "git_dir", "CLAUDECODE"] {
            assert!(super::steers_the_app(name), "{name}");
        }
        for name in ["GIT_ASKPASS", "SSH_ASKPASS", "GIT_SSH", "GIT_SSH_COMMAND", "GIT_CONFIG_GLOBAL", "PATH", "SSH_AUTH_SOCK"] {
            assert!(!super::steers_the_app(name), "{name}");
        }
    }

    /// IKE-398: the names of a listing, judged by text alone.
    #[test]
    fn an_index_entry_that_is_not_a_path_of_the_worktree_is_named() {
        let entry = |mode: &str, path: &str| format!("{mode} 0123456789012345678901234567890123456789 0\t{path}\0");
        let ok = entry("100644", "a.txt") + &entry("160000", "lib/mod") + &entry("100644", "a\\b c..d");
        assert_eq!(super::listed_submodules(&ok), Ok(vec!["lib/mod"]));
        for bad in ["/x", "\\x", "..", "../x", "a/../x", "a\\..\\x"] {
            for mode in ["100644", "120000", "160000"] {
                assert_eq!(super::listed_submodules(&(entry("100644", "a") + &entry(mode, bad))), Err(".git/index"), "{mode} {bad:?}");
            }
        }
        for name in ["C:/x", "c:x", "a:notes.txt"] {
            assert_eq!(super::listed_submodules(&entry("100644", name)).is_err(), cfg!(windows), "{name}");
        }
        assert_eq!(super::listed_submodules("no tab\0"), Err(".git/index"));
        assert_eq!(super::listed_submodules(&entry("160000", "m\u{fffd}")), Err("m\u{fffd}"));
    }

    /// IKE-398: an object folder list is judged by the text of its entries. The forms git writes pass, those of Windows too, and a local
    /// folder it names.
    #[test]
    fn an_object_folder_list_is_judged_by_the_text_of_its_entries() {
        let dir = std::env::temp_dir().join(format!("iketerm-objects-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("info")).unwrap();
        std::fs::create_dir_all(dir.join("step/info")).unwrap();
        std::fs::write(dir.join("step/info/alternates"), "\n# none\n../not-there\n").unwrap();
        let judge = |list: &str| {
            std::fs::write(dir.join("info/alternates"), list).unwrap();
            super::alternates_refusal(dir.clone(), "list")
        };
        let rooted = if cfg!(windows) { "# c\r\n" } else { "# c\r\n\r\n/x/.git/objects\r\n" };
        for list in ["C:/x/.git/objects\n", "C:/x/.git/objects\r\n", "../../../lender/.git/objects\n", rooted, "step\n"] {
            assert_eq!(judge(list), None, "{list:?}");
        }
        assert!(judge("step/./x\n").is_some());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// IKE-398: the config entries of a submodule, and the ref storage value, by key and value.
    #[test]
    fn a_config_entry_is_judged_by_its_key_and_value() {
        for (key, value, away) in [
            ("include.path", "x", true),
            ("includeif.gitdir:/x/.path", "x", true),
            ("core.worktree", "../../../mod", false),
            ("extensions.refstorage", "files", false),
            ("core.bare", "false", false),
        ] {
            assert_eq!(super::points_away(key, value), away, "{key} {value}");
        }
    }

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
        assert!(small_file(&fifo, true).is_err());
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
    fn a_command_that_ran_over_its_time_is_said_in_words() {
        let out = ExecOutput { code: None, stdout: String::new(), stderr: String::new() };
        assert!(ok_within("git diff", out, usize::MAX).unwrap_err().contains("git diff "));
    }

    #[test]
    fn the_allowlist_takes_what_real_repos_set_and_nothing_that_runs_a_program_or_moves_the_push() {
        for k in [
            "core.hookspath", "extensions.refstorage", "extensions.objectformat", "user.username", "blame.ignorerevsfile", "branch.main.remote",
            "branch.fix/a.vscode-merge-base", "branch.x.base", "lfs.repositoryformatversion", "lfs.https://h.invalid/r.git/info/lfs.access", "lfs.https://h.invalid/r.git/info/lfs.locksverify", "remote.origin.url", "remote.upstream.url", "remote.my_fork-2.fetch",
            "remote.origin.gh-resolved", "remote.origin.glab-resolved-head", "remote.origin.glab-resolved-base",
        ] {
            assert!(allowed(k), "{k}");
        }
        for k in [
            "remote.https://github.com/o/r.git.url", "remote.host/o.url", "remote..url", "remote.origin.pushurl", "remote.origin.receivepack",
            "remote.origin.uploadpack", "remote.origin.proxy", "remote.origin.vcs", "remote.origin.promisor", "remote.origin.partialclonefilter",
            "remote.origin.mirror", "remote.origin.push", "branch.main.pushremote", "extensions.partialclone", "url.https://x/.insteadof",
            "credential.helper", "filter.lfs.clean", "include.path", "includeif.gitdir:/x.path", "core.sshcommand", "core.worktree", "core.fsmonitor",
            "remote.pushdefault", "branch.autosetupmerge", "lfs.url", "lfs.storage", "lfs.access", "lfs..access", "lfs.locksverify", "lfs.https://h.invalid/r.url",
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
        #[cfg(unix)]
        for dir in [&inside, &outside] {
            std::fs::set_permissions(dir.join(name), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        }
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

    #[cfg(unix)]
    #[test]
    fn the_hosts_git_is_given_the_path_of_the_folder_asked_where_the_top_is_home() {
        let root = scratch("home");
        std::fs::create_dir_all(root.join("repo/sub")).unwrap();
        assert!(std::process::Command::new("git").args(["init", "-q"]).current_dir(root.join("repo")).status().unwrap().success());
        let repo = std::fs::canonicalize(root.join("repo")).unwrap();
        let folder = repo.join("sub");
        let own = folder.join("bin");
        let raw = format!("{}:{}", own.display(), std::env::var("PATH").unwrap());
        TEST_HOME.set(Some(repo));
        let opened = crate::pty::test_login::with(raw, || open(&root.join("data"), folder.to_str().unwrap()));
        TEST_HOME.set(None);
        let Ok(Opened::Ready(git)) = opened else { panic!("not opened") };
        assert!(!git.path.contains(&own), "{:?}", git.path);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn a_file_that_cannot_be_started_is_passed_over() {
        use std::os::unix::fs::PermissionsExt;
        let root = scratch("startable");
        let dirs = [root.join("folder"), root.join("plain"), root.join("bin")];
        for name in ["gh", "bwrap"] {
            // a folder of the name, then a file with no execute bit, then the one the system starts
            std::fs::create_dir_all(dirs[0].join(name)).unwrap();
            for (dir, mode) in [(&dirs[1], 0o644), (&dirs[2], 0o755)] {
                std::fs::create_dir_all(dir).unwrap();
                std::fs::write(dir.join(name), "").unwrap();
                std::fs::set_permissions(dir.join(name), std::fs::Permissions::from_mode(mode)).unwrap();
            }
            assert_eq!(find_program(name, &dirs, &root), Ok(dirs[2].join(name)));
            assert!(find_program(name, &dirs[..2], &root).is_err());
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    // ---- IKE-303 (H2d): a `.git` file and a `commondir` are someone else's text ----

    fn scratch(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("iketerm-hardened-ptr-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn put(p: &Path, text: &str) {
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, text).unwrap();
    }

    /// A main repo `main` and a linked worktree `wt` as git writes them (`gitdir` back-reference and `commondir`).
    fn linked(root: &Path) -> (PathBuf, PathBuf, PathBuf) {
        let (main, wt) = (root.join("main"), root.join("wt"));
        let admin = main.join(".git/worktrees/wt");
        std::fs::create_dir_all(&wt).unwrap();
        put(&admin.join("commondir"), "../..\n");
        put(&admin.join("gitdir"), &format!("{}\n", wt.join(".git").display()));
        put(&wt.join(".git"), &format!("gitdir: {}\n", admin.display()));
        (main, wt, admin)
    }

    #[test]
    fn a_path_written_in_a_repo_is_taken_in_the_shapes_that_have_one_reading() {
        for windows in [false, true] {
            for path in ["a", "a/b c/\u{e9}", "../a", "../../a/b", "a..b/..c"] {
                assert!(shape(path, false, windows) && shape(path, true, windows), "{path}");
            }
            for path in ["..", "../..", "a/", "../../a/"] {
                assert!(shape(path, true, windows) && !shape(path, false, windows), "{path}");
            }
            assert!(!shape("a/./b", false, windows) && !shape("a/./b", true, windows));
        }
        assert!(shape("/a/b", false, false) && shape("/a/b", true, false));
        assert!(shape("C:/a/b", false, true) && shape("C:/a/b", true, true));
        assert!(shape("//host/share/a", true, true) && !shape("//host/share/a", false, true));
    }

    #[cfg(unix)]
    #[test]
    fn two_dots_count_only_from_a_folder_that_is_its_own_real_path() {
        let root = canonical(&scratch("dots")).unwrap();
        std::fs::create_dir_all(root.join("d/e")).unwrap();
        std::os::unix::fs::symlink("d/e", root.join("lnk")).unwrap();
        assert!(plain_path(&root.join("d/e"), "../x", false) && plain_path(&root.join("lnk"), "x", false));
        assert!(!plain_path(&root.join("lnk"), "../x", false) && !plain_path(&root.join("lnk"), "..", true));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn only_a_file_that_is_not_there_is_taken_for_missing() {
        use std::os::unix::fs::PermissionsExt;
        let root = scratch("unseen");
        let closed = root.join("closed");
        put(&closed.join("x"), "");
        assert!(matches!(look(&root.join("none")), Ok(None)) && matches!(look(&closed.join("x/y")), Ok(None)));
        assert_eq!(small_file(&root.join("none"), false), Ok(None));
        let allow = |mode| std::fs::set_permissions(&closed, std::fs::Permissions::from_mode(mode)).unwrap();
        allow(0o000);
        let seen = (look(&closed.join("x")).is_err(), small_file(&closed.join("x"), false).is_err(), !followed(&closed.join("x")));
        allow(0o755);
        // root looks into it all the same
        // SAFETY: a plain question about this process
        if unsafe { libc::geteuid() } != 0 {
            assert_eq!(seen, (true, true, true));
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn a_way_is_judged_link_by_link_and_links_that_go_round_end_it() {
        use std::os::unix::fs::symlink;
        let root = canonical(&scratch("way")).unwrap();
        put(&root.join("dir/file"), "");
        symlink("dir", root.join("plain")).unwrap();
        symlink("loop", root.join("loop")).unwrap();
        assert!(followed(&root.join("plain/file")) && followed(&root.join("none/x")) && !followed(&root.join("loop/x")));
        // each link and its target is shown to the judge, and what it refuses ends the way
        let judge = |link: &Path, to: &Path| Err((link.to_path_buf(), to.to_path_buf()));
        assert_eq!(walk(&root.join("plain/file"), &judge, &|_| Default::default()), Err((root.join("plain"), PathBuf::from("dir"))));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn only_a_local_plain_path_passes_whatever_the_platform() {
        for ok in ["/srv/r/.git", "../x/.git", "C:/Users/x/.git", r"C:\Users\x\.git", r"\\?\C:\Users\x", r"\\?\c:", "rel/dir", "", "/", r"\x"] {
            assert!(is_local_path(ok), "{ok}");
        }
        for bad in [
            r"\\evil\share", "//evil/share", r"\/evil/share", r"/\evil\share", r"\\evil", "//evil", r"\\?\UNC\evil\share", r"\\?\unc\evil\share", r"\\.\pipe\x",
            r"\\.\C:\x", r"\\?\GLOBALROOT\Device\x", r"\\?\Volume{1}\x", r"\\?\C", r"\??\UNC\evil\share", r"  \\evil\share", "//?/UNC/evil/share", "//./pipe/x",
        ] {
            assert!(!is_local_path(bad), "{bad}");
        }
    }

    #[test]
    fn a_gitdir_that_points_to_a_repo_outside_is_not_followed() {
        let root = scratch("outside");
        let other = root.join("other");
        std::fs::create_dir_all(other.join(".git")).unwrap();
        let a = root.join("a");
        put(&a.join(".git"), &format!("gitdir: {}\n", other.join(".git").display()));
        assert!(git_dirs(&a).is_err());
        assert_eq!(repo_dirs(&a), None);
        // relative, too
        put(&a.join(".git"), "gitdir: ../other/.git\n");
        assert!(git_dirs(&a).is_err());
        // a plain repo still opens
        std::fs::create_dir_all(a.join("sub")).unwrap();
        std::fs::remove_file(a.join(".git")).unwrap();
        std::fs::create_dir_all(a.join(".git")).unwrap();
        assert!(git_dirs(&a.join("sub")).is_ok());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_gitdir_or_commondir_that_is_a_unc_or_device_path_is_refused() {
        let root = scratch("unc");
        let a = root.join("a");
        for bad in [r"\\evil\share\x", "//evil/share/x", r"\\?\UNC\evil\share\x", r"\\.\pipe\x", r"\\?\GLOBALROOT\x"] {
            put(&a.join(".git"), &format!("gitdir: {bad}\n"));
            assert!(git_dirs(&a).is_err(), "{bad}");
            assert_eq!(repo_dirs(&a), None, "{bad}");
            let (_, wt, admin) = linked(&root);
            put(&admin.join("commondir"), &format!("{bad}\n"));
            assert!(git_dirs(&wt).is_err(), "commondir {bad}");
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_linked_worktree_opens_and_its_common_folder_is_the_mains_git_folder() {
        let root = scratch("linked");
        let (main, wt, admin) = linked(&root);
        let (top, gitdir, common) = git_dirs(&wt).unwrap();
        assert_eq!((top, gitdir), (wt.clone(), admin.clone()));
        assert_eq!(std::fs::canonicalize(common).unwrap(), std::fs::canonicalize(main.join(".git")).unwrap());
        std::fs::create_dir_all(main.join(".git")).unwrap();
        let (t, c) = repo_dirs(&wt).unwrap();
        assert_eq!((t, c), (std::fs::canonicalize(&wt).unwrap(), std::fs::canonicalize(main.join(".git")).unwrap()));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_worktree_whose_folder_does_not_name_it_back_or_whose_commondir_leaves_the_store_is_refused() {
        let root = scratch("backref");
        let (_, wt, admin) = linked(&root);
        assert!(git_dirs(&wt).is_ok());
        // no `gitdir` file in the target
        let back = std::fs::read_to_string(admin.join("gitdir")).unwrap();
        std::fs::remove_file(admin.join("gitdir")).unwrap();
        assert!(git_dirs(&wt).is_err(), "no back-reference");
        // a back-reference to another worktree
        put(&admin.join("gitdir"), &format!("{}\n", root.join("elsewhere/.git").display()));
        assert!(git_dirs(&wt).is_err(), "back-reference to another folder");
        put(&admin.join("gitdir"), &back);
        assert!(git_dirs(&wt).is_ok());
        // a commondir that is not the folder holding `worktrees/`
        let other = root.join("other");
        std::fs::create_dir_all(other.join(".git")).unwrap();
        put(&admin.join("commondir"), &format!("{}\n", other.join(".git").display()));
        assert!(git_dirs(&wt).is_err(), "commondir outside");
        put(&admin.join("commondir"), "..\n");
        assert!(git_dirs(&wt).is_err(), "commondir is the store");
        // a target that is not under `worktrees/`
        put(&admin.join("commondir"), "../..\n");
        let moved = root.join("main/.git/other/wt");
        std::fs::create_dir_all(moved.parent().unwrap()).unwrap();
        std::fs::rename(&admin, &moved).unwrap();
        put(&wt.join(".git"), &format!("gitdir: {}\n", moved.display()));
        assert!(git_dirs(&wt).is_err(), "not in worktrees/");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_git_folder_that_holds_a_commondir_is_refused() {
        let root = scratch("dotdir");
        let a = root.join("a");
        put(&a.join(".git/commondir"), "../elsewhere\n");
        assert!(git_dirs(&a).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_submodule_opens_when_its_git_folder_names_the_worktree_and_not_otherwise() {
        let root = scratch("submodule");
        let sup = root.join("super");
        let sub = sup.join("libs/sub");
        let modules = sup.join(".git/modules/sub");
        std::fs::create_dir_all(&sub).unwrap();
        put(&modules.join("config"), "[core]\n\trepositoryformatversion = 0\n\tworktree = ../../../libs/sub\n");
        put(&sub.join(".git"), "gitdir: ../../.git/modules/sub\n");
        let (top, gitdir, common) = git_dirs(&sub).unwrap();
        assert_eq!(top, sub);
        assert_eq!(std::fs::canonicalize(gitdir).unwrap(), std::fs::canonicalize(&modules).unwrap());
        assert_eq!(std::fs::canonicalize(common).unwrap(), std::fs::canonicalize(&modules).unwrap());
        assert!(repo_dirs(&sub).is_some());
        // the folder names another worktree: refused
        put(&modules.join("config"), "[core]\n\tworktree = ../../../libs/other\n");
        assert!(git_dirs(&sub).is_err());
        // names no worktree at all
        put(&modules.join("config"), "[core]\n\tbare = false\n");
        assert!(git_dirs(&sub).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn a_dot_git_that_is_a_link_or_a_pointer_file_that_is_a_link_is_refused() {
        let root = scratch("links");
        // a `.git` folder that is a link to a repo
        let real = root.join("real");
        std::fs::create_dir_all(real.join(".git")).unwrap();
        let a = root.join("a");
        std::fs::create_dir_all(&a).unwrap();
        std::os::unix::fs::symlink(real.join(".git"), a.join(".git")).unwrap();
        let e = git_dirs(&a).unwrap_err();
        assert!(e.contains("liên kết") || e.contains("is a link"), "{e}");
        assert_eq!(repo_dirs(&a), None);
        // a `.git` file that is a link to a good pointer file: the back-reference would hold through `canonicalize`
        let (_, wt, admin) = linked(&root);
        assert!(git_dirs(&wt).is_ok());
        std::fs::rename(wt.join(".git"), wt.join("pointer")).unwrap();
        std::os::unix::fs::symlink(wt.join("pointer"), wt.join(".git")).unwrap();
        assert!(git_dirs(&wt).is_err(), ".git file as a link");
        std::fs::remove_file(wt.join(".git")).unwrap();
        std::fs::rename(wt.join("pointer"), wt.join(".git")).unwrap();
        assert!(git_dirs(&wt).is_ok());
        // the files of the pointer are read as plain files too
        for f in ["gitdir", "commondir"] {
            let text = std::fs::read_to_string(admin.join(f)).unwrap();
            std::fs::rename(admin.join(f), admin.join("copy")).unwrap();
            std::os::unix::fs::symlink(admin.join("copy"), admin.join(f)).unwrap();
            assert!(git_dirs(&wt).is_err(), "{f} as a link");
            std::fs::remove_file(admin.join(f)).unwrap();
            std::fs::remove_file(admin.join("copy")).unwrap();
            put(&admin.join(f), &text);
        }
        assert!(git_dirs(&wt).is_ok());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn a_pointer_that_goes_through_a_link_below_the_users_own_path_is_refused() {
        let root = scratch("walk");
        let (main, wt, admin) = linked(&root);
        std::os::unix::fs::symlink(&main, root.join("alias")).unwrap();
        // the same folders, spelled through a link the repo's text names
        put(&wt.join(".git"), &format!("gitdir: {}\n", root.join("alias/.git/worktrees/wt").display()));
        assert!(git_dirs(&wt).is_err());
        put(&wt.join(".git"), &format!("gitdir: {}\n", admin.display()));
        assert!(git_dirs(&wt).is_ok());
        put(&wt.join(".git"), "gitdir: ../alias/.git/worktrees/wt\n");
        assert!(git_dirs(&wt).is_err(), "relative");
        // a link in the user's own path (the folder is opened through it) is not asked
        let via = root.join("via");
        std::os::unix::fs::symlink(&wt, &via).unwrap();
        put(&wt.join(".git"), &format!("gitdir: {}\n", admin.display()));
        assert!(git_dirs(&via).is_ok());
        let _ = std::fs::remove_dir_all(&root);
    }

    /// On Unix a folder may be named `\\evil\share\x`: it is real, local and points back, so only the check of the text refuses it.
    #[cfg(unix)]
    #[test]
    #[allow(clippy::join_absolute_paths)] // the name starts with a backslash on purpose: on Unix it is a plain name
    fn a_folder_named_like_a_unc_path_that_otherwise_holds_is_refused_by_its_name() {
        let root = scratch("uncname");
        let top = root.join("worktrees");
        let name = r"\\evil\share\x";
        let admin = top.join(name);
        put(&admin.join("commondir"), "../..\n");
        put(&admin.join("gitdir"), &format!("{}\n", top.join(".git").display()));
        put(&top.join(".git"), &format!("gitdir: {name}\n"));
        assert!(!is_local_path(name));
        assert!(std::fs::canonicalize(top.join(name)).is_ok(), "the folder is there, local");
        assert!(git_dirs(&top).is_err());
        assert_eq!(repo_dirs(&top), None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// git 2.48 writes relative pointers (`worktree.useRelativePaths`).
    #[test]
    fn a_linked_worktree_with_relative_pointers_opens() {
        let root = scratch("relative");
        let (main, wt, admin) = linked(&root);
        put(&wt.join(".git"), "gitdir: ../main/.git/worktrees/wt\n");
        put(&admin.join("gitdir"), "../../../../wt/.git\n");
        let (top, gitdir, common) = git_dirs(&wt).unwrap();
        assert_eq!(top, wt);
        assert_eq!(std::fs::canonicalize(gitdir).unwrap(), std::fs::canonicalize(&admin).unwrap());
        assert_eq!(std::fs::canonicalize(common).unwrap(), std::fs::canonicalize(main.join(".git")).unwrap());
        // a relative back-reference that names another folder
        put(&admin.join("gitdir"), "../../../../other/.git\n");
        assert!(git_dirs(&wt).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_moved_worktree_is_refused_with_the_way_to_repair_it() {
        let root = scratch("moved");
        let (_, wt, _) = linked(&root);
        let moved = root.join("moved");
        std::fs::rename(&wt, &moved).unwrap();
        let e = git_dirs(&moved).unwrap_err();
        assert!(e.contains("git worktree repair"), "{e}");
        let _ = std::fs::remove_dir_all(&root);
    }

    /// A repo made with `--separate-git-dir` has a `.git` file and no `commondir`, and git writes no `core.worktree`: nothing names the
    /// worktree, so it cannot be verified and is refused. It worked before IKE-303; the PM decided to give it up.
    #[test]
    fn a_repo_made_with_a_separate_git_dir_is_refused() {
        let root = scratch("separate");
        let (wt, sep) = (root.join("wt"), root.join("sep.git"));
        let made = Command::new("git").args(["init", "-q", "--separate-git-dir"]).arg(&sep).arg(&wt).output().unwrap();
        assert!(made.status.success(), "{}", String::from_utf8_lossy(&made.stderr));
        assert!(wt.join(".git").is_file());
        let e = git_dirs(&wt).unwrap_err();
        assert!(!e.contains("git worktree repair") && e.contains("git"), "a neutral text, no repair hint: {e}");
        assert_eq!(repo_dirs(&wt), None);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// git drops the line end only: a trailing space is part of the name, and a name that is not there is refused.
    #[test]
    fn a_pointer_with_a_trailing_space_names_another_folder_and_a_crlf_line_end_does_not() {
        let root = scratch("space");
        let (_, wt, admin) = linked(&root);
        // Windows drops a trailing space of a path, so there `admin + " "` names the same folder: the premise holds on Unix only
        if !cfg!(windows) {
            put(&wt.join(".git"), &format!("gitdir: {} \n", admin.display()));
            assert!(git_dirs(&wt).is_err(), "gitdir with a trailing space");
        }
        put(&wt.join(".git"), &format!("gitdir: {}\r\n", admin.display()));
        put(&admin.join("commondir"), "../..\r\n");
        put(&admin.join("gitdir"), &format!("{}\r\n", wt.join(".git").display()));
        assert!(git_dirs(&wt).is_ok(), "CRLF");
        if !cfg!(windows) {
            put(&admin.join("commondir"), "../.. \n");
            assert!(git_dirs(&wt).is_err(), "commondir with a trailing space");
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    /// A `..` that steps back into the user's own path is taken on the canonical folder, not on the spelling that holds a link.
    #[cfg(unix)]
    #[test]
    fn a_step_back_out_of_a_linked_spelling_of_the_users_own_path_checks_the_real_parent() {
        let root = scratch("dotdot");
        let root = std::fs::canonicalize(&root).unwrap();
        std::fs::create_dir_all(root.join("real/x")).unwrap();
        std::os::unix::fs::symlink(root.join("real/x"), root.join("lnk")).unwrap();
        let lnk = root.join("lnk");
        // `lnk/..` is `real`: its `secret` is a link, `root/secret` is a plain folder (the lexical parent)
        std::fs::create_dir_all(root.join("secret")).unwrap();
        std::fs::create_dir_all(root.join("elsewhere")).unwrap();
        std::os::unix::fs::symlink(root.join("elsewhere"), root.join("real/secret")).unwrap();
        assert!(!no_link_below(&[&lnk], &lnk.join("../secret")));
        std::fs::remove_file(root.join("real/secret")).unwrap();
        std::fs::create_dir_all(root.join("real/secret")).unwrap();
        assert!(no_link_below(&[&lnk], &lnk.join("../secret")));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn a_refused_folder_belongs_to_a_repo_only_when_its_text_or_the_repo_names_it() {
        let root = std::fs::canonicalize(scratch("belongs")).unwrap();
        let (main, wt, admin) = linked(&root);
        let common = std::fs::canonicalize(main.join(".git")).unwrap();
        let wt_real = std::fs::canonicalize(&wt).unwrap();
        assert!(!may_belong_to(&root.join("none"), &common), "no .git at all");
        // a moved worktree: its `gitdir:` names a path under the repo's git folder
        std::fs::write(admin.join("gitdir"), "/gone/.git\n").unwrap();
        assert!(git_dirs(&wt).is_err() && may_belong_to(&wt, &common));
        // the repo names the folder, whatever the folder's own text says
        std::fs::write(admin.join("gitdir"), format!("{}\n", wt_real.join(".git").display())).unwrap();
        put(&wt.join(".git"), "gitdir: /elsewhere/x\n");
        assert!(may_belong_to(&wt, &common));
        // nothing names it: a separate git folder of another repo
        std::fs::remove_dir_all(&admin).unwrap();
        assert!(!may_belong_to(&wt, &common));
        // a link, or a `.git` folder with a `commondir`: nothing says where it leads
        let (l, c) = (root.join("l"), root.join("c"));
        std::fs::create_dir_all(&l).unwrap();
        std::os::unix::fs::symlink(&main, l.join(".git")).unwrap();
        put(&c.join(".git/commondir"), "../x\n");
        assert!(may_belong_to(&l, &common) && may_belong_to(&c, &common));
        // a UNC-shaped text is not looked at
        put(&wt.join(".git"), r"gitdir: \\evil\share\x");
        assert!(!may_belong_to(&wt, &common));
        let _ = std::fs::remove_dir_all(&root);
    }
}
