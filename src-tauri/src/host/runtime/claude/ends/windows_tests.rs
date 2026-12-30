//! The job of a run with real processes. The processes are this test binary itself, started as `helper`, so what each does is fixed.

use super::*;
use crate::platform::{JobStep, JOB_FAILS, JOB_FLAGS};
use std::path::{Path, PathBuf};
use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
use windows_sys::Win32::System::Threading::{OpenProcess, WaitForSingleObject, CREATE_BREAKAWAY_FROM_JOB, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE};

/// No wait of a test is longer.
const LONG: Duration = Duration::from_secs(30);

fn within(limit: Duration, mut yes: impl FnMut() -> bool) -> bool {
    let until = Instant::now() + limit;
    while !yes() {
        if Instant::now() >= until {
            return false;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    true
}

fn wait_until(what: &str, yes: impl FnMut() -> bool) {
    assert!(within(LONG, yes), "gave up waiting for {what}");
}

/// What the helpers of `file` wrote on stderr: why one of them said nothing.
fn errors(file: &Path) -> String {
    std::fs::read_to_string(file.with_extension("err")).unwrap_or_default()
}

fn folder(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("iketerm-job-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// This test binary as `helper`, playing `part`.
fn start(part: &str, file: &Path) -> Command {
    let module = module_path!().split_once("::").map_or("", |x| x.1);
    let mut cmd = Command::new(std::env::current_exe().unwrap());
    cmd.args(["--exact", &format!("{module}::helper"), "--ignored", "--nocapture", "--test-threads=1"]).env("IKT_JOB_PART", part).env("IKT_JOB_FILE", file);
    let errors = std::fs::OpenOptions::new().create(true).append(true).open(file.with_extension("err")).unwrap();
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(errors);
    cmd
}

fn say(file: &Path, what: &str) {
    let tmp = file.with_extension("tmp");
    std::fs::write(&tmp, what).unwrap();
    std::fs::rename(&tmp, file).unwrap();
}

fn read(file: &Path) -> String {
    assert!(within(LONG, || file.exists()), "a process said nothing: {}", errors(file));
    std::fs::read_to_string(file).unwrap()
}

/// Not a test: what the others start as a process of a run. It does nothing unless `IKT_JOB_PART` names a part.
#[test]
#[ignore = "a process that other tests start"]
fn helper() {
    let Ok(part) = std::env::var("IKT_JOB_PART") else { return };
    let file = PathBuf::from(std::env::var_os("IKT_JOB_FILE").unwrap());
    match part.as_str() {
        // starts the sleeper and ends, so that the sleeper has lost its parent
        "parent" => drop(start("sleeper", &file).spawn().unwrap()),
        "sleeper" => {
            say(&file, &std::process::id().to_string());
            std::thread::sleep(Duration::from_secs(60));
        }
        "once" => {
            use std::io::Write;
            writeln!(std::fs::OpenOptions::new().create(true).append(true).open(&file).unwrap(), "ran").unwrap();
            std::thread::sleep(Duration::from_secs(60));
        }
        "breakaway" => {
            let mut leaving = start("sleeper", &file);
            leaving.creation_flags(CREATE_BREAKAWAY_FROM_JOB);
            if let Err(e) = leaving.spawn() {
                say(&file, &format!("refused {}", e.raw_os_error().unwrap_or(0)));
            }
        }
        "nested" => {
            a_lost_child_ends_before_yes("nested-inner");
            say(&file, "held");
        }
        other => panic!("no part {other}"),
    }
}

/// Starts a run as `ends::start` does.
fn run(cmd: Command, track: bool) -> (Child, Followed) {
    let mut followed = Followed::before(track);
    let child = spawn(cmd).unwrap();
    followed.started(child.id());
    (child, followed)
}

/// A process by its number, held so that the number stays its own.
struct Proc(HANDLE);

impl Proc {
    fn of(number: &str) -> Proc {
        // SAFETY: a plain call; the handle is checked and closed by `drop`.
        let handle = unsafe { OpenProcess(PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, 0, number.trim().parse().unwrap()) };
        assert!(!handle.is_null(), "the process is there");
        Proc(handle)
    }

    fn ended(&self, within: Duration) -> bool {
        // SAFETY: the handle held by this value.
        unsafe { WaitForSingleObject(self.0, within.as_millis() as u32) == WAIT_OBJECT_0 }
    }
}

impl Drop for Proc {
    fn drop(&mut self) {
        // SAFETY: closed once.
        unsafe { CloseHandle(self.0) };
    }
}

/// A run whose program leaves a process behind, then fails: the process is in the job, ends, and only then is it `Yes`.
fn a_lost_child_ends_before_yes(name: &str) {
    let d = folder(name);
    let file = d.join("pid");
    let (mut child, mut followed) = run(start("parent", &file), true);
    let left = Proc::of(&read(&file));
    wait_until("the program to end", || child.try_wait().unwrap().is_some());
    let job = followed.job.as_ref().expect("a job of its own");
    assert!(job.holds(left.0), "what lost its parent is in the job");
    assert!(!job.inherited(), "the handle of a job goes to no program");
    assert!(!left.ended(Duration::ZERO));
    assert_eq!(followed.gone(), Gone::NotSure, "a run that is not over is not asked about");
    followed.over(true, &|| false);
    assert!(left.ended(LONG), "ended with the job");
    wait_until("Yes", || followed.gone() == Gone::Yes);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn what_lost_its_parent_is_in_the_job_and_ends_before_yes() {
    a_lost_child_ends_before_yes("lost");
}

/// A host may be in a job itself: the whole case again, in a process that is in one.
#[test]
fn a_job_inside_a_job_holds_a_run() {
    let d = folder("nested");
    let file = d.join("said");
    let (mut outer, _job) = spawn_in_job(&mut start("nested", &file), true, 0).unwrap();
    // the inner case waits several times itself, and starts the test binary three times
    assert!(within(LONG * 6, || outer.try_wait().unwrap().is_some()), "the inner case did not end: {}", errors(&file));
    assert!(outer.wait().unwrap().success(), "the inner case failed: {}", errors(&file));
    assert_eq!(read(&file), "held");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_run_with_no_job_of_its_own_starts_once_and_is_never_sure() {
    for (n, fail) in [JobStep::Make, JobStep::Limit, JobStep::Join].into_iter().enumerate() {
        let d = folder(&format!("no-job-{n}"));
        let file = d.join("ran");
        let never = d.join("never");
        JOB_FAILS.set(fail);
        // what a check is started with: no job, no start
        assert!(spawn_in_job(&mut start("once", &never), true, 0).is_err());
        let (mut child, mut followed) = run(start("once", &file), true);
        assert!(!check(), "a start check with the same failure");
        JOB_FAILS.set(JobStep::None);
        assert!(within(LONG, || std::fs::read_to_string(&file).is_ok_and(|t| !t.is_empty())), "the program did not run: {}", errors(&file));
        assert!(followed.job.is_none());
        assert!(job::holds(child.as_raw_handle() as _), "in the job of the host");
        followed.over(true, &|| false);
        assert_eq!(followed.gone(), Gone::NotSure);
        child.kill().unwrap();
        child.wait().unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap().lines().count(), 1, "the first try never ran");
        assert!(!never.exists(), "ended while it was suspended");
        let _ = std::fs::remove_dir_all(&d);
    }
}

#[test]
fn what_a_run_that_did_not_fail_leaves_stays_until_its_job_is_closed() {
    for (n, (failed, track)) in [(false, true), (true, false)].into_iter().enumerate() {
        let d = folder(&format!("stays-{n}"));
        let file = d.join("pid");
        let (mut child, mut followed) = run(start("parent", &file), track);
        let left = Proc::of(&read(&file));
        wait_until("the program to end", || child.try_wait().unwrap().is_some());
        followed.over(failed, &|| false);
        assert!(!left.ended(Duration::from_millis(500)), "{failed} {track}: it stays");
        drop(followed);
        assert!(!left.ended(Duration::from_millis(500)), "{failed} {track}: its job is kept");
        // closing the job, as the end of the host does
        held(&LEFT).retain(|job| !job.holds(left.0));
        assert!(left.ended(LONG), "{failed} {track}: ends with the job");
        let _ = std::fs::remove_dir_all(&d);
    }
}

#[test]
fn asked_again_the_job_is_ended_again() {
    let d = folder("again");
    let file = d.join("pid");
    let (mut child, mut followed) = run(start("sleeper", &file), true);
    read(&file);
    // as after an end that missed one: the run is over, and something is in the job
    followed.failed = true;
    assert_eq!(followed.gone(), Gone::NotYet { other: None });
    wait_until("Yes", || followed.gone() == Gone::Yes);
    child.wait().unwrap();
    let _ = std::fs::remove_dir_all(&d);
}

/// The flags are read where they are built: a program cannot be asked which process group it is in, and a console signal of this process does
/// not reach one that has no window of ours. The start with no job of its own uses the same `FLAGS`; its flags are not read back.
#[test]
fn a_run_starts_in_a_process_group_of_its_own_and_may_not_leave_the_job() {
    use windows_sys::Win32::System::Threading::{CREATE_NEW_PROCESS_GROUP, CREATE_NO_WINDOW, CREATE_SUSPENDED};
    let d = folder("flags");
    JOB_FLAGS.set(0);
    let (mut child, _followed) = run(start("once", &d.join("ran")), true);
    let flags = JOB_FLAGS.get();
    let _ = child.kill();
    let _ = child.wait();
    // exactly these: the flag that lets a program leave the job is not among them
    assert_eq!(flags, CREATE_SUSPENDED | CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_process_that_asks_to_leave_the_job_stays_in_it() {
    let d = folder("breakaway");
    let file = d.join("said");
    let (mut child, mut followed) = run(start("breakaway", &file), true);
    let said = read(&file);
    match said.strip_prefix("refused ") {
        Some(code) => assert_eq!(code, "5", "access denied"),
        None => assert!(followed.job.as_ref().unwrap().holds(Proc::of(&said).0), "started, and in the job"),
    }
    wait_until("the program to end", || child.try_wait().unwrap().is_some());
    followed.over(true, &|| false);
    wait_until("Yes", || followed.gone() == Gone::Yes);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn the_start_check_holds_here_and_nothing_is_offered_yet() {
    assert!(check());
    assert!(!confirms(), "Windows offers no retry");
}

/// Prints how a job counts a program started by an app execution alias (IKE-508), and asserts nothing. A job counts every process it has
/// had: an alias run through `cmd` is read against a program of the system run the same way. Added to the summary of a CI step, and run
/// only where there is one.
#[test]
fn what_a_program_started_by_its_alias_does() {
    let Some(summary) = std::env::var_os("GITHUB_STEP_SUMMARY") else { return };
    let counted = |cmd: &mut Command| {
        let (mut child, job) = spawn_in_job(cmd, true, 0).map_err(|e| e.to_string())?;
        let inside = job.holds(child.as_raw_handle() as _);
        let until = Instant::now() + LONG;
        while child.try_wait().is_ok_and(|s| s.is_none()) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        let code = child.try_wait().ok().flatten().and_then(|s| s.code());
        Ok::<_, String>((inside, job.total(), job.active(), code))
    };
    let shell = system_program("cmd.exe").unwrap();
    let through_cmd = |program: &Path| {
        let mut cmd = Command::new(&shell);
        cmd.raw_arg(format!("/d /s /c \"\"{}\" --version\"", program.display())).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        cmd
    };
    let mut lines = vec![format!("a program of the system through cmd: {:?}", counted(&mut through_cmd(&system_program("whoami.exe").unwrap())))];
    let aliases = std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("Microsoft").join("WindowsApps"));
    let mut names: Vec<String> = aliases.as_deref().and_then(|d| std::fs::read_dir(d).ok()).into_iter().flatten().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.ends_with(".exe")).collect();
    names.sort();
    lines.push(format!("aliases here: {names:?}"));
    for name in names.iter().filter(|n| *n == "winget.exe" || *n == "python.exe") {
        let path = aliases.as_ref().unwrap().join(name);
        lines.push(format!("{name} through cmd: {:?}", counted(&mut through_cmd(&path))));
        let mut direct = Command::new(&path);
        direct.arg("--version").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        lines.push(format!("{name} started itself: {:?}", counted(&mut direct)));
    }
    let report = format!("job and app execution aliases (in job, processes counted, still running, exit code)\n{}\n", lines.join("\n"));
    println!("{report}");
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new().append(true).create(true).open(summary) {
        let _ = writeln!(f, "```\n{report}```");
    }
}
