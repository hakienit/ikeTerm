//! The pure parts of the fence, tested on every system.

use super::*;
use crate::host_proto::SandboxSet;
use serde_json::json;
use std::fs;

struct Temp(PathBuf);

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn temp(name: &str) -> Temp {
    let dir = std::env::temp_dir().join(format!("iketerm-fence-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    Temp(fs::canonicalize(dir).unwrap())
}

fn state(off: bool, missing: Option<&str>) -> SandboxState {
    SandboxState {
        set: SandboxSet { off, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None },
        defaults: vec![],
        missing: missing.map(String::from),
        dropped: vec![],
        read_dropped: vec![],
        read_builtin: vec![],
        widened_by: vec![],
    }
}

/// A linked worktree made by hand: `<home>/wt`, its git folder under `<home>/main/.git`, which is the common one. Both are returned.
fn linked_worktree(home: &Path) -> (PathBuf, PathBuf) {
    let (folder, common) = (home.join("wt"), home.join("main/.git"));
    let own = common.join("worktrees/wt");
    for dir in [&folder, &own] {
        fs::create_dir_all(dir).unwrap();
    }
    fs::write(folder.join(".git"), format!("gitdir: {}\n", own.display())).unwrap();
    fs::write(own.join("commondir"), "../..\n").unwrap();
    fs::write(own.join("gitdir"), format!("{}\n", folder.join(".git").display())).unwrap();
    (folder, common)
}

/// The `-D` values of a `sandbox-exec` fence, in the order of their numbers, and the profile.
fn params(fence: &Fence) -> (Vec<PathBuf>, String) {
    let args: Vec<String> = fence.args.iter().map(|a| a.to_str().unwrap().to_owned()).collect();
    let (text, pairs) = (args.last().unwrap().clone(), &args[..args.len() - 2]);
    assert_eq!(args[args.len() - 2], "-p");
    let values = pairs.chunks(2).enumerate().map(|(i, pair)| {
        assert_eq!(pair[0], "-D");
        PathBuf::from(pair[1].strip_prefix(&format!("P{i}=")).unwrap())
    });
    (values.collect(), text)
}

fn words(fence: &Fence) -> Vec<String> {
    fence.args.iter().map(|a| a.to_str().unwrap().to_owned()).collect()
}

fn paths(all: &[&Path]) -> Vec<PathBuf> {
    all.iter().map(|p| p.to_path_buf()).collect()
}

#[test]
fn the_lists_are_those_of_the_settings_and_a_host_that_cannot_fence_has_none() {
    let settings = json!({ "sandbox": { "filesystem": { "denyRead": ["/h"], "allowRead": ["/h/w"], "denyWrite": ["/h/d"], "allowWrite": [] } } });
    let lists = Lists::of(&settings).unwrap();
    assert_eq!(lists, Lists { deny_read: vec!["/h".into()], allow_read: vec!["/h/w".into()], deny_write: vec!["/h/d".into()], ..Lists::default() });
    assert!(Lists::of(&json!({ "permissions": {} })).is_err(), "the sandbox off");
    assert!(Lists::of(&json!({ "sandbox": { "filesystem": { "denyRead": [1], "allowRead": [], "denyWrite": [], "allowWrite": [] } } })).is_err());
    let t = temp("cannot");
    let run = RunFolders { folder: t.0.clone(), git_common: None, account: None, home: Some(t.0.join("home")), path: vec![], host_env: vec![], go_cache: None };
    for st in [state(true, None), state(false, Some("bwrap"))] {
        assert!(Lists::check(&t.0.join("data"), &run, &st, &t.0).unwrap_err().contains("fence"));
    }
}

/// `fence` itself: a port under the limit refuses it, its program is this system's own, and what is to run comes after the start mark.
#[test]
fn a_fence_refuses_a_low_port_and_runs_the_program_after_the_start_mark() {
    let t = temp("whole");
    let (home, data, tmp) = (t.0.join("home"), t.0.join("data"), t.0.join("tmp"));
    let (folder, bin) = (home.join("work"), t.0.join("bin"));
    for dir in [&folder, &data, &tmp, &bin] {
        fs::create_dir_all(dir).unwrap();
    }
    let run = RunFolders { folder, git_common: None, account: None, home: Some(home), path: vec![], host_env: vec![], go_cache: None };
    let make = |port| fence(&data, &run, &state(false, None), &tmp, &[port]);
    assert!(make(80).err().is_some_and(|e| e.contains("1024")), "a typed port under the limit");
    // Windows has no fence
    if cfg!(windows) {
        assert!(make(3000).is_err());
        return;
    }
    // WSL is not supported yet
    if cfg!(target_os = "linux") && wsl_here() {
        assert!(make(3000).is_err());
        return;
    }
    // on Linux `bwrap` is looked for on the PATH: a stub stands for it
    fs::write(bin.join("bwrap"), "").unwrap();
    crate::git::hardened::TEST_SEAM.lock().unwrap_or_else(|e| e.into_inner()).push((t.0.clone(), bin.clone(), vec![]));
    let made = make(3000);
    crate::git::hardened::TEST_SEAM.lock().unwrap_or_else(|e| e.into_inner()).retain(|(root, ..)| *root != t.0);
    let fence = made.unwrap();
    assert_eq!(fence.program, if cfg!(target_os = "macos") { PathBuf::from("/usr/bin/sandbox-exec") } else { bin.join("bwrap") });
    let cmd = fence.command(&["one".into(), "two words".into()]);
    let args: Vec<&std::ffi::OsStr> = cmd.get_args().collect();
    assert_eq!(cmd.get_program(), fence.program.as_os_str());
    assert_eq!(args.len(), fence.args.len() + 6);
    assert_eq!(args[fence.args.len()..], ["/bin/sh", "-c", MARK, "sh", "one", "two words"]);
}

#[test]
fn a_check_writes_its_folder_and_nothing_of_git_or_claude() {
    let t = temp("check");
    let (home, data, tmp) = (t.0.join("home"), t.0.join("data"), t.0.join("tmp"));
    let folder = home.join("work");
    for dir in [&folder.join(".git"), &folder.join(".claude"), &data, &tmp] {
        fs::create_dir_all(dir).unwrap();
    }
    let run = RunFolders { folder: folder.clone(), git_common: None, account: None, home: Some(home.clone()), path: vec![], host_env: vec![], go_cache: None };
    // Windows has no fence: `settings` makes no lists for one there
    if cfg!(windows) {
        return;
    }
    let lists = Lists::check(&data, &run, &state(false, None), &tmp).unwrap();
    assert!(lists.deny_read.contains(&home));
    assert_eq!(lists.own, [folder.clone(), tmp.clone()]);
    for p in [&folder, &tmp] {
        assert!(lists.allow_write.contains(p) && lists.allow_read.contains(p), "{p:?}");
    }
    for name in [".git", ".claude", ".mcp.json"] {
        assert!(lists.deny_write.contains(&folder.join(name)), "{name}");
    }
    assert!(!lists.allow_write.contains(&folder.join(".claude")));
}

#[test]
fn only_fenced_runs_do_not_refuse_a_check_for_the_accounts_claude_settings() {
    // Windows has no fence
    if cfg!(windows) {
        return;
    }
    let t = temp("only-fenced");
    let (home, data, tmp) = (t.0.join("home"), t.0.join("data"), t.0.join("tmp"));
    let folder = home.join("work");
    for dir in [&folder, &home.join(".claude"), &data, &tmp] {
        fs::create_dir_all(dir).unwrap();
    }
    fs::write(home.join(".claude/settings.json"), r#"{"sandbox":{"enabled":false}}"#).unwrap();
    let run = RunFolders { folder, git_common: None, account: None, home: Some(home), path: vec![], host_env: vec![], go_cache: None };
    let mut st = state(false, None);
    st.set.only_fenced = true;
    assert!(sandbox::settings(&data, &run, &st).is_err(), "a run is refused");
    Lists::check(&data, &run, &st, &tmp).unwrap();
}

#[test]
fn a_linked_worktree_reads_the_shared_git_folder_and_shuts_writes_to_it() {
    // Windows has no fence
    if cfg!(windows) {
        return;
    }
    let t = temp("worktree");
    let (home, data, tmp) = (t.0.join("home"), t.0.join("data"), t.0.join("tmp"));
    for dir in [&data, &tmp] {
        fs::create_dir_all(dir).unwrap();
    }
    let (folder, common) = linked_worktree(&home);
    let run = RunFolders { folder, git_common: None, account: None, home: Some(home), path: vec![], host_env: vec![], go_cache: None };
    let lists = Lists::check(&data, &run, &state(false, None), &tmp).unwrap();
    assert!(lists.allow_read.contains(&common) && !lists.allow_write.contains(&common), "{lists:?}");
    assert!(lists.deny_write.contains(&common) && lists.deny_write.contains(&common.join("worktrees/wt")), "{lists:?}");
}

/// Everything of the profile that no path decides, word for word.
#[test]
fn the_fixed_rules_of_the_profile_are_these() {
    let lists = Lists { allow_write: paths(&[Path::new("/h/w")]), own: paths(&[Path::new("/h/w")]), ..Lists::default() };
    let text = params(&profile(&lists, &[1234]).unwrap()).1;
    let expected = r#"(version 1)
(deny default)
; a program starts, and starts others; it sees and signals only what is in its own fence
(allow process-fork)
(allow process-exec)
(deny process-info*)
(allow process-info* (target same-sandbox))
(allow signal (target same-sandbox))
(allow sysctl-read
  (sysctl-name "hw.activecpu")
  (sysctl-name "hw.cachelinesize")
  (sysctl-name "hw.logicalcpu")
  (sysctl-name "hw.logicalcpu_max")
  (sysctl-name "hw.memsize")
  (sysctl-name "hw.ncpu")
  (sysctl-name "hw.pagesize")
  (sysctl-name "hw.pagesize_compat")
  (sysctl-name "kern.argmax")
  (sysctl-name "kern.maxfilesperproc")
  (sysctl-name "kern.osproductversion")
  (sysctl-name "kern.osrelease")
  (sysctl-name "kern.ostype")
  (sysctl-name "kern.osversion")
  (sysctl-name "kern.version")
  (sysctl-name "kern.hostname")
  (sysctl-name "hw.machine")
)
; files are read but for what is shut below; the last rule that matches decides
(allow file-read*)
(allow file-map-executable)
(deny file-read* (subpath (param "P0")))
(allow file-read* (literal (param "P1")))
(allow file-read* (literal (param "P2")))
(allow file-read* (literal (param "P3")))
(allow file-read* (literal (param "P4")))
(allow file-read* (subpath (param "P5")))
(allow file-write-data (literal (param "P1")))
(allow file-read-metadata (literal (param "P6")))
(allow file-read-metadata (literal (param "P7")))
(allow file-read-metadata (literal (param "P8")))
(allow file-write-data (subpath (param "P5")))
(allow file-write* (subpath (param "P9")))
(deny file-write-unlink (literal (param "P9")))
; unix sockets: in the check's own folders only
(allow system-socket (socket-domain AF_UNIX))
(allow network-bind (local unix-socket (subpath (param "P9"))))
(allow network-inbound (local unix-socket (subpath (param "P9"))))
(allow network-outbound (remote unix-socket (subpath (param "P9"))))
(allow network-bind (local ip "localhost:1234"))
(allow network-inbound (local ip "localhost:1234"))
(allow network-outbound (remote ip "localhost:1234"))
"#;
    assert_eq!(text, expected);
}

#[test]
fn the_profile_holds_numbered_names_and_no_path() {
    let odd = "/h/a \"b\" (c)\n(allow default) ;";
    let lists = Lists { deny_read: vec!["/h".into()], allow_read: vec![odd.into()], allow_write: vec![odd.into()], own: vec![odd.into()], ..Lists::default() };
    let fence = profile(&lists, &[]).unwrap();
    assert_eq!(fence.program, Path::new("/usr/bin/sandbox-exec"));
    let (values, text) = params(&fence);
    assert!(text.starts_with("(version 1)\n(deny default)\n"));
    assert!(!text.contains("/h") && !text.contains("allow default") && !text.contains("/dev"), "{text}");
    assert!(values.contains(&PathBuf::from(odd)));
    let named = text.matches("(param \"P").count();
    assert!(named >= values.len() && (0..values.len()).all(|i| text.contains(&format!("(param \"P{i}\")"))));
    // nothing is named that the design does not name
    for word in ["mach-lookup", "appleevent", "lsopen", "localhost", "network*", "user-preference", "ipc-", "iokit"] {
        assert!(!text.contains(word), "{word}");
    }
}

#[test]
fn the_most_specific_path_is_the_last_rule_and_shut_beats_open_on_one_path() {
    let (home, folder, secret) = (Path::new("/h"), Path::new("/h/w"), Path::new("/h/w/s"));
    let lists = Lists { deny_read: paths(&[home, secret]), allow_read: paths(&[folder, home]), allow_write: paths(&[folder]), deny_write: paths(&[Path::new("/h/w/.git")]), ..Lists::default() };
    let (values, text) = params(&profile(&lists, &[]).unwrap());
    let rules = |operation: &str| -> Vec<(bool, PathBuf)> {
        text.lines()
            .filter_map(|line| {
                let (verb, rest) = line.strip_prefix('(')?.split_once(' ')?;
                let at: usize = rest.strip_prefix(operation)?.strip_prefix(" (subpath (param \"P")?.split('"').next()?.parse().ok()?;
                Some((verb == "deny", values[at].clone()))
            })
            .collect()
    };
    let read = rules("file-read*");
    // `/dev` is shut after every list, and then only its five names are opened
    assert_eq!(read, [(false, home.into()), (true, home.into()), (false, folder.into()), (true, secret.into()), (true, "/dev".into()), (false, "/dev/fd".into())]);
    // what may not be read inside a written folder may not be written, and the folders on the way there stay put
    assert_eq!(rules("file-write*"), [(false, folder.into()), (true, Path::new("/h/w/.git").into()), (true, secret.into())]);
    assert!(text.contains("(deny file-write-unlink (literal (param"));
    let way = text.lines().find(|l| l.starts_with("(allow file-read-metadata")).unwrap();
    assert!(way.contains(&format!("P{}\"", values.iter().position(|p| p == home).unwrap())));
}

/// The paths of the rules that start with `rule`, in the order they are read.
fn named(fence: &Fence, rule: &str) -> Vec<PathBuf> {
    let (values, text) = params(fence);
    text.lines().filter_map(|l| l.strip_prefix(rule)?.strip_prefix(" (param \"P")?.split('"').next()?.parse::<usize>().ok()).map(|at| values[at].clone()).collect()
}

#[test]
fn of_dev_only_five_names_are_read() {
    let lists = Lists { allow_read: vec!["/dev".into()], ..Lists::default() };
    let fence = profile(&lists, &[]).unwrap();
    // the deny comes after the list's own rule, and what follows it are the five: no read rule is later
    let text = params(&fence).1;
    let rules: Vec<&str> = text.lines().filter(|l| l.contains(" file-read* (")).collect();
    let deny = rules.iter().position(|l| l.starts_with("(deny")).unwrap();
    assert_eq!((deny, rules.len() - deny), (1, 6), "{text}");
    assert_eq!(named(&fence, "(deny file-read* (subpath"), [PathBuf::from("/dev")]);
    let five: Vec<PathBuf> = ["/dev/null", "/dev/zero", "/dev/random", "/dev/urandom"].iter().map(PathBuf::from).collect();
    assert_eq!(named(&fence, "(allow file-read* (literal"), five);
    assert_eq!(named(&fence, "(allow file-read* (subpath"), [PathBuf::from("/dev"), PathBuf::from("/dev/fd")]);
    // the standard streams: their names are looked up, and their descriptors are written
    let streams: Vec<PathBuf> = ["/dev/stdin", "/dev/stdout", "/dev/stderr"].iter().map(PathBuf::from).collect();
    assert_eq!(named(&fence, "(allow file-read-metadata (literal"), streams);
    assert_eq!(named(&fence, "(allow file-write-data (literal"), [PathBuf::from("/dev/null")]);
    assert_eq!(named(&fence, "(allow file-write-data (subpath"), [PathBuf::from("/dev/fd")]);
}

#[test]
fn a_written_folder_stays_where_it_is() {
    let lists = Lists { allow_write: paths(&[Path::new("/h/w"), Path::new("/h/w/a/inner"), Path::new("/h/cache")]), ..Lists::default() };
    let held = named(&profile(&lists, &[]).unwrap(), "(deny file-write-unlink (literal");
    assert_eq!(held, paths(&[Path::new("/h/cache"), Path::new("/h/w"), Path::new("/h/w/a"), Path::new("/h/w/a/inner")]));
    // in `bwrap` each is a mount point of its own, also one inside another
    let all = words(&bwrap(&lists, Path::new("/h/w")).unwrap());
    for folder in ["/h/w", "/h/w/a/inner", "/h/cache"] {
        assert!(all.windows(3).any(|w| w == ["--bind-try", folder, folder]), "{folder} {all:?}");
    }
}

#[test]
fn bwrap_mounts_the_nix_store_and_profiles() {
    let all = words(&bwrap(&Lists::default(), Path::new("/h/w")).unwrap());
    for folder in ["/nix/store", "/nix/var/nix/profiles"] {
        assert!(all.windows(3).any(|w| w == ["--ro-bind-try", folder, folder]), "{folder} {all:?}");
    }
    assert!(!all.iter().any(|a| a == "/nix" || a == "/nix/var"), "{all:?}");
}

#[test]
fn bwrap_shows_an_empty_local_var() {
    assert_eq!(EMPTY, ["/usr/local/var"]);
    let t = temp("local-var");
    let usr = t.0.join("usr");
    let var = usr.join("local").join("var");
    fs::create_dir_all(&var).unwrap();
    fs::write(var.join("x"), "x").unwrap();
    let (usr, var) = (usr.to_str().unwrap(), var.to_str().unwrap());
    let make = || words(&bwrap_over(&Lists::default(), Path::new("/h/w"), &[usr], &[var]).unwrap());
    let all = make();
    let pair = |flag: &str, path: &str| all.windows(2).position(|w| w == [flag, path]).unwrap_or_else(|| panic!("{flag} {path} {all:?}"));
    let last_mount = all.iter().rposition(|a| ["--ro-bind-try", "--bind-try", "--ro-bind", "--tmpfs"].contains(&a.as_str())).unwrap();
    assert!(pair("--ro-bind-try", usr) < pair("--tmpfs", var) && last_mount < pair("--remount-ro", var), "{all:?}");
    // without the folder nothing names it
    fs::remove_dir_all(var).unwrap();
    assert!(!make().iter().any(|a| a == var), "{:?}", make());
}

/// Which folders are shown empty follows the real path of the one asked for.
#[cfg(unix)]
#[test]
fn bwrap_shows_the_local_var_empty_where_a_system_folder_has_it() {
    use std::os::unix::fs::symlink;
    let t = temp("local-var-links");
    let root = fs::canonicalize(&t.0).unwrap();
    let at = |p: &str| root.join(p).to_str().unwrap().to_owned();
    let dirs = |all: &[&str]| all.iter().for_each(|p| fs::create_dir_all(root.join(p)).unwrap());
    let link = |to: &str, from: &str| symlink(root.join(to), root.join(from)).unwrap();
    let emptied = |system: &[&str], var: &str| {
        let system: Vec<String> = system.iter().map(|p| at(p)).collect();
        let system: Vec<&str> = system.iter().map(String::as_str).collect();
        let all = words(&bwrap_over(&Lists::default(), Path::new("/h/w"), &system, &[&at(var)]).unwrap());
        let mut got: Vec<String> = all.windows(2).filter(|w| w[0] == "--tmpfs" && w[1] != "/tmp").map(|w| w[1].clone()).collect();
        got.sort();
        got
    };
    // `local` leads out of what is mounted, and there is a `var` there
    dirs(&["a/usr", "a/elsewhere/var"]);
    link("a/elsewhere", "a/usr/local");
    assert_eq!(emptied(&["a/usr"], "a/usr/local/var"), Vec::<String>::new());
    // `opt` leads to `local`: the same folder is seen there too
    dirs(&["b/usr/local/var"]);
    link("b/usr/local", "b/opt");
    assert_eq!(emptied(&["b/usr", "b/opt"], "b/usr/local/var"), [at("b/opt/var"), at("b/usr/local/var")]);
    // `var` is a link: out of what is mounted, or to another folder in it
    dirs(&["c/usr/local", "c/data", "d/usr/local", "d/usr/share/data"]);
    link("c/data", "c/usr/local/var");
    link("d/usr/share/data", "d/usr/local/var");
    assert_eq!(emptied(&["c/usr"], "c/usr/local/var"), Vec::<String>::new());
    assert_eq!(emptied(&["d/usr"], "d/usr/local/var"), [at("d/usr/share/data")]);
}

/// A folder of the owner's list inside the emptied one is still shown, and nothing beside it.
#[test]
fn bwrap_reads_a_listed_folder_inside_the_empty_local_var() {
    let t = temp("local-var-listed");
    let usr = t.0.join("usr");
    let var = usr.join("local").join("var");
    let keep = var.join("keep");
    fs::create_dir_all(&keep).unwrap();
    fs::create_dir_all(var.join("other")).unwrap();
    let lists = Lists { allow_read: vec![keep.clone()], ..Lists::default() };
    let (usr, var, keep) = (usr.to_str().unwrap(), var.to_str().unwrap(), keep.to_str().unwrap());
    let all = words(&bwrap_over(&lists, Path::new("/h/w"), &[usr], &[var]).unwrap());
    let pair = |flag: &str, path: &str| all.windows(2).position(|w| w == [flag, path]).unwrap_or_else(|| panic!("{flag} {path} {all:?}"));
    assert!(pair("--tmpfs", var) < pair("--ro-bind-try", keep) && pair("--ro-bind-try", keep) < pair("--remount-ro", var), "{all:?}");
    assert!(!all.iter().any(|a| a.ends_with("other")), "{all:?}");
}

#[test]
fn wsl_is_told_by_its_kernel_or_its_marks() {
    for (release, marks) in [("5.15.153.1-microsoft-standard-WSL2", false), ("4.4.0-19041-Microsoft", false), ("6.8.0-45-generic", true)] {
        assert!(wsl(release, marks), "{release} {marks}");
    }
    for release in ["6.8.0-45-generic", "6.8.0-1017-azure"] {
        assert!(!wsl(release, false), "{release}");
    }
}

#[cfg(unix)]
#[test]
fn a_temporary_folder_that_is_a_link_gets_no_fence() {
    let t = temp("tmp-link");
    let (home, data, real, link) = (t.0.join("home"), t.0.join("data"), t.0.join("tmp"), t.0.join("tmp-link"));
    let folder = home.join("work");
    for dir in [&folder.join(".git"), &folder.join(".claude"), &data, &real] {
        fs::create_dir_all(dir).unwrap();
    }
    std::os::unix::fs::symlink(&real, &link).unwrap();
    let run = RunFolders { folder, git_common: None, account: None, home: Some(home), path: vec![], host_env: vec![], go_cache: None };
    assert!(Lists::check(&data, &run, &state(false, None), &link).unwrap_err().contains("is a link"));
    assert!(Lists::check(&data, &run, &state(false, None), &real).is_ok());
}

/// The proxy's port is one way out and nothing else; without a proxy the fence is as it was.
#[test]
fn the_way_to_the_proxy_is_one_rule_out() {
    let was: Vec<std::ffi::OsString> = ["-D", "P0=/h", "-p", "(version 1)\n(deny default)\n"].map(Into::into).to_vec();
    let mac = cfg!(target_os = "macos");
    let mut fence = Fence { program: "/usr/bin/sandbox-exec".into(), args: was.clone(), absent: vec![] };
    // a port that is typed, and a socket nothing takes into the fence yet: refused, and no rule
    assert!(fence.reach_proxy(&Way::Port(4000), &[3000, 4000]).is_err());
    assert!(fence.reach_proxy(&Way::Socket("/t/proxy.sock".into()), &[]).is_err());
    assert_eq!(fence.args, was);
    assert_eq!(fence.reach_proxy(&Way::Port(4000), &[3000]).ok(), mac.then_some(4000));
    let mut want = was.clone();
    if mac {
        want[3].push("(allow network-outbound (remote ip \"localhost:4000\"))\n");
    }
    assert_eq!(fence.args, want);
    // on the profile as made: the text the rule is added to
    let mut fence = profile(&Lists::default(), &[]).unwrap();
    let mut want = fence.args.clone();
    assert_eq!(fence.reach_proxy(&Way::Port(4000), &[]).is_ok(), mac);
    if mac {
        let text = want.last_mut().filter(|t| t.to_str().is_some_and(|t| t.starts_with("(version 1)"))).expect("the profile is last");
        text.push("(allow network-outbound (remote ip \"localhost:4000\"))\n");
    }
    assert_eq!(fence.args, want);
}

#[test]
fn a_typed_port_is_allowed_by_its_number_only() {
    let lists = Lists::default();
    let text = params(&profile(&lists, &[1024, 65535]).unwrap()).1;
    for port in [1024, 65535] {
        for rule in ["network-bind (local", "network-inbound (local", "network-outbound (remote"] {
            assert!(text.contains(&format!("(allow {rule} ip \"localhost:{port}\"))")), "{rule} {port}");
        }
    }
    assert_eq!(text.matches("localhost:").count(), 6);
    assert!(!text.contains("localhost:*"));
    let many: Vec<u16> = (2000..2021).collect();
    assert!(profile(&lists, &many[..20]).is_ok());
    assert!(profile(&lists, &many).is_err());
    assert!(profile(&lists, &[1023]).is_err());
}

#[test]
fn a_path_that_is_no_absolute_text_refuses_the_fence() {
    for bad in ["relative/folder", "", "/h/\u{fffd}"] {
        let lists = Lists { allow_read: vec![bad.into()], ..Lists::default() };
        assert!(profile(&lists, &[]).is_err(), "{bad:?}");
        assert!(bwrap(&lists, Path::new("/")).is_err(), "{bad:?}");
    }
}

#[test]
fn bwrap_mounts_a_folder_before_what_it_holds_and_shuts_what_is_shut() {
    let t = temp("bwrap");
    let (home, folder) = (t.0.join("home"), t.0.join("home").join("work"));
    let (git, secret, key) = (folder.join(".git"), folder.join("secrets"), folder.join("key"));
    for dir in [&git, &secret] {
        fs::create_dir_all(dir).unwrap();
    }
    fs::write(&key, "k").unwrap();
    let lists = Lists {
        deny_read: vec![home.clone(), secret.clone(), key.clone()],
        allow_read: vec![folder.clone()],
        allow_write: vec![folder.clone()],
        deny_write: vec![git.clone(), folder.join(".claude").join("settings.json"), home.join("elsewhere")],
        own: vec![],
    };
    let fence = bwrap(&lists, &folder).unwrap();
    let all = words(&fence);
    let line = all.join("\u{1}");
    let has = |some: &[&str]| line.contains(&some.join("\u{1}"));
    let text = |p: &Path| p.to_str().unwrap().to_owned();
    assert!(has(&["--new-session", "--die-with-parent", "--unshare-net", "--unshare-pid", "--unshare-ipc"]));
    assert!(has(&["--ro-bind-try", "/usr", "/usr"]) && !all.iter().any(|a| a == "/run" || a == "--share-net"));
    // home is not there at all; the folder is, and is written
    assert!(!all.contains(&text(&home)) && has(&["--bind-try", &text(&folder), &text(&folder)]));
    assert!(has(&["--ro-bind", &text(&git), &text(&git)]));
    assert!(has(&["--tmpfs", &text(&secret)]) && has(&["--ro-bind", "/dev/null", &text(&key)]));
    // a name that is not there: its first missing part is taken, and remembered
    let gone = folder.join(".claude");
    assert!(has(&["--ro-bind", "/dev/null", &text(&gone)]));
    assert_eq!(fence.absent, [gone]);
    let at = |word: &str| all.iter().position(|a| a == word).unwrap();
    assert!(at("--remount-ro") > at("/dev/null"), "after the last mount");
    assert_eq!(&all[all.len() - 3..], ["--chdir".to_owned(), text(&folder), "--".to_owned()]);
}

#[cfg(unix)]
#[test]
fn bwrap_refuses_a_shut_name_that_is_a_link_in_a_written_folder() {
    let t = temp("link");
    let folder = t.0.join("work");
    fs::create_dir_all(folder.join("real")).unwrap();
    std::os::unix::fs::symlink("real", folder.join(".claude")).unwrap();
    let lists = Lists { allow_write: vec![folder.clone()], deny_write: vec![folder.join(".claude")], ..Lists::default() };
    assert!(bwrap(&lists, &folder).is_err());
}

#[cfg(unix)]
#[test]
fn a_started_program_holds_the_mark_and_nothing_else_of_the_host() {
    use std::os::fd::AsRawFd;
    let held = fs::File::open("/dev/null").unwrap();
    // SAFETY: a plain call on a descriptor of this test.
    unsafe { libc::fcntl(held.as_raw_fd(), libc::F_SETFD, 0) };
    let look = format!("[ -e /dev/fd/{} ] && exit 7; [ -e /dev/fd/3 ] && exit 8; exit 0", held.as_raw_fd());
    let argv: Vec<OsString> = ["/bin/sh", "-c", look.as_str()].map(OsString::from).to_vec();
    // the mark's own text, with no fence before it
    let mut cmd = Command::new("/bin/sh");
    cmd.args(["-c", MARK, "sh"]).args(&argv);
    let (mut child, mark) = spawn(&mut cmd).unwrap();
    assert!(started(mark));
    let code = child.wait().unwrap().code();
    assert_eq!(code, Some(0), "7: the host's descriptor came along; 8: the mark's stayed open");
    let (mut child, mark) = spawn(Command::new("/bin/sh").args(["-c", "exit 0"])).unwrap();
    assert!(!started(mark), "no mark written");
    child.wait().unwrap();
    // a program that is not there: an error, or no mark
    if let Ok((mut child, mark)) = spawn(&mut Command::new("/no/such/program")) {
        assert!(!started(mark));
        child.wait().unwrap();
    }
}

#[cfg(unix)]
#[test]
fn a_program_does_not_run_when_the_mark_cannot_be_written() {
    let t = temp("mark");
    let ran = t.0.join("ran");
    // the mark's own text, with its descriptor closed before it
    let status = Command::new("/bin/sh").args(["-c", &format!("exec 3>&-; {MARK}"), "sh", "/usr/bin/touch"]).arg(&ran).stderr(std::process::Stdio::null()).status().unwrap();
    assert!(!status.success() && !ran.exists(), "{status:?}");
}

#[cfg(unix)]
#[test]
fn a_started_program_leads_a_session_of_its_own() {
    use std::process::Stdio;
    // `cat` waits on the pipe this test holds
    let (mut child, _mark) = spawn(Command::new("/bin/cat").stdin(Stdio::piped()).stdout(Stdio::null())).unwrap();
    let pid = child.id() as libc::pid_t;
    // SAFETY: a plain call about a child of this test.
    let session = unsafe { libc::getsid(pid) };
    drop(child.stdin.take());
    child.wait().unwrap();
    assert_eq!(session, pid);
}

#[cfg(unix)]
#[test]
fn a_port_something_listens_on_over_ipv6_is_taken() {
    // a machine with no IPv6 has nothing to say here
    let Ok(held) = std::net::TcpListener::bind("[::1]:0") else { return };
    let port = held.local_addr().unwrap().port();
    assert_eq!(taken(&[port]), Some(port));
}

#[cfg(unix)]
#[test]
fn a_port_something_listens_on_is_taken() {
    // with no `[::1]` to bind, every port reads as taken
    if std::net::TcpListener::bind("[::1]:0").is_err() {
        return;
    }
    // a port free on every address: the one port 0 gives on 127.0.0.1 may be in use on another
    let port = (0..100).map(|_| std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()).find(|p| taken(&[*p]).is_none()).expect("a port free on every address");
    let held = std::net::TcpListener::bind(("127.0.0.1", port)).unwrap();
    assert_eq!(taken(&[port]), Some(port));
    drop(held);
    // a program another test starts holds a copy of this test's sockets until it has started, so the port is asked until it is had once
    let until = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while taken(&[port]).is_some() {
        assert!(std::time::Instant::now() < until, "{port} stays taken");
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
}
