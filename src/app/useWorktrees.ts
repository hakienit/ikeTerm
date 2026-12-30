import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { usePrimarySync, useWorktreeDisk, useWorktreeStatus } from "@/lib/tracking";
import { primarySyncOn } from "@/lib/workspaceName";
import { releaseRefreshes, settleRefreshes, useGitRefresh } from "@/lib/useGitRefresh";
import { repoOfCwd } from "@/lib/attach";
import { basename, listedOf, primaryOf } from "@/lib/worktrees";
import type { Worktree } from "@/types";

/**
 * The worktrees of every repo in the sidebar, by repo: reloaded when the repo list changes and on window focus (they
 * can change outside the app), with their git status and disk use, and each repo's primary kept at its upstream. `tabRepos`: the repos of the
 * open tabs, watched though the sidebar does not list them (a monitor or a job can open one).
 */
export function useWorktrees(recent: string[], tabRepos: (string | null)[]) {
  const [held, setWorktrees] = useState<Record<string, Worktree[]>>({});
  // the one way out of what is held, for every reader below and above: filtered as it is read, so an answer that comes late adds nothing
  const tabKey = [...new Set(tabRepos)].join("\n");
  const worktrees = useMemo(() => listedOf(held, recent, tabKey.split("\n")), [held, recent, tabKey]);
  /** Why git would not list a repo's worktrees, by repo, as Rust said it; a list that answers clears it. */
  const [listErrors, setListErrors] = useState<Record<string, string>>({});
  async function refreshWorktrees(path: string) {
    try {
      const list = await invoke<Worktree[]>("worktree_list", { repo: path });
      setWorktrees((prev) => ({ ...prev, [path]: list }));
      setListErrors((prev) => {
        if (!(path in prev)) return prev;
        const { [path]: _, ...rest } = prev;
        return rest;
      });
    } catch (e) {
      // Keep the last known list, and say why there is no newer one.
      const text = String(e);
      setListErrors((prev) => (prev[path] === text ? prev : { ...prev, [path]: text }));
    }
  }
  useEffect(() => {
    const reload = () => {
      releaseRefreshes();
      recent.forEach((r) => void refreshWorktrees(r));
    };
    reload();
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [recent]);
  // A repo that was not listed is asked again, so its sentence goes once the owner fixed it, in ikeTerm's own terminal too.
  const failing = recent.filter((r) => r in listErrors).join("\n");
  // outlives a new timer, so a repo that hangs is not asked a second time when another repo's list changes
  const asking = useRef(new Set<string>());
  useEffect(() => {
    if (!failing) return;
    // the first ask is 15 s from now: the list was asked a moment ago. One ask at a time for each repo, and none for a
    // hidden window: the focus that shows it reloads every list
    const timer = setInterval(() => {
      if (document.hidden) return;
      for (const repo of failing.split("\n")) {
        if (asking.current.has(repo)) continue;
        asking.current.add(repo);
        void refreshWorktrees(repo).finally(() => asking.current.delete(repo));
      }
    }, 15_000);
    return () => clearInterval(timer);
  }, [failing]);
  // Every worktree the sidebar lists, so counts show before a repo is selected. Rust runs the git calls one by one.
  // and a repo that was not listed: its own row offers a refresh by hand when git was late for it
  const { done, folders } = useGitRefresh();
  const worktreeStatus = useWorktreeStatus(
    [...new Set([...Object.values(worktrees).flatMap((list) => list.map((w) => w.path)), ...failing.split("\n").filter(Boolean)])],
    done?.n,
  );
  // also after a refresh answers: the status may have moved on while it ran, and what it said would come back with the next lateness
  useEffect(() => settleRefreshes(worktreeStatus), [worktreeStatus, folders]);
  // a refresh by hand worked: the lists that hold that folder are asked again
  useEffect(() => {
    if (done) recent.filter((r) => r === done.path || worktrees[r]?.some((w) => w.path === done.path)).forEach((r) => void refreshWorktrees(r));
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps
  usePrimarySync(
    Object.entries(worktrees).flatMap(([r, list]) => {
      const b = primaryOf(r, list)?.branch;
      return b ? [[r, b] as [string, string]] : [];
    }),
  );
  const worktreeDisk = useWorktreeDisk(Object.values(worktrees).flatMap((list) => list.filter((w) => !w.prunable).map((w) => w.path)));
  usePrimaryFollow(worktrees, refreshWorktrees);
  // from every list held, that of a repo since taken off included: for what is opened in one of its folders, never for what is watched
  // (the watched lists first: a folder may have gone to another repo since)
  const repoOf = (cwd: string) => repoOfCwd(cwd, recent, { ...worktrees, ...held });
  return { worktrees, listErrors, refreshWorktrees, worktreeStatus, worktreeDisk, repoOf };
}

/**
 * Each repo's primary worktree follows its upstream: fetched and fast-forwarded every few minutes when it
 * has no edits or commits of its own, with a toast when it moved. Rust leaves anything else as it is.
 */
function usePrimaryFollow(worktrees: Record<string, Worktree[]>, refreshWorktrees: (repo: string) => Promise<void>) {
  const worktreesNow = useRef(worktrees);
  worktreesNow.current = worktrees;
  useEffect(() => {
    const sync = () => {
      if (!primarySyncOn()) return;
      for (const [r, list] of Object.entries(worktreesNow.current)) {
        const p = primaryOf(r, list);
        if (!p || p.prunable) continue;
        invoke<{ branch: string; pulled: number }>("primary_sync", { path: p.path }).then(
          (s) => {
            if (!s?.pulled) return;
            void refreshWorktrees(r);
            toast.info(tr("Primary {repo} đã cập nhật {branch} (+{n} commit).", { repo: basename(r), branch: s.branch, n: s.pulled }));
          },
          () => {}, // no upstream, offline, detached: try again next time
        );
      }
    };
    const first = setTimeout(sync, 20_000);
    const timer = setInterval(sync, 5 * 60_000);
    return () => (clearTimeout(first), clearInterval(timer));
  }, []);
}
