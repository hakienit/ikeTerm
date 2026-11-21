import { useEffect, useRef } from "react";
import { tr } from "@/lib/i18n";
import { notifyDone, notifyOn } from "@/lib/notify";
import { branchOf } from "@/lib/worktrees";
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
