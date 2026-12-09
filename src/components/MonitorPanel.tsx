import { useState, type CSSProperties, type ReactNode } from "react";
import { Card } from "@/components/ui/card";
import {
  Activity,
  ArrowRight,
  Bot,
  CheckCheck,
  ChevronDown,
  CircleAlert,
  CircleDot,
  Clock,
  Code,
  Copy,
  Ellipsis,
  Eye,
  GitMerge,
  History,
  Inbox,
  Pause,
  Pencil,
  Play,
  Plus,
  Send,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import { eventChoices } from "@/components/monitor-dialog/common";
import { basename } from "@/lib/worktrees";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { tr } from "@/lib/i18n";
import { confirmDialog } from "@/components/ConfirmHost";
import { fetchesText, TOOL_NAME, type EventStatus, type Monitor, type MonitorKind, type MonitorTool } from "@/lib/monitor";
import type { InboxItem, Monitors } from "@/lib/useMonitors";
import { usePanelWidth } from "@/lib/panelWidth";
import { HostMonitorList } from "@/components/HostMonitorList";
import type { HostMonitorRow, HostMonitors } from "@/lib/hostMonitors";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

/** Look of each kind and tool, shared with the dialog. Colours stay the same in every theme */
export const KIND_META: Record<MonitorKind | "error" | "local" | "agent", { label: string; icon: LucideIcon; color: string }> = {
  issue: { label: "Issue / ticket", icon: CircleDot, color: "var(--kind-issue)" },
  review: { label: "Review", icon: Eye, color: "var(--kind-review)" },
  ci: { label: "CI/CD", icon: GitMerge, color: "var(--kind-ci)" },
  error: { label: "Lỗi runtime", icon: CircleAlert, color: "var(--kind-error)" },
  local: { label: "Local", icon: Code, color: "var(--kind-local)" },
  cron: { label: "Lịch", icon: Clock, color: "var(--kind-cron)" },
  agent: { label: "Agent → agent", icon: Bot, color: "var(--kind-agent)" },
  custom: { label: "Tuỳ chỉnh", icon: Code, color: "var(--kind-custom)" },
};
export const TOOL_COLOR: Record<MonitorTool, string> = {
  jira: "var(--kind-issue)",
  linear: "var(--kind-issue)",
  gitlab: "var(--kind-ci)",
  github: "var(--tool-github)",
  sentry: "var(--kind-error)",
  cron: "var(--kind-cron)",
  shell: "var(--kind-local)",
  agent: "var(--kind-agent)",
};

export function KindIcon({ kind, dot, className }: { kind: keyof typeof KIND_META; dot?: string; className?: string }) {
  const { icon: Icon, color } = KIND_META[kind];
  return (
    <span
      className={cn("relative grid size-8 shrink-0 place-items-center rounded-lg", className)}
      style={{ color, background: `color-mix(in srgb, ${color} 16%, transparent)` }}
    >
      <Icon className="size-4" />
      {dot && <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-card" style={{ background: dot }} />}
    </span>
  );
}

export function ToolTag({ tool }: { tool: MonitorTool }) {
  const c = TOOL_COLOR[tool];
  return (
    <span
      className="inline-flex h-[18px] items-center rounded-chip px-1.5 text-(length:--text-caption) font-medium whitespace-nowrap"
      style={{ color: c, background: `color-mix(in srgb, ${c} 14%, transparent)` } as CSSProperties}
    >
      {tr(TOOL_NAME[tool])}
    </span>
  );
}

/** "2 phút", "30 giây", or the schedule for a cron monitor. */
export function everyText(m: Monitor): string {
  if (m.kind === "cron") return m.params.cron ?? "";
  return m.everySec < 60 ? tr("{n} giây", { n: m.everySec }) : tr("{n} phút", { n: Math.round(m.everySec / 60) });
}
export const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
function ago(at: number | undefined): string {
  if (!at) return tr("chưa chạy");
  const s = Math.round((Date.now() - at) / 1000);
  return s < 60 ? tr("vừa chạy") : s < 3600 ? tr("{n} phút trước", { n: Math.round(s / 60) }) : clock(at);
}

/** "Hôm nay", "Hôm qua", or the date: the heading of a day in the events and inbox timelines. */
function dayLabel(at: number): string {
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  // Rounded, so a daylight-saving day of 23 or 25 hours still counts as one.
  const back = Math.round((day(Date.now()) - day(at)) / 86_400_000);
  if (back === 0) return tr("Hôm nay");
  if (back === 1) return tr("Hôm qua");
  return new Date(at).toLocaleDateString([], { weekday: "short", day: "numeric", month: "numeric", year: "numeric" });
}

/** Rows under a heading per day, newest day first. */
function Timeline<T extends { id: string; at: number }>({ items, row }: { items: T[]; row: (item: T) => ReactNode }) {
  const days = new Map<string, T[]>();
  for (const i of [...items].sort((a, b) => b.at - a.at)) {
    const k = dayLabel(i.at);
    days.set(k, [...(days.get(k) ?? []), i]);
  }
  return [...days].map(([label, list]) => (
    <section key={label} aria-label={label}>
      <h3 className="sticky -top-1 z-[1] -mx-3 bg-sidebar px-3.5 pt-3 pb-1 text-(length:--text-caption) font-semibold tracking-wider text-muted-foreground uppercase">
        {label}
      </h3>
      {list.map(row)}
    </section>
  ));
}

const STATUS_LABEL: Record<EventStatus, string> = {
  sent: "Đã gửi",
  queued: "Chờ tab rảnh",
  held: "Trong hộp thư",
  baseline: "Ghi mốc",
  error: "Lỗi",
  assigned: "Đã giao cho agent",
};
const STATUS_CLASS: Record<EventStatus, string> = {
  sent: "text-state-busy",
  queued: "text-state-waiting",
  held: "text-primary",
  baseline: "text-muted-foreground",
  error: "text-state-error",
  assigned: "text-state-busy",
};

type Props = {
  monitors: Monitors;
  /** The monitors hosts run (IKE-198), and opening one in the form. */
  hostMonitors?: HostMonitors;
  onEditHost?: (row: HostMonitorRow) => void;
  onNew: () => void;
  onEdit: (m: Monitor) => void;
  /** Sends an inbox item to its target tab, or to `tabId`. */
  onSend: (item: InboxItem, tabId?: string) => void;
  /** Gives the issue behind an inbox line to an agent. */
  onAssign?: (monitor: Monitor, item: { id: string; title: string }, url?: string) => void;
  /** Open Claude tabs of a repo, for "Tab khác". */
  tabsOf: (repo: string) => { id: string; title: string }[];
  onClose: () => void;
};

/** Deletes a monitor after asking; its events waiting in the inbox go with it, so the question counts them. */
async function removeMonitor(mon: Monitors, m: Monitor) {
  const held = mon.inbox.filter((i) => i.monitorId === m.id).length;
  const ok = await confirmDialog(
    held > 0 ? tr("Xoá monitor {name}? {n} sự kiện trong hộp thư của nó cũng mất.", { name: m.name, n: held }) : tr("Xoá monitor {name}?", { name: m.name }),
    { title: tr("Xoá monitor"), kind: "warning", okLabel: tr("Xoá"), cancelLabel: tr("Hủy") },
  ).catch(() => false);
  if (ok) mon.remove(m.id);
}

/** Right panel of the Terminal and Agents views: monitors by project, what they sent, and what waits in the inbox. */
export function MonitorPanel({ monitors: mon, hostMonitors, onEditHost, onNew, onEdit, onSend, onAssign, tabsOf, onClose }: Props) {
  const { width, handle } = usePanelWidth("iketerm.monitorWidth", "right", 400, 300, 640);
  const [tab, setTab] = useState<"list" | "events" | "inbox">("list");
  const [filter, setFilter] = useState("");
  const repos = [...new Set(mon.monitors.map((m) => m.repo))];
  const inRepo = (repo: string) => !filter || repo === filter;
  const list = mon.monitors.filter((m) => inRepo(m.repo));
  const byId = (id: string) => mon.monitors.find((m) => m.id === id);
  const events = mon.events.filter((e) => {
    const m = byId(e.monitorId);
    return m && inRepo(m.repo);
  });
  const inbox = mon.inbox.filter((i) => {
    const m = byId(i.monitorId);
    return m && inRepo(m.repo);
  });
  const unread = inbox.filter((i) => !i.read);
  // the counts and the pause button take the hosts' monitors too: the user sees one list
  const hosted = (hostMonitors?.rows ?? []).map((r) => r.monitor);
  const running = mon.monitors.filter((m) => m.on && !mon.errors[m.id]).length + hosted.filter((m) => m.on && !m.lastError).length;
  const failed = mon.monitors.filter((m) => mon.errors[m.id]).length + hosted.filter((m) => m.lastError).length;
  const paused = mon.monitors.filter((m) => !m.on).length + hosted.filter((m) => !m.on).length;
  const total = mon.monitors.length + hosted.length;
  const allOff = total > 0 && mon.monitors.every((m) => !m.on) && hosted.every((m) => !m.on);
  function setAllOn(on: boolean) {
    mon.setAllOn(on);
    for (const r of hostMonitors?.rows ?? []) if (r.monitor.on !== on) hostMonitors!.save(r.hostId, { ...r.monitor, on }).catch((e) => toast.error(String(e)));
  }

  return (
    <aside
      style={{ width, maxWidth: "max(280px, 100vw - 640px)" }}
      className="relative flex min-h-0 shrink-0 flex-col border-l bg-sidebar text-sidebar-foreground"
      aria-label="Monitor"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={tr("Đổi độ rộng panel Monitor")}
        title={tr("Kéo để đổi độ rộng, bấm đúp để về mặc định")}
        {...handle}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none after:pointer-events-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors hover:after:bg-primary active:after:bg-primary"
      />
      <div data-tauri-drag-region className="flex h-[48px] shrink-0 items-center gap-2 px-4">
        <span className="text-sm font-semibold">Monitor</span>
        <span className="flex-1" />
        <Button size="sm" onClick={onNew}>
          <Plus />
          Monitor
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng panel Monitor")} onClick={onClose}>
          <X />
        </Button>
      </div>
      <div className="flex gap-3 px-4 pb-2.5 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-state-busy" />
          {tr("{count} đang chạy", { count: running })}
        </span>
        {failed > 0 && (
          <span className="flex items-center gap-1.5 text-state-error">
            <span className="size-2 rounded-full bg-state-error" />
            {tr("{n} lỗi", { n: failed })}
          </span>
        )}
        {paused > 0 && (
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-muted-foreground" />
            {tr("{n} tạm dừng", { n: paused })}
          </span>
        )}
      </div>
      <div className="flex gap-1.5 px-3 pb-2.5">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="min-w-0 flex-1 justify-between font-normal">
              <span className="truncate">
                <span className="text-muted-foreground">{tr("Project")}</span> <span className="font-medium">{filter ? basename(filter) : tr("Tất cả")}</span>
              </span>
              <ChevronDown className="text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-(--radix-dropdown-menu-trigger-width)">
            <DropdownMenuRadioGroup value={filter} onValueChange={setFilter}>
              <DropdownMenuRadioItem value="">
                {tr("Tất cả")} <span className="ml-auto pl-4 text-xs text-muted-foreground">{mon.monitors.length}</span>
              </DropdownMenuRadioItem>
              {repos.length > 0 && <DropdownMenuSeparator />}
              {repos.length > 0 && <DropdownMenuLabel>Repo</DropdownMenuLabel>}
              {repos.map((r) => (
                <DropdownMenuRadioItem key={r} value={r}>
                  {basename(r)} <span className="ml-auto pl-4 text-xs text-muted-foreground">{mon.monitors.filter((m) => m.repo === r).length}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant="outline"
          size="icon-sm"
          disabled={total === 0}
          aria-label={allOff ? tr("Bật lại mọi monitor") : tr("Tạm dừng mọi monitor")}
          title={allOff ? tr("Bật lại mọi monitor") : tr("Tạm dừng mọi monitor")}
          onClick={() => setAllOn(allOff)}
        >
          {allOff ? <Play /> : <Pause />}
        </Button>
      </div>
      <div role="tablist" aria-label="Monitor" className="flex gap-1 overflow-x-auto border-b px-3">
        {(
          [
            ["list", "Monitor", list.length, false],
            ["events", tr("Sự kiện"), events.length, false],
            // Unread items call for attention; read ones only count.
            ["inbox", tr("Hộp thư"), unread.length || inbox.length, unread.length > 0],
          ] as const
        ).map(([id, label, n, loud]) => (
          <Button
            variant="ghost"
            size="sm"
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              "h-auto rounded-none hover:bg-transparent focus-visible:ring-2 focus-visible:ring-inset -mb-px flex shrink-0 items-center gap-1.5 border-b-2 whitespace-nowrap border-transparent px-1.5 py-2 text-(length:--text-compact) font-medium text-muted-foreground hover:text-foreground",
              tab === id && "border-b-primary text-foreground",
            )}
          >
            {label}
            {/* every tab shows its count, 0 too, so the three read alike */}
            <span
              className={cn(
                "grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-(length:--text-caption) tabular-nums",
                loud ? "bg-state-waiting font-bold text-black" : "bg-muted text-muted-foreground",
              )}
            >
              {n}
            </span>
          </Button>
        ))}
      </div>
      <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto px-3 pt-1 pb-4">
        {tab === "list" && hostMonitors && hostMonitors.rows.length > 0 && <HostMonitorList hm={hostMonitors} onEdit={(row) => onEditHost?.(row)} />}
        {tab === "list" &&
          (list.length === 0 && !hostMonitors?.rows.length ? (
            <div className="grid justify-items-center gap-3 px-4 py-10 text-center text-sm text-muted-foreground">
              <Activity className="size-7 opacity-60" />
              <span>{tr("Chưa có monitor. Monitor theo dõi Jira, GitLab, GitHub, lịch hoặc một lệnh, rồi báo cho một tab Claude.")}</span>
              <Button size="sm" onClick={onNew}>
                <Plus />
                Monitor
              </Button>
            </div>
          ) : (
            [...new Set(list.map((m) => m.repo))].map((repo) => (
              <section key={repo} aria-label={basename(repo)}>
                <div className="mx-0.5 mt-3.5 mb-1.5 flex items-center justify-between text-(length:--text-caption) font-semibold tracking-wider text-muted-foreground uppercase">
                  <span>{basename(repo)}</span>
                  <span className="font-normal tracking-normal normal-case">
                    {tr("{on}/{all} bật", { on: list.filter((m) => m.repo === repo && m.on).length, all: list.filter((m) => m.repo === repo).length })}
                  </span>
                </div>
                {list
                  .filter((m) => m.repo === repo)
                  .map((m) => (
                    <MonitorRow
                      key={m.id}
                      m={m}
                      mon={mon}
                      onEdit={() => onEdit(m)}
                      onLog={() => {
                        setFilter(m.repo);
                        setTab("events");
                      }}
                    />
                  ))}
              </section>
            ))
          ))}
        {tab === "events" &&
          (events.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">{tr("Chưa có sự kiện.")}</p>
          ) : (
            <Timeline
              items={events}
              row={(e) => {
                const m = byId(e.monitorId)!;
                return (
                  <div key={e.id} className="grid grid-cols-[28px_1fr] gap-x-2.5 border-b py-2.5 last:border-0">
                    <KindIcon kind={m.kind} className="size-7" />
                    <div className="min-w-0">
                      <div className="text-(length:--text-compact) leading-snug break-words whitespace-pre-line">{e.text}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                        <ToolTag tool={m.tool} />
                        <span>{m.name}</span>
                        {e.target && e.status !== "baseline" && (
                          <span className="flex items-center gap-1">
                            <ArrowRight className="size-3" />
                            {e.target}
                          </span>
                        )}
                        <span className="flex-1" />
                        <span className={cn("rounded-full bg-muted px-2 text-(length:--text-caption) font-medium", STATUS_CLASS[e.status])}>
                          {tr(STATUS_LABEL[e.status])}
                        </span>
                        <span className="font-mono tabular-nums">{clock(e.at)}</span>
                      </div>
                    </div>
                  </div>
                );
              }}
            />
          ))}
        {tab === "inbox" &&
          (inbox.length === 0 ? (
            <div className="grid justify-items-center gap-3 px-4 py-10 text-center text-sm text-muted-foreground">
              <Inbox className="size-7 opacity-60" />
              <span>{tr("Hộp thư trống. Sự kiện của monitor đặt Hộp thư, hoặc không tìm thấy tab đích, nằm ở đây chờ bạn gửi.")}</span>
            </div>
          ) : (
            <>
              <div className="flex justify-end pt-1">
                <Button variant="ghost" size="xs" disabled={unread.length === 0} onClick={() => mon.markInboxRead(unread.map((i) => i.id))}>
                  <CheckCheck />
                  {tr("Đánh dấu đã đọc tất cả")}
                </Button>
              </div>
              <Timeline
                items={inbox}
                row={(item) => {
                  const m = byId(item.monitorId)!;
                  const others = tabsOf(m.repo).filter((t) => t.title !== m.target?.name);
                  return (
                    <div key={item.id} className="grid grid-cols-[28px_1fr] gap-x-2.5 border-b py-2.5 last:border-0">
                      <KindIcon kind={m.kind} className="size-7" />
                      <div className="min-w-0">
                        {item.lines.map((l, i) => (
                          <div key={i} className="text-(length:--text-compact) leading-snug break-words">
                            {l.text}
                            {l.item && onAssign && (
                              <Button variant="outline" size="xs" className="ml-2 align-middle" onClick={() => onAssign(m, l.item!, l.url)}>
                                {tr("Giao cho agent…")}
                              </Button>
                            )}
                          </div>
                        ))}
                        <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                          <ToolTag tool={m.tool} />
                          <span>{m.name}</span>
                          <span className="flex-1" />
                          {!item.read && <span role="img" aria-label={tr("Chưa đọc")} className="size-2 rounded-full bg-state-waiting" />}
                          <span className="font-mono tabular-nums">{clock(item.at)}</span>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {m.target && (
                            <Button size="xs" className="max-w-full min-w-0" title={m.target.name} onClick={() => onSend(item)}>
                              <Send />
                              <span className="truncate">{tr("Gửi tới {name}", { name: m.target.name })}</span>
                            </Button>
                          )}
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="outline" size="xs" disabled={others.length === 0}>
                                {tr("Tab khác")}
                                <ChevronDown />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="start">
                              <DropdownMenuLabel>{tr("Tab Claude của {repo}", { repo: basename(m.repo) })}</DropdownMenuLabel>
                              {others.map((t) => (
                                <DropdownMenuItem key={t.id} onSelect={() => onSend(item, t.id)}>
                                  <Send />
                                  {t.title}
                                </DropdownMenuItem>
                              ))}
                            </DropdownMenuContent>
                          </DropdownMenu>
                          <Button variant="ghost" size="xs" onClick={() => mon.takeInbox(item.id)}>
                            {tr("Bỏ qua")}
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                }}
              />
            </>
          ))}
      </div>
    </aside>
  );
}

/** One line about what a monitor fetches: the JQL, the command, the schedule, or the branch and events. */
export function monitorSummary(m: Monitor): string {
  // A schedule shows its cron as the interval already.
  if (m.kind === "cron") return m.params.command ?? "";
  // CI watches my MRs' pipelines and merges, and the target branch after a merge: say so, with the events by name.
  if (m.kind === "ci") {
    const names = new Map(eventChoices(m.kind, m.tool).map(([id, label]) => [id, label]));
    const events = (m.params.events ?? "")
      .split(",")
      .filter(Boolean)
      .map((e) => names.get(e) ?? e);
    return [tr("MR của tôi"), tr("đích {branch}", { branch: m.params.branch || "develop" }), events.join(", ")].filter(Boolean).join(" · ");
  }
  return m.params.jql || m.params.command || [m.params.branch && `→ ${m.params.branch}`, m.params.events?.replaceAll(",", ", ")].filter(Boolean).join(" · ");
}

function MonitorRow({ m, mon, onEdit, onLog }: { m: Monitor; mon: Monitors; onEdit: () => void; onLog: () => void }) {
  const error = mon.errors[m.id];
  const dot = error ? "var(--state-error)" : m.on ? "var(--state-busy)" : "var(--muted-foreground)";
  const summary = monitorSummary(m);
  return (
    <Card
      size="sm"
      className={cn(
        "my-1.5 grid grid-cols-[32px_1fr_auto] gap-x-2.5 gap-y-0.5 transition-colors hover:border-foreground/20",
        !m.on && "opacity-60",
        error && "border-state-error/45",
      )}
    >
      <KindIcon kind={m.kind} dot={dot} className="row-span-3" />
      <div className="flex min-w-0 items-center gap-2 text-(length:--text-compact) font-semibold">
        <span className="line-clamp-2 break-words" title={m.name}>
          {m.name}
        </span>
        <ToolTag tool={m.tool} />
      </div>
      <div className="flex items-center gap-0.5">
        <Switch checked={m.on} onCheckedChange={() => mon.toggle(m.id)} aria-label={tr("Bật {name}", { name: m.name })} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-xs" aria-label={tr("Thao tác cho {name}", { name: m.name })}>
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => mon.runNow(m.id)}>
              <Play />
              {tr("Chạy ngay")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onEdit}>
              <Pencil />
              {tr("Sửa…")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => mon.save({ ...m, id: crypto.randomUUID(), name: tr("{name} (bản sao)", { name: m.name }), on: false })}>
              <Copy />
              {tr("Nhân bản")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onLog}>
              <History />
              {tr("Lịch sử sự kiện")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => void removeMonitor(mon, m)}>
              <Trash2 />
              {tr("Xoá")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {summary && (
        <div className="col-span-2 truncate font-mono text-xs text-muted-foreground" title={summary}>
          {summary}
        </div>
      )}
      <div className="col-span-2 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
        <span className="flex max-w-full min-w-0 items-center gap-1">
          <ArrowRight className="size-3 shrink-0" />
          <b className="truncate font-medium text-foreground" title={m.target?.name}>
            {m.target?.name ?? tr("chưa chọn tab")}
          </b>
          <span className="shrink-0 whitespace-nowrap">· {m.deliver === "inbox" ? tr("hộp thư") : tr("tự gửi")}</span>
        </span>
        <span>{everyText(m)}</span>
        <span>{ago(mon.lastRun[m.id])}</span>
      </div>
      {m.deliver === "auto" && fetchesText(m.kind) && (
        // made before monitors ran on the host by default (IKE-226): kept as it is, with the safer ways told
        <div className="col-span-2 mt-1 flex items-start gap-2 text-xs text-muted-foreground" data-testid="monitor-auto-hint">
          <span className="min-w-0 flex-1">{tr("Tự gửi vào tab, không ai duyệt. Nên chạy trên host hoặc dùng hộp thư.")}</span>
          <Button variant="outline" size="xs" onClick={onEdit}>
            {tr("Sửa")}
          </Button>
        </div>
      )}
      {error && (
        <div className="col-span-2 mt-1 flex items-start gap-2 text-xs text-state-error">
          <CircleAlert className="mt-px size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 break-words">{error}</span>
          <Button variant="outline" size="xs" onClick={onEdit}>
            {tr("Sửa")}
          </Button>
        </div>
      )}
    </Card>
  );
}
