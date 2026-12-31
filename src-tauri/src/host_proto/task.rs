//! Task and Execution (Phase 1, docs/p1-agent-ops-spec.md section 4; Linear IKE-113).
//!
//! A Task is a piece of work; an Execution is one run of an agent for it, on one host session. Both are owned by the host
//! (`host/store.rs`). The commands that carry them come with W2.
use serde::{Deserialize, Serialize};

/// A closed set of words kept as text in the database and on the wire.
macro_rules! text_enum {
    ($(#[$m:meta])* $name:ident { $($v:ident = $s:literal),+ $(,)? }) => {
        $(#[$m])*
        #[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
        pub enum $name { $(#[serde(rename = $s)] $v),+ }
        impl $name {
            pub fn as_str(self) -> &'static str {
                match self { $(Self::$v => $s),+ }
            }
            pub fn parse(s: &str) -> Option<Self> {
                match s { $($s => Some(Self::$v),)+ _ => None }
            }
        }
    };
}
pub(crate) use text_enum;

text_enum!(
    /// What the user wants of a Task.
    TaskDesired { Active = "active", Cancelled = "cancelled" }
);
text_enum!(
    /// Where a Task stands, derived from its Executions.
    TaskObserved { New = "new", Running = "running", Succeeded = "succeeded", Failed = "failed", Cancelled = "cancelled" }
);
text_enum!(
    /// What is wanted of an Execution.
    ExecutionDesired { Running = "running", Stopped = "stopped" }
);
text_enum!(
    /// Where an Execution stands. `lost`: the host restarted and its session was gone.
    ExecutionObserved { Starting = "starting", Running = "running", Exited = "exited", Lost = "lost" }
);

text_enum!(
    /// How an Execution runs (Phase 2): `terminal` is a host session with a PTY as in Phase 1; `headless` is a runtime's own structured
    /// process; `interactive` is a runtime's TUI in a PTY that reports its state through hooks.
    RunMode { Terminal = "terminal", Headless = "headless", Interactive = "interactive" }
);

text_enum!(
    /// Where a Gate stops a Task: before its first run, or after a run that succeeded. `stage` (Phase 4): the end of a stage of a workflow
    /// run, made by the engine for the root Task of the run; a Grant cannot ask for it.
    GateKind { BeforeRun = "before_run", AfterResult = "after_result", Stage = "stage" }
);
text_enum!(
    /// What the user decided about a Gate.
    GateState { Pending = "pending", Approved = "approved", Rejected = "rejected" }
);

text_enum!(
    /// Where a Plan stands. W2 makes `proposed`; the orchestrator (W3) moves it on.
    PlanState { Proposed = "proposed", Approved = "approved", Running = "running", Done = "done", Failed = "failed", Cancelled = "cancelled" }
);

text_enum!(
    /// Where a step of a Plan stands. `skipped`: never started, because an earlier step failed or its gate was rejected. `defects_left` (a
    /// stage of a workflow run only): its fix loop ended with blocker or high findings still there.
    StepState { Pending = "pending", Running = "running", Succeeded = "succeeded", Failed = "failed", Skipped = "skipped", Cancelled = "cancelled", DefectsLeft = "defects_left" }
);

text_enum!(
    /// Where a run of a workflow stands (Phase 4). The state of a stage and of a step is a `StepState`.
    RunState { Running = "running", Done = "done", Failed = "failed", Cancelled = "cancelled" }
);

text_enum!(
    /// How a run of a runtime ended (Phase 2). A terminal run has none: its exit code says.
    RunOutcome { Succeeded = "succeeded", Failed = "failed", Cancelled = "cancelled", LimitReached = "limit_reached" }
);
text_enum!(
    /// What a run of a runtime is doing, as the runtime says.
    RunPhase { Running = "running", Waiting = "waiting", Idle = "idle" }
);

#[allow(clippy::derivable_impls)]
impl Default for StepState {
    fn default() -> Self {
        StepState::Pending
    }
}

// not derived: the `text_enum` macro does not mark a default variant
#[allow(clippy::derivable_impls)]
impl Default for RunMode {
    fn default() -> Self {
        RunMode::Terminal
    }
}

fn terminal_runtime() -> String {
    "terminal".into()
}

/// A link to what the Desktop keeps in its own files: an Agent Board card or a job. Nothing reads or changes that data.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Legacy {
    /// `card` or `job`.
    pub kind: String,
    pub id: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub title: String,
    /// What the agent is asked to do. May hold private text: kept in the database only, never in the event log.
    pub prompt: String,
    pub cwd: String,
    pub repo: Option<String>,
    pub desired: TaskDesired,
    pub observed: TaskObserved,
    pub created_at: String,
    pub updated_at: String,
    pub legacy: Option<Legacy>,
    /// The ceiling the user gave this Task (Phase 3). `task.get` and `task.create` carry it; a list and a push do not (like the prompt), so
    /// there `None` does not mean the Task has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grant: Option<Grant>,
    /// The step of a Plan this Task was made for (Phase 3): lets a list tell the Tasks of a Plan from the rest.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<PlanLink>,
    /// The step of a workflow run this Task was made for (Phase 4).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run: Option<RunLink>,
    /// The root Task of a workflow run (IKE-378): it has no lần chạy of its own, the host refuses a start on it, and the run is used in
    /// Quy trình.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub run_root: bool,
    /// Who decided it is made (IKE-223): `desktop`, `rule:<id>`, `discord`, `phone:<device id>`, `extension:<id>` or `plan:<id>`. Set by the
    /// host, never by a client; none for a Task from before.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decided_by: Option<String>,
    /// The queue it waited in before approval: `api:<token>`, `monitor:<id>`, `phone-bot` or `phone-web:<device>`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
}

/// The delegation contract (Phase 3, docs/p3-orchestrator-spec.md section 4): what every run of a Task may do at most. Set when the Task is
/// made and never changed. A Task without one runs as in Phase 2.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Grant {
    /// Runtimes a run may use. Empty: any.
    #[serde(default)]
    pub runtimes: Vec<String>,
    /// How a run may run. Empty: `headless` only. `interactive` and `terminal` run a command the Desktop built, which the host cannot limit:
    /// `interactive` is refused while the grant limits permissions, limits or the model; `terminal` only has the folder checked.
    #[serde(default)]
    pub modes: Vec<RunMode>,
    /// The model a run uses; a run that asks for another is refused, one that asks for none gets this one.
    #[serde(default)]
    pub model: Option<String>,
    /// Permission modes a run may ask for. Empty: `default` only. `bypassPermissions` is never allowed.
    #[serde(default)]
    pub permission_modes: Vec<String>,
    /// Tools a run may be allowed. Empty: no ceiling. A run's own list is cut to these.
    #[serde(default)]
    pub allow: Vec<String>,
    /// Tools that are always refused; a run's own list is added to these.
    #[serde(default)]
    pub deny: Vec<String>,
    /// The most a run may spend; a run's own limit is the smaller one.
    #[serde(default)]
    pub limits: super::msg::LimitsArg,
    /// Folders besides the Task's own folder that a run may work in.
    #[serde(default)]
    pub dirs: Vec<String>,
    /// Gates the Task must pass.
    #[serde(default)]
    pub gates: Vec<GateKind>,
}

/// A stop that needs the user: made by the host, decided by the Desktop or by a phone that gave the PIN (`gate.decide`).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Gate {
    pub id: String,
    pub task_id: String,
    pub kind: GateKind,
    pub state: GateState,
    /// For `after_result`: the Execution whose result it holds.
    pub execution: Option<String>,
    pub created_at: String,
    pub decided_at: Option<String>,
    /// Who decided: `desktop`, `phone:<device id>`, or `host` for a gate its run left pending.
    pub decided_by: Option<String>,
    /// For `stage`: the run, the stage it ends, and the label the workflow gave it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stage: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// For a stage gate of a stage with `push` (IKE-273): what the host pushes and opens a pull request of once the gate is approved.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub push: Option<PushGate>,
    /// A check fixer changed files after the steps ran (13.9): the page says so wherever the gate can be approved.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub check_fix: Option<CheckFix>,
    /// The stages passed over that this gate stands after, by name: since the last earlier stage that had a gate of its own (16.7).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub passed_over: Vec<PassedOver>,
}

/// A stage a gate names as passed over (16.7). `reported`: its condition counted findings, so the number that passed it over is what an
/// agent said of itself.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct PassedOver {
    pub name: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub reported: bool,
}

/// What a push gate shows before anything leaves the machine (docs/h2b-gated-push-spec.md section 8.2). Every list is capped, so a list of
/// gates fits a frame. Nothing in it is a secret: the address has no userinfo and no token.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PushGate {
    /// origin's push address, redacted; its fetch address has the same host.
    pub remote: String,
    /// The branch to push; when `new_branch`, the name the host makes.
    pub branch: String,
    /// The folder is on the base's or origin's default branch: the host makes `branch` there.
    pub new_branch: bool,
    /// `origin/<name>`.
    pub base: String,
    /// The full sha of HEAD when the gate was made or refreshed.
    pub head: String,
    /// The review's stamp (HEAD, base, status and the changed files' contents).
    pub stamp: String,
    /// sha256 hex of `"{title}\0{body}\0{branch}"`.
    pub text_hash: String,
    /// 0 when made; one more on every refresh or edit.
    pub rev: u32,
    /// Newest first, at most 50.
    pub commits: Vec<PushCommit>,
    /// The commits `base..HEAD`.
    pub total: u32,
    /// The changed paths, committed and not, at most 50, CI paths first.
    pub paths: Vec<PushPath>,
    pub paths_total: u32,
    pub added: u32,
    pub removed: u32,
    /// Some changed path (of all of them, not only the 50) is one a CI system runs: approved at the Desktop only.
    pub ci: bool,
    /// One line, 1 to 200 bytes.
    pub title: String,
    /// At most 16 KiB.
    pub body: String,
    /// Why it cannot be approved now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blocked: Option<String>,
    #[serde(default)]
    pub pushing: bool,
    /// The sha of the host's own commit of the work that was not committed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub committed: Option<String>,
    /// The sha origin accepted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pushed: Option<String>,
    /// The pull request.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// Why the push failed, redacted, at most 2000 bytes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PushCommit {
    /// Short hash.
    pub hash: String,
    /// At most 200 bytes.
    pub subject: String,
    pub author: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PushPath {
    pub path: String,
    pub committed: bool,
    pub uncommitted: bool,
    pub ci: bool,
}

/// One piece of a Plan: a run of an agent that may start when every step in `depends_on` has succeeded. It has no grant of its own: a step
/// runs as a Task under the grant of the Task the Plan is for, so a step can never ask for more than that Task was given.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    /// Short, unique in the Plan; what `depends_on` names.
    pub key: String,
    pub title: String,
    pub prompt: String,
    pub depends_on: Vec<String>,
    /// The user approves this step before it runs.
    pub gate: bool,
    #[serde(default)]
    pub state: StepState,
    /// The Task made for this step when it was started or held at its gate.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task: Option<String>,
    /// Why the step failed or was skipped, when it never had a run to say so.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

impl Step {
    /// A step as an agent proposed it: not started.
    pub fn new(key: &str, title: &str, prompt: &str, depends_on: Vec<String>, gate: bool) -> Step {
        Step { key: key.into(), title: title.into(), prompt: prompt.into(), depends_on, gate, state: StepState::Pending, task: None, note: None }
    }
}

/// Where a Plan's steps run (Phase 3). Only the local host is there; the field is the one a remote host will use (Phase 5) without changing
/// the shape. `cwd` is the folder every step runs in, in place of the folder of the Task the Plan is for.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Placement {
    /// `local` (the default): any other host is refused.
    #[serde(default)]
    pub host: Option<String>,
    #[serde(default)]
    pub cwd: Option<String>,
}

/// Which step of which Plan a Task was made for.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanLink {
    pub plan: String,
    pub step: String,
}

/// Which step of which stage of which run of a workflow a Task was made for (Phase 4).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunLink {
    pub run: String,
    pub stage: String,
    /// The id of a step of the stage, or `.fix` for the fixer of its fix loop.
    pub step: String,
    /// The round of the stage's fix loop the Task was made in; 0 for the first.
    #[serde(default)]
    pub round: u32,
}

/// What an agent proposed for a Task, checked by the host (`host/plan.rs`) and kept. A list leaves out the steps; `plan.get` has them.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub id: String,
    pub task_id: String,
    pub state: PlanState,
    /// The Execution of the agent that proposed it.
    pub execution: Option<String>,
    pub created_at: String,
    /// When the user decided it, and the client name the decision came from (`desktop`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decided_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decided_by: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub steps: Vec<Step>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Execution {
    pub id: String,
    pub task_id: String,
    /// 1 for the first run of the Task, then 2, 3...
    pub attempt: u32,
    /// The host session this run is on.
    pub session: String,
    pub desired: ExecutionDesired,
    pub observed: ExecutionObserved,
    /// The Claude session id, for `--resume`, once known. Kept as Phase 1 wrote it; `runtime_session` is the general one.
    pub claude_session: Option<String>,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub exit_code: Option<i32>,
    // Phase 2 (docs/p2-runtime-adapter-spec.md section 6). A host or a database from before has none of these: they read as `terminal`.
    /// Which runtime runs it: `terminal` (Phase 1), `claude`, `fake`.
    #[serde(default = "terminal_runtime")]
    pub runtime: String,
    #[serde(default)]
    pub mode: RunMode,
    /// The runtime's own session id, for resuming: `claude_session` of an older row is read into it.
    #[serde(default)]
    pub runtime_session: Option<String>,
    /// What the run cost, as the runtime estimates it (not a bill).
    #[serde(default)]
    pub cost_usd: Option<f64>,
    #[serde(default)]
    pub turns: Option<u32>,
    /// The final text of the run (at most 16 KiB). May be private: in the database, and in `task.get` only; never in the log, a list or a push.
    #[serde(default)]
    pub result: Option<String>,
    /// Names of tools the runtime refused because they were not allowed. Held like `result`.
    #[serde(default)]
    pub denied: Vec<String>,
    /// How the run ended, when it is a run of a runtime and it has ended.
    #[serde(default)]
    pub outcome: Option<RunOutcome>,
    /// Why it failed: one short sentence the adapter wrote itself (never the agent's text), at most 200 bytes. Public: pushes and the log have it.
    #[serde(default)]
    pub failure: Option<String>,
    /// The usage limit the runtime reported (`session`, `weekly`...) and when it resets, if it said.
    #[serde(default)]
    pub limit_kind: Option<String>,
    #[serde(default)]
    pub limit_resets_at: Option<String>,
    /// What the run is doing now, while it runs.
    #[serde(default)]
    pub run_phase: Option<RunPhase>,
    /// Who decided this run starts (IKE-223): a step's run takes its Task's, any other run is the Desktop's. None for a run from before.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decided_by: Option<String>,
    /// Whether the host's fence held when this run started (IKE-271), as it knew it then. None for a run from before and for a terminal session.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fenced: Option<bool>,
    /// The names (never the values) of the host's environment variables this run was not given (IKE-272). None for a run from before and
    /// for a terminal session; empty when nothing was left out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub env_dropped: Option<Vec<String>>,
    /// The Role whose definition this run ran under, and the version it ran under (V2-2, docs/v2-agent-definitions-spec.md 14.2). None for a run of a
    /// Role with no record, for a run that names no Role, and for every run from before.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_version: Option<u32>,
}

/// What `task.create` takes.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewTask {
    pub title: String,
    pub prompt: String,
    pub cwd: String,
    #[serde(default)]
    pub repo: Option<String>,
    #[serde(default)]
    pub legacy: Option<Legacy>,
    /// The ceiling for every run of the Task; fixed once made. A host that does not list the cap `delegation` in `hello` ignores it, and
    /// would run the Task with no ceiling: a client sends it only to a host that lists the cap.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grant: Option<Grant>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct CheckFix {
    /// Among the changed files is one that decides what the checks run.
    pub deciding: bool,
}
