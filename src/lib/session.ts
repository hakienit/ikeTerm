import { mapTree, type PaneNode } from "./paneTree.ts";
import type { AgentInfo, Tab } from "@/types";

/** What is saved about a tab, enough to open it again. */
export type SavedTab = Pick<Tab, "title" | "command" | "repo" | "cwd"> & {
  /** The tab's id, which is also the id of its terminal in the ikeTerm host: how a new run finds the terminal again. Old files have none. */
  id?: string;
  sessionId: string | null;
  name?: string | null;
  seq?: number;
  muted?: boolean;
  account?: string | null;
};
/** The pane grid: on or off, where each pane sits (a split tree), and which tabs sit in the grid (both by index into
 * `tabs`, in pane order). Optional, because older sessions have none. */
export type SavedLayout = { grid?: boolean; tree?: PaneNode<number> | null; panes?: number[] };
export type SavedSession = { tabs: SavedTab[]; active: number } & SavedLayout;

/** Open tabs plus each Claude session id, so the next launch can resume the conversation. Exited tabs are dropped, but not one that never started. */
export function snapshot(
  tabs: Tab[],
  activeId: string | null,
  agents: Record<string, AgentInfo>,
  { paneIds, tree, ...layout }: Omit<SavedLayout, "panes" | "tree"> & { paneIds?: string[]; tree?: PaneNode | null } = {},
): SavedSession {
  // ponytail: a tab of another Claude account is not saved (sign-in tabs only, for now). Save `configDir` once tabs pick accounts (PLAN 12.2 A3).
  const live = tabs.filter((t) => (!t.exited || t.failed) && !t.configDir);
  return {
    tabs: live.map((t) => ({
      id: t.id,
      title: t.title,
      command: t.command,
      repo: t.repo,
      cwd: t.cwd,
      sessionId: agents[t.id]?.sessionId ?? t.sessionId ?? null,
      name: t.name ?? null,
      seq: t.seq,
      muted: t.muted === true,
      account: t.account ?? null,
    })),
    active: Math.max(
      0,
      live.findIndex((t) => t.id === activeId),
    ),
    ...layout,
    ...(tree
      ? {
          tree: mapTree(tree, (id) => {
            const i = live.findIndex((t) => t.id === id);
            return i >= 0 ? i : null;
          }),
        }
      : {}),
    ...(paneIds ? { panes: paneIds.map((id) => live.findIndex((t) => t.id === id)).filter((i) => i >= 0) } : {}),
  };
}

/** The command starts Claude Code: `claude`, a path to it, `claude.cmd` or `claude.exe`. */
export function isClaudeCommand(command: string[]): boolean {
  return (
    command[0]
      ?.split(/[\\/]/)
      .pop()
      ?.replace(/\.(cmd|exe)$/i, "")
      .toLowerCase() === "claude"
  );
}

/** Command to start a saved tab: `claude` resumes its session when one was recorded, anything else starts as it was. */
export function resumeCommand(saved: Pick<SavedTab, "command" | "sessionId">): string[] {
  const program = saved.command[0]
    ?.split(/[\\/]/)
    .pop()
    ?.replace(/\.(cmd|exe)$/i, "");
  // A tab opened from an old session already carries `--resume`, so drop it before adding the current id.
  return program === "claude" && saved.sessionId ? [...freshCommand(saved.command), "--resume", saved.sessionId] : saved.command;
}

/** Command without `--resume <id>`. Reopen uses it, because a resume that failed would fail again every time. */
export function freshCommand(command: string[]): string[] {
  const at = command.indexOf("--resume");
  return at < 0 ? command : [...command.slice(0, at), ...command.slice(at + 2)];
}

/** "claude-opus-5-5" as "Opus 5.5", "claude-sonnet-5-5[1m]" as "Sonnet 5.5 1M". Anything else is shown as it is. */
export function modelName(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/.exec(id);
  if (!m) return id;
  return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}${m[4] ? " 1M" : ""}`;
}

/** The context window: the transcript does not say its size, so 1M is assumed once a session is past 200k. */
export function contextWindow(used: number): { used: number; limit: number; percent: number } {
  const limit = used > 200_000 ? 1_000_000 : 200_000;
  return { used, limit, percent: Math.round((used / limit) * 100) };
}

/** "84k" or "1.2M" tokens. */
export const tokensText = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M` : `${Math.round(n / 1000)}k`);

/**
 * A saved session read from its text, or null when the text is not one. Tabs it cannot open (no title, command or repo of the
 * right type) are left out; a `cwd` or `sessionId` of the wrong type becomes null. A damaged file used to blank the app at start.
 */
export function readSession(text: string): SavedSession | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  const o = v as { tabs?: unknown; active?: unknown } | null;
  if (!o || typeof o !== "object" || !Array.isArray(o.tabs)) return null;
  const str = (x: unknown): x is string => typeof x === "string";
  const tabs = o.tabs.flatMap((t): SavedTab[] => {
    const s = t as Partial<SavedTab> | null;
    if (!s || !str(s.title) || !Array.isArray(s.command) || !s.command.every(str) || !(str(s.repo) || s.repo === null)) return [];
    return [
      {
        ...s,
        title: s.title,
        command: s.command,
        repo: s.repo ?? null,
        cwd: str(s.cwd) ? s.cwd : null,
        sessionId: str(s.sessionId) ? s.sessionId : null,
        id: str(s.id) && s.id !== "" ? s.id : undefined,
      } as SavedTab,
    ];
  });
  return { ...(o as object), tabs, active: typeof o.active === "number" ? o.active : 0 } as SavedSession;
}
