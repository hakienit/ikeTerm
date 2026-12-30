//! The runner with stand-ins: no test starts `sandbox-exec` or `bwrap`. A fence is stood for by a program that runs what it is given
//! (`env`), so the start mark is written, or by one that never writes it.

use super::*;
use crate::host_proto::{SandboxSet, SandboxState};
use std::fs;

struct Temp(PathBuf);

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn temp(name: &str) -> Temp {
    let dir = std::env::temp_dir().join(format!("iketerm-run-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("work")).unwrap();
    fs::create_dir_all(dir.join("data")).unwrap();
    Temp(fs::canonicalize(dir).unwrap())
}

fn state() -> SandboxState {
    SandboxState {
        set: SandboxSet { off: false, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None },
        defaults: vec![],
        missing: None,
        dropped: vec![],
        read_dropped: vec![],
        read_builtin: vec![],
        widened_by: vec![],
    }
}

fn words(all: &[&str]) -> Vec<String> {
    all.iter().map(|w| w.to_string()).collect()
}

#[test]
fn the_environment_of_a_check_holds_nothing_of_claude_and_only_its_own_proxy_behind_a_fence() {
    let t = temp("env");
    let (folder, data, st, argv) = (t.0.join("work"), t.0.join("data"), state(), words(&["x"]));
    let host = || -> Vec<(OsString, OsString)> {
        [("HOME", "/h"), ("USERPROFILE", "/h"), ("PATH", "/host/bin"), ("LANG", "C"), ("TMPDIR", "/host/tmp"), ("HTTP_PROXY", "http://owner:1"), ("https_proxy", "http://owner:1"), ("ANTHROPIC_BASE_URL", "https://x.invalid"), ("CLAUDE_CODE_GIT_BASH_PATH", "/b"), ("MY_FLAG", "1"), ("NOT_ASKED", "1")]
            .iter()
            .map(|(k, v)| (k.into(), v.into()))
            .collect()
    };
    let extra = words(&["MY_FLAG"]);
    let path = std::env::join_paths([Path::new("relative"), &folder.join("bin"), Path::new(if cfg!(windows) { r"C:\Windows" } else { "/usr/bin" })]).unwrap();
    let env = |fenced: bool, port| {
        let check = Check { data: &data, folder: &folder, git_common: None, argv: &argv, fence: fenced.then_some(&st), ports: &[], env_extra: &extra, limit: Duration::from_secs(1) };
        let mut cmd = Command::new("x");
        crate::pty::test_login::with(path.to_str().unwrap().to_owned(), || environment(&mut cmd, host(), &check, Path::new("/t/check"), Some(Path::new("/t/go")), port));
        cmd.get_envs().filter_map(|(k, v)| Some((k.to_str()?.to_owned(), v?.to_str()?.to_owned()))).collect::<std::collections::BTreeMap<_, _>>()
    };
    let only = env(false, None);
    for gone in ["ANTHROPIC_BASE_URL", "CLAUDE_CODE_GIT_BASH_PATH", "NOT_ASKED"] {
        assert_eq!(only.get(gone), None, "{gone}");
    }
    assert_eq!((only["MY_FLAG"].as_str(), only["TMPDIR"].as_str(), only["GOCACHE"].as_str()), ("1", "/t/check", "/t/go"));
    assert_eq!(only["HTTP_PROXY"], "http://owner:1", "with no fence the owner's proxy stays");
    let searched: Vec<PathBuf> = std::env::split_paths(&only["PATH"]).collect();
    assert_eq!(searched.len(), 1, "no relative entry and none in the folder: {searched:?}");
    #[cfg(unix)]
    {
        let behind = env(true, Some(4000));
        assert_eq!((behind["HTTP_PROXY"].as_str(), behind["https_proxy"].as_str(), behind["NO_PROXY"].as_str()), ("http://127.0.0.1:4000", "http://127.0.0.1:4000", "localhost,127.0.0.1,::1"));
        let shut = env(true, None);
        for (name, _) in crate::host::command_proxy::env(0) {
            assert_eq!(shut.get(name), None, "{name} with no way to a proxy");
        }
    }
}

/// The rest starts programs through `sh`.
#[cfg(unix)]
mod started {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    const FAST: Timing = Timing { tick: Duration::from_millis(10), drain: Duration::from_millis(300), ..TIMING };

    fn script(at: &Path, body: &str) {
        fs::create_dir_all(at.parent().unwrap()).unwrap();
        fs::write(at, format!("#!/bin/sh\n{body}\n")).unwrap();
        fs::set_permissions(at, fs::Permissions::from_mode(0o755)).unwrap();
    }

    /// A stand-in for a fence that starts: it runs what it is given, the start mark first.
    fn through() -> Result<Fence, String> {
        Ok(Fence { program: "/usr/bin/env".into(), args: vec![], ..Default::default() })
    }

    /// One that starts and never gets to what it was given.
    fn stuck(then: &str) -> Result<Fence, String> {
        Ok(Fence { program: "/bin/sh".into(), args: ["-c", then].map(OsString::from).to_vec(), ..Default::default() })
    }

    fn no_way() -> Result<(Box<dyn std::any::Any>, u16), String> {
        Err("no way".into())
    }

    struct Job<'a> {
        t: &'a Temp,
        argv: Vec<String>,
        limit: Duration,
        ports: Vec<u16>,
        timing: Timing,
    }

    fn job<'a>(t: &'a Temp, body: &str) -> Job<'a> {
        script(&t.0.join("work/run.sh"), body);
        // read by the shell, not started as a program: Linux refuses to start a file that a child of another test still holds open to write
        Job { t, argv: words(&["/bin/sh", "./run.sh"]), limit: Duration::from_secs(30), ports: vec![], timing: FAST }
    }

    impl Job<'_> {
        fn run_with(&self, fenced: bool, stop: &AtomicBool, fencing: &Fencing, reaching: &Reaching) -> Done {
            let (folder, data, st) = (self.t.0.join("work"), self.t.0.join("data"), state());
            let check = Check { data: &data, folder: &folder, git_common: None, argv: &self.argv, fence: fenced.then_some(&st), ports: &self.ports, env_extra: &[], limit: self.limit };
            run_with(&check, stop, self.timing, fencing, reaching)
        }
        fn run(&self) -> Done {
            self.run_with(false, &AtomicBool::new(false), &|_, _| unreachable!("no fence here"), &|_, _, _| unreachable!("no fence here"))
        }
    }

    fn text(done: &Done) -> String {
        String::from_utf8_lossy(&done.output.window).into_owned()
    }

    fn sha(bytes: &[u8]) -> String {
        Sha256::digest(bytes).iter().map(|x| format!("{x:02x}")).collect()
    }

    fn alive(pid: &str) -> bool {
        // SAFETY: a plain call that sends nothing.
        unsafe { libc::kill(pid.trim().parse().unwrap(), 0) == 0 }
    }

    /// Whether the process is gone within two seconds.
    fn goes(pid: &str) -> bool {
        (0..200).any(|_| {
            let gone = !alive(pid);
            if !gone {
                std::thread::sleep(Duration::from_millis(10));
            }
            gone
        })
    }

    fn left_notes(t: &Temp) -> usize {
        fs::read_dir(t.0.join("data/check-runs")).map_or(0, |d| d.count())
    }

    #[test]
    fn a_check_keeps_its_exit_code_and_both_streams_and_is_given_no_input() {
        let t = temp("exit");
        let done = job(&t, "echo out; echo err >&2; pwd; cat; echo \"$TMPDIR\"; exit 3").run();
        assert_eq!(done.ended, Ended::Exited(Some(3)));
        assert!(!done.fenced && !done.no_network && done.left.is_none());
        let said = text(&done);
        assert!(said.starts_with(&format!("out\nerr\n{}\n", t.0.join("work").display())), "{said}");
        let tmp = PathBuf::from(said.lines().last().unwrap());
        assert!(tmp.file_name().unwrap().to_string_lossy().starts_with("iketerm-check-") && !tmp.exists(), "its own temporary folder, gone after: {tmp:?}");
        assert_eq!(done.output.bytes, said.len() as u64);
        assert_eq!(done.output.hash, Some(sha(said.as_bytes())));
        assert_eq!(left_notes(&t), 0);
    }

    #[test]
    fn a_long_output_is_hashed_whole_and_its_last_part_is_held() {
        let t = temp("long");
        let done = job(&t, "head -c 200000 /dev/zero | tr '\\0' a; printf end").run();
        let mut all = vec![b'a'; 200_000];
        all.extend_from_slice(b"end");
        assert_eq!((done.output.bytes, done.output.window.len()), (200_003, WINDOW));
        assert_eq!(done.output.window, all[all.len() - WINDOW..]);
        assert_eq!(done.output.hash, Some(sha(&all)));
    }

    #[test]
    fn a_program_is_found_on_the_path_of_the_folder_or_the_check_says_it_did_not_start() {
        let t = temp("program");
        // links, so that no file of this test is written and then started; to the shell, which runs under any name, where `echo` of a
        // multi-call build (Ubuntu) refuses a name that is not its own
        fs::create_dir_all(t.0.join("bin")).unwrap();
        std::os::unix::fs::symlink("/bin/sh", t.0.join("bin/tool")).unwrap();
        let mut j = job(&t, "echo from-folder");
        let path = format!("{}:/usr/bin:/bin", t.0.join("bin").display());
        crate::pty::test_login::with(path, || {
            j.argv = words(&["tool", "-c", "echo from-path"]);
            assert_eq!(text(&j.run()), "from-path\n");
            // a name that holds a path is read from the folder
            std::os::unix::fs::symlink("/bin/sh", t.0.join("work/say")).unwrap();
            j.argv = words(&["./say", "-c", "echo from-folder"]);
            assert_eq!(text(&j.run()), "from-folder\n");
            fs::write(t.0.join("work/plain"), "echo no").unwrap();
            for missing in [&["no-such-tool"][..], &["./plain"], &["./nothing"], &[]] {
                j.argv = words(missing);
                let done = j.run();
                assert!(matches!(done.ended, Ended::NotStarted(_)), "{missing:?}: {:?}", done.ended);
                assert_eq!(done.output.hash, None);
            }
        });
    }

    /// A process that leaves the check's group and says so in the file `left`; a script waits for that file, and without `perl` never gets on.
    const LEAVES: &str = "perl -e 'setpgrp(0, 0); open(F, \">\", \"left\"); sleep 30' & echo $!\nwhile [ ! -e left ]; do sleep 0.05; done";

    /// What a check starts: one child in its group, one that left it, and a wait. Gives their numbers.
    fn starts_two() -> String {
        format!("sleep 30 & echo $!\n{LEAVES}\ntouch up\nsleep 30")
    }

    #[test]
    fn the_time_limit_and_stop_end_the_command_and_all_it_started() {
        let t = temp("end");
        let mut j = job(&t, &starts_two());
        j.limit = Duration::from_secs(3);
        let done = j.run();
        assert_eq!(done.ended, Ended::TimedOut);
        assert_eq!(text(&done).lines().count(), 2);
        assert!(!alive(text(&done).lines().nth(1).unwrap()) && done.left.is_none(), "the one that left the group is gone when the run is over");
        for pid in text(&done).lines() {
            assert!(goes(pid), "{pid} after the time limit");
        }

        j.limit = Duration::from_secs(30);
        let stop = Arc::new(AtomicBool::new(false));
        let press = stop.clone();
        let up = t.0.join("work/up");
        fs::remove_file(&up).unwrap();
        fs::remove_file(t.0.join("work/left")).unwrap();
        let presser = std::thread::spawn(move || {
            let _ = (0..1000).any(|_| {
                std::thread::sleep(Duration::from_millis(10));
                up.exists()
            });
            press.store(true, Ordering::SeqCst);
        });
        let done = j.run_with(false, &stop, &|_, _| unreachable!(), &|_, _, _| unreachable!());
        presser.join().unwrap();
        assert_eq!(done.ended, Ended::Stopped);
        assert_eq!(text(&done).lines().count(), 2);
        for pid in text(&done).lines() {
            assert!(goes(pid), "{pid} after \"Dừng\"");
        }
        assert_eq!(left_notes(&t), 0);

        // asked before the start: nothing starts
        let marker = t.0.join("work/ran");
        let done = job(&t, "touch ran").run_with(false, &AtomicBool::new(true), &|_, _| unreachable!(), &|_, _, _| unreachable!());
        assert_eq!(done.ended, Ended::Stopped);
        assert!(!marker.exists());
    }

    #[test]
    fn a_command_that_ends_by_itself_is_not_held_up_by_what_it_left() {
        let t = temp("left");
        let began = Instant::now();
        let done = job(&t, "sleep 30 & echo $!").run();
        assert_eq!(done.ended, Ended::Exited(Some(0)));
        assert!(goes(&text(&done)), "a child in its group is ended");
        // and with no note to end it by: a file stands where the notes go
        let notes = t.0.join("data/check-runs");
        let _ = fs::remove_dir(&notes);
        fs::write(&notes, "").unwrap();
        let done = job(&t, "sleep 30 & echo $!").run();
        assert!(goes(&text(&done)), "a child in its group is ended with no note");
        fs::remove_file(&notes).unwrap();
        // one that left the group holds the output: it is not waited for
        let done = job(&t, LEAVES).run();
        let pid = text(&done).trim().to_owned();
        assert_eq!(done.ended, Ended::Exited(Some(0)));
        assert!(began.elapsed() < Duration::from_secs(20), "{:?}", began.elapsed());
        assert!(alive(&pid), "it left the group, so it is still there");
        // SAFETY: a plain call on a process of this test.
        unsafe { libc::kill(pid.parse().unwrap(), libc::SIGKILL) };
    }

    #[test]
    fn a_fenced_check_runs_behind_its_start_mark_with_its_proxy_or_with_no_network() {
        let t = temp("fenced");
        let j = job(&t, "echo \"${HTTP_PROXY-none}\"; exit 5");
        let running = AtomicBool::new(false);
        let done = j.run_with(true, &running, &|_, _| through(), &|_, _, _| Ok((Box::new(()), 4000)));
        assert_eq!((&done.ended, done.fenced, done.no_network, text(&done).as_str()), (&Ended::Exited(Some(5)), true, false, "http://127.0.0.1:4000\n"));
        // an error of the way out is no failure of the fence
        let done = j.run_with(true, &running, &|_, _| through(), &|_, _, _| no_way());
        assert_eq!((&done.ended, done.fenced, done.no_network, text(&done).as_str()), (&Ended::Exited(Some(5)), true, true, "none\n"));
        // the fence is told the folder, the temporary folder and the home
        let seen = |run: &sandbox::RunFolders, tmp: &Path| {
            assert_eq!((run.folder.as_path(), run.home.clone()), (t.0.join("work").as_path(), sandbox::host_home()));
            assert!(tmp.is_dir() && fs::metadata(tmp).unwrap().permissions().mode() & 0o777 == 0o700);
            through()
        };
        assert_eq!(j.run_with(true, &running, &seen, &|_, _, _| no_way()).ended, Ended::Exited(Some(5)));
    }

    #[test]
    fn the_filter_of_a_fence_reaches_what_the_run_starts() {
        let t = temp("filter");
        let j = job(&t, "echo in");
        // a stand-in that says what is at the filter's number, then goes on to what it was given
        let fenced = |_: &sandbox::RunFolders, _: &Path| {
            let args = ["-c", "cat <&4; exec \"$@\"", "sh"].map(OsString::from).to_vec();
            Ok(Fence { program: "/bin/sh".into(), args, filter: Some(b"filter ".to_vec()), ..Default::default() })
        };
        let done = j.run_with(true, &AtomicBool::new(false), &fenced, &|_, _, _| no_way());
        assert_eq!((&done.ended, text(&done).as_str()), (&Ended::Exited(Some(0)), "filter in\n"));
    }

    #[test]
    fn a_way_in_that_never_answers_leaves_the_command_not_run() {
        let t = temp("carry-hangs");
        let (socat, hanging) = (t.0.join("socat"), t.0.join("hanging"));
        command_fence::stand_in(&socat, &format!("[ \"$2\" = 300 ] && exit 0\ntouch '{}'\nexec sleep 30", hanging.display()));
        let mut j = job(&t, "touch ran");
        let fenced = |_: &sandbox::RunFolders, tmp: &Path| {
            Ok(Fence { program: "/usr/bin/env".into(), carrier: Some((socat.clone(), tmp.to_path_buf())), ..Default::default() })
        };
        let reaching = |fence: &mut Fence, _: &sandbox::RunFolders, tmp: &Path| {
            let way = crate::host::command_proxy::Way::Socket(tmp.join("proxy.sock"));
            fence.reach_proxy(&way, &[]).map(|port| (Box::new(()) as Box<dyn std::any::Any>, port))
        };
        // "Dừng", once it hangs
        let press = Arc::new(AtomicBool::new(false));
        let presser = std::thread::spawn({
            let (press, hanging) = (press.clone(), hanging.clone());
            move || {
                assert!((0..2000).any(|_| {
                    std::thread::sleep(Duration::from_millis(10));
                    hanging.exists()
                }));
                press.store(true, Ordering::SeqCst);
            }
        });
        let done = j.run_with(true, &press, &fenced, &reaching);
        presser.join().unwrap();
        assert_eq!(done.ended, Ended::Stopped);
        // and by the time limit: no mark has come
        j.limit = Duration::from_secs(2);
        let done = j.run_with(true, &AtomicBool::new(false), &fenced, &reaching);
        assert!(matches!(done.ended, Ended::NoFence(_)), "{:?}", done.ended);
        assert!(!t.0.join("work/ran").exists());
    }

    /// Linux makes the proxy's socket as the proxy starts, so in a folder that is not there it cannot start: the answer shows it was not tried.
    #[cfg(target_os = "linux")]
    #[test]
    fn with_no_way_in_no_proxy_is_started() {
        let t = temp("no-way");
        let (folder, data, st) = (t.0.join("work"), t.0.join("data"), state());
        let check = Check { data: &data, folder: &folder, git_common: None, argv: &[], fence: Some(&st), ports: &[], env_extra: &[], limit: Duration::ZERO };
        // with a home, the run's domains can be read: without the guard the proxy would be tried
        let home = Some(t.0.join("home"));
        let run = sandbox::RunFolders { folder: folder.clone(), git_common: None, account: None, home, path: vec![], host_env: vec![], go_cache: None };
        let said = way_out(&check, &mut Fence::default(), &run, &t.0.join("gone")).err();
        assert_eq!(said, Some(command_fence::refuse("this system has no way to a proxy")));
    }

    /// `run` itself, with the real fence of this machine and the way out it takes. What stands in is given from outside: the fence's state,
    /// made by hand, and for a test that wants another `socat` the path of `git::hardened::TEST_SEAM`, which `fence()` looks on.
    fn run_carried(j: &Job) -> Done {
        let (folder, data, st) = (j.t.0.join("work"), j.t.0.join("data"), state());
        let check = Check { data: &data, folder: &folder, git_common: None, argv: &j.argv, fence: Some(&st), ports: &j.ports, env_extra: &[], limit: j.limit };
        run(&check, &AtomicBool::new(false))
    }

    /// Says the variables of a proxy and whether the socket is there.
    const PROXY_SEEN: &str = "env | grep -i '_proxy='\n[ -e \"$TMPDIR/proxy.sock\" ] && echo SOCKET";

    #[test]
    #[ignore = "starts the real `bwrap` of this Linux machine"]
    fn carrier_missing_leaves_the_fence_and_no_network() {
        if !command_fence::bwrap_starts() {
            return;
        }
        let t = temp("carrier-missing");
        // on the path the test gives, `socat` leads to a file the fence does not show
        let bin = t.0.join("bin");
        fs::create_dir_all(&bin).unwrap();
        fs::write(t.0.join("elsewhere"), "").unwrap();
        std::os::unix::fs::symlink(t.0.join("elsewhere"), bin.join("socat")).unwrap();
        crate::git::hardened::TEST_SEAM.lock().unwrap_or_else(|e| e.into_inner()).push((t.0.clone(), bin, vec![]));
        let done = run_carried(&job(&t, &format!("{PROXY_SEEN}\nexit 7")));
        crate::git::hardened::TEST_SEAM.lock().unwrap_or_else(|e| e.into_inner()).retain(|(root, ..)| *root != t.0);
        assert_eq!((&done.ended, done.fenced, done.no_network, text(&done).as_str()), (&Ended::Exited(Some(7)), true, true, ""));
    }

    #[test]
    #[ignore = "starts the real `bwrap` and `socat` of this Linux machine"]
    fn carrier_is_used_by_the_runner() {
        if !command_fence::bwrap_starts() {
            return;
        }
        let t = temp("carrier-used");
        // the proxy refuses an address written as numbers, before any lookup: no internet is needed
        let ask = "printf 'CONNECT 127.0.0.1:443 HTTP/1.1\\r\\n\\r\\n' | socat -t 2 - \"TCP4:${HTTPS_PROXY#http://}\" | head -n 1";
        let done = run_carried(&job(&t, &format!("{PROXY_SEEN}\n{ask}\nexit 6")));
        assert_eq!((&done.ended, done.fenced, done.no_network), (&Ended::Exited(Some(6)), true, false), "NOT MEASURED or failed: {}", text(&done));
        let said = text(&done);
        assert!(["HTTPS_PROXY=http://127.0.0.1:47821", "SOCKET\n", "HTTP/1.1 403"].iter().all(|w| said.contains(w)), "{said}");
    }

    #[test]
    fn with_no_fence_or_no_start_mark_the_command_does_not_run() {
        let t = temp("nofence");
        let mut j = job(&t, "touch ran");
        let running = AtomicBool::new(false);
        let no = |d: &Done| matches!(d.ended, Ended::NoFence(_));
        let done = j.run_with(true, &running, &|_, _| Err("no fence".into()), &|_, _, _| unreachable!("no way out of no fence"));
        assert_eq!(done.ended, Ended::NoFence("no fence".into()));
        // a fence that ends, and one that ends well, without the mark
        for then in ["exit 0", "exit 1"] {
            let done = j.run_with(true, &running, &|_, _| stuck(then), &|_, _, _| no_way());
            assert!(no(&done), "{then}: {:?}", done.ended);
        }
        // one whose program is not there
        let gone = |_: &sandbox::RunFolders, _: &Path| Ok(Fence { program: "/no/such/fence".into(), args: vec![], ..Default::default() });
        assert!(no(&j.run_with(true, &running, &gone, &|_, _, _| no_way())));
        // one that stays: the time limit says there was no fence, not that the check took too long; "Dừng" says stopped
        j.limit = Duration::from_millis(400);
        let done = j.run_with(true, &running, &|_, _| stuck("exec sleep 30"), &|_, _, _| no_way());
        assert!(no(&done), "{:?}", done.ended);
        j.limit = Duration::from_secs(30);
        let stop = Arc::new(AtomicBool::new(false));
        let press = stop.clone();
        let presser = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            press.store(true, Ordering::SeqCst);
        });
        let done = j.run_with(true, &stop, &|_, _| stuck("exec sleep 30"), &|_, _, _| no_way());
        presser.join().unwrap();
        assert_eq!(done.ended, Ended::Stopped);
        assert!(!t.0.join("work/ran").exists());
        assert_eq!(left_notes(&t), 0);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_typed_port_something_holds_stops_a_fenced_check_before_it_starts() {
        let t = temp("port");
        let mut j = job(&t, "touch ran");
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        j.ports = vec![port];
        // taken while the check is set up: the port is looked at right before the start
        let held = std::cell::RefCell::new(None);
        let take = |_: &sandbox::RunFolders, _: &Path| {
            // another test's child may hold the socket that gave the number for a moment yet
            let bound = (0..1000).find_map(|_| std::net::TcpListener::bind(("127.0.0.1", port)).inspect_err(|_| std::thread::sleep(Duration::from_millis(10))).ok());
            *held.borrow_mut() = Some(bound.expect("the port is free again"));
            through()
        };
        let done = j.run_with(true, &AtomicBool::new(false), &take, &|_, _, _| no_way());
        assert_eq!(done.ended, Ended::PortTaken(port));
        assert!(!t.0.join("work/ran").exists());
    }

    #[test]
    fn a_stop_while_a_check_is_set_up_starts_nothing() {
        let t = temp("early");
        let stop = AtomicBool::new(false);
        let pressed = |_: &sandbox::RunFolders, _: &Path| {
            stop.store(true, Ordering::SeqCst);
            through()
        };
        let done = job(&t, "touch ran").run_with(true, &stop, &pressed, &|_, _, _| no_way());
        assert_eq!(done.ended, Ended::Stopped);
        assert_eq!((done.output.hash, done.left.is_some(), left_notes(&t)), (None, false, 0));
        assert!(!t.0.join("work/ran").exists());
    }

    #[test]
    fn what_was_ended_is_waited_for_and_what_stays_is_said() {
        static ASKED: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let t = temp("stays");
        let mut j = job(&t, "exit 0");
        j.timing = Timing { gone: |_| ASKED.fetch_add(1, Ordering::SeqCst) >= 2, ..FAST };
        assert!(j.run().left.is_none());
        assert_eq!(ASKED.load(Ordering::SeqCst), 3, "asked until it is gone");

        j.timing = Timing { gone: |_| false, settle: Duration::from_millis(30), ..FAST };
        let done = j.run();
        assert_eq!(done.ended, Ended::Exited(Some(0)));
        let mut left = done.left.expect("said to be there still");
        assert_eq!(left_notes(&t), 1, "its note stays with it");
        assert!(left.look(Instant::now()), "asked again, it is gone");
        assert_eq!(left_notes(&t), 0);
        // the same with no note: a file stands where the notes go
        let notes = t.0.join("data/check-runs");
        fs::remove_dir(&notes).unwrap();
        fs::write(&notes, "").unwrap();
        assert!(j.run().left.is_some());
    }

    #[test]
    fn what_left_the_group_is_killed_and_waited_for() {
        let mut child = Command::new("/bin/sleep").arg("30").spawn().unwrap();
        let strays = processes().unwrap().into_iter().filter(|p| p.pid == child.id()).collect();
        // it leads no group, so the group of its number is empty
        let mut old = Old { at: None, absent: vec![], folders: vec![], leader: child.id(), started: String::new(), boot: boot_id(), known: true, said: false, strays, legacy: None };
        assert!(!old.gone(Duration::ZERO), "it was there as it was looked at");
        assert!(!child.wait().unwrap().success());
        assert!(old.gone(Duration::ZERO));
    }

    #[test]
    fn what_is_printed_of_a_run_holds_none_of_its_output() {
        let done = Done { ended: Ended::Stopped, fenced: true, no_network: false, output: Output { hash: Some("h".into()), bytes: 6, window: b"canary".to_vec() }, left: None };
        assert_eq!(format!("{:?}", done.output), r#"Output { bytes: 6, hash: Some("h"), .. }"#);
        assert!(!format!("{done:?}").contains("window"));
    }

    #[test]
    fn the_list_of_processes_is_not_waited_for_past_its_limit() {
        let sh = |text: &str| {
            let mut cmd = Command::new("/bin/sh");
            cmd.args(["-c", text]);
            cmd
        };
        let began = Instant::now();
        assert!(listed(sh("sleep 30"), Duration::from_millis(200), false).is_none());
        assert!(began.elapsed() < Duration::from_secs(10), "{:?}", began.elapsed());
        assert!(listed(sh("echo '7 1 7 x'; exit 1"), Duration::from_secs(5), false).is_none(), "one that failed");
        for odd in ["junk", "", "8 1 3"] {
            let said = format!("echo '7 1 3 Mon Dec 27 09:00:00 2027'; echo '{odd}'");
            assert!(listed(sh(&said), Duration::from_secs(5), true).is_none(), "who needs every one gets none: {odd:?}");
        }
        let all = listed(sh("echo '7 1 3 Mon Dec 27 09:00:00 2027'; echo junk"), Duration::from_secs(5), false).unwrap();
        assert_eq!(all.iter().map(|p| (p.pid, p.parent, p.group, p.started.as_str())).collect::<Vec<_>>(), [(7, 1, 3, "Mon Dec 27 09:00:00 2027")]);
    }

    /// A group as a check's: a leader in a session of its own and a child of it.
    fn group(t: &Temp) -> (Child, String) {
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", "sleep 30 & echo $!; wait"]).current_dir(&t.0).stdout(Stdio::piped());
        command_fence::session(&mut cmd, None, None).unwrap();
        let mut leader = cmd.spawn().unwrap();
        let mut line = String::new();
        std::io::BufRead::read_line(&mut std::io::BufReader::new(leader.stdout.take().unwrap()), &mut line).unwrap();
        (leader, line.trim().to_owned())
    }

    fn noted(t: &Temp, name: &str, text: &str) {
        fs::create_dir_all(t.0.join("data/check-runs")).unwrap();
        fs::write(t.0.join("data/check-runs").join(name), text).unwrap();
    }

    fn started_of(pid: u32) -> String {
        processes().unwrap().into_iter().find(|p| p.pid == pid).unwrap().started
    }

    fn note_of(t: &Temp, leader: u32, started: &str) {
        noted(t, "a.json", &serde_json::json!({ "pid": leader, "startedAt": started, "boot": boot_id() }).to_string());
    }

    /// Looks until nothing is left, for two seconds.
    fn looked_to_the_end(left: &mut Left, t: &Temp) -> bool {
        (0..200).any(|_| {
            let all = left.look(Instant::now());
            if !all {
                assert_eq!(left_notes(t), 1, "kept while something is there");
                std::thread::sleep(Duration::from_millis(10));
            }
            all
        })
    }

    #[test]
    fn what_a_dead_host_left_is_killed_until_its_whole_group_is_gone() {
        let t = temp("reap");
        let data = t.0.join("data");
        assert!(Left::find(&data).look(Instant::now()), "no note, nothing left");
        // the first process is seen with the noted start time
        let (mut leader, child) = group(&t);
        note_of(&t, leader.id(), &started_of(leader.id()));
        let mut left = Left::find(&data);
        assert!(!left.look(Instant::now()), "a leader not yet reaped holds its group");
        assert!(left.notes[0].known && goes(&child), "the first look knows the group and kills it");
        leader.wait().unwrap();
        assert!(looked_to_the_end(&mut left, &t) && goes(&child) && left_notes(&t) == 0);

        // seen once, the group stays the check's when its first process has gone
        let (mut leader, child) = group(&t);
        note_of(&t, leader.id(), &started_of(leader.id()));
        let mut left = Left::find(&data);
        left.notes[0].known = true;
        leader.kill().unwrap();
        leader.wait().unwrap();
        assert!(alive(&child));
        assert!(looked_to_the_end(&mut left, &t) && goes(&child));
    }

    /// A folder of the given name directly under the temporary folder, with a file in it.
    fn under_temp(name: &str) -> Temp {
        let dir = std::env::temp_dir().join(name);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("kept"), "x").unwrap();
        Temp(fs::canonicalize(dir).unwrap())
    }

    /// A name as the host gives a check's temporary folder; `n` keeps the tests apart.
    fn private(n: u64) -> String {
        format!("iketerm-check-{:016x}", (n << 32) | u64::from(std::process::id()))
    }

    #[test]
    fn the_private_folders_of_a_check_whose_host_ended_are_removed_by_the_next_and_no_other_folder() {
        let t = temp("left-folders");
        let data = t.0.join("data");
        // the note of a run names its own temporary folder
        let mut j = job(&t, "echo \"$TMPDIR\"");
        j.timing = Timing { gone: |_| false, settle: Duration::from_millis(30), ..FAST };
        let done = j.run();
        let note = fs::read_dir(data.join("check-runs")).unwrap().next().unwrap().unwrap().path();
        let note: serde_json::Value = serde_json::from_slice(&fs::read(note).unwrap()).unwrap();
        assert_eq!(note["folders"], serde_json::json!([text(&done).trim()]));
        fs::remove_dir_all(data.join("check-runs")).unwrap();

        // a host that ended without cleaning, and the folder of another host that runs
        let (own, cache, other) = (under_temp(&private(1)), under_temp(&format!("iketerm-go-{}-0-check", std::process::id())), under_temp(&private(2)));
        write_note(&data, 0x7FFF_FFF0, &[], &[&own.0, &cache.0]).expect("a note");
        assert!(Left::find(&data).look(Instant::now()));
        assert!(!own.0.exists() && !cache.0.exists() && other.0.join("kept").exists());
        assert_eq!(left_notes(&t), 0);

        // after another start of the machine, whoever holds the number now
        let own = under_temp(&private(3));
        noted(&t, "a.json", &serde_json::json!({ "pid": std::process::id(), "startedAt": "then", "boot": "another", "folders": [own.0] }).to_string());
        assert!(Left::find(&data).look(Instant::now()));
        assert!(!own.0.exists());
    }

    /// Run by the test below with a temporary folder of its own: the host that has the folders of the note.
    #[test]
    fn a_host_with_the_temporary_folder_of_the_noted_folders() {
        let Ok(data) = std::env::var("IKT_NOTED_DATA") else { return };
        assert!(Left::find(Path::new(&data)).look(Instant::now()));
        println!("looked");
    }

    fn notes_of(t: &Temp) -> Vec<(PathBuf, serde_json::Value)> {
        let dir = fs::read_dir(t.0.join("data/check-runs")).unwrap();
        dir.map(|e| e.unwrap().path()).map(|p| (p.clone(), serde_json::from_slice(&fs::read(p).unwrap()).unwrap())).collect()
    }

    #[test]
    fn folders_outside_the_temporary_folder_stay_noted_until_a_host_that_has_them_removes_them() {
        let t = temp("elsewhere");
        let data = t.0.join("data");
        let other = t.0.join("other-tmp");
        let own = other.join(private(8));
        fs::create_dir_all(&own).unwrap();
        let (mut leader, child) = group(&t);
        noted(&t, "a.json", &serde_json::json!({ "pid": leader.id(), "startedAt": "then", "boot": "another", "absent": [], "folders": [own] }).to_string());
        assert!(Left::find(&data).look(Instant::now()));
        // noted again as folders only: no number, so that nothing is ever held or sent for it
        let kept = notes_of(&t);
        assert_eq!(kept.len(), 1);
        let keys: Vec<&str> = kept[0].1.as_object().unwrap().keys().map(String::as_str).collect();
        assert_eq!((keys, &kept[0].1["folders"]), (vec!["folders", "keptSince"], &serde_json::json!([own])));
        // a later host with the same temporary folder leaves folder and note, and sends nothing to whoever has the number
        let mut left = Left::find(&data);
        assert!(left.notes.is_empty() && left.look(Instant::now()));
        assert!(own.exists() && left_notes(&t) == 1 && alive(&child) && leader.try_wait().unwrap().is_none());
        // one with the temporary folder they are in removes them
        let helper = format!("{}::a_host_with_the_temporary_folder_of_the_noted_folders", module_path!().split_once("::").unwrap().1);
        let out = std::process::Command::new(std::env::current_exe().unwrap()).args([helper.as_str(), "--exact", "--nocapture"]).env("IKT_NOTED_DATA", &data).env("TMPDIR", &other).output().unwrap();
        assert!(out.status.success() && String::from_utf8_lossy(&out.stdout).contains("looked"), "{out:?}");
        assert!(!own.exists() && left_notes(&t) == 0);
        kill_group(leader.id());
        leader.wait().unwrap();
    }

    #[test]
    fn a_note_of_folders_goes_when_they_are_gone_when_the_name_is_not_the_hosts_or_after_thirty_days() {
        let t = temp("kept-notes");
        let data = t.0.join("data");
        let other = t.0.join("other-tmp");
        let (old, fresh, foreign, under) = (other.join(private(9)), other.join(private(10)), other.join("iketerm-other"), under_temp(&private(11)));
        for folder in [&old, &fresh, &foreign] {
            fs::create_dir_all(folder).unwrap();
        }
        let day = 24 * 60 * 60;
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
        let note = |name: &str, folder: &Path, since: u64| noted(&t, name, &serde_json::json!({ "folders": [folder], "keptSince": since }).to_string());
        note("old.json", &old, now - 30 * day);
        note("fresh.json", &fresh, now - 29 * day);
        note("gone.json", &other.join(private(12)), now);
        note("foreign.json", &foreign, now);
        note("under.json", &under.0, now);
        assert!(Left::find(&data).look(Instant::now()));
        let kept: Vec<_> = notes_of(&t).into_iter().map(|(p, _)| p.file_name().unwrap().to_string_lossy().into_owned()).collect();
        assert_eq!(kept, ["fresh.json"]);
        // only what is in the temporary folder is ever removed
        assert!(old.exists() && fresh.exists() && foreign.exists() && !under.0.exists());
    }

    #[test]
    fn a_check_given_up_while_its_group_may_run_leaves_no_note_of_folders() {
        let t = temp("elsewhere-held");
        let data = t.0.join("data");
        let own = t.0.join("other-tmp").join(private(13));
        fs::create_dir_all(&own).unwrap();
        let (mut leader, child) = group(&t);
        noted(&t, "a.json", &serde_json::json!({ "pid": leader.id(), "startedAt": "then", "boot": boot_id(), "folders": [own] }).to_string());
        leader.kill().unwrap();
        leader.wait().unwrap();
        let mut left = Left::find(&data);
        assert!(left.look(left.since + Duration::from_secs(600)), "waited for no more");
        assert!(own.exists() && alive(&child) && left_notes(&t) == 0);
        kill_group(leader.id());
    }

    #[test]
    fn a_noted_path_that_is_not_a_private_folder_of_a_check_is_left_as_it_is() {
        let t = temp("changed-note");
        let data = t.0.join("data");
        // our name but not directly under the temporary folder; directly there under another name; a link; a file
        let deep = t.0.join(private(4));
        fs::create_dir_all(&deep).unwrap();
        // the folder of that name under the temporary folder is not the noted one
        let namesake = under_temp(&private(4));
        let named = under_temp(&format!("iketerm-other-{}", std::process::id()));
        let target = under_temp(&format!("iketerm-target-{}", std::process::id()));
        let link = Temp(std::env::temp_dir().join(private(5)));
        let _ = fs::remove_file(&link.0);
        std::os::unix::fs::symlink(&target.0, &link.0).unwrap();
        let file = Temp(std::env::temp_dir().join(private(6)));
        fs::write(&file.0, "x").unwrap();
        write_note(&data, 0x7FFF_FFF0, &[], &[&deep, &named.0, &link.0, &file.0]).expect("a note");
        assert!(Left::find(&data).look(Instant::now()));
        assert!(deep.exists() && namesake.0.join("kept").exists() && named.0.join("kept").exists() && target.0.join("kept").exists() && link.0.is_symlink() && file.0.exists());
        let _ = (fs::remove_file(&link.0), fs::remove_file(&file.0));
    }

    #[test]
    fn a_private_folder_stays_while_something_is_in_the_group_of_its_check() {
        let t = temp("folder-held");
        let data = t.0.join("data");
        let own = under_temp(&private(7));
        // the first process is gone and was never seen: the group is not known, and is waited for no more after a while
        let (mut leader, child) = group(&t);
        noted(&t, "a.json", &serde_json::json!({ "pid": leader.id(), "startedAt": "then", "boot": boot_id(), "folders": [own.0] }).to_string());
        leader.kill().unwrap();
        leader.wait().unwrap();
        let mut left = Left::find(&data);
        assert!(left.look(left.since + Duration::from_secs(600)), "waited for no more");
        let stayed = own.0.join("kept").exists() && alive(&child);
        kill_group(leader.id());
        assert!(stayed);
    }

    /// An agent note as a version before notes named the start of the machine wrote it, `written` seconds after 1970 when given.
    fn old_note(t: &Temp, leader: u32, written: Option<u64>) -> PathBuf {
        noted(t, "ex-1.json", &serde_json::json!({ "pid": leader, "startedAt": "then", "execution": "ex-1" }).to_string());
        let dir = t.0.join("data/check-runs");
        if let Some(at) = written {
            fs::OpenOptions::new().write(true).open(dir.join("ex-1.json")).unwrap().set_modified(std::time::UNIX_EPOCH + Duration::from_secs(at)).unwrap();
        }
        dir
    }

    fn as_noted(_: u32) -> Option<String> {
        Some("then".into())
    }

    /// As `as_noted` while there is such a process: none for one that has gone and was waited for.
    fn while_listed(pid: u32) -> Option<String> {
        alive(&pid.to_string()).then(|| "then".into())
    }

    fn in_other_words(_: u32) -> Option<String> {
        Some("Then".into())
    }

    fn no_answer(_: u32) -> Option<String> {
        None
    }

    #[test]
    fn an_old_agent_note_is_killed_only_on_the_same_start_time_and_sends_nothing_after_the_machine_started_again() {
        let t = temp("old-note");
        // the first process there with the noted time: known, and killed until the group is empty, also once that process has gone
        let (mut leader, child) = group(&t);
        let mut left = Left::find_runs(&old_note(&t, leader.id(), None), while_listed);
        assert!(!left.look(Instant::now()));
        assert!(left.notes[0].known && goes(&child));
        leader.wait().unwrap();
        assert!(looked_to_the_end(&mut left, &t) && left_notes(&t) == 0);

        // a time that differs, or one that cannot be asked while the group has members: not known, so no kill
        for listed_start in [in_other_words as ListedStart, no_answer] {
            let (mut leader, child) = group(&t);
            let mut left = Left::find_runs(&old_note(&t, leader.id(), None), listed_start);
            assert!(!left.look(left.since + Duration::from_secs(599)));
            assert!(alive(&child) && leader.try_wait().unwrap().is_none() && left_notes(&t) == 1);
            assert!(left.look(left.since + Duration::from_secs(600)));
            assert!(alive(&child) && left_notes(&t) == 0, "nothing is sent to it");
            // SAFETY: a plain call on a group of this test.
            unsafe { libc::kill(-(leader.id() as libc::pid_t), libc::SIGKILL) };
            leader.wait().unwrap();
        }

        // written before this start of the machine and the number holds another time: gone, nothing sent
        let (mut leader, child) = group(&t);
        let mut left = Left::find_runs(&old_note(&t, leader.id(), Some(1)), in_other_words);
        assert!(left.look(Instant::now()));
        assert!(alive(&child) && leader.try_wait().unwrap().is_none() && left_notes(&t) == 0);
        // SAFETY: a plain call on a group of this test.
        unsafe { libc::kill(-(leader.id() as libc::pid_t), libc::SIGKILL) };
        leader.wait().unwrap();
    }

    #[test]
    fn an_old_note_with_the_same_start_time_is_its_process_whatever_the_clock_says() {
        let t = temp("old-note-clock");
        let (mut leader, child) = group(&t);
        let mut left = Left::find_runs(&old_note(&t, leader.id(), Some(1)), as_noted);
        assert!(!left.look(Instant::now()));
        assert!(goes(&child));
        leader.wait().unwrap();
        assert!(looked_to_the_end(&mut left, &t));
    }

    #[test]
    fn an_agent_note_with_no_start_time_is_written_and_holds_without_a_kill() {
        let t = temp("untimed-note");
        let dir = t.0.join("data/check-runs");
        // the start time cannot be read (here: no process has the number): the note is written all the same
        write_run_note(&dir.join("ex-4.json"), 0x7FFF_FFF0, "ex-4");
        let note: serde_json::Value = serde_json::from_slice(&fs::read(dir.join("ex-4.json")).unwrap()).unwrap();
        assert_eq!((note["pid"].as_u64(), note["startedAt"].as_str()), (Some(0x7FFF_FFF0), Some("")));
        fs::remove_file(dir.join("ex-4.json")).unwrap();

        let (mut leader, child) = group(&t);
        noted(&t, "ex-5.json", &serde_json::json!({ "pid": leader.id(), "startedAt": "", "boot": boot_id(), "execution": "ex-5" }).to_string());
        let mut left = Left::find_runs(&dir, no_answer);
        assert!(!left.look(left.since + Duration::from_secs(599)));
        assert!(!left.notes[0].known && alive(&child) && leader.try_wait().unwrap().is_none() && left_notes(&t) == 1);
        assert!(left.look(left.since + Duration::from_secs(600)));
        assert!(alive(&child) && left_notes(&t) == 0, "waited for no more, and nothing sent");
        // SAFETY: a plain call on a group of this test.
        unsafe { libc::kill(-(leader.id() as libc::pid_t), libc::SIGKILL) };
        leader.wait().unwrap();
    }

    #[test]
    fn a_child_of_a_left_agent_in_a_session_of_its_own_is_ended_with_it() {
        use std::os::unix::process::CommandExt;
        let t = temp("left-session");
        let said = t.0.join("pid");
        // the shell stays as the leader; its child starts a session of its own and says its number
        let mut own = std::process::Command::new("/bin/sh");
        own.args(["-c", &format!("perl -MPOSIX -e 'setsid(); open F, \">\", $ARGV[0]; print F $$; close F; sleep 30' {} & sleep 30", said.display())]);
        // SAFETY: only async-signal-safe calls between fork and exec.
        unsafe {
            own.pre_exec(|| {
                libc::setsid();
                Ok(())
            })
        };
        let mut leader = own.spawn().unwrap();
        let child = (0..300)
            .find_map(|_| {
                std::thread::sleep(Duration::from_millis(10));
                fs::read_to_string(&said).ok().filter(|s| !s.is_empty())
            })
            .expect("the child said its number");
        let dir = t.0.join("data/check-runs");
        write_run_note(&dir.join("ex-6.json"), leader.id(), "ex-6");
        let mut left = Left::find_runs(&dir, no_answer);
        assert!(!left.look(Instant::now()));
        assert!(left.notes[0].known && goes(&child), "outside the group, and ended");
        leader.wait().unwrap();
        assert!(looked_to_the_end(&mut left, &t));
    }

    #[test]
    fn this_host_is_never_among_what_is_below_a_left_agent() {
        // the agent 10 ran the proxy 11 that started this host 12; 13 is a terminal of the host, 14 to 16 are the agent's own
        let pairs = [(10, 1), (11, 10), (12, 11), (13, 12), (14, 10), (15, 14), (16, 11)];
        let mut got = strays_of(10, 12, &pairs);
        got.sort_unstable();
        assert_eq!(got, [14, 15, 16]);
        // a host that runs under none of them ends them all, also where the parents go in a ring
        assert_eq!(strays_of(14, 99, &pairs), [15]);
        // nor for ever where this host and the leader are each other's parent
        assert!(strays_of(10, 12, &[(10, 12), (12, 10)]).is_empty());
    }

    /// `find_strays` alone, which kills nothing: this process is below the one that runs the tests, and is not collected from it.
    #[test]
    fn what_is_collected_below_a_left_agent_never_holds_this_process() {
        let parent = std::os::unix::process::parent_id();
        assert!(processes().unwrap().iter().any(|p| p.pid == parent), "there to be looked below");
        let mut old = Old { at: None, absent: vec![], folders: vec![], leader: parent, started: String::new(), boot: boot_id(), known: true, said: false, strays: vec![], legacy: None };
        old.find_strays();
        assert!(!old.strays.iter().any(|p| p.pid == std::process::id()));
    }

    #[test]
    fn a_known_old_group_whose_first_process_is_gone_is_ended_whatever_the_clock_says() {
        let t = temp("old-note-clock-gone");
        let (mut leader, child) = group(&t);
        let mut left = Left::find_runs(&old_note(&t, leader.id(), Some(1)), no_answer);
        left.notes[0].known = true;
        leader.kill().unwrap();
        leader.wait().unwrap();
        assert!(!left.look(Instant::now()), "not read as gone while a member lives");
        assert!(goes(&child));
        assert!(looked_to_the_end(&mut left, &t));
    }

    #[test]
    fn a_check_note_is_written_also_when_the_start_time_cannot_be_read() {
        let t = temp("check-untimed");
        // no process has this number
        let at = write_note(&t.0.join("data"), 0x7FFF_FFF0, &[], &[]).expect("a note");
        let note: serde_json::Value = serde_json::from_slice(&fs::read(at).unwrap()).unwrap();
        assert_eq!((note["pid"].as_u64(), note["startedAt"].as_str()), (Some(0x7FFF_FFF0), Some("")));
        fs::remove_dir_all(t.0.join("data/check-runs")).unwrap();

        // read back it is "not known": held without a kill, and waited for no more after the limit
        let (mut leader, child) = group(&t);
        note_of(&t, leader.id(), "");
        let mut left = Left::find(&t.0.join("data"));
        assert!(!left.look(left.since + Duration::from_secs(599)));
        assert!(!left.notes[0].known && alive(&child) && leader.try_wait().unwrap().is_none() && left_notes(&t) == 1);
        assert!(left.look(left.since + Duration::from_secs(600)));
        assert!(alive(&child) && left_notes(&t) == 0, "nothing is sent to it");
        // SAFETY: a plain call on a group of this test.
        unsafe { libc::kill(-(leader.id() as libc::pid_t), libc::SIGKILL) };
        leader.wait().unwrap();
    }

    /// Run by the test below in a process group of its own, so that a kill of that group would end only this: a known note of it.
    #[test]
    fn a_host_inside_the_group_of_a_left_agent() {
        let Ok(dir) = std::env::var("IKT_OWN_GROUP") else { return };
        let dir = PathBuf::from(dir);
        // SAFETY: a plain call.
        let group = unsafe { libc::getpgrp() } as u32;
        fs::write(dir.join("ex-7.json"), serde_json::json!({ "pid": group, "startedAt": "", "boot": boot_id() }).to_string()).unwrap();
        let mut left = Left::find_runs(&dir, no_answer);
        left.notes[0].known = true;
        assert!(!left.look(left.since + Duration::from_secs(599)), "held");
        assert!(left.look(left.since + Duration::from_secs(600)), "and waited for no more");
        println!("still here");
    }

    #[test]
    fn a_known_group_that_holds_this_host_is_sent_no_kill() {
        use std::os::unix::process::CommandExt;
        let t = temp("own-group");
        let helper = format!("{}::a_host_inside_the_group_of_a_left_agent", module_path!().split_once("::").unwrap().1);
        let out = std::process::Command::new(std::env::current_exe().unwrap()).args([helper.as_str(), "--exact", "--nocapture"]).env("IKT_OWN_GROUP", &t.0).process_group(0).output().unwrap();
        assert!(out.status.success() && String::from_utf8_lossy(&out.stdout).contains("still here"), "{out:?}");
    }

    #[test]
    fn a_number_known_once_and_now_another_processs_is_sent_nothing() {
        let t = temp("old-note-taken");
        let (mut leader, child) = group(&t);
        let mut left = Left::find_runs(&old_note(&t, leader.id(), None), in_other_words);
        left.notes[0].known = true;
        assert!(left.look(Instant::now()));
        assert!(alive(&child) && leader.try_wait().unwrap().is_none() && left_notes(&t) == 0);
        // SAFETY: a plain call on a group of this test.
        unsafe { libc::kill(-(leader.id() as libc::pid_t), libc::SIGKILL) };
        leader.wait().unwrap();
    }

    #[test]
    fn an_agent_note_of_this_version_is_held_to_the_rule_of_a_checks() {
        let t = temp("run-note");
        let dir = t.0.join("data/check-runs");
        let (mut leader, child) = group(&t);
        write_run_note(&dir.join("ex-2.json"), leader.id(), "ex-2");
        // its settings are no note, and one that says nothing holds nothing
        noted(&t, "ex-2.settings.json", "{}");
        noted(&t, "ex-3.json", "not json");
        let mut left = Left::find_runs(&dir, no_answer);
        assert_eq!((left.notes.len(), left.notes[0].boot.is_some(), left.notes[0].legacy.is_some()), (1, true, false));
        assert_eq!(left_notes(&t), 2, "the unreadable one is dropped");
        assert!(!left.look(Instant::now()));
        assert!(left.notes[0].known && goes(&child));
        leader.wait().unwrap();
        assert!((0..200).any(|_| left.look(Instant::now()) || { std::thread::sleep(Duration::from_millis(10)); false }));
        assert_eq!(left_notes(&t), 1, "only the settings stay");
    }

    #[test]
    fn a_group_that_cannot_be_told_for_a_checks_is_not_killed_and_not_waited_for_ever() {
        let t = temp("unknown");
        let data = t.0.join("data");
        let (mut leader, child) = group(&t);
        note_of(&t, leader.id(), &started_of(leader.id()));
        // the first process is gone before the first look
        leader.kill().unwrap();
        leader.wait().unwrap();
        let mut left = Left::find(&data);
        for after in [0, 599] {
            assert!(!left.look(left.since + Duration::from_secs(after)));
        }
        assert!(alive(&child) && left_notes(&t) == 1);
        assert!(left.look(left.since + Duration::from_secs(600)));
        assert!(alive(&child) && left_notes(&t) == 0, "nothing is sent to it");
        // SAFETY: a plain call on a process of this test.
        unsafe { libc::kill(child.parse().unwrap(), libc::SIGKILL) };

        // a note that does not say which start of the machine it is of: not known, and not gone either
        let (mut leader, child) = group(&t);
        noted(&t, "a.json", &serde_json::json!({ "pid": leader.id(), "startedAt": started_of(leader.id()) }).to_string());
        let mut left = Left::find(&data);
        assert!(!left.look(left.since));
        assert!(alive(&child) && left_notes(&t) == 1);
        assert!(left.look(left.since + Duration::from_secs(600)));
        assert!(alive(&child) && alive(&leader.id().to_string()) && left_notes(&t) == 0);
        kill_group(leader.id());
        leader.wait().unwrap();
    }

    #[test]
    fn nothing_is_sent_for_a_note_of_what_is_gone_or_that_cannot_be_read() {
        let t = temp("reused");
        let data = t.0.join("data");
        let (mut leader, child) = group(&t);
        let kept = |what: &str| assert!(alive(&child) && alive(&leader.id().to_string()), "{what}");
        // another process has the number now
        note_of(&t, leader.id(), "Mon Jan 1 00:00:00 1990");
        assert!(Left::find(&data).look(Instant::now()));
        kept("a reused number");
        // the machine started again since the note was written; the mount points it names go with it
        let mount = t.0.join("work/left");
        fs::write(&mount, "").unwrap();
        noted(&t, "a.json", &serde_json::json!({ "pid": leader.id(), "startedAt": started_of(leader.id()), "boot": "another", "absent": [mount] }).to_string());
        assert!(Left::find(&data).look(Instant::now()));
        kept("a note of another start of the machine");
        assert!(!mount.exists() && left_notes(&t) == 0);
        // a note written after the host has looked for them is one of its own checks
        let mut left = Left::find(&data);
        note_of(&t, leader.id(), &started_of(leader.id()));
        assert!(left.look(Instant::now()));
        kept("a check of this host");
        for (name, text) in [("b.json", "not json"), ("c.json", r#"{"pid":0,"startedAt":"x"}"#), ("d.json", r#"{"pid":1,"startedAt":"x"}"#), ("e.json", r#"{"pid":4294967295,"startedAt":"x"}"#)] {
            noted(&t, name, text);
        }
        fs::create_dir(data.join("check-runs/f.json")).unwrap();
        fs::remove_file(data.join("check-runs/a.json")).unwrap();
        assert!(Left::find(&data).look(Instant::now()), "what cannot be read or removed holds nothing");
        assert_eq!(left_notes(&t), 1, "the folder stays, and only it");
        kept("a note that cannot be read");
        kill_group(leader.id());
        leader.wait().unwrap();
    }

    #[test]
    fn only_an_empty_file_no_link_leads_to_is_taken_for_a_mount_point() {
        let t = temp("mounts");
        let dir = t.0.join("work");
        fs::create_dir_all(dir.join("real")).unwrap();
        for empty in ["left", "real/behind", "target"] {
            fs::write(dir.join(empty), "").unwrap();
        }
        fs::write(dir.join("full"), "x").unwrap();
        std::os::unix::fs::symlink(dir.join("target"), dir.join("link")).unwrap();
        std::os::unix::fs::symlink(dir.join("real"), dir.join("way")).unwrap();
        let absent: Vec<PathBuf> = ["left", "full", "link", "way/behind", "nothing"].iter().map(|n| dir.join(n)).collect();
        let fenced = |_: &sandbox::RunFolders, _: &Path| Ok(Fence { program: "/usr/bin/env".into(), args: vec![], absent: absent.clone(), ..Default::default() });
        let done = job(&t, "true").run_with(true, &AtomicBool::new(false), &fenced, &|_, _, _| no_way());
        assert_eq!(done.ended, Ended::Exited(Some(0)));
        assert!(!dir.join("left").exists());
        for kept in ["full", "link", "target", "real/behind"] {
            assert!(dir.join(kept).symlink_metadata().is_ok(), "{kept}");
        }
    }

    #[test]
    fn the_start_time_of_a_process_is_read_past_any_name() {
        let line = "4321 (a ) b (c) S 17 4300 4321 0 -1 4194304 1 0 0 0 0 0 0 0 20 0 1 0 987654 12 3";
        assert_eq!(stat(line), Some((17, 4300, "987654".into())));
        assert_eq!(stat("4321 (short) S 17"), None);
        let own = std::process::id();
        assert_eq!(started_of(own), started_of(own), "the same words each time it is asked");
    }

    #[test]
    fn a_check_leaves_a_note_while_it_runs() {
        let t = temp("note");
        let data = t.0.join("data");
        let mount = t.0.join("work/never");
        let fenced = |_: &sandbox::RunFolders, _: &Path| Ok(Fence { program: "/usr/bin/env".into(), args: vec![], absent: vec![mount.clone()], ..Default::default() });
        // the note is written after the start: waited for
        let j = job(&t, &format!("note={}/check-runs/$$.json; until [ -s \"$note\" ]; do sleep 0.05; done; cat \"$note\"; echo; echo $$", data.display()));
        let done = j.run_with(true, &AtomicBool::new(false), &fenced, &|_, _, _| no_way());
        let said = text(&done);
        let (note, pid) = said.trim().split_once('\n').unwrap();
        let note: serde_json::Value = serde_json::from_str(note).unwrap();
        assert_eq!(note["pid"].to_string(), pid);
        assert!(note["startedAt"].as_str().is_some_and(|s| !s.is_empty()));
        assert_eq!((note["boot"].as_str(), &note["absent"]), (boot_id().as_deref(), &serde_json::json!([mount])));
        assert!(boot_id().is_some());
        assert_eq!(left_notes(&t), 0);
    }
}

/// The job object, `.cmd` files and names, which only Windows can hold.
#[cfg(windows)]
mod windows_started {
    use super::*;
    use windows_sys::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE};

    /// Not made canonical: that form of a path is one `cmd` does not start in.
    fn plain(name: &str) -> Temp {
        let dir = std::env::temp_dir().join(format!("iketerm-run-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("work")).unwrap();
        fs::create_dir_all(dir.join("data")).unwrap();
        Temp(dir)
    }

    fn unfenced(t: &Temp, argv: &[String], limit: Duration, stop: &AtomicBool) -> Done {
        let (folder, data) = (t.0.join("work"), t.0.join("data"));
        run(&Check { data: &data, folder: &folder, git_common: None, argv, fence: None, ports: &[], env_extra: &[], limit }, stop)
    }

    fn text(done: &Done) -> String {
        String::from_utf8_lossy(&done.output.window).into_owned()
    }

    /// Whether the process of this number is gone within five seconds.
    fn gone(pid: &str) -> bool {
        // SAFETY: plain calls; the handle is checked and closed once.
        unsafe {
            let process = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid.trim().parse().unwrap());
            if process.is_null() {
                return true;
            }
            let ended = WaitForSingleObject(process, 5000) == WAIT_OBJECT_0;
            CloseHandle(process);
            ended
        }
    }

    /// The command (a shell) and a process it starts: their numbers printed, and a file made once both are there.
    const TWO: &str = "$p = Start-Process ping -ArgumentList '-n','120','127.0.0.1' -NoNewWindow -PassThru -RedirectStandardOutput ping.txt; [Console]::Out.WriteLine($PID); [Console]::Out.WriteLine($p.Id); [Console]::Out.Flush(); Set-Content -Path up -Value 1; Start-Sleep -Seconds 120";

    #[test]
    fn the_time_limit_and_stop_end_the_command_and_what_it_started() {
        let t = plain("end");
        let argv = words(&["powershell", "-NoProfile", "-NonInteractive", "-Command", TWO]);
        let ended = |done: Done| {
            let said = text(&done);
            assert_eq!(said.lines().count(), 2, "{said}");
            assert!(said.lines().all(gone), "{said}");
            assert!(done.left.is_none());
            done.ended
        };
        // `up` is there once both numbers are printed. A machine that did not get so far within the first limit gets a longer one.
        let up = t.0.join("work/up");
        let limited = [20, 90].into_iter().map(|s| unfenced(&t, &argv, Duration::from_secs(s), &AtomicBool::new(false))).find(|_| up.exists());
        assert_eq!(ended(limited.expect("the shell started within its limit")), Ended::TimedOut);
        fs::remove_file(&up).unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let press = stop.clone();
        let presser = std::thread::spawn(move || {
            let _ = (0..6000).any(|_| {
                std::thread::sleep(Duration::from_millis(10));
                up.exists()
            });
            press.store(true, Ordering::SeqCst);
        });
        assert_eq!(ended(unfenced(&t, &argv, Duration::from_secs(90), &stop)), Ended::Stopped);
        presser.join().unwrap();
    }

    #[test]
    fn an_argument_of_a_batch_program_arrives_as_written_or_is_refused_and_starts_nothing() {
        let t = plain("args");
        fs::write(t.0.join("work/args.js"), "process.stdout.write(JSON.stringify(process.argv.slice(2)))").unwrap();
        // what the package managers' `.cmd` files do
        fs::write(t.0.join("work/say.cmd"), "@node \"%~dp0args.js\" %*\r\n").unwrap();
        let arrives = |arg: &str| {
            let done = unfenced(&t, &words(&[".\\say.cmd", arg]), Duration::from_secs(60), &AtomicBool::new(false));
            match done.ended {
                Ended::Exited(Some(0)) => {
                    assert_eq!(serde_json::from_str::<Vec<String>>(&text(&done)).unwrap(), [arg]);
                    true
                }
                Ended::NotStarted(_) => {
                    assert_eq!(done.output.hash, None);
                    false
                }
                ref other => panic!("{arg:?}: {other:?} {}", text(&done)),
            }
        };
        assert!(arrives("plain"), "the batch program itself starts");
        for arg in ["a & echo x>pwned", "a\" & echo x>pwned & \"", "%PATH%", "say \"hi\"", "x^y|more<in>pwned", "end\\", "a\nb"] {
            arrives(arg);
        }
        assert!(!t.0.join("work/pwned").exists());
    }

    #[test]
    fn a_program_name_that_ends_in_a_dot_or_a_space_is_refused() {
        let t = plain("names");
        fs::write(t.0.join("work/say.cmd"), "@echo x>ran\r\n").unwrap();
        for name in [".\\say.cmd.", ".\\say.cmd ", "cmd.", "cmd "] {
            let done = unfenced(&t, &words(&[name]), Duration::from_secs(30), &AtomicBool::new(false));
            assert!(matches!(done.ended, Ended::NotStarted(_)), "{name:?}: {:?}", done.ended);
        }
        assert!(!t.0.join("work/ran").exists());
    }
}
