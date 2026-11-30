// Run: node --experimental-strip-types src/lib/framework.check.ts
import {
  bindingFor,
  closeViaFor,
  mergeSeed,
  suggestAgent,
  workflowProblems,
  nameTaken,
  unknownVars,
  copyName,
  mergeFramework,
  readBundle,
  isFramework,
  type Framework,
  type Role,
  type FrameworkWorkflow,
} from "./framework.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

const role = (id: string, over: Partial<Role> = {}): Role => ({
  id,
  name: id,
  summary: "",
  instruction: "",
  mcp: [],
  avoidMcp: [],
  inputs: "",
  outputs: "",
  done: "",
  keys: [id],
  ...over,
});

// suggestions by name: the repo's own agent names differ (qa-engineer, hba-qa-engineer, les-qa, code-reviewer)
const agents = [
  "backend-engineer",
  "code-reviewer",
  "frontend-engineer",
  "hba-qa-engineer",
  "les-qa",
  "product-analyst",
  "qa-engineer",
  "security-reviewer",
  "solution-architect",
];
eq(suggestAgent(role("qa", { keys: ["qa", "quality"] }), agents), "les-qa", "the shortest name among the best matches");
eq(
  suggestAgent(
    role("qa", { keys: ["qa"] }),
    agents.filter((x) => x !== "les-qa"),
  ),
  "qa-engineer",
  "in one repo's own agents: qa-engineer is shorter than hba-qa-engineer",
);
eq(
  suggestAgent(role("review", { keys: ["review"] }), agents),
  "code-reviewer",
  "a review role finds the reviewer (shortest of code-reviewer, security-reviewer)",
);
eq(suggestAgent(role("sa", { keys: ["architect"] }), agents), "solution-architect", "an architect role");
eq(suggestAgent(role("ba", { keys: ["analyst", "business"] }), agents), "product-analyst", "a BA role");
eq(suggestAgent(role("tester", { keys: ["tester"] }), agents), null, "no match, no suggestion");
eq(suggestAgent(role("qa", { keys: ["qa"] }), ["les-qa", "hba-qa-engineer"]), "les-qa", "shorter wins");
eq(suggestAgent(role("dev", { keys: ["frontend", "backend"] }), agents), "backend-engineer", "equal matches and length: the first by name");
eq(suggestAgent(role("qa", { keys: ["qa", "engineer"] }), ["qa-engineer", "backend-engineer"]), "qa-engineer", "more keys held wins over a shorter name");
// a key matches a word of the name, not any piece of it: "dev" must not find "devops-engineer", nor "engineer" every engineer
eq(suggestAgent(role("dev", { keys: ["dev"] }), ["devops-engineer"]), null, "a short key matches whole words only");
eq(suggestAgent(role("qa", { keys: ["qa"] }), ["aqa-tool"]), null, "qa is not inside aqa");
eq(
  suggestAgent(role("dev", { keys: ["developer", "frontend", "backend"] }), ["qa-engineer", "devops-engineer", "frontend-engineer"]),
  "frontend-engineer",
  "the Developer role finds the developer, not QA or DevOps",
);
eq(suggestAgent(role("x", { keys: [] }), agents), null, "no keys");
eq(suggestAgent(role("qa", { keys: ["qa"] }), []), null, "a repo without agents");

const fw: Framework = {
  version: 1,
  roles: [],
  workflows: [],
  bindings: [
    { repo: "/r/a", role: "qa", agent: "qa-engineer" },
    { repo: "/r/b", role: "qa", agent: "les-qa" },
  ],
};
eq(bindingFor(fw, "/r/a", "qa"), "qa-engineer", "a repo's binding");
eq(bindingFor(fw, "/r/b", "qa"), "les-qa", "another repo, another agent");
eq(bindingFor(fw, "/r/c", "qa"), null, "unbound");

const roles = [role("ba"), role("dev"), role("qa")];
const wf = (stages: FrameworkWorkflow["stages"], over: Partial<FrameworkWorkflow> = {}): FrameworkWorkflow => ({
  id: "w",
  name: "W",
  description: "",
  stages,
  ...over,
});
const stage = (over: Partial<FrameworkWorkflow["stages"][0]> = {}) => ({
  id: "s1",
  name: "Build",
  arrangement: "sequence" as const,
  mode: "auto" as const,
  steps: [{ id: "p1", role: "dev", task: "do it" }],
  fixLoop: null,
  gate: "",
  ...over,
});
eq(workflowProblems(wf([stage()]), roles), [], "a sound workflow");
eq(workflowProblems(wf([]), roles).length, 1, "no stages");
eq(workflowProblems(wf([stage()], { name: " " }), roles).length, 1, "no name");
eq(workflowProblems(wf([stage({ steps: [] })]), roles).length, 1, "a stage without steps");
eq(workflowProblems(wf([stage({ steps: [{ id: "p", role: "ghost", task: "x" }] })]), roles).length, 1, "a step names a role that does not exist");
eq(workflowProblems(wf([stage({ name: "A" }), stage({ id: "s2", name: "a" })]), roles).length, 1, "two stages with one name");
eq(workflowProblems(wf([stage({ fixLoop: { fixer: "ghost", max: 2 } })]), roles).length, 1, "a fix loop with an unknown fixer");
eq(workflowProblems(wf([stage({ fixLoop: { fixer: "dev", max: 0 } })]), roles).length, 1, "a fix loop of zero rounds");
eq(workflowProblems(wf([stage({ fixLoop: { fixer: "dev", max: 9 } })]), roles).length, 1, "a fix loop over five rounds");
eq(workflowProblems(wf([stage({ steps: [{ id: "p", role: "dev", task: " " }] })]), roles).length, 1, "a step without a task");
eq(
  workflowProblems(wf([stage({ fixLoop: { fixer: "dev", max: 2 }, steps: [{ id: "p", role: "qa", task: "x" }] })]), roles),
  [],
  "a fix loop with a known fixer",
);

// a name another workflow has (case and spaces aside) is taken; the workflow's own name is not
const others = [wf([stage()], { id: "a", name: "Bug fix" }), wf([stage()], { id: "b", name: "Release" })];
eq(nameTaken({ id: "new", name: "  bug FIX " }, others), true, "another workflow's name, other case and spaces");
eq(nameTaken({ id: "a", name: "Bug fix" }, others), false, "its own name");
eq(nameTaken({ id: "new", name: "Hotfix" }, others), false, "a free name");
eq(nameTaken({ id: "new", name: " " }, others), false, "no name is a different problem");
eq(unknownVars("Fix {{task}} from {{ticket}} after {{prev}}"), [], "the three known variables");
eq(unknownVars("Do {{taks}} and {{ Ticket }}, again {{taks}}"), ["{{taks}}", "{{ Ticket }}"], "typos, each once");
eq(unknownVars("a { single } brace and {{}}"), [], "no name, no variable");
eq(copyName("Bug fix", others), "Bug fix (2)", "the first copy");
eq(copyName("Bug fix", [...others, { name: "bug fix (2)" }]), "Bug fix (3)", "the next free number, case aside");

// the built-in set is merged without touching what the user changed or added, and a deleted built-in comes back on request
const seed = {
  roles: [role("ba", { builtin: true, instruction: "seed ba" }), role("qa", { builtin: true, instruction: "seed qa" })],
  workflows: [wf([stage()], { id: "feature", builtin: true })],
};
const mine: Framework = { version: 1, roles: [role("ba", { builtin: true, instruction: "mine" }), role("custom")], workflows: [], bindings: [] };
const merged = mergeSeed(mine, seed);
eq(
  merged.roles.map((r) => [r.id, r.instruction]),
  [
    ["ba", "mine"],
    ["custom", ""],
    ["qa", "seed qa"],
  ],
  "the user's edit stays, the missing built-in role is restored",
);
eq(
  merged.workflows.map((w) => w.id),
  ["feature"],
  "a missing built-in workflow is restored",
);
eq(mergeSeed(merged, seed).roles.length, 3, "merging twice adds nothing");
console.log("framework ok");

// the shipped set is sound: every workflow runs as written and uses only roles that ship
import { SEED_ROLES, SEED_WORKFLOWS } from "./frameworkSeed.ts";
eq(new Set(SEED_ROLES.map((r) => r.id)).size, SEED_ROLES.length, "role ids are unique");
eq(new Set(SEED_WORKFLOWS.map((w) => w.id)).size, SEED_WORKFLOWS.length, "workflow ids are unique");
eq(SEED_WORKFLOWS.length >= 5, true, "at least five workflows ship");
eq(
  SEED_ROLES.filter((r) => r.keys.length === 0 || r.instruction.trim() === "" || r.done.trim() === "").map((r) => r.id),
  [],
  "every role has keys, an instruction and a done criterion",
);
for (const w of SEED_WORKFLOWS) eq(workflowProblems(w, SEED_ROLES), [], `workflow ${w.id} is sound`);
const stageIds = SEED_WORKFLOWS.flatMap((w) => w.stages.map((s) => s.id));
eq(new Set(stageIds).size, stageIds.length, "stage ids are unique across workflows");
const stepIds = SEED_WORKFLOWS.flatMap((w) => w.stages.flatMap((s) => s.steps.map((p) => p.id)));
eq(new Set(stepIds).size, stepIds.length, "step ids are unique across workflows");
const usedRoles = new Set(SEED_WORKFLOWS.flatMap((w) => w.stages.flatMap((s) => [...s.steps.map((p) => p.role), ...(s.fixLoop ? [s.fixLoop.fixer] : [])])));
eq(
  [...usedRoles].every((id) => SEED_ROLES.some((r) => r.id === id)),
  true,
  "every role a workflow uses ships",
);
const feature = SEED_WORKFLOWS.find((w) => w.id === "feature-delivery")!;
eq(feature.stages.map((s) => s.gate).filter(Boolean).length >= 2, true, "the delivery workflow has human gates");
eq(
  feature.stages.some((s) => s.fixLoop !== null),
  true,
  "the delivery workflow has a fix loop",
);
eq(
  [closeViaFor({}, "/r/a"), closeViaFor({ closeVia: { "/r/a": "integration" } }, "/r/a"), closeViaFor({ closeVia: { "/r/a": "integration" } }, "/r/b")],
  ["claude", "integration", "claude"],
  "how a repo closes tickets: the Claude tab unless the user chose otherwise",
);
console.log("framework seed ok");

// import: a file merged into the framework, the file winning for the same id
{
  const wfA = { id: "a", name: "A", description: "", stages: [] };
  const cur: Framework = { version: 1, roles: [role("qa"), role("dev")], workflows: [wfA], bindings: [{ repo: "/r", role: "qa", agent: "x" }] };
  const inc: Framework = {
    version: 1,
    roles: [role("qa", { name: "QA new" }), role("sec")],
    workflows: [{ ...wfA, id: "b", name: "B" }],
    bindings: [
      { repo: "/r", role: "qa", agent: "y" },
      { repo: "/r", role: "sec", agent: "z" },
    ],
  };
  const m = mergeFramework(cur, inc);
  eq(
    m.roles.map((r) => [r.id, r.name]),
    [
      ["qa", "QA new"],
      ["dev", "dev"],
      ["sec", "sec"],
    ],
    "same id: the file's; others kept and added",
  );
  eq(
    m.workflows.map((w) => w.id),
    ["a", "b"],
    "workflows added",
  );
  eq(
    m.bindings,
    [
      { repo: "/r", role: "qa", agent: "y" },
      { repo: "/r", role: "sec", agent: "z" },
    ],
    "a binding of the same repo and role: the file's",
  );
  eq(readBundle(JSON.stringify({ kind: "iketerm-framework", version: 1, framework: inc, gateRules: [] }))?.framework.roles.length, 2, "a bundle reads");
  eq(readBundle("{}"), null, "not a bundle");
  eq(
    readBundle(JSON.stringify({ kind: "iketerm-framework", version: 1, framework: { ...inc, workflows: [{ id: "w", name: "W" }] }, gateRules: [] })),
    null,
    "a workflow without stages is refused",
  );
  eq(
    readBundle(JSON.stringify({ kind: "iketerm-framework", version: 1, framework: { version: 1, roles: "x" }, gateRules: [] })),
    null,
    "a damaged framework is refused",
  );
}

// the file the app loads at start is checked as deeply as an imported one: a role with no mcp list crashed the Framework page
{
  const role = { id: "a", name: "A", summary: "", instruction: "", mcp: [], avoidMcp: [], keys: [], inputs: "", outputs: "" };
  const step = { id: "p", role: "a", task: "" };
  const stage = { id: "s", name: "S", arrangement: "sequence", mode: "auto", steps: [step], fixLoop: null, gate: "" };
  const good = {
    version: 1,
    roles: [role],
    workflows: [{ id: "w", name: "W", description: "", stages: [stage] }],
    bindings: [{ repo: "/r", role: "a", agent: "x" }],
  };
  eq(isFramework(good), true, "a sound framework is read");
  eq(isFramework({ version: 1, roles: SEED_ROLES, workflows: SEED_WORKFLOWS, bindings: [] }), true, "the shipped set is sound");
  const damaged: [string, unknown][] = [
    ["a null role", { ...good, roles: [null] }],
    ["a role with no mcp list", { ...good, roles: [{ id: "a", name: "A", instruction: "" }] }],
    ["a workflow with no stages", { ...good, workflows: [{ id: "w", name: "W" }] }],
    ["a stage with no steps", { ...good, workflows: [{ id: "w", name: "W", stages: [{ id: "s", name: "S" }] }] }],
    ["a null binding", { ...good, bindings: [null] }],
  ];
  for (const [what, v] of damaged) eq(isFramework(v), false, `damaged inside: ${what}`);
}
console.log("framework import ok");
