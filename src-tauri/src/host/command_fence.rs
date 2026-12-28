//! The fence of a check (V4-2, IKE-412; `docs/v4-quality-gates-spec.md` 10.2): the path lists a run's sandbox is told
//! (`sandbox::settings`) made into a `sandbox-exec` profile (macOS) or `bwrap` arguments (Linux), the start mark, and the session and
//! descriptors a fenced program starts with. There is no fence on Windows.
//!
//! A path is data: it reaches `sandbox-exec` by `-D` and `(param …)` and `bwrap` as an argument of its own, never inside the profile's text.

use crate::git::hardened::{clean_path, find_program};
use crate::host::command_filter::filter;
use crate::host::command_proxy::Way;
use crate::host::runtime::claude::sandbox::{self, RunFolders};
use crate::host_proto::SandboxState;
use crate::lang::tr;
use serde_json::Value;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Command;

/// At most this many ports are typed for a list of checks, none under `MIN_PORT`.
pub const MAX_PORTS: usize = 20;
pub const MIN_PORT: u16 = 1024;

/// The fixed text that runs first inside the fence: one byte to the descriptor of the start mark, which is closed, then the program from
/// the arguments. No text of the owner is part of it.
const MARK: &str = r#"printf . >&3 && exec 3>&- && exec "$@""#;
/// Linux: in front of the start mark, when the fence has a way to the proxy. `"$1"` is the real path of the check's temporary folder, `"$2"`
/// that of `socat`, `"$3"` the port. `socat` listens on the port inside the fence and carries each connection to `proxy.sock` in that
/// folder; the rest of the line runs only once the proxy itself has answered there.
const CARRY: &str = r#"(cd "$1" && { "$2" -t 300 "TCP4-LISTEN:$3,bind=127.0.0.1,fork" UNIX-CONNECT:proxy.sock </dev/null >/dev/null 2>&1 3>&- & }) &&
case "$(printf 'CONNECT 127.0.0.1:443 HTTP/1.1\r\n\r\n' | "$2" -t 5 -T 5 - "TCP4:127.0.0.1:$3,retry=50,interval=0.1" 2>/dev/null 3>&-)" in
"HTTP/1.1 403 "*) shift 3 && exec "$@" ;;
*) exit 1 ;;
esac"#;
#[cfg(unix)]
const MARK_FD: i32 = 3;
/// The descriptor `bwrap` reads its filter from.
const FILTER_FD: i32 = 4;

/// The system folders that are there at all inside `bwrap`. `/run`, where the sockets of Docker and of the desktop session lie, is not. Of
/// Nix there are its store and its profiles.
const SYSTEM: [&str; 11] = ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/libx32", "/etc", "/opt", "/nix/store", "/nix/var/nix/profiles"];
/// Shown empty inside `bwrap`, though it lies under one of `SYSTEM`.
const EMPTY: [&str; 1] = ["/usr/local/var"];

/// What the C library and the runtimes read of the machine as they start.
const SYSCTLS: [&str; 17] = [
    "hw.activecpu",
    "hw.cachelinesize",
    "hw.logicalcpu",
    "hw.logicalcpu_max",
    "hw.memsize",
    "hw.ncpu",
    "hw.pagesize",
    "hw.pagesize_compat",
    "kern.argmax",
    "kern.maxfilesperproc",
    "kern.osproductversion",
    "kern.osrelease",
    "kern.ostype",
    "kern.osversion",
    // for Node's `os` module, `uname`
    "kern.version",
    "kern.hostname",
    "hw.machine",
];

/// What a check may read and write. The most specific path decides; of two that say otherwise about one path, the one that shuts.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Lists {
    pub deny_read: Vec<PathBuf>,
    pub allow_read: Vec<PathBuf>,
    pub deny_write: Vec<PathBuf>,
    pub allow_write: Vec<PathBuf>,
    /// The check's own folders: the only ones a unix socket is made or reached in (macOS).
    pub own: Vec<PathBuf>,
}

/// A fence ready to start a program in.
#[derive(Debug, Default)]
pub struct Fence {
    pub program: PathBuf,
    /// Everything before the program that runs inside.
    pub args: Vec<OsString>,
    /// `bwrap`: names that were not there as the arguments were made, and may be left behind as mount points.
    pub absent: Vec<PathBuf>,
    /// Linux: what `bwrap` reads at `FILTER_FD`.
    pub filter: Option<Vec<u8>>,
    /// Linux: the real path of `socat` and of the check's temporary folder, when a way to the proxy can be made. `None`: there is none.
    pub carrier: Option<(PathBuf, PathBuf)>,
}

pub(super) fn refuse(why: &str) -> String {
    tr(format!("không dựng được hàng rào: {why}"), format!("no fence could be built: {why}"))
}

impl Lists {
    /// `sandbox.filesystem` of the settings of a run. Settings without a fence have none.
    pub fn of(settings: &Value) -> Result<Lists, String> {
        let list = |name: &str| -> Result<Vec<PathBuf>, String> {
            let all = settings["sandbox"]["filesystem"][name].as_array().ok_or_else(|| refuse(&format!("no `{name}` list")))?;
            all.iter().map(|v| v.as_str().map(PathBuf::from).ok_or_else(|| refuse(&format!("`{name}` holds something that is no path")))).collect()
        };
        Ok(Lists { deny_read: list("denyRead")?, allow_read: list("allowRead")?, deny_write: list("denyWrite")?, allow_write: list("allowWrite")?, own: vec![] })
    }

    /// The lists of one check: those of a run in the folder, with the folder and the check's temporary folder writable, and stricter than a
    /// run: nothing of git, `.claude` or `.mcp.json` is written. A host that cannot fence builds no lists.
    pub fn check(data: &Path, run: &RunFolders, st: &SandboxState, tmp: &Path) -> Result<Lists, String> {
        // the settings of a host that cannot fence skip their refusals: never a fence from them
        if !sandbox::fences(st) {
            return Err(refuse("this host cannot fence"));
        }
        let mut lists = Lists::of(&of_a_run(data, run, st)?)?;
        let real = |p: &Path| std::fs::canonicalize(p).map_err(|e| refuse(&format!("{}: {e}", p.display())));
        // the temporary folder is a folder of its own, never a link
        if tmp.symlink_metadata().is_ok_and(|m| m.file_type().is_symlink()) {
            return Err(refuse(&format!("{} is a link", tmp.display())));
        }
        let (folder, tmp) = (real(&run.folder)?, real(tmp)?);
        // on Linux a run writes `.claude`
        lists.allow_write.retain(|p| *p != folder.join(".claude"));
        for own in [&folder, &tmp] {
            lists.allow_read.push(own.clone());
            lists.allow_write.push(own.clone());
            lists.own.push(own.clone());
        }
        lists.deny_write.extend([".git", ".claude", ".mcp.json"].map(|n| folder.join(n)));
        // a linked worktree: its git folder and the shared one. Naming one more folder here only shuts more.
        if let Ok((_, gitdir, common)) = crate::git::hardened::git_dirs(&folder) {
            lists.deny_write.extend([gitdir, common].into_iter().filter_map(|p| std::fs::canonicalize(p).ok()));
        }
        Ok(lists)
    }

    /// The lists ready to be written down: every path absolute and text, its real path beside it, and what may not be read inside a folder
    /// that is written may not be written either (else it could be moved to a name that is read).
    fn ready(&self) -> Result<Lists, String> {
        let real = |list: &[PathBuf]| -> Result<Vec<PathBuf>, String> {
            let mut out: Vec<PathBuf> = vec![];
            for p in list {
                if !p.has_root() || p.to_str().is_none_or(|t| t.contains('\u{fffd}')) {
                    return Err(refuse(&format!("{} is not an absolute path in text", p.display())));
                }
                for q in [Some(p.clone()), std::fs::canonicalize(p).ok()].into_iter().flatten() {
                    if q.to_str().is_none() {
                        return Err(refuse(&format!("{} is not an absolute path in text", q.display())));
                    }
                    if !out.contains(&q) {
                        out.push(q);
                    }
                }
            }
            Ok(out)
        };
        let mut l = Lists { deny_read: real(&self.deny_read)?, allow_read: real(&self.allow_read)?, deny_write: real(&self.deny_write)?, allow_write: real(&self.allow_write)?, own: real(&self.own)? };
        let inside: Vec<PathBuf> = l.deny_read.iter().filter(|p| l.allow_write.iter().any(|w| p.starts_with(w)) && !l.deny_write.contains(p)).cloned().collect();
        l.deny_write.extend(inside);
        Ok(l)
    }
}

/// The settings of a run in the folder, which a check's lists and domains are read from.
fn of_a_run(data: &Path, run: &RunFolders, st: &SandboxState) -> Result<Value, String> {
    // "only fenced runs" refuses an account whose Claude settings widen a run's fence: this fence never reads that file
    let mut st = st.clone();
    st.set.only_fenced = false;
    sandbox::settings(data, run, &st)
}

/// What a run in the folder may reach on the network: the check's proxy takes these domains and no other.
#[cfg_attr(not(unix), allow(dead_code))] // only a unix check reaches a proxy
pub fn domains(data: &Path, run: &RunFolders, st: &SandboxState) -> Result<Vec<String>, String> {
    let settings = of_a_run(data, run, st)?;
    let all = settings["sandbox"]["network"]["allowedDomains"].as_array().ok_or_else(|| refuse("no `allowedDomains` list"))?;
    Ok(all.iter().filter_map(|d| d.as_str().map(String::from)).collect())
}

/// `open` and `shut` as rules in the order they are read: a deeper path after the folder that holds it, shut after open on one path.
fn by_depth<'a>(open: &'a [PathBuf], shut: &'a [PathBuf]) -> Vec<(&'a Path, bool)> {
    let mut all: Vec<(&Path, bool)> = open.iter().map(|p| (p.as_path(), false)).chain(shut.iter().map(|p| (p.as_path(), true))).collect();
    all.sort_by_key(|(p, shut)| (p.components().count(), *shut, p.to_path_buf()));
    all
}

/// The ports typed for a list: at most `MAX_PORTS`, none under `MIN_PORT`.
fn typed(ports: &[u16]) -> Result<(), String> {
    if ports.len() > MAX_PORTS || ports.iter().any(|p| *p < MIN_PORT) {
        return Err(refuse(&format!("at most {MAX_PORTS} ports, each from {MIN_PORT} to 65535")));
    }
    Ok(())
}

/// The `sandbox-exec` fence (macOS): nothing is open that is not named. `ports` are the typed ones, each allowed by its number.
pub fn profile(lists: &Lists, ports: &[u16]) -> Result<Fence, String> {
    typed(ports)?;
    let lists = lists.ready()?;
    let mut params: Vec<PathBuf> = vec![];
    // the name in the profile of a path: the profile holds these names only
    let mut name = |p: &Path| {
        let at = params.iter().position(|q| q == p).unwrap_or_else(|| {
            params.push(p.to_path_buf());
            params.len() - 1
        });
        format!("(param \"P{at}\")")
    };
    let mut text = String::from(
        "(version 1)\n\
         (deny default)\n\
         ; a program starts, and starts others; it sees and signals only what is in its own fence\n\
         (allow process-fork)\n\
         (allow process-exec)\n\
         (deny process-info*)\n\
         (allow process-info* (target same-sandbox))\n\
         (allow signal (target same-sandbox))\n",
    );
    text += &format!("(allow sysctl-read\n{})\n", SYSCTLS.map(|n| format!("  (sysctl-name \"{n}\")\n")).concat());
    text += "; files are read but for what is shut below; the last rule that matches decides\n(allow file-read*)\n(allow file-map-executable)\n";
    for (p, shut) in by_depth(&lists.allow_read, &lists.deny_read) {
        let verb = if shut { "deny" } else { "allow" };
        text += &format!("({verb} file-read* (subpath {}))\n", name(p));
    }
    // the folders on the way to an open folder inside a shut one: their names are looked up, not listed
    let mut ways: Vec<&Path> = vec![];
    for open in &lists.allow_read {
        for above in open.ancestors().skip(1) {
            if lists.deny_read.iter().any(|shut| above.starts_with(shut)) && !ways.contains(&above) {
                ways.push(above);
            }
        }
    }
    ways.sort();
    for way in ways {
        text += &format!("(allow file-read-metadata (literal {}))\n", name(way));
    }
    // after every other read rule: of `/dev` these and no other
    text += &format!("(deny file-read* (subpath {}))\n", name(Path::new("/dev")));
    for device in ["/dev/null", "/dev/zero", "/dev/random", "/dev/urandom"] {
        text += &format!("(allow file-read* (literal {}))\n", name(Path::new(device)));
    }
    text += &format!("(allow file-read* (subpath {}))\n", name(Path::new("/dev/fd")));
    text += &format!("(allow file-write-data (literal {}))\n", name(Path::new("/dev/null")));
    // the standard streams open by their names: the name is looked up, the descriptor it stands for is written
    for stream in ["/dev/stdin", "/dev/stdout", "/dev/stderr"] {
        text += &format!("(allow file-read-metadata (literal {}))\n", name(Path::new(stream)));
    }
    text += &format!("(allow file-write-data (subpath {}))\n", name(Path::new("/dev/fd")));
    for (p, shut) in by_depth(&lists.allow_write, &lists.deny_write) {
        let verb = if shut { "deny" } else { "allow" };
        text += &format!("({verb} file-write* (subpath {}))\n", name(p));
    }
    // a written folder stays where it is, and so does a folder on the way to it or to a shut path
    let mut held: Vec<&Path> = lists.allow_write.iter().map(PathBuf::as_path).collect();
    for path in lists.deny_write.iter().chain(&lists.allow_write) {
        for above in path.ancestors().skip(1) {
            if lists.allow_write.iter().any(|w| above.starts_with(w)) && !held.contains(&above) {
                held.push(above);
            }
        }
    }
    held.sort();
    for p in held {
        text += &format!("(deny file-write-unlink (literal {}))\n", name(p));
    }
    if !lists.own.is_empty() {
        text += "; unix sockets: in the check's own folders only\n(allow system-socket (socket-domain AF_UNIX))\n";
        for p in &lists.own {
            let p = name(p);
            text += &format!("(allow network-bind (local unix-socket (subpath {p})))\n(allow network-inbound (local unix-socket (subpath {p})))\n(allow network-outbound (remote unix-socket (subpath {p})))\n");
        }
    }
    // by number only: a deny after a wildcard does not hold
    for port in ports {
        text += &format!("(allow network-bind (local ip \"localhost:{port}\"))\n(allow network-inbound (local ip \"localhost:{port}\"))\n(allow network-outbound (remote ip \"localhost:{port}\"))\n");
    }
    let mut args: Vec<OsString> = vec![];
    for (i, p) in params.iter().enumerate() {
        let mut one = OsString::from(format!("P{i}="));
        one.push(p);
        args.extend(["-D".into(), one]);
    }
    args.extend(["-p".into(), text.into()]);
    Ok(Fence { program: "/usr/bin/sandbox-exec".into(), args, ..Default::default() })
}

#[derive(Clone, Copy, PartialEq)]
enum Mount {
    Read,
    Write,
    Shut,
    Hidden,
}

/// Tests: the fence of `bwrap_over` over the system folders.
#[cfg(test)]
pub fn bwrap(lists: &Lists, folder: &Path) -> Result<Fence, String> {
    bwrap_over(lists, folder, &SYSTEM, &EMPTY).map(|(fence, _)| fence)
}

/// What is seen at `path`: the last mount of it or of a folder above it.
fn seen(mounts: &[(PathBuf, Mount)], path: &Path) -> Option<Mount> {
    mounts.iter().rev().find(|(p, _)| path.starts_with(p)).map(|(_, m)| *m)
}

/// Whether `socat` can carry the check's proxy into a fence with these `mounts`; both paths are real ones. `socat` is in a folder that is
/// read only, not merely at a name shut in a written one. And the folder that holds the temporary folder `tmp` is not mounted from the
/// host, so that no temporary folder beside it is there.
fn carried(mounts: &[(PathBuf, Mount)], socat: &Path, tmp: &Path) -> bool {
    seen(mounts, socat) == Some(Mount::Read) && tmp.parent().is_some_and(|up| matches!(seen(mounts, up), None | Some(Mount::Hidden)))
}

/// The port of the way in, inside the fence: `47821`, or the next that is not typed.
fn carrier_port(typed: &[u16]) -> u16 {
    (47821..=u16::MAX).find(|port| !typed.contains(port)).unwrap_or(47821)
}

/// The `bwrap` fence (Linux): only what is mounted is there. A check has a network of its own, so typed ports open nothing.
///
/// `bwrap` over the `system` folders, with the `empty` ones shown empty, as a folder of `deny_read` is, wherever one of those folders has
/// them. With the fence, its mounts in their order.
fn bwrap_over(lists: &Lists, folder: &Path, system: &[&str], empty: &[&str]) -> Result<(Fence, Vec<(PathBuf, Mount)>), String> {
    let mut lists = lists.clone();
    // by real paths: a link may show one in a second system folder, or lead it out of all of them
    for held in empty.iter().filter_map(|p| std::fs::canonicalize(p).ok()) {
        lists.deny_read.extend(system.iter().filter_map(|s| Some(Path::new(s).join(held.strip_prefix(std::fs::canonicalize(s).ok()?).ok()?))));
    }
    let lists = lists.ready()?;
    let mut all: Vec<(PathBuf, Mount)> = system.iter().map(|p| (PathBuf::from(p), Mount::Read)).collect();
    for (list, mount) in [(&lists.allow_read, Mount::Read), (&lists.allow_write, Mount::Write), (&lists.deny_write, Mount::Shut), (&lists.deny_read, Mount::Hidden)] {
        all.extend(list.iter().map(|p| (p.clone(), mount)));
    }
    // a mount covers the ones made before it, so a folder comes before what it holds
    all.sort_by_key(|(p, mount)| (p.components().count(), *mount as u8));
    let mut args: Vec<OsString> = ["--new-session", "--die-with-parent", "--unshare-net", "--unshare-pid", "--unshare-ipc", "--seccomp", &FILTER_FD.to_string(), "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp"].map(OsString::from).to_vec();
    let mut done: Vec<(PathBuf, Mount)> = vec![];
    let (mut absent, mut hidden): (Vec<PathBuf>, Vec<PathBuf>) = (vec![], vec![]);
    for (path, mount) in all {
        let now = seen(&done, &path);
        let flag = match (mount, now) {
            (Mount::Read, None | Some(Mount::Hidden)) => Some("--ro-bind-try"),
            // also inside a written folder: a mount point stays where it is
            (Mount::Write, _) => Some("--bind-try"),
            (Mount::Shut, Some(Mount::Write)) => Some("--ro-bind"),
            (Mount::Hidden, Some(Mount::Read | Mount::Write | Mount::Shut)) => Some(""),
            _ => None,
        };
        let Some(flag) = flag else { continue };
        let mut at = path.clone();
        match mount {
            Mount::Read | Mount::Write => args.extend([flag.into(), at.clone().into(), at.clone().into()]),
            Mount::Shut | Mount::Hidden => {
                let there = at.symlink_metadata().ok();
                if there.as_ref().is_some_and(|m| m.file_type().is_symlink()) {
                    // a link cannot be covered: in a folder that is written it stays free to change, so no fence. Elsewhere what it leads to
                    // is covered by its real path.
                    if now == Some(Mount::Write) {
                        return Err(refuse(&format!("{} is a link", at.display())));
                    }
                    continue;
                }
                match there {
                    Some(_) if mount == Mount::Shut => args.extend([flag.into(), at.clone().into(), at.clone().into()]),
                    Some(m) if m.is_dir() => {
                        args.extend(["--tmpfs".into(), at.clone().into()]);
                        hidden.push(at.clone());
                    }
                    Some(_) => args.extend(["--ro-bind".into(), "/dev/null".into(), at.clone().into()]),
                    // not there, in a folder that is written: its first missing name is taken, so nothing is made below it
                    None if now == Some(Mount::Write) => {
                        while at.parent().is_some_and(|up| up.symlink_metadata().is_err()) {
                            at.pop();
                        }
                        args.extend(["--ro-bind".into(), "/dev/null".into(), at.clone().into()]);
                        absent.push(at.clone());
                    }
                    None => continue,
                }
            }
        }
        done.push((at, mount));
    }
    for at in hidden {
        args.extend(["--remount-ro".into(), at.into()]);
    }
    args.extend(["--chdir".into(), folder.into(), "--".into()]);
    Ok((Fence { program: "bwrap".into(), args, absent, filter: None, carrier: None }, done))
}

/// Whether a Linux is the one inside Windows: `release` is the name of its kernel, `marks` whether what only that one has is there.
fn wsl(release: &str, marks: bool) -> bool {
    marks || release.to_ascii_lowercase().contains("microsoft")
}

/// Why no check can ever be fenced on this Linux machine; None elsewhere. Read once per host process.
pub(super) fn never() -> Option<&'static str> {
    static NEVER: std::sync::OnceLock<Option<&'static str>> = std::sync::OnceLock::new();
    *NEVER.get_or_init(|| {
        if !cfg!(target_os = "linux") {
            return None;
        }
        let marks = ["/run/WSL", "/proc/sys/fs/binfmt_misc/WSLInterop"].iter().any(|p| Path::new(p).exists());
        never_by(std::fs::read_to_string("/proc/sys/kernel/osrelease").ok().as_deref(), marks, std::env::consts::ARCH)
    })
}

/// `release`: the kernel's name, None when it cannot be read.
fn never_by(release: Option<&str>, marks: bool, arch: &str) -> Option<&'static str> {
    let known = release.is_some_and(|r| !wsl(r, marks)) && filter(arch).is_some();
    (!known).then_some("this system is not supported yet")
}

/// The fence of one check on this system: `run` says the folder, `tmp` is the check's temporary folder, `ports` the typed ones, and `st`
/// is `sandbox::check_state`.
pub fn fence(data: &Path, run: &RunFolders, st: &SandboxState, tmp: &Path, ports: &[u16]) -> Result<Fence, String> {
    typed(ports)?;
    let lists = Lists::check(data, run, st, tmp)?;
    if cfg!(target_os = "macos") {
        profile(&lists, ports)
    } else if cfg!(target_os = "linux") {
        if let Some(why) = never() {
            return Err(refuse(why));
        }
        let folder = std::fs::canonicalize(&run.folder).map_err(|e| refuse(&e.to_string()))?;
        let (mut fence, mounts) = bwrap_over(&lists, &folder, &SYSTEM, &EMPTY)?;
        // on the login PATH, which a run gets too, and never inside the folder that is fenced
        fence.program = find_program("bwrap", &clean_path(&folder), &folder).map_err(|e| refuse(&e))?;
        fence.filter = Some(filter(std::env::consts::ARCH).ok_or_else(|| refuse("this system is not supported yet"))?);
        // looked for as `bwrap` is; without it the check is fenced all the same, with no network
        let socat = find_program("socat", &clean_path(&folder), &folder).ok().and_then(|p| std::fs::canonicalize(p).ok());
        fence.carrier = socat.zip(std::fs::canonicalize(tmp).ok()).filter(|(socat, tmp)| carried(&mounts, socat, tmp));
        Ok(fence)
    } else {
        Err(refuse("this system has no fence"))
    }
}

impl Fence {
    /// Opens the way to the check's proxy and gives the port of `127.0.0.1` to tell the check (`command_proxy::env`). macOS: one rule
    /// out to that port, none of `typed`; no bind and nothing in; the last argument is the profile. Linux: with a `carrier`, its text goes
    /// behind the `--` and carries the proxy's socket to a port inside; not used on Linux yet. An error leaves the fence as it was.
    #[cfg_attr(not(unix), allow(dead_code))] // only a unix check reaches a proxy
    pub fn reach_proxy(&mut self, way: &Way, typed: &[u16]) -> Result<u16, String> {
        let port = match way {
            Way::Port(port) if !typed.contains(port) => *port,
            Way::Port(_) => return Err(refuse("the proxy's port is one of the typed ones")),
            // asks the `carrier`, not the system
            Way::Socket(path) => {
                let (socat, tmp) = self.carrier.clone().ok_or_else(|| refuse("nothing takes the proxy's socket into the fence"))?;
                if *path != tmp.join("proxy.sock") {
                    return Err(refuse("the proxy's socket is not in the check's temporary folder"));
                }
                let port = carrier_port(typed);
                let carry: [OsString; 7] = ["/bin/sh".into(), "-c".into(), CARRY.into(), "sh".into(), tmp.into(), socat.into(), port.to_string().into()];
                self.args.extend(carry);
                return Ok(port);
            }
        };
        let profile = self.args.last_mut().filter(|_| cfg!(target_os = "macos")).ok_or_else(|| refuse("this system has no way to a proxy"))?;
        profile.push(format!("(allow network-outbound (remote ip \"localhost:{port}\"))\n"));
        Ok(port)
    }

    /// Whether a proxy would be of use: macOS always, Linux with a `carrier`.
    #[cfg_attr(not(unix), allow(dead_code))] // only a unix check reaches a proxy
    pub fn has_way(&self) -> bool {
        cfg!(target_os = "macos") || self.carrier.is_some()
    }

    /// `argv` behind the fence, after the start mark. Start it with `spawn`: without it the mark has no descriptor.
    pub fn command(&self, argv: &[OsString]) -> Command {
        let mut cmd = Command::new(&self.program);
        cmd.args(&self.args).args(["/bin/sh", "-c", MARK, "sh"]).args(argv);
        cmd
    }
}

/// Gives what `cmd` starts a session of its own, and leaves it its three standard descriptors and no other of the host but `mark` and
/// `filter`, which it gets at their numbers.
#[cfg(unix)]
pub fn session(cmd: &mut Command, mark: Option<std::os::fd::RawFd>, filter: Option<std::os::fd::RawFd>) -> std::io::Result<()> {
    use std::os::unix::process::CommandExt;
    let mut limit = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
    // SAFETY: a plain call on a struct of this function.
    if unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut limit) } != 0 {
        return Err(std::io::Error::last_os_error());
    }
    let top = limit.rlim_cur.min(1 << 20) as i32;
    // SAFETY: only calls that are safe between `fork` and `exec`.
    unsafe {
        cmd.pre_exec(move || {
            if libc::setsid() == -1 {
                return Err(std::io::Error::last_os_error());
            }
            // set, not closed: Rust's own error pipe is among them
            for fd in MARK_FD..top {
                libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC);
            }
            // both are copied out of the way before either is put: one may sit at the other's number
            let aside = |fd: Option<i32>| match fd.map(|fd| libc::fcntl(fd, libc::F_DUPFD_CLOEXEC, FILTER_FD + 1)) {
                Some(-1) => Err(std::io::Error::last_os_error()),
                copy => Ok(copy),
            };
            // should the error pipe sit at one of the numbers, a failed `exec` writes there instead, and its first byte is not the mark
            for (from, to) in [(aside(mark)?, MARK_FD), (aside(filter)?, FILTER_FD)] {
                // the copy `dup2` makes stays open over `exec`
                if let Some(from) = from
                    && libc::dup2(from, to) == -1
                {
                    return Err(std::io::Error::last_os_error());
                }
            }
            Ok(())
        });
    }
    Ok(())
}

/// Starts `cmd` in a session of its own (`session`) with the start mark, and `filter` to be read at `FILTER_FD`. The file reads the mark
/// (`started`).
#[cfg(unix)]
pub fn spawn(cmd: &mut Command, filter: Option<&[u8]>) -> std::io::Result<(std::process::Child, std::io::PipeReader)> {
    use std::os::fd::AsRawFd;
    // every end closes on `exec`: the program's own copies are made in `session`
    let (read, write) = std::io::pipe()?;
    let filter = match filter {
        Some(bytes) => {
            // written whole, which the pipe holds, and closed before the start: what reads it reads to its end
            let (from, mut to) = std::io::pipe()?;
            std::io::Write::write_all(&mut to, bytes)?;
            Some(from)
        }
        None => None,
    };
    session(cmd, Some(write.as_raw_fd()), filter.as_ref().map(AsRawFd::as_raw_fd))?;
    let child = cmd.spawn()?;
    drop(write);
    Ok((child, read))
}

/// Tests: an executable stand-in at `at`, written by a child process: Linux refuses to start a file that a child of another test still holds
/// open to write.
#[cfg(all(unix, test))]
pub fn stand_in(at: &Path, body: &str) {
    let write = r#"printf '#!/bin/sh\n%s\n' "$1" > "$2" && chmod 755 "$2""#;
    assert!(Command::new("/bin/sh").args(["-c", write, "sh", body]).arg(at).status().unwrap().success());
}

/// Tests: whether `bwrap` starts here. With `IKT_FENCE_MUST=1` a machine where it does not fails the test.
#[cfg(all(unix, test))]
pub fn bwrap_starts() -> bool {
    let done = Command::new("bwrap").args(["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-all", "true"]).output();
    let works = done.is_ok_and(|o| o.status.success());
    if !works {
        assert!(std::env::var_os("IKT_FENCE_MUST").is_none_or(|v| v != "1"), "IKT_FENCE_MUST=1 and `bwrap` does not start here");
        eprintln!("skipped: `bwrap` does not start here");
    }
    works
}

/// Tests: whether the start mark came, i.e. the fence started. No byte, or another one, and the program did not run behind it.
#[cfg(all(unix, test))]
pub fn started(mut mark: std::io::PipeReader) -> bool {
    let mut byte = [0u8];
    std::io::Read::read_exact(&mut mark, &mut byte).is_ok() && byte == *b"."
}

/// The first of `ports` that cannot be had now (macOS, right before a command): each is bound on every address of both families, without
/// `SO_REUSEADDR`, never listened on, and closed. A bind that cannot be tried counts as taken.
#[cfg(unix)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))] // only macOS opens typed ports of the machine
pub fn taken(ports: &[u16]) -> Option<u16> {
    ports.iter().copied().find(|port| !(binds(libc::AF_INET, *port) && binds(libc::AF_INET6, *port)))
}

#[cfg(unix)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))] // only macOS opens typed ports of the machine
fn binds(family: i32, port: u16) -> bool {
    // SAFETY: the address structs are zeroed, filled and passed with their own size; the socket is closed before the return.
    unsafe {
        let socket = libc::socket(family, libc::SOCK_STREAM, 0);
        if socket < 0 {
            return false;
        }
        libc::fcntl(socket, libc::F_SETFD, libc::FD_CLOEXEC);
        let bound = if family == libc::AF_INET {
            let mut at: libc::sockaddr_in = std::mem::zeroed();
            at.sin_family = libc::AF_INET as libc::sa_family_t;
            at.sin_port = port.to_be();
            libc::bind(socket, std::ptr::from_ref(&at).cast(), size_of_val(&at) as libc::socklen_t) == 0
        } else {
            let only: i32 = 1;
            let mut at: libc::sockaddr_in6 = std::mem::zeroed();
            at.sin6_family = libc::AF_INET6 as libc::sa_family_t;
            at.sin6_port = port.to_be();
            libc::setsockopt(socket, libc::IPPROTO_IPV6, libc::IPV6_V6ONLY, std::ptr::from_ref(&only).cast(), size_of_val(&only) as libc::socklen_t) == 0
                && libc::bind(socket, std::ptr::from_ref(&at).cast(), size_of_val(&at) as libc::socklen_t) == 0
        };
        libc::close(socket);
        bound
    }
}

#[cfg(test)]
#[path = "command_fence_tests.rs"]
mod tests;
