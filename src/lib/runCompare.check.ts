// Run: node --experimental-strip-types src/lib/runCompare.check.ts
import { figure, lostTries, nodeSum, others, pairNodes, runMs, runTotals, shortTime } from "./runCompare.ts";
import type { NodeTry, RunNode, RunNodes } from "./runGraph.ts";
import type { WorkflowRun } from "./workflows.ts";

const eq = (got: unknown, want: unknown, why = "check") => {
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)];
  if (a !== b) throw new Error(`${why}: ${a} !== ${b}`);
};
const run = (id: string, createdAt: string, state: WorkflowRun["state"] = "done", endedAt?: string) => ({ id, createdAt, state, endedAt }) as WorkflowRun;
const listed = [
  run("old", "2026-12-18T10:00:00Z", "cancelled"),
  run("me", "2026-12-29T10:00:00Z"),
  run("live", "2026-12-28T10:00:00Z", "running"),
  run("new", "2026-12-26T10:00:00Z", "failed"),
];
eq(
  others(listed, "me").map((r) => r.id),
  ["new", "old"],
  "not itself, none running, newest first",
);
eq(shortTime(new Date(2026, 11, 6, 9, 5).toISOString()), "06/12 09:05");
eq(shortTime("soon"), "soon");
eq(runMs(run("r", "2026-12-29T10:00:00Z", "done", "2026-12-29T10:30:10Z")), 1_810_000);
eq(runMs(run("r", "2026-12-29T10:00:00Z")), undefined);

const node = (id: string, more: Partial<RunNode> = {}): RunNode => ({ id, kind: "agent", stage: "s", state: "succeeded", attempts: 0, ...more });
const graph = (...nodes: RunNode[]): RunNodes => ({ run: "r", roles: {}, nodes, edges: [] });
const ids = (a: RunNodes, b: RunNodes) => pairNodes(a, b).map((r) => `${r.id}:${r.a ? "a" : ""}${r.b ? "b" : ""}`);
const n = (...names: string[]) => graph(...names.map((id) => node(id)));

eq(ids(n("x", "y"), n("x", "y")), ["x:ab", "y:ab"]);
eq(ids(n("x", "y", "z"), n("x", "new", "z")), ["x:ab", "new:b", "y:a", "z:ab"], "a replaced step: two rows, the new one where it stands there");
eq(ids(n("x", "z"), n("first", "x", "y1", "y2", "z")), ["first:b", "x:ab", "y1:b", "y2:b", "z:ab"]);
eq(ids(n("x"), n()), ["x:a"]);
eq(ids(n(), n("x", "y")), ["x:b", "y:b"]);
eq(ids(n("x", "y", "z"), n("z", "x", "more")), ["x:ab", "more:b", "y:a", "z:ab"], "another order there: the order of the run on the page stays");

// a stage only one run has, or one that moved, never splits another: each stage is headed once
const staged = (...ids: string[]) => graph(...ids.map((id) => node(id, { stage: id.split(":")[0] })));
eq(ids(staged("s0:x", "s2:y", "s2:z"), staged("s0:x", "s2:y", "s1:w")), ["s0:x:ab", "s2:y:ab", "s2:z:a", "s1:w:b"], "a stage that moved");
eq(ids(staged("s0:x", "s2:y", "s2:z"), staged("s0:x", "s1:w", "s2:z")), ["s0:x:ab", "s1:w:b", "s2:y:a", "s2:z:ab"], "a stage only one run has");
eq(ids(staged("s1:p", "s1:r", "s2:q"), staged("s1:p", "s2:n", "s2:q")), ["s1:p:ab", "s1:r:a", "s2:n:b", "s2:q:ab"], "a new first node of a stage");

const attempt = (more: Partial<NodeTry> = {}): NodeTry => ({
  execution: "e",
  round: 1,
  attempt: 1,
  outcome: "succeeded",
  startedAt: "2026-12-29T10:00:00Z",
  ...more,
});
const cost = (t: NodeTry) => t.costUsd;
const whole = node("w", { attempts: 2, tries: [attempt({ costUsd: 0.25, ms: 1000 }), attempt({ costUsd: 0.5, ms: 2000 })] });
const oneWithout = node("o", { attempts: 2, tries: [attempt({ costUsd: 0.5 }), attempt({ outcome: "lost" })] });
const cutShort = node("c", { attempts: 3, tries: [attempt({ costUsd: 0.1 })] });
const none = node("u", { attempts: 1, tries: [attempt()] });
const gate = node("g", { kind: "approval" });
eq(nodeSum(whole, cost), { value: 0.75, atLeast: false });
eq(
  nodeSum(whole, (t) => t.ms),
  { value: 3000, atLeast: false },
  "the time of all its lần chạy, not of the last",
);
eq(nodeSum(oneWithout, cost), { value: 0.5, atLeast: true });
eq(lostTries(oneWithout), 1);
eq(nodeSum(cutShort, cost), { value: 0.1, atLeast: true });
eq(nodeSum(none, cost), { value: undefined, atLeast: false }, "unknown, not 0");
eq(nodeSum(gate, cost), null, "no lần chạy: a dash, not unknown");

const say = (key: string, vars?: Record<string, unknown>) => key.replace("{value}", String(vars?.value));
eq(figure(say, { value: 2, atLeast: false }, String), "2");
eq(figure(say, { value: 2, atLeast: true }, String), "ít nhất 2");
eq(figure(say, { atLeast: false }, String), "Không rõ");
eq(figure(say, { atLeast: false }, String, "Chưa xong"), "Chưa xong");

eq(runTotals(graph(whole, gate)), { costUsd: 0.75, atLeast: false });
eq(runTotals(graph(whole, oneWithout)), { costUsd: 1.25, atLeast: true });
eq(runTotals(graph(whole, cutShort)), { costUsd: 0.85, atLeast: true });
eq(runTotals(graph(whole, none)), { costUsd: 0.75, atLeast: true }, "a whole node with no cost leaves the sum short");
eq(runTotals(graph(none)), { costUsd: undefined, atLeast: false });
eq(runTotals(graph(gate)), { costUsd: undefined, atLeast: false });
console.log("runCompare ok");
