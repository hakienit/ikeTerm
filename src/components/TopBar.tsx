import {
  Activity,
  Armchair,
  Cpu,
  ChartColumn,
  ChevronRight,
  Ellipsis,
  GitCompare,
  FileText,
  Globe,
  History,
  LayoutDashboard,
  LayoutGrid,
  PanelLeftOpen,
  Send,
  Settings,
  TerminalSquare,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { basename } from "@/lib/worktrees";
import { Button } from "@/components/ui/button";
import { QuotaMenu } from "@/components/QuotaMenu";
import type { ClaudeAccount } from "@/types";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Logo } from "@/components/Logo";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const isMac = navigator.platform.startsWith("Mac");

export type View = "terminal" | "agents" | "office";

type Props = {
  /** Sidebar is folded: the bar then carries the logo and the unfold button, on the window-button row. */
  collapsed: boolean;
  /** No sidebar on the left: leave room for the macOS window buttons. */
  windowInset?: boolean;
  onExpand: () => void;
  view: View;
  onView: (view: View) => void;
  repo: string | null;
  branch: string | null;
  tabTitle: string | null;
  grid: boolean;
  onToggleGrid: () => void;
  onUsage: () => void;
  /** Accounts and the config dir claude tabs use now, for the quota menu. */
  accounts: ClaudeAccount[];
  inUse: string | null;
  onManageAccounts: () => void;
  onSettings: () => void;
  changes: boolean;
  onToggleChanges: () => void;
  monitor: boolean;
  tasks: boolean;
  /** Null when no repo is selected: there are no sessions to list. */
  sessions: boolean | null;
  onToggleSessions: () => void;
  /** Running background commands, subagents and --bg sessions. */
  tasksCount: number;
  onToggleTasks: () => void;
  onToggleMonitor: () => void;
  browser: boolean;
  onToggleBrowser: () => void;
  preview: boolean;
  onTogglePreview: () => void;
  /** Inbox items plus failing monitors: what the Monitor panel wants you to look at. */
  monitorBadge: number;
  onFanOut: () => void;
  /** Null when no repo is selected. */
  needCount: number;
  busyCount: number;
};

/** Breadcrumb `repo › branch` on the left, as in Deck. The bar drags the window. */
export function TopBar({
  collapsed,
  windowInset,
  onExpand,
  view,
  onView,
  repo,
  branch,
  tabTitle,
  grid,
  onToggleGrid,
  onUsage,
  accounts,
  inUse,
  onManageAccounts,
  onSettings,
  changes,
  onToggleChanges,
  monitor,
  tasks,
  sessions,
  onToggleSessions,
  tasksCount,
  onToggleTasks,
  onToggleMonitor,
  browser,
  onToggleBrowser,
  preview,
  onTogglePreview,
  monitorBadge,
  onFanOut,
  needCount,
  busyCount,
}: Props) {
  // The bar's own width (a side panel takes the rest of the window): below 420 px four tools move into the menu. A
  // container query cannot reach the menu, which opens outside the bar.
  const [narrow, setNarrow] = useState(false);
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < 420));
    ro.observe(bar.current!);
    return () => ro.disconnect();
  }, []);
  return (
    <header
      ref={bar}
      data-tauri-drag-region
      className={cn("@container flex h-12 shrink-0 items-center justify-between gap-4 border-b bg-sidebar px-4", windowInset && "pl-[84px]")}
    >
      <div className="flex min-w-0 items-center overflow-hidden">
        {collapsed && (
          <div className="flex shrink-0 items-center text-sm font-semibold tracking-tight">
            <Logo className="mr-2.5 size-[22px] shrink-0" />
            ikeTerm
            <Button
              variant="ghost"
              size="icon-sm"
              className="ml-2.5 text-muted-foreground [&_svg]:size-[18px]"
              aria-label={tr("Mở rộng thanh bên")}
              title={`${tr("Mở rộng thanh bên")} (${isMac ? "⌘B" : "Ctrl⇧B"})`}
              onClick={onExpand}
            >
              <PanelLeftOpen />
            </Button>
            <span aria-hidden className="mx-3 h-4 w-px bg-border" />
          </div>
        )}
        <div className="flex min-w-0 items-center gap-2 text-sm" title={repo ?? undefined}>
          <span className="min-w-0 truncate font-medium">{repo ? basename(repo) : tr("Không thuộc repo")}</span>
          {/* Branch and tab go first when the bar is narrow (a side panel is open); the pane header names the tab. */}
          {branch && (
            <span className="flex min-w-0 items-center gap-2 @max-3xl:hidden">
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate text-muted-foreground">{branch}</span>
            </span>
          )}
          {tabTitle && (
            <span className="flex min-w-0 items-center gap-2 @max-3xl:hidden">
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{tabTitle}</span>
            </span>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {(needCount > 0 || busyCount > 0) && (
          // The sidebar shows the same counts, so the counter is the first thing to go when a side panel narrows the bar.
          <span
            data-testid="agent-counter"
            className="mr-1 flex items-center gap-2 text-xs tabular-nums @max-4xl:hidden"
            title={tr("Agent cần bạn / agent đang chạy")}
          >
            <span className={cn("rounded-full px-2.5 py-0.5", needCount > 0 ? "bg-state-waiting/15 font-medium text-state-waiting" : "text-muted-foreground")}>
              {tr("{count} cần bạn", { count: needCount })}
            </span>
            <span className="text-muted-foreground">/ {tr("{count} đang chạy", { count: busyCount })}</span>
          </span>
        )}
        <div role="group" aria-label={tr("Chế độ xem")} className="flex rounded-lg border p-0.5">
          {(
            [
              ["terminal", "Terminal", TerminalSquare],
              ["agents", "Agents", LayoutDashboard],
              ["office", "Office", Armchair],
            ] as const
          ).map(([v, name, Icon]) => (
            <Button key={v} variant="ghost" size="sm" aria-pressed={view === v} aria-label={name} title={name} onClick={() => onView(v)}>
              {/* A narrow bar keeps only the icon. */}
              <Icon className="hidden @max-2xl:block" />
              <span className="@max-2xl:hidden">{name}</span>
            </Button>
          ))}
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-pressed={grid}
          aria-label={tr("Xem các tab cạnh nhau")}
          title={tr("Xem các tab của repo cạnh nhau (tối đa 4×4)")}
          onClick={onToggleGrid}
        >
          <LayoutGrid />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-pressed={changes}
          aria-label={tr("Thay đổi")}
          title={`${tr("Thay đổi của worktree")} (${isMac ? "⌘⇧G" : "Ctrl⇧G"})`}
          onClick={onToggleChanges}
        >
          <GitCompare />
        </Button>
        {/* In the menu below when a side panel leaves the bar very narrow (they would run past the window). */}
        {!narrow && (
          <>
            <Button
              variant="ghost"
              className="relative"
              size="icon-sm"
              aria-pressed={tasks}
              aria-label={tr("Tác vụ nền ({count})", { count: tasksCount })}
              title={tr("Tác vụ nền")}
              onClick={onToggleTasks}
            >
              <Cpu />
              {tasksCount > 0 && (
                <span className="absolute -top-1 -right-1 grid h-4 min-w-4 place-items-center rounded-full bg-state-busy px-1 text-[10px] font-bold text-black tabular-nums">
                  {tasksCount}
                </span>
              )}
            </Button>
            <Button
              variant="ghost"
              className="relative"
              size="icon-sm"
              aria-pressed={monitor}
              aria-label={monitorBadge ? tr("Monitor, {count} việc cần xem", { count: monitorBadge }) : "Monitor"}
              title="Monitor"
              onClick={onToggleMonitor}
            >
              <Activity />
              {monitorBadge > 0 && (
                <span className="absolute -top-1 -right-1 grid h-4 min-w-4 place-items-center rounded-full bg-state-waiting px-1 text-[10px] font-bold text-black tabular-nums">
                  {monitorBadge}
                </span>
              )}
            </Button>
            <Button variant="ghost" size="icon-sm" aria-pressed={browser} aria-label={tr("Trình duyệt")} title={tr("Trình duyệt")} onClick={onToggleBrowser}>
              <Globe />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-pressed={preview}
              aria-label="ikePreview"
              title={`ikePreview (${isMac ? "⌘⇧V" : "Ctrl+Shift+V"})`}
              onClick={onTogglePreview}
            >
              <FileText />
            </Button>
          </>
        )}
        {/* Less used tools: inline on a wide bar, in a menu when a side panel narrows it. */}
        <div className="flex items-center gap-2 @max-3xl:hidden">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-pressed={!!sessions}
            aria-label={tr("Sessions của repo")}
            title={tr("Sessions của repo")}
            disabled={sessions === null}
            onClick={onToggleSessions}
          >
            <History />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={tr("Gửi prompt tới nhiều agent")}
            title={tr("Gửi một prompt tới nhiều tab Claude")}
            onClick={onFanOut}
          >
            <Send />
          </Button>
          <QuotaMenu accounts={accounts} inUse={inUse} onDetails={onUsage} onManage={onManageAccounts} />
          <Button variant="ghost" size="icon-sm" aria-label={tr("Cài đặt")} title={`${tr("Cài đặt")} (${isMac ? "⌘," : "Ctrl⇧,"})`} onClick={onSettings}>
            <Settings />
          </Button>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="hidden @max-3xl:inline-flex" aria-label={tr("Thêm công cụ")} title={tr("Thêm công cụ")}>
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-max">
            {narrow && (
              <>
                <DropdownMenuItem onSelect={onToggleTasks}>
                  <Cpu />
                  {tr("Tác vụ nền ({count})", { count: tasksCount })}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onToggleMonitor}>
                  <Activity />
                  {monitorBadge ? tr("Monitor, {count} việc cần xem", { count: monitorBadge }) : "Monitor"}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onToggleBrowser}>
                  <Globe />
                  {tr("Trình duyệt")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onTogglePreview}>
                  <FileText />
                  ikePreview
                </DropdownMenuItem>
              </>
            )}
            {sessions !== null && (
              <DropdownMenuItem onSelect={onToggleSessions}>
                <History />
                {tr("Sessions của repo")}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={onFanOut}>
              <Send />
              {tr("Gửi prompt tới nhiều agent")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onUsage}>
              <ChartColumn />
              Usage
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onSettings}>
              <Settings />
              {tr("Cài đặt")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
