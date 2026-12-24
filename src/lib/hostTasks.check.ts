// Run: node --experimental-strip-types src/lib/hostTasks.check.ts
import {
  taskAction,
  applyGateEvent,
  applyHostTaskEvent,
  executionsOf,
  gateLabel,
  mergeRead,
  newTaskArgs,
  planApproveArgs,
  rerunArgs,
  rootsOf,
  shownTasks,
} from "./hostTasks.ts";
import type { Gate } from "./tasks.ts";
import { DEFAULT_RUN_SETTINGS } from "./workflows.ts";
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

// a read a push overtook: the push wins over an older or equal row, a newer row wins over the push, and nothing either holds is lost
const t10 = "2026-12-06T10:00:00Z";
const t11 = "2026-12-06T11:00:00Z";
const read = [task("a", t10), task("b", t11), task("c", t10, { observed: "new" }), task("onlyRead", t10)];
const shown = [task("pushed", t11), task("a", t11, { observed: "running" }), task("b", t10, { observed: "running" }), task("c", t10, { observed: "running" })];
eq(
  mergeRead(read, shown).map((t) => `${t.id}:${t.observed}`),
  ["pushed:new", "a:running", "b:new", "c:running", "onlyRead:new"],
  "merge",
);
eq(mergeRead(read, null), read, "nothing shown yet");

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
// IKE-395: an outcome or a gate kind this Desktop does not know still says something
eq(executionsOf([exec(1, { observed: "exited", outcome: "paused_by_test" } as object)])[0].state, "không đọc được", "unknown outcome");
eq([gateLabel("stage"), gateLabel("paused_by_test")], ["Cần bạn duyệt giai đoạn", "không đọc được"], "gate kind, known and unknown");
// what the run was not given: the names, kept as the host said them; a run from before says nothing
eq(
  executionsOf([exec(1, {}), exec(2, { envDropped: ["GH_TOKEN"] } as Partial<Execution>), exec(3, { envDropped: [] } as Partial<Execution>)]).map(
    (e) => e.envDropped,
  ),
  [[], ["GH_TOKEN"], undefined],
  "env dropped names",
);
// the mode tells whether a run has a record (IKE-388); a run from before says none
eq(
  executionsOf([exec(1, {}), exec(2, { mode: "headless" })]).map((e) => e.mode),
  ["headless", undefined],
  "run mode",
);
// IKE-378: the root Task of a workflow run is never started; only a run of its own that still goes can be stopped
{
  const t = (observed: string, more: object = {}) => ({ observed, desired: "active", ...more }) as Parameters<typeof taskAction>[0];
  const root = { runRoot: true };
  eq([taskAction(t("new"), []), taskAction(t("failed"), []), taskAction(t("running"), [])], ["start", "start", "stop"], "a plain Task");
  eq(taskAction(t("new", { desired: "cancelled" }), []), null, "a cancelled Task");
  eq(taskAction(t("new", root), []), null, "a root is not started");
  eq(taskAction(t("running", root), [exec(1, { observed: "exited" })]), null, "nothing of its own to stop");
  eq(taskAction(t("failed", root), [exec(1, { observed: "exited" })]), null, "a root is not run again");
  eq(taskAction(t("running", root), [exec(1, { observed: "running" })]), "stop", "its own run going");
  eq(taskAction(t("new", root), [exec(1, { observed: "starting" })]), "stop", "its own run starting");
}

// a new Task: the words and the folder, trimmed, and nothing of this machine; a run headless, read-only by default, with a limit
const n = newTaskArgs("  Fix it ", " do it\n", " /srv/app ", DEFAULT_RUN_SETTINGS);
eq(n.create, { title: "Fix it", prompt: "do it", cwd: "/srv/app" }, "task_create args");
eq(
  n.run("tk-1"),
  {
    task: "tk-1",
    runtime: "claude",
    mode: "headless",
    permissions: { allow: ["Read", "Grep", "Glob"], deny: ["Bash", "Edit", "Write", "NotebookEdit"] },
    limits: { maxTurns: 25, maxSeconds: 600 },
    canWait: true,
  },
  "execution_run args",
);
eq(
  rerunArgs("tk-2", { ...DEFAULT_RUN_SETTINGS, level: "edit", model: "haiku", turns: "5" }),
  {
    task: "tk-2",
    runtime: "claude",
    mode: "headless",
    permissions: { mode: "acceptEdits", deny: ["Bash"] },
    limits: { maxTurns: 5, maxSeconds: 600 },
    model: "haiku",
    canWait: true,
  },
  "rerun",
);
// gates waiting: made is added (once), decided is gone, a stage gate is the run's
const gate = (id: string, state: Gate["state"], kind: Gate["kind"] = "before_run"): Gate => ({
  id,
  taskId: "t",
  kind,
  state,
  execution: null,
  createdAt: "x",
  decidedAt: null,
  decidedBy: null,
});
let gates = applyGateEvent([], { kind: "gate.created", gate: gate("g1", "pending") });
gates = applyGateEvent(gates, { kind: "gate.created", gate: gate("g1", "pending") });
eq(
  gates.map((g) => g.id),
  ["g1"],
  "a gate once",
);
eq(applyGateEvent(gates, { kind: "gate.created", gate: gate("g2", "pending", "stage") }).length, 1, "a stage gate stays out");
eq(applyGateEvent(gates, { kind: "gate.decided", gate: gate("g1", "approved") }), [], "decided is gone");
eq(applyGateEvent(gates, { kind: "task.updated", gate: null }).length, 1, "another push leaves it");

// approving a Plan sends the level, the limits and the model, and nothing of this machine
eq(
  planApproveArgs("pl-1", DEFAULT_RUN_SETTINGS),
  {
    id: "pl-1",
    approve: true,
    permissions: { allow: ["Read", "Grep", "Glob"], deny: ["Bash", "Edit", "Write", "NotebookEdit"] },
    limits: { maxTurns: 25, maxSeconds: 600 },
  },
  "plan approve args",
);
// another folder than the Task's goes as the placement; none keeps the Task's folder
eq((planApproveArgs("pl-1", DEFAULT_RUN_SETTINGS, "/srv/other") as { placement?: unknown }).placement, { cwd: "/srv/other" }, "placement");
eq("placement" in planApproveArgs("pl-1", DEFAULT_RUN_SETTINGS), false, "no placement");
console.log("hostTasks.check: ok");
