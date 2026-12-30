//! `eval.stats` (P9 C4a; Linear IKE-241): figures of the headless runs a host keeps, for the Evaluations view of the Desktop.
use super::*;
use crate::host::evals::{self, By, Kept};
use std::time::SystemTime;

/// Results read for findings at a time: each may be 16 KiB, and the database is held while they are read.
pub(super) const RESULTS_AT_ONCE: usize = 50;

impl Tasks {
    /// Desktop only. The runs that started in the last 7, 30 or 90 days; a host keeps the newest workflow runs only, so `oldest` says how far
    /// back they really go.
    /// How busy this host is, for the Desktop to pick the least busy host (IKE-243). Desktop only: whether a folder is there is not for
    /// every client to ask.
    pub fn host_load(&self, a: &HostLoadArgs, client: &str) -> Result<HostLoad, ErrorBody> {
        self.desktop_only(client)?;
        let cwd = a.cwd.as_deref().map(|c| std::path::Path::new(c).is_absolute() && std::path::Path::new(c).is_dir());
        Ok(HostLoad { headless: self.store.headless_going().map_err(from_store)?, cwd })
    }

    pub fn eval_stats(&self, a: &EvalStatsArgs, client: &str) -> Result<EvalStats, ErrorBody> {
        self.desktop_only(client)?;
        if ![7, 30, 90].contains(&a.days) {
            return Err(err(ErrorCode::InvalidArgs, "the range is 7, 30 or 90 days"));
        }
        let by = By::parse(&a.by).ok_or_else(|| err(ErrorCode::InvalidArgs, "the figures are by workflow, role or model"))?;
        let since = super::super::time::iso(SystemTime::now() - Duration::from_secs(u64::from(a.days) * 86_400));
        let rows = self.store.eval_rows(&since).map_err(from_store)?;
        let mut kept: HashMap<String, Kept> = HashMap::new();
        if by == By::Role {
            for run in rows.iter().filter_map(|r| r.run.as_ref()) {
                if !kept.contains_key(run) {
                    kept.insert(run.clone(), self.store.wfrun_snapshot(run).map(|s| Kept::read(&s)).unwrap_or_default());
                }
            }
        }
        let (mut groups, answers) = evals::fold(&rows, by, &kept);
        for chunk in answers.chunks(RESULTS_AT_ONCE) {
            let ids: Vec<String> = chunk.iter().map(|(_, id)| id.clone()).collect();
            let keys: HashMap<&str, &str> = chunk.iter().map(|(k, id)| (id.as_str(), k.as_str())).collect();
            for (id, text) in self.store.execution_results(&ids).map_err(from_store)? {
                if let Some(g) = keys.get(id.as_str()).and_then(|k| groups.get_mut(*k)) {
                    evals::add_findings(g, &text);
                }
            }
        }
        if by == By::Workflow {
            for (workflow, state) in self.store.wfruns_since(&since).map_err(from_store)? {
                if let Some(g) = groups.get_mut(&workflow) {
                    g.workflow_runs += 1;
                    g.workflow_done += u32::from(state == "done");
                }
            }
        }
        let mut groups: Vec<EvalGroup> = groups.into_values().collect();
        groups.sort_by(|a, b| b.runs.cmp(&a.runs).then_with(|| a.key.cmp(&b.key)));
        Ok(EvalStats { groups, since, oldest: rows.last().map(|r| r.started_at.clone()) })
    }
}
