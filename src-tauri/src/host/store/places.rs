//! The limit of headless runs on this host (V3-4, IKE-379): table `run_limit`, one row, `max` NULL for none.
use super::*;

/// The most an owner can set.
pub(in crate::host) const RUN_LIMIT_MAX: u32 = 64;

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
        let rows = if plan {
            "plan_steps p JOIN tasks t ON t.plan_id = p.plan_id AND t.step_key = p.key WHERE p.plan_id = ?1"
        } else {
            "wf_run_steps p JOIN wf_run_stages s ON s.run_id = p.run_id AND s.stage = p.stage
             JOIN tasks t ON t.run_id = p.run_id AND t.run_stage = p.stage AND t.run_step = p.step AND t.run_round = s.round WHERE p.run_id = ?1"
        };
        let sql = format!(
            "SELECT EXISTS(SELECT 1 FROM {rows} AND p.state = 'running'
             AND NOT EXISTS(SELECT 1 FROM executions e WHERE e.task_id = t.id AND e.observed IN ('starting', 'running')))"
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
}
