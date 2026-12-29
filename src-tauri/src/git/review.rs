//! What a task's folder would put in a pull request (IKE-199): its branch against a base of origin's, commits and the work not
//! committed yet, untracked files included. The host reads it for the Desktop, on whichever machine the folder is.
//!
//! Since IKE-273 every git command here goes through `hardened`: the folder's config is checked first, hooks are off, and the one push
//! (`create_pr`, for the push gate and for the Desktop's "Tạo PR") sends the approved commit, by its hash, to a branch origin does not have.

use std::collections::{BTreeMap, HashSet};
use std::path::Path;
use std::sync::Mutex;

use sha2::{Digest, Sha256};

use super::hardened::{self, Git, Opened, READ_SECS};
use crate::host_proto::msg::{ReviewFile, ReviewOk};
use crate::host_proto::{PushCommit, PushGate, PushPath};
use crate::lang::tr;

use super::{inside_worktree, parse_changes, MAX_DIFF_BYTES};

/// The most commits and paths a push gate lists; the totals say how many there are.
pub const LIST_MAX: usize = 50;
/// A pull request's title and body.
pub const TITLE_MAX: usize = 200;
pub const BODY_MAX: usize = 16 * 1024;

/// origin's branches as `origin/<name>`, without `origin/HEAD`.
fn origin_branches(g: &Git, top: &str) -> Result<Vec<String>, String> {
    let out = g.git(top, &["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin/"], READ_SECS)?;
    Ok(out.lines().filter(|b| b.starts_with("origin/") && *b != "origin/HEAD").map(str::to_owned).collect())
}

/// Why no pull request can be made from the folder now, or none.
fn blocked(g: &Git, top: &str, branch: &Option<String>) -> Option<String> {
    if branch.is_none() {
        return Some(tr("HEAD đang tách khỏi nhánh", "HEAD is detached"));
    }
    let busy = ["MERGE_HEAD", "rebase-merge", "rebase-apply", "CHERRY_PICK_HEAD"]
        .iter()
        .any(|p| g.git(top, &["rev-parse", "--git-path", p], READ_SECS).is_ok_and(|rel| Path::new(top).join(rel).exists()));
    busy.then(|| tr("Đang merge hoặc rebase dở", "A merge or rebase is in progress"))
}

/// Most bytes hashed to tell that files under a filter are as git holds them; a file past it stays changed. It bounds the time one
/// read of a folder with large such files takes.
const SAME_BYTES: u64 = 2 << 30;

/// The size and sha256 a Git LFS pointer names; `None` for anything but its three lines.
fn pointer(blob: &str) -> Option<(u64, &str)> {
    let (oid, size) = blob.strip_prefix("version https://git-lfs.github.com/spec/v1\noid sha256:")?.split_once("\nsize ")?;
    let n: u64 = size.strip_suffix('\n')?.parse().ok()?;
    (oid.len() == 64 && oid.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) && size == format!("{n}\n")).then_some((n, oid))
}

/// `git status`, without the files that read as changed only because no filter runs: under a filter, changed in the working tree
/// alone and not in mode, held by the index as a Git LFS pointer, and of its size and sha256 on disk. Also their paths. The list of
/// a review, its stamp, its block and what a commit adds all start from this.
fn status(g: &Git, top: &str) -> Result<(String, HashSet<String>), String> {
    let out = g.run(top, &["status", "--porcelain=v1", "-uall", "-z"], None, READ_SECS)?;
    // a list cut at the limit is most often a folder that should be ignored
    if out.stdout.len() >= crate::fetch::MAX_OUTPUT {
        return Err(tr(
            "Quá nhiều file thay đổi cho một PR; thêm thư mục không cần vào .gitignore rồi xem lại",
            "Too many changed files for one pull request; add the folders that should not be in it to .gitignore, then review again",
        ));
    }
    let all = hardened::ok_within("git status", out, usize::MAX)?.trim_end().to_owned();
    let mut same = HashSet::new();
    // only a change of the working tree alone is ever taken out: a staged one is a change whatever the disk holds
    let alone: HashSet<&str> = all.split('\0').filter_map(|e| e.strip_prefix(" M ")).collect();
    if alone.is_empty() {
        return Ok((all, same));
    }
    // `:<mode> <mode> <blob of the index> <zeros> M`, then the path
    let raw = g.git(top, &["diff-files", "--raw", "--no-renames", "--no-abbrev", "-z"], READ_SECS)?;
    let mut blobs = BTreeMap::new();
    let mut parts = raw.split('\0');
    while let (Some(meta), Some(path)) = (parts.next(), parts.next()) {
        if let [old, new, blob, _, "M"] = meta.split(' ').collect::<Vec<_>>()[..]
            && old.trim_start_matches(':') == new
            && new.starts_with("100")
            && alone.contains(path)
        {
            blobs.insert(path, blob);
        }
    }
    let under = with_filter(g, top, &blobs.keys().copied().collect::<Vec<_>>())?;
    // sizes first, so that only what may be a pointer is read
    let ids: String = under.iter().map(|p| format!("{}\n", blobs[p])).collect();
    let sizes = if under.is_empty() { String::new() } else { g.git_with(top, &["cat-file", "--batch-check"], &ids, READ_SECS)? };
    let small: Vec<(&str, &str, usize)> = under.iter().zip(sizes.lines()).filter_map(|(p, line)| Some((*p, blobs[p], line.rsplit_once(' ')?.1.parse().ok().filter(|n| *n <= 200)?))).collect();
    let ids: String = small.iter().map(|(_, id, _)| format!("{id}\n")).collect();
    let out = if small.is_empty() { String::new() } else { g.run(top, &["cat-file", "--batch"], Some(&ids), READ_SECS)?.stdout };
    let (mut rest, mut left) = (out.as_str(), SAME_BYTES);
    for (path, id, size) in small {
        // answered in the order asked, each a head line, `size` bytes and a line end; the next head is looked for only past them, so
        // what a blob holds is never read as one
        let Some(body) = rest.strip_prefix(&format!("{id} blob {size}\n")) else { break };
        let (Some(blob), Some(next)) = (body.get(..size), body.get(size + 1..)) else { break };
        // a blob that is not text does not keep its length here, so where the next answer starts is not known
        if blob.contains('\u{fffd}') {
            break;
        }
        rest = next;
        let Some((bytes, oid)) = pointer(blob) else { continue };
        // no link followed; the size first, and the bytes are hashed only when it is the same
        let Some((file, meta)) = hardened::open_regular(&Path::new(top).join(path), false) else { continue };
        if meta.len() != bytes || bytes > left {
            continue;
        }
        left -= bytes;
        let mut hash = Sha256::new();
        if std::io::copy(&mut std::io::Read::take(file, bytes + 1), &mut hash).is_ok_and(|n| n == bytes) && format!("{:x}", hash.finalize()) == oid {
            same.insert(path.to_owned());
        }
    }
    let kept: Vec<&str> = all.split('\0').filter(|e| !e.strip_prefix(" M ").is_some_and(|p| same.contains(p))).collect();
    Ok((kept.join("\0"), same))
}

/// With hooks off, Git LFS uploads nothing, and a filter changes what is committed: a change with a path that has a `filter` attribute (from
/// any `.gitattributes`, a new one in the change too, or `info/attributes`) is pushed from Changes.
fn filtered(g: &Git, top: &str, paths: &[&str]) -> Result<Option<String>, String> {
    Ok((!with_filter(g, top, paths)?.is_empty()).then(|| tr("Thay đổi này có file dùng filter của git (như Git LFS): push tay từ Changes", "This change has files with a git filter (such as Git LFS): push it from Changes")))
}

/// Those of `paths` with a `filter` attribute.
fn with_filter<'a>(g: &Git, top: &str, paths: &[&'a str]) -> Result<Vec<&'a str>, String> {
    if paths.is_empty() {
        return Ok(vec![]);
    }
    let list: String = paths.iter().map(|p| format!("{p}\0")).collect();
    let out = g.git_with(top, &["check-attr", "-z", "--stdin", "filter"], &list, READ_SECS)?;
    let parts: Vec<&str> = out.split_terminator('\0').collect();
    // three fields a path, in the order asked
    if parts.len() != 3 * paths.len() {
        return Err(tr("git check-attr không trả lời đủ cho từng file", "git check-attr did not answer for every file"));
    }
    Ok(paths.iter().zip(parts.chunks(3)).filter(|(_, c)| !matches!(c[2], "unspecified" | "unset")).map(|(p, _)| *p).collect())
}

/// The forge of origin from its fetch and push addresses, which must have the same host: `github.com` is GitHub and `gitlab.com` GitLab;
/// another host only when `gh` (else `glab`) is logged in to it. Gives `github` or `gitlab` and `<host>/<owner>/<name>`, or why not.
pub fn forge_of(fetch: &str, push: &str, logged_in: impl Fn(&str, &str) -> bool) -> Result<(&'static str, String), String> {
    let not = || tr("origin không phải forge mà host này đã đăng nhập", "origin is not a forge this host is logged in to");
    let (Some(a), Some(b)) = (hardened::host_of(fetch), hardened::host_of(push)) else { return Err(not()) };
    if a != b {
        return Err(tr("Địa chỉ fetch và push của origin khác host", "origin's fetch and push addresses are on different hosts"));
    }
    let repo = hardened::repo_of(push).ok_or_else(not)?;
    let forge = match a.as_str() {
        "github.com" => "github",
        "gitlab.com" => "gitlab",
        h if logged_in("gh", h) => "github",
        h if logged_in("glab", h) => "gitlab",
        _ => return Err(not()),
    };
    Ok((forge, repo))
}

/// origin's fetch and push addresses, as git resolves them (the user's own global `insteadOf` and `pushInsteadOf` too: the folder's are
/// refused).
fn origin_urls(g: &Git, top: &str) -> Result<(String, String), String> {
    let no = |_| tr("Repo không có origin", "The repo has no origin");
    let fetch = g.git(top, &["remote", "get-url", "origin"], READ_SECS).map_err(no)?;
    let push = g.git(top, &["remote", "get-url", "--push", "origin"], READ_SECS).map_err(no)?;
    Ok((fetch, push))
}

fn forge(g: &Git, top: &str) -> Result<(&'static str, String), String> {
    let (fetch, push) = origin_urls(g, top)?;
    forge_of(&fetch, &push, |tool, host| g.tool(tool, &["auth", "status", "--hostname", host], None, READ_SECS).is_ok())
}

/// More changed paths than this is a folder no pull request should hold whole (a dependency folder not ignored, say).
const PATHS_MAX: usize = 2000;

/// Splits `-z` output of `--name-status` into (status, path) pairs.
fn name_status(text: &str) -> Vec<(String, String)> {
    let parts: Vec<&str> = text.split('\0').filter(|p| !p.is_empty()).collect();
    parts.chunks(2).filter(|c| c.len() == 2).map(|c| (c[0][..1].to_owned(), c[1].to_owned())).collect()
}

/// The folder's git once its config passed the allowlist; a refusal is an error here.
fn ready(data: &Path, path: &str) -> Result<Git, String> {
    match hardened::open(data, path)? {
        Opened::Ready(g) => Ok(g),
        Opened::Refused(why) => Err(why),
    }
}

/// The top of the repo the folder is in: every path of a review is relative to it, whichever subfolder a task ran in.
pub fn top(data: &Path, path: &str) -> Result<String, String> {
    let g = ready(data, path)?;
    g.git(path, &["rev-parse", "--show-toplevel"], READ_SECS).map_err(|_| tr(format!("{path} không phải repo git"), format!("{path} is not a git repo")))
}

/// Lines added in an untracked file, read from the file itself (one git process per file is too slow for many); none for a binary
/// or one that cannot be read, such as a nested repo git lists as `dir/`.
/// Only a regular file of at most 2 MB is read: a link may lead to a pipe or a device, and a big file is not counted.
fn untracked_lines(top: &str, file: &str) -> Option<u32> {
    let bytes = hardened::read_regular(&Path::new(top).join(file), 2_000_000, false)?;
    if bytes.contains(&0) {
        return None;
    }
    let n = bytes.iter().filter(|b| **b == b'\n').count() + usize::from(bytes.last().is_some_and(|b| *b != b'\n'));
    u32::try_from(n).ok()
}

/// Reads the folder's pull request against `base`, or origin's default branch. A folder whose config the allowlist refuses is read as
/// `blocked` with nothing else: no other git command runs in it.
pub fn read(data: &Path, path: &str, base: Option<&str>) -> Result<ReviewOk, String> {
    match hardened::open(data, path)? {
        Opened::Refused(why) => Ok(ReviewOk { cwd: path.to_owned(), blocked: Some(why), ..Default::default() }),
        Opened::Ready(g) => read_with(&g, path, base).map(|(r, _)| r),
    }
}

/// A nested repository (a gitlink, mode 160000) changed between `mb` and the working tree: the host does not push it.
fn nested_repo(raw: &str) -> bool {
    raw.split('\0').filter_map(|e| e.strip_prefix(':')).any(|e| e.split(' ').take(2).any(|m| m == "160000"))
}

/// What the stamp covered of the work not committed: each changed plain file and its blob, each changed link and where it points. What the
/// host's own commit may hold.
#[derive(Default)]
struct Covered {
    files: Vec<(String, String)>,
    links: Vec<(String, String)>,
}

/// Where a link points, as git keeps it (with `/` on every system).
fn link_target(p: &Path) -> Option<String> {
    let t = std::fs::read_link(p).ok()?.to_string_lossy().into_owned();
    Some(if cfg!(windows) { t.replace('\\', "/") } else { t })
}

/// The review, and what its stamp covered of the work not committed.
fn read_with(g: &Git, path: &str, base: Option<&str>) -> Result<(ReviewOk, Covered), String> {
    let git = |dir: &str, args: &[&str]| g.git(dir, args, READ_SECS);
    let cwd = git(path, &["rev-parse", "--show-toplevel"]).map_err(|_| tr(format!("{path} không phải repo git"), format!("{path} is not a git repo")))?;
    let branch = git(&cwd, &["symbolic-ref", "--short", "-q", "HEAD"]).ok().filter(|b| !b.is_empty());
    let bases = origin_branches(g, &cwd)?;
    let base = match base {
        Some(b) if bases.iter().any(|x| x == b) => Some(b.to_owned()),
        Some(b) => return Err(tr(format!("Không có branch {b}"), format!("No branch {b}"))),
        None => git(&cwd, &["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"]).ok().filter(|b| bases.contains(b)),
    };
    let mut r = ReviewOk { blocked: blocked(g, &cwd, &branch), forge: forge(g, &cwd).ok().map(|(f, _)| f.to_owned()), ..Default::default() };
    // the address the push goes to, as the user must see it before saying yes
    r.remote = origin_urls(g, &cwd).ok().map(|(_, push)| hardened::redact(&push));
    let (status, same) = self::status(g, &cwd)?;
    let many = parse_changes(&status).len();
    if many > PATHS_MAX {
        r.blocked = Some(tr(
            format!("{many} file thay đổi, quá nhiều cho một PR; thêm thư mục không cần vào .gitignore rồi xem lại"),
            format!("{many} changed files, too many for one pull request; add the folders it should not hold to .gitignore, then review again"),
        ));
    }
    if parse_changes(&status).iter().any(|c| c.path.contains('\n')) {
        r.blocked = Some(tr("Có tên file chứa xuống dòng: push tay từ Changes", "A file name holds a line break: push it by hand from Changes"));
    }
    let head = git(&cwd, &["rev-parse", "-q", "--verify", "HEAD"]).unwrap_or_default();
    // what each changed file holds now, and where each changed link points, so an edit after the review shows too
    let mut changed: Vec<String> = Vec::new();
    let mut covered = Covered::default();
    for c in parse_changes(&status).into_iter().filter(|c| inside_worktree(&c.path) && !c.path.contains('\n')) {
        let full = Path::new(&cwd).join(&c.path);
        match std::fs::symlink_metadata(&full) {
            Ok(m) if m.is_file() => changed.push(c.path),
            Ok(m) if m.file_type().is_symlink() => covered.links.push((c.path, link_target(&full).unwrap_or_default())),
            _ => {}
        }
    }
    let blobs = if changed.is_empty() || many > PATHS_MAX { String::new() } else { hash_files(g, &cwd, &changed)? };
    covered.files = changed.iter().cloned().zip(blobs.lines().map(str::to_owned)).collect();
    let links: String = covered.links.iter().map(|(p, t)| format!("{p}\0{t}\0")).collect();
    r.stamp = format!("{:x}", Sha256::digest(format!("{head}\0{}\0{status}\0{blobs}\0{links}", base.as_deref().unwrap_or("")).as_bytes()));
    if let Some(base) = &base {
        let mb = git(&cwd, &["merge-base", "HEAD", base])?;
        if r.blocked.is_none() && nested_repo(&git(&cwd, &["diff", "--raw", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", &mb])?) {
            r.blocked = Some(tr("Một repo lồng bên trong nằm trong thay đổi này: push tay từ Changes", "A nested repository is part of this change: push it by hand from Changes"));
        }
        r.ahead = git(&cwd, &["rev-list", "--count", &format!("{mb}..HEAD")])?.parse().unwrap_or(0);
        // on the base's own branch, or on origin's default one with another base picked: commits there would go straight to it
        let default = git(&cwd, &["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"]).unwrap_or_default();
        r.on_base = [base.as_str(), default.as_str()].iter().any(|b| b.strip_prefix("origin/").is_some_and(|b| branch.as_deref() == Some(b)));
        let committed: HashSet<String> = git(&cwd, &["diff", "--no-ext-diff", "--no-renames", "--name-only", "-z", &mb, "HEAD"])?.split('\0').filter(|p| !p.is_empty()).map(str::to_owned).collect();
        let changes = parse_changes(&status);
        let uncommitted: HashSet<&str> = changes.iter().map(|c| c.path.as_str()).collect();
        // the working tree against where the branch left its base: commits and work not committed, as the pull request will hold it
        let mut files: BTreeMap<String, ReviewFile> = BTreeMap::new();
        for (st, p) in name_status(&git(&cwd, &["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--name-status", "-z", &mb])?) {
            if same.contains(&p) && !committed.contains(&p) {
                continue;
            }
            let file = ReviewFile { committed: committed.contains(&p), uncommitted: uncommitted.contains(p.as_str()), path: p.clone(), status: st, added: None, removed: None };
            files.insert(p, file);
        }
        let numstat = git(&cwd, &["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--numstat", "-z", &mb])?;
        for rec in numstat.split('\0') {
            let mut c = rec.splitn(3, '\t');
            let (Some(a), Some(d), Some(p)) = (c.next(), c.next(), c.next()) else { continue };
            if let Some(f) = files.get_mut(p) {
                (f.added, f.removed) = (a.parse().ok(), d.parse().ok());
            }
        }
        for c in changes.iter().filter(|c| c.status == '?' && inside_worktree(&c.path)) {
            let added = if many > PATHS_MAX { None } else { untracked_lines(&cwd, &c.path) };
            let removed = added.map(|_| 0);
            files.insert(c.path.clone(), ReviewFile { path: c.path.clone(), status: "?".into(), added, removed, committed: false, uncommitted: true });
        }
        r.files = files.into_values().collect();
    }
    if r.blocked.is_none() && many <= PATHS_MAX {
        let mut paths: Vec<&str> = r.files.iter().map(|f| f.path.as_str()).collect();
        paths.extend(covered.files.iter().chain(&covered.links).map(|(p, _)| p.as_str()));
        r.blocked = filtered(g, &cwd, &paths)?;
    }
    Ok((ReviewOk { cwd, branch, base, bases, head, ..r }, covered))
}

/// The blob of each file as it is on disk, no filter applied, one line each (paths on stdin: many would pass the command line's limit).
fn hash_files(g: &Git, top: &str, paths: &[String]) -> Result<String, String> {
    let list: String = paths.iter().map(|p| format!("{p}\n")).collect();
    g.git_with(top, &["hash-object", "--no-filters", "--stdin-paths"], &list, READ_SECS)
}

/// In place of a patch, for a file `mb` holds as a Git LFS pointer and the folder holds as its content: no filter runs, so a patch
/// would set the pointer's lines against the file's bytes.
fn lfs_words(g: &Git, top: &str, mb: &str, file: &str) -> Option<String> {
    let held = g.git(top, &["cat-file", "blob", &format!("{mb}:{file}")], READ_SECS).ok()?;
    // git's answer comes without its last line end
    let held = format!("{held}\n");
    let (before, _) = pointer(&held)?;
    // no longer under a filter: what the folder holds is what a commit would take, and the patch shows it
    if with_filter(g, top, &[file]).ok()?.is_empty() {
        return None;
    }
    let at = Path::new(top).join(file);
    let now = std::fs::symlink_metadata(&at).ok().filter(std::fs::Metadata::is_file)?.len();
    if hardened::read_regular(&at, 200, false).is_some_and(|b| std::str::from_utf8(&b).is_ok_and(|t| pointer(t).is_some())) {
        return None;
    }
    Some(tr(
        format!("File Git LFS, không hiện nội dung ở đây. Trước: {before} byte. Trong thư mục: {now} byte."),
        format!("A Git LFS file, its content is not shown here. Before: {before} bytes. In the folder: {now} bytes."),
    ))
}

/// One file's patch: the working tree against where the branch left `base`; an untracked file against nothing. Cut when too long.
pub fn file_diff(data: &Path, path: &str, base: &str, file: &str) -> Result<String, String> {
    let g = ready(data, path)?;
    let top = g.git(path, &["rev-parse", "--show-toplevel"], READ_SECS)?;
    let path = top.as_str();
    if !inside_worktree(file) {
        return Err(tr(format!("Đường dẫn không hợp lệ: {file}"), format!("Invalid path: {file}")));
    }
    if !origin_branches(&g, path)?.iter().any(|b| b == base) {
        return Err(tr(format!("Không có branch {base}"), format!("No branch {base}")));
    }
    let untracked = g.git(path, &["status", "--porcelain=v1", "-uall", "-z", "--", file], READ_SECS)?.starts_with("??");
    let text = if untracked {
        // `--no-index` exits 1 when the files differ
        let out = g.run(path, &["diff", "--no-ext-diff", "--no-textconv", "--no-index", "--no-color", "--", "/dev/null", file], None, READ_SECS)?;
        if out.code.is_none_or(|c| c > 1) {
            return Err(hardened::redact(out.stderr.trim()));
        }
        out.stdout
    } else {
        let mb = g.git(path, &["merge-base", "HEAD", base], READ_SECS)?;
        match lfs_words(&g, path, &mb, file) {
            Some(words) => words,
            // shown, and cut below: a long patch is not refused as an answer that decides something is
            None => {
                let out = g.run(path, &["diff", "--no-ext-diff", "--no-textconv", "--no-color", &mb, "--", file], None, READ_SECS)?;
                hardened::ok_within("git diff", out, usize::MAX)?.trim_end().to_owned()
            }
        }
    };
    Ok(match text.char_indices().nth(MAX_DIFF_BYTES) {
        Some((i, _)) => tr(format!("{}\n… cắt bớt, diff quá dài", &text[..i]), format!("{}\n… truncated, the diff is too long", &text[..i])),
        None => text,
    })
}

/// sha256 hex of what a push gate's approval binds of its text.
pub fn text_hash(title: &str, body: &str, branch: &str) -> String {
    // the number goes up when what a gate may hold changes: a gate held with another one has its words made anew at the host's start
    format!("{:x}", Sha256::digest(format!("2\0{title}\0{body}\0{branch}").as_bytes()))
}

/// The title of a gate that takes none of a run's words.
pub fn no_words_title() -> String {
    crate::lang::tr("Thay đổi từ một lần chạy ikeTerm", "Changes from an ikeTerm run")
}

/// A branch name for work done on the base's own branch: `iketerm/` and the title's words, then the end of `fallback` (the run's id).
pub fn branch_for(title: &str, fallback: &str) -> String {
    let mut slug = String::new();
    for c in title.chars() {
        if c.is_ascii_alphanumeric() {
            slug.push(c.to_ascii_lowercase());
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
        if slug.len() >= 40 {
            break;
        }
    }
    let tail: Vec<char> = fallback.chars().filter(char::is_ascii_alphanumeric).collect();
    let tail: String = tail[tail.len().saturating_sub(6)..].iter().collect();
    let parts: Vec<&str> = [slug.trim_matches('-'), tail.as_str()].into_iter().filter(|p| !p.is_empty()).collect();
    format!("iketerm/{}", if parts.is_empty() { "push".to_owned() } else { parts.join("-") })
}

/// Why the host does not push to `name`: not a branch name, origin's default or the base, or a branch origin has (as the last fetch knows).
/// `at`: the commit the host would push as it is; origin's branch already there (an earlier push of it, which git 2.56 records in the
/// remote-tracking ref) is no refusal: `ls-remote` then skips the push.
pub fn branch_refusal(g: &Git, top: &str, base: &str, name: &str, at: Option<&str>) -> Option<String> {
    if name.is_empty() {
        return Some(tr("Cần tên nhánh", "A branch name is needed"));
    }
    let invalid = || Some(tr(format!("Tên nhánh không hợp lệ: {name}"), format!("Not a valid branch name: {name}")));
    if name.starts_with('-') || name.contains("@{") || name.len() > 200 || name.chars().any(char::is_control) {
        return invalid();
    }
    if g.git(top, &["check-ref-format", "--branch", name], READ_SECS).ok().as_deref() != Some(name) {
        return invalid();
    }
    let default = g.git(top, &["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"], READ_SECS).unwrap_or_default();
    let short = |b: &str| b.strip_prefix("origin/").unwrap_or(b).to_owned();
    if [base.to_owned(), short(base), default.clone(), short(&default)].iter().any(|b| !b.is_empty() && b == name) {
        return Some(tr(format!("Host không bao giờ push vào {name}, nhánh gốc của origin"), format!("The host never pushes to {name}, a base branch of origin")));
    }
    if let Ok(there) = g.git(top, &["rev-parse", "-q", "--verify", &format!("refs/remotes/origin/{name}")], READ_SECS)
        && Some(there.as_str()) != at
    {
        return Some(tr(format!("Nhánh {name} đã có trên origin: push tay từ Changes"), format!("The branch {name} is already on origin: push it by hand from Changes")));
    }
    None
}

/// The text a push gate is made with: the PR's title and body, the edited branch name (for a new branch), and what the default branch name
/// ends with.
pub struct PushText<'a> {
    pub title: &'a str,
    pub body: &'a str,
    pub branch: Option<&'a str>,
    pub fallback: &'a str,
}

/// What a push gate shows of the folder now: never an error, a reason it cannot be approved is `blocked`. `rev` is 0.
pub fn push_payload(data: &Path, path: &str, text: &PushText) -> PushGate {
    let mut p = PushGate { title: text.title.to_owned(), body: text.body.to_owned(), branch: text.branch.unwrap_or("").to_owned(), ..Default::default() };
    if let Err(why) = fill(&mut p, data, path, text) {
        p.blocked = Some(hardened::redact(&crate::host::runtime::cut_text(&why, 2000)));
    }
    p.text_hash = text_hash(&p.title, &p.body, &p.branch);
    p
}

fn fill(p: &mut PushGate, data: &Path, path: &str, text: &PushText) -> Result<(), String> {
    let g = ready(data, path)?;
    let (r, _) = read_with(&g, path, None)?;
    let top = r.cwd.as_str();
    let base = r.base.clone().ok_or_else(|| tr("origin chưa có nhánh mặc định (git remote set-head origin -a)", "origin names no default branch (git remote set-head origin -a)"))?;
    // set only once the folder was read against a base: an empty stamp says what it holds is not known
    (p.head, p.stamp, p.new_branch, p.base) = (r.head.clone(), r.stamp.clone(), r.on_base, base.clone());
    p.branch = match (r.on_base, text.branch.map(str::trim).filter(|b| !b.is_empty())) {
        (true, Some(b)) => b.to_owned(),
        (true, None) => branch_for(text.title, text.fallback),
        (false, _) => r.branch.clone().unwrap_or_default(),
    };
    // what goes: the commits since the base, newest first, and every changed path, CI paths first
    let mb = g.git(top, &["merge-base", "HEAD", &base], READ_SECS)?;
    let log = g.git(top, &["log", "--no-show-signature", "--format=%h%x00%s%x00%an", "-n", "50", &format!("{mb}..HEAD")], READ_SECS)?;
    p.commits = log
        .lines()
        .filter_map(|l| {
            let mut f = l.splitn(3, '\0');
            Some(PushCommit { hash: f.next()?.to_owned(), subject: crate::host::runtime::cut_text(f.next()?, 200), author: crate::host::runtime::cut_text(f.next()?, 200) })
        })
        .collect();
    p.total = r.ahead;
    let mut paths: Vec<PushPath> = r.files.iter().map(|f| PushPath { path: f.path.clone(), committed: f.committed, uncommitted: f.uncommitted, ci: hardened::is_ci(&f.path) }).collect();
    p.ci = paths.iter().any(|x| x.ci);
    paths.sort_by_key(|x| !x.ci);
    p.paths_total = u32::try_from(paths.len()).unwrap_or(u32::MAX);
    paths.truncate(LIST_MAX);
    p.paths = paths;
    (p.added, p.removed) = r.files.iter().fold((0u32, 0u32), |(a, d), f| (a.saturating_add(f.added.unwrap_or(0)), d.saturating_add(f.removed.unwrap_or(0))));
    let (_, push) = origin_urls(&g, top)?;
    p.remote = hardened::redact(&push);
    // why it cannot be approved now
    if let Some(why) = r.blocked {
        return Err(why);
    }
    let clean = r.files.iter().all(|f| !f.uncommitted);
    if let Some(why) = branch_refusal(&g, top, &base, &p.branch, clean.then_some(r.head.as_str())) {
        return Err(why);
    }
    if !hardened::remote_ok(&push) {
        return Err(tr("Địa chỉ push của origin phải là https://, ssh:// hoặc user@host:", "origin's push address must be https://, ssh:// or user@host:"));
    }
    forge(&g, top)?;
    Ok(())
}

/// What the user approved: the review it saw (its stamp and HEAD, against `base`), the branch, the pull request's text, and what a push
/// that failed before already did (`committed`, `pushed`). `remote`: the address the gate showed, redacted (none on the hand path).
pub struct PrAsk<'a> {
    pub stamp: &'a str,
    pub head: Option<&'a str>,
    pub base: &'a str,
    pub branch: Option<&'a str>,
    pub title: &'a str,
    pub body: &'a str,
    pub committed: Option<&'a str>,
    pub pushed: Option<&'a str>,
    pub remote: Option<&'a str>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PrDone {
    pub branch: String,
    pub url: String,
    pub committed: Option<String>,
    pub pushed: Option<String>,
}

/// Why it stopped, redacted, and what was done before it did: a retry runs only what is left.
#[derive(Debug, Clone, PartialEq)]
pub struct PrFail {
    pub message: String,
    pub committed: Option<String>,
    pub pushed: Option<String>,
    /// The folder is not as it was approved: nothing was pushed, and the approval does not hold any more.
    pub changed: bool,
}

/// Why the push stopped; `changed`: the folder is not what was approved.
struct Stop(String, bool);

impl From<String> for Stop {
    fn from(m: String) -> Stop {
        Stop(m, false)
    }
}

/// One push at a time in a folder: a second one waits for nothing, it is refused.
static MAKING: Mutex<Vec<String>> = Mutex::new(Vec::new());

struct Making(String);

impl Drop for Making {
    fn drop(&mut self) {
        MAKING.lock().unwrap_or_else(|e| e.into_inner()).retain(|p| *p != self.0);
    }
}

/// What the host's commit adds, NUL ended: every path git named but a folder (`dir/`) and a submodule of the index.
fn add_list(paths: &[String], subs: &[&str]) -> String {
    paths.iter().filter(|p| !p.ends_with('/') && !subs.contains(&p.as_str())).map(|p| format!("{p}\0")).collect()
}

/// Every path `git status -z` names, a rename's old path too, so its deletion is committed with it.
fn status_paths(status: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut parts = status.split('\0');
    while let Some(entry) = parts.next() {
        let Some(path) = entry.get(3..) else { continue };
        out.push(path.to_owned());
        if matches!(entry.as_bytes().first(), Some(b'R' | b'C')) {
            out.extend(parts.next().map(str::to_owned));
        }
    }
    out
}

fn url_in(text: &str) -> Option<String> {
    text.split_whitespace().rev().find(|w| w.starts_with("https://") || w.starts_with("http://")).map(str::to_owned)
}

/// The open pull request of `branch`, if one is there already.
fn open_pr(g: &Git, forge: &str, repo: &str, branch: &str) -> Result<Option<String>, String> {
    let repo = format!("--repo={repo}");
    if forge == "github" {
        let out = g.tool("gh", &["pr", "list", &repo, &format!("--head={branch}"), "--state=open", "--json=url", "--jq=.[0].url"], None, 60)?;
        return Ok(url_in(&out));
    }
    let out = g.tool("glab", &["mr", "list", &repo, &format!("--source-branch={branch}"), "--output=json"], None, 60)?;
    let list: Vec<serde_json::Value> = serde_json::from_str(&out).unwrap_or_default();
    Ok(list.first().and_then(|m| m["web_url"].as_str()).map(str::to_owned))
}

/// The one push of the host, for the push gate and for the Desktop's "Tạo PR" (docs/h2b-gated-push-spec.md section 8.2). From the folder as
/// it was approved: the allowlist, the folder read again (the same stamp, or HEAD the host's own commit of the listed work on the approved
/// head with nothing else changed), the branch and the forge checked, a new branch made when the folder is on the base's own, the work not
/// committed committed with hooks off, then the approved commit pushed by its hash to a branch origin does not have yet, and the pull
/// request. Each step runs only when still needed, so a retry finishes the work and a pull request already open is given back.
pub fn create_pr(data: &Path, path: &str, ask: &PrAsk) -> Result<PrDone, PrFail> {
    let mut committed = ask.committed.map(str::to_owned);
    let mut pushed = ask.pushed.map(str::to_owned);
    let result = push_steps(data, path, ask, &mut committed, &mut pushed);
    result.map_err(|Stop(m, changed)| PrFail { message: hardened::redact(&crate::host::runtime::cut_text(&m, 2000)), committed: committed.clone(), pushed: pushed.clone(), changed })
}

fn push_steps(data: &Path, path: &str, ask: &PrAsk, committed: &mut Option<String>, pushed: &mut Option<String>) -> Result<PrDone, Stop> {
    let changed = || Stop(tr("Thư mục đã đổi từ lúc duyệt; xem lại rồi duyệt lại", "The folder changed since it was approved; look at it again, then approve again"), true);
    let _one = {
        let mut making = MAKING.lock().unwrap_or_else(|e| e.into_inner());
        if making.iter().any(|p| p == path) {
            return Err(tr("Đang push từ thư mục này", "A push from this folder is going on").into());
        }
        making.push(path.to_owned());
        Making(path.to_owned())
    };
    let g = ready(data, path)?;
    let title = ask.title.trim();
    if title.is_empty() || title.len() > TITLE_MAX || title.chars().any(char::is_control) || ask.body.len() > BODY_MAX {
        return Err(tr(format!("PR cần tiêu đề một dòng 1 đến {TITLE_MAX} byte, nội dung tối đa 16 KiB"), format!("A pull request needs a one-line title of 1 to {TITLE_MAX} bytes and a body of at most 16 KiB")).into());
    }
    // pushed on an earlier try (only the pull request failed): the folder is not read again, origin's branch must still be that commit
    if let Some(sha) = ask.pushed {
        let branch = ask.branch.map(str::trim).filter(|b| !b.is_empty()).ok_or_else(|| tr("Cần tên nhánh", "A branch name is needed"))?;
        let top = g.git(path, &["rev-parse", "--show-toplevel"], READ_SECS)?;
        let url = push_url(&g, &top, ask.remote)?;
        let (forge, repo) = forge(&g, &top)?;
        if on_origin(&g, &top, &url, branch)?.as_deref() != Some(sha) {
            return Err(tr(format!("Nhánh {branch} trên origin không còn ở commit đã push: push tay từ Changes"), format!("The branch {branch} on origin is no longer at the commit pushed: push it by hand from Changes")).into());
        }
        return pr_step(&g, forge, &repo, branch, ask, title).map(|url| PrDone { branch: branch.to_owned(), url, committed: committed.clone(), pushed: pushed.clone() });
    }
    let (r, covered) = read_with(&g, path, Some(ask.base))?;
    if let Some(why) = &r.blocked {
        return Err(why.clone().into());
    }
    let top = r.cwd.as_str();
    let git = |args: &[&str], secs: u64| g.git(top, args, secs);
    // the commit the base is at as the folder is read, not its name, which a tag of the same name would take over
    let base = git(&["rev-parse", "-q", "--verify", &format!("refs/remotes/{}^{{commit}}", ask.base)], READ_SECS)?;
    let clean = r.files.iter().all(|f| !f.uncommitted);
    // the folder as approved, or the host's own commit of what was listed, made on the approved head, with nothing after it
    let same = r.stamp == ask.stamp && ask.head.is_none_or(|h| h == r.head);
    let ours = !same && clean && committed.as_deref() == Some(r.head.as_str()) && ask.head.is_some_and(|h| git(&["rev-parse", "-q", "--verify", &format!("{}^", r.head)], READ_SECS).ok().as_deref() == Some(h));
    if !(same || ours) {
        return Err(changed());
    }
    let head = if ours { ask.head.unwrap_or_default().to_owned() } else { r.head.clone() };
    if r.ahead == 0 && r.files.is_empty() {
        return Err(tr("Không có thay đổi nào để tạo PR", "There is nothing to put in a pull request").into());
    }
    let branch = if r.on_base {
        ask.branch.map(str::trim).filter(|b| !b.is_empty()).ok_or_else(|| tr("Cần tên nhánh mới", "A new branch name is needed"))?.to_owned()
    } else {
        let b = r.branch.clone().unwrap_or_default();
        if ask.branch.is_some_and(|want| want != b) {
            return Err(changed());
        }
        b
    };
    // as it is: the approved head, or the host's own commit of it
    let at = if ours { committed.as_deref() } else { clean.then_some(head.as_str()) };
    if let Some(why) = branch_refusal(&g, top, ask.base, &branch, at) {
        return Err(why.into());
    }
    let (forge, repo) = forge(&g, top)?;
    let url = push_url(&g, top, ask.remote)?;
    // the host's git runs no filter (`Git::run`); the config is read again right before each command that writes, and the push
    g.recheck()?;
    if r.on_base {
        git(&["checkout", "-q", "-b", &branch], 30)?;
    }
    let mut target = if ours { committed.clone().unwrap_or_default() } else { head.clone() };
    if same && !clean {
        // what is not committed yet: every path git names now, which the stamp says is what the user saw
        if r.on_base {
            g.recheck()?;
        }
        let paths = status_paths(&status(&g, top)?.0);
        let index = g.index_listing()?.ok_or_else(changed)?;
        let list = add_list(&paths, &hardened::listed_submodules(&index).map_err(|_| changed())?);
        g.recheck()?;
        let nothing = || tr("Không có file nào để commit: phần còn lại là repo lồng bên trong; push tay từ Changes", "Nothing to commit: what is left is a nested repo; push it by hand from Changes");
        // git takes an empty list as every path
        if list.is_empty() {
            return Err(nothing().into());
        }
        let before = g.saved_index()?;
        g.git_with(top, &["--literal-pathspecs", "add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"], &list, 60)?;
        let left = g.saved_index()?;
        // the host commits only what is staged
        let staged = git(&["diff", "--cached", "--name-only", "--no-renames", "-z"], READ_SECS)?;
        if staged.is_empty() {
            return Err(nothing().into());
        }
        // asked of the index itself: no path under a filter is committed
        let refused = filtered(&g, top, &staged.split('\0').filter(|p| !p.is_empty()).collect::<Vec<_>>());
        if !matches!(refused, Ok(None)) {
            let why = refused.map_or_else(|e| e, Option::unwrap_or_default);
            return Err(match g.put_index_back(&before, &left) {
                Ok(()) => why,
                Err(kept) => format!("{why}\n{kept}"),
            }
            .into());
        }
        git(&["commit", "--no-verify", "-q", "-m", title], 120)?;
        let new = git(&["rev-parse", "HEAD"], READ_SECS)?;
        if git(&["rev-parse", "HEAD^"], READ_SECS)? != head {
            return Err(changed());
        }
        // what was committed is what the stamp covered: the paths read, and each file as it was read (unchanged across `add`); git's own
        // line-ending or attribute conversion of a file is the user's config, not a change
        let read: Vec<String> = covered.files.iter().map(|(p, _)| p.clone()).collect();
        let now = if read.is_empty() { String::new() } else { hash_files(&g, top, &read)? };
        let same_files = now.lines().eq(covered.files.iter().map(|(_, b)| b.as_str()));
        let tree = git(&["diff-tree", "-r", "-z", "--no-renames", "--no-commit-id", &head, &new], READ_SECS)?;
        if !same_files || !holds_only(&tree, &covered, |sha| git(&["cat-file", "blob", sha], READ_SECS).ok()) {
            return Err(changed());
        }
        *committed = Some(new.clone());
        target = new;
    }
    // origin has the branch at this commit already (a retry after the pull request failed): no push. Another commit there: refused.
    let refname = format!("refs/heads/{branch}");
    match on_origin(&g, top, &url, &branch)? {
        Some(sha) if sha == target => {}
        Some(_) => return Err(tr(format!("Nhánh {branch} đã có trên origin: push tay từ Changes"), format!("The branch {branch} is already on origin: push it by hand from Changes")).into()),
        None => {
            // every path each commit that would be sent changes itself: for a merge (`-c`) what neither side holds, so that the files a
            // merge of the base brings along are not counted
            let sent = git(&["log", "-c", "--no-renames", "--no-show-signature", "--name-only", "--format=", "-z", &format!("{base}..{target}")], READ_SECS)?;
            if filtered(&g, top, &sent.split('\0').map(|p| p.trim_start_matches('\n')).filter(|p| !p.is_empty()).collect::<Vec<_>>())?.is_some() {
                return Err(tr("Không push: commit có file dùng filter của git (như Git LFS): push tay từ Changes", "Not pushed: the commits hold files under a git filter (such as Git LFS): push it by hand from Changes").into());
            }
            g.recheck()?;
            let lease = format!("--force-with-lease={refname}:");
            let spec = format!("{target}:{refname}");
            let out = g.run(top, &["push", "--no-verify", "--porcelain", &lease, &url, &spec], None, 180)?;
            if out.code != Some(0) {
                let refused: Vec<&str> = out.stdout.lines().filter(|l| l.starts_with('!')).collect();
                let words = [out.stderr.trim(), &refused.join("\n")].iter().filter(|w| !w.is_empty()).copied().collect::<Vec<_>>().join("\n");
                return Err(if out.code.is_none() { tr("git push chạy quá giờ nên đã dừng", "git push ran over its time and was stopped") } else { words }.into());
            }
        }
    }
    *pushed = Some(target);
    // what `push -u` would have written, as config of the folder
    let _ = git(&["config", &format!("branch.{branch}.remote"), "origin"], READ_SECS);
    let _ = git(&["config", &format!("branch.{branch}.merge"), &refname], READ_SECS);
    let url = pr_step(&g, forge, &repo, &branch, ask, title)?;
    Ok(PrDone { branch, url, committed: committed.clone(), pushed: pushed.clone() })
}

/// origin's push address, checked: a form the host pushes to, and the one the user saw (`want`, redacted; none on an older Desktop's
/// "Tạo PR", which saw none and is refused).
fn push_url(g: &Git, top: &str, want: Option<&str>) -> Result<String, Stop> {
    let (_, url) = origin_urls(g, top)?;
    if !hardened::remote_ok(&url) {
        return Err(tr("Địa chỉ push của origin phải là https://, ssh:// hoặc user@host:", "origin's push address must be https://, ssh:// or user@host:").into());
    }
    let now = hardened::redact(&url);
    let Some(want) = want else {
        return Err(Stop(tr("Bản Desktop này không gửi địa chỉ push đã xem; cập nhật ikeTerm rồi tạo PR lại", "This Desktop does not send the push address it showed; update ikeTerm, then make the pull request again"), true));
    };
    if want != now {
        let want = hardened::redact(want);
        return Err(Stop(
            tr(format!("Địa chỉ push của origin là {now}, không phải địa chỉ đã xem ({want}); xem lại"), format!("origin's push address is {now}, not the one shown ({want}); look again")),
            true,
        ));
    }
    Ok(url)
}

/// The sha origin has for the branch, or none; the allowlist is checked again first.
fn on_origin(g: &Git, top: &str, url: &str, branch: &str) -> Result<Option<String>, String> {
    g.recheck()?;
    let refname = format!("refs/heads/{branch}");
    let there = g.git(top, &["ls-remote", url, &refname], 60)?;
    Ok(there.lines().find_map(|l| l.split_once('\t').filter(|(_, r)| *r == refname).map(|(sha, _)| sha.to_owned())))
}

/// Whether a commit (`diff-tree -r -z` against its parent) holds only what the stamp covered: each plain file one read, each link pointing
/// where it was read to point (`blob` gives a blob's content), nothing deleted that was read as there, and no nested repository.
fn holds_only(raw: &str, covered: &Covered, blob: impl Fn(&str) -> Option<String>) -> bool {
    let files: HashSet<&str> = covered.files.iter().map(|(p, _)| p.as_str()).collect();
    let links: std::collections::HashMap<&str, &str> = covered.links.iter().map(|(p, t)| (p.as_str(), t.as_str())).collect();
    let mut parts = raw.split('\0').filter(|p| !p.is_empty());
    while let (Some(meta), Some(path)) = (parts.next(), parts.next()) {
        let f: Vec<&str> = meta.trim_start_matches(':').split(' ').collect();
        let (Some(mode), Some(sha)) = (f.get(1), f.get(3)) else { return false };
        let ok = match *mode {
            "000000" => !files.contains(path) && !links.contains_key(path),
            "120000" => links.get(path).is_some_and(|t| blob(sha).as_deref() == Some(*t)),
            "160000" => false,
            _ => files.contains(path),
        };
        if !ok {
            return false;
        }
    }
    true
}

/// The pull request of a pushed branch: the open one, or a new one. The allowlist is checked again before `gh` or `glab` runs.
fn pr_step(g: &Git, forge: &str, repo: &str, branch: &str, ask: &PrAsk, title: &str) -> Result<String, Stop> {
    g.recheck()?;
    if let Some(url) = open_pr(g, forge, repo, branch)? {
        return Ok(url);
    }
    let base = ask.base.strip_prefix("origin/").unwrap_or(ask.base);
    let (title, head_arg, repo) = (format!("--title={title}"), format!("--head={branch}"), format!("--repo={repo}"));
    let out = if forge == "github" {
        g.tool("gh", &["pr", "create", &repo, &format!("--base={base}"), &head_arg, &title, "--body-file=-"], Some(ask.body), 120)?
    } else {
        let (source, target) = (format!("--source-branch={branch}"), format!("--target-branch={base}"));
        g.tool("glab", &["mr", "create", &repo, &source, &target, &title, "--description-file=-", "--yes"], Some(ask.body), 120)?
    };
    Ok(url_in(&out).ok_or_else(|| tr("Đã tạo PR nhưng không đọc được link", "The pull request was made, but its link could not be read"))?)
}

/// Why the host would not push a pending gate's new branch `name` from the folder, or none (`gate.push_edit`).
pub fn check_branch(data: &Path, path: &str, base: &str, name: &str) -> Option<String> {
    let g = match ready(data, path) {
        Ok(g) => g,
        Err(why) => return Some(why),
    };
    match g.git(path, &["rev-parse", "--show-toplevel"], READ_SECS) {
        Ok(top) => branch_refusal(&g, &top, base, name, None),
        Err(why) => Some(why),
    }
}

#[cfg(test)]
pub(crate) mod tests;
