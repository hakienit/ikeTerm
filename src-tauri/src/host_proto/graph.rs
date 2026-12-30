//! A workflow drawn as a graph (docs/v5-run-canvas-spec.md 12.2). Plain data, no code: a node holds a Role, a task text,
//! the names of checks, the label of an approval and a number of rounds. `host/graph.rs` converts it from and to stages.

use super::workflow::{Condition, Retry, WorkflowStep};
use serde::{Deserialize, Serialize};

/// Most nodes and edges of a graph that is SAVED. The conversion of a stage chain has no limit of its own.
pub const GRAPH_NODES_MAX: usize = 200;
pub const GRAPH_EDGES_MAX: usize = 400;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Graph {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub stages: Vec<GraphStage>,
    /// The first one is the start.
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<GraphEdge>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct GraphStage {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub condition: Option<Condition>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct GraphEdge {
    pub from: String,
    pub to: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum NodeKind {
    Agent,
    Fork,
    Join,
    Loop,
    Wait,
    Check,
    Approval,
    Push,
}

/// One struct for every kind, so that a field nobody knows never parses; a known field on the wrong kind is refused by the rules
/// of a graph (`host/graph.rs`).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct GraphNode {
    pub id: String,
    pub kind: NodeKind,
    /// The id of its stage.
    pub stage: String,
    /// `agent`: the Role of the step. `loop`: the Role of the fixer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    /// `agent` only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task: Option<String>,
    /// `loop` only: the most rounds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<u32>,
    /// `approval`, and `push` when the stage has a text for it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// `check` only: the names of a stage's checks, in their order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub checks: Vec<String>,
    /// `wait` only: the steps a person does.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub steps: Vec<WorkflowStep>,
    /// `agent` only (17.1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retry: Option<Retry>,
}
