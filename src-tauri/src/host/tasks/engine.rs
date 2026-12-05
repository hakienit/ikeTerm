//! The workflow engine (Phase 4, W2; docs/p4-workflow-spec.md section 4b; Linear IKE-146): a workflow the user starts is run, stage by stage,
//! as Tasks.
//!
//! - `wfrun.start` (from a client that said `desktop`) makes a root Task, which holds the user's words and the Grant, and a run with a row
//!   for every stage and step. How the steps run (runtime, model, environment, limits) and the workflow and roles as they are now are kept
//!   in memory (`RunCtx`): a host that restarts fails a run that was going, and nothing is continued by itself.
//! - `engine_pass` is one pass over a run. It reads where each step of the first stage that has not succeeded stands from the Task made for
//!   it, starts the steps that may start (one at a time in a sequence, up to `max_parallel` in parallel), and moves on when every step of
//!   the stage has succeeded with an answer that fits the schema. It is idempotent and is called again when anything changes (`kick_for`), on
//!   a thread of its own, because a pass starts runs.
//! - A step is a Task under the Grant of the root Task (less its `before_run` gate: starting the run took its place), with the full prompt
//!   built here: the role, its skills, the step's task and what the stage before said. A step that fails, is cancelled, or answers in a shape
//!   that does not fit fails its stage and the run; steps not started are skipped and steps going are left to end. Nothing is retried.
//! - The fix loop, the gate and the manual mode of a stage are W3: a workflow that has one is not started yet.
//!
//! Lock order: `sched` is taken before `starting`, always (the Plan engine's rule).
use super::*;
use crate::host::runtime::cut_text;
use crate::host::steprun::{self, StepResult};
use crate::host::workflow::{self as wf};
use crate::host_proto::RunState as WfState;
use std::collections::BTreeMap;

const TASK_MAX: usize = 16 * 1024;
const TICKET_MAX: usize = 200;
const NOTE_MAX: usize = 300;
pub const PARALLEL_DEFAULT: u32 = 2;
pub const PARALLEL_MAX: u32 = 4;

/// How the steps of a run go, as `wfrun.start` gave it, and the workflow as it was then.
#[derive(Clone)]
pub(super) struct RunCtx {
    runtime: String,
    model: Option<String>,
    account: Option<String>,
    env: BTreeMap<String, String>,
    env_remove: Vec<String>,
    permissions: Option<PermissionsArg>,
    limits: Option<LimitsArg>,
    max_parallel: usize,
    workflow: Workflow,
    roles: Vec<Role>,
    task: String,
    ticket: String,
}

impl RunCtx {
    fn start_for(&self, task: &str) -> ExecutionStart {
        ExecutionStart {
            task: task.into(),
            runtime: Some(self.runtime.clone()),
            mode: Some(RunMode::Headless),
            model: self.model.clone(),
            account: self.account.clone(),
            env: self.env.clone(),
            env_remove: self.env_remove.clone(),
            permissions: self.permissions.clone(),
            limits: self.limits.clone(),
            ..Default::default()
        }
    }
}

fn bad(message: impl Into<String>) -> ErrorBody {
    err(ErrorCode::InvalidArgs, message)
}

fn ended(s: StepState) -> bool {
    !matches!(s, StepState::Pending | StepState::Running)
}

fn of_task(t: &Task) -> StepState {
    match t.observed {
        TaskObserved::Running => StepState::Running,
        TaskObserved::Succeeded => StepState::Succeeded,
        TaskObserved::Failed => StepState::Failed,
        TaskObserved::Cancelled => StepState::Cancelled,
        TaskObserved::New => StepState::Pending,
    }
}

/// What a pass found about a step it wanted to start.
enum Launch {
    Started,
    Failed(String),
}

/// Whether the stage may start, as far as the gates of the stage before say.
enum Ready {
    Yes,
    Held,
    /// The user rejected a gate on the result of a step of the stage before.
    Blocked,
}

/// Where a pass over one stage ended.
enum Flow {
    /// The stage succeeded: go on to the next.
    Next,
    /// Nothing more can happen until something changes.
    Wait,
    /// A step did not go through. `going`: steps of the stage are still running.
    Broken { going: bool },
}

/// What the engine cannot run yet (W3), as the reason a run is refused.
fn unsupported(w: &Workflow) -> Option<String> {
    for s in &w.stages {
        if s.mode == StageMode::Manual {
            return Some(format!("stage {} is manual: the host does not run manual stages yet", s.id));
        }
        if !s.gate.trim().is_empty() {
            return Some(format!("stage {} ends in a gate: the host does not run stage gates yet", s.id));
        }
        if s.fix_loop.is_some() {
            return Some(format!("stage {} has a fix loop: the host does not run fix loops yet", s.id));
        }
    }
    None
}

impl Tasks {
    /// The user starts a workflow. The run starts at once and goes on without the client.
    pub fn wfrun_start(&self, a: &WfRunStart, client: &str) -> Result<WorkflowRun, ErrorBody> {
        if client != CLIENT_DESKTOP {
            return Err(err(ErrorCode::Forbidden, "a workflow is started by the Desktop"));
        }
        if self.host.is_stopping() {
            return Err(err(ErrorCode::HostStopping, "the host is stopping"));
        }
        let workflow = self.workflow_get(&a.workflow)?;
        if let Some(why) = unsupported(&workflow) {
            return Err(bad(why));
        }
        let job = a.task.trim();
        if job.is_empty() || job.len() > TASK_MAX {
            return Err(bad(format!("the task is 1 to {TASK_MAX} bytes")));
        }
        let ticket = a.ticket.trim();
        if ticket.len() > TICKET_MAX || ticket.chars().any(|c| c.is_control()) {
            return Err(bad(format!("the ticket is one line of up to {TICKET_MAX} bytes")));
        }
        let path = std::path::Path::new(&a.cwd);
        if a.cwd.is_empty() || a.cwd.len() > 4096 || !path.is_absolute() || path.components().any(|x| matches!(x, std::path::Component::ParentDir)) {
            return Err(bad("the folder of the steps is an absolute path without .. (at most 4096 bytes)"));
        }
        let used = wf::roles_used(&workflow);
        let roles: Vec<Role> = self.store.wf_roles().map_err(from_store)?.into_iter().filter(|r| used.contains(&r.id)).collect();
        let ctx = RunCtx {
            runtime: a.runtime.clone().unwrap_or_else(|| "claude".into()),
            model: a.model.clone(),
            account: a.account.clone(),
            env: a.env.clone(),
            env_remove: a.env_remove.clone(),
            permissions: a.permissions.clone(),
            limits: a.limits.clone(),
            max_parallel: a.max_parallel.unwrap_or(PARALLEL_DEFAULT).clamp(1, PARALLEL_MAX) as usize,
            workflow: workflow.clone(),
            roles,
            task: job.to_string(),
            ticket: ticket.to_string(),
        };
        if ctx.runtime == "terminal" || self.registry.caps(&ctx.runtime).is_none() {
            return Err(bad(format!("no runtime {} to run the steps on", ctx.runtime)));
        }
        if let Some(g) = &a.grant {
            grant::validate(g).map_err(|m| bad(format!("the grant is not sound: {m}")))?;
        }
        let what = if ticket.is_empty() { job.lines().next().unwrap_or("").trim() } else { ticket };
        let title = cut_text(&format!("{}: {what}", workflow.name), 200);
        let root = self.create(&NewTask { title, prompt: job.to_string(), cwd: a.cwd.clone(), repo: None, legacy: None, grant: a.grant.clone() })?;
        // What can be checked now is, so that a run that could never start is not made: the steps compose with the Grant.
        if let Some(g) = &root.grant {
            let sample = ctx.start_for(&root.id);
            if let Err(m) = grant::compose(&root, g, &sample, &ctx.runtime, RunMode::Headless) {
                let _ = self.cancel_task(&root.id);
                return Err(bad(format!("the steps would not be allowed by the grant: {m}")));
            }
        }
        let snapshot = serde_json::to_string(&json!({ "workflow": ctx.workflow, "roles": ctx.roles })).map_err(|e| err(ErrorCode::Internal, e.to_string()))?;
        let stages: Vec<crate::host::store::RunStageSeed> = workflow.stages.iter().map(|s| (s.id.clone(), s.name.clone(), s.steps.iter().map(|p| (p.id.clone(), p.role.clone())).collect())).collect();
        let run = match self.store.wfrun_create(&crate::host::store::NewRun { workflow_id: &workflow.id, name: &workflow.name, snapshot: &snapshot, task_id: &root.id, ticket, decided_by: client, stages: &stages }) {
            Ok(r) => r,
            Err(e) => {
                let _ = self.cancel_task(&root.id);
                return Err(from_store(e));
            }
        };
        // In memory before the first pass: a pass that runs the moment the run starts must find it.
        self.wf_runs.lock().unwrap().insert(run.id.clone(), ctx);
        self.announce_run("wfrun.started", &root, &run, None);
        self.kick_run(&run.id);
        Ok(run)
    }

    pub fn wfrun_get(&self, id: &str) -> Result<WorkflowRun, ErrorBody> {
        self.store.wfrun_get(id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no run {id}")))
    }

    pub fn wfrun_list(&self, q: &WfRunList) -> Result<Vec<WorkflowRun>, ErrorBody> {
        self.store.wfruns_list(q.workflow.as_deref(), q.state, q.limit.unwrap_or(50)).map_err(from_store)
    }

    /// Stops a run (any client may, as any may cancel a Task): the steps that have not started will not, and the runs that are going are
    /// cancelled. A run that has ended stays as it ended.
    pub fn wfrun_cancel(&self, id: &str) -> Result<WorkflowRun, ErrorBody> {
        let _one_pass = self.sched.lock().unwrap_or_else(|e| e.into_inner());
        let run = self.wfrun_get(id)?;
        if !self.store.wfrun_move(id, &[WfState::Running], WfState::Cancelled).map_err(from_store)? {
            return Err(err(ErrorCode::Exists, format!("run {id} has ended already ({})", run.state.as_str())));
        }
        self.wf_runs.lock().unwrap().remove(id);
        for st in &run.stages {
            for p in st.steps.iter().filter(|p| !ended(p.state)) {
                // a step whose Task has ended already stays as it ended
                let mut state = StepState::Cancelled;
                if let Some(tid) = &p.task
                    && let Ok(t) = self.task(tid)
                {
                    match t.observed {
                        TaskObserved::Succeeded => state = StepState::Succeeded,
                        TaskObserved::Failed => state = StepState::Failed,
                        TaskObserved::Cancelled => {}
                        _ => {
                            let _ = self.cancel_task(&t.id);
                        }
                    }
                }
                let _ = self.store.wfstep_set(id, &st.id, &p.id, state, None);
            }
            if !ended(st.state) {
                let _ = self.store.wfstage_set(id, &st.id, StepState::Cancelled, None);
            }
        }
        let run = self.wfrun_get(id)?;
        if let Ok(root) = self.task(&run.task_id) {
            self.announce_run("wfrun.cancelled", &root, &run, None);
        }
        Ok(run)
    }

    /// Asks for a pass over the run, on a thread of its own (see the module).
    pub(super) fn kick_run(&self, run: &str) {
        let Some(me) = self.me.upgrade() else { return };
        let run = run.to_string();
        let _ = std::thread::Builder::new().name("run-pass".into()).spawn(move || me.engine_pass(&run));
    }

    /// When the host starts: a run that was going has lost how its steps ran, and ends as failed.
    pub(super) fn reconcile_runs(&self) {
        for id in self.store.wfruns_open().unwrap_or_default() {
            self.engine_pass(&id);
        }
    }

    /// One pass over a run. See the module.
    pub(super) fn engine_pass(&self, run_id: &str) {
        let _one_pass = self.sched.lock().unwrap_or_else(|e| e.into_inner());
        // A host that is going down leaves its runs as they are: the next host fails them (`reconcile_runs`).
        if self.host.is_stopping() {
            return;
        }
        let Ok(run) = self.wfrun_get(run_id) else { return };
        if run.state != WfState::Running {
            return;
        }
        let Ok(root) = self.task(&run.task_id) else { return };
        let ctx = self.wf_runs.lock().unwrap().get(run_id).cloned();
        let Some(ctx) = ctx else {
            self.lose_run(&root, &run);
            return;
        };
        let mut stages = run.stages.clone();
        let mut trace = run.trace.clone();
        for si in 0..stages.len() {
            if stages[si].state == StepState::Succeeded {
                continue;
            }
            match self.stage_pass(&root, &run, &ctx, &mut stages, si, &mut trace) {
                Flow::Next => continue,
                Flow::Wait => return,
                Flow::Broken { going } => {
                    if !going {
                        self.fail_run(&root, &run, &mut stages, si);
                    }
                    return;
                }
            }
        }
        self.end_run(&root, run_id, WfState::Done);
    }

    /// One pass over the first stage that has not succeeded.
    fn stage_pass(&self, root: &Task, run: &WorkflowRun, ctx: &RunCtx, stages: &mut [RunStage], si: usize, trace: &mut RunTrace) -> Flow {
        let Some(def) = ctx.workflow.stages.iter().find(|s| s.id == stages[si].id) else {
            let why = "the stage is not in the workflow";
            self.set_at(root, run, &stages[si].id.clone(), None, StepState::Failed, Some(why));
            stages[si].state = StepState::Failed;
            return Flow::Broken { going: false };
        };
        // Where each step stands is what the Task made for it says. A step that has ended is not read again.
        for pi in 0..stages[si].steps.len() {
            if ended(stages[si].steps[pi].state) {
                continue;
            }
            let Some(t) = stages[si].steps[pi].task.as_deref().and_then(|id| self.task(id).ok()) else { continue };
            let now = of_task(&t);
            if now != stages[si].steps[pi].state {
                let (sid, pid) = (stages[si].id.clone(), stages[si].steps[pi].id.clone());
                self.set_at(root, run, &sid, Some(&pid), now, None);
                stages[si].steps[pi].state = now;
            }
        }
        // A step that succeeded must have answered in the shape asked for.
        let mut results: Vec<Option<StepResult>> = vec![None; stages[si].steps.len()];
        for (pi, slot) in results.iter_mut().enumerate() {
            if stages[si].steps[pi].state != StepState::Succeeded {
                continue;
            }
            match self.step_answer(&stages[si].steps[pi]) {
                Ok(r) => *slot = Some(r),
                Err(why) => {
                    let (sid, pid) = (stages[si].id.clone(), stages[si].steps[pi].id.clone());
                    self.set_at(root, run, &sid, Some(&pid), StepState::Failed, Some(&why));
                    stages[si].steps[pi].state = StepState::Failed;
                }
            }
        }
        let mut broken = stages[si].steps.iter().any(|p| matches!(p.state, StepState::Failed | StepState::Cancelled | StepState::Skipped));
        if !broken {
            let ready = if si == 0 { Ready::Yes } else { self.stage_ready(&stages[si - 1]) };
            match ready {
                Ready::Held => return Flow::Wait,
                Ready::Blocked => {
                    let sid = stages[si].id.clone();
                    for pi in 0..stages[si].steps.len() {
                        let pid = stages[si].steps[pi].id.clone();
                        self.set_at(root, run, &sid, Some(&pid), StepState::Skipped, Some("the user rejected the gate of the stage before"));
                        stages[si].steps[pi].state = StepState::Skipped;
                    }
                    return Flow::Broken { going: false };
                }
                Ready::Yes => {}
            }
            if stages[si].state == StepState::Pending {
                let sid = stages[si].id.clone();
                self.set_at(root, run, &sid, None, StepState::Running, None);
                stages[si].state = StepState::Running;
            }
            let prev = if si == 0 { "(nothing: this is the first stage)".to_string() } else { self.prev_for(&stages[si - 1], ctx) };
            let mut going = stages[si].steps.iter().filter(|p| p.state == StepState::Running).count();
            let parallel = def.arrangement == Arrangement::Parallel;
            for pi in 0..stages[si].steps.len() {
                if stages[si].steps[pi].state != StepState::Pending {
                    continue;
                }
                // in a sequence a step waits for every step before it; in parallel, for a free place
                let may = if parallel { going < ctx.max_parallel } else { stages[si].steps[..pi].iter().all(|p| p.state == StepState::Succeeded) };
                if !may {
                    if parallel {
                        continue;
                    }
                    break;
                }
                let Some(sdef) = def.steps.iter().find(|p| p.id == stages[si].steps[pi].id) else { continue };
                let (sid, pid) = (stages[si].id.clone(), stages[si].steps[pi].id.clone());
                match self.launch_step(root, run, ctx, &stages[si], &stages[si].steps[pi], &sdef.task, &prev) {
                    Launch::Started => {
                        going += 1;
                        self.set_at(root, run, &sid, Some(&pid), StepState::Running, None);
                        stages[si].steps[pi].state = StepState::Running;
                        // a run that ended before this was read stops the pass as well: no new step after a failure
                        if let Ok(Some(t)) = self.store.task_of_run_step(&run.id, &sid, &pid)
                            && matches!(t.observed, TaskObserved::Failed | TaskObserved::Cancelled)
                        {
                            let now = of_task(&t);
                            self.set_at(root, run, &sid, Some(&pid), now, None);
                            stages[si].steps[pi].state = now;
                            broken = true;
                            break;
                        }
                    }
                    Launch::Failed(why) => {
                        self.set_at(root, run, &sid, Some(&pid), StepState::Failed, Some(&why));
                        stages[si].steps[pi].state = StepState::Failed;
                        broken = true;
                        break;
                    }
                }
                if !parallel {
                    // one step at a time: the next waits for this one to end
                    break;
                }
            }
        }
        if broken {
            let sid = stages[si].id.clone();
            for pi in 0..stages[si].steps.len() {
                if stages[si].steps[pi].state == StepState::Pending {
                    let pid = stages[si].steps[pi].id.clone();
                    self.set_at(root, run, &sid, Some(&pid), StepState::Skipped, Some("an earlier step did not go through"));
                    stages[si].steps[pi].state = StepState::Skipped;
                }
            }
            return Flow::Broken { going: stages[si].steps.iter().any(|p| p.state == StepState::Running) };
        }
        if stages[si].steps.iter().all(|p| p.state == StepState::Succeeded) {
            for r in results.iter().flatten() {
                steprun::merge_trace(trace, &r.trace);
            }
            let _ = self.store.wfrun_trace_set(&run.id, trace);
            let sid = stages[si].id.clone();
            self.set_at(root, run, &sid, None, StepState::Succeeded, None);
            stages[si].state = StepState::Succeeded;
            return Flow::Next;
        }
        Flow::Wait
    }

    /// The stage ends the run as failed: it is `failed`, the stages after it are `skipped`.
    fn fail_run(&self, root: &Task, run: &WorkflowRun, stages: &mut [RunStage], si: usize) {
        let sid = stages[si].id.clone();
        self.set_at(root, run, &sid, None, StepState::Failed, Some("a step did not go through"));
        for later in stages.iter().skip(si + 1) {
            for p in &later.steps {
                let _ = self.store.wfstep_set(&run.id, &later.id, &p.id, StepState::Skipped, Some("an earlier stage did not go through"));
            }
            self.set_at(root, run, &later.id, None, StepState::Skipped, Some("an earlier stage did not go through"));
        }
        self.end_run(root, &run.id, WfState::Failed);
    }

    /// A run that was going when the host stopped: how its steps ran is gone, and it does not go on by itself.
    fn lose_run(&self, root: &Task, run: &WorkflowRun) {
        const WHY: &str = "the host restarted";
        for st in &run.stages {
            for p in st.steps.iter().filter(|p| !ended(p.state)) {
                let state = if p.state == StepState::Running { StepState::Failed } else { StepState::Skipped };
                let _ = self.store.wfstep_set(&run.id, &st.id, &p.id, state, Some(WHY));
            }
            if !ended(st.state) {
                let state = if st.state == StepState::Running { StepState::Failed } else { StepState::Skipped };
                let _ = self.store.wfstage_set(&run.id, &st.id, state, Some(WHY));
            }
        }
        self.end_run(root, &run.id, WfState::Failed);
    }

    fn end_run(&self, root: &Task, run_id: &str, state: WfState) {
        if self.store.wfrun_move(run_id, &[WfState::Running], state).unwrap_or(false) {
            self.wf_runs.lock().unwrap().remove(run_id);
            if let Ok(run) = self.wfrun_get(run_id) {
                self.announce_run(&format!("wfrun.{}", state.as_str()), root, &run, None);
            }
        }
    }

    /// Whether the stage may start, as far as the stage before says: where a step of it has a Grant with an `after_result` gate, the user
    /// approved the result.
    fn stage_ready(&self, before: &RunStage) -> Ready {
        let mut ready = Ready::Yes;
        for p in &before.steps {
            let Some(task) = p.task.as_deref().and_then(|id| self.task(id).ok()) else { return Ready::Blocked };
            if !task.grant.as_ref().is_some_and(|g| g.gates.contains(&GateKind::AfterResult)) {
                continue;
            }
            let gate = self.store.gates_list(Some(&task.id), None, 50).unwrap_or_default().into_iter().find(|g| g.kind == GateKind::AfterResult);
            match gate.map(|g| g.state) {
                Some(GateState::Approved) => {}
                Some(GateState::Rejected) => return Ready::Blocked,
                // not decided, or not made yet: the stage waits
                _ => ready = Ready::Held,
            }
        }
        ready
    }

    /// What a step answered: the final text of the latest run of its Task, read.
    fn step_answer(&self, p: &RunStep) -> Result<StepResult, String> {
        let text = p
            .task
            .as_deref()
            .and_then(|id| self.store.executions_of(id).ok())
            .and_then(|runs| runs.into_iter().last())
            .and_then(|e| e.result)
            .filter(|r| !r.trim().is_empty())
            .ok_or("the step gave no answer")?;
        steprun::parse_result(&text).map_err(|m| cut_text(&format!("the answer of the step does not fit the schema: {m}"), NOTE_MAX))
    }

    /// `{{prev}}`: what the steps of the stage before said.
    fn prev_for(&self, before: &RunStage, ctx: &RunCtx) -> String {
        let said: Vec<(String, Option<StepResult>)> = before
            .steps
            .iter()
            .map(|p| {
                let name = ctx.roles.iter().find(|r| r.id == p.role).map_or(p.role.clone(), |r| r.name.clone());
                (name, self.step_answer(p).ok())
            })
            .collect();
        steprun::prev_text(&said)
    }

    /// Starts a step: makes its Task (once), with the prompt built here, and runs it.
    #[allow(clippy::too_many_arguments)]
    fn launch_step(&self, root: &Task, run: &WorkflowRun, ctx: &RunCtx, stage: &RunStage, step: &RunStep, task_text: &str, prev: &str) -> Launch {
        let child = match self.store.task_of_run_step(&run.id, &stage.id, &step.id) {
            Ok(Some(t)) => t,
            Ok(None) => {
                let Some(role) = ctx.roles.iter().find(|r| r.id == step.role) else { return Launch::Failed("the role of the step is not in the workflow".into()) };
                let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(std::path::PathBuf::from);
                let (skills, missing) = steprun::read_skills(role.skills.as_deref().unwrap_or(&[]), self.store.dir(), home.as_deref());
                if !missing.is_empty() {
                    let _ = self.log.append(None, "wfrun.skills_missing", json!({ "run": run.id, "stage": stage.id, "step": step.id, "skills": missing }));
                }
                let filled = steprun::fill(task_text, &ctx.task, &ctx.ticket, prev);
                let prompt = steprun::step_prompt(role, &skills, &filled, "");
                // The Grant of the root Task, less its `before_run` gate: starting the run took that gate's place.
                let grant = root.grant.clone().map(|mut g| {
                    g.gates.retain(|k| *k != GateKind::BeforeRun);
                    g
                });
                let title = cut_text(&format!("{} / {} / {}", run.name, stage.name, role.name), 200);
                let new = NewTask { title, prompt, cwd: root.cwd.clone(), repo: root.repo.clone(), legacy: None, grant };
                let link = RunLink { run: run.id.clone(), stage: stage.id.clone(), step: step.id.clone() };
                match self.store.task_create_for(&new, None, Some(&link)) {
                    Ok(t) => {
                        self.announce("task.created", &t, None);
                        t
                    }
                    Err(e) => return Launch::Failed(cut_text(&format!("the task for the step could not be made: {e}"), NOTE_MAX)),
                }
            }
            Err(e) => return Launch::Failed(cut_text(&e, NOTE_MAX)),
        };
        if child.desired == TaskDesired::Cancelled {
            return Launch::Failed("the task of the step was cancelled".into());
        }
        match self.start_run(&ctx.start_for(&child.id), &ctx.runtime, Purpose::Step) {
            Ok(_) => Launch::Started,
            Err(e) => Launch::Failed(cut_text(&e.message, NOTE_MAX)),
        }
    }

    /// A stage (`step` none) or a step changed: written, then announced.
    fn set_at(&self, root: &Task, run: &WorkflowRun, stage: &str, step: Option<&str>, state: StepState, note: Option<&str>) {
        let done = match step {
            Some(p) => self.store.wfstep_set(&run.id, stage, p, state, note),
            None => self.store.wfstage_set(&run.id, stage, state, note),
        };
        if done.is_ok() {
            self.announce_run("wfrun.step", root, run, Some((stage, step, state)));
        }
    }

    /// Log and push one change of a run. The log holds ids, states and the stage and step ids (plain characters), never a prompt, an answer
    /// or a note. The push carries the run without its stages.
    pub(super) fn announce_run(&self, kind: &str, task: &Task, run: &WorkflowRun, at: Option<(&str, Option<&str>, StepState)>) {
        let mut data = json!({ "task": task.id, "title": task.title, "run": run.id, "state": run.state });
        if let Some((stage, step, state)) = at {
            data["stage"] = json!(stage);
            if let Some(p) = step {
                data["step"] = json!(p);
            }
            data["at"] = json!(state);
        }
        let _ = self.log.append(None, kind, data);
        let summary = WorkflowRun { stages: vec![], ..run.clone() };
        let event = Event::TaskEvent { kind: kind.into(), task: Box::new(without_prompt(task.clone())), execution: None, gate: None, plan: None, run: Some(Box::new(summary)) };
        self.watchers.lock().unwrap().retain(|w| w.send(event.clone()).is_ok());
    }
}
