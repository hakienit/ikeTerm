//! The read model of a Việc on the host (IKE-308, docs/v1-3-read-model-spec.md 9.4): the board, the detail of one Việc, and the events of one Việc.
//! All three are the Desktop's alone (`item_check`) and are pure: they write no row, no event and no audit row, call no key store and run no
//! process. The store assembles the cards from one hold of its mutex (`store/item_view.rs`); here the repo labels are read, outside that mutex,
//! and each answer is held to the frame (512 KiB).
use super::items::{cut_page, id_ok, PAGE_BYTES};
use super::*;
use crate::lang::tr;
use serde::Serialize;

/// What each list of a detail may take of the 512 KiB frame, newest rows first. With the Việc's own text (up to about 80 KiB, 16 KiB for each of the
/// description and the criteria, JSON-escaped) they sum to about 502 KiB, 10 KiB under the frame (AC16).
const TASKS_BYTES: usize = 48 * 1024;
const RUNS_BYTES: usize = 96 * 1024;
const PLANS_BYTES: usize = 150 * 1024;
const GATES_BYTES: usize = 64 * 1024;
const WFRUNS_BYTES: usize = 48 * 1024;
const PRS_BYTES: usize = 16 * 1024;

/// The rows of a list that fit `max` bytes (at least the newest), and its name in `cut` when the frame cut it.
fn fit<T: Serialize>(list: Vec<T>, max: usize, name: &str, cut: &mut Vec<String>) -> Vec<T> {
    let (kept, was_cut) = cut_page(list, max);
    if was_cut && !cut.iter().any(|c| c == name) {
        cut.push(name.to_string());
    }
    kept
}

fn not_found() -> ErrorBody {
    err(ErrorCode::NotFound, tr("không có Việc này", "no such Việc"))
}

/// Test hook: a read of the events of a Việc (or a comparison of two runs) waits here while a test holds it, so a test can see what the host does meanwhile without a sleep.
/// Keyed by the data folder of the host, because the tests of one process run side by side.
#[cfg(test)]
pub(in crate::host) mod hold {
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, Condvar, Mutex};
    use std::time::Duration;

    type State = Arc<(Mutex<(usize, bool)>, Condvar)>;
    static HELD: Mutex<Vec<(PathBuf, State)>> = Mutex::new(Vec::new());

    /// While it lives, an events read in `dir` stops at the hook (`started`) until `release`.
    pub(in crate::host) struct Held(PathBuf, State);

    pub(in crate::host) fn events_in(dir: &Path) -> Held {
        let s: State = Arc::default();
        HELD.lock().unwrap().push((dir.to_path_buf(), s.clone()));
        Held(dir.to_path_buf(), s)
    }

    impl Held {
        /// Waits until `n` reads are at the hook.
        pub(in crate::host) fn wait_started(&self, n: usize) {
            let (m, cv) = &*self.1;
            let g = cv.wait_timeout_while(m.lock().unwrap(), Duration::from_secs(30), |s| s.0 < n).unwrap();
            assert!(!g.1.timed_out(), "{n} events reads did not reach the hook");
        }

        pub(in crate::host) fn release(&self) {
            let (m, cv) = &*self.1;
            m.lock().unwrap().1 = true;
            cv.notify_all();
        }
    }

    impl Drop for Held {
        fn drop(&mut self) {
            self.release();
            HELD.lock().unwrap().retain(|(d, _)| d != &self.0);
        }
    }

    /// Called by the read: says it started, then waits to be released (at most 30 seconds, so a failed test ends).
    pub(in crate::host) fn wait(dir: &Path) {
        let s = HELD.lock().unwrap().iter().find(|(d, _)| d == dir).map(|(_, s)| s.clone());
        if let Some(s) = s {
            let (m, cv) = &*s;
            let mut g = m.lock().unwrap();
            g.0 += 1;
            cv.notify_all();
            let _ = cv.wait_timeout_while(g, Duration::from_secs(30), |s| !s.1);
        }
    }
}

impl Tasks {
    /// A page of cards, newest change first (3.2): the filters, the limit (50 when absent, 1 to 200) and the cursor of `item.list`, and the same
    /// cut at 512 KiB, with the id to ask `before` from when it was cut. The Việc's text is left out; the repo label is read here, outside the
    /// store's mutex. Pure.
    pub fn item_board(&self, a: &ItemList, by: &ItemDecider) -> Result<ItemBoardOk, ErrorBody> {
        self.item_check(by, false)?;
        let mut cards = self.store.item_board(a.status, a.parent.as_deref(), a.limit.unwrap_or(50).clamp(1, 200), a.before.as_deref()).map_err(from_store)?;
        self.label_each(cards.iter_mut().map(|c| &mut c.item));
        let (cards, cut) = cut_page(cards, PAGE_BYTES);
        let next = if cut { cards.last().map(|c| c.item.id.clone()) } else { None };
        Ok(ItemBoardOk { cards, next })
    }

    /// One Việc as `item.get` gives it, its card, and the lists of its chain (3.6), each held to a cap and to a share of the frame, newest first; `cut`
    /// names the lists that were cut. `NotFound` for no such Việc. Pure.
    pub fn item_detail(&self, id: &str, by: &ItemDecider) -> Result<ItemDetailOk, ErrorBody> {
        self.item_check(by, false)?;
        id_ok(id)?;
        let mut d = self.store.item_detail(id).map_err(from_store)?.ok_or_else(not_found)?;
        self.label_each(std::iter::once(&mut d.card.item));
        let mut cut = std::mem::take(&mut d.cut);
        d.tasks = fit(d.tasks, TASKS_BYTES, "tasks", &mut cut);
        d.runs = fit(d.runs, RUNS_BYTES, "runs", &mut cut);
        d.plans = fit(d.plans, PLANS_BYTES, "plans", &mut cut);
        d.gates = fit(d.gates, GATES_BYTES, "gates", &mut cut);
        d.wfruns = fit(d.wfruns, WFRUNS_BYTES, "wfruns", &mut cut);
        d.prs = fit(d.prs, PRS_BYTES, "prs", &mut cut);
        d.cut = cut;
        Ok(d)
    }

    /// A page of the lines of the event log whose `corr` is the Việc id, newest first: the limit is 50 when absent, 1 to 200; `before` is a `seq`;
    /// the page is cut at 512 KiB. `next` is the `seq` of the oldest line kept when more remain or the page was cut. The Việc must exist, so the id
    /// is a real one (`wi-` and hex) when it reaches the log. It takes no mutex of the store while it reads files. Pure.
    pub fn item_events(&self, a: &ItemEvents, by: &ItemDecider) -> Result<ItemEventsOk, ErrorBody> {
        self.item_check(by, false)?;
        id_ok(&a.item)?;
        let item = self.store.item_get(&a.item).map_err(from_store)?.ok_or_else(not_found)?;
        #[cfg(test)]
        hold::wait(self.store.dir());
        let limit = a.limit.unwrap_or(50).clamp(1, 200) as usize;
        // one line more than the page: its presence says that more remain
        let mut lines = self.log.page_of(&a.item, a.before, limit as u32, Some(&item.created_at));
        let more = lines.len() > limit;
        lines.truncate(limit);
        let (lines, cut) = cut_page(lines, PAGE_BYTES);
        let next = if more || cut { lines.last().and_then(|l| l["seq"].as_u64()) } else { None };
        Ok(ItemEventsOk { events: lines, next })
    }
}

#[cfg(test)]
mod tests {
    use super::super::items::test_desktop;
    use super::*;
    use crate::host::audit::Signer;
    use crate::host::store::{db_path, Store};
    use crate::host::{NoObserver, RING_BYTES};
    use crate::host_proto::audit::AuditList;
    use rusqlite::{params, Connection};
    use std::path::{Path, PathBuf};

    struct Rig {
        t: Arc<Tasks>,
        log: Arc<EventLog>,
        d: PathBuf,
        by: ItemDecider,
    }

    impl Drop for Rig {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.d);
        }
    }

    fn rig(name: &str) -> Rig {
        let d = std::env::temp_dir().join(format!("iketerm-itemview-t-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let log = EventLog::open(&d.join("events"), 1).unwrap();
        let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        let by = test_desktop(&d);
        Rig { t, log, d, by }
    }

    /// A Việc in Chưa giao that a Lượt giao may be linked to (a folder that is a git repo for the host: `.git/config`, no git run).
    fn viec(r: &Rig, title: &str) -> WorkItem {
        std::fs::create_dir_all(r.d.join("repo").join(".git")).unwrap();
        std::fs::write(r.d.join("repo").join(".git").join("config"), "").unwrap();
        let repo = crate::host::repoid::main_worktree(&r.d.join("repo")).unwrap();
        let a = ItemCreate { title: title.into(), item_type: ItemType::Task, description: "DESC".into(), criteria: "CRIT".into(), status: Some(ItemStatus::Todo), parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: Some(repo), assignee_target: None };
        r.t.item_create(&a, &r.by).unwrap()
    }

    fn root(r: &Rig, title: &str) -> Task {
        r.t.create(&NewTask { title: title.into(), prompt: "PROMPT-CANARY".into(), cwd: r.d.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap()
    }

    fn link(r: &Rig, item: &str, task: &str) {
        r.t.item_link(&ItemLink { item: item.into(), task: task.into() }, &r.by).unwrap();
    }

    /// A lần chạy of `task` that ends, as the host's own end does (the Lượt giao's state follows).
    fn end(r: &Rig, task: &str, outcome: RunOutcome, cost: Option<f64>) -> String {
        let e = r.t.store.execution_create(task, &format!("s-{}", crate::host::store::new_id("x").unwrap()), None).unwrap();
        r.t.update_execution(&e.id, &ExecutionPatch { observed: Some(ExecutionObserved::Exited), outcome: Some(outcome), exit_code: Some(1), cost_usd: cost, ..Default::default() }, "execution.exited").unwrap();
        e.id
    }

    fn sql(r: &Rig) -> Connection {
        let c = Connection::open(db_path(&r.d)).unwrap();
        c.busy_timeout(Duration::from_secs(10)).unwrap();
        c
    }

    /// Every row of every table, as text: two dumps that are equal are two stores that are equal. `user_version` is in it.
    fn dump(c: &Connection) -> String {
        let names: Vec<String> = c.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").unwrap().query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect();
        let mut out = format!("user_version:{}\n", c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap());
        for t in names {
            let mut q = c.prepare(&format!("SELECT * FROM {t} ORDER BY rowid")).unwrap();
            let n = q.column_count();
            let rows: Vec<String> = q.query_map([], |r| Ok((0..n).map(|i| format!("{:?}", r.get::<_, rusqlite::types::Value>(i).unwrap())).collect::<Vec<_>>().join("|"))).unwrap().map(|r| r.unwrap()).collect();
            out.push_str(&format!("{t}:{}\n", rows.join("\n")));
        }
        out
    }

    fn log_lines(d: &Path) -> usize {
        std::fs::read_dir(d.join("events")).unwrap().flatten().filter_map(|f| std::fs::read_to_string(f.path()).ok()).map(|t| t.lines().count()).sum()
    }

    fn card_of(r: &Rig, id: &str) -> ItemCard {
        r.t.item_board(&ItemList::default(), &r.by).unwrap().cards.into_iter().find(|c| c.item.id == id).expect("the card is on the board")
    }

    #[test]
    fn a_card_shows_the_newest_lan_giao_the_mark_the_cost_and_the_pull_request() {
        let r = rig("card");
        let v = viec(&r, "Card");
        let t = root(&r, "work");
        link(&r, &v.id, &t.id);
        end(&r, &t.id, RunOutcome::Failed, Some(1.25));
        r.t.store.gate_ensure(&t.id, GateKind::BeforeRun, None).unwrap();
        assert!(r.t.store.task_pr_set(&t.id, "https://user:CANARY@h/o/r/pull/7?token=CANARY#x").unwrap());
        let c = card_of(&r, &v.id);
        assert_eq!((c.item.description.as_str(), c.item.criteria.as_str()), ("", ""), "a card has no text of the Việc");
        assert_eq!((c.linked, c.needs_you, c.why.clone()), (1, true, vec![ItemNeed::GatePending, ItemNeed::Failed]));
        let n = c.newest.clone().expect("a newest Lượt giao");
        assert_eq!((n.task.as_str(), n.state), (t.id.as_str(), TaskObserved::Failed));
        assert_eq!(n.execution.clone().map(|e| (e.attempt, e.observed, e.outcome)), Some((1, ExecutionObserved::Exited, Some(RunOutcome::Failed))));
        assert_eq!((c.cost.runs, c.cost.costed, c.cost.pruned), (1, 1, 0));
        assert!((c.cost.usd - 1.25).abs() < 1e-9);
        assert_eq!(c.pr.as_deref(), Some("https://h/o/r/pull/7"), "the address is cleaned");
        assert!(!serde_json::to_string(&c).unwrap().contains("CANARY"));
        // a Việc with no Lượt giao has an empty card
        let w = viec(&r, "Empty");
        let e = card_of(&r, &w.id);
        assert_eq!((e.newest.is_none(), e.linked, e.needs_you, e.pr.is_none(), e.cost.usd, e.cost.runs), (true, 0, false, true, 0.0, 0));
    }

    /// AC7: the three reads write nothing: not a row of any table (the cost record included), not a line of the log, not an audit row, not the
    /// version of the store; the Việc's status, revision and `updated_at` are in the dump.
    #[test]
    fn the_three_reads_change_no_byte_of_the_store_the_log_or_the_audit() {
        let r = rig("pure");
        let v = viec(&r, "Pure");
        let t = root(&r, "work");
        link(&r, &v.id, &t.id);
        end(&r, &t.id, RunOutcome::Succeeded, Some(0.75));
        r.t.store.gate_ensure(&t.id, GateKind::BeforeRun, None).unwrap();
        r.t.store.plan_create(&t.id, None, &[Step::new("a", "A", "p", vec![], false)]).unwrap();
        r.t.item_block(&ItemBlock { id: v.id.clone(), blocked: true, reason: Some("why".into()) }, &r.by).unwrap();
        let c = sql(&r);
        let (store_before, lines_before) = (dump(&c), log_lines(&r.d));
        assert!(store_before.contains("audit_log:") && store_before.contains("item_costs:"), "the dump reads the audit and the cost record");
        let board = r.t.item_board(&ItemList::default(), &r.by).unwrap();
        assert_eq!(board.cards[0].why, [ItemNeed::GatePending, ItemNeed::PlanProposed], "the fixture has something to read");
        let detail = r.t.item_detail(&v.id, &r.by).unwrap();
        assert_eq!((detail.tasks.len(), detail.runs.len(), detail.plans.len(), detail.gates.len()), (1, 1, 1, 1));
        let events = r.t.item_events(&ItemEvents { item: v.id.clone(), limit: None, before: None }, &r.by).unwrap();
        assert!(!events.events.is_empty(), "the log has lines of this Việc");
        assert_eq!(dump(&c), store_before, "no row, no audit row, no version changed");
        assert_eq!(log_lines(&r.d), lines_before, "no line in the log");
    }

    /// AC8 (G0): a failed lần chạy, a decided gate and a decided Plan change no status, revision or decider of a Việc, and the reads change no Lượt giao
    /// or lần chạy.
    #[test]
    fn a_failed_run_a_decided_gate_and_a_decided_plan_change_no_viec_and_the_reads_change_no_task_or_run() {
        let r = rig("g0");
        let v = viec(&r, "G0");
        let t = root(&r, "work");
        link(&r, &v.id, &t.id);
        let c = sql(&r);
        let item = |c: &Connection| -> Vec<String> {
            c.prepare("SELECT status || '|' || rev || '|' || decided_by || '|' || decider_id || '|' || decided_at || '|' || updated_at FROM work_items").unwrap().query_map([], |r| r.get(0)).unwrap().map(|x| x.unwrap()).collect()
        };
        let before = item(&c);
        end(&r, &t.id, RunOutcome::Failed, Some(1.0));
        let g = r.t.store.gate_ensure(&t.id, GateKind::BeforeRun, None).unwrap().0;
        r.t.gate_decide(&GateDecide { id: g.id.clone(), approve: true, ..Default::default() }, "desktop").unwrap();
        let p = r.t.store.plan_create(&t.id, None, &[Step::new("s", "S", "p", vec![], false)]).unwrap();
        r.t.decide_plan(&PlanDecide { id: p.id.clone(), approve: false, ..Default::default() }, "desktop").unwrap();
        assert_eq!(item(&c), before, "no status, revision, decider or time of the Việc moved");
        let runs = |c: &Connection| -> Vec<String> {
            c.prepare("SELECT t.id || '|' || t.observed || '|' || t.updated_at || '|' || COALESCE(e.observed, '') || '|' || COALESCE(e.cost_usd, '') FROM tasks t LEFT JOIN executions e ON e.task_id = t.id").unwrap().query_map([], |r| r.get(0)).unwrap().map(|x| x.unwrap()).collect()
        };
        let before = runs(&c);
        r.t.item_board(&ItemList::default(), &r.by).unwrap();
        r.t.item_detail(&v.id, &r.by).unwrap();
        assert_eq!(runs(&c), before, "a read changes no Lượt giao and no lần chạy");
    }

    /// AC13: the newest address of the push gate and the Lượt giao, each cleaned again on read; one that cannot be cleaned is dropped.
    #[test]
    fn the_pull_request_is_the_newer_of_the_gate_and_the_review_and_is_cleaned() {
        let r = rig("pr");
        let v = viec(&r, "Pr");
        let t = root(&r, "work");
        link(&r, &v.id, &t.id);
        assert_eq!(card_of(&r, &v.id).pr, None);
        let c = sql(&r);
        let g = r.t.store.gate_ensure(&t.id, GateKind::BeforeRun, None).unwrap().0;
        let gate_url = |url: &str, at: &str| {
            let push = serde_json::json!({ "url": url, "branch": "b" }).to_string();
            c.execute("UPDATE gates SET push = ?2, decided_at = ?3 WHERE id = ?1", params![g.id, push, at]).unwrap();
        };
        // a gate written before V1-3 holds a raw address: it is answered cleaned
        gate_url("https://user:CANARY@h/o/r/pull/1?token=CANARY#CANARY", "2026-12-12T10:00:00Z");
        assert_eq!(card_of(&r, &v.id).pr.as_deref(), Some("https://h/o/r/pull/1"));
        r.t.store.task_pr_set(&t.id, "https://h/o/r/pull/2").unwrap();
        c.execute("UPDATE tasks SET pr_at = '2026-12-12T10:01:00Z' WHERE id = ?1", [&t.id]).unwrap();
        assert_eq!(card_of(&r, &v.id).pr.as_deref(), Some("https://h/o/r/pull/2"), "the review is newer than the gate");
        gate_url("https://h/o/r/pull/3", "2026-12-12T10:02:00Z");
        assert_eq!(card_of(&r, &v.id).pr.as_deref(), Some("https://h/o/r/pull/3"), "the gate is newer again");
        // the newest cannot be cleaned: it is dropped, and the next is the answer
        gate_url("javascript:alert(1)", "2026-12-12T10:03:00Z");
        assert_eq!(card_of(&r, &v.id).pr.as_deref(), Some("https://h/o/r/pull/2"));
        let d = r.t.item_detail(&v.id, &r.by).unwrap();
        assert_eq!(d.prs.iter().map(|p| (p.task.as_deref(), p.url.as_str())).collect::<Vec<_>>(), [(Some(t.id.as_str()), "https://h/o/r/pull/2")]);
        assert_eq!(d.card.pr, d.prs.first().map(|p| p.url.clone()), "the card and the detail agree");
        assert!(!serde_json::to_string(&d).unwrap().contains("CANARY"));
    }

    /// AC13d: an address on a Lượt giao that exists follows its link; the Việc's own fields do not change.
    #[test]
    fn an_address_follows_its_luot_giao_through_unlink_and_link() {
        let r = rig("prfollow");
        let (a, b) = (viec(&r, "A"), viec(&r, "B"));
        let t = root(&r, "work");
        link(&r, &a.id, &t.id);
        r.t.store.task_pr_set(&t.id, "https://h/o/r/pull/9").unwrap();
        assert_eq!(card_of(&r, &a.id).pr.as_deref(), Some("https://h/o/r/pull/9"));
        let before = serde_json::to_value(r.t.item_get(&a.id, &r.by).unwrap()).unwrap();
        r.t.item_unlink(&ItemUnlink { task: t.id.clone() }, &r.by).unwrap();
        assert_eq!(card_of(&r, &a.id).pr, None, "the unlink takes it off the Việc");
        link(&r, &b.id, &t.id);
        assert_eq!((card_of(&r, &b.id).pr.as_deref(), card_of(&r, &a.id).pr), (Some("https://h/o/r/pull/9"), None), "and the link brings it to the other");
        let get = serde_json::to_value(r.t.item_get(&a.id, &r.by).unwrap()).unwrap();
        assert!(get.get("pr").is_none() && get.get("prUrl").is_none() && before.as_object().unwrap().keys().eq(get.as_object().unwrap().keys()), "no field of the Việc holds an address");
    }

    /// AC20: with every file of the log gone, the audit still names the decisions made while the Việc was linked, the tables and the cost are
    /// as they were, and the events read is empty. A decision made before the link is under its target, not under the Việc.
    #[test]
    fn with_the_log_gone_the_audit_still_names_the_decisions_and_the_detail_holds_no_audit_row() {
        let r = rig("source");
        let v = viec(&r, "Source");
        let early = root(&r, "early");
        let early_gate = r.t.store.gate_ensure(&early.id, GateKind::BeforeRun, None).unwrap().0;
        r.t.gate_decide(&GateDecide { id: early_gate.id.clone(), approve: true, ..Default::default() }, "desktop").unwrap();
        link(&r, &v.id, &early.id);
        let late = root(&r, "late");
        link(&r, &v.id, &late.id);
        let late_gate = r.t.store.gate_ensure(&late.id, GateKind::BeforeRun, None).unwrap().0;
        r.t.gate_decide(&GateDecide { id: late_gate.id.clone(), approve: true, ..Default::default() }, "desktop").unwrap();
        end(&r, &late.id, RunOutcome::Succeeded, Some(2.0));
        let ask = |a: AuditList| r.t.audit_list(&a, "desktop").unwrap().rows;
        let under_item: Vec<(String, String)> = ask(AuditList { item: Some(v.id.clone()), kind: Some("gate.decided".into()), ..Default::default() }).into_iter().map(|e| (e.kind, e.target_id)).collect();
        assert_eq!(under_item, [("gate.decided".to_string(), late_gate.id.clone())], "only the decision made while linked");
        assert_eq!(ask(AuditList { target: Some(early_gate.id.clone()), ..Default::default() }).len(), 1, "the decision before the link is under its target");
        let detail = r.t.item_detail(&v.id, &r.by).unwrap();
        let events = ItemEvents { item: v.id.clone(), limit: None, before: None };
        assert!(!r.t.item_events(&events, &r.by).unwrap().events.is_empty());
        for f in std::fs::read_dir(r.d.join("events")).unwrap().flatten() {
            let _ = std::fs::remove_file(f.path());
        }
        assert_eq!(r.t.item_detail(&v.id, &r.by).unwrap(), detail, "the tables and the cost do not come from the log");
        assert!(r.t.item_events(&events, &r.by).unwrap().events.is_empty(), "the events read is empty");
        assert_eq!(ask(AuditList { item: Some(v.id.clone()), kind: Some("gate.decided".into()), ..Default::default() }).len(), 1, "the audit does not come from the log");
        let json = serde_json::to_string(&detail).unwrap();
        assert!(!json.contains("\"audit") && !json.contains("\"keyed\"") && !json.contains("targetKind") && !json.contains("cpFirst"), "the detail holds no audit row");
    }

    /// AC24: no phone file reads a Việc through the read model or the audit.
    #[test]
    fn no_phone_file_calls_the_viec_reads_or_the_audit() {
        let files = crate::host::audit::scan::production_all();
        let phone: Vec<&(String, String)> = files.iter().filter(|(p, _)| p.starts_with("host/tasks/phone")).collect();
        assert!(phone.len() >= 3, "the scan found the phone files: {:?}", phone.iter().map(|f| &f.0).collect::<Vec<_>>());
        for (p, text) in phone {
            for call in ["item_board", "item_detail", "item_events", "audit_list", "audit_verify"] {
                assert!(!text.contains(call), "{p} calls {call}");
            }
        }
    }

    /// AC26 (and AC25's other half, with the store test): a board of 200 Việc, 400 root Lượt giao and 1200 lần chạy (ended, going and pruned) is one
    /// page of at most 512 KiB, read in under a second in the test build, with nothing from the log.
    #[test]
    fn a_board_of_200_viec_answers_in_one_page_under_a_second() {
        let r = rig("big");
        let k = Signer::test();
        // a key store that counts its calls: a read must make none
        let keys = crate::host::audit::MemKeys::new();
        r.t.audit_source_for_tests(crate::host::audit::KeySource::Mem(keys.clone()));
        let ids: Vec<String> = (0..200)
            .map(|i| r.t.store.item_create(&crate::host::store::NewItem { title: format!("v{i}"), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: ItemStatus::Todo, parent: None, priority: 0, labels: vec![], assignee: None, source: None, repo: None, target: None }, "desktop", "fp", &k).unwrap().id)
            .collect();
        {
            let c = sql(&r);
            c.execute_batch("BEGIN").unwrap();
            for (i, item) in ids.iter().enumerate() {
                for n in 0..2 {
                    let t = format!("t-{i}-{n}");
                    c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at, work_item_id) VALUES (?1, ?1, 'p', '/tmp', 'active', 'running', ?2, ?2, ?3)", params![t, format!("2026-12-12T10:{:02}:{:02}Z", i % 60, n), item]).unwrap();
                    for a in 1..=3 {
                        // the first two of each Lượt giao ended (and are counted); the third of every second Lượt giao still goes
                        let (observed, ended) = if a < 3 || n == 1 { ("exited", Some("2026-12-12T11:00:00Z")) } else { ("running", None) };
                        let e = format!("e-{i}-{n}-{a}");
                        c.execute("INSERT INTO executions (id, task_id, attempt, session, desired, observed, started_at, ended_at, cost_usd) VALUES (?1, ?2, ?3, ?1, 'running', ?4, '2026-12-12T10:30:00Z', ?5, 0.25)", params![e, t, a, observed, ended]).unwrap();
                        if ended.is_some() {
                            c.execute("INSERT INTO item_costs (execution_id, item_id, root, usd, costed) VALUES (?1, ?2, ?3, 0.25, 1)", params![e, item, t]).unwrap();
                        }
                    }
                }
                // a run that was deleted: its record stays
                c.execute("INSERT INTO item_costs (execution_id, item_id, root, usd, costed) VALUES (?1, ?2, ?3, 1.0, 1)", params![format!("gone-{i}"), item, format!("t-{i}-0")]).unwrap();
            }
            c.execute_batch("COMMIT").unwrap();
        }
        let ask = ItemList { limit: Some(200), ..Default::default() };
        // the best of three: one slow pass on a loaded CI machine is not the read being slow
        let (page, took) = (0..3)
            .map(|_| {
                let t0 = Instant::now();
                let page = r.t.item_board(&ask, &r.by).unwrap();
                (page, t0.elapsed())
            })
            .min_by_key(|(_, t)| *t)
            .unwrap();
        assert!(took < Duration::from_secs(1), "{took:?}");
        assert!(keys.calls().is_empty(), "a read asks the key store nothing: {:?}", keys.calls());
        assert_eq!((page.cards.len(), page.next.clone()), (200, None));
        assert!(serde_json::to_vec(&page).unwrap().len() <= 512 * 1024);
        let c = &page.cards[0];
        assert_eq!((c.linked, c.cost.pruned), (2, 1), "the record of the deleted run counts as pruned");
        assert_eq!(c.cost.runs, 5 + 1 + 1, "5 records of the chain (2 + 3), 1 going, 1 record of the deleted run");
        for f in std::fs::read_dir(r.d.join("events")).unwrap().flatten() {
            let _ = std::fs::remove_file(f.path());
        }
        assert_eq!(r.t.item_board(&ask, &r.by).unwrap(), page, "the same answer with every file of the log gone");
    }

    /// `page_of` (AC19's reader): only the lines whose `corr` is the id, newest first, one more than the limit, from a cursor; a line of another
    /// Việc that holds the id elsewhere is not one of them.
    #[test]
    fn a_page_of_lines_holds_only_the_corr_asked_newest_first() {
        let r = rig("pageof");
        let mine = "wi-aaaaaaaaaaaa";
        for n in 0..120 {
            r.log.append_linked(None, "item.edited", serde_json::json!({ "n": n }), Some(mine), None).unwrap();
            // another Việc, whose data names this id: not a line of this one
            r.log.append_linked(None, "item.edited", serde_json::json!({ "other": mine }), Some("wi-bbbbbbbbbbbb"), None).unwrap();
            r.log.append(None, "item.edited", serde_json::json!({ "corr": mine })).unwrap();
        }
        let page = r.log.page_of(mine, None, 50, None);
        assert_eq!(page.len(), 51, "one more than the limit");
        assert!(page.iter().all(|l| l["corr"] == mine));
        let seqs: Vec<u64> = page.iter().map(|l| l["seq"].as_u64().unwrap()).collect();
        assert!(seqs.windows(2).all(|w| w[0] > w[1]), "newest first");
        let second = r.log.page_of(mine, Some(seqs[49]), 50, None);
        assert_eq!((second.len(), second[0]["data"]["n"].as_u64()), (51, Some(69)), "the next page starts below the cursor");
        assert_eq!(r.log.page_of(mine, Some(seqs[49]), 100, None).len(), 70, "70 lines remain");
        assert!(r.log.page_of("a\"b", None, 10, None).is_empty() && r.log.page_of("", None, 10, None).is_empty(), "an id the log would not have written finds nothing");
    }

    /// `page_of` with a `since`: a day file more than one day before it is not opened (it holds a line that would be found if it were), one
    /// inside the window (the day before, for a local day that is not the UTC one) is read, and a `since` that is not a date reads them all.
    #[test]
    fn a_day_file_before_the_viec_was_made_is_not_opened() {
        let r = rig("window");
        let mine = "wi-aaaaaaaaaaaa";
        let line = |seq: u64| format!("{{\"seq\":{seq},\"corr\":\"{mine}\",\"type\":\"item.edited\",\"data\":{{}}}}\n");
        let events = r.d.join("events");
        std::fs::write(events.join("2020-01-01.jsonl"), line(1)).unwrap();
        std::fs::write(events.join("2026-12-11.jsonl"), line(2)).unwrap();
        std::fs::write(events.join("2026-12-12.jsonl"), line(3)).unwrap();
        let seqs = |since: Option<&str>| -> Vec<u64> { r.log.page_of(mine, None, 10, since).iter().map(|l| l["seq"].as_u64().unwrap()).collect() };
        assert_eq!(seqs(Some("2026-12-12T00:30:00Z")), [3, 2], "the day before is read, the file of 2020 is not");
        assert_eq!(seqs(Some("2026-12-13T09:00:00Z")), [3], "two days before: not read");
        assert_eq!(seqs(None), [3, 2, 1]);
        assert_eq!(seqs(Some("not a date")), [3, 2, 1], "a since that is not a date reads every file");
    }

    /// The events read pages three times over 120 lines, refuses an unknown Việc, and clamps the limit.
    #[test]
    fn the_events_read_pages_the_lines_of_one_viec_and_refuses_an_unknown_one() {
        let r = rig("events");
        let v = viec(&r, "Events");
        for _ in 0..60 {
            r.t.item_block(&ItemBlock { id: v.id.clone(), blocked: true, reason: Some("r".into()) }, &r.by).unwrap();
            r.t.item_block(&ItemBlock { id: v.id.clone(), blocked: false, reason: None }, &r.by).unwrap();
        }
        let mut seen = 0;
        let mut before = None;
        let mut pages = 0;
        loop {
            let p = r.t.item_events(&ItemEvents { item: v.id.clone(), limit: Some(50), before }, &r.by).unwrap();
            seen += p.events.len();
            pages += 1;
            match p.next {
                Some(n) => before = Some(n),
                None => break,
            }
        }
        assert_eq!((seen, pages), (121, 3), "item.created and 120 block lines, three pages");
        let all = r.t.item_events(&ItemEvents { item: v.id.clone(), limit: Some(9999), before: None }, &r.by).unwrap();
        assert_eq!(all.events.len(), 121, "the limit is clamped to 200, which holds them all");
        assert_eq!(r.t.item_events(&ItemEvents { item: "wi-nothere0000".into(), limit: None, before: None }, &r.by).unwrap_err().code, ErrorCode::NotFound);
        let other = ItemDecider::raw("phone:abc", "abc");
        assert_eq!(r.t.item_events(&ItemEvents { item: v.id.clone(), limit: None, before: None }, &other).unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(r.t.item_board(&ItemList::default(), &other).unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(r.t.item_detail(&v.id, &other).unwrap_err().code, ErrorCode::Forbidden);
    }
}
