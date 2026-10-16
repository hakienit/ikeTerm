import { ChartColumn, ChevronRight, GitCompare, GitFork, LayoutGrid, Scale, Send, Sparkles } from "lucide-react";
import { basename } from "@/components/Sidebar";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";

const isMac = navigator.platform.startsWith("Mac");

type Props = {
  repo: string | null;
  branch: string | null;
  tabTitle: string | null;
  grid: boolean;
  onToggleGrid: () => void;
  onAsk: () => void;
  onUsage: () => void;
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
export function TopBar({ repo, branch, tabTitle, grid, onToggleGrid, onAsk, onUsage, changes, onToggleChanges, onFanOut, onParallel, onCompare, needCount, busyCount }: Props) {
  return (
    <header data-tauri-drag-region className="flex h-10 shrink-0 items-center justify-between gap-3 border-b bg-sidebar px-3">
      <div className="flex min-w-0 items-center gap-1.5 text-sm" title={repo ?? undefined}>
        <span className="truncate font-medium">{repo ? basename(repo) : "Không thuộc repo"}</span>
        {branch && (
          <>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate text-muted-foreground">{branch}</span>
          </>
        )}
        {tabTitle && (
          <>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{tabTitle}</span>
          </>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {(needCount > 0 || busyCount > 0) && (
          <span data-testid="agent-counter" className="flex items-center gap-1.5 text-xs tabular-nums" title="Agent cần bạn / agent đang chạy">
            <span className={needCount > 0 ? "font-medium text-amber-500" : "text-muted-foreground"}>{needCount} cần bạn</span>
            <span className="text-muted-foreground">/ {busyCount} đang chạy</span>
          </span>
        )}
        <Button
          variant={grid ? "secondary" : "ghost"}
          size="icon-sm"
          aria-pressed={grid}
          aria-label="Xem các tab cạnh nhau"
          title="Xem các tab của repo cạnh nhau (tối đa 4×4)"
          onClick={onToggleGrid}
        >
          <LayoutGrid />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Gửi tới worktree mới" title={onParallel ? "Một prompt, nhiều worktree, mỗi worktree một agent" : "Chọn một repo trước"} disabled={!onParallel} onClick={() => onParallel?.()}>
          <GitFork />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="So sánh worktree" title={onCompare ? "So sánh các worktree của đợt vừa tạo" : "Chưa có đợt worktree nào"} disabled={!onCompare} onClick={() => onCompare?.()}>
          <Scale />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Gửi prompt tới nhiều agent" title="Gửi một prompt tới nhiều tab Claude" onClick={onFanOut}>
          <Send />
        </Button>
        <Button
          variant={changes ? "secondary" : "ghost"}
          size="icon-sm"
          aria-pressed={changes}
          aria-label="Thay đổi"
          title={`Thay đổi của worktree (${isMac ? "⌘⇧G" : "Ctrl⇧G"})`}
          onClick={onToggleChanges}
        >
          <GitCompare />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Usage" title={`Usage (${isMac ? "⌘⇧U" : "Ctrl⇧U"})`} onClick={onUsage}>
          <ChartColumn />
        </Button>
        <Button variant="ghost" size="sm" onClick={onAsk} title="Hỏi Claude về text đã chọn">
          <Sparkles data-icon="inline-start" />
          Hỏi Claude
          <Kbd>{isMac ? "⌘⇧A" : "Ctrl⇧A"}</Kbd>
        </Button>
      </div>
    </header>
  );
}
