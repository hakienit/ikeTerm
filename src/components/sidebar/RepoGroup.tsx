import { useState } from "react";
import { ChevronDown, CloudOff, Star, Ellipsis, History, GitBranchPlus, HardDrive, Trash2, TriangleAlert, type LucideIcon } from "lucide-react";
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
import { useGitRefresh } from "@/lib/useGitRefresh";
import { RefreshFolder } from "@/components/RefreshFolder";
import { needsYou, type AgentInfo, type PastSession, type Tab, type Worktree, type WorktreeStatus } from "@/types";
import { countsText, tabDir, primaryOf, worktreeColor, sizeText } from "@/lib/worktrees";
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
  /** Why git would not list this repo's worktrees. */
  listError?: string;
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
  listError,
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
  /** The worktree whose "no automatic fetch" sentence is shown under its row. */
  const [noFetchOpen, setNoFetchOpen] = useState<string | null>(null);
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
      {listError && <GitSentence text={listError} testid="repo-refused" refresh={path ? { path, late: worktreeStatus[path]?.late } : undefined} />}
      {collapsed
        ? null
        : path === null || worktrees.length === 0
          ? byPriority(tabs, agents).map((t) => row(t, "ml-4"))
          : listed.map((w) => (
              <div key={w.path} className="@container flex flex-col gap-1">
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
                      className="h-auto min-w-0 flex-auto justify-start p-2.5 text-left font-normal text-foreground/90 @max-[14rem]:-ml-1 @max-[14rem]:px-1"
                      title={`${w.branch ?? "(detached)"}\n${w.path}\n${tr("Mở hoặc chuyển tới worktree. Chuột phải để xem thêm.")}`}
                      onClick={() => onOpenWorktree(path, w)}
                    >
                      <span className="truncate">{w.branch ?? "(detached)"}</span>
                    </Button>
                    {w === primary && (
                      <span
                        title={tr("Worktree chính của repo")}
                        className={cn(
                          "flex shrink-0 items-center gap-0.5 rounded-chip bg-primary/15 px-1.5 py-0.5 text-(length:--text-2xs) text-primary @max-[14rem]:-ml-1 @max-[14rem]:px-1",
                          rank(w) === 0 && "@max-[15rem]:hidden",
                        )}
                      >
                        <Star className="size-2.5" />
                        {/* the word goes before the name is under its 54 px: it needs more room beside the no-fetch icon or "cần bạn" */}
                        <span
                          className={
                            rank(w) === 0
                              ? "@max-[20rem]:hidden"
                              : worktreeStatus[w.path]?.noFetch && !worktreeStatus[w.path].refused
                                ? "@max-[17rem]:hidden"
                                : "@max-[14rem]:hidden"
                          }
                        >
                          primary
                        </span>
                      </span>
                    )}
                    {rank(w) === 0 && (
                      <Badge variant="waiting" size="sm" className="shrink-0">
                        {tr("cần bạn")}
                      </Badge>
                    )}
                    {view.gitMeta && <StatusText status={worktreeStatus[w.path]} />}
                    {worktreeStatus[w.path]?.refused ? (
                      // on the row itself, so its numbers do not read as the whole state; one mark for both, the row has no room for two
                      <span
                        role="img"
                        aria-label={skipWords(worktreeStatus[w.path])}
                        title={skipWords(worktreeStatus[w.path])}
                        className="-ml-1 shrink-0 text-state-waiting"
                      >
                        <TriangleAlert className="size-3.5" />
                      </span>
                    ) : (
                      worktreeStatus[w.path]?.noFetch && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          className="-ml-1 shrink-0 text-state-waiting hover:text-state-waiting aria-expanded:text-state-waiting @max-[14rem]:w-4"
                          aria-label={worktreeStatus[w.path].noFetch}
                          title={worktreeStatus[w.path].noFetch}
                          aria-expanded={noFetchOpen === w.path}
                          onClick={() => setNoFetchOpen((p) => (p === w.path ? null : w.path))}
                        >
                          <CloudOff />
                        </Button>
                      )
                    )}
                    {view.gitMeta && worktreeDisk[w.path] !== undefined && (
                      // gives way before anything else, as a whole: with no room it wraps behind the empty item, out of the one-line box
                      <span className="-ml-2 flex h-4 min-w-0 shrink-[9999] flex-wrap justify-end overflow-hidden @max-[17rem]:hidden">
                        <span aria-hidden className="h-4 w-0" />
                        <span
                          className="flex items-center gap-1 pl-2 whitespace-nowrap tabular-nums"
                          title={tr("Dung lượng thư mục worktree trên đĩa, không phải RAM. Gồm cả cache build như target/ và node_modules.")}
                        >
                          <HardDrive aria-hidden className="size-3" />
                          {sizeText(worktreeDisk[w.path])}
                        </span>
                      </span>
                    )}
                    {w.prunable && (
                      <Badge variant="outline" className="shrink-0 text-state-waiting">
                        {tr("thư mục mất")}
                      </Badge>
                    )}
                  </div>
                </WorktreeMenu>
                {worktreeStatus[w.path]?.refused && (
                  <GitSentence
                    text={worktreeStatus[w.path].refused!}
                    more={worktreeStatus[w.path].noFetch}
                    testid="worktree-refused"
                    refresh={{ path: w.path, late: worktreeStatus[w.path].late }}
                  />
                )}
                {noFetchOpen === w.path && worktreeStatus[w.path]?.noFetch && !worktreeStatus[w.path].refused && (
                  <p className={cn(UNDER_ROW, "text-xs text-muted-foreground [overflow-wrap:anywhere]")}>{worktreeStatus[w.path].noFetch}</p>
                )}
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

/** Everything a row's one warning mark has to say. */
const skipWords = (s: WorktreeStatus) => [s.refused, s.noFetch].filter(Boolean).join("\n");

/** A line that belongs to the row above it: close under it, its text starting where the branch name does. */
const UNDER_ROW = "-mt-1 mb-1 ml-4 py-1 pr-3 pl-9.5 @max-[15rem]:pl-7";

/** A sentence of git's side, as it came: two lines until pressed; a screen reader and `title` always have all of it. */
function GitSentence({ text, more, testid, refresh }: { text: string; more?: string; testid: string; refresh?: { path: string; late?: true } }) {
  const [all, setAll] = useState(false);
  const { folders } = useGitRefresh();
  const held = refresh && folders[refresh.path];
  // a refresh by hand that was refused says why in the place of the sentence
  const said = (refresh?.late && held?.error) || text;
  const sentence = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      data-testid={testid}
      className={cn(UNDER_ROW, "h-auto justify-start text-left text-xs font-normal whitespace-normal text-muted-foreground")}
      title={said}
      aria-expanded={all}
      onClick={() => setAll((v) => !v)}
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className={cn(!all && "line-clamp-2")}>{said}</span>
        {all && more && <span className="mt-1 block">{more}</span>}
      </span>
    </Button>
  );
  // our own run keeps its button, whatever a status read says of the folder meanwhile
  if (!refresh || !(refresh.late || held?.running)) return sentence;
  return (
    <div className="flex items-center gap-1 pr-1.5 [&>:first-child]:flex-1">
      {sentence}
      <RefreshFolder path={refresh.path} />
    </div>
  );
}

/** `±3 ↑1 ↓2`: changed files, commits ahead of and behind upstream. Shows nothing when there is no number above zero. */
function StatusText({ status }: { status: WorktreeStatus | undefined }) {
  const counts = status ? countsText(status) : "";
  if (!counts) return null;
  return (
    <span className="shrink-0 whitespace-nowrap tabular-nums text-state-waiting/80 @max-[14rem]:-ml-1" title={tr("File đã đổi, commit ahead/behind upstream")}>
      {counts}
    </span>
  );
}
