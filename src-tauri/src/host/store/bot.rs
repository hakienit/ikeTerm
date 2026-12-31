//! The rows the bot's read is made of (IKE-514). The state words come back as they are stored, so one that this host does not know is
//! shown as such and does not fail the list; prompts, results and failures are not read into a row.
pub(in crate::host) use super::agent_defs::now_word;
use super::agent_defs::{rows, ENDED, GOING, LAST_ROWS};
use super::audit::{read, COLUMNS};
use super::item_view::CHAIN;
pub(in crate::host) use super::item_view::effective_state;
use super::{db_err, run_progress, Store, RUN_SELECT, TASK_SELECT};
use crate::host::audit as au;
use crate::host_proto::RunProgress;
use rusqlite::{params, params_from_iter, OptionalExtension, Params, Row};

/// One lần chạy of an agent, its words as stored.
pub(in crate::host) struct BotAgentRun {
    pub agent: String,
    pub task: String,
    pub observed: String,
    /// Of one that has not ended its phase, of one that has its outcome.
    pub word: Option<String>,
    /// When it ended, and its row: the order of last results.
    pub ended: Option<(String, i64)>,
}

pub(in crate::host) struct BotTask {
    pub id: String,
    pub cwd: String,
    pub desired: String,
    pub observed: String,
    pub created_at: String,
    pub updated_at: String,
    pub plan: Option<String>,
    pub run: Option<String>,
    pub decided_by: Option<String>,
    pub origin: Option<String>,
    pub run_root: bool,
}

pub(in crate::host) struct BotRun {
    pub id: String,
    pub workflow_id: String,
    pub name: String,
    /// The root Task of the run.
    pub task_id: String,
    pub state: String,
    pub ticket: String,
    pub created_at: String,
    pub ended_at: Option<String>,
    pub decided_by: String,
    pub origin: Option<String>,
    pub end_reason: Option<String>,
    pub workflow_use: Option<String>,
    pub department: Option<String>,
    pub team: Option<String>,
    pub progress: Option<RunProgress>,
}

pub(in crate::host) struct BotGate {
    pub id: String,
    pub task_id: String,
    pub kind: String,
    pub state: String,
    pub created_at: String,
    pub decided_at: Option<String>,
    pub run: Option<String>,
    pub stage: Option<String>,
    /// Whether the push of a push gate is held back; `None`: what is kept of the push cannot be read.
    pub push_blocked: Option<bool>,
}

/// The columns of a Việc that are given as they are stored.
pub(in crate::host) struct BotItem {
    pub id: String,
    pub key: String,
    pub item_type: String,
    pub parent: Option<String>,
    pub title: String,
    pub status: String,
    pub rev: i64,
    pub priority: i64,
    /// JSON list of names.
    pub labels: String,
    pub assignee: Option<String>,
    pub source_key: Option<String>,
    pub blocked: bool,
    pub repo: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// A Task linked to a Việc, with the state of its newest run when it has one.
pub(in crate::host) struct BotRoot {
    pub id: String,
    pub desired: String,
    pub observed: String,
    pub run_state: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub origin: Option<String>,
}

pub(in crate::host) struct BotExecution {
    pub id: String,
    pub task_id: String,
    pub attempt: i64,
    pub observed: String,
    pub outcome: Option<String>,
    pub run_phase: Option<String>,
    pub mode: String,
    pub runtime: String,
    pub exit_code: Option<i64>,
    pub cost_usd: Option<f64>,
    pub turns: Option<i64>,
    pub limit_kind: Option<String>,
    pub started_at: String,
    pub ended_at: Option<String>,
}

/// A Plan and its steps: key, state, whether it has a gate.
pub(in crate::host) struct BotPlan {
    pub id: String,
    pub state: String,
    pub steps: Vec<(String, String, bool)>,
}

/// A run and what its row does not say: the trace and the snapshot as JSON, its stages and their steps.
pub(in crate::host) struct BotRunMore {
    pub trace: String,
    pub snapshot: String,
    pub stages: Vec<BotStage>,
}

pub(in crate::host) struct BotStage {
    pub id: String,
    pub name: String,
    pub state: String,
    pub round: i64,
    pub manual: bool,
    /// step, role id, state
    pub steps: Vec<(String, String, String)>,
}

const GATES: &str = "SELECT id, task_id, kind, state, created_at, decided_at, run_id, run_stage, \
    CASE WHEN push IS NULL THEN 0 WHEN json_valid(push) THEN json_extract(push, '$.blocked') IS NOT NULL END FROM gates";

fn stages_in(c: &rusqlite::Connection, id: &str) -> Result<Vec<BotStage>, String> {
    let mut st = c.prepare("SELECT stage, name, state, round, manual FROM wf_run_stages WHERE run_id = ?1 ORDER BY ord LIMIT 100").map_err(db_err)?;
    let stages = st.query_map([id], |r| Ok(BotStage { id: r.get(0)?, name: r.get(1)?, state: r.get(2)?, round: r.get(3)?, manual: r.get(4)?, steps: vec![] })).map_err(db_err)?;
    let mut stages = stages.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
    let mut steps = c.prepare("SELECT step, role, state FROM wf_run_steps WHERE run_id = ?1 AND stage = ?2 ORDER BY ord LIMIT 100").map_err(db_err)?;
    for stage in &mut stages {
        let found = steps.query_map([id, &stage.id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(db_err)?;
        stage.steps = found.collect::<Result<_, _>>().map_err(db_err)?;
    }
    Ok(stages)
}

fn task_row(r: &Row) -> rusqlite::Result<BotTask> {
    Ok(BotTask { id: r.get(0)?, cwd: r.get(3)?, desired: r.get(5)?, observed: r.get(6)?, created_at: r.get(7)?, updated_at: r.get(8)?, plan: r.get(12)?, run: r.get(14)?, decided_by: r.get(18)?, origin: r.get(19)?, run_root: r.get(20)? })
}

fn run_of(r: &Row) -> rusqlite::Result<BotRun> {
    Ok(BotRun {
        id: r.get(0)?,
        workflow_id: r.get(1)?,
        name: r.get(2)?,
        task_id: r.get(3)?,
        state: r.get(4)?,
        ticket: r.get(5)?,
        created_at: r.get(6)?,
        ended_at: r.get(7)?,
        decided_by: r.get(8)?,
        origin: r.get(13)?,
        end_reason: r.get(14)?,
        workflow_use: r.get(15)?,
        department: r.get(16)?,
        team: r.get(17)?,
        progress: run_progress(r)?,
    })
}

fn gate_row(r: &Row) -> rusqlite::Result<BotGate> {
    Ok(BotGate { id: r.get(0)?, task_id: r.get(1)?, kind: r.get(2)?, state: r.get(3)?, created_at: r.get(4)?, decided_at: r.get(5)?, run: r.get(6)?, stage: r.get(7)?, push_blocked: r.get(8)? })
}

fn ids(all: &[String]) -> String {
    serde_json::to_string(all).unwrap_or_else(|_| "[]".into())
}

/// The query of `bot_signal_words`: of the Tasks bound as `?1`, or of all. One condition for both (`?1 IS NULL OR …`) would keep
/// SQLite off the indexes, for a query that is made once a card.
pub(in crate::host) fn signal_sql(of_tasks: bool) -> String {
    let of = |column: &str| if of_tasks { format!("{column} IN (SELECT value FROM json_each(?1))") } else { "1".into() };
    let (by_task, by_id) = (of("task_id"), of("id"));
    format!(
        "SELECT 'gate', state FROM gates WHERE {by_task} \
         UNION SELECT 'plan', state FROM plans WHERE {by_task} \
         UNION SELECT 'wish', desired FROM tasks WHERE {by_id} \
         UNION SELECT 'observed', observed FROM executions WHERE {by_task} \
         UNION SELECT 'phase', run_phase FROM executions WHERE run_phase IS NOT NULL AND {by_task}"
    )
}

/// The condition is built here so that each form keeps to an index or to the row numbers.
pub(in crate::host) fn audit_sql(of_item: bool) -> String {
    let of = if of_item { "item_id = ?3" } else { "(item_id IS NOT NULL OR task_id IS NOT NULL)" };
    format!("SELECT {COLUMNS} FROM audit_log WHERE {of} AND num < ?1 ORDER BY num DESC LIMIT ?2")
}

impl Store {
    fn bot_rows<T>(&self, sql: &str, args: impl Params, row: fn(&Row) -> rusqlite::Result<T>) -> Result<Vec<T>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let mut st = c.prepare(sql).map_err(db_err)?;
        let rows = st.query_map(args, row).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// Newest first, each with its row, of the state `observed`, from after the row `before`.
    pub(in crate::host) fn bot_tasks(&self, observed: Option<&str>, before: Option<i64>, limit: u32) -> Result<Vec<(i64, BotTask)>, String> {
        let sql = format!(
            "SELECT t.*, k.n FROM ({TASK_SELECT}) t JOIN (SELECT id AS of_id, rowid AS n FROM tasks) k ON k.of_id = t.id \
             WHERE (?1 IS NULL OR t.observed = ?1) AND (?2 IS NULL OR k.n < ?2) ORDER BY k.n DESC LIMIT ?3"
        );
        self.bot_rows(&sql, params![observed, before, limit], |r| Ok((r.get("n")?, task_row(r)?)))
    }

    pub(in crate::host) fn bot_task(&self, id: &str) -> Result<Option<BotTask>, String> {
        Ok(self.bot_rows(&format!("{TASK_SELECT} WHERE id = ?1"), [id], task_row)?.pop())
    }

    /// Newest first.
    pub(in crate::host) fn bot_runs(&self, limit: u32) -> Result<Vec<BotRun>, String> {
        self.bot_rows(&format!("{RUN_SELECT} ORDER BY rowid DESC LIMIT ?1"), params![limit], run_of)
    }

    /// As `bot_runs`, each with its row, from after the row `before`.
    pub(in crate::host) fn bot_runs_from(&self, before: Option<i64>, limit: u32) -> Result<Vec<(i64, BotRun)>, String> {
        let sql = format!("SELECT r.*, k.n FROM ({RUN_SELECT}) r JOIN (SELECT id AS of_id, rowid AS n FROM wf_runs) k ON k.of_id = r.id WHERE ?1 IS NULL OR k.n < ?1 ORDER BY k.n DESC LIMIT ?2");
        self.bot_rows(&sql, params![before, limit], |r| Ok((r.get("n")?, run_of(r)?)))
    }

    pub(in crate::host) fn bot_run(&self, id: &str) -> Result<Option<BotRun>, String> {
        Ok(self.bot_rows(&format!("{RUN_SELECT} WHERE id = ?1"), [id], run_of)?.pop())
    }

    pub(in crate::host) fn bot_run_more(&self, id: &str) -> Result<Option<BotRunMore>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let Some((trace, snapshot)) = c.query_row("SELECT trace, snapshot FROM wf_runs WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(db_err)? else { return Ok(None) };
        let stages = stages_in(&c, id)?;
        Ok(Some(BotRunMore { trace, snapshot, stages }))
    }

    /// The words the board works out what needs the owner from, of the Tasks `tasks` (`None`: of all): each kind (`gate`, `plan`,
    /// `wish`, `observed`, `phase`) with each of its words once.
    pub(in crate::host) fn bot_signal_words(&self, tasks: Option<&[String]>) -> Result<Vec<(String, String)>, String> {
        self.bot_rows(&signal_sql(tasks.is_some()), params_from_iter(tasks.map(ids)), |r| Ok((r.get(0)?, r.get(1)?)))
    }

    /// The stages of a run and their steps, without the run's trace and snapshot.
    pub(in crate::host) fn bot_run_stages(&self, id: &str) -> Result<Vec<BotStage>, String> {
        stages_in(&self.conn.lock().unwrap_or_else(|e| e.into_inner()), id)
    }

    /// The pending gates, newest first.
    pub(in crate::host) fn bot_pending_gates(&self, limit: u32) -> Result<Vec<BotGate>, String> {
        self.bot_rows(&format!("{GATES} WHERE state = 'pending' ORDER BY rowid DESC LIMIT ?1"), params![limit], gate_row)
    }

    pub(in crate::host) fn bot_task_cwd(&self, id: &str) -> Result<Option<String>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        c.query_row("SELECT cwd FROM tasks WHERE id = ?1", [id], |r| r.get(0)).optional().map_err(db_err)
    }

    /// The key and the repo of a Việc.
    pub(in crate::host) fn bot_item(&self, id: &str) -> Result<Option<(String, Option<String>)>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        c.query_row("SELECT key, repo FROM work_items WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(db_err)
    }

    /// The change time and the id of the Việc of the status `status`, newest change first, from after the place `before`: the order of
    /// the board.
    pub(in crate::host) fn bot_item_ids(&self, status: Option<&str>, before: Option<(&str, &str)>, limit: u32) -> Result<Vec<(String, String)>, String> {
        let sql = "SELECT updated_at, id FROM work_items WHERE (?1 IS NULL OR status = ?1) AND (?2 IS NULL OR (updated_at, id) < (?2, ?3)) \
            ORDER BY updated_at DESC, id DESC LIMIT ?4";
        self.bot_rows(sql, params![status, before.map(|b| b.0), before.map(|b| b.1), limit], |r| Ok((r.get(0)?, r.get(1)?)))
    }

    pub(in crate::host) fn bot_item_columns(&self, id: &str) -> Result<Option<BotItem>, String> {
        let sql = "SELECT id, key, type, parent_id, title, status, rev, priority, labels, assignee, source_key, blocked, repo, created_at, updated_at FROM work_items WHERE id = ?1";
        let row = |r: &Row| {
            Ok(BotItem { id: r.get(0)?, key: r.get(1)?, item_type: r.get(2)?, parent: r.get(3)?, title: r.get(4)?, status: r.get(5)?, rev: r.get(6)?, priority: r.get(7)?, labels: r.get(8)?, assignee: r.get(9)?, source_key: r.get(10)?, blocked: r.get(11)?, repo: r.get(12)?, created_at: r.get(13)?, updated_at: r.get(14)? })
        };
        Ok(self.bot_rows(sql, [id], row)?.pop())
    }

    /// Every Task of the chain of a Việc, with its folder.
    pub(in crate::host) fn bot_chain(&self, item: &str) -> Result<Vec<(String, String)>, String> {
        let sql = format!("WITH {CHAIN} SELECT t.id, t.cwd FROM chain ch JOIN tasks t ON t.id = ch.task");
        self.bot_rows(&sql, [ids(&[item.to_string()])], |r| Ok((r.get(0)?, r.get(1)?)))
    }

    /// The Tasks linked to a Việc, newest first.
    pub(in crate::host) fn bot_roots(&self, item: &str) -> Result<Vec<BotRoot>, String> {
        let sql = "SELECT t.id, t.desired, t.observed, (SELECT w.state FROM wf_runs w WHERE w.task_id = t.id ORDER BY w.created_at DESC, w.rowid DESC LIMIT 1), \
            t.created_at, t.updated_at, t.origin FROM tasks t WHERE t.work_item_id = ?1 ORDER BY t.created_at DESC, t.rowid DESC LIMIT 50";
        self.bot_rows(sql, [item], |r| Ok(BotRoot { id: r.get(0)?, desired: r.get(1)?, observed: r.get(2)?, run_state: r.get(3)?, created_at: r.get(4)?, updated_at: r.get(5)?, origin: r.get(6)? }))
    }

    /// The lần chạy of the Tasks `tasks`, newest first.
    pub(in crate::host) fn bot_executions(&self, tasks: &[String], limit: u32) -> Result<Vec<BotExecution>, String> {
        let sql = "SELECT id, task_id, attempt, observed, outcome, run_phase, mode, runtime, exit_code, cost_usd, turns, limit_kind, started_at, ended_at FROM executions \
            WHERE task_id IN (SELECT value FROM json_each(?1)) ORDER BY started_at DESC, attempt DESC, id DESC LIMIT ?2";
        self.bot_rows(sql, params![ids(tasks), limit], |r| {
            Ok(BotExecution { id: r.get(0)?, task_id: r.get(1)?, attempt: r.get(2)?, observed: r.get(3)?, outcome: r.get(4)?, run_phase: r.get(5)?, mode: r.get(6)?, runtime: r.get(7)?, exit_code: r.get(8)?, cost_usd: r.get(9)?, turns: r.get(10)?, limit_kind: r.get(11)?, started_at: r.get(12)?, ended_at: r.get(13)? })
        })
    }

    /// The Plans of the Tasks `tasks`, newest first.
    pub(in crate::host) fn bot_plans(&self, tasks: &[String]) -> Result<Vec<BotPlan>, String> {
        let sql = "SELECT id, state FROM plans WHERE task_id IN (SELECT value FROM json_each(?1)) ORDER BY created_at DESC, rowid DESC LIMIT 10";
        let mut plans = self.bot_rows(sql, [ids(tasks)], |r| Ok(BotPlan { id: r.get(0)?, state: r.get(1)?, steps: vec![] }))?;
        for plan in &mut plans {
            plan.steps = self.bot_rows("SELECT key, state, gate FROM plan_steps WHERE plan_id = ?1 ORDER BY ord LIMIT 50", [&plan.id], |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)? != 0)))?;
        }
        Ok(plans)
    }

    /// The gates of the Tasks `tasks`, decided ones too, newest first.
    pub(in crate::host) fn bot_gates(&self, tasks: &[String]) -> Result<Vec<BotGate>, String> {
        self.bot_rows(&format!("{GATES} WHERE task_id IN (SELECT value FROM json_each(?1)) ORDER BY created_at DESC, rowid DESC LIMIT 50"), [ids(tasks)], gate_row)
    }

    /// The runs whose root is one of `tasks`, newest first.
    pub(in crate::host) fn bot_runs_of(&self, tasks: &[String]) -> Result<Vec<BotRun>, String> {
        self.bot_rows(&format!("{RUN_SELECT} WHERE task_id IN (SELECT value FROM json_each(?1)) ORDER BY created_at DESC, rowid DESC LIMIT 20"), [ids(tasks)], run_of)
    }

    /// The Task of the lần chạy, gate, Plan or run `id`; `None`: there is no such record, or `kind` is none of those.
    pub(in crate::host) fn bot_task_of(&self, kind: &str, id: &str) -> Result<Option<String>, String> {
        let table = match kind {
            "execution" => "executions",
            "gate" => "gates",
            "plan" => "plans",
            "run" => "wf_runs",
            _ => return Ok(None),
        };
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        c.query_row(&format!("SELECT task_id FROM {table} WHERE id = ?1"), [id], |r| r.get(0)).optional().map_err(db_err)
    }

    /// What `agent_activity` reads, with the Task of each lần chạy: the bot counts only those of a Task in scope.
    pub(in crate::host) fn bot_agent_runs(&self) -> Result<Vec<BotAgentRun>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let mut all = rows(&c, GOING, [], |r| Ok(BotAgentRun { agent: r.get(0)?, task: r.get(2)?, observed: r.get(5)?, word: r.get(6)?, ended: None }))?;
        all.extend(rows(&c, ENDED, [LAST_ROWS], |r| Ok(BotAgentRun { agent: r.get(0)?, task: r.get(5)?, observed: r.get(3)?, word: r.get(4)?, ended: Some((r.get(2)?, r.get(1)?)) }))?);
        Ok(all)
    }

    /// Rows of the decision log that name a Việc or a Task, newest first, below `before`. With `item`, those of that Việc.
    pub(in crate::host) fn bot_audit_page(&self, item: Option<&str>, before: Option<i64>, limit: usize) -> Result<Vec<au::Row>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let sql = audit_sql(item.is_some());
        let (before, limit) = (before.unwrap_or(i64::MAX), i64::try_from(limit).unwrap_or(i64::MAX));
        match item {
            Some(item) => rows(&c, &sql, params![before, limit, item], read),
            None => rows(&c, &sql, params![before, limit], read),
        }
    }
}
