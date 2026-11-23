// Contract between the React app and the Office scene (src/office/scene.js, plain JS started
// from the previews in docs/ui-sandbox). The scene owns its DOM inside `root`; the app owns the data.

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
export type OfficeMonitor = {
  id: string;
  name: string;
  /** Repo basename. */
  project: string;
  /** Kind label, e.g. "Issue / ticket", "Review", "CI/CD", "Lịch", "Tuỳ chỉnh". */
  kind: string;
  /** "Jira" | "GitLab" | "GitHub" | "Lịch" | "Shell" (colour by this). */
  tool: string;
  /** One-line summary of the params. */
  params: string;
  /** "2 phút", "08:30 T2–T6"… */
  every: string;
  state: "ok" | "error" | "paused";
  error: string | null;
  /** Tab id of the target agent when that tab is open, else null. */
  targetId: string | null;
  targetName: string;
  deliver: "auto" | "inbox";
  /** "09:12" or null before the first run. */
  last: string | null;
};
/** One monitor event. `time` ("09:12") defaults to now. */
export type OfficeMonitorEvent = { monitorId: string; text: string; targetId: string | null; time?: string };
export type OfficeData = { projects: OfficeProject[]; yard: OfficeAgent[]; monitors: OfficeMonitor[] };

/** What the agent card shows about a session, read from its transcript. */
export type OfficeSession = {
  model: string | null;
  effort: string | null;
  contextUsed: number | null;
  contextLimit: number | null;
  started: number | null;
  lastActivity: number | null;
  messages: { role: "user" | "agent" | "tool"; text: string }[];
  /** Executions from the transcript, one per prompt, newest last (src-tauri activity.rs `Run`). */
  runs?: { id: string; prompt: string; started: string; last: string; outputTokens: number; inputTokens: number; tools: number }[];
};

export type OfficeAction = "compact" | "handoff" | "stop" | "clear" | "exit" | "open" | "changes";

export type OfficeCallbacks = {
  /** Element holding the tab's live terminal, for the chat card to borrow. Null when the agent has no tab. */
  terminal?(agentId: string): HTMLElement | null;
  /** Answer the agent's `ask` with option `index`. */
  answer(agentId: string, index: number): void;
  act(agentId: string, action: OfficeAction): void;
  /** Stops one running background command of the agent. */
  stopTask?(agentId: string, taskId: string): void;
  /** Start an agent in a worktree ("<project>|<index>") with a first prompt. */
  assign(worktree: string, agent: "claude", prompt: string): void;
  session(agentId: string): Promise<OfficeSession | null>;
  /** Sends `prompt` to the agent's tab: now when idle or waiting, queued otherwise. */
  send?(agentId: string, prompt: string): void;
  /** The agent's worktree's commit and branch now, for a delivery record. */
  head?(agentId: string): Promise<{ commit: string; branch: string } | null>;
  confirm(message: string): Promise<boolean>;
  /** Origin of the app's page that embeds the YouTube player, or null to embed it directly. */
  playerOrigin?(): Promise<string | null>;
  /** Quick Access: opens ikeTerm's Terminal view, its Agents view, or its Monitor panel. */
  quick?(target: "terminal" | "agents" | "monitor"): void;
  /** The user's real Claude setup (skills, agents, MCP servers, hooks, plugins), read only: the environment panel. */
  setup?(): Promise<{ kind: string; name: string; detail: string; state: "connected" | "discovered" | "error" }[]>;
  /** Holds the cursor in place and hides it (true), or gives it back (false). Without it, the browser's Pointer Lock is used. */
  pointer?(on: boolean): Promise<void>;
  monitor(id: string, action: "run" | "toggle" | "edit"): void;
};

export type OfficeOptions = {
  lang: "vi" | "en";
  /** "4d" shows the time slider; "3d" only the present. */
  mode: "3d" | "4d";
  /** ikeTerm theme id (midnight, amber, frost, paper, dusk, ink), followed by default. */
  appTheme: string;
  /** The machine's RAM in GB: 8 GB or less keeps quality at level 1 or below it (no post-processing). */
  ramGB?: number;
  /** Where people/ and env/ are served from. Default "/office/" (the app's public/office folder). */
  assets?: string;
  /** Exposes `window.__walk` and the `#walk` start for checks. */
  debug?: boolean;
};

export type OfficeScene = {
  update(data: OfficeData): void;
  setOptions(options: Partial<OfficeOptions>): void;
  /** False pauses drawing and timers while the view is hidden; music keeps playing. */
  setActive(active: boolean): void;
  destroy(): void;
  /** True while a song is loaded in the player: destroying the scene would stop it. */
  music(): boolean;
  /** Watcher calls it out, the wall and card log show it; on auto-send the Monitor room's courier (Nô lệ) carries it to the target. `quiet` (history) only logs it. */
  monitorEvent(e: OfficeMonitorEvent, quiet?: boolean): void;
  /** The HUD's virtual revenue chip (src/lib/ledger.ts); null hides it. */
  setEarnings(e: { total: number; commits: number; prs: number; merged: number; rates: { commit: number; pr: number; merged: number } } | null): void;
};

export function mountOffice(root: HTMLElement, callbacks: OfficeCallbacks, options: OfficeOptions): OfficeScene;

/** The people of the Office: avatar id and the name its menu shows, as [Vietnamese, English]. */
export const OFFICE_PEOPLE: Record<string, [string, string]>;
/** Loads one of the Office's asset files once per page. */
export function officeAsset(url: string): Promise<unknown>;
/** The clips the people play, one file each under people/clips/. */
export const OFFICE_CLIPS: string[];
/** The scenery files under env/, by kind of object. */
export const OFFICE_ENV: Record<string, string[]>;
/** Loads the scenery files under `base`env/ once per page; a missing one is left out. */
export function officeEnv(base: string): Promise<unknown>;
/** Loads the 2k photographs of the materials under `base`env/materials-2k/ (machines with 16 GB or more). */
export function officeEnvSharp(base: string): Promise<unknown>;
/** The page's one KTX2 reader (the scenery's textures), set up for `renderer`'s graphics card. */
/** `small`: an 8 GB machine, textures over 512 px start one mip level down. */
export function officeKTX2(renderer: import("three").WebGLRenderer, base?: string, small?: boolean): Promise<import("three/addons/loaders/KTX2Loader.js").KTX2Loader>;
/** Loads the clips and the avatars `ids` (all by default) under `base`people/, each file once per page. */
export function officePeople(base: string, ids?: string[]): Promise<unknown>;
/**
 * Puts the hands of person `p` over the keys and taps the fingers; call it each frame after the mixer. `it.group` is
 * the sitter's frame in metres, facing +z; `p.type` (0..1) blends the reach in.
 */
export function personType(
  it: { data: { helper?: unknown }; group: import("three").Object3D },
  p: { root: import("three").Object3D; type: number; arm?: unknown },
  t: number,
): void;

/** Every map in menu order: its id, its id in the layout drafts ("" for none), its name and its draft set. */
export const OFFICE_MAPS: [id: string, code: string, name: string, set: string][];
/** The maps chosen in Settings → Asset Office, in menu order; ["strip"] when none is. */
export function activeMaps(): string[];
/** Saves the chosen maps (none: the original only) and rebuilds a mounted Office view. */
export function setActiveMaps(ids: string[]): void;
/** The scenery each map draws of its own, by map id. */
export const OFFICE_MAP_ENV: Record<string, string[]>;
/** The scenery the shared code draws on every map. */
export const ENV_SHARED: string[];
