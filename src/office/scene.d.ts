// Contract between the React app and the Office scene (src/office/scene.js, plain JS ported from
// docs/ui-sandbox/2026-11-13-office-chibi-themes.html). The scene owns its DOM inside `root`; the app owns the data.

export type OfficeSub = { id: string; type: string; description: string; done: boolean };
/** A background command (Bash or Monitor) the agent started. */
export type OfficeTask = { id: string; description: string; running: boolean };

export type OfficeAgent = {
  /** Tab id, or "bg:<sessionId>" for a detached session in the yard. */
  id: string;
  name: string;
  /** Claude Code's status (busy, idle, waiting, shell), or "stuck" as computed by the app. */
  status: string;
  waitingFor?: string | null;
  topic: string;
  branch: string;
  /** "12% · 340 MB", or null when unknown. */
  cpu?: string | null;
  subs: OfficeSub[];
  tasks: OfficeTask[];
  /** A question with one-click answers: a permission prompt today. Null when there is nothing to answer in place. */
  ask?: { q: string; options: string[] } | null;
  queued?: string | null;
  exited?: boolean;
};
export type OfficeWorktree = { name: string; branch: string; ports: { port: number; command: string }[]; agents: OfficeAgent[] };
export type OfficeProject = { name: string; worktrees: OfficeWorktree[] };
export type OfficeData = { projects: OfficeProject[]; yard: OfficeAgent[] };

/** What the agent card shows about a session, read from its transcript. */
export type OfficeSession = {
  model: string | null;
  effort: string | null;
  contextUsed: number | null;
  contextLimit: number | null;
  started: number | null;
  lastActivity: number | null;
  messages: { role: "user" | "agent" | "tool"; text: string }[];
};

export type OfficeAction = "compact" | "handoff" | "stop" | "clear" | "exit" | "open";

export type OfficeCallbacks = {
  /** Send now when the agent is idle or waiting, else queue it until idle. */
  send(agentId: string, text: string): void;
  /** Answer the agent's `ask` with option `index`. */
  answer(agentId: string, index: number): void;
  act(agentId: string, action: OfficeAction): void;
  /** Start an agent in a worktree ("<project>|<index>") with a first prompt. */
  assign(worktree: string, agent: "claude" | "codex" | "gemini", prompt: string): void;
  session(agentId: string): Promise<OfficeSession | null>;
  confirm(message: string): Promise<boolean>;
};

export type OfficeOptions = {
  lang: "vi" | "en";
  /** "4d" shows the time slider; "3d" only the present. */
  mode: "3d" | "4d";
  /** ikeTerm theme id (midnight, amber, frost, paper, dusk, ink), followed by default. */
  appTheme: string;
};

export type OfficeScene = {
  update(data: OfficeData): void;
  setOptions(options: Partial<OfficeOptions>): void;
  /** False pauses drawing and timers while the view is hidden; music keeps playing. */
  setActive(active: boolean): void;
  destroy(): void;
};

export function mountOffice(root: HTMLElement, callbacks: OfficeCallbacks, options: OfficeOptions): OfficeScene;
