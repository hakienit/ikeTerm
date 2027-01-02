//! The writes of a card of the bot that stops (IKE-524): what the card showed is compared with what is live and the stop is written, with
//! its audit row, in one transaction. A Plan and a run keep their own writes (`plan_cancel`, `wfrun_cancel_marked`) and share the row.
use super::places::{self, Removed};
use super::*;
use crate::host::audit::{NewRow, Signer};
use crate::host_proto::CancelKind;

/// What the press on a card says of itself, for the write of a Plan or a run.
pub(in crate::host) struct Card<'a> {
    pub shown: &'a str,
    pub decider_id: &'a str,
}

/// What `plan_cancel` did.
#[derive(Debug, PartialEq)]
pub(in crate::host) enum PlanStop {
    Done,
    /// The Plan has ended, or is not there: nothing is written.
    Ended,
    /// With a card only: the Plan is live and not as shown.
    Changed,
}

/// What the write for a Task, its attempt or its waiting start did.
pub(in crate::host) enum TaskStop {
    Missing,
    RunRoot,
    /// The Task has ended with success and a start of it waits: only that start can be taken off the line.
    Succeeded,
    /// Nothing of it goes or waits.
    Ended,
    /// Something else goes or waits than the card showed.
    Changed,
    /// The attempts that go were asked to stop already: nothing is written.
    Asked(Vec<Execution>),
    /// Written. `task` as it is after the write, `cancelled` when this write cancelled it, `going` the attempts to stop.
    Stopped { task: Box<Task>, cancelled: bool, going: Vec<Execution>, removed: Vec<Removed> },
}

/// The row of a card that stops: the Desktop that pressed, and the Task and Việc of what was stopped.
pub(super) fn card_row(c: &Connection, by: &str, decider_id: &str, target_kind: &str, target: &str, task: &str) -> Result<NewRow, String> {
    Ok(NewRow { decider_id: Some(decider_id.into()), outcome: Some("cancel".into()), ..b_row(c, "bot_card.approved", by, target_kind, target, Some(task))? })
}

impl Store {
    /// `bot.cancel` of the kinds `task`, `execution` and `place`: `id` is the Task, `shown` the waiting request or the going attempt the
    /// card showed. The caller holds the start lock.
    pub(in crate::host) fn card_stop(&self, kind: CancelKind, id: &str, shown: &str, by: &str, decider_id: &str, s: &Signer) -> Result<TaskStop, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let Some(mut task) = tx.query_row(&format!("{TASK_SELECT} WHERE id = ?1"), [id], task_row).optional().map_err(db_err)? else { return Ok(TaskStop::Missing) };
        if task.run_root {
            return Ok(TaskStop::RunRoot);
        }
        let request: Option<String> = tx.query_row(&format!("{} AND task_id = ?1", places::WAITING), [id], |r| r.get(0)).optional().map_err(db_err)?;
        let mut going: Vec<Execution> = {
            let mut st = tx.prepare(&format!("{EXECUTION_SELECT} WHERE task_id = ?1 AND observed IN ('starting', 'running') ORDER BY attempt DESC")).map_err(db_err)?;
            let rows = st.query_map([id], execution_row).map_err(db_err)?;
            rows.collect::<Result<_, _>>().map_err(db_err)?
        };
        if kind == CancelKind::Task && request.is_some() && tx.query_row(&format!("SELECT {LATEST_SUCCEEDED} FROM tasks WHERE id = ?1"), [id], |r| r.get(0)).map_err(db_err)? {
            return Ok(TaskStop::Succeeded);
        }
        match request.as_deref().or(going.first().map(|e| e.id.as_str())) {
            None => return Ok(TaskStop::Ended),
            Some(live) if live != shown => return Ok(TaskStop::Changed),
            Some(_) => {}
        }
        // the card of a waiting start drops that start and stops no attempt; the card of an attempt stops that one
        match kind {
            CancelKind::Place => going.clear(),
            CancelKind::Execution => going.truncate(1),
            _ => {}
        }
        let cancelled = kind == CancelKind::Task && task.desired != TaskDesired::Cancelled;
        if !cancelled && request.is_none() && going.iter().all(|e| e.desired == ExecutionDesired::Stopped) {
            return Ok(TaskStop::Asked(going));
        }
        let mut removed = vec![];
        if let Some(r) = &request
            && places::remove_in(&tx, r, "cancelled")?
        {
            removed.push((r.clone(), task.id.clone()));
        }
        if cancelled {
            // a Task that has ended with success was answered above: it has nothing that goes, and no card cancels its waiting start
            cancel_unless_succeeded_in(&tx, id)?;
            (task.desired, task.observed) = (TaskDesired::Cancelled, TaskObserved::Cancelled);
        }
        if kind == CancelKind::Execution {
            tx.execute("UPDATE executions SET desired = 'stopped' WHERE id = ?1", [shown]).map_err(db_err)?;
        }
        let (target_kind, target) = match kind {
            CancelKind::Execution => ("execution", shown),
            CancelKind::Place => ("place", shown),
            _ => ("task", id),
        };
        append(&tx, &card_row(&tx, by, decider_id, target_kind, target, id)?, s)?;
        commit(tx, s)?;
        #[cfg(test)]
        break_after_commit(&c);
        Ok(TaskStop::Stopped { task: Box::new(task), cancelled, going, removed })
    }
}

/// A test that has made the table `break_after_stop` gets a store that answers nothing once the stop is committed: every table is renamed.
#[cfg(test)]
fn break_after_commit(c: &Connection) {
    if c.prepare("SELECT 1 FROM break_after_stop").is_ok() {
        let mut st = c.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'break_after_stop'").unwrap();
        let names: Vec<String> = st.query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect();
        for name in names {
            c.execute_batch(&format!("ALTER TABLE \"{name}\" RENAME TO \"broken_{name}\"")).unwrap();
        }
    }
}
