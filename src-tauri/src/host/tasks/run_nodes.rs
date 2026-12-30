//! A run read as the nodes of its graph, and the text of one node (docs/v5-run-canvas-spec.md 14.2 and 14.3). It starts nothing.

use super::*;
use super::evals::RESULTS_AT_ONCE;
use crate::host::evals::add_findings;
use crate::host::graph::graph_of;
use crate::host::workflow::roles_used;
use crate::host::run_nodes::{fit, views, Facts, ANSWER_MAX};
use crate::host::runtime::drop_cut_words;
use crate::host::steprun::task_part;
use crate::host::workflow::FIXER;
use std::collections::{BTreeMap, HashSet};

/// What this read needs of the snapshot a run keeps.
#[derive(serde::Deserialize)]
struct Kept {
    workflow: Workflow,
    #[serde(default)]
    roles: Vec<Role>,
    /// Role id to the definition the run was built from; absent in a run made before, or with none. Read by the comparison alone,
    /// so that a shape this host does not know does not take the drawing of a run with it.
    #[serde(default)]
    agents: BTreeMap<String, Value>,
}

#[derive(serde::Deserialize, PartialEq)]
struct Pin {
    version: u32,
    limits: AgentLimits,
}

/// A workflow, and of each Role it names that Role and its definition.
type Built<'a> = (&'a Workflow, BTreeMap<String, (Option<&'a Role>, Option<&'a Pin>)>);

fn unread() -> ErrorBody {
    err(ErrorCode::Internal, crate::lang::tr("Không đọc được quy trình mà lần chạy này đã giữ.", "The workflow this run kept cannot be read."))
}

impl Kept {
    /// The definitions as values: an update of ikeTerm that writes one more default is no difference.
    fn pins(&self) -> Result<BTreeMap<String, Pin>, ErrorBody> {
        self.agents.iter().map(|(role, pin)| serde_json::from_value(pin.clone()).map(|p| (role.clone(), p))).collect::<Result<_, _>>().map_err(|_| unread())
    }

    /// What the run was built from: the order of the Roles, and a Role no step names, are no difference.
    fn built<'a>(&'a self, pins: &'a BTreeMap<String, Pin>) -> Built<'a> {
        let of = |id: String| {
            let used = (self.roles.iter().find(|r| r.id == id), pins.get(&id));
            (id, used)
        };
        (&self.workflow, roles_used(&self.workflow).into_iter().map(of).collect())
    }
}

// The most bytes of each text of a node; a longer one keeps its first and last half.
const INPUT_MAX: usize = crate::host::store::PROMPT_MAX;
const OUTPUT_MAX: usize = 64 * 1024;
const NOTE_TEXT_MAX: usize = 4 * 1024;

/// The texts of one node as the store has them: nothing of them has met the filter.
#[derive(Default)]
struct Raw {
    execution: Option<String>,
    round: Option<u32>,
    attempt: Option<u32>,
    input: Option<String>,
    output: Option<String>,
    failure: Option<String>,
    note: Option<String>,
}

impl Raw {
    fn nothing(&self) -> bool {
        [&self.input, &self.output, &self.failure, &self.note].iter().all(|t| t.as_deref().is_none_or(str::is_empty))
    }
}

impl Tasks {
    fn kept_run(&self, id: &str) -> Result<(Kept, Facts), ErrorBody> {
        let (snapshot, facts) = self.store.run_node_facts(id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no run {id}")))?;
        let kept: Kept = serde_json::from_str(&snapshot).map_err(|_| unread())?;
        Ok((kept, facts))
    }

    pub fn wfrun_nodes(&self, id: &str) -> Result<RunNodesOk, ErrorBody> {
        let (kept, facts) = self.kept_run(id)?;
        let graph = graph_of(&kept.workflow);
        let nodes = views(&graph, &facts);
        let named: HashSet<&str> = nodes.iter().flat_map(|n| n.role.iter().chain(n.steps.iter().map(|s| &s.role))).map(String::as_str).collect();
        let roles: BTreeMap<String, String> = kept.roles.into_iter().filter(|r| named.contains(r.id.as_str())).map(|r| (r.id, r.name)).collect();
        let conditions = kept
            .workflow
            .stages
            .iter()
            .filter_map(|s| Some(RunCondition { stage: s.id.clone(), condition: s.condition.clone()?, result: facts.stages.iter().find(|x| x.id == s.id).and_then(|x| x.condition.clone()) }))
            .collect();
        Ok(fit(RunNodesOk { run: id.into(), roles, nodes, edges: graph.edges, cut: false, conditions }, ANSWER_MAX))
    }

    /// Two runs of one workflow (15.1): what `wfrun.nodes` of each does not say. No text of either leaves: only whether they were built
    /// from the same, and their findings as numbers.
    pub fn wfrun_compare(&self, a: &RunPair) -> Result<RunCompareOk, ErrorBody> {
        let (kept, facts) = self.kept_run(&a.id)?;
        let (other, others) = self.kept_run(&a.with)?;
        if kept.workflow.id != other.workflow.id {
            return Err(err(ErrorCode::InvalidArgs, crate::lang::tr("Hai lần chạy thuộc hai quy trình khác nhau.", "The two runs are of two workflows.")));
        }
        let (pins, others_pins) = (kept.pins()?, other.pins()?);
        #[cfg(test)]
        super::item_view::hold::wait(self.store.dir());
        let (findings, with_findings) = (self.findings_of(&facts)?, self.findings_of(&others)?);
        // a run deleted meanwhile has lost answers: a count short of them is no count of it
        for id in [&a.id, &a.with] {
            if self.store.wfrun_get(id).map_err(from_store)?.is_none() {
                return Err(err(ErrorCode::NotFound, format!("no run {id}")));
            }
        }
        Ok(RunCompareOk { changed: kept.built(&pins) != other.built(&others_pins), findings, with_findings })
    }

    /// The findings of a run as `eval.stats` counts them: in the answers of its lần chạy that succeeded, every round, a few at a time so
    /// that the store is let go between.
    fn findings_of(&self, facts: &Facts) -> Result<EvalFindings, ErrorBody> {
        let ids: Vec<String> = facts.tasks.iter().flat_map(|t| &t.tries).filter(|x| x.outcome == Some(RunOutcome::Succeeded)).map(|x| x.execution.clone()).collect();
        let mut sum = EvalGroup::default();
        for some in ids.chunks(RESULTS_AT_ONCE) {
            for (_, text) in self.store.execution_results(some).map_err(from_store)? {
                add_findings(&mut sum, &text);
            }
        }
        Ok(sum.findings)
    }

    /// Which texts a node has (the table of 14.3): of several Tasks the one of the newest round, of its lần chạy the last. `words`: also
    /// what that Task and its lần chạy say. `None`: the node has nothing to show.
    fn node_raw(&self, a: &RunNodeGet, words: bool) -> Result<Option<Raw>, ErrorBody> {
        let (kept, facts) = self.kept_run(&a.id)?;
        let node = views(&graph_of(&kept.workflow), &facts).into_iter().find(|n| n.id == a.node).ok_or_else(|| err(ErrorCode::NotFound, format!("no node {} in run {}", a.node, a.id)))?;
        let Some(stage) = facts.stages.iter().find(|s| s.id == node.stage) else { return Ok(None) };
        let step = node.id.strip_prefix(&format!("{}:", stage.id)).unwrap_or_default();
        let newest = |step: &str| facts.tasks.iter().filter(|t| t.stage == stage.id && t.step == step).max_by_key(|t| t.round);
        // the note of a stage is a node's only when the stage ended at that node
        let ended_here = matches!(node.state.as_str(), "failed" | "defects_left");
        let of_stage = |here: bool| stage.note.clone().filter(|_| here);
        let (task, note) = match node.kind {
            NodeKind::Agent => (newest(step), stage.steps.iter().find(|p| p.id == step).and_then(|p| p.note.clone())),
            NodeKind::Loop => (newest(FIXER), of_stage(ended_here)),
            // the owner's words stand on a stage they failed, and on the steps of one they passed
            NodeKind::Wait => (None, of_stage(ended_here).or_else(|| stage.steps.iter().find_map(|p| p.note.clone()))),
            NodeKind::Check | NodeKind::Approval => (None, of_stage(ended_here)),
            // a push that is over leaves the address it went to, or why nothing went
            NodeKind::Push => (None, of_stage(ended_here || node.state == "succeeded")),
            NodeKind::Fork | NodeKind::Join => (None, None),
        };
        let mut raw = Raw { note, ..Raw::default() };
        if node.kind == NodeKind::Wait {
            let def = kept.workflow.stages.iter().find(|s| s.id == stage.id);
            raw.input = def.map(|d| d.steps.iter().map(|s| s.task.as_str()).collect::<Vec<_>>().join("\n\n"));
        }
        let Some(task) = task else { return Ok((!raw.nothing()).then_some(raw)) };
        if words {
            // the Task was there a moment ago: gone now, its run was deleted in between
            let words = self.store.run_task_words(&task.id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no run {}", a.id)))?;
            (raw.execution, raw.round, raw.attempt) = (words.execution, Some(words.round), words.attempt);
            // "Xem toàn bộ": the whole prompt, and no other text
            if a.whole {
                (raw.input, raw.note) = (Some(words.prompt), None);
            } else {
                raw.input = Some(task_part(&words.prompt).to_string());
                (raw.output, raw.failure) = (words.result, words.failure);
            }
        }
        Ok(Some(raw))
    }

    /// The text of one node, each through the filter of the run record, or no text (AC66). It can wait for the key store: not for the
    /// engine's pass, and under no lock.
    pub fn wfrun_node_text(&self, a: &RunNodeGet) -> Result<RunNodeTextOk, ErrorBody> {
        let answer = |state: &str| RunNodeTextOk { state: state.into(), execution: None, round: None, attempt: None, input: None, output: None, failure: None, note: None };
        // looked up first: `not_found` is said at once, and a node with nothing to show asks no key store. Nothing of it is held on.
        if self.node_raw(a, false)?.is_none() {
            return Ok(answer("ok"));
        }
        let Some(mut run) = self.records_run() else { return Ok(answer("secrets_unread")) };
        let Some(filter) = run.filter(&self.registry.secrets()) else { return Ok(answer("secrets_unread")) };
        // read only now: a run deleted while the filter was waited for is not found (AC61)
        let raw = self.node_raw(a, true)?.unwrap_or_default();
        let clean = |text: Option<String>, max: usize| {
            text.filter(|t| !t.is_empty()).map(|t| {
                let cut = filter.text(&drop_cut_words(&t), max);
                NodeText { left: cut.tail.is_some().then_some(cut.left as u64), text: cut.text, tail: cut.tail }
            })
        };
        Ok(RunNodeTextOk {
            state: "ok".into(),
            execution: raw.execution,
            round: raw.round,
            attempt: raw.attempt,
            input: clean(raw.input, INPUT_MAX),
            output: clean(raw.output, OUTPUT_MAX),
            failure: clean(raw.failure, NOTE_TEXT_MAX),
            note: clean(raw.note, NOTE_TEXT_MAX),
        })
    }
}
