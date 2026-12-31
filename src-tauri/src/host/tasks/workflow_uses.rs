//! The workflow use of a department on the host (V2-4, IKE-340, docs/v2-agent-definitions-spec.md sections 17 and 18): the three commands
//! `workflow_use.list|save|delete`, and the check a start makes against the use it names. A use is a record that links a department (and one of its
//! Đội, if the owner wants) to an ikeTerm workflow with the folders the owner approved, or to a repo's own workflow as a label. Every command takes the
//! proven Desktop (`item_check`) and nothing here reads or builds another kind of decider.
//!
//! Three rules hold here and are held by scan tests in `agent_defs_tests.rs` and `switch.rs`:
//! - Nothing here starts work, and nothing reads a repo's own workflow file: a use of one is a label.
//! - The names of the records and of the store functions appear in the files of this feature only.
//! - The folders only narrow a start: the use gives a run no folder and no right.
//!
//! The event log gets ids, the version and the decider's fingerprint (and the department id). The audit row holds the same and a hash that has no
//! folder in it. No folder, file name, repo id or workflow id is in an event, a row, a log line or an error. Both kinds of row are of the closing
//! class, so none is refused because the audit key cannot be used.
use super::agent_defs::holds_secret;
use super::*;
use crate::host::audit::NewRow;
use crate::host::repoid;
use crate::host::store::workflow_uses::{StartRead, UseRow, UseWrite};
use crate::lang::tr;
use std::path::{Component, Path};

#[cfg(test)]
#[path = "workflow_uses_tests.rs"]
mod tests;

/// Tests: a function that runs between the pre-check and the write of a save (AC121). The commands keep nothing else in memory.
#[cfg(test)]
#[derive(Default)]
pub(super) struct UsesState {
    after_check: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
}

#[cfg(test)]
impl UsesState {
    pub(super) fn set_after_check(&self, f: Option<Arc<dyn Fn() + Send + Sync>>) {
        *self.after_check.lock().unwrap_or_else(|e| e.into_inner()) = f;
    }

    fn run_after_check(&self) {
        let f = self.after_check.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(f) = f {
            f();
        }
    }
}

/// What a start checked against its use: the use and the version it read, and the canonical `cwd` and `grant.dirs` the filter returned. The run
/// works in these texts (decision 7), so no spelling the filter did not see reaches the Task.
pub(super) struct UsePin {
    pub id: String,
    pub version: u32,
    pub cwd: String,
    pub dirs: Vec<String>,
}

fn invalid(vi: &str, en: &str) -> ErrorBody {
    err(ErrorCode::InvalidArgs, tr(vi, en))
}

fn not_well_formed() -> ErrorBody {
    invalid("cách dùng quy trình không đúng dạng", "the use is not well formed")
}

fn field_word(f: UseField) -> String {
    match f {
        UseField::Department => tr("phòng ban", "department"),
        UseField::Team => tr("Đội", "Đội"),
        UseField::Workflow => tr("quy trình", "workflow"),
        UseField::RepoId => tr("mã repo", "repo id"),
        UseField::FileName => tr("tên tệp", "file name"),
        UseField::Folders => tr("thư mục", "folders"),
    }
}

/// The text of a refusal by shape (18.3). One match with no `_` arm, so a new reason does not build until it has a text. No text echoes a field.
fn shape_error(s: UseShape) -> ErrorBody {
    match s {
        UseShape::IdVersion => invalid("lệnh này cần id cùng phiên bản đã xem, hoặc không id với phiên bản 0", "a change names the id and the version seen; a create names neither"),
        UseShape::RecordId => invalid("id không phải do host này tạo", "the id is not one this host made"),
        UseShape::NotId(f) => err(ErrorCode::InvalidArgs, tr(format!("{} không đúng dạng", field_word(f)), format!("the {} is not the shape of one", field_word(f)))),
        UseShape::TooManyFolders | UseShape::FolderTooLong(_) => caps_error(),
        UseShape::FileName => invalid(&format!("tên tệp dài 1 đến {USE_FILE_NAME_MAX} byte"), &format!("a file name is 1 to {USE_FILE_NAME_MAX} bytes")),
        UseShape::Control(f) => secret_error(f),
        UseShape::Kind | UseShape::Missing(_) | UseShape::NotForKind(_) => not_well_formed(),
    }
}

fn caps_error() -> ErrorBody {
    invalid(&format!("có tối đa {USE_FOLDERS_MAX} thư mục, mỗi thư mục dài tối đa {USE_FOLDER_MAX} byte"), &format!("at most {USE_FOLDERS_MAX} folders of at most {USE_FOLDER_MAX} bytes"))
}

/// The text of a field that holds a control character or a secret: the field, never the text.
fn secret_error(f: UseField) -> ErrorBody {
    let w = field_word(f);
    err(ErrorCode::InvalidArgs, tr(format!("{w} có ký tự điều khiển hoặc thông tin bí mật"), format!("{w} holds a control character or a secret")))
}

fn folder_error(n: usize) -> ErrorBody {
    err(
        ErrorCode::InvalidArgs,
        tr(
            format!("thư mục (mục {n}) không dùng được: cần đường dẫn tuyệt đối của một thư mục trong repo git trên máy này"),
            format!("folder (item {n}) cannot be used: it needs an absolute path of a folder in a git repo on this machine"),
        ),
    )
}

fn no_use() -> ErrorBody {
    err(ErrorCode::NotFound, tr("không có cách dùng quy trình này", "there is no such use"))
}

fn changed() -> ErrorBody {
    err(ErrorCode::Exists, tr("cách dùng quy trình đã đổi; hãy xem lại", "the use changed; look again"))
}

/// The refusal of a start whose workflow is not the use's or whose folder (the `cwd` or an entry of the Grant's `dirs`) is outside the use's folders.
fn outside() -> ErrorBody {
    err(ErrorCode::Forbidden, tr("quy trình hoặc thư mục không thuộc cách dùng này", "the workflow or the folder is not part of this use"))
}

/// What a check or a write that did not write answers. `Written`, `Unchanged` and `Deleted` are answered by the callers and are an internal error here.
fn write_error(w: UseWrite) -> ErrorBody {
    match w {
        UseWrite::NoDepartment | UseWrite::NoTeam | UseWrite::NoWorkflow => err(ErrorCode::NotFound, tr("không có phòng ban (hoặc Đội, hoặc quy trình) này", "there is no such department (or Đội, or workflow)")),
        UseWrite::TeamElsewhere => invalid("Đội này không thuộc phòng ban đã chọn", "this Đội is not in the chosen department"),
        UseWrite::Taken => err(ErrorCode::Exists, tr("đã có cách dùng quy trình này", "this use exists already")),
        UseWrite::Stale => changed(),
        UseWrite::Full => invalid(&format!("có tối đa {USES_MAX} cách dùng quy trình"), &format!("at most {USES_MAX} uses")),
        UseWrite::NotFound => no_use(),
        UseWrite::ItemNamed => super::items::still_assigned(),
        UseWrite::Written(_) | UseWrite::Unchanged(_) | UseWrite::Deleted { .. } => err(ErrorCode::Internal, "host.db: a write answered where a refusal was expected"),
    }
}

/// The use as the Desktop reads it: the repo id of each folder is computed here, outside every lock, and never stored. `gone` is whether the use's
/// ikeTerm workflow is missing now.
fn use_of(row: UseRow, gone: bool) -> WorkflowUse {
    // a stored folder that is not `path_ok` (a row edited by SQL to a network path) is answered with no repo id and read by nothing: a list never touches it
    let folders = row.folders.into_iter().map(|path| UseFolder { repo_id: if repoid::path_ok(&path) { repoid::repo_id(Path::new(&path)) } else { None }, path }).collect();
    WorkflowUse { id: row.id, version: row.version, department: row.department, team: row.team, workflow: row.workflow, folders, repo_id: row.repo_id, file_name: row.file_name, created_at: row.created_at, updated_at: row.updated_at, workflow_gone: gone }
}

impl Tasks {
    /// The ids of the uses `keep` takes by their folders. One of a repo's own file has none, only a repo id, and is not among them.
    pub(super) fn use_ids_where(&self, mut keep: impl FnMut(&[String]) -> bool) -> Result<HashSet<String>, ErrorBody> {
        let rows = self.store.uses_read().map_err(from_store)?.rows;
        Ok(rows.into_iter().filter(|u| !(u.folders.is_empty() && u.repo_id.is_some()) && keep(&u.folders)).map(|u| u.id).collect())
    }

    /// For the bot's options: the id of every use that reads with whether its workflow is gone, and whether one does not read.
    pub(super) fn bot_use_ids(&self) -> Result<(Vec<(String, bool)>, bool), ErrorBody> {
        let listed = self.store.uses_read().map_err(from_store)?;
        let gone = |w: &Option<String>| w.as_ref().is_some_and(|w| listed.gone.contains(w));
        Ok((listed.rows.iter().map(|r| (r.id.clone(), gone(&r.workflow))).collect(), !listed.unreadable.is_empty()))
    }

    pub fn workflow_use_list(&self, by: &ItemDecider) -> Result<WorkflowUsesOk, ErrorBody> {
        self.item_check(by, false)?;
        let listed = self.store.uses_read().map_err(from_store)?;
        let uses = listed.rows.into_iter().map(|r| {
            let gone = r.workflow.as_ref().is_some_and(|w| listed.gone.contains(w));
            use_of(r, gone)
        });
        Ok(WorkflowUsesOk { uses: uses.collect(), unreadable: listed.unreadable })
    }

    /// Creates a use (`version` 0, no id) or changes one from the version the client saw. In order (18.4): the decider; the shape; the secret check; the
    /// folders, each checked as a Việc's repo is and kept as the exact folder typed, outside every lock; then the store's checks (the links, the
    /// uniqueness, the count and the version) with no write and no key (a save that changes nothing answers here); then, only when a write is due, the key
    /// and one transaction that runs the same checks again and writes the row with its audit row.
    pub fn workflow_use_save(&self, a: &WorkflowUseSave, by: &ItemDecider) -> Result<WorkflowUse, ErrorBody> {
        self.item_check(by, false)?;
        let req = a.clone().normalized();
        req.shape().map_err(shape_error)?;
        if req.file_name.as_deref().is_some_and(holds_secret) {
            return Err(secret_error(UseField::FileName));
        }
        let mut folders = Vec::new();
        for (i, f) in req.folders.iter().enumerate() {
            match repoid::approved_folder(f) {
                Some(c) if c.len() <= USE_FOLDER_MAX => folders.push(c),
                _ => return Err(folder_error(i + 1)),
            }
        }
        folders.sort();
        folders.dedup();
        if let Some(out) = self.store.use_check(&req, &folders).map_err(from_store)? {
            return match out {
                UseWrite::Unchanged(row) => Ok(use_of(row, false)),
                other => Err(write_error(other)),
            };
        }
        #[cfg(test)]
        self.workflow_uses.run_after_check();
        let s = self.stop_signer();
        let template = NewRow::new("workflow_use.saved", "desktop", Some(by.id()), "workflow_use", "");
        match self.store.use_save(&req, &folders, &s, &template).map_err(from_store)? {
            UseWrite::Written(row) => {
                self.audit_flush(&s);
                let _ = self.log.append(None, "workflow_use.saved", json!({ "use": row.id, "version": row.version, "department": row.department, "decider": by.id() }));
                Ok(use_of(row, false))
            }
            UseWrite::Unchanged(row) => Ok(use_of(row, false)),
            other => Err(write_error(other)),
        }
    }

    /// Removes a use at once, whatever runs it made and whatever the state of its workflow, department or Đội. Only a Việc whose typed assignee names it stops the delete (V2-5, Q24).
    pub fn workflow_use_delete(&self, a: &RecordDelete, by: &ItemDecider) -> Result<(), ErrorBody> {
        self.item_check(by, false)?;
        if !use_id_ok(&a.id) {
            return Err(no_use());
        }
        // the key store is asked only for a delete that is to be made (a gone or stale one never asks it)
        if let Some(out) = self.store.use_delete_check(&a.id, a.version).map_err(from_store)? {
            return Err(write_error(out));
        }
        let s = self.stop_signer();
        let template = NewRow::new("workflow_use.deleted", "desktop", Some(by.id()), "workflow_use", "");
        match self.store.use_delete(&a.id, a.version, &s, &template).map_err(from_store)? {
            UseWrite::Deleted { department } => {
                self.audit_flush(&s);
                let _ = self.log.append(None, "workflow_use.deleted", json!({ "use": a.id, "version": a.version, "department": department, "decider": by.id() }));
                Ok(())
            }
            other => Err(write_error(other)),
        }
    }

    /// The check a start that names the use `id` makes, before the fence and the audit key are asked (18.1 decision 5). In order: the raw shape of the id
    /// and of the `cwd`, with no read; the use; its kind; its workflow; that the workflow is still there; the folder filter on the `cwd` and then on every
    /// entry of the Grant's `dirs`. It answers the canonical texts the filter checked. It makes nothing and writes nothing.
    pub(super) fn use_start_check(&self, id: &str, a: &WfRunStart) -> Result<UsePin, ErrorBody> {
        if !use_id_ok(id) {
            return Err(no_use());
        }
        if !repoid::path_ok(&a.cwd) || Path::new(&a.cwd).components().any(|c| matches!(c, Component::ParentDir)) {
            return Err(outside());
        }
        let row = match self.store.use_start_read(id).map_err(from_store)? {
            StartRead::NoRow => return Err(no_use()),
            // a row that does not read has no folder, so it refuses as outside
            StartRead::Unreadable => return Err(outside()),
            StartRead::Row(r) => r,
        };
        let Some(workflow) = row.workflow.as_deref() else {
            return Err(err(ErrorCode::Forbidden, tr("quy trình của repo chỉ là nhãn; ikeTerm không chạy nó", "a repo's own workflow is a label; ikeTerm does not run it")));
        };
        if workflow != a.workflow {
            return Err(outside());
        }
        if self.store.wf_workflow_get(&a.workflow).map_err(from_store)?.is_none() && self.store.graph_json(&a.workflow).map_err(from_store)?.is_none() {
            return Err(err(ErrorCode::NotFound, tr("không có quy trình này", "there is no such workflow")));
        }
        // the Grant's own cap (`grant::validate` applies it later): refused before any entry is canonicalised
        if a.grant.as_ref().is_some_and(|g| g.dirs.len() > crate::host::grant::LIST_MAX) {
            return Err(outside());
        }
        // outside every lock: the folder filter reads the file system
        let held = |p: &str| row.folders.iter().find_map(|f| repoid::folder_holds(f, p));
        let cwd = held(&a.cwd).ok_or_else(outside)?;
        let mut dirs = Vec::new();
        for d in a.grant.iter().flat_map(|g| g.dirs.iter()) {
            dirs.push(held(d).ok_or_else(outside)?);
        }
        Ok(UsePin { id: row.id, version: row.version, cwd, dirs })
    }
}
