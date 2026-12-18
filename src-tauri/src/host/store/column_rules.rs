//! Column rules in the store (IKE-332, docs/v1-8-column-rules-spec.md 12.3, 12.5, 12.8): the rows of `column_rules` and the owner's reads and
//! writes of them. The store holds the rule's body as the text the caller made (`{workflow, prompt, rule}`) and never reads it.
//!
//! A save writes `repo`, `status`, `body` and `updated_at` only, so no save can bring an approval back: the approval columns (`rule_hash`,
//! `rule_content`, `approved_by`, `approved_at`, `fence_void`) are written by `column_rule_approve`, taken back by `column_rule_withdraw` and by
//! V1-7's fence void (`fence_void` in `switch.rs`, which has the same compare-and-set). The audit rows of the three owner's writes are in the same
//! transaction as the write.
//!
//! The callers are `host/tasks/column_rules.rs` (the commands, R1a-wire and the trigger, R1b).
//!
//! The trigger's compare (R1b, 12.6) is `rule_expect_in`: what a start by a rule was decided on, read again in one place under the start lock
//! and once more inside the run's insert transaction. Its answers are seven fixed texts, which the engine reads back by equality (`rule_word`).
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

/// What a column rule's start was decided on (V1-8, 12.6). Built once by the trigger from what it read, compared by `rule_expect_in`.
#[derive(Clone, Debug)]
pub(in crate::host) struct RuleExpect {
    pub rule: String,
    pub item: String,
    /// The rule's repo, which the Việc must still have.
    pub repo: String,
    /// `todo`, `doing` or `review`: the status the Việc must still be in, and the rule's.
    pub status: String,
    /// The Việc's revision after the move, and the revision the Desktop showed when it moved.
    pub rev: u32,
    pub shown_rev: u32,
    /// The rule as it was approved: its body, the hash of repo, status and body, and the content hash of its workflow and roles.
    pub body: String,
    pub hash: String,
    pub content: String,
    pub per_hour: u32,
}

/// The seven refusals of `rule_expect_in`, as fixed texts (compared by equality, as V1-7 compares `stopped_text()`), each with the reason word the
/// card shows. `RULE_MOVED` has none: a Việc that moved on is answered by the trigger of its own move.
pub(in crate::host) const RULE_MOVED: &str = "the Việc moved on: a later move answers for itself";
pub(in crate::host) const RULE_GATE: &str = "the Việc is not in the rule's repo any more";
pub(in crate::host) const RULE_GIVEN: &str = "the Việc was given by hand and this move follows the give";
pub(in crate::host) const RULE_BUSY: &str = "a Lượt giao or a run of the Việc is going";
pub(in crate::host) const RULE_CAP: &str = "the rule has used its runs of the hour";
pub(in crate::host) const RULE_FOLDER: &str = "a run still works in the folder";
pub(in crate::host) const RULE_REVOKED: &str = "the rule is not approved as it is";

/// The two words a column rule stores when a start is refused because of an agent's definition (V2-2, AC71): not available (draft, configured,
/// paused, terminated, unreadable), and over the ceiling (the request outside it, or a model the Grant refuses). A rule never carries `agents`, so an
/// unreadable repo agent file cannot make `agent_ceiling` for a rule. Read from a typed error, never from a localised text, which names the Role
/// and so can never match. Today's card shows its generic line for them: no `src/` change.
pub(in crate::host) const RULE_AGENT_OFF: &str = "agent_off";
pub(in crate::host) const RULE_AGENT_CEILING: &str = "agent_ceiling";

/// The reason word of a refusal text of `rule_expect_in`; `Some("")` for `RULE_MOVED` (no line), `None` for any other text.
pub(in crate::host) fn rule_word(text: &str) -> Option<&'static str> {
    [(RULE_MOVED, ""), (RULE_GATE, "item_gate"), (RULE_GIVEN, "given"), (RULE_BUSY, "item_busy"), (RULE_CAP, "hour_cap"), (RULE_FOLDER, "folder_busy"), (RULE_REVOKED, "void")].into_iter().find(|(t, _)| *t == text).map(|(_, w)| w)
}

/// Whether the Việc's last Desktop give still stands as the follow-up of this move (D16): the stored mark is this revision, its Lượt giao is still
/// linked to this Việc, and neither it nor a run on it is cancelled. An unlink or a cancel ends it with no write, so every path that does them is covered.
pub(in crate::host) fn given_holds_in(c: &Connection, item: &str, shown_rev: u32) -> Result<bool, String> {
    c.query_row(
        "SELECT EXISTS (SELECT 1 FROM work_items w JOIN tasks t ON t.id = w.given_task AND t.work_item_id = w.id \
          WHERE w.id = ?1 AND w.given_rev = ?2 AND t.desired <> 'cancelled' \
            AND NOT EXISTS (SELECT 1 FROM wf_runs r WHERE r.task_id = t.id AND r.state = 'cancelled'))",
        params![item, shown_rev],
        |r| r.get::<_, i64>(0),
    )
    .map(|n| n != 0)
    .map_err(db_err)
}

/// The compare of a start by a column rule, in this order; `Ok(None)` holds, `Ok(Some(text))` is the first refusal. It reads and writes nothing else.
/// Called under the start lock before the root is made, and again inside the run's insert transaction, where it is the authority (S1, S2): the
/// Việc is still in the rule's status at the move's revision and still decided by the Desktop, still in the rule's repo, not the follow-up of a
/// give; the rule still has the approved body, hashes and content and no fence void; the hour's count and the folder are under their limits; and
/// nothing of the Việc is going.
pub(in crate::host) fn rule_expect_in(c: &Connection, e: &RuleExpect) -> Result<Option<&'static str>, String> {
    let row: Option<(String, i64, Option<String>)> = c
        .query_row("SELECT status, rev, repo FROM work_items WHERE id = ?1 AND decided_by = 'desktop'", [&e.item], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()
        .map_err(db_err)?;
    let Some((status, rev, repo)) = row else { return Ok(Some(RULE_MOVED)) };
    if status != e.status || rev != i64::from(e.rev) {
        return Ok(Some(RULE_MOVED));
    }
    if repo.as_deref() != Some(e.repo.as_str()) {
        return Ok(Some(RULE_GATE));
    }
    if e.status == "doing" && given_holds_in(c, &e.item, e.shown_rev)? {
        return Ok(Some(RULE_GIVEN));
    }
    match get_in(c, &e.rule)? {
        Some(r) if r.repo == e.repo && r.status == e.status && r.body == e.body && r.rule_hash.as_deref() == Some(e.hash.as_str()) && r.rule_content.as_deref() == Some(e.content.as_str()) && r.fence_void.is_none() => {}
        _ => return Ok(Some(RULE_REVOKED)),
    }
    let hour_ago = crate::host::time::iso(std::time::SystemTime::now() - std::time::Duration::from_secs(3600));
    if super::runs_by_in(c, &format!("rule:{}", e.rule), &hour_ago)? >= e.per_hour as usize {
        return Ok(Some(RULE_CAP));
    }
    if super::item_view::item_busy_in(c, &e.item)? {
        return Ok(Some(RULE_BUSY));
    }
    if super::runs_going_in_in(c, &e.repo)? > 0 {
        return Ok(Some(RULE_FOLDER));
    }
    Ok(None)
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

    /// `rule_expect_in` on the store's own hold: the compare a start makes under the start lock, before it makes its root.
    pub(in crate::host) fn rule_expect(&self, e: &RuleExpect) -> Result<Option<&'static str>, String> {
        rule_expect_in(&self.conn.lock().unwrap(), e)
    }

    /// Whether a Việc has work going on, as V1-6's statement answers it (Q29 = c). The trigger reads it inside `rule_expect`; the tests read it here.
    #[cfg(test)]
    pub(in crate::host) fn item_busy(&self, id: &str) -> Result<bool, String> {
        super::item_view::item_busy_in(&self.conn.lock().unwrap(), id)
    }

    /// Whether the Desktop's give of this Việc still stands as the follow-up of the move that was made at `shown_rev` (D16).
    pub(in crate::host) fn item_given(&self, item: &str, shown_rev: u32) -> Result<bool, String> {
        given_holds_in(&self.conn.lock().unwrap(), item, shown_rev)
    }

    /// The late read of a rule's approval: gone, never approved, or taken back by the fence (the authority, read right before the run is made).
    pub(in crate::host) fn column_rule_void_now(&self, id: &str) -> Result<bool, String> {
        Ok(get_in(&self.conn.lock().unwrap(), id)?.is_none_or(|r| r.rule_hash.is_none() || r.fence_void.is_some()))
    }

    /// Keeps the reason line of a refused trigger: one line for each Việc, the newest (Q31). `rev` is the revision of the move it answers, so the
    /// card shows it only while the Việc is still at that revision.
    pub(in crate::host) fn column_rule_refuse(&self, rule_id: &str, item_id: &str, rev: u32, reason: &str) -> Result<(), String> {
        self.conn
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO column_rule_refusals (item_id, rule_id, rev, reason, at) VALUES (?1, ?2, ?3, ?4, ?5) \
                 ON CONFLICT(item_id) DO UPDATE SET rule_id = excluded.rule_id, rev = excluded.rev, reason = excluded.reason, at = excluded.at",
                params![item_id, rule_id, rev, reason, now_iso()],
            )
            .map(|_| ())
            .map_err(db_err)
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
    use crate::host::store::{NewRun, RunItemLink};
    use crate::host_proto::{ItemStatus, ItemType};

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

    // ---- R1b: the compare of a start by a column rule, `rule_expect_in` through `wfrun_create_linked` (AC12, AC34), one test per outcome, each on rows
    // edited by SQL: no thread, no runtime, no clock but the store's own. ----

    /// A store with one Việc in Đang làm at revision 2 (decided by the Desktop), one approved rule on (`/tmp/r`, doing), and a root Lượt giao in `/tmp/r`
    /// that is linked to nothing.
    struct World {
        s: Store,
        d: PathBuf,
        item: String,
        rule: ColumnRuleRow,
        task: String,
        /// A root Lượt giao in another folder, for the run rows that are seeded and must not hold this one.
        elsewhere: String,
    }

    impl Drop for World {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.d);
        }
    }

    fn world(name: &str) -> World {
        let (s, d) = open(name);
        let k = Signer::test();
        let n = NewItem { title: "v".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: ItemStatus::Todo, parent: None, priority: 0, labels: vec![], assignee: None, source: None, repo: Some("/tmp/r".into()), target: None };
        let item = s.item_create(&n, "desktop", "fp", &k).unwrap().id;
        s.conn.lock().unwrap().execute("UPDATE work_items SET status = 'doing', rev = 2 WHERE id = ?1", [&item]).unwrap();
        let rule = save(&s, "/tmp/r", "doing");
        let rule = s.column_rule_approve(&rule.id, "hash", "content", "fp", &k).unwrap().unwrap();
        let task = s.task_create(&NewTask { title: "root".into(), prompt: "p".into(), cwd: "/tmp/r".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap().id;
        let elsewhere = s.task_create(&NewTask { title: "else".into(), prompt: "p".into(), cwd: "/tmp/elsewhere".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap().id;
        World { s, d, item, rule, task, elsewhere }
    }

    impl World {
        fn expect(&self) -> RuleExpect {
            RuleExpect { rule: self.rule.id.clone(), item: self.item.clone(), repo: "/tmp/r".into(), status: "doing".into(), rev: 2, shown_rev: 1, body: self.rule.body.clone(), hash: "hash".into(), content: "content".into(), per_hour: 1 }
        }

        fn sql(&self, sql: &str, p: impl rusqlite::Params) {
            self.s.conn.lock().unwrap().execute(sql, p).unwrap();
        }

        fn n(&self, sql: &str) -> i64 {
            self.s.conn.lock().unwrap().query_row(sql, [], |r| r.get(0)).unwrap()
        }

        /// A run row as seeded by SQL: `by` decided it, `ended` says whether it is over, and its root is `task`.
        fn seed_run(&self, id: &str, by: &str, task: &str, ended: bool) {
            self.sql(
                "INSERT INTO wf_runs (id, workflow_id, name, snapshot, task_id, state, ticket, trace, decided_by, created_at, ended_at) VALUES (?1, 'wf-1', 'n', '{}', ?2, ?3, '', '{}', ?4, ?5, ?6)",
                params![id, task, if ended { "done" } else { "running" }, by, now_iso(), ended.then(now_iso)],
            );
        }

        /// The start's insert, as `wfrun_start_in` makes it for a rule: the link names the rule as the decider.
        fn start(&self, e: &RuleExpect) -> Result<WorkflowRun, String> {
            let by = format!("rule:{}", self.rule.id);
            let n = NewRun { workflow_id: "wf-1", name: "n", snapshot: "{}", task_id: &self.task, ticket: "VIEC-1", decided_by: &by, origin: None, settings: "{}", stages: &[] };
            self.s.wfrun_create_linked(&n, Some(&RunItemLink { item: &self.item, by: &by, decider_id: &self.rule.id, rule: Some(e) }), &[], &Signer::test())
        }
    }

    fn refused(w: &World, what: &str, want: &str) {
        let e = w.expect();
        assert_eq!(w.start(&e).unwrap_err(), want, "{what}");
        assert_eq!(w.n(&format!("SELECT COUNT(*) FROM wf_runs WHERE task_id = '{}'", w.task)), 0, "{what}: no run");
        assert_eq!(w.n(&format!("SELECT COUNT(*) FROM tasks WHERE id = '{}' AND work_item_id IS NULL", w.task)), 1, "{what}: the root is not linked");
        assert!(w.s.audit_rows().unwrap().iter().all(|r| r.kind != "wfrun.started" && r.kind != "item.linked"), "{what}: no row of a start");
    }

    #[test]
    fn a_start_whose_compare_holds_makes_the_run_links_the_root_to_the_rule_and_clears_the_reason_line() {
        let w = world("expect-ok");
        w.s.column_rule_refuse(&w.rule.id, &w.item, 2, "item_busy").unwrap();
        w.s.column_rule_refuse("cr-other", "wi-other", 2, "stopped").unwrap();
        let run = w.start(&w.expect()).unwrap();
        assert_eq!(run.decided_by, format!("rule:{}", w.rule.id));
        assert_eq!(w.s.item_of_task(&w.task).unwrap(), Some(w.item.clone()), "linked in the same transaction");
        assert_eq!(w.n(&format!("SELECT COUNT(*) FROM column_rule_refusals WHERE item_id = '{}'", w.item)), 0, "the run answers the line");
        assert_eq!(w.n("SELECT COUNT(*) FROM column_rule_refusals"), 1, "another Việc's line stays");
        let row = w.s.audit_rows().unwrap().into_iter().find(|r| r.kind == "item.linked").unwrap();
        assert_eq!((row.actor.as_str(), row.decider_id.as_deref()), (format!("rule:{}", w.rule.id).as_str(), Some(w.rule.id.as_str())));
        assert_eq!(w.n(&format!("SELECT COUNT(*) FROM work_items WHERE id = '{}' AND given_rev IS NULL AND given_task IS NULL", w.item)), 1, "a link by a rule is no give (D16)");
    }

    #[test]
    fn a_start_is_skipped_when_the_viec_is_no_longer_at_the_move_the_rule_answered() {
        for (what, sql) in [
            ("a later revision", "UPDATE work_items SET rev = 3"),
            ("another status", "UPDATE work_items SET status = 'review'"),
            ("a phone's row", "UPDATE work_items SET decided_by = 'phone:d1'"),
            ("a rule's row", "UPDATE work_items SET decided_by = 'rule:cr-x'"),
            ("no Việc", "DELETE FROM work_items"),
        ] {
            let w = world("expect-moved");
            w.sql(sql, []);
            refused(&w, what, RULE_MOVED);
            assert_eq!(rule_word(RULE_MOVED), Some(""), "no word and no line: a later move answers for itself");
        }
    }

    #[test]
    fn a_start_is_refused_when_the_repo_of_the_viec_changed_or_was_cleared() {
        for (what, sql) in [("another repo", "UPDATE work_items SET repo = '/tmp/other'"), ("no repo", "UPDATE work_items SET repo = NULL")] {
            let w = world("expect-gate");
            w.sql(sql, []);
            refused(&w, what, RULE_GATE);
        }
    }

    #[test]
    fn a_start_is_refused_while_the_give_that_this_move_follows_still_stands_and_not_after_it_is_undone() {
        let w = world("expect-given");
        let given = w.s.task_create(&NewTask { title: "given".into(), prompt: "p".into(), cwd: "/tmp/r".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap().id;
        w.sql("UPDATE tasks SET work_item_id = ?2 WHERE id = ?1", params![given, w.item]);
        w.sql("UPDATE work_items SET given_rev = 1, given_task = ?2 WHERE id = ?1", params![w.item, given]);
        refused(&w, "the give stands", RULE_GIVEN);
        // the mark is of the revision the Desktop showed: another revision is not this give's follow-up
        w.sql("UPDATE work_items SET given_rev = 7", []);
        assert_eq!(w.s.rule_expect(&w.expect()).unwrap(), None);
        w.sql("UPDATE work_items SET given_rev = 1", []);
        // the give is unlinked, cancelled, or its run is: it no longer counts, with no write of its own
        for (what, undo) in [("unlinked", "UPDATE tasks SET work_item_id = NULL WHERE id = ?1"), ("cancelled", "UPDATE tasks SET desired = 'cancelled' WHERE id = ?1")] {
            let w2 = world(&format!("expect-given-{what}"));
            let g2 = w2.s.task_create(&NewTask { title: "g".into(), prompt: "p".into(), cwd: "/tmp/r".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap().id;
            w2.sql("UPDATE tasks SET work_item_id = ?2 WHERE id = ?1", params![g2, w2.item]);
            w2.sql("UPDATE work_items SET given_rev = 1, given_task = ?2 WHERE id = ?1", params![w2.item, g2]);
            assert_eq!(w2.s.rule_expect(&w2.expect()).unwrap(), Some(RULE_GIVEN), "{what}: it stands before");
            w2.sql(undo, [&g2]);
            assert_eq!(w2.s.rule_expect(&w2.expect()).unwrap(), None, "{what}: it does not count after");
        }
        // a run of the give that was cancelled
        let w3 = world("expect-given-run");
        let g3 = w3.s.task_create(&NewTask { title: "g".into(), prompt: "p".into(), cwd: "/tmp/elsewhere".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap().id;
        w3.sql("UPDATE tasks SET work_item_id = ?2 WHERE id = ?1", params![g3, w3.item]);
        w3.sql("UPDATE work_items SET given_rev = 1, given_task = ?2 WHERE id = ?1", params![w3.item, g3]);
        w3.seed_run("wr-g3", "desktop", &g3, true);
        w3.sql("UPDATE wf_runs SET state = 'cancelled' WHERE id = 'wr-g3'", []);
        assert_eq!(w3.s.rule_expect(&w3.expect()).unwrap(), None, "a give whose run was cancelled does not count");
        w3.sql("UPDATE wf_runs SET state = 'done' WHERE id = 'wr-g3'", []);
        assert_eq!(w3.s.rule_expect(&w3.expect()).unwrap(), Some(RULE_GIVEN), "a give whose run ended on its own still stands");
    }

    #[test]
    fn a_start_is_refused_when_the_approval_was_taken_back_voided_or_is_not_the_one_the_start_was_decided_on() {
        for (what, sql) in [
            ("turned off", "UPDATE column_rules SET rule_hash = NULL, rule_content = NULL"),
            ("fence void", "UPDATE column_rules SET fence_void = 'x'"),
            ("another content", "UPDATE column_rules SET rule_content = 'other'"),
            ("another hash", "UPDATE column_rules SET rule_hash = 'other'"),
            ("another body", "UPDATE column_rules SET body = '{\"changed\":1}'"),
            ("another status", "UPDATE column_rules SET status = 'review'"),
            ("deleted", "DELETE FROM column_rules"),
        ] {
            let w = world("expect-revoked");
            w.sql(sql, []);
            refused(&w, what, RULE_REVOKED);
        }
    }

    #[test]
    fn a_start_is_refused_when_the_rule_used_its_runs_of_the_hour_counted_by_its_own_id_and_ended_runs_count() {
        let w = world("expect-cap");
        // another rule's and a monitor's runs are not this rule's
        w.seed_run("wr-1", "rule:hm-1", &w.elsewhere, true);
        w.seed_run("wr-2", "rule:cr-other", &w.elsewhere, true);
        w.seed_run("wr-3", "desktop", &w.elsewhere, true);
        assert_eq!(w.s.rule_expect(&w.expect()).unwrap(), None, "no run of this rule yet");
        w.seed_run("wr-4", &format!("rule:{}", w.rule.id), &w.elsewhere, true);
        refused(&w, "an ended run of its own", RULE_CAP);
        // an hour old is not counted
        w.sql("UPDATE wf_runs SET created_at = '2020-01-01T00:00:00Z' WHERE id = 'wr-4'", []);
        assert_eq!(w.s.rule_expect(&w.expect()).unwrap(), None);
        // the count is the rule's `per_hour`
        w.sql("UPDATE wf_runs SET created_at = ?1 WHERE id = 'wr-4'", [now_iso()]);
        assert_eq!(w.s.rule_expect(&RuleExpect { per_hour: 2, ..w.expect() }).unwrap(), None);
    }

    #[test]
    fn a_start_is_refused_while_a_lan_chay_or_a_run_of_the_viec_goes() {
        let w = world("expect-busy");
        let other = w.s.task_create(&NewTask { title: "x".into(), prompt: "p".into(), cwd: "/tmp/elsewhere".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap().id;
        w.sql("UPDATE tasks SET work_item_id = ?2 WHERE id = ?1", params![other, w.item]);
        assert_eq!(w.s.rule_expect(&w.expect()).unwrap(), None, "a linked Lượt giao with nothing going is not work");
        w.s.execution_create(&other, "sess-1", None).unwrap();
        refused(&w, "an execution going", RULE_BUSY);
        let w2 = world("expect-busy-run");
        let other2 = w2.s.task_create(&NewTask { title: "x".into(), prompt: "p".into(), cwd: "/tmp/elsewhere".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap().id;
        w2.sql("UPDATE tasks SET work_item_id = ?2 WHERE id = ?1", params![other2, w2.item]);
        w2.seed_run("wr-1", "desktop", &other2, false);
        refused(&w2, "a run of a linked root waiting between stages", RULE_BUSY);
    }

    #[test]
    fn a_start_is_refused_while_a_run_not_ended_works_in_the_folder_whoever_started_it() {
        let w = world("expect-folder");
        let busy = w.s.task_create(&NewTask { title: "x".into(), prompt: "p".into(), cwd: "/tmp/r".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap().id;
        w.seed_run("wr-1", "rule:hm-1", &busy, true);
        assert_eq!(w.s.rule_expect(&w.expect()).unwrap(), None, "an ended run does not hold the folder");
        w.sql("UPDATE wf_runs SET ended_at = NULL, state = 'running' WHERE id = 'wr-1'", []);
        refused(&w, "a run still works", RULE_FOLDER);
    }

    /// The seven texts have seven words, and the order of the compare gives one known word when two things are wrong at once.
    #[test]
    fn the_seven_refusal_texts_are_distinct_and_the_first_failing_check_answers() {
        let texts = [RULE_MOVED, RULE_GATE, RULE_GIVEN, RULE_BUSY, RULE_CAP, RULE_FOLDER, RULE_REVOKED];
        assert_eq!(texts.iter().collect::<std::collections::HashSet<_>>().len(), 7);
        assert_eq!(texts.map(rule_word), [Some(""), Some("item_gate"), Some("given"), Some("item_busy"), Some("hour_cap"), Some("folder_busy"), Some("void")]);
        assert_eq!(rule_word("a text of something else"), None);
        // V2-2 (AC71): the two words of a refusal for an agent's definition are words of their own, and no fixed text of the store maps to them
        assert_eq!((RULE_AGENT_OFF, RULE_AGENT_CEILING), ("agent_off", "agent_ceiling"));
        assert!(texts.iter().all(|t| rule_word(t) != Some(RULE_AGENT_OFF) && rule_word(t) != Some(RULE_AGENT_CEILING)));
        let w = world("expect-order");
        let busy = w.s.task_create(&NewTask { title: "x".into(), prompt: "p".into(), cwd: "/tmp/r".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap().id;
        w.seed_run("wr-1", "rule:cr-x", &busy, false);
        w.seed_run("wr-2", &format!("rule:{}", w.rule.id), &busy, true);
        assert_eq!(w.s.rule_expect(&w.expect()).unwrap(), Some(RULE_CAP), "the hour before the folder: two fires at once give one word");
        w.sql("UPDATE column_rules SET rule_content = 'other'", []);
        assert_eq!(w.s.rule_expect(&w.expect()).unwrap(), Some(RULE_REVOKED), "the approval before the hour");
    }
}
