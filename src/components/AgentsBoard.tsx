import { useState } from "react";
import { Square } from "lucide-react";
import { StatusPill, elapsed, queueNote, useNow } from "@/components/AgentStatus";
import { branchOf } from "@/components/Sidebar";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { tr } from "@/lib/i18n";
import { tail } from "@/lib/terminals";
import { usePoll } from "@/lib/tracking";
import { cn } from "@/lib/utils";
import { needsYou, type AgentInfo, type Tab, type Worktree } from "@/types";

type Props = {
  /** Claude tabs of the selected repo. */
  tabs: Tab[];
  agents: Record<string, AgentInfo>;
  worktrees: Record<string, Worktree[]>;
  queued: Record<string, string>;
  onOpen: (tab: Tab) => void;
  onStop: (id: string) => void;
  /** Running background commands and subagents of a tab. */
  tasksOf?: (id: string) => number;
  onTasks?: () => void;
};

const TAIL_LINES = 6;
const TAIL_MS = 2000;

/** Waiting is column 0. Busy, shell and any status Claude Code adds later are column 1. Idle, and a tab with no session yet, are column 2. */
const columnOf = (a: AgentInfo | undefined) => (needsYou(a) ? 0 : a && a.status !== "idle" ? 1 : 2);

/** Every Claude tab of the repo as a card, grouped by what the agent is doing. Opening a card returns to the terminal view. */
export function AgentsBoard({ tabs, agents, worktrees, queued, onOpen, onStop, tasksOf, onTasks }: Props) {
  const now = useNow();
  const columns = [
    { title: tr("Cần bạn"), dot: "bg-state-waiting" },
    { title: tr("Đang chạy"), dot: "bg-state-busy" },
    { title: tr("Rảnh"), dot: "bg-muted-foreground" },
  ];
  const [tails, setTails] = useState<Record<string, string[]>>({});
  // The terminals stay mounted while this board is up, so their buffers are readable for every tab.
  usePoll(
    () => Promise.resolve(Object.fromEntries(tabs.map((t) => [t.id, tail(t.id, TAIL_LINES)]))),
    (next) => setTails((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next)),
    [tabs.map((t) => t.id).join()],
    TAIL_MS,
  );

  if (tabs.length === 0) {
    return (
      <Empty className="absolute inset-0 bg-background">
        <EmptyHeader>
          <EmptyTitle>{tr("Chưa có agent nào")}</EmptyTitle>
          <EmptyDescription>{tr("Repo này chưa có tab Claude. Mở một tab Claude để thấy nó ở đây.")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  const sorted = [...tabs].sort((a, b) => (agents[a.id]?.since ?? Infinity) - (agents[b.id]?.since ?? Infinity));
  return (
    <div className="absolute inset-0 grid grid-cols-3 gap-4 overflow-auto bg-background p-4">
      {columns.map((col, i) => {
        const cards = sorted.filter((t) => columnOf(agents[t.id]) === i);
        return (
          <section key={col.title} aria-label={col.title} className="flex min-h-0 min-w-0 flex-col gap-3 rounded-xl bg-card/60 p-3.5">
            <h2 className="flex items-center gap-2 px-1 text-xs font-medium text-muted-foreground">
              <span className={cn("size-2 rounded-full", col.dot)} />
              {col.title} · {cards.length}
            </h2>
            {cards.map((t) => {
              const agent = agents[t.id];
              const lines = tails[t.id] ?? [];
              return (
                <article
                  key={t.id}
                  data-testid="agent-card"
                  className={cn("flex flex-col gap-3 rounded-lg border bg-card p-4", i === 0 && "border-state-waiting/50")}
                >
                  <div className="flex items-baseline gap-3">
                    <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{t.title}</h3>
                    <span className="shrink-0 text-xs text-muted-foreground">{elapsed(agent?.since, now)}</span>
                  </div>
                  <p className="truncate text-xs text-muted-foreground">{[branchOf(t, worktrees), t.topic ?? agent?.name].filter(Boolean).join(" · ")}</p>
                  {i === 0 && agent?.waitingFor && <p className="truncate text-xs text-state-waiting">{agent.waitingFor}</p>}
                  <pre className="max-h-32 min-h-10 overflow-hidden rounded-md bg-terminal px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
                    {lines.length > 0 ? lines.join("\n") : tr("Chưa có output")}
                  </pre>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {t.exited ? (
                      <span className="rounded-full bg-state-error/15 px-2 py-0.5 text-xs text-state-error">{tr("Đã thoát")}</span>
                    ) : (
                      agent && <StatusPill agent={agent} className="text-xs" />
                    )}
                    {t.id in queued && (
                      <span title={agent ? queueNote(agent.status) : undefined} className="rounded-full bg-state-shell/15 px-2 py-0.5 text-xs text-state-shell">
                        {tr("1 prompt chờ")}
                      </span>
                    )}
                    {(tasksOf?.(t.id) ?? 0) > 0 && (
                      <button
                        type="button"
                        className="rounded-full bg-state-busy/15 px-2 py-0.5 text-xs text-state-busy hover:bg-state-busy/25"
                        title={tr("Lệnh nền và subagent đang chạy. Bấm để xem và dừng.")}
                        onClick={onTasks}
                      >
                        {tr("{count} tác vụ nền", { count: tasksOf!(t.id) })}
                      </button>
                    )}
                    <span className="ml-auto flex gap-2">
                      {agent && !t.exited && (agent.status === "busy" || agent.status === "shell" || needsYou(agent)) && (
                        <Button variant="ghost" size="sm" aria-label={tr("Dừng {title} trên bảng", { title: t.title })} onClick={() => onStop(t.id)}>
                          <Square data-icon="inline-start" />
                          {tr("Dừng")}
                        </Button>
                      )}
                      <Button variant="outline" size="sm" aria-label={tr("Mở {title}", { title: t.title })} onClick={() => onOpen(t)}>
                        {tr("Mở")}
                      </Button>
                    </span>
                  </div>
                </article>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
