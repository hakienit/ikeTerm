// Opening a Claude Code background session (`claude --bg`) as a tab: a Shell tab that runs `claude attach <id>`.
// Pure code, no Tauri: src/lib/attach.check.ts runs it under node.
import type { BackgroundSession, Tab } from "../types.ts";

/** A session can be attached when Claude Code gave it a short id (hex): `claude --bg --exec` jobs have none. */
export const attachable = (b: Pick<BackgroundSession, "id">): boolean => /^[0-9a-f]{6,16}$/i.test(b.id ?? "");

/** The line typed into the shell. The id was checked, so nothing here needs quoting. */
export const attachCommand = (id: string) => `claude attach ${id}`;

/** The pid whose session file tells a tab's status: the background session's for an attach tab, the tab's own otherwise. */
export const agentPid = (t: Pick<Tab, "pid" | "attach">): number | null => (t.attach ? t.attach.pid : t.pid);

/** The tab already attached to a session, so a second click brings it forward instead of opening another. */
export const attachTabFor = (tabs: Tab[], b: Pick<BackgroundSession, "id" | "sessionId">): Tab | undefined =>
  tabs.find((t) => t.attach && (t.attach.sessionId === b.sessionId || (!!b.id && t.attach.id === b.id)));

/** The repo a session's folder belongs to: a worktree of it, or a folder inside it; the deepest repo wins. Null outside any. */
export function repoOfCwd(cwd: string, repos: string[], worktrees: Record<string, { path: string }[]>): string | null {
  const wt = Object.entries(worktrees).find(([, list]) => list.some((w) => w.path === cwd));
  if (wt) return wt[0];
  const inside = repos.filter((r) => cwd === r || cwd.startsWith(`${r}/`)).sort((a, b) => b.length - a.length);
  return inside[0] ?? null;
}

/** The folder a tab of that repo opens in: null means the repo root itself. */
export const tabCwd = (cwd: string, repo: string | null): string | null => (repo && cwd === repo ? null : cwd);

/** The short name of a session for a tab: the name Claude Code gave it, else its id. */
export const attachTitle = (b: Pick<BackgroundSession, "name" | "id" | "sessionId">): string =>
  `↗ ${(b.name?.trim() || b.id || b.sessionId.slice(0, 8)).slice(0, 40)}`;
