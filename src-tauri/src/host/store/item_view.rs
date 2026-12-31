//! The read model of a Việc (IKE-308, docs/v1-3-read-model-spec.md 9.4): the card of the board and the detail of one Việc, each read from one
//! hold of the store's mutex, so they are one consistent snapshot, with a number of statements that does not depend on the number of Việc.
//!
//! A read here writes nothing and calls nothing outside `host.db`: no file, no process, no key store. The "cần bạn" mark and the cost are
//! computed on read and never stored. The repo label (`repoId`) is left to the task layer, which reads files outside the mutex.
use super::items::{clean_url, get, list_in};
use super::*;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

/// The chain of each Việc of `?1` (a JSON array of Việc ids): its linked roots and the steps of their runs and of their Plans.
pub(super) const CHAIN: &str = "roots AS (SELECT id AS root, work_item_id AS item FROM tasks WHERE work_item_id IN (SELECT value FROM json_each(?1))), \
     chain AS (SELECT root AS task, item FROM roots \
       UNION ALL SELECT s.id, r.item FROM roots r JOIN wf_runs w ON w.task_id = r.root JOIN tasks s ON s.run_id = w.id \
       UNION ALL SELECT s.id, r.item FROM roots r JOIN plans p ON p.task_id = r.root JOIN tasks s ON s.plan_id = p.id)";

/// An amount counts as it is between 0 and 10000 US dollars and as 0 otherwise (a NaN fails both comparisons): the sum of any number of them is
/// finite. The same rule as the cost record's (`COUNT_ENDED`).
fn clamp(x: &str) -> String {
    format!("CASE WHEN {x} >= 0 AND {x} <= 10000 THEN {x} ELSE 0 END")
}

/// The newest run of a Task root, as a column of a `SELECT ... FROM tasks t`.
const ROOT_RUN: &str = "(SELECT w.id || char(31) || w.state FROM wf_runs w WHERE w.task_id = t.id ORDER BY w.created_at DESC, w.rowid DESC LIMIT 1)";

/// What one Việc needs of the owner, in the order of the spec (3.3). A Việc that is closed (Xong, Đã hủy) needs nothing.
pub(in crate::host) fn needs(status: ItemStatus, gate: bool, plan: bool, failed: bool, waiting: bool) -> Vec<ItemNeed> {
    if matches!(status, ItemStatus::Done | ItemStatus::Cancelled) {
        return vec![];
    }
    [(gate, ItemNeed::GatePending), (plan, ItemNeed::PlanProposed), (failed, ItemNeed::Failed), (waiting, ItemNeed::Waiting)].into_iter().filter(|(on, _)| *on).map(|(_, n)| n).collect()
}

/// The state of a root Lượt giao as the Việc reads it: `cancelled` when wanted so; else the state of its run (`done` is `succeeded`); else the
/// state its own lần chạy gave it (`sync_task` keeps it, so no lần chạy is read again here).
pub(in crate::host) fn effective_state(desired: &str, observed: &str, run: Option<&str>) -> Result<TaskObserved, String> {
    if desired == "cancelled" {
        return Ok(TaskObserved::Cancelled);
    }
    match run {
        Some("running") => Ok(TaskObserved::Running),
        Some("done") => Ok(TaskObserved::Succeeded),
        Some("failed") => Ok(TaskObserved::Failed),
        Some("cancelled") => Ok(TaskObserved::Cancelled),
        Some(_) => Err(unknown("a run state")),
        None => TaskObserved::parse(observed).ok_or_else(|| unknown("a Lượt giao state")),
    }
}

fn unknown(what: &str) -> String {
    format!("host.db: a row has {what} that this host does not know")
}

/// All rows of a statement; an error is the store's own.
fn rows<T>(c: &Connection, sql: &str, p: impl rusqlite::Params, f: impl FnMut(&Row) -> rusqlite::Result<T>) -> Result<Vec<T>, String> {
    let mut q = c.prepare(sql).map_err(db_err)?;
    let all = q.query_map(p, f).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
    Ok(all)
}

fn count(n: i64) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// A sum that is never infinite or not a number: a total is always a finite number in the answer.
fn finite(x: f64) -> f64 {
    if x.is_finite() {
        x
    } else {
        0.0
    }
}

/// `(run id, run state)` of a root, from the `ROOT_RUN` column.
fn split_run(v: Option<String>) -> Option<(String, String)> {
    v.and_then(|s| s.split_once('\u{1f}').map(|(a, b)| (a.to_string(), b.to_string())))
}

struct Root {
    id: String,
    created_at: String,
    /// Insertion order: ids are random, so two Lượt giao made in one second are told apart by the order they were written in.
    rowid: i64,
    desired: String,
    observed: String,
    run: Option<(String, String)>,
    execution: Option<ItemRunBrief>,
}

#[derive(Default)]
struct Acc {
    roots: Vec<Root>,
    gate: bool,
    plan: bool,
    waiting: bool,
    /// `(sum of the records, how many, how many costed, how many left the chain, their sum)`
    records: (f64, i64, i64, i64, f64),
    /// `(sum of the going, how many, how many costed)`
    going: (f64, i64, i64),
    /// `(time, rank, address)`: rank 0 an address of a root Lượt giao, 1 of a step's, 2 a gate's, 3 the one kept on the Việc (as `item_pr_keep_in`); the
    /// newest wins, then the lowest rank.
    prs: Vec<(String, u8, String)>,
}

/// The newest address of the candidates, each cleaned again (a gate written before V1-3 may hold a raw one); one that does not clean is dropped.
fn best_pr(c: &[(String, u8, String)]) -> Option<String> {
    c.iter().filter(|(_, _, u)| clean_url(u).is_some()).max_by(|a, b| a.0.cmp(&b.0).then(b.1.cmp(&a.1))).and_then(|(_, _, u)| clean_url(u))
}

/// The cards of `items`, in their order: the Việc's own fields as given, and what hangs on its chain. `detail` adds the part of the cost that
/// belongs to the recorded lần chạy no longer in the chain. Ten statements whatever the number of Việc, an eleventh for none.
fn cards_in(c: &Connection, items: Vec<WorkItem>, detail: bool) -> Result<Vec<ItemCard>, String> {
    if items.is_empty() {
        return Ok(vec![]);
    }
    let ids = serde_json::to_string(&items.iter().map(|i| i.id.as_str()).collect::<Vec<_>>()).map_err(|e| format!("host.db: {e}"))?;
    let mut acc: HashMap<String, Acc> = HashMap::new();
    // (2) the linked roots, with the newest run of each
    let roots = rows(
        c,
        &format!("SELECT t.work_item_id, t.id, t.created_at, t.desired, t.observed, {ROOT_RUN}, t.rowid FROM tasks t WHERE t.work_item_id IN (SELECT value FROM json_each(?1))"),
        [&ids],
        |r| Ok((r.get::<_, String>(0)?, Root { id: r.get(1)?, created_at: r.get(2)?, rowid: r.get(6)?, desired: r.get(3)?, observed: r.get(4)?, run: split_run(r.get(5)?), execution: None })),
    )?;
    for (item, root) in roots {
        acc.entry(item).or_default().roots.push(root);
    }
    // (3) the newest lần chạy of each root
    let newest = rows(
        c,
        "SELECT e.task_id, e.id, e.attempt, e.observed, e.outcome, e.run_phase, e.failure, e.started_at, e.ended_at FROM executions e JOIN tasks t ON t.id = e.task_id \
         WHERE t.work_item_id IN (SELECT value FROM json_each(?1)) AND e.attempt = (SELECT MAX(x.attempt) FROM executions x WHERE x.task_id = e.task_id)",
        [&ids],
        |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, Option<String>>(4)?,
                r.get::<_, Option<String>>(5)?,
                r.get::<_, Option<String>>(6)?,
                r.get::<_, String>(7)?,
                r.get::<_, Option<String>>(8)?,
            ))
        },
    )?;
    for (task, id, attempt, observed, outcome, phase, failure, started_at, ended_at) in newest {
        let brief = ItemRunBrief {
            id,
            attempt: count(attempt),
            observed: ExecutionObserved::parse(&observed).ok_or_else(|| unknown("a lần chạy state"))?,
            outcome: outcome.as_deref().and_then(RunOutcome::parse),
            run_phase: phase.as_deref().and_then(RunPhase::parse),
            failure,
            started_at,
            ended_at,
        };
        if let Some(root) = acc.values_mut().flat_map(|a| a.roots.iter_mut()).find(|r| r.id == task) {
            root.execution = Some(brief);
        }
    }
    // (4) the signals of the chain
    for (item, gate, plan, waiting) in rows(
        c,
        &format!(
            "WITH {CHAIN} SELECT ch.item, MAX(EXISTS (SELECT 1 FROM gates g WHERE g.task_id = ch.task AND g.state = 'pending')), \
             MAX(EXISTS (SELECT 1 FROM plans p WHERE p.task_id = ch.task AND p.state = 'proposed')), \
             MAX(EXISTS (SELECT 1 FROM executions e WHERE e.task_id = ch.task AND e.observed = 'running' AND e.run_phase = 'waiting')) FROM chain ch GROUP BY ch.item"
        ),
        [&ids],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)? != 0, r.get::<_, i64>(2)? != 0, r.get::<_, i64>(3)? != 0)),
    )? {
        let a = acc.entry(item).or_default();
        (a.gate, a.plan, a.waiting) = (gate, plan, waiting);
    }
    // (5) the cost records: all, and those whose lần chạy is no longer in the chain of the Việc (deleted with its run, or left without a chain)
    for (item, sum, n, costed, gone, gone_sum) in rows(
        c,
        &format!(
            "WITH {CHAIN} SELECT c.item_id, SUM(c.usd), COUNT(*), SUM(c.costed), SUM(CASE WHEN ch.task IS NULL THEN 1 ELSE 0 END), SUM(CASE WHEN ch.task IS NULL THEN c.usd ELSE 0 END) \
             FROM item_costs c LEFT JOIN executions e ON e.id = c.execution_id LEFT JOIN chain ch ON ch.task = e.task_id AND ch.item = c.item_id \
             WHERE c.item_id IN (SELECT value FROM json_each(?1)) GROUP BY c.item_id"
        ),
        [&ids],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, f64>(1)?, r.get::<_, i64>(2)?, r.get::<_, i64>(3)?, r.get::<_, i64>(4)?, r.get::<_, f64>(5)?)),
    )? {
        acc.entry(item).or_default().records = (sum, n, costed, gone, gone_sum);
    }
    // (6) the lần chạy of the chain that are still going: their cost so far
    for (item, sum, n, costed) in rows(
        c,
        &format!(
            "WITH {CHAIN} SELECT ch.item, SUM({}), COUNT(*), COUNT(e.cost_usd) FROM chain ch JOIN executions e ON e.task_id = ch.task WHERE e.observed IN ('starting', 'running') GROUP BY ch.item",
            clamp("e.cost_usd")
        ),
        [&ids],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, f64>(1)?, r.get::<_, i64>(2)?, r.get::<_, i64>(3)?)),
    )? {
        acc.entry(item).or_default().going = (sum, n, costed);
    }
    // (7) the pull request addresses: the push gates of the chain, the Lượt giao of the chain, and the one kept on the Việc
    for (item, url, at) in rows(
        c,
        &format!(
            "WITH {CHAIN} SELECT ch.item, CASE WHEN json_valid(g.push) THEN json_extract(g.push, '$.url') END, COALESCE(g.decided_at, g.created_at) FROM chain ch JOIN gates g ON g.task_id = ch.task WHERE g.push IS NOT NULL"
        ),
        [&ids],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, String>(2)?)),
    )? {
        if let Some(url) = url {
            acc.entry(item).or_default().prs.push((at, 2, url));
        }
    }
    for (item, url, at, rank) in rows(
        c,
        &format!("WITH {CHAIN} SELECT ch.item, t.pr_url, COALESCE(t.pr_at, ''), CASE WHEN t.id IN (SELECT root FROM roots) THEN 0 ELSE 1 END FROM chain ch JOIN tasks t ON t.id = ch.task WHERE t.pr_url IS NOT NULL"),
        [&ids],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, u8>(3)?)),
    )? {
        acc.entry(item).or_default().prs.push((at, rank, url));
    }
    for (item, url, at) in rows(c, "SELECT id, pr_url, COALESCE(pr_at, '') FROM work_items WHERE pr_url IS NOT NULL AND id IN (SELECT value FROM json_each(?1))", [&ids], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)))? {
        acc.entry(item).or_default().prs.push((at, 3, url));
    }
    // (8) the reason word of the latest refused column-rule trigger of each Việc, only while the Việc is still at the revision of that move (V1-8)
    let mut refused: HashMap<String, String> = HashMap::new();
    for (item, reason) in rows(c, "SELECT f.item_id, f.reason FROM column_rule_refusals f JOIN work_items w ON w.id = f.item_id AND w.rev = f.rev WHERE f.item_id IN (SELECT value FROM json_each(?1))", [&ids], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        refused.insert(item, reason);
    }
    items
        .into_iter()
        .map(|item| {
            let a = acc.remove(&item.id).unwrap_or_default();
            let newest = a.roots.iter().max_by(|x, y| (&x.created_at, x.rowid).cmp(&(&y.created_at, y.rowid)));
            let state = newest.map(|r| effective_state(&r.desired, &r.observed, r.run.as_ref().map(|x| x.1.as_str()))).transpose()?;
            let run = newest.and_then(|r| r.run.as_ref()).map(|(id, s)| RunState::parse(s).map(|state| ItemWfBrief { id: id.clone(), state }).ok_or_else(|| unknown("a run state"))).transpose()?;
            let why = needs(item.status, a.gate, a.plan, state == Some(TaskObserved::Failed), a.waiting);
            let (sum, n, costed, gone, gone_sum) = a.records;
            let cost = ItemCost { usd: finite(sum + a.going.0), runs: count(n + a.going.1), costed: count(costed + a.going.2), pruned: count(gone), pruned_usd: detail.then(|| finite(gone_sum)) };
            Ok(ItemCard {
                newest: match (newest, state) {
                    (Some(r), Some(state)) => Some(ItemNewest { task: r.id.clone(), state, created_at: r.created_at.clone(), execution: r.execution.clone(), run }),
                    _ => None,
                },
                linked: count(i64::try_from(a.roots.len()).unwrap_or(i64::MAX)),
                needs_you: !why.is_empty(),
                why,
                cost,
                pr: best_pr(&a.prs),
                rule_refused: refused.remove(&item.id),
                item,
            })
        })
        .collect()
}

/// A list read one past its cap: the rows kept, and whether there were more.
fn capped<T>(mut v: Vec<T>, cap: usize) -> (Vec<T>, bool) {
    let more = v.len() > cap;
    v.truncate(cap);
    (v, more)
}

/// One Việc as a paired phone sees it (V1-6, Q13 = a): these seven fields and nothing else. Built only by `phone_items`, from the columns it
/// selects: no other field of a Việc is ever read into it.
#[derive(Serialize)]
pub(in crate::host) struct PhoneItem {
    pub id: String,
    pub key: String,
    pub title: String,
    pub status: ItemStatus,
    pub rev: u32,
    pub newest: Option<PhoneNewest>,
    pub going: bool,
}

#[derive(Serialize)]
pub(in crate::host) struct PhoneNewest {
    pub state: TaskObserved,
}

/// The ids of `ids` (a JSON array) that are going for the phone (D14): `item_going`'s three branches, a linked root's workflow run in `running`
/// (also one waiting at a stage gate), or a linked root's Plan that is `approved` or `running` (also between two steps). A Plan in `proposed`
/// runs nothing and only the Desktop moves it, so it does not count: it could keep a Việc from closing for ever. It reads ids and states only.
fn phone_going_in(c: &Connection, ids: &str) -> Result<HashSet<String>, String> {
    let sql = format!(
        "WITH {CHAIN} \
         SELECT ch.item FROM chain ch JOIN executions e ON e.task_id = ch.task WHERE e.observed IN ('starting', 'running') \
         UNION SELECT r.item FROM roots r JOIN wf_runs w ON w.task_id = r.root WHERE w.state = 'running' \
         UNION SELECT r.item FROM roots r JOIN plans p ON p.task_id = r.root WHERE p.state IN ('approved', 'running')"
    );
    Ok(rows(c, &sql, [ids], |r| r.get::<_, String>(0))?.into_iter().collect())
}

/// Whether work of this Việc is open now: V1-6's own statement for one id, on a connection the caller holds. A column rule's trigger and its
/// insert ask it (V1-8, Q29 = c); it lives here beside `phone_going_in`, the only place that may call that.
pub(super) fn item_busy_in(c: &Connection, id: &str) -> Result<bool, String> {
    let ids = serde_json::to_string(&[id]).map_err(|e| format!("host.db: {e}"))?;
    if phone_going_in(c, &ids)?.contains(id) {
        return Ok(true);
    }
    // V3-4: a start of one of its Tasks waits for a place (a column rule must not give the Việc meanwhile). The phone's "going" is as it was.
    let sql = format!("WITH {CHAIN} SELECT EXISTS(SELECT 1 FROM chain ch JOIN run_requests q ON q.task_id = ch.task WHERE q.removed_at IS NULL)");
    c.query_row(&sql, [ids], |r| r.get(0)).map_err(|e| format!("host.db: {e}"))
}

impl Store {
    /// The newest Lượt giao of a Việc: its Task and its folder.
    pub(in crate::host) fn item_newest_root(&self, item: &str) -> Result<Option<(String, String)>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row("SELECT id, cwd FROM tasks WHERE work_item_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 1", [item], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()
            .map_err(db_err)
    }

    /// The Việc a phone lists: Đang làm and Chờ duyệt first, then Chưa giao, newest change first inside each group, at most `cap`; and whether any
    /// was left out. Two statements under one hold, whatever the number of rows: the rows (the page is chosen first, then the newest Lượt giao is
    /// read for those rows only), then which of them are going for the phone (D14).
    pub(in crate::host) fn phone_items(&self, cap: u32) -> Result<(Vec<PhoneItem>, bool), String> {
        let c = self.conn.lock().unwrap();
        let sql = format!(
            "SELECT p.id, p.key, p.title, p.status, p.rev, \
                    (SELECT t.desired || char(31) || t.observed || char(31) || COALESCE({ROOT_RUN}, '') \
                       FROM tasks t WHERE t.work_item_id = p.id ORDER BY t.created_at DESC, t.rowid DESC LIMIT 1) \
               FROM (SELECT id, key, title, status, rev, updated_at FROM work_items \
                      WHERE status IN ('doing', 'review', 'todo') \
                      ORDER BY CASE status WHEN 'todo' THEN 1 ELSE 0 END, updated_at DESC, id DESC \
                      LIMIT ?1) p \
              ORDER BY CASE p.status WHEN 'todo' THEN 1 ELSE 0 END, p.updated_at DESC, p.id DESC"
        );
        let found = rows(&c, &sql, params![cap.saturating_add(1)], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, i64>(4)?, r.get::<_, Option<String>>(5)?)))?;
        let (found, cut) = capped(found, cap as usize);
        let ids = serde_json::to_string(&found.iter().map(|f| f.0.as_str()).collect::<Vec<_>>()).map_err(|e| format!("host.db: {e}"))?;
        let going = if found.is_empty() { HashSet::new() } else { phone_going_in(&c, &ids)? };
        let items = found
            .into_iter()
            .map(|(id, key, title, status, rev, newest)| {
                // "desired \x1f observed \x1f run id \x1f run state": the run part is empty for a root that has no run
                let newest = newest
                    .map(|n| {
                        let mut p = n.splitn(4, '\u{1f}');
                        let (desired, observed, _, run) = (p.next().unwrap_or_default(), p.next().unwrap_or_default(), p.next(), p.next());
                        effective_state(desired, observed, run).map(|state| PhoneNewest { state })
                    })
                    .transpose()?;
                Ok(PhoneItem {
                    going: going.contains(&id),
                    status: ItemStatus::parse(&status).ok_or_else(|| unknown("a Việc status"))?,
                    rev: u32::try_from(rev).map_err(|_| unknown("a Việc revision"))?,
                    id,
                    key,
                    title,
                    newest,
                })
            })
            .collect::<Result<Vec<_>, String>>()?;
        Ok((items, cut))
    }

    /// D14: whether the phone may not close this Việc now because work of it is open. The same statement as the list's (`phone_going_in`).
    pub(in crate::host) fn phone_going(&self, item_id: &str) -> Result<bool, String> {
        let ids = serde_json::to_string(&[item_id]).map_err(|e| format!("host.db: {e}"))?;
        Ok(phone_going_in(&self.conn.lock().unwrap(), &ids)?.contains(item_id))
    }

    /// The card of one Việc, with its repo label and its typed assignee not computed; an error when a row of its chain does not read.
    pub(in crate::host) fn item_card(&self, id: &str) -> Result<Option<ItemCard>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let Some(item) = get(&c, id)? else { return Ok(None) };
        Ok(cards_in(&c, vec![item], false)?.pop())
    }

    /// A page of cards, newest change first, from one hold of the store. The Việc's text is left out and its repo label is not computed (the task
    /// layer reads files, outside the mutex). At most `limit` cards.
    pub(in crate::host) fn item_board(&self, status: Option<ItemStatus>, parent: Option<&str>, limit: u32, before: Option<&str>) -> Result<Vec<ItemCard>, String> {
        let c = self.conn.lock().unwrap();
        let items = list_in(&c, status, parent, limit, before)?
            .into_iter()
            .map(|mut i| {
                i.description = String::new();
                i.criteria = String::new();
                i
            })
            .collect();
        cards_in(&c, items, false)
    }

    /// The detail of one Việc, from one hold of the store: its card (the Việc as `item.get` gives it), and the lists with their caps (one more row
    /// is read to know a cap was hit). The lists are not yet cut to the frame; the repo label is not computed. `None`: no such Việc.
    pub(in crate::host) fn item_detail(&self, id: &str) -> Result<Option<ItemDetailOk>, String> {
        let c = self.conn.lock().unwrap();
        let Some(item) = get(&c, id)? else { return Ok(None) };
        let card = cards_in(&c, vec![item], true)?.pop().ok_or("host.db: the card of a Việc is not there")?;
        let ids = serde_json::to_string(&[id]).map_err(|e| format!("host.db: {e}"))?;
        let mut cut: Vec<String> = Vec::new();
        let mut note = |name: &str, more: bool| {
            if more {
                cut.push(name.to_string());
            }
        };

        let (tasks, more) = capped(
            rows(
                &c,
                &format!("SELECT t.id, t.title, t.desired, t.observed, t.created_at, t.updated_at, {ROOT_RUN} FROM tasks t WHERE t.work_item_id = ?1 ORDER BY t.created_at DESC, t.rowid DESC LIMIT 51"),
                [id],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, String>(5)?, split_run(r.get(6)?))),
            )?,
            50,
        );
        note("tasks", more);
        let diff_task = tasks.first().map(|t| t.0.clone());
        let tasks = tasks
            .into_iter()
            .map(|(id, title, desired, observed, created_at, updated_at, run)| {
                Ok(ChainTask {
                    state: effective_state(&desired, &observed, run.as_ref().map(|x| x.1.as_str()))?,
                    desired: TaskDesired::parse(&desired).ok_or_else(|| unknown("a Lượt giao wish"))?,
                    id,
                    title,
                    created_at,
                    updated_at,
                })
            })
            .collect::<Result<Vec<_>, String>>()?;

        // the amount of an ended lần chạy is the one in this Việc's record, never what `executions` holds now
        let (runs, more) = capped(
            rows(
                &c,
                &format!(
                    "WITH {CHAIN} SELECT e.id, e.task_id, e.attempt, e.desired, e.observed, e.outcome, e.run_phase, e.mode, e.runtime, e.started_at, e.ended_at, e.exit_code, \
                     CASE WHEN e.observed IN ('starting', 'running') THEN (CASE WHEN e.cost_usd IS NULL THEN NULL ELSE {} END) \
                          ELSE (SELECT k.usd FROM item_costs k WHERE k.execution_id = e.id AND k.item_id = ?2 AND k.costed = 1) END, \
                     e.turns, e.failure, e.limit_kind, e.limit_resets_at \
                     FROM executions e JOIN chain ch ON ch.task = e.task_id ORDER BY e.started_at DESC, e.attempt DESC, e.id DESC LIMIT 101",
                    clamp("e.cost_usd")
                ),
                params![ids, id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, i64>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, Option<String>>(5)?,
                        r.get::<_, Option<String>>(6)?,
                        r.get::<_, String>(7)?,
                        r.get::<_, String>(8)?,
                        r.get::<_, String>(9)?,
                        r.get::<_, Option<String>>(10)?,
                        r.get::<_, Option<i64>>(11)?,
                        r.get::<_, Option<f64>>(12)?,
                        r.get::<_, Option<i64>>(13)?,
                        r.get::<_, Option<String>>(14)?,
                        r.get::<_, Option<String>>(15)?,
                        r.get::<_, Option<String>>(16)?,
                    ))
                },
            )?,
            100,
        );
        note("runs", more);
        let runs = runs
            .into_iter()
            .map(|(id, task, attempt, desired, observed, outcome, phase, mode, runtime, started_at, ended_at, exit, cost, turns, failure, limit_kind, limit_resets_at)| {
                Ok(ChainRun {
                    id,
                    task,
                    attempt: count(attempt),
                    desired: ExecutionDesired::parse(&desired).ok_or_else(|| unknown("a lần chạy wish"))?,
                    observed: ExecutionObserved::parse(&observed).ok_or_else(|| unknown("a lần chạy state"))?,
                    outcome: outcome.as_deref().and_then(RunOutcome::parse),
                    run_phase: phase.as_deref().and_then(RunPhase::parse),
                    mode: RunMode::parse(&mode).unwrap_or_default(),
                    runtime,
                    started_at,
                    ended_at,
                    exit_code: exit.and_then(|x| i32::try_from(x).ok()),
                    cost_usd: cost.map(finite),
                    turns: turns.and_then(|x| u32::try_from(x).ok()),
                    failure,
                    limit_kind,
                    limit_resets_at,
                })
            })
            .collect::<Result<Vec<_>, String>>()?;

        let (plans, more) = capped(
            rows(&c, &format!("WITH {CHAIN} SELECT p.id, p.task_id, p.state, p.created_at FROM plans p WHERE p.task_id IN (SELECT task FROM chain) ORDER BY p.created_at DESC, p.rowid DESC LIMIT 11"), [&ids], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?)))?,
            10,
        );
        note("plans", more);
        let plans = plans
            .into_iter()
            .map(|(pid, task, state, created_at)| {
                let (steps, steps_cut) = capped(
                    rows(
                        &c,
                        "SELECT s.key, s.title, s.state, s.gate, (SELECT t.id FROM tasks t WHERE t.plan_id = s.plan_id AND t.step_key = s.key) FROM plan_steps s WHERE s.plan_id = ?1 ORDER BY s.ord LIMIT 51",
                        [&pid],
                        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)? != 0, r.get::<_, Option<String>>(4)?)),
                    )?,
                    50,
                );
                Ok(ChainPlan {
                    state: PlanState::parse(&state).ok_or_else(|| unknown("a Plan state"))?,
                    steps: steps
                        .into_iter()
                        .map(|(key, title, state, gate, task)| Ok(ChainStep { state: StepState::parse(&state).ok_or_else(|| unknown("a step state"))?, key, title, gate, task }))
                        .collect::<Result<Vec<_>, String>>()?,
                    steps_cut,
                    id: pid,
                    task,
                    created_at,
                })
            })
            .collect::<Result<Vec<_>, String>>()?;

        let (gates, more) = capped(
            rows(
                &c,
                &format!(
                    "WITH {CHAIN} SELECT g.id, g.task_id, g.kind, g.state, g.execution_id, g.created_at, g.decided_at, g.decided_by, g.run_id, g.run_stage, g.label, g.push IS NOT NULL, \
                     CASE WHEN json_valid(g.push) THEN json_extract(g.push, '$.branch') END, CASE WHEN json_valid(g.push) THEN json_extract(g.push, '$.url') END, \
                     CASE WHEN json_valid(g.push) THEN json_extract(g.push, '$.pushing') END, CASE WHEN json_valid(g.push) THEN json_extract(g.push, '$.blocked') END, \
                     CASE WHEN json_valid(g.push) THEN json_extract(g.push, '$.error') END \
                     FROM gates g WHERE g.task_id IN (SELECT task FROM chain) ORDER BY g.created_at DESC, g.rowid DESC LIMIT 51"
                ),
                [&ids],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, Option<String>>(4)?,
                        r.get::<_, String>(5)?,
                        r.get::<_, Option<String>>(6)?,
                        r.get::<_, Option<String>>(7)?,
                        r.get::<_, Option<String>>(8)?,
                        r.get::<_, Option<String>>(9)?,
                        r.get::<_, Option<String>>(10)?,
                        r.get::<_, i64>(11)? != 0,
                        r.get::<_, Option<String>>(12)?,
                        r.get::<_, Option<String>>(13)?,
                        r.get::<_, Option<i64>>(14)?,
                        r.get::<_, Option<String>>(15)?,
                        r.get::<_, Option<String>>(16)?,
                    ))
                },
            )?,
            50,
        );
        note("gates", more);
        let gates = gates
            .into_iter()
            .map(|(id, task, kind, state, execution, created_at, decided_at, decided_by, run, stage, label, has_push, branch, url, pushing, blocked, error)| {
                Ok(ChainGate {
                    kind: GateKind::parse(&kind).ok_or_else(|| unknown("a gate kind"))?,
                    state: GateState::parse(&state).ok_or_else(|| unknown("a gate state"))?,
                    // a push gate shows its branch, its address (cleaned again: one written before V1-3 may hold a raw one), whether it is pushing, why it is
                    // blocked and its error; never its commits, paths, title or body
                    push: has_push.then(|| ChainPush { branch: branch.unwrap_or_default(), url: url.as_deref().and_then(clean_url), pushing: pushing.is_some_and(|p| p != 0), blocked, error }),
                    id,
                    task,
                    execution,
                    created_at,
                    decided_at,
                    decided_by,
                    run,
                    stage,
                    label,
                })
            })
            .collect::<Result<Vec<_>, String>>()?;

        let (wfruns, more) = capped(
            rows(
                &c,
                &format!("WITH {CHAIN} SELECT w.id, w.name, w.state, w.task_id, w.created_at, w.ended_at FROM wf_runs w WHERE w.task_id IN (SELECT task FROM chain) ORDER BY w.created_at DESC, w.rowid DESC LIMIT 21"),
                [&ids],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, Option<String>>(5)?)),
            )?,
            20,
        );
        note("wfruns", more);
        let wfruns = wfruns
            .into_iter()
            .map(|(wid, name, state, task, started_at, ended_at)| {
                let stages = rows(&c, "SELECT stage, state FROM wf_run_stages WHERE run_id = ?1 ORDER BY ord LIMIT 100", [&wid], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
                    .into_iter()
                    .map(|(id, s)| Ok(ChainStage { id, state: StepState::parse(&s).ok_or_else(|| unknown("a stage state"))? }))
                    .collect::<Result<Vec<_>, String>>()?;
                Ok(ChainWfRun { state: RunState::parse(&state).ok_or_else(|| unknown("a run state"))?, id: wid, name, task, started_at, ended_at, stages })
            })
            .collect::<Result<Vec<_>, String>>()?;

        // the addresses of 3.5 with their Lượt giao; the one kept on the Việc has none. Newest first; at one time a root's own, then a step's, then a gate's
        let mut found: Vec<(String, u8, Option<String>, String)> = Vec::new();
        for (task, url, at) in rows(
            &c,
            &format!("WITH {CHAIN} SELECT g.task_id, CASE WHEN json_valid(g.push) THEN json_extract(g.push, '$.url') END, COALESCE(g.decided_at, g.created_at) FROM gates g WHERE g.task_id IN (SELECT task FROM chain) AND g.push IS NOT NULL"),
            [&ids],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, String>(2)?)),
        )? {
            if let Some(url) = url {
                found.push((at, 2, Some(task), url));
            }
        }
        for (task, url, at, step) in rows(&c, &format!("WITH {CHAIN} SELECT t.id, t.pr_url, COALESCE(t.pr_at, ''), t.id NOT IN (SELECT root FROM roots) FROM tasks t WHERE t.id IN (SELECT task FROM chain) AND t.pr_url IS NOT NULL"), [&ids], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, bool>(3)?)))? {
            found.push((at, u8::from(step), Some(task), url));
        }
        for (url, at) in rows(&c, "SELECT pr_url, COALESCE(pr_at, '') FROM work_items WHERE id = ?1 AND pr_url IS NOT NULL", [id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
            found.push((at, 3, None, url));
        }
        found.retain(|(_, _, _, u)| clean_url(u).is_some());
        found.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
        let (found, more) = capped(found, 50);
        note("prs", more);
        let prs = found.into_iter().filter_map(|(at, _, task, url)| clean_url(&url).map(|url| ItemPr { task, url, at: (!at.is_empty()).then_some(at) })).collect();

        Ok(Some(ItemDetailOk { card, tasks, runs, plans, gates, wfruns, prs, diff_task, cut }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::audit::Signer;
    use rusqlite::trace::{TraceEvent, TraceEventCodes};
    use std::cell::Cell;

    thread_local! {
        static STATEMENTS: Cell<usize> = const { Cell::new(0) };
    }

    /// The trace of a connection takes a plain function; the count is of this thread, so tests that run side by side do not mix.
    fn count_statement(e: TraceEvent<'_>) {
        if matches!(e, TraceEvent::Stmt(..)) {
            STATEMENTS.with(|n| n.set(n.get() + 1));
        }
    }

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("iketerm-itemview-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// A store with `n` Việc, each with one linked root Lượt giao that has one lần chạy (every third still going, with a cost so far).
    fn board_of(d: &Path, n: usize) -> Store {
        let s = Store::open(d).unwrap();
        let k = Signer::test();
        for i in 0..n {
            let item = s.item_create(&NewItem { title: format!("v{i}"), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: ItemStatus::Todo, parent: None, priority: 0, labels: vec![], assignee: None, source: None, repo: None, target: None }, "desktop", "fp", &k).unwrap();
            let t = s.task_create(&NewTask { title: format!("t{i}"), prompt: "p".into(), cwd: "/tmp".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap();
            s.conn.lock().unwrap().execute("UPDATE tasks SET work_item_id = ?1 WHERE id = ?2", params![item.id, t.id]).unwrap();
            let e = s.execution_create(&t.id, &format!("sess-{i}"), None).unwrap();
            let end = if i % 3 == 0 { ExecutionObserved::Running } else { ExecutionObserved::Exited };
            s.execution_update(&e.id, &ExecutionPatch { observed: Some(end), cost_usd: Some(0.5), ..Default::default() }).unwrap();
        }
        s
    }

    fn statements_of_a_board(s: &Store) -> (usize, usize) {
        s.conn.lock().unwrap().trace_v2(TraceEventCodes::SQLITE_TRACE_STMT, Some(count_statement));
        STATEMENTS.with(|n| n.set(0));
        let cards = s.item_board(None, None, 200, None).unwrap().len();
        let n = STATEMENTS.with(|n| n.get());
        s.conn.lock().unwrap().trace_v2(TraceEventCodes::empty(), None);
        (cards, n)
    }

    /// AC25: the number of statements of a board read is the same for 10 and for 200 Việc. (That an ended amount comes from the record and not
    /// from `executions` is held by the tests of the cost, where `cost_usd` is changed in SQL after the end.)
    #[test]
    fn a_board_read_runs_the_same_statements_for_10_and_200_viec() {
        let (small, big) = (dir("small"), dir("big"));
        let (a, b) = (board_of(&small, 10), board_of(&big, 200));
        let (cards_a, n_a) = statements_of_a_board(&a);
        let (cards_b, n_b) = statements_of_a_board(&b);
        assert_eq!((cards_a, cards_b), (10, 200));
        assert!(n_a >= 5, "the trace sees the statements: {n_a}");
        assert_eq!(n_a, n_b, "the statements of a read do not depend on the number of Việc");
        assert!(n_a <= 10, "nine statements and the cursor: {n_a}");
        let _ = std::fs::remove_dir_all(&small);
        let _ = std::fs::remove_dir_all(&big);
    }

    /// A row of a state this host does not know is an error the caller can show, not a panic, and the read writes nothing.
    #[test]
    fn a_row_this_host_does_not_know_is_an_error_and_not_a_panic() {
        let d = dir("badrow");
        let s = board_of(&d, 2);
        s.conn.lock().unwrap().execute("UPDATE tasks SET observed = 'sideways' WHERE id = (SELECT id FROM tasks LIMIT 1)", []).unwrap();
        let e = s.item_board(None, None, 50, None).unwrap_err();
        assert!(e.starts_with("host.db:") && e.contains("does not know"), "{e}");
        // the detail of the Việc whose root holds the bad state is the same error; the detail of the other is not touched by it
        let of = |task_state: &str| -> String { s.conn.lock().unwrap().query_row("SELECT work_item_id FROM tasks WHERE observed = ?1", [task_state], |r| r.get(0)).unwrap() };
        let (bad, good) = (of("sideways"), s.item_list(None, None, 10, None).unwrap().into_iter().map(|i| i.id).find(|i| *i != of("sideways")).unwrap());
        let e = s.item_detail(&bad).unwrap_err();
        assert!(e.starts_with("host.db:") && e.contains("does not know"), "{e}");
        assert!(s.item_detail(&good).unwrap().is_some(), "a row of another Việc does not spoil this one");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The mark: a closed Việc needs nothing, and the four signals come in the order of the spec.
    #[test]
    fn the_mark_lists_the_signals_in_order_and_a_closed_viec_has_none() {
        assert_eq!(needs(ItemStatus::Doing, true, true, true, true), [ItemNeed::GatePending, ItemNeed::PlanProposed, ItemNeed::Failed, ItemNeed::Waiting]);
        assert_eq!(needs(ItemStatus::Review, false, false, true, false), [ItemNeed::Failed]);
        assert!(needs(ItemStatus::Todo, false, false, false, false).is_empty());
        for closed in [ItemStatus::Done, ItemStatus::Cancelled] {
            assert!(needs(closed, true, true, true, true).is_empty(), "{closed:?}");
        }
        // a root that is wanted cancelled is cancelled; a run decides before the Lượt giao's own state
        assert_eq!(effective_state("cancelled", "running", Some("running")).unwrap(), TaskObserved::Cancelled);
        assert_eq!(effective_state("active", "new", Some("done")).unwrap(), TaskObserved::Succeeded);
        assert_eq!(effective_state("active", "failed", None).unwrap(), TaskObserved::Failed);
        assert!(effective_state("active", "sideways", None).is_err());
    }

    /// Two roots made in one second: the one written later is the newest, whatever their random ids sort to, so an older failed one cannot win
    /// (its mark and its place in the card and the detail). Insertion order, not the id.
    #[test]
    fn of_two_roots_made_in_one_second_the_one_written_later_is_the_newest() {
        let d = dir("tie-roots");
        let s = board_of(&d, 0);
        let item = s.item_create(&NewItem { title: "v".into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: ItemStatus::Todo, parent: None, priority: 0, labels: vec![], assignee: None, source: None, repo: None, target: None }, "desktop", "fp", &Signer::test()).unwrap().id;
        {
            let c = s.conn.lock().unwrap();
            for (id, observed) in [("tk-zzzz", "failed"), ("tk-aaaa", "running")] {
                c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at, work_item_id) VALUES (?1, ?1, 'p', '/tmp', 'active', ?2, '2026-12-12T10:00:00Z', '2026-12-12T10:00:00Z', ?3)", params![id, observed, item]).unwrap();
            }
        }
        let card = s.item_board(None, None, 10, None).unwrap().remove(0);
        assert_eq!(card.newest.as_ref().map(|n| n.task.as_str()), Some("tk-aaaa"), "the one written later");
        assert!(!card.why.contains(&ItemNeed::Failed), "the older failed root does not mark the Việc: {:?}", card.why);
        let detail = s.item_detail(&item).unwrap().unwrap();
        assert_eq!((detail.diff_task.as_deref(), detail.tasks.iter().map(|t| t.id.as_str()).collect::<Vec<_>>()), (Some("tk-aaaa"), vec!["tk-aaaa", "tk-zzzz"]));
        assert_eq!(detail.card.newest.map(|n| n.task), card.newest.map(|n| n.task), "the card and the detail agree");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// An address of a root, of a step and of a gate, all at one second: the root's wins, then the step's, then the gate's (as `item_pr_keep_in`),
    /// in the card and in the order of the detail.
    #[test]
    fn at_one_second_the_address_of_the_root_wins_then_the_step_then_the_gate() {
        let d = dir("tie-pr");
        let s = board_of(&d, 1);
        let c = |sql: &str| s.conn.lock().unwrap().execute_batch(sql).unwrap();
        let (item, root): (String, String) = s.conn.lock().unwrap().query_row("SELECT work_item_id, id FROM tasks", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        let plan = s.plan_create(&root, None, &[Step::new("a", "A", "p", vec![], false)]).unwrap();
        let gate = s.gate_ensure(&root, GateKind::BeforeRun, None).unwrap().0;
        c(&format!(
            "INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at, plan_id, pr_url, pr_at) VALUES ('tk-step', 's', 'p', '/tmp', 'active', 'new', '2026-12-12T10:00:00Z', '2026-12-12T10:00:00Z', '{}', 'https://h/o/r/pull/2', '2026-12-12T10:00:00Z'); \
             UPDATE tasks SET pr_url = 'https://h/o/r/pull/1', pr_at = '2026-12-12T10:00:00Z' WHERE id = '{root}'; \
             UPDATE gates SET push = '{{\"url\":\"https://h/o/r/pull/3\",\"branch\":\"b\"}}', decided_at = '2026-12-12T10:00:00Z' WHERE id = '{}'",
            plan.id, gate.id
        ));
        let pr = |s: &Store| (s.item_board(None, None, 10, None).unwrap().remove(0).pr, s.item_detail(&item).unwrap().unwrap().prs.into_iter().map(|p| p.url.rsplit('/').next().unwrap().to_string()).collect::<Vec<_>>());
        let (card, detail) = pr(&s);
        assert_eq!((card.as_deref(), detail), (Some("https://h/o/r/pull/1"), vec!["1".to_string(), "2".into(), "3".into()]));
        c(&format!("UPDATE tasks SET pr_url = NULL WHERE id = '{root}'"));
        let (card, detail) = pr(&s);
        assert_eq!((card.as_deref(), detail), (Some("https://h/o/r/pull/2"), vec!["2".to_string(), "3".into()]), "the step's before the gate's");
        c("UPDATE tasks SET pr_url = NULL WHERE id = 'tk-step'");
        assert_eq!(pr(&s).0.as_deref(), Some("https://h/o/r/pull/3"));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Two runs and two Plans made in one second: the one written later is the newest in the card and the detail alike, and a cut at the row cap
    /// keeps it, whatever their random ids sort to.
    #[test]
    fn of_two_runs_or_plans_made_in_one_second_the_one_written_later_is_the_newest_and_a_cut_keeps_it() {
        let d = dir("tie-runs");
        let s = board_of(&d, 1);
        let (item, root): (String, String) = s.conn.lock().unwrap().query_row("SELECT work_item_id, id FROM tasks", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        {
            let c = s.conn.lock().unwrap();
            // the later one has the smaller id; 21 runs so that the cap of 20 cuts exactly one: the earliest written
            for n in (0..21).rev() {
                c.execute("INSERT INTO wf_runs (id, name, state, task_id, created_at, workflow_id, snapshot, ticket, trace, decided_by) VALUES (?1, 'r', 'running', ?2, '2026-12-12T10:00:00Z', 'wf', '{}', '', '[]', 'desktop')", params![format!("wr-{n:02}"), root]).unwrap();
            }
            for id in ["pl-zz", "pl-aa"] {
                c.execute("INSERT INTO plans (id, task_id, state, created_at) VALUES (?1, ?2, 'proposed', '2026-12-12T10:00:00Z')", params![id, root]).unwrap();
            }
        }
        let card = s.item_board(None, None, 10, None).unwrap().remove(0);
        let detail = s.item_detail(&item).unwrap().unwrap();
        assert_eq!(card.newest.and_then(|n| n.run).map(|r| r.id), Some("wr-00".to_string()), "the run written last");
        assert_eq!(detail.wfruns.len(), 20);
        assert_eq!(detail.wfruns[0].id, "wr-00", "the card and the detail agree");
        assert!(detail.wfruns.iter().all(|w| w.id != "wr-20"), "the cut drops the one written first: {:?}", detail.cut);
        assert_eq!(detail.plans.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["pl-aa", "pl-zz"], "the Plan written last is first");
        let _ = std::fs::remove_dir_all(&d);
    }
}
