export type Preset = { name: string; command: string[] };

export type Tab = {
  id: string;
  title: string;
  command: string[];
  /** Repo root the tab belongs to, or null for a tab outside any repo. */
  repo: string | null;
  /** Worktree directory the tab runs in. Null means the repo root itself. */
  cwd: string | null;
  /** Process id of the PTY child. For a `claude` tab it is also the pid in ~/.claude/sessions. */
  pid: number | null;
  /** The process ended. The pane stays open with a reopen button. */
  exited: boolean;
  /** With `exited`: its process never started (no host, a refused spawn). It is still saved, and tried again at the next start. */
  failed?: boolean;
  /** The terminal runs in the ikeTerm host and already existed when the app opened: attach to it instead of starting one. `ended` when it had finished by then, so its last output shows and the reopen button starts it again. */
  host?: "live" | "ended";
  /** Bumped on reopen, so the terminal remounts and spawns again. */
  run: number;
  /** What the conversation is about, from the title Claude Code sets on the terminal. Null until the first prompt. */
  topic?: string | null;
  /** Order of creation. Numbers like "(2)" follow it, so moving a pane does not swap them. */
  seq?: number;
  /** A name the user typed. It wins over the automatic name. */
  name?: string | null;
  /** CLAUDE_CONFIG_DIR of the Claude account the tab runs with. Unset is the system account (~/.claude). */
  configDir?: string | null;
  /** The account that owns the tab's conversation (its config dir, null for the system one). `--resume` only within it. */
  account?: string | null;
  /** The user turned off desktop notifications for this tab. */
  muted?: boolean;
  /** The host was told to stop this tab's terminal and has not yet confirmed that the process is gone. */
  stopping?: boolean;
  /** Last Claude session seen in the tab. Kept after the process exits, so Reopen resumes that conversation. */
  sessionId?: string | null;
  /**
   * The Claude Code background session this Shell tab shows through `claude attach`. The attach process writes no session
   * file, so the tab takes its status from the background session's own pid. After the user leaves attach the tab is a plain
   * shell: it is never a target of prompts the app sends by itself.
   */
  attach?: { id: string; pid: number | null; sessionId: string; /** The `run` the attach command was typed for. */ sentRun?: number };
};

/** What a Shell tab shows: its folder now (`~` for home) and the command in the foreground, null at the prompt. */
export type ShellInfo = { cwd: string | null; command: string | null };

/** CPU in percent of one core and resident memory, summed over a tab's process tree. */
export type TabUsage = { cpu: number; rssKb: number };

/** A saved prompt. The Quick actions panel adds how it goes out, an icon, and the repo it belongs to. */
export type Snippet = {
  name: string;
  text: string;
  /** "send" submits it (queued while the agent works); "type" or missing types it and leaves Enter to you. */
  mode?: "send" | "type";
  icon?: string;
  /** A repo path: the action shows only for that repo's tabs. Missing: every repo. */
  scope?: string;
};

export type Worktree = { path: string; branch: string | null; isMain: boolean; prunable: boolean };

/** `staged`: in the index. `unstaged`: the working tree differs from the index. A file staged and edited again is both. */
/** Local branches of a worktree. `current` is null on a detached HEAD. `merging`: a merge waits for a commit or an abort. */
export type Branches = {
  current: string | null;
  local: string[];
  merging: boolean;
  /** A rebase stopped (on conflicts, or to edit) and waits for continue, skip or abort. */
  rebasing: boolean;
  /** The branch it tracks, like `origin/main`; null before the first push. */
  upstream: string | null;
  /** Commits only here, and only on the upstream, as of the last fetch; null without an upstream. */
  ahead: number | null;
  behind: number | null;
};

export type Change = { path: string; status: string; staged: boolean; unstaged: boolean };

/** `submodules`: a submodule is checked out there, which ikeTerm does not look into. Absent on an older host: false. */
export type WorktreeState = { dirty: boolean; unpushed: boolean; submodules?: boolean };

export type DiffStat = { files: number; added: number; removed: number };

export type CheckResult = { ok: boolean; timedOut: boolean; tail: string };

/** A Claude account from `claude_accounts`: the system one (~/.claude) or a profile ikeTerm keeps. */
/** A window of the usage endpoint: share used and when it resets. */
export type QuotaWindow = { usedPercent: number; resetsAt: string | null };
/** What `account_quotas` returns: each account, and seconds until a refresh is allowed again. */
export type Quotas = { accounts: AccountQuota[]; refreshInSecs: number; ageSecs: number };
/** Quota of one account from `account_quotas`. `status` is ok, expired, unreadable or error. */
export type AccountQuota = {
  configDir: string;
  status: "ok" | "expired" | "unreadable" | "error";
  quota: {
    fiveHour: QuotaWindow | null;
    sevenDay: QuotaWindow | null;
    scoped: { name: string; window: QuotaWindow }[];
    /** Reset bank grants; empty when the account has no resets. */
    resets: { label: string | null; left: number; total: number; endsAt: string | null }[];
  } | null;
};

export type ClaudeAccount = { id: string; source: "system" | "iketerm"; configDir: string; email: string | null; active: boolean };

/** What the ikeTerm host says of one of its terminals (`host_status`). */
export type HostSession = {
  session: string;
  pid: number | null;
  desired: "running" | "stopped";
  observed: "starting" | "running" | "exited" | "unknown";
  argv: string[];
  cwd: string | null;
};
/** Why there is no host, as `host_recover` rejects; `retry` is false for a refusal, which no further try can change. */
export type HostDown = { reason: string; retry: boolean };

export type HostStatus = {
  mode: "host" | "down";
  pid: number | null;
  lost: boolean;
  reason: string | null;
  /** False when there is a host, or when trying again cannot help. */
  retry: boolean;
  /** The host understands Tasks. */ tasks: boolean;
  /** The host holds Grants, Gates and Plans: a Task is made with a grant only when this is true (`taskArgs`). */ delegation: boolean;
  /** The host holds roles, workflows and their runs (Phase 4). */ workflows: boolean;
  /** The host lists the cap `wfrun.item`: a workflow run can start for a Việc and link it (absent on an older host). */ itemStart?: boolean;
  /** The host lists the cap `agent_activity` (V3-2): `null` while the host is down, absent on an older Tauri build. */ agentActivity?: boolean | null;
  /** The host lists the cap `column_rules` (V1-8): `null` while the host is down, absent on an older Tauri build. */ columnRules?: boolean | null;
  /** The host lists the cap `transcripts` (V3-6): `null` while there is no host, absent on an older Tauri build. */ transcripts?: boolean | null;
  /** The host lists the cap `item_assignee` (V2-5): `null` while there is no host, absent on an older Tauri build. */ itemAssignee?: boolean | null;
  /** The host lists the cap `checks` (V4-1): `null` while there is no host, absent on an older Tauri build. */ checks?: boolean | null;
  /** The host lists the cap `checks.run` (V4-2): `null` while there is no host, absent on a build with no `host_check_*` run commands. */ checksRun?:
    boolean | null;
  /** This machine's host only: `macos`, `windows` or `linux`; null or absent: not said (10.7). */
  os?: string | null;
  sessions: HostSession[];
};

/** One check of a repo's list (V4-1): the command as written, the host splits it. */
export type CheckDef = {
  name: string;
  command: string;
  minutes: number;
  required: boolean;
  /** Ports of this machine the fenced check may open (10.7), sorted. Left out when there is none. */
  localPorts?: number[];
};
export type CheckList = {
  id: string;
  repo: string;
  checks: CheckDef[];
  prepare: string | null;
  /** void: the approval no longer holds, and `void` says why. */
  state: "approved" | "void";
  /**
   * `fence`: the host fences now and did not. `changed`: the list or the repo's folder changed outside the app; `checks` may then be empty.
   * `network`: approved before checks had network rules.
   */
  void?: "fence" | "changed" | "network";
  /** Of the last approval, also when void. */
  approvedAt: string;
};
/** `repo`: the main worktree the asked folder stands for, the path to save. null when none was asked, or it is in no git repo. */
/**
 * `canRun`: the asked host runs checks; filled by the app from the host's caps, not on the wire. `os`: the asked host's system
 * (`ChecksHere.os`), null from a host that does not say it.
 */
export type ChecksOk = { canFence: boolean; canRun: boolean; os: string | null; repo: string | null; lists: CheckList[] };
/** `checks: []` with `prepare: null` removes the list. */
export type CheckSave = { repo: string; checks: CheckDef[]; prepare: string | null; canFence: boolean };
export type CheckSaved = { list: CheckList | null };

// Running the checks (V4-2, docs/v4-quality-gates-spec.md 10.7).
export type CheckState = "waiting" | "running" | "passed" | "failed" | "timeout" | "stopped" | "lost" | "refused";
/** A required check that is not "Đạt" (`check.unmet`, V4 14.2). `state`: a `CheckState`, "never" or "stale". `name` "": the list cannot be read. */
export type CheckUnmet = { name: string; state: string };
/** Why a passed or failed result no longer counts; the first that holds, in this order. */
export type CheckStale = "approval" | "command" | "self" | "run" | "unmeasured" | "content";
export type CheckRun = {
  id: string;
  name: string;
  command: string;
  state: CheckState;
  reason?: string;
  /** The host's own sentence for a refused run, or a program that could not start. */
  message?: string;
  fenced?: boolean;
  /** It ran fenced, and the host could not open its way to the network. */
  noNetwork?: true;
  /** Only with `waiting`; absent until the worker has looked at the row. */
  waitsFor?: "run" | "check" | "port" | "place";
  askedAt: string;
  startedAt?: string;
  endedAt?: string;
  exitCode?: number;
  stale?: CheckStale;
  passedAfterFail?: true;
  flagged?: string[];
  output?: string;
  outputBytes?: number;
  outputHash?: string;
  /** false: the output could not be filtered, and none is kept. */
  outputKept?: false;
};
/** `check.results`: one entry per check of the list, in its order, with its newest run. `prepare`: the preparing command's newest run. */
export type CheckResults = {
  repo: string | null;
  list: CheckList | null;
  checks: { name: string; required: boolean; run: CheckRun | null }[];
  prepare: CheckRun | null;
  folderGone?: true;
  /** Why the content cannot be measured now, for every run with that `stale`. */
  unmeasured?: string;
};
/** The Tauri event `checks-changed`: a run of this folder was made, or changed its state or what it waits for. */
export type CheckEvent = { hostId?: string | null; folder: string };

/** Commands guessed from a repo's files (`repo_scripts`), used when config.json leaves them empty. */
export type RepoScripts = { install: string | null; test: string | null };

export type LoadedConfig = {
  presets: Preset[];
  worktreeRoot: string | null;
  claudeFullscreen: boolean;
  /** Pictures a program draws in the terminal and pictures pasted into it. */
  terminalImages: boolean;
  /** Terminals run in the ikeTerm host, their own process, not in this app. Takes effect when the app is opened again. */
  /** What quitting does while the host runs terminals: ask, keep them running, or stop them. */
  quitAction: "ask" | "keep" | "stop";
  hostAutostart: boolean;
  worktreePostCreate: string;
  compareCommand: string;
  maxBusyAgents: number;
  snippets: Snippet[];
  /** Added to every `claude` tab's command line. */
  claudeArgs: string[];
  /** Set in every `claude` tab's environment. */
  claudeEnv: Record<string, string>;
  /** Run tabs with other Claude accounts. Off and locked for now. */
  claudeAccounts: boolean;
  /** CLAUDE_CONFIG_DIR of the account claude tabs run with. Null is the system account. */
  claudeAccount: string | null;
  /** Jira site that monitors read; the token is in the keychain. */
  jira: import("@/lib/monitor").JiraConfig | null;
  /** Sentry server and organization that monitors read; the token is in the keychain. */
  sentry: import("@/lib/monitor").SentryConfig | null;
  error: string | null;
};

/** `status` is Claude Code's own value: "busy", "idle" and "waiting" are known, others pass through. `waitingFor` is set only while waiting.
 * `since` (ms) is when the app first saw this status, set by `useAgents`, not by Claude Code. */
export type AgentInfo = {
  status: string;
  waitingFor?: string | null;
  sessionId: string | null;
  name: string | null;
  since?: number;
  lastActivity?: number | null;
};

/** A Claude session that ran in a folder and is not open in a tab. */
export type PastSession = { sessionId: string; title: string; modified: number };

/** The agent waits on the user: a permission prompt, a question, a dialog. */
export const needsYou = (a: AgentInfo | undefined) => a?.status === "waiting";

export type WorktreeStatus = {
  /** null: not read, see `refused`. Never 0 for "not known". */
  changed: number | null;
  ahead: number | null;
  behind: number | null;
  /** Why git does not read this folder: a full sentence in the app's language. Absent when it does. */
  refused?: string;
  /** `refused` says git did not answer in time, and a refresh by hand (`git_refresh`) would wait for it. */
  late?: true;
  /** Why ikeTerm does not fetch here by itself: a full sentence. Absent when it does. */
  noFetch?: string;
};

export type UsageRow = {
  sessionId: string;
  cwd: string;
  branch: string | null;
  model: string;
  started: string;
  last: string;
  turns: number;
  input: number;
  output: number;
  cacheCreate: number;
  cacheRead: number;
};

/** A subagent a session started, from `session_activity`. */
export type Subagent = {
  id: string;
  agentType: string;
  description: string;
  background: boolean;
  finished: boolean;
  lastActivity: number | null;
  /** The Agent tool call that started it: matches a `DigestRun.agentCalls` entry when the main session asked for it. */
  toolUseId?: string | null;
};

/** A background Bash or Monitor command and its last printed lines. */
export type BackgroundTask = {
  id: string;
  running: boolean;
  lastActivity: number | null;
  tail: string;
  /** What Claude said the command does, or its first line. Empty when unknown. */
  description: string;
};

export type Activity = {
  subagents: Subagent[];
  tasks: BackgroundTask[];
  /** The session's Workflow runs, newest first. */
  workflows?: WorkflowRun[];
};

/** "running", "done", "failed", or "stopped" when its run ended first. */
export type FlowState = "running" | "done" | "failed" | "stopped" | "queued";

/** One agent a Workflow script ran. */
export type WorkflowAgent = {
  id: string;
  label: string;
  agentType: string;
  phase: string;
  state: FlowState;
  model: string | null;
  tokens: number | null;
  toolCalls: number | null;
  durationMs: number | null;
  lastTool: string | null;
  /** 1 for the first try; Claude Code runs an agent again after a failure. */
  attempt?: number | null;
  prompt: string | null;
  result: string | null;
};

/** A Workflow run: phases as the repo's script declares them, and the agents each ran. */
export type WorkflowRun = {
  id: string;
  name: string;
  /** "running", "completed", "failed", "killed", or "stopped". */
  status: string;
  summary: string;
  phases: string[];
  agents: WorkflowAgent[];
  updated: number | null;
  /** What the script returned when it ended, trimmed. A repo's gates are fields of it. Null while running or when failed. */
  result?: unknown;
};

/** One prompt of a session and the work until the next one, read from its transcript. */
export type DigestRun = {
  id: string;
  prompt: string;
  started: string;
  last: string;
  outputTokens: number;
  inputTokens: number;
  tools: number;
  agentCalls?: string[];
  /** An ikeTerm monitor sent the prompt (it carries a `<monitor-event>` block). */
  monitor?: boolean;
  /** SendMessage calls in the run. */
  sent?: { to: string; text: string }[];
};

export type DigestMessage = { role: string; text: string };

export type SessionDigest = { model: string | null; messages: DigestMessage[]; runs: DigestRun[] };

export type ListeningPort = {
  port: number;
  pid: number;
  command: string;
};

/** A live Claude session no terminal runs, such as `claude --bg`. */
export type BackgroundSession = {
  sessionId: string;
  /** Claude Code's short id for `claude attach` and `claude stop`, when `claude agents --json` answered. */
  id?: string | null;
  /** Unknown for some sessions, such as a `claude --bg --exec` job. */
  pid: number | null;
  cwd: string;
  name: string | null;
  status: string | null;
};

/** One end of a link: a session tab, or a monitor's outside source. */
export type LinkEnd = { tabId: string | null; label: string; sub: string };

/** What reaches or leaves a session: a monitor from outside (`ext`), an agent → agent monitor (`a2a`), or a SendMessage (`msg`). */
export type FlowLink = {
  id: string;
  kind: "ext" | "a2a" | "msg";
  name: string;
  on: boolean;
  from: LinkEnd;
  to: LinkEnd;
  /** Agent → agent: the source state that fires it ("đã xong lượt"…). */
  when?: string;
  /** Newest first. */
  events: { at: number; text: string; status: "sent" | "queued" | "held" | "error" }[];
  monitorId?: string;
};

/** One workflow, skill, command, agent, rule or MCP server the agent library lists. Read from disk, never written. */
export type LibItem = {
  kind: "workflow" | "skill" | "command" | "agent" | "rule" | "mcp";
  name: string;
  description: string;
  /** A workflow's `meta.whenToUse`: when to run it and the args it takes. */
  whenToUse: string | null;
  phases: { title: string; detail: string }[];
  path: string;
  /** A skill copied into ikeTerm's library: where it came from. */
  origin?: string | null;
};

/** Signs that a repo runs its agents by itself (hooks on Workflow or prompts, person-only commands), for the user to read. */
export type Orchestration = { signals: string[] };

export type Library = { items: LibItem[]; orchestration: Orchestration | null };
