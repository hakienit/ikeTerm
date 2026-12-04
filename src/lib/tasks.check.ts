// Run: node --experimental-strip-types src/lib/tasks.check.ts
import { applyTaskEvent, runArgs, taskColumn, taskForGiven, type Task, type TaskObserved } from "./tasks.ts";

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
console.log("tasks.check ok");
