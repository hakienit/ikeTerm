//! Every SQL statement of the Việc (IKE-305, docs/v1-work-item-spec.md 8.2 and 8.5): create, get, list, edit, the one status write, the flag, the
//! link and the questions the guards ask. The store checks no decider and no Việc text: `tasks/items.rs` does, and calls this.
//!
//! A write of a Việc is made here and nowhere else (a scan test holds it). No foreign key: the host checks every reference in the transaction
//! that writes it.
use super::audit::{append, commit};
use super::*;
use crate::host::audit::{NewRow, Signer};
use crate::host_proto::{ItemSource, ItemStatus, ItemType, WorkItem};
use crate::lang::tr;

/// The audit row of a Việc's decision: its actor and decider id are the ones the status row holds.
fn item_row(kind: &str, by: &str, decider_id: &str, item: &str) -> NewRow {
    NewRow { item_id: Some(item.to_string()), ..NewRow::new(kind, &crate::host::audit::actor(by), Some(decider_id), "item", item) }
}

/// A Việc as it is made, already checked by `tasks/items.rs`.
pub(in crate::host) struct NewItem {
    pub title: String,
    pub item_type: ItemType,
    pub description: String,
    pub criteria: String,
    pub status: ItemStatus,
    pub parent: Option<String>,
    pub priority: u8,
    pub labels: Vec<String>,
    pub assignee: Option<String>,
    pub source: Option<ItemSource>,
    /// The main worktree's path.
    pub repo: Option<String>,
}

/// What an edit changes, already checked: `None` leaves a field; for the four that may be emptied, `Some(None)` empties it.
#[derive(Default)]
pub(in crate::host) struct ItemChange {
    pub title: Option<String>,
    pub item_type: Option<ItemType>,
    pub description: Option<String>,
    pub criteria: Option<String>,
    pub parent: Option<Option<String>>,
    pub priority: Option<u8>,
    pub labels: Option<Vec<String>>,
    pub assignee: Option<Option<String>>,
    pub source: Option<Option<ItemSource>>,
    pub repo: Option<Option<String>>,
}

/// What the one status write did.
pub(in crate::host) enum StatusWrite {
    Written(Box<WorkItem>),
    /// The Việc is there and its status or revision is not the ones given.
    Changed,
    Missing,
}

/// What a link did, in the order the checks run.
pub(in crate::host) enum Linked {
    Done(Box<WorkItem>),
    NoTask,
    /// A step of a Plan or of a run: only a root links.
    NotRoot,
    Taken,
    NoItem,
    NoRepo,
    /// The status where a start is refused (Chờ xếp, Xong, Đã hủy).
    Status(ItemStatus),
}

/// The Việc a Lượt giao belongs to, as a start check needs it.
pub(in crate::host) struct ItemGate {
    pub status: ItemStatus,
    pub has_repo: bool,
}

impl ItemChange {
    /// The fields this change sets, put on `it`.
    fn apply(&self, it: &mut WorkItem) {
        if let Some(v) = &self.title {
            it.title.clone_from(v);
        }
        if let Some(v) = self.item_type {
            it.item_type = v;
        }
        if let Some(v) = &self.description {
            it.description.clone_from(v);
        }
        if let Some(v) = &self.criteria {
            it.criteria.clone_from(v);
        }
        if let Some(v) = &self.parent {
            it.parent.clone_from(v);
        }
        if let Some(v) = self.priority {
            it.priority = v;
        }
        if let Some(v) = &self.labels {
            it.labels.clone_from(v);
        }
        if let Some(v) = &self.assignee {
            it.assignee.clone_from(v);
        }
        if let Some(v) = &self.source {
            it.source.clone_from(v);
        }
        if let Some(v) = &self.repo {
            it.repo.clone_from(v);
        }
    }
}

const SELECT: &str = "SELECT id, key, type, parent_id, title, description, criteria, status, rev, priority, labels, assignee, source_tracker, source_key, source_url, \
    blocked, blocked_reason, repo, decided_by, decider_id, decided_at, created_at, updated_at FROM work_items";

/// A row as the database holds it; `cook` makes the answer, so a value that does not read is an error and never a panic.
struct Raw {
    id: String,
    key: String,
    item_type: String,
    parent: Option<String>,
    title: String,
    description: String,
    criteria: String,
    status: String,
    rev: i64,
    priority: i64,
    labels: String,
    assignee: Option<String>,
    source: (Option<String>, Option<String>, Option<String>),
    blocked: bool,
    blocked_reason: Option<String>,
    repo: Option<String>,
    decided_by: String,
    decider_id: String,
    decided_at: String,
    created_at: String,
    updated_at: String,
}

fn raw(r: &Row) -> rusqlite::Result<Raw> {
    Ok(Raw {
        id: r.get(0)?,
        key: r.get(1)?,
        item_type: r.get(2)?,
        parent: r.get(3)?,
        title: r.get(4)?,
        description: r.get(5)?,
        criteria: r.get(6)?,
        status: r.get(7)?,
        rev: r.get(8)?,
        priority: r.get(9)?,
        labels: r.get(10)?,
        assignee: r.get(11)?,
        source: (r.get(12)?, r.get(13)?, r.get(14)?),
        blocked: r.get::<_, i64>(15)? != 0,
        blocked_reason: r.get(16)?,
        repo: r.get(17)?,
        decided_by: r.get(18)?,
        decider_id: r.get(19)?,
        decided_at: r.get(20)?,
        created_at: r.get(21)?,
        updated_at: r.get(22)?,
    })
}

fn cook(r: Raw) -> Result<WorkItem, String> {
    let bad = |what: &str| format!("host.db: a Việc has {what} that this host does not know");
    let source = match r.source {
        (Some(tracker), Some(key), url) => Some(ItemSource { tracker, key, url }),
        _ => None,
    };
    Ok(WorkItem {
        // computed on read by `tasks/items.rs`, outside the store's mutex: it reads files
        repo_id: None,
        id: r.id,
        key: r.key,
        item_type: ItemType::parse(&r.item_type).ok_or_else(|| bad("a type"))?,
        parent: r.parent,
        title: r.title,
        description: r.description,
        criteria: r.criteria,
        status: ItemStatus::parse(&r.status).ok_or_else(|| bad("a status"))?,
        rev: u32::try_from(r.rev).map_err(|_| bad("a revision"))?,
        priority: u8::try_from(r.priority).map_err(|_| bad("a priority"))?,
        labels: serde_json::from_str(&r.labels).unwrap_or_default(),
        assignee: r.assignee,
        source,
        blocked: r.blocked,
        blocked_reason: r.blocked_reason,
        repo: r.repo,
        decided_by: r.decided_by,
        decider_id: r.decider_id,
        decided_at: r.decided_at,
        created_at: r.created_at,
        updated_at: r.updated_at,
    })
}

fn get(c: &Connection, id: &str) -> Result<Option<WorkItem>, String> {
    c.query_row(&format!("{SELECT} WHERE id = ?1"), [id], raw).optional().map_err(db_err)?.map(cook).transpose()
}

fn exists(c: &Connection, id: &str) -> Result<bool, String> {
    exists_row(c, "SELECT 1 FROM work_items WHERE id = ?1", id)
}

/// A parent must be there and may not be the Việc itself or one below it: walking up from the parent never reaches the Việc. `id` is none
/// for a Việc that is being made (it has no child yet). The walk is bounded, so a loop already in the file cannot hold it.
fn check_parent(c: &Connection, id: Option<&str>, parent: &str) -> Result<(), String> {
    if !exists(c, parent)? {
        return Err(tr("Việc cha không tồn tại", "the parent Việc is not there"));
    }
    let Some(id) = id else { return Ok(()) };
    let mut at = Some(parent.to_string());
    for _ in 0..10_000 {
        let Some(x) = at else { return Ok(()) };
        if x == id {
            return Err(tr("một Việc không thể là cha của chính nó hay của Việc cha nó", "a Việc cannot be its own parent or below itself"));
        }
        at = c.query_row("SELECT parent_id FROM work_items WHERE id = ?1", [&x], |r| r.get::<_, Option<String>>(0)).optional().map_err(db_err)?.flatten();
    }
    Err(tr("chuỗi Việc cha quá dài", "the chain of parents is too long"))
}

impl Store {
    /// Makes a Việc: its status row holds the decider from the first write (A1), and the counter goes up in the same transaction.
    pub(in crate::host) fn item_create(&self, n: &NewItem, by: &str, decider_id: &str, s: &Signer) -> Result<WorkItem, String> {
        // only Chờ xếp and Chưa giao are made: no other status is written by a create, whoever calls it (the close alone writes Xong)
        if !matches!(n.status, ItemStatus::Backlog | ItemStatus::Todo) {
            return Err(tr("một Việc mới ở Chờ xếp hoặc Chưa giao", "a new Việc is in Chờ xếp or Chưa giao"));
        }
        let id = new_id("wi")?;
        let now = now_iso();
        let labels = serde_json::to_string(&n.labels).map_err(|e| format!("host.db: {e}"))?;
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        if let Some(p) = &n.parent {
            check_parent(&tx, None, p)?;
        }
        let next: i64 = tx.query_row("SELECT next FROM work_item_counter WHERE id = 1", [], |r| r.get(0)).map_err(db_err)?;
        tx.execute("UPDATE work_item_counter SET next = next + 1 WHERE id = 1", []).map_err(db_err)?;
        let (st, sk, su) = match &n.source {
            Some(s) => (Some(s.tracker.as_str()), Some(s.key.as_str()), s.url.as_deref()),
            None => (None, None, None),
        };
        tx.execute(
            "INSERT INTO work_items (id, key, type, parent_id, title, description, criteria, status, rev, priority, labels, assignee, source_tracker, source_key, source_url, \
             blocked, repo, decided_by, decider_id, decided_at, created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9, ?10, ?11, ?12, ?13, ?14, 0, ?15, ?16, ?17, ?18, ?18, ?18)",
            params![id, format!("VIEC-{next}"), n.item_type.as_str(), n.parent, n.title, n.description, n.criteria, n.status.as_str(), n.priority, labels, n.assignee, st, sk, su, n.repo, by, decider_id, now],
        )
        .map_err(db_err)?;
        let item = get(&tx, &id)?.ok_or("host.db: the Việc just made is not there")?;
        append(&tx, &NewRow { to_state: Some(n.status.as_str().into()), rev_after: Some(1), ..item_row("item.created", by, decider_id, &id) }, s)?;
        commit(tx, s)?;
        Ok(item)
    }

    pub(in crate::host) fn item_get(&self, id: &str) -> Result<Option<WorkItem>, String> {
        get(&self.conn.lock().unwrap(), id)
    }

    /// A page, newest change first. `before` is the id of the last Việc of the page before: a page after one that is not there is an error.
    pub(in crate::host) fn item_list(&self, status: Option<ItemStatus>, parent: Option<&str>, limit: u32, before: Option<&str>) -> Result<Vec<WorkItem>, String> {
        let c = self.conn.lock().unwrap();
        // the cursor is the current `updated_at` of the `before` row: an edit between two pages can repeat rows, never skip one
        let after: Option<(String, String)> = match before {
            None => None,
            Some(b) => Some(c.query_row("SELECT updated_at, id FROM work_items WHERE id = ?1", [b], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(db_err)?.ok_or_else(|| tr("Việc để lật trang sau nó không tồn tại", "the Việc to page after is not there"))?),
        };
        let mut q = c
            .prepare(&format!(
                "{SELECT} WHERE (?1 IS NULL OR status = ?1) AND (?2 IS NULL OR parent_id = ?2) AND (?3 IS NULL OR updated_at < ?3 OR (updated_at = ?3 AND id < ?4)) \
                 ORDER BY updated_at DESC, id DESC LIMIT ?5"
            ))
            .map_err(db_err)?;
        let rows = q
            .query_map(params![status.map(|s| s.as_str()), parent, after.as_ref().map(|a| a.0.as_str()), after.as_ref().map(|a| a.1.as_str()), limit], raw)
            .map_err(db_err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_err)?;
        rows.into_iter().map(cook).collect()
    }

    /// Changes the fields given and never the status or the revision (AC31 a). `None`: no such Việc. The labels are written only when the edit
    /// sets them: a Việc whose stored labels do not read keeps that text, and is not made `[]` by an edit of another field.
    pub(in crate::host) fn item_edit(&self, id: &str, ch: &ItemChange, by: &str, decider_id: &str, s: Option<&Signer>) -> Result<Option<WorkItem>, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let Some(mut it) = get(&tx, id)? else { return Ok(None) };
        if let Some(Some(p)) = &ch.parent {
            check_parent(&tx, Some(id), p)?;
        }
        let repo_before = it.repo.clone();
        ch.apply(&mut it);
        let labels = ch.labels.as_ref().map(|l| serde_json::to_string(l).map_err(|e| format!("host.db: {e}"))).transpose()?;
        let (st, sk, su) = match &it.source {
            Some(s) => (Some(s.tracker.as_str()), Some(s.key.as_str()), s.url.as_deref()),
            None => (None, None, None),
        };
        tx.execute(
            "UPDATE work_items SET type = ?2, parent_id = ?3, title = ?4, description = ?5, criteria = ?6, priority = ?7, labels = COALESCE(?8, labels), \
             assignee = ?9, source_tracker = ?10, source_key = ?11, source_url = ?12, repo = ?13, updated_at = ?14 WHERE id = ?1",
            params![id, it.item_type.as_str(), it.parent, it.title, it.description, it.criteria, it.priority, labels, it.assignee, st, sk, su, it.repo, now_iso()],
        )
        .map_err(db_err)?;
        let item = get(&tx, id)?;
        // a change of where a start may work is a decision (set, changed or cleared); the other fields are not
        if repo_before != it.repo {
            let outcome = match (&repo_before, &it.repo) {
                (None, _) => "repo_set",
                (_, None) => "repo_cleared",
                _ => "repo_changed",
            };
            let s = s.ok_or("host.db: a change of the repo has no audit signer")?;
            append(&tx, &NewRow { outcome: Some(outcome.into()), ..item_row("item.edited", by, decider_id, id) }, s)?;
        }
        tx.commit().map_err(db_err)?;
        if let Some(s) = s {
            s.settle();
        }
        Ok(item)
    }

    /// THE status write (G5): one statement in one transaction. `kind` is the audit row's kind, from `tasks/items.rs`'s `move_kind`. It holds only if the status and the revision are the ones the client saw, and
    /// it writes the decider with the status. The last clause keeps `rev` inside `u32`: a write at the top is refused as changed. Callers: the
    /// close and the move of `tasks/items.rs`, and no other (a scan test holds it).
    #[allow(clippy::too_many_arguments)]
    pub(in crate::host) fn item_status_write(&self, id: &str, from: ItemStatus, rev: u32, to: ItemStatus, kind: &'static str, by: &str, decider_id: &str, s: &Signer) -> Result<StatusWrite, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let now = now_iso();
        let n = tx
            .execute(
                "UPDATE work_items SET status = ?1, rev = rev + 1, decided_by = ?2, decider_id = ?3, decided_at = ?4, updated_at = ?4 \
                 WHERE id = ?5 AND status = ?6 AND rev = ?7 AND rev < 4294967295",
                params![to.as_str(), by, decider_id, now, id, from.as_str(), rev],
            )
            .map_err(db_err)?;
        let out = if n == 1 {
            let row = NewRow { from_state: Some(from.as_str().into()), to_state: Some(to.as_str().into()), rev_before: Some(i64::from(rev)), rev_after: Some(i64::from(rev) + 1), ..item_row(kind, by, decider_id, id) };
            append(&tx, &row, s)?;
            StatusWrite::Written(Box::new(get(&tx, id)?.ok_or("host.db: the Việc just written is not there")?))
        } else if exists(&tx, id)? {
            StatusWrite::Changed
        } else {
            StatusWrite::Missing
        };
        commit(tx, s)?;
        Ok(out)
    }

    /// The blocked flag (A9): no revision and no status change. `None`: no such Việc.
    pub(in crate::host) fn item_block(&self, id: &str, blocked: bool, reason: Option<&str>, by: &str, decider_id: &str, s: &Signer) -> Result<Option<WorkItem>, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let n = tx.execute("UPDATE work_items SET blocked = ?2, blocked_reason = ?3, updated_at = ?4 WHERE id = ?1", params![id, blocked, if blocked { reason } else { None }, now_iso()]).map_err(db_err)?;
        let item = if n == 1 { get(&tx, id)? } else { None };
        if let Some(it) = &item {
            let rev = Some(i64::from(it.rev));
            append(&tx, &NewRow { rev_before: rev, rev_after: rev, ..item_row(if blocked { "item.blocked" } else { "item.unblocked" }, by, decider_id, id) }, s)?;
        }
        commit(tx, s)?;
        Ok(item)
    }

    /// Links a root Lượt giao to a Việc, every check and the write in one transaction (the caller holds the start lock).
    pub(in crate::host) fn item_link(&self, item_id: &str, task_id: &str, by: &str, decider_id: &str, s: &Signer) -> Result<Linked, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let task: Option<(Option<String>, Option<String>, Option<String>)> =
            tx.query_row("SELECT plan_id, run_id, work_item_id FROM tasks WHERE id = ?1", [task_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional().map_err(db_err)?;
        let Some((plan, run, linked)) = task else { return Ok(Linked::NoTask) };
        if plan.is_some() || run.is_some() {
            return Ok(Linked::NotRoot);
        }
        if linked.is_some() {
            return Ok(Linked::Taken);
        }
        let Some(item) = get(&tx, item_id)? else { return Ok(Linked::NoItem) };
        if item.repo.is_none() {
            return Ok(Linked::NoRepo);
        }
        if matches!(item.status, ItemStatus::Backlog | ItemStatus::Done | ItemStatus::Cancelled) {
            return Ok(Linked::Status(item.status));
        }
        tx.execute("UPDATE tasks SET work_item_id = ?1 WHERE id = ?2 AND work_item_id IS NULL", params![item_id, task_id]).map_err(db_err)?;
        append(&tx, &NewRow { task_id: Some(task_id.to_string()), ..item_row("item.linked", by, decider_id, item_id) }, s)?;
        commit(tx, s)?;
        Ok(Linked::Done(Box::new(item)))
    }

    /// Clears the link of a Lượt giao and says which Việc it was linked to; `None`: no such Lượt giao, or it is not linked.
    pub(in crate::host) fn item_unlink(&self, task_id: &str, by: &str, decider_id: &str, s: &Signer) -> Result<Option<String>, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let was: Option<String> = tx.query_row("SELECT work_item_id FROM tasks WHERE id = ?1", [task_id], |r| r.get(0)).optional().map_err(db_err)?.flatten();
        if let Some(item) = &was {
            tx.execute("UPDATE tasks SET work_item_id = NULL WHERE id = ?1", [task_id]).map_err(db_err)?;
            append(&tx, &NewRow { task_id: Some(task_id.to_string()), ..item_row("item.unlinked", by, decider_id, item) }, s)?;
        }
        commit(tx, s)?;
        Ok(was)
    }

    /// The one answer to "which Việc is this Lượt giao's": its own link, else its root's. One hop is enough: a run of a workflow makes its own
    /// root, and a Plan refuses a step as a root.
    pub(in crate::host) fn item_of_task(&self, task_id: &str) -> Result<Option<String>, String> {
        item_of_task_in(&self.conn.lock().unwrap(), task_id)
    }

    /// The status and the repo of the Việc a Lượt giao belongs to, for the start check; `None` when it belongs to none.
    pub(in crate::host) fn item_gate_of_task(&self, task_id: &str) -> Result<Option<ItemGate>, String> {
        let Some(item) = self.item_of_task(task_id)? else { return Ok(None) };
        let c = self.conn.lock().unwrap();
        let row: Option<(String, Option<String>)> = c.query_row("SELECT status, repo FROM work_items WHERE id = ?1", [&item], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(db_err)?;
        let Some((status, repo)) = row else { return Ok(None) };
        let status = ItemStatus::parse(&status).ok_or("host.db: a Việc has a status that this host does not know")?;
        Ok(Some(ItemGate { status, has_repo: repo.is_some() }))
    }

    /// Whether a lần chạy is going (`starting` or `running`) for a Lượt giao linked to the Việc directly, or for a step whose root is linked.
    pub(in crate::host) fn item_going(&self, item_id: &str) -> Result<bool, String> {
        let c = self.conn.lock().unwrap();
        c.query_row(
            "SELECT EXISTS (SELECT 1 FROM executions e JOIN tasks t ON t.id = e.task_id \
              WHERE e.observed IN ('starting', 'running') AND ( \
                t.work_item_id = ?1 \
                OR t.run_id IN (SELECT w.id FROM wf_runs w JOIN tasks r ON r.id = w.task_id WHERE r.work_item_id = ?1) \
                OR t.plan_id IN (SELECT p.id FROM plans p JOIN tasks r ON r.id = p.task_id WHERE r.work_item_id = ?1)))",
            [item_id],
            |r| r.get::<_, i64>(0),
        )
        .map(|n| n != 0)
        .map_err(db_err)
    }

    /// Whether a phone device is paired now: its id is a row of `phone_devices`.
    pub(in crate::host) fn item_device_paired(&self, device_id: &str) -> Result<bool, String> {
        exists_row(&self.conn.lock().unwrap(), "SELECT 1 FROM phone_devices WHERE id = ?1", device_id)
    }
}

/// `item_of_task` on a connection the caller holds, for the rows that are made in a transaction of their own (the audit row of a decision of a
/// Lượt giao's Việc).
pub(in crate::host) fn item_of_task_in(c: &Connection, task_id: &str) -> Result<Option<String>, String> {
    Ok(c.query_row(
        "SELECT COALESCE(t.work_item_id, \
           (SELECT r.work_item_id FROM wf_runs w JOIN tasks r ON r.id = w.task_id WHERE w.id = t.run_id), \
           (SELECT r.work_item_id FROM plans p JOIN tasks r ON r.id = p.task_id WHERE p.id = t.plan_id)) \
         FROM tasks t WHERE t.id = ?1",
        [task_id],
        |r| r.get::<_, Option<String>>(0),
    )
    .optional()
    .map_err(db_err)?
    .flatten())
}

fn exists_row(c: &Connection, sql: &str, id: &str) -> Result<bool, String> {
    c.query_row(sql, [id], |_| Ok(())).optional().map(|r| r.is_some()).map_err(db_err)
}
