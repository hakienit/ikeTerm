//! The rows the bot's read is made of (IKE-514). The state words come back as they are stored, so one that this host does not know is
//! shown as such and does not fail the list; prompts, results and traces are not read into a row.
use super::{db_err, run_progress, Store, GATE_SELECT, RUN_SELECT, TASK_SELECT};
use crate::host_proto::RunProgress;
use rusqlite::{params, OptionalExtension, Params, Row};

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
    pub created_at: String,
    pub run: Option<String>,
}

impl Store {
    fn bot_rows<T>(&self, sql: &str, args: impl Params, row: fn(&Row) -> rusqlite::Result<T>) -> Result<Vec<T>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let mut st = c.prepare(sql).map_err(db_err)?;
        let rows = st.query_map(args, row).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// Newest first.
    pub(in crate::host) fn bot_tasks(&self, limit: u32) -> Result<Vec<BotTask>, String> {
        self.bot_rows(&format!("{TASK_SELECT} ORDER BY rowid DESC LIMIT ?1"), params![limit], |r| {
            Ok(BotTask { id: r.get(0)?, cwd: r.get(3)?, desired: r.get(5)?, observed: r.get(6)?, created_at: r.get(7)?, updated_at: r.get(8)?, plan: r.get(12)?, run: r.get(14)?, decided_by: r.get(18)?, origin: r.get(19)?, run_root: r.get(20)? })
        })
    }

    /// Newest first.
    pub(in crate::host) fn bot_runs(&self, limit: u32) -> Result<Vec<BotRun>, String> {
        self.bot_rows(&format!("{RUN_SELECT} ORDER BY rowid DESC LIMIT ?1"), params![limit], |r| {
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
        })
    }

    /// The pending gates, newest first.
    pub(in crate::host) fn bot_pending_gates(&self, limit: u32) -> Result<Vec<BotGate>, String> {
        self.bot_rows(&format!("{GATE_SELECT} WHERE state = 'pending' ORDER BY rowid DESC LIMIT ?1"), params![limit], |r| {
            Ok(BotGate { id: r.get(0)?, task_id: r.get(1)?, kind: r.get(2)?, created_at: r.get(5)?, run: r.get(8)? })
        })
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
}
