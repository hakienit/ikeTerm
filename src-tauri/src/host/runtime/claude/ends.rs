//! What a headless run is started as, followed by and ended with: one module for each system.

use crate::host::runtime::Gone;
use std::process::{Child, Command};

#[cfg(not(any(windows, target_os = "macos")))]
mod linux;
#[cfg(not(any(windows, target_os = "macos")))]
use linux as system;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
use macos as system;
#[cfg(windows)]
mod windows;
#[cfg(windows)]
use windows as system;

/// What a start check answers; `None` when it is not there within `limit`.
#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
fn within(limit: std::time::Duration, check: impl FnOnce() -> bool + Send + 'static) -> Option<bool> {
    let (say, heard) = std::sync::mpsc::channel();
    let started = std::thread::Builder::new().name("ends-check".into()).spawn(move || {
        let _ = say.send(check());
    });
    started.ok()?;
    heard.recv_timeout(limit).ok()
}

/// A run where the agent is the host's own child: how it is started, and what is asked of it.
mod own {
    use super::system;
    use crate::host::runtime::Gone;
    use std::process::{Child, Command};

    /// What `spawn` of the system gives.
    pub(super) type Launched = Child;

    /// Starts the program of `cmd` as this system does for a headless run: followed with `track`, else as it is.
    pub(super) fn start(cmd: Command, track: bool) -> std::io::Result<(Launched, system::Followed)> {
        // before the start: what is there now is none of the run's
        let mut followed = system::Followed::before(track);
        let run = system::spawn(cmd)?;
        followed.started(number(&run));
        Ok((run, followed))
    }

    /// The process that holds the run's pipes.
    pub(super) fn child(run: &mut Launched) -> &mut Child {
        run
    }

    pub(super) fn number(run: &Launched) -> u32 {
        run.id()
    }

    pub(super) fn ended(run: &mut Launched) -> Option<Option<i32>> {
        run.try_wait().ok().flatten().map(|s| s.code())
    }

    pub(super) fn wait(run: &mut Launched) -> Option<Option<i32>> {
        run.wait().ok().map(|s| s.code())
    }

    /// Ends the agent and its children, harder with each step (`stop_step`).
    pub(super) fn stop(run: &mut Launched, step: u8) {
        super::super::stop_step(number(run), step);
    }

    /// The run is over (`Followed::over`).
    pub(super) fn over(_run: &mut Launched, followed: &mut system::Followed, failed: bool, stop: &dyn Fn() -> bool) {
        followed.over(failed, stop);
    }

    pub(super) fn gone(_run: &mut Launched, followed: &mut system::Followed) -> Gone {
        followed.gone()
    }
}

/// A started run. Only one given with `track` is followed; for another, `gone` is `NotSure` and nothing is ended that was not before.
pub(super) struct Agent {
    run: system::Launched,
    track: bool,
    followed: system::Followed,
}

/// Starts the program of `cmd` as this system does for a headless run: followed with `track`, else as it is. `cmd` is taken to have
/// all three streams as pipes and its own variables as the whole environment (`env_clear`): neither can be read back from a `Command`,
/// and a system that starts the program through another process gives it just that.
pub(super) fn start(cmd: Command, track: bool) -> std::io::Result<Agent> {
    let (run, followed) = system::start(cmd, track)?;
    Ok(Agent { run, track, followed })
}

/// The whole work of the word `--reap-run`, as the code to exit with. Only Linux starts it; elsewhere it is refused.
#[cfg(target_os = "linux")]
pub(crate) fn reap_run(word: Option<&str>) -> i32 {
    system::reap_run(word)
}

#[cfg(not(target_os = "linux"))]
pub(crate) fn reap_run(_word: Option<&str>) -> i32 {
    2
}

/// `RuntimeAdapter::confirms_ends` of Claude.
pub(super) fn confirms() -> bool {
    system::confirms()
}

impl Agent {
    /// For its pipes; `wait` is the wait for the agent.
    pub(super) fn child(&mut self) -> &mut Child {
        system::child(&mut self.run)
    }

    /// The agent's own number, for the note.
    #[cfg(unix)]
    pub(super) fn number(&self) -> u32 {
        system::number(&self.run)
    }

    /// `None`: it still runs. `Some(None)`: it ended with no code of its own.
    pub(super) fn ended(&mut self) -> Option<Option<i32>> {
        system::ended(&mut self.run)
    }

    /// `ended`, after a wait for it. `None`: the wait failed.
    pub(super) fn wait(&mut self) -> Option<Option<i32>> {
        system::wait(&mut self.run)
    }

    /// Ends the agent and its children: `step` 0 asks, 1 ends, 2 forces.
    pub(super) fn stop(&mut self, step: u8) {
        system::stop(&mut self.run, step);
    }

    /// While it runs: looks at what it has started, when a look is due or `now` asks for one.
    pub(super) fn look(&mut self, now: bool) {
        self.followed.look(now);
    }

    /// The run is over; `failed`: it did not succeed and was not stopped. Said once. Only then, and only when followed, is what descends
    /// from it ended. True when `gone` will be asked of it.
    pub(super) fn over(&mut self, failed: bool, stop: &dyn Fn() -> bool) -> bool {
        system::over(&mut self.run, &mut self.followed, failed, stop);
        failed && self.track
    }

    #[allow(dead_code)] // the engine asks once a step can be tried again
    pub(super) fn gone(&mut self) -> Gone {
        system::gone(&mut self.run, &mut self.followed)
    }
}
