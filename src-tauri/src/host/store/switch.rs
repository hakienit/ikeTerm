//! The kill switch's part of the store (IKE-318, docs/v1-7-kill-switch-spec.md 12.2 and 12.4): the one row `host_guard` that says whether the
//! host is stopped, read inside the transactions that make a start (a run, a gate's approval, a phone's approval of a request), so a stop that
//! lands after a caller's early check still refuses the write. Only `by` that are not by hand (`sandbox::by_hand`) are refused.
//!
//! A row that cannot be read refuses (fail closed): the error is the store's own `database: ...` text.
use super::*;
use crate::host::runtime::claude::sandbox::by_hand_sql;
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
    /// The state could not be read, so it is not known whether the host is stopped: nothing changed (a failed UPDATE is an `Err`, not this).
    Unread,
}

/// Whether the host is stopped, in the caller's connection or transaction.
pub(super) fn stopped_in(c: &Connection) -> Result<bool, String> {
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

/// The three SQL copies of the sweep rule are built from these two fragments (`w` is the run): a run that is not by hand (`by_hand`, as SQL:
/// exact and case-sensitive, `substr` and not `LIKE`), and a run whose root Task is linked to a Việc.
const NOT_BY_HAND: &str = concat!("NOT ", by_hand_sql!("w.decided_by"));
const LINKED: &str = "EXISTS (SELECT 1 FROM tasks t WHERE t.id = w.task_id AND t.work_item_id IS NOT NULL)";

/// Runs of the SWEEP predicate (PM P2b): going, not by hand and whose root Task is not linked to a Việc. The pause, the step start check and
/// the resume check block every run that is not by hand; only the sweep and its counts leave the linked ones out, so a linked run waits at its
/// stage boundary and is never ended.
fn sweep_where() -> String {
    format!("w.state = 'running' AND {NOT_BY_HAND} AND NOT {LINKED}")
}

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

/// What `fence_void` voided: the monitors and the column rules (V1-8) that lost their approval.
#[derive(Debug, PartialEq)]
pub(in crate::host) struct Voided {
    pub ids: Vec<String>,
    /// The column rules (`cr-…`), voided in the same transaction as the monitors.
    pub rules: Vec<String>,
    /// The check lists (`cl-…`, V4-1), voided in the same transaction.
    pub lists: Vec<String>,
    /// The void landed but the rows of it could not be written.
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
    /// `(request, task)` of the waiting starts this stop removed (V3-4).
    pub removed: Vec<places::Removed>,
    /// The checks that waited and were not by hand, ended by this stop, and those that go, which the sweep stops (12.4).
    pub checks: Vec<super::CheckRunRow>,
    pub checks_running: Vec<String>,
}

/// What `automatic_rearm` did.
#[derive(Debug, PartialEq)]
pub(in crate::host) enum Rearmed {
    /// It was running already: nothing written.
    Running,
    /// Done: the host is running, and the row is written.
    Lifted(Vec<super::CheckRunRow>, Vec<places::Removed>),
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
    let mut st = c.prepare(&format!("SELECT w.id FROM wf_runs w WHERE {} ORDER BY w.rowid", sweep_where())).map_err(db_err)?;
    let rows = st.query_map([], |r| r.get(0)).map_err(db_err)?;
    rows.collect::<Result<_, _>>().map_err(db_err)
}

/// How many runs the sweep would end, by SQL alone.
fn sweep_count_in(c: &Connection) -> Result<u32, String> {
    c.query_row(&format!("SELECT COUNT(*) FROM wf_runs w WHERE {}", sweep_where()), [], |r| r.get::<_, i64>(0)).map(|n| n.max(0) as u32).map_err(db_err)
}

/// A Task that still has an agent: an Execution going that was not asked to stop, or whose Task is not cancelled. Decided by the Executions alone
/// (never by the Task's stored word, which an unreadable or never started Task leaves wrong for ever). `t` is the Task.
const AGENT_LEFT: &str = "EXISTS (SELECT 1 FROM executions e WHERE e.task_id = t.id AND e.observed IN ('starting', 'running') AND (e.desired <> 'stopped' OR t.desired <> 'cancelled'))";

/// `(task, run)` of the step Tasks of cancelled runs that still have an agent, in the caller's connection or transaction: runs the
/// stop ended, and runs the owner cancelled when the stop of an agent could not be stored.
fn leftovers_in(c: &Connection) -> Result<Vec<(String, String)>, String> {
    let mut st = c
        .prepare(&format!("SELECT t.id, t.run_id FROM tasks t JOIN wf_runs w ON w.id = t.run_id WHERE w.state = 'cancelled' AND {AGENT_LEFT} ORDER BY t.rowid"))
        .map_err(db_err)?;
    let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?;
    rows.collect::<Result<_, _>>().map_err(db_err)
}

/// How many RUNS (not Tasks: a parallel stage may have several stuck steps) the stop ended that still have an agent, by SQL alone.
fn leftover_runs_in(c: &Connection) -> Result<u32, String> {
    c.query_row(
        &format!("SELECT COUNT(DISTINCT t.run_id) FROM tasks t JOIN wf_runs w ON w.id = t.run_id WHERE w.state = 'cancelled' AND w.end_reason = ?1 AND {AGENT_LEFT}"),
        [STOP_REASON],
        |r| r.get::<_, i64>(0),
    )
    .map(|n| n.max(0) as u32)
    .map_err(db_err)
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
        #[cfg(test)]
        if self.guard_row_fails.load(std::sync::atomic::Ordering::SeqCst) {
            return Err("database: the guard row was made unreadable".into());
        }
        guard_in(&self.conn.lock().unwrap())
    }

    /// Runs linked to a Việc that are not by hand and still going: the ones a stop pauses and never ends.
    pub(in crate::host) fn linked_paused_count(&self) -> Result<u32, String> {
        let c = self.conn.lock().unwrap();
        c.query_row(
            &format!("SELECT COUNT(*) FROM wf_runs w WHERE w.state = 'running' AND {NOT_BY_HAND} AND {LINKED}"),
            [],
            |r| r.get::<_, i64>(0),
        )
        .map(|n| n.max(0) as u32)
        .map_err(db_err)
    }

    /// The ids of the Tasks of a run that have not ended (also one made and never started) or still have an agent (by their Executions), by SQL alone
    /// (no row is parsed): what the end of a run cancels, whether or not the run itself reads.
    pub(in crate::host) fn task_ids_open_of_run(&self, run: &str) -> Result<Vec<String>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare(&format!("SELECT t.id FROM tasks t WHERE t.run_id = ?1 AND ((t.desired <> 'cancelled' AND t.observed IN ('new', 'running')) OR {AGENT_LEFT}) ORDER BY t.rowid")).map_err(db_err)?;
        let rows = st.query_map([run], |r| r.get(0)).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// `(task, run)` of the step Tasks of cancelled runs that still have an agent (by their Executions): a stop, the owner's cancel or the
    /// stop of all automatic work, could not store that agent's end. The sweep goes through them again, although their runs are no longer
    /// listed; the re-arm is held up only by those of runs the stop ended (`leftover_runs_in`). A leftover that cannot be stopped
    /// adds to `failed` on EVERY stop and re-arm sweep (once for each run): by design, it is a real failure each time.
    pub(in crate::host) fn stop_leftovers(&self) -> Result<Vec<(String, String)>, String> {
        leftovers_in(&self.conn.lock().unwrap())
    }

    /// Marks every Execution that had not ended `lost` by plain SQL (no row is parsed): the host's start, for the rows `executions_open` could not read.
    pub(in crate::host) fn executions_lose_open(&self) -> Result<usize, String> {
        self.conn.lock().unwrap().execute("UPDATE executions SET observed = 'lost', ended_at = ?1 WHERE observed IN ('starting', 'running')", [now_iso()]).map_err(db_err)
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
            let stopped = guard_in(&tx)?.stopped;
            let runs = if stopped { sweep_ids_in(&tx)? } else { vec![] };
            commit(tx, s)?;
            // V3-4, D6: the waiting starts go in a statement of their own, after the stop has committed and under the same lock. It must never fail or
            // undo the stop: what it leaves cannot start (`places::take_in` reads the stop) and the re-arm removes it.
            let removed = if stopped { places::remove_all_stopped(&c).unwrap_or_default() } else { vec![] };
            // the checks the same way. What a failure leaves waiting does not start (the start gate), and the re-arm takes it.
            // In one transaction of its own: all of them end and are told, or none does.
            let all = |c: &mut Connection| -> Result<Vec<super::CheckRunRow>, String> {
                let tx = c.transaction().map_err(db_err)?;
                let ended = super::checks::stop_waiting(&tx)?;
                tx.commit().map_err(db_err)?;
                Ok(ended)
            };
            let checks = if stopped { all(&mut c).unwrap_or_default() } else { vec![] };
            let checks_running = if stopped { super::checks::running_unattended(&c).unwrap_or_default() } else { vec![] };
            return Ok(StopWrite { first, runs, audit_failed, removed, checks, checks_running });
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
    pub(in crate::host) fn automatic_rearm(&self, s: &Signer, unwritten: &[String]) -> Result<Rearmed, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        if !guard_in(&tx)?.stopped {
            return Ok(Rearmed::Running);
        }
        // runs the sweep would still end, plus the runs it ended whose agent may still go (counted as runs, in the same transaction as the switch)
        // checks that waited from before the stop go in this write too; one that goes counts with the runs, unless only its end is
        // not written yet
        let checks = super::checks::stop_waiting(&tx)?;
        let going = super::checks::running_unattended(&tx)?.iter().filter(|id| !unwritten.contains(id)).count() as u32;
        let left = sweep_count_in(&tx)? + leftover_runs_in(&tx)? + going;
        if left > 0 {
            return Ok(Rearmed::Left(left));
        }
        tx.execute("UPDATE host_guard SET stopped_at = NULL, stopped_by = NULL, stopped_ended = 0, stopped_failed = 0 WHERE id = 1", []).map_err(db_err)?;
        // V3-4: whatever still waits is from before the stop, so it goes in the same write; if it cannot, the host stays stopped
        let removed = places::remove_all_stopped(&tx)?;
        let row = NewRow { from_state: Some("stopped".into()), to_state: Some("running".into()), ..NewRow::new("automatic.rearmed", "desktop", None, "host", "automatic") };
        if let Err(e) = append(&tx, &row, s) {
            drop(tx);
            s.abandon();
            return Err(e);
        }
        commit(tx, s)?;
        Ok(Rearmed::Lifted(checks, removed))
    }

    /// Cancels a run that is going: `running` to `cancelled`, stamped, with its row. With no mark it is the owner's cancel (W4): no reason code,
    /// and a row that cannot be written fails it. With a mark it is the stop's sweep, and in the SAME statement the run must still be of the
    /// sweep's kind (the host still stopped, `by` not by hand, the root not linked: S4), so a list read earlier cannot end a run that was
    /// re-armed, resumed or linked meanwhile. It writes `end_reason = 'stop'` in that statement (no window where the state is set and the code is
    /// not) and the row has the channel as its actor, the device id and `outcome = 'stop'`; if the row cannot be written the run still ends, and
    /// `audit_failed` says so.
    ///
    /// `card`: the press on a card of the bot, with no mark. The compare is the statement's own `running`; the card's row comes beside the
    /// cancel's, and one that cannot be written fails the cancel.
    pub(in crate::host) fn wfrun_cancel_marked(&self, id: &str, by: &str, mark: Option<StopMark>, s: &Signer, card: Option<&super::bot_cancel::Card>) -> Result<Cancelled, String> {
        let mut c = self.conn.lock().unwrap();
        let mut audit_failed = false;
        loop {
            let tx = c.transaction().map_err(db_err)?;
            let n = tx
                .execute(
                    &format!(
                        "UPDATE wf_runs AS w SET state = 'cancelled', ended_at = COALESCE(ended_at, ?2), end_reason = ?3 WHERE w.id = ?1 AND w.state = 'running'
                         AND (?4 = 0 OR (EXISTS (SELECT 1 FROM host_guard WHERE stopped_at IS NOT NULL) AND {NOT_BY_HAND} AND NOT {LINKED}))"
                    ),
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
                let written = append(&tx, &row, s).and_then(|()| match card {
                    Some(card) => append(&tx, &super::bot_cancel::card_row(&tx, by, card.decider_id, "run", id, &task)?, s),
                    None => Ok(()),
                });
                if let Err(e) = written {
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
        if !by_hand(by) {
            match stopped_in(&c) {
                Ok(true) => return Ok(Approved::Stopped),
                Ok(false) => {}
                Err(_) => return Ok(Approved::Unread),
            }
        }
        let n = c.execute("UPDATE api_requests SET state = 'approved', decided_at = COALESCE(decided_at, ?2) WHERE id = ?1 AND state = 'pending'", params![id, now_iso()]).map_err(db_err)?;
        Ok(if n > 0 { Approved::Moved } else { Approved::Decided })
    }

    // ---- V1-7 R1b: the fence baseline and the void (docs/v1-7-kill-switch-spec.md 12.9) ----

    /// What the host saw of its fence at its last look: `none` (never looked), `fenced` or `unfenced`.
    pub(in crate::host) fn fence_get(&self) -> Result<String, String> {
        #[cfg(test)]
        if self.guard_fails.load(std::sync::atomic::Ordering::SeqCst) {
            return Err("database: the guard row was made unreadable".into());
        }
        self.conn.lock().unwrap().query_row("SELECT fence FROM host_guard WHERE id = 1", [], |r| r.get(0)).map_err(db_err)
    }

    /// Records what a look saw, a compare-and-set on what the caller read: false when another look wrote first. Writes the baseline only; a
    /// void is `fence_void`.
    pub(in crate::host) fn fence_record(&self, was: &str, now: &str) -> Result<bool, String> {
        let n = self.conn.lock().unwrap().execute("UPDATE host_guard SET fence = ?2 WHERE id = 1 AND fence = ?1", params![was, now]).map_err(db_err)?;
        Ok(n > 0)
    }

    /// The void of every standing approval when the host went from `unfenced` to `fenced`, in ONE transaction: the compare-and-set of the
    /// baseline (0 rows: another look won, nothing is written, `None`), then for every monitor whose body holds a `ruleHash`: `ruleHash` and
    /// `ruleContent` removed from the body in SQL (no struct field, so no hash input moves), `fence_void` set, and the stop-class row
    /// `monitor.rule_voided` appended. A row that cannot be written never keeps the void from landing: the transaction is run again without
    /// the rows and `audit_failed` says so. V1-8 (docs/v1-8-column-rules-spec.md 12.7): every column rule that holds an approval (`rule_hash` set) is
    /// voided in the same transaction: `rule_hash` and `rule_content` NULL, `fence_void` set, and the stop-class row `column_rule.voided`. A save
    /// writes no approval column, so only `column_rule_approve` lifts it. V4-1 (docs/v4-quality-gates-spec.md 11.4): every check list that
    /// holds an approval is voided in the same transaction: `approved_hash` NULL, `fence_void` set, and the stop-class row `check_list.voided`;
    /// only a save that approves lifts it.
    pub(in crate::host) fn fence_void(&self, s: &Signer) -> Result<Option<Voided>, String> {
        let mut c = self.conn.lock().unwrap();
        let mut audit_failed = false;
        'again: loop {
            let tx = c.transaction().map_err(db_err)?;
            if tx.execute("UPDATE host_guard SET fence = 'fenced' WHERE id = 1 AND fence = 'unfenced'", []).map_err(db_err)? == 0 {
                return Ok(None);
            }
            let ids: Vec<String> = {
                let mut st = tx.prepare("SELECT id FROM host_monitors WHERE json_extract(body, '$.ruleHash') IS NOT NULL ORDER BY rowid").map_err(db_err)?;
                let rows = st.query_map([], |r| r.get(0)).map_err(db_err)?;
                rows.collect::<Result<_, _>>().map_err(db_err)?
            };
            let at = now_iso();
            for id in &ids {
                tx.execute("UPDATE host_monitors SET body = json_remove(body, '$.ruleHash', '$.ruleContent'), fence_void = ?2 WHERE id = ?1", params![id, at]).map_err(db_err)?;
                if !audit_failed {
                    let row = NewRow { outcome: Some("fence".into()), ..NewRow::new("monitor.rule_voided", "host", None, "monitor", id) };
                    if append(&tx, &row, s).is_err() {
                        drop(tx);
                        s.abandon();
                        audit_failed = true;
                        continue 'again;
                    }
                }
            }
            let rules: Vec<String> = {
                let mut st = tx.prepare("SELECT id FROM column_rules WHERE rule_hash IS NOT NULL ORDER BY rowid").map_err(db_err)?;
                let rows = st.query_map([], |r| r.get(0)).map_err(db_err)?;
                rows.collect::<Result<_, _>>().map_err(db_err)?
            };
            for id in &rules {
                tx.execute("UPDATE column_rules SET rule_hash = NULL, rule_content = NULL, fence_void = ?2 WHERE id = ?1", params![id, at]).map_err(db_err)?;
                if !audit_failed {
                    let row = NewRow { outcome: Some("fence".into()), ..NewRow::new("column_rule.voided", "host", None, "column_rule", id) };
                    if append(&tx, &row, s).is_err() {
                        drop(tx);
                        s.abandon();
                        audit_failed = true;
                        continue 'again;
                    }
                }
            }
            let lists: Vec<String> = {
                let mut st = tx.prepare("SELECT id FROM check_lists WHERE approved_hash IS NOT NULL ORDER BY rowid").map_err(db_err)?;
                let rows = st.query_map([], |r| r.get(0)).map_err(db_err)?;
                rows.collect::<Result<_, _>>().map_err(db_err)?
            };
            for id in &lists {
                tx.execute("UPDATE check_lists SET approved_hash = NULL, fence_void = ?2 WHERE id = ?1", params![id, at]).map_err(db_err)?;
                if !audit_failed {
                    let row = NewRow { outcome: Some("fence".into()), ..NewRow::new("check_list.voided", "host", None, "check_list", id) };
                    if append(&tx, &row, s).is_err() {
                        drop(tx);
                        s.abandon();
                        audit_failed = true;
                        continue 'again;
                    }
                }
            }
            commit(tx, s)?;
            return Ok(Some(Voided { ids, rules, lists, audit_failed }));
        }
    }

    /// Whether a rule was voided for the fence and not approved again since. A monitor that is not there reads as an error: the caller refuses.
    pub(in crate::host) fn monitor_fence_void(&self, id: &str) -> Result<bool, String> {
        self.conn.lock().unwrap().query_row("SELECT fence_void IS NOT NULL FROM host_monitors WHERE id = ?1", [id], |r| r.get(0)).map_err(db_err)
    }

    /// The Desktop approves a rule: the body with its new `ruleHash` and `ruleContent` is written and `fence_void` cleared in ONE statement, the only
    /// way a voided rule holds again. False: the monitor is not there.
    pub(in crate::host) fn monitor_approve(&self, m: &HostMonitor) -> Result<bool, String> {
        let body = Store::monitor_body(m)?;
        let n = self.conn.lock().unwrap().execute("UPDATE host_monitors SET body = ?2, fence_void = NULL WHERE id = ?1", params![m.id, body]).map_err(db_err)?;
        Ok(n > 0)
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

    /// Makes `automatic_guard` fail from now on, or stops (tests): the owner's read after a stop's write.
    #[cfg(test)]
    pub(in crate::host) fn fail_guard_row_for_tests(&self, on: bool) {
        self.guard_row_fails.store(on, std::sync::atomic::Ordering::SeqCst);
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
        assert_eq!(s.api_request_approve_unless_stopped("rq-1", "phone:ph-1"), Ok(Approved::Unread));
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

    /// C-m6: a failed UPDATE is an error of its own, never the unread state.
    #[test]
    fn an_approval_whose_update_fails_is_an_error_and_not_an_unread_state() {
        let (s, d) = open("approve-update-fails");
        let owner = Owner { id: "phone:ph-1", name: "Phone" };
        let a = s.phone_proposal_add(&owner, "run", &serde_json::json!({ "workflow": "wf-1", "task": "x", "ticket": "", "cwd": "/tmp" }), None, 20).unwrap().unwrap();
        s.conn.lock().unwrap().execute_batch("CREATE TRIGGER no_move BEFORE UPDATE ON api_requests BEGIN SELECT RAISE(ABORT, 'no move'); END;").unwrap();
        assert!(s.api_request_approve_unless_stopped(&a.id, "phone:ph-1").unwrap_err().starts_with("database"));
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
        // the marked UPDATE is the third copy of the rule: it ends exactly the runs the list holds
        let mark = StopMark { channel: "cli", decider_id: None };
        for (by, linked, run) in &made {
            let ended = s.wfrun_cancel_marked(&run.id, "cli", Some(mark), &Signer::test(), None).unwrap().ended;
            assert_eq!(ended, w.runs.contains(&run.id), "marked cancel: {by:?} linked {linked}");
        }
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
        assert_eq!(s.wfrun_cancel_marked(&blocked.id, "phone:ph-1", Some(mark), &k, None).unwrap(), Cancelled { ended: false, audit_failed: false });
        s.set_stopped_for_tests(true);
        // stopped: a run that is by hand or linked is left too
        for id in [&by_hand_run.id, &linked.id] {
            assert!(!s.wfrun_cancel_marked(id, "phone:ph-1", Some(mark), &k, None).unwrap().ended, "{id}");
        }
        assert!(s.wfrun_cancel_marked(&blocked.id, "phone:ph-1", Some(mark), &k, None).unwrap().ended);
        let got = s.wfrun_get(&blocked.id).unwrap().unwrap();
        assert_eq!((got.state, got.end_reason.as_deref(), got.ended_at.is_some()), (RunState::Cancelled, Some("stop"), true));
        assert!(!s.wfrun_cancel_marked(&blocked.id, "phone:ph-1", Some(mark), &k, None).unwrap().ended, "once");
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
        let done = s.wfrun_cancel_marked(&a.id, "cli", Some(StopMark { channel: "cli", decider_id: None }), &k, None).unwrap();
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
        assert!(s.wfrun_cancel_marked(&a.id, "cli", Some(StopMark { channel: "cli", decider_id: None }), &k, None).unwrap().ended);
        assert_eq!(s.wfrun_get(&a.id).unwrap().unwrap().end_reason.as_deref(), Some("stop"));
        assert!(s.wfrun_resume(&a.id, &[RunState::Cancelled], &[], "desktop", &[], &k).unwrap());
        let got = s.wfrun_get(&a.id).unwrap().unwrap();
        assert_eq!((got.state, got.end_reason, got.decided_by.as_str()), (RunState::Running, None, "rule:x"), "the decider is never rewritten");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// M1, m5: the re-arm counts by SQL only, so a row that does not parse still counts; nothing is written while one is left.
    #[test]
    fn the_rearm_refuses_with_the_count_while_a_run_is_left_and_clears_the_state_and_counts_otherwise() {
        let (s, d) = open("rearm");
        let k = Signer::test();
        assert_eq!(s.automatic_rearm(&k, &[]).unwrap(), Rearmed::Running, "running stays running with no row");
        let a = running_run(&s, "rule:x", false);
        s.automatic_stop("cli", "cli", None, true, &k).unwrap();
        s.automatic_counts_add(3, 1).unwrap();
        s.conn.lock().unwrap().execute("UPDATE wf_runs SET trace = 'not json' WHERE id = ?1", [&a.id]).unwrap();
        assert!(s.wfrun_get(&a.id).is_err(), "the row does not parse");
        assert_eq!(s.automatic_rearm(&k, &[]).unwrap(), Rearmed::Left(1));
        assert!(s.automatic_guard().unwrap().stopped, "nothing was written");
        // the marked cancel needs no read of the row
        assert!(s.wfrun_cancel_marked(&a.id, "cli", Some(StopMark { channel: "cli", decider_id: None }), &k, None).unwrap().ended);
        assert_eq!(s.automatic_rearm(&k, &[]).unwrap(), Rearmed::Lifted(vec![], vec![]));
        assert_eq!(s.automatic_guard().unwrap(), Guard::default(), "the state and its counts are cleared");
        let kinds: Vec<_> = s.audit_rows().unwrap().into_iter().map(|r| r.kind).collect();
        assert_eq!(kinds.iter().filter(|k| *k == "automatic.rearmed").count(), 1);
        assert_eq!(s.automatic_rearm(&k, &[]).unwrap(), Rearmed::Running);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_rearm_whose_row_cannot_be_written_leaves_the_host_stopped() {
        let (s, d) = open("rearmrow");
        let k = Signer::test();
        s.automatic_stop("cli", "cli", None, true, &k).unwrap();
        s.fail_audit_for_tests(true);
        assert!(s.automatic_rearm(&k, &[]).is_err());
        s.fail_audit_for_tests(false);
        assert!(s.automatic_guard().unwrap().stopped, "it opens, so it is never done unrecorded");
        assert_eq!(s.automatic_rearm(&k, &[]).unwrap(), Rearmed::Lifted(vec![], vec![]));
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

    // ---- V1-7 R1b: the fence baseline and the void ----

    fn monitor(id: &str, hash: Option<&str>) -> HostMonitor {
        HostMonitor { id: id.into(), name: id.into(), created_at: "2026-12-14T00:00:00Z".into(), rule_hash: hash.map(String::from), rule_content: hash.map(|_| "content".to_string()), ..Default::default() }
    }

    #[test]
    fn the_baseline_is_none_at_first_and_a_record_is_a_compare_and_set() {
        let (s, d) = open("baseline");
        assert_eq!(s.fence_get().unwrap(), "none");
        assert!(!s.fence_record("fenced", "unfenced").unwrap(), "it was not fenced: nothing written");
        assert_eq!(s.fence_get().unwrap(), "none");
        assert!(s.fence_record("none", "fenced").unwrap() && !s.fence_record("none", "unfenced").unwrap(), "the second look finds it written");
        assert_eq!(s.fence_get().unwrap(), "fenced");
        s.fail_guard_for_tests(true);
        assert!(s.fence_get().unwrap_err().starts_with("database"), "a baseline that cannot be read is an error, not a reading");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_void_takes_the_approval_of_every_approved_rule_once_and_leaves_a_rule_that_waits_alone() {
        let (s, d) = open("void");
        let (a, b, waiting) = (monitor("hm-a", Some("h1")), monitor("hm-b", Some("h2")), monitor("hm-w", None));
        for m in [&a, &b, &waiting] {
            s.monitor_put(m, false).unwrap();
        }
        let k = Signer::test();
        // fenced already, or never looked: the transition is not there, nothing is written
        assert_eq!(s.fence_void(&k).unwrap(), None);
        s.fence_record("none", "unfenced").unwrap();
        let v = s.fence_void(&k).unwrap().unwrap();
        assert_eq!((v.ids.as_slice(), v.audit_failed), (["hm-a".to_string(), "hm-b".to_string()].as_slice(), false));
        assert_eq!(s.fence_get().unwrap(), "fenced");
        let all = s.monitors().unwrap();
        let get = |id: &str| all.iter().map(|(m, _)| m).find(|m| m.id == id).unwrap().clone();
        for id in ["hm-a", "hm-b"] {
            let m = get(id);
            assert_eq!((m.rule_hash, m.rule_content, m.rule_void.as_deref()), (None, None, Some("fence")), "{id}");
            assert!(s.monitor_fence_void(id).unwrap());
        }
        let w = get("hm-w");
        assert_eq!((w.rule_void, s.monitor_fence_void("hm-w").unwrap()), (None, false), "a rule never approved stays as it was");
        assert!(s.monitor_fence_void("hm-none").is_err(), "a monitor that is not there is no answer");
        let rows: Vec<_> = s.audit_rows().unwrap().into_iter().filter(|r| r.kind == "monitor.rule_voided").collect();
        assert_eq!(rows.iter().map(|r| (r.actor.as_str(), r.target_kind.as_str(), r.outcome.as_deref())).collect::<Vec<_>>(), vec![("host", "monitor", Some("fence")); 2]);
        // the same transition twice: no second row
        assert_eq!(s.fence_void(&k).unwrap(), None);
        assert_eq!(s.audit_rows().unwrap().iter().filter(|r| r.kind == "monitor.rule_voided").count(), 2);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_void_whose_rows_cannot_be_written_still_lands_and_says_so() {
        let (s, d) = open("voidrow");
        s.monitor_put(&monitor("hm-a", Some("h1")), false).unwrap();
        s.fence_record("none", "unfenced").unwrap();
        s.fail_audit_for_tests(true);
        let v = s.fence_void(&Signer::test()).unwrap().unwrap();
        s.fail_audit_for_tests(false);
        assert_eq!((v.ids, v.audit_failed), (vec!["hm-a".to_string()], true));
        assert!(s.monitor_fence_void("hm-a").unwrap(), "a revocation never waits for its record");
        assert!(s.audit_rows().unwrap().iter().all(|r| r.kind != "monitor.rule_voided"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_voided_row_takes_no_approval_from_a_put_and_only_the_approval_write_lifts_it() {
        let (s, d) = open("void-approve");
        let m = monitor("hm-a", Some("h1"));
        s.monitor_put(&m, false).unwrap();
        s.fence_record("none", "unfenced").unwrap();
        s.fence_void(&Signer::test()).unwrap();
        // a put with the old approval, and one that says it is void: neither brings the approval back, neither stores `ruleVoid`
        s.monitor_put(&HostMonitor { name: "renamed".into(), rule_void: Some("fence".into()), ..m.clone() }, true).unwrap();
        let body: serde_json::Value = serde_json::from_str(&s.conn_for_tests().query_row("SELECT body FROM host_monitors WHERE id = 'hm-a'", [], |r| r.get::<_, String>(0)).unwrap()).unwrap();
        assert!(body["ruleHash"].is_null() && body["ruleContent"].is_null() && body["ruleVoid"].is_null(), "{body}");
        assert_eq!(body["name"], "renamed", "the rest of the save is kept");
        // the approval: the hash and the lift in one write
        assert!(s.monitor_approve(&HostMonitor { name: "renamed".into(), rule_void: Some("fence".into()), ..m.clone() }).unwrap());
        let got = s.monitors().unwrap().remove(0).0;
        assert_eq!((got.rule_hash.as_deref(), got.rule_void), (Some("h1"), None));
        assert!(!s.monitor_fence_void("hm-a").unwrap());
        // a put on a row that is not voided keeps the hash it is given, as before
        s.monitor_put(&HostMonitor { rule_hash: Some("h2".into()), ..m.clone() }, false).unwrap();
        assert_eq!(s.monitors().unwrap().remove(0).0.rule_hash.as_deref(), Some("h2"));
        assert!(!s.monitor_approve(&monitor("hm-none", Some("h"))).unwrap(), "an approval of a monitor that is not there writes nothing");
        let _ = std::fs::remove_dir_all(&d);
    }

    // ---- V1-8: the fence void covers column rules (docs/v1-8-column-rules-spec.md 12.7, AC7) ----

    fn column_rule(s: &Store, repo: &str, status: &str) -> String {
        match s.column_rule_save(None, repo, status, "{}", 50).unwrap() {
            RuleSaved::Saved(r) => r.id,
            other => panic!("not saved: {other:?}"),
        }
    }

    fn voided_rows(s: &Store, kind: &str) -> Vec<crate::host::audit::Row> {
        s.audit_rows().unwrap().into_iter().filter(|r| r.kind == kind).collect()
    }

    #[test]
    fn the_fence_void_takes_every_approved_column_rule_with_one_stop_row_each_and_only_an_approval_lifts_it() {
        let (s, d) = open("fence-void-rules");
        let (a, b, waiting) = (column_rule(&s, "/r", "doing"), column_rule(&s, "/r", "review"), column_rule(&s, "/r2", "doing"));
        for id in [&a, &b] {
            s.column_rule_approve(id, "hash", "content", "fp", &Signer::test()).unwrap().unwrap();
        }
        s.conn.lock().unwrap().execute("INSERT INTO host_monitors (id, body, created_at) VALUES ('hm-1', '{\"ruleHash\":\"h\",\"ruleContent\":\"c\"}', 'x')", []).unwrap();
        assert_eq!(s.fence_void(&Signer::test()).unwrap(), None, "a baseline that is not `unfenced` is no transition: nothing voided");
        assert!(s.column_rule_get(&a).unwrap().unwrap().rule_hash.is_some());
        assert!(s.fence_record("none", "unfenced").unwrap());
        let v = s.fence_void(&Signer::test()).unwrap().unwrap();
        assert_eq!((v.ids, v.rules.clone(), v.audit_failed), (vec!["hm-1".to_string()], vec![a.clone(), b.clone()], false), "the monitors and the rules, in one transaction");
        for id in [&a, &b] {
            let r = s.column_rule_get(id).unwrap().unwrap();
            assert_eq!((r.rule_hash, r.rule_content), (None, None));
            assert!(r.fence_void.is_some(), "the void is stored");
        }
        assert_eq!(s.column_rule_get(&waiting).unwrap().unwrap().fence_void, None, "a rule never approved is not voided");
        let rows = voided_rows(&s, "column_rule.voided");
        assert_eq!(rows.iter().map(|r| r.target_id.clone()).collect::<Vec<_>>(), [a.clone(), b.clone()], "one row per rule");
        assert!(rows.iter().all(|r| (r.actor.as_str(), r.decider_id.as_deref(), r.target_kind.as_str(), r.outcome.as_deref()) == ("host", None, "column_rule", Some("fence"))));
        assert_eq!(voided_rows(&s, "monitor.rule_voided").len(), 1);
        // the same transition twice writes nothing more
        assert_eq!(s.fence_void(&Signer::test()).unwrap(), None);
        assert_eq!(voided_rows(&s, "column_rule.voided").len(), 2);
        // a save keeps the void; the approval of one lifts it and leaves the other void
        let RuleSaved::Saved(saved) = s.column_rule_save(Some(&a), "/r", "doing", "{\"workflow\":\"other\"}", 50).unwrap() else { panic!("not saved") };
        assert_eq!((saved.rule_hash, saved.fence_void.is_some()), (None, true), "a save brings no approval back");
        let lifted = s.column_rule_approve(&a, "hash2", "content2", "fp", &Signer::test()).unwrap().unwrap();
        assert_eq!((lifted.rule_hash.as_deref(), lifted.fence_void), (Some("hash2"), None));
        assert!(s.column_rule_get(&b).unwrap().unwrap().fence_void.is_some());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A row that cannot be written never keeps the void from landing: the transaction is run again without the rows.
    #[test]
    fn a_column_rule_is_voided_even_when_the_stop_row_cannot_be_written() {
        let (s, d) = open("fence-void-rules-audit");
        let a = column_rule(&s, "/r", "doing");
        s.column_rule_approve(&a, "hash", "content", "fp", &Signer::test()).unwrap().unwrap();
        assert!(s.fence_record("none", "unfenced").unwrap());
        s.fail_audit_for_tests(true);
        let v = s.fence_void(&Signer::test()).unwrap().unwrap();
        s.fail_audit_for_tests(false);
        assert_eq!((v.rules, v.audit_failed), (vec![a.clone()], true));
        let r = s.column_rule_get(&a).unwrap().unwrap();
        assert_eq!((r.rule_hash, r.fence_void.is_some()), (None, true));
        assert!(voided_rows(&s, "column_rule.voided").is_empty());
        assert_eq!(s.fence_get().unwrap(), "fenced", "the baseline moved with the void");
        let _ = std::fs::remove_dir_all(&d);
    }
}
