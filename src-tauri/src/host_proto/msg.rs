use serde::{Deserialize, Serialize};
use serde_json::Value;
use super::task::{Execution, Gate, GateState, NewTask, Placement, Plan, PlanState, RunMode, Task, TaskObserved};
use super::agent_def::{AgentDefMove, AgentDefSave};
use super::api::{ApiRequestApprove, ApiRequestList, ApiTokenCreate};
use super::audit::AuditList;
use super::bot::{BotFilter, BotRead};
use super::check::{CheckListArgs, CheckResultsArgs, CheckRunArgs, CheckSave, CheckUnmetArgs};
use super::column_rule::{ColumnRule, ColumnRuleApprove, ColumnRuleList};
use super::item::{ItemBlock, ItemClose, ItemCreate, ItemEdit, ItemEvents, ItemGet, ItemLink, ItemList, ItemMove, ItemUnlink};
use super::team::{DepartmentSave, RecordDelete, TeamSave};
use super::workflow_use::WorkflowUseSave;
use super::phone::{PhoneEnable, PhonePair, PhoneProfile, PhoneWebRevoke, PhoneWebSet};
use super::places::PlaceLimit;
use super::run_nodes::{RunNodeGet, RunPair};
use super::transcripts::{TranscriptGet, TranscriptKeep};
use super::workflow::{EvalStatsArgs, ExtInstall, HostLoadArgs, NoteAdd, NoteList, NoteUpdate, ExtPanelAsk, FrameworkImport, Role, WfRunList, WfRunStart, WfStageDone, Workflow, WorkflowBundle, WorkflowRun};
use std::collections::BTreeMap;

/// Protocol version. A change of meaning of a command or a removed field raises it; an added optional field does not.
pub const PROTO: u32 = 1;

/// One message on the wire: `{ "t": "req" | "res" | "evt", ... }`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(tag = "t")]
#[allow(clippy::large_enum_variant)] // a request that starts a run is the large one (see `Command`)
pub enum Frame {
    #[serde(rename = "req")]
    Req(Request),
    #[serde(rename = "res")]
    Res(Response),
    #[serde(rename = "evt")]
    Evt(Event),
}

/// A command with an `id` the client chooses; the host answers with a `Response` of the same `id`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Request {
    pub id: u64,
    #[serde(flatten)]
    pub cmd: Command,
}

/// `{ "cmd": "spawn", "args": { ... } }`. `args` is always present, `{}` when a command takes none.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(tag = "cmd", content = "args")]
// `execution.start` carries every option of a run: it is built once per run, so the size of the variant is not a cost worth a Box on every use.
#[allow(clippy::large_enum_variant)]
pub enum Command {
    #[serde(rename = "hello")]
    Hello(Hello),
    #[serde(rename = "spawn")]
    Spawn(Spawn),
    #[serde(rename = "write")]
    Write(Write),
    #[serde(rename = "resize")]
    Resize(Resize),
    #[serde(rename = "attach")]
    Attach(Attach),
    #[serde(rename = "detach")]
    Detach(SessionRef),
    /// A client attached with `window` has everything sent before mark `n` (IKE-419).
    #[serde(rename = "seen")]
    Seen(Seen),
    #[serde(rename = "kill")]
    Kill(SessionRef),
    #[serde(rename = "list")]
    List(Empty),
    #[serde(rename = "events.tail")]
    EventsTail(EventsTail),
    #[serde(rename = "events.page")]
    EventsPage(EventsPage),
    #[serde(rename = "shutdown")]
    Shutdown(Shutdown),
    // Tasks and Executions (docs/p1-agent-ops-spec.md section 6). A host offers them when `hello` lists the cap "tasks".
    #[serde(rename = "task.create")]
    TaskCreate(NewTask),
    #[serde(rename = "task.get")]
    TaskGet(IdRef),
    #[serde(rename = "task.list")]
    TaskList(TaskList),
    #[serde(rename = "task.cancel")]
    TaskCancel(IdRef),
    #[serde(rename = "task.watch")]
    TaskWatch(Empty),
    #[serde(rename = "execution.start")]
    ExecutionStart(ExecutionStart),
    #[serde(rename = "execution.cancel")]
    ExecutionCancel(IdRef),
    /// A hook of a runtime running in a terminal tells the host what the runtime is doing (Phase 2, W4). Sent by `iketerm --adapter-hook`.
    #[serde(rename = "runtime.event")]
    RuntimeEvent(RuntimeEventArgs),
    /// Gates (Phase 3). A host offers them when `hello` lists the cap "delegation".
    #[serde(rename = "gate.list")]
    GateList(GateList),
    /// Only a client that said `desktop` in its `hello` is heard.
    #[serde(rename = "gate.decide")]
    GateDecide(GateDecide),
    /// A push gate's title, body and new branch name, changed while it is pending (IKE-273). The Desktop only.
    #[serde(rename = "gate.push_edit")]
    GatePushEdit(GatePushEdit),
    /// A push gate's push again (approved, failed), or its content read again (pending): answered at once. The Desktop only.
    #[serde(rename = "gate.push_retry")]
    GatePushRetry(IdRef),
    /// Plans (Phase 3), under the cap "delegation". `plan.propose` runs an agent for the Task and answers with its Execution; the Plan
    /// is there when that Execution has succeeded.
    #[serde(rename = "plan.propose")]
    PlanPropose(PlanPropose),
    #[serde(rename = "plan.get")]
    PlanGet(IdRef),
    #[serde(rename = "plan.list")]
    PlanList(PlanList),
    /// Approve or reject a proposed Plan. Only a client that said `desktop` in its `hello` is heard. Approving starts the Plan.
    #[serde(rename = "plan.decide")]
    PlanDecide(PlanDecide),
    /// Stops a Plan: its steps that have not started will not, and the runs of those that are going are cancelled.
    #[serde(rename = "plan.cancel")]
    PlanCancel(IdRef),
    /// Roles and workflows (Phase 4, W1), under the cap "workflows". `save` makes or replaces by `id`.
    #[serde(rename = "role.save")]
    RoleSave(Role),
    #[serde(rename = "role.list")]
    RoleList(Empty),
    /// Refused while a workflow uses the role.
    #[serde(rename = "role.delete")]
    RoleDelete(IdRef),
    #[serde(rename = "workflow.save")]
    WorkflowSave(Workflow),
    #[serde(rename = "workflow.get")]
    WorkflowGet(IdRef),
    #[serde(rename = "workflow.list")]
    WorkflowList(Empty),
    #[serde(rename = "workflow.delete")]
    WorkflowDelete(IdRef),
    #[serde(rename = "graph.list")]
    GraphList(Empty),
    /// The stage form of a graph, with its conditions.
    #[serde(rename = "graph.get")]
    GraphGet(IdRef),
    /// A workflow and the roles it uses, as JSON of the schema version 2.
    #[serde(rename = "workflow.export")]
    WorkflowExport(IdRef),
    /// Makes a new workflow (and the roles it needs that the host lacks) from a bundle; nothing is overwritten.
    #[serde(rename = "workflow.import")]
    WorkflowImport(WorkflowBundle),
    /// Extensions (Phase 6, G1), under cap "workflows", Desktop only for install and remove.
    #[serde(rename = "extension.install")]
    ExtensionInstall(ExtInstall),
    #[serde(rename = "extension.list")]
    ExtensionList(Empty),
    /// Takes away the extension's workflows and the roles it added; runs already made stay.
    #[serde(rename = "extension.remove")]
    ExtensionRemove(IdRef),
    /// What one of an extension's panels shows now, from its module (G4); with `action`, after a button of it was pressed. Desktop only.
    #[serde(rename = "extension.panel")]
    ExtensionPanel(ExtPanelAsk),
    /// The Desktop's Framework, once: refused when the host has a workflow already.
    #[serde(rename = "framework.import")]
    FrameworkImport(FrameworkImport),
    /// Runs of a workflow (Phase 4, W2), under the cap "workflows". Only a client that said `desktop` in its `hello` may start one.
    #[serde(rename = "wfrun.start")]
    WfRunStart(WfRunStart),
    #[serde(rename = "wfrun.get")]
    WfRunGet(IdRef),
    /// A run as the nodes of its graph (docs/v5-run-canvas-spec.md 14.2): no text of a task or of an answer. The Desktop's.
    #[serde(rename = "wfrun.nodes")]
    WfRunNodes(IdRef),
    /// The input, output, failure and note of one node, each through the filter of the run record. The Desktop's.
    #[serde(rename = "wfrun.node_text")]
    WfRunNodeText(RunNodeGet),
    /// Two runs of one workflow (15.1): whether they were built from the same, and the findings of each as numbers. The Desktop's.
    #[serde(rename = "wfrun.compare")]
    WfRunCompare(RunPair),
    #[serde(rename = "wfrun.list")]
    WfRunList(WfRunList),
    /// Stops a run: the steps that have not started will not, and the runs that are going are cancelled.
    #[serde(rename = "wfrun.cancel")]
    WfRunCancel(IdRef),
    /// A run that failed or was cancelled goes on from the steps that did not succeed (IKE-233). The Desktop only, under the cap
    /// `wfrun.resume`.
    #[serde(rename = "wfrun.resume")]
    WfRunResume(IdRef),
    /// Figures of the headless runs of the last days, by workflow, role or model (IKE-241). Desktop only, under cap `eval.stats`.
    #[serde(rename = "eval.stats")]
    EvalStats(EvalStatsArgs),
    /// Notes kept for repos (IKE-242), Desktop only, under cap `notes`: every headless run in the repo reads its notes.
    #[serde(rename = "note.list")]
    NoteList(NoteList),
    #[serde(rename = "note.add")]
    NoteAdd(NoteAdd),
    #[serde(rename = "note.update")]
    NoteUpdate(NoteUpdate),
    #[serde(rename = "note.delete")]
    NoteDelete(IdRef),
    /// How busy the host is, and whether a folder is there (IKE-243). Desktop only, under cap `host.load`.
    #[serde(rename = "host.load")]
    HostLoad(HostLoadArgs),
    /// The language the host's texts are in from now on, from a proven Desktop only, under cap `language`. Answer: nothing.
    #[serde(rename = "language.set")]
    LanguageSet(LanguageSet),
    /// Deletes a run that has ended, with its Tasks, Executions and gates. The Desktop only.
    WfRunDelete(IdRef),
    /// The user says a manual stage is done or failed (a client that said `desktop` only).
    #[serde(rename = "wfrun.stage_done")]
    WfRunStageDone(WfStageDone),
    /// The local HTTP API (Phase 7), under the cap "api", the Desktop only: its tokens, and the requests that wait for the user.
    #[serde(rename = "api.token_create")]
    ApiTokenCreate(ApiTokenCreate),
    #[serde(rename = "api.token_list")]
    ApiTokenList(Empty),
    /// The token stops working, and its pending requests are rejected.
    #[serde(rename = "api.token_revoke")]
    ApiTokenRevoke(IdRef),
    /// The phone bot, under the cap "phone", the Desktop only.
    #[serde(rename = "phone.status")]
    PhoneStatus(Empty),
    #[serde(rename = "phone.pair")]
    PhonePair(PhonePair),
    #[serde(rename = "phone.enable")]
    PhoneEnable(PhoneEnable),
    /// What the phone may ask for and how a run it approves starts (cap "phone.approve").
    #[serde(rename = "phone.profile_get")]
    PhoneProfileGet(Empty),
    #[serde(rename = "phone.profile_set")]
    PhoneProfileSet(PhoneProfile),
    /// The paired account is forgotten and the bot stops.
    #[serde(rename = "phone.revoke")]
    PhoneRevoke(Empty),
    /// The phone page, under the cap "phone.web", the Desktop only.
    #[serde(rename = "phone_web.status")]
    PhoneWebStatus(Empty),
    #[serde(rename = "phone_web.enable")]
    PhoneWebEnable(PhoneEnable),
    /// A new pairing code; the one before it stops working.
    #[serde(rename = "phone_web.pair")]
    PhoneWebPair(Empty),
    #[serde(rename = "phone_web.set")]
    PhoneWebSet(PhoneWebSet),
    /// One phone's token stops working, and what it asked that still waits is rejected.
    #[serde(rename = "phone_web.revoke")]
    PhoneWebRevoke(PhoneWebRevoke),
    /// Phones may approve again after five wrong PINs.
    #[serde(rename = "phone_web.unlock")]
    PhoneWebUnlock(Empty),
    #[serde(rename = "api.request_list")]
    ApiRequestList(ApiRequestList),
    /// One request whole: a list cuts its texts.
    #[serde(rename = "api.request_get")]
    ApiRequestGet(IdRef),
    #[serde(rename = "api.request_approve")]
    ApiRequestApprove(ApiRequestApprove),
    #[serde(rename = "api.request_reject")]
    ApiRequestReject(IdRef),
    // Monitors of the host (IKE-209), from a proven Desktop only: each is a command the host runs on a schedule.
    #[serde(rename = "monitor.list")]
    MonitorList(Empty),
    #[serde(rename = "monitor.save")]
    MonitorSave(HostMonitor),
    #[serde(rename = "monitor.delete")]
    MonitorDelete(IdRef),
    #[serde(rename = "monitor.run")]
    MonitorRun(IdRef),
    #[serde(rename = "monitor.secret_set")]
    MonitorSecretSet(MonitorSecret),
    #[serde(rename = "monitor.rule_approve")]
    MonitorRuleApprove(MonitorApprove),
    #[serde(rename = "monitor.test")]
    MonitorTest(HostMonitor),
    #[serde(rename = "monitor.webhook_secret")]
    MonitorWebhookSecret(MonitorWebhookSecret),
    // A task folder's pull request (IKE-199), from a proven Desktop only: what it would hold, one file's diff.
    #[serde(rename = "review.read")]
    ReviewRead(ReviewRead),
    #[serde(rename = "review.diff")]
    ReviewDiff(ReviewDiff),
    #[serde(rename = "review.pr_create")]
    ReviewPrCreate(ReviewPrCreate),
    /// How the host fences the runs it starts (cap "sandbox"), the Desktop only.
    #[serde(rename = "sandbox.get")]
    SandboxGet(Empty),
    #[serde(rename = "sandbox.set")]
    SandboxSet(SandboxSet),
    /// Whether the host starts nothing by itself (V1-7, cap "automatic.stop"): any connection that passed `hello` may read it.
    #[serde(rename = "automatic.get")]
    AutomaticGet(Empty),
    /// Stops every start the host makes without the owner and ends the runs those starts made (V1-7): the one write a connection that showed
    /// only the host token may send.
    #[serde(rename = "automatic.stop")]
    AutomaticStop(Empty),
    /// Lifts the stop (V1-7), from a proven Desktop only.
    #[serde(rename = "automatic.rearm")]
    AutomaticRearm(Empty),
    /// Column rules (V1-8, cap "column_rules"), the Desktop only: a rule that starts a run when the Desktop moves a Việc into a status of a repo.
    /// A save is the owner's; the approval carries the hash the owner saw; turning off takes the approval back.
    #[serde(rename = "column_rule.list")]
    ColumnRuleList(ColumnRuleList),
    #[serde(rename = "column_rule.save")]
    ColumnRuleSave(ColumnRule),
    #[serde(rename = "column_rule.approve")]
    ColumnRuleApprove(ColumnRuleApprove),
    #[serde(rename = "column_rule.disable")]
    ColumnRuleDisable(IdRef),
    #[serde(rename = "column_rule.delete")]
    ColumnRuleDelete(IdRef),
    /// Check lists (V4-1, cap "checks"), the Desktop only, the read too: the commands the owner approves for a repo. `check.save` saves and
    /// approves in one act; with no check and no preparing command it removes the list.
    #[serde(rename = "check.list")]
    CheckList(CheckListArgs),
    #[serde(rename = "check.save")]
    CheckSave(CheckSave),
    /// Running checks (V4-2, cap "checks.run"), proven Desktop only.
    #[serde(rename = "check.run")]
    CheckRun(CheckRunArgs),
    #[serde(rename = "check.stop")]
    CheckStop(IdRef),
    #[serde(rename = "check.results")]
    CheckResults(CheckResultsArgs),
    /// "Lưu lên host" (13.6). Cap "workflow.put".
    #[serde(rename = "workflow.put")]
    WorkflowPut(super::workflow::WorkflowPut),
    /// One run by its id, for a stage's check (13.5). Cap "checks.run".
    #[serde(rename = "check.get")]
    CheckGet(IdRef),
    /// What "Xong" would ask about for a Việc (14.2). Cap "item.close_unmet".
    #[serde(rename = "check.unmet")]
    CheckUnmet(CheckUnmetArgs),
    /// Agent definitions (V2-1, cap "agent_defs"), Desktop only: the record beside a Role. `save` with version 0 makes a draft, any other number
    /// is the version the client saw; `move` names available, paused or terminated. Nothing in the Desktop sends them yet.
    #[serde(rename = "agent_def.list")]
    AgentDefList(Empty),
    /// What each agent definition runs now and how its last lần chạy ended (V3-2, cap "agent_activity"), Desktop only. It reads and writes nothing.
    #[serde(rename = "agent.activity")]
    AgentActivity(Empty),
    /// The record of a run (V3-6, only to a host that lists `transcripts`): a page of it, and the switch that keeps records.
    #[serde(rename = "transcript.get")]
    TranscriptGet(TranscriptGet),
    #[serde(rename = "transcript.keep")]
    TranscriptKeep(TranscriptKeep),
    /// The limit of headless runs on this host and what waits for a place (V3-4, cap "places"), both Desktop only.
    #[serde(rename = "place.list")]
    PlaceList(Empty),
    #[serde(rename = "place.limit")]
    PlaceLimit(PlaceLimit),
    #[serde(rename = "place.cancel")]
    PlaceCancel(IdRef),
    #[serde(rename = "agent_def.save")]
    AgentDefSave(AgentDefSave),
    #[serde(rename = "agent_def.move")]
    AgentDefMove(AgentDefMove),
    /// Đội and departments (V2-3, cap "teams"), Desktop only: records of agent definition ids. `save` with version 0 and no id creates; any other
    /// save names the id and the version the client saw. They start nothing and hold no limit.
    #[serde(rename = "team.list")]
    TeamList(Empty),
    #[serde(rename = "team.save")]
    TeamSave(TeamSave),
    #[serde(rename = "team.delete")]
    TeamDelete(RecordDelete),
    #[serde(rename = "department.list")]
    DepartmentList(Empty),
    #[serde(rename = "department.save")]
    DepartmentSave(DepartmentSave),
    #[serde(rename = "department.delete")]
    DepartmentDelete(RecordDelete),
    /// The workflow use of a department (V2-4, cap "workflow_uses"), Desktop only: a record that links a department (and an Đội) to an ikeTerm workflow
    /// with the folders the owner approved, or to a repo's own workflow as a label. `save` with version 0 and no id creates; any other save names the id
    /// and the version the client saw. They start nothing: a run from a use is `wfrun.start` with `workflowUse`.
    #[serde(rename = "workflow_use.list")]
    WorkflowUseList(Empty),
    #[serde(rename = "workflow_use.save")]
    WorkflowUseSave(WorkflowUseSave),
    #[serde(rename = "workflow_use.delete")]
    WorkflowUseDelete(RecordDelete),
    /// Where this host keeps its tokens, and the two things the owner may do about it (cap "secrets", IKE-276), the Desktop only.
    #[serde(rename = "secrets.store")]
    SecretStore(SecretStoreArgs),
    /// The Desktop signs the nonce of `HelloOk` (cap "desktop.proof"). Once per connection.
    #[serde(rename = "desktop.prove")]
    DesktopProve(DesktopProve),
    /// The Desktops this host knows, accepted or waiting; from a proven Desktop only.
    #[serde(rename = "desktop.keys")]
    DesktopKeys(Empty),
    #[serde(rename = "desktop.key_accept")]
    DesktopKeyAccept(DesktopKeyRef),
    #[serde(rename = "desktop.key_remove")]
    DesktopKeyRemove(DesktopKeyRef),
    // The Việc (IKE-305, cap "work_items"), the Desktop only: a piece of work that Lượt giao may be linked to.
    #[serde(rename = "item.create")]
    ItemCreate(ItemCreate),
    #[serde(rename = "item.get")]
    ItemGet(ItemGet),
    #[serde(rename = "item.list")]
    ItemList(ItemList),
    #[serde(rename = "item.edit")]
    ItemEdit(ItemEdit),
    /// Every move but the close: the target has no `done`.
    #[serde(rename = "item.move")]
    ItemMove(ItemMove),
    /// The one command that may write Xong.
    #[serde(rename = "item.close")]
    ItemClose(ItemClose),
    #[serde(rename = "item.block")]
    ItemBlock(ItemBlock),
    #[serde(rename = "item.link")]
    ItemLink(ItemLink),
    #[serde(rename = "item.unlink")]
    ItemUnlink(ItemUnlink),
    // The read model of a Việc (IKE-308, cap "item.view"), the Desktop only: a page of cards, one detail, and the events of one Việc.
    #[serde(rename = "item.board")]
    ItemBoard(ItemList),
    #[serde(rename = "item.detail")]
    ItemDetail(ItemGet),
    #[serde(rename = "item.events")]
    ItemEvents(ItemEvents),
    // The audit record (IKE-306, cap "audit"), the Desktop only: a page of decisions, and a check that the chain holds.
    #[serde(rename = "audit.list")]
    AuditList(AuditList),
    #[serde(rename = "audit.verify")]
    AuditVerify(Empty),
    // The bot of the app (IKE-514, cap "bot.read"), the Desktop only.
    #[serde(rename = "bot.read")]
    BotRead(BotRead),
    #[serde(rename = "bot.filter")]
    BotFilter(BotFilter),
    // the press on a card of the bot that stops one thing (IKE-524, cap "bot.cancel"), the Desktop's only
    #[serde(rename = "bot.cancel")]
    BotCancel(BotCancel),
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopProve {
    pub public_key: String,
    pub signature: String,
    /// What the user sees this Desktop as in the list: the machine's name, and "dev" for a debug build.
    pub label: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopProveOk {
    /// False: the key waits for a proven Desktop to accept it, and this connection is not the Desktop meanwhile.
    pub accepted: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopKeyInfo {
    pub public_key: String,
    pub label: String,
    pub accepted: bool,
    pub added_at: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopKeysOk {
    pub keys: Vec<DesktopKeyInfo>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopKeyRef {
    pub public_key: String,
}

/// What the user chose for the fence of the runs (IKE-202): also the host's `sandbox.json`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SandboxSet {
    /// The host adds no sandbox: an agent can then do what the user can, approve its own gates included.
    pub off: bool,
    /// Where Bash may reach; empty: nowhere.
    pub domains: Vec<String>,
    /// The host starts no run it cannot fence (IKE-227): with the sandbox off, on Windows, on Linux without bubblewrap or socat.
    #[serde(default)]
    pub only_fenced: bool,
    /// Where the host cannot fence a run (no sandbox on this machine, or the sandbox is off), it still starts work the Desktop did not
    /// ask for by hand (a rule, the phone, Discord, a plan, the bot's own ask) (IKE-271). Off: the host refuses it.
    #[serde(default)]
    pub allow_unfenced: bool,
    /// Names of host environment variables, beside the built-in list, that a run is given (IKE-272). Never a name that looks like a secret.
    /// None in a request keeps the saved list (an older Desktop does not send it); what is read back is always `Some`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub env_extra: Option<Vec<String>>,
    /// Folders, beside the built-in list, that a fenced run's Bash may read (IKE-274): absolute or relative to home. None in a request keeps
    /// the saved list (an older Desktop does not send it); what is read back is always `Some`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub read_extra: Option<Vec<String>>,
}

/// `secrets.store` (IKE-276).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct SecretStoreArgs {
    /// Ask the key store again after it was unavailable, and move what is left in `secrets.json`.
    #[serde(default)]
    pub retry: bool,
    /// Turn the per-host "keep tokens in a file" switch on or off. None keeps it. On is refused where the key store works.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub in_file: Option<bool>,
}

/// Where a host keeps its tokens. Never a name or a value.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SecretStoreState {
    /// `keychain` | `credman` | `file` | `unavailable` | `absent`.
    pub kind: String,
    /// `locked` (unavailable, a 5 s timeout included); `linux` | `switch` | `legacy` | `unreadable` (file).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// The per-host switch.
    pub in_file: bool,
    /// Tokens still in `secrets.json`, waiting to move.
    pub pending: u32,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SandboxState {
    #[serde(flatten)]
    pub set: SandboxSet,
    /// The list a new host starts with.
    pub defaults: Vec<String>,
    /// Why this machine cannot fence a run: `windows`, `bubblewrap`, `socat` (Linux, not installed or not working), `userns` (Linux, the
    /// nested user namespace of the seccomp filter is refused), `os`. None: it can.
    pub missing: Option<String>,
    /// Names taken out of a saved list the first time it is read after IKE-273 (`github.com`, `api.github.com`): the user may add them
    /// back. Empty once the list is saved again.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dropped: Vec<String>,
    /// The built-in read list of this host's OS, relative to home (IKE-274). Empty on a host before IKE-274 and on Windows.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub read_builtin: Vec<String>,
    /// What of `readExtra` in the saved file was ignored (wrong type, refused): the text, or `(not text)`. Empty once saved again.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub read_dropped: Vec<String>,
    /// Account settings files that widen the fence, as `<file>: <key>`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub widened_by: Vec<String>,
}

/// The cap a host lists in `hello` when it handles the Task commands.
pub const CAP_TASKS: &str = "tasks";
/// The cap of a host that runs Executions through runtime adapters (`execution.start` with a `runtime`), and lists them in `hello`.
pub const CAP_RUNTIME: &str = "runtime";
/// The cap of a host that holds Grants and Gates (Phase 3).
pub const CAP_DELEGATION: &str = "delegation";
/// The cap of a host that holds roles and workflows (Phase 4).
pub const CAP_WORKFLOWS: &str = "workflows";
/// The host knows `extension.install`, `extension.list` and `extension.remove` (Phase 6).
pub const CAP_EXTENSIONS: &str = "extensions";
/// `monitor.*` (IKE-209): the host runs monitors of its own, and proposes what they find into its queue.
pub const CAP_MONITORS: &str = "monitors";
/// `review.*` (IKE-199): the host reads what a task's folder would put in a pull request.
pub const CAP_REVIEW: &str = "review";
/// `monitor.webhook_secret` and a monitor's `webhook` (IKE-200): signed webhooks wake the host's monitors.
pub const CAP_WEBHOOK: &str = "webhook";
/// `api.request_*` on any host (IKE-207): the queue of proposals is no longer only the local API's.
pub const CAP_QUEUE: &str = "queue";
/// The host of this machine, which opens the local HTTP API and knows the `api.*` commands (Phase 7).
pub const CAP_API: &str = "api";
/// The phone bot (Phase 7, C1): advertised by the host of this machine, with the API.
pub const CAP_PHONE: &str = "phone";
/// The phone bot's profile (`phone.profile_*`, C2): a host that has `phone` and not this would end the link on those commands.
pub const CAP_PHONE_APPROVE: &str = "phone.approve";
/// The phone page (Phase 7, D1): `phone_web.*`, from the host of this machine.
pub const CAP_PHONE_WEB: &str = "phone.web";
/// `events.page` (IKE-197): the timeline, a page at a time, filtered on the host, with the cost of each day.
pub const CAP_EVENTS_PAGE: &str = "events.page";
/// `sandbox.*` (IKE-202). A host without it fences no run.
pub const CAP_SANDBOX: &str = "sandbox";
/// `secrets.store` (IKE-276): where the host keeps its tokens. A host without it is of a release that keeps them in a file.
pub const CAP_SECRETS: &str = "secrets";
/// `wfrun.resume` (IKE-233): a run that failed or was cancelled goes on from its failed step.
pub const CAP_WFRUN_RESUME: &str = "wfrun.resume";
/// `wfrun.nodes` and `wfrun.node_text` (V5-3): the run read as the nodes of its graph.
pub const CAP_WFRUN_NODES: &str = "wfrun.nodes";
/// `wfrun.compare` (V5-8): two runs of one workflow side by side.
pub const CAP_WFRUN_COMPARE: &str = "wfrun.compare";
/// `wfrun.item` (IKE-311): `wfrun.start` takes a Việc id, checks the Việc and links the run's root to it in the same command. A host without it
/// refuses a start that carries one (it does not know the field).
pub const CAP_WFRUN_ITEM: &str = "wfrun.item";
/// `eval.stats` (IKE-241): figures of the runs a host keeps.
pub const CAP_EVAL_STATS: &str = "eval.stats";
/// `note.*` (IKE-242): notes kept for repos, read by every headless run in the repo.
pub const CAP_NOTES: &str = "notes";
/// `host.load` (IKE-243): the headless runs going on a host, for the Desktop to pick the least busy one.
pub const CAP_HOST_LOAD: &str = "host.load";
/// `item.*` (IKE-305): the Việc on the host, from a proven Desktop only.
pub const CAP_WORK_ITEMS: &str = "work_items";
/// `audit.*` (IKE-306): the record of decisions on the host, read by a proven Desktop only.
pub const CAP_AUDIT: &str = "audit";
/// `item.board`, `item.detail` and `item.events` (IKE-308): the read model of a Việc, read by a proven Desktop only.
pub const CAP_ITEM_VIEW: &str = "item.view";
/// `automatic.*` (V1-7): the kill switch. Listed by every host that has it; a host without it cannot be stopped by a token.
pub const CAP_AUTOMATIC_STOP: &str = "automatic.stop";
/// `column_rule.*` (V1-8): rules that start a run when the Desktop moves a Việc into a status of a repo.
pub const CAP_COLUMN_RULES: &str = "column_rules";
/// `agent_def.*` (V2-1): agent definitions beside the Roles.
pub const CAP_AGENT_DEFS: &str = "agent_defs";
/// `monitor.rule_approve` carries `approvalHash` and the host checks it (V2-2): a Desktop sends the field only to a host that lists this.
pub const CAP_MONITOR_RULE_HASH: &str = "monitor_rule_hash";
/// `team.*` and `department.*` (V2-3): the Đội and the department records. Listed in `hello` only by a host that has the commands.
pub const CAP_TEAMS: &str = "teams";
/// `workflow_use.*` and the `workflowUse` argument of `wfrun.start` (V2-4): the workflow use of a department.
pub const CAP_WORKFLOW_USES: &str = "workflow_uses";
/// `assigneeTarget` of `item.create` and `item.edit` and of a Việc's answer (V2-5): the typed assignee. A host without it drops the link on the key.
pub const CAP_ITEM_ASSIGNEE: &str = "item_assignee";
/// `agent.activity` (V3-2): a host without it cannot say what its agents run.
pub const CAP_AGENT_ACTIVITY: &str = "agent_activity";
/// The host keeps a limit of headless runs (V3-4): `place.list`, `place.limit`.
pub const CAP_PLACES: &str = "places";
/// The record of a headless run's conversation (V3-6): `transcript.get` and `transcript.keep`.
pub const CAP_TRANSCRIPTS: &str = "transcripts";
/// The check lists of repos and their approval (V4-1): `check.list`, `check.save`. It does not promise that the host runs a check.
pub const CAP_CHECKS: &str = "checks";
/// Running them (V4-2): `check.run`, `check.stop` and `check.results`. `hello` lists it where the host runs checks: not on Linux under WSL, or on a processor with no filter.
pub const CAP_CHECKS_RUN: &str = "checks.run";
/// `workflow.put` (V4-5). Refuse a stage with checks until the engine runs them.
pub const CAP_WORKFLOW_PUT: &str = "workflow.put";
/// `graph.list` and `graph.get` are there, and `workflow.put` takes conditions (V5-6).
pub const CAP_GRAPHS: &str = "graphs";
/// `workflow.put` takes a retry policy on a step (V5-7). Listed only where the host can confirm that all a run of Claude started has ended.
pub const CAP_RETRIES: &str = "retries";
/// A workflow with stage checks is taken (V4-4). List it once the engine runs them.
pub const CAP_WORKFLOW_CHECKS: &str = "workflow.checks";
/// `check.unmet` and the refusal of "Xong".
pub const CAP_ITEM_CLOSE_UNMET: &str = "item.close_unmet";
/// `bot.read` and `bot.filter` (IKE-514). Without it the app gives its bot nothing of this host.
pub const CAP_BOT_READ: &str = "bot.read";
/// `card` on `item.edit` (IKE-521): the press on a card of the bot. A host without it drops the link on that field, so it is never sent one.
pub const CAP_BOT_CARDS: &str = "bot.cards";
/// `bot.cancel` (IKE-524). A host without it drops the link on that command, so it is never sent one.
pub const CAP_BOT_CANCEL: &str = "bot.cancel";
/// `language.set`. Listed by every host that has it, the last of its `hello`.
pub const CAP_LANGUAGE: &str = "language";
/// `desktop.*`: a `hello` that says `desktop` gets a nonce, and the connection is the Desktop once it proves it (IKE-203).
pub const CAP_DESKTOP_PROOF: &str = "desktop.proof";
/// `roles` (IKE-277): the host gives a connection one role from what its `hello` showed, and a hook of a run holds a credential of its own.
pub const CAP_ROLES: &str = "roles";
/// The `client` of a `hello` whose `token` is the credential of one interactive run (IKE-277).
pub const CLIENT_HOOK: &str = "hook";
/// What a connection that said `desktop` is called until it proves it: everything but what only the Desktop may do.
pub const CLIENT_UNPROVEN: &str = "desktop-unproven";
/// The `client` of a `hello` that may decide a Gate.
pub const CLIENT_DESKTOP: &str = "desktop";

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
pub struct Empty {}

/// `language.set`: `vi` or `en`. A String, so another word is `invalid_args` and not a frame that ends the connection.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct LanguageSet {
    pub lang: String,
}

/// Whether the host is stopped (V1-7, `automatic.get`), with what the owner is told about it.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AutomaticState {
    pub stopped: bool,
    /// When the first stop of this period was made (ISO time).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub since: Option<String>,
    /// `cli`, `phone` or `desktop`: never a device id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub channel: Option<String>,
    /// The runs the stops of this period ended.
    #[serde(default)]
    pub ended: u32,
    /// The runs they could not end.
    #[serde(default)]
    pub failed: u32,
    /// A sweep still ends runs (a counter in memory).
    #[serde(default)]
    pub sweeping: bool,
    /// Runs linked to a Việc that are not by hand and still going: paused at their stage boundary while stopped. Counted, not stored.
    #[serde(default)]
    pub paused_linked: u32,
    /// Whether the host fences its runs now.
    #[serde(default)]
    pub fenced: bool,
}

/// The answer of `automatic.stop`: the state, and how many runs this call's sweep is ending (the answer does not wait for them).
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AutomaticStopOk {
    pub state: AutomaticState,
    pub ending: u32,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Hello {
    pub proto: u32,
    pub token: String,
    /// `"desktop"` for now.
    pub client: String,
    pub version: String,
}

/// Everything the host needs to start a session. The Desktop builds it (account, Claude flags, working folder) as `pty_spawn` does
/// today. The host starts from its own environment, which may be older than the Desktop's, so what must differ is stated
/// explicitly: `env` is set, `envRemove` is removed.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Spawn {
    pub session: String,
    pub cols: u16,
    pub rows: u16,
    pub argv: Vec<String>,
    pub cwd: Option<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default)]
    pub env_remove: Vec<String>,
    /// Some: the session starts from an empty environment and gets the host's variables on the built-in list and these extra names, then
    /// `env` (IKE-272). None: the host's whole environment, as a terminal tab has it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allow_env: Option<Vec<String>>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Write {
    pub session: String,
    pub data: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Resize {
    pub session: String,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Attach {
    pub session: String,
    pub since_seq: u64,
    /// True (the default) when this client's terminal answers the questions programs ask it (where is the cursor...), as xterm.js does.
    /// While no attached client does, the host answers the one question ConPTY always asks; a client that only watches says false.
    #[serde(default = "yes")]
    pub answers_queries: bool,
    /// This client confirms the marks it is sent (`seen`): it is sent a limited amount it has not confirmed (IKE-419). A host that does
    /// not know the field sends everything.
    #[serde(default)]
    pub window: bool,
}

/// `seen`: the number of the mark that arrived; it confirms every mark before it too.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Seen {
    pub session: String,
    pub n: u64,
}

fn yes() -> bool {
    true
}

/// One fetch of a host monitor, built by the Desktop from the monitor's template: a command line, its stdin, and the name of the token the
/// host fills into that stdin (`{{secret}}`), from its own data folder.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct MonitorRequest {
    pub argv: Vec<String>,
    #[serde(default)]
    pub stdin: Option<String>,
    #[serde(default)]
    pub secret: Option<String>,
}

/// A monitor the host runs (IKE-209). `kind`, `tool`, `params` and `jiraHost` are those of `src/lib/monitor.ts`; `prompt` is its template
/// (`{{events}}`, `{{count}}`, `{{monitor}}`, `{{tool}}`, `{{project}}`). What it finds becomes a proposal to run `workflow` in `repo`.
/// `lastRun`, `lastError` and `createdAt` are the host's, and a save leaves them as they were.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct HostMonitor {
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub repo: String,
    pub on: bool,
    pub every_sec: u64,
    pub kind: String,
    pub tool: String,
    #[serde(default)]
    pub params: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub jira_host: Option<String>,
    #[serde(default)]
    pub requests: Vec<MonitorRequest>,
    pub workflow: String,
    pub prompt: String,
    #[serde(default)]
    pub last_run: Option<String>,
    #[serde(default)]
    pub last_error: Option<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub rule: Option<MonitorRule>,
    /// What the Desktop approved the rule on (IKE-210): the host's, kept through saves, so a change of anything it binds voids it.
    #[serde(default)]
    pub rule_hash: Option<String>,
    /// The rule starts runs: approved, and nothing it binds changed since. Said by the host, never taken from a save.
    #[serde(default)]
    pub rule_on: bool,
    /// What the rule's workflow was when the Desktop approved it (IKE-225): the workflow and the roles it takes, hashed. The host's, like
    /// `rule_hash`.
    #[serde(default)]
    pub rule_content: Option<String>,
    /// Why an approved rule no longer starts runs, said by the host: `monitor` (the monitor changed) or `workflow` (its workflow or a
    /// role it takes changed).
    #[serde(default)]
    pub rule_void: Option<String>,
    /// A webhook wakes it (IKE-200): `github` or `linear`, signed with the monitor's own secret. None: the schedule only.
    #[serde(default)]
    pub webhook: Option<String>,
    /// Said by the host, never taken from a save: whether it keeps the monitor's webhook secret, the port it takes webhooks on (none:
    /// not listening, and `webhook_error` says why), when it last took one, and how many it refused since it started.
    #[serde(default)]
    pub webhook_secret: bool,
    #[serde(default)]
    pub webhook_port: Option<u16>,
    #[serde(default)]
    pub webhook_error: Option<String>,
    #[serde(default)]
    pub webhook_at: Option<String>,
    #[serde(default)]
    pub webhook_refused: u64,
    /// What a Desktop sends back to approve the rule it was shown (V2-2): said by the host when it shows a monitor with a rule, never stored, never
    /// in the rule's hash, never taken from a save.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approval_hash: Option<String>,
}

/// The secret a monitor's webhook is signed with: the one given (Linear makes its own), or a new one the host makes and gives back once.
#[derive(Serialize, Deserialize, Clone, PartialEq)]
pub struct MonitorWebhookSecret {
    pub id: String,
    #[serde(default)]
    pub value: Option<String>,
}

impl std::fmt::Debug for MonitorWebhookSecret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "MonitorWebhookSecret {{ id: {:?}, value: <hidden> }}", self.id)
    }
}

/// The secret the host made, shown to the user once to paste into GitHub; none when the user gave it.
#[derive(Serialize, Deserialize, Clone, PartialEq)]
pub struct MonitorWebhookSecretOk {
    #[serde(default)]
    pub made: Option<String>,
}

impl std::fmt::Debug for MonitorWebhookSecretOk {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "MonitorWebhookSecretOk {{ made: <hidden> }}")
    }
}

/// A rule that starts the run of a monitor's change without asking (IKE-210), at most `perHour` an hour, with these settings and the
/// `claude` runtime. The workflow, the folder, the fetch and the template it binds are the monitor's.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct MonitorRule {
    pub per_hour: u32,
    #[serde(default)]
    pub permissions: Option<PermissionsArg>,
    #[serde(default)]
    pub limits: Option<LimitsArg>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct HostMonitorOk {
    pub monitor: HostMonitor,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct HostMonitorsOk {
    pub monitors: Vec<HostMonitor>,
}

/// What `monitor.test` saw: the items of `monitor_parse.rs` (`id`, `state`, `title`, `url`, `author`).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct MonitorTestOk {
    pub items: Vec<serde_json::Value>,
}

/// A tracker token the host's monitors fill into their fetch. It is never sent back, logged or put in an error.
#[derive(Serialize, Deserialize, Clone, PartialEq)]
pub struct MonitorSecret {
    pub name: String,
    pub value: String,
}

impl std::fmt::Debug for MonitorSecret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "MonitorSecret {{ name: {:?}, value: <hidden> }}", self.name)
    }
}

/// The pull request a task's folder would make: against `base`, one of origin's branches; none means origin's default branch.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewRead {
    pub task: String,
    #[serde(default)]
    pub base: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewDiff {
    pub task: String,
    pub base: String,
    pub file: String,
}

/// One file a pull request from the folder would hold: committed on the branch since its base, not committed yet, or both.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewFile {
    pub path: String,
    /// `M` modified, `A` added, `D` deleted, `?` untracked.
    pub status: String,
    /// Lines added and removed; none for a binary file.
    pub added: Option<u32>,
    pub removed: Option<u32>,
    pub committed: bool,
    pub uncommitted: bool,
}

/// The pull request the user confirmed, from the review it saw (`stamp`). `branch` is made when the folder is on the base's own branch.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewPrCreate {
    pub task: String,
    pub stamp: String,
    pub base: String,
    #[serde(default)]
    pub branch: Option<String>,
    pub title: String,
    #[serde(default)]
    pub body: String,
    /// The HEAD of the review the user saw (`ReviewOk.head`); none from an older Desktop, which the stamp alone binds.
    #[serde(default)]
    pub head: Option<String>,
    /// The push address the user saw (`ReviewOk.remote`). The host refuses the pull request when origin's push address is not this one,
    /// and when it is missing (an older Desktop showed no address).
    #[serde(default)]
    pub remote: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct ReviewPrOk {
    pub branch: String,
    pub url: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct ReviewDiffOk {
    pub diff: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ReviewOk {
    pub cwd: String,
    /// None: HEAD is detached.
    pub branch: Option<String>,
    /// `origin/<name>`. None: origin names no default branch and none was asked for, so the user picks one of `bases`.
    pub base: Option<String>,
    pub bases: Vec<String>,
    /// The folder is on the base's own branch: a pull request needs a new one.
    pub on_base: bool,
    /// Why no pull request can be made now (detached, a merge or rebase going on), or none.
    pub blocked: Option<String>,
    /// Commits on the branch since its base.
    pub ahead: u32,
    pub files: Vec<ReviewFile>,
    /// `github` or `gitlab`, from origin's URL; none: the diff only.
    pub forge: Option<String>,
    /// HEAD, the base and the folder's status, hashed: a pull request is made only from what was reviewed.
    pub stamp: String,
    /// The full sha of HEAD the review read; empty when there is none (or from an older host).
    #[serde(default)]
    pub head: String,
    /// origin's push address, redacted (no userinfo, no token): where "Tạo PR" pushes. None: no origin, or an older host.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct IdRef {
    pub id: String,
}

/// `monitor.rule_approve`: the monitor and, optionally, the `approvalHash` the Desktop was shown (V2-2): the host approves only when it is the hash
/// computed now. Without it the approval is as it was (an older Desktop sends the id alone). Like `IdRef`, it ignores a field it does not know.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MonitorApprove {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approval_hash: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TaskList {
    #[serde(default)]
    pub observed: Option<TaskObserved>,
    #[serde(default)]
    pub limit: Option<u32>,
    /// The id of the last Task of the page before.
    #[serde(default)]
    pub before: Option<String>,
}

/// What a run of a runtime may do with tools: the runtime's permission mode, and the tools allowed and refused by name.
/// What a hook tells the host: which Execution, which event, and the two fields of the hook's input the host needs. The rest of the input
/// (prompts, tool arguments) stays with the hook process: it is never sent.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeEventArgs {
    pub execution: String,
    /// The hook event: `SessionStart`, `UserPromptSubmit`, `PermissionRequest`, `Notification`, `Stop`.
    pub event: String,
    #[serde(default)]
    pub session_id: Option<String>,
    /// For `Notification`: `permission_prompt`, `idle_prompt`...
    #[serde(default)]
    pub notification_type: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
pub struct PermissionsArg {
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub allow: Vec<String>,
    #[serde(default)]
    pub deny: Vec<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LimitsArg {
    #[serde(default)]
    pub max_turns: Option<u32>,
    #[serde(default)]
    pub max_budget_usd: Option<f64>,
    /// Wall-clock seconds; a run that takes longer is stopped (Claude: two hours when this is absent).
    #[serde(default)]
    pub max_seconds: Option<u64>,
}

/// `execution.start`: the Task and how to run it. Without `runtime` (or `terminal`) it is a host session as in Phase 1: `session`, `cols`,
/// `rows` and `argv` are needed, `cwd`, `env` and `envRemove` as in `spawn`. With a `runtime` (Phase 2) the host runs it through that
/// runtime's adapter in the Task's folder with the Task's prompt (or `prompt`, for this run only): `session`, `cols`, `rows` and `argv` are
/// used by `interactive` only (the terminal Claude runs in); `env` and `envRemove` are for what the adapter starts.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionStart {
    pub task: String,
    /// The start may wait for a place to run (V3-4, cap "places"): with none free it is stored and answered as waiting, not refused.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub can_wait: bool,
    /// The `--mcp-config` of a step of an extension's workflow. Set by the host only: never read from a client.
    #[serde(skip)]
    pub mcp_config: Option<String>,
    /// A repo agent the run works as (Claude: `--agent`), by name: one plain word, never a flag. A headless run only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default)]
    pub session: Option<String>,
    #[serde(default)]
    pub cols: Option<u16>,
    #[serde(default)]
    pub rows: Option<u16>,
    #[serde(default)]
    pub argv: Vec<String>,
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default)]
    pub env_remove: Vec<String>,
    /// The Claude session id the Desktop gave the command (`--session-id` or `--resume`), kept on the Execution for a later `--resume`.
    #[serde(default)]
    pub claude_session: Option<String>,
    /// `claude`, `fake`...: absent or `terminal` is Phase 1's host session.
    #[serde(default)]
    pub runtime: Option<String>,
    /// `headless` (the default) or `interactive`.
    #[serde(default)]
    pub mode: Option<RunMode>,
    #[serde(default)]
    pub model: Option<String>,
    /// Claude: `--effort <word>`. A headless run only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    #[serde(default)]
    pub permissions: Option<PermissionsArg>,
    #[serde(default)]
    pub limits: Option<LimitsArg>,
    /// `"last"`: go on from the runtime session of the Task's latest run of this runtime. Nothing to go on from is an error.
    #[serde(default)]
    pub resume: Option<String>,
    /// For this run only, instead of the Task's prompt (a follow-up on a resumed run). Not kept.
    #[serde(default)]
    pub prompt: Option<String>,
    /// The folder of the runtime's own configuration for the account to use (Claude: `CLAUDE_CONFIG_DIR`).
    #[serde(default)]
    pub account: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GateList {
    #[serde(default)]
    pub task: Option<String>,
    #[serde(default)]
    pub state: Option<GateState>,
    #[serde(default)]
    pub limit: Option<u32>,
}

/// A decision. For a push gate an approval carries what the client showed (`head`, `stamp`, `text_hash`, all three or none): the host
/// refuses it when the gate changed since.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct GateDecide {
    pub id: String,
    pub approve: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub head: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stamp: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_hash: Option<String>,
}

/// The text of a pending push gate; `branch` only when the gate makes a new branch.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GatePushEdit {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub branch: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct GateListOk {
    pub gates: Vec<Gate>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct GateOk {
    pub gate: Gate,
}

/// What the Desktop says of the run that proposes a Plan: the same choices `execution.start` has for where and as whom it runs. The host
/// sets the prompt, the tools and the limits itself.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanPropose {
    pub task: String,
    /// `claude` by default.
    #[serde(default)]
    pub runtime: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub account: Option<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default)]
    pub env_remove: Vec<String>,
}

/// The user's decision on a proposed Plan. The rest is how its steps run: it is held in memory for the life of the Plan and not written
/// to the database (the environment may hold secrets), so a host that restarts fails a Plan that was running.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanDecide {
    pub id: String,
    pub approve: bool,
    /// `claude` by default.
    #[serde(default)]
    pub runtime: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub account: Option<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default)]
    pub env_remove: Vec<String>,
    /// What every step may do with tools, and the most it may spend; each step still runs under the Grant of the Task the Plan is for.
    #[serde(default)]
    pub permissions: Option<PermissionsArg>,
    #[serde(default)]
    pub limits: Option<LimitsArg>,
    /// Steps that may run at once: 2 by default, held to 1..4.
    #[serde(default)]
    pub max_parallel: Option<u32>,
    /// Where the steps run: the local host, in the folder given (the Task's own by default). The Grant's folders still hold.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub placement: Option<Placement>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanList {
    #[serde(default)]
    pub task: Option<String>,
    #[serde(default)]
    pub state: Option<PlanState>,
    #[serde(default)]
    pub limit: Option<u32>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct PlanOk {
    pub plan: Plan,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct PlanListOk {
    pub plans: Vec<Plan>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct TaskOk {
    pub task: Task,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct TaskWithExecutions {
    pub task: Task,
    pub executions: Vec<Execution>,
    /// The Việc of the Task, for the proven Desktop only (IKE-524); left out when it has none or it cannot be read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
}

/// What `bot.cancel` stops: a Task, the attempt of it that goes, its start that waits for a place, a Plan or a run.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum CancelKind {
    Task,
    Execution,
    Place,
    Plan,
    Run,
}

/// `bot.cancel`. `id` is the Task for the first three kinds, else the Plan or the run. `shown` is what the card showed as live: the
/// waiting request or the going attempt of the Task, `proposed` or `going` for a Plan, `running` for a run. Every key is required and
/// no other is taken: a host that ignored one would stop with no check.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BotCancel {
    pub kind: CancelKind,
    pub id: String,
    pub shown: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum CancelOutcome {
    Cancelled,
    /// Nothing of it was live: nothing was written.
    Ended,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct BotCancelOk {
    pub outcome: CancelOutcome,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct TaskListOk {
    pub tasks: Vec<Task>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct ExecutionOk {
    pub execution: Execution,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct SessionRef {
    pub session: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EventsTail {
    pub since_seq: u64,
    pub limit: u32,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum ShutdownMode {
    /// Stop taking new sessions and let the host end by itself.
    Graceful,
    /// Stop every session at once, then end.
    Kill,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Shutdown {
    pub mode: ShutdownMode,
}

/// The answer to one request. `ok` is true with `data`, or false with `error`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Response {
    pub id: u64,
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<ErrorBody>,
}

impl Response {
    pub fn ok<T: Serialize>(id: u64, data: &T) -> Response {
        Response { id, ok: true, data: Some(serde_json::to_value(data).unwrap_or(Value::Null)), error: None }
    }
    pub fn err(id: u64, code: ErrorCode, message: impl Into<String>) -> Response {
        Response { id, ok: false, data: None, error: Some(ErrorBody { code, message: message.into(), host_proto: None }) }
    }
    pub fn from_error(id: u64, error: ErrorBody) -> Response {
        Response { id, ok: false, data: None, error: Some(error) }
    }
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    BadToken,
    ProtoMismatch,
    NotFound,
    Exists,
    InvalidArgs,
    SpawnFailed,
    HostStopping,
    Internal,
    /// A run waits for a Gate the user has not approved (or rejected).
    GateRequired,
    /// The client may not do this (a Gate is decided by the Desktop only).
    Forbidden,
    /// The record is no longer what the card was made from. Answered only to an `item.edit` with `card` and to `bot.cancel`: an older
    /// Desktop cannot read it, and sends neither.
    Changed,
    /// `bot.cancel` only: the host could not do it and nothing was stopped.
    NotStopped,
}

/// An error. `message` is for people and never holds a secret; `hostProto` is set with `proto_mismatch`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ErrorBody {
    pub code: ErrorCode,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host_proto: Option<u32>,
}

/// Pushed by the host without a request. `output` goes only to a client attached to that session. `seq` is where the chunk starts in
/// the session's output and `end` where it ends there: a client keeps `end` as the place to resume from, because the text of a replay
/// may be shorter or longer than `end - seq`: the questions in old output are taken out of a replay, and a picture or a held `ESC` is
/// left out of what the ring takes (the live text is what the program printed, `end - seq` is what was stored).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    Output { session: String, seq: u64, end: u64, text: String },
    Exit { session: String, code: Option<i32>, signal: Option<String> },
    State { session: String, desired: Desired, observed: Observed },
    /// To an attach with `window`: confirm with `seen` once everything before this has arrived.
    Mark { session: String, n: u64 },
    /// To an attach with `window` that was too far behind: in place of output from `seq` to `end` (`bytes` of text it would have been
    /// sent), the sequences of it that set how a terminal behaves or ask it something.
    Skipped { session: String, seq: u64, end: u64, bytes: u64, state: String },
    Host { state: HostState },
    /// A run of checks in a folder was made or changed (V4-2): sent only to a client that asked `check.results` of the folder, with the
    /// folder's text as it asked.
    Checks { folder: String },
    /// A Task or an Execution changed; sent to a client that asked `task.watch`. `kind` is the event log's word, for example
    /// `task.created` or `execution.exited`. `execution` is set for the `execution.*` kinds.
    TaskEvent {
        kind: String,
        task: Box<Task>,
        execution: Option<Box<Execution>>,
        /// For `gate.created`, `gate.decided`, `gate.updated` and `gate.pushed`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        gate: Option<Box<Gate>>,
        /// For the `plan.*` kinds: the Plan, without its steps (`plan.get` has them).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        plan: Option<Box<Plan>>,
        /// For the `wfrun.*` kinds: the run of a workflow, without its stages (`wfrun.get` has them).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        run: Option<Box<WorkflowRun>>,
    },
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum HostState {
    Stopping,
}

/// What we want of a session.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Desired {
    Running,
    Stopped,
}

/// What is confirmed. `Exited` only once the process is verified gone.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Observed {
    Starting,
    Running,
    Exited,
    Unknown,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub session: String,
    pub pid: Option<u32>,
    pub desired: Desired,
    pub observed: Observed,
    pub started_at: String,
    pub exited_at: Option<String>,
    pub exit_code: Option<i32>,
    pub cols: u16,
    pub rows: u16,
    pub next_seq: u64,
    pub buffer_bytes: u64,
    pub argv0: String,
    /// The command and folder the session started with, so a client that finds it with no tab can open one for it.
    #[serde(default)]
    pub argv: Vec<String>,
    #[serde(default)]
    pub cwd: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HelloOk {
    pub proto: u32,
    pub host_version: String,
    pub pid: u32,
    pub sessions: Vec<SessionInfo>,
    /// What this host offers beyond the first commands: `"tasks"`. A host from before this field sends none.
    #[serde(default)]
    pub caps: Vec<String>,
    /// The runtimes `execution.start` can name (`fake` only in a debug build). A host from before sends none.
    #[serde(default)]
    pub runtimes: Vec<String>,
    /// For a `hello` that said `desktop`, from a host with the cap "desktop.proof": what `desktop.prove` signs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nonce: Option<String>,
    /// The host's stable id (V0-3): none from a host before it, and none in the answer to a hook. An identifier, not a credential: no
    /// `CAP_`, a client finds it by its presence.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host_uid: Option<String>,
    /// The system the host was built for: `macos`, `windows` or `linux`. Text, so that a later value reads too. None from a host before
    /// it (not known), and none in the answer to a hook.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub os: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SpawnOk {
    pub pid: Option<u32>,
}

/// `truncated` is true when the asked-for start was older than what the host still holds; replay then starts at `fromSeq`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AttachOk {
    pub from_seq: u64,
    pub truncated: bool,
    pub next_seq: u64,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct ListOk {
    pub sessions: Vec<SessionInfo>,
}

/// With `after`: the oldest `limit` events above it (what came since). Without: the newest `limit` below `before`, or of all.
/// `kinds`: the start of the types to keep (`task.`), none for all. `search`: words a value of the event holds (an id, a title), in any case.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct EventsPage {
    pub after: Option<u64>,
    pub before: Option<u64>,
    pub limit: u32,
    pub kinds: Vec<String>,
    pub search: String,
}

/// The cost of the runs that ended on a local day of the host, from the whole day.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DayCost {
    pub day: String,
    pub cost_usd: f64,
    pub runs: u32,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct EventsPageOk {
    pub events: Vec<Value>,
    pub days: Vec<DayCost>,
    /// The `seq` of the newest event of the log when the page was read, kept by the filter or not: where the next `after` starts.
    pub head: u64,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct EventsTailOk {
    pub events: Vec<Value>,
}
