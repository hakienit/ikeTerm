//! A task's pull request (IKE-199): what the task's folder would put in one, read on the host that ran it, from the Desktop only. Made
//! through the host's one hardened push (IKE-273), the same as a workflow's push gate.

use super::{err, from_store, Tasks};
use serde_json::json;
use crate::git::review;
use crate::host_proto::*;

impl Tasks {
    pub fn review_read(&self, a: &ReviewRead, client: &str) -> Result<ReviewOk, ErrorBody> {
        self.desktop_only(client)?;
        let task = self.task(&a.task)?;
        review::read(self.store.dir(), &task.cwd, a.base.as_deref()).map_err(|e| err(ErrorCode::InvalidArgs, e))
    }

    pub fn review_diff(&self, a: &ReviewDiff, client: &str) -> Result<ReviewDiffOk, ErrorBody> {
        self.desktop_only(client)?;
        let task = self.task(&a.task)?;
        review::file_diff(self.store.dir(), &task.cwd, &a.base, &a.file).map(|diff| ReviewDiffOk { diff }).map_err(|e| err(ErrorCode::InvalidArgs, e))
    }

    /// Makes the pull request the user confirmed. Never while work goes on in the folder. The log has the task, the branch, the link and who
    /// asked, not the text.
    pub fn review_pr_create(&self, a: &ReviewPrCreate, client: &str) -> Result<ReviewPrOk, ErrorBody> {
        self.desktop_only(client)?;
        let task = self.task(&a.task)?;
        let top = review::top(self.store.dir(), &task.cwd).map_err(|e| err(ErrorCode::InvalidArgs, e))?;
        if self.folder_busy(&task.cwd, Some(&top), None)? {
            return Err(err(ErrorCode::InvalidArgs, crate::lang::tr("Thư mục còn việc đang chạy; chờ xong rồi tạo PR", "Work is still going on in the folder; create the PR when it ends")));
        }
        let ask = review::PrAsk {
            stamp: &a.stamp,
            head: a.head.as_deref().filter(|h| !h.is_empty()),
            base: &a.base,
            branch: a.branch.as_deref(),
            title: &a.title,
            body: &a.body,
            committed: None,
            pushed: None,
            // the address the review showed: none (an older Desktop) is refused
            remote: a.remote.as_deref(),
        };
        let done = review::create_pr(self.store.dir(), &task.cwd, &ask).map_err(|f| err(ErrorCode::InvalidArgs, f.message))?;
        let _ = self.log.append(None, "review.pr_created", json!({ "task": task.id, "branch": done.branch, "url": done.url, "by": client }));
        Ok(ReviewPrOk { branch: done.branch, url: done.url })
    }

    /// Whether other work goes on where a push from `cwd` would take it from: a run not ended or a Task running in the folder, in the repo's
    /// top (`top`, or found from `cwd`), or in any folder that shares its git folder (a linked worktree shares the config and the refs).
    /// `except_run`: that run, its root Task and its Tasks do not count.
    pub(super) fn folder_busy(&self, cwd: &str, top: Option<&str>, except_run: Option<&str>) -> Result<bool, ErrorBody> {
        let dirs = crate::git::hardened::repo_dirs(std::path::Path::new(cwd));
        let top = top.map(str::to_owned).or_else(|| dirs.as_ref().map(|(t, _)| t.to_string_lossy().into_owned()));
        let mut n = self.store.busy_in(cwd, except_run).map_err(from_store)?;
        if let Some(t) = &top {
            n += self.store.busy_in(t, except_run).map_err(from_store)?;
        }
        if n > 0 {
            return Ok(true);
        }
        let Some((_, common)) = dirs else { return Ok(false) };
        let others = self.store.busy_cwds(except_run).map_err(from_store)?;
        Ok(others.iter().any(|c| crate::git::hardened::repo_dirs(std::path::Path::new(c)).is_some_and(|(_, other)| other == common)))
    }
}
