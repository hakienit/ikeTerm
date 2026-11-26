// Run: node --experimental-strip-types src/lib/assign.check.ts
import { assignedTo, emptyAssign, jiraProject, parseAssign, record, runningAuto } from "./assign.ts";
import type { Job } from "./jobs.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
eq([jiraProject("TB-214"), jiraProject("#12"), jiraProject("tb-1"), jiraProject("ABC_D-9")], ["TB", null, null, "ABC_D"], "Jira project of a key");
eq(
  [parseAssign(null), parseAssign("nope"), parseAssign('{"version":2}'), parseAssign(JSON.stringify(emptyAssign()))?.version],
  [null, null, null, 1],
  "a saved file is checked",
);

// recording: one entry per ticket, the workflow and the Jira repo remembered
let s = emptyAssign();
s = record(s, { key: "/r/app|TB-214", repo: "/r/app", ticket: "TB-214", at: 1, how: "fill", jobId: "a1" }, { source: "iketerm", id: "feature-delivery" });
eq([s.lastWorkflow["/r/app"], s.jiraRepo], [{ source: "iketerm", id: "feature-delivery" }, { TB: "/r/app" }], "remembered");
s = record(s, { key: "/r/app|TB-214", repo: "/r/app", ticket: "TB-214", at: 2, how: "send", jobId: "a2" }, null);
eq(
  [s.assignments.length, assignedTo(s, "/r/app|TB-214")?.jobId, s.lastWorkflow["/r/app"]?.source],
  [1, "a2", "iketerm"],
  "a second give replaces the first; no choice keeps the remembered one",
);
s = record(s, { key: "/r/app|#12", repo: "/r/app", ticket: "#12", at: 3, how: "fill" }, { source: "lead" });
eq([s.jiraRepo, s.lastWorkflow["/r/app"]], [{ TB: "/r/app" }, { source: "lead" }], "a GitHub issue is no Jira project");
eq(assignedTo(s, "/r/other|TB-214"), undefined, "another repo's ticket is another assignment");

// running automatic assignments
const job = (id: string, closed: boolean) => ({ id, closed }) as Job;
const auto = {
  ...emptyAssign(),
  assignments: [
    { key: "a", repo: "/r", ticket: "1", at: 1, how: "fill" as const, auto: true, jobId: "j1" },
    { key: "b", repo: "/r", ticket: "2", at: 1, how: "fill" as const, auto: true, jobId: "j2" },
    { key: "c", repo: "/r", ticket: "3", at: 1, how: "fill" as const, auto: true, cwd: "/w/t1" },
    { key: "d", repo: "/r", ticket: "4", at: 1, how: "fill" as const, auto: true, cwd: "/w/gone" },
    { key: "e", repo: "/r", ticket: "5", at: 1, how: "fill" as const, jobId: "j1" },
  ],
};
eq(
  runningAuto(auto, [job("j1", false), job("j2", true)], new Set(["/w/t1"]), 1e12),
  2,
  "an open job and a live tab count; a closed job, a closed tab and a hand-made assignment do not",
);
// one just recorded, with no worktree yet, counts for two minutes (so two issues of one run do not both pass a cap of one)
const fresh = { ...emptyAssign(), assignments: [{ key: "n", repo: "/r", ticket: "9", at: 1000, how: "fill" as const, auto: true }] };
eq(
  [runningAuto(fresh, [], new Set(), 1000 + 60_000), runningAuto(fresh, [], new Set(), 1000 + 130_000)],
  [1, 0],
  "an assignment in flight counts, then stops counting",
);
console.log("assign ok");
