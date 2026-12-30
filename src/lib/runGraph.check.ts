// Run: node --experimental-strip-types src/lib/runGraph.check.ts
// @ts-expect-error The project has no @types/node. Node runs this file.
import { readFileSync } from "node:fs";
import {
  historyOf,
  historyWord,
  keptView,
  layoutGraph,
  nodeName,
  nodeOf,
  outcomeWord,
  startNode,
  stateWord,
  whyWord,
  skippedWord,
  type Box,
  type NodeKind,
  type NodeState,
  type RunLayout,
  type RunLine,
  type RunNode,
  type RunNodes,
  type RunNodeText,
  firstView,
  inView,
  nodeFacts,
  nodeMeta,
  textStamp,
} from "./runGraph.ts";

const ok = (value: boolean, what: string) => {
  if (!value) throw new Error(what);
};
const eq = (a: unknown, b: unknown, what: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

type S = { id: string; steps: string[]; parallel?: boolean; manual?: boolean; loop?: boolean; checks?: boolean; gate?: boolean; push?: boolean };
type Graph = Pick<RunNodes, "nodes" | "edges"> & { stages: { id: string; name: string }[] };
const n = (id: string, stage = "a", kind: NodeKind = "agent"): RunNode => ({ id, kind, stage, state: "pending", attempts: 0 });
/** A graph as the host's conversion makes one from stages (spec 12.3). For the checks only: the page never converts (AC27). */
function graphOf(stages: S[]): Graph {
  const g: Graph = { stages: stages.map((s) => ({ id: s.id, name: `Stage ${s.id}` })), nodes: [], edges: [] };
  let last: string | undefined;
  const edge = (from: string, to: string) => g.edges.push({ from, to });
  for (const s of stages) {
    const node = (id: string, kind: NodeKind) => n(`${s.id}:${id}`, s.id, kind);
    const then = (n: RunNode) => {
      if (last) edge(last, n.id);
      last = n.id;
      g.nodes.push(n);
    };
    const entry = g.nodes.length;
    if (s.manual) then(node(".wait", "wait"));
    else if (s.parallel) {
      const fork = node(".fork", "fork");
      const join = node(".join", "join");
      then(fork);
      const steps = s.steps.map((p) => node(p, "agent"));
      for (const n of steps) edge(fork.id, n.id);
      for (const n of steps) edge(n.id, join.id);
      g.nodes.push(...steps, join);
      last = join.id;
    } else for (const p of s.steps) then(node(p, "agent"));
    if (s.loop && !s.manual) {
      const back = g.nodes[entry].id;
      then(node(".fix", "loop"));
      edge(`${s.id}:.fix`, back);
    }
    if (s.checks) then(node(".checks", "check"));
    if (s.push) then(node(".push", "push"));
    else if (s.gate) then(node(".gate", "approval"));
  }
  return g;
}

const apart = (a: Box, b: Box) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
const inside = (a: Box, b: Box) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;

const layout = (g: Graph, narrow = false) => layoutGraph(g, g.stages, narrow);

/**
 * What holds for any graph: each node once, none over another, each in the canvas and in its stage's frame; the stages named, in the order of
 * the list; each group frame around the nodes of one stage and clear of the others; each edge from the foot of where it starts to the head of
 * where it ends (a group for a node in one), the way back in a gutter left of everything.
 */
function sound(g: Graph, l: RunLayout, what: string) {
  eq(l.nodes.map((x) => x.id).sort(), [...new Set(g.nodes.map((x) => x.id))].sort(), `${what}: Tab reaches every node, once`);
  const whole = { x: 0, y: 0, w: l.w, h: l.h };
  const frame = new Map(l.stages.map((s) => [s.id, s]));
  const stageOf = (id: string) => g.nodes.find((x) => x.id === id)!.stage;
  l.nodes.forEach((a, i) => {
    ok(inside(a, whole), `${what}: ${a.id} is in the canvas`);
    ok(inside(a, frame.get(stageOf(a.id))!), `${what}: ${a.id} is in its stage`);
    for (const b of l.nodes.slice(i + 1)) ok(apart(a, b), `${what}: ${a.id} lies over ${b.id}`);
  });
  l.stages.forEach((a, i) => l.stages.slice(i + 1).forEach((b) => ok(apart(a, b) && a.y < b.y, `${what}: the stage frames, one under the other`)));
  const listed = [...new Map(g.stages.map((s) => [s.id, s.name]))].filter(([id]) => g.nodes.some((x) => x.stage === id));
  eq(
    l.stages.slice(0, listed.length).map((s) => [s.id, s.name]),
    listed,
    `${what}: each stage has its name, in the order of the list`,
  );

  l.groups.forEach((group, i) => {
    const held = l.nodes.filter((x) => inside(x, group));
    ok(held.length > 1 && new Set(held.map((x) => stageOf(x.id))).size === 1, `${what}: a group frames the nodes of one stage`);
    ok(inside(group, frame.get(stageOf(held[0].id))!), `${what}: a group is in its stage`);
    for (const x of l.nodes) ok(held.includes(x) || apart(x, group), `${what}: ${x.id} lies across a group frame`);
    for (const other of l.groups.slice(i + 1)) ok(apart(group, other), `${what}: two group frames overlap`);
  });

  const box = new Map(l.nodes.map((x) => [x.id, x]));
  const outer = (id: string): Box => l.groups.find((f) => inside(box.get(id)!, f)) ?? box.get(id)!;
  eq(
    l.edges.map((e) => `${e.from}>${e.to}`),
    g.edges.filter((e) => e.from !== e.to && box.has(e.from) && box.has(e.to)).map((e) => `${e.from}>${e.to}`),
    `${what}: one path for each edge, none invented`,
  );
  const left = Math.min(...[...l.nodes, ...l.groups].map((x) => x.x));
  for (const e of l.edges) {
    const path = `${what}: the path ${e.from} to ${e.to}`;
    let [a, b] = [outer(e.from), outer(e.to)];
    if (a === b) [a, b] = [box.get(e.from)!, box.get(e.to)!];
    const at = (e.d.match(/-?[\d.]+/g) ?? []).map(Number);
    if (e.back) {
      eq([at[0], at[1], at[3], at[4]], [a.x, a.y + a.h / 2, b.y + b.h / 2, b.x], `${path}: from a left side to a left side`);
      ok(at[2] > 0 && at[2] < left, `${path}: its way is left of everything`);
    } else eq([...at.slice(0, 2), ...at.slice(-2)], [a.x + a.w / 2, a.y + a.h, b.x + b.w / 2, b.y], `${path}: from the foot to the head`);
  }
}

// the shapes of the draft: a sequence with a gate, parallel steps with a fix loop and checks, a push; then a wait and a loop of a sequence
const draft = graphOf([
  { id: "plan", steps: ["spec", "design"], gate: true },
  { id: "build", steps: ["ui", "server"], parallel: true, loop: true, checks: true },
  { id: "ship", steps: ["qa"], push: true },
  { id: "hand", steps: ["x"], manual: true },
  { id: "polish", steps: ["a", "b"], loop: true },
]);
const wide = layout(draft);
const narrow = layout(draft, true);
for (const [l, what] of [
  [wide, "wide"],
  [narrow, "narrow"],
] as const) {
  sound(draft, l, what);
  eq(
    l.nodes.map((n) => n.id),
    [
      "plan:spec",
      "plan:design",
      "plan:.gate",
      "build:.fork",
      "build:ui",
      "build:server",
      "build:.join",
      "build:.fix",
      "build:.checks",
      "ship:qa",
      "ship:.push",
      "hand:.wait",
      "polish:a",
      "polish:b",
      "polish:.fix",
    ],
    `${what}: Tab follows the run`,
  );
  eq(
    l.edges.filter((e) => e.back).map((e) => `${e.from}>${e.to}`),
    ["build:.fix>build:.fork", "polish:.fix>polish:a"],
    `${what}: only a fix loop goes back`,
  );
}
const at = (l: RunLayout, id: string) => l.nodes.find((n) => n.id === id)!;
ok(at(wide, "build:ui").y === at(wide, "build:server").y, "parallel steps stand side by side");
ok(at(narrow, "build:ui").y < at(narrow, "build:server").y && narrow.groups.length === 1, "narrow: one column, in a frame");
ok(narrow.w <= 300, `narrow fits 320 px: ${narrow.w}`);
eq(wide.groups, [], "two steps need no frame when wide");
ok(
  wide.edges.filter((e) => e.back).every((e) => e.d.includes("H12V") && wide.nodes.every((n) => n.x > 12)),
  "the way back is left of every node",
);

// where the canvas opens: each rung before the next, whatever their order on the canvas
const opensAt = (some: Record<string, Partial<RunNode>>) =>
  startNode(
    wide,
    draft.nodes.map((x) => ({ ...x, ...some[x.id] })),
  );
const is = (state: NodeState): Partial<RunNode> => ({ state });
eq(opensAt({}), "plan:spec", "nothing to look at: the first node");
eq(opensAt({ "plan:spec": is("succeeded"), "build:ui": is("retry") }), "build:ui", "one that waits to retry");
eq(opensAt({ "build:ui": is("retry"), "build:server": is("running") }), "build:server", "what runs before a retry");
eq(opensAt({ "build:ui": is("running"), "build:.fix": is("defects_left") }), "build:.fix", "defects left before what runs");
eq(opensAt({ "build:.fix": is("defects_left"), "ship:qa": is("failed") }), "ship:qa", "a failure before defects");
eq(opensAt({ "build:server": is("failed"), "ship:.push": is("waiting") }), "ship:.push", "what waits for the owner before all");
eq(opensAt({ "build:server": is("failed"), "ship:qa": { state: "succeeded", why: "result_gate" } }), "ship:qa", "a result to approve waits too");

// the example of 14.2, as the host sends it, with the stage name that `wfrun.get` has
const sent: RunNodes = JSON.parse(`{"run":"wr-1","roles":{"dev":"Giao diện","fix":"Sửa lỗi"},
 "nodes":[
  {"id":"build:.fork","kind":"fork","stage":"build","state":"succeeded","attempts":0},
  {"id":"build:ui","kind":"agent","stage":"build","role":"dev","state":"failed","why":"restarted","attempts":2,"tries":[
    {"execution":"ex-1","round":0,"attempt":1,"outcome":"failed","startedAt":"2026-12-29T07:09:02.120Z","endedAt":"2026-12-29T07:11:13.120Z","ms":131000,"costUsd":0.18,"turns":7},
    {"execution":"ex-2","round":0,"attempt":2,"outcome":"lost","startedAt":"2026-12-29T07:20:00.000Z"}]},
  {"id":"build:.join","kind":"join","stage":"build","state":"skipped","why":"before","attempts":0},
  {"id":"build:.fix","kind":"loop","stage":"build","role":"fix","max":3,"round":0,"state":"skipped","why":"before","attempts":0},
  {"id":"build:.push","kind":"push","stage":"build","label":"Duyệt push","state":"skipped","why":"before","attempts":0}],
 "edges":[{"from":"build:.fork","to":"build:ui"},{"from":"build:ui","to":"build:.join"},{"from":"build:.join","to":"build:.fix"},{"from":"build:.fix","to":"build:.fork"},{"from":"build:.fix","to":"build:.push"}]}`);
const example = { ...sent, stages: [{ id: "build", name: "Xây" }] };
sound(example, layout(example), "the example of 14.2");
sound(example, layout(example, true), "the example of 14.2, narrow");
eq(
  layout(example).nodes.map((x) => x.id),
  sent.nodes.map((x) => x.id),
  "the example: Tab follows the host's order",
);
eq(
  layout(example)
    .edges.filter((e) => e.back)
    .map((e) => e.to),
  ["build:.fork"],
  "the example: one way back",
);
eq(startNode(layout(example), sent.nodes), "build:ui", "the example opens at what failed");

// many nodes: 30 stages of 20 parallel steps are the 750 nodes and 1,349 edges a stage chain can give (12.4)
const chain = (stages: number, steps: number) =>
  graphOf(
    Array.from({ length: stages }, (_, i) => ({
      id: `s${i}`,
      steps: Array.from({ length: steps }, (_, k) => `p${k}`),
      parallel: true,
      loop: true,
      checks: true,
      push: true,
    })),
  );
for (const [g, nodes, most] of [
  [chain(8, 20), 200, 20],
  [chain(30, 20), 750, 60],
] as const) {
  eq(g.nodes.length, nodes, "nodes");
  for (const small of [false, true]) {
    let best = Infinity;
    let l = layout(g, small);
    for (let i = 0; i < 10; i++) {
      const from = performance.now();
      l = layout(g, small);
      best = Math.min(best, performance.now() - from);
    }
    sound(g, l, `${nodes} nodes`);
    ok(l.w <= (small ? 300 : 910), `${nodes} nodes: 20 parallel steps wrap, ${l.w} px`);
    ok(best < most, `${nodes} nodes took ${best.toFixed(1)} ms, more than ${most}`);
    console.log(`runGraph: ${nodes} nodes${small ? " narrow" : ""}: ${best.toFixed(2)} ms`);
  }
}
eq(chain(30, 20).edges.length, 1349, "edges of the largest chain");

// wrong graphs never throw or hang
const reversed = { ...draft, nodes: [...draft.nodes].reverse(), edges: [...draft.edges].reverse() };
sound(reversed, layout(reversed), "lists in the wrong order");
for (const x of draft.nodes) eq(at(layout(reversed), x.id).y, at(wide, x.id).y, `wrong order: ${x.id} keeps its height`);
const wrong: Graph = {
  stages: [
    { id: "a", name: "A" },
    { id: "a", name: "A again" },
    { id: "none", name: "No node" },
  ],
  nodes: [n("1"), n("2"), n("3"), n("3"), n("4", "elsewhere"), n("5", "a", "new kind" as NodeKind), n("6", "a", "loop")],
  edges: [
    { from: "1", to: "2" },
    { from: "2", to: "3" },
    { from: "3", to: "1" },
    { from: "3", to: "3" },
    { from: "1", to: "gone" },
    { from: "gone", to: "1" },
    { from: "4", to: "1" },
    { from: "6", to: "4" },
  ],
};
sound(wrong, layout(wrong), "a cycle, a self edge, an edge to nowhere, an id twice, a stage not listed");
sound(wrong, layout(wrong, true), "the same, narrow");
const none: Graph = { stages: [], nodes: [], edges: [] };
eq([layout(none).nodes, startNode(layout(none), [])], [[], undefined], "an empty graph");

// the lines of a run: which node each is about (14.4), for a host that names none
const ids = new Set(["build:ui", "build:.fix", "build:.checks", "hand:.wait"]);
const line = (type: string, data: Record<string, unknown>, seq = 1): RunLine => ({
  seq,
  ts: `2026-12-29T07:0${seq}:00.000Z`,
  type,
  data: { run: "wr-1", ...data },
});
for (const [type, data, node] of [
  ["wfrun.step", { stage: "build", step: "ui", at: "running" }, "build:ui"],
  ["wfrun.step", { stage: "hand", step: "x", at: "running" }, "hand:.wait"],
  ["wfrun.round", { stage: "build", at: "running" }, "build:.fix"],
  ["wfrun.skills_missing", { stage: "build", step: "ui" }, "build:ui"],
  ["wfrun.skills_missing", { stage: "build", step: ".fix" }, "build:.fix"],
  ["wfrun.skills_missing", { stage: "build", step: ".checkfix" }, "build:.checks"],
  ["wfrun.checks_failed", { stage: "build" }, "build:.checks"],
  // of a stage or of the run: no node
  ["wfrun.step", { stage: "build", at: "skipped" }, undefined],
  ["wfrun.started", {}, undefined],
  ["wfrun.resumed", { stage: "build" }, undefined],
] as const) {
  eq(nodeOf(line(type, data), ids), node, `${type} ${JSON.stringify(data)}`);
}
eq(nodeOf(line("wfrun.step", { stage: "build", step: "ui", node: "build:other" }), ids), "build:other", "the host's own id before the rule");

// the recording of the Rust tests: for a line with the key taken away, the rule says the node the host said
{
  type Recorded = Record<string, { lines: Pick<RunLine, "type" | "data">[]; get: { stages: { id: string; manual: boolean }[] }[] }>;
  const recorded = JSON.parse(readFileSync("src-tauri/src/host/tasks/engine_tests/record_tests.json", "utf8") as string) as Recorded;
  let named = 0;
  for (const [name, { lines, get }] of Object.entries(recorded)) {
    const waits = new Set(get.flatMap((r) => r.stages.filter((s) => s.manual).map((s) => `${s.id}:.wait`)));
    for (const { type, data } of lines.filter((l) => l.type.startsWith("wfrun."))) {
      const { node, ...old } = data;
      eq(nodeOf({ type, data: old }, waits), node, `${name}: ${type} ${JSON.stringify(old)}`);
      if (node) named++;
    }
  }
  ok(named > 0, "the recording names no node");
}

// "Lịch sử" (14.6, AC59)
const ui = sent.nodes[1];
const lines = [
  line("wfrun.step", { stage: "build", step: "ui", at: "failed" }, 3),
  line("wfrun.step", { stage: "build", step: "ui", at: "running" }, 2),
  line("wfrun.step", { stage: "build", step: "ui", at: "running" }, 2),
  line("wfrun.step", { stage: "build", step: "server", at: "running" }, 4),
  line("wfrun.round", { stage: "build", at: "running" }, 5),
  { ...line("wfrun.step", { stage: "build", step: "ui", at: "succeeded" }, 6), data: { run: "wr-10", stage: "build", step: "ui", at: "succeeded" } },
];
eq(
  historyOf(ui, "wr-1", lines, ids),
  [
    { ts: "2026-12-29T07:02:00.000Z", state: "running" },
    { ts: "2026-12-29T07:03:00.000Z", state: "failed" },
  ],
  "its own lines, once, in the order of the log",
);
eq(historyOf(sent.nodes[3], "wr-1", lines, ids), [{ ts: "2026-12-29T07:05:00.000Z", state: "running" }], "the loop: its rounds");
eq(historyOf(ui, "wr-1", [line("wfrun.step", { stage: "build", at: "skipped" })], ids)?.length, 1, "the line of a skipped stage is its steps'");
eq(historyOf(ui, "wr-1", [], ids), "gone", "no line of the run at all: the log was pruned");
eq(historyOf(sent.nodes[3], "wr-1", [], ids), undefined, "a node never reached has none");
for (const i of [0, 2, 4]) eq(historyOf(sent.nodes[i], "wr-1", lines, ids), undefined, `${sent.nodes[i].kind} without a gate row has none`);
const gate: RunNode = { ...n("build:.gate", "build", "approval"), state: "succeeded", gate: { id: "g", askedAt: "a", decidedAt: "b" } };
eq(
  historyOf(gate, "wr-1", [], ids),
  [
    { ts: "a", state: "waiting" },
    { ts: "b", state: "succeeded" },
  ],
  "a gate tells its two times without the log",
);

// the line that begins a wait says so; any other shape of the mark is none
const marked = (retry: unknown) => historyOf(ui, "wr-1", [line("wfrun.step", { stage: "build", step: "ui", at: "running", retry })], ids);
const mark = { attempt: 2, after: "failed", wait: 30 };
const rowsOf = (retry: unknown) => {
  const got = marked(retry);
  return Array.isArray(got) ? got.map((r) => [r.state, r.attempt]) : got;
};
eq(rowsOf(mark), [["retry", 2]], "a wait begins");
for (const other of [
  undefined,
  null,
  "failed",
  { ...mark, after: "stopped" },
  { ...mark, attempt: "2" },
  { ...mark, attempt: 0 },
  { ...mark, wait: -1 },
  { attempt: 2, after: "failed" },
])
  eq(rowsOf(other), [["running", undefined]], `no mark: ${JSON.stringify(other)}`);
const sayRow = (key: string, p?: Record<string, string | number>) => `${key}|${p?.attempt ?? ""}`;
eq(
  [historyWord(sayRow, { ts: "a", state: "retry", attempt: 2 }), historyWord(sayRow, { ts: "a", state: "running" })],
  ["Chờ thử lại (lần {attempt})|2", "Đang chạy|"],
  "said",
);

// the words
const tr = (key: string) => `tr(${key})`;
eq(stateWord(tr, "running"), { text: "tr(Đang chạy)", tone: "busy", spin: true }, "running spins");
eq(stateWord(tr, "retry").tone, "outline", "a retry asks nothing of anyone");
eq(stateWord(tr, "succeeded"), { text: "tr(Xong)", tone: "busy", spin: false }, "done does not");
eq(stateWord(tr, "skipped").text, "tr(Đã bỏ qua)", "the word the app says");
for (const word of ["paused|x", "toString"]) eq(stateWord(tr, word), { text: word, tone: "outline", spin: false }, "an unknown word, as it came");
eq([whyWord(tr, "restarted"), whyWord(tr, "later|y")], ["tr(Host đã khởi động lại.)", "later|y"], "reasons");
eq(
  [skippedWord(tr, { state: "skipped", why: "condition" }), skippedWord(tr, { state: "skipped", why: "before" })],
  ["tr(Đã bỏ qua (điều kiện không đúng))", "tr(Đã bỏ qua)"],
  "a condition is told from a failure before",
);
eq([outcomeWord(tr, "lost"), outcomeWord(tr, "constructor")], ["tr(Mất liên lạc)", "constructor"], "outcomes");
eq(
  sent.nodes.map((x) => nodeName(tr, x, sent.roles)),
  ["tr(Chia nhánh)", "Giao diện", "tr(Gộp nhánh)", "tr(Vòng sửa)", "Duyệt push"],
  "names of the example",
);

// the read of one node's text, as 14.2 has its three answers
const texts: RunNodeText[] = [
  JSON.parse(
    `{"state":"ok","execution":"ex-2","round":0,"attempt":2,"input":{"text":"Thêm nút xuất CSV cho trang báo cáo."},"note":{"text":"the host restarted"}}`,
  ),
  JSON.parse(`{"state":"secrets_unread"}`),
];
eq(
  texts.map((t) => [t.state, t.input?.text.length ?? 0]),
  [
    ["ok", 36],
    ["secrets_unread", 0],
  ],
  "the examples read",
);

// the first view: the top, unless the node to show is out of sight; never smaller than readable
const tall = layoutGraph(
  { nodes: ["p", "q", "r", "s", "t", "u", "v", "w"].map((id) => n(id)), edges: "pqrstuv".split("").map((from, i) => ({ from, to: "qrstuvw"[i] })) },
  [{ id: "a", name: "A" }],
);
eq(firstView(tall, "p", 600, 400).y, 8, "the first node: the top");
const low = firstView(tall, "w", 600, 400);
const last = tall.nodes.find((b) => b.id === "w")!;
ok(low.y < 0 && (last.y + last.h) * low.zoom + low.y <= 400, "a node far down is brought into view");
eq(firstView(tall, "p", 100, 400).zoom, 0.75, "not below readable");
eq(firstView(tall, "p", 2000, 400).zoom, 1, "not above its size");

// a node Tab lands on: all of it, not a sliver
const seen = { x: 0, y: 0, zoom: 1 };
const box = { x: 100, y: 100, w: 200, h: 60 };
ok(inView(box, seen, 600, 400) === seen, "whole already: nothing moves");
eq(inView({ ...box, y: 370 }, seen, 600, 400), { x: 0, y: 400 / 3 - 370, zoom: 1 }, "cut at the bottom: brought up");
eq(inView({ ...box, y: -20 }, seen, 600, 400).y, 400 / 3 + 20, "cut at the top: brought down");
eq(inView({ ...box, x: 500 }, seen, 600, 400), { x: 300 - 600, y: 0, zoom: 1 }, "cut at the side: to the middle");

// the line under a node
const said = (node: Partial<RunNode>) => nodeMeta((k, p) => `${k}${p ? JSON.stringify(p) : ""}`, { ...n("x"), ...node }, { fix: "Sửa lỗi" });
const tried = (outcome: "succeeded" | "lost" | "failed", ms?: number, attempt = 1, round = 0) => ({
  execution: "e",
  round,
  attempt,
  outcome,
  startedAt: "",
  ms,
});
eq(said({ state: "succeeded", attempts: 1, tries: [tried("succeeded", 41000)] }), '{n} giây{"n":41}', "one attempt: its duration only");
eq(said({ state: "running", attempts: 2, tries: [tried("lost"), tried("succeeded", 41000, 2)] }), 'Lần {n}/{m}{"n":2,"m":2}', "no duration until it ended");
eq(said({ state: "retry", attempts: 1, max: 3, tries: [tried("failed", 41000)] }), 'Lần {n}/{m}{"n":1,"m":3}', "a step with a policy counts from the first");
eq(said({ state: "failed", attempts: 2, max: 3, tries: [tried("lost", undefined, 2)] }), 'Lần {n}/{m}{"n":2,"m":3} · Mất liên lạc', "lost is said");
eq(said({ state: "running", attempts: 2, tries: [tried("succeeded"), tried("succeeded", undefined, 1, 1)] }), "", "a new fix round counts from 1");
eq(said({ kind: "loop", role: "fix", round: 1, max: 3 }), 'Sửa lỗi · Vòng {n}/{max}{"n":1,"max":3}', "a loop: its fixer and round");
eq(said({ kind: "check", checks: ["test", "lint"] }), "test, lint", "a check: its names");
eq(said({}), "", "nothing to add");

// the panel's facts: added up over the lần chạy sent, and not when some were left out
const twice = {
  ...n("x"),
  attempts: 2,
  tries: [
    { execution: "a", round: 0, attempt: 1, outcome: "failed" as const, startedAt: "s1", endedAt: "e1", ms: 1, costUsd: 0.25, turns: 3 },
    { execution: "b", round: 0, attempt: 2, outcome: "running" as const, startedAt: "s2" },
  ],
};
eq(nodeFacts(twice), { left: 0, startedAt: "s1" }, "first start, the last has no end yet");
eq(nodeFacts({ ...twice, attempts: 3 }), { left: 1 }, "one left out: no start");
eq(nodeFacts(n("x")), { left: 0 }, "no lần chạy");
ok(textStamp(twice) !== textStamp({ ...twice, state: "succeeded" }), "a new state: read again");
ok(textStamp(twice) === textStamp({ ...twice }), "nothing new: not");

// the other form of a drawing: what was looked at keeps its height
{
  const drawn = (ys: number[]) => ({ w: 200, h: 900, stages: [], groups: [], edges: [], nodes: ys.map((y, i) => ({ id: `k${i}`, x: 0, y, w: 200, h: 60 })) });
  const was = drawn([0, 100, 200]);
  const now = drawn([0, 100, 400]);
  eq(keptView(was, now, { x: 0, y: 8, zoom: 1 }, 400, 500), { x: 100, y: 8, zoom: 1 }, "at the top: stays at the top");
  eq(keptView(was, now, { x: 0, y: 50, zoom: 1 }, 400, 500, "k2"), { x: 100, y: -150, zoom: 1 }, "the node with the focus stays at its height");
  eq(keptView(was, now, { x: 0, y: -90, zoom: 1 }, 400, 500).y, -90, "else the first node not above the canvas");
  eq(keptView(was, drawn([]), { x: 0, y: -90, zoom: 1 }, 400, 500).y, 8, "gone: the first view");
}
console.log("runGraph: ok");
