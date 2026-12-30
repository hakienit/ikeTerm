import type { Tab, Worktree, WorktreeState, WorktreeStatus } from "@/types";
import type { Tr } from "./automaticStop.ts";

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

// What the page makes of `worktree_status`, and of a repo whose worktrees git would not list (IKE-399). `changed: null` is "not known": it is
// never shown or counted as 0. Rust's sentences are kept as they come.

/** The status of the folder a tab is in. A repo git would not list has no status for its folders, so its tabs are "not known" too. */
export function statusOf(
  status: Record<string, WorktreeStatus>,
  listErrors: Record<string, string>,
  dir: string,
  repo: string | null,
): WorktreeStatus | undefined {
  if (status[dir]) return status[dir];
  const refused = repo === null ? undefined : listErrors[repo];
  return refused === undefined ? undefined : { changed: null, ahead: null, behind: null, refused };
}

/** An idle tab with this status waits for review rather than being done: changes (or not known whether any), or commits not pushed. */
export const toReview = (s: WorktreeStatus | undefined): boolean => !!s && (s.changed === null || s.changed > 0 || (s.ahead ?? 0) > 0);

/** `±3 ↑1 ↓2`; "" when there is no number to show. */
export const countsText = (s: WorktreeStatus): string =>
  [s.changed ? `±${s.changed}` : "", s.ahead ? `↑${s.ahead}` : "", s.behind ? `↓${s.behind}` : ""].filter(Boolean).join(" ");

/** What a card waiting for review says of its folder. */
export const gitNote = (s: WorktreeStatus, tr: Tr): string =>
  [
    s.changed === null ? tr("chưa đọc được thay đổi") : s.changed > 0 ? tr("{count} file chưa commit", { count: s.changed }) : "",
    s.ahead ? tr("{count} commit chưa push", { count: s.ahead }) : "",
  ]
    .filter(Boolean)
    .join(" · ");

/** What the question before removing a worktree warns of, a line each, and whether the removal is forced (git refuses one with changes or submodules). */
export function removal(s: WorktreeState, tr: Tr): { warning: string; force: boolean } {
  const risks = [s.dirty && tr("có thay đổi chưa commit"), s.unpushed && tr("có commit chưa push")].filter(Boolean);
  // the stash is of the worktree itself: never to be read as keeping what is inside a submodule
  const stash = !s.dirty
    ? ""
    : s.submodules
      ? tr("Thay đổi chưa commit ngoài submodule được cất vào git stash.")
      : tr("Thay đổi chưa commit được cất vào git stash.");
  const lines = [
    risks.length ? `${tr("Cảnh báo: {risks}.", { risks: risks.join(tr(" và ")) })} ${stash}`.trim() : "",
    s.submodules
      ? tr("Worktree này có submodule. ikeTerm không kiểm tra bên trong: thay đổi và commit chưa push trong submodule sẽ mất, không được cất vào git stash.")
      : "",
  ];
  return {
    warning: lines
      .filter(Boolean)
      .map((l) => `${l}\n`)
      .join(""),
    force: s.dirty || !!s.submodules,
  };
}

/** The worktree lists that are given out: of a repo of the sidebar, or of one an open tab belongs to. The list of any other is not given, so
 * nothing asks about its folders: a repo taken off the sidebar goes quiet at once. */
export const listedOf = <T>(all: Record<string, T>, recent: string[], tabRepos: (string | null)[]): Record<string, T> =>
  Object.fromEntries(Object.entries(all).filter(([repo]) => recent.includes(repo) || tabRepos.includes(repo)));
