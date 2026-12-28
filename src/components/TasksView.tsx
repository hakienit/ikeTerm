import { Badge } from "@/components/ui/badge";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Card as Surface } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { PickSelect } from "@/components/PickSelect";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ItemCard } from "@/lib/viec";
import { ExternalLink, RefreshCw, Search, TerminalSquare } from "lucide-react";
import { Markdown } from "@/components/Chat";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Segmented } from "@/components/ui/segmented";
import { assignedTo, jiraProject, type AssignStore } from "@/lib/assign";
import { tr } from "@/lib/i18n";
import type { JiraConfig, Monitor } from "@/lib/monitor";
import { JobBar, jobLabel, jobView } from "@/components/JobPanel";
import type { Job, RunLike } from "@/lib/jobs";
import { boardOf, needing, unlinked, type Card, type Session } from "@/lib/taskBoard";
import { BoardColumnsDialog } from "@/components/BoardColumnsDialog";
import { columnsFor, defaultColumns, resolveColumn, type BoardColumn } from "@/lib/boardColumns";
import type { Framework } from "@/lib/framework";
import { needsYou, type AgentInfo, type BackgroundSession, type Tab } from "@/types";
import { tabDir } from "@/lib/worktrees";
import { assignKey, type Ticket, type TicketDetail, type TicketScope, type TicketSource } from "@/lib/tickets";
import { safeUrl } from "@/lib/trace";
import { readTicket, useTickets } from "@/lib/useTickets";
import { useViecCaps, useViecConsumer, useViecPrefs } from "@/lib/useViec";
import { ViecView } from "@/components/viec/ViecView";
import { ViecColumnsDialog } from "@/components/viec/ViecColumnsDialog";
import { setFor, withSet, type ViecColumn } from "@/lib/viecColumns";
import { useColumnRules } from "@/lib/useColumnRules";
import type { HostStatus } from "@/types";
import { invoke } from "@tauri-apps/api/core";
import { ImportDialog, type ImportRow } from "@/components/viec/ViecDialogs";
import { cn } from "@/lib/utils";
import { basename } from "@/lib/worktrees";

type Props = {
  /** The pane is showing: tickets are read only then. */
  active: boolean;
  repos: string[];
  jira: JiraConfig | null;
  monitors: Monitor[];
  lastRun: Record<string, number>;
  assigns: AssignStore;
  /** Gives the ticket to an agent: opens the dialog on this repo with the ticket's text. */
  onAssign: (ticket: Ticket, detail: TicketDetail | null, repo: string) => void;
  /** Tickets read and shown under the source and repo filters, or null before the first read: the count on the Việc button. */
  onCount?: (n: number | null) => void;
  /** A Việc to open the detail of when the screen comes up (from Home). */
  openCard?: ItemCard;
  /** The board: jobs and the runs they read, the agent tabs and background sessions, and what the user does with them. */
  jobs: Job[];
  jobRuns: RunLike[];
  tabs: Tab[];
  agents: Record<string, AgentInfo>;
  background: BackgroundSession[];
  /** Brings the tab of a given ticket forward. */
  onOpenJob: (card: Card) => void;
  /** Links a session that runs in `cwd` to a ticket. */
  onLink: (session: Session, ticket: Ticket, repo: string) => void;
  /** ikeTerm's workflows and the columns each repo declared. */
  framework: Framework;
  /** Saves the columns of a repo. */
  onSaveColumns: (repo: string, columns: BoardColumn[]) => Promise<void>;
  /** Saves a change of the framework file (the Việc column sets of V1-8 live in it). */
  onSaveFramework: (change: (fw: Framework) => Framework) => Promise<void>;
  /** A card was dropped on a column other than its own. */
  onMove: (card: Card, column: BoardColumn, columns: BoardColumn[]) => void;
};

const LAYOUT_KEY = "iketerm.tasksLayout";

const SCOPES: { id: TicketScope; label: string }[] = [
  { id: "assigned", label: "Giao cho tôi" },
  { id: "created", label: "Tôi tạo" },
  { id: "open", label: "Tất cả mở" },
];
const SOURCE_NAME: Record<TicketSource, string> = { jira: "Jira", linear: "Linear", github: "GitHub", gitlab: "GitLab" };
/** A tracker status as a small pill, coloured by what it means: done, in progress, or not started. */
function StatePill({ state }: { state: string }) {
  const s = state.toLowerCase();
  const tone = /done|closed|resolved|merged|xong|hoàn/.test(s)
    ? "border-state-busy/40 text-state-busy"
    : /progress|review|doing|testing|qa|đang/.test(s)
      ? "border-state-waiting/45 text-state-waiting"
      : "text-muted-foreground";
  return state ? (
    <Badge variant="outline" className={cn("shrink-0 text-(length:--text-2xs) whitespace-nowrap", tone)}>
      {state}
    </Badge>
  ) : null;
}

/** Jira wiki markup the description may carry, as markdown: `[text|url]` links and `h1.`–`h6.` headings. */
const wikiLinks = (text: string) =>
  text.replace(/\[([^\]|\n]+)\|(https?:[^\]\s]+)\]/g, "[$1]($2)").replace(/^h([1-6])\.\s+/gm, (_, n: string) => `${"#".repeat(Math.min(6, Number(n) + 2))} `);

/** A session that runs in its own folder and no ticket is linked to: with a ticket to link it to, from the list of tickets without a session. */
function LooseSessions({
  loose,
  toLink,
  idOf,
  onLink,
  viec,
}: {
  loose: Session[];
  toLink: Card[];
  idOf: (t: Ticket) => string;
  onLink: (session: Session, ticket: Ticket, repo: string) => void;
  viec: boolean;
}) {
  const [linking, setLinking] = useState<{ key: string; ticket: string } | null>(null);
  return (
    <div role="region" aria-label={viec ? tr("Phiên chưa gắn ticket") : tr("Phiên chưa gắn việc")} className="rounded-xl bg-card/60 p-1.5">
      <h3 className="sticky top-[3.25rem] z-10 flex items-center gap-2 rounded-lg bg-card px-2 py-1.5 text-(length:--text-compact) font-semibold">
        {viec ? tr("Phiên chưa gắn ticket") : tr("Phiên chưa gắn việc")}
        <span className="ml-auto font-normal text-muted-foreground">{loose.length}</span>
      </h3>
      {loose.length === 0 && (
        <Surface tone="dashed" className="rounded-lg px-2 py-3 text-center text-(length:--text-caption) text-muted-foreground">
          {viec ? tr("Mọi phiên đã gắn ticket.") : tr("Mọi phiên đã gắn việc.")}
        </Surface>
      )}
      {loose.map((x) => (
        <Surface as="article" key={x.key} aria-label={x.title} className="mb-1.5 grid min-w-0 gap-1 rounded-lg px-2.5 py-2 text-xs">
          {/* min-w-0: a flex child keeps its text's width unless told it may shrink, so the name could not be cut */}
          <span className="flex min-w-0 items-center gap-2" title={x.title}>
            <span aria-hidden className={cn("size-2 shrink-0 rounded-full", x.waiting ? "bg-state-waiting" : "bg-state-busy")} />
            <b className="min-w-0 truncate text-(length:--text-compact)">{x.title}</b>
          </span>
          <span className="text-(length:--text-caption) text-muted-foreground">
            {x.repo ? basename(x.repo) : basename(x.cwd)} · {x.kind === "tab" ? tr("tab") : tr("nền")}
          </span>
          {linking?.key === x.key ? (
            <span className="grid gap-1.5">
              <PickSelect
                label={viec ? tr("Ticket để gắn") : tr("Việc để gắn")}
                value={linking.ticket}
                placeholder={viec ? tr("Chọn ticket…") : tr("Chọn việc…")}
                onChange={(v) => setLinking({ key: x.key, ticket: v })}
                options={toLink.map((c) => [idOf(c.ticket), `${c.ticket.key} ${c.ticket.title}`] as const)}
              />
              <Button
                size="xs"
                className="w-fit"
                disabled={!linking.ticket}
                onClick={() => {
                  const c = toLink.find((k) => idOf(k.ticket) === linking.ticket);
                  if (c) onLink(x, c.ticket, x.repo ?? c.repo);
                  setLinking(null);
                }}
              >
                {tr("Gắn")}
              </Button>
            </span>
          ) : (
            <Button size="xs" variant="outline" className="w-fit" disabled={toLink.length === 0} onClick={() => setLinking({ key: x.key, ticket: "" })}>
              {viec ? tr("Gắn vào ticket…") : tr("Gắn vào việc…")}
            </Button>
          )}
        </Surface>
      ))}
    </div>
  );
}

/**
 * The tasks of the user: open tickets of Jira, GitHub and GitLab, each with a way to give it to an
 * agent. It reads with the tools of Settings › Integrations and the signed-in gh and glab, and never writes to them.
 */
export function TasksView({
  active,
  repos,
  jira,
  monitors,
  lastRun,
  assigns,
  onAssign,
  jobs,
  jobRuns,
  tabs,
  agents,
  background,
  onOpenJob,
  onLink,
  framework,
  onSaveColumns,
  onSaveFramework,
  onMove,
  onCount,
  openCard,
}: Props) {
  const [scope, setScope] = useState<TicketScope>("assigned");
  const [sources, setSources] = useState<Record<TicketSource, boolean>>({ jira: true, linear: true, github: true, gitlab: true });
  const [repoFilter, setRepoFilter] = useState("");
  // A host with Việc: the board is the Việc screen. "Ready" and "not ready" both count (a launch that remembers the host included).
  const caps = useViecCaps();
  const viec = caps === "ready" || caps === "notReady";
  useViecConsumer();
  // The picked repo of the Việc board is ONE state, read here: the board and "Cột ticket…" both use it (a second useViecPrefs would be a stale copy).
  const [prefs, setPrefs] = useViecPrefs();
  // Whether this host holds the V1-8 columns (cap `column_rules`). `null` (host down) keeps what was last known, so a blip does not change the dialog.
  const [columnCap, setColumnCap] = useState(false);
  useEffect(() => {
    let live = true;
    invoke<HostStatus>("host_status").then(
      (h) => live && setColumnCap((was) => (typeof h.columnRules === "boolean" ? h.columnRules : was)),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [caps]);
  // The column rules of the picked repo, read once here: the board shows them at the column headers and the column editor names the ones a hide would leave.
  const rulesApi = useColumnRules({ cap: columnCap && viec, repo: prefs.repo, boards: framework.boards });
  // chosen once, while caps may still be unknown: the saved value decides; with none, the board when this Desktop remembers a host with Việc
  // the Việc whose detail to open when the screen comes up (from Home); a picked layout forgets it
  const [opened, setOpened] = useState(openCard);
  const [layout, setLayout] = useState<"list" | "board">(() => {
    if (openCard) return "board"; // not saved: the user's own choice stays
    try {
      const saved = localStorage.getItem(LAYOUT_KEY);
      return saved === "board" || saved === "list" ? saved : localStorage.getItem("iketerm.viecSeen") === "1" ? "board" : "list";
    } catch {
      return "list";
    }
  });
  const pickLayout = (next: "list" | "board") => {
    setOpened(undefined);
    setLayout(next);
    try {
      localStorage.setItem(LAYOUT_KEY, next);
    } catch {
      // only a convenience
    }
  };
  const [needOnly, setNeedOnly] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState<{ rows: ImportRow[]; back: HTMLElement | null } | null>(null);
  const { tickets, errors, loading, at, reload, more, loadMore } = useTickets({ repos, jira, scope, active, monitors, lastRun });
  /** The repo a ticket belongs to: its own (GitHub, GitLab), or the one a Jira project was last given in. Null: not known yet. */
  const knownRepo = (t: Ticket): string | null => t.repo ?? assigns.jiraRepo[jiraProject(t.key) ?? ""] ?? null;
  /** The repo to act in: the known one, else the first open repo (the Give dialog lets the user change it). */
  const repoOf = (t: Ticket) => knownRepo(t) ?? repos[0] ?? "";
  const repoText = (t: Ticket) => {
    const r = knownRepo(t);
    return r ? basename(r) : tr("chưa gắn repo");
  };
  const shown = tickets.filter((t) => sources[t.source] && (!repoFilter || repoOf(t) === repoFilter));
  const read = at !== null;
  useEffect(() => onCount?.(read && !viec ? shown.length : null), [read, shown.length, viec]);
  const [pick, setPick] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // The end of the list in sight asks for the next page, while the lists may hold more.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !more || loading) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && loadMore(), { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  });
  const q = query.trim().toLowerCase();
  const listed = q ? shown.filter((t) => `${t.key} ${t.title}`.toLowerCase().includes(q)) : shown;
  const statusOf = (j: Job) => jobView(j, jobRuns).progress.status;
  // A live background session counts like a tab: work in progress in its folder.
  const tabStates = [
    ...tabs.flatMap((t) => (tabDir(t) ? [{ cwd: tabDir(t)!, seq: t.seq, waiting: needsYou(agents[t.id]) }] : [])),
    ...background.map((b) => ({ cwd: b.cwd, waiting: b.status === "waiting" })),
  ];
  const cards = useMemo(
    () => boardOf({ tickets: shown, repoOf, assigns, jobs, statusOf, tabs: tabStates, now: Date.now(), repo: repoFilter || undefined }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, assigns, jobs, jobRuns, tabs, agents, background, repoFilter],
  );
  // One repo's board has that repo's columns; with all repos the starter set is shared.
  const boardRepo = repoFilter || (repos.length === 1 ? repos[0] : "");
  const columns = useMemo(() => (boardRepo ? columnsFor(framework.boards, boardRepo) : defaultColumns()), [framework.boards, boardRepo]);
  const colOf = (c: Card) =>
    resolveColumn(columns, { derived: c.column, ticketState: c.ticket.state, placed: assigns.placed?.[assignKey(c.repo, c.ticket.key)] });
  const visibleCards = needOnly ? needing(cards) : cards;
  const [dragging, setDragging] = useState<Card | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  // the Việc column editor (a host with the cap): the button that opened it gets focus back
  const [editingViec, setEditingViec] = useState<{ back: HTMLElement | null } | null>(null);
  const workflowName = (id: string) => framework.workflows.find((w) => w.id === id)?.name ?? id;
  const sessions: Session[] = [
    ...tabs.flatMap((t) => {
      const cwd = tabDir(t);
      return cwd && cwd !== t.repo ? [{ key: t.id, title: t.title, cwd, repo: t.repo, kind: "tab" as const, waiting: needsYou(agents[t.id]) }] : [];
    }),
    ...background
      .filter((b) => b.cwd && !repos.includes(b.cwd))
      .map((b) => ({
        key: b.sessionId,
        title: b.name ?? b.sessionId.slice(0, 8),
        cwd: b.cwd,
        repo: repos.find((r) => b.cwd.startsWith(`${r}/`)) ?? null,
        kind: "background" as const,
        waiting: b.status === "waiting",
      })),
  ];
  const loose = unlinked(sessions, assigns, jobs);
  const toLink = cards.filter((c) => !c.given && !c.fromRecord);
  const idOf = (t: Ticket) => `${t.source}|${t.repo ?? ""}|${t.key}`;
  const current = listed.find((t) => idOf(t) === pick) ?? listed[0];
  const [detail, setDetail] = useState<{ id: string; value: TicketDetail | null; error?: string } | null>(null);
  useEffect(() => {
    if (!current) return;
    const id = idOf(current);
    let live = true;
    readTicket(repoOf(current), jira, current.source, current.key).then(
      (d) => live && setDetail({ id, value: d }),
      (e) => live && setDetail({ id, value: null, error: String(e) }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current && idOf(current)]);
  const given = current ? assignedTo(assigns, assignKey(repoOf(current), current.key)) : undefined;
  const text = detail && current && detail.id === idOf(current) ? detail : null;
  const currentCard = current ? cards.find((c) => idOf(c.ticket) === idOf(current) && c.repo === repoOf(current)) : undefined;
  const currentJob = currentCard?.job ? jobView(currentCard.job, jobRuns) : null;
  const rowOf = (t: Ticket): ImportRow => ({ id: idOf(t), ticket: t, card: cards.find((c) => idOf(c.ticket) === idOf(t) && c.repo === repoOf(t)) ?? null });
  const togglePick = (id: string, on: boolean) =>
    setPicked((p) => {
      const next = new Set(p);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const pickedCount = shown.filter((t) => picked.has(idOf(t))).length;

  return (
    <div className="@container">
      <div
        className={cn(
          "grid grid-cols-1 items-start gap-3",
          layout === "list"
            ? "@3xl:grid-cols-[12rem_minmax(0,1fr)] @5xl:grid-cols-[12rem_minmax(20rem,0.9fr)_minmax(26rem,1.25fr)]"
            : "@3xl:grid-cols-[12rem_minmax(0,1fr)]",
        )}
      >
        <Surface
          as="aside"
          size="lg"
          aria-label={viec ? tr("Bộ lọc ticket") : tr("Bộ lọc việc")}
          className="flex flex-col gap-1.5 text-xs @3xl:sticky @3xl:top-[3.25rem]"
        >
          <b className="px-1 text-sm">{viec ? tr("Ticket") : tr("Việc")}</b>
          <Segmented
            value={layout}
            onChange={pickLayout}
            label={viec ? tr("Ticket hay Việc") : tr("Cách xem việc")}
            options={
              [
                ["list", viec ? tr("Ticket") : tr("Danh sách")],
                ["board", viec ? tr("Việc") : tr("Bảng")],
              ] as const
            }
            className="mt-1"
          />
          {(viec ? layout === "list" : layout === "board") && (
            <Button
              size="xs"
              variant="outline"
              className="mt-1 w-fit"
              disabled={viec && columnCap ? !prefs.repo : !boardRepo}
              title={
                viec && columnCap
                  ? prefs.repo
                    ? undefined
                    : tr("Chọn một repo của Việc để sửa cột.")
                  : boardRepo
                    ? undefined
                    : tr("Chọn một repo để khai cột.")
              }
              onClick={(e) => (viec && columnCap ? setEditingViec({ back: e.currentTarget }) : setEditing(true))}
            >
              {viec ? tr("Cột ticket…") : tr("Cột…")}
            </Button>
          )}
          {layout === "board" && !viec && (
            <Button size="xs" variant="outline" aria-pressed={needOnly} onClick={() => setNeedOnly(!needOnly)} className="mt-1 w-fit">
              {tr("Cần bạn")} · {needing(cards).length}
            </Button>
          )}
          {(!viec || layout === "list") && (
            <>
              <Segmented
                value={scope}
                onChange={setScope}
                label={tr("Phạm vi")}
                options={SCOPES.map((s) => [s.id, tr(s.label)] as const)}
                size="sm"
                className="mt-3 w-full flex-col *:justify-start"
              />
              <span className="mt-3 px-1 text-(length:--text-caption) font-semibold tracking-wider text-muted-foreground uppercase">{tr("Nguồn")}</span>
              {(Object.keys(SOURCE_NAME) as TicketSource[]).map((k) => (
                <label key={k} className="flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-muted/50">
                  <Checkbox checked={sources[k]} onCheckedChange={(v) => setSources({ ...sources, [k]: v === true })} />
                  {SOURCE_NAME[k]} <span className="text-muted-foreground">{tickets.filter((t) => t.source === k).length}</span>
                </label>
              ))}
              <span className="mt-3 px-1 text-(length:--text-caption) font-semibold tracking-wider text-muted-foreground uppercase">{tr("Repo")}</span>
              <PickSelect
                label={tr("Repo")}
                value={repoFilter}
                onChange={setRepoFilter}
                options={[["", tr("Tất cả repo")], ...repos.map((r) => [r, basename(r)] as const)]}
              />
              <Button size="xs" variant="outline" className="mt-2 w-fit" onClick={() => void reload()} disabled={loading}>
                <RefreshCw data-icon="inline-start" className={cn(loading && "animate-spin")} />
                {tr("Tải lại")}
              </Button>
              <span className="px-1 text-(length:--text-caption) text-muted-foreground">
                {at ? tr("Đọc lúc {time}. Tự đọc lại khi Monitor issue của repo chạy.", { time: new Date(at).toLocaleTimeString() }) : tr("Chưa đọc.")}
              </span>
            </>
          )}
        </Surface>

        {layout === "list" && (
          <>
            <section aria-label={viec ? tr("Danh sách ticket") : tr("Danh sách việc")} className="flex min-w-0 flex-col gap-1">
              <InputGroup className="sticky top-[3.25rem] z-10 mb-1 rounded-lg bg-card shadow-[0_-12px_0_var(--background)]">
                <InputGroupAddon>
                  <Search />
                </InputGroupAddon>
                <InputGroupInput
                  aria-label={viec ? tr("Tìm ticket") : tr("Tìm việc")}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={tr("Tìm theo mã hoặc tiêu đề")}
                  className="text-xs"
                />
                <InputGroupAddon align="inline-end" className="text-(length:--text-caption)">
                  {listed.length}
                </InputGroupAddon>
              </InputGroup>
              {viec && (
                <Button
                  size="xs"
                  variant="outline"
                  className="mb-1 w-fit"
                  disabled={pickedCount === 0}
                  onClick={(e) => setImporting({ rows: shown.filter((t) => picked.has(idOf(t))).map(rowOf), back: e.currentTarget })}
                >
                  {tr("Nhập thành Việc… ({n})", { n: pickedCount })}
                </Button>
              )}
              {errors.map((e) => (
                <Alert key={e} variant="error" className="text-xs text-state-error">
                  {e}
                </Alert>
              ))}
              {listed.length === 0 && !loading && (
                <Empty className="border p-4">
                  <EmptyDescription className="text-xs">
                    {query
                      ? viec
                        ? tr("Không ticket nào khớp.")
                        : tr("Không việc nào khớp.")
                      : viec
                        ? tr("Không có ticket nào. Cần Jira ở Cài đặt › Tích hợp, hoặc repo GitHub/GitLab có gh/glab đã đăng nhập.")
                        : tr("Không có việc nào. Cần Jira ở Cài đặt › Tích hợp, hoặc repo GitHub/GitLab có gh/glab đã đăng nhập.")}
                  </EmptyDescription>
                </Empty>
              )}
              {listed.map((t) => {
                const a = assignedTo(assigns, assignKey(repoOf(t), t.key));
                const row = (
                  <Button
                    key={idOf(t)}
                    type="button"
                    variant="row"
                    size="row"
                    aria-current={t === current}
                    data-ticket={t.key}
                    onClick={() => setPick(idOf(t))}
                    className={cn(
                      "grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-x-2 border",
                      t === current ? "border-ring/70 bg-muted/60" : "border-transparent bg-card",
                    )}
                  >
                    <span className="truncate font-mono text-(length:--text-caption) text-muted-foreground">{t.key}</span>
                    <span className="min-w-0">
                      <span className="line-clamp-1 text-(length:--text-compact) font-medium">{t.title}</span>
                      <span className="block truncate text-(length:--text-caption) text-muted-foreground">
                        {SOURCE_NAME[t.source]} · {repoText(t)}
                        {t.assignee && ` · ${t.assignee}`}
                        {t.labels.length > 0 && ` · ${t.labels.join(", ")}`}
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      {a && (
                        <Badge variant="outline" className="border border-state-busy/40 px-1.5 text-(length:--text-2xs) text-state-busy">
                          {a.jobId ? tr("đã giao · job {id}", { id: a.jobId }) : tr("đã giao")}
                        </Badge>
                      )}
                      <StatePill state={t.state} />
                    </span>
                  </Button>
                );
                return viec ? (
                  <div key={idOf(t)} className="flex items-center gap-1.5">
                    <Checkbox
                      checked={picked.has(idOf(t))}
                      onCheckedChange={(v) => togglePick(idOf(t), v === true)}
                      aria-label={tr("Chọn {key}", { key: t.key })}
                    />
                    <div className="min-w-0 flex-1">{row}</div>
                  </div>
                ) : (
                  row
                );
              })}
              {more && !q && (
                <div ref={sentinel} className="py-3 text-center text-(length:--text-caption) text-muted-foreground">
                  {loading ? tr("Đang tải thêm…") : tr("Cuộn để tải thêm")}
                </div>
              )}
            </section>

            <Surface
              as="section"
              aria-label={viec ? tr("Chi tiết ticket") : tr("Chi tiết việc")}
              className="flex min-w-0 flex-col overflow-hidden @3xl:col-start-2 @5xl:sticky @5xl:top-[3.25rem] @5xl:col-start-3 @5xl:row-start-1 @5xl:max-h-[calc(100vh-10.5rem)]"
            >
              {!current ? (
                <p className="p-4 text-xs text-muted-foreground">{viec ? tr("Chọn một ticket ở bên trái.") : tr("Chọn một việc ở bên trái.")}</p>
              ) : (
                <>
                  <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold">{current.key}</span>
                      <StatePill state={current.state} />
                      <span className="text-xs text-muted-foreground">{SOURCE_NAME[current.source]}</span>
                      <span className="flex-1" />
                      {safeUrl(current.url) && (
                        <Button size="xs" variant="ghost" asChild>
                          <a href={safeUrl(current.url)!} target="_blank" rel="noreferrer">
                            <ExternalLink data-icon="inline-start" />
                            {tr("Mở link")}
                          </a>
                        </Button>
                      )}
                    </div>
                    <h3 className="text-base leading-snug font-semibold">{current.title}</h3>
                    <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
                      <dt className="text-muted-foreground">{tr("Repo")}</dt>
                      <dd className={cn("truncate", !knownRepo(current) && "text-muted-foreground")}>{repoText(current)}</dd>
                      <dt className="text-muted-foreground">{tr("Người được giao")}</dt>
                      <dd className="truncate">{current.assignee ?? "—"}</dd>
                      <dt className="text-muted-foreground">{tr("Cập nhật")}</dt>
                      <dd>{current.updated && !Number.isNaN(Date.parse(current.updated)) ? new Date(current.updated).toLocaleString() : "—"}</dd>
                      {current.labels.length > 0 && (
                        <>
                          <dt className="text-muted-foreground">{tr("Nhãn")}</dt>
                          <dd className="flex flex-wrap gap-1">
                            {current.labels.map((l) => (
                              <span key={l} className="rounded-full border px-2 text-(length:--text-caption) text-muted-foreground">
                                {l}
                              </span>
                            ))}
                          </dd>
                        </>
                      )}
                    </dl>
                    {given && (
                      <Surface tone="success" className="grid gap-1.5 rounded-lg p-2.5 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <b className="text-state-busy">{tr("Đã giao")}</b>
                          <span className="text-muted-foreground">{new Date(given.at).toLocaleString()}</span>
                          {given.jobId && <span className="font-mono text-muted-foreground">job {given.jobId}</span>}
                          {given.cwd && <span className="truncate font-mono text-muted-foreground">{basename(given.cwd)}</span>}
                          <span className="flex-1" />
                          {currentCard && (
                            <Button size="xs" variant="outline" onClick={() => onOpenJob(currentCard)}>
                              <TerminalSquare data-icon="inline-start" />
                              {tr("Mở tab")}
                            </Button>
                          )}
                        </div>
                        {currentJob && <JobBar v={currentJob} />}
                        {currentJob && <span className="text-muted-foreground">{jobLabel(currentJob)}</span>}
                      </Surface>
                    )}
                    <Alert variant="warning" role="note" className="text-xs text-state-waiting">
                      {tr("Nội dung do người khác viết. Đọc trước khi giao: agent nhận nó như một phần của prompt.")}
                    </Alert>
                    <div aria-label={tr("Mô tả")} role="region" className="min-w-0 overflow-x-auto text-foreground">
                      {text ? (
                        text.value?.body ? (
                          <Markdown text={wikiLinks(text.value.body)} />
                        ) : (
                          <p className="text-xs text-muted-foreground">{tr("(không có mô tả)")}</p>
                        )
                      ) : (
                        <p className="text-xs text-muted-foreground">{detail?.error ?? tr("Đang đọc…")}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2 border-t bg-card px-4 py-3">
                    <Button size="sm" onClick={() => onAssign(current, text?.value ?? null, repoOf(current))}>
                      {given ? tr("Giao lại…") : tr("Giao cho agent…")}
                    </Button>
                    {viec && (
                      <Button size="sm" variant="outline" onClick={(e) => setImporting({ rows: [rowOf(current)], back: e.currentTarget })}>
                        {tr("Nhập thành Việc…")}
                      </Button>
                    )}
                  </div>
                </>
              )}
            </Surface>
          </>
        )}
        {layout === "board" && viec && (
          <ViecView
            openCard={opened}
            repos={repos}
            prefs={prefs}
            setPrefs={setPrefs}
            framework={framework}
            saveFramework={onSaveFramework}
            columnCap={columnCap}
            rulesApi={rulesApi}
            onEditColumns={columnCap ? (back) => setEditingViec({ back }) : undefined}
            loose={<LooseSessions loose={loose} toLink={toLink} idOf={idOf} onLink={onLink} viec />}
          />
        )}
        {layout === "board" && !viec && (
          <section aria-label={tr("Bảng việc")} className="grid min-w-0 gap-2.5">
            {errors.map((e) => (
              <Surface tone="error" key={e} role="alert" className="rounded-lg px-2.5 py-1.5 text-xs text-state-error">
                {e}
              </Surface>
            ))}
            {/* as the Việc board: the loose sessions above the columns until the view is wide (80rem); the columns wrap onto the next row rather than run past the window (IKE-334) */}
            <div className="flex min-w-0 flex-col gap-2.5 @7xl:flex-row @7xl:items-start">
              <div className="min-w-0 @7xl:w-56 @7xl:shrink-0">
                <LooseSessions loose={loose} toLink={toLink} idOf={idOf} onLink={onLink} viec={false} />
              </div>
              <div className="grid min-w-0 grid-cols-1 items-start gap-2.5 @3xl:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] @7xl:flex-1">
                {columns.map((col) => {
                  const list = visibleCards.filter((c) => colOf(c).id === col.id);
                  const h = col.handler;
                  return (
                    <div
                      key={col.id}
                      role="region"
                      aria-label={tr(col.name)}
                      data-column={col.id}
                      onDragOver={(e) => {
                        if (dragging) (e.preventDefault(), setOver(col.id));
                      }}
                      onDragLeave={() => setOver((o) => (o === col.id ? null : o))}
                      onDrop={(e) => {
                        e.preventDefault();
                        setOver(null);
                        const card = dragging;
                        setDragging(null);
                        if (card && colOf(card).id !== col.id) onMove(card, col, columns);
                      }}
                      className={cn("rounded-xl bg-card/60 p-1.5", over === col.id && "outline-2 outline-dashed outline-ring bg-ring/8")}
                    >
                      <h3 className="sticky top-[3.25rem] z-10 flex items-center gap-2 rounded-lg bg-card px-2 py-1.5 text-(length:--text-compact) font-semibold">
                        {tr(col.name)}
                        <span className="ml-auto font-normal text-muted-foreground">{list.length}</span>
                      </h3>
                      <div className="flex flex-wrap gap-1 px-2 pb-1.5 empty:hidden">
                        {h.kind === "workflow" && (
                          <span className="rounded border border-state-busy/40 px-1.5 text-(length:--text-2xs) text-state-busy">
                            ▶ {h.choice.source === "iketerm" ? workflowName(h.choice.id) : tr("lead")}
                            {h.stage !== null && ` · ${tr("giai đoạn {n}", { n: h.stage + 1 })}`}
                          </span>
                        )}
                        {h.kind === "prompt" && (
                          <span className="rounded border border-state-busy/40 px-1.5 text-(length:--text-2xs) text-state-busy">⌨ {tr("chỉ dẫn")}</span>
                        )}
                        {col.setStatus && (
                          <span className="rounded-chip border px-1.5 text-(length:--text-2xs) text-muted-foreground">
                            {tr("đặt: {status}", { status: col.setStatus })}
                          </span>
                        )}
                        {col.statuses.length > 0 && (
                          <span className="rounded-chip border px-1.5 text-(length:--text-2xs) text-muted-foreground">{col.statuses.join(", ")}</span>
                        )}
                        {col.auto && (
                          <span className="rounded border border-state-waiting/45 px-1.5 text-(length:--text-2xs) text-state-waiting">{tr("tự động")}</span>
                        )}
                      </div>
                      {list.length === 0 && (
                        <Surface tone="dashed" className="rounded-lg px-2 py-3 text-center text-(length:--text-caption) text-muted-foreground">
                          {tr("Chưa có.")}
                        </Surface>
                      )}
                      {list.map((c) => {
                        const v = c.job ? jobView(c.job, jobRuns) : null;
                        return (
                          <Surface
                            as="article"
                            key={idOf(c.ticket) + c.repo}
                            aria-label={`${c.ticket.key} ${c.ticket.title}`}
                            data-ticket={c.ticket.key}
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.effectAllowed = "move";
                              e.dataTransfer.setData("text/plain", c.ticket.key);
                              setDragging(c);
                            }}
                            onDragEnd={() => (setDragging(null), setOver(null))}
                            className={cn(
                              "mb-1.5 grid cursor-grab gap-1.5 rounded-lg px-2.5 py-2 text-xs active:cursor-grabbing",
                              c.needsYou && "border-state-waiting/60 bg-state-waiting/6",
                            )}
                          >
                            <Button
                              type="button"
                              variant="ghost"
                              size="default"
                              className="h-auto w-full flex-col items-start justify-start gap-0.5 p-0 text-left font-normal whitespace-normal hover:bg-transparent"
                              onClick={() => (setPick(idOf(c.ticket)), pickLayout("list"))}
                            >
                              <span className="font-mono text-(length:--text-caption) text-muted-foreground">{c.ticket.key}</span>
                              <span className="block text-(length:--text-compact) font-semibold">{c.ticket.title}</span>
                            </Button>
                            <span className="text-(length:--text-caption) text-muted-foreground">
                              {c.fromRecord ? basename(c.repo) : `${SOURCE_NAME[c.ticket.source]} · ${basename(c.repo) || "—"}`}
                              {c.ticket.labels.length > 0 && ` · ${c.ticket.labels.join(", ")}`}
                            </span>
                            {v && <JobBar v={v} />}
                            {v && (
                              <span className="flex min-w-0 items-center gap-1.5 text-(length:--text-caption) text-muted-foreground">
                                {c.flag === "failed" && <Badge variant="error">{tr("Lỗi")}</Badge>}
                                <span className="truncate" title={jobLabel(v)}>
                                  {jobLabel(v)}
                                </span>
                              </span>
                            )}
                            {!v && c.given && (
                              <span className="text-(length:--text-caption) text-muted-foreground">
                                {c.flag === "unknown" ? tr("Tab đã đóng, chưa rõ xong chưa") : tr("tab đang mở")}
                              </span>
                            )}
                            <span className="flex gap-1.5">
                              {!c.given ? (
                                <Button size="xs" onClick={() => onAssign(c.ticket, null, c.repo)}>
                                  {tr("Giao…")}
                                </Button>
                              ) : (
                                <Button size="xs" variant="outline" onClick={() => onOpenJob(c)}>
                                  {tr("Mở")}
                                </Button>
                              )}
                            </span>
                          </Surface>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}
      </div>
      {importing && (
        <ImportDialog
          rows={importing.rows}
          repos={repos}
          off={caps !== "ready"}
          returnTo={importing.back}
          onClose={() => {
            setImporting(null);
            setPicked(new Set());
          }}
        />
      )}
      {editingViec && viec && columnCap && prefs.repo && (
        <ViecColumnsDialog
          repo={prefs.repo}
          set={setFor(framework.viecColumns, prefs.repo)}
          ruleStatuses={(rulesApi.rules ?? []).map((r) => r.status)}
          returnTo={editingViec.back}
          onClose={() => setEditingViec(null)}
          onSave={(set: ViecColumn[]) =>
            onSaveFramework((fw) => ({ ...fw, viecColumns: withSet(fw.viecColumns, prefs.repo, set) })).then(() => setEditingViec(null))
          }
        />
      )}
      {editing && boardRepo && !(viec && columnCap) && (
        <BoardColumnsDialog
          repo={boardRepo}
          initial={columns}
          framework={framework}
          onClose={() => setEditing(false)}
          onSave={(cols) => onSaveColumns(boardRepo, cols).then(() => setEditing(false))}
        />
      )}
    </div>
  );
}
