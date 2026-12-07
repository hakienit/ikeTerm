//! A task's pull request (IKE-199): what the task's folder would put in one, read on the host that ran it, from the Desktop only.

use super::{err, Tasks};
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
}
