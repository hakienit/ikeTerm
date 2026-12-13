//! A task's pull request (IKE-199): what the task's folder would put in one, read on the host that ran it, from the Desktop only. Made
//! through the host's one hardened push (IKE-273), the same as a workflow's push gate.

use super::{err, from_store, Tasks};
use serde_json::json;
use crate::git::review;
use crate::host::store::clean_url;
use crate::host_proto::*;

impl Tasks {
    pub fn review_read(&self, a: &ReviewRead, client: &str) -> Result<ReviewOk, ErrorBody> {
        self.desktop_only(client)?;
        let task = self.task(&a.task)?;
        review::read(self.store.dir(), &task.cwd, a.base.as_deref()).map_err(|e| err(ErrorCode::InvalidArgs, e))
    }

    pub fn review_diff(&self, a: &ReviewDiff, client: &str) -> Result<ReviewDiffOk, ErrorBody> {
        self.desktop_only(client)?;
        let task = self.task(&a.task)?;
        review::file_diff(self.store.dir(), &task.cwd, &a.base, &a.file).map(|diff| ReviewDiffOk { diff }).map_err(|e| err(ErrorCode::InvalidArgs, e))
    }

    /// Makes the pull request the user confirmed. Never while work goes on in the folder. The log has the task, the branch, the link and who
    /// asked, not the text.
    pub fn review_pr_create(&self, a: &ReviewPrCreate, client: &str) -> Result<ReviewPrOk, ErrorBody> {
        self.desktop_only(client)?;
        let task = self.task(&a.task)?;
        let top = review::top(self.store.dir(), &task.cwd).map_err(|e| err(ErrorCode::InvalidArgs, e))?;
        if let Some(at) = self.folder_busy(&task.cwd, Some(&top), None)? {
            return Err(err(
                ErrorCode::InvalidArgs,
                crate::lang::tr(format!("Thư mục còn việc đang chạy ({at}); chờ xong rồi tạo PR"), format!("Work is still going on in the folder ({at}); create the PR when it ends")),
            ));
        }
        let ask = review::PrAsk {
            stamp: &a.stamp,
            head: a.head.as_deref().filter(|h| !h.is_empty()),
            base: &a.base,
            branch: a.branch.as_deref(),
            title: &a.title,
            body: &a.body,
            committed: None,
            pushed: None,
            // the address the review showed: none (an older Desktop) is refused
            remote: a.remote.as_deref(),
        };
        let done = review::create_pr(self.store.dir(), &task.cwd, &ask).map_err(|f| err(ErrorCode::InvalidArgs, f.message))?;
        Ok(self.pr_made(&task, client, done))
    }

    /// What follows a pull request that was made (a function of its own: a test calls it with a built result, no forge). The forge's address is
    /// cleaned (`clean_url`, as a source link is) before it goes anywhere: the column of the Lượt giao, the event and the answer. One that cannot
    /// be cleaned is kept nowhere and answered as `""`; the pull request exists at the forge, so the call still succeeds, and a failed write of
    /// the column does not fail it. The notice holds the Lượt giao, never the address.
    fn pr_made(&self, task: &Task, client: &str, done: review::PrDone) -> ReviewPrOk {
        let url = clean_url(&done.url);
        let kept = url.as_deref().is_some_and(|u| matches!(self.store.task_pr_set(&task.id, u), Ok(true)));
        if !kept {
            let _ = self.log.append(None, "review.pr_not_kept", json!({ "task": task.id }));
        }
        let mut data = json!({ "task": task.id, "branch": done.branch, "by": client });
        if let Some(u) = &url {
            data["url"] = json!(u);
        }
        let _ = self.log.append(None, "review.pr_created", data);
        ReviewPrOk { branch: done.branch, url: url.unwrap_or_default() }
    }

    /// The folder where other work goes on, where a push from `cwd` would take it from, or none: a run not ended or a Task running in the
    /// folder, in the repo's top (`top`, or found from `cwd`), or in any folder that shares its git folder (a linked worktree shares the config
    /// and the refs). A folder whose `.git` the host refuses (`repo_dirs` none: a worktree moved by hand, a stale pointer) counts when its
    /// `.git` may be of this repo (`may_belong_to`), so the check does not fail open; one that cannot be of it does not.
    /// `except_run`: that run, its root Task and its Tasks do not count.
    pub(super) fn folder_busy(&self, cwd: &str, top: Option<&str>, except_run: Option<&str>) -> Result<Option<String>, ErrorBody> {
        let dirs = crate::git::hardened::repo_dirs(std::path::Path::new(cwd));
        let top = top.map(str::to_owned).or_else(|| dirs.as_ref().map(|(t, _)| t.to_string_lossy().into_owned()));
        if self.store.busy_in(cwd, except_run).map_err(from_store)? > 0 {
            return Ok(Some(cwd.to_owned()));
        }
        if let Some(t) = top
            && self.store.busy_in(&t, except_run).map_err(from_store)? > 0
        {
            return Ok(Some(t));
        }
        let Some((_, common)) = dirs else { return Ok(None) };
        let others = self.store.busy_cwds(except_run).map_err(from_store)?;
        Ok(others.into_iter().find(|c| match crate::git::hardened::repo_dirs(std::path::Path::new(c)) {
            Some((_, other)) => other == common,
            None => crate::git::hardened::may_belong_to(std::path::Path::new(c), &common),
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::review::PrDone;
    use crate::host::eventlog::EventLog;
    use crate::host::store::{Decider, Store};
    use crate::host::{Host, NoObserver, RING_BYTES};
    use std::path::{Path, PathBuf};
    use std::sync::Arc;

    fn rig(name: &str) -> (Arc<Tasks>, Arc<EventLog>, PathBuf) {
        let d = std::env::temp_dir().join(format!("iketerm-review-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let log = EventLog::open(&d.join("events"), 1).unwrap();
        let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        (t, log, d)
    }

    fn new_task(title: &str) -> NewTask {
        NewTask { title: title.into(), prompt: "p".into(), cwd: "/tmp/r".into(), repo: None, legacy: None, grant: None }
    }

    fn done(url: &str) -> PrDone {
        PrDone { branch: "fix/x".into(), url: url.into(), committed: None, pushed: Some("abc123".into()) }
    }

    /// What the store holds as the pull request address of a Lượt giao.
    fn kept(d: &Path, task: &str) -> Option<String> {
        use rusqlite::OptionalExtension;
        rusqlite::Connection::open(d.join("host.db")).unwrap().query_row("SELECT pr_url FROM tasks WHERE id = ?1", [task], |r| r.get::<_, Option<String>>(0)).optional().unwrap().flatten()
    }

    fn logged(log: &EventLog, kind: &str) -> Vec<serde_json::Value> {
        log.tail(0, 2000).into_iter().filter(|x| x["type"] == kind).map(|x| x["data"].clone()).collect()
    }

    /// AC13b: no forge: `pr_made` is what follows a successful `create_pr`, called with a built result.
    #[test]
    fn a_made_pull_request_is_kept_on_the_luot_giao_it_named() {
        let (t, log, d) = rig("kept");
        let root = t.create(&new_task("root")).unwrap();
        let plan = t.store.plan_create(&root.id, None, &[Step::new("a", "t", "p", vec![], false)]).unwrap();
        let step = t.store.task_create_for(&new_task("step"), Some(&PlanLink { plan: plan.id.clone(), step: "a".into() }), None, &Decider::desktop()).unwrap();
        let ok = t.pr_made(&root, "desktop", done("https://h/o/r/pull/1"));
        assert_eq!((ok.branch.as_str(), ok.url.as_str()), ("fix/x", "https://h/o/r/pull/1"));
        assert_eq!(kept(&d, &root.id).as_deref(), Some("https://h/o/r/pull/1"));
        assert_eq!(kept(&d, &step.id), None, "only the Lượt giao it named");
        t.pr_made(&step, "desktop", done("https://h/o/r/pull/2"));
        assert_eq!(kept(&d, &step.id).as_deref(), Some("https://h/o/r/pull/2"), "a step of a Plan too");
        t.pr_made(&root, "desktop", done("https://h/o/r/pull/3"));
        assert_eq!(kept(&d, &root.id).as_deref(), Some("https://h/o/r/pull/3"), "a second success replaces the address");
        // an address that cannot be cleaned: the call succeeds, nothing is stored, the answer and the event have none
        let ok = t.pr_made(&root, "desktop", done("javascript:alert(1)"));
        assert_eq!(ok.url, "");
        assert_eq!(kept(&d, &root.id).as_deref(), Some("https://h/o/r/pull/3"), "what was kept stays");
        // an unknown Lượt giao: nothing is stored, the pull request (made at the forge) still answers
        let ghost = Task { id: "tk-ghost0000".into(), ..root.clone() };
        let ok = t.pr_made(&ghost, "desktop", done("https://h/o/r/pull/4"));
        assert_eq!(ok.url, "https://h/o/r/pull/4");
        assert_eq!(kept(&d, "tk-ghost0000"), None);
        let created = logged(&log, "review.pr_created");
        assert_eq!(created.len(), 5);
        assert_eq!((created[0]["url"].as_str(), created[0]["task"].as_str(), created[0]["by"].as_str()), (Some("https://h/o/r/pull/1"), Some(root.id.as_str()), Some("desktop")));
        assert!(created[3].get("url").is_none(), "no url key for an address that cannot be cleaned: {}", created[3]);
        let not_kept = logged(&log, "review.pr_not_kept");
        assert_eq!(not_kept.len(), 2, "one for the address that did not clean, one for the Lượt giao that is not there");
        assert!(not_kept.iter().all(|n| n.as_object().is_some_and(|o| o.len() == 1 && o.contains_key("task"))), "the Lượt giao and nothing else");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC13c: both places where the host takes a forge's address (`pr_made` and the push gate's `push_done`) clean it, and no byte of the store,
    /// the log or an answer holds the canary. Nothing here prints an address.
    #[test]
    fn a_forge_address_with_secrets_is_kept_cleaned_or_not_at_all_and_the_canary_is_nowhere() {
        let (t, log, d) = rig("canary");
        let root = t.create(&new_task("root")).unwrap();
        let long = format!("https://h/{}CANARY", "a".repeat(600));
        let cases: [(&str, Option<&str>); 5] = [
            ("https://user:CANARY@h/o/r/pull/1?token=CANARY#CANARY", Some("https://h/o/r/pull/1")),
            ("javascript:CANARY", None),
            (&long, None),
            ("https://h/o/r/pull/1 CANARY", None),
            ("https://h?x=a@CANARY", None),
        ];
        for (n, (raw, want)) in cases.iter().enumerate() {
            // "Tạo PR"
            let ok = t.pr_made(&root, "desktop", done(raw));
            assert_eq!(ok.url.as_str(), want.unwrap_or(""), "case {n}: the answer");
            if want.is_some() {
                assert_eq!(kept(&d, &root.id).as_deref(), *want, "case {n}: the column");
            }
            // the push gate
            let gate = t.store.gate_ensure_stage(&root.id, "wr-x", &format!("s{n}"), "Push", Some(&PushGate { branch: "fix/x".into(), pushing: true, ..Default::default() })).unwrap().0;
            t.push_done(&root, &gate, "desktop", None, Ok(done(raw)));
            let now = t.store.gate_get(&gate.id).unwrap().unwrap();
            assert_eq!(now.push.as_ref().and_then(|p| p.url.as_deref()), *want, "case {n}: the gate as stored and as `gate.get` shows it");
            assert!(now.push.as_ref().is_some_and(crate::host::tasks::push::push_done_now), "case {n}: the push is done whether or not its address cleaned");
        }
        // the lines of the log: the address only when cleaned, and the notice without it
        let (created, pushed) = (logged(&log, "review.pr_created"), logged(&log, "push.done"));
        assert_eq!((created.len(), pushed.len()), (5, 5));
        for (n, (_, want)) in cases.iter().enumerate() {
            assert_eq!(created[n]["url"].as_str(), *want, "case {n}: review.pr_created");
            assert_eq!(pushed[n]["url"].as_str(), *want, "case {n}: push.done");
        }
        assert_eq!(logged(&log, "push.url_not_kept").len(), 4);
        // the canary is in no byte of the store or of the log (every `gate.*` line included)
        let mut files: Vec<PathBuf> = ["host.db", "host.db-wal", "host.db-shm"].iter().map(|f| d.join(f)).collect();
        files.extend(std::fs::read_dir(d.join("events")).unwrap().flatten().map(|e| e.path()));
        assert!(files.len() > 3, "the log has a file");
        let mut store_bytes = 0;
        for f in files {
            let name = f.file_name().unwrap_or_default().to_string_lossy().into_owned();
            let bytes = if name == "host.db" { std::fs::read(&f).expect("host.db is read") } else { std::fs::read(&f).unwrap_or_default() };
            if name.starts_with("host.db") {
                store_bytes += bytes.len();
            }
            assert!(!bytes.windows(6).any(|w| w == b"CANARY"), "the canary reached {name}");
        }
        // the store is mostly in its `-wal` until a checkpoint: what the scan looked at is the three files together
        assert!(store_bytes > 4096, "the scan looked at a store with rows in it ({store_bytes} bytes)");
        let _ = std::fs::remove_dir_all(&d);
    }
}
