//! The reaper with real processes. In a test build the reaper is this binary, started as `helper`. The harness writes to the output
//! first, so what a test compares begins at the agent's own lines.

use super::super::{Agent, start};
use super::reaped::{Launched, NONE_LEFT, READY, STEP, Under, able, able_with, command_bytes, confirms, parent_of, peer, reap_run, ready, start_if, under, whom};
use crate::host::runtime::Gone;
use std::io::{Read, Write};
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[test]
#[ignore = "a process that other tests start"]
fn helper() {
    // as a host of its own: it follows a run, says who holds it, and waits to be killed
    if let Some(d) = std::env::var_os("IKT_HOST").map(PathBuf::from) {
        let script = "setsid sh -c 'echo $$ >server; exec sleep 60' </dev/null >/dev/null 2>&1 & echo $$ >agent; exec sleep 60";
        let mut agent = followed(sh(&d, script));
        std::fs::write(d.join("reaper"), format!("{}\n", reaper_of(&mut agent))).unwrap();
        std::thread::sleep(Duration::from_secs(60));
        return;
    }
    let Ok(socket) = std::env::var("IKT_REAP") else { return };
    // SAFETY: one byte of our own. What follows starts on a line of its own.
    unsafe { libc::write(1, b"\n".as_ptr().cast(), 1) };
    if let Some(file) = std::env::var_os("IKT_REAP_FILE") {
        let names: Vec<String> = std::env::vars_os().map(|(n, _)| n.to_string_lossy().into_owned()).collect();
        std::fs::write(file, format!("{}\n{}", std::process::id(), names.join("\n"))).unwrap();
    }
    let part = std::env::var("IKT_REAP_PART").unwrap_or_default();
    match part.as_str() {
        // never says `ready`
        "mute" => std::thread::sleep(Duration::from_secs(60)),
        "gone" => {}
        // ready, then goes away once the command begins to arrive
        "deaf" => {
            // SAFETY: the socket the host gave this process.
            let mut socket = unsafe { UnixStream::from_raw_fd(socket.parse().unwrap()) };
            socket.write_all(b"ready\n").unwrap();
            socket.read_exact(&mut [0; 3]).unwrap();
        }
        "stopped" => {
            // SAFETY: stops this process only.
            unsafe { libc::raise(libc::SIGSTOP) };
        }
        _ => {
            if part == "early" {
                // ends with the verdict's code, though nobody said `end`: when the test says so
                let now = PathBuf::from(std::env::var_os("IKT_REAP_NOW").unwrap());
                std::thread::spawn(move || {
                    while !now.exists() {
                        std::thread::sleep(Duration::from_millis(10));
                    }
                    // SAFETY: ends this process only.
                    unsafe { libc::_exit(NONE_LEFT) }
                });
            }
            // SAFETY: ends this process only, from the thread that started the agent.
            unsafe { libc::_exit(reap_run(Some(&socket))) }
        }
    }
    // SAFETY: as above.
    unsafe { libc::_exit(0) }
}

fn folder(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("ikt-reap-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn program(dir: &Path, program: &str) -> Command {
    let mut cmd = Command::new(program);
    cmd.current_dir(dir).env_clear().stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    cmd
}

fn sh(dir: &Path, script: &str) -> Command {
    let mut cmd = program(dir, "/bin/sh");
    cmd.args(["-c", script]).env("PATH", "/usr/bin:/bin");
    cmd
}

fn wait_until(what: &str, mut yes: impl FnMut() -> bool) {
    let until = Instant::now() + Duration::from_secs(30);
    while !yes() {
        assert!(Instant::now() < until, "{what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// It is there and has not ended.
fn runs(number: i32) -> bool {
    std::fs::read_to_string(format!("/proc/{number}/stat")).is_ok_and(|s| !s.rsplit_once(')').is_some_and(|(_, f)| f.trim_start().starts_with('Z')))
}

/// The number a script wrote to `file`, once it is there.
fn number_in(file: &Path) -> i32 {
    let mut number = 0;
    wait_until("a number is written", || {
        number = std::fs::read_to_string(file).ok().and_then(|s| s.lines().next()?.trim().parse().ok()).unwrap_or(0);
        number > 1
    });
    number
}

fn followed(cmd: Command) -> Agent {
    let agent = start(cmd, true).unwrap();
    assert!(matches!(agent.run, Launched::Under(_)), "a reaper holds the run");
    agent
}

fn held(agent: &mut Agent) -> &mut Under {
    match &mut agent.run {
        Launched::Under(under) => under,
        Launched::Own(_) => panic!("no reaper"),
    }
}

fn reaper_of(agent: &mut Agent) -> i32 {
    held(agent).reaper.id() as i32
}

fn signal(number: i32, sig: i32) {
    // SAFETY: a process this test started.
    assert_eq!(unsafe { libc::kill(number, sig) }, 0);
}

/// Returns once it is stopped: the signal alone does not say so yet, and what runs on for a moment may still answer.
fn stop_process(number: i32) {
    signal(number, libc::SIGSTOP);
    wait_until("it is stopped", || std::fs::read_to_string(format!("/proc/{number}/stat")).unwrap().contains(") T "));
}

fn verdict(agent: &mut Agent) -> Gone {
    let mut said = Gone::NotSure;
    wait_until("a verdict", || {
        said = agent.gone();
        said != (Gone::NotYet { other: None })
    });
    said
}

fn output(agent: &mut Agent) -> String {
    let mut out = String::new();
    agent.child().stdout.take().unwrap().read_to_string(&mut out).unwrap();
    out
}

#[test]
fn the_start_check_passes_here_and_nothing_is_offered_yet() {
    assert!(able());
    assert!(!confirms());
}

#[test]
fn all_that_a_failed_run_started_ends_before_the_verdict() {
    let d = folder("all");
    // a session of its own, a parent that has gone, and two starts in a row
    let script = "setsid sh -c 'echo $$ >own; exec sleep 60' </dev/null >/dev/null 2>&1 &
sh -c 'sleep 60 </dev/null >/dev/null 2>&1 & echo $! >lost'
( ( sleep 60 </dev/null >/dev/null 2>&1 & echo $! >twice ) & )
while [ ! -s own ] || [ ! -s lost ] || [ ! -s twice ]; do sleep 0.02; done
exit 1";
    let mut agent = followed(sh(&d, script));
    assert_eq!(agent.wait(), Some(Some(1)));
    let left = ["own", "lost", "twice"].map(|f| number_in(&d.join(f)));
    let reaper = reaper_of(&mut agent);
    std::thread::sleep(Duration::from_millis(300));
    assert!(held(&mut agent).lives(), "no verdict while one lives");
    for number in left {
        assert!(runs(number));
        assert_eq!(parent_of(number), Some(reaper));
    }
    assert_eq!(agent.gone(), Gone::NotSure, "not before the run is said to be over");
    assert!(agent.over(true, &|| false));
    assert_eq!(verdict(&mut agent), Gone::Yes);
    assert!(left.iter().all(|n| !runs(*n)));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_run_that_ends_well_leaves_its_server() {
    let d = folder("server");
    let script = "setsid sh -c 'echo $$ >server; exec sleep 60' </dev/null >/dev/null 2>&1 & while [ ! -s server ]; do sleep 0.02; done";
    let mut agent = followed(sh(&d, script));
    assert_eq!(agent.wait(), Some(Some(0)));
    let server = number_in(&d.join("server"));
    assert!(!agent.over(false, &|| false));
    assert_eq!(agent.gone(), Gone::NotSure);
    let mut code = None;
    wait_until("the reaper goes", || {
        code = held(&mut agent).out.as_ref().and_then(|o| o.get().copied());
        code.is_some()
    });
    assert_eq!(code, Some(Some(0)));
    assert!(runs(server));
    signal(server, libc::SIGKILL);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn when_the_host_lets_go_without_a_word_all_ends() {
    let d = folder("letgo");
    let script = "setsid sh -c 'echo $$ >server; exec sleep 60' </dev/null >/dev/null 2>&1 & exec sleep 60";
    let mut agent = followed(sh(&d, script));
    let server = number_in(&d.join("server"));
    let (run, reaper) = (agent.number() as i32, reaper_of(&mut agent));
    drop(agent);
    wait_until("all ends and the reaper is collected", || !runs(server) && !runs(run) && parent_of(reaper).is_none());
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn when_the_host_is_killed_while_the_reaper_is_stopped_all_ends() {
    let d = folder("killedhost");
    let module = module_path!().split_once("::").unwrap().1;
    let mut host = Command::new(std::env::current_exe().unwrap());
    host.args(["--exact", &format!("{module}::helper"), "--ignored", "--nocapture", "--test-threads=1"]);
    let mut host = host.env("IKT_HOST", &d).stdin(Stdio::null()).stdout(Stdio::null()).spawn().unwrap();
    let all = ["reaper", "agent", "server"].map(|f| number_in(&d.join(f)));
    stop_process(all[0]);
    host.kill().unwrap();
    host.wait().unwrap();
    wait_until("all ends, the reaper with it", || all.iter().all(|n| !runs(*n)));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_zero_byte_in_what_the_program_is_given_starts_nothing() {
    let d = folder("zero");
    let changes: [fn(&mut Command); 4] = [
        |c| {
            c.arg("a\0b");
        },
        |c| {
            c.env("IKT_OF_THE_RUN", "a\0b");
        },
        |c| {
            c.env("IKT\0", "1");
        },
        |c| {
            c.current_dir("a\0b");
        },
    ];
    for change in changes {
        let with = || {
            let mut cmd = sh(&d, "echo >started");
            change(&mut cmd);
            cmd
        };
        assert!(command_bytes(&with()).is_err());
        assert!(start(with(), true).is_err());
        assert!(start(with(), false).is_err(), "as without a reaper");
    }
    assert!(command_bytes(&program(&d, "/bin/sh\0")).is_err());
    assert!(!d.join("started").exists());
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn output_exit_code_and_stop_are_as_without_a_reaper() {
    let d = folder("same");
    let run = |track: bool| {
        let mut agent = start(sh(&d, "echo MARK; cat; echo err >&2; exit 7"), track).unwrap();
        assert_eq!(matches!(agent.run, Launched::Under(_)), track);
        agent.child().stdin.take().unwrap().write_all(b"in\n").unwrap();
        let out = output(&mut agent);
        let mut err = String::new();
        agent.child().stderr.take().unwrap().read_to_string(&mut err).unwrap();
        (out.split_once("MARK\n").unwrap().1.to_string(), err, agent.wait())
    };
    assert_eq!(run(true), ("in\n".into(), "err\n".into(), Some(Some(7))));
    assert_eq!(run(true), run(false));
    let stopped = |track: bool| {
        let mut agent = start(sh(&d, "exec sleep 60"), track).unwrap();
        agent.stop(1);
        agent.wait()
    };
    assert_eq!(stopped(true), Some(None));
    assert_eq!(stopped(false), Some(None));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_stop_signals_one_way_to_ask_and_both_to_force() {
    assert_eq!(whom(true, 0), (true, false));
    assert_eq!(whom(true, 1), (true, false));
    assert_eq!(whom(true, 2), (true, true));
    assert_eq!(whom(false, 0), (false, true));
    assert_eq!(whom(false, 2), (false, true));
}

/// Times the threads of a process have gone to sleep: one more for each time it woke.
fn sleeps(number: i32) -> u64 {
    std::fs::read_dir(format!("/proc/{number}/task"))
        .unwrap()
        .flatten()
        .filter_map(|t| std::fs::read_to_string(t.path().join("status")).ok())
        .filter_map(|s| s.lines().find_map(|l| l.strip_prefix("voluntary_ctxt_switches:")?.trim().parse::<u64>().ok()))
        .sum()
}

/// Processor time a process has had, in the system's ticks (100 a second).
fn ticks(number: i32) -> u64 {
    let stat = std::fs::read_to_string(format!("/proc/{number}/stat")).unwrap();
    stat.rsplit_once(')').unwrap().1.split_whitespace().skip(11).take(2).map(|n| n.parse::<u64>().unwrap()).sum()
}

#[test]
fn the_reaper_sleeps_while_nothing_ends_and_sees_the_agent_end_at_once() {
    let d = folder("idle");
    let mut agent = followed(sh(&d, "exec sleep 30"));
    let reaper = reaper_of(&mut agent);
    std::thread::sleep(Duration::from_millis(300));
    let before = sleeps(reaper);
    std::thread::sleep(Duration::from_secs(3));
    let woke = sleeps(reaper) - before;
    assert!(woke <= 10, "{woke} times in 3 s");
    agent.stop(2);
    agent.wait();
    // the best of five: a busy machine can be late once, and an end that is not seen at once is seen a second later each time
    let quick = (0..5).find_map(|_| {
        let mut agent = followed(sh(&d, "exec sleep 0.3"));
        let began = Instant::now();
        assert_eq!(agent.wait(), Some(Some(0)));
        (began.elapsed() < Duration::from_millis(800)).then_some(agent)
    });
    let mut agent = quick.expect("the end of the agent is seen at once");
    // the ended agent is still there, and must not keep the reaper awake
    let reaper = reaper_of(&mut agent);
    let before = ticks(reaper);
    std::thread::sleep(Duration::from_secs(1));
    let busy = ticks(reaper) - before;
    assert!(busy < 20, "{busy} ticks in 1 s");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn an_interrupt_reaches_the_agent() {
    let d = folder("interrupt");
    let mut agent = followed(sh(&d, "trap 'echo got >>got; exit 3' INT; echo $$ >up; while :; do sleep 0.02; done"));
    number_in(&d.join("up"));
    agent.stop(0);
    assert_eq!(agent.wait(), Some(Some(3)));
    assert_eq!(std::fs::read_to_string(d.join("got")).unwrap(), "got\n");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_killed_reaper_leaves_the_agent_to_be_stopped_and_gives_no_verdict() {
    let d = folder("killed");
    let mut agent = followed(sh(&d, "echo $$ >up; exec sleep 60"));
    let run = number_in(&d.join("up"));
    signal(reaper_of(&mut agent), libc::SIGKILL);
    // by itself, before the host has asked anything of it
    wait_until("the agent ends", || !runs(run));
    agent.stop(0);
    assert_eq!(agent.wait(), Some(None));
    assert!(agent.over(true, &|| false));
    assert_eq!(verdict(&mut agent), Gone::NotSure);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_stopped_reaper_does_not_hold_the_host() {
    let d = folder("stopped");
    // while the agent runs
    let mut agent = followed(sh(&d, "echo $$ >up; exec sleep 60"));
    number_in(&d.join("up"));
    let reaper = reaper_of(&mut agent);
    stop_process(reaper);
    let began = Instant::now();
    agent.stop(2);
    assert_eq!(agent.wait(), Some(None));
    assert!(began.elapsed() < STEP * 3);
    assert_eq!(parent_of(reaper), None, "killed and collected");
    assert!(agent.over(true, &|| false));
    assert_eq!(agent.gone(), Gone::NotSure);
    // after `end`
    let mut agent = followed(sh(&d, "exit 1"));
    assert_eq!(agent.wait(), Some(Some(1)));
    let reaper = reaper_of(&mut agent);
    stop_process(reaper);
    assert!(agent.over(true, &|| false));
    assert_eq!(agent.gone(), Gone::NotYet { other: None });
    assert_eq!(verdict(&mut agent), Gone::NotSure);
    assert_eq!(parent_of(reaper), None);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn without_ready_the_program_starts_once_and_the_reaper_is_gone() {
    let d = folder("once");
    for part in ["mute", "gone", "stopped"] {
        let file = d.join(format!("{part}-reaper"));
        let wait = if part == "gone" { READY } else { STEP };
        let (run, _) = under(sh(&d, &format!("echo start >>{part}")), wait, |c| {
            c.env("IKT_REAP_PART", part).env("IKT_REAP_FILE", &file);
        })
        .unwrap();
        let Launched::Own(mut child) = run else { panic!("{part}: started as it is") };
        assert!(child.wait().unwrap().success());
        assert_eq!(std::fs::read_to_string(d.join(part)).unwrap(), "start\n", "{part}");
        assert_eq!(parent_of(number_in(&file)), None, "{part}: the reaper is collected");
    }
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn once_the_command_is_being_sent_a_failure_starts_nothing() {
    let d = folder("deaf");
    let started = under(sh(&d, "echo >started"), READY, |c| {
        c.env("IKT_REAP_PART", "deaf");
    });
    assert!(started.is_err());
    std::thread::sleep(Duration::from_millis(300));
    assert!(!d.join("started").exists());
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn the_code_of_the_verdict_without_end_is_not_yes() {
    let d = folder("early");
    let now = d.join("now");
    let (run, followed) = under(sh(&d, "exec sleep 60"), READY, |c| {
        c.env("IKT_REAP_PART", "early").env("IKT_REAP_NOW", &now);
    })
    .unwrap();
    let mut agent = Agent { run, track: true, followed };
    std::fs::write(&now, "").unwrap();
    wait_until("the reaper goes", || !held(&mut agent).lives());
    assert_eq!(held(&mut agent).reaper.try_wait().unwrap().unwrap().code(), Some(NONE_LEFT));
    assert_eq!(agent.wait(), Some(None));
    assert!(agent.over(true, &|| false));
    assert_eq!(verdict(&mut agent), Gone::NotSure);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn nothing_starts_without_the_whole_command() {
    let d = folder("half");
    let go = command_bytes(&sh(&d, "echo >started")).unwrap();
    for kept in [0, 3, go.len() / 2, go.len() - 1] {
        let Ok((mut reaper, mut wire)) = ready(READY, |_| {}) else { panic!("a reaper is ready") };
        wire.socket.write_all(&go[..kept]).unwrap();
        drop(wire);
        assert_eq!(reaper.wait().unwrap().code(), Some(1), "{kept} bytes");
    }
    assert!(!d.join("started").exists());
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn the_reaper_gets_no_variable_of_the_run_and_the_agent_gets_exactly_them() {
    let d = folder("variables");
    let file = d.join("reaper");
    let mut cmd = program(&d, "/usr/bin/env");
    // empty, so the loader has nothing to say about it
    cmd.env("LD_PRELOAD", "").env("IKT_OF_THE_RUN", "1");
    let (run, followed) = under(cmd, READY, |c| {
        c.env("IKT_REAP_FILE", &file);
    })
    .unwrap();
    let mut agent = Agent { run, track: true, followed };
    let out = output(&mut agent);
    let mut got: Vec<&str> = out.lines().filter(|l| l.contains('=')).collect();
    got.sort_unstable();
    assert_eq!(got, ["IKT_OF_THE_RUN=1", "LD_PRELOAD="]);
    for name in std::fs::read_to_string(&file).unwrap().lines().skip(1) {
        assert!(["IKT_REAP", "IKT_REAP_FILE", "LD_LIBRARY_PATH"].contains(&name), "{name}");
    }
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn the_agent_holds_no_socket_of_the_reaper() {
    let d = folder("socket");
    let sockets = |track: bool| {
        let mut agent = start(sh(&d, "echo MARK; ls -l /proc/$$/fd"), track).unwrap();
        let out = output(&mut agent);
        agent.wait();
        out.split_once("MARK\n").unwrap().1.matches("socket:").count()
    };
    assert_eq!(sockets(true), sockets(false));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn the_word_is_refused_by_hand() {
    let d = folder("byhand");
    let file = std::fs::File::create(d.join("plain")).unwrap();
    let (made_here, _other) = UnixStream::pair().unwrap();
    assert_eq!(peer(file.as_raw_fd()), None);
    assert_eq!(peer(made_here.as_raw_fd()), Some(std::process::id() as i32), "not the parent of this process");
    let numbers = [file.as_raw_fd(), made_here.as_raw_fd(), 999_999].map(|n| n.to_string());
    for word in numbers.iter().map(|n| Some(n.as_str())).chain([None, Some("x"), Some("-1")]) {
        assert_eq!(reap_run(word), 2, "{word:?}");
    }
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn without_the_handle_calls_it_is_not_offered_and_starts_as_before() {
    let d = folder("nohandle");
    assert!(!able_with(false));
    let (run, _) = start_if(sh(&d, "exit 0"), true, false).unwrap();
    let Launched::Own(mut child) = run else { panic!("started as it is") };
    assert!(child.wait().unwrap().success());
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_command_too_large_starts_nothing() {
    let d = folder("large");
    let mut cmd = sh(&d, "echo >started");
    cmd.env("IKT_LARGE", "x".repeat(8 << 20));
    assert!(start(cmd, true).is_err());
    assert!(!d.join("started").exists());
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_program_that_is_not_there_is_the_same_error_as_without_a_reaper() {
    let d = folder("missing");
    let error = |track: bool| start(program(&d, "/nonexistent/ikt"), track).err().map(|e| (e.kind(), e.raw_os_error()));
    assert_eq!(error(true), error(false));
    assert_eq!(error(true).map(|e| e.0), Some(std::io::ErrorKind::NotFound));
    let _ = std::fs::remove_dir_all(&d);
}
