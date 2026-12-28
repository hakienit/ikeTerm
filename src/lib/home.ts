// "Trang chủ" (V3-1, IKE-372; docs/v3-home-operations-spec.md 4.5): what the reads of the hosts, the tabs and the Việc board add up to. Pure code
// (no Tauri): src/lib/home.check.ts runs it under node. Nothing here sends a command: this file says which row may be stopped and what the question says (V3-3);
// `useHome.ts` sends the cancel.
import type { AgentActivity, AgentGoing } from "./agentDefs.ts";
import { bannerShown, words, type AutomaticState, type Tr } from "./automaticStop.ts";
import { visibleCommand } from "./checks.ts";
import { GATE_LABEL, gateLabel, rootsOf, shownTasks } from "./hostTasks.ts";
import { reasonWord, stillWaits, type PlaceRemoved, type Places } from "./places.ts";
import { heldGates, PUSH_FOOT, pushStatus } from "./pushGate.ts";
import type { Gate, Plan, Task } from "./tasks.ts";
import type { QueuedRequest } from "./useApiRequests.ts";
import type { ItemCard, ItemStatus } from "./viec.ts";
import { LOCAL_HOST, waitingFor, type Waiting, type WorkflowRun } from "./workflows.ts";
import { basename } from "./worktrees.ts";

export type AgentsTarget =
  | { layout: "hosttasks"; hostId: string; task?: string; gate?: string; plan?: string; request?: string }
  | { layout: "runs"; hostId: string; run: string }
  | { layout: "tasks"; card: ItemCard };
export type HomeOpen = { tab: string } | { monitor: true } | { agents: AgentsTarget };
export type Fence = "fenced" | "open" | "unknown";
/** One per read; "goingRuns": the running `wfrun_list`; "stages": the `wfrun_get` answers; "held": the approved gates. */
export type HomePart = "tasks" | "running" | "runs" | "goingRuns" | "stages" | "gates" | "held" | "plans" | "proposed" | "fence" | "stop" | "places";
/** `useApiRequests().reads`: per host, null when its proposals were read, else why not; no entry: not read yet. */
export type RequestReads = Record<string, string | null>;
export type HomeHost = {
  id: string;
  name: string;
  /** "off": a remote host that is not connected. */
  state: "reading" | "ok" | "failed" | "off" | "old";
  error?: string;
  missing: { part: HomePart; error: string }[];
  tasks: Task[];
  running: Task[];
  /** Each run once; a running one with its stages. */
  runs: WorkflowRun[];
  gates: Gate[];
  plans: Plan[];
  fence: Fence;
  stopped: boolean;
  /** What waits for a place there (V3-4); null before it was read, and on a host with no limit of runs. */
  places: Places | null;
  /** This machine's host says what each agent runs (`host_status.agentActivity`); never a remote one. */
  agentActivity: boolean;
};
export type HomeTab = { id: string; title: string; repo: string | null; wait: string | null; busy: boolean; since?: number };
export type HostStop = { kind: "task" | "run" | "plan" | "request"; hostId: string; id: string };
/** What a running row's stop button ends: the turn of a terminal tab, or one Task, run or Plan of one host. */
export type HomeStop = { kind: "tab"; tab: string } | HostStop;
export type HomeRow = {
  /** The test id without "home-row-". */
  key: string;
  title: string;
  note?: string;
  host?: string;
  fence?: Fence;
  at?: string;
  outcome?: "ok" | "failed" | "dropped" | "waiting";
  /** A work row only (running, or a workflow run that waits): the folder its Task works in, the Việc it is the newest Lượt giao of, the agents going in it. */
  folder?: { name: string; path: string };
  viec?: string;
  agents?: string[];
  /** A running row only, of a host that answered. */
  stop?: HomeStop;
  open: HomeOpen;
};
export type HomeSection = { rows: HomeRow[]; state: "reading" | "partial" | "ready"; notes: string[] };

/** Who asked for a proposal, as the queue and Home say it: the bot, a phone, a host's monitor, an agent, or an API token. */
export function askedBy(tr: Tr, r: { tokenId: string; tokenName: string }): string {
  const name = r.tokenName;
  if (r.tokenId === "phone-bot") return tr("Bot điện thoại");
  if (r.tokenId.startsWith("phone-web:")) return tr("điện thoại {name}", { name });
  if (r.tokenId.startsWith("monitor:")) return tr("monitor {name}", { name });
  if (r.tokenId.startsWith("agent:")) return tr("agent của task {name}", { name });
  return name;
}

export const newHost = (id: string, name: string): HomeHost => ({
  id,
  name,
  state: "reading",
  missing: [],
  tasks: [],
  running: [],
  runs: [],
  gates: [],
  plans: [],
  fence: "unknown",
  stopped: false,
  places: null,
  agentActivity: false,
});

/** A host with no proposal queue refuses every read (`queued` in pty_host.rs): it has nothing to say, which is no failure. */
const noQueue = (error: string) => /chưa có hàng chờ đề xuất|no proposal queue/.test(error);

/** Why the proposals of a host were not read; undefined when they were, when it has none to give, or when it has not answered. */
const requestError = (reads: RequestReads, id: string) => {
  const error = reads[id];
  return error && !noQueue(error) ? error : undefined;
};

/** `null`: a host before the fence, which fences nothing. */
export const fenceOf = (s: { off: boolean; missing?: string | null } | null): Fence => (!s || s.off || s.missing ? "open" : "fenced");

type Parts = Record<HomePart, PromiseSettledResult<unknown>>;

/** The runs of the three answers, each once: an answer that says the run ended wins, else the one with stages. */
function mergeRuns(prev: WorkflowRun[], p: Parts): WorkflowRun[] {
  const list = (part: HomePart, old: WorkflowRun[]) => {
    const r = p[part];
    return r.status === "fulfilled" ? (r.value as WorkflowRun[]) : old;
  };
  const by = new Map<string, WorkflowRun>();
  for (const run of [
    ...list(
      "runs",
      prev.filter((r) => r.state !== "running"),
    ),
    ...list(
      "goingRuns",
      prev.filter((r) => r.state === "running"),
    ),
    ...list("stages", []),
  ]) {
    const held = by.get(run.id);
    if (!held || (held.state === "running" && (run.state !== "running" || (run.stages.length > 0 && !held.stages.length)))) by.set(run.id, run);
  }
  return [...by.values()].map((run) => {
    if (p.stages.status === "fulfilled" || run.state !== "running" || run.stages.length) return run;
    return { ...run, stages: prev.find((r) => r.id === run.id)?.stages ?? [] };
  });
}

/** One read of a host. Rejected "tasks": "failed", every row kept. Rejected "fence": "unknown", not in `missing`. Another rejected part keeps its old value and is in `missing`. */
export function applyRead(prev: HomeHost, parts: Parts): HomeHost {
  // a fence that was not read now is not the one read before
  const fence: Fence = parts.fence.status === "fulfilled" ? fenceOf(parts.fence.value as Parameters<typeof fenceOf>[0]) : "unknown";
  if (parts.tasks.status === "rejected") return { ...prev, state: "failed", error: String(parts.tasks.reason), missing: [], fence };
  const value = <T>(part: HomePart, old: T): T => {
    const r = parts[part];
    return r.status === "fulfilled" ? (r.value as T) : old;
  };
  const gates = (part: HomePart, state: Gate["state"]) =>
    value(
      part,
      prev.gates.filter((g) => g.state === state),
    );
  return {
    ...prev,
    state: "ok",
    error: undefined,
    missing: (Object.keys(parts) as HomePart[]).flatMap((part) => {
      const r = parts[part];
      return part !== "fence" && r.status === "rejected" ? [{ part, error: String(r.reason) }] : [];
    }),
    tasks: value("tasks", prev.tasks),
    running: value("running", prev.running),
    runs: mergeRuns(prev.runs, parts),
    gates: heldGates(gates("gates", "pending"), gates("held", "approved")),
    // the list is cut at the newest 500, so the proposed ones are asked on their own; what the whole list says of a Plan is the later word
    plans: [
      ...new Map(
        [
          ...value(
            "proposed",
            prev.plans.filter((p) => p.state === "proposed"),
          ).filter((p) => p.state === "proposed"),
          ...value("plans", prev.plans),
        ].map((p) => [p.id, p]),
      ).values(),
    ],
    fence,
    places: value("places", prev.places),
    stopped: parts.stop.status === "fulfilled" ? bannerShown(parts.stop.value as AutomaticState | null) : prev.stopped,
  };
}

/** The two Task reads are not one moment: each Task once, the newest `updatedAt` winning. */
function allTasks(h: HomeHost): Task[] {
  const by = new Map<string, Task>();
  for (const t of [...h.tasks, ...h.running]) {
    const held = by.get(t.id);
    if (!held || held.updatedAt < t.updatedAt) by.set(t.id, t);
  }
  return [...by.values()];
}

/** The Tasks of this host with a request that still waits (AC153). */
export function waitingTasks(h: HomeHost): Set<string> {
  const byId = new Map(allTasks(h).map((t) => [t.id, t]));
  return new Set((h.places?.waiting ?? []).flatMap((w) => (w.request && stillWaits(w, byId.get(w.task)) ? [w.task] : [])));
}

const DAY_MS = 24 * 60 * 60_000;
const DONE_MAX = 20;
const TASKS_ASKED = 200;
const GATES_ASKED = 100;

/** Oldest first; a row with no time goes last. */
const oldest = (a: HomeRow, b: HomeRow) => (a.at ?? "~").localeCompare(b.at ?? "~");

export const STOP_WORD: Record<HomeStop["kind"], string> = {
  tab: "Dừng agent",
  task: "Hủy Task",
  run: "Hủy lần chạy",
  plan: "Hủy Plan",
  request: "Hủy lệnh chờ",
};
const STOP_COST: Record<HostStop["kind"], string> = {
  task: "Task sẽ bị hủy và không chạy lại được.",
  run: "Lần chạy sẽ kết thúc và các bước đang chạy được yêu cầu dừng.",
  plan: "Các bước chưa chạy sẽ không chạy; các bước đang chạy bị hủy.",
  request: "Lệnh chạy đang chờ sẽ bị bỏ. Task giữ nguyên.",
};

/** Text from a host or a title as one line: white space, control and format characters become one space, then at most `max` characters. */
export function oneLine(text: string, max = 120): string {
  const chars = [...text.replace(/[\s\p{C}]+/gu, " ")];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : chars.join("");
}

/** The question before a cancel. */
export function stopAsk(tr: Tr, row: Pick<HomeRow, "title" | "host">, kind: HostStop["kind"]): { title: string; message: string; ok: string } {
  const word = tr(STOP_WORD[kind]);
  const what = tr("“{title}” trên {host}.", { title: oneLine(row.title), host: oneLine(row.host ?? "") });
  return { title: word, ok: word, message: `${what}\n${tr(STOP_COST[kind])}` };
}

export function homeLists(
  tr: Tr,
  i: {
    hosts: HomeHost[];
    tabs: HomeTab[];
    monitor: number;
    requests: QueuedRequest[];
    reads: RequestReads;
    /** The Việc of this machine as the board read them. */
    cards: ItemCard[];
    /** What runs now on this machine; [] when not read. */
    agents: AgentActivity[];
    /** A Role's name; undefined while it is not known yet. */
    roleName: (role: string) => string | undefined;
    /** The sidebar's repo a folder of this machine belongs to. */
    repoOf: (cwd: string) => string | null;
  },
  now: number,
): { need: HomeSection; running: HomeSection; done: HomeSection } {
  const stopped: HomeRow[] = [];
  const waits: HomeRow[] = [];
  const running: HomeRow[] = [];
  const done: HomeRow[] = [];
  /** The starts that wait, after every running row; and how full each host with a wait is. */
  const queued: HomeRow[] = [];
  const full: string[] = [];
  const hosts = i.hosts.filter((h) => h.state !== "off");

  for (const h of hosts) {
    const on = (layout: { task?: string; gate?: string; plan?: string }): HomeOpen => ({ agents: { layout: "hosttasks", hostId: h.id, ...layout } });
    const onRun = (run: string): HomeOpen => ({ agents: { layout: "runs", hostId: h.id, run } });
    // the rows of a host that did not answer are old ones: nothing is stopped from them
    const stops = (kind: HostStop["kind"], id: string): Pick<HomeRow, "stop"> => (h.state === "ok" ? { stop: { kind, hostId: h.id, id } } : {});
    const tasks = allTasks(h);
    const titles = new Map(tasks.map((t) => [t.id, t.title]));
    const titleOf = (id: string) => titles.get(id) ?? id;
    const byId = new Map(tasks.map((t) => [t.id, t]));
    // an id belongs to one host: the Việc, the agents and the sidebar's repos are this machine's only
    const local = h.id === LOCAL_HOST;
    /** What a work row says of its work: `root` is the Task itself, or the root Task of a run or a Plan; `mine` picks the agents' lần chạy that are this row's. */
    const work = (root: string, mine: (g: AgentGoing) => boolean): Pick<HomeRow, "folder" | "viec" | "agents"> => {
      const task = byId.get(root);
      const path = task && (task.repo || (local ? i.repoOf(task.cwd) : null) || task.cwd);
      const viec = local ? i.cards.find((c) => c.newest?.task === root)?.item.key : undefined;
      const names = local ? [...new Set(i.agents.filter((a) => a.going.some(mine)).flatMap((a) => i.roleName(a.role) ?? []))] : [];
      return {
        ...(path ? { folder: { name: basename(path), path } } : {}),
        ...(viec ? { viec } : {}),
        ...(names.length ? { agents: names } : {}),
      };
    };
    // a wait that the Task's own state says is over is no wait, whatever the list still holds
    const held = (h.places?.waiting ?? []).filter((w) => stillWaits(w, byId.get(w.task)));
    const waiting = waitingTasks(h);
    const nextWaits = (mine: (w: (typeof held)[number]) => boolean) => (held.some(mine) ? ` · ${tr("bước tiếp chờ chỗ chạy")}` : "");
    if (held.length) {
      const { going, limit } = h.places!;
      full.push(
        limit === undefined
          ? tr("{host}: đang chạy {going} lần chạy không giao diện", { host: h.name, going })
          : tr("{host}: đang chạy {going}/{limit} lần chạy không giao diện", { host: h.name, going, limit }),
      );
    }
    if (h.stopped) stopped.push({ key: `stop-${h.id}`, title: words(tr).title, host: h.name, open: on({}) });

    for (const run of h.runs) {
      const why = waitingFor(run, h.gates);
      const row = { key: `run-${h.id}-${run.id}`, title: run.name, host: h.name, open: onRun(run.id) };
      const ofRun = () => work(run.taskId, (g) => g.run === run.id);
      if (why.length) {
        const gateOf = (w: Waiting) => (w.kind === "stage_done" ? undefined : h.gates.find((g) => g.id === w.gate));
        const note = why.map((w) => {
          if (w.kind === "stage_done") return tr("Bước tay: {stage}", { stage: run.stages.find((s) => s.id === w.stage)?.name ?? w.stage });
          if (w.kind === "push") return tr(PUSH_FOOT[pushStatus(gateOf(w)!)!]);
          return w.label ? `${tr(GATE_LABEL.stage)}: ${w.label}` : tr(GATE_LABEL.stage);
        });
        const at =
          why
            .flatMap((w) => gateOf(w)?.createdAt ?? [])
            .sort()
            .at(0) ?? run.createdAt;
        waits.push({ ...row, ...ofRun(), note: note.join(" · "), fence: h.fence, at });
      } else if (run.state === "running") {
        running.push({ ...row, ...ofRun(), ...stops("run", run.id), note: tr("Quy trình") + nextWaits((w) => w.run === run.id), at: run.createdAt });
      } else if (run.state !== "cancelled") {
        const names = run.state === "failed" ? (run.failedChecks ?? []).map(visibleCommand).join(", ") : "";
        const note = names ? `${tr("Quy trình")} · ${tr("Kiểm tra chưa đạt: {names}", { names })}` : tr("Quy trình");
        done.push({ ...row, note, at: run.endedAt ?? run.createdAt, outcome: run.state === "done" ? "ok" : "failed" });
      }
    }

    for (const g of h.gates) {
      if (g.kind === "stage" || g.state !== "pending") continue;
      const row = { key: `gate-${h.id}-${g.id}`, title: titleOf(g.taskId), note: tr(gateLabel(g.kind)) };
      waits.push({ ...row, host: h.name, fence: h.fence, at: g.createdAt, open: on({ gate: g.id }) });
    }

    for (const p of h.plans) {
      const row = { key: `plan-${h.id}-${p.id}`, title: titleOf(p.taskId), host: h.name, open: on({ task: p.taskId, plan: p.id }) };
      if (p.state === "proposed") waits.push({ ...row, note: tr("Có Plan chờ bạn duyệt"), fence: h.fence, at: p.createdAt });
      else if (p.state === "approved" || p.state === "running") {
        const steps = new Set(tasks.filter((t) => t.plan?.plan === p.id).map((t) => t.id));
        running.push({
          ...row,
          ...work(p.taskId, (g) => steps.has(g.task)),
          ...stops("plan", p.id),
          note: `Plan${nextWaits((w) => w.plan === p.id)}`,
          at: p.decidedAt ?? p.createdAt,
        });
      } else if (p.state === "done" || p.state === "failed") {
        // a Plan has no end time: its steps say when it last moved
        const steps = tasks.filter((t) => t.plan?.plan === p.id).map((t) => t.updatedAt);
        const at = steps.sort().at(-1) ?? p.decidedAt ?? p.createdAt;
        done.push({ ...row, note: "Plan", at, outcome: p.state === "done" ? "ok" : "failed" });
      }
    }

    // a step, and the root Task of a workflow run, belong to the run or the Plan: never a row of their own
    const own = shownTasks(tasks, rootsOf(h.runs));
    const planRoots = new Set(h.plans.map((p) => p.taskId));
    const gated = new Set(h.gates.filter((g) => g.state === "pending").map((g) => g.taskId));
    for (const t of own) {
      const row = { key: `task-${h.id}-${t.id}`, title: t.title, host: h.name, open: on({ task: t.id }) };
      if (t.observed === "running") running.push({ ...row, ...work(t.id, (g) => g.task === t.id), ...stops("task", t.id), note: "Task", at: t.updatedAt });
      else if ((t.observed === "succeeded" || t.observed === "failed") && !planRoots.has(t.id) && !gated.has(t.id) && !waiting.has(t.id))
        done.push({ ...row, note: "Task", at: t.updatedAt, outcome: t.observed === "succeeded" ? "ok" : "failed" });
    }

    for (const w of held) {
      if (!w.request) continue;
      queued.push({
        key: `wait-${h.id}-${w.request}`,
        title: titleOf(w.task),
        host: h.name,
        fence: h.fence,
        ...work(w.task, () => false),
        ...stops("request", w.request),
        outcome: "waiting",
        at: w.askedAt,
        open: on({ task: w.task }),
      });
    }
    // the newest removal of each Task (the host sends the newest first), then those the owner need not hear of: cancelled, waiting again, running or changed since
    const last = new Map<string, PlaceRemoved>();
    for (const r of h.places?.removed ?? []) if (!last.has(r.task)) last.set(r.task, r);
    const dropped = [...last.values()].filter(
      (r) => r.reason !== "cancelled" && !held.some((w) => w.task === r.task) && stillWaits({ task: r.task, askedAt: r.removedAt }, byId.get(r.task)),
    );
    for (const r of dropped.filter((x) => x.reason !== "stopped")) {
      const open = on(r.reason === "gone" ? {} : { task: r.task });
      done.push({
        key: `removed-${h.id}-${r.request}`,
        title: titleOf(r.task),
        host: h.name,
        note: reasonWord(tr, r.reason),
        at: r.removedAt,
        outcome: "dropped",
        open,
      });
    }
    // one row for all of them: a stop must not push the finished work out of the list
    const byStop = dropped
      .filter((r) => r.reason === "stopped")
      .map((r) => r.removedAt)
      .sort();
    if (byStop.length)
      done.push({
        key: `removed-${h.id}-stopped`,
        title: tr("{n} lệnh chờ bị bỏ vì đã dừng mọi việc tự động", { n: byStop.length }),
        host: h.name,
        at: byStop.at(-1),
        outcome: "dropped",
        open: on({}),
      });
  }

  for (const r of i.requests) {
    const h = i.hosts.find((x) => x.id === r.hostId);
    if (h?.state === "off") continue;
    const b = r.body;
    waits.push({
      key: `request-${r.hostId}-${r.id}`,
      title: (r.kind === "run" ? b.task : r.kind === "note" ? b.text : b.title) ?? r.id,
      note: tr("từ {name}", { name: askedBy(tr, r) }),
      host: h?.name ?? (r.hostId === LOCAL_HOST ? tr("Máy này") : r.hostName),
      // no fence word until the host has answered: a proposal is known before its host is read
      fence: h && h.state !== "reading" ? h.fence : undefined,
      at: r.createdAt,
      open: { agents: { layout: "hosttasks", hostId: r.hostId, request: r.id } },
    });
  }

  const tabRow = (t: HomeTab): HomeRow => ({
    key: `tab-${t.id}`,
    title: t.title,
    note: [t.repo, t.wait].filter(Boolean).join(" · ") || undefined,
    at: t.since ? new Date(t.since).toISOString() : undefined,
    open: { tab: t.id },
  });
  const tabWaits = i.tabs
    .filter((t) => t.wait !== null)
    .map(tabRow)
    .sort(oldest);
  const monitor: HomeRow[] =
    i.monitor > 0 ? [{ key: "monitor", title: tr("Monitor: {count} việc cần xem", { count: i.monitor }), open: { monitor: true } }] : [];

  const state = hosts.some((h) => h.state === "reading") ? "reading" : hosts.some((h) => h.state === "failed" || h.missing.length > 0) ? "partial" : "ready";
  const section = (rows: HomeRow[], notes: string[] = []): HomeSection => ({ rows, state, notes });
  // "Cần bạn" holds the proposals too, which are read apart from the hosts
  const unread = hosts.some((h) => i.reads[h.id] === undefined && h.state !== "failed");
  const needState = state === "reading" || unread ? "reading" : hosts.some((h) => requestError(i.reads, h.id)) ? "partial" : state;
  return {
    need: {
      ...section(
        [...stopped, ...tabWaits, ...waits.sort(oldest), ...monitor],
        hosts.some((h) => h.gates.filter((g) => g.state === "pending").length >= GATES_ASKED) ? [tr("Chỉ xét 100 mục chờ duyệt mới nhất")] : [],
      ),
      state: needState,
    },
    running: section(
      [
        ...i.tabs.filter((t) => t.busy && t.wait === null).map((t): HomeRow => ({ ...tabRow(t), stop: { kind: "tab", tab: t.id } })),
        ...running,
        ...queued.sort(oldest),
      ],
      full,
    ),
    done: section(
      done
        .filter((r) => now - Date.parse(r.at!) <= DAY_MS)
        .sort((a, b) => Date.parse(b.at!) - Date.parse(a.at!))
        .slice(0, DONE_MAX),
      hosts.some((h) => h.tasks.length >= TASKS_ASKED) ? [tr("Chỉ xét 200 Task mới nhất")] : [],
    ),
  };
}

/** The Việc of this machine that are stuck: blocked, or their newest Lượt giao failed. `current`: the cards are of the view asked for now. */
export function stuckRows(
  tr: Tr,
  b: {
    cards: ItemCard[];
    loaded: boolean;
    current: boolean;
    error: unknown;
    more: Partial<Record<ItemStatus, boolean>>;
    /** The Tasks of this machine that wait for a place (`waitingTasks`): their last failure is not the latest word. */
    waiting: ReadonlySet<string>;
  },
): HomeSection {
  const open = (s: ItemStatus) => s !== "done" && s !== "cancelled";
  const failed = (c: ItemCard) => c.newest?.state === "failed" && !b.waiting.has(c.newest.task);
  const rows = b.cards
    .filter((c) => open(c.item.status) && (c.item.blocked || failed(c)))
    .sort((a, z) => z.item.updatedAt.localeCompare(a.item.updatedAt))
    .map((c): HomeRow => {
      const why = [c.item.blocked ? [tr("Bị chặn"), c.item.blockedReason].filter(Boolean).join(": ") : null, failed(c) ? tr("Lượt giao mới nhất hỏng") : null];
      return {
        key: `viec-${c.item.id}`,
        title: c.item.title,
        note: [c.item.key, ...why].filter(Boolean).join(" · "),
        outcome: failed(c) ? "failed" : undefined,
        open: { agents: { layout: "tasks", card: c } },
      };
    });
  return {
    rows,
    state: b.error ? "partial" : b.loaded && b.current ? "ready" : "reading",
    notes: (Object.keys(b.more) as ItemStatus[]).some((s) => open(s) && b.more[s]) ? [tr("Chỉ xét 600 Việc đổi gần nhất của mỗi trạng thái")] : [],
  };
}

/** What a part that was not read is called. */
const PART_WORD: Partial<Record<HomePart | "requests" | "agents", string>> = {
  running: "Task đang chạy",
  runs: "quy trình",
  goingRuns: "quy trình",
  stages: "giai đoạn của quy trình",
  gates: "mục chờ duyệt",
  held: "mục chờ duyệt",
  plans: "Plan",
  proposed: "Plan",
  requests: "đề xuất",
  agents: "agent",
  places: "lệnh chờ",
  stop: "công tắc dừng",
};

/** One line for each host that is not read whole, above the sections. */
export function hostLines(tr: Tr, hosts: HomeHost[], reads: RequestReads, agentsError?: string): { id: string; text: string; error?: string }[] {
  const once = (list: string[]) => [...new Set(list)];
  return hosts.flatMap((h) => {
    const { id, name } = h;
    if (h.state === "off") return [{ id, text: tr("{name}: chưa nối", { name }) }];
    if (h.state === "failed") return [{ id, text: tr("{name}: không đọc được", { name }), error: h.error }];
    const unread = requestError(reads, id);
    const missing: { part: HomePart | "requests" | "agents"; error: string }[] = [
      ...h.missing,
      ...(unread ? [{ part: "requests" as const, error: unread }] : []),
      // said on the line only: no row is lost, so it is not in `missing` and no section turns partial
      ...(id === LOCAL_HOST && agentsError ? [{ part: "agents" as const, error: agentsError }] : []),
    ];
    if (h.state === "old" && !unread) return [{ id, text: tr("Host này cũ: chỉ thấy phiên terminal") }];
    if (!missing.length) return [];
    const parts = once(missing.map((m) => tr(PART_WORD[m.part] ?? m.part))).join(", ");
    return [{ id, text: tr("{name}: đọc thiếu {parts}", { name, parts }), error: once(missing.map((m) => m.error)).join(" · ") }];
  });
}
