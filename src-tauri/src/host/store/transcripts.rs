//! What the store keeps for the records of headless runs (V3-6, IKE-386, step 40; docs/v3-home-operations-spec.md 4F.9): for each lần chạy
//! what its record was to be, the owner's switch, and the names of the saved tokens. Never a word of a record, a path or a token's value.
//! An error is never answered as "no row": the sweep removes what has no row.
#![cfg_attr(not(test), deny(clippy::string_slice, clippy::indexing_slicing, clippy::unwrap_used, clippy::expect_used, clippy::arithmetic_side_effects))]

use super::{db_err, Store};
use rusqlite::{params, OptionalExtension};

/// The state of an Execution's row.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(in crate::host) enum RecordRow {
    Kept,
    Off,
    Runtime,
    Unread,
    Failed,
    Removed,
}

impl RecordRow {
    fn of(word: &str) -> Result<RecordRow, String> {
        Ok(match word {
            "kept" => RecordRow::Kept,
            "off" => RecordRow::Off,
            "runtime" => RecordRow::Runtime,
            "unread" => RecordRow::Unread,
            "failed" => RecordRow::Failed,
            "removed" => RecordRow::Removed,
            _ => return Err("database: a row of transcripts has an unknown state".into()),
        })
    }
}

/// An Execution and its row, read together.
#[derive(Debug, Clone, PartialEq)]
pub(in crate::host) struct RecordLook {
    pub headless: bool,
    pub ended: bool,
    /// `ended_at`, `started_at` where there is none.
    pub at: String,
    pub row: Option<RecordRow>,
}

impl Store {
    /// The Executions of `ids` with their rows, in one look. `None`: there is no such Execution.
    pub(in crate::host) fn transcript_looks(&self, ids: &[&str]) -> Result<Vec<Option<RecordLook>>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let mut st = c
            .prepare("SELECT e.mode = 'headless', e.observed IN ('exited', 'lost'), COALESCE(e.ended_at, e.started_at), t.state FROM executions e LEFT JOIN transcripts t ON t.execution_id = e.id WHERE e.id = ?1")
            .map_err(db_err)?;
        ids.iter()
            .map(|id| {
                let found = st.query_row([id], |r| Ok((r.get::<_, bool>(0)?, r.get::<_, bool>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<String>>(3)?))).optional().map_err(db_err)?;
                found.map(|(headless, ended, at, row)| Ok(RecordLook { headless, ended, at, row: row.as_deref().map(RecordRow::of).transpose()? })).transpose()
            })
            .collect()
    }

    /// A record that was meant to be there is to go: written before its files are removed.
    pub(in crate::host) fn transcript_remove_row(&self, execution: &str) -> Result<(), String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        c.execute("UPDATE transcripts SET state = 'removed' WHERE execution_id = ?1 AND state IN ('kept', 'failed')", [execution]).map_err(db_err)?;
        Ok(())
    }

    /// The rows of Executions that are gone.
    pub(in crate::host) fn transcript_rows_of_gone_delete(&self) -> Result<(), String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        c.execute("DELETE FROM transcripts WHERE execution_id NOT IN (SELECT id FROM executions)", []).map_err(db_err)?;
        Ok(())
    }

    /// The owner's switch.
    pub(in crate::host) fn transcript_keep(&self) -> Result<bool, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        c.query_row("SELECT keep FROM transcript_keep WHERE id = 1", [], |r| r.get(0)).map_err(db_err)
    }

    /// Sets the switch and answers whether it changed. Off takes every record that was meant to be there with it, in the same transaction.
    pub(in crate::host) fn transcript_keep_set(&self, keep: bool) -> Result<bool, String> {
        let mut c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let tx = c.transaction().map_err(db_err)?;
        let changed = tx.execute("UPDATE transcript_keep SET keep = ?1 WHERE id = 1 AND keep <> ?1", params![keep]).map_err(db_err)? > 0;
        if !keep {
            tx.execute("UPDATE transcripts SET state = 'removed' WHERE state IN ('kept', 'failed')", []).map_err(db_err)?;
        }
        tx.commit().map_err(db_err)?;
        Ok(changed)
    }

    /// A recorder's own change of its row: from `kept` to `runtime`, `unread` or `failed`. Over any other state it changes nothing, so a
    /// late writer never writes over what the switch or the sweep has said.
    pub(in crate::host) fn transcript_row_leaves_kept(&self, execution: &str, to: RecordRow) -> Result<(), String> {
        let to = match to {
            RecordRow::Runtime => "runtime",
            RecordRow::Unread => "unread",
            _ => "failed",
        };
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        c.execute("UPDATE transcripts SET state = ?2 WHERE execution_id = ?1 AND state = 'kept'", params![execution, to]).map_err(db_err)?;
        Ok(())
    }

    /// Keeps the name of a saved token, never its value. It looks first and writes only a name that is missing, so replacing a token never
    /// depends on a write here.
    pub(in crate::host) fn token_name_keep(&self, name: &str) -> Result<(), String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let there = c.query_row("SELECT 1 FROM token_names WHERE name = ?1", [name], |_| Ok(())).optional().map_err(db_err)?;
        if there.is_none() {
            c.execute("INSERT INTO token_names (name) VALUES (?1)", [name]).map_err(db_err)?;
        }
        Ok(())
    }

    pub(in crate::host) fn token_name_drop(&self, name: &str) -> Result<(), String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        c.execute("DELETE FROM token_names WHERE name = ?1", [name]).map_err(db_err)?;
        Ok(())
    }

    /// The reading of the known values asks the key store for each of these (`Tasks::records_token`); an error here means `unread`.
    pub(in crate::host) fn token_names(&self) -> Result<Vec<String>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let mut st = c.prepare("SELECT name FROM token_names ORDER BY name").map_err(db_err)?;
        let names = st.query_map([], |r| r.get(0)).map_err(db_err)?;
        names.collect::<Result<_, _>>().map_err(db_err)
    }
}
