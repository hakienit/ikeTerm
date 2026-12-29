// Run: node --experimental-strip-types src/lib/gates.check.ts
import { activeGate, fillTemplate, pathGet, ruleMatches, type GateRule } from "./gates.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

const result = { stage: "gate1", status: "GATE1", plan: { title: "CSV", summary: "3 files, HIGH", files: ["a.ts", "b.ts"] }, revision: 0, ok: false };
eq(pathGet(result, "status"), "GATE1", "a top-level field");
eq(pathGet(result, "plan.title"), "CSV", "a nested field");
eq(pathGet(result, "plan.files.1"), "b.ts", "an array index");
eq(pathGet(result, "plan.nope.deeper"), undefined, "a missing path is undefined, not an error");
eq(pathGet(null, "a"), undefined, "no result");

const rule = (over: Partial<GateRule> = {}): GateRule => ({
  id: "r1",
  repo: "/r/demo",
  workflow: "demo-run",
  label: "Chờ duyệt kế hoạch",
  field: "status",
  equals: "GATE1",
  show: "plan.summary",
  actions: [
    { label: "Duyệt", prompt: 'duyệt plan. Chạy lại {{workflow}} với gate1="approved" cho run {{runId}} ({{result.plan.title}}).' },
    { label: "Từ chối", prompt: "Từ chối run {{runId}}. Lý do: " },
  ],
  ...over,
});
eq(ruleMatches(rule(), "/r/demo", "demo-run", result), true, "repo, workflow and field match");
eq(ruleMatches(rule(), "/r/other", "demo-run", result), false, "another repo does not match a repo rule");
eq(ruleMatches(rule({ repo: null }), "/r/other", "demo-run", result), true, "a rule for every repo matches any repo");
eq(ruleMatches(rule(), "/r/demo", "demo-plan", result), false, "another workflow does not match");
eq(ruleMatches(rule({ equals: "NEEDS_PM" }), "/r/demo", "demo-run", result), false, "another value does not match");
eq(ruleMatches(rule({ field: "revision", equals: "0" }), "/r/demo", "demo-run", result), true, "numbers compare as text");
eq(ruleMatches(rule({ field: "ok", equals: "false" }), "/r/demo", "demo-run", result), true, "booleans compare as text");
eq(ruleMatches(rule({ field: "missing", equals: "x" }), "/r/demo", "demo-run", result), false, "a missing field never matches");

eq(
  fillTemplate("run {{runId}} of {{workflow}}: {{result.plan.title}} / {{result.nope}} / {{result.plan.files}}", {
    runId: "wf_1",
    workflow: "demo-run",
    result,
  }),
  'run wf_1 of demo-run: CSV /  / ["a.ts","b.ts"]',
  "variables fill in; a missing one is empty; an object is shown as JSON",
);

const run = (over = {}) => ({ id: "wf_1", name: "demo-run", status: "completed", updated: 1000, result, ...over });
const view = (runs: ReturnType<typeof run>[], last: number | null, rules = [rule()]) => activeGate(rules, "/r/demo", runs, last);
const g = view([run()], 500)!;
eq([g.rule.label, g.shown, g.runId, g.actions.map((a) => a.label)], ["Chờ duyệt kế hoạch", "3 files, HIGH", "wf_1", ["Duyệt", "Từ chối"]], "an open gate");
eq(g.actions[0].prompt, 'duyệt plan. Chạy lại demo-run với gate1="approved" cho run wf_1 (CSV).', "the prompt is filled");
eq(view([run()], null) !== null, true, "no prompt read yet: the gate holds");
eq(view([run()], 1000) !== null, true, "a prompt at the very time the run ended is the one that started it");
eq(view([run()], 1500), null, "a prompt after the run ended answers the gate");
eq(view([run({ id: "wf_2", name: "demo-plan", result: { status: "x" } }), run()], 500), null, "only the newest run can hold a gate");
eq(view([run({ status: "running" })], 500), null, "a run still going holds no gate");
eq(view([run({ status: "failed", result: null })], 500), null, "a failed run holds no gate");
eq(view([run({ result: null })], 500), null, "a run with no result holds no gate");
eq(view([], 500), null, "no runs");
eq(view([run()], 500, []), null, "no rules: the run is simply done");
eq(view([run()], 500, [rule({ id: "a", equals: "OTHER" }), rule({ id: "b", label: "second" })])!.rule.id, "b", "the first matching rule wins");
eq(
  view([run()], 500, [rule({ id: "any", repo: null, label: "any repo" }), rule({ id: "mine" })])!.rule.id,
  "mine",
  "a rule for this repo outranks one for every repo",
);
eq(view([run()], 500, [rule({ actions: [] })])!.actions, [], "a rule without buttons still marks the gate");
console.log("gates ok");
