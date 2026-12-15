//! Column rules in the store (IKE-332, docs/v1-8-column-rules-spec.md 12.3, 12.5, 12.8): the rows of `column_rules` and the owner's reads and
//! writes of them. The store holds the rule's body as the text the caller made (`{workflow, prompt, rule}`) and never reads it.
//!
//! A save writes `repo`, `status`, `body` and `updated_at` only, so no save can bring an approval back: the approval columns (`rule_hash`,
//! `rule_content`, `approved_by`, `approved_at`, `fence_void`) are written by `column_rule_approve`, taken back by `column_rule_withdraw` and by
//! V1-7's fence void (`fence_void` in `switch.rs`, which has the same compare-and-set). The audit rows of the three owner's writes are in the same
//! transaction as the write.
//!
//! No caller exists yet: R1a-wire (the commands) and R1b (the trigger) are the next tasks of V1-8.
#![allow(dead_code)] // R1a-wire is the first caller of everything here; remove with it
use super::*;

/// One rule as it is stored.
#[derive(Clone, Debug, PartialEq)]
pub(in crate::host) struct ColumnRuleRow {
    pub id: String,
    pub repo: String,
    /// `todo`, `doing` or `review`: the caller checks it; the store keeps what it is given.
    pub status: String,
    pub body: String,
    /// What the owner approved (NULL: waiting).
    pub rule_hash: Option<String>,
    pub rule_content: Option<String>,
    /// The Desktop key's fingerprint.
    pub approved_by: Option<String>,
    pub approved_at: Option<String>,
    /// When V1-7's fence took the approval back; only an approval clears it.
    pub fence_void: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// What `column_rule_save` did.
#[allow(clippy::large_enum_variant)] // a one-shot answer, never stored or collected
#[derive(Debug, PartialEq)]
pub(in crate::host) enum RuleSaved {
    Saved(ColumnRuleRow),
    /// Another rule has this repo and status (D2).
    Duplicate,
    /// A new rule, and the host already holds `max`.
    TooMany,
    /// An update of an id that is not there.
    NotFound,
}

const COLUMNS: &str = "id, repo, status, body, rule_hash, rule_content, approved_by, approved_at, fence_void, created_at, updated_at";

fn read(r: &Row) -> rusqlite::Result<ColumnRuleRow> {
    Ok(ColumnRuleRow {
        id: r.get(0)?,
        repo: r.get(1)?,
        status: r.get(2)?,
        body: r.get(3)?,
        rule_hash: r.get(4)?,
        rule_content: r.get(5)?,
        approved_by: r.get(6)?,
        approved_at: r.get(7)?,
        fence_void: r.get(8)?,
        created_at: r.get(9)?,
        updated_at: r.get(10)?,
    })
}

fn get_in(c: &Connection, id: &str) -> Result<Option<ColumnRuleRow>, String> {
    c.query_row(&format!("SELECT {COLUMNS} FROM column_rules WHERE id = ?1"), [id], read).optional().map_err(db_err)
}

impl Store {
    pub(in crate::host) fn column_rule_get(&self, id: &str) -> Result<Option<ColumnRuleRow>, String> {
        get_in(&self.conn.lock().unwrap(), id)
    }

    /// The rules of one repo, or of every repo, oldest first.
    pub(in crate::host) fn column_rules(&self, repo: Option<&str>) -> Result<Vec<ColumnRuleRow>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare(&format!("SELECT {COLUMNS} FROM column_rules WHERE (?1 IS NULL OR repo = ?1) ORDER BY rowid")).map_err(db_err)?;
        let rows = st.query_map([repo], read).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// The latest refused trigger under a rule: the Việc, the reason word and the time, only while that Việc is still at the revision of the move
    /// the refusal answered (Q31: the next move clears the line with no write). One read, by SQL.
    pub(in crate::host) fn column_rule_refused(&self, rule_id: &str) -> Result<Option<(String, String, String)>, String> {
        self.conn
            .lock()
            .unwrap()
            .query_row(
                "SELECT f.item_id, f.reason, f.at FROM column_rule_refusals f JOIN work_items w ON w.id = f.item_id AND w.rev = f.rev WHERE f.rule_id = ?1 ORDER BY f.at DESC, f.item_id LIMIT 1",
                [rule_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(db_err)
    }

    /// Saves a rule: `id` None makes a new one (`cr-…`, never a monitor's `hm-…`, D10), Some updates it. Only `repo`, `status`, `body` and
    /// `updated_at` change on an update, never an approval column. One rule per repo and status, and at most `max` rules on the host, checked in
    /// the same transaction as the write.
    pub(in crate::host) fn column_rule_save(&self, id: Option<&str>, repo: &str, status: &str, body: &str, max: usize) -> Result<RuleSaved, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let taken: bool = tx.query_row("SELECT EXISTS (SELECT 1 FROM column_rules WHERE repo = ?1 AND status = ?2 AND id <> ?3)", params![repo, status, id.unwrap_or("")], |r| r.get(0)).map_err(db_err)?;
        if taken {
            return Ok(RuleSaved::Duplicate);
        }
        let now = now_iso();
        let id = match id {
            Some(id) => {
                if tx.execute("UPDATE column_rules SET repo = ?2, status = ?3, body = ?4, updated_at = ?5 WHERE id = ?1", params![id, repo, status, body, now]).map_err(db_err)? == 0 {
                    return Ok(RuleSaved::NotFound);
                }
                id.to_string()
            }
            None => {
                let n: i64 = tx.query_row("SELECT COUNT(*) FROM column_rules", [], |r| r.get(0)).map_err(db_err)?;
                if n >= max as i64 {
                    return Ok(RuleSaved::TooMany);
                }
                let id = new_id("cr")?;
                tx.execute("INSERT INTO column_rules (id, repo, status, body, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)", params![id, repo, status, body, now]).map_err(db_err)?;
                id
            }
        };
        let row = get_in(&tx, &id)?.ok_or_else(|| "host.db: the rule just written is not there".to_string())?;
        tx.commit().map_err(db_err)?;
        Ok(RuleSaved::Saved(row))
    }

    /// The Desktop's approval: the hash, the content hash and the approver in one `UPDATE` that also clears `fence_void` (the only way a voided rule
    /// holds again), and the row `column_rule.approved` in the same transaction. The row opens (class `Refused`): a `Signer` that cannot write it
    /// fails the approval and nothing changes. `None`: the rule is not there. `decider_id` is the Desktop key's fingerprint.
    pub(in crate::host) fn column_rule_approve(&self, id: &str, rule_hash: &str, rule_content: &str, decider_id: &str, s: &Signer) -> Result<Option<ColumnRuleRow>, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let n = tx
            .execute("UPDATE column_rules SET rule_hash = ?2, rule_content = ?3, approved_by = ?4, approved_at = ?5, fence_void = NULL WHERE id = ?1", params![id, rule_hash, rule_content, decider_id, now_iso()])
            .map_err(db_err)?;
        if n == 0 {
            return Ok(None);
        }
        if let Err(e) = append(&tx, &NewRow::new("column_rule.approved", "desktop", Some(decider_id), "column_rule", id), s) {
            drop(tx);
            s.abandon();
            return Err(e);
        }
        let row = get_in(&tx, id)?;
        commit(tx, s)?;
        Ok(row)
    }

    /// Turning a rule off (PM decision T: the approval is taken back and the rule is `waiting`) or deleting it (the row and its refusals), with the
    /// stop-class row `column_rule.disabled` or `column_rule.deleted` in the same transaction. A rule that goes does not wait for the audit: when
    /// the row cannot be written the transaction is run again without it and the answer says so. `None`: the rule is not there; `Some(audit_failed)`.
    pub(in crate::host) fn column_rule_withdraw(&self, id: &str, delete: bool, decider_id: &str, s: &Signer) -> Result<Option<bool>, String> {
        let mut c = self.conn.lock().unwrap();
        let mut audit_failed = false;
        loop {
            let tx = c.transaction().map_err(db_err)?;
            let n = if delete {
                tx.execute("DELETE FROM column_rule_refusals WHERE rule_id = ?1", [id]).map_err(db_err)?;
                tx.execute("DELETE FROM column_rules WHERE id = ?1", [id]).map_err(db_err)?
            } else {
                tx.execute("UPDATE column_rules SET rule_hash = NULL, rule_content = NULL, approved_by = NULL, approved_at = NULL, fence_void = NULL WHERE id = ?1", [id]).map_err(db_err)?
            };
            if n == 0 {
                return Ok(None);
            }
            if !audit_failed {
                let kind = if delete { "column_rule.deleted" } else { "column_rule.disabled" };
                if append(&tx, &NewRow::new(kind, "desktop", Some(decider_id), "column_rule", id), s).is_err() {
                    drop(tx);
                    s.abandon();
                    audit_failed = true;
                    continue;
                }
            }
            commit(tx, s)?;
            return Ok(Some(audit_failed));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn open(name: &str) -> (Store, PathBuf) {
        let d = std::env::temp_dir().join(format!("iketerm-store-column-rules-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        (Store::open(&d).unwrap(), d)
    }

    fn save(s: &Store, repo: &str, status: &str) -> ColumnRuleRow {
        match s.column_rule_save(None, repo, status, r#"{"workflow":"wf-1"}"#, 50).unwrap() {
            RuleSaved::Saved(r) => r,
            other => panic!("not saved: {other:?}"),
        }
    }

    fn kinds(s: &Store) -> Vec<String> {
        s.audit_rows().unwrap().into_iter().map(|r| r.kind).collect()
    }

    #[test]
    fn a_new_rule_is_waiting_has_a_cr_id_and_is_listed_by_repo() {
        let (s, d) = open("new");
        let a = save(&s, "/r1", "doing");
        let b = save(&s, "/r2", "doing");
        assert!(a.id.starts_with("cr-") && !a.id.starts_with("hm-") && a.id != b.id, "{}", a.id);
        assert_eq!((a.rule_hash.clone(), a.rule_content.clone(), a.approved_by.clone(), a.approved_at.clone(), a.fence_void.clone()), (None, None, None, None, None));
        assert_eq!(s.column_rule_get(&a.id).unwrap(), Some(a.clone()));
        assert_eq!(s.column_rule_get("cr-none").unwrap(), None);
        assert_eq!(s.column_rules(None).unwrap().into_iter().map(|r| r.id).collect::<Vec<_>>(), [a.id.clone(), b.id.clone()], "every repo, oldest first");
        assert_eq!(s.column_rules(Some("/r2")).unwrap().into_iter().map(|r| r.id).collect::<Vec<_>>(), [b.id]);
        assert!(s.column_rules(Some("/none")).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_save_changes_the_body_and_never_the_approval() {
        let (s, d) = open("save-keeps");
        let a = save(&s, "/r", "doing");
        s.column_rule_approve(&a.id, "hash", "content", "fp", &Signer::test()).unwrap().unwrap();
        let RuleSaved::Saved(u) = s.column_rule_save(Some(&a.id), "/r", "review", r#"{"workflow":"wf-2"}"#, 50).unwrap() else { panic!("not saved") };
        assert_eq!((u.status.as_str(), u.body.as_str()), ("review", r#"{"workflow":"wf-2"}"#));
        assert_eq!((u.rule_hash.as_deref(), u.rule_content.as_deref(), u.approved_by.as_deref()), (Some("hash"), Some("content"), Some("fp")), "the approval stays as it was written");
        assert_eq!((u.id, u.created_at), (a.id, a.created_at));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn one_rule_per_repo_and_status_at_most_the_limit_and_an_unknown_id_is_not_found() {
        let (s, d) = open("limits");
        let a = save(&s, "/r", "doing");
        let b = save(&s, "/r", "review");
        assert_eq!(s.column_rule_save(None, "/r", "doing", "{}", 50).unwrap(), RuleSaved::Duplicate);
        assert_eq!(s.column_rule_save(Some(&b.id), "/r", "doing", "{}", 50).unwrap(), RuleSaved::Duplicate, "an update onto another rule's place");
        assert!(matches!(s.column_rule_save(Some(&a.id), "/r", "doing", "{}", 50).unwrap(), RuleSaved::Saved(_)), "a rule keeps its own place");
        assert_eq!(s.column_rule_save(None, "/r2", "doing", "{}", 2).unwrap(), RuleSaved::TooMany, "the host holds two already");
        assert!(matches!(s.column_rule_save(None, "/r2", "doing", "{}", 3).unwrap(), RuleSaved::Saved(_)));
        assert_eq!(s.column_rule_save(Some("cr-none"), "/r3", "doing", "{}", 50).unwrap(), RuleSaved::NotFound);
        assert_eq!(s.column_rules(None).unwrap().len(), 3, "a refusal writes nothing");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_approval_stores_the_hashes_and_the_approver_and_writes_one_row_that_opens() {
        let (s, d) = open("approve");
        let a = save(&s, "/r", "doing");
        let row = s.column_rule_approve(&a.id, "hash", "content", "fp-desktop", &Signer::test()).unwrap().unwrap();
        assert_eq!((row.rule_hash.as_deref(), row.rule_content.as_deref(), row.approved_by.as_deref()), (Some("hash"), Some("content"), Some("fp-desktop")));
        assert!(row.approved_at.is_some() && row.fence_void.is_none());
        assert_eq!(s.column_rule_get(&a.id).unwrap(), Some(row));
        let rows = s.audit_rows().unwrap();
        assert_eq!(rows.len(), 1);
        let r = &rows[0];
        assert_eq!((r.kind.as_str(), r.actor.as_str(), r.decider_id.as_deref(), r.target_kind.as_str(), r.target_id.as_str(), r.outcome.as_deref(), r.keyed), ("column_rule.approved", "desktop", Some("fp-desktop"), "column_rule", a.id.as_str(), None, true));
        assert!(s.column_rule_approve("cr-none", "h", "c", "fp", &Signer::test()).unwrap().is_none());
        assert_eq!(kinds(&s), ["column_rule.approved"], "an unknown rule writes no row");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The error case: an approval opens, so a `Signer` with no key refuses it and the rule stays as it was.
    #[test]
    fn an_approval_that_the_audit_cannot_keep_is_refused_and_leaves_the_rule_waiting() {
        let (s, d) = open("approve-refused");
        let a = save(&s, "/r", "doing");
        let why = s.column_rule_approve(&a.id, "hash", "content", "fp", &Signer::test_unchained()).unwrap_err();
        assert!(why.starts_with("host.db"), "{why}");
        let row = s.column_rule_get(&a.id).unwrap().unwrap();
        assert_eq!((row.rule_hash, row.rule_content, row.approved_by, row.approved_at), (None, None, None, None));
        assert!(kinds(&s).is_empty());
        s.fail_audit_for_tests(true);
        assert!(s.column_rule_approve(&a.id, "hash", "content", "fp", &Signer::test()).is_err(), "a row that cannot be written fails the approval");
        s.fail_audit_for_tests(false);
        assert_eq!(s.column_rule_get(&a.id).unwrap().unwrap().rule_hash, None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn turning_a_rule_off_takes_the_approval_back_with_a_stop_row_even_with_no_key() {
        let (s, d) = open("off");
        let a = save(&s, "/r", "doing");
        s.column_rule_approve(&a.id, "hash", "content", "fp", &Signer::test()).unwrap().unwrap();
        s.conn.lock().unwrap().execute("UPDATE column_rules SET fence_void = 'x' WHERE id = ?1", [&a.id]).unwrap();
        assert_eq!(s.column_rule_withdraw(&a.id, false, "fp", &Signer::test_unchained()).unwrap(), Some(false));
        let row = s.column_rule_get(&a.id).unwrap().unwrap();
        assert_eq!((row.rule_hash, row.rule_content, row.approved_by, row.approved_at, row.fence_void), (None, None, None, None, None), "waiting again; the rule itself stays");
        assert_eq!(row.body, a.body);
        let rows = s.audit_rows().unwrap();
        assert_eq!((rows[1].kind.as_str(), rows[1].keyed, rows[1].decider_id.as_deref(), rows[1].target_id.as_str()), ("column_rule.disabled", false, Some("fp"), a.id.as_str()));
        assert_eq!(s.column_rule_withdraw("cr-none", false, "fp", &Signer::test()).unwrap(), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_rule_that_goes_does_not_wait_for_a_row_that_cannot_be_written() {
        let (s, d) = open("off-no-row");
        let a = save(&s, "/r", "doing");
        let b = save(&s, "/r", "review");
        for r in [&a, &b] {
            s.column_rule_approve(&r.id, "hash", "content", "fp", &Signer::test()).unwrap().unwrap();
        }
        s.fail_audit_for_tests(true);
        assert_eq!(s.column_rule_withdraw(&a.id, false, "fp", &Signer::test()).unwrap(), Some(true), "turned off, the row said to be missing");
        assert_eq!(s.column_rule_withdraw(&b.id, true, "fp", &Signer::test()).unwrap(), Some(true));
        s.fail_audit_for_tests(false);
        assert_eq!(s.column_rule_get(&a.id).unwrap().unwrap().rule_hash, None);
        assert_eq!(s.column_rule_get(&b.id).unwrap(), None);
        assert_eq!(kinds(&s), ["column_rule.approved", "column_rule.approved"], "no stop row was written");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn deleting_a_rule_removes_it_and_its_refusals_and_writes_a_stop_row() {
        let (s, d) = open("delete");
        let a = save(&s, "/r", "doing");
        let b = save(&s, "/r", "review");
        {
            let c = s.conn.lock().unwrap();
            for (item, rule) in [("wi-1", &a.id), ("wi-2", &b.id)] {
                c.execute("INSERT INTO column_rule_refusals (item_id, rule_id, rev, reason, at) VALUES (?1, ?2, 1, 'hour_cap', 'x')", params![item, rule]).unwrap();
            }
        }
        assert_eq!(s.column_rule_withdraw(&a.id, true, "fp", &Signer::test_unchained()).unwrap(), Some(false));
        assert_eq!(s.column_rule_get(&a.id).unwrap(), None);
        assert_eq!(s.column_rule_get(&b.id).unwrap().unwrap().id, b.id, "another rule stays");
        let left: Vec<String> = s.conn.lock().unwrap().prepare("SELECT item_id FROM column_rule_refusals").unwrap().query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect();
        assert_eq!(left, ["wi-2"], "its refusal went with it, the other rule's stays");
        assert_eq!(kinds(&s), ["column_rule.deleted"]);
        assert_eq!(s.column_rule_withdraw(&a.id, true, "fp", &Signer::test()).unwrap(), None, "the second delete finds nothing and writes no row");
        assert_eq!(kinds(&s).len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_latest_refusal_shows_only_while_the_viec_is_at_the_revision_of_the_move_it_answered() {
        let (s, d) = open("refused");
        let a = save(&s, "/r", "doing");
        {
            let c = s.conn.lock().unwrap();
            for (id, rev) in [("wi-1", 2), ("wi-2", 1)] {
                c.execute("INSERT INTO work_items (id, key, type, title, status, rev, decided_by, decider_id, decided_at, created_at, updated_at) VALUES (?1, ?1, 'task', 't', 'doing', ?2, 'desktop', 'fp', 'x', 'x', 'x')", params![id, rev]).unwrap();
            }
            c.execute("INSERT INTO column_rule_refusals (item_id, rule_id, rev, reason, at) VALUES ('wi-1', ?1, 2, 'stopped', '2026-12-14T10:00:00Z')", [&a.id]).unwrap();
            c.execute("INSERT INTO column_rule_refusals (item_id, rule_id, rev, reason, at) VALUES ('wi-2', ?1, 1, 'hour_cap', '2026-12-14T11:00:00Z')", [&a.id]).unwrap();
        }
        assert_eq!(s.column_rule_refused(&a.id).unwrap(), Some(("wi-2".into(), "hour_cap".into(), "2026-12-14T11:00:00Z".into())), "the newest");
        s.conn.lock().unwrap().execute("UPDATE work_items SET rev = 2 WHERE id = 'wi-2'", []).unwrap();
        assert_eq!(s.column_rule_refused(&a.id).unwrap(), Some(("wi-1".into(), "stopped".into(), "2026-12-14T10:00:00Z".into())), "wi-2 moved on: its line is gone, the older one of the other Việc shows");
        s.conn.lock().unwrap().execute("UPDATE work_items SET rev = 3 WHERE id = 'wi-1'", []).unwrap();
        assert_eq!(s.column_rule_refused(&a.id).unwrap(), None);
        assert_eq!(s.column_rule_refused("cr-none").unwrap(), None);
        let _ = std::fs::remove_dir_all(&d);
    }
}
