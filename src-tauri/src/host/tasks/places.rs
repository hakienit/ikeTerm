//! The limit of headless runs on this host (V3-4, IKE-379): the line of the steps of Plans and workflow runs and of the owner's stored requests
//! that wait for a place, and the pass
//! that gives free places in the order they asked (docs/v3-home-operations-spec.md 4D.9, D1 to D4). A place is counted from the store under
//! `starting`, never held. The line is memory, as the runs and Plans it serves are; with no limit set it stays empty and nothing is counted.
//! Lock order: `placing`, the audit key, `sched`, `starting`, the line, the store. The line's lock is held for no call.
//! A step also waits while a sibling's lần chạy has ended and no pass has read it: its place is free before anyone knows whether it failed.
//! An entry that waits for that, or whose run or Plan cannot be read, is `passed`: it keeps its position and holds back nothing behind it.
//! A request (D5) has a row in the store too. Its entry goes only when the row does: taken by the write that makes the run, or removed with a
//! reason word. One that cannot start for a reason that may pass is `passed` and tried again after `RETRY`.
use super::agent_defs::Hold;
use super::*;
use crate::host::runtime::claude::sandbox;
use crate::host::store::places::{PlaceRequest, RequestAdd, REQUESTS_MAX, REQUEST_AGE, Removed, RUN_LIMIT_MAX};
use crate::host_proto::places::{PlaceWaiting, PlacesOk};
use serde::{Deserialize, Serialize};

/// How long after a request was passed over it is tried again.
const RETRY: Duration = Duration::from_secs(60);
/// The most a request keeps of its settings.
const SETTINGS_MAX: usize = 64 * 1024;

/// What a request keeps of a start (AC115): no prompt, no environment, no account. `folder` is the resolved folder the run would use, `given`
/// the Task's Việc and assignee then, `fenced` whether the run needs a fence (D7), `by` the fingerprint of the key that asked.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct Settings {
    pub runtime: String,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub permissions: Option<PermissionsArg>,
    pub limits: Option<LimitsArg>,
    pub resume: Option<String>,
    pub agent: Option<String>,
    pub cwd: Option<String>,
    pub folder: String,
    pub given: String,
    pub fenced: bool,
    pub by: String,
}

/// A stored request at its turn.
pub(super) struct Waited {
    pub row: PlaceRequest,
    pub set: Settings,
}

impl Waited {
    fn asked(&self) -> ExecutionStart {
        let s = &self.set;
        ExecutionStart { task: self.row.task.clone(), runtime: Some(s.runtime.clone()), mode: Some(RunMode::Headless), model: s.model.clone(), effort: s.effort.clone(), permissions: s.permissions.clone(), limits: s.limits.clone(), resume: s.resume.clone(), agent: s.agent.clone(), cwd: s.cwd.clone(), ..Default::default() }
    }
}

/// The request no longer stands: it is removed with `word`.
pub(super) fn off(word: &'static str) -> StartError {
    let body = err(ErrorCode::Forbidden, format!("the waiting start no longer stands: {word}"));
    StartError { body, def: None, hold: Some(Hold::Off(word)) }
}

/// It may stand later: a request waits and is passed over, and so does the step a pass asked for.
pub(super) fn later() -> StartError {
    let body = err(ErrorCode::Internal, "the waiting start cannot be checked now".to_string());
    StartError { body, def: None, hold: Some(Hold::Later) }
}

fn folder_of(cwd: &str) -> Option<String> {
    std::fs::canonicalize(cwd).ok().map(|p| p.to_string_lossy().into_owned())
}

/// Whose start waits. A run or a Plan has one entry at most: a pass stops at its first step with no place. A request has the id of its row.
#[derive(Clone, PartialEq, Debug)]
pub(super) enum Of {
    Run(String),
    Plan(String),
    Request(String),
    /// The next check that is ready to run (12.3): one entry, however many wait.
    Check,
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

impl Entry {
    fn check(passed: bool) -> Entry {
        Entry { of: Of::Check, task: String::new(), asked_at: now_iso(), asked: true, passed }
    }
}

#[derive(Default)]
pub(super) struct Places {
    line: Mutex<Vec<Entry>>,
    /// One pass that gives places at a time. Taken on that pass's own thread only, with no other lock held.
    placing: Mutex<()>,
    /// A pass is asked for and has not read the line yet: it serves every call until it does.
    asked: AtomicBool,
    /// A retry of the passed requests is set: one timer at a time.
    retrying: AtomicBool,
    /// The requests of the store could not be read at the host's start: the retry reads them.
    unloaded: AtomicBool,
    /// Tests only: the milliseconds of the retry, 0 for `RETRY`.
    #[cfg(test)]
    pub(super) retry_ms: std::sync::atomic::AtomicU64,
    /// Tests only: run once, after the checks of a start and before the write that makes its run.
    #[cfg(test)]
    pub(super) before_take: Mutex<Option<Box<dyn FnOnce() + Send>>>,
    /// Tests only: run once, between the row of a new request and its entry.
    #[cfg(test)]
    pub(super) before_push: Mutex<Option<Box<dyn FnOnce() + Send>>>,
    /// Passes asked for and not done yet, so that a test can wait for them.
    #[cfg(test)]
    pub(super) pending: std::sync::atomic::AtomicUsize,
    /// Tests only: the passes that began.
    #[cfg(test)]
    pub(super) passes: std::sync::atomic::AtomicUsize,
}

impl Places {
    fn line(&self) -> std::sync::MutexGuard<'_, Vec<Entry>> {
        self.line.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Tests only: one entry in the line, with no pass asked.
    #[cfg(test)]
    pub(super) fn line_up(&self, of: Of, task: &str, asked_at: &str) {
        self.line().push(Entry { of, task: task.into(), asked_at: asked_at.into(), asked: false, passed: false });
    }

    /// Tests only: no pass runs while this is held.
    #[cfg(test)]
    pub(super) fn hold_passes(&self) -> std::sync::MutexGuard<'_, ()> {
        self.placing.lock().unwrap_or_else(|e| e.into_inner())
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
        let kept = self.tasks.places.line().iter_mut().find(|e| e.of == self.of).map(|e| {
            e.asked = true;
            !std::mem::replace(&mut e.passed, true)
        });
        let Some(turned) = kept else { return };
        // only when it turns: a pass would wake itself
        if turned {
            self.tasks.places_later();
        }
        // every time: nothing else may ask for it again once it reads
        self.tasks.places_retry();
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
    /// Under `starting`, the last thing before a headless run of `task` is made: `Ok` when it takes a place, which takes a step's entry out of the
    /// line. Otherwise a step enters the line (or keeps its turn), and the answer is the refusal with `Hold::NoPlace`. A `request` has its entry
    /// already and keeps it until the write that makes the run has taken its row.
    pub(super) fn place_take(&self, task: &Task, request: Option<&str>) -> Result<(), StartError> {
        let of = request.map(|id| Of::Request(id.to_string())).or_else(|| Of::step(task));
        let Some(limit) = self.store.run_limit().map_err(from_store)? else {
            let mut line = self.places.line();
            match request {
                None => line.retain(|e| Some(&e.of) != of.as_ref()),
                // a request takes a place only from the line: one that is not in it was removed
                Some(_) if !line.iter().any(|e| Some(&e.of) == of.as_ref()) => return Err(off("gone")),
                Some(_) => {}
            }
            return Ok(());
        };
        let going = self.store.places_going().map_err(from_store)?;
        // asked only when a place is there to take
        let unread = match &of {
            Some(Of::Run(id)) if going < limit => self.store.step_unread(id, false).map_err(from_store)?,
            Some(Of::Plan(id)) if going < limit => self.store.step_unread(id, true).map_err(from_store)?,
            _ => false,
        };
        let ask = {
            let mut line = self.places.line();
            let at = of.as_ref().and_then(|of| line.iter().position(|e| e.of == *of));
            if request.is_some() && at.is_none() {
                return Err(off("gone"));
            }
            // an older one that waits takes the free place first, unless it is passed over
            if going < limit && !unread && line[..at.unwrap_or(line.len())].iter().all(|e| e.passed) {
                if let Some(at) = at.filter(|_| request.is_none()) {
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

    /// Whether the next ready check has a place (12.3). With one it keeps its turn until it starts; without one it stands in line, at
    /// the turn it first waited at.
    pub(super) fn check_place(&self) -> Result<bool, String> {
        let limit = self.store.run_limit()?;
        let going = if limit.is_some() { self.store.places_going()? } else { 0 };
        let mut line = self.places.line();
        let at = line.iter().position(|e| e.of == Of::Check);
        if limit.is_none_or(|limit| going < limit && line[..at.unwrap_or(line.len())].iter().all(|e| e.passed)) {
            if let Some(at) = at.filter(|_| limit.is_none()) {
                line.remove(at);
            }
            return Ok(true);
        }
        match at {
            Some(at) => line[at].passed = false,
            None => {
                line.push(Entry::check(false));
                drop(line);
                self.places_later();
            }
        }
        Ok(false)
    }

    /// The check that had a place runs: it stands in line no more. Under `starting`, so nothing took the place in between.
    pub(super) fn check_place_taken(&self) {
        self.places.line().retain(|e| e.of != Of::Check);
    }

    /// While a check runs the next one keeps its turn, and holds back nothing: it could not start yet with a place free.
    pub(super) fn check_stands_by(&self) {
        if !matches!(self.store.run_limit(), Ok(Some(_))) {
            return;
        }
        let mut line = self.places.line();
        if !line.iter().any(|e| e.of == Of::Check) {
            line.push(Entry::check(true));
        }
    }

    /// A check gave its place back: the next one has its turn again, and the line is asked.
    pub(super) fn check_place_freed(&self) {
        if let Some(e) = self.places.line().iter_mut().find(|e| e.of == Of::Check) {
            e.passed = false;
        }
        self.places_later();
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
        // one pass goes and one more waits at most: the one that waits reads the line after this call
        if self.places.asked.swap(true, Ordering::SeqCst) {
            return;
        }
        #[cfg(test)]
        self.places.pending.fetch_add(1, Ordering::SeqCst);
        let spawned = std::thread::Builder::new().name("place-pass".into()).spawn(move || {
            me.place_pass();
            #[cfg(test)]
            me.places.pending.fetch_sub(1, Ordering::SeqCst);
        });
        // no thread: the next end, or the next start that is refused, asks again
        if spawned.is_err() {
            self.places.asked.store(false, Ordering::SeqCst);
            #[cfg(test)]
            self.places.pending.fetch_sub(1, Ordering::SeqCst);
        }
    }

    /// Goes through the line in order while a place is free, and runs the pass of each run or Plan: that makes the start, with all its checks.
    pub(super) fn place_pass(&self) {
        let _one_pass = self.places.placing.lock().unwrap_or_else(|e| e.into_inner());
        #[cfg(test)]
        self.places.passes.fetch_add(1, Ordering::SeqCst);
        // cleared before the line is read, so that a later call asks for the pass after this one
        self.places.asked.store(false, Ordering::SeqCst);
        let line: Vec<Of> = self.places.line().iter().map(|e| e.of.clone()).collect();
        // D7: the fence is probed once in a pass, for the first request that needs it
        let mut probed = false;
        for of in line {
            let free = self.store.run_limit().and_then(|limit| match limit {
                None => Ok(true),
                Some(limit) => self.store.places_going().map(|going| going < limit),
            });
            // a limit or a count that cannot be read gives no place, and no run may be going whose end would ask again
            let Ok(free) = free else { return self.places_retry() };
            if !free || self.host.is_stopping() {
                return;
            }
            match of {
                Of::Run(run) => self.engine_pass(&run),
                Of::Plan(plan) => self.schedule(&plan),
                Of::Request(request) => self.request_start(&request, &mut probed),
                Of::Check => self.checks_wake(),
            }
        }
    }

    /// `place.list`.
    pub fn place_list(&self) -> Result<PlacesOk, ErrorBody> {
        let limit = self.store.run_limit().map_err(from_store)?;
        let going = self.store.places_going().map_err(from_store)?;
        let removed = self.store.requests_removed().map_err(from_store)?;
        let waiting = self
            .places
            .line()
            .iter()
            .filter(|e| e.of != Of::Check)
            .map(|e| {
                let (request, run, plan) = match &e.of {
                    Of::Request(id) => (Some(id.clone()), None, None),
                    Of::Run(id) => (None, Some(id.clone()), None),
                    Of::Plan(id) => (None, None, Some(id.clone())),
                    Of::Check => unreachable!("filtered out above"),
                };
                PlaceWaiting { task: e.task.clone(), request, run, plan, asked_at: e.asked_at.clone() }
            })
            .collect();
        Ok(PlacesOk { limit, going, waiting, removed })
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

    /// `place.cancel`: the request goes, its Task is as it was.
    pub fn place_cancel(&self, id: &str) -> Result<(), ErrorBody> {
        let gone = || err(ErrorCode::NotFound, crate::lang::tr("không có lần chạy đang chờ này", "no such waiting start"));
        let row = self.store.request_waiting(id).map_err(from_store)?.ok_or_else(gone)?;
        if !self.request_drop(&row, "cancelled").map_err(from_store)? {
            return Err(gone());
        }
        Ok(())
    }

    /// `task.cancel`, under `starting`: the Task's waiting request goes. Whether there was one.
    pub(super) fn request_cancel(&self, task: &str) -> Result<bool, ErrorBody> {
        let Some(id) = self.store.request_of_task(task).map_err(from_store)? else { return Ok(false) };
        let Some(row) = self.store.request_waiting(&id).map_err(from_store)? else { return Ok(false) };
        self.request_drop(&row, "cancelled").map_err(from_store)
    }

    /// Under `starting`, when an owner's start that can wait found no place: stores it. `None` when this start does not wait (AC112), or the host
    /// is stopped (AC124): it is then refused for want of a place.
    pub(super) fn request_make(&self, task: &Task, a: &ExecutionStart, runtime: &str, by: &ItemDecider) -> Result<Option<PlaceWaiting>, StartError> {
        if task.run.is_some() || task.plan.is_some() || !a.env.is_empty() || !a.env_remove.is_empty() || a.account.is_some() || a.prompt.is_some() {
            return Ok(None);
        }
        let Some(folder) = folder_of(a.cwd.as_deref().unwrap_or(&task.cwd)) else { return Ok(None) };
        let st = sandbox::run_state(self.store.dir());
        // "not fenced" only when it is known: the user's choice, a system with no sandbox, or a reading two probes agreed on
        let unfenced = !sandbox::fences(&st) && (st.set.off || matches!(st.missing.as_deref(), Some("windows" | "os")) || self.store.fence_get().is_ok_and(|was| was == "unfenced"));
        let set = Settings { runtime: runtime.into(), model: a.model.clone(), effort: a.effort.clone(), permissions: a.permissions.clone(), limits: a.limits.clone(), resume: a.resume.clone(), agent: a.agent.clone(), cwd: a.cwd.clone(), folder, given: self.store.request_given(&task.id).map_err(from_store)?, fenced: !unfenced, by: by.id().into() };
        let set = serde_json::to_string(&set).map_err(|e| err(ErrorCode::Internal, e.to_string()))?;
        if set.len() > SETTINGS_MAX {
            return Ok(None);
        }
        let row = match self.store.waiting_add(&task.id, &set).map_err(from_store)? {
            RequestAdd::Added(row) => row,
            RequestAdd::Stopped => return Ok(None),
            RequestAdd::Full => return Err(err(ErrorCode::Exists, crate::lang::tr(format!("đã có {REQUESTS_MAX} lần chạy chờ chỗ"), format!("{REQUESTS_MAX} starts are waiting already"))).into()),
        };
        #[cfg(test)]
        if let Some(hook) = self.places.before_push.lock().unwrap_or_else(|e| e.into_inner()).take() {
            hook();
        }
        self.places.line().push(Entry { of: Of::Request(row.id.clone()), task: row.task.clone(), asked_at: row.asked_at.clone(), asked: true, passed: false });
        // a stop between the row and the entry removed the row: no entry stays without one, and the start is refused as with the stop before
        if matches!(self.store.request_waiting(&row.id), Ok(None)) {
            self.place_forget(&Of::Request(row.id));
            return Ok(None);
        }
        let _ = self.log.append_linked(None, "place.asked", json!({ "request": row.id, "task": row.task }), self.corr_of(&row.task).as_deref(), None);
        // a run may have ended between the count and the entry
        self.places_later();
        Ok(Some(PlaceWaiting { task: row.task, request: Some(row.id), run: None, plan: None, asked_at: row.asked_at }))
    }

    /// Under `starting`, before the checks every start has (D5): whether the request still stands. `Ok` says whether its run needs a fence.
    pub(super) fn request_check(&self, w: &Waited) -> Result<bool, StartError> {
        match self.store.guard_stopped() {
            Ok(false) => {}
            Ok(true) => return Err(off("stopped")),
            Err(_) => return Err(later()),
        }
        let task = match self.store.task_get(&w.row.task) {
            Ok(Some(task)) => task,
            Ok(None) => return Err(off("gone")),
            Err(_) => return Err(later()),
        };
        if task.desired == TaskDesired::Cancelled {
            return Err(off("cancelled"));
        }
        if w.row.asked_at < crate::host::time::iso(std::time::SystemTime::now() - REQUEST_AGE) {
            return Err(off("old"));
        }
        // as a linked start checks its own decider (engine.rs): a key removed while this waited starts nothing
        if !self.desktop_accepted(&w.set.by).map_err(|_| later())? {
            return Err(off("refused"));
        }
        if let Err(e) = self.item_start_refusal(&task.id) {
            return Err(if e.code == ErrorCode::Internal { later() } else { off("item") });
        }
        if self.store.request_given(&task.id).map_err(|_| later())? != w.set.given {
            return Err(off("assignee"));
        }
        if folder_of(w.set.cwd.as_deref().unwrap_or(&task.cwd)).as_ref() != Some(&w.set.folder) {
            return Err(off("folder"));
        }
        let st = sandbox::run_state(self.store.dir());
        let needs = w.set.fenced || st.set.only_fenced;
        if needs && !sandbox::fences(&st) {
            // the user's choice and a system with no sandbox do not pass by themselves; a Linux machine that reads as unable may
            let for_good = st.set.off || matches!(st.missing.as_deref(), Some("windows" | "os"));
            return Err(if for_good { off("fence") } else { later() });
        }
        Ok(needs)
    }

    /// The pass came to a request: the start every owner's start makes, with its settings and its checks.
    pub(super) fn request_start(&self, id: &str, probed: &mut bool) {
        let row = match self.store.request_waiting(id) {
            Ok(Some(row)) => row,
            Ok(None) => return self.place_forget(&Of::Request(id.to_string())),
            Err(_) => return self.request_stays(id),
        };
        let Ok(set) = serde_json::from_str::<Settings>(&row.settings) else { return self.request_off(&row, "refused") };
        let w = Waited { row, set };
        // D7: a request that needs a fence is judged on the machine as it is now, with no lock held but `placing`
        if !*probed && (w.set.fenced || sandbox::load(self.store.dir()).only_fenced) {
            *probed = true;
            sandbox::probe_again(self.store.dir());
        }
        let Err(e) = self.start_run_for(&w.asked(), &w.set.runtime, Purpose::Plain, None, Some(&w), None, StepStart::default()) else { return };
        // `hold` first: want of a place has the code of "already running". Once the row is taken an error is the run's own, and nothing of
        // what follows finds a row or an entry.
        match (e.hold, e.code) {
            (Some(Hold::NoPlace), _) => {}
            (Some(Hold::Off(word)), _) => self.request_off(&w.row, word),
            (Some(Hold::Later), _) | (None, ErrorCode::Internal | ErrorCode::HostStopping) => self.request_stays(&w.row.id),
            (None, ErrorCode::GateRequired) => self.request_off(&w.row, "gate"),
            (None, _) => self.request_off(&w.row, "refused"),
        }
    }

    fn request_off(&self, row: &PlaceRequest, reason: &str) {
        if self.request_drop(row, reason).is_err() {
            self.request_stays(&row.id);
        }
    }

    /// Removes a request that waits, with its entry, and says so. False when it waited no more.
    fn request_drop(&self, row: &PlaceRequest, reason: &str) -> Result<bool, String> {
        let removed = self.store.request_remove(&row.id, reason)?;
        self.place_forget(&Of::Request(row.id.clone()));
        if removed {
            // a Task that is gone or left its Việc: the line still ends on the Việc the request was made for
            let corr = self.corr_of(&row.task).or_else(|| serde_json::from_str::<Settings>(&row.settings).ok().and_then(|s| s.given.split('\u{1f}').next().filter(|i| !i.is_empty()).map(String::from)));
            self.request_event(&row.id, &row.task, reason, corr);
        }
        Ok(removed)
    }

    fn request_event(&self, request: &str, task: &str, reason: &str, corr: Option<String>) {
        let _ = self.log.append_linked(None, "place.removed", json!({ "request": request, "task": task, "reason": reason }), corr.as_deref(), None);
    }

    /// The requests removed in one write (a stop, a re-arm, a stopped host's start, a card of the bot): their entries go and each gets its
    /// line with `reason`. After the store's lock.
    pub(super) fn places_removed(&self, removed: &[Removed], reason: &str) {
        for (request, task) in removed {
            self.place_forget(&Of::Request(request.clone()));
            self.request_event(request, task, reason, self.corr_of(task));
        }
    }

    /// The entry goes; what waits behind it is asked for.
    pub(super) fn place_forget(&self, of: &Of) {
        let removed = {
            let mut line = self.places.line();
            let before = line.len();
            line.retain(|e| e.of != *of);
            line.len() < before
        };
        if removed {
            self.places_later();
        }
    }

    /// A request that cannot start for a reason that may pass: it keeps its turn, holds back nothing and is tried again.
    fn request_stays(&self, id: &str) {
        let of = Of::Request(id.to_string());
        let found = self.places.line().iter_mut().find(|e| e.of == of).map(|e| e.passed = true).is_some();
        // no pass is asked for: only a pass comes here, and it goes on to what is behind
        if found {
            self.places_retry();
        }
    }

    fn places_retry(&self) {
        if self.places.retrying.swap(true, Ordering::SeqCst) {
            return;
        }
        #[cfg(test)]
        let after = match self.places.retry_ms.load(Ordering::SeqCst) {
            0 => RETRY,
            ms => Duration::from_millis(ms),
        };
        #[cfg(not(test))]
        let after = RETRY;
        let me = self.me.clone();
        let spawned = std::thread::Builder::new().name("place-retry".into()).spawn(move || {
            std::thread::sleep(after);
            let Some(me) = me.upgrade() else { return };
            me.places.retrying.store(false, Ordering::SeqCst);
            if me.places.unloaded.swap(false, Ordering::SeqCst) { me.places_load() } else { me.places_later() }
        });
        if spawned.is_err() {
            self.places.retrying.store(false, Ordering::SeqCst);
        }
    }

    /// At the host's start, after the last host's runs are settled and the fence is looked at: the requests that wait enter the line in the
    /// order they asked, and a pass is asked for. A stopped host removes them (AC124).
    pub(in crate::host) fn places_load(&self) {
        let _ = self.store.requests_purge();
        if self.store.guard_stopped().is_ok_and(|stopped| stopped) {
            // one that cannot be removed now is loaded, and its turn removes it
            self.places_removed(&self.store.requests_remove_stopped().unwrap_or_default(), "stopped");
        }
        let Ok(waiting) = self.store.requests_waiting() else {
            self.places.unloaded.store(true, Ordering::SeqCst);
            return self.places_retry();
        };
        {
            let mut line = self.places.line();
            for (at, r) in waiting.into_iter().enumerate() {
                let of = Of::Request(r.id);
                if !line.iter().any(|e| e.of == of) {
                    let at = at.min(line.len());
                    line.insert(at, Entry { of, task: r.task, asked_at: r.asked_at, asked: true, passed: false });
                }
            }
        }
        self.places_later();
    }
}
