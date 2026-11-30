// Run: node --experimental-strip-types src/lib/stageScript.check.ts
import { stageName, stageScript, type StageContext } from "./stageScript.ts";
import { SEED_ROLES, SEED_WORKFLOWS } from "./frameworkSeed.ts";
import type { FrameworkWorkflow, Role } from "./framework.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

type Call = { prompt: string; opts: any };
/** Runs a generated script with fake Workflow globals; `answer` decides what each agent returns. */
async function run(source: string, answer: (call: Call, n: number) => any) {
  const calls: Call[] = [];
  const phases: string[] = [];
  const logs: string[] = [];
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const body = source.replace("export const meta", "const meta");
  const fn = new AsyncFunction("agent", "parallel", "phase", "log", "args", body);
  const result = await fn(
    async (prompt: string, opts: any) => {
      calls.push({ prompt, opts });
      return answer({ prompt, opts }, calls.length - 1);
    },
    async (thunks: (() => Promise<any>)[]) => Promise.all(thunks.map((t) => t().catch(() => null))),
    (t: string) => phases.push(t),
    (m: string) => logs.push(m),
    undefined,
  );
  return { result, calls, phases, logs };
}
const meta = (source: string) =>
  JSON.parse(source.slice(source.indexOf("{", source.indexOf("export const meta")), source.indexOf("};", source.indexOf("export const meta")) + 1));

const roles: Role[] = SEED_ROLES;
const wf: FrameworkWorkflow = SEED_WORKFLOWS.find((w) => w.id === "feature-delivery")!;
const ctx = (over: Partial<StageContext> = {}): StageContext => ({
  job: "a1b2c3",
  task: "Add CSV export",
  ticket: "TB-214",
  prev: "",
  roles,
  agentFor: () => null,
  ...over,
});

// the file is a Workflow script: a literal meta named for the job and stage, with the stage as its one phase
const spec = stageScript(wf, 0, ctx());
eq(
  meta(spec),
  {
    name: "ike-a1b2c3-1",
    description: `${wf.name}: ${wf.stages[0].name}`,
    phases: [{ title: "Spec and plan", detail: "Business Analyst, Solution Architect" }],
  },
  "the meta is a pure literal named for the job and stage",
);
eq(stageName("a1b2c3", 1), "ike-a1b2c3-2", "the run name is how a job finds its run");

// a sequence of steps runs in order; unbound roles carry their own model and effort, in the prompt too
const a = await run(spec, () => ({ summary: "ok", findings: [] }));
eq(a.phases, ["Spec and plan"], "one phase, named for the stage");
eq(a.calls.length, 2, "one agent per step");
eq(a.calls[0].prompt.includes("You are the Business Analyst"), true, "the role's instruction leads the prompt");
eq(a.calls[0].prompt.includes("Add CSV export") && a.calls[0].prompt.includes("TB-214"), true, "the task and ticket are filled in");
eq(a.calls[1].prompt.includes("Business Analyst"), false, "the second step is the architect");
eq(a.calls[0].opts.agentType, undefined, "an unbound role has no agent type");
eq([a.calls[0].opts.model, a.calls[0].opts.effort], ["sonnet", "high"], "an unbound role's own model and effort");
eq(a.calls[0].opts.schema.required, ["summary", "findings"], "every step returns a summary and findings");
eq(a.calls[0].opts.phase, "Spec and plan", "agents are grouped under the stage's phase");
eq(
  [a.result.ikeJob, a.result.ikeStage, a.result.status, a.result.gate, a.result.rounds, a.result.blockingLeft],
  ["a1b2c3", wf.stages[0].id, "GATE", "Approve the spec and the plan", 0, 0],
  "a stage with a gate ends at GATE",
);
eq(
  a.result.results.map((r: any) => r.role),
  ["Business Analyst", "Solution Architect"],
  "results are by role",
);

// the trace: steps may report branch, commit, mr and liveTest; the stage result carries them merged, flat at the top
const traced = await run(spec, (_c, n) => ({
  summary: "ok",
  findings: [],
  ...(n === 1 ? { trace: { branch: "feat/csv", commit: "9f3c2ab" } } : { trace: { mr: "482" } }),
}));
eq(
  Object.fromEntries(Object.entries(traced.result.trace).sort()),
  { branch: "feat/csv", commit: "9f3c2ab", mr: "482" },
  "the trace of the steps is merged into the result",
);
eq(traced.calls[0].prompt.includes("return them in trace"), true, "the prompt asks for the trace");
eq(Object.keys(traced.calls[0].opts.schema.properties.trace.properties), ["branch", "commit", "mr", "liveTest", "report"], "the trace schema");
eq((await run(spec, () => ({ summary: "ok", findings: [] }))).result.trace, {}, "no trace reported: an empty one");

// the skills of a role are put into the prompt of each step that runs it (and of the fixer), nowhere else
const skilled = await run(
  stageScript(wf, 2, ctx({ skillsFor: (id) => (id === "dev" ? [{ name: "export-csv", scope: "iketerm", text: "Always keep the filters." }] : []) })),
  ({ prompt }) => ({ summary: prompt.includes("Fix these findings") ? "fixed" : "ok", findings: [] }),
);
eq(
  skilled.calls.every((c: any) => !c.prompt.includes("Always keep the filters.")),
  true,
  "the steps of QA, reviewer and security carry no skill",
);
const fixed2 = await run(
  stageScript(wf, 2, ctx({ skillsFor: (id) => (id === "dev" ? [{ name: "export-csv", scope: "iketerm", text: "Always keep the filters." }] : []) })),
  ({ prompt }) =>
    prompt.includes("Fix these findings") ? { summary: "fixed", findings: [] } : { summary: "bad", findings: [{ severity: "blocker", text: "broken" }] },
);
const fixCall = fixed2.calls.find((c: any) => c.prompt.includes("Fix these findings"))!;
eq(
  fixCall.prompt.includes("Skills for this role") && fixCall.prompt.includes("### export-csv (iketerm)\nAlways keep the filters."),
  true,
  "the fixer's step carries its role's skills",
);
const build = await run(stageScript(wf, 1, ctx({ skillsFor: () => [{ name: "export-csv", scope: "global", text: 'Say "hi" `x` ${y}' }] })), () => ({
  summary: "ok",
  findings: [],
}));
eq(build.calls[0].prompt.includes('### export-csv (global)\nSay "hi" `x` ${y}'), true, "a skill's text reaches the prompt as data, quotes and all");
eq(
  (await run(stageScript(wf, 1, ctx()), () => ({ summary: "ok", findings: [] }))).calls[0].prompt.includes("Skills for this role"),
  false,
  "no skills: no block",
);

// a bound role runs as the repo's agent, which keeps its own model and effort; the role's instruction is still added
const bound = await run(stageScript(wf, 0, ctx({ agentFor: (id) => (id === "ba" ? "product-analyst" : null) })), () => ({ summary: "ok", findings: [] }));
eq(
  [bound.calls[0].opts.agentType, bound.calls[0].opts.model, bound.calls[0].opts.effort],
  ["product-analyst", undefined, undefined],
  "a bound role: the repo agent, no model or effort of ours",
);
eq(bound.calls[0].prompt.includes("You are the Business Analyst"), true, "the instruction is appended for a bound role too");
eq(bound.calls[1].opts.agentType, undefined, "the other role stays unbound");

// the previous stage's result reaches {{prev}}
const withPrev = await run(stageScript(wf, 1, ctx({ prev: "PLAN: 3 files" })), () => ({ summary: "ok", findings: [] }));
eq(withPrev.calls[0].prompt.includes("PLAN: 3 files"), true, "{{prev}} is the earlier stage's result");
eq(withPrev.result.status, "DONE", "a stage with no gate ends at DONE");

// MCP hints go into the prompt
const tester = SEED_WORKFLOWS.find((w) => w.id === "feature-delivery")!.stages[3];
eq(tester.mode, "manual", "the live test is the user's stage in the shipped workflow");
const mcpWf: FrameworkWorkflow = { ...wf, stages: [{ ...wf.stages[1], steps: [{ id: "s", role: "tester", task: "go" }] }] };
const mcp = await run(stageScript(mcpWf, 0, ctx()), () => ({ summary: "ok", findings: [] }));
eq(mcp.calls[0].prompt.includes("playwright") && mcp.calls[0].prompt.includes("claude-in-chrome"), true, "the role's MCP servers are named");
eq(
  mcp.calls[0].prompt.includes("Inputs you get: spec, environment URL, test accounts") &&
    mcp.calls[0].prompt.includes("Outputs you give: test report with evidence") &&
    mcp.calls[0].prompt.includes("Done when: every criterion is walked live"),
  true,
  "the role's inputs, outputs and done criteria are in the prompt",
);

// parallel steps start together
const verify = wf.stages[2];
const par = await run(stageScript(wf, 2, ctx()), () => ({ summary: "ok", findings: [] }));
eq(verify.arrangement, "parallel", "verify runs its steps at once");
eq(par.calls.length, 3, "all three checks ran");
eq(par.result.status, "GATE", "verify ends at its gate");

// a fix loop: blocker findings go to the fixer, and the checks run again; it stops once they are gone
let round = 0;
const fixed = await run(stageScript(wf, 2, ctx()), ({ prompt }) => {
  if (prompt.includes("Fix these findings")) return { summary: "fixed", findings: [] };
  if (prompt.includes("check round")) return { summary: "ok", findings: [] };
  round += 1;
  return {
    summary: "bad",
    findings: [
      { severity: "high", text: "null deref in export" },
      { severity: "low", text: "naming" },
    ],
  };
});
eq(fixed.calls.filter((c) => c.prompt.includes("Fix these findings")).length, 1, "the fixer ran once");
eq(fixed.calls.find((c) => c.prompt.includes("Fix these findings"))!.prompt.includes("null deref in export"), true, "the fixer gets the blocking findings");
eq(fixed.calls.find((c) => c.prompt.includes("Fix these findings"))!.prompt.includes("naming"), false, "low findings do not block");
eq([fixed.result.status, fixed.result.rounds, fixed.result.blockingLeft], ["GATE", 1, 0], "fixed after one round");
eq(fixed.calls.find((c) => c.prompt.includes("Fix these findings"))!.opts.label, "fix 1", "the fix agent is labelled by round");

// the loop is bounded: findings that never go away end at DEFECTS_LEFT after the last round
const stuck = await run(stageScript(wf, 2, ctx()), ({ prompt }) =>
  prompt.includes("Fix these findings") ? { summary: "tried", findings: [] } : { summary: "bad", findings: [{ severity: "blocker", text: "still broken" }] },
);
eq([stuck.result.status, stuck.result.rounds, stuck.result.blockingLeft > 0], ["DEFECTS_LEFT", 2, true], "two rounds, then DEFECTS_LEFT even with a gate");

// an agent that died is a failed stage, not a quiet pass
const dead = await run(stageScript(wf, 0, ctx()), (_c, n) => (n === 1 ? null : { summary: "ok", findings: [] }));
eq(dead.result.status, "FAILED", "a step with no result fails the stage");

// text with quotes, backslashes and line breaks survives into the script
const odd = await run(stageScript(wf, 0, ctx({ task: 'say "hi" \\ and\nnew line `tick` ${x}' })), () => ({ summary: "ok", findings: [] }));
eq(odd.calls[0].prompt.includes('say "hi" \\ and\nnew line `tick` ${x}'), true, "odd characters in the task are kept");

// every stage of every shipped workflow generates a script that parses
for (const w of SEED_WORKFLOWS) for (let i = 0; i < w.stages.length; i++) await run(stageScript(w, i, ctx()), () => ({ summary: "ok", findings: [] }));
console.log("stageScript ok");
