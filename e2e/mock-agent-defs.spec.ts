import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri, type Fake } from "./mock";

// The mock's own check (V2-6, spec 22.5): it answers the agent-definition and Role commands as the host does. It drives the bridge, not the app.

const ROLE = { id: "dev", name: "Dev", summary: "", instruction: "Write code.", mcp: [], avoidMcp: [], inputs: "", outputs: "", done: "", keys: [] };
const LIMITS = {
  runtime: "claude",
  ceiling: { modes: ["headless", "terminal", "terminal"], permissionModes: ["plan"], allow: ["Read", "Bash(git log --format=%h,%s)"], deny: [], model: null },
  budget: { maxTurns: null, maxBudgetUsd: null, maxSeconds: 600 },
};

async function boot(page: Page, fake: Fake = {}) {
  await installTauri(page, fake);
  await page.goto("/");
  await page.waitForFunction(() => (window as any).__fake);
}

/** Calls a command through the fake bridge: what it answers, or what it throws. */
const call = (page: Page, cmd: string, args: unknown = {}) =>
  page.evaluate(
    async ([c, a]) =>
      (window as any).__TAURI_INTERNALS__.invoke(c, a).then(
        (ok: unknown) => ({ ok }),
        (err: unknown) => ({ err }),
      ),
    [cmd, args] as const,
  ) as Promise<{ ok?: any; err?: any }>;

test("with no agentDefs the three definition commands answer host_too_old and role_list answers an old host's text", async ({ page }) => {
  await boot(page);
  for (const cmd of ["host_agent_def_list", "host_agent_def_save", "host_agent_def_move"])
    expect((await call(page, cmd, { args: {} })).err).toMatchObject({ code: "host_too_old" });
  expect(typeof (await call(page, "role_list")).err).toBe("string");
  expect((await callsTo(page, "host_agent_def_list")).length).toBe(1);
});

test("agentDefsError makes the list throw its code every time, even with no agentDefs", async ({ page }) => {
  await boot(page, { agentDefsError: { code: "forbidden", message: "not accepted" } });
  for (let i = 0; i < 2; i++) expect((await call(page, "host_agent_def_list")).err).toEqual({ code: "forbidden", message: "not accepted" });
});

test("an answer is host-shaped: no empty list, no unset value, no unreadable key, no decider until a move", async ({ page }) => {
  await boot(page, {
    hostRoles: [ROLE],
    agentDefs: {
      agents: [
        {
          role: "dev",
          version: 3,
          state: "draft",
          limits: { runtime: "claude", ceiling: { modes: [], model: null, allow: [] }, budget: { maxTurns: null } },
          notes: {},
          decidedBy: null,
        },
      ],
      unreadable: [],
    },
  });
  const { ok } = await call(page, "host_agent_def_list");
  expect(Object.keys(ok).sort()).toEqual(["agents", "fields"]);
  expect(ok.fields).toHaveLength(15);
  expect(ok.fields.filter((f: any) => f.bound)).toHaveLength(9);
  const a = ok.agents[0];
  expect(a.limits).toEqual({ runtime: "claude", ceiling: {}, budget: {} });
  expect(a.notes).toEqual({ systemPrompt: "", rules: [], memory: "", delegation: "", outputContract: "", evaluation: "" });
  expect(a).not.toHaveProperty("decidedBy");
  expect(a.state).toBe("draft");
  expect(a.limitsHash).toMatch(/^[0-9a-f]{64}$/);
});

test("save sorts and de-duplicates, compares the version, pauses an available agent only for a bound change, and a move follows the host's table", async ({
  page,
}) => {
  await boot(page, { hostRoles: [ROLE], agentDefs: { agents: [] } });
  const save = (version: number, limits: any = LIMITS, notes?: any) =>
    call(page, "host_agent_def_save", { args: { role: "dev", version, limits, ...(notes ? { notes } : {}) } });
  const move = (version: number, to: string) => call(page, "host_agent_def_move", { args: { role: "dev", version, to } });
  const first = (await save(0)).ok.agent;
  expect(first).toMatchObject({ version: 1, state: "configured" });
  expect(first.limits.ceiling.modes).toEqual(["headless", "terminal"]);
  expect((await save(0)).err).toMatchObject({ code: "exists" });
  expect((await move(1, "paused")).err).toMatchObject({ code: "invalid_args" });
  expect((await move(9, "available")).err).toMatchObject({ code: "exists" });
  const live = (await move(1, "available")).ok.agent;
  expect(live).toMatchObject({ version: 2, state: "available", decidedBy: "desktop" });
  // the request as the page sends it, filled: [] and null keys equal the stored form, so nothing is written
  const same = await save(2, {
    runtime: "claude",
    ceiling: { modes: ["terminal", "headless"], model: null, permissionModes: ["plan"], allow: ["Bash(git log --format=%h,%s)", "Read"], deny: [] },
    budget: { maxTurns: null, maxBudgetUsd: null, maxSeconds: 600 },
  });
  expect(same.ok.agent.version).toBe(2);
  // a notes-only change keeps an available agent available; a bound change pauses it; a stale version is refused
  expect((await save(2, LIMITS, { memory: "x" })).ok.agent).toMatchObject({ version: 3, state: "available" });
  expect((await save(2, LIMITS, { memory: "y" })).err).toMatchObject({ code: "exists" });
  expect((await save(3, { ...LIMITS, budget: { maxSeconds: 60 } }, { memory: "x" })).ok.agent).toMatchObject({ version: 4, state: "paused" });
  expect((await save(4, { ...LIMITS, budget: { maxSeconds: 0 } })).err).toMatchObject({ code: "invalid_args" });
  expect((await save(4, { ...LIMITS, runtime: "other" })).err).toMatchObject({ code: "invalid_args" });
  expect((await save(4, { ...LIMITS, runtime: "claude" }, { memory: "https://me:pw@example.com/x" })).err).toMatchObject({
    code: "invalid_args",
    message: expect.stringContaining("notes.memory"),
  });
  const end = (await move(4, "terminated")).ok.agent;
  expect(end).toMatchObject({ state: "terminated", version: 5 });
  expect(end.notes.memory).toBe("");
  expect((await save(5, LIMITS)).err).toMatchObject({ code: "invalid_args" });
  expect((await move(5, "paused")).err).toMatchObject({ code: "invalid_args" });
});

test("a request the host cannot decode throws a plain string: an unknown key, a null list, an unknown run mode", async ({ page }) => {
  await boot(page, { hostRoles: [ROLE], agentDefs: { agents: [] } });
  const bad = (limits: any, extra: any = {}) => call(page, "host_agent_def_save", { args: { role: "dev", version: 0, limits, ...extra } });
  expect(typeof (await bad(LIMITS, { env: {} })).err).toBe("string");
  expect(typeof (await bad({ ...LIMITS, ceiling: { ...LIMITS.ceiling, allow: null } })).err).toBe("string");
  expect(typeof (await bad({ ...LIMITS, ceiling: { modes: ["window"] } })).err).toBe("string");
  expect((await bad(LIMITS)).ok).toBeTruthy();
});

test("an unreadable record can only be ended, a busy Role cannot be ended, and a Role save raises the record's version", async ({ page }) => {
  await boot(page, {
    hostRoles: [ROLE, { ...ROLE, id: "qa", name: "QA" }],
    agentDefsBusy: ["qa"],
    agentDefs: {
      agents: [
        { role: "qa", version: 2, state: "paused", limits: LIMITS, notes: {} },
        { role: "dev", version: 1, state: "draft", limits: LIMITS, notes: {} },
      ],
      unreadable: [{ role: "bad", version: 4 }],
    },
  });
  const move = (role: string, version: number, to: string) => call(page, "host_agent_def_move", { args: { role, version, to } });
  expect((await move("bad", 4, "paused")).err).toMatchObject({ code: "internal" });
  expect((await move("qa", 2, "terminated")).err).toMatchObject({ code: "invalid_args", message: "hãy dừng lần chạy trước" });
  expect((await call(page, "role_save", { role: { ...ROLE, instruction: "Review." } })).ok).toMatchObject({ id: "dev", instruction: "Review." });
  const list = (await call(page, "host_agent_def_list")).ok;
  expect(list.agents.find((a: any) => a.role === "dev").version).toBe(2);
  expect(list.unreadable).toEqual([{ role: "bad", version: 4 }]);
  const sealed = (await move("bad", 4, "terminated")).ok.agent;
  expect(sealed).toMatchObject({ role: "bad", state: "terminated" });
  expect((await call(page, "host_agent_def_list")).ok).not.toHaveProperty("unreadable");
});

test("role_save and role_list answer in the host's form, refuse what validate_role refuses as plain strings, and a refusal hook fires once", async ({
  page,
}) => {
  await boot(page, { hostRoles: [], roleFail: { role_save: "disk full" } });
  expect((await call(page, "role_save", { role: ROLE })).err).toBe("disk full");
  expect((await call(page, "role_save", { role: { ...ROLE, model: null, skills: undefined } })).ok).toEqual(ROLE);
  expect(typeof (await call(page, "role_save", { role: { ...ROLE, id: "a b" } })).err).toBe("string");
  expect(typeof (await call(page, "role_save", { role: { ...ROLE, extra: 1 } })).err).toBe("string");
  expect((await call(page, "role_list")).ok).toEqual([ROLE]);
});

test("framework_import fills hostRoles, and monitorApproveRefusal makes the approval throw", async ({ page }) => {
  await boot(page, { monitorApproveRefusal: "the rule changed" });
  await call(page, "framework_import", { import: { roles: [{ id: "dev", name: "Dev" }], workflows: [{ id: "w", name: "W", stages: [] }] } });
  expect((await call(page, "role_list")).ok).toEqual([{ ...ROLE, instruction: "" }]);
  expect((await call(page, "host_monitor_rule_approve", { id: "m", hostId: "local" })).err).toBe("the rule changed");
});

// V2-8 (spec 26.4): workflow_get, eval_stats by window, a plain-string eval failure, the column-rule list delay and rows of every state.
const WF = { id: "feature-delivery", name: "Giao tính năng", description: "d", stages: 2, steps: 5, builtin: false };
const GROUP = { key: "dev", name: "Dev", runs: 3, succeeded: 2, failed: 1, costUsd: 1.5, costed: 3 };

test("workflow_get answers the full workflow, else one built from the summary, else a plain string", async ({ page }) => {
  const full = { id: "bug-fix", name: "Sửa lỗi", description: "", stages: [{ id: "s1", steps: [{ role: "dev" }], fixLoop: { fixer: "qa" } }] };
  await boot(page, { wfWorkflows: [WF, { ...WF, id: "bug-fix", name: "Sửa lỗi" }], wfFull: { "bug-fix": full }, wfGetError: { broken: "disk full" } });
  expect((await call(page, "workflow_get", { id: "bug-fix" })).ok).toEqual(full);
  expect((await call(page, "workflow_get", { id: "feature-delivery" })).ok).toEqual({
    id: "feature-delivery",
    name: "Giao tính năng",
    description: "d",
    stages: [],
  });
  expect((await call(page, "workflow_get", { id: "nope" })).err).toBe("no workflow nope");
  expect((await call(page, "workflow_get", { id: "broken" })).err).toBe("disk full");
});

test("eval_stats answers per window, host-shaped, and fails with a plain string until cleared", async ({ page }) => {
  await boot(page, {
    evals: { oldest: "2026-12-01T00:00:00Z", role: [GROUP] },
    evalsByDays: { 7: { role: [{ ...GROUP, runs: 1 }], oldest: "2026-12-15T00:00:00Z" } },
  });
  expect((await call(page, "eval_stats", { days: 7, by: "role" })).ok).toMatchObject({ oldest: "2026-12-15T00:00:00Z", groups: [{ key: "dev", runs: 1 }] });
  expect((await call(page, "eval_stats", { days: 30, by: "role" })).ok).toMatchObject({ oldest: "2026-12-01T00:00:00Z", groups: [{ key: "dev", runs: 3 }] });
  expect((await call(page, "eval_stats", { days: 90, by: "workflow" })).ok).toMatchObject({ groups: [] });
  expect((await call(page, "eval_stats", { days: 5, by: "role" })).err).toBe("the range is 7, 30 or 90 days");
  await page.evaluate(() => ((window as any).__fake.state.evalsError = "the host is busy"));
  for (let i = 0; i < 2; i++) expect((await call(page, "eval_stats", { days: 7, by: "role" })).err).toBe("the host is busy");
  await page.evaluate(() => ((window as any).__fake.state.evalsError = null));
  expect((await call(page, "eval_stats", { days: 7, by: "role" })).ok).toBeTruthy();
});

test("eval_stats with evals null answers null (no cap)", async ({ page }) => {
  await boot(page, { evals: null as never });
  expect((await call(page, "eval_stats", { days: 7, by: "role" })).ok).toBeNull();
});

test("the column-rule list answers late with ruleListDelayMs and holds rows of every state per repo and status", async ({ page }) => {
  const body = { workflow: "feature-delivery", prompt: "go", rule: { permissions: { allow: [] }, limits: { maxSeconds: 60 } } };
  await boot(page, {
    columnRules: true,
    ruleListDelayMs: 400,
    rules: [
      { repo: "/r/a", status: "backlog", ...body, state: "armed" },
      { repo: "/r/a", status: "todo", ...body, state: "waiting" },
      { repo: "/r/b", status: "backlog", ...body, state: "void" },
      { repo: "/r/b", status: "todo", ...body, state: "stopped" },
    ],
  });
  const t0 = Date.now();
  const all = (await call(page, "host_column_rule_list", { args: {} })).ok;
  expect(Date.now() - t0).toBeGreaterThanOrEqual(350);
  expect(all.rules.map((r: any) => [r.repo, r.status, r.state, r.void])).toEqual([
    ["/r/a", "backlog", "armed", undefined],
    ["/r/a", "todo", "waiting", undefined],
    ["/r/b", "backlog", "void", "fence"],
    ["/r/b", "todo", "stopped", undefined],
  ]);
  expect((await call(page, "host_column_rule_list", { args: { repo: "/r/b" } })).ok.rules).toHaveLength(2);
});

test("evalsDelays answers an older eval_stats call after a newer one, each with the answer of its own moment", async ({ page }) => {
  await boot(page, {
    evals: { role: [GROUP] },
    evalsByDays: { 7: { role: [{ ...GROUP, runs: 1 }] }, 90: { role: [{ ...GROUP, runs: 9 }] } },
    evalsDelays: [600],
  });
  const order: number[] = [];
  const ask = (days: number) => call(page, "eval_stats", { days, by: "role" }).then((r) => order.push(r.ok.groups[0].runs));
  await Promise.all([ask(7), ask(90)]);
  expect(order).toEqual([9, 1]);
});
