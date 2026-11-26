import { FolderOpen, GitBranch, TriangleAlert } from "lucide-react";
import { tr } from "@/lib/i18n";
import { gb } from "@/lib/memory";
import type { MemoryWatch } from "@/app/useMemoryWatch";
import { cn } from "@/lib/utils";

type Props = { repo: string | null; branch: string | null; memory: MemoryWatch; busyCount: number; maxBusy: number; tabCount: number };

/** The status bar under the app: the repo, the branch, the machine's RAM against the tabs', too many busy agents, the tab count. */
export function StatusFooter({ repo, branch, memory: { system, tabsBytes, memLevel }, busyCount, maxBusy, tabCount }: Props) {
  return (
    <footer className="flex h-7 shrink-0 items-center justify-between gap-4 border-t bg-sidebar px-4 text-xs text-muted-foreground">
      <span className="flex min-w-0 items-center gap-1.5" title={repo ?? undefined}>
        <FolderOpen className="size-3.5 shrink-0" />
        <span className="truncate">{repo ?? tr("Không thuộc repo")}</span>
      </span>
      <span className="flex shrink-0 items-center gap-3 tabular-nums">
        {branch && (
          <span className="flex items-center gap-1" title={tr("Branch của worktree đang chọn")}>
            <GitBranch className="size-3.5" />
            {branch}
          </span>
        )}
        {system && (
          <span
            className={cn("flex items-center gap-1", memLevel === "warn" && "text-state-waiting", memLevel === "danger" && "text-state-error")}
            title={tr(
              "RAM của mọi tab (agent, subagent, lệnh nền, dev server) và phần RAM còn trống của máy. Cảnh báo khi các tab dùng quá nửa RAM hoặc máy còn dưới 20%.",
            )}
          >
            {memLevel !== "ok" && <TriangleAlert className="size-3.5" />}
            {tr("RAM máy {used}/{total} ({free}% trống) · tab {tabs}", {
              used: gb((system.totalBytes * (100 - system.freePercent)) / 100),
              total: gb(system.totalBytes),
              free: system.freePercent,
              tabs: gb(tabsBytes),
            })}
          </span>
        )}
        {busyCount > maxBusy && (
          <span
            className="flex items-center gap-1 text-state-waiting"
            title={tr("Nhiều agent chạy cùng lúc dùng quota nhanh hơn. Ngưỡng maxBusyAgents trong config.json.")}
          >
            <TriangleAlert className="size-3.5" />
            {tr("{count} agent đang chạy (ngưỡng {max})", { count: busyCount, max: maxBusy })}
          </span>
        )}
        {tabCount} tab
      </span>
    </footer>
  );
}
