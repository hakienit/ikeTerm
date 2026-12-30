//! Starts the host as a process that outlives the one starting it. Proven on macOS, Linux and Windows by the W0 spike
//! (`spikes/host-detach`, docs/p0-host-spec.md section 17).
use super::runtime::claude::interactive::{HOOK_CREDENTIAL_ENV, HOST_DIR_ENV};
use std::fs::OpenOptions;
use std::io;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::mpsc::{Receiver, channel};

/// `exe --host --data-dir <dir>`, with no input and its output appended to `<dir>/host.log`.
pub fn host_command(exe: &Path, dir: &Path) -> io::Result<Command> {
    std::fs::create_dir_all(dir)?;
    super::owner_only::dir(dir);
    let log = super::owner_only::open(OpenOptions::new().create(true).append(true), &dir.join("host.log"))?;
    let mut cmd = Command::new(exe);
    // a host started from inside a run must not pass the run's hook variables on to the terminals it opens (IKE-277)
    cmd.env_remove(HOOK_CREDENTIAL_ENV).env_remove(HOST_DIR_ENV);
    cmd.arg("--host").arg("--data-dir").arg(dir).stdin(Stdio::null()).stdout(Stdio::from(log.try_clone()?)).stderr(Stdio::from(log));
    Ok(cmd)
}

/// Starts `cmd` detached and does not wait for it; the receiver gets its exit code when it ends (`None`: ended by a signal). Unix: a new session, so a hangup sent to this process's session does not reach it.
/// Windows: detached, in its own process group, and out of this process's job object when the job allows it (a job that kills its
/// members when its last handle closes would otherwise take the host with it); when breaking away is refused, without it.
pub fn spawn_detached(mut cmd: Command) -> io::Result<Receiver<Option<i32>>> {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        unsafe {
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
        Ok(reap(cmd.spawn()?))
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
        cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_BREAKAWAY_FROM_JOB);
        spawn_or_else(&mut cmd, |c| {
            c.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
        })
        .map(reap)
    }
}

/// Starts `cmd`; when that is refused, `change` takes back what may have been refused and the same command is tried once more.
#[cfg(any(windows, test))]
fn spawn_or_else(cmd: &mut Command, change: impl FnOnce(&mut Command)) -> io::Result<std::process::Child> {
    cmd.spawn().or_else(|_| {
        change(cmd);
        cmd.spawn()
    })
}

/// Waits for the host in a thread of its own, only so that when it ends it is collected and does not stay a zombie of this process.
/// ponytail: one parked thread per host started; a Desktop starts a few in its life.
fn reap(mut child: std::process::Child) -> Receiver<Option<i32>> {
    let (tx, rx) = channel();
    std::thread::spawn(move || {
        if let Ok(status) = child.wait() {
            let _ = tx.send(status.code());
        }
    });
    rx
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The child of the test below: says on stderr what it was given.
    #[test]
    fn says_the_probe() {
        if let Ok(v) = std::env::var("IKT_DETACH_PROBE") {
            eprintln!("probe={v}");
        }
    }

    /// The second try of a start (on Windows, when breaking away from the job is refused) is the same command: its environment and its
    /// log stay, so a host that cannot start still says why.
    #[test]
    fn a_refused_start_is_tried_again_with_the_same_environment_and_log() {
        let dir = std::env::temp_dir().join(format!("ikdet-again-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let log = std::fs::File::create(dir.join("log")).unwrap();
        let mut cmd = Command::new(std::env::current_exe().unwrap());
        cmd.args(["says_the_probe", "--nocapture"]).env("IKT_DETACH_PROBE", "kept").stdout(Stdio::null()).stderr(Stdio::from(log));
        // refused on every system: there is no such folder
        cmd.current_dir(dir.join("missing"));
        let status = spawn_or_else(&mut cmd, |c| {
            c.current_dir(&dir);
        })
        .unwrap()
        .wait()
        .unwrap();
        assert!(status.success());
        let said = std::fs::read_to_string(dir.join("log")).unwrap();
        assert!(said.contains("probe=kept"), "the second try lost the environment or the log: {said:?}");
        // refused twice is an error
        assert!(spawn_or_else(&mut Command::new(dir.join("missing")), |_| {}).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// IKE-277 (AC16d): a host started from inside a run passes neither hook variable on.
    #[test]
    fn a_host_is_started_without_the_hook_variables_of_the_run_that_started_it() {
        let dir = std::env::temp_dir().join(format!("ikdet-{}", std::process::id()));
        let cmd = host_command(Path::new("/bin/iketerm"), &dir).unwrap();
        let removed: Vec<_> = cmd.get_envs().filter(|(_, v)| v.is_none()).map(|(k, _)| k.to_string_lossy().into_owned()).collect();
        assert!(removed.contains(&"IKETERM_HOOK_CREDENTIAL".to_string()) && removed.contains(&"IKETERM_HOST_DIR".to_string()), "{removed:?}");
        // a folder that cannot be made is an error, not a panic
        let file = std::env::temp_dir().join(format!("ikdet-file-{}", std::process::id()));
        std::fs::write(&file, "x").unwrap();
        assert!(host_command(Path::new("/bin/iketerm"), &file.join("sub")).is_err());
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_file(&file);
    }
}
