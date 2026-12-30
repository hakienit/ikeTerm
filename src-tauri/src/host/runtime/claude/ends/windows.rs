//! Windows: each run gets a job object of its own, which holds all it starts, and an empty job says that what the run started has ended.
//! A run that cannot be given one starts under the job of the host, which ends with the host, and nothing is ever said of its end.
//! The job holds what the processes of the run start themselves, not what a service, the task scheduler, WMI, WSL or a container starts
//! for them.

use crate::host::runtime::Gone;
use crate::platform::{spawn_in_job, Job};
use std::os::windows::io::AsRawHandle;
use std::os::windows::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};
use windows_sys::Win32::System::Threading::{CREATE_NEW_PROCESS_GROUP, CREATE_NO_WINDOW};

pub(super) use super::own::*;

/// The job `spawn` made for a process, until the run takes it. The number is nobody else's while the process's handle is open.
static MADE: Mutex<Vec<(u32, Job)>> = Mutex::new(Vec::new());
/// Jobs of runs that are over with processes still in them. Closing one would end those, so each is kept until it is empty, or the host ends.
static LEFT: Mutex<Vec<Job>> = Mutex::new(Vec::new());

fn held<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// What a run's program is started with, in a job of its own or not: no window, and a process group of its own, so that a console signal meant
/// for it reaches nothing else. No flag that would let a process leave the job.
const FLAGS: u32 = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP;

pub(super) fn spawn(mut cmd: Command) -> std::io::Result<Child> {
    if let Ok((child, job)) = spawn_in_job(&mut cmd, true, FLAGS) {
        held(&MADE).push((child.id(), job));
        return Ok(child);
    }
    // no job of its own: the program starts as it did before there was one. The first try never ran, it was ended while suspended.
    cmd.creation_flags(FLAGS);
    let child = cmd.spawn()?;
    job::assign(child.as_raw_handle() as _);
    Ok(child)
}

fn made(process: u32) -> Option<Job> {
    let mut all = held(&MADE);
    let at = all.iter().position(|(p, _)| *p == process)?;
    Some(all.swap_remove(at).1)
}

/// `false`: Windows offers no retry (IKE-508).
const OFFERED: bool = false;
const CHECK: Duration = Duration::from_secs(10);

pub(super) fn confirms() -> bool {
    static SAID: OnceLock<bool> = OnceLock::new();
    OFFERED
        && *SAID.get_or_init(|| {
            let said = super::within(CHECK, check);
            if said != Some(true) {
                let why = if said.is_none() { "the check did not end in time" } else { "the check failed" };
                eprintln!("runs: this system does not confirm that what a run started has ended: {why}");
            }
            said == Some(true)
        })
}

/// A program of the system by its whole path: never one found by a search.
fn system_program(name: &str) -> Option<std::path::PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    let mut buf = [0u16; 260];
    // SAFETY: a buffer of this function and its length.
    let n = unsafe { windows_sys::Win32::System::SystemInformation::GetSystemDirectoryW(buf.as_mut_ptr(), buf.len() as u32) } as usize;
    (n > 0 && n < buf.len()).then(|| std::path::PathBuf::from(std::ffi::OsString::from_wide(&buf[..n])).join(name))
}

/// The start check: a program of the system, started as a run is, is in its job; ending the job leaves the job empty.
fn check() -> bool {
    let Some(program) = system_program("findstr.exe") else { return false };
    let mut cmd = Command::new(program);
    // it reads its input, which stays open, so it is there until it is ended
    cmd.arg("x").stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null());
    let Ok(mut child) = spawn(cmd) else { return false };
    let job = made(child.id());
    let inside = job.as_ref().is_some_and(|j| j.holds(child.as_raw_handle() as _) && j.active().is_some_and(|n| n > 0));
    if let Some(job) = &job {
        job.end();
    }
    let emptied = job.as_ref().is_some_and(|j| {
        let until = Instant::now() + CHECK / 2;
        while !j.empty() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
        j.empty()
    });
    // for the program that had no job, or did not end with it
    let _ = child.kill();
    let _ = child.wait();
    inside && emptied
}

pub(super) struct Followed {
    track: bool,
    failed: bool,
    job: Option<Job>,
}

impl Followed {
    pub(super) fn before(track: bool) -> Followed {
        held(&LEFT).retain(|job| !job.empty());
        Followed { track, failed: false, job: None }
    }

    pub(super) fn started(&mut self, agent: u32) {
        self.job = made(agent);
    }

    pub(super) fn look(&mut self, _now: bool) {}

    pub(super) fn over(&mut self, failed: bool, _stop: &dyn Fn() -> bool) {
        // what a run that succeeded, or was stopped, leaves stays
        if failed && self.track {
            self.failed = true;
            if let Some(job) = &self.job {
                job.end();
            }
        }
    }

    #[allow(dead_code)]
    pub(super) fn gone(&mut self) -> Gone {
        let Some(job) = self.job.as_ref().filter(|_| self.failed) else { return Gone::NotSure };
        match job.active() {
            Some(0) => Gone::Yes,
            // ended again: a process that was being started as the job was ended may be in it
            Some(_) => {
                job.end();
                Gone::NotYet { other: None }
            }
            None => Gone::NotSure,
        }
    }
}

impl Drop for Followed {
    fn drop(&mut self) {
        if let Some(job) = self.job.take().filter(|job| !job.empty()) {
            held(&LEFT).push(job);
        }
    }
}

mod job {
    //! A job object that ends its processes when the host that made it ends, however it ends: a run does not outlive its host.
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::JobObjects::*;

    static JOB: OnceLock<isize> = OnceLock::new();

    pub fn assign(process: HANDLE) {
        let job = *JOB.get_or_init(|| unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if !job.is_null() {
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info as *const _ as *const _, std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32);
            }
            job as isize
        });
        if job != 0 {
            unsafe {
                AssignProcessToJobObject(job as HANDLE, process);
            }
        }
    }

    #[cfg(test)]
    pub fn holds(process: HANDLE) -> bool {
        let mut there = 0;
        // SAFETY: the job of the host and a handle of the caller.
        JOB.get().is_some_and(|&job| job != 0 && unsafe { IsProcessInJob(process, job as HANDLE, &mut there) } != 0 && there != 0)
    }
}

#[cfg(test)]
#[path = "windows_tests.rs"]
mod tests;
