import { expect, test, type Page } from "@playwright/test";
import { saveFrame, t } from "./design-frame";
import { scene } from "./design-agents";

/**
 * Not a test: IKE-486. The diagram of a run and the panel of a node (flows W9, W10 of docs/agents-view.html). Mock data only.
 * Run: `CAPTURE=1 rtk proxy npx playwright test capture-design-run-canvas --workers=1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const at = (minute: number) => `2026-12-08T10:0${minute}:00.000Z`;
const tried = (attempt: number, outcome: string, ms: number, costUsd: number, turns: number) => ({
  execution: `ex-${attempt}`,
  round: 0,
  attempt,
  outcome,
  startedAt: at(attempt),
  endedAt: at(attempt + 1),
  ms,
  costUsd,
  turns,
});
const node = (name: string, kind: string, state: string, more: object = {}) => ({
  id: `build:${name}`,
  kind,
  stage: "build",
  state,
  attempts: 0,
  ...more,
});
const nodes = [
  node(".fork", "fork", "succeeded"),
  node("ui", "agent", "succeeded", {
    role: "dev",
    attempts: 2,
    tries: [tried(1, "failed", 48_000, 0.04, 6), tried(2, "succeeded", 131_000, 0.21, 14)],
  }),
  node("api", "agent", "succeeded", { role: "api", attempts: 1, tries: [tried(1, "succeeded", 94_000, 0.12, 9)] }),
  node(".join", "join", "succeeded"),
  // the check failed, its fixer changed the files, then it passed and the gate was asked: the fixer is the node's only lần chạy
  node(".checks", "check", "succeeded", {
    checks: ["test"],
    attempts: 1,
    tries: [{ ...tried(1, "succeeded", 60_000, 0.08, 5), execution: "ex-fix-1", startedAt: at(3), endedAt: at(4) }],
  }),
  node(".gate", "approval", "waiting", { label: "Review the build", gate: { id: "gt-9", askedAt: at(5) } }),
];
const edges = [
  [".fork", "ui"],
  [".fork", "api"],
  ["ui", ".join"],
  ["api", ".join"],
  [".join", ".checks"],
  [".checks", ".gate"],
].map(([from, to]) => ({ from: `build:${from}`, to: `build:${to}` }));

const run = {
  id: "wr-1",
  workflowId: "wf",
  name: "Feature to MR",
  taskId: "tk-root",
  state: "running",
  ticket: "IKE-7",
  createdAt: at(0),
  decidedBy: "desktop",
  trace: {},
  settings: { runtime: "claude", maxParallel: 2 },
  stages: [
    {
      id: "build",
      name: "Build",
      state: "running",
      round: 0,
      manual: false,
      checks: [{ name: "test", state: "passed", id: "ck-1", exitCode: 0 }],
      checkFixes: ["tk-fix-1"],
      steps: [
        { id: "ui", role: "dev", state: "succeeded" },
        { id: "api", role: "api", state: "succeeded" },
      ],
    },
  ],
};
const step = (seq: number, minute: number, state: string) => ({
  seq,
  ts: at(minute),
  day: "2026-12-08",
  type: "wfrun.step",
  data: { run: "wr-1", stage: "build", step: "ui", at: state },
});

/** Agents > Workflows, the run shown as its diagram. */
async function diagram(page: Page) {
  await scene(page, {
    jobs: null,
    hostWorkflows: true,
    wfWorkflows: [{ id: "wf", name: "Feature to MR", description: "", stages: 1, steps: 2, builtin: false }],
    wfRuns: [run],
    wfGates: [
      {
        id: "gt-9",
        taskId: "tk-root",
        run: "wr-1",
        stage: "build",
        kind: "stage",
        label: "Review the build",
        state: "pending",
        askedAt: at(5),
        checkFix: { deciding: false },
      },
    ],
    wfNodes: { "wr-1": { run: "wr-1", roles: { dev: "Frontend", api: "Backend" }, nodes, edges } },
    wfTexts: {
      "wr-1": {
        "build:ui": {
          state: "ok",
          execution: "ex-2",
          round: 0,
          attempt: 2,
          input: { text: "Add a “remember me” box to the sign-in page." },
          output: { text: "Added the box to src/Login.tsx and a test for it." },
        },
      },
    },
    timeline: [step(1, 1, "running"), step(2, 3, "succeeded")],
  } as never);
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
  await view
    .getByRole("group", { name: t("Cách xem lần chạy") })
    .getByRole("button", { name: t("Sơ đồ") })
    .click();
  await expect(view.getByTestId("run-node-build:.gate")).toBeVisible();
  await page.mouse.move(1, 1);
  return view;
}
const open = (view: Awaited<ReturnType<typeof diagram>>, id: string) => view.locator(`.react-flow__node[data-id="${id}"]`).press("Enter");

test("agents.run.canvas", async ({ page }) => {
  const view = await diagram(page);
  await page.waitForTimeout(500);
  await saveFrame(page, "agents.run.canvas", { W9: view.getByTestId("run-canvas") });
});

test("agents.run.canvas-node", async ({ page }) => {
  const view = await diagram(page);
  await open(view, "build:ui");
  const panel = view.getByTestId("run-node-panel");
  await expect(panel.getByRole("heading", { name: t("Lịch sử") })).toBeVisible();
  await expect(panel.getByRole("group", { name: t("Đầu ra") })).toBeVisible();
  await page.waitForTimeout(500);
  await saveFrame(page, "agents.run.canvas-node", { W10: panel.getByRole("group", { name: t("Đầu ra") }) });
});

test("agents.run.canvas-narrow", async ({ page }) => {
  const view = await diagram(page);
  await page.setViewportSize({ width: 1100, height: 820 });
  await page.waitForTimeout(500);
  await open(view, "build:.gate");
  const approve = view.getByTestId("run-node-panel").getByRole("button", { name: t("Duyệt"), exact: true });
  await expect(approve).toBeVisible();
  await page.waitForTimeout(500);
  await saveFrame(page, "agents.run.canvas-narrow", { W10: approve });
});
