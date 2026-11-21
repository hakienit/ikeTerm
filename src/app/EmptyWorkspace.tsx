import { FolderOpen, Plus, TerminalSquare } from "lucide-react";
import { basename } from "@/lib/worktrees";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Kbd } from "@/components/ui/kbd";
import { tr } from "@/lib/i18n";
import type { Preset } from "@/types";

const mod = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl⇧";

type Props = { ready: boolean; repo: string | null; presets: Preset[]; onAdd: (preset: Preset) => void; onOpenRepo: () => void };

/** The pane area with no tab on screen: a skeleton while the last run's tabs come back, then a way to open one. */
export function EmptyWorkspace({ ready, repo, presets, onAdd, onOpenRepo }: Props) {
  if (!ready)
    return (
      <div role="status" aria-label={tr("Đang tải")} className="absolute inset-0 flex flex-col gap-3 p-6">
        <div className="h-3 w-2/5 animate-pulse rounded bg-muted motion-reduce:animate-none" />
        <div className="h-3 w-1/4 animate-pulse rounded bg-muted motion-reduce:animate-none" />
      </div>
    );
  return (
    <Empty className="absolute inset-0">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <TerminalSquare />
        </EmptyMedia>
        <EmptyTitle>{repo ? basename(repo) : "ikeTerm"}</EmptyTitle>
        <EmptyDescription>
          {repo ? tr("Repo này chưa có tab nào. Mở một tab để bắt đầu.") : tr("Chọn repo ở thanh bên, hoặc mở một tab Shell.")}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex flex-wrap justify-center gap-2">
          {presets.map((p) => (
            <Button key={p.name} variant="outline" size="sm" onClick={() => onAdd(p)}>
              <Plus data-icon="inline-start" />
              {p.name}
            </Button>
          ))}
          <Button variant="ghost" size="sm" onClick={onOpenRepo}>
            <FolderOpen data-icon="inline-start" />
            {tr("Mở thư mục…")}
          </Button>
        </div>
        <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>
            <Kbd>{mod}T</Kbd> {tr("mở nhanh")}
          </span>
          <span>
            <Kbd>{mod}W</Kbd> {tr("đóng tab")}
          </span>
          <span>
            <Kbd>{mod}1–9</Kbd> {tr("chuyển tab")}
          </span>
        </p>
      </EmptyContent>
    </Empty>
  );
}
