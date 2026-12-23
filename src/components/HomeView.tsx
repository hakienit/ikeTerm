// "Trang chủ" (V3-1, IKE-372; docs/v3-home-operations-spec.md 4): what waits for the owner, what runs, the Việc that are stuck and what finished.
// It opens things elsewhere and can stop what runs (V3-3); it starts, approves and decides nothing. The rules are in `@/lib/home`, the reads and the cancel in `@/lib/useHome`.
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { elapsed, useNow } from "@/components/AgentStatus";
import { confirmDialog } from "@/components/ConfirmHost";
import { jobLabel, jobOfTab, tabWait } from "@/components/JobPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { activeGate, lastPromptAt, type GateRule } from "@/lib/gates";
import {
  homeLists,
  hostLines,
  oneLine,
  STOP_WORD,
  stopAsk,
  stuckRows,
  waitingTasks,
  type AgentsTarget,
  type Fence,
  type HomeRow,
  type HomeSection,
  type HomeTab,
  type RequestReads,
} from "@/lib/home";
import { tr } from "@/lib/i18n";
import type { Job, RunLike } from "@/lib/jobs";
import { toast } from "@/lib/toast";
import { usePoll } from "@/lib/tracking";
import type { QueuedRequest } from "@/lib/useApiRequests";
import { agentName } from "@/lib/teams";
import { useAgentActivity, useHostRoles } from "@/lib/useAgentBoard";
import { useHome } from "@/lib/useHome";
import { useViecBoard, useViecCaps, useViecConsumer } from "@/lib/useViec";
import { cn } from "@/lib/utils";
import type { ItemCard } from "@/lib/viec";
import { basename } from "@/lib/worktrees";
import type { Activity, AgentInfo, SessionDigest, Tab } from "@/types";

const FENCE: Record<Fence, { text: string; badge: "busy" | "waiting" | "outline" }> = {
  fenced: { text: "Có hàng rào", badge: "busy" },
  open: { text: "Không có hàng rào", badge: "waiting" },
  unknown: { text: "Chưa đọc được hàng rào", badge: "outline" },
};

const OUTCOME = {
  ok: { text: "Xong", badge: "busy" },
  failed: { text: "Lỗi", badge: "error" },
  dropped: { text: "Không chạy", badge: "outline" },
  waiting: { text: "Chờ chỗ chạy", badge: "outline" },
} as const;

/** The keys of the rows whose stop button is off, and what a press does. */
type Stopping = { off: ReadonlySet<string>; press: (row: HomeRow) => void };

/** How long after "Dừng agent" no second Esc is sent: on an idle prompt it means something else to Claude. */
const ESC_GAP_MS = 5000;
/** Until when each row's Esc counts. Outside the screen: a Home opened again keeps the button off. */
const escUntil = new Map<string, number>();

function Row({ row, now, onOpen, stop }: { row: HomeRow; now: number; onOpen: (row: HomeRow) => void; stop?: Stopping }) {
  const ago = row.at ? elapsed(Date.parse(row.at), now) : "";
  return (
    <Card as="li" size="sm" className="flex flex-wrap items-center gap-2.5" data-testid={`home-row-${row.key}`}>
      <div className="min-w-0 grow basis-48">
        <p className="truncate text-sm font-medium" title={row.title}>
          {row.title}
        </p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {row.outcome && <Badge variant={OUTCOME[row.outcome].badge}>{tr(OUTCOME[row.outcome].text)}</Badge>}
          {row.fence && <Badge variant={FENCE[row.fence].badge}>{tr(FENCE[row.fence].text)}</Badge>}
          {row.host && <span>{row.host}</span>}
          {row.folder && (
            <span className="max-w-48 truncate" title={row.folder.path} data-testid="home-folder">
              {row.folder.name}
            </span>
          )}
          {row.viec && (
            <span className="font-mono" data-testid="home-viec">
              {row.viec}
            </span>
          )}
          {row.agents && (
            <span className="max-w-64 truncate" title={row.agents.join(", ")} data-testid="home-agents">
              {row.agents.join(", ")}
            </span>
          )}
          {row.note && (
            <span className="min-w-0 truncate" title={row.note}>
              {row.note}
            </span>
          )}
          {ago && <span>{ago}</span>}
        </p>
      </div>
      <div className="ml-auto flex shrink-0 gap-1.5">
        <Button size="xs" variant="outline" aria-label={tr("Mở {title}", { title: row.title })} onClick={() => onOpen(row)}>
          {tr("Mở")}
        </Button>
        {stop && row.stop && (
          <Button
            size="xs"
            variant="outline"
            data-stop={row.key}
            disabled={stop.off.has(row.key)}
            title={row.stop.kind === "tab" ? tr("Dừng việc đang làm (gửi Esc), giữ tab và phiên. Lệnh nền vẫn chạy.") : undefined}
            aria-label={tr("{action}: {title}", { action: tr(STOP_WORD[row.stop.kind]), title: row.title })}
            // Enter held down is one press
            onKeyDown={(e) => e.repeat && e.key === "Enter" && e.preventDefault()}
            onClick={() => stop.press(row)}
          >
            {tr(STOP_WORD[row.stop.kind])}
          </Button>
        )}
      </div>
    </Card>
  );
}

/** One section: its rows, then "reading", "not all read" or the empty text, then what was cut. */
function Section({
  id,
  title,
  dot,
  empty,
  section,
  now,
  onOpen,
  stop,
}: {
  id: string;
  title: string;
  dot: string;
  empty: string;
  section: HomeSection;
  now: number;
  onOpen: (row: HomeRow) => void;
  stop?: Stopping;
}) {
  const { rows, state, notes } = section;
  const line = state === "reading" ? tr("Đang đọc…") : rows.length ? null : state === "partial" ? tr("Chưa đọc được đủ") : empty;
  return (
    <section data-testid={id} aria-label={title} className="min-w-0 rounded-xl bg-card/60 p-1.5">
      <div className="flex items-center gap-2 px-2 pt-1.5 pb-2.5 text-sm font-semibold">
        <span aria-hidden className={cn("size-2 rounded-full", dot)} />
        {/* the focus lands here when the row that was stopped has gone */}
        <h2 id={stop && `${id}-title`} tabIndex={stop && -1}>
          {title}
        </h2>
        <span className="ml-auto text-xs font-normal text-muted-foreground">{rows.length || ""}</span>
      </div>
      {rows.length > 0 && (
        <ul className="grid grid-cols-1 gap-1.5">
          {rows.map((row) => (
            <Row key={row.key} row={row} now={now} onOpen={onOpen} stop={stop} />
          ))}
        </ul>
      )}
      {line && (
        <Card tone="dashed" className={cn("rounded-lg px-2 py-3.5 text-center text-xs text-muted-foreground", rows.length > 0 && "mt-1.5")}>
          {line}
        </Card>
      )}
      {notes.map((n) => (
        <p key={n} className="px-2 pt-2 pb-0.5 text-xs break-words text-muted-foreground">
          {n}
        </p>
      ))}
    </section>
  );
}

const STUCK = { id: "home-stuck", dot: "bg-state-error" };

const NO_CARDS: ItemCard[] = [];

/** Mounted only for a host with Việc: the board's own store and period, for Chờ xếp and the three open statuses. Its cards go up too: a row says which Việc it works on. */
function Stuck({
  now,
  onOpen,
  onCards,
  waiting,
}: {
  now: number;
  onOpen: (row: HomeRow) => void;
  onCards: (cards: ItemCard[]) => void;
  waiting: ReadonlySet<string>;
}) {
  // the view must be this one: the default board view leaves Chờ xếp out
  const board = useViecBoard({ mode: "backlog", backlogOn: false, cancelledOn: false, listStatus: "open" });
  const cards = board.current ? board.cards : NO_CARDS;
  useEffect(() => {
    onCards(cards);
    return () => onCards(NO_CARDS);
  }, [cards, onCards]);
  return (
    <Section
      {...STUCK}
      title={tr("Việc bị kẹt")}
      empty={tr("Không có Việc nào bị kẹt")}
      section={stuckRows(tr, { ...board, waiting })}
      now={now}
      onOpen={onOpen}
    />
  );
}

export function HomeView({
  epoch,
  tabs,
  agents,
  activity,
  jobs,
  jobRuns,
  gateRules,
  monitorBadge,
  requests,
  requestReads,
  onTab,
  onMonitor,
  onOpen,
  repoOf,
  onStop,
}: {
  /** Sends Esc to a tab; false when the terminal did not take it. */
  onStop: (tab: string) => Promise<boolean>;
  /** The sidebar's repo a folder of this machine belongs to. */
  repoOf: (cwd: string) => string | null;
  epoch: number;
  /** Claude tabs of every repo. */
  tabs: Tab[];
  agents: Record<string, AgentInfo>;
  activity: Record<string, Activity>;
  jobs: Job[];
  jobRuns: RunLike[];
  gateRules: GateRule[];
  monitorBadge: number;
  requests: QueuedRequest[];
  /** Per host, whether its proposals were read (`useApiRequests().reads`). */
  requestReads: RequestReads;
  onTab: (tab: Tab) => void;
  /** Opens the Monitor panel; never closes it. */
  onMonitor: () => void;
  onOpen: (target: AgentsTarget) => void;
}) {
  const { hosts, cancel, reread } = useHome(epoch);
  const now = useNow();
  useViecConsumer();
  const caps = useViecCaps();

  // the latest prompt ends a gate: read only for a tab whose newest workflow run finished, and only while there are rules
  const [digests, setDigests] = useState<Record<string, SessionDigest>>({});
  const gated = gateRules.length
    ? tabs.flatMap((t) => {
        const sid = agents[t.id]?.sessionId;
        return sid && activity[sid]?.workflows?.[0]?.status === "completed" ? [[t.id, sid] as const] : [];
      })
    : [];
  usePoll(
    () =>
      document.hidden
        ? null
        : Promise.all(
            gated.map(([id, sessionId]) =>
              invoke<SessionDigest | null>("session_digest", { sessionId }).then(
                (d) => [id, d] as const,
                () => [id, null] as const,
              ),
            ),
          ).then((list) => Object.fromEntries(list.flatMap(([id, d]) => (d ? [[id, d]] : [])))),
    (next) => setDigests((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next)),
    [gated.join()],
    10_000,
  );

  const homeTabs: HomeTab[] = tabs.map((t) => {
    const agent = agents[t.id];
    const job = jobOfTab(t, jobs, jobRuns);
    const gate =
      t.exited || !gateRules.length ? null : activeGate(gateRules, t.repo, activity[agent?.sessionId ?? ""]?.workflows ?? [], lastPromptAt(digests[t.id]));
    const why = tabWait(t, agent, gate, job);
    const wait =
      why === "agent" ? agent?.waitingFor || tr("Cần bạn") : why === "gate" ? gate!.rule.label || gate!.workflow : why === "job" ? jobLabel(job!) : null;
    return { id: t.id, title: t.title, repo: t.repo ? basename(t.repo) : null, wait, busy: !t.exited && agent?.status === "busy", since: agent?.since };
  });

  const [cards, setCards] = useState(NO_CARDS);
  // names only, never an activity word: the Board says those
  const running = useAgentActivity(hosts[0]?.state === "ok" && hosts[0].agentActivity);
  const { hostRoles, asked } = useHostRoles(running.agents.filter((a) => a.going.length > 0).map((a) => a.role));
  const lists = homeLists(
    tr,
    {
      hosts,
      tabs: homeTabs,
      monitor: monitorBadge,
      requests,
      reads: requestReads,
      cards,
      agents: running.agents,
      roleName: (role) => (asked(role) ? agentName(role, hostRoles) : undefined),
      repoOf,
    },
    now,
  );
  const lines = hostLines(tr, hosts, requestReads, running.state === "failed" ? running.error || tr("Không đọc được") : undefined);
  const open = ({ open: to }: HomeRow) => {
    if ("tab" in to) {
      const tab = tabs.find((t) => t.id === to.tab);
      if (tab) onTab(tab);
    } else if ("monitor" in to) onMonitor();
    else onOpen(to.agents);
  };
  const shared = { now, onOpen: open };

  /** Rows between a press and its end: asked, sent or read again. Set at once, so a second press does nothing. */
  const held = useRef(new Set<string>());
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  /** The row whose press just ended, for the focus. */
  const [back, setBack] = useState<{ key: string } | null>(null);
  const turnOff = (key: string) => setOff((s) => new Set(s).add(key));
  const release = (key: string, giveFocusBack = true) => {
    held.current.delete(key);
    setOff((s) => new Set([...s].filter((k) => k !== key)));
    if (giveFocusBack) setBack({ key });
  };
  useEffect(() => {
    const timers = [...escUntil]
      .filter(([, until]) => until > Date.now())
      .map(([key, until]) => {
        held.current.add(key);
        turnOff(key);
        // Home was left since the press: the focus stays where it is
        return setTimeout(() => release(key, false), until - Date.now());
      });
    return () => timers.forEach(clearTimeout);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // after the commit that turned the button on again. A focus the user has moved elsewhere is left alone
  useEffect(() => {
    if (!back || (document.activeElement && document.activeElement !== document.body)) return;
    const button = document.querySelector<HTMLElement>(`[data-stop="${CSS.escape(back.key)}"]`);
    // never another row's button: the next one could be a tab's, which asks nothing
    (button ?? document.getElementById("home-running-title"))?.focus({ preventScroll: true });
  }, [back]);

  async function press(row: HomeRow) {
    // everything is taken from the row as it was pressed
    const { key, title, host = "", stop } = row;
    if (!stop || held.current.has(key)) return;
    held.current.add(key);
    if (stop.kind === "tab") {
      // the focus goes back only to a button the keyboard was on: after a mouse press, Space or Enter there would send one more Esc
      const byKeyboard = !!document.activeElement?.matches(`[data-stop="${CSS.escape(key)}"]:focus-visible`);
      turnOff(key);
      escUntil.set(key, Date.now() + ESC_GAP_MS);
      setTimeout(() => release(key, byKeyboard), ESC_GAP_MS);
      if (await onStop(stop.tab)) toast.info(tr("Đã dừng {title}", { title: oneLine(title) }));
      return;
    }
    const ask = stopAsk(tr, row, stop.kind);
    if (!(await confirmDialog(ask.message, { title: ask.title, kind: "warning", okLabel: ask.ok, cancelLabel: tr("Không") }))) return release(key);
    turnOff(key);
    try {
      const got = await cancel(stop);
      if (got === "ended") toast.info(tr("Task đã kết thúc, không hủy"));
      else if (got === "gone") toast.info(tr("Lệnh chờ không còn: đã bắt đầu hoặc đã bị bỏ"));
      else if (got === "off") toast.info(tr("{name}: chưa nối", { name: oneLine(host) }));
    } catch (e) {
      toast.error(tr("Không dừng được {title}: {why}", { title: oneLine(title), why: oneLine(String(e), Infinity) }));
    }
    await reread(stop.hostId);
    release(key);
  }
  const localFailed = hosts[0]?.state === "failed";

  return (
    <div className="@container absolute inset-0 overflow-auto bg-background p-4" data-testid="home">
      <div className="grid gap-3">
        {lines.length > 0 && (
          <ul className="grid grid-cols-1 gap-1 text-xs text-muted-foreground">
            {lines.map((l) => (
              <li key={l.id} data-testid={`home-host-${l.id}`} className="break-words">
                <span className={cn(l.error && "text-state-error")}>{l.text}</span>
                {l.error && <> · {l.error}</>}
              </li>
            ))}
          </ul>
        )}
        <div className="grid grid-cols-1 items-start gap-3 @3xl:grid-cols-2">
          <Section id="home-need" title={tr("Cần bạn")} dot="bg-state-waiting" empty={tr("Không có gì chờ bạn")} section={lists.need} {...shared} />
          <Section
            id="home-running"
            title={tr("Đang chạy")}
            dot="bg-state-busy"
            empty={tr("Không có gì đang chạy")}
            section={lists.running}
            {...shared}
            stop={{ off, press: (row) => void press(row) }}
          />
          {caps === "ready" || caps === "notReady" ? (
            <Stuck {...shared} onCards={setCards} waiting={waitingTasks(hosts[0])} />
          ) : (
            <Section
              {...STUCK}
              title={tr("Việc bị kẹt")}
              empty={tr("Host này chưa có Việc")}
              section={{ rows: [], state: caps === "none" ? "ready" : localFailed ? "partial" : "reading", notes: [] }}
              {...shared}
            />
          )}
          <Section
            id="home-done"
            title={tr("Vừa xong")}
            dot="bg-muted-foreground"
            empty={tr("Chưa có gì xong trong 24 giờ qua")}
            section={lists.done}
            {...shared}
          />
        </div>
      </div>
    </div>
  );
}
