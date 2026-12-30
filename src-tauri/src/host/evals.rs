//! Figures of the runs a host keeps (P9 C4a; Linear IKE-241): the headless runs of the last days, grouped by workflow, role or model.
//! Pure: `tasks/evals.rs` reads the rows and the results.
use crate::host::steprun;
use crate::host::store::EvalRow;
use crate::host::workflow::is_fixer_step;
use crate::host_proto::*;
use chrono::DateTime;
use std::collections::{BTreeMap, HashMap};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum By {
    Workflow,
    Role,
    Model,
}

impl By {
    pub fn parse(s: &str) -> Option<By> {
        match s {
            "workflow" => Some(By::Workflow),
            "role" => Some(By::Role),
            "model" => Some(By::Model),
            _ => None,
        }
    }
}

/// What a workflow run kept of its roles: the fixer of each stage with a fix loop, and each role's name.
#[derive(Debug, Clone, Default)]
pub struct Kept {
    pub fixers: HashMap<String, String>,
    pub names: HashMap<String, String>,
}

impl Kept {
    /// Read from a run's snapshot (`{ workflow, roles }`, as the engine writes it); one that cannot be read gives nothing.
    pub fn read(snapshot: &str) -> Kept {
        #[derive(serde::Deserialize)]
        struct Snapshot {
            workflow: Workflow,
            roles: Vec<Role>,
        }
        let Ok(s) = serde_json::from_str::<Snapshot>(snapshot) else { return Kept::default() };
        Kept {
            fixers: s.workflow.stages.into_iter().filter_map(|st| Some((st.id, st.fix_loop?.fixer))).collect(),
            names: s.roles.into_iter().map(|r| (r.id, r.name)).collect(),
        }
    }
}

/// The group of a row: its key and its name. Plain tasks (and Plan steps) are the group with no key.
fn group_of(row: &EvalRow, by: By, kept: &HashMap<String, Kept>) -> (String, String) {
    match by {
        By::Workflow => (row.workflow.clone().unwrap_or_default(), row.workflow_name.clone().unwrap_or_default()),
        By::Role => {
            let k = row.run.as_ref().and_then(|r| kept.get(r));
            let role = row.role.clone().or_else(|| row.step.as_deref().is_some_and(is_fixer_step).then(|| k.and_then(|k| k.fixers.get(row.stage.as_deref()?).cloned())).flatten());
            let role = role.unwrap_or_default();
            let name = k.and_then(|k| k.names.get(&role).cloned()).unwrap_or_else(|| role.clone());
            (role, name)
        }
        By::Model => {
            let asked = row.model.clone().or_else(|| {
                let s: RunSettings = serde_json::from_str(row.settings.as_deref()?).ok()?;
                Some(s.model.unwrap_or_else(|| "default".into()))
            });
            let m = asked.unwrap_or_else(|| "unknown".into());
            (m.clone(), m)
        }
    }
}

fn seconds(from: &str, to: &str) -> Option<f64> {
    let (a, b) = (DateTime::parse_from_rfc3339(from).ok()?, DateTime::parse_from_rfc3339(to).ok()?);
    Some(((b - a).num_milliseconds() as f64 / 1000.0).max(0.0))
}

/// The figures of the rows, by group, and the runs whose answers hold findings to count: the steps that succeeded (by group key and
/// Execution id).
pub fn fold(rows: &[EvalRow], by: By, kept: &HashMap<String, Kept>) -> (BTreeMap<String, EvalGroup>, Vec<(String, String)>) {
    let mut groups: BTreeMap<String, EvalGroup> = BTreeMap::new();
    let mut denied: HashMap<String, HashMap<String, u32>> = HashMap::new();
    let mut answers = vec![];
    for row in rows {
        let (key, name) = group_of(row, by, kept);
        let g = groups.entry(key.clone()).or_insert_with(|| EvalGroup { key: key.clone(), name, ..Default::default() });
        g.runs += 1;
        match (row.observed.as_str(), row.outcome.as_deref()) {
            ("lost", _) => g.lost += 1,
            ("exited", Some("succeeded")) => g.succeeded += 1,
            ("exited", Some("cancelled")) => g.cancelled += 1,
            ("exited", Some("limit_reached")) => g.limited += 1,
            ("exited", _) => g.failed += 1,
            _ => {}
        }
        if let Some(c) = row.cost_usd {
            g.cost_usd += c;
            g.costed += 1;
        }
        if let Some(t) = row.turns {
            g.turns += u64::from(t);
            g.turned += 1;
        }
        if let (true, Some(s)) = (row.observed == "exited", row.ended_at.as_deref().and_then(|end| seconds(&row.started_at, end))) {
            g.seconds += s;
            g.timed += 1;
        }
        g.fix_runs += u32::from(row.step.as_deref().is_some_and(is_fixer_step));
        g.reruns += u32::from(row.attempt > 1);
        for tool in &row.denied {
            *denied.entry(key.clone()).or_default().entry(tool.clone()).or_default() += 1;
        }
        if row.run.is_some() && row.outcome.as_deref() == Some("succeeded") {
            answers.push((key, row.execution.clone()));
        }
    }
    for (key, tools) in denied {
        let mut list: Vec<EvalCount> = tools.into_iter().map(|(name, count)| EvalCount { name, count }).collect();
        list.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));
        list.truncate(3);
        if let Some(g) = groups.get_mut(&key) {
            g.denied = list;
        }
    }
    (groups, answers)
}

/// The findings of a step's answer, added to its group. An answer that is not one adds nothing.
pub fn add_findings(g: &mut EvalGroup, answer: &str) {
    for f in steprun::parse_result(answer).map(|r| r.findings).unwrap_or_default() {
        match f.severity.as_str() {
            "blocker" => g.findings.blocker += 1,
            "high" => g.findings.high += 1,
            "medium" => g.findings.medium += 1,
            _ => g.findings.low += 1,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(id: &str, observed: &str, outcome: Option<&str>) -> EvalRow {
        EvalRow {
            execution: id.into(),
            observed: observed.into(),
            outcome: outcome.map(String::from),
            attempt: 1,
            started_at: "2026-12-08T10:00:00Z".into(),
            ended_at: Some("2026-12-08T10:01:30Z".into()),
            model: Some("default".into()),
            ..Default::default()
        }
    }

    fn step(id: &str, run: &str, stage: &str, step: &str, role: Option<&str>) -> EvalRow {
        EvalRow {
            run: Some(run.into()),
            stage: Some(stage.into()),
            step: Some(step.into()),
            role: role.map(String::from),
            workflow: Some("wf-ship".into()),
            workflow_name: Some("Ship".into()),
            settings: Some(r#"{"model":"claude-haiku-5-5"}"#.into()),
            model: None,
            ..row(id, "exited", Some("succeeded"))
        }
    }

    /// A snapshot written from the real types, as the engine writes it.
    fn kept() -> HashMap<String, Kept> {
        let stage = Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "S1".into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, steps: vec![], fix_loop: Some(FixLoop { fixer: "dev".into(), max: 2 }), gate: String::new(), push: false };
        let workflow = Workflow { id: "wf-ship".into(), name: "Ship".into(), description: String::new(), stages: vec![stage], builtin: None };
        let roles = vec![Role { id: "dev".into(), name: "Developer".into(), ..Default::default() }, Role { id: "qa".into(), name: "QA".into(), ..Default::default() }];
        let snap = serde_json::to_string(&serde_json::json!({ "workflow": workflow, "roles": roles })).unwrap();
        [("wr-1".to_string(), Kept::read(&snap))].into()
    }

    fn rows() -> Vec<EvalRow> {
        let mut plain = row("ex-plain", "exited", Some("failed"));
        plain.cost_usd = Some(0.5);
        plain.turns = Some(4);
        plain.denied = vec!["Bash".into(), "WebFetch".into(), "Bash".into()];
        let mut again = row("ex-again", "exited", Some("succeeded"));
        again.attempt = 2;
        let old = EvalRow { model: None, ..row("ex-old", "exited", Some("cancelled")) };
        let mut going = row("ex-going", "running", None);
        going.ended_at = None;
        vec![
            plain,
            again,
            old,
            going,
            row("ex-lost", "lost", None),
            step("ex-dev", "wr-1", "s1", "a", Some("dev")),
            step("ex-qa", "wr-1", "s1", "b", Some("qa")),
            step("ex-fix", "wr-1", "s1", ".fix", None),
        ]
    }

    #[test]
    fn a_check_fixers_run_counts_as_a_fixers_run_under_the_fix_loops_role() {
        let rows = vec![step("ex-check", "wr-1", "s1", ".checkfix", None)];
        let (g, _) = fold(&rows, By::Role, &kept());
        assert_eq!(g.keys().collect::<Vec<_>>(), ["dev"]);
        assert_eq!(g["dev"].fix_runs, 1);
    }

    #[test]
    fn runs_are_counted_by_how_they_ended_and_a_run_going_counts_only_as_a_run() {
        let (g, answers) = fold(&rows(), By::Workflow, &kept());
        let plain = &g[""];
        assert_eq!((plain.runs, plain.succeeded, plain.failed, plain.cancelled, plain.lost), (5, 1, 1, 1, 1));
        assert_eq!((plain.costed, plain.cost_usd, plain.turned, plain.turns, plain.reruns), (1, 0.5, 1, 4, 1));
        // a run going and a lost run have no time
        assert_eq!((plain.timed, plain.seconds), (3, 270.0));
        assert_eq!(plain.denied, vec![EvalCount { name: "Bash".into(), count: 2 }, EvalCount { name: "WebFetch".into(), count: 1 }]);
        let ship = &g["wf-ship"];
        assert_eq!((ship.name.as_str(), ship.runs, ship.fix_runs), ("Ship", 3, 1));
        // only the steps that succeeded are read for findings
        assert_eq!(answers.len(), 3);
        assert!(answers.iter().all(|(k, _)| k == "wf-ship"));
    }

    #[test]
    fn a_fixer_is_its_stages_role_and_a_role_is_named_as_the_run_kept_it() {
        let (g, _) = fold(&rows(), By::Role, &kept());
        assert_eq!((g["dev"].name.as_str(), g["dev"].runs, g["dev"].fix_runs), ("Developer", 2, 1));
        assert_eq!((g["qa"].name.as_str(), g["qa"].runs), ("QA", 1));
        assert_eq!(g[""].runs, 5, "plain tasks are one group");
    }

    #[test]
    fn the_model_is_the_one_asked_and_a_run_from_before_the_host_kept_it_is_unknown() {
        let (g, _) = fold(&rows(), By::Model, &kept());
        assert_eq!(g["default"].runs, 4);
        assert_eq!(g["unknown"].runs, 1, "the row from before the column");
        assert_eq!(g["claude-haiku-5-5"].runs, 3, "a step's model is the run's");
    }

    #[test]
    fn findings_are_counted_by_severity_and_an_answer_that_is_not_one_adds_nothing() {
        let mut g = EvalGroup::default();
        add_findings(&mut g, r#"{"summary":"s","findings":[{"severity":"blocker","text":"a"},{"severity":"low","text":"b"},{"severity":"low","text":"c"}]}"#);
        add_findings(&mut g, "not json");
        assert_eq!((g.findings.blocker, g.findings.high, g.findings.low), (1, 0, 2));
    }
}
