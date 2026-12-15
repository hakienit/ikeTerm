//! Column rules (V1-8, IKE-332, docs/v1-8-column-rules-spec.md 12.4): a rule that starts a run when the Desktop moves a Việc into a status of a
//! repo. These types appear only in the `column_rule.*` commands, which only a client with the cap `column_rules` sends, and only a proven
//! Desktop may send. Every args type refuses a field it does not know.
use super::item::ItemStatus;
use super::msg::MonitorRule;
use serde::{Deserialize, Serialize};

/// One rule. A save carries `id` (empty: a new rule), `repo`, `status`, `workflow`, `prompt` and `rule`; the fields after them are the host's, on
/// every answer, and a save ignores them.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ColumnRule {
    #[serde(default)]
    pub id: String,
    /// A Việc repo path; the host stores the main worktree's path.
    pub repo: String,
    /// `todo`, `doing` or `review`: any other is `InvalidArgs`.
    pub status: ItemStatus,
    /// A workflow of the host.
    pub workflow: String,
    /// The owner's template, 1 to 8192 bytes: the run's task as written.
    pub prompt: String,
    /// `perHour` 1 to 20, permissions, limits, model and effort.
    pub rule: MonitorRule,
    /// `waiting`, `void`, `stopped` or `armed`.
    #[serde(default)]
    pub state: String,
    /// What an approval of the rule as it is now binds: the box sends it back to approve.
    #[serde(default)]
    pub approval_hash: String,
    /// `rule`, `workflow` or `fence`, with the state `void`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub void: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approved_at: Option<String>,
    /// The latest refused trigger under this rule.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refused: Option<RuleRefused>,
    #[serde(default)]
    pub created_at: String,
}

/// A refused trigger: the Việc id, a fixed reason word and the ISO time. Never text of the Việc.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RuleRefused {
    pub item: String,
    pub reason: String,
    pub at: String,
}

/// `column_rule.list`: one repo's rules, or every repo's (none).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ColumnRuleList {
    #[serde(default)]
    pub repo: Option<String>,
}

/// `column_rule.approve`: the hash the box showed. Another one means the rule or its workflow changed since: `InvalidArgs`, nothing written.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ColumnRuleApprove {
    pub id: String,
    pub approval_hash: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ColumnRulesOk {
    pub rules: Vec<ColumnRule>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ColumnRuleOk {
    pub rule: ColumnRule,
}
