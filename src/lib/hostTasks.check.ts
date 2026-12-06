// Run: node --experimental-strip-types src/lib/hostTasks.check.ts
import { applyHostTaskEvent, executionsOf, rootsOf, shownTasks } from "./hostTasks.ts";
import type { Execution, Task } from "./tasks.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const task = (id: string, at: string, more: Partial<Task> = {}): Task => ({
  id,
  title: id,
  prompt: "",
  cwd: "/w",
  repo: null,
  desired: "active",
  observed: "new",
  createdAt: at,
  updatedAt: at,
  legacy: null,
  ...more,
});

const list = [
  task("a", "2026-12-06T10:00:00Z"),
  task("b", "2026-12-06T12:00:00Z"),
  task("step", "2026-12-06T13:00:00Z", { run: { run: "wr-1", stage: "s", step: "x", round: 0 } }),
  task("pstep", "2026-12-06T13:30:00Z", { plan: { plan: "p1", step: "x" } }),
  task("root", "2026-12-06T14:00:00Z"),
];
eq(
  shownTasks(list, new Set(["root"])).map((t) => t.id),
  ["b", "a"],
  "newest first; steps and run roots stay out",
);
eq(rootsOf([{ taskId: "root" }, { taskId: "r2" }]), new Set(["root", "r2"]), "roots");

// a push replaces a Task where it is, a new one goes first; gate, plan and run pushes do not touch the list
const ev = (kind: string, t: Task) => ({ kind, task: t, execution: null });
eq(
  applyHostTaskEvent(list, ev("task.updated", task("a", "2026-12-06T15:00:00Z", { observed: "running" })))
    .map((t) => `${t.id}:${t.observed}`)
    .slice(0, 2),
  ["a:running", "b:new"],
  "replace",
);
eq(applyHostTaskEvent(list, ev("gate.created", task("zz", "x"))).length, list.length, "gate push");

const exec = (attempt: number, more: Partial<Execution> = {}): Execution =>
  ({
    id: `e${attempt}`,
    taskId: "a",
    attempt,
    session: "s",
    desired: "running",
    observed: "running",
    claudeSession: null,
    startedAt: "t",
    endedAt: null,
    exitCode: null,
    ...more,
  }) as Execution;
eq(
  executionsOf([
    exec(1, { observed: "exited", outcome: "failed", failure: "boom" }),
    exec(2, { runPhase: "waiting" }),
    exec(3, { observed: "exited", outcome: "succeeded", result: "ok" }),
  ]).map((e) => [e.attempt, e.state, e.result, e.failure]),
  [
    [3, "xong", "ok", null],
    [2, "chờ bạn", null, null],
    [1, "hỏng", null, "boom"],
  ],
  "executions newest first, in a word",
);
console.log("hostTasks.check: ok");
