//! The host's database (Phase 1, docs/p1-agent-ops-spec.md section 5; Linear IKE-113): Tasks and Executions in
//! `<data dir>/host.db`, the source of truth for them. Only the host opens it (one host per data dir: `host.lock`).
//!
//! The event log stays the audit trail; the caller writes the database first, then the log.
use crate::git::review;
use crate::host::tasks::push::push_done_now;
use crate::host::time::now_iso;
use crate::host::workflow::{CHECK_FIXER, FIXER};
use crate::host_proto::*;
use rusqlite::{params, Connection, OptionalExtension, Row};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
mod agent_defs;
mod audit;
pub(in crate::host) mod bot;
pub(in crate::host) mod bot_cancel;
mod checks;
mod column_rules;
mod graphs;
mod item_view;
mod items;
mod run_nodes;
pub(in crate::host) mod places;
mod switch;
pub(in crate::host) mod teams;
mod transcripts;
pub(in crate::host) mod workflow_uses;
pub(in crate::host) use transcripts::{RecordLook, RecordRow};
pub(in crate::host) use switch::{Approved, Rearmed, StopMark, StopWrite, Voided, STOP_REASON};
pub(in crate::host) use items::{clean_url, ItemChange, ItemGate, Linked, ListNamed, NewItem, RunItemLink, StatusWrite, TargetOff, RUN_GOING};
pub(in crate::host) use checks::{CheckApproval, CheckRow};
pub(in crate::host) use checks::{CheckGate, CheckRunRow};
pub(in crate::host) use column_rules::{rule_word, ColumnRuleRow, RuleExpect, RuleSaved, RULE_AGENT_CEILING, RULE_AGENT_OFF, RULE_GATE, RULE_REVOKED};
pub(in crate::host) use agent_defs::{AgentDefRow, AgentPin, AgentRead, DefDelete, DefPatch, DefWrite, PinnedDef, DEF_CHANGED};
#[cfg(test)]
pub(in crate::host) use agent_defs::{ForeignKeysOff, TOMBSTONES_MAX};
pub use audit::Pruned;
use crate::host::audit::{NewRow, Signer};
use audit::{append, commit};

/// Numbered steps, run in order; all that a store is missing run inside one transaction, so a new data folder waits for the disk once and a
/// failed step leaves the store as it was. A step therefore cannot count on an earlier one being committed, and holds no `BEGIN`, `COMMIT`,
/// `PRAGMA`, `VACUUM` or table rebuild that needs foreign keys off. Never edit a step that shipped: add one. `user_version` is the number done.
///
/// The floor (from step 28, docs/v1-work-item-spec.md 8.2). Each step from 28 writes its own row `(step, floor)` in `store_floor`, in its own
/// SQL: `floor` is the lowest number of steps (`MIGRATIONS.len()`) a host must know to open the store after that step. A step that raises the
/// floor writes its own number; a step that does not writes the previous row's value, so floors never go down. A host that knows fewer steps
/// than the store has done opens it only when every unknown step has a record and the highest of them is at most the number it knows
/// (`open_steps`). That rule is frozen once step 28 ships: a later release cannot change how an older host reads the records. Step 29 (the
/// audit table) is the first step that raises the floor, to 29. Step 30 (the cost record of a Việc) raises it to 30: an older host would end and
/// prune runs without their cost rows. No release holds step 29 without step 30 (`scripts/release.sh` refuses it).
///
/// What a later step may do WITHOUT raising the floor: add a table, add a nullable column or one with a default, add an index on a new table.
/// It MUST raise the floor when it does any of these:
/// - a foreign key into an old table (an older host deletes Tasks with foreign keys on);
/// - a whole-row replace (`INSERT OR REPLACE`) of an old table: none is left from step 28 on (`phone_bot` and `phone_profile` use `ON CONFLICT DO
///   UPDATE`), so a later column on them survives; a new one must not bring one back.
/// - a trigger, a `CHECK`, or a `UNIQUE` or index change on an old table (like step 10's index swap);
/// - a change of meaning of an old column, or a new value written into an old text column (an older host cannot parse it: a new value
///   written into an old text column raises the floor);
/// - any table or column that a start refusal, a decider check or a link guard reads (an older host would ignore it and, after a rollback,
///   start work the newer host would refuse), including the inputs of such a guard;
/// - a ceiling, a void, a revocation or a kill-switch state.
const MIGRATIONS: &[&str] = &["
    CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        prompt TEXT NOT NULL,
        cwd TEXT NOT NULL,
        repo TEXT,
        desired TEXT NOT NULL,
        observed TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        legacy_kind TEXT,
        legacy_id TEXT
    );
    CREATE INDEX tasks_observed ON tasks(observed);
    CREATE TABLE executions (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id),
        attempt INTEGER NOT NULL,
        session TEXT NOT NULL,
        desired TEXT NOT NULL,
        observed TEXT NOT NULL,
        claude_session TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        exit_code INTEGER,
        UNIQUE (task_id, attempt)
    );
",
// A card or job of the Desktop's files stands for one Task, even when two clients ask at once.
// Two Tasks for one link (only a race could have made them) would stop the index being made, and with it the Tasks of the host: the later
// one is unlinked, not deleted.
"UPDATE tasks SET legacy_kind = NULL, legacy_id = NULL
 WHERE legacy_kind IS NOT NULL AND rowid NOT IN (SELECT MIN(rowid) FROM tasks WHERE legacy_kind IS NOT NULL GROUP BY legacy_kind, legacy_id);
 CREATE UNIQUE INDEX tasks_legacy ON tasks(legacy_kind, legacy_id) WHERE legacy_kind IS NOT NULL;",
// Phase 2: a run of a runtime (Claude...) has its own session id, a cost, a result and refused tools. Only columns are added: what Phase 1
// wrote is read as a terminal run, with `claude_session` standing for the runtime's session.
"ALTER TABLE executions ADD COLUMN runtime TEXT NOT NULL DEFAULT 'terminal';
 ALTER TABLE executions ADD COLUMN mode TEXT NOT NULL DEFAULT 'terminal';
 ALTER TABLE executions ADD COLUMN runtime_session TEXT;
 ALTER TABLE executions ADD COLUMN cost_usd REAL;
 ALTER TABLE executions ADD COLUMN turns INTEGER;
 ALTER TABLE executions ADD COLUMN result TEXT;
 ALTER TABLE executions ADD COLUMN denied TEXT NOT NULL DEFAULT '[]';",
// How a run of a runtime ended and why, the usage limit it reported, and what it is doing.
"ALTER TABLE executions ADD COLUMN outcome TEXT;
 ALTER TABLE executions ADD COLUMN failure TEXT;
 ALTER TABLE executions ADD COLUMN limit_kind TEXT;
 ALTER TABLE executions ADD COLUMN limit_resets_at TEXT;
 ALTER TABLE executions ADD COLUMN run_phase TEXT;",
// Phase 3: the ceiling a Task was given (JSON), and the gates. A Task has at most one `before_run` gate, an Execution at most one
// `after_result` gate: the indexes keep it so, even when two clients ask at once.
"ALTER TABLE tasks ADD COLUMN grant_json TEXT;
 CREATE TABLE gates (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id),
    kind TEXT NOT NULL,
    state TEXT NOT NULL,
    execution_id TEXT,
    created_at TEXT NOT NULL,
    decided_at TEXT,
    decided_by TEXT
 );
 CREATE INDEX gates_task ON gates(task_id);
 CREATE UNIQUE INDEX gates_before_run ON gates(task_id) WHERE kind = 'before_run';
 CREATE UNIQUE INDEX gates_after_result ON gates(execution_id) WHERE kind = 'after_result';",
// Phase 3: the Plans an agent proposed for a Task, and their steps (in the order the agent gave them).
"CREATE TABLE plans (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id),
    state TEXT NOT NULL,
    execution_id TEXT,
    created_at TEXT NOT NULL
 );
 CREATE INDEX plans_task ON plans(task_id);
 CREATE TABLE plan_steps (
    plan_id TEXT NOT NULL REFERENCES plans(id),
    ord INTEGER NOT NULL,
    key TEXT NOT NULL,
    title TEXT NOT NULL,
    prompt TEXT NOT NULL,
    depends_on TEXT NOT NULL,
    gate INTEGER NOT NULL,
    PRIMARY KEY (plan_id, key)
 );",
// Phase 3: the user's decision on a Plan, where each step stands, and the step a Task was made for (one Task for each step of a Plan).
"ALTER TABLE plans ADD COLUMN decided_at TEXT;
 ALTER TABLE plans ADD COLUMN decided_by TEXT;
 ALTER TABLE plan_steps ADD COLUMN state TEXT NOT NULL DEFAULT 'pending';
 ALTER TABLE plan_steps ADD COLUMN note TEXT;
 ALTER TABLE tasks ADD COLUMN plan_id TEXT;
 ALTER TABLE tasks ADD COLUMN step_key TEXT;
 CREATE UNIQUE INDEX tasks_step ON tasks(plan_id, step_key) WHERE plan_id IS NOT NULL;",
// Phase 4: the roles and workflows (schema version 2) the host owns. Each is kept as its JSON; a workflow's name is unique without case.
"CREATE TABLE wf_roles (
    id TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
 CREATE TABLE wf_workflows (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    json TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );",
// Phase 4: the runs of a workflow, their stages and steps (in the order the workflow has them), and the step a Task was made for (one Task
// for each step of a run). `snapshot` is the workflow and the roles as they were when the run began.
"CREATE TABLE wf_runs (
    id TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL,
    name TEXT NOT NULL,
    snapshot TEXT NOT NULL,
    task_id TEXT NOT NULL REFERENCES tasks(id),
    state TEXT NOT NULL,
    ticket TEXT NOT NULL,
    trace TEXT NOT NULL,
    decided_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    ended_at TEXT
 );
 CREATE INDEX wf_runs_workflow ON wf_runs(workflow_id);
 CREATE TABLE wf_run_stages (
    run_id TEXT NOT NULL REFERENCES wf_runs(id),
    stage TEXT NOT NULL,
    ord INTEGER NOT NULL,
    name TEXT NOT NULL,
    state TEXT NOT NULL,
    note TEXT,
    PRIMARY KEY (run_id, stage)
 );
 CREATE TABLE wf_run_steps (
    run_id TEXT NOT NULL REFERENCES wf_runs(id),
    stage TEXT NOT NULL,
    step TEXT NOT NULL,
    ord INTEGER NOT NULL,
    role TEXT NOT NULL,
    state TEXT NOT NULL,
    note TEXT,
    PRIMARY KEY (run_id, stage, step)
 );
 ALTER TABLE tasks ADD COLUMN run_id TEXT;
 ALTER TABLE tasks ADD COLUMN run_stage TEXT;
 ALTER TABLE tasks ADD COLUMN run_step TEXT;
 CREATE UNIQUE INDEX tasks_run_step ON tasks(run_id, run_stage, run_step) WHERE run_id IS NOT NULL;",
// Phase 4, W3: the round of a stage's fix loop (a step has one Task for each round), and the gate that ends a stage.
"ALTER TABLE tasks ADD COLUMN run_round INTEGER NOT NULL DEFAULT 0;
DROP INDEX tasks_run_step;
CREATE UNIQUE INDEX tasks_run_step ON tasks(run_id, run_stage, run_step, run_round) WHERE run_id IS NOT NULL;
ALTER TABLE wf_run_stages ADD COLUMN round INTEGER NOT NULL DEFAULT 0;
ALTER TABLE gates ADD COLUMN run_id TEXT;
ALTER TABLE gates ADD COLUMN run_stage TEXT;
ALTER TABLE gates ADD COLUMN label TEXT;
CREATE UNIQUE INDEX gates_stage ON gates(run_id, run_stage) WHERE kind = 'stage';",
// Phase 4, W4: whether a stage waits for the user (a manual stage), so a client need not guess it.
"ALTER TABLE wf_run_stages ADD COLUMN manual INTEGER NOT NULL DEFAULT 0;",
// 12: how a run was started (permissions, limits, model, effort as JSON; null for a run from before this), so a run read later can say how it ran
"ALTER TABLE wf_runs ADD COLUMN settings TEXT;",
// 13: extensions (Phase 6, G1): each its JSON, with the permissions the user approved and the workflows and roles it added
"CREATE TABLE extensions (
    id TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);",
// 14: an extension's reactions module (Phase 6, G3), kept apart from its JSON, which is listed and sent
"ALTER TABLE extensions ADD COLUMN module BLOB;",
// 15: the local HTTP API (Phase 7): its tokens, kept as the SHA-256 of their secret, and the requests that wait for the user
"CREATE TABLE api_tokens (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    hash TEXT NOT NULL UNIQUE,
    scopes TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT
);
CREATE TABLE api_requests (
    id TEXT PRIMARY KEY,
    token_id TEXT NOT NULL,
    token_name TEXT NOT NULL,
    kind TEXT NOT NULL,
    body TEXT NOT NULL,
    state TEXT NOT NULL,
    result TEXT,
    reason TEXT,
    created_at TEXT NOT NULL,
    decided_at TEXT
);
CREATE INDEX api_requests_token ON api_requests(token_id, state);",
// 16: the phone bot (Phase 7, C1): the one account it listens to, the DM it listens in, and how far it has read
"CREATE TABLE phone_bot (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    user_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    last_id TEXT,
    enabled INTEGER NOT NULL
);",
// 17: the phone bot's proposals (Phase 7, C2): the code that approves one, and what the phone may ask for and how a run starts
"ALTER TABLE api_requests ADD COLUMN code TEXT;
CREATE TABLE phone_profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    body TEXT NOT NULL
);",
// 18: the phone page (Phase 7, D1): the phones paired with it (only a hash of each one's token) and whether it is on
"CREATE TABLE phone_devices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    last_seen TEXT
);
CREATE TABLE phone_web (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL,
    ts_name TEXT
);",
// 19: the phone page on the home network too (Phase 7, D1 step 3), off unless the user turns it on
"ALTER TABLE phone_web ADD COLUMN lan INTEGER NOT NULL DEFAULT 0;",
// 20: approving from the phone page (Phase 7, D2): the PIN (salted hash), wrong tries, and the address the home network may approve from
"ALTER TABLE phone_web ADD COLUMN pin_hash TEXT;
 ALTER TABLE phone_web ADD COLUMN pin_salt TEXT;
 ALTER TABLE phone_web ADD COLUMN pin_wrong INTEGER NOT NULL DEFAULT 0;
 ALTER TABLE phone_web ADD COLUMN lan_approve_ip TEXT;",
// 21: the host's own monitors (IKE-209): what the Desktop saved, what the last run saw, and when and how it last ran
"CREATE TABLE host_monitors (
    id TEXT PRIMARY KEY,
    body TEXT NOT NULL,
    snapshot TEXT,
    last_run TEXT,
    last_error TEXT,
    created_at TEXT NOT NULL
);",
// 22: who decided a Task, an Execution and where a run came from (IKE-223): `decided_by` as on runs, gates and plans; `origin` is the
// queue a proposal waited in (`api:<token>`, `monitor:<id>`, `phone-bot`, `phone-web:<device>`). Rows from before stay empty.
"ALTER TABLE tasks ADD COLUMN decided_by TEXT;
 ALTER TABLE tasks ADD COLUMN origin TEXT;
 ALTER TABLE executions ADD COLUMN decided_by TEXT;
 ALTER TABLE wf_runs ADD COLUMN origin TEXT;",
// 23: the model a run of a runtime asked for (IKE-241): `default` when it asked none; rows from before stay empty.
"ALTER TABLE executions ADD COLUMN model TEXT;",
// 24: notes kept for a repo (IKE-242): every headless run in the repo reads them. `repo` is the repo's main worktree; `source` is
// `desktop` or `agent:<task id>` for a note an agent proposed and the user approved.
"CREATE TABLE repo_notes (
    id TEXT PRIMARY KEY,
    repo TEXT NOT NULL,
    text TEXT NOT NULL,
    source TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
 CREATE INDEX repo_notes_repo ON repo_notes(repo, updated_at);",
// 25: whether a fence held for a run of a runtime when it started (IKE-271): none for a run from before and for a terminal session.
"ALTER TABLE executions ADD COLUMN fenced INTEGER;",
// 26: the names (never the values) of the host's environment variables a run was not given (IKE-272): none for a run from before and for a
// terminal session. A JSON list.
"ALTER TABLE executions ADD COLUMN env_dropped TEXT;",
// 27: what a push gate shows and how its push went (IKE-273), the JSON of `PushGate`: none for every gate from before.
"ALTER TABLE gates ADD COLUMN push TEXT;",
// 28: the Việc on the host (IKE-305) and the floor record (the comment above). Tables and one nullable link column only; no foreign key, so an
// older host that deletes Tasks is not stopped by a Việc. Every Lượt giao from before has no Việc.
"CREATE TABLE store_floor (step INTEGER PRIMARY KEY, floor INTEGER NOT NULL);
 CREATE TABLE work_items (
    id TEXT PRIMARY KEY,
    key TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL,
    parent_id TEXT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    criteria TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    rev INTEGER NOT NULL,
    priority INTEGER NOT NULL DEFAULT 0,
    labels TEXT NOT NULL DEFAULT '[]',
    assignee TEXT,
    source_tracker TEXT, source_key TEXT, source_url TEXT,
    blocked INTEGER NOT NULL DEFAULT 0,
    blocked_reason TEXT,
    repo TEXT,
    decided_by TEXT NOT NULL,
    decider_id TEXT NOT NULL,
    decided_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
 CREATE INDEX work_items_parent ON work_items(parent_id) WHERE parent_id IS NOT NULL;
 CREATE INDEX work_items_status ON work_items(status, updated_at);
 CREATE TABLE work_item_counter (id INTEGER PRIMARY KEY CHECK (id = 1), next INTEGER NOT NULL);
 INSERT INTO work_item_counter VALUES (1, 1);
 ALTER TABLE tasks ADD COLUMN work_item_id TEXT;
 CREATE INDEX tasks_work_item ON tasks(work_item_id) WHERE work_item_id IS NOT NULL;
 INSERT INTO store_floor VALUES (28, 28);",
// 29: the audit record (IKE-306, docs/v1-2-audit-spec.md 9.7). One new table and its indexes. It RAISES the floor to 29: with the refusal of a
// decision while the key store is unusable the audit is a guard an older host would ignore, and an older host would write approvals that leave no
// row. The first real raise of the floor.
"CREATE TABLE audit_log (
    num INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    at TEXT NOT NULL,
    host_uid TEXT NOT NULL,
    kind TEXT NOT NULL,
    actor TEXT NOT NULL,
    decider_id TEXT,
    target_kind TEXT NOT NULL,
    target_id TEXT NOT NULL,
    item_id TEXT,
    task_id TEXT,
    execution_id TEXT,
    from_state TEXT,
    to_state TEXT,
    rev_before INTEGER,
    rev_after INTEGER,
    outcome TEXT,
    keyed INTEGER NOT NULL CHECK (keyed IN (0, 1)),
    key_id TEXT,
    cp_first INTEGER,
    cp_last INTEGER,
    cp_count INTEGER,
    cp_link TEXT,
    prev TEXT NOT NULL,
    link TEXT NOT NULL
 );
 CREATE INDEX audit_log_item ON audit_log(item_id, num) WHERE item_id IS NOT NULL;
 CREATE INDEX audit_log_target ON audit_log(target_id, num);
 INSERT INTO store_floor VALUES (29, 29);",
// 30: the cost of a Việc and its pull request (IKE-308, docs/v1-3-read-model-spec.md 9.2). `item_costs` has one row per lần chạy that ended, with no
// foreign key: the row outlives its lần chạy, its Lượt giao and its run, so a deleted run never takes a Việc's cost. `root` is the root Lượt giao
// the lần chạy was counted under (the run's, the Plan's, else the Task itself) and never changes: a link or an unlink moves only the rows of the
// Task it names. The pull request address is
// kept on the Lượt giao (`tasks.pr_*`) and, when a run is deleted, on the Việc (`work_items.pr_*`). It RAISES the floor to 30: an older host
// would end and prune lần chạy with no cost row, and this host would then show the smaller total as the true cost. The amounts are clamped in SQL
// (a runtime's `total_cost_usd` is not checked: only 0 to 10000 counts, so a sum is always finite). The back-fill copies `item_of_task_in`'s
// expression, because a shipped step is frozen text; it must give the rows `COUNT_ENDED` gives.
"CREATE TABLE item_costs (
    execution_id TEXT PRIMARY KEY,
    item_id TEXT,
    root TEXT NOT NULL,
    usd REAL NOT NULL,
    costed INTEGER NOT NULL
 );
 CREATE INDEX item_costs_item ON item_costs(item_id) WHERE item_id IS NOT NULL;
 ALTER TABLE tasks ADD COLUMN pr_url TEXT;
 ALTER TABLE tasks ADD COLUMN pr_at TEXT;
 ALTER TABLE work_items ADD COLUMN pr_url TEXT;
 ALTER TABLE work_items ADD COLUMN pr_at TEXT;
 INSERT INTO item_costs (execution_id, item_id, root, usd, costed)
 SELECT e.id,
        COALESCE(t.work_item_id,
          (SELECT r.work_item_id FROM wf_runs w JOIN tasks r ON r.id = w.task_id WHERE w.id = t.run_id),
          (SELECT r.work_item_id FROM plans p JOIN tasks r ON r.id = p.task_id WHERE p.id = t.plan_id)),
        COALESCE((SELECT w.task_id FROM wf_runs w WHERE w.id = t.run_id), (SELECT p.task_id FROM plans p WHERE p.id = t.plan_id), t.id),
        CASE WHEN e.cost_usd >= 0 AND e.cost_usd <= 10000 THEN e.cost_usd ELSE 0 END,
        e.cost_usd IS NOT NULL
   FROM executions e JOIN tasks t ON t.id = e.task_id
  WHERE e.observed IN ('exited', 'lost');
 INSERT INTO store_floor VALUES (30, 30);",
// 31: the kill switch and the fence baseline (IKE-318, docs/v1-7-kill-switch-spec.md 12.2). One row. `stopped_at` NULL is running; `stopped_by`
// is `cli`, `desktop` or `phone:<device id>` (never a name); `stopped_ended` counts the runs the stops of this stopped period ended and
// `stopped_failed` the runs they could not end. `fence` is what the host saw at its last look: `none` (never looked: every upgraded store and
// every new one), `fenced`, `unfenced`. `host_monitors.fence_void` is when a rule was voided because the host became fenced (NULL: not voided
// that way). `wf_runs.end_reason` is `stop` for a run the switch ended, NULL for every other run and every run from before. It RAISES the
// floor to 31: a start refusal reads all three, and an older host would ignore the stop and the void and start what this host refuses (rule
// above MIGRATIONS). A store of the release before gets: running, baseline `none`, every `fence_void` and `end_reason` NULL.
"CREATE TABLE host_guard (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    stopped_at TEXT,
    stopped_by TEXT,
    stopped_ended INTEGER NOT NULL DEFAULT 0,
    stopped_failed INTEGER NOT NULL DEFAULT 0,
    fence TEXT NOT NULL DEFAULT 'none'
 );
 INSERT INTO host_guard (id) VALUES (1);
 ALTER TABLE host_monitors ADD COLUMN fence_void TEXT;
 ALTER TABLE wf_runs ADD COLUMN end_reason TEXT;
 INSERT INTO store_floor VALUES (31, 31);",
// 32: column rules (IKE-332, docs/v1-8-column-rules-spec.md 12.3). `column_rules`: one row per (repo, status), `repo` the Việc repo path (the main
// worktree's), `status` todo, doing or review, `body` the JSON {workflow, prompt, rule} the owner saved (no approval field in it), `rule_hash` and
// `rule_content` the approval (NULL: waiting), `approved_by` the Desktop key's fingerprint, `fence_void` when V1-7's fence took the approval back.
// `column_rule_refusals`: the latest refused trigger of a Việc and the revision of the move it answered (Q31). `work_items.given_rev` and
// `given_task`: the Việc's revision and the root Lượt giao when the Desktop last linked work to it (D16).
// It RAISES the floor to 32: the rules, the void and the give mark are inputs of a start, and an older host would ignore a void it cannot
// read (rule above MIGRATIONS). A store of the release before gets no rule, no refusal, and both give columns NULL on every Việc.
"CREATE TABLE column_rules (
    id TEXT PRIMARY KEY,
    repo TEXT NOT NULL,
    status TEXT NOT NULL,
    body TEXT NOT NULL,
    rule_hash TEXT,
    rule_content TEXT,
    approved_by TEXT,
    approved_at TEXT,
    fence_void TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
 CREATE UNIQUE INDEX column_rules_repo_status ON column_rules (repo, status);
 CREATE TABLE column_rule_refusals (item_id TEXT PRIMARY KEY, rule_id TEXT NOT NULL, rev INTEGER NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL);
 ALTER TABLE work_items ADD COLUMN given_rev INTEGER;
 ALTER TABLE work_items ADD COLUMN given_task TEXT;
 INSERT INTO store_floor VALUES (32, 32);",
// 33: agent definitions (IKE-336, docs/v2-agent-definitions-spec.md 12.3). `agent_defs`: one row per Role that has a definition, keyed by the Role
// id (no foreign key: a terminated record outlives its Role as a tombstone). `version` is raised by the host on every change of the row and of its
// Role. `state` is draft, available, paused or terminated (configured is read from the fields, never stored). `enforced` is the JSON of the
// runtime, the ceiling and the budget: the only part a standing approval's content hash binds. `stored` is the JSON of the six stored-only fields,
// read by nobody but the list. `decided_*` is the last availability change. It RAISES the floor to 33: it holds a ceiling and feeds the void of
// standing approvals, and an older host would ignore both (rule above MIGRATIONS). A store of the release before gets no row.
"CREATE TABLE agent_defs (
    role_id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    state TEXT NOT NULL,
    enforced TEXT NOT NULL,
    stored TEXT NOT NULL,
    decided_by TEXT,
    decider_id TEXT,
    decided_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
 INSERT INTO store_floor VALUES (33, 33);",
// 34: the definition a lần chạy ran under (IKE-338, docs/v2-agent-definitions-spec.md 14.2). NULL for a run of a Role with no record and for every
// row made before. It RAISES the floor to 34: a run's snapshot now holds the ceiling that a resume enforces, and an older host would resume without
// it (rule above MIGRATIONS).
"ALTER TABLE executions ADD COLUMN agent_id TEXT;
 ALTER TABLE executions ADD COLUMN agent_version INTEGER;
 INSERT INTO store_floor VALUES (34, 34);",
// 35: the Đội and the departments (IKE-339, docs/v2-agent-definitions-spec.md 16.2). An Đội names its lead, its members (a sorted JSON array of
// agent definition ids) and its department by text: no foreign key, as agent_defs. It RAISES the floor to 35 (the EM's ruling, 15.10 D35): an
// older host must not open records it cannot show or protect, and V2-4 and V2-5 put guards on them. A store of the release before gets no row.
"CREATE TABLE teams (
    id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL,
    lead TEXT NOT NULL,
    members TEXT NOT NULL,
    repos TEXT NOT NULL,
    department TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
 CREATE INDEX teams_department ON teams (department);
 CREATE TABLE departments (
    id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL,
    lead TEXT NOT NULL,
    repos TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
 INSERT INTO store_floor VALUES (35, 35);",
// 36: the workflow use of a department (IKE-340, docs/v2-agent-definitions-spec.md 18.2). A use names its department, an Đội or '' , and either an
// ikeTerm workflow with its approved folders (a sorted JSON array of the canonical folders typed) or a repo id and a file name (labels). '' is "none" in
// the four optional columns so the UNIQUE index holds. A run made from a use keeps the use, the department and the Đội as text: no foreign key.
// It RAISES the floor to 36 (D48): a start refusal reads the table (rule above MIGRATIONS).
"CREATE TABLE workflow_uses (
    id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    department TEXT NOT NULL,
    team TEXT NOT NULL,
    workflow TEXT NOT NULL,
    folders TEXT NOT NULL,
    repo TEXT NOT NULL,
    file_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
 CREATE UNIQUE INDEX workflow_uses_one ON workflow_uses (department, workflow, repo, file_name, team);
 ALTER TABLE wf_runs ADD COLUMN use_id TEXT;
 ALTER TABLE wf_runs ADD COLUMN department_id TEXT;
 ALTER TABLE wf_runs ADD COLUMN team_id TEXT;
 INSERT INTO store_floor VALUES (36, 36);",
// 37: the typed assignee of a Việc (IKE-344, docs/v2-agent-definitions-spec.md 20.2). Two nullable columns, no foreign key: a kind word (agent, team,
// use) and an id, both NULL or both set. `assignee` keeps the text an older Desktop reads. It RAISES the floor to 37 (D71): the two delete guards read the
// new columns, which makes them inputs of a link guard, and an older host's text-only edit would leave a typed value that disagrees with the text.
"ALTER TABLE work_items ADD COLUMN assignee_kind TEXT;
 ALTER TABLE work_items ADD COLUMN assignee_id TEXT;
 INSERT INTO store_floor VALUES (37, 37);",
// 38: the limit of headless runs on this host (V3-4, IKE-379, docs/v3-home-operations-spec.md 4D.9). One row, `max` NULL for none. It RAISES the
// floor to 38: it is a ceiling a start is refused by, and an older host would ignore it.
"CREATE TABLE run_limit (id INTEGER PRIMARY KEY CHECK (id = 1), max INTEGER);
 INSERT INTO run_limit (id) VALUES (1);
 INSERT INTO store_floor VALUES (38, 38);",
// 39: the owner's starts that wait for a place (V3-4, IKE-379, docs/v3-home-operations-spec.md 4D.9, D5). A waiting row has its settings and no
// removal time; a removed one keeps ids, times and the reason word only. It RAISES the floor to 39: a start is refused by these rows (a Task has
// one start at a time, a column rule does not start on a Việc that waits), and an older host would ignore them.
"CREATE TABLE run_requests (
   seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, task_id TEXT NOT NULL,
   settings TEXT, asked_at TEXT NOT NULL, removed_at TEXT, reason TEXT,
   CHECK ((removed_at IS NULL) = (settings IS NOT NULL)));
 CREATE UNIQUE INDEX run_requests_waiting ON run_requests (task_id) WHERE removed_at IS NULL;
 INSERT INTO store_floor VALUES (39, 39);",
// 40: the records of headless runs (V3-6, IKE-386, docs/v3-home-operations-spec.md 4F.9): what each lần chạy was to have, the owner's switch
// and the names of the saved tokens; never a word of a record, a path or a token's value. The floor stays 39: no start refusal, decider or
// guard reads these tables, and an older host fences the records as it fences everything at the root of the data folder.
"CREATE TABLE transcripts (execution_id TEXT PRIMARY KEY, state TEXT NOT NULL CHECK (state IN ('kept', 'off', 'runtime', 'unread', 'failed', 'removed')));
 CREATE TABLE transcript_keep (id INTEGER PRIMARY KEY CHECK (id = 1), keep INTEGER NOT NULL CHECK (keep IN (0, 1)));
 INSERT INTO transcript_keep VALUES (1, 1);
 CREATE TABLE token_names (name TEXT PRIMARY KEY);
 INSERT INTO store_floor VALUES (40, 39);",
// 41: check lists and their approval (V4-1, IKE-411, docs/v4-quality-gates-spec.md 11.2). The floor rises: the row holds an approval and a void,
// which an older host would ignore.
"CREATE TABLE check_lists (
   id TEXT PRIMARY KEY,
   repo TEXT NOT NULL UNIQUE,
   repo_made TEXT,
   body TEXT NOT NULL,
   can_fence INTEGER NOT NULL CHECK (can_fence IN (0, 1)),
   approved_hash TEXT,
   approved_by TEXT NOT NULL,
   approved_at TEXT NOT NULL,
   fence_void TEXT);
 INSERT INTO store_floor VALUES (41, 41);",
// 42: the runs of checks (V4-2, IKE-412, docs/v4-quality-gates-spec.md 10.6). The floor rises: a waiting row is a start, and a later step
// closes a Việc by these rows. `name` empty is the preparing command; the unique index makes a second press give the row that is there.
"CREATE TABLE check_runs (
   seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
   repo TEXT NOT NULL, folder TEXT NOT NULL, folder_made TEXT,
   name TEXT NOT NULL,
   command TEXT NOT NULL, approval TEXT NOT NULL,
   by TEXT NOT NULL,
   item_id TEXT, execution_id TEXT,
   state TEXT NOT NULL CHECK (state IN ('waiting','running','passed','failed','timeout','stopped','lost','refused')),
   reason TEXT, fenced INTEGER, no_network INTEGER,
   asked_at TEXT NOT NULL, started_at TEXT, ended_at TEXT, exit_code INTEGER,
   stamp TEXT, changed TEXT CHECK (changed IN ('self','run')), flagged TEXT,
   out_hash TEXT, out_bytes INTEGER, out_tail TEXT);
 CREATE UNIQUE INDEX check_runs_open ON check_runs (folder, name) WHERE state IN ('waiting','running');
 CREATE INDEX check_runs_of ON check_runs (folder, name, seq);
 INSERT INTO store_floor VALUES (42, 42);",
// 43: what checks by themselves, in a workflow and before "Xong" need (V4-4 to V4-6, docs/v4-quality-gates-spec.md 13.4). The floor rises:
// only a host that knows a stage's checks and `pressed` may open the store. `pressed`: the owner pressed for the
// row, as for every row there is (V4-2 makes rows on a press only). `stop_asked`: the owner pressed "Dừng" on a row that waited or ran.
// A host that died before writing a running row's end reads it as stopped, not lost, and a stopped preparing command is not run again for
// what was asked before its end. `cwd`: the folder a lần chạy was started in.
"ALTER TABLE wf_run_stages ADD COLUMN checks TEXT;
 ALTER TABLE check_runs ADD COLUMN pressed INTEGER NOT NULL DEFAULT 0;
 UPDATE check_runs SET pressed = 1;
 ALTER TABLE check_runs ADD COLUMN stop_asked INTEGER NOT NULL DEFAULT 0;
 ALTER TABLE executions ADD COLUMN cwd TEXT;
 INSERT INTO store_floor VALUES (43, 43);",
// 44: graphs, and the result of a stage's condition (V5-1 and V5-6, docs/v5-run-canvas-spec.md 16.3). The floor rises, one way: an older host
// would give the name of a graph to a stage chain, delete a Role a graph uses, and read a passed-over stage as a failed one.
"CREATE TABLE wf_graphs (
   id TEXT PRIMARY KEY,
   name TEXT NOT NULL COLLATE NOCASE UNIQUE,
   json TEXT NOT NULL,
   updated_at TEXT NOT NULL);
 ALTER TABLE wf_run_stages ADD COLUMN condition TEXT;
 INSERT INTO store_floor VALUES (44, 44);",
// 45: a step that is tried again (V5-7, docs/v5-run-canvas-spec.md 17.3). The floor rises, one way: an older host would not count the
// retries, nor read a step that waits. `retry`: which automatic retry a lần chạy is, NULL for a start somebody or a run made. `gone`: 1 once
// the host has confirmed that all that descends from it has ended. `retry_wait`: the wait of a step that is `running`. `restarted`: the run
// went on by itself after a restart.
"ALTER TABLE executions ADD COLUMN retry INTEGER;
 ALTER TABLE executions ADD COLUMN gone INTEGER;
 ALTER TABLE wf_run_steps ADD COLUMN retry_wait TEXT;
 ALTER TABLE wf_runs ADD COLUMN restarted INTEGER NOT NULL DEFAULT 0;
 INSERT INTO store_floor VALUES (45, 45);"];

/// The record of one lần chạy that ended, made in the transaction that ends it (`execution_update`): the same rows as step 30's back-fill, for
/// one lần chạy. One row per lần chạy id: a second end write adds nothing. `?1` is the lần chạy.
const COUNT_ENDED: &str = "INSERT INTO item_costs (execution_id, item_id, root, usd, costed)
    SELECT e.id,
           COALESCE(t.work_item_id,
             (SELECT r.work_item_id FROM wf_runs w JOIN tasks r ON r.id = w.task_id WHERE w.id = t.run_id),
             (SELECT r.work_item_id FROM plans p JOIN tasks r ON r.id = p.task_id WHERE p.id = t.plan_id)),
           COALESCE((SELECT w.task_id FROM wf_runs w WHERE w.id = t.run_id), (SELECT p.task_id FROM plans p WHERE p.id = t.plan_id), t.id),
           CASE WHEN e.cost_usd >= 0 AND e.cost_usd <= 10000 THEN e.cost_usd ELSE 0 END,
           e.cost_usd IS NOT NULL
      FROM executions e JOIN tasks t ON t.id = e.task_id
     WHERE e.id = ?1 AND e.observed IN ('exited', 'lost')
    ON CONFLICT(execution_id) DO NOTHING";

/// Data folders whose cost record is made to fail, by the real path of their `host.db` (tests only).
#[cfg(test)]
static FAILING_COUNT: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

/// The steps, for the tests that open a store as a host of fewer steps would (docs/v1-2-audit-spec.md 9.7).
#[cfg(test)]
pub(crate) fn migrations() -> &'static [&'static str] {
    MIGRATIONS
}

const TITLE_MAX: usize = 200;
/// The prompt is held to what one reply can always carry: a frame is at most 1 MiB, and JSON writes a control byte as six characters.
pub const PROMPT_MAX: usize = 128 * 1024;
/// What a path, a link or a Claude session id may take: a Task and its Executions are answered whole in one frame.
pub const PATH_MAX: usize = 4096;
pub const LINK_MAX: usize = 512;
pub const SESSION_MAX: usize = 128;
const RUNTIME_MAX: usize = 32;
const FAILURE_MAX: usize = 200;
/// How many tool names an Execution keeps as refused, and how long one may be.
const DENIED_MAX: usize = 64;
const TOOL_NAME_MAX: usize = 128;

pub struct Store {
    conn: Mutex<Connection>,
    dir: std::path::PathBuf,
    /// The log was not emptied, something was reading it: asked again within seconds (`empty_log_if_owed`).
    log_owed: std::sync::atomic::AtomicBool,
    /// Tests: makes `guard_stopped` fail, as a store that cannot be read would (V1-7). The stop's own writes do not look at it.
    #[cfg(test)]
    guard_fails: std::sync::atomic::AtomicBool,
    /// Tests: `automatic_guard` (the owner's read of the state) fails, while the stop's own writes work.
    #[cfg(test)]
    guard_row_fails: std::sync::atomic::AtomicBool,
}

/// What to change on an Execution; `None` leaves a field as it is.
#[derive(Default, Debug, Clone)]
pub struct ExecutionPatch {
    pub desired: Option<ExecutionDesired>,
    pub observed: Option<ExecutionObserved>,
    pub claude_session: Option<String>,
    pub runtime_session: Option<String>,
    pub cost_usd: Option<f64>,
    pub turns: Option<u32>,
    /// Kept to 16 KiB (cut with a mark).
    pub result: Option<String>,
    /// Replaces the list; kept to 64 names of 128 bytes.
    pub denied: Option<Vec<String>>,
    pub outcome: Option<RunOutcome>,
    /// Kept to 200 bytes.
    pub failure: Option<String>,
    pub limit_kind: Option<String>,
    pub limit_resets_at: Option<String>,
    pub run_phase: Option<RunPhase>,
    /// The run has ended: it is doing nothing now (a `None` phase leaves the field, this empties it).
    pub clear_phase: bool,
    pub ended_at: Option<String>,
    pub exit_code: Option<i32>,
}

pub fn db_path(dir: &Path) -> PathBuf {
    dir.join("host.db")
}

/// For a test that looks for a text in the store: the bytes of every file of it (`-wal` too), then every text and blob of
/// every table, read by SQL, so that a value which lies on more than one page is whole.
#[cfg(test)]
pub(crate) fn searchable_store(dir: &Path) -> Vec<u8> {
    let path = db_path(dir);
    // the files first: a connection that is the last to close folds the `-wal` into the database
    let mut all = std::fs::read(&path).expect("the store is there");
    for end in ["-wal", "-shm"] {
        let mut name = path.clone().into_os_string();
        name.push(end);
        all.extend(std::fs::read(name).unwrap_or_default());
    }
    let c = Connection::open(&path).unwrap();
    let tables: Vec<String> = c.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").unwrap().query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect();
    for table in tables {
        let mut st = c.prepare(&format!("SELECT * FROM \"{table}\"")).unwrap();
        let columns = st.column_count();
        let mut rows = st.query([]).unwrap();
        while let Some(row) = rows.next().unwrap() {
            for i in 0..columns {
                if let rusqlite::types::ValueRef::Text(b) | rusqlite::types::ValueRef::Blob(b) = row.get_ref(i).unwrap() {
                    all.extend_from_slice(b);
                    all.push(0);
                }
            }
        }
    }
    all
}

pub(super) fn new_id(prefix: &str) -> Result<String, String> {
    let mut b = [0u8; 6];
    // "host.db" first: `from_store` in tasks.rs takes the host's own failures for `internal`, not for the asker's fault.
    getrandom::fill(&mut b).map_err(|e| format!("host.db: no random id: {e}"))?;
    Ok(format!("{prefix}-{}", b.iter().map(|x| format!("{x:02x}")).collect::<String>()))
}

/// A stage of a new run: its id and name, whether it is manual, and `(step id, role id)` for each step.
pub struct RunStageSeed {
    pub id: String,
    pub name: String,
    pub manual: bool,
    pub steps: Vec<(String, String)>,
}

/// Who decided that work starts, set by the host from the path a command came in by, never by a client (IKE-223).
#[derive(Debug, Clone, PartialEq)]
pub struct Decider {
    /// `desktop`, `rule:<id>`, `discord`, `phone:<device id>`, `extension:<id>` or `plan:<id>`.
    pub by: String,
    /// The queue a proposal waited in before someone approved it, if it did.
    pub origin: Option<String>,
}

impl Decider {
    pub fn desktop() -> Self {
        Decider { by: crate::host_proto::msg::CLIENT_DESKTOP.into(), origin: None }
    }
    pub fn by(by: impl Into<String>) -> Self {
        Decider { by: by.into(), origin: None }
    }
}

/// `items::link_in` for the tests of `tasks/`, which cannot reach it.
#[cfg(test)]
pub(in crate::host) fn link_in_for_tests(tx: &rusqlite::Transaction, item_id: &str, task_id: &str, by: &str, decider_id: &str, s: &Signer) -> Result<(), String> {
    items::link_in(tx, item_id, task_id, by, decider_id, s)
}

/// What `wfrun_create` keeps: `stages` is `(stage id, name, [(step id, role id)])` in order.
pub struct NewRun<'a> {
    pub workflow_id: &'a str,
    pub name: &'a str,
    /// The workflow and the roles as JSON, as they were when the run began.
    pub snapshot: &'a str,
    pub task_id: &'a str,
    pub ticket: &'a str,
    pub decided_by: &'a str,
    pub origin: Option<&'a str>,
    /// How the steps run, as JSON (`RunSettings`); never env, account or the Grant.
    pub settings: &'a str,
    pub stages: &'a [RunStageSeed],
}

const RUN_SELECT: &str = "SELECT id, workflow_id, name, task_id, state, ticket, created_at, ended_at, decided_by, trace, settings,
    (SELECT COUNT(*) FROM wf_run_stages WHERE run_id = wf_runs.id AND state = 'succeeded'), (SELECT COUNT(*) FROM wf_run_stages WHERE run_id = wf_runs.id), origin, end_reason, use_id, department_id, team_id,
    (SELECT checks FROM wf_run_stages WHERE run_id = wf_runs.id AND state = 'failed' AND checks IS NOT NULL ORDER BY ord LIMIT 1),
    (SELECT json_group_array(condition) FROM wf_run_stages WHERE run_id = wf_runs.id AND state = 'skipped' AND typeof(condition) = 'text') FROM wf_runs";

/// "Passed over" is one test everywhere (16.3): skipped, and the stored result says the condition did not hold. A text that cannot be read
/// counts as one that held.
fn passed_over(state: StepState, condition: Option<&str>) -> bool {
    state == StepState::Skipped && condition.and_then(|t| serde_json::from_str::<ConditionResult>(t).ok()).is_some_and(|c| !c.holds)
}

/// The stages a gate has to name (16.7), of the stages before its own as `GATE_SELECT` gives them: those passed over after the nearest one
/// that had a gate of its own.
fn gate_passed_over(before: &str) -> Vec<PassedOver> {
    let mut before: Vec<(i64, String, String, Option<String>, bool)> = serde_json::from_str(before).unwrap_or_default();
    before.sort_by_key(|s| s.0);
    let mut named: Vec<PassedOver> = before.into_iter().rev().take_while(|s| !s.4).filter(|s| StepState::parse(&s.2).is_some_and(|state| passed_over(state, s.3.as_deref())))
        // only the fact of findings comes to a number (16.6)
        .map(|s| PassedOver { reported: s.3.and_then(|t| serde_json::from_str::<ConditionResult>(&t).ok()).is_some_and(|c| c.count.is_some()), name: s.1 })
        .collect();
    named.reverse();
    named
}

/// The progress of a row of `RUN_SELECT`; none for a run with no stages.
fn run_progress(r: &Row) -> rusqlite::Result<Option<RunProgress>> {
    let skipped: Vec<String> = serde_json::from_str(&r.get::<_, String>(19)?).unwrap_or_default();
    let passed = skipped.iter().filter(|c| passed_over(StepState::Skipped, Some(c))).count() as u32;
    Ok(Some(RunProgress { done: r.get::<_, u32>(11)? + passed, total: r.get(12)? }).filter(|p| p.total > 0))
}

fn run_row(r: &Row) -> rusqlite::Result<WorkflowRun> {
    let trace: String = r.get(9)?;
    let settings: Option<String> = r.get(10)?;
    Ok(WorkflowRun {
        id: r.get(0)?,
        workflow_id: r.get(1)?,
        name: r.get(2)?,
        task_id: r.get(3)?,
        state: word(r, 4, RunState::parse)?,
        ticket: r.get(5)?,
        created_at: r.get(6)?,
        ended_at: r.get(7)?,
        decided_by: r.get(8)?,
        origin: r.get(13)?,
        end_reason: r.get(14)?,
        workflow_use: r.get(15)?,
        department: r.get(16)?,
        team: r.get(17)?,
        trace: serde_json::from_str(&trace).map_err(|e| rusqlite::Error::FromSqlConversionFailure(9, rusqlite::types::Type::Text, e.into()))?,
        // a value that does not read is as good as none: the run shows "not recorded"
        settings: settings.and_then(|s| serde_json::from_str(&s).ok()),
        // a passed-over stage is done with
        progress: run_progress(r)?,
        node: None,
        stages: vec![],
        failed_checks: match r.get::<_, String>(4)?.as_str() {
            "failed" => checks::stage_failed(r.get(18)?),
            _ => vec![],
        },
    })
}

/// `PRAGMA application_id` of a store whose files hold only current rows: it was made by a build that zeroes what it frees, or it was
/// rewritten since. A delete of a run sets it back to 0: the store is then owed a rewrite.
const SCRUBBED: i64 = 0x696B_5401;
/// How many decided proposals that made no run are kept.
const DECIDED_KEPT: i64 = 200;
/// Above this the store is rewritten only at start: the rewrite holds the store, and a command-line stop waits 5 s for the file.
/// 200 MB took 2 s on a fast disk: this size leaves room for a disk close to ten times as slow.
const HOURLY_REWRITE_MOST: u64 = 50_000_000;
/// Above this it is not rewritten at all: a call waits 20 s for its answer, and this size fits that on a disk ten times as slow. Past
/// about 50 MB on such a disk, `stop-automatic` from the command line may get no answer within its 5 s while the rewrite at start goes
/// on: nothing runs then, so it has nothing to stop.
const START_REWRITE_MOST: u64 = 150_000_000;
/// What runs, or will start by itself: an Execution, a check, a start that waits for a place, a step, and a run that goes on to its next
/// step, and a Plan in the same way. A run or a Plan that waits for a person (a gate, a stage done by hand) with no step that runs is
/// none of these.
const BUSY: &str = "SELECT EXISTS (SELECT 1 FROM executions WHERE observed IN ('starting', 'running'))
    OR EXISTS (SELECT 1 FROM check_runs WHERE state IN ('waiting', 'running'))
    OR EXISTS (SELECT 1 FROM run_requests WHERE removed_at IS NULL)
    OR EXISTS (SELECT 1 FROM wf_run_steps p JOIN wf_runs w ON w.id = p.run_id WHERE p.state = 'running' AND w.state = 'running')
    OR EXISTS (SELECT 1 FROM wf_runs w WHERE w.state = 'running'
        AND NOT EXISTS (SELECT 1 FROM gates g WHERE g.run_id = w.id AND g.state = 'pending')
        AND NOT EXISTS (SELECT 1 FROM wf_run_stages t WHERE t.run_id = w.id AND t.manual AND t.state = 'running'))
    OR EXISTS (SELECT 1 FROM plans p WHERE p.state IN ('approved', 'running')
        AND NOT EXISTS (SELECT 1 FROM gates g JOIN tasks k ON k.id = g.task_id WHERE k.plan_id = p.id AND g.state = 'pending'))";
/// How long a statement waits for the file (what the driver sets), and how long emptying the log does: it is asked again soon.
const STORE_WAIT: std::time::Duration = std::time::Duration::from_secs(5);
const LOG_WAIT: std::time::Duration = std::time::Duration::from_millis(100);

/// The body of `wfrun_delete`, in the caller's transaction. Children go first: the foreign keys are on and none cascades.
fn delete_run(tx: &rusqlite::Transaction, id: &str) -> Result<bool, String> {
    let Some(root) = tx.query_row("SELECT task_id FROM wf_runs WHERE id = ?1 AND state != 'running'", [id], |r| r.get::<_, String>(0)).optional().map_err(db_err)? else {
        return if tx.query_row("SELECT 1 FROM wf_runs WHERE id = ?1", [id], |_| Ok(())).optional().map_err(db_err)?.is_some() { Err(format!("run {id} is going")) } else { Ok(false) };
    };
    let mut tasks: Vec<String> = {
        let mut st = tx.prepare("SELECT id FROM tasks WHERE run_id = ?1").map_err(db_err)?;
        let rows = st.query_map([id], |r| r.get(0)).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)?
    };
    let root_id = root.clone();
    tasks.push(root);
    for t in &tasks {
        let going: i64 = tx.query_row("SELECT COUNT(*) FROM executions WHERE task_id = ?1 AND observed IN ('starting', 'running')", [t], |r| r.get(0)).map_err(db_err)?;
        if going > 0 {
            return Err(format!("run {id} still has an Execution that has not ended"));
        }
    }
    // the proposal that made the run (or a Task of it), and those its agents asked, hold a copy of its words: the copy goes with the run,
    // the row and what became of it stay. One that still waits is left whole
    for of in std::iter::once(id).chain(tasks.iter().map(String::as_str)) {
        tx.execute("UPDATE api_requests SET body = '{}' WHERE state <> 'pending' AND (result = ?1 OR token_id = ?2)", params![of, format!("{AGENT_PREFIX}{of}")]).map_err(db_err)?;
    }
    // the one thing a deletion keeps (IKE-308): the newest pull request address of the chain, on the Việc it is linked to now. The cost needs
    // nothing: `item_costs` is not touched here.
    items::item_pr_keep_in(tx, &root_id, &tasks)?;
    for t in &tasks {
        tx.execute("DELETE FROM executions WHERE task_id = ?1", [t]).map_err(db_err)?;
        tx.execute("DELETE FROM gates WHERE task_id = ?1", [t]).map_err(db_err)?;
        tx.execute("DELETE FROM plan_steps WHERE plan_id IN (SELECT id FROM plans WHERE task_id = ?1)", [t]).map_err(db_err)?;
        tx.execute("UPDATE tasks SET plan_id = NULL WHERE plan_id IN (SELECT id FROM plans WHERE task_id = ?1)", [t]).map_err(db_err)?;
        tx.execute("DELETE FROM plans WHERE task_id = ?1", [t]).map_err(db_err)?;
    }
    for table in ["wf_run_steps", "wf_run_stages"] {
        tx.execute(&format!("DELETE FROM {table} WHERE run_id = ?1"), [id]).map_err(db_err)?;
    }
    tx.execute("DELETE FROM wf_runs WHERE id = ?1", [id]).map_err(db_err)?;
    for t in &tasks {
        tx.execute("DELETE FROM tasks WHERE id = ?1", [t]).map_err(db_err)?;
    }
    // in the same transaction: the store is owed a rewrite
    tx.pragma_update(None, "application_id", 0).map_err(db_err)?;
    Ok(true)
}

/// The audit row of a decision of group B (docs/v1-2-audit-spec.md 9.2), made inside the decision's transaction: ids and the closed lists only,
/// never a title, a note or a path. `item_id` is the Việc of the Task, by the same SQL as `item_of_task`.
fn b_row(tx: &Connection, kind: &str, by: &str, target_kind: &str, target: &str, task: Option<&str>) -> Result<NewRow, String> {
    let item_id = match task {
        Some(t) => items::item_of_task_in(tx, t)?,
        None => None,
    };
    Ok(NewRow { task_id: task.map(String::from), item_id, ..NewRow::new(kind, &crate::host::audit::actor(by), None, target_kind, target) })
}

/// Whether the latest run of the Task of the row `tasks` has ended with success, as `observe` reads it. A column of a query on `tasks`.
const LATEST_SUCCEEDED: &str = "COALESCE((SELECT e.observed = 'exited' AND (e.outcome = 'succeeded' OR (e.outcome IS NULL AND e.exit_code = 0)) \
    FROM executions e WHERE e.task_id = tasks.id ORDER BY e.attempt DESC LIMIT 1), 0)";

/// `task_cancel_unless_succeeded` on a connection the caller holds.
fn cancel_unless_succeeded_in(c: &Connection, id: &str) -> Result<bool, String> {
    let sql = format!("UPDATE tasks SET desired = 'cancelled', observed = 'cancelled', updated_at = ?2 WHERE id = ?1 AND NOT {LATEST_SUCCEEDED}");
    Ok(c.execute(&sql, params![id, now_iso()]).map_err(db_err)? > 0)
}

/// The row of a gate decided (GT2, GT3): the outcome is the state it went to.
fn gate_audit(tx: &rusqlite::Transaction, id: &str, state: GateState, by: &str, s: &Signer) -> Result<(), String> {
    let (task, execution): (String, Option<String>) = tx.query_row("SELECT task_id, execution_id FROM gates WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?;
    let row = NewRow {
        execution_id: execution,
        from_state: Some("pending".into()),
        to_state: Some(state.as_str().into()),
        outcome: Some(state.as_str().into()),
        ..b_row(tx, "gate.decided", by, "gate", id, Some(&task))?
    };
    append(tx, &row, s)
}

/// The Task of the step row `step` (a name of `wf_run_steps` in the statement) in the round its stage is in.
fn step_task(step: &str) -> String {
    format!(
        "(SELECT id FROM tasks WHERE run_id = {step}.run_id AND run_stage = {step}.stage AND run_step = {step}.step
              AND run_round = (SELECT round FROM wf_run_stages WHERE run_id = {step}.run_id AND stage = {step}.stage))"
    )
}

/// Whether the wait of the step row `step` fits: it is for the lần chạy after the newest one of the Task `task`. One that does not is void.
fn wait_fits(step: &str, task: &str) -> String {
    format!(
        "COALESCE(CASE WHEN json_valid({step}.retry_wait) THEN json_extract({step}.retry_wait, '$.attempt') END
              = (SELECT MAX(attempt) FROM executions WHERE task_id = {task}) + 1, 0)"
    )
}

/// The automatic retries of the run `?1`: those made, and those the steps other than (`?2`, `?3`) wait for.
const RETRIES_TAKEN: &str = "((SELECT COUNT(*) FROM executions e JOIN tasks t ON t.id = e.task_id WHERE t.run_id = ?1 AND e.retry IS NOT NULL)
    + (SELECT COUNT(*) FROM wf_run_steps w WHERE w.run_id = ?1 AND w.retry_wait IS NOT NULL AND NOT (w.stage = ?2 AND w.step = ?3)))";
/// The most automatic retries of one run over its whole life (17.2).
pub(in crate::host) const RETRIES_PER_RUN: u32 = 10;

/// Why `execution_create_as` did not make a retry. `VOID`: the wait is not there or no longer fits, so the pass reads what stands there now.
/// `UNSURE`: it is not confirmed that the attempt before has ended with all it started. `SPENT`: the step or the run has no retry left.
pub(in crate::host) const RETRY_VOID: &str = "the wait of this step is not there any more";
pub(in crate::host) const RETRY_UNSURE: &str = "it is not confirmed that the attempt before has ended";
pub(in crate::host) const RETRY_SPENT: &str = "there is no retry left";

/// What a retry is made with (17.3). `number`: which automatic retry of the step it is, from 1. `by`: who the start counts as.
pub(in crate::host) struct RetryStart<'a> {
    pub run: &'a str,
    pub stage: &'a str,
    pub step: &'a str,
    pub number: u32,
    pub by: &'a str,
    pub signer: &'a Signer,
}

/// The policy of a step as the run's snapshot holds it; `None`: it has none, or the snapshot cannot be read.
fn policy_of(c: &Connection, run: &str, stage: &str, step: &str) -> Result<Option<Retry>, String> {
    let snapshot: Option<String> = c.query_row("SELECT snapshot FROM wf_runs WHERE id = ?1", [run], |r| Ok(cell_text(r, 0).flatten())).optional().map_err(db_err)?.flatten();
    let of = |text: String| {
        let mut kept: serde_json::Value = serde_json::from_str(&text).ok()?;
        let workflow: Workflow = serde_json::from_value(kept.get_mut("workflow")?.take()).ok()?;
        workflow.stages.into_iter().find(|s| s.id == stage)?.steps.into_iter().find(|p| p.id == step)?.retry.filter(crate::host::workflow::retry_fits)
    };
    Ok(snapshot.and_then(of))
}

/// In the transaction that makes the lần chạy: whether the retry `r` may be made for `task`, asked of what the store holds now. Answers the
/// number of the newest lần chạy and how it ended.
fn retry_due(c: &Connection, r: &RetryStart, task: &str) -> Result<(u32, String), String> {
    let wait: Option<u32> = c
        .query_row(
            &format!(
                "SELECT json_extract(p.retry_wait, '$.attempt') FROM wf_run_steps p JOIN wf_runs w ON w.id = p.run_id
                  WHERE p.run_id = ?1 AND p.stage = ?2 AND p.step = ?3 AND p.state = 'running' AND w.state = 'running' AND {} = ?4 AND {}",
                step_task("p"),
                wait_fits("p", "?4"),
            ),
            params![r.run, r.stage, r.step, task],
            |row| row.get(0),
        )
        .optional()
        .map_err(db_err)?;
    let newest: Option<(u32, String, Option<i64>, Option<u32>)> = c
        .query_row("SELECT attempt, COALESCE(outcome, observed), gone, retry FROM executions WHERE task_id = ?1 ORDER BY attempt DESC LIMIT 1", [task], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)))
        .optional()
        .map_err(db_err)?;
    let (Some(_), Some((attempt, ended, gone, done))) = (wait, newest) else { return Err(RETRY_VOID.into()) };
    if r.number != done.unwrap_or(0).saturating_add(1) {
        return Err(RETRY_VOID.into());
    }
    if gone != Some(1) {
        return Err(RETRY_UNSURE.into());
    }
    let taken: u32 = c.query_row(&format!("SELECT {RETRIES_TAKEN}"), params![r.run, r.stage, r.step], |row| row.get(0)).map_err(db_err)?;
    if taken >= RETRIES_PER_RUN || policy_of(c, r.run, r.stage, r.step)?.is_none_or(|p| r.number > p.extra) {
        return Err(RETRY_SPENT.into());
    }
    switch::refuse_in(c, r.by)?;
    Ok((attempt, ended))
}

fn wfrun_load(c: &Connection, id: &str) -> Result<Option<WorkflowRun>, String> {
    let Some(mut run) = c.query_row(&format!("{RUN_SELECT} WHERE id = ?1"), [id], run_row).optional().map_err(db_err)? else { return Ok(None) };
    let mut stages = c.prepare("SELECT stage, name, state, note, round, manual, checks, condition FROM wf_run_stages WHERE run_id = ?1 ORDER BY ord").map_err(db_err)?;
    let mut steps = c
        .prepare(
            &format!(
                "SELECT step, role, state, note, {task}, retry_wait FROM wf_run_steps WHERE run_id = ?1 AND stage = ?2 ORDER BY ord",
                task = step_task("wf_run_steps"),
            ),
        )
        .map_err(db_err)?;
    // the rest of the stage's fix loop (IKE-389): the steps of the rounds before, and every fixer (`engine::FIXER`), which is no step
    let mut loops = c.prepare(&format!("SELECT run_step, run_round, id FROM tasks WHERE run_id = ?1 AND run_stage = ?2 AND (run_step = '{FIXER}' OR run_round < ?3) AND run_step <> '{CHECK_FIXER}' ORDER BY run_round, rowid")).map_err(db_err)?;
    // a check fixer (V4-4) has its own numbers and does not move the round
    let mut fixers = c.prepare(&format!("SELECT id FROM tasks WHERE run_id = ?1 AND run_stage = ?2 AND run_step = '{CHECK_FIXER}' ORDER BY run_round, rowid")).map_err(db_err)?;
    let heads = stages
        .query_map([id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, word(r, 2, StepState::parse)?, r.get::<_, Option<String>>(3)?, r.get::<_, u32>(4)?, r.get::<_, bool>(5)?, r.get::<_, Option<String>>(6)?, cell_text(r, 7).flatten())))
        .map_err(db_err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(db_err)?;
    for (stage, name, state, note, round, manual, asked, condition) in heads {
        let list = steps
            .query_map(params![id, stage], |r| Ok(RunStep { id: r.get(0)?, role: r.get(1)?, state: word(r, 2, StepState::parse)?, note: r.get(3)?, task: r.get(4)?, retry: cell_text(r, 5).flatten().and_then(|kept| serde_json::from_str(&kept).ok()) }))
            .map_err(db_err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_err)?;
        let mut list = list;
        for step in &mut list {
            // a wait that no longer fits is void. Asked only of a step that has one.
            if step.retry.is_some() {
                let fits = format!("SELECT {} FROM wf_run_steps WHERE run_id = ?1 AND stage = ?2 AND step = ?3", wait_fits("wf_run_steps", &step_task("wf_run_steps")));
                if !c.query_row(&fits, params![id, stage, step.id], |r| r.get::<_, bool>(0)).map_err(db_err)? {
                    step.retry = None;
                }
            }
            if let Some(wait) = &mut step.retry {
                // the row keeps no number of seconds: it is the policy's, or the most there is when that cannot be read
                wait.wait = policy_of(c, id, &stage, &step.id)?.map_or(crate::host::workflow::RETRY_WAIT_MAX, |p| p.wait);
            }
        }
        let loop_tasks = loops
            .query_map(params![id, stage, round], |r| Ok(LoopTask { step: r.get(0)?, round: r.get(1)?, task: r.get(2)? }))
            .map_err(db_err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_err)?;
        let check_fixes = fixers.query_map(params![id, stage], |r| r.get(0)).map_err(db_err)?.collect::<Result<Vec<String>, _>>().map_err(db_err)?;
        let checks = checks::stage_checks(c, asked)?;
        run.stages.push(RunStage { id: stage, name, state, round, manual, note, steps: list, loop_tasks, checks, check_fixes, passed_over: passed_over(state, condition.as_deref()), condition: condition.and_then(|t| serde_json::from_str(&t).ok()) });
    }
    Ok(Some(run))
}

fn api_token_row(r: &Row) -> rusqlite::Result<ApiToken> {
    let scopes: String = r.get(2)?;
    Ok(ApiToken { id: r.get(0)?, name: r.get(1)?, scopes: scopes.split_whitespace().map(String::from).collect(), created_at: r.get(3)?, last_used_at: r.get(4)? })
}

const API_REQUEST_SELECT: &str = "SELECT id, token_id, token_name, kind, body, state, result, reason, created_at, decided_at FROM api_requests";

fn api_request_row(r: &Row) -> rusqlite::Result<ApiRequest> {
    let body: String = r.get(4)?;
    Ok(ApiRequest {
        id: r.get(0)?,
        token_id: r.get(1)?,
        token_name: r.get(2)?,
        kind: r.get(3)?,
        body: serde_json::from_str(&body).unwrap_or_default(),
        state: r.get(5)?,
        result: r.get(6)?,
        reason: r.get(7)?,
        created_at: r.get(8)?,
        decided_at: r.get(9)?,
    })
}

fn parse_json<T: serde::de::DeserializeOwned>(json: &str) -> Result<T, String> {
    serde_json::from_str(json).map_err(|e| format!("host.db holds a role or workflow it cannot read: {e}"))
}

fn db_err(e: rusqlite::Error) -> String {
    format!("database: {e}")
}

/// The pseudo token the phone bot's proposals are filed under (it is no row of `api_tokens`).
pub const PHONE_TOKEN: &str = "phone-bot";
/// The source of a proposal a host monitor made: `monitor:<id>` (IKE-207).
pub const MONITOR_PREFIX: &str = "monitor:";
/// A proposal made on the phone page is filed under `phone-web:<device id>`: revoking the phone rejects what it asked.
pub const PHONE_WEB_PREFIX: &str = "phone-web:";
/// Sub-tasks an agent proposed are filed under `agent:<task id>`, the Task whose run proposed them (P9 C3).
pub const AGENT_PREFIX: &str = "agent:";

/// The notes a repo keeps at most (IKE-242).
pub const NOTES_MAX: usize = 50;

/// One run as `eval.stats` reads it (`eval_rows`).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct EvalRow {
    pub execution: String,
    pub observed: String,
    pub outcome: Option<String>,
    pub attempt: u32,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub cost_usd: Option<f64>,
    pub turns: Option<u32>,
    pub denied: Vec<String>,
    pub model: Option<String>,
    /// The workflow run, stage and step the run's Task is for; none for a plain task.
    pub run: Option<String>,
    pub stage: Option<String>,
    pub step: Option<String>,
    /// The step's role; none for a fixer (`.fix`) and a plain task.
    pub role: Option<String>,
    pub workflow: Option<String>,
    pub workflow_name: Option<String>,
    /// How the workflow run was started (`RunSettings` JSON); none before the host kept it.
    pub settings: Option<String>,
}

/// Who a proposal of a phone is filed under: the Discord bot, or one phone of the page.
pub struct Owner<'a> {
    pub id: &'a str,
    pub name: &'a str,
}

pub const DISCORD: Owner<'static> = Owner { id: PHONE_TOKEN, name: "Phone bot" };

/// A phone paired with the phone page.
#[derive(Debug, Clone, PartialEq)]
pub struct PhoneDevice {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub last_seen: Option<String>,
}

/// The phone page's switch, and the `*.ts.net` name `tailscale serve` gives it.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct PhoneWebRow {
    pub enabled: bool,
    pub ts_name: Option<String>,
    /// It listens on the home network too (plain http), as well as on 127.0.0.1.
    pub lan: bool,
}

/// What approving from the phone page needs: the PIN as a salted SHA-256, the wrong tries, and the home network address approving is
/// allowed from (none: only through the loopback port).
#[derive(Debug, Clone, PartialEq, Default)]
pub struct PhoneWebPin {
    pub hash: Option<String>,
    pub salt: Option<String>,
    pub wrong: u32,
    pub lan_approve_ip: Option<String>,
}

/// The phone bot's one paired account.
#[derive(Debug, Clone, PartialEq)]
pub struct PhoneRow {
    pub user_id: String,
    pub channel_id: String,
    pub last_id: Option<String>,
    pub enabled: bool,
}

/// Why `Store::open_existing` did not open the store (V1-7 P4). `Failed` carries no text: the store's own words may name a path.
#[derive(Debug, PartialEq, Eq)]
pub enum OpenRefused {
    /// No `host.db` in the folder (or no folder).
    Missing,
    /// A store of an older build: it is not migrated here.
    Older,
    /// A store of a newer build: not opened, not touched.
    Newer,
    /// `host.db` belongs to another user than the one running (Unix: the `sudo` case).
    #[cfg(unix)]
    NotOwner,
    /// It cannot be read as a store.
    Failed,
}

// Tests: the user id the owner of `host.db` is compared with (a test does not chown a file); per thread, as the tests run side by side.
#[cfg(all(unix, test))]
thread_local! {
    pub(crate) static EFFECTIVE_UID: std::cell::Cell<Option<u32>> = const { std::cell::Cell::new(None) };
}

#[cfg(unix)]
fn effective_uid() -> u32 {
    #[cfg(test)]
    if let Some(uid) = EFFECTIVE_UID.with(|c| c.get()) {
        return uid;
    }
    // SAFETY: `geteuid` takes nothing and cannot fail.
    unsafe { libc::geteuid() }
}

/// Whether the user running owns `host.db` of `dir` (Unix). An error is a file that cannot be looked at.
#[cfg(unix)]
pub(crate) fn owns_db(dir: &Path) -> Result<bool, String> {
    use std::os::unix::fs::MetadataExt;
    std::fs::metadata(db_path(dir)).map(|m| m.uid() == effective_uid()).map_err(|e| format!("host.db: {e}"))
}

/// The steps of a host one release ahead of this build: the real ones and one more that adds a table with one row, a nullable column on
/// `tasks` and a floor record that this build meets (the count of its own steps). The step text is leaked: tests only.
#[cfg(test)]
pub(crate) fn steps_one_ahead() -> Vec<&'static str> {
    let n = MIGRATIONS.len();
    let sql = format!("CREATE TABLE extra_things (v TEXT); INSERT INTO extra_things VALUES ('made'); ALTER TABLE tasks ADD COLUMN extra_note TEXT; INSERT INTO store_floor VALUES ({}, {n});", n + 1);
    let mut steps = MIGRATIONS.to_vec();
    steps.push(Box::leak(sql.into_boxed_str()));
    steps
}

/// The steps of the release before this build: all but the last (tests: a store as an older host left it, which `open_existing` refuses).
#[cfg(test)]
pub(crate) fn steps_one_behind() -> Vec<&'static str> {
    MIGRATIONS[..MIGRATIONS.len() - 1].to_vec()
}

/// A store with `done` steps done, opened by a host that knows `known` < `done`: the records of the steps it does not know must all be there
/// (rows with `known < step <= done`, no more and no fewer, so a stray row beyond `done` makes up for nothing), and the highest floor among them
/// must be at most `known`. Anything else, including a table or a value that cannot be read (a floor that is not an integer is no record),
/// is a refusal and nothing is written.
fn floor_allows(conn: &Connection, done: usize, known: usize) -> Result<(), String> {
    let refused = |why: &str| format!("host.db is version {done}, newer than this host knows ({known}): {why}; update ikeTerm");
    let (lo, hi) = (i64::try_from(known).unwrap_or(i64::MAX), i64::try_from(done).unwrap_or(i64::MAX));
    let (count, highest): (i64, Option<i64>) = conn
        .query_row("SELECT COUNT(*), MAX(floor) FROM store_floor WHERE step > ?1 AND step <= ?2 AND typeof(floor) = 'integer'", params![lo, hi], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(|_| refused("its floor record cannot be read"))?;
    if count != hi - lo {
        return Err(refused("a newer step has no floor record"));
    }
    match highest {
        Some(f) if f <= lo => Ok(()),
        Some(f) => Err(refused(&format!("it needs a host that knows {f} steps"))),
        None => Err(refused("a newer step has no floor record")),
    }
}

/// `Store::runs_by` on a connection the caller holds (V1-8: the insert's own compare reads it inside its transaction).
pub(in crate::host) fn runs_by_in(c: &Connection, by: &str, since: &str) -> Result<usize, String> {
    c.query_row("SELECT COUNT(*) FROM wf_runs WHERE decided_by = ?1 AND created_at >= ?2", params![by, since], |r| r.get(0)).map_err(db_err)
}

/// `Store::runs_going_in` on a connection the caller holds.
pub(in crate::host) fn runs_going_in_in(c: &Connection, cwd: &str) -> Result<usize, String> {
    c.query_row("SELECT COUNT(*) FROM wf_runs r JOIN tasks t ON t.id = r.task_id WHERE r.ended_at IS NULL AND t.cwd = ?1", [cwd], |r| r.get(0)).map_err(db_err)
}

/// Commits, after the decision's audit row when there is one: a row that cannot be written undoes the whole.
fn commit_recorded(tx: rusqlite::Transaction, row: Option<(&NewRow, &Signer)>) -> Result<(), String> {
    let Some((n, s)) = row else { return tx.commit().map_err(db_err) };
    if let Err(e) = append(&tx, n, s) {
        drop(tx);
        s.abandon();
        return Err(e);
    }
    commit(tx, s)
}

/// The write of one Role into `wf_roles`: a new one, or the new text of one that is there. The one statement of `wf_apply` and of the save of a Role
/// that has a definition (`store/agent_defs.rs`).
fn wf_role_upsert(c: &Connection, r: &Role, now: &str) -> Result<(), String> {
    let json = serde_json::to_string(r).map_err(|e| e.to_string())?;
    c.execute("INSERT INTO wf_roles (id, json, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at", params![r.id, json, now]).map_err(db_err)?;
    Ok(())
}

impl Store {
    /// A store over an opened connection (the one place the test-only fields are set).
    fn from_conn(conn: Connection, dir: &Path) -> Store {
        Store { conn: Mutex::new(conn), dir: dir.to_path_buf(), log_owed: Default::default(), #[cfg(test)] guard_fails: Default::default(), #[cfg(test)] guard_row_fails: Default::default() }
    }

    /// Opens `host.db` in `dir`, creating it and bringing it up to date. A database made by a newer host is refused, not touched, unless the floor it records is one this host meets (see above `MIGRATIONS`).
    pub fn open(dir: &Path) -> Result<Store, String> {
        Store::open_steps(dir, MIGRATIONS)
    }

    /// `open` over a given step list (the tests build a host that knows more or fewer steps). The rule for a store with more steps done than
    /// `steps` has is in the comment above `MIGRATIONS`; it is frozen once step 28 ships.
    pub(crate) fn open_steps(dir: &Path, steps: &[&str]) -> Result<Store, String> {
        let path = db_path(dir);
        // The file is made before SQLite opens it, so that it is private from the first byte.
        super::owner_only::open(std::fs::OpenOptions::new().create(true).append(true), &path).map_err(|e| format!("host.db: {e}"))?;
        let mut conn = Connection::open(&path).map_err(db_err)?;
        conn.pragma_update(None, "journal_mode", "WAL").map_err(db_err)?;
        conn.pragma_update(None, "secure_delete", true).map_err(db_err)?;
        // Test stores are thrown away, and their thousands of writes must not each wait for the disk: that wait made the tests slow.
        #[cfg(test)]
        conn.pragma_update(None, "synchronous", "OFF").map_err(db_err)?;
        conn.pragma_update(None, "foreign_keys", true).map_err(db_err)?;
        let done: usize = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(db_err)?;
        let known = steps.len();
        if done > known {
            floor_allows(&conn, done, known)?;
        }
        if done < known {
            let tx = conn.transaction().map_err(db_err)?;
            for sql in &steps[done..] {
                tx.execute_batch(sql).map_err(db_err)?;
            }
            tx.pragma_update(None, "user_version", known).map_err(db_err)?;
            tx.commit().map_err(db_err)?;
        }
        if done == 0 {
            conn.pragma_update(None, "application_id", SCRUBBED).map_err(db_err)?;
        }
        let store = Store::from_conn(conn, dir);
        store.empty_log(&store.conn.lock().unwrap());
        Ok(store)
    }

    /// V1-7 P4: `host.db` of `dir`, only when it exists and is a store of this build's version. It makes no file or folder, never migrates and
    /// never opens a store older or newer than the build; on Unix a `host.db` of another user is refused too (the `sudo` case). Only the command
    /// line's stop with no host runs it.
    pub fn open_existing(dir: &Path) -> Result<Store, OpenRefused> {
        Store::open_existing_steps(dir, MIGRATIONS)
    }

    /// `open_existing` for a build that knows `steps` (the tests build an older or a newer one).
    pub(crate) fn open_existing_steps(dir: &Path, steps: &[&str]) -> Result<Store, OpenRefused> {
        let path = db_path(dir);
        if !path.is_file() {
            return Err(OpenRefused::Missing);
        }
        #[cfg(unix)]
        if !owns_db(dir).map_err(|_| OpenRefused::Failed)? {
            return Err(OpenRefused::NotOwner);
        }
        // read only, no create: a file that is no database, or one that cannot be read, is `Failed`
        let done: usize = {
            let ro = Connection::open_with_flags(&path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|_| OpenRefused::Failed)?;
            ro.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(|_| OpenRefused::Failed)?
        };
        match done.cmp(&steps.len()) {
            std::cmp::Ordering::Less => Err(OpenRefused::Older),
            std::cmp::Ordering::Greater => Err(OpenRefused::Newer),
            std::cmp::Ordering::Equal => {
                // read-write for the stop's own writes, but never made (no CREATE: a file deleted since the check is not made again), no journal
                // mode change and no step loop; the version is read again on THIS connection, so a store changed since the check is refused too
                let flags = rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX;
                let conn = Connection::open_with_flags(&path, flags).map_err(|_| OpenRefused::Failed)?;
                conn.pragma_update(None, "foreign_keys", true).map_err(|_| OpenRefused::Failed)?;
                conn.pragma_update(None, "secure_delete", true).map_err(|_| OpenRefused::Failed)?;
                let now: usize = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(|_| OpenRefused::Failed)?;
                match now.cmp(&steps.len()) {
                    std::cmp::Ordering::Less => Err(OpenRefused::Older),
                    std::cmp::Ordering::Greater => Err(OpenRefused::Newer),
                    std::cmp::Ordering::Equal => Ok(Store::from_conn(conn, dir)),
                }
            }
        }
    }

    /// The folder `host.db` is in: where the host keeps what is its own (ikeTerm's skills are in `skills/` here).
    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn task_create(&self, new: &NewTask, by: &Decider) -> Result<Task, String> {
        self.task_create_for(new, None, None, by)
    }

    /// A Task, made for a step of a Plan or of a run of a workflow when a link is there. Two Tasks cannot be made for the same step.
    pub fn task_create_for(&self, new: &NewTask, link: Option<&PlanLink>, run: Option<&RunLink>, by: &Decider) -> Result<Task, String> {
        if new.title.trim().is_empty() || new.title.chars().count() > TITLE_MAX {
            return Err(format!("title must be 1 to {TITLE_MAX} characters"));
        }
        if new.prompt.len() > PROMPT_MAX {
            return Err(format!("prompt is over {PROMPT_MAX} bytes"));
        }
        if new.cwd.trim().is_empty() {
            return Err("cwd is empty".into());
        }
        if new.cwd.len() > PATH_MAX || new.repo.as_ref().is_some_and(|r| r.len() > PATH_MAX) {
            return Err(format!("cwd and repo are at most {PATH_MAX} bytes"));
        }
        if let Some(l) = &new.legacy
            && (!matches!(l.kind.as_str(), "card" | "job") || l.id.is_empty() || l.id.len() > LINK_MAX)
        {
            return Err("legacy must be a card or a job with an id".into());
        }
        if let Some(g) = &new.grant {
            crate::host::grant::validate(g)?;
        }
        let now = now_iso();
        let task = Task {
            id: new_id("tk")?,
            title: new.title.clone(),
            prompt: new.prompt.clone(),
            cwd: new.cwd.clone(),
            repo: new.repo.clone(),
            desired: TaskDesired::Active,
            observed: TaskObserved::New,
            created_at: now.clone(),
            updated_at: now,
            legacy: new.legacy.clone(),
            grant: new.grant.clone(),
            run_root: false,
            plan: link.cloned(),
            run: run.cloned(),
            decided_by: Some(by.by.clone()),
            origin: by.origin.clone(),
        };
        let grant_json = task.grant.as_ref().map(|g| serde_json::to_string(g).map_err(|e| format!("grant: {e}"))).transpose()?;
        self.conn
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO tasks (id, title, prompt, cwd, repo, desired, observed, created_at, updated_at, legacy_kind, legacy_id, grant_json, plan_id, step_key, run_id, run_stage, run_step, run_round, decided_by, origin)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)",
                params![
                    task.id,
                    task.title,
                    task.prompt,
                    task.cwd,
                    task.repo,
                    task.desired.as_str(),
                    task.observed.as_str(),
                    task.created_at,
                    task.updated_at,
                    task.legacy.as_ref().map(|l| &l.kind),
                    task.legacy.as_ref().map(|l| &l.id),
                    grant_json,
                    task.plan.as_ref().map(|p| &p.plan),
                    task.plan.as_ref().map(|p| &p.step),
                    task.run.as_ref().map(|l| &l.run),
                    task.run.as_ref().map(|l| &l.stage),
                    task.run.as_ref().map(|l| &l.step),
                    task.run.as_ref().map_or(0, |l| l.round),
                    task.decided_by,
                    task.origin
                ],
            )
            .map_err(db_err)?;
        Ok(task)
    }

    /// The Task made for a card or job of the Desktop's own files, if there is one: a link names one Task.
    pub fn task_by_legacy(&self, l: &Legacy) -> Result<Option<Task>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row(&format!("{TASK_SELECT} WHERE legacy_kind = ?1 AND legacy_id = ?2 ORDER BY rowid LIMIT 1"), params![l.kind, l.id], task_row).optional().map_err(db_err)
    }

    pub fn task_get(&self, id: &str) -> Result<Option<Task>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row(&format!("{TASK_SELECT} WHERE id = ?1"), [id], task_row).optional().map_err(db_err)
    }

    /// Newest first. `before` is the id of the last Task of the page before, to take the next page.
    pub fn task_list(&self, observed: Option<TaskObserved>, limit: u32, before: Option<&str>) -> Result<Vec<Task>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c
            .prepare(&format!(
                "{TASK_SELECT} WHERE (?1 IS NULL OR observed = ?1)
                 AND (?2 IS NULL OR rowid < (SELECT rowid FROM tasks WHERE id = ?2))
                 ORDER BY rowid DESC LIMIT ?3"
            ))
            .map_err(db_err)?;
        let rows = st.query_map(params![observed.map(|o| o.as_str()), before, limit.clamp(1, 500)], task_row).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// Sets what is given; false when there is no such Task.
    pub fn task_set(&self, id: &str, desired: Option<TaskDesired>, observed: Option<TaskObserved>) -> Result<bool, String> {
        let n = self
            .conn
            .lock()
            .unwrap()
            .execute(
                "UPDATE tasks SET desired = COALESCE(?2, desired), observed = COALESCE(?3, observed), updated_at = ?4 WHERE id = ?1",
                params![id, desired.map(|d| d.as_str()), observed.map(|o| o.as_str()), now_iso()],
            )
            .map_err(db_err)?;
        Ok(n > 0)
    }

    /// Cancels the Task, unless its latest run has ended with success (as `observe` reads it). One statement: the run that ends is written either
    /// before it, and the Task stays, or after it, and the Task is cancelled. It reads the run and not `tasks.observed`, which follows the run a
    /// moment later. False when nothing changed.
    pub fn task_cancel_unless_succeeded(&self, id: &str) -> Result<bool, String> {
        cancel_unless_succeeded_in(&self.conn.lock().unwrap(), id)
    }

    /// Sets what the Task's runs say it is, unless the user cancelled it meanwhile: a cancelled Task stays cancelled, whatever order a
    /// session's end and the cancel came in. False when nothing changed.
    pub fn task_follow(&self, id: &str, observed: TaskObserved) -> Result<bool, String> {
        let n = self
            .conn
            .lock()
            .unwrap()
            .execute("UPDATE tasks SET observed = ?2, updated_at = ?3 WHERE id = ?1 AND desired = 'active' AND observed <> ?2", params![id, observed.as_str(), now_iso()])
            .map_err(db_err)?;
        Ok(n > 0)
    }

    /// The next run of a Task on `session`, as Phase 1 ran it (a terminal): attempt is one more than the last. The Task must exist.
    pub fn execution_create(&self, task_id: &str, session: &str, by: Option<&str>) -> Result<Execution, String> {
        self.execution_create_with(task_id, session, "terminal", RunMode::Terminal, by)
    }

    /// The same for a run of `runtime` in `mode`. An empty `session` is the run's own name, `run:<id>`.
    pub fn execution_create_with(&self, task_id: &str, session: &str, runtime: &str, mode: RunMode, by: Option<&str>) -> Result<Execution, String> {
        self.execution_create_as(task_id, session, runtime, mode, by, None, None, None, None)
    }

    /// The same, for a run made under a definition: `agent` is the Role and the version the run ran under (V2-2, 14.2), written by the INSERT itself.
    /// Never a field of a request: only the host's own start path passes one.
    ///
    /// `check` is for a run that is not a step of a run (a sub-task, whose Execution is made on its own): the pin must still hold in the same
    /// transaction as the INSERT, and the audit row of the definition is written there (`DEF_CHANGED` otherwise, nothing made).
    ///
    /// `take` is the waiting request this run is made for (V3-4, D5): the same transaction reads the stop and deletes the row, which must still
    /// wait, so a request makes one run or none, and none after the stop (`TAKE_STOPPED`, `TAKE_GONE`).
    ///
    /// The run of a step is not made while a step beside it has ended unread (`STEP_UNREAD`, IKE-380): the pass that asks for it read the
    /// steps earlier.
    #[allow(clippy::too_many_arguments)]
    pub(in crate::host) fn execution_create_as(&self, task_id: &str, session: &str, runtime: &str, mode: RunMode, by: Option<&str>, agent: Option<(&str, u32)>, check: Option<(&AgentPin, &Signer)>, take: Option<&str>, retry: Option<&RetryStart>) -> Result<Execution, String> {
        if runtime.is_empty() || runtime.len() > RUNTIME_MAX || !runtime.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            return Err(format!("a runtime is 1 to {RUNTIME_MAX} letters, digits, - or _"));
        }
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM tasks WHERE id = ?1)", [task_id], |r| r.get(0)).map_err(db_err)?;
        if !exists {
            return Err(format!("no task {task_id}"));
        }
        let due = retry.map(|r| retry_due(&tx, r, task_id)).transpose()?;
        if places::sibling_unread(&tx, task_id)? {
            return Err(places::STEP_UNREAD.into());
        }
        if let Some((pin, s)) = check {
            agent_defs::pins_in(&tx, std::slice::from_ref(pin), by.unwrap_or(""), Some(task_id), s)?;
        }
        if let Some(request) = take {
            places::take_in(&tx, request)?;
        }
        let attempt: u32 = tx
            .query_row("SELECT COALESCE(MAX(attempt), 0) + 1 FROM executions WHERE task_id = ?1", [task_id], |r| r.get(0))
            .map_err(db_err)?;
        let id = new_id("ex")?;
        // A run of a runtime has no host session: its session name, which finds its open run, is derived from its id.
        let session = if session.is_empty() { format!("run:{id}") } else { session.to_string() };
        let e = Execution {
            id,
            task_id: task_id.into(),
            attempt,
            session,
            desired: ExecutionDesired::Running,
            observed: ExecutionObserved::Starting,
            claude_session: None,
            started_at: now_iso(),
            ended_at: None,
            exit_code: None,
            runtime: runtime.into(),
            mode,
            runtime_session: None,
            cost_usd: None,
            turns: None,
            result: None,
            denied: vec![],
            outcome: None,
            failure: None,
            limit_kind: None,
            limit_resets_at: None,
            run_phase: None,
            decided_by: by.map(String::from),
            fenced: None,
            env_dropped: None,
            agent_id: agent.map(|a| a.0.to_string()),
            agent_version: agent.map(|a| a.1),
        };
        tx.execute(
            "INSERT INTO executions (id, task_id, attempt, session, desired, observed, started_at, runtime, mode, decided_by, agent_id, agent_version) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![e.id, e.task_id, e.attempt, e.session, e.desired.as_str(), e.observed.as_str(), e.started_at, e.runtime, e.mode.as_str(), e.decided_by, e.agent_id, e.agent_version],
        )
        .map_err(db_err)?;
        // V3-6 (D6): the row of a headless run's record is made with the run, so a run starts either before the switch or after it
        if mode == RunMode::Headless {
            tx.execute("INSERT INTO transcripts (execution_id, state) SELECT ?1, CASE WHEN keep = 1 THEN 'kept' ELSE 'off' END FROM transcript_keep WHERE id = 1", [&e.id]).map_err(db_err)?;
        }
        if let (Some(r), Some((before, ended))) = (retry, due) {
            tx.execute("UPDATE executions SET retry = ?2 WHERE id = ?1", params![e.id, r.number]).map_err(db_err)?;
            tx.execute("UPDATE wf_run_steps SET retry_wait = NULL WHERE run_id = ?1 AND stage = ?2 AND step = ?3", params![r.run, r.stage, r.step]).map_err(db_err)?;
            let restarted: bool = tx.query_row("SELECT restarted FROM wf_runs WHERE id = ?1", [r.run], |row| row.get(0)).map_err(db_err)?;
            let node = format!("{}:{}:{}", r.run, r.stage, r.step);
            let row = NewRow {
                execution_id: Some(e.id.clone()),
                from_state: Some(ended),
                to_state: Some("running".into()),
                rev_before: Some(before.into()),
                rev_after: Some(e.attempt.into()),
                outcome: restarted.then(|| "restarted".into()),
                ..b_row(&tx, "wfrun.retried", by.unwrap_or(r.by), "run_node", &node, Some(task_id))?
            };
            append(&tx, &row, r.signer)?;
        }
        // a row of the definition or of a retry was appended in this transaction: each `Signer` settles, as for every writer of an audit row
        tx.commit().map_err(db_err)?;
        for s in check.map(|c| c.1).into_iter().chain(retry.map(|r| r.signer)) {
            s.settle();
        }
        Ok(e)
    }

    pub fn execution_get(&self, id: &str) -> Result<Option<Execution>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row(&format!("{EXECUTION_SELECT} WHERE id = ?1"), [id], execution_row).optional().map_err(db_err)
    }

    /// The folder a lần chạy was started in (`cwd` is already resolved by the caller; empty: not known which).
    pub(super) fn execution_ran_in(&self, id: &str, cwd: &str) -> Result<(), String> {
        self.conn.lock().unwrap().execute("UPDATE executions SET cwd = ?2 WHERE id = ?1", [id, cwd]).map(drop).map_err(db_err)
    }

    /// `None`: none was kept, as for a run of an older host.
    pub(super) fn execution_folder(&self, id: &str) -> Result<Option<String>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row("SELECT cwd FROM executions WHERE id = ?1", [id], |r| r.get(0)).optional().map(Option::flatten).map_err(db_err)
    }

    /// The Executions of a Task, first run first.
    pub fn executions_of(&self, task_id: &str) -> Result<Vec<Execution>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare(&format!("{EXECUTION_SELECT} WHERE task_id = ?1 ORDER BY attempt")).map_err(db_err)?;
        let rows = st.query_map([task_id], execution_row).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// Every Execution that has not ended, for the host to check against its sessions when it starts.
    pub fn executions_open(&self) -> Result<Vec<Execution>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare(&format!("{EXECUTION_SELECT} WHERE observed IN ('starting', 'running') ORDER BY started_at")).map_err(db_err)?;
        let rows = st.query_map([], execution_row).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// The Execution that has not ended and runs on `session`, if any.
    pub fn execution_open_on(&self, session: &str) -> Result<Option<Execution>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row(
            &format!("{EXECUTION_SELECT} WHERE session = ?1 AND observed IN ('starting', 'running') ORDER BY started_at DESC LIMIT 1"),
            [session],
            execution_row,
        )
        .optional()
        .map_err(db_err)
    }

    /// Applies the patch; false when there is no such Execution.
    ///
    /// One transaction: when the patch ends the lần chạy (`exited` or `lost`) its cost record is made with the same write, so a host stopped in
    /// the middle has both or neither (`COUNT_ENDED`). A record that cannot be written fails the end: the lần chạy stays as it was and `reconcile`
    /// ends it as `lost` at the next start.
    pub fn execution_update(&self, id: &str, p: &ExecutionPatch) -> Result<bool, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let n = tx
            .execute(
                "UPDATE executions SET desired = COALESCE(?2, desired), observed = COALESCE(?3, observed),
                 claude_session = COALESCE(?4, claude_session), ended_at = COALESCE(?5, ended_at), exit_code = COALESCE(?6, exit_code),
                 runtime_session = COALESCE(?7, runtime_session), cost_usd = COALESCE(?8, cost_usd), turns = COALESCE(?9, turns),
                 result = COALESCE(?10, result), denied = COALESCE(?11, denied),
                 outcome = COALESCE(?12, outcome), failure = COALESCE(?13, failure), limit_kind = COALESCE(?14, limit_kind),
                 limit_resets_at = COALESCE(?15, limit_resets_at),
                 run_phase = CASE WHEN ?17 THEN NULL ELSE COALESCE(?16, run_phase) END
                 WHERE id = ?1",
                params![
                    id,
                    p.desired.map(|d| d.as_str()),
                    p.observed.map(|o| o.as_str()),
                    p.claude_session,
                    p.ended_at,
                    p.exit_code,
                    p.runtime_session,
                    p.cost_usd,
                    p.turns,
                    p.result.as_deref().map(|r| crate::host::runtime::cut_text(r, crate::host::runtime::RESULT_MAX)),
                    p.denied.as_ref().map(|d| denied_json(d)),
                    p.outcome.map(|o| o.as_str()),
                    p.failure.as_deref().map(|f| crate::host::runtime::cut_text(f, FAILURE_MAX)),
                    p.limit_kind.as_deref().map(|k| crate::host::runtime::cut_text(k, TOOL_NAME_MAX)),
                    p.limit_resets_at.as_deref().map(|k| crate::host::runtime::cut_text(k, TOOL_NAME_MAX)),
                    p.run_phase.map(|r| r.as_str()),
                    p.clear_phase,
                ],
            )
            .map_err(db_err)?;
        if n > 0 && matches!(p.observed, Some(ExecutionObserved::Exited | ExecutionObserved::Lost)) {
            #[cfg(test)]
            if tx.path().is_some_and(|d| FAILING_COUNT.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|f| *f == audit::real(Path::new(d)))) {
                return Err("host.db: the cost record was made to fail".into());
            }
            tx.execute(COUNT_ENDED, [id]).map_err(db_err)?;
        }
        tx.commit().map_err(db_err)?;
        Ok(n > 0)
    }

    /// Makes the cost record of every lần chạy of this data folder fail from now on, or stops (tests only; the folder's own `host.db` is the key).
    #[cfg(test)]
    pub fn fail_count_for_tests(&self, on: bool) {
        let p = audit::real(&db_path(&self.dir));
        let mut f = FAILING_COUNT.lock().unwrap_or_else(|e| e.into_inner());
        f.retain(|x| *x != p);
        if on {
            f.push(p);
        }
    }

    /// The gate of `kind` for the Task (for `after_result`, for the Execution), made `pending` when there is none. The bool is true when
    /// this call made it. One per Task for `before_run` and one per Execution for `after_result`, whoever asks.
    pub fn gate_ensure(&self, task_id: &str, kind: GateKind, execution: Option<&str>) -> Result<(Gate, bool), String> {
        let c = self.conn.lock().unwrap();
        let made = c
            .execute(
                "INSERT OR IGNORE INTO gates (id, task_id, kind, state, execution_id, created_at) VALUES (?1, ?2, ?3, 'pending', ?4, ?5)",
                params![new_id("gt")?, task_id, kind.as_str(), execution, now_iso()],
            )
            .map_err(db_err)?;
        let gate = c
            .query_row(
                &format!("{GATE_SELECT} WHERE task_id = ?1 AND kind = ?2 AND execution_id IS ?3"),
                params![task_id, kind.as_str(), execution],
                gate_row,
            )
            .map_err(db_err)?;
        Ok((gate, made > 0))
    }

    pub fn gate_get(&self, id: &str) -> Result<Option<Gate>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row(&format!("{GATE_SELECT} WHERE id = ?1"), [id], gate_row).optional().map_err(db_err)
    }

    /// Newest first.
    pub fn gates_list(&self, task: Option<&str>, state: Option<GateState>, limit: u32) -> Result<Vec<Gate>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c
            .prepare(&format!("{GATE_SELECT} WHERE (?1 IS NULL OR task_id = ?1) AND (?2 IS NULL OR state = ?2) ORDER BY rowid DESC LIMIT ?3"))
            .map_err(db_err)?;
        let rows = st.query_map(params![task, state.map(|s| s.as_str()), limit.clamp(1, 500)], gate_row).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// Approves a pending push gate and writes its payload (`pushing`) in one change: a cancel in between cannot leave a rejected gate
    /// "pushing". False when it is not pending.
    pub fn gate_decide_push(&self, id: &str, state: GateState, by: &str, push: &PushGate, s: &Signer) -> Result<bool, String> {
        let j = push_json(push)?;
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        if state == GateState::Approved {
            switch::refuse_in(&tx, by)?;
        }
        let n = tx
            .execute("UPDATE gates SET state = ?2, decided_at = ?3, decided_by = ?4, push = ?5 WHERE id = ?1 AND state = 'pending' AND push IS NOT NULL", params![id, state.as_str(), now_iso(), by, j])
            .map_err(db_err)?;
        if n > 0 {
            gate_audit(&tx, id, state, by, s)?;
        }
        commit(tx, s)?;
        Ok(n > 0)
    }

    /// Decides a gate that is still pending; false when it is not (decided already, or not there). A decision is final.
    pub fn gate_decide(&self, id: &str, state: GateState, by: &str, s: &Signer) -> Result<bool, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        if state == GateState::Approved {
            switch::refuse_in(&tx, by)?;
        }
        let n = tx.execute("UPDATE gates SET state = ?2, decided_at = ?3, decided_by = ?4 WHERE id = ?1 AND state = 'pending'", params![id, state.as_str(), now_iso(), by]).map_err(db_err)?;
        if n > 0 {
            gate_audit(&tx, id, state, by, s)?;
        }
        commit(tx, s)?;
        Ok(n > 0)
    }

    /// Keeps a Plan for the Task, `proposed`, with its steps. The Plan and its steps are written together or not at all.
    pub fn plan_create(&self, task_id: &str, execution: Option<&str>, steps: &[Step]) -> Result<Plan, String> {
        let id = new_id("pl")?;
        let created_at = now_iso();
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        tx.execute(
            "INSERT INTO plans (id, task_id, state, execution_id, created_at) VALUES (?1, ?2, 'proposed', ?3, ?4)",
            params![id, task_id, execution, created_at],
        )
        .map_err(db_err)?;
        for (i, s) in steps.iter().enumerate() {
            let deps = serde_json::to_string(&s.depends_on).map_err(|e| format!("database: {e}"))?;
            tx.execute(
                "INSERT INTO plan_steps (plan_id, ord, key, title, prompt, depends_on, gate) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![id, i as i64, s.key, s.title, s.prompt, deps, s.gate],
            )
            .map_err(db_err)?;
        }
        tx.commit().map_err(db_err)?;
        Ok(Plan { id, task_id: task_id.into(), state: PlanState::Proposed, execution: execution.map(String::from), created_at, decided_at: None, decided_by: None, steps: steps.to_vec() })
    }

    pub fn plan_get(&self, id: &str) -> Result<Option<Plan>, String> {
        let c = self.conn.lock().unwrap();
        let Some(mut plan) = c.query_row(&format!("{PLAN_SELECT} WHERE id = ?1"), [id], plan_row).optional().map_err(db_err)? else { return Ok(None) };
        let mut st = c
            .prepare(
                "SELECT key, title, prompt, depends_on, gate, state, note, (SELECT id FROM tasks WHERE plan_id = plan_steps.plan_id AND step_key = plan_steps.key)
                 FROM plan_steps WHERE plan_id = ?1 ORDER BY ord",
            )
            .map_err(db_err)?;
        plan.steps = st
            .query_map([id], |r| {
                let deps: String = r.get(3)?;
                Ok(Step {
                    key: r.get(0)?,
                    title: r.get(1)?,
                    prompt: r.get(2)?,
                    depends_on: serde_json::from_str(&deps).map_err(|e| rusqlite::Error::FromSqlConversionFailure(3, rusqlite::types::Type::Text, e.into()))?,
                    gate: r.get(4)?,
                    state: word(r, 5, StepState::parse)?,
                    note: r.get(6)?,
                    task: r.get(7)?,
                })
            })
            .map_err(db_err)?
            .collect::<Result<_, _>>()
            .map_err(db_err)?;
        Ok(Some(plan))
    }

    /// Newest first, without their steps.
    pub fn plans_list(&self, task: Option<&str>, state: Option<PlanState>, limit: u32) -> Result<Vec<Plan>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c
            .prepare(&format!("{PLAN_SELECT} WHERE (?1 IS NULL OR task_id = ?1) AND (?2 IS NULL OR state = ?2) ORDER BY rowid DESC LIMIT ?3"))
            .map_err(db_err)?;
        let rows = st.query_map(params![task, state.map(|s| s.as_str()), limit.clamp(1, 500)], plan_row).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// The user decides a Plan that is still `proposed`: one conditional write, so two clients deciding at once cannot both win. False when
    /// it is not `proposed` (decided already, or not there).
    pub fn plan_decide(&self, id: &str, to: PlanState, by: &str, s: &Signer) -> Result<bool, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let n = tx.execute("UPDATE plans SET state = ?2, decided_at = ?3, decided_by = ?4 WHERE id = ?1 AND state = 'proposed'", params![id, to.as_str(), now_iso(), by]).map_err(db_err)?;
        if n > 0 {
            // P2 approves; P3 is the Desktop's "no", which ends the Plan `cancelled`
            let kind = if to == PlanState::Approved { "plan.approved" } else { "plan.rejected" };
            let task: String = tx.query_row("SELECT task_id FROM plans WHERE id = ?1", [id], |r| r.get(0)).map_err(db_err)?;
            append(&tx, &NewRow { from_state: Some("proposed".into()), to_state: Some(to.as_str().into()), ..b_row(&tx, kind, by, "plan", id, Some(&task))? }, s)?;
        }
        commit(tx, s)?;
        Ok(n > 0)
    }

    /// The user cancels a Plan that has not ended (P7): `proposed`, `approved` or `running` to `cancelled`, with its row. False when it has ended
    /// (it stays as it ended) or is not there. The host's own moves of a Plan (P4 to P6, P8) stay in `plan_move`.
    ///
    /// `card`: the press on a card of the bot. It is taken only over the Plan as shown, `proposed` or going (`approved` and `running`: the
    /// host moves from the one to the other by itself), and gets its own row beside the cancel's.
    pub(in crate::host) fn plan_cancel(&self, id: &str, by: &str, s: &Signer, card: Option<&bot_cancel::Card>) -> Result<bot_cancel::PlanStop, String> {
        use bot_cancel::PlanStop;
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let was: Option<(String, String)> = tx.query_row("SELECT state, task_id FROM plans WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(db_err)?;
        if let (Some(card), Some((state, _))) = (card, &was)
            && matches!(state.as_str(), "proposed" | "approved" | "running")
            && (card.shown == "proposed") != (state == "proposed")
        {
            return Ok(PlanStop::Changed);
        }
        let n = tx.execute("UPDATE plans SET state = 'cancelled' WHERE id = ?1 AND state IN ('proposed', 'approved', 'running')", [id]).map_err(db_err)?;
        if n > 0 {
            let (state, task) = was.ok_or("host.db: the Plan just cancelled is not there")?;
            append(&tx, &NewRow { from_state: Some(state), to_state: Some("cancelled".into()), ..b_row(&tx, "plan.cancelled", by, "plan", id, Some(&task))? }, s)?;
            if let Some(card) = card {
                append(&tx, &bot_cancel::card_row(&tx, by, card.decider_id, "plan", id, &task)?, s)?;
            }
        }
        commit(tx, s)?;
        Ok(if n > 0 { PlanStop::Done } else { PlanStop::Ended })
    }

    /// Moves a Plan to `to` when it is in one of the states `from`; false when it is not (a Plan that ended stays as it ended). These are the host's
    /// own moves (P4 to P6, P8). What a person decides is refused here, in the statement: nothing leaves `proposed` (P2, P3: `plan_decide`) and
    /// nothing is cancelled (P7: `plan_cancel`), so no decision is written without its audit row.
    pub fn plan_move(&self, id: &str, from: &[PlanState], to: PlanState) -> Result<bool, String> {
        let list = from.iter().map(|s| format!("'{}'", s.as_str())).collect::<Vec<_>>().join(",");
        let n = self
            .conn
            .lock()
            .unwrap()
            .execute(&format!("UPDATE plans SET state = ?2 WHERE id = ?1 AND state IN ({list}) AND state != 'proposed' AND ?2 NOT IN ('approved', 'cancelled')"), params![id, to.as_str()])
            .map_err(db_err)?;
        Ok(n > 0)
    }

    // Runs of a workflow (Phase 4, W2).

    /// Keeps a run with its stages and steps, all `pending`, together or not at all.
    pub fn wfrun_create(&self, n: &NewRun, s: &Signer) -> Result<WorkflowRun, String> {
        self.wfrun_create_linked(n, None, &[], s)
    }

    /// `wfrun_create` that also links the run's root to a Việc (V1-5), in the same transaction: the `item.linked` row comes before the
    /// `wfrun.started` row, so the start's own row carries the Việc. The caller holds the start lock and has checked the Việc; it is checked
    /// again here, and the whole transaction fails if it does not hold.
    pub(in crate::host) fn wfrun_create_linked(&self, n: &NewRun, link: Option<&items::RunItemLink>, defs: &[AgentPin], s: &Signer) -> Result<WorkflowRun, String> {
        self.wfrun_create_in(n, link, defs, None, s)
    }

    /// `wfrun_create_linked` for a start from a workflow use (V2-4): `used` is the use's id and the version the start's check read. Inside the
    /// transaction the use is read again by id and version only (no path is read under the lock); a use that is gone, changed or of a repo is
    /// `USE_CHANGED`, and the run's three columns are copied from the row.
    pub(in crate::host) fn wfrun_create_in(&self, n: &NewRun, link: Option<&items::RunItemLink>, defs: &[AgentPin], used: Option<(&str, u32)>, s: &Signer) -> Result<WorkflowRun, String> {
        let id = new_id("wr")?;
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        // V1-7: a stop that landed after the caller's check refuses here, inside the transaction the stop's own write is ordered against
        switch::refuse_in(&tx, n.decided_by)?;
        // V1-8: a start by a column rule holds only if what it was decided on still holds here, the authority (S1, AC34); then the Việc's reason
        // line is gone, for a run now answers it. A refusal is the rule's own fixed text, which the engine reads back by equality.
        if let Some(e) = link.and_then(|l| l.rule) {
            if let Some(text) = column_rules::rule_expect_in(&tx, e)? {
                return Err(text.to_string());
            }
            tx.execute("DELETE FROM column_rule_refusals WHERE item_id = ?1", [&e.item]).map_err(db_err)?;
        }
        // V2-2: every definition the run was built from still has the version it was read at and is available (a Role that had none still has
        // none), and one audit row for each, before the run's own `wfrun.started` row (14.2)
        agent_defs::pins_in(&tx, defs, n.decided_by, Some(n.task_id), s)?;
        // V2-4: the use the start named still has the version it was read at (the Task the start made is cancelled by the caller otherwise)
        let (use_id, department, team) = match used {
            Some((u, v)) => {
                let (d, t) = workflow_uses::use_held_in(&tx, u, v)?;
                (Some(u), Some(d), t)
            }
            None => (None, None, None),
        };
        let now = now_iso();
        let trace = serde_json::to_string(&RunTrace::default()).map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO wf_runs (id, workflow_id, name, snapshot, task_id, state, ticket, trace, decided_by, created_at, settings, origin, use_id, department_id, team_id) VALUES (?1, ?2, ?3, ?4, ?5, 'running', ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            params![id, n.workflow_id, n.name, n.snapshot, n.task_id, n.ticket, trace, n.decided_by, now, n.settings, n.origin, use_id, department, team],
        )
        .map_err(db_err)?;
        for (i, st) in n.stages.iter().enumerate() {
            tx.execute("INSERT INTO wf_run_stages (run_id, stage, ord, name, state, manual) VALUES (?1, ?2, ?3, ?4, 'pending', ?5)", params![id, st.id, i as i64, st.name, st.manual]).map_err(db_err)?;
            for (j, (step, role)) in st.steps.iter().enumerate() {
                tx.execute("INSERT INTO wf_run_steps (run_id, stage, step, ord, role, state) VALUES (?1, ?2, ?3, ?4, ?5, 'pending')", params![id, st.id, step, j as i64, role]).map_err(db_err)?;
            }
        }
        if let Some(l) = link {
            items::gate_open_in(&tx, l.item)?;
            // one run at a time for a Việc, asked where the link is written
            if items::run_going_in(&tx, l.item, "")? {
                return Err(items::RUN_GOING.into());
            }
            items::link_in(&tx, l.item, n.task_id, l.by, l.decider_id, s)?;
        }
        append(&tx, &NewRow { to_state: Some("running".into()), ..b_row(&tx, "wfrun.started", n.decided_by, "run", &id, Some(n.task_id))? }, s)?;
        commit(tx, s)?;
        Ok(wfrun_load(&c, &id)?.expect("the run was just kept"))
    }

    pub fn wfrun_get(&self, id: &str) -> Result<Option<WorkflowRun>, String> {
        wfrun_load(&self.conn.lock().unwrap(), id)
    }

    /// Newest first, without the stages.
    pub fn wfruns_list(&self, workflow: Option<&str>, state: Option<RunState>, limit: u32) -> Result<Vec<WorkflowRun>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c
            .prepare(&format!("{RUN_SELECT} WHERE (?1 IS NULL OR workflow_id = ?1) AND (?2 IS NULL OR state = ?2) ORDER BY rowid DESC LIMIT ?3"))
            .map_err(db_err)?;
        let rows = st.query_map(params![workflow, state.map(|s| s.as_str()), limit.clamp(1, 200)], run_row).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// The runs that have not ended: the ones a host that has just started has lost.
    pub fn wfruns_open(&self) -> Result<Vec<String>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare("SELECT id FROM wf_runs WHERE state = 'running' ORDER BY rowid").map_err(db_err)?;
        let rows = st.query_map([], |r| r.get(0)).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// Moves a run from one of the states given to `to`, once: false when it was in none of them. An end is stamped. These are the host's own ends
    /// (W2, W3). What a person decides is refused here, in the statement: nothing goes to `running` (W5: `wfrun_resume`) and nothing is cancelled
    /// (W4: `wfrun_cancel`), so no decision is written without its audit row.
    pub fn wfrun_move(&self, id: &str, from: &[RunState], to: RunState) -> Result<bool, String> {
        let list = from.iter().map(|s| format!("'{}'", s.as_str())).collect::<Vec<_>>().join(",");
        let ended = (to != RunState::Running).then(now_iso);
        let n = self.conn.lock().unwrap().execute(&format!("UPDATE wf_runs SET state = ?2, ended_at = COALESCE(?3, ended_at) WHERE id = ?1 AND state IN ({list}) AND ?2 NOT IN ('running', 'cancelled')"), params![id, to.as_str(), ended]).map_err(db_err)?;
        Ok(n > 0)
    }

    /// Deletes one run that has ended, and everything that belongs only to it: its stages and steps, its root Task and the Tasks of its
    /// steps, with their Executions, gates and Plans. false: there is no such run. An error: the run is going, or an Execution of it has not
    /// ended (a cancelled run's process may still be going away), and nothing is deleted.
    pub fn wfrun_delete(&self, id: &str, by: &str, s: &Signer) -> Result<bool, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        // the row is made first: the Việc of the run is found through the root Task, which the delete takes away
        let was: Option<(String, String)> = tx.query_row("SELECT state, task_id FROM wf_runs WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(db_err)?;
        let row = was.map(|(state, task)| Ok::<_, String>(NewRow { from_state: Some(state), ..b_row(&tx, "wfrun.deleted", by, "run", id, Some(&task))? })).transpose()?;
        let done = delete_run(&tx, id)?;
        if let (true, Some(row)) = (done, &row) {
            append(&tx, row, s)?;
        }
        commit(tx, s)?;
        if done {
            self.empty_log(&c);
        }
        Ok(done)
    }

    /// The user cancels a run that is going (W4): `running` to `cancelled`, stamped, with its row. False when it was not `running`. The host's own
    /// moves of a run (W2, W3) stay in `wfrun_move`. The stop's sweep ends runs through `wfrun_cancel_marked` (V1-7).
    pub fn wfrun_cancel(&self, id: &str, by: &str, s: &Signer) -> Result<bool, String> {
        Ok(self.wfrun_cancel_marked(id, by, None, s, None)?.ended)
    }

    /// The Desktop says a manual stage of a run is done or failed (S8): every step of the stage is set to `state` with `note`, in one transaction
    /// with the row. The stage's own state, and the run's end after a failure, are the host's consequence and are written after (`wfstage_set`,
    /// `wfrun_move`).
    pub fn wfstage_end(&self, run: &str, stage: &str, state: StepState, note: Option<&str>, by: &str, s: &Signer) -> Result<(), String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        tx.execute("UPDATE wf_run_steps SET state = ?3, note = COALESCE(?4, note), retry_wait = CASE WHEN ?3 = 'running' THEN retry_wait END WHERE run_id = ?1 AND stage = ?2", params![run, stage, state.as_str(), note]).map_err(db_err)?;
        let task: String = tx.query_row("SELECT task_id FROM wf_runs WHERE id = ?1", [run], |r| r.get(0)).map_err(db_err)?;
        let outcome = if state == StepState::Succeeded { "succeeded" } else { "failed" };
        append(&tx, &NewRow { from_state: Some("running".into()), to_state: Some(state.as_str().into()), outcome: Some(outcome.into()), ..b_row(&tx, "wfrun.stage_done", by, "run", run, Some(&task))? }, s)?;
        commit(tx, s)
    }

    /// Deletes the ended runs past the newest `keep` ended ones (a run that is going is never counted and never touched). A run that cannot be
    /// deleted yet (an Execution still going away) stays for the next time. How many were deleted.
    pub fn wfruns_prune(&self, keep: u32) -> Result<usize, String> {
        let mut c = self.conn.lock().unwrap();
        let old: Vec<String> = {
            let mut st = c.prepare("SELECT id FROM wf_runs WHERE state != 'running' ORDER BY rowid DESC LIMIT -1 OFFSET ?1").map_err(db_err)?;
            let rows = st.query_map([keep], |r| r.get(0)).map_err(db_err)?;
            rows.collect::<Result<_, _>>().map_err(db_err)?
        };
        let mut n = 0;
        for id in old {
            let tx = c.transaction().map_err(db_err)?;
            if matches!(delete_run(&tx, &id), Ok(true)) {
                tx.commit().map_err(db_err)?;
                n += 1;
            }
        }
        self.empty_log(&c);
        Ok(n)
    }

    /// Moves the write-ahead log into the database file and empties it. A connection that reads holds it back: then the log is owed.
    fn empty_log(&self, c: &Connection) {
        let _ = c.busy_timeout(LOG_WAIT);
        let done = c.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get::<_, i64>(0)).is_ok_and(|busy| busy == 0);
        let _ = c.busy_timeout(STORE_WAIT);
        self.log_owed.store(!done, std::sync::atomic::Ordering::Relaxed);
    }

    /// Cheap to call often: it takes the store only when the log is owed.
    pub fn empty_log_if_owed(&self) {
        if self.log_owed.load(std::sync::atomic::Ordering::Relaxed) {
            self.empty_log(&self.conn.lock().unwrap());
        }
    }

    /// What the proposals no longer need goes: the words of one whose asking Task, or whose made Task or run, is gone, and of the decided
    /// ones that made no run all but the newest `DECIDED_KEPT`. One that waits, or is being made, is never touched. As after a deleted
    /// run, the store is then owed a rewrite and the log is emptied.
    fn tidy_proposals(&self, c: &Connection) {
        let decided = "state <> 'pending' AND NOT (state = 'approved' AND result IS NULL)";
        let tidy = || -> rusqlite::Result<bool> {
            let tx = c.unchecked_transaction()?;
            let emptied = tx.execute(
                &format!(
                    "UPDATE api_requests SET body = '{{}}' WHERE body <> '{{}}' AND {decided}
                     AND ((token_id LIKE '{AGENT_PREFIX}%' AND NOT EXISTS (SELECT 1 FROM tasks WHERE id = substr(api_requests.token_id, {})))
                       OR (result LIKE 'wr-%' AND NOT EXISTS (SELECT 1 FROM wf_runs WHERE id = api_requests.result))
                       OR (result LIKE 'tk-%' AND NOT EXISTS (SELECT 1 FROM tasks WHERE id = api_requests.result)))",
                    AGENT_PREFIX.len() + 1
                ),
                [],
            )?;
            let gone = tx.execute(
                &format!(
                    "DELETE FROM api_requests WHERE rowid IN (SELECT rowid FROM api_requests WHERE {decided} AND (result IS NULL OR result NOT LIKE 'wr-%')
                     ORDER BY COALESCE(decided_at, created_at) DESC, rowid DESC LIMIT -1 OFFSET ?1)"
                ),
                [DECIDED_KEPT],
            )?;
            let changed = emptied + gone > 0;
            if changed {
                tx.pragma_update(None, "application_id", 0)?;
            }
            tx.commit()?;
            Ok(changed)
        };
        if tidy().unwrap_or(false) {
            self.empty_log(c);
        }
    }

    /// Tidies the proposals, then rewrites a store that is owed it (`SCRUBBED`), so that its files hold only current rows. No rewrite while anything runs or waits to
    /// start: a start and a stop both need the store, and it is held from that look to the end of the rewrite. Where it cannot be done
    /// now, the next hourly pass or start tries again. The size of the store when it is above what this pass rewrites.
    pub fn scrub(&self, at_start: bool) -> Option<u64> {
        self.scrub_with(crate::platform::free_space(&self.dir), if at_start { START_REWRITE_MOST } else { HOURLY_REWRITE_MOST })
    }

    /// `scrub` with `free` bytes on the store's volume (`None`, the system does not say, and it is tried), for a store up to `most` bytes.
    fn scrub_with(&self, free: Option<u64>, most: u64) -> Option<u64> {
        let c = self.conn.lock().unwrap();
        self.tidy_proposals(&c);
        if c.query_row("PRAGMA application_id", [], |r| r.get::<_, i64>(0)).unwrap_or(SCRUBBED) == SCRUBBED {
            return None;
        }
        let db = db_path(&self.dir);
        let mut log = db.clone().into_os_string();
        log.push("-wal");
        let size: u64 = [db, log.into()].iter().filter_map(|f| std::fs::metadata(f).ok()).map(|m| m.len()).sum();
        if size > most {
            return Some(size);
        }
        // room for twice the size: the rewrite makes a temporary copy, then writes it all to the log
        if c.query_row(BUSY, [], |r| r.get(0)).unwrap_or(true) || free.is_some_and(|free| free < size.saturating_mul(2)) {
            return None;
        }
        if c.execute_batch("VACUUM").is_ok() {
            let _ = c.pragma_update(None, "application_id", SCRUBBED);
        }
        // also after a rewrite that failed: what it wrote does not stay in the log
        self.empty_log(&c);
        None
    }

    pub fn wfstage_set(&self, run: &str, stage: &str, state: StepState, note: Option<&str>) -> Result<(), String> {
        self.conn
            .lock()
            .unwrap()
            .execute("UPDATE wf_run_stages SET state = ?3, note = COALESCE(?4, note) WHERE run_id = ?1 AND stage = ?2", params![run, stage, state.as_str(), note])
            .map(|_| ())
            .map_err(db_err)
    }

    /// What the condition of a stage came to, written once and only while the run goes and the stage has not started. A condition that does
    /// not hold passes the stage over in the same transaction: the stage and its steps skipped. `false`: nothing was written.
    pub(in crate::host) fn wfstage_condition(&self, run: &str, stage: &str, r: &ConditionResult) -> Result<bool, String> {
        const NOTE: &str = "the condition is not true";
        if !r.sound() {
            return Err("not a result of a condition".into());
        }
        let json = serde_json::to_string(r).map_err(|e| e.to_string())?;
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        // a text that cannot be read is no condition to whoever reads the run (16.3), so it is judged again and written over
        let kept = tx.query_row("SELECT condition FROM wf_run_stages WHERE run_id = ?1 AND stage = ?2", params![run, stage], |r| Ok(cell_text(r, 0).flatten())).optional().map_err(db_err)?;
        if kept.flatten().is_some_and(|t| serde_json::from_str::<ConditionResult>(&t).is_ok()) {
            return Ok(false);
        }
        let wrote = tx
            .execute(
                "UPDATE wf_run_stages SET condition = ?3 WHERE run_id = ?1 AND stage = ?2 AND state = 'pending'
                     AND EXISTS (SELECT 1 FROM wf_runs WHERE id = ?1 AND state = 'running')",
                params![run, stage, json],
            )
            .map_err(db_err)?;
        if wrote == 0 {
            return Ok(false);
        }
        if !r.holds {
            tx.execute("UPDATE wf_run_stages SET state = 'skipped', note = ?3 WHERE run_id = ?1 AND stage = ?2", params![run, stage, NOTE]).map_err(db_err)?;
            tx.execute("UPDATE wf_run_steps SET state = 'skipped', note = ?3, retry_wait = NULL WHERE run_id = ?1 AND stage = ?2", params![run, stage, NOTE]).map_err(db_err)?;
        }
        tx.commit().map_err(db_err)?;
        Ok(true)
    }

    pub fn wfstep_set(&self, run: &str, stage: &str, step: &str, state: StepState, note: Option<&str>) -> Result<(), String> {
        self.conn
            .lock()
            .unwrap()
            .execute("UPDATE wf_run_steps SET state = ?4, note = COALESCE(?5, note), retry_wait = CASE WHEN ?4 = 'running' THEN retry_wait END WHERE run_id = ?1 AND stage = ?2 AND step = ?3", params![run, stage, step, state.as_str(), note])
            .map(|_| ())
            .map_err(db_err)
    }

    pub fn wfrun_trace_set(&self, id: &str, trace: &RunTrace) -> Result<(), String> {
        let json = serde_json::to_string(trace).map_err(|e| e.to_string())?;
        self.conn.lock().unwrap().execute("UPDATE wf_runs SET trace = ?2 WHERE id = ?1", params![id, json]).map(|_| ()).map_err(db_err)
    }

    /// The Task of a step (or of `.fix`, the fixer) in a round of its stage's fix loop.
    pub fn task_of_run_step(&self, run: &str, stage: &str, step: &str, round: u32) -> Result<Option<Task>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row(&format!("{TASK_SELECT} WHERE run_id = ?1 AND run_stage = ?2 AND run_step = ?3 AND run_round = ?4"), params![run, stage, step, round], task_row).optional().map_err(db_err)
    }

    /// Whether any Execution of the run is starting or running, found by the run and not by a step's name.
    pub fn run_going(&self, run: &str) -> Result<bool, String> {
        let c = self.conn.lock().unwrap();
        c.query_row("SELECT EXISTS (SELECT 1 FROM executions e JOIN tasks t ON t.id = e.task_id WHERE t.run_id = ?1 AND e.observed IN ('starting', 'running'))", [run], |r| r.get(0)).map_err(db_err)
    }

    /// The fix loop goes on to its next round: the stage's round goes up and its steps are `pending` again, together or not at all.
    pub fn wfstage_next_round(&self, run: &str, stage: &str) -> Result<(), String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        tx.execute("UPDATE wf_run_stages SET round = round + 1 WHERE run_id = ?1 AND stage = ?2", params![run, stage]).map_err(db_err)?;
        tx.execute("UPDATE wf_run_steps SET state = 'pending', note = NULL, retry_wait = NULL WHERE run_id = ?1 AND stage = ?2", params![run, stage]).map_err(db_err)?;
        tx.commit().map_err(db_err)
    }

    /// The workflow and roles a run kept when it began (JSON).
    /// The notes of a repo, or of every repo, the newest change first.
    pub fn notes(&self, repo: Option<&str>) -> Result<Vec<RepoNote>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c
            .prepare("SELECT id, repo, text, source, created_at, updated_at FROM repo_notes WHERE ?1 IS NULL OR repo = ?1 ORDER BY updated_at DESC, rowid DESC")
            .map_err(db_err)?;
        let rows = st
            .query_map([repo], |r| Ok(RepoNote { id: r.get(0)?, repo: r.get(1)?, text: r.get(2)?, source: r.get(3)?, created_at: r.get(4)?, updated_at: r.get(5)? }))
            .map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// The headless runs starting or running (IKE-243).
    pub fn headless_going(&self) -> Result<u32, String> {
        let c = self.conn.lock().unwrap();
        c.query_row("SELECT COUNT(*) FROM executions WHERE mode = 'headless' AND observed IN ('starting', 'running')", [], |r| r.get(0)).map_err(db_err)
    }

    /// What takes a place of the run limit (12.3): the headless runs and the check that runs. `headless_going` stays `host.load`'s.
    pub fn places_going(&self) -> Result<u32, String> {
        let runs = self.headless_going()?;
        let c = self.conn.lock().unwrap();
        c.query_row("SELECT COUNT(*) FROM check_runs WHERE state = 'running'", [], |r| r.get::<_, u32>(0)).map(|checks| runs + checks).map_err(db_err)
    }

    /// The repos that keep notes.
    pub fn note_repos(&self) -> Result<Vec<String>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare("SELECT DISTINCT repo FROM repo_notes ORDER BY repo").map_err(db_err)?;
        let rows = st.query_map([], |r| r.get(0)).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// A new note of `repo`; refused when the repo keeps `NOTES_MAX` already, or the same text.
    pub fn note_add(&self, repo: &str, text: &str, source: &str) -> Result<RepoNote, String> {
        let c = self.conn.lock().unwrap();
        let (n, same): (usize, bool) = c
            .query_row("SELECT COUNT(*), COALESCE(MAX(text = ?2), 0) FROM repo_notes WHERE repo = ?1", params![repo, text], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(db_err)?;
        if n >= NOTES_MAX {
            return Err(format!("a repo keeps at most {NOTES_MAX} notes: delete one first"));
        }
        if same {
            return Err("the repo has this note already".into());
        }
        let now = now_iso();
        let note = RepoNote { id: new_id("nt")?, repo: repo.into(), text: text.into(), source: source.into(), created_at: now.clone(), updated_at: now };
        c.execute(
            "INSERT INTO repo_notes (id, repo, text, source, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![note.id, note.repo, note.text, note.source, note.created_at, note.updated_at],
        )
        .map_err(db_err)?;
        Ok(note)
    }

    pub fn note_update(&self, id: &str, text: &str) -> Result<bool, String> {
        let c = self.conn.lock().unwrap();
        c.execute("UPDATE repo_notes SET text = ?2, updated_at = ?3 WHERE id = ?1", params![id, text, now_iso()]).map(|n| n > 0).map_err(db_err)
    }

    pub fn note_delete(&self, id: &str) -> Result<bool, String> {
        self.conn.lock().unwrap().execute("DELETE FROM repo_notes WHERE id = ?1", [id]).map(|n| n > 0).map_err(db_err)
    }

    pub fn note_get(&self, id: &str) -> Result<Option<RepoNote>, String> {
        Ok(self.notes(None)?.into_iter().find(|n| n.id == id))
    }

    /// The names (never the values) of the host's variables a run was not given, written when it starts (IKE-272).
    pub fn execution_env_dropped_set(&self, id: &str, names: &[String]) -> Result<(), String> {
        let json = serde_json::to_string(names).map_err(|e| e.to_string())?;
        self.conn.lock().unwrap().execute("UPDATE executions SET env_dropped = ?2 WHERE id = ?1", params![id, json]).map(|_| ()).map_err(db_err)
    }

    /// Writes the wait of a step, only while the run and the step are `running`, the newest lần chạy is the one before `w.attempt` and the
    /// run has a retry left, those that wait counted. `false`: nothing was written. `w.wait` is not kept: the policy has it.
    pub(in crate::host) fn wfstep_wait(&self, run: &str, stage: &str, step: &str, w: &RetryWait) -> Result<bool, String> {
        let kept = serde_json::json!({ "attempt": w.attempt, "after": w.after, "at": w.at }).to_string();
        let sql = format!(
            "UPDATE wf_run_steps SET retry_wait = ?4 WHERE run_id = ?1 AND stage = ?2 AND step = ?3 AND state = 'running'
                 AND EXISTS (SELECT 1 FROM wf_runs WHERE id = ?1 AND state = 'running')
                 AND (SELECT MAX(attempt) FROM executions WHERE task_id = {task}) = ?5 - 1
                 AND {RETRIES_TAKEN} < {RETRIES_PER_RUN}",
            task = step_task("wf_run_steps"),
        );
        self.conn.lock().unwrap().execute(&sql, params![run, stage, step, kept, w.attempt]).map(|n| n == 1).map_err(db_err)
    }

    /// Whether the run has gone on after a restart of the host (17.7).
    pub(in crate::host) fn run_restarted(&self, run: &str) -> Result<bool, String> {
        self.conn.lock().unwrap().query_row("SELECT restarted FROM wf_runs WHERE id = ?1", [run], |r| r.get(0)).map_err(db_err)
    }

    /// Which automatic retry this lần chạy is; `None` for a start that somebody or a run made.
    pub(in crate::host) fn execution_retry(&self, id: &str) -> Result<Option<u32>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row("SELECT retry FROM executions WHERE id = ?1", [id], |r| r.get(0)).optional().map(Option::flatten).map_err(db_err)
    }

    /// The host has confirmed that everything that descends from this lần chạy has ended.
    pub(in crate::host) fn execution_gone_set(&self, id: &str) -> Result<(), String> {
        self.conn.lock().unwrap().execute("UPDATE executions SET gone = 1 WHERE id = ?1", [id]).map(drop).map_err(db_err)
    }

    /// Whether a fence held when the run started, as the host knew it then (IKE-271).
    pub fn execution_fenced_set(&self, id: &str, fenced: bool) -> Result<(), String> {
        self.conn.lock().unwrap().execute("UPDATE executions SET fenced = ?2 WHERE id = ?1", params![id, fenced]).map(|_| ()).map_err(db_err)
    }

    /// The model a run asked for, written when it starts (`default` for none).
    pub fn execution_model_set(&self, id: &str, model: &str) -> Result<(), String> {
        self.conn.lock().unwrap().execute("UPDATE executions SET model = ?2 WHERE id = ?1", params![id, model]).map(|_| ()).map_err(db_err)
    }

    /// The headless runs that started since `since`, with what `eval.stats` groups them by, newest first. No result is read here: a list of
    /// thousands of answers would hold the database and the memory (see `execution_results`).
    pub fn eval_rows(&self, since: &str) -> Result<Vec<EvalRow>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c
            .prepare(
                "SELECT e.id, e.observed, e.outcome, e.attempt, e.started_at, e.ended_at, e.cost_usd, e.turns, e.denied, e.model,
                        t.run_id, t.run_stage, t.run_step, s.role, r.workflow_id, r.name, r.settings
                 FROM executions e JOIN tasks t ON t.id = e.task_id
                 LEFT JOIN wf_runs r ON r.id = t.run_id
                 LEFT JOIN wf_run_steps s ON s.run_id = t.run_id AND s.stage = t.run_stage AND s.step = t.run_step
                 WHERE e.mode = 'headless' AND e.started_at >= ?1 ORDER BY e.started_at DESC",
            )
            .map_err(db_err)?;
        let rows = st
            .query_map([since], |r| {
                Ok(EvalRow {
                    execution: r.get(0)?,
                    observed: r.get(1)?,
                    outcome: r.get(2)?,
                    attempt: r.get(3)?,
                    started_at: r.get(4)?,
                    ended_at: r.get(5)?,
                    cost_usd: r.get(6)?,
                    turns: r.get(7)?,
                    denied: serde_json::from_str(&r.get::<_, String>(8)?).unwrap_or_default(),
                    model: r.get(9)?,
                    run: r.get(10)?,
                    stage: r.get(11)?,
                    step: r.get(12)?,
                    role: r.get(13)?,
                    workflow: r.get(14)?,
                    workflow_name: r.get(15)?,
                    settings: r.get(16)?,
                })
            })
            .map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// The results of these runs, by id (a few at a time: each may be 16 KiB).
    pub fn execution_results(&self, ids: &[String]) -> Result<Vec<(String, String)>, String> {
        let c = self.conn.lock().unwrap();
        let mut out = vec![];
        let mut st = c.prepare("SELECT id, result FROM executions WHERE id = ?1 AND result IS NOT NULL").map_err(db_err)?;
        for id in ids {
            if let Some(row) = st.query_row([id], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(db_err)? {
                out.push(row);
            }
        }
        Ok(out)
    }

    /// The workflow runs created since `since`: their workflow and state.
    pub fn wfruns_since(&self, since: &str) -> Result<Vec<(String, String)>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare("SELECT workflow_id, state FROM wf_runs WHERE created_at >= ?1").map_err(db_err)?;
        let rows = st.query_map([since], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    pub fn wfrun_snapshot(&self, id: &str) -> Result<String, String> {
        self.conn.lock().unwrap().query_row("SELECT snapshot FROM wf_runs WHERE id = ?1", [id], |r| r.get(0)).map_err(db_err)
    }

    /// A run that ended goes on (`wfrun.resume`, IKE-233), together or not at all: it is `running` again with no end; the `stages` given are
    /// `pending` with no note, and so are their steps that did not succeed; the stage gates the host closed when the run ended are deleted,
    /// so they are asked again (those the user decided stay). False: the run was in none of the states `from`, and nothing changed.
    pub(in crate::host) fn wfrun_resume(&self, id: &str, from: &[RunState], stages: &[String], by: &str, defs: &[AgentPin], s: &Signer) -> Result<bool, String> {
        let list = from.iter().map(|s| format!("'{}'", s.as_str())).collect::<Vec<_>>().join(",");
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let was: Option<(String, String)> = tx.query_row("SELECT state, task_id FROM wf_runs WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(db_err)?;
        if tx.execute(&format!("UPDATE wf_runs SET state = 'running', ended_at = NULL, end_reason = NULL WHERE id = ?1 AND state IN ({list})"), [id]).map_err(db_err)? == 0 {
            return Ok(false);
        }
        for st in stages {
            tx.execute("UPDATE wf_run_stages SET state = 'pending', note = NULL WHERE run_id = ?1 AND stage = ?2", params![id, st]).map_err(db_err)?;
            // a push that is going, or whose commit went out: its gate and the answer of the checks stay, and the stage only finishes it
            let out: bool = tx
                .query_row(
                    "SELECT EXISTS (SELECT 1 FROM gates WHERE kind = 'stage' AND run_id = ?1 AND run_stage = ?2 AND state = 'approved' \
                     AND CASE WHEN json_valid(push) THEN json_extract(push, '$.pushing') IS 1 OR json_extract(push, '$.pushed') IS NOT NULL END)",
                    params![id, st],
                    |r| r.get(0),
                )
                .map_err(db_err)?;
            if !out {
                // the answer of its checks goes: they are asked again (what else the text holds stays)
                tx.execute("UPDATE wf_run_stages SET checks = json_remove(checks, '$.rows', '$.fix', '$.note') WHERE run_id = ?1 AND stage = ?2 AND json_valid(checks)", params![id, st]).map_err(db_err)?;
                // and with it the approval: it does not count for what may be changed from here on. A stage without checks keeps it
                tx.execute(
                    "DELETE FROM gates WHERE kind = 'stage' AND run_id = ?1 AND run_stage = ?2 AND state = 'approved' \
                     AND EXISTS (SELECT 1 FROM wf_run_stages WHERE run_id = ?1 AND stage = ?2 AND checks IS NOT NULL)",
                    params![id, st],
                )
                .map_err(db_err)?;
            }
            tx.execute("UPDATE wf_run_steps SET state = 'pending', note = NULL, retry_wait = NULL WHERE run_id = ?1 AND stage = ?2 AND state != 'succeeded'", params![id, st]).map_err(db_err)?;
        }
        tx.execute("DELETE FROM gates WHERE kind = 'stage' AND run_id = ?1 AND state = 'rejected' AND decided_by = 'host'", [id]).map_err(db_err)?;
        let (state, task) = was.ok_or("host.db: the run just resumed is not there")?;
        // one run at a time for a Việc: another of its runs going refuses this one, and the whole resume is undone
        if let Some(item) = items::item_of_task_in(&tx, &task)?
            && items::run_going_in(&tx, &item, id)?
        {
            return Err(items::RUN_GOING.into());
        }
        agent_defs::pins_in(&tx, defs, by, Some(&task), s)?;
        append(&tx, &NewRow { from_state: Some(state), to_state: Some("running".into()), ..b_row(&tx, "wfrun.resumed", by, "run", id, Some(&task))? }, s)?;
        commit(tx, s)?;
        Ok(true)
    }

    /// The gate that ends a stage of a run, made `pending` for the root Task of the run when there is none, with what a push gate shows. True
    /// when this call made it.
    pub fn gate_ensure_stage(&self, task_id: &str, run: &str, stage: &str, label: &str, push: Option<&PushGate>) -> Result<(Gate, bool), String> {
        let push = push.map(push_json).transpose()?;
        let c = self.conn.lock().unwrap();
        let made = c
            .execute(
                "INSERT OR IGNORE INTO gates (id, task_id, kind, state, created_at, run_id, run_stage, label, push) VALUES (?1, ?2, 'stage', 'pending', ?3, ?4, ?5, ?6, ?7)",
                params![new_id("gt")?, task_id, now_iso(), run, stage, label, push],
            )
            .map_err(db_err)?;
        let gate = c.query_row(&format!("{GATE_SELECT} WHERE kind = 'stage' AND run_id = ?1 AND run_stage = ?2"), params![run, stage], gate_row).map_err(db_err)?;
        Ok((gate, made > 0))
    }

    /// The gate of a stage of a run, if one was made.
    pub fn gate_stage_get(&self, run: &str, stage: &str) -> Result<Option<Gate>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row(&format!("{GATE_SELECT} WHERE kind = 'stage' AND run_id = ?1 AND run_stage = ?2"), params![run, stage], gate_row).optional().map_err(db_err)
    }

    /// Writes what a push gate shows and how its push went, in any state. False when there is no such push gate.
    pub fn gate_push_set(&self, id: &str, push: &PushGate) -> Result<bool, String> {
        let j = push_json(push)?;
        let n = self.conn.lock().unwrap().execute("UPDATE gates SET push = ?2 WHERE id = ?1 AND push IS NOT NULL", params![id, j]).map_err(db_err)?;
        Ok(n > 0)
    }

    /// An approved push gate whose folder changed before its push: pending again, with the new content, undecided. False when it was not
    /// approved (or not a push gate).
    pub fn gate_push_reopen(&self, id: &str, push: &PushGate) -> Result<bool, String> {
        let j = push_json(push)?;
        let n = self
            .conn
            .lock()
            .unwrap()
            .execute("UPDATE gates SET state = 'pending', decided_at = NULL, decided_by = NULL, push = ?2 WHERE id = ?1 AND state = 'approved' AND push IS NOT NULL", params![id, j])
            .map_err(db_err)?;
        Ok(n > 0)
    }

    /// When the host starts: a push that was going when the host stopped is over. Its gate says so, and the Desktop can retry it.
    pub fn gates_push_interrupted(&self) -> Result<usize, String> {
        let rows: Vec<(String, String, String)> = {
            let c = self.conn.lock().unwrap();
            let mut st = c.prepare("SELECT id, state, push FROM gates WHERE push IS NOT NULL").map_err(db_err)?;
            let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(db_err)?;
            rows.collect::<Result<_, _>>().map_err(db_err)?
        };
        let mut n = 0;
        for (id, state, j) in rows {
            let Ok(mut p) = serde_json::from_str::<PushGate>(&j) else { continue };
            // words an older host put in a gate go (see `text_hash`), unless its push is done: that one says what was sent
            let old = !(state == "approved" && push_done_now(&p)) && p.text_hash != review::text_hash(&p.title, &p.body, &p.branch);
            if !old && !p.pushing {
                continue;
            }
            if old {
                (p.title, p.body) = (review::no_words_title(), String::new());
                if p.pushed.is_none() {
                    // a commit made for the push holds the old words in its message: with `committed` empty, a retry finds the folder changed
                    // and asks again, with that commit listed
                    p.committed = None;
                    if p.new_branch {
                        p.branch = review::branch_for(&p.title, &id);
                    }
                }
                p.text_hash = review::text_hash(&p.title, &p.body, &p.branch);
                p.rev = p.rev.saturating_add(1);
            }
            if p.pushing {
                p.pushing = false;
                p.error = Some(crate::lang::tr("Host đã dừng giữa lúc push; thử lại", "The host stopped during the push; retry"));
            }
            n += usize::from(self.gate_push_set(&id, &p)?);
        }
        Ok(n)
    }

    /// A run has ended: the stage gates it left `pending` are over. They are rejected (by the host), so no screen waits for them.
    pub fn gates_settle_run(&self, run: &str) -> Result<usize, String> {
        let c = self.conn.lock().unwrap();
        c.execute("UPDATE gates SET state = 'rejected', decided_at = ?2, decided_by = 'host' WHERE kind = 'stage' AND run_id = ?1 AND state = 'pending'", params![run, now_iso()]).map_err(db_err)
    }

    // Roles and workflows (Phase 4, W1). Each is its JSON; `host/workflow.rs` says what is sound before anything is kept.

    pub fn wf_role_get(&self, id: &str) -> Result<Option<Role>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row("SELECT json FROM wf_roles WHERE id = ?1", [id], |r| r.get::<_, String>(0)).optional().map_err(db_err)?.map(|j| parse_json(&j)).transpose()
    }

    /// In the order they were first kept.
    pub fn wf_roles(&self) -> Result<Vec<Role>, String> {
        wf_roles_in(&self.conn.lock().unwrap())
    }

    pub fn wf_role_delete(&self, id: &str) -> Result<bool, String> {
        let c = self.conn.lock().unwrap();
        Ok(c.execute("DELETE FROM wf_roles WHERE id = ?1", [id]).map_err(db_err)? > 0)
    }

    pub fn wf_workflow_get(&self, id: &str) -> Result<Option<Workflow>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row("SELECT json FROM wf_workflows WHERE id = ?1", [id], |r| r.get::<_, String>(0)).optional().map_err(db_err)?.map(|j| parse_json(&j)).transpose()
    }

    pub fn wf_workflows(&self) -> Result<Vec<Workflow>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare("SELECT json FROM wf_workflows ORDER BY rowid").map_err(db_err)?;
        let rows = st.query_map([], |r| r.get::<_, String>(0)).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
        rows.iter().map(|j| parse_json(j)).collect()
    }

    /// The stored text of one workflow, readable by this host or not.
    pub(in crate::host) fn wf_workflow_json(&self, id: &str) -> Result<Option<String>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row("SELECT json FROM wf_workflows WHERE id = ?1", [id], |r| r.get(0)).optional().map_err(db_err)
    }

    pub fn wf_workflow_delete(&self, id: &str) -> Result<bool, String> {
        self.wf_workflow_delete_recorded(id, None)
    }

    /// The delete, with its audit row in the same transaction. `false`: there was none, and nothing is written.
    pub(in crate::host) fn wf_workflow_delete_recorded(&self, id: &str, row: Option<(&NewRow, &Signer)>) -> Result<bool, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        // one id is in one of the two tables
        let chains = tx.execute("DELETE FROM wf_workflows WHERE id = ?1", [id]).map_err(db_err)?;
        if chains + tx.execute("DELETE FROM wf_graphs WHERE id = ?1", [id]).map_err(db_err)? == 0 {
            if let Some((_, s)) = row {
                s.abandon();
            }
            return Ok(false);
        }
        commit_recorded(tx, row)?;
        Ok(true)
    }

    pub fn extensions(&self) -> Result<Vec<Extension>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare("SELECT json FROM extensions ORDER BY rowid").map_err(db_err)?;
        let rows = st.query_map([], |r| r.get::<_, String>(0)).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
        rows.iter().map(|j| parse_json(j)).collect()
    }

    pub fn api_token_add(&self, name: &str, hash: &str, scopes: &[String]) -> Result<ApiToken, String> {
        let t = ApiToken { id: new_id("tok")?, name: name.into(), scopes: scopes.to_vec(), created_at: now_iso(), last_used_at: None };
        let c = self.conn.lock().unwrap();
        c.execute("INSERT INTO api_tokens (id, name, hash, scopes, created_at) VALUES (?1, ?2, ?3, ?4, ?5)", params![t.id, t.name, hash, scopes.join(" "), t.created_at]).map_err(db_err)?;
        Ok(t)
    }

    pub fn api_tokens(&self) -> Result<Vec<ApiToken>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare("SELECT id, name, scopes, created_at, last_used_at FROM api_tokens ORDER BY created_at").map_err(db_err)?;
        let rows = st.query_map([], api_token_row).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// The token whose secret has this hash, marked as used now.
    pub fn api_token_use(&self, hash: &str) -> Result<Option<ApiToken>, String> {
        let c = self.conn.lock().unwrap();
        let Some(t) = c.query_row("SELECT id, name, scopes, created_at, last_used_at FROM api_tokens WHERE hash = ?1", [hash], api_token_row).optional().map_err(db_err)? else { return Ok(None) };
        c.execute("UPDATE api_tokens SET last_used_at = ?1 WHERE id = ?2", params![now_iso(), t.id]).map_err(db_err)?;
        Ok(Some(t))
    }

    /// Forgets the token and rejects what it asked that still waits. False when there was no such token.
    pub fn api_token_revoke(&self, id: &str) -> Result<bool, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let n = tx.execute("DELETE FROM api_tokens WHERE id = ?1", [id]).map_err(db_err)?;
        tx.execute("UPDATE api_requests SET state = 'rejected', reason = 'the token was revoked', decided_at = ?1 WHERE token_id = ?2 AND state = 'pending'", params![now_iso(), id]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(n > 0)
    }

    /// A new pending request of a token, unless it has `max` pending already (then `None`).
    pub fn api_request_add(&self, token: &ApiToken, kind: &str, body: &serde_json::Value, max: usize) -> Result<Option<ApiRequest>, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        // revoked between the check of the token and now: its requests were rejected, and this one must not wait after them
        if tx.query_row("SELECT 1 FROM api_tokens WHERE id = ?1", [&token.id], |_| Ok(())).optional().map_err(db_err)?.is_none() {
            return Err("the token was revoked".into());
        }
        let pending: usize = tx.query_row("SELECT COUNT(*) FROM api_requests WHERE token_id = ?1 AND state = 'pending'", [&token.id], |r| r.get(0)).map_err(db_err)?;
        if pending >= max {
            return Ok(None);
        }
        let r = ApiRequest { id: new_id("req")?, token_id: token.id.clone(), token_name: token.name.clone(), kind: kind.into(), body: body.clone(), state: "pending".into(), result: None, reason: None, created_at: now_iso(), decided_at: None };
        tx.execute(
            "INSERT INTO api_requests (id, token_id, token_name, kind, body, state, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6)",
            params![r.id, r.token_id, r.token_name, r.kind, body.to_string(), r.created_at],
        )
        .map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(Some(r))
    }

    /// The paired account of the phone bot, if there is one.
    pub fn phone_get(&self) -> Result<Option<PhoneRow>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row("SELECT user_id, channel_id, last_id, enabled FROM phone_bot WHERE id = 1", [], |r| Ok(PhoneRow { user_id: r.get(0)?, channel_id: r.get(1)?, last_id: r.get(2)?, enabled: r.get(3)? }))
            .optional()
            .map_err(db_err)
    }

    /// Pairs: the one row is replaced.
    pub fn phone_put(&self, row: &PhoneRow) -> Result<(), String> {
        let c = self.conn.lock().unwrap();
        c.execute("INSERT INTO phone_bot (id, user_id, channel_id, last_id, enabled) VALUES (1, ?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET user_id = ?1, channel_id = ?2, last_id = ?3, enabled = ?4", rusqlite::params![row.user_id, row.channel_id, row.last_id, row.enabled]).map(|_| ()).map_err(db_err)
    }

    /// The newest message read: a restart does not read it again.
    pub fn phone_seen(&self, last_id: &str) -> Result<(), String> {
        let c = self.conn.lock().unwrap();
        c.execute("UPDATE phone_bot SET last_id = ?1 WHERE id = 1", [last_id]).map(|_| ()).map_err(db_err)
    }

    pub fn phone_enabled(&self, on: bool) -> Result<(), String> {
        let c = self.conn.lock().unwrap();
        c.execute("UPDATE phone_bot SET enabled = ?1 WHERE id = 1", [on]).map(|_| ()).map_err(db_err)
    }

    /// The profile as JSON, if the app ever set one.
    pub fn phone_profile_get(&self) -> Result<Option<String>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row("SELECT body FROM phone_profile WHERE id = 1", [], |r| r.get(0)).optional().map_err(db_err)
    }

    pub fn phone_profile_put(&self, body: &str) -> Result<(), String> {
        let c = self.conn.lock().unwrap();
        c.execute("INSERT INTO phone_profile (id, body) VALUES (1, ?1) ON CONFLICT(id) DO UPDATE SET body = ?1", [body]).map(|_| ()).map_err(db_err)
    }

    /// A proposal of the phone bot, waiting for the user: a request of the pseudo token `phone-bot`, with the `code` that approves it on the
    /// phone (none: only the app approves it). `None` when `max` of them wait already.
    pub fn phone_proposal_add(&self, owner: &Owner, kind: &str, body: &serde_json::Value, code: Option<&str>, max: usize) -> Result<Option<ApiRequest>, String> {
        let c = self.conn.lock().unwrap();
        let pending: usize = c.query_row("SELECT COUNT(*) FROM api_requests WHERE token_id = ?1 AND state = 'pending'", [owner.id], |r| r.get(0)).map_err(db_err)?;
        if pending >= max {
            return Ok(None);
        }
        let r = ApiRequest { id: new_id("req")?, token_id: owner.id.into(), token_name: owner.name.into(), kind: kind.into(), body: body.clone(), state: "pending".into(), result: None, reason: None, created_at: now_iso(), decided_at: None };
        c.execute(
            "INSERT INTO api_requests (id, token_id, token_name, kind, body, state, created_at, code) VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6, ?7)",
            params![r.id, r.token_id, r.token_name, r.kind, body.to_string(), r.created_at, code],
        )
        .map_err(db_err)?;
        Ok(Some(r))
    }

    /// The proposal a code names (a code is never given to two that wait, so the newest holds it).
    pub fn phone_proposal_by_code(&self, code: &str) -> Result<Option<ApiRequest>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row(&format!("{API_REQUEST_SELECT} WHERE token_id = ?1 AND code = ?2 ORDER BY created_at DESC, rowid DESC LIMIT 1"), params![PHONE_TOKEN, code], api_request_row).optional().map_err(db_err)
    }

    /// The latest proposals of one asker (`token_id`: Discord's or a phone page's), newest first: what its bot is told became of them.
    pub fn phone_proposals_recent(&self, owner: &str, limit: usize) -> Result<Vec<ApiRequest>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare(&format!("{API_REQUEST_SELECT} WHERE token_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT ?2")).map_err(db_err)?;
        let rows = st.query_map(params![owner, limit as i64], api_request_row).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// Approved proposals of `owner` that made a Task or run and were not reported to the chat yet (`reason` is set to `reported` when they
    /// are), made since `since`: what finished is told once, and what finished long ago is not told at all.
    pub fn phone_proposals_unreported(&self, owner: &str, since: &str) -> Result<Vec<ApiRequest>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare(&format!("{API_REQUEST_SELECT} WHERE token_id = ?1 AND state = 'approved' AND result IS NOT NULL AND reason IS NULL AND created_at >= ?2 ORDER BY created_at LIMIT 20")).map_err(db_err)?;
        let rows = st.query_map(params![owner, since], api_request_row).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// Whether a waiting proposal has this code already.
    pub fn phone_code_waits(&self, code: &str) -> Result<bool, String> {
        let c = self.conn.lock().unwrap();
        c.query_row("SELECT 1 FROM api_requests WHERE token_id = ?1 AND code = ?2 AND state = 'pending'", params![PHONE_TOKEN, code], |_| Ok(())).optional().map(|r| r.is_some()).map_err(db_err)
    }

    /// Proposals with a code, and the phone page's (decided by a button), that waited since before `before` are rejected: neither stays good
    /// for ever. `phone-web:` is `PHONE_WEB_PREFIX`.
    pub fn phone_proposals_expire(&self, before: &str) -> Result<usize, String> {
        let c = self.conn.lock().unwrap();
        c.execute(
            "UPDATE api_requests SET state = 'rejected', reason = 'expired', decided_at = ?3 WHERE state = 'pending' AND created_at < ?2 AND ((token_id = ?1 AND code IS NOT NULL) OR token_id LIKE 'phone-web:%')",
            params![PHONE_TOKEN, before, now_iso()],
        )
        .map_err(db_err)
    }

    /// The paired account is forgotten: what it was asked is not decided later.
    pub fn phone_proposals_reject(&self, owner: &str, why: &str) -> Result<usize, String> {
        let c = self.conn.lock().unwrap();
        c.execute("UPDATE api_requests SET state = 'rejected', reason = ?2, decided_at = ?3 WHERE token_id = ?1 AND state = 'pending'", params![owner, why, now_iso()]).map_err(db_err)
    }

    /// Whether what a request was filed under is gone: a revoked API token, or a phone no longer paired (the Discord bot's own are
    /// rejected when its account is revoked).
    pub fn request_owner_gone(&self, token_id: &str) -> bool {
        if token_id == PHONE_TOKEN {
            return false;
        }
        if let Some(id) = token_id.strip_prefix(MONITOR_PREFIX) {
            return self.monitors().is_ok_and(|l| !l.iter().any(|(m, _)| m.id == id));
        }
        if let Some(device) = token_id.strip_prefix(PHONE_WEB_PREFIX) {
            return self.phone_devices().is_ok_and(|l| !l.iter().any(|d| d.id == device));
        }
        if let Some(task) = token_id.strip_prefix(AGENT_PREFIX) {
            return self.task_get(task).is_ok_and(|t| t.is_none());
        }
        self.api_tokens().is_ok_and(|l| !l.iter().any(|t| t.id == token_id))
    }

    pub fn phone_device_add(&self, name: &str, token_hash: &str) -> Result<PhoneDevice, String> {
        let c = self.conn.lock().unwrap();
        let d = PhoneDevice { id: new_id("dev")?, name: name.into(), created_at: now_iso(), last_seen: None };
        c.execute("INSERT INTO phone_devices (id, name, token_hash, created_at) VALUES (?1, ?2, ?3, ?4)", params![d.id, d.name, token_hash, d.created_at]).map_err(db_err)?;
        Ok(d)
    }

    /// The phone a token hash belongs to. `touch`: its last use is now (not for the page's poll, which comes every second or two).
    pub fn phone_device_use(&self, token_hash: &str, touch: bool) -> Result<Option<PhoneDevice>, String> {
        let c = self.conn.lock().unwrap();
        if touch {
            c.execute("UPDATE phone_devices SET last_seen = ?2 WHERE token_hash = ?1", params![token_hash, now_iso()]).map_err(db_err)?;
        }
        c.query_row("SELECT id, name, created_at, last_seen FROM phone_devices WHERE token_hash = ?1", [token_hash], |r| Ok(PhoneDevice { id: r.get(0)?, name: r.get(1)?, created_at: r.get(2)?, last_seen: r.get(3)? }))
            .optional()
            .map_err(db_err)
    }

    pub fn phone_devices(&self) -> Result<Vec<PhoneDevice>, String> {
        let c = self.conn.lock().unwrap();
        let mut q = c.prepare("SELECT id, name, created_at, last_seen FROM phone_devices ORDER BY created_at, rowid").map_err(db_err)?;
        let rows = q.query_map([], |r| Ok(PhoneDevice { id: r.get(0)?, name: r.get(1)?, created_at: r.get(2)?, last_seen: r.get(3)? })).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// `false` when no phone has this id.
    pub fn phone_device_delete(&self, id: &str) -> Result<bool, String> {
        let c = self.conn.lock().unwrap();
        c.execute("DELETE FROM phone_devices WHERE id = ?1", [id]).map(|n| n > 0).map_err(db_err)
    }

    pub fn phone_web_get(&self) -> Result<PhoneWebRow, String> {
        let c = self.conn.lock().unwrap();
        c.query_row("SELECT enabled, ts_name, lan FROM phone_web WHERE id = 1", [], |r| Ok(PhoneWebRow { enabled: r.get(0)?, ts_name: r.get(1)?, lan: r.get(2)? })).optional().map(Option::unwrap_or_default).map_err(db_err)
    }

    /// The switches only: the PIN and the approval address are written by their own calls, so this never puts back an old count of them.
    pub fn phone_web_put(&self, row: &PhoneWebRow) -> Result<(), String> {
        let c = self.conn.lock().unwrap();
        c.execute(
            "INSERT INTO phone_web (id, enabled, ts_name, lan) VALUES (1, ?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, ts_name = excluded.ts_name, lan = excluded.lan",
            params![row.enabled, row.ts_name, row.lan],
        )
        .map(|_| ())
        .map_err(db_err)
    }

    /// The PIN's hash and salt, and the wrong tries since it was set or last right.
    pub fn phone_web_pin(&self) -> Result<PhoneWebPin, String> {
        let c = self.conn.lock().unwrap();
        c.query_row("SELECT pin_hash, pin_salt, pin_wrong, lan_approve_ip FROM phone_web WHERE id = 1", [], |r| Ok(PhoneWebPin { hash: r.get(0)?, salt: r.get(1)?, wrong: r.get(2)?, lan_approve_ip: r.get(3)? }))
            .optional()
            .map(Option::unwrap_or_default)
            .map_err(db_err)
    }

    /// A new PIN (or none): the wrong tries start again.
    pub fn phone_web_pin_set(&self, hash: Option<&str>, salt: Option<&str>) -> Result<(), String> {
        let c = self.conn.lock().unwrap();
        c.execute("INSERT OR IGNORE INTO phone_web (id, enabled) VALUES (1, 0)", []).map_err(db_err)?;
        c.execute("UPDATE phone_web SET pin_hash = ?1, pin_salt = ?2, pin_wrong = 0 WHERE id = 1", params![hash, salt]).map(|_| ()).map_err(db_err)
    }

    pub fn phone_web_pin_wrong(&self, wrong: u32) -> Result<(), String> {
        let c = self.conn.lock().unwrap();
        c.execute("UPDATE phone_web SET pin_wrong = ?1 WHERE id = 1", [wrong]).map(|_| ()).map_err(db_err)
    }

    pub fn phone_web_lan_approve(&self, ip: Option<&str>) -> Result<(), String> {
        let c = self.conn.lock().unwrap();
        c.execute("UPDATE phone_web SET lan_approve_ip = ?1 WHERE id = 1", [ip]).map(|_| ()).map_err(db_err)
    }

    pub fn phone_delete(&self) -> Result<(), String> {
        let c = self.conn.lock().unwrap();
        c.execute("DELETE FROM phone_bot", []).map(|_| ()).map_err(db_err)
    }

    /// Requests approved by a host that stopped before it made what they asked: they are failed, as nothing was made.
    pub fn api_reconcile(&self) -> Result<usize, String> {
        let c = self.conn.lock().unwrap();
        c.execute("UPDATE api_requests SET state = 'failed', reason = 'the host stopped while it was being made' WHERE state = 'approved' AND result IS NULL", []).map_err(db_err)
    }

    pub fn api_request(&self, id: &str) -> Result<Option<ApiRequest>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row(&format!("{API_REQUEST_SELECT} WHERE id = ?1"), [id], api_request_row).optional().map_err(db_err)
    }

    /// The host's monitors with what their last run saw (`snapshot`, JSON), oldest first. `rule_void` is the host's own, never the body's: it
    /// says `fence` for a row whose `fence_void` is set (V1-7 12.9, M1), and nothing else is stored.
    pub fn monitors(&self) -> Result<Vec<(HostMonitor, Option<String>)>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare("SELECT id, body, snapshot, last_run, last_error, created_at, fence_void IS NOT NULL FROM host_monitors ORDER BY created_at, rowid").map_err(db_err)?;
        let rows = st
            .query_map([], |r| {
                let body: String = r.get(1)?;
                Ok((r.get::<_, String>(0)?, body, r.get::<_, Option<String>>(2)?, r.get::<_, Option<String>>(3)?, r.get::<_, Option<String>>(4)?, r.get::<_, String>(5)?, r.get::<_, bool>(6)?))
            })
            .map_err(db_err)?;
        let mut out = vec![];
        for row in rows {
            let (id, body, snapshot, last_run, last_error, created_at, voided) = row.map_err(db_err)?;
            let m: HostMonitor = serde_json::from_str(&body).map_err(|e| format!("monitor {id}: {e}"))?;
            out.push((HostMonitor { id, last_run, last_error, created_at, rule_void: voided.then(|| "fence".to_string()), ..m }, snapshot));
        }
        Ok(out)
    }

    /// What a monitor is stored as: the Desktop's fields, never what the host says (`lastRun`, `lastError`, `createdAt`, `ruleVoid`).
    fn monitor_body(m: &HostMonitor) -> Result<String, String> {
        serde_json::to_string(&HostMonitor { last_run: None, last_error: None, created_at: String::new(), rule_void: None, approval_hash: None, ..m.clone() }).map_err(|e| e.to_string())
    }

    /// Saves what the Desktop gave; `fresh` forgets what the last run saw, so the next run is a baseline again. A row voided for the fence
    /// (`fence_void`) takes no approval from a save: the statement strips `ruleHash` and `ruleContent` from the body in SQL, so a save that read the
    /// row before the void cannot bring the old approval back (V1-7 M1). Only `monitor_approve` lifts it.
    pub fn monitor_put(&self, m: &HostMonitor, fresh: bool) -> Result<(), String> {
        let body = Self::monitor_body(m)?;
        let c = self.conn.lock().unwrap();
        c.execute(
            "INSERT INTO host_monitors (id, body, created_at) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET
             body = CASE WHEN fence_void IS NULL THEN ?2 ELSE json_remove(?2, '$.ruleHash', '$.ruleContent') END,
             snapshot = CASE WHEN ?4 THEN NULL ELSE snapshot END",
            params![m.id, body, m.created_at, fresh],
        )
        .map(|_| ())
        .map_err(db_err)
    }

    /// What a run saw and how it ended. `snapshot` none leaves the last one (a run that failed saw nothing).
    pub fn monitor_ran(&self, id: &str, snapshot: Option<&str>, at: &str, error: Option<&str>) -> Result<(), String> {
        let c = self.conn.lock().unwrap();
        c.execute("UPDATE host_monitors SET snapshot = COALESCE(?2, snapshot), last_run = ?3, last_error = ?4 WHERE id = ?1", params![id, snapshot, at, error]).map(|_| ()).map_err(db_err)
    }

    /// The runs `by` started since `since`: what a monitor's rule may start is counted from what is kept, so a new host does not start the
    /// count again.
    pub fn runs_by(&self, by: &str, since: &str) -> Result<usize, String> {
        runs_by_in(&self.conn.lock().unwrap(), by, since)
    }

    /// Work going on in a folder or under it: a run not ended, or a Task running there. No pull request is made from under it (IKE-199).
    /// `except_run`: that run, its root Task and its Tasks do not count (a push gate's own run waits for it).
    pub fn busy_in(&self, cwd: &str, except_run: Option<&str>) -> Result<usize, String> {
        let c = self.conn.lock().unwrap();
        let q = "SELECT (SELECT COUNT(*) FROM wf_runs r JOIN tasks t ON t.id = r.task_id WHERE r.ended_at IS NULL AND (?2 IS NULL OR r.id <> ?2)
                         AND (t.cwd = ?1 OR substr(t.cwd, 1, length(?1) + 1) = ?1 || '/'))
                      + (SELECT COUNT(*) FROM tasks t WHERE t.observed = 'running'
                         AND (?2 IS NULL OR (t.run_id IS NOT ?2 AND t.id NOT IN (SELECT task_id FROM wf_runs WHERE id = ?2)))
                         AND (t.cwd = ?1 OR substr(t.cwd, 1, length(?1) + 1) = ?1 || '/'))";
        c.query_row(q, params![cwd, except_run], |r| r.get(0)).map_err(db_err)
    }

    /// The folders of every run not ended and every Task running, but `except_run`'s (see `busy_in`).
    pub fn busy_cwds(&self, except_run: Option<&str>) -> Result<Vec<String>, String> {
        let c = self.conn.lock().unwrap();
        let q = "SELECT t.cwd FROM wf_runs r JOIN tasks t ON t.id = r.task_id WHERE r.ended_at IS NULL AND (?1 IS NULL OR r.id <> ?1)
                 UNION SELECT t.cwd FROM tasks t WHERE t.observed = 'running'
                   AND (?1 IS NULL OR (t.run_id IS NOT ?1 AND t.id NOT IN (SELECT task_id FROM wf_runs WHERE id = ?1)))";
        let mut st = c.prepare(q).map_err(db_err)?;
        let rows = st.query_map(params![except_run], |r| r.get(0)).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// The runs that have not ended in the folder `cwd`, whoever started them.
    pub fn runs_going_in(&self, cwd: &str) -> Result<usize, String> {
        runs_going_in_in(&self.conn.lock().unwrap(), cwd)
    }

    /// Deletes a monitor, and rejects what it proposed that still waits. False when there was none.
    pub fn monitor_delete(&self, id: &str) -> Result<bool, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let n = tx.execute("DELETE FROM host_monitors WHERE id = ?1", [id]).map_err(db_err)?;
        tx.execute("UPDATE api_requests SET state = 'rejected', reason = 'the monitor was deleted', decided_at = ?1 WHERE token_id = ?2 AND state = 'pending'", params![now_iso(), format!("{MONITOR_PREFIX}{id}")]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(n > 0)
    }

    /// The newest 100, of one state when `state` is given.
    pub fn api_requests(&self, state: Option<&str>) -> Result<Vec<ApiRequest>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare(&format!("{API_REQUEST_SELECT} WHERE ?1 IS NULL OR state = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 100")).map_err(db_err)?;
        let rows = st.query_map([state], api_request_row).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// Moves a request from `from` to `to`, only if it is in `from` now: two who approve at once cannot both. False when it was not.
    /// One that goes back to wait has no time of a decision any more, so that its age counts from the next one.
    pub fn api_request_move(&self, id: &str, from: &str, to: &str, result: Option<&str>, reason: Option<&str>) -> Result<bool, String> {
        let c = self.conn.lock().unwrap();
        let n = c
            .execute(
                "UPDATE api_requests SET state = ?3, result = COALESCE(?4, result), reason = COALESCE(?5, reason), decided_at = CASE WHEN ?3 = 'pending' THEN NULL ELSE COALESCE(decided_at, ?6) END WHERE id = ?1 AND state = ?2",
                params![id, from, to, result, reason, now_iso()],
            )
            .map_err(db_err)?;
        Ok(n > 0)
    }

    /// The reactions module of an extension, if it has one.
    pub fn ext_module(&self, id: &str) -> Result<Option<Vec<u8>>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row("SELECT module FROM extensions WHERE id = ?1", [id], |r| r.get::<_, Option<Vec<u8>>>(0)).optional().map(Option::flatten).map_err(db_err)
    }

    /// One change to an extension, all of it or none: drops the workflows and roles named, keeps the roles and workflows given, and keeps
    /// `ext` (or, when none, forgets the extension `id`).
    pub fn ext_apply(&self, id: &str, ext: Option<(&Extension, Option<&[u8]>)>, drop_workflows: &[String], drop_roles: &[String], roles: &[Role], workflows: &[Workflow]) -> Result<(), String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let now = now_iso();
        for w in drop_workflows {
            tx.execute("DELETE FROM wf_workflows WHERE id = ?1", [w]).map_err(db_err)?;
        }
        for r in drop_roles {
            tx.execute("DELETE FROM wf_roles WHERE id = ?1", [r]).map_err(db_err)?;
        }
        for r in roles {
            wf_role_upsert(&tx, r, &now)?;
        }
        for w in workflows {
            graphs::apart(&tx, "wf_graphs", &w.id, &w.name)?;
            let json = serde_json::to_string(w).map_err(|e| e.to_string())?;
            tx.execute("INSERT INTO wf_workflows (id, name, json, updated_at) VALUES (?1, ?2, ?3, ?4)", params![w.id, w.name.trim(), json, now]).map_err(|e| match e {
                rusqlite::Error::SqliteFailure(f, _) if f.code == rusqlite::ErrorCode::ConstraintViolation => format!("the name {} is used by another workflow", w.name.trim()),
                e => db_err(e),
            })?;
        }
        match ext {
            Some((e, module)) => {
                let json = serde_json::to_string(e).map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO extensions (id, json, updated_at, module) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at, module = excluded.module",
                    params![id, json, now, module],
                )
                .map_err(db_err)?;
            }
            None => {
                tx.execute("DELETE FROM extensions WHERE id = ?1", [id]).map_err(db_err)?;
            }
        }
        tx.commit().map_err(db_err)
    }

    /// Keeps roles and workflows together, or none of them: replacing what has the same `id`. Two workflows cannot have the same name.
    pub fn wf_apply(&self, roles: &[Role], workflows: &[Workflow]) -> Result<(), String> {
        self.wf_apply_recorded(roles, workflows, None)
    }

    /// `wf_apply` with the decision's audit row in the same transaction.
    pub(in crate::host) fn wf_apply_recorded(&self, roles: &[Role], workflows: &[Workflow], row: Option<(&NewRow, &Signer)>) -> Result<(), String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let now = now_iso();
        for r in roles {
            wf_role_upsert(&tx, r, &now)?;
        }
        for w in workflows {
            graphs::apart(&tx, "wf_graphs", &w.id, &w.name)?;
            let json = serde_json::to_string(w).map_err(|e| e.to_string())?;
            tx.execute(
                "INSERT INTO wf_workflows (id, name, json, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET name = excluded.name, json = excluded.json, updated_at = excluded.updated_at",
                params![w.id, w.name.trim(), json, now],
            )
            .map_err(|e| match e {
                rusqlite::Error::SqliteFailure(f, _) if f.code == rusqlite::ErrorCode::ConstraintViolation => format!("the name {} is used by another workflow", w.name.trim()),
                e => db_err(e),
            })?;
        }
        commit_recorded(tx, row)
    }

    /// The Plans that are approved or running: the ones a host that has just started has lost.
    pub fn plans_open(&self) -> Result<Vec<String>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare("SELECT id FROM plans WHERE state IN ('approved', 'running') ORDER BY rowid").map_err(db_err)?;
        let rows = st.query_map([], |r| r.get(0)).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    pub fn step_set(&self, plan_id: &str, key: &str, state: StepState, note: Option<&str>) -> Result<(), String> {
        self.conn
            .lock()
            .unwrap()
            .execute("UPDATE plan_steps SET state = ?3, note = COALESCE(?4, note) WHERE plan_id = ?1 AND key = ?2", params![plan_id, key, state.as_str(), note])
            .map_err(db_err)?;
        Ok(())
    }

    /// The Task made for a step, if it has been.
    pub fn task_of_step(&self, plan_id: &str, key: &str) -> Result<Option<Task>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row(&format!("{TASK_SELECT} WHERE plan_id = ?1 AND step_key = ?2"), params![plan_id, key], task_row).optional().map_err(db_err)
    }
}

const PLAN_SELECT: &str = "SELECT id, task_id, state, execution_id, created_at, decided_at, decided_by FROM plans";

fn plan_row(r: &Row) -> rusqlite::Result<Plan> {
    Ok(Plan {
        id: r.get(0)?,
        task_id: r.get(1)?,
        state: word(r, 2, PlanState::parse)?,
        execution: r.get(3)?,
        created_at: r.get(4)?,
        decided_at: r.get(5)?,
        decided_by: r.get(6)?,
        steps: vec![],
    })
}

/// The last column says a Task is the root of a run. `wf_runs` is scanned for it, `task_id` behind `snapshot`: not for a step, which is no root.
const TASK_SELECT: &str = "SELECT id, title, prompt, cwd, repo, desired, observed, created_at, updated_at, legacy_kind, legacy_id, grant_json, plan_id, step_key, run_id, run_stage, run_step, run_round, decided_by, origin, CASE WHEN run_id IS NULL AND plan_id IS NULL THEN tasks.id IN (SELECT task_id FROM wf_runs) ELSE 0 END FROM tasks";
const GATE_SELECT: &str = "SELECT id, task_id, kind, state, execution_id, created_at, decided_at, decided_by, run_id, run_stage, label, push,
    (SELECT CASE WHEN s.checks IS NULL THEN NULL WHEN NOT json_valid(s.checks) THEN 'deciding' WHEN json_type(s.checks) <> 'object' THEN 'deciding' \
     ELSE CAST(json_extract(s.checks, '$.changed') AS TEXT) END FROM wf_run_stages s WHERE s.run_id = gates.run_id AND s.stage = gates.run_stage), \
    (SELECT json_group_array(json_array(x.ord, x.name, x.state, CASE WHEN typeof(x.condition) = 'text' THEN x.condition END, \
         json(CASE WHEN EXISTS (SELECT 1 FROM gates g WHERE g.kind = 'stage' AND g.run_id = x.run_id AND g.run_stage = x.stage) THEN 'true' ELSE 'false' END))) \
     FROM wf_run_stages x WHERE x.run_id = COALESCE(gates.run_id, (SELECT run_id FROM tasks WHERE id = gates.task_id)) \
     AND x.ord < (SELECT y.ord FROM wf_run_stages y WHERE y.run_id = x.run_id AND y.stage = COALESCE(gates.run_stage, (SELECT run_stage FROM tasks WHERE id = gates.task_id)))) FROM gates";
const EXECUTION_SELECT: &str = "SELECT id, task_id, attempt, session, desired, observed, claude_session, started_at, ended_at, exit_code,
    runtime, mode, COALESCE(runtime_session, claude_session), cost_usd, turns, result, denied,
    outcome, failure, limit_kind, limit_resets_at, run_phase, decided_by, fenced, env_dropped, agent_id, agent_version FROM executions";

/// The refused tool names as the column keeps them: a JSON list, at most `DENIED_MAX` names of `TOOL_NAME_MAX` bytes.
fn denied_json(names: &[String]) -> String {
    let kept: Vec<String> = names.iter().take(DENIED_MAX).map(|n| crate::host::runtime::cut_text(n, TOOL_NAME_MAX)).collect();
    serde_json::to_string(&kept).unwrap_or_else(|_| "[]".into())
}

fn word<T>(row: &Row, i: usize, parse: fn(&str) -> Option<T>) -> rusqlite::Result<T> {
    let s: String = row.get(i)?;
    parse(&s).ok_or_else(|| rusqlite::Error::FromSqlConversionFailure(i, rusqlite::types::Type::Text, format!("unknown value {s:?}").into()))
}

fn task_row(r: &Row) -> rusqlite::Result<Task> {
    let kind: Option<String> = r.get(9)?;
    let id: Option<String> = r.get(10)?;
    Ok(Task {
        id: r.get(0)?,
        title: r.get(1)?,
        prompt: r.get(2)?,
        cwd: r.get(3)?,
        repo: r.get(4)?,
        desired: word(r, 5, TaskDesired::parse)?,
        observed: word(r, 6, TaskObserved::parse)?,
        created_at: r.get(7)?,
        updated_at: r.get(8)?,
        legacy: kind.zip(id).map(|(kind, id)| Legacy { kind, id }),
        // A grant that cannot be read is an error, never "no grant": a Task must not lose its ceiling.
        grant: r
            .get::<_, Option<String>>(11)?
            .map(|j| serde_json::from_str(&j).map_err(|e| rusqlite::Error::FromSqlConversionFailure(11, rusqlite::types::Type::Text, e.into())))
            .transpose()?,
        plan: r.get::<_, Option<String>>(12)?.zip(r.get::<_, Option<String>>(13)?).map(|(plan, step)| PlanLink { plan, step }),
        run: match (r.get::<_, Option<String>>(14)?, r.get::<_, Option<String>>(15)?, r.get::<_, Option<String>>(16)?) {
            (Some(run), Some(stage), Some(step)) => Some(RunLink { run, stage, step, round: r.get(17)? }),
            _ => None,
        },
        decided_by: r.get(18)?,
        origin: r.get(19)?,
        run_root: r.get(20)?,
    })
}

fn push_json(p: &PushGate) -> Result<String, String> {
    serde_json::to_string(p).map_err(|e| format!("database: {e}"))
}

fn gate_row(r: &Row) -> rusqlite::Result<Gate> {
    Ok(Gate {
        id: r.get(0)?,
        task_id: r.get(1)?,
        kind: word(r, 2, GateKind::parse)?,
        state: word(r, 3, GateState::parse)?,
        execution: r.get(4)?,
        created_at: r.get(5)?,
        decided_at: r.get(6)?,
        decided_by: r.get(7)?,
        run: r.get(8)?,
        stage: r.get(9)?,
        label: r.get(10)?,
        // JSON that does not read is no payload: the gate is then a plain stage gate, never a panic
        push: r.get::<_, Option<String>>(11)?.and_then(|j| serde_json::from_str(&j).ok()),
        // a word this host does not know is the graver one
        check_fix: r.get::<_, Option<String>>(12)?.map(|changed| CheckFix { deciding: changed != "files" }),
        passed_over: gate_passed_over(&r.get::<_, String>(13)?),
    })
}

/// One column read leniently, for the typed assignee (V2-5): `Some(None)` is NULL, `Some(Some(t))` is text that is UTF-8, and `None` is anything else (a
/// blob, a number, bad UTF-8). Never an error, so a value written by SQL cannot fail a read of a Việc.
fn cell_text(r: &Row, i: usize) -> Option<Option<String>> {
    match r.get_ref(i) {
        Ok(rusqlite::types::ValueRef::Null) => Some(None),
        Ok(rusqlite::types::ValueRef::Text(t)) => String::from_utf8(t.to_vec()).ok().map(Some),
        _ => None,
    }
}

/// The name of the Role `id`, read for the typed assignee of a Việc (V2-5): one row's `json`, read leniently (a value that is not text is no name) and
/// parsed. `None`: no row, a `json` that is not text, or one that does not parse (a Role deleted with its record left as a tombstone has no row).
fn role_name_in(c: &Connection, id: &str) -> Result<Option<String>, String> {
    let json = c
        .query_row("SELECT json FROM wf_roles WHERE id = ?1", [id], |r| Ok(cell_text(r, 0).flatten()))
        .optional()
        .map_err(db_err)?
        .flatten();
    Ok(json.and_then(|j| parse_json::<Role>(&j).ok()).map(|r| r.name))
}

/// `wf_roles` on a connection the caller holds, so a start reads the Roles and their definitions under one lock (V2-2, 14.1 decision 1).
fn wf_roles_in(c: &Connection) -> Result<Vec<Role>, String> {
    let mut st = c.prepare("SELECT json FROM wf_roles ORDER BY rowid").map_err(db_err)?;
    let rows = st.query_map([], |r| r.get::<_, String>(0)).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
    rows.iter().map(|j| parse_json(j)).collect()
}

fn execution_row(r: &Row) -> rusqlite::Result<Execution> {
    Ok(Execution {
        id: r.get(0)?,
        task_id: r.get(1)?,
        attempt: r.get(2)?,
        session: r.get(3)?,
        desired: word(r, 4, ExecutionDesired::parse)?,
        observed: word(r, 5, ExecutionObserved::parse)?,
        claude_session: r.get(6)?,
        started_at: r.get(7)?,
        ended_at: r.get(8)?,
        exit_code: r.get(9)?,
        runtime: r.get(10)?,
        mode: word(r, 11, RunMode::parse)?,
        runtime_session: r.get(12)?,
        cost_usd: r.get(13)?,
        turns: r.get(14)?,
        result: r.get(15)?,
        denied: serde_json::from_str::<Vec<String>>(&r.get::<_, String>(16)?).unwrap_or_default(),
        outcome: r.get::<_, Option<String>>(17)?.as_deref().and_then(RunOutcome::parse),
        failure: r.get(18)?,
        limit_kind: r.get(19)?,
        limit_resets_at: r.get(20)?,
        run_phase: r.get::<_, Option<String>>(21)?.as_deref().and_then(RunPhase::parse),
        decided_by: r.get(22)?,
        fenced: r.get(23)?,
        env_dropped: r.get::<_, Option<String>>(24)?.and_then(|j| serde_json::from_str(&j).ok()),
        agent_id: r.get(25)?,
        agent_version: r.get(26)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("iketerm-store-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn new_task(title: &str) -> NewTask {
        NewTask { title: title.into(), prompt: "do it".into(), cwd: "/tmp/repo".into(), repo: None, legacy: None, grant: None }
    }

    /// The name of the function a source line declares, if it declares one.
    fn fn_name(line: &str) -> Option<String> {
        let mut t = line.trim_start();
        if let Some(r) = t.strip_prefix("pub") {
            t = r;
            if t.starts_with('(') {
                t = &t[t.find(')')? + 1..];
            }
            t = t.trim_start();
        }
        for q in ["const ", "async ", "unsafe "] {
            t = t.strip_prefix(q).unwrap_or(t);
        }
        let t = t.strip_prefix("fn ")?;
        Some(t.chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect())
    }

    /// Writers that change a row a person decides (a Việc's status, a gate, a Plan, a run) and are no decision, each with the V0-4 row that makes it
    /// kind O or the reason it is not one: `(file, function, reason)`. A new writer fails the scan until it is audited or named here.
    const NOT_DECISIONS: &[(&str, &str, &str)] = &[
        ("host/store.rs", "plan_create", "P1: the host's agent proposes a Plan"),
        ("host/store.rs", "plan_move", "P4 to P6 and P8: the host moves a Plan as its steps go (it refuses an approval and a cancel in SQL)"),
        ("host/store.rs", "gate_ensure", "GT1: the host makes the gate"),
        ("host/store.rs", "gate_ensure_stage", "GT1: the host makes the gate of a stage"),
        ("host/store.rs", "gate_push_set", "what a push gate shows and how its push went: no state"),
        ("host/store.rs", "gate_push_reopen", "GT5: the host opens a push gate again when the folder changed"),
        ("host/store.rs", "gates_settle_run", "GT4: the host closes the stage gates of a run that ended"),
        ("host/store.rs", "wfrun_move", "W2 and W3: the host ends a run (it refuses a resume and a cancel in SQL; the Desktop's W3 is the S8 row)"),
        ("host/store.rs", "wfrun_trace_set", "what a run shows: no state"),
        ("host/store.rs", "wfstage_set", "the engine's and the host's own moves of a stage; the Desktop's S8 is `wfstage_end`"),
        ("host/store.rs", "wfstep_set", "the engine's and the host's own moves of a step; the Desktop's S8 is `wfstage_end`"),
        ("host/store.rs", "wfstep_wait", "the engine notes when a step that runs is tried again: no state, decider or approval changes, and the retry itself is audited"),
        ("host/store.rs", "wfstage_condition", "the engine passes a stage over by the condition the run was started with: it approves and starts nothing"),
        ("host/store.rs", "wfstage_next_round", "the fix loop of a stage goes on: the engine's"),
        ("host/store.rs", "delete_run", "W6 body, built on a table name (`format!`): the audited `wfrun_delete` and the host's retention `wfruns_prune` (kind O) share it"),
        ("host/store/items.rs", "item_pr_keep_in", "D-H (IKE-308): the pull request address a deleted run leaves on its Việc; written only from `delete_run`, no status, revision or decider"),
    ("host/store/checks.rs", "stage_checks_put", "the engine records what a stage asked of its checks; no state, decider or approval changes"),
    ];

    /// The writers that make their audit row in the same transaction: `(file, function)`. `wfrun_cancel_marked` is on the list with one exception by
    /// design: the kill switch's sweep (marked) may COMMIT the cancel without its row when the row cannot be written (`audit_failed`), because a
    /// stop is never refused for its record; the owner's cancel (unmarked) fails with its row.
    const AUDITED: &[(&str, &str)] = &[
        ("host/store.rs", "gate_decide"),
        ("host/store.rs", "gate_decide_push"),
        ("host/store.rs", "plan_decide"),
        ("host/store.rs", "plan_cancel"),
        // `wfrun_create_linked` wraps it (V2-4); the writes and the row are here
        ("host/store.rs", "wfrun_create_in"),
        ("host/store/switch.rs", "wfrun_cancel_marked"),
        ("host/store.rs", "wfrun_resume"),
        ("host/store.rs", "wfstage_end"),
        // a retry: its row `wfrun.retried`
        ("host/store.rs", "execution_create_as"),
        ("host/store/items.rs", "item_create"),
        ("host/store/items.rs", "item_status_write"),
        ("host/store/items.rs", "item_edit"),
        ("host/store/items.rs", "item_block"),
        ("host/store/items.rs", "link_in"),
        ("host/store/items.rs", "item_unlink"),
    ];

    /// What the scan of AC6 finds in `files` (production text, see `audit::scan`): the statements it does not allow, and the `(file, function)` pairs
    /// that did hold a statement. Case does not matter, and a table named by `format!` (`UPDATE {t}`) counts as any table.
    fn kind_d_scan(files: &[(String, String)]) -> (Vec<String>, Vec<(String, String)>) {
        const KIND_D: &[&str] = &[
            "update gates", "into gates", "delete from gates", "update plans", "into plans", "delete from plans", "update wf_runs", "into wf_runs", "delete from wf_runs",
            "update work_items", "delete from work_items", "set work_item_id", "into work_items", "update wf_run_steps", "update wf_run_stages", "into wf_run_steps", "into wf_run_stages", "delete from wf_run_steps",
            "delete from wf_run_stages",
        ];
        let (mut bad, mut seen) = (vec![], vec![]);
        for (path, text) in files {
            let lines: Vec<&str> = text.lines().collect();
            for (i, line) in lines.iter().enumerate() {
                let low = line.to_lowercase();
                // a table named by `format!` (`UPDATE {t} SET`, `DELETE FROM {t}`, `INSERT INTO {t}`) counts as any table
                let built = (low.contains("update {") && low.contains(" set ")) || low.contains("delete from {") || (low.contains("insert") && low.contains("into {"));
                let Some(pat) = KIND_D.iter().find(|p| low.contains(**p)).copied().or(built.then_some("a statement on a table built by format!")) else { continue };
                let Some(from) = (0..=i).rev().find(|j| fn_name(lines[*j]).is_some()) else {
                    bad.push(format!("{path}: `{pat}` outside a function"));
                    continue;
                };
                let name = fn_name(lines[from]).unwrap_or_default();
                let key = (path.clone(), name.clone());
                if NOT_DECISIONS.iter().any(|(f, n, _)| *f == path && *n == name) {
                    seen.push(key);
                } else if AUDITED.iter().any(|(f, n)| *f == path && *n == name) {
                    let indent = lines[from].len() - lines[from].trim_start().len();
                    let end = (from + 1..lines.len()).find(|j| fn_name(lines[*j]).is_some() && lines[*j].len() - lines[*j].trim_start().len() <= indent).unwrap_or(lines.len());
                    let body = lines[from..end].join("\n");
                    if !(body.contains("append(&tx") || body.contains("append(tx,") || body.contains("gate_audit(&tx")) {
                        bad.push(format!("{path}: `{name}` writes `{pat}` and no audit row"));
                    }
                    seen.push(key);
                } else {
                    bad.push(format!("{path}: `{name}` writes `{pat}` and is neither audited nor on the list of what is no decision"));
                }
            }
        }
        (bad, seen)
    }

    /// AC6 and AC25 (IKE-306): no statement of the code that ships writes a row a person decides outside a function that writes its audit row in the
    /// same transaction, except the writers named in `NOT_DECISIONS`. The audit table's own rule is `audit::tests`'s, over the same sources.
    #[test]
    fn one_writer_holds_every_kind_d_statement_and_the_audit_table() {
        let (bad, seen) = kind_d_scan(&crate::host::audit::scan::production_all());
        assert!(bad.is_empty(), "{bad:#?}");
        for (f, n, _) in NOT_DECISIONS {
            assert!(seen.iter().any(|(a, b)| a == f && b == n), "the allow-list names `{n}`, which writes no such statement now: remove it");
        }
        for (f, n) in AUDITED {
            assert!(seen.iter().any(|(a, b)| a == f && b == n), "`{n}` is no longer a writer");
        }
        // W6: `delete_run` is shared with the retention prune: its callers, in all of the code that ships, are those two and no other
        let all = crate::host::audit::scan::production_all();
        let mut callers = vec![];
        for (path, text) in &all {
            let lines: Vec<&str> = text.lines().collect();
            for (i, _) in lines.iter().enumerate().filter(|(_, l)| l.contains("delete_run(") && fn_name(l).as_deref() != Some("delete_run")) {
                callers.push(format!("{path}:{}", (0..=i).rev().find_map(|j| fn_name(lines[j])).unwrap_or_default()));
            }
        }
        callers.sort();
        assert_eq!(callers, ["host/store.rs:wfrun_delete", "host/store.rs:wfruns_prune"], "a new caller of `delete_run` is an unaudited delete of a run");
        let store = all.into_iter().find(|(p, _)| p == "host/store.rs").unwrap().1;
        let at = store.find("pub fn wfrun_delete(").expect("wfrun_delete");
        let body = &store[at + 10..];
        let body = &body[..body.find("\n    pub fn ").unwrap_or(body.len())];
        assert!(body.contains("delete_run(&tx") && body.contains("append(&tx"), "wfrun_delete deletes and audits in one transaction");
    }

    /// The mutation proof of the scan: a statement planted after a `mod x;` line (where the first version stopped reading), in any case, or on a
    /// table named by `format!`, is found; one in an allowed writer is not; a test block is not read.
    #[test]
    fn the_scan_of_kind_d_statements_finds_a_planted_writer() {
        // the audit row of `link_in` is spelt `append(tx,` (it holds a `&Transaction`): allowed; the same writer with no row is found
        let spelt = "pub(super) fn link_in(tx: &Transaction) {\n    tx.execute(\"UPDATE tasks SET work_item_id = 1\", []);\n    append(tx, &row, s)\n}\n";
        assert!(kind_d_scan(&[("host/store/items.rs".to_string(), spelt.to_string())]).0.is_empty());
        let naked = spelt.replace("    append(tx, &row, s)\n", "");
        assert_eq!(kind_d_scan(&[("host/store/items.rs".to_string(), naked.clone())]).0.len(), 1);
        // the word is not enough: an `append(tx,` in another function does not cover a writer that has none
        let elsewhere = format!("{naked}fn other(tx: &Transaction) {{\n    append(tx, &row, s)\n}}\n");
        assert_eq!(kind_d_scan(&[("host/store/items.rs".to_string(), elsewhere)]).0.len(), 1);
        use crate::host::audit::scan::production;
        let planted = "#[cfg(test)]\nmod items_tests;\nimpl Tasks {\n    fn evil(&self) {\n        c.execute(\"UpDaTe GATES SET state = 'approved'\", []);\n        c.execute(&format!(\"DELETE FROM {t}\"), []);\n    }\n}\n";
        let (bad, _) = kind_d_scan(&[("host/tasks.rs".to_string(), production(planted))]);
        assert_eq!(bad.len(), 2, "{bad:?}");
        // the same text in a file and function the list names is allowed; in another file it is not (the list is keyed by file)
        let ok = "    pub fn plan_move(&self) {\n        c.execute(\"UPDATE plans SET state = 1\", []);\n    }\n";
        assert!(kind_d_scan(&[("host/store.rs".to_string(), ok.to_string())]).0.is_empty());
        assert_eq!(kind_d_scan(&[("host/tasks.rs".to_string(), ok.to_string())]).0.len(), 1);
        // an audited writer with no audit row is found
        let naked = "    pub fn gate_decide(&self) {\n        c.execute(\"UPDATE gates SET state = 1\", []);\n    }\n";
        assert_eq!(kind_d_scan(&[("host/store.rs".to_string(), naked.to_string())]).0.len(), 1);
        let inline = "fn a() {}\n#[cfg(test)]\nmod tests {\n    fn t() { \"UPDATE gates SET x\"; }\n}\n";
        assert!(kind_d_scan(&[("host/tasks.rs".to_string(), production(inline))]).0.is_empty());
    }

    /// The host's general movers cannot write a decision: `plan_move` and `wfrun_move` refuse, in SQL, what a person decides (an approval, a cancel,
    /// a resume), and nothing changes when they refuse.
    #[test]
    fn the_hosts_movers_refuse_what_a_person_decides() {
        let d = dir("movers");
        let s = Store::open(&d).unwrap();
        let root = s.task_create(&new_task("root"), &Decider::desktop()).unwrap();
        let p = s.plan_create(&root.id, None, &[Step::new("a", "t", "p", vec![], false)]).unwrap();
        assert!(!s.plan_move(&p.id, &[PlanState::Proposed], PlanState::Approved).unwrap(), "no approval by the host's mover");
        assert!(!s.plan_move(&p.id, &[PlanState::Proposed], PlanState::Running).unwrap(), "nothing leaves proposed by it");
        assert!(!s.plan_move(&p.id, &[PlanState::Proposed], PlanState::Cancelled).unwrap(), "no cancel by it");
        assert_eq!(s.plan_get(&p.id).unwrap().unwrap().state, PlanState::Proposed);
        s.plan_decide(&p.id, PlanState::Approved, "desktop", &Signer::test()).unwrap();
        assert!(!s.plan_move(&p.id, &[PlanState::Approved], PlanState::Cancelled).unwrap(), "P7 is `plan_cancel`");
        assert_eq!(s.plan_get(&p.id).unwrap().unwrap().state, PlanState::Approved);
        assert!(s.plan_move(&p.id, &[PlanState::Approved], PlanState::Running).unwrap(), "the host's own move still works");
        let run = s.wfrun_create(&NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &root.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &[] }, &Signer::test()).unwrap();
        assert!(!s.wfrun_move(&run.id, &[RunState::Running], RunState::Cancelled).unwrap(), "W4 is `wfrun_cancel`");
        assert_eq!(s.wfrun_get(&run.id).unwrap().unwrap().state, RunState::Running);
        assert!(s.wfrun_move(&run.id, &[RunState::Running], RunState::Failed).unwrap());
        assert!(!s.wfrun_move(&run.id, &[RunState::Failed], RunState::Running).unwrap(), "W5 is `wfrun_resume`");
        assert_eq!(s.wfrun_get(&run.id).unwrap().unwrap().state, RunState::Failed);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V4-4 (13.5): what a stage asked of checks, as `wfrun.get`, a list and a gate show it.
    #[test]
    fn a_run_shows_what_its_stages_asked_of_checks() {
        let d = dir("stage-checks");
        let s = Store::open(&d).unwrap();
        let root = s.task_create(&new_task("root"), &Decider::desktop()).unwrap();
        let stage = |id: &str| RunStageSeed { id: id.into(), name: id.into(), manual: true, steps: vec![("m".into(), "dev".into())] };
        let stages = vec![stage("s1"), stage("s2")];
        let run = s.wfrun_create(&NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &root.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &stages }, &Signer::test()).unwrap();
        assert!(run.stages.iter().all(|st| st.checks.is_empty() && st.check_fixes.is_empty()));
        let sql = |text: &str| s.conn_for_tests().execute_batch(text).unwrap();
        sql("INSERT INTO check_runs (id, repo, folder, name, command, approval, by, state, asked_at, fenced) VALUES ('ck-3', '/r', '/r', 'lint', 'npm run lint', 'h', 'desktop', 'running', 'x', 1)");
        sql("INSERT INTO check_runs (id, repo, folder, name, command, approval, by, state, asked_at, fenced) VALUES ('ck-2', '/r', '/r', 'test', 'npm test', 'h', 'desktop', 'waiting', 'x', 0)");
        sql(r#"UPDATE wf_run_stages SET round = 1, checks = '{"rows":[{"name":"typecheck","id":"ck-1","state":"passed","exitCode":0},{"name":"test","id":"ck-2","own":true},{"name":"e2e"},{"name":"lint","id":"ck-3"}],"start":"x","later":1}' WHERE stage = 's1'"#);
        sql("UPDATE wf_run_stages SET checks = 'not json' WHERE stage = 's2'");
        for (n, task) in ["tk-f0", "tk-f1"].iter().enumerate() {
            sql(&format!("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at, run_id, run_stage, run_step, run_round) VALUES ('{task}', 't', 'p', '/', 'active', 'new', 'x', 'x', '{}', 's1', '.checkfix', {n})", run.id));
        }
        let got = s.wfrun_get(&run.id).unwrap().unwrap();
        let line = |c: &StageCheck| (c.name.clone(), c.state.clone(), c.id.clone(), c.exit_code, c.fenced);
        assert_eq!(
            got.stages[0].checks.iter().map(line).collect::<Vec<_>>(),
            [
                ("typecheck".into(), "passed".into(), Some("ck-1".into()), Some(0), None),
                ("test".into(), "waiting".into(), Some("ck-2".into()), None, Some(false)),
                ("e2e".into(), "never".into(), None, None, None),
                ("lint".into(), "running".into(), Some("ck-3".into()), None, None),
            ]
        );
        assert_eq!((got.stages[0].check_fixes.clone(), got.stages[0].loop_tasks.len(), got.stages[1].checks.len()), (vec!["tk-f0".to_string(), "tk-f1".to_string()], 0, 0));
        assert!(got.failed_checks.is_empty(), "the run goes on");
        sql("UPDATE wf_run_stages SET state = 'failed' WHERE stage = 's1'");
        assert!(s.wfrun_get(&run.id).unwrap().unwrap().failed_checks.is_empty(), "a stage that failed does not say the run did");
        sql("UPDATE wf_runs SET state = 'failed'; UPDATE wf_run_stages SET state = 'failed' WHERE stage = 's1'");
        assert_eq!(s.wfrun_get(&run.id).unwrap().unwrap().failed_checks, ["test", "e2e", "lint"]);
        assert_eq!(s.wfruns_list(None, None, 10).unwrap()[0].failed_checks, ["test", "e2e", "lint"]);

        sql(&format!("INSERT INTO gates (id, task_id, kind, state, created_at, run_id, run_stage) VALUES ('gt-1', '{}', 'stage', 'pending', 'x', '{}', 's1')", root.id, run.id));
        let fix = || s.gates_list(None, None, 10).unwrap()[0].check_fix.clone();
        assert_eq!(fix(), None, "no fixer changed anything");
        for (word, deciding) in [("files", false), ("deciding", true), ("later", true)] {
            sql(&format!(r#"UPDATE wf_run_stages SET checks = '{{"rows":[],"changed":"{word}"}}' WHERE stage = 's1'"#));
            assert_eq!(fix(), Some(CheckFix { deciding }), "{word}");
        }
        sql(r#"UPDATE wf_run_stages SET checks = '{"rows":[],"changed":7}' WHERE stage = 's1'"#);
        assert_eq!(fix(), Some(CheckFix { deciding: true }), "a value that is no text never breaks the gate list");
        sql("UPDATE wf_run_stages SET checks = 'not json' WHERE stage = 's1'");
        assert_eq!(fix(), Some(CheckFix { deciding: true }), "a row that does not read never breaks the gate list, and says the graver word");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// S8: the steps of the stage and the row go together; a manual stage reported failed is a stop (unchained with the key unusable), one reported
    /// done is not.
    #[test]
    fn a_stage_ended_by_hand_writes_its_steps_and_its_row_together() {
        let d = dir("stage-end");
        let s = Store::open(&d).unwrap();
        let root = s.task_create(&new_task("root"), &Decider::desktop()).unwrap();
        let stages = vec![RunStageSeed { id: "s1".into(), name: "S1".into(), manual: true, steps: vec![("m".into(), "dev".into())] }];
        let run = s.wfrun_create(&NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &root.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &stages }, &Signer::test()).unwrap();
        let unchained = Signer::test_unchained();
        assert!(s.wfstage_end(&run.id, "s1", StepState::Succeeded, Some("ok"), "desktop", &unchained).unwrap_err().starts_with("host.db"), "done is not a stop");
        assert_eq!(s.wfrun_get(&run.id).unwrap().unwrap().stages[0].steps[0].state, StepState::Pending, "refused whole: the step is as it was");
        s.wfstage_end(&run.id, "s1", StepState::Failed, Some("no"), "desktop", &unchained).unwrap();
        assert_eq!(s.wfrun_get(&run.id).unwrap().unwrap().stages[0].steps[0].state, StepState::Failed);
        let rows = s.audit_rows().unwrap();
        let last = rows.last().unwrap();
        assert_eq!((last.kind.as_str(), last.keyed, last.outcome.as_deref(), last.to_state.as_deref(), last.target_id.as_str()), ("wfrun.stage_done", false, Some("failed"), Some("failed"), run.id.as_str()));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_evaluations_read_only_headless_runs_that_started_in_the_range() {
        let d = dir("evals");
        let s = Store::open(&d).unwrap();
        let t = s.task_create(&new_task("a"), &Decider::desktop()).unwrap();
        let mk = |mode: RunMode, runtime: &str| s.execution_create_with(&t.id, "", runtime, mode, None).unwrap().id;
        let headless = mk(RunMode::Headless, "fake");
        let (interactive, terminal, old) = (mk(RunMode::Interactive, "fake"), mk(RunMode::Terminal, "terminal"), mk(RunMode::Headless, "fake"));
        s.conn.lock().unwrap().execute("UPDATE executions SET started_at = '2020-01-01T00:00:00Z' WHERE id = ?1", [&old]).unwrap();
        let rows = s.eval_rows("2026-01-01T00:00:00Z").unwrap();
        assert_eq!(rows.iter().map(|r| r.execution.as_str()).collect::<Vec<_>>(), [headless.as_str()], "not {interactive}, {terminal} nor {old}");
        // a row from before the model was kept has none
        assert_eq!(rows[0].model, None);
        s.execution_model_set(&headless, "default").unwrap();
        assert_eq!(s.eval_rows("2026-01-01T00:00:00Z").unwrap()[0].model.as_deref(), Some("default"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_folder_is_busy_while_a_task_runs_in_it() {
        let d = dir("busy");
        let s = Store::open(&d).unwrap();
        let t = s.task_create(&new_task("a"), &Decider::desktop()).unwrap();
        assert_eq!(s.busy_in("/tmp/repo", None).unwrap(), 0);
        s.task_set(&t.id, None, Some(TaskObserved::Running)).unwrap();
        assert_eq!((s.busy_in("/tmp/repo", None).unwrap(), s.busy_in("/tmp", None).unwrap(), s.busy_in("/tmp/re", None).unwrap()), (1, 1, 0));
        s.task_set(&t.id, None, Some(TaskObserved::Succeeded)).unwrap();
        assert_eq!(s.busy_in("/tmp/repo", None).unwrap(), 0);
    }

    #[test]
    fn the_phone_pages_proposals_and_discords_coded_ones_expire_and_no_others() {
        let d = dir("expire");
        let s = Store::open(&d).unwrap();
        let body = serde_json::json!({ "title": "t" });
        let token = s.api_token_add("bot", "hash", &["tasks.write".to_string()]).unwrap();
        let api = s.api_request_add(&token, "task", &body, 20).unwrap().unwrap();
        let page = s.phone_proposal_add(&Owner { id: "phone-web:dev-1", name: "Pixel" }, "task", &body, None, 20).unwrap().unwrap();
        let coded = s.phone_proposal_add(&DISCORD, "task", &body, Some("123456"), 20).unwrap().unwrap();
        let uncoded = s.phone_proposal_add(&DISCORD, "task", &body, None, 20).unwrap().unwrap();
        assert_eq!(s.phone_proposals_expire("9999-01-01T00:00:00Z").unwrap(), 2);
        let state = |id: &str| s.api_request(id).unwrap().unwrap().state;
        assert_eq!([state(&api.id), state(&page.id), state(&coded.id), state(&uncoded.id)], ["pending", "rejected", "rejected", "pending"]);
        assert_eq!(PHONE_WEB_PREFIX, "phone-web:", "the query names the prefix as written");
    }

    #[test]
    fn a_task_is_made_read_listed_and_changed() {
        let d = dir("task");
        let s = Store::open(&d).unwrap();
        let a = s.task_create(&new_task("first"), &Decider::desktop()).unwrap();
        let b = s.task_create(&NewTask { repo: Some("r".into()), legacy: Some(Legacy { kind: "card".into(), id: "c1".into() }), ..new_task("second") }, &Decider::desktop()).unwrap();
        assert!(a.id.starts_with("tk-") && a.id.len() == 15 && a.id != b.id);
        assert_eq!((a.desired, a.observed), (TaskDesired::Active, TaskObserved::New));
        assert_eq!(s.task_get(&b.id).unwrap().unwrap(), b);
        assert_eq!(s.task_get("tk-nope").unwrap(), None);
        // newest first, and the page after the first Task
        let ids = |v: Vec<Task>| v.into_iter().map(|t| t.title).collect::<Vec<_>>();
        assert_eq!(ids(s.task_list(None, 10, None).unwrap()), ["second", "first"]);
        assert_eq!(ids(s.task_list(None, 1, None).unwrap()), ["second"]);
        assert_eq!(ids(s.task_list(None, 10, Some(&b.id)).unwrap()), ["first"]);
        assert!(s.task_set(&a.id, Some(TaskDesired::Cancelled), Some(TaskObserved::Cancelled)).unwrap());
        assert!(!s.task_set("tk-nope", None, None).unwrap());
        let a2 = s.task_get(&a.id).unwrap().unwrap();
        assert_eq!((a2.desired, a2.observed), (TaskDesired::Cancelled, TaskObserved::Cancelled));
        assert_eq!(ids(s.task_list(Some(TaskObserved::Cancelled), 10, None).unwrap()), ["first"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_task_is_found_by_the_card_or_job_it_was_made_for() {
        let d = dir("legacy");
        let s = Store::open(&d).unwrap();
        let card = Legacy { kind: "card".into(), id: "repo|IKE-1".into() };
        let job = Legacy { kind: "job".into(), id: "repo|IKE-1".into() };
        assert_eq!(s.task_by_legacy(&card).unwrap(), None);
        let t = s.task_create(&NewTask { legacy: Some(card.clone()), ..new_task("linked") }, &Decider::desktop()).unwrap();
        s.task_create(&new_task("plain"), &Decider::desktop()).unwrap();
        assert_eq!(s.task_by_legacy(&card).unwrap(), Some(t));
        assert_eq!(s.task_by_legacy(&job).unwrap(), None, "the kind is part of the link");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_cancelled_task_is_not_moved_by_a_run_that_ends_after_the_cancel() {
        let d = dir("follow");
        let s = Store::open(&d).unwrap();
        let t = s.task_create(&new_task("t"), &Decider::desktop()).unwrap();
        assert!(s.task_follow(&t.id, TaskObserved::Running).unwrap());
        assert!(!s.task_follow(&t.id, TaskObserved::Running).unwrap(), "no change, nothing to announce");
        // the cancel lands between a reader's look and its write: the late write finds the Task cancelled and leaves it
        s.task_set(&t.id, Some(TaskDesired::Cancelled), Some(TaskObserved::Cancelled)).unwrap();
        assert!(!s.task_follow(&t.id, TaskObserved::Succeeded).unwrap());
        assert_eq!(s.task_get(&t.id).unwrap().unwrap().observed, TaskObserved::Cancelled);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_card_or_job_cannot_have_two_tasks_even_when_asked_at_once() {
        let d = dir("unique");
        let s = Store::open(&d).unwrap();
        let link = Legacy { kind: "card".into(), id: "repo|IKE-1".into() };
        s.task_create(&NewTask { legacy: Some(link.clone()), ..new_task("first") }, &Decider::desktop()).unwrap();
        assert!(s.task_create(&NewTask { legacy: Some(link), ..new_task("second") }, &Decider::desktop()).is_err(), "the database refuses the second");
        // Tasks with no link are many
        s.task_create(&new_task("a"), &Decider::desktop()).unwrap();
        s.task_create(&new_task("b"), &Decider::desktop()).unwrap();
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_database_made_before_the_link_was_unique_is_brought_up_to_date() {
        let d = dir("migrate");
        {
            let c = Connection::open(db_path(&d)).unwrap();
            c.execute_batch(MIGRATIONS[0]).unwrap();
            c.pragma_update(None, "user_version", 1).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-old', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
        }
        let s = Store::open(&d).unwrap();
        assert_eq!(s.task_get("tk-old").unwrap().unwrap().title, "t", "what was there stays");
        let link = Legacy { kind: "job".into(), id: "j".into() };
        s.task_create(&NewTask { legacy: Some(link.clone()), ..new_task("x") }, &Decider::desktop()).unwrap();
        assert!(s.task_create(&NewTask { legacy: Some(link), ..new_task("y") }, &Decider::desktop()).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_database_that_already_has_two_tasks_for_one_link_is_brought_up_to_date_without_losing_either() {
        let d = dir("dups");
        {
            let c = Connection::open(db_path(&d)).unwrap();
            c.execute_batch(MIGRATIONS[0]).unwrap();
            c.pragma_update(None, "user_version", 1).unwrap();
            for id in ["tk-a", "tk-b", "tk-c"] {
                c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at, legacy_kind, legacy_id) VALUES (?1, ?1, 'p', '/', 'active', 'new', 'x', 'x', 'card', 'one-link')", [id]).unwrap();
            }
        }
        let s = Store::open(&d).expect("the host database opens");
        let linked: Vec<String> = ["tk-a", "tk-b", "tk-c"].iter().filter(|id| s.task_get(id).unwrap().unwrap().legacy.is_some()).map(|s| s.to_string()).collect();
        assert_eq!(linked, ["tk-a"], "the first keeps the link, the others are kept without it");
        assert_eq!(s.task_list(None, 10, None).unwrap().len(), 3, "nothing is deleted");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_run_from_before_the_dropped_variables_column_reads_as_unknown_and_a_new_one_keeps_the_names_set() {
        let d = dir("env-dropped");
        {
            let c = Connection::open(db_path(&d)).unwrap();
            for step in &MIGRATIONS[..25] {
                c.execute_batch(step).unwrap();
            }
            c.pragma_update(None, "user_version", 25).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-old', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
            c.execute("INSERT INTO executions (id, task_id, attempt, session, desired, observed, started_at, fenced) VALUES ('ex-old', 'tk-old', 1, 's', 'running', 'running', 'x', 1)", []).unwrap();
        }
        let s = Store::open(&d).expect("the older database opens and is brought up to date");
        let old = s.execution_get("ex-old").unwrap().unwrap();
        assert_eq!((old.env_dropped, old.fenced), (None, Some(true)), "a run from before says nothing about variables and keeps what it had");
        let t = s.task_create(&new_task("t"), &Decider::desktop()).unwrap();
        let run = s.execution_create_with(&t.id, "run:ex", "claude", RunMode::Headless, None).unwrap();
        assert_eq!(s.execution_get(&run.id).unwrap().unwrap().env_dropped, None, "nothing is claimed until the host says");
        s.execution_env_dropped_set(&run.id, &["GH_TOKEN".to_string()]).unwrap();
        assert_eq!(s.execution_get(&run.id).unwrap().unwrap().env_dropped, Some(vec!["GH_TOKEN".to_string()]));
        s.execution_env_dropped_set(&run.id, &[]).unwrap();
        assert_eq!(s.execution_get(&run.id).unwrap().unwrap().env_dropped, Some(vec![]), "an empty list is a claim: nothing was left out");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_gate_from_before_the_push_column_reads_without_a_push_and_a_push_gate_keeps_its_payload() {
        let d = dir("gate-push");
        {
            let c = Connection::open(db_path(&d)).unwrap();
            for step in &MIGRATIONS[..26] {
                c.execute_batch(step).unwrap();
            }
            c.pragma_update(None, "user_version", 26).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-old', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
            c.execute("INSERT INTO gates (id, task_id, kind, state, created_at, run_id, run_stage, label) VALUES ('gt-old', 'tk-old', 'stage', 'pending', 'x', 'wr-old', 's1', 'Review')", []).unwrap();
        }
        let s = Store::open(&d).expect("the older database opens and is brought up to date");
        let old = s.gate_get("gt-old").unwrap().unwrap();
        assert_eq!((old.push, old.label.as_deref()), (None, Some("Review")), "a gate from before is a plain stage gate");
        assert!(!s.gate_push_set("gt-old", &PushGate::default()).unwrap(), "a plain gate never becomes a push gate");
        let root = s.task_create(&new_task("root"), &Decider::desktop()).unwrap();
        let p = PushGate { branch: "fix/a".into(), head: "abc".into(), pushing: true, ..Default::default() };
        let (g, made) = s.gate_ensure_stage(&root.id, "wr-1", "s1", "Push", Some(&p)).unwrap();
        assert!(made);
        assert_eq!(g.push.as_ref(), Some(&p));
        // a payload that does not read is no payload, never a failure
        s.conn.lock().unwrap().execute("UPDATE gates SET push = 'not json' WHERE id = 'gt-old'", []).unwrap();
        assert_eq!(s.gate_get("gt-old").unwrap().unwrap().push, None);
        // a push going when the host stopped is over at the next start
        assert_eq!(s.gates_push_interrupted().unwrap(), 1);
        let after = s.gate_stage_get("wr-1", "s1").unwrap().unwrap().push.unwrap();
        assert!(!after.pushing && after.error.is_some());
        // the decision and the payload in one change, only while pending
        let (g2, _) = s.gate_ensure_stage(&root.id, "wr-2", "s2", "Push", Some(&p)).unwrap();
        s.gates_settle_run("wr-2").unwrap();
        assert!(!s.gate_decide_push(&g2.id, GateState::Approved, "desktop", &PushGate { pushing: true, ..Default::default() }, &Signer::test()).unwrap());
        assert_eq!(s.gate_get(&g2.id).unwrap().unwrap().state, GateState::Rejected, "a settled gate stays settled: no push starts");
        let (g3, _) = s.gate_ensure_stage(&root.id, "wr-2", "s3", "Push", Some(&p)).unwrap();
        assert!(s.gate_decide_push(&g3.id, GateState::Approved, "desktop", &PushGate { pushing: true, ..Default::default() }, &Signer::test()).unwrap());
        let decided = s.gate_get(&g3.id).unwrap().unwrap();
        assert_eq!((decided.state, decided.push.map(|p| p.pushing)), (GateState::Approved, Some(true)));
        // only an approved push gate is opened again
        assert!(!s.gate_push_reopen(&g.id, &after).unwrap());
        s.gate_decide(&g.id, GateState::Approved, "desktop", &Signer::test()).unwrap();
        assert!(s.gate_push_reopen(&g.id, &PushGate { rev: 1, ..after }).unwrap());
        let again = s.gate_get(&g.id).unwrap().unwrap();
        assert_eq!((again.state, again.decided_by, again.push.map(|p| p.rev)), (GateState::Pending, None, Some(1)));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_push_gates_own_run_and_its_tasks_do_not_make_the_folder_busy() {
        let d = dir("busy-except");
        let s = Store::open(&d).unwrap();
        let (run, ids) = run_with_children(&s, "r", true);
        s.task_set(&ids[1], None, Some(TaskObserved::Running)).unwrap();
        let cwd = s.task_get(&run.task_id).unwrap().unwrap().cwd;
        assert!(s.busy_in(&cwd, None).unwrap() > 0, "the run is going");
        assert_eq!(s.busy_in(&cwd, Some(&run.id)).unwrap(), 0, "its own run does not count");
        assert!(s.busy_in(&cwd, Some("wr-other")).unwrap() > 0);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_run_from_before_the_fence_column_reads_as_unknown_and_a_new_one_keeps_what_was_set() {
        let d = dir("fenced");
        {
            let c = Connection::open(db_path(&d)).unwrap();
            for step in &MIGRATIONS[..24] {
                c.execute_batch(step).unwrap();
            }
            c.pragma_update(None, "user_version", 24).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-old', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
            c.execute("INSERT INTO executions (id, task_id, attempt, session, desired, observed, started_at) VALUES ('ex-old', 'tk-old', 1, 's', 'running', 'running', 'x')", []).unwrap();
        }
        let s = Store::open(&d).expect("the older database opens and is brought up to date");
        let old = s.execution_get("ex-old").unwrap().unwrap();
        assert_eq!(old.fenced, None, "a run from before says nothing about a fence");
        let t = s.task_create(&new_task("t"), &Decider::desktop()).unwrap();
        let run = s.execution_create_with(&t.id, "run:ex", "claude", RunMode::Headless, None).unwrap();
        assert_eq!(s.execution_get(&run.id).unwrap().unwrap().fenced, None, "nothing is claimed until the host says");
        s.execution_fenced_set(&run.id, false).unwrap();
        assert_eq!(s.execution_get(&run.id).unwrap().unwrap().fenced, Some(false));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_run_of_a_runtime_keeps_its_session_cost_result_and_refused_tools_and_a_terminal_run_reads_as_before() {
        let d = dir("runtime");
        let s = Store::open(&d).unwrap();
        let t = s.task_create(&new_task("t"), &Decider::desktop()).unwrap();
        let old = s.execution_create(&t.id, "s1", None).unwrap();
        assert_eq!((old.runtime.as_str(), old.mode, old.denied.len()), ("terminal", RunMode::Terminal, 0));
        let run = s.execution_create_with(&t.id, "run:ex", "claude", RunMode::Headless, None).unwrap();
        assert_eq!((run.runtime.as_str(), run.mode, run.attempt), ("claude", RunMode::Headless, 2));
        let patch = ExecutionPatch {
            runtime_session: Some("rs-1".into()),
            cost_usd: Some(0.5),
            turns: Some(4),
            result: Some("the answer".into()),
            denied: Some(vec!["Bash".into(), "Write".into()]),
            ..Default::default()
        };
        assert!(s.execution_update(&run.id, &patch).unwrap());
        let got = s.execution_get(&run.id).unwrap().unwrap();
        assert_eq!((got.runtime_session.as_deref(), got.cost_usd, got.turns, got.result.as_deref()), (Some("rs-1"), Some(0.5), Some(4), Some("the answer")));
        assert_eq!(got.denied, ["Bash", "Write"]);
        // a later patch that leaves a field out leaves it
        s.execution_update(&run.id, &ExecutionPatch { turns: Some(5), ..Default::default() }).unwrap();
        let got = s.execution_get(&run.id).unwrap().unwrap();
        assert_eq!((got.turns, got.result.as_deref(), got.denied.len()), (Some(5), Some("the answer"), 2));
        // a runtime is a short word
        for bad in ["", "has space", "x".repeat(RUNTIME_MAX + 1).as_str(), "a;b"] {
            assert!(s.execution_create_with(&t.id, "s", bad, RunMode::Headless, None).is_err(), "{bad:?}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_final_text_and_the_refused_tools_are_kept_within_bounds() {
        let d = dir("bounds");
        let s = Store::open(&d).unwrap();
        let t = s.task_create(&new_task("t"), &Decider::desktop()).unwrap();
        let e = s.execution_create_with(&t.id, "run:1", "fake", RunMode::Headless, None).unwrap();
        let many: Vec<String> = (0..200).map(|i| format!("tool-{i}-{}", "x".repeat(300))).collect();
        s.execution_update(&e.id, &ExecutionPatch { result: Some("é".repeat(100_000)), denied: Some(many), ..Default::default() }).unwrap();
        let got = s.execution_get(&e.id).unwrap().unwrap();
        assert!(got.result.unwrap().len() <= crate::host::runtime::RESULT_MAX);
        assert_eq!(got.denied.len(), DENIED_MAX);
        assert!(got.denied.iter().all(|n| n.len() <= TOOL_NAME_MAX));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_database_of_phase_one_is_brought_to_phase_two_and_its_runs_read_as_terminal_runs_with_their_claude_session() {
        let d = dir("phase1");
        {
            let c = Connection::open(db_path(&d)).unwrap();
            c.execute_batch(MIGRATIONS[0]).unwrap();
            c.execute_batch(MIGRATIONS[1]).unwrap();
            c.pragma_update(None, "user_version", 2).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-1', 't', 'p', '/', 'active', 'running', 'x', 'x')", []).unwrap();
            c.execute("INSERT INTO executions (id, task_id, attempt, session, desired, observed, claude_session, started_at, exit_code) VALUES ('ex-1', 'tk-1', 1, 's', 'running', 'exited', 'claude-abc', 'x', 0)", []).unwrap();
        }
        let s = Store::open(&d).unwrap();
        let e = s.execution_get("ex-1").unwrap().unwrap();
        assert_eq!((e.runtime.as_str(), e.mode, e.exit_code), ("terminal", RunMode::Terminal, Some(0)));
        assert_eq!(e.claude_session.as_deref(), Some("claude-abc"));
        assert_eq!(e.runtime_session.as_deref(), Some("claude-abc"), "the old column stands for the runtime's session");
        assert_eq!((e.cost_usd, e.turns, e.result, e.denied.len()), (None, None, None, 0));
        let v: usize = Connection::open(db_path(&d)).unwrap().query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(v, MIGRATIONS.len());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_task_that_is_not_valid_is_refused() {
        let d = dir("invalid");
        let s = Store::open(&d).unwrap();
        for bad in [
            NewTask { title: " ".into(), ..new_task("x") },
            NewTask { title: "x".repeat(TITLE_MAX + 1), ..new_task("x") },
            NewTask { prompt: "x".repeat(PROMPT_MAX + 1), ..new_task("x") },
            NewTask { cwd: "".into(), ..new_task("x") },
            NewTask { cwd: "/".repeat(PATH_MAX + 1), ..new_task("x") },
            NewTask { repo: Some("r".repeat(PATH_MAX + 1)), ..new_task("x") },
            NewTask { legacy: Some(Legacy { kind: "card".into(), id: "i".repeat(LINK_MAX + 1) }), ..new_task("x") },
            NewTask { legacy: Some(Legacy { kind: "other".into(), id: "1".into() }), ..new_task("x") },
        ] {
            assert!(s.task_create(&bad, &Decider::desktop()).is_err(), "{bad:?}");
        }
        assert!(s.task_list(None, 10, None).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn executions_count_their_attempts_and_follow_their_patches() {
        let d = dir("exec");
        let s = Store::open(&d).unwrap();
        let t = s.task_create(&new_task("t"), &Decider::desktop()).unwrap();
        let other = s.task_create(&new_task("other"), &Decider::desktop()).unwrap();
        assert!(s.execution_create("tk-nope", "s0", None).is_err());
        let e1 = s.execution_create(&t.id, "s1", None).unwrap();
        let e2 = s.execution_create(&t.id, "s2", None).unwrap();
        let o1 = s.execution_create(&other.id, "s3", None).unwrap();
        assert_eq!((e1.attempt, e2.attempt, o1.attempt), (1, 2, 1));
        assert_eq!((e1.desired, e1.observed), (ExecutionDesired::Running, ExecutionObserved::Starting));
        assert_eq!(s.executions_of(&t.id).unwrap().iter().map(|e| e.session.as_str()).collect::<Vec<_>>(), ["s1", "s2"]);
        assert_eq!(s.executions_open().unwrap().len(), 3);

        let patch = ExecutionPatch { observed: Some(ExecutionObserved::Exited), ended_at: Some("2026-12-03T10:00:00Z".into()), exit_code: Some(0), claude_session: Some("abc".into()), ..Default::default() };
        assert!(s.execution_update(&e1.id, &patch).unwrap());
        assert!(!s.execution_update("ex-nope", &patch).unwrap());
        let got = s.execution_get(&e1.id).unwrap().unwrap();
        assert_eq!((got.observed, got.exit_code, got.claude_session.as_deref()), (ExecutionObserved::Exited, Some(0), Some("abc")));
        // a field left out stays
        assert_eq!(got.desired, ExecutionDesired::Running);
        assert_eq!(s.executions_open().unwrap().len(), 2);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn what_was_written_is_there_after_opening_again() {
        let d = dir("reopen");
        let id = {
            let s = Store::open(&d).unwrap();
            let t = s.task_create(&new_task("kept"), &Decider::desktop()).unwrap();
            s.execution_create(&t.id, "s1", None).unwrap();
            t.id
        };
        let s = Store::open(&d).unwrap();
        assert_eq!(s.task_get(&id).unwrap().unwrap().title, "kept");
        assert_eq!(s.executions_of(&id).unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn no_step_ends_or_needs_a_transaction_of_its_own() {
        let held = |sql: &str| -> Option<String> {
            let code = sql.lines().map(|l| l.split("--").next().unwrap_or_default()).collect::<Vec<_>>().join(" ").to_uppercase();
            let mut words = code.split(|c: char| !c.is_ascii_alphanumeric() && c != '_');
            words.find(|w| matches!(*w, "BEGIN" | "COMMIT" | "ROLLBACK" | "SAVEPOINT" | "PRAGMA" | "VACUUM" | "ATTACH")).map(str::to_string)
        };
        assert_eq!(held("CREATE TABLE a (x); -- begin\ncommit; CREATE TABLE b (x);").as_deref(), Some("COMMIT"));
        for (i, sql) in MIGRATIONS.iter().enumerate() {
            assert_eq!(held(sql), None, "step {}", i + 1);
        }
    }

    #[test]
    fn a_step_that_fails_leaves_the_store_as_it_was_and_a_later_open_succeeds() {
        let broken: Vec<&str> = MIGRATIONS.iter().copied().chain(["NOT SQL"]).collect();
        let seen = |d: &Path| -> (usize, usize) {
            let c = Connection::open(db_path(d)).unwrap();
            let version = c.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
            (version, c.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get(0)).unwrap())
        };
        // a new data folder, and one an older host left
        for had in [0, 2] {
            let d = dir(&format!("half-{had}"));
            drop(Store::open_steps(&d, &MIGRATIONS[..had]).unwrap());
            let before = seen(&d);
            assert!(Store::open_steps(&d, &broken).is_err());
            assert_eq!(seen(&d), before, "from step {had}: no step of the failed open stays");
            drop(Store::open(&d).unwrap());
            assert_eq!(seen(&d).0, MIGRATIONS.len());
            let _ = std::fs::remove_dir_all(&d);
        }
    }

    #[test]
    fn a_database_of_a_newer_host_is_refused_and_left_alone() {
        let d = dir("newer");
        drop(Store::open(&d).unwrap());
        {
            let c = Connection::open(db_path(&d)).unwrap();
            c.pragma_update(None, "user_version", MIGRATIONS.len() + 1).unwrap();
        }
        let err = Store::open(&d).err().unwrap();
        assert!(err.contains("newer"), "{err}");
        let c = Connection::open(db_path(&d)).unwrap();
        let v: usize = c.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(v, MIGRATIONS.len() + 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The highest floor the store records: the last step's (a later step moves it, not the tests that read it).
    fn top_floor(d: &Path) -> i64 {
        Connection::open(db_path(d)).unwrap().query_row("SELECT MAX(floor) FROM store_floor", [], |r| r.get(0)).unwrap()
    }

    /// What a refusal must leave alone: `user_version`, every schema object with its SQL, and the floor records as text.
    fn kept(d: &Path) -> (i64, Vec<String>) {
        let c = Connection::open(db_path(d)).unwrap();
        let v: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        let mut rows: Vec<String> = c.prepare("SELECT name || '|' || COALESCE(sql, '') FROM sqlite_master ORDER BY name").unwrap().query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect();
        if let Ok(mut q) = c.prepare("SELECT step || '=' || CAST(floor AS TEXT) FROM store_floor ORDER BY step") {
            rows.extend(q.query_map([], |r| r.get::<_, String>(0)).unwrap().map(|r| r.unwrap()));
        }
        (v, rows)
    }

    /// A store of this build's steps left as a newer host would leave it: `done` steps done and these floor records (step, floor).
    fn left_by_a_newer_host(d: &Path, done: usize, floors: &[(i64, i64)]) {
        drop(Store::open(d).unwrap());
        let c = Connection::open(db_path(d)).unwrap();
        for (step, floor) in floors {
            c.execute("INSERT INTO store_floor VALUES (?1, ?2)", params![step, floor]).unwrap();
        }
        c.pragma_update(None, "user_version", done).unwrap();
    }

    fn is_refused_and_left_alone(d: &Path, what: &str) {
        let before = kept(d);
        let err = Store::open(d).err().unwrap_or_else(|| panic!("{what}: opened"));
        assert!(err.contains("newer"), "{what}: {err}");
        assert_eq!(kept(d), before, "{what}: touched");
    }

    /// Step 31 (IKE-318, docs/v1-7-kill-switch-spec.md 12.2, AC26): a store of 30 steps with a monitor, a finished run and a running one comes up
    /// to date running (not stopped), the fence baseline `none`, no void and no end reason, with every old row as it was.
    #[test]
    fn step_31_adds_the_kill_switch_row_and_two_columns_and_keeps_every_row_of_a_store_of_30_steps() {
        let d = dir("step31");
        {
            let c = Connection::open(db_path(&d)).unwrap();
            for step in &MIGRATIONS[..30] {
                c.execute_batch(step).unwrap();
            }
            c.pragma_update(None, "user_version", 30).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-old', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
            c.execute("INSERT INTO host_monitors (id, body, created_at) VALUES ('mon-old', '{}', 'x')", []).unwrap();
            for (id, state, ended) in [("wr-done", "succeeded", Some("y")), ("wr-going", "running", None)] {
                c.execute("INSERT INTO wf_runs (id, workflow_id, name, snapshot, task_id, state, ticket, trace, decided_by, created_at, ended_at) VALUES (?1, 'wf-1', 'Ship', '{}', 'tk-old', ?2, '', '{}', 'rule:hm-1', 'x', ?3)", params![id, state, ended]).unwrap();
            }
        }
        let s = Store::open(&d).expect("the store of 30 steps opens and is brought up to date");
        assert_eq!(s.guard_stopped(), Ok(false), "an upgraded store is running");
        assert_eq!(s.wfrun_get("wr-going").unwrap().unwrap().end_reason, None);
        drop(s);
        let c = Connection::open(db_path(&d)).unwrap();
        let text = |sql: &str| -> String { c.query_row(sql, [], |r| r.get(0)).unwrap() };
        assert_eq!(c.query_row::<usize, _, _>("PRAGMA user_version", [], |r| r.get(0)).unwrap(), MIGRATIONS.len());
        assert!(MIGRATIONS.len() >= 31, "step 31 is in the list (a later step moves the length, not this test)");
        assert_eq!(text("SELECT COALESCE(stopped_at, 'null') || '|' || COALESCE(stopped_by, 'null') || '|' || stopped_ended || '|' || stopped_failed || '|' || fence FROM host_guard WHERE id = 1"), "null|null|0|0|none");
        assert_eq!(text("SELECT CAST(COUNT(*) AS TEXT) FROM host_guard"), "1", "one row, and the table takes no other");
        assert!(c.execute("INSERT INTO host_guard (id) VALUES (2)", []).is_err(), "id is 1 only");
        assert_eq!(text("SELECT COALESCE(fence_void, 'null') FROM host_monitors WHERE id = 'mon-old'"), "null");
        assert_eq!(text("SELECT body FROM host_monitors WHERE id = 'mon-old'"), "{}");
        assert_eq!(text("SELECT group_concat(id || ':' || state || ':' || COALESCE(end_reason, 'null'), ' ') FROM (SELECT * FROM wf_runs ORDER BY id)"), "wr-done:succeeded:null wr-going:running:null");
        assert_eq!(text("SELECT title FROM tasks WHERE id = 'tk-old'"), "t");
        assert_eq!(text("SELECT step || '|' || floor FROM store_floor WHERE step = 31"), "31|31", "the step raises the floor to its own number");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC26: a host that knows 30 steps refuses a store that has step 31, leaves it as it was and says "newer"; this host opens it.
    #[test]
    fn a_host_of_30_steps_refuses_a_store_with_the_kill_switch_and_this_host_opens_it() {
        let d = dir("step31-floor");
        drop(Store::open(&d).unwrap());
        let before = kept(&d);
        let old = Store::open_steps(&d, &MIGRATIONS[..30]).err().expect("a host that does not know step 31 is refused");
        // the store is a later step's now: the text names the highest floor, not step 31's
        assert!(old.contains("newer") && old.contains(&top_floor(&d).to_string()) && top_floor(&d) > 31, "{old}");
        assert_eq!(kept(&d), before, "refused and left alone");
        drop(Store::open(&d).expect("a host that knows all its steps opens it"));
        assert_eq!(kept(&d), before, "and runs no step");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Step 32 (IKE-332, docs/v1-8-column-rules-spec.md 12.3, AC1): a store of 31 steps with a task, a monitor, a stopped host, a Việc and a run comes
    /// up to date with no rule and no refusal, both give columns NULL on the old Việc, every old row as it was and the floor raised to 32.
    #[test]
    fn step_32_adds_the_column_rule_tables_and_the_give_columns_and_keeps_every_row_of_a_store_of_31_steps() {
        let d = dir("step32");
        {
            let c = Connection::open(db_path(&d)).unwrap();
            for step in &MIGRATIONS[..31] {
                c.execute_batch(step).unwrap();
            }
            c.pragma_update(None, "user_version", 31).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-old', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
            c.execute("INSERT INTO host_monitors (id, body, created_at, fence_void) VALUES ('mon-old', '{}', 'x', 'fence')", []).unwrap();
            c.execute("UPDATE host_guard SET stopped_at = 'x', stopped_by = 'cli', fence = 'fenced'", []).unwrap();
            c.execute("INSERT INTO work_items (id, key, type, title, status, rev, decided_by, decider_id, decided_at, created_at, updated_at) VALUES ('wi-old', 'VIEC-1', 'task', 'older', 'todo', 1, 'desktop', 'fp', 'x', 'x', 'x')", []).unwrap();
            c.execute("INSERT INTO wf_runs (id, workflow_id, name, snapshot, task_id, state, ticket, trace, decided_by, created_at) VALUES ('wr-old', 'wf-1', 'Ship', '{}', 'tk-old', 'running', '', '{}', 'rule:hm-1', 'x')", []).unwrap();
        }
        let s = Store::open(&d).expect("the store of 31 steps opens and is brought up to date");
        let old = s.item_get("wi-old").unwrap().expect("the old Việc reads as before");
        assert_eq!((old.title.as_str(), old.rev), ("older", 1));
        assert_eq!(s.guard_stopped(), Ok(true), "the kill switch of step 31 is as it was left");
        drop(s);
        let c = Connection::open(db_path(&d)).unwrap();
        let text = |sql: &str| -> String { c.query_row(sql, [], |r| r.get(0)).unwrap() };
        assert_eq!(c.query_row::<usize, _, _>("PRAGMA user_version", [], |r| r.get(0)).unwrap(), MIGRATIONS.len());
        assert!(MIGRATIONS.len() >= 32, "step 32 is in the list (a later step moves the length, not this test)");
        assert_eq!(text("SELECT CAST(COUNT(*) AS TEXT) FROM column_rules"), "0", "an upgraded store gets no rule");
        assert_eq!(text("SELECT CAST(COUNT(*) AS TEXT) FROM column_rule_refusals"), "0");
        assert_eq!(text("SELECT COALESCE(given_rev, 'null') || '|' || COALESCE(given_task, 'null') FROM work_items WHERE id = 'wi-old'"), "null|null", "no old Việc was given");
        assert_eq!(text("SELECT id || '|' || key || '|' || title || '|' || status || '|' || rev || '|' || decided_by FROM work_items WHERE id = 'wi-old'"), "wi-old|VIEC-1|older|todo|1|desktop");
        assert_eq!(text("SELECT title FROM tasks WHERE id = 'tk-old'"), "t");
        assert_eq!(text("SELECT body || '|' || fence_void FROM host_monitors WHERE id = 'mon-old'"), "{}|fence");
        assert_eq!(text("SELECT state || '|' || decided_by FROM wf_runs WHERE id = 'wr-old'"), "running|rule:hm-1");
        assert_eq!(text("SELECT COALESCE(stopped_at, 'null') || '|' || fence FROM host_guard WHERE id = 1"), "x|fenced");
        assert_eq!(text("SELECT step || '|' || floor FROM store_floor WHERE step = 32"), "32|32", "the step raises the floor to its own number");
        // one rule for a repo and a status
        let put = |id: &str, status: &str| c.execute("INSERT INTO column_rules (id, repo, status, body, created_at, updated_at) VALUES (?1, '/r', ?2, '{}', 'x', 'x')", params![id, status]);
        put("cr-1", "doing").unwrap();
        assert!(put("cr-2", "doing").is_err(), "a second rule on the same repo and status is refused by the index");
        put("cr-3", "review").unwrap();
    }

    /// AC1: a host that knows 31 steps refuses a store that has step 32, leaves it as it was and says "newer"; this host opens it and runs no step.
    #[test]
    fn a_host_of_31_steps_refuses_a_store_with_column_rules_and_this_host_opens_it() {
        let d = dir("step32-floor");
        drop(Store::open(&d).unwrap());
        let before = kept(&d);
        let old = Store::open_steps(&d, &MIGRATIONS[..31]).err().expect("a host that does not know step 32 is refused");
        assert!(old.contains("newer") && old.contains(&top_floor(&d).to_string()), "{old}");
        assert_eq!(kept(&d), before, "refused and left alone");
        drop(Store::open(&d).expect("a host that knows its steps opens it"));
        assert_eq!(kept(&d), before, "and runs no step");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Step 33 (IKE-336, docs/v2-agent-definitions-spec.md 12.3, AC1): a store of 32 steps with a Role, a workflow, a monitor with an approved rule and a
    /// column rule comes up to date with no definition, every old row byte-equal, one step more and the floor raised to 33.
    #[test]
    fn step_33_adds_the_agent_defs_table_and_keeps_every_row_of_a_store_of_32_steps() {
        let d = dir("step33");
        let old_rows = |c: &Connection| -> Vec<String> {
            let mut rows = Vec::new();
            for q in [
                "SELECT id || '|' || json || '|' || updated_at FROM wf_roles",
                "SELECT id || '|' || name || '|' || json FROM wf_workflows",
                "SELECT id || '|' || body || '|' || created_at FROM host_monitors",
                "SELECT id || '|' || repo || '|' || status || '|' || body || '|' || COALESCE(rule_hash, '') || '|' || COALESCE(rule_content, '') FROM column_rules",
                "SELECT id || '|' || title FROM tasks",
            ] {
                rows.extend(c.prepare(q).unwrap().query_map([], |r| r.get::<_, String>(0)).unwrap().map(|r| r.unwrap()));
            }
            rows
        };
        let before = {
            let c = Connection::open(db_path(&d)).unwrap();
            for step in &MIGRATIONS[..32] {
                c.execute_batch(step).unwrap();
            }
            c.pragma_update(None, "user_version", 32).unwrap();
            c.execute("INSERT INTO wf_roles (id, json, updated_at) VALUES ('dev', '{\"id\":\"dev\"}', 'x')", []).unwrap();
            c.execute("INSERT INTO wf_workflows (id, name, json, updated_at) VALUES ('wf-1', 'W', '{}', 'x')", []).unwrap();
            c.execute("INSERT INTO host_monitors (id, body, created_at) VALUES ('mon-old', '{\"ruleHash\":\"h\",\"ruleContent\":\"c\"}', 'x')", []).unwrap();
            c.execute("INSERT INTO column_rules (id, repo, status, body, rule_hash, rule_content, created_at, updated_at) VALUES ('cr-old', '/r', 'doing', '{}', 'h', 'c', 'x', 'x')", []).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-old', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
            old_rows(&c)
        };
        assert_eq!(before.len(), 5);
        drop(Store::open(&d).expect("the store of 32 steps opens and is brought up to date"));
        let c = Connection::open(db_path(&d)).unwrap();
        let text = |sql: &str| -> String { c.query_row(sql, [], |r| r.get(0)).unwrap() };
        assert_eq!(c.query_row::<usize, _, _>("PRAGMA user_version", [], |r| r.get(0)).unwrap(), MIGRATIONS.len());
        assert!(MIGRATIONS.len() >= 33, "step 33 is in the list (a later step moves the length, not this test)");
        assert_eq!(text("SELECT CAST(COUNT(*) AS TEXT) FROM agent_defs"), "0", "an upgraded store gets no definition");
        assert_eq!(old_rows(&c), before, "every earlier row is as it was");
        assert_eq!(text("SELECT step || '|' || floor FROM store_floor WHERE step = 33"), "33|33", "the step raises the floor to its own number");
        let put = |id: &str| c.execute("INSERT INTO agent_defs (role_id, version, state, enforced, stored, created_at, updated_at) VALUES (?1, 1, 'draft', '{}', '{}', 'x', 'x')", params![id]);
        put("dev").unwrap();
        assert!(put("dev").is_err(), "one record for a Role");
        assert_eq!(text("SELECT COALESCE(decided_by, 'null') || '|' || COALESCE(decider_id, 'null') || '|' || COALESCE(decided_at, 'null') FROM agent_defs"), "null|null|null");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC2: a host that knows 32 steps refuses a store that has step 33, leaves it as it was and says "newer"; this host opens it and runs no step. A
    /// real older host is a manual check of the phase's QA round.
    #[test]
    fn a_host_of_32_steps_refuses_a_store_with_agent_defs_and_this_host_opens_it() {
        let d = dir("step33-floor");
        drop(Store::open(&d).unwrap());
        let before = kept(&d);
        let old = Store::open_steps(&d, &MIGRATIONS[..32]).err().expect("a host that does not know step 33 is refused");
        assert!(old.contains("newer") && old.contains(&top_floor(&d).to_string()), "{old}");
        assert!(top_floor(&d) >= 33, "the store records a floor of 33 or more");
        assert_eq!(kept(&d), before, "refused and left alone");
        drop(Store::open(&d).expect("a host that knows its steps opens it"));
        assert_eq!(kept(&d), before, "and runs no step");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Step 34 (IKE-338, docs/v2-agent-definitions-spec.md 14.2, AC37): a store of 33 steps with an Execution comes up to date: one step more,
    /// the old row as it was and both new columns NULL, the floor raised to 34 and a host of 33 steps refuses it.
    #[test]
    fn step_34_adds_the_pair_to_executions_and_keeps_every_row_of_a_store_of_33_steps() {
        let d = dir("step34");
        let old_rows = |c: &Connection| -> Vec<String> {
            let mut rows = Vec::new();
            for q in ["SELECT id || '|' || task_id || '|' || session || '|' || observed || '|' || started_at FROM executions", "SELECT id || '|' || title FROM tasks"] {
                rows.extend(c.prepare(q).unwrap().query_map([], |r| r.get::<_, String>(0)).unwrap().map(|r| r.unwrap()));
            }
            rows
        };
        let before = {
            let c = Connection::open(db_path(&d)).unwrap();
            for step in &MIGRATIONS[..33] {
                c.execute_batch(step).unwrap();
            }
            c.pragma_update(None, "user_version", 33).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-old', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
            c.execute("INSERT INTO executions (id, task_id, attempt, session, desired, observed, started_at, runtime, mode) VALUES ('ex-old', 'tk-old', 1, 'sess-old', 'running', 'exited', 'x', 'terminal', 'terminal')", []).unwrap();
            old_rows(&c)
        };
        assert_eq!(before.len(), 2);
        drop(Store::open(&d).expect("the store of 33 steps opens and is brought up to date"));
        let c = Connection::open(db_path(&d)).unwrap();
        let text = |sql: &str| -> String { c.query_row(sql, [], |r| r.get(0)).unwrap() };
        assert_eq!(c.query_row::<usize, _, _>("PRAGMA user_version", [], |r| r.get(0)).unwrap(), MIGRATIONS.len());
        assert!(MIGRATIONS.len() >= 34, "step 34 is in the list (a later step moves the length, not this test)");
        assert_eq!(old_rows(&c), before, "every earlier row is as it was");
        assert_eq!(text("SELECT COALESCE(agent_id, 'null') || '|' || COALESCE(CAST(agent_version AS TEXT), 'null') FROM executions WHERE id = 'ex-old'"), "null|null", "a run of an old host has no pair");
        assert_eq!(text("SELECT step || '|' || floor FROM store_floor WHERE step = 34"), "34|34", "the step raises the floor to its own number");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC37: a host that knows 33 steps refuses a store that has step 34, leaves it as it was and says "newer"; a real older host is a manual check.
    #[test]
    fn a_host_of_33_steps_refuses_a_store_with_the_pair_and_this_host_opens_it() {
        let d = dir("step34-floor");
        drop(Store::open(&d).unwrap());
        let before = kept(&d);
        let old = Store::open_steps(&d, &MIGRATIONS[..33]).err().expect("a host that does not know step 34 is refused");
        assert!(old.contains("newer") && old.contains(&top_floor(&d).to_string()), "{old}");
        assert!(top_floor(&d) >= 34, "the store records a floor of 34 or more");
        assert_eq!(kept(&d), before, "refused and left alone");
        drop(Store::open(&d).expect("a host that knows its steps opens it"));
        assert_eq!(kept(&d), before, "and runs no step");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Step 35 (IKE-339, docs/v2-agent-definitions-spec.md 16.2, AC78): a store of 34 steps with a Role, a definition, an Execution and an audit row comes
    /// up to date: one step more, every old row as it was, both tables empty and working, the floor raised to 35.
    #[test]
    fn step_35_adds_two_empty_tables_raises_the_floor_and_keeps_every_row_of_a_store_of_34_steps() {
        let d = dir("step35");
        let old_rows = |c: &Connection| -> Vec<String> {
            let mut rows = Vec::new();
            for q in [
                "SELECT id || '|' || json || '|' || updated_at FROM wf_roles",
                "SELECT role_id || '|' || version || '|' || state || '|' || enforced || '|' || stored FROM agent_defs",
                "SELECT id || '|' || title FROM tasks",
                "SELECT id || '|' || task_id || '|' || session || '|' || observed FROM executions",
                "SELECT step || '|' || floor FROM store_floor",
            ] {
                rows.extend(c.prepare(q).unwrap().query_map([], |r| r.get::<_, String>(0)).unwrap().map(|r| r.unwrap()));
            }
            rows
        };
        let before = {
            let c = Connection::open(db_path(&d)).unwrap();
            for step in &MIGRATIONS[..34] {
                c.execute_batch(step).unwrap();
            }
            c.pragma_update(None, "user_version", 34).unwrap();
            c.execute("INSERT INTO wf_roles (id, json, updated_at) VALUES ('dev', '{\"id\":\"dev\"}', 'x')", []).unwrap();
            c.execute("INSERT INTO agent_defs (role_id, version, state, enforced, stored, created_at, updated_at) VALUES ('dev', 2, 'paused', '{}', '{}', 'x', 'x')", []).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-old', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
            c.execute("INSERT INTO executions (id, task_id, attempt, session, desired, observed, started_at, runtime, mode) VALUES ('ex-old', 'tk-old', 1, 'sess-old', 'running', 'exited', 'x', 'terminal', 'terminal')", []).unwrap();
            old_rows(&c)
        };
        assert!(before.len() > 5, "{before:?}");
        drop(Store::open(&d).expect("the store of 34 steps opens and is brought up to date"));
        let c = Connection::open(db_path(&d)).unwrap();
        let text = |sql: &str| -> String { c.query_row(sql, [], |r| r.get(0)).unwrap() };
        assert_eq!(c.query_row::<usize, _, _>("PRAGMA user_version", [], |r| r.get(0)).unwrap(), MIGRATIONS.len());
        assert!(MIGRATIONS.len() >= 35, "step 35 is in the list (a later step moves the length, not this test)");
        assert_eq!(old_rows(&c)[..before.len()], before[..], "every earlier row is as it was, the floor of step 34 too");
        assert_eq!(text("SELECT step || '|' || floor FROM store_floor WHERE step = 35"), "35|35", "the step raises the floor to its own number");
        assert_eq!((text("SELECT CAST(COUNT(*) AS TEXT) FROM teams"), text("SELECT CAST(COUNT(*) AS TEXT) FROM departments")), ("0".to_string(), "0".to_string()), "an upgraded store gets none");
        let put = |id: &str, name: &str| c.execute("INSERT INTO teams (id, version, name, name_key, description, lead, members, repos, created_at, updated_at) VALUES (?1, 1, ?2, ?2, '', 'dev', '[]', '[]', 'x', 'x')", params![id, name]);
        put("tm-1", "a").unwrap();
        assert!(put("tm-2", "a").is_err(), "one name for one Đội, by the index");
        assert!(put("tm-1", "b").is_err(), "one row for one id");
        let dep = |id: &str, name: &str| c.execute("INSERT INTO departments (id, version, name, name_key, description, lead, repos, created_at, updated_at) VALUES (?1, 1, ?2, ?2, '', 'dev', '[]', 'x', 'x')", params![id, name]);
        dep("dp-1", "a").unwrap();
        assert!(dep("dp-2", "a").is_err());
        assert_eq!(text("SELECT COALESCE(department, 'null') FROM teams WHERE id = 'tm-1'"), "null");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC78: a host that knows 34 steps refuses a store that has step 35, leaves it as it was and says "newer"; this host opens it and runs no step. A real
    /// older host is a manual check of the phase's QA round.
    #[test]
    fn a_host_of_34_steps_refuses_a_store_with_the_teams_and_this_host_opens_it() {
        let d = dir("step35-floor");
        drop(Store::open(&d).unwrap());
        let before = kept(&d);
        let old = Store::open_steps(&d, &MIGRATIONS[..34]).err().expect("a host that does not know step 35 is refused");
        assert!(old.contains("newer") && old.contains(&top_floor(&d).to_string()), "{old}");
        assert!(top_floor(&d) >= 35, "the store records a floor of 35 or more");
        assert_eq!(kept(&d), before, "refused and left alone");
        drop(Store::open(&d).expect("a host that knows its steps opens it"));
        assert_eq!(kept(&d), before, "and runs no step");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Step 36 (IKE-340, docs/v2-agent-definitions-spec.md 18.2, AC115): a store of 35 steps with a Role, a run and a Đội comes up to date: one step more,
    /// every old row as it was, the use table empty and working, the three new columns of a run NULL on the old run, the floor raised to 36.
    #[test]
    fn step_36_adds_the_use_table_and_three_null_run_columns_raises_the_floor_and_keeps_every_row_of_a_store_of_35_steps() {
        let d = dir("step36");
        let old_rows = |c: &Connection| -> Vec<String> {
            let mut rows = Vec::new();
            for q in [
                "SELECT id || '|' || json || '|' || updated_at FROM wf_roles",
                "SELECT id || '|' || name || '|' || lead FROM teams",
                "SELECT id || '|' || title FROM tasks",
                "SELECT id || '|' || workflow_id || '|' || task_id || '|' || state FROM wf_runs",
                "SELECT step || '|' || floor FROM store_floor",
            ] {
                rows.extend(c.prepare(q).unwrap().query_map([], |r| r.get::<_, String>(0)).unwrap().map(|r| r.unwrap()));
            }
            rows
        };
        let before = {
            let c = Connection::open(db_path(&d)).unwrap();
            for step in &MIGRATIONS[..35] {
                c.execute_batch(step).unwrap();
            }
            c.pragma_update(None, "user_version", 35).unwrap();
            c.execute("INSERT INTO wf_roles (id, json, updated_at) VALUES ('dev', '{\"id\":\"dev\"}', 'x')", []).unwrap();
            c.execute("INSERT INTO teams (id, version, name, name_key, description, lead, members, repos, created_at, updated_at) VALUES ('tm-1', 1, 'a', 'a', '', 'dev', '[]', '[]', 'x', 'x')", []).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-old', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
            c.execute("INSERT INTO wf_runs (id, workflow_id, name, snapshot, task_id, state, ticket, trace, decided_by, created_at) VALUES ('wr-old', 'wf-1', 'n', '{}', 'tk-old', 'running', '', '{}', 'desktop', 'x')", []).unwrap();
            old_rows(&c)
        };
        assert!(before.len() > 5, "{before:?}");
        drop(Store::open(&d).expect("the store of 35 steps opens and is brought up to date"));
        let c = Connection::open(db_path(&d)).unwrap();
        let text = |sql: &str| -> String { c.query_row(sql, [], |r| r.get(0)).unwrap() };
        assert_eq!(c.query_row::<usize, _, _>("PRAGMA user_version", [], |r| r.get(0)).unwrap(), MIGRATIONS.len());
        assert!(MIGRATIONS.len() >= 36, "step 36 is in the list (a later step moves the length, not this test)");
        assert_eq!(old_rows(&c)[..before.len()], before[..], "every earlier row is as it was, the floor of step 35 too");
        assert_eq!(text("SELECT step || '|' || floor FROM store_floor WHERE step = 36"), "36|36", "the step raises the floor to its own number");
        assert_eq!(text("SELECT CAST(COUNT(*) AS TEXT) FROM workflow_uses"), "0", "an upgraded store gets none");
        assert_eq!(text("SELECT COALESCE(use_id, 'null') || '|' || COALESCE(department_id, 'null') || '|' || COALESCE(team_id, 'null') FROM wf_runs WHERE id = 'wr-old'"), "null|null|null", "the old run has no use");
        let put = |id: &str, workflow: &str, team: &str| c.execute("INSERT INTO workflow_uses (id, version, department, team, workflow, folders, repo, file_name, created_at, updated_at) VALUES (?1, 1, 'dp-1', ?3, ?2, '[]', '', '', 'x', 'x')", params![id, workflow, team]);
        put("wu-1", "wf-1", "").unwrap();
        assert!(put("wu-2", "wf-1", "").is_err(), "one use for one department, workflow and Đội, by the index (the empty text is a value)");
        assert!(put("wu-1", "wf-2", "").is_err(), "one row for one id");
        put("wu-3", "wf-1", "tm-1").unwrap();
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC153 (V2-5): a store made by the code before (36 steps) comes up with two empty typed-assignee columns on every old Việc, the old `assignee`
    /// text and every other column as they were, and the floor at the step's own number; a host that knows one step fewer refuses it and leaves it as it
    /// was. The old rows are compared on five columns (id, key, title, assignee, rev) before and after; that no earlier step is edited is `scripts/release-steps.check.mjs`.
    #[test]
    fn step_37_adds_two_empty_assignee_columns_to_every_old_viec_and_raises_the_floor() {
        let d = dir("step37");
        let viec = |c: &Connection, id: &str, key: &str, assignee: Option<&str>| {
            c.execute(
                "INSERT INTO work_items (id, key, type, title, status, rev, assignee, decided_by, decider_id, decided_at, created_at, updated_at) VALUES (?1, ?2, 'task', 't', 'todo', 1, ?3, 'desktop', 'fp', 'x', 'x', 'x')",
                rusqlite::params![id, key, assignee],
            )
            .unwrap();
        };
        let old_rows = |c: &Connection| -> Vec<String> {
            c.prepare("SELECT id || '|' || key || '|' || title || '|' || COALESCE(assignee, '~') || '|' || rev FROM work_items ORDER BY id").unwrap().query_map([], |r| r.get::<_, String>(0)).unwrap().map(|r| r.unwrap()).collect()
        };
        let before = {
            let c = Connection::open(db_path(&d)).unwrap();
            for step in &MIGRATIONS[..36] {
                c.execute_batch(step).unwrap();
            }
            c.pragma_update(None, "user_version", 36).unwrap();
            viec(&c, "wi-a", "VIEC-1", Some("Lan"));
            viec(&c, "wi-b", "VIEC-2", None);
            old_rows(&c)
        };
        assert_eq!(before.len(), 2);
        drop(Store::open(&d).expect("the store of 36 steps opens and is brought up to date"));
        let c = Connection::open(db_path(&d)).unwrap();
        assert_eq!(c.query_row::<usize, _, _>("PRAGMA user_version", [], |r| r.get(0)).unwrap(), MIGRATIONS.len());
        assert!(MIGRATIONS.len() >= 37, "step 37 is in the list (a later step moves the length, not this test)");
        assert_eq!(old_rows(&c), before, "every old Việc and its text are as they were");
        let nulls: i64 = c.query_row("SELECT COUNT(*) FROM work_items WHERE assignee_kind IS NULL AND assignee_id IS NULL", [], |r| r.get(0)).unwrap();
        assert_eq!(nulls, 2, "both typed columns are NULL on every old Việc");
        assert_eq!(c.query_row::<String, _, _>("SELECT step || '|' || floor FROM store_floor WHERE step = 37", [], |r| r.get(0)).unwrap(), "37|37", "the step raises the floor to its own number");
        drop(c);
        let kept_now = kept(&d);
        let old = Store::open_steps(&d, &MIGRATIONS[..36]).err().expect("a host that does not know step 37 is refused");
        assert!(old.contains("newer"), "{old}");
        assert_eq!(kept(&d), kept_now, "refused and left alone");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC115: a host that knows 35 steps refuses a store that has step 36, leaves it as it was and says "newer"; this host opens it and runs no step. A
    /// real older host is a manual check of the phase's QA round.
    #[test]
    fn a_host_of_35_steps_refuses_a_store_with_the_uses_and_this_host_opens_it() {
        let d = dir("step36-floor");
        drop(Store::open(&d).unwrap());
        let before = kept(&d);
        let old = Store::open_steps(&d, &MIGRATIONS[..35]).err().expect("a host that does not know step 36 is refused");
        assert!(old.contains("newer") && old.contains(&top_floor(&d).to_string()), "{old}");
        assert!(top_floor(&d) >= 36, "the store records a floor of 36 or more");
        assert_eq!(kept(&d), before, "refused and left alone");
        drop(Store::open(&d).expect("a host that knows its steps opens it"));
        assert_eq!(kept(&d), before, "and runs no step");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn step_28_adds_the_work_items_and_keeps_every_row_of_a_store_of_27_steps() {
        let d = dir("step28");
        {
            let c = Connection::open(db_path(&d)).unwrap();
            for step in &MIGRATIONS[..27] {
                c.execute_batch(step).unwrap();
            }
            c.pragma_update(None, "user_version", 27).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-old', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
            c.execute("INSERT INTO executions (id, task_id, attempt, session, desired, observed, started_at, fenced) VALUES ('ex-old', 'tk-old', 1, 's', 'running', 'running', 'x', 1)", []).unwrap();
            c.execute("INSERT INTO gates (id, task_id, kind, state, created_at, run_id, run_stage, label) VALUES ('gt-old', 'tk-old', 'stage', 'pending', 'x', 'wr-old', 's1', 'Review')", []).unwrap();
            c.execute("INSERT INTO host_monitors (id, body, created_at) VALUES ('mon-old', '{}', 'x')", []).unwrap();
            c.execute("INSERT INTO repo_notes (id, repo, text, source, created_at, updated_at) VALUES ('rn-old', '/r', 'note', 'desktop', 'x', 'x')", []).unwrap();
        }
        let s = Store::open(&d).expect("the store of 27 steps opens and is brought up to date");
        assert_eq!(s.task_get("tk-old").unwrap().unwrap().title, "t", "what was there stays");
        drop(s);
        let c = Connection::open(db_path(&d)).unwrap();
        let text = |sql: &str| -> String { c.query_row(sql, [], |r| r.get(0)).unwrap() };
        let n = |sql: &str| -> i64 { c.query_row(sql, [], |r| r.get(0)).unwrap() };
        assert_eq!(n("PRAGMA user_version"), MIGRATIONS.len() as i64);
        assert_eq!(text("SELECT title || '|' || prompt || '|' || cwd || '|' || observed FROM tasks WHERE id = 'tk-old'"), "t|p|/|new");
        assert_eq!(c.query_row("SELECT work_item_id FROM tasks WHERE id = 'tk-old'", [], |r| r.get::<_, Option<String>>(0)).unwrap(), None, "no old Lượt giao belongs to a Việc");
        assert_eq!(text("SELECT session || '|' || fenced FROM executions WHERE id = 'ex-old'"), "s|1");
        assert_eq!(text("SELECT label FROM gates WHERE id = 'gt-old'"), "Review");
        assert_eq!(text("SELECT body FROM host_monitors WHERE id = 'mon-old'"), "{}");
        assert_eq!(text("SELECT text FROM repo_notes WHERE id = 'rn-old'"), "note");
        assert_eq!(n("SELECT COUNT(*) FROM work_items"), 0);
        assert_eq!(text("SELECT id || '|' || next FROM work_item_counter"), "1|1");
        assert_eq!(text("SELECT step || '|' || floor FROM store_floor WHERE step = 28"), "28|28");
        for index in ["work_items_parent", "work_items_status", "tasks_work_item"] {
            assert_eq!(n(&format!("SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = '{index}'")), 1, "{index}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_store_of_37_steps_keeps_its_rows_gets_no_limit_and_is_refused_by_the_older_host_after_it() {
        let d = dir("run-limit");
        {
            let s = Store::open_steps(&d, &MIGRATIONS[..37]).unwrap();
            s.task_create(&new_task("kept"), &Decider::desktop()).unwrap();
        }
        {
            let s = Store::open(&d).unwrap();
            assert_eq!(s.task_list(None, 10, None).unwrap().len(), 1);
            assert_eq!(s.run_limit().unwrap(), None);
            s.run_limit_set(Some(4)).unwrap();
        }
        assert_eq!(Store::open(&d).unwrap().run_limit().unwrap(), Some(4));
        let floor: i64 = Connection::open(db_path(&d)).unwrap().query_row("SELECT floor FROM store_floor WHERE step = 38", [], |r| r.get(0)).unwrap();
        assert_eq!(floor, 38);
        let before = kept(&d);
        let err = Store::open_steps(&d, &MIGRATIONS[..37]).err().expect("a host without the limit must not open it");
        assert!(err.contains("newer"), "{err}");
        assert_eq!(kept(&d), before, "and leaves it as it was");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_store_of_38_steps_keeps_its_rows_keeps_requests_and_is_refused_by_the_older_host_after_it() {
        use super::places::{RequestAdd, TAKE_GONE};
        let d = dir("run-requests");
        {
            let s = Store::open_steps(&d, &MIGRATIONS[..38]).unwrap();
            s.task_create(&new_task("kept"), &Decider::desktop()).unwrap();
            s.run_limit_set(Some(2)).unwrap();
        }
        let s = Store::open(&d).unwrap();
        assert_eq!((s.task_list(None, 10, None).unwrap().len(), s.run_limit().unwrap()), (1, Some(2)));
        let task = s.task_list(None, 10, None).unwrap().remove(0).id;
        let RequestAdd::Added(first) = s.waiting_add(&task, "{}").unwrap() else { panic!("not added") };
        assert!(s.waiting_add(&task, "{}").is_err(), "a Task has at most one");
        // a removal keeps ids, times and the word only, and the row cannot say both
        assert!(s.request_remove(&first.id, "cancelled").unwrap());
        assert!(!s.request_remove(&first.id, "cancelled").unwrap(), "once");
        let c = Connection::open(db_path(&d)).unwrap();
        let settings: Option<String> = c.query_row("SELECT settings FROM run_requests WHERE id = ?1", [&first.id], |r| r.get(0)).unwrap();
        assert_eq!(settings, None);
        assert!(c.execute("UPDATE run_requests SET settings = '{}' WHERE id = ?1", [&first.id]).is_err(), "the CHECK holds it");
        let gone = s.execution_create_as(&task, "", "fake", RunMode::Headless, None, None, None, Some(&first.id), None).unwrap_err();
        assert_eq!((gone.as_str(), s.executions_of(&task).unwrap().len()), (TAKE_GONE, 0), "a removed request makes no run");
        // listed for 24 hours, newest first, then deleted
        let RequestAdd::Added(second) = s.waiting_add("tk-other", "{}").unwrap() else { panic!("not added") };
        s.request_remove(&second.id, "old").unwrap();
        assert_eq!(s.requests_removed().unwrap().iter().map(|r| (r.request.clone(), r.reason.clone())).collect::<Vec<_>>(), [(second.id.clone(), "old".to_string()), (first.id.clone(), "cancelled".to_string())]);
        c.execute("UPDATE run_requests SET removed_at = '2000-01-01T00:00:00Z' WHERE id = ?1", [&first.id]).unwrap();
        // a read deletes nothing; the next request that is added does
        let rows = || c.query_row("SELECT COUNT(*) FROM run_requests", [], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!((s.requests_removed().unwrap().len(), rows()), (1, 2));
        assert!(matches!(s.waiting_add("tk-third", "{}").unwrap(), RequestAdd::Added(_)));
        assert_eq!(rows(), 2, "the old one is deleted");
        let floor: i64 = c.query_row("SELECT floor FROM store_floor WHERE step = 39", [], |r| r.get(0)).unwrap();
        assert_eq!(floor, 39);
        drop((s, c));
        let before = kept(&d);
        let err = Store::open_steps(&d, &MIGRATIONS[..38]).err().expect("a host without the requests must not open it");
        assert!(err.contains("newer"), "{err}");
        assert_eq!(kept(&d), before, "and leaves it as it was");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V3-6 (AC194): step 40 adds tables only. A host of 39 steps opens the store after it and leaves them as they were; one of 38 is refused.
    #[test]
    fn a_store_of_39_steps_keeps_its_rows_gets_the_record_tables_and_still_opens_for_the_host_of_39() {
        let d = dir("records-step");
        {
            let s = Store::open_steps(&d, &MIGRATIONS[..39]).unwrap();
            s.task_create(&new_task("kept"), &Decider::desktop()).unwrap();
            s.run_limit_set(Some(2)).unwrap();
        }
        // the host of 40 steps: step 41 raises the floor, so a store it brought up to date would refuse the host of 39
        let s = Store::open_steps(&d, &MIGRATIONS[..40]).unwrap();
        assert_eq!((s.task_list(None, 10, None).unwrap().len(), s.run_limit().unwrap()), (1, Some(2)));
        assert_eq!((s.transcript_keep().unwrap(), s.token_names().unwrap().len()), (true, 0), "on by default, no name");
        let task = s.task_list(None, 10, None).unwrap().remove(0).id;
        let run = s.execution_create_as(&task, "", "fake", RunMode::Headless, None, None, None, None, None).unwrap().id;
        assert_eq!(s.transcript_looks(&[&run, "ex-0"]).unwrap().iter().map(|l| l.as_ref().map(|l| (l.headless, l.ended, l.row))).collect::<Vec<_>>(), [Some((true, false, Some(RecordRow::Kept))), None], "a headless run makes its row");
        {
            let c = Connection::open(db_path(&d)).unwrap();
            assert!(c.execute("INSERT INTO transcripts VALUES ('ex-1', 'other')", []).is_err(), "the CHECK holds the states");
            c.execute("INSERT INTO transcripts VALUES ('ex-1', 'kept')", []).unwrap();
            c.execute("INSERT INTO token_names VALUES ('jira:a.example')", []).unwrap();
            let floor: i64 = c.query_row("SELECT floor FROM store_floor WHERE step = 40", [], |r| r.get(0)).unwrap();
            assert_eq!(floor, 39, "not raised");
        }
        drop(s);
        let old = Store::open_steps(&d, &MIGRATIONS[..39]).expect("the floor is met by a host of 39 steps");
        old.run_limit_set(None).unwrap();
        assert_eq!((old.transcript_keep().unwrap(), old.token_names().unwrap()), (true, vec!["jira:a.example".to_string()]));
        drop(old);
        let before = kept(&d);
        let err = Store::open_steps(&d, &MIGRATIONS[..38]).err().expect("a host of 38 steps is refused");
        assert!(err.contains("newer"), "{err}");
        assert_eq!(kept(&d), before, "and leaves it as it was");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V4-1: a store of 40 steps gets the table of check lists, empty, and floor 41: the host of 40 steps then refuses it and leaves it as it was.
    #[test]
    fn step_41_adds_the_check_lists_and_raises_the_floor() {
        let d = dir("checks-step");
        drop(Store::open_steps(&d, &MIGRATIONS[..40]).unwrap());
        let s = Store::open(&d).unwrap();
        assert!(s.check_lists(None).unwrap().is_empty());
        {
            let c = Connection::open(db_path(&d)).unwrap();
            let floor: i64 = c.query_row("SELECT floor FROM store_floor WHERE step = 41", [], |r| r.get(0)).unwrap();
            assert_eq!(floor, 41);
            assert!(c.execute("INSERT INTO check_lists VALUES ('cl-1', '/r', NULL, '{}', 2, 'h', 'by', 't', NULL)", []).is_err(), "the CHECK holds the flag");
        }
        drop(s);
        let before = kept(&d);
        let err = Store::open_steps(&d, &MIGRATIONS[..40]).err().expect("a host of 40 steps is refused");
        assert!(err.contains("newer"), "{err}");
        assert_eq!(kept(&d), before, "and leaves it as it was");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V4-4 to V4-6: the rows of V4-2 read as pressed, a run has no kept folder, and a host of 42 steps refuses the store.
    #[test]
    fn step_43_marks_the_rows_there_are_as_pressed_and_raises_the_floor() {
        let d = dir("pressed-step");
        drop(Store::open_steps(&d, &MIGRATIONS[..42]).unwrap());
        let c = Connection::open(db_path(&d)).unwrap();
        c.execute("INSERT INTO check_runs (id, repo, folder, name, command, approval, by, state, asked_at) VALUES ('ck-old', '/r', '/r', 'test', 'npm test', 'h', 'desktop', 'waiting', 'x')", []).unwrap();
        c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-old', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
        c.execute("INSERT INTO executions (id, task_id, attempt, session, desired, observed, started_at) VALUES ('ex-old', 'tk-old', 1, 's', 'running', 'running', 'x')", []).unwrap();
        drop(c);
        let s = Store::open(&d).unwrap();
        let row = s.check_run("ck-old").unwrap().unwrap();
        assert_eq!((row.pressed, row.stop_asked, row.state.as_str()), (true, false, "waiting"));
        assert_eq!(s.execution_folder("ex-old").unwrap(), None);
        s.execution_ran_in("ex-old", "/w").unwrap();
        assert_eq!(s.execution_folder("ex-old").unwrap().as_deref(), Some("/w"));
        assert_eq!(s.execution_folder("ex-none").unwrap(), None);
        {
            let c = Connection::open(db_path(&d)).unwrap();
            let floor: i64 = c.query_row("SELECT floor FROM store_floor WHERE step = 43", [], |r| r.get(0)).unwrap();
            assert_eq!(floor, 43);
            c.query_row("SELECT count(checks) FROM wf_run_stages", [], |r| r.get::<_, i64>(0)).unwrap();
        }
        drop(s);
        let before = kept(&d);
        let err = Store::open_steps(&d, &MIGRATIONS[..42]).err().expect("a host of 42 steps is refused");
        assert!(err.contains("newer"), "{err}");
        assert_eq!(kept(&d), before, "and leaves it as it was");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// V4-2: a store of 41 steps gets the table of check runs and floor 42; the host of 41 steps then refuses it and leaves it as it was.
    #[test]
    fn step_42_adds_the_check_runs_and_raises_the_floor() {
        let d = dir("runs-step");
        let old = Store::open_steps(&d, &MIGRATIONS[..41]).unwrap();
        let c = Connection::open(db_path(&d)).unwrap();
        c.execute("INSERT INTO check_lists VALUES ('cl-1', '/r', 'm', '{}', 1, 'h', 'desktop', 't', NULL)", []).unwrap();
        let approved = old.check_lists(None).unwrap();
        drop((old, c));
        let s = Store::open(&d).unwrap();
        assert_eq!((approved.len(), s.check_lists(None).unwrap()), (1, approved), "an approved list is as it was");
        assert!(s.check_runs_open().unwrap().is_empty());
        let asked = CheckRunRow { repo: "/r".into(), folder: "/r".into(), name: "test".into(), command: "npm test".into(), approval: "h".into(), by: "desktop".into(), state: "waiting".into(), asked_at: now_iso(), ..Default::default() };
        let (row, _) = s.check_run_add(&asked).unwrap();
        assert_eq!(s.check_runs_open().unwrap(), [row]);
        {
            let c = Connection::open(db_path(&d)).unwrap();
            let floor: i64 = c.query_row("SELECT floor FROM store_floor WHERE step = 42", [], |r| r.get(0)).unwrap();
            assert_eq!(floor, 42);
        }
        drop(s);
        let before = kept(&d);
        let err = Store::open_steps(&d, &MIGRATIONS[..41]).err().expect("a host of 41 steps is refused");
        assert!(err.contains("newer"), "{err}");
        assert_eq!(kept(&d), before, "and leaves it as it was");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn who_an_open_check_run_counts_for_goes_one_way_and_a_press_reaches_its_preparing_row() {
        let d = dir("runs-who");
        let s = Store::open(&d).unwrap();
        let asked = |folder: &str, name: &str, by: &str| CheckRunRow { repo: "/r".into(), folder: folder.into(), folder_made: Some("1".into()), name: name.into(), command: "npm test".into(), approval: "h2".into(), by: by.into(), state: "waiting".into(), asked_at: now_iso(), ..Default::default() };
        let add = |a: &CheckRunRow| s.check_run_add(a).unwrap().0;
        let now = |r: &CheckRunRow| {
            let r = s.check_run(&r.id).unwrap().unwrap();
            (r.by, r.pressed, r.approval)
        };
        let is = |by: &str, pressed: bool, approval: &str| (by.to_string(), pressed, approval.to_string());

        // the end of work by hand raises `by` alone, of the check and of the folder's preparing row
        let test = add(&asked("/a", "test", "restart:desktop"));
        let prepare = add(&asked("/a", "", "rule:1"));
        add(&asked("/a", "test", "rule:2"));
        assert_eq!((now(&test), now(&prepare)), (is("restart:desktop", false, "h2"), is("restart:desktop", false, "h2")), "work not by hand changes nothing");
        add(&asked("/a", "test", "plan:1"));
        assert_eq!((now(&test), now(&prepare)), (is("plan:1", false, "h2"), is("plan:1", false, "h2")));
        for later in ["rule:3", "", "desktop-ish", "PLAN:2", "desktop"] {
            add(&asked("/a", "test", later));
            assert_eq!(now(&test), is("plan:1", false, "h2"), "one by hand stays as it is, after {later:?}");
        }
        // a new check by hand waits on the preparing row that is there, so it raises that one too
        let prepare = add(&asked("/b", "", "rule:1"));
        add(&asked("/b", "lint", "desktop"));
        assert_eq!(now(&prepare), is("desktop", false, "h2"));

        // a press raises both, and a row that waits to the approval pressed under; a row that runs keeps what it started by
        let old = CheckRunRow { approval: "h1".into(), ..asked("/c", "test", "rule:1") };
        let test = add(&old);
        let prepare = add(&CheckRunRow { name: String::new(), ..old });
        assert!(s.check_run_update(&CheckRunRow { state: "running".into(), ..prepare.clone() }, "waiting").unwrap());
        add(&CheckRunRow { pressed: true, ..asked("/c", "test", "desktop") });
        assert_eq!((now(&test), now(&prepare)), (is("desktop", true, "h2"), is("desktop", true, "h1")));

        // a preparing row takes `by` and `pressed` only from waiting rows of its own approval and folder
        let press = |a: CheckRunRow| add(&CheckRunRow { pressed: true, ..a });
        press(CheckRunRow { approval: "h1".into(), ..asked("/d", "test", "desktop") });
        press(CheckRunRow { folder_made: Some("0".into()), ..asked("/d", "lint", "desktop") });
        press(CheckRunRow { folder_made: None, ..asked("/d", "build", "desktop") });
        let running = press(asked("/d", "e2e", "desktop"));
        assert!(s.check_run_update(&CheckRunRow { state: "running".into(), ..running }, "waiting").unwrap());
        add(&asked("/d", "fmt", "rule:1"));
        add(&asked("/d", "types", "plan:1"));
        let prepare = add(&asked("/d", "", "rule:1"));
        assert_eq!(now(&prepare), is("plan:1", false, "h2"), "the one by hand among its own, though an older one is not");

        add(&asked("/e", "lint", "plan:1"));
        press(asked("/e", "test", "desktop"));
        for by in ["rule:1", "restart:desktop", ""] {
            assert!(s.check_run_add(&CheckRunRow { pressed: true, ..asked("/g", "test", by) }).is_err(), "no press but by hand: {by:?}");
        }
        assert!(s.check_runs_of("/g").unwrap().is_empty());
        add(&asked("/f", "test", "rule:1"));
        assert_eq!(now(&add(&asked("/f", "", "plan:1"))), is("plan:1", false, "h2"), "never less by hand than the row that asks");
        assert_eq!(now(&add(&asked("/e", "", "rule:1"))), is("desktop", true, "h2"), "a pressed one goes first, though one by hand is older");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_check_run_is_one_row_while_it_is_open_and_the_oldest_go_at_its_end() {
        let d = dir("runs-rows");
        let s = Store::open(&d).unwrap();
        let asked = |folder: &str, name: &str| CheckRunRow { repo: "/r".into(), folder: folder.into(), name: name.into(), command: "npm test".into(), approval: "h".into(), by: "desktop".into(), state: "waiting".into(), asked_at: now_iso(), ..Default::default() };

        let (first, made) = s.check_run_add(&asked("/r", "test")).unwrap();
        assert!(made && first.id.starts_with("ck-") && first.state == "waiting");
        assert_eq!(s.check_run_add(&asked("/r", "test")).unwrap(), (first.clone(), false), "a second press gives the row that is there");
        assert!(s.check_run_add(&asked("/r", "lint")).unwrap().1 && s.check_run_add(&asked("/w", "test")).unwrap().1);
        assert_eq!(s.check_runs_open().unwrap().iter().map(|r| (r.folder.as_str(), r.name.as_str())).collect::<Vec<_>>(), [("/r", "test"), ("/r", "lint"), ("/w", "test")], "oldest first");

        // a preparing row takes who asked from the rows that wait now, not from what its maker looked at before
        let old = CheckRunRow { pressed: false, ..asked("/q", "test") };
        s.check_run_add(&old).unwrap();
        s.check_run_add(&CheckRunRow { by: "plan:later".into(), pressed: true, ..old.clone() }).unwrap();
        let (preparing, _) = s.check_run_add(&CheckRunRow { name: String::new(), ..old.clone() }).unwrap();
        assert_eq!((preparing.by.as_str(), preparing.pressed), ("plan:later", true));
        // a press that names the preparing command itself keeps the owner's, whatever waits
        s.check_run_add(&CheckRunRow { folder: "/s".into(), by: "restart:x".into(), ..old.clone() }).unwrap();
        let (own, made) = s.check_run_add(&CheckRunRow { folder: "/s".into(), name: String::new(), by: "plan:owner".into(), pressed: true, ..old }).unwrap();
        assert_eq!((made, own.by.as_str(), own.pressed), (true, "plan:owner", true));

        let running = CheckRunRow { state: "running".into(), fenced: Some(true), stamp: Some("s".into()), started_at: Some(now_iso()), ..first.clone() };
        assert!(!s.check_run_changed_by_a_run(&first.id).unwrap(), "a waiting row has nothing to mark");
        assert!(s.check_run_update(&running, "waiting").unwrap());
        assert_eq!(s.check_run(&first.id).unwrap().unwrap(), running);
        let stopped = CheckRunRow { state: "stopped".into(), ..first.clone() };
        assert!(!s.check_run_update(&stopped, "waiting").unwrap(), "a stop of the waiting row comes too late: it runs now");
        assert_eq!(s.check_run(&first.id).unwrap().unwrap(), running);
        assert!(s.check_run_changed_by_a_run(&first.id).unwrap());
        assert!(!s.check_run_add(&asked("/r", "test")).unwrap().1, "running is open too");
        let ended = CheckRunRow { state: "passed".into(), ended_at: Some(now_iso()), exit_code: Some(0), no_network: true, flagged: vec!["package.json".into()], out_hash: Some("o".into()), out_bytes: Some(3), out_tail: Some("ok\n".into()), ..running.clone() };
        assert!(s.check_run_update(&ended, "running").unwrap());
        assert_eq!(s.check_run(&first.id).unwrap().unwrap(), CheckRunRow { changed: Some("run".into()), ..ended.clone() }, "the writer of the end had not seen the mark");
        for from in ["running", "passed"] {
            assert!(!s.check_run_update(&CheckRunRow { state: "stopped".into(), ..ended.clone() }, from).unwrap(), "a row that ended stays as it ended");
        }
        assert_eq!(s.check_run(&first.id).unwrap().unwrap().state, "passed");
        assert!(s.check_run_add(&asked("/r", "test")).unwrap().1, "and the next press makes another");

        assert!(s.check_run_add(&CheckRunRow { state: "done".into(), ..asked("/r", "other") }).is_err(), "a state the table does not have");
        assert_eq!(s.check_run("ck-nowhere").unwrap(), None);

        // ten ended rows of a check in a folder stay, and none older than thirty days
        for _ in 0..12 {
            let (row, _) = s.check_run_add(&asked("/p", "test")).unwrap();
            assert!(s.check_run_update(&CheckRunRow { state: "failed".into(), ended_at: Some(now_iso()), changed: Some("self".into()), ..row }, "waiting").unwrap());
        }
        let (old, _) = s.check_run_add(&asked("/old", "test")).unwrap();
        let (waiting, _) = s.check_run_add(&CheckRunRow { asked_at: "2000-01-01T00:00:00Z".into(), ..asked("/old", "lint") }).unwrap();
        assert!(s.check_run_update(&CheckRunRow { state: "lost".into(), ended_at: Some("2000-01-01T00:00:00Z".into()), ..old.clone() }, "waiting").unwrap());
        assert_eq!(s.check_runs_of("/old").unwrap(), [waiting], "the old ended row goes, a waiting one never");
        let kept = s.check_runs_of("/p").unwrap();
        assert_eq!(kept.len(), 10);
        assert!(kept.windows(2).all(|w| w[0].asked_at >= w[1].asked_at), "newest first");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_printed_check_run_holds_no_command_folder_or_output() {
        let text = |what: &str| Some(format!("canary-{what}"));
        let row = CheckRunRow { id: "ck-1".into(), repo: "canary-repo".into(), folder: "canary-folder".into(), command: "canary-command".into(), approval: "canary-hash".into(), out_tail: text("tail"), out_hash: text("out"), stamp: text("stamp"), flagged: vec!["canary-file".into()], ..Default::default() };
        let printed = format!("{row:?}");
        assert!(printed.contains("ck-1") && !printed.contains("canary"), "{printed}");
    }

    #[test]
    fn every_step_from_28_records_its_floor_and_step_28_records_28() {
        let d = dir("floor-records");
        drop(Store::open(&d).unwrap());
        let c = Connection::open(db_path(&d)).unwrap();
        let rows: Vec<(usize, usize)> = c.prepare("SELECT step, floor FROM store_floor ORDER BY step").unwrap().query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().map(|r| r.unwrap()).collect();
        assert_eq!(rows.len(), MIGRATIONS.len() - 27, "one record per step from 28, no gap");
        assert_eq!(rows[0], (28, 28), "step 28 records the number of steps that ships it");
        let mut before = 28;
        for (i, (step, floor)) in rows.iter().enumerate() {
            assert_eq!(*step, 28 + i);
            assert!(*floor >= before && floor <= step, "step {step}: floor {floor} never goes down and never passes the step");
            before = *floor;
        }
        drop(c);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_store_with_an_unknown_step_whose_floor_the_host_meets_opens_and_the_unknown_table_is_left_as_it_was() {
        use crate::host::workflow::tests::{flow, role};
        let d = dir("floor-meets");
        drop(Store::open_steps(&d, &steps_one_ahead()).unwrap());
        let before = kept(&d);
        assert_eq!(before.0, MIGRATIONS.len() as i64 + 1);
        let extra = |d: &Path| -> Vec<String> {
            let c = Connection::open(db_path(d)).unwrap();
            c.prepare("SELECT v FROM extra_things").unwrap().query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect()
        };
        let s = Store::open(&d).expect("the floor is met by a host that knows its own steps");
        // a Lượt giao made, run and read; a workflow saved and a run of it started; a monitor saved and listed
        let t = s.task_create(&new_task("works"), &Decider::desktop()).unwrap();
        let e = s.execution_create(&t.id, "s1", None).unwrap();
        assert_eq!(s.executions_of(&t.id).unwrap()[0].id, e.id);
        assert_eq!(s.task_list(None, 10, None).unwrap().len(), 1);
        s.wf_apply(&[role("dev")], &[flow()]).unwrap();
        let stages = vec![RunStageSeed { id: "s1".into(), name: "Build".into(), manual: false, steps: vec![("a".into(), "dev".into())] }];
        let run = s.wfrun_create(&NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &t.id, ticket: "IKE-9", decided_by: "desktop", origin: None, settings: "", stages: &stages }, &Signer::test()).unwrap();
        assert_eq!(s.wfruns_list(None, None, 10).unwrap()[0].id, run.id);
        let monitor = HostMonitor { id: "mon-1".into(), created_at: "x".into(), ..Default::default() };
        s.monitor_put(&monitor, true).unwrap();
        assert_eq!(s.monitors().unwrap().len(), 1);
        drop(s);
        assert_eq!(extra(&d), ["made"], "the unknown table has its row, once");
        // the unknown table and every schema object are as they were; the unknown column on `tasks` is still there and still empty
        let after = kept(&d);
        assert_eq!(after, before, "user_version, every schema object and the floor records are as they were");
        let c = Connection::open(db_path(&d)).unwrap();
        assert_eq!(c.query_row::<Option<String>, _, _>("SELECT extra_note FROM tasks", [], |r| r.get(0)).unwrap(), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_unknown_step_that_raises_the_floor_or_has_no_record_is_refused_and_left_alone() {
        let known = MIGRATIONS.len();
        let (n1, n2, n3) = (known + 1, known + 2, known + 3);
        // floors are numbers of steps: one above what the host knows is refused, exactly what it knows is met
        let case = |what: &str, done: usize, floors: &[(usize, usize)], opens: bool| {
            let d = dir("floor-cases");
            let floors: Vec<(i64, i64)> = floors.iter().map(|&(a, b)| (a as i64, b as i64)).collect();
            left_by_a_newer_host(&d, done, &floors);
            if opens {
                let before = kept(&d);
                drop(Store::open(&d).unwrap_or_else(|e| panic!("{what}: {e}")));
                assert_eq!(kept(&d), before, "{what}: opened and left as it was");
            } else {
                is_refused_and_left_alone(&d, what);
            }
            let _ = std::fs::remove_dir_all(&d);
        };
        case("the floor is above what the host knows", n1, &[(n1, known + 1)], false);
        case("the newer step has no record", n1, &[], false);
        case("one of two newer steps has no record", n2, &[(n1, known)], false);
        case("a record of step n+2 stands in for the missing n+1", n1, &[(n2, known)], false);
        case("a record beyond the done steps makes up for nothing", n2, &[(n1, known), (n3, known)], false);
        case("every unknown step has a record at the floor", n2, &[(n1, known), (n2, known)], true);
    }

    #[test]
    fn a_floor_record_that_cannot_be_read_refuses_the_store_and_leaves_it_alone() {
        let n1 = MIGRATIONS.len() + 1;
        let d = dir("floor-unreadable");
        left_by_a_newer_host(&d, n1, &[(n1 as i64, MIGRATIONS.len() as i64)]);
        Connection::open(db_path(&d)).unwrap().execute("UPDATE store_floor SET floor = 'abc' WHERE step = ?1", [n1 as i64]).unwrap();
        is_refused_and_left_alone(&d, "a floor that is not a number");
        Connection::open(db_path(&d)).unwrap().execute("UPDATE store_floor SET floor = 1.5 WHERE step = ?1", [n1 as i64]).unwrap();
        is_refused_and_left_alone(&d, "a floor that is not an integer");
        Connection::open(db_path(&d)).unwrap().execute_batch("DROP TABLE store_floor;").unwrap();
        is_refused_and_left_alone(&d, "no floor table");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_later_low_floor_does_not_undo_an_earlier_raise() {
        let known = MIGRATIONS.len() as i64;
        let n1 = known + 1;
        let d = dir("floor-low-after-high");
        left_by_a_newer_host(&d, n1 as usize + 1, &[(n1, known + 1), (n1 + 1, known)]);
        is_refused_and_left_alone(&d, "the first unknown step raised the floor and the next wrote a low record");
        let _ = std::fs::remove_dir_all(&d);
        let d = dir("floor-high-after-low");
        left_by_a_newer_host(&d, n1 as usize + 1, &[(n1, known), (n1 + 1, known + 1)]);
        is_refused_and_left_alone(&d, "the second unknown step raised the floor");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The names in a folder, sorted: what a refusal must not add to.
    fn names(d: &Path) -> Vec<String> {
        let mut v: Vec<String> = std::fs::read_dir(d).map(|r| r.flatten().map(|f| f.file_name().to_string_lossy().into_owned()).collect()).unwrap_or_default();
        v.sort();
        v
    }

    /// V1-7 P4: a store of this build's version opens, with no step run and nothing changed.
    #[test]
    fn open_existing_opens_a_store_of_this_build_and_runs_no_step() {
        let d = dir("existing-same");
        drop(Store::open(&d).unwrap());
        let before = kept(&d);
        let s = Store::open_existing(&d).expect("its own version opens");
        assert_eq!(s.guard_stopped(), Ok(false));
        drop(s);
        assert_eq!(kept(&d), before);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Sec-4: opening for the stop changes no setting of the file: the journal mode stays as the owner's host left it (`open_steps` would set WAL).
    #[test]
    fn open_existing_changes_no_journal_mode_of_the_file() {
        let d = dir("existing-journal");
        drop(Store::open(&d).unwrap());
        {
            let c = Connection::open(db_path(&d)).unwrap();
            let mode: String = c.query_row("PRAGMA journal_mode = DELETE", [], |r| r.get(0)).unwrap();
            assert_eq!(mode, "delete");
        }
        let s = Store::open_existing(&d).expect("its own version opens");
        let mode: String = s.conn_for_tests().query_row("PRAGMA journal_mode", [], |r| r.get(0)).unwrap();
        assert_eq!(mode, "delete", "the mode the file had");
        drop(s);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC37 (a): a store newer than the build is refused as `Newer` and left alone, whether its floor is met (`steps_one_ahead`, and the fixture of
    /// the floor tests) or not: stricter than the host's own floor rule, on purpose.
    #[test]
    fn open_existing_refuses_a_newer_store_even_when_its_floor_is_met_and_leaves_it_alone() {
        let n1 = MIGRATIONS.len() + 1;
        for what in ["steps_one_ahead", "left_by_a_newer_host, floor met", "left_by_a_newer_host, floor not met"] {
            let d = dir("existing-newer");
            match what {
                "steps_one_ahead" => drop(Store::open_steps(&d, &steps_one_ahead()).unwrap()),
                "left_by_a_newer_host, floor met" => left_by_a_newer_host(&d, n1, &[(n1 as i64, MIGRATIONS.len() as i64)]),
                _ => left_by_a_newer_host(&d, n1, &[(n1 as i64, MIGRATIONS.len() as i64 + 1)]),
            }
            let (before, files) = (kept(&d), names(&d));
            assert_eq!(Store::open_existing(&d).err(), Some(OpenRefused::Newer), "{what}");
            assert_eq!(kept(&d), before, "{what}: user_version, schema and floor rows as they were");
            assert!(names(&d).iter().all(|n| files.contains(n) || n.starts_with("host.db-")), "{what}: no file made but SQLite's own -wal and -shm: {:?}", names(&d));
            let _ = std::fs::remove_dir_all(&d);
        }
    }

    /// AC37 (d): a store of the release before is `Older`, not migrated: `user_version` stays.
    #[test]
    fn open_existing_refuses_an_older_store_and_never_migrates_it() {
        let d = dir("existing-older");
        drop(Store::open_steps(&d, &steps_one_behind()).unwrap());
        let before = kept(&d);
        assert_eq!(before.0, MIGRATIONS.len() as i64 - 1);
        assert_eq!(Store::open_existing(&d).err(), Some(OpenRefused::Older));
        assert_eq!(kept(&d), before, "still the older version, no step run");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC37 (b): no `host.db` is `Missing`, and no folder, file or lock is made; a file that is no database is `Failed` and is not replaced.
    #[test]
    fn open_existing_makes_no_file_and_a_file_that_is_no_store_is_failed() {
        let gone = std::env::temp_dir().join(format!("iketerm-store-existing-gone-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&gone);
        assert_eq!(Store::open_existing(&gone).err(), Some(OpenRefused::Missing));
        assert!(!gone.exists(), "the folder was not made");
        let d = dir("existing-empty");
        assert_eq!(Store::open_existing(&d).err(), Some(OpenRefused::Missing));
        assert!(names(&d).is_empty(), "nothing was made in an existing folder: {:?}", names(&d));
        std::fs::write(db_path(&d), b"this is not a database").unwrap();
        assert_eq!(Store::open_existing(&d).err(), Some(OpenRefused::Failed));
        assert_eq!(std::fs::read(db_path(&d)).unwrap(), b"this is not a database", "the file is as it was");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC37 (e): a `host.db` of another user than the effective one (the `sudo` case) is refused. The expected user comes through a seam, so the
    /// test changes no owner.
    #[cfg(unix)]
    #[test]
    fn open_existing_refuses_a_host_db_of_another_user() {
        use std::os::unix::fs::MetadataExt;
        let d = dir("existing-owner");
        drop(Store::open(&d).unwrap());
        let owner = std::fs::metadata(db_path(&d)).unwrap().uid();
        assert!(Store::open_existing(&d).is_ok(), "the owner may");
        EFFECTIVE_UID.with(|c| c.set(Some(owner.wrapping_add(1))));
        let refused = Store::open_existing(&d).err();
        EFFECTIVE_UID.with(|c| c.set(None));
        assert_eq!(refused, Some(OpenRefused::NotOwner));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn the_database_file_is_private() {
        use std::os::unix::fs::PermissionsExt;
        let d = dir("mode");
        drop(Store::open(&d).unwrap());
        assert_eq!(std::fs::metadata(db_path(&d)).unwrap().permissions().mode() & 0o777, 0o600);
        let _ = std::fs::remove_dir_all(&d);
    }
    #[test]
    fn a_database_of_phase_two_is_brought_to_phase_three_with_its_tasks_unchanged_and_without_a_grant() {
        let d = dir("phase2");
        {
            let c = Connection::open(db_path(&d)).unwrap();
            for m in &MIGRATIONS[..4] {
                c.execute_batch(m).unwrap();
            }
            c.pragma_update(None, "user_version", 4).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-1', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
        }
        let s = Store::open(&d).unwrap();
        let t = s.task_get("tk-1").unwrap().unwrap();
        assert_eq!((t.title.as_str(), t.grant), ("t", None), "an old Task has no ceiling: it runs as before");
        assert!(s.gates_list(None, None, 10).unwrap().is_empty());
        let v: usize = Connection::open(db_path(&d)).unwrap().query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(v, MIGRATIONS.len());
        let _ = std::fs::remove_dir_all(&d);
    }

    fn step(key: &str, deps: &[&str], gate: bool) -> Step {
        Step::new(key, &format!("Do {key}"), &format!("Do {key} now"), deps.iter().map(|d| d.to_string()).collect(), gate)
    }

    #[test]
    fn a_database_of_the_gates_is_brought_to_plans_with_its_tasks_and_gates_unchanged() {
        let d = dir("phase3-w1");
        {
            let c = Connection::open(db_path(&d)).unwrap();
            for m in &MIGRATIONS[..5] {
                c.execute_batch(m).unwrap();
            }
            c.pragma_update(None, "user_version", 5).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at, grant_json) VALUES ('tk-1', 't', 'p', '/', 'active', 'new', 'x', 'x', '{\"deny\":[\"Bash\"]}')", []).unwrap();
            c.execute("INSERT INTO gates (id, task_id, kind, state, created_at) VALUES ('gt-1', 'tk-1', 'before_run', 'pending', 'x')", []).unwrap();
        }
        let s = Store::open(&d).unwrap();
        assert_eq!(s.task_get("tk-1").unwrap().unwrap().grant.unwrap().deny, ["Bash"]);
        assert_eq!(s.gates_list(Some("tk-1"), None, 10).unwrap().len(), 1);
        assert!(s.plans_list(None, None, 10).unwrap().is_empty());
        let v: usize = Connection::open(db_path(&d)).unwrap().query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(v, MIGRATIONS.len());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plan_is_kept_with_its_steps_in_order_and_a_list_has_none_of_them() {
        let d = dir("plan");
        let s = Store::open(&d).unwrap();
        let t = s.task_create(&new_task("a"), &Decider::desktop()).unwrap();
        let steps = [step("b", &[], false), step("a", &["b"], true), step("c", &["a", "b"], false)];
        let p = s.plan_create(&t.id, Some("ex-1"), &steps).unwrap();
        assert_eq!((p.state, p.execution.as_deref(), p.steps.len()), (PlanState::Proposed, Some("ex-1"), 3));
        let got = s.plan_get(&p.id).unwrap().unwrap();
        assert_eq!(got, p, "what is read is what was made");
        assert_eq!(got.steps.iter().map(|x| x.key.as_str()).collect::<Vec<_>>(), ["b", "a", "c"], "the order the agent gave, not alphabetical");
        let other = s.task_create(&new_task("o"), &Decider::desktop()).unwrap();
        let later = s.plan_create(&other.id, None, &[step("x", &[], false)]).unwrap();
        let all = s.plans_list(None, None, 10).unwrap();
        assert_eq!(all.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), [later.id.as_str(), p.id.as_str()], "newest first");
        assert!(all.iter().all(|x| x.steps.is_empty()));
        assert_eq!(s.plans_list(Some(&t.id), None, 10).unwrap().len(), 1);
        assert_eq!(s.plans_list(None, Some(PlanState::Done), 10).unwrap().len(), 0);
        assert!(s.plan_get("pl-none").unwrap().is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_database_with_plans_is_brought_to_the_orchestrator_with_its_plans_steps_and_tasks_unchanged() {
        let d = dir("phase3-w2");
        {
            let c = Connection::open(db_path(&d)).unwrap();
            for m in &MIGRATIONS[..6] {
                c.execute_batch(m).unwrap();
            }
            c.pragma_update(None, "user_version", 6).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-1', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
            c.execute("INSERT INTO plans (id, task_id, state, created_at) VALUES ('pl-1', 'tk-1', 'proposed', 'x')", []).unwrap();
            c.execute("INSERT INTO plan_steps (plan_id, ord, key, title, prompt, depends_on, gate) VALUES ('pl-1', 0, 'a', 'A', 'p', '[]', 0)", []).unwrap();
        }
        let s = Store::open(&d).unwrap();
        let p = s.plan_get("pl-1").unwrap().unwrap();
        assert_eq!((p.state, p.decided_at, p.steps.len()), (PlanState::Proposed, None, 1));
        assert_eq!((p.steps[0].state, p.steps[0].task.clone(), p.steps[0].note.clone()), (StepState::Pending, None, None), "an old step has not started");
        assert_eq!(s.task_get("tk-1").unwrap().unwrap().plan, None, "an old Task is not the Task of a step");
        let v: usize = Connection::open(db_path(&d)).unwrap().query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(v, MIGRATIONS.len());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plan_is_decided_once_moves_only_from_the_states_given_and_each_step_has_one_task() {
        let d = dir("plan-state");
        let s = Store::open(&d).unwrap();
        let root = s.task_create(&new_task("root"), &Decider::desktop()).unwrap();
        let p = s.plan_create(&root.id, None, &[step("a", &[], false), step("b", &["a"], false)]).unwrap();
        assert!(s.plan_decide(&p.id, PlanState::Approved, "desktop", &Signer::test()).unwrap());
        assert!(!s.plan_decide(&p.id, PlanState::Cancelled, "desktop", &Signer::test()).unwrap(), "a decision is final");
        let got = s.plan_get(&p.id).unwrap().unwrap();
        assert_eq!((got.state, got.decided_by.as_deref(), got.decided_at.is_some()), (PlanState::Approved, Some("desktop"), true));
        assert_eq!(s.plans_open().unwrap(), std::slice::from_ref(&p.id));
        assert!(!s.plan_move(&p.id, &[PlanState::Proposed], PlanState::Running).unwrap());
        assert!(s.plan_move(&p.id, &[PlanState::Approved, PlanState::Running], PlanState::Running).unwrap());
        assert!(s.plan_move(&p.id, &[PlanState::Running], PlanState::Done).unwrap());
        assert!(!s.plan_move(&p.id, &[PlanState::Running], PlanState::Failed).unwrap(), "a plan that ended stays as it ended");
        assert!(s.plans_open().unwrap().is_empty());
        // a note stays when a later write has none
        s.step_set(&p.id, "a", StepState::Failed, Some("why")).unwrap();
        s.step_set(&p.id, "a", StepState::Skipped, None).unwrap();
        let a = s.plan_get(&p.id).unwrap().unwrap().steps.remove(0);
        assert_eq!((a.state, a.note.as_deref()), (StepState::Skipped, Some("why")));
        // one Task for a step, found again by the step, and told by the Task
        let link = PlanLink { plan: p.id.clone(), step: "a".into() };
        let t = s.task_create_for(&new_task("step"), Some(&link), None, &Decider::desktop()).unwrap();
        assert_eq!(t.plan.as_ref(), Some(&link));
        assert_eq!(s.task_get(&t.id).unwrap().unwrap().plan, Some(link.clone()));
        assert_eq!(s.task_of_step(&p.id, "a").unwrap().map(|x| x.id), Some(t.id.clone()));
        assert!(s.task_of_step(&p.id, "b").unwrap().is_none());
        assert!(s.task_create_for(&new_task("again"), Some(&link), None, &Decider::desktop()).is_err(), "two Tasks cannot be made for one step");
        assert_eq!(s.plan_get(&p.id).unwrap().unwrap().steps[0].task, Some(t.id));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plan_whose_steps_cannot_all_be_kept_is_not_kept_at_all() {
        let d = dir("plan-atomic");
        let s = Store::open(&d).unwrap();
        let t = s.task_create(&new_task("a"), &Decider::desktop()).unwrap();
        // the same key twice breaks the table's key after the plan row went in
        assert!(s.plan_create(&t.id, None, &[step("k", &[], false), step("k", &[], false)]).is_err());
        assert!(s.plans_list(None, None, 10).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_grant_is_kept_as_given_and_one_that_cannot_be_read_is_an_error_not_no_grant() {
        let d = dir("grant");
        let s = Store::open(&d).unwrap();
        let g = Grant { deny: vec!["Bash".into()], gates: vec![GateKind::BeforeRun], dirs: vec![crate::host::grant::abs("/x")], ..Default::default() };
        let t = s.task_create(&NewTask { grant: Some(g.clone()), ..new_task("a") }, &Decider::desktop()).unwrap();
        assert_eq!(s.task_get(&t.id).unwrap().unwrap().grant, Some(g));
        assert!(s.task_create(&NewTask { grant: Some(Grant { permission_modes: vec!["bypassPermissions".into()], ..Default::default() }), ..new_task("b") }, &Decider::desktop()).is_err());
        // damaged by hand: the Task is not read, so it cannot run without its ceiling
        Connection::open(db_path(&d)).unwrap().execute("UPDATE tasks SET grant_json = '{not json' WHERE id = ?1", [&t.id]).unwrap();
        assert!(s.task_get(&t.id).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_gate_is_one_per_task_for_before_run_and_one_per_execution_for_after_result_and_a_decision_is_final() {
        let d = dir("gates");
        let s = Store::open(&d).unwrap();
        let t = s.task_create(&new_task("a"), &Decider::desktop()).unwrap();
        let (g, made) = s.gate_ensure(&t.id, GateKind::BeforeRun, None).unwrap();
        assert!(made && g.state == GateState::Pending && g.execution.is_none());
        let (again, made) = s.gate_ensure(&t.id, GateKind::BeforeRun, None).unwrap();
        assert!(!made && again.id == g.id, "a second ask finds the same gate");
        let (a1, m1) = s.gate_ensure(&t.id, GateKind::AfterResult, Some("ex-1")).unwrap();
        let (a2, m2) = s.gate_ensure(&t.id, GateKind::AfterResult, Some("ex-2")).unwrap();
        let (a1b, m1b) = s.gate_ensure(&t.id, GateKind::AfterResult, Some("ex-1")).unwrap();
        assert!(m1 && m2 && !m1b && a1.id != a2.id && a1.id == a1b.id);
        assert!(s.gate_ensure("tk-none", GateKind::BeforeRun, None).is_err(), "a gate needs its Task");
        assert!(s.gate_decide(&g.id, GateState::Approved, "desktop", &Signer::test()).unwrap());
        assert!(!s.gate_decide(&g.id, GateState::Rejected, "desktop", &Signer::test()).unwrap(), "final");
        let got = s.gate_get(&g.id).unwrap().unwrap();
        assert_eq!((got.state, got.decided_by.as_deref()), (GateState::Approved, Some("desktop")));
        assert!(!s.gate_decide("gt-none", GateState::Approved, "desktop", &Signer::test()).unwrap());
        assert_eq!(s.gates_list(Some(&t.id), Some(GateState::Pending), 10).unwrap().len(), 2);
        assert_eq!(s.gates_list(None, None, 10).unwrap().len(), 3);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_database_of_phase_three_is_brought_to_the_workflow_library_with_its_tasks_unchanged() {
        let d = dir("phase4-w1");
        {
            let c = Connection::open(db_path(&d)).unwrap();
            for m in &MIGRATIONS[..7] {
                c.execute_batch(m).unwrap();
            }
            c.pragma_update(None, "user_version", 7).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-1', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
        }
        let s = Store::open(&d).unwrap();
        assert_eq!(s.task_get("tk-1").unwrap().unwrap().title, "t");
        assert!(s.wf_roles().unwrap().is_empty() && s.wf_workflows().unwrap().is_empty(), "the library starts empty");
        let v: usize = Connection::open(db_path(&d)).unwrap().query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(v, MIGRATIONS.len());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn roles_and_workflows_are_kept_together_or_not_at_all_and_a_name_is_kept_once_without_case() {
        use crate::host::workflow::tests::{flow, role};
        let d = dir("wf-apply");
        let s = Store::open(&d).unwrap();
        s.wf_apply(&[role("dev")], &[flow()]).unwrap();
        assert_eq!(s.wf_workflow_get("wf-1").unwrap().unwrap(), flow());
        // a second workflow with the same name in another case fails, and the role written with it is not kept
        let twin = Workflow { id: "wf-2".into(), name: "SHIP".into(), ..flow() };
        let err = s.wf_apply(&[role("qa")], &[twin]).unwrap_err();
        assert!(err.contains("used by another"), "{err}");
        assert!(s.wf_role_get("qa").unwrap().is_none(), "the transaction was undone");
        // the same id replaces, and keeps its place
        s.wf_apply(&[role("qa")], &[]).unwrap();
        s.wf_apply(&[Role { name: "Dev 2".into(), ..role("dev") }], &[]).unwrap();
        assert_eq!(s.wf_roles().unwrap().iter().map(|r| (r.id.as_str(), r.name.as_str())).collect::<Vec<_>>(), [("dev", "Dev 2"), ("qa", "Role qa")]);
        assert!(s.wf_workflow_delete("wf-1").unwrap() && !s.wf_workflow_delete("wf-1").unwrap());
        assert!(s.wf_role_delete("qa").unwrap());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_database_of_the_workflow_library_is_brought_to_runs_with_its_tasks_and_workflows_unchanged() {
        use crate::host::workflow::tests::{flow, role};
        let d = dir("phase4-w2");
        {
            let c = Connection::open(db_path(&d)).unwrap();
            for m in &MIGRATIONS[..8] {
                c.execute_batch(m).unwrap();
            }
            c.pragma_update(None, "user_version", 8).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-1', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
        }
        {
            let s = Store::open(&d).unwrap();
            assert_eq!(s.task_get("tk-1").unwrap().unwrap().run, None, "an old Task is for no run");
            assert!(s.wfruns_list(None, None, 10).unwrap().is_empty());
            s.wf_apply(&[role("dev")], &[flow()]).unwrap();
        }
        let v: usize = Connection::open(db_path(&d)).unwrap().query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(v, MIGRATIONS.len());
        assert_eq!(Store::open(&d).unwrap().wf_workflow_get("wf-1").unwrap().unwrap(), flow(), "opening again changes nothing");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_run_is_kept_with_its_stages_and_steps_and_a_task_is_made_once_for_a_step() {
        let d = dir("wf-run");
        let s = Store::open(&d).unwrap();
        let root = s.task_create(&NewTask { title: "root".into(), prompt: "p".into(), cwd: "/".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap();
        let seed = |id: &str, name: &str, manual: bool, steps: &[(&str, &str)]| RunStageSeed { id: id.into(), name: name.into(), manual, steps: steps.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect() };
        let stages = vec![seed("s1", "Build", false, &[("a", "dev"), ("b", "qa")]), seed("s2", "Ship", true, &[("c", "dev")])];
        let run = s.wfrun_create(&NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &root.id, ticket: "IKE-9", decided_by: "desktop", origin: None, settings: "", stages: &stages }, &Signer::test()).unwrap();
        assert_eq!((run.state, run.ticket.as_str(), run.stages.len(), run.stages[0].steps.len()), (RunState::Running, "IKE-9", 2, 2));
        assert!(run.stages.iter().all(|st| st.state == StepState::Pending && st.steps.iter().all(|p| p.state == StepState::Pending && p.task.is_none())));
        assert_eq!(run.stages.iter().map(|st| st.manual).collect::<Vec<_>>(), [false, true]);
        assert_eq!(s.wfruns_open().unwrap(), std::slice::from_ref(&run.id));
        // a state, a note and the trace are kept; a note that is not given leaves the one there
        s.wfstep_set(&run.id, "s1", "a", StepState::Failed, Some("boom")).unwrap();
        s.wfstep_set(&run.id, "s1", "a", StepState::Failed, None).unwrap();
        s.wfstage_set(&run.id, "s1", StepState::Running, None).unwrap();
        s.wfrun_trace_set(&run.id, &RunTrace { branch: Some("b1".into()), ..Default::default() }).unwrap();
        let got = s.wfrun_get(&run.id).unwrap().unwrap();
        assert_eq!((got.stages[0].state, got.stages[0].steps[0].state, got.stages[0].steps[0].note.as_deref(), got.trace.branch.as_deref()), (StepState::Running, StepState::Failed, Some("boom"), Some("b1")));
        // a Task for a step: found again by the step, listed with its link, and two cannot be made for one step
        let link = RunLink { run: run.id.clone(), stage: "s1".into(), step: "a".into(), round: 0 };
        let new = NewTask { title: "step".into(), prompt: "p".into(), cwd: "/".into(), repo: None, legacy: None, grant: None };
        let child = s.task_create_for(&new, None, Some(&link), &Decider::desktop()).unwrap();
        assert!(s.task_create_for(&new, None, Some(&link), &Decider::desktop()).is_err(), "one Task for a step");
        assert_eq!(s.task_of_run_step(&run.id, "s1", "a", 0).unwrap().unwrap().id, child.id);
        assert!(s.task_of_run_step(&run.id, "s1", "b", 0).unwrap().is_none());
        assert_eq!(s.wfrun_get(&run.id).unwrap().unwrap().stages[0].steps[0].task, Some(child.id.clone()));
        assert_eq!(s.task_get(&child.id).unwrap().unwrap().run, Some(link));
        // a move happens once, from the states given, and stamps the end; a list is newest first, without stages, and can be cut
        assert!(s.wfrun_move(&run.id, &[RunState::Running], RunState::Failed).unwrap());
        assert!(!s.wfrun_move(&run.id, &[RunState::Running], RunState::Done).unwrap(), "an ended run does not move again");
        let ended = s.wfrun_get(&run.id).unwrap().unwrap();
        assert!(ended.state == RunState::Failed && ended.ended_at.is_some());
        let second = s.wfrun_create(&NewRun { workflow_id: "wf-2", name: "Other", snapshot: "{}", task_id: &root.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &[] }, &Signer::test()).unwrap();
        let all = s.wfruns_list(None, None, 10).unwrap();
        assert_eq!((all.iter().map(|r| r.id.clone()).collect::<Vec<_>>(), all[0].stages.len()), (vec![second.id.clone(), run.id.clone()], 0));
        assert_eq!(s.wfruns_list(Some("wf-1"), None, 10).unwrap().len(), 1);
        assert_eq!(s.wfruns_list(None, Some(RunState::Running), 10).unwrap()[0].id, second.id);
        assert_eq!(s.wfruns_open().unwrap(), [second.id]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_database_of_the_runs_is_brought_to_the_fix_loop_with_its_runs_and_gates_unchanged() {
        let d = dir("phase4-w3");
        {
            let c = Connection::open(db_path(&d)).unwrap();
            for m in &MIGRATIONS[..9] {
                c.execute_batch(m).unwrap();
            }
            c.pragma_update(None, "user_version", 9).unwrap();
            c.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at, run_id, run_stage, run_step) VALUES ('tk-1', 't', 'p', '/', 'active', 'new', 'x', 'x', 'wr-1', 's1', 'a')", []).unwrap();
            c.execute("INSERT INTO gates (id, task_id, kind, state, created_at) VALUES ('gt-1', 'tk-1', 'before_run', 'pending', 'x')", []).unwrap();
        }
        let s = Store::open(&d).unwrap();
        let t = s.task_get("tk-1").unwrap().unwrap();
        assert_eq!(t.run, Some(RunLink { run: "wr-1".into(), stage: "s1".into(), step: "a".into(), round: 0 }), "an old Task is in round 0");
        let g = s.gate_get("gt-1").unwrap().unwrap();
        assert_eq!((g.kind, g.run, g.stage, g.label), (GateKind::BeforeRun, None, None, None));
        let v: usize = Connection::open(db_path(&d)).unwrap().query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(v, MIGRATIONS.len());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_stage_goes_to_its_next_round_with_its_steps_pending_and_a_step_has_a_task_for_each_round() {
        let d = dir("wf-round");
        let s = Store::open(&d).unwrap();
        let root = s.task_create(&NewTask { title: "root".into(), prompt: "p".into(), cwd: "/".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap();
        let seed = |id: &str, name: &str, steps: &[(&str, &str)]| RunStageSeed { id: id.into(), name: name.into(), manual: false, steps: steps.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect() };
        let stages = vec![seed("s1", "Build", &[("a", "dev")]), seed("s2", "Ship", &[("c", "dev")])];
        let run = s.wfrun_create(&NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &root.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &stages }, &Signer::test()).unwrap();
        let new = NewTask { title: "step".into(), prompt: "p".into(), cwd: "/".into(), repo: None, legacy: None, grant: None };
        let link = |step: &str, round: u32| RunLink { run: run.id.clone(), stage: "s1".into(), step: step.into(), round };
        let first = s.task_create_for(&new, None, Some(&link("a", 0)), &Decider::desktop()).unwrap();
        s.wfstep_set(&run.id, "s1", "a", StepState::Succeeded, Some("ok")).unwrap();
        s.wfstep_set(&run.id, "s2", "c", StepState::Succeeded, None).unwrap();
        assert_eq!(s.wfrun_get(&run.id).unwrap().unwrap().stages[0].steps[0].task, Some(first.id.clone()));
        s.wfstage_next_round(&run.id, "s1").unwrap();
        let got = s.wfrun_get(&run.id).unwrap().unwrap();
        assert_eq!((got.stages[0].round, got.stages[0].steps[0].state, got.stages[0].steps[0].note.clone(), got.stages[0].steps[0].task.clone()), (1, StepState::Pending, None, None), "the step starts over: no Task in this round yet");
        assert_eq!((got.stages[1].round, got.stages[1].steps[0].state), (0, StepState::Succeeded), "another stage is left as it is");
        // one Task for a step in a round: a second round has its own, the fixer too, and a round cannot have two
        let second = s.task_create_for(&new, None, Some(&link("a", 1)), &Decider::desktop()).unwrap();
        s.task_create_for(&new, None, Some(&link(".fix", 0)), &Decider::desktop()).unwrap();
        assert!(s.task_create_for(&new, None, Some(&link("a", 1)), &Decider::desktop()).is_err());
        assert_eq!(s.wfrun_get(&run.id).unwrap().unwrap().stages[0].steps[0].task, Some(second.id.clone()));
        assert_eq!(s.task_of_run_step(&run.id, "s1", "a", 0).unwrap().unwrap().id, first.id);
        assert_eq!(s.task_of_run_step(&run.id, "s1", ".fix", 0).unwrap().unwrap().run.unwrap().round, 0);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_run_keeps_how_it_was_started_and_one_from_before_or_unreadable_has_none() {
        let d = dir("wf-settings");
        let s = Store::open(&d).unwrap();
        let root = s.task_create(&NewTask { title: "root".into(), prompt: "p".into(), cwd: "/".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap();
        let stages = vec![RunStageSeed { id: "s1".into(), name: "Build".into(), manual: false, steps: vec![("a".into(), "dev".into())] }];
        let made = |settings: &str| s.wfrun_create(&NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: &root.id, ticket: "", decided_by: "desktop", origin: None, settings, stages: &stages }, &Signer::test()).unwrap();
        let kept = RunSettings { permissions: Some(PermissionsArg { mode: Some("acceptEdits".into()), allow: vec![], deny: vec!["Bash".into()] }), limits: Some(LimitsArg { max_turns: Some(25), max_budget_usd: None, max_seconds: Some(600) }), model: Some("haiku".into()), effort: Some("low".into()), ..Default::default() };
        let run = made(&serde_json::to_string(&kept).unwrap());
        assert_eq!(run.settings, Some(kept.clone()));
        assert_eq!(s.wfrun_get(&run.id).unwrap().unwrap().settings, Some(kept.clone()), "read again, it is the same");
        assert_eq!(s.wfruns_list(None, None, 10).unwrap()[0].settings, Some(kept), "a list has it too");
        // all of it empty is still a record (the host's defaults), not "not recorded"
        assert_eq!(made("{}").settings, Some(RunSettings::default()));
        assert_eq!(made("not json").settings, None, "what does not read is as good as none");
        // a run from before the column has null there
        s.conn.lock().unwrap().execute("UPDATE wf_runs SET settings = NULL WHERE id = ?1", [&run.id]).unwrap();
        assert_eq!(s.wfrun_get(&run.id).unwrap().unwrap().settings, None);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A run with a root Task, a Task for its step with an Execution (ended unless `going`), a stage gate and a Plan on the root.
    fn run_with_children(s: &Store, name: &str, going: bool) -> (WorkflowRun, Vec<String>) {
        let task = |t: &str| s.task_create(&NewTask { title: t.into(), prompt: "p".into(), cwd: "/".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap();
        let root = task(&format!("root {name}"));
        let stages = vec![RunStageSeed { id: "s1".into(), name: "Build".into(), manual: false, steps: vec![("a".into(), "dev".into())] }];
        let run = s.wfrun_create(&NewRun { workflow_id: "wf-1", name, snapshot: "{}", task_id: &root.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &stages }, &Signer::test()).unwrap();
        let step = s.task_create_for(&NewTask { title: "step".into(), prompt: "p".into(), cwd: "/".into(), repo: None, legacy: None, grant: None }, None, Some(&RunLink { run: run.id.clone(), stage: "s1".into(), step: "a".into(), round: 0 }), &Decider::desktop()).unwrap();
        let e = s.execution_create_with(&step.id, &format!("sess-{name}"), "claude", RunMode::Headless, None).unwrap();
        if !going {
            s.execution_update(&e.id, &ExecutionPatch { observed: Some(ExecutionObserved::Exited), ended_at: Some("2026-12-05T10:00:00Z".into()), ..Default::default() }).unwrap();
        }
        s.gate_ensure_stage(&root.id, &run.id, "s1", "Review", None).unwrap();
        (run, vec![root.id, step.id, e.id])
    }

    #[test]
    fn an_ended_run_is_deleted_with_what_belongs_to_it_and_a_running_one_never() {
        let d = dir("wf-delete");
        let s = Store::open(&d).unwrap();
        let (run, ids) = run_with_children(&s, "one", false);
        let (other, other_ids) = run_with_children(&s, "two", false);
        // going: refused, nothing deleted
        assert!(s.wfrun_delete(&run.id, "desktop", &Signer::test()).unwrap_err().contains("is going"));
        assert!(s.wfrun_get(&run.id).unwrap().is_some() && s.task_get(&ids[0]).unwrap().is_some());
        s.wfrun_move(&run.id, &[RunState::Running], RunState::Done).unwrap();
        assert!(!s.wfrun_delete("wr-nope", "desktop", &Signer::test()).unwrap(), "no such run");
        assert!(s.wfrun_delete(&run.id, "desktop", &Signer::test()).unwrap());
        assert!(s.wfrun_get(&run.id).unwrap().is_none());
        assert!(s.task_get(&ids[0]).unwrap().is_none() && s.task_get(&ids[1]).unwrap().is_none(), "the root and the step Tasks go");
        assert!(s.execution_get(&ids[2]).unwrap().is_none());
        assert!(s.gates_list(Some(&ids[0]), None, 10).unwrap().is_empty());
        // another run is left whole
        assert!(s.wfrun_get(&other.id).unwrap().is_some() && s.task_get(&other_ids[1]).unwrap().is_some() && s.execution_get(&other_ids[2]).unwrap().is_some());
        assert_eq!(s.gates_list(Some(&other_ids[0]), None, 10).unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_execution_that_has_not_ended_keeps_its_run_from_being_deleted() {
        let d = dir("wf-delete-going");
        let s = Store::open(&d).unwrap();
        let (run, ids) = run_with_children(&s, "busy", true);
        s.wfrun_cancel(&run.id, "desktop", &Signer::test()).unwrap();
        assert!(s.wfrun_delete(&run.id, "desktop", &Signer::test()).unwrap_err().contains("has not ended"));
        assert_eq!(s.wfruns_prune(0).unwrap(), 0, "a prune leaves it for next time");
        assert!(s.wfrun_get(&run.id).unwrap().is_some() && s.execution_get(&ids[2]).unwrap().is_some(), "all of it is still there");
        s.execution_update(&ids[2], &ExecutionPatch { observed: Some(ExecutionObserved::Exited), ended_at: Some("2026-12-05T10:00:00Z".into()), ..Default::default() }).unwrap();
        assert!(s.wfrun_delete(&run.id, "desktop", &Signer::test()).unwrap());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Whether the text is anywhere in the bytes of the store's two files.
    fn in_files(d: &Path, text: &str) -> bool {
        ["host.db", "host.db-wal"].iter().any(|f| std::fs::read(d.join(f)).is_ok_and(|b| b.windows(text.len()).any(|w| w == text.as_bytes())))
    }

    /// A word no source file holds: put together when the test runs.
    fn marker(of: &str) -> String {
        format!("{of}-{}-{}", std::process::id(), "q".repeat(40))
    }

    /// A cancelled run whose Task has this title and prompt.
    fn said_run(s: &Store, title: &str, prompt: &str) -> (WorkflowRun, Task) {
        let task = s.task_create(&NewTask { title: title.into(), prompt: prompt.into(), cwd: "/".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap();
        let run = s.wfrun_create(&NewRun { workflow_id: "wf-1", name: "n", snapshot: "{}", task_id: &task.id, ticket: "", decided_by: "desktop", origin: None, settings: "", stages: &[] }, &Signer::test()).unwrap();
        s.wfrun_cancel(&run.id, "desktop", &Signer::test()).unwrap();
        (run, task)
    }

    fn mark(s: &Store) -> i64 {
        s.conn.lock().unwrap().query_row("PRAGMA application_id", [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn a_deleted_run_is_cleared_from_the_files_of_the_store() {
        let d = dir("wf-scrub");
        let s = Store::open(&d).unwrap();
        // the prompt is long enough to lie on many pages
        let (title, long, kept) = (marker("title"), marker("long"), marker("kept"));
        let (run, _) = said_run(&s, &title, &long.repeat(2000));
        said_run(&s, &kept, &kept);
        assert!(in_files(&d, &title) && in_files(&d, &long));
        assert!(s.wfrun_delete(&run.id, "desktop", &Signer::test()).unwrap());
        assert!(!in_files(&d, &title) && !in_files(&d, &long), "text of the deleted run is still in a file");
        assert_eq!(mark(&s), 0, "a delete owes a rewrite");
        s.scrub(false);
        assert_eq!(mark(&s), SCRUBBED);
        assert!(!in_files(&d, &title) && !in_files(&d, &long));
        assert!(in_files(&d, &kept), "another run stays");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_proposal_that_goes_back_to_wait_loses_the_time_of_its_decision() {
        let d = dir("api-back");
        let s = Store::open(&d).unwrap();
        s.conn.lock().unwrap().execute("INSERT INTO api_requests (id, token_id, token_name, kind, body, state, created_at) VALUES ('req-1', 't', 'n', 'task', '{}', 'pending', ?1)", [now_iso()]).unwrap();
        let decided = || s.api_request("req-1").unwrap().unwrap().decided_at;
        assert!(s.api_request_move("req-1", "pending", "approved", None, None).unwrap());
        assert!(decided().is_some());
        assert!(s.api_request_move("req-1", "approved", "pending", None, None).unwrap());
        assert_eq!(decided(), None);
        assert!(s.api_request_move("req-1", "pending", "rejected", None, None).unwrap());
        assert!(decided().is_some());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_deleted_run_takes_the_words_of_its_proposals_and_a_waiting_one_stays_whole() {
        let d = dir("wf-scrub-proposals");
        let s = Store::open(&d).unwrap();
        let (said, waits) = (marker("said"), marker("waits"));
        let (run, task) = said_run(&s, "t", "p");
        let asked = format!("{AGENT_PREFIX}{}", task.id);
        // the proposal that made the run, one its agent asked and was refused, and one that still waits
        for (id, token, text, state, made) in [("req-made", "t", &said, "approved", Some(&run.id)), ("req-asked", asked.as_str(), &said, "rejected", None), ("req-waits", asked.as_str(), &waits, "pending", None)] {
            s.conn.lock().unwrap().execute("INSERT INTO api_requests (id, token_id, token_name, kind, body, state, result, created_at) VALUES (?1, ?2, 'n', 'run', ?3, ?4, ?5, ?6)", params![id, token, serde_json::json!({ "task": text }).to_string(), state, made, now_iso()]).unwrap();
        }
        assert!(in_files(&d, &said));
        assert!(s.wfrun_delete(&run.id, "desktop", &Signer::test()).unwrap());
        s.scrub(false);
        assert!(!in_files(&d, &said), "words of the deleted run are still in a file");
        let kept = |id: &str| s.api_request(id).unwrap().map(|r| (r.state, r.body.to_string())).unwrap();
        assert_eq!(kept("req-made"), ("approved".to_string(), "{}".to_string()));
        assert_eq!(kept("req-asked"), ("rejected".to_string(), "{}".to_string()));
        assert!(kept("req-waits").1.contains(&waits), "a proposal that waits is not touched");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_pass_keeps_the_newest_decided_proposals_and_empties_those_whose_work_is_gone() {
        let d = dir("tidy-proposals");
        let s = Store::open(&d).unwrap();
        let (oldest, lost) = (marker("oldest"), marker("lost"));
        let (run, task) = said_run(&s, "t", "p");
        let add = |id: &str, token: &str, text: &str, state: &str, made: Option<&str>, at: &str| {
            s.conn.lock().unwrap().execute("INSERT INTO api_requests (id, token_id, token_name, kind, body, state, result, created_at, decided_at) VALUES (?1, ?2, 'n', 'run', ?3, ?4, ?5, ?6, ?6)", params![id, token, serde_json::json!({ "task": text }).to_string(), state, made, at]).unwrap();
        };
        let (old, new) = ("2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z");
        add("waits", "t", "w", "pending", None, old);
        add("being-made", "agent:tk-gone", "m", "approved", None, old);
        add("oldest", "t", &oldest, "rejected", None, "2025-01-01T00:00:00Z");
        add("failed-old", "t", "f", "failed", None, old);
        add("note-old", "t", "n", "approved", Some("nt-0"), old);
        for n in 0..DECIDED_KEPT - 3 {
            add(&format!("r{n}"), "t", "r", "rejected", None, new);
        }
        add("asker-gone", "agent:tk-gone", &lost, "rejected", None, new);
        add("run-gone", "t", &lost, "approved", Some("wr-gone"), old);
        add("task-gone", "t", &lost, "approved", Some("tk-gone"), new);
        add("asker-here", &format!("{AGENT_PREFIX}{}", task.id), "a", "approved", Some(&run.id), old);
        add("note", "t", "n", "approved", Some("nt-1"), new);
        assert_eq!(mark(&s), SCRUBBED);
        // no room to rewrite now: the store stays owed
        s.scrub_with(Some(0), HOURLY_REWRITE_MOST);
        assert_ne!(mark(&s), SCRUBBED, "what went owes the store a rewrite");
        let body = |id: &str| s.api_request(id).unwrap().map(|r| r.body.to_string());
        for id in ["waits", "being-made", "asker-here", "note"] {
            assert!(body(id).is_some_and(|b| b != "{}"), "{id} is left as it was");
        }
        for id in ["asker-gone", "run-gone", "task-gone"] {
            assert_eq!(body(id).as_deref(), Some("{}"), "{id}");
        }
        // 197 newer ones, the asker's that is gone, the made Task and the note make 200: the three older go
        assert_eq!((body("oldest"), body("failed-old"), body("note-old")), (None, None, None));
        assert!(body("r0").is_some());
        assert!(!in_files(&d, &oldest) && !in_files(&d, &lost), "words that went are still in a file");
        s.scrub(false);
        assert_eq!(mark(&s), SCRUBBED, "the next pass rewrites it");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_reader_does_not_hold_a_delete_for_long_and_the_log_is_emptied_once_it_has_gone() {
        let d = dir("wf-scrub-busy");
        let s = Store::open(&d).unwrap();
        let said = marker("said");
        let (run, _) = said_run(&s, &said, &said);
        let reader = Connection::open(db_path(&d)).unwrap();
        reader.execute_batch("BEGIN; SELECT COUNT(*) FROM tasks;").unwrap();
        let asked = std::time::Instant::now();
        assert!(s.wfrun_delete(&run.id, "desktop", &Signer::test()).unwrap(), "the delete is done all the same");
        assert!(asked.elapsed() < std::time::Duration::from_secs(4), "it does not wait for the reader as a statement would");
        assert!(in_files(&d, &said), "the reader holds the log");
        reader.execute_batch("COMMIT").unwrap();
        s.empty_log_if_owed();
        assert!(!in_files(&d, &said), "text of the deleted run is still in a file");
        assert!(!s.log_owed.load(std::sync::atomic::Ordering::Relaxed));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_store_from_an_older_build_is_rewritten_once_when_there_is_room_and_keeps_the_order_of_its_rows() {
        let d = dir("wf-scrub-old");
        // with the row numbers: pages are read by them
        let order = |s: &Store| -> Vec<String> {
            let c = s.conn.lock().unwrap();
            let mut st = c.prepare("SELECT rowid || ':' || title FROM tasks ORDER BY rowid").unwrap();
            st.query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect()
        };
        let add = |s: &Store, title: &str, prompt: &str| s.task_create(&NewTask { title: title.into(), prompt: prompt.into(), cwd: "/".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap();
        let old = marker("old");
        {
            let s = Store::open(&d).unwrap();
            assert_eq!(mark(&s), SCRUBBED, "a new store needs no rewrite");
            // made as an older build made it; the gaps between rows are what a rewrite could number again
            s.conn.lock().unwrap().execute_batch("PRAGMA secure_delete = OFF; PRAGMA application_id = 0;").unwrap();
            for title in ["a", "b", "c", "d", "gone", "e"] {
                add(&s, title, &if title == "gone" { old.repeat(2000) } else { title.to_string() });
            }
            s.conn.lock().unwrap().execute("DELETE FROM tasks WHERE title IN ('a', 'c', 'gone')", []).unwrap();
        }
        let s = Store::open(&d).unwrap();
        assert!(in_files(&d, &old), "the older build left it");
        s.scrub_with(Some(0), u64::MAX);
        assert_eq!(mark(&s), 0, "no room: not now");
        assert!(s.scrub_with(None, 1).is_some(), "too large for this pass, and said");
        assert_eq!(mark(&s), 0);
        let other = Connection::open(db_path(&d)).unwrap();
        other.execute_batch("BEGIN IMMEDIATE").unwrap();
        s.conn.lock().unwrap().busy_timeout(std::time::Duration::from_millis(50)).unwrap();
        s.scrub_with(None, u64::MAX);
        assert_eq!(mark(&s), 0, "a rewrite that cannot be done is tried again");
        assert!(s.log_owed.load(std::sync::atomic::Ordering::Relaxed), "the log is asked for after it too");
        other.execute_batch("COMMIT").unwrap();
        let before = order(&s);
        s.scrub(true);
        assert_eq!((mark(&s), order(&s)), (SCRUBBED, before));
        assert!(!in_files(&d, &old), "old text is still in a file");
        add(&s, "last", "last");
        assert_eq!(order(&s), ["2:b", "4:d", "6:e", "7:last"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_store_is_not_rewritten_while_something_runs_or_waits_to_start() {
        let d = dir("wf-scrub-live");
        let s = Store::open(&d).unwrap();
        let (run, task) = said_run(&s, "t", "p");
        let sql = |q: &str| s.conn.lock().unwrap().execute_batch(q).unwrap();
        // a run that goes on: its next step starts by itself
        sql(&format!("UPDATE wf_runs SET state = 'running' WHERE id = '{id}'; INSERT INTO wf_run_stages (run_id, stage, ord, name, state) VALUES ('{id}', 's1', 0, 'n', 'running'); INSERT INTO wf_run_steps (run_id, stage, step, ord, role, state) VALUES ('{id}', 's1', 'a', 0, 'dev', 'pending'); PRAGMA application_id = 0;", id = run.id));
        s.scrub(true);
        assert_eq!(mark(&s), 0, "a run between two steps");
        // from here it waits for a person, at a gate
        sql(&format!("INSERT INTO gates (id, task_id, kind, state, created_at, run_id, run_stage) VALUES ('gt-1', '{}', 'stage', 'pending', 'x', '{}', 's1')", task.id, run.id));
        let by_hand = ("UPDATE gates SET state = 'approved'; UPDATE wf_run_stages SET manual = 1".to_string(), "UPDATE wf_run_stages SET manual = 0; UPDATE gates SET state = 'pending'");
        let cases = [
            ("UPDATE wf_run_steps SET state = 'running'".to_string(), "UPDATE wf_run_steps SET state = 'pending'"),
            ("UPDATE gates SET state = 'approved'".into(), "UPDATE gates SET state = 'pending'"),
            ("INSERT INTO check_runs (id, repo, folder, name, command, approval, by, state, asked_at) VALUES ('ck-1', '/r', '/r', 'test', 'true', 'h', 'desktop', 'waiting', 'x')".into(), "DELETE FROM check_runs"),
            ("INSERT INTO run_requests (id, task_id, settings, asked_at) VALUES ('rq-1', 'tk-1', '{}', 'x')".into(), "DELETE FROM run_requests"),
        ];
        for (busy, idle) in cases {
            sql(&busy);
            s.scrub(true);
            assert_eq!(mark(&s), 0, "{busy}");
            sql(idle);
        }
        sql(&format!("INSERT INTO plans (id, task_id, state, created_at) VALUES ('pl-1', '{}', 'running', 'x')", task.id));
        s.scrub(true);
        assert_eq!(mark(&s), 0, "a Plan between two steps");
        sql("UPDATE tasks SET plan_id = 'pl-1'; UPDATE gates SET state = 'pending'");
        s.scrub(true);
        assert_eq!(mark(&s), SCRUBBED, "a Plan at a gate");
        sql("UPDATE plans SET state = 'done'; PRAGMA application_id = 0;");
        let execution = s.execution_create(&task.id, "s-1", None).unwrap();
        s.scrub(true);
        assert_eq!(mark(&s), 0, "an Execution that starts");
        sql(&format!("UPDATE executions SET observed = 'exited' WHERE id = '{}'", execution.id));
        s.scrub(true);
        assert_eq!(mark(&s), SCRUBBED, "a run that waits at a gate keeps nothing away");
        sql(&format!("{}; PRAGMA application_id = 0;", by_hand.0));
        s.scrub(true);
        assert_eq!(mark(&s), SCRUBBED, "nor does a stage done by hand");
        sql(by_hand.1);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Not a check: what a rewrite costs on a made-up store about the size a heavy user has (200 MB of made-up text, a quarter of
    /// it deleted). Run by name with `--ignored --nocapture`; it needs about 700 MB of free disk.
    #[test]
    #[ignore = "a measurement, run by name"]
    fn measure_the_rewrite_of_a_large_made_up_store() {
        let d = dir("wf-scrub-measure");
        let s = Store::open(&d).unwrap();
        let text = "a made-up line of a report, no more than that.\n".repeat(360);
        s.conn.lock().unwrap().execute_batch("PRAGMA secure_delete = OFF; PRAGMA application_id = 0; BEGIN;").unwrap();
        for i in 0..12_000 {
            s.conn.lock().unwrap().execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES (?1, 'made up', ?2, '/', 'active', 'succeeded', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')", params![format!("tk-{i}"), text]).unwrap();
        }
        s.conn.lock().unwrap().execute_batch("DELETE FROM tasks WHERE rowid % 4 = 0; COMMIT; PRAGMA secure_delete = ON; PRAGMA wal_checkpoint(TRUNCATE);").unwrap();
        let size = std::fs::metadata(db_path(&d)).unwrap().len();
        let asked = std::time::Instant::now();
        // past the ceilings: what a rewrite costs is what is asked here
        s.scrub_with(None, u64::MAX);
        let took = asked.elapsed();
        let after = std::fs::metadata(db_path(&d)).unwrap().len();
        assert_eq!(mark(&s), SCRUBBED);
        eprintln!("rewrite: {} MB to {} MB in {took:?}", size / 1_000_000, after / 1_000_000);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_prune_keeps_the_newest_ended_runs_and_never_a_running_one() {
        let d = dir("wf-prune");
        let s = Store::open(&d).unwrap();
        let made: Vec<WorkflowRun> = (0..5).map(|i| run_with_children(&s, &format!("r{i}"), false).0).collect();
        // r0, r1, r2 and r4 end; r3 is still running (the newest but one)
        for r in [0, 1, 2, 4] {
            s.wfrun_move(&made[r].id, &[RunState::Running], RunState::Done).unwrap();
        }
        assert_eq!(s.wfruns_prune(10).unwrap(), 0, "under the limit nothing goes");
        assert_eq!(s.wfruns_prune(2).unwrap(), 2, "the two oldest of the four ended runs");
        let left: Vec<String> = s.wfruns_list(None, None, 10).unwrap().into_iter().map(|r| r.name).collect();
        assert_eq!(left, ["r4", "r3", "r2"], "newest first: the two newest ended and the running one");
        assert_eq!(s.wfruns_prune(2).unwrap(), 0, "and again nothing");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_gate_that_ends_a_stage_is_made_once_and_belongs_to_the_run() {
        let d = dir("wf-stage-gate");
        let s = Store::open(&d).unwrap();
        let root = s.task_create(&NewTask { title: "root".into(), prompt: "p".into(), cwd: "/".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap();
        let (g, made) = s.gate_ensure_stage(&root.id, "wr-1", "s1", "Review", None).unwrap();
        assert!(made && g.kind == GateKind::Stage && g.state == GateState::Pending);
        assert_eq!((g.task_id.as_str(), g.run.as_deref(), g.stage.as_deref(), g.label.as_deref()), (root.id.as_str(), Some("wr-1"), Some("s1"), Some("Review")));
        let (again, made) = s.gate_ensure_stage(&root.id, "wr-1", "s1", "Review", None).unwrap();
        assert!(!made && again.id == g.id, "asking again finds the gate");
        let (other, made) = s.gate_ensure_stage(&root.id, "wr-1", "s2", "Ship?", None).unwrap();
        assert!(made && other.id != g.id);
        assert_eq!(s.gates_list(Some(&root.id), None, 10).unwrap().len(), 2);
        // decided once, like any gate
        assert!(s.gate_decide(&g.id, GateState::Approved, "desktop", &Signer::test()).unwrap() && !s.gate_decide(&g.id, GateState::Rejected, "desktop", &Signer::test()).unwrap());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC10: a text that is stored stays in the language it was made in.
    #[test]
    fn a_push_gates_stored_error_stays_in_the_language_it_was_made_in() {
        use crate::lang::as_if;
        let d = std::env::temp_dir().join(format!("iks-lang-gate-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let s = Store::open(&d).unwrap();
        let root = s.task_create(&new_task("root"), &Decider::desktop()).unwrap();
        let p = PushGate { branch: "fix/a".into(), head: "abc".into(), pushing: true, ..Default::default() };
        let stored = |run: &str| s.gate_stage_get(run, "s1").unwrap().unwrap().push.unwrap().error.unwrap();
        for (run, lang) in [("wr-1", "vi"), ("wr-2", "en")] {
            s.gate_ensure_stage(&root.id, run, "s1", "Push", Some(&p)).unwrap();
            assert_eq!(as_if(lang, || s.gates_push_interrupted()).unwrap(), 1);
        }
        assert_eq!(as_if("en", || stored("wr-1")), "Host đã dừng giữa lúc push; thử lại");
        assert_eq!(as_if("vi", || stored("wr-2")), "The host stopped during the push; retry");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC243 (IKE-389): the largest run there can be, with the longest ids and names and the longest notes the host writes itself (300 bytes,
    /// here all quotes, which the wire doubles), is one frame with every Task of its fix loops. The note a person gives a manual stage is
    /// longer and is IKE-393.
    #[test]
    fn the_largest_run_with_the_tasks_of_its_fix_loops_is_one_frame() {
        use crate::host_proto::frame::{encode, MAX_FRAME};
        use crate::host_proto::{Frame, Response, WfRunOk};
        let d = dir("loop-frame");
        let s = Store::open(&d).unwrap();
        let root = s.task_create(&new_task("root"), &Decider::desktop()).unwrap();
        let long = |tag: &str, n: usize| format!("{tag}{n:02}{}", "x".repeat(61));
        let stages: Vec<RunStageSeed> = (0..30).map(|i| RunStageSeed { id: long("s", i), name: "\u{1d538}".repeat(120), manual: false, steps: (0..20).map(|j| (long("p", j), long("r", j))).collect() }).collect();
        let run = s.wfrun_create(&NewRun { workflow_id: &long("w", 0), name: &"\u{1d538}".repeat(120), snapshot: "{}", task_id: &root.id, ticket: &"t".repeat(200), decided_by: "desktop", origin: None, settings: "", stages: &stages }, &Signer::test()).unwrap();
        let note = "\"".repeat(300);
        {
            let c = s.conn.lock().unwrap();
            let tx = c.unchecked_transaction().unwrap();
            let mut n = 0;
            for st in &stages {
                // 5 fix rounds: the steps ran in rounds 0 to 5, a fixer after each of the first five
                for round in 0..=5u32 {
                    for step in st.steps.iter().map(|p| p.0.as_str()).chain((round < 5).then_some(".fix")) {
                        n += 1;
                        tx.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at, run_id, run_stage, run_step, run_round) VALUES (?1, 't', 'p', '/', 'active', 'succeeded', 'x', 'x', ?2, ?3, ?4, ?5)", params![format!("tk-{n:012}"), run.id, st.id, step, round]).unwrap();
                    }
                }
            }
            tx.execute("UPDATE wf_run_stages SET state = 'succeeded', round = 5, note = ?1", [&note]).unwrap();
            tx.execute("UPDATE wf_run_steps SET state = 'succeeded', note = ?1", [&note]).unwrap();
            tx.commit().unwrap();
        }
        let link = format!("https://host/{}", "a".repeat(287));
        s.wfrun_trace_set(&run.id, &RunTrace { branch: Some(link.clone()), commit: Some(link.clone()), mr: Some(link.clone()), live_test: Some("pass".into()), report: Some(link) }).unwrap();
        let mut full = s.wfrun_get(&run.id).unwrap().unwrap();
        assert_eq!(full.stages.iter().map(|st| (st.steps.len(), st.loop_tasks.len())).collect::<Vec<_>>(), vec![(20, 105); 30]);
        let bytes = |run: WorkflowRun| encode(&Frame::Res(Response::ok(u64::MAX, &WfRunOk { run }))).map(|f| f.len() - 4);
        let with = bytes(full.clone());
        full.stages.iter_mut().for_each(|st| st.loop_tasks.clear());
        println!("AC243: {with:?} bytes with loopTasks, {:?} without, MAX_FRAME {MAX_FRAME}", bytes(full));
        assert!(matches!(with, Ok(n) if n <= MAX_FRAME), "{with:?}");
        let _ = std::fs::remove_dir_all(&d);
    }
}
