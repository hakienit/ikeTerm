//! The id of a repository (V0-3, IKE-280): the same for every worktree of one repo. Since V1-1 (IKE-305) it is answered on a Việc, computed
//! on each read and never stored; it is not a field of `Task`, not in `hello`, and not in an event. It is a label: no right comes from it.
//!
//! One exception, and one only: the bot's read names a Đội, which keeps repo ids, when each of them is the id of a repo open in the app
//! (IKE-520). It decides whether the Đội's id and name are given, and nothing else.
//!
//! The id is the SHA-256 digest of the normalised `origin` URL; with no `origin` it is the digest of the path of the common git folder
//! (the main worktree's `.git`). It is computed each time and never stored. It reads the repo's `config` file as text and runs no git
//! and no program, so a hostile config (`core.fsmonitor`, an include whose path is a pipe) cannot make the read run or wait.
//! A URL may hold a token: the user, password, query and fragment are dropped before the digest, and the URL itself is never returned,
//! logged or put in an error (this module returns no error text at all).

use crate::git::hardened::{is_local_path, read_regular, repo_dirs};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

/// A config file larger than this is not read: its repo gets the id of its path.
const CONFIG_CAP: u64 = 64 * 1024;

/// 32 lowercase hex characters, the same for every worktree of one repo; `None` for a folder outside any repo (not an error), or one
/// whose `.git` cannot be read as a plain file or folder.
///
/// It is an identifier of owner-written, copy-able text, not a proof of anything: the scheme, port, user and `.git` are dropped, and any
/// repo can set its `origin` to another's URL and so claim the same id. No consumer may grant a right or a scope on it (the one exception
/// is in the module's header).
pub fn repo_id(folder: &Path) -> Option<String> {
    // canonical first: the search for `.git` walks the names of `folder.ancestors()`, so a link to a subfolder would miss the repo
    let folder = canonical_local(folder)?;
    let (_, common) = repo_dirs(&folder)?;
    let remote = read_regular(&common.join("config"), CONFIG_CAP, true)
        .and_then(|b| origin_url(&String::from_utf8_lossy(&b)))
        .and_then(|u| normalize_remote(&u));
    let key = match remote {
        Some(n) => format!("remote\0{n}"),
        None => format!("path\0{}", path_key(&common)),
    };
    Some(format!("{:x}", Sha256::digest(key.as_bytes()))[..32].to_string())
}

/// The main worktree of the repo that `folder` is in (IKE-305): found without running git, as `repo_id` does, so a hostile config cannot make it
/// run anything. The parent of the common git folder when that is named `.git` (a linked worktree gives the main one), else the top folder.
/// Canonical, with the Windows `\\?\` prefix gone; `None` for a folder outside any repo, or one whose path is not text. Two worktrees of one
/// repo give one path. A `.git` file is followed only when the folder it names is local and points back (IKE-303); else the folder is outside any repo.
pub fn main_worktree(folder: &Path) -> Option<String> {
    let folder = canonical_local(folder)?;
    let (top, common) = repo_dirs(&folder)?;
    let main = if common.file_name().is_some_and(|n| n == ".git") { common.parent().map(Path::to_path_buf).unwrap_or(top) } else { top };
    let text = main.to_str()?;
    Some(if cfg!(windows) { strip_verbatim(text) } else { text.to_string() })
}

/// A network path, in any spelling Windows gives one: `\\srv\share`, `\\?\UNC\srv\share`, `\\.\x` and `//srv/share`. `\\?\C:\x` is a local drive.
fn is_network(s: &str) -> bool {
    s.starts_with(r"\\?\UNC\") || (s.starts_with(r"\\") && !s.starts_with(r"\\?\")) || s.starts_with("//")
}

/// The canonical path of `folder`, or `None` when it cannot be made or lies on another machine: a mapped drive (`Z:\repo`) passes `path_ok` and only
/// the canonical form shows `\\?\UNC\...`. Nothing under it is read (no `.git`, no config) once it is refused; the canonicalize itself has
/// touched the share, which only Windows can show (ponytail: the check on the typed path is `path_ok`).
fn canonical_local(folder: &Path) -> Option<PathBuf> {
    let c = std::fs::canonicalize(folder).ok()?;
    (!is_network(c.to_str()?)).then_some(c)
}

/// What a repo path must be before any file is read (V1-8, the guards of `items::repo`): not empty, at most `PATH_MAX` bytes, no control character,
/// and absolute, and not a network path: `\\host\share` and `//host/share` are refused on every platform (a read of one reaches another machine).
pub fn path_ok(path: &str) -> bool {
    text_ok(path) && Path::new(path).is_absolute()
}

/// Every guard of `path_ok` that looks at the text alone, apart so that the Windows spellings are checked on every platform. `is_local_path` refuses
/// all `is_network` does, and the mixed (`\/srv`), lower case (`\\?\unc`) and NT (`\\?\GLOBALROOT`) spellings, which `canonicalize` would open.
fn text_ok(path: &str) -> bool {
    !path.is_empty() && path.len() <= crate::host::store::PATH_MAX && !path.chars().any(char::is_control) && is_local_path(path)
}

/// The main worktree of the repo `path` is in, as the host stores a Việc's repo (`main_worktree`: canonical, the Windows `\\?\` prefix gone), or
/// `None`: a path that is not `path_ok` (nothing is read then), or one outside any repo.
pub fn repo_key(path: &str) -> Option<String> {
    if path_ok(path) { main_worktree(Path::new(path)) } else { None }
}

/// The nearest folder at or above `path` with an entry named `.git`, whatever it is, canonical as the host stores a repo. Nothing in the entry is
/// read and a link is not followed (`symlink_metadata`), so it also stands for a repo whose pointer `repo_key` refuses (`--separate-git-dir`, a
/// `.git` that is a link). A label only (notes): no right may come from it. `None` for a path that is not `path_ok`: nothing is looked at then.
pub fn dot_git_top(path: &str) -> Option<String> {
    if !path_ok(path) {
        return None;
    }
    let c = canonical_local(Path::new(path))?;
    canonical_text(c.ancestors().find(|a| std::fs::symlink_metadata(a.join(".git")).is_ok())?)
}

/// Whether a path names a parent folder anywhere: refused before any read, so a `..` never walks out of a folder that was checked.
fn has_parent_dir(path: &str) -> bool {
    Path::new(path).components().any(|c| c == std::path::Component::ParentDir)
}

/// The canonical path as the host stores and compares it: the Windows `\\?\` prefix gone.
fn canonical_text(canonical: &Path) -> Option<String> {
    let t = canonical.to_str()?;
    Some(if cfg!(windows) { strip_verbatim(t) } else { t.to_string() })
}

/// An approved folder of a workflow use (V2-4, spec 18.1 decision 11): the EXACT folder typed, in its canonical real path (the Windows `\\?\` prefix
/// gone), never the repo's main worktree: approving `/r/sub` stores `/r/sub`. `None`, with no reason and no path, for a path that is not `path_ok`, holds
/// `..`, is a network path in any spelling (typed or canonical), is missing, is not a folder, or is outside any git repo (the same hardened read as a
/// Việc's repo; its result is not kept). Nothing is read when the typed text fails the first guards.
pub fn approved_folder(path: &str) -> Option<String> {
    if !path_ok(path) || has_parent_dir(path) {
        return None;
    }
    let c = canonical_local(Path::new(path))?;
    if !c.is_dir() {
        return None;
    }
    main_worktree(&c)?;
    // the canonical text must pass the same guards as the typed one: a Windows volume-GUID path (`\\?\Volume{..}\x`) is not absolute once the prefix is gone
    canonical_text(&c).filter(|t| path_ok(t))
}

/// The filter of a start from a use (spec 18.1 decision 6): the canonical `cwd` when it lies in `folder` (a text `approved_folder` made), else `None`.
/// Fails closed: both must be `path_ok`, `cwd` holds no `..`, `folder` must still canonicalise to exactly the stored text (renamed, removed or replaced by
/// a link since the save matches nothing), `cwd` must exist and be a folder, and the canonical `cwd` must start with the canonical folder by whole path
/// components (`/a/b` does not hold `/a/bc`). No lowercasing: on a case-sensitive volume that could match another folder. `grant::within` is not
/// reused: it falls back to a text compare when a path is missing.
pub fn folder_holds(folder: &str, cwd: &str) -> Option<String> {
    if !path_ok(folder) || !path_ok(cwd) || has_parent_dir(cwd) {
        return None;
    }
    let f = canonical_local(Path::new(folder))?;
    if canonical_text(&f)? != folder {
        return None;
    }
    let c = canonical_local(Path::new(cwd))?;
    (c.is_dir() && c.starts_with(&f)).then(|| canonical_text(&c)).flatten()
}

/// The canonical path as text: the Windows `\\?\` prefix gone, and lowercase where the file system ignores case (macOS and Windows).
/// ponytail: on a case-sensitive APFS volume two folders that differ only in case get one id.
fn path_key(canonical: &Path) -> String {
    let s = canonical.to_string_lossy();
    let s = if cfg!(windows) { strip_verbatim(&s) } else { s.into_owned() };
    if cfg!(any(target_os = "macos", windows)) { s.to_lowercase() } else { s }
}

/// `\\?\UNC\srv\share` is `\\srv\share`, `\\?\C:\x` is `C:\x`: one spelling for the same folder.
pub(crate) fn strip_verbatim(s: &str) -> String {
    if let Some(r) = s.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{r}")
    } else if let Some(r) = s.strip_prefix(r"\\?\") {
        r.to_string()
    } else {
        s.to_string()
    }
}

/// The first `url` of the section `[remote "origin"]` (name in any case, subsection exact) or of the old `[remote.origin]`, as written
/// (token and all: private). Not followed: `include`, `includeIf`, continuation lines, `url.*.insteadOf`, `pushurl`.
/// ponytail: an `origin` set only in an included file gives the path id.
fn origin_url(config: &str) -> Option<String> {
    let mut in_origin = false;
    for raw in config.lines() {
        let mut line = raw.trim();
        if line.starts_with('[') {
            let end = header_end(line)?;
            in_origin = is_origin(&line[1..end]);
            line = line[end + 1..].trim();
        }
        if !in_origin || line.is_empty() {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else { continue };
        if key.trim().eq_ignore_ascii_case("url") {
            return config_value(value);
        }
    }
    None
}

/// The index of the `]` that closes a section header, outside quotes.
fn header_end(line: &str) -> Option<usize> {
    let (mut quoted, mut escaped) = (false, false);
    for (i, c) in line.char_indices().skip(1) {
        match c {
            _ if escaped => escaped = false,
            '\\' if quoted => escaped = true,
            '"' => quoted = !quoted,
            ']' if !quoted => return Some(i),
            _ => {}
        }
    }
    None
}

/// Whether the inside of a header names the remote `origin`.
fn is_origin(inner: &str) -> bool {
    let Some((name, rest)) = inner.split_once('"') else { return inner.eq_ignore_ascii_case("remote.origin") };
    let Some(sub) = rest.trim_end().strip_suffix('"') else { return false };
    let mut out = String::new();
    let mut chars = sub.chars();
    while let Some(c) = chars.next() {
        out.push(if c == '\\' { chars.next().unwrap_or('\\') } else { c });
    }
    name.trim().eq_ignore_ascii_case("remote") && out == "origin"
}

/// A value as git reads it on one line: trimmed, an unquoted `#` or `;` starts a comment, quotes removed, `\"` and `\\` unescaped.
/// Any other escape makes the value unusable (`None`).
fn config_value(raw: &str) -> Option<String> {
    let (mut out, mut quoted) = (String::new(), false);
    let mut chars = raw.trim().chars();
    while let Some(c) = chars.next() {
        match c {
            '"' => quoted = !quoted,
            '#' | ';' if !quoted => break,
            '\\' => match chars.next()? {
                e @ ('"' | '\\') => out.push(e),
                _ => return None,
            },
            _ => out.push(c),
        }
    }
    Some(out.trim().to_string())
}

/// `host/path` of a remote URL, or `None` when it is not a remote (a local path, `file:`). The scheme, user, password, port, query
/// and fragment are dropped; the host is lowercase; `.git` and the slashes around the path are dropped; the path keeps its case.
fn normalize_remote(url: &str) -> Option<String> {
    let url = url.trim();
    if url.is_empty() || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let (host, path) = if let Some((scheme, rest)) = url.split_once("://") {
        let ok = scheme.starts_with(|c: char| c.is_ascii_alphabetic()) && scheme.chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c));
        if !ok || scheme.eq_ignore_ascii_case("file") {
            return None;
        }
        let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
        // the user and password end at the last `@` of the authority; only then is the host taken
        let auth = &rest[..end];
        let hostport = auth.rsplit_once('@').map_or(auth, |(_, h)| h);
        let host = if hostport.starts_with('[') {
            hostport.find(']').map_or(hostport, |i| &hostport[..=i])
        } else {
            hostport.split(':').next().unwrap_or("")
        };
        (host, &rest[end..])
    } else {
        // scp form `[user[:password]@]host:path`: the user ends at the last `@` before the first `/`
        let head = url.find('/').unwrap_or(url.len());
        let start = url[..head].rfind('@').map_or(0, |i| i + 1);
        let (host, path) = url[start..].split_once(':')?;
        // `C:\x` and `C:/x` are Windows paths: one letter and no user in front. `git@h:o/r` has a user, so `h` is a host.
        let drive = start == 0 && host.len() == 1 && host.bytes().all(|b| b.is_ascii_alphabetic());
        if drive || host.contains(['/', '\\']) {
            return None;
        }
        (host, path)
    };
    // The user and password end at the last `@` of what comes before the first `/`. An `@` left after that means a raw `/` inside the
    // secret ended it early, and part of the secret is in `host` or `path`: no key, so no part of it reaches the digest.
    if host.contains('@') || path.contains('@') {
        return None;
    }
    let path = path.split(['?', '#']).next().unwrap_or("").trim_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path).trim_matches('/');
    if host.is_empty() || path.is_empty() {
        return None;
    }
    Some(format!("{}/{path}", host.to_lowercase()))
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_canonical_text_that_is_no_local_absolute_path_is_refused_like_a_typed_one() {
        // what `canonical_text` makes of a Windows volume-GUID path: the prefix is gone, the rest is not absolute
        for t in [super::strip_verbatim(r"\\?\Volume{0f1e2d3c-0000-0000-0000-000000000000}\repo"), super::strip_verbatim(r"\\?\UNC\srv\share\r")] {
            assert!(!super::path_ok(&t), "{t}");
        }
        assert_eq!(super::strip_verbatim(r"\\?\Volume{0f1e2d3c-0000-0000-0000-000000000000}\repo"), r"Volume{0f1e2d3c-0000-0000-0000-000000000000}\repo");
    }

    use super::*;
    use std::path::PathBuf;

    /// A folder of its own that is removed at the end.
    struct Tmp(PathBuf);
    impl Tmp {
        fn new(name: &str) -> Tmp {
            let d = std::env::temp_dir().join(format!("ikh-repoid-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&d);
            std::fs::create_dir_all(&d).unwrap();
            Tmp(d)
        }
        /// A folder holding `.git/config` with `config` in it: all `repo_id` reads of a repo.
        fn repo(&self, name: &str, config: &str) -> PathBuf {
            let r = self.0.join(name);
            std::fs::create_dir_all(r.join(".git")).unwrap();
            std::fs::write(r.join(".git").join("config"), config).unwrap();
            r
        }
    }
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn origin(url: &str) -> String {
        format!("[core]\n\tbare = false\n[remote \"origin\"]\n\turl = {url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n")
    }

    fn git(dir: &Path, args: &[&str]) {
        let out = std::process::Command::new("git")
            .current_dir(dir)
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .args(["-c", "user.name=t", "-c", "user.email=t@t"])
            .args(args)
            .output()
            .unwrap();
        assert!(out.status.success(), "git {args:?}");
    }

    /// V1-8: the key of a repo is its main worktree's path (a linked worktree and a subfolder give the main one), and a path that is not absolute, is
    /// empty, too long, has a control character or is outside any repo gives none, with no file read.
    #[test]
    fn a_repo_key_is_the_main_worktrees_path_and_a_bad_path_gives_none() {
        let t = Tmp::new("key");
        let r = t.repo("r", "");
        std::fs::create_dir_all(r.join("sub")).unwrap();
        let main = main_worktree(&r).unwrap();
        assert_eq!(repo_key(r.to_str().unwrap()), Some(main.clone()));
        assert_eq!(repo_key(r.join("sub").to_str().unwrap()), Some(main));
        let outside = t.0.join("none");
        std::fs::create_dir_all(&outside).unwrap();
        assert_eq!(repo_key(outside.to_str().unwrap()), None, "a folder outside any repo");
        let long = format!("{}/{}", r.display(), "x".repeat(crate::host::store::PATH_MAX));
        for bad in ["", "relative/path", ".", "/tmp/a\nb", "/tmp/a\u{7}b", r"\\srv\share\repo", "//srv/share/repo", r"\\?\UNC\srv\share\repo", r"\/srv\share", r"/\srv\share", r"\\?\unc\srv\share", r"\\?\GLOBALROOT\Device\Mup\srv\share", long.as_str()] {
            assert_eq!(repo_key(bad), None, "{bad:?}");
            assert!(!path_ok(bad), "{bad:?}");
        }
    }

    /// The Windows spellings of a network path that start neither `\\` nor `//`, or hide behind `\\?\`: refused by their text, before any file call.
    #[test]
    fn a_network_path_in_a_mixed_or_verbatim_spelling_is_refused_by_its_text() {
        let nets = [r"\/srv\share", r"/\srv\share", r"\\?\unc\srv\share", r"\\?\GLOBALROOT\Device\Mup\srv\share"];
        let passed: Vec<&str> = nets.into_iter().filter(|p| text_ok(p) || path_ok(p)).collect();
        assert!(passed.is_empty(), "{passed:?}");
        for local in [r"\\?\C:\repo", r"C:\repo", "C:/repo", "/home/me/repo", "/tmp/a//b"] {
            assert!(text_ok(local), "{local}");
        }
    }

    /// A mapped drive passes `path_ok` and only the canonical result shows the share: `is_network` is the check on it, pure so it runs everywhere. The
    /// canonicalize that makes `\\?\UNC\...` from `Z:\repo` needs Windows; here the verdict on each spelling is proven.
    #[test]
    fn a_canonical_path_on_another_machine_is_told_in_every_spelling_and_a_local_drive_is_not() {
        for net in [r"\\?\UNC\srv\share\repo", r"\\srv\share\repo", r"\\.\pipe\x", "//srv/share/repo"] {
            assert!(is_network(net), "{net}");
            assert!(!path_ok(net), "{net}");
        }
        for local in [r"\\?\C:\repo", r"C:\repo", "/home/me/repo", "/tmp/a//b"] {
            assert!(!is_network(local), "{local}");
        }
        // the verbatim form of a local drive is a path like any other (a canonical path is one): only the network spellings are refused
        assert_eq!(path_ok(r"\\?\C:\repo"), cfg!(windows), "absolute only where a verbatim drive is a drive");
    }

    #[test]
    fn urls_of_one_repo_in_every_form_give_one_key_and_a_secret_never_enters_it() {
        for u in [
            "https://h/o/r",
            "https://h/o/r.git",
            "https://H/o/r/",
            "http://h/o/r",
            "ssh://git@h/o/r.git",
            "ssh://git@h:2222/o/r",
            "ssh://user@h/o/r",
            "git@h:o/r.git",
            "https://user:CANARY@h/o/r",
            "https://user:pa%40ss@h/o/r",
            "git+ssh://user:pw@h/o/r",
            "ssh://user:pw@h:22/o/r",
            "https://CANARY@h/o/r",
            "user:CANARY@h:o/r",
            "CANARY@h:o/r",
            "https://h/o/r?access_token=CANARY",
            "https://h/o/r#CANARY",
            "  https://h/o/r.git\n",
        ] {
            let k = normalize_remote(u).unwrap_or_default();
            assert_eq!(k, "h/o/r", "{u}");
            assert!(!k.contains("CANARY"));
        }
        assert_eq!(normalize_remote("https://h/O/r").as_deref(), Some("h/O/r"), "the path keeps its case");
        assert_eq!(normalize_remote("https://h/o/other").as_deref(), Some("h/o/other"));
        assert_eq!(normalize_remote("ssh://git@[::1]:22/o/r").as_deref(), Some("[::1]/o/r"));
        assert_eq!(normalize_remote("https://user:pw@[::1]:8443/o/r").as_deref(), Some("[::1]/o/r"));
        // a raw `/` inside a secret ends the user early: the URL is no key, and no part of the secret is in a key
        for u in ["https://user:CAN/ARY@h/o/r", "user:CAN/ARY@h:o/r", "https://user:CAN?ARY@h/o/r", "https://user:CAN#ARY@h/o/r", "ssh://git@h/o/r@x"] {
            assert_eq!(normalize_remote(u), None, "{u}");
        }
    }

    /// A secret with a `/` in it gives the path id, the same as the repo with no remote; nothing of it is in the id.
    #[test]
    fn a_secret_with_a_slash_in_a_url_gives_the_path_id() {
        let t = Tmp::new("slash");
        let plain = repo_id(&t.repo("r", &origin("https://h/o/r"))).unwrap();
        for u in ["https://user:CAN/ARY@h/o/r", "user:CAN/ARY@h:o/r"] {
            let id = repo_id(&t.repo("r", &origin(u))).unwrap();
            let no_remote = repo_id(&t.repo("r", "")).unwrap();
            assert_ne!(id, plain, "{u}");
            assert_eq!(id, no_remote, "{u}");
            assert!(!id.contains("CAN") && !id.contains("ARY"));
        }
    }

    #[test]
    fn a_url_that_is_not_a_remote_has_no_key() {
        for u in ["", "  ", "/srv/r.git", "file:///srv/r", "FILE:///srv/r", "C:\\r", "C:/r", "../r", "r", "https://", "https://h", "https://h/", "git@h:", "git@h:.git", "h:o/r", "ht tp://h/o/r", "1ab://h/o/r", "\\\\?\\C:\\r", "https://h/o/r\u{0}x"] {
            assert_eq!(normalize_remote(u), None, "{u:?}");
        }
    }

    #[test]
    fn the_origin_url_is_read_from_the_config_text_and_nothing_else_is_followed() {
        let o = |c: &str| origin_url(c);
        assert_eq!(o(&origin("https://h/o/r")).as_deref(), Some("https://h/o/r"));
        assert_eq!(o("[REMOTE \"origin\"]\nURL=https://h/o/r\n").as_deref(), Some("https://h/o/r"));
        assert_eq!(o("[remote.origin]\n\turl = https://h/o/r\n").as_deref(), Some("https://h/o/r"));
        assert_eq!(o("[remote \"origin\"] url = https://h/o/r\n").as_deref(), Some("https://h/o/r"), "a key on the header line");
        assert_eq!(o("[remote \"origin\"]\n\turl = \"https://h/o/r\" # mine\n").as_deref(), Some("https://h/o/r"));
        assert_eq!(o("[remote \"origin\"]\n\turl = https://h/o/r ; x\n\turl = https://h/other\n").as_deref(), Some("https://h/o/r"), "the first url");
        assert_eq!(o("[remote \"upstream\"]\n\turl = https://h/o/r\n"), None, "another remote is not origin");
        assert_eq!(o("[remote \"Origin\"]\n\turl = https://h/o/r\n"), None, "the subsection is exact");
        assert_eq!(o("[remote \"origin\"]\n\tpushurl = https://h/o/r\n"), None);
        assert_eq!(o("[include]\n\tpath = /etc/more\n[includeIf \"gitdir:/\"]\n\tpath = /etc/more\n"), None, "includes are not followed");
        assert_eq!(o("[remote \"origin\"]\n\turl = a\\xb\n"), None, "a bad escape is no value");
        assert_eq!(o("[remote \"origin\n\turl = https://h/o/r\n"), None, "a header that never closes");
        assert_eq!(o("[core]\n\turl = https://h/o/r\n"), None, "url of another section");
    }

    #[test]
    fn two_spellings_of_one_path_give_one_id_and_the_id_is_stable() {
        let t = Tmp::new("spell");
        let r = t.repo("r", "");
        let id = repo_id(&r).unwrap();
        assert_eq!(id.len(), 32);
        assert!(id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
        assert_eq!(repo_id(&r).as_deref(), Some(id.as_str()), "the same between calls");
        assert_eq!(repo_id(&r.join("")).as_deref(), Some(id.as_str()));
        assert_eq!(repo_id(&PathBuf::from(format!("{}{}", r.display(), std::path::MAIN_SEPARATOR))).as_deref(), Some(id.as_str()), "a trailing separator");
        std::fs::create_dir_all(r.join("a").join("b")).unwrap();
        assert_eq!(repo_id(&r.join("a").join("b")).as_deref(), Some(id.as_str()), "a subfolder");
        assert_eq!(repo_id(&r.join("a").join("..")).as_deref(), Some(id.as_str()), "a dot-dot");
        assert_eq!(repo_id(&r.join("a").join("..").join("a").join("b")).as_deref(), Some(id.as_str()));
        #[cfg(any(target_os = "macos", windows))]
        {
            let upper = PathBuf::from(r.to_string_lossy().to_uppercase());
            assert_eq!(repo_id(&upper).as_deref(), Some(id.as_str()), "another letter case on a file system that ignores it");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_link_to_a_repo_or_to_its_subfolder_gives_the_id_of_the_repo() {
        let t = Tmp::new("link");
        let r = t.repo("r", &origin("https://h/o/r"));
        std::fs::create_dir_all(r.join("sub")).unwrap();
        let id = repo_id(&r).unwrap();
        std::os::unix::fs::symlink(&r, t.0.join("to-repo")).unwrap();
        std::os::unix::fs::symlink(r.join("sub"), t.0.join("to-sub")).unwrap();
        assert_eq!(repo_id(&t.0.join("to-repo")), Some(id.clone()));
        assert_eq!(repo_id(&t.0.join("to-sub")), Some(id.clone()));
        // a `.git` that is itself a link is not followed (IKE-303): git never writes one, and where it leads is not the repo's own folder
        let real = t.0.join("real-git");
        std::fs::create_dir_all(&real).unwrap();
        std::fs::write(real.join("config"), origin("https://h/o/r")).unwrap();
        std::fs::create_dir_all(t.0.join("l")).unwrap();
        std::os::unix::fs::symlink(&real, t.0.join("l").join(".git")).unwrap();
        assert_eq!(repo_id(&t.0.join("l")), None, "a `.git` link is refused");
        // a `config` that is a link is followed (`read_regular(.., true)`: a linked worktree or a dotfile manager may link it), and a link
        // to a pipe does not hold the read
        let c = t.repo("c", "");
        let target = t.0.join("config-target");
        std::fs::write(&target, origin("https://h/o/r")).unwrap();
        std::fs::remove_file(c.join(".git").join("config")).unwrap();
        std::os::unix::fs::symlink(&target, c.join(".git").join("config")).unwrap();
        assert_eq!(repo_id(&c), Some(id), "a linked config is read");
        let fifo = std::ffi::CString::new(t.0.join("config-pipe").to_string_lossy().as_bytes()).unwrap();
        // SAFETY: `fifo` is a valid NUL-terminated path for the whole call.
        assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);
        std::fs::remove_file(c.join(".git").join("config")).unwrap();
        std::os::unix::fs::symlink(t.0.join("config-pipe"), c.join(".git").join("config")).unwrap();
        assert!(repo_id(&c).is_some(), "a link to a pipe: the path id, no wait");
    }

    #[test]
    fn a_worktree_made_or_moved_by_git_and_its_subfolder_share_the_id_of_the_main_worktree() {
        let t = Tmp::new("wt");
        for (name, remote) in [("with", true), ("without", false)] {
            let main = t.0.join(name);
            std::fs::create_dir_all(&main).unwrap();
            git(&main, &["init", "-q"]);
            if remote {
                git(&main, &["remote", "add", "origin", "https://user:CANARY@h/o/r.git"]);
            }
            git(&main, &["commit", "-q", "--allow-empty", "-m", "a"]);
            let id = repo_id(&main).unwrap();
            let wt = t.0.join(format!("{name}-wt"));
            git(&main, &["worktree", "add", "-q", "-b", "w", &wt.to_string_lossy()]);
            std::fs::create_dir_all(wt.join("sub")).unwrap();
            assert_eq!(repo_id(&wt), Some(id.clone()), "{name}: linked worktree");
            assert_eq!(repo_id(&wt.join("sub")), Some(id.clone()), "{name}: its subfolder");
            let moved = t.0.join(format!("{name}-moved"));
            git(&main, &["worktree", "move", &wt.to_string_lossy(), &moved.to_string_lossy()]);
            assert_eq!(repo_id(&moved), Some(id.clone()), "{name}: after git worktree move");
            git(&main, &["checkout", "-q", "-b", "other"]);
            git(&main, &["commit", "-q", "--allow-empty", "-m", "b"]);
            assert_eq!(repo_id(&main), Some(id), "{name}: after a commit and a branch");
            if remote {
                assert_eq!(repo_id(&main), repo_id(&t.repo("plain", &origin("https://h/o/r"))), "the secret is not in the id");
            }
        }
    }

    #[test]
    fn repos_differ_by_remote_or_by_path_and_a_folder_outside_a_repo_has_no_id() {
        let t = Tmp::new("differ");
        let a = repo_id(&t.repo("a", &origin("https://h/o/a"))).unwrap();
        let b = repo_id(&t.repo("b", &origin("https://h/o/b"))).unwrap();
        assert_ne!(a, b);
        assert_eq!(a, repo_id(&t.repo("a2", &origin("git@H:o/a.git"))).unwrap(), "two clones of one origin");
        assert_ne!(repo_id(&t.repo("n1", "")), repo_id(&t.repo("n2", "")), "no remote: different paths");
        assert_ne!(repo_id(&t.repo("n1", "")), Some(a), "the path id is no remote id");
        let out = t.0.join("plain");
        std::fs::create_dir_all(&out).unwrap();
        assert_eq!(repo_id(&out), None);
        assert_eq!(repo_id(&t.0.join("missing")), None);
    }

    #[test]
    fn only_origin_counts_and_a_repo_without_it_takes_the_id_of_its_path() {
        let t = Tmp::new("origin");
        let both = |up: &str| format!("{}[remote \"upstream\"]\n\turl = {up}\n", origin("https://h/o/r"));
        let one = repo_id(&t.repo("x", &both("https://h/up/1"))).unwrap();
        assert_eq!(repo_id(&t.repo("x", &both("https://h/up/2"))), Some(one.clone()), "upstream changes nothing");
        assert_eq!(Some(one), repo_id(&t.repo("y", &origin("https://h/o/r"))));
        let only_up = "[remote \"upstream\"]\n\turl = https://h/up/1\n";
        let up = repo_id(&t.repo("u", only_up)).unwrap();
        assert_eq!(repo_id(&t.repo("u", &format!("{only_up}[remote \"other\"]\n\turl = https://h/z\n"))), Some(up.clone()), "the path decides");
        assert_ne!(repo_id(&t.repo("u2", only_up)), Some(up.clone()), "another path, another id");
        // moving the main worktree changes the id of a repo with no origin
        std::fs::rename(t.0.join("u"), t.0.join("moved")).unwrap();
        assert_ne!(repo_id(&t.0.join("moved")), Some(up));
        // origin that is a local path: the path id
        assert_ne!(repo_id(&t.repo("l1", &origin("/srv/r.git"))), repo_id(&t.repo("l2", &origin("/srv/r.git"))));
    }

    #[test]
    fn reading_the_id_runs_no_program_named_by_the_config() {
        let t = Tmp::new("fsm");
        let marker = t.0.join("marker");
        let script = t.0.join("hook.sh");
        std::fs::write(&script, format!("#!/bin/sh\ntouch '{}'\n", marker.display())).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let cfg = format!("[core]\n\tfsmonitor = {}\n\thooksPath = {}\n[credential]\n\thelper = {}\n{}", script.display(), t.0.display(), script.display(), origin("https://h/o/r"));
        let r = t.repo("r", &cfg);
        assert!(repo_id(&r).is_some());
        assert!(!marker.exists(), "nothing was run");
    }

    #[test]
    fn a_hostile_config_is_read_as_text_only() {
        let t = Tmp::new("hostile");
        let plain = repo_id(&t.repo("plain", &origin("https://h/o/r"))).unwrap();
        // insteadOf is not applied
        let rewritten = format!("[url \"https://evil/\"]\n\tinsteadOf = https://h/\n{}", origin("https://h/o/r"));
        assert_eq!(repo_id(&t.repo("rw", &rewritten)), Some(plain.clone()));
        // an include is not followed: an origin that only an included file sets is not seen
        let inc = t.0.join("inc.cfg");
        std::fs::write(&inc, origin("https://h/o/r")).unwrap();
        let included = repo_id(&t.repo("inc", &format!("[include]\n\tpath = {}\n[includeIf \"gitdir:/\"]\n\tpath = {}\n", inc.display(), inc.display()))).unwrap();
        assert_ne!(included, plain, "the include was not followed");
        // huge and binary files: no panic, the path id
        let huge = repo_id(&t.repo("huge", &format!("{}{}", " ".repeat(70 * 1024), origin("https://h/o/r")))).unwrap();
        assert_ne!(huge, plain);
        let bin = t.repo("bin", "");
        std::fs::write(bin.join(".git").join("config"), [0u8, 159, 146, 150, b'\n', 255, 0, b'[', b'r', 0xc3]).unwrap();
        assert!(repo_id(&bin).is_some());
        // a `.git` file naming another repo's folder does not take that repo's id (IKE-303): that repo does not point back
        let other = t.repo("other", &origin("https://h/o/other"));
        let pointing = t.0.join("pointing");
        std::fs::create_dir_all(&pointing).unwrap();
        std::fs::write(pointing.join(".git"), format!("gitdir: {}\n", other.join(".git").display())).unwrap();
        assert_eq!(repo_id(&pointing), None);
        assert_eq!(main_worktree(&pointing), None);
        // a `.git` file that is not a pointer, or points nowhere: no id, no panic
        std::fs::write(pointing.join(".git"), "garbage").unwrap();
        assert_eq!(repo_id(&pointing), None);
        std::fs::write(pointing.join(".git"), "gitdir: /no/such/place\n").unwrap();
        assert_eq!(repo_id(&pointing), None);
        let big = t.0.join("big");
        std::fs::create_dir_all(&big).unwrap();
        std::fs::write(big.join(".git"), "x".repeat(70 * 1024)).unwrap();
        assert_eq!(repo_id(&big), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_pipe_in_place_of_a_git_file_or_a_config_does_not_hold_the_read() {
        let t = Tmp::new("fifo");
        let mkfifo = |p: &Path| {
            let c = std::ffi::CString::new(p.to_string_lossy().as_bytes()).unwrap();
            // SAFETY: `c` is a valid NUL-terminated path for the whole call.
            assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o600) }, 0);
        };
        let a = t.0.join("a");
        std::fs::create_dir_all(&a).unwrap();
        mkfifo(&a.join(".git"));
        assert_eq!(repo_id(&a), None, "a pipe as .git");
        let b = t.repo("b", "");
        std::fs::remove_file(b.join(".git").join("config")).unwrap();
        mkfifo(&b.join(".git").join("config"));
        assert!(repo_id(&b).is_some(), "a pipe as config: the path id");
        let c = t.repo("c", "");
        mkfifo(&c.join(".git").join("commondir"));
        assert_eq!(repo_id(&c), None, "a pipe as commondir");
    }

    #[test]
    fn two_worktrees_of_one_repo_give_the_one_main_worktree_and_a_folder_outside_a_repo_gives_none() {
        let t = Tmp::new("main-wt");
        let main = t.0.join("main");
        std::fs::create_dir_all(main.join("sub")).unwrap();
        git(&main, &["init", "-q"]);
        git(&main, &["commit", "--allow-empty", "-qm", "x"]);
        let linked = t.0.join("linked");
        git(&main, &["worktree", "add", "-q", linked.to_str().unwrap()]);
        let want = std::fs::canonicalize(&main).unwrap();
        let want = if cfg!(windows) { strip_verbatim(&want.to_string_lossy()) } else { want.to_string_lossy().into_owned() };
        assert_eq!(main_worktree(&main).as_deref(), Some(want.as_str()));
        assert_eq!(main_worktree(&main.join("sub")).as_deref(), Some(want.as_str()), "a folder inside the repo");
        assert_eq!(main_worktree(&linked).as_deref(), Some(want.as_str()), "a linked worktree gives the main one");
        assert_eq!(repo_id(&main), repo_id(&linked));
        let plain = t.0.join("plain");
        std::fs::create_dir_all(&plain).unwrap();
        assert_eq!(main_worktree(&plain), None, "not a git folder");
        assert_eq!(main_worktree(&t.0.join("missing")), None, "not a folder");
    }

    /// The expected text of a path: canonical, the verbatim prefix gone (never a temp path as typed: macOS `/var` is `/private/var`).
    fn canon(p: &Path) -> String {
        strip_verbatim(&std::fs::canonicalize(p).unwrap().to_string_lossy())
    }

    /// V2-4 (AC119): the folder stored is the exact folder typed, canonical, never the main worktree; two spellings are one; and what a Việc's repo
    /// refuses (a relative path, `..`, a control character, a network spelling, a missing path, a file, a folder outside any repo) is refused.
    #[test]
    fn approved_folder_keeps_the_folder_typed_and_refuses_what_a_viecs_repo_refuses() {
        let t = Tmp::new("approved");
        let r = t.repo("r", "");
        std::fs::create_dir_all(r.join("sub").join("x")).unwrap();
        std::fs::write(r.join("file.txt"), "x").unwrap();
        let text = |p: &Path| p.to_str().unwrap().to_string();
        assert_eq!(approved_folder(&text(&r)), Some(canon(&r)), "the root");
        let sub = approved_folder(&text(&r.join("sub"))).unwrap();
        assert_eq!(sub, canon(&r.join("sub")), "a subfolder stays a subfolder");
        assert_ne!(Some(sub.clone()), main_worktree(&r.join("sub")), "never widened to the main worktree");
        assert!(!sub.starts_with(r"\\?\"), "no verbatim prefix");
        // two spellings of one folder: a trailing separator, a `.` component
        for spelled in [format!("{}{}", r.join("sub").display(), std::path::MAIN_SEPARATOR), text(&r.join("sub").join("."))] {
            assert_eq!(approved_folder(&spelled), Some(sub.clone()), "{spelled}");
        }
        // refused: nothing about the path in the answer, there is no answer
        let outside = t.0.join("plain");
        std::fs::create_dir_all(&outside).unwrap();
        let long = format!("{}/{}", r.display(), "x".repeat(crate::host::store::PATH_MAX));
        let dotdot = text(&r.join("sub").join("..").join("sub"));
        let bad = [
            "".to_string(),
            "relative/path".into(),
            ".".into(),
            dotdot,
            format!("{}/a\nb", r.display()),
            r"\\srv\share\repo".into(),
            "//srv/share/repo".into(),
            r"\\?\UNC\srv\share\repo".into(),
            r"\/srv\share".into(),
            r"/\srv\share".into(),
            r"\\?\unc\srv\share".into(),
            r"\\?\GLOBALROOT\Device\Mup\srv\share".into(),
            long,
            text(&r.join("missing")),
            text(&r.join("file.txt")),
            text(&outside),
        ];
        for b in &bad {
            assert_eq!(approved_folder(b), None, "{b:?}");
        }
    }

    /// V2-4 (AC119): a link to a folder gives the canonical folder, the same text as the folder itself.
    #[cfg(unix)]
    #[test]
    fn approved_folder_resolves_a_link_to_the_real_folder_and_refuses_a_link_out_of_every_repo() {
        let t = Tmp::new("approved-link");
        let r = t.repo("r", "");
        std::fs::create_dir_all(r.join("sub")).unwrap();
        let link = t.0.join("link");
        std::os::unix::fs::symlink(r.join("sub"), &link).unwrap();
        assert_eq!(approved_folder(link.to_str().unwrap()), Some(canon(&r.join("sub"))));
        let plain = t.0.join("plain");
        std::fs::create_dir_all(&plain).unwrap();
        let out = r.join("out");
        std::os::unix::fs::symlink(&plain, &out).unwrap();
        assert_eq!(approved_folder(out.to_str().unwrap()), None, "a link inside the repo that leads outside any repo");
    }

    /// V2-4 (AC133): with a folder `R/sub` approved, the root and the sibling `R/sub2` are refused and `R/sub` and below pass, as the canonical text; a
    /// sibling that shares the name as a prefix is refused (whole components); `..`, a missing `cwd`, a relative one and a network spelling are refused.
    #[test]
    fn a_folder_holds_its_own_path_and_below_by_whole_components_and_nothing_else() {
        let t = Tmp::new("holds");
        let r = t.repo("r", "");
        for d in ["sub/x/deep", "sub2", "b", "bc"] {
            std::fs::create_dir_all(r.join(d)).unwrap();
        }
        let text = |p: PathBuf| p.to_str().unwrap().to_string();
        let sub = approved_folder(&text(r.join("sub"))).unwrap();
        let root = approved_folder(&text(r.clone())).unwrap();
        assert_eq!(folder_holds(&sub, &root), None, "the repo root, when only a subfolder is approved");
        assert_eq!(folder_holds(&sub, &text(r.join("sub2"))), None, "the sibling R/sub2");
        assert_eq!(folder_holds(&sub, &sub), Some(sub.clone()), "the folder itself");
        for below in ["sub/x", "sub/x/deep"] {
            assert_eq!(folder_holds(&sub, &text(r.join(below))), Some(canon(&r.join(below))), "{below}");
        }
        // the approved root holds every folder of the repo
        assert_eq!(folder_holds(&root, &text(r.join("sub2"))), Some(canon(&r.join("sub2"))));
        // whole components: `b` does not hold `bc`, and `bc` does not hold `b`
        let b = approved_folder(&text(r.join("b"))).unwrap();
        assert_eq!(folder_holds(&b, &text(r.join("bc"))), None, "/a/b is not /a/bc");
        assert_eq!(folder_holds(&approved_folder(&text(r.join("bc"))).unwrap(), &b), None);
        // `..` is refused whatever it resolves to, even back inside
        assert_eq!(folder_holds(&sub, &text(r.join("sub").join("x").join(".."))), None);
        assert_eq!(folder_holds(&sub, &text(r.join("sub").join("..").join("sub").join("x"))), None);
        assert_eq!(folder_holds(&sub, &text(r.join("sub").join("..").join("sub2"))), None);
        // not there now, a file, relative, empty, a network spelling
        std::fs::write(r.join("sub").join("f"), "x").unwrap();
        for bad in [text(r.join("sub").join("new")), text(r.join("sub").join("f")), "sub/x".to_string(), String::new(), "//srv/share/sub".into(), r"\\srv\share\sub".into(), r"\/srv\share".into(), r"/\srv\share".into(), r"\\?\unc\srv\share".into(), r"\\?\GLOBALROOT\Device\Mup\srv\share".into(), format!("{sub}/a\nb")] {
            assert_eq!(folder_holds(&sub, &bad), None, "{bad:?}");
        }
        // the stored text is checked as well: not absolute, `..`, a network spelling, a folder that is not canonical, or gone
        for bad in ["sub", "", "//srv/share/sub", r"\\?\UNC\srv\share\sub", r"\/srv\share", r"/\srv\share", r"\\?\unc\srv\share", r"\\?\GLOBALROOT\Device\Mup\srv\share"] {
            assert_eq!(folder_holds(bad, &sub), None, "{bad:?}");
        }
        assert_eq!(folder_holds(&format!("{sub}{}", std::path::MAIN_SEPARATOR), &sub), None, "a text that is not its own canonical form");
        assert_eq!(folder_holds(&format!("{sub}/."), &sub), None);
        assert_eq!(folder_holds(&text(r.join("missing")), &text(r.join("missing"))), None, "a folder that is not there");
        std::fs::remove_dir_all(r.join("sub")).unwrap();
        assert_eq!(folder_holds(&sub, &sub), None, "a folder removed after the save matches nothing");
    }

    /// V2-4 (AC133): a linked worktree of the repo that lies outside the approved folder is refused; approved as its own folder it passes. The folder is
    /// never matched by its repo id: a second repo with the same `origin` is refused.
    #[test]
    fn a_linked_worktree_outside_the_folder_and_a_repo_with_the_same_origin_are_refused() {
        let t = Tmp::new("holds-wt");
        let main = t.0.join("main");
        std::fs::create_dir_all(main.join("sub")).unwrap();
        git(&main, &["init", "-q"]);
        git(&main, &["remote", "add", "origin", "https://h/o/r.git"]);
        git(&main, &["commit", "-q", "--allow-empty", "-m", "a"]);
        let linked = t.0.join("linked");
        git(&main, &["worktree", "add", "-q", linked.to_str().unwrap()]);
        let text = |p: &Path| p.to_str().unwrap().to_string();
        let folder = approved_folder(&text(&main)).unwrap();
        assert_eq!(folder_holds(&folder, &text(&main.join("sub"))), Some(canon(&main.join("sub"))));
        assert_eq!(folder_holds(&folder, &text(&linked)), None, "the linked worktree is its own path");
        let own = approved_folder(&text(&linked)).unwrap();
        assert_eq!(own, canon(&linked), "a linked worktree is approved as its own folder");
        assert_eq!(folder_holds(&own, &text(&linked)), Some(own.clone()));
        assert_eq!(folder_holds(&own, &text(&main)), None);
        let copy = t.repo("copy", &origin("https://h/o/r.git"));
        assert_eq!(repo_id(&copy), repo_id(&main), "the same id");
        assert_eq!(folder_holds(&folder, &text(&copy)), None, "never matched by repo id");
    }

    /// V2-4 (AC133): a link inside the folder that leads out is refused and one that leads to a subfolder passes, as the canonical text; the same folder
    /// typed through a link is not the stored canonical text; a link that leads out of the stored folder's parent is refused.
    #[cfg(unix)]
    #[test]
    fn a_link_out_of_the_folder_is_refused_and_a_link_inside_resolves_to_the_real_folder() {
        let t = Tmp::new("holds-link");
        let r = t.repo("r", "");
        for d in ["sub/x", "sub2"] {
            std::fs::create_dir_all(r.join(d)).unwrap();
        }
        let text = |p: PathBuf| p.to_str().unwrap().to_string();
        let sub = approved_folder(&text(r.join("sub"))).unwrap();
        std::os::unix::fs::symlink(r.join("sub2"), r.join("sub").join("out")).unwrap();
        std::os::unix::fs::symlink(r.join("sub").join("x"), r.join("sub").join("inside")).unwrap();
        assert_eq!(folder_holds(&sub, &text(r.join("sub").join("out"))), None, "a link inside that leads out");
        assert_eq!(folder_holds(&sub, &text(r.join("sub").join("inside"))), Some(canon(&r.join("sub").join("x"))), "a link to a subfolder");
        // a cwd that is a link from elsewhere to a folder inside is the real folder
        let outer = t.0.join("outer");
        std::os::unix::fs::symlink(r.join("sub").join("x"), &outer).unwrap();
        assert_eq!(folder_holds(&sub, &text(outer)), Some(canon(&r.join("sub").join("x"))));
        // a stored folder that is a link is not its own canonical text
        let via = t.0.join("via");
        std::os::unix::fs::symlink(r.join("sub"), &via).unwrap();
        assert_eq!(folder_holds(&text(via), &sub), None);
        // the stored folder replaced by a link to another folder after the save matches nothing
        std::fs::remove_dir_all(r.join("sub")).unwrap();
        std::os::unix::fs::symlink(r.join("sub2"), r.join("sub")).unwrap();
        assert_eq!(folder_holds(&sub, &text(r.join("sub2"))), None);
        assert_eq!(folder_holds(&sub, &sub), None);
    }

    #[test]
    fn the_windows_verbatim_prefix_is_removed_from_a_path_key() {
        assert_eq!(strip_verbatim(r"\\?\UNC\srv\share\r"), r"\\srv\share\r");
        assert_eq!(strip_verbatim(r"\\?\C:\Users\x"), r"C:\Users\x");
        assert_eq!(strip_verbatim(r"C:\Users\x"), r"C:\Users\x");
        assert_eq!(strip_verbatim("/srv/r"), "/srv/r");
    }
}
