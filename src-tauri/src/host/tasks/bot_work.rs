//! The tools about work (IKE-514): the board, one Việc and its history, runs and Tasks. Each asks the scope before it builds a row,
//! and each row is a type of its own that names what it gives.
use super::bot_tools::{coded, drop_last, id, is_id, key_word, name, opt_id, seen, size, time, value, who, Body, List, Row, Scope, Units, LOOKED, UNREADABLE};
use super::transcripts::text_out;
use super::{from_store, Tasks};
use crate::host::redact::Filter;
use crate::host::store::bot::{effective_state, BotExecution, BotRun};
use crate::host_proto::*;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;

/// The most lần chạy of one record.
const EXECUTIONS: u32 = 100;
const RUNTIMES: [&str; 3] = ["terminal", "claude", "fake"];
const LIMIT_KINDS: [&str; 2] = ["five_hour", "limit"];
pub(super) const PLACE_REASONS: [&str; 5] = ["gone", "stopped", "cancelled", "item", "assignee"];
const NODE_STATES: [&str; 9] = ["pending", "running", "waiting", "retry", "succeeded", "failed", "defects_left", "skipped", "cancelled"];
const NODE_REASONS: [&str; 9] = ["condition", "before", "result_gate", "gate_before", "rejected", "restarted", "push_failed", "not_pushed", "nothing_to_push"];
const TRY_OUTCOMES: [&str; 6] = ["running", "lost", "succeeded", "failed", "cancelled", "limit_reached"];

/// What was asked for, after the arguments were read.
#[derive(Default)]
pub(super) struct Want {
    pub(super) id: String,
    /// The word of a Việc status, a run state or a Task state.
    pub(super) state: Option<&'static str>,
    /// The place a list goes on from.
    pub(super) after: Option<String>,
    pub(super) limit: usize,
    /// The repo a tool was asked about, checked against the app's own strings before anything is read.
    pub(super) repo: String,
}

/// What a tool found: its part of the answer, and whether a record was left out by scope. `None`: no such record in scope.
pub(super) type Found = Option<(Box<dyn Body>, bool)>;

/// The word of `list` that `s` is, else `unreadable`.
pub(super) fn one_of(s: &str, list: &[&'static str]) -> &'static str {
    list.iter().find(|w| **w == s).copied().unwrap_or(UNREADABLE)
}

fn word<T: Copy>(s: &str, parse: fn(&str) -> Option<T>, as_str: fn(T) -> &'static str) -> &'static str {
    parse(s).map_or(UNREADABLE, as_str)
}

fn opt_word<T: Copy>(s: Option<&str>, parse: fn(&str) -> Option<T>, as_str: fn(T) -> &'static str) -> Option<&'static str> {
    s.map(|s| word(s, parse, as_str))
}

/// A node of a run is named by its stage and its step or kind of end, each under the id rule.
fn node_id(s: &str) -> String {
    let shaped = s.split_once(':').is_some_and(|(stage, rest)| is_id(stage) && is_id(rest.strip_prefix('.').unwrap_or(rest)));
    if shaped { s.into() } else { UNREADABLE.into() }
}

fn commit(s: &str) -> String {
    if (1..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_hexdigit()) { s.into() } else { UNREADABLE.into() }
}

fn branch(s: &str) -> String {
    if (1..=100).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"/._-".contains(&b)) { s.into() } else { UNREADABLE.into() }
}

/// Whether the host knows every word of `bot_signal_words`.
pub(super) fn signals_known(words: &[(String, String)]) -> bool {
    words.iter().all(|(of, word)| match of.as_str() {
        "gate" => GateState::parse(word).is_some(),
        "plan" => PlanState::parse(word).is_some(),
        "wish" => TaskDesired::parse(word).is_some(),
        "observed" => ExecutionObserved::parse(word).is_some(),
        _ => RunPhase::parse(word).is_some(),
    })
}

/// The state of a root Task as the board reads it; not read when the wish for it is a word the host does not know, which the board
/// takes as `run`.
fn root_state(desired: &str, observed: &str, run: Option<&str>) -> &'static str {
    TaskDesired::parse(desired).and_then(|_| effective_state(desired, observed, run).ok()).map_or(UNREADABLE, TaskObserved::as_str)
}

/// A word an agent wrote: given only when the filter leaves every character of it as it is, and then in its shape.
fn as_written(filter: &Filter, s: &str, shape: fn(&str) -> String) -> String {
    if text_out(filter, s).is_some_and(|t| t == s) { shape(s) } else { UNREADABLE.into() }
}

/// The first `limit` rows that `row` makes of `found` (newest first, with one more than is looked at when more are there), each with
/// the place of its record; the place of the last record looked at when more are there; and whether `row` left one out.
#[allow(clippy::type_complexity)]
pub(super) fn page<C, R>(found: Vec<C>, limit: usize, place: impl Fn(&C) -> String, mut row: impl FnMut(C) -> Result<Option<R>, ErrorBody>) -> Result<(Vec<(String, R)>, Option<String>, bool), ErrorBody> {
    let total = found.len();
    let (mut rows, mut more, mut hidden) = (vec![], None, false);
    for (n, record) in found.into_iter().enumerate() {
        let at = place(&record);
        match row(record)? {
            Some(made) => rows.push((at.clone(), made)),
            None => hidden = true,
        }
        if rows.len() == limit || n + 1 == LOOKED {
            more = (n + 1 < total).then_some(at);
            break;
        }
    }
    Ok((rows, more, hidden))
}

pub(super) fn list<R: Row + 'static>(name: &'static str, (rows, more, hidden): (Vec<(String, R)>, Option<String>, bool)) -> Found {
    Some((Box::new(List { name, rows, more, cut: false }), hidden))
}

#[derive(Serialize)]
struct TargetRow {
    kind: &'static str,
    id: String,
    state: &'static str,
}

#[derive(Serialize)]
struct NewestRow {
    task: String,
    state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    execution: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    outcome: Option<&'static str>,
}

/// The card of a Việc. `needsYou`, `why`, `linked`, `cost`, `pr` and `newest` speak of its whole chain.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ItemRow {
    id: String,
    key: String,
    #[serde(rename = "type")]
    item_type: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    parent: Option<String>,
    title: String,
    status: &'static str,
    rev: i64,
    priority: i64,
    labels: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    assignee: Option<String>,
    #[serde(rename = "assigneeTarget", skip_serializing_if = "Option::is_none")]
    given: Option<TargetRow>,
    blocked: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    repo: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    needs_you: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    why: Option<Vec<ItemNeed>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    newest: Option<NewestRow>,
    #[serde(skip_serializing_if = "Option::is_none")]
    linked: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cost: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pr: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    created_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    updated_at: Option<String>,
}

impl Row for ItemRow {
    fn seen(&self, out: &mut Vec<BotSeen>) {
        seen(out, "item", Some(&self.id));
        seen(out, "item", self.parent.as_deref());
        if let Some(n) = &self.newest {
            seen(out, "task", Some(&n.task));
            seen(out, "execution", n.execution.as_deref());
        }
        if let Some(t) = &self.given {
            seen(out, if t.kind == "use" { "workflow_use" } else { t.kind }, Some(&t.id));
        }
    }

    fn key(&self) -> Option<&str> {
        Some(&self.key)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ChainTaskRow {
    id: String,
    desired: &'static str,
    state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    origin: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    created_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    updated_at: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExecutionRow {
    id: String,
    task: String,
    attempt: i64,
    observed: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    outcome: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    run_phase: Option<&'static str>,
    mode: &'static str,
    runtime: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    exit_code: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cost_usd: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    turns: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    limit_kind: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    started_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    ended_at: Option<String>,
}

fn execution_row(e: BotExecution) -> ExecutionRow {
    ExecutionRow {
        id: id(&e.id),
        task: id(&e.task_id),
        attempt: e.attempt,
        observed: word(&e.observed, ExecutionObserved::parse, ExecutionObserved::as_str),
        outcome: opt_word(e.outcome.as_deref(), RunOutcome::parse, RunOutcome::as_str),
        run_phase: opt_word(e.run_phase.as_deref(), RunPhase::parse, RunPhase::as_str),
        mode: word(&e.mode, RunMode::parse, RunMode::as_str),
        runtime: one_of(&e.runtime, &RUNTIMES),
        exit_code: e.exit_code,
        cost_usd: e.cost_usd,
        turns: e.turns,
        limit_kind: e.limit_kind.as_deref().map(|k| one_of(k, &LIMIT_KINDS)),
        started_at: time(&e.started_at),
        ended_at: e.ended_at.as_deref().and_then(time),
    }
}

#[derive(Serialize)]
struct PlanStepRow {
    key: String,
    state: &'static str,
    gate: bool,
}

#[derive(Serialize)]
struct PlanRow {
    id: String,
    state: &'static str,
    steps: Vec<PlanStepRow>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LinkedGateRow {
    id: String,
    kind: &'static str,
    state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    run: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    stage: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    created_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    decided_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    push_blocked: Option<bool>,
}

#[derive(Serialize)]
struct StageRef {
    id: String,
    state: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LinkedRunRow {
    id: String,
    name: String,
    state: &'static str,
    stages: Vec<StageRef>,
    #[serde(skip_serializing_if = "Option::is_none")]
    started_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    ended_at: Option<String>,
}

#[derive(Serialize)]
struct ItemBody {
    item: ItemRow,
    tasks: Vec<ChainTaskRow>,
    executions: Vec<ExecutionRow>,
    plans: Vec<PlanRow>,
    gates: Vec<LinkedGateRow>,
    runs: Vec<LinkedRunRow>,
}

impl Body for ItemBody {
    /// The oldest lần chạy goes first, then the oldest Task, gate, run and Plan; the Việc stays.
    fn pop(&mut self) -> Option<usize> {
        None.or_else(|| drop_last(&mut self.executions))
            .or_else(|| drop_last(&mut self.tasks))
            .or_else(|| drop_last(&mut self.gates))
            .or_else(|| drop_last(&mut self.runs))
            .or_else(|| drop_last(&mut self.plans))
    }

    fn count(&self) -> usize {
        1 + self.tasks.len() + self.executions.len() + self.plans.len() + self.gates.len() + self.runs.len()
    }

    fn keys(&self) -> Vec<String> {
        vec![self.item.key.clone()]
    }

    fn seen(&self, out: &mut Vec<BotSeen>) {
        self.item.seen(out);
        self.tasks.iter().for_each(|t| seen(out, "task", Some(&t.id)));
        for e in &self.executions {
            seen(out, "execution", Some(&e.id));
            seen(out, "task", Some(&e.task));
        }
        self.plans.iter().for_each(|p| seen(out, "plan", Some(&p.id)));
        for g in &self.gates {
            seen(out, "gate", Some(&g.id));
            seen(out, "run", g.run.as_deref());
        }
        self.runs.iter().for_each(|r| seen(out, "run", Some(&r.id)));
    }

    fn value(&self) -> Value {
        value(self)
    }
}

/// One line of the history of a Việc: its kind, its time, and what that kind gives.
#[derive(Serialize, Default)]
struct EventRow {
    kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    status: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rev: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    fields: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    from: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    to: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    task: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    execution: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    outcome: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    gate: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    state: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    plan: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    run: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<&'static str>,
}

impl Row for EventRow {
    fn seen(&self, out: &mut Vec<BotSeen>) {
        seen(out, "task", self.task.as_deref());
        seen(out, "execution", self.execution.as_deref());
        seen(out, "gate", self.gate.as_deref());
        seen(out, "plan", self.plan.as_deref());
        seen(out, "run", self.run.as_deref());
    }
}

/// A line of the log as a row. Only the keys of its kind are read; any other key of the line stays where it is.
fn event_row(line: &Value) -> EventRow {
    let kind = line["type"].as_str().unwrap_or_default();
    let known = (1..=40).contains(&kind.len()) && kind.bytes().all(|b| b.is_ascii_lowercase() || b == b'.' || b == b'_');
    let data = &line["data"];
    let text = |v: &Value| v.as_str().map(str::to_string);
    let an_id = |v: &Value| v.as_str().map(id);
    let status = |v: &Value| v.as_str().map(|s| word(s, ItemStatus::parse, ItemStatus::as_str));
    let mut row = EventRow { kind: if known { kind.into() } else { UNREADABLE.into() }, at: text(&line["ts"]).as_deref().and_then(time), ..Default::default() };
    match kind {
        "item.created" => (row.status, row.rev) = (status(&data["status"]), data["rev"].as_u64()),
        "item.edited" => row.fields = data["fields"].as_array().map(|f| f.iter().filter_map(an_id).collect()),
        "item.moved" => (row.from, row.to, row.rev) = (status(&data["from"]), status(&data["to"]), data["rev"].as_u64()),
        "item.linked" | "item.unlinked" => row.task = an_id(&data["task"]),
        _ => match kind.split_once('.').map_or("", |(group, _)| group) {
            "task" => row.task = an_id(&data["task"]),
            "execution" => {
                row.task = an_id(&data["task"]);
                row.execution = an_id(&data["execution"]["id"]);
                row.outcome = opt_word(data["execution"]["outcome"].as_str(), RunOutcome::parse, RunOutcome::as_str);
            }
            "gate" => (row.gate, row.state) = (an_id(&data["gate"]["id"]), opt_word(data["gate"]["state"].as_str(), GateState::parse, GateState::as_str)),
            "plan" => (row.plan, row.state) = (an_id(&data["plan"]), opt_word(data["state"].as_str(), PlanState::parse, PlanState::as_str)),
            "wfrun" => (row.run, row.state) = (an_id(&data["run"]), opt_word(data["state"].as_str(), RunState::parse, RunState::as_str)),
            "place" => (row.task, row.reason) = (an_id(&data["task"]), data["reason"].as_str().map(|r| one_of(r, &PLACE_REASONS))),
            _ => {}
        },
    }
    // without the Task it speaks of, nothing says whose records a line names
    if !data["task"].is_string() {
        (row.execution, row.gate, row.plan, row.run) = (None, None, None, None);
    }
    row
}

#[derive(Serialize)]
struct RunStepRow {
    id: String,
    role: String,
    state: &'static str,
}

#[derive(Serialize)]
struct StageRow {
    id: String,
    name: String,
    state: &'static str,
    round: i64,
    manual: bool,
    steps: Vec<RunStepRow>,
}

#[derive(Serialize)]
struct RunBody {
    run: super::bot_tools::RunRow,
    #[serde(skip_serializing_if = "Option::is_none")]
    commit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    branch: Option<String>,
    stages: Vec<StageRow>,
}

impl Body for RunBody {
    fn pop(&mut self) -> Option<usize> {
        drop_last(&mut self.stages)
    }

    fn count(&self) -> usize {
        1
    }

    fn seen(&self, out: &mut Vec<BotSeen>) {
        self.run.seen(out);
    }

    fn value(&self) -> Value {
        value(self)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TryRow {
    outcome: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    started_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    ended_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cost_usd: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    turns: Option<u32>,
}

#[derive(Serialize)]
struct NodeRow {
    id: String,
    kind: NodeKind,
    stage: String,
    state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    why: Option<&'static str>,
    attempts: u32,
    tries: Vec<TryRow>,
}

#[derive(Serialize)]
struct NodesBody {
    nodes: Vec<NodeRow>,
    edges: Vec<[String; 2]>,
}

impl Body for NodesBody {
    /// The oldest try of the node with the most goes first; with one try left for each, the last node and its edges.
    fn pop(&mut self) -> Option<usize> {
        if let Some(node) = self.nodes.iter_mut().filter(|n| n.tries.len() > 1).max_by_key(|n| n.tries.len()) {
            return Some(size(&node.tries.remove(0)));
        }
        let node = self.nodes.pop()?;
        let mut gone = size(&node);
        self.edges.retain(|edge| {
            let keep = !edge.contains(&node.id);
            gone += if keep { 0 } else { size(edge) };
            keep
        });
        Some(gone)
    }

    fn count(&self) -> usize {
        self.nodes.len()
    }

    fn seen(&self, _: &mut Vec<BotSeen>) {}

    fn value(&self) -> Value {
        value(self)
    }
}

#[derive(Serialize)]
struct TaskBody {
    task: super::bot_tools::TaskRow,
    executions: Vec<ExecutionRow>,
}

impl Body for TaskBody {
    fn pop(&mut self) -> Option<usize> {
        drop_last(&mut self.executions)
    }

    fn count(&self) -> usize {
        1 + self.executions.len()
    }

    fn keys(&self) -> Vec<String> {
        self.task.key().map(String::from).into_iter().collect()
    }

    fn seen(&self, out: &mut Vec<BotSeen>) {
        self.task.seen(out);
        self.executions.iter().for_each(|e| seen(out, "execution", Some(&e.id)));
    }

    fn value(&self) -> Value {
        value(self)
    }
}

impl Tasks {
    /// The read of the tool `tool`. An error is the store's: nothing of the answer is given.
    pub(super) fn bot_work(&self, tool: &str, want: &Want, scope: &mut Scope, filter: &Filter) -> Result<Found, ErrorBody> {
        match tool {
            "board.list" => self.bot_board(want, scope, filter),
            "item.get" => self.bot_item_get(want, scope, filter),
            "item.history" => self.bot_history(want, scope),
            "run.list" => self.bot_run_list(want, scope, filter),
            "run.get" => self.bot_run_get(want, scope, filter),
            "run.nodes" => self.bot_run_nodes(want, scope),
            "task.list" => self.bot_task_list(want, scope),
            "task.get" => self.bot_task_get(want, scope),
            "workflow.list" => self.bot_workflow_list(filter),
            "audit.list" => self.bot_audit_list(want, scope),
            "queue.get" => self.bot_queue(scope),
            _ => Ok(None),
        }
    }

    fn bot_board(&self, want: &Want, scope: &mut Scope, filter: &Filter) -> Result<Found, ErrorBody> {
        // the place is where the Việc stood in the order, so a change to it or its removal neither repeats a page nor ends the list
        let before = want.after.as_deref().and_then(|a| a.rsplit_once(' '));
        let found = self.store.bot_item_ids(want.state, before, LOOKED as u32 + 1).map_err(from_store)?;
        let units = self.bot_units(scope)?;
        let mut left_out = false;
        let rows = page(found, want.limit, |(at, item)| format!("{at} {item}"), |(_, item)| Ok(self.bot_card(&item, scope, filter, &units, &mut left_out)?.map(|(row, _)| row)))?;
        Ok(list("items", rows).map(|(body, hidden)| (body, hidden || left_out)))
    }

    /// The card of a Việc in scope, and the Tasks of its chain that are in scope; `left_out` when the card names or counts a record that
    /// is not.
    fn bot_card(&self, item: &str, scope: &mut Scope, filter: &Filter, units: &Units, left_out: &mut bool) -> Result<Option<(ItemRow, Vec<String>)>, ErrorBody> {
        let Some(i) = self.store.bot_item_columns(item).map_err(from_store)? else { return Ok(None) };
        if !scope.has_item(i.repo.as_deref()) {
            return Ok(None);
        }
        let parent = match &i.parent {
            Some(p) if self.store.bot_item(p).map_err(from_store)?.is_some_and(|(_, repo)| scope.has_item(repo.as_deref())) => Some(id(p)),
            Some(_) => {
                *left_out = true;
                None
            }
            None => None,
        };
        // what speaks of the chain is given only when every Task of it is in scope
        let chain = self.store.bot_chain(item).map_err(from_store)?;
        let all = chain.len();
        let within: Vec<String> = chain.into_iter().filter(|(_, cwd)| scope.has_task(cwd, i.repo.as_deref())).map(|(task, _)| task).collect();
        let whole = within.len() == all;
        *left_out |= !whole;
        // the board's own reading of the card: not to be had when a row of the chain has a word this host does not know
        let mut card = self.store.item_card(item).ok().flatten();
        let target = card.as_mut().and_then(|c| self.bot_given_to(&mut c.item));
        let named = target.as_ref().is_none_or(|(kind, of, _)| match *kind {
            "team" => units.teams.contains(of),
            "use" => units.uses.contains(of),
            _ => true,
        });
        *left_out |= !named;
        let newest = match self.store.bot_roots(item).map_err(from_store)?.into_iter().next().filter(|_| whole) {
            Some(root) => {
                let last = self.store.bot_executions(std::slice::from_ref(&root.id), 1).map_err(from_store)?.pop();
                Some(NewestRow {
                    state: root_state(&root.desired, &root.observed, root.run_state.as_deref()),
                    task: id(&root.id),
                    execution: last.as_ref().map(|e| id(&e.id)),
                    outcome: opt_word(last.as_ref().and_then(|e| e.outcome.as_deref()), RunOutcome::parse, RunOutcome::as_str),
                })
            }
            None => None,
        };
        let row_id = id(&i.id);
        let labels: Vec<String> = serde_json::from_str(&i.labels).unwrap_or_default();
        let derived = card.as_ref().filter(|_| whole);
        // the sum is given only when every lần chạy it counts is still in the chain
        let cost = derived.filter(|c| c.cost.pruned == 0).map(|c| c.cost.usd);
        // what needs the owner is said only when every word it rests on is known
        let known = signals_known(&self.store.bot_signal_words(Some(&within)).map_err(from_store)?);
        let row = ItemRow {
            key: key_word(&i.key),
            item_type: word(&i.item_type, ItemType::parse, ItemType::as_str),
            parent,
            title: coded(&text_out(filter, &i.title).unwrap_or_else(|| row_id.clone()), usize::MAX),
            status: word(&i.status, ItemStatus::parse, ItemStatus::as_str),
            rev: i.rev,
            priority: i.priority,
            labels: labels.iter().take(10).map(|l| name(filter, l, &row_id)).collect(),
            // the name of the target is its text too: only with a target that was read and may be named
            assignee: i.assignee.as_deref().filter(|_| named && card.is_some()).map(|a| name(filter, a, &row_id)),
            given: target.filter(|_| named).map(|(kind, of, state)| TargetRow { kind, id: id(&of), state }),
            blocked: i.blocked,
            repo: i.repo.as_deref().and_then(|r| scope.given(r)).map(|r| coded(&filter.tail(r, 0), usize::MAX)),
            source: i.source_key.as_deref().filter(|k| !k.is_empty()).map(|k| key_word(&filter.tail(k, 0))),
            needs_you: derived.filter(|_| known).map(|c| c.needs_you),
            why: derived.filter(|_| known).map(|c| c.why.clone()),
            newest,
            linked: derived.map(|c| c.linked),
            cost,
            pr: derived.map(|c| c.pr.is_some()),
            created_at: time(&i.created_at),
            updated_at: time(&i.updated_at),
            id: row_id,
        };
        Ok(Some((row, within)))
    }

    fn bot_item_get(&self, want: &Want, scope: &mut Scope, filter: &Filter) -> Result<Found, ErrorBody> {
        let units = self.bot_units(scope)?;
        let mut left_out = false;
        let Some((item, tasks)) = self.bot_card(&want.id, scope, filter, &units, &mut left_out)? else { return Ok(None) };
        let within: HashSet<&str> = tasks.iter().map(String::as_str).collect();
        let linked = self.store.bot_roots(&want.id).map_err(from_store)?.into_iter().filter(|t| within.contains(t.id.as_str())).map(|t| ChainTaskRow {
            desired: word(&t.desired, TaskDesired::parse, TaskDesired::as_str),
            state: root_state(&t.desired, &t.observed, t.run_state.as_deref()),
            origin: t.origin.as_deref().map(who),
            created_at: time(&t.created_at),
            updated_at: time(&t.updated_at),
            id: id(&t.id),
        });
        let linked = linked.collect();
        let executions = self.store.bot_executions(&tasks, EXECUTIONS).map_err(from_store)?.into_iter().map(execution_row).collect();
        let plans = self.store.bot_plans(&tasks).map_err(from_store)?.into_iter().map(|p| PlanRow {
            id: id(&p.id),
            state: word(&p.state, PlanState::parse, PlanState::as_str),
            steps: p.steps.iter().map(|(key, state, gate)| PlanStepRow { key: as_written(filter, key, id), state: word(state, StepState::parse, StepState::as_str), gate: *gate }).collect(),
        });
        let plans = plans.collect();
        let gates = self.store.bot_gates(&tasks).map_err(from_store)?.into_iter().map(|g| LinkedGateRow {
            id: id(&g.id),
            kind: word(&g.kind, GateKind::parse, GateKind::as_str),
            state: word(&g.state, GateState::parse, GateState::as_str),
            run: opt_id(g.run.as_deref()),
            stage: opt_id(g.stage.as_deref()),
            created_at: time(&g.created_at),
            decided_at: g.decided_at.as_deref().and_then(time),
            push_blocked: g.push_blocked,
        });
        let gates = gates.collect();
        let mut runs = vec![];
        for r in self.store.bot_runs_of(&tasks).map_err(from_store)? {
            let stages = self.store.bot_run_stages(&r.id).map_err(from_store)?;
            let run_id = id(&r.id);
            runs.push(LinkedRunRow {
                name: name(filter, &r.name, &run_id),
                state: word(&r.state, RunState::parse, RunState::as_str),
                stages: stages.iter().map(|s| StageRef { id: id(&s.id), state: word(&s.state, StepState::parse, StepState::as_str) }).collect(),
                started_at: time(&r.created_at),
                ended_at: r.ended_at.as_deref().and_then(time),
                id: run_id,
            });
        }
        // a Task of the chain that is not in scope leaves its records out: the card has said so already
        Ok(Some((Box::new(ItemBody { item, tasks: linked, executions, plans, gates, runs }), left_out)))
    }

    fn bot_history(&self, want: &Want, scope: &mut Scope) -> Result<Found, ErrorBody> {
        let Some(item) = self.store.bot_item_columns(&want.id).map_err(from_store)? else { return Ok(None) };
        if !scope.has_item(item.repo.as_deref()) {
            return Ok(None);
        }
        let before = want.after.as_deref().and_then(|a| a.parse().ok());
        let lines = self.log.page_of(&item.id, before, LOOKED as u32, Some(&item.created_at));
        let rows = page(lines, want.limit, |l| l["seq"].as_u64().unwrap_or(0).to_string(), |line| {
            // a line that names a Task is given only when that Task is in scope
            if let Some(task) = line["data"]["task"].as_str()
                && !self.bot_task_in(scope, task)?
            {
                return Ok(None);
            }
            Ok(Some(event_row(&line)))
        })?;
        Ok(list("events", rows))
    }

    fn bot_run_list(&self, want: &Want, scope: &mut Scope, filter: &Filter) -> Result<Found, ErrorBody> {
        // the place is the row of the run, so its removal does not end the list
        let before = want.after.as_deref().and_then(|a| a.parse().ok());
        let found = self.store.bot_runs_from(before, Tasks::RUNS_KEPT).map_err(from_store)?;
        let found: Vec<(i64, BotRun)> = found.into_iter().filter(|(_, r)| want.state.is_none_or(|s| r.state == s)).collect();
        let units = self.bot_units(scope)?;
        let mut left_out = false;
        let rows = page(found, want.limit, |(n, _)| n.to_string(), |(_, r)| self.bot_run_row(scope, filter, &units, r, &mut left_out))?;
        Ok(list("runs", rows))
    }

    fn bot_run_get(&self, want: &Want, scope: &mut Scope, filter: &Filter) -> Result<Found, ErrorBody> {
        let Some(found) = self.store.bot_run(&want.id).map_err(from_store)? else { return Ok(None) };
        let units = self.bot_units(scope)?;
        let mut left_out = false;
        let Some(run) = self.bot_run_row(scope, filter, &units, found, &mut left_out)? else { return Ok(None) };
        let Some(more) = self.store.bot_run_more(&want.id).map_err(from_store)? else { return Ok(None) };
        let trace: Value = serde_json::from_str(&more.trace).unwrap_or_default();
        let snapshot: Value = serde_json::from_str(&more.snapshot).unwrap_or_default();
        let role = |of: &str| {
            let named = snapshot["roles"].as_array().and_then(|all| all.iter().find(|r| r["id"] == of)).and_then(|r| r["name"].as_str());
            name(filter, named.unwrap_or(of), &id(of))
        };
        let stages = more.stages.iter().map(|s| {
            let stage = id(&s.id);
            StageRow {
                name: name(filter, &s.name, &stage),
                state: word(&s.state, StepState::parse, StepState::as_str),
                round: s.round,
                manual: s.manual,
                steps: s.steps.iter().map(|(step, of, state)| RunStepRow { id: id(step), role: role(of), state: word(state, StepState::parse, StepState::as_str) }).collect(),
                id: stage,
            }
        });
        let stages = stages.collect();
        let body = RunBody { run, commit: trace["commit"].as_str().map(|s| as_written(filter, s, commit)), branch: trace["branch"].as_str().map(|s| as_written(filter, s, branch)), stages };
        Ok(Some((Box::new(body), left_out)))
    }

    fn bot_run_nodes(&self, want: &Want, scope: &mut Scope) -> Result<Found, ErrorBody> {
        let Some(run) = self.store.bot_run(&want.id).map_err(from_store)? else { return Ok(None) };
        if !self.bot_task_in(scope, &run.task_id)? {
            return Ok(None);
        }
        let read = self.wfrun_nodes(&want.id)?;
        let nodes = read.nodes.into_iter().map(|n| NodeRow {
            id: node_id(&n.id),
            kind: n.kind,
            stage: id(&n.stage),
            state: one_of(&n.state, &NODE_STATES),
            why: n.why.as_deref().map(|w| one_of(w, &NODE_REASONS)),
            attempts: n.attempts,
            tries: n
                .tries
                .into_iter()
                .map(|t| TryRow { outcome: one_of(&t.outcome, &TRY_OUTCOMES), started_at: time(&t.started_at), ended_at: t.ended_at.as_deref().and_then(time), ms: t.ms, cost_usd: t.cost_usd, turns: t.turns })
                .collect(),
        });
        let nodes = nodes.collect();
        let edges = read.edges.iter().map(|e| [node_id(&e.from), node_id(&e.to)]).collect();
        Ok(Some((Box::new(NodesBody { nodes, edges }), false)))
    }

    fn bot_task_list(&self, want: &Want, scope: &mut Scope) -> Result<Found, ErrorBody> {
        let before = want.after.as_deref().and_then(|a| a.parse().ok());
        let found = self.store.bot_tasks(want.state, before, LOOKED as u32 + 1).map_err(from_store)?;
        let mut left_out = false;
        let rows = page(found, want.limit, |(n, _)| n.to_string(), |(_, t)| self.bot_task_row(scope, t, &mut left_out))?;
        Ok(list("tasks", rows).map(|(body, hidden)| (body, hidden || left_out)))
    }

    fn bot_task_get(&self, want: &Want, scope: &mut Scope) -> Result<Found, ErrorBody> {
        let Some(found) = self.store.bot_task(&want.id).map_err(from_store)? else { return Ok(None) };
        let mut left_out = false;
        let Some(task) = self.bot_task_row(scope, found, &mut left_out)? else { return Ok(None) };
        let executions = self.store.bot_executions(std::slice::from_ref(&want.id), EXECUTIONS).map_err(from_store)?.into_iter().map(execution_row).collect();
        Ok(Some((Box::new(TaskBody { task, executions }), left_out)))
    }
}
