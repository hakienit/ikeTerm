//! A run read as the nodes of its graph (docs/v5-run-canvas-spec.md 14.2). No task text is in `RunNodesOk`, and the texts of one node
//! come only filtered, in `RunNodeTextOk`. `state`, `why` and `outcome` are words and not enums: a later host adds some, and an older
//! Desktop shows the word it does not know.

use super::graph::{GraphEdge, NodeKind};
use super::workflow::EvalFindings;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

fn is_false(b: &bool) -> bool {
    !*b
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunNodesOk {
    pub run: String,
    /// The names of the Roles its nodes name, as the run's snapshot has them.
    pub roles: BTreeMap<String, String>,
    /// In the order of `graph_of`.
    pub nodes: Vec<RunNode>,
    pub edges: Vec<GraphEdge>,
    /// Older attempts were left out to fit one frame.
    #[serde(default, skip_serializing_if = "is_false")]
    pub cut: bool,
    /// One for each stage of the run that has a condition.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conditions: Vec<RunCondition>,
}

/// What a stage's run has of its condition (16.4). `result` not there: not judged yet.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct RunCondition {
    pub stage: String,
    pub condition: super::Condition,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result: Option<super::ConditionResult>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunNode {
    pub id: String,
    pub kind: NodeKind,
    pub stage: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// `loop`: the rounds there may be. `agent` with a retry policy: the attempts there may be of the round it is in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<u32>,
    /// `agent` only, while its step waits to be tried again; `state` is then `retry`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retry: Option<super::RetryWait>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub checks: Vec<String>,
    /// `wait` only.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub steps: Vec<RunNodeStep>,
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
    /// `loop` only: the round the stage is in, from 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub round: Option<u32>,
    /// All its runs, every round, also those `tries` leaves out.
    pub attempts: u32,
    /// By round, then by attempt.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tries: Vec<NodeTry>,
    /// `approval` and `push`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gate: Option<NodeGate>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct RunNodeStep {
    pub id: String,
    pub role: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NodeTry {
    pub execution: String,
    pub round: u32,
    pub attempt: u32,
    pub outcome: String,
    pub started_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cost_usd: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turns: Option<u32>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NodeGate {
    pub id: String,
    pub asked_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decided_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<String>,
}

/// `wfrun.compare` (15.1): two runs of one workflow.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct RunPair {
    /// The run.
    pub id: String,
    pub with: String,
}

/// What `wfrun.nodes` of two runs does not tell apart. No word of a task or of an answer is in it.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunCompareOk {
    /// The runs were not built from the same workflow, Roles and agent definitions.
    pub changed: bool,
    /// Of `id`, every round counted.
    pub findings: EvalFindings,
    /// Of `with`.
    pub with_findings: EvalFindings,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct RunNodeGet {
    /// The run.
    pub id: String,
    pub node: String,
    /// `input` is the whole prompt, and no other text is answered.
    #[serde(default, skip_serializing_if = "is_false")]
    pub whole: bool,
}

/// `Debug` prints no word of a text.
#[derive(Serialize, Deserialize, Clone, PartialEq)]
pub struct NodeText {
    pub text: String,
    /// How many bytes are missing between `text` and `tail`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub left: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tail: Option<String>,
}

impl std::fmt::Debug for NodeText {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "NodeText({} bytes, left: {:?})", self.text.len() + self.tail.as_ref().map_or(0, String::len), self.left)
    }
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct RunNodeTextOk {
    /// `ok` or `secrets_unread`.
    pub state: String,
    /// The run the texts are of: the newest of the node.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub execution: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub round: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attempt: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<NodeText>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<NodeText>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failure: Option<NodeText>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<NodeText>,
}
