//! What git may start and open in a folder of the owner (IKE-399). The git folder is found and its settings are read before git is started:
//! what nobody pressed (a poll, a timer, a rule) starts no program the folder's settings name. On Windows the check opens nothing on a
//! machine the folder does not lie on.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use sha2::{Digest, Sha256};

use crate::git::hardened::{self, absent, canonical, is_local_path, line, plain_path, read_regular, redact, walk, ALLOWED, NO_HOOKS};
use crate::fetch::ExecOutput;
use crate::git::{pinned, timed_pin};
use crate::lang::tr;

/// The most of a settings file or a pointer that is read; a larger one cannot be checked.
const FILE_MAX: u64 = 1 << 20;
/// The most of git's list of one settings file that is read.
const LIST_MAX: usize = 4 << 20;
/// Includes are followed this many steps.
const DEPTH: usize = 10;
/// Settings files whose list is kept, before all are dropped.
const KEPT: usize = 256;
const LIMIT: Duration = Duration::from_secs(10);

/// Who asked: a poll, a timer, a rule of the owner or something only looked at; or the owner's press of the button of this very command.
#[derive(Clone, Copy, Debug, PartialEq)]
// the host has no button
#[cfg_attr(not(feature = "gui"), allow(dead_code))]
pub(crate) enum Who {
    Auto,
    Press,
}

#[cfg(feature = "gui")]
impl Who {
    /// What a page's `auto` says.
    pub(crate) fn of(auto: bool) -> Who {
        if auto { Who::Auto } else { Who::Press }
    }
}

/// Why git is not started. `refused`: there is a repo and the page shows the sentence for it; else there is none.
#[derive(Debug)]
pub(crate) struct No {
    pub text: String,
    pub refused: bool,
}

impl From<No> for String {
    fn from(no: No) -> String {
        no.text
    }
}

/// One entry of a settings file, and the file that holds it.
struct Set {
    key: String,
    value: Option<String>,
    /// Of `config.worktree` or a file it includes.
    worktree: bool,
    /// An include that was not followed.
    unread: bool,
    file: PathBuf,
}

type Entries = Vec<(String, Option<String>)>;

struct Repo {
    top: PathBuf,
    gitdir: PathBuf,
    common: PathBuf,
    /// Found as a git folder itself, with no `.git` entry.
    bare: bool,
}

struct Seen {
    repo: Repo,
    /// The first key that makes reading the files of the worktree start a program.
    filter: Option<String>,
    /// The first key that makes a fetch start one.
    fetch: Option<String>,
    partial: bool,
    has_remote: bool,
    /// The first key that makes git write files in a way nobody pressed for.
    writes: Option<String>,
    /// The folder's settings name the LFS filter.
    lfs: bool,
    /// Some of them were not read.
    unread: bool,
}

impl Seen {
    fn no_fetch(&self) -> Option<String> {
        self.fetch.as_deref().filter(|_| self.has_remote).map(fetching)
    }
}

/// The one transport `GIT_ALLOW_PROTOCOL` then lists, a name nothing answers to (`none` would be the helper `git-remote-none`).
const NO_TRANSPORT: &str = "iketerm-allows-no-transport";

/// The check, with what it keeps.
pub(crate) struct Guard {
    /// The host's data folder: git reads settings and takes hooks from its empty folder.
    data: PathBuf,
    /// The home of a test's own git.
    #[cfg(test)]
    home: Option<PathBuf>,
    /// Whether a path on another machine is refused: on Windows, where looking at one opens a connection.
    net: bool,
    /// git's list of a settings file, by the SHA-256 of its content; `None` for a content git cannot parse.
    kept: Mutex<HashMap<[u8; 32], Option<Arc<Entries>>>>,
    /// The sections the installed git knows, once it has said them.
    sections: OnceLock<HashSet<String>>,
    #[cfg(test)]
    listed: std::sync::atomic::AtomicUsize,
}

static GUARD: OnceLock<Guard> = OnceLock::new();

/// Once for each process, before its first git: the app, the host, the hook of a Claude tab.
pub(crate) fn start(data: PathBuf) {
    // a unit test never takes a real data folder
    if !cfg!(test) {
        let _ = GUARD.set(Guard::new(data, cfg!(windows)));
    }
}

/// `start` with the app's own data folder, for a process that is given none.
#[cfg(feature = "gui")]
pub(crate) fn start_app() {
    let env = |name: &str| std::env::var_os(name);
    if let Some(data) = crate::host::stop_cli::app_folder(env("HOME"), env("USERPROFILE"), cfg!(windows), cfg!(debug_assertions)) {
        start(data);
    }
}

fn guard() -> Result<&'static Guard, No> {
    // a unit test calls git with no process start before it; that each process calls `start` is a test of its own (`guard_scan_tests.rs`)
    #[cfg(test)]
    GUARD.get_or_init(|| Guard::new(test_data(), cfg!(windows)));
    GUARD.get().ok_or_else(|| refused(tr("ikeTerm chưa sẵn sàng để chạy git.", "ikeTerm is not ready to run git.")))
}

/// `git -C dir <fixed settings> args…`, or why git is not started there.
pub(crate) fn at(dir: &Path, args: &[&str], who: Who) -> Result<Command, No> {
    guard()?.at(dir, args, who)
}

/// The sentence that takes the place of git's error when an `Auto` command failed in a partial clone that may not fetch by itself.
pub(crate) fn missing(dir: &Path) -> Option<String> {
    guard().ok()?.missing(dir)
}

/// One check for one status: the command of a poll of `dir`, or why it is not run, and why timed fetches skip the folder (none when
/// they run, or when it has no remote).
pub(crate) fn poll(dir: &Path, args: &[&str]) -> (Result<Command, No>, Option<String>) {
    match guard() {
        Ok(g) => g.poll(dir, args),
        Err(no) => (Err(no), None),
    }
}

/// Whether `a` and `b` are in one worktree, told by their git folders, by file reads only: for who must know it also where git is not
/// run. `None`: it cannot be told.
#[cfg(feature = "gui")]
pub(crate) fn same_worktree(a: &Path, b: &Path) -> Option<bool> {
    let g = guard().ok()?;
    let gitdir = |dir: &Path| match g.search(&real(dir)) {
        Ok(repo) => Some(Some(real(&repo.gitdir))),
        Err(no) => (!no.refused).then_some(None),
    };
    let (a, b) = (gitdir(a)?, gitdir(b)?);
    Some(a.is_some() && a == b)
}

/// The main worktree of the repo of `dir` (where its common git folder sits), by file reads only.
#[cfg(feature = "gui")]
pub(crate) fn main_worktree(dir: &Path) -> Option<PathBuf> {
    let g = guard().ok()?;
    let common = real(&g.search(&real(dir)).ok()?.common);
    Some(g.search(common.parent()?).ok()?.top)
}

/// The data folder of the guard of a unit test.
#[cfg(test)]
pub(crate) fn test_data() -> PathBuf {
    std::env::temp_dir().join(format!("iketerm-guard-data-{}", std::process::id()))
}

fn refused(text: String) -> No {
    No { text, refused: true }
}

/// A key or a file name as a sentence shows it: never a value.
fn shown(s: &str) -> String {
    redact(&crate::host::runtime::cut_text(&s.replace(|c: char| c.is_control(), " "), 200))
}

/// `hardened::look`, refused where it cannot be told.
fn look(p: &Path) -> Result<Option<std::fs::Metadata>, No> {
    hardened::look(p).map_err(|_| unchecked(p))
}

/// git on this computer did not do what was asked of it: not a fault of the repo. The first line of `reason` is shown.
pub(crate) fn broken(reason: &str) -> No {
    let reason = shown(reason.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("?"));
    refused(tr(
        format!("git trên máy này không chạy được (repo không có lỗi): {reason}"),
        format!("git on this computer does not work (the repo is not at fault): {reason}"),
    ))
}

/// What a git that did not do it said, or its exit code.
pub(crate) fn said(code: Option<i32>, stderr: &str) -> No {
    match (stderr.trim(), code) {
        ("", Some(code)) => broken(&format!("exit {code}")),
        ("", None) => broken(&tr("quá thời gian chờ", "it did not answer in time")),
        (text, _) => broken(text),
    }
}

fn unchecked(file: &Path) -> No {
    let file = shown(&file.to_string_lossy());
    refused(tr(format!("ikeTerm không chạy git ở đây: không kiểm tra được {file}."), format!("ikeTerm does not run git here: {file} cannot be checked.")))
}

fn unfollowed(file: &Path) -> No {
    let file = shown(&file.to_string_lossy());
    refused(tr(
        format!("ikeTerm không chạy git ở đây: một include trong {file} phải ghi đường dẫn đầy đủ (như C:/Users/…) hoặc đi từ thư mục của file đó, dùng dấu /."),
        format!("ikeTerm does not run git here: an include in {file} has to be written in full (like C:/Users/…) or from that file's folder, with / between names."),
    ))
}

fn away(file: &Path, share: Option<&str>) -> No {
    let file = shown(&file.to_string_lossy());
    let Some(share) = share else {
        return refused(tr(format!("ikeTerm không chạy git ở đây: {file} trỏ tới một máy khác."), format!("ikeTerm does not run git here: {file} points to another machine.")));
    };
    let share = shown(&format!(r"\\{}", share.replace('/', r"\")));
    refused(tr(
        format!("ikeTerm không chạy git ở đây: {file} trỏ tới {share}, nơi chưa có repo nào bạn mở. Nếu đó là repo của bạn, hãy mở repo đó trong ikeTerm rồi thử lại."),
        format!("ikeTerm does not run git here: {file} points to {share}, where you have opened no repo. If that repo is yours, open it in ikeTerm, then try again."),
    ))
}

/// The key an include that is not followed counts as. It stands for nothing else: an include that is followed refuses by its keys.
const UNREAD: &str = "include.path";

/// `head`, and what helps with an include that is not followed.
fn unread(head: String) -> String {
    head + &tr(": một include.path của repo không được đọc. Hãy ghi đường dẫn đó đầy đủ, dùng dấu /. Các nút trong ikeTerm vẫn dùng được.", ": an include.path of this repo is not read. Write that path in full, with /. The buttons in ikeTerm still work.")
}

fn writing(key: &str) -> String {
    if key == UNREAD {
        return unread(tr("ikeTerm không tự ghi file vào repo này", "ikeTerm does not write files in this repo by itself"));
    }
    let key = shown(key);
    tr(
        format!("ikeTerm không tự ghi file vào repo này: cấu hình của repo đặt {key}. Bấm nút tương ứng trong ikeTerm, hoặc dùng git trong terminal."),
        format!("ikeTerm does not write files in this repo by itself: the repo's config sets {key}. Press the button for it in ikeTerm, or use git in a terminal."),
    )
}

/// A ceiling cannot name a folder that holds the separator of the list.
fn uncapped(above: &Path, separator: char) -> No {
    let above = shown(&above.to_string_lossy());
    refused(tr(
        format!("ikeTerm không chạy git ở đây: đường dẫn {above} có dấu “{separator}” và phía trên còn một repo khác, nên không giữ được git trong đúng thư mục này. Đổi tên thư mục có dấu đó."),
        format!("ikeTerm does not run git here: the path {above} holds a “{separator}” and another repo lies above, so git cannot be kept in this folder. Rename the folder that has it."),
    ))
}

fn program(key: &str) -> String {
    if key == UNREAD {
        return unread(tr("ikeTerm không tự đọc thay đổi ở đây", "ikeTerm does not read the changes here by itself"));
    }
    let key = shown(key);
    tr(
        format!("ikeTerm không tự đọc thay đổi ở đây: cấu hình của repo đặt {key}, có thể chạy chương trình riêng mỗi khi git đọc file. Xem bằng git trong terminal."),
        format!("ikeTerm does not read the changes here by itself: the repo's config sets {key}, which can run a program of its own each time git reads a file. Look with git in a terminal."),
    )
}

fn fetching(key: &str) -> String {
    if key == UNREAD {
        return unread(tr("ikeTerm không tự fetch repo này", "ikeTerm does not fetch this repo by itself"));
    }
    let key = shown(key);
    tr(
        format!("ikeTerm không tự fetch repo này: cấu hình của repo đặt {key}, có thể chạy chương trình riêng. Các nút Fetch, Pull và Push vẫn dùng được."),
        format!("ikeTerm does not fetch this repo by itself: the repo's config sets {key}, which can run a program of its own. The Fetch, Pull and Push buttons still work."),
    )
}

/// Where the command word of `args` is: the first argument after git's own options.
fn word(args: &[&str]) -> Option<usize> {
    let mut i = 0;
    while let Some(arg) = args.get(i) {
        match *arg {
            "-c" | "-C" => i += 2,
            a if a.starts_with('-') => i += 1,
            _ => return Some(i),
        }
    }
    None
}

/// What a command reads: `(the files of the worktree, the remote)`. A word that is not named reads the files.
fn reads(args: &[&str]) -> (bool, bool) {
    let Some(i) = word(args) else { return (true, false) };
    let next = args.get(i + 1).copied().unwrap_or("");
    match args[i] {
        "rev-parse" | "symbolic-ref" | "show-ref" | "for-each-ref" | "check-ref-format" | "rev-list" | "merge-base" | "log" | "show" => (false, false),
        // `-m` and `-d` compare the files with the index, through the filter that turns a file into what is stored
        "ls-files" => (args[i + 1..].iter().take_while(|a| **a != "--").any(|a| matches!(*a, "--modified" | "--deleted") || !a.starts_with("--") && a.starts_with('-') && a.contains(['m', 'd'])), false),
        "worktree" | "stash" if next == "list" => (false, false),
        "branch" if next.starts_with("--format=") => (false, false),
        "fetch" | "merge" | "pull" | "push" | "ls-remote" => (true, true),
        _ => (true, false),
    }
}

/// Whether an address names a place and no program: one of the schemes git itself speaks, `host:path`, or a path.
fn plain(address: &str) -> bool {
    let helper = address.find("::").is_some_and(|i| i > 0 && address[..i].chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-' | '_')));
    !helper && address.split_once("://").is_none_or(|(scheme, _)| matches!(scheme, "https" | "http" | "ssh" | "git" | "file"))
}

/// What a key of the folder's settings does (the table of the design).
#[derive(Debug, PartialEq)]
enum Class {
    /// Nothing that an automatic command starts.
    Pass,
    /// A fetch may start a program.
    Fetch,
    /// Reading a file may start a program, also a key nobody named.
    Filter,
    /// A section of a tool, or of a later git: git's own list decides.
    Tool,
}

/// The values `git lfs install --local` writes; only the driver `lfs` with these passes.
fn lfs_value(var: &str, value: &str) -> bool {
    match var {
        "clean" => value == "git-lfs clean -- %f",
        "smudge" => matches!(value, "git-lfs smudge -- %f" | "git-lfs smudge --skip -- %f"),
        "process" => matches!(value, "git-lfs filter-process" | "git-lfs filter-process --skip"),
        "required" => value == "true",
        _ => false,
    }
}

/// `key` as `git config --list` gives it: section and variable lowercase, the subsection as written.
fn class(key: &str, value: Option<&str>) -> Class {
    use Class::*;
    if ALLOWED.contains(&key) {
        return Pass;
    }
    // a key with no value is true
    let is_true = value.is_none_or(|v| ["true", "yes", "on", "1"].iter().any(|t| v.eq_ignore_ascii_case(t)));
    let value = value.unwrap_or("");
    let (section, rest) = key.split_once('.').unwrap_or((key, ""));
    let (sub, var) = rest.rsplit_once('.').map_or((None, rest), |(s, v)| (Some(s), v));
    let pass = |ok: bool, other: Class| if ok { Pass } else { other };
    match section {
        // read by no command that nobody pressed, or closed by the arguments of every command
        "user" | "blame" | "color" | "advice" | "pull" | "push" | "rebase" | "submodule" | "status" | "index" | "pack" | "rerere" | "init" | "diff" | "log" | "gc" | "maintenance" | "alias" | "pager"
        | "sequence" | "difftool" | "mergetool" | "interactive" | "gui" | "guitool" | "sendemail" | "browser" | "commit" | "tag" | "i18n" | "feature" | "commitgraph" | "receive" | "worktree" | "am" | "format" => Pass,
        "checkout" => match rest {
            "defaultremote" | "guess" => Pass,
            "workers" | "thresholdforparallelism" => Fetch,
            _ => Tool,
        },
        // followed by the check itself
        "include" | "includeif" => Pass,
        "branch" => pass(var != "mergeoptions" && (var != "remote" || plain(value)), Fetch),
        "core" => match rest {
            "sshcommand" | "askpass" | "gitproxy" | "alternaterefscommand" => Fetch,
            "fsmonitor" | "worktree" | "whitespace" | "sharedrepository" | "trustctime" | "checkstat" | "excludesfile" | "attributesfile" | "autocrlf" | "eol" | "safecrlf" | "longpaths" | "quotepath" | "abbrev"
            | "sparsecheckout" | "sparsecheckoutcone" | "untrackedcache" | "splitindex" | "preloadindex" | "commitgraph" | "multipackindex" | "compression" | "fscache" | "pager" | "editor" | "commentchar" | "bigfilethreshold" | "hidedotfiles" => Pass,
            "protectntfs" | "protecthfs" => pass(is_true, Fetch),
            _ => Filter,
        },
        "fetch" => pass(matches!(rest, "prune" | "prunetags" | "parallel" | "recursesubmodules" | "writecommitgraph" | "unpacklimit" | "showforcedupdates"), Fetch),
        "merge" => pass(matches!(rest, "ff" | "conflictstyle" | "renames" | "stat"), Fetch),
        "remote" if rest == "pushdefault" => pass(plain(value), Fetch),
        "remote" => {
            let named = sub.is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_')));
            let ok = match var {
                "url" | "pushurl" => plain(value),
                v => matches!(v, "fetch" | "push" | "prune" | "tagopt" | "promisor" | "partialclonefilter" | "gh-resolved" | "glab-resolved-head" | "glab-resolved-base"),
            };
            pass(named && ok, Fetch)
        }
        "extensions" => pass(matches!(rest, "partialclone" | "relativeworktrees"), Filter),
        "credential" if rest == "validate" || var == "usehttppath" => Pass,
        "credential" | "http" | "protocol" | "url" | "ssh" | "gpg" | "transfer" | "bundle" => Fetch,
        "hook" => Filter,
        "filter" => pass(sub == Some("lfs") && lfs_value(var, value), Filter),
        "lfs" => match (sub, var) {
            (None, "repositoryformatversion" | "fetchinclude" | "fetchexclude") | (Some(_), "access" | "locksverify") => Pass,
            (None, "url" | "pushurl") => Fetch,
            _ => Filter,
        },
        _ => Tool,
    }
}

/// Whether a settings file holds a word that can matter to a command which only reads what git stored.
fn matters(bytes: &[u8]) -> bool {
    let low = bytes.to_ascii_lowercase();
    ["partialclone", "promisor", "include", "worktree"].iter().any(|w| low.windows(w.len()).any(|s| s == w.as_bytes()))
}

/// Whether the condition of an include says for a new worktree of a repo what it says for the repo: the remote's address does, and so does
/// a folder above the repo (`gitdir:…/`). A branch, a git folder or a pattern may say another thing.
fn same_for_a_new_worktree(condition: &str) -> bool {
    if condition.starts_with("hasconfig:") {
        return true;
    }
    let Some(pattern) = condition.strip_prefix("gitdir:").or_else(|| condition.strip_prefix("gitdir/i:")) else { return false };
    let folder = pattern.strip_suffix("**").unwrap_or(pattern);
    let folder = folder.strip_prefix("**/").unwrap_or(folder).to_ascii_lowercase();
    folder.ends_with('/') && !folder.contains(['*', '?', '[', '\\']) && !folder.split('/').any(|part| part.ends_with(".git") || part == "worktrees")
}

/// git's `validate_headref` on the content of `HEAD`: `ref:`, any space, `refs/`; or a hash. git reads 255 bytes of it.
fn head_names(head: &[u8]) -> bool {
    let head = &head[..head.len().min(255)];
    match head.strip_prefix(b"ref:") {
        Some(rest) => rest.iter().position(|c| !matches!(c, b' ' | b'\t' | b'\n' | b'\r')).is_some_and(|i| rest[i..].starts_with(b"refs/")),
        None => head.len() >= 40 && head[..40].iter().all(u8::is_ascii_hexdigit),
    }
}

/// `access(p, X_OK)`, as git asks it of `objects` and `refs`.
fn entered(p: &Path) -> Result<bool, No> {
    let found = match p.metadata() {
        Ok(_) => true,
        Err(e) if absent(&e) => false,
        Err(_) => return Err(unchecked(p)),
    };
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        // SAFETY: a C string that lives over the call, which only reads it
        Ok(found && std::ffi::CString::new(p.as_os_str().as_bytes()).is_ok_and(|p| unsafe { libc::access(p.as_ptr(), libc::X_OK) } == 0))
    }
    #[cfg(not(unix))]
    {
        Ok(found)
    }
}

/// The server and share of a network path, lowercased.
fn share(path: &str) -> Option<String> {
    let path = path.replace('\\', "/");
    let rest = path.strip_prefix("//?/UNC/").or_else(|| path.strip_prefix("//").filter(|r| !r.starts_with(['?', '.'])))?;
    let mut parts = rest.split('/').filter(|p| !p.is_empty());
    Some(format!("{}/{}", parts.next()?, parts.next()?).to_lowercase())
}

/// The folder as git's own search sees it: its real path.
fn real(dir: &Path) -> PathBuf {
    canonical(dir).unwrap_or_else(|| dir.to_path_buf())
}

impl Guard {
    pub(crate) fn new(data: PathBuf, net: bool) -> Guard {
        Guard {
            data,
            #[cfg(test)]
            home: None,
            net,
            kept: Mutex::default(),
            sections: OnceLock::new(),
            #[cfg(test)]
            listed: Default::default(),
        }
    }

    #[cfg(test)]
    pub(crate) fn at_home(mut self, home: PathBuf) -> Guard {
        self.home = Some(home);
        self
    }

    pub(crate) fn at(&self, dir: &Path, args: &[&str], who: Who) -> Result<Command, No> {
        let (files, remote) = reads(args);
        let seen = self.check(dir, !files && !remote)?;
        self.build(dir, &seen, args, who)
    }

    pub(crate) fn poll(&self, dir: &Path, args: &[&str]) -> (Result<Command, No>, Option<String>) {
        match self.check(dir, false) {
            Ok(seen) => (self.build(dir, &seen, args, Who::Auto), seen.no_fetch()),
            Err(no) => (Err(no), None),
        }
    }

    /// The command of `args` in a folder that was checked.
    fn build(&self, dir: &Path, seen: &Seen, args: &[&str], who: Who) -> Result<Command, No> {
        let (files, remote) = reads(args);
        let auto = who == Who::Auto;
        if auto {
            if let Some(key) = seen.filter.as_deref().filter(|_| files) {
                return Err(refused(program(key)));
            }
            if let Some(key) = self.written(dir, seen, args) {
                return Err(refused(writing(&key)));
            }
            if let Some(key) = seen.fetch.as_deref().filter(|_| remote) {
                return Err(refused(fetching(key)));
            }
        }
        let mut rest = args.to_vec();
        if let Some(i) = word(args) {
            let flags: &[&str] = match args[i] {
                "diff" | "show" | "log" => &["--no-ext-diff", "--no-textconv"],
                "blame" => &["--no-textconv"],
                _ => &[],
            };
            rest.splice(i + 1..i + 1, flags.iter().copied());
        }
        let mut all: Vec<&str> = vec![];
        if !seen.repo.bare {
            all.extend(["-c", "safe.bareRepository=explicit"]);
        }
        let pin = if auto { timed_pin(&self.data).map_err(refused)? } else { vec![] };
        if auto {
            all.extend(["-c", "fetch.recurseSubmodules=false"]);
            all.extend(pinned(&pin, &rest));
        } else {
            all.extend(rest);
        }
        let mut cmd = crate::git::command(dir, &all);
        let separator = if cfg!(windows) { ';' } else { ':' };
        match seen.repo.top.parent() {
            Some(above) if !above.to_string_lossy().contains(separator) => cmd.env("GIT_CEILING_DIRECTORIES", above),
            // no ceiling can be said: with anything above that git could take for a repo, it is not started. Naming the repo to it would
            // drop its own check of who owns the folder
            Some(above) if above.ancestors().any(|a| [".git", "HEAD"].iter().any(|n| !matches!(hardened::look(&a.join(n)), Ok(None)))) => return Err(uncapped(above, separator)),
            _ => cmd.env_remove("GIT_CEILING_DIRECTORIES"),
        };
        if auto {
            cmd.env_remove("GIT_ASKPASS").env_remove("SSH_ASKPASS");
            // what a partial clone misses is not downloaded for a command that does not fetch, where a fetch would start something: a git
            // that knows the first variable does not try, and any git is left without a way to reach a remote
            if !remote && (seen.unread || seen.partial && (seen.fetch.is_some() || seen.filter.is_some())) {
                cmd.env("GIT_NO_LAZY_FETCH", "1").env("GIT_ALLOW_PROTOCOL", NO_TRANSPORT);
            }
        }
        Ok(cmd)
    }

    /// The key that keeps a command nobody pressed from writing files here. `worktree add` also downloads where LFS is set up, the repo's
    /// or the owner's, with what a fetch of this repo would start.
    fn written(&self, dir: &Path, seen: &Seen, args: &[&str]) -> Option<String> {
        let i = word(args)?;
        let add = args[i] == "worktree" && args.get(i + 1) == Some(&"add");
        let writes = add || matches!(args[i], "merge" | "pull" | "checkout" | "switch" | "reset" | "restore" | "rebase");
        seen.writes.clone().filter(|_| writes).or_else(|| seen.fetch.clone().filter(|_| add && (seen.lfs || self.owner_lfs(dir, seen))))
    }

    /// Whether the owner's own config sets the LFS filter for a new worktree of this repo, asked at that moment. In the repo itself, which
    /// passed the check, so that git weighs the conditions of the owner's includes; reading config starts no program. An include whose
    /// condition may say another thing for the new worktree counts as one that sets it, and so does a git that does not say.
    fn owner_lfs(&self, dir: &Path, seen: &Seen) -> bool {
        // built as what nobody pressed is: it reads config and nothing else
        let Ok(mut cmd) = self.build(dir, seen, &["config", "--name-only", "--get-regexp", r"^(filter\.lfs|includeif)\."], Who::Auto) else { return true };
        // a test has a home of its own, and no config of this machine
        #[cfg(test)]
        if let Some(home) = &self.home {
            cmd.env("HOME", home).env("GIT_CONFIG_NOSYSTEM", "1").env_remove("XDG_CONFIG_HOME");
        }
        if let Some(path) = crate::pty::login_path() {
            cmd.env("PATH", path);
        }
        let Ok(out) = crate::fetch::run_capped(cmd, None, LIMIT) else { return true };
        match out.code {
            // git's "no such key"
            Some(1) => false,
            Some(0) => out.stdout.lines().any(|key| key.strip_prefix("includeif.").and_then(|k| k.strip_suffix(".path")).is_none_or(|condition| !same_for_a_new_worktree(condition))),
            _ => true,
        }
    }

    pub(crate) fn missing(&self, dir: &Path) -> Option<String> {
        let seen = self.check(dir, false).ok()?;
        let key = shown(&seen.fetch.or(seen.filter).filter(|_| seen.partial)?);
        Some(tr(
            format!("Repo này là partial clone và thiếu dữ liệu cho phần này. ikeTerm không tự tải về vì cấu hình của repo đặt {key}. Xem bằng git trong terminal."),
            format!("This repo is a partial clone and data for this part is missing. ikeTerm does not download it by itself because the repo's config sets {key}. Look with git in a terminal."),
        ))
    }

    /// The repo of `dir` and what its settings do. `store`: the command reads what git stored and nothing else, so settings that cannot
    /// matter to it are not listed.
    fn check(&self, dir: &Path, store: bool) -> Result<Seen, No> {
        let dir = real(dir);
        let repo = self.search(&dir)?;
        let tops = [(repo.common.join("config"), false), (repo.gitdir.join("config.worktree"), true)];
        // decided for the folder, not for each file: what matters may lie in another file than the one that makes it matter
        let mut skip = store;
        for (path, _) in &tops {
            skip = skip && !self.bytes(&dir, path)?.is_some_and(|b| matters(&b));
        }
        let mut sets = vec![];
        for (path, worktree) in tops.iter().filter(|_| !skip) {
            self.file(&dir, path, 0, *worktree, &mut sets)?;
        }
        let (mut filter, mut fetch, mut writes, mut partial, mut has_remote, mut lfs) = (None, None, None, false, false, false);
        let mut unread = false;
        for set in &sets {
            // what an include that was not followed holds is not known: it counts as a setting that starts programs, for files and remote
            if set.unread {
                filter.get_or_insert_with(|| UNREAD.to_owned());
                fetch.get_or_insert_with(|| UNREAD.to_owned());
                (unread, has_remote) = (true, true);
            }
            let class = class(&set.key, set.value.as_deref());
            // harmless to a command that writes no file, and a fetch writes none
            if class == Class::Fetch && matches!(set.key.as_str(), "core.protectntfs" | "core.protecthfs" | "checkout.workers" | "checkout.thresholdforparallelism") {
                writes.get_or_insert_with(|| set.key.clone());
            }
            lfs |= set.key.starts_with("filter.lfs.");
            let found = match class {
                Class::Pass => None,
                Class::Fetch => Some(&mut fetch),
                Class::Filter => Some(&mut filter),
                Class::Tool => self.gits(set.key.split('.').next().unwrap_or("")).then_some(&mut filter),
            };
            if let Some(found) = found {
                found.get_or_insert_with(|| set.key.clone());
            }
            let remote = set.key.starts_with("remote.");
            partial |= set.key == "extensions.partialclone" || remote && (set.key.ends_with(".promisor") || set.key.ends_with(".partialclonefilter"));
            has_remote |= remote && set.key.ends_with(".url");
            // in a linked worktree git takes this from `config.worktree` alone
            if set.key == "core.worktree" && (set.worktree || repo.gitdir == repo.common) {
                let value = set.value.as_deref().ok_or_else(|| unchecked(&set.file))?;
                let to = self.pointer(&dir, &repo.gitdir, value, &set.file)?;
                if repo.bare || Some(to) != canonical(&repo.top) {
                    return Err(unchecked(&set.file));
                }
            }
        }
        // the old places of a remote's address: an entry counts, and is not parsed
        for old in ["remotes", "branches"] {
            let folder = repo.common.join(old);
            self.link(&dir, &folder)?;
            let first = match std::fs::read_dir(&folder) {
                Ok(mut all) => all.next().transpose().map_err(|_| unchecked(&folder))?,
                Err(e) if absent(&e) => None,
                Err(_) => return Err(unchecked(&folder)),
            };
            if let Some(entry) = first {
                fetch.get_or_insert_with(|| format!("{old}/{}", entry.file_name().to_string_lossy()));
                has_remote = true;
            }
        }
        Ok(Seen { repo, filter, fetch, partial, has_remote, writes, lfs, unread })
    }

    /// git's own search, by file reads only: at each level the `.git` entry first, then the level as a git folder, then one level up. A
    /// `.git` that is there and is no git folder ends it.
    fn search(&self, dir: &Path) -> Result<Repo, No> {
        // a folder that is gone is not judged by a repo above it
        let there = match dir.metadata() {
            Ok(found) => found.is_dir(),
            Err(e) if absent(&e) => false,
            Err(_) => return Err(unchecked(dir)),
        };
        for level in dir.ancestors().filter(|_| there) {
            let dot = level.join(".git");
            if look(&dot)?.is_some() {
                self.link(dir, &dot)?;
                let gitdir = if dot.is_dir() {
                    // `.git/..` is where a link leads on Unix, so a `..` counts from there; Windows takes it out by the text
                    if cfg!(unix) { real(&dot) } else { dot.clone() }
                } else {
                    let text = self.text(dir, &dot)?.ok_or_else(|| unchecked(&dot))?;
                    let to = line(&text).strip_prefix("gitdir: ").ok_or_else(|| unchecked(&dot))?;
                    self.pointer(dir, level, to, &dot)?
                };
                let common = self.common(dir, &gitdir)?;
                if !self.is_git_dir(dir, &gitdir, &common)? {
                    return Err(unchecked(&dot));
                }
                return Ok(Repo { top: level.to_path_buf(), gitdir, common, bare: false });
            }
            if look(&level.join("HEAD"))?.is_some() {
                let common = self.common(dir, level)?;
                if self.is_git_dir(dir, level, &common)? {
                    return Ok(Repo { top: level.to_path_buf(), gitdir: level.to_path_buf(), common, bare: true });
                }
            }
        }
        let dir = shown(&dir.to_string_lossy());
        Err(No { text: tr(format!("{dir} không phải repo git"), format!("{dir} is not a git repo")), refused: false })
    }

    fn common(&self, dir: &Path, gitdir: &Path) -> Result<PathBuf, No> {
        let file = gitdir.join("commondir");
        let Some(text) = self.text(dir, &file)? else { return Ok(gitdir.to_path_buf()) };
        self.pointer(dir, gitdir, line(&text), &file)
    }

    fn is_git_dir(&self, dir: &Path, gitdir: &Path, common: &Path) -> Result<bool, No> {
        let (head, objects, refs) = (gitdir.join("HEAD"), common.join("objects"), common.join("refs"));
        for p in [&head, &objects, &refs] {
            self.link(dir, p)?;
        }
        // git's own rule for HEAD: a link is judged by where it points, not by what lies there
        let named = match std::fs::read_link(&head) {
            Ok(to) => to.to_string_lossy().starts_with("refs/"),
            // a folder of that name is no `HEAD`: git goes on
            Err(_) => !head.is_dir() && self.bytes(dir, &head)?.is_some_and(|b| head_names(&b)),
        };
        Ok(named && entered(&objects)? && entered(&refs)?)
    }

    /// A path written in a git file is judged by its text before anything is opened: here, or on the share the folder itself is on.
    fn near(&self, dir: &Path, path: &str, file: &Path) -> Result<(), No> {
        if !self.net || is_local_path(path) {
            return Ok(());
        }
        let to = share(path);
        if to.as_ref().is_some_and(|to| share(&dir.to_string_lossy()).as_ref() == Some(to) || self.opened().contains(to)) {
            return Ok(());
        }
        Err(away(file, to.as_deref()))
    }

    /// The shares of the repos the owner has open: `recentRepos` of the Desktop's `state.json` (`state.rs`), which the host and the
    /// hook find in the same folder. A fenced run cannot write it.
    fn opened(&self) -> Vec<String> {
        let state = read_regular(&self.data.join("state.json"), FILE_MAX, true).and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok());
        state.and_then(|s| s["recentRepos"].as_array().map(|all| all.iter().filter_map(|r| share(r.as_str()?)).collect())).unwrap_or_default()
    }

    /// A link of a git folder or of its settings: when it is one, the way it leads is judged.
    fn link(&self, dir: &Path, p: &Path) -> Result<(), No> {
        if look(p)?.is_some_and(|found| found.file_type().is_symlink()) {
            self.way(dir, p)?;
        }
        Ok(())
    }

    /// Every link on the way to `path` is judged before anything beyond it is looked at.
    fn way(&self, dir: &Path, path: &Path) -> Result<(), No> {
        let judge = |link: &Path, to: &Path| {
            let to = to.to_string_lossy();
            // a volume of this computer mounted in a folder
            if to.starts_with(r"\\?\Volume{") {
                return Ok(());
            }
            self.near(dir, &to, link)
        };
        walk(path, &judge, &unchecked)
    }

    /// The folder that `text`, a pointer written in `file` of the folder `base`, leads to, as git goes on with it: only a text with one
    /// reading, on a way that is judged.
    fn pointer(&self, dir: &Path, base: &Path, text: &str, file: &Path) -> Result<PathBuf, No> {
        self.near(dir, text, file)?;
        if !plain_path(base, text, true) {
            return Err(unchecked(file));
        }
        let path = base.join(text);
        self.way(dir, &path)?;
        canonical(&path).ok_or_else(|| unchecked(file))
    }

    /// A plain file read whole: none when it is not there, refused when it is there and cannot be read so.
    fn bytes(&self, dir: &Path, p: &Path) -> Result<Option<Vec<u8>>, No> {
        if look(p)?.is_none() {
            return Ok(None);
        }
        self.link(dir, p)?;
        // one byte over the cap tells a file that is larger
        read_regular(p, FILE_MAX, true).map(Some).ok_or_else(|| unchecked(p))
    }

    fn text(&self, dir: &Path, p: &Path) -> Result<Option<String>, No> {
        Ok(self.bytes(dir, p)?.map(|b| String::from_utf8_lossy(&b).into_owned()))
    }

    /// The entries of one settings file and of all it includes, whatever the condition of an include.
    fn file(&self, dir: &Path, path: &Path, depth: usize, worktree: bool, out: &mut Vec<Set>) -> Result<(), No> {
        if depth > DEPTH {
            return Err(unchecked(path));
        }
        let Some(bytes) = self.bytes(dir, path)? else { return Ok(()) };
        for (key, value) in self.list(&bytes, path)?.iter() {
            let include = key == "include.path" || key.starts_with("includeif.") && key.ends_with(".path");
            let to = if include { self.include(dir, path, value.as_deref().ok_or_else(|| unchecked(path))?)? } else { None };
            out.push(Set { key: key.clone(), value: value.clone(), worktree, unread: include && to.is_none(), file: path.to_path_buf() });
            if let Some(to) = to {
                self.file(dir, &to, depth + 1, worktree, out)?;
            }
        }
        Ok(())
    }

    /// The file an include names, when its text has one reading. `None` for any other text: it is not followed.
    fn include(&self, dir: &Path, from: &Path, value: &str) -> Result<Option<PathBuf>, No> {
        self.near(dir, value, from)?;
        let base = from.parent().unwrap_or(from);
        if !plain_path(base, value, false) {
            // where a path can name another machine, an include that is not followed stops a press too
            return if self.net { Err(unfollowed(from)) } else { Ok(None) };
        }
        let path = base.join(value);
        self.way(dir, &path)?;
        Ok(Some(path))
    }

    /// git in the empty folder, for what is asked of git itself and not of a repo. What else lies in that folder plays no part: no hook runs
    /// for these, and `timed_pin` is what holds the command of a timer to an empty folder.
    fn git(&self, args: &[&str]) -> Command {
        let empty = self.data.join(NO_HOOKS);
        let _ = std::fs::create_dir_all(&empty);
        let mut cmd = crate::git::command(&empty, args);
        // a repo that is not there: whatever lies in the folder, git looks for none
        cmd.env("GIT_DIR", self.data.join("no-git-dir"));
        if let Some(path) = crate::pty::login_path() {
            cmd.env("PATH", path);
        }
        cmd
    }

    /// git asked to list `text` as a settings file. `Err`: it gave no answer.
    fn ask(&self, text: String) -> Result<ExecOutput, No> {
        #[cfg(test)]
        self.listed.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let out = crate::fetch::run_capped_to(self.git(&["config", "--file", "-", "--no-includes", "--list", "-z"]), Some(text), LIMIT, LIST_MAX).map_err(|e| broken(&e))?;
        if out.code.is_none() {
            return Err(said(None, ""));
        }
        Ok(out)
    }

    /// The entries of `text`; `None` when the text is the cause: git answers, and not for this one.
    fn parse(&self, text: String) -> Result<Option<Arc<Entries>>, No> {
        let out = self.ask(text)?;
        if out.code != Some(0) {
            let nothing = self.ask(String::new())?;
            return if nothing.code == Some(0) { Ok(None) } else { Err(said(nothing.code, &nothing.stderr)) };
        }
        let entries = |text: &str| text.split('\0').filter(|e| !e.is_empty()).map(|e| e.split_once('\n').map_or((e.to_owned(), None), |(k, v)| (k.to_owned(), Some(v.to_owned())))).collect();
        Ok((out.stdout.len() < LIST_MAX).then(|| Arc::new(entries(&out.stdout))))
    }

    /// git's own list of exactly these bytes, so what is judged is what was read and git does not start in the repo. What `file` holds is
    /// kept, and so is that it cannot be parsed; a git that did not work is asked again.
    fn list(&self, bytes: &[u8], file: &Path) -> Result<Arc<Entries>, No> {
        let hash: [u8; 32] = Sha256::digest(bytes).into();
        let known = self.kept.lock().unwrap_or_else(|e| e.into_inner()).get(&hash).cloned();
        let entries = match known {
            Some(entries) => entries,
            None => {
                let entries = match String::from_utf8(bytes.to_vec()) {
                    Ok(text) => self.parse(text)?,
                    Err(_) => None,
                };
                let mut kept = self.kept.lock().unwrap_or_else(|e| e.into_inner());
                if kept.len() >= KEPT {
                    kept.clear();
                }
                kept.insert(hash, entries.clone());
                entries
            }
        };
        entries.ok_or_else(|| unchecked(file))
    }

    /// Whether a section the table does not name is git's own. With no list from git, it is.
    fn gits(&self, section: &str) -> bool {
        if let Some(sections) = self.sections.get() {
            return sections.contains(section);
        }
        // only an answer is kept: a git that did not work this time is asked again
        let Some(out) = crate::fetch::run_capped(self.git(&["help", "--config"]), None, LIMIT).ok().filter(|o| o.code == Some(0)) else { return true };
        let said = out.stdout.lines().filter_map(|l| l.split_once('.')).map(|(s, _)| s.to_ascii_lowercase()).collect();
        self.sections.get_or_init(|| said).contains(section)
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::atomic::Ordering;

    use super::*;

    /// A temporary folder with the data folder of a guard in it, gone when dropped.
    struct Rig {
        root: PathBuf,
        guard: Guard,
    }

    impl Drop for Rig {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn rig(name: &str) -> Rig {
        let root = std::env::temp_dir().join(format!("iketerm-guard-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("home")).unwrap();
        let root = real(&root);
        let guard = Guard::new(root.join("data"), false).at_home(root.join("home"));
        Rig { root, guard }
    }

    fn git(dir: &Path, args: &[&str]) -> String {
        let out = Command::new("git").current_dir(dir).env("GIT_CONFIG_GLOBAL", "/dev/null").env("GIT_CONFIG_NOSYSTEM", "1").args(["-c", "user.name=t", "-c", "user.email=t@t.invalid"]).args(args).output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_owned()
    }

    impl Rig {
        /// A repo of one commit.
        fn repo(&self, name: &str) -> PathBuf {
            let dir = self.root.join(name);
            fs::create_dir_all(&dir).unwrap();
            git(&dir, &["init", "-q", "-b", "main"]);
            fs::write(dir.join("a.txt"), "a\n").unwrap();
            git(&dir, &["add", "a.txt"]);
            git(&dir, &["commit", "-q", "-m", "a"]);
            dir
        }

        fn auto(&self, dir: &Path, args: &[&str]) -> Result<Command, No> {
            self.guard.at(dir, args, Who::Auto)
        }

        /// The sentence an `Auto` command of `word` is refused with, if it is.
        fn says(&self, dir: &Path, word: &str) -> Option<String> {
            self.auto(dir, &[word]).err().map(|no| no.text)
        }
    }

    fn add(file: &Path, text: &str) {
        let was = fs::read_to_string(file).unwrap_or_default();
        fs::write(file, format!("{was}{text}\n")).unwrap();
    }

    /// Whether what a partial clone misses stays missing for `cmd`: both variables, or neither.
    fn held_back(cmd: &Command) -> bool {
        let set = |name: &str| cmd.get_envs().find(|(k, _)| *k == name).and_then(|(_, v)| v).map(|v| v.to_string_lossy().into_owned());
        let held = (set("GIT_NO_LAZY_FETCH"), set("GIT_ALLOW_PROTOCOL"));
        assert!(held == (None, None) || held == (Some("1".to_owned()), Some(NO_TRANSPORT.to_owned())), "{held:?}");
        held.0.is_some()
    }

    fn args(cmd: &Command) -> String {
        cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect::<Vec<_>>().join(" ")
    }

    #[test]
    fn a_key_is_classed_by_its_section_and_name() {
        use Class::*;
        for (key, value, want) in [
            ("core.bare", "false", Pass),
            ("user.name", "x", Pass),
            ("include.path", "x", Pass),
            ("includeif.gitdir:/x/.path", "x", Pass),
            ("diff.x.textconv", "x", Pass),
            ("alias.x", "x", Pass),
            ("branch.main.remote", "origin", Pass),
            ("branch.main.remote", "x::y", Fetch),
            ("branch.main.mergeoptions", "x", Fetch),
            ("core.sshcommand", "x", Fetch),
            ("core.unknownkey", "x", Filter),
            ("credential.helper", "x", Fetch),
            ("credential.https://h.helper", "x", Fetch),
            ("gpg.program", "x", Fetch),
            ("gpg.ssh.program", "x", Fetch),
            ("merge.verifysignatures", "true", Fetch),
            ("merge.ff", "only", Pass),
            ("fetch.prune", "true", Pass),
            ("fetch.unknownkey", "x", Fetch),
            ("remote.origin.url", "https://h/o/r.git", Pass),
            ("remote.origin.url", "x::y", Fetch),
            ("remote.origin.uploadpack", "x", Fetch),
            ("remote.https://h/o.url", "https://h/o", Fetch),
            ("remote.pushdefault", "origin", Pass),
            ("remote.pushdefault", "x::y", Fetch),
            ("i18n.logoutputencoding", "x", Pass),
            ("feature.manyfiles", "true", Pass),
            ("commitgraph.generationversion", "2", Pass),
            ("receive.denycurrentbranch", "x", Pass),
            ("worktree.guessremote", "true", Pass),
            ("am.keepcr", "true", Pass),
            ("format.pretty", "x", Pass),
            ("merge.renames", "false", Pass),
            ("merge.stat", "false", Pass),
            ("fetch.writecommitgraph", "true", Pass),
            ("fetch.unpacklimit", "1", Pass),
            ("fetch.showforcedupdates", "false", Pass),
            ("core.commentchar", "x", Pass),
            ("core.bigfilethreshold", "1", Pass),
            ("core.hidedotfiles", "x", Pass),
            ("core.protectntfs", "true", Pass),
            ("core.protectntfs", "ON", Pass),
            ("core.protectntfs", "false", Fetch),
            ("core.protectntfs", "", Fetch),
            ("core.protecthfs", "1", Pass),
            ("core.protecthfs", "0", Fetch),
            ("checkout.defaultremote", "origin", Pass),
            ("checkout.guess", "false", Pass),
            ("checkout.workers", "2", Fetch),
            ("checkout.thresholdforparallelism", "1", Fetch),
            ("credential.validate", "false", Pass),
            ("credential.usehttppath", "true", Pass),
            ("credential.https://h.usehttppath", "true", Pass),
            ("credential.https://h.validate", "false", Fetch),
            ("lfs.fetchinclude", "x", Pass),
            ("lfs.fetchexclude", "x", Pass),
            ("extensions.partialclone", "origin", Pass),
            ("extensions.relativeworktrees", "true", Pass),
            ("extensions.unknownkey", "x", Filter),
            ("hook.x.command", "x", Filter),
            ("filter.x.clean", "x", Filter),
            ("lfs.repositoryformatversion", "0", Pass),
            ("lfs.https://h.access", "basic", Pass),
            ("lfs.url", "https://h", Fetch),
            ("lfs.extension.x.clean", "x", Filter),
            ("gitflow.branch.master", "main", Tool),
        ] {
            assert_eq!(class(key, Some(value)), want, "{key} {value}");
        }
        // a key with no value is true
        assert_eq!(class("core.protectntfs", None), Pass);
    }

    #[test]
    fn an_address_is_plain_when_it_names_a_place() {
        for a in ["https://h/o/r.git", "http://h/r", "ssh://git@h/r", "ssh://[::1]/x", "git://h/r", "file:///r", "git@h:o/r.git", "h:r", "../r", "/r", r"C:\r", "C:/r"] {
            assert!(plain(a), "{a}");
        }
        for a in ["x::y", "x::https://h/r", "abc://h/r", "HTTPS://h/r"] {
            assert!(!plain(a), "{a}");
        }
    }

    #[test]
    fn git_lfs_passes_with_exactly_the_values_its_install_writes() {
        for (var, value) in [("clean", "git-lfs clean -- %f"), ("smudge", "git-lfs smudge -- %f"), ("smudge", "git-lfs smudge --skip -- %f"), ("process", "git-lfs filter-process"), ("process", "git-lfs filter-process --skip"), ("required", "true")] {
            assert_eq!(class(&format!("filter.lfs.{var}"), Some(value)), Class::Pass, "{var} {value}");
            assert_eq!(class(&format!("filter.lfs.{var}"), Some(&format!("{value} "))), Class::Filter, "{var} with one more character");
            assert_eq!(class(&format!("filter.other.{var}"), Some(value)), Class::Filter, "another driver");
        }
        assert_eq!(class("filter.lfs.required", None), Class::Filter);
        assert_eq!(class("filter.lfs.other", Some("x")), Class::Filter);
    }

    /// Measured against the git-lfs at hand (the CI runners have it): every filter value its install writes passes.
    #[test]
    fn what_git_lfs_install_writes_passes() {
        if !Command::new("git").args(["lfs", "version"]).output().is_ok_and(|o| o.status.success()) {
            eprintln!("skipped: git-lfs is not installed");
            return;
        }
        let r = rig("lfs");
        for (name, skip) in [("plain", &[][..]), ("skip", &["--skip-smudge"][..])] {
            let repo = r.repo(name);
            git(&repo, &[&["lfs", "install", "--local"][..], skip].concat());
            let written = git(&repo, &["config", "--local", "--get-regexp", "^(filter|lfs)\\."]);
            assert!(written.contains("filter.lfs.process"), "{written}");
            for (key, value) in written.lines().map(|l| l.split_once(' ').unwrap_or((l, ""))) {
                assert_eq!(class(key, Some(value)), Class::Pass, "{key} {value}");
            }
            assert_eq!(r.says(&repo, "status"), None, "{name}");
        }
    }

    #[test]
    fn the_command_word_says_what_is_read() {
        for (args, want) in [
            (&["rev-parse", "HEAD"][..], (false, false)),
            (&["--no-optional-locks", "branch", "--format=%(refname:short)"], (false, false)),
            (&["-c", "a=b", "worktree", "list"], (false, false)),
            (&["stash", "list", "--format=%gd"], (false, false)),
            (&["stash", "show", "stash@{0}"], (true, false)),
            (&["ls-files", "-s", "-z"], (false, false)),
            (&["ls-files", "--cached", "--others", "--exclude-standard", "-z"], (false, false)),
            (&["ls-files", "--", "-m"], (false, false)),
            (&["ls-files", "-m"], (true, false)),
            (&["ls-files", "-zd"], (true, false)),
            (&["--no-optional-locks", "ls-files", "--modified"], (true, false)),
            (&["ls-files", "--deleted"], (true, false)),
            (&["branch", "-m", "a", "b"], (true, false)),
            (&["worktree", "add", "x"], (true, false)),
            (&["status"], (true, false)),
            (&["diff"], (true, false)),
            (&["fetch"], (true, true)),
            (&["merge", "--ff-only"], (true, true)),
            (&["something-new"], (true, false)),
        ] {
            assert_eq!(reads(args), want, "{args:?}");
        }
    }

    #[test]
    fn a_setting_that_reads_files_through_a_program_is_refused_from_every_file_that_names_it() {
        let r = rig("filter");
        for (name, file, include) in [("config", ".git/config", None), ("own", ".git/config.worktree", None), ("included", ".git/inc", Some("include.path")), ("unmet", ".git/inc", Some("includeif.gitdir:/nowhere/.path"))] {
            let repo = r.repo(name);
            if let Some(key) = include {
                git(&repo, &["config", key, "inc"]);
            }
            add(&repo.join(file), "[filter \"x\"]\n\tclean = hidden-value");
            let why = r.says(&repo, "status").expect(name);
            assert!(why.contains("filter.x.clean") && !why.contains("hidden-value"), "{name}: {why}");
            assert!(r.says(&repo, "diff").is_some() && r.says(&repo, "blame").is_some() && r.says(&repo, "merge").is_some(), "{name}");
            for word in ["log", "rev-parse", "ls-files"] {
                assert_eq!(r.says(&repo, word), None, "{name} {word}");
            }
            assert!(r.guard.at(&repo, &["status"], Who::Press).is_ok(), "{name}: a press runs");
        }
        // an include of an include
        let repo = r.repo("chain");
        git(&repo, &["config", "include.path", "one"]);
        add(&repo.join(".git/one"), "[include]\n\tpath = two");
        add(&repo.join(".git/two"), "[hook \"x\"]\n\tcommand = x");
        assert!(r.says(&repo, "status").is_some_and(|w| w.contains("hook.x.command")));
        assert!(r.guard.at(&repo, &["branch", "-m", "a", "b"], Who::Auto).is_err());
    }

    #[test]
    fn a_section_git_does_not_list_passes_and_one_it_lists_does_not() {
        let r = rig("sections");
        let repo = r.repo("repo");
        git(&repo, &["config", "gitflow.branch.master", "main"]);
        assert_eq!(r.says(&repo, "status"), None, "a tool's own section");
        // a section only git's list names
        assert!(r.guard.gits("sendemail") && !r.guard.gits("gitflow") && !r.guard.gits("lfs"));
        git(&repo, &["config", "trace2.x", "x"]);
        assert!(r.says(&repo, "status").is_some_and(|w| w.contains("trace2.x")));
        // no list from git: every unnamed section counts as git's, and git is asked again the next time
        git(&repo, &["config", "--unset", "trace2.x"]);
        let mut none = Guard::new(r.root.join("data"), false);
        assert_eq!(none.at(&repo, &["status"], Who::Auto).err().map(|no| no.text), None);
        none.sections = OnceLock::new();
        none.data = repo.join("a.txt");
        assert!(none.at(&repo, &["status"], Who::Auto).is_err(), "what was listed is kept, the sections are not there");
        none.data = r.root.join("data");
        assert!(none.at(&repo, &["status"], Who::Auto).is_ok());
        git(&repo, &["config", "trace2.x", "x"]);
        assert!(none.at(&repo, &["status"], Who::Auto).is_err(), "git was asked again for its sections");
    }

    #[test]
    fn a_git_that_does_not_work_is_not_blamed_on_the_repo() {
        let r = rig("broken");
        let repo = r.repo("repo");
        // no folder for git to run in: it answers nothing, also with nothing to read
        let mut g = Guard::new(repo.join("a.txt"), false);
        let fault = broken("x").text;
        let fault = fault.strip_suffix('x').unwrap();
        for who in [Who::Auto, Who::Press] {
            let why = g.at(&repo, &["status"], who).expect_err("refused").text;
            assert!(why.starts_with(fault) && !why.contains("config"), "{why}");
        }
        g.data = r.root.join("data");
        assert!(g.at(&repo, &["status"], Who::Auto).is_ok(), "nothing was kept of the failure");
        // something in the folder the hooks come from: the sentence names it, and only what a timer runs waits for it
        let stray = r.root.join("data").join(NO_HOOKS).join("stray-file");
        fs::write(&stray, "x").unwrap();
        fs::write(repo.join(".git/config"), fs::read_to_string(repo.join(".git/config")).unwrap() + "[user]\n\tname = y\n").unwrap();
        let why = r.says(&repo, "status").expect("a sentence");
        assert!(why.contains("stray-file"), "{why}");
        assert!(r.guard.at(&repo, &["status"], Who::Press).is_ok());
    }

    #[test]
    fn a_setting_a_fetch_runs_keeps_the_timers_from_fetching_and_leaves_the_rest() {
        let r = rig("fetch");
        let repo = r.repo("repo");
        assert_eq!(r.guard.poll(&repo, &["status"]).1, None);
        git(&repo, &["config", "core.sshcommand", "x"]);
        assert_eq!(r.guard.poll(&repo, &["status"]).1, None, "no remote, nothing to say");
        git(&repo, &["remote", "add", "origin", "https://h.invalid/r.git"]);
        let why = r.guard.poll(&repo, &["status"]).1.expect("a sentence");
        assert!(why.contains("core.sshcommand"), "{why}");
        for word in ["fetch", "merge", "pull", "push", "ls-remote"] {
            assert_eq!(r.says(&repo, word).as_deref(), Some(why.as_str()), "{word}");
            assert!(r.guard.at(&repo, &[word], Who::Press).is_ok(), "{word}: a press runs");
        }
        assert_eq!((r.says(&repo, "status"), r.says(&repo, "diff")), (None, None));
        // a key that is an address with a login is named without it
        git(&repo, &["config", "--unset", "core.sshcommand"]);
        let login = ["canary", "login"].concat();
        for key in [format!("url.https://u:{login}@h.invalid/.insteadof"), format!("credential.https://u:{login}@h.invalid.helper"), format!("remote.https://u:{login}@h.invalid/r.url")] {
            git(&repo, &["config", &key, "x"]);
            let why = r.guard.poll(&repo, &["status"]).1.expect("a sentence");
            assert!(!why.contains(&login), "{why}");
            git(&repo, &["config", "--unset", &key]);
        }
        // the old places of a remote's address
        for old in ["remotes", "branches"] {
            let repo = r.repo(old);
            fs::create_dir_all(repo.join(".git").join(old)).unwrap();
            fs::write(repo.join(".git").join(old).join("up"), "x").unwrap();
            assert!(r.says(&repo, "fetch").is_some_and(|w| w.contains(&format!("{old}/up"))));
        }
    }

    #[test]
    fn the_command_of_what_nobody_pressed_carries_the_fixed_settings_and_a_press_only_the_common_ones() {
        let r = rig("args");
        let repo = r.repo("repo");
        let auto = r.auto(&repo, &["fetch", "-q"]).unwrap();
        let press = r.guard.at(&repo, &["fetch", "-q"], Who::Press).unwrap();
        let (a, p) = (args(&auto), args(&press));
        let hooks = format!("core.hooksPath={}", r.root.join("data").join("no-hooks").display());
        for fixed in ["core.fsmonitor=false", "diff.submodule=short", "log.showSignature=false", "safe.bareRepository=explicit"] {
            assert!(a.contains(fixed) && p.contains(fixed), "{fixed}: {a} / {p}");
        }
        for only in [hooks.as_str(), "gc.auto=0", "maintenance.auto=false", "submodule.recurse=false", "fetch.recurseSubmodules=false", "fetch --no-recurse-submodules"] {
            assert!(a.contains(only) && !p.contains(only), "{only}: {a} / {p}");
        }
        for (word, flags) in [("diff", "diff --ignore-submodules=dirty --no-ext-diff --no-textconv"), ("show", "show --no-ext-diff --no-textconv"), ("log", "log --no-ext-diff --no-textconv"), ("blame", "blame --no-textconv")] {
            for who in [Who::Auto, Who::Press] {
                let line = args(&r.guard.at(&repo, &["--no-optional-locks", word, "x"], who).unwrap());
                assert!(line.ends_with(&format!("--no-optional-locks {flags} x")), "{line}");
            }
        }
        let env = |cmd: &Command, name: &str| cmd.get_envs().find(|(k, _)| *k == name).map(|(_, v)| v.map(|v| v.to_string_lossy().into_owned()));
        for cmd in [&auto, &press] {
            assert_eq!(env(cmd, "GIT_CEILING_DIRECTORIES"), Some(Some(r.root.to_string_lossy().into_owned())));
            assert_eq!((env(cmd, "GIT_SSH"), env(cmd, "GIT_SSH_COMMAND")), (None, None), "the owner's ssh stays");
        }
        for askpass in ["GIT_ASKPASS", "SSH_ASKPASS"] {
            assert_eq!((env(&auto, askpass), env(&press, askpass)), (Some(None), None), "{askpass}");
        }
    }

    #[test]
    fn a_partial_clone_that_may_not_fetch_by_itself_says_so() {
        let r = rig("partial");
        let repo = r.repo("repo");
        git(&repo, &["config", "core.repositoryformatversion", "1"]);
        git(&repo, &["config", "extensions.partialclone", "origin"]);
        git(&repo, &["config", "remote.origin.url", "https://h.invalid/r.git"]);
        git(&repo, &["config", "remote.origin.promisor", "true"]);
        assert!(!held_back(&r.auto(&repo, &["log"]).unwrap()), "a clean config fetches as before");
        assert_eq!(r.guard.missing(&repo), None);
        assert!(!held_back(&r.auto(&repo, &["merge", "--ff-only"]).unwrap()), "a timed merge downloads what it needs");
        git(&repo, &["config", "core.sshcommand", "x"]);
        for word in ["log", "show", "status"] {
            assert!(held_back(&r.auto(&repo, &[word]).unwrap()), "{word}");
        }
        assert!(!held_back(&r.guard.at(&repo, &["show"], Who::Press).unwrap()), "a press downloads");
        assert!(r.guard.missing(&repo).is_some_and(|w| w.contains("core.sshcommand")));
        // the clone's keys in one file and the fetch key in another
        git(&repo, &["config", "--unset", "core.sshcommand"]);
        for (file, lead) in [("config.worktree", None), ("more", Some("include.path"))] {
            if let Some(key) = lead {
                fs::remove_file(repo.join(".git/config.worktree")).unwrap();
                git(&repo, &["config", key, file]);
            }
            fs::write(repo.join(".git").join(file), "[core]\n\tsshcommand = x\n").unwrap();
            assert!(held_back(&r.auto(&repo, &["log"]).unwrap()), "{file}");
        }
    }

    #[test]
    fn the_git_folder_found_is_the_one_git_finds() {
        let r = rig("search");
        let repo = r.repo("repo");
        fs::create_dir_all(repo.join("sub/deep")).unwrap();
        git(&r.root, &["clone", "-q", "--bare", "repo", "bare.git"]);
        git(&repo, &["init", "-q", "--bare", "inside.git"]);
        let both = r.repo("both");
        git(&both, &["init", "-q", "--bare", "."]);
        for dir in [repo.clone(), repo.join("sub/deep"), repo.join(".git"), r.root.join("bare.git"), repo.join("inside.git"), both] {
            let found = r.guard.search(&dir).map_err(|no| no.text).unwrap();
            let asked = git(&dir, &["rev-parse", "--absolute-git-dir"]);
            assert_eq!(real(&found.gitdir), real(Path::new(&asked)), "{dir:?}");
        }
        // a `.git` that is no git folder ends the search, a good repo above it or not
        for (name, content) in [("empty", None), ("text", Some("x\n")), ("nowhere", Some("gitdir: /nowhere\n"))] {
            let dot = repo.join(name).join(".git");
            fs::create_dir_all(dot.parent().unwrap()).unwrap();
            match content {
                Some(text) => fs::write(&dot, text).unwrap(),
                None => fs::create_dir(&dot).unwrap(),
            }
            let no = r.guard.search(&repo.join(name)).err().expect(name);
            assert!(no.refused && no.text.contains(".git"), "{name}: {}", no.text);
        }
        // `HEAD` is taken where git takes it, and nowhere else
        let other = r.repo("head");
        let hash = git(&other, &["rev-parse", "HEAD"]);
        for head in ["ref: x\n", "ref:refs/heads/main\n", "ref: \t refs/heads/main\n", "ref:\n", "x\n", &format!("{hash} more\n"), &hash[1..]] {
            fs::write(other.join(".git/HEAD"), head).unwrap();
            let asked = Command::new("git").arg("-C").arg(&other).args(["rev-parse", "--git-dir"]).env("GIT_CEILING_DIRECTORIES", &r.root).output().unwrap();
            assert_eq!(r.guard.search(&other).is_ok(), asked.status.success(), "{head:?}");
        }
        #[cfg(unix)]
        {
            fs::write(other.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
            for (to, taken) in [("refs/heads/none", true), ("elsewhere", false)] {
                fs::remove_file(other.join(".git/HEAD")).unwrap();
                std::os::unix::fs::symlink(to, other.join(".git/HEAD")).unwrap();
                assert_eq!(r.guard.search(&other).is_ok(), taken, "{to}");
            }
        }
        // also below a folder that holds a folder named `HEAD`
        let none = r.root.join("none");
        fs::create_dir_all(none.join("HEAD")).unwrap();
        let no = r.auto(&none, &["status"]).expect_err("no repo");
        assert!(!no.refused, "{}", no.text);
    }

    #[test]
    fn the_shapes_of_a_repo_that_are_in_use_pass() {
        let r = rig("shapes");
        let repo = r.repo("repo");
        let lib = r.repo("lib");
        git(&repo, &["worktree", "add", "-q", "-b", "w", "../wt"]);
        git(&repo, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", &lib.to_string_lossy(), "dep"]);
        git(&r.root, &["init", "-q", "--separate-git-dir", "sep.git", "sep"]);
        git(&r.root, &["clone", "-q", "--bare", "lib", "bare.git"]);
        git(&r.root.join("bare.git"), &["worktree", "add", "-q", "-b", "w", "../bare-wt"]);
        git(&repo, &["config", "include.path", "../kept"]);
        fs::write(repo.join("kept"), "[user]\n\tname = x\n").unwrap();
        fs::create_dir_all(repo.join(".husky")).unwrap();
        git(&repo, &["config", "core.hookspath", ".husky"]);
        fs::create_dir_all(repo.join("sub")).unwrap();
        let shapes = [repo.clone(), repo.join("sub"), repo.join(".git"), r.root.join("wt"), repo.join("dep"), r.root.join("sep"), r.root.join("bare.git"), r.root.join("bare-wt")];
        for dir in shapes {
            for word in ["status", "diff", "fetch", "log"] {
                assert_eq!(r.says(&dir, word), None, "{dir:?} {word}");
            }
            // git itself runs with the settings and the variables the guard adds
            let run = |args: &[&str]| r.auto(&dir, args).unwrap().env("GIT_CONFIG_GLOBAL", "/dev/null").output().unwrap();
            let out = run(&["rev-parse", "--git-dir"]);
            assert!(out.status.success(), "{dir:?}: {}", String::from_utf8_lossy(&out.stderr));
            if !dir.ends_with(".git") && !dir.ends_with("bare.git") {
                let out = run(&["status", "--porcelain"]);
                assert!(out.status.success(), "{dir:?}: {}", String::from_utf8_lossy(&out.stderr));
            }
        }
    }

    #[test]
    fn a_setting_read_once_starts_no_git_again_until_its_content_changes() {
        let r = rig("kept");
        let repo = r.repo("repo");
        let listed = || r.guard.listed.load(Ordering::SeqCst);
        assert_eq!(r.says(&repo, "status"), None);
        let once = listed();
        assert_eq!((r.says(&repo, "status"), listed()), (None, once));
        // the same size and time, another content
        let config = repo.join(".git/config");
        let (text, time) = (fs::read_to_string(&config).unwrap(), fs::metadata(&config).unwrap().modified().unwrap());
        let other = text.replace("filemode", "filemodE").replace("logallrefupdates", "logallrefupdatez");
        assert_ne!(text, other);
        fs::write(&config, other).unwrap();
        fs::File::options().write(true).open(&config).unwrap().set_modified(time).unwrap();
        assert!(r.says(&repo, "status").is_some() && listed() == once + 1);
    }

    #[test]
    fn what_cannot_be_read_as_a_setting_file_is_refused() {
        let r = rig("unread");
        for (name, content) in [("broken", b"[".to_vec()), ("bytes", b"[user]\n\tname = \xff\n".to_vec()), ("large", vec![b'#'; (FILE_MAX + 1) as usize])] {
            let repo = r.repo(name);
            fs::write(repo.join(".git/config"), content).unwrap();
            let why = r.says(&repo, "status").expect(name);
            assert!(why.contains("config"), "{name}: {why}");
            // that a content cannot be parsed is kept too: git is not asked for it again
            let asked = r.guard.listed.load(Ordering::SeqCst);
            assert_eq!((r.says(&repo, "status"), r.guard.listed.load(Ordering::SeqCst)), (Some(why), asked), "{name}");
        }
        let repo = r.repo("folder");
        git(&repo, &["config", "include.path", "."]);
        assert!(r.says(&repo, "status").is_some());
        let repo = r.repo("form");
        git(&repo, &["config", "include.path", "~someone/x"]);
        assert!(r.says(&repo, "status").is_some());
    }

    #[test]
    fn the_worktree_a_config_names_must_be_the_folder_the_repo_was_found_in() {
        let r = rig("worktree");
        let repo = r.repo("repo");
        git(&repo, &["config", "core.worktree", ".."]);
        assert_eq!(r.says(&repo, "status"), None);
        fs::create_dir_all(r.root.join("other")).unwrap();
        git(&repo, &["config", "core.worktree", "../../other"]);
        for who in [Who::Auto, Who::Press] {
            assert!(r.guard.at(&repo, &["status"], who).is_err(), "{who:?}");
        }
    }

    #[test]
    fn the_same_settings_are_judged_for_the_folder_at_hand() {
        let r = rig("folder");
        let (one, two) = (r.repo("one"), r.repo("two"));
        for repo in [&one, &two] {
            git(repo, &["config", "include.path", "inc"]);
        }
        fs::write(one.join(".git/inc"), "[user]\n\tname = x\n").unwrap();
        fs::write(two.join(".git/inc"), "[filter \"x\"]\n\tclean = x\n").unwrap();
        for (repo, refused) in [(&one, false), (&two, true), (&one, false)] {
            assert_eq!(r.says(repo, "status").is_some(), refused, "{repo:?}");
        }
    }

    #[test]
    fn a_folder_no_ceiling_can_name_is_refused_where_a_repo_lies_above() {
        let r = rig("ceiling");
        let sep = if cfg!(windows) { ';' } else { ':' };
        fs::create_dir_all(r.root.join(format!("a{sep}b"))).unwrap();
        let repo = r.repo(&format!("a{sep}b/repo"));
        let cmd = r.auto(&repo, &["status"]).expect("nothing above to walk to");
        assert!(cmd.get_envs().any(|(k, v)| k == "GIT_CEILING_DIRECTORIES" && v.is_none()));
        git(&r.root, &["init", "-q"]);
        for who in [Who::Auto, Who::Press] {
            let why = r.guard.at(&repo, &["status"], who).expect_err("refused").text;
            assert!(why.contains(&format!("a{sep}b")), "{why}");
        }
    }

    #[test]
    fn a_partial_clone_with_a_key_that_reads_files_does_not_fetch_by_itself_either() {
        let r = rig("partial-hook");
        let repo = r.repo("repo");
        git(&repo, &["config", "core.repositoryformatversion", "1"]);
        git(&repo, &["config", "extensions.partialclone", "origin"]);
        git(&repo, &["config", "hook.x.command", "x"]);
        for word in ["log", "show", "rev-list", "ls-files"] {
            assert!(held_back(&r.auto(&repo, &[word]).unwrap()), "{word}");
        }
        assert!(r.guard.missing(&repo).is_some_and(|w| w.contains("hook.x.command")));
    }

    #[test]
    fn what_writes_files_by_itself_waits_for_the_keys_that_bear_on_it() {
        let r = rig("writes");
        let repo = r.repo("repo");
        let held = |g: &Guard, args: &[&str]| g.at(&repo, args, Who::Auto).err().map(|no| no.text);
        let (add, merge): (&[&str], &[&str]) = (&["worktree", "add", "x"], &["merge", "--ff-only"]);
        for (key, value) in [("core.protectntfs", "false"), ("core.protecthfs", "false"), ("checkout.workers", "2"), ("checkout.thresholdforparallelism", "1")] {
            git(&repo, &["config", key, value]);
            for args in [add, merge, &["pull"], &["switch", "x"], &["checkout", "x"], &["reset", "--hard"]] {
                assert!(held(&r.guard, args).is_some_and(|w| w.contains(key)), "{key} {args:?}");
                assert!(r.guard.at(&repo, args, Who::Press).is_ok(), "{key} {args:?}: a press runs");
            }
            for args in [&["status"][..], &["diff"], &["worktree", "list"], &["branch", "-m", "a", "b"]] {
                assert_eq!(held(&r.guard, args), None, "{key} {args:?}");
            }
            git(&repo, &["config", "--unset", key]);
        }
        // a key a fetch runs: a new worktree is made by itself only where no LFS could download with it
        git(&repo, &["config", "core.sshcommand", "x"]);
        assert_eq!(held(&r.guard, add), None, "no LFS anywhere");
        fs::write(r.root.join("home/.gitconfig"), "[filter \"lfs\"]\n\tprocess = git-lfs filter-process\n").unwrap();
        assert!(held(&r.guard, add).is_some_and(|w| w.contains("core.sshcommand")), "the owner's LFS");
        fs::write(r.root.join("home/.gitconfig"), "[broken").unwrap();
        assert!(held(&r.guard, add).is_some(), "git does not say");
        // an include with a condition is weighed by git in the repo: two identities keep their automatic worktrees
        let above = r.root.to_string_lossy().replace('\\', "/");
        let owner = |condition: &str| fs::write(r.root.join("home/.gitconfig"), format!("[includeIf \"{condition}\"]\n\tpath = more\n")).unwrap();
        fs::write(r.root.join("home/more"), "[filter \"lfs\"]\n\tprocess = git-lfs filter-process\n").unwrap();
        for (condition, waits) in [(format!("gitdir:{above}/"), true), (format!("gitdir:{above}/elsewhere/"), false), ("onbranch:other".into(), true), ("gitdir:**/worktrees/**".into(), true)] {
            owner(&condition);
            assert_eq!(held(&r.guard, add).is_some(), waits, "{condition}");
        }
        fs::write(r.root.join("home/more"), "[user]\n\tname = other\n").unwrap();
        owner(&format!("gitdir:{above}/"));
        assert_eq!(held(&r.guard, add), None, "an identity of its own, with no LFS");
        fs::remove_file(r.root.join("home/.gitconfig")).unwrap();
        assert_eq!(held(&r.guard, add), None, "asked each time");
        git(&repo, &["config", "filter.lfs.required", "true"]);
        assert!(held(&r.guard, add).is_some(), "the repo's LFS");
        git(&repo, &["config", "--unset", "core.sshcommand"]);
        assert_eq!(held(&r.guard, add), None, "LFS alone");
    }

    #[test]
    fn only_a_folder_above_the_repo_and_the_remote_say_the_same_for_a_new_worktree() {
        for same in ["gitdir:~/work/", "gitdir:/a/b/**", "gitdir/i:C:/Work/", "gitdir:**/company/", "gitdir:~/.github-work/", "hasconfig:remote.*.url:https://h/**"] {
            assert!(same_for_a_new_worktree(same), "{same}");
        }
        for other in ["onbranch:main", "gitdir:~/work/repo/.git", "gitdir:/a/repo/.git/", "gitdir:/a/bare.git/", "gitdir:**/worktrees/**", "gitdir:/a/bare/worktrees/", "gitdir:/a/*/*/", "gitdir:work", "something-new:x"] {
            assert!(!same_for_a_new_worktree(other), "{other}");
        }
    }

    #[test]
    fn a_broken_git_entry_in_the_empty_folder_stops_no_pressed_command() {
        let r = rig("stray-git");
        let repo = r.repo("repo");
        let empty = r.root.join("data").join(NO_HOOKS);
        fs::create_dir_all(&empty).unwrap();
        fs::write(empty.join(".git"), "x").unwrap();
        assert!(r.guard.at(&repo, &["status"], Who::Press).is_ok());
        // the questions asked of git itself
        assert!(r.guard.gits("sendemail") && !r.guard.gits("gitflow"));
        // a timer's command takes its hooks from that folder: it waits, and the sentence names the entry
        assert!(r.says(&repo, "status").is_some_and(|w| w.contains(".git")));
    }

    #[test]
    fn a_share_passes_when_a_repo_the_owner_opened_lies_on_it() {
        let r = rig("shares");
        let strict = Guard::new(r.root.join("data"), true).at_home(r.root.join("home"));
        let repo = r.repo("repo");
        git(&repo, &["config", "include.path", "//h.invalid/s/x"]);
        let why = strict.at(&repo, &["status"], Who::Press).expect_err("refused").text;
        assert!(why.contains(r"\\h.invalid\s"), "{why}");
        let state = r.root.join("data/state.json");
        for (recent, passes) in [(r#"["/a/local/repo","//h.invalid/other/repo"]"#, false), (r#"["\\\\H.invalid\\S\\repo"]"#, true), ("x", false)] {
            fs::create_dir_all(state.parent().unwrap()).unwrap();
            fs::write(&state, format!(r#"{{"recentRepos":{recent}}}"#)).unwrap();
            // an include that names a share is followed on no system, so what passes is asked of the judge of shares itself
            assert_eq!(strict.near(&repo, "//h.invalid/s/x", &repo).is_ok(), passes, "{recent}");
        }
    }

    #[test]
    fn a_path_of_this_machine_passes_where_another_machine_is_refused() {
        let r = rig("net");
        let strict = Guard::new(r.root.join("data"), true).at_home(r.root.join("home"));
        let repo = r.repo("repo");
        git(&repo, &["worktree", "add", "-q", "-b", "w", "../wt"]);
        assert!(strict.at(&r.root.join("wt"), &["status"], Who::Auto).is_ok());
        // a path on another machine is refused by its text, for a press too
        git(&repo, &["config", "include.path", "//h.invalid/s/x"]);
        let why = strict.at(&repo, &["status"], Who::Press).expect_err("refused").text;
        assert!(why.contains("config"), "{why}");
    }

    /// A link to a folder; on Windows a junction, which takes no right.
    fn linked(link: &Path, to: &Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(to, link).unwrap();
        #[cfg(windows)]
        assert!(Command::new("cmd").args(["/C", "mklink", "/J"]).arg(link).arg(to).output().unwrap().status.success());
    }

    /// Writes many includes, from a fixed seed, in a repo with links on the way, and asks git which file it read for each one the check
    /// follows. Returns how many were taken; how many of those start at a root, start with `../`, go through a link, stand in a file
    /// behind a link, and led git to a file; and those where git read another file than the one the check names.
    fn disagreements() -> (usize, [usize; 5], Vec<String>) {
        let r = rig("generated");
        let repo = r.repo("repo");
        let (inside, home) = (repo.join(".git"), r.root.join("home"));
        for (base, label) in [(&inside, "git"), (&repo, "top"), (&home, "home")] {
            for at in ["", "d", "d/e", "~", "%x"] {
                fs::create_dir_all(base.join(at)).unwrap();
                fs::write(base.join(at).join("f"), format!("[x]\n\tid = \"{label}/{at}\"\n")).unwrap();
            }
        }
        linked(&inside.join("lnk"), &inside.join("d").join("e"));
        linked(&inside.join("up"), &repo);
        let config = fs::read_to_string(inside.join("config")).unwrap();
        let abs = format!("{}/", inside.to_string_lossy().replace('\\', "/"));
        let names = ["d", "e", "f", "lnk", "up", "..", ".", "", "~", "%x", ":y", "repo", "f ", "f."];
        let starts = ["", "../", "../../", "/", "//", "~/", "./", &abs];
        // xorshift: the same cases on every run and on every system
        let mut seed = 0x1ce_4e11_u64;
        let mut pick = |n: usize| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed % n as u64) as usize
        };
        let (mut taken, mut kinds, mut seen, mut wrong) = (0, [0; 5], HashSet::new(), vec![]);
        for _ in 0..40_000 {
            if taken == 300 {
                break;
            }
            let mut value = starts[pick(starts.len())].to_owned();
            for _ in 0..pick(3) {
                value.push_str(names[pick(names.len())]);
                value.push('/');
            }
            value.push_str(if pick(3) == 0 { names[pick(names.len())] } else { "f" });
            // some stand in a file that is itself reached through a link
            let behind = pick(4) == 0;
            if !seen.insert((behind, value.clone())) {
                continue;
            }
            let from = if behind { inside.join("lnk").join("inc") } else { inside.join("config") };
            let Some(path) = r.guard.include(&repo, &from, &value).ok().flatten() else { continue };
            taken += 1;
            let include = format!("[include]\n\tpath = \"{value}\"\n");
            let top = if behind { "[include]\n\tpath = lnk/inc\n" } else { &include };
            fs::write(inside.join("config"), format!("{config}{top}")).unwrap();
            if behind {
                fs::write(&from, &include).unwrap();
            }
            let out = Command::new("git").current_dir(&repo).env("HOME", &home).env("USERPROFILE", &home).env("GIT_CONFIG_NOSYSTEM", "1").args(["config", "--local", "--includes", "--get-all", "x.id"]).output().unwrap();
            let git = out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_owned());
            let ours = fs::read_to_string(&path).ok().and_then(|text| text.split('"').nth(1).map(str::to_owned));
            for (n, is) in [value.starts_with(&abs), value.starts_with("../"), value.contains("lnk/") || value.contains("up/"), behind, git.is_some()].into_iter().enumerate() {
                kinds[n] += usize::from(is);
            }
            if ours != git {
                wrong.push(format!("{value:?} behind a link {behind}: the check reads {ours:?}, git {git:?}"));
            }
        }
        (taken, kinds, wrong)
    }

    #[test]
    fn an_include_that_is_followed_is_the_file_git_reads() {
        let (taken, kinds, wrong) = disagreements();
        assert_eq!((taken, wrong), (300, vec![]));
        assert!(kinds.iter().all(|n| *n >= 10), "each kind is in the cases: {kinds:?}");
    }

    #[test]
    fn an_include_of_another_shape_leaves_the_buttons_and_stops_the_timers() {
        let r = rig("another-shape");
        fs::write(r.root.join("home/work.gitconfig"), "[user]\n\tname = w\n").unwrap();
        for (n, value) in ["~/work.gitconfig", "a/./b"].into_iter().enumerate() {
            let repo = r.repo(&format!("r{n}"));
            git(&repo, &["config", "filter.lfs.clean", "git-lfs clean -- %f"]);
            git(&repo, &["config", "include.path", value]);
            for word in ["status", "diff", "fetch"] {
                assert!(r.says(&repo, word).is_some_and(|why| why.contains("include.path")), "{value}: {word}");
                assert!(r.guard.at(&repo, &[word], Who::Press).is_ok(), "{value}: {word} pressed");
            }
            assert!(r.guard.poll(&repo, &["status"]).1.is_some_and(|why| why.contains("include.path")), "{value}");
            assert!(held_back(&r.auto(&repo, &["log"]).unwrap()), "{value}: what is not known may make a partial clone");
        }
        // one that is followed is judged by what the file holds
        let repo = r.repo("followed");
        fs::write(repo.join("team"), "[user]\n\tname = t\n").unwrap();
        git(&repo, &["config", "include.path", "../team"]);
        assert_eq!(r.says(&repo, "status"), None);
        fs::write(repo.join("team"), "[filter \"x\"]\n\tclean = x\n").unwrap();
        assert!(r.says(&repo, "status").is_some_and(|why| why.contains("filter.x.clean")));
    }

    #[test]
    fn where_a_path_can_name_another_machine_an_include_not_followed_stops_a_press_too() {
        let r = rig("unread-strict");
        let repo = r.repo("repo");
        fs::write(repo.join(".git/y"), "[include]\n\tpath = //h.invalid/s/x\n").unwrap();
        git(&repo, &["config", "include.path", "./y"]);
        let strict = Guard::new(r.root.join("data"), true).at_home(r.root.join("home"));
        for word in ["log", "rev-parse"] {
            assert!(strict.at(&repo, &[word], Who::Press).is_err_and(|no| no.text.contains("C:/Users/")), "{word}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_dot_git_that_is_a_link_counts_two_dots_from_where_it_leads() {
        let r = rig("dot-link");
        let repo = r.repo("repo");
        fs::create_dir_all(r.root.join("store")).unwrap();
        fs::rename(repo.join(".git"), r.root.join("store/g")).unwrap();
        linked(&repo.join(".git"), &r.root.join("store/g"));
        git(&repo, &["config", "core.worktree", "../../repo"]);
        git(&repo, &["config", "include.path", "../kept"]);
        assert_eq!(r.says(&repo, "status"), None);
        // any other link on the way to the file that holds the `..` keeps it refused
        let store = r.root.join("store");
        fs::write(store.join("g/more"), "[include]\n\tpath = ../kept\n").unwrap();
        linked(&store.join("g/l"), &store);
        git(&repo, &["config", "include.path", "l/g/more"]);
        assert!(r.says(&repo, "status").is_some_and(|why| why.contains("include.path")));
    }

    #[test]
    fn a_pointer_of_another_shape_is_not_followed() {
        let r = rig("pointer");
        let repo = r.repo("commondir");
        fs::write(repo.join(".git/commondir"), "./x\n").unwrap();
        assert!(r.says(&repo, "log").is_some_and(|why| why.contains("commondir")));
        let repo = r.repo("gitdir");
        fs::rename(repo.join(".git"), repo.join("g")).unwrap();
        fs::write(repo.join(".git"), "gitdir: ./g\n").unwrap();
        assert!(r.says(&repo, "log").is_some_and(|why| why.contains(".git")));
        fs::write(repo.join(".git"), "gitdir: g\n").unwrap();
        assert_eq!(r.says(&repo, "log"), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_to_a_volume_of_this_computer_is_no_other_machine() {
        let r = rig("volume");
        let repo = r.repo("repo");
        linked(&repo.join(".git/lnk"), Path::new(r"\\?\Volume{0}\d"));
        git(&repo, &["config", "include.path", "lnk/x"]);
        let strict = Guard::new(r.root.join("data"), true).at_home(r.root.join("home"));
        assert!(strict.at(&repo, &["status"], Who::Auto).is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn what_cannot_be_looked_at_is_not_taken_for_missing() {
        use std::os::unix::fs::PermissionsExt;
        let r = rig("unseen");
        let repo = r.repo("closed");
        let closed = repo.join("closed");
        fs::create_dir_all(&closed).unwrap();
        git(&repo, &["config", "include.path", "../closed/x"]);
        let allow = |mode| fs::set_permissions(&closed, fs::Permissions::from_mode(mode)).unwrap();
        allow(0o000);
        let why = r.says(&repo, "status");
        allow(0o755);
        // root looks into it all the same
        // SAFETY: a plain question about this process
        if unsafe { libc::geteuid() } != 0 {
            assert!(why.is_some_and(|why| why.contains("closed")));
        }
    }
}
