//! The Việc on the host (IKE-305, docs/v1-work-item-spec.md section 8.3 and 8.7): a piece of work with a status of its own, which Lượt giao
//! may be linked to. These types appear only in the new `item.*` commands and their answers, which only a client with the cap
//! `work_items` sends. Every args type refuses a field it does not know, so a guard field of a newer Desktop is never silently dropped.
use super::task::text_enum;
use serde::{Deserialize, Serialize};

text_enum!(
    /// Where a Việc stands: Chờ xếp, Chưa giao, Đang làm, Chờ duyệt, Xong, Đã hủy.
    ItemStatus { Backlog = "backlog", Todo = "todo", Doing = "doing", Review = "review", Done = "done", Cancelled = "cancelled" }
);
text_enum!(
    /// Where `item.move` may take a Việc. There is no `done`: the move path cannot write Xong by construction.
    ItemTarget { Todo = "todo", Doing = "doing", Review = "review", Cancelled = "cancelled" }
);
text_enum!(
    /// What kind of work a Việc is.
    ItemType { Epic = "epic", Story = "story", Task = "task", Bug = "bug", Research = "research" }
);

impl From<ItemTarget> for ItemStatus {
    fn from(t: ItemTarget) -> ItemStatus {
        match t {
            ItemTarget::Todo => ItemStatus::Todo,
            ItemTarget::Doing => ItemStatus::Doing,
            ItemTarget::Review => ItemStatus::Review,
            ItemTarget::Cancelled => ItemStatus::Cancelled,
        }
    }
}

/// Where a Việc came from in a tracker: a word, a key and a link with no userinfo, query or fragment.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemSource {
    pub tracker: String,
    pub key: String,
    #[serde(default)]
    pub url: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkItem {
    pub id: String,
    pub key: String,
    #[serde(rename = "type")]
    pub item_type: ItemType,
    pub parent: Option<String>,
    pub title: String,
    pub description: String,
    pub criteria: String,
    pub status: ItemStatus,
    pub rev: u32,
    pub priority: u8,
    pub labels: Vec<String>,
    pub assignee: Option<String>,
    pub source: Option<ItemSource>,
    pub blocked: bool,
    pub blocked_reason: Option<String>,
    /// The main worktree's path.
    pub repo: Option<String>,
    /// Computed on read from `repo`, never stored, and no right comes from it.
    pub repo_id: Option<String>,
    /// `desktop` or `phone:<device id>`.
    pub decided_by: String,
    /// The fingerprint of the key that proved the connection, or the device id.
    pub decider_id: String,
    pub decided_at: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemGet {
    pub id: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemCreate {
    pub title: String,
    #[serde(rename = "type")]
    pub item_type: ItemType,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub criteria: String,
    /// Absent: Chờ xếp. Only Chờ xếp and Chưa giao may be asked for.
    #[serde(default)]
    pub status: Option<ItemStatus>,
    #[serde(default)]
    pub parent: Option<String>,
    #[serde(default)]
    pub priority: Option<u8>,
    #[serde(default)]
    pub labels: Vec<String>,
    #[serde(default)]
    pub assignee: Option<String>,
    #[serde(default)]
    pub source: Option<ItemSource>,
    #[serde(default)]
    pub repo: Option<String>,
}

/// Each field is changed when given; `clear` names the fields to empty (`parent`, `assignee`, `source`, `repo`). Never the status.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemEdit {
    pub id: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(rename = "type", default)]
    pub item_type: Option<ItemType>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub criteria: Option<String>,
    #[serde(default)]
    pub parent: Option<String>,
    #[serde(default)]
    pub priority: Option<u8>,
    #[serde(default)]
    pub labels: Option<Vec<String>>,
    #[serde(default)]
    pub assignee: Option<String>,
    #[serde(default)]
    pub source: Option<ItemSource>,
    #[serde(default)]
    pub repo: Option<String>,
    #[serde(default)]
    pub clear: Vec<String>,
}

/// A page, newest change first. `limit` is 50 when absent and at most 200; `before` is the id of the last Việc of the page before.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemList {
    #[serde(default)]
    pub status: Option<ItemStatus>,
    #[serde(default)]
    pub parent: Option<String>,
    #[serde(default)]
    pub limit: Option<u32>,
    #[serde(default)]
    pub before: Option<String>,
}

/// A move, made on what the Desktop saw: the move is refused when the stored status or revision is not these.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemMove {
    pub id: String,
    pub to: ItemTarget,
    pub shown_status: ItemStatus,
    pub shown_rev: u32,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemClose {
    pub id: String,
    pub shown_status: ItemStatus,
    pub shown_rev: u32,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemBlock {
    pub id: String,
    pub blocked: bool,
    #[serde(default)]
    pub reason: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemLink {
    pub item: String,
    pub task: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemUnlink {
    pub task: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemOk {
    pub item: WorkItem,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemListOk {
    pub items: Vec<WorkItem>,
    /// Set when the page was cut to fit one answer: ask the next page `before` this id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}
