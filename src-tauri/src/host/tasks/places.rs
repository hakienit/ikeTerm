//! The limit of headless runs on this host (V3-4, IKE-379): the line of the steps of Plans and workflow runs that wait for a place, and the pass
//! that gives free places in the order they asked (docs/v3-home-operations-spec.md 4D.9, D1 to D4). A place is counted from the store under
//! `starting`, never held. The line is memory, as the runs and Plans it serves are; with no limit set it stays empty and nothing is counted.
//! Lock order: `placing`, the audit key, `sched`, `starting`, the line, the store. The line's lock is held for no call.
//! A step also waits while a sibling's lần chạy has ended and no pass has read it: its place is free before anyone knows whether it failed.
//! An entry that waits for that, or whose run or Plan cannot be read, is `passed`: it keeps its position and holds back nothing behind it.
use super::*;
use crate::host::store::places::RUN_LIMIT_MAX;
use crate::host_proto::places::{PlaceWaiting, PlacesOk};

/// Whose start waits. A run or a Plan has one entry at most: a pass stops at its first step with no place. The owner's own start never waits
/// here: it is refused.
#[derive(Clone, PartialEq, Debug)]
pub(super) enum Of {
    Run(String),
    Plan(String),
}

impl Of {
    fn step(task: &Task) -> Option<Of> {
        task.run.as_ref().map(|l| Of::Run(l.run.clone())).or_else(|| task.plan.as_ref().map(|l| Of::Plan(l.plan.clone())))
    }
}

struct Entry {
    of: Of,
    task: String,
    asked_at: String,
    /// Cleared when a pass of `of` begins, set when the step asks again in it.
    asked: bool,
    /// It cannot start for a reason of its own, which may never go away: the entries behind it take the free places.
    passed: bool,
}

#[derive(Default)]
pub(super) struct Places {
    line: Mutex<Vec<Entry>>,
    /// One pass that gives places at a time. Taken on that pass's own thread only, with no other lock held.
    placing: Mutex<()>,
    /// Passes asked for and not done yet, so that a test can wait for them.
    #[cfg(test)]
    pub(super) pending: std::sync::atomic::AtomicUsize,
}

impl Places {
    fn line(&self) -> std::sync::MutexGuard<'_, Vec<Entry>> {
        self.line.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The line without a read of the store, which a test may have made unreadable.
    #[cfg(test)]
    pub(super) fn line_for_tests(&self) -> Vec<Of> {
        self.line().iter().map(|e| e.of.clone()).collect()
    }
}

/// Held over one pass of a run or a Plan: its entry goes when the pass did not ask for it again (the step ended, was skipped, is held at a
/// gate, or its run is paused), so that it holds nothing back.
pub(super) struct PlaceGuard<'a> {
    tasks: &'a Tasks,
    of: Of,
}

impl PlaceGuard<'_> {
    /// The pass could not read its run or Plan, so it cannot say that the step no longer wants a place: the entry stays. A run or Plan that is
    /// gone for good keeps none.
    pub(super) fn keep_unless_gone(&self, error: &ErrorBody) {
        if error.code == ErrorCode::NotFound {
            return;
        }
        let turned = self.tasks.places.line().iter_mut().find(|e| e.of == self.of).is_some_and(|e| {
            e.asked = true;
            !std::mem::replace(&mut e.passed, true)
        });
        // only when it turns: a pass would wake itself
        if turned {
            self.tasks.places_later();
        }
    }
}

impl Drop for PlaceGuard<'_> {
    fn drop(&mut self) {
        let removed = {
            let mut line = self.tasks.places.line();
            let before = line.len();
            line.retain(|e| e.of != self.of || e.asked);
            line.len() < before
        };
        if removed {
            self.tasks.places_later();
        }
    }
}

pub(super) struct PlacesWhenDone<'a>(&'a Tasks);

impl Drop for PlacesWhenDone<'_> {
    fn drop(&mut self) {
        self.0.places_later();
    }
}

impl Tasks {
    /// Under `starting`, the last thing before a headless run of `task` is made: `Ok` when it takes a place, which takes its entry out of the
    /// line. Otherwise a step enters the line (or keeps its turn), and the answer is the refusal with `Hold::NoPlace`.
    pub(super) fn place_take(&self, task: &Task) -> Result<(), StartError> {
        let of = Of::step(task);
        let Some(limit) = self.store.run_limit().map_err(from_store)? else {
            self.places.line().retain(|e| Some(&e.of) != of.as_ref());
            return Ok(());
        };
        let going = self.store.headless_going().map_err(from_store)?;
        // asked only when a place is there to take
        let unread = match &of {
            Some(Of::Run(id)) if going < limit => self.store.step_unread(id, false).map_err(from_store)?,
            Some(Of::Plan(id)) if going < limit => self.store.step_unread(id, true).map_err(from_store)?,
            _ => false,
        };
        let ask = {
            let mut line = self.places.line();
            let at = of.as_ref().and_then(|of| line.iter().position(|e| e.of == *of));
            // an older one that waits takes the free place first, unless it is passed over
            if going < limit && !unread && line[..at.unwrap_or(line.len())].iter().all(|e| e.passed) {
                if let Some(at) = at {
                    line.remove(at);
                }
                return Ok(());
            }
            match (of, at) {
                (_, Some(at)) => {
                    let turned = unread && !line[at].passed;
                    line[at].task = task.id.clone();
                    line[at].asked = true;
                    line[at].passed = unread;
                    turned
                }
                (Some(of), None) => {
                    line.push(Entry { of, task: task.id.clone(), asked_at: now_iso(), asked: true, passed: unread });
                    true
                }
                // refused with a place free: the pass that should have served the line was lost (a store error, no thread)
                (None, None) => going < limit,
            }
        };
        // for a new entry (a run may have ended between the count and it) and for one that is passed over from now (the next may take the place).
        // Never for one that stays as it was, or a pass would wake itself.
        if ask {
            self.places_later();
        }
        Err(StartError::no_place(limit))
    }

    pub(super) fn place_guard(&self, of: Of) -> PlaceGuard<'_> {
        if let Some(e) = self.places.line().iter_mut().find(|e| e.of == of) {
            e.asked = false;
        }
        PlaceGuard { tasks: self, of }
    }

    /// Asks for a pass when the answer is dropped: after the Task has followed its run (a pass before that would read a step that failed as one
    /// that goes, and start its sibling), and on every early return of a read that failed.
    pub(super) fn places_when_done(&self) -> PlacesWhenDone<'_> {
        PlacesWhenDone(self)
    }

    /// Asks for a pass that gives the free places, on a thread of its own: the callers hold `starting` or `sched`.
    pub(super) fn places_later(&self) {
        if self.places.line().is_empty() {
            return;
        }
        let Some(me) = self.me.upgrade() else { return };
        #[cfg(test)]
        self.places.pending.fetch_add(1, Ordering::SeqCst);
        let spawned = std::thread::Builder::new().name("place-pass".into()).spawn(move || {
            me.place_pass();
            #[cfg(test)]
            me.places.pending.fetch_sub(1, Ordering::SeqCst);
        });
        // no thread: the next end, or the next start that is refused, asks again
        #[cfg(test)]
        if spawned.is_err() {
            self.places.pending.fetch_sub(1, Ordering::SeqCst);
        }
        let _ = spawned;
    }

    /// Goes through the line in order while a place is free, and runs the pass of each run or Plan: that makes the start, with all its checks.
    pub(super) fn place_pass(&self) {
        let _one_pass = self.places.placing.lock().unwrap_or_else(|e| e.into_inner());
        let line: Vec<Of> = self.places.line().iter().map(|e| e.of.clone()).collect();
        for of in line {
            // a limit or a count that cannot be read gives no place: the next end asks again
            let free = match self.store.run_limit() {
                Ok(None) => true,
                Ok(Some(limit)) => self.store.headless_going().is_ok_and(|going| going < limit),
                Err(_) => false,
            };
            if !free || self.host.is_stopping() {
                return;
            }
            match of {
                Of::Run(run) => self.engine_pass(&run),
                Of::Plan(plan) => self.schedule(&plan),
            }
        }
    }

    /// `place.list`.
    pub fn place_list(&self) -> Result<PlacesOk, ErrorBody> {
        let limit = self.store.run_limit().map_err(from_store)?;
        let going = self.store.headless_going().map_err(from_store)?;
        let waiting = self
            .places
            .line()
            .iter()
            .map(|e| {
                let (run, plan) = match &e.of {
                    Of::Run(id) => (Some(id.clone()), None),
                    Of::Plan(id) => (None, Some(id.clone())),
                };
                PlaceWaiting { task: e.task.clone(), request: None, run, plan, asked_at: e.asked_at.clone() }
            })
            .collect();
        Ok(PlacesOk { limit, going, waiting, removed: vec![] })
    }

    /// `place.limit`: from a proven Desktop, logged with the fingerprint of its key. A lower limit stops nothing.
    pub fn place_limit(&self, limit: Option<u32>, by: &ItemDecider) -> Result<(), ErrorBody> {
        if limit.is_some_and(|n| !(1..=RUN_LIMIT_MAX).contains(&n)) {
            return Err(err(ErrorCode::InvalidArgs, crate::lang::tr(format!("giới hạn lần chạy là từ 1 đến {RUN_LIMIT_MAX}"), format!("the limit of runs is 1 to {RUN_LIMIT_MAX}"))));
        }
        self.store.run_limit_set(limit).map_err(from_store)?;
        let _ = self.log.append(None, "place.limit", json!({ "limit": limit, "by": by.id() }));
        self.places_later();
        Ok(())
    }
}
