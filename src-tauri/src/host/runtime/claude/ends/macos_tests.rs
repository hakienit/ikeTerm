//! What is ended, what blocks a `Yes` and what is not sure: first on lists made up here, then with processes of these tests.

use super::*;
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};

/// The coalition of this "host", and another one.
const HOST: u64 = 100;
const ELSEWHERE: u64 = 7;
const ME: u32 = 50;
const AGENT: u32 = 60;

fn process(pid: u32, parent: u32, group: u32, started: &str) -> Process {
    Process { pid, parent, group, started: started.into() }
}

/// A line of a made-up list: number, parent, group and start time.
type Line = (u32, u32, u32, &'static str);

/// A machine that answers what a test says. Nothing it is asked to end goes away.
#[derive(Default)]
struct Fake {
    list: Mutex<Option<Vec<Line>>>,
    marks: Mutex<HashMap<u32, Mark>>,
    paths: Mutex<HashMap<u32, String>>,
    ended: Mutex<Vec<u32>>,
    /// What the list is from the second time it is asked on.
    next: Mutex<Option<Vec<Line>>>,
}

impl System for Fake {
    fn list(&self) -> Option<Vec<Process>> {
        let mut list = self.list.lock().unwrap();
        let now = list.as_ref().map(|all| all.iter().map(|p| process(p.0, p.1, p.2, p.3)).collect());
        if let Some(next) = self.next.lock().unwrap().take() {
            *list = Some(next);
        }
        now
    }
    fn mark(&self, pid: u32) -> Mark {
        self.marks.lock().unwrap().get(&pid).copied().unwrap_or(Mark::Of(HOST))
    }
    fn path(&self, pid: u32) -> Option<String> {
        self.paths.lock().unwrap().get(&pid).cloned()
    }
    fn end(&self, pid: u32) {
        self.ended.lock().unwrap().push(pid);
    }
}

/// The first process, an app, this host under it, and `more`.
fn machine(more: &[Line]) -> Arc<Fake> {
    let fake = Fake::default();
    let mut all = vec![(1, 0, 1, "t0"), (40, 1, 40, "t0"), (ME, 40, ME, "t0")];
    all.extend(more);
    *fake.list.lock().unwrap() = Some(all);
    Arc::new(fake)
}

/// A failed run of `AGENT`, which started at `t1`; what was there before it is the app and this host.
fn failed(os: &Arc<Fake>) -> Followed {
    let before = [(1, "t0"), (40, "t0"), (ME, "t0")].map(|(pid, at)| (pid, at.to_string())).into();
    let run = Run { os: os.clone(), me: ME, before, known: HashSet::from([(AGENT, "t1".into())]), looked: Instant::now(), failed: true, settle: Duration::ZERO };
    Followed { run: Some(run) }
}

fn ended(os: &Fake) -> Vec<u32> {
    let mut all = os.ended.lock().unwrap().clone();
    all.sort_unstable();
    all.dedup();
    all
}

#[test]
fn what_is_ended_is_the_runs_and_never_this_host_or_what_it_runs_under() {
    // 61 is in the agent's group, 62 below it in a group of its own, 63 in that group; 70 is unrelated
    let os = machine(&[(AGENT, 1, AGENT, "t1"), (61, 1, AGENT, "t2"), (62, 61, 62, "t2"), (63, 1, 62, "t2"), (70, 1, 70, "t2"), (51, ME, ME, "t2")]);
    // the app and this host are made to look like members of the run's group
    let list = os.list.lock().unwrap().as_mut().map(|all| {
        for p in all.iter_mut().filter(|p| p.0 == 40 || p.0 == ME || p.0 == 1) {
            p.2 = AGENT;
        }
    });
    assert!(list.is_some());
    let mut run = failed(&os);
    assert_eq!(run.gone(), Gone::NotYet { other: None });
    assert_eq!(ended(&os), [AGENT, 61, 62, 63]);

    // this host below the agent: it, and what is below it, are not the run's
    let os = machine(&[(AGENT, 1, AGENT, "t1"), (64, AGENT, AGENT, "t2")]);
    os.list.lock().unwrap().as_mut().unwrap()[2] = (ME, AGENT, ME, "t0");
    os.list.lock().unwrap().as_mut().unwrap().push((51, ME, ME, "t2"));
    failed(&os).gone();
    assert_eq!(ended(&os), [AGENT, 64]);
}

#[test]
fn a_number_that_another_process_has_now_gets_no_signal() {
    let os = machine(&[(AGENT, 1, AGENT, "t9"), (64, AGENT, AGENT, "t9")]);
    assert_eq!(failed(&os).gone(), Gone::NotYet { other: Some(AGENT) });
    assert!(ended(&os).is_empty());
}

#[test]
fn an_orphan_of_the_hosts_coalition_blocks_and_only_that() {
    let gone = |more: &[Line], marks: &[(u32, Mark)]| {
        let os = machine(more);
        os.marks.lock().unwrap().extend(marks.iter().copied());
        let said = failed(&os).gone();
        assert!(ended(&os).is_empty(), "nothing that is not known to be the run's gets a signal");
        said
    };
    let orphan = [(80, 1, 80, "t2")];
    let blocked = Gone::NotYet { other: Some(80) };
    assert_eq!(gone(&orphan, &[]), blocked);
    assert_eq!(gone(&orphan, &[(80, Mark::Of(ELSEWHERE))]), Gone::Yes);
    assert_eq!(gone(&orphan, &[(80, Mark::Gone)]), Gone::Yes);
    assert_eq!(gone(&orphan, &[(80, Mark::Unread)]), Gone::NotSure);
    assert_eq!(gone(&orphan, &[(ME, Mark::Unread)]), Gone::NotSure);
    assert_eq!(gone(&orphan, &[(ME, Mark::Of(0))]), Gone::NotSure);
    // its parent is not the first process: outside the coalition or unreadable counts as an orphan, inside it does not
    let child = [(90, 1, 90, "t2"), (80, 90, 80, "t2")];
    for parent in [Mark::Of(ELSEWHERE), Mark::Unread, Mark::Gone] {
        assert_eq!(gone(&[(80, 90, 80, "t2")], &[(90, parent)]), blocked, "{parent:?}");
    }
    assert_eq!(gone(&child, &[]), Gone::NotYet { other: Some(90) });
    assert_eq!(gone(&[(80, 40, 80, "t2")], &[]), Gone::Yes);
    // below this host
    assert_eq!(gone(&[(80, ME, 80, "t2")], &[]), Gone::Yes);
    // there before the run: its number and start time are in that list
    assert_eq!(gone(&[(40, 1, 40, "t0")], &[]), Gone::Yes);
}

#[test]
fn a_list_that_cannot_be_read_is_not_sure_and_a_run_without_one_is_not_followed() {
    let os = machine(&[]);
    let mut run = failed(&os);
    assert_eq!(run.gone(), Gone::Yes);
    *os.list.lock().unwrap() = None;
    assert_eq!(run.gone(), Gone::NotSure);
    let mut never = Followed::of(os.clone(), true);
    never.over(true, &|| false);
    assert_eq!(never.gone(), Gone::NotSure);
    // nor one that was not asked to be followed, or whose agent is not in the list
    *os.list.lock().unwrap() = Some(vec![]);
    for track in [false, true] {
        let mut run = Followed::of(os.clone(), track);
        run.started(AGENT);
        run.over(true, &|| false);
        assert_eq!(run.gone(), Gone::NotSure, "{track}");
    }
}

#[test]
fn what_will_not_end_is_waited_for_and_then_left_as_not_yet() {
    let os = machine(&[(AGENT, 1, AGENT, "t1"), (61, 1, AGENT, "t2")]);
    let mut run = failed(&os);
    run.run.as_mut().unwrap().settle = Duration::from_millis(250);
    let began = Instant::now();
    run.over(true, &|| false);
    assert!(began.elapsed() >= Duration::from_millis(250));
    assert_eq!(run.gone(), Gone::NotYet { other: None });
    assert!(os.ended.lock().unwrap().len() > 2, "asked again at each look");
}

#[test]
fn only_the_three_helpers_under_the_first_process_are_left_out() {
    let said = |parent: u32, path: Option<&str>| {
        let os = machine(&[(80, parent, 80, "t2")]);
        os.marks.lock().unwrap().insert(90, Mark::Of(ELSEWHERE));
        if let Some(path) = path {
            os.paths.lock().unwrap().insert(80, path.into());
        }
        failed(&os).gone()
    };
    for helper in WINDOW_HELPERS {
        assert_eq!(said(1, Some(helper)), Gone::Yes, "{helper}");
        assert_eq!(said(90, Some(helper)), Gone::NotYet { other: Some(80) }, "under another parent: {helper}");
        let elsewhere = format!("/tmp/{}", helper.rsplit('/').next().unwrap());
        assert_eq!(said(1, Some(&elsewhere)), Gone::NotYet { other: Some(80) }, "{elsewhere}");
    }
    for other in [None, Some("/System/Library/CoreServices/Finder.app/Contents/MacOS/Finder")] {
        assert_eq!(said(1, other), Gone::NotYet { other: Some(80) }, "{other:?}");
    }
}

#[test]
fn a_group_whose_leader_has_gone_counts_only_while_a_known_member_stands_in_it() {
    // the agent has gone, and nothing of its group was seen: the number may name another group by now
    let os = machine(&[(61, 1, AGENT, "t2")]);
    assert_eq!(failed(&os).gone(), Gone::NotYet { other: Some(61) });
    assert!(ended(&os).is_empty());
    // one member was seen, so it is still that group
    let os = machine(&[(61, 1, AGENT, "t2"), (65, 1, AGENT, "t2")]);
    let mut run = failed(&os);
    run.run.as_mut().unwrap().known.insert((65, "t2".into()));
    run.gone();
    assert_eq!(ended(&os), [61, 65]);
    // a number seen before with another start time is another process
    let os = machine(&[(61, 1, AGENT, "t2"), (65, 1, AGENT, "t3")]);
    let mut run = failed(&os);
    run.run.as_mut().unwrap().known.insert((65, "t2".into()));
    run.gone();
    assert!(ended(&os).is_empty());
}

#[test]
fn what_was_there_before_is_never_the_runs() {
    let os = machine(&[(AGENT, 1, AGENT, "t1"), (61, 1, AGENT, "t0"), (62, AGENT, 62, "t0")]);
    let mut run = failed(&os);
    run.run.as_mut().unwrap().before.extend([(61, "t0".to_string()), (62, "t0".to_string())]);
    run.gone();
    assert_eq!(ended(&os), [AGENT]);
}

#[test]
fn a_list_without_this_host_or_the_first_process_is_not_sure() {
    for lacks in [1, ME] {
        let os = machine(&[]);
        let mut run = failed(&os);
        os.list.lock().unwrap().as_mut().unwrap().retain(|p| p.0 != lacks);
        assert_eq!(run.gone(), Gone::NotSure, "{lacks}");
        let mut never = Followed::of(os.clone(), true);
        never.over(true, &|| false);
        assert_eq!(never.gone(), Gone::NotSure, "{lacks}");
    }
    let os = machine(&[]);
    *os.list.lock().unwrap() = Some(vec![]);
    assert_eq!(failed(&os).gone(), Gone::NotSure);
}

#[test]
fn a_yes_takes_two_lists_with_nothing_left() {
    // the second list shows what the first did not
    let os = machine(&[]);
    *os.next.lock().unwrap() = Some(vec![(1, 0, 1, "t0"), (ME, 1, ME, "t0"), (81, 1, 81, "t2")]);
    assert_eq!(failed(&os).gone(), Gone::NotYet { other: Some(81) });
    // one that is in both and has no mark had ended before the second was made
    let os = machine(&[(80, 1, 80, "t2")]);
    os.marks.lock().unwrap().insert(80, Mark::Gone);
    assert_eq!(failed(&os).gone(), Gone::Yes);
    // one that first shows on the second list and has ended by its mark may have left something
    let os = machine(&[]);
    os.marks.lock().unwrap().insert(81, Mark::Gone);
    *os.next.lock().unwrap() = Some(vec![(1, 0, 1, "t0"), (ME, 1, ME, "t0"), (81, 1, 81, "t2")]);
    let mut run = failed(&os);
    assert_eq!(run.gone(), Gone::NotYet { other: None });
    assert_eq!(run.gone(), Gone::Yes, "and it has ended when it is asked again");
    // unless its parent is there and in another coalition: it was never the host's
    let os = machine(&[(90, 1, 90, "t2")]);
    os.marks.lock().unwrap().extend([(81, Mark::Gone), (90, Mark::Of(ELSEWHERE))]);
    *os.next.lock().unwrap() = Some(vec![(1, 0, 1, "t0"), (ME, 1, ME, "t0"), (90, 1, 90, "t2"), (81, 90, 90, "t2")]);
    assert_eq!(failed(&os).gone(), Gone::Yes);
}

#[test]
fn what_a_left_out_helper_started_blocks() {
    let os = machine(&[(80, 1, 80, "t2"), (81, 80, 80, "t2")]);
    os.paths.lock().unwrap().insert(80, WINDOW_HELPERS[1].into());
    assert_eq!(failed(&os).gone(), Gone::NotYet { other: Some(81) });
}

#[test]
fn a_stop_ends_the_wait_for_what_will_not_end() {
    let os = machine(&[(AGENT, 1, AGENT, "t1")]);
    let mut run = failed(&os);
    run.run.as_mut().unwrap().settle = SETTLE;
    let began = Instant::now();
    run.over(true, &|| true);
    assert!(began.elapsed() < Duration::from_secs(2), "{:?}", began.elapsed());
    assert_eq!(ended(&os), [AGENT], "asked to end all the same");
}

#[test]
fn a_list_for_a_look_is_shared_and_a_slow_one_holds_no_one() {
    let last = Mutex::new(None);
    let one = || Some(vec![process(1, 0, 1, "t0")]);
    let (say, heard) = mpsc::channel::<()>();
    let (begins, begun) = mpsc::channel::<()>();
    std::thread::scope(|s| {
        let shared_one = &last;
        let slow = s.spawn(move || {
            shared(shared_one, move || {
                let _ = begins.send(());
                let _ = heard.recv();
                None
            })
        });
        begun.recv().unwrap();
        // made while the slow one is being made
        assert_eq!(shared(&last, one).map(|l| l.len()), Some(1));
        assert!(shared(&last, || panic!("the list made a moment ago serves")).is_some());
        say.send(()).unwrap();
        assert!(slow.join().unwrap().is_none());
    });
    assert!(last.lock().unwrap().as_ref().is_some_and(|(_, list)| list.is_some()), "the slow failure does not take the place of a newer list");
    let failed = Mutex::new(None);
    assert!(shared(&failed, || None).is_none());
    assert!(shared(&failed, || panic!("a read that failed is not tried again at once")).is_none());
}

#[test]
fn each_part_of_the_check_has_to_hold() {
    let ok = Mark::Of(HOST);
    let first = Mark::Of(ELSEWHERE);
    assert!(holds(ok, Some(ok), first));
    // a record of another size reads `Unread`
    assert!(!holds(Mark::Unread, Some(Mark::Unread), first));
    assert!(!holds(Mark::Of(0), Some(Mark::Of(0)), first));
    for child in [None, Some(first), Some(Mark::Unread), Some(Mark::Gone)] {
        assert!(!holds(ok, child, first), "{child:?}");
    }
    for first in [ok, Mark::Unread, Mark::Gone] {
        assert!(!holds(ok, Some(ok), first), "{first:?}");
    }
    assert_eq!(within(CHECK, || true), Some(true));
    let late = within(Duration::from_millis(20), || {
        std::thread::sleep(Duration::from_millis(500));
        true
    });
    assert_eq!(late, None);
    // a machine whose call answers nothing fails it
    assert!(!check(&Fake { marks: Mutex::new(HashMap::from([(std::process::id(), Mark::Unread)])), ..Default::default() }));
}

/// CI runs this on macOS: a system that changed the call shows here. Without the time limit, which a busy machine can pass.
#[test]
fn the_call_answers_on_this_system() {
    assert!(check(&Machine));
}

// ------------------------------------------------------------------------------------------------------------------------------
// With processes. Only those a test names count as the host's coalition, so what else runs on the machine says nothing.

#[derive(Default)]
struct Named(Mutex<HashSet<u32>>);

impl System for Named {
    fn list(&self) -> Option<Vec<Process>> {
        Machine.list()
    }
    fn mark(&self, pid: u32) -> Mark {
        match pid == std::process::id() || self.0.lock().unwrap().contains(&pid) {
            true => Machine.mark(pid),
            false => Mark::Of(u64::MAX),
        }
    }
    fn path(&self, pid: u32) -> Option<String> {
        Machine.path(pid)
    }
    fn end(&self, pid: u32) {
        Machine.end(pid)
    }
}

/// A shell line that starts a program which waits a short while in a session of its own, and goes on once it is there; its number is
/// then in `file`.
fn detached(file: &str) -> String {
    let own = format!(r#"POSIX::setsid(); open F, ">", "{file}"; print F "$$\n"; close F; exec "sleep", "30""#);
    format!("perl -MPOSIX -e '{own}' </dev/null >/dev/null 2>&1 & while [ ! -s {file} ]; do sleep 0.02; done")
}

fn folder(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("ikt-ends-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn until(what: impl Fn() -> bool) {
    let end = Instant::now() + Duration::from_secs(20);
    while !what() {
        assert!(Instant::now() < end, "waited too long");
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// Runs: a zombie has ended.
fn there(pid: u32) -> bool {
    Command::new("ps").args(["-o", "stat=", "-p", &pid.to_string()]).output().is_ok_and(|o| {
        let said = String::from_utf8_lossy(&o.stdout);
        !said.trim().is_empty() && !said.trim().starts_with('Z')
    })
}

fn number(file: &Path, os: &Named) -> u32 {
    until(|| std::fs::read_to_string(file).is_ok_and(|t| t.ends_with('\n')));
    let pid = std::fs::read_to_string(file).unwrap().trim().parse().unwrap();
    os.0.lock().unwrap().insert(pid);
    pid
}

/// A followed agent that runs `script` in `dir`; its input is open until the test closes it.
fn agent(os: &Arc<Named>, dir: &Path, script: &str) -> (Followed, Child) {
    let mut cmd = Command::new("/bin/sh");
    cmd.args(["-c", script]).current_dir(dir).stdin(Stdio::piped()).stdout(Stdio::null());
    let mut followed = Followed::of(os.clone(), true);
    let child = spawn(cmd).unwrap();
    followed.started(child.id());
    (followed, child)
}

#[test]
fn what_left_the_agents_group_is_found_ended_and_confirmed() {
    let (os, dir) = (Arc::new(Named::default()), folder("group"));
    let (mut run, mut child) = agent(&os, &dir, &format!("{}; read x; exit 1", detached("left")));
    let left = number(&dir.join("left"), &os);
    run.look(true);
    assert_eq!(run.gone(), Gone::NotSure, "it still runs");
    drop(child.stdin.take());
    child.wait().unwrap();
    assert!(there(left));
    run.over(true, &|| false);
    until(|| !there(left));
    assert_eq!(run.gone(), Gone::Yes);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn what_was_seen_stays_the_runs_when_its_parent_ends_first() {
    let (os, dir) = (Arc::new(Named::default()), folder("parent"));
    std::fs::write(dir.join("middle.sh"), format!("{}\nwhile [ ! -e go ]; do sleep 0.05; done\n: > done\n", detached("left"))).unwrap();
    let (mut run, mut child) = agent(&os, &dir, "/bin/sh middle.sh >/dev/null & read x; exit 1");
    let left = number(&dir.join("left"), &os);
    run.look(true);
    std::fs::write(dir.join("go"), "").unwrap();
    until(|| dir.join("done").exists());
    drop(child.stdin.take());
    child.wait().unwrap();
    run.over(true, &|| false);
    until(|| !there(left));
    assert_eq!(run.gone(), Gone::Yes);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn an_orphan_that_was_not_seen_blocks_until_it_ends_and_gets_no_signal() {
    let (os, dir) = (Arc::new(Named::default()), folder("orphan"));
    // one leads a group of its own; the other is in the group of a leader that has ended
    let member = r#"my $p = fork(); if ($p) { print "$p\n"; exit 0 } open STDOUT, ">", "/dev/null"; exec "sleep", "30""#;
    std::fs::write(dir.join("member.pl"), format!("use POSIX; POSIX::setsid(); {member}\n")).unwrap();
    std::fs::write(dir.join("middle.sh"), format!("{}\n(perl member.pl 2>/dev/null) > member\n", detached("lead"))).unwrap();
    let (mut run, mut child) = agent(&os, &dir, "read x; /bin/sh middle.sh; exit 1");
    child.stdin.take().unwrap().write_all(b"go\n").unwrap();
    child.wait().unwrap();
    let (lead, member) = (number(&dir.join("lead"), &os), number(&dir.join("member"), &os));
    run.over(true, &|| false);
    let first = run.gone();
    assert!(first == Gone::NotYet { other: Some(lead) } || first == Gone::NotYet { other: Some(member) }, "{first:?}");
    assert!(there(lead) && there(member), "not the run's for certain: no signal");
    Machine.end(lead);
    until(|| !there(lead));
    assert_eq!(run.gone(), Gone::NotYet { other: Some(member) });
    Machine.end(member);
    until(|| !there(member));
    assert_eq!(run.gone(), Gone::Yes);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn what_was_there_before_and_what_is_below_the_host_block_nothing() {
    let (os, dir) = (Arc::new(Named::default()), folder("before"));
    let mut shell = Command::new("/bin/sh");
    shell.args(["-c", &detached("old")]).current_dir(&dir);
    assert!(shell.status().unwrap().success());
    let old = number(&dir.join("old"), &os);
    let (mut run, mut child) = agent(&os, &dir, "exit 1");
    let mut below = Command::new("sleep").arg("30").spawn().unwrap();
    os.0.lock().unwrap().insert(below.id());
    child.wait().unwrap();
    run.over(true, &|| false);
    assert_eq!(run.gone(), Gone::Yes);
    assert!(there(old) && there(below.id()));
    Machine.end(old);
    below.kill().unwrap();
    below.wait().unwrap();
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_run_that_did_not_fail_leaves_what_it_started() {
    let (os, dir) = (Arc::new(Named::default()), folder("left"));
    let (mut run, mut child) = agent(&os, &dir, &format!("{}; read x", detached("left")));
    let left = number(&dir.join("left"), &os);
    run.look(true);
    drop(child.stdin.take());
    child.wait().unwrap();
    run.over(false, &|| false);
    assert_eq!(run.gone(), Gone::NotSure);
    assert!(there(left));
    Machine.end(left);
    let _ = std::fs::remove_dir_all(dir);
}
