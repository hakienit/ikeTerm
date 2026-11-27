import { useState } from "react";
import { ChevronDown, Star, Ellipsis, History, GitBranchPlus, HardDrive, Trash2, type LucideIcon } from "lucide-react";
import { elapsed, useNow } from "@/components/AgentStatus";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { needsYou, type AgentInfo, type PastSession, type Tab, type Worktree, type WorktreeStatus } from "@/types";
import { tabDir, primaryOf, worktreeColor, sizeText } from "@/lib/worktrees";
import { TabRow, byPriority } from "@/components/sidebar/TabRow";
import { type SidebarView } from "@/components/sidebar/Sidebar";

export type GroupProps = {
  path: string | null;
  label: string;
  icon: LucideIcon;
  current: boolean;
  tabs: Tab[];
  worktrees: Worktree[];
  agents: Record<string, AgentInfo>;
  subagents: Record<string, number>;
  queued: Record<string, string>;
  /** How many monitors send events to each tab. */
  monitorCounts?: Record<string, number>;
  onCancelQueued: (id: string) => void;
  onStopTab: (id: string) => void;
  worktreeStatus: Record<string, WorktreeStatus>;
  activeId: string | null;
  onSelectRepo: (path: string | null) => void;
  onSelectTab: (tab: Tab) => void;
  onCloseTab: (id: string) => void;
  onNewTask: (repo: string) => void;
  onRemoveWorktree: (repo: string, worktree: Worktree) => void;
  onPinRepo: (path: string) => void;
  onRemoveRepo: (path: string) => void;
  onRenameTab: (tab: Tab) => void;
  onOpenWorktree: (repo: string, worktree: Worktree) => void;
  marked: Record<string, string>;
  onMarkPrimary: (repo: string, path: string) => void;
  worktreeDisk: Record<string, number>;
  onListSessions: (cwd: string) => Promise<PastSession[]>;
  onResumeSession: (repo: string, cwd: string, session: PastSession) => void;
  view: SidebarView;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onDragTab?: (tab: Tab, e: React.PointerEvent) => void;
};

export function RepoGroup({
  path,
  label,
  icon: Icon,
  current,
  tabs,
  worktrees,
  agents,
  subagents,
  queued,
  monitorCounts = {},
  onCancelQueued,
  onStopTab,
  worktreeStatus,
  worktreeDisk,
  onListSessions,
  onResumeSession,
  activeId,
  onSelectRepo,
  onSelectTab,
  onCloseTab,
  onNewTask,
  onRemoveWorktree,
  onPinRepo,
  onRemoveRepo,
  onRenameTab,
  onOpenWorktree,
  marked,
  onMarkPrimary,
  view,
  collapsed,
  onToggleCollapsed,
  onDragTab,
}: GroupProps) {
  // Tabs in a directory that git does not list (a stale or manual path) fall under the main worktree.
  const known = new Set(worktrees.map((w) => w.path));
  const main = worktrees.find((w) => w.isMain)?.path ?? path;
  const waiting = tabs.filter((t) => needsYou(agents[t.id])).length;
  const tabsOf = (w: Worktree) =>
    byPriority(
      tabs.filter((t) => (known.has(tabDir(t) ?? "") ? tabDir(t) : main) === w.path),
      agents,
    );
  const now = useNow();
  const [showEmpty, setShowEmpty] = useState(false);
  // Primary first; worktrees with tabs next (the one that needs you first, or by branch name); those without tabs last, folded.
  const rank = (w: Worktree) => {
    const ts = tabsOf(w);
    if (ts.some((t) => needsYou(agents[t.id]))) return 0;
    if (ts.some((t) => agents[t.id] && agents[t.id].status !== "idle")) return 1;
    return ts.length > 0 ? 2 : 3;
  };
  const primary = primaryOf(path, worktrees, marked);
  const others = worktrees.filter((w) => w !== primary);
  const withTabs = others.filter((w) => tabsOf(w).length > 0);
  const empty = others.filter((w) => tabsOf(w).length === 0);
  const byName = (a: Worktree, b: Worktree) => (a.branch ?? a.path).localeCompare(b.branch ?? b.path);
  withTabs.sort((a, b) => (view.sort === "attention" ? rank(a) - rank(b) : 0) || byName(a, b));
  empty.sort(byName);
  // One or two rows do not crowd the tree; folding starts at three.
  const foldable = view.foldEmpty && empty.length >= 3;
  const folded = foldable && !showEmpty;
  const listed = [...(primary ? [primary] : []), ...withTabs, ...(folded ? [] : empty)];
  const row = (t: Tab, indent: string) => (
    <TabRow
      key={t.id}
      tab={t}
      agent={agents[t.id]}
      subagents={view.subagents ? (subagents[t.id] ?? 0) : 0}
      queued={t.id in queued}
      monitors={monitorCounts[t.id] ?? 0}
      onCancelQueued={onCancelQueued}
      onStop={onStopTab}
      now={now}
      indent={indent}
      active={t.id === activeId}
      onSelect={onSelectTab}
      onClose={onCloseTab}
      onRename={onRenameTab}
      onDrag={onDragTab}
    />
  );
  return (
    <div className="flex flex-col gap-1">
      <div
        className={cn(
          "group relative flex items-center gap-2 rounded-md pr-1.5 pl-1.5 text-sm transition-colors hover:bg-sidebar-accent",
          current && "font-medium",
        )}
      >
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground"
          aria-expanded={!collapsed}
          aria-label={collapsed ? tr("Mở {label}", { label }) : tr("Thu gọn {label}", { label })}
          onClick={onToggleCollapsed}
        >
          <ChevronDown className={cn("transition-transform", collapsed && "-rotate-90")} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="flex h-auto min-w-0 flex-1 items-center justify-start gap-2.5 p-2.5 text-left"
          title={path ?? tr("Tab mở ngoài repo")}
          onClick={() => onSelectRepo(path)}
        >
          <Icon className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{label}</span>
        </Button>
        {waiting > 0 && (
          <Badge className="shrink-0 bg-state-waiting text-black tabular-nums" title={tr("{count} agent cần bạn", { count: waiting })}>
            {tr("{count} cần bạn", { count: waiting })}
          </Badge>
        )}
        <Badge variant="secondary" className="shrink-0 tabular-nums">
          {tabs.length}
        </Badge>
        {/* Repo actions float over the row's end on hover, so they take no width from the name. */}
        {path && (
          <div className="pointer-events-none absolute top-1/2 right-1 flex -translate-y-1/2 items-center rounded-md bg-sidebar-accent opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 has-[[data-state=open]]:pointer-events-auto has-[[data-state=open]]:opacity-100">
            {path && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-xs" aria-label={tr("Tùy chọn repo {label}", { label })} title={tr("Tùy chọn repo")}>
                    <Ellipsis />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-max min-w-48 whitespace-nowrap">
                  <DropdownMenuItem onSelect={() => onPinRepo(path)}>{tr("Đưa lên đầu")}</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {/* A removed repo's tabs would have no group to show in, so its tabs close first. */}
                  <DropdownMenuItem
                    disabled={tabs.length > 0}
                    title={tabs.length > 0 ? tr("Đóng hết tab của repo này trước") : undefined}
                    onSelect={() => onRemoveRepo(path)}
                  >
                    {tabs.length > 0 ? tr("Gỡ khỏi sidebar (còn {count} tab)", { count: tabs.length }) : tr("Gỡ khỏi sidebar")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {path && (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={tr("Workspace mới trong {label}", { label })}
                title={tr("Workspace mới (worktree)")}

                onClick={() => onNewTask(path)}
              >
                <GitBranchPlus />
              </Button>
            )}
          </div>
        )}
      </div>
      {collapsed
        ? null
        : path === null || worktrees.length === 0
          ? byPriority(tabs, agents).map((t) => row(t, "ml-4"))
          : listed.map((w) => (
              <div key={w.path} className="flex flex-col gap-1">
                <WorktreeMenu
                  name={w.branch ?? w.path}
                  primary={w === primary}
                  canRemove={!w.isMain}
                  prunable={!!w.prunable}
                  load={() => onListSessions(w.path)}
                  onPick={(s) => onResumeSession(path, w.path, s)}
                  onMarkPrimary={() => onMarkPrimary(path, w.path)}
                  onRemove={() => onRemoveWorktree(path, w)}
                >
                  <div className="@container group relative ml-4 flex min-w-0 items-center gap-2 rounded-md pr-2.5 pl-3 text-xs text-muted-foreground hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent">
                    <span aria-hidden className="size-2 shrink-0 rounded-[3px]" style={{ background: worktreeColor(w.path, w === primary) }} />
                    <Button
                      type="button"
                      variant="ghost"
                      size="default"
                      className="h-auto min-w-12 flex-1 justify-start truncate p-2.5 text-left font-normal text-foreground/90"
                      title={`${w.branch ?? "(detached)"}\n${w.path}\n${tr("Mở hoặc chuyển tới worktree. Chuột phải để xem thêm.")}`}
                      onClick={() => onOpenWorktree(path, w)}
                    >
                      {w.branch ?? "(detached)"}
                    </Button>
                    {w === primary && (
                      <span
                        title={tr("Worktree chính của repo")}
                        className="flex shrink-0 items-center gap-0.5 rounded-[5px] bg-primary/15 px-1.5 py-0.5 text-(length:--text-2xs) text-primary"
                      >
                        <Star className="size-2.5" />
                        <span className="@max-[14rem]:hidden">primary</span>
                      </span>
                    )}
                    {rank(w) === 0 && (
                      <Badge variant="waiting" size="sm" className="shrink-0">
                        {tr("cần bạn")}
                      </Badge>
                    )}
                    {view.gitMeta && <StatusText status={worktreeStatus[w.path]} />}
                    {view.gitMeta && worktreeDisk[w.path] !== undefined && (
                      <span
                        className="flex shrink-0 items-center gap-1 tabular-nums @max-[17rem]:hidden"
                        title={tr("Dung lượng thư mục worktree trên đĩa, không phải RAM. Gồm cả cache build như target/ và node_modules.")}
                      >
                        <HardDrive aria-hidden className="size-3" />
                        {sizeText(worktreeDisk[w.path])}
                      </span>
                    )}
                    {w.prunable && (
                      <Badge variant="outline" className="shrink-0 text-state-waiting">
                        {tr("thư mục mất")}
                      </Badge>
                    )}
                  </div>
                </WorktreeMenu>
                {tabsOf(w).map((t) => row(t, "ml-8"))}
              </div>
            ))}
      {!collapsed && foldable && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ml-4 flex h-auto items-center justify-start gap-2 px-3 py-2 text-xs font-normal text-muted-foreground"
          aria-expanded={showEmpty}
          onClick={() => setShowEmpty((v) => !v)}
        >
          <ChevronDown className={cn("size-3.5 transition-transform", !showEmpty && "-rotate-90")} />
          {showEmpty ? tr("Ẩn {count} worktree không có tab", { count: empty.length }) : tr("Hiện {count} worktree không có tab", { count: empty.length })}
        </Button>
      )}
    </div>
  );
}

/** Old Claude sessions of one worktree, loaded when the menu opens. Picking one resumes it in a new tab. */
/** Right-click on a worktree row: its old Claude sessions, mark primary, delete. */
function WorktreeMenu({
  name,
  primary,
  canRemove,
  prunable,
  load,
  onPick,
  onMarkPrimary,
  onRemove,
  children,
}: {
  name: string;
  primary: boolean;
  canRemove: boolean;
  prunable: boolean;
  load: () => Promise<PastSession[]>;
  onPick: (s: PastSession) => void;
  onMarkPrimary: () => void;
  onRemove: () => void;
  children: React.ReactNode;
}) {
  const [list, setList] = useState<PastSession[] | null>(null);
  const now = useNow();
  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (!open || prunable) return;
        setList(null);
        void load().then(setList, () => setList([]));
      }}
    >
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent aria-label={name} className="w-max min-w-52 whitespace-nowrap">
        {!prunable && (
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <History />
              {tr("Phiên cũ")}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className="max-h-80 w-80 overflow-y-auto">
              {list === null && <ContextMenuItem disabled>{tr("Đang tải…")}</ContextMenuItem>}
              {list?.length === 0 && <ContextMenuItem disabled>{tr("Không có phiên cũ")}</ContextMenuItem>}
              {list?.map((s) => (
                // Right padding keeps the time clear of the menu's scrollbar.
                <ContextMenuItem key={s.sessionId} onSelect={() => onPick(s)} className="flex justify-between gap-3 pr-4">
                  <span className="min-w-0 truncate">{s.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{elapsed(s.modified, now) || tr("vừa xong")}</span>
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
        )}
        <ContextMenuItem disabled={primary} onSelect={onMarkPrimary}>
          <Star />
          {primary ? tr("Đang là primary") : tr("Đặt làm primary")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        {canRemove ? (
          <ContextMenuItem
            className="text-destructive focus:text-destructive"
            title={prunable ? tr("Bỏ bản ghi worktree trong git (thư mục đã mất, giữ branch)") : undefined}
            onSelect={onRemove}
          >
            <Trash2 />
            {prunable ? tr("Bỏ bản ghi worktree") : tr("Xóa worktree (giữ branch)")}
          </ContextMenuItem>
        ) : (
          // git cannot remove the repo's own folder; the item stays, off, so the menu says why instead of hiding it
          <ContextMenuItem disabled className="items-start">
            <Trash2 className="mt-0.5" />
            <span className="flex flex-col">
              {tr("Xóa worktree (giữ branch)")}
              <span className="text-xs text-muted-foreground">{tr("Thư mục repo chính, không xóa được")}</span>
            </span>
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** `±3 ↑1 ↓2`: changed files, commits ahead of and behind upstream. Shows nothing when all are zero. */
function StatusText({ status }: { status: WorktreeStatus | undefined }) {
  if (!status) return null;
  const parts = [status.changed > 0 && `±${status.changed}`, status.ahead && `↑${status.ahead}`, status.behind && `↓${status.behind}`].filter(Boolean);
  if (parts.length === 0) return null;
  return (
    <span className="shrink-0 tabular-nums text-state-waiting/80" title={tr("File đã đổi, commit ahead/behind upstream")}>
      {parts.join(" ")}
    </span>
  );
}
