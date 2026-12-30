// Run: node --experimental-strip-types src/lib/workflows.check.ts
import {
  agentsFor,
  applyHostRunEvent,
  applyRunEvent,
  DEFAULT_RUN_SETTINGS,
  currentStage,
  hostImport,
  importable,
  leftHere,
  stayedFrom,
  howShort,
  levelOf,
  loopRows,
  stateLook,
  mergeRuns,
  runKey,
  parseRunSettings,
  progress,
  requiredChecks,
  rolesOf,
  runArgs,
  settingsArgs,
  settingsOf,
  settingsErrors,
  shouldImport,
  waitingFor,
  type RunStage,
  type WorkflowRun,
  resumeFrom,
} from "./workflows.ts";
import { SEED_ROLES, SEED_WORKFLOWS } from "./frameworkSeed.ts";
import type { Gate } from "./tasks.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

const wf = {
  id: "wf-1",
  name: "Ship",
  description: "",
  stages: [
    {
      id: "s1",
      name: "Build",
      arrangement: "sequence" as const,
      mode: "auto" as const,
      steps: [{ id: "a", role: "dev", task: "t" }],
      fixLoop: { fixer: "fix", max: 2 },
      gate: "Review",
    },
    {
      id: "s2",
      name: "Ship",
      arrangement: "parallel" as const,
      mode: "manual" as const,
      steps: [
        { id: "b", role: "qa", task: "t" },
        { id: "c", role: "dev", task: "t" },
      ],
      fixLoop: null,
      gate: "",
    },
  ],
};
eq(rolesOf(wf), ["dev", "fix", "qa"], "the roles a workflow calls, once each, in order");

// the Framework goes to the host field by field: what the host does not know is left out, and what is not there is not sent as null
const role = {
  id: "dev",
  name: "Dev",
  summary: "s",
  instruction: "i",
  mcp: [],
  avoidMcp: ["x"],
  inputs: "",
  outputs: "",
  done: "",
  keys: ["dev"],
  skills: [{ scope: "global" as const, name: "tdd" }],
  extra: "no",
};
const sent = hostImport({ roles: [role as never], workflows: [{ ...wf, extra: 1 } as never] });
eq(
  Object.keys(sent.roles[0]).sort(),
  ["avoidMcp", "done", "id", "inputs", "instruction", "keys", "mcp", "name", "outputs", "skills", "summary"],
  "role fields",
);
const flows = sent.workflows as unknown as { stages: { fixLoop: unknown }[] }[];
eq(flows[0].stages[0].fixLoop, { fixer: "fix", max: 2 }, "a fix loop");
eq(flows[0].stages[1].fixLoop, null, "no fix loop");
eq("extra" in (sent.workflows[0] as object), false, "an unknown workflow field is not sent");
const seeds = hostImport({ roles: SEED_ROLES, workflows: SEED_WORKFLOWS });
eq([seeds.roles.length, seeds.workflows.length], [SEED_ROLES.length, SEED_WORKFLOWS.length], "the shipped Framework goes whole");
for (const r of seeds.roles)
  eq(
    Object.keys(r).every((k) =>
      ["id", "name", "summary", "instruction", "model", "effort", "mcp", "avoidMcp", "inputs", "outputs", "done", "keys", "skills", "builtin"].includes(k),
    ),
    true,
    "only fields the host knows",
  );

// required checks (13.1) go to the host only when there are some
const gated = {
  ...wf,
  stages: [
    { ...wf.stages[0], checks: ["Test"] },
    { ...wf.stages[1], checks: ["test", "lint"] },
    { ...wf.stages[1], checks: [] },
  ],
};
const sentStages = (hostImport({ roles: [], workflows: [gated] }).workflows[0] as unknown as { stages: { checks?: string[] }[] }).stages;
eq(
  sentStages.map((s) => s.checks),
  [["Test"], ["test", "lint"], undefined],
  "checks sent",
);
eq("checks" in sentStages[2], false, "none is no key");
eq([requiredChecks(gated), requiredChecks(wf)], [["Test", "test", "lint"], []], "every required check once, by its exact name");

eq(shouldImport({ workflows: true }, { roles: [], workflows: [wf] }, 0), true, "an empty host takes it");
eq(shouldImport({ workflows: true }, { roles: [], workflows: [wf] }, 3), false, "a host with workflows is left alone");
eq(shouldImport({ workflows: false }, { roles: [], workflows: [wf] }, 0), false, "an old host is not sent it");
eq(shouldImport({ workflows: true }, { roles: [], workflows: [] }, 0), false, "nothing to send");

// the repo agent of each role
const fw = {
  bindings: [
    { repo: "/r", role: "dev", agent: "builder" },
    { repo: "/r", role: "fix", agent: "fixer" },
    { repo: "/other", role: "qa", agent: "x" },
    { repo: "/r", role: "ghost", agent: "y" },
  ],
};
eq(agentsFor(fw, "/r", wf), { dev: "builder", fix: "fixer" }, "only the roles the workflow calls, in this repo");
eq(
  runArgs(wf, "fix it", "/r", fw, "/r", { ticket: "IKE-9", maxParallel: 3 }),
  { start: { workflow: "wf-1", task: "fix it", cwd: "/r", ticket: "IKE-9", maxParallel: 3, agents: { dev: "builder", fix: "fixer" } } },
  "a run with agents",
);
eq(
  runArgs(wf, "t", "/r", fw, "/r", { runtime: "codex" }).start,
  { workflow: "wf-1", task: "t", cwd: "/r", runtime: "codex" },
  "another runtime works as no repo agent",
);
eq(runArgs(wf, "t", "/r", fw, null).start, { workflow: "wf-1", task: "t", cwd: "/r" }, "no repo, no agents");
eq(runArgs(wf, "t", "/r", { bindings: [] }, "/r", { model: undefined }).start, { workflow: "wf-1", task: "t", cwd: "/r" }, "nothing bound, nothing sent");

// runs
const stage = (id: string, state: RunStage["state"], extra: Partial<RunStage> = {}): RunStage => ({
  id,
  name: id,
  state,
  round: 0,
  manual: false,
  steps: [{ id: "a", role: "dev", state: "pending" }],
  ...extra,
});
const run = (id: string, state: WorkflowRun["state"], stages: RunStage[] = []): WorkflowRun => ({
  id,
  workflowId: "wf-1",
  name: "Ship",
  taskId: "tk",
  state,
  ticket: "",
  createdAt: "t",
  decidedBy: "desktop",
  trace: {},
  stages,
});
const [r1, r2] = [run("wr-1", "running"), run("wr-2", "done")];
eq(
  applyRunEvent([r1], { kind: "wfrun.started", run: r2 }).map((r) => r.id),
  ["wr-2", "wr-1"],
  "a new run goes first",
);
eq(
  applyRunEvent([r2, r1], { kind: "wfrun.step", run: { ...r1, state: "failed" } }).map((r) => `${r.id}:${r.state}`),
  ["wr-2:done", "wr-1:failed"],
  "a run is replaced where it is, so the list does not jump under the pointer",
);
// the picker's "default" is "" in the Framework; the host takes a word or nothing, and one bad role would refuse the whole import
const blank = hostImport({
  roles: [
    { ...SEED_ROLES[0], model: "", effort: "" },
    { ...SEED_ROLES[1], model: "haiku", effort: "low" },
  ],
  workflows: [],
}).roles as unknown as { model?: string; effort?: string }[];
eq([blank[0].model, blank[0].effort, blank[1].model, blank[1].effort], [undefined, undefined, "haiku", "low"], "an empty model and effort are not sent");
eq(applyRunEvent([r1], { kind: "plan.done", run: r2 }), [r1], "only a wfrun event changes the list");
eq(applyRunEvent([r1], { kind: "wfrun.step" }), [r1], "an event with no run changes nothing");

const going = run("wr-3", "running", [stage("s1", "succeeded"), stage("s2", "running", { manual: true }), stage("s3", "pending")]);
eq(currentStage(going)?.id, "s2", "the first stage that has not ended");
eq(currentStage(run("wr-4", "done", [stage("s1", "succeeded")])), null, "none when all ended");
eq(progress(going), { done: 1, total: 3 }, "progress");
const gate = (state: Gate["state"], over: Partial<Gate> = {}): Gate => ({
  id: "gt-1",
  taskId: "tk",
  kind: "stage",
  state,
  execution: null,
  createdAt: "t",
  decidedAt: null,
  decidedBy: null,
  run: "wr-3",
  stage: "s1",
  label: "Review",
  ...over,
});
eq(
  waitingFor(going, [gate("pending")]),
  [
    { kind: "gate", stage: "s1", gate: "gt-1", label: "Review" },
    { kind: "stage_done", stage: "s2" },
  ],
  "a gate and a manual stage",
);
eq(
  waitingFor(going, [gate("approved"), gate("pending", { run: "wr-9" }), gate("pending", { kind: "after_result" })]),
  [{ kind: "stage_done", stage: "s2" }],
  "only a pending stage gate of this run",
);
eq(waitingFor({ ...going, state: "cancelled" }, [gate("pending")]), [], "an ended run waits for nothing");
eq(
  waitingFor(run("wr-5", "running", [stage("s1", "running", { manual: true, steps: [{ id: "a", role: "dev", state: "succeeded" }] })]), []),
  [],
  "a manual stage already marked done is not waited for",
);
eq(waitingFor(run("wr-6", "running", [stage("s1", "running")]), []), [], "an auto stage is the host's");

// a push gate (H2b): waited for while pending, blocked, pushing or failed (kind "push", never "gate"); not once done or rejected
const pushOf = (over: object = {}) =>
  ({
    remote: "r",
    branch: "b",
    newBranch: false,
    base: "origin/main",
    head: "h",
    stamp: "s",
    textHash: "t",
    rev: 0,
    commits: [],
    total: 0,
    paths: [],
    pathsTotal: 0,
    added: 0,
    removed: 0,
    ci: false,
    title: "T",
    body: "",
    ...over,
  }) as Gate["push"];
const pg = (state: Gate["state"], over: object = {}) => gate(state, { push: pushOf(over), label: "Push" });
const pushWaits = (g: Gate) => waitingFor(going, [g]).filter((w) => w.kind !== "stage_done");
eq(pushWaits(pg("pending")), [{ kind: "push", stage: "s1", gate: "gt-1", label: "Push" }], "a pending push gate");
eq(pushWaits(pg("pending", { blocked: "x" })).length, 1, "a blocked push gate");
eq(pushWaits(pg("approved", { pushing: true })).length, 1, "a pushing gate");
eq(pushWaits(pg("approved", { error: "e" })).length, 1, "a failed push gate");
eq(pushWaits(pg("approved", { pushed: "p", url: "u" })), [], "a done push gate");
eq(pushWaits(pg("approved", { pushed: "p" })), [], "a done push gate with no address");
// done is `pushed` set, not pushing, no error (H6/V1-4 AC28): an address alone is not done, so the gate is still waited for
eq(pushWaits(pg("approved", { url: "u" })).length, 1, "an approved push gate with an address and no pushed is still pushing");
eq(pushWaits(pg("rejected")), [], "a rejected push gate");

// a stage sends push only when on
const pushStages = (push?: boolean) =>
  (
    hostImport({ roles: [], workflows: [{ ...wf, stages: [{ ...wf.stages[0], ...(push === undefined ? {} : { push }) }] } as never] }).workflows[0] as {
      stages: object[];
    }
  ).stages[0];
eq("push" in pushStages(), false, "no push field when absent");
eq("push" in pushStages(false), false, "no push field when off");
eq((pushStages(true) as { push?: boolean }).push, true, "push true when on");

// the permissions and limits of the Run dialog
const st = (o: Partial<typeof DEFAULT_RUN_SETTINGS>) => ({ ...DEFAULT_RUN_SETTINGS, ...o });
eq(
  settingsArgs(st({})),
  {
    permissions: { allow: ["Read", "Grep", "Glob"], deny: ["Bash", "Edit", "Write", "NotebookEdit"] },
    limits: { maxTurns: 25, maxSeconds: 600 },
    model: undefined,
  },
  "read only is the default, with a limit on every step",
);
eq(settingsArgs(st({ level: "edit" })).permissions, { mode: "acceptEdits", deny: ["Bash"] }, "edit level: no commands");
eq(
  settingsArgs(st({ level: "run", commands: " Bash(git status)\n\nBash(git diff:*) \n", turns: "40", seconds: "900", model: "haiku", effort: "low" })),
  {
    permissions: { mode: "acceptEdits", allow: ["Bash(git status)", "Bash(git diff:*)"] },
    limits: { maxTurns: 40, maxSeconds: 900 },
    model: "haiku",
    effort: "low",
  },
  "run level: the listed commands only",
);
eq(settingsArgs(st({ level: "run", commands: "  \n" })).permissions, { mode: "acceptEdits", deny: ["Bash"] }, "run level with no commands is the edit level");
eq(settingsArgs(st({ level: "read", commands: "Bash(ls)" })).permissions?.allow, ["Read", "Grep", "Glob"], "commands are ignored below the run level");
eq(settingsErrors(st({})), {}, "the default is fine");
eq(settingsErrors(st({ level: "run", commands: "Bash(ls)\nrm -rf x" })), { commandLine: 2 }, "a line that is no pattern");
eq(settingsErrors(st({ level: "run", commands: "Bash" })), { commandLine: 1 }, "a bare Bash allows every command");
eq(settingsErrors(st({ level: "run", commands: "Bash(*)" })), { commandLine: 1 }, "Bash(*) allows every command");
eq(settingsErrors(st({ level: "run", commands: "Bash(:*)" })), { commandLine: 1 }, "Bash(:*) allows every command");
eq(settingsErrors(st({ level: "run", commands: "Bash(a\tb)" })), { commandLine: 1 }, "a control character");
eq(settingsErrors(st({ level: "edit", commands: "junk" })), {}, "commands are not read below the run level");
eq(settingsErrors(st({ turns: "0", seconds: "60000" })), { turns: true, seconds: true }, "out of range");
eq(settingsErrors(st({ turns: "1.5", seconds: "-3" })), { turns: true, seconds: true }, "not whole numbers");
eq(settingsErrors(st({ turns: "200", seconds: "10" })), {}, "the ends are in");
eq(parseRunSettings(null), DEFAULT_RUN_SETTINGS, "nothing stored");
eq(parseRunSettings("{oops"), DEFAULT_RUN_SETTINGS, "unreadable");
eq(parseRunSettings('{"level":"bypass","turns":5,"model":"haiku"}'), st({ model: "haiku" }), "an unknown level is read only; a wrong type is empty");
eq(settingsArgs(st({})).effort, undefined, "no effort chosen: none sent, so each role's own holds");
eq(parseRunSettings('{"effort":"high","model":3}').effort, "high", "a stored effort is kept");
eq(parseRunSettings(JSON.stringify(st({ level: "run", commands: "Bash(ls)" }))).level, "run", "a stored choice is kept");

// what a stored start shows as is what made it (the phone's profile is stored as a start)
for (const x of [
  st({}),
  st({ level: "edit", turns: "40", seconds: "900", model: "haiku", effort: "low" }),
  st({ level: "run", commands: "Bash(git status)\nBash(npm test)", turns: "10", seconds: "60" }),
]) {
  const back = settingsOf(JSON.parse(JSON.stringify(settingsArgs(x))));
  eq(back, { ...x, turns: x.turns || "25", seconds: x.seconds || "600" }, "settingsOf reverses settingsArgs");
}
eq(settingsOf({ permissions: { mode: "bypassPermissions" } }).level, "read", "a custom start reads as the strictest");
eq(settingsOf({}).level, "read", "none stored");

// the level a run says it had: the reverse of settingsArgs
for (const level of ["read", "edit", "run"] as const) {
  const a = settingsArgs(st({ level, commands: "Bash(git status)" }));
  eq(levelOf(a.permissions), level, `${level} comes back as ${level}`);
}
eq(levelOf(undefined), "default", "no permissions given");
eq(levelOf({ mode: "default" }), "default", "the default mode named");
eq(levelOf({ deny: ["Bash", "Edit", "Write", "NotebookEdit"], allow: ["Glob", "Read", "Grep"] }), "read", "order does not matter");
eq(levelOf({ mode: "plan", allow: ["Read"] }), "custom", "another mode");
eq(levelOf({ mode: "acceptEdits", allow: ["Bash"] }), "custom", "a bare Bash is not a list of commands");
eq(levelOf({ mode: "acceptEdits", allow: ["Bash(ls)"], deny: ["WebFetch"] }), "custom", "a deny beside the commands");
eq(levelOf({ allow: ["Read"] }), "custom", "some allow only");

// Several hosts: a run id is only unique within a host, so a run is keyed by both and lists merge newest first
{
  const run = (id: string, at: string): WorkflowRun => ({
    id,
    workflowId: "w",
    name: id,
    taskId: "t",
    state: "running",
    ticket: "",
    createdAt: at,
    decidedBy: "",
    trace: {},
    stages: [],
  });
  eq(runKey("h1", "wr-1"), "h1/wr-1", "run key");
  eq(runKey("local", "wr-1") !== runKey("h1", "wr-1"), true, "the same id on two hosts is two runs");
  const by = { local: [run("wr-1", "2026-12-05T10:00:00Z"), run("wr-0", "2026-12-05T08:00:00Z")], h1: [run("wr-1", "2026-12-05T09:00:00Z")] };
  eq(
    mergeRuns(by, ["local", "h1"]).map((r) => runKey(r.hostId, r.id)),
    ["local/wr-1", "h1/wr-1", "local/wr-0"],
    "newest first, each with its host",
  );
  eq(
    mergeRuns({ local: [run("a", "t")], h1: [run("a", "t")] }, ["local", "h1"]).map((r) => r.hostId),
    ["local", "h1"],
    "equal times keep the host order",
  );
  eq(mergeRuns({}, ["local"]), [], "no runs");
  // an event changes only the host it is from; a kind that is no run's changes nothing (the same object back)
  const after = applyHostRunEvent(by, "h1", { kind: "wfrun.updated", run: { ...run("wr-1", "2026-12-05T09:00:00Z"), state: "done" } });
  eq(after.h1[0].state, "done", "the remote run is updated");
  eq(after.local, by.local, "this machine's runs are untouched");
  eq(applyHostRunEvent(by, "h1", { kind: "gate.created" }) === by, true, "not a run event");
  eq(
    applyHostRunEvent({}, "h2", { kind: "wfrun.created", run: run("x", "t") }).h2.map((r) => r.id),
    ["x"],
    "a first run of a host",
  );
}

// a list row: how far a run got without its stages, and how it ran in a few words
eq(progress({ stages: [], progress: { done: 2, total: 3 } }), { done: 2, total: 3 }, "list progress");
eq(progress({ stages: [] }), { done: 0, total: 0 }, "no progress");
eq(howShort(undefined), null, "no settings");
eq(howShort({ permissions: { mode: "acceptEdits", deny: ["Bash"] }, model: "haiku" }), { level: "edit", model: "haiku" }, "level and model");
eq(howShort({}), { level: "default" }, "empty settings");

// ---- IKE-389: the rows of a fix loop ----
{
  const stage = (round: number, loopTasks?: unknown) =>
    ({
      id: "build",
      name: "Build",
      state: "running",
      round,
      manual: false,
      steps: [{ id: "st-a", role: "dev", state: "running", task: "tk-a2" }],
      loopTasks,
    }) as RunStage;
  eq(loopRows(stage(0)), { now: [], before: [] }, "no key: nothing");
  const rows = loopRows(
    stage(2, [
      { step: "st-a", round: 0, task: "tk-a0" },
      { step: ".fix", round: 0, task: "tk-f0" },
      { step: "st-gone", round: 1, task: "tk-g1" },
      { step: ".fix", round: 1, task: "tk-f1" },
      { step: ".fix", round: 2, task: "tk-f2" },
      { step: ".fix", round: 2 },
    ]),
  );
  eq(rows.now, [{ task: "tk-f2", fix: 3 }], "the fixer of the stage's round, numbered after its round");
  eq(
    rows.before,
    [
      { task: "tk-a0", role: "dev", fix: 0 },
      { task: "tk-f0", fix: 1 },
      { task: "tk-g1", role: "st-gone", fix: 1 },
      { task: "tk-f1", fix: 2 },
    ],
    "the rest in the host's order; a step the stage no longer names is not the fixer; a row with no Task is dropped",
  );
}

// IKE-395: a state no table has still says something, in the neutral colour
{
  const labels = { running: "Đang chạy", failed: "Hỏng" };
  const tones = { running: "busy", failed: "error" } as const;
  eq(stateLook("failed", labels, tones), { label: "Hỏng", tone: "error" }, "a known state: its words and colour");
  eq(stateLook("failed", labels), { label: "Hỏng", tone: "outline" }, "a table with no colours");
  for (const odd of ["paused_by_test", "", "toString"])
    eq(stateLook(odd, labels, tones), { label: "không đọc được", tone: "outline" }, `unknown state ${JSON.stringify(odd)}`);
}

// one name the host refuses leaves that workflow here, not the whole Framework
{
  const all = importable({ roles: SEED_ROLES, workflows: SEED_WORKFLOWS });
  eq([all.workflows.length, all.roles.length, all.left], [SEED_WORKFLOWS.length, SEED_ROLES.length, []], "the shipped set goes whole");
  const [a, b, c] = SEED_WORKFLOWS;
  const roles = [...SEED_ROLES, { ...SEED_ROLES[0], id: "odd", name: "de\u{200b}v" }];
  const usesOdd = { ...c, id: "uses-odd", name: "Odd", stages: c.stages.map((s) => ({ ...s, steps: s.steps.map((p) => ({ ...p, role: "odd" })) })) };
  const got = importable({
    roles,
    workflows: [a, { ...b, name: "B\u{a0}c" }, { ...c, id: "twin", name: a.name.toUpperCase() }, usesOdd, { ...c, id: "empty", name: "Empty", stages: [] }, c],
  });
  eq(
    got.workflows.map((w) => w.id),
    [a.id, c.id],
    "the sound ones go",
  );
  eq(got.left, [b.id, "twin", "uses-odd", "empty"], "the others stay");
  eq(got.roles.length, SEED_ROLES.length, "the role with a hidden character stays here");

  // fewer taken than sent: the forward keeps the workflows with stage checks from a host without `workflow.checks`, and they have their own words
  const checked = { ...b, stages: b.stages.map((s) => ({ ...s, checks: ["test"] })) };
  const odd = { ...c, name: "B\u{a0}c" };
  const fw = { workflows: [a, checked, odd] };
  const take = importable({ roles: SEED_ROLES, workflows: fw.workflows });
  const say = (key: string, params?: Record<string, string | number>) => `${key.includes("kiểm tra") ? "checks" : "refused"}[${params?.names}]`;
  const said = (took?: number, held: { id: string }[] = []) => leftHere(say, stayedFrom("h", take, took), fw, held);
  eq(said(2), "refused[B\u{a0}c]", "all that were sent were taken");
  eq(said(1), `refused[B\u{a0}c] checks[${b.name}]`, "the one with checks is said apart");
  eq(said(), "refused[B\u{a0}c]", "nothing was asked of the host yet");
  eq(said(1, [odd]), `checks[${b.name}]`, "one the host holds now is no longer named");
  eq(said(1, [odd, checked]), null, "nothing is left");
  eq(leftHere(say, stayedFrom("h", take, 1), { workflows: [{ ...odd, name: "Bc" }] }), "refused[Bc]", "the name of now; a deleted one is gone");
}

// V5-6: a host's `framework_import` takes no condition: such a workflow stays, and the page says how to carry it
{
  const [a, b] = SEED_WORKFLOWS;
  const stages = [
    a.stages[0],
    { ...b.stages[0], id: "later", name: "Later", condition: { fact: "stage" as const, stage: a.stages[0].id, is: "ran" as const } },
  ];
  const fw = { roles: SEED_ROLES, workflows: [{ ...a, stages }, b] };
  const take = importable(fw);
  eq([take.workflows.map((w) => w.id), take.conditional, take.left], [[b.id], [a.id], []], "left out, and not as refused");
  eq(
    leftHere((key, params) => `${key.includes("điều kiện") ? "condition" : "other"}[${params?.names}]`, stayedFrom("h", take, 1), fw),
    `condition[${a.name}]`,
    "said, and no check is blamed",
  );
}

// a passed-over stage counts as done (16.3) and is not run again
{
  const stage = (id: string, state: string, more = {}) =>
    ({ id, name: id, state, steps: [{ id: `p-${id}`, role: "dev", state }], ...more }) as unknown as RunStage;
  const stages = [stage("a", "succeeded"), stage("b", "skipped", { passedOver: true }), stage("c", "failed")];
  eq(progress({ stages }), { done: 2, total: 3 }, "done, as the list of runs counts it");
  eq(resumeFrom({ stages })?.stage.id, "c", "not where it goes on from");
  eq(resumeFrom({ stages: stages.slice(0, 2) }), null, "nothing left to run");
}

console.log("workflows.check: ok");
