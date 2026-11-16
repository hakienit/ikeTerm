import { useState } from "react";
import {
  Activity,
  BellOff,
  Ellipsis,
  History,
  FolderGit2,
  GitBranch,
  GitBranchPlus,
  HardDrive,
  Inbox,
  ListX,
  PanelLeftClose,
  Plus,
  Search,
  Sparkles,
  Square,
  TerminalSquare,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import { AgentDot, elapsed, queueNote, statusLabel, stuckNote, useNow } from "@/components/AgentStatus";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { Logo } from "@/components/Logo";
import { ScrollArea } from "@/components/ui/scroll-area";
import { tr } from "@/lib/i18n";
import { usePanelWidth } from "@/lib/panelWidth";
import { cn } from "@/lib/utils";
import { needsYou, type AgentInfo, type PastSession, type Tab, type Worktree, type WorktreeStatus } from "@/types";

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
};

const isMac = navigator.platform.startsWith("Mac");

/** The directory a tab runs in: its worktree, or the repo root. */
export function tabDir(t: Tab): string | null {
  return t.cwd ?? t.repo;
}

/** Branch of the worktree a tab runs in, or of the main worktree when git does not list its directory. */
export function branchOf(t: Tab, worktrees: Record<string, Worktree[]>): string | null {
  const list = t.repo ? worktrees[t.repo] : undefined;
  return (list?.find((w) => w.path === tabDir(t)) ?? list?.find((w) => w.isMain))?.branch ?? null;
}

/** Repo → worktree → tab tree, as in Orca and Deck. Every tab of every repo is one click away. */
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
}: Props) {
  const { width, handle } = usePanelWidth("iketerm.sidebarWidth", "left", 268, 200, 480);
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
        className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none transition-colors hover:bg-primary/40 active:bg-primary/60"
      />
      {/* Top strip holds the macOS traffic lights and drags the window. Same height as the top bar. */}
      <div
        data-tauri-drag-region
        className={cn("flex h-12 shrink-0 items-center border-b text-sm font-semibold tracking-tight", navigator.platform.startsWith("Mac") ? "pl-20" : "pl-4")}
      >
        <Logo className="mr-2.5 size-[22px] shrink-0" />
        ikeTerm
        <Button
          variant="ghost"
          size="icon-sm"
          className="ml-2.5 text-muted-foreground [&_svg]:size-[18px]"
          aria-label={tr("Thu gọn thanh bên")}
          title={`${tr("Thu gọn thanh bên")} (${isMac ? "⌘B" : "Ctrl⇧B"})`}
          onClick={onToggleCollapsed}
        >
          <PanelLeftClose />
        </Button>
      </div>
      <div className="shrink-0 px-3 pt-3">
        <Button variant="ghost" size="sm" className="w-full justify-start text-muted-foreground" onClick={onJump}>
          <Search data-icon="inline-start" />
          {tr("Nhảy tới tab, phiên…")}
          <Kbd className="ml-auto">{isMac ? "⌘J" : "Ctrl⇧J"}</Kbd>
        </Button>
      </div>
      {waiting.length > 0 && (
        <section aria-label={tr("Agent cần bạn")} className="flex shrink-0 flex-col gap-2 px-3 pt-5">
          <p className="flex items-center gap-2 px-1 text-[10.5px] font-semibold tracking-[0.07em] text-muted-foreground uppercase">
            {tr("Cần bạn")}
            <span className="text-state-waiting tabular-nums">{waiting.length}</span>
            <Kbd className="ml-auto normal-case">{isMac ? "⌘⇧N" : "Ctrl⇧N"}</Kbd>
          </p>
          {waiting.map((t) => (
            <button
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
            </button>
          ))}
        </section>
      )}
      <p
        className="shrink-0 px-4 pt-5 pb-2 text-[10.5px] font-semibold tracking-[0.07em] text-muted-foreground uppercase"
        title={waitingCount > 0 ? `${tr("Nhảy tới agent cần bạn")} (${navigator.platform.startsWith("Mac") ? "⌘⇧N" : "Ctrl⇧N"})` : undefined}
      >
        {tr("{count} tab", { count: tabs.length })}
        {busyCount > 0 && ` · ${tr("{count} agent đang chạy", { count: busyCount })}`}
        {waitingCount > 0 && ` · ${tr("{count} cần bạn", { count: waitingCount })}`}
      </p>
      <ScrollArea className="min-h-0 flex-1 [&_[data-radix-scroll-area-viewport]>div]:!block">
        <div className="flex flex-col gap-3 px-2 pb-3">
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
            />
          ))}
        </div>
      </ScrollArea>
      <div className="flex shrink-0 gap-2 border-t px-3 py-3">
        <Button variant="outline" size="sm" className="flex-1" onClick={onOpenRepo}>
          <FolderGit2 data-icon="inline-start" />
          Repo
        </Button>
        <Button size="sm" className="flex-1" onClick={onLaunch}>
          <Plus data-icon="inline-start" />
          Tab
        </Button>
      </div>
    </aside>
  );
}

type GroupProps = {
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
  worktreeDisk: Record<string, number>;
  onListSessions: (cwd: string) => Promise<PastSession[]>;
  onResumeSession: (repo: string, cwd: string, session: PastSession) => void;
};

function RepoGroup({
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
  return (
    <div className="flex flex-col gap-1">
      <div className={cn("group flex items-center gap-2.5 rounded-md pr-1 pl-2.5 text-sm transition-colors hover:bg-sidebar-accent", current && "font-medium")}>
        <button
          type="button"
          title={path ?? tr("Tab mở ngoài repo")}
          onClick={() => onSelectRepo(path)}
          className="flex min-w-0 flex-1 items-center gap-2.5 py-2 text-left"
        >
          <Icon className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{label}</span>
        </button>
        {path && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={tr("Tùy chọn repo {label}", { label })}
                title={tr("Tùy chọn repo")}
                className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
              >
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
            aria-label={tr("Task mới trong {label}", { label })}
            title={tr("Task mới (worktree)")}
            className="opacity-0 group-hover:opacity-100"
            onClick={() => onNewTask(path)}
          >
            <GitBranchPlus />
          </Button>
        )}
        {waiting > 0 && (
          <Badge className="shrink-0 bg-amber-500 text-black tabular-nums" title={tr("{count} agent cần bạn", { count: waiting })}>
            {tr("{count} cần bạn", { count: waiting })}
          </Badge>
        )}
        <Badge variant="secondary" className="shrink-0 tabular-nums">
          {tabs.length}
        </Badge>
      </div>
      {path === null || worktrees.length === 0
        ? byPriority(tabs, agents).map((t) => (
            <TabRow
              key={t.id}
              tab={t}
              agent={agents[t.id]}
              subagents={subagents[t.id] ?? 0}
              queued={t.id in queued}
              monitors={monitorCounts[t.id] ?? 0}
              onCancelQueued={onCancelQueued}
              onStop={onStopTab}
              now={now}
              indent="ml-4"
              active={t.id === activeId}
              onSelect={onSelectTab}
              onClose={onCloseTab}
              onRename={onRenameTab}
            />
          ))
        : worktrees.map((w) => (
            <div key={w.path} className="flex flex-col gap-0.5">
              <div className="group relative ml-4 flex items-center gap-2 rounded-md pr-2 pl-2.5 text-xs text-muted-foreground hover:bg-sidebar-accent">
                <GitBranch className="size-3.5 shrink-0" />
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate py-2 text-left"
                  title={`${w.branch ?? "(detached)"}\n${w.path}\n${tr("Mở hoặc chuyển tới worktree")}`}
                  onClick={() => onOpenWorktree(path, w)}
                >
                  {w.branch ?? "(detached)"}
                </button>
                <StatusText status={worktreeStatus[w.path]} />
                {worktreeDisk[w.path] !== undefined && (
                  <span
                    className="flex shrink-0 items-center gap-1 tabular-nums"
                    title={tr("Dung lượng thư mục worktree trên đĩa, không phải RAM. Gồm cả cache build như target/ và node_modules.")}
                  >
                    <HardDrive aria-hidden className="size-3" />
                    {sizeText(worktreeDisk[w.path])}
                  </span>
                )}
                {w.prunable && (
                  <Badge variant="outline" className="shrink-0 text-amber-500">
                    {tr("thư mục mất")}
                  </Badge>
                )}
                {/* Hover actions float over the row's end, so they take no width from the branch name. */}
                <div className="absolute top-1/2 right-1 flex -translate-y-1/2 items-center rounded-md bg-sidebar-accent pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 has-[[data-state=open]]:pointer-events-auto has-[[data-state=open]]:opacity-100">
                  {!w.prunable && (
                    <PastSessions name={w.branch ?? w.path} load={() => onListSessions(w.path)} onPick={(s) => onResumeSession(path, w.path, s)} />
                  )}
                  {!w.isMain && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={tr("Xóa worktree {name}", { name: w.branch ?? w.path })}
                      title={w.prunable ? tr("Bỏ bản ghi worktree trong git (thư mục đã mất, giữ branch)") : tr("Xóa worktree (giữ branch)")}
                      onClick={() => onRemoveWorktree(path, w)}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </div>
              </div>
              {tabsOf(w).map((t) => (
                <TabRow
                  key={t.id}
                  tab={t}
                  agent={agents[t.id]}
                  subagents={subagents[t.id] ?? 0}
                  queued={t.id in queued}
                  monitors={monitorCounts[t.id] ?? 0}
                  onCancelQueued={onCancelQueued}
                  onStop={onStopTab}
                  now={now}
                  indent="ml-8"
                  active={t.id === activeId}
                  onSelect={onSelectTab}
                  onClose={onCloseTab}
                  onRename={onRenameTab}
                />
              ))}
            </div>
          ))}
    </div>
  );
}

type RowProps = {
  tab: Tab;
  agent: AgentInfo | undefined;
  subagents: number;
  queued: boolean;
  monitors?: number;
  onCancelQueued: (id: string) => void;
  onStop: (id: string) => void;
  now: number;
  indent: string;
  active: boolean;
  onSelect: (tab: Tab) => void;
  onClose: (id: string) => void;
  onRename: (tab: Tab) => void;
};

/** Tabs that need a look come first: waiting, then idle, then busy, then the rest. The sort is stable, so ties keep the strip order. */
const RANK: Record<string, number> = { waiting: 0, idle: 1, busy: 2 };
function byPriority(tabs: Tab[], agents: Record<string, AgentInfo>): Tab[] {
  const rank = (t: Tab) => RANK[agents[t.id]?.status ?? ""] ?? 3;
  return [...tabs].sort((a, b) => rank(a) - rank(b));
}

function TabRow({ tab, agent, subagents, queued, monitors = 0, onCancelQueued, onStop, now, indent, active, onSelect, onClose, onRename }: RowProps) {
  return (
    <div
      className={cn(
        "group relative flex items-center gap-2 rounded-md pr-2 pl-2.5 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground",
        indent,
        active && "bg-sidebar-accent text-foreground shadow-[inset_2px_0_0_var(--primary)]",
      )}
    >
      <button
        type="button"
        className="flex min-w-0 flex-1 items-start gap-2.5 py-2 text-left"
        title={`${tab.title}\n${tr("Bấm đúp để đổi tên")}`}
        onClick={() => onSelect(tab)}
        onDoubleClick={() => onRename(tab)}
      >
        <TabIcon tab={tab} className="mt-0.5 size-3.5 shrink-0" />
        <span className="min-w-0 flex-1">
          {/* A long name wraps to a second line instead of being cut. */}
          <span className="line-clamp-2 break-words">{tab.title}</span>
          {agent && !tab.exited && (
            <span className="mt-1 block truncate text-xs text-muted-foreground" data-testid="agent-line">
              {/* The topic is left out when it is already the tab's name. */}
              {[
                tab.topic ?? agent.name,
                statusLabel(agent.status),
                elapsed(agent.since, now),
                subagents > 0 && tr("{count} subagent đang chạy", { count: subagents }),
                queued && queueNote(agent.status),
              ]
                .filter((x, i) => x && !(i === 0 && x === tab.title))
                .join(" · ")}
            </span>
          )}
          {agent && !tab.exited && stuckNote(agent, now) && (
            <span
              className="mt-0.5 block truncate text-xs text-amber-500"
              title={tr("Transcript không đổi trong lúc agent chạy. Một lệnh build hay test dài cũng trông như vậy. Bấm Dừng nếu nó kẹt thật.")}
            >
              {stuckNote(agent, now)}
            </span>
          )}
        </span>
        {monitors > 0 && (
          <span
            title={tr("Nhận sự kiện từ {count} monitor", { count: monitors })}
            className="mt-0.5 flex shrink-0 items-center gap-0.5 rounded-[5px] bg-primary/15 px-1 text-[11px] text-primary"
          >
            <Activity className="size-3" />
            {monitors}
          </span>
        )}
        {tab.muted && <BellOff role="img" aria-label={tr("Đã tắt thông báo")} className="size-3.5 shrink-0" />}
        <span className="mt-0.5 flex shrink-0">{tab.exited ? <span className="text-xs">{tr("đã thoát")}</span> : <AgentDot agent={agent} />}</span>
      </button>
      {/* Hover actions float over the row's end, so they take no width from the name. Invisible, they take no clicks either. */}
      <div
        className={cn(
          "absolute top-1.5 right-1 flex items-center rounded-md bg-sidebar-accent",
          queued
            ? ""
            : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 has-[[data-state=open]]:pointer-events-auto has-[[data-state=open]]:opacity-100",
        )}
      >
        {/* A queued prompt keeps the actions shown, so its cancel button is always reachable. */}
        {queued && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={tr("Hủy prompt xếp hàng của {title}", { title: tab.title })}
            title={tr("Hủy prompt xếp hàng")}
            onClick={() => onCancelQueued(tab.id)}
          >
            <ListX />
          </Button>
        )}
        {(agent?.status === "busy" || agent?.status === "shell" || needsYou(agent)) && !tab.exited && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={tr("Dừng agent {title}", { title: tab.title })}
            title={tr("Dừng việc đang làm (gửi Esc), giữ tab và phiên. Lệnh nền vẫn chạy.")}
            onClick={() => onStop(tab.id)}
          >
            <Square />
          </Button>
        )}
        <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng {title}", { title: tab.title })} onClick={() => onClose(tab.id)}>
          <X />
        </Button>
      </div>
    </div>
  );
}

export function TabIcon({ tab, className }: { tab: Tab; className?: string }) {
  const Icon = tab.command.length === 0 ? TerminalSquare : Sparkles;
  return <Icon className={className} />;
}

/** `340 MB`, or `1.2 GB` from 1024 MB. */
export function sizeText(bytes: number): string {
  const mb = bytes / 1024 / 1024;
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(mb))} MB`;
}

/** Old Claude sessions of one worktree, loaded when the menu opens. Picking one resumes it in a new tab. */
function PastSessions({ name, load, onPick }: { name: string; load: () => Promise<PastSession[]>; onPick: (s: PastSession) => void }) {
  const [list, setList] = useState<PastSession[] | null>(null);
  const now = useNow();
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (!open) return;
        setList(null);
        void load().then(setList, () => setList([]));
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label={tr("Phiên cũ của {name}", { name })} title={tr("Mở lại phiên Claude cũ của worktree này")}>
          <History />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-80 overflow-y-auto">
        {list === null && <DropdownMenuItem disabled>{tr("Đang tải…")}</DropdownMenuItem>}
        {list?.length === 0 && <DropdownMenuItem disabled>{tr("Không có phiên cũ")}</DropdownMenuItem>}
        {list?.map((s) => (
          // Right padding keeps the time clear of the menu's scrollbar.
          <DropdownMenuItem key={s.sessionId} onSelect={() => onPick(s)} className="flex justify-between gap-3 pr-4">
            <span className="min-w-0 truncate">{s.title}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{elapsed(s.modified, now) || tr("vừa xong")}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** `±3 ↑1 ↓2`: changed files, commits ahead of and behind upstream. Shows nothing when all are zero. */
function StatusText({ status }: { status: WorktreeStatus | undefined }) {
  if (!status) return null;
  const parts = [status.changed > 0 && `±${status.changed}`, status.ahead && `↑${status.ahead}`, status.behind && `↓${status.behind}`].filter(Boolean);
  if (parts.length === 0) return null;
  return (
    <span className="shrink-0 tabular-nums text-amber-500/80" title={tr("File đã đổi, commit ahead/behind upstream")}>
      {parts.join(" ")}
    </span>
  );
}

export function basename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

const RANK_BADGE: Record<string, number> = { waiting: 0, busy: 1 };

type RailProps = {
  groups: { path: string | null; label: string; icon: LucideIcon }[];
  repo: string | null;
  tabs: Tab[];
  agents: Record<string, AgentInfo>;
  waitingCount: number;
  onSelectRepo: (path: string | null) => void;
  onJump: () => void;
  onOpenRepo: () => void;
  onLaunch: () => void;
};

/** Two letters for a repo button: the first of each word of the name, else the first two characters. */
export function initials(name: string): string {
  const words = name.split(/[\s._-]+/).filter(Boolean);
  const letters =
    words.length > 1
      ? words
          .slice(0, 2)
          .map((w) => w[0])
          .join("")
      : name.slice(0, 2);
  return letters.toUpperCase();
}

/** The sidebar folded to icons: one button per repo with its most urgent agent on a corner, search, and the two footer actions. */
function Rail({ groups, repo, tabs, agents, waitingCount, onSelectRepo, onJump, onOpenRepo, onLaunch }: RailProps) {
  return (
    <aside className="relative flex min-h-0 w-20 shrink-0 flex-col items-center border-r bg-sidebar text-sidebar-foreground">
      {/* The top 48px is left empty and drags the window: macOS puts the window buttons there, about 70px wide. The unfold button lives in the top bar, on the same row. */}
      <div data-tauri-drag-region className="h-12 w-full shrink-0 border-b" />
      <Button
        variant="ghost"
        size="icon"
        className="mt-3 text-muted-foreground"
        aria-label={tr("Nhảy tới tab, phiên")}
        title={`${tr("Nhảy tới tab, phiên")} (${isMac ? "⌘J" : "Ctrl⇧J"})`}
        onClick={onJump}
      >
        <Search />
      </Button>
      <nav aria-label="Repo" className="flex min-h-0 w-full flex-1 flex-col items-center gap-3 overflow-y-auto py-4">
        {groups.map((g) => {
          const mine = tabs.filter((t) => t.repo === g.path);
          const urgent = mine
            .map((t) => agents[t.id])
            .filter(Boolean)
            .sort((a, b) => (RANK_BADGE[a.status] ?? 2) - (RANK_BADGE[b.status] ?? 2))[0];
          const badge = urgent && (needsYou(urgent) || urgent.status === "busy") ? urgent : undefined;
          return (
            <button
              key={g.path ?? "none"}
              type="button"
              aria-label={`${g.label}, ${tr("{count} tab", { count: mine.length })}`}
              aria-current={g.path === repo ? "true" : undefined}
              title={g.path ?? g.label}
              onClick={() => onSelectRepo(g.path)}
              className={cn(
                "relative flex size-10 shrink-0 items-center justify-center rounded-xl bg-sidebar-accent text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground",
                g.path === repo && "text-foreground outline-2 outline-offset-2 outline-primary",
              )}
            >
              {g.path === null ? <Inbox className="size-4" /> : initials(g.label)}
              {badge && (
                <span className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-sidebar">
                  <AgentDot agent={badge} />
                </span>
              )}
            </button>
          );
        })}
      </nav>
      {waitingCount > 0 && (
        <span className="mb-2 text-[10.5px] font-semibold text-state-waiting tabular-nums" title={tr("Agent cần bạn")}>
          {waitingCount}
        </span>
      )}
      <div className="flex w-full shrink-0 flex-col items-center gap-2 border-t py-3">
        <Button variant="outline" size="icon" aria-label={tr("Mở repo")} title={tr("Mở repo")} onClick={onOpenRepo}>
          <FolderGit2 />
        </Button>
        <Button size="icon" aria-label={tr("Mở tab nhanh")} title={`${tr("Mở tab nhanh")} (${isMac ? "⌘T" : "Ctrl+Shift+T"})`} onClick={onLaunch}>
          <Plus />
        </Button>
      </div>
    </aside>
  );
}
