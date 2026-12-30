//! The content stamp of a folder (V4-2, IKE-412, `docs/v4-quality-gates-spec.md` 10.5): one hash over (path, mode, git blob) of what a
//! commit of the worktree as it is now would hold, so that a commit of the same content leaves it as it was. A file git was told not to
//! look at and that is not on disk has `absent` in place of its mode.
//!
//! The blobs of what differs from the index are computed by git itself, in an index of the host's own: that is what `git add` would write,
//! also for line ends, which depend on what the index already holds. No object is written and the real index is only read. The LFS filter
//! is not run: what it would commit is the pointer of the file's bytes, which is made here.

use super::guard::{self, Who};
use super::{hardened, lfs};
use crate::lang::tr;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

/// How long the whole measurement may take.
const WITHIN: Duration = Duration::from_secs(30);
/// The longest list git may answer with.
const LIST_CAP: usize = 64 << 20;
const CHANGED_MAX: usize = 5000;
/// The files that decide what a check runs (AC24), and how many of them are named.
const DECIDES: [&str; 5] = ["package.json", "Cargo.toml", "Makefile", "go.mod", "pyproject.toml"];
const FLAGGED_MAX: usize = 5;
/// For the two commands that fill the host's own index: every file is read anew, and nothing of it goes into the repo's `.git`.
const OWN_INDEX: [&str; 4] = ["-c", "core.ignoreStat=false", "-c", "core.splitIndex=false"];

#[derive(Debug, PartialEq)]
pub struct Content {
    pub stamp: String,
    /// The changed files among `DECIDES`, as paths from the top of the repo.
    pub flagged: Vec<String>,
}

fn cannot(vi: impl std::fmt::Display, en: impl std::fmt::Display) -> String {
    tr(format!("không đo được thay đổi: {vi}"), format!("the changes cannot be measured: {en}"))
}

fn odd() -> String {
    cannot("git trả lời không đúng dạng", "git's answer is not in the expected form")
}

fn late() -> String {
    cannot("quá 30 giây", "it took over 30 seconds")
}

/// The pointer the LFS filter commits for the file at `at`; `None` where it commits the file as it is (empty, or a pointer already) and
/// where there is no file to read, so that git's own id stands. No link is followed.
fn pointer_for(at: &Path, until: Instant) -> Result<Option<String>, String> {
    let Some((mut file, meta)) = hardened::open_regular(at, false) else { return Ok(None) };
    if meta.len() == 0 {
        return Ok(None);
    }
    let mut start = Vec::new();
    (&mut file).take(1024).read_to_end(&mut start).map_err(|e| cannot(&e, &e))?;
    if lfs::is_pointer(&start, meta.len()) {
        return Ok(None);
    }
    match lfs::digest(start.as_slice().chain(file), Some(until)) {
        Some((size, oid)) => Ok(Some(lfs::pointer_of(size, &oid))),
        None if Instant::now() >= until => Err(late()),
        None => Err(cannot("không đọc được tệp", "a file cannot be read")),
    }
}

/// One measurement: its data folder, when it has to be done, and the environment a test puts on its git.
struct Measure<'a> {
    data: &'a Path,
    until: Instant,
    env: &'a [(&'a str, &'a Path)],
}

impl Measure<'_> {
    /// What `git args` in `dir` answers, started through the guard. `index` takes the place of the repo's own.
    fn git(&self, dir: &Path, args: &[&str], index: Option<&Path>, input: Option<String>) -> Result<String, String> {
        let left = self.until.checked_duration_since(Instant::now()).ok_or_else(late)?;
        let mut cmd = guard::at(dir, args, Who::Auto)?;
        cmd.envs(self.env.iter().copied());
        // no relative entry and none inside the folder: git runs a filter by name (`git-lfs`), from the folder
        let test = self.env.iter().find(|(name, _)| *name == "PATH").map(|(_, value)| value.as_os_str());
        let entries = test.map_or_else(|| hardened::clean_path(dir), |raw| hardened::path_for(raw, dir));
        cmd.env("PATH", std::env::join_paths(entries).map_err(|e| cannot(&e, &e))?);
        // after the guard, which takes an inherited one away
        if let Some(index) = index {
            cmd.env("GIT_INDEX_FILE", index);
        }
        let out = crate::fetch::run_capped_to(cmd, input, left, LIST_CAP)?;
        match out.code {
            Some(0) => {}
            None if Instant::now() >= self.until => return Err(late()),
            // `update-index` stops at a file of the folder (one that cannot be read, a line end it was told to refuse): git itself works
            Some(_) if args.contains(&"update-index") => {
                let line = out.stderr.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("?");
                let line = guard::shown(line);
                return Err(cannot(&line, &line));
            }
            code => return Err(guard::said(code, &out.stderr).into()),
        }
        if out.stdout.len() >= LIST_CAP {
            return Err(cannot("danh sách file quá lớn", "the list of files is too long"));
        }
        // a name that is not text would be handed back to git as another name
        if !args.contains(&"cat-file") && out.stdout.contains('\u{fffd}') {
            return Err(cannot("có tên file không phải UTF-8", "a file name is not UTF-8"));
        }
        Ok(out.stdout)
    }
}

/// A folder of this measurement alone, in the host's data folder, for the index of its own. It holds paths and ids, no content.
/// ponytail: a killed host leaves its folder behind (the size of the changed part of an index); sweep `content/` if they add up.
struct OwnIndex(PathBuf);

impl OwnIndex {
    fn new(data: &Path) -> Result<OwnIndex, String> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let dir = data.join("content").join(format!("{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
        // git reads a relative `GIT_INDEX_FILE` from the top of the repo
        let dir = std::path::absolute(dir).map_err(|e| cannot(&e, &e))?;
        // one left by a process of the same id
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).map_err(|e| cannot(&e, &e))?;
        Ok(OwnIndex(dir))
    }

    fn file(&self) -> PathBuf {
        self.0.join("index")
    }
}

impl Drop for OwnIndex {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// The first folder on the way from `top` to `path` that is a link: what the index holds under it is not in the worktree any more. Walked
/// from the top and ended there, so nothing behind a link is looked at (on Windows it may lead to another machine).
fn link_on_the_way(top: &Path, path: &str) -> Option<PathBuf> {
    let mut folders: Vec<&Path> = Path::new(path).ancestors().skip(1).filter(|a| !a.as_os_str().is_empty()).collect();
    folders.reverse();
    let looked = folders.into_iter().map(|a| top.join(a)).map_while(|at| at.symlink_metadata().ok().map(|m| (at, m)));
    looked.into_iter().find(|(_, m)| m.file_type().is_symlink()).map(|(at, _)| at)
}

/// A path as a sentence shows it: its control characters visible, a long one cut.
fn visible(path: &str) -> String {
    guard::shown(&path.chars().map(|c| if c.is_control() { c.escape_default().to_string() } else { c.to_string() }).collect::<String>())
}

/// The stamp of the worktree `folder` is in, or why it cannot be measured (the guard's sentence where git is not started there).
pub fn read(data: &Path, folder: &str) -> Result<Content, String> {
    read_with(data, folder, &[])
}

fn read_with(data: &Path, folder: &str, env: &[(&str, &Path)]) -> Result<Content, String> {
    let m = Measure { data, until: Instant::now() + WITHIN, env };
    let top = m.git(Path::new(folder), &["rev-parse", "--show-toplevel"], None, None)?;
    let top = PathBuf::from(top.trim_end_matches(['\r', '\n']));

    // what the index holds: `<tag> <mode> <id> <stage>\t<path>`
    let index = m.git(&top, &["--no-optional-locks", "ls-files", "-s", "-v", "-z"], None, None)?;
    let mut all: BTreeMap<&str, (&str, &str)> = BTreeMap::new();
    let mut rows: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    // the files git was told not to look at: "assume unchanged" (a lower case tag) and "skip worktree"
    let mut marked = HashSet::new();
    for row in index.split_terminator('\0') {
        let (tag, rest) = row.split_once(' ').ok_or_else(odd)?;
        let (meta, path) = rest.split_once('\t').ok_or_else(odd)?;
        let mut fields = meta.split(' ');
        let (Some(mode), Some(id)) = (fields.next(), fields.next()) else { return Err(odd()) };
        all.insert(path, (mode, id));
        rows.entry(path).or_default().push(rest);
        if tag == "S" || tag.starts_with(|c: char| c.is_ascii_lowercase()) {
            marked.insert(path);
        }
    }

    // what differs from the index, and what is new
    let status = m.git(&top, &["--no-optional-locks", "status", "--porcelain=v2", "-uall", "-z"], None, None)?;
    let (mut tracked, mut new) = (Vec::new(), Vec::new());
    // changed in the working tree, and those of them with nothing staged
    let (mut edited, mut alone) = (Vec::new(), HashSet::new());
    let mut parts = status.split_terminator('\0');
    while let Some(entry) = parts.next() {
        match entry.as_bytes().first() {
            Some(&kind @ (b'1' | b'2')) => {
                let fields = if kind == b'1' { 9 } else { 10 };
                let path = entry.splitn(fields, ' ').nth(fields - 1).ok_or_else(odd)?;
                tracked.push(path);
                // `<kind> <index><working tree> …`
                if entry.as_bytes().get(3) == Some(&b'M') {
                    edited.push(path);
                    if entry.as_bytes().get(2) == Some(&b'.') {
                        alone.insert(path);
                    }
                }
                if kind == b'1' {
                    continue;
                }
                // the name it had
                tracked.extend(parts.next());
            }
            Some(b'u') => tracked.push(entry.splitn(11, ' ').nth(10).ok_or_else(odd)?),
            Some(b'?') => {
                let path = entry.get(2..).ok_or_else(odd)?;
                // git names a folder only where it is a repo of its own
                if path.ends_with('/') {
                    let path = visible(path);
                    return Err(cannot(format!("có repo khác nằm trong thư mục: {path}"), format!("there is another repo inside the folder: {path}")));
                }
                new.push(path);
            }
            _ => {}
        }
    }
    // with no LFS filter set git takes every file as it is
    let filtered = m.git(&top, &lfs::IS_SET, None, None).is_ok();
    let run = |args: &[&str], input: Option<String>| m.git(&top, args, None, input);
    // a file that only reads as changed, for no filter ran: its id in the index stands. One not told in time is fed, and git says so
    let same = if filtered {
        let mut limit = lfs::Limit { bytes: u64::MAX, first: false, until: Some(m.until) };
        lfs::held(&run, &top, &edited, Some("lfs"), &mut limit, false)?
    } else {
        HashSet::new()
    };
    tracked.retain(|path| !(same.contains(*path) && alone.contains(path)));
    let mut named: BTreeSet<&str> = tracked.iter().chain(&new).copied().collect();
    if named.len() > CHANGED_MAX {
        return Err(cannot(format!("hơn {CHANGED_MAX} file thay đổi"), format!("more than {CHANGED_MAX} files changed")));
    }

    // a marked file that is not on disk: git does not say it is gone, and a commit still holds it
    let (there, gone): (Vec<&str>, Vec<&str>) = marked.iter().copied().partition(|path| link_on_the_way(&top, path).is_none() && top.join(path).symlink_metadata().is_ok());
    for path in &gone {
        if let Some(entry) = all.get_mut(path) {
            entry.0 = "absent";
        }
    }
    let gone: HashSet<&str> = gone.into_iter().collect();

    // tracked before new: a file that became a folder, or the reverse, is taken out before the new one comes in
    let (mut feed, mut fed) = (Vec::new(), HashSet::new());
    // `status` also names what is staged: a path the index no longer has is nothing to compute
    for path in tracked.into_iter().filter(|p| rows.contains_key(p) && !gone.contains(p) && !same.contains(*p)) {
        if link_on_the_way(&top, path).is_some() {
            all.remove(path);
        } else if fed.insert(path) {
            feed.push(path);
        }
    }
    feed.extend(there.into_iter().filter(|path| fed.insert(path)));
    feed.extend(new.into_iter().filter(|path| fed.insert(path)));

    // the blobs `git add` would write for them
    let (computed, pointers);
    if !feed.is_empty() {
        let own = OwnIndex::new(m.data)?;
        let file = own.file();
        // their rows as the index has them, and every `.gitattributes`: git reads one from the index where it is not on disk
        let attributes = rows.keys().copied().filter(|p| !fed.contains(p) && Path::new(p).file_name().is_some_and(|n| n == ".gitattributes"));
        let info: String = feed.iter().copied().chain(attributes).filter_map(|p| rows.get(p)).flatten().map(|row| format!("{row}\0")).collect();
        m.git(&top, &[&OWN_INDEX[..], &["update-index", "-z", "--index-info"]].concat(), Some(&file), Some(info))?;
        let list: String = feed.iter().map(|p| format!("{p}\0")).collect();
        m.git(&top, &[&OWN_INDEX[..], &["update-index", "--add", "--remove", "--info-only", "-z", "--stdin"]].concat(), Some(&file), Some(list))?;
        computed = m.git(&top, &["ls-files", "-s", "-z"], Some(&file), None)?;
        let before: Vec<_> = feed.iter().map(|p| (*p, all.remove(p))).collect();
        for row in computed.split_terminator('\0') {
            let (meta, path) = row.split_once('\t').ok_or_else(odd)?;
            let mut fields = meta.split(' ');
            let (Some(mode), Some(id)) = (fields.next(), fields.next()) else { return Err(odd()) };
            if fed.contains(path) {
                all.insert(path, (mode, id));
            }
        }
        if filtered {
            // under the filter git was given the file's own bytes: a commit holds their pointer
            let (mut under, mut written) = (Vec::new(), String::new());
            for (path, driver) in lfs::with_filter(&run, &feed)? {
                if driver != "lfs" || !all.contains_key(path) {
                    continue;
                }
                let Some(pointer) = pointer_for(&top.join(path), m.until)? else { continue };
                let at = own.0.join(under.len().to_string());
                std::fs::write(&at, pointer).map_err(|e| cannot(&e, &e))?;
                written.push_str(&format!("{}\n", at.display()));
                under.push(path);
            }
            if !under.is_empty() {
                pointers = m.git(&top, &["hash-object", "--no-filters", "--stdin-paths"], None, Some(written))?;
                if pointers.lines().count() != under.len() {
                    return Err(odd());
                }
                for (path, id) in under.into_iter().zip(pointers.lines()) {
                    if let Some(entry) = all.get_mut(path) {
                        entry.1 = id;
                    }
                }
            }
        }
        // `update-index` leaves out a name git refuses and still ends with 0: the stamp would not see that file
        if let Some(path) = feed.iter().find(|p| !all.contains_key(*p) && top.join(p).symlink_metadata().is_ok_and(|m| !m.is_dir())) {
            let path = visible(path);
            return Err(tr(format!("Git không nhận tệp {path}, nên không đo được nội dung thư mục."), format!("Git does not accept the file {path}, so the folder's content cannot be measured.")));
        }
        // a marked file is named by `status` in no case: it changed when its blob is another
        named.extend(before.into_iter().filter(|(p, was)| marked.contains(p) && all.get(p) != was.as_ref()).map(|(p, _)| p));
    }

    let mut hash = Sha256::new();
    for (path, (mode, id)) in &all {
        hash.update(format!("{path}\0{mode}\0{id}\0"));
    }
    let stamp = format!("{:x}", hash.finalize());

    // and what the branch has committed since it left origin's default one
    let line = |args: &[&str]| m.git(&top, args, None, None).ok().map(|s| s.trim_end().to_owned()).filter(|s| !s.is_empty());
    let committed = match line(&["rev-parse", "-q", "--verify", "HEAD"]) {
        Some(head) => {
            let base = line(&["merge-base", "HEAD", "refs/remotes/origin/HEAD"]).unwrap_or(head);
            m.git(&top, &["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--name-only", "-z", &base, "HEAD"], None, None)?
        }
        None => String::new(),
    };
    named.extend(committed.split_terminator('\0'));
    let flagged = named.into_iter().filter(|p| Path::new(p).file_name().is_some_and(|n| DECIDES.iter().any(|d| n == *d))).take(FLAGGED_MAX).map(str::to_owned).collect();
    Ok(Content { stamp, flagged })
}

#[cfg(test)]
#[path = "content_tests.rs"]
mod tests;
