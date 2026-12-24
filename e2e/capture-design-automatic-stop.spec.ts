import { expect, test, type Page } from "@playwright/test";
import { bootApp, saveFrame, t } from "./design-frame";
import type { Fake } from "./mock";

/**
 * Not a test: IKE-238 and IKE-318 (V1-7, docs/v1-7-kill-switch-spec.md 3.10). Saves the frames of the kill switch's Desktop part
 * (docs/design/manifest.js): the banner and the stopped run in Agents › Workflows, the re-arm confirm, the void sentence and the residual text
 * of a monitor row, and the residual text of Settings › Agent. Mock data only; a frame is saved only when the control of every flow it is
 * listed for is on the screen.
 * Run: `CAPTURE=1 npx playwright test capture-design-automatic-stop --workers=1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
// UTC, so that the time in the banner is the same on every machine that regenerates a frame
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC" });

const wf = { id: "wf-a", name: "Build", description: "", stages: 1, steps: 1, builtin: false };
const run = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  workflowId: "wf-a",
  name,
  taskId: `tk-${id}`,
  state: "cancelled",
  ticket: "",
  createdAt: "2026-12-14T09:30:00Z",
  decidedBy: "rule:hm-1",
  trace: {},
  stages: [],
  ...over,
});
const stopped = { stopped: true, since: "2026-12-14T10:00:00Z", channel: "cli", ended: 2, failed: 0, sweeping: false, fenced: true, pausedLinked: 1 };
const mon = (over: Record<string, unknown> = {}) => ({
  id: "hm-1",
  name: "Bugs",
  repo: "/r/app",
  on: true,
  everySec: 300,
  kind: "custom",
  tool: "shell",
  params: {},
  requests: [],
  workflow: "wf-a",
  prompt: "",
  rule: { perHour: 2 },
  ruleOn: false,
  ruleHash: null,
  lastError: null,
  ...over,
});

async function runs(page: Page, fake: Fake = {}) {
  await bootApp(page, { hostWorkflows: true, wfWorkflows: [wf], wfRuns: [], ...fake } as Fake);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await page
    .getByRole("group", { name: t("Cách xem"), exact: true })
    .getByRole("button", { name: "Workflows", exact: true })
    .click();
  await page.waitForTimeout(500);
  return page.getByTestId("workflow-runs");
}

test("agents.run.automatic-stop", async ({ page }) => {
  const view = await runs(page, {
    automatic: { local: stopped },
    wfRuns: [run("wr-1", "Fix login (rule of Bugs)", { endReason: "stop" }), run("wr-2", "Release notes", { state: "done", decidedBy: "desktop" })],
  } as Fake);
  await view.getByTestId("run-wr-1").click();
  await page.mouse.move(1, 1);
  await saveFrame(page, "agents.run.automatic-stop", {
    W7: view.getByTestId("automatic-stop-banner"),
    W8: view.getByTestId("run-stopped-by-switch"),
  });
});

test("agents.run.automatic-stop-rearm", async ({ page }) => {
  const view = await runs(page, { automatic: { local: stopped } } as Fake);
  await view.getByTestId("automatic-stop-rearm").click();
  const dialog = page.locator("[data-confirm]");
  await expect(dialog).toBeVisible();
  await page.mouse.move(1, 1);
  await saveFrame(page, "agents.run.automatic-stop-rearm", { W7: dialog.getByRole("button", { name: t("Bật lại"), exact: true }) });
});

test("monitor.host.fence-void", async ({ page }) => {
  await bootApp(page, {
    hostWorkflows: true,
    wfWorkflows: [wf],
    automatic: { local: { stopped: false, fenced: false } },
    hostMonitors: { local: [mon({ ruleVoid: "fence" })] },
  } as Fake);
  await page
    .getByRole("button", { name: /^Monitor/ })
    .first()
    .click();
  const panel = page.getByRole("complementary", { name: "Monitor" });
  await expect(panel.getByTestId("host-monitor-hm-1")).toBeVisible();
  await page.waitForTimeout(500);
  await page.mouse.move(1, 1);
  await saveFrame(page, "monitor.host.fence-void", {
    H8: panel.getByText(t("Quy tắc mất hiệu lực: host đã được rào, duyệt lại")),
    H9: panel.getByTestId("residual-risk"),
  });
});

test("host.sandbox.residual", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("iketerm.recordsTold", "1"));
  await bootApp(page, {
    hostWorkflows: true,
    wfWorkflows: [wf],
    wfRuns: [],
    sandbox: { off: true },
    places: { local: { going: 0 } },
    records: { local: {} },
  } as Fake);
  await page
    .getByRole("button", { name: t("Cài đặt"), exact: true })
    .first()
    .click();
  await page
    .getByRole("navigation", { name: t("Mục cài đặt") })
    .getByRole("button", { name: "Agent", exact: true })
    .click();
  await page.waitForTimeout(500);
  await saveFrame(page, "host.sandbox.residual", { "FR-H5": page.getByTestId("residual-risk") });
});
