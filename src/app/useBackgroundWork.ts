import { useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirmDialog } from "@/components/ConfirmHost";
import { tr } from "@/lib/i18n";
import { useBackgroundSessions } from "@/lib/tracking";
import type { Activity, AgentInfo, BackgroundSession, Tab } from "@/types";

/** Background work: the commands and subagents each agent tab runs, and `--bg` sessions with no tab, with ways to stop them. */
export function useBackgroundWork(
  agentTabs: Tab[],
  agents: Record<string, AgentInfo>,
  activity: Record<string, Activity>,
  setNotice: (message: string | null, kind?: "info" | "success") => void,
  setError: (message: string | null) => void,
) {
  const allBackground = useBackgroundSessions();
  const tabSessions = new Set(Object.values(agents).map((a) => a.sessionId));
  const background = allBackground.filter((b) => !tabSessions.has(b.sessionId));
  const runningTasks = (id: string) => {
    const act = agents[id]?.sessionId ? activity[agents[id].sessionId!] : undefined;
    return (act?.tasks.filter((k) => k.running).length ?? 0) + (act?.subagents.filter((s) => !s.finished).length ?? 0);
  };
  const tasksCount = agentTabs.reduce((n, t) => n + runningTasks(t.id), 0) + background.length;
  async function stopTask(tab: Tab, taskId: string) {
    if (!tab.pid) return;
    try {
      const n = await invoke<number>("task_stop", { pid: tab.pid, task: taskId });
      setNotice(n > 0 ? tr("Đã dừng lệnh nền {id}.", { id: taskId }) : tr("Lệnh nền {id} đã kết thúc từ trước.", { id: taskId }), "success");
    } catch (e) {
      setError(String(e));
    }
  }
  async function stopBackground(session: BackgroundSession) {
    const ok = await confirmDialog(tr("Dừng phiên Claude chạy nền này? Việc đang làm dở sẽ bị ngắt."), { title: tr("Dừng phiên"), kind: "warning" }).catch(
      () => false,
    );
    if (ok) await invoke("background_session_stop", { id: session.id ?? null, pid: session.pid }).catch((e) => setError(String(e)));
  }
  /** Subagents still running, by tab id, for the sidebar. */
  const runningSubagents = useMemo(
    () =>
      Object.fromEntries(
        agentTabs.flatMap((t) => {
          const sid = agents[t.id]?.sessionId;
          const n = sid ? (activity[sid]?.subagents.filter((s) => !s.finished).length ?? 0) : 0;
          return n > 0 ? [[t.id, n]] : [];
        }),
      ),
    [agentTabs, agents, activity],
  );
  return { background, runningTasks, tasksCount, stopTask, stopBackground, runningSubagents };
}
