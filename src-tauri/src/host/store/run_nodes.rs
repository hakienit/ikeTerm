//! The facts of a run's nodes (docs/v5-run-canvas-spec.md 14.5), of one moment: one lock over every read. It names no prompt and no
//! result, so no later change of an answer can carry one out by accident.

use super::*;
use crate::host::run_nodes::{Facts, GateFacts, TaskFacts, TryFacts};
use crate::host::tasks::push::push_done_now;

/// The words of one Task of a run: its prompt, and what came of its newest lần chạy. Nothing of it has met the filter.
pub(in crate::host) struct TaskWords {
    pub prompt: String,
    pub round: u32,
    pub execution: Option<String>,
    pub attempt: Option<u32>,
    pub result: Option<String>,
    pub failure: Option<String>,
}

impl Store {
    /// `None`: the Task is gone.
    pub(in crate::host) fn run_task_words(&self, task: &str) -> Result<Option<TaskWords>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row(
            "SELECT t.prompt, t.run_round, e.id, e.attempt, e.result, e.failure FROM tasks t LEFT JOIN executions e ON e.task_id = t.id WHERE t.id = ?1 ORDER BY e.attempt DESC LIMIT 1",
            [task],
            |r| Ok(TaskWords { prompt: r.get(0)?, round: r.get(1)?, execution: r.get(2)?, attempt: r.get(3)?, result: r.get(4)?, failure: r.get(5)? }),
        )
        .optional()
        .map_err(db_err)
    }

    /// The snapshot the run kept and the facts of its nodes; `None`: there is no such run.
    pub(in crate::host) fn run_node_facts(&self, id: &str) -> Result<Option<(String, Facts)>, String> {
        let c = self.conn.lock().unwrap();
        let Some(run) = wfrun_load(&c, id)? else { return Ok(None) };
        let snapshot: String = c.query_row("SELECT snapshot FROM wf_runs WHERE id = ?1", [id], |r| r.get(0)).map_err(db_err)?;
        let mut st = c
            .prepare(
                "SELECT id, kind, state, task_id, run_stage, created_at, decided_at, decided_by, push FROM gates
                 WHERE (run_id = ?1 AND kind = 'stage') OR (kind = 'after_result' AND task_id IN (SELECT id FROM tasks WHERE run_id = ?1))",
            )
            .map_err(db_err)?;
        let gates = st
            .query_map([id], |r| {
                let push: Option<PushGate> = r.get::<_, Option<String>>(8)?.and_then(|j| serde_json::from_str(&j).ok());
                Ok(GateFacts {
                    id: r.get(0)?,
                    kind: word(r, 1, GateKind::parse)?,
                    state: word(r, 2, GateState::parse)?,
                    task: r.get(3)?,
                    stage: r.get(4)?,
                    created_at: r.get(5)?,
                    decided_at: r.get(6)?,
                    decided_by: r.get(7)?,
                    // the engine's own test of a push that is over: a commit on origin with no pull request yet still waits
                    pushed: push.as_ref().is_some_and(push_done_now),
                    push_failed: push.is_some_and(|p| p.error.is_some()),
                })
            })
            .map_err(db_err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_err)?;
        // a left join: a fixer that waits for a place has a Task and no run yet
        let mut st = c
            .prepare(
                "SELECT t.id, t.run_stage, t.run_step, t.run_round, e.id, e.attempt, e.observed, e.outcome, e.exit_code, e.started_at, e.ended_at, e.cost_usd, e.turns, e.retry
                 FROM tasks t LEFT JOIN executions e ON e.task_id = t.id WHERE t.run_id = ?1 AND t.run_stage IS NOT NULL ORDER BY t.id, e.attempt",
            )
            .map_err(db_err)?;
        let mut rows = st.query([id]).map_err(db_err)?;
        let mut tasks: Vec<TaskFacts> = vec![];
        while let Some(r) = rows.next().map_err(db_err)? {
            let task: String = r.get(0).map_err(db_err)?;
            if tasks.last().is_none_or(|t| t.id != task) {
                tasks.push(TaskFacts { id: task, stage: r.get(1).map_err(db_err)?, step: r.get(2).map_err(db_err)?, round: r.get(3).map_err(db_err)?, tries: vec![] });
            }
            let Some(execution) = r.get::<_, Option<String>>(4).map_err(db_err)? else { continue };
            let one = TryFacts {
                execution,
                attempt: r.get(5).map_err(db_err)?,
                observed: word(r, 6, ExecutionObserved::parse).map_err(db_err)?,
                // strict: only a stored NULL is no outcome, for which the exit code is read
                outcome: r.get::<_, Option<String>>(7).map_err(db_err)?.map(|_| word(r, 7, RunOutcome::parse)).transpose().map_err(db_err)?,
                exit_code: r.get(8).map_err(db_err)?,
                started_at: r.get(9).map_err(db_err)?,
                ended_at: r.get(10).map_err(db_err)?,
                cost_usd: r.get(11).map_err(db_err)?,
                turns: r.get(12).map_err(db_err)?,
                retry: r.get(13).map_err(db_err)?,
            };
            if let Some(t) = tasks.last_mut() {
                t.tries.push(one);
            }
        }
        Ok(Some((snapshot, Facts { stages: run.stages, gates, tasks })))
    }
}
