//! The kill switch's check (IKE-318, docs/v1-7-kill-switch-spec.md 12.3): while the host is stopped it starts nothing by itself. One function,
//! `Tasks::refuse_stopped`, is the check; it runs first inside `refuse_unattended` and early in the paths that would otherwise consume
//! something or say the wrong reason. What the owner presses at the computer (`sandbox::by_hand`) is never refused and never reads the store.
use super::*;
use crate::host::audit::{Class, Signer};
use crate::host::runtime::claude::sandbox::{by_hand, fences, run_state, run_state_probed};
use crate::host::store::{Rearmed, StopMark, StopWrite, Voided};
use crate::lang::tr;
use std::sync::atomic::AtomicU32;

/// The two sentences below, in both languages: `stop_cause` knows them in either.
const STOPPED: [&str; 2] = [
    "Host đang dừng việc tự chạy: nó không tự bắt đầu việc gì; bật lại ở ikeTerm trên máy tính",
    "the host is stopped: it starts nothing by itself; turn it back on in ikeTerm on the computer",
];
const UNREAD: [&str; 2] = [
    "Host chưa đọc được trạng thái dừng nên không tự bắt đầu việc gì; thử lại sau",
    "the host could not read whether it is stopped, so it starts nothing by itself; try again later",
];

/// The owner's one sentence for a refused start.
pub(in crate::host) fn stopped_text() -> String {
    tr(STOPPED[0], STOPPED[1])
}

/// When the state cannot be read: a separate sentence, since it is not known that the host is stopped.
pub(in crate::host) fn unread_text() -> String {
    tr(UNREAD[0], UNREAD[1])
}

/// Which of the two sentences above an error is, as a store write or a start gives it back. The compare is kept on purpose (a typed marker would
/// change what `refuse_stopped` returns); it is here and nowhere else, and a test pins both texts.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum StopCause {
    /// The host is stopped.
    Stopped,
    /// The host could not read whether it is stopped.
    Unread,
}

pub(super) fn stop_cause(message: &str) -> Option<StopCause> {
    // either language: the Desktop can switch it between the refusal and this look
    if STOPPED.contains(&message) {
        Some(StopCause::Stopped)
    } else if UNREAD.contains(&message) {
        Some(StopCause::Unread)
    } else {
        None
    }
}

/// Whether an error text is one of the two above.
pub(super) fn is_stop_text(message: &str) -> bool {
    stop_cause(message).is_some()
}

/// Who stops. The channel is decided by the host from what the connection proved, never from the name it said.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(in crate::host) enum Stopper {
    /// A connection that showed only the host token (an unproven Desktop too).
    Cli,
    /// A proven Desktop.
    Desktop,
    /// A paired phone that gave the PIN, by its device id (never its name).
    Phone(String),
}

impl Stopper {
    /// `host_guard.stopped_by` and the `decided_by` of the cancels: `cli`, `desktop` or `phone:<device id>`.
    pub(in crate::host) fn by(&self) -> String {
        match self {
            Stopper::Phone(id) => format!("phone:{id}"),
            _ => self.channel().to_string(),
        }
    }

    /// The audit rows' actor: a word, never the device id.
    pub(in crate::host) fn channel(&self) -> &'static str {
        match self {
            Stopper::Cli => "cli",
            Stopper::Desktop => "desktop",
            Stopper::Phone(_) => "phone",
        }
    }

    /// The device id of a phone: the audit rows' `decider_id`.
    pub(in crate::host) fn decider_id(&self) -> Option<&str> {
        match self {
            Stopper::Cli | Stopper::Desktop => None,
            Stopper::Phone(id) => Some(id),
        }
    }

    fn mark(&self) -> StopMark<'_> {
        StopMark { channel: self.channel(), decider_id: self.decider_id() }
    }
}

/// The first wait before a delayed kick and the longest one (12.4 point 4).
const KICK_FIRST: Duration = Duration::from_secs(5);
const KICK_LAST: Duration = Duration::from_secs(300);
/// Tests: the first wait, in ms (a test does not wait 5 s); 0 is the real one.
#[cfg(test)]
pub(super) static KICK_FIRST_MS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// The tests that set `KICK_FIRST_MS` hold this for their whole length: the base is the process's, and the tests run side by side.
#[cfg(test)]
pub(super) static KICK_LOCK: Mutex<()> = Mutex::new(());

/// Tests: holds `KICK_LOCK`, sets the first wait, and sets it back (also when the test panics, so no later test inherits it).
#[cfg(test)]
pub(super) struct KickBase(#[allow(dead_code)] std::sync::MutexGuard<'static, ()>);

#[cfg(test)]
impl KickBase {
    pub(super) fn set(ms: u64) -> KickBase {
        let held = KICK_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        KICK_FIRST_MS.store(ms, Ordering::Relaxed);
        KickBase(held)
    }
}

#[cfg(test)]
impl Drop for KickBase {
    fn drop(&mut self) {
        KICK_FIRST_MS.store(0, Ordering::Relaxed);
    }
}

fn kick_first() -> Duration {
    #[cfg(test)]
    if KICK_FIRST_MS.load(Ordering::Relaxed) != 0 {
        return Duration::from_millis(KICK_FIRST_MS.load(Ordering::Relaxed));
    }
    KICK_FIRST
}

/// The wait after `d`: doubled, up to the longest.
fn kick_next(d: Duration) -> Duration {
    (d * 2).min(KICK_LAST)
}

#[cfg(test)]
pub(super) fn kick_next_for_tests(d: Duration) -> Duration {
    kick_next(d)
}

/// What the kill switch keeps in memory.
#[derive(Default)]
pub(super) struct Switch {
    /// The sweeps going (the server's thread): `automatic.get` says `sweeping` while it is above 0.
    sweeping: AtomicU32,
    /// A read of the state failed and none has worked since: `automatic.read_failed` is logged once for each outage.
    read_failed: AtomicBool,
    /// The runs a delayed kick waits for, each with the wait its next kick takes and whether one is scheduled now.
    pub(super) kicks: Mutex<HashMap<String, (Duration, bool)>>,
    /// The number of the probe of the last look that read "cannot fence" with the sandbox on (V1-7 m8), none after a look that read "fenced":
    /// `unfenced` is recorded only when a second reading of the same kind carries a newer number.
    fence_cannot: Mutex<Option<u64>>,
    /// A look failed and none has worked since: `fence.look_failed` is logged once for each outage.
    fence_failed: AtomicBool,
}

/// Holds one count of `Switch::sweeping` until it is dropped, also when the thread that owns it panics.
struct Sweeping(Arc<Tasks>);

impl Sweeping {
    fn begin(t: &Arc<Tasks>) -> Sweeping {
        t.switch.sweeping.fetch_add(1, Ordering::SeqCst);
        Sweeping(t.clone())
    }
}

impl Drop for Sweeping {
    fn drop(&mut self) {
        self.0.switch.sweeping.fetch_sub(1, Ordering::SeqCst);
    }
}

// Tests: where a stop lands inside `phone_decide_request`. 0: nowhere; 1: after its early checks, before the proposal is moved to `approved`;
// 2: after the move, before the run starts. The phone's late refusals (the store's guard and the move back) are tested through it.
#[cfg(test)]
thread_local! {
    pub(super) static LATE_STOP: std::cell::Cell<u8> = const { std::cell::Cell::new(0) };
}

// Tests: the thread of the wire's sweep cannot be made, so the sweep runs inline, before `automatic_stop_spawned` returns.
#[cfg(test)]
thread_local! {
    pub(super) static SPAWN_FAILS: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

// Tests: a rule is voided for the fence right after `rule_start` got its audit signer (S8).
#[cfg(test)]
thread_local! {
    pub(super) static LATE_VOID: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// The look's name as an event says it: `sandbox.set` is the command's own name, which a log search for the command must not find twice.
fn look_name(at: &str) -> &str {
    if at == "sandbox.set" {
        "sandbox_set"
    } else {
        at
    }
}

impl Tasks {
    /// V1-7 3.8, 12.9: one look at the fence, for the host's start, a monitor pass, `sandbox.set`, a rule start and a rule's approval (`at` names
    /// which). Never fails its caller: a store error is the event `fence.look_failed`, and nothing is voided. The ids of the rules this look voided.
    pub(in crate::host) fn fence_look(&self, at: &str) -> Vec<String> {
        self.fence_look_checked(at).unwrap_or_default()
    }

    /// `fence_look` that says when it could not look, for `rule_start`, which then refuses (fail closed).
    ///
    /// The baseline (`host_guard.fence`) is `none`, `fenced` or `unfenced`. Equal to now: nothing. `none` (the first look after the update or on a new
    /// store, Q23) records a fenced reading and voids nothing. A reading of not fenced, from `none` or from `fenced`, is recorded only when the
    /// sandbox is off or a second distinct probe agrees (a flaky probe must not arm a void). `unfenced` to fenced is the void.
    pub(in crate::host) fn fence_look_checked(&self, at: &str) -> Result<Vec<String>, String> {
        match self.look_at(at) {
            Ok(ids) => {
                self.switch.fence_failed.store(false, Ordering::SeqCst);
                Ok(ids)
            }
            Err(e) => {
                if !self.switch.fence_failed.swap(true, Ordering::SeqCst) {
                    let _ = self.log.append(None, "fence.look_failed", json!({ "at": at }));
                }
                Err(e)
            }
        }
    }

    fn look_at(&self, at: &str) -> Result<Vec<String>, String> {
        let (st, probe) = run_state_probed(self.store.dir());
        let fenced = fences(&st);
        let was = self.store.fence_get()?;
        let now = if fenced { "fenced" } else { "unfenced" };
        if fenced {
            *self.switch.fence_cannot.lock().unwrap_or_else(|e| e.into_inner()) = None;
        }
        if was == now {
            return Ok(vec![]);
        }
        let first = was == "none";
        if first || !fenced {
            if !fenced && !st.set.off {
                let mut seen = self.switch.fence_cannot.lock().unwrap_or_else(|e| e.into_inner());
                match *seen {
                    Some(p) if probe > p => {}
                    Some(_) => return Ok(vec![]),
                    None => {
                        *seen = Some(probe);
                        return Ok(vec![]);
                    }
                }
            }
            // the first look of a store is no event (a host with nothing to do logs only its start and its end); a change of a known baseline is
            if self.store.fence_record(&was, now)? && !first {
                let _ = self.log.append(None, "fence.seen", json!({ "fenced": fenced, "at": look_name(at) }));
            }
            return Ok(vec![]);
        }
        // unfenced to fenced: the key store is asked only now, so a pass never waits on it
        let s = self.stop_signer();
        let voided = self.store.fence_void(&s)?;
        self.audit_flush(&s);
        let Some(Voided { mut ids, rules, lists, audit_failed }) = voided else { return Ok(vec![]) };
        let _ = self.log.append(None, "fence.seen", json!({ "fenced": true, "at": look_name(at) }));
        if audit_failed {
            let _ = self.log.append(None, "automatic.audit_failed", json!({ "channel": "fence" }));
        }
        for id in &ids {
            let _ = self.log.append(None, "monitor.rule_void", json!({ "monitor": id, "reason": "fence" }));
        }
        // V1-8: the column rules voided in the same transaction; their ids (`cr-…`) never meet a monitor's (`hm-…`), so one list serves both
        for id in &rules {
            let _ = self.log.append(None, "column_rule.void", json!({ "rule": id, "reason": "fence" }));
        }
        // V4-1: the check lists voided with them; nothing that asks for this answer looks for one
        for id in &lists {
            let _ = self.log.append(None, "check_list.void", json!({ "list": id, "reason": "fence" }));
        }
        ids.extend(rules);
        Ok(ids)
    }

    /// Tests: a rule voided for the fence between `rule_start`'s signer and its last read.
    #[cfg(test)]
    pub(super) fn late_void_at(&self, id: &str) {
        if LATE_VOID.get() {
            self.store.conn_for_tests().execute("UPDATE host_monitors SET body = json_remove(body, '$.ruleHash', '$.ruleContent'), fence_void = 'x' WHERE id = ?1", [id]).unwrap();
        }
    }

    #[cfg(test)]
    pub(super) fn late_stop_at(&self, point: u8) {
        if LATE_STOP.get() == point {
            self.store.set_stopped_for_tests(true);
        }
    }

    /// The kill switch's one check. `by_hand(by)` is evaluated first and returns `Ok` without reading the store. Otherwise, while the host is
    /// stopped: one `unattended.refused` event {by, what, reason: "stopped"}, `Forbidden` with `stopped_text()`, before anything is made or
    /// consumed. A state that cannot be read refuses too (fail closed), with `unread_text()` and the event `automatic.read_failed`.
    pub(super) fn refuse_stopped(&self, by: &str, what: &str) -> Result<(), ErrorBody> {
        if by_hand(by) {
            return Ok(());
        }
        match self.store.guard_stopped() {
            Ok(false) => {
                self.switch.read_failed.store(false, Ordering::SeqCst);
                Ok(())
            }
            Ok(true) => {
                self.switch.read_failed.store(false, Ordering::SeqCst);
                let _ = self.log.append(None, "unattended.refused", json!({ "by": by, "what": what, "reason": "stopped" }));
                Err(err(ErrorCode::Forbidden, stopped_text()))
            }
            Err(_) => {
                // once for each outage: a store that stays unreadable is not logged on every start it refuses
                if !self.switch.read_failed.swap(true, Ordering::SeqCst) {
                    let _ = self.log.append(None, "automatic.read_failed", json!({}));
                }
                Err(err(ErrorCode::Forbidden, unread_text()))
            }
        }
    }

    /// The pause (12.4 point 2): true only when the state was read, says stopped, and the run is not by hand (a linked run too, PM P2b). A read
    /// error returns false: it never strands a run (the step's own start check still fails closed).
    pub(super) fn automatic_paused(&self, run: &WorkflowRun) -> bool {
        !by_hand(&run.decided_by) && matches!(self.store.guard_stopped(), Ok(true))
    }

    /// Whether the host is stopped, as far as it can be read (host.started says it).
    pub(in crate::host) fn automatic_stopped(&self) -> bool {
        matches!(self.store.guard_stopped(), Ok(true))
    }

    /// The `Signer` of a decision of the stop (12.5 step 1): the stop class through an unusable key, and when even that fails (the key store
    /// cannot be asked, the store cannot say) the unchained one that asks nothing. The stop and each cancel of its sweep use it, so no key state
    /// leaves a blocked run going.
    pub(super) fn stop_signer(&self) -> Signer {
        self.audit_signer(Class::Stop).unwrap_or_else(|_| self.audit.unchained_stop_signer())
    }

    /// The state the owner reads: whether, since when, through which channel and how many runs the stops of this period ended or could not end.
    pub fn automatic_get(&self) -> Result<AutomaticState, ErrorBody> {
        // `sweeping` is read BEFORE the counts: a sweep adds its counts and only then lets go of its guard, so a reader that sees "not sweeping"
        // has counts that are final (read after, a sweep that ended in between showed final "sweeping" with the counts from before it)
        let sweeping = self.switch.sweeping.load(Ordering::SeqCst) > 0;
        let g = self.store.automatic_guard().map_err(from_store)?;
        let paused_linked = if g.stopped { self.store.linked_paused_count().map_err(from_store)? } else { 0 };
        Ok(AutomaticState {
            stopped: g.stopped,
            channel: g.channel(),
            since: g.since,
            ended: g.ended,
            failed: g.failed,
            sweeping,
            paused_linked,
            fenced: fences(&run_state(self.store.dir())),
        })
    }

    /// The stop, steps 1 to 3 of 12.5: the signer, then `sched`, then ONE store transaction that writes the state and reads the run list; `sched`
    /// is released before the sweep. `write_state` false is the re-arm's own sweep: it never stops a host that is running.
    fn stop_begin(&self, who: &Stopper, write_state: bool) -> Result<StopWrite, ErrorBody> {
        let s = self.stop_signer();
        let w = {
            let _one_pass = self.sched.lock().unwrap_or_else(|e| e.into_inner());
            self.store.automatic_stop(&who.by(), who.channel(), who.decider_id(), write_state, &s).map_err(from_store)?
        };
        self.audit_flush(&s);
        if w.audit_failed {
            let _ = self.log.append(None, "automatic.audit_failed", json!({ "channel": who.channel() }));
        }
        // after the store's lock is released: a line that fails to be logged changes nothing of the stop
        self.places_removed(&w.removed, "stopped");
        for row in &w.checks {
            self.check_ended(row);
        }
        // one of them may have stood in line for a place
        if !w.checks.is_empty() {
            self.checks_wake();
        }
        Ok(w)
    }

    /// Steps 4 and 5 of 12.5: ends each listed run (the cancel by id first, a run that ended or was left meanwhile is no error and no count), adds
    /// the counts to the stopped period and logs `automatic.stopped` when something happened. Returns what this sweep ended and could not end.
    fn stop_sweep(&self, who: &Stopper, first: bool, runs: &[String], checks: &[String]) -> (u32, u32) {
        let (mut ended, mut failed) = (0u32, 0u32);
        // first, what an EARLIER sweep could not stop: its run is ended and no longer listed, its agent may go. Not counted ended again; a failure is
        // counted failed again, once for each RUN (the count is of runs, like the one of `wfrun_end`), and it adds to `failed` on every stop and
        // re-arm sweep: by design, it is a real failure each time. Before the loop, so this sweep's own failures are not counted twice. The counts
        // reach the state once, at the end of the sweep, so the command line's `ending` (from `done`) never sees them while the sweep goes.
        match self.store.stop_leftovers() {
            Ok(left) => {
                let mut stuck: std::collections::HashSet<String> = Default::default();
                for (task, run) in left {
                    if self.cancel_task(&task).is_err() {
                        stuck.insert(run);
                    }
                }
                failed += stuck.len() as u32;
            }
            Err(_) => failed += 1,
        }
        for id in runs {
            match self.wfrun_end(id, &who.by(), Some(who.mark())) {
                Ok(true) => ended += 1,
                Ok(false) => {}
                Err(e) if matches!(e.code, ErrorCode::Exists | ErrorCode::NotFound) => {}
                Err(_) => failed += 1,
            }
        }
        // the checks that go are told to end (12.4): the stop does not wait for their processes
        ended += checks.iter().filter(|id| self.check_sweep(id)).count() as u32;
        let _ = self.store.automatic_counts_add(ended, failed);
        if first || ended > 0 || failed > 0 {
            let mut data = json!({ "channel": who.channel(), "first": first, "ended": ended, "failed": failed });
            if let Some(d) = who.decider_id() {
                data["device"] = json!(d);
            }
            let _ = self.log.append(None, "automatic.stopped", data);
        }
        (ended, failed)
    }

    /// Stops every start of a blocked class and ends the runs of one. Idempotent for the state; sweeps every time. Synchronous: answers the final
    /// counts. The tests and the phone call it (the phone waits for its sweep); the server's arm uses `automatic_stop_spawned`.
    pub(in crate::host) fn automatic_stop_and_wait(&self, who: &Stopper) -> Result<AutomaticStopOk, ErrorBody> {
        let (ending, first, counts) = self.stop_and_wait(who, true)?;
        Ok(self.stop_answer(who.channel(), first, ending, counts))
    }

    /// The answer of a stop whose state is written: a trailing read that fails must not turn it into an error (the host IS stopped, and the caller
    /// would take the failure for a stop that did not happen). It then says only what is known: stopped, how many are ending, the counts this call
    /// has, and the channel only when this call made the state (an earlier stop's channel stays).
    fn stop_answer(&self, channel: &'static str, first: bool, ending: u32, (ended, failed): (u32, u32)) -> AutomaticStopOk {
        let state = self.automatic_get().unwrap_or_else(|_| AutomaticState {
            stopped: true,
            channel: first.then(|| channel.to_string()),
            since: None,
            ended,
            failed,
            sweeping: self.switch.sweeping.load(Ordering::SeqCst) > 0,
            paused_linked: 0,
            fenced: fences(&run_state(self.store.dir())),
        });
        AutomaticStopOk { state, ending }
    }

    /// Steps 1 to 5 on the calling thread. `write_state` false never stops a host that is running (the re-arm's own sweep). How many runs it was to
    /// end, whether this call made the state, and what the sweep ended and could not end.
    fn stop_and_wait(&self, who: &Stopper, write_state: bool) -> Result<(u32, bool, (u32, u32)), ErrorBody> {
        let w = self.stop_begin(who, write_state)?;
        let counts = self.stop_sweep(who, w.first, &w.runs, &w.checks_running);
        Ok(((w.runs.len() + w.checks_running.len()) as u32, w.first, counts))
    }

    /// The wire's: steps 1 to 3 here, then the sweep on a thread of its own, counted in `sweeping` (a guard the thread owns, so a panic still
    /// releases it). The answer carries the state so far and how many runs are being ended; the caller reads `automatic.get` until `sweeping` is
    /// false. A thread that cannot be made sweeps here, before the answer is returned. The answer is READ before the sweep starts, so the counts in
    /// it are those before this stop: the command line takes its exit code from the difference to them.
    pub(in crate::host) fn automatic_stop_spawned(self: &Arc<Self>, who: Stopper) -> Result<AutomaticStopOk, ErrorBody> {
        let w = self.stop_begin(&who, true)?;
        let (ending, channel) = ((w.runs.len() + w.checks_running.len()) as u32, who.channel());
        let guard = Sweeping::begin(self);
        let answer = self.stop_answer(channel, w.first, ending, (0, 0));
        let (first, runs, checks) = (w.first, w.runs, w.checks_running);
        let work = Arc::new(Mutex::new(Some((guard, who, runs, checks))));
        let (me, slot) = (self.clone(), work.clone());
        #[cfg(test)]
        let cannot = SPAWN_FAILS.get();
        #[cfg(not(test))]
        let cannot = false;
        let spawned = if cannot {
            Err(std::io::Error::other("no thread"))
        } else {
            std::thread::Builder::new().name("stop-sweep".into()).spawn(move || {
                let job = slot.lock().unwrap_or_else(|e| e.into_inner()).take();
                if let Some((_guard, who, runs, checks)) = job {
                    me.stop_sweep(&who, first, &runs, &checks);
                }
            })
        };
        if spawned.is_err() {
            let job = work.lock().unwrap_or_else(|e| e.into_inner()).take();
            if let Some((_guard, who, runs, checks)) = job {
                self.stop_sweep(&who, first, &runs, &checks);
            }
        }
        Ok(answer)
    }

    /// Lifts the stop: the proven Desktop only. Refused class: an unusable key refuses it and the state stays stopped. It starts nothing and
    /// replays nothing. In order: the sweep once more, while still stopped, so every blocked run that is not linked and still going is ended
    /// through the ordinary cancel with the mark; then ONE transaction counts what is left by SQL and refuses with the count, or clears the state;
    /// then every open run is kicked, so a linked run the stop paused starts its next stage and a run that waited on a read error goes on.
    pub fn automatic_rearm(&self, client: &str) -> Result<AutomaticState, ErrorBody> {
        self.desktop_only(client)?;
        if !self.store.automatic_guard().map_err(from_store)?.stopped {
            return self.automatic_get();
        }
        let s = self.audit_signer(Class::Refused)?;
        self.stop_and_wait(&Stopper::Desktop, false)?;
        match self.store.automatic_rearm(&s, &self.checks_unwritten()).map_err(from_store)? {
            Rearmed::Left(left) => {
                let _ = self.log.append(None, "automatic.rearm_refused", json!({ "left": left }));
                let text = tr(
                    format!("còn {left} lần chạy hoặc kiểm tra chưa dừng được; host vẫn dừng việc tự chạy. Thử lại, hoặc khởi động lại host"),
                    format!("{left} runs or checks could not be ended; the host stays stopped. Try again, or restart the host"),
                );
                return Err(err(ErrorCode::Forbidden, text));
            }
            Rearmed::Running => {}
            Rearmed::Lifted(checks, removed) => {
                self.audit_flush(&s);
                for row in &checks {
                    self.check_ended(row);
                }
                // V3-4: what still waited is from before the stop and went in the re-arm's write
                self.places_removed(&removed, "stopped");
                let _ = self.log.append(None, "automatic.rearmed", json!({}));
                // ids only: a row that does not read must not stop the kick of the others
                for id in self.store.wfruns_open().unwrap_or_default() {
                    self.kick_run(&id);
                }
            }
        }
        self.automatic_get()
    }

    /// A step could not start because the state could not be read: one pass over the run is asked for after a wait that starts at 5 s and doubles up
    /// to 5 minutes, and only one is waiting for a run at a time (the engine has no timer of its own). The thread holds `Tasks` weakly.
    pub(super) fn kick_later(&self, run: &str) {
        let delay = {
            let mut kicks = self.switch.kicks.lock().unwrap_or_else(|e| e.into_inner());
            let entry = kicks.entry(run.to_string()).or_insert((kick_first(), false));
            if entry.1 {
                return;
            }
            entry.1 = true;
            let delay = entry.0;
            entry.0 = kick_next(delay);
            delay
        };
        let (me, run) = (self.me.clone(), run.to_string());
        let spawned = std::thread::Builder::new().name("run-kick".into()).spawn({
            let run = run.clone();
            move || {
                std::thread::sleep(delay);
                let Some(t) = me.upgrade() else { return };
                // a run that is going is kicked; one that ended or is gone is forgotten; a row that cannot be read now keeps its entry and the next
                // kick waits the longer backoff (a store that fails to read must not strand the run)
                let read = t.wfrun_get(&run).map(|r| r.state == crate::host_proto::RunState::Running);
                let gone = matches!(&read, Err(e) if e.code == ErrorCode::NotFound);
                let kept = {
                    let mut kicks = t.switch.kicks.lock().unwrap_or_else(|e| e.into_inner());
                    match kicks.get_mut(&run) {
                        Some(e) if matches!(read, Ok(true)) || (read.is_err() && !gone) => {
                            e.1 = false;
                            true
                        }
                        _ => {
                            kicks.remove(&run);
                            false
                        }
                    }
                };
                match read {
                    Ok(true) => t.kick_run(&run),
                    Err(_) if kept => t.kick_later(&run),
                    _ => {}
                }
            }
        });
        if spawned.is_err() {
            self.kick_settled(&run);
        }
    }

    /// The state was read for this run (or the run ended): its wait starts again from the first.
    pub(super) fn kick_settled(&self, run: &str) {
        self.switch.kicks.lock().unwrap_or_else(|e| e.into_inner()).remove(run);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::eventlog::EventLog;
    use crate::host::store::{Decider, Store};
    use crate::host::{Host, NoObserver, RING_BYTES};
    use std::path::Path;
    use crate::host::audit::Signer;

    fn rig(name: &str) -> (Arc<Tasks>, Arc<EventLog>, std::path::PathBuf) {
        let d = std::env::temp_dir().join(format!("iketerm-switch-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let log = EventLog::open(&d.join("events"), 1).unwrap();
        let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        (t, log, d)
    }

    fn events(log: &EventLog, kind: &str) -> Vec<Value> {
        log.tail(0, 1000).into_iter().filter(|e| e["type"] == kind).map(|e| e["data"].clone()).collect()
    }

    #[test]
    fn the_check_refuses_what_is_not_by_hand_while_stopped_and_logs_the_by_and_a_reason_word_only() {
        let (t, log, d) = rig("check");
        for by in ["rule:hm-1", "extension:x", "phone:ph-1", "discord", "bot", "", "Desktop", "PLAN:x", "plan"] {
            assert!(t.refuse_stopped(by, "run").is_ok(), "running: {by:?}");
        }
        t.store.set_stopped_for_tests(true);
        for by in ["rule:hm-1", "extension:x", "phone:ph-1", "discord", "bot", "", "Desktop", "PLAN:x", "plan"] {
            let e = t.refuse_stopped(by, "run").unwrap_err();
            assert_eq!((e.code, e.message), (ErrorCode::Forbidden, stopped_text()), "{by:?}");
        }
        for by in ["desktop", "plan:pl-1"] {
            assert!(t.refuse_stopped(by, "run").is_ok(), "by hand: {by}");
        }
        let said = events(&log, "unattended.refused");
        assert_eq!(said.len(), 9, "one event for each refusal, none for what is by hand");
        assert_eq!(said[0], json!({ "by": "rule:hm-1", "what": "run", "reason": "stopped" }));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_state_that_cannot_be_read_refuses_with_its_own_sentence_and_by_hand_work_never_reads_it() {
        let (t, log, d) = rig("unread");
        t.store.conn_for_tests().execute_batch("DROP TABLE host_guard;").unwrap();
        let e = t.refuse_stopped("rule:hm-1", "rule").unwrap_err();
        assert_eq!((e.code, e.message.as_str()), (ErrorCode::Forbidden, unread_text().as_str()));
        assert_ne!(unread_text(), stopped_text(), "not known to be stopped: another sentence");
        assert!(!unread_text().contains(&stopped_text()) && unread_text().starts_with("Host "));
        assert_eq!(events(&log, "automatic.read_failed").len(), 1);
        assert!(events(&log, "unattended.refused").is_empty(), "it is not a stop refusal");
        // the Desktop's own work and a Plan's step never touch the row
        assert!(t.refuse_stopped("desktop", "run").is_ok() && t.refuse_stopped("plan:pl-1", "run").is_ok());
        assert!(t.refuse_unattended("desktop", "run").is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The stop comes before the fence's early return: an owner who allowed unfenced runs, and a machine that fences, still stop.
    #[test]
    fn the_stop_holds_where_the_fence_would_have_allowed_the_start() {
        let (t, _log, d) = rig("fence");
        crate::host::runtime::claude::sandbox::allow_unfenced_for_tests(&d);
        assert!(t.refuse_unattended("rule:hm-1", "run").is_ok(), "allowed unfenced and running: the fence lets it through");
        t.store.set_stopped_for_tests(true);
        assert_eq!(t.refuse_unattended("rule:hm-1", "run").unwrap_err().message, stopped_text());
        assert_eq!(t.refuse_unattended("bot", "ask").unwrap_err().message, stopped_text());
        assert!(t.refuse_unattended("desktop", "run").is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC8 (e), AC10: a gate approved by a phone while stopped stays pending; its rejection and the Desktop's approval work.
    #[test]
    fn while_stopped_a_phone_cannot_approve_a_gate_and_every_rejection_and_the_desktop_can() {
        let (t, _log, d) = rig("gate");
        crate::host::runtime::claude::sandbox::allow_unfenced_for_tests(&d);
        let root = t.store.task_create(&NewTask { title: "root".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap();
        let gates: Vec<Gate> = (1..=4).map(|i| t.store.gate_ensure_stage(&root.id, &format!("wr-{i}"), "s1", "Review", None).unwrap().0).collect();
        let ask = |g: &Gate, approve: bool| GateDecide { id: g.id.clone(), approve, ..Default::default() };
        let state = |g: &Gate| t.store.gate_get(&g.id).unwrap().unwrap().state;
        t.store.set_stopped_for_tests(true);
        let e = t.gate_decide_by(&ask(&gates[0], true), "phone:Pixel").unwrap_err();
        assert_eq!((e.code, e.message), (ErrorCode::Forbidden, stopped_text()));
        assert_eq!(state(&gates[0]), GateState::Pending);
        assert_eq!(t.gate_decide_by(&ask(&gates[1], false), "phone:Pixel").unwrap().state, GateState::Rejected);
        assert_eq!(t.gate_decide(&ask(&gates[2], true), CLIENT_DESKTOP).unwrap().state, GateState::Approved);
        assert_eq!(t.gate_decide(&ask(&gates[3], false), CLIENT_DESKTOP).unwrap().state, GateState::Rejected);
        t.store.set_stopped_for_tests(false);
        assert_eq!(t.gate_decide_by(&ask(&gates[0], true), "phone:Pixel").unwrap().state, GateState::Approved);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC8 (g, as far as R1a-1 goes), AC10: a start by a blocked `by` while stopped makes no Task and no run; the Desktop's start works.
    #[test]
    fn while_stopped_a_run_started_by_a_blocked_decider_makes_no_task_and_no_run_and_the_desktops_start_works() {
        let (t, _log, d) = rig("start");
        crate::host::runtime::claude::sandbox::allow_unfenced_for_tests(&d);
        t.role_save(&Role { id: "qa".into(), name: "QA".into(), instruction: "You test.".into(), ..Default::default() }).unwrap();
        let step = WorkflowStep { retry: None, id: "a".into(), role: "qa".into(), task: "[{\"event\":\"started\"},{\"event\":\"hang\"}]".into() };
        let stage = Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "S1".into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, steps: vec![step], fix_loop: None, gate: String::new(), push: false };
        t.workflow_save(&Workflow { id: "wf-fix".into(), name: "Fix".into(), description: String::new(), stages: vec![stage], builtin: None }).unwrap();
        let start = WfRunStart { workflow: "wf-fix".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() };
        t.store.set_stopped_for_tests(true);
        for by in ["rule:hm-1", "extension:x", "phone:ph-1", "discord"] {
            let e = t.wfrun_start_by(&start, &Decider::by(by.to_string())).unwrap_err();
            assert_eq!((e.code, e.message.clone()), (ErrorCode::Forbidden, stopped_text()), "{by}");
        }
        assert!(t.store.task_list(None, 50, None).unwrap().is_empty(), "no Task");
        assert!(t.wfrun_list(&WfRunList::default()).unwrap().is_empty(), "no run");
        let run = t.wfrun_start(&start, CLIENT_DESKTOP).expect("what the owner presses at the computer runs");
        assert_eq!(run.decided_by, "desktop");
        t.wfrun_cancel(&run.id).unwrap();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A run in the store with no stages, by `by`, made while the host runs (the sweep needs the row only).
    fn run_of(t: &Tasks, d: &Path, by: &str) -> WorkflowRun {
        let root = t.store.task_create(&NewTask { title: "r".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap();
        t.store.wfrun_create(&crate::host::store::NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &root.id, ticket: "", decided_by: by, origin: None, settings: "", stages: &[] }, &Signer::test()).unwrap()
    }

    fn wait_sweep(t: &Tasks) -> AutomaticState {
        let end = Instant::now() + Duration::from_secs(30);
        loop {
            let s = t.automatic_get().unwrap();
            if !s.sweeping {
                return s;
            }
            assert!(Instant::now() < end, "the sweep did not end");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn the_two_sentences_are_told_apart_by_their_text_and_nothing_else_is_a_stop_cause() {
        assert_eq!(stop_cause(&stopped_text()), Some(StopCause::Stopped));
        assert_eq!(stop_cause(&unread_text()), Some(StopCause::Unread));
        assert_ne!(stopped_text(), unread_text());
        for other in ["", "database: x", "the host is stopped", "Host đang dừng"] {
            assert_eq!(stop_cause(other), None, "{other:?}");
            assert!(!is_stop_text(other));
        }
        assert!(is_stop_text(&stopped_text()) && is_stop_text(&unread_text()));
    }

    #[test]
    fn the_channel_is_a_word_and_the_cancel_by_is_the_channel_never_a_name() {
        for (who, word) in [(Stopper::Cli, "cli"), (Stopper::Desktop, "desktop")] {
            assert_eq!((who.by(), who.channel(), who.decider_id()), (word.to_string(), word, None));
        }
    }

    /// AC30 (state): the state read says what the host is, and `fenced` is the host's own reading.
    #[test]
    fn the_state_says_running_by_default_stopped_with_its_channel_and_whether_the_host_fences() {
        let (t, _log, d) = rig("state");
        let s = t.automatic_get().unwrap();
        assert_eq!((s.stopped, s.since, s.channel, s.ended, s.failed, s.sweeping, s.paused_linked), (false, None, None, 0, 0, false, 0));
        assert_eq!(s.fenced, crate::host::runtime::claude::sandbox::fences(&crate::host::runtime::claude::sandbox::run_state(&d)));
        let s = t.automatic_stop_and_wait(&Stopper::Desktop).unwrap();
        assert_eq!((s.state.stopped, s.state.channel.as_deref(), s.ending), (true, Some("desktop"), 0));
        assert!(s.state.since.is_some());
        let json = serde_json::to_value(&s).unwrap();
        assert_eq!(json["state"]["stopped"], true);
        assert!(json["state"].get("pausedLinked").is_some() && json.get("ending").is_some(), "camelCase on the wire");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// M2, m2: the server's variant answers after the state is written, sweeps on a thread counted in `sweeping`, and the counts are final once it
    /// is false.
    #[test]
    fn the_spawned_stop_answers_with_the_state_and_how_many_are_ending_and_the_counts_are_final_when_sweeping_ends() {
        let (t, log, d) = rig("spawned");
        for by in ["rule:a", "rule:b", "phone:c"] {
            run_of(&t, &d, by);
        }
        let out = t.automatic_stop_spawned(Stopper::Cli).unwrap();
        assert!(out.state.stopped && out.ending == 3);
        let done = wait_sweep(&t);
        assert_eq!((done.ended, done.failed, done.sweeping), (3, 0, false));
        assert_eq!(events(&log, "automatic.stopped"), [json!({ "channel": "cli", "first": true, "ended": 3, "failed": 0 })]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn sweeping_goes_back_to_false_when_the_thread_that_holds_it_panics() {
        let (t, _log, d) = rig("sweeping");
        let held = t.clone();
        let handle = std::thread::spawn(move || {
            let _guard = Sweeping::begin(&held);
            assert!(held.automatic_get().unwrap().sweeping);
            panic!("a sweep thread that dies");
        });
        assert!(handle.join().is_err());
        assert!(!t.automatic_get().unwrap().sweeping, "the drop guard released the count");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The re-arm is the proven Desktop's; running stays running with no row; a refused one changes nothing.
    #[test]
    fn the_rearm_is_for_the_proven_desktop_only_and_changes_nothing_when_it_is_refused() {
        let (t, log, d) = rig("rearm-who");
        t.automatic_stop_and_wait(&Stopper::Cli).unwrap();
        for client in ["desktop-unproven", "hook", "x", ""] {
            assert_eq!(t.automatic_rearm(client).unwrap_err().code, ErrorCode::Forbidden, "{client:?}");
        }
        assert!(t.automatic_get().unwrap().stopped);
        let lifted = t.automatic_rearm("desktop").unwrap();
        assert!(!lifted.stopped && lifted.since.is_none() && lifted.ended == 0, "counts reset");
        assert_eq!(events(&log, "automatic.rearmed").len(), 1);
        t.automatic_rearm("desktop").unwrap();
        assert_eq!(events(&log, "automatic.rearmed").len(), 1, "idempotent: no second row");
        let rows = t.store.audit_rows().unwrap();
        assert_eq!(rows.iter().filter(|r| r.kind == "automatic.rearmed").count(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The re-arm's own sweep never stops a host that is running.
    #[test]
    fn a_re_arm_that_races_a_lift_cannot_stop_the_host() {
        let (t, _log, d) = rig("rearm-race");
        t.stop_and_wait(&Stopper::Desktop, false).unwrap();
        assert!(!t.automatic_get().unwrap().stopped, "write_state false leaves a running host running");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The pause reads one row and only for a run that is not by hand; a read that fails never pauses.
    #[test]
    fn the_pause_holds_a_run_that_is_not_by_hand_only_while_the_state_reads_stopped() {
        let (t, _log, d) = rig("pause");
        let (rule, hand) = (run_of(&t, &d, "rule:a"), run_of(&t, &d, "desktop"));
        assert!(!t.automatic_paused(&rule) && !t.automatic_paused(&hand));
        t.store.set_stopped_for_tests(true);
        assert!(t.automatic_paused(&rule) && !t.automatic_paused(&hand));
        t.store.fail_guard_for_tests(true);
        assert!(!t.automatic_paused(&rule), "a read error never strands a run");
        let _ = std::fs::remove_dir_all(&d);
    }

    // ---- AC34: the scan of the callers (the source of the crate, read as text) ----
    /// Every `.rs` file of the crate with its path under `src/`, but the files of tests.
    fn sources() -> Vec<(String, String)> {
        fn walk(dir: &Path, root: &Path, out: &mut Vec<(String, String)>) {
            for e in std::fs::read_dir(dir).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() {
                    walk(&p, root, out);
                    continue;
                }
                let name = p.file_name().unwrap().to_string_lossy().into_owned();
                if !name.ends_with(".rs") || name == "tests.rs" || name.ends_with("_tests.rs") {
                    continue;
                }
                let rel = p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
                out.push((rel, std::fs::read_to_string(&p).unwrap()));
            }
        }
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut out = vec![];
        walk(&root, &root, &mut out);
        out
    }

    /// The source with the inside of every comment, string and char literal blanked (line breaks kept), so a brace in one is not counted.
    fn masked(src: &str) -> String {
        let c: Vec<char> = src.chars().collect();
        let blank = |ch: char| if ch == '\n' { '\n' } else { ' ' };
        let (mut out, mut i) = (String::with_capacity(src.len()), 0);
        while i < c.len() {
            if c[i] == '/' && c.get(i + 1) == Some(&'/') {
                while i < c.len() && c[i] != '\n' {
                    out.push(' ');
                    i += 1;
                }
                continue;
            }
            if c[i] == 'r' && (i == 0 || !(c[i - 1].is_alphanumeric() || c[i - 1] == '_')) {
                let hashes = c[i + 1..].iter().take_while(|x| **x == '#').count();
                if c.get(i + 1 + hashes) == Some(&'"') {
                    // r#"..."#: to the closing quote followed by as many hashes
                    let close: Vec<char> = std::iter::once('"').chain(std::iter::repeat_n('#', hashes)).collect();
                    out.extend(std::iter::repeat_n(' ', hashes + 2));
                    i += hashes + 2;
                    while i < c.len() && !c[i..].starts_with(&close) {
                        out.push(blank(c[i]));
                        i += 1;
                    }
                    let end = (i + close.len()).min(c.len());
                    out.extend(std::iter::repeat_n(' ', end - i));
                    i = end;
                    continue;
                }
            }
            if c[i] == '"' {
                out.push(' ');
                i += 1;
                while i < c.len() && c[i] != '"' {
                    if c[i] == '\\' {
                        out.push(' ');
                        i += 1;
                    }
                    if i < c.len() {
                        out.push(blank(c[i]));
                        i += 1;
                    }
                }
                if i < c.len() {
                    out.push(' ');
                    i += 1;
                }
                continue;
            }
            if c[i] == '\'' {
                // a char literal ('x' or an escape); a lifetime is left as it is
                let end = if c.get(i + 1) == Some(&'\\') { c[i + 2..].iter().take(12).position(|x| *x == '\'').map(|p| i + 3 + p) } else if c.get(i + 2) == Some(&'\'') { Some(i + 3) } else { None };
                if let Some(end) = end {
                    out.extend(std::iter::repeat_n(' ', end - i));
                    i = end;
                    continue;
                }
            }
            out.push(c[i]);
            i += 1;
        }
        out
    }

    /// The text of a file without its test items: every item under `#[cfg(test)]` is removed (a `mod tests { ... }` by brace count, a `mod x;`
    /// or a `use` by its `;`), never the rest of the file at the first one (that would drop real code), and without comment lines.
    fn without_tests(src: &str) -> String {
        let lines: Vec<&str> = src.lines().collect();
        let mask = masked(src);
        let code: Vec<&str> = mask.lines().collect();
        let (mut out, mut i) = (String::new(), 0);
        while i < lines.len() {
            if lines[i].trim_start().starts_with("#[cfg(test)]") || lines[i].trim_start().starts_with("#[cfg(all(test") {
                let mut j = i + 1;
                while j < lines.len() && (lines[j].trim_start().starts_with("#[") || lines[j].trim_start().starts_with("//")) {
                    j += 1;
                }
                let (mut depth, mut opened) = (0i32, false);
                while j < lines.len() {
                    let mut ended = false;
                    for ch in code[j].chars() {
                        match ch {
                            '{' => (depth, opened) = (depth + 1, true),
                            '}' => depth -= 1,
                            ';' if !opened => ended = true,
                            _ => {}
                        }
                    }
                    j += 1;
                    if ended || (opened && depth <= 0) {
                        break;
                    }
                }
                i = j;
                continue;
            }
            if !lines[i].trim_start().starts_with("//") {
                out.push_str(lines[i]);
                out.push('\n');
            }
            i += 1;
        }
        out
    }

    fn prod_sources() -> Vec<(String, String)> {
        sources()
            .into_iter()
            .map(|(p, s)| {
                let cut = without_tests(&s);
                assert!(!cut.contains("#[test]") && !cut.contains("mod tests"), "{p}: a test is left after the cut");
                (p, cut)
            })
            .collect()
    }

    /// The files that hold `pat` as a call (a definition `fn name(` is not one) and how often.
    fn calls(files: &[(String, String)], name: &str) -> Vec<(String, usize)> {
        let pat = format!("{name}(");
        files
            .iter()
            .filter_map(|(p, s)| {
                let n = s.matches(&pat).count() - s.matches(&format!("fn {pat}")).count();
                (n > 0).then(|| (p.clone(), n))
            })
            .collect()
    }


    /// V2-4 (AC139 a, S8): the files of the host as they are pinned for the string `"workflows"` (JSON keys and a folder name in a list), by file and count.
    const WORKFLOWS_WORD: [(&str, usize); 6] = [("host/runtime/claude/sandbox.rs", 1), ("host/tasks/api.rs", 2), ("host/tasks/bot_more.rs", 1), ("host/tasks/phone.rs", 1), ("host/tasks/workflows.rs", 2), ("host_proto/msg.rs", 1)];

    /// What the scan finds wrong in `files` (production text of the host and its wire crate): a read of a repo's workflow folder in any spelling.
    fn repo_workflow_findings(files: &[(String, String)]) -> Vec<String> {
        let mut out = vec![];
        let word = ["\"work", "flows\""].concat();
        let mut counted: Vec<(String, usize)> = vec![];
        for (p, s) in files {
            for bad in [".claude/workflows".to_string(), ".claude\\workflows".to_string(), ".claude\\\\workflows".to_string(), format!(".join({word})"), format!("join(\".claude\").join({word}")] {
                if s.contains(&bad) {
                    out.push(format!("{p} holds {bad}"));
                }
            }
            let n = s.matches(&word).count();
            if n > 0 {
                counted.push((p.clone(), n));
            }
        }
        counted.sort();
        let want: Vec<(String, usize)> = WORKFLOWS_WORD.iter().map(|(p, n)| (p.to_string(), *n)).collect();
        if counted != want {
            out.push(format!("the string {word} is pinned by file and count: {counted:?} is not {want:?}"));
        }
        out
    }

    #[test]
    fn no_host_code_reads_a_repo_workflow_by_any_spelling() {
        let files: Vec<(String, String)> = prod_sources().into_iter().filter(|(p, _)| p.starts_with("host")).collect();
        assert!(files.len() > 60 && files.iter().any(|(p, _)| p == "host/tasks/engine.rs") && files.iter().any(|(p, _)| p == "host_proto/workflow.rs"), "the scan found the files of the host and its wire crate");
        assert_eq!(repo_workflow_findings(&files), Vec::<String>::new());
        // the scan fails on a fake offending line of each kind (no file is edited)
        let join = ["\"work", "flows\""].concat();
        for (what, line) in [
            ("the folder in one string", "let p = repo.join(\".claude/workflows\");".to_string()),
            ("the folder as two parts", format!("let p = repo.join(\".claude\").join({join});")),
            ("a join of the name", format!("let p = base.join({join});")),
            ("a Windows spelling", "let p = \"x\\\\.claude\\\\workflows\\\\a.js\";".to_string()),
            ("a new use of the word", format!("let k = {join};")),
        ] {
            let mut fake = files.clone();
            fake.push(("host/tasks/fake.rs".to_string(), line.clone()));
            assert!(!repo_workflow_findings(&fake).is_empty(), "{what}: {line}");
        }
    }

    /// The text of function `name` in a production source: from its line to the closing brace at the same indent.
    fn body_of(files: &[(String, String)], file: &str, name: &str) -> String {
        let src = &files.iter().find(|(p, _)| p == file).unwrap_or_else(|| panic!("{file} was not found")).1;
        let lines: Vec<&str> = src.lines().collect();
        let from = lines.iter().position(|l| l.contains(&format!("fn {name}("))).unwrap_or_else(|| panic!("no fn {name} in {file}"));
        let indent = lines[from].len() - lines[from].trim_start().len();
        let close = format!("{}}}", " ".repeat(indent));
        let to = (from + 1..lines.len()).find(|j| lines[*j] == close).unwrap_or_else(|| panic!("fn {name} does not end"));
        lines[from..=to].join("\n")
    }

    /// The files that hold `pat` as the text of the host's own `Decider` (an `ItemDecider` is another type) and how often, in production code.
    fn decider_uses(files: &[(String, String)], pat: &str) -> Vec<(String, usize)> {
        files
            .iter()
            .filter_map(|(p, s)| {
                let n = s.match_indices(pat).filter(|(i, _)| !s[..*i].ends_with("Item")).count();
                (n > 0).then(|| (p.clone(), n))
            })
            .collect()
    }

    /// V2-3 (IKE-339, 16.6, AC99): the Đội and the departments make no `Decider`, so no path of theirs starts work in a name that is not the proven
    /// Desktop's. The places that make one are pinned (a new one fails here until it is added on purpose); none is in a file of the feature (the arms of
    /// the server are scanned in `agent_defs_tests.rs`). The 4 of `store.rs` are the struct, its impl and its two constructors.
    #[test]
    fn no_file_of_the_teams_makes_a_decider_and_the_places_that_do_are_pinned() {
        let files = prod_sources();
        let by = decider_uses(&files, "Decider::by(");
        let literal = decider_uses(&files, "Decider {");
        for list in [&by, &literal] {
            assert!(list.iter().all(|(p, _)| p != "host/tasks/teams.rs" && p != "host/store/teams.rs"), "the feature makes a Decider: {list:?}");
        }
        let mut by: Vec<(&str, usize)> = by.iter().map(|(p, n)| (p.as_str(), *n)).collect();
        let mut literal: Vec<(&str, usize)> = literal.iter().map(|(p, n)| (p.as_str(), *n)).collect();
        by.sort();
        literal.sort();
        assert_eq!((by, literal), (PIN_BY.to_vec(), PIN_LITERAL.to_vec()));
    }

    const PIN_BY: [(&str, usize); 5] = [("host/tasks/column_rules.rs", 1), ("host/tasks/engine.rs", 2), ("host/tasks/monitors.rs", 1), ("host/tasks/orchestrator.rs", 1), ("host/tasks/reactions.rs", 2)];
    const PIN_LITERAL: [(&str, usize); 4] = [("host/store.rs", 4), ("host/tasks/api.rs", 1), ("host/tasks/engine.rs", 1), ("host/tasks/phone_ops.rs", 1)];

    /// V1-7 (AC34): every start that is not by hand is on a path that asks the stop check, and a new caller fails here until it is added on
    /// purpose (V1-8 and V3 will). The files of the table of docs/v1-7-kill-switch-spec.md 2.4.
    #[test]
    fn the_callers_that_start_work_are_the_files_of_the_table_and_each_one_that_is_not_by_hand_asks_the_stop_check() {
        let files: Vec<(String, String)> = prod_sources().into_iter().filter(|(p, _)| p.starts_with("host/") && p != "host/runtime/mod.rs").collect();
        assert!(files.iter().any(|(p, s)| p == "host/tasks/switch.rs" && s.contains("fn refuse_stopped")), "the cut kept the real code");
        // every caller of a start, by file and how many times: a new caller (V1-8, V3), in a listed file or not, fails here until it is added on
        // purpose together with the stop check on its path. `host/runtime/mod.rs` is left out: its one `.start(` is the registry handing a
        // started run to its adapter, below the check (`registry.start(` in tasks.rs is the caller that counts).
        let at = |list: &[(&str, usize)]| list.iter().map(|(p, n)| (p.to_string(), *n)).collect::<Vec<_>>();
        let pinned: [(&str, Vec<(String, usize)>); 18] = [
            ("wfrun_start_by", at(&[("host/tasks/api.rs", 1), ("host/tasks/engine.rs", 1), ("host/tasks/phone_ops.rs", 1)])),
            ("wfrun_start_with", at(&[("host/tasks/engine.rs", 1), ("host/tasks/reactions.rs", 1)])),
            // V2-1 (AC36): the monitor rule's start calls `wfrun_start_in` itself, to pass the content it was approved on
            ("wfrun_start_in", at(&[("host/tasks/column_rules.rs", 1), ("host/tasks/engine.rs", 2), ("host/tasks/monitors.rs", 1)])),
            ("wfrun_start_item", at(&[("host/server.rs", 1)])),
            // V3-4: a Plan's step calls the body itself, for the typed hold
            ("start_run", at(&[("host/tasks.rs", 1), ("host/tasks/orchestrator.rs", 1), ("host/tasks/subtask.rs", 1)])),
            // V5-7: `start_run`'s own body, and a step of a run, which says its retry: the stop is read again by the write that makes one
            ("start_step", at(&[("host/tasks.rs", 1), ("host/tasks/engine.rs", 1)])),
            (".start", at(&[("host/tasks.rs", 1)])),
            // V3-4: the body of a start of a runtime, and the one way to a stored request. A request at its turn starts through the body too, and
            // the stop is read again by the write that takes it (below)
            ("start_run_for", at(&[("host/tasks.rs", 2), ("host/tasks/places.rs", 1)])),
            ("start_or_wait", at(&[("host/server.rs", 1)])),
            ("request_make", at(&[("host/tasks.rs", 1)])),
            ("waiting_add", at(&[("host/tasks/places.rs", 1)])),
            ("registry.start", at(&[("host/tasks.rs", 1)])),
            ("claude_reply", at(&[("host/tasks/phone.rs", 1)])),
            // V2-2 (AC55): a run of a Role with a definition is judged in one funnel, whatever starts it: the read of the start, the check against the
            // ceiling, the check of the request, and the one place a run's request is made
            ("run_ctx", at(&[("host/tasks/engine.rs", 3)])),
            ("agents_check", at(&[("host/tasks/engine.rs", 1)])),
            ("ceiling::within", at(&[("host/tasks/engine.rs", 3), ("host/tasks/subtask.rs", 1)])),
            ("RunRequest::new", at(&[("host/tasks.rs", 1)])),
            ("start_terminal", at(&[("host/tasks.rs", 1)])),
        ];
        for (name, want) in pinned {
            let mut got = calls(&files, name);
            got.sort();
            assert_eq!(got, want, "the callers of {name}( changed: update this list and the table of 2.4 on purpose, with the stop check on the new path");
        }
        // V2-2 (AC46, AC76): where a run's request is made, where its Execution gets its pair and where its row is inserted, counted as text (a
        // `(` is not part of these): a new way to start a step, to make an Execution or to insert a run cannot skip the check unseen
        for (pat, want) in [
            ("Purpose::Step", at(&[("host/tasks.rs", 1), ("host/tasks/engine.rs", 1), ("host/tasks/subtask.rs", 1)])),
            ("INSERT INTO wf_runs", at(&[("host/store.rs", 1)])),
            // the list of the runs the engine drives: a run enters it where it starts and where it resumes, and nowhere else
            ("wf_runs.lock().unwrap().insert(", at(&[("host/tasks/engine.rs", 2)])),
            ("wfrun_create_linked(", at(&[("host/store.rs", 2)])),
            // V2-4: the engine makes a run through `wfrun_create_in`, which `wfrun_create_linked` wraps (the use is read again inside its transaction)
            ("wfrun_create_in(", at(&[("host/store.rs", 2), ("host/tasks/engine.rs", 1)])),
            ("execution_create_as(", at(&[("host/store.rs", 2), ("host/tasks.rs", 1)])),
            ("INSERT INTO run_requests", at(&[("host/store/places.rs", 1)])),
        ] {
            let mut got: Vec<(String, usize)> = files.iter().map(|(p, s)| (p.clone(), s.matches(pat).count())).filter(|(_, n)| *n > 0).collect();
            got.sort();
            assert_eq!(got, want, "the sites of {pat} changed: update this list on purpose, with the check on the new path");
        }
        // V2-2 (AC46): the phone's reply is no run of a Role: it reads no definition and starts nothing through the funnel, so a paused agent leaves it as it was
        let reply = format!("{}{}", body_of(&files, "host/tasks/phone.rs", "claude_reply"), body_of(&files, "host/tasks/phone.rs", "claude_once"));
        for word in ["agent", "start_read", "run_ctx", "start_run", "ceiling"] {
            assert!(!reply.contains(word), "the phone's reply names {word}");
        }
        // V3-4 (AC130): the write that takes a request reads the stop before it takes the row, in the transaction that makes the run
        let create = body_of(&files, "host/store.rs", "execution_create_as");
        assert!(create.find("take_in(").unwrap() < create.find("INSERT INTO executions").unwrap());
        let take = body_of(&files, "host/store/places.rs", "take_in");
        assert!(take.find("stopped(").unwrap() < take.find("DELETE FROM run_requests").unwrap());
        // the check: its callers and where they are
        let total: usize = calls(&files, "refuse_stopped").iter().map(|(_, n)| n).sum();
        assert_eq!(total, 7, "refuse_stopped( has seven callers: {:?}", calls(&files, "refuse_stopped"));
        for (file, name) in [("host/tasks.rs", "refuse_unattended"), ("host/tasks/monitors.rs", "rule_start"), ("host/tasks/column_rules.rs", "column_rule_decide"), ("host/tasks/reactions.rs", "reaction_run"), ("host/tasks/reactions.rs", "ops_for"), ("host/tasks/phone_ops.rs", "phone_decide_request"), ("host/tasks/engine.rs", "wfrun_resume")] {
            assert!(body_of(&files, file, name).contains("refuse_stopped("), "fn {name} asks the stop check");
        }
        // V1-8: a column rule's link of a run to a Việc is made in one file and read in one function, and a start that names a Việc is still refused
        // for every caller but the Desktop (`wfrun_start_item`) and the rule's trigger (R2)
        let text = |p: &str| files.iter().find(|(f, _)| f == p).unwrap_or_else(|| panic!("{p} was not found")).1.clone();
        let made: Vec<&str> = files.iter().filter(|(_, s)| s.contains("StartLink::Rule(&")).map(|(p, _)| p.as_str()).collect();
        assert_eq!(made, ["host/tasks/column_rules.rs"], "the rule's link is made in one place");
        let desktop: Vec<&str> = files.iter().filter(|(_, s)| s.contains("StartLink::Desktop(by)")).map(|(p, _)| p.as_str()).collect();
        assert_eq!(desktop, ["host/tasks/engine.rs"], "the Desktop's link is made in one place");
        assert!(body_of(&files, "host/tasks/engine.rs", "wfrun_start_in").contains("(Some(_), None, None) => return Err(StartError::from(err(ErrorCode::Forbidden"), "an id with no link is refused");
        assert!(text("host/tasks/column_rules.rs").contains("fn column_rule_fire"), "the cut kept the trigger");
        // Sec-3: the `stopped` stamp of an event is put on in one place, `reaction`; no caller writes the key itself
        assert!(body_of(&files, "host/tasks/reactions.rs", "reaction").contains("self.stamped("), "reaction stamps");
        for file in ["host/tasks/engine.rs", "host/tasks/push.rs"] {
            let text = &files.iter().find(|(p, _)| p == file).unwrap().1;
            assert!(!text.contains("\"stopped\":") && !text.contains("[\"stopped\"]"), "{file} stamps its own events");
        }
        // the pause: a run that is not by hand waits at its stage boundary while stopped, after the lost branch so a crashed run is still lost
        assert!(body_of(&files, "host/tasks/switch.rs", "automatic_paused").contains("by_hand("));
        let pass = body_of(&files, "host/tasks/engine.rs", "engine_pass");
        assert!(pass.find("lose_run(").unwrap() < pass.find("automatic_paused(").unwrap(), "the pause sits after the lost branch");
        // the first thing the fence's check does, before its early return
        let unattended = body_of(&files, "host/tasks.rs", "refuse_unattended");
        let first = unattended.lines().skip(1).map(str::trim).find(|l| !l.is_empty()).unwrap();
        assert_eq!(first, "self.refuse_stopped(by, what)?;");
        // by hand never reads the store: the by-hand test comes before the read
        let check = body_of(&files, "host/tasks/switch.rs", "refuse_stopped");
        assert!(check.find("by_hand(").unwrap() < check.find("guard_stopped(").unwrap());
        // the phone's late refusal and the stores' own
        assert_eq!(calls(&files, "api_request_approve_unless_stopped"), [("host/tasks/phone_ops.rs".to_string(), 1)]);
        for (name, file) in [("wfrun_create_in", "host/store.rs"), ("gate_decide", "host/store.rs"), ("gate_decide_push", "host/store.rs")] {
            assert!(body_of(&files, file, name).contains("switch::refuse_in("), "fn {name} refuses a blocked by inside its transaction");
        }
        assert!(body_of(&files, "host/store/switch.rs", "refuse_in").contains("by_hand("));
        assert!(body_of(&files, "host/store/switch.rs", "api_request_approve_unless_stopped").contains("by_hand("));
        // the one call of the bot's chat sits after the fence's and stop's check, in the same closure
        let world = body_of(&files, "host/tasks/phone.rs", "phone_world_real");
        assert_eq!(world.matches("claude_reply(").count(), 1);
        assert!(world.find("refuse_unattended(").unwrap() < world.find("claude_reply(").unwrap());
    }

    // ---- V1-8: the fence look voids column rules too (docs/v1-8-column-rules-spec.md 12.7, AC7). Every test sets the machine's reading through the
    // seam of `sandbox::reading_for_tests` for its own data folder, so none depends on what the machine really can do: same on the three CI legs. ----

    use crate::host::runtime::claude::sandbox::reading_for_tests;
    use crate::host::store::RuleSaved;

    const CAN: Option<Option<&'static str>> = Some(None);
    const CANNOT: Option<Option<&'static str>> = Some(Some("windows"));

    fn approved_rule(t: &Tasks, repo: &str, status: &str) -> String {
        let RuleSaved::Saved(r) = t.store.column_rule_save(None, repo, status, "{}", 50).unwrap() else { panic!("not saved") };
        t.store.column_rule_approve(&r.id, "hash", "content", "fp", &Signer::test()).unwrap().unwrap();
        r.id
    }

    fn sandbox_off(t: &Tasks, off: bool) {
        t.sandbox_set(&crate::host_proto::msg::SandboxSet { off, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None }, CLIENT_DESKTOP).unwrap();
    }

    fn rows_of(t: &Tasks, kind: &str) -> Vec<crate::host::audit::Row> {
        t.store.audit_rows().unwrap().into_iter().filter(|r| r.kind == kind).collect()
    }

    /// AC7: the fence from off to on through `sandbox.set` voids an approved column rule at once, with one stop row and one event; the void is stored,
    /// survives the sandbox going off, a save and a restart, and only the approval lifts it.
    #[test]
    fn sandbox_set_taking_the_fence_from_off_to_on_voids_an_approved_column_rule_and_only_an_approval_lifts_it() {
        let (t, log, d) = rig("rule-void");
        reading_for_tests(&d, CAN, true);
        let id = approved_rule(&t, "/r", "doing");
        let waiting = match t.store.column_rule_save(None, "/r", "review", "{}", 50).unwrap() {
            RuleSaved::Saved(r) => r.id,
            other => panic!("{other:?}"),
        };
        assert!(t.fence_look("start").is_empty());
        sandbox_off(&t, true);
        assert!(t.store.column_rule_get(&id).unwrap().unwrap().rule_hash.is_some(), "fenced to unfenced voids nothing");
        sandbox_off(&t, false);
        let r = t.store.column_rule_get(&id).unwrap().unwrap();
        assert_eq!((r.rule_hash, r.rule_content, r.fence_void.is_some()), (None, None, true));
        assert_eq!(t.store.column_rule_get(&waiting).unwrap().unwrap().fence_void, None, "a rule never approved stays waiting");
        let rows = rows_of(&t, "column_rule.voided");
        assert_eq!(rows.len(), 1, "one row");
        assert_eq!((rows[0].actor.as_str(), rows[0].target_id.as_str(), rows[0].outcome.as_deref()), ("host", id.as_str(), Some("fence")));
        assert_eq!(events(&log, "column_rule.void"), [json!({ "rule": id, "reason": "fence" })], "one event, no path, no name");
        // a second look at the same transition, a sandbox off and on again: no second row
        t.fence_look("pass");
        t.fence_look("rule");
        sandbox_off(&t, true);
        sandbox_off(&t, false);
        assert_eq!((rows_of(&t, "column_rule.voided").len(), events(&log, "column_rule.void").len()), (1, 1));
        // a save, and a restart: still void
        let RuleSaved::Saved(saved) = t.store.column_rule_save(Some(&id), "/r", "doing", "{\"x\":1}", 50).unwrap() else { panic!("not saved") };
        assert_eq!((saved.rule_hash, saved.fence_void.is_some()), (None, true));
        crate::host::tasks::engine_tests::host_ended(&t);
        drop(t);
        let again = Tasks::new(Store::open(&d).unwrap(), EventLog::open(&d.join("events"), 1).unwrap(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        let r = again.store.column_rule_get(&id).unwrap().unwrap();
        assert_eq!((r.rule_hash, r.fence_void.is_some()), (None, true), "the void is in the store");
        again.store.column_rule_approve(&id, "hash2", "content2", "fp", &Signer::test()).unwrap().unwrap();
        let r = again.store.column_rule_get(&id).unwrap().unwrap();
        assert_eq!((r.rule_hash.as_deref(), r.fence_void), (Some("hash2"), None), "the approval lifts it");
        reading_for_tests(&d, None, false);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC7: the look hands back the rule ids with the monitor ids, and the first look after the update voids nothing, a transient failed probe too.
    #[test]
    fn the_look_returns_the_voided_rules_with_the_monitors_and_the_first_look_voids_nothing() {
        let (t, _log, d) = rig("rule-void-look");
        reading_for_tests(&d, CAN, true);
        let id = approved_rule(&t, "/r", "doing");
        t.store.conn_for_tests().execute("INSERT INTO host_monitors (id, body, created_at) VALUES ('hm-1', '{\"ruleHash\":\"h\",\"ruleContent\":\"c\"}', 'x')", []).unwrap();
        assert_eq!(t.store.fence_get().unwrap(), "none");
        assert!(t.fence_look("start").is_empty(), "the first look only records");
        assert_eq!(t.store.fence_get().unwrap(), "fenced");
        assert!(t.fence_look("pass").is_empty() && t.fence_look("rule").is_empty());
        assert!(t.store.column_rule_get(&id).unwrap().unwrap().rule_hash.is_some() && rows_of(&t, "column_rule.voided").is_empty());
        // fenced, not fenced (two distinct probes), fenced again: the void, at the third look
        reading_for_tests(&d, CANNOT, true);
        assert!(t.fence_look("pass").is_empty(), "one probe is not enough");
        reading_for_tests(&d, CANNOT, true);
        assert!(t.fence_look("pass").is_empty());
        assert_eq!(t.store.fence_get().unwrap(), "unfenced");
        reading_for_tests(&d, CAN, true);
        assert_eq!(t.fence_look("pass"), vec!["hm-1".to_string(), id.clone()], "the monitors first, then the column rules");
        assert_eq!((rows_of(&t, "monitor.rule_voided").len(), rows_of(&t, "column_rule.voided").len()), (1, 1));
        reading_for_tests(&d, None, false);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC15: the language can change between the refusal and the look at it.
    #[test]
    fn a_stop_is_known_in_whichever_language_it_was_said() {
        use crate::lang::as_if;
        for said in ["vi", "en"] {
            let (stopped, unread) = as_if(said, || (stopped_text(), unread_text()));
            for now in ["vi", "en"] {
                as_if(now, || {
                    assert_eq!(stop_cause(&stopped), Some(StopCause::Stopped), "said {said}, looked at in {now}");
                    assert_eq!(stop_cause(&unread), Some(StopCause::Unread), "said {said}, looked at in {now}");
                    assert_eq!(super::super::from_store(stopped.clone()).code, ErrorCode::Forbidden, "said {said}, looked at in {now}");
                    assert_eq!(super::super::from_store(unread.clone()).code, ErrorCode::InvalidArgs, "as before");
                });
            }
        }
    }
}
