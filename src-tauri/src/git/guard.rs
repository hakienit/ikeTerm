//! What git may start and open in a folder of the owner (IKE-399). The git folder is found and its settings are read before git is started:
//! what nobody pressed (a poll, a timer, a rule) starts no program the folder's settings name. On Windows the check opens nothing on a
//! machine the folder does not lie on.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};

use sha2::{Digest, Sha256};

use crate::git::hardened::{self, absent, canonical, is_local_path, line, listed_submodules, object_lists, plain_path, read_regular, redact, walk, ALLOWED, INDEX_CAP, NO_HOOKS, READ_SECS};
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
const KEPT: usize = 4096;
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
    /// The first remote with an address of a folder or of a share: its key and its name. It holds a timer's push and what a partial
    /// clone misses. Where machines are judged only.
    far: Option<(String, String)>,
    /// Something in the repo has the name of a remote. Where machines are judged only.
    beside: bool,
    /// The remote a fetch with none named takes, where its address is a folder or a share.
    folder_remote: Option<String>,
    /// The remotes a partial clone takes what it misses from.
    promisors: Vec<String>,
}

impl Seen {
    fn no_fetch(&self) -> Option<String> {
        self.fetch.as_deref().filter(|_| self.has_remote).map(fetching).or_else(|| self.folder_remote.as_deref().map(distant))
    }

    /// The key that keeps a timer from fetching here.
    fn fetch_key(&self) -> Option<&str> {
        self.fetch.as_deref().or(self.far.as_ref().map(|(key, _)| key.as_str())).or(self.beside.then_some(BESIDE))
    }

    /// What a partial clone misses is not downloaded by `cmd` where a fetch or a read of the files would start something: a git that
    /// knows the first variable does not try, and any git is left without a way to reach a remote.
    fn hold_back(&self, cmd: &mut Command) {
        if self.unread || self.partial && (self.fetch_key().is_some() || self.filter.is_some()) {
            cmd.env("GIT_NO_LAZY_FETCH", "1").env("GIT_ALLOW_PROTOCOL", NO_TRANSPORT);
        }
    }
}

/// The one transport `GIT_ALLOW_PROTOCOL` then lists, a name nothing answers to (`none` would be the helper `git-remote-none`).
const NO_TRANSPORT: &str = "iketerm-allows-no-transport";

/// The check, with what it keeps.
pub(crate) struct Guard {
    /// The host's data folder: git is asked things from its empty folder, and a timed command's `core.hooksPath` names a file in it.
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
    /// The submodules an index names, by the index file as it was listed; `None` for an index that gives no paths of the worktree.
    indexes: Mutex<HashMap<PathBuf, (Stamp, Subs)>>,
    /// The filter drivers of a folder, and when git was asked for them.
    drivers: Mutex<HashMap<PathBuf, (Instant, Vec<String>)>>,
    #[cfg(test)]
    listed: std::sync::atomic::AtomicUsize,
    #[cfg(test)]
    indexed: std::sync::atomic::AtomicUsize,
    /// The home variables of a test's git.
    #[cfg(test)]
    env: Vec<(&'static str, String)>,
    /// A test's repo belongs to somebody else.
    #[cfg(test)]
    other_owner: std::sync::atomic::AtomicBool,
}

/// The size, the time and the checksum at the end of an index.
type Stamp = (u64, Option<SystemTime>, Vec<u8>);
type Subs = Option<Arc<Vec<String>>>;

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

/// `at` of a command nobody pressed that writes files and runs no LFS filter for them: for one that has looked at what it writes.
pub(crate) fn at_unfiltered(dir: &Path, args: &[&str]) -> Result<Command, No> {
    guard()?.checked(dir, args, Who::Auto, Some(false))
}

/// The filter drivers git's config names in `dir`.
pub(crate) fn drivers(dir: &Path) -> Result<Vec<String>, No> {
    guard()?.drivers(dir)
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

/// Why no program that runs git may start in `dir`: what git would open there lies on another machine, or cannot be checked. Decides on
/// Windows only, and reads nothing elsewhere.
pub(crate) fn network(dir: &Path) -> Option<String> {
    match guard() {
        Ok(g) => g.network(dir),
        Err(no) => Some(no.text),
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

/// The git folder the worktrees of the repo of `dir` share, by file reads only.
pub(crate) fn common_dir(dir: &Path) -> Option<PathBuf> {
    Some(real(&guard().ok()?.search(&real(dir)).ok()?.common))
}

/// The main worktree of the repo of `dir` (where its common git folder sits), by file reads only.
#[cfg(feature = "gui")]
pub(crate) fn main_worktree(dir: &Path) -> Option<PathBuf> {
    let g = guard().ok()?;
    let common = real(&g.search(&real(dir)).ok()?.common);
    Some(g.search(common.parent()?).ok()?.top)
}

/// Folders of tests whose clones have a folder for a remote.
#[cfg(test)]
static LOCAL_REMOTES: std::sync::Mutex<Vec<PathBuf>> = std::sync::Mutex::new(Vec::new());

/// For such a test, on a system where a timer's fetch is judged: under `base` it is not.
#[cfg(test)]
pub(crate) fn local_remotes(base: &Path) {
    let base = std::fs::canonicalize(base).unwrap_or_else(|_| base.to_path_buf());
    LOCAL_REMOTES.lock().unwrap_or_else(|e| e.into_inner()).push(base);
}

#[cfg(test)]
fn has_local_remotes(top: &Path) -> bool {
    let top = std::fs::canonicalize(top).unwrap_or_else(|_| top.to_path_buf());
    LOCAL_REMOTES.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|base| top.starts_with(base))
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
pub(super) fn shown(s: &str) -> String {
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
        format!("ikeTerm không chạy git ở đây: một include trong {file} phải ghi đường dẫn đầy đủ (như C:/Users/…) hoặc đi từ thư mục của file đó; ~/… chỉ dùng được khi thư mục home là một đường dẫn đầy đủ trên một ổ đĩa (như C:/Users/…)."),
        format!("ikeTerm does not run git here: an include in {file} has to be written in full (like C:/Users/…) or from that file's folder; ~/… passes only where the home folder is a full path on a drive (like C:/Users/…)."),
    ))
}

/// A value git opens as a file, written in a way that is not read here.
fn unwritten(file: &Path, key: &str) -> No {
    let home = match takes_home(key) {
        true => ("; ~/… chỉ dùng được khi thư mục home là một đường dẫn đầy đủ trên một ổ đĩa (như C:/Users/…)", "; ~/… passes only where the home folder is a full path on a drive (like C:/Users/…)"),
        false => (", không dùng ~", ", not from ~"),
    };
    let (file, key) = (shown(&file.to_string_lossy()), shown(key));
    refused(tr(
        format!("ikeTerm không chạy git ở đây: {key} trong {file} phải ghi đường dẫn đầy đủ (như C:/Users/…) hoặc đi từ thư mục của repo{}.", home.0),
        format!("ikeTerm does not run git here: {key} in {file} has to be written in full (like C:/Users/…) or from the repo's folder{}.", home.1),
    ))
}

/// Whether git counts a `~/` of `key` from the home folder.
fn takes_home(key: &str) -> bool {
    !matches!(key, "lfs.storage" | "extensions.refstorage")
}

/// The home git counts `~/` from on Windows, as `X:/…`, when its variables give one reading: `HOME`, or else `USERPROFILE` where
/// `HOMEDRIVE` and `HOMEPATH` say nothing else.
fn git_home(var: impl Fn(&str) -> Option<String>) -> Option<String> {
    let clean = |path: String| {
        let path = path.replace('\\', "/");
        path.strip_suffix('/').map(str::to_owned).unwrap_or(path)
    };
    let home = match var("HOME") {
        Some(home) => clean(home),
        None => {
            let profile = clean(var("USERPROFILE")?);
            match (var("HOMEDRIVE"), var("HOMEPATH")) {
                (None, None) => {}
                (Some(drive), Some(path)) if clean(format!("{drive}{path}")).eq_ignore_ascii_case(&profile) => {}
                _ => return None,
            }
            profile
        }
    };
    let start = home.as_bytes();
    (start.get(1..3) == Some(b":/") && start[0].is_ascii_alphabetic() && home[3..].split('/').all(|name| hardened::shape(name, false, true))).then_some(home)
}

/// Whether `value` of `user.signingkey` can be the name of a file with no folder: not a key itself, and of signs a file may have.
fn bare_name(value: &str) -> bool {
    value.len() < 256 && !value.starts_with("ssh-") && !value.chars().any(|c| c.is_control() || r#"/\:<>"|?*"#.contains(c))
}

/// The entries of a folder, none when there is no such folder; one that cannot be listed cannot be checked.
fn entries(folder: &Path) -> Result<Vec<std::fs::DirEntry>, No> {
    match std::fs::read_dir(folder) {
        Ok(all) => all.collect::<Result<_, _>>().map_err(|_| unchecked(folder)),
        Err(e) if absent(&e) => Ok(vec![]),
        Err(_) => Err(unchecked(folder)),
    }
}

/// git would not list the files of a repo, and says why.
fn unlisted(reason: &str, remedy: Option<&str>) -> No {
    let mut reason = shown(reason);
    if let Some(remedy) = remedy {
        reason = format!("{reason}; {}", shown(remedy));
    }
    refused(tr(
        format!("ikeTerm không chạy git ở đây vì git không đọc được danh sách file: {reason}"),
        format!("ikeTerm does not run git here, git does not list the files: {reason}"),
    ))
}

/// The last bytes of an index: the checksum git ends it with.
fn tail(p: &Path) -> std::io::Result<Vec<u8>> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(p)?;
    let len = file.metadata()?.len();
    file.seek(SeekFrom::Start(len.saturating_sub(32)))?;
    let mut end = vec![];
    file.take(32).read_to_end(&mut end)?;
    Ok(end)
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
    if key == BESIDE {
        return tr(
            "ikeTerm không tự ghi file vào repo này: trong repo có file hoặc thư mục trùng tên một remote. Bấm nút tương ứng trong ikeTerm, hoặc dùng git trong terminal.",
            "ikeTerm does not write files in this repo by itself: something in the repo has the name of a remote. Press the button for it in ikeTerm, or use git in a terminal.",
        );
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

/// Whether `text` is a plain path with one `/` before its first name.
fn from_a_root(text: &str) -> bool {
    text.strip_prefix('/').is_some_and(|rest| !rest.starts_with(['/']) && !rest.starts_with("..") && !rest.contains(':') && hardened::shape(rest, true, true))
}

fn distant(name: &str) -> String {
    let name = shown(name);
    tr(
        format!("ikeTerm không tự fetch repo này: remote {name} không có địa chỉ https, ssh hoặc git. Các nút Fetch, Pull và Push vẫn dùng được."),
        format!("ikeTerm does not fetch this repo by itself: the remote {name} has no https, ssh or git address. The Fetch, Pull and Push buttons still work."),
    )
}

/// The name of the remote whose address `key` holds, or the key itself for an address that has none. An address does not keep git out of
/// the folder: only a command that goes to the remote opens it.
fn address(key: &str) -> Option<&str> {
    let (section, rest) = key.split_once('.')?;
    let (sub, var) = rest.rsplit_once('.').unwrap_or(("", rest));
    match (section, var) {
        ("remote", "url" | "pushurl") if !sub.is_empty() => Some(sub),
        ("remote", "pushdefault") | ("branch", "remote" | "pushremote") | ("lfs", "url" | "pushurl") | ("submodule", "url") | ("url", "insteadof" | "pushinsteadof") => Some(key),
        _ => None,
    }
}

/// What git takes off a value before it reads the rest as a path.
fn bare<'a>(key: &str, value: &'a str) -> &'a str {
    let value = value.strip_prefix(":(optional)").unwrap_or(value);
    let value = value.strip_prefix("%(prefix)/").unwrap_or(value);
    match key {
        "extensions.refstorage" => value.strip_prefix("files://").or_else(|| value.strip_prefix("reftable://")).unwrap_or(value),
        _ => value,
    }
}

/// Whether git opens the value of `key` as a file or a folder.
fn opened_as_file(key: &str) -> bool {
    matches!(
        key,
        "core.excludesfile" | "core.attributesfile" | "core.hookspath" | "core.fsmonitor" | "diff.orderfile" | "blame.ignorerevsfile" | "mailmap.file" | "commit.template" | "init.templatedir"
            | "gpg.ssh.allowedsignersfile" | "gpg.ssh.revocationfile" | "user.signingkey" | "lfs.storage" | "extensions.refstorage" | "fsck.skiplist" | "fetch.fsck.skiplist" | "receive.fsck.skiplist"
    ) || key.starts_with("http.") && ["sslcert", "sslkey", "sslcainfo", "sslcapath", "cookiefile", "pinnedpubkey"].iter().any(|var| key.ends_with(var))
}

/// Whether `value` of a key `opened_as_file` takes is a path: some of them also take a word that names no file.
fn names_a_path(key: &str, value: &str) -> bool {
    match key {
        "extensions.refstorage" => !matches!(value, "files" | "reftable"),
        // a key's id, or the key itself
        "user.signingkey" => value.contains(['/', '\\']) && !value.starts_with("key::") && !value.starts_with("ssh-"),
        _ => !(key.ends_with("pinnedpubkey") && value.starts_with("sha256//")),
    }
}

/// Whether git takes an address as a folder of this computer: `file://`, or a path (no `scheme://`, and no `:` before the first separator
/// but that of a drive).
fn a_folder(address: &str) -> bool {
    address.starts_with("file://") || !address.contains("://") && address.find(':').is_none_or(|colon| colon == 1 || address[..colon].contains(['/', '\\']))
}

/// The path on another machine a remote's address stands for, when it is one: a server's own protocol names no path git opens.
fn far_path(address: &str) -> Option<String> {
    let Some(rest) = address.strip_prefix("file://") else {
        return (!address.contains("://") && !is_local_path(address)).then(|| address.to_owned());
    };
    let rest = rest.strip_prefix("localhost").filter(|r| r.starts_with('/')).unwrap_or(rest);
    if rest.starts_with(['/', '\\']) || rest.as_bytes().get(1) == Some(&b':') {
        (!is_local_path(rest)).then(|| rest.to_owned())
    } else {
        Some(format!("//{rest}"))
    }
}

/// Whether a command may open where the other worktrees lie: all but those that never do.
fn reads_others(args: &[&str]) -> bool {
    let Some(i) = word(args) else { return true };
    match args[i] {
        // and what a compare of the files asks besides
        "status" | "diff" | "add" | "diff-files" | "check-attr" | "cat-file" => false,
        // where the top of the folder is; a name given to `rev-parse` may be one of another worktree
        "rev-parse" => args[i + 1..] != ["--show-toplevel"],
        "log" => args.iter().any(|a| matches!(*a, "--all" | "--reflog" | "--indexed-objects")),
        _ => true,
    }
}

/// The words that write files of the folder.
pub(super) const WRITES: [&str; 7] = ["merge", "pull", "checkout", "switch", "reset", "restore", "rebase"];

/// In place of a key: something in the repo has the name of a remote.
const BESIDE: &str = "";

/// What a command nobody pressed gets besides, where machines are judged: no folder for a transport, and one remote at a time.
const BELT: [&str; 4] = ["-c", "protocol.file.allow=never", "-c", "fetch.all=false"];

/// What a command nobody pressed has in its environment: nothing that asks for a secret, and with `belted` no folder among the protocols
/// an owner's `GIT_ALLOW_PROTOCOL` allows.
fn timed_env(cmd: &mut Command, belted: bool) {
    cmd.env_remove("GIT_ASKPASS").env_remove("SSH_ASKPASS");
    if let Some(list) = std::env::var_os("GIT_ALLOW_PROTOCOL").filter(|_| belted) {
        cmd.env("GIT_ALLOW_PROTOCOL", without_file(&list.to_string_lossy()));
    }
}

fn without_file(list: &str) -> String {
    list.split(':').filter(|protocol| *protocol != "file").collect::<Vec<_>>().join(":")
}

/// Whether git takes `address` as one on the network that it speaks itself: one of its schemes, or `host:path`, the `:` before any `/`
/// and after more than the one sign of a drive.
fn network_address(address: &str) -> bool {
    if let Some((scheme, _)) = address.split_once("://") {
        return matches!(scheme, "https" | "http" | "ssh" | "git+ssh" | "ssh+git" | "git");
    }
    // brackets hold a host with colons of its own
    let from = match address.split_once('[') {
        Some((user, rest)) if !user.contains([':', '/', '\\']) => rest.find(']').map_or(0, |end| user.len() + 1 + end),
        _ => 0,
    };
    address[from..].find(':').is_some_and(|colon| {
        let (host, path) = (&address[..from + colon], &address[from + colon + 1..]);
        host.chars().count() > 1 && !host.contains(['/', '\\']) && !path.starts_with(':')
    })
}

/// Where the command word of `args` is: the first argument after git's own options.
pub(super) fn word(args: &[&str]) -> Option<usize> {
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
            indexes: Mutex::default(),
            drivers: Mutex::default(),
            #[cfg(test)]
            listed: Default::default(),
            #[cfg(test)]
            indexed: Default::default(),
            #[cfg(test)]
            env: vec![],
            #[cfg(test)]
            other_owner: Default::default(),
        }
    }

    #[cfg(test)]
    pub(crate) fn at_home(mut self, home: PathBuf) -> Guard {
        self.home = Some(home);
        self
    }

    pub(crate) fn at(&self, dir: &Path, args: &[&str], who: Who) -> Result<Command, No> {
        self.checked(dir, args, who, None)
    }

    fn checked(&self, dir: &Path, args: &[&str], who: Who, keep: Option<bool>) -> Result<Command, No> {
        let (files, remote) = reads(args);
        let seen = self.check(dir, !files && !remote, reads_others(args))?;
        self.build(dir, &seen, args, who, keep)
    }

    pub(crate) fn poll(&self, dir: &Path, args: &[&str]) -> (Result<Command, No>, Option<String>) {
        match self.check(dir, false, reads_others(args)) {
            Ok(seen) => (self.build(dir, &seen, args, Who::Auto, None), seen.no_fetch()),
            Err(no) => (Err(no), None),
        }
    }

    /// The command of `args` in a folder that was checked.
    fn build(&self, dir: &Path, seen: &Seen, args: &[&str], who: Who, keep: Option<bool>) -> Result<Command, No> {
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
            // a push is not among what is asked further down
            if let Some((_, name)) = seen.far.as_ref().filter(|_| word(args).is_some_and(|i| args[i] == "push")) {
                return Err(refused(distant(name)));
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
        let pin = if auto { timed_pin(&self.data).map_err(refused)? } else { vec![] };
        let fetches = word(args).is_some_and(|i| matches!(args[i], "fetch" | "pull" | "ls-remote" | "push"));
        let mut belted = false;
        if auto {
            all.extend(["-c", "fetch.recurseSubmodules=false"]);
            // the LFS filter is switched off, unless the command writes files (without it pointers would take their place), is
            // `worktree`, which makes the files of a new folder, or `config`, which says what is set. A call may say either by name
            if !keep.unwrap_or_else(|| word(args).is_some_and(|i| WRITES.contains(&args[i]) || matches!(args[i], "worktree" | "config"))) {
                all.extend(super::lfs::OFF);
            }
            let judged = self.net;
            // a test's clone has a folder for a remote, which the timers of the app's own code fetch from
            #[cfg(test)]
            let judged = judged && !has_local_remotes(&seen.repo.top);
            if judged {
                // the command goes to an address on the network, or to the repo itself
                let settings: Vec<&str> = pin.iter().map(String::as_str).chain(all.iter().copied()).chain(BELT).collect();
                belted = !(fetches && self.reaches(dir, seen, &settings, &rest)?);
                // not every remote at once, also where the repo itself is read
                all.extend(if belted { &BELT[..] } else { &BELT[2..] });
            }
            all.extend(pinned(&pin, &rest));
        } else {
            all.extend(rest);
        }
        let mut cmd = self.belted(dir, &seen.repo, &all)?;
        if auto {
            timed_env(&mut cmd, belted);
            // a command that fetches is not held back: where it may run, it downloads
            if !remote || !fetches && (seen.beside || seen.far.is_some()) {
                seen.hold_back(&mut cmd);
            }
        }
        Ok(cmd)
    }

    /// Whether the command of `args`, which may fetch, goes to the repo itself; refused where it goes anywhere but to an address on the
    /// network. git is asked what a name stands for as the command would ask it, with the same settings, and so is each remote a partial
    /// clone takes objects from.
    fn reaches(&self, dir: &Path, seen: &Seen, settings: &[&str], args: &[&str]) -> Result<bool, No> {
        let Some(i) = word(args) else { return Ok(false) };
        let after = &args[i + 1..];
        let name = match after.iter().position(|a| *a == "--") {
            Some(at) => after.get(at + 1),
            None => after.iter().find(|a| !a.starts_with('-')),
        }
        .copied();
        let ask = |name| self.address(dir, seen, settings, &args[..i], name);
        // `.` is the repo itself, named or as the branch has it: it has no address to judge. What a partial clone takes from is
        // judged as for any other name.
        let itself = matches!(name, Some(".") | None) && ask(name)?.as_deref() == Some(".");
        let held = |name: Option<&str>| refused(distant(name.unwrap_or("origin")));
        // more than one remote: the question answers for one
        if after.iter().any(|a| matches!(*a, "--all" | "--multiple")) {
            return Err(held(name));
        }
        let others = seen.promisors.iter().map(|p| Some(p.as_str())).filter(|p| *p != name);
        for name in (!itself).then_some(name).into_iter().chain(others) {
            let address = ask(name)?;
            // git names no remote to take: the fetch does nothing
            if address.is_none() && name.is_none() {
                continue;
            }
            if !address.as_deref().is_some_and(network_address) {
                // git answers a remote with no address by its name; an address is not shown
                return Err(held(name.or(seen.folder_remote.as_deref()).or(address.as_deref().filter(|a| !a.is_empty() && !a.contains(['/', '\\', ':', '@'])))));
            }
        }
        Ok(itself)
    }

    /// The address git takes for the remote `name`, or for the one it takes when none is named: `None` unless it says one line.
    fn address(&self, dir: &Path, seen: &Seen, settings: &[&str], globals: &[&str], name: Option<&str>) -> Result<Option<String>, No> {
        let mut args = [settings, globals, &["ls-remote", "--get-url"]].concat();
        if let Some(name) = name {
            args.extend(["--", name]);
        }
        let mut cmd = self.belted(dir, &seen.repo, &args)?;
        timed_env(&mut cmd, true);
        let out = crate::fetch::run_capped(cmd, None, LIMIT).map_err(|e| broken(&e))?;
        let line = out.stdout.trim_end_matches(['\r', '\n']);
        if out.code.is_some_and(|code| code != 0) && line.is_empty() {
            return Ok(None);
        }
        Ok(Some(if out.code == Some(0) && !line.contains(['\r', '\n']) { line.to_owned() } else { String::new() }))
    }

    /// git in `dir` of a checked repo, held to that repo: it takes no other bare repo and walks no higher.
    fn belted(&self, dir: &Path, repo: &Repo, args: &[&str]) -> Result<Command, No> {
        let mut all: Vec<&str> = vec![];
        if !repo.bare {
            all.extend(["-c", "safe.bareRepository=explicit"]);
        }
        all.extend(args);
        let mut cmd = crate::git::command(dir, &all);
        // of the whole repo, not only of the folder git is asked in
        // then the checked top: a bare repository has no `.git` it is found by
        let cleaned = cmd.get_envs().find(|(name, _)| *name == "PATH").and_then(|(_, value)| value);
        if let Some(path) = cleaned.and_then(|p| std::env::join_paths(hardened::path_without(p, &repo.top)).ok()) {
            cmd.env("PATH", path);
        }
        let separator = if cfg!(windows) { ';' } else { ':' };
        match repo.top.parent() {
            Some(above) if !above.to_string_lossy().contains(separator) => cmd.env("GIT_CEILING_DIRECTORIES", above),
            // no ceiling can be said: with anything above that git could take for a repo, it is not started. Naming the repo to it would
            // drop its own check of who owns the folder
            Some(above) if above.ancestors().any(|a| [".git", "HEAD"].iter().any(|n| !matches!(hardened::look(&a.join(n)), Ok(None)))) => return Err(uncapped(above, separator)),
            _ => cmd.env_remove("GIT_CEILING_DIRECTORIES"),
        };
        Ok(cmd)
    }

    /// The key that keeps a command nobody pressed from writing files here. `worktree add` also downloads where LFS is set up, the repo's
    /// or the owner's, with what a fetch of this repo would start.
    fn written(&self, dir: &Path, seen: &Seen, args: &[&str]) -> Option<String> {
        let i = word(args)?;
        let add = args[i] == "worktree" && args.get(i + 1) == Some(&"add");
        let writes = add || WRITES.contains(&args[i]);
        let held = seen.fetch_key();
        // a test's clone has a folder remote, which the app's own code adds worktrees beside
        #[cfg(test)]
        let held = if has_local_remotes(&seen.repo.top) { seen.fetch.as_deref() } else { held };
        seen.writes.clone().filter(|_| writes).or_else(|| held.map(str::to_owned).filter(|_| add && (seen.lfs || self.owner_lfs(dir, seen))))
    }

    /// Whether the owner's own config sets the LFS filter for a new worktree of this repo, asked at that moment. In the repo itself, which
    /// passed the check, so that git weighs the conditions of the owner's includes; reading config starts no program. An include whose
    /// condition may say another thing for the new worktree counts as one that sets it, and so does a git that does not say.
    fn owner_lfs(&self, dir: &Path, seen: &Seen) -> bool {
        // built as what nobody pressed is: it reads config and nothing else
        #[cfg_attr(not(test), allow(unused_mut))]
        let Ok(mut cmd) = self.build(dir, seen, &["config", "--name-only", "--get-regexp", r"^(filter\.lfs|includeif)\."], Who::Auto, None) else { return true };
        // a test has a home of its own, and no config of this machine
        #[cfg(test)]
        if let Some(home) = &self.home {
            cmd.env("HOME", home).env("GIT_CONFIG_NOSYSTEM", "1").env_remove("XDG_CONFIG_HOME");
        }
        let Ok(out) = crate::fetch::run_capped(cmd, None, LIMIT) else { return true };
        match out.code {
            // git's "no such key"
            Some(1) => false,
            Some(0) => out.stdout.lines().any(|key| key.strip_prefix("includeif.").and_then(|k| k.strip_suffix(".path")).is_none_or(|condition| !same_for_a_new_worktree(condition))),
            _ => true,
        }
    }

    /// The filter drivers git's config names in `dir`, asked once a minute. No answer: refused, as with any git that does not work.
    pub(crate) fn drivers(&self, dir: &Path) -> Result<Vec<String>, No> {
        let seen = self.check(dir, false, false)?;
        let asked = || self.drivers.lock().unwrap_or_else(|e| e.into_inner());
        // one answer for a folder, however its path is written: it may be named through a link
        let folder = std::fs::canonicalize(&seen.repo.top).unwrap_or_else(|_| seen.repo.top.clone());
        if let Some((at, names)) = asked().get(&folder)
            && at.elapsed() < Duration::from_secs(60)
        {
            return Ok(names.clone());
        }
        #[cfg_attr(not(test), allow(unused_mut))]
        let mut cmd = self.build(dir, &seen, &["config", "-z", "--name-only", "--get-regexp", r"^filter\..*\."], Who::Auto, None)?;
        #[cfg(test)]
        if let Some(home) = &self.home {
            cmd.env("HOME", home).env("GIT_CONFIG_NOSYSTEM", "1").env_remove("XDG_CONFIG_HOME");
        }
        let out = crate::fetch::run_capped(cmd, None, LIMIT).map_err(|e| broken(&e))?;
        let mut names: Vec<String> = vec![];
        match out.code {
            // git's "no such key"
            Some(1) => {}
            Some(0) if out.stdout.len() < crate::fetch::MAX_OUTPUT => {
                for key in out.stdout.split_terminator('\0') {
                    let Some((name, _)) = key.strip_prefix("filter.").and_then(|k| k.rsplit_once('.')) else { continue };
                    if !names.iter().any(|n| n == name) {
                        names.push(name.to_owned());
                    }
                }
            }
            _ => return Err(broken(&out.stderr)),
        }
        let mut asked = asked();
        // also what is kept of folders nobody asks about any more
        asked.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(60));
        asked.insert(folder, (Instant::now(), names.clone()));
        Ok(names)
    }

    pub(crate) fn missing(&self, dir: &Path) -> Option<String> {
        let seen = self.check(dir, false, true).ok()?;
        let key = shown(seen.fetch_key().or(seen.filter.as_deref()).filter(|_| seen.partial)?);
        if key == BESIDE {
            return Some(tr(
                "Repo này là partial clone và thiếu dữ liệu cho phần này. ikeTerm không tự tải về vì trong repo có file hoặc thư mục trùng tên một remote. Xem bằng git trong terminal.",
                "This repo is a partial clone and data for this part is missing. ikeTerm does not download it by itself because something in the repo has the name of a remote. Look with git in a terminal.",
            ));
        }
        Some(tr(
            format!("Repo này là partial clone và thiếu dữ liệu cho phần này. ikeTerm không tự tải về vì cấu hình của repo đặt {key}. Xem bằng git trong terminal."),
            format!("This repo is a partial clone and data for this part is missing. ikeTerm does not download it by itself because the repo's config sets {key}. Look with git in a terminal."),
        ))
    }

    /// See `network`.
    fn network(&self, dir: &Path) -> Option<String> {
        if !self.net {
            return None;
        }
        self.check(dir, false, true).err().filter(|no| no.refused).map(|no| no.text)
    }

    /// The repo of `dir` and what its settings do. `store`: the command reads what git stored and nothing else, so settings that cannot
    /// matter to it are not listed, and the submodules are not looked at. `others`: it may open where the other worktrees lie.
    fn check(&self, dir: &Path, store: bool, others: bool) -> Result<Seen, No> {
        let dir = real(dir);
        let repo = self.search(&dir)?;
        if self.net {
            self.folder(&dir, &repo.gitdir, &repo.common, others)?;
        }
        let tops = [(repo.common.join("config"), false), (repo.gitdir.join("config.worktree"), true)];
        // decided for the folder, not for each file: what matters may lie in another file than the one that makes it matter
        // the settings are always listed where every value is judged
        let mut skip = store && !self.net;
        for (path, _) in &tops {
            skip = skip && !self.bytes(&dir, path)?.is_some_and(|b| matters(&b));
        }
        let mut sets = vec![];
        for (path, worktree) in tops.iter().filter(|_| !skip) {
            self.file(&dir, path, 0, *worktree, &mut sets)?;
        }
        let (mut filter, mut fetch, mut writes, mut partial, mut has_remote, mut lfs) = (None, None, None, false, false, false);
        let (mut unread, mut promisors) = (false, Vec::<String>::new());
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
            let promisor = match set.key.as_str() {
                "extensions.partialclone" => set.value.as_deref(),
                key => key.strip_prefix("remote.").and_then(|k| k.strip_suffix(".promisor").or_else(|| k.strip_suffix(".partialclonefilter"))),
            };
            if let Some(promisor) = promisor.filter(|p| !promisors.iter().any(|known| known == p)) {
                promisors.push(promisor.to_owned());
            }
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
            if let Some(entry) = entries(&folder)?.first() {
                fetch.get_or_insert_with(|| format!("{old}/{}", entry.file_name().to_string_lossy()));
                has_remote = true;
            }
        }
        // git takes, with none named: the remote of the branch the work tree is on, else the only one there is, else `origin`
        let head = self.net.then(|| self.text(&dir, &repo.gitdir.join("HEAD")).ok().flatten()).flatten();
        let branch = head.as_deref().and_then(|h| line(h).strip_prefix("ref: refs/heads/"));
        let taken = branch.and_then(|b| {
            let key = format!("branch.{b}.remote");
            sets.iter().rev().find(|s| s.key == key).and_then(|s| s.value.as_deref())
        });
        let mut names = sets.iter().filter_map(|s| s.key.strip_prefix("remote.")?.strip_suffix(".url"));
        let only = names.next().filter(|first| names.all(|name| name == *first));
        let (far, beside, folder_remote) = if self.net { self.values(&dir, &repo.top, &repo.common, &sets, taken.or(only).unwrap_or("origin"))? } else { (None, false, None) };
        #[cfg(test)]
        let folder_remote = folder_remote.filter(|_| !has_local_remotes(&repo.top));
        let seen = Seen { repo, filter, fetch, partial, has_remote, writes, lfs, unread, far, beside, folder_remote, promisors };
        if self.net && !store && !seen.repo.bare {
            self.submodules(&dir, &seen, others)?;
        }
        Ok(seen)
    }

    /// Refuses a value of the settings that names another machine, whatever its key, and a file git opens by a path with more than one
    /// reading or on a way that leads there; `base` is the folder git takes a relative one from. The address of a remote is not refused:
    /// the first one a timer does not go to is answered, and keeps the timers from fetching.
    #[allow(clippy::type_complexity)]
    fn values(&self, dir: &Path, base: &Path, common: &Path, sets: &[Set], taken: &str) -> Result<(Option<(String, String)>, bool, Option<String>), No> {
        let (mut far, mut folder_remote) = (None, None);
        for set in sets {
            // a mark of a comment may be `//`, and a description of a branch is prose: neither is a path
            let prose = matches!(set.key.as_str(), "core.commentchar" | "core.commentstring") || set.key.starts_with("branch.") && set.key.ends_with(".description");
            let Some(value) = set.value.as_deref().filter(|_| !prose) else { continue };
            let value = bare(&set.key, value);
            // a timer does not fetch from a folder either
            let folder = (set.key.starts_with("remote.") && set.key.ends_with(".url") || set.key.starts_with("branch.") && value.contains(['/', '\\'])) && !value.is_empty() && a_folder(value);
            if let Some(name) = address(&set.key) {
                // a `file://` address with `%` counts too
                let coded = value.starts_with("file://") && value.contains('%');
                let its_own = name == taken && set.key.ends_with(".url");
                if (far.is_none() || its_own) && (folder || coded || far_path(value).is_some_and(|path| self.near(dir, &path, &set.file).is_err())) {
                    far.get_or_insert_with(|| (set.key.clone(), name.to_owned()));
                    if its_own {
                        folder_remote = Some(name.to_owned());
                    }
                }
                continue;
            }
            // characters no path holds are set aside for this question
            self.near(dir, &value.replace(['\0', '\u{fffd}'], "_"), &set.file)?;
            let written = set.value.as_deref().unwrap_or_default();
            if !opened_as_file(&set.key) || matches!(value, "" | "/dev/null") {
                continue;
            }
            if !names_a_path(&set.key, written) {
                // a bare name with a file of it at the top is walked
                if set.key == "user.signingkey" && bare_name(value) && look(&base.join(value))?.is_some() {
                    self.way(dir, &base.join(value))?;
                }
                continue;
            }
            if let Some(rest) = written.strip_prefix(":(optional)").unwrap_or(written).strip_prefix("~/") {
                let rest = rest.strip_suffix('/').unwrap_or(rest);
                if !takes_home(&set.key) || self.home_path(dir, base, rest)?.is_none() {
                    return Err(unwritten(&set.file, &set.key));
                }
                continue;
            }
            let slashed = self.slashed(value);
            let mut path: &str = &slashed;
            while let Some(rest) = path.strip_prefix("./") {
                path = rest;
            }
            // the refs of a repo are taken from a full path only, and LFS counts from the git folder all worktrees share
            let relative = set.key == "extensions.refstorage" && !path.starts_with('/') && path.get(1..3) != Some(":/");
            let base = if set.key == "lfs.storage" { common } else { base };
            // git puts another folder for `~` and `%(prefix)`, so such a start is no name here
            if relative || path.starts_with(['~', '%', ':']) || !self.plain(base, path, true) {
                return Err(unwritten(&set.file, &set.key));
            }
            self.named(dir, base, path, &set.file)?;
        }
        // whatever gives a remote its address, git takes the name for a folder only where something of that name lies
        let named = |key: &str| matches!(key, "remote.pushdefault" | "extensions.partialclone") || key.starts_with("branch.") && (key.ends_with(".remote") || key.ends_with(".pushremote"));
        let name_of = |s: &'_ Set| if named(&s.key) { s.value.clone() } else { s.key.strip_prefix("remote.")?.rsplit_once('.').map(|(name, _)| name.to_owned()) };
        // such a value of this key counts as something beside, whatever the folder holds
        let mut beside = sets.iter().any(|s| s.key == "extensions.partialclone" && s.value.as_deref().is_some_and(|v| v.contains(':') || v.starts_with('~')));
        // many branches name one remote: each name is looked for once
        let names: HashSet<String> = sets.iter().filter_map(name_of).chain(["origin".to_owned()]).filter(|n| n != "." && a_folder(n)).collect();
        for name in names {
            // a way of more than one name is not looked along here
            beside |= name.contains(['/', '\\']);
            for end in ["", ".git", ".bundle"] {
                beside = beside || look(&base.join(format!("{name}{end}")))?.is_some();
            }
        }
        Ok((far, beside, folder_remote))
    }

    /// What git opens of a git folder besides its settings: the links directly inside it, where each linked worktree lies, and the lists of
    /// further object folders.
    fn folder(&self, dir: &Path, gitdir: &Path, common: &Path, others: bool) -> Result<(), No> {
        for folder in [gitdir, common] {
            for entry in entries(folder)? {
                if entry.file_type().map_err(|_| unchecked(&entry.path()))?.is_symlink() {
                    self.way(dir, &entry.path())?;
                }
            }
            if gitdir == common {
                break;
            }
        }
        if others {
            for entry in entries(&common.join("worktrees"))? {
                let kept = entry.path();
                let file = kept.join("gitdir");
                self.way(dir, &file)?;
                if let Some(text) = self.text(dir, &file)? {
                    let text = line(&text);
                    // one made from WSL or a container is written from that system's root: walked from the drive's
                    if from_a_root(text) {
                        self.near(dir, text, &file)?;
                        self.way(dir, &kept.join(text))?;
                    } else {
                        self.named(dir, &kept, text, &file)?;
                    }
                }
            }
        }
        let list = |folder: &Path| folder.join("info/alternates");
        object_lists(
            common.join("objects"),
            |folder| {
                self.way(dir, &list(&folder))?;
                let folder = real(&folder);
                Ok(self.text(dir, &list(&folder))?.map(|text| (folder, text)))
            },
            |folder, entry| self.named(dir, folder, entry, &list(folder)),
            |folder| unchecked(&list(folder)),
        )
    }

    /// Each submodule the index names that is checked out: its git folder and its settings are judged.
    fn submodules(&self, dir: &Path, seen: &Seen, others: bool) -> Result<(), No> {
        for path in self.indexed_subs(dir, seen)?.iter() {
            let sub = seen.repo.top.join(path);
            let dot = sub.join(".git");
            self.way(dir, &dot)?;
            // not checked out: git opens nothing there
            if look(&dot)?.is_none() {
                continue;
            }
            let gitdir = self.gitdir_of(dir, &sub, &dot)?;
            let common = self.common(dir, &gitdir)?;
            self.folder(dir, &gitdir, &common, others)?;
            let mut sets = vec![];
            for (path, worktree) in [(common.join("config"), false), (gitdir.join("config.worktree"), true)] {
                self.file(dir, &path, 0, worktree, &mut sets)?;
            }
            // the answer about remotes is not asked of a submodule
            self.values(dir, &sub, &common, &sets, "origin")?;
        }
        Ok(())
    }

    /// The submodule paths of the index, kept by its size, time and checksum, so a quiet poll starts no git for them.
    fn indexed_subs(&self, dir: &Path, seen: &Seen) -> Result<Arc<Vec<String>>, No> {
        let index = seen.repo.gitdir.join("index");
        self.way(dir, &index)?;
        if look(&index)?.is_none() {
            return Ok(Default::default());
        }
        let meta = index.metadata().map_err(|_| unchecked(&index))?;
        // only a file is opened
        if !meta.is_file() {
            return Err(unchecked(&index));
        }
        let stamp = (meta.len(), meta.modified().ok(), tail(&index).map_err(|_| unchecked(&index))?);
        // one written in the last two seconds is not kept
        let settled = stamp.1.and_then(|t| t.elapsed().ok()).is_some_and(|age| age > Duration::from_secs(2));
        let known = self.indexes.lock().unwrap_or_else(|e| e.into_inner()).get(&index).filter(|(was, _)| settled && *was == stamp).map(|(_, subs)| subs.clone());
        let subs = match known {
            Some(subs) => subs,
            None => {
                let subs = self.list_index(seen)?;
                if settled {
                    let mut kept = self.indexes.lock().unwrap_or_else(|e| e.into_inner());
                    if kept.len() >= KEPT {
                        kept.clear();
                    }
                    kept.insert(index.clone(), (stamp, subs.clone()));
                }
                subs
            }
        };
        subs.ok_or_else(|| unchecked(&index))
    }

    /// `ls-files -s` at the top, which opens no submodule; `None` when the list cannot be taken as paths of the worktree.
    fn list_index(&self, seen: &Seen) -> Result<Subs, No> {
        #[cfg(test)]
        self.indexed.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        // without a timer's settings, and held back as a timer is
        let mut cmd = self.belted(&seen.repo.top, &seen.repo, &["--no-optional-locks", "ls-files", "-s", "-z"])?;
        seen.hold_back(&mut cmd);
        // a test has a repo of another owner, and no config of this machine
        #[cfg(test)]
        if self.other_owner.load(std::sync::atomic::Ordering::SeqCst) {
            cmd.env("GIT_TEST_ASSUME_DIFFERENT_OWNER", "1").env("GIT_CONFIG_NOSYSTEM", "1").env("GIT_CONFIG_GLOBAL", "/dev/null");
        }
        let out = crate::fetch::run_capped_to(cmd, None, Duration::from_secs(READ_SECS), INDEX_CAP).map_err(|e| broken(&e))?;
        match out.code {
            Some(0) if out.stdout.len() < INDEX_CAP => Ok(listed_submodules(&out.stdout).ok().map(|subs| Arc::new(subs.into_iter().map(str::to_owned).collect()))),
            Some(0) => Ok(None),
            None => Err(said(None, "")),
            // git's own first line is shown, and nothing is kept of a failed run
            code => {
                let mut lines = out.stderr.lines().map(str::trim).filter(|l| !l.is_empty());
                Err(match lines.next() {
                    // with git's own way out, where it names one
                    Some(reason) => unlisted(reason, lines.find(|l| l.starts_with("git config ") && l.contains("safe.directory"))),
                    None => said(code, ""),
                })
            }
        }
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
                let gitdir = self.gitdir_of(dir, level, &dot)?;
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

    /// The git folder the `.git` entry `dot` of the worktree `level` stands for.
    fn gitdir_of(&self, dir: &Path, level: &Path, dot: &Path) -> Result<PathBuf, No> {
        self.link(dir, dot)?;
        if dot.is_dir() {
            // `.git/..` is where a link leads on Unix, so a `..` counts from there; Windows takes it out by the text
            return Ok(if cfg!(unix) { real(dot) } else { dot.to_path_buf() });
        }
        let text = self.text(dir, dot)?.ok_or_else(|| unchecked(dot))?;
        let to = line(&text).strip_prefix("gitdir: ").ok_or_else(|| unchecked(dot))?;
        self.pointer(dir, level, to, dot)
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
        let path = self.named(dir, base, text, file)?;
        canonical(&path).ok_or_else(|| unchecked(file))
    }

    /// The grammar of a path an owner or a tool wrote; where machines are judged the Windows one holds on every system.
    fn plain(&self, base: &Path, text: &str, pointer: bool) -> bool {
        (!self.net || hardened::shape(text, pointer, true)) && plain_path(base, text, pointer)
    }

    /// A path an owner or a tool wrote, as Windows takes it: `\` is `/`. One that starts with `\` is left as it is, and so not taken.
    fn slashed<'a>(&self, text: &'a str) -> Cow<'a, str> {
        if self.net && !text.starts_with('\\') {
            text.replace('\\', "/").into()
        } else {
            text.into()
        }
    }

    /// `~/rest` of an owner's file: judged as the path from the home folder and as one from `base`, and the first is answered. `None`:
    /// it has another reading.
    fn home_path(&self, dir: &Path, base: &Path, rest: &str) -> Result<Option<PathBuf>, No> {
        #[cfg(not(test))]
        let home = git_home(|name| std::env::var_os(name).map(|v| v.to_string_lossy().into_owned()));
        #[cfg(test)]
        let home = git_home(|name| self.env.iter().find(|(n, _)| *n == name).map(|(_, v)| v.clone()));
        let Some(home) = home.filter(|_| rest.split('/').all(|name| hardened::shape(name, false, true))) else { return Ok(None) };
        let there = base.join(format!("{home}/{rest}"));
        self.way(dir, &there)?;
        self.way(dir, &base.join("~").join(rest))?;
        Ok(Some(there))
    }

    /// `pointer`, for what need not be there.
    fn named(&self, dir: &Path, base: &Path, text: &str, file: &Path) -> Result<PathBuf, No> {
        self.near(dir, text, file)?;
        if !plain_path(base, text, true) {
            return Err(unchecked(file));
        }
        let path = base.join(text);
        self.way(dir, &path)?;
        Ok(path)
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
        if let Some(rest) = value.strip_prefix("~/").filter(|_| self.net) {
            return self.home_path(dir, base, rest)?.map(Some).ok_or_else(|| unfollowed(from));
        }
        let value = self.slashed(value);
        if !self.plain(base, &value, false) {
            // where a path can name another machine, an include that is not followed stops a press too
            return if self.net { Err(unfollowed(from)) } else { Ok(None) };
        }
        let path = base.join(&*value);
        self.way(dir, &path)?;
        Ok(Some(path))
    }

    /// git in the empty folder, for what is asked of git itself and not of a repo. What else lies in that folder plays no part: no hook runs
    /// for these.
    fn git(&self, args: &[&str]) -> Command {
        let empty = self.data.join(NO_HOOKS);
        let _ = std::fs::create_dir_all(&empty);
        let mut cmd = crate::git::command(&empty, args);
        // a repo that is not there: whatever lies in the folder, git looks for none
        cmd.env("GIT_DIR", self.data.join("no-git-dir"));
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
    use crate::git::hardened::NO_HOOKS_FILE;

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
        let out = Command::new("git").current_dir(dir).env("GIT_CONFIG_GLOBAL", "/dev/null").env("GIT_CONFIG_NOSYSTEM", "1").args(["-c", "user.name=t", "-c", "user.email=t@t.invalid", "-c", "maintenance.auto=false", "-c", "gc.auto=0"]).args(args).output().unwrap();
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

    #[test]
    fn a_command_that_writes_files_keeps_the_filter() {
        let r = rig("writes");
        let repo = r.repo("a");
        let off = |args: &[&str]| r.auto(&repo, args).unwrap().get_args().any(|a| a == "filter.lfs.smudge=");
        for word in WRITES {
            assert!(!off(&[word, "x"]), "{word}");
        }
        assert!(off(&["status"]) && off(&["diff"]));
    }

    #[test]
    fn the_filter_drivers_the_config_names_are_listed() {
        let r = rig("drivers-listed");
        let repo = r.repo("a");
        fs::write(r.root.join("home/.gitconfig"), "[filter \"a.b\"]\n\tclean = cat\n\tsmudge = cat\n[filter \"lfs\"]\n\tprocess = x\n").unwrap();
        assert_eq!(r.guard.drivers(&repo).unwrap(), ["a.b", "lfs"]);
    }

    #[test]
    fn what_a_diff_asks_besides_is_refused_no_more_than_the_diff() {
        let r = rig("like-diff");
        let repo = r.repo("a");
        // a linked worktree that lies on another machine
        let kept = repo.join(".git/worktrees/w");
        fs::create_dir_all(&kept).unwrap();
        fs::write(kept.join("gitdir"), "//elsewhere/share/w/.git\n").unwrap();
        let strict = Guard::new(r.root.join("data-strict"), true).at_home(r.root.join("home"));
        for args in [&["diff"][..], &["check-attr"], &["diff-files"], &["cat-file", "--batch"], &["rev-parse", "--show-toplevel"]] {
            assert!(strict.at(&repo, args, Who::Auto).is_ok(), "{args:?}");
        }
        assert!(strict.at(&repo, &["rev-parse", "HEAD"], Who::Auto).is_err());
        assert!(strict.drivers(&repo).is_ok());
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
            assert!(std::env::var_os("CI").is_none(), "git-lfs is not installed, and here its values must be measured");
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
        // a folder where the file for `core.hooksPath` is kept: the sentence names it, and only what a timer runs waits for it
        let stray = r.root.join("data").join(NO_HOOKS_FILE);
        fs::remove_file(&stray).unwrap();
        fs::create_dir(&stray).unwrap();
        fs::write(repo.join(".git/config"), fs::read_to_string(repo.join(".git/config")).unwrap() + "[user]\n\tname = y\n").unwrap();
        let why = r.says(&repo, "status").expect("a sentence");
        assert!(why.contains(NO_HOOKS_FILE), "{why}");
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
        let hooks = format!("core.hooksPath={}", r.root.join("data").join("no-hooks-file").display());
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

    #[cfg(unix)]
    #[test]
    fn a_bare_repository_asked_from_below_leaves_its_whole_folder_out() {
        let r = rig("barepath");
        r.repo("repo");
        git(&r.root, &["clone", "-q", "--bare", "repo", "bare.git"]);
        let bare = r.root.join("bare.git");
        let login = format!("{}:/usr/bin:/bin", bare.join("tools").display());
        let cmd = crate::pty::test_login::with(login, || r.auto(&bare.join("objects"), &["rev-parse", "--git-dir"])).unwrap_or_else(|no| panic!("{}", no.text));
        let path = cmd.get_envs().find(|(name, _)| *name == "PATH").and_then(|(_, value)| value).unwrap();
        assert_eq!(path.to_string_lossy(), "/usr/bin:/bin");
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
    fn a_broken_git_entry_in_the_empty_folder_stops_no_command_on_a_repo() {
        let r = rig("stray-git");
        let repo = r.repo("repo");
        let empty = r.root.join("data").join(NO_HOOKS);
        fs::create_dir_all(&empty).unwrap();
        fs::write(empty.join(".git"), "x").unwrap();
        assert!(r.guard.at(&repo, &["status"], Who::Press).is_ok());
        assert!(r.strict().at(&repo, &["status"], Who::Press).is_ok(), "the list of the index takes no hooks from there");
        // the questions asked of git itself
        assert!(r.guard.gits("sendemail") && !r.guard.gits("gitflow"));
        // nor a timer's command: nothing of that folder is its own
        assert_eq!(r.says(&repo, "status"), None);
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

    impl Rig {
        /// A guard of this rig's folders that judges other machines, as on Windows.
        fn strict(&self) -> Guard {
            Guard::new(self.root.join("data"), true).at_home(self.root.join("home"))
        }

        /// A repo with a submodule of one commit at `lib/mod`, and where git keeps the submodule.
        fn with_submodule(&self, name: &str) -> (PathBuf, PathBuf) {
            let (lib, repo) = (self.repo(&format!("{name}-lib")), self.repo(name));
            git(&repo, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", &lib.to_string_lossy(), "lib/mod"]);
            git(&repo, &["commit", "-q", "-m", "sub"]);
            let kept = repo.join(".git/modules/lib/mod");
            (repo, kept)
        }
    }

    /// Refused for what nobody pressed and for a press, with a sentence that names `file` and asks for nothing to be removed.
    fn refuses(g: &Guard, dir: &Path, word: &str, file: &str) {
        for who in [Who::Auto, Who::Press] {
            let why = g.at(dir, &[word], who).expect_err(&format!("{file}: {word} {who:?}")).text;
            assert!(why.replace('\\', "/").contains(file) && !["xóa", "Xóa", "xoá", "elete", "emove"].iter().any(|w| why.contains(w)), "{file}: {why}");
        }
    }

    #[test]
    fn a_file_git_opens_is_written_in_one_of_the_shapes_taken() {
        let r = rig("one-way");
        let strict = r.strict();
        let repo = r.repo("repo");
        for fine in [".githooks", "./.githooks", ".husky/_/", "/dev/null", ""] {
            git(&repo, &["config", "core.hookspath", fine]);
            assert!(strict.at(&repo, &["log"], Who::Press).is_ok(), "{fine}");
        }
        for other in ["~/hooks", "a/./b"] {
            git(&repo, &["config", "core.hookspath", other]);
            let why = strict.at(&repo, &["log"], Who::Press).expect_err(other).text;
            assert!(why.contains("core.hookspath") && why.contains("C:/Users/"), "{why}");
            assert!(r.guard.at(&repo, &["log"], Who::Press).is_ok(), "{other}: read as before without the flag");
        }
        // what a key takes, and whether it is taken: a word that names no file passes, a path is written as for the others
        let keys = [
            ("user.signingkey", "0A1B2C3D", true),
            ("user.signingkey", "key::ssh-ed25519 AB/CD", true),
            ("user.signingkey", "ssh-ed25519 AB/CD", true),
            ("user.signingkey", "keys/id.pub", true),
            ("user.signingkey", "a/./id.pub", false),
            ("http.pinnedpubkey", "sha256//AB/CD=", true),
            ("http.pinnedpubkey", "a/./pin", false),
            ("lfs.storage", "lfs-kept", true),
            ("lfs.storage", "a/./b", false),
            ("extensions.refstorage", "files", true),
            ("extensions.refstorage", "reftable", true),
            ("extensions.refstorage", "files://C:/r/refs", true),
            ("extensions.refstorage", "reftable://refs", false),
            // both signs are taken; a path that starts with `\` and a drive with no folder are not
            ("core.hookspath", r"C:\r\.git\hooks", true),
            ("core.hookspath", r".husky\_", true),
            ("core.hookspath", r".\hooks\", true),
            ("core.hookspath", r"\x", false),
            ("core.hookspath", "C:x", false),
            ("include.path", r"C:\r\x.cfg", true),
            ("include.path", r"sub\x.cfg", true),
            ("include.path", r"\x.cfg", false),
            ("include.path", "C:x.cfg", false),
            ("include.path", "~/x.cfg", false),
        ];
        for (n, (key, value, taken)) in keys.into_iter().enumerate() {
            let repo = r.repo(&format!("key{n}"));
            let (section, name) = key.split_once('.').unwrap();
            // by hand: git reads no repo with some of these before the line that names its version
            add(&repo.join(".git/config"), &format!("[{section}]\n\t{name} = \"{}\"", value.replace('\\', r"\\")));
            assert_eq!(strict.at(&repo, &["log"], Who::Press).is_ok(), taken, "{key} = {value}");
        }
        // a mark of a comment and a description of a branch are no paths
        let repo = r.repo("prose");
        git(&repo, &["config", "branch.main.description", "// see the notes"]);
        git(&repo, &["config", "core.commentchar", "//"]);
        // what this git does with the mark is what is expected
        let takes = Command::new("git").current_dir(&repo).env("GIT_CONFIG_GLOBAL", "/dev/null").env("GIT_CONFIG_NOSYSTEM", "1").arg("status").output().unwrap().status.success();
        assert_eq!(strict.at(&repo, &["status"], Who::Auto).is_ok(), takes);
    }

    /// A home in the form Windows gives it, at a place a test can write: where this is not Windows it lies under the folder asked from.
    fn test_home(r: &Rig) -> String {
        if cfg!(windows) {
            r.root.join("home").to_string_lossy().replace('\\', "/")
        } else {
            "C:/h".into()
        }
    }

    #[test]
    fn the_home_git_counts_from_has_one_reading_or_none() {
        let home = |vars: &[(&str, &str)]| git_home(|name| vars.iter().find(|(n, _)| *n == name).map(|(_, v)| v.to_string()));
        let profile = ("USERPROFILE", r"C:\Users\me");
        for (vars, is) in [
            (vec![("HOME", r"D:\h\me\"), profile], Some("D:/h/me")),
            (vec![profile], Some("C:/Users/me")),
            (vec![profile, ("HOMEDRIVE", "c:"), ("HOMEPATH", r"\users\ME\")], Some("C:/Users/me")),
            (vec![profile, ("HOMEDRIVE", "H:"), ("HOMEPATH", r"\me")], None),
            (vec![profile, ("HOMEDRIVE", "C:")], None),
            (vec![profile, ("HOMEPATH", r"\Users\me")], None),
            (vec![], None),
        ] {
            assert_eq!(home(&vars).as_deref(), is, "{vars:?}");
        }
        for other in ["", "C:", r"C:\", "/h/me", "C:h", "C:/a/../b", "C:/a//b", "~/me"] {
            assert_eq!(home(&[("HOME", other), profile]), None, "{other}");
        }
    }

    #[test]
    fn a_path_from_home_passes_where_the_home_is_a_plain_folder() {
        let r = rig("from-home");
        let mut strict = r.strict();
        let cases = [
            ("user.signingkey", "~/.ssh/id.pub", true),
            ("core.hookspath", "~/hooks/", true),
            ("core.excludesfile", ":(optional)~/ignore", true),
            ("include.path", "~/x.cfg", true),
            ("core.hookspath", r"~\hooks", false),
            ("core.hookspath", r"~/a\b", false),
            ("core.hookspath", "~me/hooks", false),
            ("core.hookspath", "~/../hooks", false),
            ("core.hookspath", "~/a/./b", false),
            ("core.hookspath", "~/C:/x", false),
            ("core.hookspath", "~/", false),
            ("include.path", r"~\x.cfg", false),
            ("include.path", "~me/x.cfg", false),
            ("include.path", "~/../x.cfg", false),
            ("lfs.storage", "~/lfs", false),
            ("extensions.refstorage", "~/refs", false),
        ];
        for (n, (key, value, taken)) in cases.into_iter().enumerate() {
            let repo = r.repo(&format!("r{n}"));
            let (section, name) = key.split_once('.').unwrap();
            add(&repo.join(".git/config"), &format!("[{section}]\n\t{name} = \"{}\"", value.replace('\\', r"\\")));
            strict.env = vec![("HOME", test_home(&r))];
            assert_eq!(strict.at(&repo, &["log"], Who::Press).is_ok(), taken, "{key} = {value}");
            // with no home of one reading, none passes
            strict.env = vec![("HOME", "/h/me".into())];
            assert!(strict.at(&repo, &["log"], Who::Press).is_err(), "{key} = {value}");
        }
        // the include is read from the home: what it says there is judged
        strict.env = vec![("HOME", test_home(&r))];
        let repo = r.repo("read");
        let there = repo.join(".git").join(test_home(&r));
        fs::create_dir_all(&there).unwrap();
        fs::write(there.join("x.cfg"), "[core]\n\thooksPath = a/./b\n").unwrap();
        git(&repo, &["config", "include.path", "~/x.cfg"]);
        let why = strict.at(&repo, &["log"], Who::Press).expect_err("followed").text;
        assert!(why.contains("x.cfg"), "{why}");
    }

    #[test]
    fn a_signing_key_that_is_no_files_name_passes() {
        let r = rig("signing-key");
        for (n, key) in ["0A1B2C3D", "Some One <a@b.invalid>", "key::ssh-ed25519 AB", "none.pub"].into_iter().enumerate() {
            let repo = r.repo(&format!("r{n}"));
            git(&repo, &["config", "user.signingkey", key]);
            assert!(r.strict().at(&repo, &["log"], Who::Press).is_ok(), "{key}");
        }
    }

    #[test]
    fn what_cannot_be_read_is_not_taken_for_nothing_there() {
        let r = rig("unread-there");
        for (name, file) in [("list", ".git/objects/info/alternates"), ("worktree", ".git/worktrees/w/gitdir")] {
            let repo = r.repo(name);
            fs::create_dir_all(repo.join(file)).unwrap();
            refuses(&r.strict(), &repo, "fetch", file);
            assert!(r.auto(&repo, &["status"]).is_ok(), "{file}: not read");
        }
        // the system refuses to look at one place: that is not taken for nothing there
        let (repo, _) = r.with_submodule("denied");
        let strict = r.strict();
        for place in [".git", ".git/index", "lib/mod/.git", ".git/objects/info/alternates"] {
            assert!(strict.at(&repo, &["status"], Who::Press).is_ok(), "{place}: before");
            crate::git::hardened::DENIED.set(Some(repo.join(place)));
            refuses(&strict, &repo, "status", place);
            assert!(strict.network(&repo).is_some(), "{place}: gh and glab do not start either");
            crate::git::hardened::DENIED.set(None);
        }
        // a folder that cannot be listed hides what it holds
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let repo = r.repo("closed");
            let worktrees = repo.join(".git/worktrees");
            fs::create_dir_all(&worktrees).unwrap();
            let allow = |mode| fs::set_permissions(&worktrees, fs::Permissions::from_mode(mode)).unwrap();
            allow(0o000);
            let why = r.strict().at(&repo, &["fetch"], Who::Press).map(drop);
            allow(0o755);
            // root lists it all the same
            // SAFETY: a plain question about this process
            if unsafe { libc::geteuid() } != 0 {
                assert!(why.is_err_and(|no| no.text.contains("worktrees")));
            }
        }
    }

    #[test]
    fn a_timer_reads_the_repo_itself_and_asks_for_what_a_partial_clone_takes_from() {
        let r = rig("timed-itself");
        let strict = r.strict();
        let repo = r.repo("repo");
        git(&repo, &["config", "remote.origin.url", "https://h.invalid/r"]);
        // the branch follows a local one
        git(&repo, &["config", "branch.main.remote", "."]);
        git(&repo, &["config", "branch.main.merge", "refs/heads/main"]);
        let all = [&["fetch", "-q", "--prune"][..], &["fetch", "-q", "--", ".", "main"]];
        let goes = |url: Option<&str>| {
            for args in all {
                let cmd = strict.at(&repo, args, Who::Auto).unwrap_or_else(|no| panic!("{url:?} {args:?}: {}", no.text));
                let said = super::tests::args(&cmd);
                assert!(said.contains("fetch.all=false") && !said.contains("protocol.file.allow=never"), "{said}");
            }
        };
        goes(None);
        git(&repo, &["config", "core.repositoryformatversion", "1"]);
        git(&repo, &["config", "extensions.partialclone", "far"]);
        git(&repo, &["config", "remote.far.url", "../folder"]);
        for args in all {
            let why = strict.at(&repo, args, Who::Auto).expect_err("a folder to take from").text;
            assert!(why.contains("far"), "{args:?}: {why}");
        }
        git(&repo, &["config", "remote.far.url", "https://h.invalid/far"]);
        goes(Some("on the network"));
        // two to take from, both on the network
        git(&repo, &["config", "remote.origin.promisor", "true"]);
        git(&repo, &["config", "--unset", "branch.main.remote"]);
        assert!(strict.at(&repo, &["fetch", "-q"], Who::Auto).is_ok());
        // a group under the name of a remote
        git(&repo, &["config", "remotes.origin", "far"]);
        assert!(strict.at(&repo, &["fetch", "-q", "--", "origin"], Who::Auto).is_err());
    }

    /// The LFS filter would download from the remote as the new worktree is written, and nobody pressed: a folder remote holds that too.
    #[test]
    fn with_lfs_a_folder_remote_holds_a_worktree_nobody_pressed() {
        let r = rig("folder-lfs");
        let repo = r.repo("repo");
        let other = r.repo("other");
        git(&repo, &["config", "remote.origin.url", &other.to_string_lossy().replace('\\', "/")]);
        let strict = r.strict();
        let added = |who| strict.at(&repo, &["worktree", "add", "../made"], who).err().map(|no| no.text);
        assert_eq!(added(Who::Auto), None);
        fs::write(r.root.join("home/.gitconfig"), "[filter \"lfs\"]\n\tprocess = git-lfs filter-process\n").unwrap();
        assert_eq!(added(Who::Auto), Some(writing("remote.origin.url")));
        assert_eq!(added(Who::Press), None);
    }

    #[test]
    fn a_linked_worktree_written_from_a_root_is_taken() {
        let r = rig("from-a-root");
        let repo = r.repo("repo");
        let kept = repo.join(".git/worktrees/w");
        fs::create_dir_all(&kept).unwrap();
        for at in ["/mnt/c/work/w/.git", "/home/me/w/.git"] {
            assert!(from_a_root(at), "{at}");
            fs::write(kept.join("gitdir"), format!("{at}\n")).unwrap();
            assert!(r.strict().at(&repo, &["fetch"], Who::Press).is_ok(), "{at}");
        }
        for other in ["", "/", "w/.git", "/../w", "/c:/w", "/a//b", "/a\\b"] {
            assert!(!from_a_root(other), "{other}");
        }
    }

    #[test]
    fn a_timer_says_why_where_the_remote_it_would_take_is_a_folder() {
        let r = rig("own-folder");
        let strict = r.strict();
        let repo = r.repo("repo");
        git(&repo, &["config", "remote.back.url", "../back"]);
        git(&repo, &["config", "remote.origin.url", "../folder"]);
        let why = strict.at(&repo, &["fetch"], Who::Auto).expect_err("a folder").text;
        assert_eq!(strict.poll(&repo, &["status"]).1, Some(why));
        // the branch takes from another one, on the network
        git(&repo, &["config", "remote.up.url", "https://h.invalid/r"]);
        git(&repo, &["config", "branch.main.remote", "up"]);
        assert!(strict.at(&repo, &["fetch"], Who::Auto).is_ok());
        assert_eq!(strict.poll(&repo, &["status"]).1, None);
        // the branch's own, and the only one there is: each is told by its name, the same by the poll and by the fetch
        let (own, only) = (r.repo("own"), r.repo("only"));
        git(&own, &["config", "remote.origin.url", "https://h.invalid/r"]);
        git(&own, &["config", "remote.up.url", "../folder"]);
        git(&own, &["config", "branch.main.remote", "up"]);
        git(&only, &["config", "remote.up.url", "../folder"]);
        for repo in [own, only] {
            let why = strict.at(&repo, &["fetch", "-q"], Who::Auto).expect_err("a folder").text;
            assert!(why.contains(" up "), "{why}");
            assert_eq!(strict.poll(&repo, &["status"]).1, Some(why));
        }
        // two remotes and none of them is taken by itself: nothing to fetch, nothing to say
        let repo = r.repo("two");
        for name in ["a", "b"] {
            git(&repo, &["config", &format!("remote.{name}.url"), "https://h.invalid/r"]);
        }
        assert!(strict.at(&repo, &["fetch", "-q", "--prune"], Who::Auto).is_ok());
        assert_eq!(strict.poll(&repo, &["status"]).1, None);
    }

    #[test]
    fn a_timer_is_judged_by_the_remote_it_fetches_from() {
        let r = rig("remote-folder");
        let strict = r.strict();
        for (n, url) in ["../folder", "file:///C:/a%20b"].into_iter().enumerate() {
            let repo = r.repo(&format!("r{n}"));
            git(&repo, &["config", "remote.origin.url", "https://h/o/r.git"]);
            git(&repo, &["config", "remote.far.url", url]);
            assert!(strict.at(&repo, &["status"], Who::Auto).is_ok(), "{url}");
            assert!(strict.at(&repo, &["fetch"], Who::Auto).is_ok(), "{url}");
            assert_eq!(strict.poll(&repo, &["status"]).1, None, "{url}");
            for args in [&["fetch", "--", "far"][..], &["push"]] {
                let why = strict.at(&repo, args, Who::Auto).expect_err(url).text;
                assert!(why.contains("far"), "{url} {args:?}: {why}");
                assert!(strict.at(&repo, args, Who::Press).is_ok(), "{url} {args:?}");
            }
            // a merge goes to no remote
            assert!(!held_back(&strict.at(&repo, &["merge", "--ff-only"], Who::Auto).unwrap()), "{url}");
            assert_eq!(r.guard.poll(&repo, &["status"]).1, None, "{url}: nothing to say without the flag");
            // nothing is fetched by itself from there either
            git(&repo, &["config", "core.repositoryformatversion", "1"]);
            git(&repo, &["config", "extensions.partialclone", "far"]);
            for args in [&["log"][..], &["merge", "--ff-only"]] {
                assert!(held_back(&strict.at(&repo, args, Who::Auto).unwrap()), "{url} {args:?}");
            }
            assert!(strict.missing(&repo).is_some_and(|w| w.contains("remote.far.url")), "{url}");
        }
        // an empty address takes back those before it, and one after it counts again; what is expected is what this git answers, in
        // each of these orders
        for (name, urls) in [("taken-back", &["https://h/o/r.git", ""][..]), ("other-order", &["", "https://h/o/r.git"]), ("folder-first", &["../folder", "", "https://h/o/r.git"])] {
            let repo = r.repo(name);
            git(&repo, &["config", "branch.main.remote", "inner"]);
            for url in urls {
                git(&repo, &["config", "--add", "remote.inner.url", url]);
            }
            let said = git(&repo, &["ls-remote", "--get-url"]);
            let got = strict.at(&repo, &["fetch"], Who::Auto);
            if said.starts_with("https://") {
                assert!(got.is_ok(), "{name}");
            } else {
                let why = got.expect_err(name).text;
                assert!(said != "inner" || why.contains("inner"), "{name}: {why}");
            }
            assert!(strict.at(&repo, &["fetch"], Who::Press).is_ok(), "the button is free");
            git(&repo, &["config", "--add", "remote.inner.url", "https://h/o/r.git"]);
            assert_eq!(strict.at(&repo, &["fetch"], Who::Auto).is_ok(), git(&repo, &["ls-remote", "--get-url"]).starts_with("https://"), "{name}");
        }
    }

    #[test]
    fn a_timer_fetches_from_a_network_address_or_from_the_repo_itself() {
        let r = rig("timed-address");
        let strict = r.strict();
        let auto = |repo: &Path, args: &[&str]| strict.at(repo, args, Who::Auto);
        for address in ["https://h.invalid/r", "http://h.invalid/r", "ssh://h.invalid/r", "git+ssh://h.invalid/r", "ssh+git://h.invalid/r", "git://h.invalid/r", "git@h.invalid:o/r.git", "host:r", "git@[::1]:o/r.git", "[::1]:r"] {
            assert!(network_address(address), "{address}");
        }
        for other in ["inner", "./inner", "../r", "/r", "C:/r", "c:r", "\u{e9}:r", "file:///r", "helper::r", "ext::sh -c x", ":r", "", "SSH://h.invalid/r", "HTTPS://h.invalid/r", "[/r]:x", "c:[x]:r", "x@[::1]::r", "[::1]"] {
            assert!(!network_address(other), "{other}");
        }
        assert_eq!(without_file("file:https:ssh"), "https:ssh");
        assert_eq!(without_file("file"), "");
        let repo = r.repo("repo");
        // no remote at all: there is nothing to fetch and nothing to say
        for args in [&["fetch", "-q"][..], &["fetch", "-q", "--prune"]] {
            let cmd = auto(&repo, args).unwrap();
            assert!(super::tests::args(&cmd).contains("protocol.file.allow=never"), "{args:?}");
        }
        assert!(auto(&repo, &["fetch", "-q", "--", "origin", "main"]).is_err());
        git(&repo, &["config", "branch.main.remote", "inner"]);
        assert!(auto(&repo, &["fetch", "-q"]).expect_err("no url, a name").text.contains("inner"));
        git(&repo, &["config", "--unset", "branch.main.remote"]);
        git(&repo, &["config", "remote.origin.url", "https://h.invalid/r"]);
        for args in [&["fetch", "-q", "--prune"][..], &["fetch", "-q", "--", "origin", "main"]] {
            let cmd = auto(&repo, args).unwrap();
            assert!(super::tests::args(&cmd).contains("protocol.file.allow=never"), "{args:?}");
        }
        git(&repo, &["config", "branch.main.remote", "inner"]);
        let why = auto(&repo, &["fetch", "-q"]).expect_err("a name with no address").text;
        assert!(why.contains("inner"), "{why}");
        assert!(strict.at(&repo, &["fetch", "-q"], Who::Press).is_ok() && r.auto(&repo, &["fetch", "-q"]).is_ok());
        // the local branch is moved by a fetch from the repo itself
        git(&repo, &["branch", "old"]);
        git(&repo, &["commit", "-q", "--allow-empty", "-m", "next"]);
        git(&repo, &["update-ref", "refs/remotes/origin/old", "HEAD"]);
        let moved = auto(&repo, &["fetch", "-q", ".", "refs/remotes/origin/old:refs/heads/old"]).unwrap().output().unwrap();
        assert!(moved.status.success(), "{}", String::from_utf8_lossy(&moved.stderr));
        git(&repo, &["diff", "--quiet", "old", "HEAD"]);
        assert_eq!(fs::read_to_string(repo.join(".git/refs/heads/old")).unwrap(), fs::read_to_string(repo.join(".git/refs/remotes/origin/old")).unwrap());
    }

    #[test]
    fn a_folder_nothing_may_start_in_is_told() {
        let r = rig("monitor");
        let repo = r.repo("repo");
        assert_eq!(r.strict().network(&repo), None);
        assert_eq!(r.strict().network(&r.root), None, "no repo");
        git(&repo, &["config", "core.excludesfile", "a/./b"]);
        assert!(r.strict().network(&repo).is_some_and(|w| w.contains("config")));
        assert_eq!(r.guard.network(&repo), None);
    }

    #[test]
    fn an_index_that_did_not_change_is_not_listed_again() {
        let r = rig("index-kept");
        let strict = r.strict();
        let (repo, _) = r.with_submodule("repo");
        let at = |time| fs::File::options().write(true).open(repo.join(".git/index")).unwrap().set_modified(time).unwrap();
        let ago = |seconds| SystemTime::now() - Duration::from_secs(seconds);
        let listed = || {
            strict.at(&repo, &["status"], Who::Auto).unwrap();
            strict.indexed.load(Ordering::SeqCst)
        };
        at(ago(20));
        assert_eq!((listed(), listed()), (1, 1));
        at(ago(10));
        assert_eq!((listed(), listed()), (2, 2), "another time");
        // a time ahead counts as just written, however slow the machine is
        at(SystemTime::now() + Duration::from_secs(600));
        assert_eq!((listed(), listed()), (3, 4), "one just written is not kept");
        // the same size and time, another checksum
        let index = repo.join(".git/index");
        let time = ago(10);
        at(time);
        assert_eq!(listed(), 5);
        let mut bytes = fs::read(&index).unwrap();
        *bytes.last_mut().unwrap() ^= 1;
        fs::write(&index, bytes).unwrap();
        at(time);
        strict.at(&repo, &["status"], Who::Auto).ok();
        assert_eq!(strict.indexed.load(Ordering::SeqCst), 6, "another checksum");
    }

    #[test]
    fn a_list_git_does_not_give_is_said_with_gits_reason_and_is_not_kept() {
        let r = rig("index-unlisted");
        let strict = r.strict();
        let (repo, _) = r.with_submodule("repo");
        let age = || fs::File::options().write(true).open(repo.join(".git/index")).unwrap().set_modified(SystemTime::now() - Duration::from_secs(10)).unwrap();
        age();
        // git says that the repo belongs to somebody else
        strict.other_owner.store(true, Ordering::SeqCst);
        let why = strict.at(&repo, &["status"], Who::Press).expect_err("refused").text;
        assert!(why.contains("dubious ownership") && why.contains("git config --global --add safe.directory") && !why.contains(".git/index"), "{why}");
        strict.other_owner.store(false, Ordering::SeqCst);
        assert!(strict.at(&repo, &["status"], Who::Press).is_ok(), "the refusal was not kept");
        fs::write(repo.join(".git/index"), "no index").unwrap();
        age();
        for listed in [3, 4] {
            let why = strict.at(&repo, &["status"], Who::Press).expect_err("refused").text;
            assert!(why.contains("fatal") || why.contains("error"), "{why}");
            assert_eq!(strict.indexed.load(Ordering::SeqCst), listed);
        }
    }
}
