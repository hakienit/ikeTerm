import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";

/** What the fake Rust side returns. Tests override fields before `page.goto`. */
export type Fake = {
  /** The one recent repo, default `/r/app`. The capture script sets a real-looking name. */
  repo?: string;
  presets?: { name: string; command: string[] }[];
  maxBusyAgents?: number;
  worktreePostCreate?: string;
  compareCommand?: string;
  /** The agent library by repo path (or "global"): what `library_list` answers. */
  library?: Record<string, { items: any[]; orchestration: { signals: string[] } | null }>;
  /** The saved gate rules, as the JSON text `gates_load` answers. */
  gateRules?: string | null;
  /**
   * V4-5 (13.6): the workflows each host holds, by host id (`local` for this machine). A host that is absent takes no workflow from the editor
   * (`host_too_old`). `stageChecks`: it lists `workflow.checks` too; `conditions`: it takes a stage condition (V5-6, 16.4);
   * `retries`: it takes a retry policy (V5-7, 17.8).
   * `graph`: its copy is a graph, as it is once a put had a condition or a policy. `refuse` / `fail` / `lose` / `delay` act on the next look or put.
   */
  hostCopies?: Record<string, Record<string, any>>;
  /** What `workflow_nodes` answers: how many nodes the graph of the workflow would have. The count itself is the Rust test's. */
  workflowNodes?: number;
  /** ikeTerm's saved framework, as the JSON text `framework_load` answers. Absent: the first run, from the shipped set. */
  framework?: string | null;
  /** What `skill_body` answers, by `scope:name`; a skill not listed is gone. */
  skillBodies?: Record<string, string>;
  /** What `assign_load` returns: the JSON text of the given tickets. */
  assign?: string | null;
  /** The saved jobs of ikeTerm's own workflows, as the JSON text `jobs_load` answers. */
  jobs?: string | null;
  /** The remote hosts `remote_hosts` lists; `remote_host_save` and `remote_host_delete` change them. */
  hosts?: { id: string; name: string; destination: string; port?: number; identity?: string; hostPath?: string }[];
  /** What `remote_host_probe` answers, by destination; a host not named here connects. */
  probes?: Record<string, Record<string, unknown>>;
  /** What each remote host holds, by host id (the `hostId` the page sends): its workflows, runs and pending gates. */
  remote?: Record<
    string,
    {
      workflows: any[];
      runs: any[];
      gates: any[];
      tasks?: any[];
      nodes?: Record<string, unknown>;
      texts?: Record<string, Record<string, unknown>>;
      compare?: Record<string, unknown>;
    }
  >;
  /** The Tasks of this machine's host (`task_list`); a remote host's are in `remote[id].tasks`. `task_get` answers with `executions[taskId]`. */
  hostTasks?: any[];
  review?: any;
  reviewMade?: { url: string; branch: string };
  reviewFail?: "read" | "create" | null;
  /** The Plans each host holds, by host id (`local` for this machine); `plan_decide` and `plan_cancel` change their state. */
  plans?: Record<string, any[]>;
  /** Why `execution_run` refuses. */
  runError?: string;
  /** V1-5: why `wfrun_start` refuses (a plain string, as the host's start commands reject). */
  wfrunError?: string;
  /** V1-5: with `runError`, `execution_run` does its work (the lần chạy starts) and then rejects: the answer was lost on the way. */
  runLost?: boolean;
  /** V1-5: with `wfrunError`, `wfrun_start` does its work (the run is made and linked) and then rejects: the answer was lost on the way. */
  wfrunLost?: boolean;
  /** V1-5: why `host_status` refuses (a plain string); the board's own reads are not touched. */
  hostStatusError?: string;
  /** V1-5: `workflow_list` answers this many milliseconds late. */
  wfListDelayMs?: number;
  /** V1-5: why `workflow_list` refuses (a plain string). */
  wfListError?: string;
  /** V1-5: why `task_cancel` refuses. */
  cancelError?: string;
  /** V1-5: why `worktree_add` refuses. */
  worktreeError?: string;
  /** V1-5: the host lists the cap `wfrun.item`: `host_status` answers `itemStart` with it (absent: false). */
  hostItemStart?: boolean;
  /**
   * V1-8 (docs/v1-8-column-rules-spec.md 12.4): the host lists the cap `column_rules`. `host_status` answers `columnRules` with it: `null` while `hostDown`,
   * else this value (absent: false, so every spec that drives the tracker timer on an up mock host keeps the old timer).
   */
  columnRules?: boolean;
  /**
   * V1-8: the column rules the host holds (the `ColumnRule` shape of `src/lib/columnRules.ts`; `id`, `state`, `approvalHash` may be left out). Absent: none
   * (`host_column_rule_list` answers `null` only on a host without the cap, 12.4). A rule seeded `state: "armed"` is approved at its body as it is; a body
   * changed afterwards in place (a test's `page.evaluate` on `__fake.state.rules[i]`, a `column_rule.save`) makes it `void` (`void: "rule"`). `approvalHash` is
   * recomputed from the body at every answer, so an approval that carries an older hash is refused `invalid_args`. A seeded `void` (`"fence"`, or `"rule"`
   * with `state: "armed"`) is kept until the next approval lifts it. `setFake` replaces the whole array: it forgets what was approved.
   */
  rules?: any[];
  /**
   * V2-6 (docs/v2-agent-definitions-spec.md 22.5): the agent definitions this machine's host holds, as `AgentDefsOk` (`agents`, `fields`, `unreadable`).
   * Absent: a host without the cap `agent_defs`, so `host_agent_def_list`, `_save` and `_move` throw `{ code: "host_too_old" }` and the Roles screen stays
   * the old one. A fixture may hold what the host leaves out (empty lists, `null` values, `unreadable: []`); every answer drops it. `fields` absent: the host's 15
   * paths (the first 9 bound). `state: "configured"` in a fixture is a stored draft: the answer computes `configured` as the host does (a Role in `hostRoles`
   * with an instruction, a runtime, a run mode, a permission mode and a time or a cost), so a fixture that must read Đã cấu hình needs those. A state word of
   * the five is passed through when it is stored `available`, `paused` or `terminated`; any other word is passed through as it is (the screen's unknown-word case).
   * The mock is not the host's checker: it does not judge a tool word (`claude::check_request`), use `agentDefsFail` for such a refusal; `limitsHash` is a fake
   * 64-hex digest of the limits, not SHA-256.
   */
  agentDefs?: { agents: any[]; fields?: { name: string; bound: boolean }[]; unreadable?: { role: string; version: number }[] };
  /** V2-6: `host_agent_def_list` throws this every time (e.g. `forbidden`, `no_host`, `internal`), even with `agentDefs` absent. */
  agentDefsError?: { code: string; message: string };
  /** V2-6: `host_agent_def_list` answers this many milliseconds late, so the loading line can be seen. */
  agentDefsDelayMs?: number;
  /** V2-6 (addition to 22.5): `host_agent_def_save`, `_move` and `role_save` answer this many milliseconds late (a write in flight). */
  agentDefsWriteDelayMs?: number;
  /** V2-6: by command (`host_agent_def_list`, `_save`, `_move`): the next call throws this once. */
  agentDefsFail?: Record<string, { code: string; message: string }>;
  /** V2-6: as `agentDefsFail`, but every call of the command throws it. */
  agentDefsFailAlways?: Record<string, { code: string; message: string }>;
  /** V2-6: Roles that have a run going: a move of their record to `terminated` is refused "hãy dừng lần chạy trước". */
  agentDefsBusy?: string[];
  /** V2-6: the Roles this machine's host holds, as `role_list` answers them. Absent: an old host (`role_list` and `role_save` throw its text). `role_save` and `framework_import` fill it. */
  hostRoles?: any[];
  /** V2-6: by command (`role_list`, `role_save`): the next call throws this plain string once (the host's `role_*` errors have no code). */
  roleFail?: Record<string, string>;
  /** V2-6: as `roleFail`, but every call throws it. */
  roleFailAlways?: Record<string, string>;
  /** V2-6 (AC213): `host_monitor_rule_approve` throws this (the host's stale text) when set; the call is still recorded. */
  monitorApproveRefusal?: string;
  /**
   * V2-7 (24.4): the Đội, departments and workflow uses this machine's host holds, as the host stores them: a team `{ id: "tm-" + 12 hex, version, name, description?, lead,
   * members, repos?, department?, createdAt?, updatedAt? }`, a department the same without `members` and `department`, a use `{ id: "wu-" + 12 hex, version, department, team?,
   * workflow?, folders: string[], repoId?, fileName? }`. Lists answer them host-shaped (members and repos sorted and de-duplicated, `states` computed from `agentDefs`, folders
   * answered `{ path, repoId }` with a 32-hex repo id, `workflowGone` computed from `wfWorkflows`). Absent: the host has none of them, and that kind's three commands throw
   * `{ code: "host_too_old" }` (the default). Saves and deletes change these arrays, version raised.
   */
  teams?: any[];
  departments?: any[];
  uses?: any[];
  /** V2-7: rows a list does not read, by kind: `{ teams?: {id, version}[], departments?: ..., uses?: ... }`; the list answers them in `unreadable` (omitted when empty). A use id here also reads as `unreadable` in a Việc's `assigneeTarget`. */
  orgUnreadable?: { teams?: any[]; departments?: any[]; uses?: any[] };
  /** V2-7: by command (`host_team_list`, `host_department_save`, ...; `"*"` is every org command): the next call throws this once. `forbidden` is one of the codes. */
  orgError?: Record<string, { code: string; message: string }>;
  /** V2-7: as `orgError`, but every call throws it. */
  orgErrorAlways?: Record<string, { code: string; message: string }>;
  /** V2-7: a list answers this many milliseconds late. */
  orgDelayMs?: number;
  /** V2-7: a save or a delete answers this many milliseconds late. */
  orgWriteDelayMs?: number;
  /** V2-7: folders the host does not take as folders of a git repo on this machine (a use save with one is refused "thư mục ... không dùng được"). */
  notRepoFolders?: string[];
  /** V2-7: path to 32-hex repo id, for the folders of a use and the repo of a Việc; absent paths get a fixed hash of the path. */
  repoIds?: Record<string, string>;
  /** V1-8: the next successful `framework_save` changes the prompt of the rule of this status (the rule's hash changes while the page saves), then waits for the page to read the rules again. */
  frameworkSaveTouchesRule?: { status: string; prompt: string };
  /** V1-8: `host_column_rule_list` throws this every time until the test clears it (a dev build reads twice, so a once-only failure would not hold). */
  ruleListFail?: { code: string; message: string } | null;
  /** V1-8: an armed rule answers `state: "stopped"` (the host is stopped, V1-7). */
  rulesStopped?: boolean;
  /** V1-8: by command name (`host_column_rule_save`, `_approve`, `_disable`, `_delete`): the next call throws this, once (the list: `ruleListFail`). */
  ruleFail?: Record<string, { code: string; message: string }>;
  /** V1-8: what `repo_main_worktree` answers by path (`null`: outside a repo); a path not named here is its own main worktree. */
  mainWorktrees?: Record<string, string | null>;
  /** V1-8: each body a column-rule write sent, in order, with the command's name (also in `calls`, with the file saves between them). */
  columnRuleSent?: { cmd: string; body: any }[];
  executions?: Record<string, any[]>;
  /** What `host_connect` answers by host id; a host not named here connects. */
  hostConn?: Record<string, Record<string, unknown>>;
  /** What `claude_accounts` lists. */
  accounts?: { id: string; source: string; configDir: string; email: string | null; active: boolean }[];
  /** What `repo_scripts` guesses for any repo. */
  repoScripts?: { install: string | null; test: string | null };
  /** The folder the open dialog returns when the page asks for a folder other than a repo. */
  pickFolder?: string | null; // `null`: the owner cancels the dialog
  /** `worktree_list` of one repo; a repo it does not name answers `worktrees`. */
  worktreesOf?: Record<string, unknown[]>;
  /** The sidebar's repos (`recent_repos`); absent: `repo` alone. */
  recent?: string[];
  /** V3-2b: overrides `host_status.itemAssignee`, which else follows `viec.typedOff`. `true` with `typedOff` is the host that refuses only at the write. */
  itemAssignee?: boolean | null;
  /** V3-2b: `repo_id_of_folder` of these paths does not answer until `releaseFolders`. */
  heldFolders?: string[];
  /** V3-2: the host lists the cap `agent_activity` (absent: false). V3-3: what `host_agent_activity` answers; `true` is the cap with no entries. */
  agentActivity?: boolean | { agents: any[] };
  /** V3-3: `host_agent_activity` throws this, on a host with the cap. A slow or unanswered call is `hostFault`'s. */
  agentActivityError?: { code: string; message: string };
  /** worktree path -> diff size, the shape of `worktree_diffstat`. */
  diffstat?: Record<string, { files: number; added: number; removed: number }>;
  /** worktree path -> result of the compare command. */
  checks?: Record<string, { ok: boolean; timedOut: boolean; tail: string }>;
  worktrees?: { path: string; branch: string | null; isMain: boolean }[];
  /** pty pid -> session info, the shape of `agent_status`. */
  agents?: Record<number, { status: string; waitingFor?: string; sessionId: string | null; name: string | null; lastActivity?: number }>;
  worktreeStatus?: Record<string, { changed: number | null; ahead: number | null; behind: number | null; refused?: string; late?: true; noFetch?: string }>;
  /** What `git_commit` answers, `abc1234` when absent; `""`: committed, and the hash could not be read. */
  commitHash?: string;
  /** `git_refresh` answers `false`: one is already running for the folder, so none starts. */
  refreshRunning?: boolean;
  /** Files that go through a filter of git, by path, with the sentence: no diff that reads the file (all but the staged one) and no blame. */
  filtered?: Record<string, string>;
  /** What a git command rejects with, by `"<command> <path or repo>"` (IKE-399); delete the entry and the next call answers. */
  gitRejects?: Record<string, string>;
  /** `worktree_check` says the worktree holds a submodule. */
  submodules?: boolean;
  usage?: Record<string, unknown>[];
  askAnswer?: string;
  dirty?: boolean;
  snippets?: { name: string; text: string }[];
  /** JSON the app saved in the previous run. */
  session?: string | null;
  /** pty pid -> folder and foreground command of a Shell tab, the shape of `shell_info`. */
  shellInfo?: Record<number, { cwd: string | null; command: string | null }>;
  /** pty pid -> CPU and memory of its process tree, the shape of `tab_usage`. */
  tabUsage?: Record<number, { cpu: number; rssKb: number }>;
  /** worktree path -> bytes on disk, the shape of `worktree_disk`. */
  worktreeDisk?: Record<string, number>;
  /** What `past_sessions_in` lists for any folder, before open sessions are left out. */
  pastSessions?: { sessionId: string; title: string; modified: number }[];
  /** Makes `save_session` fail with this message. */
  saveSessionFails?: string | null;
  /** Makes `git_switch` refuse with this message while there are changes. */
  switchBlocked?: string | null;
  /** What `preview_read` returns for any `.md` file, in place of the sample. */
  previewMd?: string;
  /** What `preview_read` returns for any `.ts` file, in place of the sample. */
  previewCode?: string;
  /** ikePreview's sample log text, its modified time (a change makes the panel read it again), and whether it was cut at 2 MB. */
  previewLog?: string;
  previewModified?: number;
  previewTruncated?: boolean;
  /** Makes the background `git_fetch` fail with this message. */
  fetchError?: string | null;
  /** Makes `git_remote_branches` fail with this message. */
  remoteBranchesError?: string | null;
  /** What `git_remote_branches` answers; empty by default, so the dialog offers local branches. */
  remoteBranches?: string[];
  /** What `git_branches` answers. */
  branches?: { current: string | null; local: string[]; merging: boolean; rebasing?: boolean; upstream?: string; ahead?: number; behind?: number };
  /** Makes `git_merge` stop on a conflict, as git does. */
  mergeConflict?: boolean;
  /** Makes `git_push` fail with this message. */
  pushError?: string;
  /** What `session_search` finds, by session id. */
  sessionHits?: { sessionId: string; snippet: string }[];
  changes?: { path: string; status: string; staged?: boolean; unstaged?: boolean }[];
  diffs?: Record<string, string>;
  /** What `worktree_files` lists. Defaults to the changed files and those in `sources`. */
  files?: string[];
  /** File text that `file_read` returns, by path. */
  sources?: Record<string, string>;
  /** The release `plugin:updater|check` finds. Null means the app is current. */
  update?: { version: string; body?: string } | null;
  /** Makes `plugin:updater|check` reject, as when offline. */
  updateCheckFails?: boolean;
  /** Makes `plugin:updater|download_and_install` reject, as when the connection drops. */
  updateDownloadFails?: boolean;
  /** Makes `framework_save` reject with this message. */
  frameworkSaveFails?: string | null;
  /** What `framework_import_read` answers: the text of the file picked to import. */
  importText?: string;
  /** Makes `framework_save` take this long (ms), to show saves that overlap. */
  frameworkSaveDelay?: number;
  /** What `claude_version` answers. Default is a release the app was checked against. */
  claudeVersion?: { version: string; tested: boolean } | null;
  /** Settings: what quitting does while terminals run. */
  quitAction?: "ask" | "keep" | "stop";
  /** The registration at login (Settings). `hostAutostartError` makes the system refuse turning it on. */
  hostAutostart?: boolean;
  hostAutostartError?: string;
  /** The host has no Tasks (an older host): `task_create` answers with this reason. */
  taskCreateError?: string;
  /** The terminals the ikeTerm host holds when the page starts. */
  hostSessions?: { session: string; pid: number | null; desired: string; observed: string; argv: string[]; cwd: string | null }[];
  /** What `pty_attach` says of the replay. */
  hostTruncated?: boolean;
  /** IKE-419: how many of the next `pty_seen` calls are refused. */
  seenRefusals?: number;
  /** IKE-343: the Settings switch "Hiện ảnh trong terminal" (`load_config` answers `true` when absent). */
  terminalImages?: boolean;
  /** IKE-343: `load_config` does not answer until `releaseConfig(page)` is called (the app starts before its config is known). */
  holdConfig?: boolean;
  /** IKE-343: `save_clipboard_image` refuses with this text (as the Rust side does for an unknown type or a write error). Absent: it saves. */
  imageSaveError?: string;
  /** IKE-343: what `save_picture` answers: `true` (saved, the default), `false` (the owner cancelled the dialog) or an error text it throws. */
  savePicture?: boolean | string;
  /** The host holds workflows (Phase 4): `host_status` says so, and the `workflow_list` / `wfrun_*` / `gate_list` commands answer from the three below. */
  hostWorkflows?: boolean;
  /** What `workflow_list` returns; `framework_import` fills it from what it is given. */
  wfWorkflows?: { id: string; name: string; description: string; stages: number; steps: number; builtin: boolean }[];
  /**
   * V2-8 (docs/v2-agent-definitions-spec.md 26.4): the whole workflows `workflow_get { id }` answers, by id (`stages[].steps[].role` and an optional `stages[].fixLoop.fixer`,
   * both Role ids). An id with no entry here but in `wfWorkflows` answers `{ id, name, description, stages: [] }` built from the summary (no Role line, no error); any
   * other id throws the plain string `no workflow <id>`.
   */
  wfFull?: Record<string, any>;
  /** V2-8: `workflow_get` throws this plain string every time for the id, until the test clears it. */
  wfGetError?: Record<string, string>;
  /** V2-8: `workflow_get` answers this many milliseconds late. */
  wfGetDelayMs?: number;
  /**
   * V2-8: `eval_stats` by window and grouping: `evalsByDays[7|30|90][by]` is the group list of that window (`EvalGroup[]`, host-shaped: totals and counts keyed by Role id for `by: "role"`).
   * A window or a grouping not named here answers today's `evals[by]`. `evals: null` still answers `null` (no cap `eval.stats`).
   */
  evalsByDays?: Record<number, Record<string, any[]> & { oldest?: string | null }>;
  /**
   * V2-8 (Q2): `eval_stats` waits this many milliseconds, one entry for each call in the order the calls are made (an entry is used once; an answer is built when the call is made, so it is
   * the answer of that moment even when it arrives late). `[1500]`: the first call is answered 1.5 s late, the next ones at once, so an older answer can arrive after a newer one.
   */
  evalsDelays?: number[];
  /** V2-8: `eval_stats` throws this plain string (the host's errors are plain strings, not `{ code }`) every time until the test clears it (a dev build reads twice). */
  evalsError?: string | null;
  /** V2-8: the host has the column-rule cap but holds no rules: `host_column_rule_list` answers `null` while `host_status` still lists the cap. */
  ruleListNull?: boolean;
  /** V2-8: `host_column_rule_list` answers this many milliseconds late (the rule read of the leave question is then "in flight"). */
  ruleListDelayMs?: number;
  /** The runs the host holds, with their stages (`wfrun_list` leaves the stages out, like the host). */
  wfRuns?: any[];
  /** The graph of a run (V5-3, `wfrun.nodes`), by run id. None for a run: a host that cannot draw one. */
  wfNodes?: Record<string, unknown>;
  /** What `host_wfrun_compare` answers with, by the run asked `with` (15.1); unset: the host has no `wfrun.compare`. */
  wfCompare?: Record<string, unknown>;
  /** What `gate_list` returns. */
  /** What `host_wfrun_node_text` answers with, by run id and node id (14.2). `whole` is the prompt it gives when asked for all of it. */
  wfTexts?: Record<string, Record<string, unknown>>;
  wfGates?: any[];
  /** Makes `gate_list` fail with this message (the host cannot be read), until it is cleared. */
  gateListError?: string;
  /** Makes `gate_decide` refuse with this message (a push gate that changed: `InvalidArgs`). The call is still recorded. */
  gateDecideError?: string;
  /** The host opens the local HTTP API (Phase 7): its tokens and the requests made through it. Absent: the host has no cap `api`. */
  api?: { tokens: any[]; requests: any[]; port?: number | null; approveError?: string };
  /** The phone page (Phase 7, D1) as the host reports it. Absent: the host has no cap `phone.web`. A code is used by a phone at the second `phone_web_status` after `phone_web_pair`. */
  /** The fence of the runs (IKE-202) as `sandbox_get` tells it; absent: fenced, the default list; null: a host without the cap `sandbox`. */
  sandbox?: {
    off?: boolean;
    domains?: string[];
    missing?: string | null;
    onlyFenced?: boolean | null;
    allowUnfenced?: boolean;
    envExtra?: string[] | null;
    /** IKE-274: folders a fenced run may read, beside the built-in list. null: a host before IKE-274, which has none of the four fields. */
    readExtra?: string[] | null;
    readBuiltin?: string[];
    readDropped?: string[];
    widenedBy?: string[];
  } | null;
  /** The host's event log (IKE-197), any order; absent: empty; null: a host without the cap `events.page`. */
  notes?: any[] | null;
  loads?: Record<string, { headless: number; dirs?: string[] }>;
  timeline?: { seq: number; ts: string; day: string; session?: string | null; type: string; data: any }[] | null;
  /** Where this Desktop stands with the host (IKE-203); absent: accepted, the only key. */
  desktop?: {
    state: string;
    message?: string | null;
    keys: { publicKey: string; label: string; accepted: boolean; addedAt: string }[];
    me?: string | null;
    /** IKE-277 (H5): the host enforces roles. Absent: a Desktop from before H5 sends no such field. */
    roles?: boolean;
    /** The pid of this machine's host; the files to remove to recover (`failed`: desktops.json and desktop-keys/local.key; `nokey`, `waiting`: desktops.json). */
    hostPid?: number | null;
    resetFiles?: string[];
  };
  /**
   * V1-7 (docs/v1-7-kill-switch-spec.md 12.8): the kill switch of each host, by host id ("local" is this machine), as `automatic_get` answers it.
   * A host not named, or null: a host before the switch (`automatic_get` answers null, so no banner and no button: every other spec stays as it was).
   * `{ error }`: the host cannot be asked (`automatic_get` rejects with that text). Missing fields read as running, nothing ended, not sweeping, fenced.
   * `automatic_stop` and `automatic_rearm` change this entry (stop: since 2026-12-14T10:00:00Z, channel desktop), as the host does.
   */
  automatic?: Record<
    string,
    | { stopped: boolean; since?: string; channel?: string; ended?: number; failed?: number; sweeping?: boolean; fenced?: boolean; pausedLinked?: number }
    | { error: string }
    | null
  >;
  /** V1-7: why `automatic_stop` refuses (a plain string, as the host's commands reject). The call is still recorded. */
  automaticStopError?: string;
  /** V1-7: why `automatic_rearm` refuses (the audit key's refusal, for one). The call is still recorded. */
  automaticRearmError?: string;
  /** V1-7: makes `desktop_status` reject with this text (the Desktop cannot be told who it is to the host). */
  desktopStatusError?: string;
  /** V1-7: `automatic_stop` answers this many milliseconds late, by host id; each answer is logged in `state.automaticAnswered` (host ids, in order). */
  automaticStopDelayMs?: Record<string, number>;
  /** V1-7: fields the answer of `automatic_stop` takes beside "stopped" (`sweeping: true` with `ended`, for one). */
  automaticStopPatch?: { ended?: number; failed?: number; sweeping?: boolean; channel?: string };
  /** IKE-277 (H5, 8.6): `pty_spawn` is refused as a Desktop the host has not accepted is, with the text Rust gives (Vietnamese). */
  spawnRefused?: boolean;
  /** What `tailscale_status` reads (D3); absent: not installed. */
  tailscale?: { installed: boolean; running: boolean | null; name: string | null; serves: boolean | null; funnelTo: number | null };
  /** A host whose build predates webhooks (IKE-200): it drops `webhook` on save. */
  hostNoWebhook?: boolean;
  phoneWeb?: {
    enabled?: boolean;
    lan?: boolean;
    tsName?: string | null;
    pairingCode?: string | null;
    devices?: any[];
    polls?: number;
    error?: string | null;
    /** D2: absent, an older host that has no PIN. */
    approvals?: boolean;
    pinSet?: boolean;
    pinLocked?: boolean;
    lanApprove?: boolean;
  };
  /** The phone bot (Phase 7, C1) as the host reports it. Absent: the host has no cap `phone`. A pairing is typed to the bot at the second `phone_status` after `phone_pair`. */
  phone?: {
    paired?: boolean;
    userId?: string | null;
    enabled?: boolean;
    running?: boolean;
    pairingCode?: string | null;
    error?: string | null;
    polls?: number;
    /** The host hears voice messages (C3); absent: true. */
    voice?: boolean;
  };
  /** What `bot_ask` answers: the parts of a `BotAnswer` a test names (the rest is filled empty, `host` "ok"), or a string it throws. */
  botAnswer?: any;
  /** What `bot_state` answers; absent: "ok". */
  botState?: "ok" | "old" | "no_host" | "unread";
  /** Why `host_status` says there is no host (it could not start). */
  hostDown?: string | null;
  /** IKE-366: `retry` of the `hostDown` status, whether the app tries again by itself; absent: false. */
  hostRetry?: boolean;
  /**
   * V3-1 (docs/v3-home-operations-spec.md 4.5.4): a host that answers one command late, never or with an error, by host id
   * ("local" for a call that carries no `hostId`) and command. `*` counts only for calls that carry a `hostId`.
   */
  hostFault?: Record<string, Record<string, { error?: string; delayMs?: number; never?: boolean }>>;
  /** V3-1: a host before Tasks: `host_status` answers `tasks`, `delegation` and `workflows` false. */
  hostOld?: boolean;
  /**
   * V3-4: what each host says of its places, by "local" or a host id. No entry: a host without the cap, as in every test before V3-5.
   * `going` is what the test sets (the mock starts and ends nothing by itself); `error` is how `host_place_list` refuses.
   */
  places?: Record<
    string,
    {
      limit?: number;
      going?: number;
      waiting?: { task: string; request?: string; run?: string; plan?: string; askedAt: string }[];
      removed?: { request: string; task: string; askedAt: string; removedAt: string; reason: string }[];
      error?: { code: string; message: string };
    }
  >;
  /**
   * V4-1 (docs/v4-quality-gates-spec.md 11.3): the check lists of each host, by "local" or a host id. No entry: a host without the cap.
   * `canFence` (absent: true) is what the host says now, and a save that says otherwise is refused. `main`: the main worktree the asked folder
   * stands for (absent: the asked one; `null`: a folder outside git). `refuse`: the next save throws this, once. `lose`: the next save is stored and its answer is lost.
   */
  checkLists?: Record<
    string,
    {
      canFence?: boolean;
      /** The system the host names (10.7); absent: an older host, or not said. */
      os?: string;
      main?: string | null;
      lists?: any[];
      refuse?: { code: string; message: string };
      lose?: boolean;
      /** V4-3 (10.7): the answer of `host_check_results` per folder, stored as the test wrote it; the mock computes no state. Absent: a host without `checks.run`. */
      results?: Record<string, any> | null;
    }
  >;
  placeSeq?: number;
  /**
   * V3-7: the records of each host, by "local" or a host id. No entry: a host without the cap, as in every test before V3-7.
   * `keep` absent: true. `left` is what "off" answers beside `keep`; `error` is how both record commands refuse. `runs` is by
   * lần chạy, `page` the entries on one page.
   */
  records?: Record<
    string,
    {
      keep?: boolean;
      left?: number;
      error?: { code: string; message: string };
      runs?: Record<string, { state: string; reason?: string; entries?: any[]; page?: number }>;
    }
  >;
  /** IKE-366: keeps `host_status` waiting, as for a host that is still starting, until `releaseHost`. */
  holdHost?: boolean;
  /** The check rows `host_check_get` answers with, by id (V4-4). */
  checkRunsById?: Record<string, any>;
  /** Extensions each host has, by host id (`local` for this machine); `extension_read` answers from `extPackages` by path. */
  extensions?: Record<string, any[]>;
  extPackages?: Record<string, any>;
  /** Installed Claude plugins that are extensions too. */
  extPlugins?: { id: string; version: string; path: string }[];
  extPanels?: Record<string, any>;
  /** Why `host_recover` fails: it rejects with `{ reason, retry }`. */
  recoverError?: string;
  /** IKE-366: `retry` of that rejection; absent: true. */
  recoverRetry?: boolean;
  /** What `monitor_exec` and `claude_admin` print, by a regex over the joined command line. Unmatched commands print `[]` (`claude_admin`: nothing). */
  exec?: Record<string, unknown>;
  /** Commands (a regex over the joined command line) that fail, with what they print on stderr. */
  execFail?: Record<string, string>;
  /** Names of the secrets saved in the keychain: `secret_exists` answers from this list, `secret_set` and `secret_delete` change it. */
  secrets?: string[];
  /**
   * IKE-276 (H4): where each host keeps its tokens, as `secret_store` answers, by host id ("local" is this machine). A host not named here
   * has a working key store (`keychain`); null: a host without the cap `secrets`. `retryTo` is what the state becomes after "Thử lại" (`retry: true`).
   * `secret_store` with `inFile: true` is refused when the store works, like the host; `secret_set` follows the state, so `absent` with the switch off
   * and `unavailable` reject with their cause.
   */
  secretStore?: Record<string, SecretStoreFake | null>;
  /** Makes `secret_set` reject with this text, whatever the store says (a read-back that differs, a store that went away). */
  secretSetError?: string;
  /** Makes `host_monitor_secret_push` reject with this text (a host with no key store and the switch off: `Forbidden`). */
  hostSecretPushError?: string;
  /** What `monitors_load` returns. */
  monitorsJson?: string | null;
  /** Browser tab id -> the URL its webview shows, for `browser_url`. */
  browserUrls?: Record<string, string>;
  /** [tab id, URL] of the browser page open when the app last died: what `browser_last_crash` answers. */
  browserCrash?: [string, string] | null;
  /**
   * V1-4 (docs/v1-4-desktop-board-spec.md 13.6): the Việc this machine's host holds. Absent: a host without the caps (board, detail and events
   * answer `null`, every other `host_item_*` and `host_audit_*` throws `{ code: "host_too_old" }`). A test that changes it at run time passes the whole
   * object to `setFake` (a shallow assign) or a patch to `setViec`.
   */
  viec?: {
    /** The checks that keep a Việc from "Xong", by its id (V4-6): what `host_check_unmet` answers, and what `host_item_close` refuses over. */
    unmet?: Record<string, { name: string; state: string }[]>;
    /** V4-6: `host_item_close` answers this many milliseconds late, the time the host takes to measure; what changes meanwhile refuses the close. */
    closeMs?: number;
    /** ItemCard[]: `host_item_board { status?, limit = 50, before? }` answers the cards of that status, in array order, after the card `before`. V1-8: a card may hold `ruleRefused` (a reason word of `RuleReason`), passed through as it is. */
    cards: any[];
    /** Every board and list page is cut after this many cards, with `next` = the last id. */
    cut?: number;
    /** V2-7: only `host_item_list` pages are cut to `size` cards (with `next` = the last id), those whose offset into the rows is in `from` (every page when `from` is absent); a page that is not cut never has `next`. */
    listCut?: { size: number; from?: number[] };
    /** V2-7: the host runs but does not list `item_assignee`: a create or an edit with `assigneeTarget` throws `{ code: "host_too_old" }` after the link and `down` checks, before any other. */
    typedOff?: boolean;
    /** ItemDetailOk by Việc id; absent ones are built from the card on the first `host_item_detail` or `host_item_link`, then stored. */
    details?: Record<string, any>;
    /** Event lines by Việc id, any order; `host_item_events` answers newest first by `seq`. */
    events?: Record<string, any[]>;
    /** Audit rows by Việc id, or `target:<id>`; `host_audit_list` answers newest first by `num`. */
    audit?: Record<string, { rows: any[]; flag: any }>;
    /** `host_audit_list` throws `{ code: "host_too_old" }`. */
    auditOff?: boolean;
    /** `host_audit_list` answers this many milliseconds late, so a test can act while a read is going. */
    auditDelayMs?: number;
    /** `host_item_detail` answers this many milliseconds late, with the copy it held when it was called. */
    detailDelayMs?: number;
    /** By command name: the next call of it throws this, once. "host_item_board:<status>" fails only the next board call with that `status`. */
    fail?: Record<string, { code: string; message: string }>;
    /** Every `host_item_*` and `host_audit_*` throws `{ code: down, message }`. */
    down?: "no_host" | "host_stopping";
    /** Every `host_item_board` throws `{ code: "internal", message }` (object) or the bare string "boom" (string). */
    internal?: "object" | "string";
    /** `host_item_board` answers `null`. */
    board?: "null";
    /** V1-5: as `fail`, but the command throws this every time it is called. */
    failAlways?: Record<string, { code: string; message: string }>;
    /** V1-5: `host_item_get` answers the Việc with these fields changed, by Việc id (the board still holds the card as it was). */
    getPatch?: Record<string, Record<string, unknown>>;
    /** V1-5: `host_item_get` answers this many milliseconds late. */
    getDelayMs?: number;
    /**
     * V1-5: `host_item_link` and `wfrun_start` with an item refuse as the host does (`tasks/items.rs:479-497`, `invalid_args`): a Việc in Chờ xếp, Xong or
     * Đã hủy, or with no repo; `host_item_link` also refuses a Lượt giao already linked with `exists`. Off by default: the V1-4 specs link Việc of any status.
     */
    hostRules?: boolean;
  };
};

/** `secret_store`'s state (spec H4 10.4) and what "Thử lại" turns it into. */
export type SecretStoreFake = {
  kind: "keychain" | "credman" | "file" | "unavailable" | "absent";
  reason?: "locked" | "linux" | "switch" | "legacy" | "unreadable";
  inFile?: boolean;
  pending?: number;
  retryTo?: Omit<SecretStoreFake, "retryTo">;
};

export type Call = { cmd: string; args: Record<string, any> };

/**
 * Replaces the Tauri bridge before the app loads, so the real React app runs in plain Chromium.
 * Only the Rust side is faked. `window.__fake` is the test's handle: set data, read `calls`, `emit` events.
 */
/** V4-3: the wire shapes of the checks, the engineer's file (`src/lib/checks.check.ts` reads it too). */
const CHECK_SHAPES = JSON.parse(readFileSync("src/lib/check_fixtures.json", "utf8"));

export async function installTauri(page: Page, fake: Fake = {}) {
  await page.addInitScript(
    (initial) => {
      const w = window as any;
      const calls: any[] = [];
      const callbacks: Record<number, (data: any) => void> = {};
      const listeners: Record<string, number[]> = {};
      let nextCb = 1;
      let nextPid = 4000;
      // Shell tabs get their own range, so agent pids (4000, 4001, ...) stay tied to Claude tabs.
      let nextShellPid = 9000;
      // IKE-274: a short built-in read list, and the host's folder check for a folder the user adds (a subset of the real one)
      const READ_BUILTIN = [".cargo/bin", ".cargo/registry", ".rustup", ".nvm", ".npm/_cacache", "go/pkg/mod"];
      const HOME = "/home/me";
      const READ_SECRETS = [".ssh", ".aws", ".gnupg", ".config/gcloud", ".azure", ".kube", ".docker", ".npmrc", ".netrc", ".config/gh", ".tauri", ".zshrc"];
      const READ_WRITES = [".npm/_cacache", ".cargo/registry", ".cargo/git", "iketerm/workspaces", "iketerm-dev/workspaces"];
      const readRefusal = (raw: string): string | null => {
        const p = raw.trim();
        if (!p) return "empty";
        if (p.length > 1024) return "too long";
        if (p.split(/[\\/]/).includes("..")) return "has ..";
        const abs = p.replace(/\/+$/, "");
        if (p === "/" || p === "~" || p === "$HOME" || abs === HOME || HOME.startsWith(abs + "/")) return "the whole disk or home";
        const rel = p
          .replace(/^~\//, "")
          .replace(HOME + "/", "")
          .toLowerCase();
        if (READ_SECRETS.some((s) => rel === s || rel.startsWith(s + "/") || s.startsWith(rel + "/"))) return "a secret folder";
        if (READ_WRITES.some((w) => rel.startsWith(w + "/"))) return "a folder a run writes";
        return null;
      };
      const state: any = {
        presets: [
          { name: "Shell", command: [] },
          { name: "Claude", command: ["claude"] },
        ],
        maxBusyAgents: 3,
        worktreePostCreate: "",
        compareCommand: "",
        diffstat: {},
        checks: {},
        worktrees: [
          { path: "/r/app", branch: "main", isMain: true },
          { path: "/w/app/t1", branch: "t1", isMain: false },
        ],
        agents: {},
        worktreeStatus: {},
        worktreeDisk: {},
        pastSessions: [],
        tabUsage: {},
        usage: [],
        askAnswer: "answer",
        dirty: false,
        session: null,
        sessionHits: [],
        snippets: [],
        changes: [],
        diffs: {},
        update: null,
        claudeVersion: { version: "2.1.301", tested: true },
        shellInfo: {},
        ...initial,
      };

      function emit(event: string, payload: unknown) {
        for (const id of listeners[event] ?? []) callbacks[id]?.({ event, id, payload });
      }

      // IKE-343: what the picture commands were given. `invoke` keeps its third argument (the `type` header of a raw body) for the handler.
      let lastOptions: { headers?: Record<string, string> } | undefined;
      let pasteSeq = 0;
      const sent: { cmd: string; type: string; size: number; b64: string | null }[] = [];
      const bodyOf = (a: any): Uint8Array => (a instanceof Uint8Array ? a : a instanceof ArrayBuffer ? new Uint8Array(a) : new Uint8Array(0));
      const bytesToBase64 = (b: Uint8Array) => {
        let bin = "";
        for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
        return btoa(bin);
      };
      // The clipboard, as far as pictures go: what the page writes. `write` is replaced (it needs a permission a test cannot give); `writeText` still runs.
      const clipboardWrites: { kind: "write" | "text"; types: string[]; png: { size: number; head: number[]; b64: string } | null; text?: string }[] = [];
      if (navigator.clipboard) {
        navigator.clipboard.write = async (items: ClipboardItems) => {
          for (const item of items) {
            const entry: (typeof clipboardWrites)[number] = { kind: "write", types: [...item.types], png: null };
            if (item.types.includes("image/png")) {
              const blob = await item.getType("image/png");
              entry.png = {
                size: blob.size,
                head: [...new Uint8Array(await blob.slice(0, 8).arrayBuffer())],
                b64: bytesToBase64(new Uint8Array(await blob.arrayBuffer())),
              };
            }
            clipboardWrites.push(entry);
          }
        };
        const writeText = navigator.clipboard.writeText?.bind(navigator.clipboard);
        navigator.clipboard.writeText = (text: string) => {
          clipboardWrites.push({ kind: "text", types: ["text/plain"], png: null, text });
          return writeText ? writeText(text) : Promise.resolve();
        };
      }

      /** Delivers one Channel message, the shape Tauri's Rust side sends. */
      const send = (channel: { id: number }, index: number, message: unknown) => callbacks[channel.id]?.({ index, message });
      /** `finishDownload()` lets a held update download complete, so a test can look at the half-way state. */
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));

      /** Where a stash is now: by its hash when the page sends one (refused when gone), else by index. */
      const stashAt = (a: any): number => {
        if (!a.hash) return a.index;
        const s = (state.stashes ?? []).find((x: any) => x.hash === a.hash);
        if (!s) throw "Stash này không còn (danh sách đã đổi). Tải lại rồi thử lại.";
        return s.index;
      };

      // the runs of the host a command names: this machine's when it names none
      const runsOf = (a: any) => (a.hostId ? state.remote?.[a.hostId]?.runs : state.wfRuns);
      const hostMon = (a: any): any[] => ((state.hostMonitors ??= {})[a.hostId ?? "local"] ??= []);
      const queueOf = (a: any): any[] => {
        const q = a.hostId ? state.remote?.[a.hostId]?.requests : state.api?.requests;
        if (!q) throw "this host has no proposal queue yet";
        return q;
      };
      // V1-4: the Việc of this machine's host. Answers are cloned, as Tauri serialises them. Writes change `state.viec` (13.6); the mock checks no pair of statuses.
      let viecSeq = 900;
      const clone = (x: any) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
      /** `eval_stats` as the host answers it now (V2-7 Q1, V2-8): a window of its own, `null` for a host with no cap, the host's refusal of a window or grouping it does not know. */
      const evalAnswer = (a: any) => {
        if (state.evals === null) return null;
        if (![7, 30, 90].includes(a.days) && a.days !== undefined) throw "the range is 7, 30 or 90 days";
        if (!["workflow", "role", "model"].includes(a.by)) throw "the figures are by workflow, role or model";
        const win = state.evalsByDays?.[a.days];
        const groups = win?.[a.by] ?? state.evals?.[a.by] ?? [];
        return { since: "2026-11-08T00:00:00Z", oldest: win?.oldest ?? state.evals?.oldest ?? null, groups };
      };
      const err = (code: string, message: string) => ({ code, message });
      /** V3-4: the places of the host a call names, after the two checks of the forward (`pty_host.rs` `places_ready`): the link, then the cap. */
      const placesOf = (a: any) => {
        const here = !a.hostId || a.hostId === "local";
        if (here && state.hostDown) throw err("no_host", state.hostDown);
        const p = state.places?.[a.hostId ?? "local"];
        if (!p || (here && state.hostOld))
          throw err("host_too_old", "host này chưa có giới hạn lần chạy; dừng các terminal rồi mở lại ikeTerm để chạy host mới");
        return p;
      };
      /** A workflow as `workflow_list` answers it. */
      const summaryOf = (x: any) => ({
        id: x.id,
        name: x.name,
        description: x.description ?? "",
        stages: x.stages.length,
        steps: x.stages.reduce((n: number, g: any) => n + g.steps.length, 0),
        builtin: !!x.builtin,
      });
      /** V4-5: the copies of the asked host, after the two checks of the forward: the link, then the cap `workflow.put`. */
      const copiesOf = (a: any) => {
        const here = !a.hostId || a.hostId === "local";
        if (here && state.hostDown) throw err("no_host", state.hostDown);
        const c = state.hostCopies?.[a.hostId ?? "local"];
        if (!c) throw err("host_too_old", "host này chưa nhận quy trình");
        return c;
      };
      /** V4-6: the words a check's state has in the refusal of "Xong" (`items.rs`, `UNMET_STATES`). */
      const UNMET_WORDS: Record<string, string> = {
        never: "Chưa chạy",
        waiting: "Chờ chạy",
        running: "Đang chạy",
        passed: "Đạt",
        failed: "Không đạt",
        timeout: "Quá giờ",
        stopped: "Đã dừng",
        lost: "Mất liên lạc",
        refused: "Không chạy",
        stale: "Cũ",
      };
      /** V4-1: as `placesOf`, for the check lists: the link, then the cap. */
      const checksOf = (a: any) => {
        const here = !a.hostId || a.hostId === "local";
        if (here && state.hostDown) throw err("no_host", state.hostDown);
        const c = state.checkLists?.[a.hostId ?? "local"];
        if (!c || (here && state.hostOld)) throw err("host_too_old", "host này chưa có danh sách kiểm tra");
        return c;
      };
      /** V4-3: what a screen is told when a row is made or changes (10.7, `Event::Checks`): the folder, no state and no text. */
      const pushChecks = (folder: string, hostId: string | null = null) => {
        // this machine's host is told as `hostId: null`
        const { name, payload } = state.checkShapes.pageEvent;
        emit(name, { ...payload, hostId: hostId === "local" ? null : hostId, folder });
      };
      const checkRunsOf = (a: any) => {
        const c = checksOf(a);
        if (!c.results) throw err("host_too_old", "host này chưa chạy được kiểm tra");
        return c;
      };
      /** V3-7: as `placesOf`, for the record of a run (`pty_host.rs` `transcripts_ready`): the link, then the cap, then the host's refusal. */
      const recordsOf = (a: any) => {
        const here = !a.hostId || a.hostId === "local";
        if (here && state.hostDown) throw err("no_host", state.hostDown);
        const r = state.records?.[a.hostId ?? "local"];
        if (!r || (here && state.hostOld))
          throw err("host_too_old", "host này chưa giữ bản ghi của lần chạy; dừng các terminal rồi mở lại ikeTerm để chạy host mới");
        if (r.error) throw r.error;
        return r;
      };
      /** A request that waits leaves the line as `cancelled`, newest first. A step that waits has no request and is never taken. */
      const unplace = (p: any, match: (w: any) => boolean) => {
        const at = (p.waiting ?? []).findIndex((w: any) => w.request !== undefined && match(w));
        if (at < 0) return false;
        const [w] = p.waiting.splice(at, 1);
        p.removed = [{ request: w.request, task: w.task, askedAt: w.askedAt, removedAt: new Date().toISOString(), reason: "cancelled" }, ...(p.removed ?? [])];
        return true;
      };
      /** What a `host_item_*` or `host_audit_*` call meets before its own answer: no caps, then down, internal, null, fail (each fail key is used once). */
      /** The first two checks of `viecGate`: no caps, then down (the forward's `viec_local` and the link). */
      const viecUp = (cmd: string): "null" | undefined => {
        const v = state.viec;
        if (!v) {
          if (cmd === "host_item_board" || cmd === "host_item_detail" || cmd === "host_item_events") return "null";
          throw err("host_too_old", "this host has no work items");
        }
        if (v.down) throw err(v.down, `host is ${v.down}`);
        return undefined;
      };
      const viecGate = (cmd: string, status?: string): "null" | undefined => {
        if (viecUp(cmd) === "null") return "null";
        const v = state.viec;
        if (cmd === "host_item_board") {
          if (v.internal === "string") throw "boom";
          if (v.internal === "object") throw err("internal", "boom");
          if (v.board === "null") return "null";
        }
        for (const key of status ? [`${cmd}:${status}`, cmd] : [cmd]) {
          // V1-5: a refusal that stays (a dev build runs effects twice, so a once-only refusal of a read would be answered the second time)
          if (v.failAlways?.[key]) throw v.failAlways[key];
          if (v.fail?.[key]) {
            const e = v.fail[key];
            delete v.fail[key];
            throw e;
          }
        }
        return undefined;
      };
      const cardOf = (id: string) => {
        const c = state.viec.cards.find((x: any) => x.item.id === id);
        if (!c) throw err("not_found", `no item ${id}`);
        return c;
      };
      const detailOf = (id: string) => {
        const v = state.viec;
        v.details ??= {};
        return (v.details[id] ??= { card: cardOf(id), tasks: [], runs: [], plans: [], gates: [], wfruns: [], prs: [], diffTask: null, cut: [] });
      };
      /** The card changed by a write: a stored detail that holds another copy of it follows. */
      const touched = (card: any) => {
        const d = state.viec.details?.[card.item.id];
        if (d?.card && d.card !== card) Object.assign(d.card.item, card.item);
        return { item: withNow(clone(card.item)) };
      };
      /** A page of the cards of one status after `before`, as the board and the list slice it. */
      const viecPage = (a: any, forList = false) => {
        const v = state.viec;
        const all = v.cards.filter((c: any) => !a.status || c.item.status === a.status);
        const from = a.before ? all.findIndex((c: any) => c.item.id === a.before) + 1 : 0;
        const rest = a.before && from === 0 ? [] : all.slice(from);
        // V2-7 (24.4): `listCut` cuts only `host_item_list` pages, and only those that start at a row offset of `from` (every page when `from` is absent)
        const lc = forList && v.listCut && (!v.listCut.from || v.listCut.from.includes(from)) ? v.listCut.size : undefined;
        const size = Math.min(a.limit ?? 50, v.cut ?? Infinity, lc ?? Infinity);
        const page = rest.slice(0, size);
        // like the host (`cut_page`): `next` only when a page was cut by size, never because more rows remain
        return { page, next: (v.cut !== undefined || lc !== undefined) && rest.length > size ? page[page.length - 1].item.id : undefined };
      };
      /** Rows newest first by `key`, those before the cursor, at most `limit`; `next` = the last row's key when more remain. */
      const rowsPage = (rows: any[], key: string, a: any) => {
        const sorted = [...rows].sort((x, y) => y[key] - x[key]).filter((r) => a.before === undefined || a.before === null || r[key] < a.before);
        const page = sorted.slice(0, a.limit ?? 50);
        return { page, next: sorted.length > page.length ? page[page.length - 1][key] : undefined };
      };
      const A = (a: any) => a?.args ?? {};
      const viecHandlers: Record<string, (a: any) => unknown> = {
        host_item_board: (a) => {
          const { status } = A(a);
          if (viecGate("host_item_board", status) === "null") return null;
          const { page, next } = viecPage(A(a));
          // like the host (store/item_view.rs:265-267): the board's cards carry no description and no criteria; only `host_item_get` does
          const lean = page.map((c: any) => ({ ...c, item: withNow({ ...c.item, description: "", criteria: "" }) }));
          return clone({ cards: lean, ...(next ? { next } : {}) });
        },
        host_item_list: (a) => {
          viecGate("host_item_list");
          const { page, next } = viecPage(A(a), true);
          return clone({ items: page.map((c: any) => withNow(c.item)), ...(next ? { next } : {}) });
        },
        host_item_get: async (a) => {
          viecGate("host_item_get");
          const answer = { item: withNow({ ...clone(cardOf(A(a).id).item), ...clone(state.viec.getPatch?.[A(a).id] ?? {}) }) };
          if (state.viec.getDelayMs) await new Promise((r) => setTimeout(r, state.viec.getDelayMs));
          return answer;
        },
        host_item_detail: async (a) => {
          if (viecGate("host_item_detail") === "null") return null;
          const answer = clone(detailOf(A(a).id));
          if (answer.card?.item) answer.card.item = withNow(answer.card.item);
          if (state.viec.detailDelayMs) await new Promise((r) => setTimeout(r, state.viec.detailDelayMs));
          return answer;
        },
        host_item_events: (a) => {
          if (viecGate("host_item_events") === "null") return null;
          const { page, next } = rowsPage(state.viec.events?.[A(a).item] ?? [], "seq", A(a));
          return clone({ events: page, ...(next !== undefined ? { next } : {}) });
        },
        host_item_create: (a) => {
          const f = A(a);
          typedGate("host_item_create", f);
          viecGate("host_item_create");
          // like the host (`tasks/items.rs:330-334`, `store/items.rs`): a name and a target are not set together; a target is checked, and its name is the text
          const target = f.assigneeTarget != null ? targetDecode(f.assigneeTarget, "host_item_create") : null;
          if (target && f.assignee != null) throw err("invalid_args", BOTH_SET);
          const text = f.assignee != null ? lineText(f.assignee) : null;
          const name = target ? targetCheck(target) : null;
          const n = ++viecSeq;
          const now = "2026-12-13T10:00:00Z";
          const item: any = {
            id: `wi-${n}`,
            key: `VIEC-${n}`,
            type: f.type,
            parent: f.parent ?? null,
            title: f.title,
            description: f.description ?? "",
            criteria: f.criteria ?? "",
            status: f.status ?? "backlog",
            rev: 1,
            priority: f.priority ?? 0,
            labels: f.labels ?? [],
            assignee: target ? name : text,
            source: f.source ? { tracker: f.source.tracker, key: f.source.key, url: f.source.url ?? null } : null,
            blocked: false,
            blockedReason: null,
            repo: f.repo ?? null,
            repoId: f.repo ? repoIdOf(f.repo) : null,
            decidedBy: "desktop",
            deciderId: "d1",
            decidedAt: now,
            createdAt: now,
            updatedAt: now,
          };
          // the stored pair; the answer's `assigneeTarget` is what the host finds now (`withNow`), never a copy of the request
          if (target) item.assigneeTarget = { kind: target.kind, id: target.id };
          const card = { item, newest: null, linked: 0, needsYou: false, why: [], cost: { usd: 0, runs: 0, costed: 0, pruned: 0 }, pr: null };
          state.viec.cards.push(card);
          return { item: withNow(clone(item)) };
        },
        host_item_edit: (a) => {
          const { id, clear, assigneeTarget, card: bot, ...f } = A(a);
          typedGate("host_item_edit", { assigneeTarget });
          viecGate("host_item_edit");
          const card = cardOf(id);
          // an edit made from a card of the bot (docs/v6-bot-tools-spec.md, section 6): the assignee alone, and only while the Việc is as the card showed it
          if (bot !== undefined) {
            const d = decoder("host_item_edit", "args");
            d.map(bot, "card", ["shown"], ["shown"]);
            d.map(bot.shown, "card.shown", SHOWN, SHOWN);
            if (clear || Object.keys(f).length || !assigneeTarget) throw err("invalid_args", "thẻ của bot chỉ đổi người nhận");
            const target = targetDecode(assigneeTarget, "host_item_edit");
            const name = targetCheck(target);
            const it = card.item;
            const pair = it.assigneeTarget;
            const stored: any = { ...it, assigneeKind: pair?.kind, assigneeId: pair?.id };
            const held = pair?.kind === target.kind && pair?.id === target.id;
            if (held || SHOWN.some((k) => (stored[k] ?? null) !== bot.shown[k])) throw err("changed", "host: the record is not as shown");
            it.assignee = name;
            it.assigneeTarget = target;
            // the starts that wait for a place for one of its Tasks go in the same write; `rev` stays, as on the host
            const tasks = new Set((state.viec.details?.[id]?.tasks ?? []).map((t: any) => t.id));
            const line = state.places?.local;
            if (line) {
              const mine = (w: any) => w.request !== undefined && tasks.has(w.task);
              const gone = (line.waiting ?? [])
                .filter(mine)
                .map((w: any) => ({ request: w.request, task: w.task, askedAt: w.askedAt, removedAt: new Date().toISOString(), reason: "assignee" }));
              line.removed = [...gone, ...(line.removed ?? [])];
              line.waiting = (line.waiting ?? []).filter((w: any) => !mine(w));
            }
            return touched(card);
          }
          for (const k of clear ?? []) {
            if (!["parent", "assignee", "source", "repo"].includes(k) || f[k] != null)
              throw err("invalid_args", "chỉ xóa được parent, assignee, source hoặc repo, và không cùng lúc đặt giá trị");
          }
          const clearsName = (clear ?? []).includes("assignee");
          const target = assigneeTarget != null ? targetDecode(assigneeTarget, "host_item_edit") : null;
          // a typed target and a text, or a clear of the text, are the same two ways at once
          if (target && (f.assignee != null || clearsName)) throw err("invalid_args", BOTH_SET);
          const text = f.assignee != null ? lineText(f.assignee) : null;
          const pair = card.item.assigneeTarget?.kind && card.item.assigneeTarget?.id ? card.item.assigneeTarget : null;
          const storedText = card.item.assignee ?? null;
          for (const [k, val] of Object.entries(f)) {
            if (k === "assignee") continue;
            card.item[k] = k === "source" && val ? { tracker: (val as any).tracker, key: (val as any).key, url: (val as any).url ?? null } : val;
          }
          for (const k of clear ?? []) if (k !== "assignee") card.item[k] = null;
          // the host's text rule (`store/items.rs:488-506`): a target the Việc holds is kept (its text refreshed when the name reads now); a new one is checked
          // and stored as a pair; a text that differs from the stored one ends the typed value, an equal one changes nothing; a clear clears both
          if (target) {
            if (pair && pair.kind === target.kind && pair.id === target.id) {
              const now = targetName(target);
              if (now) card.item.assignee = now;
            } else {
              card.item.assignee = targetCheck(target);
              card.item.assigneeTarget = { kind: target.kind, id: target.id };
            }
          } else if (text !== null) {
            if (text !== storedText) delete card.item.assigneeTarget;
            card.item.assignee = text;
          } else if (clearsName) {
            delete card.item.assigneeTarget;
            card.item.assignee = null;
          }
          card.item.rev += 1;
          return touched(card);
        },
        host_item_move: (a) => {
          viecGate("host_item_move");
          const card = cardOf(A(a).id);
          card.item.status = A(a).to;
          card.item.rev += 1;
          return touched(card);
        },
        // V4-6 (14.2), in the host's order (`host/tasks/items.rs`, `item_close_by`): the move, what was sent, the rev, a run that goes; then the
        // checks (`viec.unmet`, which the test writes), and under the start lock the going run again and what changed while they were measured
        host_item_close: async (a) => {
          viecGate("host_item_close");
          const { id, shownStatus, shownRev, unmet: seen } = A(a);
          if (shownStatus !== "doing" && shownStatus !== "review") throw err("invalid_args", "Việc không đi từ trạng thái này sang trạng thái kia được");
          const known = (u: any) => [...u.name].length <= 40 && Object.hasOwn(UNMET_WORDS, u.state);
          if (seen && (seen.length > 10 || !seen.every(known))) throw err("invalid_args", "danh sách kiểm tra gửi kèm lệnh đóng không hợp lệ");
          const changed = () => err("exists", "Việc đã đổi; hãy xem lại");
          const stopFirst = () => {
            const runs = [cardOf(id).newest?.execution, ...(state.viec.details?.[id]?.runs ?? [])];
            if (runs.some((r: any) => r?.observed === "starting" || r?.observed === "running")) throw err("exists", "dừng Lượt giao trước");
          };
          // what the write compares (`checks_same`): the newest Lượt giao, the Việc, the rows of that folder, the lists of its repo and the Việc's
          const now = () => {
            const { newest, item } = cardOf(id);
            const local = state.checkLists?.local;
            const rows = local?.results?.[state.hostTasks?.find((t: any) => t.id === newest?.task)?.cwd];
            const lists = local?.lists?.filter((l: any) => l.repo === rows?.repo || l.repo === item.repo);
            return JSON.stringify([newest?.task, item.repo, item.status, item.rev, lists, rows?.checks?.map((c: any) => c.run), rows?.prepare]);
          };
          if (shownRev !== cardOf(id).item.rev || shownStatus !== cardOf(id).item.status) throw changed();
          stopFirst();
          const before = now();
          const left: { name: string; state: string }[] = clone(state.viec.unmet?.[id] ?? []);
          if (state.viec.closeMs) await new Promise((r) => setTimeout(r, state.viec.closeMs));
          // looked up again: a test may have replaced the cards meanwhile
          const card = cardOf(id);
          if (left.some((u) => !seen?.some((s: any) => s.name === u.name && s.state === u.state))) {
            const names = left.map((u) => `${u.name || "danh sách kiểm tra"} (${UNMET_WORDS[u.state] ?? u.state})`).join(", ");
            throw err("gate_required", `Chưa đóng được ${card.item.key}. Kiểm tra chưa đạt: ${names}.`);
          }
          stopFirst();
          if (now() !== before) throw changed();
          card.item.status = "done";
          card.item.rev += 1;
          return touched(card);
        },
        host_check_unmet: (a) => clone({ unmet: state.viec.unmet?.[A(a).item] ?? [] }),
        host_item_block: (a) => {
          viecGate("host_item_block");
          const card = cardOf(A(a).id);
          card.item.blocked = !!A(a).blocked;
          card.item.blockedReason = A(a).blocked ? (A(a).reason ?? null) : null;
          return touched(card);
        },
        // the Lượt giao joins the detail of the Việc, which is built first when it is not there yet
        host_item_link: (a) => {
          viecGate("host_item_link");
          const { item, task } = A(a);
          const linking = cardOf(item);
          if (state.viec.hostRules) {
            // as the host: the repo is checked first, then the status
            const st = linking.item.status;
            if (!linking.item.repo) throw err("invalid_args", "Việc này chưa có repo: đặt repo trước");
            if (st === "backlog") throw err("invalid_args", "Việc này đang ở Chờ xếp: chuyển sang Chưa giao trước");
            if (st === "done" || st === "cancelled") throw err("invalid_args", "Việc này đã đóng: mở lại trước");
            if (state.viec.linkOf?.[task]) throw err("exists", "Lượt giao này đã nối với một Việc.");
          }
          const d = detailOf(item);
          const t = (state.hostTasks ?? []).find((x: any) => x.id === task) ?? state.madeTasks?.[task];
          d.tasks.push({
            id: task,
            title: t?.title ?? task,
            desired: "active",
            state: t?.observed ?? "new",
            createdAt: "2026-12-13T10:00:00Z",
            updatedAt: "2026-12-13T10:00:00Z",
          });
          linking.linked += 1;
          // V1-5: what the board says of the newest Lượt giao once linked; the link changes neither status nor revision
          linking.newest = { task, state: "new", createdAt: "2026-12-13T10:00:00Z", execution: null, run: null };
          (state.viec.linkOf ??= {})[task] = item;
          return touched(linking);
        },
        host_item_unlink: (a) => {
          viecGate("host_item_unlink");
          const { task } = A(a);
          const held = Object.entries(state.viec.details ?? {}).find(([, d]: any) => d.tasks.some((x: any) => x.id === task));
          if (!held) throw err("not_found", `task ${task} is not linked`);
          (held[1] as any).tasks = (held[1] as any).tasks.filter((x: any) => x.id !== task);
          const card = state.viec.cards.find((c: any) => c.item.id === held[0]);
          if (card) card.linked -= 1;
          return null;
        },
        host_audit_list: async (a) => {
          viecGate("host_audit_list");
          if (state.viec.auditOff) throw err("host_too_old", "this host keeps no audit trail");
          const { item, target } = A(a);
          const set = state.viec.audit?.[item ?? `target:${target}`];
          const { page, next } = rowsPage(set?.rows ?? [], "num", A(a));
          const answer = clone({
            rows: page,
            ...(next !== undefined ? { next } : {}),
            flag: set?.flag ?? { tamperEvident: true, reasons: [], keyKind: "keychain" },
          });
          if (state.viec.auditDelayMs) await new Promise((r) => setTimeout(r, state.viec.auditDelayMs));
          return answer;
        },
        host_audit_verify: () => {
          viecGate("host_audit_verify");
          return { status: "ok", rows: 0, unchained: 0, ranges: [], limits: [], flag: { tamperEvident: true, reasons: [], keyKind: "keychain" } };
        },
      };
      // V1-8: the column rules of this machine's host (12.4). A host without the cap refuses the writes `host_too_old` and answers the list `null`.
      let ruleSeq = 0;
      const ruleBody = (r: any) => JSON.stringify([r.repo, r.status, r.workflow, r.prompt, r.rule]);
      /** The rule as the host answers it: the hash of what an approval would bind now, and its state from what was approved. */
      const ruleOut = (r: any) => {
        r.id ||= `cr-${++ruleSeq}`;
        r.createdAt ||= "2026-12-14T09:00:00Z";
        // V2-8: a row seeded with a state of its own: `armed` and `stopped` are approved at their body (the host is stopped for `stopped`), `void` is a fence void, `waiting` is not approved
        if ((r.state === "armed" || r.state === "stopped") && r.approvedBody === undefined) r.approvedBody = ruleBody(r);
        if (r.state === "void" && r.void === undefined) r.void = "fence";
        const hash = ruleBody(r);
        const out: any = { ...clone(r), approvalHash: hash };
        delete out.approvedBody;
        if (r.approvedBody === undefined) {
          out.state = r.void ? "void" : "waiting";
        } else if (r.void) {
          out.state = "void";
        } else if (r.approvedBody !== hash) {
          out.state = "void";
          out.void = "rule";
        } else {
          out.state = state.rulesStopped || r.state === "stopped" ? "stopped" : "armed";
          delete out.void;
        }
        return out;
      };
      const ruleGate = (cmd: string) => {
        if (!state.columnRules) throw err("host_too_old", "this host has no column rules");
        if (state.ruleFail?.[cmd]) {
          const e = state.ruleFail[cmd];
          delete state.ruleFail[cmd];
          throw e;
        }
      };
      const ruleSent = (cmd: string, body: any) => (state.columnRuleSent ??= []).push({ cmd, body: clone(body) });
      const ruleById = (id: string) => {
        const r = (state.rules ?? []).find((x: any) => x.id === id);
        if (!r) throw err("not_found", `no rule ${id}`);
        return r;
      };
      const ruleHandlers: Record<string, (a: any) => unknown> = {
        host_column_rule_list: async (a) => {
          if (state.ruleListDelayMs) await new Promise((r) => setTimeout(r, state.ruleListDelayMs));
          if (!state.columnRules || state.ruleListNull) return null;
          if (state.ruleListFail) throw state.ruleListFail;
          const repo = A(a).repo;
          return { rules: (state.rules ?? []).filter((r: any) => !repo || r.repo === repo).map(ruleOut) };
        },
        host_column_rule_save: async (a) => {
          ruleGate("host_column_rule_save");
          const body = A(a);
          ruleSent("host_column_rule_save", body);
          const rules = (state.rules ??= []);
          const old = body.id ? rules.find((r: any) => r.id === body.id) : undefined;
          if (!old && rules.some((r: any) => r.repo === body.repo && r.status === body.status)) throw err("invalid_args", "đã có quy tắc cho cột này");
          const mine = { repo: body.repo, status: body.status, workflow: body.workflow, prompt: body.prompt, rule: body.rule };
          if (old) {
            ruleOut(old);
            Object.assign(old, mine);
          } else {
            rules.push({ ...mine, id: "", state: "waiting" });
          }
          return { rule: ruleOut(old ?? rules[rules.length - 1]) };
        },
        host_column_rule_approve: async (a) => {
          ruleGate("host_column_rule_approve");
          ruleSent("host_column_rule_approve", A(a));
          const r = ruleById(A(a).id);
          if (!r.rule?.permissions) throw err("invalid_args", "quy tắc chưa có quyền");
          if (!r.rule.limits?.maxSeconds && !r.rule.limits?.maxBudgetUsd) throw err("invalid_args", "quy tắc cần giới hạn thời gian hoặc chi phí");
          if (A(a).approvalHash !== ruleBody(r)) throw err("invalid_args", "quy tắc đã đổi từ lúc bạn xem, hãy xem lại rồi duyệt");
          r.approvedBody = ruleBody(r);
          r.approvedAt = "2026-12-14T10:00:00Z";
          r.state = "armed";
          delete r.void;
          return { rule: ruleOut(r) };
        },
        host_column_rule_disable: (a) => {
          ruleGate("host_column_rule_disable");
          ruleSent("host_column_rule_disable", A(a));
          const r = ruleById(A(a).id);
          delete r.approvedBody;
          delete r.approvedAt;
          delete r.void;
          r.state = "waiting";
          return { rule: ruleOut(r) };
        },
        host_column_rule_delete: (a) => {
          ruleGate("host_column_rule_delete");
          ruleSent("host_column_rule_delete", A(a));
          ruleById(A(a).id);
          state.rules = state.rules.filter((r: any) => r.id !== A(a).id);
          return null;
        },
        // the main worktree of a path as the host stores a Việc's repo (12.4); a path outside a repo answers null
        repo_main_worktree: (a) => (state.mainWorktrees && a.path in state.mainWorktrees ? state.mainWorktrees[a.path] : a.path),
        // V3-2b: the Desktop's own reading of a folder, no host; `null` outside a repo. A worktree or subfolder is a second path on one id in `repoIds`.
        repo_id_of_folder: (a) => {
          const id = state.notRepoFolders?.includes(a.path) ? null : repoIdOf(a.path);
          return state.heldFolders?.includes(a.path) ? folderGate.then(() => id) : id;
        },
      };
      let releaseConfig: () => void = () => {};
      const configGate = new Promise<void>((resolve) => (releaseConfig = resolve));
      let releaseFolders: () => void = () => {};
      const folderGate = new Promise<void>((resolve) => (releaseFolders = resolve));
      let releaseHost: () => void = () => {};
      const hostGate = new Promise<void>((resolve) => (releaseHost = resolve));
      const config = () => ({
        presets: state.presets,
        worktreePostCreate: state.worktreePostCreate,
        compareCommand: state.compareCommand,
        maxBusyAgents: state.maxBusyAgents,
        snippets: state.snippets,
        worktreeRoot: state.worktreeRoot ?? null,
        claudeFullscreen: state.claudeFullscreen ?? true,
        terminalImages: state.terminalImages ?? true,
        quitAction: state.quitAction ?? "ask",
        hostAutostart: state.hostAutostart ?? false,
        claudeArgs: state.claudeArgs ?? [],
        claudeEnv: state.claudeEnv ?? {},
        claudeAccounts: state.claudeAccounts ?? false,
        claudeAccount: state.claudeAccount ?? null,
        jira: state.jira ?? null,
        sentry: state.sentry ?? null,
        ask: {},
        error: null,
      });
      // V2-6 (docs/v2-agent-definitions-spec.md 22.5): the agent definitions and the Roles of this machine's host, answered as the host does
      // (`host_proto/agent_def.rs`, `host/tasks/agent_defs.rs`): an empty list, an unset value and an unset decider are left out of a record, `unreadable` is
      // left out when empty, a request with an unknown key or a `null` list fails to decode (a plain string), the version is compared, the refusals have the
      // host's codes and Vietnamese texts. `host_agent_def_*` carry no `hostId`; a call that carries one is a bug of the page, the mock does not read it.
      const AGENT_FIELDS = [
        ...[
          "runtime",
          "ceiling.modes",
          "ceiling.model",
          "ceiling.permissionModes",
          "ceiling.allow",
          "ceiling.deny",
          "budget.maxTurns",
          "budget.maxBudgetUsd",
          "budget.maxSeconds",
        ].map((name) => ({ name, bound: true })),
        ...["notes.systemPrompt", "notes.rules", "notes.memory", "notes.delegation", "notes.outputContract", "notes.evaluation"].map((name) => ({
          name,
          bound: false,
        })),
      ];
      const RUN_MODES = ["terminal", "headless", "interactive"];
      const KNOWN_RUNTIMES = ["claude"];
      const ROLES_MAX = 64;
      const OLD_HOST_ROLES = "host này chưa hỗ trợ vai trò, quy trình và lần chạy; dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới";
      const defSleep = (ms?: number) => (ms ? new Promise((r) => setTimeout(r, ms)) : undefined);
      const defClock = () =>
        new Date(Date.UTC(2026, 11, 19, 10, (state.agentDefsClock = (state.agentDefsClock ?? 0) + 1), 0)).toISOString().replace(".000Z", "Z");
      /** A fake 64-hex digest: it changes when the limits change, which is all a test reads of it. */
      const fakeHash = (s: string) =>
        Array.from({ length: 8 }, (_, i) => {
          let h = (2166136261 ^ Math.imul(i + 1, 16777619)) >>> 0;
          for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
          return h.toString(16).padStart(8, "0");
        }).join("");
      const defErr = (code: string, vi: string) => err(code, vi);
      const defInvalid = (vi: string) => defErr("invalid_args", vi);
      const defChanged = () => defErr("exists", "định nghĩa đã đổi; hãy xem lại");
      const defNoRole = () => defErr("not_found", "không có Role này");
      const defNoDef = () => defErr("not_found", "Role này chưa có định nghĩa");
      const defTerminated = () => defInvalid("agent này đã chấm dứt và không đổi được nữa; hãy tạo Role mới với mã khác");
      /** What Tauri does with a request the host's types do not accept: a plain string, never an `invalid_args` answer. */
      const decoder = (cmd: string, arg: string) => {
        const bad = (m: string, at: string): never => {
          throw `invalid args \`${arg}\` for command \`${cmd}\`: ${m} at ${at}`;
        };
        const str = (v: any, at: string): string => (typeof v === "string" ? v : bad("invalid type, expected a string", at));
        return {
          str,
          map: (o: any, at: string, keys: string[], need: string[] = []) => {
            if (!o || typeof o !== "object" || Array.isArray(o)) bad("invalid type, expected a map", at);
            const k = Object.keys(o).find((x) => !keys.includes(x));
            if (k) bad(`unknown field \`${k}\``, at);
            const m = need.find((x) => o[x] === undefined);
            if (m) bad(`missing field \`${m}\``, at);
            return o;
          },
          // a list the host reads as `Vec`: absent is empty, `null` does not decode
          strs: (v: any, at: string): string[] => {
            if (v === undefined) return [];
            if (!Array.isArray(v)) bad("invalid type, expected a sequence", at);
            v.forEach((x: any, i: number) => str(x, `${at}[${i}]`));
            return v;
          },
          opt: <T>(v: any, at: string, read: (v: any, at: string) => T): T | null => (v === undefined || v === null ? null : read(v, at)),
          num: (v: any, at: string, int: boolean, max: number): number =>
            typeof v === "number" && (!int || Number.isInteger(v)) && v >= (int ? 0 : -Infinity) && v <= max
              ? v
              : bad("invalid value, expected a number in range", at),
        };
      };
      /** The limits in the host's JSON form and key order (`skip_serializing_if`: no empty list, no unset value). `sort` is the host's `normalize`. */
      const limitsCanon = (l: any, sort: boolean) => {
        const lst = (x: any) => {
          const a = Array.isArray(x) ? [...x] : [];
          return sort ? [...new Set(a.sort())] : a;
        };
        const c = l?.ceiling ?? {};
        const b = l?.budget ?? {};
        const ceiling: any = {};
        for (const [key, v] of [
          ["modes", lst(c.modes)],
          ["model", c.model ?? null],
          ["permissionModes", lst(c.permissionModes)],
          ["allow", lst(c.allow)],
          ["deny", lst(c.deny)],
        ] as const) {
          if (v !== null && !(Array.isArray(v) && !v.length)) ceiling[key] = v;
        }
        const budget: any = {};
        for (const key of ["maxTurns", "maxBudgetUsd", "maxSeconds"]) if (b[key] != null) budget[key] = b[key];
        return { runtime: l?.runtime ?? "", ceiling, budget };
      };
      /** The six stored-only fields, all present (`AgentNotes` skips none). */
      const notesCanon = (n: any, sort: boolean) => {
        const text = (t: any) => (sort && typeof t === "string" ? t.replace(/\r\n/g, "\n") : (t ?? ""));
        let rules = (n?.rules ?? []).map((r: any) => ({ scope: r.scope, name: r.name }));
        if (sort) {
          rules.sort((x: any, y: any) => (x.scope < y.scope ? -1 : x.scope > y.scope ? 1 : x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
          rules = rules.filter((r: any, i: number) => !i || r.scope !== rules[i - 1].scope || r.name !== rules[i - 1].name);
        }
        return {
          systemPrompt: text(n?.systemPrompt),
          rules,
          memory: text(n?.memory),
          delegation: text(n?.delegation),
          outputContract: text(n?.outputContract),
          evaluation: text(n?.evaluation),
        };
      };
      const hostRoleOf = (id: string) => (state.hostRoles ?? []).find((r: any) => r.id === id);
      /** `filled()`: an instruction in the Role, a runtime, a run mode, a permission mode and a time or a cost. */
      const defFilled = (role: any, l: any) =>
        !!role &&
        !!String(role.instruction ?? "").trim() &&
        !!l.runtime.trim() &&
        !!l.ceiling.modes?.length &&
        !!l.ceiling.permissionModes?.length &&
        (l.budget.maxSeconds != null || l.budget.maxBudgetUsd != null);
      const shownState = (stored: string, role: any, l: any) =>
        stored === "draft" || stored === "configured" ? (defFilled(role, l) ? "configured" : "draft") : stored;
      const storedOf = (rec: any) => (rec.state === "configured" ? "draft" : rec.state);
      /** The record as the host answers it. */
      const defOut = (rec: any) => {
        const limits = limitsCanon(rec.limits, false);
        const out: any = {
          role: rec.role,
          version: rec.version ?? 1,
          state: shownState(storedOf(rec), hostRoleOf(rec.role), limits),
          limits,
          notes: notesCanon(rec.notes, false),
          limitsHash: fakeHash(JSON.stringify(limits)),
        };
        for (const k of ["decidedBy", "deciderId", "decidedAt"]) if (rec[k] != null) out[k] = rec[k];
        out.createdAt = rec.createdAt ?? "2026-12-19T09:00:00Z";
        out.updatedAt = rec.updatedAt ?? out.createdAt;
        return clone(out);
      };
      const defFields = () => clone(state.agentDefs.fields ?? AGENT_FIELDS);
      const defGate = (cmd: string) => {
        const fail = state.agentDefsFail?.[cmd];
        if (state.agentDefsFailAlways?.[cmd]) throw state.agentDefsFailAlways[cmd];
        if (fail) {
          delete state.agentDefsFail[cmd];
          throw fail;
        }
      };
      const defCap = () => {
        if (!state.agentDefs) throw defErr("host_too_old", "host này chưa có định nghĩa agent");
      };
      const defDecided = () => ({ decidedBy: "desktop", deciderId: "mock-desktop-key", decidedAt: defClock() });
      const defSaveDecode = (a: any) => {
        const d = decoder("host_agent_def_save", "args");
        d.map(a, "args", ["role", "version", "limits", "notes"], ["role", "version", "limits"]);
        const role = d.str(a.role, "role");
        const version = d.num(a.version, "version", true, 4294967295);
        d.map(a.limits, "limits", ["runtime", "ceiling", "budget"], ["runtime"]);
        const runtime = d.str(a.limits.runtime, "limits.runtime");
        const c = a.limits.ceiling === undefined ? {} : d.map(a.limits.ceiling, "limits.ceiling", ["modes", "model", "permissionModes", "allow", "deny"]);
        const b = a.limits.budget === undefined ? {} : d.map(a.limits.budget, "limits.budget", ["maxTurns", "maxBudgetUsd", "maxSeconds"]);
        const modes = d.strs(c.modes, "limits.ceiling.modes");
        const unknown = modes.find((m) => !RUN_MODES.includes(m));
        if (unknown)
          throw `invalid args \`args\` for command \`host_agent_def_save\`: unknown variant \`${unknown}\`, expected one of \`terminal\`, \`headless\`, \`interactive\` at limits.ceiling.modes`;
        const limits = {
          runtime,
          ceiling: {
            modes,
            model: d.opt(c.model, "limits.ceiling.model", d.str),
            permissionModes: d.strs(c.permissionModes, "limits.ceiling.permissionModes"),
            allow: d.strs(c.allow, "limits.ceiling.allow"),
            deny: d.strs(c.deny, "limits.ceiling.deny"),
          },
          budget: {
            maxTurns: d.opt(b.maxTurns, "limits.budget.maxTurns", (v, at) => d.num(v, at, true, 4294967295)),
            maxBudgetUsd: d.opt(b.maxBudgetUsd, "limits.budget.maxBudgetUsd", (v, at) => d.num(v, at, false, Infinity)),
            maxSeconds: d.opt(b.maxSeconds, "limits.budget.maxSeconds", (v, at) => d.num(v, at, true, Number.MAX_SAFE_INTEGER)),
          },
        };
        const n = a.notes === undefined ? {} : d.map(a.notes, "notes", ["systemPrompt", "rules", "memory", "delegation", "outputContract", "evaluation"]);
        const rules = (n.rules === undefined ? [] : Array.isArray(n.rules) ? n.rules : d.strs(n.rules, "notes.rules")).map((r: any, i: number) => {
          d.map(r, `notes.rules[${i}]`, ["scope", "name"], ["scope", "name"]);
          return { scope: d.str(r.scope, `notes.rules[${i}].scope`), name: d.str(r.name, `notes.rules[${i}].name`) };
        });
        const text = (k: string) => (n[k] === undefined ? "" : d.str(n[k], `notes.${k}`));
        const notes = {
          systemPrompt: text("systemPrompt"),
          rules,
          memory: text("memory"),
          delegation: text("delegation"),
          outputContract: text("outputContract"),
          evaluation: text("evaluation"),
        };
        return { role, version, limits: limitsCanon(limits, true), notes: notesCanon(notes, true) };
      };
      const SECRET = [/[a-z][a-z0-9+.-]*:\/\/[^\s/?#'"<>`)\]]*@/i, /[?&](access_token|private_token|oauth_token|token)=/i, /-----BEGIN[\s\S]*PRIVATE KEY/];
      /** `validate_def`: the bounds and shapes of a save. A message names the field and never holds its text. */
      const defValidate = (l: any, n: any): string | null => {
        if (!l.runtime.trim()) return "runtime không được để trống";
        if (!l.runtime || /[/\\:]/.test(l.runtime) || /^[-.]/.test(l.runtime) || /[\r\n]/.test(l.runtime)) return "runtime phải là một từ đơn giản";
        if (!KNOWN_RUNTIMES.includes(l.runtime)) return "host không có runtime này";
        const sound = (m: string) => `trần hoặc ngân sách không hợp lệ: ${m}`;
        if (l.ceiling.permissionModes?.includes("bypassPermissions")) return sound("a grant never allows bypassPermissions");
        const { maxTurns, maxBudgetUsd, maxSeconds } = l.budget;
        if (maxTurns === 0 || maxSeconds === 0 || (maxBudgetUsd != null && !(Number.isFinite(maxBudgetUsd) && maxBudgetUsd > 0)))
          return sound("the limits of a grant are above zero");
        const texts: [string, string, number][] = [
          ["notes.systemPrompt", n.systemPrompt, 8 * 1024],
          ["notes.memory", n.memory, 2 * 1024],
          ["notes.delegation", n.delegation, 2 * 1024],
          ["notes.outputContract", n.outputContract, 2 * 1024],
          ["notes.evaluation", n.evaluation, 2 * 1024],
        ];
        for (const [name, t, max] of texts) {
          if (new TextEncoder().encode(t).length > max) return `${name} dài tối đa ${max} byte`;
          if (/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(t)) return `${name} không có ký tự điều khiển trừ xuống dòng và tab`;
        }
        if (n.rules.length > 16) return "notes.rules có tối đa 16 mục";
        if (n.rules.some((r: any) => (r.scope !== "iketerm" && r.scope !== "global") || !r.name || /[/\\:]/.test(r.name) || /^[-.]/.test(r.name)))
          return "mỗi mục của notes.rules có phạm vi iketerm hoặc global và một tên đơn giản";
        const strings: [string, string][] = [
          ...texts.map(([name, t]) => [name, t] as [string, string]),
          ["runtime", l.runtime],
          ...(l.ceiling.model != null ? ([["ceiling.model", l.ceiling.model]] as [string, string][]) : []),
          ...(l.ceiling.permissionModes ?? []).map((m: string) => ["ceiling.permissionModes", m] as [string, string]),
          ...(l.ceiling.allow ?? []).map((m: string) => ["ceiling.allow", m] as [string, string]),
          ...(l.ceiling.deny ?? []).map((m: string) => ["ceiling.deny", m] as [string, string]),
          ...n.rules.map((r: any) => ["notes.rules", r.name] as [string, string]),
        ];
        const hit = strings.find(([, s]) => SECRET.some((re) => re.test(s)));
        return hit ? `${hit[0]} có địa chỉ kèm tên người dùng, mã truy cập hoặc khóa riêng: hãy bỏ phần đó đi` : null;
      };
      const defRecord = (role: string) => (state.agentDefs.agents ??= []).find((x: any) => x.role === role);
      const defUnreadable = (role: string) => (state.agentDefs.unreadable ?? []).find((x: any) => x.role === role);
      const roleGate = (cmd: string) => {
        if (state.roleFailAlways?.[cmd]) throw state.roleFailAlways[cmd];
        if (state.roleFail?.[cmd]) {
          const e = state.roleFail[cmd];
          delete state.roleFail[cmd];
          throw e;
        }
      };
      const ROLE_KEYS = [
        "id",
        "name",
        "summary",
        "instruction",
        "model",
        "effort",
        "mcp",
        "avoidMcp",
        "inputs",
        "outputs",
        "done",
        "keys",
        "skills",
        "builtin",
      ];
      /** A `Role` as the host's serde reads it (`deny_unknown_fields`; a missing string is "", a missing list is `[]`, a missing `model`, `effort`, `skills` or `builtin` is none). */
      const roleDecode = (raw: any) => {
        const d = decoder("role_save", "role");
        d.map(raw, "role", ROLE_KEYS, ["id", "name"]);
        const skills = d.opt(raw.skills, "skills", (v: any, at: string) => {
          if (!Array.isArray(v)) throw `invalid args \`role\` for command \`role_save\`: invalid type, expected a sequence at ${at}`;
          return v.map((s: any, i: number) => {
            d.map(s, `${at}[${i}]`, ["scope", "name"], ["scope", "name"]);
            return { scope: d.str(s.scope, `${at}[${i}].scope`), name: d.str(s.name, `${at}[${i}].name`) };
          });
        });
        const text = (k: string) => (raw[k] === undefined ? "" : d.str(raw[k], k));
        const r: any = { id: d.str(raw.id, "id"), name: d.str(raw.name, "name"), summary: text("summary"), instruction: text("instruction") };
        const model = d.opt(raw.model, "model", d.str);
        const effort = d.opt(raw.effort, "effort", d.str);
        if (model !== null) r.model = model;
        if (effort !== null) r.effort = effort;
        Object.assign(r, {
          mcp: d.strs(raw.mcp, "mcp"),
          avoidMcp: d.strs(raw.avoidMcp, "avoidMcp"),
          inputs: text("inputs"),
          outputs: text("outputs"),
          done: text("done"),
          keys: d.strs(raw.keys, "keys"),
        });
        if (skills !== null) r.skills = skills;
        if (raw.builtin !== undefined && raw.builtin !== null) {
          if (typeof raw.builtin !== "boolean") throw "invalid args `role` for command `role_save`: invalid type, expected a boolean at builtin";
          r.builtin = raw.builtin;
        }
        return r;
      };
      /** What `role_list` and `role_save` answer: the stored Role in the host's form (no unset `model`, `effort`, `skills` or `builtin`; every list and text present). */
      const roleOut = (r: any) => clone(roleDecode(r));
      /** `validate_role`: sizes and plainness only; the host checks no secret shape in a Role. */
      const roleValidate = (r: any): string | null => {
        const bytes = (s: string) => new TextEncoder().encode(s).length;
        const oneLine = (s: string) => !/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/.test(s);
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(r.id)) return "a role id is letters, digits, - and _ (1 to 64)";
        if (!r.name.trim() || [...r.name].length > 120 || !oneLine(r.name)) return `the name of role ${r.id} is 1 to 120 characters on one line`;
        if ([...r.summary].length > 300 || !oneLine(r.summary)) return `the summary of role ${r.id} is at most 300 characters on one line`;
        if (bytes(r.instruction) > 8 * 1024) return `the instruction of role ${r.id} is at most ${8 * 1024} bytes`;
        for (const k of ["inputs", "outputs", "done"]) if (bytes(r[k]) > 2 * 1024) return `${k} of role ${r.id} is at most ${2 * 1024} bytes`;
        for (const k of ["model", "effort"])
          if (r[k] != null && !/^(?!-)[A-Za-z0-9_.[\]-]{1,64}$/.test(r[k])) return `the ${k} of role ${r.id} is not a plain word`;
        const hint = (s: string) => !!s.trim() && bytes(s) <= 100 && oneLine(s) && !s.startsWith("-");
        for (const k of ["mcp", "avoidMcp", "keys"]) {
          if (r[k].length > 32) return `role ${r.id}: ${k} has at most 32 entries`;
          if (r[k].some((s: string) => !hint(s))) return `role ${r.id}: ${k} has an entry that is not plain`;
        }
        if (r.skills) {
          if (r.skills.length > 16) return `role ${r.id} has at most 16 skills`;
          if (r.skills.some((s: any) => s.scope !== "iketerm" && s.scope !== "global")) return `a skill of role ${r.id} is of the scope iketerm or global`;
          if (r.skills.some((s: any) => !s.name || /[/\\:]/.test(s.name) || /^[-.]/.test(s.name) || !oneLine(s.name)))
            return `a skill of role ${r.id} has a name that is not plain`;
        }
        return bytes(JSON.stringify(r)) > 12 * 1024 ? `role ${r.id} is more than ${12 * 1024} bytes` : null;
      };
      const agentDefHandlers: Record<string, (a: any) => unknown> = {
        host_agent_def_list: async () => {
          await defSleep(state.agentDefsDelayMs);
          if (state.agentDefsError) throw state.agentDefsError;
          defCap();
          defGate("host_agent_def_list");
          const un = state.agentDefs.unreadable ?? [];
          return { agents: (state.agentDefs.agents ?? []).map(defOut), fields: defFields(), ...(un.length ? { unreadable: clone(un) } : {}) };
        },
        host_agent_def_save: async (a) => {
          defCap();
          defGate("host_agent_def_save");
          await defSleep(state.agentDefsWriteDelayMs);
          const q = defSaveDecode(A(a));
          const bad = defValidate(q.limits, q.notes);
          if (bad) throw defInvalid(bad);
          if (!hostRoleOf(q.role)) throw defNoRole();
          const old = defRecord(q.role);
          const now = defClock();
          if (q.version === 0) {
            if (old || defUnreadable(q.role)) throw defErr("exists", "Role này đã có định nghĩa");
            const rec = { role: q.role, version: 1, state: "draft", limits: q.limits, notes: q.notes, createdAt: now, updatedAt: now };
            state.agentDefs.agents.push(rec);
            return { agent: defOut(rec), fields: defFields() };
          }
          if (!old) throw defNoDef();
          if (storedOf(old) === "terminated") throw defTerminated();
          const same = JSON.stringify([limitsCanon(old.limits, false), notesCanon(old.notes, false)]) === JSON.stringify([q.limits, q.notes]);
          if (same) return { agent: defOut(old), fields: defFields() };
          if (q.version !== (old.version ?? 1)) throw defChanged();
          const limitsChanged = JSON.stringify(limitsCanon(old.limits, false)) !== JSON.stringify(q.limits);
          // a change of a bound field of an available agent puts it back to paused in the same write
          const pause = storedOf(old) === "available" && limitsChanged;
          Object.assign(
            old,
            { limits: q.limits, notes: q.notes, version: (old.version ?? 1) + 1, updatedAt: now, state: pause ? "paused" : storedOf(old) },
            pause ? defDecided() : {},
          );
          return { agent: defOut(old), fields: defFields() };
        },
        host_agent_def_move: async (a) => {
          defCap();
          defGate("host_agent_def_move");
          await defSleep(state.agentDefsWriteDelayMs);
          const d = decoder("host_agent_def_move", "args");
          d.map(A(a), "args", ["role", "version", "to"], ["role", "version", "to"]);
          const role = d.str(A(a).role, "role");
          const version = d.num(A(a).version, "version", true, 4294967295);
          const to = d.str(A(a).to, "to");
          if (!["draft", "configured", "available", "paused", "terminated"].includes(to))
            throw `invalid args \`args\` for command \`host_agent_def_move\`: unknown variant \`${to}\` at to`;
          const rec = defRecord(role);
          const unread = defUnreadable(role);
          if (!rec && !unread) throw defNoDef();
          if (!["available", "paused", "terminated"].includes(to)) throw defInvalid("chỉ chuyển được sang Sẵn sàng, Tạm dừng hoặc Chấm dứt");
          const busy = () => defInvalid("hãy dừng lần chạy trước");
          // a record that cannot be read has one way out: a move to terminated seals it
          if (unread) {
            if (to !== "terminated") throw defErr("internal", "host.db có một định nghĩa không đọc được");
            if (version !== unread.version) throw defChanged();
            if (state.agentDefsBusy?.includes(role)) throw busy();
            state.agentDefs.unreadable = state.agentDefs.unreadable.filter((x: any) => x.role !== role);
            const now = defClock();
            const sealed = {
              role,
              version: version + 1,
              state: "terminated",
              limits: limitsCanon({ runtime: "" }, false),
              notes: notesCanon({}, false),
              createdAt: now,
              updatedAt: now,
              ...defDecided(),
            };
            (state.agentDefs.agents ??= []).push(sealed);
            return { agent: defOut(sealed), fields: defFields() };
          }
          const stored = storedOf(rec);
          if (stored === to) return { agent: defOut(rec), fields: defFields() };
          if (stored === "terminated") throw defTerminated();
          if (version !== (rec.version ?? 1)) throw defChanged();
          const limits = limitsCanon(rec.limits, false);
          const from = shownState(stored, hostRoleOf(role), limits);
          const allowed = to === "available" ? from === "configured" || from === "paused" : to === "paused" ? stored === "available" : true;
          if (!allowed) throw defInvalid("agent không đi từ trạng thái này sang trạng thái kia được");
          if (to === "available" && (!defFilled(hostRoleOf(role), limits) || !KNOWN_RUNTIMES.includes(limits.runtime))) {
            throw defInvalid(
              "chỉ chuyển sang Sẵn sàng khi Role có chỉ dẫn, có runtime của host, ít nhất một loại chạy, một chế độ quyền và một giới hạn thời gian hoặc chi phí",
            );
          }
          if (to === "terminated" && state.agentDefsBusy?.includes(role)) throw busy();
          // terminated is final: the stored-only texts go with it
          Object.assign(
            rec,
            { state: to, version: (rec.version ?? 1) + 1, updatedAt: defClock(), ...defDecided() },
            to === "terminated" ? { notes: notesCanon({}, false) } : {},
          );
          return { agent: defOut(rec), fields: defFields() };
        },
        // the host's Roles (plain-string errors, no code): `role_list` and `role_save` as `pty_host.rs` forwards them, with no `hostId`
        role_list: async () => {
          roleGate("role_list");
          if (!state.hostRoles) throw OLD_HOST_ROLES;
          return state.hostRoles.map(roleOut);
        },
        role_save: async (a) => {
          roleGate("role_save");
          await defSleep(state.agentDefsWriteDelayMs);
          if (!state.hostRoles) throw OLD_HOST_ROLES;
          const r = roleDecode(a.role);
          const bad = roleValidate(r);
          if (bad) throw bad;
          const rec = state.agentDefs ? defRecord(r.id) : undefined;
          const known = hostRoleOf(r.id);
          if (state.hostRoles.length >= ROLES_MAX && !known) throw `there are at most ${ROLES_MAX} roles`;
          if (rec && storedOf(rec) === "terminated" && !known) throw "mã này thuộc một agent đã chấm dứt; hãy chọn mã khác";
          // a Role with a record: the record's version rises, its limits and availability stay (AC5)
          if (rec) Object.assign(rec, { version: (rec.version ?? 1) + 1, updatedAt: defClock() });
          if (known) state.hostRoles[state.hostRoles.indexOf(known)] = r;
          else state.hostRoles.push(r);
          return roleOut(r);
        },
      };
      // V2-7 (docs/v2-agent-definitions-spec.md 24.4): the Đội, departments and workflow uses of this machine's host, and the typed assignee of a Việc, answered as the
      // host does (`host_proto/team.rs`, `workflow_use.rs`, `item.rs`; `host/tasks/teams.rs`, `workflow_uses.rs`, `items.rs`; `host/store/items.rs:327-440`).
      // A record's list keys (`members`, `repos`, `folders`, `states`) are always there; an unset `department`, `team`, `workflow`, `repoId`, `fileName` and a false
      // `workflowGone` are left out, and so is `unreadable` when empty. An id is made as the host makes it (`tm-`, `dp-`, `wu-` and 12 lower-case hex digits), a repo id
      // is 32 lower-case hex digits, a request with an unknown key or a `null` list fails to decode as a plain string. No call carries a `hostId`; the mock does not read one.
      const TYPED_OFF = "host này chưa có người nhận có kiểu; dừng các terminal rồi mở lại ikeTerm để chạy host mới";
      const BOTH_SET = "đặt người nhận bằng tên hoặc bằng mục có kiểu, không cùng lúc";
      /** The forward's order for a typed write (`pty_host.rs:656-675`): the link and `down` first, then the cap `item_assignee`, then the rest of `viecGate`. */
      /** What `card.shown` of `item.edit` holds: every key is there, `null` is a value, no other key is taken. */
      const SHOWN = ["status", "rev", "title", "assignee", "assigneeKind", "assigneeId", "repo"];
      const typedGate = (cmd: string, f: any) => {
        if (f.assigneeTarget == null) return;
        viecUp(cmd);
        if (state.viec.typedOff) throw err("host_too_old", TYPED_OFF);
      };
      /** The text of a name (`line`): trimmed, 1 to 80 characters, no control character. */
      const lineText = (x: any): string => {
        const t = typeof x === "string" ? x.trim() : "";
        if (!t || [...t].length > 80 || /[\u0000-\u001f\u007f-\u009f]/.test(t)) throw err("invalid_args", "người nhận dài 1 đến 80 ký tự");
        return t;
      };
      /** `assignee_text`: the name a typed target gives the old text, or none. */
      const assigneeText = (n: any): string | null => {
        const t = typeof n === "string" ? n.trim() : "";
        return !t || [...t].length > 80 || /[\u0000-\u001f\u007f-\u009f]/.test(t) ? null : t;
      };
      const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
      const targetDecode = (raw: any, cmd: string) => {
        const d = decoder(cmd, "assigneeTarget");
        d.map(raw, "assigneeTarget", ["kind", "id"], ["kind", "id"]);
        const kind = d.str(raw.kind, "kind");
        if (!["agent", "team", "use"].includes(kind)) throw `invalid args \`assigneeTarget\` for command \`${cmd}\`: unknown variant \`${kind}\` at kind`;
        const id = d.str(raw.id, "id");
        if (!AGENT_ID.test(id)) throw err("invalid_args", "người nhận có kiểu không đúng dạng");
        return { kind, id };
      };
      const orgList = (key: "teams" | "departments" | "uses"): any[] => state[key] ?? [];
      const wfNameOf = (id: string) => (state.wfWorkflows ?? []).find((w: any) => w.id === id)?.name ?? null;
      const useUnreadable = (id: string) => (state.orgUnreadable?.uses ?? []).some((r: any) => r.id === id);
      /** The name a typed target gives the old text now (`target_in` with no check): none when it does not read. */
      const targetName = (t: { kind: string; id: string }): string | null => {
        if (t.kind === "agent") return assigneeText(hostRoleOf(t.id)?.name);
        if (t.kind === "team") return assigneeText(orgList("teams").find((x: any) => x.id === t.id)?.name);
        const u = orgList("uses").find((x: any) => x.id === t.id);
        if (!u || useUnreadable(t.id)) return null;
        return assigneeText(u.workflow ? wfNameOf(u.workflow) : u.fileName);
      };
      /** `target_in` with the check: the name the target gives, or the host's refusal (`tasks/items.rs:93-103`). */
      const targetCheck = (t: { kind: string; id: string }): string => {
        if (t.kind === "agent") {
          const rec = state.agentDefs?.agents?.find((x: any) => x.role === t.id);
          if (!rec) throw err("not_found", "không có agent này");
          if (defOut(rec).state !== "available") throw err("invalid_args", "agent chưa Sẵn sàng; hãy chọn agent khác");
        } else if (t.kind === "team") {
          if (!orgList("teams").some((x: any) => x.id === t.id)) throw err("not_found", "không có Đội này");
        } else {
          if (!orgList("uses").some((x: any) => x.id === t.id)) throw err("not_found", "không có cách dùng quy trình này");
        }
        const name = targetName(t);
        // a use whose workflow is gone (or whose row does not read) is the only target that has no name
        if (name === null) throw err("invalid_args", "quy trình của cách dùng này không còn dùng được");
        return name;
      };
      /** What a typed assignee is now (`now_of`, computed on each read and stored nowhere). */
      const nowOf = (kind: string, id: string) => {
        if (kind === "agent") {
          const rec = state.agentDefs?.agents?.find((x: any) => x.role === id);
          if (!rec) return { kind, id, missing: true };
          const word = defOut(rec).state;
          return { kind, id, state: ["draft", "configured", "available", "paused", "terminated"].includes(word) ? word : "unreadable" };
        }
        if (kind === "team") return orgList("teams").some((x: any) => x.id === id) ? { kind, id } : { kind, id, missing: true };
        const u = orgList("uses").find((x: any) => x.id === id);
        if (!u) return { kind, id, missing: true };
        if (useUnreadable(id)) return { kind, id, unreadable: true };
        return { kind, id, ...(u.workflow && wfNameOf(u.workflow) === null ? { workflowMissing: true } : {}) };
      };
      /** A Việc as the host answers it: a stored pair (`kind` and `id`) is replaced by what the host finds now; a pair that does not read passes as it is. */
      const withNow = (item: any) => {
        const t = item?.assigneeTarget;
        return t?.kind && t?.id ? { ...item, assigneeTarget: nowOf(t.kind, t.id) } : item;
      };
      /** Whether a Việc names the record (`items_naming`): the guard of the two deletes. */
      const itemNames = (kind: string, id: string) =>
        (state.viec?.cards ?? []).some((c: any) => c.item.assigneeTarget?.kind === kind && c.item.assigneeTarget?.id === id);

      /** A fake 32-hex repo id of a path, as the host computes one at a list; `state.repoIds` (path to id) overrides it. */
      const repoIdOf = (path: string): string => state.repoIds?.[path] ?? fakeHash(path).slice(0, 32);
      const hex12 = () => {
        state.orgSeq = (state.orgSeq ?? 0x100) + 1;
        return state.orgSeq.toString(16).padStart(12, "0");
      };
      const isRecordId = (s: string, prefix: string) => s.startsWith(prefix) && /^[0-9a-f]{12}$/.test(s.slice(prefix.length));
      const isRepoId = (s: string) => /^[0-9a-f]{32}$/.test(s);
      const bytesOf = (s: string) => new TextEncoder().encode(s).length;
      const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
      const HIDDEN = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/;
      const sortedUnique = (l: string[]) => [...new Set(l)].sort();
      const nameKey = (n: string) => n.trim().toLowerCase();
      const orgDecode = (cmd: string, raw: any, keys: string[], need: string[]) => {
        const d = decoder(cmd, "args");
        d.map(raw, "args", keys, need);
        return d;
      };
      /** The gate of every org command: the test's refusal (once or every time; `"*"` is every command), then the cap (the list of its own kind is absent). */
      const orgGate = async (cmd: string, kind: "teams" | "departments" | "uses", list: boolean) => {
        await defSleep(list ? state.orgDelayMs : state.orgWriteDelayMs);
        for (const key of [cmd, "*"]) if (state.orgErrorAlways?.[key]) throw state.orgErrorAlways[key];
        for (const key of [cmd, "*"]) {
          const e = state.orgError?.[key];
          if (e) {
            delete state.orgError[key];
            throw e;
          }
        }
        if (!state[kind]) throw defErr("host_too_old", "host này chưa có Đội, phòng ban và cách dùng quy trình");
      };
      /** `states`: what each agent id is now, from the agent definitions; no record, or a word that is not one of the six, is `unreadable`. */
      const statesOf = (ids: string[]) =>
        Object.fromEntries(
          [...new Set(ids)].sort().map((id) => {
            const rec = state.agentDefs?.agents?.find((x: any) => x.role === id);
            const word = rec ? defOut(rec).state : "unreadable";
            return [id, ["draft", "configured", "available", "paused", "terminated"].includes(word) ? word : "unreadable"];
          }),
        );
      const STAMP = "2026-12-18T09:00:00Z";
      const teamOut = (r: any) => {
        const out: any = {
          id: r.id,
          version: r.version ?? 1,
          name: r.name,
          description: r.description ?? "",
          lead: r.lead ?? "",
          members: sortedUnique(r.members ?? []),
          repos: sortedUnique(r.repos ?? []),
        };
        if (r.department != null) out.department = r.department;
        out.createdAt = r.createdAt ?? STAMP;
        out.updatedAt = r.updatedAt ?? out.createdAt;
        out.states = statesOf([...out.members, out.lead]);
        return clone(out);
      };
      const departmentOut = (r: any) => {
        const out: any = {
          id: r.id,
          version: r.version ?? 1,
          name: r.name,
          description: r.description ?? "",
          lead: r.lead ?? "",
          repos: sortedUnique(r.repos ?? []),
        };
        out.createdAt = r.createdAt ?? STAMP;
        out.updatedAt = r.updatedAt ?? out.createdAt;
        out.states = statesOf([out.lead]);
        return clone(out);
      };
      const pathOf = (f: any): string => (typeof f === "string" ? f : f.path);
      const useOut = (r: any) => {
        const out: any = { id: r.id, version: r.version ?? 1, department: r.department };
        if (r.team != null) out.team = r.team;
        if (r.workflow != null) out.workflow = r.workflow;
        out.folders = (r.folders ?? []).map((f: any) => ({ path: pathOf(f), repoId: f?.repoId ?? repoIdOf(pathOf(f)) }));
        if (r.repoId != null) out.repoId = r.repoId;
        if (r.fileName != null) out.fileName = r.fileName;
        out.createdAt = r.createdAt ?? STAMP;
        out.updatedAt = r.updatedAt ?? out.createdAt;
        // made at the list and never stored: the use's workflow is not on the host now
        if (r.workflow != null && wfNameOf(r.workflow) === null) out.workflowGone = true;
        return clone(out);
      };
      /** The shape check of an Đội or a department (`host_proto/team.rs` `shape`), with the host's Vietnamese words; a text never holds a field's content. */
      const teamShape = (q: any, prefix: string, dept: boolean): string | null => {
        const word = { name: "tên", description: "mô tả", lead: dept ? "người đứng đầu" : "trưởng nhóm", members: "thành viên", repos: "repo" };
        if ((q.id === "") !== (q.version === 0)) return "lệnh này cần id cùng phiên bản đã xem, hoặc không id với phiên bản 0";
        if (q.id && !isRecordId(q.id, prefix)) return "id không phải do host này tạo";
        if (!dept && q.department != null && !AGENT_ID.test(q.department)) return "phòng ban phải là một id hợp lệ";
        if (!q.name || bytesOf(q.name) > 120) return "tên dài 1 đến 120 byte";
        if (bytesOf(q.description) > 300) return "mô tả dài tối đa 300 byte";
        if (CONTROL.test(q.name) || HIDDEN.test(q.name)) return `có ký tự điều khiển trong ${word.name}`;
        if (/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(q.description)) return `có ký tự điều khiển trong ${word.description}`;
        if (!q.lead) return "cần một trưởng nhóm";
        if (q.members.length > 32) return "có tối đa 32 thành viên";
        if (!AGENT_ID.test(q.lead)) return `${word.lead} (mục 1) không đúng dạng mã agent`;
        const bad = q.members.findIndex((m: string) => !AGENT_ID.test(m));
        if (bad >= 0) return `${word.members} (mục ${bad + 1}) không đúng dạng mã agent`;
        if (q.repos.length > 16) return "có tối đa 16 repo";
        const badRepo = q.repos.findIndex((r: string) => !isRepoId(r));
        if (badRepo >= 0) return `repo (mục ${badRepo + 1}) không đúng dạng mã repo`;
        return null;
      };
      const secretText = (dept: boolean, f: "name" | "description", q: any): string | null => {
        const w = f === "name" ? "tên" : "mô tả";
        void dept;
        return SECRET.some((re) => re.test(q[f])) ? `${w} có địa chỉ kèm tên người dùng, mã truy cập hoặc khóa riêng: hãy bỏ phần đó đi` : null;
      };
      /** The agents that are new in this save must be available (`agents_in`, `new_ids`): the first that is not is refused. */
      const agentsNew = (q: any, held: { lead: string; members: string[] } | null, dept: boolean) => {
        const out: { field: string; item: number; id: string }[] = [];
        if (!held || held.lead !== q.lead) out.push({ field: dept ? "người đứng đầu" : "trưởng nhóm", item: 1, id: q.lead });
        (q.members ?? []).forEach((m: string, i: number) => {
          if (!held || !held.members.includes(m)) out.push({ field: "thành viên", item: i + 1, id: m });
        });
        for (const n of out) {
          const rec = state.agentDefs?.agents?.find((x: any) => x.role === n.id);
          if (!rec) throw err("not_found", `${n.field} (mục ${n.item}) không phải định nghĩa agent`);
          if (defOut(rec).state !== "available") throw err("invalid_args", `${n.field} (mục ${n.item}) chưa Sẵn sàng; hãy thay hoặc gỡ agent này rồi lưu lại`);
        }
      };
      const stale = () => err("exists", "Đội (hoặc phòng ban) đã đổi; hãy xem lại");
      const listAnswer = (key: "teams" | "departments" | "uses", out: (r: any) => any) => ({
        // a row the host cannot read is answered only in `unreadable`, never as a row
        [key]: orgList(key)
          .filter((r: any) => !(state.orgUnreadable?.[key] ?? []).some((u: any) => u.id === r.id))
          .map(out),
        ...(state.orgUnreadable?.[key]?.length ? { unreadable: clone(state.orgUnreadable[key]) } : {}),
      });
      const orgSave = (kind: "teams" | "departments", dept: boolean) => async (a: any) => {
        const cmd = dept ? "host_department_save" : "host_team_save";
        await orgGate(cmd, kind, false);
        const keys = dept
          ? ["id", "version", "name", "description", "lead", "repos"]
          : ["id", "version", "name", "description", "lead", "members", "repos", "department"];
        const raw = A(a);
        const d = orgDecode(cmd, raw, keys, dept ? ["version", "name"] : ["version", "name", "members"]);
        const q: any = {
          id: raw.id === undefined ? "" : d.str(raw.id, "id"),
          version: d.num(raw.version, "version", true, 4294967295),
          name: d.str(raw.name, "name").trim(),
          description: (raw.description === undefined ? "" : d.str(raw.description, "description")).replace(/\r\n/g, "\n"),
          lead: raw.lead === undefined ? "" : d.str(raw.lead, "lead"),
          members: dept ? [] : d.strs(raw.members, "members"),
          repos: d.strs(raw.repos, "repos"),
          department: dept ? null : d.opt(raw.department, "department", d.str),
        };
        const bad = teamShape(q, dept ? "dp-" : "tm-", dept) ?? secretText(dept, "name", q) ?? secretText(dept, "description", q);
        if (bad) throw defInvalid(bad);
        if (!dept && !q.members.includes(q.lead)) throw defInvalid("trưởng nhóm phải nằm trong danh sách thành viên");
        const rows = orgList(kind);
        const stored = q.id ? rows.find((r: any) => r.id === q.id) : undefined;
        agentsNew(q, stored ? { lead: stored.lead, members: stored.members ?? [] } : null, dept);
        if (rows.some((r: any) => nameKey(r.name) === nameKey(q.name) && r.id !== q.id)) throw err("exists", "đã có một Đội (hoặc phòng ban) mang tên này");
        if (!q.id && rows.length >= (dept ? 16 : 64)) throw defInvalid(dept ? "có tối đa 16 phòng ban" : "có tối đa 64 Đội");
        if (!dept && q.department != null && !orgList("departments").some((r: any) => r.id === q.department)) throw err("not_found", "không có phòng ban này");
        const members = sortedUnique(q.members);
        const repos = sortedUnique(q.repos);
        if (q.id) {
          if (!stored) throw err("not_found", dept ? "không có phòng ban này" : "không có Đội này");
          if ((stored.version ?? 1) !== q.version) throw stale();
          if (!dept && (stored.department ?? null) !== q.department && orgList("uses").some((u: any) => u.team === q.id))
            throw err("exists", "còn cách dùng quy trình trỏ tới mục này; hãy xóa chúng trước");
          const same =
            JSON.stringify(sortedUnique(stored.members ?? [])) === JSON.stringify(members) &&
            JSON.stringify(sortedUnique(stored.repos ?? [])) === JSON.stringify(repos) &&
            stored.name === q.name &&
            (stored.description ?? "") === q.description &&
            stored.lead === q.lead &&
            (dept || (stored.department ?? null) === q.department);
          if (same) return dept ? { department: departmentOut(stored) } : { team: teamOut(stored) };
        }
        const now = defClock();
        const body: any = { name: q.name, description: q.description, lead: q.lead, repos, ...(dept ? {} : { members }) };
        if (!dept && q.department != null) body.department = q.department;
        let row: any;
        if (stored) {
          if (!dept) delete stored.department;
          row = Object.assign(stored, body, { version: (stored.version ?? 1) + 1, updatedAt: now });
        } else {
          row = { id: `${dept ? "dp-" : "tm-"}${hex12()}`, version: 1, createdAt: now, updatedAt: now, ...body };
          rows.push(row);
        }
        return dept ? { department: departmentOut(row) } : { team: teamOut(row) };
      };
      const orgDelete = (kind: "teams" | "departments", dept: boolean) => async (a: any) => {
        const cmd = dept ? "host_department_delete" : "host_team_delete";
        await orgGate(cmd, kind, false);
        const raw = A(a);
        const d = orgDecode(cmd, raw, ["id", "version"], ["id", "version"]);
        const id = d.str(raw.id, "id");
        const version = d.num(raw.version, "version", true, 4294967295);
        if (!isRecordId(id, dept ? "dp-" : "tm-")) throw defInvalid("id không phải do host này tạo");
        const rows = orgList(kind);
        const row = rows.find((r: any) => r.id === id);
        if (!row) throw err("not_found", dept ? "không có phòng ban này" : "không có Đội này");
        if ((row.version ?? 1) !== version) throw stale();
        if (dept && orgList("teams").some((t: any) => t.department === id)) throw err("exists", "phòng ban còn Đội; hãy chuyển các Đội đi trước");
        const usedBy = orgList("uses").some((u: any) => (dept ? u.department === id : u.team === id));
        if (usedBy) throw err("exists", "còn cách dùng quy trình trỏ tới mục này; hãy xóa chúng trước");
        if (!dept && itemNames("team", id)) throw err("exists", "còn Việc giao cho mục này; hãy gỡ người nhận của các Việc đó trước");
        state[kind] = rows.filter((r: any) => r.id !== id);
        return null;
      };
      const FOLDER_ABS = /^(\/|[A-Za-z]:[\\/])/;
      const useSave = async (a: any) => {
        await orgGate("host_workflow_use_save", "uses", false);
        const raw = A(a);
        const d = orgDecode("host_workflow_use_save", raw, ["id", "version", "department", "team", "workflow", "folders", "repoId", "fileName"], ["version"]);
        const q: any = {
          id: raw.id === undefined ? "" : d.str(raw.id, "id"),
          version: d.num(raw.version, "version", true, 4294967295),
          department: raw.department === undefined ? "" : d.str(raw.department, "department"),
          team: d.opt(raw.team, "team", d.str),
          workflow: d.opt(raw.workflow, "workflow", d.str),
          folders: d.strs(raw.folders, "folders"),
          repoId: d.opt(raw.repoId, "repoId", d.str),
          fileName: d.opt(raw.fileName, "fileName", d.str),
        };
        if (q.fileName !== null) q.fileName = q.fileName.trim();
        const word = { department: "phòng ban", team: "Đội", workflow: "quy trình", repoId: "mã repo", fileName: "tên tệp" };
        const notWell = "cách dùng quy trình không đúng dạng";
        const shape = (): string | null => {
          if ((q.id === "") !== (q.version === 0)) return "lệnh này cần id cùng phiên bản đã xem, hoặc không id với phiên bản 0";
          if (q.id && !isRecordId(q.id, "wu-")) return "id không phải do host này tạo";
          if (!AGENT_ID.test(q.department)) return `${word.department} không đúng dạng`;
          for (const f of ["team", "workflow"] as const) if (q[f] !== null && !AGENT_ID.test(q[f])) return `${word[f]} không đúng dạng`;
          if (q.repoId !== null && !isRepoId(q.repoId)) return `${word.repoId} không đúng dạng`;
          if (q.folders.length > 4 || q.folders.some((f: string) => bytesOf(f) > 1024)) return "có tối đa 4 thư mục, mỗi thư mục dài tối đa 1024 byte";
          if (q.fileName !== null) {
            if (!q.fileName || bytesOf(q.fileName) > 120) return "tên tệp dài 1 đến 120 byte";
            if (CONTROL.test(q.fileName) || HIDDEN.test(q.fileName)) return `${word.fileName} có ký tự điều khiển hoặc thông tin bí mật`;
          }
          if (q.workflow !== null && q.repoId === null) return !q.folders.length || q.fileName !== null ? notWell : null;
          if (q.workflow === null && q.repoId !== null) return q.folders.length || q.fileName === null ? notWell : null;
          return notWell;
        };
        const bad = shape();
        if (bad) throw defInvalid(bad);
        if (q.fileName !== null && SECRET.some((re) => re.test(q.fileName))) throw defInvalid(`${word.fileName} có ký tự điều khiển hoặc thông tin bí mật`);
        const folders: string[] = [];
        q.folders.forEach((f: string, i: number) => {
          const canon = f.length > 1 ? f.replace(/[\\/]+$/, "") : f;
          const ok = FOLDER_ABS.test(f) && !f.split(/[\\/]/).includes("..") && !(state.notRepoFolders ?? []).includes(f);
          if (!ok) throw defInvalid(`thư mục (mục ${i + 1}) không dùng được: cần đường dẫn tuyệt đối của một thư mục trong repo git trên máy này`);
          folders.push(canon);
        });
        const canonFolders = sortedUnique(folders);
        const gone = "không có phòng ban (hoặc Đội, hoặc quy trình) này";
        if (!orgList("departments").some((r: any) => r.id === q.department)) throw err("not_found", gone);
        if (q.team !== null) {
          const t = orgList("teams").find((r: any) => r.id === q.team);
          if (!t) throw err("not_found", gone);
          if ((t.department ?? null) !== q.department) throw defInvalid("Đội này không thuộc phòng ban đã chọn");
        }
        if (q.workflow !== null && wfNameOf(q.workflow) === null) throw err("not_found", gone);
        const rows = orgList("uses");
        const same = (r: any) =>
          r.department === q.department &&
          (r.team ?? null) === q.team &&
          (r.workflow ?? null) === q.workflow &&
          (r.repoId ?? null) === q.repoId &&
          (r.fileName ?? null) === q.fileName;
        if (rows.some((r: any) => same(r) && r.id !== q.id)) throw err("exists", "đã có cách dùng quy trình này");
        const stored = q.id ? rows.find((r: any) => r.id === q.id) : undefined;
        if (!q.id && rows.length >= 64) throw defInvalid("có tối đa 64 cách dùng quy trình");
        if (q.id) {
          if (!stored) throw err("not_found", "không có cách dùng quy trình này");
          if ((stored.version ?? 1) !== q.version) throw err("exists", "cách dùng quy trình đã đổi; hãy xem lại");
          if (same(stored) && JSON.stringify((stored.folders ?? []).map(pathOf)) === JSON.stringify(canonFolders)) return { workflowUse: useOut(stored) };
        }
        const now = defClock();
        const body: any = { department: q.department, folders: canonFolders };
        for (const k of ["team", "workflow", "repoId", "fileName"]) if (q[k] !== null) body[k] = q[k];
        let row: any;
        if (stored) {
          for (const k of ["team", "workflow", "repoId", "fileName"]) delete stored[k];
          row = Object.assign(stored, body, { version: (stored.version ?? 1) + 1, updatedAt: now });
        } else {
          row = { id: `wu-${hex12()}`, version: 1, createdAt: now, updatedAt: now, ...body };
          rows.push(row);
        }
        return { workflowUse: useOut(row) };
      };
      const useDelete = async (a: any) => {
        await orgGate("host_workflow_use_delete", "uses", false);
        const raw = A(a);
        const d = orgDecode("host_workflow_use_delete", raw, ["id", "version"], ["id", "version"]);
        const id = d.str(raw.id, "id");
        const version = d.num(raw.version, "version", true, 4294967295);
        const row = isRecordId(id, "wu-") ? orgList("uses").find((r: any) => r.id === id) : undefined;
        if (!row) throw err("not_found", "không có cách dùng quy trình này");
        if ((row.version ?? 1) !== version) throw err("exists", "cách dùng quy trình đã đổi; hãy xem lại");
        if (itemNames("use", id)) throw err("exists", "còn Việc giao cho mục này; hãy gỡ người nhận của các Việc đó trước");
        state.uses = orgList("uses").filter((r: any) => r.id !== id);
        return null;
      };
      const orgHandlers: Record<string, (a: any) => unknown> = {
        host_team_list: async () => (await orgGate("host_team_list", "teams", true), listAnswer("teams", teamOut)),
        host_department_list: async () => (await orgGate("host_department_list", "departments", true), listAnswer("departments", departmentOut)),
        host_workflow_use_list: async () => (await orgGate("host_workflow_use_list", "uses", true), listAnswer("uses", useOut)),
        host_team_save: orgSave("teams", false),
        host_department_save: orgSave("departments", true),
        host_workflow_use_save: useSave,
        host_team_delete: orgDelete("teams", false),
        host_department_delete: orgDelete("departments", true),
        host_workflow_use_delete: useDelete,
      };
      const gitReject = (cmd: string, path: string) => {
        const message = state.gitRejects?.[`${cmd} ${path}`];
        if (message) throw message;
      };
      // as Rust: the commands that are both pressed and started by the app require the page to say which (IKE-399 AC26)
      const saysWho = (cmd: string, a: any) => {
        if (typeof a.auto !== "boolean") throw new Error(`${cmd}: missing \`auto\``);
      };
      const handlers: Record<string, (args: any) => unknown> = {
        ...viecHandlers,
        ...ruleHandlers,
        ...agentDefHandlers,
        ...orgHandlers,
        load_config: () => (state.holdConfig ? configGate.then(config) : config()),
        // Like the Rust side: the patch's keys replace the saved ones, and the result is what load_config now returns.
        save_config: (a) => {
          // the system refusing the registration saves nothing
          if (a.patch.hostAutostart === true && state.hostAutostartError) throw new Error(state.hostAutostartError);
          Object.assign(state, a.patch);
          return handlers.load_config({});
        },
        open_apps: () => [{ id: "vscode", name: "VS Code" }],
        // a path in a terminal exists when it names a .ts, .md, .csv, .json, .pdf or .patch file (a stand-in for the file system)
        // `existsDelayMs` makes the check slow, as IPC can be: xterm has no link yet when the click comes
        existing_paths: async (a) => {
          if (state.existsDelayMs) await new Promise((r) => setTimeout(r, state.existsDelayMs));
          return a.texts.filter((t: string) => /\.(ts|md|csv|json|pdf|patch)(:\d+){0,2}$/.test(t));
        },
        open_with: () => null,
        // ikePreview reads a stand-in file system: a few samples by extension
        preview_read: (a) => {
          const text: Record<string, string> = {
            md:
              state.previewMd ??
              "# Tạo lại flow\n\n![sơ đồ](img/flow.png)\n\nĐọc `gates.yaml`.\n\n| Gate | Ai duyệt |\n| --- | --- |\n| schema | CI |\n\n<script>window.__pwned = 1</script>\n\n[web](https://example.com/x)\n",
            ts: state.previewCode ?? Array.from({ length: 30 }, (_, i) => `const line${i + 1} = ${i + 1};`).join("\n"),
            csv: "repo,tokens\nnebula,182340\npulsar,96112\nbilling,301772\n",
            json: '{"name":"iketerm","scripts":{"dev":"vite"}}',
            patch: "--- a/x.ts\n+++ b/x.ts\n@@ -10,3 +10,4 @@\n keep\n-old line\n+new line\n+more\n end\n",
            html: '<h1 id="t">Báo cáo</h1><script>parent.__pwned = 1</script>',
            log: state.previewLog ?? "INFO start\nERROR boom\n",
          };
          const ext = a.path.split(".").pop();
          return {
            size: (text[ext] ?? "").length,
            modified: state.previewModified ?? 1,
            text: text[ext] ?? null,
            truncated: ext === "log" && !!state.previewTruncated,
          };
        },
        preview_stat: () => state.previewModified ?? 1,
        // a one-page PDF (pdf.js mends its missing xref) and a 1×1 PNG
        preview_bytes: (a) => {
          const pdf =
            "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 280]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n";
          const png = atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==");
          const s = a.path.endsWith(".pdf") ? pdf : png;
          return Uint8Array.from(s, (c: string) => c.charCodeAt(0)).buffer;
        },
        resolve_path: (a) => "/r/app/" + a.text.replace(/(:\d+){1,2}$/, ""),
        recent_repos: () => (state.recent ??= [state.repo ?? "/r/app"]),
        add_recent_repo: (a) => {
          const list = state.recent ?? [];
          if (!list.includes(a.path) && list.length >= 10) throw "ikeTerm giữ tối đa 10 repo. Gỡ một repo khỏi sidebar rồi thêm lại.";
          return (state.recent = [a.path, ...list.filter((r: string) => r !== a.path)]);
        },
        remove_recent_repo: (a) => (state.recent = (state.recent ?? []).filter((r: string) => r !== a.path)),
        repo_root: (a) => (gitReject("repo_root", a.path), a.path),
        worktree_list: (a) => (gitReject("worktree_list", a.repo), state.worktreesOf?.[a.repo] ?? state.worktrees),
        // the primary worktree caught up with its upstream: two commits, as Rust's fast-forward reports
        primary_sync: (a) => ((state.synced = [...(state.synced ?? []), a.path]), { branch: "main", pulled: 2 }),
        worktree_add: (a) => {
          saysWho("worktree_add", a);
          if (state.worktreeError) throw state.worktreeError;
          const wt = { path: `/w/app/${a.name}`, branch: a.branch, isMain: false };
          state.worktrees = [...state.worktrees, wt];
          return wt;
        },
        branch_rename: (a) => {
          saysWho("branch_rename", a);
          state.worktrees = state.worktrees.map((w: any) => (w.branch === a.from ? { ...w, branch: a.to } : w));
          return a.to;
        },
        worktree_check: (a) => (gitReject("worktree_check", a.path), { dirty: state.dirty, unpushed: false, ...(state.submodules && { submodules: true }) }),
        worktree_remove: (a) => {
          state.worktrees = state.worktrees.filter((x: any) => x.path !== a.path);
        },
        worktree_apply: () => null,
        worktree_status: () => state.worktreeStatus,
        worktree_disk: () => state.worktreeDisk,
        past_sessions_in: (a) => state.pastSessions.filter((s: any) => !a.open.includes(s.sessionId)),
        session_trash: (a) => {
          state.pastSessions = state.pastSessions.filter((s: any) => s.sessionId !== a.sessionId);
          return null;
        },
        load_session: () => state.session,
        save_session: (a) => {
          if (state.saveSessionFails) throw state.saveSessionFails;
          state.saved = a.json;
          return null;
        },
        // A change without flags is an unstaged edit, as most tests want.
        worktree_changes: async (a) => {
          gitReject("worktree_changes", a.path);
          // `changesDelayMs` makes git look slow, so a test can act while a poll is still running.
          if (state.changesDelayMs) await new Promise((r) => setTimeout(r, state.changesDelayMs));
          return state.changes.map((c: any) => ({ staged: false, unstaged: true, ...c }));
        },
        // Like git: staging moves a file to the index, unstaging moves it back, a commit takes what is staged.
        git_stage: (a) => {
          state.changes = state.changes.map((c: any) =>
            a.files.length === 0 || a.files.includes(c.path) ? { ...c, status: c.status === "?" ? "A" : c.status, staged: true, unstaged: false } : c,
          );
          return null;
        },
        git_unstage: (a) => {
          state.changes = state.changes.map((c: any) =>
            a.files.length === 0 || a.files.includes(c.path) ? { ...c, status: c.status === "A" ? "?" : c.status, staged: false, unstaged: true } : c,
          );
          return null;
        },
        git_discard: (a) => {
          state.changes = state.changes.filter((c: any) => c.path !== a.file);
          return null;
        },
        git_commit: () => {
          state.changes = state.changes.filter((c: any) => !c.staged);
          return state.commitHash ?? "abc1234";
        },
        branch_sync: () => null,
        git_remote_branches: () => {
          if (state.remoteBranchesError) throw state.remoteBranchesError;
          return state.remoteBranches ?? [];
        },
        git_branches: () =>
          (state.branches ??= { current: "main", local: ["main", "t1"], merging: false, rebasing: false, upstream: "origin/main", ahead: 0, behind: 0 }),
        git_branch_create: (a) => {
          if (state.branches.local.includes(a.name)) throw `Đã có branch ${a.name}`;
          state.branches.local = [...state.branches.local, a.name].sort();
          if (a.switch) state.branches.current = a.name;
          return null;
        },
        git_branch_unmerged: (a) => state.unmerged?.[a.branch] ?? 0,
        git_resolve: (a) => {
          state.changes = state.changes.map((c: any) => (c.path === a.file ? { ...c, status: "M", staged: true, unstaged: false } : c));
          return null;
        },
        git_write_resolved: (a) => {
          if (/^(<<<<<<<|=======|>>>>>>>)( |$)/m.test(a.text)) throw "Còn dấu conflict trong file.";
          state.sources = { ...(state.sources ?? {}), [a.file]: a.text };
          state.changes = state.changes.map((c: any) => (c.path === a.file ? { ...c, status: "M", staged: true, unstaged: false } : c));
          return null;
        },
        git_merge_continue: () => {
          if (state.changes.some((c: any) => c.status === "U")) throw "error: Committing is not possible because you have unmerged files.";
          state.branches.merging = false;
          state.changes = [];
          return null;
        },
        git_log: (a) => {
          const all: any[] = a.file ? (state.fileCommits?.[a.file] ?? []) : a.all ? (state.commitsAll ?? state.commits ?? []) : (state.commits ?? []);
          const q = (a.query ?? "").toLowerCase();
          const hit = q ? all.filter((c) => c.subject.toLowerCase().includes(q) || c.author.toLowerCase().includes(q) || c.hash.startsWith(q)) : all;
          return hit.slice(a.skip, a.skip + a.limit);
        },
        git_commit_detail: (a) =>
          state.commitDetails?.[a.hash] ?? { hash: a.hash, parents: [], author: "a", email: "a@x", at: Date.now(), message: "x", files: [] },
        git_commit_diff: (a) => state.commitDiffs?.[`${a.hash}:${a.file}`] ?? "",
        git_revert: () => null,
        git_rebase_commits: () => state.rebaseCommits ?? [],
        git_rebase: () => {
          if (state.rebaseConflict) {
            state.branches.rebasing = true;
            throw "CONFLICT (content): Merge conflict in a.txt";
          }
          return null;
        },
        git_rebase_continue: () => ((state.branches.rebasing = false), null),
        git_rebase_skip: () => ((state.branches.rebasing = false), null),
        git_rebase_abort: () => ((state.branches.rebasing = false), null),
        git_checkout_remote: (a) => {
          const name = a.remote.slice(a.remote.indexOf("/") + 1);
          state.branches.local = [...state.branches.local, name].sort();
          state.branches.current = name;
          return null;
        },
        git_delete_remote_branch: (a) => ((state.remoteBranches = (state.remoteBranches ?? []).filter((r: string) => r !== a.remote)), null),
        git_push_force: () => null,
        git_tags: () => (state.tags ??= []),
        git_tag_create: (a) => ((state.tags = [...(state.tags ?? []), { name: a.name, hash: a.hash, subject: a.message ?? "" }]), null),
        git_tag_push: () => null,
        git_tag_delete: (a) => ((state.tags = state.tags.filter((t: any) => t.name !== a.name)), null),
        git_refresh: (a) => (gitReject("git_refresh", a.path), state.refreshRunning ? false : null),
        git_blame: (a) => {
          gitReject("git_blame", a.path);
          if (state.filtered?.[a.file]) throw state.filtered[a.file];
          return state.blames?.[a.file] ?? { lines: [], commits: {} };
        },
        git_compare: (a) => state.compares?.[a.other] ?? { ahead: 0, behind: 0, files: [] },
        git_compare_diff: (a) => state.compareDiffs?.[`${a.other}:${a.file}`] ?? "",
        git_stash_list: () => (state.stashes ??= []),
        git_stash_push: (a) => {
          if (state.changes.length === 0) throw "Không có thay đổi để stash.";
          state.stashes = [
            { index: 0, message: a.message ?? "WIP on main: abc123 x", branch: "main", at: Date.now(), hash: `s${Date.now()}` },
            ...(state.stashes ?? []).map((s: any) => ({ ...s, index: s.index + 1 })),
          ];
          state.changes = a.stagedOnly ? state.changes.filter((c: any) => !c.staged) : [];
          return null;
        },
        git_stash_files: (a) => state.stashFiles?.[a.index] ?? [],
        git_stash_diff: (a) => state.stashDiffs?.[`${a.index}:${a.file}`] ?? "",
        git_stash_apply: (a) => {
          if (state.stashBlocked) throw state.stashBlocked;
          const at = stashAt(a);
          if (a.pop) state.stashes = state.stashes.filter((s: any) => s.index !== at).map((s: any) => ({ ...s, index: s.index > at ? s.index - 1 : s.index }));
          return null;
        },
        git_stash_drop: (a) => {
          const at = stashAt(a);
          state.stashes = state.stashes.filter((s: any) => s.index !== at).map((s: any) => ({ ...s, index: s.index > at ? s.index - 1 : s.index }));
          return null;
        },
        git_branch_delete: (a) => {
          state.branches.local = state.branches.local.filter((b: string) => b !== a.branch);
          return null;
        },
        git_switch: (a) => {
          if (state.switchBlocked && state.changes.length > 0) throw state.switchBlocked;
          state.branches.current = a.branch;
          return null;
        },
        git_merge: () => {
          if (!state.mergeConflict) return null;
          state.branches.merging = true;
          throw "CONFLICT (content): Merge conflict in src/a.ts";
        },
        git_merge_abort: () => {
          state.branches.merging = false;
          return null;
        },
        git_fetch: (a) => {
          saysWho("git_fetch", a);
          // a repo with `noFetch` rejects a fetch nobody pressed, with that sentence; a pressed one goes (IKE-399)
          const noFetch = state.worktreeStatus?.[a.path]?.noFetch;
          if (a.auto && noFetch) throw noFetch;
          if (state.fetchError) throw state.fetchError;
          return null;
        },
        git_pull: (a) => {
          const b = state.branches;
          if (b?.ahead && b?.behind && !a.how) throw "fatal: Not possible to fast-forward, aborting.";
          if (b) b.behind = 0;
          return null;
        },
        git_stage_hunk: () => null,
        git_push: () => {
          if (state.pushError) throw state.pushError;
          if (state.branches)
            Object.assign(state.branches, {
              ahead: 0,
              behind: state.branches.behind ?? 0,
              upstream: state.branches.upstream ?? `origin/${state.branches.current}`,
            });
          return null;
        },
        worktree_diffstat: (a) => Object.fromEntries(a.paths.filter((p: string) => state.diffstat[p]).map((p: string) => [p, state.diffstat[p]])),
        worktree_run_check: (a) => state.checks[a.path],
        // V4-3 (10.7): a store of rows, no worker: a run stays waiting until the test writes what became of it
        // V4-4 (13.5): the row of a stage's check, asked when its output is opened; null: the host pruned it
        host_check_get: (a) => clone({ run: state.checkRunsById?.[A(a).id] ?? null }),
        host_check_results: (a) => clone(checkRunsOf(a).results[A(a).folder] ?? state.checkShapes.results.outsideGit),
        host_check_run: (a) => {
          const c = checkRunsOf(a);
          const { folder, names } = A(a);
          const r = c.results[folder];
          const asked: { name: string; command: string; row: any; put: (run: any) => void }[] = (r?.checks ?? [])
            .map((x: any) => ({
              name: x.name,
              command: r.list?.checks.find((d: any) => d.name === x.name)?.command,
              row: x.run,
              put: (run: any) => (x.run = run),
            }))
            .filter((x: any) => !names || names.includes(x.name));
          if (names?.includes("") && r?.list?.prepare) asked.push({ name: "", command: r.list.prepare, row: r.prepare, put: (run) => (r.prepare = run) });
          const runs = asked.map((x) => {
            if (x.row?.state === "waiting" || x.row?.state === "running") return x.row;
            state.checkSeq = (state.checkSeq ?? 0) + 1;
            const run = {
              ...state.checkShapes.runs.waiting,
              id: `ck-new-${state.checkSeq}`,
              name: x.name,
              command: x.command,
              askedAt: new Date().toISOString(),
            };
            x.put(run);
            return run;
          });
          queueMicrotask(() => pushChecks(folder, a.hostId ?? "local"));
          return clone({ runs });
        },
        host_check_stop: (a) => {
          const c = checkRunsOf(a);
          for (const [folder, r] of Object.entries<any>(c.results)) {
            const row = [r.prepare, ...r.checks.map((x: any) => x.run)].find((x: any) => x?.id === A(a).id);
            if (!row) continue;
            // 10.7: a waiting row is stopped at once; a running one only once its processes are gone, which the test says
            if (row.state === "waiting") {
              Object.assign(row, { state: "stopped", endedAt: new Date().toISOString() });
              delete row.waitsFor;
              queueMicrotask(() => pushChecks(folder, a.hostId ?? "local"));
            }
            return {};
          }
          throw err("not_found", "không có lần kiểm tra này");
        },
        // V4-5: a host's copy of a workflow, as the test wrote it or a put left it
        host_workflow_look: (a) => {
          const c = copiesOf(a);
          if (c.slow) return new Promise(() => {});
          if (c.fail) throw c.fail;
          const roles = c.roles ?? [];
          // the keys a host that lacks them does not send
          const caps = {
            stageChecks: !!c.stageChecks,
            ...(c.conditions && { conditions: true }),
            ...(c.retries && { retries: true }),
            ...(c.graph && { graph: true }),
          };
          if (c.unreadable) return { state: "unreadable", roles: [], ...caps };
          const w = c.workflows?.[A(a).id];
          return clone(
            w ? { state: "there", workflow: w, roles, ...caps, ...(c.extension ? { extension: c.extension } : {}) } : { state: "absent", roles, ...caps },
          );
        },
        // like the host (13.6): a copy that is not the one the owner was shown is not overwritten, and a role it has stays
        host_workflow_put: async (a) => {
          const c = copiesOf(a);
          const { workflow, roles, seen } = A(a);
          if (c.delay) await new Promise((r) => setTimeout(r, c.delay));
          if (!c.stageChecks && workflow.stages.some((s: any) => s.checks?.length)) throw err("invalid_args", "host này chưa nhận giai đoạn có kiểm tra");
          const conditional = workflow.stages.some((s: any) => s.condition);
          if (!c.conditions && conditional) throw err("host_too_old", "host này chưa nhận điều kiện");
          const retried = workflow.stages.some((s: any) => s.steps.some((p: any) => p.retry));
          if (!c.retries && retried) throw err("host_too_old", "host này chưa nhận tự thử lại");
          if (c.refuse) {
            const refusal = c.refuse;
            delete c.refuse;
            throw refusal;
          }
          if (JSON.stringify(c.workflows?.[workflow.id] ?? null) !== JSON.stringify(seen)) throw err("exists", "Bản trên host vừa đổi. Xem lại rồi lưu lại.");
          const has = new Set((c.roles ?? []).map((r: any) => r.id));
          c.roles = [...(c.roles ?? []), ...roles.filter((r: any) => !has.has(r.id))];
          c.workflows = { ...c.workflows, [workflow.id]: workflow };
          if (conditional || retried) c.graph = true;
          // and in the list `workflow_list` answers, as on the host
          const into = a.hostId && a.hostId !== "local" ? ((state.remote ??= {})[a.hostId] ??= { workflows: [], runs: [], gates: [] }) : state;
          const key = into === state ? "wfWorkflows" : "workflows";
          into[key] = [...(into[key] ?? []).filter((w: any) => w.id !== workflow.id), summaryOf(workflow)];
          if (c.lose) {
            delete c.lose;
            throw err("no_host", "no answer from the host");
          }
          const ids = (there: boolean) => roles.map((r: any) => r.id).filter((id: string) => has.has(id) === there);
          return clone({ workflow, added: ids(false), kept: ids(true) });
        },
        workflow_nodes: () => state.workflowNodes ?? 1,
        // V4-1: the mock stores what it is sent; splitting a command and refusing it are the host's, tested in Rust
        host_check_list: (a) => {
          const c = checksOf(a);
          const asked = A(a).repo;
          // 11.3: a list stored for exactly that path comes first; else the path stands for its main worktree, or for none outside git
          const exact = (c.lists ?? []).some((l: any) => l.repo === asked);
          const repo = !asked ? null : exact || c.main === undefined ? asked : c.main;
          return clone({
            canFence: c.canFence ?? true,
            canRun: !!c.results,
            os: c.os ?? null,
            repo,
            lists: (c.lists ?? []).filter((l: any) => !asked || l.repo === repo),
          });
        },
        host_check_save: (a) => {
          const c = checksOf(a);
          const { repo, checks, prepare, canFence } = A(a);
          if (c.refuse) {
            const refusal = c.refuse;
            delete c.refuse;
            throw refusal;
          }
          // 10.7: the app sends no ports to a host that runs no checks (no `results`)
          if (!c.results && checks.some((x: any) => x.localPorts?.length)) throw err("host_too_old", "host này chưa chạy được kiểm tra");
          // 11.3: a removal (no check, no preparing command) is not compared with the fence
          if (!checks.length && prepare !== null) throw err("invalid_args", "Lệnh chuẩn bị cần ít nhất một kiểm tra.");
          // 11.3 step 3: a save names the main worktree itself; a removal goes by the stored path alone
          if (checks.length && c.main !== undefined && c.main !== repo) {
            const held = (c.lists ?? []).some((l: any) => l.repo === repo);
            throw err(
              "invalid_args",
              held ? "Thư mục này giờ là một repo khác. Bỏ danh sách này rồi lưu lại." : "Thư mục này không còn là repo vừa hỏi. Đọc lại rồi duyệt.",
            );
          }
          if (checks.length && canFence !== (c.canFence ?? true)) throw err("invalid_args", "Cách host rào lệnh vừa đổi, hãy xem lại rồi duyệt.");
          const kept = (c.lists ?? []).filter((l: any) => l.repo !== repo);
          const list = checks.length ? { id: "cl-1", repo, checks, prepare, state: "approved", approvedAt: "2026-12-25T10:00:00Z" } : null;
          c.lists = list ? [...kept, list] : kept;
          if (c.lose) {
            delete c.lose;
            throw err("no_host", "no answer from the host");
          }
          return clone({ list });
        },
        repo_scripts: () => state.repoScripts ?? { install: null, test: null },
        device_profiles: () => state.deviceProfiles ?? [],
        device_import: (a) => `/Users/me/.iketerm/claude-profiles/${a.id}/home`,
        account_add: () => {
          const configDir = "/Users/me/.iketerm/claude-profiles/abc/home";
          state.accounts = [...(state.accounts ?? []), { id: "iketerm:abc", source: "iketerm", configDir, email: null, active: false }];
          return configDir;
        },
        account_quotas: (a) => {
          if (a.refresh && !state.refreshedAt) state.refreshedAt = Date.now();
          return {
            accounts: state.quotas ?? [
              {
                configDir: "/Users/me/.claude",
                status: "ok",
                quota: {
                  fiveHour: { usedPercent: 12, resetsAt: null },
                  sevenDay: { usedPercent: 40, resetsAt: "2026-11-22T23:00:00Z" },
                  scoped: [{ name: "Fable", window: { usedPercent: 85, resetsAt: null } }],
                  resets: [],
                },
              },
              {
                configDir: "/Users/me/.iketerm/claude-profiles/abc/home",
                status: "ok",
                quota: { fiveHour: { usedPercent: 38, resetsAt: null }, sevenDay: { usedPercent: 16, resetsAt: null }, scoped: [], resets: [] },
              },
            ],
            refreshInSecs: state.refreshedAt ? 120 : 0,
            ageSecs: 0,
          };
        },
        // a copy, as the real IPC makes one: the same array would let React skip the page's update
        remote_hosts: () => [...(state.hosts ??= [])],
        hosts_connected: () => (state.hosts ?? []).map((h: any) => h.id).filter((id: string) => (state.hostConn?.[id]?.state ?? "connected") === "connected"),
        extension_plugins: () => state.extPlugins ?? [],
        // what a panel shows: by "extension/panel", or "extension/panel:action" after a button
        extension_panel: (a) => {
          const k = `${a.ask.extension}/${a.ask.panel}`;
          const shown = (state.extPanels ?? {})[a.ask.action ? `${k}:${a.ask.action}` : k];
          if (!shown) throw `the panel ${k}: the module gave nothing to show`;
          return shown;
        },
        extension_list: (a) => [...((state.extensions ??= {})[a.hostId ?? "local"] ?? [])],
        extension_read: (a) => {
          const p = state.extPackages?.[a.path];
          if (!p) throw `${a.path}: no iketerm-extension.json`;
          return p;
        },
        extension_clone: (a) => {
          const p = state.extPackages?.[`/clones/${String(a.url).split("/").pop()}`];
          if (!p) throw `${a.url}: not found`;
          return p;
        },
        extension_install: (a) => {
          const on = ((state.extensions ??= {})[a.hostId ?? "local"] ??= []);
          const m = a.install.manifest;
          const e = {
            id: m.id,
            name: m.name,
            version: m.version,
            description: m.description ?? "",
            source: a.install.source,
            permissions: m.permissions,
            workflows: a.install.bundles.map((_: any, i: number) => `wf-${m.id}-${m.version}-${i}`),
            roles: [],
            mcp: m.contributes?.mcp ?? [],
            on: m.contributes?.reactions?.on ?? [],
            panels: m.contributes?.panels ?? [],
            installedAt: "2026-12-06T10:00:00Z",
          };
          state.extensions![a.hostId ?? "local"] = [...on.filter((x: any) => x.id !== m.id), e];
          return e;
        },
        extension_remove: (a) => {
          const on = (state.extensions ??= {})[a.hostId ?? "local"] ?? [];
          if (!on.some((x: any) => x.id === a.id)) throw `no extension ${a.id}`;
          state.extensions![a.hostId ?? "local"] = on.filter((x: any) => x.id !== a.id);
          return null;
        },
        remote_host_save: (a) => {
          const hosts = (state.hosts ??= []);
          const h = a.host.id ? a.host : { ...a.host, id: `h${hosts.length + 1}` };
          const at = hosts.findIndex((x: { id: string }) => x.id === h.id);
          if (at >= 0) hosts[at] = h;
          else hosts.push(h);
          return hosts;
        },
        remote_host_delete: (a) => (state.hosts = (state.hosts ??= []).filter((h: { id: string }) => h.id !== a.id)),
        remote_host_probe: (a) =>
          state.probes?.[a.host.destination] ?? {
            ok: true,
            kind: "ok",
            message: "",
            hostVersion: "0.0.12",
            proto: 1,
            runtimes: ["claude"],
            caps: ["tasks"],
          },
        claude_accounts: () => state.accounts ?? [{ id: "system", source: "system", configDir: "/Users/me/.claude", email: "me@work.example", active: true }],
        file_diff: (a) => {
          gitReject("file_diff", a.path);
          if (a.staged !== true && state.filtered?.[a.file]) throw state.filtered[a.file];
          return state.diffs[a.file] ?? "";
        },
        worktree_files: () => state.files ?? [...new Set([...state.changes.map((c: any) => c.path), ...Object.keys(state.sources ?? {})])],
        file_read: (a) => {
          if (state.sources?.[a.file] === undefined) throw "The file is no longer on disk.";
          return state.sources[a.file];
        },
        agent_status: (a) => Object.fromEntries(a.pids.filter((p: number) => state.agents[p]).map((p: number) => [p, state.agents[p]])),
        keep_awake: () => null,
        session_activity: (a) => Object.fromEntries(Object.keys(a.sessions).map((id) => [id, state.activity?.[id] ?? { subagents: [], tasks: [] }])),
        listening_ports: (a: any) =>
          a.pids.length
            ? {
                [a.pids[0]]: [
                  { port: 5173, pid: a.pids[0], command: "node" },
                  { port: 50698, pid: a.pids[0], command: "claude" },
                ],
              }
            : {},
        browser_last_crash: () => state.browserCrash ?? null,
        browser_show: () => null,
        browser_navigate: (a: any) => {
          if (/^(javascript|data):/.test(a.url)) throw `${a.url.split(":")[0]}: only http, https and file open in the browser panel`;
          return new URL(a.url.includes("://") ? a.url : `http://${a.url}`).href;
        },
        browser_url: (a: any) => state.browserUrls?.[a.id] ?? null,
        browser_bounds: () => null,
        browser_hide: () => null,
        browser_close: () => null,
        browser_go: () => null,
        background_sessions: () => state.background ?? [],
        session_digest: (a) => state.digest?.[a.sessionId] ?? null,
        session_messages: (a) => {
          const all: any[] = state.fullMessages?.[a.sessionId] ?? [];
          const end = Math.max(0, all.length - a.skip);
          const start = Math.max(0, end - a.limit);
          return { messages: all.slice(start, end), more: start > 0 };
        },
        claude_version: () => state.claudeVersion,
        task_stop: () => 1,
        background_session_stop: () => null,
        system_memory: () => state.systemMemory ?? null,
        runs_dir: () => "/data/runs",
        job_write_script: (a) => `/data/runs/${a.job}/stage-${a.stage}.js`,
        assign_load: () => state.assign ?? null,
        assign_save: (a) => ((state.assign = a.json), null),
        jobs_load: () => state.jobs ?? null,
        jobs_save: (a) => ((state.jobs = a.json), null),
        framework_load: () => state.framework ?? null,
        "plugin:dialog|save": () => "/x/iketerm-framework.json",
        framework_export: () => null,
        framework_import_read: () => state.importText ?? "",
        framework_set_aside: () => {
          state.framework = null;
          return "/data/framework.broken-1764500000.json";
        },
        framework_save: async (a) => {
          if (state.frameworkSaveDelay) await new Promise((r) => setTimeout(r, state.frameworkSaveDelay));
          if (state.frameworkSaveFails) throw state.frameworkSaveFails;
          state.framework = a.json;
          // V1-8: once, the save changes a rule (another Desktop edited it) and waits until the page has read the rules again and drawn them
          const touch = state.frameworkSaveTouchesRule;
          if (touch) {
            delete state.frameworkSaveTouchesRule;
            const rule = (state.rules ?? []).find((r: any) => r.status === touch.status);
            if (rule) rule.prompt = touch.prompt;
            const reads = calls.filter((c: any) => c.cmd === "host_column_rule_list").length;
            window.dispatchEvent(new Event("focus"));
            for (let i = 0; i < 400 && calls.filter((c: any) => c.cmd === "host_column_rule_list").length === reads; i++)
              await new Promise((r) => setTimeout(r, 10));
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          }
          return null;
        },
        gates_load: () => state.gateRules ?? null,
        gates_save: (a) => ((state.gateRules = a.json), null),
        library_list: (a) =>
          state.library?.[a.scope === "global" ? "global" : a.scope === "iketerm" ? "iketerm" : a.repo] ?? { items: [], orchestration: null },
        skills_dir: () => "/data/skills",
        skill_body: (a) =>
          state.skillBodies && `${a.scope}:${a.name}` in state.skillBodies
            ? { name: a.name, text: state.skillBodies[`${a.scope}:${a.name}`], path: "/x/SKILL.md" }
            : null,
        skill_import: (a) => `/data/skills/${a.name}`,
        // the monitors a host keeps (IKE-209): `hostMonitors[hostId or "local"]`
        host_monitor_list: (a) => hostMon(a).map((m: any) => ({ ...m })),
        host_monitor_save: (a) => {
          const list = hostMon(a);
          const old = list.find((m: any) => m.id === a.monitor.id);
          // a host without the cap `webhook` drops the field; one with it listens and says whether it keeps a secret
          const webhook = state.hostNoWebhook ? null : (a.monitor.webhook ?? null);
          const hook = { webhook, webhookSecret: !!webhook && old?.webhook === webhook && !!old?.webhookSecret, webhookPort: webhook ? 47824 : null };
          const m = { ...a.monitor, id: a.monitor.id || `hm-${list.length + 1}`, ruleHash: old?.ruleHash ?? null, ruleOn: false, ...hook };
          if (old) Object.assign(old, m);
          else list.push(m);
          return { ...m };
        },
        host_monitor_delete: (a) => {
          const list = hostMon(a);
          list.splice(
            list.findIndex((m: any) => m.id === a.id),
            1,
          );
          return null;
        },
        host_monitor_run: () => null,
        host_monitor_test: () => state.hostMonitorTest ?? [],
        host_monitor_rule_approve: (a) => {
          if (state.monitorApproveRefusal) throw state.monitorApproveRefusal;
          return Object.assign(
            hostMon(a).find((m: any) => m.id === a.id),
            // like the host: the approval lifts a void, a fence void too (V1-7 3.8)
            { ruleHash: "approved", ruleOn: true, ruleVoid: null },
          );
        },
        host_monitor_secret_push: () => {
          if (state.hostSecretPushError) throw state.hostSecretPushError;
          return null;
        },
        // a secret made on the host is given back once; one given is kept and not said back
        host_monitor_webhook_secret: (a) => {
          hostMon(a).find((m: any) => m.id === a.id).webhookSecret = true;
          return a.value == null ? "made-secret-0123456789abcdef" : null;
        },
        monitors_load: () => state.monitorsJson ?? null,
        monitors_save: (a) => {
          state.monitorsJson = a.json;
          return null;
        },
        monitor_exec: (a) => {
          // a curl request names its URL in its config on stdin
          const line = [...a.argv, ...(a.stdin ? [a.stdin] : [])].join(" ");
          const failed = Object.entries(state.execFail ?? {}).find(([re]) => new RegExp(re).test(line));
          if (failed) return { code: 1, stdout: "", stderr: failed[1] };
          const hit = Object.entries(state.exec ?? {}).find(([re]) => new RegExp(re).test(line));
          const out = hit ? hit[1] : [];
          return { code: 0, stdout: typeof out === "string" ? out : JSON.stringify(out), stderr: "" };
        },
        // `claude plugin ...` and `claude mcp ...` answer from the same `exec` and `execFail` tables, matched on "claude <args>".
        claude_mcp_user_names: () => state.mcpUser ?? [],
        claude_admin: (a) => {
          const line = ["claude", ...a.args].join(" ");
          const failed = Object.entries(state.execFail ?? {}).find(([re]) => new RegExp(re).test(line));
          if (failed) return { code: 1, stdout: "", stderr: failed[1] };
          const hit = Object.entries(state.exec ?? {}).find(([re]) => new RegExp(re).test(line));
          const out = hit ? hit[1] : "";
          return { code: 0, stdout: typeof out === "string" ? out : JSON.stringify(out), stderr: "" };
        },
        tool_status: () => ({
          installed: true,
          signedIn: true,
          detail: "Logged in",
          hosts: [
            { host: "gitlab.com", user: null, error: "API call failed: GET https://gitlab.com/api/v4/user: 401 {message: 401 Unauthorized}" },
            { host: "gitlab.example.com", user: "ike", error: null },
          ],
        }),
        // never rejects: true only when a value is found, also when the store is unavailable (spec H4 10.4)
        secret_exists: (a) => (state.secrets ?? []).includes(a.name),
        // IKE-276: the answer of this host's store; `hostId` absent is this machine
        secret_store: (a) => {
          const all = (state.secretStore ??= {});
          const key = a.hostId ?? "local";
          if (all[key] === null) return null;
          const cur = (all[key] ??= { kind: "keychain" });
          if (a.retry && cur.retryTo) all[key] = { ...cur.retryTo };
          const now = all[key]!;
          if (a.inFile === true) {
            if (!["absent", "unavailable", "file"].includes(now.kind) || now.reason === "linux") throw "InvalidArgs: the key store works, the switch stays off";
            Object.assign(now, { kind: "file", reason: "switch", inFile: true });
          } else if (a.inFile === false && now.inFile) {
            Object.assign(now, { kind: "absent", reason: undefined, inFile: false });
          }
          const { kind, reason, inFile, pending } = now;
          return { kind, ...(reason ? { reason } : {}), inFile: !!inFile, pending: pending ?? 0 };
        },
        secret_set: (a) => {
          const here = state.secretStore?.local;
          if (state.secretSetError) throw state.secretSetError;
          if (here?.kind === "absent" && !here.inFile) throw "Không có kho khóa, chưa lưu token.";
          if (here?.kind === "unavailable") throw "Kho khóa đang khóa, chưa lưu token.";
          state.secrets = [...(state.secrets ?? []).filter((n) => n !== a.name), a.name];
          return null;
        },
        secret_delete: (a) => {
          state.secrets = (state.secrets ?? []).filter((n) => n !== a.name);
          return null;
        },
        set_lang: (a) => ((state.lang = a.lang), null),
        set_dock_icon: () => null,
        tab_usage: (a) => Object.fromEntries(a.pids.filter((p: number) => state.tabUsage[p]).map((p: number) => [p, state.tabUsage[p]])),
        shell_info: (a) => Object.fromEntries(a.pids.filter((p: number) => state.shellInfo[p]).map((p: number) => [p, state.shellInfo[p]])),
        session_search: (a) => state.sessionHits.filter((h: any) => a.sessionIds.includes(h.sessionId) && a.query.trim().length >= 3),
        usage_query: () => state.usage,
        ask_claude: () => state.askAnswer,
        cancel_claude: () => null,
        pty_spawn: (a) => {
          if (state.hostDown) throw state.hostDown; // no host: no terminal starts
          if (state.spawnRefused) throw "Desktop này chưa được host nhận: xem Cài đặt › Agent, mục Desktop được nhận.";
          return a.command.length > 0 ? nextPid++ : nextShellPid++;
        },
        pty_write: () => null,
        // IKE-343: like the Rust side it refuses a body over 50 MiB and a type that is not PNG, JPEG, GIF or WebP; it records the body
        // (`__fake.sent`, base64) so a test can hash what the save was given. The paths are clipboard-1.png, clipboard-2.png, ...
        save_clipboard_image: (a) => {
          const bytes = bodyOf(a);
          const type = String(lastOptions?.headers?.type ?? "");
          sent.push({ cmd: "save_clipboard_image", type, size: bytes.length, b64: bytes.length <= 4 * 1024 * 1024 ? bytesToBase64(bytes) : null });
          if (state.imageSaveError) throw state.imageSaveError;
          if (bytes.length > 50 * 1024 * 1024) throw "Ảnh quá lớn";
          if (!["image/png", "image/jpeg", "image/gif", "image/webp"].includes(type)) throw `Không hỗ trợ ảnh dạng "${type}"`;
          return `/h/.iketerm/paste/clipboard-${++pasteSeq}.png`;
        },
        // IKE-343: "Lưu ảnh…": records the PNG it is given and answers as the dialog would (saved, cancelled, or an error)
        save_picture: (a) => {
          const bytes = bodyOf(a);
          sent.push({ cmd: "save_picture", type: "", size: bytes.length, b64: bytes.length <= 4 * 1024 * 1024 ? bytesToBase64(bytes) : null });
          const answer = state.savePicture ?? true;
          if (typeof answer === "string") throw answer;
          return answer;
        },
        pty_resize: () => null,
        pty_kill: () => null,
        host_status: () => {
          if (state.hostStatusError) throw state.hostStatusError;
          // V3-2: `null` with no host, else whether the host lists the cap, from what this fake holds
          const cap = (has: boolean) => (state.hostDown ? null : has && !state.hostOld);
          const status = () => ({
            mode: state.hostDown ? "down" : "host",
            pid: state.hostDown ? null : 4242,
            lost: false,
            reason: state.hostDown ?? null,
            retry: state.hostDown ? !!state.hostRetry : false,
            workflows: state.hostWorkflows ?? false,
            itemStart: !!state.hostItemStart,
            columnRules: state.hostDown ? null : (state.columnRules ?? false),
            teams: cap(!!state.teams),
            workflowUses: cap(!!state.uses),
            itemAssignee: state.itemAssignee !== undefined ? state.itemAssignee : cap(!!state.viec && !state.viec.typedOff),
            agentActivity: cap(!!state.agentActivity),
            places: cap(!!state.places?.local),
            checks: cap(!!state.checkLists?.local),
            // only a world that names `results` says the flag (null: false, an older host): with none, the part draws nothing
            ...(state.checkLists?.local && "results" in state.checkLists.local ? { checksRun: cap(!!state.checkLists.local.results) } : {}),
            ...(state.checkLists?.local?.os ? { os: state.checkLists.local.os } : {}),
            transcripts: cap(!!state.records?.local),
            api: !!state.api,
            sessions: state.hostSessions ?? [],
            // V3-1 (4.5.4): absent otherwise, as the specs before it read; a host that is down answers both false, like the real one
            ...(state.hostOld ? { tasks: false, delegation: false, workflows: false } : state.hostDown ? { tasks: false, delegation: false } : {}),
          });
          return state.holdHost ? hostGate.then(status) : status();
        },
        bot_state: () => ({ state: state.botState ?? "ok" }),
        bot_ask: (a) => {
          // the shape the app takes: a page that sends another one gets no answer
          if (typeof a.id !== "string" || typeof a.message !== "string" || !Array.isArray(a.conversation) || !Array.isArray(a.repos))
            throw "bot_ask: wrong arguments";
          if (typeof state.botAnswer === "string") throw state.botAnswer;
          return clone({ reply: "", actions: [], dropped: 0, unknown: 0, reads: [], seen: [], files: false, host: "ok", ...state.botAnswer });
        },
        phone_status: () => {
          const p = state.phone;
          if (!p) throw "this host does not open local API";
          if (p.pairingCode && ++(p.polls as number) > 2) Object.assign(p, { paired: true, enabled: true, running: true, pairingCode: null });
          return {
            token: (state.secrets ?? []).includes("discord:bot"),
            paired: !!p.paired,
            userId: p.userId ?? null,
            enabled: !!p.enabled,
            running: !!p.running,
            pairingCode: p.pairingCode ?? null,
            error: p.error ?? null,
            voice: p.voice ?? true,
          };
        },
        phone_profile_get: () => {
          if (!state.phone) throw "this host does not let the phone approve work";
          return (
            state.phone.profile ?? {
              dirs: [],
              start: {
                permissions: { allow: ["Read", "Grep", "Glob"], deny: ["Bash", "Edit", "Write", "NotebookEdit"] },
                limits: { maxTurns: 25, maxSeconds: 600 },
              },
            }
          );
        },
        phone_profile_set: (a) => {
          if (a.profile.voice && !a.profile.voice.whisper.startsWith("/"))
            throw "whisper-cli, the model and ffmpeg are absolute paths of files on this machine";
          state.phone!.profile = { dirs: a.profile.dirs, start: a.profile.start, ...(a.profile.voice ? { voice: a.profile.voice } : {}) };
          return state.phone!.profile;
        },
        phone_pair: (a) => {
          Object.assign(state.phone!, { pairingCode: "482913", userId: a.userId, polls: 0 });
          return handlers.phone_status({});
        },
        phone_enable: (a) => {
          Object.assign(state.phone!, { enabled: a.enabled, running: a.enabled });
          return handlers.phone_status({});
        },
        sandbox_get: () => {
          if (state.sandbox === null) return null;
          const defaults = ["codeload.github.com", "registry.npmjs.org"];
          const sb = state.sandbox ?? {};
          // onlyFenced null: a host before IKE-227, which does not have it
          return {
            off: !!sb.off,
            domains: sb.domains ?? defaults,
            defaults,
            missing: sb.missing ?? null,
            ...(sb.onlyFenced === null ? {} : { onlyFenced: !!sb.onlyFenced }),
            allowUnfenced: !!sb.allowUnfenced,
            ...(sb.dropped?.length ? { dropped: sb.dropped } : {}),
            // envExtra null: a host before IKE-272, which does not have it
            ...(sb.envExtra === null ? {} : { envExtra: sb.envExtra ?? [] }),
            // readExtra null: a host before IKE-274. The new fields are omitted when empty, like the host's
            ...(sb.readExtra === null
              ? {}
              : {
                  readExtra: sb.readExtra ?? [],
                  ...((sb.readBuiltin ?? READ_BUILTIN).length ? { readBuiltin: sb.readBuiltin ?? READ_BUILTIN } : {}),
                  ...(sb.readDropped?.length ? { readDropped: sb.readDropped } : {}),
                  ...(sb.widenedBy?.length ? { widenedBy: sb.widenedBy } : {}),
                }),
          };
        },
        sandbox_set: (a) => {
          // the host refuses a name that looks like a secret (IKE-272)
          const bad = (a.envExtra ?? []).find((n: string) => /TOKEN|SECRET|PASSW|_KEY$/i.test(n));
          if (bad) throw `not added to the environment of a run: ${bad} (looks like a secret)`;
          // the host checks the folders a fenced run may read (IKE-274); a host before it ignores them; none keeps the saved list
          const oldRead = state.sandbox?.readExtra === null;
          if (!oldRead && a.readExtra != null) {
            if (a.readExtra.length > 64) throw "at most 64 folders";
            for (const e of a.readExtra as string[]) {
              const why = readRefusal(e);
              if (why) throw `not added to the folders a run reads: ${e.trim()} (${why})`;
            }
          }
          state.sandbox = {
            ...(state.sandbox ?? {}),
            off: a.off,
            domains: a.domains,
            ...(state.sandbox?.onlyFenced === null ? {} : { onlyFenced: a.onlyFenced }),
            allowUnfenced: !!a.allowUnfenced,
            ...(state.sandbox?.envExtra === null ? {} : { envExtra: a.envExtra ?? [] }),
            ...(oldRead ? {} : { readExtra: a.readExtra ?? state.sandbox?.readExtra ?? [], readDropped: [] }),
          };
          return handlers.sandbox_get({});
        },
        // the host groups and counts (IKE-241): the mock keeps one answer for each `by`, and null for a host that cannot
        // V2-8: a window of its own (`evalsByDays`), a plain-string failure (`evalsError`), and the host's refusal of a window or a grouping it does not know (plain strings, like `failed()`)
        eval_stats: async (a) => {
          const wait = state.evalsDelays?.shift();
          const answer = await (async () => {
            if (state.evalsError) throw state.evalsError;
            return evalAnswer(a);
          })().then(
            (ok) => ({ ok }),
            (bad) => ({ bad }),
          );
          if (wait) await new Promise((r) => setTimeout(r, wait));
          if ("bad" in answer) throw answer.bad;
          return answer.ok;
        },
        events_page: (a) => {
          if (state.timeline === null) return null;
          const { after, before, limit, kinds, search } = a.page;
          const all = [...(state.timeline ?? [])].sort((x, y) => x.seq - y.seq);
          // like the host: words are looked for in the values, not the keys
          const values = (v: any): string => (v && typeof v === "object" ? Object.values(v).map(values).join("\n") : String(v ?? "").toLowerCase());
          const keep = (e: any) =>
            (kinds.length === 0 || kinds.some((k: string) => e.type.startsWith(k))) && (!search || values(e).includes(search.toLowerCase()));
          const hit = all.filter((e) => (after != null ? e.seq > after : e.seq < (before ?? Infinity)) && keep(e));
          const events = after != null ? hit.slice(0, limit) : hit.slice(-limit);
          const days = [...new Set(all.map((e) => e.day))].map((day) => {
            const ended = all.filter((e) => e.day === day && e.type === "execution.exited" && typeof e.data?.execution?.costUsd === "number");
            return { day, costUsd: ended.reduce((n, e) => n + e.data.execution.costUsd, 0), runs: ended.length };
          });
          // V0-2 (IKE-279): the host adds `id` and `hostUid` to each event; the Desktop reads neither, so the mock adds them to every event
          const withIds = events.map((e: any) => ({
            id: `00000000-0000-4000-8000-${String(e.seq).padStart(12, "0")}`,
            hostUid: "00000000-0000-4000-8000-0000000000aa",
            ...e,
          }));
          return { events: withIds, days, head: all.at(-1)?.seq ?? 0 };
        },
        desktop_status: () => {
          if (state.desktopStatusError) throw state.desktopStatusError;
          state.desktop ??= { state: "accepted", keys: [{ publicKey: "me", label: "Mac", accepted: true, addedAt: "2026-12-07T00:00:00Z" }], me: "me" };
          return state.desktop;
        },
        // V1-7: the kill switch (12.8). Default: no entry, so `null`, a host before the switch
        automatic_get: (a) => {
          const s = state.automatic?.[a.hostId ?? "local"];
          if (s && "error" in s) throw s.error;
          return s ? { ended: 0, failed: 0, sweeping: false, fenced: true, pausedLinked: 0, ...s } : null;
        },
        automatic_stop: async (a) => {
          if (state.automaticStopError) throw state.automaticStopError;
          const key = a.hostId ?? "local";
          const late = state.automaticStopDelayMs?.[key];
          if (late) await new Promise((r) => setTimeout(r, late));
          (state.automaticAnswered ??= []).push(key);
          const cur = state.automatic?.[key];
          if (!cur || "error" in cur) throw "this host has no kill switch";
          const next = {
            fenced: true,
            pausedLinked: 0,
            ...cur,
            stopped: true,
            since: "2026-12-14T10:00:00Z",
            channel: "desktop",
            ended: 0,
            failed: 0,
            sweeping: false,
            ...(state.automaticStopPatch ?? {}),
          };
          state.automatic[key] = next;
          return { state: next, ending: next.sweeping ? 1 : 0 };
        },
        automatic_rearm: (a) => {
          if (state.automaticRearmError) throw state.automaticRearmError;
          const key = a.hostId ?? "local";
          const cur = state.automatic?.[key];
          if (!cur || "error" in cur) throw "this host has no kill switch";
          const { since: _s, channel: _c, ...rest } = cur;
          const next = { fenced: true, pausedLinked: 0, ...rest, stopped: false, ended: 0, failed: 0, sweeping: false };
          state.automatic[key] = next;
          return next;
        },
        desktop_key_change: (a) => {
          const d = state.desktop!;
          d.keys = a.accept
            ? d.keys.map((k) => (k.publicKey === a.publicKey ? { ...k, accepted: true } : k))
            : d.keys.filter((k) => k.publicKey !== a.publicKey);
          return d.keys;
        },
        phone_web_status: () => {
          const w = state.phoneWeb;
          if (!w) throw "this host has no phone page";
          if (w.pairingCode && ++(w.polls as number) > 1) {
            w.devices = [...(w.devices ?? []), { id: "dev-new", name: "Pixel", createdAt: "2026-12-06T12:00:00Z", lastSeen: null }];
            w.pairingCode = null;
          }
          return {
            enabled: !!w.enabled,
            running: !!w.enabled,
            port: w.enabled ? 47822 : null,
            lan: !!w.lan,
            lanAddress: w.enabled && w.lan ? "192.168.1.5:47823" : null,
            pairingCode: w.pairingCode ?? null,
            tsName: w.tsName ?? null,
            devices: w.devices ?? [],
            error: w.error ?? null,
            approvals: !!w.approvals,
            pinSet: !!w.pinSet,
            pinLocked: !!w.pinLocked,
            lanApprove: !!(w.lan && w.lanApprove),
          };
        },
        phone_web_enable: (a) => {
          Object.assign(state.phoneWeb!, { enabled: a.enabled });
          return handlers.phone_web_status({});
        },
        phone_web_pair: () => {
          Object.assign(state.phoneWeb!, { pairingCode: "604217", polls: 0 });
          return handlers.phone_web_status({});
        },
        phone_web_set: (a) => {
          if (a.tsName !== undefined && a.tsName !== null) state.phoneWeb!.tsName = a.tsName || null;
          if (a.lan !== undefined && a.lan !== null) state.phoneWeb!.lan = a.lan;
          if (a.pin !== undefined && a.pin !== null) Object.assign(state.phoneWeb!, { pinSet: a.pin !== "", pinLocked: false });
          if (a.lanApprove !== undefined && a.lanApprove !== null) state.phoneWeb!.lanApprove = a.lanApprove;
          return handlers.phone_web_status({});
        },
        tailscale_status: () => state.tailscale ?? { installed: false, running: null, name: null, serves: null, funnelTo: null },
        phone_web_unlock: () => {
          state.phoneWeb!.pinLocked = false;
          return handlers.phone_web_status({});
        },
        phone_web_revoke: (a) => {
          state.phoneWeb!.devices = (state.phoneWeb!.devices ?? []).filter((d: any) => d.id !== a.device);
          return handlers.phone_web_status({});
        },
        phone_revoke: () => {
          Object.assign(state.phone!, { paired: false, userId: null, enabled: false, running: false });
          return handlers.phone_status({});
        },
        api_token_list: () => {
          if (!state.api) throw "this host does not open the local API";
          return { tokens: [...state.api.tokens], port: state.api.port ?? null };
        },
        api_token_create: (a) => {
          const t = { id: `tok-${state.api!.tokens.length + 1}`, name: a.name, scopes: a.scopes, createdAt: "2026-12-06T10:00:00Z", lastUsedAt: null };
          state.api!.tokens = [...state.api!.tokens, t];
          state.api!.port ??= 47821;
          return { token: t, secret: "ikt_e2e-secret" };
        },
        api_token_revoke: (a) => {
          state.api!.tokens = state.api!.tokens.filter((t) => t.id !== a.id);
          for (const r of state.api!.requests) if (r.tokenId === a.id && r.state === "pending") r.state = "rejected";
          return null;
        },
        // a remote host keeps its own queue (`remote[hostId].requests`); one with none does not answer
        api_request_list: (a) =>
          queueOf(a)
            .filter((r: any) => !a.state || r.state === a.state)
            .map((r: any) => ({ ...r })),
        api_request_get: (a) => ({ ...queueOf(a).find((r: any) => r.id === a.id) }),
        api_request_approve: (a) => {
          const r = queueOf(a).find((x: any) => x.id === a.id);
          if (r.state !== "pending") throw `request ${r.id} is decided already`;
          if (state.api!.approveError) {
            r.state = "failed";
            throw state.api!.approveError;
          }
          Object.assign(r, { state: "approved", result: r.kind === "run" ? "run-api" : "tk-api" });
          if (r.kind === "note")
            (state.notes ??= []).unshift({
              id: "nt-agent",
              repo: r.body.repo,
              text: r.body.text,
              source: r.tokenId,
              createdAt: r.createdAt,
              updatedAt: r.createdAt,
            });
          return { ...r };
        },
        // how busy each host is (IKE-243): `loads[hostId or "local"]`, with the folders it has; a host with none is an older host
        host_load: (a) => {
          const l = state.loads?.[a.hostId ?? "local"];
          return l ? { headless: l.headless, cwd: a.cwd == null ? null : (l.dirs ?? [a.cwd]).includes(a.cwd) } : null;
        },
        // notes a host keeps for repos (IKE-242); `notes: null` is a host from before them
        note_list: (a) =>
          state.notes === null
            ? null
            : {
                notes: a.repo ? (state.notes ?? []).filter((n: any) => n.repo === a.repo).map((n: any) => ({ ...n })) : [],
                repos: [...new Set((state.notes ?? []).map((n: any) => n.repo))].sort(),
              },
        note_add: (a) => {
          const n = {
            id: `nt-${(state.notes ??= []).length + 1}`,
            repo: a.repo,
            text: a.text,
            source: "desktop",
            createdAt: "2026-12-08T10:00:00Z",
            updatedAt: "2026-12-08T10:00:00Z",
          };
          state.notes.unshift(n);
          return { ...n };
        },
        note_update: (a) => {
          const n = state.notes.find((x: any) => x.id === a.id);
          n.text = a.text;
          return { ...n };
        },
        note_delete: (a) => {
          state.notes = state.notes.filter((x: any) => x.id !== a.id);
          return null;
        },
        api_request_reject: (a) => {
          const r = queueOf(a).find((x: any) => x.id === a.id);
          if (r.state !== "pending") throw `request ${r.id} is decided already`;
          r.state = "rejected";
          return { ...r };
        },
        host_connect: (a) => state.hostConn?.[a.hostId] ?? { state: "connected" },
        host_disconnect: () => null,
        workflow_list: async (a) => {
          // what was there when it was asked: an answer that comes late is an old one
          const list = a.hostId ? (state.remote?.[a.hostId]?.workflows ?? []) : (state.wfWorkflows ?? []);
          if (state.wfListDelayMs) await new Promise((r) => setTimeout(r, state.wfListDelayMs));
          if (state.wfListError) throw state.wfListError;
          return list;
        },
        workflow_delete: async (a) => {
          if (state.wfDeleteError) throw state.wfDeleteError;
          const list = a.hostId ? (state.remote?.[a.hostId]?.workflows ?? []) : (state.wfWorkflows ?? []);
          const i = list.findIndex((w: any) => w.id === a.id);
          if (i < 0) throw "không có quy trình này";
          list.splice(i, 1);
        },
        // V2-8 (26.4): this machine's host only (the board and the dialog send no `hostId`); a plain-string failure for an id the host does not hold
        workflow_get: async (a) => {
          if (state.wfGetDelayMs) await new Promise((r) => setTimeout(r, state.wfGetDelayMs));
          if (state.wfGetError?.[a.id]) throw state.wfGetError[a.id];
          const full = state.wfFull?.[a.id];
          if (full) return clone(full);
          const w = (state.wfWorkflows ?? []).find((x: any) => x.id === a.id);
          if (w) return { id: w.id, name: w.name, description: w.description ?? "", stages: [] };
          throw `no workflow ${a.id}`;
        },
        framework_import: (a) => {
          const into = a.hostId ? ((state.remote ??= {})[a.hostId] ??= { workflows: [], runs: [], gates: [] }) : state;
          // like the host: an extension's workflows stay, and do not count as the user's own
          const key = a.hostId ? "workflows" : "wfWorkflows";
          const kept = (into[key] ?? []).filter((w: any) => w.extension);
          if ((into[key] ?? []).length > kept.length) throw "this host has workflows already";
          // like the forward: a host without `workflow.checks` is not sent a workflow that has stage checks
          const takes = !!state.hostCopies?.[a.hostId ?? "local"]?.stageChecks;
          const sent = a.import.workflows.filter((x: any) => takes || !x.stages.some((g: any) => g.checks?.length));
          into[key] = [...kept, ...sent.map(summaryOf)];
          // V2-6: a fresh host takes the Roles too (22.5); a remote host's Roles are not mocked
          if (!a.hostId) {
            const held = (state.hostRoles ??= []);
            for (const r of a.import.roles) {
              const i = held.findIndex((x: any) => x.id === r.id);
              // a Role the strict decode refuses is kept as sent: this handler served the old specs before the Role types were mocked
              let kept: any;
              try {
                kept = roleOut(r);
              } catch {
                kept = clone(r);
              }
              if (i < 0) held.push(kept);
              else held[i] = kept;
            }
          }
          return { roles: a.import.roles.length, workflows: sent.length };
        },
        // like the host: a list has no stages, but says how far each run got
        wfrun_list: (a) =>
          (runsOf(a) ?? [])
            .filter((r: any) => !a.workflow || r.workflowId === a.workflow)
            .map((r: any) => ({
              ...r,
              stages: [],
              ...(r.stages?.length
                ? { progress: { done: r.stages.filter((s: any) => s.state === "succeeded" || s.passedOver).length, total: r.stages.length } }
                : {}),
            })),
        // a Task's pull request (IKE-199): `review` is what the host reads; a create answers with `reviewMade` or fails with `reviewFail`
        host_review_read: (a) => {
          if (state.reviewFail === "read") throw new Error("not a git repo");
          return { ...state.review, base: a.base ?? state.review?.base ?? null };
        },
        host_review_diff: (a) => `diff --git a/${a.file} b/${a.file}\n@@ -1 +1,2 @@\n one\n+two\n`,
        host_review_pr_create: (a) => {
          // like the host (IKE-273): the address the user saw must come back, or nothing is pushed
          if (state.review?.remote && a.remote !== state.review.remote) throw "the push address changed; look again";
          if (state.reviewFail === "create") {
            state.reviewFail = null;
            state.review = { ...state.review, onBase: false, branch: "ikt/fix-login", stamp: "s2" };
            throw new Error("push failed");
          }
          return state.reviewMade;
        },
        // a copy, as the real IPC makes one: what a cancel changes is seen only by the next read
        task_list: (a) => clone(a.hostId ? (state.remote?.[a.hostId]?.tasks ?? []) : (state.hostTasks ?? [])),
        host_agent_activity: (a) => {
          if (a.hostId && a.hostId !== "local") throw err("not_local", "Việc chỉ có trên host của máy này");
          if (state.hostDown) throw err("no_host", state.hostDown);
          if (!state.agentActivity || state.hostOld) throw err("host_too_old", "this host does not say what its agents do");
          if (state.agentActivityError) throw state.agentActivityError;
          return clone({ agents: state.agentActivity === true ? [] : state.agentActivity.agents });
        },
        task_get: (a) => {
          const task = (a.hostId ? state.remote?.[a.hostId]?.tasks : state.hostTasks)?.find((t: any) => t.id === a.id);
          if (!task) throw `no task ${a.id}`;
          return { task, executions: state.executions?.[`${a.hostId ?? "local"}/${a.id}`] ?? [] };
        },
        wfrun_get: (a) => clone((runsOf(a) ?? []).find((r: any) => r.id === a.id)),
        // V5-3, not on the host yet: the answer of 14.2
        // as 14.2: an unknown node is refused, `whole` answers the input only, `secrets_unread` carries no text
        host_wfrun_node_text: (a) => {
          const graph = (a.hostId ? state.remote?.[a.hostId]?.nodes : state.wfNodes)?.[a.id];
          if (!(runsOf(a) ?? []).some((r: any) => r.id === a.id)) throw err("not_found", `no run ${a.id}`);
          if (!graph) throw err("host_too_old", "this host cannot draw a run");
          if (!graph.nodes.some((n: any) => n.id === a.node)) throw err("not_found", `no node ${a.node} in run ${a.id}`);
          const { whole, ...answer } = ((a.hostId ? state.remote?.[a.hostId]?.texts : state.wfTexts)?.[a.id]?.[a.node] ?? { state: "ok" }) as any;
          if (answer.state !== "ok") return { state: answer.state };
          const { execution, round, attempt } = answer;
          return clone(a.whole ? { state: "ok", execution, round, attempt, input: whole } : answer);
        },
        // V5-8 (15.1): what `wfrun.compare` answers, by the run asked `with`; unset is a host without it
        host_wfrun_compare: (a) => {
          if (![a.id, a.with].every((id) => (runsOf(a) ?? []).some((r: any) => r.id === id))) throw err("not_found", `no run ${a.with}`);
          const answer = (a.hostId ? state.remote?.[a.hostId]?.compare : state.wfCompare)?.[a.with];
          if (!answer) throw err("host_too_old", "this host cannot compare runs");
          return clone(answer);
        },
        host_wfrun_nodes: (a) => {
          const graph = (a.hostId ? state.remote?.[a.hostId]?.nodes : state.wfNodes)?.[a.id];
          if (!(runsOf(a) ?? []).some((r: any) => r.id === a.id)) throw err("not_found", `no run ${a.id}`);
          if (!graph) throw err("host_too_old", "this host cannot draw a run");
          return clone(graph);
        },
        wfrun_start: (a) => {
          if (state.wfrunError && !state.wfrunLost) throw state.wfrunError;
          // V1-5: a start that carries a Việc id is checked as the host does (when `viec.hostRules`), makes a root Lượt giao of its own and links it
          const item = a.start.item as string | undefined;
          const n = (state.wfrunSeq = (state.wfrunSeq ?? 0) + 1);
          if (item) {
            const c = state.viec?.cards.find((x: any) => x.item.id === item);
            if (!c) throw "không có Việc này";
            if (state.viec.hostRules) {
              const st = c.item.status;
              if (!c.item.repo) throw "Việc này chưa có repo: đặt repo trước";
              if (st === "backlog") throw "Việc này đang ở Chờ xếp: chuyển sang Chưa giao trước";
              if (st === "done" || st === "cancelled") throw "Việc này đã đóng: mở lại trước";
            }
          }
          const run = {
            // the first run keeps the ids older specs rely on; later ones are distinct
            id: n === 1 ? "wr-new" : `wr-new-${n}`,
            workflowId: a.start.workflow,
            name: "New run",
            taskId: item ? `tk-w${n}` : "tk-1",
            state: "running",
            ticket: a.start.ticket ?? "",
            ...(item ? { item } : {}),
            createdAt: "2026-12-05T10:00:00Z",
            decidedBy: "desktop",
            trace: {},
            // what the host keeps of how the run was started
            settings: { permissions: a.start.permissions, limits: a.start.limits, model: a.start.model, effort: a.start.effort },
            stages: [],
          };
          if (a.hostId) (((state.remote ??= {})[a.hostId] ??= { workflows: [], runs: [], gates: [] }).runs ??= []).unshift(run);
          else (state.wfRuns ??= []).unshift(run);
          if (item) {
            const c = state.viec.cards.find((x: any) => x.item.id === item);
            c.linked += 1;
            c.newest = { task: run.taskId, state: "running", createdAt: run.createdAt, execution: null, run: { id: run.id, state: "running" } };
            (state.viec.linkOf ??= {})[run.taskId] = item;
          }
          if (state.wfrunLost) throw state.wfrunError ?? "connection lost";
          return run;
        },
        wfrun_delete: (a) => {
          if (a.hostId) state.remote![a.hostId].runs = state.remote![a.hostId].runs.filter((r: any) => r.id !== a.id);
          else state.wfRuns = (state.wfRuns ?? []).filter((r: any) => r.id !== a.id);
          return null;
        },
        // the host's words (src-tauri/src/host/tasks/engine.rs): only a run that is going is cancelled
        wfrun_cancel: (a) => {
          const run = (runsOf(a) ?? []).find((r: any) => r.id === a.id);
          if (run && run.state !== "running") throw `run ${a.id} has ended already (${run.state})`;
          if (run) Object.assign(run, { state: "cancelled", endedAt: new Date().toISOString() });
          return run;
        },
        // the run goes on: what the page shows next is the host's answer, a run that is going again
        wfrun_resume: (a) => {
          const run = (runsOf(a) ?? []).find((r: any) => r.id === a.id);
          if (!run) throw `no run ${a.id}`;
          run.state = "running";
          delete run.endedAt;
          return run;
        },
        wfrun_stage_done: (a) => (runsOf(a) ?? []).find((r: any) => r.id === a.id),
        gate_list: (a) => {
          if (state.gateListError) throw state.gateListError;
          return handlers.gate_list_ok(a);
        },
        gate_list_ok: (a) =>
          // like the host: `task`, `state` and `limit` are honoured, on a list the test writes newest first (IKE-273, IKE-373)
          (a.hostId ? (state.remote?.[a.hostId]?.gates ?? []) : (state.wfGates ?? []))
            .filter((g: any) => !a.task || g.taskId === a.task)
            .filter((g: any) => !a.state || g.state === a.state)
            .slice(0, a.limit ?? undefined),
        gate_decide: (a) => {
          // a gate belongs to one host: the one the page names must be the one that holds it
          const held = a.hostId ? state.remote?.[a.hostId]?.gates : state.wfGates;
          if (!(held ?? []).some((g: any) => g.id === a.id)) throw `no gate ${a.id} on ${a.hostId ?? "this machine"}`;
          // the args are recorded exactly as the page sent them (`calls`); a refusal of a push that changed leaves the gate as it is
          if (state.gateDecideError) throw state.gateDecideError;
          return { id: a.id };
        },
        // IKE-273: the Desktop saves the PR text (and the new branch name) of a pending push gate; the host raises `rev` and the text hash
        gate_push_edit: (a) => {
          const held = a.hostId ? state.remote?.[a.hostId]?.gates : state.wfGates;
          const g = (held ?? []).find((x: any) => x.id === a.id);
          if (!g?.push) throw `no push gate ${a.id}`;
          const branch = g.push.newBranch && a.branch ? a.branch : g.push.branch;
          const rev = g.push.rev + 1;
          g.push = { ...g.push, title: a.title, body: a.body ?? "", branch, rev, textHash: `th-${rev}` };
          return g;
        },
        // the host answers at once with the gate as it is; what the retry does arrives later as `gate.updated` / `gate.pushed`
        gate_push_retry: (a) => {
          const held = a.hostId ? state.remote?.[a.hostId]?.gates : state.wfGates;
          const g = (held ?? []).find((x: any) => x.id === a.id);
          if (!g?.push) throw `no push gate ${a.id}`;
          return g;
        },
        pty_attach: () => {
          if (state.hostDown) throw state.hostDown;
          return { fromSeq: 0, truncated: state.hostTruncated ?? false, nextSeq: 0 };
        },
        pty_detach: () => null,
        pty_seen: () => {
          if ((state.seenRefusals ?? 0) > 0) {
            state.seenRefusals--;
            throw "no answer from the host";
          }
          return null;
        },
        quit_app: () => null,
        host_recover: () => {
          if (state.recoverError) throw { reason: state.recoverError, retry: state.recoverRetry ?? true };
          return null;
        },
        task_create: (a) => {
          if (state.taskCreateError) throw state.taskCreateError;
          // a Task made for a host is in that host's list afterwards; the first one keeps the id older specs rely on, later ones are distinct
          const seq = (state.taskSeq = (state.taskSeq ?? 0) + 1);
          const task = {
            id: `tk-${String(seq).padStart(12, "0")}`,
            title: a.title,
            prompt: a.prompt,
            cwd: a.cwd,
            repo: a.repo ?? null,
            desired: "active",
            observed: "new",
            createdAt: "2026-12-06T14:00:00Z",
            updatedAt: "2026-12-06T14:00:00Z",
            legacy: null,
            decidedBy: "desktop",
          };
          (state.madeTasks ??= {})[task.id] = task;
          if (a.hostId) ((state.remote ??= {})[a.hostId] ??= { workflows: [], runs: [], gates: [] }).tasks = [task, ...(state.remote[a.hostId].tasks ?? [])];
          else if (a.legacy === undefined) state.hostTasks = [task, ...(state.hostTasks ?? [])];
          return task;
        },
        // the limit of runs (V3-4), from the host's code: `host/tasks/places.rs` and `pty_host.rs`
        host_place_list: (a) => {
          const p = placesOf(a);
          if (p.error) throw p.error;
          return clone({ limit: p.limit, going: p.going ?? 0, waiting: p.waiting ?? [], removed: p.removed ?? [] });
        },
        host_place_limit: (a) => {
          // Tauri refuses a call that names no `limit`; only `null` clears it
          if (a.limit === undefined) throw "invalid args `limit` for command `host_place_limit`: command host_place_limit missing required key limit";
          const p = placesOf(a);
          if (a.limit !== null && !(Number.isInteger(a.limit) && a.limit >= 1 && a.limit <= 64)) throw err("invalid_args", "giới hạn lần chạy là từ 1 đến 64");
          if (a.limit === null) delete p.limit;
          else p.limit = a.limit;
          return null;
        },
        host_place_cancel: (a) => {
          if (!unplace(placesOf(a), (w) => w.request === a.id)) throw err("not_found", "không có lần chạy đang chờ này");
          return null;
        },
        // the record of a run (V3-7), from the host's code: `host/tasks/transcripts.rs`
        host_transcript_get: (a) => {
          if (typeof a.execution !== "string") throw "invalid args `execution` for command `host_transcript_get`: missing required key execution";
          const run = recordsOf(a).runs?.[a.execution];
          if (!run) throw err("not_found", "không có lần chạy này");
          const after = a.after ?? 0;
          if (!Number.isInteger(after) || after < 0) throw err("invalid_args", "`after` là một số nguyên từ 0");
          if (run.state === "none") return clone({ state: "none", reason: run.reason, entries: [] });
          const rest = (run.entries ?? []).filter((e: any) => e.n > after);
          const page = rest.slice(0, run.page ?? rest.length);
          return clone({ state: run.state, entries: page, next: page.length < rest.length ? page[page.length - 1].n : undefined });
        },
        host_transcript_keep: (a) => {
          const r = recordsOf(a);
          // Tauri reads `keep: null` as not given: the setting is read and nothing changes
          if (a.keep === undefined || a.keep === null) return { keep: r.keep ?? true };
          if (typeof a.keep !== "boolean") throw err("invalid_args", "`keep` là true hoặc false");
          r.keep = a.keep;
          if (a.keep) return { keep: true };
          for (const id of Object.keys(r.runs ?? {})) r.runs![id] = { state: "none", reason: "removed" };
          return r.left ? { keep: false, left: r.left } : { keep: false };
        },
        execution_run: (a) => {
          if (state.runError && !state.runLost) throw state.runError;
          // the host's own order: a Task that waits is refused to any start; the place comes last, and only a headless run takes one.
          // Not mocked: the order of the line. The real host makes a new start wait behind a waiting one even with a place free.
          const places = !a.hostId && state.hostOld ? undefined : state.places?.[a.hostId ?? "local"];
          if (places?.waiting?.some((w) => w.request !== undefined && w.task === a.task)) throw "Task này đang chờ chỗ chạy";
          if (places?.limit && (a.mode ?? "headless") === "headless" && (places.going ?? 0) >= places.limit) {
            const tasks = a.hostId ? state.remote?.[a.hostId]?.tasks : state.hostTasks;
            const task = tasks?.find((x: any) => x.id === a.task) ?? state.madeTasks?.[a.task];
            // only an owner's start of a plain Task is kept: not a step, and with no prompt or account of its own (a remote start sheds the account)
            const kept = a.canWait && !task?.run && !task?.plan && a.prompt === undefined && (a.hostId || a.account === undefined);
            if (!kept) throw `host đang chạy đủ ${places.limit} lần chạy`;
            const waiting = { task: a.task, request: `rq-${(state.placeSeq = (state.placeSeq ?? 0) + 1)}`, askedAt: new Date().toISOString() };
            places.waiting = [...(places.waiting ?? []), waiting];
            if (state.runLost) throw state.runError ?? "connection lost";
            return { waiting: clone(waiting) };
          }
          const n = (state.execSeq = (state.execSeq ?? 0) + 1);
          const id = `ex-${n}`;
          // V1-5: the card of the Việc this Lượt giao is linked to says it is starting
          const c = state.viec?.cards.find((x: any) => x.item.id === state.viec.linkOf?.[a.task]);
          if (c) {
            c.newest = {
              task: a.task,
              state: "running",
              createdAt: "2026-12-13T10:00:00Z",
              execution: {
                id,
                attempt: 1,
                observed: "starting",
                outcome: null,
                runPhase: null,
                failure: null,
                startedAt: "2026-12-13T10:00:00Z",
                endedAt: null,
              },
              run: null,
            };
          }
          if (state.runLost) throw state.runError ?? "connection lost";
          return { id };
        },
        task_cancel: (a) => {
          if (state.cancelError) throw state.cancelError;
          // each host holds its own Tasks: the same id on another host is another Task
          const t = a.hostId
            ? (state.remote?.[a.hostId]?.tasks ?? []).find((x: any) => x.id === a.id)
            : ((state.hostTasks ?? []).find((x: any) => x.id === a.id) ?? state.madeTasks?.[a.id]);
          // V3-4: the Task's waiting start goes first; a succeeded Task it ran again is then left as it is, and the answer is a success
          const places = state.places?.[a.hostId ?? "local"];
          const waited = !!places && !t?.run && !t?.plan && unplace(places, (w) => w.task === a.id);
          // the host's words (src-tauri/src/host/tasks.rs): a Task whose run ended with success stays as it is
          if (t?.observed === "succeeded") {
            if (waited) return null;
            throw state.lang === "en" ? "this Task has ended with success, so it is not cancelled" : "Task này đã kết thúc thành công nên không hủy được";
          }
          if (t) Object.assign(t, { desired: "cancelled", observed: "cancelled", updatedAt: new Date().toISOString() });
          return null;
        },
        plan_list: (a) =>
          (state.plans?.[a.hostId ?? "local"] ?? [])
            .filter((p: any) => (a.task === undefined || p.taskId === a.task) && (!a.state || p.state === a.state))
            .map((p: any) => ({ ...p, steps: undefined })),
        plan_get: (a) => clone((state.plans?.[a.hostId ?? "local"] ?? []).find((p: any) => p.id === a.id)),
        plan_propose: () => ({ id: "ex-plan" }),
        plan_decide: (a) => {
          const p = (state.plans?.[a.hostId ?? "local"] ?? []).find((x: any) => x.id === a.id);
          p.state = a.approve ? "approved" : "cancelled";
          return p;
        },
        plan_cancel: (a) => {
          const p = (state.plans?.[a.hostId ?? "local"] ?? []).find((x: any) => x.id === a.id);
          // the host's words (src-tauri/src/host/tasks/orchestrator.rs)
          if (!p) throw `no plan ${a.id}`;
          if (!["proposed", "approved", "running"].includes(p.state)) throw `plan ${a.id} has ended already (${p.state})`;
          p.state = "cancelled";
          return p;
        },
        "plugin:dialog|open": () => (state.pickFolder === null ? null : (state.pickFolder ?? state.repo ?? "/r/app")),
        "plugin:opener|open_url": () => null,
        "plugin:app|version": () => "0.0.1",
        "plugin:updater|check": () => {
          if (state.updateCheckFails) throw "offline";
          return state.update && { rid: 7, currentVersion: "0.0.1", version: state.update.version, date: null, body: state.update.body ?? "", rawJson: {} };
        },
        "plugin:updater|download_and_install": async (a) => {
          if (state.updateDownloadFails) throw "connection lost";
          send(a.onEvent, 0, { event: "Started", data: { contentLength: 1000 } });
          send(a.onEvent, 1, { event: "Progress", data: { chunkLength: 400 } });
          await gate;
          send(a.onEvent, 2, { event: "Progress", data: { chunkLength: 600 } });
          send(a.onEvent, 3, { event: "Finished" });
          return null;
        },
        "plugin:resources|close": () => null,
        "plugin:window|destroy": () => null,
        "plugin:window|set_cursor_grab": () => {
          if ((state as any).noGrab) throw new Error("cursor grab refused");
          return null;
        },
        "plugin:window|set_cursor_visible": () => null,
        "plugin:process|restart": () => null,
        "plugin:event|listen": (a) => {
          (listeners[a.event] ??= []).push(a.handler);
          return a.handler;
        },
        "plugin:event|unlisten": (a) => {
          listeners[a.event] = (listeners[a.event] ?? []).filter((id) => id !== a.eventId);
          return null;
        },
      };

      // The notification plugin sends through window.Notification. Record what the app asks for.
      w.Notification = class {
        static permission = "granted";
        constructor(title: string, options: any = {}) {
          calls.push({ cmd: "notification", args: { title, ...options } });
        }
      };
      w.__fake = {
        calls,
        state,
        emit,
        pushChecks,
        repoIdOf,
        finishDownload: release,
        sent,
        clipboardWrites,
        releaseConfig: () => ((state.holdConfig = false), releaseConfig()),
        releaseHost: () => ((state.holdHost = false), releaseHost()),
        releaseFolders: () => ((state.heldFolders = []), releaseFolders()),
      };
      w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      w.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
        transformCallback(cb: (d: any) => void, once?: boolean) {
          const id = nextCb++;
          callbacks[id] = (d) => {
            if (once) delete callbacks[id];
            cb(d);
          };
          return id;
        },
        unregisterCallback(id: number) {
          delete callbacks[id];
        },
        convertFileSrc: (p: string) => p,
        async invoke(cmd: string, args: any = {}, options?: { headers?: Record<string, string> }) {
          lastOptions = options;
          calls.push({ cmd, args });
          const handler = handlers[cmd];
          if (!handler) throw `unmocked command: ${cmd}`;
          // V3-1 (4.5.4): read at each call, so a test sets a fault while the app runs; a faulted call is recorded too
          const faults = state.hostFault?.[args?.hostId ?? "local"];
          const fault = faults?.[cmd] ?? (args?.hostId ? faults?.["*"] : undefined);
          if (fault?.never) return new Promise(() => {});
          if (fault?.delayMs) await new Promise((r) => setTimeout(r, fault.delayMs));
          if (fault?.error) throw fault.error;
          return handler(args);
        },
      };
    },
    { ...fake, checkShapes: CHECK_SHAPES } as Fake,
  );
}

/**
 * A stage gate with a `push` payload (IKE-273, spec 8.2), pending by default, of run `wr-1`, stage `ship`.
 * `push` overrides the payload, the rest overrides the gate. The address is already redacted, as the host sends it.
 */
export function stagePushGate(over: Record<string, any> = {}, push: Record<string, any> = {}) {
  return {
    id: "gt-1",
    taskId: "tk-1",
    kind: "stage",
    state: "pending",
    execution: null,
    createdAt: "2026-12-10T10:00:00Z",
    decidedAt: null,
    decidedBy: null,
    run: "wr-1",
    stage: "ship",
    label: "Push",
    push: {
      remote: "https://github.com/acme/app.git",
      branch: "ikt/fix-login",
      newBranch: false,
      base: "origin/main",
      head: "abc1234def5678abc1234def5678abc1234def56",
      stamp: "stamp-1",
      textHash: "th-0",
      rev: 0,
      commits: [
        { hash: "abc1234", subject: "Fix the login redirect", author: "Ana" },
        { hash: "bcd2345", subject: "Add a login test", author: "Ben" },
        { hash: "cde3456", subject: "Rename the helper", author: "Ana" },
      ],
      total: 60,
      paths: [
        { path: ".github/workflows/ci.yml", committed: true, uncommitted: false, ci: true },
        { path: "src/login.ts", committed: true, uncommitted: true, ci: false },
      ],
      pathsTotal: 75,
      added: 12,
      removed: 3,
      ci: true,
      title: "Fix login",
      body: "The login page now redirects.",
      pushing: false,
      ...push,
    },
    ...over,
  };
}

/** Calls made so far to `cmd`. */
export function callsTo(page: Page, cmd: string): Promise<Call[]> {
  return page.evaluate((c) => (window as any).__fake.calls.filter((x: any) => x.cmd === c), cmd);
}

/** Sends a Rust-side event to the app. */
export function emit(page: Page, event: string, payload: unknown = null) {
  return page.evaluate(([e, p]) => (window as any).__fake.emit(e, p), [event, payload] as const);
}

/** V4-3: the host tells that the checks of `folder` changed. */
export function pushChecks(page: Page, folder: string, hostId: string | null = null) {
  return page.evaluate(([f, h]) => (window as any).__fake.pushChecks(f, h), [folder, hostId] as const);
}

/** Changes fake data while the app runs. */
export function setFake(page: Page, patch: Fake) {
  return page.evaluate((p) => Object.assign((window as any).__fake.state, p), patch);
}

/** Merges `patch` into the fake's `viec` (`setFake` would replace the whole object). */
export function setViec(page: Page, patch: Partial<NonNullable<Fake["viec"]>>) {
  return page.evaluate((p) => Object.assign(((window as any).__fake.state.viec ??= { cards: [] }), p), patch);
}

/** Lets a held `load_config` (`holdConfig`) answer. */
export function releaseConfig(page: Page) {
  return page.evaluate(() => (window as any).__fake.releaseConfig());
}

/** Lets a held `host_status` (`holdHost`) answer, from the fake data of that moment. */
export function releaseHost(page: Page) {
  return page.evaluate(() => (window as any).__fake.releaseHost());
}

/** Lets a held update download finish. */
export function finishDownload(page: Page) {
  return page.evaluate(() => (window as any).__fake.finishDownload());
}

/** Lets the held `repo_id_of_folder` calls (`heldFolders`) answer. */
export function releaseFolders(page: Page) {
  return page.evaluate(() => (window as any).__fake.releaseFolders());
}

/** From now on the bridge refuses, with `message`, each `cmd` call that names `arg`; `null` answers them again. */
export function refuseCalls(page: Page, cmd: string, arg: string, message: string | null) {
  return page.evaluate(
    ([cmd, arg, message]) => {
      const w = window as any;
      if (!w.__refused) {
        w.__refused = {};
        const invoke = w.__TAURI_INTERNALS__.invoke;
        w.__TAURI_INTERNALS__.invoke = (c: string, a: any, o: any) => {
          const hit = Object.entries(w.__refused).find(([key, m]) => m !== null && key.split(" ")[0] === c && a?.[key.split(" ")[1]] !== undefined);
          return hit ? Promise.reject(hit[1]) : invoke(c, a, o);
        };
      }
      w.__refused[`${cmd} ${arg}`] = message;
    },
    [cmd, arg, message] as const,
  );
}
