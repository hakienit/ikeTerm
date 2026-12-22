import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Activity, BellOff, Columns2, Cpu, GitBranch, RotateCw, Rows2, Sparkles, Square, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { AgentDot, StatusPill, queueNote } from "@/components/AgentStatus";
import { TabIcon } from "@/components/sidebar/TabRow";
import { basename, loadPrimary, primaryOf, tabDir, worktreeColor } from "@/lib/worktrees";
import { TerminalView } from "@/components/TerminalView";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { css, type Rect, type Side, type Zone } from "@/lib/paneTree";
import { tr } from "@/lib/i18n";
import { contextWindow, modelName, resumeCommand, tokensText } from "@/lib/session";
import { usageText, type SessionInfo } from "@/lib/tracking";
import { cn } from "@/lib/utils";
import { needsYou, type AgentInfo, type Preset, type Tab, type TabUsage, type Worktree } from "@/types";

const isMac = navigator.platform.startsWith("Mac");
/** The half of a pane a drop on that side would fill. */
const DROP_BOX: Record<Side, React.CSSProperties> = {
  left: { left: 4, right: "50%", top: 4, bottom: 4 },
  right: { left: "50%", right: 4, top: 4, bottom: 4 },
  top: { left: 4, right: 4, top: 4, bottom: "50%" },
  bottom: { left: 4, right: 4, top: "50%", bottom: 4 },
};

export type PaneProps = {
  tab: Tab;
  /** Place in the grid's order, or -1 when the tab is mounted but hidden. */
  index: number;
  /** Panes on screen. */
  count: number;
  /** Where the pane sits in the grid's box. */
  rect: Rect;
  active: boolean;
  grid: boolean;
  /** The worktrees of the tab's repo, for its branch chip; shown only in a grid of more than one pane. */
  worktrees: Worktree[];
  showRepo: boolean;
  agent: AgentInfo | undefined;
  usage: TabUsage | undefined;
  info: SessionInfo | undefined;
  liveCwd: string | null;
  tasks: number;
  monitors: number;
  queued: boolean;
  trace: string | undefined;
  /** A pane is being dragged; this one is it; this one is where it would land. */
  dragging: boolean;
  dragged: boolean;
  /** Where a pane dropped here would land, or null when nothing is over this pane. */
  dropZone: Zone | null;
  presets: Preset[];
  shellPreset: Preset | undefined;
  onActivate: () => void;
  onRename: () => void;
  onDragStart: (e: React.PointerEvent) => void;
  onTasks: () => void;
  onStop: () => void;
  onAsk: (trace: string) => void;
  /** A stack trace found in the terminal's output, or null when it is gone. */
  onTrace: (trace: string | null) => void;
  onPatch: (patch: Partial<Tab>) => void;
  onClose: () => void;
  onSplit: (preset: Preset, side: Side) => void;
  onToggleGrid: () => void;
  onLeaveGrid: () => void;
};

/** One terminal pane of the grid: its header (title, model, usage, status, actions), the terminal, the context bar, and its context menu. */
export function Pane(p: PaneProps) {
  const { tab: t, agent, info } = p;
  const isShown = p.index >= 0;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <Card
          as="section"
          data-pane={t.id}
          style={isShown ? { position: "absolute", left: css(p.rect.x), top: css(p.rect.y), width: css(p.rect.w), height: css(p.rect.h) } : undefined}
          onMouseDown={p.onActivate}
          className={cn(
            "relative min-h-0 min-w-0 flex-col overflow-hidden bg-terminal",
            p.dragging && "select-none",
            // The pane being dragged fades and greys out, so it reads apart from the pane it would land on.
            p.dragged && "opacity-30 grayscale",
            p.dropZone === "center" && "ring-2 ring-primary",
            isShown ? "flex" : "hidden",
            p.active && p.count > 1 && "border-ring shadow-[inset_0_2px_0_var(--primary)]",
            needsYou(agent) && !p.active && "border-state-waiting shadow-[0_0_0_1px_var(--color-state-waiting)]",
          )}
        >
          {p.dropZone && p.dropZone !== "center" && (
            <div
              aria-hidden
              data-drop-zone={p.dropZone}
              className="pointer-events-none absolute z-20 rounded-lg border-2 border-primary bg-primary/20"
              style={{ left: "50%", right: "50%", top: "50%", bottom: "50%", ...DROP_BOX[p.dropZone] }}
            />
          )}
          <div
            data-pane-header
            onDoubleClick={(e) => !(e.target as HTMLElement).closest("button") && p.onRename()}
            onPointerDown={p.count > 1 ? p.onDragStart : undefined}
            title={p.count > 1 ? tr("Kéo lên mép pane khác để đặt cạnh nó, vào giữa để đổi chỗ") : undefined}
            className={cn(
              // A size container: as the pane narrows, model, usage and monitor info leave first, so the title, status and buttons keep fitting inside the padding.
              "@container flex h-[42px] shrink-0 items-center gap-2.5 overflow-hidden border-b bg-sidebar px-3.5 text-xs text-muted-foreground",
              p.count > 1 && "cursor-grab",
              p.dragging && "cursor-grabbing",
              p.active && "text-foreground",
            )}
          >
            <TabIcon tab={t} className="size-3.5 shrink-0" />
            <span className="min-w-16 flex-1 truncate">{t.title}</span>
            {p.grid && p.count > 1 && t.repo && <PaneWorktree tab={t} list={p.worktrees} showRepo={p.showRepo} />}
            {info?.model && (
              <span className="shrink-0 truncate @max-[640px]:hidden" title={tr("Model và effort của phiên Claude")}>
                {[modelName(info.model), info.effort].filter(Boolean).join(" · ")}
              </span>
            )}
            {p.usage && (
              <span title={tr("CPU và bộ nhớ của tab, gồm mọi tiến trình con")} className="shrink-0 tabular-nums @max-[520px]:hidden">
                {usageText(p.usage)}
              </span>
            )}
            {t.muted && <BellOff role="img" aria-label={tr("Đã tắt thông báo")} className="size-3.5 shrink-0" />}
            {p.tasks > 0 && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                className="flex shrink-0 items-center gap-1 bg-state-busy/15 text-state-busy hover:bg-state-busy/25"
                aria-label={tr("{count} tác vụ nền", { count: p.tasks })}
                title={tr("Lệnh nền và subagent đang chạy. Bấm để xem và dừng.")}
                onClick={p.onTasks}
              >
                <Cpu className="size-3" />
                <span className="@max-[560px]:hidden">{tr("{count} tác vụ nền", { count: p.tasks })}</span>
                <span className="@min-[560px]:hidden">{p.tasks}</span>
              </Button>
            )}
            {p.monitors > 0 && (
              <span className="flex shrink-0 items-center gap-1 rounded-chip bg-primary/15 px-1.5 py-0.5 text-(length:--text-caption) text-primary @max-[560px]:hidden">
                <Activity className="size-3" />
                {tr("nhận từ {count} monitor", { count: p.monitors })}
              </span>
            )}
            {t.exited ? (
              <Badge variant="error" className="shrink-0">
                {tr("Đã thoát")}
              </Badge>
            ) : (
              agent && (
                <>
                  <AgentDot agent={agent} />
                  <StatusPill agent={agent} className="@max-[460px]:hidden" />
                </>
              )
            )}
            {p.queued && (
              <Badge variant="shell" title={agent ? queueNote(agent.status) : undefined} className="shrink-0 @max-[500px]:hidden">
                {tr("1 prompt chờ")}
              </Badge>
            )}
            {!t.exited && agent && (agent.status === "busy" || agent.status === "shell" || needsYou(agent)) && (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={tr("Dừng {title} trong pane", { title: t.title })}
                title={tr("Dừng việc đang làm (gửi Esc), giữ tab và phiên")}
                onClick={p.onStop}
              >
                <Square />
              </Button>
            )}
            {p.trace && (
              <Button variant="ghost" size="xs" onClick={() => p.onAsk(p.trace!)}>
                <Sparkles data-icon="inline-start" />
                {tr("Hỏi Claude về lỗi")}
              </Button>
            )}
            {t.stopping && !t.exited && <Stopping id={t.id} />}
            {t.exited && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() =>
                  p.onPatch({
                    exited: false,
                    pid: null,
                    host: undefined,
                    command: resumeCommand({ command: t.command, sessionId: t.sessionId ?? null }),
                    run: t.run + 1,
                  })
                }
              >
                <RotateCw data-icon="inline-start" />
                {tr("Mở lại")}
              </Button>
            )}
            {p.shellPreset && (
              <>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="@max-[560px]:hidden"
                  aria-label={tr("Chia phải")}
                  title={tr("Chia phải ({key})", { key: isMac ? "⌘D" : "Ctrl⇧D" })}
                  onClick={() => p.onSplit(p.shellPreset!, "right")}
                >
                  <Columns2 />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="@max-[560px]:hidden"
                  aria-label={tr("Chia xuống")}
                  title={tr("Chia xuống ({key})", { key: isMac ? "⌘E" : "Ctrl⇧E" })}
                  onClick={() => p.onSplit(p.shellPreset!, "bottom")}
                >
                  <Rows2 />
                </Button>
              </>
            )}
            <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng {title}", { title: t.title })} onClick={p.onClose}>
              <X />
            </Button>
          </div>
          <div className="min-h-0 flex-1">
            <TerminalView
              key={t.run}
              id={t.id}
              host={t.host}
              command={t.command}
              cwd={tabDir(t)}
              liveCwd={p.liveCwd}
              primary={t.repo ? (loadPrimary()[t.repo] ?? null) : null}
              configDir={t.configDir ?? null}
              active={p.active}
              onSpawn={(pid) => p.onPatch({ pid })}
              onExit={(failed) => p.onPatch({ exited: true, stopping: false, failed })}
              onStopping={(on) => p.onPatch({ stopping: on })}
              onTrace={p.onTrace}
              onTopic={(topic) => p.onPatch({ topic })}
            />
          </div>
          {info?.contextUsed != null && <ContextBar used={info.contextUsed} />}
        </Card>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {p.presets.map((preset) => (
          <ContextMenuItem key={preset.name} onSelect={() => p.onSplit(preset, "right")}>
            {tr("Chia pane với {name}", { name: preset.name })}
            {preset === p.shellPreset && <ContextMenuShortcut>{isMac ? "⌘D" : "Ctrl⇧D"}</ContextMenuShortcut>}
          </ContextMenuItem>
        ))}
        <ContextMenuSub>
          <ContextMenuSubTrigger>{tr("Chia xuống")}</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {p.presets.map((preset) => (
              <ContextMenuItem key={preset.name} onSelect={() => p.onSplit(preset, "bottom")}>
                {preset.name}
                {preset === p.shellPreset && <ContextMenuShortcut>{isMac ? "⌘E" : "Ctrl⇧E"}</ContextMenuShortcut>}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={p.onRename}>{tr("Đổi tên tab")}</ContextMenuItem>
        <ContextMenuItem onSelect={() => p.onPatch({ muted: !t.muted })}>
          {t.muted ? tr("Bật lại thông báo tab này") : tr("Tắt thông báo tab này")}
        </ContextMenuItem>
        <ContextMenuItem onSelect={p.onToggleGrid}>{p.grid ? tr("Chỉ một pane") : tr("Xem lưới")}</ContextMenuItem>
        {p.grid && p.count > 1 && isShown && <ContextMenuItem onSelect={p.onLeaveGrid}>{tr("Bỏ khỏi lưới, giữ tab")}</ContextMenuItem>}
        <ContextMenuItem onSelect={p.onClose}>
          {tr("Đóng pane")}
          <ContextMenuShortcut>{isMac ? "⌘W" : "Ctrl⇧W"}</ContextMenuShortcut>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** A Claude pane's footer: the context window used, as tokens and a percent with a meter. */
function ContextBar({ used }: { used: number }) {
  const c = contextWindow(used);
  return (
    <div
      data-context-bar
      className="flex h-7 shrink-0 items-center gap-2.5 border-t bg-sidebar px-3.5 text-xs text-muted-foreground tabular-nums"
      title={tr("Context window của phiên. Cỡ cửa sổ là ước lượng: 1M khi phiên đã quá 200k.")}
    >
      <span>
        Context {tokensText(c.used)}/{tokensText(c.limit)} tokens · {c.percent}%
      </span>
      <span className="h-1 w-24 overflow-hidden rounded-full bg-muted" aria-hidden>
        <span
          className={cn("block h-full rounded-full", c.percent >= 80 ? "bg-state-waiting" : "bg-primary")}
          style={{ width: `${Math.min(100, c.percent)}%` }}
        />
      </span>
    </div>
  );
}

/** A pane's worktree in the grid: its colour and branch, with the repo when the grid mixes repos. */
function PaneWorktree({ tab, list, showRepo }: { tab: Tab; list: Worktree[]; showRepo: boolean }) {
  const dir = tabDir(tab) ?? tab.repo;
  const wt = list.find((w) => w.path === dir) ?? list.find((w) => w.isMain);
  if (!wt) return null;
  const color = worktreeColor(wt.path, wt === primaryOf(tab.repo, list));
  return (
    <span
      className="flex max-w-48 min-w-0 shrink items-center gap-1 rounded-chip px-1.5 py-0.5 text-(length:--text-caption) @max-[360px]:hidden"
      style={{ color, background: `color-mix(in srgb, ${color} 15%, transparent)` }}
      title={wt.path}
    >
      <GitBranch className="size-3 shrink-0" />
      <span className="truncate">
        {showRepo && tab.repo ? `${basename(tab.repo)} · ` : ""}
        {wt.branch ?? basename(wt.path)}
      </span>
    </span>
  );
}

/** The host has been told to stop the terminal. After a few seconds without the process ending, it says so and offers to try again. */
function Stopping({ id }: { id: string }) {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setStuck(true), 6000);
    return () => clearTimeout(timer);
  }, []);
  return stuck ? (
    <Button
      variant="ghost"
      size="xs"
      title={tr("Terminal chưa thoát sau vài giây. Gửi lại lệnh dừng.")}
      onClick={() => void invoke("pty_kill", { id }).catch(() => {})}
    >
      <Square data-icon="inline-start" />
      {tr("Chưa dừng được, dừng cưỡng bức")}
    </Button>
  ) : (
    <span role="status" className="text-xs text-muted-foreground">
      {tr("Đang dừng…")}
    </span>
  );
}
