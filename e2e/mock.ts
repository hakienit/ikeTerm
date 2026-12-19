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
  remote?: Record<string, { workflows: any[]; runs: any[]; gates: any[]; tasks?: any[] }>;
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
  pickFolder?: string;
  /** worktree path -> diff size, the shape of `worktree_diffstat`. */
  diffstat?: Record<string, { files: number; added: number; removed: number }>;
  /** worktree path -> result of the compare command. */
  checks?: Record<string, { ok: boolean; timedOut: boolean; tail: string }>;
  worktrees?: { path: string; branch: string | null; isMain: boolean }[];
  /** pty pid -> session info, the shape of `agent_status`. */
  agents?: Record<number, { status: string; waitingFor?: string; sessionId: string | null; name: string | null; lastActivity?: number }>;
  worktreeStatus?: Record<string, { changed: number; ahead: number | null; behind: number | null }>;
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
  branches?: { current: string | null; local: string[]; merging: boolean };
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
  /** The runs the host holds, with their stages (`wfrun_list` leaves the stages out, like the host). */
  wfRuns?: any[];
  /** What `gate_list` returns. */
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
  /** What `bot_ask` answers (Phase 7, B1): the object of the schema, or a string it throws. */
  botAnswer?: any;
  /** Why `host_status` says there is no host (it could not start). */
  hostDown?: string | null;
  /** Extensions each host has, by host id (`local` for this machine); `extension_read` answers from `extPackages` by path. */
  extensions?: Record<string, any[]>;
  extPackages?: Record<string, any>;
  /** Installed Claude plugins that are extensions too. */
  extPlugins?: { id: string; version: string; path: string }[];
  extPanels?: Record<string, any>;
  /** Why `host_recover` fails. */
  recoverError?: string;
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
    /** ItemCard[]: `host_item_board { status?, limit = 50, before? }` answers the cards of that status, in array order, after the card `before`. V1-8: a card may hold `ruleRefused` (a reason word of `RuleReason`), passed through as it is. */
    cards: any[];
    /** Every board and list page is cut after this many cards, with `next` = the last id. */
    cut?: number;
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
export async function installTauri(page: Page, fake: Fake = {}) {
  await page.addInitScript((initial) => {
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
    const err = (code: string, message: string) => ({ code, message });
    /** What a `host_item_*` or `host_audit_*` call meets before its own answer: no caps, then down, internal, null, fail (each fail key is used once). */
    const viecGate = (cmd: string, status?: string): "null" | undefined => {
      const v = state.viec;
      if (!v) {
        if (cmd === "host_item_board" || cmd === "host_item_detail" || cmd === "host_item_events") return "null";
        throw err("host_too_old", "this host has no work items");
      }
      if (v.down) throw err(v.down, `host is ${v.down}`);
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
      return { item: clone(card.item) };
    };
    /** A page of the cards of one status after `before`, as the board and the list slice it. */
    const viecPage = (a: any) => {
      const v = state.viec;
      const all = v.cards.filter((c: any) => !a.status || c.item.status === a.status);
      const from = a.before ? all.findIndex((c: any) => c.item.id === a.before) + 1 : 0;
      const rest = a.before && from === 0 ? [] : all.slice(from);
      const size = Math.min(a.limit ?? 50, v.cut ?? Infinity);
      const page = rest.slice(0, size);
      return { page, next: v.cut !== undefined && rest.length > size ? page[page.length - 1].item.id : undefined };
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
        const lean = page.map((c: any) => ({ ...c, item: { ...c.item, description: "", criteria: "" } }));
        return clone({ cards: lean, ...(next ? { next } : {}) });
      },
      host_item_list: (a) => {
        viecGate("host_item_list");
        const { page, next } = viecPage(A(a));
        return clone({ items: page.map((c: any) => c.item), ...(next ? { next } : {}) });
      },
      host_item_get: async (a) => {
        viecGate("host_item_get");
        const answer = { item: { ...clone(cardOf(A(a).id).item), ...clone(state.viec.getPatch?.[A(a).id] ?? {}) } };
        if (state.viec.getDelayMs) await new Promise((r) => setTimeout(r, state.viec.getDelayMs));
        return answer;
      },
      host_item_detail: async (a) => {
        if (viecGate("host_item_detail") === "null") return null;
        const answer = clone(detailOf(A(a).id));
        if (state.viec.detailDelayMs) await new Promise((r) => setTimeout(r, state.viec.detailDelayMs));
        return answer;
      },
      host_item_events: (a) => {
        if (viecGate("host_item_events") === "null") return null;
        const { page, next } = rowsPage(state.viec.events?.[A(a).item] ?? [], "seq", A(a));
        return clone({ events: page, ...(next !== undefined ? { next } : {}) });
      },
      host_item_create: (a) => {
        viecGate("host_item_create");
        const f = A(a);
        const n = ++viecSeq;
        const now = "2026-12-13T10:00:00Z";
        const item = {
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
          assignee: f.assignee ?? null,
          source: f.source ? { tracker: f.source.tracker, key: f.source.key, url: f.source.url ?? null } : null,
          blocked: false,
          blockedReason: null,
          repo: f.repo ?? null,
          repoId: f.repo ?? null,
          decidedBy: "desktop",
          deciderId: "d1",
          decidedAt: now,
          createdAt: now,
          updatedAt: now,
        };
        const card = { item, newest: null, linked: 0, needsYou: false, why: [], cost: { usd: 0, runs: 0, costed: 0, pruned: 0 }, pr: null };
        state.viec.cards.push(card);
        return { item: clone(item) };
      },
      host_item_edit: (a) => {
        viecGate("host_item_edit");
        const { id, clear, ...f } = A(a);
        const card = cardOf(id);
        for (const [k, val] of Object.entries(f)) {
          card.item[k] = k === "source" && val ? { tracker: (val as any).tracker, key: (val as any).key, url: (val as any).url ?? null } : val;
        }
        for (const k of clear ?? []) card.item[k] = null;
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
      host_item_close: (a) => {
        viecGate("host_item_close");
        const card = cardOf(A(a).id);
        card.item.status = "done";
        card.item.rev += 1;
        return touched(card);
      },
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
      if (r.state === "armed" && r.approvedBody === undefined) r.approvedBody = ruleBody(r);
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
        out.state = state.rulesStopped ? "stopped" : "armed";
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
      host_column_rule_list: (a) => {
        if (!state.columnRules) return null;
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
    };
    let releaseConfig: () => void = () => {};
    const configGate = new Promise<void>((resolve) => (releaseConfig = resolve));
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
    const OLD_HOST_ROLES = "host này chưa hỗ trợ workflow (vai trò, quy trình, lần chạy); dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới";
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
    const ROLE_KEYS = ["id", "name", "summary", "instruction", "model", "effort", "mcp", "avoidMcp", "inputs", "outputs", "done", "keys", "skills", "builtin"];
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
    const handlers: Record<string, (args: any) => unknown> = {
      ...viecHandlers,
      ...ruleHandlers,
      ...agentDefHandlers,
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
          md: "# Tạo lại flow\n\n![sơ đồ](img/flow.png)\n\nĐọc `gates.yaml`.\n\n| Gate | Ai duyệt |\n| --- | --- |\n| schema | CI |\n\n<script>window.__pwned = 1</script>\n\n[web](https://example.com/x)\n",
          ts: Array.from({ length: 30 }, (_, i) => `const line${i + 1} = ${i + 1};`).join("\n"),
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
      repo_root: (a) => a.path,
      worktree_list: () => state.worktrees,
      // the primary worktree caught up with its upstream: two commits, as Rust's fast-forward reports
      primary_sync: (a) => ((state.synced = [...(state.synced ?? []), a.path]), { branch: "main", pulled: 2 }),
      worktree_add: (a) => {
        if (state.worktreeError) throw state.worktreeError;
        const wt = { path: `/w/app/${a.name}`, branch: a.branch, isMain: false };
        state.worktrees = [...state.worktrees, wt];
        return wt;
      },
      branch_rename: (a) => {
        state.worktrees = state.worktrees.map((w: any) => (w.branch === a.from ? { ...w, branch: a.to } : w));
        return a.to;
      },
      worktree_check: () => ({ dirty: state.dirty, unpushed: false }),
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
      worktree_changes: async () => {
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
        return "abc1234";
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
      git_blame: (a) => state.blames?.[a.file] ?? { lines: [], commits: {} },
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
      git_fetch: () => {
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
      file_diff: (a) => state.diffs[a.file] ?? "",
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
      library_list: (a) => state.library?.[a.scope === "global" ? "global" : a.scope === "iketerm" ? "iketerm" : a.repo] ?? { items: [], orchestration: null },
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
      set_lang: () => null,
      set_dock_icon: () => null,
      tab_usage: (a) => Object.fromEntries(a.pids.filter((p: number) => state.tabUsage[p]).map((p: number) => [p, state.tabUsage[p]])),
      shell_info: (a) => Object.fromEntries(a.pids.filter((p: number) => state.shellInfo[p]).map((p: number) => [p, state.shellInfo[p]])),
      session_search: (a) => state.sessionHits.filter((h: any) => a.sessionIds.includes(h.sessionId) && a.query.trim().length >= 3),
      usage_query: () => state.usage,
      ask_claude: () => state.askAnswer,
      cancel_claude: () => null,
      pty_spawn: (a) => {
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
        return {
          mode: state.hostDown ? "down" : "host",
          pid: state.hostDown ? null : 4242,
          lost: false,
          reason: state.hostDown ?? null,
          workflows: state.hostWorkflows ?? false,
          itemStart: !!state.hostItemStart,
          columnRules: state.hostDown ? null : (state.columnRules ?? false),
          api: !!state.api,
          sessions: state.hostSessions ?? [],
        };
      },
      bot_ask: () => {
        if (typeof state.botAnswer === "string") throw state.botAnswer;
        return state.botAnswer ?? { reply: "", actions: [] };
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
        if (a.profile.voice && !a.profile.voice.whisper.startsWith("/")) throw "whisper-cli, the model and ffmpeg are absolute paths of files on this machine";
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
      eval_stats: (a) =>
        state.evals === null ? null : { since: "2026-11-08T00:00:00Z", oldest: state.evals?.oldest ?? null, groups: state.evals?.[a.by] ?? [] },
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
        d.keys = a.accept ? d.keys.map((k) => (k.publicKey === a.publicKey ? { ...k, accepted: true } : k)) : d.keys.filter((k) => k.publicKey !== a.publicKey);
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
        if (state.wfListDelayMs) await new Promise((r) => setTimeout(r, state.wfListDelayMs));
        if (state.wfListError) throw state.wfListError;
        return a.hostId ? (state.remote?.[a.hostId]?.workflows ?? []) : (state.wfWorkflows ?? []);
      },
      framework_import: (a) => {
        const into = a.hostId ? ((state.remote ??= {})[a.hostId] ??= { workflows: [], runs: [], gates: [] }) : state;
        // like the host: an extension's workflows stay, and do not count as the user's own
        const key = a.hostId ? "workflows" : "wfWorkflows";
        const kept = (into[key] ?? []).filter((w: any) => w.extension);
        if ((into[key] ?? []).length > kept.length) throw "this host has workflows already";
        into[key] = [
          ...kept,
          ...a.import.workflows.map((x: any) => ({
            id: x.id,
            name: x.name,
            description: x.description ?? "",
            stages: x.stages.length,
            steps: x.stages.reduce((n: number, g: any) => n + g.steps.length, 0),
            builtin: !!x.builtin,
          })),
        ];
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
        return { roles: a.import.roles.length, workflows: a.import.workflows.length };
      },
      // like the host: a list has no stages, but says how far each run got
      wfrun_list: (a) =>
        (runsOf(a) ?? []).map((r: any) => ({
          ...r,
          stages: [],
          ...(r.stages?.length ? { progress: { done: r.stages.filter((s: any) => s.state === "succeeded").length, total: r.stages.length } } : {}),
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
      task_list: (a) => (a.hostId ? (state.remote?.[a.hostId]?.tasks ?? []) : (state.hostTasks ?? [])),
      task_get: (a) => {
        const task = (a.hostId ? state.remote?.[a.hostId]?.tasks : state.hostTasks)?.find((t: any) => t.id === a.id);
        if (!task) throw `no task ${a.id}`;
        return { task, executions: state.executions?.[`${a.hostId ?? "local"}/${a.id}`] ?? [] };
      },
      wfrun_get: (a) => (runsOf(a) ?? []).find((r: any) => r.id === a.id),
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
      wfrun_cancel: (a) => (runsOf(a) ?? []).find((r: any) => r.id === a.id),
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
        // like the host: a `state` filter and a `limit` are honoured (IKE-273 reads the pending and the approved gates apart)
        (a.hostId ? (state.remote?.[a.hostId]?.gates ?? []) : (state.wfGates ?? []))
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
      pty_attach: () => ({ fromSeq: 0, truncated: state.hostTruncated ?? false, nextSeq: 0 }),
      pty_detach: () => null,
      quit_app: () => null,
      host_recover: () => {
        if (state.recoverError) throw state.recoverError;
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
      execution_run: (a) => {
        if (state.runError && !state.runLost) throw state.runError;
        const n = (state.execSeq = (state.execSeq ?? 0) + 1);
        const id = `ex-${n}`;
        // V1-5: the card of the Việc this Lượt giao is linked to says it is starting
        const c = state.viec?.cards.find((x: any) => x.item.id === state.viec.linkOf?.[a.task]);
        if (c) {
          c.newest = {
            task: a.task,
            state: "running",
            createdAt: "2026-12-13T10:00:00Z",
            execution: { id, attempt: 1, observed: "starting", outcome: null, runPhase: null, failure: null, startedAt: "2026-12-13T10:00:00Z", endedAt: null },
            run: null,
          };
        }
        if (state.runLost) throw state.runError ?? "connection lost";
        return { id };
      },
      task_cancel: (a) => {
        if (state.cancelError) throw state.cancelError;
        const t = (state.hostTasks ?? []).find((x: any) => x.id === a.id) ?? state.madeTasks?.[a.id];
        if (t) Object.assign(t, { desired: "cancelled", observed: "cancelled" });
        return null;
      },
      plan_list: (a) => (state.plans?.[a.hostId ?? "local"] ?? []).filter((p: any) => p.taskId === a.task).map((p: any) => ({ ...p, steps: undefined })),
      plan_get: (a) => (state.plans?.[a.hostId ?? "local"] ?? []).find((p: any) => p.id === a.id),
      plan_propose: () => ({ id: "ex-plan" }),
      plan_decide: (a) => {
        const p = (state.plans?.[a.hostId ?? "local"] ?? []).find((x: any) => x.id === a.id);
        p.state = a.approve ? "approved" : "cancelled";
        return p;
      },
      plan_cancel: (a) => {
        const p = (state.plans?.[a.hostId ?? "local"] ?? []).find((x: any) => x.id === a.id);
        p.state = "cancelled";
        return p;
      },
      "plugin:dialog|open": () => state.pickFolder ?? state.repo ?? "/r/app",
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
    w.__fake = { calls, state, emit, finishDownload: release, sent, clipboardWrites, releaseConfig: () => ((state.holdConfig = false), releaseConfig()) };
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
        return handler(args);
      },
    };
  }, fake);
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

/** Lets a held update download finish. */
export function finishDownload(page: Page) {
  return page.evaluate(() => (window as any).__fake.finishDownload());
}
