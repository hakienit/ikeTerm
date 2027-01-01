//! The Việc on the host (IKE-305, docs/v1-work-item-spec.md section 8.3 and 8.7): a piece of work with a status of its own, which Lượt giao
//! may be linked to. These types appear only in the new `item.*` commands and their answers, which only a client with the cap
//! `work_items` sends. Every args type refuses a field it does not know, so a guard field of a newer Desktop is never silently dropped.
use super::team::{agent_id, hidden, MemberState};
use super::task::{text_enum, ExecutionDesired, ExecutionObserved, GateKind, GateState, PlanState, RunMode, RunOutcome, RunPhase, RunState, StepState, TaskDesired, TaskObserved};
use super::workflow_use::is_false;
use serde::{Deserialize, Deserializer, Serialize};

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

text_enum!(
    /// What a Việc's typed assignee names (V2-5): an agent (a Role id), an Đội or a use of a workflow. A person is the old text, not a kind, and a
    /// department is never an assignee, so any other word does not decode.
    AssigneeKind { Agent = "agent", Team = "team", Use = "use" }
);

/// The longest text a Việc's assignee holds, in characters (the old text and the name the host derives from a typed target).
pub const ASSIGNEE_MAX: usize = 80;

/// The old assignee text the host derives from a target's name (V2-5, D61): trimmed, cut to the first `ASSIGNEE_MAX` characters (never bytes), trimmed
/// again, so it equals its own trim. `None` for a name that cannot be read: empty once trimmed, or holding a control or hidden format character.
pub fn assignee_text(name: &str) -> Option<String> {
    let cut: String = name.trim().chars().take(ASSIGNEE_MAX).collect();
    let text = cut.trim_end();
    (!text.is_empty() && !text.chars().any(|c| c.is_control() || hidden(c))).then(|| text.to_string())
}

/// The typed assignee a client asks for. The id is a plain id of at most 64 bytes (`shape`); the host never takes a name, a state or a decider from it.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssigneeRef {
    pub kind: AssigneeKind,
    pub id: String,
}

impl AssigneeRef {
    /// The raw shape, checked before any read: 1 to 64 bytes of ASCII letters, digits, `-` and `_`.
    pub fn shape(&self) -> bool {
        agent_id(&self.id)
    }
}

/// The typed assignee as an answer: what the host finds now, computed on each read and stored nowhere. A pair that reads holds `kind` and `id`; one that
/// does not read holds `unreadable` only; a pair that reads whose use row does not parse holds `kind`, `id` and `unreadable`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct AssigneeNow {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<AssigneeKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// An agent only: the state word of V2-3's list. Absent when `missing`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state: Option<MemberState>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub missing: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub workflow_missing: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub unreadable: bool,
}

impl AssigneeNow {
    fn named(kind: AssigneeKind, id: &str) -> AssigneeNow {
        AssigneeNow { kind: Some(kind), id: Some(id.to_string()), ..Default::default() }
    }

    /// An agent: `None` is a record with no row (`missing`); a word is the state of the record now, and a word that is not one of the states reads as
    /// `unreadable`.
    pub fn agent(id: &str, word: Option<&str>) -> AssigneeNow {
        let mut n = AssigneeNow::named(AssigneeKind::Agent, id);
        match word {
            None => n.missing = true,
            Some(w) => n.state = Some(MemberState::parse(w).unwrap_or(MemberState::Unreadable)),
        }
        n
    }

    pub fn team(id: &str, exists: bool) -> AssigneeNow {
        AssigneeNow { missing: !exists, ..AssigneeNow::named(AssigneeKind::Team, id) }
    }

    pub fn of_use(id: &str, exists: bool, workflow_missing: bool) -> AssigneeNow {
        AssigneeNow { missing: !exists, workflow_missing: exists && workflow_missing, ..AssigneeNow::named(AssigneeKind::Use, id) }
    }

    pub fn unreadable() -> AssigneeNow {
        AssigneeNow { unreadable: true, ..Default::default() }
    }
}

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
    /// The typed assignee (V2-5) with what the host finds now; absent when the Việc has none, so the answer of a Việc with a name is as it was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assignee_target: Option<AssigneeNow>,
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
    /// A typed assignee (V2-5), under the cap `item_assignee`. Skipped when absent, so a request without one is byte-equal to what an older host reads.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assignee_target: Option<AssigneeRef>,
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
    /// A typed assignee (V2-5); skipped when absent, as on `ItemCreate`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assignee_target: Option<AssigneeRef>,
    /// The edit is a press on a card of the bot (IKE-521), under the cap `bot.cards`: only `assigneeTarget` beside `id`, and it is written
    /// only over the Việc as `shown`. Skipped when absent, and `null` is refused: it must not be read as an edit without a card.
    #[serde(default, deserialize_with = "card_there", skip_serializing_if = "Option::is_none")]
    pub card: Option<EditCard>,
}

fn card_there<'de, D: Deserializer<'de>>(d: D) -> Result<Option<EditCard>, D::Error> {
    EditCard::deserialize(d).map(Some)
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EditCard {
    pub shown: ItemShown,
}

/// The Việc as the page read it when it made the card. Every field is there and `null` is a value: each is compared with the stored
/// column, `assigneeKind` and `assigneeId` with the raw pair.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemShown {
    pub status: String,
    pub rev: u32,
    pub title: String,
    #[serde(deserialize_with = "Option::deserialize")]
    pub assignee: Option<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub assignee_kind: Option<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub assignee_id: Option<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub repo: Option<String>,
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
    /// What the owner saw unmet and closes anyway ("Đóng dù chưa đạt"). It counts only from the Desktop, and the host only compares it
    /// with what is unmet now: what is written comes from the host's own answer. Sent only to a host with `item.close_unmet`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unmet: Option<Vec<super::CheckUnmet>>,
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

// ---- the read model of a Việc (IKE-308, docs/v1-3-read-model-spec.md 9.3): three Desktop-only reads under the cap `item.view`. Every type is an
// allow-list: none holds a prompt, a grant, a result, a session, an environment value, a step prompt, a push title or body, a commit or a path.

text_enum!(
    /// Why a Việc needs the owner now (computed on read, never stored): a pending gate, a Plan awaiting approval, a failed newest Lượt giao, a
    /// lần chạy waiting for a person.
    ItemNeed { GatePending = "gate_pending", PlanProposed = "plan_proposed", Failed = "failed", Waiting = "waiting" }
);

/// A page of the lines of the event log whose `corr` is the Việc id, newest first. `limit` is 50 when absent, 1 to 200; `before` is the `seq`
/// of the oldest line of the page before.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemEvents {
    pub item: String,
    #[serde(default)]
    pub limit: Option<u32>,
    #[serde(default)]
    pub before: Option<u64>,
}

/// What a Việc cost, as the sum of its cost records and the lần chạy still going. `pruned`: recorded lần chạy no longer in the chain.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ItemCost {
    pub usd: f64,
    pub runs: u32,
    pub costed: u32,
    pub pruned: u32,
    /// The part of `usd` that belongs to `pruned`; set in the detail only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pruned_usd: Option<f64>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemRunBrief {
    pub id: String,
    pub attempt: u32,
    pub observed: ExecutionObserved,
    pub outcome: Option<RunOutcome>,
    pub run_phase: Option<RunPhase>,
    pub failure: Option<String>,
    pub started_at: String,
    pub ended_at: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemWfBrief {
    pub id: String,
    pub state: RunState,
}

/// The newest linked root Lượt giao of a Việc: its effective state, its newest lần chạy and, when it roots a lần chạy quy trình, that run.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemNewest {
    pub task: String,
    pub state: TaskObserved,
    pub created_at: String,
    pub execution: Option<ItemRunBrief>,
    pub run: Option<ItemWfBrief>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemCard {
    pub item: WorkItem,
    pub newest: Option<ItemNewest>,
    pub linked: u32,
    pub needs_you: bool,
    pub why: Vec<ItemNeed>,
    pub cost: ItemCost,
    pub pr: Option<String>,
    /// The reason word of the latest refused column-rule trigger of this Việc, while the Việc is still at the revision of that move (V1-8, Q31).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rule_refused: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemBoardOk {
    pub cards: Vec<ItemCard>,
    /// Set when the page was cut to fit one answer: ask the next page `before` this id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChainTask {
    pub id: String,
    pub title: String,
    pub desired: TaskDesired,
    pub state: TaskObserved,
    pub created_at: String,
    pub updated_at: String,
}

/// A lần chạy of the chain. `cost_usd` is what this Việc counts for it: the amount in its cost record once ended, its cost so far while it goes.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChainRun {
    pub id: String,
    pub task: String,
    pub attempt: u32,
    pub desired: ExecutionDesired,
    pub observed: ExecutionObserved,
    pub outcome: Option<RunOutcome>,
    pub run_phase: Option<RunPhase>,
    pub mode: RunMode,
    pub runtime: String,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub exit_code: Option<i32>,
    pub cost_usd: Option<f64>,
    pub turns: Option<u32>,
    pub failure: Option<String>,
    pub limit_kind: Option<String>,
    pub limit_resets_at: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChainStep {
    pub key: String,
    pub title: String,
    pub state: StepState,
    pub gate: bool,
    pub task: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChainPlan {
    pub id: String,
    pub task: String,
    pub state: PlanState,
    pub created_at: String,
    pub steps: Vec<ChainStep>,
    pub steps_cut: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChainPush {
    pub branch: String,
    pub url: Option<String>,
    pub pushing: bool,
    pub blocked: Option<String>,
    pub error: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChainGate {
    pub id: String,
    pub task: String,
    pub kind: GateKind,
    pub state: GateState,
    pub execution: Option<String>,
    pub created_at: String,
    pub decided_at: Option<String>,
    pub decided_by: Option<String>,
    pub run: Option<String>,
    pub stage: Option<String>,
    pub label: Option<String>,
    pub push: Option<ChainPush>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChainStage {
    pub id: String,
    pub state: StepState,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChainWfRun {
    pub id: String,
    pub name: String,
    pub state: RunState,
    pub task: String,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub stages: Vec<ChainStage>,
}

/// A pull request address of the chain. `task` none: the address kept on the Việc from a Lượt giao that was deleted with its run.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemPr {
    pub task: Option<String>,
    pub url: String,
    pub at: Option<String>,
}

/// The detail of one Việc. `card.item` is the Việc as `item.get` gives it (description and criteria included); `card.cost.pruned_usd` is set.
/// `cut` names the lists that a cap or the frame cut (`tasks`, `runs`, `plans`, `gates`, `wfruns`, `prs`). `diff_task` is the Lượt giao whose
/// folder the Desktop passes to `review.read` and `review.diff`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemDetailOk {
    pub card: ItemCard,
    pub tasks: Vec<ChainTask>,
    pub runs: Vec<ChainRun>,
    pub plans: Vec<ChainPlan>,
    pub gates: Vec<ChainGate>,
    pub wfruns: Vec<ChainWfRun>,
    pub prs: Vec<ItemPr>,
    pub diff_task: Option<String>,
    pub cut: Vec<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemEventsOk {
    pub events: Vec<serde_json::Value>,
    /// Set when more lines remain or the page was cut: ask the next page `before` this `seq`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<u64>,
}
