//! Starts the host as a process that outlives the one starting it. Proven on macOS, Linux and Windows by the W0 spike
//! (`spikes/host-detach`, docs/p0-host-spec.md section 17).
use std::fs::OpenOptions;
use std::io;
use std::path::Path;
use std::process::{Command, Stdio};

/// `exe --host --data-dir <dir>`, with no input and its output appended to `<dir>/host.log`.
pub fn host_command(exe: &Path, dir: &Path) -> io::Result<Command> {
    std::fs::create_dir_all(dir)?;
    let log = OpenOptions::new().create(true).append(true).open(dir.join("host.log"))?;
    let mut cmd = Command::new(exe);
    cmd.arg("--host").arg("--data-dir").arg(dir).stdin(Stdio::null()).stdout(Stdio::from(log.try_clone()?)).stderr(Stdio::from(log));
    Ok(cmd)
}

/// Starts `cmd` detached and does not wait for it. Unix: a new session, so a hangup sent to this process's session does not reach it.
/// Windows: detached, in its own process group, and out of this process's job object when the job allows it (a job that kills its
/// members when its last handle closes would otherwise take the host with it); when breaking away is refused, without it.
pub fn spawn_detached(mut cmd: Command) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        unsafe {
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
        reap(cmd.spawn()?);
        Ok(())
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
        // The same program and arguments, for the retry: `cmd` is borrowed mutably by the first try.
        let program = cmd.get_program().to_owned();
        let args: Vec<std::ffi::OsString> = cmd.get_args().map(|a| a.to_owned()).collect();
        let again = move || {
            let mut c = Command::new(&program);
            c.args(&args);
            c
        };
        // The retry needs the same redirections: they are set on `cmd` and cannot be cloned, so the first try is the one that keeps them.
        match cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_BREAKAWAY_FROM_JOB).spawn() {
            Ok(child) => {
                reap(child);
                Ok(())
            }
            Err(_) => {
                reap(again().creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()?);
                Ok(())
            }
        }
    }
}

/// Waits for the host in a thread of its own, only so that when it ends it is collected and does not stay a zombie of this process.
/// ponytail: one parked thread per host started; a Desktop starts a few in its life.
fn reap(mut child: std::process::Child) {
    std::thread::spawn(move || {
        let _ = child.wait();
    });
}
