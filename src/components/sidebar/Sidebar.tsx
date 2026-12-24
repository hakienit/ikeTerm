import { useState } from "react";
import { SlidersHorizontal, FolderGit2, GitBranchPlus, Inbox, PanelLeftClose, Plus, Search, type LucideIcon } from "lucide-react";
import { AgentDot, elapsed, useNow } from "@/components/AgentStatus";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { Logo } from "@/components/Logo";
import { ScrollArea } from "@/components/ui/scroll-area";
import { tr } from "@/lib/i18n";
import { usePanelWidth } from "@/lib/panelWidth";
import { cn } from "@/lib/utils";
import { needsYou, type AgentInfo, type PastSession, type Tab, type Worktree, type WorktreeStatus } from "@/types";
import { PRIMARY_KEY, basename, branchOf, loadPrimary } from "@/lib/worktrees";
import { DevBadge } from "@/components/DevBadge";
import { RepoGroup } from "@/components/sidebar/RepoGroup";
import { Rail } from "@/components/sidebar/Rail";

const isMac = navigator.platform.startsWith("Mac");

type Props = {
  repos: string[];
  repo: string | null;
  tabs: Tab[];
  worktrees: Record<string, Worktree[]>;
  agents: Record<string, AgentInfo>;
  /** Running subagents by tab id; tabs with none are left out. */
  subagents: Record<string, number>;
  queued: Record<string, string>;
  /** How many monitors send events to each tab. */
  monitorCounts?: Record<string, number>;
  onCancelQueued: (id: string) => void;
  onStopTab: (id: string) => void;
  worktreeStatus: Record<string, WorktreeStatus>;
  /** Why git would not list a repo's worktrees, by repo. */
  listErrors: Record<string, string>;
  /** Bytes on disk of each worktree folder. */
  worktreeDisk: Record<string, number>;
  /** Claude sessions that ran in a folder and are not open now. */
  onListSessions: (cwd: string) => Promise<PastSession[]>;
  onResumeSession: (repo: string, cwd: string, session: PastSession) => void;
  busyCount: number;
  activeId: string | null;
  onSelectRepo: (path: string | null) => void;
  onSelectTab: (tab: Tab) => void;
  onCloseTab: (id: string) => void;
  onOpenRepo: () => void;
  onLaunch: () => void;
  onNewTask: (repo: string) => void;
  onRemoveWorktree: (repo: string, worktree: Worktree) => void;
  onPinRepo: (path: string) => void;
  onRemoveRepo: (path: string) => void;
  onOpenWorktree: (repo: string, worktree: Worktree) => void;
  onJump: () => void;
  /** Folds the sidebar into a narrow icon rail. */
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /** Double-click on a tab row. */
  onRenameTab: (tab: Tab) => void;
  /** A pointer press on a tab row: the app starts dragging it towards the pane grid. */
  onDragTab?: (tab: Tab, e: React.PointerEvent) => void;
};

/** How the tree looks, chosen from the sidebar's view menu and kept on this machine. */
export type SidebarView = { foldEmpty: boolean; gitMeta: boolean; subagents: boolean; sort: "attention" | "name" };
const VIEW_KEY = "iketerm.sidebarView";
const DEFAULT_VIEW: SidebarView = { foldEmpty: true, gitMeta: true, subagents: true, sort: "attention" };
function loadView(): SidebarView {
  try {
    return { ...DEFAULT_VIEW, ...JSON.parse(localStorage.getItem(VIEW_KEY) ?? "{}") };
  } catch {
    return DEFAULT_VIEW;
  }
}
const COLLAPSED_KEY = "iketerm.collapsedRepos";
function loadCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

/** Repo → worktree → tab tree. Every tab of every repo is one click away. */
export function Sidebar({
  repos,
  repo,
  tabs,
  worktrees,
  agents,
  subagents,
  queued,
  monitorCounts = {},
  onCancelQueued,
  onStopTab,
  worktreeStatus,
  listErrors,
  worktreeDisk,
  onListSessions,
  onResumeSession,
  busyCount,
  activeId,
  onSelectRepo,
  onSelectTab,
  onCloseTab,
  onOpenRepo,
  onLaunch,
  onNewTask,
  onRemoveWorktree,
  onPinRepo,
  onRemoveRepo,
  onOpenWorktree,
  onJump,
  collapsed,
  onToggleCollapsed,
  onRenameTab,
  onDragTab,
}: Props) {
  const [view, setViewState] = useState(loadView);
  const setView = (patch: Partial<SidebarView>) =>
    setViewState((v) => {
      const next = { ...v, ...patch };
      localStorage.setItem(VIEW_KEY, JSON.stringify(next));
      return next;
    });
  const [marked, setMarked] = useState(loadPrimary);
  const markPrimary = (repo: string, path: string) =>
    setMarked((m) => {
      const next = { ...m, [repo]: path };
      localStorage.setItem(PRIMARY_KEY, JSON.stringify(next));
      return next;
    });
  const [collapsedRepos, setCollapsedRepos] = useState(loadCollapsed);
  const setCollapsed = (keys: string[], on: boolean) =>
    setCollapsedRepos((prev) => {
      const next = new Set(prev);
      for (const k of keys) {
        if (on) next.add(k);
        else next.delete(k);
      }
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
      return next;
    });
  const { width, handle } = usePanelWidth("iketerm.sidebarWidth", "left", 288, 240, 480);
  const now = useNow();
  const waitingCount = Object.values(agents).filter(needsYou).length;
  // Every repo's waiting tabs, longest wait first, so the one that needs you most is on top.
  const waiting = tabs.filter((t) => needsYou(agents[t.id])).sort((a, b) => (agents[a.id].since ?? Infinity) - (agents[b.id].since ?? Infinity));
  const groups: { path: string | null; label: string; icon: LucideIcon }[] = [
    ...repos.map((path) => ({ path, label: basename(path), icon: FolderGit2 })),
    ...(tabs.some((t) => t.repo === null) ? [{ path: null, label: tr("Không thuộc repo"), icon: Inbox }] : []),
  ];
  if (collapsed) {
    return (
      <Rail
        groups={groups}
        repo={repo}
        tabs={tabs}
        agents={agents}
        waitingCount={waitingCount}
        onSelectRepo={onSelectRepo}
        onJump={onJump}
        onOpenRepo={onOpenRepo}
        onLaunch={onLaunch}
      />
    );
  }
  return (
    <aside style={{ width }} className="relative flex min-h-0 shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground">
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={tr("Đổi độ rộng thanh bên")}
        title={tr("Kéo để đổi độ rộng, bấm đúp để về mặc định")}
        {...handle}
        className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none after:pointer-events-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors hover:after:bg-primary active:after:bg-primary"
      />
      {/* Top strip holds the macOS traffic lights and drags the window. Same height as the top bar. */}
      <div
        data-tauri-drag-region
        className={cn(
          "flex h-[48px] shrink-0 items-center border-b text-sm font-semibold tracking-tight",
          navigator.platform.startsWith("Mac") ? "pl-[96px]" : "pl-4",
        )}
      >
        <Logo className="mr-2.5 size-[22px] shrink-0" />
        <span className="min-w-0 truncate">ikeTerm</span>
        <DevBadge />
        <Button
          variant="ghost"
          size="icon-sm"
          className="mr-2 ml-2.5 shrink-0 text-muted-foreground [&_svg]:size-[18px]"
          aria-label={tr("Thu gọn thanh bên")}
          title={`${tr("Thu gọn thanh bên")} (${isMac ? "⌘B" : "Ctrl⇧B"})`}
          onClick={onToggleCollapsed}
        >
          <PanelLeftClose />
        </Button>
      </div>
      <div className="shrink-0 px-3 pt-3">
        <Button variant="outline" className="w-full justify-start gap-2 px-3 font-normal text-muted-foreground" onClick={onJump}>
          <Search className="shrink-0" />
          <span className="min-w-0 truncate">{tr("Nhảy tới tab, phiên…")}</span>
          <Kbd className="ml-auto shrink-0">{isMac ? "⌘J" : "Ctrl⇧J"}</Kbd>
        </Button>
      </div>
      {waiting.length > 0 && (
        <section aria-label={tr("Agent cần bạn")} className="flex shrink-0 flex-col gap-2 px-3 pt-5">
          <p className="flex items-center gap-2 px-1 text-(length:--text-2xs) font-semibold tracking-[0.07em] text-muted-foreground uppercase">
            {tr("Cần bạn")}
            <span className="text-state-waiting tabular-nums">{waiting.length}</span>
            <Kbd className="ml-auto normal-case">{isMac ? "⌘⇧N" : "Ctrl⇧N"}</Kbd>
          </p>
          {waiting.map((t) => (
            <Button
              variant="row"
              size="row"
              key={t.id}
              type="button"
              onClick={() => onSelectTab(t)}
              className={cn(
                "flex items-start gap-3 rounded-md border-l-2 border-state-waiting bg-sidebar-accent/60 px-3 py-2.5 text-left transition-colors hover:bg-sidebar-accent",
                t.id === activeId && "bg-sidebar-accent",
              )}
            >
              <span className="mt-0.5">
                <AgentDot agent={agents[t.id]} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate text-sm">{t.title}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {[t.repo ? basename(t.repo) : tr("Không thuộc repo"), branchOf(t, worktrees)].filter(Boolean).join(" · ")}
                </span>
                <span className="truncate text-xs text-state-waiting">
                  {[agents[t.id].waitingFor ?? tr("Cần bạn"), elapsed(agents[t.id].since, now)].filter(Boolean).join(" · ")}
                </span>
              </span>
            </Button>
          ))}
        </section>
      )}
      <div className="flex shrink-0 items-center gap-1 pt-4 pr-2.5 pb-2 pl-4">
        <p
          className="min-w-0 flex-1 truncate text-(length:--text-2xs) font-semibold tracking-[0.07em] text-muted-foreground uppercase"
          title={waitingCount > 0 ? `${tr("Nhảy tới agent cần bạn")} (${navigator.platform.startsWith("Mac") ? "⌘⇧N" : "Ctrl⇧N"})` : undefined}
        >
          {tr("{count} tab", { count: tabs.length })}
          {busyCount > 0 && ` · ${tr("{count} agent đang chạy", { count: busyCount })}`}
          {waitingCount > 0 && ` · ${tr("{count} cần bạn", { count: waitingCount })}`}
        </p>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label={tr("Tuỳ chỉnh sidebar")} title={tr("Tuỳ chỉnh sidebar")}>
              <SlidersHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-max min-w-60">
            <DropdownMenuLabel>{tr("Hiển thị")}</DropdownMenuLabel>
            <DropdownMenuCheckboxItem checked={view.foldEmpty} onCheckedChange={(on) => setView({ foldEmpty: on })} onSelect={(e) => e.preventDefault()}>
              {tr("Gom worktree không có tab")}
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={view.gitMeta} onCheckedChange={(on) => setView({ gitMeta: on })} onSelect={(e) => e.preventDefault()}>
              {tr("Số file đổi, ahead/behind, dung lượng")}
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={view.subagents} onCheckedChange={(on) => setView({ subagents: on })} onSelect={(e) => e.preventDefault()}>
              {tr("Chip đếm subagent")}
            </DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{tr("Sắp xếp worktree")}</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={view.sort} onValueChange={(v) => setView({ sort: v as SidebarView["sort"] })}>
              <DropdownMenuRadioItem value="attention" onSelect={(e) => e.preventDefault()}>
                {tr("Cần chú ý trước")}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="name" onSelect={(e) => e.preventDefault()}>
                {tr("Theo tên nhánh")}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() =>
                setCollapsed(
                  groups.map((g) => g.path ?? ""),
                  true,
                )
              }
            >
              {tr("Thu gọn mọi project")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                setCollapsed(
                  groups.map((g) => g.path ?? ""),
                  false,
                )
              }
            >
              {tr("Mở mọi project")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ScrollArea className="min-h-0 flex-1 [&_[data-radix-scroll-area-viewport]>div]:!block">
        <div className="flex flex-col gap-2 px-2 pb-3">
          {groups.length === 0 && (
            <div className="flex flex-col items-start gap-3 px-2 py-3">
              <p className="text-sm text-muted-foreground">{tr("Chưa có repo nào.")}</p>
              <Button variant="outline" size="sm" onClick={onOpenRepo}>
                <FolderGit2 data-icon="inline-start" />
                {tr("Mở repo")}
              </Button>
            </div>
          )}
          {groups.map((g) => (
            <RepoGroup
              key={g.path ?? "none"}
              {...g}
              current={repo === g.path}
              tabs={tabs.filter((t) => t.repo === g.path)}
              worktrees={g.path ? (worktrees[g.path] ?? []) : []}
              agents={agents}
              subagents={subagents}
              queued={queued}
              monitorCounts={monitorCounts}
              onCancelQueued={onCancelQueued}
              onStopTab={onStopTab}
              worktreeStatus={worktreeStatus}
              listError={g.path ? listErrors[g.path] : undefined}
              worktreeDisk={worktreeDisk}
              onListSessions={onListSessions}
              onResumeSession={onResumeSession}
              activeId={activeId}
              onSelectRepo={onSelectRepo}
              onSelectTab={onSelectTab}
              onCloseTab={onCloseTab}
              onNewTask={onNewTask}
              onRemoveWorktree={onRemoveWorktree}
              onPinRepo={onPinRepo}
              onRemoveRepo={onRemoveRepo}
              onRenameTab={onRenameTab}
              onOpenWorktree={onOpenWorktree}
              marked={marked}
              onMarkPrimary={markPrimary}
              view={view}
              collapsed={collapsedRepos.has(g.path ?? "")}
              onToggleCollapsed={() => setCollapsed([g.path ?? ""], !collapsedRepos.has(g.path ?? ""))}
              onDragTab={onDragTab}
            />
          ))}
        </div>
      </ScrollArea>
      <div className="@container flex shrink-0 gap-2 border-t px-3 py-3">
        <Button variant="outline" size="sm" className="min-w-0 flex-auto" onClick={onOpenRepo}>
          <FolderGit2 data-icon="inline-start" />
          <span className="truncate @max-[16rem]:sr-only">Repo</span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="min-w-0 flex-auto"
          title={`${tr("Workspace mới")} (${isMac ? "⌘N" : "Ctrl⇧N"})`}
          onClick={() => onNewTask(repo ?? repos[0] ?? "")}
        >
          <GitBranchPlus data-icon="inline-start" />
          <span className="truncate @max-[16rem]:sr-only">Workspace</span>
        </Button>
        <Button size="sm" className="min-w-0 flex-auto" onClick={onLaunch}>
          <Plus data-icon="inline-start" />
          <span className="truncate">Tab</span>
        </Button>
      </div>
    </aside>
  );
}
