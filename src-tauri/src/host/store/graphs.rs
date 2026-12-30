//! Graphs (V5-1 and V5-6, docs/v5-run-canvas-spec.md 12.6 and 16.3): table `wf_graphs`, one JSON text for each. A workflow is a stage chain
//! or a graph, never both: one id and one name between the two tables.
use super::*;
use crate::host::workflow::name_key;
use crate::host_proto::Graph;

/// One thing under one id and name, held by the store too: a write of one table asks the other, in the write's own transaction, so a writer
/// that forgot to look fails whole.
pub(super) fn apart(c: &Connection, other: &'static str, id: &str, name: &str) -> Result<(), String> {
    let mut st = c.prepare(&format!("SELECT id, name FROM {other}")).map_err(db_err)?;
    let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(db_err)?;
    for row in rows {
        let (had, named) = row.map_err(db_err)?;
        if had == id {
            return Err(format!("the id {id} is used by another workflow"));
        }
        if name_key(&named) == name_key(name) {
            return Err(format!("the name {} is used by another workflow", name.trim()));
        }
    }
    Ok(())
}

/// The text of a cell whatever was written into it, so a value set by SQL is at worst a graph that does not parse.
fn bytes_text(r: &Row, i: usize) -> rusqlite::Result<String> {
    Ok(String::from_utf8_lossy(r.get_ref(i)?.as_bytes().unwrap_or_default()).into_owned())
}

impl Store {
    /// Every row in the order they came: its id, its name and the graph, none for one this host cannot read. Such a row stops nothing but
    /// itself.
    pub fn graphs(&self) -> Result<Vec<(String, String, Option<Graph>)>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare("SELECT id, name, json FROM wf_graphs ORDER BY rowid").map_err(db_err)?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, serde_json::from_str(&bytes_text(r, 2)?).ok()))).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// The row as it is kept, also one this host cannot read.
    pub fn graph_json(&self, id: &str) -> Result<Option<String>, String> {
        self.conn.lock().unwrap().query_row("SELECT json FROM wf_graphs WHERE id = ?1", [id], |r| bytes_text(r, 0)).optional().map_err(db_err)
    }

    pub fn graph(&self, id: &str) -> Result<Option<Graph>, String> {
        self.graph_json(id)?.map(|j| parse_json(&j)).transpose()
    }

    /// The graph, the new Roles and the audit row, all or none. A stage chain of the same id becomes the graph: its row alone goes, so every
    /// workflow use, rule and run finds the workflow again under the same id.
    pub(in crate::host) fn graph_put(&self, g: &Graph, new_roles: &[Role], row: Option<(&NewRow, &Signer)>) -> Result<(), String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let now = now_iso();
        tx.execute("DELETE FROM wf_workflows WHERE id = ?1", [&g.id]).map_err(db_err)?;
        apart(&tx, "wf_workflows", &g.id, &g.name)?;
        for r in new_roles {
            wf_role_upsert(&tx, r, &now)?;
        }
        let json = serde_json::to_string(g).map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO wf_graphs (id, name, json, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET name = excluded.name, json = excluded.json, updated_at = excluded.updated_at",
            params![g.id, g.name.trim(), json, now],
        )
        .map_err(|e| match e {
            rusqlite::Error::SqliteFailure(f, _) if f.code == rusqlite::ErrorCode::ConstraintViolation => format!("the name {} is used by another workflow", g.name.trim()),
            e => db_err(e),
        })?;
        commit_recorded(tx, row)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::types::Value;

    /// Every row of every table, by the columns named: what a step has to leave as it was.
    fn kept(c: &Connection, tables: &[(String, String)]) -> Vec<String> {
        let mut all = vec![];
        for (table, columns) in tables {
            let mut st = c.prepare(&format!("SELECT {columns} FROM {table}")).unwrap();
            let n = st.column_count();
            let rows = st.query_map([], |r| (0..n).map(|i| r.get::<_, Value>(i)).collect::<Result<Vec<_>, _>>()).unwrap();
            all.extend(rows.map(|row| format!("{table} {:?}", row.unwrap())));
        }
        all.sort();
        all
    }

    /// AC6, on the store 0.0.22 left.
    #[test]
    fn step_44_keeps_what_a_store_of_0_0_22_holds_and_that_host_then_refuses_it() {
        let d = std::env::temp_dir().join(format!("iketerm-store-step44-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let version = |c: &Connection| -> (i64, i64) {
            let one = |sql: &str| c.query_row(sql, [], |r| r.get(0)).unwrap();
            (one("PRAGMA user_version"), one("SELECT MAX(floor) FROM store_floor"))
        };
        let (tables, before) = {
            let c = Connection::open(db_path(&d)).unwrap();
            c.execute_batch(include_str!("../testdata/v0-0-22-store.sql")).unwrap();
            assert_eq!(version(&c), (43, 43));
            let mut st = c.prepare("SELECT m.name, group_concat('\"' || p.name || '\"') FROM sqlite_master m, pragma_table_info(m.name) p WHERE m.type = 'table' AND m.name <> 'store_floor' GROUP BY m.name").unwrap();
            let tables: Vec<(String, String)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().collect::<Result<_, _>>().unwrap();
            let before = kept(&c, &tables);
            assert!(before.len() > 15, "{before:?}");
            (tables, before)
        };
        for opened in ["once", "again"] {
            drop(Store::open_steps(&d, &MIGRATIONS[..44]).unwrap());
            let c = Connection::open(db_path(&d)).unwrap();
            assert_eq!(version(&c), (44, 44), "{opened}");
            assert_eq!(c.query_row::<i64, _, _>("SELECT COUNT(*) FROM store_floor WHERE step = 44", [], |r| r.get(0)).unwrap(), 1, "{opened}: the step ran once");
            assert_eq!(kept(&c, &tables), before, "{opened}: every earlier row is as it was");
        }
        let refused = Store::open_steps(&d, &MIGRATIONS[..43]).err().expect("0.0.22 does not open it");
        assert_eq!(refused, "host.db is version 44, newer than this host knows (43): it needs a host that knows 44 steps; update ikeTerm");
        let c = Connection::open(db_path(&d)).unwrap();
        assert_eq!((version(&c), kept(&c, &tables)), ((44, 44), before), "and leaves it as it was");
        // read as this host reads it: what it asks of a run holds the columns of every step
        let s = Store::open(&d).unwrap();
        let run = s.wfrun_get("wr-old").unwrap().unwrap();
        assert_eq!(run.stages.iter().map(|s| (s.condition.is_none(), s.passed_over, s.checks.len())).collect::<Vec<_>>(), vec![(true, false, 0), (true, false, 1)], "a run from before has no condition");
        assert_eq!(run.progress.map(|p| (p.done, p.total)), Some((1, 2)));
        let flows = s.wf_workflows().unwrap();
        assert_eq!(flows[0].stages.iter().map(|s| (s.gate.as_str(), s.checks.len(), s.condition.is_none())).collect::<Vec<_>>(), vec![("OK?", 0, true), ("", 1, true)]);
        let gate = s.gate_get("gt-old").unwrap().unwrap();
        assert_eq!((gate.stage.as_deref(), gate.passed_over.len()), (Some("s1"), 0));
        assert!(s.graphs().unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }
}
