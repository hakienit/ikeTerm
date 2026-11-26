import { Activity, BellOff, Bot, ListX, Sparkles, Square, TerminalSquare, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { AgentDot, elapsed, queueNote, statusLabel, stuckNote } from "@/components/AgentStatus";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { needsYou, type AgentInfo, type Tab } from "@/types";

type RowProps = {
  tab: Tab;
  agent: AgentInfo | undefined;
  subagents: number;
  queued: boolean;
  monitors?: number;
  onCancelQueued: (id: string) => void;
  onStop: (id: string) => void;
  now: number;
  indent: string;
  active: boolean;
  onSelect: (tab: Tab) => void;
  onClose: (id: string) => void;
  onRename: (tab: Tab) => void;
  onDrag?: (tab: Tab, e: React.PointerEvent) => void;
};

/** Tabs that need a look come first: waiting, then idle, then busy, then the rest. The sort is stable, so ties keep the strip order. */
const RANK: Record<string, number> = { waiting: 0, idle: 1, busy: 2 };
export function byPriority(tabs: Tab[], agents: Record<string, AgentInfo>): Tab[] {
  const rank = (t: Tab) => RANK[agents[t.id]?.status ?? ""] ?? 3;
  return [...tabs].sort((a, b) => rank(a) - rank(b));
}

export function TabRow({
  tab,
  agent,
  subagents,
  queued,
  monitors = 0,
  onCancelQueued,
  onStop,
  now,
  indent,
  active,
  onSelect,
  onClose,
  onRename,
  onDrag,
}: RowProps) {
  return (
    <div
      className={cn(
        "group relative flex items-center gap-2 rounded-md pr-2.5 pl-3 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground",
        indent,
        active && "bg-sidebar-accent text-foreground shadow-[inset_2px_0_0_var(--primary)]",
      )}
    >
      <Button
        variant="row"
        size="row"
        type="button"
        className="p-0 hover:bg-transparent flex min-w-0 flex-1 items-start gap-2.5 py-2.5 text-left"
        title={`${tab.title}\n${tr("Bấm đúp để đổi tên. Kéo vào lưới pane để mở cạnh nhau.")}`}
        onClick={() => onSelect(tab)}
        onPointerDown={onDrag ? (e) => onDrag(tab, e) : undefined}
        onDoubleClick={() => onRename(tab)}
      >
        <TabIcon tab={tab} className="mt-0.5 size-3.5 shrink-0" />
        <span className="min-w-0 flex-1">
          {/* A long name wraps to a second line instead of being cut. */}
          <span className="line-clamp-2 break-words">{tab.title}</span>
          {agent && !tab.exited && (
            <span className="mt-1 block truncate text-xs text-muted-foreground" data-testid="agent-line">
              {/* The topic is left out when it is already the tab's name. */}
              {[tab.topic ?? agent.name, statusLabel(agent.status), elapsed(agent.since, now), queued && queueNote(agent.status)]
                .filter((x, i) => x && !(i === 0 && x === tab.title))
                .join(" · ")}
            </span>
          )}
          {agent && !tab.exited && stuckNote(agent, now) && (
            <span
              className="mt-0.5 block truncate text-xs text-state-waiting"
              title={tr("Transcript không đổi trong lúc agent chạy. Một lệnh build hay test dài cũng trông như vậy. Bấm Dừng nếu nó kẹt thật.")}
            >
              {stuckNote(agent, now)}
            </span>
          )}
        </span>
        {subagents > 0 && (
          <Badge
            variant="shell"
            size="sm"
            title={tr("{count} subagent đang chạy", { count: subagents })}
            className="mt-0.5 flex shrink-0 items-center gap-0.5 px-1 tabular-nums"
          >
            <Bot className="size-3" />
            {subagents}
          </Badge>
        )}
        {monitors > 0 && (
          <span
            title={tr("Nhận sự kiện từ {count} monitor", { count: monitors })}
            className="mt-0.5 flex shrink-0 items-center gap-0.5 rounded-[5px] bg-primary/15 px-1 text-(length:--text-caption) text-primary"
          >
            <Activity className="size-3" />
            {monitors}
          </span>
        )}
        {tab.muted && <BellOff role="img" aria-label={tr("Đã tắt thông báo")} className="size-3.5 shrink-0" />}
        <span className="mt-0.5 flex shrink-0">{tab.exited ? <span className="text-xs">{tr("đã thoát")}</span> : <AgentDot agent={agent} />}</span>
      </Button>
      {/* Hover actions float over the row's end, so they take no width from the name. Invisible, they take no clicks either. */}
      <div
        className={cn(
          "absolute top-1.5 right-1 flex items-center rounded-md bg-sidebar-accent",
          queued
            ? ""
            : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 has-[[data-state=open]]:pointer-events-auto has-[[data-state=open]]:opacity-100",
        )}
      >
        {/* A queued prompt keeps the actions shown, so its cancel button is always reachable. */}
        {queued && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={tr("Hủy prompt xếp hàng của {title}", { title: tab.title })}
            title={tr("Hủy prompt xếp hàng")}
            onClick={() => onCancelQueued(tab.id)}
          >
            <ListX />
          </Button>
        )}
        {(agent?.status === "busy" || agent?.status === "shell" || needsYou(agent)) && !tab.exited && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={tr("Dừng agent {title}", { title: tab.title })}
            title={tr("Dừng việc đang làm (gửi Esc), giữ tab và phiên. Lệnh nền vẫn chạy.")}
            onClick={() => onStop(tab.id)}
          >
            <Square />
          </Button>
        )}
        <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng {title}", { title: tab.title })} onClick={() => onClose(tab.id)}>
          <X />
        </Button>
      </div>
    </div>
  );
}

export function TabIcon({ tab, className }: { tab: Tab; className?: string }) {
  const Icon = tab.command.length === 0 ? TerminalSquare : Sparkles;
  return <Icon className={className} />;
}
