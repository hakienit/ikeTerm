import { expect, test, type Page } from "@playwright/test";
import { bootApp, saveFrame, t } from "./design-frame";
import { type Fake } from "./mock";

/**
 * Not a test: IKE-238. Saves the frames of FRD 9, Runtime (docs/design/manifest.js), from mock data only: a Task, its gate, and a
 * Plan that is proposed, approved and running. The rest of the runtime shows in the Agents frames (see the NO_UI rows). A frame is
 * saved only when the control of every requirement it is listed for is on the screen.
 * Run: `CAPTURE=1 npx playwright test capture-design-runtime --workers=1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const task = (id: string, title: string, more: Record<string, unknown> = {}) => ({
  id,
  title,
  prompt: `Prompt of ${title}`,
  cwd: "/srv/app",
  repo: null,
  desired: "active",
  observed: "new",
  createdAt: "2026-12-06T10:00:00Z",
  updatedAt: "2026-12-06T10:00:00Z",
  legacy: null,
  ...more,
});
const gate = {
  id: "gt-1",
  taskId: "tk-1",
  kind: "before_run",
  state: "pending",
  execution: null,
  createdAt: "2026-12-06T10:00:00Z",
  decidedAt: null,
  decidedBy: null,
};
const plan = (state: string, steps: string[]) => ({
  id: "pl-1",
  taskId: "tk-1",
  state,
  execution: null,
  createdAt: "2026-12-06T10:00:00Z",
  steps: [
    { key: "a", title: "Read the code", prompt: "p", dependsOn: [], gate: false, state: steps[0] },
    { key: "b", title: "Change it", prompt: "p", dependsOn: ["a"], gate: true, state: steps[1] },
    { key: "c", title: "Run the tests", prompt: "p", dependsOn: ["b"], gate: false, state: steps[2] },
  ],
});

async function tasks(page: Page, fake: Fake) {
  await bootApp(page, { hostWorkflows: true, wfWorkflows: [], wfRuns: [], ...fake } as Fake);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await page
    .getByRole("group", { name: t("Cách xem"), exact: true })
    .getByRole("button", { name: "Agent tasks", exact: true })
    .click();
  return page.getByTestId("host-tasks");
}

test("runtime.task.list", async ({ page }) => {
  const view = await tasks(page, {
    hostTasks: [
      task("tk-1", "Fix the login error", { observed: "running" }),
      task("tk-2", "Update the docs", { observed: "succeeded" }),
      task("tk-3", "Bump dependencies", { observed: "failed" }),
      task("tk-4", "Tidy the sidebar", { observed: "new" }),
    ],
  });
  await expect(view.getByTestId("task-tk-1")).toBeVisible();
  await saveFrame(page, "runtime.task.list", { "FR-RT1": view.getByTestId("task-tk-1"), "FR-RT8": view.getByTestId("task-tk-3") });
});

test("runtime.task.gate", async ({ page }) => {
  const view = await tasks(page, { hostTasks: [task("tk-1", "Local task")], wfGates: [gate] } as any);
  await saveFrame(page, "runtime.task.gate", { "FR-RT10": view.getByTestId("host-gate-gt-1").getByRole("button", { name: t("Duyệt") }) });
});

test("runtime.plan.proposed", async ({ page }) => {
  const view = await tasks(page, { hostTasks: [task("tk-1", "Local task")], plans: { local: [plan("proposed", ["pending", "pending", "pending"])] } } as any);
  await view.getByTestId("task-tk-1").click();
  await saveFrame(page, "runtime.plan.proposed", {
    "FR-RT4": view.getByTestId("plan-pl-1").getByTestId("plan-step-b"),
    "FR-RT7": view.getByText(/Decided by/),
  });
});

test("runtime.plan.approve", async ({ page }) => {
  const view = await tasks(page, { hostTasks: [task("tk-1", "Local task")], plans: { local: [plan("proposed", ["pending", "pending", "pending"])] } } as any);
  await view.getByTestId("task-tk-1").click();
  await view
    .getByTestId("plan-pl-1")
    .getByRole("button", { name: t("Duyệt"), exact: true })
    .click();
  await saveFrame(page, "runtime.plan.approve", {
    "FR-RT3": page.getByRole("dialog").getByRole("button", { name: t("Duyệt và chạy") }),
  });
});

test("runtime.plan.running", async ({ page }) => {
  const view = await tasks(page, {
    hostTasks: [task("tk-1", "Local task", { observed: "running" })],
    plans: { local: [plan("running", ["succeeded", "running", "pending"])] },
  } as any);
  await view.getByTestId("task-tk-1").click();
  await saveFrame(page, "runtime.plan.running", { "FR-RT5": view.getByTestId("plan-pl-1").getByTestId("plan-step-c") });
});
