//! The workflow schema, version 2 (Phase 4, W1; docs/p4-workflow-spec.md): the roles of a team and the workflows made of them. Plain data, no
//! code. It grows out of the Desktop's Framework (`src/lib/framework.ts`): the same stages, steps by role, fix loop and gate. The host owns
//! it (`host/store.rs`, `host/workflow.rs`) so that a workflow can run when the app is closed.
use super::msg::{LimitsArg, PermissionsArg};
use super::task::{Grant, RunState, StepState};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// The schema version a bundle (an exported workflow) carries.
pub const SCHEMA_VERSION: u32 = 2;

/// A skill a role carries into its prompt: a reference, read from its file when a step runs (W2), never copied here.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct SkillRef {
    /// `iketerm` (ikeTerm's library) or `global` (`~/.claude/skills`).
    pub scope: String,
    pub name: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Role {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub summary: String,
    /// What the role does and how it works, written for the model.
    #[serde(default)]
    pub instruction: String,
    /// Used when no repo agent is bound to the role.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    /// MCP servers to prefer and to avoid: a hint written into the prompt. The host never edits MCP configuration.
    #[serde(default)]
    pub mcp: Vec<String>,
    #[serde(default)]
    pub avoid_mcp: Vec<String>,
    #[serde(default)]
    pub inputs: String,
    #[serde(default)]
    pub outputs: String,
    /// When the role may say it is done.
    #[serde(default)]
    pub done: String,
    /// Words that find the role's agent in a repo by name.
    #[serde(default)]
    pub keys: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skills: Option<Vec<SkillRef>>,
    /// Shipped with ikeTerm.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub builtin: Option<bool>,
}

/// How a step is tried again by itself when its agent fails (17.1): `extra` times more, `wait` seconds after the failure. Only a graph
/// holds one, never a stage chain.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Retry {
    pub extra: u32,
    pub wait: u32,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct WorkflowStep {
    pub id: String,
    /// The `id` of a Role.
    pub role: String,
    /// What the step does; may use `{{task}}`, `{{ticket}}` and `{{prev}}`.
    pub task: String,
    /// None is no key, so every step without one has the bytes and the hash it had.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retry: Option<Retry>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Arrangement {
    Sequence,
    Parallel,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum StageMode {
    /// The engine runs the stage.
    Auto,
    /// The stage waits for the user to say it is done.
    Manual,
}

/// After the steps, findings of severity blocker or high go to `fixer` (a Role), who fixes, and the steps run again, at most `max` times.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct FixLoop {
    pub fixer: String,
    pub max: u32,
}

/// When a stage runs: one fact of what stands before it (docs/v5-run-canvas-spec.md 16.1). Ids and fixed words only, so there is no place for
/// a command, an address or a pattern.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(tag = "fact", rename_all = "snake_case", deny_unknown_fields)]
pub enum Condition {
    /// An earlier stage ran, or was passed over.
    Stage { stage: String, is: StageIs },
    /// How many findings of this severity or graver the steps of an earlier stage said, or one step of it.
    Findings {
        stage: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step: Option<String>,
        severity: FindingSeverity,
        is: CountIs,
        n: u32,
    },
    /// A check of the folder passed, or did not.
    Check { check: String, is: CheckIs },
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum StageIs {
    Ran,
    PassedOver,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FindingSeverity {
    Blocker,
    High,
    Medium,
    Low,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CountIs {
    AtLeast,
    LessThan,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CheckIs {
    Passed,
    NotPassed,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Stage {
    pub id: String,
    pub name: String,
    pub arrangement: Arrangement,
    pub mode: StageMode,
    pub steps: Vec<WorkflowStep>,
    #[serde(default)]
    pub fix_loop: Option<FixLoop>,
    /// A label makes the stage end in a gate the user decides; empty means none.
    #[serde(default)]
    pub gate: String,
    /// The stage ends in a push gate (IKE-273): the host pushes the folder's branch and opens a pull request once the user approves. A
    /// label names that one gate. Off is no key, so a host of before reads the stage.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub push: bool,
    /// The names of the checks that must read "Đạt" before the stage ends (V4-4). Empty is no key, so a host before it reads the stage.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub checks: Vec<String>,
    /// When the stage runs; none: always. Only a graph holds one, never a stage chain (16.2). None is no key, so every stage without one
    /// has the bytes and the hash it had.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub condition: Option<Condition>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Workflow {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub stages: Vec<Stage>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub builtin: Option<bool>,
}

/// What a list of workflows says of each: the stages stay out, so a list is always small.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowSummary {
    pub id: String,
    pub name: String,
    pub description: String,
    pub stages: u32,
    pub steps: u32,
    pub builtin: bool,
    /// The extension the workflow came with: it is changed only by updating or removing that extension.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extension: Option<String>,
}

/// An exported workflow and the roles it uses: what `workflow.export` gives and `workflow.import` takes.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkflowBundle {
    pub version: u32,
    pub workflow: Workflow,
    #[serde(default)]
    pub roles: Vec<Role>,
}

/// `framework.import`: the Desktop's Framework, once, into a host that has no workflow yet.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FrameworkImport {
    #[serde(default)]
    pub roles: Vec<Role>,
    #[serde(default)]
    pub workflows: Vec<Workflow>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct RoleOk {
    pub role: Role,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct RoleListOk {
    pub roles: Vec<Role>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct WorkflowOk {
    pub workflow: Workflow,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct WorkflowListOk {
    pub workflows: Vec<WorkflowSummary>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct BundleOk {
    pub bundle: WorkflowBundle,
}

/// How many of each `framework.import` made.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct ImportedOk {
    pub roles: u32,
    pub workflows: u32,
    /// The ids of the workflows that were not taken: one with a retry policy, which `workflow.put` alone saves (17.8).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub left: Vec<String>,
}

/// What an extension may do, as its manifest says and the user approved (Phase 6, `docs/p6-extensions-spec.md`). `level` is `read`, `edit`
/// or `run`, as in the Run dialog; `commands` (`Bash(...)` patterns) only count at `run`. `network` and `env` are approved now and held
/// once an extension runs code of its own.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExtPermissions {
    pub level: String,
    #[serde(default)]
    pub commands: Vec<String>,
    #[serde(default)]
    pub network: Vec<String>,
    #[serde(default)]
    pub env: Vec<String>,
    /// What its reactions may start (G3): `task` makes a Task, `run` runs one of its own workflows.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub actions: Vec<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExtContributes {
    /// Paths, in the extension's folder, of `WorkflowBundle` files.
    #[serde(default)]
    pub workflows: Vec<String>,
    /// MCP servers (G2): HTTP or SSE only, given to the steps of a role that names them in `mcp`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub mcp: Vec<ExtMcp>,
    /// A WASM module run on the events of workflow runs (G3).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reactions: Option<ExtReactions>,
    /// Panels its module draws (G4), in a run's detail or as a card of their own.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub panels: Vec<ExtPanel>,
}

/// A panel of an extension: `places` are `run` (the detail of a run of its workflows) and `tab` (the Extensions view of Agents).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExtPanel {
    pub id: String,
    pub title: String,
    pub places: Vec<String>,
}

/// `extension.panel`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExtPanelAsk {
    pub extension: String,
    pub panel: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
}

/// What a panel shows: nodes the host checked (`text`, `list`, `table`, `button`, `stack`), drawn by the Desktop as plain text.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct ExtPanelOk {
    pub content: serde_json::Value,
}

/// `contributes.reactions`: the module, a path in the extension's folder, and the events it is run on.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExtReactions {
    pub module: String,
    pub on: Vec<String>,
}

/// An MCP server of an extension. `headers` only reference `${VAR}`s the manifest asked for in `env`: no secret is in the manifest, and
/// Claude Code fills them in from the host's environment when a step runs.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExtMcp {
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub url: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub headers: BTreeMap<String, String>,
}

/// `iketerm-extension.json`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExtManifest {
    pub schema: u32,
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub contributes: ExtContributes,
    pub permissions: ExtPermissions,
}

/// `extension.install`: the manifest, the bundles its `contributes.workflows` names (read by the Desktop, in that order), and where it came
/// from. The permissions in the manifest are the ones the user approved. An extension with the same id is replaced: an update.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExtInstall {
    pub manifest: ExtManifest,
    #[serde(default)]
    pub bundles: Vec<WorkflowBundle>,
    pub source: String,
    /// The module `contributes.reactions` names, base64 (read by the Desktop).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub module: Option<String>,
}

/// An installed extension, and the workflows and roles it added.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Extension {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub source: String,
    pub permissions: ExtPermissions,
    pub workflows: Vec<String>,
    pub roles: Vec<String>,
    /// Its MCP servers, as approved.
    #[serde(default)]
    pub mcp: Vec<ExtMcp>,
    /// The events its module is run on, as approved; the module itself is kept apart (`Store::ext_module`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub on: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub panels: Vec<ExtPanel>,
    pub installed_at: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct ExtensionOk {
    pub extension: Extension,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct ExtensionListOk {
    pub extensions: Vec<Extension>,
}

/// What the steps of a run found, merged: the branch, the commit and the merge request they made, whether the live test passed, and the
/// report. A later step's value replaces an earlier one's.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunTrace {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mr: Option<String>,
    /// `pass` or `fail`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub live_test: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report: Option<String>,
}

/// A step of a run and where it stands. What it answered is in the Execution of its Task (`task.get`).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunStep {
    pub id: String,
    pub role: String,
    /// The Task made for it; none until it starts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task: Option<String>,
    pub state: StepState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// While the step waits to be tried again (17.8); its state stays `running`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retry: Option<RetryWait>,
}

/// The wait of a step: which lần chạy comes, after what (`failed`, `lost`), when it is due, and the seconds of the policy.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RetryWait {
    pub attempt: u32,
    pub after: String,
    pub at: String,
    #[serde(default)]
    pub wait: u32,
}

/// What a condition came to when the run reached its stage (16.3): numbers and words of closed sets, never a text of an agent.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct ConditionResult {
    pub holds: bool,
    /// Of `findings`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub count: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub word: Option<String>,
    /// The fact was not there: the stage runs, and `word` is the cause.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub missing: bool,
}

impl ConditionResult {
    /// Every word a result may hold (the tables of 16.6).
    pub const WORDS: [&str; 18] = [
        "ran", "passed_over", "passed", "failed", "timeout", "content", "never", "approval", "unreadable", "command", "unmeasured", "refused", "stopped", "lost", "waiting", "running",
        "no_answer", "unfit",
    ];

    /// What the store takes: a count or a known word, and a fact that was not there never passes a stage over.
    pub fn sound(&self) -> bool {
        self.count.is_some() != self.word.is_some()
            && self.word.as_deref().is_none_or(|w| Self::WORDS.contains(&w))
            && (!self.missing || (self.holds && self.word.is_some()))
    }
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunStage {
    pub id: String,
    pub name: String,
    pub state: StepState,
    /// The round of the fix loop the stage is in: 0 for the first run of its steps.
    #[serde(default)]
    pub round: u32,
    /// The stage waits for the user to say it is done (`wfrun.stage_done`): the engine runs nothing in it.
    #[serde(default)]
    pub manual: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    pub steps: Vec<RunStep>,
    /// The Tasks of the stage's fix loop that are not in `steps`: the steps of the rounds before this one, and the fixer (`.fix`) of every
    /// round. In the order of the rounds, and in a round as they were made (IKE-389).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub loop_tasks: Vec<LoopTask>,
    /// The stage's required checks once it asked for them (13.5), in the order it names them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub checks: Vec<super::StageCheck>,
    /// The Tasks of the check fixers, oldest first. Not in `loop_tasks`: a client before it would draw one as a step with no role.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub check_fixes: Vec<String>,
    /// Not there: the stage has no condition, or it was not evaluated yet. Never sent: the page reads it from the run's nodes.
    #[serde(skip)]
    pub condition: Option<ConditionResult>,
    /// Skipped because its condition did not hold, which fails nothing.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub passed_over: bool,
}

/// `round` counts from 0. The fixer of round n works after the steps of round n; its work is what the steps of round n + 1 check.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LoopTask {
    pub step: String,
    pub round: u32,
    pub task: String,
}

/// How the steps of a run were started: what `wfrun.start` gave for them. Kept with the run so it can say how it ran. Never the env, the
/// account or the Grant. What `wfrun.resume` (IKE-233) needs to run the steps again as they ran is here too.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunSettings {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permissions: Option<PermissionsArg>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limits: Option<LimitsArg>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    /// The runtime of the steps. Every run kept since a run could go on has it: a run without it cannot go on, only start again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_parallel: Option<u32>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub agents: BTreeMap<String, String>,
    /// The extension the workflow came with: a run goes on only while that extension is there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extension: Option<String>,
    /// The start gave variables (to set or to remove) or an account, which the host never keeps, not even their names: the run cannot go on
    /// as it ran, only start again.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub unkept: bool,
}

/// One run of a workflow. A list and a push leave out the stages; `wfrun.get` has them.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowRun {
    pub id: String,
    pub workflow_id: String,
    /// The workflow's name when the run began.
    pub name: String,
    /// The Task made for the run: it holds the user's words and the Grant.
    pub task_id: String,
    pub state: RunState,
    pub ticket: String,
    pub created_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<String>,
    pub decided_by: String,
    /// The queue the run waited in before approval (IKE-223), as on a Task.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
    /// Why the run ended, when the host ended it by its kill switch (V1-7): the fixed word `stop`. None for every other run and for runs from
    /// before. An older Desktop ignores it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_reason: Option<String>,
    /// The workflow use the run was started from, with its department and Đội (V2-4): labels copied from the use when the run was made, never read to
    /// decide anything and never changed after. Absent for every run that did not name a use.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workflow_use: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub department: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub team: Option<String>,
    #[serde(default)]
    pub trace: RunTrace,
    /// How the steps were started; none for a run from before this was kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub settings: Option<RunSettings>,
    /// Stages ended well of all the stages: read with the run, so a list and a push say it without the stages.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub progress: Option<RunProgress>,
    pub stages: Vec<RunStage>,
    /// The checks that did not pass of the stage the run failed on, in a list too. A proven Desktop's only (C15): names are not sent to
    /// another connection.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub failed_checks: Vec<String>,
    /// The node a push is about (docs/v5-run-canvas-spec.md 14.4): filled in a push only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub node: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub struct RunProgress {
    pub done: u32,
    pub total: u32,
}

/// `wfrun.start`: the workflow, the user's words, and how the steps run (the choices `plan.decide` has). Each step runs under the Grant given
/// here, and starting is the user's decision.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WfRunStart {
    /// The `id` of a workflow.
    pub workflow: String,
    /// What the user wants done: `{{task}}` in the steps.
    pub task: String,
    /// `{{ticket}}` in the steps.
    #[serde(default)]
    pub ticket: String,
    /// The folder every step runs in.
    pub cwd: String,
    /// `claude` by default.
    #[serde(default)]
    pub runtime: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    /// How hard Claude thinks (`--effort`): one plain word, for every step, over the effort of a role. Absent: a role's own effort holds for
    /// the steps of a role with no repo agent, and none is sent otherwise.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    #[serde(default)]
    pub account: Option<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default)]
    pub env_remove: Vec<String>,
    #[serde(default)]
    pub permissions: Option<PermissionsArg>,
    #[serde(default)]
    pub limits: Option<LimitsArg>,
    /// The Việc this run is for (V1-5): checked and linked to the run's root in the start, under the start lock. Only a proven Desktop sends it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
    /// The workflow use this run is made from (V2-4): the host checks the workflow and the folders against it and takes nothing from it. Only a
    /// proven Desktop sends it; a start with none encodes no key, so an older host never sees one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workflow_use: Option<String>,
    /// A repo agent for a role: `roleId` to the name of an agent in the repo (`.claude/agents`), which that role's steps work as. Roles not
    /// named here work as the run does. For `claude` only: the host never reads the agent's file, and the name is one plain word.
    #[serde(default)]
    pub agents: BTreeMap<String, String>,
    /// Steps that may run at once in a stage that runs in parallel: 2 by default, held to 1..4.
    #[serde(default)]
    pub max_parallel: Option<u32>,
    #[serde(default)]
    pub grant: Option<Grant>,
}

/// `wfrun.stage_done`: the user says a manual stage is done (`ok`) or failed.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WfStageDone {
    /// The run.
    pub id: String,
    pub stage: String,
    pub ok: bool,
    /// Why, when `ok` is false; kept as the note of the stage.
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WfRunList {
    #[serde(default)]
    pub workflow: Option<String>,
    #[serde(default)]
    pub state: Option<RunState>,
    #[serde(default)]
    pub limit: Option<u32>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct WfRunOk {
    pub run: WorkflowRun,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct WfRunListOk {
    pub runs: Vec<WorkflowRun>,
}

/// `eval.stats` (IKE-241): the headless runs that started in the last `days` (7, 30 or 90), grouped `by` `workflow`, `role` or `model`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EvalStatsArgs {
    pub days: u32,
    pub by: String,
}

/// The figures of one group. Totals and counts only: the Desktop makes the averages.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EvalGroup {
    /// The workflow id, the role id, or the model asked; empty for plain tasks (and Plan steps), `default` for no model asked, `unknown`
    /// for a run from before the host kept the model.
    pub key: String,
    /// The workflow's or the role's name as the run kept it.
    pub name: String,
    pub runs: u32,
    /// Ended: succeeded, failed, cancelled, limit reached or lost. A run still going is in `runs` only.
    pub succeeded: u32,
    pub failed: u32,
    pub cancelled: u32,
    pub limited: u32,
    pub lost: u32,
    pub cost_usd: f64,
    /// Runs that said what they cost, turns, and ended with a time: what the averages are over.
    pub costed: u32,
    pub turns: u64,
    pub turned: u32,
    pub seconds: f64,
    pub timed: u32,
    /// Runs of a fix loop's fixer.
    pub fix_runs: u32,
    /// Runs of a Task that had run before (a step run again, a task run again).
    pub reruns: u32,
    /// Findings of the steps that succeeded, every round counted.
    pub findings: EvalFindings,
    /// The tools refused most, at most three.
    pub denied: Vec<EvalCount>,
    /// `workflow` only: the runs of the workflow that started in the range, and those done.
    pub workflow_runs: u32,
    pub workflow_done: u32,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
pub struct EvalFindings {
    pub blocker: u32,
    pub high: u32,
    pub medium: u32,
    pub low: u32,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct EvalCount {
    pub name: String,
    pub count: u32,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EvalStats {
    pub groups: Vec<EvalGroup>,
    /// The start of the range, and the start of the oldest run counted: runs older than what the host keeps are gone.
    pub since: String,
    pub oldest: Option<String>,
}

/// A note kept for a repo (IKE-242). `repo` is the repo's main worktree (or the folder, outside a repo); `source` is `desktop`, or
/// `agent:<task id>` for one an agent proposed and the user approved.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RepoNote {
    pub id: String,
    pub repo: String,
    pub text: String,
    pub source: String,
    pub created_at: String,
    pub updated_at: String,
}

/// `note.list`: the notes of one repo, or of every repo.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct NoteList {
    #[serde(default)]
    pub repo: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct NoteAdd {
    pub repo: String,
    pub text: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct NoteUpdate {
    pub id: String,
    pub text: String,
}

/// `host.load` (IKE-243): how busy the host is, and whether `cwd` is a folder on it.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct HostLoadArgs {
    /// A folder to look for on the host.
    #[serde(default)]
    pub cwd: Option<String>,
}

/// `host.load`'s answer: the headless runs starting or running, and whether the folder asked is one on this host.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HostLoad {
    pub headless: u32,
    #[serde(default)]
    pub cwd: Option<bool>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct NotesOk {
    /// The notes of the repo asked; none when no repo is asked.
    pub notes: Vec<RepoNote>,
    /// Every repo that keeps notes, as the host spells it.
    #[serde(default)]
    pub repos: Vec<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct NoteOk {
    pub note: RepoNote,
}

/// `workflow.put` (13.6): the workflow, the roles it uses, and the host's copy the owner was shown (`null`: the host had none).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkflowPut {
    pub workflow: Workflow,
    pub roles: Vec<Role>,
    #[serde(default)]
    pub seen: Option<Workflow>,
}

/// `added` and `kept` are Role ids: a Role the host has stays as the host has it.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowPutOk {
    pub workflow: Workflow,
    pub added: Vec<String>,
    pub kept: Vec<String>,
}

/// What `host_workflow_look` says of a host's copy: `state` is `absent`, `there` or `unreadable`. `roles`: every Role on the host, none
/// when unreadable.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct HostWorkflow {
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workflow: Option<Workflow>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extension: Option<String>,
    pub roles: Vec<Role>,
    /// That host takes a workflow with stage checks (`workflow.checks`). Filled by the forward from what the host lists; none does before R10.
    #[serde(default)]
    pub stage_checks: bool,
    /// The host's copy is a graph. Filled by the forward; no key where it is not one.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub graph: bool,
    /// That host takes a workflow with conditions (`graphs`). Filled as `stage_checks` is; no key where it does not.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub conditions: bool,
    /// That host takes a retry policy on a step (`retries`). Filled as `stage_checks` is; no key where it does not.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub retries: bool,
}
