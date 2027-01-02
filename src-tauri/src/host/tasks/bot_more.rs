//! The read tools about who and what runs (IKE-514): workflows, who a Việc may be given to, the decision log, check results and the line of
//! starts. Each asks the scope before it builds a row, and each row type of its own names all it gives.

use super::bot_tools::{coded, id, name, seen, size, time, value, who, Body, List, Row, Scope, LOOKED, UNREADABLE};
use super::bot_work::{list, one_of, page, Found, Want, PLACE_REASONS};
use super::items::UNMET_STATES;
use super::{from_store, ItemDecider, Tasks};
use crate::host::audit::{Row as AuditRow, DECISION_KINDS};
use crate::host::redact::Filter;
use crate::host::store::bot::{now_word, BotAgentRun};
use crate::host_proto::*;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;

/// What a row of the decision log may be about.
const TARGET_KINDS: [&str; 11] = ["place", "item", "task", "execution", "run", "run_node", "gate", "plan", "check", "check_list", "agent_def"];
/// The kinds of target whose id is given.
const TARGET_IDS: [&str; 6] = ["item", "task", "execution", "run", "gate", "plan"];
/// The words of `outcome` besides the states of a gate.
const OUTCOMES: [&str; 11] = ["cancel", "assign", "repo_set", "repo_cleared", "repo_changed", "succeeded", "failed", "stop", "fence", "restarted", "unverified"];
const CHECK_STATES: [&str; 8] = ["waiting", "running", "passed", "failed", "timeout", "stopped", "lost", "refused"];
const STALE: [&str; 6] = ["approval", "command", "self", "run", "unmeasured", "content"];

/// The checks of `got` as the bot is told them: none unless the list is approved now.
pub(super) fn check_lines(got: CheckResults, filter: &Filter) -> Vec<CheckLineRow> {
    let approved = got.list.as_ref().is_some_and(|l| l.state == "approved");
    let checks = got.checks.into_iter().filter(|_| approved).map(|c| {
        let run = c.run.as_ref();
        CheckLineRow {
            name: name(filter, &c.name, UNREADABLE),
            required: c.required,
            state: run.map(|r| one_of(&r.state, &CHECK_STATES)),
            stale: run.and_then(|r| r.stale.as_deref()).map(|s| one_of(s, &STALE)),
            exit_code: run.and_then(|r| r.exit_code),
            started_at: run.and_then(|r| r.started_at.as_deref()).and_then(time),
            ended_at: run.and_then(|r| r.ended_at.as_deref()).and_then(time),
            passed_after_fail: run.is_some_and(|r| r.passed_after_fail),
        }
    });
    checks.collect()
}

/// A list given whole: it takes no `after`, so it names no place to go on from.
struct Whole<R: Row>(List<R>);

impl<R: Row> Body for Whole<R> {
    fn pop(&mut self) -> Option<usize> {
        self.0.pop()
    }
    fn count(&self) -> usize {
        self.0.count()
    }
    fn seen(&self, out: &mut Vec<BotSeen>) {
        self.0.seen(out);
    }
    fn value(&self) -> Value {
        self.0.value()
    }
}

fn whole<R: Row + 'static>(name: &'static str, rows: Vec<R>, hidden: bool) -> Found {
    let rows = rows.into_iter().map(|r| (String::new(), r)).collect();
    Some((Box::new(Whole(List { name, rows, more: None, cut: false })), hidden))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OptionRow {
    kind: &'static str,
    id: String,
    name: String,
    state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    now: Option<AgentNowWord>,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_outcome: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_at: Option<String>,
    can_assign: bool,
}

impl Row for OptionRow {
    fn seen(&self, out: &mut Vec<BotSeen>) {
        let kind = match self.kind {
            "use" => "workflow_use",
            other => other,
        };
        seen(out, kind, Some(&self.id));
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DecisionRow {
    #[serde(skip_serializing_if = "Option::is_none")]
    at: Option<String>,
    kind: &'static str,
    who: &'static str,
    target_kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    target_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    item: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    task: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    execution: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    from: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    to: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    outcome: Option<&'static str>,
    /// The key of the row's Việc, for the answer's list of keys only.
    #[serde(skip)]
    key: Option<String>,
}

impl Row for DecisionRow {
    fn seen(&self, out: &mut Vec<BotSeen>) {
        seen(out, "item", self.item.as_deref());
        seen(out, "task", self.task.as_deref());
        seen(out, "execution", self.execution.as_deref());
        if matches!(self.target_kind, "run" | "gate" | "plan") {
            seen(out, self.target_kind, self.target_id.as_deref());
        }
    }
    fn key(&self) -> Option<&str> {
        self.key.as_deref()
    }
}

/// A word of a state column of the log: one of the lists of what is written there.
fn state_word(s: &str) -> &'static str {
    ItemStatus::parse(s)
        .map(ItemStatus::as_str)
        .or_else(|| GateState::parse(s).map(GateState::as_str))
        .or_else(|| PlanState::parse(s).map(PlanState::as_str))
        .or_else(|| RunState::parse(s).map(RunState::as_str))
        .or_else(|| StepState::parse(s).map(StepState::as_str))
        .or_else(|| ExecutionObserved::parse(s).map(ExecutionObserved::as_str))
        .or_else(|| RunOutcome::parse(s).map(RunOutcome::as_str))
        .or_else(|| UNMET_STATES.iter().map(|w| w.0).chain(["not_local"]).find(|w| *w == s))
        .unwrap_or(UNREADABLE)
}

fn outcome_word(s: &str) -> &'static str {
    GateState::parse(s).map_or_else(|| one_of(s, &OUTCOMES), GateState::as_str)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CheckLineRow {
    name: String,
    required: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    state: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    stale: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    exit_code: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    started_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    ended_at: Option<String>,
    passed_after_fail: bool,
}

#[derive(Serialize)]
struct ChecksBody {
    repo: String,
    checks: Vec<CheckLineRow>,
}

impl Body for ChecksBody {
    fn pop(&mut self) -> Option<usize> {
        self.checks.pop().map(|r| size(&r))
    }
    fn count(&self) -> usize {
        self.checks.len()
    }
    fn seen(&self, _: &mut Vec<BotSeen>) {}
    fn value(&self) -> Value {
        value(self)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WaitingRow {
    task: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    run: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    plan: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    asked_at: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RemovedRow {
    task: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    asked_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    removed_at: Option<String>,
    reason: &'static str,
}

#[derive(Serialize)]
struct QueueBody {
    #[serde(skip_serializing_if = "Option::is_none")]
    limit: Option<u32>,
    /// Of the whole machine: a number that names nothing.
    going: u32,
    waiting: Vec<WaitingRow>,
    removed: Vec<RemovedRow>,
    stopped: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    since: Option<String>,
}

impl Body for QueueBody {
    fn pop(&mut self) -> Option<usize> {
        self.removed.pop().map(|r| size(&r)).or_else(|| self.waiting.pop().map(|r| size(&r)))
    }
    fn count(&self) -> usize {
        self.waiting.len() + self.removed.len()
    }
    fn seen(&self, out: &mut Vec<BotSeen>) {
        for w in &self.waiting {
            seen(out, "task", Some(&w.task));
            seen(out, "run", w.run.as_deref());
            seen(out, "plan", w.plan.as_deref());
        }
        self.removed.iter().for_each(|r| seen(out, "task", Some(&r.task)));
    }
    fn value(&self) -> Value {
        value(self)
    }
}

impl Tasks {
    pub(super) fn bot_workflow_list(&self, filter: &Filter) -> Result<Found, ErrorBody> {
        Ok(whole("workflows", self.bot_workflows(filter)?, false))
    }

    /// Who a Việc may be given to: every agent, and the Đội and uses that may be named. `now` and the last result are of lần chạy whose Task
    /// is in scope; with one left out the answer says so, and `now` is not given as idle.
    pub(super) fn bot_options(&self, scope: &mut Scope, filter: &Filter, by: &ItemDecider) -> Result<Found, ErrorBody> {
        let agents = self.bot_agents(by)?;
        let (teams, unread_teams) = self.bot_team_ids()?;
        let (uses, unread_uses) = self.bot_use_ids()?;
        let units = self.bot_units(scope)?;
        let mut runs: HashMap<String, Vec<BotAgentRun>> = HashMap::new();
        for r in self.store.bot_agent_runs().map_err(from_store)? {
            runs.entry(r.agent.clone()).or_default().push(r);
        }
        let option = |kind: &'static str, raw: &str, state: &'static str| -> Result<OptionRow, ErrorBody> {
            let (text, can) = self.store.bot_target(kind, raw).map_err(from_store)?;
            let id = id(raw);
            let name = text.map_or_else(|| id.clone(), |t| name(filter, &t, &id));
            Ok(OptionRow { kind, can_assign: can && id != UNREADABLE, id, name, state, now: None, last_outcome: None, last_at: None })
        };
        let mut rows = vec![];
        // a Đội or a use that cannot be read may list any repo: left out
        let mut hidden = unread_teams || unread_uses;
        for (role, state) in agents {
            let (mut ended, going): (Vec<_>, Vec<_>) = runs.remove(&role).unwrap_or_default().into_iter().partition(|r| r.ended.is_some());
            let (mut now, mut left_out) = (AgentNowWord::Idle, false);
            for r in going {
                if self.bot_task_in(scope, &r.task)? {
                    let unknown = r.word.as_deref().is_some_and(|w| RunPhase::parse(w).is_none());
                    now = now.max(if unknown { AgentNowWord::Unreadable } else { now_word(&r.observed, r.word.as_deref()) });
                } else {
                    left_out = true;
                }
            }
            let mut row = option("agent", &role, state.unwrap_or(UNREADABLE))?;
            // newest first, as `agent.activity` orders them
            ended.sort_by(|a, b| b.ended.cmp(&a.ended));
            for r in ended {
                if !self.bot_task_in(scope, &r.task)? {
                    left_out = true;
                    continue;
                }
                row.last_at = r.ended.as_ref().and_then(|(at, _)| time(at));
                row.last_outcome = match (r.observed.as_str(), r.word.as_deref()) {
                    ("lost", _) => Some(AgentLastOutcome::Lost.as_str()),
                    (_, word) => word.map(|w| RunOutcome::parse(w).map_or(UNREADABLE, RunOutcome::as_str)),
                };
                break;
            }
            row.now = Some(now).filter(|n| !(left_out && *n == AgentNowWord::Idle));
            hidden |= left_out;
            rows.push(row);
        }
        for t in &teams {
            if units.teams.contains(t) {
                rows.push(option("team", t, "ok")?);
            } else {
                hidden = true;
            }
        }
        for (u, gone) in &uses {
            if units.uses.contains(u) {
                rows.push(option("use", u, if *gone { "workflow_missing" } else { "ok" })?);
            } else {
                hidden = true;
            }
        }
        Ok(whole("options", rows, hidden))
    }

    /// The rows of the decision log that are about a Việc or a Task, newest first; a run, a Plan and a gate are rows of their Task.
    pub(super) fn bot_audit_list(&self, want: &Want, scope: &mut Scope) -> Result<Found, ErrorBody> {
        let item = Some(want.id.as_str()).filter(|i| !i.is_empty());
        if let Some(i) = item
            && !self.store.bot_item(i).map_err(from_store)?.is_some_and(|(_, repo)| scope.has_item(repo.as_deref()))
        {
            return Ok(None);
        }
        let before = want.after.as_deref().and_then(|a| a.parse().ok());
        let found = self.store.bot_audit_page(item, before, LOOKED + 1).map_err(from_store)?;
        Ok(list("rows", page(found, want.limit, |r| r.num.to_string(), |r| self.bot_decision(r, scope))?))
    }

    /// `None`: the row's Việc or Task is not in scope, or neither is there to show that it is.
    fn bot_decision(&self, r: AuditRow, scope: &mut Scope) -> Result<Option<DecisionRow>, ErrorBody> {
        let mut key = None;
        if let Some(i) = &r.item_id {
            match self.store.bot_item(i).map_err(from_store)? {
                Some((k, repo)) if scope.has_item(repo.as_deref()) => key = Some(k),
                _ => return Ok(None),
            }
        }
        let mut task = r.task_id.as_deref();
        if let Some(t) = task
            && !self.bot_task_in(scope, t)?
        {
            // a Task that is gone proves nothing: the row stays by its Việc alone, and names nothing that hung from the Task
            if key.is_none() || self.store.bot_task_cwd(t).map_err(from_store)?.is_some() {
                return Ok(None);
            }
            task = None;
        }
        // another record is named only when it is there and is of that Task
        let of_task = |kind: &str, other: &str| -> Result<bool, ErrorBody> { Ok(task.is_some() && self.store.bot_task_of(kind, other).map_err(from_store)?.as_deref() == task) };
        let kind = DECISION_KINDS.iter().copied().find(|k| *k == r.kind).unwrap_or(UNREADABLE);
        let target_kind = one_of(&r.target_kind, &TARGET_KINDS);
        // the unmet check of a close is named by its check; its `to` is the hash of the list, as `outcome` of an agent's run is of its limits
        let closed_over = kind == "item.closed_unmet";
        let own = match target_kind {
            "item" => r.item_id.as_deref() == Some(r.target_id.as_str()),
            "task" => task == Some(r.target_id.as_str()),
            other => of_task(other, &r.target_id)?,
        };
        let target_id = (own && TARGET_IDS.contains(&target_kind) && !closed_over).then(|| id(&r.target_id));
        let execution = match r.execution_id.as_deref() {
            Some(e) if of_task("execution", e)? => Some(id(e)),
            _ => None,
        };
        Ok(Some(DecisionRow {
            at: time(&r.at),
            kind,
            who: who(&r.actor),
            target_kind,
            target_id,
            item: r.item_id.as_deref().map(id),
            task: task.map(id),
            execution,
            from: r.from_state.as_deref().map(state_word),
            to: r.to_state.as_deref().filter(|_| !closed_over).map(state_word),
            outcome: r.outcome.as_deref().filter(|_| kind != "agent_def.run").map(outcome_word),
            key,
        }))
    }

    /// The results of the approved check list of a repo the app named. It is the read the owner's screen makes: it measures the folder, and
    /// starts no check and no preparing command. A list that is not approved now gives no check.
    pub(super) fn bot_check_results(&self, repo: &str, repos: &[String], scope: &mut Scope, filter: &Filter, by: &ItemDecider) -> Result<Found, ErrorBody> {
        // only a string the app itself sent: a text of the model's is never read as a path
        if !repos.iter().any(|r| r == repo) || !scope.has_task(repo, None) {
            return Ok(None);
        }
        let got = self.check_results(&CheckResultsArgs { folder: repo.into() }, by)?;
        let body = ChecksBody { repo: coded(&filter.tail(repo, 0), usize::MAX), checks: check_lines(got, filter) };
        Ok(Some((Box::new(body), false)))
    }

    /// The line of starts: what waits and what was taken off it, of Tasks in scope.
    pub(super) fn bot_queue(&self, scope: &mut Scope) -> Result<Found, ErrorBody> {
        let places = self.place_list()?;
        let guard = self.store.automatic_guard().map_err(from_store)?;
        let mut hidden = false;
        let (mut waiting, mut removed) = (vec![], vec![]);
        for w in places.waiting {
            if self.bot_task_in(scope, &w.task)? {
                waiting.push(WaitingRow { task: id(&w.task), run: w.run.as_deref().map(id), plan: w.plan.as_deref().map(id), asked_at: time(&w.asked_at) });
            } else {
                hidden = true;
            }
        }
        for r in places.removed {
            if self.bot_task_in(scope, &r.task)? {
                removed.push(RemovedRow { task: id(&r.task), asked_at: time(&r.asked_at), removed_at: time(&r.removed_at), reason: one_of(&r.reason, &PLACE_REASONS) });
            } else {
                hidden = true;
            }
        }
        let body = QueueBody { limit: places.limit, going: places.going, waiting, removed, stopped: guard.stopped, since: guard.since.as_deref().filter(|_| guard.stopped).and_then(time) };
        Ok(Some((Box::new(body), hidden)))
    }
}
