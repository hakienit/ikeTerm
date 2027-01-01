//! Every SQL statement of the Việc (IKE-305, docs/v1-work-item-spec.md 8.2 and 8.5): create, get, list, edit, the one status write, the flag, the
//! link and the questions the guards ask. The store checks no decider and no Việc text: `tasks/items.rs` does, and calls this.
//!
//! A write of a Việc is made here and nowhere else (a scan test holds it). No foreign key: the host checks every reference in the transaction
//! that writes it.
use super::audit::{append, commit};
use super::*;
use crate::host::audit::{NewRow, Signer};
use super::agent_defs::{available_in, reads_in, Off};
use super::teams::team_name_in;
use super::workflow_uses::{use_label_in, UseLabel};
use super::places::{self, Removed};
use crate::host_proto::{assignee_text, AssigneeKind, AssigneeNow, AssigneeRef, ItemShown, ItemSource, ItemStatus, ItemType, WorkItem};
use std::collections::{BTreeMap, BTreeSet};
use crate::lang::tr;

/// The unmet checks a close goes over, with the id and hash of the list their names come from.
type OverUnmet<'a> = (&'a [CheckUnmet], &'a ListNamed);

/// The list the names of unmet checks come from.
#[derive(Debug, PartialEq)]
pub(in crate::host) struct ListNamed {
    pub id: String,
    /// The `list_hash` of the row that was read; `None`: its body is no JSON.
    pub hash: Option<String>,
    /// What the row of an entry with no name says in place of a state.
    pub nameless: &'static str,
}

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
    /// The typed assignee (V2-5), already shaped. The store checks it again in the write's transaction and derives the text from its name.
    pub target: Option<AssigneeRef>,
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
    /// The typed assignee to set (V2-5). Never beside `assignee`: `tasks/items.rs` refuses both.
    pub target: Option<AssigneeRef>,
}

/// Why a typed assignee is not set (V2-5, 19.3). The store answers one as an `Err(String)` equal to `text()`, and `tasks/items.rs` reads it back.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(in crate::host) enum TargetOff {
    NoAgent,
    AgentOff,
    NoTeam,
    NoUse,
    UseOff,
}

impl TargetOff {
    pub(in crate::host) const ALL: [TargetOff; 5] = [TargetOff::NoAgent, TargetOff::AgentOff, TargetOff::NoTeam, TargetOff::NoUse, TargetOff::UseOff];

    /// The fixed text the store answers with; the words the client reads are made from the variant.
    pub(in crate::host) fn text(self) -> &'static str {
        match self {
            TargetOff::NoAgent => "typed assignee: there is no such agent",
            TargetOff::AgentOff => "typed assignee: the agent is not available",
            TargetOff::NoTeam => "typed assignee: there is no such team",
            TargetOff::NoUse => "typed assignee: there is no such use",
            TargetOff::UseOff => "typed assignee: the use cannot be used",
        }
    }

    pub(in crate::host) fn from_text(s: &str) -> Option<TargetOff> {
        TargetOff::ALL.into_iter().find(|o| o.text() == s)
    }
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

/// The Việc a run is made for (V1-5): written with the run, in its transaction (`wfrun_create_linked`).
pub(in crate::host) struct RunItemLink<'a> {
    pub item: &'a str,
    pub by: &'a str,
    pub decider_id: &'a str,
    /// A column rule's start (V1-8): what it was decided on, compared again inside the run's transaction (`rule_expect_in`). `None`: the Desktop's.
    pub rule: Option<&'a super::column_rules::RuleExpect>,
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
    blocked, blocked_reason, repo, decided_by, decider_id, decided_at, created_at, updated_at, assignee_kind, assignee_id FROM work_items";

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
    pair: Pair,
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
        pair: pair_of(r),
    })
}

/// The two typed columns as a row holds them, read leniently so a value that is not text is a pair that does not read, never a failed read.
enum Pair {
    Empty,
    Reads(AssigneeKind, String),
    Broken,
}

fn pair_of(r: &Row) -> Pair {
    match (cell_text(r, 23), cell_text(r, 24)) {
        (Some(None), Some(None)) => Pair::Empty,
        (Some(Some(k)), Some(Some(id))) => match AssigneeKind::parse(&k) {
            Some(kind) if AssigneeRef { kind, id: id.clone() }.shape() => Pair::Reads(kind, id),
            _ => Pair::Broken,
        },
        _ => Pair::Broken,
    }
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
        // the two columns alone; what the target is now is filled where an answer is built (`tasks/items.rs`), never here
        assignee_target: match r.pair {
            Pair::Empty => None,
            Pair::Reads(kind, id) => Some(AssigneeNow { kind: Some(kind), id: Some(id), ..Default::default() }),
            Pair::Broken => Some(AssigneeNow::unreadable()),
        },
    })
}

pub(super) fn get(c: &Connection, id: &str) -> Result<Option<WorkItem>, String> {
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

/// The page of `item_list` on a connection the caller holds (the read model of a Việc reads its page and what hangs on it in one hold).
pub(super) fn list_in(c: &Connection, status: Option<ItemStatus>, parent: Option<&str>, limit: u32, before: Option<&str>) -> Result<Vec<WorkItem>, String> {
    // The cursor is the current `updated_at` of the `before` row. An edit of that row between two pages repeats rows; an edit of a row not yet
    // read moves it above the cursor, so this read misses it (IKE-348). A reader that needs every row reads again from the first page.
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

/// The two typed columns as text, with nothing parsed: `None` is NULL, and a value that is not text is an empty text that no target equals.
fn stored_pair_in(c: &Connection, id: &str) -> Result<(Option<String>, Option<String>), String> {
    // NULL is `None`; a value that is not text reads as an empty text that no target equals
    let read = |r: &Row, i: usize| cell_text(r, i).unwrap_or_else(|| Some(String::new()));
    Ok(c.query_row("SELECT assignee_kind, assignee_id FROM work_items WHERE id = ?1", [id], |r| Ok((read(r, 0), read(r, 1)))).optional().map_err(db_err)?.unwrap_or((None, None)))
}

/// The target of a typed assignee and the old text its name makes (V2-5, 20.3), read on the connection or transaction `c`. With `check`, a target that is
/// not to be set is refused with why (`TargetOff`), and the name that cannot be read refuses it with its kind's text; without it nothing is refused and a
/// name that cannot be read is `None`. Every bridge reads leniently, so only a store error is the outer `Err`. Nothing is written.
pub(super) fn target_in(c: &Connection, t: &AssigneeRef, check: bool) -> Result<Result<Option<String>, TargetOff>, String> {
    let id = t.id.as_str();
    let (name, off) = match t.kind.as_str() {
        "agent" => {
            if check {
                match available_in(c, &[id])? {
                    Some((_, Off::Missing)) => return Ok(Err(TargetOff::NoAgent)),
                    Some((_, Off::NotAvailable)) => return Ok(Err(TargetOff::AgentOff)),
                    None => {}
                }
            }
            (super::role_name_in(c, id)?.and_then(|n| assignee_text(&n)), TargetOff::AgentOff)
        }
        "team" => {
            let name = team_name_in(c, id)?;
            if check && name.is_none() {
                return Ok(Err(TargetOff::NoTeam));
            }
            (name.flatten().and_then(|n| assignee_text(&n)), TargetOff::NoTeam)
        }
        _ => {
            let label = use_label_in(c, id)?;
            if check && matches!(label, UseLabel::NoRow) {
                return Ok(Err(TargetOff::NoUse));
            }
            let name = match label {
                UseLabel::Iketerm { workflow_name } => workflow_name,
                UseLabel::Repo { file_name } => Some(file_name),
                UseLabel::NoRow | UseLabel::Unreadable => None,
            };
            (name.and_then(|n| assignee_text(&n)), TargetOff::UseOff)
        }
    };
    if check && name.is_none() {
        return Ok(Err(off));
    }
    Ok(Ok(name))
}

/// The columns a card of the bot is compared with, as they are stored.
fn shown_in(c: &Connection, id: &str) -> Result<ItemShown, String> {
    c.query_row("SELECT status, rev, title, assignee, assignee_kind, assignee_id, repo FROM work_items WHERE id = ?1", [id], |r| {
        Ok(ItemShown { status: r.get(0)?, rev: r.get(1)?, title: r.get(2)?, assignee: r.get(3)?, assignee_kind: r.get(4)?, assignee_id: r.get(5)?, repo: r.get(6)? })
    })
    .map_err(db_err)
}

/// Whether a Việc names the record `id` of `kind` ("team" or "use") as its typed assignee: the guard of the two deletes. A pair that does not read names
/// nothing.
pub(super) fn items_naming(c: &Connection, kind: &str, id: &str) -> Result<bool, String> {
    c.query_row("SELECT EXISTS (SELECT 1 FROM work_items WHERE assignee_kind = ?1 AND assignee_id = ?2)", [kind, id], |r| r.get::<_, i64>(0)).map(|n| n != 0).map_err(db_err)
}

/// A pair that reads whose record cannot be read: kind and id stay (the Desktop still names the record), and the answer says it does not read: an agent by
/// its state word `unreadable`, a Đội or a use by the flag.
fn unread_now(kind: &str, id: &str) -> AssigneeNow {
    match kind {
        "agent" => AssigneeNow::agent(id, Some("unreadable")),
        "team" => AssigneeNow { unreadable: true, ..AssigneeNow::team(id, true) },
        _ => AssigneeNow { unreadable: true, ..AssigneeNow::of_use(id, true, false) },
    }
}

/// What one typed assignee is now, for an answer. A read that fails is `unreadable`, never an error.
fn now_of(c: &Connection, kind: &str, id: &str) -> Result<AssigneeNow, String> {
    Ok(match kind {
        // a record that cannot be read at all (the strict read of `reads_in` fails on a column that is not what it should be) is an agent in the state
        // `unreadable`, as one whose content does not parse: the pair still reads, so kind and id stay
        "agent" => match reads_in(c, &[id.to_string()]) {
            Err(_) => unread_now(kind, id),
            Ok(rows) => match rows.first() {
                None => AssigneeNow::agent(id, None),
                Some(r) => AssigneeNow::agent(id, Some(r.state_now().map_or("unreadable", |s| s.as_str()))),
            },
        },
        "team" => AssigneeNow::team(id, team_name_in(c, id)?.is_some()),
        _ => match use_label_in(c, id)? {
            UseLabel::NoRow => AssigneeNow::of_use(id, false, false),
            // the pair reads and the row does not: kind and id stay (the Desktop still names the record), `unreadable` says the rest
            UseLabel::Unreadable => unread_now(kind, id),
            UseLabel::Iketerm { workflow_name } => AssigneeNow::of_use(id, true, workflow_name.is_none()),
            UseLabel::Repo { .. } => AssigneeNow::of_use(id, true, false),
        },
    })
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
        // V2-5: the typed assignee is checked here again, in the transaction that writes it (the authority); its name is the old text
        let (text, kind, target_id) = match &n.target {
            None => (n.assignee.clone(), None, None),
            Some(t) => match target_in(&tx, t, true)? {
                Err(off) => return Err(off.text().to_string()),
                Ok(name) => (name, Some(t.kind.as_str()), Some(t.id.as_str())),
            },
        };
        let next: i64 = tx.query_row("SELECT next FROM work_item_counter WHERE id = 1", [], |r| r.get(0)).map_err(db_err)?;
        tx.execute("UPDATE work_item_counter SET next = next + 1 WHERE id = 1", []).map_err(db_err)?;
        let (st, sk, su) = match &n.source {
            Some(s) => (Some(s.tracker.as_str()), Some(s.key.as_str()), s.url.as_deref()),
            None => (None, None, None),
        };
        tx.execute(
            "INSERT INTO work_items (id, key, type, parent_id, title, description, criteria, status, rev, priority, labels, assignee, source_tracker, source_key, source_url, \
             blocked, repo, decided_by, decider_id, decided_at, created_at, updated_at, assignee_kind, assignee_id) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9, ?10, ?11, ?12, ?13, ?14, 0, ?15, ?16, ?17, ?18, ?18, ?18, ?19, ?20)",
            params![id, format!("VIEC-{next}"), n.item_type.as_str(), n.parent, n.title, n.description, n.criteria, n.status.as_str(), n.priority, labels, text, st, sk, su, n.repo, by, decider_id, now, kind, target_id],
        )
        .map_err(db_err)?;
        let item = get(&tx, &id)?.ok_or("host.db: the Việc just made is not there")?;
        append(&tx, &NewRow { to_state: Some(n.status.as_str().into()), rev_after: Some(1), ..item_row("item.created", by, decider_id, &id) }, s)?;
        commit(tx, s)?;
        Ok(item)
    }

    /// The check of a typed assignee with no write, before any key is asked: `None` when it is to be set or is kept (an edit of a Việc that already holds
    /// it, not checked again), else why not. `item_create` and `item_edit` check again in their transaction, which is the authority.
    pub(in crate::host) fn item_target_check(&self, item: Option<&str>, t: &AssigneeRef) -> Result<Option<TargetOff>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(id) = item
            && stored_pair_in(&c, id)? == (Some(t.kind.as_str().to_string()), Some(t.id.clone()))
        {
            return Ok(None);
        }
        Ok(target_in(&c, t, true)?.err())
    }

    /// What each typed assignee in `pairs` is now, under one hold of the connection: a pair whose read fails is `unreadable` and the others still answer.
    pub(in crate::host) fn assignee_now(&self, pairs: &BTreeSet<(String, String)>) -> BTreeMap<(String, String), AssigneeNow> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        pairs.iter().map(|(k, id)| ((k.clone(), id.clone()), now_of(&c, k, id).unwrap_or_else(|_| unread_now(k, id)))).collect()
    }

    /// For the bot's options: the name a typed assignee is written with and whether the write takes it now, both by the write's own check.
    /// `kind` is "agent", "team" or "use". Nothing is written.
    pub(in crate::host) fn bot_target(&self, kind: &str, id: &str) -> Result<(Option<String>, bool), String> {
        let Some(kind) = AssigneeKind::parse(kind) else { return Ok((None, false)) };
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let target = AssigneeRef { kind, id: id.into() };
        let name = target_in(&c, &target, false)?.ok().flatten();
        Ok((name, target.shape() && target_in(&c, &target, true)?.is_ok()))
    }

    pub(in crate::host) fn item_get(&self, id: &str) -> Result<Option<WorkItem>, String> {
        get(&self.conn.lock().unwrap(), id)
    }

    /// A page, newest change first. `before` is the id of the last Việc of the page before: a page after one that is not there is an error.
    pub(in crate::host) fn item_list(&self, status: Option<ItemStatus>, parent: Option<&str>, limit: u32, before: Option<&str>) -> Result<Vec<WorkItem>, String> {
        list_in(&self.conn.lock().unwrap(), status, parent, limit, before)
    }

    /// Changes the fields given and never the status or the revision (AC31 a). The labels are written only when the edit sets them: a Việc
    /// whose stored labels do not read keeps that text, and is not made `[]` by an edit of another field.
    ///
    /// `shown`: the edit is a card of the bot. It is written only when the Việc is still as shown and does not hold the target, else the
    /// answer is `Changed`. In the same transaction the waiting starts of its Tasks go (they are the second answer) and the card gets its
    /// audit row.
    pub(in crate::host) fn item_edit(&self, id: &str, ch: &ItemChange, by: &str, decider_id: &str, s: Option<&Signer>, shown: Option<&ItemShown>) -> Result<(StatusWrite, Vec<Removed>), String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let Some(mut it) = get(&tx, id)? else { return Ok((StatusWrite::Missing, vec![])) };
        if let Some(Some(p)) = &ch.parent {
            check_parent(&tx, Some(id), p)?;
        }
        let repo_before = it.repo.clone();
        // V2-5: what the two typed columns become. `None` leaves them as they are, byte for byte (a pair that does not read stays so)
        let stored_pair = stored_pair_in(&tx, id)?;
        let stored_text = it.assignee.clone();
        if let Some(shown) = shown {
            let held = ch.target.as_ref().is_some_and(|t| stored_pair == (Some(t.kind.as_str().to_string()), Some(t.id.clone())));
            if held || shown_in(&tx, id)? != *shown {
                return Ok((StatusWrite::Changed, vec![]));
            }
        }
        let mut pair: Option<(Option<&str>, Option<&str>)> = None;
        match (&ch.target, &ch.assignee) {
            (Some(t), _) => {
                if stored_pair == (Some(t.kind.as_str().to_string()), Some(t.id.clone())) {
                    // a kept target is not checked again: the text is refreshed only when the name reads now
                    if let Ok(Some(name)) = target_in(&tx, t, false)? {
                        it.assignee = Some(name);
                    }
                } else {
                    match target_in(&tx, t, true)? {
                        Err(off) => return Err(off.text().to_string()),
                        Ok(name) => it.assignee = name,
                    }
                    pair = Some((Some(t.kind.as_str()), Some(t.id.as_str())));
                }
            }
            // the text of an older Desktop: equal to the stored one it changes nothing, any other text ends the typed value
            (None, Some(Some(text))) if Some(text) != stored_text.as_ref() => pair = Some((None, None)),
            (None, Some(None)) => pair = Some((None, None)),
            _ => {}
        }
        ch.apply(&mut it);
        let labels = ch.labels.as_ref().map(|l| serde_json::to_string(l).map_err(|e| format!("host.db: {e}"))).transpose()?;
        let (st, sk, su) = match &it.source {
            Some(s) => (Some(s.tracker.as_str()), Some(s.key.as_str()), s.url.as_deref()),
            None => (None, None, None),
        };
        tx.execute(
            "UPDATE work_items SET type = ?2, parent_id = ?3, title = ?4, description = ?5, criteria = ?6, priority = ?7, labels = COALESCE(?8, labels), \
             assignee = ?9, source_tracker = ?10, source_key = ?11, source_url = ?12, repo = ?13, updated_at = ?14, \
             assignee_kind = CASE WHEN ?15 THEN ?16 ELSE assignee_kind END, assignee_id = CASE WHEN ?15 THEN ?17 ELSE assignee_id END WHERE id = ?1",
            params![id, it.item_type.as_str(), it.parent, it.title, it.description, it.criteria, it.priority, labels, it.assignee, st, sk, su, it.repo, now_iso(), pair.is_some(), pair.and_then(|p| p.0), pair.and_then(|p| p.1)],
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
        let mut removed = vec![];
        if shown.is_some() {
            let s = s.ok_or("host.db: a card of the bot has no audit signer")?;
            removed = places::remove_of_item(&tx, id)?;
            append(&tx, &NewRow { outcome: Some("assign".into()), ..item_row("bot_card.approved", by, decider_id, id) }, s)?;
        }
        let item = item.ok_or("host.db: the Việc just written is not there")?;
        tx.commit().map_err(db_err)?;
        if let Some(s) = s {
            s.settle();
        }
        Ok((StatusWrite::Written(Box::new(item)), removed))
    }

    /// THE status write (G5): one statement in one transaction. `kind` is the audit row's kind, from `tasks/items.rs`'s `move_kind`. It holds only if the status and the revision are the ones the client saw, and
    /// it writes the decider with the status. The last clause keeps `rev` inside `u32`: a write at the top is refused as changed. Callers: the
    /// close and the move of `tasks/items.rs`, and no other (a scan test holds it).
    ///
    /// `over`: the unmet checks a close goes over, with the list their names come from. Each gets its own audit row in the same
    /// transaction, so nothing is written when one of them cannot be.
    #[allow(clippy::too_many_arguments)]
    pub(in crate::host) fn item_status_write(&self, id: &str, from: ItemStatus, rev: u32, to: ItemStatus, kind: &'static str, by: &str, decider_id: &str, over: Option<OverUnmet>, s: &Signer) -> Result<StatusWrite, String> {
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
            if let Some((unmet, list)) = over {
                for u in unmet {
                    // an entry with no name stands for the whole list: the row names the list instead
                    let (target_kind, target, state) = if u.name.is_empty() { ("check_list", &list.id, list.nameless) } else { ("check", &u.name, u.state.as_str()) };
                    let row = item_row("item.closed_unmet", by, decider_id, id);
                    let row = NewRow { target_kind: target_kind.into(), target_id: target.clone(), from_state: Some(state.into()), to_state: list.hash.clone(), ..row };
                    append(&tx, &row, s)?;
                }
            }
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
        link_in(&tx, item_id, task_id, by, decider_id, s)?;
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
            cost_link_in(&tx, task_id, None, Some(item))?;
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

    /// `run_going_in` for the check a start makes before it makes anything.
    pub(in crate::host) fn item_run_going(&self, item_id: &str) -> Result<bool, String> {
        run_going_in(&self.conn.lock().unwrap(), item_id, "")
    }

    /// The status and the repo of a Việc by its id, for the check of a start that names it; `None`: no such Việc.
    pub(in crate::host) fn item_gate(&self, item_id: &str) -> Result<Option<ItemGate>, String> {
        let c = self.conn.lock().unwrap();
        gate_in(&c, item_id)
    }

    /// The status and the repo of the Việc a Lượt giao belongs to, for the start check; `None` when it belongs to none.
    pub(in crate::host) fn item_gate_of_task(&self, task_id: &str) -> Result<Option<ItemGate>, String> {
        let Some(item) = self.item_of_task(task_id)? else { return Ok(None) };
        self.item_gate(&item)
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

    /// The Việc of a Task and who it is given to, as one text: a request keeps it and is removed when it changed (Q16). The Việc id is the first
    /// part, empty for none.
    pub(in crate::host) fn request_given(&self, task: &str) -> Result<String, String> {
        self.conn
            .lock()
            .unwrap()
            .query_row(
                "SELECT COALESCE(t.work_item_id, '') || char(31) || COALESCE(w.assignee, '') || char(31) || COALESCE(w.assignee_kind, '') || char(31) || COALESCE(w.assignee_id, '')
                 FROM tasks t LEFT JOIN work_items w ON w.id = t.work_item_id WHERE t.id = ?1",
                [task],
                |r| r.get(0),
            )
            .map_err(db_err)
    }
}

/// The three writes of a link: the column, the cost records and the `item.linked` row. The only place that makes them; `item_link` and
/// `wfrun_create_linked` call it, in a transaction of their own, after their checks.
pub(super) fn link_in(tx: &rusqlite::Transaction, item_id: &str, task_id: &str, by: &str, decider_id: &str, s: &Signer) -> Result<(), String> {
    // the callers checked that the root is there and free: a row count other than 1 is a fault, and nothing is written (the transaction ends unkept)
    let n = tx.execute("UPDATE tasks SET work_item_id = ?1 WHERE id = ?2 AND work_item_id IS NULL", params![item_id, task_id]).map_err(db_err)?;
    if n != 1 {
        return Err("host.db: the Lượt giao to link is not there, or is linked already".into());
    }
    cost_link_in(tx, task_id, Some(item_id), None)?;
    // V1-8, D16: what the Desktop gave last, and at which revision, so the move into Đang làm that follows a give is known as its follow-up. A link
    // by a rule leaves it alone.
    if by == CLIENT_DESKTOP {
        tx.execute("UPDATE work_items SET given_rev = rev, given_task = ?2 WHERE id = ?1", params![item_id, task_id]).map_err(db_err)?;
    }
    append(tx, &NewRow { task_id: Some(task_id.to_string()), ..item_row("item.linked", by, decider_id, item_id) }, s)
}

/// What `wfrun_create_in` answers when the Việc it would link has a run going; the engine reads it back by equality.
pub(in crate::host) const RUN_GOING: &str = "a workflow run of the Việc is going";

/// Whether a workflow run of a Lượt giao of this Việc is in `running` (one that waits at a stage gate is too), the run `but` left out. A start
/// that names the Việc, and a resume of one of its runs, are refused then. A Lượt giao with no workflow and a Plan are not asked.
pub(super) fn run_going_in(c: &Connection, item_id: &str, but: &str) -> Result<bool, String> {
    c.query_row("SELECT EXISTS(SELECT 1 FROM tasks t JOIN wf_runs w ON w.task_id = t.id WHERE t.work_item_id = ?1 AND w.state = 'running' AND w.id <> ?2)", [item_id, but], |r| r.get(0)).map_err(db_err)
}

/// The Việc of a start as the link needs it, read in the run's transaction: it must still be there, with a repo, in a status a start accepts.
/// Under the start lock nothing else writes it, so an error here is a fault of the store.
pub(super) fn gate_open_in(tx: &Connection, item_id: &str) -> Result<(), String> {
    match gate_in(tx, item_id)? {
        Some(ItemGate { status, has_repo: true }) if !matches!(status, ItemStatus::Backlog | ItemStatus::Done | ItemStatus::Cancelled) => Ok(()),
        _ => Err("host.db: the Việc of the run is gone, closed or without a repo".into()),
    }
}

fn gate_in(c: &Connection, item_id: &str) -> Result<Option<ItemGate>, String> {
    let row: Option<(String, Option<String>)> = c.query_row("SELECT status, repo FROM work_items WHERE id = ?1", [item_id], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(db_err)?;
    let Some((status, repo)) = row else { return Ok(None) };
    let status = ItemStatus::parse(&status).ok_or("host.db: a Việc has a status that this host does not know")?;
    Ok(Some(ItemGate { status, has_repo: repo.is_some() }))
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

/// A link to a ticket or a pull request without anything that could be a secret: `http` or `https` only. A link whose text before the last `@`
/// (after `://`) holds a `/`, `?`, `#` or `\` is refused whole: that `@` is in the path, the query or the fragment, and what follows it would pass
/// for a host. Otherwise everything up to that last `@` is userinfo and is dropped; then the query and the fragment are cut; the host is what
/// comes before the first `/`, a port is digits, and the path is plain URL text (ASCII, no quote, bracket, bar, brace, backslash or caret).
/// `None` for anything else. The one function that cleans an address: the source link of a Việc, what a forge answers when a pull request is made
/// (Tạo PR and the push gate), and what a deleted run leaves on its Việc. Pure.
pub(in crate::host) fn clean_url(url: &str) -> Option<String> {
    let url = url.trim();
    if url.is_empty() || url.len() > LINK_MAX || url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return None;
    }
    let (scheme, rest) = url.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return None;
    }
    // userinfo holds none of `/ ? # \`: refused whole, before anything is cut (see above)
    let rest = match rest.rfind('@') {
        Some(i) if rest[..i].contains(['/', '?', '#', '\\']) => return None,
        Some(i) => &rest[i + 1..],
        None => rest,
    };
    let rest = &rest[..rest.find(['?', '#']).unwrap_or(rest.len())];
    let (host, path) = rest.find('/').map_or((rest, ""), |i| rest.split_at(i));
    let (name, port) = if host.starts_with('[') {
        let end = host.find(']')?;
        let (n, r) = host.split_at(end + 1);
        if !n[1..end].chars().all(|c| c.is_ascii_hexdigit() || matches!(c, ':' | '.')) || n.len() == 2 {
            return None;
        }
        (n, if r.is_empty() { None } else { Some(r.strip_prefix(':')?) })
    } else {
        match host.rsplit_once(':') {
            Some((n, p)) => (n, Some(p)),
            None => (host, None),
        }
    };
    let name_ok = host.starts_with('[') || (!name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_')));
    let port_ok = port.is_none_or(|p| !p.is_empty() && p.len() <= 5 && p.chars().all(|c| c.is_ascii_digit()));
    // what is kept after the host is plain URL text (RFC 3986: unreserved, sub-delims, `%`, `:`, `/`): no quote, angle bracket, backtick, bar,
    // brace, backslash, caret, and no character outside ASCII (zero-width, bidi override, look-alikes)
    let path_ok = path.chars().all(|c| c.is_ascii_alphanumeric() || "-._~!$&'()*+,;=%:/".contains(c));
    (name_ok && port_ok && path_ok).then(|| format!("{scheme}://{host}{path}"))
}

/// The cost records of a root Lượt giao move with its link (PM, 2026-12-12: unlink takes the counted cost off). Each record names the root it was
/// counted under (`root`, never changed), and a link or an unlink moves only the records whose `root` is the Task named: a link gives those that
/// belong to no Việc to `item`, an unlink takes those of `was` away from it. A Plan step that a deleted run left on its own is a root of its own
/// afterwards: what it cost before the deletion has the deleted run's root and stays where it was counted, through any link and unlink of the step.
/// Called after the guard, in its transaction.
fn cost_link_in(tx: &Connection, task: &str, item: Option<&str>, was: Option<&str>) -> Result<(), String> {
    match (item, was) {
        (Some(item), None) => tx.execute("UPDATE item_costs SET item_id = ?2 WHERE root = ?1 AND item_id IS NULL", params![task, item]),
        (None, Some(was)) => tx.execute("UPDATE item_costs SET item_id = NULL WHERE root = ?1 AND item_id = ?2", params![task, was]),
        _ => return Ok(()),
    }
    .map(|_| ())
    .map_err(db_err)
}

/// What a deleted run leaves on its Việc (`delete_run`, before its first delete): the newest cleaned pull request address of every Task of the chain
/// as it is before the deletion, when the root is linked. `tasks` holds the root and the run's steps; the step Tasks of the Plans on them, which
/// `delete_run` keeps (it only clears their `plan_id`), count too: without the copy their address would be lost to the Việc. A Lượt giao's address
/// counts at its `pr_at`, a push gate's at its `decided_at`; a candidate with no time or an address that does not clean is dropped. On the same
/// second the root's own address wins, then a step's, then a gate's. It replaces the address already kept only if it is newer. No revision,
/// status, decider or `updated_at` changes; no event and no audit row. Nothing sets the column but this.
pub(super) fn item_pr_keep_in(tx: &Connection, root: &str, tasks: &[String]) -> Result<(), String> {
    let Some(item) = item_of_task_in(tx, root)? else { return Ok(()) };
    // (task, rank): the root first, the other deleted Tasks and the kept steps of the Plans after
    let mut all: Vec<(String, u8)> = tasks.iter().map(|t| (t.clone(), u8::from(t != root))).collect();
    for t in tasks {
        let mut q = tx.prepare("SELECT id FROM tasks WHERE plan_id IN (SELECT id FROM plans WHERE task_id = ?1)").map_err(db_err)?;
        let kept = q.query_map([t], |r| r.get::<_, String>(0)).map_err(db_err)?;
        for k in kept {
            all.push((k.map_err(db_err)?, 1));
        }
    }
    // (time, rank, address): the latest time, and on a tie the lowest rank
    let mut best: Option<(String, u8, String)> = None;
    let mut offer = |at: Option<String>, rank: u8, url: Option<String>| {
        let (Some(at), Some(url)) = (at, url.and_then(|u| clean_url(&u))) else { return };
        if best.as_ref().is_none_or(|(b, r, _)| at > *b || (at == *b && rank < *r)) {
            best = Some((at, rank, url));
        }
    };
    for (t, rank) in &all {
        let own: Option<(Option<String>, Option<String>)> = tx.query_row("SELECT pr_at, pr_url FROM tasks WHERE id = ?1", [t], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(db_err)?;
        if let Some((at, url)) = own {
            offer(at, *rank, url);
        }
        let mut q = tx.prepare("SELECT decided_at, push FROM gates WHERE task_id = ?1 AND push IS NOT NULL").map_err(db_err)?;
        let gates = q.query_map([t], |r| Ok((r.get::<_, Option<String>>(0)?, r.get::<_, String>(1)?))).map_err(db_err)?;
        for g in gates {
            let (at, push) = g.map_err(db_err)?;
            // JSON that does not read is no address
            let url = serde_json::from_str::<serde_json::Value>(&push).ok().and_then(|v| v.get("url").and_then(|u| u.as_str().map(String::from)));
            offer(at, 2, url);
        }
    }
    if let Some((at, _, url)) = best {
        tx.execute("UPDATE work_items SET pr_url = ?2, pr_at = ?3 WHERE id = ?1 AND (pr_at IS NULL OR pr_at < ?3)", params![item, url, at]).map_err(db_err)?;
    }
    Ok(())
}

impl Store {
    /// Keeps the address of a pull request that was made for a Lượt giao (`review.pr_create`), cleaned again here so that no raw address reaches the
    /// store whoever calls. False: there is no such Lượt giao, or the address does not clean (nothing is written).
    pub(in crate::host) fn task_pr_set(&self, task: &str, url: &str) -> Result<bool, String> {
        let Some(url) = clean_url(url) else { return Ok(false) };
        let n = self.conn.lock().unwrap().execute("UPDATE tasks SET pr_url = ?2, pr_at = ?3 WHERE id = ?1", params![task, url, now_iso()]).map_err(db_err)?;
        Ok(n > 0)
    }
}

fn exists_row(c: &Connection, sql: &str, id: &str) -> Result<bool, String> {
    c.query_row(sql, [id], |_| Ok(())).optional().map(|r| r.is_some()).map_err(db_err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::store::{migrations, NewRun, RunStageSeed};

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("iketerm-itemcost-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn bytes(d: &Path) -> Vec<u8> {
        let mut all = std::fs::read(db_path(d)).unwrap();
        all.extend(std::fs::read(d.join("host.db-wal")).unwrap_or_default());
        all
    }

    fn new_task(title: &str) -> NewTask {
        NewTask { title: title.into(), prompt: "p".into(), cwd: "/tmp/r".into(), repo: None, legacy: None, grant: None }
    }

    fn task(s: &Store, title: &str) -> Task {
        s.task_create(&new_task(title), &Decider::desktop()).unwrap()
    }

    /// A Việc that a Lượt giao may be linked to (Chưa giao, with a repo).
    fn viec(s: &Store, k: &Signer) -> WorkItem {
        let n = NewItem { title: "v".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: ItemStatus::Todo, parent: None, priority: 0, labels: vec![], assignee: None, source: None, repo: Some("/tmp/r".into()), target: None };
        s.item_create(&n, "desktop", "fp", k).unwrap()
    }

    fn link(s: &Store, item: &str, task: &str, k: &Signer) {
        assert!(matches!(s.item_link(item, task, "desktop", "fp", k).unwrap(), Linked::Done(_)), "the link is made");
    }

    /// A lần chạy of `task`, ended `exited` with this cost; returns its id.
    fn end(s: &Store, task: &str, cost: Option<f64>) -> String {
        let e = s.execution_create(task, &format!("sess-{}", new_id("x").unwrap()), None).unwrap();
        s.execution_update(&e.id, &ExecutionPatch { observed: Some(ExecutionObserved::Exited), cost_usd: cost, ..Default::default() }).unwrap();
        e.id
    }

    /// `(sum of usd, rows, costed)` of the Việc's records.
    fn costs(s: &Store, item: &str) -> (f64, i64, i64) {
        s.conn.lock().unwrap().query_row("SELECT COALESCE(SUM(usd), 0), COUNT(*), COALESCE(SUM(costed), 0) FROM item_costs WHERE item_id = ?1", [item], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap()
    }

    fn count(s: &Store, sql: &str) -> i64 {
        s.conn.lock().unwrap().query_row(sql, [], |r| r.get(0)).unwrap()
    }

    fn sql(s: &Store, sql: &str, p: impl rusqlite::Params) {
        s.conn.lock().unwrap().execute(sql, p).unwrap();
    }

    /// Every row of every table but `skip`, as text: two dumps that are equal are two stores that are equal.
    fn dump(s: &Store, skip: &[&str]) -> String {
        let c = s.conn.lock().unwrap();
        let names: Vec<String> = c.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").unwrap().query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect();
        let mut out = String::new();
        for t in names.iter().filter(|t| !skip.contains(&t.as_str())) {
            let mut q = c.prepare(&format!("SELECT * FROM {t} ORDER BY rowid")).unwrap();
            let n = q.column_count();
            let rows: Vec<String> = q.query_map([], |r| Ok((0..n).map(|i| format!("{:?}", r.get::<_, rusqlite::types::Value>(i).unwrap())).collect::<Vec<_>>().join("|"))).unwrap().map(|r| r.unwrap()).collect();
            out.push_str(&format!("{t}:{}\n", rows.join("\n")));
        }
        out
    }

    /// A chain: a Việc, its linked root, a run of the root with one step Lượt giao, a Plan on the root with one step Lượt giao, and an unlinked
    /// Lượt giao; each has one lần chạy that ended (1.5, 2.25, 0.5 and 9.0 US dollars). The run has ended.
    struct Chain {
        item: String,
        root: String,
        step: String,
        plan_step: String,
        run: String,
        other: String,
    }

    fn chain(s: &Store, k: &Signer, linked: bool) -> Chain {
        let v = viec(s, k);
        let root = task(s, "root");
        if linked {
            link(s, &v.id, &root.id, k);
        }
        let stages = [RunStageSeed { id: "s1".into(), name: "Build".into(), manual: false, steps: vec![("a".into(), "dev".into())] }];
        let run = s.wfrun_create(&NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &root.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &stages }, k).unwrap();
        let step = s.task_create_for(&new_task("step"), None, Some(&RunLink { run: run.id.clone(), stage: "s1".into(), step: "a".into(), round: 0 }), &Decider::desktop()).unwrap();
        let plan = s.plan_create(&root.id, None, &[Step::new("p", "t", "p", vec![], false)]).unwrap();
        let plan_step = s.task_create_for(&new_task("plan step"), Some(&PlanLink { plan: plan.id.clone(), step: "p".into() }), None, &Decider::desktop()).unwrap();
        let other = task(s, "other");
        s.gate_ensure_stage(&root.id, &run.id, "s1", "Push", None).unwrap();
        s.gate_ensure(&other.id, GateKind::BeforeRun, None).unwrap();
        for (t, c) in [(&root.id, 1.5), (&step.id, 2.25), (&plan_step.id, 0.5), (&other.id, 9.0)] {
            end(s, t, Some(c));
        }
        assert!(s.wfrun_move(&run.id, &[RunState::Running], RunState::Failed).unwrap());
        Chain { item: v.id, root: root.id, step: step.id, plan_step: plan_step.id, run: run.id, other: other.id }
    }

    #[test]
    fn step_30_adds_the_cost_record_and_the_pull_request_columns_and_keeps_every_older_row() {
        let d = dir("step30");
        let m = migrations();
        assert!(m.len() >= 30 && m[29].contains("CREATE TABLE item_costs"), "step 30 is the cost step");
        let (id, snapshot) = {
            let s = Store::open_steps(&d, &m[..29]).unwrap();
            let t = task(&s, "old");
            sql(&s, "INSERT INTO work_items (id, key, type, title, status, rev, decided_by, decider_id, decided_at, created_at, updated_at) VALUES ('wi-old', 'VIEC-1', 'task', 'older', 'todo', 1, 'desktop', 'fp', 'x', 'x', 'x')", []);
            let snap = |s: &Store| -> (String, String) {
                let c = s.conn.lock().unwrap();
                let one = |q: &str| -> String { c.query_row(q, [], |r| r.get(0)).unwrap() };
                (one("SELECT group_concat(id || title || prompt || cwd || desired || observed || created_at || updated_at) FROM tasks"), one("SELECT group_concat(id || key || title || status || rev || decided_at) FROM work_items"))
            };
            (t.id, snap(&s))
        };
        let s = Store::open_steps(&d, &m[..30]).unwrap();
        assert_eq!(s.task_get(&id).unwrap().unwrap().title, "old", "what was there stays");
        // read by SQL: `item_get` reads the two assignee columns of step 37, which a store of step 30 does not have yet
        let one = |q: &str| -> String {
            match s.conn.lock().unwrap().query_row(q, [], |r| r.get::<_, rusqlite::types::Value>(0)).unwrap() {
                rusqlite::types::Value::Text(t) => t,
                rusqlite::types::Value::Integer(i) => i.to_string(),
                other => format!("{other:?}"),
            }
        };
        assert_eq!(one("SELECT title FROM work_items WHERE id = 'wi-old'"), "older");
        assert_eq!((one("SELECT group_concat(id || title || prompt || cwd || desired || observed || created_at || updated_at) FROM tasks"), one("SELECT group_concat(id || key || title || status || rev || decided_at) FROM work_items")), snapshot);
        assert_eq!(count(&s, "PRAGMA user_version"), 30);
        assert_eq!(one("SELECT COUNT(*) FROM sqlite_master WHERE name IN ('item_costs', 'item_costs_item')"), "2");
        assert_eq!(one("SELECT COUNT(*) FROM tasks WHERE pr_url IS NULL AND pr_at IS NULL"), "1", "the new columns are empty for a Lượt giao from before");
        assert_eq!(one("SELECT COUNT(*) FROM work_items WHERE pr_url IS NULL AND pr_at IS NULL"), "1");
        assert_eq!(one("SELECT group_concat(step || '|' || floor) FROM (SELECT * FROM store_floor ORDER BY step)"), "28|28,29|29,30|30", "step 30 raises the floor to 30");
        assert_eq!(one("SELECT COUNT(*) FROM item_costs"), "0", "no lần chạy had ended");
        assert!(m[29].contains("INSERT INTO store_floor VALUES (30, 30);"), "the literal the release check looks for");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_29_step_host_refuses_a_30_step_store_and_leaves_its_bytes() {
        let d = dir("refuse29");
        drop(Store::open_steps(&d, &migrations()[..30]).unwrap());
        let before = bytes(&d);
        let err = Store::open_steps(&d, &migrations()[..29]).err().expect("a host that knows 29 steps refuses");
        assert!(err.contains("needs a host that knows 30 steps") && err.contains("newer"), "{err}");
        assert_eq!(bytes(&d), before, "the store is byte for byte as it was");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_step_30_without_a_floor_record_is_refused_too() {
        let d = dir("nofloor30");
        let without = migrations()[29].replace("INSERT INTO store_floor VALUES (30, 30);", "");
        assert!(!without.contains("store_floor VALUES"), "the test's step 30 has no floor line");
        let mut steps: Vec<&str> = migrations()[..29].to_vec();
        steps.push(&without);
        drop(Store::open_steps(&d, &steps).unwrap());
        let before = bytes(&d);
        let err = Store::open_steps(&d, &migrations()[..29]).err().expect("a missing record counts as a raise");
        assert!(err.contains("has no floor record") && err.contains("newer"), "{err}");
        assert_eq!(bytes(&d), before);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The text of function `name` in a production source: from its line to the closing brace at the same indent.
    fn body_of(src: &str, name: &str) -> String {
        let lines: Vec<&str> = src.lines().collect();
        let from = lines.iter().position(|l| l.contains(&format!("fn {name}("))).unwrap_or_else(|| panic!("no fn {name}"));
        let indent = lines[from].len() - lines[from].trim_start().len();
        let close = format!("{}}}", " ".repeat(indent));
        let to = (from + 1..lines.len()).find(|j| lines[*j] == close).expect("the function ends");
        lines[from..=to].join("\n")
    }

    /// AC36b: no start refusal, decider check or link guard reads the cost record or a pull request column. The scan reads the bodies of those
    /// functions (the cost statements of a link are in `cost_link_in`, outside `item_link`).
    #[test]
    fn no_start_refusal_decider_check_or_link_guard_reads_the_cost_record_or_a_pull_request_column() {
        let files = crate::host::audit::scan::production_all();
        let src = |p: &str| files.iter().find(|(f, _)| f == p).unwrap_or_else(|| panic!("no {p}")).1.clone();
        let tasks = src("host/tasks/items.rs");
        let store = src("host/store/items.rs");
        let bodies = [
            body_of(&tasks, "item_start_refusal"),
            body_of(&tasks, "item_check"),
            body_of(&store, "link_in"),
            body_of(&store, "item_link"),
            body_of(&store, "item_gate_of_task"),
            body_of(&store, "item_gate"),
            body_of(&store, "gate_in"),
            body_of(&store, "gate_open_in"),
            body_of(&tasks, "gate_refusal"),
            body_of(&tasks, "item_start_gate"),
            body_of(&store, "item_going"),
        ];
        assert!(bodies[2].contains("cost_link_in("), "the scan reads the real writer of the link: the cost statement is a call out of it");
        for b in &bodies {
            assert!(b.len() > 100, "a body was found");
            assert!(!b.contains("item_costs") && !b.contains("pr_"), "a guard reads the cost record or a pull request column:\n{b}");
        }
        assert!(body_of(&store, "cost_link_in").contains("item_costs"), "and the statements are where the scan does not look");
    }

    #[test]
    fn counting_writes_only_the_record() {
        let d = dir("9d");
        let (s, k) = (Store::open(&d).unwrap(), Signer::test());
        let v = viec(&s, &k);
        let t = task(&s, "t");
        link(&s, &v.id, &t.id, &k);
        let e = s.execution_create(&t.id, "sess-1", None).unwrap();
        let before = dump(&s, &["executions", "item_costs"]);
        s.execution_update(&e.id, &ExecutionPatch { observed: Some(ExecutionObserved::Exited), cost_usd: Some(1.5), ..Default::default() }).unwrap();
        assert_eq!(dump(&s, &["executions", "item_costs"]), before, "no Việc row (status, rev, decider, updated_at), no audit row, no Task row changed");
        assert_eq!(costs(&s, &v.id), (1.5, 1, 1));
        assert_eq!(s.item_get(&v.id).unwrap().unwrap().rev, 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_failed_cost_record_fails_the_end_and_the_retry_counts_it_once() {
        let d = dir("9b");
        let s = Store::open(&d).unwrap();
        let t = task(&s, "t");
        let e = s.execution_create(&t.id, "sess-1", None).unwrap();
        let ending = ExecutionPatch { observed: Some(ExecutionObserved::Exited), cost_usd: Some(2.0), exit_code: Some(0), ..Default::default() };
        s.fail_count_for_tests(true);
        assert!(s.execution_update(&e.id, &ending).is_err());
        s.fail_count_for_tests(false);
        assert_eq!(s.execution_get(&e.id).unwrap().unwrap().observed, ExecutionObserved::Starting, "the end write rolled back with the record");
        assert_eq!(s.execution_get(&e.id).unwrap().unwrap().cost_usd, None);
        assert_eq!(count(&s, "SELECT COUNT(*) FROM item_costs"), 0);
        assert!(s.execution_update(&e.id, &ending).unwrap());
        // the same end again, and again as `lost`, each with another amount: a record that was updated instead of kept would show it
        assert!(s.execution_update(&e.id, &ExecutionPatch { cost_usd: Some(3.0), ..ending.clone() }).unwrap(), "a repeated end write");
        s.execution_update(&e.id, &ExecutionPatch { observed: Some(ExecutionObserved::Lost), cost_usd: Some(4.0), ..Default::default() }).unwrap();
        assert_eq!(count(&s, "SELECT COUNT(*) FROM item_costs"), 1, "counted once, whatever is written after");
        assert_eq!(count(&s, "SELECT CAST(usd * 100 AS INTEGER) FROM item_costs"), 200);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_hostile_amount_is_recorded_as_zero_and_still_counted_as_reported() {
        let d = dir("clamp");
        let s = Store::open(&d).unwrap();
        let t = task(&s, "t");
        for (n, amount) in ["-3.0", "20000.0", "1e999", "-1e999", "10000.0", "0.0", "NAN", "'abc'"].into_iter().enumerate() {
            let e = s.execution_create(&t.id, &format!("sess-{n}"), None).unwrap();
            if amount == "NAN" {
                // SQLite keeps a NaN as NULL: no amount was reported
                sql(&s, "UPDATE executions SET cost_usd = ?2 WHERE id = ?1", params![e.id, f64::NAN]);
            } else {
                // `'abc'` is a text in a REAL column: it is above every number to SQLite
                sql(&s, &format!("UPDATE executions SET cost_usd = {amount} WHERE id = ?1"), [&e.id]);
            }
            s.execution_update(&e.id, &ExecutionPatch { observed: Some(ExecutionObserved::Exited), ..Default::default() }).unwrap();
        }
        let rows: Vec<(f64, i64)> = {
            let c = s.conn.lock().unwrap();
            c.prepare("SELECT usd, costed FROM item_costs ORDER BY rowid").unwrap().query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().map(|r| r.unwrap()).collect()
        };
        assert_eq!(rows, [(0.0, 1), (0.0, 1), (0.0, 1), (0.0, 1), (10000.0, 1), (0.0, 1), (0.0, 0), (0.0, 1)], "only 0 to 10000 counts; a NaN is no amount, a text is a reported one");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn step_30_counts_every_ended_run_of_a_29_step_store_once_and_matches_the_end_time_count() {
        let d = dir("backfill");
        let m = migrations();
        {
            let s = Store::open_steps(&d, &m[..29]).unwrap();
            // a linked chain (a root, a step of its run, a step of its Plan), an unlinked Lượt giao and a Việc to link them to
            sql(&s, "INSERT INTO work_items (id, key, type, title, status, rev, decided_by, decider_id, decided_at, created_at, updated_at) VALUES ('wi-1', 'VIEC-1', 'task', 'v', 'todo', 1, 'desktop', 'fp', 'x', 'x', 'x')", []);
            let root = task(&s, "root");
            sql(&s, "UPDATE tasks SET work_item_id = 'wi-1' WHERE id = ?1", [&root.id]);
            // the run's rows in SQL: this store has 29 steps, and `wfrun_create` reads the run back with `end_reason` (step 31)
            sql(&s, "INSERT INTO wf_runs (id, workflow_id, name, snapshot, task_id, state, ticket, trace, decided_by, created_at) VALUES ('wr-1', 'wf-1', 'Ship', '{}', ?1, 'running', '', '{}', 'desktop', 'x')", [&root.id]);
            sql(&s, "INSERT INTO wf_run_stages (run_id, stage, ord, name, state) VALUES ('wr-1', 's1', 0, 'Build', 'pending')", []);
            sql(&s, "INSERT INTO wf_run_steps (run_id, stage, step, ord, role, state) VALUES ('wr-1', 's1', 'a', 0, 'dev', 'pending')", []);
            let step = s.task_create_for(&new_task("step"), None, Some(&RunLink { run: "wr-1".into(), stage: "s1".into(), step: "a".into(), round: 0 }), &Decider::desktop()).unwrap();
            let plan = s.plan_create(&root.id, None, &[Step::new("p", "t", "p", vec![], false)]).unwrap();
            let plan_step = s.task_create_for(&new_task("plan step"), Some(&PlanLink { plan: plan.id.clone(), step: "p".into() }), None, &Decider::desktop()).unwrap();
            let other = task(&s, "other");
            // (task, observed, cost as SQL): the old store has no cost table, so the ends are written in SQL, as the older host wrote them
            let cases = [
                (&root.id, "exited", "1.5"),
                (&step.id, "lost", "2.25"),
                (&plan_step.id, "exited", "NULL"),
                (&other.id, "exited", "9.0"),
                (&other.id, "exited", "-4.0"),
                (&other.id, "exited", "1e999"),
                (&root.id, "running", "7.0"),
            ];
            for (n, (t, observed, cost)) in cases.iter().enumerate() {
                // in SQL, as the older host wrote them: this store has no column of a step after 29, which the code's own INSERT names
                let id = format!("ex-{n}");
                sql(&s, "INSERT INTO executions (id, task_id, attempt, session, desired, observed, started_at, runtime, mode) VALUES (?1, ?2, ?3, ?4, 'running', 'starting', '2026-12-12T10:00:00Z', 'terminal', 'terminal')", params![id, t, n as i64 + 1, format!("sess-{n}")]);
                sql(&s, &format!("UPDATE executions SET observed = '{observed}', cost_usd = {cost} WHERE id = ?1"), [&id]);
            }
        }
        let rows = |s: &Store| -> Vec<(String, Option<String>, f64, i64, String)> {
            let c = s.conn.lock().unwrap();
            c.prepare("SELECT execution_id, item_id, usd, costed, root FROM item_costs ORDER BY execution_id").unwrap().query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))).unwrap().map(|r| r.unwrap()).collect()
        };
        let s = Store::open_steps(&d, &m[..30]).unwrap();
        let filled = rows(&s);
        assert_eq!(filled.len(), 6, "every ended lần chạy, not the one that is going");
        let by = |item: Option<&str>| -> (f64, i64, i64) { filled.iter().filter(|r| r.1.as_deref() == item).fold((0.0, 0, 0), |a, r| (a.0 + r.2, a.1 + 1, a.2 + r.3)) };
        assert_eq!(by(Some("wi-1")), (3.75, 3, 2), "the root, the step of its run and the step of its Plan: the one with no cost adds 0 and is not costed");
        assert_eq!(by(None), (9.0, 3, 3), "the unlinked ones: a negative and an infinite amount are 0, and both were reported");
        // the root a lần chạy was counted under: the run's root, the Plan's root, else the Lượt giao itself
        let root_of = |exec: &str| -> String { filled.iter().find(|r| r.0 == exec).unwrap().4.clone() };
        let tasks: Vec<(String, String, String)> = {
            let c = s.conn.lock().unwrap();
            c.prepare("SELECT e.id, t.title, t.id FROM executions e JOIN tasks t ON t.id = e.task_id").unwrap().query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap().map(|r| r.unwrap()).collect()
        };
        let id_of = |title: &str| tasks.iter().find(|t| t.1 == title).unwrap().2.clone();
        let ended = |t: &&(String, String, String)| filled.iter().any(|r| r.0 == t.0);
        for (exec, title, _) in tasks.iter().filter(|t| ended(t) && ["root", "step", "plan step"].contains(&t.1.as_str())) {
            assert_eq!(root_of(exec), id_of("root"), "the {title}'s lần chạy is counted under the root");
        }
        for (exec, _, _) in tasks.iter().filter(|t| ended(t) && t.1 == "other") {
            assert_eq!(root_of(exec), id_of("other"), "an unlinked Lượt giao is its own root");
        }
        // a second open writes nothing
        drop(s);
        let s = Store::open_steps(&d, &m[..30]).unwrap();
        assert_eq!(rows(&s), filled);
        // the end-time write gives the rows the back-fill gave: one rule
        sql(&s, "DELETE FROM item_costs", []);
        let ids: Vec<String> = filled.iter().map(|r| r.0.clone()).chain(std::iter::once(count_going(&s))).collect();
        for id in &ids {
            sql(&s, COUNT_ENDED, [id]);
        }
        assert_eq!(rows(&s), filled, "COUNT_ENDED and step 30 agree, and neither counts a lần chạy that is going");
        let _ = std::fs::remove_dir_all(&d);
    }

    fn count_going(s: &Store) -> String {
        s.conn.lock().unwrap().query_row("SELECT id FROM executions WHERE observed = 'running'", [], |r| r.get(0)).unwrap()
    }

    /// AC11 (rows): a run's deletion deletes the rows it deleted before this step, by either path, and leaves the cost records and the Việc.
    #[test]
    fn delete_run_deletes_the_same_rows_as_before() {
        let tables = ["tasks", "executions", "gates", "plans", "plan_steps", "wf_runs", "wf_run_stages", "wf_run_steps", "item_costs", "work_items"];
        let counts = |s: &Store| -> Vec<i64> { tables.iter().map(|t| count(s, &format!("SELECT COUNT(*) FROM {t}"))).collect() };
        for via_prune in [false, true] {
            let d = dir(if via_prune { "rows-prune" } else { "rows-delete" });
            let (s, k) = (Store::open(&d).unwrap(), Signer::test());
            let c = chain(&s, &k, true);
            assert_eq!(counts(&s), [4, 4, 2, 1, 1, 1, 1, 1, 4, 1], "before");
            if via_prune {
                assert_eq!(s.wfruns_prune(0).unwrap(), 1);
            } else {
                assert!(s.wfrun_delete(&c.run, "desktop", &k).unwrap());
            }
            // the root, the step of the run, their lần chạy and gates, the run and the Plan go; the Plan's step Lượt giao stays, on its own
            assert_eq!(counts(&s), [2, 2, 1, 0, 0, 0, 0, 0, 4, 1], "after");
            assert!(s.task_get(&c.plan_step).unwrap().unwrap().plan.is_none(), "the step of the Plan is left without a Plan");
            assert!(s.task_get(&c.other).unwrap().is_some() && s.task_get(&c.root).unwrap().is_none() && s.task_get(&c.step).unwrap().is_none());
            assert_eq!(costs(&s, &c.item), (4.25, 3, 3), "the Việc keeps its cost");
            let _ = std::fs::remove_dir_all(&d);
        }
    }

    #[test]
    fn a_link_gives_the_ended_runs_to_the_viec_an_unlink_takes_them_off_and_another_viecs_records_stay() {
        let d = dir("link");
        let (s, k) = (Store::open(&d).unwrap(), Signer::test());
        let (a, b) = (viec(&s, &k), viec(&s, &k));
        let t = task(&s, "t");
        end(&s, &t.id, Some(2.0));
        assert_eq!((count(&s, "SELECT COUNT(*) FROM item_costs WHERE item_id IS NULL"), costs(&s, &a.id)), (1, (0.0, 0, 0)), "an unlinked Lượt giao adds to no Việc");
        link(&s, &a.id, &t.id, &k);
        assert_eq!(costs(&s, &a.id), (2.0, 1, 1));
        end(&s, &t.id, Some(1.0));
        assert_eq!(costs(&s, &a.id), (3.0, 2, 2), "a lần chạy that ends while linked counts on the Việc");
        assert_eq!(s.item_unlink(&t.id, "desktop", "fp", &k).unwrap().as_deref(), Some(a.id.as_str()));
        assert_eq!((costs(&s, &a.id), count(&s, "SELECT COUNT(*) FROM item_costs")), ((0.0, 0, 0), 2), "the amounts leave the Việc, the records stay");
        link(&s, &b.id, &t.id, &k);
        assert_eq!(costs(&s, &b.id), (3.0, 2, 2), "a link to another Việc gives them to that one once");
        assert_eq!(s.item_unlink(&t.id, "desktop", "fp", &k).unwrap().as_deref(), Some(b.id.as_str()));
        assert_eq!((costs(&s, &a.id), costs(&s, &b.id)), ((0.0, 0, 0), (0.0, 0, 0)));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// D-C: a Plan step that a run's deletion left on its own keeps its earlier lần chạy on the first Việc when it is linked to another.
    #[test]
    fn an_orphaned_step_linked_to_another_viec_leaves_its_counted_runs_on_the_first() {
        let d = dir("orphan");
        let (s, k) = (Store::open(&d).unwrap(), Signer::test());
        let c = chain(&s, &k, true);
        let b = viec(&s, &k);
        assert_eq!(s.wfruns_prune(0).unwrap(), 1);
        let a_before = costs(&s, &c.item);
        assert_eq!(a_before, (4.25, 3, 3));
        link(&s, &b.id, &c.plan_step, &k);
        assert_eq!(costs(&s, &b.id), (0.0, 0, 0), "what the step cost before stays on the Việc it was counted on");
        end(&s, &c.plan_step, Some(1.0));
        assert_eq!(costs(&s, &b.id), (1.0, 1, 1), "only the lần chạy that end after the link count on B");
        assert_eq!(s.item_unlink(&c.plan_step, "desktop", "fp", &k).unwrap().as_deref(), Some(b.id.as_str()));
        assert_eq!((costs(&s, &b.id), costs(&s, &c.item)), ((0.0, 0, 0), a_before), "an unlink from B takes only B's, and A is as it was");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// D-C: a Plan step that a run's deletion left on its own, linked back to the Việc it was counted on and unlinked, leaves that Việc its cost; a
    /// link to another Việc gives that one none of it.
    #[test]
    fn an_orphaned_step_linked_back_to_its_viec_and_unlinked_leaves_the_old_cost() {
        let d = dir("orphan-back");
        let (s, k) = (Store::open(&d).unwrap(), Signer::test());
        let c = chain(&s, &k, true);
        let b = viec(&s, &k);
        assert_eq!(s.wfruns_prune(0).unwrap(), 1);
        let a_before = costs(&s, &c.item);
        assert_eq!(a_before, (4.25, 3, 3));
        link(&s, &c.item, &c.plan_step, &k);
        assert_eq!(costs(&s, &c.item), a_before, "the link of the step to the same Việc changes nothing");
        assert_eq!(s.item_unlink(&c.plan_step, "desktop", "fp", &k).unwrap().as_deref(), Some(c.item.as_str()));
        assert_eq!(costs(&s, &c.item), a_before, "and the unlink does not take what the step cost before the deletion");
        link(&s, &b.id, &c.plan_step, &k);
        assert_eq!(costs(&s, &b.id), (0.0, 0, 0), "B takes none of A's rows");
        assert_eq!(costs(&s, &c.item), a_before);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A chain that has ended lần chạy of its root, of a step of its run and of a step of its Plan is linked: the link gives all of them to the
    /// Việc (every lần chạy is counted under the root), and the unlink takes all of them off.
    #[test]
    fn linking_a_chain_with_ended_run_and_plan_step_runs_counts_them_all_and_the_unlink_takes_them_off() {
        let d = dir("link-chain");
        let (s, k) = (Store::open(&d).unwrap(), Signer::test());
        let c = chain(&s, &k, false);
        assert_eq!(costs(&s, &c.item), (0.0, 0, 0));
        link(&s, &c.item, &c.root, &k);
        assert_eq!(costs(&s, &c.item), (4.25, 3, 3), "the root, the step of its run and the step of its Plan, and not the unlinked Lượt giao");
        assert_eq!(count(&s, "SELECT COUNT(*) FROM item_costs WHERE item_id IS NULL"), 1, "the unlinked Lượt giao is still counted for no Việc");
        end(&s, &c.step, Some(1.0));
        end(&s, &c.plan_step, Some(2.0));
        assert_eq!(costs(&s, &c.item), (7.25, 5, 5), "a later lần chạy of a step counts on the Việc of its root");
        assert_eq!(s.item_unlink(&c.root, "desktop", "fp", &k).unwrap().as_deref(), Some(c.item.as_str()));
        assert_eq!((costs(&s, &c.item), count(&s, "SELECT COUNT(*) FROM item_costs WHERE item_id IS NULL")), ((0.0, 0, 0), 6), "all of them leave, no record is lost");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The second cleaning, in the store: whatever calls `task_pr_set` writes no userinfo, query or fragment, and no address that does not clean.
    #[test]
    fn the_store_cleans_an_address_again_before_it_keeps_it() {
        let d = dir("task-pr-set");
        let s = Store::open(&d).unwrap();
        let t = task(&s, "t");
        let kept = || -> Option<String> { s.conn.lock().unwrap().query_row("SELECT pr_url FROM tasks WHERE id = ?1", [&t.id], |r| r.get(0)).unwrap() };
        assert!(s.task_pr_set(&t.id, "https://u:CANARY@h/o/r/pull/1?token=CANARY#CANARY").unwrap());
        assert_eq!(kept().as_deref(), Some("https://h/o/r/pull/1"));
        assert!(!s.task_pr_set(&t.id, "javascript:CANARY").unwrap(), "an address that does not clean is not kept");
        assert_eq!(kept().as_deref(), Some("https://h/o/r/pull/1"), "and what was kept stays");
        assert!(!s.task_pr_set("tk-nothere0000", "https://h/o/r/pull/2").unwrap(), "no such Lượt giao");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// D-H guard: the one write of `item_pr_keep_in` to a Việc is its address and its time; no status, revision, decider or `updated_at`.
    #[test]
    fn the_kept_address_is_the_only_thing_item_pr_keep_in_writes_to_a_viec() {
        let files = crate::host::audit::scan::production_all();
        let store = files.iter().find(|(f, _)| f == "host/store/items.rs").unwrap().1.clone();
        let body = body_of(&store, "item_pr_keep_in");
        assert_eq!(body.matches("UPDATE work_items SET pr_url = ?2, pr_at = ?3").count(), 1, "one write of the address and its time");
        assert_eq!(body.to_lowercase().matches("update work_items").count(), 1, "and no other write of a Việc");
        // the statement itself (from `UPDATE` to its closing quote), and the rest of the body, which reads a gate's `decided_at` and nothing else
        let at = body.find("UPDATE work_items").unwrap();
        let statement = &body[at..at + body[at..].find('"').unwrap()];
        for word in ["status", "rev", "decided", "updated_at"] {
            assert!(!statement.contains(word), "the statement writes `{word}`: {statement}");
        }
        for word in ["status", "rev", "decided_by", "decider", "updated_at", "item_status_write", "append("] {
            assert!(!body.contains(word), "the body holds `{word}`");
        }
    }

    fn pr_of(s: &Store, item: &str) -> (Option<String>, Option<String>) {
        s.conn.lock().unwrap().query_row("SELECT pr_url, pr_at FROM work_items WHERE id = ?1", [item], |r| Ok((r.get(0)?, r.get(1)?))).unwrap()
    }

    fn push_with(url: &str) -> PushGate {
        PushGate { url: Some(url.into()), ..Default::default() }
    }

    /// AC13e, for one way of deleting: the newest cleaned address of the chain stays on the Việc.
    fn the_newest_address_stays(name: &str, delete: impl Fn(&Store, &Signer, &Chain)) {
        let (s, k) = (Store::open(&dir(name)).unwrap(), Signer::test());
        // the newest address of the chain is the surviving Plan step's, which `delete_run` keeps but the Việc would lose: it is copied. A gate's
        // address (with a canary) and the root's own are older
        let c = chain(&s, &k, true);
        let (g, _) = s.gate_ensure_stage(&c.step, &c.run, "s2", "Push", Some(&push_with("https://u:CANARY@h/o/r/pull/1?t=CANARY#CANARY"))).unwrap();
        sql(&s, "UPDATE gates SET decided_at = '2026-12-12T10:00:00Z' WHERE id = ?1", [&g.id]);
        sql(&s, "UPDATE tasks SET pr_url = 'https://h/o/r/pull/2', pr_at = '2026-12-12T10:01:00Z' WHERE id = ?1", [&c.root]);
        sql(&s, "UPDATE tasks SET pr_url = 'https://h/o/r/pull/9', pr_at = '2026-12-12T10:05:00Z' WHERE id = ?1", [&c.plan_step]);
        let before = dump(&s, &["tasks", "executions", "gates", "plans", "plan_steps", "wf_runs", "wf_run_stages", "wf_run_steps", "item_costs", "audit_log", "work_items"]);
        let item_before = s.item_get(&c.item).unwrap().unwrap();
        delete(&s, &k, &c);
        assert_eq!(pr_of(&s, &c.item), (Some("https://h/o/r/pull/9".into()), Some("2026-12-12T10:05:00Z".into())), "the newest of the whole chain, the Plan step that stays included");
        let item_after = s.item_get(&c.item).unwrap().unwrap();
        assert_eq!(item_after, item_before, "no status, rev, decider or updated_at moves, and the Việc has no new field");
        let keys: Vec<String> = serde_json::to_value(&item_after).unwrap().as_object().unwrap().keys().cloned().collect();
        assert!(!keys.iter().any(|x| matches!(x.to_lowercase().as_str(), "prurl" | "prat" | "pr_url" | "pr_at" | "pullrequest")), "{keys:?}");
        assert_eq!(dump(&s, &["tasks", "executions", "gates", "plans", "plan_steps", "wf_runs", "wf_run_stages", "wf_run_steps", "item_costs", "audit_log", "work_items"]), before);

        // the gate's own address, cleaned, when it is the newest: the canary of the gate must not reach the Việc's column
        let c = chain(&s, &k, true);
        let (g, _) = s.gate_ensure_stage(&c.step, &c.run, "s2", "Push", Some(&push_with("https://u:CANARY@h/o/r/pull/3?t=CANARY#CANARY"))).unwrap();
        sql(&s, "UPDATE gates SET decided_at = '2026-12-12T11:00:00Z' WHERE id = ?1", [&g.id]);
        sql(&s, "UPDATE tasks SET pr_url = 'https://h/o/r/pull/2', pr_at = '2026-12-12T10:01:00Z' WHERE id = ?1", [&c.root]);
        delete(&s, &k, &c);
        assert_eq!(pr_of(&s, &c.item), (Some("https://h/o/r/pull/3".into()), Some("2026-12-12T11:00:00Z".into())));
        assert!(!dump(&s, &[]).contains("CANARY"), "the canary is in no row, the Việc's column included");

        // on the same second the root's own address wins over a step's, a step's over a gate's
        let tie = "2026-12-12T13:00:00Z";
        let c = chain(&s, &k, true);
        let (g, _) = s.gate_ensure_stage(&c.step, &c.run, "s2", "Push", Some(&push_with("https://h/o/r/pull/gate"))).unwrap();
        sql(&s, "UPDATE gates SET decided_at = ?2 WHERE id = ?1", params![g.id, tie]);
        sql(&s, "UPDATE tasks SET pr_url = 'https://h/o/r/pull/step', pr_at = ?2 WHERE id = ?1", params![c.step, tie]);
        sql(&s, "UPDATE tasks SET pr_url = 'https://h/o/r/pull/plan-step', pr_at = ?2 WHERE id = ?1", params![c.plan_step, tie]);
        sql(&s, "UPDATE tasks SET pr_url = 'https://h/o/r/pull/root', pr_at = ?2 WHERE id = ?1", params![c.root, tie]);
        delete(&s, &k, &c);
        assert_eq!(pr_of(&s, &c.item), (Some("https://h/o/r/pull/root".into()), Some(tie.into())), "the root's own");
        let c = chain(&s, &k, true);
        let (g, _) = s.gate_ensure_stage(&c.step, &c.run, "s2", "Push", Some(&push_with("https://h/o/r/pull/gate"))).unwrap();
        sql(&s, "UPDATE gates SET decided_at = ?2 WHERE id = ?1", params![g.id, tie]);
        sql(&s, "UPDATE tasks SET pr_url = 'https://h/o/r/pull/plan-step', pr_at = ?2 WHERE id = ?1", params![c.plan_step, tie]);
        delete(&s, &k, &c);
        assert_eq!(pr_of(&s, &c.item).0.as_deref(), Some("https://h/o/r/pull/plan-step"), "a step's over a gate's");
        let c = chain(&s, &k, true);
        let (g, _) = s.gate_ensure_stage(&c.step, &c.run, "s2", "Push", Some(&push_with("https://h/o/r/pull/gate"))).unwrap();
        sql(&s, "UPDATE gates SET decided_at = ?2 WHERE id = ?1", params![g.id, tie]);
        delete(&s, &k, &c);
        assert_eq!(pr_of(&s, &c.item).0.as_deref(), Some("https://h/o/r/pull/gate"), "a gate's when it is all there is");

        // an older address does not replace the one kept, a newer one does
        let c = chain(&s, &k, true);
        sql(&s, "UPDATE work_items SET pr_url = 'https://h/o/r/pull/kept', pr_at = '2026-12-12T10:30:00Z' WHERE id = ?1", [&c.item]);
        sql(&s, "UPDATE tasks SET pr_url = 'https://h/o/r/pull/older', pr_at = '2026-12-12T10:29:00Z' WHERE id = ?1", [&c.root]);
        delete(&s, &k, &c);
        assert_eq!(pr_of(&s, &c.item).0.as_deref(), Some("https://h/o/r/pull/kept"));
        let c = chain(&s, &k, true);
        sql(&s, "UPDATE work_items SET pr_url = 'https://h/o/r/pull/kept', pr_at = '2026-12-12T10:30:00Z' WHERE id = ?1", [&c.item]);
        sql(&s, "UPDATE tasks SET pr_url = 'https://h/o/r/pull/newer', pr_at = '2026-12-12T10:31:00Z' WHERE id = ?1", [&c.root]);
        delete(&s, &k, &c);
        assert_eq!(pr_of(&s, &c.item).0.as_deref(), Some("https://h/o/r/pull/newer"));

        // a root that is not linked keeps nothing, nowhere; an address that does not clean is dropped
        let c = chain(&s, &k, false);
        sql(&s, "UPDATE tasks SET pr_url = 'https://h/o/r/pull/lost', pr_at = '2026-12-12T12:00:00Z' WHERE id = ?1", [&c.root]);
        delete(&s, &k, &c);
        assert_eq!(pr_of(&s, &c.item), (None, None));
        let c = chain(&s, &k, true);
        sql(&s, "UPDATE tasks SET pr_url = 'javascript:alert(1)', pr_at = '2026-12-12T12:00:00Z' WHERE id = ?1", [&c.root]);
        delete(&s, &k, &c);
        assert_eq!(pr_of(&s, &c.item), (None, None));
    }

    #[test]
    fn a_deleted_run_leaves_its_newest_address_on_the_viec() {
        the_newest_address_stays("pr-delete", |s, k, c| assert!(s.wfrun_delete(&c.run, "desktop", k).unwrap()));
    }

    #[test]
    fn a_pruned_run_leaves_its_newest_address_on_the_viec() {
        // each scenario deletes its own run, so the one ended run that is there is the one the prune takes
        the_newest_address_stays("pr-prune", |s, _, _| assert_eq!(s.wfruns_prune(0).unwrap(), 1));
    }
}
