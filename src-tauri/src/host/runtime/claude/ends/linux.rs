//! Linux, and every other system that is neither macOS nor Windows: the run is started as it is and not followed, so nothing here can
//! say that what it started has ended.

use crate::host::runtime::Gone;
use std::process::{Child, Command};

pub(super) use super::own::*;

pub(super) fn spawn(mut cmd: Command) -> std::io::Result<Child> {
    use std::os::unix::process::CommandExt;
    // SAFETY: only async-signal-safe calls between fork and exec.
    unsafe {
        cmd.pre_exec(|| {
            // Its own group, so that a stop reaches what it started; on Linux it also ends when the host does.
            // Only it does: a child of it that lives on reads "not known" to the next host, which holds checks up to 10 minutes (12.4).
            libc::setsid();
            #[cfg(target_os = "linux")]
            libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL);
            Ok(())
        });
    }
    cmd.spawn()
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
