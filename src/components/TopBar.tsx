import {
  Armchair,
  ChartColumn,
  ChevronRight,
  Ellipsis,
  GitCompare,
  GitFork,
  LayoutDashboard,
  LayoutGrid,
  PanelLeftOpen,
  Scale,
  Send,
  Settings,
  Sparkles,
  TerminalSquare,
} from "lucide-react";
import { basename } from "@/components/Sidebar";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { Logo } from "@/components/Logo";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const isMac = navigator.platform.startsWith("Mac");

export type View = "terminal" | "agents" | "office";

type Props = {
  /** Sidebar is folded: the bar then carries the logo and the unfold button, on the window-button row. */
  collapsed: boolean;
  onExpand: () => void;
  view: View;
  onView: (view: View) => void;
  repo: string | null;
  branch: string | null;
  tabTitle: string | null;
  grid: boolean;
  onToggleGrid: () => void;
  onAsk: () => void;
  onUsage: () => void;
  onSettings: () => void;
  changes: boolean;
  onToggleChanges: () => void;
  onFanOut: () => void;
  /** Null when no repo is selected. */
  onParallel: (() => void) | null;
  /** Null until a batch of worktrees was made. */
  onCompare: (() => void) | null;
  needCount: number;
  busyCount: number;
};

/** Breadcrumb `repo › branch` on the left, as in Deck. The bar drags the window. */
export function TopBar({
  collapsed,
  onExpand,
  view,
  onView,
  repo,
  branch,
  tabTitle,
  grid,
  onToggleGrid,
  onAsk,
  onUsage,
  onSettings,
  changes,
  onToggleChanges,
  onFanOut,
  onParallel,
  onCompare,
  needCount,
  busyCount,
}: Props) {
  return (
    <header data-tauri-drag-region className="@container flex h-12 shrink-0 items-center justify-between gap-4 border-b bg-sidebar px-4">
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
            <Button
              key={v}
              variant={view === v ? "secondary" : "ghost"}
              size="sm"
              aria-pressed={view === v}
              aria-label={name}
              title={name}
              onClick={() => onView(v)}
            >
              {/* A narrow bar keeps only the icon. */}
              <Icon className="hidden @max-2xl:block" />
              <span className="@max-2xl:hidden">{name}</span>
            </Button>
          ))}
        </div>
        <Button
          variant={grid ? "secondary" : "ghost"}
          size="icon-sm"
          aria-pressed={grid}
          aria-label={tr("Xem các tab cạnh nhau")}
          title={tr("Xem các tab của repo cạnh nhau (tối đa 4×4)")}
          onClick={onToggleGrid}
        >
          <LayoutGrid />
        </Button>
        <Button
          variant={changes ? "secondary" : "ghost"}
          size="icon-sm"
          aria-pressed={changes}
          aria-label={tr("Thay đổi")}
          title={`${tr("Thay đổi của worktree")} (${isMac ? "⌘⇧G" : "Ctrl⇧G"})`}
          onClick={onToggleChanges}
        >
          <GitCompare />
        </Button>
        {/* Less used tools: inline on a wide bar, in a menu when a side panel narrows it. */}
        <div className="flex items-center gap-2 @max-3xl:hidden">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={tr("Gửi tới worktree mới")}
            title={onParallel ? tr("Một prompt, nhiều worktree, mỗi worktree một agent") : tr("Chọn một repo trước")}
            disabled={!onParallel}
            onClick={() => onParallel?.()}
          >
            <GitFork />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={tr("So sánh worktree")}
            title={onCompare ? tr("So sánh các worktree của đợt vừa tạo") : tr("Chưa có đợt worktree nào")}
            disabled={!onCompare}
            onClick={() => onCompare?.()}
          >
            <Scale />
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
          <Button variant="ghost" size="icon-sm" aria-label="Usage" title={`Usage (${isMac ? "⌘⇧U" : "Ctrl⇧U"})`} onClick={onUsage}>
            <ChartColumn />
          </Button>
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
            <DropdownMenuItem disabled={!onParallel} onSelect={() => onParallel?.()}>
              <GitFork />
              {tr("Gửi tới worktree mới")}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!onCompare} onSelect={() => onCompare?.()}>
              <Scale />
              {tr("So sánh worktree")}
            </DropdownMenuItem>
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
        <Button variant="ghost" size="sm" onClick={onAsk} title={tr("Hỏi Claude về text đã chọn")}>
          <Sparkles data-icon="inline-start" />
          {/* Narrow bar (a side panel is open): icon only, the name stays for screen readers. */}
          <span className="@max-3xl:sr-only">{tr("Hỏi Claude")}</span>
          <span className="@max-4xl:hidden">
            <Kbd>{isMac ? "⌘⇧A" : "Ctrl⇧A"}</Kbd>
          </span>
        </Button>
      </div>
    </header>
  );
}
