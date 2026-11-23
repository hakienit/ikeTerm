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
  /** The account that owns the tab's conversation (its config dir, null for the system one). `--resume` only within it, as Orca does. */
  account?: string | null;
  /** The user turned off desktop notifications for this tab. */
  muted?: boolean;
  /** Last Claude session seen in the tab. Kept after the process exits, so Reopen resumes that conversation. */
  sessionId?: string | null;
};

/** What a Shell tab shows: its folder now (`~` for home) and the command in the foreground, null at the prompt. */
export type ShellInfo = { cwd: string | null; command: string | null };

/** CPU in percent of one core and resident memory, summed over a tab's process tree. */
export type TabUsage = { cpu: number; rssKb: number };

export type Snippet = { name: string; text: string };

export type Worktree = { path: string; branch: string | null; isMain: boolean; prunable: boolean };

/** `staged`: in the index. `unstaged`: the working tree differs from the index. A file staged and edited again is both. */
/** Local branches of a worktree. `current` is null on a detached HEAD. `merging`: a merge waits for a commit or an abort. */
export type Branches = { current: string | null; local: string[]; merging: boolean };

export type Change = { path: string; status: string; staged: boolean; unstaged: boolean };

export type WorktreeState = { dirty: boolean; unpushed: boolean };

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

/** Commands guessed from a repo's files (`repo_scripts`), used when config.json leaves them empty. */
export type RepoScripts = { install: string | null; test: string | null };

export type LoadedConfig = {
  presets: Preset[];
  worktreeRoot: string | null;
  claudeFullscreen: boolean;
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

export type WorktreeStatus = { changed: number; ahead: number | null; behind: number | null };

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
};

export type ListeningPort = {
  port: number;
  pid: number;
  command: string;
};

/** A live Claude session no terminal runs, such as `claude --bg`. */
export type BackgroundSession = {
  sessionId: string;
  pid: number;
  cwd: string;
  name: string | null;
  status: string | null;
};
