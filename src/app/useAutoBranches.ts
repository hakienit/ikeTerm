import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tabDir } from "@/lib/worktrees";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { autoRenameOn, branchFromTopic } from "@/lib/workspaceName";
import type { Tab } from "@/types";

/**
 * Branches ikeTerm named itself, by worktree path. Once a Claude tab there has a session title, the branch takes it
 * (as Orca does). Returns the setter that records a new one.
 */
export function useAutoBranches(rawTabs: Tab[], refreshWorktrees: (repo: string) => Promise<void>) {
  const [autoBranches, setAutoBranches] = useState<Record<string, { repo: string; branch: string }>>(() => {
    try {
      return JSON.parse(localStorage.getItem("iketerm.autoBranches") ?? "{}");
    } catch {
      return {};
    }
  });
  useEffect(() => localStorage.setItem("iketerm.autoBranches", JSON.stringify(autoBranches)), [autoBranches]);
  const renamingBranch = useRef(new Set<string>());
  useEffect(() => {
    for (const [path, { repo: target, branch }] of Object.entries(autoBranches)) {
      const topic = rawTabs.find((t) => t.command.length > 0 && tabDir(t) === path && t.topic)?.topic;
      if (!topic || renamingBranch.current.has(path)) continue;
      const to = branchFromTopic(topic);
      if (!to || !autoRenameOn()) continue;
      renamingBranch.current.add(path);
      const forget = () =>
        setAutoBranches(({ [path]: _, ...rest }) => {
          renamingBranch.current.delete(path);
          return rest;
        });
      // Renamed, pushed or switched since: either way it is done, never tried again.
      invoke<string>("branch_rename", { path, from: branch, to }).then(
        () => void refreshWorktrees(target).then(forget),
        (e) => {
          toast.warning(tr("Không đổi được tên branch {branch}: {error}", { branch, error: String(e) }));
          forget();
        },
      );
    }
  }, [rawTabs, autoBranches]);
  return setAutoBranches;
}
