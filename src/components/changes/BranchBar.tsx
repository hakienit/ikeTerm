/** The branch bar: switch and merge a branch, fetch and pull, and the note while a merge is open. */
import { toast } from "@/lib/toast";
import { ArrowDown, ChevronDown, GitBranch, GitMerge, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import type { ChangesState } from "@/components/changes/ChangesPanel";

/** Branches of the worktree, fetch and pull; a note with an abort while a merge waits. */
export function BranchBar({ c }: { c: ChangesState }) {
  const { abortMerge, act, branches, path, running } = c;
  return (
    <>
      {path && branches && (
        <div className="flex shrink-0 items-center gap-1 border-b px-3 py-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="xs"
                className="min-w-0"
                aria-label={tr("Branch hiện tại: {branch}", { branch: branches.current ?? "detached" })}
                title={tr("Đổi branch")}
                disabled={running !== null}
              >
                <GitBranch data-icon="inline-start" />
                <span className="truncate">{branches.current ?? "(detached)"}</span>
                <ChevronDown data-icon="inline-end" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-80 w-max overflow-y-auto">
              <DropdownMenuLabel>{tr("Đổi sang branch")}</DropdownMenuLabel>
              {branches.local
                .filter((b) => b !== branches.current)
                .map((b) => (
                  <DropdownMenuItem
                    key={b}
                    onSelect={() => void act("switch", "git_switch", { branch: b }, () => toast.success(tr("Đã đổi sang {branch}.", { branch: b })))}
                  >
                    {b}
                  </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {branches.current && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  className="shrink-0"
                  aria-label={tr("Merge vào {branch}", { branch: branches.current })}
                  title={tr("Merge một branch vào branch hiện tại")}
                  disabled={running !== null || branches.merging}
                >
                  <GitMerge data-icon="inline-start" />
                  Merge
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-80 w-max overflow-y-auto">
                <DropdownMenuLabel>{tr("Merge vào {branch}", { branch: branches.current })}</DropdownMenuLabel>
                {branches.local
                  .filter((b) => b !== branches.current)
                  .map((b) => (
                    <DropdownMenuItem
                      key={b}
                      onSelect={() => void act("merge", "git_merge", { branch: b }, () => toast.success(tr("Đã merge {branch}.", { branch: b })))}
                    >
                      {b}
                    </DropdownMenuItem>
                  ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            className="ml-auto"
            aria-label="Fetch"
            title={tr("Lấy branch mới từ remote, không đổi file")}
            disabled={running !== null}
            onClick={() => void act("fetch", "git_fetch", {}, () => toast.success(tr("Đã fetch.")))}
          >
            <RefreshCw className={cn(running === "fetch" && "animate-spin")} />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Pull"
            title={tr("Pull khi chỉ cần fast-forward, không tự merge")}
            disabled={running !== null}
            onClick={() => void act("pull", "git_pull", {}, () => toast.success(tr("Đã pull.")))}
          >
            <ArrowDown />
          </Button>
        </div>
      )}
      {branches?.merging && (
        <div
          role="status"
          aria-label={tr("Đang merge")}
          className="flex shrink-0 items-center gap-2 border-b bg-state-waiting/10 px-4 py-2 text-xs text-state-waiting"
        >
          <span className="min-w-0 flex-1">{tr("Đang merge. Sửa file xung đột, stage rồi commit.")}</span>
          <Button variant="outline" size="xs" disabled={running !== null} onClick={() => void abortMerge()}>
            {tr("Hủy merge")}
          </Button>
        </div>
      )}
    </>
  );
}
