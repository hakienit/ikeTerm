import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { PickSelect } from "@/components/PickSelect";
import { decidedText } from "@/components/HostTasksView";
import { eventDevices, lineWords, NO_PHONES, phoneWords, type Phones } from "@/lib/phoneDecider";
import { usePhones } from "@/lib/usePhones";
import { useTaskTitles } from "@/lib/useTaskTitles";
import { taskName, untitledTask } from "@/lib/eventTask";
import { toolReadLine } from "@/lib/bot";
import { tr } from "@/lib/i18n";
import { placeLine } from "@/lib/places";
import { HOSTS_CHANGED, type RemoteHost } from "@/lib/remoteHosts";
import { LOCAL_HOST } from "@/lib/workflows";

/** One line of the host's event log (docs/p0-host-spec.md section 8), with the local `day` of its file. */
export type LogEvent = { seq: number; ts: string; day: string; session?: string | null; type: string; data: Record<string, any> };
export type DayCost = { day: string; costUsd: number; runs: number };
/** `head`: the newest `seq` of the log when the page was read, kept by the filter or not. */
type Page = { events: LogEvent[]; days: DayCost[]; head: number };

const PAGE = 100;
/** The groups of the filter: the starts of the event types each keeps. */
const KINDS = {
  all: [],
  tasks: ["task.", "execution.", "review.", "place."],
  flows: ["wfrun.", "plan."],
  gates: ["gate."],
  sessions: ["session.", "agent.", "client.", "state."],
  monitors: ["monitor."],
  host: ["host.", "api.", "phone.", "ext.", "framework.", "webhook."],
  // what changes who may start work or reach the host (IKE-224): the fence, Desktops, the phone, webhooks refused, rules and tokens
  safety: [
    "sandbox.",
    "desktop.",
    "webhook.refused",
    "phone.pair",
    "phone.unpaired",
    "phone.enabled",
    "phone.profile_set",
    "phone.expired",
    "phone.web_enabled",
    "phone.web_set",
    "phone.web_code",
    "phone.device_",
    "phone.pin_",
    "api.token_",
    "monitor.rule_approved",
    "monitor.rule_void",
    "monitor.secret_set",
    "monitor.webhook_secret",
  ],
} as const;
type Kind = keyof typeof KINDS;

export const usd = (n: number) => `$${n < 0.01 && n > 0 ? n.toFixed(4) : n.toFixed(2)}`;

const NAMES = ["title", "run", "plan", "task", "monitor", "branch"];
const STATES = ["status", "state", "at", "stepState", "observed", "outcome", "reason"];

/** What a line says in a few words: what it is about (a title, else an id), its state, what a run cost; else its plain fields. */
export function summary(e: LogEvent, phones: Phones = NO_PHONES, titles: ReadonlyMap<string, string | null> = new Map()): string {
  const d = e.data ?? {};
  // a wait for a place reads in words: its ids of requests and Desktops are not for the eye
  // a line that names its Task by the id alone reads with the Task's name
  const task = untitledTask(e);
  const named = task && taskName(task, titles);
  if (e.type === "agent.tool_read") return toolReadLine(tr, d);
  const place = placeLine(tr, e.type, d, named);
  if (place !== null) return place;
  const x = d.execution ?? {};
  const g = d.gate ?? {};
  const name = named ?? NAMES.map((k) => d[k]).find((v) => typeof v === "string") ?? e.session?.slice(0, 8) ?? "";
  const step = typeof d.step === "string" ? [d.stage, d.step].filter(Boolean).join("/") : null;
  const states = [x.outcome ?? x.observed, g.kind && `${g.kind} ${g.state ?? ""}`.trim(), ...STATES.map((k) => d[k]), step].filter(
    (v) => typeof v === "string" && v,
  );
  const parts = [name, ...new Set(states)];
  // who decided the work (IKE-223): on `task.created` and `execution.started`
  if (typeof d.decidedBy === "string") parts.push(decidedText(d.decidedBy, typeof d.origin === "string" ? d.origin : null, phones));
  // the phone of a line of the phone page: before the plain fields, so the four shown never cut it
  const phone = lineWords(tr, e, phones);
  if (phone) parts.push(phone);
  if (e.type === "execution.exited" && typeof x.costUsd === "number") parts.push(tr("{cost} · {turns} lượt", { cost: usd(x.costUsd), turns: x.turns ?? 0 }));
  if (states.length === 0) {
    // a kind with no state: its plain fields, as the host wrote them (a pid, an exit code, a count)
    // who decided is said above; a phone in any other field is said in the same words, never by its id
    const plain = Object.entries(d).filter(
      ([k, v]) => !NAMES.includes(k) && k !== "decidedBy" && !(phone && (k === "device" || k === "name")) && v !== null && typeof v !== "object",
    );
    const said = (v: unknown) => (typeof v === "string" && v.startsWith("phone:") ? phoneWords(tr, v.slice(6), phones) : v);
    parts.push(...plain.slice(0, 4).map(([k, v]) => `${k} ${said(v)}`));
  }
  return parts.filter(Boolean).join(" · ");
}

/** Newest first; a page joins without doubles. */
export const merge = (a: LogEvent[], b: LogEvent[]) => {
  const seen = new Set(a.map((e) => e.seq));
  return [...a, ...b.filter((e) => !seen.has(e.seq))].sort((x, y) => y.seq - x.seq);
};

/**
 * Agents › Dòng thời gian (IKE-197): the event log of one host, newest first, a page at a time, filtered on the host, kept up while it
 * is open. Each day says what its ended runs cost. A host before `events.page` has none.
 */
export function HostTimelineView({ epoch }: { epoch: number }) {
  const [hosts, setHosts] = useState<RemoteHost[]>([]);
  const [hostId, setHostId] = useState(LOCAL_HOST);
  const [kind, setKind] = useState<Kind>("all");
  const [search, setSearch] = useState("");
  const [events, setEvents] = useState<LogEvent[] | null>(null);
  const [days, setDays] = useState<Record<string, DayCost>>({});
  const [more, setMore] = useState(true);
  const [old, setOld] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const phones = usePhones(hostId, (events ?? []).flatMap(eventDevices));
  const titles = useTaskTitles(hostId, (events ?? []).map(untitledTask));
  // what the newest call was for: an answer to an older one is dropped
  const want = useRef("");
  const newest = useRef(0);

  useEffect(() => {
    const read = () => void invoke<RemoteHost[]>("remote_hosts").then(setHosts, () => setHosts([]));
    read();
    window.addEventListener(HOSTS_CHANGED, read);
    return () => window.removeEventListener(HOSTS_CHANGED, read);
  }, []);

  const ask = useCallback(
    async (page: { after?: number; before?: number }): Promise<Page | null> => {
      const args = { page: { ...page, limit: PAGE, kinds: KINDS[kind], search: search.trim() } };
      return invoke<Page | null>("events_page", hostId === LOCAL_HOST ? args : { ...args, hostId });
    },
    [hostId, kind, search],
  );

  const take = (p: Page) => setDays((d) => ({ ...d, ...Object.fromEntries(p.days.map((c) => [c.day, c])) }));

  // the first page, again when the host, the filter or the search changes
  useEffect(() => {
    const key = `${hostId}|${kind}|${search}|${epoch}`;
    want.current = key;
    newest.current = 0;
    setEvents(null);
    setError(null);
    setOld(false);
    // a remote host is connected once, as it is picked: connecting again would drop a connection that is retrying
    const connect = hostId === LOCAL_HOST ? Promise.resolve() : invoke("host_connect", { hostId });
    const t = setTimeout(
      () =>
        void connect
          .then(() => ask({}))
          .then(
            (p) => {
              if (want.current !== key) return;
              if (!p) return setOld(true);
              take(p);
              newest.current = p.head;
              setEvents(merge([], p.events));
              setMore(p.events.length === PAGE);
            },
            (e) => want.current === key && (setEvents([]), setError(String(e))),
          ),
      search ? 300 : 0,
    );
    return () => clearTimeout(t);
  }, [ask, hostId, kind, search, epoch]);

  const loaded = events !== null;
  // what came since: on a push of the host in view, and every few seconds for what the host only logs (sessions, the host itself)
  useEffect(() => {
    let busy = false;
    const key = want.current;
    const since = async () => {
      if (busy || !loaded || old) return;
      busy = true;
      try {
        for (;;) {
          const p = await ask({ after: newest.current });
          if (!p || want.current !== key) return;
          take(p);
          if (p.events.length) setEvents((list) => merge(list ?? [], p.events));
          // a full page leaves more to read from its last event; else all is read up to the head
          if (p.events.length === PAGE) newest.current = p.events.at(-1)!.seq;
          else return void (newest.current = Math.max(newest.current, p.head));
        }
      } catch {
        // the next tick tries again
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(() => void since(), 5000);
    const pushed = listen<{ hostId?: string }>("task-event", (e) => {
      if ((e.payload.hostId ?? LOCAL_HOST) === hostId) void since();
    });
    return () => {
      clearInterval(timer);
      void pushed.then((un) => un());
    };
  }, [ask, hostId, loaded, old]);

  async function older() {
    const key = want.current;
    const last = events?.at(-1)?.seq;
    if (last === undefined) return;
    try {
      const p = await ask({ before: last });
      if (!p || want.current !== key) return;
      take(p);
      setEvents((list) => merge(list ?? [], p.events));
      setMore(p.events.length === PAGE);
    } catch (e) {
      setError(String(e));
    }
  }

  const name = (id: string) => (id === LOCAL_HOST ? tr("Máy này") : (hosts.find((h) => h.id === id)?.name ?? id));
  let day = "";
  return (
    <div className="grid gap-3" data-testid="host-timeline">
      <div className="flex flex-wrap items-center gap-2">
        {hosts.length > 0 && (
          <PickSelect value={hostId} onChange={setHostId} label={tr("Host")} options={[LOCAL_HOST, ...hosts.map((h) => h.id)].map((id) => [id, name(id)])} />
        )}
        <Segmented
          label={tr("Loại sự kiện")}
          size="sm"
          value={kind}
          onChange={setKind}
          options={[
            ["all", tr("Tất cả")],
            ["tasks", tr("Task và lần chạy")],
            ["flows", tr("Quy trình và Plan")],
            ["gates", tr("Cổng duyệt")],
            ["sessions", tr("Terminal")],
            ["monitors", tr("Monitor")],
            ["host", tr("Host và tích hợp")],
            ["safety", tr("An toàn")],
          ]}
        />
        <Input
          className="h-8 w-56"
          aria-label={tr("Tìm theo id hoặc chữ đã ghi")}
          placeholder={tr("Tìm theo id hoặc chữ đã ghi")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {error && <Alert variant="destructive">{error}</Alert>}
      {old ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{tr("Host này chưa có dòng thời gian")}</EmptyTitle>
            <EmptyDescription>{tr("Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : events?.length === 0 && !error ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{tr("Không có sự kiện nào khớp")}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <ol className="grid gap-1 text-sm">
          {events?.map((e) => {
            const head = e.day !== day;
            day = e.day;
            const cost = days[e.day];
            return (
              <li key={e.seq} className="contents">
                {head && (
                  <div className="mt-2 flex items-baseline gap-3 border-b pb-1 text-xs text-muted-foreground" data-testid="timeline-day">
                    <span className="font-medium text-foreground">{e.day}</span>
                    {cost && cost.runs > 0 && <span>{tr("{cost} cho {runs} lần chạy", { cost: usd(cost.costUsd), runs: cost.runs })}</span>}
                  </div>
                )}
                <div className="flex min-w-0 items-center gap-3" data-testid="timeline-event">
                  <span className="w-16 shrink-0 font-mono text-xs text-muted-foreground tabular-nums">{new Date(e.ts).toLocaleTimeString()}</span>
                  <Badge variant={e.type.endsWith("failed") || e.type.endsWith("lost") ? "error" : "outline"} className="shrink-0 font-mono">
                    {e.type}
                  </Badge>
                  <span className="min-w-0 truncate">{summary(e, phones, titles)}</span>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {!old && events && events.length > 0 && more && (
        <Button size="sm" variant="outline" className="justify-self-center" onClick={() => void older()}>
          {tr("Tải cũ hơn")}
        </Button>
      )}
    </div>
  );
}
