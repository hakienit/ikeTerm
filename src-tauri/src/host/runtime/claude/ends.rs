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
#[cfg(any(windows, target_os = "macos"))]
fn within(limit: std::time::Duration, check: impl FnOnce() -> bool + Send + 'static) -> Option<bool> {
    let (say, heard) = std::sync::mpsc::channel();
    let started = std::thread::Builder::new().name("ends-check".into()).spawn(move || {
        let _ = say.send(check());
    });
    started.ok()?;
    heard.recv_timeout(limit).ok()
}

/// A started run. Only one given with `track` is followed; for another, `gone` is `NotSure` and nothing is ended that was not before.
pub(super) struct Agent {
    child: Child,
    track: bool,
    followed: system::Followed,
}

/// Starts the program of `cmd` as this system does for a headless run: followed with `track`, else as it is.
pub(super) fn start(cmd: Command, track: bool) -> std::io::Result<Agent> {
    // before the start: what is there now is none of the run's
    let mut followed = system::Followed::before(track);
    let child = system::spawn(cmd)?;
    followed.started(child.id());
    Ok(Agent { child, track, followed })
}

/// `RuntimeAdapter::confirms_ends` of Claude.
pub(super) fn confirms() -> bool {
    system::confirms()
}

impl Agent {
    /// For its pipes and, when it has to be, its wait.
    pub(super) fn child(&mut self) -> &mut Child {
        &mut self.child
    }

    /// The agent's own number: of its group, for a stop, and of the note.
    pub(super) fn number(&self) -> u32 {
        self.child.id()
    }

    /// `None`: it still runs. `Some(None)`: it ended with no code of its own.
    pub(super) fn ended(&mut self) -> Option<Option<i32>> {
        self.child.try_wait().ok().flatten().map(|s| s.code())
    }

    /// While it runs: looks at what it has started, when a look is due or `now` asks for one.
    pub(super) fn look(&mut self, now: bool) {
        self.followed.look(now);
    }

    /// The run is over; `failed`: it did not succeed and was not stopped. Said once. Only then, and only when followed, is what descends
    /// from it ended. True when `gone` will be asked of it.
    pub(super) fn over(&mut self, failed: bool, stop: &dyn Fn() -> bool) -> bool {
        self.followed.over(failed, stop);
        failed && self.track
    }

    #[allow(dead_code)] // the engine asks once a step can be tried again
    pub(super) fn gone(&mut self) -> Gone {
        self.followed.gone()
    }
}
