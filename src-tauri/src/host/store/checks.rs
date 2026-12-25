//! Check lists in the store (V4-1, IKE-411, docs/v4-quality-gates-spec.md 11.2): the rows of `check_lists`. The store keeps the body and the hash
//! as the caller made them and reads neither. A row is written by a save that approves (`check_list_save`), loses its approval to the fence
//! (`fence_void` in `switch.rs`) and goes by `check_list_remove`; nothing else writes it. Each audit row is in the transaction of its write.
use super::*;

/// One list as it is stored.
#[derive(Clone, Debug, PartialEq)]
pub(in crate::host) struct CheckRow {
    pub id: String,
    /// The path of the repo's main worktree.
    pub repo: String,
    /// The creation time of that folder at the approval; `None`: the system gives none.
    pub repo_made: Option<String>,
    pub body: String,
    /// What the question said.
    pub can_fence: bool,
    /// `None`: the approval was taken back.
    pub approved_hash: Option<String>,
    pub approved_at: String,
    /// When the fence took the approval back.
    pub fence_void: Option<String>,
}

/// What a save writes of an approval.
pub(in crate::host) struct CheckApproval<'a> {
    pub repo: &'a str,
    pub repo_made: Option<&'a str>,
    pub body: &'a str,
    pub can_fence: bool,
    pub hash: &'a str,
    /// The Desktop key's fingerprint.
    pub by: &'a str,
}

const COLUMNS: &str = "id, repo, repo_made, body, can_fence, approved_hash, approved_at, fence_void";

/// A body that is no text (a damaged row) reads as an empty one, which is no list: it must not take the other rows with it.
fn row_of(r: &rusqlite::Row) -> rusqlite::Result<CheckRow> {
    Ok(CheckRow { id: r.get(0)?, repo: r.get(1)?, repo_made: r.get(2)?, body: r.get(3).unwrap_or_default(), can_fence: r.get(4)?, approved_hash: r.get(5)?, approved_at: r.get(6)?, fence_void: r.get(7)? })
}

impl Store {
    /// Every list, by path; with `repo`, the one of exactly that stored path.
    pub(in crate::host) fn check_lists(&self, repo: Option<&str>) -> Result<Vec<CheckRow>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare(&format!("SELECT {COLUMNS} FROM check_lists WHERE ?1 IS NULL OR repo = ?1 ORDER BY repo")).map_err(db_err)?;
        let rows = st.query_map([repo], row_of).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// Saves and approves the list of a repo, with the audit row `check_list.approved` whose `to_state` is the hash. The row opens (class
    /// `Refused`): a `Signer` that cannot write it fails the save and nothing changes. `None`: a new list and the host already holds `max`.
    pub(in crate::host) fn check_list_save(&self, a: &CheckApproval, max: usize, s: &Signer) -> Result<Option<CheckRow>, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let held: Option<String> = tx.query_row("SELECT id FROM check_lists WHERE repo = ?1", [a.repo], |r| r.get(0)).optional().map_err(db_err)?;
        let id = match held {
            Some(id) => id,
            None => {
                let n: i64 = tx.query_row("SELECT COUNT(*) FROM check_lists", [], |r| r.get(0)).map_err(db_err)?;
                if n >= max as i64 {
                    return Ok(None);
                }
                new_id("cl")?
            }
        };
        tx.execute(
            "INSERT INTO check_lists (id, repo, repo_made, body, can_fence, approved_hash, approved_by, approved_at, fence_void) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL) \
             ON CONFLICT(id) DO UPDATE SET repo_made = ?3, body = ?4, can_fence = ?5, approved_hash = ?6, approved_by = ?7, approved_at = ?8, fence_void = NULL",
            params![id, a.repo, a.repo_made, a.body, a.can_fence, a.hash, a.by, now_iso()],
        )
        .map_err(db_err)?;
        let audit = NewRow { to_state: Some(a.hash.to_string()), ..NewRow::new("check_list.approved", "desktop", Some(a.by), "check_list", &id) };
        if let Err(e) = append(&tx, &audit, s) {
            drop(tx);
            s.abandon();
            return Err(e);
        }
        let row = tx.query_row(&format!("SELECT {COLUMNS} FROM check_lists WHERE id = ?1"), [&id], row_of).map_err(db_err)?;
        commit(tx, s)?;
        Ok(Some(row))
    }

    /// Removes the list of exactly the stored path `repo`, with the stop-class row `check_list.removed`. A list that goes does not wait for
    /// the audit: when the row cannot be written the transaction is run again without it. `Some((id, audit_failed))`; `None`: no such list.
    pub(in crate::host) fn check_list_remove(&self, repo: &str, by: &str, s: &Signer) -> Result<Option<(String, bool)>, String> {
        let mut c = self.conn.lock().unwrap();
        let mut audit_failed = false;
        loop {
            let tx = c.transaction().map_err(db_err)?;
            let Some(id) = tx.query_row("SELECT id FROM check_lists WHERE repo = ?1", [repo], |r| r.get::<_, String>(0)).optional().map_err(db_err)? else { return Ok(None) };
            tx.execute("DELETE FROM check_lists WHERE id = ?1", [&id]).map_err(db_err)?;
            if !audit_failed && append(&tx, &NewRow::new("check_list.removed", "desktop", Some(by), "check_list", &id), s).is_err() {
                drop(tx);
                s.abandon();
                audit_failed = true;
                continue;
            }
            commit(tx, s)?;
            return Ok(Some((id, audit_failed)));
        }
    }
}
