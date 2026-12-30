//! Whether a file under a filter is on disk what the index holds it as, told without running the filter: a Git LFS pointer names the
//! size and sha256 of the content. For the host's review, which runs no filter, and for the reads of the app and of a check that run no
//! LFS filter.

use super::hardened;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::Metadata;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime};

/// git in the top of the repo, run with these arguments and this input: what it printed.
pub(crate) type Run<'a> = &'a dyn Fn(&[&str], Option<String>) -> Result<String, String>;

/// The settings that switch the LFS filter off for one command.
pub(crate) const OFF: [&str; 8] = ["-c", "filter.lfs.clean=", "-c", "filter.lfs.smudge=", "-c", "filter.lfs.process=", "-c", "filter.lfs.required=false"];

/// Answers with something when git has an LFS filter to run, of the repo's own settings or the owner's.
pub(crate) const IS_SET: [&str; 4] = ["config", "--name-only", "--get-regexp", r"^filter\.lfs\."];

/// The first line of every pointer.
const HEAD: &str = "version https://git-lfs.github.com/spec/v1\n";

/// The size and sha256 a pointer names; `None` for anything but its three lines.
pub(crate) fn pointer(blob: &str) -> Option<(u64, &str)> {
    let (oid, size) = blob.strip_prefix(HEAD)?.strip_prefix("oid sha256:")?.split_once("\nsize ")?;
    let n: u64 = size.strip_suffix('\n')?.parse().ok()?;
    (oid.len() == 64 && oid.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) && size == format!("{n}\n")).then_some((n, oid))
}

/// In place of the content of a file held as a pointer: its size by the pointer and in the folder.
pub(crate) fn words(before: u64, now: u64) -> String {
    crate::lang::tr(
        format!("File Git LFS, không hiện nội dung ở đây. Trước: {before} byte. Trong thư mục: {now} byte."),
        format!("A Git LFS file, its content is not shown here. Before: {before} bytes. In the folder: {now} bytes."),
    )
}

/// The pointer the LFS filter commits for content of this size and sha256.
pub(crate) fn pointer_of(size: u64, oid: &str) -> String {
    format!("{HEAD}oid sha256:{oid}\nsize {size}\n")
}

/// The first line of a pointer, with the address of now and the one of before.
const VERSIONS: [&str; 2] = ["version https://git-lfs.github.com/spec/v1", "version https://hawser.github.com/spec/v1"];

/// Whether the filter takes a file of `size` bytes, `content` all of it, for a pointer already, and commits it as it is: under 1024
/// bytes, a version line, extension lines, an oid and a size line, ended by LF or CRLF.
pub(crate) fn is_pointer(content: &[u8], size: u64) -> bool {
    if size >= 1024 {
        return false;
    }
    let Ok(text) = std::str::from_utf8(content) else { return false };
    let mut lines = text.trim_end().lines();
    lines.next().is_some_and(|line| VERSIONS.contains(&line))
        && matches!(lines.skip_while(|line| line.starts_with("ext-")).collect::<Vec<_>>()[..], [oid, size] if oid.starts_with("oid sha256:") && size.starts_with("size "))
}

struct Until<R>(R, Option<Instant>);

impl<R: Read> Read for Until<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.1.is_some_and(|until| Instant::now() >= until) {
            return Err(std::io::ErrorKind::TimedOut.into());
        }
        self.0.read(buf)
    }
}

/// The size and sha256 of what `from` holds; `None` when it cannot be read to its end by `until`.
pub(crate) fn digest(from: impl Read, until: Option<Instant>) -> Option<(u64, String)> {
    let mut hash = Sha256::new();
    let size = std::io::copy(&mut Until(from, until), &mut hash).ok()?;
    Some((size, format!("{:x}", hash.finalize())))
}

/// Those of `paths` with a `filter` attribute, each with the driver it names.
pub(crate) fn with_filter<'a>(run: Run, paths: &[&'a str]) -> Result<Vec<(&'a str, String)>, String> {
    if paths.is_empty() {
        return Ok(vec![]);
    }
    let list: String = paths.iter().map(|p| format!("{p}\0")).collect();
    let out = run(&["check-attr", "-z", "--stdin", "filter"], Some(list))?;
    let parts: Vec<&str> = out.split_terminator('\0').collect();
    // three fields a path, in the order asked
    if parts.len() != 3 * paths.len() {
        return Err(crate::lang::tr("git check-attr không trả lời đủ cho từng file", "git check-attr did not answer for every file"));
    }
    Ok(paths.iter().zip(parts.chunks(3)).filter(|(_, f)| !matches!(f[2], "unspecified" | "unset")).map(|(p, f)| (*p, f[2].to_owned())).collect())
}

/// The first of `under` whose driver git's config names, with that driver: any such driver, not only the LFS one.
pub(crate) fn named<'a>(under: Vec<(&'a str, String)>, drivers: &[String]) -> Option<(&'a str, String)> {
    under.into_iter().find(|(_, driver)| drivers.contains(driver))
}

/// How much one call of `held` may hash. A file it does not reach is not said to be held.
pub(crate) struct Limit {
    pub bytes: u64,
    /// The first file is hashed whatever its size, so that every poll gets on.
    pub first: bool,
    pub until: Option<Instant>,
}

/// What a file was when its answer was found: the blob of the index, its size and times.
type Stamp = (String, u64, SystemTime, (i64, i64, u64));

/// `None` for a file written just now: it may be written again within one tick of its time.
fn stamp(blob: &str, meta: &Metadata) -> Option<Stamp> {
    let written = meta.modified().ok().filter(|at| at.elapsed().is_ok_and(|age| age > Duration::from_secs(2)))?;
    #[cfg(unix)]
    let changed = {
        use std::os::unix::fs::MetadataExt;
        (meta.ctime(), meta.ctime_nsec(), meta.ino())
    };
    #[cfg(not(unix))]
    let changed = (0, 0, 0);
    Some((blob.to_owned(), meta.len(), written, changed))
}

/// The answers a poll keeps, so that a file is not hashed again while it stays as it was.
/// ponytail: cleared when full, not the least used first.
static KEPT: LazyLock<Mutex<HashMap<PathBuf, (Stamp, bool)>>> = LazyLock::new(Default::default);
const KEPT_MAX: usize = 65_536;

fn kept() -> std::sync::MutexGuard<'static, HashMap<PathBuf, (Stamp, bool)>> {
    KEPT.lock().unwrap_or_else(|e| e.into_inner())
}

/// Those of `paths` (from `top`) whose file is what the index holds: under a filter (`only`: under this one), of the mode the index
/// has, held as a pointer, and of that pointer's size and sha256. `keep`: an answer is remembered while the file stays as it was.
pub(crate) fn held(run: Run, top: &Path, paths: &[&str], only: Option<&str>, limit: &mut Limit, keep: bool) -> Result<HashSet<String>, String> {
    let mut same = HashSet::new();
    if paths.is_empty() {
        return Ok(same);
    }
    let asked: HashSet<&str> = paths.iter().copied().collect();
    // `:<mode> <mode> <blob of the index> <zeros> M`, then the path
    let raw = run(&["diff-files", "--raw", "--no-renames", "--no-abbrev", "-z"], None)?;
    let mut blobs = BTreeMap::new();
    let mut parts = raw.split('\0');
    while let (Some(meta), Some(path)) = (parts.next(), parts.next()) {
        if let [old, new, blob, _, "M"] = meta.split(' ').collect::<Vec<_>>()[..]
            && old.trim_start_matches(':') == new
            && new.starts_with("100")
            && asked.contains(path)
        {
            blobs.insert(path, blob);
        }
    }
    let changed: Vec<&str> = blobs.keys().copied().collect();
    let mut under: Vec<&str> = with_filter(run, &changed)?.into_iter().filter(|(_, driver)| only.is_none_or(|only| only == driver)).map(|(path, _)| path).collect();
    if keep {
        let kept = kept();
        under.retain(|path| {
            let at = top.join(path);
            let now = at.symlink_metadata().ok().filter(Metadata::is_file).and_then(|m| stamp(blobs[path], &m));
            match now.zip(kept.get(&at)) {
                Some((now, (then, answer))) if now == *then => {
                    if *answer {
                        same.insert(path.to_string());
                    }
                    false
                }
                _ => true,
            }
        });
    }
    if under.is_empty() {
        return Ok(same);
    }
    if keep {
        // a file no answer is kept for is hashed again at every poll: it goes last, so that it takes nothing from the others
        under.sort_by_cached_key(|path| top.join(path).symlink_metadata().ok().and_then(|m| stamp(blobs[path], &m)).is_none());
    }
    // sizes first, so that only what may be a pointer is read
    let ids: String = under.iter().map(|p| format!("{}\n", blobs[p])).collect();
    let sizes = run(&["cat-file", "--batch-check"], Some(ids))?;
    let small: Vec<(&str, &str, usize)> = under.iter().zip(sizes.lines()).filter_map(|(p, line)| Some((*p, blobs[p], line.rsplit_once(' ')?.1.parse().ok().filter(|n| *n <= 200)?))).collect();
    if small.is_empty() {
        return Ok(same);
    }
    let mut left = &small[..];
    'ask: for _ in 0..ASKS {
        if left.is_empty() {
            break;
        }
        let ids: String = left.iter().map(|(_, id, _)| format!("{id}\n")).collect();
        let out = run(&["cat-file", "--batch"], Some(ids))?;
        let mut rest = out.as_str();
        for (i, &(path, id, size)) in left.iter().enumerate() {
            // answered in the order asked, each a head line, `size` bytes and a line end; the next head is looked for only past them, so
            // what a blob holds is never read as one
            let Some(body) = rest.strip_prefix(&format!("{id} blob {size}\n")) else { break };
            let (Some(blob), Some(next)) = (body.get(..size).filter(|blob| !blob.contains('\u{fffd}')), body.get(size + 1..)) else {
                // a blob that is not text does not keep its length here, so where the next answer starts is not known: the rest is
                // asked again. It is no pointer
                let at = top.join(path);
                if keep && let Some(now) = at.symlink_metadata().ok().filter(Metadata::is_file).and_then(|m| stamp(id, &m)) {
                    remember(at, now, false);
                }
                left = &left[i + 1..];
                continue 'ask;
            };
            rest = next;
            let Some((bytes, oid)) = pointer(blob) else { continue };
            // no link followed; the size first, and the bytes are hashed only when it is the same
            let at = top.join(path);
            let Some((file, meta)) = hardened::open_regular(&at, false) else { continue };
            let answer = meta.len() == bytes && {
                if !limit.first && bytes > limit.bytes {
                    continue;
                }
                (limit.first, limit.bytes) = (false, limit.bytes.saturating_sub(bytes));
                let Some((read, sum)) = digest(file.take(bytes.saturating_add(1)), limit.until) else { continue };
                read == bytes && sum == oid
            };
            if keep && let Some(now) = stamp(id, &meta) {
                remember(at, now, answer);
            }
            if answer {
                same.insert(path.to_owned());
            }
        }
        break;
    }
    Ok(same)
}

/// The most times one call asks for blobs again. ponytail: with more blobs that are not text, those further on wait for the next poll,
/// which keeps the answers of these.
const ASKS: usize = 16;

fn remember(at: PathBuf, now: Stamp, answer: bool) {
    let mut kept = kept();
    if kept.len() >= KEPT_MAX {
        kept.clear();
    }
    kept.insert(at, (now, answer));
}

#[cfg(all(test, feature = "gui"))]
#[path = "lfs_tests.rs"]
mod tests;
