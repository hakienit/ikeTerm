/**
 * Where the canvas of a run puts everything (docs/v5-run-canvas-spec.md, V5-5). The host makes the graph from the run's
 * snapshot (11.3, AC27); this only places it: stage under stage in the order of the stage list, inside a stage rank under rank.
 * No graph, however wrong, makes it throw or loop, and every node is placed once.
 */

import type { RunCondition } from "./condition.ts";
import type { Tr } from "./automaticStop.ts";
import { duration } from "./checks.ts";
import type { RetryWait } from "./retry.ts";

// The page's mirror of 14.2 (`host_proto/run_nodes.rs`). A node's task texts are not in the answer: `wfrun.node_text` reads one node's.
export type NodeKind = "agent" | "fork" | "join" | "loop" | "wait" | "check" | "approval" | "push";
export type NodeState = "pending" | "running" | "waiting" | "succeeded" | "failed" | "skipped" | "cancelled" | "defects_left" | "retry";
export type NodeWhy = "before" | "rejected" | "gate_before" | "restarted" | "result_gate" | "not_pushed" | "nothing_to_push" | "push_failed" | "condition";
export type TryOutcome = "running" | "succeeded" | "failed" | "cancelled" | "limit_reached" | "lost";
export type NodeTry = {
  execution: string;
  round: number;
  attempt: number;
  outcome: TryOutcome;
  startedAt: string;
  endedAt?: string;
  ms?: number;
  costUsd?: number;
  turns?: number;
};
export type RunNode = {
  id: string;
  kind: NodeKind;
  stage: string;
  role?: string;
  label?: string;
  max?: number;
  /** While the state is `retry` (17.8). */
  retry?: RetryWait;
  checks?: string[];
  steps?: { id: string; role: string }[];
  state: NodeState;
  why?: NodeWhy;
  round?: number;
  attempts: number;
  tries?: NodeTry[];
  gate?: { id: string; askedAt: string; decidedAt?: string; by?: string };
};
export type GraphEdge = { from: string; to: string };
export type RunNodes = {
  run: string;
  roles: Record<string, string>;
  nodes: RunNode[];
  edges: GraphEdge[];
  cut?: true;
  /** One for each stage of the run that has a condition. */
  conditions?: RunCondition[];
};
export type NodeText = { text: string; left?: number; tail?: string };
export type RunNodeText = {
  state: "ok" | "secrets_unread";
  execution?: string;
  round?: number;
  attempt?: number;
  input?: NodeText;
  output?: NodeText;
  failure?: NodeText;
  note?: NodeText;
};

export type Box = { x: number; y: number; w: number; h: number };
export type RunLayout = {
  w: number;
  h: number;
  /** In the order Tab follows: stage, rank, column. */
  nodes: (Box & { id: string })[];
  stages: (Box & { id: string; name: string })[];
  /** The frames around steps that go side by side and do not fit one line: the "Song song" box. */
  groups: Box[];
  /** One for each edge of the graph. `back`: it does not go down (a fix loop's way back), and runs in the gutter on the left. */
  edges: (GraphEdge & { back: boolean; d: string })[];
};

const GAP = 20;
const RANK_GAP = 26;
const NODE_H = 62;
/** A fork or a join: a small pill. */
const PILL = { w: 170, h: 30 };
/** The room left of every node: the gutter of the edges that go back is in it. */
const MARGIN = 22;
const GUTTER = 12;
const TITLE = 26;
const GROUP_TITLE = 14;

/** `names`: the stages of the same run as `wfrun.get` has them, in their order. `narrow`: one column, for a canvas 320 px wide. */
export function layoutGraph(g: Pick<RunNodes, "nodes" | "edges">, names: readonly { id: string; name: string }[], narrow = false): RunLayout {
  const column = narrow ? 230 : 200;
  const most = narrow ? 1 : 4;

  // one of each id; a node of a stage the list does not name gets a nameless stage after the others
  const byId = new Map<string, RunNode>();
  for (const n of g.nodes) if (!byId.has(n.id)) byId.set(n.id, n);
  const stages = new Map<string, { name: string; nodes: RunNode[] }>();
  for (const s of names) stages.set(s.id, { name: s.name, nodes: [] });
  for (const n of byId.values()) {
    let s = stages.get(n.stage);
    if (!s) stages.set(n.stage, (s = { name: "", nodes: [] }));
    s.nodes.push(n);
  }

  // a fix loop's way back goes to the start of its own stage, never to what comes after the loop (12.3)
  const loopsBack = (a: RunNode, b: RunNode) => a.kind === "loop" && a.stage === b.stage && !["check", "approval", "push"].includes(b.kind);
  const next = new Map<string, string[]>();
  const waits = new Map<string, number>();
  for (const { from, to } of g.edges) {
    const a = byId.get(from);
    const b = byId.get(to);
    if (!a || !b || a === b || a.stage !== b.stage || loopsBack(a, b)) continue;
    next.set(from, [...(next.get(from) ?? []), to]);
    waits.set(to, (waits.get(to) ?? 0) + 1);
  }

  /** The nodes of one stage by rank: the longest way to each. What a cycle holds comes after, one a rank. */
  const ranks = (nodes: RunNode[]) => {
    const rank = new Map<string, number>();
    const queue = nodes.filter((n) => !waits.get(n.id)).map((n) => n.id);
    for (let i = 0; i < queue.length; i++) {
      for (const to of next.get(queue[i]) ?? []) {
        rank.set(to, Math.max(rank.get(to) ?? 0, (rank.get(queue[i]) ?? 0) + 1));
        waits.set(to, waits.get(to)! - 1);
        if (!waits.get(to)) queue.push(to);
      }
    }
    let last = queue.reduce((r, id) => Math.max(r, rank.get(id) ?? 0), -1);
    for (const n of nodes) if (waits.get(n.id)) rank.set(n.id, ++last);
    const rows: RunNode[][] = [];
    for (const n of nodes) (rows[rank.get(n.id) ?? 0] ??= []).push(n);
    return rows.filter(Boolean);
  };

  const byStage = [...stages].filter(([, s]) => s.nodes.length).map(([id, s]) => ({ id, name: s.name, rows: ranks(s.nodes) }));
  const columns = byStage.reduce((m, s) => s.rows.reduce((k, r) => Math.max(k, Math.min(r.length, most)), m), 1);
  const width = columns * (column + GAP) - GAP + 2 * MARGIN;

  const out: RunLayout = { w: width, h: 0, nodes: [], stages: [], groups: [], edges: [] };
  const own = new Map<string, Box>();
  /** What an edge from outside a group reaches: the group of the node, else the node. */
  const outer = new Map<string, Box>();
  let y = 8;
  for (const s of byStage) {
    const top = y;
    y += TITLE;
    for (const row of s.rows) {
      const sizes = row.map((n) => (n.kind === "fork" || n.kind === "join" ? PILL : { w: column, h: NODE_H }));
      const rowH = sizes.reduce((m, z) => Math.max(m, z.h), 0);
      const per = Math.min(row.length, most);
      const lines = Math.ceil(row.length / per);
      const left = (width - (per * (column + GAP) - GAP)) / 2;
      let group: Box | undefined;
      if (lines > 1) {
        group = { x: left - 8, y, w: per * (column + GAP) - GAP + 16, h: GROUP_TITLE + lines * (rowH + 8) };
        out.groups.push(group);
      }
      row.forEach((n, i) => {
        const box = {
          x: left + (i % per) * (column + GAP) + (column - sizes[i].w) / 2,
          y: group ? y + GROUP_TITLE + Math.floor(i / per) * (rowH + 8) : y,
          ...sizes[i],
        };
        out.nodes.push({ id: n.id, ...box });
        own.set(n.id, box);
        outer.set(n.id, group ?? box);
      });
      y += (group ? group.h : rowH) + RANK_GAP;
    }
    y -= RANK_GAP - 10;
    out.stages.push({ id: s.id, name: s.name, x: 4, y: top, w: width - 8, h: y - top });
    y += RANK_GAP;
  }
  out.h = y;

  for (const { from, to } of g.edges) {
    let a = outer.get(from);
    let b = outer.get(to);
    if (!a || !b || from === to) continue;
    // two nodes of one group: from node to node
    if (a === b) [a, b] = [own.get(from)!, own.get(to)!];
    const back = loopsBack(byId.get(from)!, byId.get(to)!) || b.y < a.y + a.h;
    const x1 = a.x + a.w / 2;
    const x2 = b.x + b.w / 2;
    const y1 = a.y + a.h;
    const d = back ? `M${a.x} ${a.y + a.h / 2}H${GUTTER}V${b.y + b.h / 2}H${b.x}` : `M${x1} ${y1}C${x1} ${y1 + 16} ${x2} ${b.y - 16} ${x2} ${b.y}`;
    out.edges.push({ from, to, back, d });
  }
  return out;
}

/**
 * The node the canvas brings into view when it opens: the first that waits for the owner (at a gate, at a manual stage, or with a step's result
 * to approve), else the first that failed, has defects left, runs or waits to retry, else the first one.
 */
export function startNode(l: RunLayout, nodes: readonly RunNode[]): string | undefined {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const first = (is: (n: RunNode) => boolean) =>
    l.nodes.find((box) => {
      const n = byId.get(box.id);
      return !!n && is(n);
    });
  const found =
    first((n) => n.state === "waiting" || n.why === "result_gate") ??
    first((n) => n.state === "failed") ??
    first((n) => n.state === "defects_left") ??
    first((n) => n.state === "running") ??
    first((n) => n.state === "retry");
  return (found ?? l.nodes[0])?.id;
}

/** A line of the run as `events.page` or a push gives it. */
export type RunLine = { seq: number; ts: string; type: string; data: Record<string, unknown> };

/** The node a `wfrun.*` line is about (14.4). A line from a host that names none, or from before, is told by its stage and step. */
export function nodeOf(line: Pick<RunLine, "type" | "data">, ids: ReadonlySet<string>): string | undefined {
  const { node, stage, step } = line.data;
  if (typeof node === "string") return node;
  if (typeof stage !== "string") return;
  const of = (word: string) => `${stage}:${word}`;
  if (line.type === "wfrun.round") return of(".fix");
  if (line.type === "wfrun.checks_failed") return of(".checks");
  if (typeof step !== "string" || (line.type !== "wfrun.step" && line.type !== "wfrun.skills_missing")) return;
  if (step === ".checkfix") return of(".checks");
  // the steps of a manual stage are one node, the wait for a person
  return ids.has(of(".wait")) ? of(".wait") : of(step);
}

/** `attempt`: of a "retry" row, the attempt the step began to wait for. */
export type HistoryRow = { ts: string; state: string; attempt?: number };

/** The host marks the `wfrun.step` line that begins a wait to try again (17); its `at` stays "running". Any other shape is no mark. */
function awaited(line: RunLine): number | undefined {
  const r = line.type === "wfrun.step" ? (line.data.retry as Record<string, unknown> | null | undefined) : undefined;
  if (!r || r.after !== "failed" || typeof r.wait !== "number" || !(r.wait >= 0)) return;
  return Number.isInteger(r.attempt) && (r.attempt as number) > 0 ? (r.attempt as number) : undefined;
}

/**
 * "Lịch sử" of a node of the run `run` (14.6), oldest first. `undefined`: it has none. `"gone"`: the log no longer has a line of this run
 * (AC28). A gate tells its own two times, which outlive the log.
 */
export function historyOf(node: RunNode, run: string, lines: readonly RunLine[], ids: ReadonlySet<string>): HistoryRow[] | "gone" | undefined {
  if (node.kind === "approval" || node.kind === "push") {
    if (!node.gate) return;
    const { askedAt, decidedAt } = node.gate;
    return [{ ts: askedAt, state: "waiting" }, ...(decidedAt ? [{ ts: decidedAt, state: node.state }] : [])];
  }
  if (node.kind !== "agent" && node.kind !== "wait" && node.kind !== "loop") return;
  const mine = lines.filter((l) => l.data.run === run && l.type.startsWith("wfrun."));
  if (!mine.length) return node.state === "pending" || node.state === "skipped" ? undefined : "gone";
  const about = (l: RunLine) => {
    if (node.kind === "loop") return l.type === "wfrun.round" && nodeOf(l, ids) === node.id;
    if (l.type !== "wfrun.step") return false;
    // no line is written for each step of a stage that is skipped, only the stage's
    const wholeStage = l.data.step === undefined && l.data.stage === node.stage && l.data.at === "skipped";
    return wholeStage || nodeOf(l, ids) === node.id;
  };
  // a line may come both pushed and read, and out of order: once each, in the order of the log
  const rows = [...new Map(mine.filter(about).map((l) => [l.seq, l])).values()]
    .sort((a, b) => a.seq - b.seq)
    .flatMap((l): HistoryRow[] => {
      const attempt = awaited(l);
      if (attempt) return [{ ts: l.ts, state: "retry", attempt }];
      return typeof l.data.at === "string" ? [{ ts: l.ts, state: l.data.at }] : [];
    });
  return rows.length ? rows : undefined;
}

export type NodeTone = "waiting" | "busy" | "error" | "outline";
const STATES: Record<NodeState, [string, NodeTone]> = {
  pending: ["Chưa tới", "outline"],
  running: ["Đang chạy", "busy"],
  waiting: ["Chờ bạn", "waiting"],
  succeeded: ["Xong", "busy"],
  failed: ["Hỏng", "error"],
  skipped: ["Đã bỏ qua", "outline"],
  cancelled: ["Đã hủy", "outline"],
  defects_left: ["Còn lỗi chặn", "error"],
  // nobody has to act: the host tries again by itself
  retry: ["Chờ thử lại", "outline"],
};
const WHY: Record<NodeWhy, string> = {
  before: "Một bước trước đó không xong.",
  rejected: "Bạn đã từ chối.",
  gate_before: "Bạn đã từ chối ở giai đoạn trước.",
  restarted: "Host đã khởi động lại.",
  result_gate: "Kết quả đang chờ bạn duyệt.",
  not_pushed: "Bạn đã chọn không push.",
  nothing_to_push: "Không có gì để push.",
  push_failed: "Push không thành công.",
  condition: "Điều kiện không đúng.",
};
const OUTCOMES: Record<TryOutcome, string> = {
  running: "Đang chạy",
  succeeded: "Xong",
  failed: "Hỏng",
  cancelled: "Đã hủy",
  limit_reached: "Chạm giới hạn",
  lost: "Mất liên lạc",
};
const own = <T>(table: Record<string, T>, key: string): T | undefined => (Object.hasOwn(table, key) ? table[key] : undefined);

/** A state as the canvas says it. A word of a newer host is shown as it came, plain. `spin`: running is told from done by more than colour. */
export function stateWord(tr: Tr, state: string): { text: string; tone: NodeTone; spin: boolean } {
  const known = own(STATES, state);
  return { text: known ? tr(known[0]) : state, tone: known?.[1] ?? "outline", spin: state === "running" };
}
export const historyWord = (tr: Tr, row: HistoryRow): string =>
  row.attempt ? tr("Chờ thử lại (lần {attempt})", { attempt: row.attempt }) : stateWord(tr, row.state).text;
export const whyWord = (tr: Tr, why: string): string => {
  const known = own(WHY, why);
  return known ? tr(known) : why;
};
/** A node's state where the reason does not stand beside it: "skipped" alone also follows a failure. */
export const skippedWord = (tr: Tr, node: Pick<RunNode, "state" | "why">): string =>
  node.state === "skipped" && node.why === "condition" ? tr("Đã bỏ qua (điều kiện không đúng)") : stateWord(tr, node.state).text;

export const outcomeWord = (tr: Tr, outcome: string): string => {
  const known = own(OUTCOMES, outcome);
  return known ? tr(known) : outcome;
};

/** The name a node goes by: its Role's, else what its kind does. `roles` is the answer's. */
export function nodeName(tr: Tr, node: RunNode, roles: Readonly<Record<string, string>>): string {
  switch (node.kind) {
    case "agent":
      return own(roles, node.role ?? "") ?? node.role ?? node.id;
    case "fork":
      return tr("Chia nhánh");
    case "join":
      return tr("Gộp nhánh");
    case "loop":
      return tr("Vòng sửa");
    case "wait":
      return tr("Bước tay");
    case "check":
      return tr("Kiểm tra");
    case "approval":
      return node.label || tr("Cổng duyệt của giai đoạn");
    case "push":
      return node.label || tr("Duyệt push");
    default:
      return node.id;
  }
}

/** The smallest zoom a canvas opens at, this one and the designer's: the text of a node stays readable. */
export const READABLE = 0.75;

export type View = { x: number; y: number; zoom: number };

/** `at`, moved only as far as it takes for the box `b` to be whole in a canvas of `width` by `height`; `at` itself when it already is. */
export function inView(b: Box, at: View, width: number, height: number): View {
  const { zoom } = at;
  let { x, y } = at;
  if (b.x * zoom + x < 8 || (b.x + b.w) * zoom + x > width - 8) x = width / 2 - (b.x + b.w / 2) * zoom;
  if (b.y * zoom + y < 8 || (b.y + b.h) * zoom + y > height - 8) y = height / 3 - b.y * zoom;
  return x === at.x && y === at.y ? at : { x, y, zoom };
}

/** Where the canvas of `width` by `height` opens: the top of the drawing, unless the node `id` is out of sight there. */
export function firstView(l: RunLayout, id: string | undefined, width: number, height: number): View {
  const zoom = Math.max(READABLE, Math.min(1, (width - 16) / l.w));
  const top = { x: (width - l.w * zoom) / 2, y: 8, zoom };
  const b = l.nodes.find((n) => n.id === id);
  return b ? inView(b, top, width, height) : top;
}

/**
 * The view of `now`, the drawing in its other form, that keeps in sight what `at` showed of `was`: the node `id`, else the first one not above the
 * canvas, stays at its height.
 */
export function keptView(was: RunLayout, now: RunLayout, at: View, width: number, height: number, id?: string): View {
  const from = was.nodes.find((n) => n.id === id) ?? was.nodes.find((n) => (n.y + n.h) * at.zoom + at.y > 0);
  const to = now.nodes.find((n) => n.id === from?.id);
  const top = firstView(now, undefined, width, height);
  if (!from || !to) return top;
  return inView(to, { ...top, y: from.y * at.zoom + at.y - to.y * top.zoom }, width, height);
}

const ENDED = ["succeeded", "failed", "cancelled", "defects_left"];

/** The line under a node's state: what there is to say beside its name. */
export function nodeMeta(tr: Tr, node: RunNode, roles: Readonly<Record<string, string>>): string {
  const last = node.tries?.at(-1);
  return [
    node.kind === "loop" && node.role && (own(roles, node.role) ?? node.role),
    node.kind === "loop" && !!node.round && !!node.max && tr("Vòng {n}/{max}", { n: node.round, max: node.max }),
    node.kind === "check" && node.checks?.join(", "),
    // the newest lần chạy's own count: `attempts` adds up every fix round, and a new round starts again at 1
    // `max` is there for a step with a retry policy: it counts from the first lần chạy (17.8)
    node.kind === "agent" && !!last && (last.attempt > 1 || node.max !== undefined) && tr("Lần {n}/{m}", { n: last.attempt, m: node.max ?? last.attempt }),
    last?.outcome === "lost" && node.state !== "succeeded" && outcomeWord(tr, "lost"),
    ENDED.includes(node.state) && last?.ms !== undefined && duration(tr, last.ms),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** When the node started and ended. `left`: older lần chạy the host did not send; then no start is claimed. Sums are `nodeSum`'s. */
export function nodeFacts(node: RunNode): { left: number; startedAt?: string; endedAt?: string } {
  const tries = node.tries ?? [];
  const left = Math.max(0, node.attempts - tries.length);
  return { left, startedAt: left ? undefined : tries[0]?.startedAt, endedAt: tries.at(-1)?.endedAt };
}

/** Changes when the node has something new to read: another lần chạy, or the end of one. */
export function textStamp(node: RunNode): string {
  const last = node.tries?.at(-1);
  return [node.state, node.attempts, last?.execution, last?.outcome].join("/");
}
