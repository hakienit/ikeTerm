//! Agent definitions in the store (V2-1, IKE-336, docs/v2-agent-definitions-spec.md 12.3): the rows of `agent_defs` and the writes of them. The
//! store keeps the two JSON parts as the text the caller made and reads `enforced` only for `agent_limits_in_force`, which is what the content hash of
//! a standing approval binds; `stored` (the six stored-only fields) is read by `agent_def_get` and `agent_def_list` alone.
//!
//! Every write is one transaction with its audit row (`append`), made by the caller and given here. A write that names the version the client saw
//! changes the row only when that version is still the stored one, so a stale request writes nothing. A Role is the record's key and there is no
//! foreign key: a terminated record outlives its Role (a tombstone, decision 9), and a create needs the Role in the same statement.
//!
//! The callers are `host/tasks/agent_defs.rs` (the commands and the hash) and `host/tasks/workflows.rs` (a Role's save and delete, through it).
use super::*;
use std::collections::BTreeMap;

/// One record as it is stored.
#[derive(Clone, Debug, PartialEq)]
pub(in crate::host) struct AgentDefRow {
    pub role: String,
    pub version: u32,
    /// `draft`, `available`, `paused` or `terminated`: `configured` is read from the fields, never stored.
    pub state: String,
    pub enforced: String,
    pub stored: String,
    /// `desktop` and the key's fingerprint, and when, of the last availability change.
    pub decided_by: Option<String>,
    pub decider_id: Option<String>,
    pub decided_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// What a write of a record did. Only `Written` changed anything.
#[derive(Debug, PartialEq)]
#[allow(clippy::large_enum_variant)] // a one-shot answer, never stored or collected
pub(in crate::host) enum DefWrite {
    Written(AgentDefRow),
    /// A create for a Role that is not there, or a change of a record that is not.
    NotFound,
    /// A create, and the Role has a record already.
    Exists,
    /// A change that names a version that is not the stored one.
    Stale,
    /// A move to terminated while a step of a run of the Role is running.
    Busy,
}

/// What a Role's delete did.
#[derive(Debug, PartialEq)]
pub(in crate::host) enum DefDelete {
    /// The Role is gone; `kept`: the record stayed, as a tombstone.
    Deleted { kept: bool },
    NoRole,
    /// The record is available, paused or in a state this host does not know (fail closed: only a draft goes with its Role).
    Blocked,
    /// The record is terminated and `TOMBSTONES_MAX` tombstones are kept already.
    Full,
}

/// How many terminated records may outlive their Role. A tombstone is its limits only (under 4 KiB: the size bound of a Grant). With the 64 Roles of the
/// host, each with a record of at most 12 KiB, and these, the list of records is under one frame in the worst case (the test `the_list_of_the_worst_case_fits_one_frame`).
pub(in crate::host) const TOMBSTONES_MAX: usize = 32;

/// The new content of a record for `agent_def_update`.
pub(in crate::host) struct DefPatch<'a> {
    pub state: &'a str,
    pub enforced: &'a str,
    pub stored: &'a str,
    /// The Desktop key's fingerprint when this change is an availability change (it sets `decided_*`), else none (they stay).
    pub decided: Option<&'a str>,
    /// Refuse while a step of a run of the Role is running (a move to terminated).
    pub check_busy: bool,
}

const COLUMNS: &str = "role_id, version, state, enforced, stored, decided_by, decider_id, decided_at, created_at, updated_at";

fn read(r: &Row) -> rusqlite::Result<AgentDefRow> {
    Ok(AgentDefRow {
        role: r.get(0)?,
        version: r.get(1)?,
        state: r.get(2)?,
        enforced: r.get(3)?,
        stored: r.get(4)?,
        decided_by: r.get(5)?,
        decider_id: r.get(6)?,
        decided_at: r.get(7)?,
        created_at: r.get(8)?,
        updated_at: r.get(9)?,
    })
}

fn get_in(c: &Connection, role: &str) -> Result<Option<AgentDefRow>, String> {
    c.query_row(&format!("SELECT {COLUMNS} FROM agent_defs WHERE role_id = ?1"), [role], read).optional().map_err(db_err)
}

fn busy_in(c: &Connection, role: &str) -> Result<bool, String> {
    c.query_row("SELECT EXISTS (SELECT 1 FROM wf_run_steps WHERE role = ?1 AND state = 'running')", [role], |r| r.get::<_, i64>(0)).map(|n| n != 0).map_err(db_err)
}

/// The audit row of a write, in the write's transaction: a row that cannot be written fails the write, and the `Signer` forgets what it held.
fn audit<'a>(tx: rusqlite::Transaction<'a>, n: &NewRow, s: &Signer) -> Result<rusqlite::Transaction<'a>, String> {
    match append(&tx, n, s) {
        Ok(()) => Ok(tx),
        Err(e) => {
            drop(tx);
            s.abandon();
            Err(e)
        }
    }
}

impl Store {
    pub(in crate::host) fn agent_def_get(&self, role: &str) -> Result<Option<AgentDefRow>, String> {
        get_in(&self.conn.lock().unwrap(), role)
    }

    /// Every record, a tombstone included, oldest first.
    pub(in crate::host) fn agent_def_list(&self) -> Result<Vec<AgentDefRow>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare(&format!("SELECT {COLUMNS} FROM agent_defs ORDER BY rowid")).map_err(db_err)?;
        let rows = st.query_map([], read).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// The bound fields of the records of `roles` that are in force: any state but `draft` (so a state added later is in force by default). Reads
    /// `enforced` only, never `stored`. One row whose JSON does not parse fails the whole call, so a rule never reads as sound over a record it could
    /// not read.
    pub(in crate::host) fn agent_limits_in_force(&self, roles: &[String]) -> Result<BTreeMap<String, AgentLimits>, String> {
        let c = self.conn.lock().unwrap();
        let mut out = BTreeMap::new();
        for role in roles {
            let json: Option<String> = c.query_row("SELECT enforced FROM agent_defs WHERE role_id = ?1 AND state <> 'draft'", [role], |r| r.get(0)).optional().map_err(db_err)?;
            if let Some(json) = json {
                let l: AgentLimits = serde_json::from_str(&json).map_err(|_| "host.db holds a definition it cannot read".to_string())?;
                out.insert(role.clone(), l);
            }
        }
        Ok(out)
    }

    /// A new record in draft at version 1, only when the Role is there (one statement, so a Role deleted in between leaves no row) and has no record.
    pub(in crate::host) fn agent_def_insert(&self, role: &str, enforced: &str, stored: &str, s: &Signer, n: &NewRow) -> Result<DefWrite, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let now = now_iso();
        let made = tx
            .execute(
                "INSERT INTO agent_defs (role_id, version, state, enforced, stored, created_at, updated_at) \
                 SELECT ?1, 1, 'draft', ?2, ?3, ?4, ?4 WHERE EXISTS (SELECT 1 FROM wf_roles WHERE id = ?1) ON CONFLICT(role_id) DO NOTHING",
                params![role, enforced, stored, now],
            )
            .map_err(db_err)?;
        if made == 0 {
            return Ok(if get_in(&tx, role)?.is_some() { DefWrite::Exists } else { DefWrite::NotFound });
        }
        let tx = audit(tx, n, s)?;
        let row = get_in(&tx, role)?.ok_or_else(|| "host.db: the definition just written is not there".to_string())?;
        commit(tx, s)?;
        Ok(DefWrite::Written(row))
    }

    /// A change of a record from the version the client saw: the version rises by one, and nothing is written when it is not the stored one.
    pub(in crate::host) fn agent_def_update(&self, role: &str, seen: u32, p: &DefPatch, s: &Signer, n: &NewRow) -> Result<DefWrite, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let now = now_iso();
        let changed = tx
            .execute(
                "UPDATE agent_defs SET version = version + 1, state = ?3, enforced = ?4, stored = ?5, \
                 decided_by = CASE WHEN ?6 IS NULL THEN decided_by ELSE 'desktop' END, decider_id = COALESCE(?6, decider_id), \
                 decided_at = CASE WHEN ?6 IS NULL THEN decided_at ELSE ?7 END, updated_at = ?7 WHERE role_id = ?1 AND version = ?2",
                params![role, seen, p.state, p.enforced, p.stored, p.decided, now],
            )
            .map_err(db_err)?;
        if changed == 0 {
            return Ok(if get_in(&tx, role)?.is_some() { DefWrite::Stale } else { DefWrite::NotFound });
        }
        if p.check_busy && busy_in(&tx, role)? {
            return Ok(DefWrite::Busy);
        }
        let tx = audit(tx, n, s)?;
        let row = get_in(&tx, role)?.ok_or_else(|| "host.db: the definition just written is not there".to_string())?;
        commit(tx, s)?;
        Ok(DefWrite::Written(row))
    }

    /// The save of a Role that has a record (`wf_apply`'s upsert of the Role) and the record's version, one transaction with the audit row. The
    /// record's limits, notes and state are not touched. A record that is not at `seen` any more writes nothing.
    pub(in crate::host) fn wf_role_save_def(&self, r: &Role, seen: u32, s: &Signer, n: &NewRow) -> Result<DefWrite, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let now = now_iso();
        wf_role_upsert(&tx, r, &now)?;
        if tx.execute("UPDATE agent_defs SET version = version + 1, updated_at = ?3 WHERE role_id = ?1 AND version = ?2", params![r.id, seen, now]).map_err(db_err)? == 0 {
            return Ok(if get_in(&tx, &r.id)?.is_some() { DefWrite::Stale } else { DefWrite::NotFound });
        }
        let tx = audit(tx, n, s)?;
        let row = get_in(&tx, &r.id)?.ok_or_else(|| "host.db: the definition just written is not there".to_string())?;
        commit(tx, s)?;
        Ok(DefWrite::Written(row))
    }

    /// The delete of a Role that has a record, one transaction with the audit row: only a draft goes with its Role, a terminated record stays (a
    /// tombstone, still in force, at most `TOMBSTONES_MAX` of them), every other state (available, paused, an unknown word) refuses.
    pub(in crate::host) fn wf_role_delete_def(&self, id: &str, s: &Signer, n: &NewRow) -> Result<DefDelete, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let state = get_in(&tx, id)?.map(|r| r.state);
        if !matches!(state.as_deref(), Some("draft" | "terminated")) {
            return Ok(DefDelete::Blocked);
        }
        let kept = state.as_deref() == Some("terminated");
        if kept {
            // the tombstones now: the records whose Role is gone, and this one will be one more
            let n: i64 = tx.query_row("SELECT COUNT(*) FROM agent_defs WHERE role_id NOT IN (SELECT id FROM wf_roles)", [], |r| r.get(0)).map_err(db_err)?;
            if n as usize >= TOMBSTONES_MAX {
                return Ok(DefDelete::Full);
            }
        }
        if tx.execute("DELETE FROM wf_roles WHERE id = ?1", [id]).map_err(db_err)? == 0 {
            return Ok(DefDelete::NoRole);
        }
        if !kept {
            tx.execute("DELETE FROM agent_defs WHERE role_id = ?1", [id]).map_err(db_err)?;
        }
        let tx = audit(tx, n, s)?;
        commit(tx, s)?;
        Ok(DefDelete::Deleted { kept })
    }
}

/// Tests: foreign keys off for as long as the guard lives (a test that writes a run step of a run that is not there), then on again.
#[cfg(test)]
pub(in crate::host) struct ForeignKeysOff<'a>(&'a Store);

#[cfg(test)]
impl<'a> ForeignKeysOff<'a> {
    pub(in crate::host) fn new(s: &'a Store) -> Self {
        s.conn.lock().unwrap().execute_batch("PRAGMA foreign_keys = OFF").unwrap();
        ForeignKeysOff(s)
    }
}

#[cfg(test)]
impl Drop for ForeignKeysOff<'_> {
    fn drop(&mut self) {
        let _ = self.0.conn.lock().unwrap_or_else(|e| e.into_inner()).execute_batch("PRAGMA foreign_keys = ON");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn open(name: &str) -> (Store, PathBuf) {
        let d = std::env::temp_dir().join(format!("iketerm-store-agent-defs-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        (Store::open(&d).unwrap(), d)
    }

    fn role(s: &Store, id: &str) {
        s.wf_apply(&[Role { id: id.into(), name: id.into(), instruction: "x".into(), ..Default::default() }], &[]).unwrap();
    }

    fn limits(runtime: &str) -> String {
        serde_json::to_string(&AgentLimits { runtime: runtime.into(), ..Default::default() }).unwrap()
    }

    fn row(kind: &str, role: &str, before: Option<i64>, after: i64) -> NewRow {
        NewRow { rev_before: before, rev_after: Some(after), ..NewRow::new(kind, "desktop", Some("fp"), "agent_def", role) }
    }

    fn create(s: &Store, id: &str) -> AgentDefRow {
        role(s, id);
        match s.agent_def_insert(id, &limits("claude"), "{}", &Signer::test(), &row("agent_def.saved", id, None, 1)).unwrap() {
            DefWrite::Written(r) => r,
            other => panic!("not created: {other:?}"),
        }
    }

    fn patch<'a>(state: &'a str, enforced: &'a str) -> DefPatch<'a> {
        DefPatch { state, enforced, stored: "{}", decided: None, check_busy: false }
    }

    fn kinds(s: &Store) -> Vec<String> {
        s.audit_rows().unwrap().into_iter().map(|r| r.kind).collect()
    }

    #[test]
    fn a_create_makes_a_draft_at_version_1_with_its_audit_row_and_only_for_a_role_that_is_there() {
        let (s, d) = open("create");
        let a = create(&s, "dev");
        assert_eq!((a.role.as_str(), a.version, a.state.as_str(), a.decided_by.clone(), a.created_at == a.updated_at), ("dev", 1, "draft", None, true));
        assert_eq!(s.agent_def_get("dev").unwrap(), Some(a));
        assert_eq!(s.agent_def_insert("dev", "{}", "{}", &Signer::test(), &row("agent_def.saved", "dev", None, 1)).unwrap(), DefWrite::Exists, "a record is there already");
        assert_eq!(s.agent_def_insert("ghost", "{}", "{}", &Signer::test(), &row("agent_def.saved", "ghost", None, 1)).unwrap(), DefWrite::NotFound, "no Role, no row");
        assert!(s.agent_def_get("ghost").unwrap().is_none());
        assert_eq!(kinds(&s), ["agent_def.saved"], "a refused create writes no audit row");
        let r = &s.audit_rows().unwrap()[0];
        assert_eq!((r.actor.as_str(), r.decider_id.as_deref(), r.target_kind.as_str(), r.target_id.as_str(), r.rev_after), ("desktop", Some("fp"), "agent_def", "dev", Some(1)));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_update_raises_the_version_by_one_and_a_stale_one_writes_nothing() {
        let (s, d) = open("update");
        let a = create(&s, "dev");
        let DefWrite::Written(b) = s.agent_def_update("dev", 1, &DefPatch { decided: Some("fp-b"), ..patch("available", &limits("claude")) }, &Signer::test(), &row("agent_def.available", "dev", Some(1), 2)).unwrap() else { panic!("not written") };
        assert_eq!((b.version, b.state.as_str(), b.decided_by.as_deref(), b.decider_id.as_deref()), (2, "available", Some("desktop"), Some("fp-b")));
        assert!(b.decided_at.is_some() && b.created_at == a.created_at);
        let DefWrite::Written(c) = s.agent_def_update("dev", 2, &patch("available", &limits("fake")), &Signer::test(), &row("agent_def.saved", "dev", Some(2), 3)).unwrap() else { panic!("not written") };
        assert_eq!((c.version, c.decider_id.as_deref()), (3, Some("fp-b")), "a change that decides nothing keeps the last decider");
        assert_eq!(s.agent_def_update("dev", 2, &patch("paused", &limits("claude")), &Signer::test(), &row("agent_def.paused", "dev", Some(2), 3)).unwrap(), DefWrite::Stale);
        assert_eq!(s.agent_def_update("ghost", 1, &patch("paused", "{}"), &Signer::test(), &row("agent_def.paused", "ghost", Some(1), 2)).unwrap(), DefWrite::NotFound);
        assert_eq!(s.agent_def_get("dev").unwrap(), Some(c), "a refused change left the row as it was");
        assert_eq!(kinds(&s), ["agent_def.saved", "agent_def.available", "agent_def.saved"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_error_cases_an_opening_row_with_no_key_and_a_row_that_cannot_be_written_leave_the_record_as_it_was() {
        let (s, d) = open("audit-fails");
        let a = create(&s, "dev");
        let why = s.agent_def_update("dev", 1, &patch("available", &limits("claude")), &Signer::test_unchained(), &row("agent_def.available", "dev", Some(1), 2)).unwrap_err();
        assert!(why.starts_with("host.db"), "{why}");
        assert_eq!(s.agent_def_get("dev").unwrap(), Some(a.clone()));
        let closing = s.agent_def_update("dev", 1, &patch("paused", &limits("claude")), &Signer::test_unchained(), &row("agent_def.paused", "dev", Some(1), 2)).unwrap();
        assert!(matches!(closing, DefWrite::Written(_)), "a closing row is written unchained");
        s.fail_audit_for_tests(true);
        assert!(s.agent_def_update("dev", 2, &patch("available", &limits("claude")), &Signer::test(), &row("agent_def.available", "dev", Some(2), 3)).is_err());
        s.fail_audit_for_tests(false);
        assert_eq!(s.agent_def_get("dev").unwrap().unwrap().version, 2, "the change that failed with its row did not happen");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn only_a_record_that_is_not_a_draft_is_in_force_and_a_record_that_cannot_be_read_fails_the_whole_read() {
        let (s, d) = open("force");
        create(&s, "dev");
        create(&s, "qa");
        let ids = ["dev".to_string(), "qa".to_string(), "none".to_string()];
        assert!(s.agent_limits_in_force(&ids).unwrap().is_empty(), "a draft binds nothing");
        s.agent_def_update("qa", 1, &patch("paused", &limits("fake")), &Signer::test(), &row("agent_def.paused", "qa", Some(1), 2)).unwrap();
        let got = s.agent_limits_in_force(&ids).unwrap();
        assert_eq!(got.keys().collect::<Vec<_>>(), ["qa"], "paused is in force; a Role with no record adds nothing");
        assert_eq!(got["qa"].runtime, "fake");
        s.conn.lock().unwrap().execute("UPDATE agent_defs SET state = 'terminated' WHERE role_id = 'dev'", []).unwrap();
        s.conn.lock().unwrap().execute("UPDATE agent_defs SET enforced = 'not json' WHERE role_id = 'dev'", []).unwrap();
        let why = s.agent_limits_in_force(&ids).unwrap_err();
        assert!(why.starts_with("host.db"), "{why}");
        assert!(s.agent_limits_in_force(&["qa".to_string()]).unwrap().contains_key("qa"), "a Role the unreadable record does not belong to still reads");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_move_to_terminated_is_refused_while_a_step_of_the_role_runs_and_writes_nothing() {
        let (s, d) = open("busy");
        create(&s, "dev");
        let _fk = ForeignKeysOff::new(&s);
        s.conn.lock().unwrap().execute("INSERT INTO wf_run_steps (run_id, stage, step, ord, role, state) VALUES ('wr-1', 's1', 'a', 0, 'dev', 'running')", []).unwrap();
        let claude = limits("claude");
        let stop = DefPatch { check_busy: true, ..patch("terminated", &claude) };
        assert_eq!(s.agent_def_update("dev", 1, &stop, &Signer::test(), &row("agent_def.terminated", "dev", Some(1), 2)).unwrap(), DefWrite::Busy);
        assert_eq!(s.agent_def_get("dev").unwrap().unwrap().version, 1);
        assert_eq!(kinds(&s), ["agent_def.saved"]);
        let pause = patch("paused", &claude);
        assert!(matches!(s.agent_def_update("dev", 1, &pause, &Signer::test(), &row("agent_def.paused", "dev", Some(1), 2)).unwrap(), DefWrite::Written(_)), "a pause is not refused for a running step");
        s.conn.lock().unwrap().execute("UPDATE wf_run_steps SET state = 'succeeded'", []).unwrap();
        assert!(matches!(s.agent_def_update("dev", 2, &stop, &Signer::test(), &row("agent_def.terminated", "dev", Some(2), 3)).unwrap(), DefWrite::Written(_)));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_role_save_with_a_record_raises_the_version_and_leaves_the_limits_and_the_state() {
        let (s, d) = open("role-save");
        let a = create(&s, "dev");
        let edited = Role { id: "dev".into(), name: "Dev 2".into(), instruction: "y".into(), ..Default::default() };
        let DefWrite::Written(b) = s.wf_role_save_def(&edited, 1, &Signer::test(), &row("agent_def.saved", "dev", Some(1), 2)).unwrap() else { panic!("not written") };
        assert_eq!((b.version, b.state.as_str(), b.enforced.as_str(), b.stored.as_str()), (2, "draft", a.enforced.as_str(), "{}"));
        assert_eq!(s.wf_role_get("dev").unwrap().unwrap().name, "Dev 2");
        assert_eq!(s.wf_role_save_def(&Role { name: "late".into(), ..edited.clone() }, 1, &Signer::test(), &row("agent_def.saved", "dev", Some(1), 2)).unwrap(), DefWrite::Stale);
        assert_eq!(s.wf_role_get("dev").unwrap().unwrap().name, "Dev 2", "a stale save changed neither the Role nor the record");
        assert_eq!(s.wf_role_save_def(&Role { id: "ghost".into(), ..edited }, 1, &Signer::test(), &row("agent_def.saved", "ghost", Some(1), 2)).unwrap(), DefWrite::NotFound);
        assert!(s.wf_role_get("ghost").unwrap().is_none(), "a Role with no record is not written by this path");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_role_delete_removes_a_draft_record_with_it_keeps_a_terminated_one_and_is_refused_for_the_rest() {
        let (s, d) = open("role-delete");
        for id in ["draft", "live", "off"] {
            create(&s, id);
        }
        s.conn.lock().unwrap().execute("UPDATE agent_defs SET state = 'paused' WHERE role_id = 'live'", []).unwrap();
        s.conn.lock().unwrap().execute("UPDATE agent_defs SET state = 'terminated' WHERE role_id = 'off'", []).unwrap();
        let gone = |id: &str| s.wf_role_delete_def(id, &Signer::test(), &NewRow::new("agent_def.deleted", "desktop", Some("fp"), "agent_def", id)).unwrap();
        assert_eq!(gone("live"), DefDelete::Blocked);
        assert!(s.wf_role_get("live").unwrap().is_some() && s.agent_def_get("live").unwrap().is_some(), "nothing was removed");
        assert_eq!(gone("draft"), DefDelete::Deleted { kept: false });
        assert!(s.wf_role_get("draft").unwrap().is_none() && s.agent_def_get("draft").unwrap().is_none());
        assert_eq!(gone("off"), DefDelete::Deleted { kept: true });
        assert!(s.wf_role_get("off").unwrap().is_none(), "the Role is gone");
        assert_eq!(s.agent_def_get("off").unwrap().unwrap().state, "terminated", "the tombstone stays");
        assert_eq!(s.agent_limits_in_force(&["off".to_string()]).unwrap().len(), 1, "and stays in force");
        assert_eq!(gone("off"), DefDelete::NoRole);
        assert_eq!(kinds(&s).iter().filter(|k| *k == "agent_def.deleted").count(), 2, "one row for each delete that happened");
        // a state this host does not know is not a draft: the delete is refused and nothing goes
        create(&s, "odd");
        s.conn.lock().unwrap().execute("UPDATE agent_defs SET state = 'sleeping' WHERE role_id = 'odd'", []).unwrap();
        assert_eq!(gone("odd"), DefDelete::Blocked);
        assert!(s.wf_role_get("odd").unwrap().is_some() && s.agent_def_get("odd").unwrap().is_some());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_tombstones_are_capped_and_a_full_host_refuses_the_delete_of_one_more_and_changes_nothing() {
        let (s, d) = open("tombstone-cap");
        let gone = |id: &str| s.wf_role_delete_def(id, &Signer::test(), &NewRow::new("agent_def.deleted", "desktop", Some("fp"), "agent_def", id)).unwrap();
        for i in 0..=TOMBSTONES_MAX {
            let id = format!("r{i}");
            create(&s, &id);
            s.conn.lock().unwrap().execute("UPDATE agent_defs SET state = 'terminated' WHERE role_id = ?1", [&id]).unwrap();
        }
        for i in 0..TOMBSTONES_MAX {
            assert_eq!(gone(&format!("r{i}")), DefDelete::Deleted { kept: true });
        }
        let last = format!("r{TOMBSTONES_MAX}");
        let rows = kinds(&s).len();
        assert_eq!(gone(&last), DefDelete::Full);
        assert!(s.wf_role_get(&last).unwrap().is_some() && s.agent_def_get(&last).unwrap().is_some(), "the Role and the record stay");
        assert_eq!(kinds(&s).len(), rows, "no row");
        // a draft is no tombstone: it still goes with its Role
        create(&s, "plain");
        assert_eq!(gone("plain"), DefDelete::Deleted { kept: false });
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_tombstone_does_not_count_against_the_role_limit_and_the_list_has_every_record() {
        let (s, d) = open("list");
        create(&s, "a");
        create(&s, "b");
        s.conn.lock().unwrap().execute("UPDATE agent_defs SET state = 'terminated' WHERE role_id = 'b'", []).unwrap();
        s.wf_role_delete_def("b", &Signer::test(), &NewRow::new("agent_def.deleted", "desktop", Some("fp"), "agent_def", "b")).unwrap();
        assert_eq!(s.wf_roles().unwrap().len(), 1);
        assert_eq!(s.agent_def_list().unwrap().into_iter().map(|r| r.role).collect::<Vec<_>>(), ["a", "b"]);
        let _ = std::fs::remove_dir_all(&d);
    }
}
