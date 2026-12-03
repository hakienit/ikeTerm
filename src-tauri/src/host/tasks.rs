//! Tasks and Executions on the host (Phase 1, docs/p1-agent-ops-spec.md sections 4 and 6; Linear IKE-115): the commands, the state rules,
//! the event log entries and the pushes to clients that watch.
//!
//! The database (`store.rs`) is written first, then the event log, then the watchers hear of it. A Task's `observed` is never set by a
//! client: it follows from the Task's `desired` and its latest Execution (`observe`). `execution.start` is W4; the rules it needs
//! (`update_execution`) are here.
use super::eventlog::EventLog;
use super::store::{ExecutionPatch, Store};
use super::time::now_iso;
use super::{valid_id, Host, Observer};
use crate::host_proto::*;
use serde_json::{json, Value};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex, OnceLock, Weak};

pub struct Tasks {
    store: Store,
    log: Arc<EventLog>,
    host: Arc<Host>,
    watchers: Mutex<Vec<Sender<Event>>>,
    /// One `execution.start` at a time, so two for the same Task cannot both pass the "none runs" check.
    starting: Mutex<()>,
}

/// The host's observer: the event log hears every session event as before, and the Tasks hear the two that matter to an Execution,
/// `session.running` and `session.exited`. The Tasks need the host and the host needs this observer, so they are joined after both exist.
pub struct Hooks {
    log: Arc<EventLog>,
    tasks: OnceLock<Weak<Tasks>>,
}

impl Hooks {
    pub fn new(log: Arc<EventLog>) -> Arc<Hooks> {
        Arc::new(Hooks { log, tasks: OnceLock::new() })
    }

    pub fn attach(&self, tasks: &Arc<Tasks>) {
        let _ = self.tasks.set(Arc::downgrade(tasks));
    }
}

impl Observer for Hooks {
    fn lifecycle(&self, session: &str, kind: &str, data: Value) {
        self.log.lifecycle(session, kind, data.clone());
        if let Some(tasks) = self.tasks.get().and_then(Weak::upgrade) {
            match kind {
                "session.running" => tasks.session_running(session),
                "session.exited" => tasks.session_exited(session, data["exitCode"].as_i64().map(|c| c as i32)),
                _ => {}
            }
        }
    }
}

fn err(code: ErrorCode, message: impl Into<String>) -> ErrorBody {
    ErrorBody { code, message: message.into(), host_proto: None }
}

/// A Task as `task.list` and the pushes show it: the prompt is left out (it can be 128 KiB, and a list of fifty would pass the 1 MiB frame).
fn without_prompt(mut t: Task) -> Task {
    t.prompt = String::new();
    t
}

/// An Execution as a push shows it: without the final text and the refused tools (they may be private; `task.get` has them).
fn without_result(mut e: Execution) -> Execution {
    e.result = None;
    e.denied.clear();
    e
}

/// The store says "database: ..." for its own failures and anything else for an input it refuses.
fn from_store(message: String) -> ErrorBody {
    if message.starts_with("database") || message.starts_with("host.db") {
        err(ErrorCode::Internal, message)
    } else {
        err(ErrorCode::InvalidArgs, message)
    }
}

/// Where a Task stands. A cancelled Task is cancelled. Otherwise the latest Execution decides: running while it runs, `succeeded` when it
/// exited with code 0, `failed` when it exited with another code (or none) or was lost. No Execution: `new`.
pub fn observe(desired: TaskDesired, executions: &[Execution]) -> TaskObserved {
    if desired == TaskDesired::Cancelled {
        return TaskObserved::Cancelled;
    }
    match executions.iter().max_by_key(|e| e.attempt) {
        None => TaskObserved::New,
        Some(e) => match (e.observed, e.exit_code) {
            (ExecutionObserved::Starting | ExecutionObserved::Running, _) => TaskObserved::Running,
            (ExecutionObserved::Exited, Some(0)) => TaskObserved::Succeeded,
            (ExecutionObserved::Exited | ExecutionObserved::Lost, _) => TaskObserved::Failed,
        },
    }
}

impl Tasks {
    pub fn new(store: Store, log: Arc<EventLog>, host: Arc<Host>) -> Arc<Tasks> {
        Arc::new(Tasks { store, log, host, watchers: Mutex::new(Vec::new()), starting: Mutex::new(()) })
    }

    pub fn watching(&self) -> usize {
        self.watchers.lock().unwrap().len()
    }

    /// Events from now on, until the receiver is dropped.
    pub fn watch(&self) -> Receiver<Event> {
        let (tx, rx) = channel();
        self.watchers.lock().unwrap().push(tx);
        rx
    }

    /// Log and push one change. The log entry holds ids, states and the title, never the prompt.
    fn announce(&self, kind: &str, task: &Task, execution: Option<&Execution>) {
        let mut data = json!({ "task": task.id, "title": task.title, "desired": task.desired, "observed": task.observed });
        if let Some(e) = execution {
            data["execution"] = json!({ "id": e.id, "attempt": e.attempt, "desired": e.desired, "observed": e.observed, "exitCode": e.exit_code });
        }
        let _ = self.log.append(execution.map(|e| e.session.as_str()), kind, data);
        // Without the prompt: it can be large, and a push goes to every watcher; `task.get` has it.
        let event = Event::TaskEvent { kind: kind.into(), task: Box::new(without_prompt(task.clone())), execution: execution.cloned().map(|e| Box::new(without_result(e))) };
        self.watchers.lock().unwrap().retain(|w| w.send(event.clone()).is_ok());
    }

    fn task(&self, id: &str) -> Result<Task, ErrorBody> {
        self.store.task_get(id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no task {id}")))
    }

    fn execution(&self, id: &str) -> Result<Execution, ErrorBody> {
        self.store.execution_get(id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no execution {id}")))
    }

    /// Makes a Task. One made for a card or job of the Desktop's files (`legacy`) is made once: asking again for the same link gives the
    /// Task already made, so a ticket given twice is one Task.
    pub fn create(&self, new: &NewTask) -> Result<Task, ErrorBody> {
        if let Some(l) = &new.legacy
            && let Some(found) = self.store.task_by_legacy(l).map_err(from_store)?
        {
            return Ok(found);
        }
        let task = match self.store.task_create(new) {
            Ok(task) => task,
            // Another client made the Task for this link between the look and the insert: that one is the Task, and it announced itself.
            Err(e) => match new.legacy.as_ref().map(|l| self.store.task_by_legacy(l)) {
                Some(Ok(Some(found))) => return Ok(found),
                _ => return Err(from_store(e)),
            },
        };
        self.announce("task.created", &task, None);
        Ok(task)
    }

    pub fn get(&self, id: &str) -> Result<TaskWithExecutions, ErrorBody> {
        Ok(TaskWithExecutions { task: self.task(id)?, executions: self.store.executions_of(id).map_err(from_store)? })
    }

    pub fn list(&self, q: &TaskList) -> Result<Vec<Task>, ErrorBody> {
        // A page after a Task that is not there is a mistake of the asker, not an empty page.
        if let Some(before) = &q.before {
            self.task(before)?;
        }
        self.store.task_list(q.observed, q.limit.unwrap_or(50), q.before.as_deref()).map(|v| v.into_iter().map(without_prompt).collect()).map_err(from_store)
    }

    /// Cancels the Task now and asks every Execution that runs to stop. Cancelling a cancelled Task does nothing.
    pub fn cancel_task(&self, id: &str) -> Result<(), ErrorBody> {
        // Not while a run for this Task is being started: the start would pass its "not cancelled" check and spawn after the cancel looked.
        // The hooks never call this, so the lock cannot be waited on from inside a spawn.
        let _one_at_a_time = self.starting.lock().unwrap();
        let task = self.task(id)?;
        if task.desired == TaskDesired::Cancelled {
            return Ok(());
        }
        self.store.task_set(id, Some(TaskDesired::Cancelled), Some(TaskObserved::Cancelled)).map_err(from_store)?;
        let task = self.task(id)?;
        self.announce("task.cancelled", &task, None);
        for e in self.store.executions_of(id).map_err(from_store)? {
            if matches!(e.observed, ExecutionObserved::Starting | ExecutionObserved::Running) {
                self.stop(&task, &e)?;
            }
        }
        Ok(())
    }

    /// Asks one Execution to stop. It stays `running` until its session is confirmed gone (W4 reports that).
    pub fn cancel_execution(&self, id: &str) -> Result<(), ErrorBody> {
        let e = self.execution(id)?;
        if !matches!(e.observed, ExecutionObserved::Starting | ExecutionObserved::Running) || e.desired == ExecutionDesired::Stopped {
            return Ok(());
        }
        let task = self.task(&e.task_id)?;
        self.stop(&task, &e)
    }

    fn stop(&self, task: &Task, e: &Execution) -> Result<(), ErrorBody> {
        self.store.execution_update(&e.id, &ExecutionPatch { desired: Some(ExecutionDesired::Stopped), ..Default::default() }).map_err(from_store)?;
        let stopping = self.execution(&e.id)?;
        // The session may be gone already (it ended, or the host restarted): then there is nothing to kill, and W4's reconcile settles it.
        let _ = self.host.kill(&e.session);
        self.announce("execution.stop_requested", task, Some(&stopping));
        Ok(())
    }

    /// Runs a Task: a new Execution on a new host session, made from what the Desktop built (`argv`, `cwd`, `env`) as `spawn` takes it.
    /// A cancelled Task does not run, and a Task with an Execution that has not ended answers `exists`: a Task has one run at a time.
    /// A Task that failed or succeeded can run again; its attempt goes up.
    pub fn start(&self, a: &ExecutionStart) -> Result<Execution, ErrorBody> {
        if !valid_id(&a.session) || a.cols == 0 || a.rows == 0 || a.argv.is_empty() {
            return Err(err(ErrorCode::InvalidArgs, "a session id of letters, digits and - _ . : (1 to 128), a size above zero and a command"));
        }
        if a.claude_session.as_ref().is_some_and(|c| c.len() > super::store::SESSION_MAX) {
            return Err(err(ErrorCode::InvalidArgs, "the Claude session id is too long"));
        }
        let _one_at_a_time = self.starting.lock().unwrap();
        let task = self.task(&a.task)?;
        if task.desired == TaskDesired::Cancelled {
            return Err(err(ErrorCode::InvalidArgs, format!("task {} is cancelled", task.id)));
        }
        if self.store.executions_of(&task.id).map_err(from_store)?.iter().any(|e| matches!(e.observed, ExecutionObserved::Starting | ExecutionObserved::Running)) {
            return Err(err(ErrorCode::Exists, format!("task {} is already running", task.id)));
        }
        // A session that ended but whose end is not yet recorded on its run still has an open run: the id is not free.
        if self.host.is_running(&a.session) || self.store.execution_open_on(&a.session).map_err(from_store)?.is_some() {
            return Err(err(ErrorCode::Exists, format!("session {} is running", a.session)));
        }
        let e = self.store.execution_create(&task.id, &a.session).map_err(from_store)?;
        // From here on the run exists: whatever goes wrong before a session runs it ends the run, so it is never left `starting`.
        let spawn_it = || -> Result<(), ErrorBody> {
            if a.claude_session.is_some() {
                self.store.execution_update(&e.id, &ExecutionPatch { claude_session: a.claude_session.clone(), ..Default::default() }).map_err(from_store)?;
            }
            let started = self.execution(&e.id)?;
            let task = self.task(&task.id)?;
            self.announce("execution.started", &task, Some(&started));
            self.sync_task(&task.id)?;
            let spawn = Spawn { session: a.session.clone(), cols: a.cols, rows: a.rows, argv: a.argv.clone(), cwd: a.cwd.clone(), env: a.env.clone(), env_remove: a.env_remove.clone() };
            self.host.spawn(&spawn).map(|_| ())
        };
        if let Err(failure) = spawn_it() {
            // No session came of it: the run ends with no exit code, and the Task stands as failed.
            let _ = self.update_execution(&e.id, &ExecutionPatch { observed: Some(ExecutionObserved::Exited), ended_at: Some(now_iso()), ..Default::default() }, "execution.exited");
            return Err(failure);
        }
        // `session.running` came through the hooks while `spawn` ran.
        self.execution(&e.id)
    }

    /// The Task's `observed` follows its Executions; written and announced when it changed.
    fn sync_task(&self, id: &str) -> Result<(), ErrorBody> {
        let task = self.task(id)?;
        let observed = observe(task.desired, &self.store.executions_of(id).map_err(from_store)?);
        if observed != task.observed && self.store.task_follow(id, observed).map_err(from_store)? {
            self.announce("task.updated", &self.task(id)?, None);
        }
        Ok(())
    }

    /// The session of an Execution is running.
    fn session_running(&self, session: &str) {
        if let Ok(Some(e)) = self.store.execution_open_on(session)
            && e.observed == ExecutionObserved::Starting
        {
            let _ = self.update_execution(&e.id, &ExecutionPatch { observed: Some(ExecutionObserved::Running), ..Default::default() }, "execution.running");
        }
    }

    /// The session of an Execution ended, by itself, by `kill` or by a click on its tab: the run is over with that code, and the Task
    /// follows (0 is `succeeded`, anything else `failed`, unless the Task was cancelled).
    fn session_exited(&self, session: &str, code: Option<i32>) {
        if let Ok(Some(e)) = self.store.execution_open_on(session) {
            let _ = self.update_execution(
                &e.id,
                &ExecutionPatch { observed: Some(ExecutionObserved::Exited), exit_code: code, ended_at: Some(now_iso()), ..Default::default() },
                "execution.exited",
            );
        }
    }

    /// When the host starts: no session survived the last host, so every Execution that had not ended is `lost`. Returns how many.
    pub fn reconcile(&self) -> usize {
        let open = self.store.executions_open().unwrap_or_default();
        for e in &open {
            let _ = self.update_execution(&e.id, &ExecutionPatch { observed: Some(ExecutionObserved::Lost), ended_at: Some(now_iso()), ..Default::default() }, "execution.lost");
        }
        // A crash between a run's write and its Task's write left a Task `running` that no run backs: every Task is brought in line with its runs.
        let mut before = None;
        while let Ok(page) = self.store.task_list(Some(TaskObserved::Running), 100, before.as_deref()) {
            for t in &page {
                let _ = self.sync_task(&t.id);
            }
            match page.last() {
                Some(last) if page.len() == 100 => before = Some(last.id.clone()),
                _ => break,
            }
        }
        open.len()
    }

    /// A change to an Execution (its session started, ended, was lost): written, the Task's `observed` follows, both announced.
    /// `kind` is the log word, for example `execution.exited`. Used by W4.
    pub fn update_execution(&self, id: &str, patch: &ExecutionPatch, kind: &str) -> Result<(), ErrorBody> {
        if !self.store.execution_update(id, patch).map_err(from_store)? {
            return Err(err(ErrorCode::NotFound, format!("no execution {id}")));
        }
        let e = self.execution(id)?;
        let task = self.task(&e.task_id)?;
        self.announce(kind, &task, Some(&e));
        self.sync_task(&task.id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::{NoObserver, RING_BYTES};

    fn rig(name: &str) -> (Arc<Tasks>, Arc<EventLog>, std::path::PathBuf) {
        let d = std::env::temp_dir().join(format!("iketerm-tasks-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let log = EventLog::open(&d.join("events"), 1).unwrap();
        let host = Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES));
        (Tasks::new(Store::open(&d).unwrap(), log.clone(), host), log, d)
    }

    fn new_task(prompt: &str) -> NewTask {
        NewTask { title: "Fix the login".into(), prompt: prompt.into(), cwd: "/r/app".into(), repo: None, legacy: None }
    }

    /// The Executions go in through the store: starting one is W4.
    fn run(t: &Tasks, task: &str, session: &str) -> Execution {
        t.store.execution_create(task, session).unwrap()
    }

    fn exec(attempt: u32, observed: ExecutionObserved, code: Option<i32>) -> Execution {
        Execution {
            id: format!("ex-{attempt}"),
            task_id: "tk".into(),
            attempt,
            session: "s".into(),
            desired: ExecutionDesired::Running,
            observed,
            claude_session: None,
            started_at: String::new(),
            ended_at: None,
            exit_code: code,
            runtime: "terminal".into(),
            mode: RunMode::Terminal,
            runtime_session: None,
            cost_usd: None,
            turns: None,
            result: None,
            denied: vec![],
        }
    }

    #[test]
    fn a_task_stands_where_its_latest_execution_and_its_desire_say() {
        use ExecutionObserved::*;
        use TaskDesired::Active;
        assert_eq!(observe(Active, &[]), TaskObserved::New);
        assert_eq!(observe(Active, &[exec(1, Starting, None)]), TaskObserved::Running);
        assert_eq!(observe(Active, &[exec(1, Running, None)]), TaskObserved::Running);
        assert_eq!(observe(Active, &[exec(1, Exited, Some(0))]), TaskObserved::Succeeded);
        assert_eq!(observe(Active, &[exec(1, Exited, Some(2))]), TaskObserved::Failed);
        assert_eq!(observe(Active, &[exec(1, Exited, None)]), TaskObserved::Failed);
        assert_eq!(observe(Active, &[exec(1, Lost, None)]), TaskObserved::Failed);
        // the latest run decides, whatever order they come in
        assert_eq!(observe(Active, &[exec(2, Running, None), exec(1, Exited, Some(1))]), TaskObserved::Running);
        assert_eq!(observe(Active, &[exec(1, Exited, Some(1)), exec(2, Exited, Some(0))]), TaskObserved::Succeeded);
        assert_eq!(observe(TaskDesired::Cancelled, &[exec(1, Running, None)]), TaskObserved::Cancelled);
    }

    #[test]
    fn a_list_and_a_push_carry_no_prompt_and_a_get_does() {
        let (t, _, d) = rig("noprompt");
        let rx = t.watch();
        let made = t.create(&new_task(&"p".repeat(100_000))).unwrap();
        assert_eq!(made.prompt.len(), 100_000, "the answer to the create has it");
        assert!(t.list(&TaskList::default()).unwrap().iter().all(|x| x.prompt.is_empty()));
        let Some(Event::TaskEvent { task, .. }) = rx.try_iter().next() else { panic!("no push") };
        assert!(task.prompt.is_empty());
        assert_eq!(t.get(&made.id).unwrap().task.prompt.len(), 100_000);
        // fifty such Tasks still fit one frame as a list
        for _ in 0..49 {
            t.create(&new_task(&"p".repeat(100_000))).unwrap();
        }
        let list = TaskListOk { tasks: t.list(&TaskList::default()).unwrap() };
        assert!(encode(&Frame::Res(Response::ok(1, &list))).is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_largest_prompt_with_the_worst_escaping_still_comes_back_in_one_frame() {
        let (t, _, d) = rig("worst");
        // a control byte is written as six characters in JSON: 128 KiB of them is 768 KiB
        let made = t.create(&new_task(&"\u{1}".repeat(128 * 1024))).unwrap();
        assert!(encode(&Frame::Res(Response::ok(1, &TaskOk { task: made.clone() }))).is_ok(), "the answer to create");
        assert!(encode(&Frame::Res(Response::ok(2, &t.get(&made.id).unwrap()))).is_ok(), "the answer to get");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_push_carries_neither_the_final_text_nor_the_refused_tools_and_task_get_carries_both() {
        let (t, log, d) = rig("private");
        let rx = t.watch();
        let task = t.create(&new_task("x")).unwrap();
        let e = t.store.execution_create_with(&task.id, "run:1", "fake", RunMode::Headless).unwrap();
        t.update_execution(
            &e.id,
            &ExecutionPatch { observed: Some(ExecutionObserved::Exited), exit_code: Some(0), result: Some("the private answer".into()), denied: Some(vec!["Bash".into()]), ..Default::default() },
            "execution.exited",
        )
        .unwrap();
        for ev in rx.try_iter() {
            if let Event::TaskEvent { execution: Some(x), .. } = ev {
                assert!(x.result.is_none() && x.denied.is_empty(), "the push is public");
            }
        }
        assert!(!serde_json::to_string(&log.tail(0, 100)).unwrap().contains("the private answer"), "the log never has it");
        let got = t.get(&task.id).unwrap().executions.remove(0);
        assert_eq!((got.result.as_deref(), got.denied.as_slice()), (Some("the private answer"), &["Bash".to_string()][..]));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_session_id_with_a_run_not_yet_closed_is_not_free() {
        let (t, _, d) = rig("sessionid");
        let a = t.create(&new_task("a")).unwrap();
        let b = t.create(&new_task("b")).unwrap();
        // the old session ended and its run is not recorded as ended yet: the host has no such session, the store has an open run on it
        run(&t, &a.id, "same-session");
        let start = ExecutionStart { task: b.id.clone(), session: "same-session".into(), cols: 80, rows: 24, argv: vec!["true".into()], cwd: None, env: Default::default(), env_remove: vec![], claude_session: None };
        assert_eq!(t.start(&start).unwrap_err().code, ErrorCode::Exists);
        assert!(t.get(&b.id).unwrap().executions.is_empty(), "nothing left behind");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn creating_getting_and_listing_a_task() {
        let (t, _, d) = rig("crud");
        let a = t.create(&new_task("secret prompt")).unwrap();
        let b = t.create(&new_task("x")).unwrap();
        let got = t.get(&a.id).unwrap();
        assert_eq!((got.task, got.executions.len()), (a.clone(), 0));
        assert_eq!(t.get("tk-nope").unwrap_err().code, ErrorCode::NotFound);
        assert_eq!(t.list(&TaskList::default()).unwrap().iter().map(|x| x.id.clone()).collect::<Vec<_>>(), [b.id.clone(), a.id.clone()]);
        assert_eq!(t.list(&TaskList { before: Some(b.id.clone()), ..Default::default() }).unwrap().len(), 1);
        assert_eq!(t.list(&TaskList { observed: Some(TaskObserved::Running), ..Default::default() }).unwrap().len(), 0);
        let bad = t.create(&NewTask { title: "".into(), ..new_task("x") }).unwrap_err();
        assert_eq!(bad.code, ErrorCode::InvalidArgs);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_task_made_for_the_same_card_twice_is_one_task_and_one_event() {
        let (t, _, d) = rig("legacy");
        let rx = t.watch();
        let card = Legacy { kind: "card".into(), id: "repo|IKE-1".into() };
        let a = t.create(&NewTask { legacy: Some(card.clone()), ..new_task("x") }).unwrap();
        let b = t.create(&NewTask { legacy: Some(card), ..new_task("again") }).unwrap();
        assert_eq!((a.id.clone(), b.title.as_str()), (b.id.clone(), "Fix the login"), "the first one comes back");
        assert_eq!(t.list(&TaskList::default()).unwrap().len(), 1);
        assert_eq!(rx.try_iter().count(), 1);
        let job = t.create(&NewTask { legacy: Some(Legacy { kind: "job".into(), id: "repo|IKE-1".into() }), ..new_task("x") }).unwrap();
        assert_ne!(job.id, a.id);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_log_and_the_watchers_hear_every_change_and_never_the_prompt() {
        let (t, log, d) = rig("events");
        let rx = t.watch();
        let task = t.create(&new_task("the secret prompt")).unwrap();
        let e = run(&t, &task.id, "ex-tab");
        t.update_execution(&e.id, &ExecutionPatch { observed: Some(ExecutionObserved::Running), ..Default::default() }, "execution.running").unwrap();
        t.update_execution(&e.id, &ExecutionPatch { observed: Some(ExecutionObserved::Exited), exit_code: Some(0), ..Default::default() }, "execution.exited").unwrap();
        let kinds: Vec<String> = rx.try_iter().map(|ev| match ev {
            Event::TaskEvent { kind, .. } => kind,
            other => panic!("{other:?}"),
        }).collect();
        assert_eq!(kinds, ["task.created", "execution.running", "task.updated", "execution.exited", "task.updated"]);
        let logged = log.tail(0, 100);
        let types: Vec<&str> = logged.iter().filter_map(|l| l["type"].as_str()).filter(|k| k.starts_with("task.") || k.starts_with("execution.")).collect();
        assert_eq!(types, kinds);
        let text = serde_json::to_string(&logged).unwrap();
        assert!(!text.contains("the secret prompt"), "the prompt stays out of the log");
        assert!(text.contains("Fix the login"), "the title is in it");
        let task = t.get(&task.id).unwrap().task;
        assert_eq!(task.observed, TaskObserved::Succeeded);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_host_that_starts_again_settles_a_task_left_running_with_no_run_behind_it() {
        let (t, _, d) = rig("settle");
        let task = t.create(&new_task("x")).unwrap();
        let e = run(&t, &task.id, "s1");
        // the crash: the run was recorded as ended, and the Task's own write did not happen
        t.store.execution_update(&e.id, &ExecutionPatch { observed: Some(ExecutionObserved::Exited), exit_code: Some(0), ..Default::default() }).unwrap();
        t.store.task_set(&task.id, None, Some(TaskObserved::Running)).unwrap();
        assert_eq!(t.reconcile(), 0, "no run was open");
        assert_eq!(t.get(&task.id).unwrap().task.observed, TaskObserved::Succeeded);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_page_after_a_task_that_is_not_there_is_an_error_and_a_failure_of_the_host_is_internal() {
        let (t, _, d) = rig("before");
        t.create(&new_task("x")).unwrap();
        assert_eq!(t.list(&TaskList { before: Some("tk-nope".into()), ..Default::default() }).unwrap_err().code, ErrorCode::NotFound);
        assert_eq!(from_store("host.db: no random id: x".into()).code, ErrorCode::Internal);
        assert_eq!(from_store("database: disk full".into()).code, ErrorCode::Internal);
        assert_eq!(from_store("title must be 1 to 200 characters".into()).code, ErrorCode::InvalidArgs);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_dropped_watcher_is_forgotten() {
        let (t, _, d) = rig("watch");
        drop(t.watch());
        let keep = t.watch();
        t.create(&new_task("x")).unwrap();
        assert_eq!(t.watchers.lock().unwrap().len(), 1);
        assert_eq!(keep.try_iter().count(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn cancelling_a_task_cancels_it_at_once_and_asks_its_running_execution_to_stop() {
        let (t, _, d) = rig("cancel");
        let task = t.create(&new_task("x")).unwrap();
        let done = run(&t, &task.id, "s1");
        t.update_execution(&done.id, &ExecutionPatch { observed: Some(ExecutionObserved::Exited), exit_code: Some(0), ..Default::default() }, "execution.exited").unwrap();
        let live = run(&t, &task.id, "s2");
        t.update_execution(&live.id, &ExecutionPatch { observed: Some(ExecutionObserved::Running), ..Default::default() }, "execution.running").unwrap();
        let rx = t.watch();
        t.cancel_task(&task.id).unwrap();
        let got = t.get(&task.id).unwrap();
        assert_eq!((got.task.desired, got.task.observed), (TaskDesired::Cancelled, TaskObserved::Cancelled));
        let by_id = |id: &str| got.executions.iter().find(|e| e.id == id).unwrap().clone();
        assert_eq!(by_id(&live.id).desired, ExecutionDesired::Stopped);
        assert_eq!(by_id(&live.id).observed, ExecutionObserved::Running, "stopped only when its session is confirmed gone");
        assert_eq!(by_id(&done.id).desired, ExecutionDesired::Running, "an ended run is left alone");
        let kinds: Vec<String> = rx.try_iter().filter_map(|ev| if let Event::TaskEvent { kind, .. } = ev { Some(kind) } else { None }).collect();
        assert_eq!(kinds, ["task.cancelled", "execution.stop_requested"]);
        // again: nothing happens
        t.cancel_task(&task.id).unwrap();
        assert_eq!(rx.try_iter().count(), 0);
        // the run ends later: the Task stays cancelled
        t.update_execution(&live.id, &ExecutionPatch { observed: Some(ExecutionObserved::Exited), exit_code: Some(1), ..Default::default() }, "execution.exited").unwrap();
        assert_eq!(t.get(&task.id).unwrap().task.observed, TaskObserved::Cancelled);
        assert_eq!(t.cancel_task("tk-nope").unwrap_err().code, ErrorCode::NotFound);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn cancelling_one_execution_leaves_the_task_active_until_the_run_ends() {
        let (t, _, d) = rig("cancel-exec");
        let task = t.create(&new_task("x")).unwrap();
        let e = run(&t, &task.id, "s1");
        t.update_execution(&e.id, &ExecutionPatch { observed: Some(ExecutionObserved::Running), ..Default::default() }, "execution.running").unwrap();
        t.cancel_execution(&e.id).unwrap();
        let got = t.get(&task.id).unwrap();
        assert_eq!((got.task.desired, got.task.observed), (TaskDesired::Active, TaskObserved::Running));
        assert_eq!(got.executions[0].desired, ExecutionDesired::Stopped);
        let rx = t.watch();
        t.cancel_execution(&e.id).unwrap();
        assert_eq!(rx.try_iter().count(), 0, "asked twice is asked once");
        t.update_execution(&e.id, &ExecutionPatch { observed: Some(ExecutionObserved::Exited), exit_code: Some(130), ..Default::default() }, "execution.exited").unwrap();
        assert_eq!(t.get(&task.id).unwrap().task.observed, TaskObserved::Failed);
        assert_eq!(t.cancel_execution("ex-nope").unwrap_err().code, ErrorCode::NotFound);
        assert_eq!(t.update_execution("ex-nope", &ExecutionPatch::default(), "execution.running").unwrap_err().code, ErrorCode::NotFound);
        let _ = std::fs::remove_dir_all(&d);
    }
}
