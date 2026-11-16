import type { Splits } from "@/components/PaneDividers";
import type { AgentInfo, Tab } from "@/types";

/** What is saved about a tab, enough to open it again. */
export type SavedTab = Pick<Tab, "title" | "command" | "repo" | "cwd"> & {
  sessionId: string | null;
  name?: string | null;
  seq?: number;
  muted?: boolean;
  account?: string | null;
};
/** The pane grid: on or off, and the divider positions per layout. Optional, because older sessions have none. */
export type SavedLayout = { grid?: boolean; splits?: Record<string, Splits> };
export type SavedSession = { tabs: SavedTab[]; active: number } & SavedLayout;

/** Open tabs plus each Claude session id, so the next launch can resume the conversation. Exited tabs are dropped. */
export function snapshot(tabs: Tab[], activeId: string | null, agents: Record<string, AgentInfo>, layout: SavedLayout = {}): SavedSession {
  // ponytail: a tab of another Claude account is not saved (sign-in tabs only, for now). Save `configDir` once tabs pick accounts (PLAN 12.2 A3).
  const live = tabs.filter((t) => !t.exited && !t.configDir);
  return {
    tabs: live.map((t) => ({
      title: t.title,
      command: t.command,
      repo: t.repo,
      cwd: t.cwd,
      sessionId: agents[t.id]?.sessionId ?? null,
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
export function resumeCommand(saved: SavedTab): string[] {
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
