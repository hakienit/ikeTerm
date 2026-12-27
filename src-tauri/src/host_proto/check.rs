//! Check lists (V4-1, IKE-411, docs/v4-quality-gates-spec.md 11.3): the commands the owner approves for a repo. These types appear only in
//! `check.list` and `check.save`, which only a client with the cap `checks` sends, and only a proven Desktop may send. Every args type refuses
//! a field it does not know. A host of this cap stores and approves; it runs nothing.
//!
//! Running them (V4-2, 10.7) is `check.run`, `check.stop` and `check.results`, of the cap `checks.run`. The words of an answer (`state`,
//! `reason`, `waitsFor`, `stale`) are text: a Desktop reads a word a newer host adds, and shows what it knows.
use serde::{Deserialize, Serialize};

/// One check as the owner wrote it; the host splits the command into arguments.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CheckDef {
    pub name: String,
    pub command: String,
    pub minutes: u32,
    pub required: bool,
    /// Ports of this machine the fenced command may open; only a host with `checks.run` is sent them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub local_ports: Vec<u32>,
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

/// One run of one check, or of the preparing command.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct CheckRun {
    pub id: String,
    /// Of the check; empty for the preparing command.
    pub name: String,
    pub command: String,
    /// `waiting`, `running`, `passed`, `failed`, `timeout`, `stopped`, `lost` or `refused`.
    pub state: String,
    /// `approval`, `fence`, `folder`, `unmeasured`, `prepare`, `program`, `port` or `gone`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// The host's own sentence, for a refused run and for a program that could not start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fenced: Option<bool>,
    /// It ran fenced with no way to the network.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub no_network: bool,
    /// `run`, `check` or `port`: what holds a waiting run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waits_for: Option<String>,
    pub asked_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
    /// Why a passed or failed result no longer counts: `approval`, `command`, `self`, `run`, `unmeasured` or `content`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stale: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub passed_after_fail: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub flagged: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_bytes: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_hash: Option<String>,
    /// `false`: the output could not be filtered, and none is kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_kept: Option<bool>,
}

/// `check.run`: without `names` every check of the list; `[""]` is the preparing command.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CheckRunArgs {
    pub folder: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub names: Option<Vec<String>>,
    /// The Việc whose work is checked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
    /// The lần chạy whose work is checked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub execution: Option<String>,
}

/// The rows a press stands for, made by it or there already.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CheckRunsOk {
    pub runs: Vec<CheckRun>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CheckResultsArgs {
    pub folder: String,
}

/// One check of the list with its newest run.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CheckLine {
    pub name: String,
    pub required: bool,
    pub run: Option<CheckRun>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct CheckResults {
    pub repo: Option<String>,
    pub list: Option<CheckList>,
    /// In the list's order.
    pub checks: Vec<CheckLine>,
    pub prepare: Option<CheckRun>,
    /// The folder is not there.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub folder_gone: bool,
    /// Why the content cannot be measured now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unmeasured: Option<String>,
}
