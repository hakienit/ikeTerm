//! Tasks and Executions on the host (Phase 1, docs/p1-agent-ops-spec.md sections 4 and 6; Linear IKE-115): the commands, the state rules,
//! the event log entries and the pushes to clients that watch.
//!
//! The database (`store.rs`) is written first, then the event log, then the watchers hear of it. A Task's `observed` is never set by a
//! client: it follows from the Task's `desired` and its latest Execution (`observe`). `execution.start` is W4; the rules it needs
//! (`update_execution`) are here.
use super::eventlog::EventLog;
use super::store::{ExecutionPatch, Store};
use super::Host;
use crate::host_proto::*;
use serde_json::json;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};

pub struct Tasks {
    store: Store,
    log: Arc<EventLog>,
    host: Arc<Host>,
    watchers: Mutex<Vec<Sender<Event>>>,
}

fn err(code: ErrorCode, message: impl Into<String>) -> ErrorBody {
    ErrorBody { code, message: message.into(), host_proto: None }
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
        Arc::new(Tasks { store, log, host, watchers: Mutex::new(Vec::new()) })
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
        let event = Event::TaskEvent { kind: kind.into(), task: Box::new(task.clone()), execution: execution.cloned().map(Box::new) };
        self.watchers.lock().unwrap().retain(|w| w.send(event.clone()).is_ok());
    }

    fn task(&self, id: &str) -> Result<Task, ErrorBody> {
        self.store.task_get(id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no task {id}")))
    }

    fn execution(&self, id: &str) -> Result<Execution, ErrorBody> {
        self.store.execution_get(id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no execution {id}")))
    }

    pub fn create(&self, new: &NewTask) -> Result<Task, ErrorBody> {
        let task = self.store.task_create(new).map_err(from_store)?;
        self.announce("task.created", &task, None);
        Ok(task)
    }

    pub fn get(&self, id: &str) -> Result<TaskWithExecutions, ErrorBody> {
        Ok(TaskWithExecutions { task: self.task(id)?, executions: self.store.executions_of(id).map_err(from_store)? })
    }

    pub fn list(&self, q: &TaskList) -> Result<Vec<Task>, ErrorBody> {
        self.store.task_list(q.observed, q.limit.unwrap_or(50), q.before.as_deref()).map_err(from_store)
    }

    /// Cancels the Task now and asks every Execution that runs to stop. Cancelling a cancelled Task does nothing.
    pub fn cancel_task(&self, id: &str) -> Result<(), ErrorBody> {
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

    /// A change to an Execution (its session started, ended, was lost): written, the Task's `observed` follows, both announced.
    /// `kind` is the log word, for example `execution.exited`. Used by W4.
    pub fn update_execution(&self, id: &str, patch: &ExecutionPatch, kind: &str) -> Result<(), ErrorBody> {
        if !self.store.execution_update(id, patch).map_err(from_store)? {
            return Err(err(ErrorCode::NotFound, format!("no execution {id}")));
        }
        let e = self.execution(id)?;
        let task = self.task(&e.task_id)?;
        self.announce(kind, &task, Some(&e));
        let observed = observe(task.desired, &self.store.executions_of(&task.id).map_err(from_store)?);
        if observed != task.observed {
            self.store.task_set(&task.id, None, Some(observed)).map_err(from_store)?;
            self.announce("task.updated", &self.task(&task.id)?, None);
        }
        Ok(())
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
