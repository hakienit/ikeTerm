//! Every SQL statement on `audit_log` (IKE-306, docs/v1-2-audit-spec.md 9.1 and 9.3): the one insert (`append`), the reads, and the prune's one
//! delete. The key and the links come from `host/audit.rs`; nothing else writes this table, and no command edits or deletes a row (`the_audit_table_has_one_insert_one_delete_and_no_update` in `host/audit.rs` holds it).
use super::*;
use crate::host::audit::{self as au, Head, KeyState, NewRow, Signer, Verdict, CHECKPOINT, NONE, START};
use crate::host_proto::audit::AuditStatus;
use rusqlite::Transaction;

pub(super) const COLUMNS: &str = "num, id, at, host_uid, kind, actor, decider_id, target_kind, target_id, item_id, task_id, execution_id, from_state, to_state, rev_before, rev_after, \
    outcome, keyed, key_id, cp_first, cp_last, cp_count, cp_link, prev, link";

/// What a text column that holds anything else (a blob, a number, bytes that are no UTF-8) reads as: a value no row was ever written with, so the row
/// no longer matches its link. A table that was edited by hand with the wrong type of value is then `broken` at that row, never an error of the reader.
const WRONG_TYPE: &str = "\u{0}wrong type";

fn txt(r: &rusqlite::Row, i: usize) -> rusqlite::Result<String> {
    Ok(otxt(r, i)?.unwrap_or_else(|| WRONG_TYPE.to_string()))
}

fn otxt(r: &rusqlite::Row, i: usize) -> rusqlite::Result<Option<String>> {
    use rusqlite::types::ValueRef;
    Ok(match r.get_ref(i)? {
        ValueRef::Null => None,
        ValueRef::Text(t) => Some(std::str::from_utf8(t).map_or_else(|_| WRONG_TYPE.to_string(), String::from)),
        _ => Some(WRONG_TYPE.to_string()),
    })
}

fn oint(r: &rusqlite::Row, i: usize) -> rusqlite::Result<Option<i64>> {
    use rusqlite::types::ValueRef;
    Ok(match r.get_ref(i)? {
        ValueRef::Null => None,
        ValueRef::Integer(n) => Some(n),
        _ => Some(i64::MIN),
    })
}

pub(super) fn read(r: &rusqlite::Row) -> rusqlite::Result<au::Row> {
    // `keyed` is 0 or 1; anything else reads as unchained with a key id no row has, which is `broken` (the table's CHECK is what keeps it so)
    let (keyed, wrong) = match oint(r, 17)? {
        Some(1) => (true, false),
        Some(0) => (false, false),
        _ => (false, true),
    };
    Ok(au::Row {
        num: oint(r, 0)?.unwrap_or_default(),
        id: txt(r, 1)?,
        at: txt(r, 2)?,
        host_uid: txt(r, 3)?,
        kind: txt(r, 4)?,
        actor: txt(r, 5)?,
        decider_id: otxt(r, 6)?,
        target_kind: txt(r, 7)?,
        target_id: txt(r, 8)?,
        item_id: otxt(r, 9)?,
        task_id: otxt(r, 10)?,
        execution_id: otxt(r, 11)?,
        from_state: otxt(r, 12)?,
        to_state: otxt(r, 13)?,
        rev_before: oint(r, 14)?,
        rev_after: oint(r, 15)?,
        outcome: otxt(r, 16)?,
        keyed,
        key_id: if wrong { Some(WRONG_TYPE.to_string()) } else { otxt(r, 18)? },
        cp_first: oint(r, 19)?,
        cp_last: oint(r, 20)?,
        cp_count: oint(r, 21)?,
        cp_link: otxt(r, 22)?,
        prev: txt(r, 23)?,
        link: txt(r, 24)?,
    })
}

/// Data folders whose audit insert is made to fail, by the real path of their `host.db` (tests only).
#[cfg(test)]
static FAILING: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

/// The same for one kind of row only: the folders whose insert of that kind fails and no other (tests only).
#[cfg(test)]
static FAILING_KIND: Mutex<Vec<(PathBuf, String)>> = Mutex::new(Vec::new());

#[cfg(test)]
pub(super) fn real(p: &Path) -> PathBuf {
    std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf())
}

fn exists_keyed(tx: &Connection) -> Result<bool, String> {
    tx.query_row("SELECT EXISTS (SELECT 1 FROM audit_log WHERE keyed = 1)", [], |r| r.get::<_, i64>(0)).map(|n| n != 0).map_err(db_err)
}

fn unvouched(a: i64, b: i64) -> NewRow {
    NewRow { cp: Some((a, b, b - a + 1, String::new())), ..NewRow::of_audit("audit.unvouched", None, None) }
}

/// Commits a transaction that appended audit rows and then settles what they changed in the `Signer`'s set of unchained rows. A transaction
/// that is rolled back never reaches `settle`, so its rows leave no trace there.
pub(in crate::host) fn commit(tx: Transaction, s: &Signer) -> Result<(), String> {
    tx.commit().map_err(db_err)?;
    s.settle();
    Ok(())
}

/// The one insert of the audit table (9.3), inside the decision's own transaction:
/// 1. an unchained `Signer` is refused unless the row's kind is in the stop class, or it is a no-key-store `Signer` and the table holds no keyed row;
/// 2. a keyed `Signer` marks the unchained rows at the tail that this process did not write (or wrote and lost) with an `audit.unvouched` row,
///    written before the row, except after a `key.renewed` row: that row opens the new key's segment and comes first, so the rows made under the
///    new key all follow it;
/// 3. the number, the previous link and the link are made, the row is inserted and its head waits in the `Signer`.
pub(in crate::host) fn append(tx: &Transaction, n: &NewRow, s: &Signer) -> Result<(), String> {
    #[cfg(test)]
    if tx.path().is_some_and(|p| FAILING.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|f| *f == real(Path::new(p)))) {
        return Err("host.db: the audit insert was made to fail".into());
    }
    #[cfg(test)]
    if tx.path().is_some_and(|p| FAILING_KIND.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|(f, k)| *f == real(Path::new(p)) && *k == n.kind)) {
        return Err("host.db: the audit insert of this kind was made to fail".into());
    }
    if s.key().is_none() {
        if s.is_no_store() {
            if exists_keyed(tx)? {
                return Err("host.db: a no-key-store audit row is refused: the table holds a keyed row".into());
            }
        } else if !au::stop_class(&n.kind, n.outcome.as_deref()) {
            return Err("host.db: an unchained audit row is refused outside the stop class".into());
        }
    }
    let marks = if s.key().is_some() { vouch(tx, s)?.iter().map(|(a, b)| unvouched(*a, *b)).collect() } else { Vec::new() };
    let renewal = n.kind == "key.renewed";
    if !renewal {
        for m in &marks {
            insert(tx, m, s)?;
        }
    }
    insert(tx, n, s)?;
    if renewal {
        for m in &marks {
            insert(tx, m, s)?;
        }
    }
    Ok(())
}

/// Step 2 of `append`: the tail of unchained rows must be ones this process wrote, with the links it wrote. The number ranges to mark, looked up
/// before the row of the append is inserted.
fn vouch(tx: &Transaction, s: &Signer) -> Result<Vec<(i64, i64)>, String> {
    let written = s.unchained_written();
    let tail: Vec<(i64, String)> = {
        let mut q = tx
            .prepare("SELECT num, link FROM audit_log WHERE keyed = 0 AND num > (SELECT COALESCE(MAX(num), 0) FROM audit_log WHERE keyed = 1) ORDER BY num")
            .map_err(db_err)?;
        q.query_map([], |r| Ok((oint(r, 0)?.unwrap_or_default(), txt(r, 1)?))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?
    };
    let top: i64 = tx.query_row("SELECT COALESCE(MAX(num), 0) FROM audit_log", [], |r| r.get(0)).map_err(db_err)?;
    let strangers: Vec<i64> = tail.iter().filter(|(n, l)| written.get(n) != Some(l)).map(|(n, _)| *n).collect();
    let mut out = Vec::new();
    if let (Some(a), Some(b)) = (strangers.first(), strangers.last()) {
        out.push((*a, *b));
    }
    if let Some(gone) = written.keys().next_back().filter(|n| **n > top) {
        out.push((top + 1, *gone));
    }
    Ok(out)
}

fn insert(tx: &Transaction, n: &NewRow, s: &Signer) -> Result<(), String> {
    let (max, last): (i64, Option<String>) =
        tx.query_row("SELECT COALESCE(MAX(num), 0), (SELECT link FROM audit_log ORDER BY num DESC LIMIT 1) FROM audit_log", [], |r| Ok((r.get(0)?, otxt(r, 1)?))).map_err(db_err)?;
    let opt = |v: &Option<String>| v.as_deref().map(au::clip);
    let (cp_first, cp_last, cp_count, cp_link) = match &n.cp {
        Some((a, b, c, l)) => (Some(*a), Some(*b), Some(*c), Some(l.clone()).filter(|l| !l.is_empty())),
        None => (None, None, None, None),
    };
    let mut row = au::Row {
        num: max + 1,
        id: new_id("au")?,
        at: now_iso(),
        host_uid: au::clip(s.host_uid()),
        kind: au::clip(&n.kind),
        actor: au::clip(&n.actor),
        decider_id: opt(&n.decider_id),
        target_kind: au::clip(&n.target_kind),
        target_id: au::clip(&n.target_id),
        item_id: opt(&n.item_id),
        task_id: opt(&n.task_id),
        execution_id: opt(&n.execution_id),
        from_state: opt(&n.from_state),
        to_state: opt(&n.to_state),
        rev_before: n.rev_before,
        rev_after: n.rev_after,
        outcome: opt(&n.outcome),
        keyed: s.key().is_some(),
        key_id: s.key().map(|k| k.id().to_string()).or_else(|| s.is_no_store().then(|| NONE.to_string())),
        cp_first,
        cp_last,
        cp_count,
        cp_link,
        prev: last.unwrap_or_else(|| START.to_string()),
        link: String::new(),
    };
    let msg = au::message(&row);
    row.link = match s.key() {
        Some(k) => k.mac(&msg),
        None => au::digest(&msg),
    };
    tx.execute(
        &format!("INSERT INTO audit_log ({COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25)"),
        params![
            row.num, row.id, row.at, row.host_uid, row.kind, row.actor, row.decider_id, row.target_kind, row.target_id, row.item_id, row.task_id, row.execution_id, row.from_state, row.to_state,
            row.rev_before, row.rev_after, row.outcome, row.keyed, row.key_id, row.cp_first, row.cp_last, row.cp_count, row.cp_link, row.prev, row.link
        ],
    )
    .map_err(db_err)?;
    if row.keyed {
        s.stage_clear();
    } else {
        s.stage_unchained(row.num, &row.link);
    }
    s.push_head(Head { num: row.num, link: row.link });
    Ok(())
}

/// What a prune did to the table.
#[derive(Debug, PartialEq)]
pub enum Pruned {
    /// Rows `first..=last` are gone, under one checkpoint.
    Removed(i64, i64),
    /// A row in the prefix is broken: nothing was removed.
    Refused(i64),
}

impl Store {
    pub fn audit_has_keyed(&self) -> Result<bool, String> {
        exists_keyed(&self.conn.lock().unwrap())
    }

    /// The route (`to_state`) the newest key row names; none when no key row is left.
    pub fn audit_last_key_route(&self) -> Result<Option<String>, String> {
        let c = self.conn.lock().unwrap();
        Ok(c.query_row("SELECT to_state FROM audit_log WHERE keyed = 1 AND kind IN ('key.created', 'key.renewed', 'audit.restarted') ORDER BY num DESC LIMIT 1", [], |r| otxt(r, 0))
            .optional()
            .map_err(db_err)?
            .flatten())
    }

    /// The key id of the newest keyed row.
    pub fn audit_newest_keyed_key_id(&self) -> Result<Option<String>, String> {
        let c = self.conn.lock().unwrap();
        Ok(c.query_row("SELECT key_id FROM audit_log WHERE keyed = 1 ORDER BY num DESC LIMIT 1", [], |r| otxt(r, 0)).optional().map_err(db_err)?.flatten())
    }

    /// One audit row of the audit's own (a key row), in a transaction of its own.
    pub fn audit_write(&self, n: &NewRow, s: &Signer) -> Result<(), String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        append(&tx, n, s)?;
        commit(tx, s)
    }

    /// Whether the newest row is an unchained one written with no key store (the "no key store" mark): what the answers' flag reads, with no key-store call.
    pub fn audit_newest_marked(&self) -> Result<bool, String> {
        let c = self.conn.lock().unwrap();
        let marked: Option<bool> = c
            .query_row("SELECT keyed = 0 AND key_id IS ?1 FROM audit_log ORDER BY num DESC LIMIT 1", [NONE], |r| r.get(0))
            .optional()
            .map_err(db_err)?;
        Ok(marked.unwrap_or(false))
    }

    /// A page of rows for the reader (9.6), newest first: the rows numbered below `before`, optionally of one Việc, one target or one kind, at most
    /// `limit`. A read; it changes no byte of the table.
    pub fn audit_page(&self, before: Option<u64>, item: Option<&str>, target: Option<&str>, kind: Option<&str>, limit: usize) -> Result<Vec<au::Row>, String> {
        let c = self.conn.lock().unwrap();
        let before = before.map(|b| i64::try_from(b).unwrap_or(i64::MAX));
        let mut q = c
            .prepare(&format!(
                "SELECT {COLUMNS} FROM audit_log WHERE (?1 IS NULL OR num < ?1) AND (?2 IS NULL OR item_id = ?2) AND (?3 IS NULL OR target_id = ?3) AND (?4 IS NULL OR kind = ?4) ORDER BY num DESC LIMIT ?5"
            ))
            .map_err(db_err)?;
        q.query_map(params![before, item, target, kind, limit as i64], read).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)
    }

    /// Every row, in number order, for verify.
    pub fn audit_rows(&self) -> Result<Vec<au::Row>, String> {
        let c = self.conn.lock().unwrap();
        read_all(&c)
    }

    /// The numbers of the rows a prune would remove: from the lowest up to the row before the first one at `cutoff` or later, never the newest
    /// row. `None` when there are none.
    pub fn audit_prune_span(&self, cutoff: &str) -> Result<Option<(i64, i64)>, String> {
        let c = self.conn.lock().unwrap();
        let (min, max): (Option<i64>, Option<i64>) = c.query_row("SELECT MIN(num), MAX(num) FROM audit_log", [], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?;
        let (Some(min), Some(max)) = (min, max) else { return Ok(None) };
        let young: Option<i64> = c.query_row("SELECT MIN(num) FROM audit_log WHERE at >= ?1", [cutoff], |r| r.get(0)).map_err(db_err)?;
        let last = young.map_or(max - 1, |y| y - 1).min(max - 1);
        Ok((last >= min).then_some((min, last)))
    }

    /// The prune (9.5): in one transaction, verify the rows `first..=last` only, write a checkpoint and remove them. `s` is keyed with `key`, or a
    /// no-key-store `Signer` on a table with no keyed row.
    pub fn audit_prune_run(&self, first: i64, last: i64, key: &KeyState, s: &Signer) -> Result<Pruned, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let rows = read_all(&tx)?;
        let v: Verdict = au::check(&rows, Some(last), &[], key);
        if v.status == AuditStatus::Broken {
            return Ok(Pruned::Refused(v.first_bad.map_or(first, |n| n as i64)));
        }
        let Some(end) = rows.iter().find(|r| r.num == last) else { return Ok(Pruned::Refused(last)) };
        let count = rows.iter().filter(|r| r.num >= first && r.num <= last).count() as i64;
        let unverified = v.status != AuditStatus::Ok;
        let cp = NewRow {
            cp: Some((first, last, count, end.link.clone())),
            target_id: format!("{first}-{last}"),
            outcome: unverified.then(|| "unverified".to_string()),
            ..NewRow::of_audit(CHECKPOINT, None, None)
        };
        append(&tx, &cp, s)?;
        tx.execute("DELETE FROM audit_log WHERE num >= ?1 AND num <= ?2", [first, last]).map_err(db_err)?;
        commit(tx, s)?;
        Ok(Pruned::Removed(first, last))
    }

    /// Makes every audit insert of this data folder fail from now on, or stops (tests only; the folder's own `host.db` is the key).
    #[cfg(test)]
    pub fn fail_audit_for_tests(&self, on: bool) {
        let p = real(&db_path(&self.dir));
        let mut f = FAILING.lock().unwrap_or_else(|e| e.into_inner());
        f.retain(|x| *x != p);
        if on {
            f.push(p);
        }
    }

    /// Makes the audit insert of the one `kind` fail from now on (`None` stops); every other kind is written as usual (tests only).
    #[cfg(test)]
    pub fn fail_audit_kind_for_tests(&self, kind: Option<&str>) {
        let p = real(&db_path(&self.dir));
        let mut f = FAILING_KIND.lock().unwrap_or_else(|e| e.into_inner());
        f.retain(|x| x.0 != p);
        if let Some(k) = kind {
            f.push((p, k.to_string()));
        }
    }
}

fn read_all(c: &Connection) -> Result<Vec<au::Row>, String> {
    let mut q = c.prepare(&format!("SELECT {COLUMNS} FROM audit_log ORDER BY num")).map_err(db_err)?;
    q.query_map([], read).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::store::{migrations, steps_one_ahead};

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("iketerm-audit-store-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn bytes(d: &Path) -> Vec<u8> {
        let mut all = std::fs::read(db_path(d)).unwrap();
        all.extend(std::fs::read(d.join("host.db-wal")).unwrap_or_default());
        all
    }

    fn cancel_row(item: &str) -> NewRow {
        NewRow::new("item.cancelled", "desktop", Some("fp"), "item", item)
    }

    #[test]
    fn step_29_adds_the_audit_table_and_keeps_every_older_row() {
        let d = dir("step29");
        {
            let c = Connection::open(db_path(&d)).unwrap();
            for step in &migrations()[..28] {
                c.execute_batch(step).unwrap();
            }
            c.pragma_update(None, "user_version", 28).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-old', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
        }
        let s = Store::open_steps(&d, &migrations()[..29]).unwrap();
        assert_eq!(s.task_get("tk-old").unwrap().unwrap().title, "t", "what was there stays");
        assert!(s.audit_rows().unwrap().is_empty());
        drop(s);
        let c = Connection::open(db_path(&d)).unwrap();
        let n = |sql: &str| -> i64 { c.query_row(sql, [], |r| r.get(0)).unwrap() };
        assert_eq!(n("PRAGMA user_version"), 29);
        assert_eq!(n("SELECT COUNT(*) FROM sqlite_master WHERE name IN ('audit_log', 'audit_log_item', 'audit_log_target')"), 3);
        assert_eq!(c.query_row::<String, _, _>("SELECT step || '|' || floor FROM store_floor WHERE step = 29", [], |r| r.get(0)).unwrap(), "29|29", "step 29 raises the floor");
        assert_eq!(c.query_row::<String, _, _>("SELECT step || '|' || floor FROM store_floor WHERE step = 28", [], |r| r.get(0)).unwrap(), "28|28", "step 28 is as it was");
        let bad = |keyed: i64| c.execute("INSERT INTO audit_log (num, id, at, host_uid, kind, actor, target_kind, target_id, keyed, prev, link) VALUES (1, 'au-1', 'x', 'h', 'k', 'a', 't', 't', ?1, 'p', 'l')", [keyed]);
        assert!(bad(2).is_err() && bad(-1).is_err(), "keyed is 0 or 1 and nothing else");
        assert!(bad(1).is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_28_step_host_refuses_a_29_step_store_and_leaves_its_bytes() {
        let d = dir("refuse28");
        drop(Store::open_steps(&d, &migrations()[..29]).unwrap());
        let before = bytes(&d);
        let err = Store::open_steps(&d, &migrations()[..28]).err().expect("a host that knows 28 steps refuses");
        assert!(err.contains("needs a host that knows 29 steps"), "{err}");
        assert_eq!(bytes(&d), before, "the store is byte for byte as it was");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_step_29_without_a_floor_record_is_refused_too() {
        let d = dir("nofloor");
        let without = migrations()[28].replace("INSERT INTO store_floor VALUES (29, 29);", "");
        assert!(!without.contains("store_floor VALUES"), "the test's step 29 has no floor line");
        let mut steps: Vec<&str> = migrations()[..28].to_vec();
        steps.push(&without);
        drop(Store::open_steps(&d, &steps).unwrap());
        let before = bytes(&d);
        let err = Store::open_steps(&d, &migrations()[..28]).err().expect("a missing record counts as a raise");
        assert!(err.contains("has no floor record"), "{err}");
        assert_eq!(bytes(&d), before);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_30_step_host_opens_a_31_step_store_that_keeps_floor_30() {
        let d = dir("ahead");
        drop(Store::open_steps(&d, &steps_one_ahead()).unwrap());
        assert!(Store::open(&d).is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn append_refuses_an_unchained_row_outside_the_stop_class() {
        let d = dir("class");
        let s = Store::open(&d).unwrap();
        let unchained = Signer::test_unchained();
        let approve = NewRow::new("item.moved", "desktop", Some("fp"), "item", "wi-1");
        assert!(s.audit_write(&approve, &unchained).unwrap_err().starts_with("host.db"), "the decision is then not written");
        assert!(s.audit_rows().unwrap().is_empty());
        s.audit_write(&cancel_row("wi-1"), &unchained).unwrap();
        let rows = s.audit_rows().unwrap();
        assert_eq!((rows.len(), rows[0].keyed, rows[0].key_id.as_deref()), (1, false, None), "a stop is written unchained, with no mark");
        assert_eq!(unchained.take_heads().len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn append_refuses_a_no_key_store_signer_on_a_table_with_a_keyed_row() {
        let d = dir("nostore");
        let s = Store::open(&d).unwrap();
        let none = Signer::test_no_store();
        s.audit_write(&NewRow::new("item.moved", "desktop", None, "item", "wi-1"), &none).unwrap();
        let rows = s.audit_rows().unwrap();
        assert_eq!((rows[0].keyed, rows[0].key_id.as_deref()), (false, Some("none")), "any kind, marked");
        s.audit_write(&NewRow::of_audit("key.created", Some("keychain"), None), &Signer::test()).unwrap();
        let kinds: Vec<String> = s.audit_rows().unwrap().into_iter().map(|r| r.kind).collect();
        assert_eq!(kinds, ["item.moved", "audit.unvouched", "key.created"], "the marked row was not written by this Signer's host: it is named before the keyed row");
        assert!(s.audit_write(&cancel_row("wi-1"), &none).is_err(), "never a marked row after a keyed one");
        assert_eq!(s.audit_rows().unwrap().len(), 3);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_text_field_is_held_to_256_bytes_and_a_failed_insert_leaves_the_table_as_it_was() {
        let d = dir("clip");
        let s = Store::open(&d).unwrap();
        let k = Signer::test();
        let long = NewRow { actor: format!("extension:{}", "x".repeat(400)), ..NewRow::new("item.moved", "", None, "item", "wi-1") };
        s.audit_write(&long, &k).unwrap();
        assert!(s.audit_rows().unwrap()[0].actor.len() <= 256);
        s.fail_audit_for_tests(true);
        assert!(s.audit_write(&long, &k).is_err());
        s.fail_audit_for_tests(false);
        assert_eq!(s.audit_rows().unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_rolled_back_stop_row_leaves_no_trace_in_the_set_so_the_next_keyed_row_has_no_false_unvouched() {
        let d = dir("rollback");
        let s = Store::open(&d).unwrap();
        let first = Signer::test_unchained();
        let keyed = first.test_like(true);
        s.audit_write(&NewRow::of_audit("key.created", Some("keychain"), None), &keyed).unwrap();
        {
            let mut c = s.conn.lock().unwrap();
            let tx = c.transaction().unwrap();
            append(&tx, &cancel_row("wi-1"), &first).unwrap();
            // dropped: rolled back
        }
        assert!(first.unchained_written().is_empty(), "a row that did not commit is not one this process wrote");
        s.audit_write(&NewRow::new("item.moved", "desktop", Some("fp"), "item", "wi-1"), &keyed).unwrap();
        let kinds: Vec<String> = s.audit_rows().unwrap().into_iter().map(|r| r.kind).collect();
        assert_eq!(kinds, ["key.created", "item.moved"], "no audit.unvouched for the row that was rolled back");
        // the control: a stop row that committed is vouched for, and the keyed row after it settles the set
        let stop = first.test_like(false);
        s.audit_write(&cancel_row("wi-2"), &stop).unwrap();
        assert_eq!(stop.unchained_written().len(), 1);
        s.audit_write(&NewRow::new("item.moved", "desktop", Some("fp"), "item", "wi-2"), &keyed).unwrap();
        let kinds: Vec<String> = s.audit_rows().unwrap().into_iter().map(|r| r.kind).collect();
        assert_eq!(kinds, ["key.created", "item.moved", "item.cancelled", "item.moved"], "a committed stop row is vouched for");
        assert!(stop.unchained_written().is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_phone_is_recorded_as_phone_and_a_long_actor_is_cut_with_its_digest() {
        let d = dir("actor");
        let s = Store::open(&d).unwrap();
        let k = Signer::test();
        let item = |by: &str| {
            let n = crate::host::store::items::NewItem { title: "t".into(), item_type: crate::host_proto::ItemType::Task, description: String::new(), criteria: String::new(), status: crate::host_proto::ItemStatus::Todo, parent: None, priority: 0, labels: vec![], assignee: None, source: None, repo: None, target: None };
            s.item_create(&n, by, "dec", &k).unwrap();
        };
        item("phone:Ike's iPhone");
        item(&format!("extension:{}", "x".repeat(400)));
        let rows = s.audit_rows().unwrap();
        assert_eq!(rows[0].actor, "phone", "a device name is not a row's to hold");
        assert!(rows[1].actor.len() <= 256 && rows[1].actor.contains('~'), "{}", rows[1].actor);
        let _ = std::fs::remove_dir_all(&d);
    }
}
