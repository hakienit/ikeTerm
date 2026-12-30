import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { release, settle, type Refreshes } from "@/lib/gitRefresh";

/** One for the whole page, not for a row or a panel: the sidebar and Changes offer the same folder, and a press in one is seen in both. */
let held: { folders: Refreshes; done: { path: string; n: number } | null } = { folders: {}, done: null };
const listeners = new Set<() => void>();
function put(folders: Refreshes, done = held.done) {
  if (folders === held.folders && done === held.done) return;
  held = { folders, done };
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

/** `folders`: by path, what is running or was refused. `done`: the last refresh that worked, for who reads that folder again. */
export const useGitRefresh = () => useSyncExternalStore(subscribe, () => held);

/** `git_refresh` has no time limit. It answers `false` when one is already running for this folder, and then starts none. */
export function refreshFolder(path: string) {
  if (held.folders[path]?.running) return;
  put({ ...held.folders, [path]: { running: true } });
  invoke<boolean | void>("git_refresh", { path }).then(
    (ran) => {
      if (ran === false) return put({ ...held.folders, [path]: { running: true, elsewhere: true } });
      const { [path]: _, ...rest } = held.folders;
      put(rest, { path, n: (held.done?.n ?? 0) + 1 });
    },
    (e) => put({ ...held.folders, [path]: { error: String(e) } }),
  );
}

export const settleRefreshes = (status: Parameters<typeof settle>[1]) => put(settle(held.folders, status));
export const releaseRefreshes = () => put(release(held.folders));
