// Run: node --experimental-strip-types src/lib/skillPrompt.check.ts
import { jobStages, newJob, type Job } from "./jobs.ts";
import { stageName } from "./stageScript.ts";
import { SEED_ROLES, SEED_WORKFLOWS } from "./frameworkSeed.ts";
import { skillPrompt, skillSources, withSkill } from "./skillPrompt.ts";
import { translate } from "./translate.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const say = (k: string, p?: Record<string, string | number>) => translate("vi", k, p);
const wf = SEED_WORKFLOWS.find((w) => w.id === "feature-delivery")!;
const job = (over: Partial<Job> = {}, id = "a1b2c3"): Job => ({
  ...newJob({ id, workflow: wf, roles: SEED_ROLES, agents: {}, repo: "/r/app", cwd: "/w", task: "Add CSV export", ticket: "TB-214", at: 1 }),
  ...over,
});
const run = {
  id: "wf1",
  name: stageName("a1b2c3", 1),
  status: "completed",
  updated: 2,
  result: { status: "DONE", trace: { mr: "482" }, results: [{ role: "Developer", summary: "added the export button keeping the filters", findings: [] }] },
};
const j = job({
  incidents: [
    { kind: "live-failed", at: 1 },
    { kind: "stage-failed", at: 2, stage: wf.stages[2].id, run: "x" },
    { kind: "stage-failed", at: 3, stage: wf.stages[2].id, run: "y" },
  ],
});
const stages = jobStages(j, [run]);

// the prompt proposes first, writes only after approval, and never in the repo
const g = skillPrompt(say, { place: "global", iketermDir: "/data/skills", job: j, stages });
eq(g.includes("CHƯA ghi file"), true, "no file yet");
eq(g.includes("chờ tôi duyệt"), true, "waits for the user");
eq(g.includes("~/.claude/skills/<tên>/SKILL.md"), true, "global: the global folder");
eq(g.includes("/data/skills"), false, "global: not ikeTerm's folder");
eq(g.includes("Không ghi vào thư mục repo, không commit, không push."), true, "never in the repo, no commit, no push");
const own = skillPrompt(say, { place: "iketerm", iketermDir: "/data/skills", job: null, stages: [] });
eq(own.includes("/data/skills/<tên>/SKILL.md") && !own.includes("~/.claude"), true, "ikeTerm's library: its own folder");
eq(own.includes("Nguồn:"), false, "no job: no source lines");
eq(own.includes("trong tab này"), true, "a tab's work");

// the job's facts: ticket and MR, the task, what a stage reported, and what went wrong, each trouble once
eq(g.includes("job a1b2c3, ticket TB-214, MR !482"), true, "ticket and merge request");
eq(g.includes("Việc: Add CSV export"), true, "the task");
eq(g.includes("added the export button keeping the filters"), true, "a stage's report");
eq(g.includes("giai đoạn “Verify” chạy lỗi hoặc còn lỗi nặng") && g.split("chạy lỗi").length === 2, true, "the failed stage is named once");
eq(g.includes("test live không đạt"), true, "the failed live test");
eq(skillPrompt(say, { place: "global", iketermDir: "", job: job(), stages: [] }).includes("Lỗi đã gặp"), false, "no trouble: no line about it");

// long reports are cut
const long = { ...run, result: { status: "DONE", results: Array.from({ length: 30 }, (_, i) => ({ role: "Dev", summary: `step ${i} ${"x".repeat(150)}` })) } };
eq(
  skillPrompt(say, { place: "global", iketermDir: "", job: job(), stages: jobStages(job(), [long]) }).length < 2600,
  true,
  "the source is cut to a size a prompt can hold",
);

// the link between a job and a skill
const a = withSkill(job(), { name: "export-csv", place: "global", at: 5 });
const b = job({ ...a });
eq(withSkill(b, { name: "export-csv", place: "global", at: 9 }).skills, a.skills, "linked once");
eq(withSkill(b, { name: "export-csv", place: "iketerm", at: 9 }).skills!.length, 2, "the same name in another library is another skill");
eq(
  [
    ...skillSources(
      [b, job({ skills: [{ name: "export-csv", place: "global", at: 1 }] }, "zz9"), job({ skills: [{ name: "other", place: "iketerm", at: 1 }] }, "yy8")],
      "global",
    ),
  ],
  [["export-csv", ["a1b2c3", "zz9"]]],
  "sources of a library's skills",
);
console.log("skillPrompt ok");
