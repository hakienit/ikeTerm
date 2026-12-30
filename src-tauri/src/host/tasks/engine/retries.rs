//! A step that failed is tried again while the host lives (V5-7, docs/v5-run-canvas-spec.md 17): the wait, its clock, and what is
//! asked before a retry starts.
use super::*;
use crate::host::runtime::claude::{again_helps, sandbox};
use crate::host::runtime::Gone;
use crate::host::store::RETRIES_PER_RUN;
use std::collections::HashMap;
use std::sync::{Mutex, Weak};
use std::time::{Duration, Instant, SystemTime};

/// How long after a retry was due the host goes on asking whether the attempt before has ended (17.5).
const GIVE_UP: Duration = Duration::from_secs(60);
/// How often it asks.
const ASK: Duration = Duration::from_secs(5);

/// Run, stage, step.
type Key = (String, String, String);

#[derive(Clone)]
struct Wait {
    /// Kept as a moment of this process, so a clock that is moved changes nothing while the host lives.
    due: Instant,
    /// The adapter and the lần chạy that failed: what it left is asked for.
    runtime: String,
    execution: String,
    /// The adapter has said `Yes`: it may not say it twice, so what is left is to keep the answer.
    ended: bool,
    /// The host has confirmed that all that descends from it has ended, and the answer is on the lần chạy.
    confirmed: bool,
    /// It was not confirmed in time; the number of one process that stands in the way, when the adapter has one.
    gave_up: Option<Option<u32>>,
}

#[derive(Default)]
struct Held {
    waits: HashMap<Key, Wait>,
    /// The runs that have a clock going, and its thread: a wait that comes wakes it.
    clocks: HashMap<String, std::thread::Thread>,
}

#[derive(Default)]
pub(in crate::host) struct Retries {
    held: Mutex<Held>,
    /// Tests: `GIVE_UP` in another length.
    #[cfg(test)]
    pub(in crate::host) give_up: Mutex<Option<Duration>>,
}

impl Retries {
    fn held(&self) -> std::sync::MutexGuard<'_, Held> {
        self.held.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn give_up(&self) -> Duration {
        #[cfg(test)]
        if let Some(d) = *self.give_up.lock().unwrap_or_else(|e| e.into_inner()) {
            return d;
        }
        GIVE_UP
    }
}

/// What the clock of a wait says at a pass.
pub(super) enum Clock {
    NotYet,
    Start,
    /// No retry: the note of the step.
    Over(String),
}

pub(super) fn policy(w: &Workflow, stage: &str, step: &str) -> Option<Retry> {
    w.stages.iter().find(|s| s.id == stage)?.steps.iter().find(|p| p.id == step)?.retry.filter(crate::host::workflow::retry_fits)
}

fn unsure(other: Option<u32>) -> String {
    match other {
        Some(n) => tr(
            format!("Còn chương trình chạy nền mở từ ikeTerm sau khi bước bắt đầu (số tiến trình {n}): không tự thử lại. Tắt chương trình đó rồi bấm \"Chạy tiếp\"."),
            format!("A background program started from ikeTerm after the step began is still running (process {n}): it is not tried again. End that program, then press \"Run again\"."),
        ),
        None => not_sure(),
    }
}

pub(in crate::host::tasks) fn not_sure() -> String {
    tr("Không chắc lần trước đã dừng hẳn: không tự thử lại.", "It is not certain that the attempt before has ended: it is not tried again.")
}

pub(super) fn run_spent() -> String {
    tr(
        format!("Đã hết {RETRIES_PER_RUN} lần tự thử lại của lần chạy này."),
        format!("The {RETRIES_PER_RUN} automatic retries of this run are used up."),
    )
}

impl Tasks {
    /// The newest lần chạy of the Task of a step that runs has failed: whether the step waits to be tried again (17.2). `Ok`: the wait is
    /// written and the step stays `running`. `Err`: it has failed for good, with the note of the step when there is one.
    pub(super) fn wait_to_retry(&self, root: &Task, run: &WorkflowRun, ctx: &RunCtx, stage: &str, step: &mut RunStep, task: &str) -> Result<(), Option<String>> {
        let Some(policy) = policy(&ctx.workflow, stage, &step.id) else { return Err(None) };
        if step.state != StepState::Running || !self.registry.confirms_ends(&ctx.runtime) {
            return Err(None);
        }
        let kept = |e: String| Some(cut_text(&e, NOTE_MAX));
        let Some(last) = self.store.executions_of(task).map_err(kept)?.pop() else { return Err(None) };
        // one somebody asked to stop is not tried again, also when it then ends as failed: it had printed its error before the stop
        if last.desired == ExecutionDesired::Stopped || last.outcome != Some(RunOutcome::Failed) || !again_helps(last.failure.as_deref().unwrap_or_default()) {
            return Err(None);
        }
        if self.store.execution_retry(&last.id).map_err(kept)?.unwrap_or(0) >= policy.extra {
            return Err(None);
        }
        let pause = Duration::from_secs(policy.wait.into());
        let wait = RetryWait { attempt: last.attempt + 1, after: "failed".into(), at: crate::host::time::iso(SystemTime::now() + pause), wait: policy.wait };
        // the run and the step run and this is the newest lần chạy: what can stand in the way is the run's own count
        if !self.store.wfstep_wait(&run.id, stage, &step.id, &wait).map_err(kept)? {
            return Err(Some(run_spent()));
        }
        step.retry = Some(wait);
        let held = Wait { due: Instant::now() + pause, runtime: ctx.runtime.clone(), execution: last.id, ended: false, confirmed: false, gave_up: None };
        self.retry_clock((run.id.clone(), stage.to_string(), step.id.clone()), held);
        self.announce_run("wfrun.step", root, run, Some((stage, Some(&step.id), StepState::Running)), None);
        Ok(())
    }

    /// Keeps the wait, and starts the clock of its run when it has none.
    fn retry_clock(&self, key: Key, wait: Wait) {
        let run = key.0.clone();
        let mut held = self.retries.held();
        held.waits.insert(key, wait);
        if let Some(clock) = held.clocks.get(&run) {
            clock.unpark();
            return;
        }
        let (me, of) = (self.me.clone(), run.clone());
        // a clock that cannot start leaves no wait behind: the pass finds none and the step fails (`retry_now`)
        match std::thread::Builder::new().name("retry-clock".into()).spawn(move || retry_ticks(me, of)) {
            Ok(clock) => {
                held.clocks.insert(run, clock.thread().clone());
                self.host.retry_clock(true);
            }
            Err(_) => held.waits.retain(|k, _| k.0 != run),
        }
    }

    /// Whether a wait of the run can start now: a pass that may start one needs the record's key.
    pub(in crate::host::tasks) fn retry_due(&self, run: &str) -> bool {
        let now = Instant::now();
        self.retries.held().waits.iter().any(|(k, w)| k.0 == run && w.confirmed && w.due <= now)
    }

    pub(super) fn retry_now(&self, run: &str, stage: &str, step: &str) -> Clock {
        match self.retries.held().waits.get(&(run.to_string(), stage.to_string(), step.to_string())) {
            None => Clock::Over(not_sure()),
            Some(Wait { gave_up: Some(other), .. }) => Clock::Over(unsure(*other)),
            Some(w) if w.confirmed && w.due <= Instant::now() => Clock::Start,
            Some(_) => Clock::NotYet,
        }
    }

    pub(super) fn retry_forget(&self, run: &str, stage: &str, step: &str) {
        self.retries.held().waits.remove(&(run.to_string(), stage.to_string(), step.to_string()));
    }

    /// Who the work of a run counts as started by (17.7): its `decided_by`, and `restart:<decided_by>` once it went on after a restart,
    /// which is not by hand. A mark that cannot be read counts as set.
    pub(super) fn acts_by(&self, run: &str, decided_by: &str) -> String {
        match self.store.run_restarted(run) {
            Ok(false) => decided_by.to_string(),
            _ => format!("restart:{decided_by}"),
        }
    }

    /// 17.5: whether a retry may start with the fence as it is now, after an attempt that was `before`. Answers `must_fence`.
    pub(in crate::host::tasks) fn retry_fence(&self, before: Option<bool>, by: &str) -> Result<bool, String> {
        let now = sandbox::run_state(self.store.dir());
        match (before, sandbox::fences(&now)) {
            (Some(false), true) => Ok(false),
            (Some(false), false) if sandbox::by_hand(by) || now.set.allow_unfenced => Ok(false),
            (Some(false), false) => Err(tr("Máy này không rào được: không tự thử lại.", "This machine cannot fence a run: it is not tried again.")),
            (_, true) => Ok(true),
            (_, false) => Err(tr("Lần trước chạy có rào mà giờ không rào được: không tự thử lại.", "The attempt before ran fenced and no fence can be made now: it is not tried again.")),
        }
    }

    /// One look of the clock of a run: what each wait has left is asked for, under no lock, and a pass is asked for when one can start or
    /// is over. Answers how long to sleep; `None`: the run has no wait any more.
    fn retry_look(&self, run: &str) -> Option<Duration> {
        let waits: Vec<(Key, Wait)> = {
            let mut held = self.retries.held();
            // read with `held` taken: a wait kept after this read cannot be taken for one that the store does not hold. Nothing takes
            // `held` while it holds the store.
            let read = self.store.wfrun_get(run);
            // a wait that the store no longer holds was ended by somebody: a cancel, the stop, "Chạy tiếp"
            if let Ok(read) = &read {
                let live = |k: &Key| {
                    read.as_ref().is_some_and(|r| r.state == WfState::Running && r.stages.iter().any(|s| s.id == k.1 && s.steps.iter().any(|p| p.id == k.2 && p.retry.is_some())))
                };
                held.waits.retain(|k, _| k.0 != run || live(k));
            }
            let waits: Vec<_> = held.waits.iter().filter(|(k, _)| k.0 == run).map(|(k, w)| (k.clone(), w.clone())).collect();
            if waits.is_empty() || self.host.is_stopping() {
                held.clocks.remove(run);
                self.host.retry_clock(false);
                return None;
            }
            waits
        };
        let (mut sleep, mut pass) = (ASK, false);
        for (key, mut w) in waits {
            if !w.confirmed && w.gave_up.is_none() {
                let mut other = None;
                if !w.ended {
                    match self.registry.gone(&w.runtime, &w.execution) {
                        Gone::Yes => w.ended = true,
                        Gone::NotYet { other: n } => other = n,
                        Gone::NotSure => {}
                    }
                }
                // the answer is kept on the lần chạy: the write that makes the retry asks for it
                w.confirmed = w.ended && self.store.execution_gone_set(&w.execution).is_ok();
                if !w.confirmed && Instant::now() >= w.due + self.retries.give_up() {
                    w.gave_up = Some(other);
                }
            }
            // the pass ends the step: asked on every look, since one that could not read the store ended nothing
            pass |= w.gave_up.is_some();
            if w.confirmed {
                // asked for again for as long as it stays due: a pass that could not start it (the store, the stop) left it standing
                match w.due.checked_duration_since(Instant::now()) {
                    Some(left) if !left.is_zero() => sleep = sleep.min(left),
                    _ => pass = true,
                }
            } else if !w.confirmed && w.gave_up.is_none() {
                // every `ASK`, and at the moment it is due and the moment the host stops asking
                for at in [w.due, w.due + self.retries.give_up()] {
                    let left = at.saturating_duration_since(Instant::now());
                    if !left.is_zero() {
                        sleep = sleep.min(left);
                    }
                }
            }
            // only the wait this look read: a retry made meanwhile, that failed at once, has a wait of its own under the same key
            if let Some(kept) = self.retries.held().waits.get_mut(&key).filter(|k| k.execution == w.execution) {
                *kept = w;
            }
        }
        if pass {
            self.kick_run(run);
        }
        Some(sleep.max(Duration::from_millis(10)))
    }
}

/// The clock of a run that has a wait. It holds the host only while it looks.
fn retry_ticks(me: Weak<Tasks>, run: String) {
    loop {
        let Some(t) = me.upgrade() else { return };
        let Some(sleep) = t.retry_look(&run) else { return };
        drop(t);
        std::thread::park_timeout(sleep);
    }
}
