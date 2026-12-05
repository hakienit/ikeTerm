//! The workflow schema, version 2 (Phase 4, W1; docs/p4-workflow-spec.md): the roles of a team and the workflows made of them. Plain data, no
//! code. It grows out of the Desktop's Framework (`src/lib/framework.ts`): the same stages, steps by role, fix loop and gate. The host owns
//! it (`host/store.rs`, `host/workflow.rs`) so that a workflow can run when the app is closed.
use serde::{Deserialize, Serialize};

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

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct WorkflowStep {
    pub id: String,
    /// The `id` of a Role.
    pub role: String,
    /// What the step does; may use `{{task}}`, `{{ticket}}` and `{{prev}}`.
    pub task: String,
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
}
