// Run: node --experimental-strip-types src/lib/tasks.check.ts
import {
  applyTaskEvent,
  planDecideArgs,
  planProposeArgs,
  runArgs,
  taskArgs,
  taskColumn,
  taskForGiven,
  type Gate,
  type Plan,
  type Task,
  type TaskObserved,
} from "./tasks.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const task = (id: string, observed: TaskObserved): Task => ({
  id,
  title: id,
  prompt: "",
  cwd: "/r",
  repo: null,
  desired: observed === "cancelled" ? "cancelled" : "active",
  observed,
  createdAt: "",
  updatedAt: "",
  legacy: null,
});

// the column of each state (the user decided: new and failed wait on the user, succeeded waits for a look, cancelled is closed)
eq(
  (["new", "running", "succeeded", "failed", "cancelled"] as const).map((o) => taskColumn(task("t", o))),
  ["you", "run", "review", "you", "done"],
  "a Task's column",
);

// an event puts its Task first and replaces the one it changes
let list: Task[] = [];
list = applyTaskEvent(list, { kind: "task.created", task: task("a", "new"), execution: null });
list = applyTaskEvent(list, { kind: "task.created", task: task("b", "new"), execution: null });
list = applyTaskEvent(list, { kind: "task.updated", task: task("a", "running"), execution: null });
eq(
  list.map((t) => [t.id, t.observed]),
  [
    ["a", "running"],
    ["b", "new"],
  ],
  "the changed Task replaces its old one and comes first",
);

// a ticket given: a card by its key, or the job it started
const given = { repo: "/r/app", ticket: "IKE-1", key: "/r/app|IKE-1", prompt: "do it", cwd: null };
eq(
  taskForGiven(given),
  { title: "IKE-1", prompt: "do it", cwd: "/r/app", repo: "/r/app", legacy: { kind: "card", id: "/r/app|IKE-1" } },
  "no job: the card, in the repo",
);
eq(
  taskForGiven({ ...given, cwd: "/r/app-wt", jobId: "j1" }),
  { title: "IKE-1", prompt: "do it", cwd: "/r/app-wt", repo: "/r/app", legacy: { kind: "job", id: "j1" } },
  "a job: the job, in its worktree",
);

// a run of a runtime: only what was given goes, a terminal's parts become the arguments `execution_start` has
eq(runArgs("tk-1", { runtime: "claude" }), { task: "tk-1", runtime: "claude" }, "the least a run needs");
eq(
  runArgs("tk-1", { runtime: "claude", mode: "headless", model: "claude-haiku-5-5", limits: { maxTurns: 3 }, resume: "last", prompt: undefined }),
  { task: "tk-1", runtime: "claude", mode: "headless", model: "claude-haiku-5-5", limits: { maxTurns: 3 }, resume: "last" },
  "options, none undefined",
);
eq(
  runArgs("tk-1", { runtime: "claude", mode: "interactive", terminal: { id: "tab-1", cols: 80, rows: 24, command: ["claude"], primary: "/r" } }),
  { task: "tk-1", runtime: "claude", mode: "interactive", id: "tab-1", cols: 80, rows: 24, command: ["claude"], primary: "/r" },
  "an interactive run carries its terminal",
);
// a gate or a Plan changing leaves the list as it was: the Task its event names did not change
const gate: Gate = { id: "gt-1", taskId: "b", kind: "before_run", state: "approved", execution: null, createdAt: "", decidedAt: "", decidedBy: "desktop" };
const plan: Plan = { id: "pl-1", taskId: "b", state: "running", execution: null, createdAt: "" };
eq(
  applyTaskEvent(list, { kind: "gate.decided", task: task("b", "new"), execution: null, gate }).map((t) => t.id),
  ["a", "b"],
  "a gate event does not move a Task",
);
eq(
  applyTaskEvent(list, { kind: "plan.step", task: task("b", "new"), execution: null, plan }).map((t) => t.id),
  ["a", "b"],
  "a plan event does not move a Task",
);
eq(
  applyTaskEvent(list, { kind: "execution.started", task: task("b", "running"), execution: null }).map((t) => t.id),
  ["b", "a"],
  "an execution event still does",
);

// a grant goes only to a host that holds grants; a Task with none is made as before, and nothing undefined is sent
const base = { title: "T", prompt: "p", cwd: "/r", repo: undefined as string | undefined };
eq(taskArgs(base, { delegation: false }), { title: "T", prompt: "p", cwd: "/r" }, "no grant, an old host");
eq(
  taskArgs({ ...base, grant: { deny: ["Bash"], gates: ["before_run"] } }, { delegation: true }),
  { title: "T", prompt: "p", cwd: "/r", grant: { deny: ["Bash"], gates: ["before_run"] } },
  "a grant, a host that holds it",
);
let refused = "";
try {
  taskArgs({ ...base, grant: {} }, { delegation: false });
} catch (e) {
  refused = String(e);
}
if (!refused.includes("grant")) throw new Error(`an empty grant is still a grant: it must not reach a host that would drop it (${refused})`);

// a plan: proposing sends what was given; approving carries how the steps run; a rejection carries nothing else
eq(planProposeArgs("tk-1"), { task: "tk-1" }, "the least a proposal needs");
eq(
  planProposeArgs("tk-1", { runtime: "claude", model: "claude-haiku-5-5", account: undefined }),
  { task: "tk-1", runtime: "claude", model: "claude-haiku-5-5" },
  "a proposal, none undefined",
);
eq(planDecideArgs("pl-1", true), { id: "pl-1", approve: true }, "the least an approval needs");
eq(
  planDecideArgs("pl-1", true, {
    runtime: "claude",
    permissions: { mode: "acceptEdits", allow: ["Edit"] },
    limits: { maxTurns: 20 },
    maxParallel: 3,
    placement: { host: "local", cwd: "/r/app" },
    model: undefined,
  }),
  {
    id: "pl-1",
    approve: true,
    runtime: "claude",
    permissions: { mode: "acceptEdits", allow: ["Edit"] },
    limits: { maxTurns: 20 },
    maxParallel: 3,
    placement: { host: "local", cwd: "/r/app" },
  },
  "an approval carries how the steps run",
);
eq(planDecideArgs("pl-1", false, { runtime: "claude", maxParallel: 4 }), { id: "pl-1", approve: false }, "a rejection runs nothing");
console.log("tasks.check ok");
