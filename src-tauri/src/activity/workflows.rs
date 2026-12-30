//! A session's Workflow runs: the phases the repo's own script declares and the agents each phase ran. A finished run
//! is `<session>/workflows/<run>.json`; a running one is only `<session>/subagents/workflows/<run>/` (a journal of
//! started and finished agents plus one meta file per agent) and the script copy in `<session>/workflows/scripts/`.
//! Both are Claude Code's internal formats, so every field is optional.

use std::collections::HashMap;
use std::fs;
use std::path::Path;

use serde::Serialize;
use serde_json::Value;

use super::{modified_ms, newest, now_ms, read_tail, QUIET_MS};

/// Runs listed per session, newest first.
const MAX_RUNS: usize = 5;
/// Prompt and result previews are cut to this many characters.
const PREVIEW: usize = 400;

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowRun {
    pub id: String,
    pub name: String,
    /// "running", "completed", "failed", "killed", or "stopped" for a run that went quiet without finishing.
    pub status: String,
    pub summary: String,
    /// Phase titles in order: the script's own, then nested workflows' phases as they appear (`▸ demo-deliver`).
    pub phases: Vec<String>,
    pub agents: Vec<WorkflowAgent>,
    pub updated: Option<u64>,
    /// What the script returned when it ended, trimmed (see `trim_result`). A repo's gates (a plan waiting for approval,
    /// a question for the person) are fields of it; their names are the repo's own.
    pub result: Option<Value>,
}

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowAgent {
    pub id: String,
    pub label: String,
    pub agent_type: String,
    pub phase: String,
    /// "running", "done", "failed", or "stopped" when the run ended while the agent was still working.
    pub state: String,
    pub model: Option<String>,
    pub tokens: Option<u64>,
    pub tool_calls: Option<u64>,
    pub duration_ms: Option<u64>,
    /// 1 for the first try; Claude Code runs an agent again after a failure.
    pub attempt: Option<u64>,
    pub last_tool: Option<String>,
    pub prompt: Option<String>,
    pub result: Option<String>,
}

/// Longest string, longest array and deepest nesting kept of a run's result.
const RESULT_STRING: usize = 4000;
const RESULT_ITEMS: usize = 50;
const RESULT_DEPTH: usize = 8;

/// A run's result cut to a size the app can poll: long strings and arrays are shortened, very deep values dropped.
/// The result is only read, and only to match a gate rule and show it.
pub(super) fn trim_result(v: &Value, depth: usize) -> Value {
    if depth > RESULT_DEPTH {
        return Value::Null;
    }
    match v {
        Value::String(t) if t.chars().count() > RESULT_STRING => Value::String(t.chars().take(RESULT_STRING).collect()),
        Value::Array(a) => Value::Array(a.iter().take(RESULT_ITEMS).map(|x| trim_result(x, depth + 1)).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, x)| (k.clone(), trim_result(x, depth + 1))).collect()),
        other => other.clone(),
    }
}

fn s(v: &Value) -> Option<String> {
    v.as_str().filter(|t| !t.is_empty()).map(|t| t.chars().take(PREVIEW).collect())
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
}

/// Adds `title` to `phases` unless it is there already.
fn add_phase(phases: &mut Vec<String>, title: &str) {
    if !title.is_empty() && !phases.iter().any(|p| p == title) {
        phases.push(title.to_string());
    }
}

/// The phase titles in a script's `export const meta = { … phases: [{ title: "…" }] }`. ponytail: a text scan of the
/// meta literal, not a JS parser; a title holding a quote of the other kind is cut there.
pub(super) fn script_phases(script: &str) -> Vec<String> {
    let meta = script.find("phases").map_or("", |i| &script[i..]);
    let meta = meta.find("\n}").map_or(meta, |end| &meta[..end]);
    let mut phases = vec![];
    for part in meta.split("title").skip(1) {
        let rest = part.trim_start().trim_start_matches(':').trim_start();
        if let Some(q) = rest.chars().next().filter(|c| matches!(c, '"' | '\'' | '`'))
            && let Some(title) = rest[1..].split(q).next()
        {
            add_phase(&mut phases, title);
        }
    }
    phases
}

/// The run as Claude Code saved it when it ended.
pub(super) fn finished_run(v: &Value) -> WorkflowRun {
    let status = v["status"].as_str().unwrap_or("completed").to_string();
    let mut phases = vec![];
    for p in v["phases"].as_array().into_iter().flatten() {
        add_phase(&mut phases, p["title"].as_str().unwrap_or(""));
    }
    let progress = v["workflowProgress"].as_array().cloned().unwrap_or_default();
    for e in progress.iter().filter(|e| e["type"] == "workflow_phase") {
        add_phase(&mut phases, e["title"].as_str().unwrap_or(""));
    }
    let agents = progress
        .iter()
        .filter(|e| e["type"] == "workflow_agent")
        .map(|e| {
            let phase = e["phaseTitle"].as_str().unwrap_or("").to_string();
            add_phase(&mut phases, &phase);
            WorkflowAgent {
                id: e["agentId"].as_str().unwrap_or("").to_string(),
                label: e["label"].as_str().unwrap_or("").to_string(),
                agent_type: e["agentType"].as_str().unwrap_or("").to_string(),
                phase,
                state: match e["state"].as_str() {
                    Some("done") => "done",
                    Some("progress" | "running" | "queued") if status == "running" => "running",
                    Some("progress" | "running" | "queued") => "stopped",
                    _ => "failed",
                }
                .to_string(),
                model: s(&e["model"]),
                tokens: e["tokens"].as_u64(),
                tool_calls: e["toolCalls"].as_u64(),
                duration_ms: e["durationMs"].as_u64(),
                attempt: e["attempt"].as_u64(),
                last_tool: s(&e["lastToolSummary"]).or_else(|| s(&e["lastToolName"])),
                prompt: s(&e["promptPreview"]),
                result: s(&e["resultPreview"]),
            }
        })
        .collect();
    WorkflowRun {
        id: v["runId"].as_str().unwrap_or("").to_string(),
        name: v["workflowName"].as_str().unwrap_or("").to_string(),
        status,
        summary: s(&v["summary"]).unwrap_or_default(),
        phases,
        agents,
        updated: None,
        result: Some(&v["result"]).filter(|r| !r.is_null()).map(|r| trim_result(r, 0)),
    }
}

/// The last tool call in an agent's transcript, read from its last 4 KB.
fn last_tool(transcript: &Path) -> Option<String> {
    read_tail(transcript, 40).lines().rev().find_map(|line| {
        let v: Value = serde_json::from_str(line).ok()?;
        v["message"]["content"].as_array()?.iter().rev().find(|b| b["type"] == "tool_use").map(super::digest::tool_line)
    })
}

/// A run still going: phases from the script copy, agents from the journal (`started`, then `result` when done).
pub(super) fn live_run(id: &str, dir: &Path, scripts: &Path) -> WorkflowRun {
    let script = fs::read_dir(scripts)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .find(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.ends_with(&format!("-{id}.js"))));
    let name = script
        .as_ref()
        .and_then(|p| p.file_name()?.to_str()?.strip_suffix(&format!("-{id}.js")).map(String::from))
        .unwrap_or_default();
    let mut phases = script.and_then(|p| fs::read_to_string(p).ok()).map(|t| script_phases(&t)).unwrap_or_default();
    let journal = fs::read_to_string(dir.join("journal.jsonl")).unwrap_or_default();
    let updated = modified_ms(&dir.join("journal.jsonl")).or_else(|| modified_ms(dir));
    // ponytail: a run whose journal went quiet for QUIET_MS without a saved result is taken as stopped (killed app or session).
    let quiet = updated.is_none_or(|t| now_ms().saturating_sub(t) > QUIET_MS);
    let mut agents: Vec<WorkflowAgent> = vec![];
    let mut index: HashMap<String, usize> = HashMap::new();
    for e in journal.lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()) {
        let id = e["agentId"].as_str().unwrap_or("").to_string();
        match e["type"].as_str() {
            Some("started") if !id.is_empty() => {
                let meta = read_json(&dir.join(format!("agent-{id}.meta.json"))).unwrap_or_default();
                let phase = e["phase"].as_str().or_else(|| meta["workflowPhase"].as_str()).unwrap_or("").to_string();
                add_phase(&mut phases, &phase);
                index.insert(id.clone(), agents.len());
                agents.push(WorkflowAgent {
                    label: e["label"].as_str().or_else(|| meta["description"].as_str()).unwrap_or("").to_string(),
                    agent_type: meta["agentType"].as_str().unwrap_or("").to_string(),
                    phase,
                    state: (if quiet { "stopped" } else { "running" }).to_string(),
                    model: s(&meta["pickedEffortModel"]).or_else(|| s(&meta["model"])),
                    last_tool: last_tool(&dir.join(format!("agent-{id}.jsonl"))),
                    id,
                    ..WorkflowAgent::default()
                });
            }
            Some("result") => {
                if let Some(a) = index.get(&id).map(|&i| &mut agents[i]) {
                    a.state = "done".to_string();
                    a.result = s(&e["result"]);
                }
            }
            _ => {}
        }
    }
    WorkflowRun { id: id.to_string(), name, status: (if quiet { "stopped" } else { "running" }).to_string(), phases, agents, updated, ..WorkflowRun::default() }
}

/// Up to `MAX_RUNS` workflow runs of the session whose files are under `session_dir`, newest first.
pub(super) fn workflow_runs(session_dir: &Path) -> Vec<WorkflowRun> {
    let saved = session_dir.join("workflows");
    let live = session_dir.join("subagents").join("workflows");
    let mut ids: Vec<(u64, String)> = newest(&saved, ".json")
        .into_iter()
        .chain(newest(&live, ""))
        .filter_map(|p| {
            let name = p.file_name()?.to_str()?;
            let id = name.strip_suffix(".json").unwrap_or(name);
            id.starts_with("wf_").then(|| (modified_ms(&p).unwrap_or(0), id.to_string()))
        })
        .collect();
    ids.sort_by(|a, b| b.cmp(a));
    let mut seen = std::collections::HashSet::new();
    ids.retain(|(_, id)| seen.insert(id.clone()));
    ids.into_iter()
        .take(MAX_RUNS)
        .map(|(at, id)| match read_json(&saved.join(format!("{id}.json"))) {
            Some(v) => {
                let run = finished_run(&v);
                WorkflowRun { id: if run.id.is_empty() { id } else { run.id.clone() }, updated: Some(at), ..run }
            }
            None => live_run(&id, &live.join(&id), &saved.join("scripts")),
        })
        .collect()
}
