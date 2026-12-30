//! Windows: the run joins the job object of the host, which ends with the host. It has none of its own, so nothing here can say that
//! what it started has ended.

use crate::host::runtime::Gone;
use std::process::{Child, Command};

pub(super) fn spawn(mut cmd: Command) -> std::io::Result<Child> {
    use std::os::windows::io::AsRawHandle;
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    cmd.creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP);
    let child = cmd.spawn()?;
    job::assign(child.as_raw_handle() as _);
    Ok(child)
}

pub(super) fn confirms() -> bool {
    false
}

pub(super) struct Followed;

impl Followed {
    pub(super) fn before(_track: bool) -> Followed {
        Followed
    }
    pub(super) fn started(&mut self, _agent: u32) {}
    pub(super) fn look(&mut self, _now: bool) {}
    pub(super) fn over(&mut self, _failed: bool, _stop: &dyn Fn() -> bool) {}
    #[allow(dead_code)]
    pub(super) fn gone(&mut self) -> Gone {
        Gone::NotSure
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
}
