//! Agent definitions (V2-1, IKE-336, docs/v2-agent-definitions-spec.md 12.4): the record that sits beside a Role. These types appear only in the
//! `agent_def.*` commands, which only a client with the cap `agent_defs` sends and only a proven Desktop may send. The last types are the answer of
//! `agent.activity` (V3-2, cap `agent_activity`), for a proven Desktop too. Every args type refuses a field
//! it does not know, so a request that carries any other field fails to decode and writes nothing.
//!
//! The record has two parts. `AgentLimits` is what a standing approval's content hash binds ("bound"); `AgentNotes` holds the six stored-only
//! fields, which nothing reads and no hash takes. Moving a field from one type to the other is a change a reviewer sees.
use super::task::{text_enum, RunMode};
use super::workflow::SkillRef;
use serde::{Deserialize, Serialize};

text_enum!(
    /// Availability (V0-4 C1). `configured` is only ever answered, never stored; a move names available, paused or terminated.
    AgentState { Draft = "draft", Configured = "configured", Available = "available", Paused = "paused", Terminated = "terminated" }
);

/// The ceiling: the shape of a Grant without runtimes (the record's one `runtime` is that), folders and gate kinds. Empty or absent means NOTHING.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentCeiling {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub modes: Vec<RunMode>,
    /// None: the Role's own model and effort stand.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub permission_modes: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub allow: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub deny: Vec<String>,
}

/// The budget of one run: the fields of `LimitsArg`, which has no `deny_unknown_fields`, so its own type.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentBudget {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_turns: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_budget_usd: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_seconds: Option<u64>,
}

/// The bound fields: the ONLY part of a record the content hash binds, and the only part V2-2 will enforce. V2-1 enforces nothing.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentLimits {
    pub runtime: String,
    #[serde(default)]
    pub ceiling: AgentCeiling,
    #[serde(default)]
    pub budget: AgentBudget,
}

/// The six stored-only fields (Q2 = b). Read by nobody in V2; never in a hash, a prompt or a check.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentNotes {
    #[serde(default)]
    pub system_prompt: String,
    /// Scope and name, as a Role's skills; never a rule's text.
    #[serde(default)]
    pub rules: Vec<SkillRef>,
    #[serde(default)]
    pub memory: String,
    #[serde(default)]
    pub delegation: String,
    #[serde(default)]
    pub output_contract: String,
    #[serde(default)]
    pub evaluation: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentDef {
    /// The Role's id, which is also the record's key.
    pub role: String,
    /// Raised by the host on every change of the record and of its Role; a client never sets it.
    pub version: u32,
    pub state: AgentState,
    pub limits: AgentLimits,
    pub notes: AgentNotes,
    /// SHA-256 of the JSON of `limits`: what the content hash of a rule binds.
    pub limits_hash: String,
    /// `desktop`, with the fingerprint of the key that proved the connection, of the last availability change.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decided_by: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decider_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decided_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// One field of the record and whether it is bound: in the content hash now, and enforced on a run from V2-2. Never called "enforced" while V2-1
/// alone is built.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentField {
    pub name: String,
    pub bound: bool,
}

/// The host's one list of the bound fields: exactly the JSON paths of `AgentLimits` (a test holds them equal).
pub const AGENT_BOUND: &[&str] = &["runtime", "ceiling.modes", "ceiling.model", "ceiling.permissionModes", "ceiling.allow", "ceiling.deny", "budget.maxTurns", "budget.maxBudgetUsd", "budget.maxSeconds"];
/// The six fields nobody reads in V2.
pub const AGENT_STORED_ONLY: &[&str] = &["notes.systemPrompt", "notes.rules", "notes.memory", "notes.delegation", "notes.outputContract", "notes.evaluation"];

/// `agent_def.save`: `version` 0 creates a draft; any other number is the version the client saw.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentDefSave {
    pub role: String,
    pub version: u32,
    pub limits: AgentLimits,
    #[serde(default)]
    pub notes: AgentNotes,
}

/// `agent_def.move`: to `available`, `paused` or `terminated`, from the version the client saw.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentDefMove {
    pub role: String,
    pub version: u32,
    pub to: AgentState,
}

/// A record `agent_def.list` could not read (V2-2, AC61): its Role and its version, which is an integer column that reads when the JSON does not.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentUnreadable {
    pub role: String,
    pub version: u32,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentDefsOk {
    pub agents: Vec<AgentDef>,
    pub fields: Vec<AgentField>,
    /// The records that could not be read, so one bad record does not hide the others. Absent when there is none (an older Desktop sees the V2-1 shape).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unreadable: Vec<AgentUnreadable>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentDefOk {
    pub agent: AgentDef,
    pub fields: Vec<AgentField>,
}

/// Every field with its flag, in the order of the two lists above.
pub fn agent_fields() -> Vec<AgentField> {
    AGENT_BOUND.iter().map(|n| (n, true)).chain(AGENT_STORED_ONLY.iter().map(|n| (n, false))).map(|(n, bound)| AgentField { name: (*n).to_string(), bound }).collect()
}

text_enum!(
    /// What an agent definition runs now, as `agent.activity` answers it (V3-2). The order matters: with several lần chạy going, the later word wins.
    #[derive(PartialOrd, Ord)]
    AgentNowWord { Idle = "idle", Starting = "starting", Running = "running", Waiting = "waiting", Unreadable = "unreadable" }
);

text_enum!(
    /// How the lần chạy that ended latest ended. `lost` comes from its state: the host restarted and the run was gone.
    AgentLastOutcome { Succeeded = "succeeded", Failed = "failed", Cancelled = "cancelled", LimitReached = "limit_reached", Lost = "lost" }
);

/// A lần chạy of an agent that has not ended: ids and a time, never a text of the Task or of the run.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentGoing {
    pub execution: String,
    pub task: String,
    /// The workflow run, when the Task is a step of one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run: Option<String>,
    pub started_at: String,
    /// Never `idle`.
    pub state: AgentNowWord,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentLast {
    pub ended_at: String,
    /// Absent when the run has no outcome, or one this host does not know.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outcome: Option<AgentLastOutcome>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentActivity {
    /// The Role's id, as in `agent_def.list`.
    pub role: String,
    pub now: AgentNowWord,
    /// Oldest first; empty when idle.
    pub going: Vec<AgentGoing>,
    /// Absent: not known. It never says the agent did not run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last: Option<AgentLast>,
}

/// The answer of `agent.activity`: one entry for each definition record, oldest record first.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentActivityOk {
    pub agents: Vec<AgentActivity>,
}
