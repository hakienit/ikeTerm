// Run: node --experimental-strip-types src/lib/tasks.check.ts
import { applyTaskEvent, taskColumn, taskForGiven, type Task, type TaskObserved } from "./tasks.ts";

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
console.log("tasks.check ok");
