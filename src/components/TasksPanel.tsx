import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Bot, CircleStop, Cpu, LoaderCircle, Square, TerminalSquare, X } from "lucide-react";
import { attachable } from "@/lib/attach";
import { basename } from "@/lib/worktrees";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";
import { usePanelWidth } from "@/lib/panelWidth";
import { usageText } from "@/lib/tracking";
import type { Activity, AgentInfo, BackgroundSession, Tab, TabUsage } from "@/types";

type Props = {
  /** Agent tabs of every repo. */
  tabs: Tab[];
  agents: Record<string, AgentInfo>;
  activity: Record<string, Activity>;
  usage: Record<string, TabUsage>;
  /** Live `claude --bg` sessions no tab runs. */
  background: BackgroundSession[];
  onOpen: (tab: Tab) => void;
  /** Esc to the agent: ends its turn, which also stops the subagents it runs. */
  onStopTurn: (id: string) => void;
  onStopTask: (tab: Tab, taskId: string) => Promise<void>;
  onStopBackground: (session: BackgroundSession) => Promise<void>;
  /** Opens the session as a tab. */
  onOpenBackground: (session: BackgroundSession) => void;
  onClose: () => void;
};

/** The last non-empty line a command printed. */
const lastLine = (tail: string) =>
  tail
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .pop() ?? "";

/** Running background commands and subagents of every agent tab, and `--bg` sessions, each with a way to stop it. */
export function TasksPanel({ tabs, agents, activity, usage, background, onOpen, onStopTurn, onStopTask, onStopBackground, onOpenBackground, onClose }: Props) {
  const { width, handle } = usePanelWidth("iketerm.tasksWidth", "right", 380, 300, 640);
  const [stopping, setStopping] = useState<string | null>(null);
  const rows = tabs
    .map((t) => {
      const act = agents[t.id]?.sessionId ? activity[agents[t.id].sessionId!] : undefined;
      return { tab: t, tasks: (act?.tasks ?? []).filter((k) => k.running), subs: (act?.subagents ?? []).filter((s) => !s.finished) };
    })
    .filter((r) => r.tasks.length > 0 || r.subs.length > 0);
  const stop = async (key: string, run: () => Promise<void>) => {
    setStopping(key);
    try {
      await run();
    } finally {
      setStopping(null);
    }
  };

  return (
    <aside
      style={{ width, maxWidth: "max(280px, 100vw - 640px)" }}
      aria-label={tr("Tác vụ nền")}
      className="relative flex min-h-0 shrink-0 flex-col border-l bg-sidebar text-sidebar-foreground"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={tr("Đổi độ rộng panel tác vụ nền")}
        {...handle}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none after:pointer-events-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors hover:after:bg-primary active:after:bg-primary"
      />
      <div data-tauri-drag-region className="flex h-[48px] shrink-0 items-center gap-2 border-b px-4">
        <span className="flex-1 text-sm font-semibold">{tr("Tác vụ nền")}</span>
        <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng panel tác vụ nền")} onClick={onClose}>
          <X />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-1 pb-4">
        {rows.length === 0 && background.length === 0 && (
          <div className="grid justify-items-center gap-3 px-4 py-10 text-center text-sm text-muted-foreground">
            <Cpu className="size-7 opacity-60" />
            <span>{tr("Không có lệnh nền, subagent hay phiên --bg nào đang chạy.")}</span>
          </div>
        )}
        {rows.map(({ tab, tasks, subs }) => (
          <Card as="section" size="sm" key={tab.id} aria-label={tab.title} className="my-2">
            <div className="flex items-center gap-2">
              <Button
                variant="link"
                size="xs"
                type="button"
                className="h-auto justify-start p-0 text-foreground min-w-0 flex-1 truncate text-left text-(length:--text-compact) font-semibold hover:underline"
                onClick={() => onOpen(tab)}
              >
                {tab.title}
              </Button>
              {tab.repo && <span className="shrink-0 text-xs text-muted-foreground">{basename(tab.repo)}</span>}
              {usage[tab.id] && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{usageText(usage[tab.id])}</span>}
            </div>
            <ul className="mt-1.5 flex flex-col gap-1">
              {tasks.map((k) => {
                const key = `${tab.id}:${k.id}`;
                return (
                  <li key={k.id} className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-xs hover:bg-muted">
                    <TerminalSquare className="size-3.5 shrink-0 text-state-busy" />
                    <span className="min-w-0 flex-1">
                      {k.description && <span className="block truncate">{k.description}</span>}
                      <span className={`block truncate font-mono${k.description ? " text-muted-foreground" : ""}`} title={k.tail}>
                        {lastLine(k.tail) || k.id}
                      </span>
                    </span>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className="text-state-error"
                      disabled={stopping === key}
                      aria-label={tr("Dừng lệnh nền {id}", { id: k.id })}
                      title={tr("Dừng lệnh nền này. Agent và các lệnh khác vẫn chạy.")}
                      onClick={() => void stop(key, () => onStopTask(tab, k.id))}
                    >
                      {stopping === key ? <LoaderCircle className="animate-spin" /> : <CircleStop />}
                    </Button>
                  </li>
                );
              })}
              {subs.map((s) => (
                <li key={s.id} className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-xs hover:bg-muted">
                  <Bot className="size-3.5 shrink-0 text-state-shell" />
                  <span className="min-w-0 flex-1 truncate" title={s.description}>
                    {s.description || s.agentType}
                  </span>
                  <span className="shrink-0 text-muted-foreground">{s.agentType}</span>
                </li>
              ))}
            </ul>
            {subs.length > 0 && (
              <Button
                variant="outline"
                size="xs"
                className="mt-1.5"
                title={tr("Subagent chạy trong phiên của agent, nên chỉ dừng được bằng cách dừng lượt (Esc).")}
                onClick={() => onStopTurn(tab.id)}
              >
                <Square />
                {tr("Dừng lượt và subagent")}
              </Button>
            )}
          </Card>
        ))}
        {background.length > 0 && (
          <>
            <div className="mx-0.5 mt-4 mb-1.5 text-(length:--text-caption) font-semibold tracking-wider text-muted-foreground uppercase">
              {tr("Phiên chạy nền (--bg)")}
            </div>
            {background.map((b) => (
              <Card size="sm" key={b.sessionId} className="my-1.5 flex items-center gap-2 text-xs">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-(length:--text-compact) font-semibold">{b.name ?? b.sessionId.slice(0, 8)}</span>
                  <span className="block truncate text-muted-foreground">
                    {basename(b.cwd)} · {b.status ?? "?"}
                  </span>
                </span>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!attachable(b)}
                  aria-label={tr("Mở phiên {name} trong tab", { name: b.name ?? b.sessionId.slice(0, 8) })}
                  onClick={() => onOpenBackground(b)}
                >
                  {tr("Mở")}
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="text-state-error"
                  disabled={stopping === b.sessionId}
                  aria-label={tr("Dừng phiên {name}", { name: b.name ?? b.sessionId.slice(0, 8) })}
                  onClick={() => void stop(b.sessionId, () => onStopBackground(b))}
                >
                  {stopping === b.sessionId ? <LoaderCircle className="animate-spin" /> : <CircleStop />}
                </Button>
              </Card>
            ))}
          </>
        )}
      </div>
    </aside>
  );
}
