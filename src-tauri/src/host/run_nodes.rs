//! The state of every node of a run's graph, from the facts of one read of the store (docs/v5-run-canvas-spec.md 14.4 and 14.5).
//! Pure: no store, no clock, no error, and no panic on any store. The facts hold no prompt and no result.

use crate::host::workflow::{CHECK_FIXER, FIXER};
use crate::host_proto::{
    ExecutionObserved, GateKind, GateState, Graph, GraphNode, NodeGate, NodeKind, NodeTry, RunNode, RunNodeStep, RunNodesOk, RunOutcome, RunStage, StepState,
};

// The engine's fixed notes, a second time: a test holds each to the sources that write them.
const GATE_REJECTED: &str = "the user rejected the gate of the stage";
const GATE_BEFORE_REJECTED: &str = "the user rejected the gate of the stage before";
const RESTARTED: &str = "the host restarted";
const EARLIER_STEP: &str = "an earlier step did not go through";
const EARLIER_STAGE: &str = "an earlier stage did not go through";
const NOT_PUSHED: &str = "not pushed";
const NOTHING_TO_PUSH: &str = "nothing to push";

pub struct Facts {
    pub stages: Vec<RunStage>,
    /// The stage gates of the run, and the `after_result` gates of its steps' Tasks.
    pub gates: Vec<GateFacts>,
    pub tasks: Vec<TaskFacts>,
}

pub struct GateFacts {
    pub id: String,
    pub kind: GateKind,
    pub state: GateState,
    pub task: String,
    pub stage: Option<String>,
    pub created_at: String,
    pub decided_at: Option<String>,
    pub decided_by: Option<String>,
    /// A push gate's commit is on origin.
    pub pushed: bool,
    pub push_failed: bool,
}

pub struct TaskFacts {
    pub id: String,
    pub stage: String,
    pub step: String,
    pub round: u32,
    pub tries: Vec<TryFacts>,
}

pub struct TryFacts {
    pub execution: String,
    pub attempt: u32,
    pub observed: ExecutionObserved,
    pub outcome: Option<RunOutcome>,
    pub exit_code: Option<i32>,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub cost_usd: Option<f64>,
    pub turns: Option<u32>,
    /// Which automatic retry it is (17.3); `None` for a start somebody or a run made.
    pub retry: Option<u32>,
}

/// The node an event line or a push of `kind` is about; `None`: it is about a stage or the whole run.
pub fn node_at(kind: &str, stage: &str, step: Option<&str>, manual: bool) -> Option<String> {
    let of = |node: &str| Some(format!("{stage}:{node}"));
    match (kind, step) {
        ("wfrun.step", Some(_)) if manual => of(".wait"),
        ("wfrun.step", Some(step)) => of(step),
        ("wfrun.round", _) => of(FIXER),
        ("wfrun.skills_missing", Some(CHECK_FIXER)) | ("wfrun.checks_failed", _) => of(".checks"),
        ("wfrun.skills_missing", Some(step)) => of(step),
        _ => None,
    }
}

/// The most bytes `wfrun.nodes` answers as JSON: a frame holds 1 MiB.
pub const ANSWER_MAX: usize = 900 * 1024;

/// Leaves older attempts out until the answer fits `max`: the newest of every node stays, older ones are taken newest first, and
/// `attempts` still says how many there are.
pub fn fit(mut answer: RunNodesOk, max: usize) -> RunNodesOk {
    let bytes = |v: &RunNodesOk| serde_json::to_string(v).map_or(usize::MAX, |s| s.len());
    if bytes(&answer) <= max {
        return answer;
    }
    let mut older: Vec<(usize, NodeTry)> = vec![];
    for (i, node) in answer.nodes.iter_mut().enumerate() {
        let newest = node.tries.pop();
        older.extend(node.tries.drain(..).map(|t| (i, t)));
        node.tries.extend(newest);
    }
    older.sort_by(|a, b| b.1.started_at.cmp(&a.1.started_at));
    answer.cut = true;
    let mut used = bytes(&answer);
    for (i, one) in older {
        used = used.saturating_add(serde_json::to_string(&one).map_or(max, |s| s.len() + 1));
        if used > max {
            break;
        }
        answer.nodes[i].tries.push(one);
    }
    answer.nodes.iter_mut().for_each(|n| n.tries.sort_by_key(|t| (t.round, t.attempt)));
    answer
}

type Shown = (&'static str, Option<&'static str>);

fn word(state: StepState) -> &'static str {
    match state {
        StepState::Pending => "pending",
        StepState::Running => "running",
        StepState::Succeeded => "succeeded",
        StepState::Failed => "failed",
        StepState::Skipped => "skipped",
        StepState::Cancelled => "cancelled",
        StepState::DefectsLeft => "defects_left",
    }
}

fn why_of(note: Option<&str>) -> Option<&'static str> {
    match note? {
        GATE_REJECTED => Some("rejected"),
        GATE_BEFORE_REJECTED => Some("gate_before"),
        RESTARTED => Some("restarted"),
        EARLIER_STEP | EARLIER_STAGE => Some("before"),
        NOT_PUSHED => Some("not_pushed"),
        NOTHING_TO_PUSH => Some("nothing_to_push"),
        _ => None,
    }
}

/// Why a node that is no step was skipped: the reason of its stage. A restart puts its note on every stage it ends, ran or not, and
/// only a step says `restarted` of itself when it never started.
fn skipped(stage: &RunStage) -> Shown {
    ("skipped", why_of(stage.note.as_deref()).filter(|w| *w != "restarted").or(Some("before")))
}

fn stage_gate<'a>(facts: &'a Facts, stage: &str) -> Option<&'a GateFacts> {
    facts.gates.iter().filter(|g| g.kind == GateKind::Stage && g.stage.as_deref() == Some(stage)).max_by(|a, b| a.created_at.cmp(&b.created_at))
}

/// A step, and the nodes around the steps.
fn around_steps(node: &GraphNode, stage: &RunStage, facts: &Facts) -> Shown {
    let any = |s: StepState| stage.steps.iter().any(|p| p.state == s);
    let all = |s: StepState| !stage.steps.is_empty() && stage.steps.iter().all(|p| p.state == s);
    match node.kind {
        NodeKind::Fork => {
            let began = stage.round > 0
                || facts.tasks.iter().any(|t| t.stage == stage.id)
                || [StepState::Running, StepState::Succeeded, StepState::Failed, StepState::DefectsLeft].into_iter().any(any);
            match () {
                _ if began => ("succeeded", None),
                _ if all(StepState::Skipped) => skipped(stage),
                _ if any(StepState::Cancelled) => ("cancelled", None),
                _ => ("pending", None),
            }
        }
        NodeKind::Join => match () {
            _ if all(StepState::Succeeded) => ("succeeded", None),
            _ if any(StepState::Cancelled) => ("cancelled", None),
            _ if any(StepState::Failed) || any(StepState::Skipped) || any(StepState::DefectsLeft) => skipped(stage),
            _ => ("pending", None),
        },
        NodeKind::Wait => match stage.state {
            _ if all(StepState::Succeeded) => ("succeeded", None),
            StepState::Running => ("waiting", None),
            StepState::Skipped => skipped(stage),
            state => (word(state), why_of(stage.note.as_deref())),
        },
        _ => {
            let Some(row) = stage.steps.iter().find(|p| node.id == format!("{}:{}", stage.id, p.id)) else { return ("pending", None) };
            let held = row.state == StepState::Succeeded
                && facts.tasks.iter().filter(|t| t.stage == stage.id && t.step == row.id).max_by_key(|t| t.round).is_some_and(|t| {
                    facts.gates.iter().any(|g| g.kind == GateKind::AfterResult && g.task == t.id && g.state == GateState::Pending)
                });
            (word(row.state), if held { Some("result_gate") } else { why_of(row.note.as_deref()) })
        }
    }
}

/// The end of a stage: its loop, checks, approval or push, `ends` in the order of the graph. The first one not passed is where the
/// stage stands, and those behind it are not reached.
fn end_of_stage(ends: &[&GraphNode], stage: &RunStage, facts: &Facts) -> Vec<Shown> {
    let gate = stage_gate(facts, &stage.id);
    let all = !stage.steps.is_empty() && stage.steps.iter().all(|p| p.state == StepState::Succeeded);
    let has_row = |n: &GraphNode| match n.kind {
        NodeKind::Check => !stage.checks.is_empty(),
        NodeKind::Approval | NodeKind::Push => gate.is_some(),
        _ => false,
    };
    let passed: Vec<bool> = ends
        .iter()
        .enumerate()
        .map(|(i, n)| {
            stage.state == StepState::Succeeded
                || ends.iter().skip(i + 1).any(|later| has_row(later))
                || match n.kind {
                    NodeKind::Loop => all && stage.state == StepState::Running && !facts.tasks.iter().any(|t| t.stage == stage.id && t.step == FIXER && t.round == stage.round),
                    NodeKind::Check => n.checks.iter().all(|name| stage.checks.iter().any(|c| &c.name == name && c.state == "passed")),
                    NodeKind::Approval => gate.is_some_and(|g| g.state == GateState::Approved),
                    NodeKind::Push => gate.is_some_and(|g| g.pushed),
                    _ => false,
                }
        })
        .collect();
    let stands = passed.iter().position(|p| !p);
    ends.iter()
        .zip(&passed)
        .enumerate()
        .map(|(i, (n, passed))| {
            if *passed {
                return ("succeeded", why_of(stage.note.as_deref()).filter(|w| n.kind == NodeKind::Push && matches!(*w, "not_pushed" | "nothing_to_push")));
            }
            let here = stands == Some(i);
            match stage.state {
                StepState::Skipped => skipped(stage),
                StepState::Cancelled => ("cancelled", None),
                StepState::Failed if here && all => {
                    let no = gate.filter(|g| matches!(n.kind, NodeKind::Approval | NodeKind::Push) && g.state == GateState::Rejected);
                    let why = match no {
                        // the host rejects a gate that waited when it starts again
                        Some(g) if g.decided_by.as_deref() == Some("host") => Some("restarted"),
                        Some(_) => why_of(stage.note.as_deref()).or(Some("rejected")),
                        None => why_of(stage.note.as_deref()),
                    };
                    ("failed", why)
                }
                StepState::DefectsLeft if here => ("defects_left", None),
                StepState::Failed | StepState::DefectsLeft => ("skipped", Some("before")),
                StepState::Running if here && !all => (if n.kind == NodeKind::Loop && stage.round > 0 { "running" } else { "pending" }, None),
                StepState::Running if here => match (n.kind, gate) {
                    (NodeKind::Approval, Some(g)) if g.state == GateState::Pending => ("waiting", None),
                    (NodeKind::Push, Some(g)) if g.push_failed => ("waiting", Some("push_failed")),
                    (NodeKind::Push, Some(g)) if g.state == GateState::Pending => ("waiting", None),
                    _ => ("running", None),
                },
                _ => ("pending", None),
            }
        })
        .collect()
}

fn tries(node: &GraphNode, stage: &str, facts: &Facts) -> Vec<NodeTry> {
    let step = match node.kind {
        NodeKind::Agent => node.id.strip_prefix(&format!("{stage}:")),
        NodeKind::Loop => Some(FIXER),
        NodeKind::Check => Some(CHECK_FIXER),
        _ => None,
    };
    let mut tries: Vec<NodeTry> = facts
        .tasks
        .iter()
        .filter(|t| t.stage == stage && Some(t.step.as_str()) == step)
        .flat_map(|t| t.tries.iter().map(|x| one_try(t.round, x)))
        .collect();
    tries.sort_by_key(|t| (t.round, t.attempt));
    tries
}

fn one_try(round: u32, x: &TryFacts) -> NodeTry {
    let outcome = match x.observed {
        ExecutionObserved::Starting | ExecutionObserved::Running => "running",
        ExecutionObserved::Lost => "lost",
        ExecutionObserved::Exited => x.outcome.map_or(if x.exit_code == Some(0) { "succeeded" } else { "failed" }, |o| o.as_str()),
    };
    // a lost run has an end in the store, the time the host came back: no end anyone saw
    let ended_at = x.ended_at.clone().filter(|_| outcome != "lost");
    let time = |t: &str| chrono::DateTime::parse_from_rfc3339(t).ok();
    let ms = ended_at.as_deref().and_then(time).zip(time(&x.started_at)).and_then(|(end, start)| u64::try_from((end - start).num_milliseconds()).ok());
    NodeTry {
        execution: x.execution.clone(),
        round,
        attempt: x.attempt,
        outcome: outcome.into(),
        started_at: x.started_at.clone(),
        ended_at,
        ms,
        cost_usd: x.cost_usd,
        turns: x.turns,
    }
}

/// The `max` of a node (17.8). An agent with a policy: the number of the newest attempt, less the automatic retries it counts, and
/// those the policy has; so "Chạy tiếp" raises it, and before the first attempt it is one and the policy's.
fn max_of(node: &GraphNode, facts: &Facts) -> Option<u32> {
    let Some(policy) = node.retry.filter(crate::host::workflow::retry_fits) else { return node.max };
    let step = node.id.strip_prefix(&format!("{}:", node.stage));
    let newest = facts
        .tasks
        .iter()
        .filter(|t| t.stage == node.stage && Some(t.step.as_str()) == step)
        .flat_map(|t| t.tries.iter().map(|x| (t.round, x.attempt, x.retry.unwrap_or(0))))
        .max();
    Some(newest.map_or(1, |(_, attempt, retried)| attempt.saturating_sub(retried)).saturating_add(policy.extra))
}

/// The nodes of `graph` (of `graph_of`), in its order. A node of a stage the facts do not have is `pending`.
pub fn views(graph: &Graph, facts: &Facts) -> Vec<RunNode> {
    let is_end = |n: &GraphNode| matches!(n.kind, NodeKind::Loop | NodeKind::Check | NodeKind::Approval | NodeKind::Push);
    graph
        .nodes
        .iter()
        .map(|node| {
            let stage = facts.stages.iter().find(|s| s.id == node.stage);
            let (state, why) = match stage {
                None => ("pending", None),
                // by what the run stored, not by the note: every node of it is there for that one reason
                Some(stage) if stage.passed_over => ("skipped", Some("condition")),
                Some(stage) if is_end(node) => {
                    let ends: Vec<&GraphNode> = graph.nodes.iter().filter(|n| n.stage == stage.id && is_end(n)).collect();
                    let at = ends.iter().position(|n| n.id == node.id);
                    at.and_then(|i| end_of_stage(&ends, stage, facts).get(i).copied()).unwrap_or(("pending", None))
                }
                Some(stage) => around_steps(node, stage, facts),
            };
            // only a step that runs keeps a wait, so it says what the node is doing
            let waits = stage.and_then(|s| s.steps.iter().find(|p| node.id == format!("{}:{}", s.id, p.id))).and_then(|p| p.retry.clone());
            let (state, why) = if waits.is_some() { ("retry", None) } else { (state, why) };
            let tries = tries(node, &node.stage, facts);
            let gate = matches!(node.kind, NodeKind::Approval | NodeKind::Push).then(|| stage_gate(facts, &node.stage)).flatten();
            RunNode {
                id: node.id.clone(),
                kind: node.kind,
                stage: node.stage.clone(),
                role: node.role.clone(),
                label: node.label.clone(),
                max: max_of(node, facts),
                retry: waits,
                checks: node.checks.clone(),
                steps: node.steps.iter().map(|s| RunNodeStep { id: s.id.clone(), role: s.role.clone() }).collect(),
                state: state.into(),
                why: why.map(Into::into),
                round: stage.filter(|_| node.kind == NodeKind::Loop).map(|s| s.round),
                attempts: u32::try_from(tries.len()).unwrap_or(u32::MAX),
                tries,
                gate: gate.map(|g| NodeGate { id: g.id.clone(), asked_at: g.created_at.clone(), decided_at: g.decided_at.clone(), by: g.decided_by.clone() }),
            }
        })
        .collect()
}

#[cfg(test)]
#[path = "run_nodes_tests.rs"]
mod tests;
