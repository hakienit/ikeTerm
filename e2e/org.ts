import { expect, type Locator, type Page } from "@playwright/test";
import { SEED_ROLES } from "../src/lib/frameworkSeed";
import type { Role } from "../src/lib/framework";
import { callsTo, installTauri, type Call, type Fake } from "./mock";

// V2-7 (IKE-347): what the specs of the Đội, department and use parts (teams-uses.spec.ts), of the typed assignee (viec-assignee.spec.ts) and of the
// design frames share: the host's world as fixtures, the page openers, and the check of a test's recorded calls against its own allowlist (24.1 decision 12,
// Gate C). Written from docs/v2-agent-definitions-spec.md sections 23 and 24, not from the screens' code. Not a spec: Playwright runs only *.spec.ts.

export type World = Fake & Record<string, unknown>;

export const T0 = "2026-12-13T09:00:00Z";
export const STAMP = "2026-12-18T09:00:00Z";
export const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const starts = (s: string) => new RegExp(`^${esc(s)}`);

// ---- ids: the host makes `tm-`, `dp-`, `wu-` and 12 lower-case hex digits; a repo id is 32 lower-case hex (24.4)
export const ID = {
  dept: "dp-00000000d001",
  dept2: "dp-00000000d002",
  team: "tm-00000000a001",
  team2: "tm-00000000a002",
  team3: "tm-00000000a003",
  use: "wu-00000000b001",
  use2: "wu-00000000b002",
  use3: "wu-00000000b003",
};
export const REPO = { app: "a1b2c3d4e5f60718293a4b5c6d7e8f90", web: "0123456789abcdef0123456789abcdef", ghost: "fedcba9876543210fedcba9876543210" };
export const PATH = { app: "/r/app", web: "/r/web" };

// ---- agents: a Role of the host (its name is the name the screens show) and its definition (its state is what they show)
const shape = (r: Role) =>
  Object.fromEntries(
    Object.entries({
      id: r.id,
      name: r.name,
      summary: r.summary,
      instruction: r.instruction,
      model: r.model || undefined,
      effort: r.effort || undefined,
      mcp: r.mcp,
      avoidMcp: r.avoidMcp,
      inputs: r.inputs,
      outputs: r.outputs,
      done: r.done,
      keys: r.keys,
      skills: r.skills?.map((x) => ({ scope: x.scope, name: x.name })),
      builtin: r.builtin,
    }).filter(([, v]) => v !== undefined),
  );
/** The Role as the host holds it; `over` changes it (a name the Desktop's own copy does not have, for AC225). */
export const hostRole = (id: string, over: Record<string, unknown> = {}) => ({ ...shape(SEED_ROLES.find((r) => r.id === id)!), ...over });
/** The name the Desktop's own copy gives a Role (never shown on these screens, AC225). */
export const ownName = (id: string) => SEED_ROLES.find((r) => r.id === id)!.name;

export const LIMITS = {
  runtime: "claude",
  ceiling: { modes: ["headless"], model: "sonnet", permissionModes: ["plan"], allow: ["Read"], deny: [] },
  budget: { maxTurns: 20, maxBudgetUsd: 1.5, maxSeconds: 600 },
};
const def = (id: string, state: string, over: Record<string, unknown> = {}) => ({
  role: id,
  version: 2,
  state,
  limits: LIMITS,
  notes: {},
  createdAt: STAMP,
  updatedAt: STAMP,
  ...over,
});
/** A definition in each state the host can answer (`configured` is a stored draft that is filled, `draft` one that is not; `mystery` is a word the Desktop does not know). */
export const agent = {
  available: (id: string) => def(id, "available", { decidedBy: "desktop", deciderId: "fp-1", decidedAt: "2026-12-19T08:30:00Z" }),
  paused: (id: string) => def(id, "paused", { decidedBy: "desktop", deciderId: "fp-1", decidedAt: "2026-12-19T08:30:00Z" }),
  terminated: (id: string) => def(id, "terminated", { decidedBy: "desktop", deciderId: "fp-1", decidedAt: "2026-12-19T08:30:00Z" }),
  draft: (id: string) => def(id, "draft", { limits: { runtime: "claude", ceiling: {}, budget: {} } }),
  configured: (id: string) => def(id, "draft"),
  mystery: (id: string) => def(id, "mystery"),
};
/** One agent in each state, by Role id; `tester` has a Role and no definition. */
export const AG = { avail: "po", avail2: "ba", paused: "ux", draft: "sa", configured: "tl", terminated: "dev", mystery: "qa", norecord: "tester" } as const;
export const STATE_WORD = {
  draft: "Nháp",
  configured: "Đã cấu hình",
  available: "Sẵn sàng",
  paused: "Đang tạm dừng",
  terminated: "Đã chấm dứt",
  unreadable: "không đọc được",
};
export const HOST_ROLES = Object.values(AG).map((id) => hostRole(id));
export const AGENTS = [
  agent.available(AG.avail),
  agent.available(AG.avail2),
  agent.paused(AG.paused),
  agent.draft(AG.draft),
  agent.configured(AG.configured),
  agent.terminated(AG.terminated),
  agent.mystery(AG.mystery),
];

// ---- the three org records, as the host stores them (the mock answers them host-shaped)
export const dept = (over: Record<string, unknown> = {}) => ({
  id: ID.dept,
  version: 2,
  name: "Kỹ thuật",
  description: "Phòng làm sản phẩm.",
  lead: AG.avail,
  repos: [REPO.app],
  createdAt: STAMP,
  updatedAt: STAMP,
  ...over,
});
export const team = (over: Record<string, unknown> = {}) => ({
  id: ID.team,
  version: 3,
  name: "Đội Alpha",
  description: "Đội làm trang đăng nhập.",
  lead: AG.avail,
  members: [AG.avail, AG.avail2, AG.paused],
  repos: [REPO.app],
  department: ID.dept,
  createdAt: STAMP,
  updatedAt: STAMP,
  ...over,
});
export const ikeUse = (over: Record<string, unknown> = {}) => ({
  id: ID.use,
  version: 1,
  department: ID.dept,
  team: ID.team,
  workflow: "feature-delivery",
  folders: [PATH.app],
  createdAt: STAMP,
  updatedAt: STAMP,
  ...over,
});
export const repoUse = (over: Record<string, unknown> = {}) => ({
  id: ID.use2,
  version: 1,
  department: ID.dept,
  repoId: REPO.app,
  fileName: "release.md",
  createdAt: STAMP,
  updatedAt: STAMP,
  ...over,
});
export const WORKFLOWS = [
  { id: "feature-delivery", name: "Giao tính năng", description: "", stages: 2, steps: 5, builtin: false },
  { id: "bug-fix", name: "Sửa lỗi", description: "", stages: 1, steps: 3, builtin: false },
];

// ---- Việc
export const workItem = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id,
  key: `VIEC-${id.slice(3).toUpperCase()}`,
  type: "task",
  parent: null,
  title: `Title ${id.slice(3)}`,
  description: "",
  criteria: "",
  status,
  rev: 1,
  priority: 0,
  labels: [],
  assignee: null,
  source: null,
  blocked: false,
  blockedReason: null,
  repo: null,
  repoId: null,
  decidedBy: "desktop",
  deciderId: "d1",
  decidedAt: T0,
  createdAt: T0,
  updatedAt: T0,
  ...over,
});
export const card = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  item: workItem(id, status, over),
  newest: null,
  linked: 0,
  needsYou: false,
  why: [],
  cost: { usd: 0, runs: 0, costed: 0, pruned: 0 },
  pr: null,
});
export const STATUS_WORD: Record<string, string> = {
  backlog: "Chờ xếp",
  todo: "Chưa giao",
  doing: "Đang làm",
  review: "Chờ duyệt",
  done: "Xong",
  cancelled: "Đã hủy",
};

/** The host with agents, Đội, departments, uses and workflows (the three caps and `item_assignee`), and two Việc that give the Desktop a repo id each. */
export const world = (over: World = {}): World => ({
  hostRoles: HOST_ROLES,
  agentDefs: { agents: AGENTS },
  departments: [dept()],
  teams: [team()],
  uses: [],
  wfWorkflows: WORKFLOWS,
  // the repo id of a folder, as the host computes it (the mock answers it in each use's folders)
  repoIds: { [PATH.app]: REPO.app, [PATH.web]: REPO.web },
  library: {
    [PATH.app]: {
      items: [{ kind: "workflow", name: "release", description: "", whenToUse: null, phases: [], path: "/r/app/.claude/workflows/release.md" }],
      orchestration: null,
    },
  },
  viec: { cards: [card("wi-a", "todo", { repo: PATH.app, repoId: REPO.app }), card("wi-w", "todo", { repo: PATH.web, repoId: REPO.web })] },
  ...over,
});

// ---- the page
export async function boot(page: Page, fake: World = {}, view: "settings" | "viec" = "settings") {
  await installTauri(page, fake as Fake);
  await page.addInitScript(
    ([v]) => {
      localStorage.setItem("iketerm.agentsLayout", "tasks");
      localStorage.setItem("iketerm.tasksLayout", "board");
      if (v === "viec") localStorage.setItem("iketerm.viecSeen", "1");
    },
    [view],
  );
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length, { timeout: 10_000 }).toBeGreaterThan(0);
}
/** Settings, Framework (the part "Workflow" is the one it opens on). */
export async function openFramework(page: Page, fake: World = {}) {
  await boot(page, fake);
  await page.getByRole("button", { name: "Cài đặt", exact: true }).click();
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework", exact: true }).click();
  await expect(partsGroup(page)).toBeVisible();
}
export const partsGroup = (page: Page) => page.getByRole("group", { name: "Phần của Framework" });
export const tab = (page: Page, name: string) => partsGroup(page).getByRole("button", { name: starts(name) });
export const TAB = { team: "Đội và phòng ban", use: "Cách dùng quy trình" };
/** Settings, Framework, one of the two new parts. */
export async function openPart(page: Page, fake: World, part: "team" | "use") {
  await openFramework(page, fake);
  await tab(page, TAB[part]).click();
}
/** The Việc screen of the Agents view, on the board. */
export async function openViec(page: Page, fake: World = {}) {
  await boot(page, fake, "viec");
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await expect(page.getByTestId("viec-view")).toBeVisible({ timeout: 15_000 });
}

// ---- what the mock recorded
export const argsOf = (c: Call) => c.args.args ?? {};
export const calls = async (page: Page, re: RegExp | string): Promise<Call[]> => {
  const all: Call[] = await page.evaluate(() => (window as any).__fake.calls);
  return all.filter((c) => (typeof re === "string" ? c.cmd === re : re.test(c.cmd)));
};
export const count = async (page: Page, cmd: string) => (await calls(page, cmd)).length;
/** Waits (with a deadline) until `cmd` was called more than `than` times. */
export const calledMore = (page: Page, cmd: string, than: number) =>
  expect.poll(() => count(page, cmd), { timeout: 8_000, message: cmd }).toBeGreaterThan(than);
export const calledTimes = (page: Page, cmd: string, n: number) => expect.poll(() => count(page, cmd), { timeout: 8_000, message: cmd }).toBe(n);
export const lastArgs = async (page: Page, cmd: string) => argsOf((await calls(page, cmd)).at(-1)!);
export const WRITES = /^host_(team|department|workflow_use)_(save|delete)$|^host_item_(create|edit)$/;
/** Clicks, then waits for the read that follows (a write is always followed by a read of the lists, 22.3), so the caller may count the writes. */
export async function clickThenReread(page: Page, click: Locator, list: string) {
  const before = await count(page, list);
  await click.click();
  await calledMore(page, list, before);
}
export const setWorld = (page: Page, patch: World) => page.evaluate((p) => Object.assign((window as any).__fake.state, p), patch);
/** Changes what the host holds for one record (another window's write): `kind` is the state key, `id` the record, `patch` is merged in. */
export const patchRecord = (page: Page, kind: "teams" | "departments" | "uses", id: string, patch: Record<string, unknown>) =>
  page.evaluate(
    ([k, i, p]) =>
      Object.assign(
        (window as any).__fake.state[k as string].find((r: any) => r.id === i),
        p,
      ),
    [kind, id, patch] as const,
  );
export const patchAgent = (page: Page, role: string, patch: Record<string, unknown>) =>
  page.evaluate(
    ([r, p]) =>
      Object.assign(
        (window as any).__fake.state.agentDefs.agents.find((a: any) => a.role === r),
        p,
      ),
    [role, patch] as const,
  );

/**
 * Gate C and 24.1 decision 12: every recorded call of the families this step may touch (the org, agent, Việc, Role, workflow and library commands, the
 * folder dialog and the Settings save) is one the test expects. The board's own background reads are always allowed. No call is a start, and none of the
 * org commands carries a `hostId`.
 */
const FAMILY = /^(host_(team|department|workflow_use|agent_def|item)_|role_|workflow_list$|library_list$|wfrun_|plugin:dialog\||save_config$)/;
// the Framework section reads the library of its repo when it opens (`library_list`), whatever part is shown
const BACKGROUND = ["host_item_board", "host_item_detail", "host_item_events", "library_list"];
export async function only(page: Page, allowed: (string | RegExp)[]) {
  const all: Call[] = await page.evaluate(() => (window as any).__fake.calls);
  const seen = [...new Set(all.map((c) => c.cmd).filter((c) => FAMILY.test(c)))];
  const outside = seen.filter((c) => !BACKGROUND.includes(c) && !allowed.some((a) => (typeof a === "string" ? a === c : a.test(c))));
  expect(outside, "a call outside this test's allowlist").toEqual([]);
  expect(
    seen.filter((c) => /^wfrun_/.test(c)),
    "no start",
  ).toEqual([]);
  expect(
    all.filter((c) => JSON.stringify(c.args ?? {}).includes('"workflowUse"')).map((c) => c.cmd),
    "no call carries workflowUse",
  ).toEqual([]);
  expect(
    all.filter((c) => /^host_(team|department|workflow_use)_/.test(c.cmd) && ("hostId" in (c.args ?? {}) || "hostId" in argsOf(c))).map((c) => c.cmd),
    "no call of the nine carries hostId",
  ).toEqual([]);
}
export const READ = {
  org: ["host_team_list", "host_department_list", "host_workflow_use_list"],
  pick: ["host_agent_def_list", "role_list", "workflow_list"],
};

/** The in-app confirm dialog (Hủy first, OK second): answers it and returns its text. */
export async function answer(page: Page, ok: boolean) {
  const dialog = page.locator("[data-confirm]");
  await expect(dialog).toBeVisible();
  const text = await dialog.innerText();
  await dialog
    .getByRole("button")
    .nth(ok ? 1 : 0)
    .click();
  await expect(dialog).toHaveCount(0);
  return text;
}

/**
 * Chooses `option` in the control labelled `label`, whatever it is: a native select, the design system's select (a combobox that opens a list) or a group
 * of radio buttons. The spec names the labels, not the widget (24.3: "native controls in reading order").
 */
export async function choose(scope: Page | Locator, label: string, option: string | RegExp) {
  const page = "goto" in scope ? scope : scope.page();
  const radios = scope.getByRole("radiogroup", { name: label, exact: true });
  if (await radios.count()) return radios.getByRole("radio", { name: option }).check();
  const control = scope.getByLabel(label, { exact: true });
  if ((await control.evaluate((e) => e.tagName)) === "SELECT") {
    const value = await control.locator("option").filter({ hasText: option }).first().getAttribute("value");
    return control.selectOption(value ?? "");
  }
  await control.click();
  await page.getByRole("option", { name: option }).click();
}
/** The option of a select-like control (to look at it: is it disabled, what does it say). The control is opened when it is not a native select. */
export async function optionOf(scope: Page | Locator, label: string, option: string | RegExp): Promise<Locator> {
  const page = "goto" in scope ? scope : scope.page();
  const radios = scope.getByRole("radiogroup", { name: label, exact: true });
  if (await radios.count()) return radios.getByRole("radio", { name: option });
  const control = scope.getByLabel(label, { exact: true });
  if ((await control.evaluate((e) => e.tagName)) === "SELECT") return control.locator("option").filter({ hasText: option }).first();
  if ((await control.getAttribute("aria-expanded")) !== "true") await control.click();
  return page.getByRole("option", { name: option });
}
/** Presses Tab until the focus is on a control that `match` accepts (its accessible name or text), and returns after at most `max` presses. */
export async function tabTo(page: Page, match: RegExp, max = 60) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const got = await page.evaluate(() => {
      const e = document.activeElement as HTMLElement | null;
      return e
        ? [e.getAttribute("aria-label"), e.getAttribute("title"), (e as HTMLInputElement).labels?.[0]?.innerText, e.innerText].filter(Boolean).join(" ")
        : "";
    });
    if (match.test(got)) return;
  }
  throw new Error(`the focus never reached ${match} by Tab in ${max} presses`);
}
