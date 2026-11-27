/** The left of the Changes panel: the worktree's file tree (Sources), or its changed files with stage, discard and commit (Changes). */
import { toast } from "@/lib/toast";
import { Archive, ArrowUp, Check, ChevronRight, CopyPlus, Minus, Plus, Undo2 } from "lucide-react";
import { basename } from "@/lib/worktrees";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { ChangesState } from "@/components/changes/ChangesPanel";
import { COLOR, FileIcon, FolderIcon } from "@/components/changes/common";
import { StashDialog, StashList } from "@/components/changes/StashList";
import { ConflictList } from "@/components/changes/ConflictList";
import { useState } from "react";

/** Sources: the worktree's files as a tree, filtered by name, each with its change status. */
export function SourcesTree({ c }: { c: ChangesState }) {
  const { dirty, expanded, file, files, filter, openFile, rows, setExpanded, setFilter, status } = c;
  return (
    <>
      <>
        <div className="shrink-0 p-2 pb-1">
          <Input aria-label={tr("Tìm file")} placeholder={tr("Tìm file…")} value={filter} className="h-7 text-xs" onChange={(e) => setFilter(e.target.value)} />
        </div>
        <ScrollArea className="min-h-0 flex-1 select-none">
          <ul aria-label={tr("Cây file")} className="flex flex-col p-1 pb-3 text-xs">
            {files === null && <li className="px-2 py-1 text-muted-foreground">{tr("Đang tải…")}</li>}
            {files && rows.length === 0 && <li className="px-2 py-1 text-muted-foreground">{tr("Không thấy file")}</li>}
            {rows.map((r) => (
              <li key={r.kind + r.path}>
                <Button
                  type="button"
                  variant="ghost"
                  size="default"
                  title={r.path}
                  aria-expanded={r.kind === "dir" ? expanded.has(r.path) : undefined}
                  aria-current={r.kind === "file" && r.path === file ? "true" : undefined}
                  style={{ paddingLeft: 8 + r.depth * 12 }}
                  className={cn("flex w-full items-center gap-1.5 h-auto py-0.5 pr-2 text-left", r.path === file && "bg-sidebar-accent")}
                  onClick={() =>
                    r.kind === "dir"
                      ? setExpanded((x) => {
                          const next = new Set(x);
                          if (!next.delete(r.path)) next.add(r.path);
                          return next;
                        })
                      : openFile(r.path, "source")
                  }
                >
                  {r.kind === "dir" ? (
                    <>
                      <ChevronRight className={cn("size-3 shrink-0 text-muted-foreground transition-transform", expanded.has(r.path) && "rotate-90")} />
                      <FolderIcon name={r.name} open={expanded.has(r.path)} />
                    </>
                  ) : (
                    <>
                      <span className="w-3 shrink-0" />
                      <FileIcon name={r.name} />
                    </>
                  )}
                  <span className={cn("min-w-0 flex-1 truncate", r.kind === "file" && COLOR[status(r.path) ?? ""])}>{r.name}</span>
                  {r.kind === "dir" && dirty(r.path) && <span className="size-1.5 shrink-0 rounded-full bg-state-waiting" aria-label={tr("có file đã đổi")} />}
                  {r.kind === "file" && status(r.path) && <span className={cn("font-mono", COLOR[status(r.path)!])}>{status(r.path)}</span>}
                </Button>
              </li>
            ))}
          </ul>
        </ScrollArea>
      </>
    </>
  );
}

/** Changes: the commit box, staged and unstaged files with their actions, and applying one to another worktree. */
export function ChangesList({ c }: { c: ChangesState }) {
  const { act, applyTo, changes, closeFile, commit, discardFile, file, message, openFile, running, setMessage, shown, side, staged, targets, unstaged } = c;
  const [stashing, setStashing] = useState(false);
  return (
    <>
      <>
        <div className="flex shrink-0 flex-col gap-2 border-b px-3 py-3">
          <Textarea
            aria-label={tr("Nội dung commit")}
            rows={2}
            value={message}
            placeholder={`${tr("Nội dung commit")} · ${navigator.platform.startsWith("Mac") ? "⌘Enter" : "Ctrl+Enter"}`}
            className="min-h-0 resize-none text-xs"
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && staged.length > 0 && message.trim()) void commit();
            }}
          />
          <div className="flex gap-2">
            <Button
              size="xs"
              className="flex-1"
              disabled={running !== null || staged.length === 0 || !message.trim()}
              title={staged.length === 0 ? tr("Chưa stage file nào") : undefined}
              onClick={() => void commit()}
            >
              <Check data-icon="inline-start" />
              {tr("Commit {count} file", { count: staged.length })}
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={running !== null || !changes?.length}
              title={tr("Cất thay đổi sang một bên")}
              onClick={() => setStashing(true)}
            >
              <Archive data-icon="inline-start" />
              {tr("Stash…")}
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={running !== null}
              title={tr("Push branch hiện tại lên remote. Branch chưa có upstream được push lên origin.")}
              onClick={() => void act("push", "git_push", {}, () => toast.success(tr("Đã push.")))}
            >
              <ArrowUp data-icon="inline-start" />
              {running === "push" ? tr("Đang push…") : "Push"}
            </Button>
          </div>
        </div>
        {changes?.length === 0 && <p className="px-4 py-3 text-xs text-muted-foreground">{tr("Không có thay đổi.")}</p>}
        <ScrollArea className="min-h-0 flex-1 select-none">
          <ConflictList c={c} />
          {[
            {
              key: "staged",
              title: tr("Đã stage"),
              list: staged,
              all: tr("Bỏ stage hết"),
              allIcon: Minus,
              onAll: () => void act("unstage", "git_unstage", { files: [] }),
            },
            {
              key: "unstaged",
              title: tr("Thay đổi"),
              list: unstaged,
              all: tr("Stage hết"),
              allIcon: Plus,
              onAll: () => void act("stage", "git_stage", { files: [] }),
            },
          ]
            .filter((g) => g.list.length > 0)
            .map((g) => (
              <section key={g.key} aria-label={g.title} className="px-3 py-2">
                <div className="flex items-center gap-2 px-2 pb-1 text-(length:--text-2xs) font-semibold tracking-[0.07em] text-muted-foreground uppercase">
                  {g.title}
                  <span className="tabular-nums">{g.list.length}</span>
                  <Button variant="ghost" size="icon-xs" className="ml-auto" aria-label={g.all} title={g.all} disabled={running !== null} onClick={g.onAll}>
                    <g.allIcon />
                  </Button>
                </div>
                <ul className="flex flex-col gap-0.5">
                  {g.list.map((c) => (
                    <li
                      key={c.path}
                      className={cn(
                        "group flex items-center rounded-md pr-1 hover:bg-sidebar-accent",
                        c.path === file && side === g.key && shown === "diff" && "bg-sidebar-accent",
                      )}
                    >
                      <Button
                        type="button"
                        variant="ghost"
                        size="default"
                        title={c.path}
                        aria-label={c.path}
                        aria-pressed={c.path === file && side === g.key && shown === "diff"}
                        onClick={() =>
                          c.path === file && side === g.key && shown === "diff"
                            ? closeFile(c.path)
                            : openFile(c.path, "diff", g.key === "staged" ? "staged" : "unstaged")
                        }
                        className="flex h-auto min-w-0 flex-1 items-center justify-start gap-2 p-1 text-left text-xs font-normal"
                      >
                        <span className={cn("w-3 shrink-0 font-mono", COLOR[c.status])}>{c.status}</span>
                        <FileIcon name={basename(c.path)} />
                        <span className="min-w-0 flex-1 truncate">
                          {basename(c.path)}
                          <span className="ml-2 text-muted-foreground">{c.path.slice(0, c.path.length - basename(c.path).length)}</span>
                        </span>
                      </Button>
                      {g.key === "unstaged" && c.status !== "U" && (
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={tr("Bỏ thay đổi {file}", { file: c.path })}
                          title={tr("Bỏ thay đổi")}
                          disabled={running !== null}
                          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                          onClick={() => void discardFile(c)}
                        >
                          <Undo2 />
                        </Button>
                      )}
                      {g.key === "unstaged" ? (
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={tr("Stage {file}", { file: c.path })}
                          title="Stage"
                          disabled={running !== null}
                          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                          onClick={() => void act("stage", "git_stage", { files: [c.path] })}
                        >
                          <Plus />
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={tr("Bỏ stage {file}", { file: c.path })}
                          title={tr("Bỏ stage")}
                          disabled={running !== null}
                          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                          onClick={() => void act("unstage", "git_unstage", { files: [c.path] })}
                        >
                          <Minus />
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          <StashList c={c} />
        </ScrollArea>
        {stashing && <StashDialog c={c} onClose={() => setStashing(false)} />}
        {targets.length > 0 && (
          <div className="flex shrink-0 items-center justify-end border-t px-3 py-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={tr("Áp sang worktree khác")}
                  title={tr("Chép thay đổi của file này sang worktree khác, không commit")}
                >
                  <CopyPlus data-icon="inline-start" />
                  {tr("Áp sang…")}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {targets.map((w) => (
                  <DropdownMenuItem key={w.path} title={w.path} onSelect={() => void applyTo(w)}>
                    {w.branch ?? basename(w.path)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </>
    </>
  );
}
