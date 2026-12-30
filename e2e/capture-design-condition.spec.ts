import { expect, test, type Page } from "@playwright/test";
import { scene } from "./design-agents";
import { bootApp, saveFrame, t } from "./design-frame";
import type { Fake } from "./mock";

/**
 * Not a test: IKE-504. The condition of a stage: in the editor and at "Lưu lên host" (flows D10, D11 of docs/framework.html), in a run, at
 * an approval and in a comparison (flows W11, W12 of docs/agents-view.html). Mock data only.
 * Run: `CAPTURE=1 rtk proxy npx playwright test capture-design-condition --workers=1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

// ---- the editor

const role = (id: string, name: string) => ({ id, name, summary: "", instruction: "i", mcp: [], avoidMcp: [], inputs: "", outputs: "", done: "", keys: [] });
const stage = (id: string, name: string, more: object = {}) => ({
  id,
  name,
  arrangement: "sequence",
  mode: "auto",
  steps: [{ id: `p-${id}`, role: "dev", task: "{{task}}" }],
  fixLoop: null,
  gate: "",
  ...more,
});
const WHEN = { fact: "stage", stage: "s1", is: "ran" };
const STAGES = [
  stage("s1", "Review"),
  stage("s2", "Second look", { condition: WHEN }),
  stage("s3", "Fix what was found", { condition: { fact: "findings", stage: "s1", severity: "high", is: "at_least", n: 1 } }),
  stage("s4", "Hand over", { gate: "Ship it?", condition: WHEN }),
  stage("s5", "Repair the build", { condition: { fact: "check", check: "test", is: "not_passed" } }),
];

async function editor(page: Page, stages: object[]) {
  await bootApp(page, {
    repo: "/r/app",
    framework: JSON.stringify({
      version: 1,
      roles: [role("dev", "Developer")],
      workflows: [{ id: "wf", name: "Deliver with review", description: "", stages }],
      bindings: [],
    }),
    hostCopies: { local: { stageChecks: true, conditions: true } },
    checkLists: { local: { canFence: true, lists: [{ id: "cl-1", repo: "/r/app", checks: [{ name: "test" }, { name: "lint" }], state: "approved" }] } },
  } as unknown as Fake);
  await page.getByRole("button", { name: t("Cài đặt"), exact: true }).click();
  await page
    .getByRole("navigation", { name: t("Mục cài đặt") })
    .getByRole("button", { name: "Framework", exact: true })
    .click();
  const region = page.getByRole("region", { name: "Deliver with review", exact: true });
  await expect(region).toBeVisible();
  return region;
}
const card = (region: ReturnType<Page["getByRole"]>, n: number) => region.getByRole("group", { name: t("Giai đoạn {n}", { n }), exact: true });
const condition = (region: ReturnType<Page["getByRole"]>, n: number) =>
  card(region, n)
    .getByRole("group", { name: t("Điều kiện chạy") })
    .first();

test("framework.workflow.condition", async ({ page }) => {
  const region = await editor(page, STAGES.slice(0, 3));
  await condition(region, 3).evaluate((e) => e.scrollIntoView({ block: "end" }));
  await page.waitForTimeout(400);
  await saveFrame(page, "framework.workflow.condition", { D10: condition(region, 3) });
});

test("framework.workflow.condition-refused", async ({ page }) => {
  const region = await editor(page, STAGES);
  const refused = region.getByRole("alert");
  await refused.evaluate((e) => e.scrollIntoView({ block: "end" }));
  await page.waitForTimeout(400);
  await saveFrame(page, "framework.workflow.condition-refused", { D10: refused });
});

test("framework.workflow.condition-host", async ({ page }) => {
  const region = await editor(page, STAGES.slice(0, 3));
  await region
    .getByTestId("host-copy")
    .getByRole("button", { name: t("Lưu lên host") })
    .click();
  const ask = page.getByTestId("host-copy-ask");
  await expect(ask).toBeVisible();
  await page.waitForTimeout(500);
  await saveFrame(page, "framework.workflow.condition-host", { D11: ask });
});

// ---- the run

const at = (minute: number) => `2026-12-08T10:0${minute}:00.000Z`;
const ran = (id: string, name: string, state: string, more: object = {}) => ({
  id,
  name,
  state,
  round: 0,
  manual: false,
  steps: [{ id: `p-${id}`, role: "dev", state }],
  ...more,
});
const run = (more: object = {}) => ({
  id: "wr-1",
  workflowId: "wf",
  name: "Deliver with review",
  taskId: "tk-root",
  state: "running",
  ticket: "IKE-7",
  createdAt: at(0),
  decidedBy: "desktop",
  settings: { runtime: "claude" },
  trace: {},
  stages: [
    ran("review", "Review", "succeeded"),
    ran("fix", "Fix what was found", "skipped", { passedOver: true }),
    ran("repair", "Repair the build", "succeeded"),
    ran("ship", "Hand over", "running", { steps: [{ id: "p-ship", role: "dev", state: "succeeded" }] }),
  ],
  ...more,
});
const node = (stageId: string, state: string, more: object = {}) => ({
  id: `${stageId}:p`,
  kind: "agent",
  stage: stageId,
  state,
  role: "dev",
  attempts: state === "skipped" ? 0 : 1,
  ...(state !== "skipped" && {
    tries: [{ execution: `ex-${stageId}`, round: 0, attempt: 1, outcome: "succeeded", startedAt: at(1), endedAt: at(2), ms: 61_000, costUsd: 0.05, turns: 4 }],
  }),
  ...more,
});
const nodes = [
  node("review", "succeeded"),
  node("fix", "skipped", { why: "condition" }),
  node("repair", "succeeded"),
  node("ship", "succeeded"),
  { id: "ship:.gate", kind: "approval", stage: "ship", state: "waiting", attempts: 0, gate: { id: "gt-9", askedAt: at(5) } },
];
const graph = {
  run: "wr-1",
  roles: { dev: "Developer" },
  nodes,
  edges: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id })),
  conditions: [
    { stage: "fix", condition: { fact: "findings", stage: "review", severity: "high", is: "at_least", n: 1 }, result: { holds: false, count: 0 } },
    { stage: "repair", condition: { fact: "check", check: "test", is: "not_passed" }, result: { holds: true, word: "never", missing: true } },
  ],
};
const gate = {
  id: "gt-9",
  taskId: "tk-root",
  run: "wr-1",
  stage: "ship",
  kind: "stage",
  state: "pending",
  execution: null,
  createdAt: at(5),
  decidedAt: null,
  decidedBy: null,
  label: "Ship it?",
  passedOver: [{ name: "Fix what was found", reported: true }],
};

/** Agents > Workflows, on one run. */
async function runs(page: Page, fake: Fake = {}) {
  await scene(page, {
    jobs: null,
    hostWorkflows: true,
    wfWorkflows: [{ id: "wf", name: "Deliver with review", description: "", stages: 4, steps: 4, builtin: false }],
    wfRuns: [run()],
    wfGates: [gate],
    wfNodes: { "wr-1": graph },
    // the steps of the run as its event log has them: without them a panel says the log was removed
    timeline: ["running", "succeeded"].map((state, i) => ({
      seq: i + 1,
      ts: at(i + 1),
      day: "2026-12-08",
      type: "wfrun.step",
      data: { run: "wr-1", stage: "repair", step: "p", at: state },
    })),
    ...fake,
  } as unknown as Fake);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await page
    .getByRole("group", { name: t("Cách xem"), exact: true })
    .getByRole("button", { name: t("Quy trình"), exact: true })
    .click();
  const view = page.getByTestId("workflow-runs");
  await view.getByTestId("run-wr-1").click();
  return view;
}

test("agents.run.passed-over", async ({ page }) => {
  const view = await runs(page);
  const approval = view.getByTestId("gate-passed-over");
  await expect(approval).toBeVisible();
  await page.mouse.move(1, 1);
  await page.waitForTimeout(500);
  await saveFrame(page, "agents.run.passed-over", { W11: view.getByTestId("run-stage-fix"), W12: approval });
});

async function panel(page: Page, id: string) {
  const view = await runs(page);
  await view
    .getByRole("group", { name: t("Cách xem lần chạy") })
    .getByRole("button", { name: t("Sơ đồ") })
    .click();
  await view.locator(`.react-flow__node[data-id="${id}"]`).press("Enter");
  const box = view.getByTestId("run-node-panel");
  await expect(box.getByRole("heading", { name: t("Điều kiện") })).toBeVisible();
  await page.mouse.move(1, 1);
  // the panel stands under the drawing at this width: the end of the condition is brought to the foot of the frame
  await box.evaluate((e) => e.scrollIntoView({ block: "end" }));
  await page.waitForTimeout(500);
  return box;
}

test("agents.run.canvas-passed-over", async ({ page }) => {
  const box = await panel(page, "fix:p");
  await saveFrame(page, "agents.run.canvas-passed-over", { W11: box });
});

test("agents.run.canvas-no-figure", async ({ page }) => {
  const box = await panel(page, "repair:p");
  await saveFrame(page, "agents.run.canvas-no-figure", { W11: box });
});

test("agents.run.compare-passed-over", async ({ page }) => {
  const ended = (id: string, createdAt: string) => run({ id, state: "done", createdAt, endedAt: at(9), taskId: `tk-${id}`, stages: run().stages.slice(0, 3) });
  const three = (runId: string, second: object) => ({ ...graph, run: runId, nodes: [nodes[0], second, nodes[2]], edges: graph.edges.slice(0, 2) });
  const findings = { blocker: 0, high: 0, medium: 1, low: 0 };
  const view = await runs(page, {
    // in the older run the condition was true, and the stage ran
    wfRuns: [
      ended("wr-1", at(0)),
      {
        ...ended("wr-2", "2026-12-05T10:00:00.000Z"),
        stages: [ran("review", "Review", "succeeded"), ran("fix", "Fix what was found", "succeeded"), ran("repair", "Repair the build", "succeeded")],
      },
    ],
    wfNodes: { "wr-1": three("wr-1", nodes[1]), "wr-2": three("wr-2", node("fix", "succeeded")) },
    wfCompare: { "wr-2": { changed: false, findings, withFindings: findings } },
    wfGates: [],
  } as unknown as Fake);
  await view.getByRole("button", { name: t("So sánh với…") }).click();
  await view.getByRole("combobox").click();
  await page.getByRole("option").first().click();
  const word = view.getByText(t("Đã bỏ qua (điều kiện không đúng)"));
  await expect(word).toBeVisible();
  await page.mouse.move(1, 1);
  await word.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(500);
  await saveFrame(page, "agents.run.compare-passed-over", { W11: word });
});
