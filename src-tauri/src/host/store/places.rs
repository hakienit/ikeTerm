//! The limit of headless runs on this host (V3-4, IKE-379): table `run_limit`, one row, `max` NULL for none. And the owner's starts that wait for
//! a place: table `run_requests`. A waiting row has `settings` and no `removed_at`; every removal sets `settings` to NULL in the same statement.
use super::*;
use crate::host_proto::places::PlaceRemoved;

/// The most an owner can set.
pub(in crate::host) const RUN_LIMIT_MAX: u32 = 64;
/// The most starts that can wait at once.
pub(in crate::host) const REQUESTS_MAX: i64 = 100;
/// How long a request waits at most, and how long a removed one is listed.
pub(in crate::host) const REQUEST_AGE: std::time::Duration = std::time::Duration::from_secs(24 * 60 * 60);
/// The most removed requests a list holds.
const REMOVED_LISTED: u32 = 200;

/// Why `execution_create_as` did not take a request.
pub(in crate::host) const TAKE_STOPPED: &str = "a waiting start is not made while the host is stopped";
pub(in crate::host) const TAKE_GONE: &str = "the waiting start is gone";
/// Why `execution_create_as` did not make the run of a step (`sibling_unread`).
pub(in crate::host) const STEP_UNREAD: &str = "a step beside this one has ended or was cancelled and no pass has read it";

/// The step rows still `running` of the run (or Plan) `?1`, each with the Task made for it (for a run: of the stage's current round).
/// A step that waits to be tried again stays `running` and is none of these.
fn running_rows(plan: bool) -> String {
    if plan {
        "plan_steps p JOIN tasks t ON t.plan_id = p.plan_id AND t.step_key = p.key WHERE p.plan_id = ?1 AND p.state = 'running'".to_string()
    } else {
        format!(
            "wf_run_steps p JOIN wf_run_stages s ON s.run_id = p.run_id AND s.stage = p.stage
             JOIN tasks t ON t.run_id = p.run_id AND t.run_stage = p.stage AND t.run_step = p.step AND t.run_round = s.round WHERE p.run_id = ?1 AND p.state = 'running'
             AND NOT {}",
            wait_fits("p", "t.id")
        )
    }
}

/// In the caller's transaction, before the run of `task` is written: whether another step of its run or Plan is `running` while its Task is
/// cancelled or its lần chạy has ended. No pass has read that yet, so whether `task` may start is not known. A step with no lần chạy yet
/// holds nothing back, and neither does a Task that is no step.
pub(super) fn sibling_unread(c: &Connection, task: &str) -> Result<bool, String> {
    let of = c.query_row("SELECT run_id, plan_id FROM tasks WHERE id = ?1", [task], |r| Ok((r.get::<_, Option<String>>(0)?, r.get::<_, Option<String>>(1)?))).map_err(db_err)?;
    let (id, plan) = match of {
        (Some(run), _) => (run, false),
        (_, Some(plan)) => (plan, true),
        _ => return Ok(false),
    };
    let sql = format!(
        "SELECT EXISTS(SELECT 1 FROM {} AND t.id != ?2 AND (t.desired = 'cancelled'
         OR EXISTS(SELECT 1 FROM executions e WHERE e.task_id = t.id)
         AND NOT EXISTS(SELECT 1 FROM executions e WHERE e.task_id = t.id AND e.observed IN ('starting', 'running'))))",
        running_rows(plan)
    );
    c.query_row(&sql, [id.as_str(), task], |r| r.get(0)).map_err(db_err)
}

/// A request as it waits: ids, when it asked, and its settings as JSON.
#[derive(Clone, Debug, PartialEq)]
pub(in crate::host) struct PlaceRequest {
    pub id: String,
    pub task: String,
    pub settings: String,
    pub asked_at: String,
}

#[derive(Debug, PartialEq)]
pub(in crate::host) enum RequestAdd {
    Added(PlaceRequest),
    /// The host is stopped: no request is made.
    Stopped,
    /// `REQUESTS_MAX` wait already.
    Full,
}

/// A removed request, as far as its event needs it.
pub(in crate::host) type Removed = (String, String);

fn stopped(c: &Connection) -> Result<bool, String> {
    c.query_row("SELECT stopped_at IS NOT NULL FROM host_guard WHERE id = 1", [], |r| r.get(0)).map_err(db_err)
}

/// In the caller's transaction: the stop is read first, then the waiting row goes, exactly one or none of this.
pub(super) fn take_in(c: &Connection, request: &str) -> Result<(), String> {
    if stopped(c)? {
        return Err(TAKE_STOPPED.into());
    }
    if c.execute("DELETE FROM run_requests WHERE id = ?1 AND removed_at IS NULL", [request]).map_err(db_err)? != 1 {
        return Err(TAKE_GONE.into());
    }
    Ok(())
}

/// Removes every waiting request with `stopped` and answers `(request, task)` of each, for the events. The stop and the re-arm use it.
pub(super) fn remove_all_stopped(c: &Connection) -> Result<Vec<Removed>, String> {
    let mut st = c.prepare("UPDATE run_requests SET removed_at = ?1, reason = 'stopped', settings = NULL WHERE removed_at IS NULL RETURNING id, task_id").map_err(db_err)?;
    let rows = st.query_map([now_iso()], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?;
    rows.collect::<Result<_, _>>().map_err(db_err)
}

/// Removes every waiting request of a Task of the Việc `item`, with `assignee`, in the caller's transaction: the card that assigns the
/// Việc. A request made for an earlier assignee must not start when that one is given the Việc again.
pub(super) fn remove_of_item(c: &Connection, item: &str) -> Result<Vec<Removed>, String> {
    let mut st = c
        .prepare("UPDATE run_requests SET removed_at = ?1, reason = 'assignee', settings = NULL WHERE removed_at IS NULL AND task_id IN (SELECT id FROM tasks WHERE work_item_id = ?2) RETURNING id, task_id")
        .map_err(db_err)?;
    let rows = st.query_map([now_iso().as_str(), item], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?;
    rows.collect::<Result<_, _>>().map_err(db_err)
}

/// `request_remove` on a connection the caller holds.
pub(super) fn remove_in(c: &Connection, id: &str, reason: &str) -> Result<bool, String> {
    let n = c.execute("UPDATE run_requests SET removed_at = ?2, reason = ?3, settings = NULL WHERE id = ?1 AND removed_at IS NULL", params![id, now_iso(), reason]).map_err(db_err)?;
    Ok(n > 0)
}

fn purge(c: &Connection) -> Result<(), String> {
    let old = crate::host::time::iso(std::time::SystemTime::now() - REQUEST_AGE);
    c.execute("DELETE FROM run_requests WHERE removed_at < ?1", [old]).map_err(db_err)?;
    Ok(())
}

pub(super) const WAITING: &str = "SELECT id, task_id, settings, asked_at FROM run_requests WHERE removed_at IS NULL";

fn request_row(r: &rusqlite::Row) -> rusqlite::Result<PlaceRequest> {
    Ok(PlaceRequest { id: r.get(0)?, task: r.get(1)?, settings: r.get(2)?, asked_at: r.get(3)? })
}
impl Store {
    /// The limit, `None` for none. A value that is no limit is an error: nothing starts on it.
    pub(in crate::host) fn run_limit(&self) -> Result<Option<u32>, String> {
        let max: Option<i64> = self.conn.lock().unwrap().query_row("SELECT max FROM run_limit WHERE id = 1", [], |r| r.get(0)).map_err(db_err)?;
        match max {
            None => Ok(None),
            Some(n) => u32::try_from(n).ok().filter(|n| (1..=RUN_LIMIT_MAX).contains(n)).map(Some).ok_or_else(|| "database: the limit of runs is out of range".to_string()),
        }
    }

    /// Whether a run or a Plan has a step row still `running` whose Task (for a run: of the stage's current round) has no lần chạy going: the
    /// lần chạy has ended and no pass has read its end yet, so whether a sibling may start is not known.
    pub(in crate::host) fn step_unread(&self, id: &str, plan: bool) -> Result<bool, String> {
        let sql = format!(
            "SELECT EXISTS(SELECT 1 FROM {}
             AND NOT EXISTS(SELECT 1 FROM executions e WHERE e.task_id = t.id AND e.observed IN ('starting', 'running')))",
            running_rows(plan)
        );
        self.conn.lock().unwrap().query_row(&sql, [id], |r| r.get(0)).map_err(db_err)
    }

    pub(in crate::host) fn run_limit_set(&self, max: Option<u32>) -> Result<(), String> {
        let n = self.conn.lock().unwrap().execute("UPDATE run_limit SET max = ?1 WHERE id = 1", [max]).map_err(db_err)?;
        if n == 0 {
            return Err("database: the limit of runs has no row".into());
        }
        Ok(())
    }

    /// Makes a request. The stop is read in the same transaction, so after it has committed none is made. Old removed rows go.
    pub(in crate::host) fn waiting_add(&self, task: &str, settings: &str) -> Result<RequestAdd, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        purge(&tx)?;
        if stopped(&tx)? {
            return Ok(RequestAdd::Stopped);
        }
        let waiting: i64 = tx.query_row("SELECT COUNT(*) FROM run_requests WHERE removed_at IS NULL", [], |r| r.get(0)).map_err(db_err)?;
        if waiting >= REQUESTS_MAX {
            return Ok(RequestAdd::Full);
        }
        let r = PlaceRequest { id: new_id("rq")?, task: task.into(), settings: settings.into(), asked_at: now_iso() };
        tx.execute("INSERT INTO run_requests (id, task_id, settings, asked_at) VALUES (?1, ?2, ?3, ?4)", params![r.id, r.task, r.settings, r.asked_at]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(RequestAdd::Added(r))
    }

    /// The request while it waits.
    pub(in crate::host) fn request_waiting(&self, id: &str) -> Result<Option<PlaceRequest>, String> {
        self.conn.lock().unwrap().query_row(&format!("{WAITING} AND id = ?1"), [id], request_row).optional().map_err(db_err)
    }

    /// The waiting request of a Task: it has at most one.
    pub(in crate::host) fn request_of_task(&self, task: &str) -> Result<Option<String>, String> {
        self.conn.lock().unwrap().query_row("SELECT id FROM run_requests WHERE task_id = ?1 AND removed_at IS NULL", [task], |r| r.get(0)).optional().map_err(db_err)
    }

    /// The waiting requests, in the order they asked.
    pub(in crate::host) fn requests_waiting(&self) -> Result<Vec<PlaceRequest>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare(&format!("{WAITING} ORDER BY seq")).map_err(db_err)?;
        let rows = st.query_map([], request_row).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// Removes a waiting request with its reason word. False when it waits no more.
    pub(in crate::host) fn request_remove(&self, id: &str, reason: &str) -> Result<bool, String> {
        remove_in(&self.conn.lock().unwrap(), id, reason)
    }

    /// A host that starts while stopped.
    pub(in crate::host) fn requests_remove_stopped(&self) -> Result<Vec<Removed>, String> {
        remove_all_stopped(&self.conn.lock().unwrap())
    }

    /// Deletes the removed rows that are too old to be listed.
    pub(in crate::host) fn requests_purge(&self) -> Result<(), String> {
        purge(&self.conn.lock().unwrap())
    }

    /// The requests removed in the last 24 hours, newest first. A read deletes nothing: `waiting_add` and the host's start do.
    pub(in crate::host) fn requests_removed(&self) -> Result<Vec<PlaceRemoved>, String> {
        let c = self.conn.lock().unwrap();
        let old = crate::host::time::iso(std::time::SystemTime::now() - REQUEST_AGE);
        let mut st = c.prepare("SELECT id, task_id, asked_at, removed_at, reason FROM run_requests WHERE removed_at >= ?1 ORDER BY removed_at DESC, seq DESC LIMIT ?2").map_err(db_err)?;
        let rows = st
            .query_map(rusqlite::params![old, REMOVED_LISTED], |r| Ok(PlaceRemoved { request: r.get(0)?, task: r.get(1)?, asked_at: r.get(2)?, removed_at: r.get(3)?, reason: r.get::<_, Option<String>>(4)?.unwrap_or_default() }))
            .map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }
}
