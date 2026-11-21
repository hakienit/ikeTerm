import { type Tab, type Worktree } from "@/types";

/** The last part of a path, split at `/` or `\\`. */
export function basename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** The directory a tab runs in: its worktree, or the repo root. */
export function tabDir(t: Tab): string | null {
  return t.cwd ?? t.repo;
}

/** Branch of the worktree a tab runs in, or of the main worktree when git does not list its directory. */
export function branchOf(t: Tab, worktrees: Record<string, Worktree[]>): string | null {
  const list = t.repo ? worktrees[t.repo] : undefined;
  return (list?.find((w) => w.path === tabDir(t)) ?? list?.find((w) => w.isMain))?.branch ?? null;
}

/** The worktree the user marked primary in each repo, kept on this machine. Git's main worktree is primary until then. */
export const PRIMARY_KEY = "iketerm.primaryWorktree";
export function loadPrimary(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(PRIMARY_KEY) ?? "{}");
  } catch {
    return {};
  }
}
/** The repo's primary worktree: the marked one while it still exists, else git's main one. */
export function primaryOf(repo: string | null, list: Worktree[], marked = loadPrimary()): Worktree | undefined {
  const p = repo ? marked[repo] : undefined;
  return list.find((w) => w.path === p) ?? list.find((w) => w.isMain);
}

/** A worktree's colour, from its path: the same on its sidebar row and on its panes' chips. The primary one is always the first. */
const WT_COLORS = ["#7c7cf5", "#3ecf8e", "#f5a524", "#e879f9", "#5ad1e6", "#f87171", "#a3e635", "#fb923c"];
export function worktreeColor(path: string, primary = false): string {
  if (primary) return WT_COLORS[0];
  let h = 0;
  for (const c of path) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return WT_COLORS[1 + (h % (WT_COLORS.length - 1))];
}

/** `340 MB`, or `1.2 GB` from 1024 MB. */
export function sizeText(bytes: number): string {
  const mb = bytes / 1024 / 1024;
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(mb))} MB`;
}
