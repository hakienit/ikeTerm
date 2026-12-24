//! The files of a run's record (V3-6, IKE-386; docs/v3-home-operations-spec.md 4F.9 D5): `transcripts/<execution id>.<k>.jsonl` in the data
//! folder, one entry on a line, files that are only appended to and deleted whole. File 0 keeps the start; after it the last two numbers keep
//! the end, so a record is at most 1 MiB. What was let go is not written: a reader finds the jump in `n`.
//!
//! A file is not trusted: a run that is not fenced can write one.
#![cfg_attr(not(test), deny(clippy::string_slice, clippy::indexing_slicing, clippy::unwrap_used, clippy::expect_used, clippy::arithmetic_side_effects))]

use crate::host_proto::{TranscriptEntry, TranscriptKind, TranscriptWhy};
use std::collections::BTreeMap;
use std::fs::{File, OpenOptions};
use std::io::{Error, ErrorKind, Read, Result, Write};
use std::path::{Path, PathBuf};

/// The records' folder in the data folder.
pub const DIR: &str = "transcripts";
/// What file 0 takes, and also the most a read takes of any file.
const FIRST_MAX: u64 = 512 * 1024;
/// What each later file takes.
const NEXT_MAX: u64 = 256 * 1024;
/// A line, its end included.
const LINE_MAX: usize = 200 * 1024;
/// `text` and `tail` together: what is kept, at three bytes for one.
const TEXT_MAX: usize = 192 * 1024;
/// `tool`, `call` and `sub`.
const ID_MAX: usize = 128;
/// `at` and `outcome`.
const WORD_MAX: usize = 64;
/// The entries of a page, under this as JSON: with the largest entry the answer stays under a frame.
const PAGE_MAX: usize = 512 * 1024;
/// The most a record this host writes takes: file 0 and two later ones.
const RECORD_MAX: u64 = FIRST_MAX + 2 * NEXT_MAX;
/// The largest number every reader of JSON holds.
const N_MAX: u64 = (1 << 53) - 1;

#[cfg(test)]
thread_local! {
    /// Bytes of record files this thread has read.
    static READ: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// `ex-<hex>`, as the host names a run. Nothing else reaches the folder, so no id is a path.
fn is_id(id: &str) -> bool {
    id.strip_prefix("ex-").is_some_and(|x| !x.is_empty() && x.len() <= 64 && x.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f')))
}

/// Id and number of a record file's name: `ex-<hex>.<digits>.jsonl` and nothing else. Digits over `u64` count as its largest.
fn parse(name: &str) -> Option<(&str, u64)> {
    let (id, number) = name.strip_suffix(".jsonl")?.split_once('.')?;
    (is_id(id) && !number.is_empty() && number.bytes().all(|c| c.is_ascii_digit())).then(|| (id, number.parse().unwrap_or(u64::MAX)))
}

fn file_name(execution: &str, k: u64) -> String {
    format!("{execution}.{k}.jsonl")
}

/// Whether every field is within its length. One rule for what is written and what is answered.
fn fits(e: &TranscriptEntry) -> bool {
    let len = |s: &Option<String>| s.as_ref().map_or(0, String::len);
    e.at.len() <= WORD_MAX
        && len(&e.outcome) <= WORD_MAX
        && [&e.tool, &e.call, &e.sub].into_iter().all(|s| len(s) <= ID_MAX)
        && len(&e.text).saturating_add(len(&e.tail)) <= TEXT_MAX
}

/// The records' folder, when there is one. A link or a file in its place is an error: nothing is read, written or removed through it.
fn folder(data_dir: &Path) -> Result<Option<PathBuf>> {
    let folder = data_dir.join(DIR);
    match std::fs::symlink_metadata(&folder) {
        Ok(m) if m.is_dir() => Ok(Some(folder)),
        Ok(_) => Err(Error::other("the records' folder is a link or no folder")),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// The folder to make a file in: made when missing, and closed to everyone but the owner. What the owner took from themself stays taken.
fn folder_to_write(data_dir: &Path) -> Result<PathBuf> {
    #[cfg_attr(windows, allow(unused_mut))]
    let mut builder = std::fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    match builder.create(data_dir.join(DIR)) {
        Err(e) if e.kind() != ErrorKind::AlreadyExists => return Err(e),
        _ => {}
    }
    let folder = folder(data_dir)?.ok_or_else(|| Error::from(ErrorKind::NotFound))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::symlink_metadata(&folder)?.permissions().mode();
        if mode & 0o077 != 0 {
            std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(mode & 0o700))?;
        }
    }
    Ok(folder)
}

/// Appends the entries of one run. It touches the disk at its first `append`; after an error it writes no more.
pub struct Writer {
    data_dir: PathBuf,
    execution: String,
    /// The last file, the one handle that is open.
    file: Option<File>,
    k: u64,
    size: u64,
    n: u64,
    failed: bool,
}

impl Writer {
    pub fn new(data_dir: &Path, execution: &str) -> Writer {
        Writer { data_dir: data_dir.into(), execution: execution.into(), file: None, k: 0, size: 0, n: 0, failed: false }
    }

    /// Writes `entry` as the next line. Its `n` is given here, and `tool`, `call` and `sub` are cut to their length.
    pub fn append(&mut self, entry: TranscriptEntry) -> Result<()> {
        if self.failed {
            return Err(Error::other("the record stopped at an earlier error"));
        }
        let done = self.write(entry);
        if done.is_err() {
            (self.failed, self.file) = (true, None);
        }
        done
    }

    fn write(&mut self, mut entry: TranscriptEntry) -> Result<()> {
        for s in [&mut entry.tool, &mut entry.call, &mut entry.sub].into_iter().flatten() {
            let end = s.floor_char_boundary(ID_MAX);
            *s = s.get(..end).unwrap_or_default().to_string();
        }
        entry.n = self.n.saturating_add(1);
        let mut line = serde_json::to_vec(&entry)?;
        line.push(b'\n');
        if !is_id(&self.execution) || !fits(&entry) || line.len() > LINE_MAX {
            return Err(Error::from(ErrorKind::InvalidInput));
        }
        let len = line.len() as u64;
        let room = if self.k == 0 { FIRST_MAX } else { NEXT_MAX };
        let mut file = match self.file.take() {
            None => self.make(0)?,
            Some(full) if self.size.saturating_add(len) > room => {
                drop(full);
                self.turn()?
            }
            Some(file) => file,
        };
        // one call with no buffer of ours: a host that is killed loses nothing
        file.write_all(&line)?;
        (self.n, self.size, self.file) = (entry.n, self.size.saturating_add(len), Some(file));
        Ok(())
    }

    /// Deletes file `k-1`, never file 0, then makes `k+1`: in this order the record is never over its bound.
    fn turn(&mut self) -> Result<File> {
        if let Some(before) = self.k.checked_sub(1).filter(|&k| k > 0)
            && let Some(folder) = folder(&self.data_dir)?
            && !retried(|| unlink(&folder.join(file_name(&self.execution, before))))
        {
            return Err(Error::other("an older file of the record stayed"));
        }
        let next = self.k.checked_add(1).ok_or_else(|| Error::other("no number is left"))?;
        self.make(next)
    }

    /// File `k`, new: never one that was there, and never through a link.
    fn make(&mut self, k: u64) -> Result<File> {
        let folder = folder_to_write(&self.data_dir)?;
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let file = options.open(folder.join(file_name(&self.execution, k)))?;
        (self.k, self.size) = (k, 0);
        Ok(file)
    }
}

/// The files of one run's record.
pub struct Record {
    pub execution: String,
    /// What its files take on disk; a link counts as itself.
    pub bytes: u64,
    /// Number and name as listed, by number.
    files: Vec<(u64, String)>,
}

/// Calls `found` with the id, number and name of every record file of the folder. No size is asked for.
fn walk(folder: &Path, mut found: impl FnMut(&str, u64, &str)) -> Result<()> {
    for entry in std::fs::read_dir(folder)? {
        let Ok(name) = entry?.file_name().into_string() else { continue };
        if let Some((id, k)) = parse(&name) {
            found(id, k, &name);
        }
    }
    Ok(())
}

/// Number and name of one run's files, by number.
fn files_of(folder: &Path, execution: &str) -> Result<Vec<(u64, String)>> {
    let mut files = Vec::new();
    walk(folder, |id, k, name| {
        if id == execution {
            files.push((k, name.to_string()));
        }
    })?;
    files.sort_unstable();
    Ok(files)
}

/// Every record of the folder. Other entries are not looked at. An error: the folder cannot be listed, or is a link or no folder.
pub fn list(data_dir: &Path) -> Result<Vec<Record>> {
    let Some(folder) = folder(data_dir)? else { return Ok(Vec::new()) };
    let mut all = BTreeMap::new();
    walk(&folder, |id, k, name| {
        let record = all.entry(id.to_string()).or_insert_with(|| Record { execution: id.to_string(), bytes: 0, files: Vec::new() });
        // asked of the path: the listing of Windows may give an old size while the writer holds the file
        record.bytes = record.bytes.saturating_add(std::fs::symlink_metadata(folder.join(name)).map_or(0, |m| m.len()));
        record.files.push((k, name.to_string()));
    })?;
    let mut all: Vec<Record> = all.into_values().collect();
    for record in &mut all {
        record.files.sort_unstable();
    }
    Ok(all)
}

/// Takes the name away: of a link the link, never what it points to. `false`: it stayed.
fn unlink(path: &Path) -> bool {
    match std::fs::remove_file(path) {
        Ok(()) => true,
        Err(e) if e.kind() == ErrorKind::NotFound => true,
        // Windows takes a link to a folder away as a folder
        Err(_) => cfg!(windows) && std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink()) && std::fs::remove_dir(path).is_ok(),
    }
}

/// Tries again for about 200 ms: on Windows a scanner may hold a file for a moment. The writer has a thread of its own.
fn retried(mut done: impl FnMut() -> bool) -> bool {
    for wait in [10, 40, 150] {
        if done() {
            return true;
        }
        std::thread::sleep(std::time::Duration::from_millis(wait));
    }
    done()
}

/// Unlinks the files, file 0 last, so that a read of this moment does not take the record for one that lost its start. How many stayed.
fn unlink_all(folder: &Path, files: &[(u64, String)]) -> usize {
    files.iter().rev().filter(|(_, name)| !unlink(&folder.join(name))).count()
}

impl Record {
    /// Over what this host ever writes: the sweep removes it first and leaves its size out of the sum.
    pub fn over_bound(&self) -> bool {
        self.bytes > RECORD_MAX
    }

    /// Removes its files, each by the name it was listed with. Returns how many stayed, for `left`.
    pub fn remove(&self, data_dir: &Path) -> usize {
        match folder(data_dir) {
            Ok(Some(folder)) => unlink_all(&folder, &self.files),
            Ok(None) => 0,
            Err(_) => self.files.len(),
        }
    }
}

/// Removes what there is of one run's record, after its writer is dropped. Returns how many files stayed, for `left`; 1 where that cannot be
/// seen.
pub fn remove(data_dir: &Path, execution: &str) -> usize {
    match folder(data_dir) {
        Ok(Some(folder)) => files_of(&folder, execution).map_or(1, |files| unlink_all(&folder, &files)),
        Ok(None) => 0,
        Err(_) => 1,
    }
}

/// A page of a record. `any` and `ended` speak of the whole record, not of the page.
#[derive(Debug, Default)]
pub struct Page {
    pub entries: Vec<TranscriptEntry>,
    /// The `after` of the next page, when there is more now.
    pub next: Option<u64>,
    /// The record has an entry.
    pub any: bool,
    /// Its last entry is the end of the run.
    pub ended: bool,
    /// A name of the record is no plain file, or file 0 is gone from among later ones: the state is `incomplete`.
    pub damaged: bool,
}

impl Page {
    fn add(&mut self, entry: TranscriptEntry, size: &mut usize) {
        if self.next.is_some() {
            return;
        }
        let len = serde_json::to_vec(&entry).map_or(0, |json| json.len().saturating_add(1));
        if !self.entries.is_empty() && size.saturating_add(len) >= PAGE_MAX {
            self.next = self.entries.last().map(|e| e.n);
            return;
        }
        *size = size.saturating_add(len);
        self.entries.push(entry);
    }
}

/// The start of a plain file; `None`: the name is a link, a pipe or a folder, and is not opened.
pub(crate) fn contents(path: &Path) -> Result<Option<Vec<u8>>> {
    if !std::fs::symlink_metadata(path)?.is_file() {
        return Ok(None);
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::custom_flags(&mut options, libc::O_NONBLOCK | libc::O_NOFOLLOW);
    let file = options.open(path)?;
    if !file.metadata()?.is_file() {
        return Ok(None);
    }
    let mut out = Vec::new();
    file.take(FIRST_MAX).read_to_end(&mut out)?;
    #[cfg(test)]
    READ.set(READ.get() + out.len());
    Ok(Some(out))
}

/// The entries after `after`, from file 0 and the two highest numbers. A line that does not read as an entry is passed over, and so is one
/// whose `n` is not above the one before; numbers that are missing become one gap. An answer is written from the entry, never from the line.
///
/// An error means that entries may be there and were not seen, so the caller must not page on: the host answers `write_failed` when the row
/// says `failed`, else `internal`.
///
/// Ask whether the run is going before this read, not after: a run that ends in between would read as cut short. And a removal that falls
/// between the listing and the reading gives a `damaged` page with little or nothing: read the row again before saying `incomplete`.
pub fn read(data_dir: &Path, execution: &str, after: u64) -> Result<Page> {
    let mut page = Page::default();
    let Some(folder) = folder(data_dir)? else { return Ok(page) };
    let files = files_of(&folder, execution)?;
    if files.is_empty() {
        return Ok(page);
    }
    let start = file_name(execution, 0);
    let later: Vec<_> = files.iter().filter(|(k, _)| *k > 0).collect();
    // file 0 is asked for by its name, listed or not
    let names = std::iter::once((0, start.as_str())).chain(later.iter().skip(later.len().saturating_sub(2)).map(|(k, name)| (*k, name.as_str())));
    let (mut last, mut size, mut later_began) = (0u64, 0, false);
    for (k, name) in names {
        let bytes = match contents(&folder.join(name)) {
            Ok(Some(bytes)) => bytes,
            Ok(None) => {
                page.damaged = true;
                continue;
            }
            // gone: the writer may have turned to a new file since the folder was listed. File 0 it never deletes alone.
            Err(e) if e.kind() == ErrorKind::NotFound => {
                page.damaged |= k == 0 && !later.is_empty();
                continue;
            }
            Err(e) => return Err(e),
        };
        for line in bytes.split_inclusive(|&c| c == b'\n') {
            // a line with no end is one that was cut as it was written
            let Some(json) = line.strip_suffix(b"\n").filter(|_| line.len() <= LINE_MAX) else { continue };
            let Ok(entry) = serde_json::from_slice::<TranscriptEntry>(json) else { continue };
            if entry.n <= last || entry.n > N_MAX || !fits(&entry) {
                continue;
            }
            // the size limit took entries only between file 0 and a later one whose number says that a file was deleted
            let why = (k > 1 && !later_began).then_some(TranscriptWhy::Size);
            later_began |= k > 0;
            // numbers that neither the record nor the caller has
            let missing = entry.n.saturating_sub(1).saturating_sub(last.max(after));
            if missing > 0 {
                let gap = TranscriptEntry { n: entry.n.saturating_sub(1), at: entry.at.clone(), kind: TranscriptKind::Gap, why, count: Some(missing), ..Default::default() };
                page.add(gap, &mut size);
            }
            (last, page.any, page.ended) = (entry.n, true, entry.kind == TranscriptKind::End);
            if entry.n > after {
                page.add(entry, &mut size);
            }
        }
    }
    if page.damaged {
        // what is missing of such a record is not said to be what its size took
        page.entries.iter_mut().filter(|e| e.why == Some(TranscriptWhy::Size)).for_each(|e| e.why = None);
    }
    Ok(page)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Tmp(PathBuf);

    impl Tmp {
        fn new(tag: &str) -> Tmp {
            let mut id = [0u8; 8];
            getrandom::fill(&mut id).unwrap();
            let dir = std::env::temp_dir().join(format!("iketerm-record-{tag}-{:016x}", u64::from_le_bytes(id)));
            std::fs::create_dir_all(&dir).unwrap();
            Tmp(dir)
        }
        /// A file of the records' folder, with the folder made.
        fn file(&self, name: &str) -> PathBuf {
            std::fs::create_dir_all(self.0.join(DIR)).unwrap();
            self.0.join(DIR).join(name)
        }
    }

    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    const ID: &str = "ex-0a1b";

    fn said(text: &str) -> TranscriptEntry {
        TranscriptEntry { at: "2026-12-24T00:00:00Z".into(), text: Some(text.into()), ..Default::default() }
    }

    fn end() -> TranscriptEntry {
        TranscriptEntry { at: "2026-12-24T00:00:01Z".into(), kind: TranscriptKind::End, outcome: Some("succeeded".into()), ..Default::default() }
    }

    fn names(t: &Tmp) -> Vec<String> {
        let mut out: Vec<String> = std::fs::read_dir(t.0.join(DIR)).map(|d| d.map(|e| e.unwrap().file_name().into_string().unwrap()).collect()).unwrap_or_default();
        out.sort();
        out
    }

    fn line(n: u64) -> String {
        format!("{{\"n\":{n},\"at\":\"t\",\"kind\":\"text\",\"text\":\"e{n}\"}}\n")
    }

    /// The numbers of the entries, a gap as `-count`.
    fn shape(entries: &[TranscriptEntry]) -> Vec<i64> {
        entries.iter().map(|e| if e.kind == TranscriptKind::Gap { -(e.count.unwrap() as i64) } else { e.n as i64 }).collect()
    }

    /// Every page from the start, each within its bound.
    fn whole(t: &Tmp) -> Vec<TranscriptEntry> {
        let (mut out, mut after) = (Vec::new(), 0);
        loop {
            let page = read(&t.0, ID, after).unwrap();
            assert!(page.entries.iter().map(|e| serde_json::to_vec(e).unwrap().len() + 1).sum::<usize>() < PAGE_MAX);
            out.extend(page.entries);
            let Some(next) = page.next else { return out };
            assert!(next > after, "a page that does not move on");
            after = next;
        }
    }

    /// A link to a folder: a symlink, on Windows a junction, which needs no right.
    fn link(target: &Path, at: &Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, at).unwrap();
        #[cfg(windows)]
        assert!(std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(at).arg(target).status().unwrap().success());
        let made = std::fs::symlink_metadata(at).unwrap();
        assert!(made.file_type().is_symlink() && !made.is_dir(), "a link is not taken for a folder");
    }

    #[test]
    fn a_long_record_keeps_its_start_and_its_end_within_a_mebibyte_after_every_append() {
        let t = Tmp::new("long");
        let mut w = Writer::new(&t.0, ID);
        assert!(!t.0.join(DIR).exists(), "no disk before the first entry");
        let total = 45u64;
        for i in 1..=total {
            // near the largest the filter keeps, and no two files filled to the same byte
            w.append(if i == total { end() } else { said(&"x".repeat(60_000 - 911 * (i as usize % 7))) }).unwrap();
            let files = names(&t);
            let sizes: Vec<u64> = files.iter().map(|f| std::fs::metadata(t.0.join(DIR).join(f)).unwrap().len()).collect();
            assert!(files.len() <= 3 && sizes.iter().sum::<u64>() <= 1 << 20, "{files:?} {sizes:?}");
            assert_eq!(list(&t.0).unwrap().iter().map(|r| r.bytes).sum::<u64>(), sizes.iter().sum::<u64>());
            assert!(files.contains(&file_name(ID, 0)));
            let got = whole(&t);
            assert_eq!((got[0].n, got.last().unwrap().n), (1, i), "the start and what was just written");
            assert!(got.iter().filter(|e| e.kind == TranscriptKind::Gap).count() <= 1);
            for pair in got.windows(2) {
                let step = if pair[1].kind == TranscriptKind::Gap { pair[1].count.unwrap() } else { 1 };
                assert_eq!(pair[1].n, pair[0].n + step, "the gap says how many were left out");
                assert!(pair[1].kind != TranscriptKind::Gap || pair[1].why == Some(TranscriptWhy::Size));
            }
            if files.len() == 3 {
                let tail: usize = got.iter().rev().take_while(|e| e.kind != TranscriptKind::Gap).map(|e| serde_json::to_vec(e).unwrap().len() + 1).sum();
                assert!(tail as u64 >= NEXT_MAX - 61_000, "{tail}");
            }
            let page = read(&t.0, ID, 0).unwrap();
            assert_eq!((page.any, page.ended, page.damaged), (true, i == total, false), "of the whole record, not of the first page");
            assert!(!list(&t.0).unwrap()[0].over_bound());
        }
        assert!(!names(&t).contains(&file_name(ID, 1)), "the numbers went on");
        assert_eq!(whole(&t).last().unwrap().outcome.as_deref(), Some("succeeded"));
        // killed between the removal of the old file and the first line of the new one
        let last = list(&t.0).unwrap()[0].files.last().unwrap().1.clone();
        std::fs::write(t.0.join(DIR).join(last), "").unwrap();
        let got = whole(&t);
        assert!(got[0].n == 1 && got.len() > 8 && !read(&t.0, ID, 0).unwrap().ended);
    }

    #[test]
    fn a_record_cut_anywhere_in_its_last_line_reads_what_was_whole() {
        let t = Tmp::new("cut");
        let mut w = Writer::new(&t.0, ID);
        for text in ["một", "hai ❤", "ba 👩‍💻"] {
            w.append(said(text)).unwrap();
        }
        drop(w);
        let path = t.0.join(DIR).join(file_name(ID, 0));
        let bytes = std::fs::read(&path).unwrap();
        let two = bytes.split_inclusive(|&c| c == b'\n').take(2).map(<[u8]>::len).sum::<usize>();
        for at in two..=bytes.len() {
            std::fs::write(&path, &bytes[..at]).unwrap();
            let texts: Vec<_> = read(&t.0, ID, 0).unwrap().entries.into_iter().map(|e| e.text.unwrap()).collect();
            assert_eq!(texts, ["một", "hai ❤", "ba 👩‍💻"][..if at == bytes.len() { 3 } else { 2 }], "cut at {at}");
        }
    }

    #[test]
    fn a_write_that_fails_stops_the_record_and_what_was_written_stays_whole() {
        for linked in [false, true] {
            let t = Tmp::new("fail");
            let next = t.file(&file_name(ID, 1));
            let target = t.0.join("elsewhere");
            std::fs::create_dir(&target).unwrap();
            if linked { link(&target, &next) } else { std::fs::write(&next, "not ours\n").unwrap() }
            let mut w = Writer::new(&t.0, ID);
            let text = "y".repeat(60_000);
            let written = (0..20).take_while(|_| w.append(said(&text)).is_ok()).count();
            assert!((1..20).contains(&written));
            assert!(w.append(said("small enough for file 0")).is_err(), "it does not go on");
            let got = read(&t.0, ID, 0).unwrap();
            assert!(got.any && !got.ended && got.damaged == linked);
            assert_eq!(whole(&t).len(), written);
            assert!(whole(&t).iter().all(|e| e.text.as_deref() == Some(&text)));
            assert!(std::fs::read_dir(&target).unwrap().next().is_none(), "nothing went through the link");
            if !linked {
                assert_eq!(std::fs::read_to_string(&next).unwrap(), "not ours\n");
            }
        }
    }

    #[test]
    fn nothing_is_read_written_or_removed_through_a_link_in_place_of_the_folder() {
        // put there after the record was listed
        let t = Tmp::new("swapped");
        Writer::new(&t.0, ID).append(said("x")).unwrap();
        let listed = list(&t.0).unwrap();
        std::fs::remove_dir_all(t.0.join(DIR)).unwrap();
        let outside = t.0.join("outside");
        std::fs::create_dir(&outside).unwrap();
        std::fs::write(outside.join(file_name(ID, 0)), line(1)).unwrap();
        link(&outside, &t.0.join(DIR));
        assert_eq!(listed[0].remove(&t.0), 1);
        assert_eq!(std::fs::read_to_string(outside.join(file_name(ID, 0))).unwrap(), line(1));

        let t = Tmp::new("linked");
        let outside = t.0.join("outside");
        std::fs::create_dir(&outside).unwrap();
        std::fs::write(outside.join(file_name(ID, 0)), line(1)).unwrap();
        link(&outside, &t.0.join(DIR));
        assert!(Writer::new(&t.0, "ex-ff").append(said("x")).is_err());
        assert!(read(&t.0, ID, 0).is_err(), "not read as a record with nothing in it");
        assert!(list(&t.0).is_err());
        assert_eq!(remove(&t.0, ID), 1, "not said to be all gone");
        assert_eq!(std::fs::read_to_string(outside.join(file_name(ID, 0))).unwrap(), line(1));
        assert_eq!(std::fs::read_dir(&outside).unwrap().count(), 1);
        // a file in its place
        let t = Tmp::new("file");
        std::fs::write(t.0.join(DIR), "x").unwrap();
        assert!(Writer::new(&t.0, ID).append(said("x")).is_err() && list(&t.0).is_err() && read(&t.0, ID, 0).is_err());
        // and none: nothing to say and nothing left
        let t = Tmp::new("none");
        assert!(list(&t.0).unwrap().is_empty() && !read(&t.0, ID, 0).unwrap().any);
        assert_eq!(remove(&t.0, ID), 0);
    }

    #[test]
    fn a_link_with_the_name_of_a_record_goes_and_its_target_stays() {
        let t = Tmp::new("names");
        let target = t.0.join("target");
        std::fs::create_dir(&target).unwrap();
        std::fs::write(target.join("keep"), line(1)).unwrap();
        link(&target, &t.file(&file_name(ID, 1)));
        #[cfg(unix)]
        std::os::unix::fs::symlink(target.join("keep"), t.file(&file_name(ID, 0))).unwrap();
        let page = read(&t.0, ID, 0).unwrap();
        assert!(!page.any && page.damaged, "a link is not followed");
        assert_eq!(remove(&t.0, ID), 0);
        assert!(names(&t).is_empty());
        assert_eq!(std::fs::read_to_string(target.join("keep")).unwrap(), line(1));
    }

    #[test]
    fn forged_files_are_answered_or_dropped_and_no_more_than_three_files_are_read() {
        let t = Tmp::new("forged");
        let long = |field: &str, len: usize| format!("{{\"n\":8,\"at\":\"t\",\"kind\":\"text\",\"{field}\":\"{}\"}}\n", "z".repeat(len));
        let lines = [
            line(u64::MAX),
            line(N_MAX + 1),
            line(0),
            line(3),
            line(2),
            line(3),
            "not json\n".into(),
            "{\"n\":4,\"at\":\"t\",\"kind\":\"thinking\"}\n".into(),
            format!("{}\n", "[".repeat(10_000)),
            format!("{{\"n\":4,\"at\":\"t\",\"kind\":\"text\",\"text\":{}{}}}\n", "[".repeat(5_000), "]".repeat(5_000)),
            // nesting that would overflow a stack, in a field nobody reads: passed over without one
            format!("{{\"n\":4,\"at\":\"t\",\"kind\":\"text\",\"deep\":{}{}}}\n", "[".repeat(10_000), "]".repeat(10_000)),
            // every field within its length, and the line over its own
            long("unread", LINE_MAX),
            long("text", TEXT_MAX + 1),
            long("tool", ID_MAX + 1),
            long("call", ID_MAX + 1),
            long("sub", ID_MAX + 1),
            long("outcome", WORD_MAX + 1),
            format!("{{\"n\":8,\"at\":\"{}\",\"kind\":\"text\"}}\n", "t".repeat(WORD_MAX + 1)),
            line(7),
        ];
        std::fs::write(t.file(&file_name(ID, 0)), lines.concat()).unwrap();
        READ.set(0);
        let got = read(&t.0, ID, 0).unwrap();
        assert_eq!(READ.get(), lines.concat().len());
        assert!(got.entries.iter().all(|e| e.why.is_none()), "nothing was deleted for size");
        assert_eq!(shape(&got.entries), [-2, 3, 4, -2, 7], "{:?}", got.entries);
        assert_eq!((got.next, got.any, got.ended), (None, true, false));
        // a caller that has a part of the gap is told of the rest only
        assert_eq!(shape(&read(&t.0, ID, 4).unwrap().entries), [-2, 7]);
        assert_eq!(shape(&read(&t.0, ID, 6).unwrap().entries), [7]);
        assert_eq!(shape(&read(&t.0, ID, u64::MAX).unwrap().entries), [] as [i64; 0]);
        // a thousand file numbers, one over `u64` and a second name for 0; a line with no end; the largest `n`
        for k in 1..=1000u64 {
            std::fs::write(t.file(&file_name(ID, k)), line(10 + k)).unwrap();
        }
        std::fs::write(t.file(&format!("{ID}.00.jsonl")), line(9)).unwrap();
        std::fs::write(t.file(&format!("{ID}.{}.jsonl", u64::MAX)), line(N_MAX)).unwrap();
        std::fs::write(t.file(&format!("{ID}.999999999999999999999999.jsonl")), "z".repeat(600 * 1024)).unwrap();
        READ.set(0);
        let got = read(&t.0, ID, 7).unwrap();
        assert_eq!(shape(&got.entries), [-((N_MAX - 8) as i64), N_MAX as i64], "file 0 and the two highest");
        // of the line with no end only what a file may hold
        assert_eq!(READ.get(), lines.concat().len() + line(N_MAX).len() + FIRST_MAX as usize);
        // what is no record file is left alone
        let others = ["notes.txt", "ex-AB.0.jsonl", "ex-.0.jsonl", "ex-ab.x.jsonl", "ex-ab..jsonl", "ex-ab.0.jsonl.bak", "ex-ab.0.1.jsonl"];
        for other in others {
            std::fs::write(t.file(other), "x").unwrap();
        }
        let all = list(&t.0).unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!((all[0].execution.as_str(), all[0].files.len()), (ID, 1004));
        assert_eq!(all[0].remove(&t.0), 0);
        assert_eq!(names(&t), { let mut o = others.map(String::from).to_vec(); o.sort(); o });
    }

    #[test]
    fn a_gap_says_size_only_where_a_file_was_deleted_for_it_and_a_damaged_record_never() {
        let whys = |files: &[(u64, u64)]| {
            let t = Tmp::new("why");
            for &(k, n) in files {
                std::fs::write(t.file(&file_name(ID, k)), line(n)).unwrap();
            }
            let page = read(&t.0, ID, 0).unwrap();
            (page.damaged, shape(&page.entries), page.entries.iter().filter_map(|e| e.why).count())
        };
        assert_eq!(whys(&[(0, 1), (2, 5), (3, 6)]), (false, vec![1, -3, 5, 6], 1));
        // files 0 and 1: none was deleted, whatever is missing
        assert_eq!(whys(&[(0, 1), (1, 5)]), (false, vec![1, -3, 5], 0));
        assert_eq!(whys(&[(0, 1), (1, 2), (2, 7)]), (false, vec![1, 2, -4, 7], 0));
        // file 0 is never deleted alone
        assert_eq!(whys(&[(4, 10), (5, 11)]), (true, vec![-9, 10, 11], 0));
        // a link in place of the middle file, after the first gap was made
        let t = Tmp::new("middle");
        std::fs::write(t.file(&file_name(ID, 0)), line(1)).unwrap();
        link(&t.0, &t.file(&file_name(ID, 4)));
        std::fs::write(t.file(&file_name(ID, 5)), line(20)).unwrap();
        let page = read(&t.0, ID, 0).unwrap();
        assert_eq!((page.damaged, page.any, shape(&page.entries)), (true, true, vec![1, -18, 20]));
        assert!(page.entries.iter().all(|e| e.why.is_none()));
        // and a folder
        std::fs::create_dir(t.file(&file_name(ID, 6))).unwrap();
        assert!(read(&t.0, ID, 0).unwrap().damaged);
    }

    #[test]
    fn a_file_that_cannot_be_read_is_an_error_and_not_a_shorter_record() {
        let t = Tmp::new("closed");
        std::fs::write(t.file(&file_name(ID, 0)), line(1)).unwrap();
        std::fs::write(t.file(&file_name(ID, 2)), line(5)).unwrap();
        let shut = t.file(&file_name(ID, 2));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&shut, std::fs::Permissions::from_mode(0o000)).unwrap();
            // SAFETY: no argument and no effect. Root reads where the mode says no.
            if unsafe { libc::geteuid() } == 0 {
                return;
            }
        }
        // as a scanner holds it: shared with nobody
        #[cfg(windows)]
        let _held = {
            use std::os::windows::fs::OpenOptionsExt;
            OpenOptions::new().read(true).share_mode(0).open(&shut).unwrap()
        };
        let got = read(&t.0, ID, 0);
        assert!(got.is_err(), "{got:?}");
        assert!(shut.exists() || cfg!(windows));
    }

    #[test]
    fn a_record_over_what_the_host_writes_is_told_apart() {
        let t = Tmp::new("over");
        let file = File::create(t.file(&file_name(ID, 0))).unwrap();
        file.set_len(RECORD_MAX).unwrap();
        assert!(!list(&t.0).unwrap()[0].over_bound());
        // a size set while the file is held open is seen
        file.set_len(RECORD_MAX + 1).unwrap();
        assert!(list(&t.0).unwrap()[0].over_bound());
    }

    #[test]
    fn a_removal_is_tried_again_for_a_moment_and_then_stops_the_record() {
        let tries = |from: u32| {
            let mut n = 0;
            let done = retried(|| {
                n += 1;
                n >= from
            });
            (done, n)
        };
        assert_eq!((tries(1), tries(3), tries(9)), ((true, 1), (true, 3), (false, 4)));
        // the file to delete at the next turn is a folder, which no try removes
        let t = Tmp::new("stays");
        let mut w = Writer::new(&t.0, ID);
        let text = "r".repeat(60_000);
        while !t.0.join(DIR).join(file_name(ID, 2)).exists() {
            w.append(said(&text)).unwrap();
        }
        std::fs::remove_file(t.file(&file_name(ID, 1))).unwrap();
        std::fs::create_dir(t.file(&file_name(ID, 1))).unwrap();
        std::fs::write(t.file(&file_name(ID, 1)).join("in it"), "x").unwrap();
        assert!((0..10).any(|_| w.append(said(&text)).is_err()));
        assert!(!t.0.join(DIR).join(file_name(ID, 3)).exists(), "no new file while the old one stays");
        assert_eq!(remove(&t.0, ID), 1);
    }

    #[cfg(unix)]
    #[test]
    fn a_pipe_with_the_name_of_a_record_is_answered_at_once() {
        let t = Tmp::new("pipe");
        for k in [0, 1] {
            let pipe = std::ffi::CString::new(t.file(&file_name(ID, k)).to_string_lossy().as_bytes()).unwrap();
            // SAFETY: `pipe` is a valid NUL-terminated path for the whole call.
            assert_eq!(unsafe { libc::mkfifo(pipe.as_ptr(), 0o600) }, 0);
        }
        let (tx, rx) = std::sync::mpsc::channel();
        let dir = t.0.clone();
        std::thread::spawn(move || tx.send(read(&dir, ID, 0).map(|p| (p.any, p.damaged)).ok()));
        assert_eq!(rx.recv_timeout(std::time::Duration::from_secs(10)), Ok(Some((false, true))));
        assert!(Writer::new(&t.0, ID).append(said("x")).is_err(), "and is not written into");
        assert_eq!(remove(&t.0, ID), 0);
    }

    #[cfg(unix)]
    #[test]
    fn the_folder_and_the_files_are_the_owners_alone() {
        use std::os::unix::fs::PermissionsExt;
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        let set = |p: &Path, m: u32| std::fs::set_permissions(p, std::fs::Permissions::from_mode(m)).unwrap();
        let t = Tmp::new("modes");
        Writer::new(&t.0, ID).append(said("x")).unwrap();
        assert_eq!((mode(&t.0.join(DIR)), mode(&t.0.join(DIR).join(file_name(ID, 0)))), (0o700, 0o600));
        set(&t.0.join(DIR), 0o755);
        Writer::new(&t.0, "ex-1").append(said("x")).unwrap();
        assert_eq!(mode(&t.0.join(DIR)), 0o700, "set again");
        set(&t.0.join(DIR), 0o500);
        // SAFETY: no argument and no effect. Root writes where the mode says no.
        if unsafe { libc::geteuid() } != 0 {
            assert!(Writer::new(&t.0, "ex-2").append(said("x")).is_err(), "a folder the owner closed stays closed");
            assert_eq!(mode(&t.0.join(DIR)), 0o500);
        }
        set(&t.0.join(DIR), 0o700);
    }

    #[test]
    fn a_record_a_reader_holds_open_is_still_turned_over_and_removed() {
        let t = Tmp::new("held");
        let mut w = Writer::new(&t.0, ID);
        let text = "h".repeat(60_000);
        let mut held = Vec::new();
        for i in 0..30 {
            w.append(said(&text)).unwrap();
            if i % 4 == 0 {
                // a name Windows has already let go of does not open
                held.extend(names(&t).iter().filter_map(|n| File::open(t.0.join(DIR).join(n)).ok()));
            }
        }
        drop(w);
        assert_eq!(remove(&t.0, ID), 0);
        assert!(!held.is_empty());
        drop(held);
        assert!(!read(&t.0, ID, 0).unwrap().any && names(&t).is_empty());
    }

    #[test]
    fn an_entry_over_its_limits_or_a_name_of_no_run_is_not_written() {
        let t = Tmp::new("limits");
        for id in ["", "ex-", "ex-G", "../ex-1", "ex-1/../..", "wr-1", &format!("ex-{}", "a".repeat(65))] {
            assert!(Writer::new(&t.0, id).append(said("x")).is_err(), "{id}");
        }
        assert!(!t.0.join(DIR).exists());
        // stopped by its first entry, it takes no later one
        let mut w = Writer::new(&t.0, ID);
        assert!(w.append(said(&"z".repeat(TEXT_MAX + 1))).is_err() && w.append(said("x")).is_err());
        assert!(!t.0.join(DIR).exists());
        let mut w = Writer::new(&t.0, ID);
        let id = format!("a{}", "é".repeat(100));
        w.append(TranscriptEntry { n: 99, tool: Some(id.clone()), call: Some(id.clone()), sub: Some(id.clone()), ..said("x") }).unwrap();
        let got = &read(&t.0, ID, 0).unwrap().entries[0];
        assert_eq!((got.n, got.tool.as_ref().map(String::len)), (1, Some(127)), "the writer numbers, and cuts at a character");
        assert!(got.tool == got.call && got.tool == got.sub);
        assert!(w.append(said(&"z".repeat(TEXT_MAX + 1))).is_err());
        assert!(w.append(said("x")).is_err(), "it does not go on");
        // within its own length, and over the line's with what JSON adds
        assert!(Writer::new(&t.0, "ex-1").append(said(&"\"".repeat(TEXT_MAX))).is_err());
        assert_eq!(whole(&t).len(), 1);
    }

    /// D2: what the lints do not see. A panic here would end every run and terminal of the host.
    #[test]
    fn the_source_calls_nothing_that_can_panic_unseen() {
        // each word in two pieces, so that this list is none of them
        let words = [["split", "_at"], ["split", "_off"], ["drain", "("], ["truncate", "("], ["replace", "_range"], ["copy_from", "_slice"], ["thread::", "spawn"]].map(|w| w.concat());
        let source = include_str!("transcript.rs").replace("\r\n", "\n");
        let code = source.split("\n#[cfg(test)]\nmod tests").next().unwrap();
        assert!(code.len() < source.len() && code.contains("pub fn read("));
        let found: Vec<_> = words.iter().filter(|w| code.contains(w.as_str())).collect();
        assert!(found.is_empty(), "{found:?}");
    }
}
