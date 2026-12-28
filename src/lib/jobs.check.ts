// Run: node --experimental-strip-types src/lib/jobs.check.ts
import {
  briefPrompt,
  jobActions,
  isJob,
  jobInTab,
  jobProgress,
  jobStages,
  manualPrompt,
  newJob,
  prevResult,
  rejectPrompt,
  stagePrompt,
  type Job,
} from "./jobs.ts";
import { stageName } from "./stageScript.ts";
import { SEED_ROLES, SEED_WORKFLOWS } from "./frameworkSeed.ts";
import { translate } from "./translate.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const say = (k: string, p?: Record<string, string | number>) => translate("vi", k, p);

const wf = SEED_WORKFLOWS.find((w) => w.id === "feature-delivery")!; // Spec(gate) Build Verify(fix, gate) Live test(manual) Close(gate)
const job = (over: Partial<Job> = {}): Job => ({
  ...newJob({
    id: "a1b2c3",
    workflow: wf,
    roles: SEED_ROLES,
    agents: { ba: "product-analyst" },
    repo: "/r/app",
    cwd: "/w/app/t1",
    task: "Add CSV",
    ticket: "TB-214",
    at: 1000,
  }),
  ...over,
});
const run = (n: number, status: string, result?: unknown, over = {}) => ({
  id: `wf_${n}`,
  name: stageName("a1b2c3", n - 1),
  status,
  updated: 1000 + n,
  result,
  ...over,
});
const states = (j: Job, runs: ReturnType<typeof run>[]) => jobStages(j, runs).map((s) => s.state);

// a new job snapshots the workflow and only the roles it uses
const j = job();
eq([j.workflow.id, j.closed, j.manualDone, j.createdAt], ["feature-delivery", false, [], 1000], "a new job");
eq(j.roles.length < SEED_ROLES.length && j.roles.every((r) => SEED_ROLES.some((x) => x.id === r.id)), true, "only roles the workflow uses are kept");
eq(j.agents, { ba: "product-analyst" }, "the agents bound when the job began");

// nothing has run yet: the first stage is next
eq(states(j, []), ["pending", "pending", "pending", "manual", "pending"], "a fresh job; the live test is the user's stage");
eq(jobProgress(j, jobStages(j, [])), { status: "ready", current: 0 }, "ready to run the first stage");

// a running stage, then a stage at its gate
eq(states(j, [run(1, "running")])[0], "running", "running");
eq(jobProgress(j, jobStages(j, [run(1, "running")])), { status: "running", current: 0 }, "the job is running");
const gate1 = run(1, "completed", {
  ikeStage: wf.stages[0].id,
  status: "GATE",
  gate: "Approve the spec and the plan",
  results: [{ role: "Business Analyst", summary: "6 criteria", findings: [] }],
});
eq(states(j, [gate1])[0], "gate", "a stage that ended at its gate");
eq(jobProgress(j, jobStages(j, [gate1])), { status: "gate", current: 0 }, "the job waits for the user");
eq(jobStages(j, [gate1])[0].gate, "Approve the spec and the plan", "the gate's label");

// starting the next stage is the approval: the gate stage then counts as done
const build = run(2, "running");
eq(states(j, [build, gate1]).slice(0, 2), ["done", "running"], "the stage after the gate is running, the gate passed");
eq(jobProgress(j, jobStages(j, [build, gate1])), { status: "running", current: 1 }, "the job moved on");

// approving a gate without starting the next stage (it is a manual one) passes it too
eq(states(job({ approved: [wf.stages[0].id] }), [gate1])[0], "done", "an approved gate is passed");

// the newest run of a stage wins (a rerun after a rejection or a failure)
const failedRun = run(1, "failed");
const rerun = { ...gate1, id: "wf_9", updated: 5000 };
eq(states(j, [rerun, failedRun])[0], "gate", "the newest run of the stage is the one that counts");
eq(states(j, [failedRun])[0], "failed", "a run that failed");
eq(jobProgress(j, jobStages(j, [failedRun])).status, "failed", "a failed stage fails the job until it is run again");
eq(states(j, [run(1, "killed")])[0], "failed", "a killed run");
eq(states(j, [run(1, "stopped")])[0], "failed", "a run that went quiet without finishing");

// results by status: DEFECTS_LEFT needs the user, FAILED is a failure, DONE passes, a result with no status is not trusted
const verify = (r: unknown) => run(3, "completed", r);
eq(states(j, [verify({ status: "DEFECTS_LEFT", blockingLeft: 2 })])[2], "defects", "blocking findings left after the last fix round");
eq(
  jobProgress(j, jobStages(j, [gate1, run(2, "completed", { status: "DONE" }), verify({ status: "DEFECTS_LEFT" })])),
  { status: "gate", current: 2 },
  "defects left hold the job like a gate",
);
eq(states(j, [verify({ status: "FAILED" })])[2], "failed", "a step that returned nothing");
eq(states(j, [run(2, "completed", { status: "DONE" })])[1], "done", "a stage with no gate that finished");
eq(states(j, [run(2, "completed", { odd: true })])[1], "failed", "a result that is not ours");
eq(states(j, [run(2, "completed", undefined)])[1], "failed", "a completed run with no result");

// the manual stage is done when the user says so; it never has a run
const upToVerify = [gate1, run(2, "completed", { status: "DONE" }), run(3, "completed", { status: "GATE", gate: "Approve the result" })];
eq(states(j, upToVerify), ["done", "done", "gate", "manual", "pending"], "verify holds its gate");
const j2 = job({ manualDone: [wf.stages[3].id] });
eq(states(j2, upToVerify)[3], "manual-done", "the user did the live test");
eq(
  jobProgress(j, jobStages(j, [gate1, run(2, "completed", { status: "DONE" }), run(3, "completed", { status: "DONE" })])),
  { status: "ready", current: 3 },
  "the next stage is the manual one",
);

// the last stage ends at a gate; closing the job is the approval, and a closed job is closed
const allRuns = [
  run(1, "completed", { status: "GATE", gate: "g" }),
  run(2, "completed", { status: "DONE" }),
  run(3, "completed", { status: "DONE" }),
  run(5, "completed", { status: "GATE", gate: "Close the ticket" }),
];
const jDone = job({ manualDone: [wf.stages[3].id] });
eq(jobProgress(jDone, jobStages(jDone, allRuns)), { status: "gate", current: 4 }, "the last gate waits for the user to close the job");
eq(jobProgress({ ...jDone, closed: true }, jobStages({ ...jDone, closed: true }, allRuns)).status, "closed", "a closed job");

// the previous stage's result is what {{prev}} carries; a manual stage says so
const st = jobStages(j, [gate1]);
eq(prevResult(j, st, 0), "", "the first stage has no previous result");
eq(prevResult(j, st, 1).includes("6 criteria"), true, "the stage after reads the earlier one's findings");
eq(prevResult(j, st, 1).length <= 6100, true, "a long result is cut");
eq(
  prevResult(j2, jobStages(j2, upToVerify), 4).includes("(live test") || prevResult(j2, jobStages(j2, upToVerify), 4).length > 0,
  true,
  "after a manual stage there is a note, not nothing",
);
const huge = run(1, "completed", { status: "GATE", gate: "g", results: [{ role: "x", summary: "y".repeat(20000), findings: [] }] });
eq(prevResult(j, jobStages(j, [huge]), 1).length <= 6100, true, "a very long result is cut");

// the prompts: the script's path, one stage, stop after it, and no approval written for the user
const p = stagePrompt(say, j, 1, "/home/u/.iketerm/runs/a1b2c3/stage-2.js");
eq(
  p.includes("/home/u/.iketerm/runs/a1b2c3/stage-2.js") && p.includes("scriptPath") && p.includes("Build") && p.includes("a1b2c3"),
  true,
  "the prompt names the path, the stage and the job",
);
eq(/dừng/i.test(p) && /không duyệt gate thay tôi/i.test(p), true, "it tells Claude to stop and not to approve for the user");
eq(/từ chối scriptPath/.test(p) && /đừng đọc file bằng cách khác/.test(p), true, "if Workflow refuses the path, Claude stops instead of working around it");
eq(stagePrompt((k, v) => translate("en", k, v), j, 0, "/x.js").includes("scriptPath"), true, "in English too");
eq(rejectPrompt(say, j, 0).includes("Spec and plan") && rejectPrompt(say, j, 0).endsWith("Lý do: "), true, "a rejection leaves the reason to the user");
const m = manualPrompt(say, j, 3);
eq(
  m.includes("Live Tester") && m.includes("playwright") && m.includes("Live test"),
  true,
  "the manual stage's brief has the role's instruction and its MCP servers",
);
eq(m.includes("Đầu ra: test report with evidence") && m.includes("Xong khi: every criterion is walked live"), true, "and its outputs and done criteria");
const avoid = manualPrompt(say, { ...j, roles: j.roles.map((r) => (r.id === "tester" ? { ...r, avoidMcp: ["slack"] } : r)) }, 3);
eq(avoid.includes("MCP không dùng: slack"), true, "and the MCP servers it must not use");
const b = briefPrompt(say, { workflow: wf, roles: SEED_ROLES, agents: { ba: "product-analyst" }, task: "Add CSV", ticket: "TB-214" });
eq(
  b.includes("TB-214") && b.includes("Add CSV") && b.includes("product-analyst") && b.includes("Spec and plan") && b.includes("Close the ticket"),
  true,
  "the brief lists the stages, the bound agents and the gates",
);
eq(/không duyệt gate thay tôi/i.test(b), true, "the brief does not approve for the user");

// the buttons a job offers, by where it stands
const acts = (j: Job, runs: ReturnType<typeof run>[]) => {
  const st = jobStages(j, runs);
  return jobActions(say, j, st, jobProgress(j, st)).map((a) => [a.label, a.do.type, "stage" in a.do ? a.do.stage : null]);
};
eq(acts(j, []), [["Chạy giai đoạn 1…", "run", 0]], "a fresh job: run the first stage");
eq(acts(j, [run(1, "running")]), [], "a stage that is running offers nothing");
eq(
  acts(j, [gate1]),
  [
    ["Duyệt, chạy giai đoạn 2…", "run", 1],
    ["Từ chối…", "reject", 0],
  ],
  "a gate before an automatic stage: approve by running it, or reject",
);
eq(acts(j, [failedRun]), [["Chạy lại giai đoạn 1…", "run", 0]], "a failed stage can be run again");
eq(
  acts(j, [gate1, run(2, "completed", { status: "DONE" }), verify({ status: "DEFECTS_LEFT" })]).map((a) => a[1]),
  ["ask", "approve", "run", "reject"],
  "defects left before a manual stage: ask Claude, do it myself, run the stage again, or reject",
);
eq(
  acts(j, upToVerify),
  [
    ["Duyệt, nhờ tab Claude làm giai đoạn 4…", "ask", 3],
    ["Duyệt, tôi tự làm giai đoạn 4", "approve", 2],
    ["Từ chối…", "reject", 2],
  ],
  "a gate before a manual stage",
);
eq(
  acts(j2, [gate1, run(2, "completed", { status: "DONE" }), run(3, "completed", { status: "DONE" })]),
  [["Chạy giai đoạn 5…", "run", 4]],
  "after the manual stage: the next automatic stage",
);
eq(
  acts(j, [gate1, run(2, "completed", { status: "DONE" }), run(3, "completed", { status: "DONE" })]),
  [
    ["Nhờ tab Claude làm giai đoạn 4…", "ask", 3],
    ["Đánh dấu giai đoạn 4 xong", "manual-done", 3],
  ],
  "a manual stage is next: ask Claude or mark it done",
);
eq(
  acts(jDone, allRuns),
  [
    ["Duyệt, đóng job", "close", null],
    ["Từ chối…", "reject", 4],
  ],
  "the last gate: approve by closing the job",
);
eq(acts({ ...jDone, closed: true }, allRuns), [], "a closed job offers nothing");

// skills: a job keeps the skills of the roles it uses; a manual stage's prompt and a brief carry the text of each role's skills
const withSk = newJob({
  id: "sk1",
  workflow: wf,
  roles: SEED_ROLES,
  agents: {},
  repo: "/r/app",
  cwd: null,
  task: "t",
  ticket: "",
  at: 1,
  roleSkills: {
    dev: [{ scope: "iketerm", name: "export-csv" }],
    tester: [{ scope: "repo", name: "e2e" }],
    "not-used": [{ scope: "global", name: "x" }],
    qa: [],
  },
});
eq(Object.keys(withSk.roleSkills!).sort(), ["dev", "tester"], "only roles the workflow uses, and only those with skills");
const sk = (id: string) => (id === "tester" ? [{ name: "e2e", scope: "repo" as const, text: "Walk the checkout." }] : []);
const manual = manualPrompt(say, withSk, 3, sk);
eq(
  manual.includes("Skill của role (đọc và làm theo khi hợp):\n  ### e2e (repo)\n  Walk the checkout."),
  true,
  "the manual stage's prompt carries the tester's skill",
);
eq(manualPrompt(say, withSk, 3).includes("Skill của role"), false, "no skills, no block");
const brief = briefPrompt(say, { workflow: wf, roles: SEED_ROLES, agents: {}, task: "t", ticket: "", skillsFor: sk });
eq(brief.includes("### e2e (repo)") && brief.split("### e2e").length === 2, true, "the brief carries it once, under its role");
const at = { cwd: "/r/app", tabSeq: 3 } as Job;
eq(jobInTab(at, { cwd: "/r/app", seq: 3 }), true, "a job finds the tab that ran it");
eq(jobInTab(at, { cwd: "/r/app", seq: 4 }), false, "another tab in the same folder is not the job's");
eq(jobInTab(at, { cwd: "/w/x", seq: 3 }), false, "same seq, other folder: not the job's");
eq(jobInTab({ cwd: "/w/t1" } as Job, { cwd: "/w/t1", seq: 9 }), true, "a job without a tab (own worktree) finds a tab by folder");
eq(jobInTab({ cwd: null } as Job, { cwd: null, seq: 1 }), false, "no folder, no tab");

// a saved list holds only jobs the pages can read: one with no workflow or no roles crashed the Agents view
eq(isJob(j), true, "a job made by the app is a job");
eq(isJob(JSON.parse(JSON.stringify(j))), true, "and after a round trip through the file");
for (const [what, v] of [
  ["null", null],
  ["an id only", { id: "j" }],
  ["no workflow", { ...j, workflow: undefined }],
  ["stages not a list", { ...j, workflow: { ...j.workflow, stages: "x" } }],
  ["a stage without steps", { ...j, workflow: { ...j.workflow, stages: [{ id: "s", name: "S" }] } }],
  ["no roles", { ...j, roles: undefined }],
  ["no approved list", { ...j, approved: undefined }],
] as [string, unknown][])
  eq(isJob(v), false, `not a job: ${what}`);
console.log("jobs ok");
