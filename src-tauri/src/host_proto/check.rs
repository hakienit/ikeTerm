//! Check lists (V4-1, IKE-411, docs/v4-quality-gates-spec.md 11.3): the commands the owner approves for a repo. These types appear only in
//! `check.list` and `check.save`, which only a client with the cap `checks` sends, and only a proven Desktop may send. Every args type refuses
//! a field it does not know. A host of this cap stores and approves; it runs nothing.
use serde::{Deserialize, Serialize};

/// One check as the owner wrote it; the host splits the command into arguments.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CheckDef {
    pub name: String,
    pub command: String,
    pub minutes: u32,
    pub required: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CheckList {
    pub id: String,
    /// The path of the repo's main worktree.
    pub repo: String,
    /// Empty when the stored list cannot be read (`void` is `changed` then).
    pub checks: Vec<CheckDef>,
    pub prepare: Option<String>,
    /// `approved` or `void`.
    pub state: String,
    /// `fence` or `changed`, with the state `void`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub void: Option<String>,
    /// Of the last approval, also when void.
    pub approved_at: String,
}

/// `check.list`: the list of the repo a folder stands for, or every list (none).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CheckListArgs {
    #[serde(default)]
    pub repo: Option<String>,
}

/// `check.save`: saves and approves in one act. `checks: []` with no `prepare` removes the list. `can_fence` is what the owner was told.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CheckSave {
    pub repo: String,
    pub checks: Vec<CheckDef>,
    pub prepare: Option<String>,
    pub can_fence: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChecksOk {
    /// This host can fence a command.
    pub can_fence: bool,
    /// The main worktree the asked folder stands for; null when none was asked, or it is in no git repo.
    pub repo: Option<String>,
    pub lists: Vec<CheckList>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CheckSaved {
    /// Null: removed.
    pub list: Option<CheckList>,
}
