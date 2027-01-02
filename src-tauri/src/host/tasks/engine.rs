//! The workflow engine (Phase 4, W2; docs/p4-workflow-spec.md section 4b; Linear IKE-146): a workflow the user starts is run, stage by stage,
//! as Tasks.
//!
//! - `wfrun.start` (from a client that said `desktop`) makes a root Task, which holds the user's words and the Grant, and a run with a row
//!   for every stage and step. How the steps run (runtime, model, environment, limits) and the workflow and roles as they are now are kept
//!   in memory (`RunCtx`): a host that restarts fails a run that was going, and nothing is continued by itself.
//! - `engine_pass` is one pass over a run. It reads where each step of the first stage that has not succeeded stands from the Task made for
//!   it, starts the steps the graph of the workflow says may start (`graph::ready`: all that leads to them is done), at most
//!   `max_parallel` at once, and moves on when every step of the stage has succeeded with an answer that fits the schema. It is
//!   idempotent and is called again when anything changes (`kick_for`), on a thread of its own, because a pass starts runs.
//! - A step is a Task under the Grant of the root Task (less its `before_run` gate: starting the run took its place), with the full prompt
//!   built here: the role, its skills, the step's task and what the stage before said. A step that fails, is cancelled, or answers in a shape
//!   that does not fit fails its stage and the run; steps not started are skipped and steps going are left to end. Nothing is retried.
//! - A stage may have a fix loop (W3): when its steps have all succeeded and some finding is a blocker or high, the fixer (a Role) gets the
//!   findings and fixes, and the steps run again in the next round, at most `max` times; blockers left after that end the stage as
//!   `defects_left`. A step has one Task for each round, and the fixer's Task is the step `.fix`.
//! - What follows the steps of a stage, and in which order, is the list the graph is drawn from (`graph::tail`).
//! - A stage may end in a gate (W3): a `stage` Gate made for the root Task, decided by the Desktop. A stage that is `manual` runs nothing: it
//!   waits for the Desktop to say it is done (`wfrun.stage_done`).
//!
//! Lock order: `sched` is taken before `starting`, always (the Plan engine's rule).
use super::*;
use super::bot_cancel::nothing_stopped;
use super::items::ItemDecider;
use crate::host::store::bot_cancel::Card;
use crate::host::audit::{Class, Signer};
use crate::host::graph;
use crate::host::run_nodes::node_at;
use crate::host::runtime::cut_text;
use crate::host::ceiling;
use crate::host::runtime::claude;
use crate::host::steprun::{self, StepResult};
use crate::host::store::{StopMark, STOP_REASON};
use super::column_rules::RuleLink;
use super::switch::{stop_cause, StopCause};
use crate::lang::tr;
use crate::host::workflow::{self as wf};
use crate::host::workflow::CHECK_FIXER;
pub(super) use crate::host::workflow::FIXER;
use crate::host_proto::RunState as WfState;
use std::collections::BTreeMap;

mod conditions;
pub(super) mod retries;
mod stage_checks;

pub(super) const TASK_MAX: usize = 16 * 1024;
const TICKET_MAX: usize = 200;
const NOTE_MAX: usize = 300;
/// What the user may write when a manual stage is done: it goes to the next stage as `{{prev}}`, so it may be longer, and have lines.
const HAND_NOTE_MAX: usize = 4096;
/// The note of a manual step the user closed with no words of their own.
const BY_HAND: &str = "done by hand";
/// The notes of a stage the user said no to: a run that ended on them has no failed step to run again.
const GATE_REJECTED: &str = "the user rejected the gate of the stage";
const GATE_BEFORE_REJECTED: &str = "the user rejected the gate of the stage before";
pub const PARALLEL_DEFAULT: u32 = 2;
pub const PARALLEL_MAX: u32 = 4;

/// How the steps of a run go, as `wfrun.start` gave it, and the workflow as it was then.
#[derive(Clone)]
pub(super) struct RunCtx {
    runtime: String,
    model: Option<String>,
    effort: Option<String>,
    account: Option<String>,
    env: BTreeMap<String, String>,
    env_remove: Vec<String>,
    permissions: Option<PermissionsArg>,
    limits: Option<LimitsArg>,
    max_parallel: usize,
    /// Role id to the repo agent its steps work as.
    agents: BTreeMap<String, String>,
    /// Role id to the `--mcp-config` of its steps: the MCP servers of the extension the workflow came with that the role names.
    mcp: BTreeMap<String, (String, Vec<String>)>,
    pub(super) workflow: Workflow,
    roles: Vec<Role>,
    task: String,
    ticket: String,
    /// The extension the workflow came with.
    extension: Option<String>,
    /// The Tasks a resumed run runs again (`wfrun_resume`): each gets a new Execution once, then leaves the set.
    retry: std::collections::BTreeSet<String>,
    /// Role id to what the run was built from (V2-2): the definition read at the start, or none when the Role had no record. One entry for each Role
    /// the run will launch; a Role missing from it fails its step (AC76). No step of the run reads a definition again (AC55).
    pub(super) defs: BTreeMap<String, AgentPin>,
}

impl RunCtx {
    /// How the run was started, for a run an extension's reaction to it starts (G3): the same settings, which passed the extension's
    /// permissions already. The variables fill in the `${VAR}`s of its requests too.
    pub(super) fn template(&self) -> WfRunStart {
        WfRunStart {
            runtime: Some(self.runtime.clone()),
            model: self.model.clone(),
            effort: self.effort.clone(),
            account: self.account.clone(),
            env: self.env.clone(),
            env_remove: self.env_remove.clone(),
            permissions: self.permissions.clone(),
            limits: self.limits.clone(),
            ..Default::default()
        }
    }

    /// The request of the step of `role_id` as the step will make it: the run's settings, the repo agent of the Role, the extension's MCP servers
    /// and the Role's own model and effort (the start, `launch_task`, the resume and both rule approvals use it, so a check never judges a different
    /// request from the one the step runs).
    pub(super) fn step_start(&self, task: &str, role_id: &str) -> ExecutionStart {
        let mut start = self.start_for(task);
        start.agent = self.agents.get(role_id).cloned();
        // the extension's MCP servers of the role: approved with the extension, so their tools need no asking in a headless step
        if let Some((cfg, names)) = self.mcp.get(role_id) {
            start.mcp_config = Some(cfg.clone());
            let p = start.permissions.get_or_insert_with(Default::default);
            p.allow.extend(names.iter().map(|n| format!("mcp__{n}")));
        }
        // a role's own model holds when the run names none and no repo agent stands for the role
        if start.model.is_none() && start.agent.is_none() {
            start.model = self.roles.iter().find(|r| r.id == role_id).and_then(|r| r.model.clone());
        }
        // the same for effort: the run's choice holds over a role's, and a bound repo agent keeps its own
        if start.effort.is_none() && start.agent.is_none() {
            start.effort = self.roles.iter().find(|r| r.id == role_id).and_then(|r| r.effort.clone());
        }
        start
    }

    fn start_for(&self, task: &str) -> ExecutionStart {
        ExecutionStart {
            task: task.into(),
            runtime: Some(self.runtime.clone()),
            mode: Some(RunMode::Headless),
            model: self.model.clone(),
            effort: self.effort.clone(),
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

/// Tests: the runs the engine's passes leave alone (see `engine_pass`). Run ids are unique, so tests running side by side do not meet.
#[cfg(test)]
pub(super) static PAUSED_RUNS: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Tests: a line for each pass that left a paused run alone.
#[cfg(test)]
pub(super) static SKIPPED_RUNS: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Who a start that names a Việc is for (V1-5, V1-8): the Desktop that gave it, or the column rule whose trigger it is (`column_rules.rs` makes the
/// second, nothing else does). The first is what `wfrun_start_item` passes; the second links under a compare of its own, not the Desktop's check.
pub(super) enum StartLink<'a> {
    Desktop(&'a ItemDecider),
    Rule(&'a RuleLink),
}

/// What a pass found about a step it wanted to start.
enum Launch {
    Started,
    Failed(String),
    /// The step is not started now and is not failed: the host is stopped (V1-7), could not read whether it is, or has no place for it (V3-4).
    /// The step stays `pending`.
    Wait,
}

/// Whether the stage may start, as far as the gates of the stage before say.
enum Ready {
    Yes,
    Held,
    /// The user rejected a gate on the result of a step of the stage before.
    Blocked,
}

/// The ids of the nodes of `w`'s graph that may start now that the rows of the run say what they do. Done is: every node of a stage
/// that succeeded or was passed over; in stage `si`, the one in hand, a step that succeeded and the fork and the join around steps in parallel.
/// Asked only while a step of the stage is pending; a `full` stage, one with as many steps going as the run allows, may start none.
fn may_start(w: &Workflow, stages: &[RunStage], si: usize, full: bool) -> Vec<String> {
    if full || !stages[si].steps.iter().any(|p| p.state == StepState::Pending) {
        return vec![];
    }
    let done = |n: &GraphNode| {
        stages.iter().find(|s| s.id == n.stage).is_some_and(|s| {
            s.state == StepState::Succeeded
                || s.passed_over
                || s.id == stages[si].id
                    && match n.kind {
                        NodeKind::Agent => s.steps.iter().any(|p| p.state == StepState::Succeeded && n.id == format!("{}:{}", s.id, p.id)),
                        kind => matches!(kind, NodeKind::Fork | NodeKind::Join),
                    }
        })
    };
    graph::ready(&graph::graph_of(w), &done).into_iter().map(|n| n.id.clone()).collect()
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

impl Tasks {
    /// The user starts a workflow. The run starts at once and goes on without the client.
    pub fn wfrun_start(&self, a: &WfRunStart, client: &str) -> Result<WorkflowRun, ErrorBody> {
        if client != CLIENT_DESKTOP {
            return Err(err(ErrorCode::Forbidden, "a workflow is started by the Desktop"));
        }
        self.wfrun_start_by(a, &Decider::by(client)).map_err(ErrorBody::from)
    }

    /// Everything of `wfrun.start` but the check of the client: the extension, Grant, env and path checks are here, so every way to start a run
    /// has them. `by` is who decided: `desktop`, or the channel (`discord`) the user approved on, with a code the host checked; with the queue
    /// the run waited in, if it did. The run's Tasks are decided as the run is (IKE-223).
    pub(super) fn wfrun_start_by(&self, a: &WfRunStart, by: &Decider) -> Result<WorkflowRun, StartError> {
        self.wfrun_start_with(a, by, None)
    }

    /// `wfrun_start_by` with the record's `Signer` already taken by a caller that holds a lock of its own (the extension's `started_by`): the key
    /// store is then not asked again under that lock.
    pub(super) fn wfrun_start_with(&self, a: &WfRunStart, by: &Decider, signer: Option<crate::host::audit::Signer>) -> Result<WorkflowRun, StartError> {
        self.wfrun_start_in(a, by, signer, None, None)
    }

    /// `wfrun.start` that names a Việc (V1-5): the Desktop that proved its key, and no one else. It checks the Việc, makes the run and links the
    /// run's root to the Việc in one command (see `wfrun_start_in`). One non-test caller, the `wfrun.start` arm of `server.rs` (a scan test holds it).
    pub fn wfrun_start_item(&self, a: &WfRunStart, by: &ItemDecider) -> Result<WorkflowRun, ErrorBody> {
        self.item_check(by, false)?;
        // a start of a use only (V2-4) has no Việc: the one `match` of `wfrun_start_in` decides what a start with neither is, and this reads no use
        if let Some(i) = &a.item {
            super::items::id_ok(i)?;
        }
        self.wfrun_start_in(a, &Decider::by(by.by()), None, Some(StartLink::Desktop(by)), None).map_err(ErrorBody::from)
    }

    /// The one start of a run. `link` is the Desktop that gave a Việc, or the column rule whose move this is: only then may `a.item` be set. Every
    /// other caller (a monitor, a reaction, the API, the phone, a Plan) passes none, and a start that carries an id is refused for them here, in one
    /// place. A rule's link is for the one Việc its trigger names, and holds only if the rule's compare does (see below and `rule_expect_in`).
    /// `bound` is the content a monitor rule was approved on (V2-1, AC36): the run is refused unless the workflow and roles it is built from hash to it,
    /// as a column rule's link is (its own content); every other start passes none.
    pub(super) fn wfrun_start_in(&self, a: &WfRunStart, by: &Decider, signer: Option<crate::host::audit::Signer>, link: Option<StartLink<'_>>, bound: Option<&str>) -> Result<WorkflowRun, StartError> {
        // The one place a use is decided (V2-4, 18.1 decisions 3 and 4): every caller but the proven Desktop meets the one refusal, and the check of the
        // use comes before the fence and the audit key, so a refused use start asks no key store and writes nothing.
        let (item, pin) = match (a.item.as_deref(), a.workflow_use.as_deref(), link.as_ref()) {
            (None, None, None) => (None, None),
            (Some(i), None, Some(StartLink::Rule(r))) if r.expect().item != i => return Err(StartError::from(err(ErrorCode::Forbidden, crate::lang::tr("quy tắc cột chỉ giao Việc đã kích hoạt nó", "a column rule gives only the Việc that triggered it")))),
            (Some(i), None, Some(l)) => (Some((i, l)), None),
            (Some(_), None, None) => return Err(StartError::from(err(ErrorCode::Forbidden, crate::lang::tr("chỉ Desktop đã được chấp nhận mới giao được Việc", "only an accepted Desktop may give a Việc")))),
            (None, None, Some(_)) => return Err(StartError::from(bad("a start that links names a Việc or a use"))),
            (i, Some(u), Some(l @ StartLink::Desktop(_))) => (i.map(|i| (i, l)), Some(self.use_start_check(u, a)?)),
            (_, Some(_), _) => return Err(StartError::from(err(ErrorCode::Forbidden, crate::lang::tr("chỉ Desktop đã được chấp nhận mới chạy được từ một cách dùng quy trình", "only an accepted Desktop may start from a use")))),
        };
        // the run works in the canonical spelling the filter checked, and its Grant holds the canonical `dirs` (decision 7)
        let pinned;
        let a = match &pin {
            Some(p) => {
                pinned = WfRunStart { cwd: p.cwd.clone(), grant: a.grant.clone().map(|g| Grant { dirs: p.dirs.clone(), ..g }), ..a.clone() };
                &pinned
            }
            None => a,
        };
        self.refuse_unattended(&by.by, "workflow run")?;
        // The record's key, after the fence check and before anything is made (docs/v1-2-audit-spec.md 9.9): a start is refused while the record
        // cannot be kept, so no root Lượt giao and no run is made then.
        let signer = match signer {
            Some(s) => s,
            None => self.audit_signer(Class::Refused)?,
        };
        if self.host.is_stopping() {
            return Err(StartError::from(err(ErrorCode::HostStopping, "the host is stopping")));
        }
        let found = self.workflow_held(&a.workflow)?;
        let workflow = found.workflow.clone();
        let job = a.task.trim();
        if job.is_empty() || job.len() > TASK_MAX {
            return Err(StartError::from(bad(format!("the task is 1 to {TASK_MAX} bytes"))));
        }
        let ticket = a.ticket.trim();
        if ticket.len() > TICKET_MAX || ticket.chars().any(|c| c.is_control()) {
            return Err(StartError::from(bad(format!("the ticket is one line of up to {TICKET_MAX} bytes"))));
        }
        let path = std::path::Path::new(&a.cwd);
        if a.cwd.is_empty() || a.cwd.len() > 4096 || !path.is_absolute() || path.components().any(|x| matches!(x, std::path::Component::ParentDir)) {
            return Err(StartError::from(bad("the folder of the steps is an absolute path without .. (at most 4096 bytes)")));
        }
        // The one read of the definitions (V2-2, 14.3): for every start, by hand included. A read that fails refuses the start; it is never "no
        // definition" (AC45). The same read is hashed for a rule's compare, checked for availability, composed with the request, written into the
        // snapshot, recorded on each Execution and turned into the flags of each process (AC55).
        let read = match self.start_read(&found) {
            Ok(r) => r,
            Err(r) => return Err(self.def_refusal(&r, &workflow.id, &by.by)),
        };
        // S2 (V1-8): what a column rule runs is what its owner approved: the workflow and roles this run is built from (its snapshot is taken from these
        // very values) must hash to the approved content, so a library change after the approval never reaches the run.
        let approved = match item {
            Some((_, StartLink::Rule(r))) => Some(r.expect().content.as_str()),
            _ => bound,
        };
        // an approval that bound no content (an empty one) never holds: the same fail-closed reading as a content that could not be hashed
        if let Some(want) = approved
            && (want.is_empty() || read.hash != want)
        {
            return Err(StartError::from(err(ErrorCode::Exists, crate::host::store::RULE_REVOKED)));
        }
        let used = wf::roles_used(&workflow);
        let now: BTreeMap<String, Option<AgentNow>> = used.iter().map(|r| (r.clone(), read.now.get(r).cloned())).collect();
        let ctx = match self.run_ctx(a, workflow.clone(), read.roles, job, ticket, &now, &used, At::Start) {
            Ok(c) => c,
            Err(CtxError::Body(e)) => return Err(e.into()),
            Err(CtxError::Refused(r)) => return Err(self.def_refusal(&r, &workflow.id, &by.by)),
        };
        if let Some(g) = &a.grant {
            grant::validate(g).map_err(|m| bad(format!("the grant is not sound: {m}")))?;
        }
        // The start lock, only for a start that links: the check of the Việc, the root and the link are one step no close or move slips into. It is
        // let go before `cancel_task` (which takes it) and before `announce_run` (the reactions it calls may start runs).
        let mut held = item.map(|_| self.starting.lock().unwrap_or_else(|e| e.into_inner()));
        match item {
            // a key removed while this waited does not write
            Some((i, StartLink::Desktop(d))) => {
                self.item_check(d, false)?;
                self.item_start_gate(i)?;
                self.item_run_gate(i)?;
            }
            // S1 (V1-8): the rule's compare under the lock and BEFORE the root is made, so a refusal leaves no Task; the insert repeats it. Two rules'
            // starts are serialized here, and the second meets the first's run in the hour's count or the folder.
            Some((i, StartLink::Rule(r))) => {
                if let Some(text) = self.store.rule_expect(r.expect()).map_err(from_store)? {
                    return Err(StartError::from(err(ErrorCode::Exists, text)));
                }
                self.item_start_gate(i).map_err(|_| err(ErrorCode::Exists, crate::host::store::RULE_GATE))?;
            }
            // a use with no Việc: a key removed while this waited does not write either (S4)
            None => {
                if let Some(StartLink::Desktop(d)) = link.as_ref() {
                    self.item_check(d, false)?;
                }
            }
        }
        let what = if ticket.is_empty() { job.lines().next().unwrap_or("").trim() } else { ticket };
        let title = cut_text(&format!("{}: {what}", workflow.name), 200);
        let root = self.create_by(&NewTask { title, prompt: job.to_string(), cwd: a.cwd.clone(), repo: None, legacy: None, grant: a.grant.clone() }, by)?;
        #[cfg(test)]
        if let Some(f) = self.column_rules.after_root.lock().unwrap_or_else(|e| e.into_inner()).take() {
            f();
        }
        // What can be checked now is, so that a run that could never start is not made: the steps compose with the Grant. A Role with no record is
        // sampled as it always was; a Role with a definition by the request its step will make after the ceiling, so a model the ceiling sets that the
        // Grant refuses refuses the start and not a step later (AC53).
        if let Some(g) = &root.grant {
            let mut samples: Vec<ExecutionStart> = vec![];
            if ctx.defs.is_empty() || ctx.defs.values().any(|p| p.def.is_none()) {
                samples.push(ctx.start_for(&root.id));
            }
            for d in ctx.defs.values().filter_map(|p| p.def.as_ref().map(|d| (&p.role, d))) {
                if let Ok(out) = ceiling::within(&d.1.limits, &ctx.step_start(&root.id, d.0), &ctx.runtime, RunMode::Headless) {
                    samples.push(out);
                }
            }
            for sample in &samples {
                if let Err(m) = grant::compose(&root, g, sample, &ctx.runtime, RunMode::Headless) {
                    drop(held.take());
                    let _ = self.cancel_task(&root.id);
                    return Err(StartError::from(bad(format!("the steps would not be allowed by the grant: {m}"))));
                }
            }
        }
        // the definitions the run was built from go into the snapshot only when there are some: with none the bytes are what they always were (AC39)
        let mut snap = json!({ "workflow": ctx.workflow, "roles": ctx.roles });
        // and the kind of the record only for a graph: a resume takes a condition from no stage chain
        if found.graph {
            snap["graph"] = json!(true);
        }
        let kept: BTreeMap<&String, Value> = ctx.defs.values().filter_map(|p| p.def.as_ref().map(|d| (&p.role, json!({ "version": d.version, "limits": d.limits })))).collect();
        if !kept.is_empty() {
            snap["agents"] = json!(kept);
        }
        let snapshot = serde_json::to_string(&snap).map_err(|e| err(ErrorCode::Internal, e.to_string()))?;
        let defs: Vec<AgentPin> = ctx.defs.values().cloned().collect();
        let stages: Vec<crate::host::store::RunStageSeed> = workflow
            .stages
            .iter()
            .map(|s| crate::host::store::RunStageSeed { id: s.id.clone(), name: s.name.clone(), manual: s.mode == StageMode::Manual, steps: s.steps.iter().map(|p| (p.id.clone(), p.role.clone())).collect() })
            .collect();
        let settings = RunSettings {
            permissions: a.permissions.clone(),
            limits: a.limits.clone(),
            model: a.model.clone(),
            effort: a.effort.clone(),
            runtime: Some(ctx.runtime.clone()),
            max_parallel: Some(ctx.max_parallel as u32),
            agents: a.agents.clone(),
            extension: ctx.extension.clone(),
            unkept: !a.env.is_empty() || !a.env_remove.is_empty() || a.account.is_some(),
        };
        let settings = serde_json::to_string(&settings).unwrap_or_default();
        let link_row = item.map(|(i, l)| match l {
            StartLink::Desktop(d) => crate::host::store::RunItemLink { item: i, by: d.by(), decider_id: d.id(), rule: None },
            // the link is the rule's: its `by` is `rule:<id>` and its decider id the rule id
            StartLink::Rule(r) => crate::host::store::RunItemLink { item: i, by: &by.by, decider_id: &r.expect().rule, rule: Some(r.expect()) },
        });
        let run = match self.store.wfrun_create_in(&crate::host::store::NewRun { workflow_id: &workflow.id, name: &workflow.name, snapshot: &snapshot, task_id: &root.id, ticket, decided_by: &by.by, origin: by.origin.as_deref(), settings: &settings, stages: &stages }, link_row.as_ref(), &defs, pin.as_ref().map(|p| (p.id.as_str(), p.version)), &signer) {
            Ok(r) => r,
            Err(e) => {
                drop(held.take());
                let _ = self.cancel_task(&root.id);
                // a use that was saved or deleted between the check and the run's transaction: the root is cancelled, nothing else is made (AC135)
                if e == crate::host::store::workflow_uses::USE_CHANGED {
                    return Err(StartError::from(err(ErrorCode::Exists, crate::lang::tr("cách dùng quy trình đã đổi; hãy xem lại", "the use changed; look again"))));
                }
                if e == crate::host::store::RUN_GOING {
                    return Err(StartError::from(Self::item_run_refusal()));
                }
                // a definition that changed between the read and the run's transaction: the root is made and is cancelled, as every refusal there is
                if e == crate::host::store::DEF_CHANGED {
                    return Err(self.def_refusal(&Refusal::changed(None), &workflow.id, &by.by));
                }
                return Err(StartError::from(from_store(e)));
            }
        };
        drop(held.take());
        self.audit_flush(&signer);
        let cause = match item {
            Some((_, StartLink::Rule(r))) => r.cause(),
            _ => None,
        };
        if let Some((i, _)) = item {
            self.item_event_caused("item.linked", i, json!({ "item": i, "task": root.id }), cause);
        }
        // In memory before the first pass: a pass that runs the moment the run starts must find it.
        self.wf_runs.lock().unwrap().insert(run.id.clone(), ctx);
        self.announce_run("wfrun.started", &root, &run, None, cause);
        self.kick_run(&run.id);
        Ok(run)
    }

    /// How the steps of a run go, checked: against the extension the workflow came with as it is now (Phase 6, G1), and the runtime, effort
    /// and agents asked for. For a start and for a run that goes on.
    ///
    /// V2-2 (14.1 decision 13): the start read `now` (one entry for each Role in `check`, none for a Role with no record) is a required argument, and
    /// the check of the definitions is the last thing it does, so the map of pins it leaves in `ctx.defs` is what every step runs from and a run is
    /// never built without the check. `cwd` is `a.cwd`: the folder the words of the request are judged against.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn run_ctx(&self, a: &WfRunStart, workflow: Workflow, roles: Vec<Role>, job: &str, ticket: &str, now: &BTreeMap<String, Option<AgentNow>>, check: &[String], at: At) -> Result<RunCtx, CtxError> {
        // the one way every start and every "Chạy tiếp" goes: where no check runs, a stage must never read checked
        if self.checks_off() {
            wf::checks_not_run(&workflow).map_err(|m| CtxError::from(bad(m)))?;
        }
        // asked again here: the record or the snapshot may have been changed under the host
        wf::conditions_ok(&workflow.stages).map_err(|m| CtxError::from(bad(m)))?;
        wf::retries_ok(&workflow.stages).map_err(|m| CtxError::from(bad(m)))?;
        // a workflow that came with an extension runs within what the user approved for it
        let ext = self.store.extensions().map_err(from_store)?.into_iter().find(|e| e.workflows.contains(&workflow.id));
        if let Some(ext) = &ext {
            wf::within_extension(a.permissions.as_ref(), &ext.permissions).map_err(|e| err(ErrorCode::Forbidden, e))?;
            if a.grant.is_some() {
                return Err(err(ErrorCode::Forbidden, "an extension's workflow runs under the permissions approved for it, not a Grant").into());
            }
            if let Some(k) = a.env.keys().find(|k| !ext.permissions.env.contains(k)) {
                return Err(err(ErrorCode::Forbidden, format!("the extension did not ask for the variable {k}")).into());
            }
        }
        // the MCP servers of the extension, for the steps of a role that names them (G2)
        let mcp: BTreeMap<String, (String, Vec<String>)> = ext
            .as_ref()
            .map(|e| {
                let names = |r: &Role| e.mcp.iter().filter(|s| r.mcp.contains(&s.name)).map(|s| s.name.clone()).collect();
                roles.iter().filter_map(|r| wf::step_mcp_config(&e.mcp, r).map(|c| (r.id.clone(), (c, names(r))))).collect()
            })
            .unwrap_or_default();
        let mut ctx = RunCtx {
            mcp,
            runtime: a.runtime.clone().unwrap_or_else(|| "claude".into()),
            model: a.model.clone(),
            effort: a.effort.clone(),
            account: a.account.clone(),
            env: a.env.clone(),
            env_remove: a.env_remove.clone(),
            permissions: a.permissions.clone(),
            limits: a.limits.clone(),
            max_parallel: a.max_parallel.unwrap_or(PARALLEL_DEFAULT).clamp(1, PARALLEL_MAX) as usize,
            agents: a.agents.clone(),
            workflow,
            roles,
            task: job.to_string(),
            ticket: ticket.to_string(),
            extension: ext.map(|e| e.id),
            retry: Default::default(),
            defs: BTreeMap::new(),
        };
        if ctx.runtime == "terminal" || self.registry.caps(&ctx.runtime).is_none() {
            return Err(bad(format!("no runtime {} to run the steps on", ctx.runtime)).into());
        }
        if a.effort.as_deref().is_some_and(|e| e.is_empty() || e.len() > 20 || !e.chars().all(|c| c.is_ascii_alphanumeric())) {
            return Err(bad("the effort is one plain word").into());
        }
        if a.agents.len() > wf::ROLES_MAX || a.agents.iter().any(|(r, n)| !wf::plain_id(r) || !wf::plain_word(n)) {
            return Err(bad("an agent is one plain word, for a role id").into());
        }
        if !a.agents.is_empty() && !matches!(ctx.runtime.as_str(), "claude" | "fake") {
            return Err(bad(format!("the {} runtime does not work as a repo agent", ctx.runtime)).into());
        }
        ctx.defs = self.agents_check(&ctx, now, check, &a.cwd, at).map_err(CtxError::Refused)?;
        Ok(ctx)
    }

    /// The ceiling check of a rule at its approval (V2-2, AC52): the rule's request, built as its start builds it, composed with the ceiling of each
    /// Role of its workflow that is available, on the one read the approval stores. A definition that is not available does not refuse an approval
    /// (the start does); the look of a monitor before a start composes at `At::Start`, with the availability. An error of `run_ctx` that is not about a definition is not judged earlier than today: the check is skipped.
    pub(super) fn rule_check(&self, w: &Workflow, read: &StartRead, start: &WfRunStart, at: At) -> Result<(), Refusal> {
        let used = wf::roles_used(w);
        let now: BTreeMap<String, Option<AgentNow>> = used.iter().map(|r| (r.clone(), read.now.get(r).cloned())).collect();
        match self.run_ctx(start, w.clone(), read.roles.clone(), "", "", &now, &used, at) {
            Err(CtxError::Refused(r)) => Err(r),
            _ => Ok(()),
        }
    }

    /// The check of the definitions of the Roles in `roles` against the request each step will make (V2-2, 14.4), from the one start read `now`:
    /// availability (a start needs `available`; an approval composes only an available record), then the ceiling (`ceiling::within`), then the words
    /// of what the process would be given (`claude::check_request`, with the folder `cwd`), then the bound repo agent. The first refusal refuses the
    /// whole workflow (D24). What comes back is one pin for each Role: its definition, or none for a Role with no record. Called by `run_ctx` only.
    fn agents_check(&self, ctx: &RunCtx, now: &BTreeMap<String, Option<AgentNow>>, roles: &[String], cwd: &str, at: At) -> Result<BTreeMap<String, AgentPin>, Refusal> {
        let mut pins = BTreeMap::new();
        for role in roles {
            // a Role the read does not hold is unreadable, never "no definition"
            let Some(entry) = now.get(role) else { return Err(Refusal::unreadable(Some(role))) };
            let Some(n) = entry else {
                pins.insert(role.clone(), AgentPin { role: role.clone(), def: None });
                continue;
            };
            if n.state != AgentState::Available {
                if at == At::Approval {
                    continue;
                }
                return Err(Refusal::state(role, n.version, n.state));
            }
            let out = ceiling::within(&n.limits, &ctx.step_start("", role), &ctx.runtime, RunMode::Headless).map_err(|o| Refusal::ceiling(role, n.version, o))?;
            if ctx.runtime == "claude" {
                let real = std::fs::canonicalize(cwd).unwrap_or_else(|_| std::path::PathBuf::from(cwd));
                let p = out.permissions.clone().unwrap_or_default();
                claude::check_request(out.model.as_deref(), p.mode.as_deref(), &p.allow, &p.deny, Some((std::path::Path::new(cwd), &real))).map_err(|e| Refusal::from_check(role, Some(n.version), e))?;
                // a repo agent bound to the Role must be one the host reads, and a ceiling's model is not set beside it (14.1 decision 11)
                if let Some(name) = ctx.agents.get(role)
                    && (n.limits.ceiling.model.is_some() || claude::agentfile::inline_pinned(cwd, name).is_none())
                {
                    return Err(Refusal::agent_file(role, n.version));
                }
            }
            pins.insert(role.clone(), AgentPin { role: role.clone(), def: Some(PinnedDef { version: n.version, ran: n.version, hash: n.hash.clone(), limits: n.limits.clone() }) });
        }
        Ok(pins)
    }

    /// The user lets a run that failed or was cancelled go on (IKE-233), from the Desktop only. The stages that succeeded stand; from the
    /// first that did not, every step that did not succeed runs again: a step that had a Task gets a new Execution of it, in a new session,
    /// with the same prompt. The steps run as the run kept it (the workflow and roles as they were, the settings it started with), and the
    /// extension the workflow came with is asked again as it is now. A run started with variables (to set or to remove) or an account cannot
    /// go on: the host never kept them. Nor can a run the user stopped with a "no" (a rejected gate) or that ended with defects left: it has no failed step.
    pub fn wfrun_resume(&self, id: &str, client: &str) -> Result<WorkflowRun, ErrorBody> {
        if client != CLIENT_DESKTOP {
            return Err(err(ErrorCode::Forbidden, "a run goes on from the Desktop"));
        }
        // the record's key before `sched` (9.9): a resume is a start, refused while the record cannot be kept
        let signer = self.audit_signer(Class::Refused)?;
        let _one_pass = self.sched.lock().unwrap_or_else(|e| e.into_inner());
        if self.host.is_stopping() {
            return Err(err(ErrorCode::HostStopping, "the host is stopping"));
        }
        let run = self.wfrun_get(id)?;
        // V1-7 (PM P1): while the host is stopped a run that is not by hand does not resume, and keeps its decider; after re-arm it does
        self.refuse_stopped(&run.decided_by, "resume")?;
        // a resume is a start: refused whole when the Việc of the run's root is parked, closed or has no repo (V1-1, G6), not step by step
        self.item_start_refusal(&run.task_id)?;
        if !matches!(run.state, WfState::Failed | WfState::Cancelled) {
            return Err(err(ErrorCode::Exists, format!("run {id} is {}: only a run that failed or was cancelled goes on", run.state.as_str())));
        }
        let s = run.settings.clone().unwrap_or_default();
        if s.runtime.is_none() {
            return Err(bad("this run began before the host kept how its steps run: start it again"));
        }
        if s.unkept {
            return Err(bad("this run was started with variables or an account, which the host does not keep: start it again"));
        }
        let Some(si) = run.stages.iter().position(|st| st.state != StepState::Succeeded && !st.passed_over) else {
            return Err(bad("every stage of this run succeeded"));
        };
        let broken = &run.stages[si];
        if broken.state == StepState::DefectsLeft || matches!(broken.note.as_deref(), Some(GATE_REJECTED | GATE_BEFORE_REJECTED)) {
            return Err(bad("this run ended on a rejected gate or with defects left: there is no failed step to run again. Start it again"));
        }
        // a decision further on was given for what was done before it. One is there only when a stage that was passed over can no longer be
        // read as that, and starting there would put new work under it
        for later in &run.stages[si + 1..] {
            if self.store.gate_stage_get(&run.id, &later.id).map_err(from_store)?.is_some_and(|g| g.state != GateState::Pending) {
                return Err(bad(tr("Lần chạy này không chạy tiếp được: đã có quyết định duyệt ở giai đoạn sau chỗ phải chạy lại. Hãy bắt đầu một lần chạy mới.", "This run cannot go on: a later stage already has a decision. Start a new run.")));
            }
        }
        #[derive(serde::Deserialize)]
        struct Kept {
            workflow: Workflow,
            roles: Vec<Role>,
            /// Built from a graph; absent: from a stage chain.
            #[serde(default)]
            graph: bool,
            /// The definitions the run was built from (V2-2); absent in a run made before, or with none.
            #[serde(default)]
            agents: BTreeMap<String, KeptAgent>,
        }
        let kept: Kept = serde_json::from_str(&self.store.wfrun_snapshot(id).map_err(from_store)?).map_err(|_| bad("the workflow this run kept cannot be read: start it again"))?;
        if !kept.graph {
            wf::takes_no_condition(&kept.workflow).map_err(bad)?;
        }
        let root = self.task(&run.task_id)?;
        let a = WfRunStart {
            workflow: kept.workflow.id.clone(),
            task: root.prompt.clone(),
            ticket: run.ticket.clone(),
            cwd: root.cwd.clone(),
            runtime: s.runtime.clone(),
            model: s.model.clone(),
            effort: s.effort.clone(),
            permissions: s.permissions.clone(),
            limits: s.limits.clone(),
            agents: s.agents.clone(),
            max_parallel: s.max_parallel,
            ..Default::default()
        };
        // A resume is a start (AC44): the definitions of the Roles of the stages that run again are read once, and the run goes on only when each is as
        // it began, or still has none. The check composes the limits the run kept; the Executions it makes record the version the run began under.
        let again: Vec<String> = {
            let ids: Vec<&String> = run.stages[si..].iter().map(|st| &st.id).collect();
            let stages = kept.workflow.stages.iter().filter(|st| ids.contains(&&st.id));
            let mut roles: Vec<String> = vec![];
            for r in stages.flat_map(|st| st.steps.iter().map(|p| &p.role).chain(st.fix_loop.iter().map(|f| &f.fixer))) {
                if !roles.contains(r) {
                    roles.push(r.clone());
                }
            }
            roles
        };
        let wid = kept.workflow.id.clone();
        let now = match self.resume_read(&again, &kept.agents) {
            Ok(n) => n,
            Err(r) => return Err(self.def_refusal(&r, &wid, CLIENT_DESKTOP).into()),
        };
        let began: BTreeMap<String, u32> = kept.agents.iter().map(|(r, k)| (r.clone(), k.version)).collect();
        let mut ctx = match self.run_ctx(&a, kept.workflow, kept.roles, &a.task, &a.ticket, &now, &again, At::Start) {
            Ok(c) => c,
            Err(CtxError::Body(e)) => return Err(e),
            Err(CtxError::Refused(r)) => return Err(self.def_refusal(&r, &wid, CLIENT_DESKTOP).into()),
        };
        for p in ctx.defs.values_mut() {
            if let Some(d) = p.def.as_mut() {
                d.ran = began.get(&p.role).copied().unwrap_or(d.version);
            }
        }
        if ctx.extension != s.extension {
            return Err(err(ErrorCode::Forbidden, "the extension this workflow came with is not there as it was: start the run again"));
        }
        // The Tasks to run again: of the steps that did not succeed, and the fixer of the round, unless what it gave holds. None may be going:
        // a cancelled run's processes may still be going away.
        let mut retry = vec![];
        // any Execution of the run, a check fixer's too: two agents must not write in one folder. A check still being stopped too: the stage
        // would join it and read it as stopped.
        if self.store.run_going(id).map_err(from_store)? || self.stage_checks_stopping(id).map_err(from_store)? {
            return Err(err(ErrorCode::Exists, "a step of this run is still stopping: try again in a moment"));
        }
        // a check fixer is never run again: its checks are asked again, and it has used its round
        for st in &run.stages[si..] {
            let fixer = self.store.task_of_run_step(id, &st.id, FIXER, st.round).map_err(from_store)?;
            let steps = st.steps.iter().filter(|p| p.state != StepState::Succeeded).filter_map(|p| p.task.as_deref().and_then(|t| self.task(t).ok()));
            for t in steps.chain(fixer) {
                if !(t.observed == TaskObserved::Succeeded && self.answer_of(&t.id).is_ok()) {
                    retry.push(t);
                }
            }
        }
        let stages: Vec<String> = run.stages[si..].iter().map(|st| st.id.clone()).collect();
        let defs: Vec<AgentPin> = ctx.defs.values().cloned().collect();
        let resumed = match self.store.wfrun_resume(id, &[WfState::Failed, WfState::Cancelled], &stages, client, &defs, &signer) {
            Ok(done) => done,
            Err(e) if e == crate::host::store::DEF_CHANGED => return Err(self.def_refusal(&Refusal::changed(None), &wid, CLIENT_DESKTOP).into()),
            Err(e) if e == crate::host::store::RUN_GOING => return Err(Self::item_run_refusal()),
            Err(e) => return Err(from_store(e)),
        };
        if !resumed {
            return Err(err(ErrorCode::Exists, format!("run {id} is going already")));
        }
        self.audit_flush(&signer);
        // a step the cancel stopped is the user's work again
        for t in retry.iter().filter(|t| t.desired == TaskDesired::Cancelled) {
            let observed = observe(TaskDesired::Active, &self.store.executions_of(&t.id).unwrap_or_default());
            if self.store.task_set(&t.id, Some(TaskDesired::Active), Some(observed)).is_ok()
                && let Ok(t) = self.task(&t.id)
            {
                self.announce("task.updated", &t, None);
            }
        }
        ctx.retry = retry.into_iter().map(|t| t.id).collect();
        self.reaction_resumed(id, ctx.template(), &run.decided_by);
        // in memory before the pass, as at a start
        self.wf_runs.lock().unwrap().insert(id.to_string(), ctx);
        let run = self.wfrun_get(id)?;
        // only the Desktop gets here: the kind says who decided
        self.announce_run("wfrun.resumed", &root, &run, Some((&stages[0], None, StepState::Pending)), None);
        self.kick_run(id);
        Ok(run)
    }

    pub fn wfrun_get(&self, id: &str) -> Result<WorkflowRun, ErrorBody> {
        self.store.wfrun_get(id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no run {id}")))
    }

    pub fn wfrun_list(&self, q: &WfRunList) -> Result<Vec<WorkflowRun>, ErrorBody> {
        self.store.wfruns_list(q.workflow.as_deref(), q.state, q.limit.unwrap_or(50)).map_err(from_store)
    }

    /// Stops a run (from the Desktop on the wire, `roles.rs`; the chat's "stop" too): the steps that have not started will not, and the runs that
    /// are going are cancelled. A run that has ended stays as it ended.
    pub fn wfrun_cancel_by(&self, id: &str, by: &str) -> Result<WorkflowRun, ErrorBody> {
        self.wfrun_end(id, by, None)?;
        self.wfrun_get(id)
    }

    /// The one end of a running run by a cancel. With no mark it is the owner's (`wfrun_cancel_by`): an error when the run is not there or has ended
    /// already. With a mark it is the kill switch's sweep (V1-7): the order is reversed so one unreadable row cannot make the stop permanent. The
    /// cancel by id comes first and needs no read of the run; the steps' and Tasks' clean-up, which reads it, is best effort for the owner's cancel;
    /// for the sweep a step that could not be cleaned up (its agent may still go) is `Err`, so the run is counted failed and not ended (S-M1);
    /// `Ok(false)` is a run the sweep must leave (it ended meanwhile, was linked or the host was re-armed). The mark takes the stop-class
    /// signer, which goes through an unusable key.
    pub(super) fn wfrun_end(&self, id: &str, by: &str, mark: Option<StopMark<'_>>) -> Result<bool, ErrorBody> {
        self.wfrun_end_of(id, by, mark, None)
    }

    /// `wfrun_end`, also for a card of the bot (`card`: what it showed, and who pressed; never with a mark). With a card a run that is not
    /// going is `Ok(false)`, after the stop of the open steps of a cancelled one was asked once more, and no row is written for it.
    pub(super) fn wfrun_end_of(&self, id: &str, by: &str, mark: Option<StopMark<'_>>, card: Option<(&str, &ItemDecider)>) -> Result<bool, ErrorBody> {
        // a stop is written even with the key unusable (unchained); the key is asked before `sched` (9.9)
        let by_stop = mark.is_some();
        let s = if by_stop || card.is_some() { self.stop_signer() } else { self.audit_signer(Class::Stop)? };
        let _one_pass = self.sched.lock().unwrap_or_else(|e| e.into_inner());
        // asked again once the lock is held: a key removed while this waited must not write
        if let Some((_, desktop)) = card {
            self.item_check(desktop, false)?;
        }
        let held = |e: ErrorBody| if card.is_some() { nothing_stopped(e) } else { e };
        let before = if mark.is_some() {
            None
        } else {
            let run = self.wfrun_get(id).map_err(held)?;
            Some(run)
        };
        let pressed = card.map(|(shown, desktop)| Card { shown, decider_id: desktop.id() });
        let done = self.store.wfrun_cancel_marked(id, by, mark, &s, pressed.as_ref()).map_err(|m| held(from_store(m)))?;
        if !done.ended {
            return match before {
                // a cancel again, on a cancelled run that still has an agent: its stop is asked once more
                Some(run) if run.state == WfState::Cancelled && !self.store.task_ids_open_of_run(id).is_ok_and(|open| open.is_empty()) => {
                    // for a card nothing of the run was stopped by this press: it had ended
                    self.cleanup_result(self.cancel_open_of_run(id, &[])).map(|asked| asked && card.is_none())
                }
                Some(run) if card.is_none() => Err(err(ErrorCode::Exists, format!("run {id} has ended already ({})", run.state.as_str()))),
                _ => Ok(false),
            };
        }
        self.audit_flush(&s);
        if done.audit_failed {
            let _ = self.log.append(None, "automatic.audit_failed", json!({ "channel": mark.map(|m| m.channel), "run": id }));
        }
        self.wf_runs.lock().unwrap().remove(id);
        self.kick_settled(id);
        self.place_forget(&places::Of::Run(id.to_string()));
        // the stop ends the rows itself, with its reason, so that a run that joined one asks again after the re-arm
        if !by_stop {
            for raw in self.store.stage_checks_of_run(id).unwrap_or_default() {
                for row in stage_checks::own_rows(&raw) {
                    self.check_cancel(&row);
                }
            }
        }
        let _ = self.store.gates_settle_run(id);
        let run = match before {
            Some(run) => Some(run),
            None => self.wfrun_get(id).ok(),
        };
        // What the clean-up could not do: a step Task that is not read or not cancelled may still have its agent going, so such a run is counted
        // FAILED by the sweep and not ended (S-M1). It is logged, and a second stop goes through `cancel_task` again for a Task with a live
        // agent.
        let mut left = 0u32;
        let Some(run) = run else {
            // an unreadable row: the run is ended and the steps cannot be read, so the Tasks of its steps are cancelled by id alone
            left += self.cancel_open_of_run(id, &[]);
            self.reaction(json!({ "kind": "wfrun.cancelled", "run": id, "state": "cancelled", "endReason": by_stop.then_some(STOP_REASON) }));
            let _ = self.log.append(None, "automatic.cleanup_failed", json!({ "run": id, "left": left }));
            return self.cleanup_result(left);
        };
        // the steps' Tasks first: what became of each is the step's state
        let mut seen: Vec<String> = Vec::new();
        for st in &run.stages {
            for p in st.steps.iter().filter(|p| !ended(p.state)) {
                // a step whose Task has ended already stays as it ended
                let mut state = StepState::Cancelled;
                if let Some(tid) = &p.task {
                    seen.push(tid.clone());
                    match self.task(tid) {
                        Ok(t) => match t.observed {
                            TaskObserved::Succeeded => state = StepState::Succeeded,
                            TaskObserved::Failed => state = StepState::Failed,
                            // a Task cancelled already (the owner's cancel) may have an Execution that was never asked to stop: `cancel_task`
                            // re-stops only such an Execution, so it is called for it too
                            _ => match self.cancel_task(&t.id) {
                                Ok(true) => {}
                                // its run ended with success after the Task was read
                                Ok(false) => state = StepState::Succeeded,
                                Err(_) => left += 1,
                            },
                        },
                        Err(_) => left += 1,
                    }
                }
                let _ = self.store.wfstep_set(id, &st.id, &p.id, state, None);
            }
            if !ended(st.state) {
                let _ = self.store.wfstage_set(id, &st.id, StepState::Cancelled, None);
            }
        }
        // then every other Task of the run that has not ended, found by the run and not by a step's name: a fixer of any number
        left += self.cancel_open_of_run(id, &seen);
        if left > 0 {
            let _ = self.log.append(None, "automatic.cleanup_failed", json!({ "run": id, "left": left }));
        }
        match self.wfrun_get(id) {
            Ok(run) => match self.task(&run.task_id) {
                Ok(root) => self.announce_run("wfrun.cancelled", &root, &run, None, None),
                Err(_) => self.reaction(json!({ "kind": "wfrun.cancelled", "run": id, "state": "cancelled", "endReason": run.end_reason })),
            },
            Err(_) => self.reaction(json!({ "kind": "wfrun.cancelled", "run": id, "state": "cancelled", "endReason": by_stop.then_some(STOP_REASON) })),
        }
        self.cleanup_result(left)
    }

    /// The end of `wfrun_end`: the run is ended; an agent that may still go is an error all the same: the owner is told, and the sweep
    /// counts the run failed and not ended.
    fn cleanup_result(&self, left: u32) -> Result<bool, ErrorBody> {
        if left > 0 {
            let text = tr(
                format!("{left} bước của lần chạy chưa dừng được. Bấm “Dừng việc tự chạy” để thử dừng lại."),
                format!("{left} steps of the run could not be stopped. Press “Stop automatic work” to try again."),
            );
            return Err(err(ErrorCode::Internal, text));
        }
        Ok(true)
    }

    /// The Desktop's delete (the tests' short way).
    #[cfg(test)]
    pub fn wfrun_delete(&self, id: &str) -> Result<(), ErrorBody> {
        self.wfrun_delete_by(id, CLIENT_DESKTOP)
    }

    /// The Desktop's cancel (the tests' short way).
    #[cfg(test)]
    pub fn wfrun_cancel(&self, id: &str) -> Result<WorkflowRun, ErrorBody> {
        self.wfrun_cancel_by(id, CLIENT_DESKTOP)
    }

    /// Asks for a pass over the run, on a thread of its own (see the module).
    pub(super) fn kick_run(&self, run: &str) {
        let Some(me) = self.me.upgrade() else { return };
        let run = run.to_string();
        let _ = std::thread::Builder::new().name("run-pass".into()).spawn(move || me.engine_pass(&run));
    }

    /// Deletes a run that has ended, with its Tasks, Executions and gates (the Desktop only: it is the user's decision). A run that is going is
    /// cancelled first, not deleted.
    pub fn wfrun_delete_by(&self, id: &str, by: &str) -> Result<(), ErrorBody> {
        // deleting stays refused while the record cannot be kept (the EM's default: only a stop is let through); the key is asked before `sched`
        let s = self.audit_signer(Class::Refused)?;
        let one_pass = self.sched.lock().unwrap_or_else(|e| e.into_inner());
        // the Việc is read before the delete: the run's root is gone after it, and so is the link
        let corr = self.store.wfrun_get(id).ok().flatten().and_then(|r| self.corr_of(&r.task_id));
        match self.store.wfrun_delete(id, by, &s) {
            Ok(true) => {
                self.audit_flush(&s);
                let _ = self.log.append_linked(None, "wfrun.deleted", json!({ "run": id }), corr.as_deref(), None);
                drop(one_pass);
                // its runs' records go a moment later (V3-6): nobody waits for the disk here
                self.sweep_ask();
                Ok(())
            }
            Ok(false) => Err(err(ErrorCode::NotFound, format!("no run {id}"))),
            // a run that is going or has an Execution still ending is an input the store refuses; its own failure (an audit insert too) is internal
            Err(e) => Err(from_store(e)),
        }
    }

    /// The ended runs kept: the newest this many (what `wfrun.list` can read at most).
    pub const RUNS_KEPT: u32 = 200;

    /// Cancels every Task of the run that has not ended, but for those in `done`. Answers how many could not be.
    fn cancel_open_of_run(&self, run: &str, done: &[String]) -> u32 {
        match self.store.task_ids_open_of_run(run) {
            Ok(ids) => ids.iter().filter(|t| !done.contains(t) && self.cancel_task(t).is_err()).count() as u32,
            Err(_) => 1,
        }
    }

    /// Deletes the ended runs past the newest `RUNS_KEPT`. The log gets a count, never what a run held.
    pub(super) fn prune_runs(&self) {
        let one_pass = self.sched.lock().unwrap_or_else(|e| e.into_inner());
        if let Ok(n) = self.store.wfruns_prune(Self::RUNS_KEPT)
            && n > 0
        {
            let _ = self.log.append(None, "wfrun.pruned", json!({ "count": n, "kept": Self::RUNS_KEPT }));
        }
        drop(one_pass);
        // also when nothing was pruned: this is the sweep of the records at the host's start (after `reconcile`) and once a day (V3-6)
        self.sweep_ask();
    }

    /// When the host starts: a run that was going has lost how its steps ran, and ends as failed.
    pub(super) fn reconcile_runs(&self) {
        for id in self.store.wfruns_open().unwrap_or_default() {
            self.engine_pass(&id);
        }
    }

    /// One pass over a run. See the module.
    pub(super) fn engine_pass(&self, run_id: &str) {
        // the record's key before `sched`, and only when a retry can start: its row is written inside this pass (17.5)
        let key = self.retry_due(run_id).then(|| self.audit_signer(Class::Refused));
        let _one_pass = self.sched.lock().unwrap_or_else(|e| e.into_inner());
        // Tests: a run a test is setting up by SQL is left alone by the engine until the test lets it go (no pass may read a half-made state)
        #[cfg(test)]
        if PAUSED_RUNS.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|r| r == run_id) {
            SKIPPED_RUNS.lock().unwrap_or_else(|e| e.into_inner()).push(run_id.to_string());
            return;
        }
        // A host that is going down leaves its runs as they are: the next host fails them (`reconcile_runs`).
        // before every other return: a step of this run that waits for a place keeps its turn only if this pass asks for it again (V3-4)
        let place = self.place_guard(places::Of::Run(run_id.to_string()));
        if self.host.is_stopping() {
            return;
        }
        let run = match self.wfrun_get(run_id) {
            Ok(run) => run,
            Err(e) => return place.keep_unless_gone(&e),
        };
        if run.state != WfState::Running {
            self.kick_settled(run_id);
            return;
        }
        let root = match self.task(&run.task_id) {
            Ok(root) => root,
            Err(e) => return place.keep_unless_gone(&e),
        };
        let ctx = self.wf_runs.lock().unwrap().get(run_id).cloned();
        let Some(ctx) = ctx else {
            self.lose_run(&root, &run);
            return;
        };
        // V1-7: a run that is not by hand starts no new stage while the host is stopped (a linked one too: it waits for re-arm). After the lost
        // branch, so a host that starts stopped still marks a crashed run lost.
        if self.automatic_paused(&run) {
            // the wait of a delayed kick starts again from the first when the run goes on
            self.kick_settled(run_id);
            return;
        }
        let mut stages = run.stages.clone();
        let mut trace = run.trace.clone();
        for si in 0..stages.len() {
            if stages[si].state == StepState::Succeeded || stages[si].passed_over {
                continue;
            }
            match self.stage_pass(&root, &run, &ctx, &mut stages, si, &mut trace, key.as_ref()) {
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
    // the steps are walked by index: each turn writes the stage while `waited`, read before, is beside it
    #[allow(clippy::too_many_arguments, clippy::needless_range_loop)]
    fn stage_pass(&self, root: &Task, run: &WorkflowRun, ctx: &RunCtx, stages: &mut [RunStage], si: usize, trace: &mut RunTrace, key: Option<&Result<Signer, ErrorBody>>) -> Flow {
        let Some(def) = ctx.workflow.stages.iter().find(|s| s.id == stages[si].id) else {
            return self.stage_fail(root, run, stages, si, StepState::Failed, "the stage is not in the workflow");
        };
        // the waits there were when the pass began: the one that writes a wait never starts it (17.5)
        let waited: Vec<bool> = stages[si].steps.iter().map(|p| p.retry.is_some()).collect();
        // Where each step stands is what the Task made for it says. A step that has ended is not read again, nor one that waits to be tried
        // again: it stays `running`, whatever its Task says.
        for pi in 0..stages[si].steps.len() {
            if ended(stages[si].steps[pi].state) || waited[pi] {
                continue;
            }
            let Some(t) = stages[si].steps[pi].task.as_deref().and_then(|id| self.task(id).ok()) else { continue };
            // a Task a resumed run runs again says where the step stands only once it has its new Execution
            if ctx.retry.contains(&t.id) {
                continue;
            }
            let now = of_task(&t);
            if now != stages[si].steps[pi].state {
                self.step_now(root, run, ctx, &mut stages[si], pi, now, &t.id);
            }
        }
        if def.mode == StageMode::Manual {
            return self.manual_pass(root, run, stages, si, def, trace);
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
        // 17.6: a wait that no retry comes of
        for pi in 0..stages[si].steps.len() {
            if stages[si].steps[pi].retry.is_some()
                && let retries::Clock::Over(note) = self.retry_now(&run.id, &stages[si].id, &stages[si].steps[pi].id)
            {
                self.end_wait(root, run, &mut stages[si], pi, &note);
            }
        }
        let mut broken = stages[si].steps.iter().any(|p| matches!(p.state, StepState::Failed | StepState::Cancelled | StepState::Skipped));
        if !broken {
            if let Err(flow) = self.enter_stage(root, run, stages, si, def) {
                return flow;
            }
            let prev = conditions::ran_before(stages, si).map_or_else(|| "(nothing: this is the first stage)".to_string(), |before| self.prev_for(before, ctx));
            // a step that waits holds no place (AC43)
            let mut going = stages[si].steps.iter().filter(|p| p.state == StepState::Running && p.retry.is_none()).count();
            let may = may_start(&ctx.workflow, stages, si, going >= ctx.max_parallel);
            for pi in 0..stages[si].steps.len() {
                if going >= ctx.max_parallel {
                    break;
                }
                // a wait starts when its clock says so, in a pass that came with the record's key; which of the others may start is the
                // graph's to say. How many go at once is the run's
                let (again, ready) = match &stages[si].steps[pi] {
                    p if p.retry.is_some() => (key, waited[pi] && key.is_some() && matches!(self.retry_now(&run.id, &stages[si].id, &p.id), retries::Clock::Start)),
                    p => (None, p.state == StepState::Pending && may.contains(&format!("{}:{}", stages[si].id, p.id))),
                };
                if !ready {
                    continue;
                }
                let Some(sdef) = def.steps.iter().find(|p| p.id == stages[si].steps[pi].id) else { continue };
                let (sid, pid) = (stages[si].id.clone(), stages[si].steps[pi].id.clone());
                match self.launch_step(root, run, ctx, &stages[si], &stages[si].steps[pi], &sdef.task, &prev, again) {
                    Launch::Started => {
                        going += 1;
                        stages[si].steps[pi].retry = None;
                        self.retry_forget(&run.id, &sid, &pid);
                        self.set_at(root, run, &sid, Some(&pid), StepState::Running, None);
                        stages[si].steps[pi].state = StepState::Running;
                        // a run that ended before this was read stops the pass as well: no new step after a failure
                        if let Ok(Some(t)) = self.store.task_of_run_step(&run.id, &sid, &pid, stages[si].round)
                            && matches!(t.observed, TaskObserved::Failed | TaskObserved::Cancelled)
                        {
                            self.step_now(root, run, ctx, &mut stages[si], pi, of_task(&t), &t.id);
                            if stages[si].steps[pi].retry.is_none() {
                                broken = true;
                                break;
                            }
                            going -= 1;
                        }
                    }
                    Launch::Failed(why) => {
                        stages[si].steps[pi].retry = None;
                        self.retry_forget(&run.id, &sid, &pid);
                        self.set_at(root, run, &sid, Some(&pid), StepState::Failed, Some(&why));
                        stages[si].steps[pi].state = StepState::Failed;
                        broken = true;
                        break;
                    }
                    // the stop holds the stage: no later step starts either, and nothing is counted as going
                    Launch::Wait => break,
                }
            }
        }
        if broken {
            let sid = stages[si].id.clone();
            // AC64: a step beside one that has failed for good is not tried again
            for pi in 0..stages[si].steps.len() {
                if stages[si].steps[pi].retry.is_some() {
                    let note = tr("Không thử lại nữa: một bước khác của giai đoạn đã hỏng.", "Not tried again: another step of the stage has failed.");
                    self.end_wait(root, run, &mut stages[si], pi, &note);
                }
                if stages[si].steps[pi].state == StepState::Pending {
                    let pid = stages[si].steps[pi].id.clone();
                    self.set_at(root, run, &sid, Some(&pid), StepState::Skipped, Some("an earlier step did not go through"));
                    stages[si].steps[pi].state = StepState::Skipped;
                }
            }
            // `finish_stage` is not reached: what the steps that succeeded did stays with the run
            for r in results.iter().flatten() {
                steprun::merge_trace(trace, &r.trace);
            }
            let _ = self.store.wfrun_trace_set(&run.id, trace);
            return Flow::Broken { going: stages[si].steps.iter().any(|p| p.state == StepState::Running) };
        }
        if stages[si].steps.iter().all(|p| p.state == StepState::Succeeded) {
            return self.after_steps(root, run, ctx, stages, si, def, trace, &results);
        }
        // the run may be cancelled while the stage waits for a step: what the others did stays with it
        for r in results.iter().flatten() {
            steprun::merge_trace(trace, &r.trace);
        }
        let _ = self.store.wfrun_trace_set(&run.id, trace);
        Flow::Wait
    }

    /// The Task of a step says it stands elsewhere than the step does. One that failed may wait to be tried again in place of failing.
    #[allow(clippy::too_many_arguments)]
    fn step_now(&self, root: &Task, run: &WorkflowRun, ctx: &RunCtx, stage: &mut RunStage, pi: usize, now: StepState, task: &str) {
        let sid = stage.id.clone();
        let mut note = None;
        if now == StepState::Failed {
            match self.wait_to_retry(root, run, ctx, &sid, &mut stage.steps[pi], task) {
                Ok(()) => return,
                Err(why) => note = why,
            }
        }
        self.set_at(root, run, &sid, Some(&stage.steps[pi].id), now, note.as_deref());
        stage.steps[pi].state = now;
    }

    /// A wait ends with no retry: the step has failed.
    fn end_wait(&self, root: &Task, run: &WorkflowRun, stage: &mut RunStage, pi: usize, note: &str) {
        let (sid, pid) = (stage.id.clone(), stage.steps[pi].id.clone());
        self.retry_forget(&run.id, &sid, &pid);
        self.set_at(root, run, &sid, Some(&pid), StepState::Failed, Some(note));
        stage.steps[pi].state = StepState::Failed;
        stage.steps[pi].retry = None;
    }

    /// The stage may start when the last stage that ran lets it (its `after_result` gates), and then its condition, if it has one: it is
    /// `running`, or passed over. `Err` is where the pass ends instead.
    fn enter_stage(&self, root: &Task, run: &WorkflowRun, stages: &mut [RunStage], si: usize, def: &Stage) -> Result<(), Flow> {
        let ready = conditions::ran_before(stages, si).map_or(Ready::Yes, |before| self.stage_ready(before));
        match ready {
            Ready::Held => return Err(Flow::Wait),
            Ready::Blocked => {
                let sid = stages[si].id.clone();
                for pi in 0..stages[si].steps.len() {
                    let pid = stages[si].steps[pi].id.clone();
                    self.set_at(root, run, &sid, Some(&pid), StepState::Skipped, Some("the user rejected the gate of the stage before"));
                    stages[si].steps[pi].state = StepState::Skipped;
                }
                // the stage that was never let in is `skipped` (the run fails, because the user said no to what came before it)
                self.set_at(root, run, &sid, None, StepState::Skipped, Some(GATE_BEFORE_REJECTED));
                stages[si].state = StepState::Skipped;
                return Err(Flow::Broken { going: false });
            }
            Ready::Yes => {}
        }
        if stages[si].state == StepState::Pending {
            // judged once: a stage that runs again keeps what was read (AC37)
            if let (Some(condition), None) = (&def.condition, &stages[si].condition) {
                self.condition_pass(root, run, stages, si, condition)?;
            }
            let sid = stages[si].id.clone();
            self.set_at(root, run, &sid, None, StepState::Running, None);
            stages[si].state = StepState::Running;
        }
        Ok(())
    }

    /// A manual stage runs nothing: it waits for `wfrun.stage_done`, which marks its steps done.
    fn manual_pass(&self, root: &Task, run: &WorkflowRun, stages: &mut [RunStage], si: usize, def: &Stage, trace: &mut RunTrace) -> Flow {
        if let Err(flow) = self.enter_stage(root, run, stages, si, def) {
            return flow;
        }
        if stages[si].steps.iter().all(|p| p.state == StepState::Succeeded) {
            return self.finish_stage(root, run, stages, si, def, trace, &[]);
        }
        Flow::Wait
    }

    /// Every step of the stage has succeeded with an answer that fits. With a fix loop, blocker and high findings go to the fixer first.
    #[allow(clippy::too_many_arguments)]
    fn after_steps(&self, root: &Task, run: &WorkflowRun, ctx: &RunCtx, stages: &mut [RunStage], si: usize, def: &Stage, trace: &mut RunTrace, results: &[Option<StepResult>]) -> Flow {
        if let Some(fl) = &def.fix_loop {
            let mut blocking: Vec<(String, steprun::Finding)> = vec![];
            for (p, r) in stages[si].steps.iter().zip(results) {
                let name = ctx.roles.iter().find(|x| x.id == p.role).map_or(p.role.clone(), |x| x.name.clone());
                blocking.extend(r.iter().flat_map(|r| r.blocking()).map(|f| (name.clone(), f.clone())));
            }
            if !blocking.is_empty() {
                // the stage may end here or at the fixer without reaching `finish_stage`: what the steps did stays with the run
                for r in results.iter().flatten() {
                    steprun::merge_trace(trace, &r.trace);
                }
                let _ = self.store.wfrun_trace_set(&run.id, trace);
                if stages[si].round >= fl.max {
                    let note = format!("{} blocker or high findings are left after {} rounds of fixes", blocking.len(), stages[si].round);
                    return self.stage_fail(root, run, stages, si, StepState::DefectsLeft, &note);
                }
                return self.fix_pass(root, run, ctx, stages, si, fl, &blocking, trace);
            }
        }
        self.finish_stage(root, run, stages, si, def, trace, results)
    }

    /// The fixer of the stage's fix loop: made and run once for each round; when it has succeeded the steps run again in the next round.
    #[allow(clippy::too_many_arguments)]
    fn fix_pass(&self, root: &Task, run: &WorkflowRun, ctx: &RunCtx, stages: &mut [RunStage], si: usize, fl: &FixLoop, blocking: &[(String, steprun::Finding)], trace: &mut RunTrace) -> Flow {
        let (sid, round) = (stages[si].id.clone(), stages[si].round);
        let task = match self.store.task_of_run_step(&run.id, &sid, FIXER, round) {
            Ok(t) => t,
            Err(e) => return self.stage_fail(root, run, stages, si, StepState::Failed, &cut_text(&e, NOTE_MAX)),
        };
        // none yet, one a resumed run runs again, or one that was made and never started (a start that waited for the kill switch): it is started
        let task = match task {
            Some(t) if !ctx.retry.contains(&t.id) && t.observed != TaskObserved::New => t,
            _ => {
                let text = steprun::fix_text(&stages[si].name, round, blocking, &ctx.task, &ctx.ticket);
                return match self.launch_task(root, run, ctx, &stages[si], FIXER, &fl.fixer, &text, "", None) {
                    Launch::Started | Launch::Wait => Flow::Wait,
                    Launch::Failed(why) => self.stage_fail(root, run, stages, si, StepState::Failed, &why),
                };
            }
        };
        match of_task(&task) {
            StepState::Pending | StepState::Running => Flow::Wait,
            StepState::Succeeded => match self.answer_of(&task.id) {
                Err(why) => self.stage_fail(root, run, stages, si, StepState::Failed, &format!("the fixer: {why}")),
                Ok(r) => {
                    steprun::merge_trace(trace, &r.trace);
                    let _ = self.store.wfrun_trace_set(&run.id, trace);
                    if let Err(e) = self.store.wfstage_next_round(&run.id, &sid) {
                        return self.stage_fail(root, run, stages, si, StepState::Failed, &cut_text(&e, NOTE_MAX));
                    }
                    self.announce_run("wfrun.round", root, run, Some((&sid, None, StepState::Running)), None);
                    // the steps are `pending` again: the next pass starts them
                    self.kick_run(&run.id);
                    Flow::Wait
                }
            },
            _ => self.stage_fail(root, run, stages, si, StepState::Failed, "the fixer did not go through"),
        }
    }

    /// The steps are done (and fixed): the stage ends, after its checks and then its gate if it has them.
    #[allow(clippy::too_many_arguments)]
    fn finish_stage(&self, root: &Task, run: &WorkflowRun, stages: &mut [RunStage], si: usize, def: &Stage, trace: &mut RunTrace, results: &[Option<StepResult>]) -> Flow {
        for r in results.iter().flatten() {
            steprun::merge_trace(trace, &r.trace);
        }
        let sid = stages[si].id.clone();
        // what the check fixers did is said after what the steps said
        for number in 0..self.check_fixers(&run.id, &sid) {
            if let Ok(Some(t)) = self.store.task_of_run_step(&run.id, &sid, CHECK_FIXER, number)
                && of_task(&t) == StepState::Succeeded
                && let Ok(r) = self.answer_of(&t.id)
            {
                steprun::merge_trace(trace, &r.trace);
            }
        }
        let _ = self.store.wfrun_trace_set(&run.id, trace);
        // what follows the steps, in the order the graph is drawn in: the checks come before the approval and the push gate, so
        // neither is made until every required check passed
        for node in graph::tail(def) {
            match node.kind {
                // the rounds were settled before the trace was merged (`after_steps`)
                NodeKind::Loop => {}
                NodeKind::Check => {
                    if let Some(flow) = self.stage_checks_pass(root, run, stages, si, def) {
                        return flow;
                    }
                }
                // a stage with `push` ends in a push gate, which the label names; built off the pass (IKE-273). The last there is
                NodeKind::Push => {
                    let note = match self.store.gate_stage_get(&run.id, &sid) {
                        Err(e) => return self.stage_fail(root, run, stages, si, StepState::Failed, &cut_text(&e, NOTE_MAX)),
                        // a push is done when its commit is on origin and nothing is going or wrong (`push_done_now`), whether or not its address cleaned
                        Ok(Some(gate)) => match (gate.state, gate.push.filter(push::push_done_now)) {
                            (GateState::Pending, _) | (GateState::Approved, None) => return Flow::Wait,
                            // not pushing is a normal end: the run goes on
                            (GateState::Rejected, _) => push::NOT_PUSHED.to_string(),
                            // the note is the address, else the pushed commit
                            (GateState::Approved, Some(p)) => p.url.or(p.pushed).unwrap_or_default(),
                        },
                        Ok(None) if self.push_nothing(&run.id, &sid) => push::NOTHING_TO_PUSH.to_string(),
                        Ok(None) => {
                            let said: Vec<String> = results.iter().flatten().map(|r| r.summary.clone()).collect();
                            let label = node.label.as_deref().unwrap_or("Push");
                            self.push_build_later(root, &run.id, &sid, label, push::body_of(&said, &root.prompt));
                            return Flow::Wait;
                        }
                    };
                    self.set_at(root, run, &sid, None, StepState::Succeeded, Some(&cut_text(&note, NOTE_MAX)));
                    stages[si].state = StepState::Succeeded;
                    return Flow::Next;
                }
                NodeKind::Approval => match self.store.gate_ensure_stage(&root.id, &run.id, &sid, node.label.as_deref().unwrap_or_default(), None) {
                    Err(e) => return self.stage_fail(root, run, stages, si, StepState::Failed, &cut_text(&e, NOTE_MAX)),
                    Ok((gate, made)) => {
                        if made {
                            self.announce_gate("gate.created", root, &gate);
                            self.reaction(json!({ "kind": "wfrun.gate", "task": root.id, "run": run.id, "workflow": run.workflow_id, "state": run.state, "stage": sid }));
                        }
                        match gate.state {
                            GateState::Pending => return Flow::Wait,
                            GateState::Rejected => return self.stage_fail(root, run, stages, si, StepState::Failed, GATE_REJECTED),
                            GateState::Approved => {}
                        }
                    }
                },
                // never in the list: a stage is not ended past what this code does not know
                NodeKind::Agent | NodeKind::Fork | NodeKind::Join | NodeKind::Wait => {
                    return self.stage_fail(root, run, stages, si, StepState::Failed, "this host cannot do what follows the steps of this stage");
                }
            }
        }
        self.set_at(root, run, &sid, None, StepState::Succeeded, None);
        stages[si].state = StepState::Succeeded;
        Flow::Next
    }

    /// The stage ends as `state` (failed, or `defects_left`) with a note; the run fails with it.
    fn stage_fail(&self, root: &Task, run: &WorkflowRun, stages: &mut [RunStage], si: usize, state: StepState, note: &str) -> Flow {
        let sid = stages[si].id.clone();
        self.set_at(root, run, &sid, None, state, Some(note));
        stages[si].state = state;
        Flow::Broken { going: false }
    }

    /// The user says a manual stage is done or failed. Only the Desktop may.
    pub fn wfrun_stage_done(&self, a: &WfStageDone, client: &str) -> Result<WorkflowRun, ErrorBody> {
        if client != CLIENT_DESKTOP {
            return Err(err(ErrorCode::Forbidden, "a manual stage is closed by the Desktop"));
        }
        let note = a.note.as_deref().map(str::trim).filter(|n| !n.is_empty());
        // a reason for a failure is one line (it is the note of the stage); the words of a stage done may have lines, up to a larger size
        let (max, lines) = if a.ok { (HAND_NOTE_MAX, true) } else { (NOTE_MAX, false) };
        if note.is_some_and(|n| n.len() > max || n.chars().any(|c| c.is_control() && !(lines && matches!(c, '\n' | '\t')))) {
            return Err(bad(if a.ok { format!("the note is text of up to {HAND_NOTE_MAX} bytes") } else { format!("the note is one line of up to {NOTE_MAX} bytes") }));
        }
        // the record's key before `sched` (9.9): a stage reported done is refused while the record cannot be kept, one reported failed is not
        let s = self.audit_signer(if a.ok { Class::Refused } else { Class::Stop })?;
        let _one_pass = self.sched.lock().unwrap_or_else(|e| e.into_inner());
        let run = self.wfrun_get(&a.id)?;
        if run.state != WfState::Running {
            return Err(err(ErrorCode::Exists, format!("run {} has ended already ({})", run.id, run.state.as_str())));
        }
        let ctx = self.wf_runs.lock().unwrap().get(&run.id).cloned().ok_or_else(|| bad("the host restarted: this run does not go on"))?;
        let si = run.stages.iter().position(|s| s.id == a.stage).ok_or_else(|| err(ErrorCode::NotFound, format!("run {} has no stage {}", run.id, a.stage)))?;
        if !ctx.workflow.stages.iter().any(|s| s.id == a.stage && s.mode == StageMode::Manual) {
            return Err(bad(format!("stage {} is not a manual stage", a.stage)));
        }
        if run.stages[si].state != StepState::Running {
            return Err(bad(format!("stage {} is not waiting for you ({})", a.stage, run.stages[si].state.as_str())));
        }
        // done already, and its checks going: a run that is not wanted is cancelled
        if ctx.workflow.stages.iter().any(|s| s.id == a.stage && !s.checks.is_empty()) && run.stages[si].steps.iter().all(|p| p.state == StepState::Succeeded) {
            return Err(bad(format!("stage {} is not waiting for you (its checks)", a.stage)));
        }
        let root = self.task(&run.task_id)?;
        let (state, why) = if a.ok { (StepState::Succeeded, note.unwrap_or(BY_HAND)) } else { (StepState::Failed, "the user said the stage failed") };
        // every step of the stage, with the row of the decision, in one transaction; `set_at` then only announces
        self.store.wfstage_end(&run.id, &a.stage, state, Some(why), client, &s).map_err(from_store)?;
        self.audit_flush(&s);
        for p in &run.stages[si].steps {
            self.announce_run("wfrun.step", &root, &run, Some((&a.stage, Some(&p.id), state)), None);
        }
        if a.ok {
            self.kick_run(&run.id);
        } else {
            let mut stages = run.stages.clone();
            self.stage_fail(&root, &run, &mut stages, si, StepState::Failed, note.unwrap_or(why));
            self.fail_run(&root, &run, &mut stages, si);
        }
        self.wfrun_get(&run.id)
    }

    /// The stage ends the run as failed: it is `failed`, the stages after it are `skipped`.
    fn fail_run(&self, root: &Task, run: &WorkflowRun, stages: &mut [RunStage], si: usize) {
        let sid = stages[si].id.clone();
        if !matches!(stages[si].state, StepState::Failed | StepState::DefectsLeft | StepState::Skipped) {
            self.set_at(root, run, &sid, None, StepState::Failed, Some("a step did not go through"));
        }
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
            self.kick_settled(run_id);
            let _ = self.store.gates_settle_run(run_id);
            if let Ok(run) = self.wfrun_get(run_id) {
                // once for the run's folder (12.1): a step of it asks for none
                if state == WfState::Done {
                    self.checks_after_work(root.cwd.clone(), run.decided_by.clone(), None);
                }
                self.announce_run(&format!("wfrun.{}", state.as_str()), root, &run, None, None);
            }
        }
    }

    /// Whether the stage may start, as far as the stage before says: where a step of it has a Grant with an `after_result` gate, the user
    /// approved the result.
    fn stage_ready(&self, before: &RunStage) -> Ready {
        let mut ready = Ready::Yes;
        for p in &before.steps {
            let Some(task) = p.task.as_deref().and_then(|id| self.task(id).ok()) else {
                // a step of a manual stage was done by hand: there is no result to look at
                if p.state == StepState::Succeeded {
                    continue;
                }
                return Ready::Blocked;
            };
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
        self.answer_of(p.task.as_deref().ok_or("the step gave no answer")?)
    }

    fn answer_of(&self, task: &str) -> Result<StepResult, String> {
        let text = Some(task)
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
                // a manual stage has no answer of a step: what the user wrote when they closed it is what it said
                let by_hand = p.note.as_deref().filter(|n| before.manual && !n.is_empty() && *n != BY_HAND);
                let answer = match by_hand {
                    Some(n) => Some(StepResult { summary: format!("(written by the user, by hand) {n}"), ..Default::default() }),
                    None => self.step_answer(p).ok(),
                };
                (name, answer)
            })
            .collect();
        steprun::prev_text(&said)
    }

    /// Starts a step: makes its Task (once for a round), with the prompt built here, and runs it.
    #[allow(clippy::too_many_arguments)]
    fn launch_step(&self, root: &Task, run: &WorkflowRun, ctx: &RunCtx, stage: &RunStage, step: &RunStep, task_text: &str, prev: &str, again: Option<&Result<Signer, ErrorBody>>) -> Launch {
        let filled = steprun::fill(task_text, &ctx.task, &ctx.ticket, prev);
        // after a fix the steps look again, and are told so
        let extra = if stage.round > 0 { format!("This is round {} of this stage. The fixer changed the work after the round before: check it again.", stage.round + 1) } else { String::new() };
        self.launch_task(root, run, ctx, stage, &step.id, &step.role, &filled, &extra, again)
    }

    /// Makes and runs the Task of a step, or of the fixer (`FIXER`), for the round the stage is in. A Task made already is not made again.
    #[allow(clippy::too_many_arguments)]
    fn launch_task(&self, root: &Task, run: &WorkflowRun, ctx: &RunCtx, stage: &RunStage, step_id: &str, role_id: &str, task_text: &str, extra: &str, again: Option<&Result<Signer, ErrorBody>>) -> Launch {
        // before a step's Task is made: a refused step makes no row of `tasks` or `executions` (G6)
        if let Err(e) = self.item_start_refusal(&root.id) {
            return Launch::Failed(cut_text(&e.message, NOTE_MAX));
        }
        // the run's map fails closed (AC76): a Role it does not hold is never read as "no definition"
        let Some(pin) = ctx.defs.get(role_id) else { return Launch::Failed(cut_text(&Refusal::unreadable(Some(role_id)).text(), NOTE_MAX)) };
        // the one compose of the step, as at the start, before any Task is made: what the ceiling leaves of the request is what the step runs with
        // (the Task id is put on it below), and a step that would be refused makes no row of `tasks`
        let composed = match &pin.def {
            Some(d) => match ceiling::within(&d.limits, &ctx.step_start("", role_id), &ctx.runtime, RunMode::Headless) {
                Ok(out) => Some(out),
                Err(o) => return Launch::Failed(cut_text(&Refusal::ceiling(role_id, d.version, o).text(), NOTE_MAX)),
            },
            None => None,
        };
        let round = stage.round;
        let child = match self.store.task_of_run_step(&run.id, &stage.id, step_id, round) {
            Ok(Some(t)) => t,
            Ok(None) => {
                let Some(role) = ctx.roles.iter().find(|r| r.id == role_id) else { return Launch::Failed("the role of the step is not in the workflow".into()) };
                let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(std::path::PathBuf::from);
                let (skills, missing) = steprun::read_skills(role.skills.as_deref().unwrap_or(&[]), self.store.dir(), home.as_deref());
                if !missing.is_empty() {
                    let _ = self.log.append_linked(None, "wfrun.skills_missing", json!({ "run": run.id, "stage": stage.id, "step": step_id, "round": round, "skills": missing, "node": node_at("wfrun.skills_missing", &stage.id, Some(step_id), false) }), self.corr_of(&root.id).as_deref(), None);
                }
                let prompt = steprun::step_prompt(role, &skills, task_text, extra);
                // The Grant of the root Task, less its `before_run` gate: starting the run took that gate's place.
                let grant = root.grant.clone().map(|mut g| {
                    g.gates.retain(|k| *k != GateKind::BeforeRun);
                    g
                });
                let what = match (wf::is_fixer_step(step_id), round) {
                    (true, r) => format!(" (fix {})", r + 1),
                    (false, 0) => String::new(),
                    (false, r) => format!(" (round {})", r + 1),
                };
                let title = cut_text(&format!("{} / {} / {}{what}", run.name, stage.name, role.name), 200);
                let new = NewTask { title, prompt, cwd: root.cwd.clone(), repo: root.repo.clone(), legacy: None, grant };
                let link = RunLink { run: run.id.clone(), stage: stage.id.clone(), step: step_id.to_string(), round };
                let by = Decider { by: run.decided_by.clone(), origin: run.origin.clone() };
                match self.store.task_create_for(&new, None, Some(&link), &by) {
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
        let mut start = composed.unwrap_or_else(|| ctx.step_start(&child.id, role_id));
        start.task = child.id.clone();
        // a step with a policy is followed from its first attempt; a retry says what it is (17.5)
        let mut step = StepStart { track: retries::policy(&ctx.workflow, &stage.id, step_id).is_some(), retry: None };
        // who a retry is made by; declared here, so the start below can borrow it
        let by;
        if let Some(key) = again {
            // while the record cannot be kept a retry is refused, as "Chạy tiếp" is
            let signer = match key {
                Ok(s) => s,
                Err(e) => return Launch::Failed(cut_text(&e.message, NOTE_MAX)),
            };
            let before = self.store.executions_of(&child.id).and_then(|mut all| all.pop().ok_or_else(|| "the step has no run to try again".to_string()));
            let before = match before.and_then(|e| self.store.execution_retry(&e.id).map(|n| (e.fenced, n.unwrap_or(0)))) {
                Ok(found) => found,
                Err(e) => return Launch::Failed(cut_text(&e, NOTE_MAX)),
            };
            by = self.acts_by(&run.id, &run.decided_by);
            let must_fence = match self.retry_fence(before.0, &by) {
                Ok(must) => must,
                Err(why) => return Launch::Failed(why),
            };
            let at = RetryStart { run: &run.id, stage: &stage.id, step: step_id, number: before.1.saturating_add(1), by: &by, signer };
            step.retry = Some(Again { at, must_fence });
        }
        let started = self.start_step(&start, &ctx.runtime, Purpose::Step, Some(pin), step);
        // V1-7: the kill switch's refusal is a wait and not a failure (the sweep ends the run, or re-arm goes on with it); a refusal because the
        // state could not be read is a wait too, with a delayed kick. Read before the text is cut.
        let cause = started.as_ref().err().and_then(|e| stop_cause(&e.message));
        // no place (V3-4) is a wait too: the step is in the line, and the pass that gives places comes back to it
        let held = started.as_ref().is_err_and(|e| e.hold.is_some());
        if cause.is_none() && !held {
            // run again once: from now on its Task says where the step stands (a step that waits keeps its one retry)
            if let Some(c) = self.wf_runs.lock().unwrap().get_mut(&run.id) {
                c.retry.remove(&child.id);
            }
        }
        if cause != Some(StopCause::Unread) {
            self.kick_settled(&run.id);
        }
        match (started, cause) {
            (Ok(_), _) => Launch::Started,
            (Err(e), _) if e.hold.is_some() => Launch::Wait,
            (Err(_), Some(StopCause::Stopped)) => Launch::Wait,
            (Err(_), Some(StopCause::Unread)) => {
                self.kick_later(&run.id);
                Launch::Wait
            }
            (Err(e), None) if e.message == RETRY_UNSURE => Launch::Failed(retries::not_sure()),
            (Err(e), None) if e.message == RETRY_SPENT => Launch::Failed(retries::run_spent()),
            (Err(e), None) => Launch::Failed(cut_text(&e.message, NOTE_MAX)),
        }
    }

    /// A stage (`step` none) or a step changed: written, then announced.
    fn set_at(&self, root: &Task, run: &WorkflowRun, stage: &str, step: Option<&str>, state: StepState, note: Option<&str>) {
        let done = match step {
            Some(p) => self.store.wfstep_set(&run.id, stage, p, state, note),
            None => self.store.wfstage_set(&run.id, stage, state, note),
        };
        if done.is_ok() {
            self.announce_run("wfrun.step", root, run, Some((stage, step, state)), None);
        }
    }

    /// One push to every client: the run's root Task and the run as given.
    fn send_run(&self, kind: &str, task: &Task, summary: WorkflowRun) {
        let event = Event::TaskEvent { kind: kind.into(), task: Box::new(without_prompt(task.clone())), execution: None, gate: None, plan: None, run: Some(Box::new(summary)) };
        self.watchers.lock().unwrap().retain(|w| w.send(event.clone()).is_ok());
    }

    /// `wfrun.updated`: what a stage shows of its checks or check fixers changed, and `wfrun.get` has it. A push alone, with no stages and
    /// no trace: no log line and no reaction. `failedChecks` of a run that failed is cut for who may not have the names (`server.rs`).
    pub(super) fn push_run(&self, id: &str) {
        let Ok(run) = self.wfrun_get(id) else { return };
        let Ok(root) = self.task(&run.task_id) else { return };
        self.send_run("wfrun.updated", &root, WorkflowRun { stages: vec![], trace: Default::default(), ..run });
    }

    /// Log and push one change of a run. The log holds ids, states and the stage and step ids (plain characters), never a prompt, an answer
    /// or a note. The push carries the run without its stages.
    /// The node of the graph the change is about (14.4), where it is about one, goes into the line and the push, never into what a
    /// reaction is given.
    pub(super) fn announce_run(&self, kind: &str, task: &Task, run: &WorkflowRun, at: Option<(&str, Option<&str>, StepState)>, cause: Option<&str>) {
        // ids and states only: the title holds the user's words
        let mut data = json!({ "task": task.id, "run": run.id, "state": run.state });
        if let Some((stage, step, state)) = at {
            data["stage"] = json!(stage);
            if let Some(p) = step {
                data["step"] = json!(p);
            }
            data["at"] = json!(state);
        }
        // read again: the progress of the run after the change, not before it
        let read = self.store.wfrun_get(&run.id).ok().flatten().unwrap_or_else(|| run.clone());
        let node = at.and_then(|(stage, step, _)| node_at(kind, stage, step, read.stages.iter().any(|s| s.id == stage && s.manual)));
        let mut line = data.clone();
        if let Some(node) = &node {
            line["node"] = json!(node);
        }
        // a step that waits to be tried again still stands `running`: this tells its line from the one of a start (no time: the line has its own)
        if let Some((stage, Some(step), StepState::Running)) = at
            && let Some(wait) = read.stages.iter().find(|s| s.id == stage).and_then(|s| s.steps.iter().find(|p| p.id == step)).and_then(|p| p.retry.as_ref())
        {
            line["retry"] = json!({ "attempt": wait.attempt, "after": wait.after, "wait": wait.wait });
        }
        let _ = self.log.append_linked(None, kind, line, self.corr_of(&task.id).as_deref(), cause);
        // no stages and no trace: the trace holds what agents wrote (a report, branch names), and `wfrun.get` has it
        let summary = WorkflowRun { stages: vec![], trace: Default::default(), node, ..read };
        let by_switch = summary.end_reason.as_deref() == Some(STOP_REASON);
        self.send_run(kind, task, summary);
        // V1-7: what the reactor needs to leave the stop's events alone: `endReason` is the run's own (the kill switch ended it); it goes to
        // modules, not to the log. The `stopped` stamp is put on by `reaction` itself.
        if by_switch {
            data["endReason"] = json!(STOP_REASON);
        }
        // the same ids and states, to the extensions that react to it (G3)
        data["kind"] = json!(kind);
        data["workflow"] = json!(run.workflow_id);
        self.reaction(data);
    }
}

#[cfg(test)]
mod push_done_tests {
    use super::*;
    use crate::host::audit::Signer;
    use crate::host::eventlog::EventLog;
    use crate::host::store::{NewRun, RunStageSeed, Store};
    use crate::host::{NoObserver, RING_BYTES};

    /// A run with one stage that ends in a push gate, approved, and the gate's state: the root and the run.
    fn rig(name: &str) -> (Arc<Tasks>, Task, WorkflowRun, Gate, std::path::PathBuf) {
        let d = std::env::temp_dir().join(format!("iketerm-pushdone-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let log = EventLog::open(&d.join("events"), 1).unwrap();
        let t = Tasks::new(Store::open(&d).unwrap(), log, Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        let root = t.create(&NewTask { title: "root".into(), prompt: "p".into(), cwd: "/tmp/r".into(), repo: None, legacy: None, grant: None }).unwrap();
        let stages = [RunStageSeed { id: "s1".into(), name: "Ship".into(), manual: false, steps: vec![] }];
        let run = t.store.wfrun_create(&NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &root.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &stages }, &Signer::test()).unwrap();
        let (gate, _) = t.store.gate_ensure_stage(&root.id, &run.id, "s1", "Push", Some(&PushGate { branch: "fix/x".into(), pushing: true, ..Default::default() })).unwrap();
        let p = PushGate { branch: "fix/x".into(), pushing: true, ..Default::default() };
        assert!(t.store.gate_decide_push(&gate.id, GateState::Approved, "desktop", &p, &Signer::test()).unwrap());
        (t, root, run, gate, d)
    }

    fn set(t: &Tasks, gate: &Gate, f: impl Fn(&mut PushGate)) {
        let mut p = t.store.gate_get(&gate.id).unwrap().unwrap().push.unwrap();
        f(&mut p);
        assert!(t.store.gate_push_set(&gate.id, &p).unwrap());
    }

    fn stage_def() -> Stage {
        Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "Ship".into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, steps: vec![], fix_loop: None, gate: String::new(), push: true }
    }

    fn finish(t: &Tasks, root: &Task, run: &WorkflowRun) -> Flow {
        let mut stages = t.store.wfrun_get(&run.id).unwrap().unwrap().stages;
        t.finish_stage(root, run, &mut stages, 0, &stage_def(), &mut RunTrace::default(), &[])
    }

    fn note(t: &Tasks, run: &WorkflowRun) -> Option<String> {
        t.store.wfrun_get(&run.id).unwrap().unwrap().stages[0].note.clone()
    }

    /// AC13f: a push whose pull request address did not clean (the gate holds none) is done all the same: the stage ends, with the pushed commit
    /// as its note, and a retry makes no second pull request.
    #[test]
    fn a_push_whose_address_does_not_clean_is_still_done() {
        let (t, root, run, gate, d) = rig("done");
        // going: the stage waits; failed (the commit is on origin, the pull request was not made): it waits
        set(&t, &gate, |p| p.pushed = Some("abc1234".into()));
        assert!(matches!(finish(&t, &root, &run), Flow::Wait), "pushing");
        set(&t, &gate, |p| (p.pushing, p.error) = (false, Some("no forge".into())));
        assert!(matches!(finish(&t, &root, &run), Flow::Wait), "failed");
        // done, with no address
        set(&t, &gate, |p| p.error = None);
        let p = t.store.gate_get(&gate.id).unwrap().unwrap().push.unwrap();
        assert!(p.url.is_none() && push::push_done_now(&p));
        assert!(matches!(finish(&t, &root, &run), Flow::Next), "the run goes on");
        assert_eq!(note(&t, &run).as_deref(), Some("abc1234"), "the note is the pushed commit");
        // done, with its address: the note is the address
        set(&t, &gate, |p| p.url = Some("https://h/o/r/pull/1".into()));
        assert!(matches!(finish(&t, &root, &run), Flow::Next));
        assert_eq!(note(&t, &run).as_deref(), Some("https://h/o/r/pull/1"));
        // the retry answers a done gate with nothing to retry and changes nothing: no push is started, so no second pull request
        set(&t, &gate, |p| p.url = None);
        let before = t.store.gate_get(&gate.id).unwrap().unwrap();
        let e = t.gate_push_retry(&gate.id, CLIENT_DESKTOP).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "{}", e.message);
        assert_eq!(t.store.gate_get(&gate.id).unwrap().unwrap(), before, "the gate is as it was: not pushing again");
        let _ = std::fs::remove_dir_all(&d);
    }
}
