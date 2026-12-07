//! A task's pull request (IKE-199): what the task's folder would put in one, read on the host that ran it, from the Desktop only.

use super::{err, from_store, Tasks};
use serde_json::json;
use crate::git::review;
use crate::host_proto::*;

impl Tasks {
    pub fn review_read(&self, a: &ReviewRead, client: &str) -> Result<ReviewOk, ErrorBody> {
        self.desktop_only(client)?;
        let task = self.task(&a.task)?;
        review::read(&task.cwd, a.base.as_deref()).map_err(|e| err(ErrorCode::InvalidArgs, e))
    }

    pub fn review_diff(&self, a: &ReviewDiff, client: &str) -> Result<ReviewDiffOk, ErrorBody> {
        self.desktop_only(client)?;
        let task = self.task(&a.task)?;
        review::file_diff(&task.cwd, &a.base, &a.file).map(|diff| ReviewDiffOk { diff }).map_err(|e| err(ErrorCode::InvalidArgs, e))
    }

    /// Makes the pull request the user confirmed. Never while work goes on in the folder. The log has the task, the branch and the link,
    /// not the text.
    pub fn review_pr_create(&self, a: &ReviewPrCreate, client: &str) -> Result<ReviewPrOk, ErrorBody> {
        self.desktop_only(client)?;
        let task = self.task(&a.task)?;
        // the pull request holds the whole repo: work in any folder of it counts
        let top = review::top(&task.cwd).map_err(|e| err(ErrorCode::InvalidArgs, e))?;
        // the task's own folder too: git's resolved path may not be the one stored (a link, a Windows path)
        if self.store.busy_in(&top).map_err(from_store)? + self.store.busy_in(&task.cwd).map_err(from_store)? > 0 {
            return Err(err(ErrorCode::InvalidArgs, crate::lang::tr("Thư mục còn việc đang chạy; chờ xong rồi tạo PR", "Work is still going on in the folder; create the PR when it ends")));
        }
        let ask = review::PrAsk { stamp: &a.stamp, base: &a.base, branch: a.branch.as_deref(), title: &a.title, body: &a.body };
        let (branch, url) = review::create_pr(&task.cwd, &ask).map_err(|e| err(ErrorCode::InvalidArgs, e))?;
        let _ = self.log.append(None, "review.pr_created", json!({ "task": task.id, "branch": branch, "url": url }));
        Ok(ReviewPrOk { branch, url })
    }
}
