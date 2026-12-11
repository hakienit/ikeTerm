//! The audit record on `Tasks` (IKE-306, docs/v1-2-audit-spec.md 9.3 to 9.5): the `Signer` every audited decision gets, the event-log line of each
//! row after its commit, the verify of the chain and the prune of rows older than a year.
//!
//! Lock order: the `Keeper`'s key mutex (it may wait 5 seconds on the key store) comes before `sched`, `starting`, `push.lock` and the store's
//! mutex; `audit_signer` is called after the caller and decider checks and before any of them. `verify` and `prune` fetch the key first, release
//! it, then read the event log, then take the store.
use super::*;
use crate::host::audit::{self as au, Class, Head, KeyState, Signer, SignerErr, Verdict};
use crate::host::store::Pruned;
use std::time::SystemTime;

/// The days a decision is kept (D11).
const KEEP_DAYS: u64 = 365;

impl Tasks {
    /// The `Signer` of an audited decision of `class` (see `Keeper::signer`). A refusal is `Forbidden` with a fixed text that names the cause and
    /// the remedy, never the key store's own words; nothing has been written then. The heads of key rows made on the way are logged here.
    pub(super) fn audit_signer(&self, class: Class) -> Result<Signer, ErrorBody> {
        match self.audit.signer(&self.store, class) {
            Ok((s, heads)) => {
                self.audit_log_heads(heads);
                Ok(s)
            }
            Err(SignerErr::Refused(why)) => Err(err(ErrorCode::Forbidden, why.text())),
            Err(SignerErr::Store(m)) => Err(from_store(m)),
        }
    }

    /// The newest row number and its link, one `audit.head` event per row (9.8): best effort, nothing else in the line.
    fn audit_log_heads(&self, heads: Vec<Head>) {
        for h in heads {
            let _ = self.log.append(None, "audit.head", json!({ "n": h.num, "link": h.link }));
        }
    }

    /// Called after the store function returned `Ok` (the transaction committed): logs the heads of the rows it appended, and starts the day's prune
    /// when it is due. A decision that failed drops its heads with its `Signer`.
    pub fn audit_flush(&self, s: &Signer) {
        self.audit_log_heads(s.take_heads());
        if self.audit.prune_due(&now_iso()[..10])
            && let Some(me) = self.me.upgrade()
        {
            // a thread of its own: never under `sched`, `starting` or the store (the flush is called after them)
            let _ = std::thread::Builder::new().name("audit-prune".into()).spawn(move || drop(me.audit_prune(SystemTime::now())));
        }
    }

    /// Walks the chain. With no keyed row no key is asked for; the heads are read from the event log before the store is taken.
    pub fn audit_verdict(&self) -> Result<Verdict, ErrorBody> {
        let keyed = self.store.audit_has_keyed().map_err(from_store)?;
        let key = if keyed { self.audit.verify_key(&self.store).map_err(from_store)? } else { KeyState::NoStore };
        let (events, _, _) = self.log.page(Some(0), None, u32::MAX, |v| v["type"] == "audit.head");
        let heads: Vec<Head> = events.iter().filter_map(|e| Some(Head { num: e["data"]["n"].as_i64()?, link: e["data"]["link"].as_str()?.to_string() })).collect();
        let rows = self.store.audit_rows().map_err(from_store)?;
        Ok(au::verify(&rows, &heads, &key))
    }

    /// Removes the rows older than a year under one checkpoint (9.5). `None`: nothing to remove (no key is asked for). A prune that cannot go on
    /// (the key is unusable, or a row it would remove is broken) removes nothing and logs `audit.prune_refused` with the row number only.
    pub fn audit_prune(&self, now: SystemTime) -> Result<Option<Pruned>, ErrorBody> {
        let cutoff = crate::host::time::iso(now.checked_sub(Duration::from_secs(KEEP_DAYS * 86_400)).unwrap_or(SystemTime::UNIX_EPOCH));
        let Some((first, last)) = self.store.audit_prune_span(&cutoff).map_err(from_store)? else { return Ok(None) };
        let refused = |n: i64| {
            let _ = self.log.append(None, "audit.prune_refused", json!({ "n": n }));
            Ok(Some(Pruned::Refused(n)))
        };
        let key = self.audit.verify_key(&self.store).map_err(from_store)?;
        let Some(s) = self.audit.signer_for(&key) else { return refused(first) };
        match self.store.audit_prune_run(first, last, &key, &s).map_err(from_store)? {
            Pruned::Refused(n) => refused(n),
            done => {
                self.audit_log_heads(s.take_heads());
                Ok(Some(done))
            }
        }
    }

    /// Swaps the key source of this host (tests: a stand-in on every OS).
    #[cfg(test)]
    pub(crate) fn audit_source_for_tests(&self, s: au::KeySource) {
        self.audit.set_source(s);
    }

    /// "Thử lại" for the test thread (the epoch of a test is its own thread's).
    #[cfg(test)]
    pub(crate) fn audit_retry_for_tests(&self) {
        crate::keychain::bump_retry_epoch();
    }

    #[cfg(test)]
    pub(crate) fn audit_verify_for_tests(&self) -> Verdict {
        self.audit_verdict().unwrap()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::audit::{KeyMode, KeySource, MemKeys, NewRow, Refusal, Row, DECISION_KINDS};
    use crate::host::eventlog::EventLog;
    use crate::host::store::{db_path, Store};
    use crate::host::tasks::items::test_desktop;
    use crate::host::{NoObserver, RING_BYTES};
    use crate::host_proto::audit::AuditStatus;
    use rusqlite::{types::Value as Sql, Connection};
    use std::path::PathBuf;

    /// The folder goes when the last `Rig` over it is dropped (a restart makes a second one).
    struct Dir(PathBuf);

    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    struct Rig {
        t: Arc<Tasks>,
        d: Arc<Dir>,
        mem: Arc<MemKeys>,
    }

    fn fresh(name: &str) -> Arc<Dir> {
        let d = std::env::temp_dir().join(format!("iketerm-audit-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        Arc::new(Dir(d))
    }

    /// A host over the folder with the stand-in key store `mem`.
    fn open(d: &Arc<Dir>, mem: Arc<MemKeys>) -> Rig {
        let log = EventLog::open(&d.0.join("events"), 1).unwrap();
        let t = Tasks::new(Store::open(&d.0).unwrap(), log, Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        t.audit_source_for_tests(KeySource::Mem(mem.clone()));
        Rig { t, d: d.clone(), mem }
    }

    fn rig(name: &str) -> Rig {
        let d = fresh(name);
        let r = open(&d, MemKeys::new());
        test_desktop(&d.0);
        r
    }

    /// The same host started again over the same folder and key store: nothing of the key is in memory.
    fn restart(r: Rig) -> Rig {
        let (d, mem) = (r.d.clone(), r.mem.clone());
        drop(r);
        open(&d, mem)
    }

    fn by(r: &Rig) -> ItemDecider {
        ItemDecider::from_proven_key(&crate::host_proto::proof::DesktopKey::ensure(&r.d.0, "local").unwrap().public())
    }

    fn new_item(title: &str) -> ItemCreate {
        ItemCreate { title: title.into(), item_type: ItemType::Task, description: String::new(), criteria: String::new(), status: Some(ItemStatus::Todo), parent: None, priority: None, labels: vec![], assignee: None, source: None, repo: None }
    }

    fn repo(r: &Rig, name: &str) -> String {
        std::fs::create_dir_all(r.d.0.join(name).join(".git")).unwrap();
        std::fs::write(r.d.0.join(name).join(".git").join("config"), "").unwrap();
        crate::host::repoid::main_worktree(&r.d.0.join(name)).unwrap()
    }

    fn made(r: &Rig) -> WorkItem {
        r.t.item_create(&new_item("A"), &by(r)).unwrap()
    }

    fn rows(r: &Rig) -> Vec<Row> {
        r.t.store.audit_rows().unwrap()
    }

    fn kinds(r: &Rig) -> Vec<String> {
        rows(r).into_iter().map(|x| x.kind).collect()
    }

    fn sql(r: &Rig) -> Connection {
        Connection::open(db_path(&r.d.0)).unwrap()
    }

    fn move_to(r: &Rig, i: &WorkItem, to: ItemTarget) -> Result<WorkItem, ErrorBody> {
        r.t.item_move_by(&ItemMove { id: i.id.clone(), to, shown_status: i.status, shown_rev: i.rev }, &by(r))
    }

    fn events(r: &Rig) -> Vec<Value> {
        r.t.log.sync();
        let mut all = vec![];
        for f in std::fs::read_dir(r.d.0.join("events")).into_iter().flatten().flatten() {
            if let Ok(text) = std::fs::read_to_string(f.path()) {
                all.extend(text.lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()));
            }
        }
        all.sort_by_key(|v| v["seq"].as_u64());
        all
    }

    fn verdict(r: &Rig) -> Verdict {
        r.t.audit_verify_for_tests()
    }

    fn why(v: &Verdict) -> Vec<(u64, u64, &str)> {
        v.ranges.iter().map(|x| (x.from, x.to, x.why.as_str())).collect()
    }

    /// Every audited decision of group A once, in order; the kinds it must have written (the edit of a title writes none).
    fn run_all(r: &Rig) -> Vec<&'static str> {
        let by = by(r);
        let (r1, r2) = (repo(r, "r1"), repo(r, "r2"));
        let a = r.t.item_create(&ItemCreate { repo: Some(r1.clone()), ..new_item("A") }, &by).unwrap();
        let a = move_to(r, &a, ItemTarget::Doing).unwrap();
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: true, reason: Some("why".into()) }, &by).unwrap();
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: false, reason: None }, &by).unwrap();
        let task = r.t.create(&NewTask { title: "t".into(), prompt: "p".into(), cwd: r.d.0.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
        r.t.item_link(&ItemLink { item: a.id.clone(), task: task.id.clone() }, &by).unwrap();
        r.t.item_unlink(&ItemUnlink { task: task.id.clone() }, &by).unwrap();
        r.t.item_edit(&ItemEdit { id: a.id.clone(), repo: Some(r2), ..Default::default() }, &by).unwrap();
        r.t.item_edit(&ItemEdit { id: a.id.clone(), clear: vec!["repo".into()], ..Default::default() }, &by).unwrap();
        r.t.item_edit(&ItemEdit { id: a.id.clone(), repo: Some(r1), ..Default::default() }, &by).unwrap();
        r.t.item_edit(&ItemEdit { id: a.id.clone(), title: Some("B".into()), ..Default::default() }, &by).unwrap();
        let a = r.t.store.item_get(&a.id).unwrap().unwrap();
        let done = r.t.item_close_by(&a.id, &by, a.status, a.rev).unwrap();
        let again = move_to(r, &done, ItemTarget::Todo).unwrap();
        move_to(r, &again, ItemTarget::Cancelled).unwrap();
        vec!["item.created", "item.moved", "item.blocked", "item.unblocked", "item.linked", "item.unlinked", "item.edited", "item.edited", "item.edited", "item.moved", "item.reopened", "item.cancelled"]
    }

    fn decisions(r: &Rig) -> Vec<Row> {
        rows(r).into_iter().filter(|x| DECISION_KINDS.contains(&x.kind.as_str())).collect()
    }

    // ---- AC3, AC4, AC5, AC5b, AC7, AC8 ----

    #[test]
    fn deleting_the_event_log_leaves_every_row_and_verify_ok() {
        let r = rig("log-gone");
        made(&r);
        assert_eq!(verdict(&r).status, AuditStatus::Ok);
        let _ = std::fs::remove_dir_all(r.d.0.join("events"));
        let v = verdict(&r);
        assert_eq!((v.status, v.rows), (AuditStatus::Ok, 2), "key.created and item.created");
    }

    #[test]
    fn every_audited_kind_writes_one_row_with_its_fields() {
        let r = rig("kinds");
        let want = run_all(&r);
        let all = rows(&r);
        assert_eq!(all[0].kind, "key.created");
        let d = decisions(&r);
        assert_eq!(d.iter().map(|x| x.kind.as_str()).collect::<Vec<_>>(), want, "one row per decision, none for an edit of a title");
        let by = by(&r);
        for x in &d {
            assert_eq!((x.actor.as_str(), x.decider_id.as_deref(), x.target_kind.as_str()), ("desktop", Some(by.id()), "item"), "{}", x.kind);
            assert_eq!(x.item_id.as_deref(), Some(x.target_id.as_str()));
            assert!(x.keyed && x.key_id.is_some() && x.host_uid == r.t.log.host_uid());
        }
        let first = &d[0];
        assert_eq!((first.from_state.as_deref(), first.to_state.as_deref(), first.rev_before, first.rev_after), (None, Some("todo"), None, Some(1)));
        assert_eq!((d[1].from_state.as_deref(), d[1].to_state.as_deref(), d[1].rev_before, d[1].rev_after), (Some("todo"), Some("doing"), Some(1), Some(2)));
        assert_eq!((d[2].rev_before, d[2].rev_after), (Some(2), Some(2)), "block: no revision change");
        assert!(d[4].task_id.is_some() && d[5].task_id == d[4].task_id, "link and unlink name the Lượt giao");
        assert_eq!(d[6..9].iter().map(|x| x.outcome.as_deref()).collect::<Vec<_>>(), [Some("repo_changed"), Some("repo_cleared"), Some("repo_set")]);
        assert_eq!((d[9].from_state.as_deref(), d[9].to_state.as_deref()), (Some("doing"), Some("done")), "the close");
        assert_eq!((d[10].from_state.as_deref(), d[10].to_state.as_deref()), (Some("done"), Some("todo")));
        assert_eq!((d[11].from_state.as_deref(), d[11].to_state.as_deref()), (Some("todo"), Some("cancelled")));
        // a status write and its audit row agree on who decided
        let item = r.t.store.item_get(&d[0].target_id).unwrap().unwrap();
        assert_eq!((item.decided_by.as_str(), item.decider_id.as_str()), ("desktop", d[11].decider_id.as_deref().unwrap()));
        assert_eq!(verdict(&r).status, AuditStatus::Ok);
    }

    /// What a decision changes, as the store holds it, for the test that makes the audit insert fail.
    fn snap(r: &Rig) -> String {
        let c = sql(r);
        let one = |q: &str| -> String {
            let mut s = c.prepare(q).unwrap();
            let n = s.column_count();
            s.query_map([], |row| Ok((0..n).map(|i| format!("{:?}", row.get::<_, Sql>(i).unwrap())).collect::<Vec<_>>().join(","))).unwrap().map(|x| x.unwrap()).collect::<Vec<_>>().join(";")
        };
        format!("{}|{}|{}|{}", one("SELECT id, status, rev, blocked, repo, decided_by, updated_at FROM work_items ORDER BY id"), one("SELECT id, work_item_id FROM tasks ORDER BY id"), one("SELECT next FROM work_item_counter"), one("SELECT COUNT(*) FROM audit_log"))
    }

    #[test]
    fn a_failed_audit_insert_writes_no_decision_of_any_kind() {
        let r = rig("fail-insert");
        let by = by(&r);
        let (r1, r2) = (repo(&r, "r1"), repo(&r, "r2"));
        let a = r.t.item_create(&ItemCreate { repo: Some(r1), ..new_item("A") }, &by).unwrap();
        let task = r.t.create(&NewTask { title: "t".into(), prompt: "p".into(), cwd: r.d.0.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
        let id = a.id.clone();
        type Op<'a> = (&'a str, Box<dyn Fn() -> Result<(), ErrorBody> + 'a>);
        let cur = || r.t.store.item_get(&id).unwrap().unwrap();
        let ops: Vec<Op> = vec![
            ("create", Box::new(|| r.t.item_create(&new_item("B"), &by).map(|_| ()))),
            ("move", Box::new(|| move_to(&r, &cur(), ItemTarget::Doing).map(|_| ()))),
            ("block", Box::new(|| r.t.item_block(&ItemBlock { id: id.clone(), blocked: true, reason: Some("x".into()) }, &by).map(|_| ()))),
            ("unblock", Box::new(|| r.t.item_block(&ItemBlock { id: id.clone(), blocked: false, reason: None }, &by).map(|_| ()))),
            ("link", Box::new(|| r.t.item_link(&ItemLink { item: id.clone(), task: task.id.clone() }, &by).map(|_| ()))),
            ("unlink", Box::new(|| r.t.item_unlink(&ItemUnlink { task: task.id.clone() }, &by))),
            ("repo", Box::new(|| r.t.item_edit(&ItemEdit { id: id.clone(), repo: Some(r2.clone()), ..Default::default() }, &by).map(|_| ()))),
            ("close", Box::new(|| r.t.item_close_by(&id, &by, cur().status, cur().rev).map(|_| ()))),
            ("reopen", Box::new(|| move_to(&r, &cur(), ItemTarget::Todo).map(|_| ()))),
            ("cancel", Box::new(|| move_to(&r, &cur(), ItemTarget::Cancelled).map(|_| ()))),
        ];
        for (name, op) in &ops {
            let before = snap(&r);
            r.t.store.fail_audit_for_tests(true);
            let e = op().expect_err(name);
            r.t.store.fail_audit_for_tests(false);
            assert_eq!(e.code, ErrorCode::Internal, "{name}");
            assert_eq!(snap(&r), before, "{name}: the decision was not written");
            op().unwrap_or_else(|e| panic!("{name}: {e:?}"));
            assert_ne!(snap(&r), before, "{name}: and it works once the audit can write");
        }
    }

    #[test]
    fn a_failed_event_log_keeps_the_decision_and_its_row() {
        let r = rig("fail-log");
        // before anything is appended: the folder of the log becomes a file, so every append fails
        std::fs::remove_dir_all(r.d.0.join("events")).unwrap();
        std::fs::write(r.d.0.join("events"), b"not a folder").unwrap();
        assert!(r.t.log.append(None, "probe", json!({})).is_err(), "the log is made to fail");
        let a = made(&r);
        let b = move_to(&r, &a, ItemTarget::Doing).unwrap();
        assert_eq!(b.status, ItemStatus::Doing);
        assert_eq!(kinds(&r), ["key.created", "item.created", "item.moved"], "the decision and its row are there");
        assert_eq!(verdict(&r).status, AuditStatus::Ok, "a head that was not logged is not a break");
    }

    #[test]
    fn each_row_logs_one_head_line_with_its_number_and_link_only() {
        let r = rig("heads");
        run_all(&r);
        let heads: Vec<(i64, String)> = events(&r)
            .into_iter()
            .filter(|e| e["type"] == "audit.head")
            .map(|e| {
                let keys: Vec<&String> = e["data"].as_object().unwrap().keys().collect();
                assert_eq!(keys.len(), 2, "{keys:?}");
                (e["data"]["n"].as_i64().unwrap(), e["data"]["link"].as_str().unwrap().to_string())
            })
            .collect();
        let want: Vec<(i64, String)> = rows(&r).into_iter().map(|x| (x.num, x.link)).collect();
        assert_eq!(heads, want, "one line per row, in order, the key row included");
    }

    #[test]
    fn no_viec_text_reaches_the_audit_table_answers_or_events() {
        let r = rig("canary");
        let by = by(&r);
        let rp = repo(&r, "CANARY-repo");
        let a = r
            .t
            .item_create(
                &ItemCreate { title: "CANARY-title".into(), description: "CANARY-desc".into(), criteria: "CANARY-crit".into(), labels: vec!["CANARY-label".into()], assignee: Some("CANARY-assignee".into()), source: Some(ItemSource { tracker: "jira".into(), key: "CANARY-key".into(), url: Some("https://h/o/CANARY-url".into()) }), repo: Some(rp), ..new_item("x") },
                &by,
            )
            .unwrap();
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: true, reason: Some("CANARY-reason".into()) }, &by).unwrap();
        r.t.item_edit(&ItemEdit { id: a.id.clone(), clear: vec!["repo".into()], ..Default::default() }, &by).unwrap();
        move_to(&r, &a, ItemTarget::Cancelled).unwrap();
        let text = format!("{:?}{:?}{}", rows(&r), verdict(&r), events(&r).iter().map(|e| e.to_string()).collect::<String>());
        assert!(!text.contains("CANARY"), "a text of the Việc is in the audit");
        assert!(rows(&r).len() >= 4);
    }

    #[test]
    fn a_hundred_decisions_from_four_threads_are_numbered_1_to_100() {
        let r = rig("threads");
        made(&r);
        let handles: Vec<_> = (0..4)
            .map(|n| {
                let (t, d) = (r.t.clone(), r.d.0.clone());
                std::thread::spawn(move || {
                    let by = ItemDecider::from_proven_key(&crate::host_proto::proof::DesktopKey::ensure(&d, "local").unwrap().public());
                    for i in 0..25 {
                        t.item_create(&new_item(&format!("t{n}-{i}")), &by).unwrap();
                    }
                })
            })
            .collect();
        for h in handles {
            h.join().unwrap();
        }
        let nums: Vec<i64> = rows(&r).iter().map(|x| x.num).collect();
        assert_eq!(nums, (1..=102).collect::<Vec<i64>>(), "key.created, the first Việc and 100 more, no gap");
        assert_eq!(verdict(&r).status, AuditStatus::Ok);
    }

    // ---- AC9, AC10b ----

    #[test]
    fn an_empty_host_makes_no_key_store_call() {
        let r = rig("empty");
        assert!(r.mem.calls().is_empty());
        let v = verdict(&r);
        assert_eq!((v.status, v.rows), (AuditStatus::Ok, 0));
        assert!(r.mem.calls().is_empty(), "a verify of an empty table asks for no key");
        assert!(r.t.audit_prune(SystemTime::now() + Duration::from_secs(800 * 86_400)).unwrap().is_none() && r.mem.calls().is_empty(), "nor does a prune with nothing to remove");
    }

    #[test]
    fn a_burst_of_100_reads_the_key_once() {
        let r = rig("burst");
        for i in 0..100 {
            r.t.item_create(&new_item(&format!("b{i}")), &by(&r)).unwrap();
        }
        let name = au::chain_key_name(&r.d.0);
        assert_eq!(r.mem.calls(), [format!("get {name}"), format!("set {name}"), format!("get {name}")], "the first key of a folder: a read, a write, a read-back, then none");
        let r = restart(r);
        for i in 0..100 {
            r.t.item_create(&new_item(&format!("c{i}")), &by(&r)).unwrap();
        }
        assert_eq!(r.mem.calls().len(), 4, "a key already saved is read once for the whole burst");
        assert_eq!(rows(&r).iter().filter(|x| x.kind == "key.created").count(), 1);
    }

    #[test]
    fn after_unavailable_no_call_until_retry() {
        let r = rig("mark");
        let a = made(&r);
        let r = restart(r);
        r.mem.answer(KeyMode::Locked);
        let block = |on: bool| r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: on, reason: on.then(|| "r".into()) }, &by(&r)).unwrap();
        block(true);
        assert_eq!(r.mem.calls().len(), 3 + 1, "one call, which was refused");
        block(false);
        block(true);
        assert_eq!(r.mem.calls().len(), 4, "no further call until \"Thử lại\"");
        r.mem.answer(KeyMode::Usable);
        block(false);
        assert_eq!(r.mem.calls().len(), 4, "still none: the mark stands");
        r.t.audit_retry_for_tests();
        block(true);
        assert_eq!(r.mem.calls().len(), 5, "after \"Thử lại\" the key store is asked again");
        assert!(rows(&r).last().unwrap().keyed);
    }

    #[test]
    fn two_folders_have_two_keys_and_one_chain_does_not_verify_under_the_other() {
        let mem = MemKeys::new();
        let (da, db) = (fresh("two-a"), fresh("two-b"));
        let (a, b) = (open(&da, mem.clone()), open(&db, mem.clone()));
        test_desktop(&da.0);
        test_desktop(&db.0);
        made(&a);
        made(&b);
        assert_eq!(mem.names().len(), 2, "one key per data folder");
        assert_ne!(au::chain_key_name(&da.0), au::chain_key_name(&db.0));
        let KeyState::Usable(kb) = b.t.audit.verify_key(&b.t.store).unwrap() else { panic!("key of b") };
        let v = au::verify(&rows(&a), &[], &KeyState::Usable(kb));
        assert_eq!((v.status, v.why), (AuditStatus::Broken, Some("key_id")), "the rows of one folder do not verify under the key of the other");
        mem.remove(&au::chain_key_name(&da.0));
        assert!(mem.names().contains(&au::chain_key_name(&db.0)), "deleting one folder's key leaves the other's");
    }

    // ---- AC11 ----

    #[test]
    fn monitor_secret_set_refuses_the_reserved_name() {
        let r = rig("monitor-secret");
        for name in ["audit:abc", " Audit:abc ", "AUDIT:"] {
            let e = r.t.monitor_secret_set(&MonitorSecret { name: name.into(), value: "v".into() }, CLIENT_DESKTOP).unwrap_err();
            assert_eq!(e.code, ErrorCode::InvalidArgs, "{name}");
        }
    }

    #[test]
    fn no_log_event_or_error_holds_the_key() {
        let r = rig("no-key-leak");
        run_all(&r);
        let name = au::chain_key_name(&r.d.0);
        let key = r.mem.value(&name).expect("the key is kept");
        assert_eq!(key.len(), 64);
        r.mem.answer(KeyMode::Locked);
        let r = restart(r);
        let e = r.t.item_create(&new_item("x"), &by(&r)).unwrap_err();
        let text = format!("{:?}{:?}{e:?}{}", rows(&r), verdict(&r), events(&r).iter().map(|e| e.to_string()).collect::<String>());
        assert!(!text.contains(&key) && !text.contains(&name), "no key and no key name in a row, a verdict, an event or an error");
        let keyed = rows(&r).into_iter().find(|x| x.keyed).unwrap();
        assert!(text.contains(keyed.key_id.as_deref().unwrap()), "the key id is what a row holds");
    }

    // ---- AC12 (a to f) and AC12h to AC12n ----

    /// A host that restarts over a store with keyed rows (a Việc in Đang làm, linked to a Lượt giao) and then answers locked.
    fn locked(name: &str) -> (Rig, WorkItem) {
        let r = rig(name);
        let a = r.t.item_create(&ItemCreate { repo: Some(repo(&r, "r")), ..new_item("A") }, &by(&r)).unwrap();
        let a = move_to(&r, &a, ItemTarget::Doing).unwrap();
        let task = r.t.create(&NewTask { title: "t".into(), prompt: "p".into(), cwd: r.d.0.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
        r.t.item_link(&ItemLink { item: a.id.clone(), task: task.id }, &by(&r)).unwrap();
        let r = restart(r);
        r.mem.answer(KeyMode::Locked);
        (r, a)
    }

    #[test]
    fn locked_a_stop_is_written_unchained() {
        let (r, a) = locked("locked-a");
        let by = by(&r);
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: true, reason: Some("r".into()) }, &by).unwrap();
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: false, reason: None }, &by).unwrap();
        let task: String = sql(&r).query_row("SELECT id FROM tasks WHERE work_item_id IS NOT NULL", [], |x| x.get(0)).unwrap();
        r.t.item_unlink(&ItemUnlink { task }, &by).unwrap();
        move_to(&r, &a, ItemTarget::Cancelled).unwrap();
        let stops: Vec<Row> = rows(&r).into_iter().filter(|x| !x.keyed).collect();
        assert_eq!(stops.iter().map(|x| x.kind.as_str()).collect::<Vec<_>>(), ["item.blocked", "item.unblocked", "item.unlinked", "item.cancelled"]);
        assert!(stops.iter().all(|x| x.key_id.is_none()), "unchained and not marked: the key store exists");
        assert_eq!(verdict(&r).status, AuditStatus::CannotVerify);
    }

    #[test]
    fn locked_every_other_decision_is_refused_and_nothing_is_written() {
        let (r, a) = locked("locked-b");
        let by = by(&r);
        let before = snap(&r);
        let refused = [
            r.t.item_create(&new_item("x"), &by).map(|_| ()),
            move_to(&r, &a, ItemTarget::Review).map(|_| ()),
            r.t.item_close_by(&a.id, &by, a.status, a.rev).map(|_| ()),
            r.t.item_edit(&ItemEdit { id: a.id.clone(), clear: vec!["repo".into()], ..Default::default() }, &by).map(|_| ()),
            r.t.item_link(&ItemLink { item: a.id.clone(), task: "tk-x".into() }, &by).map(|_| ()),
        ];
        for e in refused {
            let e = e.unwrap_err();
            assert_eq!((e.code, e.message.as_str()), (ErrorCode::Forbidden, Refusal::Locked.text().as_str()));
        }
        assert_eq!(snap(&r), before);
        // a stop-class decision is not refused, and an edit that is no decision needs no key
        r.t.item_edit(&ItemEdit { id: a.id.clone(), title: Some("T".into()), ..Default::default() }, &by).unwrap();
    }

    #[test]
    fn locked_no_further_call_follows_until_retry() {
        let (r, a) = locked("locked-c");
        let n = |r: &Rig| r.mem.calls().len();
        let at = n(&r);
        for _ in 0..3 {
            move_to(&r, &a, ItemTarget::Review).unwrap_err();
        }
        assert_eq!(n(&r), at + 1);
        r.t.audit_retry_for_tests();
        move_to(&r, &a, ItemTarget::Review).unwrap_err();
        assert_eq!(n(&r), at + 2);
    }

    #[test]
    fn once_the_store_answers_again_new_rows_are_keyed_and_verify_is_ok() {
        let (r, a) = locked("locked-d");
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: true, reason: Some("r".into()) }, &by(&r)).unwrap();
        r.mem.answer(KeyMode::Usable);
        r.t.audit_retry_for_tests();
        let b = move_to(&r, &a, ItemTarget::Review).unwrap();
        assert_eq!(b.status, ItemStatus::Review);
        let all = rows(&r);
        assert!(all.last().unwrap().keyed && !all[all.len() - 2].keyed, "the keyed row follows the unchained one");
        assert!(!all.iter().any(|x| x.kind == "audit.unvouched"), "this process wrote the unchained row itself");
        assert_eq!(verdict(&r).status, AuditStatus::Ok);
    }

    #[test]
    fn editing_an_unchained_row_that_a_keyed_row_follows_is_broken() {
        let (r, a) = locked("locked-e");
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: true, reason: Some("r".into()) }, &by(&r)).unwrap();
        r.mem.answer(KeyMode::Usable);
        r.t.audit_retry_for_tests();
        move_to(&r, &a, ItemTarget::Review).unwrap();
        let n = rows(&r).iter().find(|x| !x.keyed).unwrap().num;
        sql(&r).execute("UPDATE audit_log SET actor = 'someone' WHERE num = ?1", [n]).unwrap();
        let v = verdict(&r);
        assert_eq!((v.status, v.first_bad), (AuditStatus::Broken, Some(n as u64)));
    }

    #[test]
    fn an_unchained_row_outside_the_stop_class_is_broken_and_a_tail_of_stops_is_cannot_verify() {
        let (r, a) = locked("locked-f");
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: true, reason: Some("r".into()) }, &by(&r)).unwrap();
        let v = verdict(&r);
        assert_eq!(v.status, AuditStatus::CannotVerify);
        assert_eq!(why(&v).iter().filter(|x| x.2 == "unchained_tail").count(), 1, "{:?}", why(&v));
        let last = rows(&r).last().unwrap().clone();
        let forged = au::Row { num: last.num + 1, id: "au-forged000001".into(), kind: "item.moved".into(), prev: last.link.clone(), link: String::new(), keyed: false, key_id: None, ..last };
        insert_forged(&r, forged);
        let v = verdict(&r);
        assert_eq!((v.status, v.why), (AuditStatus::Broken, Some("unchained_kind")));
    }

    /// Puts a row in by hand with its own digest (an unchained row) or its link as given (a keyed one).
    fn insert_forged(r: &Rig, mut x: Row) {
        if !x.keyed {
            x.link = au::digest(&au::message(&x));
        }
        sql(r)
            .execute(
                "INSERT INTO audit_log VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25)",
                rusqlite::params![x.num, x.id, x.at, x.host_uid, x.kind, x.actor, x.decider_id, x.target_kind, x.target_id, x.item_id, x.task_id, x.execution_id, x.from_state, x.to_state, x.rev_before, x.rev_after, x.outcome, x.keyed, x.key_id, x.cp_first, x.cp_last, x.cp_count, x.cp_link, x.prev, x.link],
            )
            .unwrap();
    }

    #[test]
    fn the_refusal_is_the_fixed_text_for_locked_gone_and_a_mac_record_never_the_key_stores_own() {
        // locked
        let (r, a) = locked("texts");
        let e = move_to(&r, &a, ItemTarget::Review).unwrap_err();
        assert_eq!(e.message, Refusal::Locked.text());
        // gone: absent after keyed rows
        r.mem.answer(KeyMode::Absent);
        r.t.audit_retry_for_tests();
        assert_eq!(move_to(&r, &a, ItemTarget::Review).unwrap_err().message, Refusal::Gone.text());
        // a record keyed on a Mac, on a host with no route at all
        let r = restart(r);
        r.t.audit_source_for_tests(KeySource::NoStore);
        assert_eq!(move_to(&r, &a, ItemTarget::Review).unwrap_err().message, Refusal::MacRecord.text());
    }

    #[test]
    fn unchained_tail_rows_this_process_did_not_write_are_marked_unvouched() {
        let r = rig("unvouched");
        let a = made(&r);
        let stranger = Signer::test_unchained();
        r.t.store.audit_write(&NewRow::new("item.cancelled", "desktop", Some("x"), "item", &a.id), &stranger).unwrap();
        move_to(&r, &a, ItemTarget::Doing).unwrap();
        let all = rows(&r);
        let u = all.iter().find(|x| x.kind == "audit.unvouched").expect("a keyed row names the unchained row it did not write");
        assert!(u.keyed && (u.cp_first, u.cp_last) == (Some(3), Some(3)), "{u:?}");
        let v = verdict(&r);
        assert_eq!(v.status, AuditStatus::CannotVerify);
        assert!(why(&v).contains(&(3, 3, "unvouched")), "{:?}", why(&v));
    }

    #[test]
    fn unchained_rows_this_process_wrote_and_lost_are_marked_unvouched() {
        let (r, a) = locked("lost-rows");
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: true, reason: Some("r".into()) }, &by(&r)).unwrap();
        let n = rows(&r).last().unwrap().num;
        sql(&r).execute("DELETE FROM audit_log WHERE num = ?1", [n]).unwrap();
        r.mem.answer(KeyMode::Usable);
        r.t.audit_retry_for_tests();
        move_to(&r, &a, ItemTarget::Review).unwrap();
        let u = rows(&r).into_iter().find(|x| x.kind == "audit.unvouched").expect("the rows it wrote are gone");
        assert_eq!((u.cp_first, u.cp_last), (Some(n), Some(n)));
    }

    /// A second Desktop accepted beside the first, so the first can be removed.
    fn second_desktop(r: &Rig, tag: &str) {
        use crate::host_proto::proof::{new_nonce, DesktopKey};
        let other_dir = std::env::temp_dir().join(format!("iketerm-audit-other-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&other_dir);
        std::fs::create_dir_all(&other_dir).unwrap();
        let other = DesktopKey::ensure(&other_dir, "local").unwrap();
        let nonce = new_nonce().unwrap();
        let proof = DesktopProve { public_key: other.public(), signature: other.sign(&nonce), label: "other".into() };
        crate::host::desktops::prove(&r.d.0, &nonce, &proof).unwrap();
        crate::host::desktops::accept(&r.d.0, &other.public()).unwrap();
        let _ = std::fs::remove_dir_all(&other_dir);
    }

    /// A host with a Việc linked to a Lượt giao, two Desktops, and no key in memory (a restart): the first decision has to read the key.
    fn staged(name: &str) -> (Rig, String, String, String) {
        let r = rig(name);
        let a = r.t.item_create(&ItemCreate { repo: Some(repo(&r, "r")), ..new_item("A") }, &by(&r)).unwrap();
        let task = r.t.create(&NewTask { title: "t".into(), prompt: "p".into(), cwd: r.d.0.to_string_lossy().into(), repo: None, legacy: None, grant: None }).unwrap();
        r.t.item_link(&ItemLink { item: a.id.clone(), task: task.id.clone() }, &by(&r)).unwrap();
        second_desktop(&r, name);
        let first = crate::host_proto::proof::DesktopKey::ensure(&r.d.0, "local").unwrap().public();
        (restart(r), a.id, task.id, first)
    }

    #[test]
    fn create_block_and_unlink_recheck_the_decider_after_the_signer() {
        type Act = Box<dyn Fn(&Tasks, &ItemDecider, &str, &str) -> Result<(), ErrorBody> + Send>;
        let acts: Vec<(&str, Act)> = vec![
            ("create", Box::new(|t, d, _, _| t.item_create(&new_item("x"), d).map(|_| ()))),
            ("block", Box::new(|t, d, item, _| t.item_block(&ItemBlock { id: item.into(), blocked: true, reason: Some("r".into()) }, d).map(|_| ()))),
            ("unlink", Box::new(|t, d, _, task| t.item_unlink(&ItemUnlink { task: task.into() }, d))),
        ];
        for (name, act) in acts {
            let (r, item, task, first) = staged(&format!("recheck-{name}"));
            r.mem.hang_for(Duration::from_millis(1500));
            r.mem.answer(KeyMode::Slow);
            let (before, calls) = (snap(&r), r.mem.calls().len());
            let (t, k) = (r.t.clone(), first.clone());
            let h = std::thread::spawn(move || act(&t, &ItemDecider::from_proven_key(&k), &item, &task));
            // the decision is inside the key store's wait once the stand-in has recorded its call
            let t0 = std::time::Instant::now();
            while r.mem.calls().len() == calls {
                assert!(t0.elapsed() < Duration::from_secs(5), "{name}: the decision never reached the key store");
                std::thread::sleep(Duration::from_millis(2));
            }
            crate::host::desktops::remove(&r.d.0, &first).unwrap();
            let e = h.join().unwrap().unwrap_err();
            assert_eq!((e.code, e.message.contains("Desktop")), (ErrorCode::Forbidden, true), "{name}: {e:?}");
            assert_eq!(snap(&r), before, "{name}: nothing was written");
        }
    }

    // ---- AC12k, AC12l ----

    fn no_store_sources(name: &str) -> Vec<(&'static str, Rig)> {
        let mut out = vec![];
        let r = rig(&format!("{name}-nostore"));
        r.t.audit_source_for_tests(KeySource::NoStore);
        out.push(("NoStore", r));
        let r = rig(&format!("{name}-absent"));
        r.mem.answer(KeyMode::Absent);
        out.push(("Mem absent", r));
        let r = rig(&format!("{name}-keychain"));
        // the production route: no key store on Windows and Linux, the file switch on macOS
        std::fs::write(r.d.0.join("secrets.mode"), b"file\n").unwrap();
        r.t.audit_source_for_tests(KeySource::Keychain);
        out.push(("Keychain", r));
        out
    }

    #[test]
    fn with_no_key_store_every_audited_kind_writes_one_marked_row_and_none_is_refused() {
        for (what, r) in no_store_sources("k") {
            let want = run_all(&r);
            let all = rows(&r);
            assert_eq!(all.iter().map(|x| x.kind.as_str()).collect::<Vec<_>>(), want, "{what}: no key row, one row per decision");
            assert!(all.iter().all(|x| !x.keyed && x.key_id.as_deref() == Some("none")), "{what}");
            let v = verdict(&r);
            assert_eq!((v.status, v.unchained, v.first_bad), (AuditStatus::CannotVerify, want.len() as u64, None), "{what}");
            assert_eq!(why(&v), [(1, want.len() as u64, "no_key_store")], "{what}");
            assert_eq!(r.t.audit.key_kind(false, true), "none", "{what}");
            if what == "Mem absent" {
                assert_eq!(r.mem.calls().len(), 1, "one read that answered absent, then none until Thử lại");
            }
            if what != "Mem absent" {
                assert!(r.mem.calls().is_empty(), "{what}: no call at all");
            }
        }
    }

    #[test]
    fn marked_rows_stay_cannot_verify_when_a_key_store_appears() {
        let r = rig("appears");
        r.mem.answer(KeyMode::Absent);
        let a = made(&r);
        move_to(&r, &a, ItemTarget::Doing).unwrap();
        r.mem.answer(KeyMode::Usable);
        r.t.audit_retry_for_tests();
        let b = r.t.store.item_get(&a.id).unwrap().unwrap();
        move_to(&r, &b, ItemTarget::Review).unwrap();
        let all = rows(&r);
        assert_eq!(all.iter().map(|x| (x.kind.as_str(), x.keyed)).collect::<Vec<_>>(), [("item.created", false), ("item.moved", false), ("key.created", true), ("item.moved", true)]);
        let v = verdict(&r);
        assert_eq!((v.status, v.first_bad), (AuditStatus::CannotVerify, None), "never broken");
        assert_eq!(why(&v), [(1, 2, "no_key_store")]);
        // a marked row put in by hand before the key exists is named unvouched
        let r = rig("appears-hand");
        r.mem.answer(KeyMode::Absent);
        let a = made(&r);
        r.t.store.audit_write(&NewRow::new("item.moved", "desktop", None, "item", &a.id), &Signer::test_no_store()).unwrap();
        r.mem.answer(KeyMode::Usable);
        r.t.audit_retry_for_tests();
        let b = r.t.store.item_get(&a.id).unwrap().unwrap();
        move_to(&r, &b, ItemTarget::Doing).unwrap();
        assert!(why(&verdict(&r)).contains(&(2, 2, "unvouched")), "{:?}", why(&verdict(&r)));
    }

    #[test]
    fn a_forged_marked_checkpoint_or_key_row_is_broken() {
        let r = rig("forged");
        r.mem.answer(KeyMode::Absent);
        let a = made(&r);
        let last = rows(&r).last().unwrap().clone();
        let marked = |num: i64, kind: &str| au::Row { num, id: format!("au-forged{num:05}"), kind: kind.into(), prev: last.link.clone(), keyed: false, key_id: Some("none".into()), ..last.clone() };
        insert_forged(&r, marked(2, "key.renewed"));
        let v = verdict(&r);
        assert_eq!((v.status, v.why), (AuditStatus::Broken, Some("unchained_kind")), "a marked key row splits nothing");
        let _ = a;
        // a marked decision row after a keyed row
        let r = rig("forged-2");
        let a = made(&r);
        let last = rows(&r).last().unwrap().clone();
        insert_forged(&r, au::Row { num: last.num + 1, id: "au-forged00009".into(), kind: "item.moved".into(), prev: last.link.clone(), keyed: false, key_id: Some("none".into()), ..last });
        let v = verdict(&r);
        assert_eq!((v.status, v.why), (AuditStatus::Broken, Some("key_store_dropped")));
        let _ = a;
    }

    #[test]
    fn a_restarted_host_with_a_marked_newest_row_flags_no_key_store() {
        let r = rig("flag");
        r.mem.answer(KeyMode::Absent);
        made(&r);
        let r = restart(r);
        r.mem.answer(KeyMode::Usable);
        assert!(r.mem.calls().len() == 1, "only the first host asked");
        assert_eq!(r.t.audit.key_kind(false, true), "none", "before any call, from the newest row's mark");
        assert_eq!(r.t.audit.key_kind(false, false), "keychain", "with nothing against it the route is the key's");
    }

    #[test]
    fn after_a_keyed_row_absent_refuses_like_locked_and_never_writes_a_marked_row() {
        let r = rig("downgrade");
        let a = r.t.item_create(&ItemCreate { repo: Some(repo(&r, "r")), ..new_item("A") }, &by(&r)).unwrap();
        let r = restart(r);
        r.mem.answer(KeyMode::Absent);
        let e = move_to(&r, &a, ItemTarget::Doing).unwrap_err();
        assert_eq!((e.code, e.message), (ErrorCode::Forbidden, Refusal::Gone.text()));
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: true, reason: Some("r".into()) }, &by(&r)).unwrap();
        let last = rows(&r).last().unwrap().clone();
        assert_eq!((last.kind.as_str(), last.keyed, last.key_id.clone()), ("item.blocked", false, None), "a stop is unchained and not marked");
        assert!(!rows(&r).iter().any(|x| x.key_id.as_deref() == Some("none")));
        let v = verdict(&r);
        assert_eq!(v.status, AuditStatus::CannotVerify);
        assert!(why(&v).iter().any(|x| x.2 == "key_unavailable") && !why(&v).iter().any(|x| x.2 == "no_key_store"), "absent after keyed rows is key_unavailable, never no_key_store: {:?}", why(&v));
        r.mem.answer(KeyMode::Usable);
        r.t.audit_retry_for_tests();
        assert_eq!(verdict(&r).status, AuditStatus::CannotVerify, "the unchained stop at the tail has no keyed row after it yet");
        let b = r.t.store.item_get(&a.id).unwrap().unwrap();
        move_to(&r, &b, ItemTarget::Doing).unwrap();
        assert_eq!(verdict(&r).status, AuditStatus::Ok, "the key came back: every keyed row checks, and the keyed row covers the unchained one");
    }

    // ---- AC13 ----

    #[test]
    fn a_lost_key_renews_and_the_earlier_rows_cannot_be_verified() {
        let r = rig("lost");
        let a = made(&r);
        let a = move_to(&r, &a, ItemTarget::Doing).unwrap();
        let old = rows(&r).last().unwrap().key_id.clone().unwrap();
        r.mem.remove(&au::chain_key_name(&r.d.0));
        let r = restart(r);
        let a = move_to(&r, &a, ItemTarget::Review).unwrap();
        move_to(&r, &a, ItemTarget::Doing).unwrap();
        let all = rows(&r);
        let renewed = all.iter().find(|x| x.kind == "key.renewed").expect("a keyed renewal row");
        assert!(renewed.keyed && renewed.outcome.as_deref() == Some(old.as_str()) && renewed.key_id.as_deref() != Some(old.as_str()));
        let v = verdict(&r);
        assert_eq!((v.status, v.first_bad), (AuditStatus::CannotVerify, None));
        assert_eq!(why(&v), [(1, 3, "key_lost")], "the earlier rows, by number; the rest checks");
    }

    #[test]
    fn the_first_key_writes_key_created_and_a_key_without_keyed_rows_writes_audit_restarted() {
        let r = rig("restarted");
        made(&r);
        assert_eq!(kinds(&r), ["key.created", "item.created"]);
        assert_eq!(rows(&r)[0].to_state.as_deref(), Some("keychain"));
        sql(&r).execute("DELETE FROM audit_log", []).unwrap();
        let r = restart(r);
        made(&r);
        assert_eq!(kinds(&r)[0], "audit.restarted", "the key is there and no keyed row: the table was emptied or replaced");
        assert!(why(&verdict(&r)).contains(&(1, 1, "restarted")));
    }

    #[test]
    fn a_renewal_into_another_route_is_refused() {
        let r = rig("route");
        let a = made(&r);
        sql(&r).execute("UPDATE audit_log SET to_state = 'other' WHERE kind = 'key.created'", []).unwrap();
        r.mem.remove(&au::chain_key_name(&r.d.0));
        let r = restart(r);
        let e = move_to(&r, &a, ItemTarget::Doing).unwrap_err();
        assert_eq!((e.code, e.message), (ErrorCode::Forbidden, Refusal::MacRecord.text()));
        assert!(!kinds(&r).contains(&"key.renewed".to_string()));
    }

    // ---- AC14 to AC18 ----

    #[test]
    fn a_clean_chain_is_ok() {
        let r = rig("clean");
        let want = run_all(&r);
        let v = verdict(&r);
        assert_eq!((v.status, v.rows, v.unchained), (AuditStatus::Ok, want.len() as u64 + 1, 0), "the audit's own row is counted");
    }

    #[test]
    fn a_store_from_before_step_29_verifies_ok_with_0_rows() {
        let d = fresh("old");
        {
            let s = Store::open_steps(&d.0, &crate::host::store::migrations()[..28]).unwrap();
            s.task_create(&NewTask { title: "old".into(), prompt: "p".into(), cwd: "/".into(), repo: None, legacy: None, grant: None }, &crate::host::store::Decider::desktop()).unwrap();
        }
        let r = open(&d, MemKeys::new());
        let v = verdict(&r);
        assert_eq!((v.status, v.rows), (AuditStatus::Ok, 0));
        assert!(r.mem.calls().is_empty());
    }

    const FIELDS: [&str; 24] = ["id", "at", "host_uid", "kind", "actor", "decider_id", "target_kind", "target_id", "item_id", "task_id", "execution_id", "from_state", "to_state", "rev_before", "rev_after", "outcome", "keyed", "key_id", "cp_first", "cp_last", "cp_count", "cp_link", "prev", "link"];

    #[test]
    fn editing_any_field_of_any_row_is_broken_there() {
        let r = rig("edit-any");
        let a = made(&r);
        let a = move_to(&r, &a, ItemTarget::Doing).unwrap();
        move_to(&r, &a, ItemTarget::Review).unwrap();
        let n = rows(&r).len() as i64;
        let c = sql(&r);
        for num in 1..=n {
            for f in FIELDS {
                let old: Sql = c.query_row(&format!("SELECT {f} FROM audit_log WHERE num = ?1"), [num], |x| x.get(0)).unwrap();
                let alt = match (&old, f) {
                    (Sql::Integer(i), "keyed") => Sql::Integer(1 - i),
                    (Sql::Integer(i), _) => Sql::Integer(i + 1),
                    (Sql::Text(t), _) => Sql::Text(format!("{t}x")),
                    (Sql::Null, "rev_before" | "rev_after" | "cp_first" | "cp_last" | "cp_count") => Sql::Integer(7),
                    (_, _) => Sql::Text("x".into()),
                };
                c.execute(&format!("UPDATE audit_log SET {f} = ?1 WHERE num = ?2"), rusqlite::params![alt, num]).unwrap();
                let v = verdict(&r);
                assert_eq!((v.status, v.first_bad), (AuditStatus::Broken, Some(num as u64)), "row {num}, field {f}: {v:?}");
                c.execute(&format!("UPDATE audit_log SET {f} = ?1 WHERE num = ?2"), rusqlite::params![old, num]).unwrap();
            }
        }
        assert_eq!(verdict(&r).status, AuditStatus::Ok, "every edit was put back");
        // the number itself: a row moved above the others is a gap at its new number
        c.execute("UPDATE audit_log SET num = 9 WHERE num = ?1", [n]).unwrap();
        let v = verdict(&r);
        assert_eq!((v.status, v.first_bad, v.why), (AuditStatus::Broken, Some(9), Some("gap")));
    }

    fn five(r: &Rig) {
        let a = made(r);
        let a = move_to(r, &a, ItemTarget::Doing).unwrap();
        let a = move_to(r, &a, ItemTarget::Review).unwrap();
        move_to(r, &a, ItemTarget::Doing).unwrap();
    }

    #[test]
    fn a_missing_middle_row_is_broken() {
        let r = rig("gap");
        five(&r);
        sql(&r).execute("DELETE FROM audit_log WHERE num = 3", []).unwrap();
        let v = verdict(&r);
        assert_eq!((v.status, v.first_bad, v.why), (AuditStatus::Broken, Some(4), Some("gap")), "at the row after the gap");
    }

    #[test]
    fn a_missing_first_row_without_checkpoint_is_broken() {
        let r = rig("first");
        five(&r);
        sql(&r).execute("DELETE FROM audit_log WHERE num = 1", []).unwrap();
        let v = verdict(&r);
        assert_eq!((v.status, v.first_bad, v.why), (AuditStatus::Broken, Some(2), Some("start")));
    }

    #[test]
    fn two_swapped_rows_are_broken() {
        let r = rig("swap");
        five(&r);
        sql(&r).execute_batch("UPDATE audit_log SET num = -1 WHERE num = 3; UPDATE audit_log SET num = 3 WHERE num = 4; UPDATE audit_log SET num = 4 WHERE num = -1;").unwrap();
        assert_eq!(verdict(&r).status, AuditStatus::Broken);
    }

    #[test]
    fn a_row_made_without_the_key_is_broken() {
        let r = rig("nokey");
        five(&r);
        let last = rows(&r).last().unwrap().clone();
        insert_forged(&r, au::Row { num: last.num + 1, id: "au-forged00001".into(), prev: last.link.clone(), keyed: false, key_id: None, kind: "item.moved".into(), ..last });
        let v = verdict(&r);
        assert_eq!((v.status, v.first_bad, v.why), (AuditStatus::Broken, Some(6), Some("unchained_kind")));
    }

    #[test]
    fn a_marked_row_after_a_keyed_row_is_key_store_dropped() {
        let r = rig("dropped");
        five(&r);
        let last = rows(&r).last().unwrap().clone();
        insert_forged(&r, au::Row { num: last.num + 1, id: "au-forged00002".into(), prev: last.link.clone(), keyed: false, key_id: Some("none".into()), kind: "item.cancelled".into(), ..last });
        assert_eq!(verdict(&r).why, Some("key_store_dropped"));
    }

    #[test]
    fn two_breaks_report_the_lowest_row() {
        let r = rig("two");
        five(&r);
        let c = sql(&r);
        c.execute("UPDATE audit_log SET actor = 'x' WHERE num = 5", []).unwrap();
        c.execute("UPDATE audit_log SET actor = 'y' WHERE num = 3", []).unwrap();
        assert_eq!(verdict(&r).first_bad, Some(3));
    }

    #[test]
    fn a_cut_tail_and_a_restored_store_are_broken_while_the_log_holds_the_head() {
        let r = rig("tail");
        five(&r);
        sql(&r).execute("DELETE FROM audit_log WHERE num >= 4", []).unwrap();
        let v = verdict(&r);
        assert_eq!((v.status, v.first_bad, v.why), (AuditStatus::Broken, Some(5), Some("tail_missing")));
        // the store taken back to an older state and written to again: a head of the log names another link
        let r = restart(r);
        let a = r.t.store.item_list(None, None, 10, None).unwrap().remove(0);
        move_to(&r, &a, ItemTarget::Review).unwrap();
        let v = verdict(&r);
        assert_eq!((v.status, v.first_bad, v.why), (AuditStatus::Broken, Some(4), Some("fork")));
    }

    #[test]
    fn after_30_days_the_cut_is_not_seen() {
        let r = rig("tail-old");
        five(&r);
        sql(&r).execute("DELETE FROM audit_log WHERE num >= 4", []).unwrap();
        assert_eq!(verdict(&r).status, AuditStatus::Broken);
        // the line is gone with its file (the log keeps 30 days)
        let _ = std::fs::remove_dir_all(r.d.0.join("events"));
        let v = verdict(&r);
        assert_eq!((v.status, v.rows), (AuditStatus::Ok, 3), "the chain alone cannot see a cut-off end");
    }

    #[test]
    fn an_unusable_key_gives_cannot_verify() {
        let r = rig("unusable");
        five(&r);
        let r = restart(r);
        r.mem.answer(KeyMode::Locked);
        let v = verdict(&r);
        assert_eq!((v.status, v.first_bad), (AuditStatus::CannotVerify, None));
        assert_eq!(why(&v), [(1, 5, "key_unavailable")]);
    }

    #[test]
    fn no_rows_is_ok_without_a_key_call_unless_the_log_holds_a_head() {
        let r = rig("no-rows");
        assert_eq!(verdict(&r).status, AuditStatus::Ok);
        assert!(r.mem.calls().is_empty());
        r.t.log.append(None, "audit.head", json!({ "n": 3, "link": "x" })).unwrap();
        let v = verdict(&r);
        assert_eq!((v.status, v.why), (AuditStatus::Broken, Some("tail_missing")));
    }

    // ---- AC20, AC21, AC21b ----

    fn at_secs(r: &Row) -> i64 {
        chrono::DateTime::parse_from_rfc3339(&r.at).unwrap().timestamp()
    }

    fn at_time(secs: i64) -> SystemTime {
        SystemTime::UNIX_EPOCH + Duration::from_secs(secs as u64)
    }

    /// A prune whose cutoff falls between two batches of rows made two seconds apart: `now` is a year after the cutoff.
    fn between(old: &[Row], young: &Row) -> SystemTime {
        let t = at_secs(old.last().unwrap()) + 1;
        assert!(t <= at_secs(young), "the two batches are on both sides of the cutoff");
        at_time(t + 365 * 86_400)
    }

    fn two_batches(r: &Rig) -> (Vec<Row>, Vec<Row>) {
        let a = made(r);
        let a = move_to(r, &a, ItemTarget::Doing).unwrap();
        let first = rows(r);
        std::thread::sleep(Duration::from_millis(2100));
        let a = move_to(r, &a, ItemTarget::Review).unwrap();
        move_to(r, &a, ItemTarget::Doing).unwrap();
        let all = rows(r);
        let young = all[first.len()..].to_vec();
        (first, young)
    }

    #[test]
    fn a_year_old_prefix_becomes_one_checkpoint_and_verify_is_ok() {
        let r = rig("prune");
        let (old, young) = two_batches(&r);
        let now = between(&old, &young[0]);
        let done = r.t.audit_prune(now).unwrap();
        assert_eq!(done, Some(Pruned::Removed(1, old.len() as i64)));
        let all = rows(&r);
        assert_eq!(all.len(), young.len() + 1, "the young rows stay and one checkpoint is added");
        assert_eq!(all[..young.len()], young[..], "the younger rows are untouched");
        let cp = all.last().unwrap();
        assert_eq!((cp.kind.as_str(), cp.keyed, cp.cp_first, cp.cp_last, cp.cp_count, cp.outcome.clone()), ("audit.checkpoint", true, Some(1), Some(old.len() as i64), Some(old.len() as i64), None));
        assert_eq!(cp.cp_link.as_deref(), Some(old.last().unwrap().link.as_str()));
        let v = verdict(&r);
        assert_eq!((v.status, v.rows), (AuditStatus::Ok, all.len() as u64), "verify starts at the checkpoint");
        // the newest row is never removed, however old
        let far = SystemTime::now() + Duration::from_secs(1000 * 86_400);
        let again = r.t.audit_prune(far).unwrap();
        assert!(matches!(again, Some(Pruned::Removed(..))));
        assert!(rows(&r).len() >= 2, "the newest row stays");
        assert_eq!(verdict(&r).status, AuditStatus::Ok);
    }

    #[test]
    fn an_edited_checkpoint_is_broken() {
        let r = rig("cp-edit");
        let (old, young) = two_batches(&r);
        r.t.audit_prune(between(&old, &young[0])).unwrap();
        sql(&r).execute("UPDATE audit_log SET cp_link = 'ff' WHERE kind = 'audit.checkpoint'", []).unwrap();
        assert_eq!(verdict(&r).status, AuditStatus::Broken);
    }

    #[test]
    fn a_prune_over_a_break_or_without_the_key_removes_nothing() {
        let r = rig("prune-refuse");
        let (old, young) = two_batches(&r);
        let now = between(&old, &young[0]);
        sql(&r).execute("UPDATE audit_log SET actor = 'x' WHERE num = 2", []).unwrap();
        let before = rows(&r);
        assert_eq!(r.t.audit_prune(now).unwrap(), Some(Pruned::Refused(2)));
        assert_eq!(rows(&r), before, "nothing was removed");
        let refused: Vec<Value> = events(&r).into_iter().filter(|e| e["type"] == "audit.prune_refused").collect();
        assert_eq!(refused.len(), 1);
        assert_eq!(refused[0]["data"].as_object().unwrap().keys().collect::<Vec<_>>(), ["n"], "the row number only");
        sql(&r).execute("UPDATE audit_log SET actor = 'desktop' WHERE num = 2", []).unwrap();
        let before = rows(&r);
        let r = restart(r);
        r.mem.answer(KeyMode::Locked);
        assert!(matches!(r.t.audit_prune(now).unwrap(), Some(Pruned::Refused(_))));
        assert_eq!(rows(&r), before, "no key, no checkpoint, nothing removed");
    }

    #[test]
    fn a_prune_checks_only_the_rows_it_removes() {
        let r = rig("prune-young-break");
        let (old, young) = two_batches(&r);
        let now = between(&old, &young[0]);
        let n = young.last().unwrap().num;
        sql(&r).execute("UPDATE audit_log SET actor = 'x' WHERE num = ?1", [n]).unwrap();
        assert_eq!(r.t.audit_prune(now).unwrap(), Some(Pruned::Removed(1, old.len() as i64)), "a break younger than a year does not stop it");
        // a lost-key segment older than a year is removed under a checkpoint that says it was not verified
        let r = rig("prune-lost");
        let a = made(&r);
        move_to(&r, &a, ItemTarget::Doing).unwrap();
        let old = rows(&r);
        r.mem.remove(&au::chain_key_name(&r.d.0));
        let r = restart(r);
        std::thread::sleep(Duration::from_millis(2100));
        let b = r.t.store.item_get(&a.id).unwrap().unwrap();
        move_to(&r, &b, ItemTarget::Review).unwrap();
        let all = rows(&r);
        assert_eq!(all[old.len()].kind, "key.renewed");
        let done = r.t.audit_prune(between(&old, &all[old.len()])).unwrap();
        assert_eq!(done, Some(Pruned::Removed(1, old.len() as i64)));
        let cp = rows(&r).into_iter().find(|x| x.kind == "audit.checkpoint").unwrap();
        assert_eq!(cp.outcome.as_deref(), Some("unverified"));
        assert_eq!(verdict(&r).status, AuditStatus::Ok, "the checkpoint anchors the rest");
    }

    // ---- renewal ----

    #[test]
    fn a_renewal_writes_key_renewed_first_and_the_unvouched_row_after_it_under_the_new_key() {
        let (r, a) = locked("renew-order");
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: true, reason: Some("r".into()) }, &by(&r)).unwrap();
        // another process: it did not write that unchained row, and the key is gone
        let r = restart(r);
        r.mem.answer(KeyMode::Usable);
        r.mem.remove(&au::chain_key_name(&r.d.0));
        move_to(&r, &a, ItemTarget::Review).unwrap();
        let all = rows(&r);
        let tail: Vec<&str> = all.iter().rev().take(3).rev().map(|x| x.kind.as_str()).collect();
        assert_eq!(tail, ["key.renewed", "audit.unvouched", "item.moved"], "the renewal opens the new segment, then the mark");
        let n = all.len();
        assert_eq!(all[n - 3].key_id, all[n - 2].key_id, "the mark is under the new key");
        assert_ne!(all[n - 4].key_id, all[n - 3].key_id, "and the row before the renewal is under the old one");
        let v = verdict(&r);
        assert_eq!(v.status, AuditStatus::CannotVerify, "not broken: {:?} {:?}", v.first_bad, v.why);
        assert!(why(&v).contains(&(n as u64 - 3, n as u64 - 3, "unvouched")) || why(&v).iter().any(|x| x.2 == "unvouched"), "{:?}", why(&v));
        assert!(why(&v).iter().any(|x| x.2 == "key_lost"), "{:?}", why(&v));
    }

    #[test]
    fn a_forged_key_id_on_keyed_rows_is_broken_and_no_renewal_is_written_from_a_readable_key() {
        let r = rig("forged-key-id");
        let a = made(&r);
        let a = move_to(&r, &a, ItemTarget::Doing).unwrap();
        assert_eq!(verdict(&r).status, AuditStatus::Ok);
        // a writer of the table with no key: the key ids change, the links are untouched
        sql(&r).execute("UPDATE audit_log SET key_id = 'ffffffffffffffff' WHERE keyed = 1", []).unwrap();
        let v = verdict(&r);
        assert_eq!((v.status, v.first_bad, v.why), (AuditStatus::Broken, Some(1), Some("key_id")), "not cannot_verify: {v:?}");
        // after a restart the key is read again: it is Usable, and no decision signs a renewal from it
        let r = restart(r);
        let v = verdict(&r);
        assert_eq!((v.status, v.why), (AuditStatus::Broken, Some("key_id")));
        move_to(&r, &a, ItemTarget::Review).unwrap();
        assert!(!kinds(&r).iter().any(|k| k == "key.renewed" || k == "audit.restarted"), "{:?}", kinds(&r));
        assert_eq!(verdict(&r).status, AuditStatus::Broken, "and the forgery is still reported");
    }

    #[test]
    fn a_readable_key_that_is_not_the_newest_rows_key_is_never_renewed_from() {
        // a renewal whose key was never saved (its row was committed first), then the owner's Keychain brings back the older key
        let r = rig("restored-key");
        let a = made(&r);
        let name = au::chain_key_name(&r.d.0);
        let older = r.mem.value(&name).unwrap();
        r.mem.remove(&name);
        let r = restart(r);
        r.mem.fail_sets(true);
        move_to(&r, &a, ItemTarget::Doing).unwrap_err();
        r.mem.fail_sets(false);
        r.mem.put(&name, &older);
        let r = restart(r);
        let n = rows(&r).len();
        move_to(&r, &a, ItemTarget::Doing).unwrap();
        let all = rows(&r);
        assert_eq!(all.len(), n + 1, "one row: the decision's own, no renewal and no restart row");
        assert!(all.last().unwrap().keyed);
        let v = verdict(&r);
        assert_eq!((v.status, v.why), (AuditStatus::Broken, Some("key_id")), "reported, never swapped silently: {v:?}");
    }

    #[test]
    fn a_renewal_whose_key_could_not_be_saved_signs_nothing_and_the_next_renewal_names_the_orphan() {
        let r = rig("orphan");
        let a = made(&r);
        let name = au::chain_key_name(&r.d.0);
        r.mem.remove(&name);
        let r = restart(r);
        r.mem.fail_sets(true);
        // the renewal row is committed first, the save fails: the decision is refused and the key is not kept
        let e = move_to(&r, &a, ItemTarget::Doing).unwrap_err();
        assert_eq!((e.code, e.message.as_str()), (ErrorCode::Forbidden, Refusal::Locked.text().as_str()));
        assert_eq!(kinds(&r), ["key.created", "item.created", "key.renewed"]);
        let orphan = rows(&r)[2].key_id.clone().unwrap();
        // a stop is written unchained, and no further call is made
        let calls = r.mem.calls().len();
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: true, reason: Some("r".into()) }, &by(&r)).unwrap();
        assert!(!rows(&r).last().unwrap().keyed);
        move_to(&r, &a, ItemTarget::Doing).unwrap_err();
        assert_eq!(r.mem.calls().len(), calls, "the mark stands");
        // a prune during the failure does not key a checkpoint with the unsaved key
        let before = rows(&r);
        assert!(matches!(r.t.audit_prune(SystemTime::now() + Duration::from_secs(800 * 86_400)).unwrap(), Some(Pruned::Refused(_))));
        assert_eq!(rows(&r), before);
        assert_eq!(rows(&r).iter().filter(|x| x.keyed && x.key_id.as_deref() == Some(orphan.as_str())).count(), 1, "only the renewal row itself is under the unsaved key");
        assert!(r.mem.value(&name).is_none());
        // the store saves again and "Thử lại" is pressed: one renewal, naming the orphan
        r.mem.fail_sets(false);
        r.t.audit_retry_for_tests();
        move_to(&r, &a, ItemTarget::Doing).unwrap();
        let all = rows(&r);
        let second = all.iter().filter(|x| x.kind == "key.renewed").nth(1).expect("a second renewal");
        assert_eq!(second.outcome.as_deref(), Some(orphan.as_str()), "it names the orphan segment");
        assert!(r.mem.value(&name).is_some(), "and this time the key is saved");
        let v = verdict(&r);
        assert_eq!((v.status, v.first_bad), (AuditStatus::CannotVerify, None), "{v:?}");
        assert!(why(&v).iter().all(|x| x.2 == "key_lost" || x.2 == "unchained_tail" || x.2 == "unvouched"), "{:?}", why(&v));
        // a restart reads the saved key and renews nothing more
        let r = restart(r);
        let b = r.t.store.item_get(&a.id).unwrap().unwrap();
        move_to(&r, &b, ItemTarget::Review).unwrap();
        assert_eq!(kinds(&r).iter().filter(|k| *k == "key.renewed").count(), 2);
    }

    #[test]
    fn verify_calls_a_key_lost_only_after_two_reads() {
        let r = rig("two-reads");
        made(&r);
        r.mem.remove(&au::chain_key_name(&r.d.0));
        let r = restart(r);
        let n = r.mem.calls().len();
        let v = verdict(&r);
        assert_eq!((v.status, why(&v)), (AuditStatus::CannotVerify, vec![(1, 2, "key_lost")]));
        assert_eq!(r.mem.calls().len(), n + 2, "two reads");
    }

    #[test]
    fn a_damaged_key_item_is_refused_with_its_own_text_and_asked_again_only_after_retry() {
        let r = rig("damaged");
        let a = made(&r);
        let name = au::chain_key_name(&r.d.0);
        r.mem.put(&name, "not hex at all");
        let r = restart(r);
        let n = r.mem.calls().len();
        let e = move_to(&r, &a, ItemTarget::Doing).unwrap_err();
        assert_eq!((e.code, e.message.as_str()), (ErrorCode::Forbidden, Refusal::Damaged.text().as_str()));
        assert_ne!(e.message, Refusal::Locked.text());
        let e = move_to(&r, &a, ItemTarget::Doing).unwrap_err();
        assert_eq!(e.message, Refusal::Damaged.text(), "the mark keeps the cause");
        assert_eq!(r.mem.calls().len(), n + 1, "one read, then none");
        // a stop is written unchained
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: true, reason: Some("r".into()) }, &by(&r)).unwrap();
        assert!(!rows(&r).last().unwrap().keyed);
        let v = verdict(&r);
        assert_eq!(v.status, AuditStatus::CannotVerify, "a damaged key cannot verify: {v:?}");
        assert_eq!(r.mem.calls().len(), n + 1, "verify makes no call either, the mark stands");
        crate::keychain::bump_retry_epoch();
        r.mem.put(&name, &"11".repeat(32));
        let _ = move_to(&r, &a, ItemTarget::Doing);
        assert_eq!(r.mem.calls().len(), n + 2);
    }

    #[test]
    fn the_real_retry_voids_the_mark_of_this_thread() {
        let (r, a) = locked("real-retry");
        move_to(&r, &a, ItemTarget::Review).unwrap_err();
        let n = r.mem.calls().len();
        r.mem.answer(KeyMode::Usable);
        move_to(&r, &a, ItemTarget::Review).unwrap_err();
        assert_eq!(r.mem.calls().len(), n, "the mark stands");
        crate::keychain::retry();
        move_to(&r, &a, ItemTarget::Review).unwrap();
        assert_eq!(r.mem.calls().len(), n + 1, "after the real retry the key store is asked again");
    }

    // ---- macOS: the real route over the stand-in (AC9, AC10, AC11b, AC12 c, AC12l, AC12m) ----

    #[cfg(target_os = "macos")]
    fn fake_host(name: &str) -> (Rig, Arc<crate::keychain::FakeKeys>) {
        let r = rig(name);
        let fk = crate::keychain::FakeKeys::new(name);
        r.t.audit_source_for_tests(KeySource::Fake(fk.clone()));
        (r, fk)
    }

    #[cfg(target_os = "macos")]
    fn restart_fake(r: Rig, fk: &Arc<crate::keychain::FakeKeys>) -> Rig {
        let r = restart(r);
        r.t.audit_source_for_tests(KeySource::Fake(fk.clone()));
        r
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_first_audited_write_makes_saves_and_reads_back_a_key() {
        let d = fresh("ac10");
        let r = open(&d, MemKeys::new());
        test_desktop(&d.0);
        r.t.audit_source_for_tests(KeySource::Keychain);
        assert_eq!(verdict(&r).rows, 0);
        assert!(crate::keychain::fake_records_for(&d.0).is_empty(), "an empty host and a verify of it make no call");
        made(&r);
        let calls = crate::keychain::fake_records_for(&d.0);
        let ops: Vec<&str> = calls.iter().map(|c| c.0.as_str()).collect();
        assert_eq!(ops, ["find-generic-password", "add-generic-password", "find-generic-password"], "a read, a write, a read-back");
        let name = au::chain_key_name(&d.0);
        for (_, service, account) in &calls {
            assert_eq!(service, crate::keychain::STORE_SERVICE, "ikeTerm's own service");
            assert_eq!(*account, crate::keychain::store_account(&d.0, &name), "its own account");
            assert!(!service.starts_with("Claude Code-credentials"));
        }
        assert!(!d.0.join(crate::keychain::FILE).exists(), "never secrets.json");
        for i in 0..100 {
            r.t.item_create(&new_item(&format!("b{i}")), &by(&r)).unwrap();
        }
        assert_eq!(crate::keychain::fake_records_for(&d.0).len(), 3, "a burst of 100 asks for nothing more");
        assert_eq!(verdict(&r).status, AuditStatus::Ok);
        assert_eq!(kinds(&r)[0], "key.created");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn after_unavailable_no_call_until_retry_on_the_macos_route() {
        let (r, fk) = fake_host("m-retry");
        let a = made(&r);
        let r = restart_fake(r, &fk);
        fk.locked();
        let base = fk.calls();
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: true, reason: Some("r".into()) }, &by(&r)).unwrap();
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: false, reason: None }, &by(&r)).unwrap();
        assert_eq!(move_to(&r, &a, ItemTarget::Doing).unwrap_err().message, Refusal::Locked.text());
        assert_eq!(fk.calls(), base + 1, "one call, then none");
        fk.normal();
        assert_eq!(move_to(&r, &a, ItemTarget::Doing).unwrap_err().message, Refusal::Locked.text(), "the mark stands");
        assert_eq!(fk.calls(), base + 1);
        fk.retry();
        move_to(&r, &a, ItemTarget::Doing).unwrap();
        assert_eq!(fk.calls(), base + 2);
        assert_eq!(verdict(&r).status, AuditStatus::Ok, "the keyed row after the stops vouches for them: this process wrote them");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn only_a_missing_login_keychain_is_absent_for_the_chain_key() {
        // no login keychain and an empty table: no call at all, and a marked row
        let (r, fk) = fake_host("m-12m-none");
        fk.login(false);
        made(&r);
        assert_eq!(fk.calls(), 0);
        let all = rows(&r);
        assert_eq!((all.len(), all[0].keyed, all[0].key_id.as_deref()), (1, false, Some("none")));
        // locked (36), exit 37 and a store that does not answer within the bound: refused, nothing written
        for (what, set) in [("locked", (|f: &crate::keychain::FakeKeys| f.locked()) as fn(&crate::keychain::FakeKeys)), ("exit 37", |f| f.exit_37()), ("no answer", |f| f.hang())] {
            let (r, fk) = fake_host(&format!("m-12m-{}", what.replace(' ', "")));
            set(&fk);
            let e = r.t.item_create(&new_item("x"), &by(&r)).unwrap_err();
            assert_eq!((e.code, e.message.as_str()), (ErrorCode::Forbidden, Refusal::Locked.text().as_str()), "{what}");
            assert!(rows(&r).is_empty(), "{what}: nothing was recorded unchained");
            assert_eq!(fk.calls(), 1, "{what}: one call, then the mark");
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_planted_file_entry_or_the_file_switch_never_becomes_the_chain_key() {
        let (r, fk) = fake_host("m-11b");
        let dir = r.d.0.clone();
        let name = au::chain_key_name(&dir);
        let planted = "ab".repeat(32);
        let file = dir.join(crate::keychain::FILE);
        std::fs::write(&file, serde_json::to_vec(&json!({ name.clone(): planted, "linear:api": "L" })).unwrap()).unwrap();
        fk.migrate(&dir);
        assert_eq!(fk.token(&dir, "linear:api").as_deref(), Some("L"), "the move ran and took the token");
        assert!(fk.kept(&dir, &name).is_none(), "the reserved entry was not moved into the key store");
        let after: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(after[&name], planted, "and it was not taken out of the file");
        made(&r);
        let key = fk.kept(&dir, &name).expect("a key of its own was made");
        assert_ne!(key, planted, "the planted value is not the key");
        let planted_id = au::ChainKey::from_hex(&planted).unwrap().id().to_string();
        assert!(rows(&r).iter().filter(|x| x.keyed).all(|x| x.key_id.as_deref() != Some(planted_id.as_str())));
        assert_eq!(verdict(&r).status, AuditStatus::Ok);
        let after: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(after[&name], planted, "the file entry is as it was");
        // the file switch on a fresh host: no call, the decision passes, its row is unchained and marked
        let (r, fk) = fake_host("m-11b-switch");
        std::fs::write(r.d.0.join(crate::keychain::FILE_MODE), b"file\n").unwrap();
        made(&r);
        assert_eq!(fk.calls(), 0);
        let all = rows(&r);
        assert_eq!((all.len(), all[0].keyed, all[0].key_id.as_deref()), (1, false, Some("none")));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn with_the_switch_on_verify_ignores_it_and_a_missing_keychain_after_keyed_rows_refuses_like_locked() {
        let (r, fk) = fake_host("m-12l");
        let a = made(&r);
        let r = restart_fake(r, &fk);
        std::fs::write(r.d.0.join(crate::keychain::FILE_MODE), b"file\n").unwrap();
        // the switch is ignored once a keyed row exists: the key is read, the decision is keyed
        let a = move_to(&r, &a, ItemTarget::Doing).unwrap();
        assert!(rows(&r).last().unwrap().keyed);
        assert_eq!(verdict(&r).status, AuditStatus::Ok, "verify checks every HMAC with the switch on");
        let n = rows(&r).last().unwrap().num;
        sql(&r).execute("UPDATE audit_log SET actor = 'x' WHERE num = ?1", [n]).unwrap();
        let v = verdict(&r);
        assert_eq!((v.status, v.first_bad, v.why), (AuditStatus::Broken, Some(n as u64), Some("link")));
        sql(&r).execute("UPDATE audit_log SET actor = 'desktop' WHERE num = ?1", [n]).unwrap();
        // the login keychain gone, the switch on: refused with the fixed text, a stop unchained and never marked
        let r = restart_fake(r, &fk);
        fk.login(false);
        let e = move_to(&r, &a, ItemTarget::Review).unwrap_err();
        assert_eq!((e.code, e.message.as_str()), (ErrorCode::Forbidden, Refusal::Gone.text().as_str()));
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: true, reason: Some("r".into()) }, &by(&r)).unwrap();
        let last = rows(&r).last().unwrap().clone();
        assert_eq!((last.keyed, last.key_id.clone()), (false, None));
        assert!(!rows(&r).iter().any(|x| x.key_id.as_deref() == Some("none")));
        let v = verdict(&r);
        assert_eq!(v.status, AuditStatus::CannotVerify);
        assert!(why(&v).iter().any(|x| x.2 == "key_unavailable") && !why(&v).iter().any(|x| x.2 == "no_key_store"), "{:?}", why(&v));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_non_hex_item_on_the_macos_route_is_damaged_with_its_text_and_asked_once() {
        let (r, fk) = fake_host("m-damaged");
        let a = made(&r);
        let dir = r.d.0.clone();
        let name = au::chain_key_name(&dir);
        let r = restart_fake(r, &fk);
        fk.put_raw(&dir, &name, "zz");
        let n = fk.calls();
        for _ in 0..3 {
            let e = move_to(&r, &a, ItemTarget::Doing).unwrap_err();
            assert_eq!((e.code, e.message.as_str()), (ErrorCode::Forbidden, Refusal::Damaged.text().as_str()));
        }
        assert_eq!(fk.calls(), n + 1, "one call, then the mark");
        r.t.item_block(&ItemBlock { id: a.id.clone(), blocked: true, reason: Some("r".into()) }, &by(&r)).unwrap();
        assert!(!rows(&r).last().unwrap().keyed, "a stop is written unchained");
        let v = verdict(&r);
        assert_eq!(v.status, AuditStatus::CannotVerify);
        assert_eq!(fk.calls(), n + 1, "verify asks no more either");
        // a verify first, on a host that has not asked yet, marks it too
        let r = restart_fake(r, &fk);
        let n = fk.calls();
        assert_eq!(verdict(&r).status, AuditStatus::CannotVerify);
        assert_eq!(move_to(&r, &a, ItemTarget::Doing).unwrap_err().message, Refusal::Damaged.text());
        assert_eq!(fk.calls(), n + 1);
    }
}
