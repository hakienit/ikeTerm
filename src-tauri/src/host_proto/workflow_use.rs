//! The workflow use of a department (V2-4, IKE-340, docs/v2-agent-definitions-spec.md 18.3): the request and answer types of the three `workflow_use.*`
//! commands, and the pure rules of a save that need no store. The request refuses a key it does not know, so such a request fails to decode and
//! writes nothing. `shape` returns a typed refusal with no text: the host words it in the app language and never echoes a field's text.
use super::team::{agent_id, hidden, record_id, repo_id, RecordRef};
use serde::{Deserialize, Serialize};

pub const USES_MAX: usize = 64;
pub const USE_FOLDERS_MAX: usize = 4;
/// Bytes of one folder, raw and canonical.
pub const USE_FOLDER_MAX: usize = 1024;
pub const USE_FILE_NAME_MAX: usize = 120;

/// `workflow_use.save`: `version` 0 with no `id` creates; any other pair is the id and the version the client saw. An ikeTerm use has a `workflow`
/// and `folders`; a repo use has a `repo_id` and a `file_name` (a label, never read from disk).
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkflowUseSave {
    #[serde(default)]
    pub id: String,
    pub version: u32,
    pub department: String,
    #[serde(default)]
    pub team: Option<String>,
    #[serde(default)]
    pub workflow: Option<String>,
    #[serde(default)]
    pub folders: Vec<String>,
    #[serde(default)]
    pub repo_id: Option<String>,
    #[serde(default)]
    pub file_name: Option<String>,
}

/// A folder of a use as the host stores it (canonical), with the id of its repo computed at the list and never stored.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UseFolder {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repo_id: Option<String>,
}

/// `workflow_gone` is made by the host at the list and never stored; it is skipped when false.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowUse {
    pub id: String,
    pub version: u32,
    pub department: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub team: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workflow: Option<String>,
    pub folders: Vec<UseFolder>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repo_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_name: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default, skip_serializing_if = "is_false")]
    pub workflow_gone: bool,
}

pub(super) fn is_false(b: &bool) -> bool {
    !*b
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowUsesOk {
    pub uses: Vec<WorkflowUse>,
    /// Absent when there is none, so one bad row does not hide the others.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unreadable: Vec<RecordRef>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowUseOk {
    pub workflow_use: WorkflowUse,
}

/// The field a refusal names. The host words it; no refusal carries the field's text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UseField {
    Department,
    Team,
    Workflow,
    RepoId,
    FileName,
    Folders,
}

/// Why a save is refused by its shape (18.3), with no store read and no file read. `n` is the 1-based position of a folder as sent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UseShape {
    /// Version 0 with an id, or a version above 0 with no id.
    IdVersion,
    /// An id that is not the shape the host makes: `wu-` and 12 lower-case hex digits.
    RecordId,
    /// A department, Đội or workflow id that is not an id shape (letters, digits, `-`, `_`; 64 bytes at most), or a repo id that is not 32 lower-case hex.
    NotId(UseField),
    /// More than `USE_FOLDERS_MAX` folders, counted as sent, before any de-duplication.
    TooManyFolders,
    /// Folder `n` is over `USE_FOLDER_MAX` bytes.
    FolderTooLong(usize),
    /// A file name of 0 bytes after the trim, or over `USE_FILE_NAME_MAX`.
    FileName,
    /// A file name with a control character, or one that is invisible (the characters a workflow name refuses).
    Control(UseField),
    /// Both a workflow and a repo id, or neither.
    Kind,
    /// The kind needs this field and it is empty or absent.
    Missing(UseField),
    /// The other kind's field is set.
    NotForKind(UseField),
}

impl WorkflowUseSave {
    /// The file name is trimmed. The folders stay as sent, for the item numbers.
    pub fn normalized(mut self) -> Self {
        self.file_name = self.file_name.map(|n| n.trim().to_string());
        self
    }

    /// The shape check, on a normalised request: no store, no file system, no echo.
    pub fn shape(&self) -> Result<(), UseShape> {
        if self.id.is_empty() != (self.version == 0) {
            return Err(UseShape::IdVersion);
        }
        if !self.id.is_empty() && !record_id(&self.id, "wu-") {
            return Err(UseShape::RecordId);
        }
        if !agent_id(&self.department) {
            return Err(UseShape::NotId(UseField::Department));
        }
        for (field, v) in [(UseField::Team, &self.team), (UseField::Workflow, &self.workflow)] {
            if v.as_deref().is_some_and(|v| !agent_id(v)) {
                return Err(UseShape::NotId(field));
            }
        }
        if self.repo_id.as_deref().is_some_and(|r| !repo_id(r)) {
            return Err(UseShape::NotId(UseField::RepoId));
        }
        if self.folders.len() > USE_FOLDERS_MAX {
            return Err(UseShape::TooManyFolders);
        }
        if let Some(i) = self.folders.iter().position(|f| f.len() > USE_FOLDER_MAX) {
            return Err(UseShape::FolderTooLong(i + 1));
        }
        if let Some(n) = &self.file_name {
            if n.is_empty() || n.len() > USE_FILE_NAME_MAX {
                return Err(UseShape::FileName);
            }
            if n.chars().any(|c| c.is_control() || hidden(c)) {
                return Err(UseShape::Control(UseField::FileName));
            }
        }
        match (&self.workflow, &self.repo_id) {
            (Some(_), None) => {
                if self.folders.is_empty() {
                    return Err(UseShape::Missing(UseField::Folders));
                }
                if self.file_name.is_some() {
                    return Err(UseShape::NotForKind(UseField::FileName));
                }
            }
            (None, Some(_)) => {
                if !self.folders.is_empty() {
                    return Err(UseShape::NotForKind(UseField::Folders));
                }
                if self.file_name.is_none() {
                    return Err(UseShape::Missing(UseField::FileName));
                }
            }
            _ => return Err(UseShape::Kind),
        }
        Ok(())
    }
}

/// Whether `s` is the shape of an id the host makes for a use: `wu-` and 12 lower-case hex digits. Checked before any read.
pub fn use_id_ok(s: &str) -> bool {
    record_id(s, "wu-")
}
