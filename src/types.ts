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
};

export type Snippet = { name: string; text: string };

export type Worktree = { path: string; branch: string | null; isMain: boolean };

export type Change = { path: string; status: string };

export type WorktreeState = { dirty: boolean; unpushed: boolean };

export type LoadedConfig = {
  presets: Preset[];
  worktreePostCreate: string;
  maxBusyAgents: number;
  snippets: Snippet[];
  error: string | null;
};

/** `status` is Claude Code's own value: "busy" and "idle" are known, others pass through. */
export type AgentInfo = { status: string; sessionId: string | null; name: string | null };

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
