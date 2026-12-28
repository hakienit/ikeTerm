import { expect, type Locator, type Page } from "@playwright/test";
import { isMacRun } from "./mac";
import { callsTo, installTauri, type Call, type Fake } from "./mock";
import { AG, ID, PATH, REPO, STATUS_WORD, WORKFLOWS, argsOf, card, ownName, world, type World } from "./org";

// V2-8 (IKE-350), docs/v2-agent-definitions-spec.md sections 25 and 26: what the specs of the Agent Board (agent-board.spec.ts) and its design frames share. Written from the
// acceptance criteria and the contract of 26.1 decision 11 and 26.4 (the names for the tests: aria-label "Giao Việc cho {tên}", a region per department, a list per Đội,
// a listbox "Việc", a dialog named by its title), not from the screens' code. Not a spec: Playwright runs only *.spec.ts.

export { STATUS_WORD };

// ---- the fixtures
/** One group of `eval.stats`, host-shaped (EvalsView's `EvalGroup`): totals and counts, a canary value in each of the three the board shows. */
export const grp = (key: string, over: Record<string, unknown> = {}) => ({
  key,
  name: key,
  runs: 0,
  succeeded: 0,
  failed: 0,
  cancelled: 0,
  limited: 0,
  lost: 0,
  costUsd: 0,
  costed: 0,
  turns: 0,
  turned: 0,
  seconds: 0,
  timed: 0,
  fixRuns: 0,
  reruns: 0,
  findings: { blocker: 0, high: 0, medium: 0, low: 0 },
  denied: [],
  workflowRuns: 0,
  workflowDone: 0,
  ...over,
});
/** A Việc of the board tests: key `VIEC-<n>`, the repo of the app, a description and criteria (the board's pages empty them, as the host's do), revision 7. */
export const viec = (n: number | string, status: string, over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  ...card(`wi-${n}`, status, {
    key: `VIEC-${n}`,
    repo: PATH.app,
    repoId: REPO.app,
    title: `Việc ${n}`,
    description: `Mô tả ${n}`,
    criteria: `Tiêu chí ${n}`,
    rev: 7,
    ...over,
  }),
  ...extra,
});
/** The typed assignee of a Việc, with the name at assignment (Q22 a): an agent (by Role id), an Đội or a use. */
export const toAgent = (id: string) => ({ assignee: ownName(id), assigneeTarget: { kind: "agent", id } });
export const toTeam = (id = ID.team, name = "Đội Alpha") => ({ assignee: name, assigneeTarget: { kind: "team", id } });
export const toUse = (id = ID.use, name = "Giao tính năng") => ({ assignee: name, assigneeTarget: { kind: "use", id } });
export const running = { task: "tk-9", state: "running", createdAt: "2026-12-13T09:00:00Z", execution: null, run: { id: "wr-9", state: "running" } };

/** The mock host of the board: the V2-7 world with the host's workflows, the start of a Việc, column rules and the figures; `over` changes any of it. */
export const boardWorld = (over: World = {}): World =>
  world({
    hostTasks: [],
    hostWorkflows: true,
    hostItemStart: true,
    columnRules: true,
    rules: [],
    evals: { oldest: "2026-12-01T00:00:00Z", role: [] },
    ...over,
    viec: { hostRules: true, cards: [], ...((over.viec as object) ?? {}) },
  } as World);

// ---- the page
/** The Agents view, on the layout `layout` ("agents" is chosen by its button, once it is offered). `seed` fills localStorage. */
export async function openAgents(page: Page, fake: World, layout: "tasks" | "board" | "list" = "tasks", seed: Record<string, string> = {}, claudeTab = false) {
  await installTauri(page, fake as Fake);
  await page.addInitScript(
    ([l, entries]) => {
      localStorage.setItem("iketerm.agentsLayout", l as string);
      localStorage.setItem("iketerm.tasksLayout", "board");
      localStorage.setItem("iketerm.viecSeen", "1");
      for (const [k, v] of entries as [string, string][]) localStorage.setItem(k, v);
    },
    [layout, Object.entries(seed)] as const,
  );
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length, { timeout: 10_000 }).toBeGreaterThan(0);
  if (claudeTab) {
    // the list and the board of sessions show an empty state until a Claude tab exists
    await page.keyboard.press(`${isMacRun ? "Meta" : "Control"}+t`);
    await page.getByRole("option", { name: "Claude" }).first().click();
  }
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
}
export const layouts = (page: Page) => page.getByRole("group", { name: "Cách xem", exact: true });
export const boardTab = (page: Page) => layouts(page).getByRole("button", { name: "Bảng agent", exact: true });
/** The Agents view on the board of agents: waits for the button, which only a host with `agent_defs` offers, and chooses it. */
export async function openBoard(page: Page, fake: World, seed: Record<string, string> = {}) {
  await openAgents(page, fake, "tasks", seed);
  await expect(boardTab(page)).toBeVisible({ timeout: 15_000 });
  await boardTab(page).click();
}
/** The Việc layout of the Agents view (the board of Việc), with its view on screen. */
export async function openViecLayout(page: Page, fake: World, seed: Record<string, string> = {}) {
  await openAgents(page, fake, "tasks", seed);
  await expect(page.getByTestId("viec-view")).toBeVisible({ timeout: 15_000 });
}

// ---- the board's parts (26.1 decision 11)
export const region = (page: Page | Locator, name: string) => page.getByRole("region", { name, exact: true });
export const teamList = (page: Page | Locator, name: string) => page.getByRole("list", { name, exact: true });
/** The row of an agent or a member inside a region or a list: a listitem that holds `text` (the first, which is the outer one when rows nest). */
export const rowOf = (scope: Locator | Page, text: string | RegExp) => scope.getByRole("listitem").filter({ hasText: text }).first();
export const giveBtn = (scope: Locator | Page, name: string) => scope.getByRole("button", { name: `Giao Việc cho ${name}`, exact: true });
export const refresh = (page: Page) => page.getByRole("button", { name: "Làm mới", exact: true });
/** A window of the figures: the button whose name starts with its days. */
export const windowBtn = (page: Page, days: 7 | 30 | 90) => page.getByRole("button", { name: new RegExp(`^${days}( ngày)?\\b`) });
/** The "Giao Việc…" dialog (the one that holds "Đọc danh sách"), its list of Việc and its search. */
export const giveDlg = (page: Page) => page.getByTestId("board-give-dialog");
export const chooser = (page: Page) => giveDlg(page).getByRole("listbox", { name: "Việc", exact: true });
export const viecOption = (page: Page, key: string) => chooser(page).getByRole("option", { name: new RegExp(`\\b${key}\\b`) });
/** The question on leaving Chờ xếp: a dialog named by its title. */
export const question = (page: Page, key: string) => page.getByRole("dialog", { name: `Chuyển ${key} ra khỏi Chờ xếp?`, exact: true });
/** The V1-5 give dialog. */
export const v15 = (page: Page) => page.getByTestId("viec-give-dialog");
export const cardEl = (page: Page, id: string) => page.getByTestId("viec-view").locator(`[data-testid="viec-card"][data-id="${id}"]`);
export const trigger = (page: Page, key: string) => page.getByRole("button", { name: `Thao tác của ${key}`, exact: true });

/** Reads the whole Việc list of the give dialog (the owner's click "Đọc danh sách"). */
export async function readChooser(page: Page) {
  await giveDlg(page).getByRole("button", { name: "Đọc danh sách", exact: true }).click();
  await expect(chooser(page)).toBeVisible();
}

// ---- calls
export const mark = async (page: Page) => (await page.evaluate(() => (window as any).__fake.calls.length)) as number;
export const since = async (page: Page, from: number, re: RegExp | string): Promise<Call[]> => {
  const all: Call[] = await page.evaluate((n) => (window as any).__fake.calls.slice(n), from);
  return all.filter((c) => (typeof re === "string" ? c.cmd === re : re.test(c.cmd)));
};
export const countSince = async (page: Page, from: number, re: RegExp | string) => (await since(page, from, re)).length;
export const waitCount = (page: Page, from: number, cmd: string, n: number) =>
  expect.poll(() => countSince(page, from, cmd), { timeout: 8_000, message: cmd }).toBe(n);
export const waitMore = (page: Page, from: number, cmd: string, than: number) =>
  expect.poll(() => countSince(page, from, cmd), { timeout: 8_000, message: cmd }).toBeGreaterThan(than);

/** Every command that starts something, as `lib.rs` lists them (26.1 decision 12), and the link that gives a Lượt giao to a Việc. */
export const START =
  /^(task_create|task_cancel|execution_run|execution_start|wfrun_start|wfrun_resume|wfrun_stage_done|plan_propose|plan_decide|gate_decide|gate_push_retry|host_monitor_run|host_agent_def_move|worktree_add|worktree_run_check|job_write_script|host_item_link|host_place_limit)$/;
/** The commands the board and its dialogs read (AC287), always allowed. */
export const BOARD_READS = [
  "host_agent_def_list",
  "role_list",
  "host_team_list",
  "host_department_list",
  "host_workflow_use_list",
  "eval_stats",
  "host_item_board",
  "host_item_list",
  "host_item_get",
  "host_item_detail",
  "host_item_events",
  "host_column_rule_list",
  "workflow_get",
  "workflow_list",
  "host_status",
  "host_agent_activity",
  "host_place_list",
];
/** The families this step may touch: a recorded call of one of them must be in the test's allowlist (Gate C, 24.1 decision 12), counted from `from`. */
const FAMILY =
  /^(host_(team|department|workflow_use|agent_def|agent_activity|item|column_rule|task|status|connect|place|transcript)|role_list$|workflow_(list|get)$|eval_stats$|task_|execution_|plan_|wfrun_|worktree_add$|library_list$)/;
/**
 * The recorded calls from `from` on are the test's own: each is a read of the board, or in `allowed`. No call starts anything unless `allowed` says so (the route of the give
 * dialog), none is `task_get`, `task_list` or `host_connect`, none carries a `workflowUse` key, and `eval_stats`, `workflow_get`, `role_list`, `workflow_list`, `host_agent_activity` and `host_place_list` carry no `hostId`.
 */
export async function onlyBoard(page: Page, allowed: (string | RegExp)[], from = 0) {
  const all: Call[] = await page.evaluate((n) => (window as any).__fake.calls.slice(n), from);
  const seen = [...new Set(all.map((c) => c.cmd).filter((c) => FAMILY.test(c)))];
  const ok = (c: string) => BOARD_READS.includes(c) || allowed.some((a) => (typeof a === "string" ? a === c : a.test(c)));
  expect(
    seen.filter((c) => !ok(c)),
    "a call outside this test's allowlist",
  ).toEqual([]);
  expect(
    seen.filter((c) => /^(task_get|task_list|host_connect)$/.test(c) && !allowed.includes(c)),
    "no task read, no host connect",
  ).toEqual([]);
  expect(
    all.filter((c) => JSON.stringify(c.args ?? {}).includes('"workflowUse"')).map((c) => c.cmd),
    "no call carries workflowUse",
  ).toEqual([]);
  expect(
    all
      .filter(
        (c) =>
          /^(eval_stats|workflow_get|role_list|workflow_list|host_agent_activity|host_place_list)$/.test(c.cmd) &&
          JSON.stringify(c.args ?? {}).includes('"hostId"'),
      )
      .map((c) => c.cmd),
    "no hostId on the figures, the workflow, the Role, the activity and the places reads",
  ).toEqual([]);
  const starts = seen.filter((c) => START.test(c) && !allowed.some((a) => (typeof a === "string" ? a === c : a.test(c))));
  expect(starts, "no start").toEqual([]);
}

/** The text of a locator with its whitespace folded (the board lays its words out in spans). */
export const flat = async (l: Locator) => ((await l.innerText()) ?? "").replace(/\s+/g, " ").trim();
export { AG, ID, PATH, REPO, WORKFLOWS, argsOf, ownName };
