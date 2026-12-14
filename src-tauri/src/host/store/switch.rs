//! The kill switch's part of the store (IKE-318, docs/v1-7-kill-switch-spec.md 12.2 and 12.4): the one row `host_guard` that says whether the
//! host is stopped, read inside the transactions that make a start (a run, a gate's approval, a phone's approval of a request), so a stop that
//! lands after a caller's early check still refuses the write. Only `by` that are not by hand (`sandbox::by_hand`) are refused.
//!
//! A row that cannot be read refuses (fail closed): the error is the store's own `database: ...` text.
use super::*;
use crate::host::runtime::claude::sandbox::by_hand;

/// What `api_request_approve_unless_stopped` did.
#[derive(Debug, PartialEq)]
pub(in crate::host) enum Approved {
    /// The request was `pending` and is `approved` now.
    Moved,
    /// It was not `pending`: decided already, or not there.
    Decided,
    /// The host is stopped and `by` is not by hand: nothing changed.
    Stopped,
}

/// Whether the host is stopped, in the caller's connection or transaction.
fn stopped_in(c: &Connection) -> Result<bool, String> {
    c.query_row("SELECT stopped_at IS NOT NULL FROM host_guard WHERE id = 1", [], |r| r.get(0)).map_err(db_err)
}

/// Refuses a start by `by` while the host is stopped, in the caller's connection or transaction: the stop's words, which `from_store` makes a
/// `Forbidden`. By-hand work never reads the row.
pub(super) fn refuse_in(c: &Connection, by: &str) -> Result<(), String> {
    if !by_hand(by) && stopped_in(c)? {
        return Err(crate::host::tasks::stopped_text());
    }
    Ok(())
}

/// The word a run the stop ended carries in `wf_runs.end_reason` and in the `outcome` of its audit row.
pub(in crate::host) const STOP_REASON: &str = "stop";

/// Runs of the SWEEP predicate (PM P2b): going, not by hand (`by_hand`, as SQL: exact and case-sensitive, `substr` and not `LIKE`) and whose root
/// Task is not linked to a Việc. `w` is the run. The pause, the step start check and the resume check block every run that is not by hand; only
/// the sweep and its counts leave the linked ones out, so a linked run waits at its stage boundary and is never ended.
const SWEEP_WHERE: &str = "w.state = 'running' AND w.decided_by <> 'desktop' AND substr(w.decided_by, 1, 5) <> 'plan:'
    AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = w.task_id AND t.work_item_id IS NOT NULL)";

/// What marks a run's end as the stop's: the channel word (the audit row's actor) and, for a phone, the device id.
#[derive(Clone, Copy, Debug)]
pub(in crate::host) struct StopMark<'a> {
    pub channel: &'a str,
    pub decider_id: Option<&'a str>,
}

/// What `wfrun_cancel_marked` did.
#[derive(Debug, PartialEq)]
pub(in crate::host) struct Cancelled {
    /// The run was ended by this call. False: it was not going, or (marked) it is no longer of the sweep's kind.
    pub ended: bool,
    /// The run was ended but its audit row could not be written (marked path only).
    pub audit_failed: bool,
}

/// The guard row as the owner reads it.
#[derive(Clone, Debug, Default, PartialEq)]
pub(in crate::host) struct Guard {
    pub stopped: bool,
    pub since: Option<String>,
    /// `cli`, `desktop` or `phone:<device id>`.
    pub by: Option<String>,
    pub ended: u32,
    pub failed: u32,
}

impl Guard {
    /// `cli`, `desktop` or `phone`: never the device id.
    pub(in crate::host) fn channel(&self) -> Option<String> {
        self.by.as_deref().map(|b| b.split(':').next().unwrap_or(b).to_string())
    }
}

/// What `automatic_stop` wrote and read, in one transaction.
#[derive(Debug)]
pub(in crate::host) struct StopWrite {
    /// This call made the state: it was running.
    pub first: bool,
    /// The runs to end, oldest first (the SWEEP predicate).
    pub runs: Vec<String>,
    /// The state was written but its audit row was not.
    pub audit_failed: bool,
}

/// What `automatic_rearm` did.
#[derive(Debug, PartialEq)]
pub(in crate::host) enum Rearmed {
    /// It was running already: nothing written.
    Running,
    /// Done: the host is running, and the row is written.
    Lifted,
    /// This many runs the sweep leaves are still going: the host stays stopped.
    Left(u32),
}

fn guard_in(c: &Connection) -> Result<Guard, String> {
    c.query_row("SELECT stopped_at, stopped_by, stopped_ended, stopped_failed FROM host_guard WHERE id = 1", [], |r| {
        let at: Option<String> = r.get(0)?;
        Ok(Guard { stopped: at.is_some(), since: at, by: r.get(1)?, ended: r.get::<_, i64>(2)?.max(0) as u32, failed: r.get::<_, i64>(3)?.max(0) as u32 })
    })
    .map_err(db_err)
}

/// The ids of the runs the sweep ends, oldest first. Only ids are read, so a row that does not parse is still listed.
fn sweep_ids_in(c: &Connection) -> Result<Vec<String>, String> {
    let mut st = c.prepare(&format!("SELECT w.id FROM wf_runs w WHERE {SWEEP_WHERE} ORDER BY w.rowid")).map_err(db_err)?;
    let rows = st.query_map([], |r| r.get(0)).map_err(db_err)?;
    rows.collect::<Result<_, _>>().map_err(db_err)
}

/// How many runs the sweep would end, by SQL alone.
fn sweep_count_in(c: &Connection) -> Result<u32, String> {
    c.query_row(&format!("SELECT COUNT(*) FROM wf_runs w WHERE {SWEEP_WHERE}"), [], |r| r.get::<_, i64>(0)).map(|n| n.max(0) as u32).map_err(db_err)
}

impl Store {
    /// Whether the host is stopped. An error means it could not be read: the caller refuses (`Tasks::refuse_stopped`).
    pub(in crate::host) fn guard_stopped(&self) -> Result<bool, String> {
        #[cfg(test)]
        if self.guard_fails.load(std::sync::atomic::Ordering::SeqCst) {
            return Err("database: the guard row was made unreadable".into());
        }
        stopped_in(&self.conn.lock().unwrap())
    }

    /// The state, with since when, through which channel and how many runs the stops of this period ended or could not end.
    pub(in crate::host) fn automatic_guard(&self) -> Result<Guard, String> {
        guard_in(&self.conn.lock().unwrap())
    }

    /// Runs linked to a Việc that are not by hand and still going: the ones a stop pauses and never ends.
    pub(in crate::host) fn linked_paused_count(&self) -> Result<u32, String> {
        let c = self.conn.lock().unwrap();
        c.query_row(
            "SELECT COUNT(*) FROM wf_runs w WHERE w.state = 'running' AND w.decided_by <> 'desktop' AND substr(w.decided_by, 1, 5) <> 'plan:'
             AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = w.task_id AND t.work_item_id IS NOT NULL)",
            [],
            |r| r.get::<_, i64>(0),
        )
        .map(|n| n.max(0) as u32)
        .map_err(db_err)
    }

    /// The stop (V1-7 12.5 step 3), in ONE transaction: when `write_state` and the host is running, sets the state and appends the row
    /// `automatic.stopped`; then reads the list of runs to end. When already stopped it writes nothing (D3). The audit row is never a reason to
    /// refuse a stop: when it cannot be written the transaction is run again without it and `audit_failed` says so. With `write_state` false
    /// (the re-arm's own sweep) a host that is running is not stopped and the list is empty.
    pub(in crate::host) fn automatic_stop(&self, by: &str, channel: &str, decider_id: Option<&str>, write_state: bool, s: &Signer) -> Result<StopWrite, String> {
        let mut c = self.conn.lock().unwrap();
        let mut audit_failed = false;
        loop {
            let tx = c.transaction().map_err(db_err)?;
            let first = write_state
                && tx.execute("UPDATE host_guard SET stopped_at = ?1, stopped_by = ?2, stopped_ended = 0, stopped_failed = 0 WHERE id = 1 AND stopped_at IS NULL", params![now_iso(), by]).map_err(db_err)? > 0;
            if first && !audit_failed {
                let row = NewRow { to_state: Some("stopped".into()), from_state: Some("running".into()), ..NewRow::new("automatic.stopped", channel, decider_id, "host", "automatic") };
                if append(&tx, &row, s).is_err() {
                    drop(tx);
                    s.abandon();
                    audit_failed = true;
                    continue;
                }
            }
            let runs = if guard_in(&tx)?.stopped { sweep_ids_in(&tx)? } else { vec![] };
            commit(tx, s)?;
            return Ok(StopWrite { first, runs, audit_failed });
        }
    }

    /// Adds to the counts of this stopped period, only while the host is still stopped (a re-armed host keeps no count).
    pub(in crate::host) fn automatic_counts_add(&self, ended: u32, failed: u32) -> Result<(), String> {
        self.conn.lock().unwrap().execute("UPDATE host_guard SET stopped_ended = stopped_ended + ?1, stopped_failed = stopped_failed + ?2 WHERE id = 1 AND stopped_at IS NOT NULL", params![ended, failed]).map_err(db_err)?;
        Ok(())
    }

    /// The re-arm (V1-7 12.6 steps 3 and 4), in ONE transaction. It counts, by SQL only (no row is parsed, so an unreadable row still counts), the
    /// runs the sweep would still end: more than none and nothing is written. Otherwise the state is cleared with its counts and the row
    /// `automatic.rearmed` is appended (a row that cannot be written fails the re-arm: it opens, so it is never done unrecorded).
    pub(in crate::host) fn automatic_rearm(&self, s: &Signer) -> Result<Rearmed, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        if !guard_in(&tx)?.stopped {
            return Ok(Rearmed::Running);
        }
        let left = sweep_count_in(&tx)?;
        if left > 0 {
            return Ok(Rearmed::Left(left));
        }
        tx.execute("UPDATE host_guard SET stopped_at = NULL, stopped_by = NULL, stopped_ended = 0, stopped_failed = 0 WHERE id = 1", []).map_err(db_err)?;
        let row = NewRow { from_state: Some("stopped".into()), to_state: Some("running".into()), ..NewRow::new("automatic.rearmed", "desktop", None, "host", "automatic") };
        if let Err(e) = append(&tx, &row, s) {
            drop(tx);
            s.abandon();
            return Err(e);
        }
        commit(tx, s)?;
        Ok(Rearmed::Lifted)
    }

    /// Cancels a run that is going: `running` to `cancelled`, stamped, with its row. With no mark it is the owner's cancel (W4): no reason code,
    /// and a row that cannot be written fails it. With a mark it is the stop's sweep, and in the SAME statement the run must still be of the
    /// sweep's kind (the host still stopped, `by` not by hand, the root not linked: S4), so a list read earlier cannot end a run that was
    /// re-armed, resumed or linked meanwhile. It writes `end_reason = 'stop'` in that statement (no window where the state is set and the code is
    /// not) and the row has the channel as its actor, the device id and `outcome = 'stop'`; if the row cannot be written the run still ends, and
    /// `audit_failed` says so.
    pub(in crate::host) fn wfrun_cancel_marked(&self, id: &str, by: &str, mark: Option<StopMark>, s: &Signer) -> Result<Cancelled, String> {
        let mut c = self.conn.lock().unwrap();
        let mut audit_failed = false;
        loop {
            let tx = c.transaction().map_err(db_err)?;
            let n = tx
                .execute(
                    "UPDATE wf_runs SET state = 'cancelled', ended_at = COALESCE(ended_at, ?2), end_reason = ?3 WHERE id = ?1 AND state = 'running'
                     AND (?4 = 0 OR (EXISTS (SELECT 1 FROM host_guard WHERE stopped_at IS NOT NULL) AND decided_by <> 'desktop' AND substr(decided_by, 1, 5) <> 'plan:'
                         AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = wf_runs.task_id AND t.work_item_id IS NOT NULL)))",
                    params![id, now_iso(), mark.map(|_| STOP_REASON), mark.is_some()],
                )
                .map_err(db_err)?;
            if n > 0 && !audit_failed {
                let task: String = tx.query_row("SELECT task_id FROM wf_runs WHERE id = ?1", [id], |r| r.get(0)).map_err(db_err)?;
                let base = b_row(&tx, "wfrun.cancelled", by, "run", id, Some(&task))?;
                let row = match mark {
                    Some(m) => NewRow { actor: m.channel.into(), decider_id: m.decider_id.map(String::from), outcome: Some(STOP_REASON.into()), ..base },
                    None => base,
                };
                let row = NewRow { from_state: Some("running".into()), to_state: Some("cancelled".into()), ..row };
                if let Err(e) = append(&tx, &row, s) {
                    drop(tx);
                    s.abandon();
                    if mark.is_none() {
                        return Err(e);
                    }
                    audit_failed = true;
                    continue;
                }
            }
            commit(tx, s)?;
            return Ok(Cancelled { ended: n > 0, audit_failed: n > 0 && audit_failed });
        }
    }

    /// A phone's approval of a request (`phone_decide_request`): moves it `pending` to `approved` only while the host is not stopped or `by` is
    /// by hand. The state and the move are one step under the store's one lock, so a stop that lands after the caller's early check leaves the
    /// request `pending`. `api_request_move` is not changed: it has no `by`.
    pub(in crate::host) fn api_request_approve_unless_stopped(&self, id: &str, by: &str) -> Result<Approved, String> {
        let c = self.conn.lock().unwrap();
        if !by_hand(by) && stopped_in(&c)? {
            return Ok(Approved::Stopped);
        }
        let n = c.execute("UPDATE api_requests SET state = 'approved', decided_at = COALESCE(decided_at, ?2) WHERE id = ?1 AND state = 'pending'", params![id, now_iso()]).map_err(db_err)?;
        Ok(if n > 0 { Approved::Moved } else { Approved::Decided })
    }

    /// The connection, for a test that breaks or reads the store by SQL.
    #[cfg(test)]
    pub(in crate::host) fn conn_for_tests(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap()
    }

    /// The state word of a run, read without parsing the row (tests).
    #[cfg(test)]
    pub(in crate::host) fn wfrun_get_state_for_tests(&self, id: &str) -> Option<String> {
        self.conn.lock().unwrap().query_row("SELECT state FROM wf_runs WHERE id = ?1", [id], |r| r.get(0)).ok()
    }

    /// Makes `guard_stopped` fail from now on, or stops (tests): a store that cannot be read, while the stop's own writes keep working.
    #[cfg(test)]
    pub(in crate::host) fn fail_guard_for_tests(&self, on: bool) {
        self.guard_fails.store(on, std::sync::atomic::Ordering::SeqCst);
    }

    /// Sets the host stopped or running without the stop's other effects (the tests' short way).
    #[cfg(test)]
    pub(in crate::host) fn set_stopped_for_tests(&self, on: bool) {
        let at = on.then(now_iso);
        self.conn.lock().unwrap().execute("UPDATE host_guard SET stopped_at = ?1, stopped_by = ?2", params![at, on.then_some("cli")]).unwrap();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::audit::Signer;

    fn open(name: &str) -> (Store, PathBuf) {
        let d = std::env::temp_dir().join(format!("iketerm-store-switch-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        (Store::open(&d).unwrap(), d)
    }

    fn root(s: &Store) -> Task {
        s.task_create(&NewTask { title: "root".into(), prompt: "do it".into(), cwd: "/tmp/repo".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap()
    }

    fn run_by(s: &Store, task: &str, by: &str) -> Result<WorkflowRun, String> {
        s.wfrun_create(&NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: task, ticket: "", decided_by: by, origin: None, settings: "", stages: &[] }, &Signer::test())
    }

    #[test]
    fn a_stopped_store_refuses_a_run_that_is_not_by_hand_inside_the_insert_and_makes_no_row() {
        let (s, d) = open("insert");
        let t = root(&s);
        s.set_stopped_for_tests(true);
        for by in ["rule:hm-1", "extension:x", "phone:ph-1", "discord", "bot", "", "Desktop", "PLAN:x"] {
            assert_eq!(run_by(&s, &t.id, by).unwrap_err(), crate::host::tasks::stopped_text(), "by {by:?}");
        }
        assert!(s.wfruns_list(None, None, 10).unwrap().is_empty(), "no row, no stage, no audit row of a start");
        assert!(s.audit_rows().unwrap().iter().all(|r| r.kind != "wfrun.started"));
        // what the owner presses at the computer, and a step of a Plan the Desktop approved, still run
        assert!(run_by(&s, &t.id, "desktop").is_ok() && run_by(&s, &t.id, "plan:pl-1").is_ok());
        // lifted, the same `by` runs
        s.set_stopped_for_tests(false);
        assert!(run_by(&s, &t.id, "rule:hm-1").is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_store_that_cannot_say_whether_it_is_stopped_refuses_a_start_and_still_lets_the_hand_work() {
        let (s, d) = open("unread");
        let t = root(&s);
        s.conn.lock().unwrap().execute_batch("DROP TABLE host_guard;").unwrap();
        assert!(s.guard_stopped().is_err());
        let why = run_by(&s, &t.id, "rule:hm-1").unwrap_err();
        assert!(why.starts_with("database"), "{why}");
        assert!(s.api_request_approve_unless_stopped("rq-1", "phone:ph-1").unwrap_err().starts_with("database"));
        // by hand never reads the row
        assert!(run_by(&s, &t.id, "desktop").is_ok());
        assert_eq!(s.api_request_approve_unless_stopped("rq-none", "desktop"), Ok(Approved::Decided));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_phones_approval_of_a_request_leaves_it_pending_while_stopped_and_moves_it_once_otherwise() {
        let (s, d) = open("approve");
        let owner = Owner { id: "phone:ph-1", name: "Phone" };
        let add = || s.phone_proposal_add(&owner, "run", &serde_json::json!({ "workflow": "wf-1", "task": "x", "ticket": "", "cwd": "/tmp" }), None, 20).unwrap().unwrap();
        let (a, b) = (add(), add());
        s.set_stopped_for_tests(true);
        assert_eq!(s.api_request_approve_unless_stopped(&a.id, "phone:ph-1"), Ok(Approved::Stopped));
        assert_eq!(s.api_request_approve_unless_stopped(&a.id, "discord"), Ok(Approved::Stopped));
        let state = |id: &str| s.api_requests(None).unwrap().into_iter().find(|r| r.id == id).unwrap().state;
        assert_eq!(state(&a.id), "pending", "a refused approval changes nothing");
        // the Desktop's own approval of a queued request is by hand: allowed while stopped
        assert_eq!(s.api_request_approve_unless_stopped(&b.id, "desktop"), Ok(Approved::Moved));
        assert_eq!(s.api_request_approve_unless_stopped(&b.id, "desktop"), Ok(Approved::Decided), "the second finds it decided");
        s.set_stopped_for_tests(false);
        assert_eq!(s.api_request_approve_unless_stopped(&a.id, "phone:ph-1"), Ok(Approved::Moved));
        assert_eq!(state(&a.id), "approved");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_stopped_store_leaves_a_gate_pending_when_a_phone_approves_it_and_lets_every_rejection_and_the_desktop_through() {
        let (s, d) = open("gate");
        let t = root(&s);
        let push = PushGate { branch: "fix/a".into(), head: "abc".into(), ..Default::default() };
        let gate = |run: &str, p: Option<&PushGate>| s.gate_ensure_stage(&t.id, run, "s1", "Review", p).unwrap().0;
        let (plain, pushed, rejected, by_desktop, by_desktop_push) = (gate("wr-1", None), gate("wr-2", Some(&push)), gate("wr-3", None), gate("wr-4", None), gate("wr-5", Some(&push)));
        let state = |id: &str| s.gate_get(id).unwrap().unwrap().state;
        let key = Signer::test();
        let go = PushGate { pushing: true, ..push.clone() };
        s.set_stopped_for_tests(true);
        assert_eq!(s.gate_decide(&plain.id, GateState::Approved, "phone:ph-1", &key).unwrap_err(), crate::host::tasks::stopped_text());
        assert_eq!(s.gate_decide_push(&pushed.id, GateState::Approved, "phone:ph-1", &go, &key).unwrap_err(), crate::host::tasks::stopped_text());
        assert_eq!((state(&plain.id), state(&pushed.id)), (GateState::Pending, GateState::Pending), "both stay pending");
        assert_eq!(s.gate_get(&pushed.id).unwrap().unwrap().push.map(|p| p.pushing), Some(false), "and no push is begun");
        // a rejection is a stop-class action: it always works; so does the Desktop's approval
        assert_eq!(s.gate_decide(&rejected.id, GateState::Rejected, "phone:ph-1", &key), Ok(true));
        assert_eq!(s.gate_decide(&by_desktop.id, GateState::Approved, "desktop", &key), Ok(true));
        assert_eq!(s.gate_decide_push(&by_desktop_push.id, GateState::Approved, "desktop", &go, &key), Ok(true));
        s.set_stopped_for_tests(false);
        assert_eq!(s.gate_decide(&plain.id, GateState::Approved, "phone:ph-1", &key), Ok(true));
        let _ = std::fs::remove_dir_all(&d);
    }

    // ---- V1-7 R1a-2: the stop's own writes ----

    /// A running run by `by`, with its root, made while the host runs. `linked`: the root is linked to a Việc.
    fn running_run(s: &Store, by: &str, linked: bool) -> WorkflowRun {
        let t = root(s);
        if linked {
            s.conn.lock().unwrap().execute("UPDATE tasks SET work_item_id = 'wi-test' WHERE id = ?1", [&t.id]).unwrap();
        }
        run_by(s, &t.id, by).unwrap()
    }

    const WHO: [&str; 10] = ["desktop", "plan:x", "PLAN:x", "Desktop", "rule:x", "extension:x", "phone:x", "discord", "bot", ""];

    /// The twin test: the pause is `!by_hand`, the sweep is `!by_hand` and not linked; every run the sweep lists is paused, and a linked one is
    /// paused and never listed.
    #[test]
    fn the_sweep_lists_exactly_the_runs_that_are_not_by_hand_and_not_linked_and_the_pause_blocks_every_one_that_is_not_by_hand() {
        let (s, d) = open("twin");
        let mut made = vec![];
        for by in WHO {
            for linked in [false, true] {
                made.push((by, linked, running_run(&s, by, linked)));
            }
        }
        s.set_stopped_for_tests(true);
        let w = s.automatic_stop("cli", "cli", None, false, &Signer::test()).unwrap();
        assert!(!w.first, "the state was written already");
        for (by, linked, run) in &made {
            let listed = w.runs.contains(&run.id);
            assert_eq!(listed, !by_hand(by) && !linked, "sweep: {by:?} linked {linked}");
            assert!(!listed || !by_hand(by), "every listed run is blocked: {by:?}");
        }
        assert_eq!(w.runs.len(), 8, "PLAN:x, Desktop, rule, extension, phone, discord, bot and the empty by, none linked");
        assert_eq!(s.linked_paused_count().unwrap(), 8, "the eight linked runs that are not by hand are paused and never listed");
        // a host that is running lists nothing and writes nothing
        s.set_stopped_for_tests(false);
        let w = s.automatic_stop("cli", "cli", None, false, &Signer::test()).unwrap();
        assert!(!w.first && w.runs.is_empty());
        assert!(!s.automatic_guard().unwrap().stopped);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_stop_writes_the_state_and_one_row_once_and_a_second_stop_writes_nothing_and_lists_what_is_left() {
        let (s, d) = open("once");
        let k = Signer::test();
        let a = running_run(&s, "rule:x", false);
        let one = s.automatic_stop("phone:ph-1", "phone", Some("ph-1"), true, &k).unwrap();
        assert!(one.first && !one.audit_failed);
        assert_eq!(one.runs, std::slice::from_ref(&a.id));
        let g = s.automatic_guard().unwrap();
        assert_eq!((g.stopped, g.by.as_deref(), g.channel().as_deref(), g.ended, g.failed), (true, Some("phone:ph-1"), Some("phone"), 0, 0), "the channel is a word, never the device id");
        // a second stop from another channel changes nothing and writes no second row
        let two = s.automatic_stop("cli", "cli", None, true, &k).unwrap();
        assert!(!two.first);
        assert_eq!(s.automatic_guard().unwrap(), g, "since and channel stay");
        let rows: Vec<_> = s.audit_rows().unwrap().into_iter().filter(|r| r.kind == "automatic.stopped").collect();
        assert_eq!(rows.len(), 1);
        assert_eq!((rows[0].actor.as_str(), rows[0].decider_id.as_deref(), rows[0].to_state.as_deref()), ("phone", Some("ph-1"), Some("stopped")));
        s.automatic_counts_add(2, 1).unwrap();
        let g = s.automatic_guard().unwrap();
        assert_eq!((g.ended, g.failed), (2, 1));
        s.set_stopped_for_tests(false);
        s.automatic_counts_add(5, 5).unwrap();
        assert_eq!(s.conn.lock().unwrap().query_row("SELECT stopped_ended FROM host_guard", [], |r| r.get::<_, i64>(0)).unwrap(), 2, "a running host takes no count");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_stop_whose_audit_row_cannot_be_written_still_writes_the_state_and_says_so() {
        let (s, d) = open("rowfails");
        s.fail_audit_for_tests(true);
        let w = s.automatic_stop("cli", "cli", None, true, &Signer::test()).unwrap();
        s.fail_audit_for_tests(false);
        assert!(w.first && w.audit_failed);
        assert!(s.automatic_guard().unwrap().stopped, "the stop never fails for its record");
        assert!(s.audit_rows().unwrap().iter().all(|r| r.kind != "automatic.stopped"));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC39: the reason code is written in the same statement as the state; the owner's cancel writes none; S4: the marked statement holds the stop.
    #[test]
    fn a_marked_cancel_writes_state_code_and_row_together_and_an_owners_cancel_writes_no_code() {
        let (s, d) = open("marked");
        let k = Signer::test();
        let (blocked, by_hand_run, linked, owners) = (running_run(&s, "rule:x", false), running_run(&s, "desktop", false), running_run(&s, "rule:y", true), running_run(&s, "rule:z", false));
        let mark = StopMark { channel: "phone", decider_id: Some("ph-1") };
        // not stopped: the marked statement takes no row (S4)
        assert_eq!(s.wfrun_cancel_marked(&blocked.id, "phone:ph-1", Some(mark), &k).unwrap(), Cancelled { ended: false, audit_failed: false });
        s.set_stopped_for_tests(true);
        // stopped: a run that is by hand or linked is left too
        for id in [&by_hand_run.id, &linked.id] {
            assert!(!s.wfrun_cancel_marked(id, "phone:ph-1", Some(mark), &k).unwrap().ended, "{id}");
        }
        assert!(s.wfrun_cancel_marked(&blocked.id, "phone:ph-1", Some(mark), &k).unwrap().ended);
        let got = s.wfrun_get(&blocked.id).unwrap().unwrap();
        assert_eq!((got.state, got.end_reason.as_deref(), got.ended_at.is_some()), (RunState::Cancelled, Some("stop"), true));
        assert!(!s.wfrun_cancel_marked(&blocked.id, "phone:ph-1", Some(mark), &k).unwrap().ended, "once");
        // the owner's own cancel: no code, the actor of the path
        assert!(s.wfrun_cancel(&owners.id, "desktop", &k).unwrap());
        let owned = s.wfrun_get(&owners.id).unwrap().unwrap();
        assert_eq!((owned.state, owned.end_reason), (RunState::Cancelled, None));
        let rows: Vec<_> = s.audit_rows().unwrap().into_iter().filter(|r| r.kind == "wfrun.cancelled").collect();
        assert_eq!(rows.len(), 2);
        let by_target = |id: &str| rows.iter().find(|r| r.target_id == id).unwrap();
        let r = by_target(&blocked.id);
        assert_eq!((r.actor.as_str(), r.decider_id.as_deref(), r.outcome.as_deref(), r.from_state.as_deref(), r.to_state.as_deref()), ("phone", Some("ph-1"), Some("stop"), Some("running"), Some("cancelled")));
        let r = by_target(&owners.id);
        assert_eq!((r.actor.as_str(), r.decider_id.as_deref(), r.outcome.as_deref()), ("desktop", None, None), "the owner's cancel can be told from the stop's");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// S6: a cancel of the sweep whose row cannot be written still ends the run; the owner's cancel does not.
    #[test]
    fn a_marked_cancel_whose_row_fails_still_ends_the_run_and_an_owners_cancel_does_not() {
        let (s, d) = open("cancelrow");
        let k = Signer::test();
        let (a, b) = (running_run(&s, "rule:x", false), running_run(&s, "rule:y", false));
        s.set_stopped_for_tests(true);
        s.fail_audit_for_tests(true);
        let done = s.wfrun_cancel_marked(&a.id, "cli", Some(StopMark { channel: "cli", decider_id: None }), &k).unwrap();
        assert_eq!(done, Cancelled { ended: true, audit_failed: true });
        assert!(s.wfrun_cancel(&b.id, "desktop", &k).is_err(), "the owner's decision is refused without its record");
        s.fail_audit_for_tests(false);
        assert_eq!(s.wfrun_get(&a.id).unwrap().unwrap().state, RunState::Cancelled);
        assert_eq!(s.wfrun_get(&b.id).unwrap().unwrap().state, RunState::Running);
        assert!(k.take_heads().is_empty(), "no head is left for a row that was rolled back");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_resumed_run_loses_its_reason_code() {
        let (s, d) = open("resume");
        let k = Signer::test();
        let a = running_run(&s, "rule:x", false);
        s.set_stopped_for_tests(true);
        assert!(s.wfrun_cancel_marked(&a.id, "cli", Some(StopMark { channel: "cli", decider_id: None }), &k).unwrap().ended);
        assert_eq!(s.wfrun_get(&a.id).unwrap().unwrap().end_reason.as_deref(), Some("stop"));
        assert!(s.wfrun_resume(&a.id, &[RunState::Cancelled], &[], "desktop", &k).unwrap());
        let got = s.wfrun_get(&a.id).unwrap().unwrap();
        assert_eq!((got.state, got.end_reason, got.decided_by.as_str()), (RunState::Running, None, "rule:x"), "the decider is never rewritten");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// M1, m5: the re-arm counts by SQL only, so a row that does not parse still counts; nothing is written while one is left.
    #[test]
    fn the_rearm_refuses_with_the_count_while_a_run_is_left_and_clears_the_state_and_counts_otherwise() {
        let (s, d) = open("rearm");
        let k = Signer::test();
        assert_eq!(s.automatic_rearm(&k).unwrap(), Rearmed::Running, "running stays running with no row");
        let a = running_run(&s, "rule:x", false);
        s.automatic_stop("cli", "cli", None, true, &k).unwrap();
        s.automatic_counts_add(3, 1).unwrap();
        s.conn.lock().unwrap().execute("UPDATE wf_runs SET trace = 'not json' WHERE id = ?1", [&a.id]).unwrap();
        assert!(s.wfrun_get(&a.id).is_err(), "the row does not parse");
        assert_eq!(s.automatic_rearm(&k).unwrap(), Rearmed::Left(1));
        assert!(s.automatic_guard().unwrap().stopped, "nothing was written");
        // the marked cancel needs no read of the row
        assert!(s.wfrun_cancel_marked(&a.id, "cli", Some(StopMark { channel: "cli", decider_id: None }), &k).unwrap().ended);
        assert_eq!(s.automatic_rearm(&k).unwrap(), Rearmed::Lifted);
        assert_eq!(s.automatic_guard().unwrap(), Guard::default(), "the state and its counts are cleared");
        let kinds: Vec<_> = s.audit_rows().unwrap().into_iter().map(|r| r.kind).collect();
        assert_eq!(kinds.iter().filter(|k| *k == "automatic.rearmed").count(), 1);
        assert_eq!(s.automatic_rearm(&k).unwrap(), Rearmed::Running);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_rearm_whose_row_cannot_be_written_leaves_the_host_stopped() {
        let (s, d) = open("rearmrow");
        let k = Signer::test();
        s.automatic_stop("cli", "cli", None, true, &k).unwrap();
        s.fail_audit_for_tests(true);
        assert!(s.automatic_rearm(&k).is_err());
        s.fail_audit_for_tests(false);
        assert!(s.automatic_guard().unwrap().stopped, "it opens, so it is never done unrecorded");
        assert_eq!(s.automatic_rearm(&k).unwrap(), Rearmed::Lifted);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_guard_read_that_fails_by_the_seam_refuses_the_check_and_the_stops_own_writes_still_work() {
        let (s, d) = open("seam");
        s.fail_guard_for_tests(true);
        assert!(s.guard_stopped().is_err());
        assert!(s.automatic_guard().is_ok());
        assert!(s.automatic_stop("cli", "cli", None, true, &Signer::test()).unwrap().first);
        s.fail_guard_for_tests(false);
        assert_eq!(s.guard_stopped(), Ok(true));
        let _ = std::fs::remove_dir_all(&d);
    }
}
