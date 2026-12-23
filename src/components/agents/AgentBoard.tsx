// The Agent Board (docs/v2-agent-definitions-spec.md 25 and 26, IKE-350, AC263 to AC279): the agents, the Đội and the departments the host holds, each agent's state in text, the figures the
// host keeps for it, and the Việc each target holds; and "Giao Việc…", which gives one Việc to an agent or an Đội (a label, nothing runs). It is a reader: it never edits a definition,
// an Đội or a use and never moves an agent to Sẵn sàng, Tạm dừng or Chấm dứt. No event: it reads when it opens, on "Làm mới" and after a write of its own; only what the agents run now is read again, every 10 s (V3-3).
// It says what an agent runs now or how its last run ended from the host's own answer only. A lead is shown with its state and no power. Every text from the host is a JSX text child.
import { useId, useState } from "react";
import { RefreshCw } from "lucide-react";
import { elapsed, useNow } from "@/components/AgentStatus";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Segmented } from "@/components/ui/segmented";
import { BoardGive, type GiveTarget } from "@/components/agents/BoardGive";
import { usd } from "@/components/HostTimelineView";
import { ViecGive } from "@/components/viec/ViecGive";
import { STATE_WORD, word } from "@/components/viec/words";
import { knownState } from "@/lib/agentDefs";
import {
  WINDOWS,
  boardGroups,
  tabOffered,
  boardWords,
  capLines,
  daysOf,
  heldBy,
  agentIds,
  statsOf,
  stateText,
  type BoardAgent,
  type BoardGroup,
  type BoardTeam,
  type Held,
  type HeldMap,
  activityLine,
} from "@/lib/agentBoard";
import { tr } from "@/lib/i18n";
import { agentName } from "@/lib/teams";
import { useAgentActivity, useAgentList, useEvalStats, useHeld } from "@/lib/useAgentBoard";
import { useOrg } from "@/lib/useOrg";
import { useTypedOff, useViecCaps } from "@/lib/useViec";
import { STATUS_WORD, type ItemCard } from "@/lib/viec";

/** Whether the layout "Bảng agent" is offered for the phase of the first agent read (the rule of `tabOffered`; AgentsBoard calls it so it needs no lib of its own). */
export const boardTabOffered = (phase: string): boolean => tabOffered(phase);
const DAYS_KEY = "iketerm.agentBoardDays";
const savedDays = () => {
  try {
    return daysOf(localStorage.getItem(DAYS_KEY));
  } catch {
    return daysOf(null);
  }
};
const sub = "text-(length:--text-caption) text-muted-foreground";

type Ctx = {
  stats: ReturnType<typeof useEvalStats>;
  activity: ReturnType<typeof useAgentActivity>;
  /** How long ago an ISO time is, "" under one minute. */
  since: (iso: string) => string;
  held: HeldMap;
  /** "Giao Việc…" is off for every row: the host is not ready, or it refused a typed write as too old. */
  giveOff: boolean;
  onGive: (t: GiveTarget, from: HTMLElement | null) => void;
};

/** The host's state word, in text; a word this Desktop does not know reads "không đọc được". */
function StateBadge({ state, id }: { state: string; id?: string }) {
  const v = state === "available" ? "busy" : state === "paused" ? "waiting" : state === "terminated" || !knownState(state) ? "error" : "shell";
  return (
    <Badge id={id} variant={v}>
      {stateText(state, tr).word}
    </Badge>
  );
}

/** The open Việc of a target (at most five lines) and how many wait in Chờ xếp; a Việc is one line: key, title, status, newest run, "cần bạn". Plain blocks, not a list. */
function HeldLines({ h }: { h: Held }) {
  const w = boardWords(tr);
  const { shown, more } = capLines(h, 5);
  if (shown.length === 0 && h.waiting === 0) return null;
  const line = (c: ItemCard) => (
    <div key={c.item.id} className="min-w-0 break-words text-xs" data-testid="board-held">
      <span className="font-mono text-muted-foreground">{c.item.key}</span> {c.item.title} · {tr(STATUS_WORD[c.item.status])} ·{" "}
      {c.newest === null ? w.noRun : word(STATE_WORD, c.newest.state)}
      {c.needsYou && <span className="text-state-waiting"> · {w.needYou}</span>}
    </div>
  );
  return (
    <div className="grid gap-0.5">
      {shown.map(line)}
      {more > 0 && <span className={sub}>{w.more(more)}</span>}
      {h.waiting > 0 && <span className={sub}>{w.waiting(h.waiting)}</span>}
    </div>
  );
}

/** The figures the host sent for one Role, exactly: no sum, no average. */
function Figures({ role, ctx }: { role: string; ctx: Ctx }) {
  const w = boardWords(tr);
  if (ctx.stats.phase !== "ready") return null;
  const f = statsOf(ctx.stats.answer, role);
  if (f === null) return <span className={sub}>{w.noFigures}</span>;
  return (
    <span className={sub}>
      {w.runs} {f.runs} · {w.succeeded} {f.succeeded} · {w.failed} {f.failed} · {w.cost} {f.costUsd === null ? "-" : usd(f.costUsd)}
    </span>
  );
}

function AgentRow({ a, ctx }: { a: BoardAgent; ctx: Ctx }) {
  const w = boardWords(tr);
  const uid = useId();
  const off = ctx.giveOff || a.state !== "available";
  const reason = stateText(a.state, tr).reason;
  return (
    <li className="grid min-w-0 gap-1 rounded-lg border px-2.5 py-2 text-xs" data-testid="board-agent">
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="font-semibold break-words">{a.name}</span>
        <StateBadge state={a.state} id={`${uid}-s`} />
        {a.lead === "team" && <Badge variant="outline">{w.teamLead}</Badge>}
        {a.lead === "department" && <Badge variant="outline">{w.head}</Badge>}
        {a.elsewhere > 0 && <span className={sub}>{w.elsewhere(a.elsewhere)}</span>}
        <Button
          type="button"
          size="xs"
          variant="outline"
          className="ml-auto"
          disabled={off}
          aria-label={w.giveFor(a.name)}
          aria-describedby={reason === null ? undefined : `${uid}-s`}
          title={reason ?? undefined}
          onClick={(e) => ctx.onGive({ ref: { kind: "agent", id: a.role }, name: a.name, line: null }, e.currentTarget)}
        >
          {w.give}
        </Button>
      </span>
      <Figures role={a.role} ctx={ctx} />
      <span className={sub} data-testid="board-activity">
        {activityLine(ctx.activity, a.role, ctx.since, tr)}
      </span>
      <HeldLines h={ctx.held.agent.get(a.role) ?? { open: [], waiting: 0 }} />
    </li>
  );
}

function TeamBlock({ t, ctx }: { t: BoardTeam; ctx: Ctx }) {
  const w = boardWords(tr);
  return (
    <div className="grid gap-1.5" data-testid="board-team">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h4 className="text-sm font-semibold break-words">{t.name}</h4>
        <span className={sub}>{w.leadLine(t.leadName, stateText(t.leadState, tr).word)}</span>
        <Button
          type="button"
          size="xs"
          variant="outline"
          className="ml-auto"
          disabled={ctx.giveOff}
          aria-label={w.giveFor(t.name)}
          onClick={(e) =>
            ctx.onGive({ ref: { kind: "team", id: t.id }, name: t.name, line: w.leadLine(t.leadName, stateText(t.leadState, tr).word) }, e.currentTarget)
          }
        >
          {w.give}
        </Button>
      </div>
      <HeldLines h={ctx.held.team.get(t.id) ?? { open: [], waiting: 0 }} />
      <ul role="list" aria-label={t.name} className="grid gap-1.5">
        {t.members.map((m) => (
          <AgentRow key={m.role} a={m} ctx={ctx} />
        ))}
      </ul>
    </div>
  );
}

function Group({ g, ctx }: { g: BoardGroup; ctx: Ctx }) {
  const w = boardWords(tr);
  const name = g.kind === "department" ? g.name : g.kind === "outside" ? w.outside : w.none;
  return (
    <Card as="section" aria-label={name} size="sm" className="grid min-w-0 gap-2.5" data-testid="board-group">
      <h3 className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold">
        <span className="break-words">{name}</span>
        <Badge variant="outline">{w.agentCount(g.count)}</Badge>
      </h3>
      {g.kind === "department" && (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
          <span className={sub}>{w.head}:</span>
          <span className="break-words">{g.head.name}</span>
          <StateBadge state={g.head.state} />
        </div>
      )}
      {g.kind === "department" && <HeldLines h={ctx.held.department.get(g.id) ?? { open: [], waiting: 0 }} />}
      {g.kind === "none" ? (
        <ul role="list" aria-label={name} className="grid gap-1.5">
          {g.agents.map((a) => (
            <AgentRow key={a.role} a={a} ctx={ctx} />
          ))}
        </ul>
      ) : (
        g.teams.map((t) => <TeamBlock key={t.id} t={t} ctx={ctx} />)
      )}
    </Card>
  );
}

export function AgentBoard() {
  const w = boardWords(tr);
  const caps = useViecCaps();
  const typedOff = useTypedOff();
  const list = useAgentList(true);
  const org = useOrg(true, "all");
  const [days, setDays] = useState(savedDays);
  const ready = list.phase === "ready" && org.first;
  const stats = useEvalStats(ready, days);
  const activity = useAgentActivity(list.phase === "ready");
  const now = useNow();
  const held = useHeld(ready);
  const [give, setGive] = useState<{ target: GiveTarget; back: HTMLElement | null } | null>(null);
  const [run, setRun] = useState<{ card: ItemCard; back: HTMLElement | null } | null>(null);

  /** One pass of the reads: the agents, the lists, the figures and the held Việc. */
  const refresh = () => {
    void list.reload();
    org.retry("use");
    stats.retry();
    held.read();
  };
  const pickDays = (v: string) => {
    const d = daysOf(v);
    setDays(d);
    try {
      localStorage.setItem(DAYS_KEY, String(d));
    } catch {
      // only a convenience
    }
  };
  const retryButton = (onClick: () => void) => (
    <Button type="button" size="xs" variant="outline" onClick={onClick}>
      <RefreshCw data-icon="inline-start" />
      {w.retry}
    </Button>
  );

  if (list.phase === "loading" || (list.phase === "ready" && !org.first)) {
    return (
      <p role="status" className="text-sm text-muted-foreground" data-testid="board-loading">
        {w.loading}
      </p>
    );
  }
  if (list.phase === "forbidden") {
    return (
      <Alert variant="error" role="alert" className="grid gap-2 text-xs" data-testid="board-forbidden">
        <span className="text-state-error">
          {list.error?.message ?? ""} {w.forbiddenPointer}
        </span>
        <span>{retryButton(list.retry)}</span>
      </Alert>
    );
  }
  // an old host shows no message (AC263): the layout is for a host that has the agent list
  if (list.phase === "old" || list.phase === "off") return null;
  if (list.phase !== "ready") {
    return (
      <Alert variant="error" role="alert" className="grid gap-2 text-xs" data-testid="board-error">
        <span className="text-state-error">{w.notRead}</span>
        <span>{retryButton(list.retry)}</span>
      </Alert>
    );
  }

  const view = boardGroups({ defs: list.defs, unreadable: list.unreadable, hostRoles: list.hostRoles, teams: org.teams, departments: org.departments });
  const heldMap = heldBy(held.cards, { agents: agentIds(view), teams: org.teams, departments: org.departments, uses: org.uses });
  const ctx: Ctx = {
    stats,
    activity,
    since: (iso) => elapsed(Date.parse(iso), now),
    held: heldMap,
    giveOff: caps !== "ready" || typedOff,
    onGive: (target, from) => setGive({ target, back: from }),
  };
  const unknown = heldMap.unknown;
  const orgBad = org.usePart.phase === "forbidden" || org.usePart.phase === "error";

  return (
    <div className="grid min-w-0 gap-3" data-testid="agent-board">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label={w.windowLabel} size="sm" value={String(days)} onChange={pickDays} options={WINDOWS.map((d) => [String(d), w.window(d)] as const)} />
        <Button type="button" size="sm" variant="outline" onClick={refresh}>
          <RefreshCw data-icon="inline-start" />
          {w.refresh}
        </Button>
        <span className={sub}>
          {w.window(days)} · {activity.state === "old" ? w.figuresNote : w.figuresTotals}
        </span>
        <span className={`${sub} ml-auto`}>{w.readAt}</span>
      </div>

      {caps === "notReady" && (
        <Alert variant="warning" data-testid="board-not-ready">
          <AlertDescription>{w.notReady}</AlertDescription>
        </Alert>
      )}
      {caps === "ready" && typedOff && (
        <Alert variant="warning">
          <AlertDescription>{w.typedOff}</AlertDescription>
        </Alert>
      )}
      {list.readError && (
        <Alert variant="error" role="alert">
          <AlertDescription className="break-words text-state-error">{list.readError}</AlertDescription>
        </Alert>
      )}
      {orgBad && (
        <Alert variant="error" role="alert" className="grid gap-2 text-xs">
          <span className="break-words text-state-error">{org.usePart.error?.message ?? ""}</span>
          <span>{retryButton(() => org.retry("use"))}</span>
        </Alert>
      )}
      {stats.phase === "error" && (
        <Alert variant="error" role="alert" className="grid gap-2 text-xs" data-testid="board-figures-error">
          <span className="break-words text-state-error">{w.figuresFailed(stats.error ?? "")}</span>
          <span>{retryButton(stats.retry)}</span>
        </Alert>
      )}
      {held.phase === "error" && (
        <Alert variant="error" role="alert" className="grid gap-2 text-xs" data-testid="board-held-error">
          <span className="break-words text-state-error">{held.error?.code === "no_board" ? w.noBoard : (held.error?.message ?? "")}</span>
          <span>{retryButton(held.read)}</span>
        </Alert>
      )}
      {held.phase === "loading" && (
        <p role="status" className={sub}>
          {w.reading}
        </p>
      )}
      {held.partial.map((p) => (
        <p key={p.status} className={sub} data-testid="board-partial">
          {tr(STATUS_WORD[p.status])}: {w.partial(p.read)}
        </p>
      ))}

      {view.total === 0 && view.unreadable.length === 0 && <p className="text-sm text-muted-foreground">{w.empty}</p>}
      {view.groups
        .filter((g) => g.kind !== "none" || g.agents.length > 0)
        .map((g, i) => (
          <Group key={g.kind === "department" ? g.id : `${g.kind}-${i}`} g={g} ctx={ctx} />
        ))}

      {(unknown.open.length > 0 || unknown.waiting > 0) && (
        <Card as="section" aria-label={w.unknownTarget} size="sm" className="grid gap-2" data-testid="board-group">
          <h3 className="text-sm font-semibold">{w.unknownTarget}</h3>
          <HeldLines h={unknown} />
        </Card>
      )}

      {view.unreadable.length > 0 && (
        <Card as="section" aria-label={w.unreadable} size="sm" className="grid gap-1.5 text-xs" data-testid="board-unreadable">
          {view.unreadable.map((u) => (
            <span key={`${u.role}-${u.version}`} className="break-words text-muted-foreground">
              {w.unreadableRow(agentName(u.role, list.hostRoles), u.version)}
            </span>
          ))}
        </Card>
      )}

      {give && (
        <BoardGive
          target={give.target}
          returnTo={give.back}
          onClose={() => setGive(null)}
          onWrote={refresh}
          onRefused={() => {
            void list.reload();
            org.retry("use");
          }}
          onRun={(card) => {
            setRun({ card, back: give.back });
            setGive(null);
          }}
        />
      )}
      {run && <ViecGive card={run.card} off={caps !== "ready"} onClose={() => setRun(null)} after={() => refresh()} returnTo={run.back} />}
    </div>
  );
}
