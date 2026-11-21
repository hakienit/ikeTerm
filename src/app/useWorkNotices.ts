import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { basename, branchOf, primaryOf } from "@/lib/worktrees";
import { tr } from "@/lib/i18n";
import { notifyDone, notifyOn } from "@/lib/notify";
import { toast } from "@/lib/toast";
import { primarySyncOn } from "@/lib/workspaceName";
import type { AgentInfo, Tab, Worktree } from "@/types";

/**
 * An agent that goes from busy to idle, or starts to wait on the user, while the window is not focused: a system
 * notice. ponytail: polling stops while the window is hidden or minimized, so those cases get no notice.
 */
export function useAgentNotices(tabs: Tab[], agents: Record<string, AgentInfo>, worktrees: Record<string, Worktree[]>) {
  const lastStatus = useRef<Record<string, string>>({});
  useEffect(() => {
    for (const t of tabs) {
      const now = agents[t.id]?.status;
      const branch = branchOf(t, worktrees);
      const where = branch ? ` (${branch})` : "";
      if (lastStatus.current[t.id] === "busy" && now === "idle" && !document.hasFocus() && !t.muted && notifyOn("done")) {
        notifyDone(tr("{title} đã xong{where}", { title: t.title, where })).catch(console.error);
      }
      if (lastStatus.current[t.id] !== "waiting" && now === "waiting" && !document.hasFocus() && !t.muted && notifyOn("waiting")) {
        notifyDone(tr("{title} cần bạn{where}", { title: t.title, where })).catch(console.error);
      }
      if (now) lastStatus.current[t.id] = now;
      else delete lastStatus.current[t.id];
    }
  }, [agents]);
}

/**
 * Each repo's primary worktree follows its upstream (as in Orca): fetched and fast-forwarded every few minutes when it
 * has no edits or commits of its own, with a toast when it moved. Rust leaves anything else as it is.
 */
export function usePrimaryFollow(worktrees: Record<string, Worktree[]>, refreshWorktrees: (repo: string) => Promise<void>) {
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
