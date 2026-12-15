import { expect, test, type Page } from "@playwright/test";
import { SEED_ROLES, SEED_WORKFLOWS } from "../src/lib/frameworkSeed";
import { bootApp, saveFrame, t } from "./design-frame";
import type { Fake } from "./mock";

/**
 * Not a test: IKE-238 and IKE-332 (V1-8, docs/v1-8-column-rules-spec.md 12.10). Saves the frames of the column rules and the per-repo columns of the
 * Việc board (docs/design/manifest.js): the rule box (T20), the conversion dialog (T21), the column editor and the board with a hidden column (T22).
 * Mock data only; a frame is saved only when the control of every flow it is listed for is on the screen.
 * Run: `CAPTURE=1 npx playwright test capture-design-column-rules --workers=1 --timeout=25000`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC" });

const T0 = "2026-12-14T09:00:00Z";
const MAIN = "/r/app";
const rest = (page: Page) => page.mouse.move(1, 1);
const card = (id: string, status: string, title: string, extra: Record<string, unknown> = {}) => ({
  item: {
    id,
    key: `VIEC-${id.slice(3).toUpperCase()}`,
    type: "task",
    parent: null,
    title,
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
    repo: MAIN,
    repoId: MAIN,
    decidedBy: "desktop",
    deciderId: "d1",
    decidedAt: T0,
    createdAt: T0,
    updatedAt: T0,
  },
  newest: null,
  linked: 0,
  needsYou: false,
  why: [],
  cost: { usd: 0, runs: 0, costed: 0, pruned: 0 },
  pr: null,
  ...extra,
});
const cards = [
  card("wi-a", "todo", "Fix the date filter"),
  card("wi-b", "doing", "Crash when loading a large file", { ruleRefused: "hour_cap" }),
  card("wi-c", "doing", "Add CSV export"),
  card("wi-d", "review", "Update the sidebar CSS"),
];
const RULE = { perHour: 3, permissions: { allow: ["Read", "Grep", "Glob", "Edit", "Write"], deny: ["Bash"] }, limits: { maxSeconds: 600 } };
const rule = (status: string, over: Record<string, unknown> = {}) => ({
  repo: MAIN,
  status,
  workflow: "fix",
  prompt: "Fix the bug named by the key, run the tests and report.",
  rule: RULE,
  state: "waiting",
  ...over,
});
const colOf = (id: string, name: string, over: object = {}) => ({
  id,
  name,
  role: null,
  statuses: [],
  handler: { kind: "none" },
  setStatus: "",
  auto: false,
  max: 2,
  ...over,
});
const fw = (extra: Record<string, unknown> = {}) => JSON.stringify({ version: 1, roles: SEED_ROLES, workflows: SEED_WORKFLOWS, bindings: [], ...extra });
const set = (hide: string[] = []) =>
  ["backlog", "todo", "doing", "review", "done", "cancelled"].map((status) => ({
    status,
    name: { backlog: "Backlog", todo: "To do", doing: "In progress", review: "In review", done: "Done", cancelled: "Cancelled" }[status],
    shown: !hide.includes(status),
  }));

/** The app on the Agents view, Việc board layout, with the cap `column_rules` and the repo picked. */
async function open(page: Page, fake: Fake & Record<string, unknown>) {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.agentsLayout", "tasks");
    localStorage.setItem("iketerm.tasksLayout", "board");
    localStorage.setItem("iketerm.viecSeen", "1");
  });
  await bootApp(page, {
    columnRules: true,
    hostWorkflows: true,
    wfWorkflows: [{ id: "fix", name: "Fix a bug", description: "", stages: 1, steps: 1, builtin: false }],
    viec: { cards },
    ...fake,
  } as Fake);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  const view = page.getByTestId("viec-view");
  await expect(view).toBeVisible({ timeout: 15000 });
  const picker = view.getByLabel(t("Repo của Việc"));
  await expect(async () => {
    if (!(await page.getByRole("option", { name: "app", exact: true }).isVisible())) {
      await page.keyboard.press("Escape");
      await picker.click();
    }
    await expect(page.getByRole("option", { name: "app", exact: true })).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15000 });
  await page.getByRole("option", { name: "app", exact: true }).click();
  await expect(view.locator('[data-testid="viec-card"][data-id="wi-a"]')).toBeVisible();
  return view;
}

test("agents.viec.rule-box", async ({ page }) => {
  const view = await open(page, {
    rules: [rule("doing", { refused: { item: "wi-b", reason: "hour_cap", at: T0 } })],
    framework: fw({ viecColumns: { [MAIN]: set() } }),
  });
  await view
    .getByRole("region", { name: t("Đang làm"), exact: true })
    .getByRole("button", { name: t("Quy tắc của cột {name}", { name: "In progress" }) })
    .click();
  const box = page.getByTestId("viec-rule-box");
  await expect(box.getByTestId("viec-rule-state")).toBeVisible();
  await rest(page);
  await saveFrame(page, "agents.viec.rule-box", { T20: box });
});

test("agents.viec.convert", async ({ page }) => {
  const old = [
    colOf("c1", "In progress", { role: "doing", handler: { kind: "workflow", choice: { source: "iketerm", id: "fix" }, stage: null }, auto: true }),
    colOf("c2", "Review", { role: "review", handler: { kind: "prompt", text: "run the checks" }, auto: true }),
    colOf("c3", "Done", { role: "done" }),
    colOf("c4", "QA", { statuses: ["In QA"], handler: { kind: "workflow", choice: { source: "lead" }, stage: null }, auto: true }),
  ];
  const view = await open(page, { rules: [], mainWorktrees: { "/r/old": MAIN }, framework: fw({ boards: { "/r/old": old } }) });
  await view.getByTestId("viec-convert-offer").getByRole("button").click();
  const dialog = page.getByTestId("viec-convert-dialog");
  await expect(dialog).toBeVisible();
  await rest(page);
  await saveFrame(page, "agents.viec.convert", { T21: dialog });
});

test("agents.viec.columns", async ({ page }) => {
  const view = await open(page, {
    rules: [rule("doing", { state: "armed" })],
    framework: fw({ viecColumns: { [MAIN]: set() } }),
  });
  await view.getByRole("button", { name: t("Cột của repo…"), exact: true }).click();
  const dialog = page.getByTestId("viec-columns-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("switch", { name: t("Hiện cột {status}", { status: t("Đang làm") }) }).click();
  await dialog.getByTestId("viec-columns-save").click();
  await expect(dialog.getByTestId("viec-columns-confirm-note")).toBeVisible();
  await rest(page);
  await saveFrame(page, "agents.viec.columns", { T22: dialog });
});

test("agents.viec.columns-hidden", async ({ page }) => {
  const view = await open(page, {
    rules: [rule("doing", { state: "armed" })],
    framework: fw({ viecColumns: { [MAIN]: set(["doing"]) } }),
  });
  await expect(view.getByTestId("viec-hidden-line")).toBeVisible();
  await rest(page);
  await saveFrame(page, "agents.viec.columns-hidden", { T22: view.getByTestId("viec-hidden-line") });
});
